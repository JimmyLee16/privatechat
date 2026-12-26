# RFC 003 — Messaging Protocol: Forward Secrecy + Post-Compromise Security

**Status:** Draft / cần security design review trước khi implement
**Issue:** GitHub #3
**Ngày:** 2026-12-22
**Liên quan:** RFC 004 (identity verification/key transparency), RFC 005 (backup/recovery multi-device), RFC 006 (crypto-agility/PQ), RFC 007 (call signaling)
**Scope:** messaging E2E (`messages`, payload attachment metadata, multi-device). Không thay đổi WebRTC media encryption, games, notification delivery, hay key transparency trong RFC này.

Phân chia trách nhiệm với các RFC liên quan: RFC này quyết định session/prekey/ratchet và fan-out transport; RFC 004 quyết định authentication/transparency của key bundle; RFC 005 quyết định secret nào được backup/recover; RFC 006 quyết định algorithm-suite registry và exact agility envelope. Nếu các RFC conflict, contract của RFC chuyên trách thắng và RFC này phải được amend trước khi implement.

> Đây là thiết kế đề xuất, chưa phải contract implement. Mọi constant/encoding phải được freeze bằng test vectors trước khi merge code production.

---

## 1. Hiện trạng và điểm yếu / Current-state weakness

Tài liệu hiện hành: `docs/crypto.md`; implementation chính ở `lib/crypto/{identity,audience,message,sender-key,keystore}.ts`.

Hiện tại:

1. Mỗi user có một **static identity ECDH P-256** (`profiles.identity_public_key`).
2. Mỗi `(conversation, owner)` có một **sender key AES-GCM-256** sống lâu dài, wrap cho audience qua static ECDH + HKDF (`conversation_member_keys`).
3. Message v2 là `AES-GCM(sender_key, payload)` với AAD `{conv,msg,sender,key_version,type}`; magic `PCMSG02` + NUL byte.
4. Rotation chỉ xảy ra khi membership/audience/key fingerprint drift, hoặc khi member bị kick. Rotation không diễn ra cho từng message.
5. Multi-device chủ yếu recover cùng identity private key từ backup và unwrap lại sender keys cũ.

Hệ quả bảo mật:

- **Không forward secrecy (FS):** nếu attacker thu thập ciphertext trên server trước, sau đó chiếm được identity private key hoặc sender key hiện tại, attacker có thể unwrap/đọc lại toàn bộ history thuộc phạm vi key đó.
- **Không post-compromise security (PCS):** sau khi một sender key bị lộ, mọi message tương lai vẫn dùng cùng key cho tới khi có rotation chủ động/audience rotation. Không có cơ chế tự “hồi phục” bằng fresh Diffie–Hellman.
- **Static ECDH wrap có lifetime dài:** compromise identity private key ảnh hưởng cả các wrapped sender keys đã lưu, không chỉ phiên hiện tại.
- **Multi-device bằng cùng một account identity** làm tăng blast radius: một device backup/unlock flow bị chiếm có thể đại diện account lâu dài; không có revocation ở granularity device.
- **Server compromise/database dump là passive ciphertext collection hiệu quả** vì ciphertext có thể được giải sau này nếu key bị lộ.
- RLS, guarded RPC/audience fingerprint (migration 0054) giảm server-side tampering và TOCTOU nhưng **không thay thế được ratchet**: chúng bảo vệ write authorization, không tạo key freshness cho từng message.

Điểm mạnh cần giữ lại:

- Server chỉ thấy ciphertext/public key/metadata; không plaintext.
- AAD v2 chống recontextualize ciphertext sang conv/message/sender khác.
- Payload validation fail-closed.
- TOFU pin/changed-key blocking và audience consent là lớp trust hiện có, dù chưa phải key transparency.

---

## 2. Threat model

### 2.1 Trong scope

1. **Passive malicious server / database dump:** server hoặc attacker đọc toàn bộ ciphertext, wrapped keys, prekey metadata nhưng không sửa đổi active.
2. **Active malicious server:** server reorder, withhold, replay ciphertext; trả sai prekey bundle; cố downgrade v3→v2; phân phối envelope sai recipient.
3. **Stolen user session / service-role incident:** attacker có thể ghi sai public key hoặc metadata trong một khoảng thời gian, nhưng không có private key hợp lệ của victim.
4. **Temporary device compromise:** attacker copy được state tại thời điểm `T`, sau đó mất quyền truy cập. Protocol phải hạn chế khả năng đọc quá khứ (`FS`) và phục hồi an ninh sau fresh DH ratchet (`PCS`).
5. **Member bị remove / parent bị remove khỏi oversight audience:** không được đọc message tương lai kể cả nếu server tiếp tục phát ciphertext ngoài ý muốn.
6. **Multi-device:** một device bị revoke phải ngừng nhận/decrypt message mới; device mới không mặc nhiên có quyền đọc toàn bộ quá khứ.

### 2.2 Ngoài scope / không chống được bằng protocol này

- XSS trong app shell, malicious browser extension, compromised OS/browser đang active. Nếu attacker đang active trong endpoint, attacker có thể dùng key thay user hoặc đọc plaintext sau decrypt.
- Client con bị sửa để không encrypt copy cho parent. Oversight vẫn là **honest-client control**, như hiện trạng.
- Server chặn/xoá/reorder message (availability và ordering). Ta có thể phát hiện một phần nhưng không thể ép server giao đúng.
- Traffic analysis, timing, social graph, metadata retention.
- Screenshots/forward thủ công sau khi recipient đã decrypt.
- Key transparency/safety-number verification đầy đủ. Signed prekeys chỉ có giá trị khi identity/cert chain được pin hoặc verify; malicious server vẫn có thể cố MITM first-use.

---

## 3. Goals / Non-goals

### 3.1 Goals

1. **Forward secrecy cho message content:** compromise state sau khi message key đã bị xoá không mở được message đã gửi trước đó.
2. **Post-compromise security thực tế:** sau compromise tạm thời, session tự hồi phục nhờ fresh DH ratchet khi hai device còn hoạt động trao đổi message.
3. **Per-device encryption:** revoke device có hiệu quả; không phụ thuộc server access control là lớp duy nhất.
4. **Backward-compatible reads:** v1/v2 ciphertext hiện có vẫn đọc được; không mất history khi rollout.
5. **Crypto-agility:** envelope/version/suite cho phép chuyển P-256 → X25519/PQ hybrid sau này mà không phá parser.
6. **Implementable trong browser:** chỉ dùng primitive phổ biến của WebCrypto ở phase đầu; không yêu cầu native app secure enclave.
7. **Phù hợp quy mô family chat:** group nhỏ; ưu tiên protocol đơn giản, audit được, test được hơn là full MLS framework.
8. **Giữ parent oversight semantics:** sender là child thì parent devices thuộc audience nhận copy E2E, nhưng server vẫn không thấy plaintext.

### 3.2 Non-goals

- Không implement full MLS RFC 9420 trong phase đầu.
- Không bảo đảm transcript consistency/group membership consistency như MLS.
- Không chống malicious server hoàn toàn nếu user không verify safety number/fingerprint.
- Không làm encrypted searchable history hay server-side plaintext indexing.
- Không thay đổi file encryption model ngoài việc file descriptors/file keys vẫn nằm trong message payload.
- Không giải quyết PQ migration trong RFC này; chỉ chừa crypto-agility.

---

## 4. Lựa chọn kiến trúc / Protocol choice

### 4.1 Alternatives

#### A. Chỉ thêm hash ratchet vào sender key hiện tại — rejected as sole design

`CK_{n+1}=HMAC(CK_n)` cho FS tương đối rẻ, nhưng nếu `CK_n` bị lộ thì attacker derive được mọi `CK` tương lai. Không có PCS trừ khi thêm rekey ngoài băng. Vì issue yêu cầu cả FS và PCS, đây chỉ có thể là building block, không phải giải pháp đủ.

#### B. Full MLS — defer/rejected for first implementation

