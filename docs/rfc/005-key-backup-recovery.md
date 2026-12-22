# RFC 005 — Key backup/recovery redesign for ratchet-era multi-device

Status: Draft
Issue: GitHub #5
Audience: crypto, backend, client, product/security reviewers
Scope: design only; this RFC does not implement code.
Related drafts: RFC 003 (forward secrecy/ratchet), RFC 004 (identity verification/key transparency), RFC 006 (crypto agility/PQ). Version numbers in this document are backup-format versions and are independent from identity-bundle or message-envelope versions in those RFCs.

## 1. Summary

PrivateChat currently backs up the static identity private key (`ECDH P-256`) in per-factor AES-GCM wrapped blobs. That design is acceptable for the current MVP only because the messaging layer itself depends on that static identity. It must not be carried unchanged into a forward-secret ratchet/multi-device design: one backed-up private key would remain a permanent master key for large amounts of past and future ciphertext.

The redesign recommended here separates:

1. **Account control/recovery** — a long-lived, versioned Account Identity Key (AIK) used to certify devices and authorize recovery operations.
2. **Per-device messaging identity** — non-exportable Device Identity Keys (DIKs) and ratchet/prekey material generated on each device.
3. **Message confidentiality** — ratchet session state, chain keys, skipped-message keys, and message keys, none of which are backed up.

Backup restores the ability to prove/control the account and enroll a replacement device. It does **not** restore ratchet state or make future ratchet-era messages decryptable from a single master secret. Legacy pre-ratchet history is an explicit compatibility exception: it can only remain recoverable if the legacy ECDH identity or equivalent decryption material is retained, and that limitation must be disclosed honestly.

Recommended rollout:

- **Phase 1:** introduce versioned backup payload/envelope v3 and compatibility readers while preserving v1/v2 behavior.
- **Phase 2:** add service-only backup/device tables and APIs, monotonic backup epochs, safer rotation/deletion, and durable rate limits.
- **Phase 3:** add per-device enrollment/revocation and device-to-device provisioning.
- **Phase 4:** integrate with the ratchet protocol; stop using the legacy static identity for new message confidentiality.
- **Phase 5:** optional family recovery and threshold secret sharing after product/policy review.

## 2. Current model

Relevant implementation points:

- `lib/crypto/identity.ts:24-30` creates one extractable ECDH P-256 identity keypair so the private key can be exported as PKCS#8 for backup.
- `lib/crypto/identity.ts:122-236` defines backup plaintext v2 as JSON `{v:2, priv, pub}` and still accepts v1 raw PKCS#8.
- `lib/crypto/keystore.ts:7-26` stores one wrapped blob locally in IndexedDB; `:30-80` derives KEKs using WebAuthn PRF or PBKDF2-SHA256 with 600,000 iterations.
- `app/api/keys/backup/route.ts:32-33` limits uploaded blobs to 8 KiB and 12-byte IVs; `:58-155` implements ticket/session-gated reads; `:168-307` implements step-up-gated writes.
- `lib/keys/webauthn-db.ts:30-44` models multiple per-credential PRF rows plus one passphrase sentinel row.
- `supabase/migrations/0014_backup_multi_reset.sql:1-12` documents the multi-credential backup model and reset escape hatch.
- `supabase/migrations/0047_key_recovery_hardening.sql:139-140` wipes all backups and credentials during key reset.
- `docs/crypto.md:199-204` explicitly says forward secrecy/ratchet is not present yet.
- `lib/crypto/sender-key.ts:92-95` uses self-wrapping so a new device recovering the same identity can read the owner's static sender keys/history; `:586-610` depends on that behavior.

### 2.1 Current recovery behavior

1. User authenticates with Supabase Auth.
2. User unlocks either by:
   - WebAuthn assertion + PRF output, then decrypting a matching per-credential backup row; or
   - passphrase/PBKDF2, then decrypting the passphrase row.
3. Unlock imports the same static ECDH private key into memory as non-extractable.
4. Sender keys wrapped to that identity can be unwrapped again, including on another device.
5. If backup cannot be opened, the reset flow destroys credentials/backups and the user creates a new identity. Existing messages become unreadable.

### 2.2 Why this becomes a master-key liability

The static identity is currently both an **account/authentication credential** and a **message-key transport credential**. Anyone who obtains the wrapped blob and its factor can recover the ECDH private key. Because sender keys are directly or indirectly wrapped through static ECDH, that private key can decrypt all sender-key rows addressed to the user. With captured ciphertext/metadata this can expose:

- existing pre-ratchet message history;
- future messages as long as the same static identity remains in use;
- both directions in practice when the user is owner/recipient of copied sender keys;
- key material across every device, because all devices converge on the same identity.

Once double-ratchet or an equivalent forward-secret protocol exists, continuing to back up this key would defeat much of the benefit:

