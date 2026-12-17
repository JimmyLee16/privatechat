# Games Polish & Canvas — Plan + Parallel Execution (v2)

> Ghi lại từ session khảo sát 21 games + thảo luận sảnh "Roblox-style".
> v2: chốt convert 6 game sang 2D canvas TRƯỚC, battleship full canvas
> (containment), và **kế hoạch triển khai song song nhiều dev/sub-agent
> không conflict** (§3–§8).
> Trạng thái: **CHƯA IMPLEMENT** — doc này là nguồn sự thật khi execute.

## 0. Thực trạng (đã khảo sát code)

**16 implemented / 21 meta** — 11 game 2P (caro3, gomoku, connect4, memory,
mathrace, rps, battleship, checkers, mancala, quiz, wordchain) + 5 solo
(g2048, mines, flappy, sudoku, simon).

**Điểm mạnh:** engine thuần TS chuẩn (`init/apply/outcome/turnSeat`,
state = replay move-log — `lib/games/types.ts`); commit–reveal chống cheat
(rps, battleship, nonce Dexie `game_secrets`); mobile-first đúng (touch
≥44px, vuốt, zoom, `navigator.vibrate`).

**Điểm yếu:** chỉ 1/21 dùng canvas (Flappy) — còn lại DOM + emoji lệch OS;
gần như không có motion; bảng màu Tailwind rời rạc lấn át pastel tokens;
**nút thắt bundle**: `play/[type]/page.tsx` import tĩnh 5 solo +
`GameScreen.tsx` import tĩnh 10 boards.

**Phán quyết:** UI game không "ngu" — thiếu *game feel*. Canvas dùng đúng
chỗ: game có motion đặc trưng (quân rơi, tile trượt, sóng, flood reveal).
Không PixiJS/Phaser/Three đại trà. Không thêm dependency nào.

## 1. Quyết định đã chốt (không mở lại)

1. **Convert canvas trước** (sau code-split, trước CSS polish) — lựa chọn
   của user.
2. **6 game convert**: Connect4, 2048, Simon, Mines (full canvas) +
   Battleship (full canvas) + Mancala (FX overlay đè DOM board).
3. Battleship full canvas nhưng **containment**: chỉ thay render layer +
   hit-test; toàn bộ hooks/refs/Dexie/auto-report/auto-reveal giữ nguyên
   (xem §4.C5).
4. Game DOM còn lại polish bằng CSS 3D/keyframes (Wave 2).
5. Game mới: Snake neon + Breakout (canvas 2D, tự viết). Three.js **hoãn**.
6. Sảnh Roblox-style: **giữ nguyên tư vấn §9, đang gió lại** — chờ 6 câu
   hỏi cuối doc.

## 2. Containment rules (BẮT BUỘC mọi stream)

1. **Props contract giữ nguyên byte** — board/solo component giữ đúng
   tên export + kiểu props hiện tại → `GameScreen.tsx` /
   `play/[type]/page.tsx` không cần sửa khi stream hoạt động.
2. **Engine không đụng** — `lib/games/engines/**` READ-ONLY với mọi stream.
   Ngoại lệ duy nhất: `lib/games/solo/g2048.ts` được **thêm** hàm thuần
   `transitions2048` (thêm mới, không đổi signature cũ) — stream C2 sở hữu.
3. **DOM giữ**: header, score, status chip, tabs battleship, nút 🎲/✔,
   game-over overlay, mọi text tiếng Việt, theme tokens.
4. **Input layer giữ a11y**: Connect4 = 7 DOM button cột invisible trên
   canvas; Simon = 4 pad DOM overlay; 2048 = swipe container giữ nguyên;
   Mines = long-press flag giữ nguyên timers.
5. **rAF chỉ chạy khi có animation/active** + tự pause khi
   `document.hidden` + cleanup unmount. DPR theo pattern `FlappyGame.tsx:61`
   (hoặc dùng `lib/games/canvas.ts` — §3.3).
6. `prefers-reduced-motion` → vẽ frame tĩnh, không loop.
7. **Bỏ emoji trong canvas** (💥🌊💣🚩✕○) → vẽ shape tự chế. Game DOM polish
   (Wave 2) cũng thay emoji marker bằng SVG inline.
8. **Không install dependency mới.** Nếu thấy cần → comment TODO, integrator
   quyết định (quy tắc CẦM sửa `package.json` của repo).

---

## 3. WAVE 0 — G-Infra (1 agent, tuần tự TRƯỚC, mọi stream phụ thuộc)

Mục tiêu: đóng băng toàn bộ *điểm chạm chung* để Wave 1–3 chạy song song
không đụng nhau. Sau Wave 0, các file dưới **FROZEN** — stream khác cấm sửa.

### 3.1 Files Wave 0 sở hữu (duy nhất)

| File | Việc |
|---|---|
| `app/(app)/games/play/[type]/page.tsx` | `next/dynamic` 5 solo hiện có `{ssr:false, loading}`; thêm stub map `snake`/`breakout` (dynamic import component stub); giữ logic best-score/share |
| `components/games/GameScreen.tsx` | lazy map 10 boards theo `game_type` (dynamic + loading skeleton) |
| `app/(app)/games/page.tsx` | `router.prefetch` route solo phổ biến (g2048, simon, mines, snake, breakout) khi lobby mount → SW precache chunk cho offline |
| `app/globals.css` | Game tokens (`--game-board`, `--game-p1/p2`, `--game-win`, shadow/radius) + **TOÀN BỘ keyframes** Wave 2 cần: `drop-piece`, `flip-card`, `pop`, `slide-tile`, `shake`, `glow-pulse`, `confetti-fall`. Sau Wave 0 file này FROZEN |
| `lib/games/canvas.ts` (**MỚI**) | Canvas util dùng chung — API freeze §3.3 |
| `components/games/fx/` (**MỚI**) | `<Confetti/>`, `useGameSound()` (port WebAudio từ `SimonGame.tsx:25`), `useWinFeedback()` (vibrate+confetti+sound khi thắng) — API freeze §3.4 |
| `lib/games/types.ts` | Thêm `"snake" \| "breakout"` vào `GameType` + `SOLO_TYPES` |
| `lib/games/registry.ts` | Thêm meta snake/breakout `implemented: false` (lobby tự hiện "Sắp ra mắt" — `games/page.tsx:148` đã handle) |
| `components/games/solo/SnakeGame.tsx` + `BreakoutGame.tsx` (**MỚI — STUB**) | Component "coming soon" đúng contract §6 để dynamic import không vỡ build; N1/N2 sau đó **thay toàn bộ file** (single owner tại từng thời điểm) |
| `supabase/migrations/0028_game_types_canvas.sql` (**MỚI**) | Thêm `snake`, `breakout` vào check constraint `game_sessions.game_type` + check constraint `game_scores` (verify tên constraint thực tế bằng SQL trước khi viết migration) |

