# Database Schema — PrivateChat (Supabase/Postgres)

Tài liệu tham chiếu đầy đủ cho DB. Mỗi section tương ứng 1 file migration trong `supabase/migrations/`. Nguyên tắc: **server chỉ lưu ciphertext** — mọi nội dung nhạy cảm (message body, file bytes, keys đã wrap) đều là `bytea`/`text` opaque; metadata (ai chat ai, lúc nào) plaintext.

Quy ước: `pk` = primary key, `fk` = foreign key. Mọi bảng có `created_at timestamptz default now()` nếu không ghi khác.

---

## 0001_schema.sql — Core chat

### `profiles` — extends `auth.users`
| Col | Type | Note |
|---|---|---|
| id | uuid pk → auth.users(id) cascade | |
| username | citext unique not null | login + search |
| display_name | text | |
| avatar_url | text | optional photo |
| avatar_emoji | text | default avatar = emoji (kids-friendly) |
| avatar_bg | text | pastel gradient key, ví dụ `peach` |
| identity_public_key | jsonb | ECDH P-256 JWK — public, dùng để wrap sender key |
| created_at | timestamptz | |

Trigger: `on_auth_user_created` → insert profile từ `raw_user_meta_data` (username, display_name). Child accounts username-only (pseudo-email `{username}@child.privatechat.internal`).

### `conversations`
| Col | Type | Note |
|---|---|---|
| id | uuid pk default gen_random_uuid() | |
| type | text check `dm`/`group` | |
| name | text | group only |
| avatar_url / avatar_emoji | text | group avatar |
| theme_color | text default `'sky'` | multi-hue conv theme (10 preset pastel) |
| dm_key | text unique | `sort(uidA,uidB).join(':')` — dedup DM, client-set khi tạo |
| created_by | uuid fk → profiles | |
| last_message_at | timestamptz | trigger update từ messages insert |
| created_at | timestamptz | |

### `conversation_members`
| Col | Type | Note |
|---|---|---|
| conversation_id | uuid fk → conversations cascade | pk phần 1 |
| user_id | uuid fk → profiles cascade | pk phần 2 |
| role | text check `admin`/`member` default `member` | |
| last_read_at | timestamptz | unread badge fallback |
| joined_at | timestamptz | |

### `conversation_member_keys` — sender keys wrapped per audience
Mỗi member có 1 sender key AES-256/conv; wrap cho audience = members khác + parents (nếu owner là child).

| Col | Type | Note |
|---|---|---|
| conversation_id | uuid fk → conversations cascade | pk p1 |
| owner_id | uuid fk → profiles cascade | chủ sender key (người gửi) — pk p2 |
| audience_id | uuid fk → profiles cascade | ai unwrap được — pk p3 |
| wrapped_key | bytea not null | AES-GCM(HKDF(ECDH(owner_priv, audience_pub)), sender_key) |
| iv | bytea not null | |
| key_version | int not null default 1 | pk p4 — rotate khi kick member |
| created_at | timestamptz | |

### `messages`
| Col | Type | Note |
|---|---|---|
| id | uuid pk default gen_random_uuid() | |
| conversation_id | uuid fk → conversations cascade | |
| sender_id | uuid fk → profiles | |
| ciphertext | bytea not null | AES-GCM(sender_key, JSON payload) |
| iv | bytea not null | 12 bytes random |
| key_version | int not null | version sender key của sender |
| message_type | text default `'text'` | `text`/`system`/`file`/`call` |
| created_at / edited_at / deleted_at | timestamptz | soft delete → "tin nhắn đã xoá" |

Payload trong ciphertext: `{text?, attachments?[{path,fileKey,iv,name,size,mime}], reply_to?}`
Index: `(conversation_id, created_at desc)`

### `message_reactions`
| message_id | user_id | emoji text | created_at | pk (message_id, user_id) |
Emoji plaintext (metadata không nhạy cảm — strict mode thì nhét vào ciphertext sau).

### `call_logs`
| Col | Type | Note |
|---|---|---|
| id | uuid pk | |
| conversation_id | uuid fk | |
| caller_id / callee_id | uuid fk → profiles | |
| media | text check `audio`/`video` | |
| status | text check | `ringing`/`answered`/`declined`/`missed`/`failed` |
| started_at / answered_at / ended_at | timestamptz | duration = ended − answered |

