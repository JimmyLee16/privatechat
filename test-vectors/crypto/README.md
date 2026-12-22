# test-vectors/crypto — frozen crypto vectors (M0-PR2/M0-PR4)

Frozen test vectors cho legacy crypto v1/v2 và envelope v3 theo roadmap
`docs/rfc/001-implementation-roadmap.md` §3 (M0-PR2/M0-PR4) và yêu cầu vector tại
`docs/rfc/006-crypto-agility-pq.md` §13.1 (mục 1 — Legacy frozen vectors) +
`docs/rfc/003-forward-secrecy.md` §17.2 (TV-MIG-001, taxonomy chung).

## Quy tắc (đọc trước khi sửa bất kỳ file nào trong thư mục này)

1. **Frozen.** Vector đã commit là immutable. Sửa ciphertext/key/iv = vô hiệu
   mọi regression test đang dựa vào nó. Muốn đổi behavior crypto → thêm vector
  /file MỚI, không sửa vector cũ (trừ khi có quyết định re-freeze explicit
   trong roadmap và review diff toàn bộ).
2. **Test-only.** Mọi private key/scalar/passphrase/PRF output/iv trong đây
   là giá trị random sinh một lần cho test, được đánh dấu TEST-ONLY trong
   từng file. Tuyệt đối không copy vào production, không dùng làm seed cho
   bất kỳ tài khoản thật nào. Không có secret production nào được phép xuất
   hiện trong thư mục này.
3. **Không plaintext nhạy cảm.** Payload trong vector là chuỗi test vô nghĩa
   ("Xin chào — vector test …"). Không nhúng dữ liệu thật của user.
4. **Format JSON**, UTF-8, key snake_case, byte arrays encode `base64url`
   (không padding) hoặc `hex` lowercase — ghi rõ trong tên field
   (`*_base64url` / `*_hex`). File kết thúc newline.
5. Mỗi fixture có `vector` (ID dạng `TV-…`), `description`, `notes` liệt kê
   invariant phải kiểm. Smoke runner là source of truth cho check thực thi.
6. `generate-fixtures.mjs` và `generate-envelope-v3-vector.mjs` là tool sinh
   fixture ban đầu — **không chạy trong verify flow**. Chạy lại = re-freeze
   (xem rule 1).

## Files

| File | Vector ID | Cover |
|---|---|---|
| `keys.json` | — | TEST-ONLY P-256 identity owner/audience (pkcs8 + public JWK), sender key raw 32B, backup KEK material (PRF output, passphrase, PBKDF2 salt) |
| `message-v1.json` | `TV-LEGACY-MSG-V1` | v1 raw AES-GCM(senderKey, JSON payload) — không magic, không AAD. Roundtrip + tamper reject |
| `message-v2.json` | `TV-LEGACY-MSG-V2` | v2 `PCMSG02\0` envelope + AAD canonical. Roundtrip + wrong conv/msg/sender/key_version/type reject + missing-context reject |
| `keywrap-ecdh-hkdf.json` | `TV-LEGACY-KEYWRAP` | P-256 ECDH → HKDF-SHA256(salt=conv, info=`senderkey-v1`) → AES-GCM KEK wrap/unwrap sender key. Fixed frozen wrapped row |
| `backup-blob.json` | `TV-LEGACY-BACKUP` | Backup plaintext v1 (raw pkcs8) / v2 (JSON `{v:2,priv,pub}`) parse, pub-mismatch → `KeyMismatchError`, malformed reject, wrapped blob roundtrip qua PRF-KEK và PBKDF2-KEK |
| `envelope-v3.json` | `TV-ENVELOPE-V3-MSG` | `PCENV03\0` strict canonical header + nonce + AES-256-GCM body. Exact golden bytes, AAD/context binding, strict parser rejects malformed/tampered/unknown/mismatched suite |

## Chạy verify

```bash
npm run test:crypto
```

Command này chạy cả frozen crypto vectors (`scripts/smoke-crypto-vectors.ts`)
và immutable suite registry invariants (`scripts/smoke-crypto-suites.ts`). Nếu
chỉ debug riêng legacy/envelope vectors, vẫn có thể chạy trực tiếp
`npx tsx scripts/smoke-crypto-vectors.ts`.

Runner load fixtures + exercise production functions trong `lib/crypto/`
(encryptMessage/decryptMessage/wrapKey/unwrapKey/parseBackupIdentity/
wrapWithKek/deriveKek…) và strict helpers trong `lib/crypto/envelope-v3.ts`.
In pass/fail từng check; không in key material.

## Coverage map theo RFC006 §13.1 mục 1

- v1 raw AES-GCM message roundtrip/tamper → `message-v1.json` ✅
- v2 `PCMSG02\0` roundtrip + wrong conv/msg/sender/version/type → `message-v2.json` ✅
- backup blob v1 raw pkcs8 + v2 `{v,priv,pub}` parse/mismatch → `backup-blob.json` ✅
- P-256 ECDH/HKDF wrap/unwrap cố định → `keywrap-ecdh-hkdf.json` ✅
- envelope v3 strict framing/AEAD golden vector → `envelope-v3.json` ✅

## TODO cho các PR sau

- Parser dispatch v1/v2/v3 thống nhất — hiện smoke runner chỉ check shape
  thủ công, chưa có module parser production.
- Registry snapshot vectors — M0-PR1 (suite registry).
- Ratchet/X3DH/device-cert vectors (TV-X3DH/DR/CERT/ENV) — M2, theo
  `docs/rfc/003-forward-secrecy.md` §17.2.
