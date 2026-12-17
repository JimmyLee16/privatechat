# Parallel Execution Plan — phân bổ sub-agent song song không conflict

> Phạm vi: `docs/supervision-fix-plan.md` (Wave 1–2) + Phase 1 của `docs/settings-plan.md` (Wave 3).
> **Mọi quá trình thực hiện PHẢI ghi vào `docs/tasklog.md` — nghiêm cấm bỏ trống** (yêu cầu chủ dự án).
> Số migration trong 2 doc plan cũ (0033/0034, 0028+) là **placeholder logic**. Số THẬT pre-allocate theo thứ tự apply: supervision = `0029` (A1) / `0030` (A4), Settings P1 = `0031` (C1), Wave 4 = `0032`/`0033`. **`0028` đã bị workstream games chiếm** (`0028_game_types_canvas.sql` — docs/games-polish-plan.md).

## 0. Quy tắc chống conflict (R1–R7)

| # | Quy tắc |
|---|---|
| R1 | **1 file = 1 chủ trong 1 wave** — ma trận file bên dưới là ràng buộc cứng, agent không được sửa file ngoài danh sách giao |
| R2 | **`types/database.ts` không ai được sửa** — agent giao "type snippet" trong báo cáo, coordinator gộp 1 lần ở integration |
| R3 | **Migration**: số pre-allocate riêng (0029→A1, 0030→A4, 0031→C1), file mới. Agent KHÔNG apply — coordinator apply qua Supabase MCP + chạy advisors. Trước khi tạo file migration PHẢI glob `supabase/migrations/*.sql` để kiểm tra trùng số (bài học 0028) |
| R4 | **Contract-first**: §1 là interface cố định; agent implement đúng contract, không tự nghĩ ra tên RPC/error code/props |
| R5 | **File page lớn chỉ 1 "integrator"** (`family/[childId]/settings/page.tsx`, `/settings/page.tsx`) — agent khác giao component file mới + props contract, integrator mount |
| R6 | Agent chỉ chạy `npx tsc --noEmit` (chỉ fix lỗi thuộc file mình sở hữu, lỗi file ngoài báo lại nguyên văn) — **KHÔNG** chạy `npm run build` (coordinator giữ, tránh race `.next`), **KHÔNG** commit |
| R7 | Coordinator: impact (GitNexus) trước dispatch; `detect_changes` trước commit |

## 1. Contracts (cố định trước khi dispatch)

### 1.1. RPC `request_group_member(p_conv uuid, p_user uuid)` — security definer

Tạo `contact_requests` cho **mỗi bên là con** trong cặp (caller, p_user):

| Điều kiện | Row tạo |
|---|---|
| Caller là con | `(child_id = caller, contact_id = p_user, conversation_id = p_conv)` |
| `p_user` là con | `(child_id = p_user, contact_id = caller, conversation_id = p_conv)` |
| Cả hai là con | **2 rows** (cả hai dòng trên) |
| Không ai là con | `raise 'not_needed'` → client fallback insert thường |

Guards (thứ tự check): caller phải là member conv → `not_member`; `same_family` hoặc đã `is_approved_contact` (2 chiều) → `not_needed`; p_user đã là member → `already_member`; đã có pending row trên (conv, cặp đó) → `already_pending`. Partial unique index chống dup: index 0022:42-44 `(child_id, contact_id, conversation_id) where status='pending'` (đã có sẵn — giữ nguyên).

### 1.2. `get_or_create_dm` — behavior mới

| Nhánh gate fail | Hành vi |
|---|---|
| Con → adult (hiện tại, giữ nguyên) | Conv pending, member = con, 1 request `(con, adult)` |
| **Con A → con B** (mới) | Conv pending, member = **cả 2**, 2 requests `(A,B)` + `(B,A)` |
| **Adult → con** (mới, thay `raise 'not_allowed'`) | Conv pending, member = **cả 2**, 1 request `(con, adult)` |
| Cả hai adult (unreachable) | `raise 'not_allowed'` (safety) |