### `push_subscriptions`
| id pk | user_id fk cascade | endpoint text unique | p256dh text | auth text | device_label text | last_used_at | created_at |

---

## 0002_rls.sql — Helpers + core policies

### SQL helpers (tất cả `security definer`, `stable`, `set search_path = public`)

```sql
-- tôi có phải member conv?
create function is_conv_member(p_conv uuid, p_uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from conversation_members
                where conversation_id=p_conv and user_id=p_uid) $$;

-- uid có phải child? (trong bất kỳ family nào, role child)
create function is_child(p_uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from family_members
                where user_id=p_uid and role='child') $$;

-- p_parent có phải parent của p_child? (cùng family)
create function is_parent_of(p_parent uuid, p_child uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(
    select 1 from family_members c
    join family_members p on p.family_id=c.family_id
    where c.user_id=p_child and c.role='child'
      and p.user_id=p_parent and p.role='parent') $$;

-- parent xem conv nếu conv có ≥1 member là con mình
create function is_parent_of_member(p_conv uuid, p_parent uuid default auth.uid())
returns boolean language sql stable security definer set search_path=public as $$
  select exists(
    select 1 from conversation_members cm
    join family_members c on c.user_id=cm.user_id and c.role='child'
    join family_members p on p.family_id=c.family_id
                         and p.role='parent' and p.user_id=p_parent
    where cm.conversation_id=p_conv) $$;

create function is_approved_contact(p_child uuid, p_contact uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from approved_contacts
                where child_id=p_child and contact_id=p_contact) $$;

-- quiet hours: xử lý range qua đêm (21:00–06:00)
create function is_quiet_blocked(p_uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path=public as $$
  select coalesce((
    select quiet_hours_enabled and
      case when quiet_from <= quiet_to
           then (now() at time zone quiet_timezone)::time
                between quiet_from and quiet_to
           else (now() at time zone quiet_timezone)::time
                >= quiet_from
                or (now() at time zone quiet_timezone)::time <= quiet_to
      end
    from child_controls where child_id=p_uid), false) $$;
```

### Policies (enable RLS trên mọi bảng)

```sql
-- profiles: authenticated đọc (cần pubkey), sửa chính mình
profiles_select:  using (auth.role()='authenticated')
profiles_update:  using (id=auth.uid())

-- conversations
conv_select: using (is_conv_member(id) or is_parent_of_member(id))
conv_insert: with check (created_by=auth.uid())
conv_update: using (is_conv_member(id) and (role admin or type='dm'))
  -- chỉ member update (vd theme_color, name)

-- conversation_members
cm_select: using (is_conv_member(conversation_id) or is_parent_of_member(conversation_id))
cm_insert: with check (
    user_id=auth.uid()                                            -- self join
    or (not is_child(user_id) and not is_child(auth.uid()))       -- adult↔adult
    or (is_child(auth.uid())  and is_approved_contact(auth.uid(), user_id))  -- tôi là con, peer được duyệt
    or (is_child(user_id)     and is_approved_contact(user_id, auth.uid()))) -- peer là con, tôi được duyệt
cm_delete: using (user_id=auth.uid() or admin của conv)

-- conversation_member_keys
cmk_select: using (audience_id=auth.uid())          -- tự nhiên chặn parent đọc key của peer
cmk_insert: with check (owner_id=auth.uid())        -- chỉ owner wrap key của mình

-- messages
msg_select: using (is_conv_member(conversation_id) or is_parent_of_member(conversation_id))
msg_insert: with check (is_conv_member(conversation_id)
                        and sender_id=auth.uid()
                        and not is_quiet_blocked(auth.uid()))
msg_update: using (sender_id=auth.uid())            -- edit/soft-delete
-- KHÔNG có policy insert cho parent → parent không gửi giả mạo con được (sender_id=auth.uid() chặn)

-- message_reactions / call_logs
select: member hoặc parent-of-member; insert: member của conv

-- push_subscriptions: owner manage own (select/insert/delete where user_id=auth.uid())
--                       send-push đọc qua service role (bypass RLS)
```

### Triggers

