# Decision Matrix — RFC 003–007 crypto/protocol hardening

**Status:** Baseline implementation direction đã được user approve; còn D24 legacy sunset và PQ timing là open
**Scope:** quyết định xuyên suốt các RFC `#3` forward secrecy, `#4` key verification/transparency, `#5` backup/recovery, `#6` crypto-agility/PQ path, `#7` encrypted call signaling.
**Không phải:** wire spec cuối, cam kết implementation, hoặc quyết định public/private release.

## User decisions đã chốt — 2026-12-22

| ID | User choice | Implementation constraint bắt buộc |
|---|---|---|
| D06 | **Forward-only** cho device mới | Không cloud history backup mặc định; device mới chỉ đọc message sau thời điểm được thêm, trừ khi có proposal riêng được approve |
| D07 | **Parent backfill** | Parent/late-approved audience có thể nhận backfill, nhưng phải thiết kế bounded/re-encrypt từ authorized device; không được biến thành cloud plaintext/history backup |
| D11 | **Explicit degraded** khi hết one-time prekeys | Không auto degraded; user phải xác nhận thủ công và UI phải label rõ security downgrade |
| D22 | **Direct realtime** cho call signaling | Harden direct realtime path bằng RLS/validation/durable rate-limit tối đa; không chuyển sang server ingress trong milestone `callsig-v1` |
| Baseline còn lại | **Approved** cho D00–D05, D08–D10, D12–D21 | Dùng recommended defaults trong matrix làm hướng implementation ban đầu; vẫn phải review từng PR trước khi merge |


Mục tiêu của file này là gom các open questions trùng nhau thành một bảng quyết định duy nhất, tránh tình trạng mỗi RFC tự chọn một hướng rồi xung đột khi implement.

---

## 1. Cách đọc

### Priority

- **P0 — blocker:** phải quyết trước khi viết schema/types/crypto primitives implementation.
- **P1 — trước beta rollout:** có thể bắt đầu code skeleton nhưng phải quyết trước khi bật migration/write path.
- **P2 — hardening:** có thể defer sau milestone đầu, nhưng phải ghi rõ trong threat model.
- **P3 — policy/product:** quyết định lâu dài, không nên chặn MVP nếu đã có default an toàn.

### Recommendation status

- **Recommended default:** hướng mình khuyến nghị nếu user không có yêu cầu khác.
- **Needs explicit choice:** trade-off lớn về product/privacy; không nên âm thầm chọn.
- **Defer:** không nên quyết vội cho tới khi milestone trước đó xong.

---

## 2. Executive summary — baseline khuyến nghị

Nếu bạn muốn một baseline mặc định, mình khuyến nghị:

1. **Message protocol:** pairwise X3DH-like bootstrap + Double Ratchet fan-out theo từng recipient device; không nhảy thẳng lên full MLS ở phase đầu.
2. **Device model:** account có một AIK/account-control identity; mỗi device có device key riêng và device certificate; không còn dùng chung một ECDH identity cho mọi thiết bị.
3. **Cipher implementation đầu tiên:** `pc-dr-p256-v1` bằng WebCrypto P-256; defer X25519/PQ dependency cho phase sau.
4. **Crypto envelope:** approve envelope v3 + immutable suite registry + dual-read, không dual-write.
5. **Backup:** backup v3 chỉ chứa account-control/AIK và minimal compatibility material; **không backup ratchet state/message keys** như một master backup.
6. **History khi sang device mới:** user đã chọn **forward-only**; device mới không nhận lại lịch sử cũ và không có cloud plaintext/history backup mặc định.
7. **Parent oversight:** user đã chọn **parent backfill** cho late-approved audience; implementation phải bounded và re-encrypt từ authorized device, không biến thành cloud plaintext/history backup.
8. **Verification/transparency:** QR verification là primary UX; transparency log authenticated-only cho MVP; external witness là phase 2.
9. **Rollout:** dual-read v1/v2, write v3 theo conversation/account readiness; không silent downgrade. Mixed legacy bị block hoặc yêu cầu update thay vì hạ crypto floor.
10. **Call signaling:** `callsig-v1` AEAD là migration target; user đã chọn **direct realtime**, do đó harden RLS/validation/durable rate-limit trên realtime path thay vì server ingress trong milestone đầu.
11. **PQ:** chưa thêm PQ dependency trong milestone đầu; crypto-agility phải xong trước, sau đó approve provider matrix riêng.

---

## 3. Matrix quyết định P0 — blocker trước implementation

