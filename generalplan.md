# PrivateChat — E2E Encrypted Family Chat PWA (Next.js + Supabase + WebAuthn)

Web app chat E2E encrypted cho gia đình (trẻ em ↔ trẻ em, phụ huynh ↔ phụ huynh) với giám sát tối đa-riêng-tư: phụ huynh chỉ đọc được tin nhắn **của con mình** qua **sender-key wrap** — không đọc được tin của bên kia, không cần biết private key của con. Voice + video call 1-1 qua WebRTC P2P (E2E transport, signaling qua Supabase Realtime). Mobile-first PWA: Next.js + Tailwind trên Vercel, Supabase backend, auth 2 lớp = password + face/biometric (WebAuthn PRF wrap key). UI: thân thiện-cute cho trẻ em + phụ huynh nữ — rounded font (Nunito), multi-hue conv themes (mỗi cuộc trò chuyện 1 màu pastel), dark/light theo system, header + FAB nav.

## Mục tiêu & quyết định đã chốt

- **Chat E2E**: 1-1 DM + group nhỏ. Server chỉ lưu ciphertext.
- **Crypto model: sender keys** — mỗi member 1 sender key riêng/conv; tin của ai encrypt bằng key của người đó.
- **Giám sát tối đa-riêng-tư**: sender key của con wrap thêm cho phụ huynh → phụ huynh C (của con A) chỉ đọc tin của A trong conv A↔B; tin của B không giải được.
- **Calls**: voice + video **1-1**, WebRTC P2P, pure E2E — **phụ huynh KHÔNG nghe được**, chỉ có control `calls_enabled` (cho phép/cấm) + call logs metadata. Group call → roadmap (SFU LiveKit E2E).
- **Controls**: đọc tin của con + duyệt danh bạ + quiet hours (server-side chặn gửi) + bật/tắt calls của con.
- **Transparency**: phụ huynh toggle banner giám sát trong UI con.
- **Tài khoản con**: 2 cách — phụ huynh tạo từ Settings, hoặc con tự đăng ký + mã gia đình 8 số (CSPRNG, single-use — tự rotate sau mỗi lần link).
- **Auth 2 lớp**: password (Supabase Auth) + face/biometric (WebAuthn serverless, PRF wrap identity private key).
- **Persistence**: tin nhắn + call logs lưu Postgres; media call không qua server (P2P).
- **Realtime**: Supabase Realtime — `postgres_changes` messages, Broadcast typing/receipts + call signaling, Presence.
- **Frontend**: Next.js (App Router, TS) + Tailwind + PWA (`@serwist/next`), deploy Vercel.
- **Features MVP**: text + emoji, ảnh/file encrypted, typing, read receipts, presence, voice/video call 1-1.
- **UI language**: tiếng Việt. **Theme**: auto dark/light system. **Look**: cute/thân thiện — rounded font Nunito, multi-hue conv themes, emoji avatars. **Nav**: header + FAB.

---

## PHẦN 0 — SECURITY MODEL (ai đọc/nghe được gì)

| Ai | Đọc/nghe được |
|---|---|
| Member của conv | Toàn bộ tin nhắn conv + calls trong conv |
| Phụ huynh của con | **Chỉ** tin nhắn con gửi + call logs metadata (con gọi cho ai, lúc nào, bao lâu). **Nội dung call: không** — P2P E2E |
| Server/admin/Supabase | Chỉ ciphertext + metadata. Signaling messages đi qua realtime channel nhưng chỉ là SDP/ICE blobs (HMAC-signed — MAC bắt buộc, unsigned bị reject) |
| Người ngoài | Không — RLS + crypto |

**Giới hạn thẳng thắn:**
- Metadata không giấu được. Parent thấy conv list + call logs của con (đúng mục đích oversight).
- Member bị kick vẫn đọc được history cũ (rotate sender key chỉ chặn tin mới).
- MVP chưa có safety numbers → server độc hại *lý thuyết* MITM public key — nhưng bị **phát hiện**: unlock verify cặp priv/pub trong backup blob (mismatch → fail-closed `'key-mismatch'`) + so blob-pub với `profiles.identity_public_key` → key-swap bị flag + re-publish; `publicKeyFingerprint` hiển thị trong EnrollSheet để 2 thiết bị đối chiếu tay. Signaling call HMAC-sign bằng pairwise ECDH và verify **fail-closed** (unsigned → reject luôn) → MITM call cần biết private key một bên.
- Sender-key oversight tin cậy vào client con (client con wrap key cho parent; client bị sửa → không wrap). Bản chất E2E oversight; app là client duy nhất → MVP chấp nhận.
- **Call monitor**: pure E2E P2P, server/peer ngoài 2 đầu không chạm media → parent không nghe được. Control duy nhất: cho phép/cấm + xem logs.
- iOS PWA: app background → call drop (iOS suspend JS). CallKit = native only — roadmap nếu cần.
- Plaintext tồn tại trên device member — ai cầm máy đã unlock đọc được (bản chất mọi app).

