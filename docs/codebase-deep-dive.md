# PrivateChat — Deep Dive Codebase (toàn bộ full-stack)

> Tài liệu này mô tả **hiện trạng code** (không chỉ spec). Nguồn: đọc trực tiếp
> `app/`, `components/`, `lib/`, `supabase/migrations/` + GitNexus index
> (6.372 nodes, 16.715 edges, 182 clusters, 543 flows — đã re-index tới HEAD).
> Spec gốc: `generalplan.md`; crypto spec: `docs/crypto.md`; schema: `docs/db-schema.md`.

---

## 1. Tổng quan

PrivateChat = **PWA chat E2E cho gia đình có con nhỏ**. Ba trụ cột:

1. **E2E encryption** — server/DB/storage chỉ chứa ciphertext. Identity key ECDH P-256
   không bao giờ rời device dạng plaintext; tin nhắn mã hoá bằng AES-GCM-256
   "sender key" per (owner, conversation, version); file đính kèm có key riêng.
2. **Parental oversight** — parent (dad/mom đã operator-verify) đọc được tin
   **do con gửi** (không đọc được tin peer gửi), duyệt contact trước khi con
   chat được, đặt quiet hours / screen time / tắt call & game.
3. **Realtime + offline-first** — Supabase Realtime (postgres_changes, broadcast,
   presence, private channels), Dexie (IndexedDB) cache ciphertext + outbox,
   Serwist service worker, Web Push.

```
┌─────────────── Browser (PWA) ───────────────┐
│  React 19 UI → hooks → Zustand stores       │
│  crypto/ (WebCrypto)  Dexie (IDB)  SW       │
└──┬──────────────┬───────────────┬───────────┘
   │ HTTPS        │ WSS           │ Web Push
┌──▼──────────────▼───────────────▼───────────┐
│  Next.js 16 API routes (service-role ops)   │
│  Supabase: Auth + Postgres(RLS) + Realtime  │
│           + Storage(ciphertext) + RPC       │
└──────────────────────────────────────────────┘
        WebRTC media = P2P DTLS-SRTP (không qua server)
```

**Stack**: Next.js 16.3.6 (App Router, Turbopack, `proxy.ts`), React 19.2.8,
TS 5, Tailwind v4 (dark-first, tokens trong `app/globals.css`), Supabase
(`@supabase/ssr` + `supabase-js` + admin service-role), `@simplewebauthn/*` v14,
Dexie 4, Zustand 5, Serwist 9 (`@serwist/turbopack`), `web-push`, `nodemailer`,
`draughts` (duy nhất game dep).

---

## 2. Bản đồ thư mục

```
app/
  layout.tsx            Root layout (fonts, theme, SwRegister, metadata+PWA)
  page.tsx              "/" → redirect theo session
  proxy.ts              Session refresh + route guard (Next 16 "middleware")
  globals.css           Design tokens (dark-first, --color-conv-* pastel)
  sw.ts                 Service worker source (Serwist + push handlers)
  manifest.webmanifest  PWA manifest
  serwist/[path]/       Serve sw.js build output
  ~offline/             Offline fallback page
  (auth)/login|register Auth pages (public)
  (app)/                Khu vực cần session + unlock
    layout.tsx          AppShell + AppGate + IncomingCall + ActiveCallPill
                        + NotificationPrompt + BottomTabs + OverLimitGate
    gate.tsx            init chatStore → UnlockScreen khi !isUnlocked
    chats/ new/ contacts/ calls/ games/ settings/ family/ chat/[id]/ call/[id]/
  api/                  Route handlers (xem §13)
components/
  auth/  chats/  chat/  call/  family/  games/  settings/  ui/  screens/(ref-only)
  AppShell.tsx  sw-register.tsx
lib/
  crypto/    identity, sender-key, message, file, keys (KEK/wrap), encoding,
             commit, signal-mac
  db/        Dexie schema + outbox queue
  realtime/  channels (singleton registry) + presence (scoped)
  stores/    chat, unlock, family (zustand)
  hooks/     use-* data/action hooks
  call/      rtc (WebRTC) + signaling (HMAC) + push-call
  chat/      attachments, stickers, notify-helpers
  family/    actions (link/invite/create-child client callers)
  games/     registry, types, api, lobby, secrets, engines/, solo/
  keys/      config, backup-ticket, totp, webauthn-db (server-only)
  push/      send (web-push) + notify (prefs-aware fan-out) — server-only
  email/     providers gmail/resend — server-only
  supabase/  client.ts browser, server.ts SSR, admin.ts service-role
  utils/     quiet, dm, auth-email, format, cn…
supabase/migrations/  0001→0045
scripts/              smoke-engines.ts, gen vapid, seed stickers…
types/                database.ts (generated-ish), database-extra.ts
docs/                 crypto, db-schema, security-audit, scaling, *-plan…
```

---

## 3. Mô hình bảo mật & Crypto (`lib/crypto/`)

### 3.1 Các lớp khoá

| Khoá | Thuật toán | Vòng đời | Lưu ở đâu |
|---|---|---|---|
| Identity | ECDH P-256 | 1 cặp/user, tĩnh (chưa rotate) | private: memory-only sau unlock; public JWK: `profiles.identity_public_key` |
| Sender key | AES-GCM-256 | per (owner_id, conv_id, key_version); rotate khi membership đổi | `conversation_member_keys` = wrapped blobs |
| File key | AES-GCM-256 | mới mỗi attachment | nằm trong ciphertext payload của message |
| KEK | AES-GCM-256 | derive từ WebAuthn PRF output / passphrase PBKDF2 | chỉ derive client-side, không lưu |
| TOTP secret | HMAC-SHA256 | per family, reset code 90s | `family_recovery_codes` (service-role only) |
| Signal MAC key | HMAC-SHA256 | derive ECDH(identityPriv, peerPub) per call | memory |

`lib/crypto/identity.ts` — `generateIdentityKeyPair`, export public JWK →
`profiles`, import private **non-extractable** lúc runtime. Backup v2 =
JSON `{v:2, priv(pkcs8), pub(jwk)}` — khi unlock, pub được **re-derive từ priv
và so sánh** với pub nhúng trong blob; lệch → `KeyMismatchError` (fail-closed).
Còn hỗ trợ legacy v1 (raw pkcs8).

