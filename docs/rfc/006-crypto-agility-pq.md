# RFC 006 — Crypto-agility và lộ trình hybrid post-quantum

**Issue:** GitHub `#6` — `[Crypto][P1] Crypto-agility + hybrid post-quantum migration path`
**Trạng thái:** Draft v0.1 — chưa implement
**Phụ thuộc/liên quan:** `#3` forward secrecy + post-compromise security, `#4` identity verification + transparency, `#5` backup/recovery redesign
**Phạm vi:** messaging/key wrapping/file/call-signaling crypto envelope ở client. Không thay đổi game engine, không làm plaintext lộ ra server, không implement code trong tài liệu này.

---

## 1. Tóm tắt quyết định đề xuất

1. Đưa toàn bộ primitive đang hard-code vào một **algorithm-suite registry immutable, append-only**. Mỗi suite có numeric ID + string ID + lifecycle state riêng; không được sửa nghĩa của một ID đã phát hành.
2. Thêm **envelope v3 tự mô tả** cho key wrapping và message ciphertext. Envelope chứa suite ID, kind, header được authenticate bằng AEAD AAD, nonce và ciphertext/tag. Legacy v1/v2 vẫn đọc được nhưng trở thành read-only sau rollout.
3. Tách rõ 3 lớp:
   - **KEM/key establishment**: ECDH hiện tại, sau đó X25519 và hybrid `MLKEM768-X25519`/`X-Wing`.
   - **KDF/transcript**: HKDF có domain separation theo suite và transcript đầy đủ.
   - **DEM/AEAD**: AES-256-GCM trong giai đoạn đầu; cipher mới chỉ vào bằng suite mới.
4. Không làm “negotiation” kiểu chọn denominator thấp nhất cho từng message. Capability advertisement là một phần của **key bundle có pin/monotonic/ý định xác thực**; khi một conversation/epoch đã nâng lên suite mạnh hơn thì không rollback.
5. Lộ trình PQ thực tế cho browser:
   - trước mắt rollout crypto-agility bằng classical suite v3;
   - thêm X25519 khi key bundle sẵn sàng;
   - bật hybrid `MLKEM768-X25519` theo feature flag chỉ khi implementation đạt review (ưu tiên WebCrypto native; fallback JS/WASM phải qua dependency/security gate);
   - không bật pure-PQ làm mặc định trong tương lai gần.
6. Không batch re-encrypt ciphertext lịch sử. Dùng **dual-read**: ciphertext cũ đọc bằng suite cũ, ciphertext mới ghi bằng suite của crypto epoch hiện tại. Key rotation tạo boundary mới; rewrap cùng một sender key không bồi thường được compromise cũ.
7. `#6` chỉ cung cấp substrate versioning/agility. `#3` quyết định ratchet/prekey/forward secrecy, `#4` quyết định authentication/transparency cho key bundle và capability, `#5` quyết định secret nào được backup/recover.

---

## 2. Hiện trạng và điểm hard-coding

### 2.1 Inventory hiện tại

| Lớp | Hiện trạng | Vị trí tham khảo |
|---|---|---|
| Identity key | ECDH P-256, private key backup dạng pkcs8; public JWK trong `profiles.identity_public_key` | `lib/crypto/identity.ts:24-30`, `docs/crypto.md:7-13` |
| Pairwise key establishment | `ECDH(owner_priv, audience_pub)` P-256 | `lib/crypto/audience.ts:32-43` |
| KDF | HKDF-SHA256, `salt=conv_id`, `info="senderkey-v1"` hoặc `"signal"` | `lib/crypto/audience.ts:51-57`, `lib/crypto/sender-key.ts:28`, `lib/crypto/signal-hmac.ts:15-17` |
| Sender key | AES-GCM-256, random per `(owner, conversation, key_version)` | `lib/crypto/sender-key.ts:58-84` |
| Sender-key wrap | AES-GCM 256 với KEK pairwise; row chỉ có `wrapped_key`, `iv`, `key_version` | `lib/crypto/audience.ts:69-117`, `supabase/migrations/0001_schema.sql:46-55` |
| Message DEM | AES-GCM(sender key, JSON payload); IV 12 byte random | `lib/crypto/message.ts:254-282`, `supabase/migrations/0001_schema.sql:59-65` |
| Message envelope | v1 không marker; v2 có magic `PCMSG02\0` + AAD metadata | `lib/crypto/message.ts:97-105`, `docs/crypto.md:98-111` |
| File encryption | AES-GCM-256 random file key; descriptor nằm trong message ciphertext | `lib/crypto/file.ts:23-48` |
| Backup KEK | WebAuthn PRF output hoặc PBKDF2-SHA256 600k → AES-GCM-256 | `lib/crypto/keystore.ts:28-115` |
| Call signaling integrity | HMAC-SHA256 từ pairwise ECDH/HKDF | `lib/crypto/signal-hmac.ts:23-62` |
| Audience fingerprint | Canonical `PCAUD01` hard-code `crv=P-256` và tọa độ P-256 | `lib/crypto/sender-key.ts:415-463`, `supabase/migrations/0054_message_audience_guard.sql` |

### 2.2 Hạn chế kiến trúc

1. **Primitive bị rải khắp call site.** Thay key agreement hoặc AEAD hiện phải sửa identity, audience, sender-key, message, signal, backup và fingerprint logic.
2. **Không có algorithm-suite identity.** `key_version` là version vòng đời sender key, không phải crypto version. Không thể biết một wrapped row hay ciphertext được tạo bằng suite nào ngoài heuristic magic v2/absence-of-magic v1.
3. **v2 không đủ cho agility.** `PCMSG02\0` chỉ đánh dấu message envelope v2; nó không mô tả KEM/KDF/DEM, không mô tả keywrap rows, không chứa artifact của KEM.
4. **Identity bundle đơn lẻ.** `profiles.identity_public_key` là một JWK P-256. Không có chỗ chuẩn cho X25519/ML-KEM public key, key IDs, capabilities, sequence number, expiry hay predecessor hash.
5. **Audience guard hard-code P-256.** `PCAUD01` không thể canonicalize key bundle mới. Migration sang suite khác mà không nâng canonical format sẽ mở lại khoảng TOCTOU/trust ambiguity.
6. **Static key agreement không forward secrecy.** RFC này không giải quyết bài toán đó; nó thuộc `#3`. Tuy nhiên agility substrate phải đủ chỗ cho ephemeral/prekey/ratchet metadata để `#3` không phải phá envelope lần nữa.
7. **Backup blob v2 chỉ mô tả một identity key.** Khi có nhiều algorithm key và/hoặc device keys, format `{v:2, priv, pub}` không đủ. Secret lifetime thuộc `#5`, nhưng envelope/registry phải cho phép backup vNext độc lập.