---

## PHẦN 1 — FAMILY & PARENTAL OVERSIGHT

### 1.1 Sender keys & oversight crypto

```
Mỗi member trong conv: 1 sender key AES-GCM-256 + key_version
  audience = [mọi member khác] + [parents của mình, nếu là child]

Child A trong conv A↔B:
  wrap(senderKey_A, ECDH(A_priv→B_pub))   → B đọc tin A
  wrap(senderKey_A, ECDH(A_priv→C_pub))   → C (parent A) đọc tin A
Child B:
  wrap(senderKey_B, ECDH(B_priv→A_pub))   → A đọc tin B
  wrap(senderKey_B, ECDH(B_priv→D_pub))   → D (parent B) đọc tin B

Parent C: chỉ có key_A → tin B = ciphertext vĩnh viễn.
```

- **Identity private key không rời device** — chỉ sender key (symmetric, per-conv) được share cho parent.
- Sender key sinh **lazy** lúc join/first-send → wrap cho audience → insert `conversation_member_keys`.
- **Parent mới join family**: con chạy "audience sync" lúc login — so parents hiện có vs audience rows, re-wrap key bù thiếu.
- **Rotate**: member bị kick → member còn lại rotate sender key (key_version+1), wrap lại audience mới.
- Parent unwrap 100% client-side.

### 1.2 Flows tạo tài khoản con

**A — phụ huynh tạo**: Settings → "Thêm con" → `POST /api/family/child` (admin.createUser, pseudo-email `{username}@child.internal`, random password, `family_members role=child`) → con login → keygen → enroll face. Caller phải là verified parent (dad/mom) — route reject child caller và trả 403 NOT_VERIFIED nếu chưa được operator duyệt.

**B — con tự đăng ký + mã**: parent lấy invite code 8 chữ số (CSPRNG, TTL 24h, single-use — tự rotate sau mỗi link thành công) → con register → nhập code → `POST /api/family/link` → `family_members role=child` → keygen → wrap self. Link thành công → push notify parents.

### 1.3 Controls (`child_controls`)

| Control | Cơ chế |
|---|---|
| Duyệt danh bạ | Child tạo DM/group invite cần `approved_contacts`, nếu không → `contact_requests` → parent duyệt. RLS gate `is_approved_contact` trên insert members |
| Quiet hours | RLS `with check NOT is_quiet_blocked(auth.uid())` trên `messages` insert — server chặn gửi. UI composer disabled |
| Calls | `calls_enabled bool` — client con chặn nút call + callee auto-decline nếu gọi tới; callee check `calls_enabled` của peer khi nhận. Note: enforcement client-side (signaling qua broadcast không qua RLS), RLS chỉ ghi `call_logs` |
| Monitoring banner | `show_monitoring_banner` toggle → banner ở UI con |

### 1.4 Màn hình parent

```
/family                          con + requests + invite code
/family/[childId]                convs + call logs của con
/family/[childId]/settings       quiet hours, monitoring, calls toggle
/family/[childId]/chat/[convId]  read-only monitor
```

**Monitor view**: tin con plaintext, tin peer `🔒 Tin nhắn riêng tư` + timestamp. Call logs rows: "📞 Gọi đi/đến · 5p32s · hôm qua" — không có nội dung.

### 1.5 Trust chain & whitelist (role model)

- **Role model**: `family_members.role` = `dad`/`mom`/`child`/`family_member`. Chỉ **dad+mom** đọc được tin nhắn con (sender-key audience wrap) + mời thành viên; `family_member` (ông/bà/người nhà) **không** đọc tin. Mỗi family tối đa 1 dad + 1 mom (schema constraint, partial unique).
- **Trust chain**: root parent của mỗi family phải được **operator duyệt tay** (`profiles.parent_verified`, method `manual` — runbook `docs/db-schema.md` §Vận hành whitelist phụ huynh). Không verified → không tạo được family (route 403 NOT_VERIFIED). Co-parent + family_member do root mời qua `family_invites` (routes `/api/family/invites` + accept/decline, service-role writes) — **không còn self-service parent**: ai tự đăng ký cũng chỉ là account thường.
- **DEFER (chủ dự án)**: "trẻ tự rời family" deferred — khi build: cooldown 48h reversible + notify parent + orphan giữ data, re-link bằng mã mới. Rate-limit `family/link` deferred (mã 8 số single-use entropy 10^8 → brute-force bất khả thi thực tế; rate-limit infra chung = finding M1 của audit 2026-10-01).

---

## PHẦN 2 — UX/UI DESIGN

