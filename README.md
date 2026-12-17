# PrivateChat

**End-to-end encrypted family chat PWA** — private messaging, voice/video calls, and parental supervision designed for families, with a built-in game platform for kids.

> Ứng dụng chat gia đình mã hóa đầu-cuối (E2EE): nhắn tin riêng tư, gọi thoại/video, giám sát con của cha mẹ, và 12 game cho trẻ 8–13 tuổi. UI tiếng Việt.

## Features

- **End-to-end encryption** — the server only ever stores ciphertext. Identity private keys never leave the device (WebCrypto, non-extractable).
- **Passwordless auth** — WebAuthn/passkeys (Face ID, fingerprint, platform authenticators) via SimpleWebAuthn.
- **Family supervision model** — role-based family structure:
  - `dad`/`mom` — can read children's messages (supervision), invite members
  - `family_member` — grandparents etc., no supervision access
  - `child` — supervised accounts with parent-controlled permissions (calls, games, contacts)
- **Voice & video calls** — WebRTC with expiring TURN credentials (Metered / Cloudflare), server never sees media.
- **Contact consent** — children can't talk to strangers; contact requests require mutual approval, with parent oversight.
- **12 built-in games** for kids 8–13 — pure-TypeScript engines (chess-like draughts, battleship with commit–reveal, snake, tetris, 2048, sudoku, minesweeper…), both solo and 2-player over E2E-encrypted sessions, plus a friend lobby.
- **PWA** — installable, offline-capable (Serwist service worker), dark-first UI, push notifications (Web Push/VAPID).
- **Privacy hardening** — relationship-scoped profiles, presence reciprocity, typing indicators toggle, disappearing-message-ready architecture, durable account deletion.

## Tech stack

| Layer | Tech |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, Tailwind CSS v4, zustand, Dexie (IndexedDB) |
| Crypto | WebCrypto API (non-extractable keys), sender-key lifecycle, E2E attachments |
| Backend | Supabase (Postgres + RLS + Realtime + Storage), service-role only for privileged ops |
| Auth | WebAuthn (`@simplewebauthn/server` + `/browser`) |
| Calls | WebRTC, TURN via Metered.ca / Cloudflare Calls |
| Push | web-push (VAPID) |
| PWA | Serwist |

Security architecture is documented in depth — see [`docs/crypto.md`](docs/crypto.md), [`docs/db-schema.md`](docs/db-schema.md), [`docs/flows/`](docs/flows/) (sequence diagrams), and the security audits in [`docs/security-audit-2026-10-01.md`](docs/security-audit-2026-10-01.md) / [`docs/security-performance-audit-2026-11-18.md`](docs/security-performance-audit-2026-11-18.md). The full product spec is in [`generalplan.md`](generalplan.md).

## Getting started

### Prerequisites

- Node.js 20+
- A Supabase project (free tier works)

### Setup

1. Clone the repo and install dependencies:

   ```bash
   npm install
   ```

2. Create `.env.local` from the template:

   ```bash
   cp env.example .env.local
   ```

   Fill in your Supabase URL/keys, WebAuthn config, TURN provider credentials, and VAPID keys — every variable is documented inline in `env.example`.

3. Apply the database migrations in [`supabase/migrations/`](supabase/migrations/) to your Supabase project (in order, `0001` → `0055`). The schema relies heavily on Row-Level Security — do not bypass it.

4. Run the dev server:

   ```bash
   npm run dev
   ```

5. Verify before contributing — all four must pass clean:

   ```bash
   npm run lint && npx tsc --noEmit && npm run build
   ```

   Game engine smoke tests:

   ```bash
   npx tsx scripts/smoke-engines.ts
   ```

## Security

PrivateChat is a security-first project: ciphertext-only server storage, extensive RLS policies, audited privilege paths, and commit–reveal schemes for hidden-information games. If you find a vulnerability, please report it responsibly — see [SECURITY.md](SECURITY.md).

## License

[GPL-3.0](LICENSE) — you may use, study, share, and modify this software, but derivative works must remain open source under the same license.

## Acknowledgements

UI design references in `design/` were exported from [Stitch](https://stitch.withgoogle.com/). Game engines are original TypeScript implementations written to the reference rules of classic games; the only game dependency is `draughts` (checkers rules).