```sql
-- conversations.last_message_at
create trigger on messages insert → update conversations.last_message_at
-- auth → profiles
create trigger on auth.users insert → insert profiles(username, display_name, ...)
```

---

## 0003_storage.sql — Encrypted attachments

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attachments','attachments', false, 52428800, null);  -- 50MB cap (free tier)
```

Path: `{conversation_id}/{message_id}/{random_name}` — bytes đã encrypt AES-256 client-side.

Policies trên `storage.objects` (bucket_id='attachments'):
- select/insert/delete: `is_conv_member(conv_id) or is_parent_of_member(conv_id)` — conv_id parse từ `name` (segment 1 của path).

---

## 0004_realtime.sql

```sql
alter publication supabase_realtime add table messages;
alter publication supabase_realtime add table message_reactions;
alter publication supabase_realtime add table call_logs;         -- incoming-call trigger
alter publication supabase_realtime add table contact_requests;  -- notify parent
```

Realtime authorization (private channels) — policies trên `realtime.messages`:
- `conv:{id}` broadcast: join chỉ khi `is_conv_member` — dùng cho typing/receipt.
- `callsig:{callId}` broadcast: join chỉ khi caller_id/callee_id của call_logs — call signaling riêng (0021).
- `family:{id}` broadcast: `is_family_member` — contact request notify.
- `presence:global`: authenticated.

---

## 0005_family.sql — Family layer

### `families`
| id pk | name text | invite_code text unique (6 số) | invite_expires_at | created_by fk → profiles | created_at |

### `family_members`
| family_id fk cascade (pk p1) | user_id fk cascade (pk p2) | role `parent`/`child` | added_at |

### `approved_contacts`
| child_id fk (pk p1) | contact_id fk (pk p2) | approved_by fk → profiles | created_at |

### `contact_requests`
| id pk | child_id fk | contact_id fk | conversation_id fk (null = DM request, set = group invite) | status `pending`/`approved`/`denied` | requested_at | decided_at | decided_by fk |

### `child_controls`
| Col | Type | Note |
|---|---|---|
| child_id | uuid pk fk → profiles cascade | |
| show_monitoring_banner | bool default true | banner 👁 ở UI con |
| calls_enabled | bool default true | tắt → nút call ẩn + callee auto-decline |
| quiet_hours_enabled | bool default false | |
| quiet_from / quiet_to | time | ví dụ 21:00 → 06:00 (qua đêm) |
| quiet_timezone | text default `'Asia/Ho_Chi_Minh'` | |
| updated_by / updated_at | | audit |

---

## 0006_family_rls.sql — Family policies

```sql
families_select: using (is_family_member(id))
families_insert: with check (created_by=auth.uid())
families_update: using (is_family_parent(id))

family_members_select: using (is_family_member(family_id))
family_members_insert/delete: parent của family (is_family_parent)
  -- child link qua /api/family/link dùng service role

approved_contacts_select:  using (child_id=auth.uid() or is_parent_of(auth.uid(), child_id))
approved_contacts_insert/delete: using/with check (is_parent_of(auth.uid(), child_id))

contact_requests_select: using (child_id=auth.uid() or is_parent_of(auth.uid(), child_id))
contact_requests_insert: with check (child_id=auth.uid())          -- con tự tạo request
contact_requests_update: using (is_parent_of(auth.uid(), child_id)) -- parent duyệt/từ chối

child_controls_select: using (child_id=auth.uid() or is_parent_of(auth.uid(), child_id))
child_controls_update: using (is_parent_of(auth.uid(), child_id))  -- chỉ parent sửa