### 2.1 Design language — "friendly, cute, sạch" (audience: trẻ em + phụ huynh nữ)

- **Vibe**: Messenger Kids gặp LINE — mềm, tươi, đáng yêu nhưng không rối. Content vẫn là vua.
- **Font**: **Nunito** (`next/font/google`, rounded sans — thân thiện, dễ đọc cho trẻ). Heading semibold/bold, body regular. Alt: Quicksand.
- **Theme**: auto `prefers-color-scheme`. Base mềm, ấm (không zinc xám lạnh):
  - Light: bg `#FBFAFE`, surface `white`, text `slate-800`
  - Dark: bg `#14121C` (warm charcoal), surface `#1E1B29`, text `slate-100`
- **Multi-hue conv themes** (điểm nhấn chính): mỗi conversation chọn 1 trong ~10 preset pastel — `sky`, `blue`, `pink`, `mint`, `lavender`, `peach`, `coral`, `lilac`, `sunshine`, `rose`. Own bubble = theme color (soft gradient 2 tông cùng hue, kiểu Messenger); other bubble = surface; composer accent, ticks, unread badge, header tint đều follow. Conv mới default `sky`. Đổi theme = member bất kỳ đổi trong `/chat/[id]/info` → lưu `conversations.theme_color`.
- **Emoji avatars**: default avatar = emoji user chọn + nền gradient pastel (trẻ em không cần ảnh thật). `profiles.avatar_emoji` + `avatar_bg`.
- **Radius**: bo lớn — bubble 20-22px (neo 6px), card/sheet 20-24px, nút/input pill.
- **Motion springy**: `cubic-bezier(0.34,1.56,0.64,1)` — bubble pop-in, FAB press scale 0.92, badge bounce, theme đổi → color transition mượt.
- **Micro-joy**: emoji-only message render jumbo size, double-tap react ❤️, confetti nhẹ khi tạo group, empty states emoji lớn + câu thân thiện ("Chưa có tin nhắn nào — gửi lời chào đi nè! 👋").
- Touch ≥44px; spacing 4px; 🔒 E2E nhỏ dưới header; banner giám sát tone nhẹ (👁, không doạ).

### 2.2 Sitemap

```
/splash → redirect
/login, /register        (3-step + family code cho con)
/chats                   màn chính
/new                     new DM/group (child: gated contacts)
/chat/[id]               conversation + call buttons
/chat/[id]/info          group info
/settings                profile, devices, security, theme, logout
/family, /family/[childId](+/settings, /chat/[id])   parent monitor
/call/[id]               in-call screen (overlay route)
```

Header + FAB; desktop ≥768px 2 pane.

### 2.3 Wireframes

**Unlock:**
```
┌─────────────────┐
│    ┌─────┐      │
│    │ 🔒  │      │
│    └─────┘      │
│   Chào, Nam     │
│ ┌─────────────┐ │
│ │ 😃 Mở khoá   │ │  WebAuthn.get() auto-prompt
│ └─────────────┘ │
│  Dùng mật khẩu? │
└─────────────────┘
```

**`/chats`:**
```
┌─────────────────┐
│ ○ PrivateChat ⚙ │
│ ┌─────────────┐ │
│ │ 🔍 Tìm kiếm │ │
│ └─────────────┘ │
│ ╭─╮ Anh  ●     │
│ ╰─╯ Nhớ check..│
│        14:32  ② │
│ ╭─╮ Team Nhà   │
│ ╰─╯ đang gõ... │
│            ┌──┐ │
│            │✎│ │
│            └──┘ │
└─────────────────┘
```

**`/chat/[id]`** (con + banner):
```
┌─────────────────┐
│ ← ╭─╮ Anh 📞 📹 │  call buttons phải header
│   🔒 E2E        │
│ 👁 Phụ huynh có │
│  thể đọc tin con│
│ ─── Hôm nay ─── │
│   ╭──────────╮  │
│   │ Alo alo  │  │
│   ╰──────────╯  │
│  ╭──────────╮   │
│  │ Nghe nè  │ ✓✓│
│  ╰──────────╯   │
│ [+] [ tin... ]😊│
│          [ ➤ ]  │
└─────────────────┘
```

**In-call `/call/[id]`** (mobile-first, video):
```
┌─────────────────┐
│  ┌───────────┐  │  ← remote video fullscreen
│  │           │  │
│  │     ┌───┐ │  │  ← self PiP góc (drag được)
│  │     │me │ │  │
│  │     └───┘ │  │
│  └───────────┘  │
│ Anh · 02:41  🔒 │
│                 │
│  🎤   📹   🔊   │
│  ┌─┐  ┌─┐  ┌─┐  │
│  └─┘  └─┘  └─┘  │
│       [ 📕 ]    │  ← end call đỏ giữa
└─────────────────┘
```
Incoming call: fullscreen overlay (avatar lớn, tên, "Cuộc gọi đến…", [Từ chối] xám / [Nghe] xanh). Voice-only: avatar lớn + waveform idle.