---

## 3. Mục tiêu và non-goals

### 3.1 Mục tiêu

- Thêm được cipher/key-agreement suite mới mà không rewrite protocol logic và không phá client cũ đang đọc dữ liệu cũ.
- Mọi ciphertext/wrapped key mới đều tự nhận diện suite và fail-closed với suite không hỗ trợ/không hợp lệ.
- Chống downgrade/rollback ở mức protocol và client policy; không phụ thuộc vào server honest.
- Có migration path hybrid PQ khả thi trong browser, rõ ràng về dependency và giới hạn forward secrecy.
- Không làm plaintext hoặc private key material lộ ra trong migration, logging, analytics, server RPC hay push notification.
- Cho phép `#3/#4/#5` landing độc lập bằng contract rõ ràng.

### 3.2 Non-goals của RFC này

- Không chọn hoặc thiết kế Double Ratchet/MLS. Đó là `#3`.
- Không thiết kế key transparency log hoặc safety-number UX. Đó là `#4`.
- Không quyết định mô hình multi-device backup/recovery cuối cùng. Đó là `#5`.
- Không chuyển game moves sang E2E; game payload hiện plaintext theo thiết kế riêng.
- Không yêu cầu pure post-quantum ngay. Hybrid là mục tiêu chuyển tiếp an toàn hơn.

---

## 4. Threat model

Các attacker liên quan:

1. **Passive server/operator + harvest-now-decrypt-later:** thu ciphertext hôm nay, chờ máy tính lượng tử hoặc key compromise sau này.
2. **Active malicious server:** sửa public key/capability, rollback key bundle, strip hybrid capability, replay ciphertext vào context khác.
3. **Stolen session:** chưa có private key nhưng cố publish key/capability giả hoặc ghi đè backup.
4. **Compromised legacy long-term key:** attacker có identity private key P-256 cũ và ciphertext cũ.
5. **Mixed-version ecosystem:** một số device/member chưa hiểu v3/hybrid; attacker lợi dụng để ép downgrade.
6. **Malicious ciphertext malleability/recontextualization:** đổi suite/header/nonce/conversation/sender/type để client giải sai context.

Giả định vẫn giữ từ `docs/crypto.md`: server chỉ lưu ciphertext; private key plaintext không rời device; client của child là trust boundary cho parent oversight. PQ migration không làm thay đổi các giả định này.

---

## 5. Nguyên tắc crypto-agility an toàn

1. **Immutable registry, append-only.** Một suite ID đã release không bao giờ đổi primitive, encoding, transcript hoặc security semantics. Sửa bất kỳ phần nào → suite ID mới.
2. **Explicit, not implicit.** Không suy ra algorithm từ độ dài key/ciphertext. Mọi envelope v3 phải mang suite ID; legacy chỉ là ngoại lệ migration được hard-code tại parser boundary.
3. **Transcript binding.** Shared secret không chỉ là output ECDH/KEM; KDF phải bind suite ID, envelope version, conversation/owner/audience/key epoch, public key/artifact IDs và context sử dụng.
4. **No silent runtime downgrade.** Không có logic “peer không trả lời hybrid → gửi classical”. Khả năng crypto là một phần của authenticated/pinned key bundle. Thay đổi làm giảm security phải bị reject hoặc yêu cầu user action tường minh theo policy `#4`.
5. **Monotonic deployment.** Suite floor của một conversation/epoch chỉ tăng, không giảm. Member legacy không thể tham gia epoch mới; không được hạ toàn conversation để accommodate họ.
6. **Read old, write current.** Dual-read là migration strategy. Không dual-write hai bản ciphertext của cùng plaintext trừ khi có RFC riêng, vì nó nhân metadata/storage và tạo thêm oracle.
7. **Fail closed.** Unknown magic, unknown suite, suite bị forbid, malformed header, nonce mismatch, artifact malformed, wrong context, unsupported implementation → reject; không fallback v1.
8. **No plaintext migration qua server.** Server không bao giờ nhận plaintext hay private key. Rekey/rewrap/re-encrypt nếu có phải xảy ra client-side.
9. **Cryptographic erasure không thay deletion.** Suite mới không làm ciphertext cũ an toàn nếu key cũ đã lộ. Rotation chỉ bảo vệ boundary sau rotation.
10. **Implementation agility cũng quan trọng như algorithm agility.** Registry cho phép cùng suite có nhiều provider (native WebCrypto/WASM/JS), nhưng provider phải được feature-detect và audit; provider không được đổi wire format.

---

## 6. Algorithm-suite registry

### 6.1 Shape bắt buộc

Mỗi registry entry phải có đủ các trường logic sau (tên field implementation có thể khác nhưng semantics không đổi):

```ts
type SuiteLifecycle =
  | "draft"          // chưa được phát hành wire format
  | "experimental"   // chỉ sau feature flag/test conversation
  | "read-only"      // decrypt/unwrap history, không ghi mới
  | "write-preferred"// rollout mặc định cho audience đủ capability
  | "write-required" // không được ghi suite yếu hơn cho scope đã nâng floor
  | "deprecated"     // vẫn đọc nếu cần, cảnh báo telemetry/devtools
  | "forbidden";     // không đọc/ghi trừ forensic migration tool riêng

interface AlgorithmSuite {
  numericId: number;          // u16 trong envelope; 0x0000 reserved invalid
  id: string;                 // stable string ID, ví dụ "PC-H1"
  lifecycle: SuiteLifecycle;
  establishment: {
    kind: "static-nike" | "kem" | "hybrid-kem" | "ratchet-session";
    algorithm: string;        // "ECDH-P256", "X25519", "MLKEM768-X25519", ...
    artifact: "none" | "ephemeral-public" | "kem-ciphertext" | "prekey-bundle";
  };
  kdf: {
    algorithm: "HKDF-SHA256" | "HKDF-SHA384" | string;
    transcriptVersion: string; // ví dụ "privatechat/kdf-transcript/v3"
  };
  aead: {
    algorithm: "AES-256-GCM" | "CHACHA20-POLY1305" | string;
    nonceBytes: number;
    tagBytes: number;
  };
  hash: "SHA-256" | "SHA-384" | string;
  mac?: "HMAC-SHA256" | "HMAC-SHA384" | string;
  signature?: string;         // chưa chọn cho identity bundle; xem §12.2
  publicKeyFormats: string[]; // JWK/raw-public/raw-seed/spki...
  wireEnvelope: 1 | 2 | 3;
  introducedIn: string;       // release/spec revision
  sunsetAfter?: string;       // policy/documentation only, không phải kill switch remote
}
```