`lib/crypto/sender-key.ts` — sender key chỉ **extractable trong lúc owner wrap**.
Audience khi wrap = members của conv + self + **parents của child owner**
(parent-wrap là cơ chế oversight — §8). Backfill dùng self-wrap rows làm
inventory + fingerprint trong Dexie meta để bỏ qua wrap trùng.

### 3.2 Message payload (trong ciphertext)

```jsonc
{ "v":1, "text":"…",                       // text thường
  "file":{ "path":…, "name":…, "mime":…,   // attachment — key nằm đây
           "key":"<b64 file key>", "iv":… },
  "game":{ "event":"invite|result|score", … },   // lib/games GameRef
  "sys":{ "event":"member_add|key_rotate|…" } }
```

`messages` row ngoài DB chỉ có: `id, conversation_id, sender_id,
ciphertext(bytea), iv(bytea), key_version, message_type('text'|'file'|'game'|'system'),
created_at, expires_at` — metadata plaintext **có chủ đích** (ai, ở đâu, lúc nào).

### 3.3 Backup/restore identity (H1/H2 hardening)

- Blob v2 bọc bởi KEK: `webauthn_prf` (PRF extension output, preferred) hoặc
  `passphrase` (PBKDF2 + salt). Mỗi credential 1 row `key_backups`
  (PK user_id+credential_id); passphrase row dùng sentinel credential.
- `GET /api/keys/backup`: row `webauthn_prf` **bắt buộc backup-ticket**
  (HMAC-signed, từ unlock/verify) qua header `x-backup-ticket`; ticket mang
  cred A không mở được blob cred B. Row passphrase: session đủ.
- `PUT /api/keys/backup`: mọi ghi cần **step-up** — prf: ticket hợp lệ khớp
  credential + credential phải tồn tại trong `webauthn_credentials`;
  passphrase: ticket HOẶC password re-auth (`signInWithPassword` trên anon
  client, không persist). Ghi đè row cũ / enroll thiết bị mới → push
  `{type:'security', event:'key_changed'}` cảnh báo chính chủ.

```mermaid
flowchart TD
    GET["GET /keys/backup<br/>ticket qua header x-backup-ticket"] --> Q{chọn row}
    Q -->|?method=passphrase| PR["passphrase row: session đủ<br/>(ciphertext tự-gating — sai pw thì unwrap fail)"]
    Q -->|?credential_id / ticket.cred| PRF["prf row: BẮT BUỘC backup ticket<br/>+ ticket.cred khớp row cred<br/>sai → 403 assertion_required"]
    Q -->|mặc định| DEF["ticket.cred → prf row;<br/>else passphrase row;<br/>không có + còn prf rows → 403"]
    PUT["PUT /keys/backup"] --> W{wrap_method}
    W -->|webauthn_prf| G1["ticket hợp lệ + credential_id bắt buộc<br/>+ cred tồn tại trong webauthn_credentials"]
    W -->|passphrase| G2["ticket HOẶC password re-auth<br/>signInWithPassword anon, không persist"]
    G1 & G2 --> AL{ghi đè row cũ /<br/>enroll cred mới?}
    AL -->|có| PUSH2["push 'security' key_changed → /settings"]
```

### 3.4 Sender key lifecycle (wrap / rotate / parent oversight)

```mermaid
flowchart LR
    NEW["Owner join conv mới<br/>hoặc membership đổi"] --> GEN["generateSenderKey<br/>AES-GCM-256, extractable chỉ lúc wrap"]
    GEN --> AUD{Audience khi wrap}
    AUD --> M1["members của conv"]
    AUD --> M2["self — thiết bị khác của owner"]
    AUD --> M3["parents của owner (role=child)<br/>= oversight wrap"]
    M1 & M2 & M3 --> WRAP["mỗi audience: ECDH(owner.priv, audience.pub)<br/>→ HKDF → AES-GCM wrap<br/>→ 1 row conversation_member_keys<br/>(conv, owner, audience, key_version)"]
    WRAP --> USE["encryptMessage →<br/>messages.key_version = N"]
    KICK["member rời / bị kick"] --> ROT["rotate: key_version+1<br/>wrap lại audience mới<br/>tin cũ vẫn giải bằng key cũ"]
    BF["backfill: self-wrap rows = inventory<br/>Dexie key_meta fingerprint<br/>→ bỏ qua wrap trùng"]
```

### 3.5 Giới hạn crypto đã biết (code + audit ghi nhận)

- Không forward secrecy / double ratchet — sender key tĩnh theo version.
- Identity key tĩnh; chưa có UI safety-number đầy đủ (fingerprint có trong identity.ts).
- Oversight phụ thuộc **client của con** thực hiện parent-wrap (server không
  ép được); peer tin trong conv thì parent KHÔNG đọc được (sender-scoped).
- Kick member: lịch sử cũ vẫn đọc được (key cũ còn trong máy họ); rotation chỉ
  bảo vệ tin mới.
- Metadata (members, timestamps, call_logs, game_moves) plaintext cố ý.

```mermaid
flowchart TD
    subgraph Device
      P[PRF output / passphrase] --> KDF[derive KEK]
      KDF -->|AES-GCM unwrap| BLOB["{v:2, priv, pub}"]
      BLOB --> VERIFY{derive pub từ priv<br/>== pub trong blob?}
      VERIFY -->|khác| FAIL[KeyMismatchError — fail closed]
      VERIFY -->|khớp| IDK["identity keypair (non-extractable)<br/>→ useUnlockStore"]
    end
    subgraph Server
      KB["key_backups (blob+iv+salt+credential_id)"]
      WC["webauthn_credentials"]
      PROF["profiles.identity_public_key"]
    end
    KB -->|GET + ticket| BLOB
    IDK -->|ECDH+HKDF unwrap| SK["sender keys<br/>conversation_member_keys"]
    IDK -->|ECDH| MAC["call HMAC key"]
    IDK -->|publish| PROF
```

---

## 4. Auth & Unlock

### 4.1 Route gating

`proxy.ts` (Next 16) — `createServerClient` refresh cookie mỗi request,
`getUser()` verify JWT server-side. `PROTECTED_PREFIXES` =
`/chats /new /chat /call /settings /family` (chú ý: `/games`, `/contacts`
không nằm trong list — gate thực tế do AppGate client-side + RLS). Đã login
vào `/login|/register` → redirect `/chats`. Matcher loại `_next`, icons,
`serwist`, manifest, `api/`.

