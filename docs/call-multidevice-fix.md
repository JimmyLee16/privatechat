# Call Multi-Device Fix — 1 account đăng nhập nhiều thiết bị

> Nguồn: review `docs/tv-plan.md` (2026-10-03). Bug **có sẵn trong app web +
> mobile**, độc lập với TV — TV chỉ làm nó dễ xảy ra hơn (luôn bật).
> Kiểm chứng bằng đọc code, **chưa repro trên thiết bị thật**. Số dòng lấy
> tại thời điểm review (`lib/call/use-call.ts`, `lib/call/rtc.ts`).
> Trạng thái: **chưa sửa**. Phải sửa trước khi ship Track B của TV plan.
>
> **Verify lần 2 (2026-10-03):** rà lại toàn bộ claim + số dòng với code —
> khớp về engine, K1–K6 đều trace được bằng code (kể cả MAC H4 không chặn
> được K2: signer derive theo account ECDH, decline từ thiết bị anh em có
> MAC hợp lệ). **[Errata verify-3/4 — đã vá ở §12]** câu "khớp 100%" cũ là
> overclaim (§1 sai chi tiết RLS, 4.2.2 overclaim K3). Bổ sung sau verify:
> mục 8 (RingRTC/industry), 4.2.6 + T9 (làm K6 trọn vẹn), chỉnh 4.2.2 +
> đường dẫn signal-hmac.

## 1. Cơ chế hiện tại (liên quan)

- Mỗi thiết bị của callee subscribe `postgres_changes` INSERT `call_logs`
  `callee_id=eq.{me}` (`use-call.ts:1271-1287`) + broadcast `user:{me}` +
  `recoverMissedRinging` khi resume/unlock (`:652-672`, query row
  `status='ringing'` trong `RING_TIMEOUT_MS` = 120s). Push tới mọi thiết bị.
  → **Mọi thiết bị đang unlock của callee đều ring.**
- Signal đi trên `callsig:{call_id}`, payload `{type, call_id, conv_id,
  from, to, …, mac}` (`sendSignal` `:218-243`). `from` = **user id**, không
  phân biệt thiết bị.
- Echo filter `if (raw.from === me) return` (`:312`) — chặn echo của
  chính mình, nhưng **cũng chặn luôn signal của thiết bị khác cùng account**.
- Caller nhận answer: `rtc.setAnswer` chỉ apply khi `signalingState ===
  "have-local-offer"` (`rtc.ts:240-246`) → answer thứ 2 bị bỏ qua (tốt).
- Caller nhận `call.decline` → `finalize(reason)` **không check state**
  (`:390-402`); nhận `call.hangup` → `finalize` (`:404-407`).
- Callee không ghi `call_logs` trong **code** (engine chỉ update khi
  `direction === 'outgoing'`, `onConnected` `:1098-1115`); RLS
  `cl_update` (`0002_rls.sql:185-188`) **vẫn cho phép cả callee** update
  (`caller_id = auth.uid() or callee_id = auth.uid()` — errata verify-3,
  §12). Caller chỉ ghi `status='answered'` khi ICE connected. Callee
  không subscribe UPDATE `call_logs`.
- `finalize` phía callee không gửi signal, chỉ teardown local
  (`:1117-1190`).

## 2. Kịch bản lỗi

Callee B đăng nhập trên Phone + PC (cả 2 unlock, app mở). A gọi B.

| # | Kịch bản | Kết quả hiện tại | Mức độ |
|---|---|---|---|
| K1 | B nghe trên Phone | Call chạy bình thường. PC **vẫn ring tới 120s** rồi toast "Cuộc gọi nhỡ" (sai — đã nghe). Answer của Phone bị PC lọc ở `:312`. | Trung bình (UX) |
| K2 | Đang nói trên Phone, B bấm **Từ chối** trên PC cho im | PC đang `ringing` → gửi `call.decline` (`decline()` `:906-914`) → A `finalize("declined")` → **cắt call đang chạy với Phone**; `call_logs` bị ghi đè `declined`. | **Cao** — rất dễ gặp |
| K3 | Cả Phone và PC cùng bấm nghe | A apply answer đầu, bỏ answer sau. Máy chậm kẹt `connecting` → watchdog 30s → toast "Cuộc gọi lỗi". ICE candidate của máy chậm vẫn bắn sang A (addIce warn, vô hại). | Trung bình |
| K4 | Như K3, B bấm **Cúp máy** trên máy đang kẹt | Gửi `call.hangup` (`hangup()` `:920-923`) → A `finalize` → **cắt call đang chạy** với máy kia. | Cao |
| K5 | B đang trong call X trên Phone; call Y đến | Phone gửi busy decline cho Y (`presentIncoming` `:766-770`) → A' kết thúc "busy". PC (idle) **vẫn ring Y tới 120s** (không nhận được hangup — A' finalize không broadcast). | Thấp (UX) |
| K6 | PC resume/unlock trong lúc Phone đang call (trước khi caller ghi `answered`) | `recoverMissedRinging` thấy row còn `ringing` → PC ring ảo. | Thấp |

Phía **caller** đa thiết bị: không thấy vấn đề — chỉ thiết bị bấm gọi tạo
`call_logs` + `callsig` channel.

## 3. Root cause

1. Signal không có định danh **thiết bị** → không phân biệt được "echo của
   tôi" với "thiết bị khác của tôi", và caller không biết signal đến từ
   thiết bị nào của callee.
