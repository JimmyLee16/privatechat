# W3-PERF-C — Games bundle & lobby (R14)

## 1. Summary

- Tách `GAME_META`, `gameMeta`, `pickerGames`, `GameMeta` sang `lib/games/meta.ts`; file này chỉ có `import type` và không có runtime dependency vào engine.
- `lib/games/registry.ts` giữ engine map và re-export API metadata cũ để không phá caller hiện hữu.
- `GamePickerSheet` đọc metadata từ `meta.ts`. `lib/games/api.ts` vẫn import `registry.ts`, nên picker dynamic-import API **khi bấm chọn game**; nếu chỉ đổi import metadata thì API vẫn kéo engines vào initial chat graph.
- Lobby dùng trailing debounce/coalescing 150 ms, single-flight + một trailing request khi event tới trong lúc fetch, và bỏ qua state update khi payload phòng không đổi. Không đổi `lib/games/lobby.ts`, RLS, public/private policy hay join mode.
- Solo prefetch không còn burst 7 route khi mount: pointer/focus intent được ưu tiên và dedupe; idle queue drain một route mỗi callback (`requestIdleCallback` timeout 2.000 ms, fallback timer 250 ms). Queue vẫn đi hết các route đã implement để giữ hành vi warm cache cho offline. Không sửa SW.

## 2. Files changed

- `lib/games/registry.ts`
- `lib/games/meta.ts` (mới)
- `components/games/GamePickerSheet.tsx`
- `components/games/LobbySection.tsx`
- `app/(app)/games/page.tsx`
- `scripts/qa/w3c-bundle.md` (mới — file này)

Không sửa chat page, `use-game-session`, types, docs khác, package/lock, migration, secrets hoặc git history.

## 3. Static dependency graph (không phải bundle analyzer)

### Phương pháp

Chạy inline Node script dùng TypeScript AST + `ts.resolveModuleName` (Bundler resolution), đi theo runtime `import`/`export ... from`; bỏ `import type`, bỏ `node_modules`, và **không đi theo `import()` khi đo initial static graph**. Số bytes dưới đây là tổng UTF-8 source bytes của các file project trong graph, không phải minified/gzip/bundle bytes.

Để so sánh cùng một snapshot, baseline đọc `HEAD` của `components/games/GamePickerSheet.tsx` và `lib/games/registry.ts` (hai file sạch trước lane), còn after đọc worktree; mọi input khác giữ nguyên giữa hai lượt đo. Không tạo script ngoài ownership.

| Entry / chỉ số | Baseline | Sau W3-PERF-C | Delta |
| --- | ---: | ---: | ---: |
| Chat `[id]` — source files trong initial static graph | 78 | 64 | -14 |
| Chat `[id]` — source bytes | 569.291 | 501.894 | -67.397 |
| Chat `[id]` — engine/`quiz-bank` modules | 11 (48.171 source bytes) | 0 | -11 |
| `GamePickerSheet` — source files | 34 | 6 | -28 |
| `GamePickerSheet` — source bytes | 356.555 | 15.576 | -340.979 |
| `GamePickerSheet` — engine/`quiz-bank` modules | 11 | 0 | -11 |

`draughts` là package ngoài `node_modules` nên không cộng vào source-byte total; baseline có đường `checkers.ts → draughts`, sau không còn đường engine nào trong initial graph.

### Cạnh trước/sau

Trước:

```text
app/(app)/chat/[id]/page.tsx
  └─> components/games/GamePickerSheet.tsx
      ├─> lib/games/api.ts
      │   └─> lib/games/registry.ts
      │       ├─> engines/{nrow,connect4,memory,mathrace,mancala,checkers,rps,battleship,quiz,wordchain}.ts
      │       │   └─> checkers.ts ──> draughts (external)
      │       │       quiz.ts ──> quiz-bank.ts
      │       └─> ...
      └─> lib/games/registry.ts
```

Sau (initial static graph):

```text
app/(app)/chat/[id]/page.tsx
  └─> components/games/GamePickerSheet.tsx
      └─> lib/games/meta.ts       (0 runtime imports)

GamePickerSheet.start()
  └─ ─ dynamic import, chỉ khi chọn game ─ ─> lib/games/api.ts
                                                └─> registry.ts ──> 2P engines
```