MLS đúng bài cho group FS/PCS nhưng cần Delivery Service ordering, Authentication Service, commit/proposal ordering, tree state, key packages và xử lý fork/race rất phức tạp. `ts-mls` browser-compatible hiện là implementation trẻ/chưa có formal security audit; Rust/OpenMLS qua wasm làm tăng supply-chain, binary size và debugging cost. Với family groups nhỏ, chi phí/rủi ro vượt lợi ích phase đầu. Có thể reevaluate khi cần group lớn hoặc federation.

#### C. Pairwise X3DH-like bootstrap + Double Ratchet, encrypt fan-out per recipient device — **recommended**

Đề xuất chính của RFC:

- Mỗi cặp `(sender device, recipient device)` có một bidirectional Double Ratchet session.
- Sender encrypt cùng một canonical payload riêng cho từng recipient device, bao gồm:
  - các devices của conversation members;
  - các devices khác của chính sender (multi-device copy);
  - parent devices nếu sender là child và parent thuộc oversight audience.
- Server lưu message metadata một lần + nhiều opaque per-device envelopes.

Lý do chọn:

1. FS/PCS đến từ cơ chế Double Ratchet đã được kiểm chứng conceptually.
2. Không cần invent group key agreement mới.
3. Family group nhỏ nên fan-out cost chấp nhận được; attachments vẫn encrypt một lần bằng file key, chỉ envelope payload nhỏ bị duplicate.
4. Removing member/device rất đơn giản: không tạo envelope cho entity đó nữa. Copies cho recipients khác dùng session/key khác nên ciphertext leak sang removed member không decrypt được.
5. Multi-device semantics rõ ràng ở device granularity.

Trade-off chấp nhận:

- Storage/bandwidth envelope tăng theo số devices.
- Sender có thể equivocate (gửi plaintext khác nhau cho recipients). Không worse than current malicious sender; không phải goal.
- History portability cho device mới khó hơn vì FS mâu thuẫn với universal history recovery. Đây là product decision ở §18.

---

## 5. Cipher suite và browser/WebCrypto constraints

### 5.1 Suite ban đầu: `pc-dr-p256-v1`

Phase đầu freeze đúng một logical suite. String `pc-dr-p256-v1` trong bản draft này là tên tham chiếu; immutable numeric/string ID cuối cùng phải do registry ở RFC 006 cấp và không được redefine sau release.

| Thành phần | Lựa chọn |
|---|---|
| DH | ECDH P-256 (`crypto.subtle.deriveBits`, 256 bits) |
| Signature | ECDSA P-256 + SHA-256 |
| KDF root/prekey | HKDF-SHA256 |
| Symmetric ratchet | HMAC-SHA256 labels |
| AEAD | AES-256-GCM, IV random 96-bit |
| Encoding | canonical JSON, UTF-8, base64url no padding |
| Public-key coordinates | JWK `x`,`y` 32B base64url như hiện tại |

Lý do P-256 phase đầu: WebCrypto stable support rộng, đã là primitive hiện tại của repo, và không thêm binary dependency trong giai đoạn protocol đã rất lớn. Browser implementation native thường tốt hơn về constant-time và key isolation so với JS userland.

ECDSA signature wire encoding là **WebCrypto raw `r||s`**, đúng 64 bytes cho P-256, base64url trong JSON/canonical artifacts — không dùng ASN.1 DER. Nếu transparency/canonical uniqueness ở RFC 004 yêu cầu low-S normalization thì phải freeze ở đó trước khi cấp cert/prekey; messaging layer không tự ý biến đổi signature bytes.

Đây là **Signal-inspired P-256 adaptation**, không phải wire protocol chuẩn có interop profile. Cần security review/test vectors riêng; không được gọi là “Signal Protocol compatible”.

### 5.2 X25519/Ed25519 và wasm/libsodium

X25519 hiện đã có trong WebCrypto của các browser engine lớn đời mới, nhưng secure-curves vẫn là WICG draft và support không đồng nhất trên thiết bị cũ (đặc biệt Safari/iOS/WebView cũ). Ed25519 còn ít đồng nhất hơn X25519. Do đó:

- **X25519 không bắt buộc phải có wasm/libsodium trên browser đủ mới.**
- Nếu support matrix yêu cầu browser/WebView cũ, hoặc cần Ed25519 đồng nhất ngay, phải chọn dependency vetted:
  - `libsodium-wrappers(-sumo)`: mature, nhưng wasm build/loading/CSP/supply-chain phải audit;
  - `@noble/curves`/`@noble/ed25519`: pure JS, dễ bundle nhưng private keys nằm trong JS memory và cần pin/review exact audited release;
  - không tự implement curve arithmetic.
- Recommendation: **không block phase đầu vì libsodium**. Ship `pc-dr-p256-v1` trước; thêm `pc-dr-x25519-v1` khi support matrix và security review cho phép. Không hỗ trợ silent fallback giữa hai suites trong cùng một session đã established.

### 5.3 Giới hạn thực tế của browser keystore

- `CryptoKey extractable=false` giảm accidental export nhưng không phải secure enclave; XSS active vẫn dùng key được.
- Browser không cung cấp API zeroize memory đáng tin cậy. Ta chỉ drop references và overwrite mutable `Uint8Array` do ta kiểm soát.
- IndexedDB có thể structured-clone `CryptoKey` trong nhiều browser, nhưng compatibility phải được verify bằng device QA. Không được giả định đây là encryption-at-rest.
- Ratchet state phải persist để tránh reuse sau reload, nhưng không được lưu raw chain keys plaintext trong Dexie/IndexedDB. §10 mô tả lớp encrypted state.

---

## 6. Identity và prekey model

### 6.1 Key hierarchy đề xuất

```text
Account Identity Signing Key (AIK)       ECDSA P-256, per user, trong backup v3
  └─ ký Device Certificate cho mỗi device

Device Signing Key (DSK)                 ECDSA P-256, per device, non-extractable/local
Device Agreement/Identity Key (DAK/IK)   ECDH P-256, per device, non-extractable/local
  └─ ký Signed Prekey bằng DSK

Signed Prekey (SPK)                      ECDH P-256, rotate định kỳ
One-Time Prekeys (OPK)                   ECDH P-256, single-use upload batch
Ratchet keys                             ECDH P-256 ephemeral-ish, đổi theo DR
```

Rationale:

- Account key chỉ certify device keys và cho user verify một stable fingerprint. Nó không trực tiếp encrypt message.
- Device key là security principal thật của session. Revoke device là revoke session/prekey của device đó.
- Trong vocabulary của RFC 005, **DIK là logical device identity** gồm cặp `(DAK, DSK)` ở đây. Ta tách signing/agreement vì WebCrypto không cho một P-256 key object vừa ECDSA vừa ECDH và vì reuse một EC private key cho hai mục đích là practice cần tránh.
- Signed prekey giảm reliance vào static identity trong từng handshake.
- One-time prekey tăng initial FS và chống reuse bundle.

### 6.2 Signed-prekey signature

Signed-prekey public row phải kèm signature bằng DSK trên byte string:

```text
"privatechat/signed-prekey/p256/v1" || LF ||
canonical_utf8(device_id, spk_id, spk_public_jwk, valid_from, valid_until)
```

Client verify signature trước khi dùng SPK và reject id/public key mismatch, expired/not-yet-valid SPK, hoặc replay của SPK cũ sau rotation window. OPK không cần signature riêng vì được claim trong bundle đã bind tới device/cert; nếu sau này tách bundle fetch/claim thành hai RPC không cùng transcript thì phải thêm batch signature hoặc transcript hash.

### 6.3 Device certificate

Canonical payload (conceptual — exact encoding freeze ở test vector):

```json
{
  "v": 1,
  "suite": "pc-dr-p256-v1",
  "account": "<uuid>",
  "device": "<uuid>",
  "aik_epoch": 1,
  "cert_serial": 1,
  "dak": "<identity-agreement-public-jwk-canonical>",
  "dsk": "<device-signing-public-jwk-canonical>",
  "created_at": 1730000000,
  "expires_at": 1760000000,
  "device_label_hash": "<optional sha256 b64url>",
  "capabilities": ["pc-dr-p256-v1", "env-v3"]
}
```

