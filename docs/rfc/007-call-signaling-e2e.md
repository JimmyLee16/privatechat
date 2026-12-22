# RFC 007 — End-to-end encrypted call signaling and metadata minimization

Status: Draft for GitHub issue #7
Scope: 1:1 WebRTC call signaling (`callsig:{callId}` + `user:{callee}` fallback)
Not in scope: implementing code in this RFC, group calls/SFU, solving the multi-device race tracker wholesale (issue #1)

---

## 1. Summary

Call media is already end-to-end encrypted by WebRTC/DTLS-SRTP, but the signaling plane is not. Today SDP and ICE candidates travel as plaintext JSON inside Supabase Realtime broadcast payloads. Integrity is provided only by an HMAC derived from the two account identity keys. This prevents passive tampering/forgery by a server that does not know the identity private keys, but it does not hide signaling contents, does not fully prevent stale replay across ICE epochs, and leaks detailed network/device metadata to the realtime/database operator.

This RFC defines `callsig-v1`: an AEAD envelope for all call control payloads. All sensitive fields move inside AES-256-GCM ciphertext. The realtime event name becomes constant (`call.signal`), outer payloads contain only protocol version, IV, ciphertext, and the minimum routing identifier needed for the transport. Call/conversation/participant/device/type/reason/SDP/ICE data are validated inside the decrypted plaintext and are cryptographically bound to the call context through AAD.

The first version uses the existing account identity ECDH keys, with strict use of the same peer-key trust rules as messaging. The key-provider interface and versioned envelope are deliberately compatible with a later per-device or messaging-key-based architecture. Importantly, conversation sender keys must **not** be reused directly for call signaling because child sender keys are intentionally shared with verified parents, while parents must not be able to read or participate in call signaling.

---

## 2. Current state and problem

### 2.1 Current wire format

Relevant implementation:

- `lib/call/signaling.ts:28-61` defines plaintext `CallSignal` fields: `type`, `call_id`, `conv_id`, `from`, `to`, `dev`, `accepted_dev`, `sdp`, `media`, `candidate`, `reason`, `mac`.
- `lib/call/signaling.ts:146-173` sends the whole object as the realtime broadcast payload, with the signal type also used as the event name (`call.offer`, `call.answer`, ...).
- `lib/call/use-call.ts:661-678` sends the full offer SDP both on `callsig:{callId}` and again in the `user:{callee}` fallback ping.
- `lib/crypto/signal-hmac.ts:23-61` derives `HKDF-SHA256(ECDH(my_private, peer_public), salt=conv_id, info="signal")` and uses it only as an HMAC key.
- `lib/call/use-call.ts:273-285` signs the plaintext payload; `lib/call/use-call.ts:378-388` drops unsigned/bad-MAC input.

### 2.2 Plaintext metadata exposed today

The realtime service, anyone able to read `realtime.messages`, and server logs/crash diagnostics that capture payloads can observe:

1. **SDP offer/answer contents**, including:
   - DTLS certificate fingerprint (`a=fingerprint`);
   - ICE ufrag/password;
   - codec/capability list, extensions, bandwidth and media constraints;
   - bundled host/srflx/prflx/relay candidates;
   - local/private IP addresses and ports when not mDNS-masked;
   - public reflexive IP/port once candidates are included;
   - browser/WebRTC implementation details and approximate version.
2. **Trickled ICE candidates**, including IP literals, ports, candidate type, foundation, transport, priority, and related address fields.
3. **Signal type and call state** through event names (`offer`, `answer`, `ice`, `decline`, `hangup`, `ping`).
4. **Device identifiers and arbitration data** (`dev`, `accepted_dev`), call/conversation/user UUIDs, media mode, decline/hangup reasons.
5. **Timing, size, count, retry pattern, topic membership, and connection metadata** — some of this remains even after encryption; see §8.

### 2.3 Integrity is not confidentiality, and replay protection is incomplete

HMAC gives authenticity/integrity only if the peer identity public key is authentic. It does not hide plaintext. The audit also notes missing replay/epoch protection: stale SDP/ICE can remain valid within the same call after an ICE restart because the current payload has no authenticated epoch/generation semantics (`docs/security-performance-audit-2026-11-18.md:168`).

There is an additional key-trust dependency in current code: `use-call.ts` fetches `identity_public_key` directly from `profiles` before deriving the HMAC key. It does not obviously pass through the messaging trust pipeline (`observePeerPublicKey` / `assertPeerSendTrusted`). E2E encryption would have the same limitation unless key trust is explicitly part of the implementation.

---

## 3. Goals

G1. **Confidential signaling content.** Server/realtime operators must not be able to read SDP, ICE candidates, device arbitration fields, decline reasons, or signal type from payloads.

G2. **Authenticated encryption.** Tampering, recontextualization across calls/conversations/participants, and use of the wrong direction key must fail closed.

G3. **Call-scoped replay/epoch resistance.** Signals are bound to `call_id`, `conv_id`, participant roles, transport direction, message id, and ICE epoch. Lower-epoch SDP/ICE after restart must be dropped.

G4. **Minimal outer metadata.** Use a constant event name and remove all nonessential routing fields from the outer payload. Pad ciphertext into size buckets where practical.

G5. **No regression in call reliability.** Preserve offer retry, inbox fallback ping, answer-loss recovery, ICE restart, busy/quiet/disabled decline, and multi-device answer arbitration.

G6. **Parental oversight boundary preserved.** Parents may read call-log metadata according to existing product policy, but must not become signaling participants and must not be able to decrypt signaling merely because they can unwrap a child sender key.

G7. **Incremental migration.** New code can coexist with legacy clients during a bounded rollout, without silent cryptographic downgrade in final/required mode.

G8. **Future key architecture compatibility.** The envelope must allow replacement of the initial pairwise identity-key provider with per-device keys or a future messaging key ratchet without another wire-format break.

---

## 4. Non-goals

N1. Hide the existence, timing, duration, or participants of a call from the server. `call_logs` intentionally stores this metadata.

N2. Hide network metadata from STUN/TURN providers or the realtime transport provider.

N3. Solve all multi-device race semantics. Issue #1 owns that work. This RFC only defines interactions and constraints.

N4. Provide forward secrecy, post-compromise security, or a Noise/double-ratchet protocol in v1. Static account identity keys remain a known limitation.

N5. Provide cryptographic non-repudiation or strong per-device authentication. ECDH-derived symmetric keys cannot prove which individual device of an account created a message.

N6. Group calls, SFU keying, SFrame/insertable streams, or media-layer changes.

N7. Key transparency / out-of-band safety-number verification. Existing TOFU/pin/changed-key behavior is a dependency, not a replacement for that roadmap item.

---

## 5. Threat model

### In scope

- Passive server/database/realtime operator reading or logging broadcast payloads.
- Active server/network adversary reordering, dropping, delaying, replaying, or attempting to modify signaling.
- Authenticated users who are not call participants attempting to join/write signaling topics or spam a user inbox.
- A parent-monitor attempting to turn call metadata access into signaling access.
- Accidental plaintext leakage through fallback paths, retries, logs, or mixed protocol versions.

### Partially in scope / residual risk

- **Identity-key substitution by an active server.** The server controls delivery of `profiles.identity_public_key`. Existing TOFU pinning and changed-key blocking reduce this after first use, but first-contact substitution remains a residual risk until key transparency/out-of-band verification exists. Calls must enforce the same trust state as messaging; they must not silently fetch and trust a changed key.
- **Malicious call participant.** The peer is an intended recipient and can decrypt/reveal signaling. Because v1 uses symmetric keys, either participant can compute both directional keys; role authentication is enforced by validation/state machine but is not cryptographic proof of role. This is acceptable for the server-E2E goal but must be documented.
- **Endpoint compromise or modified client.** Out of scope; such an attacker can already access plaintext and keys.

### Out of scope

- Compromised device keystore/process memory.
- Traffic analysis by ISPs, STUN/TURN operators, or hosting providers.
- Availability attacks. A malicious server can always drop signaling; the design must not convert that into a confidentiality downgrade.

---

## 6. `callsig-v1` encrypted envelope

### 6.1 Wire payload

All versions use one constant realtime event name:

```text
event = "call.signal"
```

Outer JSON payload:

```ts
interface CallSignalEnvelopeV1 {
  v: 1;                 // callsig protocol version
  iv: string;           // base64url, exactly 12 random bytes
  ct: string;           // base64url AES-GCM ciphertext || tag
}
```

No `type`, `sdp`, `candidate`, `from`, `to`, `dev`, `conv_id`, `media`, or `reason` appears outside `ct`.

The call id is already present in the `callsig:{callId}` topic. For the inbox fallback (`user:{callee}`), the transport still needs a call identifier so the receiver can cross-check `call_logs` before doing crypto work. Two options are allowed during implementation:

1. Preferred: include `call_id` as a separate outer routing field **only on the inbox transport**, not on `callsig` where it is redundant:
   ```ts
   interface CallSignalInboxEnvelopeV1 extends CallSignalEnvelopeV1 {
     call_id: string;
   }
   ```
2. If implementation simplicity is preferred, include outer `call_id` on both transports. This adds little exposure because the call id is already visible in the topic and in `call_logs`, but the preferred form documents the minimization principle.

`call_id` is an opaque UUID already visible to the server as realtime topic/database key; it is not considered secret content metadata.

### 6.2 Inner plaintext

The decrypted plaintext is canonical JSON matching a strict schema:

```ts
interface CallSignalPlaintextV1 {
  v: 1;
  msg_id: string;       // random 128-bit id, stable for retransmission of same semantic signal
  seq: number;          // per-sending-device monotonically increasing diagnostic sequence
  ice_epoch: number;    // 1 for initial offer, +1 for each caller ICE restart
  type:
    | "offer"
    | "answer"
    | "ice"
    | "hangup"
    | "decline"
    | "ping"
    | "incoming";
  call_id: string;
  conv_id: string;
  from: string;          // account UUID, must match the call role for direction
  to: string;            // account UUID
  dev?: string;          // sender device id, capped length/charset
  accepted_dev?: string;
  sdp?: string;
  media?: "audio" | "video";
  candidate?: RTCIceCandidateInit;
  reason?:
    | "hangup"
    | "declined"
    | "busy"
    | "disabled"
    | "missed"
    | "failed"
    | "quiet"
    | "answered_elsewhere"
    | "declined_elsewhere"
    | "unsupported_signaling";
  pad?: string;          // optional size-bucket padding; stripped/ignored semantically
}
```

The semantic content intentionally mirrors the existing signal model so the call-state machine does not need a redesign. `incoming` is used when the same encrypted offer envelope is transported through the user inbox fallback.

Implementation limits:

- `msg_id`: base64url 16 bytes.
- `seq`, `ice_epoch`: safe positive integers.
- `dev`, `accepted_dev`: max 64 chars, ASCII alphanumeric/dash/underscore.
- `sdp`: initially max 32 KiB after UTF-8 encoding; exact cap revisited after production measurements.
- `candidate`: strict object validation; no unknown oversized nested data.
- total decrypted JSON: max 40 KiB for v1 unless measurements require otherwise.
- unknown fields: reject in control messages; ignore only explicit forward-compatible extension fields if a later RFC defines them.

### 6.3 Key derivation for v1

Roles come from the server-authoritative `call_logs` row:

```text
caller = call_logs.caller_id
callee = call_logs.callee_id
```

Both sides independently derive the same pairwise secret because ECDH is symmetric:

```text
shared = ECDH(caller_identity_private, callee_identity_public)
       = ECDH(callee_identity_private, caller_identity_public)
```

Per-direction AES-256-GCM keys:

```text
salt = UTF8(call_id)

info(caller→callee) =
  "privatechat/callsig-v1\n" +
  "conv=" + conv_id + "\n" +
  "from=caller:" + caller_uuid + "\n" +
  "to=callee:" + callee_uuid

info(callee→caller) =
  "privatechat/callsig-v1\n" +
  "conv=" + conv_id + "\n" +
  "from=callee:" + callee_uuid + "\n" +
  "to=caller:" + caller_uuid

direction_key = HKDF-SHA256(shared, salt, info) → AES-256-GCM
```

Notes:

- `conv_id`, participant UUIDs, and role labels are part of the KDF context, not plaintext outer metadata.
- Separate direction labels prevent trivial reflection of a ciphertext back to its sender as a valid opposite-direction message.
- The key is scoped by `call_id`; copying ciphertext to another call topic must fail.
- Implementations may cache the two keys for the active call only and must wipe them on call teardown/lock.

### 6.4 AAD

AES-GCM `additionalData` is UTF-8 canonical text:

```text
privatechat/callsig-aad-v1
call=<lowercase call uuid>
conv=<lowercase conversation uuid>
dir=caller_to_callee | callee_to_caller
```

`v`, `iv`, and ciphertext integrity are inherently protected by AES-GCM. The inner plaintext repeats context fields so receivers can validate semantic consistency after decryption, but the AAD means a ciphertext cannot be transplanted even if inner validation is bypassed by a future bug.

### 6.5 Encryption and padding

For each new logical signal:

1. Build plaintext without `pad`.
2. Assign/use stable `msg_id` and the sender's next `seq`.
3. Encode canonical JSON.
4. Optionally append `pad` until the plaintext reaches the smallest bucket that fits:
   `512, 1024, 2048, 4096, 8192, 16384, 32768, 40960` bytes.
5. Generate a fresh random 12-byte IV for every encryption, including retransmissions.
6. Encrypt using the direction key and AAD.
7. Send constant event `call.signal` with outer envelope.

Padding is mandatory for control messages and ICE candidates where the bucket overhead is small. If an SDP exceeds the maximum bucket, the call must fail rather than sending an unpadded oversized custom shape; the cap can only be changed after measuring real bundled-SDP sizes and realtime payload limits. Padding reduces exact type inference but does not hide timing/count/volume; see §8.

Retransmission of the same logical offer/answer keeps the same `msg_id` and `seq` but may use a fresh IV. New semantic signals always use new ids/sequence values.

### 6.6 Decryption and validation order

For `callsig:{callId}`:

1. Parse outer shape before allocating large objects: `v===1`, IV exactly 12 bytes, ciphertext length within cap.
2. Load/confirm the active call role and conversation. For inbox transport, first cross-check a real ringing `call_logs` row exactly as current `onInboxSignal` does.
3. Try the expected peer-to-me direction key. For a same-account sibling message, try the same-account direction key second. At most two AEAD attempts per envelope.
4. Reject on AEAD failure.
5. Parse and strictly validate plaintext.
6. Require context equality:
   - inner `call_id` equals the topic/call row id;
   - inner `conv_id` equals the row conversation;
   - `(from,to)` equals `(caller,callee)` for `caller_to_callee` or `(callee,caller)` for the reverse;
   - type/reason/media are whitelisted.
7. Apply replay/epoch rules (§6.7).
8. Only then pass SDP/ICE/control semantics to the call engine.

The receiver must lock protocol mode per call. Once any valid v1 envelope is accepted for a call, legacy plaintext signaling for that call is ignored except during explicitly configured migration behavior. A valid legacy offer in a legacy-only call does not authorize later plaintext injection in a v1 call.

### 6.7 Replay and ICE epoch rules

`ice_epoch` is owned by the caller:

- initial offer: `ice_epoch=1`;
- every successful caller-initiated ICE restart increments it by 1;
- answer and trickled ICE use the epoch of the offer they belong to;
- callee rejects offer/answer/ICE with epoch lower than the newest accepted epoch;
- callee never accepts a higher epoch from `ice`/`answer`; a higher epoch may only be introduced by a valid caller `offer`;
- caller rejects answers for non-current epochs.

Additional replay defenses:

- Maintain a bounded per-call cache of accepted `(direction, dev, msg_id)` values (suggested 256 entries or 10 minutes).
- Exact retransmissions may reach the idempotent recovery logic when needed (for example duplicate offer causes answer resend), but must never apply the same SDP/ICE mutation twice.
- Replays across a different call, conversation, direction, or participant set fail through KDF/AAD even if ciphertext is copied.
- Replays after call teardown are irrelevant because keys/state are wiped and no active call exists; they must not recreate a call by themselves.
- `seq` is audited and useful for diagnostics, but strict global ordering is not required because realtime broadcast intentionally has loss/reordering and offer/answer retransmission is part of the protocol. Implementations may maintain a sliding window if it does not break recovery behavior.

This design is not perfect forward replay prevention against a malicious peer, but it closes the practical server replay/recontextualization cases and the stale-ICE-restart issue.

---

## 7. Key-provider abstraction and future compatibility

Implement key access behind a small interface rather than scattering identity-key derivation through the call engine:

```ts
interface CallSignalKeyProvider {
  version: 1;
  keyFor(args: {
    callId: string;
    convId: string;
    callerId: string;
    calleeId: string;
    direction: "caller_to_callee" | "callee_to_caller";
  }): Promise<CryptoKey>;
}
```

`v1` uses pairwise account identity ECDH. Later versions can add:

- per-device identity keys and per-recipient key wraps;
- a ratcheted/noise-like call key;
- a dedicated pairwise conversation key.

Do **not** use the existing conversation sender key as the v1 call key. Sender keys are deliberately wrapped for an audience that can include a child owner's parents (`docs/crypto.md:48-85`). That is correct for supervised message reading but violates the call boundary: migration `0048` explicitly prevents parent-monitor participation in `callsig`. A dedicated pairwise key keeps the two security models distinct.

Identity public keys used for derivation must pass the same trust checks as message encryption. Changed peer keys fail closed; first-seen keys follow existing TOFU policy. If product decides calls require stricter verified pins than messages, that should be a separate explicit policy decision because it may block first calls between newly connected users.

---

## 8. Metadata that necessarily remains visible

Encrypted signaling is not metadata-free calling. The following remains visible to infrastructure operators or providers.

### Supabase/API/realtime

- authenticated account connections and their timestamps;
- `call_logs` rows: conversation id, caller/callee UUIDs, media (`audio|video`), status, start/answer/end timestamps;
- realtime topic names (`callsig:<uuid>`, `user:<uuid>`), join/leave timing, message count, timing, approximate encrypted size, retry cadence;
- inbox target user id and call id needed for routing/cross-check;
- `/api/messages/notify` call notifications and their delivery state;
- `/api/call/ice` requests, authentication identity, rate-limit data, server logs/IP metadata;
- errors, connection state, and operational telemetry if logged.

### Network/STUN/TURN providers

- source IP address, ports, protocol, timing, bandwidth and call duration;
- reflexive/relay candidates by the nature of connectivity establishment;
- whether media is likely audio/video from traffic shape, even if `media` were hidden.

### Residual inference even with padding

- call state machine timing (offer retry cadence, answer timing, hangup timing);
- number of ICE candidates/network interfaces approximately;
- message direction inferred from connection/account that writes;
- size bucket and traffic volume.

The realistic objective is therefore: **hide signaling contents and fine-grained type/device/network data from the application database/realtime layer**, while documenting that call existence, participant-level metadata, timing, and transport network metadata remain visible.

Potential future minimizations outside this RFC:

- remove plaintext `media` from `call_logs` or store it only encrypted in signaling;
- opaque rotating call aliases instead of database UUID topics;
- server-mediated signaling ingress that strips client IP before realtime fanout;
- shorter retention of realtime broadcast logs;
- relaying all media through TURN or an SFU to reduce peer-IP exposure (at the cost of centralizing traffic metadata).

---

## 9. Multi-device interactions

Issue #1 remains the owner of the complete multi-device race design. This RFC imposes the following constraints.

1. **All devices of one account can derive the same v1 key** because the current identity private key is synchronized through account backup. This preserves current sibling-device behavior.
2. `dev` and `accepted_dev` move inside ciphertext. They remain application-level hints, not cryptographic device authentication.
3. The encrypted payload must retain enough information for existing arbitration:
   - sibling `answer` while ringing → `answered_elsewhere`;
   - sibling decline → `declined_elsewhere`;
   - caller broadcast with `accepted_dev` → loser teardown;
   - late joiner `ping` → caller resends arbitration.
4. Because all sibling devices share the account key, a malicious or buggy sibling can inject state. This is already within account trust but becomes important when designing per-device keys.
5. Replay caches and sequence counters must be keyed by `(direction, dev)` rather than account alone, while tolerating missing/legacy device ids during migration.
6. In a future per-device-key design, the initial offer must be decryptable by every eligible callee device, or the server/client must fan out per-device wraps. Otherwise only one device would ring or be able to process early ICE.
7. Outer constant event names remove the server's ability to see answer/decline races, but do not alter the client-visible race semantics.

---

## 10. Authorization, abuse, and rate limiting

### 10.1 Preserve existing authorization boundaries

Current database policies are the correct baseline:

- `call_logs` insert binds caller, callee, DM membership, approval state, and `calls_enabled` (`0048_call_authorization.sql:35-62`).
- `callsig` select/insert is restricted to caller/callee and excludes parent monitors (`0048_call_authorization.sql:69-100`).
- `user:{uid}` receive is owner-only, but insert is broader: any conversation peer may write (`0009_realtime_user.sql:30-37`). Therefore inbox signals must continue to cross-check a real ringing call row before decryption/presentation.

Encryption must never cause these checks to be bypassed or deferred until after expensive SDP processing.

### 10.2 Additional abuse controls

Because the server can no longer inspect signal type, enforcement shifts to outer-shape, authorization, lifecycle, and rate/volume controls:

1. **Outer shape validation.** Reject malformed version/IV/ciphertext lengths as early as possible client-side. Server-side realtime policies should validate coarse payload size and required fields if Supabase policy capabilities permit.
2. **Payload caps.** Start with a 32 KiB ciphertext target / 40 KiB decrypted absolute cap. Measure bundled SDP sizes before finalizing. Excess → call failure, never silent truncation.
3. **Per-call signal rate.** Suggested starting point: 240 envelopes per participant per call per minute, with a smaller sustained limit after the first minute. ICE bursts can be tens of messages; exact values need measurements.
4. **Inbox ping rate.** Much lower, e.g. 20 per actor-target pair per minute, because it is fallback signaling and a spam vector.
5. **Call creation rate.** Add/verify a durable limit on ringing-row creation per caller and per callee target; otherwise call metadata/push abuse remains even with encrypted payloads.
6. **TURN credential route.** Keep `/api/call/ice` authentication and existing 30/minute limit (`app/api/call/ice/route.ts:191-198`); consider tighter per-user rather than per-IP accounting.
7. **Lifecycle restriction.** Realtime insert should ideally be allowed only while the call is `ringing` or `answered` with `ended_at is null`, plus a short grace window for terminal hangup delivery. This reduces use of old call topics as covert channels. Implementation must be tested carefully so a final hangup/decline is not blocked by a status update race.
8. **Costly-work ordering.** Shape/call-row authorization checks precede AEAD; AEAD precedes SDP parsing/application; SDP/ICE application is bounded by counts and sizes.
9. **Log hygiene.** Never log inner SDP/candidate/user/device payload. Existing candidate-type-only diagnostic practice should be retained. Production logs may include envelope size, call id, direction-independent type only after local decryption if needed, but not network contents.

A durable database-backed limiter already exists (`consume_rate_limit` / `rate_limit_buckets`, migration `0049`). Realtime insert policies cannot necessarily call the current service-role-only function directly; implementation should either create a tightly scoped security-definer wrapper or route signaling through an authenticated server ingress. The choice is an open implementation question (§14). Do not weaken `realtime_callsig_insert` merely to make rate limiting easier.

---

## 11. Migration and backward compatibility

### 11.1 Legacy protocol definition

Legacy/v0 means the current shape:

- event name is the semantic type (`call.offer`, `call.answer`, ...);
- payload fields are plaintext;
- `mac` is HMAC-SHA256 over canonical JSON using `lib/crypto/signal-hmac.ts`.

### 11.2 Receiver compatibility

New clients implement a dual parser:

```text
if event == "call.signal" and payload.v == 1 → encrypted/v1 parser
else if event starts with "call." and payload.mac exists → legacy parser
else drop
```

The legacy parser remains fail-closed exactly as today. Dual parsing is receive-only compatibility; it does not mean plaintext is sent when encrypted mode is required.

### 11.3 Rollout modes

Use an explicit deployment/build flag plus remote kill switch if available:

1. `off` — current behavior only.
2. `receive` — accept v1 and v0, send v0. This ships first and is safe.
3. `prefer-v1` — send v1 for new calls; receive both. No automatic plaintext retry after a valid v1 call starts. A legacy peer may fail to answer and the caller receives the existing missed/failed UX.
4. `required` — send and accept only v1; legacy plaintext is dropped. This is the final mode.

An optional temporary `legacy-fallback` mode may be useful for a small family deployment, but it is cryptographically dangerous: an active server can drop encrypted packets to force plaintext. If implemented at all, fallback must be deployment-explicit, time-bounded, clearly logged in diagnostics, and never part of `required` mode.

### 11.4 Why no silent automatic downgrade

If a caller retransmits plaintext after the server drops encrypted signaling, encryption provides little protection against an active malicious server. Therefore:

- v1 retransmissions remain v1;
- mixed-mode calls are prohibited once a v1 mode is established;
- legacy interoperability is decided before call setup/deployment policy, not adaptively after network failure;
- server interference may cause call failure (availability loss) but must not expose plaintext.

### 11.5 PWA rollout reality

Because clients can hold stale service-worker bundles, hard-cutting to `required` can strand calls involving old devices. Recommended rollout:

1. Ship `receive` to all users.
2. Wait until update telemetry or manual verification shows active family devices are on the new build.
3. Enable `prefer-v1`.
4. After a defined migration window and device QA, enable `required` and remove/ignore v0 send paths.
5. Keep v0 receive only as long as needed, then delete it in a cleanup PR.

A capability table/field can be added later, but capability data is server-controlled and must not be used as a security-critical downgrade oracle. It may improve UX by explaining “update the other device” before a call.

---

## 12. Implementation phases (small PRs)

Each PR should be independently reviewable and keep `npm run build`, `npm run lint`, and `npx tsc --noEmit` clean.

### PR 1 — pure crypto module + test vectors

- Add `lib/crypto/call-signaling.ts` with:
  - key derivation;
  - envelope encrypt/decrypt;
  - strict outer/inner validators;
  - AAD construction;
  - padding buckets.
- Add a smoke script similar to `scripts/smoke-engines.ts`.
- No call-engine behavior change.

### PR 2 — trust integration and key provider

- Add key-provider abstraction.
- Route peer public-key use through existing pin/trust helpers (`observePeerPublicKey`, `assertPeerSendTrusted`) or document any intentional difference.
- Add tests for changed-key rejection.
- Still no wire behavior change.

### PR 3 — dual parser and mode state

- Add envelope detection/dual parsing in `lib/call/signaling.ts`.
- Add per-call `signalingMode` state and mixed-mode rejection.
- Receive/decrypt v1 but continue sending legacy in `receive` mode.
- Add fixtures for inbox fallback and callsig transport.

### PR 4 — v1 send path behind `prefer-v1`

- Encrypt offer/answer/ICE/decline/hangup/ping/incoming.
- Use constant `call.signal` event.
- Ensure retransmission and ICE-epoch semantics.
- Preserve sibling-device arbitration and recovery logic.
- Gate with explicit runtime/build configuration.

### PR 5 — hardening and abuse controls

- Outer-size caps, bounded decrypt work, candidate/SDP limits.
- Client log scrubbing audit.
- Realtime lifecycle/shape policy migration if feasible.
- Durable rate-limit wrapper or server ingress decision.
- SQL negative tests for authorization.

### PR 6 — padding and measurements

- Enable size buckets after measuring real SDP/candidate payload sizes and realtime limits.
- Add telemetry counters that record sizes/result codes, not contents.

### PR 7 — rollout/cleanup

- Move deployment through `receive` → `prefer-v1` → `required`.
- Remove legacy send path first, then legacy receive path after the migration window.
- Update `docs/crypto.md`, `docs/db-schema.md`, and operational runbooks in their own documentation PR.

---

## 13. Acceptance criteria and tests

### 13.1 Cryptographic unit tests

- ECDH/HKDF key derivation agrees on both sides and differs by direction/call/conversation.
- Encrypt/decrypt roundtrip succeeds for every control type.
- One-bit ciphertext tamper rejects.
- Wrong call id, conversation id, direction, participant id, or key rejects.
- IV is random per encryption; re-encrypting the same plaintext does not produce identical ciphertext.
- Malformed outer shape, malformed base64url, wrong IV length, oversize ciphertext reject before AEAD.
- Malformed inner schema, unknown enum, invalid ids, oversize SDP/candidate/device strings reject after decrypt without reaching WebRTC.
- AAD test vectors are stable cross-platform.

### 13.2 Protocol/state-machine tests

- Initial offer uses `ice_epoch=1`; answer/ICE bind to that epoch.
- ICE restart increments epoch; lower-epoch offer/answer/candidates are dropped.
- Duplicate offer retransmission can trigger idempotent answer resend but does not reapply remote SDP incorrectly.
- Replayed ciphertext copied to another call/topic fails.
- Legacy and v1 mixed in one call are rejected after mode lock.
- `required` mode drops legacy plaintext even if correctly HMAC-signed.

### 13.3 Wire metadata tests

Using a mock realtime sender or integration test, assert outbound payloads/events contain:

- constant `call.signal` event only;
- no `a=ice-ufrag`, `a=fingerprint`, `a=candidate`, `typ host`, SDP blob, IP literals, device id, decline reason, `from`, `to`, or `conv_id` in outer JSON;
- no full offer duplicated in plaintext through the inbox fallback.

### 13.4 Multi-device regression tests

- Two callee devices ring and both can decrypt the incoming offer.
- One answers; loser converges to `answered_elsewhere`.
- One declines; siblings converge to `declined_elsewhere` as currently designed.
- Late-joining callee device receives arbitration after encrypted ping.
- ICE restart while sibling devices are online does not accept stale lower-epoch candidates.

### 13.5 Authorization/negative tests

SQL or integration tests must show:

- non-participant cannot select/insert `callsig`;
- parent-monitor cannot select/insert `callsig` even when able to read `call_logs`;
- pending approval conversation cannot create/join call signaling;
- forged inbox envelope without matching ringing `call_logs` row is dropped before decrypt/presenting UI;
- terminal/ended-call lifecycle restrictions, if implemented, do not block final hangup delivery.

### 13.6 Abuse/performance tests

- oversize payload rejected without large allocation or SDP parse;
- decrypt failure cost bounded; repeated junk envelopes do not trigger media permission prompts or ring UI;
- rate limiter trips at configured thresholds without locking out legitimate ICE bursts;
- encryption/decryption overhead is negligible compared with network/media setup;
- padded sizes fit realtime broadcast limits on desktop Chrome, Android Chrome, iOS Safari/PWA.

### 13.7 Manual browser QA

- audio and video calls in both directions;
- app foreground/background/locked states;
- network switch causing ICE restart;
- stale PWA bundle vs updated bundle behavior in each migration mode;
- quiet hours, calls disabled, busy, decline, missed call, hangup;
- production build with TURN credentials, not STUN-only fallback.

---

## 14. Open questions

1. **Realtime payload limit and retention.** What exact maximum broadcast payload does the current Supabase plan enforce, and how long are broadcast payloads/logs retained? This affects padding buckets and the SDP cap.
2. **Server-side realtime rate limiting.** Can realtime RLS safely invoke a scoped durable rate-limit function without performance/lock problems, or should all signaling ingress move to `/api/call/signal` and fan out service-side? Moving ingress improves validation/rate control but adds latency and another failure path.
3. **Lifecycle race.** What exact grace period permits terminal decline/hangup after a `call_logs` status update while still preventing old topics becoming covert channels?
4. **Padding cost.** Are bundled SDP offers small enough for fixed buckets on all supported browsers? Should large offers switch to trickle-first plus a small encrypted “offer descriptor”, or is bundling required for current reliability?
5. **Capability discovery.** Do we need a persisted client-capability field for UX (“peer must update”)? It must not become a downgrade oracle.
6. **Forward secrecy.** Should the next protocol version use ephemeral ECDH/Noise-style handshakes or per-device keys? How does that interact with synchronized account identity backups and multiple ringing devices?
7. **Strong device authentication.** Can future device keys make `dev`/`accepted_dev` cryptographic rather than self-asserted, and does issue #1 require that?
8. **Call-log minimization.** Does product require plaintext `media` in `call_logs`, or can a later migration store only neutral call metadata while keeping parental oversight expectations?
9. **Legacy retirement.** What date/telemetry threshold is acceptable before `required` mode, given PWA update latency and family devices that are rarely opened?
10. **TURN privacy tradeoff.** Should all media be relayed to reduce peer-IP exposure despite cost and central metadata concentration? This is separate from signaling encryption but affects the overall privacy story.

---

## 15. Decision requested

Approve `callsig-v1` as the migration target with:

- AES-256-GCM encrypted envelopes;
- pairwise identity-ECDH directional keys;
- constant realtime event names;
- context-bound AAD and ICE epochs;
- no automatic plaintext downgrade;
- dedicated call keys rather than conversation sender keys;
- the small-PR rollout in §12.

The main implementation decision still needed before PR 5 is whether to harden direct realtime inserts in place or introduce an authenticated server signaling ingress for validation and durable rate limiting.