- device compromise should only expose current local state, not all historical/future traffic;
- ratchet state is deliberately non-recoverable and evolves irreversibly;
- copying ratchet state to multiple devices creates reuse, reordering, skipped-key, and rollback hazards;
- a single server-side backup blob becomes the highest-value target in the system.

Therefore the backup unit must change from “the messaging private key” to “the minimum account recovery credential needed to establish a new trusted device.”

## 3. Goals and non-goals

### 3.1 Goals

1. Server and database operators never receive plaintext private key material, PRF output, KEKs, passphrases, or recovery phrases.
2. Compromise of a v3 backup does **not** by itself decrypt ratchet-era messages.
3. Restore after loss of all devices, assuming at least one user-controlled recovery factor survives.
4. Multi-device enrollment without sending plaintext keys through the server.
5. Device revocation with clear propagation semantics and security notifications.
6. Versioned backups, algorithm agility, monotonic rotation, safe deletion, and rollback resistance.
7. Migration that can read existing v1/v2 blobs without locking users out.
8. Small, independently mergeable PRs with compatibility windows.
9. Child/family recovery policies that do not silently expand plaintext access.
10. Realistic brute-force resistance and server-side abuse controls.

### 3.2 Non-goals

1. Designing the full double-ratchet/session protocol; a separate ratchet RFC owns that.
2. Protecting plaintext on an already compromised, unlocked device.
3. Retroactively giving forward secrecy to ciphertext already encrypted under the static sender-key design.
4. Guaranteeing recovery when the user loses every device and every recovery factor.
5. Solving global key transparency or eliminating all active-malicious-server risk in this RFC.
6. Protecting metadata, traffic analysis, or server availability.
7. Implementing post-quantum migration in the first rollout.
8. Treating WebAuthn credentials as E2E device keys; they are authentication/unlock factors, not ratchet device identities.

## 4. Threat model

### 4.1 Assets

- Account control and identity continuity.
- Per-device messaging keys and ratchet sessions.
- Backup ciphertexts and recovery factors.
- Availability of legitimate recovery.
- Family/child supervision boundaries.
- Security-event freshness and revocation state.

### 4.2 Adversaries

1. Passive server operator or database exfiltration attacker.
2. Active malicious/compromised server attempting key substitution, rollback, or enrollment manipulation.
3. Stolen Supabase session cookie or refresh token.
4. Stolen locked device, stolen unlocked device, or malware on one device.
5. Attacker phishing/pass-guessing the account password or backup passphrase.
6. Malicious family member/contact or co-parent within their legitimate family role.
7. Network attacker; assumed weaker than a malicious server but able to observe traffic.
8. Attacker who obtains a passkey/device/cloud account sync context.

### 4.3 Assumptions

- WebCrypto CSPRNG, AES-GCM, ECDH/ECDSA implementations are correct.
- WebAuthn user verification and PRF behave as specified on supported platforms.
- The enrollment/recovery device is not compromised at the exact ceremony time; otherwise no client-side design can protect plaintext already exposed there.
- Supabase Auth compromise alone must not imply E2E key compromise.
- A server can deny service, reorder or withhold public data, but must not learn private key material.
- Parental supervision is a product trust relationship, not a generic license for every family member to recover every adult's keys.

### 4.4 Security claims after redesign

- Backup ciphertext leak plus a weak user-chosen passphrase may still be brute-forced offline. Server rate limits cannot prevent offline attacks after ciphertext exfiltration.
- Backup compromise may enable account impersonation/rogue-device enrollment until detected and rotated, but must not yield ratchet chain/message keys.
- A revoked device may retain plaintext already present locally. Revocation prevents future trusted participation and triggers rekeying; it cannot wipe the attacker's copy.
- Legacy identity backup, if retained for history migration, remains capable of decrypting legacy static-key ciphertext. This is unavoidable if old history must be recoverable through that mechanism.

## 5. Key architecture for the ratchet era

### 5.1 New key separation

| Key/material | Purpose | Backup? | Notes |
|---|---|---:|---|
| AIK — Account Identity Keypair | Signs/certifies device keys, key transitions, recovery management | Yes, encrypted in v3 payload | Long-lived but versioned/rotatable; compromise does not decrypt ratchet messages |
| DIK — Device Identity Keypair | Authenticates one device to peers/server | No | Generated per device; preferably non-exportable after creation |
| Signed prekeys / one-time prekeys | Session bootstrap | No | Rotated; server stores only public parts |
| Ratchet root/chain keys | Forward secrecy and post-compromise security | Never | Memory/secure local protocol store only |
| Skipped-message keys | Out-of-order decryption window | Never | Copying them across devices breaks FS assumptions |
| Message/file keys | Content decryption | Never | Exist transiently or in local ciphertext cache as designed elsewhere |
| Legacy ECDH identity private key | Decrypt pre-ratchet sender-key wraps | Optional/quarantined | Compatibility-only; not used for new ratchet sessions |
| WebAuthn credential private keys / PRF outputs | Platform authentication and wrap factor | Never | Owned by authenticator; output never leaves client |
| Backup KEKs / passphrases / recovery phrases | Wrap backup payload | Never stored plaintext | KEKs derived per unwrap ceremony |
| Account/session tokens | Authentication | Never | Not E2E key backup material |