`cert = ECDSA_SIGN(AIK, "privatechat/device-cert/p256/v1" || LF || canonical_bytes(payload))` — domain separation bắt buộc để signature không thể transplant sang prekey/control/key-change statement khác.

Peer verify:

1. `account` khớp user mong muốn;
2. device chưa revoked/expired; server cũng enforce max lifetime/clock-skew khi publish cert để client không tự set expiry vô hạn;
3. cert signature hợp lệ bằng AIK đã pin/verify;
4. DAK/DSK trong cert khớp bundle;
5. AIK fingerprint khớp pin hiện có hoặc user approve changed-key flow;
6. `aik_epoch` không thấp hơn epoch đã pin/observed cho account đó (monotonic rule chi tiết thuộc RFC 004); rollback phải bị reject ngay cả khi signature hợp lệ;
7. `cert_serial` tăng đơn điệu per device khi renew/re-certify. Server RPC phải enforce serial mới lớn hơn serial đang active; client reject replay serial cũ khi đã thấy serial mới hơn.

Trust UX phân biệt rõ: **new device cùng AIK** là device-inventory event cần notice/cho phép user review, nhưng không phải account safety-number change; **AIK changed/epoch reset** mới là changed-key event phải đi qua existing changed-key block/consent flow.

### 6.4 Migration từ identity hiện tại

Identity hiện tại là ECDH, không sign được. Cần backup blob version mới chứa thêm AIK private/public. Migration ceremony:

1. Device đã unlock tạo AIK nếu chưa có, ghi vào backup blob v3 bằng cùng KEK hiện có nhưng **domain separation mới**.
2. Publish `profiles.identity_sign_public_key` (col mới) cùng legacy `identity_public_key`.
3. Update/publish AIK public key phải đi qua guarded RPC có step-up auth và proof-of-possession bằng chính AIK mới; không tiếp tục cho phép direct user-update root trust key như `profiles.identity_public_key` hiện tại. Nếu cần thay AIK, đây là key-reset ceremony explicit.
4. Reuse backup v2 verification hiện có để chứng minh user vẫn giữ legacy identity; migration không được xoá/tráo legacy key silently. Legacy ECDH private key sau đó phải được quarantine rõ ràng: chỉ dùng unwrap/decrypt v1/v2 và legacy write fallback được policy cho phép, **không bao giờ** làm IK cho session v3.
5. Peer trust migration ban đầu vẫn phụ thuộc TOFU/changed-key UX. Đây là known gap (§18) vì không có signing capability trong legacy identity.

---

## 7. X3DH-like session bootstrap

Với initiator device A và responder device B, sau khi A fetch bundle của B và verify cert chain:

```text
DH1 = DH(IK_A,  SPK_B)
DH2 = DH(EK_A,  IK_B)
DH3 = DH(EK_A,  SPK_B)
DH4 = DH(EK_A,  OPK_B)    nếu OPK có sẵn

ikm = uint32be(len(DH1))||DH1||uint32be(len(DH2))||DH2||
      uint32be(len(DH3))||DH3||uint32be(len(DH4))||DH4   (bỏ qua DH4 nếu không có)

SK  = HKDF-SHA256(ikm, salt=32 zero bytes,
                  info="privatechat/x3dh/p256/v1", len=32)
```

`EK_A` là ephemeral ECDH key chỉ dùng cho bootstrap.

Associated data cho first message bind cả hai sides:

```text
AD_x3dh = SHA256(canonical_cert_A) || SHA256(canonical_cert_B) ||
          session_context_hash
```

`session_context_hash` gồm tuple canonical `(accountA,deviceA,accountB,deviceB,protocol_version)`. Session là **per device-pair, không per-conversation**: một session có thể carry envelopes của nhiều conversations giữa cùng hai devices. `conv_id`/`message_id` vẫn được bind riêng trong AAD từng envelope (§9.2), nên ciphertext không transplant được sang conversation khác. Thiết kế này tránh phải bootstrap/tốn OPK cho mỗi group nhỏ và cho phép parent oversight copy đi qua session đã có ngay cả khi parent không là member của conversation đó.

`session_id = base64url(SHA256("privatechat/dr-session-id/p256/v1" || LF || AD_x3dh || canonical_json({ek: EK_A, spk: SPK_B_id, opk: OPK_B_id_or_null})))`. Session id là public identifier, không phải secret; nó chỉ để lookup/dedupe và không được suy ngược ra key material.

### Prekey claim semantics

- Server phải claim OPK trong **một transaction**; row chỉ trả cho đúng initiator đã được phép liên hệ và mark consumed ngay. “Được phép” phải reuse relationship scopes hiện có (approved contact hai chiều, cùng family, parent oversight scope) thay vì cho stranger harvest prekey bundle/device inventory. Cần rate limit/alert theo `(claimant, target device)` vì một contact độc hại hoặc stolen session có thể cố exhaust OPK để ép degraded mode.
- Thiếu OPK: có thể bootstrap với `DH1..DH3`, nhưng client phải ghi trạng thái degraded internal và trigger replenish. Có cho phép send hay block là open question (§18).
- Signed prekey rotation không phá established sessions.
- Malicious server vẫn có thể phát bundle của chính nó nếu user chưa pin/verify AIK. Signed prekey không tự tạo key transparency; chỉ bind prekey vào device key.

---

## 8. Double Ratchet session

### 8.1 State

Mỗi session có tối thiểu:

```text
session_id                 derived, public
peer_device                recipient remote device
root_key RK                32B
sending_chain CKs          32B hoặc absent
receiving_chain CKr        32B hoặc absent
local_ratchet_keypair      ECDH P-256
remote_ratchet_public      ECDH P-256
send_counter Ns
receive_counter Nr
previous_send_chain_len PN
skipped_message_keys       bounded cache
state_version / suite
created_at / updated_at
```

Bootstrap mirror Signal:

1. A derive `SK` từ X3DH.
2. A generate ratchet keypair `RA0`, compute root ratchet step với `SPK_B` để derive sending chain đầu tiên. Như Signal, `SPK_B` cũng là initial remote ratchet public key của B; đây là lý key-hygiene/overlap của SPK ảnh hưởng trực tiếp tới initial FS.
3. Header initial message chứa `EK_A`, `RA0` public, prekey ids và cert references.
4. B derive cùng `SK`, dùng private `SPK_B` + `RA0` public để derive receiving chain.
5. Khi B reply, B generate ratchet keypair mới và gửi public key trong header; cả hai thực hiện root ratchet.

Exact initial chain derivation phải có golden vector trước implement; không được để từng caller tự suy diễn.

### 8.2 KDF formulas

Root ratchet:

```text
out = HKDF-SHA256(ikm=DH(local_ratchet_priv, remote_ratchet_pub),
                  salt=RK,
                  info="privatechat/dr-root/p256/v1", len=64)
RK' = out[0:32]
CK  = out[32:64]
```

Symmetric chain ratchet:

```text
MK   = HMAC-SHA256(CK, 0x01 || "privatechat/dr-message/p256/v1")
CK'  = HMAC-SHA256(CK, 0x02 || "privatechat/dr-chain/p256/v1")
```

Sau khi derive `MK`, implementation phải advance và persist `CK'` trước khi coi encrypt/decrypt là committed. `MK` không persist lâu dài; chỉ skipped keys được giữ bounded cho out-of-order decrypt.

### 8.3 Message header

Header là public authenticated metadata, không chứa plaintext:

```json
{
  "v": 3,
  "suite": "pc-dr-p256-v1",
  "kind": "msg",
  "sid": "<session-id-b64url>",
  "rpk": "<current-ratchet-public-key>",
  "pn": 0,
  "n": 12,
  "init": {
    "ek": "<x3dh-ephemeral-public>",
    "spk": "<signed-prekey-id>",
    "opk": "<one-time-prekey-id-or-null>"
  }
}
```

`init` chỉ bắt buộc trong first message của session. Header max 2048 bytes; implementation reject header lớn hơn, unknown critical fields, invalid counters hoặc public key malformed.

