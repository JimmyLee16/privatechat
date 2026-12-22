# Implementation Roadmap — crypto/protocol hardening milestone plan

**Status:** Approved direction, chưa implementation
**Input decisions:** `docs/rfc/000-decision-matrix.md` — baseline đã approve, user choices D06/D07/D11/D22 đã chốt
**Source RFCs:** `003-forward-secrecy`, `004-key-transparency`, `005-key-backup-recovery`, `006-crypto-agility-pq`, `007-call-signaling-e2e`
**Mục tiêu:** biến các RFC thành small-PR roadmap có dependency rõ ràng, tránh conflict khi nhiều người/subagent làm song song.

---

## 1. Ràng buộc đã chốt phải giữ trong mọi PR

1. Không silent downgrade.
2. Dual-read legacy v1/v2; không dual-write ciphertext.
3. Backup v3 không chứa ratchet state/message keys/private prekeys.
4. Device mới **forward-only** về lịch sử cá nhân.
5. Parent backfill được chấp nhận nhưng phải bounded, explicit và re-encrypt từ authorized device.
6. Missing one-time prekeys không auto degraded; chỉ **explicit degraded** sau user confirmation.
7. Call signaling milestone đầu dùng **direct realtime hardened**, không server ingress.
8. Không plaintext/private key trong logs, telemetry, push payload, server errors, test snapshots.
9. Không merge thẳng vào `master/main`; branch nhỏ + PR riêng.
10. Mọi implementation PR phải sạch `npx tsc --noEmit`, `npm run lint`, `npm run build` và smoke liên quan.

---

## 2. Chiến lược milestone

Không implement “toàn bộ forward secrecy” trong một PR. Thứ tự an toàn là:

1. **M0 — Spec freeze + crypto-agility substrate**: registry, test vectors, parser, no behavior change.
2. **M1 — Device/account security substrate**: schema device/AIK/backup v3/device cert, chưa đổi message send path.
3. **M2 — Prekey/session/ratchet core**: pure crypto state machines và vectors, chưa production activation.
4. **M3 — Messaging integration behind flag**: envelope/device fanout, local encrypted state, send/receive integration internal-only.
5. **M4 — Backup/device UX + migration**: settings UX, enrollment/revocation/provisioning.
6. **M5 — Verification/transparency MVP**: safety number QR, key-change statements, transparency log.
7. **M6 — Call signaling v1**: encrypted call signaling trên direct realtime hardened path.
8. **M7 — rollout/cutover/cleanup**: cohort activation, monitoring, legacy retirement decision.

M7 mới là lúc quyết chi tiết sunset/telemetry; D24 vẫn open.

---

## 3. M0 — Spec freeze + crypto-agility substrate

Mục tiêu: tạo nền versioning/test vectors mà không thay đổi runtime behavior.

| PR | Branch gợi ý | Scope | File ownership chính | Depends | Done khi |
|---|---|---|---|---|---|
| M0-PR0 | `crypto/m0-glossary` | Freeze glossary/version terms: AIK, device key, envelope v3, backup v3, crypto epoch, bundle_seq | `docs/rfc/002-glossary.md`, decision matrix cross-links | — | Không còn nghĩa trùng/khác nhau giữa RFCs |
| M0-PR1 | `crypto/m0-suite-registry` | Immutable algorithm-suite registry/types/provider interfaces; mô tả `PC-C1` hiện trạng | `lib/crypto/suites/**` mới | M0-PR0 | Snapshot registry pass; không đụng send path |
| M0-PR2 | `crypto/m0-legacy-vectors` | Capture frozen vectors v1/v2 message/keywrap/backup | `test-vectors/crypto/**` mới, `scripts/smoke-crypto-vectors.ts` mới | M0-PR1 | v1/v2 fixtures decrypt/parse đúng; tamper reject |
| M0-PR3 | `crypto/m0-provider-refactor` | Provider abstraction no-op refactor cho P-256/HKDF/AES-GCM hiện tại | `lib/crypto/providers/**`, small edits `lib/crypto/{audience,message,sender-key}.ts` | M0-PR2 | Byte-for-byte compatibility vectors pass |
| M0-PR4 | `crypto/m0-envelope-v3` | Strict envelope v3 encode/decode helpers, header canonicalization, nonce/AAD binding | `lib/crypto/envelope-v3.ts`, vectors/tests | M0-PR3 | Golden bytes exact; malformed/tamper/unknown suite fail-closed |
| M0-PR5 | `crypto/m0-ci-smoke` | Test runner/documentation cho vector workflow bằng `tsx`, không thêm framework nặng nếu chưa cần | `scripts/smoke-crypto-*.ts`, `package.json` scripts nếu cần | M0-PR2/M0-PR4 | Một command chạy toàn bộ crypto vectors |

