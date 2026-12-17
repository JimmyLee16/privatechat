# PrivateChat — Security & Performance Audit + Parallel Remediation Plan

**Ngày audit:** 2026-11-18
**Commit audit:** `5539a2f1b9dde81032da7340474e73ba37c57f03` (branch `master`)
**Phạm vi:** toàn app — crypto/E2E, WebAuthn/recovery, API, RLS/Storage, Realtime/WebRTC/Games, frontend/PWA, DB performance.
**Phương pháp:** 6 sub-agent chuyên trách chạy song song + 3 vòng falsification review độc lập + static code/migrations final-state + `npm audit` + Supabase advisors live (read-only).
**Trạng thái:** Audit read-only hoàn tất. File này là kết quả lưu trữ duy nhất + plan thực thi. Chưa sửa code, chưa apply migration.

---

## MỤC LỤC

- Phần I — Báo cáo audit
  - 1. Phạm vi và mức độ kiểm chứng
  - 2. Kết luận điều hành
  - 3. Findings Critical
  - 4. Findings High
  - 5. Findings Medium
  - 6. Hardening mức thấp
  - 7. Dependency security
  - 8. Performance findings
  - 9. Supabase live advisors
  - 10. Review độ chính xác sub-agent
  - 11. Điểm tốt hiện có
  - 12. Giới hạn kiểm chứng
- Phần II — Plan thực thi song song
  - 13. Mục tiêu và non-goals
  - 14. Quy tắc chống conflict (R1–R14)
  - 15. Pre-allocation migration
  - 16. Wave 0 — Baseline & Dependencies
  - 17. Wave 1 — P0 Security (8 lane song song)
  - 18. Wave 2 — P1 Architecture & Privacy (4 lane)
  - 19. Wave 3 — Performance (4 lane)
  - 20. Wave 4 — Integration & QA cuối
  - 21. Status board tổng
  - 22. Dispatch template
  - 23. Definition of Done toàn plan
  - 24. Execution log

---

# PHẦN I — BÁO CÁO AUDIT

## 1. Phạm vi và mức độ kiểm chứng

- Đọc toàn bộ source tại commit `5539a2f`, final-state migrations `0001–0045` (replay tuần tự, tính hotfix/revoke).
- Live check: project Supabase duy nhất có migration history khớp repo tới `0045`; chỉ đọc metadata/advisors, không query nội dung người dùng, không thay đổi DB.
- `npm audit --omit=dev` chạy tại ngày audit.
- Không chạy build/dev, exploit PoC, browser profile hoặc load test. Không sửa file, không git mutation. `git diff` trống tại thời điểm audit.

**Quy ước CONFIRMED:** code path đã được xác minh từ source/migrations + xác nhận chéo bởi verifier độc lập. KHÔNG đồng nghĩa đã khai thác trên production. KHÔNG kết luận Core Web Vitals / bundle bytes / mức tăng hiệu năng bằng số liệu chưa đo.

---

## 2. Kết luận điều hành

Hiện **chưa nên coi app là production-ready** cho hai bảo đảm cốt lõi:

1. **Parental control là security boundary thật.**
2. **E2E vẫn an toàn trước server chủ động độc hại.**

Nhóm rủi ro lớn nhất:

- Nhiều đường **bypass phê duyệt danh bạ của phụ huynh** (SEC-02/03/04).
- Key recovery có đường **tự lấy TOTP rồi tự reset bằng stolen parent session** (SEC-05).
- Cuộc gọi có thể bắt đầu trong pending DM trước khi phụ huynh duyệt (SEC-06).
- Tin hết hạn và plaintext async có thể tồn tại lại trên thiết bị ngoài kỳ vọng (SEC-08/09).
- Account deletion có thể làm mất dữ liệu một phần rồi mới thất bại (SEC-07).
- E2E vẫn phụ thuộc key directory/membership do server cung cấp (SEC-01).
- Performance client chịu ảnh hưởng duplicate realtime work, refresh storm, media memory không giới hạn.

---

## 3. Findings Critical

### SEC-01 — Server chủ động độc hại đạt history qua identity-key substitution + audience injection + backfill

**Trạng thái:** CONFIRMED (conditional — chỉ active malicious server, không phải unauthenticated remote exploit).
**Confidence:** 98%.

**Bằng chứng:**

- Peer public key lấy trực tiếp từ `profiles.identity_public_key`: `lib/crypto/sender-key.ts:151-167`.
- Backfill unwrap sender key từ self-wrap rồi wrap cho audience còn thiếu, mọi key version: `lib/crypto/sender-key.ts:506-526,603-643`.
- Safety fingerprint hiển thị ở `app/(app)/chat/[id]/info/page.tsx:277-301` nhưng chỉ để đối chiếu tay, không chặn wrap/backfill.

**Chuỗi tấn công:**

1. Server trả về member/audience mới cùng public key do server kiểm soát.
2. Client chủ sở hữu sender key chạy backfill.
3. Client wrap các sender-key version có self-wrap cho audience mới.
4. Server dùng private key tương ứng unwrap và giải mã history.

**Điều kiện — phải nói rõ:**

- Chỉ thay public key của một peer đã có wrapped row **không tự động leak history** (backfill dùng `ignoreDuplicates`).
- Stolen session chỉ sửa được public key trên chính tài khoản bị chiếm (`profiles_update` self-only, `0002_rls.sql:85-90`), không tùy ý sửa key nạn nhân khác.
- Chain đầy đủ cần: malicious server **hoặc** membership injection + backfill.

**Hướng xử lý (structural, cần design gate):**

- TOFU/pinning hoặc verified fingerprint cho peer identity keys.
- Chặn encrypt/backfill khi identity key thay đổi chưa được xác nhận.
- Yêu cầu người dùng duyệt audience mới trước khi backfill toàn bộ history.
- Key-transition có chữ ký từ identity cũ khi khả dụng; cân nhắc key-transparency.
- Không truyền đạt claim "server không bao giờ đọc được" mà không ghi rõ điều kiện trust.

---

## 4. Findings High

| ID | Finding + bằng chứng | Impact + điều kiện | Hướng xử lý |
|---|---|---|---|
| **SEC-02** | **Xóa mirrored request bypass consent parent còn lại.** Child xóa pending request của mình: `0039_p1_hardening.sql:86-91`. Approve route upsert cả hai member và mở khóa khi chỉ còn `0 pending`: `contacts/approve/route.ts:58-79`. | Child↔child: một phía xóa request, parent phía kia approve là DM mở thiếu consent. | Không suy "đủ consent" từ `pending=0`; chứng minh mọi phía bắt buộc đều `approved`. Toàn bộ state machine vào RPC transaction; bỏ physical delete cho approval flow. |
| **SEC-03** | **`contacts/approve` confused deputy.** Direct `cr_insert` chỉ kiểm `child_id=auth.uid()`: `0006_family_rls.sql:61-63`. Service-role route thêm `child_id`+`contact_id` vào `conversation_id` được cung cấp: `contacts/approve/route.ts:22-31,50-79`. | Child + parent attacker kiểm soát (hoặc stolen parent session) tạo request giả rồi được cấp membership vào conversation đã biết UUID. Plaintext history còn phụ thuộc key backfill. | Loại direct request insert; validate provenance, loại conversation, membership trước khi service-role cấp member. |
| **SEC-04** | **Race approve/reject trên hai mirrored requests.** `approve/route.ts:37-79`, `reject/route.ts:38-66`. | Một phía `approved`, phía kia `denied`, approve vẫn thấy `0 pending` và mở DM. Guard per-row không bảo vệ cặp request. | Lock theo conversation, xử lý cả hai request trong cùng transaction; chỉ mở khi không có pending/denied mâu thuẫn. |
| **SEC-05** | **Stolen parent session tự lấy TOTP rồi tự reset ngay.** `family/recovery-code/route.ts:17-42`; `keys/reset-request/route.ts:63-147`; `keys/reset-execute/route.ts:30-58`. | Attacker xóa credentials/backups, revoke thiết bị thật, tạo identity mới. KHÔNG giải mã được history cũ (hạ từ Critical → High). | Recovery code chỉ approve reset của child; parent self-reset cần password step-up hoặc co-parent khác approve. |
| **SEC-06** | **Call bypass `approval_pending`; callee/status chưa ràng chặt.** Final `cl_insert`: `0031_family_phase1.sql:129-136`. Caller flow: `lib/call/use-call.ts:443-491`. Notify: `app/api/messages/notify/route.ts:43-78`. | Pending DM đã có hai member → ringing/signaling/push trước parent approval. Callee tùy ý KHÔNG đồng nghĩa gọi được bất kỳ user nào trên Internet. | Thêm `NOT is_conv_approval_pending`, callee phải là peer trong DM hai người, initial `status='ringing'`; notify verify call row thật, caller, callee. |
| **SEC-07** | **Account deletion không atomic, thiếu Storage/session lifecycle.** Hàng chục thao tác tuần tự: `account/delete/route.ts:137-315`; `deleteUser` ở cuối; không Storage remove, không revoke trước cleanup. | Lỗi giữa chừng mất dữ liệu một phần. Supabase có thể từ chối deleteUser khi còn Storage objects; access JWT không tự mất hiệu lực ngay sau delete. | Durable deletion job `pending/deleting/failed`, idempotent retry; xóa Storage bằng Storage API, transaction public cleanup, revoke sessions trước destructive work. |
| **SEC-08** | **Tin hết hạn vẫn tồn tại/render/export từ local cache.** `CachedMessage` không có `expires_at`: `lib/db/index.ts:21-32`. normalize/resync không lọc/reconcile expiry: `lib/stores/chat.ts:530-602,968-1019`. Export: `lib/account/export.ts:138-147`. | Offline hoặc bỏ lỡ realtime DELETE → tin hết hạn vẫn giải mã từ Dexie, xuất hiện trong export. Server cron không bảo vệ bản local. | Persist expiry, chặn decrypt/render/export khi hết hạn, local sweep + reconcile sau reconnect; xóa preview/pin/reply/object URL liên quan. |
| **SEC-09** | **Async completion ghi plaintext lại sau lock/logout.** `lib/stores/chat.ts:1004-1008,1050-1065,1237-1294`; `lib/chat/attachments.ts:200-205`. | Lock trong lúc decrypt/download → Promise cũ hoàn tất sau purge, đưa plaintext trở lại store/blob map. | Session/lock epoch + uid binding; AbortController; kiểm tra epoch ngay trước mọi state/cache write và trước khi tạo object URL. |
| **SEC-10** | **Blind SSRF qua push endpoint.** Subscribe chỉ yêu cầu HTTPS: `push/subscribe/route.ts:39-65`. `webpush.sendNotification` nhận endpoint trực tiếp, không timeout: `lib/push/send.ts:54-68`. | Authenticated attacker khiến server phát HTTPS POST tới host/port/path tùy chọn, gồm internal HTTPS. Response không trả lại attacker, body là ciphertext → blind SSRF/DoS, không phải arbitrary read. | Allowlist push-service origins, chặn private/loopback/link-local sau DNS resolution + tại connect, giới hạn port, timeout, quota subscription/user. |
| **SEC-11** | **Thiết bị phụ callee cắt cuộc gọi đã được thiết bị khác nghe.** Signal chỉ có user ID, không device ID: `lib/call/signaling.ts:37-55`. Echo filter + decline/hangup: `lib/call/use-call.ts:306-406,906-923`. | B1 nghe, B2 vẫn ring; B2 decline/hangup → caller teardown call active. Lỗi availability cao, không nghe lén. | Ngay: bỏ decline sau answer. Sau: device ID được ký, `answeredDev`, answered-elsewhere, chốt thiết bị tham gia call (pattern `docs/call-multidevice-fix.md` §10–12). |

