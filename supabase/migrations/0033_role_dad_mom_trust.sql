-- 0033_role_dad_mom_trust.sql — redesign role gia đình + trust chain operator
-- (docs/security-audit-2026-10-01.md — redesign sau hotfix C1+C2 ở 0032)
--
-- Redesign role: 'parent' tách thành 2 slot có tính danh — 'dad' (Bố) và
-- 'mom' (Mẹ), mỗi family tối đa 1 dad + 1 mom. CHỈ dad/mom có quyền đọc tin
-- nhắn của con (parental monitoring: is_parent_of / is_parent_of_member /
-- is_family_parent). Role mới 'family_member' (ông/bà/người nhà khác) là
-- member thường: thấy family (families_select), nhưng KHÔNG đọc tin nhắn
-- của con, KHÔNG duyệt contact / controls / key-reset, KHÔNG xoá member.
-- 'child' giữ nguyên. Giá trị 'parent' CHẾT HẲN — CHECK constraint mới
-- reject (app-side insert 'parent' sẽ fail; app/api/family/_utils.ts đã
-- chuyển sang 'dad'/'mom' trước migration này).
--
-- Trust chain: root parent phải được operator xác minh là phụ huynh THẬT
-- qua whitelist `profiles.parent_verified` (ghi bởi service role / operator
-- runbook docs/db-schema.md §Vận hành) — user tự verify không được.
-- getOrCreateParentFamily trả "NOT_VERIFIED" khi chưa whitelist → không ai
-- tự tạo family + tự phong làm cha/mẹ được.
--
-- family_invites (mới): mời dad/mom/family_member vào family — flow mời
-- mới thay cho fm_insert đã drop ở 0032. Insert/update/delete KHÔNG có
-- policy → service-role only (RLS deny-by-default); 2 bên liên quan đọc
-- được qua fi_select để UI hiển thị lời mời / lời mời mình gửi.
--
-- rls_auto_enable (cuối file): function + event trigger tồn tại trên live
-- DB từ out-of-band (audit M2) — commit định nghĩa vào repo để hết drift.
--
-- Thứ tự bắt buộc: CHECK cũ PHẢI drop trước khi map dữ liệu (giá trị
-- 'dad'/'mom'/'family_member' không hợp lệ dưới CHECK cũ `role in
-- ('parent','child')` — UPDATE map sẽ check_violation), rồi add CHECK mới
-- SAU khi map xong.

-- ============ (1) Drop CHECK role cũ — trước map ============
alter table public.family_members
  drop constraint if exists family_members_role_check;

-- ============ (2) Map dữ liệu: role='parent' → dad/mom/family_member ============
-- Với MỖI family:
--   (a) parent có nhãn 0030 (parent_title='dad'/'mom') giữ đúng slot nếu
--       còn trống (nhiều claimant cùng slot → theo added_at, người sau
--       rơi vào (b));
--   (b) parent còn lại điền theo added_at tăng dần: 'dad' trước nếu cả 2
--       slot trống, rồi 'mom';
--   (c) phần tràn (>2 parent/family) → 'family_member'.
-- Idempotent: chỉ đụng row còn role='parent' → chạy lại không đổi gì.
-- Dữ liệu live (verify 2026-10-01): 2 families, mỗi family đúng 1 parent
-- (parent_title NULL) + 1 child → (a) rỗng, (b) điền 'dad' cho mỗi family.
do $$
declare
  fam record;
  r record;