```mermaid
flowchart TD
    REQ[Request] --> PROXY{proxy.ts:<br/>supabase.auth.getUser}
    PROXY -->|no user + protected| L[/login?next=…/]
    PROXY -->|user + auth page| C[/chats/]
    PROXY -->|ok| PAGE["(app) layout"]
    PAGE --> GATE[AppGate: chatStore.init]
    GATE --> U{useUnlockStore<br/>isUnlocked?}
    U -->|false| UNLOCK[UnlockScreen overlay<br/>auto-prompt FaceID / passphrase]
    U -->|true| APP[App renders]
```

### 4.2 Register / Login

- `(auth)/register`: Supabase Auth email+password (pseudo-email
  `toAuthEmail(username)` cho tài khoản không-email), tạo `profiles` row, rồi
  `enrollBiometric`/`enrollPassphrase` để sinh identity + backup.
- Parent root phải được **operator verify** (`profiles.parent_verified`,
  service-role ghi — runbook db-schema.md) trước khi `_utils.getOrCreateParentFamily`
  cho tạo family; không verify → `NOT_VERIFIED`.
- Child account: parent tạo qua `/api/family/child` (admin.createUser +
  random initial password, email_confirm) → con login → **bắt buộc đổi
  password** (`components/auth/ChangePassword`) → enroll khoá.

```mermaid
flowchart TD
    subgraph Adult["Người lớn tự đăng ký"]
      R["/register: username+password<br/>auth.signUp (pseudo-email toAuthEmail)"] --> PROF["profiles row<br/>username citext unique"]
      PROF --> ENR["enrollBiometric / enrollPassphrase<br/>→ identity + backup + publish pubkey"]
    end
    subgraph ChildAcc["Tài khoản con — parent tạo"]
      PC["Parent /api/family/child<br/>{username, display_name, avatar}"] --> ADM["admin.createUser<br/>pseudo-email + random password<br/>email_confirm=true"]
      ADM --> FM["family_members role=child<br/>+ child_controls defaults"]
      FM --> CL["Con login lần đầu:<br/>ChangePassword bắt buộc → enroll khoá"]
    end
    LOGIN["/login: signInWithPassword<br/>(email hoặc username→pseudo-email)"] --> SESS{session?}
    ENR & CL & SESS --> PROXYOK["proxy → /chats → AppGate"]
    PROXYOK --> UG{isUnlocked?}
    UG -->|chưa| UNS[UnlockScreen]
    UG -->|rồi| HOME["/chats"]
```

### 4.3 WebAuthn enroll (biometric, PRF)

```mermaid
sequenceDiagram
    participant UI as enrollBiometric()
    participant API as /api/webauthn/*
    participant AUTH as Authenticator
    participant DB as Supabase(service)

    UI->>API: POST register/options {password? (re-auth nếu đã có cred)}
    API-->>UI: options + challenge (+ salt client inject vào prf.eval)
    UI->>AUTH: startRegistration(prf.eval.first=salt)
    AUTH-->>UI: attestation + prfOutput
    UI->>API: register/verify {attestation, deviceLabel}
    API-->>UI: ok + backup ticket (HMAC-signed)
    Note over UI: PRF output null (Chrome cũ/security key)<br/>→ fallback 1 assertion ceremony cùng salt
    UI->>UI: KEK=HKDF(prfOutput) → wrap {v:2,priv,pub}
    UI->>API: PUT /api/keys/backup {blob, iv, salt, credential_id, ticket}
    API->>DB: upsert key_backups (+push key_changed nếu ghi đè)
    UI->>DB: saveWrappedKey (Dexie local mirror) + publish public JWK
    UI->>UI: finish → useUnlockStore.isUnlocked=true
```

### 4.4 Unlock

- `unlockWithBiometric`: `unlock/options` → `startAuthentication` →
  `unlock/verify` → **ticket** → `GET /api/keys/backup?credential_id=…`
  (+ticket header) → unwrap bằng KEK từ PRF → verify v2 → unlock.
  Local-first: blob trong Dexie được thử trước (offline unlock), server blob
  là nguồn truth cho cross-device.
- `unlockWithPassphrase`: session-only GET `?method=passphrase` → PBKDF2 unwrap.
- Fail reasons: `cancelled, no-prf, passphrase-required, biometric-required,
  no-backup, bad-passphrase, not-supported, key-mismatch, reauth-required`.
- **Pubkey repair**: server pubkey lệch blob truth → warning + re-publish.
- Lock (`useUnlockStore.lock`) → chatStore purge plaintext + refetch khi
  unlock lại. Sign out → drop mọi realtime channels + plaintext + Dexie session.

```mermaid
sequenceDiagram
    participant UI as UnlockScreen / use-unlock
    participant DX as Dexie wrapped_keys
    participant API as webauthn/unlock/* + keys/backup
    participant AU as Authenticator

    UI->>DX: loadWrappedKey(userId) — offline-first
    alt blob local OK
      DX-->>UI: {blob, iv, salt, method, cred}
    else chưa có / thiết bị mới
      UI->>API: GET keys/backup (ticket header nếu prf)
      API-->>UI: server blob → mirror vào Dexie
    end
    alt wrap_method = webauthn_prf
      UI->>API: POST unlock/options {credentialId} — server trả salt trong prf.eval
      API-->>UI: options + challenge
      UI->>AU: startAuthentication(FaceID/vân tay)
      AU-->>UI: assertion + prfOutput
      UI->>API: POST unlock/verify → backup ticket (mang cred)
      UI->>UI: KEK = HKDF(prfOutput, salt) → AES-GCM unwrap
    else wrap_method = passphrase
      UI->>UI: KEK = PBKDF2(passphrase, salt) → unwrap<br/>sai → bad-passphrase
    end
    UI->>UI: parse {v:2,priv,pub} → derive pub từ priv<br/>≠ pub nhúng → key-mismatch (fail closed)
    UI->>UI: nonExtractablePair → useUnlockStore.unlock<br/>→ chatStore refetch + publish pubkey (repair nếu lệch)
```

### 4.5 Key reset (mất máy / không mở được khoá)