---

## 5. Findings Medium

| Nhóm | Finding | Đánh giá + khuyến nghị |
|---|---|---|
| Key recovery | Child tự execute pending reset sau 24h không parent approval: `reset-execute/route.ts:41-52`; `RecoverySheet.tsx:400-405,464-488`. | **Medium** (không High): có cooldown, parent có thể deny, không đọc history cũ. Execute cần kiểm role/status. |
| Key rotation | Rotation lỗi vẫn send bằng key cũ; parent-set không nằm drift fingerprint: `lib/crypto/sender-key.ts:413-465`; `lib/stores/chat.ts:153-165`. | Fail-open lớp E2E. Sau member/parent removal → chặn send tới khi rotate thành công. |
| Message integrity | AES-GCM không AAD bind `conversation_id/message_id/sender_id/key_version`: `lib/crypto/message.ts:95-109,124-150`. | Server độc hại replay/recontextualize ciphertext cũ; không tạo plaintext tùy ý. Thêm AAD + per-sender sequence/replay detection. |
| Passkey enrollment | Re-auth chỉ dựa số WebAuthn credentials: `webauthn/register/options/route.ts:72-82`. | Stolen session tài khoản passphrase-only đăng ký authenticator mới. Kiểm cả identity/backups, không chỉ `credentials.length`. |
| Reset/TOTP atomicity | TOTP tái sử dụng trong tolerance window; reset xóa trước khi completed; revoke best-effort: `reset-request/route.ts:100-108`; `reset-execute/route.ts:51-76`. | Lưu consumed step/grant single-use; conditional state transition/transaction; không báo "an toàn" khi revoke thất bại. |
| Family invite | `families_select` mọi family role đọc invite code: `0006_family_rls.sql:21-23`. Link/accept không atomic: `family/link/route.ts:34-79`. | **Medium**: account đã thuộc family bị chặn redeem; insider chia sẻ code cho account mới. Tách secret khỏi row client-readable; transaction rotate/consume. |
| Conversation privilege | `cm_insert` không ép role `member`: `0038_h6_oracle_pin.sql:455-470`. | Existing member thêm tài khoản phụ làm admin rồi kick/sửa group. Không phải outsider self-join; block vẫn chặn message. |
| Profile privacy | `profiles_select USING (true)`: `0002_rls.sql:83-90`. Search rỗng trả 30 profiles: `use-user-search.ts:113-121`. | Authenticated user thu hoạch directory + metadata trẻ/cha mẹ. Exact lookup hoặc relationship-scoped directory, projection tối thiểu. |
| Disappearing metadata | Client cung cấp `expires_at` xa vô hạn hoặc `created_at` tùy ý khi INSERT: `0034_disappearing.sql:45-65`; `0039_p1_hardening.sql:52-59` chỉ khóa UPDATE. | Phá server-side retention + ordering/unread. `created_at` offline có use case nhưng cần bound; expiry do server tính. |
| Game visibility | Player đổi private→public; lobby peers đọc session/moves: `0039_p1_hardening.sql:14-31,66-75`; `0026_lobby_withdraw.sql:9-24`. | **Medium**: giới hạn approved lobby peers/cùng family, không toàn Internet. Visibility immutable hoặc cần consent hai phía. |
| Lobby authorization | Lobby peer cancel phòng pending hoặc release `p2_id` người khác: `0026_lobby_withdraw.sql:11-23`; `lib/games/lobby.ts:147-155`. | Availability/DoS trong approved peers. Chỉ host hoặc current p2 được transition tương ứng. |
| Local account isolation | Dexie/outbox không namespace uid: `lib/db/index.ts:92-115`. Logout giữ cached conversations; push không unsubscribe; avatar vào Storage CacheFirst: `app/sw.ts:33-56`. | Thiết bị dùng chung lộ metadata, ciphertext/outbox cũ, notification tên người gửi, avatar cache. Không bằng chứng gửi chéo outbox nhờ RLS. |
| Media/payload validation | Decrypt chỉ `JSON.parse(...) as MessagePayload`; field sai kiểu crash `ChatBubble`: `lib/crypto/message.ts:124-150`; `ChatBubble.tsx:14-21`. | Member độc hại gây conversation-level DoS; không RCE/XSS. Validate schema/length sau decrypt, cô lập lỗi từng message. |
| Content filter | Caption/reply/action sheet/preview bỏ qua filter; query lỗi fail-open. | Parental content filter không phải boundary đáng tin. Mask bằng selector dùng chung; cache last-known setting cho child. |
| Storage retention | Đổi/xóa avatar, disappearing messages, account deletion không có lifecycle xóa object tương ứng. | Avatar plaintext tải được nếu biết path; attachment chủ yếu ciphertext nhưng retained data/chi phí. |
| Notification/webhooks | Notify không gắn chặt event thật; call push giả/replay; webhook static bearer, thiếu idempotency bền vững; rate limit RAM từng instance. | Event ID đã xác minh, idempotency store dùng chung, HMAC body+timestamp, limit theo user/resource, bounded outbound timeout. |
| Game integrity | Battleship reveal theo reported hits, outcome chỉ so điểm; layout chỉ 17 unique: `lib/games/engines/battleship.ts:47-51,109-169`. `seq=INT_MAX` khóa ván. | Sửa outcome/validate hạm đội; cấp sequence server-side, giới hạn move/payload. Leaderboard client-reported không dùng cho phần thưởng. |
| Metadata oracle | `calls_allowed(p_uid)`, `games_allowed(p_uid)` nhận UUID tùy ý: `0031_family_phase1.sql:102-122`. | Dò boolean parental-control của UUID khác. Pin self hoặc chuyển helper private schema. |

---

## 6. Hardening mức thấp