**Wire encoding note (M3-PR1):** header JSON ở trên là shape conceptual. Wire encoding thật trong envelope v3 dùng **flat scalars** (parser transport của envelope-v3 strict flat-only, không nested object): `sid`/`rpk`/`pn`/`n` là ratchet group all-or-none; init group flatten thành `iek`/`ispk`/`iopk` (all-or-none, chỉ hợp lệ cùng ratchet group; `iopk` empty string = không dùng OPK). `rpk`/`iek` encode = `base64url(canonical_json(JWK))` với canonical JWK shape đúng 6 keys `{crv,ext,key_ops,kty,x,y}` — decode reject missing/extra fields để encoding injective.

### 8.4 Simultaneous session initiation

Hai device có thể đồng thời initiate session với nhau. Phải có deterministic resolution để tránh fork:

1. Canonical initiator tuple là `(account_id, device_id, x3dh_ephemeral_public_key)` encode lowercase/sorted byte order theo rule freeze; ephemeral public key đóng vai trò nonce unique của initial session.
2. Nếu local đã có outbound initial session `O` và nhận inbound competing initial session `I` trước khi có reply: decrypt/render payload của `I` best-effort để tránh message loss, nhưng không merge state.
3. So tuple: nếu `I` canonical thì adopt `I`, discard `O`, và resend mọi logical outbound messages đã gửi bằng `O` trên canonical session; duplicate logical `message_id` được dedupe nếu peer đã decrypt best-effort. Nếu `O` canonical thì giữ `O`; peer sẽ đi đến cùng quyết định khi nhận `O` và tự resend.
4. Retransmission của first message phải là exact envelope bytes đã journal, không encrypt lại cùng logical message dưới counter mới chỉ vì chưa nhận ack.
5. Nếu không thể resolve an toàn, fail-closed và tạo session reset; không merge hai ratchet states.

Rule này cần test riêng vì là edge case dễ tạo permanent fork.

---

## 9. Envelope v3 và crypto-agility

### 9.1 Wire format

Envelope v3 là self-contained byte sequence trong bảng per-device envelope mới:

```text
magic       = "PCMSG03" || 0x00                  (8 bytes)
header_len  = uint16 big-endian                   (2 bytes)
header      = canonical JSON UTF-8                (header_len bytes)
iv          = 12 bytes random
ciphertext  = AES-GCM output (payload || authentication tag theo WebCrypto)
```

Parser rules:

- `header_len == 0` hoặc `>2048` → reject.
- Unknown major magic/version/suite → reject, không fallback.
- Canonical JSON phải byte-exact theo serializer freeze; không accept duplicate keys.
- Không concatenate secret vào wire ngoài ciphertext.

### 9.2 AAD

AAD = UTF-8 bytes của:

```text
"privatechat/dr-message-aad-v3" || LF || canonical_json({
  conv, msg, sender_account, sender_device,
  recipient_account, recipient_device,
  message_type, header_bytes_base64url
})
```

Implementation note (M3-PR1): chuỗi AAD trên được truyền làm `context_lines` của envelope-v3 seal/open. Tầng transport prepend thêm domain `privatechat/envelope-v3` + raw envelope prefix (đã chứa header bytes) vào AAD cuối — superset binding, additive strengthening, không thay đổi nội dung bind của sec.9.2.

Quan trọng:

- Bind recipient device ngăn server copy envelope của device A sang device B.
- Bind `msg`/`conv` kế thừa chống recontextualize của v2.
- Không đưa plaintext hash vào header public. Nếu cần copy consistency sau này, hash phải nằm trong ciphertext hoặc qua transcript consistency protocol riêng.

### 9.3 Inner plaintext payload

Inner plaintext của `kind:"msg"` giữ shape `MessagePayload` hiện tại (text/attachments/reply/reactions/sticker/game/system metadata được encrypt). Payload được serialize deterministic trước khi fan-out để mọi recipient copies là cùng một byte plaintext; sau decrypt vẫn phải qua validation fail-closed tương đương `validateMessagePayload`. `kind:"control"` dùng schema riêng versioned và cũng validate strict; unknown control type không được execute.

Không nhúng sender key legacy, ratchet private key, chain key, file key ngoài descriptor hiện có, hoặc local history key vào payload. File key vẫn chỉ xuất hiện trong attachment descriptor encrypted như hiện trạng.

### 9.4 Crypto-agility fields

Header bắt buộc có:

- `v`: envelope major version (`3`)
- `suite`: cipher suite (`pc-dr-p256-v1`)
- `kind`: `msg`/`control`/future types
- `sid`, `rpk`, `pn`, `n`

Rules:

- Không downgrade suite trong một session established.
- Unknown suite fail-closed.
- Một session chỉ một suite; migration suite mới = session mới/session epoch mới.
- `v` envelope khác `suite` version: envelope format và cryptographic suite evolve độc lập nhưng phải có compatibility matrix.

---

## 10. Local state storage và key hygiene

### 10.1 Server không lưu ratchet state

Ratchet private keys, chain keys, skipped keys không bao giờ upload server. Server chỉ lưu device public keys, prekey public keys, envelopes opaque và metadata cần routing.

### 10.2 IndexedDB/Dexie local stores

Stores mới (names illustrative):

- `crypto_devices_local`: device keys/cert local metadata.
- `crypto_prekey_private`: private halves của SPK/OPK chưa consume, preferably non-extractable `CryptoKey` hoặc encrypted record; server chỉ có public halves.
- `dr_sessions`: encrypted session state records.
- `dr_skipped_keys`: encrypted skipped message keys, keyed by `(session, ratchet_pub_hash, counter)`.
- `dr_pending_ops`: resend/reset queue.
- `crypto_outbox_journal`: ordering/atomicity metadata cho send pipeline.

### 10.3 Encrypted-at-rest state

Vì raw chain keys không được lưu plaintext:

1. Khi unlock WebAuthn PRF/passphrase, derive `LocalStateKey` bằng HKDF domain riêng, không reuse trực tiếp backup KEK:

```text
LocalStateKey = HKDF(input=unlock_root_secret,
                     info="privatechat/local-state/v1", len=32)
```

`unlock_root_secret` phải được derive/cung cấp theo RFC 005 trước khi các key trở thành non-extractable. Không được giả định có thể export một AES KEK đã import non-extractable. Với passphrase flow, implementation có thể cần PBKDF2 `deriveBits` một lần rồi HKDF-split thành backup KEK/local keys, hoặc dùng random local-state secret được wrap trong backup v3; exact contract thuộc RFC 005/open question §18.

2. `dr_sessions` và sensitive skipped key bytes được AES-GCM encrypt dưới key này trước khi ghi IndexedDB.
3. Key chỉ sống trong memory unlockStore; `lock()` wipe references.
4. Nếu IndexedDB structured-clone non-extractable `CryptoKey` được QA xác nhận, có thể giữ ratchet private keys dạng non-extractable objects; chain keys vẫn phải encrypted trong state record vì chúng là raw secrets.
5. Mất browser storage = mất session và history v3 local. Recovery là session mới; không được âm thầm export ratchet state lên server.

### 10.4 Atomicity — IndexedDB/WebCrypto constraint

Một browser constraint quan trọng: IndexedDB transaction auto-close khi control quay về event loop, nên **không thể `await crypto.subtle` ở giữa một IDB transaction**. Do đó không được thiết kế giả tưởng “derive key + encrypt + write state trong cùng transaction”. Pipeline an toàn phải là journal/reservation:

1. Trong một IDB transaction ngắn, reserve `(session_id, counter)` và bump persistent counter trước khi làm crypto. Counter này không bao giờ được reuse, kể cả crash ngay sau đó.
2. Thoát transaction rồi mới derive message key/advance chain bằng WebCrypto và encrypt.
3. Persist ratchet state mới + encrypted envelope/outbox trong transaction thứ hai. Nếu write fail hoặc crash, plaintext/outbox bị drop; counter gap là hợp lệ và receiver có thể skip.
4. Trước lần send kế tiếp sau crash/write-fail, implementation phải replay journal reservation và **gap-advance chain** qua mọi counter đã reserve nhưng chưa consume, rồi persist state. Nếu không làm bước này, header counter và chain position sẽ lệch.
5. Sau khi local persist thành công mới upload server. Nếu upload fail nhưng local state đã advance, retry phải dùng đúng envelope đã journal, không encrypt lại bằng counter/key mới cho cùng logical message.