**Không làm trong M0:** schema migration production, thay đổi send/read behavior, thêm dependency PQ/X25519.

---

## 4. M1 — Device/account security substrate

Mục tiêu: có mô hình account/device/backup mới nhưng chưa enforce trong message path.

| PR | Branch gợi ý | Scope | File ownership chính | Depends | Done khi |
|---|---|---|---|---|---|
| M1-PR1 | `crypto/m1-security-schema` | Additive schema cho account security state, devices, device certs, backup v3 metadata, prekeys placeholders nếu chắc shape | `supabase/migrations/0059_*` trở đi, `scripts/qa/**` | M0-PR0 | SQL negative/positive tests pass; additive/backward compatible |
| M1-PR2 | `crypto/m1-backup-v3-primitives` | v3 backup payload schema/parser, AAD, validation deny ratchet-shaped keys | `lib/keys/backup-v3.ts`, vectors | M0-PR4 | Roundtrip/tamper tests; ratchet/session fields rejected |
| M1-PR3 | `crypto/m1-device-cert-primitives` | ECDSA helpers, canonical device certificate sign/verify, golden vectors | `lib/crypto/device-cert.ts`, vectors | M0-PR4 | Cert positive/negative vectors pass |
| M1-PR4 | `crypto/m1-backup-api` | Backup status/create/activate/fetch/delete APIs, durable rate limits, no-store | `app/api/keys/**`, `lib/keys/**` | M1-PR1/M1-PR2 | Owner-only/service-only tests; no secret logging |
| M1-PR5 | `crypto/m1-device-rpc` | First-device registration/list/revocation RPCs behind flag, no enforcement | `supabase/migrations/*`, `lib/keys/devices.ts` | M1-PR1/M1-PR3 | Concurrent revoke/bootstrap tx tests pass |
| M1-PR6 | `crypto/m1-migration-shadow` | Shadow migration path v2→v3 sau unlock; không xoá legacy, không publish enforcement | unlock/key backup client paths, feature flags | M1-PR4 | Legacy unlock unchanged; v3 backup create/verify internal-only |

**Conflict rule:** schema migration numbering chỉ một owner tại một thời điểm. Không cho hai agent/branch cùng tạo migration mới song song nếu chưa reserve số.

---

## 5. M2 — Prekey/session/ratchet core

Mục tiêu: implement crypto protocol core dạng pure/testable trước khi chạm app UI/network.

| PR | Branch gợi ý | Scope | File ownership chính | Depends | Done khi |
|---|---|---|---|---|---|
| M2-PR1 | `crypto/m2-prekey-schema` | Signed/one-time prekey tables, RPC claim atomic, RLS | `supabase/migrations/*`, SQL QA | M1-PR1 | Concurrent claim single-winner test pass |
| M2-PR2 | `crypto/m2-prekey-client` | Batch upload/replenish/fetch/claim client module, no send integration | `lib/crypto/prekeys.ts` mới | M2-PR1 | Exhaustion/replenish/degraded policy hooks explicit |
| M2-PR3 | `crypto/m2-x3dh-core` | X3DH-like bootstrap, bundle verification, pin integration hooks, simultaneous-session canonical resolution | `lib/crypto/x3dh.ts`, vectors | M1-PR3/M2-PR2 | TV-X3DH vectors exact; wrong signature/key reject |
| M2-PR4 | `crypto/m2-double-ratchet-core` | Pure Double Ratchet state machine: root/chain keys, skipped keys, counters, out-of-order | `lib/crypto/ratchet/**` mới | M2-PR3 | TV-DR vectors exact; rollback/counter reuse tests pass |
| M2-PR5 | `crypto/m2-local-state` | Encrypted Dexie state schema/journal/lock semantics for ratchet state | `lib/crypto/local-state.ts`, Dexie schema paths | M2-PR4 | Crash/counter reservation simulation pass |
| M2-PR6 | `crypto/m2-policy-explicit-degraded` | Explicit degraded confirmation model khi hết OPK; state machine only, no production UX | `lib/crypto/policy.ts`, UX copy draft | M2-PR2 | Không auto degraded; confirmation recorded in session state |

**Không làm trong M2:** production send path, parent backfill, realtime activation.

---

## 6. M3 — Messaging integration behind internal flag

Mục tiêu: nối ratchet vào message send/receive cho internal test accounts only.