- `presence:global` vẫn còn policy cho authenticated; impact phụ thuộc legacy/malicious client track.
- CSP còn `script-src 'unsafe-inline'`; chưa bật HSTS. Hardening, chưa có XSS khả dụng xác nhận.
- `/games`, `/contacts`, `/calls` không nằm server-side protected prefixes; client gate + RLS vẫn bảo vệ dữ liệu.
- TURN static/public fallback chỉ development; chưa xác nhận production dùng cấu hình này.
- Passphrase backup tối thiểu 8 ký tự phụ thuộc entropy; ưu tiên recovery phrase ngẫu nhiên.
- Secret response (recovery code, initial child password) nên `Cache-Control: no-store` tường minh.
- WebAuthn counter update không predicate monotonic (`lib/keys/webauthn-db.ts:174-183`) — race ghi lùi, giảm clone detection.
- Last-credential delete race có thể xóa hết recovery channels (`webauthn/credentials/route.ts:142-160`).
- Ticket secret fallback từ service-role key + TOTP plaintext fallback trên mọi lỗi RPC (`lib/keys/backup-ticket.ts:28-47`; `lib/keys/totp.ts:101-119`) — giảm defense-in-depth, production cần verify.
- Rate limit WebAuthn RAM per-instance + IP từ header tùy proxy (`lib/rate-limit.ts:1-50`).
- Publish identity key fail-open + cache không invalidation đảm bảo (`use-unlock.ts:239-283`; `sender-key.ts:141-167`).
- Reset execute không atomic + báo thành công khi revoke fail (`reset-execute/route.ts:51-78`).
- Public TURN credential cache quá TTL ~40 phút (`app/api/call/ice/route.ts:28-112`; `lib/call/rtc.ts:47-61`).
- Typing/receipt/presence payload client-controlled; receipt tương lai làm sai trạng thái read (`chat.ts:474-501,668-702`; `presence.ts:93-115`).
- HMAC call signaling không replay/epoch protection; stale SDP/ICE sau ICE restart (`signaling.ts:37-55`; `signal-hmac.ts:15-113`).
- Broadcast inbox gây work tốn kém trước xác thực; spam call ID giả (`use-call.ts:688-742`).
- Push đường chính không strip control/bidi trong `sender_name` (`messages/notify/route.ts:60-78`; `push/notify.ts:57-72`).
- `security_invoker` `unread_counts` không owner-scoped: member query unread của member khác (`0002_rls.sql:204-212`).
- Residual quyền schema `rls` + `search_path=public` thay vì empty path (`0038_h6_oracle_pin.sql:27-52`).

---

## 7. Dependency security

`npm audit --omit=dev` ngày audit — **4 package groups**:

| Package | Hiện trạng | Kết luận chính xác |
|---|---|---|
| `next 16.3.6` | Nhiều advisory, gồm critical RCE Image Optimization/SVG và một số `use cache`; fix `16.4.6`. | **Nâng ưu tiên cao**, nhưng chưa xác nhận RCE khả dụng trong app. Không thấy `next/image`, `use cache`, Server Actions, metadata image routes, `images.remotePatterns`. |
| `sharp 0.35.4` | High advisory librsvg; vá `>=0.35.5`. | Exploitability phụ thuộc đường SVG + runtime; chưa xác nhận reachable. |
| `nodemailer 10.0.10` | Address parsing + regex DoS. | Nâng `>=10.1.4`; chưa chứng minh user-controlled address exploit được flow hiện tại. |
| `source-map-js 1.2.1` | High event-loop DoS. | Transitive; cập nhật `>=1.2.2`, chưa xác định đường xử lý source map không tin cậy production. |

**Không ghi "app đang có unauthenticated RCE đã xác nhận".** Đúng: version có advisory nghiêm trọng, cần nâng + regression test PWA/Serwist/API sau nâng cấp.

---

## 8. Performance findings

### PERF-01 — High: Decrypted attachment Blob URLs không giới hạn bộ nhớ

- File tới 50 MB; download/decrypt tạo thêm ArrayBuffer + plaintext Blob: `lib/chat/attachments.ts:167-186`.
- `blobUrls` Map không LRU/byte cap, chỉ purge khi lock: `lib/chat/attachments.ts:189-210`.
- Không dedupe in-flight download/decrypt cùng path.

**Khuyến nghị:** LRU theo tổng bytes, revoke khi evict/không còn consumer; `Map<path, Promise<string>>` dedupe in-flight; giới hạn tổng bytes/số file/duration/pixel; kiểm size trước `arrayBuffer`; profile heap + Blob sau chuỗi file lớn.

### PERF-02 → PERF-12 — Medium

| ID | Finding | Đánh giá + hướng |
|---|---|---|
| PERF-02 | `ChatPage` + `MessageList` cùng `useMessages`: `chat/[id]/page.tsx:32`; `MessageList.tsx:76`; mỗi hook `openConv/closeConv`: `lib/stores/chat.ts:2074-2080`. | Hai lifecycle open, resync, subscription churn. `markRead` đổi identity theo messages `2082-2090` → RPC lặp. KHÔNG infinite loop/duplicate bubble (có dedupe). Giữ một lifecycle + stable actions. |
| PERF-03 | Hai channel `pgc:{conv}` + `conv:{conv}` cùng xử lý PGC event: `lib/realtime/channels.ts:315-427`; `lib/stores/chat.ts:614-665`. | Cache/decrypt/preview/read side effects chạy trước dedupe cuối. Chọn một nguồn chính + fallback, hoặc dedupe event trước mọi side effect async. |
| PERF-04 | Mỗi notify/focus full `refreshConversations`: `lib/stores/chat.ts:1160-1163,1774-1907`; hai focus listener trên `/chats`. | Không single-flight/coalescing. Query 300 messages TỔNG (không phải 300/conv); chỉ decrypt latest mỗi conv. Gom burst, single-flight, RPC latest-message/unread. |
| PERF-05 | Timeline render toàn bộ, sort/filter/merge nhiều lần; reply lookup có thể O(N²): `MessageList.tsx:97-133,213-337`. | History lớn tăng render cost/DOM nodes. Memo timeline + ID map, memo row, windowing/virtualization. |
| PERF-06 | Search chat decrypt tuần tự tới 500 cached messages mỗi debounce: `chat/[id]/page.tsx:73-86`; `lib/stores/chat.ts:2670-2710`. | Không reuse normalized plaintext, nguy cơ stale result. Generation token, session search cache, bounded concurrency/worker nếu profile xác nhận. |
| PERF-07 | Global listener/disposer không thu hồi khi sign-out/re-init: `lib/stores/chat.ts:1142-1230`. | Nhiều chu kỳ login/logout cộng callback + refresh. Teardown tập trung, idempotent; đo listener sau 3 chu kỳ. |
| PERF-08 | Chat import tĩnh `GamePickerSheet` → registry → toàn bộ 2P engines (`draughts`, quiz data): `chat/[id]/page.tsx:7,286-290`; `GamePickerSheet.tsx:7-8`; `registry.ts:9-19,79-91`. | Dependency graph thật nhưng chưa biết emitted bytes/tree-shaking. Không phải toàn bộ solo games. Tách metadata nhẹ, dynamic-load picker/engine; xác nhận bundle analyzer. |
| PERF-09 | Mỗi game move khởi tạo engine + replay toàn bộ move log: `use-game-session.ts:139-167`. | N lần append = O(N²) replay, chưa tính realtime/storage/egress. State trong ref, chỉ apply delta; snapshot/paginate tải ban đầu. |
| PERF-10 | Email/push/contact notify/account delete fan-out tuần tự hoặc unbounded `Promise.allSettled`, thiếu timeout: `notify/email/route.ts:73-92,182-225`; `push/send.ts:60-67`; `account/delete/route.ts:137-315`. | Queue/background jobs, batch queries, bounded concurrency, provider timeouts. |
| PERF-11 | Poll fallback `.gte(created_at,cursor)` nhận lại tin mới nhất, vẫn decrypt/fetch phụ khi idle: `lib/stores/chat.ts:380-403,968-1018`. | Cursor loại trừ `(created_at,id)`, bỏ qua row đã xử lý, backoff+jitter. |
| PERF-12 | Contact gate/child controls/family dashboard refetch + waterfall độc lập: `use-family.ts:46-150`; `settings/page.tsx:108-118`. | Cache theo quan hệ/session, chia sẻ snapshot, `Promise.all` nhánh độc lập. Quick wins mức thấp–trung. |

---

## 9. Supabase live advisors

Migration history project khớp repo tới `0045`.

### Performance

- **58 `auth_rls_initplan` warnings** trên nhiều policy public + realtime.
- **12 unindexed foreign keys**: `contact_requests.conversation_id`, `game_moves.player_id`, `game_sessions.created_by/winner_id`, `pinned_messages.message_id/pinned_by`, các audit FK khác.
- **5 unused indexes** (INFO).

**Diễn giải:** bằng chứng live về cấu hình/nguy cơ scale. Bảng còn nhỏ (147 messages, 294 game moves) → **không tuyên bố đang có sự cố production**. Áp dụng `(select auth.uid())` + helper inlinable theo docs Supabase, nhưng phải so `EXPLAIN (ANALYZE, BUFFERS)` với role thật. Index theo query plan; không tạo đại trà/xóa unused chỉ dựa advisor.

### Security

- **35 SECURITY DEFINER executable** — cần phân loại, **không phải 35 lỗ hổng**: nhiều function là RPC chủ đích; trigger/event-trigger functions không exploit chỉ vì được liệt kê. Finding cụ thể: `calls_allowed/games_allowed` nhận arbitrary UUID.
- 4 bảng `family_recovery_codes`, `user_key_backups`, `webauthn_challenges`, `webauthn_credentials` RLS không policy: đúng mô hình **service-only deny-by-default**, không public exposure.
- **Leaked Password Protection tắt** — nên bật nếu phù hợp chính sách Auth.
- `citext` trong `public` — hardening mức thấp.
- Health advisors: không finding.

---

## 10. Review độ chính xác sub-agent

Báo cáo ban đầu **không được đưa nguyên văn**. Điều chỉnh quan trọng sau falsification review:

| Claim ban đầu | Kết quả sau review |
|---|---|
| Parent self-reset **Critical** | **Hạ High**: account/key takeover + mất khả năng đọc history thật, nhưng không giải mã history cũ. |
| Thay peer public key là đọc được history | **Một phần đúng**: cần audience/member mới hoặc missing wrapped row + backfill. Malicious-server chain hợp lệ. |
| Child tự reset 24h **High** | **Hạ Medium**: có cooldown, parent deny được; phạm vi tài khoản/key child. |
| Family member tự redeem invite code trên chính account | **Sai chi tiết**: route chặn account đã thuộc family. Claim đúng: insider chia sẻ code cho account mới; hạ Medium. |
| `callee_id` tùy ý = gọi được bất kỳ user nào | **Quá rộng**: notify/inbox chỉ chứng minh rõ callee là member; bypass approval vẫn High. |
| `cm_insert` outsider self-join + vô hiệu block | **Quá rộng**: caller phải qua membership/consent gates; block chặn message. Admin-role injection hợp lệ. |
| Refresh lấy 300 tin/conv + decrypt toàn bộ | **Sai**: 300 tin tổng, chỉ decrypt latest mỗi conv. Duplicate refresh vẫn hợp lệ. |
| Hai `useMessages` perf **High** | **Hạ Medium**: duplicate work/subscription churn, không infinite loop/duplicate bubble nhờ dedupe. |
| Private→public game **High** | **Hạ Medium**: audience mở rộng chỉ approved lobby peers/cùng family, dữ liệu game. |
| Chat kéo toàn bộ game engines/solo games | **Một phần**: registry + 2P engines chứng minh; chưa chứng minh mọi solo game/số bytes. |
| SVG blob XSS xác nhận | **Không đưa vào confirmed**: chưa có top-level open flow, chưa kiểm chứng browser/CSP inheritance. |
| 35 definer functions = 35 lỗ hổng | **Không chấp nhận**: phân tích từng function; phần lớn intended RPC/trigger. |
| Next.js critical advisory = app có RCE | **Không đủ bằng chứng**: version/advisory thật, feature cần thiết chưa thấy trong repo. |

**Nhận xét tổng thể:** chất lượng phát hiện kỹ thuật tốt, nhưng nhiều báo cáo ban đầu phóng đại severity hoặc gộp điều kiện khai thác. Báo cáo này đã điều chỉnh theo bằng chứng cuối.

---

## 11. Điểm tốt hiện có

- ECDH P-256 → HKDF-SHA256 → AES-GCM; IV ngẫu nhiên; domain separation (`senderkey-v1` / `signal`).
- Private identity key runtime non-extractable; lock xóa identity + sender-key references.
- Dexie/outbox chủ yếu chỉ chứa ciphertext; plaintext purge khi lock.
- WebAuthn challenge TTL + delete-on-use atomic; UV required; backup ticket HMAC/timing-safe.
- Call signaling reject khi thiếu/sai MAC; cross-check call log.
- Push notification không chứa message body.
- Tất cả bảng public có RLS; service-only tables deny-by-default.
- Storage private, MIME whitelist, file-size cap.
- Không `dangerouslySetInnerHTML` từ message plaintext; sink duy nhất theme script tĩnh.
- Presence scoped; outbox backoff/single-flight; latest-message query gom thay vì N+1.
- Nhiều lỗi cũ đã migration sau sửa đúng; audit không tính lại lỗi đã đóng.

---

## 12. Giới hạn kiểm chứng

- Static audit + advisors; không exploit/PoC, không browser/runtime profile, không build/lint/tsc, không EXPLAIN/negative RLS test với JWT thật.
- Migration history khớp nhưng chưa so hash nội dung policy từng bản.
- GitNexus index cùng commit nhưng stale do untracked docs; không reindex (read-only constraint), `explain` taint không khả dụng — đã bù bằng query/context/impact + đọc mã.
- `npm audit` đúng ngày audit; advisory mới có thể xuất hiện sau.
- Các giới hạn threat model đã khai báo (no forward secrecy, honest-child oversight, client-trust calls/games) không tính là bug mới.

---

# PHẦN II — PLAN THỰC THI SONG SONG

## 13. Mục tiêu và non-goals

**Mục tiêu:**

1. Đóng mọi finding High trở lên trước khi ship cho trẻ em.
2. Không phá contract E2E hiện có; mọi thay đổi crypto phải versioned + backward-compatible decrypt.
3. Không conflict: mỗi file đúng 1 owner trong 1 wave; shared files chỉ coordinator.
4. Sau plan: đo lường trước khi tối ưu thêm (không optimize mù).

**Non-goals (không làm trong đợt này):**

- Double Ratchet / forward secrecy / key transparency đầy đủ — cần thiết kế riêng, design gate bắt buộc.
- Server-authoritative game engine (validate luật từng move server-side) — ngoài scope; chỉ structural validation.
- Chống modified child client hoàn toàn — threat model đã chấp nhận honest-child.
- Group call / SFU.
- CSRF rewrite toàn diện — Supabase SSR SameSite=lax đã giảm; chỉ thêm Origin check cho service-role mutations nếu cần.
- Chỉnh `components/screens/**` (reference-only).

---

## 14. Quy tắc chống conflict (R1–R14)

| # | Quy tắc |
|---|---|
| R1 | **1 file = 1 owner trong 1 wave.** Ownership matrix §15–19 là ràng buộc cứng. Agent KHÔNG sửa file ngoài danh sách giao. Cần gì ngoài scope → ghi `// TODO(<task-id>):` trong file của mình + mục "Integration requests" trong báo cáo. |
| R2 | **Shared files chỉ coordinator sửa**: `types/database.ts`, `package.json`, `package-lock.json`, `env.example`, `AGENTS.md`, `docs/*`, `docs/tasklog.md`, file này. Agent giao type snippet/doc snippet trong báo cáo; coordinator gộp 1 lần. |
| R3 | **Migration**: số pre-allocate theo §15; trước khi tạo file PHẢI glob `supabase/migrations/*.sql` để kiểm tra trùng số; số thật = max(hiện có)+1 nếu đã bị chiếm. Agent KHÔNG apply — coordinator apply tuần tự sau khi code lane tương ứng đã merge. KHÔNG sửa migration cũ đã tồn tại. |
| R4 | **Contract-first**: các contract §15.2 chốt trước khi dispatch; agent implement đúng contract, không tự nghĩ tên RPC/error code/props. Lệch contract bắt buộc phải báo lý do trong deliverable. |
| R5 | **File page lớn chỉ 1 owner**: `app/(app)/settings/page.tsx`, `app/(app)/chat/[id]/page.tsx`, `app/(app)/contacts/page.tsx` — mỗi wave đúng 1 lane; lane khác cần mount → giao component file mới + props contract, owner/integrator mount. |
| R6 | **Không chạy `npm run build`** (coordinator giữ, tránh race `.next`). Agent verify: `npx tsc --noEmit` + `npm run lint`; chỉ fix lỗi thuộc file mình sở hữu, lỗi file ngoài báo nguyên văn. Agent games thêm `npx tsx scripts/smoke-engines.ts`. |
| R7 | **Git**: agent KHÔNG commit/push/rebase/reset. Nếu user yêu cầu commit: coordinator chạy `node .gitnexus/run.cjs detect-changes --scope all --repo .` trước; `partial/truncated` = chưa sạch, re-run. |
| R8 | **GitNexus impact trước khi edit symbol**: `node .gitnexus/run.cjs impact "<symbol>" --direction upstream --repo .`. `risk HIGH/CRITICAL` → dừng, báo coordinator. `UNKNOWN` → xác nhận caller bằng text search, không coi 0 caller là an toàn. |
| R9 | **Secrets**: KHÔNG đọc `.env.local`/secret values; chỉ `env.example`. KHÔNG log/redact thiếu trong output. |
| R10 | **Remote DB**: agent KHÔNG execute DDL/DML/user-data query. Coordinator apply migration + advisors. Test RLS negative bằng local/staging + SQL script mới do lane viết (`scripts/qa/<lane>-*.sql`), không chạy trên production. |
| R11 | **Test files**: mỗi lane tạo file test/script riêng `scripts/qa/<lane-id>-*.ts|sql`; KHÔNG sửa `scripts/smoke-engines.ts` (riêng GAMES). |
| R12 | **Plaintext discipline**: KHÔNG ghi plaintext vào Dexie/IndexedDB; mọi thay đổi `lib/db` phải giữ rule "ciphertext only" (`lib/db/index.ts:10-18`). Thay đổi crypto phải versioned, decrypt legacy vẫn chạy. |
| R13 | **Không phụ thuộc lẫn trong runtime**: lane A gọi API lane B đang làm → code theo contract §15.2; nếu contract chưa tồn tại khi tsc, báo lỗi nguyên văn trong deliverable, không tự sửa file người khác. |
| R14 | **Báo cáo bắt buộc mỗi agent**: (1) summary; (2) files changed; (3) impact GitNexus đã chạy + risk; (4) tests đã chạy + kết quả; (5) deviations từ contract + lý do; (6) integration requests (file ngoài ownership); (7) tasklog block (coordinator dán vào `docs/tasklog.md`). |

---

## 15. Pre-allocation migration + Contracts

### 15.1 Migration numbering (max hiện có = `0045`)