Nếu crash xảy ra, prefer mất message/counter gap hơn reuse `(key,counter)`. Skipped-key deletion nên chung transaction với ghi kết quả decrypt/local history khi có thể; nếu crash trước deletion thì worst-case là skipped key còn lại trong endpoint, không được reuse để decrypt/render duplicate.

### 10.5 Local history cache — yêu cầu khó không thể né

Forward secrecy có hệ quả trực tiếp: sau khi message key bị xoá, ciphertext đã lưu trong IndexedDB/server **không còn đủ để render lại history**. Hiện repo giữ plaintext memory-only và nhờ static sender key nên có thể decrypt lại ciphertext sau mỗi unlock; invariant đó sẽ không còn đúng với v3.

Do đó v3 bắt buộc chọn một trong hai mô hình:

1. **Encrypted local history (recommended nếu product yêu cầu history):** sau decrypt thành công, payload plaintext được normalize/validate rồi encrypt vào một local content store bằng `LocalContentKey` riêng, derive/wrap theo thiết kế backup ở RFC 005. Plaintext không nằm raw trong IndexedDB. Xoá/disappearing message phải xoá cả cache này. Search index nếu có cũng phải encrypted hoặc memory-only.
2. **No persistent history:** chỉ giữ plaintext memory-only. Sau reload/lock, message cũ thành locked/“không còn trên thiết bị này”. Đây là trải nghiệm kém nhưng endpoint-security tốt hơn.

Security boundary phải nói thật: FS của protocol bảo vệ ciphertext đã rời endpoint khỏi key compromise sau này; nó **không** xoá plaintext khỏi endpoint nếu product chọn encrypted local history. Endpoint compromise vẫn là outside threat model. Không được khắc phục bằng cách giữ lại message keys/ratchet state cũ, vì điều đó phá FS.

`LocalContentKey` và `LocalStateKey` nên tách domain/key usage dù cùng derive từ unlock root ban đầu. Format/lifetime cụ thể thuộc RFC 005, nhưng messaging implementation ở RFC này phải gọi đúng contract đó thay vì tự lưu plaintext.

---

## 11. Server/DB schema changes — high level

Đây không phải migration specification cuối; migration chi tiết làm trong implementation PR.

### 11.1 Account/device identity

- `profiles`: thêm `identity_sign_public_key jsonb`, `crypto_profile_version int` hoặc tách `account_crypto_keys`.
- `crypto_devices`:
  - `id uuid pk`
  - `user_id uuid fk`
  - `device_label text` (metadata user-visible)
  - `suite text`
  - `agreement_public_key jsonb`
  - `signing_public_key jsonb`
  - `certificate bytea/jsonb`
  - `aik_epoch int`, `cert_serial int`
  - `status text check active/revoked/superseded`
  - `created_at`, `last_seen_at`, `revoked_at`
- `crypto_signed_prekeys`: `(device_id,id,public_key,signature,created_at,replaced_at)`.
- `crypto_one_time_prekeys`: `(device_id,id,public_key,uploaded_at,claimed_at,claimed_by_device_id)`; claim phải atomic.

### 11.2 Message envelopes

Giữ `messages` là logical message metadata. Thêm child table kiểu:

```text
message_device_envelopes
  message_id uuid fk messages cascade
  recipient_device_id uuid fk crypto_devices cascade
  envelope bytea not null       -- PCMSG03 self-contained
  created_at timestamptz
  delivered_at / deleted_at optional lifecycle
  pk(message_id, recipient_device_id)
```

`messages` có thể thêm:

- `envelope_version smallint`/`crypto_version` (`1/2` legacy, `3` v3)
- `sender_device_id uuid null`
- capability/negotiation metadata nếu cần

Legacy `iv`, `ciphertext`, `key_version` giữ nguyên cho v1/v2; v3 rows không nhất thiết dùng các cột này. Migration chi tiết phải tránh nullable ambiguity bằng constraints/check theo version.

Control plane nên có table routing riêng thay vì tạo bubble trong transcript, ví dụ `crypto_control_envelopes(id, sender_device_id, recipient_device_id, conversation_id null, envelope bytea, created_at, expires_at)`. `conversation_id` nullable vì session là device-pair global; control resend của một message cụ thể có thể bind conv trong ciphertext thay vì metadata. Nếu implementation chọn reuse `message_device_envelopes`, rows control phải được UI ẩn hoàn toàn và không ảnh hưởng unread/last-message preview.

### 11.3 Guarded write/audience

Migration 0054 hiện bind expected audience ở user/public-key level. Với v3 cần mở rộng thành expected **recipient-device set fingerprint** canonical:

```text
PCDEST01
conv=...
sender_device=...
crypto_version=3
recipients=<sorted recipient_device_id list>
audience_users=<sorted logical audience user list>
```

Guarded RPC insert logical message + envelopes trong một transaction. Điều này đóng TOCTOU giữa client preflight và write, đồng thời ngăn sender/server thêm device envelope ngoài expected audience. RPC cũng nên yêu cầu đủ parent devices thuộc oversight audience để giữ semantics hiện tại; tuy nhiên server chỉ enforce được **presence của envelope rows**, không thể biết ciphertext đó có phải copy plaintext thật hay garbage. Do đó honest-child limitation vẫn còn nguyên.

### 11.4 Lifecycle/RLS

- Recipient chỉ đọc envelope của chính active device mình.
- Parent oversight được read envelope copy address tới parent devices theo existing monitor authorization; server không cần biết plaintext.
- Khi delete message, lifecycle deletion/storage semantics của migration 0050 phải cascade envelope copies.
- Device revoked: server không cấp prekey mới và không trả envelope mới; client vẫn phải treat revoked device cert là invalid kể cả nếu server trả sai.

---

## 12. Migration và backward compatibility v1/v2

### 12.1 Read compatibility

- v1 raw AES-GCM và v2 (`PCMSG02` + NUL byte prefix) vẫn decrypt bằng sender key legacy.
- `conversation_member_keys` rows cũ không xoá trong phase rollout.
- UI phải render được mixed transcript: v1/v2/v3.

### 12.2 Write negotiation

Security boundary trong rollout phải nói rõ: **v1/v2 fallback không có FS/PCS**. Guarantee của RFC chỉ áp dụng cho message envelope v3 sau activation. Mixed cohort kéo dài sẽ làm phần lớn traffic vẫn là static-key cryptography; vì vậy mixed mode cần sunset date/upgrade pressure, không được coi là end state.

Capability dùng cho negotiation phải nằm trong signed device cert (mirror plaintext trong device record chỉ là indexing hint). Sender verify cert/pin trước khi tin capability. Server vẫn có thể **omit** một device khỏi inventory để gây downgrade/loss; device bị omit phải phát hiện khi sync inventory và cảnh báo, còn transparency đầy đủ thuộc RFC 004. Sender tính effective policy:

1. Nếu mọi active audience device hỗ trợ v3 và conversation không bị pin legacy → send v3.
2. Nếu thiếu capability và policy cho phép mixed mode → send v2 legacy cho toàn conversation. **Không dual-send v2+v3 cho cùng plaintext** vì tạo downgrade surface và khó audit.
3. Sau khi v3 activated cho conversation, không silent downgrade v2. Muốn quay lại v2 phải là explicit product/security decision và có UX cảnh báo — khuyến nghị không hỗ trợ.

Open question lớn: activation theo global rollout flag, theo conversation, hay theo account cohort (§18).

### 12.3 Legacy device UX

App cũ không hiểu v3 sẽ không decrypt được. Vì không thể sửa app đã cài trong quá khứ, cần giảm thiểu bằng rollout capability-gated activation, thông báo cập nhật, và hard-cutoff endpoint nếu product chấp nhận.