`registry.ts` vẫn re-export compat; các consumer khác chưa thuộc ownership không bị đổi contract.

Kiểm tra compat thực tế bằng `npx tsx -e`:

```text
meta compat PASS: 18 types, 11 picker games; engine registry still available
```

### Static measurement cho solo prefetch

Baseline effect duyệt `GAME_META` và gọi đồng loạt **7** `router.prefetch()` cho 7 solo route đã implement. Closure source tĩnh của từng dynamic solo component (không phải route bundle) đo được:

| Component | Source files | Source bytes |
| --- | ---: | ---: |
| `G2048Game` | 3 | 23.086 |
| `MinesGame` | 3 | 29.027 |
| `FlappyGame` | 5 | 51.563 |
| `SudokuGame` | 9 | 30.311 |
| `SimonGame` | 5 | 19.992 |
| `SnakeGame` | 3 | 20.043 |
| `BreakoutGame` | 4 | 25.791 |
| **Tổng cộng (cộng từng closure, có thể trùng dependency)** | — | **199.813** |

Vì có 7 route prefetch mù và closure không nhỏ, đã đổi sang intent + idle budget. Đây là bằng chứng static để quyết định scheduling, không phải số liệu network. Chưa đo offline trên thiết bị thật.

## 4. Lobby behavior

- Realtime `subscribeLobby` gọi scheduler 150 ms; nhiều event trong cùng window dùng chung một timer.
- Nếu fetch đang chạy, event chỉ đặt `queued`; kết thúc fetch tạo tối đa một trailing fetch. Timer và callback bị hủy/vô hiệu khi unmount.
- `setRooms(previous => same ? previous : next)` so sánh payload tối đa 30 phòng; dữ liệu không đổi giữ nguyên reference và tránh render lại.
- `onResumed`, join/withdraw vẫn dùng cùng scheduler; không thay đổi visibility, join policy, presence scope hoặc ciphertext/message flow.
- Chưa có network waterfall/device test cho lobby trong lane này; kết luận coalescing ở mức code review + static verification.

## 5. Tests / gates

### Smoke engines — PASS

Command: `npx tsx scripts/smoke-engines.ts`

```text
  ✓ 1. caro3: hàng ngang thắng
  ✓ 2. caro3: chặn đi sai lượt
  ✓ 3. connect4: thắng dọc cột 0
  ✓ 4. memory: khớp cặp + giữ lượt
  ✓ 5. memory: trật cặp đổi lượt + giữ flipped cho peer thấy
  ✓ 6. mathrace: đúng nhiều hơn thắng (ms không cứu được)
  ✓ 7. mathrace: bằng điểm → nhanh hơn thắng
  ✓ 8. mathrace: chặn nộp 2 lần
  ✓ 9. mancala: rải cascade xuyên bàn + ăn quân
  ✓ 10. mancala: nước 2 cũng cascade qua ô quan
  ✓ 11. mancala: chặn sai lượt / ô đối thủ
  ✓ 12. mancala: ván random hoàn tất (23đ vs 36đ)
  ✓ 13. checkers: nước đầu hợp lệ + đổi lượt
  ✓ 14. checkers: chặn đi 2 lần / sai lượt
  ✓ 15. rps: chặn reveal khi chưa đủ 2 commit
  ✓ 16. rps: chặn reveal sai commitment
  ✓ 17. rps: hiệp 1 resolve đúng
  ✓ 18. rps: Bo3 thắng 2/3 hiệp → done
  ✓ 19. battleship: setup commit → battle
  ✓ 20. battleship: battle chạy tới reveal (honest reports)
  ✓ 21. battleship: reveal + recount xác định winner
  ✓ 22. seq helper: bắt đầu 1 và max+1 (không dùng moves.length)
  ✓ 23. seq helper: INT_MAX bị chặn trước khi cộng
  ✓ 24. battleship: layout rải rác / thiếu ô bị geometry guard chặn
  ✓ 25. battleship: 17 report bịa nhưng chỉ 16 hit thật → no_contest
  ✓ 26. battleship: scattered layout bị reject ngay cả khi khớp commitment
  ✓ 27. 2048: merge trái + spawn + điểm
  ✓ 28. 2048: chặn nước vô ích + phát hiện hết nước
  ✓ 29. mines: click đầu an toàn + đủ mìn
  ✓ 30. mines: cờ chặn lật
  ✓ 31. mines: đạp mìn → thua + lộ toàn bộ
  ✓ 32. flappy: flap physics
  ✓ 33. flappy: rơi chạm đất → over
  ✓ 34. flappy: ống vượt → ghi điểm
  ✓ 35. quiz: đúng nhiều hơn thắng
  ✓ 36. quiz: cùng điểm nhanh hơn thắng
  ✓ 37. quiz: bank seeded deterministic
  ✓ 38. wordchain: chuỗi hợp lệ
  ✓ 39. wordchain: chặn sai âm tiết đầu
  ✓ 40. wordchain: chặn từ 1 tiếng
  ✓ 41. wordchain: chặn sai lượt
  ✓ 42. wordchain: chặn từ đã dùng
  ✓ 43. wordchain: claim timeout >60s thắng
  ✓ 44. wordchain: chặn claim khi chưa hết giờ
  ✓ 45. sudoku: solution hợp lệ + givens đúng
  ✓ 46. sudoku: score theo độ khó
  ✓ 47. simon: đúng clear vòng / sai → over

47 smoke checks passed ✅
```