| Số | File | Lane | Phạm vi |
|---|---|---|---|
| 0046 | `0046_contact_consent_tx.sql` | W1-A | RPC quyết định contact request nguyên tử, bỏ physical delete, provenance request, single-use family code, invite state machine. |
| 0047 | `0047_key_recovery_hardening.sql` | W1-B | Consume TOTP step, reset state machine, child cooldown gate, WebAuthn counter monotonic. |
| 0048 | `0048_call_authorization.sql` | W1-C | `cl_insert` + `approval_pending` + callee/status; callsig policy ràng; (optional) accepted_dev column. |
| 0049 | `0049_notification_integrity.sql` | W1-D | Webhook event idempotency, rate-limit buckets, (optional) push endpoint domain metadata. |
| 0050 | `0050_account_deletion_lifecycle.sql` | W1-F | Deletion job state machine, storage cleanup jobs, message expires server-enforce (INSERT trigger). |
| 0051 | `0051_game_authz_moves.sql` | W1-G | Game visibility immutable, lobby actor rules, move RPC server seq/caps, initial state enforcement. |
| 0052 | `0052_privacy_profile_rls.sql` | W2-I | Profile directory scope, family invite code column-scoped, `cm_insert` role, `calls_allowed/games_allowed` pin, presence global drop, unread view owner-scoped. |
| 0053+ | do coordinator cấp theo `max+1` tại dispatch | W2/W3 | Identity key transitions (nếu design gate duyệt), RLS perf initplan/indexes, conversation summary RPC. |

> Lưu ý: nếu session khác đã chiếm 0046+ → lane tự dời số theo `max+1`, báo coordinator trong deliverable (R3).

### 15.2 Contracts freeze

**C1 — Contact decision (W1-A):**

- RPC `decide_contact_request(p_request_id uuid, p_decision text)` — `p_decision IN ('approve','deny','cancel')`, security definer, `auth.uid()` check bên trong.
- State machine: `pending → approved|denied|cancelled` (conditional UPDATE `WHERE status='pending'`).
- Approve: (1) lock conversation; (2) validate caller là parent của `child_id`; (3) validate provenance — DM: `conversations.type='dm'` + `dm_key` khớp cặp; group: caller có quyền quyết theo `request_group_member`; (4) với child↔child: cấm mở khóa khi tồn tại row pending/denied mâu thuẫn; (5) upsert `approved_contacts` + members chỉ khi qua mọi check; (6) set `approval_pending=false` chỉ khi KHÔNG còn row `pending` hoặc `denied` trên conv.
- Cancel: chỉ child của request, mark `cancelled`, conv giữ khóa.
- Bỏ `cr_delete` physical delete; `cr_insert`/`cr_update` revoke từ authenticated.
- Family code: RPC `redeem_family_code(p_code)` — `SELECT ... FOR UPDATE` family, kiểm TTL, insert membership + controls + rotate trong cùng transaction; lỗi rotate = rollback toàn bộ.
- Family invite: RPC `decide_family_invite(p_invite, p_decision)` — conditional status transition, kiểm inviter còn parent/verified khi accept.

**C2 — Key reset (W1-B):**

- `reset-execute`: role check — child KHÔNG execute pending qua cooldown; chỉ approved (hoặc parent/unlinked + cooldown).
- TOTP consume: `family_recovery_codes.last_used_step bigint` — verify match trả step; route gọi `consume_recovery_step(p_family, p_step)` atomic `WHERE last_used_step IS NULL OR last_used_step < p_step`; reject nếu đã dùng.
- Parent self-TOTP: reset-request chỉ nhận `recovery_code` khi requester role = child; parent/unlinked dùng password hoặc RPC co-parent `approve_key_reset` (đã có self_not_allowed 0039).
- WebAuthn counter: update `WHERE stored_counter < :newCounter` hoặc RPC `bump_counter` monotonic; 0 rows → reject assertion (clone detection).
- Secret responses (`recovery-code`, reset flow): `Cache-Control: no-store`.

**C3 — Call authorization (W1-C):**

- `cl_insert` thêm: `NOT is_conv_approval_pending(conversation_id)`; callee là member khác caller của cùng DM 2 người; `status='ringing'` enforced (CHECK hoặc column-grant).
- `calls_allowed(callee_id)` kiểm khi accept.
- Client: caller/callee check pending trước khi insert/ring.
- Multi-device theo `docs/call-multidevice-fix.md` §10–12: `CallSignal.dev`, `accepted_dev`, reason `answered_elsewhere`/`declined_elsewhere`, `CallEndReason` mở rộng, bump `CALL_ENGINE_VERSION`, KHÔNG guard `call.hangup` copy-paste (10.3.4).
- Push notify (W1-D dùng contract này): với `type='call'` bắt buộc `call_id` tồn tại + `status='ringing'` + caller đúng + target chỉ `callee_id` + `approval_pending` false.

**C4 — Push/notify (W1-D):**

- `validate_notification_event()`: message → row tồn tại + caller là sender/member; call → theo C3; report → reporter đúng + idempotent theo `report_id`.
- Idempotency: bảng `webhook_events(id text pk, created_at)` hoặc `notification_dedupe(event_id text pk)`; event_id do client gửi, route verify + insert-or-ignore.
- Push endpoint: allowlist hostname (FCM/APNs push service domains), chặn private/loopback/link-local sau resolve + tại connect, timeout 5s, cap subscriptions/user.
- Webhook: HMAC raw body + `X-Timestamp` (±5 phút) + event id; secret per-endpoint (`PUSH_WEBHOOK_SECRET` tách `EMAIL_WEBHOOK_SECRET` nếu coordinator duyệt env).
- Rate limit: giữ `rateLimit` sync hiện tại cho route không nhạy cảm; thêm `rateLimitPersistent` async (DB bucket `rate_limit_buckets`) cho webhook + notify; KHÔNG đổi signature `rateLimit` cũ trong wave này (R4).

**C5 — Local state (W1-E):**

- `CachedMessage` thêm `expires_at: string | null` (Dexie v3).
- Session epoch: `let chatSessionEpoch = 0`; `beginSessionScope(uid)` tăng epoch + trả token; mọi async completion (`resyncConv`, `openConv`, `attachmentUrl`) capture token và check trước khi write; AbortController cho fetch.
- Logout: gọi `unsubscribeFromPush()` TRƯỚC `signOut()`, trong cả 2 flow (Settings + UnlockScreen).
- Dexie namespace: thêm cột `owner_uid` trên messages/conversations/outbox; đọc lọc theo `me`; signout clear `convsLoaded`, profiles, members, outbox pump state (giữ outbox ciphertext để retry khi login lại cùng account, KHÔNG gửi chéo account khác).

**C6 — Account deletion (W1-F):**

- Bảng `account_deletion_jobs(id, uid, status, step, error, created_at, updated_at)` + `storage_cleanup_jobs(conv_id, message_id, status, attempts)`.
- Route: create job → worker sequential: (1) revoke sessions global; (2) Storage list+remove theo prefix; (3) DB cleanup transaction; (4) `deleteUser` cuối; (5) mark done. Mỗi step idempotent, resume được.
- Disappearing storage: cron chỉ xóa DB row hiện tại; cleanup job với `{conv_id}/{message_id}/` prefix qua Storage API (KHÔNG SQL delete storage.objects).

**C7 — Game moves (W1-G):**

- RPC `append_game_move(p_session_id, p_kind, p_payload) returns game_moves row` — server cấp `seq = max+1` có lock session, kiểm player active, `seq <= 2147483646`, payload bytes cap (vd 16KB), số move cap theo game (vd 512).
- KHÔNG validate luật game server-side (non-goal); client engine vẫn validate; kết quả vẫn client-trust.
- `visibility` immutable: revoke UPDATE cột; `cancel` chỉ `p1_id`; `release p2_id` chỉ host hoặc p2 hiện tại.

**C8 — Identity trust (W2-H, design gate):**

- KHÔNG code trước khi user/coordinator duyệt thiết kế. Đề xuất default:
  - TOFU pinning client-side (Dexie `peer_key_pins`): lần đầu thấy key = lưu; đổi key = chặn send/backfill + surface "Xác minh danh tính" UI.
  - `encryptMessage(..., context?: AADContext)` optional: v1 legacy decrypt vẫn chạy; send mới dùng v2 AAD `{conv,msg,sender,key_version,type}`.
  - Backfill: chỉ audience đã có pin verified; audience mới yêu cầu user duyệt trước khi wrap history.
- Fingerprint UI: giữ hiển thị + thêm trạng thái verified/pending.

---

## 16. Wave 0 — Baseline & Dependencies

| Task | Owner | Files | Mô tả | Verify | Status |
|---|---|---|---|---|---|
| W0-01 | Coordinator | — | Baseline gates: `npm run lint`, `npx tsc --noEmit`, `npm run build`; ghi kết quả; glob migrations chốt số pre-allocation. | Build xanh, không lỗi mới. | ⬜ |
| W0-02 | DEPS (1 agent solo) | `package.json`, `package-lock.json` | Nâng `next@16.4.6`, `sharp>=0.35.5`, `nodemailer>=10.1.4`, `source-map-js>=1.2.2`. KHÔNG `npm audit fix --force`. Đọc docs Next 16 tại `node_modules/next/dist/docs/` sau nâng cấp. | Lint+tsc+build xanh; smoke PWA + `/api/*` thủ công; `npm audit --omit=dev` = 0. | ⬜ |
| W0-03 | Coordinator | — | Sau W0-02 xanh: unfreeze Wave 1; tạo branch/tasklog entry nếu user yêu cầu. | — | ⬜ |

**Lưu ý:** Wave 1 KHÔNG start nếu W0-02 đỏ. Không lane nào khác đụng package files (R2).

---

