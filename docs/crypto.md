# Crypto Spec — PrivateChat E2E

Mọi crypto chạy **client-side bằng WebCrypto API** — server chỉ thấy ciphertext. Không libsodium cho MVP (thêm sau nếu cần X25519/ratchet).

## Key types

| Key | Loại | Sinh ở đâu | Lưu ở đâu |
|---|---|---|---|
| Identity pair | ECDH P-256 (`namedCurve: "P-256"`) | client, lúc register | pub → `profiles.identity_public_key` (JWK, plaintext OK); priv → memory + wrapped backup |
| Sender key | AES-GCM-256 | client, lazy lúc join/first-send conv | plaintext chỉ trong memory; wrapped rows → `conversation_member_keys` |
| File key | AES-GCM-256 | per-attachment | trong message ciphertext |
| Wrap KEK (self) | AES-GCM-256 derive từ PRF secret hoặc passphrase→PBKDF2 | client | không lưu — derive lại mỗi lần unlock |

## Identity key — wrap & backup

```
wrap_method = "webauthn_prf":
  KEK = PRF_output (32B, từ WebAuthn assertion extensions.prf.results.first)
  blob = AES-GCM(KEK, plaintext)  → user_key_backups

wrap_method = "passphrase" (fallback khi không có PRF):
  KEK = PBKDF2(passphrase, kdf_salt, 600_000, SHA-256) → AES-GCM-256
  blob = AES-GCM(KEK, plaintext)  → user_key_backups
```

**Blob v2 (H1 fix — key-swap MITM):** plaintext (sau AES-GCM decrypt) =
JSON `{ "v": 2, "priv": <pkcs8 base64url>, "pub": <IdentityPublicJwk> }`.
Public key nằm TRONG blob, bọc cùng private key → unwrap là nguồn chân lý
duy nhất cho cả hai. Tại unlock (`parseBackupIdentity`, `lib/crypto/identity.ts`):

- v2 → derive pub từ priv (JWK của EC private key chứa sẵn x/y), so với
  `pub` kèm theo bằng `samePublicKey`. Mismatch → **fail-closed**
  (`UnlockFailReason='key-mismatch'`, KHÔNG publish, KHÔNG unlock) — chặn
  cặp key mismatched {real_priv, fake_pub} mà attacker tạo bằng stolen-session
  đổi `profiles.identity_public_key`.
- Sau unwrap: so pub đã-verify với `profiles.identity_public_key`. Mismatch =
  dấu key-swap đã xảy ra trên server → **re-publish pub THẬT (từ blob)** +
  toast cảnh báo có cấu trúc.
- Blob v1 legacy (plaintext = raw pkcs8, không JSON) vẫn unwrap được (không
  phá user hiện có): pub derive từ priv, coi như consistent. Mọi backup PUT
  mới ghi v2 → blob v1 tự nâng cấp ở lần wrap kế tiếp.
- Fingerprint UI: `publicKeyFingerprint` (SHA-256 canonical "P-256.x.y",
  hex group 4) hiển thị trong EnrollSheet ("Mã khoá của bạn") — 2 thiết bị
  đối chiếu tay để phát hiện key-swap giữa 2 phiên bản blob.

Backup chỉ trả qua `GET /api/keys/backup` sau khi WebAuthn assertion verify thành công (service-role route). Local runtime: `unlockStore.identityKey` — CryptoKey non-extractable, memory only, KHÔNG persist plaintext.

## Sender keys & audience wrap

```
owner có sender_key K trong conv C. Với mỗi audience member M:
  shared = ECDH(owner_priv, M.identity_public_key)          -- P-256
  kek    = HKDF-SHA256(shared, salt=conv_id, info="senderkey-v1")
  row    = AES-GCM(kek, K)  → conversation_member_keys
         (conv_id=C, owner_id=me, audience_id=M, key_version=v)

audience = [mọi member của conv — GỒM CẢ owner] + [parents của owner nếu owner là child]
```

- Self-wrap row (`audience_id = owner_id`): device mới của owner recover được
  sender key cũ → đọc lại history chính mình. ECDH(self_priv, self_pub) hợp lệ.

- Parent unwrap: `ECDH(parent_priv, owner_pub)` → HKDF → unwrap → có K_owner → chỉ giải được tin **của owner** (đúng mô hình "chỉ đọc tin của con").
- **Rotate**: member bị kick → mọi member còn lại `key_version++`, sinh sender key mới, wrap lại audience mới → insert rows mới.
- **Rotate drift guard** (`syncAudienceIfNeeded`, trước mỗi send): so member IDs,
  parent IDs và trusted audience public-key fingerprints với **owned** Dexie meta
  `audience:{conv}`; KHÔNG fallback global meta (tránh cross-account skip). Khác
  → rotate `key_version+1`; lỗi network/RLS/rotate → **fail-closed**, không gửi
  bằng key cũ. Fingerprint chỉ ghi sau khi rotate/read-back thành công.