### TypeScript — FAIL do file ngoài ownership

Command: `npx tsc --noEmit`

```text
lib/stores/chat.ts(1672,42): error TS2345: Argument of type 'ChatSessionToken' is not assignable to parameter of type 'string'.
types/database.ts(1596,7): error TS2300: Duplicate identifier 'get_directory_profiles'.
types/database.ts(1606,7): error TS2300: Duplicate identifier 'get_family_invite_code'.
types/database.ts(1610,7): error TS2300: Duplicate identifier 'get_directory_profiles'.
types/database.ts(1620,7): error TS2300: Duplicate identifier 'get_family_invite_code'.
```

Không có lỗi tsc nào trỏ vào 5 file TS/TSX của lane; không sửa các file ngoài scope để tránh conflict.

### ESLint full — FAIL do file ngoài ownership

Command: `npm run lint`

```text
D:\web\privatechat\lib\stores\chat.ts
    3:10  warning  'useCallback' is defined but never used                      @typescript-eslint/no-unused-vars
  636:5   error    'openConvAttempt' is never reassigned. Use 'const' instead   prefer-const
  636:5   warning  'openConvAttempt' is assigned a value but never used         @typescript-eslint/no-unused-vars
  812:10  warning  'ensureConversationFocusListener' is defined but never used  @typescript-eslint/no-unused-vars

D:\web\privatechat\scripts\colorize-mermaid.cjs
   4:12  error    A `require()` style import is forbidden    @typescript-eslint/no-require-imports
   5:14  error    A `require()` style import is forbidden    @typescript-eslint/no-require-imports
  39:11  warning  'line' is assigned a value but never used  @typescript-eslint/no-unused-vars

D:\web\privatechat\scripts\extract-mermaid.cjs
   1:12  error  A `require()` style import is forbidden  @typescript-eslint/no-require-imports
   2:14  error  A `require()` style import is forbidden  @typescript-eslint/no-require-imports

✖ 9 problems (5 errors, 4 warnings)
  1 error and 0 warnings potentially fixable with the `--fix` option.
```

### ESLint phạm vi lane — PASS

Command:

```text
npx eslint "lib/games/registry.ts" "lib/games/meta.ts" "components/games/GamePickerSheet.tsx" "components/games/LobbySection.tsx" "app/(app)/games/page.tsx"
```

Kết quả: không output, exit code 0.

### Build / bundle analyzer

Không chạy `npm run build`, không tạo bundle analyzer và không bịa bundle bytes theo yêu cầu/R6. Cần coordinator đo production bundle và chat first-load sau khi tích hợp W3-PERF-A.

## 6. GitNexus impact / graph changes

Repository: `privatechat` (`D:\web\privatechat`); worktree: cùng đường dẫn; branch `master`; index commit `5539a2f` = HEAD tại thời điểm kiểm tra. Index báo **stale** vì worktree đã có nhiều thay đổi ngoài lane; không chạy re-index để không ghi ngoài ownership.