begin
  for fam in
    select f.id
      from public.families f
     where exists (select 1 from public.family_members m
                    where m.family_id = f.id and m.role = 'parent')
  loop
    -- (a) claimant theo added_at: giữ đúng nhãn nếu slot còn trống
    for r in
      select m.user_id, m.parent_title
        from public.family_members m
       where m.family_id = fam.id and m.role = 'parent'
         and m.parent_title in ('dad', 'mom')
       order by m.added_at asc, m.user_id asc
    loop
      if not exists (select 1 from public.family_members t
                      where t.family_id = fam.id and t.role = r.parent_title) then
        update public.family_members
           set role = r.parent_title
         where family_id = fam.id and user_id = r.user_id and role = 'parent';
      end if;
    end loop;

    -- (b)+(c) còn lại theo added_at: dad → mom → family_member (tràn)
    for r in
      select m.user_id
        from public.family_members m
       where m.family_id = fam.id and m.role = 'parent'
       order by m.added_at asc, m.user_id asc
    loop
      if not exists (select 1 from public.family_members t
                      where t.family_id = fam.id and t.role = 'dad') then
        update public.family_members set role = 'dad'
         where family_id = fam.id and user_id = r.user_id and role = 'parent';
      elsif not exists (select 1 from public.family_members t
                         where t.family_id = fam.id and t.role = 'mom') then
        update public.family_members set role = 'mom'
         where family_id = fam.id and user_id = r.user_id and role = 'parent';
      else
        update public.family_members set role = 'family_member'
         where family_id = fam.id and user_id = r.user_id and role = 'parent';
      end if;
    end loop;
  end loop;
end
$$;

-- ============ (3) CHECK role mới — sau khi map xong ============
do $$
begin
  if not exists (select 1 from pg_constraint
                 where conrelid = 'public.family_members'::regclass
                   and conname = 'family_members_role_check') then
    alter table public.family_members
      add constraint family_members_role_check
      check (role in ('dad', 'mom', 'child', 'family_member'));
  end if;
end
$$;

-- ============ (4) Partial unique: 1 dad + 1 mom / family, con thuộc 1 family ============
-- Phá luật ở dữ liệu hiện tại → build index fail to migrate (fail loudly,
-- đúng lúc). family_members_one_family_per_child: user là 'child' chỉ được
-- thuộc 1 family (verify live: chưa ai vi phạm).
create unique index if not exists family_members_one_dad
  on public.family_members (family_id) where role = 'dad';
create unique index if not exists family_members_one_mom
  on public.family_members (family_id) where role = 'mom';
create unique index if not exists family_members_one_family_per_child
  on public.family_members (user_id) where role = 'child';

-- ============ (5) Redefine helpers: role='parent' → role in ('dad','mom') ============
-- Copy định nghĩa hiện tại (0002:31-55, 0006:13-18, 0030:17-33) chỉ đổi
-- điều kiện role. Giữ nguyên signature / language / security definer /
-- set search_path / volatility. Các policy gọi các helper này (conv_select,
-- msg_select, ac_*, cc_*, cr_*, gs_*, gsc_*, storage, krr_select…) tự kế
-- thừa semantics mới — KHÔNG đụng is_child / same_family / is_family_member
-- / is_approved_contact / is_quiet_blocked.

create or replace function is_family_parent(p_family uuid, p_uid uuid default auth.uid())
returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from family_members
                where family_id = p_family and user_id = p_uid
                  and role in ('dad', 'mom'))
$$;

create or replace function is_parent_of(p_parent uuid, p_child uuid)
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists(
    select 1 from family_members c
    join family_members p on p.family_id = c.family_id
    where c.user_id = p_child and c.role = 'child'
      and p.user_id = p_parent and p.role in ('dad', 'mom'));
end
$$;