- **Conflict 23505:** read-back phải đủ exact audience và verify bằng crypto
  (self-unwrap + mọi audience cùng sender key), nhờ `cmk_select_owner` cho owner
  đọc toàn bộ rows. Thiếu/thừa/wrong key → `rotation_readback_unverified`, không
  ghi fingerprint; lần gọi sau đọc latest version và rotate version mới.
- **Audience backfill C8:** `syncAudienceBackfill` yêu cầu peer pin `verified`
  và consent history đúng `(owner_uid, peer_id, conversation_id)` trước khi wrap
  history. Unverified first-seen chỉ được gửi tin mới, KHÔNG được backfill history.
  Completion bind owner UID + conv + key versions + audience public-key
  fingerprints trong owned meta `audience_wrap:{convId}`.
  - **History access:** member/parent đã được duyệt vẫn đọc CẢ HISTORY của owner;
    member bị kick chỉ mất tin SAU rotate. Đây là quyết định sản phẩm cũ được giữ,
    nhưng audience mới giờ phải được user duyệt tường minh trước khi wrap.
  - **Identity-key transition:** sau changed→verify→approve, dùng UPDATE/REPLACE
    đúng wrapped rows cho public key mới; audience không đổi key giữ insert-only
    để giữ multi-device. Không `ignoreDuplicates` giữ wrap cho key cũ đã verify thay.
  - Lỗi unwrap/write bất kỳ version → không ghi completion; retry ở lần sau.

## Message encryption

```
payload = JSON { text?, attachments?[{path,fileKey,iv,name,size,mime}], reply_to? }
iv      = random 12 bytes
ciphertext = AES-GCM(sender_key[key_version], payload)
row: (conv_id, sender_id, ciphertext, iv, key_version, message_type)
```

Decrypt: reader lấy `member_keys(conv, owner=sender, audience=me, key_version)` → unwrap → AES-GCM open.

### AAD v2 + payload validation (C8)

- Send mới dùng v2: ciphertext bắt đầu `PCMSG02\0`, AES-GCM `additionalData`
  gồm canonical `{conv,msg,sender,key_version,type}` + domain
  `privatechat/message-aad-v2`. Đổi message ID/conv/sender/version/type → reject,
  chống replay/recontextualize ciphertext dưới metadata khác.
- v1 không có marker vẫn decrypt để đọc history; v2 thiếu/sai context KHÔNG được
  downgrade v1. `encryptMessage(..., context?)` optional giữ contract cũ.
- Sau `JSON.parse`, `validateMessagePayload` kiểm shape text/attachments/reply/
  sticker/game; `{text:{}}`, malformed root/descriptor → reject → LockedBubble,
  không crash chat/monitor.
- **Residual TOCTOU:** preflight trust/version và INSERT message vẫn là hai request.
  Đóng hoàn toàn cần `audience_epoch` + guarded RPC transaction cho outbox/edit/
  system messages; chưa giả lập atomicity client-side.

## File encryption

```
fileKey = random AES-256-GCM
blob    = compress ảnh client-side (≤1600px WebP q0.8 — scaling.md §4) → AES-GCM(fileKey, bytes)
path    = {conv_id}/{msg_id}/{rand} → bucket "attachments" (private)
message ciphertext chứa {path, fileKey, iv, name, size, mime}
→ ai unwrap được sender key của sender thì đọc được file (parent con ✓, peer ✓)
```

## WebAuthn/PRF unlock flow

```
1. POST /api/webauthn/unlock/options → assertion challenge + prf.eval {first: salt_user}
   (salt = user_key_backups.kdf_salt; allowCredentials giới hạn về
    backup.credential_id — chỉ credential đó cho ra PRF output đúng)
2. navigator.credentials.get() → Face ID/Touch ID/Hello prompt
3. POST /api/webauthn/unlock/verify → server verify signature (counter chống replay)
    → trả backup ticket (xem dưới)
4. Client: prf_output → KEK → unwrap blob (IndexedDB hoặc backup từ
   /api/keys/backup) → parse v2 + verify cặp priv/pub (mismatch →
   'key-mismatch', fail-closed) → so với profiles, lệch → re-publish pub thật
5. unlockStore.unlock(identityKeyPair) → app ready
```

Device mới: login password → enroll credential mới (hoặc verify credential có sẵn nếu platform sync) → backup blob → unwrap → history giải mã được.

### Backup ticket (gate /api/keys/backup) + step-up matrix (H2)

Ticket = `v1.<b64url(payload)>.<b64url(HMAC-SHA256(secret, payload))>`,
payload `{uid, scope:"backup", cred, exp, jti}`, TTL 5', stateless (không DB).
Secret: `WEBAUTHN_TICKET_SECRET`, fallback derive từ `SUPABASE_SERVICE_ROLE_KEY`.

- `register/verify` (attestation OK) và `unlock/verify` (assertion OK) đều issue ticket.
- `GET /api/keys/backup`:
  - `webauthn_prf` row → **bắt buộc** ticket khớp uid.
  - `passphrase` row → session đủ (ciphertext tự-gating — sai passphrase thì
    unwrap fail; ticket chỉ là defense-in-depth). Đây là con đường duy nhất để
    passphrase-account recover trên device mới chưa có credential.
