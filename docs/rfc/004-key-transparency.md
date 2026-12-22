# RFC 004 — Identity key verification & key transparency hardening

**Issue:** GitHub #4
**Status:** Draft — design gate trước khi implement
**Ngày:** 2026-12-22
**Liên quan:** `docs/crypto.md`, `docs/db-schema.md`, migration `0054_message_audience_guard.sql`, issue #3 (prekeys/forward secrecy), #5 (backup/recovery), #6 (crypto agility)

> Đây là RFC kỹ thuật, chưa phải quyết định implement cuối cùng. Mọi thuật ngữ “MUST/SHOULD/MAY” ở đây là yêu cầu nếu RFC được chấp nhận.

---

## 1. Tóm tắt đề xuất

PrivateChat hiện dùng identity ECDH P-256 tĩnh, publish vào `profiles.identity_public_key`, và client ghim TOFU trong Dexie. Cơ chế này phát hiện một số đổi key nhưng **không phải key transparency**: server vẫn có thể thay key trong một số ngữ cảnh, replay key cũ, hoặc chia các user thành các “view” khác nhau mà không để lại bằng chứng khó chối cãi.

RFC đề xuất:

1. Tách rõ **agreement key** (ECDH hiện có, dùng wrap sender key) và **identity signing key** mới (ECDSA P-256, không reuse key ECDH để ký).
2. Mọi thay đổi identity key phải đi kèm **signed key-change statement** có epoch tăng đơn điệu, nonce server one-shot, chữ ký của key mới, và — nếu còn key cũ — chữ ký chuyển tiếp của key cũ.
3. Server lưu key directory trong một **append-only transparency log** theo mô hình Merkle tree RFC 6962, có checkpoint ký bởi server như bằng chứng audit (không phải root of trust tuyệt đối).
4. Client verify inclusion proof + consistency proof và pin `(user_id, epoch, identity bundle hash)` thay vì chỉ fingerprint public key.
5. UX xác minh thân thiện cho gia đình: QR scan khi ngồi cạnh nhau + safety number 60 số chia nhóm, cảnh báo rõ theo ngôn ngữ đời thường.
6. Thêm device attestation/inventory ở mức audit UX; không gán quá nhiều ý nghĩa cryptographic cho device attestation khi các device hiện vẫn dùng chung một identity private key.
7. Không thiết kế prekey/ratchet trong RFC này. Chỉ đặt extension points để issue #3 có thể ký prekey bundle bằng identity signing key hoặc chọn mô hình khác mà không phải migrate lại transparency log.

---

## 2. Hiện trạng và giới hạn TOFU/fingerprint

### 2.1 Hiện trạng

- Identity pair hiện là ECDH P-256 (`lib/crypto/identity.ts`). Public JWK nằm plaintext trong `profiles.identity_public_key`; private key chỉ trong memory và wrapped backup.
- Backup blob v2 chứa cả private key và public key. Unlock verify cặp priv/pub, sau đó so public key trong blob với `profiles.identity_public_key`; mismatch thì client hiện **re-publish key từ blob** và cảnh báo (`docs/crypto.md`).
- Sender key wrap bằng `ECDH(owner_priv, audience_pub)` → HKDF → AES-GCM (`lib/crypto/audience.ts`).
- TOFU pin local ở Dexie `peer_key_pins` (`lib/crypto/peer-pin.ts`): first-seen `unverified` được gửi; key đổi chuyển `changed` và chặn send/backfill; verify chỉ khi fingerprint user nhìn thấy khớp pin hiện tại.
- UI `/chat/[id]/info` hiển thị “Mã bảo mật” gồm fingerprint của mình và từng peer. Đây là fingerprint đơn lẻ của public key, không phải pairwise safety number hoàn chỉnh.
- `publishIdentityKey` hiện update trực tiếp `profiles.identity_public_key` rồi read-back fingerprint (`lib/crypto/identity-publisher.ts`). Quyền update column này đang nằm trong column grant của chính user (0033), RLS `profiles_update` self-only (0053).
- `0054_message_audience_guard.sql` đã bind message writes vào expected-audience fingerprint, gồm canonical identity key trong audience. Điều này đóng TOCTOU giữa preflight và write, nhưng vẫn tin key directory hiện tại tại thời điểm ghi.

### 2.2 Giới hạn

1. **Server key swap:** attacker có quyền DB/service key hoặc server bị compromise có thể thay `profiles.identity_public_key`. Client TOFU sẽ thấy `changed`, nhưng attacker có thể nhắm vào user mới/first-seen, thiết bị mới chưa có pin, hoặc xoá local state.
2. **Selective disclosure / split view:** server có thể trả key A cho user X, key B cho user Y, key thật cho chủ tài khoản. Không có log public/auditable để phát hiện inconsistency.
3. **Stale-key replay:** key cũ từng hợp lệ có thể được server trả lại. Pin local có thể phát hiện nếu còn state, nhưng không có epoch server-agnostic nào chứng minh key nào mới hơn.
4. **Rollback qua thiết bị stale:** hiện `docs/crypto.md` đã ghi nhận rủi ro: device cũ giữ blob local sau key-reset có thể unlock và re-publish identity cũ. Không có server-side monotonic gate.
5. **State trust chỉ local:** `peer_key_pins` không phải portable evidence. Xoá IndexedDB/đổi browser = mất lịch sử pin và quay lại TOFU.
6. **Fingerprint chưa đủ:** fingerprint hiện chỉ là SHA-256 của canonical public JWK một bên. Hai user không có một số chung đối xứng; không bind user IDs, epoch, hay identity bundle.
7. **ECDH không ký được:** key hiện tại được tạo với usages `deriveBits`. Không thể dùng nó để ký key-change statement; reuse cùng một EC key cho ECDH và ECDSA cũng là cross-protocol footgun và không được chấp nhận.

---

## 3. Threat model

### 3.1 Trong scope

1. **Server chủ động độc hại hoặc bị compromise** ở mức application/database:
   - thay public key trong directory;
   - trả key khác nhau cho các client (equivocation/split view);
   - replay key cũ;
   - ẩn/chậm transparency proof;
   - xoá hoặc chỉnh dữ liệu trong quyền service role.
