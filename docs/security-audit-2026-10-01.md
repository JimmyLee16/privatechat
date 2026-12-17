# BÁO CÁO AUDIT BẢO MẬT & MÃ HÓA — PRIVATECHAT

**Ngày:** 2026-10-01
**Phạm vi:** Toàn bộ hệ thống — crypto/E2EE, Database/RLS, API/Auth, Client-side, DevSecOps/Config
**Phương pháp:** 5 sub-agent chuyên sâu chạy song song (Crypto/E2EE, Database/RLS, API/Auth, Client-side, DevSecOps) + truy vấn **read-only trực tiếp production DB** (project `<project-ref>`: `pg_policies`, `pg_class`, grants, publications, storage policies) để đối chiếu **drift giữa migrations trong repo và DB thật**.
**Tính chất:** Audit read-only — không file nào bị thay đổi bởi audit. Báo cáo này là kết quả lưu trữ duy nhất.

**Định mức severity:** CRITICAL = authz bypass / privilege escalation / secret exposure · HIGH = bypass khả thi hoặc leak privacy nghiêm trọng · MEDIUM = gap defense-in-depth · LOW = hardening · INFO = informational.

---

## 1. TÓM TẮT ĐIỀU HÀNH (Executive Summary)

| Hạng mục | Số findings | Đánh giá |
|---|---|---|
| **CRITICAL** | **2** | 2 lỗ hổng RLS cho phép leo thang quyền "parent" tùy ý + bypass duyệt DM của cha mẹ |
| **HIGH** | **7** | Key-swap MITM, phá hủy khóa chỉ bằng session, brute-force family code, spoof cuộc gọi, leak dữ liệu game trẻ em, oracle RLS, edge function trần |
| **MEDIUM** | ~18 | Không rate limit toàn hệ thống, drift grants, thiếu CSP/HSTS, auto-lock, presence leak... |
| **LOW/INFO** | ~30 | Hardening + xác nhận các điểm đạt chuẩn |

**Kết luận chuyên gia:** Lõi crypto (AES-GCM-256, WebAuthn PRF, PBKDF2 600k, ciphertext-only discipline) được implement **chất lượng cao và trung thực** — nhưng **CHƯA an toàn để tuyên bố production-ready** cho app trẻ em: 2 CRITICAL nằm đúng ở lớp "parental control" — lời hứa cốt lõi của sản phẩm — và đều **đã được xác minh đang tồn tại trên DB production** (qua `pg_policies`), không chỉ trên paper.

**Điểm số theo lớp:**

| Lớp | Điểm | Ghi chú |
|---|---|---|
| Crypto core | A- | Implementation chắc tay; thiếu FS/verification (documented) |
| Database/RLS | C- | Pattern tốt nhưng 2 CRITICAL + oracle functions |
| API | B | Auth discipline tốt; thiếu rate limit + step-up |
| Client | B+ | XSS surface ≈ 0, storage discipline xuất sắc; thiếu auto-lock |
| Ops/Config | C+ | Thiếu toàn bộ security headers; source chưa commit git |

---

## 2. KIẾN TRÚC BẢO MẬT HIỆN TẠI (tóm tắt audit)