### 3.2 Lý do pattern "pre-register + stub"

Nếu N1/N2 (game mới) tự đăng ký vào `registry.ts`/`types.ts`/play page →
4 stream cùng sửa 3 file chung = conflict chắc chắn. Đăng ký sẵn + stub
trong Wave 0 → N1/N2 chỉ sở hữu file riêng, integrator flip
`implemented: true` 1 dòng khi cả hai xong. Lobby/play page/best-score/
leaderboard wiring **tự động hoạt động** vì toàn bộ UI generic theo
`GAME_META` + `SOLO_TYPES`.

### 3.3 `lib/games/canvas.ts` — API freeze

```ts
export interface GameCanvas {
  ctx: CanvasRenderingContext2D;
  /** resize theo container — trả {w,h} logical px (đã scale DPR) */
  resize(): { w: number; h: number };
  /** rAF loop — tự pause khi document.hidden, resume khi visible */
  start(draw: (dt: number, now: number) => void): void;
  stop(): void;
}
export function mountGameCanvas(el: HTMLCanvasElement): GameCanvas;
export const easeOutCubic: (t: number) => number;
export const easeOutBack: (t: number) => number;   // bounce chạm đáy
export function reducedMotion(): boolean;           // prefers-reduced-motion
export function withAlpha(hex: string, a: number): string; // token → rgba
```

### 3.4 `components/games/fx/` — API freeze

```ts
export function Confetti({ active }: { active: boolean }): ReactElement;
export function useGameSound(): {
  play: (name: "win" | "lose" | "click" | "pop") => void;
};
export function useWinFeedback(): {
  celebrate: (won: boolean) => void; // vibrate + confetti + sound, 1 lần
};
```

### 3.5 Verification Wave 0

- `npx tsc --noEmit` + `npm run lint` sạch.
- `npx tsx scripts/smoke-engines.ts` xanh (29 checks — không đụng engine).
- Đo bundle: `next build` first-load JS `/chats`, `/games`,
  `/games/play/g2048` trước/sau — mục tiêu `/chats` không tăng, play route
  giảm mạnh. Ghi số vào doc này khi xong.
- PWA offline: mở `/games` online → tắt mạng → vào 2048 vẫn chơi được.

---

## 4. WAVE 1 — Canvas streams (C1–C6, chạy song song sau Wave 0)

Mỗi stream = 1 dev/sub-agent, files **rời rạc hoàn toàn** (xem matrix §8).

| Stream | Game | Files stream SỞ HỮU | Việc | Ước tính |
|---|---|---|---|---|
| **C1** | Connect4 | `components/games/boards/Connect4Board.tsx` | Canvas 7×6: quân rơi `easeOutBack` bounce, win-line pulse, gradient quân; **7 DOM button cột invisible** overlay giữ a11y + hit ≥44px | 0.5–1 ngày |
| **C2** | 2048 | `components/games/solo/G2048Game.tsx` + `lib/games/solo/g2048.ts` (chỉ ADD `transitions2048`) | Canvas tile trượt + merge pop + spawn scale; `transitions2048(prev, dir)` thuần trả move records cho render — `move2048` giữ nguyên; **chạy smoke-engines sau** vì đụng file solo lib | ~1 ngày |
| **C3** | Simon | `components/games/solo/SimonGame.tsx` | Redesign tròn 4 cung + radial glow + trail; giữ `beep()` WebAudio + logic seq; 4 pad DOM overlay (a11y) | 0.5–1 ngày |
| **C4** | Mines | `components/games/solo/MinesGame.tsx` | Canvas: flood reveal lan theo BFS diff (`prev.revealed` vs `next.revealed` → ripple delay theo khoảng cách), nổ mìn + shake, cờ/dấu shape tự vẽ; **long-press flag giữ nguyên** touch timers; số màu theo `NUM_COLORS` palette cũ | ~1 ngày |
| **C5** | Battleship | `components/games/boards/BattleshipBoard.tsx` (+ module canvas nội bộ cùng file hoặc file mới `boards/battleship-sea.ts`) | **Containment quyết định độ an toàn**: chỉ thay `SeaGrid` (2 instance) bằng canvas grid (`cells(i)` → `drawCell(i)`, `onTap` → hit-test pointerdown) + FX: sóng ambient (loop chỉ chạy khi `phase==='battle'` + visible), splash trượt/nổ trúng, tàu chìm ở reveal, crosshair hover desktop. **Giữ nguyên từng dòng**: Dexie layout persistence (`:91-111`), auto-report effect (`:123-134`) + `reportedShot` ref, auto-reveal effect (`:136-143`) + `revealed` ref, tabs mobile, nút 🎲/✔, status chip | 2–3 ngày + test 2 máy |
| **C6** | Mancala | `components/games/boards/MancalaBoard.tsx` + **MỚI** `components/games/boards/MancalaSowOverlay.tsx` | Board DOM giữ nguyên; canvas overlay absolute đè lên: khi move apply, quân bay rải vòng theo path tính từ payload `(pit, dir, count)` — thuần render, không đụng engine; pit DOM buttons vẫn là input | ~1 ngày |

**Checklist C5 (bắt buộc trước merge):** chơi hết ván trên 2 máy/2 trình
duyệt (commit→battle→auto-report→reveal→done); **reload giữa trận** (Dexie
layout còn, không double-report); tab 🚢/🎯 mobile; honest-report gian lận
không đổi outcome (engine recount đã lo — chỉ cần UI không crash khi report
sai hiển thị); loop dừng khi `document.hidden`.

---

## 5. WAVE 2 — CSS polish streams (P1–P4, song song VỚI Wave 1 — files rời)

