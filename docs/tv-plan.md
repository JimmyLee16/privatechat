# TV plan — PrivateChat trên Smart TV (brainstorm + design)

Ghi lại kết quả khảo sát + quyết định kiến trúc cho việc chạy app trên TV.
Trạng thái: **đã brainstorm xong, chưa implement**.

## 1. Khảo sát: trình duyệt trên Samsung TV là gì

Không phải Internet Explorer — TV Samsung chạy **Tizen OS**, app "Internet"
là trình duyệt Chromium (WebKit trên đời cũ). Engine theo đời
(nguồn: developer.samsung.com/smarttv — Web Engine Specifications):

| Đời TV | Tizen | Engine     | Ghi chú |
|--------|-------|------------|---------|
| 2015   | 2.3   | WebKit ~2014 | gần như chắc không có crypto.subtle → chết |
| 2016   | 2.4   | WebKit ~2014 | như trên |
| 2017   | 3.0   | Chromium M47 | sàn lý thuyết nếu transpile sâu |
| 2018   | 4.0   | Chromium M56 | |
| 2019   | 5.0   | Chromium M63 | **sàn đã chốt** |
| 2020   | 5.5   | Chromium M69 | |
| 2021   | 6.0   | Chromium M76 | WebRTC trong .wgt khả dụng từ đây |
| 2022   | 6.5   | Chromium M85 | game-mode WebRTC (cloud gaming) từ đây |
| 2023   | 7.0   | Chromium M94 | |
| 2024   | 8.0   | Chromium M108 | |
| 2025   | 9.0   | Chromium M120 | **app chính chạy thẳng được** |
| 2026   | 10.0  | Chromium M130 | |

## 2. Vì sao app chính không chạy trên browser TV

- **Next 16** khai báo floor Chrome 111+/Safari 16.4+
  (`node_modules/next/dist/docs/03-architecture/supported-browsers.md`).
- **Tailwind v4** cần `@layer` (Chrome 99+), `oklch`/`color-mix` (111+) →
  TV ≤2023 vỡ toàn bộ style; 2024 mất màu/opacity modifiers.
- **WebAuthn/passkey không có** trên browser TV (spec Samsung không liệt kê
  Web Authentication API) → unlock sinh trắc học bó tay; chỉ cứu được bằng
  login password + backup **passphrase** (row `wrap_method='passphrase'`,
  credential_id sentinel `'\x'` — migration 0014).
- **`getUserMedia` không expose cho website** ở mọi đời TV → call bất khả
  thi trong browser dù gắn webcam/tai nghe BT (chỉ app `.wgt` có privilege
  `mediacapture` mới được, và WebRTC chỉ có từ Tizen 5.0/2019 — thực tế
  nên tính 6.0/2021+).
- Cái VẪN chạy trên browser TV: `crypto.subtle` (WebCrypto "Yes" mọi đời
  trong spec), IndexedDB, WebSocket, fetch, Service Worker (đời mới),
  Push API (đời mới).
- PWA không install được trên TV.
- Nhập liệu: bàn phím ảo + remote (D-pad/pointer), **mic remote** (voice
  input của bàn phím ảo — chỉ điền text vào ô, app không làm gì thêm; cần
  verify trong browser/`.wgt` từng đời), **bàn phím/chuột Bluetooth/USB**
  (key event + pointer như desktop). UI vẫn phải dùng được 100% bằng remote.

## 3. Các option đã cân

- ~~Screen mirror/Smart View~~ — bỏ, không phải mục tiêu.
- ~~Same-app React route + browserslist downgrade~~ — bỏ: framework chunks
  floor Chrome 111 không transpile được hết, Tailwind v4 không cứu được
  trên engine cũ → blast radius toàn app cho gain nhỏ.
- ~~Submit chợ Samsung Apps~~ — không cần: `.wgt` sideload qua Developer
  Mode (Apps → gõ `12345` → bật Dev mode → IP máy dev → `tizen install`)
  đủ cho tự dùng; chợ chỉ cần khi phát hành public.