```mermaid
flowchart TD
    A[POST /api/keys/reset-request] --> B{có recovery_code TOTP?}
    B -->|"đúng (±1 step 90s,<br/>≤10 sai/window)"| APP1[approved ngay]
    B -->|"có password + KHÔNG phải child"| APP2["approved ngay<br/>re-auth chính chủ"]
    B -->|không| PEND["pending + ready_at = +24h<br/>push 'security' tới parents"]
    PEND -->|"parent duyệt RPC<br/>approve_key_reset"| APP3[approved sớm]
    PEND -->|"hết 24h"| APP4[ready]
    APP1 & APP2 & APP3 & APP4 --> E["POST /api/keys/reset-execute:<br/>xoá credentials+backups cũ,<br/>client enroll lại identity mới"]
    E --> ROT["conv_keys re-wrap / peers không giải được tin mới<br/>cho tới khi owner re-wrap trên device khác"]
```

`family_recovery_codes`: TOTP secret (160-bit, step 90s, 6 số, ±1 step) —
`/api/family/recovery-code` trả `{code, secondsLeft}` cho parent; secret
không bao giờ rời server. Child KHÔNG được reset bằng password (bypass
parental control — cố ý).

---

## 5. Chat pipeline (`lib/stores/chat.ts` — lõi lớn nhất)

### 5.1 State ownership

| Layer | Giữ gì |
|---|---|
| `useChatStore` (zustand) | conversations + previews (plaintext **memory-only**), messages per conv, receipts, reactions, pins, profiles, member meta, unread, `me`, `activeConvId` |
| Dexie `pc_db` | ciphertext cache (`conv_msgs`, `convs`, `profiles`, `wrapped_keys`, `key_meta`, `game_secrets`, `meta`, `outbox`) — **không plaintext** |
| Supabase | ciphertext + metadata, RLS-gated |

Init: `init()` → auth uid → hydrate Dexie → `refreshConversations` →
subscribe `user:{me}` (broadcast new_message/read receipts/kick, postgres
trên conversation_members của mình) + `fam:{familyId}` nếu có.

### 5.2 Gửi tin — outbox pattern

```mermaid
flowchart TD
    SEND[sendMessage text/file/game] --> ENC["encryptMessage(senderKey, payload)<br/>AES-GCM, iv 12B"]
    ENC --> OPT[optimistic message → UI ngay]
    OPT --> OB["enqueue outbox Dexie<br/>{conv, ciphertext, iv, kind, dedupe}"]
    OB --> FLUSH{flushOutbox<br/>online?}
    FLUSH -->|insert messages OK| DONE[xoá outbox + status sent<br/>+ POST /api/messages/notify fire-forget]
    FLUSH -->|network fail| RETRY["backoff exp, ≤8 lần<br/>pump: online/visibility/interval/BGSync"]
    FLUSH -->|RLS/FK/quiet-hour 42501/23503| PARK["parked — chờ resend tay<br/>(quiet hours: server chặn là authoritative)"]
    OPT --> TICK["status: sending → sent → delivered → read<br/>(receipts realtime)"]
```

- `lib/db/outbox.ts`: oldest-first drain, exponential backoff, permanent-error
  parking, pump trên `online`/`visibilitychange`/interval/Background Sync.
- `sendFile`: file → random AES key → encrypt blob → upload Storage path
  `conv/{convId}/{uuid}` → `message_type='file'`, key+iv đi trong ciphertext.
- Reactions/pins/disappearing: `message_reactions` (toggle), `pinned_messages`,
  `expires_at` + client-side expiry filter.

```mermaid
sequenceDiagram
    participant S as Sender
    participant ST as Storage bucket 'attachments'
    participant R as Receiver
    S->>S: fileKey = AES-GCM-256 mới<br/>ct = encrypt(fileBytes, fileKey)
    S->>ST: PUT conv/{convId}/{uuid} — ciphertext blob
    S->>S: payload.file = {path,name,mime,size,key,iv}<br/>→ encryptMessage(senderKey) → outbox → insert
    R->>R: decrypt msg → lấy file.key + path
    R->>ST: GET blob (SW CacheFirst pc-attachment-blobs)
    ST-->>R: ciphertext blob
    R->>R: decrypt(fileKey, iv) → objectURL → render/tải
```

### 5.3 Nhận tin — realtime

```mermaid
flowchart TD
    subgraph Channels
      U["user:{me} — broadcast new_message/read/kick,<br/>pgc conversation_members của mình"]
      C["conv:{activeConvId} — pgc messages INSERT/UPDATE/DELETE<br/>+ receipts + reactions + typing broadcast"]
      F["fam:{id} — contact_requests pgc"]
      G["pgc:game:{sessionId} / pgc:lobby"]
      SIG["callsig:{callId} — private, broadcast tín hiệu"]
    end
    U --> NM["new_message → refreshConversations<br/>(không subscribe pgc mọi conv — scaling §1)"]
    C --> INS[INSERT row] --> DEC{"sender key có?<br/>(cmk unwrap ECDH)"}
    DEC -->|có| PT["decrypt → plaintext memory-only<br/>cache ciphertext vào Dexie"]
    DEC -->|"chưa có (child pre-approval)"| LOCKMSG["LockedBubble — chờ wrap"]
    C --> TYP["typing broadcast → TypingDots"]
    C --> RCP["read receipt → ticks"]
```

`lib/realtime/channels.ts`: **một** lazy Supabase client / một WebSocket,
`registerChannel` ref-counted + dedupe theo topic, `subscribeMessages(convId)`
chỉ cho active conv, `callsig:` tách khỏi `conv:` (tránh đá vòng đời channel).

### 5.4 Hooks

`useConversations` (list + mount-throttle 30s + focus refresh),
`useMessages(convId)` (paged fetch + decrypt + mark-read),
`useTyping` (broadcast throttle +TTL), `usePresence` (scoped store),
`useUserSearch` + `myContactGate` (new-chat gate),
`useContacts` (approved list), `useCallLogs`, `useGameSession`, `useFamily*`,
`useMonitor*`, `useUsage`, `useUnlock`, `usePush`, `useKeyboard`.

---

## 6. Calls (`lib/call/` + `/call/[id]`)

### 6.1 Kiến trúc