| ID | Quyết định | RFC liên quan | Options chính | Recommended default | Vì sao quan trọng |
|---|---|---|---|---|---|
| D00 | Freeze thuật ngữ/version xuyên RFC | #3/#4/#5/#6 | Một glossary chung vs mỗi RFC tự định nghĩa | **Glossary chung trước implementation** | Tránh xung đột “v3”, AIK/signing key, `epoch`, `bundle_seq`, backup container và envelope version |
| D01 | Kiến trúc message protocol | #3, ảnh hưởng #5/#6 | Pairwise X3DH+Double Ratchet fan-out / group sender-key cải tiến / full MLS | **Pairwise X3DH+DR fan-out** | Quyết định schema, session state, envelope, multi-device, oversight và migration. Full MLS quá lớn cho phase đầu |
| D02 | Device/account key hierarchy | #3/#4/#5 | Một identity key cho account / per-device keys + AIK | **Per-device keys + AIK account-control** | Không thiết kế được prekey/revocation/backup nếu chưa chốt device model |
| D03 | Initial cipher suite/dependency | #3/#5/#6 | P-256 WebCrypto trước / X25519 ngay / libsodium/noble dependency | **`pc-dr-p256-v1` trước; defer X25519 dependency** | Tránh dependency audit sớm; vẫn đạt cải thiện FS/PCS lớn so với hiện trạng |
| D04 | Crypto-agility envelope v3 | #6, interface #3/#7 | Strict sorted JSON + raw AAD / JCS ngay / schema visible nhiều hơn | **Strict sorted JSON + raw header bytes trong AAD** | Cần freeze trước khi viết parser/test vectors; JCS có thể là interoperability phase sau |
| D05 | Backup boundary trong ratchet era | #5, constraint #3 | Backup AIK/control only / backup ratchet keys / backup plaintext history | **Backup AIK/control only; ratchet/message keys không nằm trong backup mặc định** | Quyết định blast radius của backup và khả năng forward secrecy |
| D06 | History availability vs forward secrecy | #3/#5 | Forward-only / device-to-device transfer / encrypted cloud history backup | **USER CHOSE: forward-only** | Đây là conflict nền tảng: càng dễ recover history càng làm giảm giá trị FS |
| D07 | Parent oversight/late-audience backfill | #3/#5 | Cryptographic parent copy + backfill / forward-only sau approve / client-side reporting | **USER CHOSE: parent backfill, bounded/re-encrypt only** | Quyết định product promise về giám sát và mức độ FS thật |
| D08 | Device-add authorization | #3/#5 | Backup/passkey đủ / existing-device approval bắt buộc / hybrid | **Hybrid: device-to-device preferred; backup/passkey là recovery khi mất hết device** | Giảm rủi ro stolen backup nhưng tránh lockout hoàn toàn |
| D09 | Activation/write policy v3 | #3/#6 | Fallback v2 / block khi mixed legacy / conversation readiness | **Dual-read; write v3 chỉ khi readiness đủ; không silent downgrade** | Nếu không chốt sớm sẽ tạo downgrade path rất khó sửa sau |
| D10 | Verification/trust dependency tối thiểu | #3/#4/#6 | TOFU hiện tại đủ cho MVP / bắt buộc transparency+verification trước rollout | **Không block #3 hoàn toàn, nhưng phải freeze interface với #4** | Nếu chờ toàn bộ transparency thì #3 chậm; nếu bỏ qua interface thì sau phải breaking migration |

---

## 4. Matrix quyết định P1 — phải quyết trước beta/write rollout