### 5.2 AIK algorithm suite

Initial suite: `pc-acct-v1` using ECDSA P-256 for account/device certification because WebCrypto already supports it. The ratchet RFC may choose X25519/libsignal-style primitives for session establishment; this RFC does not force the account signing key and ratchet key agreement key to be the same primitive.

If RFC 004 is adopted, the AIK **should be the same long-lived signing key** as the signing component of that identity bundle, not a second independent root of account control. Otherwise users would have two overlapping master credentials to back up, rotate, verify, and revoke. The backup payload stores the private half of that signing key; the agreement/key-establishment parts of the identity bundle are governed by RFCs 003/004/006 and are not automatically backup material.

Requirements:

- AIK private key is imported non-extractable during normal runtime.
- It becomes extractable only transiently when creating a backup or provisioning another device.
- Every device certificate is signed by the current AIK and contains: account user id, device id, DIK public key, AIK key epoch, created-at timestamp, and suite identifier.
- Device certificates are public integrity objects, not secrets.
- A key transition chain may be included in later versions. If absent, peers must treat AIK rotation as a visible safety-number/identity change.

### 5.3 Devices vs credentials

A **device** is an E2E messaging participant with a DIK and ratchet prekey bundle. A **WebAuthn credential** is one factor that can unwrap a backup or step up sensitive operations. They may be correlated in UX, but they must not share a primary key or trust lifetime:

- deleting a passkey must not silently revoke a ratchet device;
- revoking a ratchet device must not delete a legitimate passkey on another device;
- a device may have zero, one, or several usable passkeys depending on platform sync.

## 6. Backup payload and envelope v3

### 6.1 Plaintext payload v3

The encrypted plaintext is a small JSON document, encoded UTF-8. Exact field names may be implemented in a shared TypeScript schema, but the semantic contract is:

```json
{
  "v": 3,
  "suite": "pc-acct-v1",
  "account_id": "<uuid>",
  "key_epoch": 1,
  "created_at": "<iso8601>",
  "aik": {
    "priv": "<pkcs8 base64url>",
    "pub": "<jwk>"
  },
  "legacy": null,
  "extensions": {}
}
```

`legacy`, when migration opts in, is:

```json
{
  "kind": "legacy-ecdh-p256",
  "priv": "<pkcs8 base64url>",
  "pub": "<jwk>",
  "required_for": "pre-ratchet-history"
}
```

Schema rules:

- Unknown `extensions` keys may be preserved across restore but must not change security behavior unless understood.
- The parser fails closed on malformed JSON, wrong `account_id`, missing/inconsistent keypairs, unknown `suite`, unsupported version, or unexpected key type.
- The schema explicitly rejects fields named or shaped like `root_key`, `chain_key`, `message_key`, `skipped_key`, `ratchet`, `session`, `prekey_private`, `device_private`, or `sender_key` outside the narrowly scoped `legacy` compartment.
- Device private keys are not present. Restoring creates a fresh DIK on the new device.

### 6.2 Outer envelope and AAD

The server stores ciphertext bytes, IV, method metadata, KDF parameters, payload format, backup id, status, and account key epoch. It does not parse plaintext.

AES-GCM AAD is canonical UTF-8:

```text
PCBACKUP03
user=<user uuid lowercase>
backup=<backup uuid lowercase>
method=<wrap method>
suite=pc-acct-v1
epoch=<decimal account key epoch>
```

This binds ciphertext to user, backup id, method, suite, and epoch so rows cannot be replayed across accounts or substituted across methods/epochs without authentication failure.

### 6.3 KEK derivation

1. **Passkey PRF**
   - input: 32-byte PRF output from `extensions.prf.results.first`;
   - salt: independent random 32 bytes per backup row;
   - `KEK = HKDF-SHA256(PRF_output, salt, info="privatechat/backup-kek/prf/v1")` as AES-GCM-256;
   - PRF output never leaves the client.
   - This adds domain separation versus the current direct `PRF_output` KEK. The current direct construction remains only for legacy unwrap compatibility.

2. **Recovery phrase / passphrase PBKDF2**
   - normalize input NFKC;
   - random 32-byte salt;
   - initial compatibility parameters: PBKDF2-SHA256, at least 600,000 iterations, AES-GCM-256;
   - parameters are serialized in `kdf_params`, not hard-coded by version alone.