Đã chạy trước edit:

- `impact GAME_META --direction upstream`: `UNKNOWN`, 0 caller được graph resolve; đã xác nhận bằng text search toàn bộ import/caller trước khi tách, không hiểu UNKNOWN là unused.
- `impact gameMeta --direction upstream`: **CRITICAL**, 24 symbols, 11 direct, 10 processes. Cảnh báo đã gửi coordinator; giữ nguyên signature/behavior và re-export compat để tránh breaking 11 caller.
- `impact pickerGames`, `GamePickerSheet`, `getEngine`: LOW; `pickerGames` có direct caller `GamePickerSheet` và ảnh hưởng gián tiếp `ChatPage`; `getEngine` có `useGameSession` ở d=1.
- `impact LobbySection`: LOW, direct caller `GamesLobby`.
- `impact GamesLobby`: UNKNOWN (route entry không có caller được index resolve), đã đối chiếu route/source text.

Sau edit chạy `node .gitnexus/run.cjs detect-changes --scope all --repo .`: 97 files / 909 symbols / 438 affected processes, risk `critical`. Kết quả này bao gồm worktree bẩn có sẵn và không phải clean check riêng của lane; không dùng nó để quy kết toàn bộ thay đổi cho W3-PERF-C. Không commit/push/reset/rebase.

## 7. Deviations và integration requests

### Deviations

1. Không sửa `app/(app)/chat/[id]/page.tsx` vì W3-PERF-A sở hữu. Thay vào đó dynamic import `lib/games/api.ts` ngay trong `GamePickerSheet.start()` là cần thiết: `api.ts → registry.ts` là cạnh runtime còn lại kéo engines. Đây là thay đổi trong file được phép, giữ nguyên props/flow tạo session và toast lỗi.
2. Không có production bundle size hay offline/device number vì cấm build và chưa có device test. Các con số ở §3 là static source graph, không phải bundle bytes.
3. Full tsc/eslint chưa xanh do các lỗi ngoài ownership nêu nguyên văn ở §5; chỉ lint phạm vi lane được báo PASS.

### Integration requests

- **W3-PERF-A:** tại `app/(app)/chat/[id]/page.tsx`, đổi static import `GamePickerSheet` sang `next/dynamic` (giữ named export và props `{ open, onClose, convId }`), ưu tiên tải khi `gamesOpen`/intent. Không đưa lại `lib/games/api` vào static import của picker. TODO tương ứng đã nằm trong `GamePickerSheet.tsx`.
- **Coordinator/owners của `lib/stores/chat.ts`, `types/database.ts`, `scripts/colorize-mermaid.cjs`, `scripts/extract-mermaid.cjs`:** xử lý các lỗi full tsc/eslint ở §5 rồi chạy lại gate tập trung.
- **Coordinator:** sau khi merge W3-PERF-A và khi được phép build, xác nhận production chat first-load, `GamePickerSheet` chunk không chứa `draughts`/quiz data, lobby burst bằng network waterfall và offline solo trên thiết bị thật.

## 8. Tasklog block (coordinator dán vào `docs/tasklog.md`)

```text
[W3-PERF-C] Tách metadata game sang lib/games/meta.ts + registry re-export compat.
GamePickerSheet dùng meta và dynamic-import games/api khi start; initial chat static
graph không còn 2P engines/quiz-bank/draughts path (78→64 source files; source-only,
không phải bundle bytes). Lobby refetch trailing 150ms + single-flight/coalesce + skip
unchanged rooms. Solo prefetch intent + idle queue một route/callback, vẫn drain để
warm offline. Smoke engines: 47/47 PASS. ESLint phạm vi lane: PASS. Full tsc/lint:
FAIL do lỗi ngoài ownership (lib/stores/chat.ts, types/database.ts, mermaid scripts),
đã ghi trong scripts/qa/w3c-bundle.md. Chưa build/device test. Integration: W3-PERF-A
dynamic-import GamePickerSheet từ chat/[id]/page.tsx; coordinator verify production
bundle + network/offline sau merge.
```
