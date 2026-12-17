# Supervision Fix Plan — Reverse Contact Requests & Parent Labels

> Nguồn: audit 2026-09 (2 sub-agent: trace push flows + role model). Kiểm chứng trực tiếp từ code, mọi số dòng lấy tại thời điểm audit.
> Migration mới nhất: `0027` → plan này dùng `0033`/`0034` (giả định `0028–0032` đã cấp cho `settings-plan.md`).
> Quyết định đã chốt với chủ dự án: **cả 2 bên duyệt** · **adult thấy conv pending** · **parent_title chỉ display-only**.

## 1. Vấn đề đã xác minh

### 1.1. Chiều ngược contact request không push — root cause

Push layer **vô tội**: edge `push-notify` (`supabase/functions/push-notify/index.ts:103-118`) trigger trên **mọi INSERT** vào `contact_requests`, resolve `parents_of` theo `record.child_id` — direction-agnostic. Vấn đề nằm ở tầng tạo dữ liệu:

| Kịch bản | Request row | Push parent | Bằng chứng |
|---|---|---|---|
| Con → người lạ | ✅ `child_id = con` | ✅ | `0022_pending_dm.sql:131-132` |
| Người lớn → con | ❌ **Không tồn tại** — `get_or_create_dm` raise `not_allowed` ngay | ❌ | `0022:109-111` (comment chủ đích: "request phải do con khởi xướng") |
| Con A → con B (khác family) | ⚠️ `child_id` = con khởi xướng — **sai bên** | ❌ Push về parents bên A; bên B mù hoàn toàn (RLS `cr_select` không thấy row) | `0022:131` insert `values (v_me, ...)` |
| Thêm con vào group | ❌ `cm_insert` fail cả statement, client chỉ toast lỗi | ❌ | `0019_cm_insert_creator_fn.sql:41-42`, `AddMemberSheet.tsx:68-71` |

RLS `cr_insert` (`0006_family_rls.sql:61-63`: `child_id = auth.uid()`) khóa luôn mọi đường insert "hộ con" từ phía người ngoài — chỉ có thể sửa trong hàm security-definer.

### 1.2. Lỗ hổng cross-approval (nghiêm trọng hơn bug gốc)

Con A xin chat con B → request chỉ về parents của A. Khi **parents A duyệt**, `app/api/family/contacts/approve/route.ts:52-63` tự động:
1. Upsert **cả 2 đứa** vào conv
2. Clear `approval_pending = false`

→ **Con B có DM hoạt động với A mà parents B không bao giờ được hỏi** — không row, không push, không realtime. `msg_insert` chỉ check membership + approval_pending nên B nhắn tin bình thường.

### 1.3. Role bố/mẹ — hiện trạng

- `family_members.role CHECK ('parent','child')` (`0005:22`) — không có cột relation/title/gender nào trong 27 migration
- UI dùng "ba mẹ"/"Phụ huynh" generic; mock có `tag: "Ba"/"Mẹ"` (`lib/mock/data.ts:19,25`) nhưng `SearchContact.tag` **không bao giờ được populate từ DB** (`use-user-search.ts:114-126`)
- Audit biết chính xác **ai** hành động (`decided_by`, `approved_by`, `updated_by`, `approver_id`) nhưng không có nhãn bố/mẹ
- Push/email broadcast **mọi** parents (`push/send/route.ts:140`, `notify/email/route.ts:85`)
- **Không có flow co-parent join family** (mã mời chỉ dành cho con — `api/family/link/route.ts:52-56`; duy nhất 1 dòng code cả app ghi `role='parent'`: `_utils.ts:70`)

## 2. Fix 1 — Reverse-direction requests (`0033_reverse_requests.sql`)

### 2.1. SQL

1. **Rewrite `get_or_create_dm`** — thay `raise 'not_allowed'` (`0022:109-111`) bằng 2 nhánh:
   - **Adult → con chưa duyệt**: tạo conv `approval_pending=true`, member = **cả hai** (adult thấy conv + banner, composer khoá bởi guard có sẵn `0022:38`) + insert `contact_requests(child_id = con bị nhắn, contact_id = adult)`. Security-definer nên không vướng `cr_insert`.
   - **Con A → con B**: insert **2 rows** — `(child_id=A, contact_id=B)` và `(child_id=B, contact_id=A)` cùng `conversation_id`.
   - **Nhánh conv-pending-tồn-tại** (`0022:76-98`): caller đã là member của conv pending → **return conv** thay vì raise (adult mở lại conv đang chờ của mình).