**`/family`**: như trước (con + requests + code). Quiet hours: composer → "🌙 Giờ nghỉ — quay lại lúc 06:00".

### 2.4 Flows quan trọng

**Register parent**: email+password → username → keygen → enroll face (hiện publicKeyFingerprint) → backup → `/chats`.
**Register child (B)**: username+password → family code → keygen → enroll face → wrap self → `/chats`.
**Unlock**: UnlockScreen → WebAuthn.get() → PRF unwrap (blob v2 verify cặp priv/pub — mismatch fail-closed; so blob-pub vs server-pub để phát hiện key-swap) → `/chats`.
**Parent monitor**: `/family` → con → conv → `MessageList readOnly` + `LockedBubble` cho peer msgs; tab "Cuộc gọi" = `call_logs`.
**Gửi tin**: lazy sender-key → wrap → optimistic (🕐→✓→✓✓). Fail → ⚠️ retry.
**Call 1-1**:
```
A tap 📹 → check calls_enabled + approved → insert call_logs(ringing)
  → broadcast signal 'call.offer' (SDP, HMAC-signed bằng ECDH shared)
B: incoming overlay (ringtone) → accept → WebRTC answer/ICE qua broadcast
→ P2P DTLS-SRTP → in-call screen → end → update call_logs duration
MAC bắt buộc mọi tín hiệu (offer/answer/ice/hangup) — không MAC hợp lệ →
reject luôn (kể cả signer chưa sẵn); incoming qua inbox user:{uid} thêm
cross-check call_logs status='ringing' (không fake được row của người khác)
Timeout 30s không nghe → status missed → system message "Cuộc gọi nhỡ"
Callee decline → status declined. Child bị calls_enabled=false → callee auto-decline + caller thấy "Bên kia đang tắt cuộc gọi".
```
**Đính kèm**: picker → "Đang mã hoá..." → send; recipient download → decrypt → blob URL → viewer.

### 2.5 Component inventory

| Component | Ghi chú |
|---|---|
| `MessageList` (`readOnly`), `ChatBubble`, `ComposerBar` (quiet state), `TypingBubble`, `MessageTicks`, `DateSeparator`, `AttachmentBubble`, `ImageViewer`, `LockedBubble`, `ReactionHeart`, `ThemePicker` | chat |
| `MessageActionSheet` (long-press), `AttachmentPicker`, `ReplyPreviewBar`, `ChatHeader` (call buttons + monitoring banner slot) | chat overlays |
| `ConversationList`, `ConversationItem`, `SearchBar`, `NewChatSheet`, `ChatsHeader`, `ContactRow` | chats |
| `CallScreen`, `IncomingCall`, `CallControls`, `CallLogItem`, `MicCamPrompt` | calls |
| `UnlockScreen`, `PasswordForm`, `EnrollFace`, `FamilyCodeInput`, `PassphraseSheet` (fallback unlock) | auth |
| `ChildCard`, `ContactRequestCard`, `QuietHoursPicker`, `MonitoringToggle`, `MonitoringBanner`, `CallsToggle`, `InviteCodeCard`, `MemberRow` | family |
| `Dialog`, `ConfirmDialog`, `Sheet`, `Switch`, `Input`, `ListRow`, `SegmentedControl`, `Icon` (điểm swap icon lib duy nhất), `Header` | ui primitives |
| `Avatar` (emoji+gradient), `EmojiAvatarPicker`, `PresenceDot`, `UnreadBadge`, `EmptyState`, `InstallPrompt`, `NotificationPrompt`, `Toast`, `Spinner`, `Button` | ui misc |

### 2.6 Mobile mechanics

- `100dvh` flex; safe-area; `interactive-widget=resizes-content`; `visualViewport` fallback.
- `flex-col-reverse` list; optimistic; skeleton; `touch-action: manipulation`; vibrate(8).
- PWA standalone, maskable icon, iOS splash. Call screen: `wakeLock` API giữ màn sáng.
- getUserMedia: iOS PWA 15+ OK; xin quyền mic/cam lúc call lần đầu (không xin trước).

---

## PHẦN 3 — PROJECT SKELETON