- Nhánh conv-pending-tồn-tại (`0022:76-98`): caller **là member** của conv pending → return conv (không raise) — để adult mở lại conv đang chờ của mình; giữ `raise 'pending_approval'` cho non-member.
- Re-request sau denied (`0022:91-92`): giữ hành vi + nhánh con→con tạo đủ 2 rows.
- Error codes giữ nguyên: `blocked`, `pending_approval`, `not_allowed`.
- `msg_insert` không đổi — guard `approval_pending` (`0022:38`) khóa composer mọi member.

### 1.3. Approve route (`/api/family/contacts/approve`)

Sau khi set request = approved + upsert `approved_contacts` + upsert members (giữ nguyên, idempotent): **chỉ** `update conversations set approval_pending = false` khi `count(contact_requests where conversation_id = req.conversation_id and status = 'pending') = 0` → enforce luật cả-2-bên-duyệt, đóng lỗ hổng cross-approval.

### 1.4. Reject route (`/api/family/contacts/reject`)

Set request = denied **+ auto-deny mirror pair**: các pending rows cùng `conversation_id` với `(child_id = req.contact_id, contact_id = req.child_id)` → `status = 'denied'`. KHÔNG đụng request khác trên cùng conv (tránh lan sang request group không liên quan). Conv pending không đổi (khoá vĩnh viễn cho lượt xin này; con re-request được).

### 1.5. `parent_title`

- `family_members.parent_title text check (parent_title in ('dad','mom','guardian'))` — nullable (null = "Phụ huynh" generic)
- RPC `set_own_parent_title(p_title text)`: security definer, chỉ self + `role='parent'`, validate giá trị hoặc null
- Đăng ký: khi role = "Ba mẹ" hiển thị SegmentedControl 3 lựa chọn "Bố 🛡️ / Mẹ 🛡️ / Phụ huynh khác" (preselect "Mẹ" theo persona design), lưu vào `options.data.parent_title` của signUp
- `getOrCreateParentFamily` (`_utils.ts`): đọc `raw_user_meta_data.parent_title` (admin.getUser), validate, ghi vào `family_members` khi insert role='parent'

### 1.6. Copy chuẩn UI (tiếng Việt)

| Vị trí | Text |
|---|---|
| Banner pending — trẻ | "Đang chờ ba mẹ duyệt 👀" |
| Banner pending — adult member | "Đang chờ phụ huynh của {tên} duyệt 👀" |
| Toast adult gửi DM cho con | "Đã gửi yêu cầu — chờ ba mẹ bé duyệt 👀" |
| Badge role | "Bố 🛡️" / "Mẹ 🛡️" / "Phụ huynh 🛡️" (fallback null) |
| Audit | "{Bố/Mẹ/Phụ huynh} đã duyệt lúc {giờ}" |

## 2. Wave 1 — Supervision fix (4 agent song song)

| Agent | Việc | File sở hữu (R1) |
|---|---|---|
| **A1 — SQL core** | Migration 0029 (rewrite `get_or_create_dm` + RPC `request_group_member`) + logic approve/reject theo §1.3–1.4 | `supabase/migrations/0029_reverse_requests.sql` (mới) · `app/api/family/contacts/approve/route.ts` · `app/api/family/contacts/reject/route.ts` |
| **A2 — Client DM/group flows** | Adult→con: toast mới + navigate conv pending; group add chuyển sang RPC; dọn error mapping | `lib/hooks/use-user-search.ts` · `components/chats/NewChatSheet.tsx` · `components/chat/AddMemberSheet.tsx` · `app/(app)/contacts/page.tsx` |
| **A3 — Chat pending UI** | Banner pending hiện cho MỌI member (trẻ/adult), badge list, header subtitle | `app/(app)/chat/[id]/page.tsx` · `components/chat/ChatHeader.tsx` · `components/chats/ConversationItem.tsx` |
| **A4 — parent_title backend** | Migration 0030 + bước chọn lúc đăng ký + ghi title tại `getOrCreateParentFamily` | `supabase/migrations/0030_parent_title.sql` (mới) · `app/(auth)/register/page.tsx` · `app/api/family/_utils.ts` |

Deliverables mỗi agent: (1) code đúng ownership; (2) type snippet cho `types/database.ts` (nếu có); (3) block TASKLOG tiếng Việt; (4) lệch contract nếu bắt buộc + lý do; (5) lỗi tsc ở file ngoài ownership (báo nguyên văn, không fix).