### 12.4 History semantics thay đổi

- v1/v2 history vẫn recover được bằng legacy self-wrap như hiện tại.
- v3 history **không tự recover trên device mới** nếu envelope không address tới device đó. Đây là hệ quả cốt lõi của FS, không phải bug.
- C8/backfill semantics cũng thay đổi: member/parent được approve **sau** khi message đã gửi không thể decrypt các envelope cũ vì không có copy address tới devices của họ. Muốn giữ “approved audience đọc history” thì phải có re-encrypt/backfill online từ một device còn plaintext/local history — một protocol phụ có risk cần product approve; không được giải bằng account-wide static key.
- Các lựa chọn product nêu ở §18: online device transfer, encrypted plaintext backup, hoặc chấp nhận “chỉ đọc trên device cũ/từ thời điểm được thêm”.

---

## 13. Rotation, FS và PCS properties

### 13.1 Rotation policy

- **Ratchet keys:** đổi theo Double Ratchet mỗi lần nhận ratchet public mới và theo send/reply flow.
- **Message keys:** one-time, xoá sau use; chỉ skipped keys tồn tại bounded.
- **Signed prekeys:** rotate khuyến nghị mỗi 14 ngày; giữ private key của prekey cũ trong overlap window tối thiểu cho delayed initial messages (ví dụ ≤7 ngày), sau đó xoá. Vì `SPK` tham gia cả X3DH lẫn initial ratchet, initial messages chỉ đạt FS đầy đủ sau khi private SPK/OPK/ephemeral liên quan đã bị xoá và session đã advance khỏi bootstrap chain.
- **One-time prekeys:** upload batch 50–100; replenish khi còn <20; expire public rows sau 30–90 ngày tuỳ storage policy. Private OPK phải xoá ngay sau khi được dùng để xử lý first message; private OPK chưa dùng không được copy/backup.
- **X3DH ephemeral `EK`:** xoá private key ngay sau khi derive/bootstrap xong; không persist trong session state sau initial ratchet.
- **Device keys:** rotate khi re-enroll/revoke; không rotate thường xuyên vì là identity operational. Device cert có expiry tối đa 1 năm và có thể renew cùng DAK/DSK bằng AIK hiện tại; renewal không làm đổi session nếu keys/device id không đổi. New X3DH phải reject expired cert; established sessions có grace ngắn để renewal, sau đó reset thay vì silently trust cert hết hạn.
- **Account identity signing key:** chỉ reset qua recovery/key-reset ceremony có step-up auth; rotation phải tăng `aik_epoch` và re-certify mọi device còn trusted. Cert thuộc epoch cũ bị reject cho session mới sau cutoff.
- **Membership/audience change:** không cần group rekey vì fan-out per recipient, nhưng sender phải recompute recipient set fail-closed và xoá pending envelopes cho removed devices.

### 13.2 Forward secrecy

Sau khi một message key đã được dùng và xoá:

- compromise current ratchet state không derive ngược được message key cũ vì chain ratchet là one-way HMAC/HKDF;
- compromise device sau khi skipped key cache xoá cũng không mở được ciphertext đã decrypt;
- ciphertext server dump trước đó vẫn vô dụng nếu endpoint compromise xảy ra sau deletion.

Caveat browser: nếu attacker copy state **trước** khi key bị xoá hoặc memory vẫn còn plaintext do JS/browser không zeroize được, FS bị giảm trong thực tế. RFC chỉ đảm bảo protocol-level FS trong khả năng platform.

Caveat attachments: file bytes là ciphertext static trong storage và file key nằm trong payload. FS của attachment chỉ đạt được nếu file key/payload không còn recoverable ở endpoint; nếu product chọn encrypted local history thì compromise local history key sau này vẫn có thể mở file key cho các attachment còn retained. Đây là trade-off của history/cache, không phải lý do để giữ message keys.

### 13.3 Post-compromise security

Khi attacker chỉ compromise state tại `T` rồi mất access:

- attacker có thể decrypt messages dùng chain keys chưa bị xoá/được cache tại `T`;
- sau khi victim/peer trao đổi fresh ratchet public keys, root key mới phụ thuộc vào fresh private DH không có trong stolen state;
- attacker không còn derive message keys của round tiếp theo, trừ khi tiếp tục active quan sát/kiểm soát endpoint.

PCS không instant:

- nếu chỉ một bên gửi và không có fresh peer contribution, session có thể chưa heal hoàn toàn;
- implementation nên gửi encrypted `ratchet_refresh` control ping khi một session có >50 outgoing messages hoặc >24h chỉ một chiều. Recipient tự trả lời control không-hiển-thị để tạo DH ratchet round mới. Đây là traffic metadata nhỏ nhưng cần thiết cho oversight/one-way sessions;
- session reset/rekey nên được trigger khi phát hiện device/key compromise;
- revoke device ngắt future delivery nhưng cần client-side cert validation để ngăn malicious server replay cert cũ.

### 13.4 Membership removal

Fan-out per recipient có property quan trọng: removed member không nằm trong recipient set, và copies của recipients khác encrypted dưới sessions khác. Vì vậy:

- không cần rotate toàn bộ group chỉ để loại member;
- ngay cả malicious server leak envelope của member còn lại cho removed member, removed member vẫn thiếu private session keys của recipient thật;
- sender phải fail-closed nếu audience/member query lỗi, giống `syncAudienceIfNeeded` hiện tại;
- history cũ vẫn có thể đọc nếu removed member đã decrypt/lưu plaintext trước đó — protocol không xoá endpoint data.

---

## 14. Replay, out-of-order và loss handling

### 14.1 Skipped keys

- Cache skipped message keys theo `(session_id, ratchet_pub_hash, counter)`.
- `MAX_SKIP = 200` messages gap mặc định; hard cap skipped keys/session = 1000; TTL đề xuất 14 ngày. Skipped key là plaintext message-key material tạm giữ cho reliability, vì vậy FS của các message chưa deliver bị defer tới khi key đó bị consume/xoá/expire; TTL không nên vô hạn.
- Nếu gap > `MAX_SKIP`: không derive unbounded (tránh CPU/memory DoS). Hiện LockedBubble/“không đồng bộ được” và gửi resend/reset request.
- Sau decrypt thành công bằng skipped key, xoá key ngay trong cùng transaction.
- Duplicate exact envelope hoặc duplicate `(session, ratchet_pub_hash, counter)` đã consumed → drop/reject, không decrypt lại bằng state hiện tại.

### 14.2 Replay protection

- AES-GCM AAD bind message id/conversation/sender/recipient device nên replay sang context khác fail.
- Exact replay trong cùng context có thể được dedupe bằng `(message_id, recipient_device_id)` và ratchet counter.
- Server vẫn có thể replay envelope cũ; client không được render duplicate bubble.
- Server có thể withhold/reorder. Counter gaps giúp detect loss nhưng không chứng minh ordering toàn cục. Ordering theo `created_at` server vẫn là metadata không trusted.

### 14.3 Resend/reset control messages

Control messages cũng đi trong envelope v3 (`kind:"control"`), không plaintext trên server:

- `resend_request {message_id, reason}` — peer/device yêu cầu sender còn plaintext local gửi lại;
- `session_reset {reason}` — tạo session mới bằng bundle hiện tại;
- `ratchet_refresh {}` — ping/pong không-hiển-thị để ép fresh DH round trong session một chiều kéo dài;
- `device_notice {event}` — revoke/new-device notification best-effort;
- ack/delivery receipt nếu product cần.

Sender không được tự động resend plaintext quá cũ nếu policy deletion/disappearing messages cấm. Control channel không được auto-trust làm thay đổi device cert; cert change vẫn cần server state + pin/changed-key flow.

### 14.4 Offline/multi-device races