```
D:\web\privatechat\
├── app/
│   ├── layout.tsx                  # fonts, theme, viewport meta, SW register
│   ├── page.tsx                    # splash → redirect
│   ├── globals.css                 # tokens, safe-area, bubble, animations
│   ├── manifest.ts
│   ├── (auth)/ layout.tsx, login/page.tsx, register/page.tsx
│   ├── (app)/
│   │   ├── layout.tsx              # guard session+unlock → realtime provider
│   │   ├── chats/page.tsx
│   │   ├── new/page.tsx
│   │   ├── chat/[id]/page.tsx
│   │   ├── chat/[id]/info/page.tsx
│   │   ├── call/[id]/page.tsx      # in-call overlay
│   │   ├── settings/page.tsx
│   │   ├── family/page.tsx
│   │   ├── family/[childId]/page.tsx            # convs + call logs tab
│   │   ├── family/[childId]/settings/page.tsx
│   │   └── family/[childId]/chat/[id]/page.tsx  # monitor read-only
│   └── api/
│       ├── webauthn/register/options|verify/route.ts
│       ├── webauthn/unlock/options|verify/route.ts
│       ├── keys/backup/route.ts                # GET/PUT identity key, gated
│       ├── family/child/route.ts               # admin.createUser con
│       ├── family/link/route.ts                # link bằng invite code
│       └── family/invite/rotate/route.ts
├── components/
│   ├── auth/    UnlockScreen, PasswordForm, EnrollFace, FamilyCodeInput
│   ├── chats/   ConversationList, ConversationItem, SearchBar, NewChatSheet
│   ├── chat/    MessageList, ChatBubble, ComposerBar, TypingBubble,
│   │            MessageTicks, DateSeparator, AttachmentBubble,
│   │            ImageViewer, LockedBubble
│   ├── call/    CallScreen, IncomingCall, CallControls, CallLogItem
│   ├── family/  ChildCard, ContactRequestCard, QuietHoursPicker,
│   │            MonitoringToggle, MonitoringBanner, CallsToggle
│   └── ui/      Avatar, PresenceDot, UnreadBadge, Sheet, EmptyState,
│                InstallPrompt, Spinner, Button
├── lib/
│   ├── crypto/  identity.ts, sender-key.ts, message.ts, file.ts,
│   │            keystore.ts, audience.ts, signal-hmac.ts
│   ├── call/    rtc.ts (RTCPeerConnection wrapper), signaling.ts, use-call.ts
│   ├── supabase/ client.ts, server.ts, admin.ts
│   ├── realtime/ channels.ts, presence.ts
│   ├── hooks/   use-*.ts (conversations, messages, presence, typing,
│   │            unlock, keyboard, family, monitor)
│   ├── stores/  unlock.ts, chat.ts, family.ts, call.ts   # zustand
│   ├── db/      index.ts (Dexie), outbox.ts              # local persistence
│   └── utils/   format.ts, ids.ts
├── supabase/migrations/
│   ├── 0001_schema.sql       # profiles, conversations, members, member_keys, messages, call_logs
│   ├── 0002_rls.sql          # member policies + helpers
│   ├── 0003_storage.sql      # attachments bucket + policies
│   ├── 0004_realtime.sql     # publication
│   ├── 0005_family.sql       # families, members, contacts, requests, controls
│   └── 0006_family_rls.sql   # parent-read exception, approval gate, quiet hours
├── public/ icons/, splash/, ringtone.mp3
├── middleware.ts
├── next.config.ts, tailwind.config.ts, serwist config
└── .env.local                  # SUPABASE_URL/ANON, SERVICE_ROLE, WEBAUTHN_RP_ID/ORIGIN, TURN_URL/TURN_USER/TURN_PASS
```

**State**: zustand — `unlockStore`, `chatStore`, `familyStore`, `callStore` (RTCPeerConnection + call state). Plaintext keys không persist. Local persistence: Dexie/IndexedDB — chỉ ciphertext (xem §Offline).

---

## PHẦN 4 — BACKEND & DB SCHEMA

### Kiến trúc

```
[Next.js PWA client]                              [Vercel serverless]
  WebCrypto: identity/sender keys, msg/file enc      /api/webauthn/*
  WebRTC P2P media (DTLS-SRTP) ──────────────► peer  /api/keys/* + /api/family/*
        |                                                  |
        +---------------- Supabase ------------------------+
          Auth | Postgres (RLS, ciphertext) | Storage (blobs)
          Realtime: postgres_changes + broadcast + presence
                        + broadcast = call signaling channel
```

### Crypto model