- **Android TV / Google TV** (Sony/TCL/Xiaomi/box): KHÔNG cần build gì —
  không có browser cài sẵn nhưng sideload APK **Chrome/Firefox for
  Android** là browser hiện đại tự update → app chính chạy nguyên. Đây là
  nền duy nhất video call có cửa qua browser (webcam USB UVC + BT headset
  nhận qua Android + `getUserMedia` hoạt động, tuỳ box).

## 4. Kiến trúc đã chốt — 2 track, chung 1 codebase `tv/`

**Ưu tiên:** use case chính trên TV là **call voice/video** → Track B
(`.wgt` 2021+) là sản phẩm chính; Track A (browser) là phụ phẩm cùng code
(xem + nhắn tin, không call được ở mọi đời). Nhắn tin: **chốt (a)** — TV
gửi được text (§4.1).

Route handler trả HTML thuần — **zero React/Tailwind/framework JS client**:

- `GET /tv` → `app/tv/route.ts` trả `text/html` viết tay, inline
  `window.__PC = { supabaseUrl, anonKey, appUrl }` + `/tv/app.js` + `/tv/tv.css`.
- `public/tv/app.js` = esbuild bundle từ `tv/main.ts` (`iife`, minify,
  `target: "chrome63"`), bundle `@supabase/supabase-js` + module crypto
  thuần. **Không** dùng `@supabase/ssr`/cookie (xem Auth bên dưới).