Registry là dữ liệu client-shipped, không phải remote config. Server có thể validate allowlist tương thích nhưng **không được là nguồn chân lý duy nhất** cho security policy.

### 6.2 Suite khởi đầu đề xuất

| numeric ID | string ID | establishment | KDF | AEAD | lifecycle dự kiến | Ghi chú |
|---:|---|---|---|---|---|---|
| `0x0001` | `PC-C1` | ECDH-P256 static NIKE | HKDF-SHA256, legacy labels | AES-256-GCM | hiện tại write; sau rollout → `read-only` | v1/v2 hiện hữu; không artifact |
| `0x0002` | `PC-C2P` | ECDH-P256 static NIKE | HKDF-SHA256, transcript v3 | AES-256-GCM | transition `write-preferred` | Cùng primitive P-256 nhưng envelope/transcript v3; dùng để rollout agility không đồng thời re-key |
| `0x0003` | `PC-C2X` | X25519 static/ephemeral NIKE | HKDF-SHA256, transcript v3 | AES-256-GCM | optional classical agile | Cần thêm X25519 key vào bundle; hữu ích như baseline trước hybrid |
| `0x0101` | `PC-H1` | `MLKEM768-X25519` hybrid KEM | HKDF-SHA256 hoặc SHA-384 theo final X-Wing guidance | AES-256-GCM | `experimental` → `write-preferred` | Chỉ bật sau dependency/native-support gate; xem §9 |

Quy tắc:

- `PC-C1` không có envelope v3. Nó biểu diễn cả v1/v2 hiện tại để registry có thể dispatch legacy parser.
- `PC-C2P` không làm mạnh hơn về mặt toán học; mục đích là tách migration wire/agility khỏi migration key type để giảm risk.
- `PC-C2X` không được dùng như excuse để trì hoãn hybrid vô hạn; nó là baseline khi hybrid chưa khả dụng.
- `PC-H1` phải implement đúng construction chuẩn cuối cùng được chọn (`MLKEM768-X25519`/X-Wing). Không tự chế combiner kiểu XOR/concatenate ad hoc. Nếu draft chuẩn đổi bytes/semantic trước khi finalize, phải cấp suite ID mới.
- Suite mới cho ChaCha20-Poly1305, ML-KEM-1024, ML-DSA, hoặc ratchet-session là tương lai; RFC này không chọn.

### 6.3 Lifecycle không phải remote kill-switch

Lifecycle được compile vào client release và thay đổi qua versioned migrations/config tests. Một server flag có thể được dùng để rollout feature, nhưng:

- server flag chỉ được làm policy “không bật”; không được làm client chấp nhận suite mà local registry đã mark `forbidden`;
- client phải cache/hard-code minimum security floor;
- attacker sửa server config không được gây silent downgrade.

---

## 7. Envelope v3

### 7.1 Wire layout

Mọi ciphertext v3 trong `messages.ciphertext` và mọi wrapped-key v3 trong `conversation_member_keys.wrapped_key` đều là byte string:

```
offset  length  field
0       8       ASCII magic "PCENV03\0"
8       2       suite numeric ID, big-endian u16
10      2       header_len, big-endian u16, 1..4096
12      N       header_bytes (UTF-8 JSON strict, N = header_len)
12+N    12      nonce (cho AES-GCM; suite khác phải định nghĩa nonceBytes riêng trong spec mới)
...     ...     AEAD ciphertext || tag (format output nguyên bản của provider)
```

Ghi chú:

- `suite numeric ID` ngoài header là fixed-field dispatch byte. Header cũng chứa string suite ID để debug/audit; mismatch numeric↔string → reject.
- AEAD AAD bao gồm toàn bộ prefix `magic || suite_id || header_len || header_bytes || nonce` cộng external context. Do đó sửa suite/header/nonce làm authentication fail.
- `iv` bytea hiện có trong DB vẫn lưu copy của nonce trong giai đoạn migration. Receiver bắt buộc byte-compare `iv` column với nonce trong envelope; mismatch → reject. Schema tương lai có thể drop cột `iv` sau khi mọi reader đều là v3.
- Header JSON phải strict: object phẳng hoặc schema đã định nghĩa, keys sorted lexicographically, không whitespace, UTF-8, không duplicate keys, không unknown fields. Receiver dùng **raw header bytes** trong AAD, không canonicalize lại để authenticate.
- Không nhúng plaintext length, sender name, nội dung preview hay metadata nhạy cảm vào header.

### 7.2 Header kinds

`kind` là required string. Ban đầu chỉ mở hai kind:

#### `kind="msg"`

```json
{"dem":"AES-256-GCM","kind":"msg","suite":"PC-C2P","v":3}
```

Ý nghĩa: ciphertext body là message payload JSON hiện tại (text/attachments/reply/sticker/game/...) sau validate schema. Metadata conversation/message/sender/type không nằm trong header vì đã có DB/context; thay vào đó external AAD bind chúng.

#### `kind="keywrap"`

Ví dụ hybrid:

```json
{"artifact":"<base64url kem ciphertext>","dem":"AES-256-GCM","kem":"MLKEM768-X25519","kind":"keywrap","recipient":"<key_id>","suite":"PC-H1","v":3}
```

Ví dụ classical:

```json
{"artifact":"","dem":"AES-256-GCM","kem":"ECDH-P256","kind":"keywrap","recipient":"<key_id>","suite":"PC-C2P","v":3}
```

Ý nghĩa: body là key material được wrap (hiện là sender key raw 32 bytes; `#3` có thể đổi thành session/prekey secret container versioned riêng).

`key_id` phải deterministic và không reversible thành private key:

```
key_id = "k1_" + base64url(SHA256(
  ASCII("privatechat/key-id/v1") || suite_numeric_u16be || public_key_bytes
))
```

Dùng full digest base64url trong giai đoạn đầu; không truncate trừ khi có phân tích collision/UX riêng.

### 7.3 External authenticated context