- `rtc.ts` — `CallRTC`: getUserMedia (audio/video constraints), ICE servers từ
  `/api/call/ice` (cache 50 phút, fallback STUN công cộng ×N), stats (packet
  loss/jitter/RTT/selected path/quality), restart ICE, cleanup idempotent.
- `signaling.ts` — per-call private channel `callsig:{callId}`, REST `httpSend`
  + WS fallback. **Mọi signal HMAC-SHA256** bằng key derive
  `ECDH(identityPriv, peerPub)` — missing/invalid MAC → **reject fail-closed**.
  Types: offer/answer/ice/hangup/decline/ping/incoming.
- `use-call.ts` — orchestration + store `useCallStore`.

### 6.2 Call flow

```mermaid
sequenceDiagram
    participant A as Caller (use-call.startCall)
    participant DB as Supabase
    participant CH as callsig:{id}
    participant B as Callee (IncomingCall)
    participant P as PeerConnection P2P

    A->>A: check calls_enabled (callee+self), conv 1:1,<br/>CallSignalSigner(identity↔peer)
    A->>DB: insert call_logs (ringing) + conv_id
    A->>A: rtc.initLocal (mic/cam)
    A->>CH: offer + HMAC (retry ×N)
    A->>B: ping 'incoming' + POST /api/messages/notify {type:call}
    B->>DB: thấy call_logs INSERT / user broadcast
    B->>B: verify MAC + cross-check ringing row (anti-spoof)
    B->>CH: answer + HMAC (accept) / decline
    A->>P: setRemote → ICE exchange (HMAC mỗi candidate)
    P-->>P: DTLS-SRTP media P2P — server KHÔNG thấy nội dung
    Note over A,B: disconnected/failed → ICE restart + watchdog
    A->>DB: finalize — update call_logs status+duration, stop timers/streams/channel
```

- Timeout: no-answer → `missed`; decline → `declined`; caller hangup → `ended`.
- Parent xem `call_logs` của con (**metadata only** — ai/gọi/lúc/bao lâu, không
  nội dung — P2P theo thiết kế, không phải oversight gap).
- `calls_enabled=false` trong child_controls → gate cả caller lẫn callee.
- Multi-device fix: `docs/call-multidevice-fix.md` (call_logs INSERT là nguồn
  truth ringing; broadcast chỉ là fast-path).

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> ringing: startCall (caller) /<br/>call_logs INSERT (callee)
    ringing --> connecting: callee accept → answer HMAC ok
    ringing --> finalized: timeout → missed /<br/>decline / caller cancel
    connecting --> active: ICE connected → media P2P
    connecting --> ringing: offer retry
    active --> reconnecting: ICE disconnected/failed
    reconnecting --> active: ICE restart thành công
    reconnecting --> finalized: watchdog hết hạn
    active --> finalized: hangup / peer hangup
    finalized --> idle: cleanup streams+timers+channel,<br/>release wake lock,<br/>caller update call_logs {status,duration}
```

---

## 7. Realtime & Presence (`lib/realtime/`)

- `channels.ts` — singleton `getSupabase()`, `registerChannel({topic, options,
  setup, onStatus})` ref-count; `dropTopic` cho sign-out/kết thúc call.
  Connection manager: `visibilitychange`/`online` → re-subscribe + re-track.
  `subscribeContactRequests(scope)`, `subscribeUser`, `subscribeFam`.
- `presence.ts` — **scoped presence** (M12, bỏ `presence:global` vì leak
  online-status+uid cho strangers):
  - `presence:dm:{uidLo}:{uidHi}` — dm_key khớp `get_or_create_dm`
  - `presence:conv:{convId}` — group, join khi đang xem conv
  - `presence:fam:{familyId}` — parent xem con online (2 chiều)
  - Authorization: `realtime_presence_{dm,conv,fam}_*` (0042).
  Store = union uid-sets mọi scope; auto scopes = mọi DM conv + family;
  explicit = conv đang mở. `usePresenceStore.online[uid]` → chấm xanh.

---

## 8. Family & Giám sát (`lib/stores/family`, `lib/hooks/use-family*`, `use-monitor*`)

### 8.1 Role & trust model

- Roles: `dad`/`mom` (parent — đọc tin con, duyệt contact, mời member), `child`,
  `family_member` (ông/bà — **không** quyền parent). `isParentRole()` gate mọi
  quyền. Mỗi family tối đa 1 dad + 1 mom (0033); `parent_title` (dad/mom/guardian)
  chỉ display.
- Root parent: `profiles.parent_verified=true` (operator, service-role only).
- `family_members` insert + update cột nhạy cảm qua service-role route
  (hardening 0032/0033 — client không tự set role/approval).

### 8.2 Link family bằng mã mời

```mermaid
flowchart TD
    P["Parent /family → /api/family/invite/rotate<br/>(hoặc auto tạo khi chưa có)"] --> CODE["8 số CSPRNG, TTL, single-use<br/>families.invite_code"]
    C["Con /api/family/link {code}"] --> V{code hợp lệ<br/>+ chưa hết hạn?}
    V -->|ok| LINK["service-role: family_members(role=child)<br/>+ child_controls defaults<br/>+ rotate code ngay sau link<br/>+ push 'family_join' tới parents"]
    V -->|fail| ERR[invalid/expired]
    INV["Parent /api/family/invites {username, role}<br/>→ family_invites pending"] --> ACC["Invitee /api/family/invites/accept<br/>→ setMembership(role_to_assign)"]
```

### 8.3 Contact gate (child muốn chat ai đó)

```mermaid
flowchart TD
    S["Con bấm contact trong /new<br/>(needsApproval = chưa approved & không cùng family)"] --> RPC["rpc get_or_create_dm(peer)<br/>dm_key = lo:hi dedup"]
    RPC --> G{cùng family / đã approved?}
    G -->|tin tưởng| DM["conv active — chat ngay"]
    G -->|chưa| PEND["conv approval_pending=true<br/>+ contact_requests row pending"]
    PEND --> PUSH[push 'request' → parents]
    PEND --> PARENT["Parent /family duyệt<br/>/api/family/contacts/approve|reject"]
    PARENT -->|approve| APP["approved_contacts += contact<br/>conv approval_pending=false<br/>wrap sender keys cho con↔peer? (client re-wrap)<br/>con thấy conv unlock realtime req:{scope}"]
    PARENT -->|reject| REJ["status denied — conv giữ pending<br/>audit decider 'Bố/Mẹ đã duyệt lúc…'"]