## 3. Integration protocol (coordinator — tuần tự sau Wave 1)

1. Merge A1: review SQL (đối chiếu contract từng dòng) → apply `0029` qua Supabase MCP → `get_advisors` security → ghi tasklog
2. Merge A4: review + apply `0030` → advisors → tasklog
3. Merge A2 → A3 (code)
4. Gộp type snippets vào `types/database.ts` (R2)
5. Gates: `npm run lint` + `npx tsc --noEmit` + `npm run build` — phải sạch; lỗi thì fix trong ownership tương ứng
6. Test ma trận T1–T6 (docs/supervision-fix-plan.md §2.4) — bằng SQL thủ công qua MCP + review flow client
7. `node .gitnexus/run.cjs detect-changes --scope all --repo .` trước khi đề nghị commit
8. Mỗi bước trên có 1 entry tasklog

## 4. Wave 2 — sau khi Wave 1 merge (2 agent song song)

| Agent | Việc | File sở hữu |
|---|---|---|
| **B1 — Badge & audit UI** | Badge "Bố/Mẹ 🛡️" (MemberRow, /settings), audit "{title} đã duyệt lúc…" (ContactRequestCard, KeyResetCard), populate `SearchContact.tag` scope cùng family + render ContactRow/NewChatSheet | `components/family/MemberRow.tsx` · `components/family/ContactRequestCard.tsx` · `components/family/_shared.tsx` · `app/(app)/settings/page.tsx` · `app/(app)/family/page.tsx` (KeyResetCard là hàm local tại :456) · `lib/hooks/use-family.ts` · `lib/hooks/use-user-search.ts` · `components/chats/NewChatSheet.tsx` · `components/chats/ContactRow.tsx` |
| **B2 — Smoke test & docs** | `scripts/smoke-reverse-requests.mjs` (pattern `scripts/smoke-recovery.mjs`, phủ T1–T6 + chạy thật) + capture cấu hình DB webhook (`supabase_hooks`) vào `docs/db-schema.md` | 2 file mới/sửa kể trên, không đụng code app |

## 5. Wave 3 — Settings Phase 1 (6 agent song song, sau khi Wave 2 merge)

### Contracts

- **`0031_family_phase1.sql` (C1)**: `child_controls` + `screen_time_enabled bool default false`, `screen_time_minutes int`, `content_filter_enabled bool default true`; bảng `child_usage_daily(child_id uuid, date date, minutes int, PK (child_id, date))` — RLS: child select/insert-update own row, parent select; RPC `touch_usage(p_delta int)` upsert row hôm nay của `auth.uid()` (chỉ con mới ghi được — check trong definer, không chặn ở RLS); helpers security-definer `calls_allowed(uid)`, `games_allowed(uid)`; wire: `cl_insert` (call_logs) thêm `calls_allowed(auth.uid())`, `gs_insert`/`gm_insert` thêm `games_allowed(auth.uid())` (mở rộng policy 0023, giữ nguyên quiet-check)
- **C2 props**: `ScreenTimePicker({ controls, update })` — pattern `QuietHoursPicker` (options 30m/1h/2h/custom input); `lib/hooks/use-usage.ts`: ping `touch_usage(1)` mỗi 60s khi tab visible (chỉ khi bản thân là con + screen_time_enabled), mirror local Dexie meta `usage:{yyyy-mm-dd}`; component `OverLimitGate` render khoá toàn màn hình "Hết giờ dùng hôm nay ⏰ — quay lại sau {giờ mở}" (con đọc row của mình qua `cc_select` + bảng usage RLS)
- **C3**: callee check `quietStateNow` (lib/utils/quiet.ts) trước ring → `sendQuickDecline reason="quiet"`; caller endReason "Bên kia đang nghỉ 🌙" (mẫu reason "disabled" `use-call.ts:1021`)
- **C4**: `QuietHoursPicker` + dropdown timezone (patch `quiet_timezone`, default 'Asia/Ho_Chi_Minh')
- **C5**: `lib/utils/content-filter.ts` — wordlist tiếng Việt (file riêng, dễ mở rộng) + hàm `maskIfEnabled(text, enabled)`; `MessageList` áp khi `content_filter_enabled` của member con (E2E → client-side render only, note trung thực trong UI như CallsToggle)
- **C6**: `ChatHeader` banner "👁 Ba mẹ có thể xem tin nhắn bạn gửi" khi current user là con + `show_monitoring_banner` (đọc row mình qua cc_select); `MonitorBannerToggle({ controls, update })` pattern GamesToggle
- **C-int**: mount `ScreenTimePicker` + `ContentFilterToggle` + `MonitorBannerToggle` vào `family/[childId]/settings/page.tsx` (thêm section "Giờ dùng hằng ngày" + thêm toggle vào section "Giám sát tôn trọng"); chỉ integrator được sửa page này