Dùng keyframes (đã có sẵn trong globals.css từ Wave 0) + `components/games/fx/`.
**Không** đụng `app/globals.css` (frozen) — thiếu keyframe → TODO comment,
integrator thêm.

| Stream | Files SỞ HỮU | Việc |
|---|---|---|
| **P1** | `boards/CaroBoard.tsx`, `boards/CheckersBoard.tsx` | SVG marker ✕○ + quân cờ đam SVG (thay emoji), quân trượt tới ô đích (transform), win-line glow |
| **P2** | `boards/MemoryBoard.tsx`, `boards/RpsBoard.tsx` | Memory: lật 3D thật `preserve-3d`+`rotateY` (CSS thắng canvas — không chuyển), matched thu nhỏ + ring màu seat; RPS: nút lắc khi chờ, reveal lật 3D |
| **P3** | `boards/QuizBoard.tsx`, `boards/MathRaceBoard.tsx`, `boards/WordchainBoard.tsx` | Thanh thời gian chạy, flash đúng/sai, viên chữ wordchain bay vào chuỗi, mini particle |
| **P4** | `solo/SudokuGame.tsx` | Highlight ô liên quan hàng/cột/box khi chọn, pop khi đặt số, confetti khi thắng (fx), giữ full a11y DOM |

Ghi chú: `GameScreen.tsx` đã có vibrate khi thắng (W2 không sửa được —
frozen). `useWinFeedback()` dùng ở solo pages thay vì sửa play page (frozen)
— nếu cần hook mới vào play page → TODO, integrator gắn sau.

## 6. WAVE 3 — Game mới (N1–N2, song song với nhau + với Wave 1/2)

Nhờ pre-register Wave 0, N1/N2 **không đụng file chung nào** — chỉ thay
toàn bộ file stub của mình.

| Stream | Files SỞ HỮU (thay stub) | Contract |
|---|---|---|
| **N1** | `lib/games/solo/snake.ts` (**MỚI**), `components/games/solo/SnakeGame.tsx` (thay stub) | `SnakeGame({ onOver }: { onOver: (score: number, detail?: string) => void })`; logic thuần trong snake.ts (new/reset/tick/turn, seeded, JSON state); canvas: trail neon glow, vuốt 4 hướng + WASD, tốc độ tăng |
| **N2** | `lib/games/solo/breakout.ts` (**MỚI**), `components/games/solo/BreakoutGame.tsx` (thay stub) | `BreakoutGame({ onOver })` tương tự; paddle vuốt/drag, bóng, gạch glow, particle vỡ |

Smoke cho game mới: **MỚI** `scripts/smoke-solo.ts` (không đụng
`smoke-engines.ts` hiện có → zero conflict). Integrator sau khi cả hai xong:
flip `implemented: true` trong `registry.ts` (1 dòng/stream không conflict)
+ chạy smoke-solo.

## 7. Kết thúc — integrator (sau tất cả waves)

1. Flip registry + chạy `scripts/smoke-solo.ts` + `smoke-engines.ts`.
2. `npx tsc --noEmit` + `npm run lint` toàn repo.
3. Đo lại bundle (so số Wave 0 ghi ở §3.5).
4. PWA offline end-to-end: `/games` → tắt mạng → chơi Snake + 2048, điểm
   lưu Dexie `gamebest:*`, khoe điểm khi có mạng lại (outbox pattern sẵn).
5. GitNexus `detect_changes` scope all trước commit (quy tắc AGENTS.md) —
   chạy `node .gitnexus/run.cjs detect-changes --scope all --repo .`.

## 8. OWNERSHIP MATRIX — nguồn sự thật khi delegate

Quy tắc: **mỗi file đúng 1 owner tại 1 thời điểm**. Ô trống = cấm sửa.
`F` = frozen sau Wave 0 (chỉ integrator được sửa khi gắn TODO).

| File / Stream | W0 | C1 | C2 | C3 | C4 | C5 | C6 | P1 | P2 | P3 | P4 | N1 | N2 | INT |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `play/[type]/page.tsx` | ✍ | F | | | | | | | | | | | | |
| `GameScreen.tsx` | ✍ | F | | | | | | | | | | | | |
| `games/page.tsx` (lobby) | ✍ | F | | | | | | | | | | | | |
| `app/globals.css` | ✍ | F | | | | | | | | | | | | |
| `lib/games/canvas.ts` (MỚI) | ✍ | F | | | | | | | | | | | | |
| `components/games/fx/` (MỚI) | ✍ | F | | | | | | | | | | | | |
| `lib/games/types.ts` | ✍ | F | | | | | | | | | | | | |
| `lib/games/registry.ts` | ✍ | F | | | | | | | | | | | | ✅(flip) |
| `migrations/0028_*.sql` (MỚI) | ✍ | | | | | | | | | | | | | |
| `boards/Connect4Board.tsx` | | ✍ | | | | | | | | | | | | |
| `solo/G2048Game.tsx` + `lib/solo/g2048.ts` | | | ✍ | | | | | | | | | | | |
| `solo/SimonGame.tsx` | | | | ✍ | | | | | | | | | | |
| `solo/MinesGame.tsx` | | | | | ✍ | | | | | | | | | |
| `boards/BattleshipBoard.tsx` (+sea module) | | | | | | ✍ | | | | | | | | |
| `boards/MancalaBoard.tsx` + SowOverlay (MỚI) | | | | | | | ✍ | | | | | | | |
| `boards/CaroBoard.tsx`, `CheckersBoard.tsx` | | | | | | | | ✍ | | | | | | |
| `boards/MemoryBoard.tsx`, `RpsBoard.tsx` | | | | | | | | | ✍ | | | | | |
| `boards/Quiz/MathRace/WordchainBoard.tsx` | | | | | | | | | | ✍ | | | | |
| `solo/SudokuGame.tsx` | | | | | | | | | | | ✍ | | | |
| `lib/solo/snake.ts` (MỚI) + `SnakeGame.tsx` | | | | | | | | | | | | ✍ | | |
| `lib/solo/breakout.ts` (MỚI) + `BreakoutGame.tsx` | | | | | | | | | | | | | ✍ | |
| `scripts/smoke-solo.ts` (MỚI) | | | | | | | | | | | | | | ✍ |
| `lib/games/engines/**` | 🔒 READ-ONLY toàn bộ mọi stream | | | | | | | | | | | | | |
| `package.json` + mọi config | 🔒 CẦM sửa — chỉ integrator, TODO comment | | | | | | | | | | | | | |