Không dùng concatenation tự do. Mỗi kind có line-based canonical context:

#### Message context

```
privatechat/aad-context/msg/v3
conv=<canonical uuid lowercase>
msg=<canonical uuid lowercase>
sender=<canonical uuid lowercase>
key_version=<decimal integer>
type=<message_type>
```

#### Keywrap context

```
privatechat/aad-context/keywrap/v3
conv=<canonical uuid lowercase>
owner=<canonical uuid lowercase>
audience=<canonical uuid lowercase>
key_version=<decimal integer>
```

`key_version` tiếp tục nghĩa là vòng đời sender key; nó **không** phải crypto version. `#3` có thể thay bằng/ bổ sung `epoch`, `session`, `counter` nhưng phải làm bằng context schema mới có version riêng.

AAD cuối cùng:

```
AAD = UTF8("privatechat/envelope-v3\0")
      || envelope_prefix
      || UTF8(context_lines)
```

`envelope_prefix` gồm magic, suite ID, header length, raw header và nonce đúng layout §7.1.

### 7.4 Parser rules

1. Nếu bắt đầu `PCMSG02\0` → legacy v2 parser hiện tại.
2. Nếu bắt đầu `PCENV03\0` → v3 parser strict.
3. Ngược lại → legacy v1 parser chỉ trong read path và chỉ cho suite `PC-C1`.
4. Không strip magic rồi thử nhiều suite. Dispatch theo numeric suite đọc từ prefix.
5. Không decrypt trước khi parse tối thiểu để chọn provider; nhưng không trust bất kỳ semantic nào của header cho tới khi AEAD authentication thành công.
6. Sau decrypt: validate payload shape như hiện tại (`validateMessagePayload`) và validate context khớp DB row/guarded RPC.
7. Mọi parse/decrypt failure đều thành LockedBubble/error có mã nội bộ; không expose oracle chi tiết ra API/public logs.

---

## 8. Tách KDF/KEM/DEM

### 8.1 Boundary implementation

Code protocol không gọi trực tiếp `crypto.subtle` cho primitive ngoài provider layer. Boundary đề xuất:

```ts
interface KeyEstablishmentProvider {
  readonly suite: AlgorithmSuite;
  generateKeyPair?(): Promise<unknown>;
  encapsulate?(args: {
    recipientPublicKey: unknown;
    transcript: Uint8Array;
  }): Promise<{ sharedSecret: Uint8Array; artifact: Uint8Array }>;
  decapsulate?(args: {
    recipientPrivateKey: unknown;
    artifact: Uint8Array;
    transcript: Uint8Array;
  }): Promise<Uint8Array>;
  deriveStaticShared?(args: {
    myPrivateKey: unknown;
    peerPublicKey: unknown;
    transcript: Uint8Array;
  }): Promise<Uint8Array>;
}

interface KdfProvider {
  deriveKey(args: {
    suite: AlgorithmSuite;
    ikm: Uint8Array;
    salt: Uint8Array;
    info: Uint8Array;
    lengthBytes: number;
  }): Promise<Uint8Array>;
}

interface DemProvider {
  seal(args: {
    suite: AlgorithmSuite;
    key: Uint8Array | CryptoKey;
    nonce: Uint8Array;
    plaintext: Uint8Array;
    aad: Uint8Array;
  }): Promise<Uint8Array>;
  open(args: {
    suite: AlgorithmSuite;
    key: Uint8Array | CryptoKey;
    nonce: Uint8Array;
    ciphertext: Uint8Array;
    aad: Uint8Array;
  }): Promise<Uint8Array>;
}
```

`sender-key.ts`, `message.ts`, `file.ts`, `signal-hmac.ts`, backup/recovery chỉ orchestrate; chúng không hard-code `"P-256"`, `"senderkey-v1"` hay `"AES-GCM"` nữa.

### 8.2 Transcript v3 cho key establishment

Trước khi derive KEK, tạo transcript length-delimited:

```
transcript = SHA256(
  len8("privatechat/key-establishment/v3") || value ||
  len8(suite_id_string) ||
  len8(conv canonical uuid) ||
  len8(owner canonical uuid) ||
  len8(audience canonical uuid) ||
  len8(decimal key_version) ||
  len8(sender/owner public key bytes or key_id) ||
  len8(recipient public key bytes or key_id) ||
  len8(kem artifact hoặc empty) ||
  len8(audience_bundle_fingerprint)
)
```

`len8` là u32 big-endian length. Không dùng string concatenation không phân biệt boundary. `audience_bundle_fingerprint` là output của canonical audience format mới (`PCAUD02`, xem §10.4), không phải fingerprint P-256 hiện tại.

KDF:

```
prk = HKDF-Extract(salt = transcript, ikm = shared_secret)
kek = HKDF-Expand(prk, info = "privatechat/keywrap/" + suite_id + "/v3", 32)
```

KHÔNG dùng trực tiếp shared secret làm key, không reuse `info="senderkey-v1"` cho v3.

### 8.3 DEM/key separation

- Sender key/content key và KEK phải là byte string/key object khác nhau.
- File key hiện nằm trong message ciphertext; không cần thay đổi ngay, nhưng file encryption provider phải lấy algorithm từ suite của message hoặc một file-suite field trong payload versioned.
- Signaling MAC key phải dùng info riêng (`privatechat/signal/<suite>/v3`) và không share KEK với keywrap.
- Backup KEK là domain riêng (`privatechat/backup/<backup-format>/<suite>/v3`), không share với sender key.

---

## 9. Hybrid post-quantum migration path thực tế cho browser

### 9.1 Nhận định ecosystem

Tại thời điểm draft:

- ECDH P-256, HKDF-SHA256, AES-GCM đã mainstream qua WebCrypto.
- X25519 đã xuất hiện rộng trong WebCrypto hiện đại nhưng không phải baseline tuyệt đối cho mọi thiết bị cũ/TV/browser embedded.
- ML-KEM/ML-DSA/hybrid KEM trong WebCrypto đang ở trạng thái proposal/implementation không đồng đều giữa browser. Không được giả định tất cả client production đều có.
- `MLKEM768-X25519` (X-Wing) là hướng hybrid hợp lý vì an toàn nếu một trong hai nhánh classical/PQ còn đứng. Construction phải theo chuẩn/implementation được review, không tự compose.
- Pure ML-KEM-768/1024 chỉ nên cân nhắc cho compliance đặc biệt sau khi hybrid đã ổn; không phải mặc định migration đầu tiên.