### Phân công

| Agent | Việc | File sở hữu |
|---|---|---|
| **C1 — SQL** | Migration 0031 (toàn bộ contract SQL ở trên) | `supabase/migrations/0031_family_phase1.sql` (mới) |
| **C2 — Screen time** | Picker + hook + gate | `components/family/ScreenTimePicker.tsx` (mới) · `lib/hooks/use-usage.ts` (mới) · `components/family/OverLimitGate.tsx` (mới) |
| **C3 — Quiet-call** | Auto-decline quiet + copy caller | `lib/call/use-call.ts` |
| **C4 — Timezone** | Dropdown timezone giờ nghỉ | `components/family/QuietHoursPicker.tsx` |
| **C5 — Content filter** | Wordlist + masking + toggle | `lib/utils/content-filter.ts` (mới) · `components/chat/MessageList.tsx` · `components/family/ContentFilterToggle.tsx` (mới) |
| **C6 — Monitoring banner** | Banner máy con + toggle parent | `components/chat/ChatHeader.tsx` · `components/family/MonitorBannerToggle.tsx` (mới) |
| **C-int — Integrator** | Mount 3 component vào page settings con | `app/(app)/family/[childId]/settings/page.tsx` |

Push screen-time over-limit: KHÔNG làm MVP (gate client là đủ theo settings-plan).

## 6. Wave 4 — Settings Phase 2 (phê duyệt 2026-10-01, đã điều chỉnh theo quyết định chủ dự án)

**BỎ theo lệnh chủ dự án**: auto-lock idle (2.2) — OS tự kill PWA là app tự khoá theo thiết kế; Unlock UX (U1–U4) — iOS ≤17 không có PRF (account passphrase-only), Keychain autofill là phương án tốt nhất và ĐANG CHẠY. **Tin nhắn tự huỷ: CHỈ NGƯỜI LỚN được bật** (tránh con dùng nó lách monitor view).

### Contracts

