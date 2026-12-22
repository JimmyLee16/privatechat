# RFC 002 — Glossary chuẩn & version alignment cho crypto hardening

**Status:** Normative draft cho M0-PR0; chưa phải wire specification cuối
**Scope:** chuẩn hoá thuật ngữ dùng chung trong RFC 003–007 và các implementation PR thuộc roadmap 001.
**Không phải:** implementation contract chi tiết, migration spec, hoặc test-vector freeze.

Tài liệu này là nguồn ưu tiên cho **tên gọi và phân biệt version/counter/key domain**. Khi một RFC còn dùng alias cũ, implementation phải diễn giải theo bảng dưới đây. Nếu phát hiện xung đột mới, phải amend RFC liên quan trước khi implement; không được tự chọn nghĩa trong code.

## 1. Thứ tự authority

1. `000-decision-matrix.md` quyết định product/security policy đã approve.
2. RFC chuyên trách quyết định semantics trong domain của nó:
   - RFC 003: prekey/session/ratchet, recipient-device fan-out, messaging migration.
   - RFC 004: identity bundle, verification, key-change statement, transparency.
   - RFC 005: backup/recovery, AIK custody, device enrollment/revocation.
   - RFC 006: algorithm-suite registry, crypto envelope framing, crypto-agility/downgrade policy.
   - RFC 007: call-signaling protocol và rollout mode.
3. Implementation constants chỉ được coi là frozen khi đã có registry entry + golden vectors tương ứng.

Quy tắc xung đột quan trọng đã được resolve trong file này:

- **Envelope v3** là substrate agility `PCENV03\0` của RFC 006. Cách viết `PCMSG03` trong RFC 003 là conceptual draft alias cho message envelope thời thiết kế, **không phải magic implementation hợp lệ**. Metadata Double Ratchet phải được encode trong một profile/kind đã freeze của envelope v3.
- **Backup v3** là format backup độc lập của RFC 005, không phải một message envelope v3.
- **`bundle_seq`** là sequence của identity bundle đã publish; **`account_key_epoch`/`aik_epoch`** là generation của AIK. Hai counter này không được gộp.
- **`key_version`** là vòng đời sender-key legacy, không phải crypto version, crypto epoch, hay ratchet counter.

---

## 2. Identity/account-control keys

| Preferred term | Định nghĩa chuẩn | Aliases / deprecated | Owner | Implementation notes |
|---|---|---|---|---|
| **Account Identity Key (AIK)** / **account-control identity key** | Cặp ký hiệu ECDSA P-256 sống lâu, per account, dùng certify device certificate và authorize recovery/account-control operations. Đây là cùng một key với “identity signing key” trong identity bundle của RFC 004; không tạo root-of-account-control thứ hai. | “identity signing key” là alias chấp nhận được trong ngữ cảnh transparency; “root key”, “master identity key”, “ECDSA key” trần là forbidden | RFC 005 cho custody/backup; RFC 004 cho publish/transparency | Private AIK nằm trong backup v3 theo policy RFC 005; runtime non-extractable trừ transient ceremony. AIK không trực tiếp encrypt message và compromise AIK không tự decrypt ratchet traffic. |
| **AIK public key** | Public half của AIK, xuất hiện trong identity bundle/cert verification path. | “signing public key” chỉ dùng khi context đã rõ là AIK | RFC 004/005 | Phải bind vào `bundle_seq`/statement/transparency. Không update trực tiếp kiểu legacy `profiles.identity_public_key` khi enforce. |
| **Legacy ECDH identity key** | Cặp ECDH P-256 hiện hữu (`profiles.identity_public_key` + private key trong backup v1/v2), chỉ phục vụ static sender-key wrap/decrypt v1/v2 và compatibility. Không có khả năng ký. | “identity key” trần trong docs/code cũ; deprecated cho tài liệu mới | RFC 003/005; hiện trạng `docs/crypto.md` | Không bao giờ dùng làm IK/DAK cho session v3, không reuse cho ECDSA, không coi là AIK. Nếu giữ trong v3 `legacy` compartment thì chỉ để đọc pre-ratchet history. |
| **Agreement key** | Key có usage ECDH/key agreement. Trong legacy là legacy ECDH identity key; trong device model mới là DAK. | “ECDH identity” | RFC 003/004/006 | Không dùng một EC private key đồng thời cho ECDH và ECDSA. |
| **Signing key** | Thuật ngữ generic chỉ được dùng kèm qualifier: AIK, DSK, checkpoint signing key, hoặc suite-specific signing key. | Dùng trần “signing key” là forbidden | RFC 004/006 | Nhiều signing key tồn tại đồng thời; bare term gây nhầm giữa account, device và log signer. |