### 9.2 Dependency/provider matrix bắt buộc trước khi bật `PC-H1`

| Provider | Ưu điểm | Rủi ro/constraint | Quyết định đề xuất |
|---|---|---|---|
| WebCrypto native | Constant-time/platform implementation, key object/non-extractable tốt hơn, không bundle crypto code | Support uneven; API/draft naming có thể khác; cần feature-detect | Preferred khi đúng algorithm/semantics |
| TypeScript pure JS (ví dụ noble-style) | Bundle nhỏ hơn WASM, dễ audit diff, tree-shake tốt | Supply-chain, side-channel trong JS, phiên bản spec/final vectors | Chỉ sau security review + pin version + test vectors; không auto-adopt |
| WASM/liboqs-style | Coverage rộng, implementation chuyên PQ | Bundle/memory lớn, CSP/WASM compile, auditing binary, side-channel và startup cost | Chỉ prototype hoặc fallback nếu không còn lựa chọn; không làm default trước khi đo |
| Server-side assist | Không có | Phá E2E/private key boundary nếu server chạm secret | Cấm |

Trước khi thêm bất kỳ dependency nào phải có report tối thiểu: license, maintainer/security track record, audit status, exact spec version, deterministic test vectors, bundle size gzip/brotli, startup time trên low-end Android/iOS, CSP/WASM impact, khả năng non-extractable key, và update policy.

### 9.3 Ý nghĩa bảo mật và giới hạn

- Hybrid static key wrapping giảm rủi ro harvest-now-decrypt-later cho các shared secret mới nếu construction đúng, nhưng **không tự động tạo forward secrecy**. Nếu long-term private key/PQ seed tương ứng bị lộ và ciphertext/artifacts bị thu, attacker vẫn có thể decapsulate các wrap dùng static key đó.
- Vì vậy `PC-H1` có giá trị nhất khi đi cùng ephemeral/prekey/ratchet design của `#3`. Trước `#3`, nó chỉ là transitional hardening và phải được docs/UI mô tả trung thực.
- Không nói “quantum-proof” trong product copy. Chỉ nói “hybrid post-quantum key establishment” và nêu rõ classical+PQ.
- Kích thước artifact ML-KEM lớn hơn ECDH nhiều; phải đo row size, realtime payload, IndexedDB/storage, và backup payload trước rollout.

### 9.4 Key model migration

`profiles.identity_public_key` không nên bị morph ad hoc thành multi-key object. Thêm/trỏ tới versioned key bundle:

```json
{
  "v": 1,
  "bundle_seq": 3,
  "keys": {
    "p256_ecdh": {"kty":"EC","crv":"P-256","x":"...","y":"..."},
    "x25519": {"alg":"X25519","raw_public":"...","key_id":"k1_..."},
    "xwing": {"alg":"MLKEM768-X25519","raw_public":"...","key_id":"k1_..."}
  },
  "crypto": {
    "suites": ["PC-C1","PC-C2P","PC-C2X","PC-H1"],
    "min_read_suite": "PC-C1",
    "preferred_write_suite": "PC-H1"
  },
  "expires_at": "2027-01-01T00:00:00Z",
  "predecessor_hash": "<sha256 canonical previous bundle>"
}
```

Đây là wire example, không phải final schema. `#4` quyết định cách ký/verify. Trước khi có signature/transparency:

- client pin canonical hash toàn bundle trong Dexie theo owner/peer như pin hiện tại;
- `bundle_seq` chỉ được tăng; sequence thấp hơn local state → treat as rollback;
- removal của `PC-H1` sau khi đã thấy capability đó → treat như key-change/security event, không silently downgrade;
- thay đổi bất kỳ public key nào → reset trust tương đương identity key change;
- absent/legacy profile = capability `PC-C1` only.

Sau `#4`, capability statement phải nằm trong signed key-change/transparency transcript. Server có thể lưu/validate schema nhưng không được là root of trust.

### 9.5 Rollout stages

#### Stage A — agility classical-only

- Implement registry/parser/provider với behavior bit-for-bit tương thích `PC-C1`.
- V3 writes đầu tiên dùng `PC-C2P` để không buộc user rotate identity key ngay.
- Chỉ advance conversation floor khi **toàn bộ audience hiện tại** (members + parent oversight nếu owner là child) advertise `PC-C2P`.

#### Stage B — X25519 baseline

- Thêm X25519 key vào bundle cho client/browser hỗ trợ.
- Có thể dùng `PC-C2X` cho epoch mới khi audience đủ capability.
- Legacy browser không hỗ trợ X25519 vẫn đọc `PC-C1`; không có silent fallback trong conversation đã nâng floor.

#### Stage C — hybrid experimental

- `PC-H1` sau feature flag nội bộ/beta, test vectors, performance và dependency gate.
- Chỉ enable write trong conversation/epoch khi toàn bộ audience advertise H1 và local security floor cho phép.
- Khi H1 đã được observed/pinned cho một pair/conversation, monotonic policy chặn write suite thấp hơn cho tin mới.

#### Stage D — hybrid preferred/default

- Sau khi đủ population support và QA: H1 chuyển `write-preferred`.
- `PC-C1` chuyển `read-only`; `PC-C2P/C2X` là fallback read hoặc write chỉ cho legacy scope chưa nâng floor.
- Không force user nâng cấp bằng cách làm mất history; UX phải nói rõ thiết bị cũ không tham gia epoch mới.

#### Stage E — deprecation

- Khi retention/deletion policy cho phép, legacy read support có thể deprecated nhưng không `forbidden` nếu vẫn cần migration forensic.
- Không xoá parser cũ chỉ vì cipher suite cũ yếu nếu user vẫn có ciphertext chưa migrate/delete; phải có data-retention decision trước.

---

## 10. Rollback/downgrade resistance và ciphertext migration

### 10.1 Suite floor và monotonic state

Client phải lưu local monotonic state tối thiểu:

- `(owner_uid, peer_uid) -> highest observed bundle_seq, bundle hash, highest suite rank/capabilities`;
- `(conversation_id, owner_id) -> crypto epoch, minimum write suite, highest observed message suite`;
- `(conversation_id) -> audience capability fingerprint tại epoch hiện tại`.

Quy tắc:

1. Nếu server/bundle quay về `bundle_seq` nhỏ hơn → reject/cảnh báo security.
2. Nếu capability mạnh bị remove mà không có key-change hợp lệ → block send.
3. Nếu conversation đã thấy new messages ở H1, không chấp nhận new messages C1/C2P cho cùng owner/epoch trừ khi có migration statement hợp lệ do `#4` định nghĩa. Legacy history vẫn đọc.
4. User không thể tick một checkbox UI để downgrade global. Mọi exception phải là release policy hoặc key migration được xác thực.
5. Suite ranking là fixed ordering do registry declare; không lấy thứ tự list từ server làm độ mạnh.

### 10.2 Mixed audience policy

Audience gồm members + self + parents nếu owner là child. Vì parent oversight là một phần cryptographic audience, capability của parent cũng ảnh hưởng floor.

- **Conversation chưa nâng floor:** có thể tiếp tục ghi suite phù hợp cao nhất mà toàn bộ audience hỗ trợ.
- **Conversation đã nâng floor:** thêm member/parent không hỗ trợ floor → block add/join hoặc yêu cầu họ update; không hạ floor.
- **Member bị remove:** rotation key vẫn theo logic hiện tại/#3. Rotation có thể đồng thời advance suite nếu audience mới đủ capability.
- **1:1 pair mới:** nếu một side chỉ C1, có thể dùng C1 trong giai đoạn transition, nhưng UX/security state phải thể hiện “legacy encryption” nếu product quyết định.
- Không có per-message fallback nếu KEM encapsulation fail do network/race. Fail send, retry, hoặc re-read fresh bundle; không write classical thay thế.

### 10.3 Dual-read strategy

Reader dispatch:

```
if magic == PCENV03 -> parse v3 suite from prefix
else if magic == PCMSG02 -> legacy v2 / PC-C1
else -> legacy v1 / PC-C1
```

Yêu cầu:

- v1/v2 read path giữ nguyên semantics hiện tại, kèm regression vectors.
- v3 read path không được fallback v1 khi context/header/suite lỗi.
- Cache plaintext sender key phải key theo `(conv, owner, key_version, suite)` chứ không chỉ `(conv, owner, key_version)`, để tránh cache confusion.
- LockedBubble phải phân biệt nội bộ `unsupported-suite`, `legacy-decrypt-failed`, `context-mismatch`, nhưng UI không leak chi tiết cryptographic oracle.

### 10.4 Audience canonical format mới

`PCAUD01` hard-code P-256. Trước khi v3 writes production, cần `PCAUD02` canonical/fingerprint:

```
PCAUD02
conv=<uuid>
owner=<uuid>
sender_key_version=<n>
crypto_epoch=<n>
suite_floor=<suite id>
members=<sorted uuids>
parents=<sorted uuids>
key_bundles=<uid>:<sha256 canonical bundle hash>,...
```

Server guarded RPC/trigger phải validate cùng fingerprint này trong transaction write. Nếu không, attacker có thể race audience/key-bundle change giữa preflight và write. `#4` cung cấp authentication của bundle, nhưng `PCAUD02` vẫn cần bind đúng bundle bytes/capability vào write.

### 10.5 Rekey/rewrap/migration ciphertext

- Không batch decrypt/re-encrypt lịch sử trên server.
- Không tự động rewrap cùng sender key từ classical sang hybrid rồi xoá classical wrap: attacker đã capture classical wrap trước đó vẫn giữ được khả năng compromise nếu classical key bị lộ. An toàn hơn là rotate sender key/epoch mới.
- Wrapped rows cho key_version cũ phải giữ nguyên miễn còn cần đọc history. Xoá chúng là deletion decision, không phải crypto migration.
- Attachment ciphertext không cần re-encrypt vì file key nằm trong message payload. Nếu message migration không xảy ra, attachment cũng không “nâng cấp” được; phải document rõ.
- Optional future feature: client-local re-encrypt cached plaintext để giảm legacy exposure trên device, nhưng đây không thay server ciphertext và không làm history retroactively safe.

---

## 11. Interaction với issues `#3`, `#4`, `#5`

### 11.1 `#3` — Messaging protocol forward secrecy + post-compromise security

`#3` là owner của:

- ratchet/prekey/session design;
- epoch/counter/session resumption;
- member leave/kick boundary;
- loss/reorder/device restore semantics.

`#6` cung cấp:

- suite registry IDs và lifecycle;
- v3 envelope/header/AAD framing;
- provider abstraction KEM/KDF/DEM;
- monotonic anti-downgrade policy;
- migration/dual-read rules.

Contract giữa hai issue:

1. `#3` không được hard-code suite mới ngoài registry.
2. Nếu ratchet cần metadata wire (ví dụ `epoch`, `counter`, `previous_counter`, prekey ID), `#3` định nghĩa strict fields cho `kind="msg"` hoặc kind mới. Unknown fields vẫn reject.
3. Forward secrecy đòi hỏi ephemeral/prekey artifact; `establishment.artifact` trong registry phải mô tả đúng. Không claim FS nếu artifact vẫn static.
4. Sender-key `key_version` hiện tại không đủ biểu diễn ratchet epoch. `#3` phải chọn mapping/backward compatibility trước khi đổi context schema.
5. Parent oversight audience phải được encode rõ trong session design; không được “giải” bằng cách copy master secret mở mọi thứ trừ khi threat model `#5` chấp nhận tường minh.

### 11.2 `#4` — Identity key verification + transparency hardening

`#4` là owner của:

- safety-number/verification UX;
- signed key-change statement;
- server constraints cho `identity_public_key`/bundle update;
- transparency/audit/fork detection.

`#6` phụ thuộc `#4` cho downgrade resistance mạnh:

1. Capability suite chỉ có giá trị nếu key bundle không bị server rollback/strip. Trước `#4`, client chỉ có local monotonic TOFU pin — đủ phát hiện trên device đó nhưng không chống fork toàn cầu.
2. Key-change statement phải ký trên canonical bundle hash, `bundle_seq`, suite capabilities và expiry/predecessor hash.
3. Current ECDH P-256 key không phải signing key. `#4` phải quyết định thêm signing key (ví dụ Ed25519/ECDSA P-256, và sau này PQ signature nếu cần). `#6` chỉ chừa field `signature` trong suite/registry, không chọn sớm.
4. Safety number nên hash toàn canonical key bundle + user IDs + bundle_seq, không chỉ P-256 x/y như hiện tại.
5. Migration từ profile key đơn lẻ sang bundle phải không invalidate pin cũ nếu P-256 key không đổi; pin migration cần test riêng.