| ID | Quyết định | RFC liên quan | Options chính | Recommended default | Trade-off |
|---|---|---|---|---|---|
| D11 | Missing one-time prekeys | #3 | Block gửi / degraded DH1..DH3 / explicit user override | **USER CHOSE: explicit degraded** | Không auto degraded; user phải xác nhận thủ công và UI phải label rõ security downgrade |
| D12 | Device revocation semantics | #3/#5 | Immediate forward-only / grace period / revoke cả history local | **Immediate forward-only; envelope đã deliver trước đó vẫn là local-data policy** | Grace giúp UX nhưng kéo dài compromise window |
| D13 | Legacy migration trust | #3/#4 | Accept TOFU continuity / force re-verify / parent-assisted migration | **Một wave re-verify rõ ràng sau migration; QR primary** | Legacy ECDH key không sign được, nên không thể chứng minh continuity hoàn hảo |
| D14 | Verification UX | #4 | QR / 60-digit manual / shorter manual fallback | **QR primary; 60-digit fallback ban đầu** | Trẻ 8–13 khó dùng 60 digits, nhưng rút ngắn phải label rõ security tradeoff |
| D15 | Verification sync across devices | #4/#5 | Sync trust decisions / verify per device / encrypted trust sync | **Defer; ban đầu verify per-device hoặc explicit transfer** | Sync tiện nhưng có thể làm server hoặc attacker lan trust decision sai |
| D16 | Transparency log access | #4 | Public anonymous / authenticated-only / family-scoped | **Authenticated-only MVP** | Public auditability tốt hơn nhưng lộ metadata/key-churn nhiều hơn |
| D17 | Checkpoint signing key operations | #4 | Env / Supabase Vault / KMS | **Vault/KMS, không hard-code env trong client** | Env đơn giản nhưng incident response và rotation kém |
| D18 | Audience floor/crypto metadata trong DB | #6/#9 | Server-visible suite/epoch / opaque client-only | **Tối thiểu cần cho guarded write/index; không expose hơn mức cần thiết** | Nhiều metadata giúp enforce nhưng làm metadata minimization xấu đi |
| D19 | Backup recovery phrase UX | #5 | Custom passphrase / generated recovery phrase / cả hai | **Generated high-entropy phrase là hướng chính; phase out passphrase-first** | Custom phrase thân thiện nhưng entropy thường yếu |
| D20 | Family guardian recovery | #5/#4 | Approval-only / guardian decrypt capability / secret sharing | **Approval-only cho phase đầu; guardian decrypt/secret sharing defer** | Nếu guardian decrypt được thì có thể phá FS/privacy của child |
| D21 | Account recovery conflict | #5/#4 | Newest AIK wins / oldest backup wins / manual recovery ceremony | **Manual/out-of-band recovery ceremony; không auto-resolve** | Attacker rotate trước là kịch bản thật; auto-rule dễ bị abuse |
| D22 | Call ingress architecture | #7 | Harden direct realtime / authenticated server ingress `/api/call/signal` | **USER CHOSE: direct realtime** | Harden RLS/validation/durable rate-limit trên realtime path; không chuyển server ingress trong milestone `callsig-v1` |
| D23 | Capability discovery | #3/#6/#7 | Persist capability / derive từ key bundle / không expose | **Chỉ capability trong authenticated/pinned key bundle; không tạo downgrade oracle riêng** | UX cần biết peer outdated nhưng attacker có thể lạm dụng capability strip |
| D24 | Legacy retirement timeline | #5/#6/#7 | Date-based / telemetry-based / indefinite dual-read | **Telemetry-based + deadline thông báo trước** | PWA/family devices có thể lâu không mở; sunset quá nhanh gây lockout |

---

## 5. Matrix quyết định P2/P3 — có thể defer nhưng phải ghi threat model

| ID | Quyết định | RFC liên quan | Recommended default hiện tại | Ghi chú |
|---|---|---|---|---|
| D25 | Prekey/device metadata retention | #3/#4 | Tối thiểu cần debug/audit; không giữ revoked devices/prekeys lâu | Cần chính sách retention riêng |
| D26 | Resend/disappearing/outbox plaintext TTL | #3 | Không auto-resend disappearing/deleted; plaintext outbox TTL ngắn và fail-closed | Cần UX khi peer offline lâu |
| D27 | Group equivocation consistency | #3/#4 | Defer full consistency proof; ghi residual risk | Pairwise fanout giảm nhưng không xoá malicious sender equivocation |
| D28 | Ordering/reorder detection metadata | #3 | Dùng ratchet metadata hiện có; không thêm Lamport/sequence phức tạp trong v1 | Không thể ngăn server withhold, chỉ detect một phần |
| D29 | External transparency witness | #4 | Phase 2 | Có thể publish checkpoint hash ra GitHub Pages/object storage độc lập sau |
| D30 | Device attestation frequency/seen metadata | #4 | Không ghi `seen` trong v1 | Tránh biến transparency log thành presence tracker |
| D31 | Account deletion vs append-only transparency | #4/#5 | Pseudonymize entries nếu khả thi; document tension | Append-only và quyền xoá dữ liệu trẻ em xung đột nhất định |
| D32 | Realtime payload limit/padding bucket | #7 | Measure trước rồi chọn bucket; tránh padding cố định tốn kém nếu không cần | Phụ thuộc Supabase plan/browser SDP size |
| D33 | Terminal-signal grace period | #7 | Ngắn, bounded, gắn ICE epoch và call status | Tránh topic cũ thành covert channel |
| D34 | Call-log minimization | #7/#9 | Giữ metadata hiện cần cho product; evaluate bỏ plaintext `media` sau | Parent oversight/product analytics quyết định |
| D35 | TURN relay-all privacy mode | #7 | Không mặc định relay-all; có thể là privacy mode optional | Relay giảm peer-IP exposure nhưng tốn chi phí và tập trung metadata |
| D36 | Device labels/audit metadata | #5/#4 | User-visible device labels có thể plaintext nếu user đặt; tránh IP/UA trừ khi cần security audit | Cần rõ trong privacy policy UX |
| D37 | PQ provider/dependency approval | #6/#3 | Không thêm pure-TS/WASM PQ cho milestone đầu | Native WebCrypto/provider matrix phải được approve riêng |
| D38 | CNSA/compliance profile | #6 | Không làm trừ khi có deployment đặc biệt | Nếu cần phải là suite ID riêng, không mutate suite cũ |
| D39 | Full MLS re-evaluation | #3 | Re-evaluate sau khi pairwise DR ổn định | Không đóng door, nhưng không block phase 1 |
| D40 | X25519 migration | #3/#6/#5 | Sau khi device/prekey model ổn định và browser support/dependency được approve | Không nên migrate hai lần wire format vì vội |