New enrollments should prefer a generated high-entropy recovery phrase (at least 128 bits) rather than a normal user-chosen password. If product keeps user-chosen passphrases, enforce minimum length/complexity, conspicuously explain offline brute-force risk, and never represent PBKDF2 as making a weak passphrase safe after database exfiltration. Argon2id may be introduced as `kdf v2` after dependency review; it is not required for this RFC.

### 6.4 Multiple wraps

The same v3 payload may be wrapped independently for multiple factors, as today:

- one row per passkey credential;
- at most one recovery-phrase row;
- optional future guardian/share rows.

Rows are immutable once active. Changing a factor creates a new backup id and row, verifies it locally, activates it, then deletes/supersedes the old row. Do not overwrite ciphertext in place.

## 7. Recovery design options

### 7.1 Passkey PRF backup

**Strengths**

- Best mainstream UX after enrollment.
- Strong resistance to server-side brute force because the PRF secret is authenticator-bound.
- Fits existing WebAuthn infrastructure.
- Synced passkeys can help recovery across devices in the same platform account.

**Weaknesses**

- PRF support is uneven across platforms/authenticators.
- Passkey sync semantics are controlled by platform accounts and are not always obvious to users.
- Losing the platform account/authenticator can mean losing the factor.
- A synced passkey expands the trust boundary to the platform keychain.

**Recommendation:** keep as a first-class primary factor. Maintain independent per-credential wraps. Do not require it as the only factor.

### 7.2 Passphrase/recovery phrase PBKDF2 backup

**Strengths**

- Works without PRF support and across heterogeneous devices.
- User can store a generated recovery phrase offline.

**Weaknesses**

- Human-chosen passphrases often have low entropy.
- Once ciphertext leaks, server-side rate limits do not help against offline guessing.
- Users confuse it with the login password and may reuse passwords.

**Recommendation:** retain compatibility, but migrate product language and UX from “mật khẩu khoá” toward a generated recovery phrase. Keep custom passphrases only if product explicitly accepts the risk. Never use the account login password as the backup passphrase.

### 7.3 Device-to-device transfer/provisioning

**Strengths**

- Best protection for adding a second device while an existing trusted device is available.
- Backup payload need not be fetched from the server.
- User gets a visible ceremony that detects active server substitution.

**Weaknesses**

- Cannot help when every device is lost.
- Requires both devices online/near each other and careful UX.
- Transfer implementation mistakes can become account-takeover vulnerabilities.

**Recommended design**

1. New device generates fresh DIK and ephemeral ECDH P-256 provisioning key.
2. Existing device creates a short-lived provisioning session and displays a QR/deep-link payload containing session id, suite, and its ephemeral public key. It does not contain private keys.
3. New device sends its ephemeral public key and unsigned device-certification request through the server.
4. Both sides derive an ECDH shared secret and a SAS/fingerprint over the full transcript, session id, both ephemeral public keys, account id, and new DIK public key.
5. User compares at least a 60-bit safety code or equivalent word/emoji sequence on both devices. A 6-digit code is acceptable only as a temporary UX if threat analysis confirms the comparison is purely a transcript check, not a password input to the key derivation.
6. Existing device signs the new device certificate with AIK and encrypts a provisioning package using HKDF-derived AES-GCM keys. The package may include the v3 backup payload only after explicit user confirmation. Signing a certificate does not require exporting AIK; if the runtime AIK is non-extractable, the payload can be supplied only while still inside the original enrollment ceremony or by re-unwrapping an existing backup factor. This distinction is what makes limited/companion devices possible.
7. Provisioning sessions expire after 10 minutes, are single-use, and store only public keys/ciphertext server-side.
8. Ephemeral keys are never reused; failure or cancellation burns the session.

**Recommendation:** make this the preferred enrollment path in Phase 3, but not the sole recovery mechanism.

### 7.4 Family recovery

Current family recovery is authorization-centric: parent approval/TOTP permits a destructive key reset; it does not recover key material. That should remain the baseline.

Possible future designs:

1. **Approval-only recovery:** parent/co-parent authorizes re-enrollment or reset, but no key material is escrowed. This preserves adult privacy and is simplest.
2. **Guardian-wrapped copy:** child client encrypts a backup payload to one or more parent device public keys. Server stores ciphertext only. Parent action releases/forwards the ciphertext; parent devices technically can decrypt if designed that way.
3. **Guardian share:** parent holds one secret share but not the full payload. Requires threshold sharing.
4. **Family TOTP as KEK:** explicitly rejected. A rotating 6-digit code is not a key-encryption key.

Policy requirements:

- Child recovery may default to guardian-assisted recovery because parents already have a supervision role, but the exact ratchet-era oversight model needs product signoff.
- Adult/parent accounts must never silently escrow keys to co-parents or family members.
- Every guardian recovery grant is visible, revocable, and generates security notifications.
- Loss of family membership or role change triggers re-wrap/re-share or deletion of guardian copies.