### 11.3 `#5` — Backup/recovery redesign cho ratchet-era multi-device

`#5` là owner của:

- secret inventory/lifetime;
- device linking/revocation;
- recovery codes/passphrase/PRF UX;
- xác định history nào recover được.

`#6` tương tác như sau:

1. Backup format phải dùng envelope/versioned suite registry riêng, không nhét thêm key types vào blob v2 ad hoc.
2. Private seed/secret của X25519/ML-KEM/prekey/ratchet không được backup trong một blob mở rộng nếu điều đó tái tạo “master key mở toàn bộ tương lai”. `#5` quyết định policy; `#6` yêu cầu mỗi secret type có domain separation và version.
3. Backup v1/v2 vẫn cần dual-read để restore user hiện tại, nhưng restore không được silently downgrade key bundle/capability đã pin.
4. Revocation device/key phải advance monotonic state; restore từ backup cũ không được rollback `bundle_seq` hoặc suite floor.
5. Nếu native WebCrypto hỗ trợ non-extractable PQ keys, backup/export constraint phải được `#5` xem xét: không vì backup mà làm private key luôn extractable nếu threat model không cần.

### 11.4 Hệ quả cho call signaling (`#7`, không bắt buộc issue này)

Call signaling hiện dùng cùng ECDH/HKDF path. Khi messaging chuyển suite, signaling không được tiếp tục giả định P-256. Envelope/ encrypted signaling của `#7` nên tái sử dụng registry/provider và transcript suite. Mixed-version policy của call cần RFC riêng vì SDP/ICE plaintext là confidentiality issue ngoài scope `#6`.

---

## 12. Implementation phases / small PR plan

Không gộp toàn bộ thành một PR. Mỗi PR phải có `npx tsc --noEmit`, lint, build và test/smoke liên quan sạch.

### PR 0 — RFC decision record

- Approve/chỉnh RFC này.
- Chốt suite IDs ban đầu, envelope layout, policy mixed audience, và provider evaluation criteria.
- Không đổi runtime code.

### PR 1 — Crypto inventory + registry types only

- Thêm registry immutable/types/provider interfaces.
- Registry chứa `PC-C1` mô tả đúng behavior hiện tại; chưa thêm write path mới.
- Snapshot test registry: không rename/reorder/mutate IDs.

### PR 2 — Legacy vector capture + dual-read parser skeleton

- Tạo fixed test vectors cho v1/v2 message, keywrap roundtrip, backup blob v1/v2.
- Parser dispatch nhận diện v1/v2/`PCENV03` nhưng v3 trả `unsupported` nếu chưa implement.
- Không đổi send path.

### PR 3 — Provider abstraction no-op refactor

- Di chuyển P-256/HKDF/AES-GCM hiện tại sau provider interfaces.
- Byte-for-byte compatibility test: cùng input deterministic vectors cho cùng output.
- Không schema migration, không behavior change.

### PR 4 — Envelope v3 encode/decode helpers + test vectors

- Implement strict header parser/builder, nonce compare, context AAD.
- Unit tests malformed/truncated/tampered/wrong-context/unknown-suite.
- Chưa enable writes production.

### PR 5 — Schema additive cho key bundle/capability + optional suite metadata

- Migration additive, backward compatible.
- Profile bundle v1 giữ P-256 key nguyên; absent bundle = C1-only.
- Nếu thêm `crypto_suite` columns thì trigger phải validate consistency với envelope magic/numeric ID. Nếu không thêm columns, server validation giới hạn shape/size và client vẫn authoritative.
- Không backfill plaintext; không yêu cầu re-encrypt.

### PR 6 — `PCAUD02` + guarded write integration

- Canonicalize audience bundle hashes/capabilities/crypto epoch.
- Update RPC/trigger transaction để write v3 atomic với expected audience.
- Negative tests race/key change/suite floor rollback.

### PR 7 — `PC-C2P` write rollout behind internal flag

- Write v3 bằng P-256 structured transcript cho test conversations.
- Reader production dual-read v1/v2/v3.
- Metrics không chứa plaintext/key material: chỉ suite, error class, sizes.

### PR 8 — Capability-aware suite floor

- Implement monotonic local state, audience capability intersection, block add legacy member vào upgraded epoch.
- UX copy tiếng Việt rõ ràng cho “thiết bị cần cập nhật” và “mã hoá thế hệ mới”.
- Mixed-version integration tests.

### PR 9 — X25519 bundle + optional `PC-C2X`

- Add/import/export wrapped X25519 public/secret theo `#5` constraints.
- Test browser support matrix; absent support advertise no C2X.
- Không bắt buộc nếu quyết định nhảy trực tiếp H1, nhưng không bỏ capability monotonic logic.

### PR 10 — Hybrid prototype `PC-H1` sau dependency gate

- Chọn provider theo matrix §9.2.
- Official/implementation test vectors; cross-browser QA.
- Chỉ internal/test conversations; default off.

### PR 11 — Hybrid beta/default rollout

- Feature rollout theo client version và audience capability.
- `PC-C1` → read-only khi đủ coverage.
- Migration rehearsal trên dataset test: counts by magic/suite, decrypt success, no plaintext in logs/server, performance/size regression trong ngân sách.

### PR 12 — Cleanup/documentation

- Update `docs/crypto.md`, threat model, UI copy, runbook.
- Deprecation schedule và retention decision cho ciphertext/backup cũ.
- Remove dead fallback only sau data-retention approval.

---

## 13. Test vectors và acceptance criteria

### 13.1 Test vectors bắt buộc

1. **Legacy frozen vectors**
   - v1 raw AES-GCM message roundtrip/tamper.
   - v2 `PCMSG02\0` roundtrip + wrong conv/msg/sender/version/type reject.
   - backup blob v1 raw pkcs8 và v2 JSON `{v, priv, pub}` parse/mismatch.
   - P-256 ECDH/HKDF wrap/unwrap roundtrip cố định.

2. **Registry invariants**
   - numeric IDs unique, string IDs unique, `0x0000` invalid.
   - lifecycle transition không làm `forbidden` suite quay lại read/write.
   - serialized registry snapshot không đổi ngoài append mới có chủ đích.

3. **Envelope v3 golden vectors**
   - fixed key/nonce/header/context → exact bytes.
   - wrong nonce column vs envelope nonce reject.
   - header bit flip, suite numeric mismatch, unknown field, duplicate key, non-canonical key order, oversized header, truncated tag reject.
   - payload malformed sau decrypt vẫn reject/LockedBubble.