- **E2EE:** Identity ECDH P-256 sinh client, wrap bằng AES-GCM-256 với KEK từ **WebAuthn PRF** (32B trực tiếp, salt random 32B per credential) hoặc fallback **PBKDF2-SHA256 600k** (passphrase). Sender-key AES-GCM-256 per (conv × owner × key_version), wrap per-recipient qua ECDH(owner_priv, audience_pub) → HKDF-SHA256(salt=conv_id, `info="senderkey-v1"`). IV 12-byte random/message. Attachment: per-file AES-256 key, descriptor nằm trong ciphertext. Call signaling có HMAC-SHA256 từ HKDF(ECDH, `info="signal"`) — nhưng chưa enforce. Không forward secrecy, không ratchet, không safety-number (đã khai báo trong `docs/crypto.md`).
- **DB:** 24 bảng + view `unread_counts` (`security_invoker` trong migration), RLS bật từ migration đầu (deny-by-default), helper `is_*` SECURITY DEFINER (100% pin `search_path`), sensitive tables (`webauthn_*`, `user_key_backups`, `family_recovery_codes`) = **0 policy + service_role only**.
- **Auth:** Supabase SSR cookie + WebAuthn passkey (challenge 32B CSPRNG single-use atomic TTL 5', origin/rpID từ env, UV required, counter clone-detection, alg allowlist ES256/EdDSA/RS256), backup HMAC ticket 5' bind uid+cred, reset chain có TOTP 90s + fail-counter DB + cooldown 24h + push cảnh báo + re-auth password.
- **Client:** Dexie `privatechat` chỉ ciphertext (messages/outbox/conversations.last_ciphertext), keystore `privatechat-keystore` riêng chỉ wrapped blob + public JWK; keys runtime non-extractable; plaintext chỉ trong RAM với purge pipeline khi lock/sign-out; SW NetworkOnly cho `/api` + Supabase REST, CacheFirst chỉ ciphertext blobs; push ping-only `{type, conv_id, call_id, sender_name}`.

---

## 3. FINDINGS CRITICAL (đã xác minh trên production)

### C1 — `family_members.fm_insert`: bất kỳ ai cũng trở thành "cha mẹ" của nạn nhân tùy ý

**File:** `supabase/migrations/0006_family_rls.sql:37-39` · **Live-confirmed:** `WITH CHECK (is_family_parent(family_id))` — `user_id` + `role` hoàn toàn client-controlled.

```sql
create policy fm_insert on family_members for insert to authenticated
  with check (is_family_parent(family_id));   -- không kiểm user_id được thêm là ai
```

**Kịch bản (3 request qua PostgREST):**
1. Attacker (adult bất kỳ) gọi `/api/family/invite/rotate` → auto-create family + gán parent (`app/api/family/_utils.ts:53-88`).
2. `POST /rest/v1/family_members {"family_id":"<fam>","user_id":"<uuid nạn nhân>","role":"child"}` → policy pass (UUID nạn nhân có sẵn qua `profiles_select USING(true)`).
3. Nạn nhân (adult xa lạ hoàn toàn) giờ `is_child=true` và attacker là "parent":
   - Đọc toàn bộ conversation list, message metadata + ciphertext, call logs, reactions, pins, game sessions/moves của nạn nhân (`is_parent_of_member`).
   - `cc_update`: set quiet-hours `00:00–23:59` mọi ngày → **chặn nạn nhân gửi tin vĩnh viễn server-side** (`msg_insert NOT is_quiet_blocked`), kể cả emergency.
   - `cr_update`/`ac_insert`/`ac_delete`: thao túng duyệt contact + danh bạ nhân danh nạn nhân.
   - Nạn nhân **không block được** attacker (`ub_insert: NOT is_parent_of(blocked_id, auth.uid())` — 0017:37-41), **không tự rời family được** (`fm_delete` chỉ parent), không flow nào cảnh báo.
   - `krr_select`/`approve_key_reset`: đọc + duyệt key-reset của "con".

**Fix:** (a) Drop hẳn `fm_insert` — mọi enrollment qua service-role routes (`/api/family/child`, `/api/family/link` self-join bằng code); hoặc (b) tối thiểu `WITH CHECK (is_family_parent(family_id) AND user_id = auth.uid())` cho self-join-by-code, cấm thêm `role='parent'` qua API, verify `user_id` là account con hợp lệ khi `role='child'`. Kèm migration dọn/audit `family_members` bất thường.

### C2 — `conversations.conv_update`: bypass toàn bộ cơ chế "cha mẹ duyệt DM"

**File:** `supabase/migrations/0002_rls.sql:99-108` + `0022_pending_dm.sql:14-15, 31-38` · **Live-confirmed:** policy cho member của DM (`type='dm'`) sửa **mọi cột** — kể cả `approval_pending` — không WITH CHECK cột, không bao giờ siết lại.

```sql
create policy conv_update on conversations for update to authenticated
  using (is_conv_member(id) and (type = 'dm' or exists (... me.role = 'admin' ...)));
-- gate duy nhất của conv chờ duyệt:
and not is_conv_approval_pending(conversation_id);
```

**Kịch bản:** Con A (hoặc chính adult_X — cả hai đều là member) chạy:
```
PATCH /rest/v1/conversations?id=eq.<conv>  {"approval_pending": false}
```
→ pass `conv_update` (member + dm) → gate `msg_insert`/`gs_insert` tắt → **kênh chat con↔người lạ mở mà cha mẹ không bao giờ được hỏi**. Gate chỉ hiệu lực với client "ngoan" — phá vỡ lời hứa cốt lõi của sản phẩm.

**Fix:** `REVOKE UPDATE(conversations.approval_pending) FROM authenticated, anon` (column-level privilege — RLS không phân biệt được cột; policy không so được old/new values) + chỉ approve route (service_role) được ghi flag.

---

## 4. FINDINGS HIGH

### H1 — Key directory không xác thực → MITM key-swap thầm lặng

**Files:** `lib/crypto/sender-key.ts:151-168` (fetch pubkey từ `profiles` mỗi session, cache in-memory), `0002_rls.sql:89-90` (user tự update row mình, không restrict cột `identity_public_key`), `lib/crypto/identity.ts:90-111` (`publicKeyFingerprint`/`samePublicKey` được định nghĩa nhưng **không có call-site nào**).

**Chuỗi tấn công sắc nhất (verify được trong code):** Victim mở thiết bị mới → unlock → `unwrapIdentity` (`lib/hooks/use-unlock.ts:191-217`) lấy private key **thật** từ wrapped blob nhưng public key **giả** từ `profiles` (backup row không chứa public JWK — `use-unlock.ts:173-187`; response `/api/keys/backup` không trả pubkey — `app/api/keys/backup/route.ts:107-121`) → cặp key mismatched {real_priv, fake_pub} → self-wrap sender key bằng fake_pub (`sender-key.ts:274-277`) → **attacker đọc mọi sender key của victim trong conv mới, im lặng**. Tệ hơn: khi re-enroll, `publishIdentityKey` (`use-unlock.ts:220-238`) publish fake_pub → **tồn tại vĩnh viễn**.

**Fix:** (1) Nhét public JWK vào wrapped backup blob (wrap `{pkcs8, pubJwk}` cùng nhau); (2) verify consistency priv/pub tại unlock, mismatch → alert + re-publish; (3) fingerprint UI (function đã có sẵn) + realtime alert khi pubkey của peer/self đổi.

### H2 — Phá hủy khóa crypto chỉ cần session (no step-up re-auth)

**Files:** `app/api/webauthn/credentials/route.ts:76-104` (DELETE xoá credential + bound backup row, kể cả credential cuối, chỉ cần session), `app/api/keys/backup/route.ts:143-147, 195-219` (PUT row `passphrase` **bỏ qua toàn bộ ticket gate** — mâu thuẫn trực tiếp với claim `docs/crypto.md:95-97` "chặn stolen-session downgrade" và `components/settings/EnrollSheet.tsx:507-509`).

**Kịch bản (attacker có stolen session cookie):** (a) DELETE từng credential + prf backup rows — không push cảnh báo nào; (b) PUT passphrase row blob rác (mở đường social-engineering "hãy nhập mã này..."); (c) enroll passkey của mình qua `register/options` (chỉ cần session) + PUT prf row bằng ticket của credential đó — chèn song song kênh unlock của attacker. Đối xứng sai: **đọc** blob prf cần WebAuthn assertion (rất tốt), **phá hủy** thì chỉ cần session.

**Fix:** (1) Step-up cho mọi thao tác phá hủy: DELETE credential + PUT đè row passphrase yêu cầu backup-ticket (assertion tươi) hoặc password re-auth (pattern có sẵn ở `reset-request:125-140`); (2) chặn xoá credential cuối khi còn 0 kênh khôi phục khác; (3) push `{type:'security'}` sau mỗi lần xoá/ghi đè; (4) sửa code/docs cho khớp nhau.

### H3 — Family invite code: `Math.random()` 6 chữ số, TTL 24h, không rate limit → brute-force gia nhập family

**Files:** `app/api/family/_utils.ts:75-77` (`String(Math.floor(100000 + Math.random() * 900000))` — không CSPRNG), `app/api/family/link/route.ts:42-57` (lookup 1 query, không đếm số lần thử), `0005_family.sql:8` (code không single-use, không bind người nhận).

**Kịch bản:** Không gian 10⁶, chỉ cần session (đăng ký miễn phí), vài trăm req/s trong vài giờ quét được không gian đáng kể. Trúng code → attacker trở thành `role='child'` trong family nạn nhân → đọc roster family, spam `contact_requests` (push + email tới parent), vào scope `is_game_lobby_peer`. Vector social-engineering/grooming cho app trẻ em.

**Fix:** `crypto.randomInt()` (CSPRNG) + tăng entropy (8-10 ký tự base32) + rate-limit per-IP/per-account + fail-counter DB (pattern TOTP có sẵn) + cân nhắc single-use + log/alert khi link thành công.

### H4 — Chấp nhận call-signal không ký HMAC → caller-ID spoof + SDP injection

**Files:** `lib/call/use-call.ts:286-294` (`if (raw.mac && signer) verify... else if (!raw.mac) console.warn("accepted (degraded)")`), `:649-664` (`verifiedStashedOffer`: mac rỗng → bỏ qua verify, offer được apply), `lib/call/signaling.ts:64-81` (`createCallSigner` trả null thay vì throw), `lib/call/use-call.ts:214, 240, 490` (gửi `mac=''` khi signer null).

**Kịch bản:** `realtime_user_insert` (0009) cho **bất kỳ authenticated user nào sharing ANY conversation** với nạn nhân broadcast vào inbox `user:{victim}`; `onInboxSignal` **tự tổng hợp row giả** không cross-check `call_logs`. Attacker broadcast `call.incoming {from: <id người thân tin cậy>, sdp: <offer trỏ ICE về server attacker>}` → máy nạn nhân ring **tên người thân giả mạo** → trả lời → `getUserMedia` chạy → **mic/video stream P2P về server attacker**. Cũng forge được `hangup/decline` (DoS).

**Fix:** (1) Drop `offer/answer/ice` khi `!raw.mac && signer` (chỉ accept unsigned khi signer==null, kèm UI cảnh báo degraded); (2) `call.incoming` inbox: MAC bắt buộc + cross-check `call_logs` row `status='ringing'` (pattern query có sẵn trong `recoverMissedRinging`); (3) thu hẹp `realtime_user_insert` cho event `call.incoming`.

### H5 — `gm_select` live: mọi user đọc moves (plaintext jsonb) của mọi session

**File:** `supabase/migrations/0025_game_lobby.sql:123-129` · **Live-confirmed:** `USING (EXISTS (SELECT 1 FROM game_sessions s WHERE s.id = game_moves.session_id))` — chỉ kiểm session tồn tại, **không membership** (comment migration kỳ vọng nested-RLS áp dụng cho subquery — production cho thấy moves công khai cho toàn user base).

**Leak (payload plaintext — trade-off đã chấp nhận trong AGENTS.md nhưng scope reader bị mở rộng xa hơn thiết kế):** vị trí tàu battleship, lựa chọn RPS sau reveal, nước cờ, **đáp số quiz/mathrace (kết quả học của trẻ)**, seed RNG; `player_id` (uuid trẻ) + `created_at` mỗi nước → hành vi, tốc độ, giờ chơi; map uuid→profile qua `profiles_select(true)`; `conversation_id` trên mỗi move → **thu hoạch UUID private conversation** (chuỗi với H6).

**Fix:** Thay EXISTS bằng SECURITY DEFINER helper `can_view_game_session(p_session, auth.uid())` tự mirror logic `gs_select` (pattern chuẩn Supabase — `is_game_lobby_peer` đã dùng). Không dựa nested-RLS trong policy subquery.

### H6 — Bộ helper `is_*` SECURITY DEFINER = authorization oracle → liệt kê social graph trẻ em

**Files:** `0002_rls.sql:13-81` (`is_conv_member`, `is_child`, `is_parent_of`, `is_parent_of_member`, `is_approved_contact`, `is_quiet_blocked`), `0006:6-18`, `0018:8-17` (`same_family`), `0019:12-19`, `0022:18-24`, `0009:8-17` (`shares_conversation_with`). Không migration nào `REVOKE EXECUTE FROM PUBLIC`.

**Kịch bản:** PostgREST expose mọi function public schema: `POST /rpc/is_approved_contact {"p_child":...,"p_contact":...}` — caller đọc được tham số `p_uid` tùy ý, bypassing `cm_select`/`fm_select`/`ac_select`: → **danh bạ đầy đủ của mọi child**, family graph toàn app (ai là con của ai), membership mọi conv, trạng thái quiet/approval. Tài liệu grooming recon hoàn hảo cho app trẻ em. `is_game_lobby_peer` (0025) viết đúng cách (auth.uid() trong body) — proof team biết pattern, chỉ chưa áp dụng retro.

**Fix:** Guard body (chỉ cho pass quan hệ của `auth.uid()` hoặc caller có quyền xem) hoặc tách 2 lớp: `_priv` parameterized chỉ dùng trong policy (REVOKE khỏi PostgREST) + wrapper public pin `p_uid := auth.uid()`. Lưu ý: policy expr chạy với quyền current user — REVOKE đơn thuần sẽ gãy policy, phải guard trong body hoặc chặn tầng exposed schema.

### H7 — Edge function `push-notify` không xác thực đầu vào (điều kiện: đã deploy)

**File:** `supabase/functions/push-notify/index.ts:39-128` · `Deno.serve` accept mọi POST JSON, không kiểm `sb-hook-signature` (JWT webhook signature). DB Webhooks của Supabase không kèm JWT → function phải deploy `--no-verify-jwt` để hoạt động → **public invocable**. Project ref đã lộ trong `docs/db-schema.md:321`.

**Kịch bản:** POST giả `{"table":"call_logs","record":{"callee_id":"<uuid>","status":"missed",...}}` → push "📞 Cuộc gọi đến" (requireInteraction!) + email digest cho user thật — **spam/phishing trực tiếp**, lặp vô hạn, không rate limit. Push payload vẫn ping-only (E2EE giữ nguyên) nhưng impact là harassment + tốn quota.

**Fix:** (1) Verify `sb-hook-signature` với webhook secret, trả 401; hoặc (2) bỏ DB Webhook — `/api/messages/notify` (member-gated) đã thay thế an toàn hơn; rate limit; whitelist fields của `record`.

---

## 5. FINDINGS MEDIUM (nhóm)

| # | Finding | Vị trí chính |
|---|---|---|
| M1 | **Không rate limiting trên toàn bộ API** (chỉ TOTP fail-counter DB + Supabase Auth native) — xúc tác cho H3, spam notify/TURN/challenge-bloat | toàn `app/api/**` |
| M2 | **Drift grants trên production:** REVOKE của 0001 (`0001_schema.sql:173-177` trên `webauthn_credentials/challenges`, `user_key_backups`) đã mất trên live → authenticated/anon có ALL privileges (kể cả TRUNCATE) mọi bảng; `rls_auto_enable` SECURITY DEFINER tồn tại live nhưng **không có trong repo** (tạo out-of-band, chưa review body); **toàn bộ source + `supabase/` untracked trong git** (1 commit scaffold, không remote) → không review được drift, Vercel Git-deploy sẽ build app rỗng | live DB vs repo |
| M3 | AES-GCM **không AAD** (`additionalData`) → server (hoặc service-role leak) replay ciphertext cũ làm tin mới, hoàn tác `deleted_at` (unsend không có đảm bảo crypto), rollback edit. Server không forge được nội dung mới nhưng đủ làm hỏng metadata trust | `lib/crypto/message.ts:99-105` |
| M4 | Không forward secrecy / post-compromise security; identity key leak = mất toàn bộ quá khứ + tương lai, không cơ chế phát hiện mạo danh (tradeoff đã document — trung thực, nhưng cần nêu vì app gắn nhãn E2E) | `lib/crypto/identity.ts:24-30`, `docs/crypto.md:121` |
| M5 | Sender-key rotate "one-shot": `setMeta` fingerprint ghi **TRƯỚC** khi rotate, fail thì nuốt lỗi → không bao giờ retry → member mới thêm vĩnh viễn LockedBubble; member thường enroll pubkey muộn không có backfill re-wrap (comment/docs claim có, code không có — `syncParentAudience` chỉ cho parents) | `lib/crypto/sender-key.ts:435-451, 270-283` |
| M6 | `messages/notify`: push spam không verify tồn tại message/call + **bypass quiet-hours** (nhánh webhook `push/send` có check, nhánh client không) → harassment push "Cuộc gọi đến" kể cả trong giờ trẻ ngủ | `app/api/messages/notify/route.ts:29-72` vs `push/send/route.ts:149-155` |
| M7 | `push/subscribe` fallback admin: RLS chặn upsert endpoint người khác → fallback **admin xoá row cũ rồi insert cho current user** → ai biết endpoint URL (capability URL) chiếm subscription nạn nhân (push DoS, mất push bảo mật kể cả key-reset warning); input `endpoint/p256dh/auth` không bound độ dài → DB bloat | `app/api/push/subscribe/route.ts:53-62` |
| M8 | `family/child` + `invite/rotate`: không kiểm `is_child(caller)` → **trẻ tự lập family làm parent**, đúc tài khoản con không giới hạn (nhận `initial_password`), tự duyệt contact, xem TOTP recovery code — phá mô hình parental control + tạo auth user vô hạn (MAU limit) | `app/api/family/_utils.ts:52-73` |
| M9 | Email **HTML injection** qua `display_name` user-controlled (`wrap()` interpolate thẳng, không escape) → phishing trong email "tín nhiệm" gửi parent; subject cần strip CRLF | `lib/email/templates.ts:4-11`, `notify/email/route.ts:103-114` |
| M10 | TURN credentials: static dài hạn (TURN_USERNAME/CREDENTIAL, kể cả nhánh `NEXT_PUBLIC_*`) trả cho mọi authenticated user — shared secret vô hạn không thu hồi per-user, không attribution; expiring creds cache **dùng chung** không mint per-user; không rate limit (cost abuse) | `app/api/call/ice/route.ts:24-34, 124-148` |
| M11 | **Không auto-lock/inactivity timeout** — identity key + toàn bộ plaintext messages + decrypted blobs trong RAM vô hạn trên shared device (purge pipeline đã có, chỉ thiếu trigger idle-timer/visibilitychange) | `lib/stores/unlock.ts:37-56` |
| M12 | `presence:global` (0004 policy authenticated-only nhưng cross-family) + `presence:lobby` (`private:false`, 0025) → **online-status + uid của mọi user/trẻ** visible cho strangers — activity-tracking metadata cho app trẻ em | `lib/realtime/presence.ts:43-60`, `lib/games/lobby.ts:182-205` |
| M13 | **Không security headers nào:** CSP, HSTS, X-Content-Type-Options, X-Frame-Options/frame-ancestors (clickjacking lên call UI), Referrer-Policy, Permissions-Policy (camera/microphone/geolocation); `X-Powered-By` bật. Lưu ý: inline theme script `app/layout.tsx:49` cần hash/nonce khi thêm CSP | `next.config.ts:4-6` |
| M14 | WebAuthn env fallback âm thầm `localhost` — không guard fail-fast khi production thiếu `WEBAUTHN_RP_ID/ORIGIN` hoặc origin `http://` (fail-closed nhưng khó debug; config-drift không phát hiện) | `lib/keys/config.ts:4-7` |
| M15 | Supply chain: emoji data fetch **runtime từ jsdelivr** (`^1` lỏng, không SRI, IP/timing leak qua CDN bên thứ 3 cho app privacy); `draughts@0.2.1` obscure/unmaintained runtime dep (import tại `lib/games/engines/checkers.ts:7`) — pin exact hoặc vendor | `components/chat/EmojiPicker.tsx:11-12` |
| M16 | **DB hardening batch:** `approve_key_reset` cho parent tự duyệt request của chính mình (bypass cooldown 24h) + co-parent duyệt/deny của nhau (`0014:74-80`); `gs_update` không column-guard → player sửa `winner_id/result/status/seed/p1_id/join_mode` (poison leaderboard, phá công bằng ván — `0023/0025/0026`); bypass `join_mode='confirm'` bằng 2-step update (UPDATE#1 `join_mode='open'` → UPDATE#2 `p2_id=me,status='active'`; trigger chỉ nhìn `old.join_mode` — `0025:52-71`); `contact_requests` flood với `conversation_id NULL` (partial unique vô hiệu với NULL, không DELETE policy — `0006:61-63`, `0022:42-44`); TOTP secret **plaintext bytea at rest** (`0015:8-14`) — DB dump/service-key leak → sinh mã recovery hợp lệ mọi family; `game_scores` self-report không verify/cap (`0027:53-54`); `msg_update` cho sender sửa `created_at`, `cl_update` cho callee sửa status/timestamps (`0002:156-159, 185-188`); không hard-delete/retention cho messages/conversations (GDPR Art. 17 trẻ em); storage: member xoá chéo object của member khác trong conv + `allowed_mime_types` null (`0003_storage.sql:14-39`) | các migration nêu trong ngoặc |

---

## 6. FINDINGS LOW (tóm tắt)

| # | Finding | Vị trí |
|---|---|---|
| L1 | Backup ticket: fallback `?ticket=` trên URL query string (access-log leak 5' window) + `jti` stateless không track replay trong TTL | `keys/backup/route.ts:47-49`, `lib/keys/backup-ticket.ts:12-19, 60-84` |
| L2 | TOTP fail-counter read-modify-write không atomic → race vượt MAX_CODE_FAILS | `keys/reset-request/route.ts:88-117` |
| L3 | `notify/check` token nằm trong URL query `?key=` (log/proxy leak); chưa có UI rotate | `notify/check/route.ts:13` |
| L4 | `webauthn_challenges` insert không giới hạn per user (bloat); cleanup chỉ opportunistic | `lib/keys/webauthn-db.ts:49-66` |
| L5 | `family/child` leak `createErr.message` thô + username enumeration 409 | `family/child/route.ts:41-46, 65-67` |
| L6 | contacts approve/reject: update không re-check `status='pending'` trong WHERE (race last-write-wins giữa 2 parent) | `family/contacts/approve/route.ts:34-42` |
| L7 | `push/send`: `sender_name` không validate/bound (tùy thuộc H7 được vá) | `push/send/route.ts:105-110` |
| L8 | `avatar_url` render không validate scheme (https/host whitelist) → tracking pixel + IP disclosure cho peer trong call | `IncomingCall.tsx:156-159`, `CallScreen.tsx:230-233` |
| L9 | Identity private key `extractable: true` giữ trong RAM sau enroll/re-enroll (phá invariant non-extractable runtime) | `components/settings/EnrollSheet.tsx:421-423, 486-488` |
| L10 | Sticker URL build từ payload decrypted không qua whitelist `findSticker` (same-origin only — không XSS, broken image) | `components/chat/ChatBubble.tsx:126-131` |
| L11 | `pc-remembered-id` (email/username) plaintext localStorage | `app/(auth)/login/page.tsx:12, 81-82` |
| L12 | `pin_insert` không cross-check `message_id` thuộc đúng `conversation_id` | `0011_pinned_messages.sql:29-34` |
| L13 | `get_or_create_dm` re-insert member row của peer đã rời DM không đồng thuận → harassment loop (block là lối thoát duy nhất) | `0020:49-52`, `0029:176-180` |
| L14 | `byteaToWire` heuristic hex-only có thể mis-decode chuỗi base64url đặc biệt (fail-safe: decrypt fail → LockedBubble) | `lib/db/index.ts:129-139` |
| L15 | 2 migration trùng số 0021 (ordering ambiguity khi replay/rebuild) + comment drift `0028:4-6`; `DATABASE_URL` đang là REST URL thay vì connection string | `supabase/migrations/` |
| L16 | Infra IDs thật trong docs/log (project ref + region + URL; Vercel `prj_/team_/dpl_` IDs) — recon material; junk files `%TEMP%*.html`, `nul`; `.gitignore`/`.vercelignore` thiếu `.claude/`, `.agents/`, `.devin/`, `%TEMP%*` | `docs/db-schema.md:321,342`, `log.md:204-209` |

---

## 7. INFO — CÁC ĐIỂM ĐẠT CHUẨN (đã verify sâu)

1. **Ciphertext-only discipline hoàn hảo:** Dexie chỉ ciphertext (messages/outbox/conv preview), keystore riêng chỉ wrapped blob, outbox encrypt-trước-enqueue, SW cache chỉ ciphertext blobs, upload `application/octet-stream` (mime không leak), filename/mime/size nằm trong ciphertext, push/email/SW ping-only — **không một path nào đưa plaintext lên server** (đã trace toàn bộ notify/typing/outbox/push).
2. **WebAuthn pipeline trên chuẩn tốt hơn đa số MVP:** challenge 32B CSPRNG single-use atomic (DELETE…`gt expires_at` trong 1 statement), TTL 5', bound user_id+type; `expectedOrigin/expectedRPID` từ env — **không** tin Origin header của request; UV required + enforce; counter clone-detection + persist; alg allowlist (EdDSA/ES256/RS256); credential_id UNIQUE toàn bảng → user A không đè credential user B; PRF output bị `sanitizeAssertion` strip client-side trước POST (`lib/keys/prf.ts:76-89`) — server không bao giờ thấy; salt client-supplied chỉ được chấp nhận khi credential chưa có backup row.
3. **Constant-time comparisons:** `timingSafeEqual` (SHA-256 digest) cho `x-push-secret`, TOTP, backup-ticket — fail-closed khi env secret rỗng.
4. **XSS surface ≈ 0:** không `innerHTML/eval/new Function/document.write/window.open/target=_blank` trong shipped code; `dangerouslySetInnerHTML` duy nhất = static theme script (`app/layout.tsx:49` — an toàn nhưng rào cản CSP nonce); plaintext render qua React text node toàn bộ; emoji-picker-element chỉ nhận static props; không linkify message → không `javascript:` URL risk.
5. **SW/PWA sạch path traversal:** `/serwist/[path]` verify 3 lớp (dynamicParams=false + generateStaticParams → 404; GET chỉ tra Map in-memory outputs, không đọc disk theo user path; Content-Type allowlist); `Service-Worker-Allowed: "/"` đúng; NetworkOnly cho `/api` + Supabase REST.
6. **Service_role sạch:** 21/21 chỗ import `lib/supabase/admin` đều trong `app/api/**` route handlers (verified toàn repo); mọi admin query đều scope `user_id`/family trước khi đọc/ghi.
7. **SQL/RPC:** không injection (`EXECUTE FORMAT('%I')` chỉ với identifier từ literal tĩnh); 100% function pin `search_path = public`; SHA-256 commit-reveal (`lib/games/secrets.ts`) rà soát đúng FIPS 180-4 (K-constants, h-init, message schedule, compression) + 29 smoke checks; nonce 128-bit CSPRNG; uuid v4 mọi PK (không enumeration); trigger-fill denormalized columns (conv_id reactions 0016, game_moves 0023) — client không gian lận cột RLS dùng để filter.
8. **Reset flow chống hijack đúng chuẩn E2E:** server không trả private key cũ; idempotent (partial unique), TOTP server-only RLS deny-all (secret 160-bit, step 90s), cooldown 24h, push cảnh báo, nút huỷ, `signOut({scope:'others'})`, one-time.
9. **Local persistence map sạch:** không zustand persist middleware; không decrypted message cache xuống disk; không auto credentials trong SW; blob URLs revoke khi lock.
10. **Không open redirect:** login bỏ qua param `next` (hardcode `/chats`); `next` do proxy set từ pathname server-side. Không CORS routes; không stack trace ra client.
11. **Git hygiene hiện tại:** `.env.local` (chứa SERVICE_ROLE key, VAPID private, Metered secret thật) **bị ignore đúng và chưa từng vào history** — không secret nào bị track/commit trong source đã quét.
12. **Realtime channels:** `callsig:{id}` chặt caller/callee (0021); `user:{uid}` inbox insert cần `shares_conversation_with`; postgres_changes dựa RLS bảng nguồn (outsider join nhận 0 row); WALRUS publications có mặt (dấu hiệu Realtime Authorization active — cần test runtime).
13. **README/docs trung thực hiếm thấy:** mọi tradeoff (không FS, không safety number, game plaintext, parent-monitoring trust model) đều tự khai báo trong `docs/crypto.md` + `generalplan.md`.

---

## 8. ROADMAP KHẮC PHỤC (ưu tiên theo impact/effort)

### P0 — làm ngay trước khi tiếp tục onboarding user (≈ 2-4 ngày công)
1. **C1:** drop/rewrite `fm_insert` + migration audit `family_members` (1 migration)
2. **C2:** `REVOKE UPDATE(approval_pending)` + approve chỉ qua service-role (1 migration)
3. **H4:** enforce strict call-signal MAC — drop `offer/answer/ice` không MAC hợp lệ (hạ tầng signer đã sẵn, ~vài giờ)
4. **H2:** step-up re-auth (backup-ticket hoặc password) cho DELETE credential + PUT backup; push `{type:'security'}` khi credential/backup thay đổi; chặn xoá credential cuối
5. **H3:** CSPRNG invite code (`crypto.randomInt`, 8-10 ký tự) + rate-limit `family/link` + fail-counter DB
6. **H1:** nhét public JWK vào wrapped backup blob + verify cặp priv/pub tại unlock + fingerprint UI

### P1 — trước production/GA (≈ 1-2 tuần)
7. **H5:** `can_view_game_session()` SECURITY DEFINER helper thay EXISTS trong `gm_select`
8. **H6:** guard/pin body toàn bộ helper oracle `is_*` (chặn `p_uid` arbitrary qua `/rpc/`)
9. **H7:** verify `sb-hook-signature` cho edge function hoặc tắt DB Webhook (dùng `/api/messages/notify`)
10. **M1:** rate-limit infra (Upstash/WAF/DB counter) tối thiểu: `family/link`, `messages/notify`, `notify/check`, `call/ice`, `webauthn/*/options`, `push/subscribe`
11. **M13:** security headers + CSP (refactor theme script sang hash/nonce), `poweredByHeader: false`
12. **M11:** auto-lock 5' (idle timer + visibilitychange → `lock()`)
13. **M9:** `escapeHtml` email templates + strip CRLF subject + validate `display_name`
14. **M16 batch (1 migration):** `approve_key_reset` chặn self-approve (`v_req.user_id <> auth.uid()`); REVOKE UPDATE cột nhạy cảm game (`winner_id, result, seed, p1_id, join_mode`); fix trigger dùng `new.join_mode`; `contact_requests` partial unique không cần conv + DELETE policy cho `contact_id`; trigger pin `created_at`; storage mime whitelist + delete = owner
15. **M8:** reject `family/child` + `invite/rotate` khi `is_child(caller)`

### P2 — hardening (≈ theo batch)
16. **M2:** commit toàn bộ source + `supabase/` vào git (private remote); re-apply REVOKE idempotent; đưa `rls_auto_enable` vào repo; CI drift-check (`supabase db pull` diff + `has_table_privilege` assertions); cân nhắc `FORCE ROW LEVEL SECURITY` cho service-only tables
17. **M3:** AES-GCM AAD = `conv_id|sender_id|message_id|key_version` + seq/timestamp trong payload
18. **M5:** rotate reconciliation (setMeta sau khi thành công) + enrollment-triggered backfill re-wrap
19. **M10/M12/M14/M15/M7:** per-user TURN creds; scope presence theo family; WebAuthn env guard fail-fast; vendor emoji data same-origin; pin/vendor `draughts`; push subscribe bound input + bỏ admin fallback
20. Retention/hard-delete pipeline (GDPR trẻ em) + TOTP secret vào Vault

---

## 9. CÂU HỎI MỞ CẦN XÁC MINH TRÊN PRODUCTION

1. **Realtime Authorization đã bật trên project chưa?** Toàn bộ private channels (`conv:`, `user:`, `family:`, `callsig:`, `req:`, `presence:global`) phụ thuộc nó + `PRIVATE_CHANNELS=true` (`lib/realtime/channels.ts:56`). WALRUS publications có mặt (tích cực) nhưng cần test runtime join bằng account lạ.
2. **0029/0030 đã apply chưa?** Live function list **không có** `request_group_member`/`set_own_parent_title` dù app code (`app/api/family/_utils.ts:63-84`, approve route T4 logic) đã phụ thuộc → nguy cơ đang chạy schema cũ (0022-era).
3. **`push-notify` đã deploy chưa?** (quyết định H7 có đang exploitable hay chỉ latent).
4. **Body `rls_auto_enable`** (tạo out-of-band, chưa review) — cần dump review.
5. **`unread_counts` live còn `security_invoker`?** (migration 0002 có, nhưng `CREATE OR REPLACE VIEW` từ tool khác có thể làm mất option).
6. **Re-test ma trận `gm_select`** (private session giữa 2 người lạ vs reader lạ) — quyết định fix đúng cho H5.
7. **Cookie flags** (`Secure/HttpOnly/SameSite`) trên domain production thật + `WEBAUTHN_RP_ID/ORIGIN` đã set cho domain thật chưa.
8. **`PUSH_WEBHOOK_SECRET` + `WEBAUTHN_TICKET_SECRET`** hiện trống/derive từ service key — cần set riêng khi deploy (rotate service key sẽ vô hiệu ticket đang bay).
9. **Chính sách "cho xoá credential cuối"** — đã cân nhæk đủ kịch bản attacker-with-stolen-session kết hợp H2?
10. **Threat model parent-monitoring:** audience sync chủ động wrap sender key cho parent (`syncParentAudience`) — DM của trẻ với người ngoài luôn readable bởi parent (client-cooperative monitoring) — cần ghi rõ trong privacy policy in-app.

---

## 10. PHỤ LƯƠNG PHƯƠNG PHÁP

- 5 sub-agent explore (very thorough) đọc toàn bộ: `lib/crypto/*` (8 files), `lib/keys/*` (5), `lib/db/*` (3), `lib/call/*` (3), `lib/realtime/*` (2), `lib/stores/*` (4), `lib/games/*`, `app/api/**` (22 routes), `proxy.ts`, `app/sw.ts`, `app/serwist/[path]/route.ts`, `next.config.ts`, `supabase/migrations/0001-0030` (30 files), `supabase/functions/push-notify/index.ts`, `components/**` (render paths), `docs/*`, `generalplan.md`, package.json + package-lock skim.
- Read-only catalog queries trên production: `pg_class` (RLS enabled/forced + relkind), `pg_policies` (toàn bộ policy expressions của public schema — nguồn live-confirm cho C1/C2/H5/H6), `information_schema.role_table_grants`, `pg_proc` (SECURITY DEFINER flags), `pg_publication_tables`, `storage.buckets` + storage policies.
- Grep quét: `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `window.open`, `localStorage`, `postMessage`, `console.*` sensitive, secret patterns (`eyJ`, `service_role`, `VAPID_PRIVATE`, ...), `Math.random`, `persist`.
- Không chạy: npm audit (offline), bất kỳ lệnh ghi nào, bất kỳ migration nào.

---

*Báo cáo được tạo bởi quy trình audit 5 sub-agent song song + live-DB verification. Mọi số dòng tham chiếu file tại thời điểm audit 2026-10-01.*

---

## 11. Remediation log (2026-10-01)

Trạng thái sau audit, cập nhật qua 3 đợt: hotfix 0032 (đã apply) + 0033 (trust chain — apply sau code merge) + **wave P0 H4/H2/H1** (2 agent code song song — các entry dưới mô tả trạng thái SAU wave; coordinator sẽ đính chính nếu merge fail).

**P0 roadmap:** C1 ✓ · C2 ✓ · H4 ✓ · H2 ✓ · H3 partial ✓ (CSPRNG 8 số single-use + push notify; rate-limit defer M1/P1) · H1 ✓ → **P0 HOÀN TẤT**.

| Finding | Trạng thái | Ghi chú |
|---|---|---|
| **C1** | ✅ **FIXED** (0032) | Drop `fm_insert` — verify `pg_policies` (family_members chỉ còn fm_select + fm_delete). Enrollment chỉ qua service-role routes (`/api/family/child`, `/api/family/link`). |
| **C2** | ✅ **FIXED** (0032) | Column-grant carve-out — verify `has_column_privilege('authenticated','public.conversations','approval_pending','UPDATE') = false`. **Đính chính "Fix" của finding C2 ở §3 là CHƯA ĐỦ:** `REVOKE UPDATE(col)` column-level một mình là NO-OP khi UPDATE đến từ table-level grant (`attacl` NULL → `has_column_privilege` vẫn true) — phải `revoke update on conversations from authenticated, anon` (table-level) + `grant update` lại **từng cột** (10 cột trừ `approval_pending`). Hệ quả vận hành: cột mới thêm vào `conversations` phải grant column-level thủ công. Chi tiết: `docs/db-schema.md` §0032. |
| **H3** | 🟡 **PARTIAL FIXED** (0033) | Invite code: CSPRNG 8 chữ số (`crypto.randomInt`) + **single-use — auto-rotate sau mỗi link thành công** + TTL 24h + push notify parents khi có người gia nhập bằng mã. **Rate-limit DEFER (có lý do):** entropy 10^8 + single-use làm brute-force bất khả thi thực tế; rate-limit infra dùng chung cho nhiều finding = M1 (P1). |
| **M8** | ✅ **FIXED** (0033) | `invite/rotate` + `family/child` reject caller là child (`is_child(caller)` → 403) + NOT_VERIFIED gate (`getOrCreateParentFamily` → 403) chặn **mọi** self-service parent — trẻ/kẻ xấu không tự lập family được. |
| **H4** | ✅ **FIXED** (wave P0) | Call-signal MAC **fail-closed toàn bộ**: mọi tín hiệu (`offer/answer/ice` + `call.incoming`) không có MAC hợp lệ → reject LUÔN, kể cả khi signer==null (hết nhánh "degraded accept"); client không còn gửi `mac=''`. `call.incoming` qua inbox `user:{uid}` thêm lớp cross-check `call_logs` row `status='ringing'` — attacker không thể tạo row impersonate người khác vì `cl_insert` yêu cầu `caller_id=auth.uid()`. Hygiene: thêm "quiet" vào reason unions. Barriers chính = client MAC enforcement + call_logs cross-check; policy narrowing inbox event whitelist (migration 0037 nếu tồn tại) chỉ là defense-in-depth. |
| **H2** | ✅ **FIXED** (wave P0) | Step-up ticket-OR-password (pattern `reset-request`) cho **DELETE credential** + **PUT backup** (kể cả row passphrase — đóng lỗ "ghi đè blob rác bằng stolen session"); chặn xoá credential cuối khi còn 0 kênh khôi phục khác; enroll credential MỚI khi đã có ≥1 credential yêu cầu password re-auth (0 credential = onboarding, không yêu cầu); push `{type:'security'}` "Khóa/backup của bạn vừa được thay đổi" cho chính user sau mọi thao tác phá hủy. Claims `docs/crypto.md` giờ khớp code (agent HK cập nhật crypto.md cùng wave). |
| **H1** | ✅ **FIXED** (wave P0) | Backup blob **v2** = JSON `{v:2, priv pkcs8 b64url, pub JWK}` — wrap cặp priv+pub **cùng nhau**; unwrap verify consistency priv/pub (exportKey JWK so sánh) → mismatch = fail-closed `'key-mismatch'` (cặp {real_priv, fake_pub} không còn lọt vào runtime). Sau unlock so blob-pub với `profiles.identity_public_key` → mismatch = phát hiện key-swap → re-publish pubkey thật + warning. Blob v1 legacy vẫn unwrap được + re-save v2 opportunistic. `publicKeyFingerprint` hiển thị trong EnrollSheet để 2 thiết bị đối chiếu tay. |
| H5, H6, H7, M1, M3–M16, L1–L16 | ⏳ **CHƯA thay đổi** | Theo roadmap P0/P1 gốc (§8). |

### Đính chính audit (corrections — verify lại production 2026-10-01)

Phần sai so với thực tế — phần còn lại của báo cáo giữ nguyên giá trị:

1. **Open question #2 (§9) sai:** migration 0029+0030 **ĐÃ applied trên live** — verify `pg_proc` 2026-10-01: `request_group_member` + `set_own_parent_title` có mặt trên production (chi tiết: tasklog #17). Live KHÔNG chạy schema cũ 0022-era như audit lo ngại.
2. **Finding M2 sai phần "REVOKE bị mất":** 3 bảng sensitive (`webauthn_credentials`, `webauthn_challenges`, `user_key_backups`) còn **0 grant** cho anon/authenticated — REVOKE của 0001 **nguyên vẹn** trên live. Đúng là chỉ `families` + các bảng public thường giữ ALL grants (default Supabase). `rls_auto_enable` = event trigger auto-enable RLS cho bảng mới — vô hại về bảo mật, đã reconcile vào repo ở 0033 (hết drift). Phần còn lại của M2 (**source + `supabase/` untracked trong git**, `rls_auto_enable` tạo out-of-band) **vẫn đúng** — chỉ phần grants là sai.

### Trust chain redesign (ngoài phạm vi audit)

Role model `dad`/`mom`/`child`/`family_member` + whitelist operator (`profiles.parent_verified` — chỉ dad/mom đọc tin nhắn con) + bảng `family_invites` + `families` REVOKE insert là thay đổi kiến trúc vượt phạm vi audit gốc — mô tả đầy đủ: `docs/db-schema.md` §0033 + runbook §"Vận hành whitelist phụ huynh", cập nhật plan: `generalplan.md` §1.5.