---

## 3. Device model

| Preferred term | Định nghĩa chuẩn | Aliases / deprecated | Owner | Implementation notes |
|---|---|---|---|---|
| **device id** | UUID public, stable, client-generated cho một thiết bị E2E; dùng trong inventory, cert, routing và revocation. | Không gọi là “device key id” | RFC 005; RFC 003 cho session/routing | Không phải secret, không phải cryptographic proof, không suy ra trust chỉ từ UUID. Re-enrollment phải dùng device id mới sau revoke. |
| **Device Identity Key (DIK)** | Logical device identity gồm cặp key per-device: DAK + DSK. | “device key” trần là deprecated/forbidden vì ambiguous | RFC 005 cho lifecycle; RFC 003 cho wire use | Private DIK không backup và không rời device trong enrollment thường; device mới generate DIK mới. |
| **Device Agreement Key (DAK)** | ECDH P-256 per-device dùng trong X3DH-like bootstrap/agreement. | “device identity key”, “device ECDH key” | RFC 003 | Non-extractable/local theo khả năng browser. Không reuse cho signing. |
| **Device Signing Key (DSK)** | ECDSA P-256 per-device dùng ký signed prekey và các device-scoped statement nếu protocol yêu cầu. | “device signing identity” | RFC 003 | Không reuse cho ECDH. Device cert bind cả DAK và DSK. |
| **device certificate** | Public integrity object do AIK ký, bind `(account, device id, DAK, DSK, suite/capabilities, account_key_epoch, cert_serial, validity)` và domain-separated canonical payload. | “device cert” là alias chấp nhận được | RFC 003 cho schema/use; RFC 005 cho enrollment/revocation | Cert không phải secret. `cert_serial` tăng đơn điệu per device; `aik_epoch` là copy của account_key_epoch tại thời điểm certify, không phải counter riêng. |
| **device label** | Metadata user-visible/mutable như tên máy do user đặt. | Không dùng làm identity | RFC 004/005 | Không đưa raw label vào transparency statement/log nếu có thể chứa tên riêng; chỉ dùng hash khi thật sự cần. |

---

## 4. Prekey/session bootstrap