- Identity ECDH P-256/user; private key wrap self (PRF/passphrase→PBKDF2) → `user_key_backups`. Không escrow identity key. **Backup blob v2** = JSON `{v:2, priv pkcs8 b64url, pub JWK}` — wrap cặp priv+pub **cùng nhau**; unlock unwrap xong verify cặp priv/pub (exportKey JWK so sánh) → mismatch = fail-closed `'key-mismatch'`; sau unlock so blob-pub với `profiles.identity_public_key` → mismatch = phát hiện key-swap → re-publish pubkey thật + warning; blob v1 legacy vẫn unwrap được + re-save v2 opportunistic; `publicKeyFingerprint` hiển thị trong EnrollSheet để 2 thiết bị đối chiếu.
- **Step-up khóa/backup (chống stolen-session)**: DELETE credential + PUT backup (kể cả row passphrase) yêu cầu backup-ticket HOẶC password re-auth (pattern reset-request); enroll credential MỚI khi đã có ≥1 credential cần password re-auth (0 credential = onboarding, không yêu cầu); chặn xoá credential cuối khi 0 kênh khôi phục khác; push `{type:'security'}` "Khóa/backup của bạn vừa được thay đổi" cho chính user sau mọi thao tác phá hủy.
- **Sender key** AES-GCM-256 per (member × conv); wrap audience = members + parents(của child) bằng `AES-GCM(HKDF(ECDH(owner_priv, aud_pub)))`.
- Message: IV 12B + AES-GCM(senderKey[v], JSON `{text?, attachments?, reply_to?}`); `key_version` = version sender key.
- File: random AES-256 → ciphertext → bucket `attachments` `{conv_id}/{msg_id}/...`; fileKey trong message ciphertext (sender-key scope — parent đọc được file con gửi ✓).
- **Calls**: P2P DTLS-SRTP (E2E transport — media không qua server). Signaling SDP/ICE qua broadcast `conv:{id}` (hoặc `user:{id}`), mỗi signaling msg kèm `HMAC(payload, HKDF(ECDH(myPriv, peerPub)))` — **MAC bắt buộc, không MAC hợp lệ → reject (fail-closed)** → chống server MITM fingerprint → đủ cho MVP; Insertable Streams/SFrame để roadmap (chỉ cần khi có SFU group calls).
- Rotate sender key khi kick member. ⚠️ Không forward secrecy — roadmap ratchet.

### Schema

> Chi tiết đầy đủ (DDL, RLS policies, helpers, triggers, storage, realtime publication, checklist): **`docs/db-schema.md`** — tách riêng để doc này gọn. Đọc doc đó trước khi viết migrations.

Tóm tắt:

| Nhóm | Tables |
|---|---|
| Core chat | `profiles`, `conversations`, `conversation_members`, `conversation_member_keys` (sender keys per audience), `messages`, `message_reactions`, `call_logs` |
| Family | `families`, `family_members` (role dad/mom/child/family_member), `family_invites` (mời dad/mom/family_member — service-role writes), `approved_contacts`, `contact_requests`, `child_controls` (quiet hours, calls_enabled, monitoring banner) |
| Notifications | `push_subscriptions` |
| Service-role only | `webauthn_credentials`, `webauthn_challenges`, `user_key_backups` |

RLS ý chính: member-only + `is_parent_of_member` cho parent-read; insert messages cần `sender_id=auth.uid()` + `NOT is_quiet_blocked`; `member_keys` select chỉ `audience_id=self`; child gate qua `is_approved_contact`; storage bucket `attachments` private theo conv path.

### Realtime

- `postgres_changes` `messages` delivery (+ `call_logs` insert → incoming call trigger trên callee client).
- Broadcast `conv:{id}`: typing, receipt, **call signaling** (`call.offer/answer/ice/hangup`, payload HMAC-signed — MAC bắt buộc, unsigned bị reject).
- Broadcast `family:{id}`: contact_request notify.
- `presence:global`. Ephemeral không ghi DB (trừ call_logs = record cố ý).

### Call signaling chi tiết

```
A: create offer → broadcast {type:'call.offer', sdp, media, call_id, mac}
B: incoming overlay (qua call_logs insert hoặc broadcast) → accept:
   broadcast {type:'call.answer', sdp, call_id, mac}
   ICE candidates trickle qua broadcast {type:'call.ice', candidate}
Media: P2P DTLS-SRTP (STUN free; TURN qua env config — Metered/Cloudflare
   Calls free tier, hoặc coturn self-host sau)
Hangup/timeout/decline → update call_logs + broadcast hangup
mac = HMAC(payload, HKDF(ECDH(my_priv, peer_pub))) — MAC BẮT BUỘC mọi tín hiệu
   (offer/answer/ice/hangup + call.incoming qua inbox): không MAC hợp lệ →
   reject LUÔN, kể cả signer==null (hết "degraded accept"); client không
   gửi mac=''; verify trước khi apply SDP
call.incoming qua inbox user:{uid}: ngoài MAC, cross-check call_logs row
   status='ringing' (cl_insert yêu cầu caller_id=auth.uid() → attacker
   không thể tạo row impersonate người khác)
```

### Notifications — 3 lớp