is_family_parent(p_family, p_uid): exists family_members where role='parent'
is_family_member(p_family, p_uid): exists family_members any role
```

---

## Service-role-only tables (không grant authenticated)

| Table | Cols | Access |
|---|---|---|
| `webauthn_credentials` | id pk, user_id fk cascade, credential_id bytea unique, public_key bytea (COSE), counter bigint, transports text[], device_name, last_used_at, created_at | API `/api/webauthn/*` |
| `webauthn_challenges` | challenge text pk, user_id fk, type `registration`/`authentication`, expires_at (TTL 5') | API `/api/webauthn/*` — delete-on-use + cron dọn |
| `user_key_backups` | user_id pk fk, encrypted_private_key bytea, iv bytea, wrap_method `webauthn_prf`/`passphrase`, kdf_salt bytea, credential_id bytea, updated_at | API `/api/keys/backup` — GET gated bởi verified assertion |

## Views hữu ích (optional)

```sql
-- unread badge: messages sau last_read_at của tôi trong conv
create view unread_counts as
  select cm.user_id, cm.conversation_id, count(m.id) unread
  from conversation_members cm
  join messages m on m.conversation_id=cm.conversation_id
     and m.created_at > coalesce(cm.last_read_at,'-infinity')
     and m.sender_id <> cm.user_id and m.deleted_at is null
  group by 1,2;
```

## Checklist khi apply migrations

- [ ] `enable row level security` trên TẤT CẢ bảng (kể cả service-role-only → RLS deny mặc định)
- [ ] `is_child`, `is_parent_of`, `is_parent_of_member` security definer — test với 2 families A/B chéo nhau
- [ ] Test âm: parent insert message `sender_id=child` → phải fail; parent select `member_keys` audience≠self → rỗng; quiet hours insert thẳng qua PostgREST → fail
- [ ] `webauthn_*`/`user_key_backups`: revoke select từ `authenticated`, `anon`
- [ ] Index FK cho mọi fk column (Postgres không tự index fk)
- [ ] Trigger `handle_new_user` cho profiles

---

## APPLY NOTES (A3 — đã apply lên Supabase)

**Project:** `<project-ref>` (region `<region>`, Postgres 17) — status `ACTIVE_HEALTHY`.
**Apply:** MCP `privatechat-supabase` → `apply_migration` theo thứ tự `0001`→`0008`. Verify `list_tables` = **17 bảng**, tất cả `rls_enabled = true`. `psql` không có sẵn trên máy dev → migrations chỉ apply qua MCP.

### Bảng đã có trên DB (17)

`profiles` · `conversations` · `conversation_members` · `conversation_member_keys` · `messages` · `message_reactions` · `call_logs` · `push_subscriptions` · `webauthn_credentials` · `webauthn_challenges` · `user_key_backups` · `families` · `family_members` · `approved_contacts` · `contact_requests` · `child_controls` · `notify_tokens`

### Migrations ngoài spec gốc (deviation có chủ đích)

| File | Nội dung | Lý do |
|---|---|---|
| `0007_notify_tokens.sql` | Bảng `notify_tokens` (token text pk → user_id) + RLS | Polling endpoint `GET /api/notify/check?key=<token>` cho thiết bị không push được. **Không** đặt cột token trên `profiles` vì authenticated select profiles (public-key discovery) sẽ leak token của mọi user. Endpoint chỉ trả `{unread, pending_requests, missed_calls}` — không nội dung. |
| `0008_quiet_days.sql` | `child_controls.quiet_days smallint[]` (0=CN..6=T7) | UI `QuietHoursPicker` yêu cầu chọn ngày trong tuần — spec gốc chỉ có `quiet_from/quiet_to/quiet_timezone`. Hàm `is_quiet_blocked` đã update check day-of-week theo `quiet_timezone`. |

### Migrations khớp spec nhưng có sửa thứ tự

- Realtime publication/policies phụ thuộc `family_members` được dời từ `0004` sang `0006` (0004 chạy trước khi family tables tồn tại → apply fail). Logic không đổi.

### Env bắt buộc (`.env.local` — hiện đang trống)

```
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key — Project Settings → API>
SUPABASE_SERVICE_ROLE_KEY=<service_role — CHỈ server, không commit>
DATABASE_URL=<postgres connection string — chỉ cần nếu apply tay qua psql>
```

### Generated types

`types/database.ts` generate qua `generate_typescript_types` (~950 dòng) + row aliases (`Profile`, `MessageRow`, `ChildControlsRow`…) append cuối file cho hooks/components dùng. Re-gen sau khi đổi migration.

### Chưa cover / việc tay còn lại

- Cron dọn `webauthn_challenges` hết hạn (spec đề cập) — chưa có pg_cron job; cleanup có thể làm trong API route.
- Bucket `attachments` private + storage policies đã tạo trong `0003_storage.sql` — kiểm tra lại dashboard nếu upload fail.
- RLS âm-tests trong checklist trên chưa chạy (cần 2 user test thật).

## Push cho contact_requests — audit 2026-10-01 (IaC note)

Kiểm chứng bằng SQL trực tiếp (qua Management API): **KHÔNG có DB webhook nào** (schema `supabase_hooks` trống), **không có trigger** nào trên `contact_requests`, không cài `pg_net`/`pg_cron`, và **không có edge function nào được deploy** (danh sách functions rỗng) → path gốc `webhook → supabase/functions/push-notify → /api/push/send` KHÔNG từng hoạt động ở chiều nào (kể cả chiều con → người lạ). Push message/call vẫn chạy vì đi đường client-side `/api/messages/notify`.

Từ 2026-10-01, push cho contact_requests đi qua **`POST /api/family/contacts/notify {conversation_id}`** — client gọi fire-and-forget sau khi tạo/reopen conv pending (`get_or_create_dm` — mọi hướng: con→người lạ, người lớn→con, con↔con) hoặc sau RPC `request_group_member` có người chờ duyệt. Cùng pattern `/api/messages/notify`:

- Server tự load các request pending trên conv + verify caller là `child_id`/`contact_id` của ít nhất 1 row (chặn spam) → `pushToParentsOf(child_id)` cho mỗi child → payload ping `{type:'request'}` (whitelist — không nội dung, E2E).
- Con↔con: một cuộc gọi notify đủ cho cả 2 phía parents (server duyệt mọi `child_id` trên conv).
- SW hiển thị "Yêu cầu kết bạn mới 👋", click mở `/family` (`app/sw.ts` — đã có sẵn).
- Không cần cấu hình Dashboard, không cần PUSH_WEBHOOK_SECRET cho path này.

Alternative (nếu sau này muốn server-push không phụ thuộc client): Dashboard → Database → Webhooks → table `contact_requests`, events `INSERT`, target function `push-notify` — trước hết phải deploy edge function (`supabase functions deploy push-notify`) + cấu hình env cho function. KHÔNG bắt buộc.

---

## §0032 — family hotfix (C1+C2)

**Trạng thái:** ĐÃ apply lên live (2026-10-01). Vá 2 finding CRITICAL của `docs/security-audit-2026-10-01.md` §3.

### C1 — drop policy `fm_insert` trên `family_members`

```sql
drop policy if exists fm_insert on public.family_members;
```

Policy cũ (`0006_family_rls.sql`): `with check (is_family_parent(family_id))` — `user_id` + `role` hoàn toàn client-controlled → bất kỳ authenticated user INSERT qua PostgREST để biến nạn nhân thành "con" của mình (được mọi quyền parent: đọc tin, quiet-block, duyệt danh bạ — chi tiết audit C1). Sau drop: RLS deny-by-default — authenticated vẫn còn table-level INSERT grant nhưng **không còn policy insert nào** → deny. Enrollment giờ chỉ qua service-role routes: `/api/family/child` (flow A), `/api/family/link` (flow B), `_utils.getOrCreateParentFamily` — đều bypass RLS.

### C2 — khóa `conversations.approval_pending` ở column-privilege

```sql
revoke update on public.conversations from authenticated, anon;
grant update (id, type, name, avatar_url, avatar_emoji, theme_color, dm_key,
              created_by, last_message_at, created_at)
  on public.conversations to authenticated, anon;
```

RLS không phân biệt được cột (policy không so old/new values) → member của DM pending tự PATCH `approval_pending=false` được, bypass cơ chế cha mẹ duyệt. Chặn ở lớp privilege: writer hợp lệ duy nhất = approve route (service role — bypass RLS, không thuộc authenticated/anon nên REVOKE không tác động).

### Lưu ý vận hành — bài học column-grant (quan trọng)

- **Column-level `REVOKE UPDATE (col)` MỘT MÌNH LÀ NO-OP** khi UPDATE đến từ table-level grant: `attacl` của cột vẫn NULL → `has_column_privilege` vẫn true → PostgREST vẫn cho PATCH. Cách đúng: **revoke TABLE-level UPDATE** trước, rồi **grant column-level từng cột** được phép update (10 cột — tất cả trừ `approval_pending`).
- **Verify bằng `has_column_privilege(...)`** — đúng hàm PostgREST dùng để introspect privileges. `information_schema.column_privileges` KHÔNG phản ánh carve-out (vẫn liệt kê theo grant bảng) — đừng dùng nó để verify.
- **Hệ quả:** cột mới thêm vào `conversations` sau này KHÔNG tự có update column-grant → migration thêm cột phải kèm `grant update (<cột mới>) on public.conversations to authenticated, anon`, không thì client PATCH cột đó bị insufficient_privilege (fail-closed — an toàn, nhưng dễ nhầm là bug app).

### Verify sau apply

```sql
-- C1: policy đã chết
select policyname from pg_policies
  where schemaname='public' and tablename='family_members';
-- → KHÔNG còn fm_insert (chỉ fm_select + fm_delete)

-- C2: column privilege đã chặn (PostgREST introspect cùng hàm này)
select has_column_privilege('authenticated','public.conversations','approval_pending','UPDATE'); -- → false
select has_column_privilege('authenticated','public.conversations','theme_color','UPDATE');       -- → true
```

Test client qua PostgREST: `POST /rest/v1/family_members` → 42501 (RLS deny); `PATCH /rest/v1/conversations` chạm `approval_pending` → 42501 (insufficient_privilege).

---

## §0033 — role dad/mom/family_member + trust chain

**Trạng thái:** apply sau khi code wave merge (spec chốt với chủ dự án 2026-10-01 — docs/tasklog.md). Mô tả dưới đây = trạng thái sau merge. Thay đổi kiến trúc: role model mới + trust chain "operator duyệt root parent" + bảng `family_invites`.

### Role model — `family_members.role` = `dad` | `mom` | `child` | `family_member`

| Role | Đọc tin nhắn con | Mời thành viên |
|---|---|---|
| `dad` / `mom` | ✅ (sender-key audience wrap + policies `is_parent_of*`) | ✅ (verified parent, qua `family_invites`) |
| `family_member` (ông/bà/người nhà) | ❌ | ❌ |
| `child` | — | — |

- Ràng buộc schema: **partial unique index** — tối đa 1 `dad` + 1 `mom` mỗi family; 1 user chỉ là `child` của 1 family.
- **Helpers redefine** (`is_family_parent`, `is_parent_of`, `is_parent_of_member`, `set_own_parent_title`): check đổi từ `role='parent'` sang `role in ('dad','mom')` → toàn bộ policies hiện tại **tự kế thừa role mới, không sửa policy nào**.

### Trust chain + whitelist — `profiles` 3 cột mới

| Col | Type | Note |
|---|---|---|
| `parent_verified` | boolean default false | operator duyệt tay (MVP) |
| `parent_verified_method` | text check `'manual'`/`'zalo'`/`'voip'` | MVP: `manual`; mở rộng sau: zalo/voip |
| `parent_verified_at` | timestamptz | audit |

- Root parent của mỗi family **bắt buộc operator-verified**: không verified → `getOrCreateParentFamily` trả NOT_VERIFIED → route 403 → không ai tự tạo family được → kẻ xấu/không có mã mời hợp lệ không thể dụ trẻ.
- Client KHÔNG ghi được 3 cột này — column-grant carve-out y hệt pattern §0032/C2 (revoke table-level UPDATE trên `profiles` + re-grant từng cột trừ verified cols).
- **Grandfather:** 2 parent dev hiện tại tự động `parent_verified=true, method='manual'` ngay trong migration.

### `family_invites` (bảng mới)

Mời dad/mom/family_member vào family — inviter phải giữ role dad/mom và **root của family phải còn verified**; co-parent không cần verified như root. Client không insert/update trực tiếp.

| Col | Type | Note |
|---|---|---|
| id | uuid pk | |
| family_id | uuid fk → families cascade | |
| inviter_id | uuid fk → profiles | verified parent — service-role validate |
| invitee_id | uuid fk → profiles | người được mời |
| role | text check dad/mom/family_member | role khi accept |
| status | text | pending/accepted/declined/expired |
| created_at / responded_at / expires_at | timestamptz | audit + TTL 24h mặc định |

RLS: `fi_select` — chỉ inviter + invitee đọc. **Insert/update: service-role only** qua routes `/api/family/invites` (+ accept/decline). (DDL chuẩn: xem migration `0033_role_dad_mom_trust.sql`.)

### `families` — đóng self-service

REVOKE insert từ client + drop policy `families_insert` → tạo family chỉ qua service-role (`getOrCreateParentFamily` — giờ gate NOT_VERIFIED).

### Invite code — 8 chữ số CSPRNG single-use

- Sinh bằng `crypto.randomInt` (CSPRNG), **8 chữ số**, **single-use — auto-rotate sau mỗi link thành công**, TTL 24h.
- Push notify verified parents ngay khi có người gia nhập bằng mã.
- **M8 fixed:** `/api/family/invite/rotate` + `/api/family/child` reject caller là child (`is_child(caller)` → 403); NOT_VERIFIED gate chặn mọi self-service parent.

### `rls_auto_enable` — reconcile vào repo

Event trigger auto-enable RLS cho bảng mới của schema public — đã tồn tại live out-of-band từ trước (audit M2), 0033 commit thân trigger vào repo để hết drift. Vô hại về bảo mật (chỉ bật thêm RLS, không bao giờ tắt).

### DEFER — quyết định chủ dự án (2026-10-01, ghi lại khỏi mất)

- **"Trẻ tự rời family"**: DEFERRED. Khi build: cooldown 48h reversible + notify parent + orphan giữ data, re-link bằng mã mới.
- **Rate-limit `family/link`**: DEFERRED — entropy 10^8 + single-use làm brute-force bất khả thi thực tế; rate-limit infra dùng chung = audit M1 (P1).

---

## Vận hành whitelist phụ huynh (operator runbook)

Mỗi family bắt buộc ≥1 **verified parent (root)** — không có thì family không tồn tại được (403 NOT_VERIFIED). MVP: operator duyệt tay bằng SQL (SQL editor / service role):

```sql
update profiles
  set parent_verified = true,
      parent_verified_method = 'manual',
      parent_verified_at = now()
  where username = '<username>';
```

- ⚠️ **Chỉ duyệt khi đã kiểm tra thực tế đây là bố/mẹ thật** — xác minh qua kênh liên lạc riêng (gọi điện/zalo gặp trực tiếp), không tin username/display_name trong app.
- **Thu hồi** = set `parent_verified = false` (giữ `parent_verified_method/at` lại làm dấu audit, kèm lý do).
- Parent thứ 2 + family_member do **root mời qua `family_invites`** — operator chỉ duyệt root, không duyệt từng member.
- Mở rộng sau: `parent_verified_method='zalo'`/`'voip'` — xác minh tự động qua kênh ngoài app thay duyệt tay.

---

## 0046–0053 — Security & performance remediation (2026-11-20)

> Implementation đã merge code/static review nhưng **chưa apply production**. SQL negative tests nằm trong `scripts/qa/`; runtime status xem `docs/tasklog.md`.

### 0046 — Contact consent & family invite transactions

- `contact_requests.status`: `pending/approved/denied/cancelled`; authenticated không còn direct INSERT/UPDATE/DELETE. `decide_contact_request` xử lý transaction theo lock order **ordered-pair → conversation → request**, parent/provenance checks và mirrored child↔child.
- `approved_contacts` chỉ ghi khi `v_pair_ready`; khi đủ consent ghi cả hai chiều đúng approver. Contact-only `conversation_id IS NULL` vẫn hợp lệ nhưng không cấp membership/mở conv.
- `redeem_family_code`: lock family + revalidate root verified + TTL + membership + child_controls + rotate trong cùng transaction. `decide_family_invite`: conditional pending + expiry + slot + root/inviter revalidation.
- Family root bắt buộc verified; co-parent hợp lệ theo role dad/mom, không cần verified như root.

### 0047 — Key recovery & WebAuthn

- `family_recovery_codes.last_used_step`: consume TOTP atomic một lần; `last_used_at` cho authenticator không hỗ trợ counter (`0→0` vẫn hợp lệ).
- `key_reset_requests`: thêm `revocation_pending`, `sessions_revoked_at`. Reset xoá credentials/backups + completed trong transaction, Auth revoke bên ngoài được retry bằng marker durable; lỗi revoke trả 503, không báo an toàn sai.
- `approve/deny_key_reset` dùng `FOR UPDATE` + `WHERE status='pending'` để không ghi đè completed. Credential delete dùng advisory lock + last-channel guard.

### 0048 — Call authorization

- `cl_insert`: caller thật trong DM đúng 2 members, callee là peer, initial `ringing`, `approval_pending=false`, `calls_allowed` hai phía.
- `calls_allowed`: `rls.is_child` cho peer check; authenticated chỉ probe self hoặc shared-conv, không arbitrary UUID.
- `realtime_callsig_*`: chỉ caller/callee của call row, parent-monitor không được join/send signaling.

### 0049 — Notification integrity

- `notification_dedupe`: service-role only, insert-or-ignore theo channel/event/actor/resource; `rate_limit_buckets`: atomic fixed-window shared giữa instances.
- Push subscription cap 10/user bằng trigger `BEFORE INSERT OR UPDATE OF user_id, endpoint`; update cùng user không bị tính nhầm cap.
- Webhook đổi HMAC raw-body + timestamp + event ID; `EMAIL_WEBHOOK_SECRET` riêng với `PUSH_WEBHOOK_SECRET`.

### 0050 — Durable account deletion & Storage lifecycle

- `account_deletion_jobs`: state/step/attempts/backoff/lease/resume-token hash. `storage_cleanup_jobs`: queue theo `{conv_id}/{message_id}/` hoặc avatar prefix, cũng lease/retry.
- Worker bounded: revoke sessions → plan/list/remove Storage API → atomic public-data cleanup → storage_verify → deleteUser. Không background promise sau response; scheduler `POST /api/account/delete` với `ACCOUNT_DELETION_WORKER_SECRET`.
- Message `expires_at` do server tính lại; offline `created_at` chỉ trong 7 ngày + 5 phút skew. Hard-delete message enqueue Storage cleanup, KHÔNG SQL delete `storage.objects`.
- `pc_account_deletion_active` pin self/service; database→storage_verify requeue một lần mọi prefix (kể cả done); `open_count` pure, không vòng lặp. DeleteUser lỗi quay về `database` reconcile.

### 0051 — Game authorization & server sequence

- `visibility` immutable; cancel chỉ host; release ghế chỉ host/p2 hiện tại; initial session phải pending.
- `append_game_move`: lock session, cấp `seq=max+1`, active player, payload ≤16KiB, cap theo game. Battleship cap 512 (đủ tối đa 404 moves). Chặn `account_deletion_active`.
- Client vẫn replay/validate engine; server KHÔNG authoritative luật game hay chống self-reported leaderboard.

### 0052 — Privacy RLS & directory

- `rls.profile_visible`: self/shared-conversation/family/approved/request/monitor links. `get_directory_profiles`: empty chỉ quan hệ; stranger chỉ exact username case-insensitive; prefix chỉ profile visible; kết quả 5 fields tối thiểu.
- `get_family_invite_code`: dad/mom duy nhất + root verified. Authenticated không SELECT `invite_code` trực tiếp và không UPDATE `families`.
- `cm_insert`: non-creator chỉ được role `member`; `calls_allowed/games_allowed` chỉ self/shared-conv; drop `presence:global`; `unread_counts` owner-scoped + loại expired messages.
- Cấp `USAGE ON SCHEMA rls` cho authenticated/service_role, revoke từ PUBLIC/anon.

### 0053 — RLS initplan, FK indexes & owner read-back

- 11 FK indexes mới; `contact_requests.conversation_id` dùng coverage composite 0046/0052 nên không tạo index đơn dư thừa.
- 61 policies thay `auth.uid()` bằng `(select auth.uid())`, giữ nguyên roles/restrictive/semantics/service paths.
- `cmk_select_owner`: owner đọc toàn bộ wrapped rows của mình để chứng minh exact audience + crypto verification khi `23505` rotation conflict; wrapped rows của người khác vẫn theo audience RLS.
- Runtime cần: `scripts/qa/w3d-rls-explain.sql` và advisors `auth_rls_initplan=0`, `unindexed_foreign_keys=0` trên staging trước khi apply production.
