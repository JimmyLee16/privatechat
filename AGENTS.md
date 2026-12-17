<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

---

# PrivateChat — project notes

E2E encrypted family chat PWA (Next.js 16 App Router + Tailwind v4 + Supabase + WebAuthn + WebRTC).
Spec đầy đủ: `generalplan.md`. Design reference: `design/*.html|png` (Stitch export).

## Commands
- `npm run dev` / `npm run build` / `npm run lint` / `npx tsc --noEmit` — cả 4 phải sạch.
- Env: copy `env.example` → `.env.local`.

## Conventions
- UI tiếng Việt. Dark-first (`#14121C`), tokens trong `app/globals.css` (`--color-*`, `--color-conv-*` pastel themes).
- Touch targets ≥44px. Nav = header + FAB (không bottom tab).
- `components/screens/` = TSX auto-convert từ Stitch — **reference only**, Phase 2 tách thành components thật trong `components/{auth,chats,chat,call,family,ui}` (inventory: plan §2.5).
- Icon `material-symbols-outlined` trong screens ref → cân nhắc đổi lucide-react khi build components.
- Server chỉ lưu ciphertext — không bao giờ gửi plaintext lên API/DB. Identity private key không rời device.
- PWA: `@serwist/turbopack` — SW source `app/sw.ts`, serve tại `/serwist/sw.js` qua `app/serwist/[path]/route.ts` (đăng ký trong `components/sw-register.tsx`).
- `middleware` đã đổi thành `proxy.ts` (Next 16 convention).
- API routes hiện trả 501 — TODO markers có phase number theo plan §5.
- Family role model: 'dad'/'mom' (đọc tin nhắn con, mời thành viên), 'family_member' (ông/bà — không đọc tin), 'child'. Root parent phải operator-verified (`profiles.parent_verified` — runbook `docs/db-schema.md` §Vận hành); co-parent dad/mom không cần verified như root nhưng root phải còn verified. Invite code 8 số single-use, chỉ trả qua parent RPC `get_family_invite_code` — child/family_member/stranger không đọc được. `family_invites` insert/update service-role only.

## Migrations
`supabase/migrations/0001-0006` — schema/RLS theo plan §Backend (Phase 3 implement).
`0023_games.sql` — game_sessions/game_moves (append-only, payload plaintext jsonb), realtime `pgc:game:{id}`.
`0032_family_hotfix.sql` — drop fm_insert + column-grant approval_pending (C1+C2 audit).
`0033_role_dad_mom_trust.sql` — role dad/mom/child/family_member + whitelist parent_verified + family_invites + rls_auto_enable reconcile.
`0046-0051` — contact consent transaction, key recovery, call authorization, notification integrity, durable deletion/storage lifecycle, game move server sequence.
`0052_privacy_profile_rls.sql` — relationship-scoped profiles/directory + family code RPC + presence/unread hardening.
`0053_rls_performance_indexes.sql` — RLS initplan + FK indexes + `cmk_select_owner` cho rotation read-back.
`0054_message_audience_guard.sql` — expected-audience fingerprint + guarded message RPC/trigger, đóng TOCTOU giữa preflight và write.
`0055_notification_delivery_state.sql` — notification dedupe chuyển sang lease-based delivery state (pending/sent/failed/dead + retry/backoff).
- Audit/remediation plan và execution log: `docs/security-performance-audit-2026-11-18.md`, `docs/tasklog.md`. Các migration mới chỉ tạo file, chưa apply production; SQL/device/browser QA còn ghi rõ trong log.

## Games (12 trò cho trẻ 8–13)
- Engines thuần TS `lib/games/engines/*` (contract `init/apply/outcome/turnSeat` — state = replay move log, JSON-serializable). Solo logic `lib/games/solo/*`.
- 2P: session pending → invite msg `message_type='game'` (E2E) → accept → moves qua `game_moves` → race-safe finish (`status='active'` guard) → result msg. API: `lib/games/api.ts`, hook `lib/hooks/use-game-session.ts`.
- Ẩn thông tin (rps, battleship): commit–reveal `sha256(choice:nonce)` — nonce Dexie `game_secrets` (`lib/games/secrets.ts`), chống peek đối thủ, không phải bảo mật server.
- Routes: `/games` lobby, `/games/[sessionId]` ván 2P, `/games/play/[type]` solo (share điểm → `shareGameScore` msg E2E).
- `child_controls.games_enabled` → `useGamesEnabled()` gate (`lib/games/enabled.ts`) — pattern `calls_enabled`. Parent xem ván của con: tab 🎮 ở `/family/[childId]` (`useChildGameSessions`).
- Sảnh chung (0025+0026): `visibility='public'` + `join_mode='open'|'confirm'`, `conversation_id` null — scope = `is_game_lobby_peer` (approved contacts 2 chiều + cùng family). API `lib/games/lobby.ts` (list/join/hostConfirm/release), realtime `pgc:lobby` (KHÔNG còn presence:lobby — đã bỏ, online badge đọc từ scoped presence store). Host duyệt qua `trg_game_join_confirm` (chỉ p1 pending→active). Joiner rút ghế → p2 null (WITH CHECK nhánh 3). Public game không gửi invite/result msg.
- Smoke test engines: `npx tsx scripts/smoke-engines.ts` (47 checks, chạy sau mỗi sửa engine).
- Dep game duy nhất: `draughts` (rules cờ đam). Không copy code ngoài — engines viết mới theo luật tham khảo.