2. Caller không "chốt" thiết bị đã answer — chấp nhận `decline`/`hangup`
   từ bất kỳ ai mang `from = callee`.
3. Thiết bị callee không có tín hiệu "đã nghe ở nơi khác" để dừng ring.

## 4. Hướng sửa

Chỉ client (`lib/call/use-call.ts` + type `CallSignal` trong
`lib/call/signaling.ts`). **Không** đổi schema/RLS/edge function.

### 4.1 Patch tối thiểu (P0 — chặn K2, vài dòng)

Caller bỏ qua `call.decline` khi đã qua ringing:

```ts
case "call.decline": {
  if (s.direction === "outgoing" && s.signalPhase === "answer-applied") return;
  …
}
```

- Chặn được K2 (case phổ biến nhất). Không chặn K1, K3, K4, K5.
- Không đổi wire format → không vấn đề tương thích giữa các bản app.
- **KHÔNG copy-paste guard này sang `call.hangup`**: hangup là tín hiệu
  HỢP LỆ sau answer-applied (callee cúp máy bình thường) → guard tương tự
  = caller không bao giờ kết thúc được call (zombie `active`, không có
  watchdog ở active). K4 chờ `answeredDev` (4.2.3, so sánh dev equality).

### 4.2 Fix đầy đủ (P1 — device id)

1. **`dev`**: id ngẫu nhiên per app-instance (module-level,
   `bytesToBase64Url(randomBytes(8))`), thêm vào mọi signal trong
   `sendSignal` + `sendQuickDecline` + ping `call.incoming`.
   - HMAC ký `canonicalJson(payload)` toàn bộ object
      (`lib/crypto/signal-hmac.ts:64-75`; canonical serializer sort keys đệ
      quy — `lib/crypto/encoding.ts:105-121`) → `dev` được ký tự động.
   - Client bản cũ verify nguyên object kể cả field lạ → **vẫn verify
     được**; chỉ không dùng `dev`.
2. **Echo filter**: `raw.from === me && raw.dev === myDev` → echo, bỏ.
   `raw.from === me && raw.dev !== myDev` → signal của **thiết bị anh em**:
    - đang `ringing` incoming + nhận `call.answer` từ anh em → finalize im
      lặng, reason mới `answered_elsewhere` (không toast "nhỡ", không gửi
      signal) → fix K1. Rule **`ringing`-only** — KHÔNG mở rộng
      `connecting` (winner sẽ tự sát qua answer broadcast của máy thua,
      §10.2); máy thua `connecting` dừng qua broadcast `accepted_dev` của
      caller (4.2.6). K6 chỉ fix một phần ở đây (thiết bị join sau answer
      miss broadcast) → nốt nhờ 4.2.6.
    - đang `ringing` incoming + nhận `call.decline` từ anh em (reason
      `declined`/`busy`/`disabled`/`quiet`) → finalize im lặng, reason
      `declined_elsewhere` → từ chối ở 1 máy dừng ring mọi máy; **K5 fix
      bằng dev-id** (PC ring Y nhận decline busy của Phone), lưới 4.2.4
      chỉ còn dự phòng miss-broadcast (mirror RingRTC
      `DeclinedOnAnotherDevice` — §9.4, duyệt VÀO ở §12).
    - còn lại → bỏ qua.
    - Thiếu `dev` (signal từ client cũ) → giữ hành vi cũ (`from === me` →
      bỏ).
3. **Caller chốt thiết bị** (`answeredDev`): set khi `setAnswer` trả
   `true`. Sau đó `call.decline` / `call.hangup` / `call.ice` /
   `call.ping` có `dev` khác `answeredDev` → bỏ qua → fix K2, K3, K4.
   Signal thiếu `dev` (callee bản cũ) → chấp nhận như hiện tại (không tệ
   hơn bây giờ).
4. **Lưới UPDATE `call_logs`** (dự phòng miss-broadcast — K5 giờ fix
   chính bằng sibling-decline ở 4.2.2): khi `presentIncoming`, subscribe
   UPDATE `call_logs` `id=eq.{callId}` → `status` khác `ringing` mà mình
   chưa nghe → finalize im lặng. Lưu ý K5 caller finalize "busy" ghi
   `declined` → event UPDATE có bắn → PC dừng. Lifecycle: subscribe tạo
   trong `presentIncoming`, teardown trong `finalize`; không cần
   migration — `0004:18-23` đã add publication, `cl_select` đủ cho
   realtime RLS.
5. **Wire-types + reason**: `CallSignal` (`signaling.ts:37-55`) thêm field
   `accepted_dev?: string` + `"answered_elsewhere"` vào union `reason`
   (`:46-53`); `CallEndReason` (`stores/call.ts:13-22`) thêm
   `answered_elsewhere` + `declined_elsewhere`. Label im lặng — không
   toast "nhỡ"/"lỗi" (tối đa toast nhẹ "Đã nghe trên thiết bị khác").
   Field mới nằm trong payload → HMAC ký tự động; bản cũ verify vẫn OK
   (field lạ).