## 8.1 Thứ tự phụ thuộc

```
W0 (tuần tự, duy nhất)
 └─► C1..C6 ∥ P1..P4 ∥ N1..N2   (10-12 stream song song, files rời)
      └─► INT (flip registry, smoke, đo bundle, detect_changes, merge)
```
Wave 1, 2, 3 **không phụ thuộc nhau** (chỉ phụ thuộc W0) → chạy đồng thời
tùy số dev sẵn sàng. Nếu ít dev: ưu tiên C1→C2→C3 (quick wins) → C4 → C5
(rủi ro cao, để dev cẩn thận nhất) → C6; P/N chen ngang bất kỳ lúc nào.

## 9. Quy tắc chống-conflict khi execute (cho orchestrator + sub-agents)

1. Mỗi stream làm việc trên **branch riêng** từ commit W0 (hoặc theo stream
   nếu W0 đã merge); chỉ edit file trong cột ownership của mình.
2. **Trước khi edit**: chạy GitNexus impact theo AGENTS.md —
   `node .gitnexus/run.cjs impact "Connect4Board" --direction upstream --repo .`
   Caller kỳ vọng: `GameScreen.tsx` / `play/[type]/page.tsx` (frozen props).
   `risk: UNKNOWN` → xác nhận bằng grep trước khi coi là an toàn.
3. **Trước khi commit**: `detect_changes` scope all; HIGH/CRITICAL → dừng,
   báo integrator. Không dùng grep thay graph analysis (AGENTS.md).
4. Contract broken (đổi props/export) = **block merge** — stream phải về
   đúng contract §2.1.
5. Shared file cần sửa ngoài ownership (vd keyframe mới) → comment `// TODO(W0):`
   trong file của mình + liệt kê trong PR, integrator gắn sau.
6. Verification mỗi stream: `npx tsc --noEmit` + `npm run lint` sạch; C2
   thêm `smoke-engines.ts`; C5 thêm checklist 2 máy §4.
7. Không auto-save project, không commit thay người dùng trừ khi được nhờ
   (mặc định opencode: chỉ khi user nói commit).

## 10. Ước tính wall-clock