create or replace function is_parent_of_member(p_conv uuid, p_parent uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists(
    select 1 from conversation_members cm
    join family_members c on c.user_id = cm.user_id and c.role = 'child'
    join family_members p on p.family_id = c.family_id
                         and p.role in ('dad', 'mom') and p.user_id = p_parent
    where cm.conversation_id = p_conv);
end
$$;

create or replace function public.set_own_parent_title(p_title text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_title is not null and p_title not in ('dad', 'mom', 'guardian') then
    raise exception 'bad_title';
  end if;
  if not exists (select 1 from family_members
                 where user_id = auth.uid() and role in ('dad', 'mom')) then
    raise exception 'not_parent';
  end if;
  update family_members
     set parent_title = p_title
   where user_id = auth.uid()
     and role in ('dad', 'mom');
end
$$;

-- ============ (5b) [ngoài spec] krr_select + approve/deny_key_reset ============
-- 0014 (0014_backup_multi_reset.sql:44-54, 60-85, 88-114) check `fm1.role =
-- 'parent'` TRỰC TIẾP (không qua is_parent_of → KHÔNG tự kế thừa). Sau khi
-- 'parent' chết, key-reset recovery (con mất device → ba mẹ duyệt) im lặng
-- hỏng hoàn toàn: krr_select mất hết row, RPC raise 'not_family_parent'.
-- Copy VERBATIM từ 0014 chỉ đổi điều kiện role (pattern 0031 §e). Nếu wave
-- khác đã nhận phần này, coordinator có thể bỏ nguyên section.
drop policy if exists krr_select on public.key_reset_requests;
create policy krr_select on public.key_reset_requests
  for select to authenticated using (
    user_id = auth.uid()
    or exists (
      select 1 from family_members fm1
      join family_members fm2 on fm2.family_id = fm1.family_id
      where fm1.user_id = auth.uid()
        and fm1.role in ('dad', 'mom')
        and fm2.user_id = key_reset_requests.user_id
    )
  );

create or replace function approve_key_reset(p_req uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req record;
  v_ok boolean;
begin
  select * into v_req from key_reset_requests where id = p_req;
  if not found then raise exception 'not_found'; end if;
  if v_req.status <> 'pending' then raise exception 'not_pending'; end if;

  select exists (
    select 1 from family_members fm1
    join family_members fm2 on fm2.family_id = fm1.family_id
    where fm1.user_id = auth.uid() and fm1.role in ('dad', 'mom')
      and fm2.user_id = v_req.user_id
  ) into v_ok;
  if not v_ok then raise exception 'not_family_parent'; end if;

  update key_reset_requests
    set status = 'approved', approver_id = auth.uid(), resolved_at = now()
    where id = p_req;
end;
$$;

create or replace function deny_key_reset(p_req uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req record;
  v_ok boolean;
begin
  select * into v_req from key_reset_requests where id = p_req;
  if not found then raise exception 'not_found'; end if;
  if v_req.status <> 'pending' then raise exception 'not_pending'; end if;

  select exists (
    select 1 from family_members fm1
    join family_members fm2 on fm2.family_id = fm1.family_id
    where fm1.user_id = auth.uid() and fm1.role in ('dad', 'mom')
      and fm2.user_id = v_req.user_id
  ) into v_ok;
  if not v_ok then raise exception 'not_family_parent'; end if;

  update key_reset_requests
    set status = 'denied', approver_id = auth.uid(), resolved_at = now()
    where id = p_req;
end;
$$;

-- ============ (6) profiles: parent_verified whitelist (operator ghi) ============
-- Chỉ service role / operator set được (runbook docs/db-schema.md §Vận
-- hành). RLS profiles_update vẫn cho user sửa row MÌNH — chặn cột này ở
-- lớp column-privilege (pattern approval_pending — 0032).
alter table public.profiles
  add column if not exists parent_verified boolean not null default false,
  add column if not exists parent_verified_method text
    check (parent_verified_method in ('manual', 'zalo', 'voip')),
  add column if not exists parent_verified_at timestamptz;

-- Bài học 0032: column REVOKE một mình là NO-OP (attacl NULL →
-- has_column_privilege vẫn true, PostgREST vẫn cho PATCH). Cách đúng:
-- revoke TABLE-level UPDATE + grant lại TẤT CẢ cột user được sửa TRỪ
-- parent_verified*. Danh sách cột verify từ migrations: 0001 (username,
-- display_name, avatar_url, avatar_emoji, avatar_bg, identity_public_key,
-- created_at) + 0017 (send_read_receipts) — id (PK) không bao giờ PATCH.
-- TODO cân nhắc sau này: dùng luôn pattern này cho cột nhạy cảm khác.
revoke update on public.profiles from authenticated, anon;

grant update (username, display_name, avatar_url, avatar_emoji, avatar_bg,
              identity_public_key, send_read_receipts, created_at)
  on public.profiles to authenticated, anon;

-- ============ (7) Grandfather: 2 parent dev duyệt tay mặc định ============
-- 2 parent dev hiện tại (mỗi family 1 parent, đã map thành dad ở section 2)
-- được whitelist 'manual' mặc định — operator có thể thu hồi bất cứ lúc
-- nào bằng service role (set parent_verified = false).
update public.profiles
   set parent_verified = true,
       parent_verified_method = 'manual',
       parent_verified_at = now()
 where id in (select user_id from public.family_members
              where role in ('dad', 'mom'));

-- ============ (8) families: khoá client insert ============
-- Tạo family CHỈ qua service-role route getOrCreateParentFamily
-- (app/api/family/_utils.ts — bypass RLS + đã gate parent_verified).
-- Drop policy (giống fm_insert ở 0032) + revoke table-level INSERT:
-- authenticated còn SELECT/UPDATE qua policies còn lại, không còn đường
-- tự tạo family.
drop policy if exists families_insert on families;
revoke insert on families from authenticated, anon;

-- ============ (9) family_invites — flow mời thành viên (mới) ============
-- Danh sách mời dad/mom/family_member vào family. 'child' KHÔNG ở đây:
-- tài khoản con chỉ tạo qua /api/family/child (password-based, service
-- role). Insert/update/delete KHÔNG có policy → service-role only, RLS
-- deny-by-default (giống fm_insert đã drop ở 0032 — table-level grant
-- vẫn còn nhưng không policy nào cho phép → deny).
create table if not exists public.family_invites (
  id              uuid primary key default gen_random_uuid(),
  family_id       uuid not null references families(id) on delete cascade,
  inviter_id      uuid not null references profiles(id),
  invitee_id      uuid not null references profiles(id),
  role_to_assign  text not null check (role_to_assign in ('dad', 'mom', 'family_member')),
  status          text not null default 'pending'
                  check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at      timestamptz not null default now(),
  responded_at    timestamptz
);

create index if not exists family_invites_invitee_idx
  on public.family_invites (invitee_id) where status = 'pending';

-- 1 invite pending / (family, invitee) — mời lại chỉ sau khi cũ được xử lý.
create unique index if not exists family_invites_one_pending
  on public.family_invites (family_id, invitee_id) where status = 'pending';

alter table public.family_invites enable row level security;

-- Chỉ 2 bên (người mời + người được mời) đọc — người nhà khác / stranger
-- không thấy, kể cả member cùng family (đều qua service role cho list).
drop policy if exists fi_select on public.family_invites;
create policy fi_select on public.family_invites
  for select to authenticated
  using (inviter_id = auth.uid() or invitee_id = auth.uid());

-- ============ (10) rls_auto_enable — reconcile out-of-band (audit M2) ============
-- Function + event trigger đã tồn tại trên live DB (tạo out-of-band, chưa
-- có trong repo → drift). Commit nguyên bản dump từ live PG 17.6: auto
-- enable RLS cho bảng mới tạo trong public — CHỈ enable, không đụng
-- policy. create or replace là reconcile thuần (định nghĩa giống hệt →
-- không đổi hành vi).
create or replace function public.rls_auto_enable()
 returns event_trigger
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END
$function$;

-- Event trigger idempotent: check pg_event_trigger trước khi tạo. Nếu live
-- đã có trigger tên khác trỏ cùng hàm, coordinator cân nhắc drop bản trùng
-- (không ảnh hưởng chức năng — cùng function).
do $$
begin
  if not exists (select 1 from pg_event_trigger
                 where evtname = 'trg_rls_auto_enable') then
    create event trigger trg_rls_auto_enable
      on ddl_command_end
      when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      execute function public.rls_auto_enable();
  end if;
end
$$;

-- ============ Smoke checks T1–T8 (chạy tay sau migrate — không tự động) ====
-- Ký hiệu (thay uuid thật): DAD_P / MOM_P — dad/mom của family FAM_F;
-- CHILD_C — con trong FAM_F; FM_G — family_member (ông/bà) trong FAM_F;
-- STRANGER_S — user ngoài family; uid_new — user mới chưa thuộc family.
--
-- T1 — 1 family tối đa 1 dad (partial unique):
--   -- service role:
--   insert into family_members (family_id, user_id, role)
--     values ('<FAM_F>', '<uid_new>', 'dad');
--   → 23505 unique_violation (family_members_one_dad). Tương tự 'mom'
--   (family_members_one_mom).
--
-- T2 — dad + mom đủ 2 slot, family_member thứ 3 OK (đa người nhà):
--   -- service role:
--   insert into family_members (family_id, user_id, role)
--     values ('<FAM_F>', '<uid_new2>', 'family_member');   → OK, không lỗi
--   insert into family_members (family_id, user_id, role)
--     values ('<FAM_F>', '<uid_new3>', 'parent');
--   → 23514 check_violation (CHECK mới không còn 'parent')
--
-- T3 — helpers chỉ công nhận dad/mom:
--   select is_parent_of('<DAD_P>', '<CHILD_C>');      → true
--   select is_parent_of('<FM_G>', '<CHILD_C>');       → false (ông/bà KHÔNG là parent)
--   select is_parent_of_member('<conv CHILD_C>', '<DAD_P>');  → true
--   select is_parent_of_member('<conv CHILD_C>', '<FM_G>');   → false
--   select is_family_parent('<FAM_F>', '<DAD_P>');    → true
--
-- T4 — set_own_parent_title với family_member → exception:
--   -- session FM_G:  select set_own_parent_title('dad');
--   → exception 'not_parent'
--   -- session DAD_P: select set_own_parent_title('mom');  → OK (nhãn hiển thị)
--
-- T5 — fi_select isolate:
--   -- session CHILD_C (invitee): select * from family_invites;
--   → thấy invite pending của mình
--   -- session STRANGER_S:       select * from family_invites;   → 0 rows
--   -- session DAD_P (inviter):  thấy invite mình gửi
--
-- T6 — client không tự tạo family:
--   -- session authenticated thường (SQL editor / PostgREST):
--   insert into families (created_by) values (auth.uid());
--   → 42501 (families_insert đã drop + INSERT bị revoke)
--
-- T7 — family_member KHÔNG đọc được messages của con:
--   -- session FM_G:
--   select * from messages where conversation_id = '<conv của CHILD_C>';
--   → 0 rows (msg_select dùng is_parent_of_member — giờ chỉ match dad/mom)
--   -- session DAD_P: cùng query → thấy row
--
-- T8 — flow family_invites accept (service role):
--   -- service role:
--   insert into family_invites (family_id, inviter_id, invitee_id, role_to_assign)
--     values ('<FAM_F>', '<DAD_P>', '<uid_new>', 'family_member');
--   -- invite pending trùng cặp (FAM_F, uid_new) → 23505
--     (family_invites_one_pending)
--   -- accept: update family_invites set status = 'accepted',
--     responded_at = now() where id = '<invite>';
--   insert into family_members (family_id, user_id, role)
--     values ('<FAM_F>', '<uid_new>', 'family_member');   → OK
--   insert into family_members (family_id, user_id, role)
--     values ('<FAM_F>', '<uid_new>', 'family_member');
--   → 23505 (PK family_members — (family_id, user_id) đã tồn tại)
--   select role from family_members
--     where family_id = '<FAM_F>' and user_id = '<uid_new>';
--   → đúng role_to_assign của invite