- Hai devices cùng account không share counter vì mỗi sender device có sessions riêng.
- Một logical message do một sender device tạo có một `message_id`; copies tới nhiều recipient devices có counters khác nhau — điều này hợp lệ vì AAD bind recipient.
- Nếu một recipient device offline lâu, prekey/session vẫn cho decrypt out-of-order trong giới hạn skipped keys; nếu quá xa, reset/resend.
- Nếu local state bị rollback (browser restore/profile copy), counter reuse có thể xảy ra. Mitigation: persist state atomic + monotonic persistent generation token; khi phát hiện rollback, reset session thay vì tiếp tục.

### 14.5 Multi-device lifecycle

1. **First device enrollment:** sau unlock/step-up, client generate DSK/DAK non-extractable, tạo device record, ký device cert bằng AIK và upload prekey batch. Đây là operation nhạy cảm cần cùng mức step-up/back-up-ticket như key backup hiện tại.
2. **Additional device:** user recover account backup bằng passkey/passphrase flow hiện có, sau đó tạo device keys mới. Device keys **không** copy từ device cũ. Device mới được cert bằng AIK và phải trigger security notification cho các devices/subscriptions hiện có.
3. **Sending:** trước mỗi send, sender tính lại active recipient-device set. Bắt buộc gồm own active devices khác nếu muốn đồng bộ outgoing history tương lai; không encrypt cho device revoked/expired hoặc chưa verify theo trust policy.
4. **Receiving:** mỗi device chỉ đọc envelope address tới `recipient_device_id` của nó. Own-device copy không phải plaintext replication phía server; nó là một ciphertext độc lập như mọi recipient khác.
5. **New-device history:** device mới chỉ decrypt được envelopes được address tới nó kể từ sau enrollment, trừ khi product chọn transfer/backup ở §18. Không được giải quyết bằng cách encrypt thêm copy cho một account-wide static key — điều đó phá FS.
6. **Revocation:** revoke là state server + client enforcement. Sender phải omit device khỏi recipient set; peer xoá/disable sessions tới device đó và không accept cert đã revoked. Envelopes đã deliver trước revoke có thể vẫn decrypt được trên device cũ — không thể thu hồi plaintext/keys đã ở endpoint.
7. **Device replacement/rekey:** thay DAK/DSK tương đương một device security identity mới. Không silent reuse `device_id` với key mới nếu pin model không xử lý explicit rotation; prefer supersede device cũ + enroll device mới.

---

## 15. Security boundaries — cái gì vẫn plaintext/metadata

### 15.1 Server không được thấy

- message text/body, reply content, sticker/game payload semantics nằm trong ciphertext;
- file bytes và file keys;
- ratchet chain keys/message keys/private keys;
- skipped keys/session state;
- plaintext control messages.

### 15.2 Server vẫn thấy hoặc suy ra được

- account ids, device ids, device lifecycle và approximate online/last-seen metadata;
- conversation membership, parent/child relationships, audience membership;
- message timing, approximate size, frequency, delivery/retry pattern;
- number of recipient devices/envelopes per logical message;
- public ratchet keys, counters, prekey ids và envelope headers;
- attachment storage paths/sizes/timing;
- push notification metadata/timing (payload contents tuỳ notification design hiện tại);
- reaction emoji nếu product path hiện tại vẫn ghi `message_reactions` plaintext; nếu reaction nằm strict trong ciphertext thì server không thấy nội dung nhưng vẫn thấy timing/tương tác;
- safety-number/key-change events nếu client report hoặc server-side writes reveal them.

Header public keys/counters là metadata. Nếu threat model sau này yêu cầu giảm metadata, cần sealed sender/private delivery riêng — ngoài scope.

### 15.3 Authentication/deniability

- AIK compromise **không** trực tiếp decrypt ratchet messages/history v3, nhưng cho phép certify device giả và MITM future sessions nếu chưa bị phát hiện/rotate. Đây là lý do AIK backup/recovery và transparency ở RFC 004/005 phải cứng; không được coi AIK là “chỉ metadata key”.
- Prekey signature authenticate key bundle, không phải per-message signature.
- AEAD cho recipient biết sender đúng session nhưng không tạo public non-repudiation. Đây là desirable deniability ở mức protocol.
- Malicious server vẫn có thể MITM first-use nếu user chưa pin/verify identity fingerprint. Signed prekey không thay thế safety-number verification/key transparency.

---

## 16. Implementation phases mapped to small PRs

Không implement trong RFC này. Mỗi PR phải nhỏ, feature-flagged, không bật production sớm.

1. **RFC/test-vector contract PR**
   Freeze canonical JSON, byte encodings, constants, error taxonomy; thêm golden vector fixtures rỗng/spec-first.
2. **Crypto primitives PR**
   Helpers HKDF/HMAC concat, ECDSA sign/verify, public key validation, base64url canonical JWK. Unit tests negative/tamper. Chưa nối UI/network.
3. **Schema PR — devices/prekeys**
   Migrations cho account signing key, devices, signed/one-time prekeys, RLS + RPC claim atomic. SQL negative tests. Chưa dùng trong send path.
4. **Backup v3 + migration ceremony PR**
   AIK generation/storage trong backup blob v3, local device key enrollment, device cert issuance. Manual QA revoke/re-enroll.
5. **Prekey upload/fetch/claim PR**
   Client batch upload/replenish; server transaction claim; capability advertisement. No message send integration.
6. **X3DH session establishment PR**
   Bundle verification, pin integration, initial shared secret derivation, deterministic simultaneous-session resolution. Golden vectors.
7. **Double Ratchet core PR**
   Pure TS state machine, no UI/network: encrypt/decrypt, skipped keys, out-of-order, counters, rollback detection. Fuzz/property-style tests nếu phù hợp.
8. **Encrypted local state PR**
   Dexie schema migration, LocalStateKey, atomic persist, lock/wipe behavior, browser compatibility QA.
9. **Envelope/message schema PR**
   `message_device_envelopes`, guarded RPC recipient-device fingerprint, parser v3 fail-closed. Chưa activate send.
10. **Send/receive integration behind flag**
    Fan-out encryption, recipient computation including parent audience, own-device copies, mixed transcript rendering. Internal test accounts only.
11. **Resend/reset/control-channel PR**
    Loss recovery, duplicate suppression, LockedBubble UX, retry backoff.
12. **Migration/rollout PR**
    Capability-gated activation, legacy fallback policy, ops dashboards/logging không chứa plaintext/key material.
13. **Security hardening PR**
    Rate limits, abuse controls, envelope lifecycle deletion, prekey exhaustion alerts, audit logging metadata-only.
14. **Cutover PR**
    Bật v3 cho cohort nhỏ → wider rollout. Chỉ sau acceptance criteria đầy đủ và security review sign-off.

Mỗi PR phải giữ `npm run build`, `npm run lint`, `npx tsc --noEmit` sạch; các phần crypto core nên có test chạy được headless (`tsx`/Vitest tuỳ test stack được quyết định).

---

## 17. Acceptance criteria, test vectors và smoke tests

### 17.1 Acceptance criteria tối thiểu

1. v1/v2 ciphertext fixture vẫn decrypt đúng như trước; mixed transcript render được.
2. v3 roundtrip 1:1 trên hai browser profiles/devices độc lập.
3. Multi-device: sender device A gửi; sender device B và recipient devices đều decrypt copy của chính mình; device không nằm trong recipients không decrypt được.
4. Child sender: parent devices nhận/decrypt oversight copies; parent không decrypt được tin của peer ngoài scope quyền hiện có.
5. Tamper 1 byte ciphertext/header/iv/AAD metadata → reject; không fallback v1/v2.
6. Replay exact envelope → duplicate drop; replay sang conv/message/device khác → reject.
7. Out-of-order: nhận `n+5` trước rồi `n+1..n+4` sau vẫn decrypt trong `MAX_SKIP`; vượt gap → locked/resync path.
8. FS simulation: copy state sau khi consume keys không derive được prior message keys đã xoá.
9. PCS simulation: leak state tại `T`; sau đủ fresh DH round-trip, leaked state không derive được message keys mới.
10. Member/device removal: recipient set thay đổi; ciphertext của message mới không decrypt được bằng removed device/session.
11. Late-approved parent/member nhận đúng history semantics product chọn: strict mode thì không decrypt được pre-approval messages; nếu backfill được approve thì chỉ nhận copies trong phạm vi re-encrypt audited.
12. Prekey claim single-use dưới concurrent requests; exhausted prekeys trigger replenish/degraded behavior đúng policy.
13. Device revoked: không nhận prekey/envelope mới; client reject cert revoked ngay cả khi server trả stale bundle.
14. Không plaintext/key material trong logs, analytics, push payload, server errors, test snapshots hoặc raw IndexedDB records; local history nếu được bật phải đi qua encrypted content store ở §10.5.
15. Delete/disappearing message xoá cả encrypted local history và envelope cache tương ứng theo lifecycle policy.
16. Crash/rollback simulation sau counter reservation hoặc giữa encrypt/persist không reuse counter/key và gap-advance giữ chain position đúng.
17. Simultaneous initial-session test hai chiều converge về cùng canonical session, không mất/duplicate logical message visible.
18. Performance smoke: fan-out nhóm family điển hình (ví dụ 6–10 recipient devices) không block UI rõ rệt; encryption chạy async/chunked nếu cần.