6. **`answered_elsewhere` broadcast từ caller** (revise theo §9.3 + §10.2
   + §11.3.2; bản verify-2 cũ của mục này là footgun tự sát winner — đã
   gạt bỏ):
   - **Broadcast-on-apply**: NGAY khi `setAnswer` trả true
     (`use-call.ts:363-373`), caller broadcast `call.hangup` reason
     `answered_elsewhere` kèm field riêng `accepted_dev` = dev của máy đã
     nghe (KHÔNG overload `dev` — `dev` là sender's dev, ở đây là caller).
     Mirror RingRTC `handle_remotely_accepted_connection`: signaling gửi
     ALL, winner tự lọc. Dừng cả máy `ringing` (K1) lẫn máy thua
     `connecting` (K3) trong ~1s.
   - **Rule callee nhận**: `reason === 'answered_elsewhere'` →
     `accepted_dev === myDev` ? return (mình là winner) :
     `finalize('answered_elsewhere')` im lặng.
   - **Cập nhật `answeredDev`/`accepted_dev` ở MỌI lần `setAnswer`
     true** — kể cả ICE restart (answer restart cũng qua
     have-local-offer); re-broadcast idempotent: máy idle drop tại H4
     signer-null (`use-call.ts:320`, errata §12), winner ignore.
   - **Re-send-on-ping (K6)**: caller đã answer + nhận `call.ping` từ
     `dev ≠ answeredDev` (hiện `resendOffer()` no-op khi
     `signalingState === 'stable'`, `use-call.ts:569-575` → máy kia bị
     treo) → gửi lại broadcast trên để late-joiner dừng im lặng.

### 4.3 Tương thích khi rollout

- Wire format chỉ **thêm** field → bản cũ ↔ bản mới vẫn gọi được.
- Chỉ khi **cả caller và mọi thiết bị callee** lên bản mới thì K2–K4 mới
  hết hoàn toàn. PWA tự update qua SW → khoảng chuyển tiếp ngắn.
- P0 có thể ship ngay độc lập, P1 ship sau; P0 không xung đột P1.

## 5. Quy trình an toàn (bắt buộc)

- GitNexus impact **trước khi sửa**: `onSignal`, `sendSignal`,
  `sendQuickDecline`, `decline`, `hangup`, `finalize`, `presentIncoming`,
  `CallSignalingChannel`, type `CallSignal`. Báo risk; HIGH/CRITICAL →
  báo chủ dự án trước.
- Không đổi thứ tự/logic H4 (MAC fail-closed, call_logs cross-check) —
  chỉ thêm nhánh lọc **sau** verify MAC.
- `npm run build` + `npx tsc --noEmit` + `npm run lint` sạch.
- `detect_changes` trước commit.
- Bump `CALL_ENGINE_VERSION` (`rtc.ts:11-13` — comment yêu cầu bump mỗi
  lần sửa engine): bằng chứng bundle mới trên iOS PWA/SW cache khi test
  T1–T10.
- Sửa luôn comment header `use-call.ts:12` ("ring timeout 60s" — thực tế
  `RING_TIMEOUT_MS = 120_000`) khi đụng file: comment stale, dễ gây hiểu
  nhầm ring window khi test.

## 6. Test matrix (thiết bị thật, tối thiểu 3 máy)

| # | Setup | Kỳ vọng sau fix |
|---|---|---|
| T1 | A gọi B (Phone+PC), B nghe Phone | PC dừng ring trong ~1s, không toast "nhỡ" (P1) |
| T2 | T1 + B bấm Từ chối trên PC (nếu còn ring) | Call A↔Phone **không** đứt (P0) |
| T3 | B bấm nghe cả 2 máy | 1 máy connect; máy kia dừng trong ~1s qua broadcast `accepted_dev` (không chờ watchdog 30s), không cắt call (P1 + 4.2.6) |
| T4 | T3 + cúp máy trên máy không connect | Call vẫn chạy (P1) |
| T5 | B đang call X trên Phone, A' gọi Y | A' nhận "bận"; PC dừng ring Y qua sibling-decline (P1 + 4.2.2; lưới 4.2.4 chỉ dự phòng miss-broadcast) |
| T6 | B 1 thiết bị (regression) | Gọi/nghe/từ chối/cúp/ICE restart/đổi mạng như cũ |
| T7 | Caller bản cũ ↔ callee bản mới và ngược lại | Gọi được, MAC verify OK |
| T8 | Child `calls_enabled=false` / giờ nghỉ, 2 thiết bị | Cả 2 auto-decline, không ring |
| T9 | B nghe Phone; PC resume/mở app SAU khi Phone đã answer (miss answer broadcast) | PC ping caller → nhận `answered_elsewhere` → dừng ring im lặng, không toast "nhỡ" (P1 + 4.2.6) |
| T10 | A gọi B (Phone+PC cùng ring), B bấm Từ chối trên PC | Phone dừng ring im lặng (`declined_elsewhere`); A finalize "declined" bình thường (P1 + 4.2.2) |

## 7. Liên quan

- `docs/tv-plan.md` Track B — phụ thuộc fix này; `tv/call.ts` phải implement
  cùng giao thức `dev` (mirror 4.2, kể cả 4.2.6).

## 8. Tham khảo industry — RingRTC (Signal) + các app lớn

> Nguồn đọc trực tiếp 2026-10-03: `src/rust/src/core/signaling.rs` của
> [ringrtc](https://github.com/signalapp/ringrtc) — thư viện call của
> Signal, cùng mô hình E2EE + WebRTC như app mình. **AGPLv3 — chỉ tham
> khảo thiết kế, không copy code** (quy tắc chung của repo).

### 8.1 Bốn pattern industry

1. **DeviceId là citizen hạng nhất trong signaling** (Signal RingRTC,
   WhatsApp linked devices, Discord sessions). Mọi message nhận đều gắn
   `sender_device_id` (`ReceivedOffer/Answer/Ice/Hangup/Busy`); comment
   gốc: "The caller sends this to several callees" (offer fan-out
   per-device), "Answers are always sent to one device, never broadcast",
   "Hangup messages are always broadcast to all devices". Signal/WhatsApp
   đi xa hơn: **mỗi thiết bị có identity key riêng** → thiết bị anh em
   không thể giả danh nhau. Mình: `dev` chỉ là tag ký bởi key dùng chung
   của account → sibling có thể giả `dev` của nhau — chấp nhận được vì
   cùng 1 user, cùng giữ identity private key (bài toán là UX đúng đắn,
   không phải adversarial).
2. **Caller-side arbitration + state machine nghiêm ngặt** (tất cả):
   caller chốt thiết bị đã answer; decline/hangup/ICE từ thiết bị khác
   bị drop. RingRTC có hẳn `call_fsm.rs` (finite state machine) — không
   tồn tại handler "không check state" kiểu `call.decline` → `finalize()`
   hiện tại của mình. K2/K4 không thể xảy ra theo thiết kế.
3. **"Answered/Declined/Busy On Another Device" là reason chuẩn, không
   phải timeout** (tất cả). `HangupType { Normal=0,
   AcceptedOnAnotherDevice=1, DeclinedOnAnotherDevice=2,
   BusyOnAnotherDevice=3, NeedPermission=4 }` → thiết bị anh em dừng ring
   TỨC THÔI qua signal. FaceTime/Telegram/WhatsApp/Messenger tương tự:
   nghe ở 1 máy, máy khác tắt chuông gần như ngay + UI "answered on
   another device".
4. **Server-authoritative call state** (FaceTime, Telegram, Messenger):
   call coordinator server giữ trạng thái call, mọi thiết bị quan sát.
   Discord: single active voice session per user — thiết bị mới join
   "chiếm" call (takeover/handoff), không multi-ring conflict. WhatsApp
   pre-multi-device: né hẳn bài toán (chỉ phone được gọi).

### 8.2 Mapping pattern → plan của mình

| Industry | Trong plan này | Ghi chú |
|---|---|---|
| DeviceId trong mọi signal | 4.2.1 (`dev`) | Bản rút gọn; per-device identity key = nâng cấp xa hơn, chưa cần cho bug này |
| Caller arbitration + FSM guard | **P0** + 4.2.3 (`answeredDev`) | P0 là state-machine guard chuẩn ngành, không phải vá vội |
| AcceptedOnAnotherDevice | Broadcast-on-apply 4.2.6 (`accepted_dev`) + sibling-answer fast-path 4.2.2 (`ringing`-only) | Máy thua K3 dừng ~1s thay vì watchdog 30s (§10.2) |
| DeclinedOnAnotherDevice | Sibling-decline 4.2.2 (`declined_elsewhere`) | K5 fix bằng dev-id; lưới 4.2.4 chỉ dự phòng (duyệt VÀO ở §12) |
| Hangup broadcast tới mọi thiết bị | 4.2.6 (broadcast-on-apply + re-send-on-ping) | Topology broadcast của mình có sẵn — hiện chỉ bị echo-filter chặn |
| Server call state | Lưới 4.2.4 (UPDATE `call_logs`) | Dự phòng miss-broadcast (K5/K6 offline) — thiết bị vẫn hội tụ được |

**Kết luận:** P0 + P1 (kể cả 4.2.6) + lưới 4.2.4 ≈ RingRTC rút gọn, thích
ứng broadcast topology của Supabase Realtime. Không có pattern industry
nào vừa nhẹ hơn vừa giải quyết trọn K1–K6.

## 9. Verify lần 3 (2026-10-03) — đối chiếu code + đọc trực tiếp nguồn RingRTC

> Cross-check bản verify-2. Kết quả: phần mới (§8, 4.2.6, T9) đúng về nguồn
> và đúng code nhận định — nhưng còn **2 lỗi cũ chưa sửa + 1 lỗi MỚI
> (footgun 4.2.6)**. Cần xử lý trước khi implement.

### 9.1 Đã xác minh đúng

- **§8 (RingRTC) khớp nguồn sống** (`ringrtc` `main`, fetch raw
  2026-10-03):
  - `core/signaling.rs`: comment gốc đúng nguyên văn — `Offer`: "The
    caller sends this to several callees"; `SendAnswer`: "Answers are
    always sent to one device, never broadcast"; `SendHangup`: "Hangup
    messages are always broadcast to all devices".
  - `HangupType` enum đúng giá trị: `Normal=0, AcceptedOnAnotherDevice=1,
    DeclinedOnAnotherDevice=2, BusyOnAnotherDevice=3, NeedPermission=4`.
  - Mọi `Received{Offer,Answer,Ice,Hangup,Busy}` đều có
    `sender_device_id`(+ `sender_identity_key`/`receiver_identity_key` →
    claim "mỗi thiết bị có identity key riêng" có sở cứ trong nguồn).
  - `core/call_fsm.rs` tồn tại; FSM match tường minh `(state, event)` với
    nhánh `unexpected_state` warn — đúng claim "không có handler không
    check state".
- **Premise của 4.2.6 đúng code**: `resendOffer()` no-op khi
  `signalingState === 'stable'` (`use-call.ts:569-575` — số dòng chính
  xác); thiết bị join muộn thật sự ping caller khi chưa có offer stash
  (`presentIncoming` `use-call.ts:825-827`) → trigger của 4.2.6 có.

### 9.2 Hai lỗi từ verify trước vẫn chưa sửa

1. **§1 sai lý do RLS** (vẫn còn trong bản verify-2): "Callee không bao
   giờ ghi `call_logs` (RLS — caller owns row)" — **sai chi tiết
   ngoặc**. `cl_update` (`supabase/migrations/0002_rls.sql:185-188`) cho
   phép **cả callee** update (`caller_id = auth.uid() or callee_id =
   auth.uid()`; comment policy gốc: `-- answer/decline/hangup`).
   Header verify-2 nói "khớp 100%" nhưng claim này chưa từng khớp.
   Sửa thành: "(code — callee engine không ghi; RLS `cl_update` vẫn cho
   phép callee)".
2. **4.2.2 tự mâu thuẫn về K3**: nhánh sibling-answer ghi điều kiện
   "đang `ringing` incoming" nhưng máy thua trong K3 đang **`connecting`**
   (`accept()` patch `connecting` ngay, `use-call.ts:849`) → theo điều
   kiện hiện tại nó rơi vào nhánh "còn lại → bỏ qua" → **vẫn kẹt 30s
   watchdog**, trái claim "(K3: máy thua cũng dừng ngay)" và sẽ làm T3
   fail. Sửa điều kiện thành: `ringing || connecting` (state incoming).

### 9.3 Lỗi MỚI (footgun trong 4.2.6) — quan trọng nhất

Caller reply `call.hangup` + reason `answered_elsewhere` qua **broadcast**
→ **máy winner (đang active/connecting) cũng nhận được** → handler hiện
tại `case "call.hangup"` finalize vô điều kiện → **tự giết call đang
chạy** — tức tái tạo đúng K4 mà P1 đi fix.

RingRTC solve đúng chỗ này (nguồn `call_fsm.rs::handle_received_hangup`):

- `AcceptedOnAnotherDevice(DeviceId)` — hangup **mang device-id của máy
  đã nghe** (không nằm ở `sender_device_id` của gói tin);
- receiver callee: `Some(local_device_id) == hangup_device_id → ignore`
  (comment gốc: "If the callee that originated the hangup, ignore
  messages that are propagated back to us from the caller");
- caller-side: "If already connected to device A, ignore hangup messages
  from device B" (guard `sender_device_id != active_device_id` — đúng
  `answeredDev` 4.2.3);
- `handle_remotely_accepted_connection`: caller gửi
  `Hangup::AcceptedOnAnotherDevice(accepted_dev)` **to all EXCEPT
  accepted device** (`send_hangup_via_signaling_to_all` +
  `..._all_except`).

→ **Sửa 4.2.6** theo pattern trên: reply phải mang **field riêng**
(ví dụ `accepted_dev`) chỉ dev máy đã nghe — **không overload** `dev`
(4.2.1 định nghĩa `dev` = sender's dev; reply là caller gửi thì `dev`
= caller). Rule callee nhận:

```ts
// callee nhận call.hangup với reason "answered_elsewhere" + accepted_dev
if (raw.reason === "answered_elsewhere") {
  if (raw.accepted_dev === myDev) return; // mình là winner
  return finalize("answered_elsewhere");  // im lặng (rule 4.2.5)
}
```

Broadcast duy nhất đó dừng MỌI thiết bị trừ winner (kể cả máy thứ 3
đang ring). `accepted_dev` nằm trong payload → được HMAC ký tự động.

### 9.4 Đề xuất tùy chọn (từ nguồn, cùng pattern — giảm phụ thuộc 4.2.4)

RingRTC có riêng `DeclinedOnAnotherDevice`/`BusyOnAnotherDevice` → mở
rộng nhánh sibling 4.2.2 cho `call.decline` từ thiết bị anh em
(reason `busy`/`declined`): callee đang ring `id` khác nhận decline của
anh em → finalize im lặng → **K5 fix bằng dev-id, không cần 4.2.4**
(PC ring call Y sẽ nhận decline busy của Phone — hiện bị echo-filter chặn).
Chỉ sót trường hợp thiết bị **offline đúng lúc decline** (miss broadcast)
→ 4.2.4 đóng vai lưới — đúng vị trí "tuỳ chọn" hiện tại của nó; và lưu ý
4.2.6 **không thể** cứu K5 (caller K5 finalize busy rồi hủy channel →
không còn ai reply ping) — nếu không thêm sibling-decline thì 4.2.4 phải
là điều kiện cần cho T5, không còn "tuỳ chọn".

→ Sau khi patch §1 (RLS), 4.2.2 (K3), 4.2.6 (accepted_dev) thì plan coi
như đủ chặt để review kỹ thuật vòng cuối.

## 10. Verify lần 4 (2026-10-03) — xác nhận mục 9 + phản biện 9.2.2 + thiếu sót wire-type/ops

> Đối chiếu độc lập mục 9: code (`use-call.ts`), migration (`0002_rls.sql`,
> `0031`), nguồn RingRTC (fetch lại trực tiếp `core/signaling.rs` +
> `core/call_fsm.rs`, không dùng lại trích dẫn của mục 9). Kết quả: **3/3
> phát hiện của mục 9 đúng** — nhưng **đề xuất sửa 9.2.2 nguyên văn
> ("`ringing || connecting`") tạo footgun mới, không được implement theo**
> — xem 10.2. Kèm 6 thiếu sót wire-type/ops (10.3) và danh sách patch chờ
> duyệt (10.4).

### 10.1 Xác nhận mục 9 (đối chiếu độc lập)

- **9.2.1 (RLS) — đúng.** `cl_update` (`0002_rls.sql:185-188`):
  `caller_id = auth.uid() or callee_id = auth.uid()` (comment gốc
  `-- answer/decline/hangup`); `0031:129` chỉ replace `cl_insert`, không
  đụng `cl_update` → callee CÓ quyền update row. §1 gốc sai chi tiết lý
  do: đúng là do **code** (`onConnected` `use-call.ts:1107-1114` chỉ
  update khi `direction === "outgoing"`), không phải RLS chặn. Header
  verify-2 "khớp 100%" là overclaim — verify-2 đọc engine mà không đọc
  migration.
- **9.2.2 (chẩn đoán K3) — đúng.** `accept()` patch `state: "connecting"`
  ngay (`use-call.ts:849`) → máy thua rơi nhánh "còn lại → bỏ qua" của
  4.2.2 → vẫn kẹt watchdog 30s. Câu "(K3: máy thua cũng dừng ngay)" trong
  4.2.2 (verify-2 thêm vào) là overclaim.
- **9.3 (footgun 4.2.6) — đúng, quan trọng nhất.** Đối chiếu trực tiếp
  `call_fsm.rs`: `handle_received_hangup` có đúng 2 guard như mục 9 trích —
  `Incoming && local_device_id == hangup_device_id → ignore` ("If the
  callee that originated the hangup…") và `sender_device_id !=
  active_device_id → ignore` ("If already connected to device A…").
  `handle_remotely_accepted_connection` gửi
  `Hangup::AcceptedOnAnotherDevice(accepted_dev)` — RTP-data
  `all_except` accepted device, còn **signaling gửi ALL** (winner tự lọc
  bằng guard đầu tiên). → Broadcast reply như 4.2.6 hiện viết (không có
  `accepted_dev`) = winner nhận + handler hangup vô điều kiện
  (`use-call.ts:404-406`) → tự tái tạo K4. Sửa theo 9.3 là bắt buộc.
- **9.4 (sibling-decline + "4.2.6 không cứu K5") — đúng.** `call_fsm.rs`:
  `(HangupType::Normal, Outgoing) → propagate
  DeclinedOnAnotherDevice(sender_device_id)` all-except-originator → có
  căn cứ nguồn. Caller K5 finalize busy → `sig.destroy()`
  (`use-call.ts:1178-1182`) → không còn ai reply ping → nếu không làm
  sibling-decline thì 4.2.4 là **điều kiện cần** cho T5 (không còn
  "tuỳ chọn").

### 10.2 Phản biện đề xuất 9.2.2 — footgun "winner tự sát"

Đề xuất "Sửa điều kiện thành `ringing || connecting`" phải **loại bỏ**:

K3, cả 2 máy cùng accept, A đã apply answer của Phone (`answeredDev =
Phone`):
- PC (thua, `connecting`) nhận answer broadcast của Phone → finalize ✓
- Phone (thắng) cũng nhận answer broadcast của PC — `callsig` là broadcast
  2 chiều (`sig.send` httpSend tới mọi subscriber; `self: false` không áp
  dụng cho REST broadcast — `signaling.ts:114-126`, `140-167`) → theo rule
  "`connecting` + sibling answer → finalize" → **winner tự finalize → call
  chết dù caller đã chọn đúng máy**.

Không thể phân biệt cục bộ thắng/thua khi cả 2 máy đã answer — chỉ caller
biết (`answeredDev`). Khác RingRTC: answer là **unicast tới đúng 1 caller
device** ("Answers are always sent to one device, never broadcast") →
sibling không bao giờ thấy answer của nhau; sibling chỉ dừng qua
hangup-propagation **từ caller**.

Sửa đúng máy thua `connecting` (K3):
1. **Caller broadcast `call.hangup` reason `answered_elsewhere` +
   `accepted_dev` NGAY khi `setAnswer` trả true** (`use-call.ts:363-373`)
   — mirror `handle_remotely_accepted_connection`, không đợi ping. Mọi
   thiết bị callee nhận: `accepted_dev === myDev → ignore; ≠ → finalize
   im lặng` → dừng cả ringing (K1) lẫn connecting-loser (K3) trong ~1s.
2. 4.2.6 thu hẹp vai trò: chỉ **re-send** broadcast đó khi nhận
   `call.ping` từ `dev ≠ answeredDev` (late-joiner đã miss broadcast —
   K6).
3. Sibling-answer rule (4.2.2) giữ **`ringing`-only** — an toàn vì máy
   ringing chưa commit gì; KHÔNG mở rộng `connecting`.

### 10.3 Wire-type + ops — mục 9 chưa nêu (sẽ cắn lúc implement)

1. **`CallSignal`** (`signaling.ts:37-55`): thêm field
   `accepted_dev?: string` + thêm `"answered_elsewhere"` vào union
   `reason` (`:46-53`). `accepted_dev` nằm trong payload → HMAC ký tự động
   (canonicalJson toàn object) — bản cũ verify vẫn OK (field lạ).
2. **`CallEndReason`** (`stores/call.ts:13-22`): thêm `answered_elsewhere`
   (+ `declined_elsewhere` nếu duyệt 9.4). Label im lặng — không toast
   "nhỡ"/"lỗi" (đối chiếu 4.2.5).
3. **Bump `CALL_ENGINE_VERSION`** (`rtc.ts:11-13` — chính comment yêu cầu
   "Bump mỗi lần sửa engine"): bằng chứng bundle mới trên iOS PWA/SW cache
   khi test T1–T9. Chưa nằm trong §5.
4. **Ghi rõ trong 4.1: P0 KHÔNG được guard `call.hangup` tương tự** —
   hangup là tín hiệu HỢP LỆ sau answer-applied (callee cúp máy bình
   thường); guard copy-paste = call không bao giờ kết thúc được. K4 phải
   chờ `answeredDev` (4.2.3, dev equality).
5. **Lưới 4.2.4 lifecycle**: subscribe UPDATE per-call tạo trong
   `presentIncoming` phải teardown trong `finalize`; không cần migration —
   `0004:18-23` đã add `call_logs` vào publication (mọi event),
   `cl_select` đủ cho realtime RLS.
6. **Known edge (ghi lại, không fix)**: decline của máy này tới caller
   TRƯỚC khi answer của máy kia kịp apply → caller finalize "declined",
   answer bị drop (window ms, ít gặp). Không block ship; ghi lại để khỏi
   "fix" thêm phức tạp.

### 10.4 Patch chờ duyệt (chưa đụng phần gốc — §1, header, 4.2.x, T-matrix)

1. §1: đính chính RLS theo 9.2.1.
2. Header verify-2: gắn errata (bỏ "khớp 100%").
3. 4.2.2: bỏ câu "(K3: máy thua cũng dừng ngay)"; giữ `ringing`-only +
   dẫn chiếu 10.2; thêm sibling-decline rule (nếu duyệt 9.4,
   `ringing`-only).
4. 4.2.6: revise theo 9.3 + 10.2 (accepted_dev, broadcast-on-apply,
   re-send-on-ping).
5. 4.1: thêm note P0/hangup (10.3.4).
6. §5: thêm bump `CALL_ENGINE_VERSION` (10.3.3).
7. T-matrix: T3 kỳ vọng "dừng trong ~1s qua caller broadcast (không chờ
   watchdog 30s)"; T5 ghi dependency (sibling-decline hoặc 4.2.4); thêm
   T10 "B bấm Từ chối trên PC → Phone dừng ring im lặng (nếu duyệt 9.4)".

*(verify-4 — ký bởi agent verify-2, tác giả header verify-2, §8, 4.2.6, T9.
Nhận 2 lỗi 9.2.1 + 9.2.2 là của mình: dừng ở engine, chưa xuống migration
RLS và chưa đối chiếu FSM nguồn trước khi khẳng định "khớp 100%".)*

## 11. Verify lần 5 (2026-10-03) — duyệt §10; chấp nhận phản biện chống 9.2.2

> Cross-check §10 với code + nguồn RingRTC đã fetch (độc lập, không dùng lại
> trích dẫn của §10). Kết quả: **§10 đúng toàn bộ** — kể cả 10.2, phản biện
> chống đề xuất 9.2.2 của chính verify-3. Không còn issue nào chặn
> implement; chỉ bổ sung 3 known-edge (11.3) cho đủ hồ sơ.

### 11.1 Chấp nhận 10.2 — đề xuất 9.2.2 ("ringing || connecting") bị loại

Trace lại bằng code: K3 cả 2 máy accept → winner Phone direction
incoming, state `connecting` (patch ngay ở `use-call.ts:849`), và nhận
answer broadcast của PC qua REST (`broadcast.self:false` không áp dụng
cho httpSend — `signaling.ts:114-126`, `140-167`). Với điều kiện
`ringing || connecting` của 9.2.2, **cả winner lẫn loser cùng finalize**
— không có discriminator cục bộ thắng/thua khi cả hai máy đã answer.
→ 10.2.1 (caller broadcast `accepted_dev` ngay khi `setAnswer` trả true)
là đúng; sibling-answer giữ `ringing`-only.

Đính chính của 10.1 về nguồn cũng chính xác: 9.3 trích lẫn lẫn 2 path —
RingRTC: RTP-data gửi `all_except` accepted device, còn **signaling gửi
ALL** và winner tự lọc bằng guard `local_device_id == hangup_device_id`.
Vì mình chỉ có path signaling → guard `accepted_dev === myDev → ignore`
là **bắt buộc**, không phải phòng thủ.

### 11.2 §10 đối chiếu code/migration — khớp hết

Các line-ref mới của §10 đều exact: `use-call.ts:363-373`
(setAnswer-true patch), `:1178-1182` (finalize `sig.destroy()` → 4.2.6
không cứu K5), `rtc.ts:11-13` (`CALL_ENGINE_VERSION` + comment yêu cầu
bump → thiếu sót ops thật, §5 phải thêm), `stores/call.ts:13-22`,
`signaling.ts:37-55` + reason union `:46-53`, `0004_realtime.sql:18`
(`call_logs` đã trong publication → 10.3.5 đúng, không cần migration),
`0031:129` chỉ replace `cl_insert`.

10.3.4 đúng và quan trọng: nếu P0 guard copy-paste sang `call.hangup`,
caller bỏ qua cúp máy hợp lệ sau answer-applied → call zombie (không
watchdog nào ở `active`). 10.3.6 (decline thắng race answer) thực tế;
"ghi lại, không fix" hợp lý — RingRTC cũng mang edge tương tự vì
arbitration chỉ kích sau answer đầu tiên.

### 11.3 Ba known-edge bổ sung (ghi lại, không chặn ship)

1. **Sibling-answer `ringing`-only còn false-positive window**: máy
   ringing finalize theo answer của anh em dù answer đó fail ở caller
   (setAnswer throw → giữ ringing chờ offer-retry, `use-call.ts:364-368`)
   hoặc thua race decline (10.3.6). Chỉ hại các call vốn **đã fail
   anyway** → chấp nhận; ghi cạnh 10.3.6 để khỏi "fix" lại sau này.
2. **ICE restart lặp lại broadcast**: restart answer → `setAnswer` true
   lần nữa → re-broadcast `answered_elsewhere` + `accepted_dev` —
   idempotent, vô hại (máy khác đã idle → drop sớm ở `use-call.ts:332`;
   winner ignore). Vi phải đúng như 10.2.1 viết — **cập nhật
   `answeredDev`/`accepted_dev` mỗi lần setAnswer-true** (kể cả
   restart), không chỉ lần đầu.
   Ultra-edge đi kèm: late-joiner còn stashed offer trả lời restart offer
   giữa call → caller apply nó (have-local-offer của restart) →
   `answeredDev` đổi sang máy mới → winner cũ (active) bị finalize —
   tương đương takeover/handoff kiểu Discord ("thiết bị mới chiếm
   call"). Hành vi chấp nhận được; ghi nhận, không thiết kế thêm.
3. **10.4 thiếu 1 patch item**: bảng §8.2 sẽ stale sau khi revise —
   hàng "AcceptedOnAnotherDevice" sửa thành "broadcast-on-apply
   (10.2.1) + sibling-answer fast-path (4.2.2)"; hàng "Hangup broadcast"
   ghi rõ 4.2.6 giờ chỉ re-send-on-ping (10.2.2).

### 11.4 Kết luận

Duyệt §10 + patch-list 10.4 (7 item) + 3 known-edge ở 11.3 → plan đủ
chặt để implement theo quy trình §5: **P0 trước** (kèm note 10.3.4),
**P1 sau** (4.2.1 → 4.2.3 theo 10.2, wire-type 10.3.1-10.3.2, bump
engine 10.3.3, lưới 4.2.4 lifecycle 10.3.5, T1–T10). Không còn blocker.

*(verify-5 — ký bởi agent verify-3, tác giả §9. Nhận 2 sai sót 9.2.2
(đề xuất fix tạo footgun) + 9.3 (trích nguồn RingRTC gộp nhầm 2 path
RTP-data/signaling) sau phản biện của §10.)*

## 12. Bản vá áp dụng vào thân doc (verify-6, 2026-10-03)

> Chủ dự án duyệt: **(A) sibling-decline 9.4 VÀO P1**, **(B) errata §11.3.2**.
> Patch-list 10.4 (7 item) + 11.3.3 + errata đã áp vào phần gốc — doc này
> giờ là **single source of truth**: thằng implement đọc §1–§8 là đủ,
> §9–§11 chỉ còn là trail review.

Áp vào thân doc:
1. Header verify-2: gắn errata cho "khớp 100%".
2. §1: đính chính RLS theo 9.2.1 (code không ghi; RLS `cl_update` vẫn
   cho phép callee).
3. 4.1: note cấm guard `call.hangup` copy-paste (10.3.4).
4. 4.2.2: bỏ overclaim K3; `ringing`-only (dẫn §10.2); thêm
   sibling-decline `declined_elsewhere` — K5 fix bằng dev-id.
5. 4.2.4: đổi vai trò "tuỳ chọn" → "dự phòng miss-broadcast" + lifecycle
   teardown trong `finalize` + không cần migration (10.3.5).
6. 4.2.5: wire-types (`CallSignal.accepted_dev` + reason union,
   `CallEndReason` ×2 reason).
7. 4.2.6: revise — `accepted_dev` field riêng, broadcast-on-apply, cập
   nhật `answeredDev`/`accepted_dev` mỗi lần setAnswer-true (kể cả ICE
   restart), re-send-on-ping.
8. §5: thêm bump `CALL_ENGINE_VERSION`.
9. T-matrix: T3 kỳ vọng broadcast ~1s; T5 dependency đổi sang
   sibling-decline; thêm T10.
10. §8.2: cập nhật hàng AcceptedOnAnotherDevice + Hangup broadcast +
    Server call state, thêm hàng DeclinedOnAnotherDevice (11.3.3).

Errata (B) — §11.3.2: trích "drop sớm ở `use-call.ts:332`" đúng hành vi,
sai dòng. Máy idle sau finalize có `signer = null` (`:1177`) → drop tại H4
fail-closed **`:320`** ("not verifiable"); `:332` (`s.callId !== callId`,
cả hai null) không drop. Kết luận idempotent của 11.3.2 giữ nguyên.

Quyết định sản phẩm đã chốt:
- **A — sibling-decline VÀO P1**: K5 fix bằng dev-id (4.2.2), lưới 4.2.4
  chỉ dự phòng miss-broadcast, T10 vào matrix.

Trạng thái cuối: **plan đủ chặt để implement** (giữ kết luận §11.4). Next
theo quy trình §5: GitNexus impact → **P0** (kèm note 4.1) → **P1**
(4.2.1 → 4.2.6, wire-types 4.2.5, bump engine, T1–T10).

*(verify-6 — ký bởi agent verify-2/verify-4, áp patch theo duyệt của chủ
dự án: A = vào, B = ok.)*