**Recommendation:** implement approval-only integration first; defer material-bearing family recovery until the child oversight and consent model is settled.

### 7.5 Optional threshold secret sharing

A future optional mode can split a random Backup Recovery Key (BRK), not raw ratchet state, using Shamir sharing. Example: 2-of-3 shares held as a user recovery phrase, a parent/guardian share, and a server-held opaque share. The encrypted payload may be stored server-side; no single party has both enough shares and ciphertext by design.

Benefits: better protection against one lost/stolen factor. Costs: implementation complexity, share rotation, guardian lifecycle, social engineering, and support burden. Use a reviewed finite-field implementation and a dedicated RFC before production.

**Recommendation:** document as optional Phase 5; do not block core redesign.

## 8. Recommended phased design

### Phase 1 — v3 crypto format and compatibility readers

- Add v3 payload schema, envelope helpers, AAD, key-derivation functions, zeroization best effort, and fixtures.
- Continue to read v1/v2 exactly as `parseBackupIdentity` does today.
- No behavioral change to production unlock yet.
- Ship behind a compile-time or server feature flag.

### Phase 2 — backup storage/API redesign

Add service-only tables and APIs for v3 backups and account security state. Preserve `/api/keys/backup` for old clients. New clients prefer v3 but can fall back to legacy during migration.

Migration window:

1. User unlocks a legacy blob.
2. Client generates AIK and constructs v3 payload, optionally embedding the legacy ECDH private key in `legacy`.
3. Client writes v3 rows for the existing factors.
4. Client locally verifies decrypt/parse/read-back.
5. Server activates v3 rows.
6. During a defined compatibility window, legacy rows remain for old clients. After ratchet launch/client minimum version enforcement, delete legacy rows or strip the legacy compartment according to product choice.

Rollback: disabling the v3 feature flag leaves legacy behavior intact; unactivated v3 rows are garbage-collected.

### Phase 3 — device inventory, enrollment, revocation, transfer

- Add device registry and certificate validation.
- Add signed revocation statements and security events.
- Add device-to-device provisioning.
- Continue allowing backup-only restore for users with one device.
- Enforce last-device/last-recovery-channel guards transactionally.

### Phase 4 — ratchet cutover

- Ratchet prekey bundles are published per device, not per user singleton.
- New sessions never use the legacy ECDH identity for confidentiality.
- Legacy identity is only a decryption compatibility artifact and may be absent if the user chose not to preserve old history.
- Device revocation removes prekey bundle availability and triggers peer/session rekey behavior defined by the ratchet RFC.
- Account AIK rotation/identity changes are surfaced in verification UI.

### Phase 5 — optional family/secret-sharing recovery

Only after product/security decisions: guardian capsules, guardian shares, share rotation, revocation, and child-specific defaults.

## 9. Multi-device enrollment and revocation

### 9.1 Device record

Minimum server-side public metadata:

```text
devices
  device_id uuid pk
  user_id uuid fk cascade
  device_public_key jsonb
  device_certificate bytea/jsonb
  account_key_epoch int
  label text
  platform text nullable
  enrollment_method text
  created_at timestamptz
  last_seen_at timestamptz nullable
  revoked_at timestamptz nullable
  revoked_by_device_id uuid nullable
  revocation_reason text nullable
```

No device private keys, prekey private keys, session state, plaintext labels beyond user-entered device names, or secret backup material.

### 9.2 Enrollment paths

1. **First device bootstrap:** generate AIK + DIK, self-certify first device, publish public certificate and create backups.
2. **Trusted-device provisioning:** preferred; described in §7.3.
3. **Backup restore:** unwrap v3 payload using passkey PRF or recovery phrase, then generate a fresh DIK, sign its certificate locally with recovered AIK, and enroll.
4. **Family-assisted authorization:** approval permits enrollment/reset but does not itself supply key material unless a separate guardian recovery mode is enabled.

Every enrollment after the first requires step-up appropriate to the path and emits a security notification to existing devices. Server must not accept unsigned device certificates or certificates for the wrong account/epoch.

### 9.3 Revocation

- A full-trust device creates a signed revocation statement for a target device.
- Server validates account/device/epoch, marks revocation in a transaction, removes or freezes public prekey bundles for the revoked device, and emits security push/realtime events.
- Revocation is idempotent. Re-enrollment requires a new device id/certificate, never resurrection of the old id.
- Last-device guard: user cannot revoke the only full-trust device unless either another verified recovery factor exists or the user explicitly enters the destructive reset flow.
- Revocation cannot erase plaintext already copied locally. UI must say this plainly.
- If AIK compromise is suspected, device revocation alone is insufficient; rotate AIK/key epoch and re-certify remaining devices.

### 9.4 Server enforcement

After ratchet cutover, server-side write paths must reject:

- prekey upload for revoked/expired devices;
- message fanout/signaling addressed to revoked devices;
- stale certificates with `account_key_epoch` lower than current epoch;
- enrollment certificate replays or device id reuse;
- direct table writes from authenticated roles.

Exact enforcement points belong to the ratchet and messaging RFCs, but this RFC requires those hooks before enabling multi-device ratchet.

## 10. Backup versioning, rotation, deletion

### 10.1 Versions

There are three distinct versions that must not be conflated:

1. **Payload plaintext version:** v1 raw PKCS#8, v2 `{priv,pub}`, v3 account payload.
2. **Outer envelope/KDF version:** key derivation, AAD, algorithm suite.
3. **Account key epoch:** monotonically increasing AIK generation/rotation number.

Server metadata must expose enough outer-version information to select a client parser before decryption. Do not rely on decrypting first and sniffing plaintext as the long-term format mechanism.

### 10.2 Monotonicity and rollback resistance

`account_security_state` stores at least:

```text
user_id pk
account_key_epoch int >= 0
active_aik_public_key jsonb nullable
backup_schema_min int
created_at / updated_at
```

Rules:

- `account_key_epoch` only increases.
- Server rejects activation of backups/certificates for older epochs.
- Activation is conditional (`WHERE epoch = expected AND status = 'pending'`).
- Security-sensitive transitions are RPC transactions, not client-coordinated multi-write sequences.

### 10.3 Rotation types

1. **Factor rotation/re-wrap:** same AIK payload, new wrap row. Old row is deleted after the new row is verified and active.
2. **AIK rotation:** new epoch. Used when compromise is suspected or algorithm migration occurs. Requires re-certification of devices and new backups.
3. **Legacy compartment removal:** one-way migration decision. Once removed, pre-ratchet history is no longer recoverable from backup.
4. **Recovery factor removal:** deletes only that factor's wrap, subject to last-recovery-channel protection.

### 10.4 Safe write protocol

1. Create backup row in `pending` status with client-generated backup id.
2. Client immediately downloads/decrypts/validates what was stored.
3. Client calls activate with expected epoch/id.
4. RPC atomically activates the new row and supersedes/deletes replaced rows.
5. If any step fails, old active backups remain usable.
6. Periodic cleanup deletes abandoned `pending` rows after a short TTL.

### 10.5 Deletion

- Superseded backup ciphertext is hard-deleted; do not retain soft-deleted ciphertext.
- Account deletion cascades all backup/device rows.
- Local IndexedDB cache is keyed by user id + backup id/epoch and stale entries are deleted after restore/rotation.
- Server logs and analytics never include ciphertext, IVs, salts, tickets, recovery phrases, key fingerprints derived from private keys, or plaintext key material.
- Backup rows needed for active recovery have no artificial expiry; abandoned pending/enrollment sessions do expire.

## 11. Anti-bruteforce and server-side constraints

### 11.1 Fundamental limitation

Once a passphrase-wrapped ciphertext is exfiltrated, guessing is offline. Rate limiting cannot fix weak entropy. Therefore:

- prefer passkey PRF and generated recovery phrases;
- treat user-chosen passphrases as a compatibility/secondary factor;
- disclose risk in UI;
- do not return backup ciphertext without authentication and method-appropriate gates.

### 11.2 Required online controls

Use the persistent `consume_rate_limit` backend rather than the in-memory limiter for security-sensitive backup/device endpoints. Suggested starting limits, tunable after telemetry:

| Endpoint/action | Limit |
|---|---:|
| backup ciphertext fetch | 10 per user per 10 minutes + 30 per IP per hour |
| backup create/activate/delete | 3 per user per minute + 10 per user per hour |
| backup status | 60 per user per minute |
| provisioning session create | 10 per user per 10 minutes |
| provisioning join/finish | 5 attempts per session, then burn session |
| recovery phrase restore failures observable server-side | alert threshold only; never expose oracle details |
| legacy TOTP | retain existing atomic single-use + fail counter design |

Additional requirements:

- all sensitive responses `Cache-Control: no-store`;
- persistent rate-limit backend fail-closed;
- alert/push on new-device enrollment, backup activation, factor deletion, epoch rotation, and repeated restore failures;
- no request body logging on these routes;
- CAPTCHA/risk scoring may be added for unauthenticated account recovery entry points, but is outside this RFC.

### 11.3 Storage constraints

- Backup payload target size < 2 KiB; hard cap initially 8 KiB.
- Maximum active wrap rows: 8 per user; maximum pending rows: 8; maximum devices: configurable, initially 10.
- `bytea` ciphertext/iv columns only for opaque encrypted data; private plaintext never accepted.
- Tables are `FORCE ROW LEVEL SECURITY` with zero client policies; service-role routes only.
- Direct `authenticated`/`anon` grants remain revoked.
- All destructive multi-row transitions live in security-definer service-only RPCs with advisory locking per user, following the 0047 pattern.
- Public key/certificate metadata is integrity-checked but not confidential.