4. **KDF/transcript vectors**
   - same public keys nhưng khác suite → KEK khác.
   - same suite nhưng khác conv/owner/audience/version/artifact/bundle hash → KEK khác.
   - artifact reorder/wrong recipient key → decapsulation/unwrap fail.

5. **Hybrid vectors**
   - ML-KEM official KAT/implementation vectors đúng version spec.
   - X-Wing/hybrid combined shared secret exact vectors từ chuẩn/provider.
   - cross-provider interoperability nếu có native + fallback.

6. **Downgrade/rollback tests**
   - remove H1 capability after observed → send blocked/security event.
   - lower `bundle_seq` → reject.
   - upgraded epoch nhận new C1 message → reject/flag, nhưng old C1 history vẫn read.
   - server cố ép `PC-C1` bằng config → client local floor không đổi.

7. **Dual-read/migration tests**
   - mixed timeline v1 → v2 → C2P → H1 decrypt đúng từng row.
   - cache key không confusion giữa cùng `(conv,owner,key_version)` khác suite.
   - parent child oversight decrypt đúng scope sau suite migration.
   - legacy member join upgraded epoch bị block, không downgrade.

8. **Migration rehearsal**
   - synthetic dataset có mọi envelope versions, missing keys, rotated keys, parent audience.
   - report counts/decrypt failures theo error class, không nội dung plaintext.
   - storage/realtime payload size và latency budget trước/sau artifact H1.

### 13.2 Acceptance criteria của issue `#6`

- [ ] Có thể thêm suite mới bằng registry entry + provider + vectors mà không rewrite orchestration messaging.
- [ ] Client cũ vẫn đọc legacy ciphertext; client mới dual-read v1/v2/v3.
- [ ] Unknown/unsupported/forbidden suite fail-closed, không fallback v1.
- [ ] Mọi v3 ciphertext/keywrap bind suite/header/nonce/context bằng AEAD AAD.
- [ ] Downgrade attempt trong capability/bundle/epoch bị phát hiện hoặc block trước khi gửi/backfill.
- [ ] Không plaintext/private key xuất hiện trong migration tooling, logs, telemetry, server payload hay push.
- [ ] Hybrid PQ có decision record rõ provider, browser support, bundle cost và security claim giới hạn.
- [ ] `PC-C1` có lifecycle/date rollout rõ ràng; không silently disable đọc history.
- [ ] Contracts với `#3/#4/#5` được link/approve trước khi wire format ratchet/backup final.
- [ ] `npm run build`, `npx tsc --noEmit`, lint và crypto QA tests pass ở mỗi implementation PR.

---

## 14. Open questions cần quyết trước implementation tương ứng

1. **Wire canonicalization:** strict sorted JSON trong header là đủ cho TS-only client hiện tại, hay cần RFC8785/JCS chính thức cho tương lai đa nền tảng? Receiver dùng raw bytes trong AAD nên đây chủ yếu là interoperability/audit question.
2. **Schema metadata:** có thêm cột `crypto_suite`/`crypto_epoch` vào `messages`/`conversation_member_keys` để server validate/index, hay giữ ciphertext hoàn toàn opaque và chỉ client enforce? Nếu thêm, cần trigger consistency.
3. **Audience floor storage:** crypto epoch/floor là plaintext metadata cần thiết cho server guard, hay chỉ nên nằm trong signed client transcript? Trade-off metadata minimization (`#9`) chưa được cân.
4. **X-Wing final spec/provider:** tại thời điểm implement, tên WebCrypto, byte format seed/public key, KAT và hybrid combiner nào là final? Nếu khác draft hiện tại thì cấp suite ID mới.
5. **Fallback PQ dependency:** chấp nhận pure-TS implementation hay yêu cầu native WebCrypto cho production? Nếu fallback, ai audit side-channel/supply-chain và ngân sách bundle là bao nhiêu?
6. **X25519 key lifecycle:** X25519 là long-term account key, device key, hay ephemeral prekey do `#3` quản lý? Không nên tạo thêm long-term secret nếu ratchet design sắp thay đổi.
7. **Signature authentication:** key bundle/capability sẽ dùng Ed25519/ECDSA hiện tại hay chờ PQ/hybrid signature? PQ signatures quan trọng cho authentication lâu dài nhưng không cấp thiết như harvest-now key establishment; `#4` phải quyết.
8. **Mixed-audit UX:** nếu một parent dùng browser không hỗ trợ hybrid, child không thể nâng conversation floor vì parent là audience. Product chấp nhận block hay cho parent chế độ “không đọc epoch mới” nhưng vẫn oversight metadata? Đây là policy an toàn/trải nghiệm lớn.
9. **Retention:** ciphertext cũ được giữ bao lâu trước khi deletion là cách duy nhất giảm exposure legacy? Khi nào cho phép xoá wrapped rows cũ?
10. **CNSA/compliance profile:** có cần ML-KEM-1024 + AES-256 + SHA-384/512 cho một deployment đặc biệt không? Nếu có phải là suite riêng, không mutate `PC-H1`.
11. **Multi-device:** nếu `#5` chọn device keys, account-level bundle trong RFC này trở thành root bundle hay chỉ transitional? Cần tránh migrate hai lần wire format.
12. **Ratchet envelope fields:** `#3` chọn kind/header nào để không lộ quá nhiều metadata nhưng vẫn xử lý reorder/loss? Cần joint review trước khi `write-required`.

---

## 15. Quyết định tạm thời đề xuất để approve RFC

Nếu không có objection trong review, các default sau được dùng cho implementation PR đầu:

1. Chấp nhận suite IDs `PC-C1`, `PC-C2P`, `PC-C2X`, `PC-H1` như bảng §6.2.
2. Envelope v3 dùng exact byte layout §7.1 và strict sorted JSON header; receiver authenticate raw header bytes.
3. Migration đầu tiên dùng `PC-C2P`, không đồng thời thêm PQ dependency.
4. Không thêm pure-TS/WASM PQ dependency cho tới khi provider matrix §9.2 được approve riêng.
5. Không dual-write ciphertext; dual-read là migration chính thức.
6. Conversation/epoch floor monotonic; mixed legacy member bị block khỏi epoch mới thay vì downgrade.
7. `#3/#4/#5` phải approve interface ảnh hưởng trước khi H1/ratchet backup trở thành `write-required`.