| Preferred term | Định nghĩa chuẩn | Aliases / deprecated | Owner | Implementation notes |
|---|---|---|---|---|
| **Signed Prekey (SPK)** | ECDH prekey per-device, medium-term, rotate định kỳ, có signature bằng DSK trên canonical prekey statement. | “signed pre-key” | RFC 003 | Private SPK không upload/backup; giữ overlap window ngắn cho delayed first messages rồi xoá. SPK cũng là initial remote ratchet public key trong bootstrap theo RFC 003, nên hygiene của nó ảnh hưởng initial FS. |
| **One-Time Prekey (OPK)** | ECDH prekey per-device, single-use, upload theo batch và claim atomic. | “one-time pre-key”, “OPK row” | RFC 003 | Private OPK xoá ngay sau consume; không backup/copy. Hết OPK không được auto degraded; xem **explicit degraded**. |
| **prekey bundle** | Tập public authenticated material của responder device mà initiator fetch để bootstrap: device cert/identity binding, DAK/DSK hoặc references, SPK + signature, optional OPK, ids/capabilities/expiry theo schema freeze. | “key bundle” trần là forbidden vì dễ nhầm identity bundle | RFC 003 cho bootstrap; RFC 004 cho authentication binding | Server chỉ lưu public halves. Claim/fetch phải relationship-scoped, rate-limited và fail-closed nếu cert/signature/bundle mismatch. |
| **identity bundle** | Publishable account identity object gồm AIK public/signing component, agreement compatibility material và extension commitment, được hash và publish qua transparency path. | “key bundle” trần deprecated | RFC 004 | Khác hoàn toàn với prekey bundle. Identity bundle thay đổi chậm và có `bundle_seq`; prekey bundle per-device/churn cao. |
| **X3DH-like bootstrap** | Handshake khởi tạo session giữa hai devices bằng IK/DAK, SPK, optional OPK và ephemeral initiator key theo RFC 003. | Không gọi “Signal-compatible X3DH” | RFC 003 | Đây là adaptation P-256 riêng của PrivateChat; cần vectors/review riêng. |

---

## 5. Version/suite/counter alignment