---

## 6. Conflicts cần hiểu rõ trước khi chọn

### 6.1 Forward secrecy vs backup/history recovery

Không thể vừa có **forward secrecy mạnh** vừa có **một backup master key mở lại toàn bộ lịch sử**. Nếu backup chứa ratchet/message keys hoặc plaintext history thì kẻ tấn công chiếm backup vẫn đọc được quá khứ. Vì vậy D05/D06 là quyết định product-security lớn nhất.

Baseline khuyến nghị: backup giúp recover **account/device identity và quyền truy cập tương lai**, không phải toàn bộ lịch sử ciphertext.

### 6.2 Parent oversight vs end-to-end confidentiality

Nếu parent là cryptographic audience của child thì parent có thể decrypt content theo design. Khi thêm forward secrecy/per-device keys, quyền đó phải được mô hình lại. Late-approved parent nếu được backfill sẽ yêu cầu một device giữ plaintext/history lâu hơn — làm giảm FS.

User decision: parent backfill được chấp nhận cho late-approved audience, nhưng phải bounded, explicit và re-encrypt từ authorized device. Quyết định này có nghĩa threat model phải ghi rõ: một số plaintext/history vẫn được giữ đủ lâu trên device nguồn để phục vụ backfill, nên forward secrecy không còn là strict tuyệt đối cho các message được backfill.

### 6.3 Transparency/auditability vs metadata minimization

Transparency log giúp phát hiện key substitution nhưng tạo dữ liệu append-only về key changes/device lifecycle. Càng public càng audit tốt, càng lộ metadata. Vì vậy D16/D29/D31 cần phối hợp issue `#9` metadata minimization.

### 6.4 Availability vs anti-downgrade

Family users cần app “luôn gửi được”. Nhưng fallback v2/classical/degraded prekey đều có thể bị server lợi dụng để ép downgrade. Một lần chọn availability trước security sẽ tạo attack path lâu dài.

Baseline sau user decision: không silent/auto downgrade. Với missing one-time prekeys, chỉ cho phép **explicit degraded** sau xác nhận thủ công; các downgrade path khác vẫn phải block hoặc hiển thị yêu cầu update/recover rõ ràng.

---

## 7. Dependency order nếu approve baseline

Thứ tự implementation nên là:

1. **D00 glossary/version alignment** — chốt AIK, device key, envelope v3, backup v3, crypto epoch, bundle sequence.
2. **D04 crypto-agility substrate** — suite registry/parser/test vectors, dual-read validation.
3. **D02 device model** — schema per-device, AIK/device certificate, device lifecycle.
4. **D01+D03 ratchet protocol skeleton** — pairwise X3DH/Double Ratchet với `pc-dr-p256-v1`.
5. **D05+D08 backup/device enrollment** — backup v3 control-only + device-to-device provisioning.
6. **D09 migration policy** — dual-read/write readiness/no downgrade.
7. **D13–D17 key verification/transparency MVP** — QR flow + transparency log minimal.
8. **D22 call signaling migration** — sau khi key-provider interface ổn định.
9. **D37 PQ provider review** — chỉ sau khi agility/ratchet ổn.

---

## 8. Decision sheet cho user

Có thể trả lời nhanh theo mẫu:

```text
D06: forward-only                [USER CHOSE 2026-12-22]
D07: parent backfill             [USER CHOSE 2026-12-22]
D11: explicit degraded           [USER CHOSE 2026-12-22]
D22: direct realtime hardened    [USER CHOSE 2026-12-22]
D24: sunset sau N tháng / telemetry-based    [OPEN]
PQ: defer / research-now                     [OPEN]
Baseline còn lại D00–D05, D08–D10, D12–D21  [APPROVED 2026-12-22]
```

Nếu bạn approve baseline mà không chỉnh gì, mình sẽ coi các mục **Recommended default** chưa bị user override là hướng implement ban đầu, còn các mục `Needs explicit choice` vẫn phải confirm trước PR tương ứng.

---

## 9. Source mapping

File này tổng hợp các open questions/decision requests từ:

- `docs/rfc/003-forward-secrecy.md` §18–19
- `docs/rfc/004-key-transparency.md` §16–17
- `docs/rfc/005-key-backup-recovery.md` §15–16
- `docs/rfc/006-crypto-agility-pq.md` §14–15
- `docs/rfc/007-call-signaling-e2e.md` §14–15