## 17. Wave 1 — P0 Security (8 lane song song)

### W1-A — Contact & Family consent (fix SEC-02/03/04 + family invite races)

| Mục | Giá trị |
|---|---|
| Files sở hữu | `supabase/migrations/0046_contact_consent_tx.sql` (mới) · `app/api/family/contacts/approve/route.ts` · `app/api/family/contacts/reject/route.ts` · `app/api/family/link/route.ts` · `app/api/family/invites/route.ts` · `app/api/family/invites/accept/route.ts` · `app/api/family/invites/decline/route.ts` · `app/api/family/invite/rotate/route.ts` · `app/api/family/_utils.ts` (nếu cần) · `scripts/qa/w1a-contact-consent.sql` (mới) |
| Forbidden | `app/api/family/contacts/notify/route.ts` (W1-D) · `lib/hooks/use-family.ts` (W2-I) · mọi file khác |
| Contract | C1 §15.2 |
| Verify | `npx tsc --noEmit` + `npm run lint`; SQL negative tests: (1) fake request conversation_id tùy ý → decision reject; (2) delete mirrored pending → conv KHÔNG mở; (3) race approve/deny → nhất quán; (4) concurrent redeem same code → chỉ 1 thành công; (5) expired invite/inviter revoked → reject. |
| Deliverable | Báo cáo theo R14 + SQL results + type snippets nếu schema đổi. |

### W1-B — Key recovery & WebAuthn (fix SEC-05 + Medium recovery + hardening)

| Mục | Giá trị |
|---|---|
| Files sở hữu | `supabase/migrations/0047_key_recovery_hardening.sql` (mới) · `app/api/keys/**` · `app/api/webauthn/**` · `app/api/family/recovery-code/route.ts` · `lib/keys/**` · `components/auth/RecoverySheet.tsx` · `components/auth/PassphraseSheet.tsx` · `components/settings/DevicesSheet.tsx` · `scripts/qa/w1b-recovery.sql` (mới) |
| Forbidden | `lib/crypto/**` (W2-H) · `components/settings/EnrollSheet.tsx`, `BackupSheet.tsx` (W2-H) · `lib/hooks/use-unlock.ts` (W2-H) |
| Contract | C2 §15.2 |
| Verify | (1) parent GET code → self reset-request recovery_code → reject; (2) child pending + 24h → execute reject; (3) parent/unlinked pending + 24h → execute OK; (4) same TOTP step dùng 2 lần → lần 2 reject; (5) race execute → 1 lần; (6) concurrent counter updates → monotonic; (7) concurrent last-credential delete → 1 qua guard. |
| Deliverable | R14 + SQL results. |

### W1-C — Call authorization & multi-device (fix SEC-06 + SEC-11)

| Mục | Giá trị |
|---|---|
| Files sở hữu | `supabase/migrations/0048_call_authorization.sql` (mới) · `lib/call/**` · `lib/stores/call.ts` · `components/call/**` · `app/(app)/call/**` · `app/api/call/ice/route.ts` · `lib/call/device-id.ts` (mới) · `scripts/qa/w1c-call.sql` (mới) |
| Forbidden | `app/api/messages/notify/route.ts` (W1-D) · `lib/realtime/**` (W3-PERF-A) · `app/(app)/chat/**` |
| Contract | C3 §15.2 + `docs/call-multidevice-fix.md` §10–12 (single source of truth). |
| Verify | (1) pending DM insert call_logs → RLS reject; (2) callee ngoài DM → reject; (3) initial status ≠ ringing → reject; (4) multi-device T1–T10 theo doc; (5) hangup hợp lệ sau answer KHÔNG bị guard chặn (10.3.4); (6) TURN cache không quá TTL; (7) smoke: `npx tsx scripts/smoke-engines.ts` vẫn xanh (không đụng games). |
| Deliverable | R14 + device test notes (nếu chưa chạy 2 thiết bị thật, ghi rõ UNTESTED-ON-DEVICE). |

### W1-D — Push/Notify integrity & SSRF (fix SEC-10 + Medium notify/webhook)

| Mục | Giá trị |
|---|---|
| Files sở hữu | `supabase/migrations/0049_notification_integrity.sql` (mới) · `app/api/push/**` · `app/api/messages/notify/route.ts` · `app/api/family/contacts/notify/route.ts` · `app/api/reports/notify/route.ts` · `app/api/notify/**` · `lib/push/send.ts` · `lib/push/notify.ts` · `lib/push/toast.ts` · `lib/email/**` · `lib/rate-limit.ts` · `supabase/functions/**` · `scripts/qa/w1d-notify.ts` (mới) |
| Forbidden | `lib/push/subscribe.ts`, `app/sw.ts` (W1-E) · `app/api/call/ice/route.ts` (W1-C) |
| Contract | C4 §15.2 |
| Verify | (1) endpoint private/loopback/host lạ → reject subscribe; (2) notify call không có row ringing thật → reject; (3) replay webhook cùng event_id → chỉ 1 lần gửi; (4) HMAC sai/timestamp cũ → reject; (5) email/push có timeout, không unbounded concurrency. |
| Deliverable | R14 + env additions cần coordinator (nếu tách webhook secret). |

### W1-E — Local state security (fix SEC-08 + SEC-09 + Medium account isolation + PERF-07)

| Mục | Giá trị |
|---|---|
| Files sở hữu | `lib/db/index.ts` · `lib/db/outbox.ts` · `lib/stores/chat.ts` · `lib/account/export.ts` · `lib/push/subscribe.ts` · `app/(app)/settings/page.tsx` · `components/auth/UnlockScreen.tsx` · `scripts/qa/w1e-local.test.ts` (mới) |
| Forbidden | `lib/chat/attachments.ts`, `app/sw.ts`, media components (W1-E2) · `lib/crypto/**` (W2-H) · MessageList/perf files (W3) |
| Contract | C5 §15.2 |
| Verify | (1) tin hết hạn offline → không render/export sau reconnect; (2) lock giữa decrypt → plaintext KHÔNG quay lại store; (3) logout → không push sau signOut; (4) account A logout → B login không thấy metadata/outbox của A; (5) outbox account A KHÔNG gửi dưới phiên B. |
| Deliverable | R14 + Dexie migration version note. |

### W1-E2 — Media & device lifecycle (fix PERF-01 + Medium media/storage/SW)

| Mục | Giá trị |
|---|---|
| Files sở hữu | `lib/chat/attachments.ts` · `lib/account/avatar.ts` · `lib/account/storage.ts` · `app/sw.ts` · `components/sw-register.tsx` · `components/settings/ProfileSheet.tsx` · `components/chat/ImageViewer.tsx` · `components/chat/VoiceBubble.tsx` · `components/chat/AttachmentPicker.tsx` · `components/chat/ComposerBar.tsx` · `scripts/qa/w1e2-media.test.ts` (mới) |
| Forbidden | `lib/stores/chat.ts`, `lib/db/**` (W1-E) · `lib/crypto/message.ts` (W2-H) |
| Contract | Giữ signature `attachmentUrl()`, `dropAttachmentUrls()`, `cacheAttachmentBlob()` — W1-E gọi API này, không đổi shape. |
| Verify | (1) in-flight dedupe cùng path; (2) LRU byte cap revoke evicted; (3) 10 file ~50MB tuần tự → heap quay về baseline; (4) avatar KHÔNG vào `pc-attachment-blobs` cache; (5) logout purge avatar object URLs; (6) SVG/active MIME reject; (7) voice duration cap. |
| Deliverable | R14 + memory profile numbers nếu chạy được (không bắt buộc nếu không có thiết bị). |

### W1-F — Account deletion & storage lifecycle (fix SEC-07 + Medium storage retention + message expiry server)

| Mục | Giá trị |
|---|---|
| Files sở hữu | `supabase/migrations/0050_account_deletion_lifecycle.sql` (mới) · `app/api/account/delete/route.ts` · `components/settings/DeleteAccountSheet.tsx` · `lib/account/deletion.ts` (mới) · `lib/account/storage-cleanup.ts` (mới) · `supabase/functions/storage-janitor/**` (mới) · `scripts/qa/w1f-deletion.sql` (mới) |
| Forbidden | `lib/account/avatar.ts`, `lib/account/storage.ts` (W1-E2) · `lib/account/export.ts` (W1-E) |
| Contract | C6 §15.2 |
| Verify | (1) fault injection từng step → job resume đúng, không partial unaccounted; (2) Storage objects xóa bằng Storage API TRƯỚC deleteUser; (3) sessions revoke trước destructive; (4) disappearing message hết hạn → storage object được cleanup job xóa; (5) idempotent re-run. |
| Deliverable | R14 + env additions (JOB webhook secret nếu cần). |

### W1-G — Game authorization & integrity (fix Medium game visibility/lobby/integrity/seq + PERF-09)