- `PUT /api/keys/backup` — **mọi wrap_method đều cần step-up**:
  - `webauthn_prf` → ticket hợp lệ, khớp credential khi ticket mang cred.
  - `passphrase` → ticket hợp lệ **HOẶC** password re-auth hợp lệ
    (`signInWithPassword` server-side, pattern reset-request — không log).
    Không ticket/password → 401 `reauth-required` (client prompt inline).
    Trước H2 fix, passage này chỉ cần session → stolen-session ghi đè blob
    rác = victim lockout vĩnh viễn — giờ bị chặn.
- `DELETE /api/webauthn/credentials` → ticket (`x-backup-ticket` header)
  **HOẶC** password re-auth; thiếu → 401 `ticket-required`. Chặn xoá credential
  **cuối cùng** khi không còn row passphrase nào → 409 (không thể để lại 0
  webauthn credential AND 0 passphrase row).
- `POST /api/webauthn/register/options` → user **đã có ≥1 credential** thì
  body cần password hợp lệ (401 `reauth-required` nếu không — stolen-session
  không chèn được kênh unlock song song). 0 credential (onboarding lần đầu)
  → không yêu cầu, không deadlock. `register/verify` giữ nguyên — challenge
  single-use TTL 5' chỉ phát từ options đã pass gate.

**Push cảnh báo (H2):** sau mỗi DELETE credential, PUT backup ghi đè row cũ,
và enroll credential mới vào tài khoản đã có credential (detect tại PUT row
prf mới) → push best-effort `{type:'security', event:'key_changed'}` cho
chính user (mọi subscription, `pushToUsers`): SW hiện "🔐 Bảo mật tài khoản"
— "Khóa/backup của bạn vừa được thay đổi. Nếu không phải bạn — đổi mật khẩu
ngay." → mở `/settings`. Push type 'security' của key-reset flow giữ copy
riêng như cũ (→ `/family`).

### Enroll trên device không-PRF / credential mới

- `register/options` trả `extensions.prf:{}`; client inject `prf.eval.first`
  (salt random 32B, client-side — salt không bí mật). Attestation trả
  `prf.results.first` ngay → wrap luôn. Nếu không (authenticator cũ) → chạy
  1 assertion phụ qua `unlock/options {credentialId, salt}` (route chấp nhận
  client salt CHỈ khi chưa có backup row) → lấy PRF output → wrap.
- `wrap_method` là độc quyền per backup row (single blob) — passphrase là
  phương án enroll thay thế cho thiết bị không-PRF, không phải lớp wrap thứ
  hai. Re-wrap (passphrase→prf) làm bằng PUT với ticket từ credential mới.
- Thêm device thật-sự-mới (credential không sync, không còn device cũ):
  chỉ khả thi nếu backup là passphrase (session-gated GET). Backup prf-wrap
  cần đúng credential (passkey sync iCloud/Google) — documented limitation.

## Call signaling integrity

```
mac = HMAC-SHA256(HKDF(ECDH(my_priv, peer_pub), info="signal"), payload_json)
→ mỗi call.offer/answer/ice/hangup kèm mac; peer verify trước khi apply SDP.
Chống server MITM fingerprint. Media: DTLS-SRTP P2P (E2E transport sẵn).
```

## Đã biết không có (roadmap)

- Forward secrecy / ratchet (double ratchet) — static keys, MVP chấp nhận
- Key verification UI đã có TOFU pin + fingerprint + changed-key block + consent
  history. Safety numbers/transparency ngoài băng vẫn là bước kế tiếp nếu cần
  chống active malicious server tuyệt đối hơn. `profiles.identity_public_key`
  vẫn user-updateable own row nên peer pub khi gửi vẫn cần pin/verify; không
  coi TOFU là key transparency.
- Trade-off unlock re-publish: pub server lệch blob → blob thắng (re-publish).
  Rủi ro còn: thiết bị CŨ giữ blob local stale sau key-reset (identity mới)
  unlock lại → re-publish pub CŨ. Hạn chế bằng cảnh báo toast khi mismatch;
  cần server-side gate cho `identity_public_key` update (migration) để đóng.
- Step-up password re-auth: `signInWithPassword` tạo session server-side
  (persistSession:false) — chứng minh knowledge-of-password; attacker có CẢ
  password lẫn session thì thắng mọi gate (ngoài threat model — đổi mật khẩu
  là response).
- SFrame/Insertable Streams — chỉ cần khi có SFU group calls
- Oversight tin cậy client con — client con wrap key cho parent; client bị sửa thì không wrap

## Test vectors nên viết khi implement (Phase 6)

- ECDH + HKDF: 2 keypair → cùng shared secret → wrap/unwrap roundtrip
- AES-GCM message roundtrip + tamper → phải reject
- PBKDF2 fallback: passphrase → unwrap blob roundtrip
- Parent scope: parent C unwrap được key_A, KHÔNG unwrap được key_B