## 12. Migration compatibility

### 12.1 Existing blobs

- v1: raw PKCS#8 plaintext.
- v2: JSON `{v:2, priv, pub}` plaintext.
- Existing rows may be direct-KEK PRF or PBKDF2/passphrase wrapped and do not carry a reliable outer plaintext version.

The legacy reader must remain until a deliberate end-of-support migration. Do not reinterpret or rewrite rows before a user unlocks them successfully.

### 12.2 Dual-read behavior

New client logic:

1. Query v3 status.
2. If active v3 exists, use it.
3. Else query legacy backup as today.
4. After successful legacy unlock, offer or perform migration depending on rollout policy.
5. Never delete the only legacy recovery path until the v3 row has been written, downloaded, decrypted, validated, activated, and the client has confirmed at least one usable factor.

### 12.3 Legacy compartment decision

There are only two honest choices:

1. **Preserve legacy history recoverability:** include the legacy ECDH private key in the v3 `legacy` compartment. Backup compromise can expose pre-ratchet static-key history, but not ratchet-era keys.
2. **Maximize forward secrecy:** omit/delete the legacy compartment. Losing all devices means old pre-ratchet ciphertext is unrecoverable.

Default recommendation during migration: preserve the legacy compartment for existing users unless they explicitly choose “maximum forward secrecy,” because silent history loss is a severe product regression. Revisit before ratchet GA. New post-ratchet accounts should have `legacy:null`.

Regardless of choice, legacy ciphertext already recorded by an adversary cannot retroactively gain forward secrecy. Documentation must not claim otherwise.

### 12.4 Compatibility invariants

- `/api/keys/backup` response shape and error contracts remain stable for old clients during the migration window.
- New v3 rows are not written into the old table in a way old clients can overwrite accidentally.
- Legacy key reset continues to wipe all recovery material, including v3 rows and device registrations.
- Mixed-device accounts must not require ratchet support before the ratchet rollout flag is enabled.
- Feature-flag rollback must not strand users with only v3 rows that the rolled-back server refuses to serve; either keep dual-read server support independent of client rollout or maintain legacy rows for the whole compatibility window.

## 13. Implementation plan as small PRs

Each PR should be independently reviewable, feature-flagged where user-visible, and include tests.

1. **PR 1 — crypto primitives:** v3 schema/types, AAD builder, HKDF/PBKDF2 helpers, payload parser/serializer, validation denylist, test vectors. No app behavior change.
2. **PR 2 — compatibility parser:** unify v1/v2/v3 plaintext parsing and add exhaustive malformed/tamper tests. No storage migration.
3. **PR 3 — database migration:** `account_security_state`, `recovery_backups`, transitional status/epoch constraints, service-only RLS/grants. No API callers yet.
4. **PR 4 — backup read/write APIs:** status/create/activate/fetch/delete routes, durable rate limits, size/count caps, no-store responses, RPC transactions. Feature-flagged.
5. **PR 5 — migration client path:** after legacy unlock, create and validate v3 backups; retain legacy fallback. Add feature flag and telemetry-free error reporting.
6. **PR 6 — settings UX:** show recovery factors, generated recovery phrase flow, rotation/rewrap, security warnings, and legacy-history choice copy.
7. **PR 7 — device registry migration:** devices table, certificate validation helpers, service-only RPCs. No enforcement yet.
8. **PR 8 — first-device/backup-restore enrollment:** register fresh device after bootstrap/restore; list devices in settings.
9. **PR 9 — device revocation:** signed statements, transactional revoke, security pushes, last-channel guard.
10. **PR 10 — device-to-device provisioning:** ephemeral session APIs, QR/SAS ceremony, encrypted package transfer, single-use/expiry tests.
11. **PR 11 — ratchet integration hooks:** per-device public prekey association and revoked-device enforcement points, gated by ratchet rollout.
12. **PR 12 — cleanup:** end legacy dual-write after minimum-client enforcement; remove stale rows and document final semantics.
13. **PR 13+ — optional:** guardian capsules/shares, threshold secret sharing, key transparency enhancements.

## 14. Acceptance criteria and tests

### 14.1 Crypto unit tests

- v3 payload roundtrip for PRF and recovery-phrase methods.
- Wrong passphrase/PRF fails AES-GCM open.
- Tampering with ciphertext, IV, backup id, user id, method, suite, or epoch fails via AAD/tag.
- v1 and v2 fixtures parse exactly as current implementation.
- v2 mismatched `priv`/`pub` remains fail-closed.
- v3 malformed/missing/unknown suite fails closed.
- v3 payload containing ratchet/session/private-prekey-shaped fields is rejected by schema tests.
- Legacy compartment absent/present behavior is explicit and deterministic.

### 14.2 API/security tests