| Mục | Giá trị |
|---|---|
| Files sở hữu | `supabase/migrations/0051_game_authz_moves.sql` (mới) · `lib/games/api.ts` · `lib/games/lobby.ts` · `lib/games/engines/battleship.ts` · `lib/hooks/use-game-session.ts` · `components/games/boards/RpsBoard.tsx` · `components/games/boards/BattleshipBoard.tsx` · `scripts/smoke-engines.ts` · `scripts/qa/w1g-games.ts` (mới) |
| Forbidden | `lib/games/registry.ts`, `components/games/GamePickerSheet.tsx` (W3-PERF-C) · chat store/pages |
| Contract | C7 §15.2 |
| Verify | (1) private→public UPDATE → permission denied; (2) non-host cancel/release → denied; (3) `seq=INT_MAX` → server reject trước insert; (4) Battleship false-report reveal → outcome KHÔNG trao thắng khi thiếu 17 hit thật; (5) layout rải rác → reveal reject; (6) `smoke-engines` 42/42 + negative tests pass; (7) replay incremental — không re-init engine toàn bộ mỗi event. |
| Deliverable | R14 + smoke results. |

### Wave 1 integration (Coordinator, tuần tự)

1. Review từng lane theo R14; đọc diff; kiểm R8 impact logs.
2. Merge thứ tự: W1-A → W1-B → W1-C → W1-D → W1-E → W1-E2 → W1-F → W1-G (mỗi lane 1 tasklog entry).
3. Gộp type snippets vào `types/database.ts` (R2) sau migrations đã review.
4. Apply migrations 0046→0051 TỪNG CÁI: staging/local trước → SQL negative tests của lane → production (maintenance window; rollback script sẵn). Sau mỗi apply: `get_advisors` security + performance.
5. Gates full: `npm run lint` + `npx tsc --noEmit` + `npm run build` + `npx tsx scripts/smoke-engines.ts` — sạch.
6. `node .gitnexus/run.cjs detect-changes --scope all --repo .` — không partial/truncated.
7. Chỉ commit khi user yêu cầu.

---

## 18. Wave 2 — P1 Architecture & Privacy (4 lane, sau Wave 1 merge)

### W2-H — Identity trust & message integrity (SEC-01 + Medium AAD/rotation/publish + C8) — **DESIGN GATE**

| Mục | Giá trị |
|---|---|
| Pre-condition | Coordinator + user duyệt thiết kế C8 §15.2 trước khi code. KHÔNG tự chọn protocol. |
| Files sở hữu | `lib/crypto/**` · `lib/hooks/use-unlock.ts` · `lib/stores/unlock.ts` · `lib/hooks/use-monitor.ts` · `lib/stores/chat.ts` · `lib/db/index.ts` · `lib/db/outbox.ts` · `components/auth/EnrollFace.tsx` · `components/settings/EnrollSheet.tsx` · `components/settings/BackupSheet.tsx` · `app/(app)/chat/[id]/info/page.tsx` · `scripts/qa/w2h-crypto.test.ts` (mới) |
| Forbidden | `lib/keys/**` (W1-B, đã merge) · `components/chat/MessageList.tsx` v.v. (W2-K) |
| Tasks | (1) TOFU pin + verified-state UI; (2) chặn send/backfill khi key đổi chưa verified; (3) AAD v2 optional + decrypt legacy; (4) rotation fail-closed + parent-set drift; (5) publish identity key check error + read-back fingerprint + cache invalidation; (6) payload schema validation sau JSON.parse; (7) enroll re-auth check identity/backups không chỉ credentials. |
| Verify | (1) v1 message cũ decrypt OK; (2) v2 message thiếu AAD đúng → reject; (3) replay ciphertext đổi metadata → reject; (4) peer đổi key chưa verified → send/backfill block + UI prompt; (5) publish fail → KHÔNG báo thành công; (6) payload `{text:{}}` → LockedBubble, không crash. |
| Deliverable | R14 + ADR thiết kế cuối + migration snippet nếu cần server table. |

### W2-I — Privacy RLS & directory (Medium family/profile/cm_insert/oracles/presence/unread)

| Mục | Giá trị |
|---|---|
| Files sở hữu | `supabase/migrations/0052_privacy_profile_rls.sql` (mới) · `lib/hooks/use-user-search.ts` · `lib/hooks/use-family.ts` · `components/chats/NewChatSheet.tsx` · `components/chats/ContactRow.tsx` · `app/(app)/contacts/page.tsx` · `scripts/qa/w2i-privacy.sql` (mới) |
| Forbidden | `app/api/family/**` (W1-A, đã merge — chỉ đọc) · `lib/games/**` |
| Tasks | (1) `profiles_select` scope: self + shared-conv + same-family + approved contact qua RPC `get_directory_profiles`; (2) families: tách `invite_code` khỏi client select, chỉ trả qua parent-only API; (3) `cm_insert` ép `role='member'` cho non-creator; (4) `calls_allowed/games_allowed` pin `p_uid = auth.uid()`; (5) drop `presence:global` policies; (6) `unread_counts` owner-scoped view/RPC. |
| Verify | SQL: (1) stranger SELECT profiles → chỉ directory cho phép; (2) child SELECT families → không thấy invite_code; (3) member insert admin alt → reject; (4) `calls_allowed('<uuid khác>')` → lỗi/false; (5) presence:global subscribe → denied; (6) unread view của người khác → 0 rows. |
| Deliverable | R14 + SQL results + type snippets. |

### W2-K — Content filter & message UI safety (Medium content filter + payload surfaces)

| Mục | Giá trị |
|---|---|
| Files sở hữu | `lib/utils/content-filter.ts` · `components/chat/MessageList.tsx` · `components/chat/ChatBubble.tsx` · `components/chat/MessageActionSheet.tsx` · `components/chat/AttachmentBubble.tsx` · `components/chats/ConversationItem.tsx` · `scripts/qa/w2k-filter.test.ts` (mới) |
| Forbidden | `lib/stores/chat.ts` (W2-H) · `app/(app)/chat/[id]/page.tsx` (W3) |
| Tasks | (1) Mask selector dùng chung: bubble + caption + reply + pin + action sheet + preview + search result; (2) cache last-known filter setting; child + filter state unknown → fail-CLOSED (mask), không fail-open; (3) export của child qua filter (integration request nếu `lib/account/export.ts` cần — ghi request, coordinator gán). |
| Verify | (1) caption attachment từ bị cấm → mask; (2) long-press action sheet → mask; (3) offline/query lỗi → mask (không lộ); (4) adult không bị mask. |
| Deliverable | R14 + integration requests. |

### W2-L — Server config hardening (Low CSP/proxy/protected routes)

| Mục | Giá trị |
|---|---|
| Files sở hữu | `next.config.ts` · `proxy.ts` · `app/layout.tsx` · `scripts/qa/w2l-headers.test.ts` (mới) |
| Forbidden | `app/sw.ts` (W1-E2) · `env.example` (coordinator) |
| Tasks | (1) Thêm `/games`, `/contacts`, `/calls` vào PROTECTED_PREFIXES; (2) fail-CLOSED khi thiếu Supabase env ở production (NODE_ENV=production), dev giữ fail-open để skeleton chạy; (3) CSP nonce nếu Next 16 + Serwist hỗ trợ sạch (đọc docs `node_modules/next/dist/docs/`); nếu không khả thi không phá build → ghi lại, giữ `unsafe-inline` + khuyến nghị follow-up; (4) HSTS chỉ khi production HTTPS domain xác nhận (env flag); (5) `X-Content-Type-Options`, Referrer-Policy giữ nguyên. |
| Verify | Headers test: mỗi response có CSP/frame-ancestors; `/games` anonymous → 302 `/login`; production thiếu env → 500 fail-closed (không render shell). |
| Deliverable | R14 + notes CSP nonce khả thi hay không. |

### Wave 2 integration (Coordinator)

1. Merge W2-H (SAU design gate) → W2-I → W2-K → W2-L.
2. Types snippets → `types/database.ts`; doc snippets → `docs/crypto.md`, `docs/db-schema.md`.
3. Apply migration 0052 nếu W2-I có → advisors.
4. Gates full + smoke + detect-changes (R6/R7).

---

## 19. Wave 3 — Performance (4 lane, sau Wave 2)

### W3-PERF-A — Chat realtime & store (PERF-02/03/04/05/06/07/11)

| Mục | Giá trị |
|---|---|
| Files sở hữu | `lib/stores/chat.ts` · `lib/realtime/channels.ts` · `lib/realtime/presence.ts` · `lib/hooks/use-conversations.ts` · `app/(app)/chat/[id]/page.tsx` · `components/chat/MessageList.tsx` · `components/chat/ChatBubble.tsx` · `app/(app)/chats/page.tsx` · `components/chats/ConversationList.tsx` · `scripts/qa/w3a-chat-perf.ts` (mới) |
| Forbidden | `lib/games/**` (W3-PERF-C) · `lib/hooks/use-family.ts` v.v. (W3-PERF-E) |
| Tasks | (1) Một lifecycle: page giữ `useMessages`, `MessageList` nhận `messages` prop (bỏ hook nội bộ); (2) `markRead` stable theo convId, dedupe theo newest message; (3) dedupe PGC event theo `(message id, event type, edited_at/deleted_at)` TRƯỚC side effects; một nguồn PGC chính + fallback; (4) `refreshConversations` single-flight + coalesce 250–1000ms; một focus listener duy nhất; (5) memo timeline + ID map + memo row; windowing nếu >300 tin; (6) search: generation token + session plaintext cache + bounded concurrency; (7) teardown tập trung idempotent; (8) poll cursor loại trừ `(created_at,id)`. |
| Verify | Network waterfall: cold open = 1 lifecycle; burst 10 tin = 1 refresh; không duplicate decrypt cho cùng message; profile 100/500/1000 tin commit duration giảm so baseline; listener count ổn định sau 3 login/logout. |
| Deliverable | R14 + measurement numbers trước/sau. |