| Preferred term | Định nghĩa chuẩn | Aliases / deprecated | Owner | Implementation notes |
|---|---|---|---|---|
| **envelope v3** | Byte framing tự mô tả của RFC 006: magic `PCENV03\0`, numeric suite id, strict sorted JSON header, nonce, AEAD ciphertext/tag; raw header bytes nằm trong AAD. | “crypto envelope v3”; `PCMSG03` trong RFC 003 là draft alias, forbidden trong implementation | RFC 006 | Dùng cho message/keywrap hoặc kind đã đăng ký. DR session metadata phải là strict fields của profile/kind tương ứng. Unknown suite/header/magic fail-closed. |
| **backup v3** | Backup format của RFC 005 gồm payload plaintext version 3 + outer wrap/envelope/KDF versioned với AAD `PCBACKUP03`. | “v3 blob” chỉ dùng khi context backup rõ ràng | RFC 005 | Không phải envelope v3 message. Backup v3 chứa AIK và optional legacy compartment; schema phải reject ratchet/session/private-prekey/device-private/sender-key-shaped fields. |
| **crypto suite** / **suite ID** | Entry immutable trong algorithm-suite registry: establishment/KDF/AEAD/hash/signature/public-key format/wire envelope/lifecycle. Một ID đã release không được mutate. | “crypto version”, “algorithm version” là deprecated | RFC 006 | Registry là client-shipped, append-only. Suite hợp lệ trong backup/account-control không tự động hợp lệ trong message envelope hay callsig. |
| **`pc-dr-p256-v1`** | String suite ID dự kiến/chuẩn hoá cho Double-Ratchet P-256 protocol suite của RFC 003. | Không phải alias của `PC-C2P`; không gọi là “envelope version” | RFC 003 semantics; RFC 006 registry ownership | M0-PR1 phải gán numeric ID/registry entry duy nhất. Code dùng constant registry, không hard-code string rải rác. Migration suite mới = session/epoch mới, không đổi suite trong established session. |
| **`pc-acct-v1`** | Account-control suite ban đầu cho AIK/backup/device certification: ECDSA P-256 theo RFC 005. | Không dùng làm message suite | RFC 005 | Không xuất hiện như suite của ciphertext message. |
| **wire envelope version** | Major version của byte framing (`1/2/3`), ví dụ field `wireEnvelope` trong suite registry hoặc `v` trong envelope/header. | “crypto version” trần forbidden | RFC 006 | Khác với suite version và backup plaintext version. |
| **backup plaintext version** | Version của plaintext backup (`v1` raw PKCS#8, `v2` `{priv,pub}`, `v3` account payload). | “backup crypto version” nếu không qualifier là ambiguous | RFC 005 | Tách khỏi outer KDF/envelope version; không sniff plaintext như cơ chế chọn parser dài hạn. |
| **`key_version`** | Integer lifecycle của legacy sender key cho `(conversation, owner)` trong v1/v2. | Không phải “crypto version”; forbidden trong v3 như tên counter chung | hiện trạng `docs/crypto.md`; migration contract RFC 006 | Chỉ giữ cho legacy sender-key context/AAD. Không dùng làm crypto epoch, bundle sequence, ratchet counter hay ICE epoch. |
| **crypto epoch** | Monotonic generation/floor của một encryption scope, trong agility hiện tại chủ yếu là `(conversation, owner)`/audience scope: khi epoch/floor advance thì không rollback. | Không gọi trần là “epoch” | RFC 006 | Dùng trong `PCAUD02`/suite-floor state. Không phải account key epoch, bundle seq, ratchet counter hay ICE epoch. Exact write semantics freeze ở implementation PR tương ứng. |
| **bundle_seq** | Sequence tăng đơn điệu của identity bundle đã publish cho một user; tăng khi bundle/capability/extension commitment thay đổi, kể cả nếu AIK không đổi. | RFC 004 draft gọi `key_epoch`; đó là alias, không dùng cho schema mới nếu gây nhầm | RFC 004 semantics; RFC 006 consumers | Dùng cho rollback detection/pinning `(user,bundle_seq,bundle_hash)`. Không đồng nhất với `account_key_epoch`. |
| **account_key_epoch** | Generation tăng đơn điệu của AIK/account-control key; chỉ đổi khi AIK rotate/reset theo ceremony. | `aik_epoch` là field alias trong cert/device statements | RFC 005 | `aik_epoch` trong device certificate là giá trị account_key_epoch tại thời điểm ký cert. Server reject stale epoch; client reject rollback. |
| **epoch** trần | Không có nghĩa chuẩn. | forbidden | RFC 002 | Mọi tài liệu/schema phải viết `bundle_seq`, `account_key_epoch`, `crypto_epoch`, `ice_epoch`, hoặc tên counter cụ thể khác. |

---

## 6. Audience/fingerprint terms

| Preferred term | Định nghĩa chuẩn | Aliases / deprecated | Owner | Implementation notes |
|---|---|---|---|---|
| **audience fingerprint** | Canonical fingerprint của expected logical audience cho legacy/agile sender-key write. Legacy format `PCAUD01`; agile format dự kiến `PCAUD02` bind conv/owner/key_version/crypto_epoch/suite_floor/members/parents/key-bundle hashes. | “audience hash” | RFC 006; hiện trạng migration 0054 | Dùng cho guarded write/TOCTOU protection ở user/audience level. Không đủ để chứng minh từng plaintext copy giống nhau. |
| **recipient-device fingerprint** | Canonical fingerprint của expected recipient-device envelope set cho DR v3, ví dụ conceptual `PCDEST01`: conv, sender device, crypto/envelope generation, sorted recipient device ids và logical audience users. | “device audience fingerprint” | RFC 003 | Guarded RPC dùng để insert logical message + per-device envelopes trong một transaction. Server enforce presence/shape của rows, không thể chứng minh ciphertext thật sự là cùng plaintext; honest-client limitation vẫn còn. |
| **public-key fingerprint** | Fingerprint kỹ thuật/legacy của một public key đơn lẻ, ví dụ canonical P-256 x/y hiện tại. | “mã bảo mật” nếu dùng cho pairwise safety number là sai | RFC 004/legacy docs | Không thay thế pairwise safety number vì không bind hai user IDs, bundle hashes và sequence. |
| **bundle hash** | SHA-256/canonical hash của identity bundle, cover extension commitment. | `identity_bundle_hash` là field alias chấp nhận được | RFC 004 | Pin hiện đại là `(user, bundle_seq, bundle_hash)`, không chỉ fingerprint public key. |

---

## 7. Ratchet state terms

| Preferred term | Định nghĩa chuẩn | Aliases / deprecated | Owner | Implementation notes |
|---|---|---|---|---|
| **Double Ratchet session** | Bidirectional per-device-pair protocol state giữa `(sender account/device, recipient account/device)`; không scoped theo conversation. | “ratchet session” | RFC 003 | Một session có thể carry envelopes của nhiều conversations giữa cùng hai devices. Conversation/message vẫn bind trong AAD từng envelope. |
| **session id (`sid`)** | Public derived identifier của DR session, dùng lookup/dedupe/routing local. | “session key id” là sai | RFC 003 | Không phải secret, không phải device id, không được suy ngược ra key material. |
| **root key (`RK`)** | Secret 32 bytes của root ratchet; cập nhật qua fresh DH ratchet để derive root key mới và chain key mới. | Không gọi “root identity key” | RFC 003 | Không backup/upload. Không liên quan đến AIK hay “root of trust”. |
| **sending chain key (`CKs`)** | Chain key hiện tại cho hướng gửi của local endpoint. | “send key” deprecated vì ambiguous với message key | RFC 003 | One-way HMAC ratchet; advance và persist theo journal semantics trước khi coi encrypt là committed. |
| **receiving chain key (`CKr`)** | Chain key hiện tại cho hướng nhận của local endpoint. | “receive key” deprecated | RFC 003 | Cùng hygiene như CKs; chain keys không nằm plaintext trong IndexedDB. |
| **message key (`MK`)** | One-time symmetric key derive từ chain key tại một counter để seal/open một message. | “message encryption key” chấp nhận được nếu context rõ | RFC 003 | Không persist lâu dài; xoá sau use. Không backup. |
| **skipped message key** | Message key được cache bounded để decrypt out-of-order message chưa tới. | “skipped key” là alias chấp nhận được | RFC 003 | Cache encrypted-at-rest, bounded, delete sau successful use/expiry. Không copy giữa devices và không backup. |
| **ratchet public key (`rpk`)** | Public ECDH ratchet key hiện tại trong header, dùng advance root ratchet. | “ratchet key” trần ambiguous | RFC 003 | Private counterpart là ratchet private key local; không backup/upload server. |
| **`Ns`, `Nr`, `PN`** | Send counter, receive counter và previous sending-chain length trong DR state/header. | Không gọi chung là `key_version` hay `epoch` | RFC 003 | Counter reuse là critical failure; implementation theo journal/reservation của RFC 003. |

---

## 8. Rollout/security policy terms

| Preferred term | Định nghĩa chuẩn | Aliases / deprecated | Owner | Implementation notes |
|---|---|---|---|---|
| **forward-only** | Device mới chỉ nhận/decrypt message từ sau thời điểm được thêm; không mặc định recover history v3 cũ và không có cloud plaintext/history backup. | “forward secrecy only” là sai nghĩa | D06/RFC 000; semantics RFC 003/005 | Đây là policy availability lịch sử, không phải định nghĩa của cryptographic forward secrecy. |
| **parent backfill** | Cơ chế bounded/explicit để parent hoặc late-approved audience nhận một phần history bằng cách authorized source device re-encrypt cho recipient devices mới. | “history backup”, “cloud backfill” là forbidden nếu gợi ý plaintext/cloud master copy | D07/RFC 000; implementation RFC 003 | Phải bounded theo count/time/scope, audited/explicit trong UI, re-encrypt client-side từ authorized device. Không áp dụng cho device mới của cùng user vì forward-only. |
| **explicit degraded** | Khi thiếu OPK, chỉ được bootstrap/send theo nhánh degraded sau xác nhận thủ công của user; trạng thái phải hiển thị rõ là downgrade. | “auto degraded”, “fallback silently” forbidden | D11/RFC 000; state machine RFC 003 | Không auto degraded. Confirmation phải được record trong session/policy state; replenish OPK và UX cảnh báo là bắt buộc. |
| **dual-read** | Reader hỗ trợ legacy v1/v2 và v3 trong migration window; ciphertext cũ đọc bằng parser/suite cũ, ciphertext mới theo policy hiện tại. | “backward-compatible write” là sai | RFC 006; rollout RFC 003/005/007 | Dual-read không bao hàm dual-write. Không fallback v1 khi v3 malformed/tampered. |
| **no dual-write** | Không ghi hai ciphertext khác nhau cho cùng một plaintext/logical message chỉ để phục vụ mixed-version audience. | “dual encryption” deprecated | RFC 006/003 | Ngoại lệ duy nhất là per-recipient envelope fan-out của cùng canonical plaintext trong v3; đó không phải dual-write legacy/v3. |
| **no silent downgrade** | Không tự động hạ suite/envelope/protocol/security floor sau khi đã nâng hoặc sau network/peer failure. | “graceful fallback” là forbidden nếu che giấu downgrade | RFC 000/006/007 | Server interference có thể gây failure/availability loss nhưng không được chuyển sang plaintext/legacy path. Mọi exception phải explicit, time-bounded và được approve riêng. |
| **legacy retirement / sunset** | Quyết định xoá read/write compatibility v1/v2 sau telemetry/deadline. | “cleanup” trần quá mơ hồ | D24/RFC 000 | Vẫn open; không implementation nào được giả định ngày/threshold. |

---

## 9. Transparency/verification terms

| Preferred term | Định nghĩa chuẩn | Aliases / deprecated | Owner | Implementation notes |
|---|---|---|---|---|
| **key-change statement** | Canonical signed statement khi publish identity bundle mới; bind user, `bundle_seq`, bundle hash, change_type, previous statement hash, nonce, signatures và recovery metadata nếu có. | “identity statement” chấp nhận được khi context rõ | RFC 004 | Rotation cần chữ ký key mới và key cũ khi còn key cũ. Genesis/migration/recovery là trust boundary và phải visible/auditable. |
| **statement hash** | SHA-256 canonical bytes của key-change statement/device attestation tương ứng. | — | RFC 004 | Link continuity/transparency leaf. Hash không thay thế verify chữ ký. |
| **transparency leaf** | Canonical append-only record trong Merkle transparency log cho identity key, device attestation hoặc legacy observation. | “log entry” chấp nhận được nếu không ambiguous | RFC 004 | Leaf canonicalization deterministic; leaf không nhúng plaintext/private key/device label free-text. |
| **checkpoint** | Canonical signed `{tree_size, root_hash, timestamp, log_id}` do checkpoint signing key của server ký sau commit. | “signed tree head” là alias concept nhưng không phải field name | RFC 004 | Checkpoint là evidence/anti-equivocation aid, **không phải root of trust**. Client không overwrite checkpoint lớn bằng checkpoint nhỏ. |
| **inclusion proof** | Merkle proof chứng minh một leaf nằm trong root của checkpoint/tree size cụ thể. | — | RFC 004 | Verify theo RFC 6962-style MTH; proof invalid/absent trong enforce mode → không trust key. |
| **consistency proof** | Proof chứng minh checkpoint mới là append-only extension của checkpoint cũ mà client đã lưu. | “append-only proof” chấp nhận được | RFC 004 | Chỉ chứng minh consistency trong cùng view; không tự phát hiện fork nếu không đối chiếu/gossip/witness. |
| **verification** | Local trust decision của user/device rằng một peer identity bundle tại `(bundle_seq,bundle_hash)` đã được xác minh. | “verified key” trần cần context | RFC 004 | Verification không tự sync giữa devices trong MVP; không ghi social verification graph vào transparency log. |
| **pairwise safety number** | Biểu diễn 60 số của digest canonical bind hai user IDs, hai identity bundle hashes và sequence tương ứng; hai máy cùng input phải hiển thị cùng số. | “safety number” là alias chấp nhận được; không gọi là public-key fingerprint | RFC 004 | QR scan là primary UX; 60-digit manual là fallback. Không coi screenshot qua chính kênh chat đang nghi MITM là xác minh mạnh. |
| **TOFU pin** | Trust-on-first-use local pin của key/bundle lần đầu thấy, trước khi verification ngoài băng. | “trust” trần forbidden | hiện trạng/RFC 004 | First-seen unverified không tương đương verified. Changed/recovery phải qua consent/verification flow. |

---

## 10. Call signaling terms

| Preferred term | Định nghĩa chuẩn | Aliases / deprecated | Owner | Implementation notes |
|---|---|---|---|---|
| **callsig-v1** | Protocol version 1 của encrypted call signaling: constant realtime event `call.signal`, outer `{v,iv,ct}`, inner strict plaintext schema, AES-256-GCM directional keys bind call/conversation/participants. | “call encryption v1” chấp nhận được nhưng không phải wire name | RFC 007 | Đây là protocol version độc lập, không phải envelope v3 message và không dùng conversation sender key. v1 ban đầu derive từ pairwise legacy identity ECDH nhưng vẫn phải đi qua trust pipeline. |
| **legacy callsig / callsig-v0** | Plaintext JSON signaling hiện tại với semantic event names và HMAC integrity. | “v0” là shorthand chấp nhận được trong migration docs | RFC 007 | Receive-only trong migration window; `required` mode drop cả khi HMAC đúng. |
| **ICE epoch (`ice_epoch`)** | Counter caller-owned trong một call, bắt đầu 1 và tăng mỗi caller ICE restart; answer/ICE bind vào epoch của offer tương ứng. | Không gọi là crypto epoch | RFC 007 | Chỉ scoped per-call. Lower-epoch stale signaling bị drop; counter này không liên quan bundle_seq/account_key_epoch/crypto_epoch. |
| **direct realtime hardened** | Kiến trúc D22: giữ client-to-client signaling trên Supabase Realtime trong milestone callsig-v1, nhưng harden bằng authorization/RLS, outer shape validation, lifecycle restriction, payload caps, durable rate-limit/rate-limit wrapper khả thi và log hygiene. | “direct realtime” trần chỉ là mô tả transport | D22/RFC 000; implementation RFC 007 | Không có nghĩa là server được trust plaintext: nội dung vẫn E2E encrypted. Server ingress là phương án tương lai/ngoài milestone đầu. |
| **per-call mode lock** | Một call sau khi accept v1 hợp lệ không quay lại legacy/mixed mode trong cùng call. | “mode pinning” | RFC 007 | Legacy interop quyết định trước setup/deployment policy, không adaptively sau network failure. |

---

## 11. Normative usage rules — không reuse cross-domain

1. **Không reuse private key cross-protocol.** Một EC private key không vừa ECDH vừa ECDSA. Legacy ECDH identity key không trở thành AIK/DSK/DAK.
2. **Không dùng legacy ECDH identity key cho session/envelope v3 mới.** Nó chỉ là compatibility artifact cho v1/v2.
3. **Không dùng conversation sender key cho call signaling.** Sender key có parent-oversight audience; callsig cần pairwise key riêng.
4. **Không backup ratchet/root/chain/message/skipped keys, private prekeys, DIK private keys, WebAuthn private keys, PRF outputs, KEKs, passphrases/recovery phrases.** Backup v3 chỉ chứa material RFC 005 cho phép.
5. **Không reuse `key_version` ngoài legacy sender-key lifecycle.** Không map nó thành crypto epoch, bundle seq, ratchet counter hay ICE epoch.
6. **Không dùng `epoch`, `key`, `identity key`, `device key`, hoặc `version` trần trong schema/API/docs mới.** Phải có qualifier: `bundle_seq`, `account_key_epoch`, `crypto_epoch`, `ice_epoch`, `key_version`, `envelope_version`, `backup_plaintext_version`, `AIK`, `DIK/DAK/DSK`.
7. **`bundle_seq` và `account_key_epoch` không interconvertible.** Bundle có thể thay đổi extension/capability mà AIK không rotate; AIK rotation thì bắt buộc bundle mới nhưng inverse không đúng.
8. **Suite ID immutable.** Không mutate primitive/encoding/security semantics của một suite đã release; sửa bất kỳ phần nào là suite ID mới. Không dùng lifecycle server flag để override local forbidden floor.
9. **Magic/domain strings không portable.** `PCENV03` chỉ cho envelope v3 substrate; `PCBACKUP03` chỉ cho backup v3; callsig-v1 có envelope/AAD riêng; DR KDF labels chỉ trong ratchet domain.
10. **Fingerprint types không thay thế nhau.** Public-key fingerprint, bundle hash, audience fingerprint, recipient-device fingerprint, pairwise safety number và transparency root hash là các object khác nhau.
11. **Transparency checkpoint không phải trust anchor.** Trust anchor người dùng là verified identity bundle/statement chain; checkpoint chỉ là evidence/audit aid.
12. **Không silent downgrade và không dual-write.** Mixed-mode/legacy interop phải là deployment policy tường minh, bounded và visible.
13. **Không plaintext/private key trong server, logs, telemetry, push payload, test snapshots, QR verification payload.** QR chỉ chứa public verification data tối thiểu.
14. **Không coi server enforce được plaintext correctness.** Guarded RPC/recipient-device fingerprint chỉ kiểm metadata/presence/shape; honest-client limitation của parent oversight vẫn phải documented.
15. **Không rename/reuse reserved acronyms:** `AIK`, `DIK`, `DAK`, `DSK`, `SPK`, `OPK`, `RK`, `CKs`, `CKr`, `MK`, `sid`, `rpk` có nghĩa cố định trong file này.

---

## 12. Open terms cố ý chưa define/freeze

Các mục sau chưa được implementation nào suy ra từ glossary này:

1. Numeric suite IDs cuối cùng và serialized registry snapshot; owner M0-PR1/RFC 006.
2. Exact mapping của DR header/session metadata vào `kind`/profile của envelope v3, gồm canonical field names và compatibility matrix; owner RFC 003 + M0-PR4/M2 vectors.
3. Exact wire field names cho `bundle_seq` trong key-change statement/identity bundle nếu khác draft hiện tại; phải freeze bằng canonical vectors trước implementation RFC 004.
4. Backup recovery phrase format: số từ, checksum, ngôn ngữ, entropy display/copy UX.
5. Bounds cụ thể của parent backfill: max messages, time window, scope selection, expiry và UX copy.
6. Legacy sunset timeline/threshold D24.
7. PQ timing và provider matrix cụ thể sau M0/M3.
8. External/public transparency witness, gossip channel và privacy/access policy chi tiết phase 2.
9. Verification sync giữa nhiều devices.
10. Exact local-content/local-state key derivation contract và encrypted history schema; owner RFC 005/RFC 003 implementation PRs.
11. Realtime payload limits, padding buckets cuối cùng, lifecycle grace và durable rate-limit mechanics cho direct realtime hardened.
12. Tên bảng/cột/migration cuối cùng; các schema trong RFC là logical contracts, không phải authorization để copy nguyên văn vào migration.

---

## 13. Amendment rule

Nếu implementation cần một term/field mới, PR phải:

1. đặt tên không trùng nghĩa đã reserve trong file này;
2. ghi owner RFC và domain sử dụng;
3. bổ sung glossary trước hoặc cùng PR spec/vector đầu tiên;
4. không đổi nghĩa term cũ bằng cách sửa implementation trước rồi update docs sau.