| PR | Branch gợi ý | Scope | File ownership chính | Depends | Done khi |
|---|---|---|---|---|---|
| M3-PR1 | `crypto/m3-envelope-schema` | `message_device_envelopes`, guarded recipient-device fingerprint/RPC, parser routing v3 | `supabase/migrations/*`, `lib/db/**`, `lib/crypto/message-v3.ts` | M2-PR4 | RLS/negative tests pass; v3 parser fail-closed |
| M3-PR2 | `crypto/m3-recipient-resolution` | Recipient-device computation, own-device copies, parent audience resolution, revoked-device exclusion | `lib/crypto/recipients.ts` | M3-PR1/M1-PR5 | Child/parent/group recipient matrix tests pass |
| M3-PR3 | `crypto/m3-send-path-flag` | Fan-out encryption and own-copy write behind internal flag | `lib/db/outbox.ts`, `lib/stores/chat.ts` narrow edits | M3-PR2 | Internal test accounts roundtrip only |
| M3-PR4 | `crypto/m3-receive-path-flag` | Receive/decrypt/render mixed v1/v2/v3 transcript, duplicate/loss handling | `lib/hooks/use-messages.ts`, message render narrow edits | M3-PR3 | Mixed transcript tests pass |
| M3-PR5 | `crypto/m3-parent-backfill` | Bounded explicit parent backfill re-encrypt flow from authorized device | `lib/crypto/backfill.ts`, parent UX/API narrow paths | M3-PR3 | Scope/audit/TTL tests pass; no cloud plaintext backup |
| M3-PR6 | `crypto/m3-loss-recovery` | Resend/reset/control channel, LockedBubble UX, retry backoff | message UI/control crypto paths | M3-PR4 | Out-of-order/gap/resend acceptance tests pass |

**Parent backfill implementation constraints từ user decision D07:**

- chỉ authorized source device có thể re-encrypt;
- phải bounded theo count/time/scope được product approve;
- phải explicit/audited trong UI;
- không đưa plaintext history lên server/cloud backup;
- không áp dụng cho device mới của cùng user vì D06 đã chọn forward-only.

---

## 7. M4 — Backup/device UX + migration

| PR | Scope | Depends | Done khi |
|---|---|---|---|
| M4-PR1 | Settings recovery-factor UX: backup status, generated recovery phrase, rotate/delete factors | M1-PR6 | User hiểu v3 backup boundary; legacy copy rõ ràng |
| M4-PR2 | Device list/labels/revoke UX + security notification metadata-only | M1-PR5 | Revocation idempotent; last-channel guard correct |
| M4-PR3 | Device-to-device provisioning QR/SAS ceremony | M1-PR5/M2 core interfaces | Replay/expiry/SAS mismatch rejected |
| M4-PR4 | Migration wave UX: update required/re-verify notices, no silent downgrade | M3 integration | Legacy/v3 mixed cohort behavior correct |

---

## 8. M5 — Verification/transparency MVP

Theo RFC #4, nhưng sau khi device/AIK glossary đã ổn.

| PR | Scope | Depends | Done khi |
|---|---|---|---|
| M5-PR1 | Identity signing/canonicalization primitives + vectors | M0/M1 | Canonical bundle/statement vectors pass |
| M5-PR2 | Additive transparency schema shadow mode | M1 schema | Append-only/RLS negative tests pass |
| M5-PR3 | Publish/prepare routes + client publish migration behind flag | M1/M5-PR2 | Legacy migration publishes signed statement correctly |
| M5-PR4 | Peer pin integration + rollback/unverifiable blocking | M5-PR3 | Changed-key/rollback tests pass |
| M5-PR5 | QR safety-number verification UX | M5-PR4 | QR/manual mismatch/verify flows pass |
| M5-PR6 | Proof verification/checkpoint cache | M5-PR2/M5-PR4 | Inclusion/consistency/rollback tests pass |
| M5-PR7 | Enforcement rollout | M5-PR6 | Shadow→enforce without breaking legacy read path |

---

## 9. M6 — Encrypted call signaling v1

Theo user decision D22: direct realtime hardened, không server ingress milestone đầu.

| PR | Scope | Depends | Done khi |
|---|---|---|---|
| M6-PR1 | Pure `lib/crypto/call-signaling.ts`, key derivation, envelope validators, AAD, padding helpers | M0 envelope substrate | Crypto vectors pass |
| M6-PR2 | Trust/key-provider integration reuse pin/trust helpers | M5 interfaces nếu có; otherwise current pin helpers | Changed-key rejection tests pass |
| M6-PR3 | Dual parser + per-call mode lock | M6-PR1 | Mixed legacy/v1 rejected after lock |
| M6-PR4 | Send encrypted v1 behind `prefer-v1` flag | M6-PR3 | Outer realtime payload contains no SDP/ICE/device/reason plaintext |
| M6-PR5 | Direct realtime hardening: caps/RLS/validation/rate limiting/log scrubbing | M6-PR4 | SQL negative + abuse tests pass |
| M6-PR6 | Padding measurements/enable buckets | M6-PR4/M6-PR5 | Fits realtime limits; no payload content telemetry |
| M6-PR7 | Rollout `receive`→`prefer-v1`→`required` | M6 acceptance | No plaintext fallback in required mode |