2. **Stolen session** (không kèm private key): attacker có session hợp lệ nhưng không unwrap được backup/private key. Mục tiêu: không thể publish key mới hợp lệ chỉ bằng session.
3. **Device loss / reset hợp lệ:** user mất toàn bộ thiết bị và phải tạo identity mới qua recovery flow. Peers phải nhìn thấy đây là thay đổi cần xác minh lại, không âm thầm tin.
4. **Thiết bị cũ/stale backup:** device cũ online lại sau reset không được rollback key directory về epoch thấp hơn.
5. **Multi-device hiện tại:** nhiều device cùng giữ một identity private key từ backup. Một device bị compromise có thể đại diện cả tài khoản trong model hiện tại; RFC ghi nhận nhưng không giải quyết bằng per-device crypto (để issue #3 quyết định).
6. **Device replacement/enrollment:** user thêm device mới hợp lệ cần xuất hiện trong audit/inventory và không bị nhầm với identity-key rotation.

### 3.2 Ngoài scope / residual risk

- Attacker có đủ password + session + quyền đọc backup/passphrase hoặc điều khiển được client đã unlock.
- Modified malicious client của chính child/user (đã là honest-client assumption trong oversight model).
- XSS/malware trên device: dù private key non-extractable, attacker trong context app có thể lạm dụng CryptoKey operations.
- Chống đúng tuyệt đối trước một server malicious **vĩnh viễn không bị phát hiện**. Transparency cho phép phát hiện/audit khi client so sánh checkpoint hoặc verify ngoài băng; nó không biến server thành trusted third party.
- Forward secrecy/post-compromise security. Đây là issue #3.

### 3.3 Security goals

- **G1:** sau khi một signing key đã được tin cậy, server không thể tự tạo một **continuity-preserving rotation** có chữ ký hợp lệ nếu không có signing private key. Genesis/migration/recovery vẫn là các điểm trust-on-first-use/recovery và phải được xác minh ngoài băng.
- **G2:** rollback về epoch thấp hơn một pin/checkpoint mà client đã tin bị client reject hoặc ít nhất bị đánh dấu không an toàn. Không claim chặn được first-contact stale replay khi chưa có trust anchor.
- **G3:** key directory có lịch sử append-only và proof khách hàng verify được.
- **G4:** equivocation có khả năng bị phát hiện qua checkpoint consistency/gossip/đối chiếu ngoài băng.
- **G5:** UX không khuyến khích user bấm “xác minh” mù; key changed/recovery phải chặn hành động nhạy cảm cho đến khi user chủ động xác minh.

---

## 4. Khái niệm crypto mới

### 4.1 Identity bundle

Từ identity transparency v1, public identity của user là một **publishable key bundle**:

```json
{
  "v": 1,
  "agreement": { "kty": "EC", "crv": "P-256", "x": "...", "y": "..." },
  "signing": { "kty": "EC", "crv": "P-256", "x": "...", "y": "..." },
  "extensions": null
}
```

- `agreement`: ECDH P-256, tiếp tục dùng wrap sender key cho tương thích.
- `signing`: ECDSA P-256/SHA-256, usages `sign/verify`, chỉ để ký statements/attestations. Đây là **account identity signing key**; nếu RFC backup/recovery (#5) dùng thuật ngữ AIK thì đây nên là cùng một key, không tạo thêm root-of-account-control thứ hai. Trong mô hình multi-device tương lai, key này có thể ký device certificate thay vì trực tiếp chứng thực từng session message.
- `extensions`: commit tới key-material/capability chậm-thay-đổi trong tương lai (ví dụ prekey commitment, suite capabilities, per-device key metadata) mà **không** hard-code protocol của issue #3/#6. Giá trị ban đầu là `none`; nếu có, bundle chỉ lưu `extensions_hash` trong canonical form và payload extension được lưu/serve riêng dưới dạng canonical bytes.
- `identity_bundle_hash` = SHA-256 của canonical serialization `PCIDB01` (xem §4.2), lowercase hex. Vì hash cover cả `extensions_hash`, thay đổi critical extension là một key-bundle change; high-churn prekey refill không mặc định nằm trong field này trừ khi issue #3 chọn như vậy.
- `key_epoch` (còn gọi `bundle_seq` trong các draft crypto-agility) là integer bắt đầu từ 1, tăng đúng 1 cho mỗi rotation/publish mới của user.
- Client pin chuyển từ fingerprint public key đơn lẻ sang `(epoch, identity_bundle_hash)`. UI vẫn có thể hiển thị fingerprint agreement key cho debug/legacy.

**Không reuse ECDH key cho ECDSA.** Key hiện tại vẫn giữ usages ECDH. Signing key mới được generate riêng. Cặp primitive `ECDH-P256 + ECDSA-P256/SHA256` là suite transitional `pc-id-v1`, không phải cam kết thuật toán vĩnh viễn; migration thuật toán phải dùng `bundle_format`/statement version mới theo crypto-agility RFC thay vì morph ngầm format này.

### 4.2 Canonical serialization

Mọi hash/chữ ký phải dùng canonical bytes cố định, không dùng `JSON.stringify` trực tiếp trên object không ổn định. Format text UTF-8, lowercase UUID/hex, newline `\n`, không localized field order.

Ví dụ canonical identity bundle:

```text
PCIDB01
agreement=P-256.<x>.<y>
signing=P-256.<x>.<y>
extensions=none|<64 lowercase hex sha256 của canonical extension payload>
```

Trong đó `<x>/<y>` là base64url không padding, đúng 43 ký tự, decode 32 bytes — cùng coordinate canonicalization đang dùng ở migration 0054. Schema TS/SQL phải dùng chung golden test vectors.

`extensions` chỉ là commitment. Extension payload phải tự versioned và khai báo criticality: consumer không hiểu một critical extension phải từ chối dùng bundle cho protocol đó, nhưng vẫn có thể hiển thị identity change/audit cơ bản. RFC này không định nghĩa schema prekey/capability cụ thể.

### 4.3 Transitional backup blob v3 (phối hợp với RFC #5)

Backup plaintext v3 là JSON canonical ở mức logical (bytes JSON bình thường vẫn được; canonicalization chỉ bắt buộc khi hash/sign):

```json
{
  "v": 3,
  "agreement_priv": "<pkcs8 base64url>",
  "signing_priv": "<pkcs8 base64url>",
  "bundle": { "v": 1, "agreement": {}, "signing": {}, "extensions": null },
  "epoch": 1
}
```

Rules:

- Import xong phải derive/verify cả hai cặp private/public. Mismatch → fail-closed.
- `epoch` trong backup chỉ là hint local; server/log mới là nguồn cho monotonic publish. Device stale có blob epoch thấp không được publish xuống epoch hiện tại.
- Blob v2 vẫn unwrap được. Client migration sẽ generate signing key, tạo bundle v1, ký statement migration/genesis, wrap lại v3 sau publish thành công.
- Không hard-code “mọi tương lai đều chỉ có hai key”. Logical blob phải cho phép `extensions` object, nhưng unknown critical fields trong version hiện tại phải reject thay vì âm thầm bỏ qua nếu không thể round-trip an toàn.
- Đây là transitional backup format cho hệ thống static sender-key hiện tại. Nếu RFC #5 chốt một backup v3 khác cho AIK/per-device ratchet, phần signing private key trong RFC này phải map vào AIK đó thay vì tạo credential thứ hai; transparency/statement format không phụ thuộc container backup cụ thể.

---

## 5. Signed key-change statements

### 5.1 Statement canonical format

```text
PCKC01
user=<uuid lowercase>
epoch=<integer>
bundle_hash=<64 lowercase hex>
agreement=P-256.<x>.<y>
signing=P-256.<x>.<y>
extensions=none|<64 lowercase hex>
change_type=genesis|migration|rotation|recovery
previous_statement_hash=<64 lowercase hex>|none
reset_request=<uuid lowercase>|none
reason=initial|user_initiated|device_loss|security_reset|migration
nonce=<server nonce base64url>
client_time=<unix milliseconds>
```

- `extensions` phải khớp commitment trong canonical bundle. Nhờ đó statement ký cả slow-changing capability/prekey metadata mà issue #3/#6 sau này đưa vào extension, không chỉ hai public key gốc.
- `previous_statement_hash` là SHA-256 canonical statement của epoch trước. `genesis`/`migration` epoch 1 dùng `none`.
- `reset_request` bắt buộc khác `none` khi `change_type=recovery`; các loại khác phải là `none`.
- `reason` là coarse enum; không free text để tránh metadata nhạy cảm.
- `client_time` chỉ là thông tin hiển thị/forensics, không dùng làm trusted timestamp. Server ghi `published_at`.
- `nonce` one-shot do server cấp sau step-up, TTL ngắn (khuyến nghị 5 phút), bind `user_id`, epoch dự kiến, và challenge type.

`statement_hash` = SHA-256(canonical bytes), hex lowercase.

### 5.2 Chữ ký bắt buộc

- `new_signing_signature`: ECDSA P-256/SHA-256 trên canonical bytes bằng signing key trong bundle. Encoding wire/database là IEEE-P1363 raw `r||s` đúng 64 bytes (format native WebCrypto); JSON API encode base64url không padding, DB lưu bytea.
- `old_signing_signature`:
  - bắt buộc cho `rotation` khi user còn key cũ;
  - verify bằng signing key đang ở current state server;
  - không có cho `genesis`, `migration`, `recovery`.
- `migration` là publish đầu tiên của tài khoản legacy: self-signed bằng signing key mới, được đánh dấu rõ là không chứng minh continuity trước thời điểm transparency. Vì chữ ký genesis/migration là self-signed, một server hoàn toàn độc hại vẫn có thể generate một keypair của chính nó và tạo statement “hợp lệ về mặt chữ ký”; điều này là unavoidable khi chưa có trust anchor. Transparency chỉ làm sự thay thế đó visible/auditable — user verification vẫn quyết định trust.
- `recovery` là self-signed bằng key mới + server-side validation `key_reset_requests` đã completed/đủ điều kiện. Nó **không** chứng minh continuity cryptographic; server malicious cũng có thể cố fabricate recovery path trong phạm vi quyền server của nó. Peers MUST yêu cầu verify lại.

### 5.3 Publish flow

1. Client gọi `POST /api/keys/identity/prepare` với step-up phù hợp:
   - backup ticket WebAuthn assertion hợp lệ; hoặc
   - password re-auth theo pattern hiện có cho backup.
   Genesis lần đầu có thể chưa có backup/credential, nên phải dùng password re-auth hoặc một bootstrap token one-shot phát trong chính registration flow; không chấp nhận bare long-lived session. Recovery publish vẫn cần reset reference hợp lệ, nhưng recovery không thể chứng minh continuity như đã nêu.
   Server trả `{nonce, current_epoch, expected_next_epoch, current_statement_hash, expires_at}`.
2. Client build canonical statement cho `expected_next_epoch`, ký bằng new signing key và old key nếu rotation.
3. Client gọi `POST /api/keys/identity/publish` với canonical statement, bundle, signatures.
4. API route verify:
   - session user khớp `user`;
   - nonce hợp lệ/chưa dùng;
   - statement format canonical chính xác;
   - ECDSA signatures hợp lệ;
   - recovery reference hợp lệ;
   - key size/canonical coordinate hợp lệ.
5. Route gọi DB transaction RPC `publish_identity_key_tx`:
   - lock current user key row;
   - re-check epoch và previous hash;
   - insert `identity_key_bundles`;
   - update `identity_key_current`;
   - append transparency leaf;
   - mirror legacy `profiles.identity_public_key = agreement` cho backward compatibility;
   - consume nonce trong cùng transaction.
6. Sau khi append transaction commit, API tạo/checkpoint signing post-commit (xem §6.3). Response là `{epoch,bundle_hash,statement_hash,leaf_index,checkpoint}` hoặc `checkpoint_status=pending` nếu signer/job chưa kịp ký.
7. Client read-back qua key-directory API và verify proof trước khi báo thành công. Nếu checkpoint pending, client retry bounded; không xoá/rollback leaf đã commit.

**Fail-closed:** lỗi sau khi server nhận nhưng không rõ commit phải read-back/verify. Không được coi success chỉ vì mutation trả 2xx.

### 5.4 Device attestation

Device attestation không phải proof độc lập mạnh vì hiện các device dùng chung identity private key. Nó vẫn hữu ích cho inventory/audit và là extension point cho issue #3.

Canonical statement:

```text
PCDEV01
user=<uuid>
device=<uuid>
action=add|revoke
identity_epoch=<integer>
identity_bundle_hash=<64 hex>
credential_id_sha256=<64 hex>|none
device_key=none
client_time=<unix ms>
nonce=<server nonce>
```

- Ký bằng identity signing key.
- `device_key=none` trong v1. Issue #3 có thể dùng field này cho per-device signing/agreement key mà không phải đổi log format.
- Không đưa device label vào signed statement/log nếu label có thể chứa tên riêng. Label lưu optional trong bảng thiết bị, có thể chỉnh sửa/xoá.
- `add` sau unlock/enroll. v1 chỉ hỗ trợ `add/revoke`; không ghi `seen` vào transparency log để tránh activity tracking. `last_seen_at`, nếu product giữ lại, cũng không nằm trong transparency log.
- Revoke yêu cầu step-up và push security notification tới các subscription còn lại.

---

## 6. Key transparency design

### 6.1 Lựa chọn kiến trúc

Dùng append-only Merkle tree theo thuật toán Merkle Tree Hash của RFC 6962:

- leaf input = canonical transparency leaf bytes;
- `leaf_hash = SHA256(0x00 || leaf_input)`;
- internal node = `SHA256(0x01 || left_hash || right_hash)`;
- root cho `n` leaves là MTH của toàn bộ leaves, split tại largest power of two `< n` như RFC 6962;
- inclusion proof và consistency proof dùng format/algorithm tương đương RFC 6962 §2.1.

Lý do chọn thay vì hash chain đơn giản:

- inclusion proof kích thước `O(log n)` thay vì phải trả đoạn chain dài;
- consistency proof giữa hai checkpoints là primitive chuẩn;
- Postgres chỉ cần lưu leaves/checkpoints; proof generation có thể là TypeScript serverless hoặc SQL/PLpgSQL helper, không cần extension ngoài `pgcrypto` cho digest cơ bản.

### 6.2 Transparency leaf

```text
PCKT01
leaf_index=<integer>
event_type=identity_key|device_attestation|legacy_observed
user=<uuid>
key_epoch=<integer>|none
statement_hash=<64 hex>
bundle_hash=<64 hex>|none
device=<uuid>|none
device_action=add|revoke|none
change_type=genesis|migration|rotation|recovery|none
published_at=<server unix milliseconds>
```

`statement_hash` là hash của signed statement đầy đủ. Leaf không cần nhúng public keys vì key directory row đã có; client audit có thể fetch statement/bundle riêng.

Leaf canonicalization phải là deterministic text như trên. Nếu cần extension sau này, thêm `ext_sha256=<hash canonical extension>` thay vì nhét JSON không ổn định.

### 6.3 Checkpoint

```text
PCLOGCHK01
tree_size=<integer>
root_hash=<64 hex>
timestamp=<server unix milliseconds>
log_id=privatechat-prod-v1
```

- Server ký checkpoint bằng checkpoint signing key ECDSA P-256. Vì signing key nằm ở KMS/env của API chứ không nằm trong Postgres transaction, checkpoint là bước **post-commit**: append transaction commit leaf+head trước, API/worker sau đó đọc head và ký checkpoint. Nếu crash giữa hai bước, leaf vẫn append-only và checkpoint job sau sẽ cover nó ở một tree size mới hơn hoặc bằng; không rewrite head.
- Public key/log id phải versioned trong client config hoặc endpoint công khai. Rotation key checkpoint cần migration riêng.
- Chữ ký server **không phải bằng chứng chống server malicious**; nó là evidence để khó chối cãi với third-party/audit và giúp phát hiện fork khi hai client đối chiếu checkpoint. Root of trust của user vẫn là signed user statement + verification ngoài băng.

### 6.4 Client verification duties

Client MUST:

1. Verify statement signatures.
2. Verify epoch/prev statement continuity cho user. Client chưa có trusted local state phải fetch history từ epoch 1 và reject nếu thiếu epoch, epoch skip, previous hash đứt chuỗi, hoặc rotation không có old-key signature hợp lệ. Client đã pin một epoch đáng tin MAY bắt đầu từ checkpoint trust đó thay vì replay toàn bộ history.
3. Verify leaf hash từ canonical leaf.
4. Verify inclusion proof của leaf trong checkpoint root.
5. Nếu có checkpoint cũ local: verify consistency proof từ `old_tree_size` sang `new_tree_size`.
6. Lưu checkpoint mới nhất local, không overwrite bằng checkpoint nhỏ hơn.
7. Nếu proof absent/invalid trong enforce mode: không coi key là trusted; first-use/recovery/changed key phải bị chặn hoặc hiển thị trạng thái “Không kiểm chứng được”.

Client SHOULD:

- Gossip/đối chiếu checkpoint hash giữa các thiết bị cùng user và trong safety verification UI. Ở quy mô gia đình, đối chiếu QR/safety number là witness đơn giản nhất.
- Cache leaf/proof đã verify để audit offline.

### 6.5 Equivocation và giới hạn

Một server malicious có thể tạo hai root hợp lệ cho hai nhóm user. Consistency proof chỉ chứng minh một log mở rộng từ log cũ trong cùng view của một client. Để phát hiện fork cần ít nhất một trong:

- hai client/devices đối chiếu checkpoint/root hash ngoài băng;
- external witness công khai;
- auditor độc lập;
- gossip checkpoint qua một kênh mà server không kiểm soát hoàn toàn.

Trong family MVP, UX xác minh trực tiếp vẫn là biện pháp mạnh nhất. Transparency làm tăng khả năng phát hiện và để lại evidence, không thay thế safety number.

**Stale-key limitation:** một peer chưa từng pin key và chưa verify ngoài băng không thể tự phân biệt “epoch mới nhất thật” với “server đang giấu epoch mới hơn và replay một signed key cũ từng hợp lệ”. Epoch chỉ chặn rollback khi client đã có pin/checkpoint tin cậy mới hơn. Mitigation v1 là: thiết bị của chính user định kỳ audit key history của mình tới checkpoint mới nhất, peer đối chiếu checkpoint/safety number, và — nếu product chấp nhận — external witness. Đây là residual risk phải hiển thị trong threat model, không được marketing như đã chống tuyệt đối.

---

## 7. Safety number / verification UX cho người dùng gia đình

### 7.1 Pairwise safety number

Với hai user A/B, canonical input:

```text
PCSN01
user1=<uuid lowercase nhỏ hơn theo lexicographic ASCII/byte order>
key1=<identity_bundle_hash user1>
epoch1=<integer>
user2=<uuid còn lại>
key2=<identity_bundle_hash user2>
epoch2=<integer>
```

`safety_digest = SHA256(canonical)`. Encoding chính xác: lấy 25 bytes đầu của digest theo big-endian, clear bit cao nhất của byte đầu để được integer 199-bit `n` (`0 <= n < 2^199`), render `n` thành decimal pad-left đủ 60 chữ số, rồi nhóm thành 12 nhóm × 5 số. Encoding này dùng tối đa capacity của 60 digits (`10^60 - 1 > 2^199 - 1`) và phải có golden vectors. Hai máy cùng input phải ra cùng số dù vai trò scan ngược nhau.

Nếu một bên chưa migrate v3, fallback UI dùng fingerprint hiện có nhưng ghi rõ “chế độ cũ — chưa có transparency”. Không trộn hai format trong cùng một mã mà không báo rõ.

### 7.2 UX đề xuất

1. **Primary path — quét QR khi ngồi cạnh nhau.**
   - QR của mỗi user chứa signed-independent payload ngắn: `pcverify:v=1&u=<uuid>&e=<epoch>&h=<bundle_hash>`.
   - Khi scan, client so UUID/epoch/hash trong QR với key directory vừa fetch + proof. Nếu khớp, chỉ máy scan mark peer được scan là verified cho đúng `(epoch,bundle_hash)` đó. Để hai chiều cùng verified, hai bên lần lượt scan QR của nhau; một chiều scan không tự động xác minh danh tính người cầm máy scan.
   - Không đưa private key, display name free-text, hay metadata gia đình vào QR.
2. **Fallback — đọc safety number.**
   - Hiển thị 12 nhóm 5 số, copy dễ hiểu: “Hai mã này phải giống nhau trên cả hai máy”.
   - Cho phép đối chiếu qua điện thoại/video tin cậy. Không khuyến khích gửi screenshot qua chính kênh chat đang nghi bị MITM: screenshot không lộ private key, nhưng attacker đã MITM được kênh đó có thể chỉnh nội dung nhận được, nên không được coi là xác minh mạnh.
3. **Copy cho gia đình/trẻ em.**
   - Tránh thuật ngữ “TOFU/epoch/hash”.
   - Ví dụ:
     - bình thường: “Đã ghim khoá lần đầu. Để chắc chắn hơn, hãy xác minh khi gặp nhau.”
     - đổi key: “Khoá của Minh vừa thay đổi. Tin nhắn mới và chia sẻ lịch sử đang tạm dừng. Nếu Minh vừa đổi/mất máy, hãy xác minh lại.”
     - recovery: “Tài khoản này được khôi phục sau khi mất khoá. Cần xác minh trực tiếp trước khi tiếp tục.”
4. **Hành động bị chặn.**
   - `changed`/`recovery-unverified` chặn send mới tới peer đó? Khuyến nghị giữ hành vi hiện tại: first-seen unverified được gửi, changed chặn. Recovery sau verified key trước đó được xử như changed.
   - Backfill history chỉ khi `verified` + per-conv approval như hiện tại.
   - Call signaling HMAC dùng key hiện tại; changed key phải hiển thị cảnh báo trước khi answer.
5. **Badge/trạng thái.**
   - `verified`: hiển thị nhỏ, không làm user tự mãn.
   - `unverified`: trung tính, tránh cảnh báo quá mức khiến user bỏ qua.
   - `changed/recovery`: cảnh báo đỏ/vàng rõ, CTA “Xác minh lại”.
   - `proof_unavailable`: trạng thái riêng “Không kiểm chứng được nhật ký khoá” trong enforce mode.

### 7.3 Verification state storage

- Dexie `peer_key_pins` mở rộng schema: `bundle_hash`, `epoch`, `statement_hash`, `verification_method` (`tofu|qr|manual`), `verified_epoch`, `proof_checkpoint_size`.
- Verification là local trust decision. Nếu muốn sync giữa devices sau này, phải là encrypted/synced private state hoặc signed verification note; không nằm trong transparency log vì lộ social graph.
- Không tự động coi “cùng family” là verified. Parent có thể hỗ trợ con xác minh nhưng vẫn cần một hành động có chủ đích.

---

## 8. Tương tác với prekeys / forward secrecy issue #3

RFC này không quyết định ratchet/prekey protocol. Nó chỉ đặt contract:

1. Identity signing key là long-term authentication key candidate và nên trùng AIK của backup/recovery redesign nếu #5 được chấp nhận. Issue #3 MAY dùng nó để ký signed prekeys/device certificates, nhưng không bắt buộc.
2. `identity_key_bundles.bundle_format` phải versioned. Nếu issue #3 thêm key types, tạo `bundle_format` mới hoặc dùng `extensions` commitment đã có trong canonical bundle/statement v1.
3. Statement v1 có `extensions` commitment nhưng RFC này **không** quyết định prekeys có nằm trong commitment đó hay được ký thành batch riêng tham chiếu `(user,epoch)`. Quyết định đó thuộc issue #3. Quy tắc cứng là prekey/capability ảnh hưởng security không được publish như unsigned metadata trôi nổi; phải có một authenticated binding rõ ràng.
4. Device model hiện tại là shared identity key. Nếu issue #3 chuyển sang per-device identity, `device_key=none` trong `PCDEV01` là điểm mở rộng và signing key/AIK có thể certify device key; safety number semantics phải được issue đó redefine rõ ràng (per-account, per-device, hay cả hai).
5. Sender-key wrap hiện tại tiếp tục dùng `agreement` key cho backward compatibility. Migration sang ratchet/prekey không được làm mất khả năng decrypt history hiện có.
6. Crypto-agility/capability metadata của #6 nếu được adopt phải nằm trong extension commitment hoặc một signed transcript tương đương; server không được là nơi duy nhất quyết định strip/downgrade capability.

---

## 9. Server-visible metadata và privacy tradeoffs

Server/log sẽ thấy:

- user UUID, key epoch, public agreement/signing keys, thời điểm publish;
- loại thay đổi coarse (`rotation/recovery/migration`), reason enum coarse và recovery reference nếu có;
- device UUID, credential-id hash, device action add/revoke;
- checkpoint/log access patterns và thời điểm client verify/fetch;
- IP/session metadata ở API layer như các API hiện có.

Server/log không được thấy:

- private agreement/signing keys;
- nội dung plaintext message;
- safety-number verification notes free-text;
- quan hệ xác minh ai với ai (không ghi verification event vào log).

Tradeoffs:

- Transparency cần ai đó audit được leaves. Nếu chỉ contact-scoped, log ít public-auditable hơn; nếu public toàn internet, metadata về trẻ em (key rotations/device count) bị lộ rộng.
- Khuyến nghị MVP: transparency leaves chỉ readable cho authenticated users, với key-directory rows vẫn relationship-scoped theo profile visibility hiện tại. Đây là **giới hạn auditability** cần ghi nhận; external/public witness là open question.
- Device label không nằm trong transparency leaf. Nếu cần hiển thị “Chrome trên Windows”, lưu mutable riêng và cho user xoá.
- Account deletion/GDPR: public keys, signed statements và log entries là pseudonymous metadata nhưng gắn UUID. Thiết kế v1 chọn **không xoá leaf/statement history** để giữ tính append-only; schema dùng `on delete restrict` để hard-delete hiện tại không âm thầm phá log. Đây là conflict trực tiếp với lifecycle xoá tài khoản ở migration 0050 và phải là product/legal blocker trước implementation: hoặc chuyển deletion sang tombstone + revoke keys + ngừng serving directory, hoặc thiết kế v2 pseudonymized/crypto-shredded trước khi ship.

---

## 10. Database schema đề xuất

Tên migration cuối cùng do implementation quyết định sau khi kiểm số trống. Schema dưới đây là contract logical.

### 10.1 `identity_key_bundles`

| Column | Type | Note |
|---|---|---|
| user_id | uuid fk `profiles(id)` **on delete restrict** | pk p1; chặn hard-delete profile khi còn signed key history — xem retention tradeoff §9/§16 |
| epoch | integer | pk p2; `> 0` |
| bundle_format | integer not null default 1 | versioned |
| agreement_key | jsonb not null | canonical-validated ECDH P-256 JWK |
| signing_key | jsonb not null | canonical-validated ECDSA P-256 JWK |
| extensions_hash | text | null = `none`; nếu có phải là 64 lowercase hex |
| extensions_payload | text | canonical opaque bytes dạng text; null khi `none`; không parse như JSON free-form trong canonical path |
| bundle_hash | text not null | 64 lowercase hex, unique; cover cả extensions commitment |
| change_type | text not null | `genesis/migration/rotation/recovery` |
| reason | text not null | enum coarse |
| previous_statement_hash | text | null cho epoch 1 |
| statement_canonical | text not null | exact bytes đã ký, UTF-8 |
| statement_hash | text not null unique | 64 hex |
| new_signing_signature | bytea not null | ECDSA P-1363 raw `r||s`, đúng 64 bytes — format native WebCrypto |
| old_signing_signature | bytea | bắt buộc với rotation |
| reset_request_id | uuid fk `key_reset_requests` | bắt buộc recovery |
| publish_nonce | text not null unique | consumed one-shot |
| published_at | timestamptz not null default now() | server time |

Indexes: `(user_id, epoch desc)`, `(statement_hash)`, `(bundle_hash)`.

### 10.2 `identity_key_current`

| Column | Type | Note |
|---|---|---|
| user_id | uuid pk fk profiles cascade | one current row/user |
| epoch | integer not null | current epoch |
| bundle_hash | text not null | fk logical tới bundle |
| statement_hash | text not null | continuity anchor |
| updated_at | timestamptz not null default now() | |

FK composite `(user_id,epoch)` tới bundles. Không cho authenticated insert/update/delete trực tiếp; chỉ definer RPC.

### 10.3 `key_transparency_leaves`

| Column | Type | Note |
|---|---|---|
| leaf_index | bigint pk | contiguous, **bắt đầu 0** theo indexing RFC6962; leaf tiếp theo có index bằng `tree_size` |
| leaf_canonical | text not null | canonical `PCKT01` |
| leaf_hash | bytea not null unique | RFC6962 leaf hash |
| event_type | text not null | `identity_key/device_attestation/legacy_observed` |
| user_id | uuid fk profiles **on delete restrict** | query/audit; append-only leaf không được cascade xoá |
| key_epoch | integer | null cho device event |
| statement_hash | text not null | link statement/attestation |
| published_at | timestamptz not null default now() | server time |

`legacy_observed` là optional migration baseline không có user signature; phải có `statement_hash` synthetic của canonical legacy observation và không bao giờ được client diễn giải như signed continuity.

### 10.4 `key_transparency_head`

Single-row serialization table:

| Column | Type | Note |
|---|---|---|
| id | boolean pk default true check true | exactly one row |
| tree_size | bigint not null | số leaves đã commit |
| root_hash | bytea not null | root tại tree_size |
| updated_at | timestamptz not null | |

Append transaction lock row này `FOR UPDATE`, derive `leaf_index = tree_size`, insert leaf, cập nhật frontier/root/head atomically. Không dùng sequence nếu muốn contiguous tuyệt đối vì rollback sequence gây gap. Head khởi tạo `tree_size=0`, `root_hash=SHA256(empty input)` theo RFC6962 cho empty tree. Việc lock single row làm serialize append; throughput cần thiết của family app rất thấp, nhưng implementation vẫn phải đo lock wait.

### 10.5 `key_transparency_frontier`

Merkle root không được recompute O(n) mỗi append. Lưu frontier các perfect subtree của append-only tree:

| Column | Type | Note |
|---|---|---|
| level | integer pk | subtree size = `2^level` |
| start_index | bigint not null | leaf bắt đầu của subtree, để validation/debug |
| subtree_hash | bytea not null | RFC6962 node hash |

Invariant: với `tree_size = N`, frontier chứa đúng các subtree tương ứng các bit `1` của `N`, ordered theo level. Append algorithm trong cùng transaction:

1. `carry = leaf_hash`, `carry_level = 0`, `old_size = head.tree_size`.
2. Duyệt `level` tăng dần. Nếu bit `level` của `old_size` là `1`: lấy frontier node hiện tại làm left subtree, tính `carry = SHA256(0x01 || existing_hash || carry)`, xoá frontier row level đó, tăng `carry_level`. Nếu bit là `0`: dừng cascade và insert `(carry_level,start_index=leaf_index-(2^carry_level-1),carry)`.
3. Recompute root từ frontier trong `O(log n)`: fold từ subtree nhỏ nhất lên lớn nhất — khởi tạo `acc` bằng subtree nhỏ nhất, với mỗi subtree lớn hơn theo thứ tự tăng kích thước, `acc = SHA256(0x01 || larger_hash || acc)`. Với power-of-two tree, frontier chỉ còn một node và root chính là node đó.
4. Update `head.tree_size = old_size + 1`, `head.root_hash = acc`.

Algorithm này phải có property tests so với implementation Merkle naïve O(n) cho sizes 0..ít nhất 1024 và các deterministic random sizes.

### 10.6 `key_transparency_checkpoints`

| Column | Type | Note |
|---|---|---|
| tree_size | bigint pk | |
| root_hash | bytea not null | phải khớp head tại thời điểm ký |
| checkpoint_canonical | text not null | exact signed bytes |
| signature | bytea not null | server checkpoint key |
| signer_key_id | text not null | versioned |
| signed_at | timestamptz not null default now() | |

Checkpoint không nằm trong append transaction của DB. MVP: API route cố ký ngay post-commit; nếu fail, một retry worker/job định kỳ ký checkpoint cho head mới nhất. Không bắt buộc có checkpoint ở mọi tree size — consistency proof chỉ cần giữa hai checkpoint sizes client đã lưu. Checkpoint row insert phải re-read head trong cùng transaction và chỉ ký root/size thực tế tại thời điểm đó.

### 10.7 `identity_devices`

| Column | Type | Note |
|---|---|---|
| device_id | uuid pk | client-generated stable random |
| user_id | uuid fk profiles cascade | |
| status | text not null | `active/revoked` |
| credential_id_sha256 | bytea | hash, không raw credential id nếu không cần |
| device_label | text | mutable optional, không trong log |
| first_seen_at / last_seen_at | timestamptz | metadata mutable; cân nhắc bỏ `last_seen_at` vì tracking |
| created_at / revoked_at | timestamptz | |

Attestation statements có thể lưu trong bảng riêng `identity_device_attestations` hoặc trong `key_transparency_leaves` + canonical statement table. Để tránh duplicate, nên có `device_attestations` chứa statement/signature giống `identity_key_bundles`.

### 10.8 `identity_key_action_challenges`

| Column | Type | Note |
|---|---|---|
| nonce | text pk | random ≥128 bit b64url |
| user_id | uuid fk cascade | |
| purpose | text not null | `identity_publish` hoặc `device_attestation`; nonce không cross-use được |
| expected_epoch | integer | snapshot tại prepare cho identity publish; null cho device attestation |
| expires_at | timestamptz not null | TTL ≤5m |
| consumed_at | timestamptz | one-shot |
| created_at | timestamptz | |

Service-role only hoặc RPC definer. Không client-write.

### 10.9 Grants/RLS

- `identity_key_bundles`, `identity_key_current`, `identity_devices`: SELECT relationship-scoped tối thiểu theo `rls.profile_visible(user_id)`; không direct INSERT/UPDATE/DELETE cho authenticated.
- `key_transparency_leaves/checkpoints`: SELECT cho authenticated trong MVP (tradeoff §9); không direct writes. Nếu quyết định scoped hơn, phải ghi rõ auditability giảm.
- Direct UPDATE `profiles.identity_public_key` phải bị thu hồi khi enforce. Theo pattern 0033/0037: revoke table-level update và grant lại whitelist các cột profile user được sửa **trừ** `identity_public_key`. Trigger/service RPC mới mirror cột này.
- Append-only: revoke update/delete/truncate cho authenticated/anon/service-role nơi khả thi; service role vẫn là quyền quản trị nên append-only là control tại application/grant, không phải bằng chứng chống DB owner.

---

## 11. RPC/API high-level changes

### 11.1 DB transaction RPC

```text
publish_identity_key_tx(
  user_id uuid,
  bundle jsonb,
  canonical_statement text,
  new_sig bytea,
  old_sig bytea | null,
  nonce text
) returns (epoch int, bundle_hash text, statement_hash text, leaf_index bigint, tree_size bigint, root_hash bytea)
```

RPC phải:

- chạy trong một transaction;
- lock `identity_key_current`/user row và `key_transparency_head` theo thứ tự cố định;
- re-check epoch, previous hash, reset reference, nonce unconsumed/unexpired;
- insert bundle/current/leaf và update frontier/head trong cùng transaction; checkpoint signing xảy ra post-commit ngoài RPC này;
- mirror `profiles.identity_public_key` trong cùng transaction;
- raise error codes machine-readable: `epoch_conflict`, `stale_epoch`, `bad_previous_hash`, `nonce_consumed`, `invalid_recovery_reference`, `invalid_canonical_statement`.

Signature verification tốt nhất ở API TypeScript vì Postgres/pgcrypto không hỗ trợ ECDSA P-256 verify trực tiếp. DB vẫn phải validate shape/monotonicity/atomicity. Nếu muốn defense-in-depth trong DB, có thể implement verification bằng extension riêng sau — không bắt buộc v1.

Tương tự:

```text
attest_identity_device_tx(...)
get_identity_key_bundle(p_user uuid)
get_identity_key_history(p_user uuid, p_from_epoch integer default 1)
get_transparency_checkpoint()
get_transparency_inclusion_proof(p_leaf_index bigint, p_tree_size bigint)
get_transparency_consistency_proof(p_old_size bigint, p_new_size bigint)
```

Proof RPC có thể chỉ là convenience trả dữ liệu; client vẫn tự recompute root. Wire format tối thiểu:

```json
{
  "leaf_index": 0,
  "tree_size": 1,
  "leaf_hash": "<64 lowercase hex>",
  "audit_path": ["<64 lowercase hex sibling, ordered theo RFC6962>"]
}
```

Consistency proof dùng `{first_size, second_size, consistency_path: [...]}`. Hash hex lowercase là transport encoding; khi hash/combine phải decode về bytes. Implementation phải test exact ordering với vectors RFC6962-style tự sinh và property tests.

### 11.2 Next.js API routes

| Route | Method | Vai trò |
|---|---|---|
| `/api/keys/identity/prepare` | POST | session + step-up, tạo nonce/epoch snapshot |
| `/api/keys/identity/publish` | POST | verify signatures/canonical, gọi tx RPC |
| `/api/keys/identity/[userId]` | GET | current bundle + statement + inclusion checkpoint cho peer |
| `/api/keys/identity/[userId]/history` | GET | signed statements/bundles/leaf indexes từ epoch được yêu cầu; relationship-scoped |
| `/api/keys/transparency/checkpoint` | GET | latest checkpoint + server public key id |
| `/api/keys/transparency/proof` | GET | inclusion/consistency proof params |
| `/api/keys/devices/prepare` | POST | session + step-up, cấp nonce purpose `device_attestation` |
| `/api/keys/devices/attest` | POST | add/revoke device attestation |
| `/api/keys/devices` | GET | inventory của chính user và audit state |

Tất cả mutation route cần rate limiting nếu infrastructure đã có; nếu chưa có, RFC này không giải quyết nhưng phải đặt TODO integration.

### 11.3 Client modules high-level

Không implement trong RFC, nhưng phân chia đề xuất:

- `lib/crypto/identity-bundle.ts` — canonicalization/hash/sign/verify/test vectors.
- `lib/crypto/key-transparency.ts` — Merkle proof verification, checkpoint cache.
- `lib/crypto/identity-publisher.ts` — đổi implementation sang prepare/publish/read-back; giữ API high-level để giảm blast radius.
- `lib/crypto/peer-pin.ts` — pin `(epoch,bundle_hash)` thay vì chỉ JWK; migration rows hiện có.
- `lib/keys/transparency-api.ts` — typed API client.
- `components/chat/VerifySafetySheet.tsx` — QR/manual verification UI.
- `components/settings/SecurityDevices.tsx` — device inventory/attestation UX.

---

## 12. Client behavior changes

1. `fetchPublicKey` vẫn trả agreement key cho encrypt path trong giai đoạn tương thích, nhưng source phải là verified bundle endpoint khi enforce mode bật.
2. Pin semantics:
   - same `(epoch,bundle_hash)` → unchanged;
   - epoch cao hơn + valid signed chain/proof → `changed` cho đến khi verify;
   - epoch thấp hơn hoặc proof không hợp lệ → `rollback_or_unverifiable`, fail-closed mạnh hơn changed;
   - migration key đầu tiên → `unverified` nếu chưa có pin; nếu đã có pin legacy thì `migration_changed` cho đến khi user xác minh, **kể cả khi agreement key không đổi**, vì không có proof cryptographic liên kết signing key mới với ECDH key cũ. Product có thể chọn copy nhẹ hơn cho trường hợp agreement key giữ nguyên, nhưng không được tự động coi migration là verified.
3. Audience fingerprint 0054 vẫn dùng canonical agreement key vì wrap protocol chưa đổi. Khi key transparency enforce, canonical message audience không cần đổi; nguồn key đã được trust layer mạnh hơn.
4. Rotation của sender key vẫn xảy ra khi peer identity bundle đổi. Sau verify identity mới, client dùng UPDATE/REPLACE đúng rows như policy C8 hiện tại; không rewrap history ngoài consent.
5. Device stale: nếu local blob epoch `<` server current epoch, không publish/republish key cũ. UI yêu cầu migration/recovery rõ ràng.
6. Unlock mismatch hiện tại “blob thắng + re-publish” phải được xem lại: enforce mode không cho silent re-publish. Nếu server key lệch blob cùng epoch/bundle thì có thể repair; nếu server đã có epoch cao hơn thì stale device phải dừng và yêu cầu user xác minh/recover.

---

## 13. Migration và rollout plan

### 13.1 Compatibility/migration dữ liệu

1. **Backup v2 → v3:** tại lần unlock đầu sau deploy, client generate signing key, tạo v3, publish migration statement, sau đó wrap backup v3. Nếu publish fail, không ghi v3 mới vào backup để tránh state split.
2. **Legacy directory baseline:** migration SQL MAY insert `legacy_observed` leaves cho keys hiện có, nhưng không fabricate user signatures. Lựa chọn này giúp có audit checkpoint từ thời điểm cutover; nó không chứng minh key đúng.
3. **Profiles mirror:** giữ `profiles.identity_public_key` đồng bộ agreement key cho các path cũ và SQL 0054. Chỉ xoá/deprecate sau khi mọi reader chuyển sang bundle.
4. **Peer pins:** migration Dexie version mới copy fingerprint cũ sang `legacy_fingerprint`; set `epoch=null/bundle_hash=null` và trạng thái `legacy_unverified`. Không auto-verify key mới.

### 13.2 Feature flags / enforcement modes

Server config:

- `KEY_TRANSPARENCY_MODE=off` — không dùng.
- `shadow` — publish mới ghi log nhưng legacy direct publish vẫn được; dùng internal/staging.
- `enforce` — key publish chỉ qua signed path; direct profile update bị revoke.

Client config:

- `NEXT_PUBLIC_KEY_TRANSPARENCY=0/1` — UI/proof verification.
- Không để client flag làm giảm enforce server; client cũ trong enforce mode có thể fail publish và cần upgrade.

### 13.3 Rollback

- Schema là additive. Rollback app về bản cũ vẫn đọc `profiles.identity_public_key` vì mirror được duy trì.
- Nếu cần rollback enforcement: restore column grant cho `identity_public_key` và đổi `KEY_TRANSPARENCY_MODE=shadow/off`. Không xoá transparency leaves đã commit.
- Nếu phát hiện log/checkpoint bug sau khi có leaves: không rewrite history. Tạo log id/version mới và publish migration checkpoint; đây là migration phức tạp và phải có incident doc.
- Rollback client verification UI không làm mất pins vì Dexie migration additive.

---

## 14. Implementation phases thành PR nhỏ

Mỗi PR phải giữ `npm run lint`, `npx tsc --noEmit`, tests liên quan xanh. Không apply production migrations ngoài quy trình coordinator hiện có.

| PR | Scope | Notes |
|---|---|---|
| 0 | RFC/product sign-off | chỉ docs, quyết open questions bắt buộc |
| 1 | Crypto canonicalization + identity signing primitives | canonical `PCIDB01/PCKC01`, ECDSA helpers, safety-number derivation, golden vectors; không đụng publish path |
| 2 | Backup blob v3 migration helpers | parse/encode v3, v2 compatibility, unit tests; chưa auto-publish |
| 3 | Additive DB migration | tables/grants/RLS/append tx helpers ở mode shadow; không revoke direct profile key update |
| 4 | Server routes prepare/publish + tx integration | step-up reuse backup-ticket/password; mock/proof smoke tests; shadow mode |
| 5 | Client publish migration behind flag | unlock migration v2→v3, publish read-back, no UI verification yet |
| 6 | Peer pin schema + fetch key từ bundle/proof | maintain legacy fallback; block rollback/unverifiable in enforce |
| 7 | Safety number + QR verification UX | family copy, scan fallback manual, integration chat info |
| 8 | Device attestation inventory | add/revoke UX, security push, coarse privacy review |
| 9 | Transparency proof verification + checkpoint cache | inclusion/consistency tests, proof unavailable states |
| 10 | Enforcement migration + rollout | revoke direct update, monitoring, compatibility window, tasklog/docs update |

Có thể merge PR 8/9 nếu cần nhưng không nên gộp PR 5–7 vì UX trust là khu vực rủi ro regression cao.

---

## 15. Acceptance criteria và tests

### 15.1 Cryptographic/unit tests

- Golden vectors canonical bundle/statement/leaf/checkpoint/safety number giống nhau giữa TS và SQL khi cần.
- ECDSA valid signature verify; đổi 1 byte canonical/signature/key đều reject.
- Safety number đối xứng: A compute cho B == B compute cho A.
- Blob v3 roundtrip; v2 legacy unwrap vẫn OK; mismatch priv/pub fail-closed.
- Merkle proof: valid inclusion/consistency verify; leaf sai, root sai, thiếu leaf, reorder proof đều reject; frontier append implementation khớp naïve RFC6962 root cho sizes 0..1024 và deterministic random sizes.
- Checkpoint rollback (`tree_size` nhỏ hơn local) reject.

### 15.2 SQL/RLS negative tests

- authenticated direct update `profiles.identity_public_key` bị deny trong enforce mode.
- authenticated direct insert/update/delete transparency leaves/checkpoints/current key rows bị deny.
- duplicate `(user,epoch)` reject; epoch regression reject; skip epoch reject.
- `rotation` thiếu old signature reference reject ở API; DB vẫn reject shape nếu thiếu field bắt buộc.
- `recovery` không có completed `key_reset_request` reject.
- nonce replay/consumed/expired reject.
- concurrent publish cùng user chỉ một transaction thành công; transaction thua nhận `epoch_conflict`.
- append leaf index không có gap trong test concurrent/rollback.
- profile visibility: stranger không đọc bundle/device rows ngoài phạm vi cho phép; transparency leaves readable đúng quyết định privacy.

### 15.3 Integration/browser tests

- User legacy unlock sau deploy → migration statement publish → backup v3 → peer thấy trạng thái đúng.
- Device cũ với blob epoch thấp sau reset không rollback directory; UI báo cần cập nhật/recover.
- Peer key changed chưa verify → send/backfill block như hiện tại; sau QR verify đúng → send resumed.
- QR đúng nhưng server trả key khác → mismatch và không mark verified.
- Manual safety number giống trên hai máy; một key khác tạo số khác.
- Recovery key event luôn có cảnh báo riêng; không thể auto-verify.
- Proof server offline/invalid trong enforce mode → trạng thái unverifiable, không im lặng fallback TOFU.
- Legacy peer chưa migrate vẫn chat/decrypt được; UI ghi “chưa nâng cấp transparency”.
- Reconnect/offline: cached checkpoint/proof không làm app crash; không gửi khi trust state không đủ.

### 15.4 Security/privacy acceptance

- Security push/email không chứa fingerprint đầy đủ nếu product quyết định fingerprint là sensitive metadata; nếu chứa, phải ghi lý do.
- Không log private key, signatures raw không cần thiết, nonce, password, backup blob trong server logs.
- Transparency event reason không free-text.
- Device list không lộ exact credential id; chỉ hash/truncated identifier.
- Không ghi verification relationship vào transparency log.

---

## 16. Open product questions

1. **Ai được đọc transparency log?** Authenticated-only là khuyến nghị MVP, nhưng giảm public auditability. Có cần public anonymous checkpoint endpoint không?
2. **External witness:** có nên publish checkpoint hash ra nơi độc lập (ví dụ public GitHub Pages/object storage không cùng trust domain) không? Nếu có, cadence và format là gì?
3. **Checkpoint signing key:** lưu env/Vercel, Supabase Vault, hay KMS? Rotation và incident response thế nào?
4. **Child recovery trust:** parent approval trong DB có đủ cho UX “được gia đình khôi phục”, hay parent cũng phải ký/xác nhận bằng thiết bị của parent trước khi coi là trusted migration?
5. **Verification sync across devices:** user verify một lần trên phone có nên sync sang laptop không? Nếu có, kênh sync nào không làm server đọc được trust decisions?
6. **Group chats:** verify từng pairwise safety number như hiện tại, hay có group safety representation? Pairwise là đáng tin hơn nhưng UX nặng.
7. **Device attestation frequency:** có ghi `seen` không? Khuyến nghị không, nhưng product có thể muốn “thiết bị hoạt động gần đây”.
8. **Retention/account deletion:** append-only log và quyền xoá dữ liệu trẻ em cân bằng thế nào? Có cần pseudonymized log entries ngay từ v1 không?
9. **Legacy compatibility window:** bao lâu cho phép `shadow` trước khi `enforce`? Client web thường update nhanh, nhưng installed PWA có thể stale.
10. **Safety number length:** 60 digits chuẩn kiểu Signal có quá khó với trẻ 8–13 không? QR là primary, nhưng manual fallback có nên rút ngắn với security tradeoff được label rõ không?
11. **Migration UX một lần:** vì migration không thể chứng minh continuity với ECDH key cũ, product có chấp nhận một wave cảnh báo “cần xác minh lại” sau nâng cấp không, hay cần flow parent-assisted riêng cho family nhỏ?
12. **Cross-RFC reconciliation:** trước implementation phải chốt với #3/#5/#6 một bảng term duy nhất cho AIK/signing key, backup container version, `epoch`/`bundle_seq`, và extension payload format để tránh ba draft cùng định nghĩa “v3”/bundle theo ba cách khác nhau.

---

## 17. Quyết định thiết kế quan trọng cần giữ nguyên

1. Không reuse ECDH identity key cho ECDSA.
2. Không coi server-signed checkpoint là root of trust.
3. Không fabricate signatures cho legacy migration/backfill.
4. Không auto-verify key mới chỉ vì nó nằm trong transparency log. Transparency cung cấp auditability; user verification vẫn quyết định trust.
5. Không ghi private/social verification data vào append-only log.
6. Không hard-code prekey/ratchet assumptions của issue #3 vào schema v1 ngoài các version/extension points nêu trên.