2. **RPC mới `request_group_member(p_conv, p_child)`** (security-definer): thay vì `cm_insert` fail khi thêm con vào group → tạo request scoped-theo-conv (`child_id = con được thêm`).
3. **Approve route** (`api/family/contacts/approve/route.ts:52-63`): clear `approval_pending` **chỉ khi count(requests pending trên conv) = 0** — enforce luật cả-2-bên-duyệt, đóng lỗ hổng cross-approval.
4. **Deny route**: từ chối request nào → **auto-deny request pending còn lại trên cùng conv** (tránh zombie một bên approved / một bên denied).

### 2.2. Client

- `use-user-search.ts:169-170`: adult → con giờ thành công; toast "Đã gửi yêu cầu — chờ ba mẹ bé duyệt" (mẫu `NewChatSheet.tsx:59`)
- Pending banner phía adult: pattern có sẵn `chat/[id]/page.tsx:204-216`, thêm nhánh theo `approval_pending`
- Phía con bị nhắn: là member → thấy conv + banner "Đang chờ ba mẹ duyệt" (có sẵn, không code thêm)
- `AddMemberSheet.tsx:72-81` → chuyển sang RPC `request_group_member`
- `useChildConversations` / `subscribeContactRequests` không đổi — RLS `cr_select` cho parents bên B thấy row mới tự nhiên

### 2.3. Push — KHÔNG sửa gì

Webhook INSERT → `parents_of` chạy đủ push + email + realtime cho mọi chiều.

⚠️ **Ops note**: cấu hình webhook `contact_requests` đang chỉ tồn tại trên Supabase Dashboard (Database → Webhooks), không nằm trong repo → capture vào `docs/db-schema.md` khi làm mục này để không mất khi đổi môi trường.

### 2.4. Ma trận test sau khi sửa

| # | Kịch bản | Kỳ vọng |
|---|---|---|
| T1 | Con → người lạ | Push parents con (giữ nguyên hành vi cũ) |
| T2 | Adult → con | Conv pending + push parents con + email |
| T3 | Con A → con B | 2 request; cả 2 bên nhận push; conv mở chỉ khi cả 2 duyệt |
| T4 | Parents A duyệt, B chưa | Conv vẫn khoá |
| T5 | Parents A deny | Request của B tự denied; conv khoá cho lượt xin này |
| T6 | Thêm con vào group | Request theo conv thay vì toast fail |

## 3. Fix 2 — `parent_title` display-only (`0034_parent_title.sql`)

1. **Migration**: `family_members.parent_title text CHECK in ('dad','mom','guardian')` (null = "Phụ huynh" generic)
2. **Đăng ký**: parent thêm bước chọn "Bố/Mẹ/Phụ huynh" → `raw_user_meta_data` → ghi vào `family_members` tại `getOrCreateParentFamily` (`app/api/family/_utils.ts:52-73`); sửa được trong `/family` (policy self-update riêng cho cột này)
3. **Hiển thị**:
   - Badge `components/family/MemberRow.tsx:58`: "Bố 🛡️" / "Mẹ 🛡️" thay "Ba mẹ"
   - Badge `/settings:241`: theo title
   - Audit: "Mẹ đã duyệt lúc…" từ `decided_by` join `parent_title` (ContactRequestCard, KeyResetCard)
   - Populate `SearchContact.tag` (scope cùng family) — UI đã vẽ sẵn ở `NewChatSheet.tsx:198`
4. **Types**: cập nhật `types/database.ts` (section hand-maintained `:1321-1345`); các query `eq("role","parent")` không đổi — column nullable, không break

**Không làm** (đã chốt): co-parent invite flow, per-parent push targeting.

## 4. Thứ tự thực thi & kiểm thử

1. `0033` SQL → client fixes → test ma trận T1–T6
2. `0034` → types → UI badges
3. Sau mỗi bước: `npm run lint` + `npx tsc --noEmit` + `npm run build` sạch
4. RLS/function mới theo pattern `is_quiet_blocked` (definer + policy chèn)
5. KHÔNG đụng: push pipeline, game engines, crypto sender-key (audience parents đã đúng mọi-parents theo thiết kế)