---

## 10. Parallelization plan không conflict

Có thể chia nhiều agent/dev làm song song nếu tuân thủ ownership sau:

| Track | Có thể song song? | Ownership | Không được đụng nếu không phải track |
|---|---|---|---|
| A. Crypto primitives/vectors | Có | `lib/crypto/suites/**`, `lib/crypto/envelope-v3.ts`, `lib/crypto/ratchet/**`, `test-vectors/**`, `scripts/smoke-crypto-*.ts` | UI, migrations, API routes |
| B. SQL/schema/RLS | Có nhưng chỉ 1 owner migration numbering | `supabase/migrations/**`, `scripts/qa/**` | client crypto logic |
| C. Backup/device APIs | Có sau M1 schema | `app/api/keys/**`, `lib/keys/**`, settings UX | message send path |
| D. Message integration | Không nên song song với crypto core chưa stable | `lib/db/outbox.ts`, `lib/stores/chat.ts`, `lib/hooks/use-messages.ts`, `lib/crypto/message-v3.ts` | backup UX, schema numbering |
| E. Verification/transparency | Có sau M1 interfaces | `lib/crypto/transparency/**`, key publish routes, chat info UX | ratchet core internals |
| F. Call signaling | Có sau M0/M5 interfaces | `lib/crypto/call-signaling.ts`, `lib/call/**` | message ratchet files |
| G. Documentation/specs | Có | `docs/**` | production runtime code |

### File hotspots không được chia song song

Các file sau rất dễ conflict; mọi thay đổi phải qua owner/branch nhỏ và rebase thường xuyên:

- `lib/crypto/message.ts`
- `lib/crypto/sender-key.ts`
- `lib/crypto/audience.ts`
- `lib/db/outbox.ts`
- `lib/stores/chat.ts`
- `lib/hooks/use-messages.ts`
- `package.json` / `package-lock.json`
- migration numbering trong `supabase/migrations/`

---

## 11. Definition of done cho mọi implementation PR

Mỗi PR phải có:

1. Mô tả rõ thuộc milestone/PR nào trong roadmap.
2. Không vượt scope file ownership.
3. Tests/vectors/smoke scripts liên quan.
4. `npx tsc --noEmit` sạch.
5. `npm run lint` sạch.
6. `npm run build` sạch.
7. Nếu đụng game engines: `npx tsx scripts/smoke-engines.ts`.
8. Nếu đụng SQL: SQL negative tests hoặc ghi rõ chưa apply production.
9. Không plaintext/key material trong logs/test output.
10. Không thêm dependency mới nếu chưa có decision record riêng.

---

## 12. Public release workflow cho từng PR

1. Implement và review trong development tree trước khi release.
2. Chạy verification đầy đủ cho scope của PR.
3. Tạo public change set chỉ gồm các file thuộc scope PR; không kèm internal notes, secrets, local paths hoặc private operational details.
4. Verify build/test trong public clone trên branch riêng.
5. Review diff thủ công trước khi push.
6. PR public dùng `Refs #N` cho partial hoặc `Closes #N` chỉ khi đủ acceptance criteria issue.

Không bypass review/copy thủ công các file ngoài scope trừ khi maintainer approve diff cụ thể.

---

## 13. Batch implementation đầu tiên nên chạy

Batch 1 chỉ nên gồm các PR no-runtime-risk:

1. M0-PR0 glossary
2. M0-PR1 suite registry types
3. M0-PR2 legacy vectors + smoke runner skeleton

Ba PR này có thể chuẩn bị song song nếu ownership tách:

- Agent/dev A: glossary/docs
- Agent/dev B: suite registry types
- Agent/dev C: vector fixtures/smoke runner

Không ai đụng `message.ts`, `sender-key.ts`, migrations hay package dependencies trong batch này.

Sau batch 1 merge/review xong mới chạy batch 2:

1. M0-PR3 provider no-op refactor
2. M0-PR4 envelope v3 helpers/vectors
3. M1-PR1 additive security schema — chỉ sau khi reserve migration number

---

## 14. Open items vẫn chưa chốt

1. **D24 legacy sunset:** telemetry-based hay date-based, và threshold cụ thể.
2. **PQ timing:** defer hoàn toàn sau M3 hay bắt đầu provider research document song song sau M0.
3. **Backfill bounds chi tiết:** max messages/time window/UX copy cho parent backfill.
4. **Generated recovery phrase format:** số từ/checksum/language/copy hiển thị.
5. **Transparency public witness:** phase 2 hay defer vô thời hạn.

Các open items này không chặn batch 1.