**Lớp 1 — Web Push (notification thật khi app đóng):**
- SW (serwist) + Push API + VAPID; gửi bằng `web-push` trên Vercel serverless.
- Trigger: Supabase Database Webhook trên `messages`/`call_logs`(ringing)/`contact_requests` insert → `POST /api/push/send` (internal secret) → web-push tới `push_subscriptions` của đúng audience (members trừ sender; contact_request → parents của child).
- **E2E-safe payload**: chỉ `{conv_id}` / text generic "Tin nhắn mới" / "📞 Cuộc gọi đến" — không đưa content vào push (payload qua push service Google/Apple). User mở app → fetch + decrypt.
- Quiet hours: send function check `child_controls` → suppress push cho child trong khung cấm.
- Platform: Android/desktop Chrome hoạt động **kể cả không cài app**; iOS **chỉ khi PWA installed** + iOS 16.4+.
- Badge: `navigator.setAppBadge(unread)` trên installed PWA.

**Lớp 2 — In-app (app đang mở):** toast khi tin ở conv khác + sound/vibrate + `document.title` flash `(3)` + favicon dot. Luôn hoạt động 100%.

**Lớp 3 — iOS gap (3 kênh, xếp theo độ tin cậy):**
1. `InstallPrompt` "Thêm vào Màn hình chính để nhận thông báo 🔔" — iOS installed → Web Push đầy đủ. Kênh chính.
2. **Email ping** qua module `lib/email` pluggable (`EMAIL_PROVIDER` env):
   - `gmail` (default, free): nodemailer + Gmail SMTP + App Password — ~500/ngày, đủ cho scale gia đình, $0 mãi. Cần Gmail account riêng + 2FA → App Password. Không analytics; giữ transactional, volume thấp.
   - `resend` (upgrade): 100/ngày free + dashboard + React Email templates — switch khi cần.
   - (Supabase built-in email chỉ dành auth flows — không dùng.) contact request / missed call → email ngay; tin nhắn mới → email nếu chưa đọc sau ~15p (digest, chống spam). Content không vào email (chỉ "Bé An vừa gửi tin nhắn mới"). Route event của con → **email thật của phụ huynh** (con dùng pseudo-email). Kênh phụ chính cho iOS.
3. **`GET /api/notify/check?key=<token>`** (power-user option): trả `{unread, pending_requests, missed_calls}` → iOS Shortcuts "Get URL" → "Show Notification". Lưu ý: Shortcuts không poll background mỗi phút được — chỉ Time-of-Day automations (định kỳ thưa) hoặc bấm tay. Cung cấp như recipe trong Settings, không phải kênh chính.

**Permission UX**: không hỏi lúc load — prompt sau khi user gửi tin đầu tiên, hoặc toggle trong Settings kèm trạng thái per-device. Roadmap: per-conv mute.

### Offline & local persistence (Dexie/IndexedDB)

- **`lib/db/`** Dexie schema: `messages` (ciphertext + meta), `conversations` (list + preview), `outbox` (tin chờ gửi).
- **E2E rule**: IndexedDB chỉ chứa **ciphertext** — decrypt khi render vào memory. Lưu plaintext = vỡ E2E ngay trên device (XSS/ai cầm máy đọc hết). Exception: decrypted blob ảnh qua Cache API (trade-off egress đã chấp nhận — `docs/scaling.md` §4).
- **Read path**: mở conv → render IndexedDB ngay (instant, kể cả offline) → realtime merge tin mới. Conv list tương tự → cold start nhanh.
- **Write path / outbox**: gửi → encrypt ngay (sender key trong memory) → push `outbox` + optimistic bubble 🕐 → try send → offline thì giữ queue → flush trên `'online'` event + app resume.
- **Background Sync**: chỉ là progressive enhancement (Chrome/Android) — Safari iOS **không support** `sync` event → không dựa vào, flush on online/resume là cơ chế chính.
- **App shell**: serwist precache + `/~offline` fallback (đã scaffold).
- **Eviction**: cap ~500 msgs/conv local; blob cache LRU. Tin bị server xoá (retention) → xoá local theo.

### Serverless API

```
POST /api/webauthn/register/options|verify  (enroll credential MỚI khi đã có ≥1
                                             credential → password re-auth)
POST /api/webauthn/unlock/options|verify
DELETE /api/webauthn/credentials            (step-up backup-ticket HOẶC password
                                             re-auth; chặn xoá credential cuối)
GET/PUT /api/keys/backup                     (GET gated assertion; PUT cần
                                             backup-ticket HOẶC password re-auth)
POST /api/family/child                       admin.createUser con
POST /api/family/link                        link bằng invite code
POST /api/family/invite/rotate               đổi code (8 số CSPRNG, single-use — auto-rotate sau link)
POST /api/family/invites (+ accept/decline) mời dad/mom/family_member vào family (verified parent only)
POST /api/push/subscribe                     lưu push subscription
POST /api/push/unsubscribe                   xoá subscription
POST /api/push/send                          internal (webhook → web-push), secret header
GET  /api/notify/check?key=...               poll endpoint cho iOS Shortcuts (token-scoped, trả counts)
POST /api/notify/email                       internal (webhook → Resend), digest/urgent rules
```