| Kịch bản | Thời gian |
|---|---|
| 1 dev tuần tự tất cả | ~3–4 tuần |
| 3 dev song song (W0 → 2-3 stream/lần) | ~1.5 tuần |
| Sub-agent delegate hết (W0 → 10-12 stream //) | ~2–4 ngày wall-clock (W0 1 ngày + max stream C5 2-3 ngày) + review |

---

## 11. PHỤ LỤC — Sảnh "Roblox-style" (GIÓ LẠI — giữ nguyên tư vấn)

> Không xóa nội dung tư vấn; khi mở lại cần trả lời 6 câu hỏi cuối.

### 11.0 Kết luận tư vấn

- KHÔNG làm metaverse 3D/UGC. LÀM sảnh 2D top-down tận dụng `0025+0026`,
  `presence:lobby`, `pgc:lobby`. Sức nặng ~100% client; server = relay.
- KHÔNG tách project Supabase khác: JWT không theo (phải bridge), thêm
  WebSocket thứ 2 (pin/conn cap), quota vẫn tính, lifecycle `channels.ts`
  (suspend/resume, zombie kill) chỉ chạy cho 1 client.
- → 1 topic mới `lobby:world` trên project hiện tại + RLS dùng lại
  `is_game_lobby_peer` (`0025_game_lobby.sql:34`).

### 11.1 Chi phí Realtime

| Kịch bản | Msg/tháng | Free 2M | Pro 5M |
|---|---|---|---|
| 20 người 6Hz liên tục 2h/ngày | ~26tr | ❌13× | ❌5× |
| 20 người 6Hz 30ph/ngày | ~6.5tr | ❌ | ~chạm |
| 10 người 6Hz 30ph/ngày | ~3.2tr | ❌ | ✅ |
| **Event-driven (chỉ gửi khi move)** | giảm 5–10× | ✅ | ✅ |

→ Bắt buộc event-driven + client nội suy. Đây là điều kiện sống của sảnh.

### 11.2 Conflict + mã hóa

- Topic mới không đụng `conv:{id}`/`family:{id}`/`user:{me}`; realtime-js
  dedupe theo topic; channel sảnh **không persistent**; đăng ký qua
  `registerChannel()`.
- Crypto KHÔNG bị phá, nhưng sảnh sinh **metadata nhạy cảm mới** (vị trí +
  giờ online của trẻ 8–13, plaintext qua server). Quy tắc: vị trí ephemeral
  (không ghi DB); scope `is_game_lobby_peer`; broadcast chỉ `{x,y,uid}`,
  tên/emoji tra `profiles`; chat sảnh (nếu có) → bắt buộc qua E2E
  `lib/crypto/message.ts` hoặc chỉ emoji reaction cố định;
  `prefers-reduced-motion`; offline → sảnh tĩnh.

### 11.3 Câu hỏi chốt trước khi mở sảnh

1. Chấp nhận metadata tradeoff (vị trí/giờ online trẻ, scope quen biết)?
2. Chat trong sảnh có cần không? (có → E2E, nặng hơn)
3. Mức A (sảnh tĩnh đẹp) / B (2D đi lại, event-driven — khuyến nghị) /
   C (Habbo-lite isometric)?
4. Sync: Supabase Realtime broadcast (đơn giản, tốn quota) vs WebRTC P2P
   (rẻ server, phức tạp >4-6 người)?
5. Scope người vào sảnh giữ nguyên lobby peers?
6. Three.js showcase có ai thực sự cần chưa? (mặc định: không)

Khi mở lại Wave sảnh: ownership dự kiến — stream L1 sở hữu `lib/games/lobby-world.ts` (MỚI) + `components/games/lobby/LobbyWorld.tsx` (MỚI) + migration RLS `lobby:world`; stream L2 sở hữu phần mở rộng `lib/games/lobby.ts` (presence track mở rộng). Hai stream này chỉ khởi động sau khi 6 câu hỏi chốt.

---

## 12. WAVE 5 — Emulator 8-bit touch-native (chốt 2026-10-01)

**Bối cảnh:** user hỏi "download game Kenney/davilex-tycoon về build được không" →
kết luận: KHÔNG lấy game/code prototype (itch chỉ cho bundle biên dịch + game
không CC0); CÓ dùng được assets CC0. Sau đó user hỏi emulator NES → chốt kiến
trúc: emulator = **client-side WASM/JS thuần**, Vercel serverless chỉ serve
static (đúng model app này), KHÔNG bao giờ host/distribute ROM bản quyền.

### Quyết định đã chốt (Q&A với user)

1. **JSNES (MIT)** — wrapper qua npm, dependency mới duy nhất (INT quyết).
   KHÔNG EmulatorJS/Nostalgist/RetroArch cores — GPL-3.0 không bundle vào app đóng.
2. **15 game homebrew NES**, license-verified cho phép **redistribution**
   (CC0 / CC-BY / public domain — "free download" KHÔNG đủ). KHÔNG game
   bản quyền (user đã chấp nhận không có Mario/Contra).
3. **Touch-native, KHÔNG tay cầm ảo** (user chốt "đừng kiểu pad"):
   - Curation theo gesture: chỉ chọn game chơi được bằng **tap / vuốt**.
   - Per-game input mapping trong catalog JSON (tap→A/Start, vuốt 4 hướng→D-pad,
     tap-vào-ô→hit-test D-pad+A theo vị trí).
   - Game không mượt bằng tap/swipe → LOẠI khỏi thư viện (tự lọc platformer).
4. **Hiển thị trong sảnh /games**: section "🎮 Game 8-bit" (giữa catalog solo
   và sảnh chung) — trẻ tap ảnh bìa là chơi, KHÔNG có chữ "ROM" trong UI.
5. Gate: tái dùng `child_controls.games_enabled` — không thêm flag mới.
6. **W5b chat-share DEFERRED**: gửi `.nes` qua attachment E2E → bubble "Chơi
   ngay" → Dexie. Đụng frozen `GameCard`/`MessagePayload` — chỉ làm khi có
   nhu cầu thật sau khi W5a chạy ổn.

### Streams + ownership

| Stream | Việc | Files (ownership) |
|---|---|---|
| W5-E1 | JSNES wrapper + gesture mapper + player + routes + Dexie v3 | `lib/games/nes/**` (MỚI), `components/games/eightbit/**` (MỚI), `app/(app)/games/8bit/**` (MỚI), `lib/db/index.ts` (v3: `nes_state`) |
| W5-E2 | Curation 15 game: tải + license checklist từng game + input mapping JSON + bìa/tên tiếng Việt + credits + perf smoke Android | `public/games/8bit/**` (MỚI) |
| W5-INT | Gắn section vào /games + SW precache exclude ROMs (runtime CacheFirst) + npm i jsnes | `app/(app)/games/page.tsx` (FROZEN — chỉ INT được phá), `app/sw.ts` (hoặc serwist config), `package.json` |

### Kiến trúc

```
/games/8bit                    — catalog grid (bìa, tên VN, tap là chơi)
/games/8bit/[id]               — player: canvas 256×240 fit-width + vùng gesture
lib/games/nes/jsnes-runner.ts  — mount JSNES → frame → canvas (dùng mountGameCanvas
                                 của canvas.ts freeze), WebAudio buffer mixer
lib/games/nes/gestures.ts      — tap/swipe/tap-ô → buttonDown/buttonUp JSNES,
                                 config theo catalog.json per game
public/games/8bit/catalog.json — [{id, file, title, desc, cover, license,
                                 credit, input:{gesture, map}}]
public/games/8bit/roms/*.nes    — 15 ROM ~32-512KB/game (~2-4MB tổng)
Dexie v3: nes_state            — save states + best (client-only, E2E-aligned)
```

- **SW**: ROMs + covers KHÔNG precache (glob exclude trong serwist config) →
  runtime **CacheFirst** — mở game 1 lần là offline vĩnh viễn, precache tổng
  không phình. Hiện tại 137 entries / 2366.07 KiB.
- **License checklist 1 game** (E2 bắt buộc, thiếu 1 mục = loại): (1) văn bản
  license cho phép redistribution? (2) touch-native mượt? (3) phù hợp trẻ
  8–13? (4) credits tác giả hiển thị in-app.
- **Perf smoke Android tầm trung bắt buộc** trước khi chốt catalog — JSNES
  pure-JS là rủi ro đã biết của lựa chọn MIT.

### Effort + rủi ro

- E1: 2–3 ngày · E2: 1–2 ngày (song song với E1) · INT: nửa ngày.
- Rủi ro chính: perf JSNES trên máy yếu (game nặng frame tụt) → curation có
  quyền loại thêm sau smoke; kho homebrew touch-native đủ 15 game hay không
  → nếu thiếu, mở rộng sang Game Boy (WasmBoy MIT) cùng pattern gesture.

### Research danh mục — W5-E0 (hoàn tất 2026-10-01, TRƯỚC khi delegate code)

**Quy tắc nguồn:** chỉ ship ROM có văn bản license cho redistribution. Kết quả
sàng lọc các nguồn lớn:

| Nguồn | Kết luận |
|---|---|
| **Pinobatch (pineight.com)** | ✅ **SHIP ĐƯỢC** — site-wide CC BY-SA 2.5 (footer chính thức) + bonus: chính tác giả chạy game bằng JSNES Arcade → compatibility đã được chứng thực |
| **Shiru** | ✅ **SHIP ĐƯỢC** — game NES của Shiru là Public Domain (xác nhận qua port LAN Master trên itch: "Shiru's original game is Public Domain"). Site gốc (shiru.untergrund.net) ĐANG DOWN → tải qua archive.org mirrors (DDG đã index: archive.org/details/lawn_mower…) — verify PD từng game khi download |
| retrobrews/nes-games (GitHub, ~80 ROM) | ❌ **CẦM** — README: "approved for free distribution **on this site/project only**" → mượn ROM từ đây = vi phạm ý muốn tác giả |
| itch.io NES homebrew | ⚠️ itch 403 bot (không crawl được); từng game phải verify manual. Chỉ dùng làm bằng chứng tham khảo (vd port LAN Master) |
| nesdev.org wiki / themojontwins.com / shiru site | ⚠️ 403/down lúc research — stream E2 retry khi thực thi |

**Danh mục candidate (lớp E2a verified + lớp E2b outreach):**

| # | Game | Tác giả | License | Input touch | Verdict |
|---|---|---|---|---|---|
| 1 | Thwaite | Pinobatch | CC BY-SA | **tap-to-target** (bắn tại vị trí chạm) | ✅ E2a |
| 2 | Concentration Room | Pinobatch | CC BY-SA | tap chọn thẻ (hit-test) | ✅ E2a |
| 3 | LJ65 (Tetris-like) | Pinobatch | CC BY-SA | vuote di chuyển + tap xoay | ✅ E2a |
| 4 | RobotFindsKitten | Pinobatch | CC BY-SA | vuote + tap | ✅ E2a |
| 5 | RHDE: Furniture Fight | Pinobatch | CC BY-SA | vuote + tap — CHỈ nếu có mode 1P vs CPU | 🟡 E2a kiểm tra |
| 6 | LAN Master | Shiru | Public Domain | puzzle tap (web port đã chứng minh chơi được bằng chuột) | ✅ E2a |
| 7 | Lawn Mower | Shiru | PD (verify khi tải) | vuote + tap, arcade nhẹ | ✅ E2a |
| 8 | Space Mouse | Shiru | PD (verify) | puzzle turn-based, vuote | ✅ E2a |
| 9 | Alter Ego | Shiru | PD (verify) | vuote + tap đổi chỗ | ✅ E2a |
| 10 | Zooming Secretary | Shiru | PD (verify) | vuote + tap, action nhẹ | ✅ E2a |
| 11 | Pegs | SlyDog | ❓ outreach (NESdev BBS) | puzzle tap — hoàn hảo trẻ em | 📧 E2b |
| 12 | Tic Tac Xo | SlyDog | ❓ outreach | tap ô — caro mini, đúng DNA app | 📧 E2b |
| 13 | Memory / Simone Says / Snail Maze / Pong 1K | SlyDog | ❓ outreach | tap/vuote/drag paddle | 📧 E2b (chọn 1-2) |
| 14 | Rock Paper Scissors Lizard Sbock | dougeff | ❓ outreach | tap 3 lựa chọn | 📧 E2b |
| 15 | Flappy Bird NES | Nioreh | ❓ outreach | tap 1 nút — khớp FlappyGame sẵn có | 📧 E2b |

**Đã LOẠI có chủ đích:** Russian Roulette (content súng với trẻ em) · Zap
Ruder (cần Zapper, JSNES không hỗ trợ) · platformer D-pad nặng (Mega
Mountain, Christmas Craze…) vì không hợp "không tay cầm ảo".

**Điều chỉnh scope E2** (từ nguyên tắc "research TRƯỚC code"):
- **E2a (chặn launch):** verify + download + mapping 10 game verified
  (Pinobatch 4-5 + Shiru 5-6). Launch criterion đổi từ "cứng 15" →
  **"≥10 game verified"**; đủ 15 hay không phụ thuộc E2b.
- **E2b (không chặn launch):** outreach SlyDog/dougeff/Nioreh qua NESdev
  BBS — có reply thì fill lên 15+; license/credit lưu trong catalog.json.
- LJ65: trang pineight /nes/ không có link download trực tiếp — E2a dò
  /jsnes/ arcade + zip cũ của site (thư mục /lj/…) khi thực thi.

---

## 13. WAVE 6 — Assets & visual cho game hiện tại (chốt 2026-10-01, user "go")

**Bối cảnh:** user hỏi sau khi chơi thử: "battleship có asset ships chưa?
layout có đang dính layout ngu version trước không? memory nên là cặp
đồ vật/animal?" → audit + plan này.

### Audit (trả lời user)

- **Battleship:** KHÔNG có ship sprites — tàu = khối slate canvas; nước =
  gradient + sóng sin (C5). Đẹp tối giản nhưng không "nhìn ra tàu".
- **Responsive:** KHÔNG còn layout cũ — W1–W2 viết lại mobile-first toàn bộ.
  2 debt còn: Battleship tab 🚢/🎯 (bắt buộc màn hẹp — giữ nguyên) và
  **Checkers cell ~36px < chuẩn 44px touch** (fix bằng zoom pattern Caro).
- **Memory:** dùng emoji hệ điều hành (`FACES` engine) — đúng chỗ cần thay.
- **Flappy:** theme dark-minimal (trời #14121C→#1d1a2e, ống flat, đất trơn,
  chim = emoji 🐤 fillText) — chưa có mây/trăng/parallax. User chọn:
  **night theme mặc định + toggle ngày/đêm**.

### Nguồn assets — VERIFIED

**Kenney Animal Pack (CC0)** — 10 thú PNG riêng (304×257, ~5-7KB/file) +
spritesheet + vector. **INT đã copy sẵn vào repo:**
`public/games/animals/{elephant,giraffe,hippo,monkey,panda,parrot,penguin,rabbit}.png`
(+ LICENSE-kenney-animal-pack.txt). Tổng ~55KB — precache vô hại.
**Parrot dùng chung làm sprite chim Flappy** (pack không có "bird" riêng).

**Quyết định INT — đụng engine (ngoài rule read-only, lý do chính đáng):**
`lib/games/engines/memory.ts` FACES đổi từ 8 emoji → 8 tên thú (1 hằng số,
không phải logic). Ván đang active giữ deck emoji cũ trong state → board
fallback render emoji (không vỡ replay). Ghi tasklog L22.

### Streams + ownership

| Stream | Việc | Files (ownership) |
|---|---|---|
| W6-A1 | Memory: render `<img src="/games/animals/{face}.png">` (object-contain trong mặt 3D); face emoji cũ → fallback text emoji; giữ nguyên .pc-3d flip + ring + scale | `boards/MemoryBoard.tsx` |
| W6-A2 | Flappy: **theme NIGHT mặc định** — trăng lưỡi liềm + sao twinkle (seeded), mây 2 lớp parallax chậm, skyline thành phố silhouette (rect seeded), ống texture sọc + highlight + shadow, đất cỏ 2 tông cuộn theo vx; **palette DAY** (trời xanh + mặt trời + mây trắng, cùng code khác palette object); **toggle 🌙/☀️** nút DOM góc phải + persist qua Dexie `getMeta/setMeta` key `flappy:theme`; chim = `drawImage(parrot.png)` vỗ cánh 2-3 frame theo sin phase, rotate theo vy giữ nguyên; reducedMotion → tắt twinkle, giữ parallax | `solo/FlappyGame.tsx` |
| W6-A3 | Battleship ships procedural: vẽ 5 kiểu tàu canvas path có nhận diện (bow nhọn, cabin, ống khói/radar — mỗi độ dài [5,4,3,3,2] một silhouette khác), ngang/dọc; **gom 17 ô flat → 5 tàu liền** (hàm cluster trong sea module) để setup/reveal vẽ hạm đội thật thay vì ô rời; reveal chìm mờ fade | `boards/battleship-sea.tsx` |
| W6-A4 | Checkers: nút 🔍 zoom mobile (copy pattern CaroBoard compact — state zoom + min-width cell 32px + overflow-x-auto, ẩn từ sm+) | `boards/CheckersBoard.tsx` |
| W6-INT | Assets đã copy sẵn (animals/). Sau streams: đo build (ảnh có tự precache qua SW không — nếu không, thêm runtime CacheFirst cho /games/animals/ trong sw.ts — chỉ INT được sửa), smoke chốt | `app/sw.ts` (nếu cần) |

**Contracts bất biến:** props 4 board/solo nguyên byte; engines read-only
TRỪ FACES đã đổi ở trên (1 hằng số, INT làm); frozen files không đụng.

**Effort:** A1 ~nửa ngày · A2 ~1.5–2 ngày · A3 ~1 ngày · A4 ~nửa ngày →
4 stream song song, wall-clock ~2 ngày.

---

## 14. WAVE 7 — 10 game solo mới (chốt 2026-10-01, user "cần plan")

**Mục tiêu:** thêm 10 game chơi cá nhân vào sảnh solo (hiện có 7: g2048,
mines, flappy, sudoku, simon, snake, breakout). Phong cách: variety arcade +
puzzle, mobile-native tap/vuốt (KHÔNG tay cầm ảo), 0 dependency mới, dark-first
+ neon procedural (tái dụng Kenney animals khi hợp).

### Danh mục 10 game

| # | id `GameType` | Tên hiển thị | Input | Engine (pure lib) + render | Ghi chú |
|---|---|---|---|---|---|
| 1 | `tetris` | Xếp khối | vuốt trái/phải di chuyển, vuốt xuống drop, tap xoay | `lib/games/solo/tetris.ts` — 7 tetromino, clear lines, tốc tăng theo màn; canvas neon glow | Classic must-have; logic grid rõ |
| 2 | `pong` | Bóng bàn | kéo paddle theo ngón + ←→ | `pong.ts` — paddle/ball physics, AI theo bóng có lỗi ngẫu nhiên, tốc tăng mỗi lần đỡ; canvas | Rẻ, retro, dễ test |
| 3 | `whack` | Đập chuột | tap đúng con thú xuất hiện | `whack.ts` — spawn schedule seeded, 30s, tốc tăng; DOM grid + ảnh `public/games/animals/` (hippo/pig/monkey) | Tận dụng assets có sẵn; mobile-native nhất |
| 4 | `stack` | Tháp chồng | tap chốt khối đang trượt | `stack.ts` — khối trượt qua lại, phần thừa bị cắt, khối thu nhỏ dần; canvas gradient | One-tap gây nghiện |
| 5 | `invaders` | Xâm lăng | kéo ship trái/phải (drag) + auto fire | `invaders.ts` — wave quái seeded, đạn quái, 3 mạng; canvas neon | Space-invaders-like, không asset Nintendo |
| 6 | `fruitninja` | Chém hoa quả | vuốt chém (slash path) | `fruitninja.ts` — trái bay parabola seeded, bom, 3 mạng; canvas + slash trail + particle nửa trái | Trái vẽ shape (circle + lá), không cần sprite |
| 7 | `memorysolo` | Lật thẻ | tap lật 2 thẻ tìm cặp | `memorysolo.ts` — deck 4×4 seeded (tái dụng FACES thú), đếm nước + thởi gian; DOM 3D flip (pattern MemoryBoard) | Tái dụng assets + flip đã có |
| 8 | `maze` | Mê cung | vuốt di chuyển theo ô | `maze.ts` — recursive-backtracker seeded 12×16, đích góc xa, thởi gian + độ khó kích thước; canvas | Puzzle nhẹ, hợp trẻ |
| 9 | `pianotiles` | Đàn nhạc | tap lane khi nốt chạm vạch | `pianotiles.ts` — nốt rơi theo tick, 4 lane tone WebAudio (pattern Simon beep), combo, sai nhịp mất combo; canvas | Rhythm game, âm thanh synth sẵn |
| 10 | `slide15` | Trượt ô 1-15 | tap ô kề ô trống / vuốt hàng-cột | `slide15.ts` — shuffle bằng N nước hợp lệ (luôn giải được), đếm nước + thởi gian; DOM + motion pop | Puzzle kinh điển, code nhỏ |

**Không đưa vào đợt này** (backlog nếu cần thêm): doodle jump, stroop màu
chữ, math survival 60s, nonogram, chess/checkers vs AI (đụng scope 2P).

### Kiến trúc chuẩn (mỗi stream)

```
lib/games/solo/{id}.ts            — logic thuần: new(seed)/tick/input/apply,
                                     JSON-serializable, seeded mulberry32,
                                     immutable — KHÔNG React/browser
components/games/solo/{Name}Game.tsx — render + input, canvas dùng
                                     mountGameCanvas (freeze canvas.ts) hoặc
                                     DOM+pc-anim; onOver(score, detail?) 1 lần
throwaway tests (temp, npx tsx)    — invariants từng game, tất cả PASS mới merge
```

**Contracts:** `export function {Name}Game({ onOver }: { onOver: (score: number, detail?: string) => void })` — giống SnakeGame/BreakoutGame. UI tiếng Việt, touch ≥44px, `reducedMotion()` giảm FX (giữ gameplay), KHÔNG emoji trong canvas (DOM được).

### INT (integrator) — việc tách riêng, streams KHÔNG làm

1. **Migration `0029_solo_wave7.sql`** (viết 1 lần đầu W7): widen check
   `game_type` trên `game_sessions` + `game_scores` với 10 id mới — file mới,
   user `supabase db push` khi deploy (chỉ cần trước khi leaderboard ghi).
2. **Sau mỗi stream xong:** `types.ts` +`GameType`/`SOLO_TYPES`,
   `registry.ts` +GAME_META (implemented:true), **play page** (FROZEN — chỉ
   INT được sửa) thêm dynamic import + render branch, `scripts/smoke-solo.ts`
   thêm 2-4 check cơ bản, chạy tsc/lint + cả 2 smoke.
3. Đo precache sau mỗi batch (ảnh đã có sẵn → tăng ~0 ngoài code).

### Batches (mỗi batch 5 stream song song)

- **Batch 1:** tetris, pong, whack, stack, invaders (arcade variety trước)
- **Batch 2:** fruitninja, memorysolo, maze, pianotiles, slide15

**Ước tính:** mỗi stream 1–2 ngày-agent; wall-clock ~2–4 ngày (5 song song/
batch). Nếu agent thiếu: ưu tiên tetris → stack → whack → pong → memorysolo.

---

## 15. WAVE 8 — Chess 2P (chốt 2026-10-01, user "làm tiếp")

**Bối cảnh:** user hỏi 1in8b.life (life simulation — KHÔNG phải retro) + chess.
Chọn chess 2P trước; life-sim để sau (cần bản lành mạnh cho trẻ 8–13).

### Phạm vi
- **Engine thuần mới** `lib/games/engines/chess.ts` — full legal chess:
  legal move gen mọi quân, pawn double-step + capture + en passant +
  promotion (chọn Q/R/B/N), castling đủ điều kiện (chưa đi king/rook, ô trống,
  không qua ô bị chiếu/khi đang bị chiếu), check/checkmate/stalemate, 50-move
  rule (halfmoveClock ≥ 100), insufficient material (K vs K, K+B/N vs K,
  K+B vs K+B cùng màu tượng), threefold repetition qua history hash.
- **Board DOM** `components/games/boards/ChessBoard.tsx`: 8×8 fit-width,
  tap quân → legal-move dots → tap đích → onMove; Unicode chess glyphs
  (♔♕♖♗♘♙ ♚♛♜♝♞♟ — ký tự Unicode chuẩn, render tốt hơn emoji OS); vua bị
  chiếu ring đỏ, last-move highlight, captured trays 2 bên, toạ độ a-h/1-8.
- **Contract props:** `ChessBoard({ state, mySeat, canPlay, onMove })` với
  `onMove(from: number, to: number, promotion?: "q"|"r"|"b"|"n")` — promotion
  chọn popup Q/R/B/N khi pawn tới hàng cuối.
- **2P flow sẵn**: GameType "chess" + MULTIPLAYER_TYPES + meta entry
  (implemented:true) + registry ENGINES `chess: wrap(chessEngine())` +
  GameScreen case (INT) + migration `0030_chess.sql` widen check
  game_sessions + game_scores. Picker [+] tự hiện chess (pickerGames filter).

### Streams
- **W8-E1 (delegate):** engine `engines/chess.ts` + board `ChessBoard.tsx` +
  throwaway tests (initial 20 moves, castle, en passant, promotion, fool's
  mate → win, K vs K → draw, repetition).
- **W8-INT:** types/meta/registry/GameScreen case/migration + smoke-engines
  entries + verify + build + tasklog.

**Không làm phase này:** AI solo (W8b sau nếu cần), life-sim, variant khác.

---

## 16. WAVE 9–13 — Reskin + Juice + Levels (ĐÃ XONG 2026-12-09, log L31)

User duyệt: Kenney CC0 + SVG vẽ tay; 10–15 màn/game + 1–3 sao + unlock tuần tự;
SFX thật + synth fallback; cả 29 game, chia nhiều sub-agent song song.

### Kit nền (W9)
- `lib/games/assets.ts` — manifest typed; packs: `space/`, `particles/`, `ui/`,
  `bg/`, `sfx/` (14 OGG), mỗi pack kèm `license.txt` (CC0). Tổng ≈219KB.
- `components/games/fx/` — ParticleSystem, Juice (shake/flash/freezeFor),
  FloatingTextManager, tween, `playSfx` (HTMLAudio + synth fallback + mute
  `pc:sfx-muted`), `LevelBanner`. API cũ (useGameSound/useWinFeedback/Confetti)
  giữ nguyên.
- `lib/games/levels/` + `components/games/levels/` — `LevelDef` (params/par),
  `LevelResult`, starsFor (1 sao hoàn thành + 1/par đạt, cap 3), isUnlocked
  tuần tự, mergeProgress (best max/min), Dexie **v5 `game_progress`** (key
  `local:<game>:<level>` — LOCAL ONLY, không gửi server), `useLevelProgress`,
  `LevelSelect` (grid sao/khóa), `LevelResult` (sao + Chơi lại/Màn tiếp/Chọn màn).
- Component game tự chứa flow `select → playing → result`; play page không đổi.
- Smoke: `scripts/smoke-levels.ts` + `scripts/smoke-solo-<game>.ts` per game.

### Levels per game (solo)
invaders 10 (boss 5/10, power-up) · fruitninja 12 (frenzy, target 12→65) ·
breakout 15 (layout+power-up) · snake 12 (tường, mồi 5→15) · tetris 17
(Marathon/Sprint/Ultra) · pong 10 (rank AI) · whack 12 (5 loại) · stack 20
(độ cao, gió từ màn 10) · flappy 10 (gap 132→100, ống di chuyển từ màn 4) ·
pianotiles 12 (bài hát, sao accuracy 85%/95%) · maze 15 (fog từ 5, chìa từ 8) ·
memorysolo 10 (lưới 3×4→6×6) · slide15 12 (+daily) · mines 15 (12 campaign+3
classic) · g2048 10 (milestone+challenge) · sudoku 12 (givens 45→27) ·
simon 12 (3 màn reverse).
2P (12 game): chỉ reskin + juice, không màn (đấu người-người); chess = bộ SVG
vẽ tay 2 theme + animation.

### Verify chốt (L31)
tsc 0 · lint 0 · smoke-engines 58/58 · smoke-solo 49/49 · smoke-levels 21/21 ·
231 checks per-game · build 148 entries / 3676.04 KiB. Visual QA trên device
thật do user thực hiện.