```

### 8.4 Child controls (`child_controls` — RLS `is_parent_of`, child đọc row mình)

| Cột | Hiệu lực |
|---|---|
| `quiet_hours_*` (from/to/timezone/days) | `is_quiet_blocked()` RLS `msg_insert` chặn insert **server-side**; `quiet.ts` mirror để khoá composer; khung qua đêm wrap |
| `screen_time_*` + `child_usage_daily` | `useMyUsage` ping `rpc touch_usage(1)` mỗi 60s khi visible; `OverLimitGate` khoá UI khi vượt (UX gate, fail-open) |
| `calls_enabled` | gate cả hai đầu call (caller check callee trước khi start) |
| `games_enabled` | `useGamesEnabled` ẩn mọi entry point game |
| `content_filter` | chặn từ khoá (migrations 0008+) |

Các gate `*_enabled` là **UX enforcement** — RLS vẫn là boundary thật cho dữ
liệu; quiet-hours là gate duy nhất chặn ở server qua RLS insert.

### 8.5 Parent monitor (`use-monitor.ts`)

```mermaid
flowchart TD
    M["/family/[childId] → useChildConversations<br/>(RLS is_parent_of_member)"] --> CONV["Chọn conv → useMonitorMessages"]
    CONV --> Q1["messages (RLS parent-of-member)<br/>+ conversation_member_keys<br/>WHERE owner_id=child AND audience_id=me"]
    Q1 --> D{tin.sender_id == child?}
    D -->|con gửi| DEC["unwrap child's sender key<br/>(ECDH parent-priv ↔ child-pub)<br/>→ decrypt theo key_version từng tin"]
    D -->|peer gửi| LOCK["LockedBubble — parent KHÔNG có key<br/>(sender-scoped by design)"]
    M --> CALL["useChildCallLogs — metadata only"]
    M --> GAME["useChildGameSessions — ván của con (plaintext moves)"]
```

`useFamily` = dashboard `/family` (members, children, pending+decided
requests, controls); `useFamilyMembership` = banner "nhập mã gia đình" cho con
chưa link; `useFamilyInvites` = lời mời tới tôi; `inviteFamilyMember` =
parent mời theo username.

---

## 9. Games (`lib/games/`)

### 9.1 Mô hình đồng bộ (migration 0023)

- `game_sessions` = metadata ván (type, p1/p2, status pending→active→finished/
  cancelled, seed, config, visibility, join_mode). `game_moves` = **append-only
  log** (PK session_id+seq) — client **replay qua engine thuần TS** suy ra
  state; payload jsonb **plaintext** (nước cờ không sensitive, RLS lo quyền).
- Engine contract `GameEngine<S>`: `init(ctx) → apply(state,move) → outcome →
  turnSeat`. State JSON-serializable; move invalid (cheat/desync) → đếm
  `invalidCount`, không nuốt vào state.
- `registry.ts` — `GAME_META` 16 mục (11 2P + 7 solo — caro3/gomoku dùng chung
  `nrowEngine`), `ENGINES` map, `pickerGames` lọc `!solo && implemented`.

### 9.2 Ván 2P trong conv

```mermaid
sequenceDiagram
    participant A as P1 (GamePickerSheet)
    participant DB as game_sessions/moves
    participant B as P2

    A->>DB: insert session {pending, p1, seed, conv_id}
    A->>B: message E2E {game:{event:invite, session_id}}
    B->>DB: accept: p2_id=me,status=active<br/>(eq pending + p2 null — race-safe)
    loop nước đi
      A->>DB: game_moves seq=n (optimistic → insert)
      B-->>B: pgc:game:{id} echo → replay engine.apply
    end
    Note over A,B: outcome ≠ null → finishGameSession<br/>(eq status='active' → đúng 1 client ghi)<br/>→ result msg E2E
    opt resign / draw_offer+accept / done(async)
      A->>DB: move kind + finish {winner=đối thủ}
    end