- **`0032_disappearing.sql` (D1)**: `conversations.disappearing_after interval` (null = tắt) + `messages.expires_at timestamptz` + BEFORE INSERT trigger set expires_at theo conv + RPC `set_disappearing(p_conv, p_after)` security definer — guards: `not_allowed` khi is_child(auth.uid()), `not_member`, `bad_after` (chỉ '24 hours' | '7 days' | '30 days' | null) + msg_select policy (bản MỚI NHẤT, grep) thêm điều kiện `expires_at is null or expires_at > now()` + **pg_cron** (khả dụng, chưa cài): `create extension if not exists pg_cron` + cron job 10 phút `delete from public.messages where expires_at is not null and expires_at < now()` (guard unschedule-if-exists cho idempotent). Ghi chú: storage blob của attachment hết hạn bị mồ côi — defer lifecycle rule.
- **`0033_notify_prefs.sql` (D2)**: `profiles.notify_prefs jsonb` (null = mặc định tất cả true). Shape: `{"message","call","request","security","show_sender_name"}`.
- **D3 — notify prefs consumption**: `lib/push/notify.ts` pushToUsers tự fetch notify_prefs của targets → bỏ user đã tắt type đó; nhóm theo show_sender_name để strip sender_name (signature giữ nguyên — additive internal; impact LOW 4 dependents hưởng tự động) + `components/settings/NotifySheet.tsx` (mới — 4 toggle + "Hiện tên người gửi", RLS self-update) + `app/sw.ts`: wire `navigator.setAppBadge()` (dot, MVP) khi nhận push message & app hidden + `clearAppBadge()` ở notificationclick (TODO cũ :210).
- **D4 — Storage**: `lib/account/storage.ts` (mới — estimate/purge Dexie messages (KHÔNG đụng outbox!)/purge SW blob cache 'pc-attachment-blobs'/storage.persist()) + `components/settings/StorageSheet.tsx` (mới — thanh dung lượng + 2 nút purge + toggle persist).
- **D5 — Export**: `lib/account/export.ts` (mới — đọc plaintext từ chat store memory (unlocked), gộp mọi conv thành 1 file `privatechat-export-{date}.json` + kèm publicKeyFingerprint; THUẦN CLIENT, không upload, KHÔNG thêm dependency zip) + `components/settings/ExportSheet.tsx` (mới — confirm + download).
- **D6 — Delete account**: `app/api/account/delete/route.ts` (mới — re-auth mật khẩu (signInWithPassword verify) → dọn DB theo thứ tự FK (grep on delete: messages → conversation_members → conversations sole-owner → các bảng FK khác) → `admin.auth.admin.deleteUser` → nếu là con: pushToParentsOf security TRƯỚC khi xoá) + `components/settings/DeleteAccountSheet.tsx` (mới — gõ username xác nhận + mật khẩu re-auth + warning E2E không khôi phục).
- **D7 — Avatar ảnh**: `lib/account/avatar.ts` (mới — resize canvas ≤512px, encrypt AES-GCM, upload storage ciphertext, trả path) + `components/ui/AvatarImage.tsx` (mới — fetch + decrypt + objectURL cache) + `components/settings/ProfileSheet.tsx` (upload UI + preview). Callers khác (CallScreen…) render avatar_url ở phase sau.
- **D8 — chat info**: `app/(app)/chat/[id]/info/page.tsx` (safety number section: fingerprint 2 bên qua `publicKeyFingerprint()` (`lib/crypto/identity.ts:86`) + note so-sánh; thay stub disappearing :263 bằng picker — **ẨN với trẻ** theo myRole) + `components/chat/DisappearingPicker.tsx` (mới — Tắt/24h/7 ngày/30 ngày qua RPC set_disappearing, pattern set_conv_muted).
- **D-int (wave 4b, sau khi 4a merge)**: `app/(app)/settings/page.tsx` (mount NotifySheet/StorageSheet/ExportSheet/DeleteAccountSheet + row font-size + AvatarImage trong profile card) + `lib/utils/font.ts` (mới — CSS var `--font-scale` 0.9/1/1.15/1.3, pattern useThemeMode) + `app/globals.css` (thêm var).

### Phân công Wave 4a (8 agent song song)

| Agent | File sở hữu (R1) |
|---|---|
| D1 | `supabase/migrations/0032_disappearing.sql` (mới) |
| D2 | `supabase/migrations/0033_notify_prefs.sql` (mới) |
| D3 | `lib/push/notify.ts` · `components/settings/NotifySheet.tsx` (mới) · `app/sw.ts` |
| D4 | `lib/account/storage.ts` (mới) · `components/settings/StorageSheet.tsx` (mới) |
| D5 | `lib/account/export.ts` (mới) · `components/settings/ExportSheet.tsx` (mới) |
| D6 | `app/api/account/delete/route.ts` (mới) · `components/settings/DeleteAccountSheet.tsx` (mới) |
| D7 | `lib/account/avatar.ts` (mới) · `components/ui/AvatarImage.tsx` (mới) · `components/settings/ProfileSheet.tsx` |
| D8 | `app/(app)/chat/[id]/info/page.tsx` · `components/chat/DisappearingPicker.tsx` (mới) |
| D-int (4b) | `app/(app)/settings/page.tsx` · `lib/utils/font.ts` (mới) · `app/globals.css` |