### W3-PERF-C — Games bundle & lobby (PERF-08 + lobby spam)

| Mục | Giá trị |
|---|---|
| Files sở hữu | `lib/games/registry.ts` · `lib/games/meta.ts` (mới) · `components/games/GamePickerSheet.tsx` · `components/games/LobbySection.tsx` · `app/(app)/games/page.tsx` · `scripts/qa/w3c-bundle.md` (mới, ghi kết quả) |
| Forbidden | `app/(app)/chat/[id]/page.tsx` (W3-PERF-A) · `lib/hooks/use-game-session.ts` (W1-G, đã merge) |
| Tasks | (1) Tách `GAME_META`/`gameMeta` sang `lib/games/meta.ts`; `registry.ts` re-export cho compat; (2) `GamePickerSheet` import meta KHÔNG import engines; (3) chat page dynamic import picker (integration request cho W3-PERF-A nếu cần — coordinator gán); (4) lobby refetch debounce + bỏ qua update không đổi. |
| Verify | (1) `GamePickerSheet` bundle KHÔNG chứa `draughts`/quiz data (bundle analyzer); (2) chat first-load giảm; (3) smoke-engines xanh; (4) lobby spam host → 1 refetch coalesced. |
| Deliverable | R14 + bundle sizes trước/sau. |

### W3-PERF-D — DB performance (PERF live advisors)

| Mục | Giá trị |
|---|---|
| Files sở hữu | Migration 0053+ (coordinator cấp số; file mới) · `scripts/qa/w3d-rls-explain.sql` (mới) |
| Forbidden | Bất kỳ file app/lib nào |
| Tasks | (1) Viết migration: `(select auth.uid())` initplan cho các policy advisor liệt kê; helper inlinable trong private schema nếu khả thi; indexes cho 12 FK missing + composite `(conversation_id, status)` contact_requests + `game_moves(player_id)` + pinned/game_sessions; (2) EXPLAIN scripts trước/sau; (3) KHÔNG drop unused indexes (cần workload dài hơn). |
| Verify | Coordinator chạy EXPLAIN (ANALYZE, BUFFERS) với role thật staging; advisors performance sau apply: `auth_rls_initplan` = 0 hoặc chỉ còn intentional; `unindexed_foreign_keys` = 0. |
| Deliverable | R14 + EXPLAIN plans trước/sau. |

### W3-PERF-E — Query gates & dashboards (PERF-12)

| Mục | Giá trị |
|---|---|
| Files sở hữu | `lib/hooks/use-user-search.ts` · `lib/hooks/use-family.ts` · `lib/hooks/use-usage.ts` · `lib/games/enabled.ts` · `lib/utils/content-filter.ts` (cache-only, giữ semantics W2-K) · `app/(app)/family/**` · `app/(app)/settings/page.tsx` · `components/family/**` · `components/chat/ChatHeader.tsx` · `scripts/qa/w3e-queries.ts` (mới) |
| Forbidden | Chat pages (W3-PERF-A) · games pages (W3-PERF-C) |
| Tasks | (1) Cache gate theo user/session, invalidate khi family/contact đổi; (2) contacts effect chỉ phụ thuộc stable key của `dmPeers`; (3) search AbortController; (4) family dashboard `Promise.all` nhánh độc lập; (5) shared loader child controls. |
| Verify | Contact gate ấm = 0 request; family dashboard latency giảm (sum → max); controls 1 query/chat-open. |
| Deliverable | R14 + request counts. |

### Wave 3 integration (Coordinator)

1. Merge W3-PERF-A → W3-PERF-C → W3-PERF-D → W3-PERF-E.
2. Apply migration W3-PERF-D sau EXPLAIN approval → advisors.
3. Gates full + build bundle compare + detect-changes.

---

## 20. Wave 4 — Integration & QA cuối (Coordinator solo)

| # | Task | Kết quả kỳ vọng |
|---|---|---|
| 1 | Full gates: `npm run lint` + `npx tsc --noEmit` + `npm run build` | 0 lỗi |
| 2 | `npx tsx scripts/smoke-engines.ts` | 42/42 (hoặc con số mới sau thêm tests) |
| 3 | Chạy toàn bộ `scripts/qa/*` security negative tests | Tất cả PASS |
| 4 | Supabase advisors security + performance | Không có Critical/High mới; initplan+unindexed FK = 0 |
| 5 | `node .gitnexus/run.cjs detect-changes --scope all --repo .` | Sạch, không partial/truncated |
| 6 | Cập nhật `docs/db-schema.md`, `docs/crypto.md`, `docs/tasklog.md`, `AGENTS.md` (nếu conventions đổi) | Docs khớp code |
| 7 | RUM/Lighthouse + React Profiler + memory profile theo §8 khuyến nghị | Số liệu baseline→after ghi lại |
| 8 | Commit (chỉ khi user yêu cầu), theo thứ tự wave | Clean history |

---

## 21. Status board tổng

| Lane | Wave | Files | Status |
|---|---|---|---|
| W0-DEPS | 0 | package.json/lock | ✅ 2026-11-20 |
| W1-A Contact/Family | 1 | 0046 + family routes | ✅ code/static review 2026-11-20; SQL runtime chưa chạy |
| W1-B Recovery/WebAuthn | 1 | 0047 + keys/webauthn | ✅ code/static review 2026-11-20; SQL runtime chưa chạy |
| W1-C Calls | 1 | 0048 + lib/call | ✅ code/static review 2026-11-20; device/SQL chưa chạy |
| W1-D Push/Notify | 1 | 0049 + push/notify/email | ✅ code/static review 2026-11-20; provider/SQL chưa chạy |
| W1-E Local state | 1 | db/chat/export/settings | ✅ code/static review 2026-11-20; browser race chưa chạy |
| W1-E2 Media/SW | 1 | attachments/avatar/sw | ✅ code/static review 2026-11-20; browser profile chưa chạy |
| W1-F Deletion | 1 | 0050 + delete route/jobs | ✅ code/static review 2026-11-20; Auth/Storage/SQL chưa chạy |
| W1-G Games | 1 | 0051 + games | ✅ code/static review 2026-11-20; SQL runtime chưa chạy |
| W2-H Crypto trust | 2 | crypto/unlock/chat | ✅ code/static review 2026-11-20; browser/PRF chưa chạy |
| W2-I Privacy RLS | 2 | 0052 + search/family UI | ✅ code/static review 2026-11-20; SQL runtime chưa chạy |
| W2-K Content filter | 2 | filter + chat UI | ✅ 16/16 QA + integration hoàn tất |
| W2-L Server config | 2 | next.config/proxy/layout | ✅ 7/7 QA; nonce deferred |
| W3-PERF-A Chat perf | 3 | chat store/realtime/UI | ✅ 14/14 QA 2026-11-20 |
| W3-PERF-C Games bundle | 3 | registry/meta/picker | ✅ 47/47 QA; engines tách khỏi chat graph |
| W3-PERF-D DB perf | 3 | 0053 + EXPLAIN | ✅ code/static review; EXPLAIN chưa chạy |
| W3-PERF-E Query gates | 3 | hooks/family/contacts | ✅ 7/7 QA 2026-11-20 |
| W4 Final QA | 4 | coordinator only | ✅ static QA 2026-11-20; runtime follow-up pending |

---

## 22. Dispatch template (mỗi agent)

```
Task: <W?-?>
Audit ref: docs/security-performance-audit-2026-11-18.md §<finding IDs>
Quy tắc: đọc §14 R1–R14 TRƯỚC. Chỉ đọc file này + source thuộc ownership.
Allowed files: <chính xác từ lane table>
Forbidden: <chính xác>
Contracts: §15.2 <C?>
GitNexus: impact mỗi symbol trước edit (R8); HIGH/CRITICAL → dừng báo coordinator.
Verify: <từ lane table> — KHÔNG build (R6).
KHÔNG: commit, migration apply, đọc .env.local, sửa shared files, sửa file ngoài ownership (R2/R7/R9/R10).
Deliverable: R14 — summary, files, impact risks, test results, deviations, integration requests, tasklog block.
```

---

## 23. Definition of Done toàn plan

- [ ] Mọi finding High trở lên có fix hoặc documented decision (accept risk + lý do).
- [ ] Security negative tests §17–18 tất cả PASS trên staging.
- [ ] `npm run lint` + `npx tsc --noEmit` + `npm run build` + smoke engines sạch.
- [ ] Supabase advisors: không Critical/High mới; RLS initplan = 0; unindexed FK = 0.
- [ ] Perf: không regression; các quick wins đo được số liệu trước/sau.
- [ ] Docs khớp code; tasklog đầy đủ từng wave.
- [ ] `detect-changes --scope all` sạch trước commit.
- [ ] Không plaintext rò rỉ vào Dexie/IndexedDB/log (review thủ công + rule R12).

---

## 24. Execution log

- `2026-11-18` — Coordinator — Audit read-only 9 sub-agents (6 chuyên trách + 3 falsification) hoàn tất; báo cáo + plan này được ghi vào file duy nhất; KHÔNG sửa code, KHÔNG apply migration, KHÔNG git mutation. `git diff` trống tại thời điểm audit; file này là thay đổi duy nhất theo yêu cầu chủ dự án.
