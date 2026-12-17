# Work Plan v2 — 5 agents, zero file conflicts

Nguyên tắc: **mỗi file đúng 1 owner** (path ownership). Cần thứ gì ngoài scope →
import qua interface đã freeze, không sửa file người khác.

## Luật chung

- **CẤM sửa**: `package.json`, `package-lock.json`, `env.example`, `AGENTS.md`,
  `generalplan.md`, `docs/*` ngoài doc của mình. Dep/env mới → comment TODO,
  integrator merge.
- UI tiếng Việt; touch target ≥44px; dark mode qua CSS vars.
- Done = `npx tsc --noEmit` + `npm run lint` sạch.

## Ownership matrix

| Agent | Domain | Scope độc quyền | Tasks |
|---|---|---|---|
| **A1 · UI Core** | Design system + chat UI | `app/globals.css`, `app/layout.tsx`, `components/ui/**`, `components/chat/**`, `components/chats/**`, `components/auth/{PasswordForm,FamilyCodeInput}.tsx`, `components/family/MonitoringBanner.tsx` *(exception — render trong chat)*, `app/(app)/{chats,chat,new,settings,layout.tsx}`, `app/(auth)/**`, `lib/hooks/use-keyboard.ts`, `components/screens/**` (ref) | Tokens + 10 pastel themes → ui primitives (Dialog/ConfirmDialog/Sheet/Switch/Input/ListRow/SegmentedControl/Icon/Header...) → chat UI + chats list + auth forms, **mock data** qua frozen interfaces |
| **A2 · Crypto & WebAuthn** | E2E layer | `lib/crypto/**`, `lib/keys/**`, `lib/stores/unlock.ts`, `lib/hooks/use-unlock.ts`, `app/api/webauthn/**`, `app/api/keys/**`, `components/auth/{UnlockScreen,EnrollFace,PassphraseSheet}.tsx`, `docs/crypto.md` | identity gen/wrap/unwrap, sender-key + audience wrap, encrypt/decrypt API, WebAuthn 4 routes + PRF, unlock flow, key backup |
| **A3 · DB & Family** | Schema + family vertical | `supabase/migrations/**`, `lib/supabase/**`, `types/database.ts`, `app/api/family/**`, `app/api/notify/check/route.ts`, `proxy.ts`, `components/family/**` *(trừ MonitoringBanner)*, `app/(app)/family/**`, `lib/stores/family.ts`, `lib/hooks/{use-family,use-monitor}.ts`, `docs/db-schema.md` | 6 migrations từ docs/db-schema.md + generated types → family APIs (invite/child/link/rotate/approve) → family UI + parent monitor view (dùng `MessageList readOnly` của A1) |
| **A4 · Data layer** | Realtime + offline | `lib/realtime/**`, `lib/db/**` (Dexie), `lib/stores/{chat}.ts`, `lib/hooks/{use-messages,use-conversations,use-typing,use-presence}.ts` | channels/presence/typing thật → messages store: realtime merge ↔ Dexie ciphertext cache ↔ outbox queue + flush on online/resume |
| **A5 · Comms & PWA** | Calls + notifications + shell | `lib/call/**`, `lib/stores/call.ts`, `lib/push/**`, `lib/email/**`, `app/api/push/**`, `app/api/notify/email/**`, `supabase/functions/**`, `app/sw.ts`, `app/manifest.ts`, `next.config.ts`, `public/icons/**`, `components/call/**`, `app/(app)/call/**` | WebRTC + signaling HMAC + call UI → push subscribe/send → SW push+offline rules → manifest/icons/splash |

## Contracts freeze (integrator làm trước Wave 1)

```ts
// A2 → mọi người: lib/crypto/message.ts
encryptMessage(senderKey, plaintext): Promise<Ciphertext>
decryptMessage(senderKey, ciphertext): Promise<Plaintext>
getSenderKey(convId, ownerId): Promise<CryptoKey>   // unwrap audience

// A4 → A1: lib/stores/chat.ts
useMessages(convId): { messages: Msg[]; send(t): void; sendTyping(): void; markRead(): void }
// Msg.status: 'sending' | 'sent' | 'read' | 'queued'  ← outbox

// A5 → A1: lib/stores/call.ts
useCall(): { state; start(convId, media); accept(); decline(); hangup() }
```

- A3 xuất `types/database.ts` **đầu tiên** — mọi agent import type từ đây.
- A1 code UI với mock stores theo đúng signature trên → Wave 3 chỉ swap import.

## Điểm tiếp xúc (mount/cross-import đã giải quyết)

| Vấn đề | Giải pháp |
|---|---|
| `IncomingCall` (A5) phải mount trong `(app)/layout` (A1) | Component self-mounting (portal + subscribe callStore, render null khi idle) — A1 chỉ viết `<IncomingCall/>` 1 dòng |
| `MessageList` dùng cho parent monitor (A3) | A1 hỗ trợ prop `readOnly` + `LockedBubble` ngay từ đầu |
| `ChatHeader` (A1) có call buttons | Gọi `useCall()` của A5 qua frozen interface; `MonitoringBanner` slot từ A3 |
| `push_subscriptions` table | A3 migration; A5 chỉ gọi API routes |
| Webhook trigger push/email | A3 viết DB webhook config trong `docs/db-schema.md`; A5 implement endpoints |
| `conversations.theme_color` | A3 trong migration; A1 `ThemePicker` đọc field này |

## Waves

```
W0  Freeze contracts + types skeleton (integrator)
W1  song song:
    A3: migrations 0001–0006 + types/database.ts     → unblock tất cả
    A2: crypto primitives (self-contained)
    A1: tokens + ui primitives + mock stores shape
    A5: sw/manifest/icons + email module impl
W2  song song:
    A1: chat/chats/auth UI hoàn chỉnh với mock
    A2: webauthn routes + unlock flow (cần bảng A3)
    A3: family APIs + family components
    A4: realtime hooks + Dexie + outbox (cần types A3)
    A5: rtc.ts + signaling + call components
W3  integration:
    A4 swap mock stores → stores thật trong pages của A1 (PR touch giới hạn
       file page.tsx — A1 review merge, hoặc integrator làm)
    A3: family pages + monitor view gắn data thật
    A5: push subscribe gắn vào NotificationPrompt (A1 component — gắn qua props/event)
    A2: UnlockScreen gắn flow thật
```

**Wave 3 rule**: khi integration buộc phải sửa file người khác → mở PR riêng,
chỉ sửa điểm mount/import, owner review. Hoặc integrator làm luôn (file ít).

## Thứ tự merge

A3 (types/migrations) → A2 (crypto) → A4 (data) → A5 (comms) → A1 (UI) →
integrator pass: env.example tổng hợp, `npm i` deps khai báo, xoá
`components/screens/` khi port xong, chạy verification checklist
(generalplan §Verification).