- Unauthenticated and non-owner access denied.
- Direct PostgREST access as `authenticated`/`anon` denied; service role works.
- Blob > cap, invalid IV, invalid kdf params, excess row count rejected.
- Sensitive responses contain `Cache-Control: no-store`.
- Persistent rate limits trigger and fail closed when backend unavailable.
- Ticket/password step-up required where specified; session-only writes fail.
- No plaintext key, PRF output, passphrase, ticket, or recovery phrase appears in logs/test telemetry.

### 14.3 Transaction/concurrency tests

- Two concurrent activations: exactly one wins; no epoch regression.
- Two concurrent factor deletions cannot remove the last recovery channel.
- Reset and backup rotation cannot interleave into a state with mixed epochs.
- Crash between create and activate leaves old backup active.
- Superseded ciphertext is hard-deleted after successful activation.
- Legacy reset wipes v3 backups, devices, credentials, and legacy rows atomically where PostgreSQL ownership permits.

### 14.4 Device enrollment/revocation tests

- First-device bootstrap cert validates.
- Certificate for wrong user/device/epoch/signature rejected.
- Provisioning QR/session replay, expiry, reuse, and mismatched SAS rejected.
- Revoked device cannot upload/download fresh prekeys or participate in post-cutover messaging.
- Revocation is idempotent and emits exactly one durable security event.
- Last-device guard behavior matches recovery-factor matrix.

### 14.5 Migration/E2E tests

- Existing v1/v2 user can unlock before migration exactly as before.
- Migration creates v3, verifies it, and does not delete legacy until activation succeeds.
- New-device restore from passkey PRF succeeds.
- New-device restore from recovery phrase succeeds.
- Wrong recovery phrase yields generic failure without oracle details.
- Old client can still use legacy endpoint during compatibility window.
- User choosing maximum forward secrecy has `legacy:null` and understands old-history loss in UX copy.

### 14.6 Forward-secrecy invariant test

Construct a ratchet-era fixture in the future implementation and demonstrate:

- v3 backup payload contains no root/chain/skipped/message/prekey private keys;
- possessing AIK/backup plaintext does not derive stored ratchet session keys;
- restoring backup creates a new device identity rather than cloning prior ratchet state;
- revoked device state cannot be resurrected from backup.

### 14.7 QA matrix

- Chrome/Android passkey PRF, iOS/iCloud Keychain PRF, unsupported-PRF browser, passphrase-only browser.
- One device, two devices, all devices lost, device stolen/revoked.
- Child account, parent account, unlinked account.
- Online/offline restore and interrupted migrations.
- Server rollback/feature-flag off during migration window.

## 15. Open product/security questions

1. **Default legacy-history policy:** preserve recoverability by default or maximize forward secrecy by default? Can users change the decision later?
2. **Ratchet-era parental oversight:** does parent access remain cryptographic message access, or move to client-side supervision/reporting? This determines whether guardian recovery can or should decrypt child content.
3. **Recovery phrase UX:** do we deprecate arbitrary passphrases entirely or support both “custom passphrase” and generated recovery phrase?
4. **PRF platform support matrix:** which browsers/OS versions are officially supported, and what is the fallback expectation?
5. **Passkey sync trust:** do we treat synced passkeys as equivalent to local platform credentials, or label them differently in security UX?
6. **AIK rotation chain:** do we require old-AIK-signed transitions when available, and how do peers display continuity vs a completely new identity?
7. **Key transparency:** what minimum append-only public log or consistency proof is needed to detect malicious server key substitution?
8. **Full-trust vs limited devices:** should companion devices receive AIK material, or only device certificates plus reduced administrative capabilities?
9. **Family guardian recovery:** opt-in only, default for child accounts, or unavailable until threshold sharing exists?
10. **Secret sharing threshold:** 2-of-3 vs 3-of-5, who may be guardians, and how are shares rotated when family membership changes?
11. **Device count/labels:** maximum devices per account and whether labels are plaintext metadata visible to server operators.
12. **Audit metadata:** what security events can store IP/user-agent without violating the app's privacy posture?
13. **Account recovery conflict resolution:** if attacker rotates AIK first and user later presents an older valid backup, what manual/out-of-band recovery process exists?
14. **Legacy endpoint sunset:** exact minimum client version/date for ending v1/v2 dual-write and legacy compartment support.
15. **Algorithm migration:** whether the ratchet RFC chooses P-256 WebCrypto, X25519/libsignal-style implementations, or a hybrid migration path.

## 16. Decision requested

Approve the architectural separation and phased rollout in §8, specifically:

1. v3 backups carry AIK account-control material, not ratchet/message keys.
2. Legacy ECDH material is quarantined as optional compatibility data only.
3. Device-to-device provisioning becomes the preferred multi-device enrollment path.
4. Generated high-entropy recovery phrases replace passphrase-first UX over time.
5. Family recovery remains approval-only until the family/threat-model questions are resolved.