- `tv/tv.css` — CSS tay, token hex `.dark` (#14121C, #1E1B29, #7DD3FC…),
  flexbox, nút ≥60px cho remote. Build script copy sang `public/tv/tv.css`.
- `tv/polyfills.ts` — esbuild `target` chỉ hạ **cú pháp**, không polyfill
  API. supabase-js dùng API > Chrome 63: `globalThis` (71),
  `Object.fromEntries` (73), `Array.prototype.flat/flatMap` (69),
  `structuredClone` (98), + `AbortController` (66). Polyfill tay hoặc
  core-js chọn lọc; build script grep bundle các API này làm check.
- `proxy.ts` matcher: thêm `tv/` vào exclusion (tránh `getUser()` mỗi
  request asset/HTML của `/tv`).

### Auth chung 2 track — Bearer, memory-only

- supabase-js `createClient(url, anonKey, { auth: { persistSession: false,
  autoRefreshToken: true } })` → `signInWithPassword` (`toAuthEmail`).
  Session chỉ trong memory, supabase-js tự refresh; không cookie, không
  localStorage → TV dùng chung không còn session sót.
- Gọi API Next bằng `Authorization: Bearer <access_token>`.
- **Đăng xuất / timeout: `signOut({ scope: 'local' })`** — default của
  auth-js là `'global'` = revoke refresh token MỌI thiết bị → đá cả
  điện thoại của user.
- Server: `lib/keys/session.ts` — `sessionUserFrom(req)`: cookie trước
  (`requireSessionUser`, path cũ giữ 100%), fallback Bearer →
  `admin.auth.getUser(token)`. Áp cho 3 route: `keys/backup` GET (giữ
  nguyên thứ tự `session ?? ticket` + check mismatch với user từ Bearer),
  `call/ice` POST, `messages/notify` POST.
- CORS (cho `.wgt` — origin packaged ≠ app domain; header `Authorization`
  → preflight): 3 route trên thêm `OPTIONS` handler + `Access-Control-
  Allow-Origin/Headers/Methods`. Cần verify `<access origin>` Tizen có
  bypass CORS không — làm CORS bất kể.

### Track A — viewer (browser TV 2019+)

Flow `tv/main.ts`:
1. Login password: xem "Auth chung" ở trên.
2. Unlock: `GET /api/keys/backup?method=passphrase` (Bearer) →
   `deriveKekFromPassphrase` + `unwrapWithKek` (`lib/crypto/keystore.ts`)
   → `parseBackupIdentity` + `importPrivateKeyPkcs8` (`identity.ts`) →
   private key memory-only. 404 → "đặt mật khẩu khoá trên điện thoại
   trước" (account chỉ PRF wrap → TV bó tay).
3. Conv list: `conversations` select mirror `chat.ts:1791`.
4. Messages: `select id,sender_id,ciphertext,iv,key_version,message_type,
   created_at,deleted_at` → decrypt: cmk row `(conv,owner=sender_id,
   audience=me,key_version)` + `identity_public_key` của sender từ
   `profiles` (cache theo sender_id) → `unwrapKey` (`audience.ts`) → AES-GCM
   `subtle.decrypt`+`JSON.parse` (mirror `decryptMessage` ~25 dòng —
   KHÔNG import `sender-key.ts`/`message.ts` vì top-level kéo store).
5. Render text/system; file/game/call → placeholder label.
6. Send text — **chốt (a)**, thiết kế chi tiết ở §4.1. Tóm tắt: TV
   KHÔNG BAO GIỜ dùng lại sender key cũ của phone; tự tạo key_version
   mới với audience tươi (members + self + parents nếu là child), re-check
   audience trước MỖI lần gửi.
7. Poll 10s conv mở / 30s conv list (bỏ realtime v1).
8. Hygiene: session memory-only + auto-lock ~5 phút idle (wipe identity
   key + mọi sender key + state §4.1 → passphrase screen) + nút Đăng xuất
   (`scope: 'local'`); không ghi cookie/localStorage/IndexedDB.

### 4.1 Gửi tin từ TV — thiết kế (a), không xung đột app

#### Hiện trạng app (đã đọc code — `lib/crypto/sender-key.ts`, `lib/stores/chat.ts`, `lib/hooks/use-monitor.ts`)

- Sender key per (owner × conv × `key_version`); rows
  `conversation_member_keys` PK `(conv, owner, audience, key_version)`.
  RLS: select `audience_id = me`, insert `owner_id = me`.
- Phone gửi: `mySenderKey` = `syncAudienceIfNeeded` (so member-set với
  Dexie meta `audience:<conv>`, khác → rotate `max+1`) →
  `ensureMySenderKey` (self-wrap mới nhất, `order desc`; chưa có → v1).
- Audience rule (`listConvAudience`): mọi `conversation_members` + self
  + nếu tôi có row `family_members.role='child'` → mọi `dad`/`mom` của
  các family đó (`family_member` ông/bà KHÔNG). Member chưa có
  `identity_public_key` → skip. Self dùng pub trong memory.
- `syncParentAudience` (unlock/link family): fingerprint parent-set
  trong Dexie; đổi → self-unwrap **mọi** self-row → wrap cho parents,
  upsert `ignoreDuplicates`.
- Người đọc giải mã theo `key_version` **của từng tin**:
  `decryptRow` → `senderKey(conv, sender, row.key_version)`
  (chat.ts ~539), retry 1 lần sau evict; monitor `keyFor(m.key_version)`
  (use-monitor ~298). → mọi version hợp lệ đều đọc được.
- `messages.id`/`created_at` có default DB → TV không cần
  `crypto.randomUUID` (thiếu < Chrome 92).

#### Impact (GitNexus, upstream)

`listConvAudience` **CRITICAL** (send, editMessage, doLeave, doRename…),
`wrapSenderKeyForAudience` **CRITICAL**, `unwrapSenderKey` **CRITICAL**
(+ refreshConversations, updateConvPreview), `syncParentAudience`
**HIGH** (chat init, ChatsPage, SettingsPage, LinkFamilySheet).
→ **Phase TV-1 KHÔNG sửa `sender-key.ts` / `chat.ts` / `use-monitor.ts`.**

#### Thiết kế

Module mới `lib/crypto/sender-key-core.ts` — **thuần**: chỉ import
`./audience`, `./encoding`, type-only `./identity` + `@/types/database`;
nhận `SupabaseClient<Database>` làm tham số (không `createClient`, không
store). App chính chưa dùng ở TV-1.

- `SENDER_KEY_INFO = "senderkey-v1"` (phải trùng `sender-key.ts` và
  default HKDF trong `audience.ts`).
- `resolveAudienceIds(sb, convId, me)` → `{ members: string[],
  parents: string[] }` sorted — đúng 3 query của `listConvAudience`
  (members; `family_members` role `child` của me; role `in ('dad','mom')`
  của các family đó). Lỗi query members → throw (không gửi), KHÔNG
  nuốt lỗi như phone (TV không có đường retry nền).
- `fetchPublicKeys(sb, ids, cache)` — skip ai thiếu pubkey (đúng rule
  phone); self dùng `pub` từ `parseBackupIdentity` (v2 có sẵn, v1
  legacy derive từ priv).
- `createSenderKeyVersion(sb, { convId, me, myPriv, myPub, audienceIds })`:
  1. đọc `max(key_version)` self-row `(conv, owner=me, audience=me)`
     → `v = max + 1` (chưa có → 1);
  2. `generateKey` AES-GCM-256 extractable → raw;
  3. `wrapKey(myPriv, pub_i, raw, convId, SENDER_KEY_INFO)` cho từng
     audience (self luôn có);
  4. `insert` rows; lỗi `23505` (PK — phone/TV khác vừa tạo cùng v) →
     quay lại bước 1, tối đa 3 lần; lỗi khác → throw;
  5. trả `{ key (import non-extractable), version }`.

State TV (memory only): `Map<convId, { key, version, fp }>` với
`fp = members.join(",") + "|" + parents.join(",")`.

Mỗi lần gửi:
1. `resolveAudienceIds` (query tươi — rẻ, 2-3 select nhỏ) → `fp`.
2. Không có state (lần đầu trong phiên) **hoặc** `state.fp !== fp` →
   `createSenderKeyVersion` → lưu state. Ngược lại dùng state.
   (Lần đầu mỗi phiên LUÔN tạo version mới — không cần đọc/self-unwrap
   key cũ, không cần biết audience cũ mà RLS che.)
3. `encrypt({ text })` AES-GCM iv 12B (mirror `encryptMessage`) →
   `messages.insert({ conversation_id, sender_id: me, ciphertext,
   iv, key_version: state.version, message_type: 'text' })` (bytea
   `\x<hex>` như outbox).
4. Thứ tự bắt buộc: cmk insert **trước** message insert. Message fail
   sau khi cmk đã insert → version mồ côi, vô hại.
5. Lỗi `42501`/RLS (giờ yên lặng, bị kick) → báo lỗi, không retry.
6. OK → `POST /api/messages/notify {conv_id}` Bearer, fire-and-forget.

Payload TV-1 chỉ `{ text }`. Không edit / xoá / reaction / reply /
file từ TV (reaction nằm trong ciphertext tin người khác — ngoài scope).

#### Vì sao không xung đột app (đối chiếu từng chỗ)

| Chỗ trong app | Khi gặp version do TV tạo |
|---|---|
| Người nhận `decryptRow` / monitor | Lấy key theo `row.key_version` → có row audience=họ → giải được. |
| Phone cùng account (đọc tin TV gửi) | Self-row do TV wrap bằng cùng identity → `getSenderKey` self-unwrap OK. |
| Phone `ensureMySenderKey` | `order desc` có thể chọn version TV → audience tươi, self-unwrap OK. |
| Phone `myKeyCache` | Giữ version cũ tới reload — version cũ vẫn hợp lệ cho audience lúc đó; đổi member thì `syncAudienceIfNeeded` đọc max **từ DB** → `+1` vượt version TV. |
| Phone `syncAudienceIfNeeded` race với TV | PK conflict → phone catch + `ensure` lấy latest; TV retry `max+1`. Không ghi đè (PK). |
| Phone `syncParentAudience` | Duyệt mọi self-row gồm version TV; TV đã wrap parent → upsert `ignoreDuplicates` no-op. Parent mới sau này → phone backfill cả version TV. |
| Member bị kick | Không có trong `fp` tươi → không có row version mới. Version cũ vẫn đọc được (threat model hiện có, như phone). |
| Member vào giữa phiên TV | `fp` đổi ở lần gửi kế → rotate → đọc được tin từ đó. |
| RLS / schema | Chỉ dùng `cmk_insert owner=me` + `messages` insert `sender=me` — **không migration, không đổi policy**. |

Chi phí: +1 `key_version`/conv/phiên TV có gửi + mỗi lần member-set đổi;
mỗi version = |audience| rows. Family app → không đáng kể.

#### Chống lệch rule TV ↔ phone (vì TV-1 chưa dùng chung code với phone)

- Header `sender-key-core.ts` trỏ tới `listConvAudience` /
  `syncParentAudience`.
- `scripts/smoke-tv-sender-key.ts` (node, như `smoke-audience-sync.ts`):
  - crypto: core wrap → `audience.unwrapKey` (default info) giải đúng;
    self / member / parent; sai convId → fail.
  - rule: `resolveAudienceIds` với mock client — child + 2 parent +
    1 `family_member` → chỉ dad/mom; non-child → không parent; self
    luôn có; member thiếu pubkey bị skip.
  - **contract check**: đọc text `lib/crypto/sender-key.ts`, assert còn
    `.eq("role", "child")`, `.in("role", ["dad", "mom"])`,
    `SENDER_KEY_INFO = "senderkey-v1"`, `ids.add(me)` → ai đổi rule
    phone mà quên core thì script fail.
- Thêm vào `AGENTS.md` (mục Games-style): đổi audience rule → sửa cả
  `sender-key.ts` và `sender-key-core.ts`, chạy smoke.
- **Phase TV-2 (sau release, khi TV đã chạy ổn):** `listConvAudience` +
  query parent của `syncParentAudience` gọi `resolveAudienceIds` →
  một nguồn duy nhất, bỏ contract check. Bắt buộc impact + regression
  đầy đủ (gửi/sửa/rời nhóm/đổi tên/link family/monitor) vì CRITICAL.

#### Rủi ro còn lại của (a)

- HKDF trong WebCrypto trên M63 (TV 2019) chưa chắc → lúc unlock chạy
  self-test `derivePairwiseKek(self)`; fail → "TV này không hỗ trợ
  nhắn tin bảo mật" (hoặc nâng sàn lên 2020/M69).
- Rule audience đổi sau này mà quên core → tin TV sai audience: chặn
  bằng contract check + Phase TV-2.

### Track B — `.wgt` Tizen app (call, TV 2021+)

- `tizen/` project: `config.xml` (package `com.privatechat.tv`),
  privileges `internet` + `mediacapture` (+ `tv.inputdevice` nếu cần),
  `access origin` whitelist Supabase + app domain, icon, `index.html` —
  **đóng gói assets** (copy app.js+tv.css) chứ không hosted URL.
- Auth: dùng chung "Auth chung 2 track" (supabase-js memory session
  tự set token cho PostgREST + realtime private channels).
- `tv/call.ts` — orchestrator vanilla mirror `use-call.ts` subset:
  outgoing = insert `call_logs` ringing → join `callsig:{id}` →
  `CallRTC.createOffer` → HMAC sign → broadcast + ping `user:{callee}`
  → answer → P2P → hangup update; incoming = postgres_changes
  `call_logs` callee=me + cross-check ringing (H4) → accept → answer.
  Reuse `CallRTC` (`rtc.ts` zero-dependency), `createSignalSigner`
  (`signal-hmac.ts`), ICE qua `POST /api/call/ice` Bearer.
- **Multi-device callee — phụ thuộc `docs/call-multidevice-fix.md`.**
  Bug có sẵn trong app (Phone+PC): máy không nghe vẫn ring 120s; bấm
  Từ chối/Cúp trên máy đó **cắt call đang chạy** ở máy kia. Phải ship fix
  đó (ít nhất P0, Track B cần P1) trước Track B; `tv/call.ts` implement
  cùng giao thức `dev` (device id trong signal).
- **`calls_enabled` phía callee:** server (0031) chỉ chặn chiều gọi đi
  của con; auto-decline khi con bị tắt call là **client-gate**
  (`use-call.ts` ~774). `tv/call.ts` bắt buộc mirror: đọc
  `child_controls.calls_enabled` của me → false thì auto-decline,
  không ring.
- **Giới hạn nhận call:** phone có push đánh thức khi app đóng; `.wgt`
  chỉ ring khi app **đang mở foreground**. Hướng xử lý (chưa verify):
  Tizen background service / auto-launch; không được thì ghi rõ "TV
  nhận call khi đang mở app" trong `docs/tv.md`. Khi mở app chạy
  `recoverMissedRinging` mirror (query `call_logs` ringing trong window).
- UI: nút 📞/📹 trong conv chỉ render khi `navigator.mediaDevices
  .getUserMedia` tồn tại → browser TV tự ẩn, `.wgt` 2021+ hiện.
  Full-screen remote video + PiP local + mute/cam-off/hangup.
- Build/package: `scripts/build-wgt.mjs` — build-tv → copy assets vào
  `tizen/www/` + gen index.html variant → `tizen package -t wgt`
  (cần Tizen Studio CLI). `docs/tv.md`: Developer mode, cert
  (Samsung author cert + distributor cert whitelist UDID), `tizen
  install -n privatechat-tv.wgt -t <tv>`.
- `.wgt` cài trên TV <2021 vẫn chạy phần chat — nút call tự ẩn.

## 5. Files

**Tạo mới:** `app/tv/route.ts` · `tv/main.ts` · `tv/call.ts` ·
`tv/polyfills.ts` · `tv/tv.css` · `scripts/build-tv.mjs` ·
`scripts/build-wgt.mjs` · `tizen/config.xml` + `tizen/icon.png` +
`tizen/index.html` (template) · `lib/keys/session.ts` · `docs/tv.md` ·
`lib/crypto/sender-key-core.ts` · `scripts/smoke-tv-sender-key.ts`

**Sửa:** `app/api/keys/backup/route.ts` (GET → `sessionUserFrom` + CORS),
`app/api/call/ice/route.ts` (POST → `sessionUserFrom` + CORS),
`app/api/messages/notify/route.ts` (POST → `sessionUserFrom` + CORS),
`proxy.ts` (matcher exclude `tv/`),
`package.json` (`build:tv`, `build:wgt`; `prebuild` → `build:tv`),
`.gitignore` (`public/tv/app.js`, `public/tv/tv.css`, `tizen/www/`, `*.wgt`),
`AGENTS.md` (note đồng bộ audience rule + lệnh smoke).
`lib/call/use-call.ts` — KHÔNG sửa trong TV plan; fix riêng theo
`docs/call-multidevice-fix.md`.

**Không động (TV-1):** schema/migration/RLS, `lib/crypto/sender-key.ts`,
`lib/crypto/message.ts`, `lib/stores/chat.ts`, `lib/hooks/use-monitor.ts`,
crypto contract files khác (chỉ import), Tailwind, browserslist app chính.

**Build không được làm vỡ deploy chính:** `public/tv/*` bị gitignore →
Vercel phải chạy `build:tv` (qua `prebuild`) nếu không `/tv/app.js` 404.
Đổi lại esbuild lỗi = `next build` fail → giữ `build-tv.mjs` tối giản,
chạy trong CI/local trước push. `tv/` nằm root → `tsc --noEmit` +
`npm run lint` quét nó, phải sạch.

## 6. Verification

- `node scripts/build-tv.mjs` → `public/tv/app.js` <300KB; `npm run
  build` + `npx tsc --noEmit` + `npm run lint` sạch.
- Desktop Chrome `/tv`: login → passphrase → conv → decrypt đúng →
  gửi text → poll nhận tin mới.
- Bearer path: curl backup GET / ice / notify với Bearer → 200; cookie
  path vẫn 200; ticket path (không session) vẫn như cũ; OPTIONS → CORS
  headers.
- Bundle check: grep `public/tv/app.js` không còn API chưa polyfill
  (`globalThis`, `fromEntries`, `flatMap`, `structuredClone`…).
- Đăng xuất trên TV → điện thoại cùng account **vẫn đăng nhập**.
- `npx tsx scripts/smoke-tv-sender-key.ts` pass (crypto + rule +
  contract check); `npx tsx scripts/smoke-audience-sync.ts` vẫn pass.
- Ma trận E2E gửi từ TV (tài khoản thật, staging):
  1. DM người lớn ↔ người lớn: phone kia đọc được; phone cùng account
     của mình đọc được tin TV.
  2. Nhóm: kick X → TV gửi → X không có cmk row version mới; add Y giữa
     phiên → TV gửi tiếp → Y đọc được.
  3. Con gửi từ TV → dad + mom đọc ở tab giám sát; ông/bà
     (`family_member`) không có row.
  4. Link thêm parent SAU khi con gửi từ TV → phone con unlock →
     `syncParentAudience` backfill → parent mới đọc được cả tin TV.
  5. Phone + TV cùng gửi liên tục cùng conv → không lỗi, không tin
     LockedBubble (race PK).
  6. Phone gửi/sửa/rời nhóm/đổi tên sau khi TV đã tạo version → hoạt
     động bình thường (regression các process CRITICAL).
  7. Giờ yên lặng của con → TV báo lỗi, không retry.
- Track B: phone + TV cùng ring, accept 1 bên → bên kia dừng ring,
  call connect bình thường.
- TV thật: browser mở `/tv` (2019+); `.wgt` sideload 2021+ test call
  TV↔phone với webcam USB. **Không verify được remote — test trên máy
  thật.**

## 7. Ngoài scope / phase sau

- **Phase TV-2:** `sender-key.ts` dùng `sender-key-core.ts` (một nguồn
  audience rule) — xem §4.1.
- QR pairing link-device (TV hiện QR, phone duyệt trao khoá) — tuỳ chọn,
  bàn phím BT/mic remote đã giảm nhu cầu.
- Gửi sticker / trả lời nhanh từ TV (cùng cơ chế §4.1, payload khác).
- Realtime messages thay polling; decrypt ảnh/voice attachments
  (`lib/crypto/file.ts`); enroll passphrase ngay trên TV (PUT backup có
  `password` step-up sẵn); D-pad spatial navigation.
- `.wgt` hosted-URL mode (update không cần reinstall — cần verify
  privilege trên remote content).

## 8. Rủi ro

- Account chỉ PRF wrap → không unlock được (message hướng dẫn đặt mật
  khẩu khoá trên phone trước).
- `getUserMedia` Tizen là "(Partial)" — có thể chỉ nhận webcam USB model
  tương thích; Track B là milestone riêng, Track A ship độc lập.
- PBKDF2 600k trên SoC TV yếu → vài giây unlock (spinner).
- Engine TV lệ Chromium vanilla đôi chỗ → test máy thật bắt buộc.
- TV ghi chung DB với phone — các điểm có thể phá app chính đã liệt kê
  ở §4.1 (sender key), Auth (`signOut` global), Track B (multi-device,
  `calls_enabled` callee), §5 (build). Mọi cái khác TV chỉ đọc.