Impact đã chạy: `pushToUsers` LOW (4 dependents — signature giữ nguyên); `ProfileSheet` LOW (1 caller = D-int, khác wave); `ChatInfoPage` UNKNOWN/0 = route page do Next router mount — không caller tường minh (per rule UNKNOWN: xác nhận bằng text-search — chỉ next routing, không import). `pg_cron` khả dụng (1.6.4, chưa cài). Types 0032/0033 đã pre-merge (conversations.disappearing_after, messages.expires_at, profiles.notify_prefs, RPC set_disappearing).

## 7. Rủi ro & mitigation

| Rủi ro | Mitigation |
|---|---|
| A2 code trước khi 0029 được apply | R4 contract chốt tên RPC/error code; lệch chỉ còn typo — tsc bắt ở gate |
| tsc noise giữa các agent trong cùng workspace | R6: chỉ fix lỗi file mình, lỗi ngoại vùng báo lại |
| Hai agent cùng đụng `types/database.ts` | R2: chỉ coordinator |
| Migration apply song song / sai số | R3: pre-allocate + glob kiểm tra trùng số + chỉ coordinator apply qua MCP |
| Workstream khác chiếm số migration (đã xảy ra với 0028) | R3: bắt buộc glob trước khi tạo; số mới = max(hiện có) + 1 khi dispatch |
| Quên tasklog | Bắt buộc block TASKLOG trong báo cáo agent; coordinator dán vào ngay sau khi nhận kết quả |

## 8. Wave 5 — Privacy (phê duyệt 2026-10-01 tối, sau commit 2d3e4c5)

**Bối cảnh**: đối chiếu multi-session (#37) — security P0 + role trust đã xong bởi session khác; Wave 5 privacy là phần "app chat nổi tiếng" duy nhất chưa ai đụng. Quyết định: report → push security tới ba mẹ của reporter (nếu con); presence reciprocity Telegram-style.

### Contracts
- **`0037_privacy.sql` (E1)**: profiles += `show_presence bool not null default true`, `send_typing bool not null default true`, `about text` (check ≤140, null=chưa đặt) + bảng `user_reports` (id PK, reporter_id/target_id → profiles cascade, reason ∈ spam/harassment/inappropriate/other, note ≤500, status ∈ new/reviewed/dismissed, check reporter≠target) + RLS: ur_insert (reporter_id=auth.uid()), ur_select (self HOẶC is_parent_of(auth.uid(), reporter_id)) + index (reporter_id, created_at desc). Không update/delete policy (service-role only).
- **E2 — presence/typing/about**: chat.ts bootstrap query += show_presence/send_typing (store additive, pattern sendReceipts); gate `sendTyping` theo pref; `joinPresence`/`use-presence` gate theo show_presence **+ reciprocity** (mình ẩn → render offline cho người khác); ProfileSheet += input "Giới thiệu" (≤140, cùng flow save display_name); settings section Quyền riêng tư += 2 Switch row. Impact: joinPresence CRITICAL 6 dependents → signature giữ nguyên.
- **E3 — report**: MemberSheet += nút "Báo cáo người này" → `components/chat/ReportSheet.tsx` (mới — 4 reason chips + note ≤500 + insert user_reports trực tiếp qua RLS) + `app/api/reports/notify/route.ts` (mới — verify reporter === session, nếu reporter là con → pushToParentsOf type security) + toast "Đã gửi báo cáo".
- **E4 (wave 5b sau khi E2 merge)**: notify_tokens Sheet + row trong /settings + route `/api/notify/check` nhận token qua header thay URL query (audit L3).

### Phân công 5a (3 agent song song)

| Agent | File sở hữu |
|---|---|
| E1 | `supabase/migrations/0037_privacy.sql` (mới — glob kiểm số trước) |
| E2 | `lib/realtime/presence.ts` · `lib/hooks/use-presence.ts` · `components/ui/PresenceDot.tsx` · `components/chat/ChatHeader.tsx` · `components/chats/ConversationItem.tsx` · `lib/stores/chat.ts` (chỉ bootstrap query + gate sendTyping) · `components/settings/ProfileSheet.tsx` · `app/(app)/settings/page.tsx` |
| E3 | `components/chat/MemberSheet.tsx` · `components/chat/ReportSheet.tsx` (mới) · `app/api/reports/notify/route.ts` (mới) |