### 17.2 Test vectors bắt buộc

Các vector phải là static JSON fixtures, sinh một lần và review diff khi đổi:

- **TV-CERT-001:** canonical device cert serialization + ECDSA signature verify positive/negative.
- **TV-SPK-001:** signed-prekey domain-separated payload exact bytes; signature verify positive và reject khi đổi `spk_id`, device id hoặc domain.
- **TV-X3DH-001:** fixed test-only private scalars cho `IK_A, EK_A, IK_B, SPK_B`; exact `DH1..DH3`, `SK` hex/base64url.
- **TV-X3DH-002:** có `OPK_B`, exact `DH4` và final `SK`.
- **TV-DR-001:** bootstrap initial root/chain keys từ `SK`; exact `RK`, `CKs`, `CKr`.
- **TV-DR-002:** A gửi hai messages liên tiếp; exact counters, chain progression, message keys không reuse.
- **TV-DR-003:** A→B rồi B reply; root ratchet update exact; keys trước/sau khác nhau.
- **TV-DR-004:** out-of-order skipped keys `n+3`, sau đó `n+1/n+2`; exact skipped cache lifecycle.
- **TV-ENV-001:** exact wire bytes của envelope v3 với fixed payload/key/iv: magic, uint16 length, canonical header, ciphertext.
- **TV-ENV-002:** malformed header length/duplicate JSON key/unknown suite → reject codes đúng taxonomy.
- **TV-MIG-001:** v1/v2 ciphertext fixtures hiện hữu decrypt không đổi.
- **TV-AAD-001:** đổi `recipient_device`, `conv`, `msg`, hoặc header bit đều authentication failure.

Không hardcode production private keys; scalar trong vectors chỉ dùng test và phải mang marker rõ ràng.

### 17.3 Smoke/integration tests

- Script headless tạo hai accounts/devices giả lập, establish session, gửi 20 messages hai chiều, xáo trộn delivery, verify decrypt.
- Browser smoke manual/automated: Chrome, Edge, Firefox, Safari/iOS đời target; verify WebCrypto behavior, IndexedDB persistence và structured-clone assumptions.
- SQL negative tests: RLS không cho user ngoài audience đọc envelope; concurrent OPK claim chỉ một winner; revoked device bị chặn.
- Rollout smoke: v2-only client + v3 client mixed cohort đúng policy; không silent downgrade.

---

## 18. Open questions cần user/product decision

1. **History availability vs strict FS:** có hai quyết định tách nhau nhưng thường bị gộp nhầm:
   - trên cùng device: chọn encrypted local history hay no persistent history (§10.5);
   - sang device mới: chọn “chỉ đọc trên device cũ” (strict nhất), online device-to-device transfer/re-encrypt, hoặc encrypted plaintext/history backup cloud dưới backup key riêng (tiện nhưng làm giảm giá trị FS nếu backup compromise).
2. **Browser support matrix:** có chấp nhận yêu cầu browser đời mới để dùng X25519 native sau này không, hay phải hỗ trợ Safari/iOS/WebView cũ bằng libsodium/noble?
3. **Initial cipher suite:** đồng ý ship `pc-dr-p256-v1` trước, defer X25519? Nếu không, ai audit dependency wasm/noble?
4. **Activation policy:** v3 bật theo global rollout, từng conversation, hay account cohort? Khi còn device legacy thì block gửi, fallback v2, hay hiện yêu cầu update?
5. **Missing one-time prekeys:** cho phép bootstrap degraded `DH1..DH3` hay block gửi cho tới khi peer replenish? Trade-off availability/security.
6. **Account identity migration trust:** legacy ECDH key không sign được. Chấp nhận migration trust dựa trên backup verification + TOFU hiện tại, hay bắt buộc re-verify/safety-number ceremony cho mọi contact?
7. **Device revocation UX:** revoke ngay lập tức hay grace period? Device offline bị revoke có được đọc envelopes đã deliver trước revoke không?
8. **Prekey/device metadata retention:** giữ public prekeys/revoked devices bao lâu để debug/audit mà không tăng metadata exposure?
9. **Resend policy:** disappearing/deleted messages có được auto-resend không? Giới hạn tuổi plaintext trong outbox/local cache là bao lâu?
10. **Safety numbers/key transparency:** MVP có chỉ cần fingerprint/changed-key block hiện tại, hay issue này phải kèm verification UI nâng cấp? Nếu có, scope/timeline tăng đáng kể.
11. **Group equivocation:** có cần consistency hash/transcript comparison giữa recipients không, hay accept malicious sender equivocation như hiện trạng?
12. **Ordering metadata:** có cần client-side sequence/lamport metadata trong ciphertext để detect server reorder rõ hơn không? Nó cải thiện detection nhưng không ngăn server withhold.
13. **Dependency policy:** nếu sau này chọn MLS/ts-mls/libsodium/noble, yêu cầu audit, pinning, bundle budget và exception process là gì?
14. **Backup key reuse:** cho phép derive `LocalStateKey` từ WebAuthn PRF/passphrase KEK như §10, hay yêu cầu một random local-state secret riêng được wrap trong backup v3? Cái sau dễ rotate hơn nhưng tăng blast radius của backup.
15. **Device-add authorization:** passkey/backup recovery + AIK signing có đủ không, hay additional device phải được một device hiện có approve bằng device-to-device ceremony? Option sau giảm risk stolen backup nhưng có thể lock out user mất hết device.
16. **Late-audience backfill:** product có chấp nhận parent/member được approve sau chỉ đọc từ thời điểm approve không, hay bắt buộc online re-encrypt/backfill để giữ semantics hiện tại? Nếu giữ backfill, ai là source of truth và TTL plaintext/local history là bao lâu?

---

## 19. Recommendation cuối

Tiến hành theo pairwise X3DH-like + Double Ratchet fan-out, cipher suite `pc-dr-p256-v1`, với schema/device model ở trên. Đây là điểm cân bằng thực tế cho PrivateChat: đủ mạnh để đạt FS/PCS ở message layer, tránh rủi ro triển khai full MLS quá sớm, và phù hợp group family nhỏ. Trước khi code production, cần (1) product quyết các open questions trọng yếu về history/activation, (2) freeze test vectors, và (3) security review độc lập ít nhất ở mức design + implementation diff.

---

## Appendix — Normative/informative references

- Signal technical specifications: **X3DH Key Agreement Protocol** và **Double Ratchet Algorithm** (conceptual reference; RFC này không claim wire compatibility).
- RFC 5869 — HMAC-based Extract-and-Expand Key Derivation Function (HKDF).
- RFC 5116 — AEAD interface/AES-GCM usage requirements.
- RFC 9420 — Messaging Layer Security (MLS), để so sánh/re-evaluate sau này.
- W3C Web Cryptography API và WICG Secure Curves draft cho ECDH/ECDSA/X25519 browser capabilities.
- `docs/crypto.md`, `docs/db-schema.md`, migration `0054_message_audience_guard.sql`, và các RFC 004/005/006 trong repo.