```

### 9.3 Ẩn thông tin (rps, battleship) — commit–reveal

`secrets.ts`: `commit = sha256(choice:nonce)` (sha256 **sync** tự implement vì
`engine.apply` phải đồng bộ để replay); nonce+choice lưu Dexie `game_secrets`
(plaintext local — chống **đối thủ** peek, không phải server-secret). Cả hai
commit → gửi `reveal {choice,nonce}` → engine verify hash → chống đổi sau
commit.

### 9.4 Lobby công cộng (0025/0026)

`visibility='public'`, `conversation_id=null` — scope `is_game_lobby_peer`
(approved contacts 2 chiều + cùng family). `join_mode='open'` → claim ghế active
luôn; `'confirm'` → joiner claim p2 rồi `trg_game_join_confirm` chỉ cho p1
đưa pending→active; `releaseJoinSeat` trả ghế. Realtime `pgc:lobby` trên
public sessions. **Không** invite/result msg; không `presence:lobby` (M12).

### 9.5 Solo

`/games/play/[type]` — `lib/games/solo/*` (2048, mines, flappy, sudoku, simon,
snake, breakout canvas). Xong → `shareGameScore` gửi msg E2E
`{game:{event:score,score,detail}}` vào conv chọn sẵn.

```mermaid
flowchart LR
    PLAY["/games/play/[type]<br/>engine local (canvas/DOM)<br/>lib/games/solo/*"] --> END{ván xong}
    END --> LB["best score local<br/>/leaderboard"]
    END --> SHARE{chia sẻ?}
    SHARE -->|có| MSG["shareGameScore → sendGameMessage E2E<br/>{event:score, score, detail}"]
    MSG --> BUB["ScoreBubble trong conv<br/>peer tap → mở game chơi thử"]
    SHARE -->|không| DONE[xong]
```

### 9.6 Gates & giám sát

`useGamesEnabled` (child_controls) → ẩn picker/lobby/play; parent xem ván của
con qua `useChildGameSessions` ở `/family/[childId]` tab 🎮. Smoke:
`npx tsx scripts/smoke-engines.ts` (29 checks).

---

## 10. Notifications (3 lớp)

```mermaid
flowchart TD
    subgraph Layer1["Web Push (app đóng/ẩn) — app/sw.ts"]
      P["push event {type,conv_id,call_id,sender_name}<br/>PING-ONLY — không nội dung (qua Google/APNs)"]
      P --> VIS{tab visible?}
      VIS -->|có| PM[postMessage pc-push-foreground → in-app toast]
      VIS -->|không| N[showNotification: title=tên người gửi/caller,<br/>body generic, tag dedupe pc-type-id,<br/>badge dot cho 'message']
      N --> CLICK["notificationclick → focus tab cùng URL /<br/>navigate /chat/{conv} | /family | /settings (key_changed)"]
    end
    subgraph Send["Server fan-out"]
      SN["/api/messages/notify (caller là member,<br/>rate-limit 60/60s) → pushToUsers"]
      SN --> PREFS["profiles.notify_prefs: tắt type → skip;<br/>show_sender_name=false → payload clone bỏ tên"]
      PREFS --> WP[web-push VAPID → subs; 404/410 → xoá push_subscriptions]
    end
    subgraph Layer2["In-app (app mở)"]
      RT["realtime user:{me} → toast + unread badge<br/>NotificationPrompt xin quyền 1 lần"]
    end
```

- `/api/push/subscribe|unsubscribe` quản lý `push_subscriptions`;
  `/api/push/send` auth `PUSH_WEBHOOK_SECRET` (webhook ngoài, còn giữ nhưng
  notify nội bộ đi qua `lib/push/notify` trực tiếp).
- `/api/notify/email` — pluggable gmail (default)/resend — ping-only.
- `/api/notify/check` — poll endpoint cho client kiểm tra pending notif.
- `/api/reports/notify` — báo cáo cho parent/operator.
- Types push: `message, call, request, security(+event:key_changed), family_join`.

---

## 11. PWA / Service Worker / Offline

`app/sw.ts` (Serwist):
- Precache build manifest + offline fallback navigation → `/~offline`.
- Runtime caching:
  - Supabase Storage blobs → **CacheFirst** `pc-attachment-blobs` (300 entries,
    30d, last-used) — an toàn vì là **ciphertext**; NOTE: nếu sau này cache
    decrypted phải dùng key `${url}?dec=1` riêng.
  - Supabase REST/auth/realtime + `/api/*` → **NetworkOnly** (fresh, không
    cache trên shared device).
  - `/stickers/*` → CacheFirst `pc-stickers` on-demand (không precache).
- `skipWaiting + clientsClaim + navigationPreload`.
- Đăng ký: `components/sw-register.tsx` → `/serwist/sw.js`.

Dexie (`lib/db/index.ts`): `convs, conv_msgs (ciphertext), profiles,
wrapped_keys, key_meta, game_secrets, meta, outbox` — mirror dữ liệu có thể
re-fetch, plaintext không persist (trừ `game_secrets` cố ý local-anti-peek).

```mermaid
flowchart TD
    BUILD["build: @serwist/turbopack<br/>app/sw.ts → /serwist/sw.js + __SW_MANIFEST"] --> REG["components/sw-register.tsx<br/>đăng ký SW"]
    REG --> INST["install: precache app shell + /~offline<br/>skipWaiting → activate → clientsClaim"]
    INST --> EV{fetch event}
    EV -->|document + offline| OFF["fallback /~offline"]
    EV -->|Supabase Storage blob| CF["CacheFirst pc-attachment-blobs<br/>300 entries / 30d"]
    EV -->|Supabase REST/realtime + /api/*| NO["NetworkOnly<br/>(không cache metadata)"]
    EV -->|/stickers/*| CF2["CacheFirst pc-stickers<br/>on-demand"]
    EV -->|static assets| DEF[defaultCache]
    INST --> PEVT["push / notificationclick<br/>handlers (§10)"]
```

---

## 12. Database & RLS (`supabase/migrations/0001→0045`)

### 12.1 Bảng chính

| Nhóm | Bảng |
|---|---|
| Identity | `profiles` (username citext unique, avatar, identity_public_key, parent_verified, notify_prefs), `webauthn_credentials`, `key_backups`, `key_reset_requests`, `backup_tickets`(qua token HMAC) |
| Chat | `conversations` (type dm/group, approval_pending, dm_key), `conversation_members` (role, muted, last_read_at), `messages` (ciphertext+iv+key_version+expires_at), `message_reactions`, `pinned_messages`, `conversation_member_keys` (wrapped sender keys per owner/audience/version) |
| Family | `families` (invite_code+ttl), `family_members` (role, parent_title), `family_invites`, `contact_requests`, `approved_contacts`, `child_controls`, `child_usage_daily`, `family_recovery_codes` |
| Calls | `call_logs` (caller/callee/status/duration — metadata) |
| Games | `game_sessions`, `game_moves` (append-only) |
| Push | `push_subscriptions` |
| Reports | `reports` (+ notify route) |

### 12.2 RLS & RPC chủ chốt

- Helper functions: `is_family_member`, `is_parent_of`, `is_parent_of_member`,
  `is_game_lobby_peer`, `is_quiet_blocked` — SECURITY DEFINER được audit.
- `msg_insert`: member + (nếu conv approval_pending → chặn) + quiet-hours →
  chặn insert **server-side**.
- `cmk_select`: audience_id=me hoặc is_parent_of(owner) — parent chỉ thấy
  wrap rows hướng mình.
- `conversation_members`/`messages`: member hoặc parent-of-member (đọc tin con).
- RPC: `get_or_create_dm` (dedup dm_key + gate approval), `approve_key_reset`,
  `touch_usage`, `is_game_lobby_peer`, `trg_game_join_confirm` (chỉ p1
  pending→active).
- `family_invites`, `key_backups`, `family_recovery_codes`…: service-role only
  (không grant trực tiếp cho authenticated).
- Realtime: private channels dùng `realtime.*` authorization (0042); `pgc:*`
  public channel nhưng row-level vẫn RLS lọc.
- Storage bucket `attachments`: member-only read/write theo conv path.

```mermaid
flowchart LR
    subgraph RD["SELECT được (authenticated)"]
      R1["messages / conversation_members:<br/>member của conv<br/>hoặc is_parent_of_member (đọc conv của con)"]
      R2["conversation_member_keys:<br/>audience_id = me<br/>hoặc is_parent_of(owner)"]
      R3["contact_requests: child=self<br/>hoặc parent-of-child"]
      R4["call_logs: caller/callee<br/>+ parent-of-child"]
      R5["game_sessions/moves: players,<br/>conv members, lobby peers, parent-of"]
      R6["child_controls: parent-of + chính con (row mình)"]
      R7["family_invites: inviter/invitee"]
    end
    subgraph WR["INSERT/UPDATE được"]
      W1["messages: member + conv KHÔNG approval_pending<br/>+ không quiet-blocked (is_quiet_blocked)"]
      W2["game_moves: player trong session"]
      W3["reactions / pins / receipts / mute: member"]
      W4["contact_requests insert: child tạo cho mình"]
    end
    subgraph SR["SERVICE-ROLE ONLY (qua API route)"]
      S1["family_invites insert/update<br/>family_members insert + cột nhạy cảm (role, approval)<br/>key_backups · family_recovery_codes<br/>webauthn_credentials · parent_verified<br/>push_subscriptions admin ops"]
    end
```

### 12.3 Hardening milestones

`0032_family_hotfix` (drop fm_insert + column-grant approval_pending),
`0033_role_dad_mom_trust` (roles + parent_verified + family_invites +
rls_auto_enable), `0042` realtime auth, `0045_totp_vault` (TOTP secrets).
Audit chi tiết: `docs/security-audit-2026-10-01.md`.

---

## 13. API routes (app/api/) — 27 route

| Route | Vai trò |
|---|---|
| `webauthn/register/options|verify` | attestation ceremony; step-up password khi đã có cred; phát backup ticket |
| `webauthn/unlock/options|verify` | assertion + PRF eval → ticket |
| `webauthn/credentials` | list/rename/revoke credentials (re-auth) |
| `keys/backup` | GET blob (ticket-gated) / PUT wrap (step-up + security push) |
| `keys/reset-request|reset-status|reset-execute` | TOTP / password(parent) / 24h → parent approve → reset |
| `family/child` | tạo tài khoản con (admin.createUser) |
| `family/link` | link bằng invite code (rotate + child_controls + push) |
| `family/invite/rotate` | đổi mã mời |
| `family/invites{,/accept,/decline}` | mời username → role; accept gán membership |
| `family/contacts/approve|reject|notify` | duyệt contact_requests + push thông báo |
| `family/recovery-code` | trả TOTP code cho parent |
| `call/ice` | ICE/TURN servers (env TURN_*) |
| `messages/notify` | push ping tới members (rate-limit) |
| `push/subscribe|unsubscribe|send` | subscription CRUD + webhook send (secret) |
| `notify/check|email` | poll notif + email provider |
| `reports/notify` | report → parent/operator |
| `account/delete` | xoá tài khoản + dữ liệu liên quan (service-role) |

Pattern chung: `requireSessionUser`/`getCaller` → `createAdminClient` cho mọi
thao tác vượt RLS → `jsonError`. Client **không bao giờ** gọi service key.

---

## 14. Components (components/)

| Nhóm | Thành phần chính |
|---|---|
| `auth/` | LoginForm, RegisterForm, UnlockScreen (biometric+passphrase+reset), ChangePassword, VerifyKey (fingerprint) |
| `chats/` | ChatList + item/preview, header, FAB → /new, unread badges, approval_pending banner |
| `chat/` | ChatHeader, MessageList, Bubble(text/file/game/system/locked), Composer(+attach/sticker/emoji), TypingDots, ReactionsBar, PinBar, InfoPanel, ForwardSheet, GamePickerSheet |
| `call/` | IncomingCall (self-mount overlay), ActiveCallPill, CallScreen (video grid, controls, stats) |
| `family/` | FamilyDashboard, MemberList, InviteCodeCard, RequestCard (approve/deny), ChildCard→/family/[id] (tabs tin/cuộc gọi/game/settings), MonitorChat (LockedBubble), ControlToggles, QuietHoursPicker, RecoveryCodeCard, OverLimitGate |
| `games/` | GamesLobby (Đang chơi/Lời mời/Sảnh + solo grid), GameScreen (engine-agnostic: board con trong `boards/`), SoloScreen |
| `settings/` | ProfileCard, SecuritySection (credentials list, re-enroll, backup methods, change pass, delete account), NotifyPrefsSheet, FamilySection |
| `ui/` | BottomTabs(ref-nav), Sheet, Toast, EmojiAvatar, EmptyState, NotificationPrompt, Skeletons |
| `screens/` | Stitch export — **reference only** |

`components/AppShell.tsx` = max-width shell + header; pages trong `app/(app)/`
là thin wrappers ghép hooks + components.

---

## 15. Cross-cutting

- **Rate limit**: `lib/rate-limit.ts` in-memory per-route (msg-notify 60/60s,
  webauthn, family… — best-effort single-instance).
- **Security headers** (`next.config.ts`): CSP `default-src 'self'` +
  unsafe-inline tạm (script/style), connect-src Supabase https/wss,
  `object-src 'none'`, `frame-ancestors 'none'`, nosniff, DENY,
  strict-origin referrer, camera/mic self. Chưa HSTS (domain chưa chốt).
- **Email auth domain**: `toAuthEmail` → `@child.internal`-style pseudo
  domain hợp lệ (AUTH_EMAIL_DOMAIN) — child login bằng username.
- **Timezone VN**: ngày usage + quiet hours dùng `Asia/Ho_Chi_Minh`/`isodow`.
- **Docs drift**: `generalplan.md` mô tả kiến trúc 6-migration ban đầu; code
  thực tế tới migration 0045 + nhiều hotfix — **tài liệu này là nguồn mới
  nhất** cùng `docs/db-schema.md` (runbook) + `docs/crypto.md`.

---

## 16. Lệnh & kiểm chứng

```
npm run dev | build | lint     npx tsc --noEmit   (4 lệnh phải sạch)
npx tsx scripts/smoke-engines.ts                  (29 engine checks)
node .gitnexus/run.cjs analyze --index-only       (re-index GitNexus)
```

E2E test matrix (generalplan): parent C + con A + con B + parent D — link,
approve contact, A↔B chat, parent-scope visibility, quiet-hours block,
monitor banner, calls + controls, parent-parent E2E.