Env server-only: `SUPABASE_SERVICE_ROLE_KEY`, `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGIN`, `TURN_URL/USERNAME/CREDENTIAL`, `VAPID_PUBLIC/PRIVATE_KEY`, `PUSH_WEBHOOK_SECRET`, `EMAIL_PROVIDER`, `GMAIL_USER` + `GMAIL_APP_PASSWORD` (hoặc `RESEND_API_KEY`).

---

## PHẦN 5 — IMPLEMENTATION PHASES

1. **Scaffold**: create-next-app (TS, Tailwind, App Router) + serwist + env + supabase clients + globals tokens.
2. **UI shell + components** (mock data): 100dvh/safe-area, header+FAB, component inventory → duyệt visual.
3. **Supabase setup**: project free (`ap-southeast-1`) → migrations 0001–0006 → bucket → RLS → realtime.
4. **Auth layer 1**: Supabase email/password + middleware + login/register.
5. **WebAuthn layer**: API routes + enroll + unlock.
6. **Crypto core**: identity keygen → wrap → backup → unwrap; sender-key + audience wrap.
7. **Family system**: create/invite code, `/api/family/child`, link, audience sync, RLS family.
8. **Conversations + contact gate**: search, DM, group, conv list + preview + unread.
9. **Chat view + offline**: message list + composer + subscribe + optimistic; quiet state; monitoring banner; **Dexie cache (ciphertext) + outbox queue + flush on online**.
10. **Ephemeral**: typing, receipts, presence, family notify.
11. **Calls 1-1**: rtc.ts + signaling broadcast + HMAC + CallScreen/IncomingCall + call_logs + calls_enabled gate.
12. **Parent dashboard**: `/family` screens + monitor view + controls.
13. **Attachments + polish/deploy**: file pipeline, install prompt, Vercel, RP_ID + TURN production.

## Verification

- `npm run build`, `tsc --noEmit`, lint clean.
- Manual E2E **4 roles** (parent C, child A, child B, parent D): link 2 families → duyệt contact → A↔B DM → C chỉ đọc tin A (tin B placeholder), D chỉ đọc tin B → quiet hours chặn gửi (insert thẳng API phải bị RLS refuse) → toggle banner → call A↔B (voice + video, kiểm tra P2P + logs ghi đúng) → calls_enabled=false → call bị decline → parent-parent DM pure E2E.
- RLS tests: parent không insert `sender_id = child`; parent không select `member_keys` audience ≠ self; unapproved contact → conv insert fail.
- Privacy audit: network/DB chỉ ciphertext; call media flow P2P (chrome://webrtc-internals).
- Lighthouse PWA; HTTPS deploy test WebAuthn + camera/mic trên mobile thật.

## Risks / considerations

- **Oversight tin cậy client con** — con wrap sender key cho parent; client bị sửa → không wrap. Bản chất E2E oversight.
- **Calls không monitor được** (đã chốt) — parent chỉ có logs + on/off. Nếu sau này cần nghe: con forward mic stream tới parent (mirror sender-key model) — thiết kế sẵn trong roadmap, không block.
- **iOS PWA call drop khi background/lock** — limitation nền tảng; roadmap native wrapper (Capacitor + CallKit) nếu cần.
- **TURN cần server** — free tier Metered/Cloudflare Calls; bandwidth có hạn. P2P fail ~20% nếu không có TURN.
- **Parent mới join family** → con online sync audience mới wrap key cũ.
- **PRF support** chưa phổ quát → passphrase fallback.
- **WebAuthn domain cố định** — test face trên production domain.
- **Supabase free**: 200 conns / 2M msgs/tháng / 500MB / 1GB files / pause 1 tuần idle — với connection discipline + compress ảnh + retention thì gánh ~100-150 concurrent; quá mức → Pro $25/mo gỡ gần hết. **Chi tiết giảm tải: `docs/scaling.md`**.
- **Quiet hours**: chặn gửi server-side ✓; đọc/nhận vẫn được; calls trong quiet hours — gate `calls_enabled` style check phía callee (client) — note MVP chặn lỏng ở đây.
- **Re-key group kick**: history cũ đọc được (chấp nhận).
- **Parent biết password con** → impersonate được nếu login hẳn — option nâng cao: child passkey-only.

## Dependencies chính

`next`, `react`, `tailwindcss`, `@supabase/supabase-js` + `@supabase/ssr`, `@simplewebauthn/server` + `@simplewebauthn/browser`, `@serwist/next`, `zustand`, `emoji-picker-element`, `dexie`, `nodemailer` (+ `@types/nodemailer`), `web-push` (+ `@types/web-push`). Crypto: WebCrypto + WebRTC native — không libsodium, không call SDK cho MVP.
