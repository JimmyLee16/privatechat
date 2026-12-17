import type {
  RealtimeChannel,
  RealtimeChannelOptions,
  RealtimeSystemPayload,
} from "@supabase/supabase-js";
import { createClient } from "../supabase/client";

// ─────────────────────────────────────────────────────────────────────────────
// Realtime connection manager (docs/scaling.md §1 — connection discipline)
//
//  • MỘT supabase client / MỘT websocket duy nhất cho toàn app — không bao giờ
//    gọi createClient() thêm lần nữa ở chỗ khác.
//  • Subscribe theo nhu cầu: postgres_changes chỉ trên conv ĐANG MỞ
//    (setActiveConv), `user:{me}` cho notify ở màn list, scoped presence
//    (`presence:dm:{pair}` / `presence:conv:{id}` / `presence:fam:{id}` —
//    M12, không còn `presence:global`) ở presence.ts.
//  • Tab hidden / offline → gỡ toàn bộ channel + disconnect socket (mỗi tab
//    treo = 1 connection lãng phí). Visible / online → resubscribe + phát
//    sự kiện "resumed" để store fetch tin bỏ lỡ.
// ─────────────────────────────────────────────────────────────────────────────

type BrowserClient = ReturnType<typeof createClient>;

let _client: BrowserClient | null = null;

/** Shared browser Supabase client — singleton, lazy. */
export function getSupabase(): BrowserClient {
  if (!_client) _client = createClient();
  return _client;
}

// ── Channel naming (db-schema §0004) ──────────────────────────────────────────

export const convTopic = (convId: string) => `conv:${convId}`;
export const userTopic = (userId: string) => `user:${userId}`;
export const familyTopic = (familyId: string) => `family:${familyId}`;
// (Đã bỏ PRESENCE_TOPIC "presence:global" — M12 scoped presence: topic
// builders dmPresenceTopic/convPresenceTopic/famPresenceTopic ở presence.ts.)
/**
 * Call signaling — topic RIÊNG theo call_id (call.* broadcast). Tách khỏi
 * conv:{id} vì realtime-js dedupe channel theo topic: nếu share topic với chat,
 * setActiveConv/dropTopic khi navigate sang /call sẽ giết luôn signaling channel.
 * Unique-per-call cũng tránh dedupe trả về channel 'leaving' của call trước.
 * Authorization: realtime_callsig_* policies (migration 0021) — chỉ caller/callee.
 */
export const callsigTopic = (callId: string) => `callsig:${callId}`;

/** Broadcast event names trên conv:{id}. `call.*` = signaling passthrough (A5). */
export const EVT_TYPING = "typing";
export const EVT_RECEIPT = "receipt";
export const EVT_NEW_MESSAGE = "new_message"; // trên user:{id} — notify cho /chats

/**
 * Realtime Authorization (private channels + RLS trên realtime.messages) —
 * migration 0004 bật policies. Nếu project chưa enable authorization, flips
 * const này → false để dùng public channels tạm thời.
 */
export const PRIVATE_CHANNELS = true;

// ── Payload types ─────────────────────────────────────────────────────────────

export interface TypingEvent {
  user_id: string;
  typing: boolean;
}

export interface ReceiptEvent {
  user_id: string;
  last_read_at: string;
}

/** Normalized postgres_changes payload đưa vào store. */
export interface PostgresChange {
  eventType: "INSERT" | "UPDATE" | "DELETE";
  new: Record<string, unknown>;
  old: Record<string, unknown>;
}

/** Fingerprint một PGC event trước khi bất kỳ consumer nào chạy side effect.
 * Message dùng đúng tuple id/eventType/edited_at/deleted_at (+ expiry để không
 * nuốt retention UPDATE); bảng phụ dùng toàn bộ row vì UPDATE có thể đổi cột
 * khác (reaction/member/receipt) mà không có edited_at. */
export function postgresChangeFingerprint(
  table: string,
  change: PostgresChange,
): string {
  const row = change.eventType === "DELETE" ? change.old : change.new;
  if (table === "messages") {
    return JSON.stringify([
      row.id,
      change.eventType,
      change.new.edited_at ?? null,
      change.new.deleted_at ?? null,
      change.new.expires_at ?? null,
    ]);
  }
  return JSON.stringify([
    change.eventType,
    Object.keys(row)
      .sort()
      .map((key) => [key, row[key]]),
  ]);
}

/** Bounded/TTL dedupe + chọn private conv:{id} làm nguồn chính, public
 * pgc:{id} chỉ gánh khi nguồn chính chưa streaming. */
export class PostgresChangeDeduper {
  private readonly seen = new Map<string, number>();

  constructor(
    private readonly ttlMs = 30_000,
    private readonly maxEntries = 2_048,
  ) {}

  accept(
    convId: string,
    sourceTopic: string,
    table: string,
    change: PostgresChange,
    primaryStreaming: boolean,
    fallbackStreaming: boolean,
    now = Date.now(),
  ): boolean {
    const primary = convTopic(convId);
    const fallback = `pgc:${convId}`;
    if (sourceTopic === primary && !primaryStreaming && fallbackStreaming) {
      return false;
    }
    if (sourceTopic === fallback && primaryStreaming) return false;

    for (const [key, at] of this.seen) {
      if (now - at <= this.ttlMs) break;
      this.seen.delete(key);
    }
    const key = `${convId}:${table}:${postgresChangeFingerprint(table, change)}`;
    if (this.seen.has(key)) return false;
    this.seen.set(key, now);
    if (this.seen.size > this.maxEntries) {
      const oldest = this.seen.keys().next().value;
      if (oldest) this.seen.delete(oldest);
    }
    return true;
  }

  clear(convId?: string): void {
    if (!convId) {
      this.seen.clear();
      return;
    }
    const prefix = `${convId}:`;
    for (const key of this.seen.keys()) {
      if (key.startsWith(prefix)) this.seen.delete(key);
    }
  }

  get size(): number {
    return this.seen.size;
  }
}

export interface ConvChannelHandlers {
  /** postgres_changes trên messages của conv đang mở */
  onMessage?: (change: PostgresChange) => void;
  /** postgres_changes trên message_reactions — filter conv_id (cột
   *  denormalized 0016) nên chỉ nhận reaction của conv đang mở. */
  onReaction?: (change: PostgresChange) => void;
  /** pinned_messages thay đổi → store refetch pins của conv. */
  onPin?: () => void;
  /** conversation_members thay đổi (add/kick/leave/nickname) → syncMembers. */
  onMember?: (change: PostgresChange) => void;
  onTyping?: (p: TypingEvent) => void;
  onReceipt?: (p: ReceiptEvent) => void;
  /** Broadcast event bắt đầu bằng "call." — A5 signaling passthrough */
  onCallSignal?: (event: string, payload: unknown) => void;
  /** mọi broadcast event khác */
  onBroadcast?: (event: string, payload: unknown) => void;
  /** channel (re)subscribed xong — dùng để resync tin bỏ lỡ */
  onSubscribed?: () => void;
}

// ── Desired/live registry ─────────────────────────────────────────────────────

interface Desired {
  topic: string;
  options: RealtimeChannelOptions;
  setup: (ch: RealtimeChannel) => void;
  onStatus?: (status: string, err: Error | undefined, ch: RealtimeChannel) => void;
  /**
   * true = KHÔNG gỡ khi suspend (tab hidden/offline). Dành cho inbox channels
   * phải nhận khi app nền: user:{me} (call.incoming ping) — nếu không có
   * channel persistent nào, socket mới bị disconnect.
   */
  persistent?: boolean;
}

/** Channels cần subscribe khi connected — survive qua suspend/resume. */
const desired = new Map<string, Desired>();
/** Channel objects đang sống trên socket. */
const live = new Map<string, RealtimeChannel>();
/**
 * Topics đã được server confirm postgres_changes streaming — server push
 * `system` message {extension:'postgres_changes', status:'ok'|'error'} SAU
 * khi subscription batch register xong. SUBSCRIBED ≠ stream đang chạy:
 * subscription_insert_failed rollback batch nhưng channel vẫn join OK.
 */
const pgcStreaming = new Set<string>();
const pgcDeduper = new PostgresChangeDeduper();

let suspended =
  typeof document !== "undefined" &&
  (document.visibilityState === "hidden" ||
    (typeof navigator !== "undefined" && !navigator.onLine));
let lifecycleBound = false;

const resumeListeners = new Set<() => void>();

/** Store/hook đăng ký — fired mỗi lần connection resume (visible/online). */
export function onResumed(cb: () => void): () => void {
  resumeListeners.add(cb);
  return () => {
    resumeListeners.delete(cb);
  };
}

function attach(d: Desired): void {
  const client = getSupabase();
  const realtimeTopic = `realtime:${d.topic}`;
  // realtime-js dedupe channel theo topic: channel cũ đang leaving/errored
  // (hoặc đã join 1 lần — phoenix channel là single-use) vẫn nằm trong
  // client.channels cho tới khi close hoàn tất → channel() trả về zombie →
  // subscribe() no-op (state ≠ closed) hoặc throw "tried to join multiple
  // times" (state closed + joinedOnce) → subscription chết ngầm, mọi remount/
  // resume đều kẹt. Quét + kill zombie trước khi tạo channel mới.
  const stale = client.getChannels().find((c) => c.topic === realtimeTopic);
  if (stale) {
    try {
      stale.teardown();
    } catch {
      /* noop */
    }
    try {
      (
        client as unknown as {
          _remove(ch: RealtimeChannel): void;
        }
      )._remove(stale);
    } catch {
      /* noop */
    }
  }
  const ch = client.channel(d.topic, d.options);
  pgcStreaming.delete(d.topic); // channel mới → chờ system ok của batch mới
  d.setup(ch);
  try {
    ch.subscribe((status, err) => {
      if (err) console.warn(`[realtime] ${d.topic}:`, status, err);
      d.onStatus?.(status, err, ch);
    });
  } catch (err) {
    // subscribe throw (vd channel lifecycle race) — không được crash caller
    console.warn(`[realtime] subscribe failed ${d.topic}:`, err);
  }
  live.set(d.topic, ch);
}

function detachAll(force = false): void {
  const client = getSupabase();
  for (const [topic, ch] of live) {
    // persistent channels sống qua suspend — incoming call chỉ có ý nghĩa khi
    // app đang nền, kill socket = callee không bao giờ ring.
    if (!force && desired.get(topic)?.persistent) continue;
    live.delete(topic);
    pgcStreaming.delete(topic);
    try {
      void client.removeChannel(ch);
    } catch {
      // channel teardown lỗi — tiếp tục gỡ phần còn lại
    }
  }
}

function suspend(): void {
  if (suspended) return;
  suspended = true;
  detachAll();
  // Chỉ đóng socket khi KHÔNG còn channel persistent nào đang sống — nếu còn,
  // socket mở để inbox (call.incoming/notify) vẫn deliver khi tab hidden.
  // Conn cap vẫn được tiết kiệm phần lớn: conv:{id} postgres_changes + presence
  // (traffic nặng) đều đã gỡ — persistent channels gần như không có traffic.
  if (live.size === 0) {
    try {
      getSupabase().realtime.disconnect();
    } catch {
      // đã đóng
    }
  }
}

function resume(): void {
  if (!suspended) return;
  suspended = false;
  // Re-attach channel mới HOẶC channel chết trong lúc suspended (persistent
  // channel ở lại live nhưng socket/browser giết phía dưới → closed/errored —
  // trước đây skip → inbox call chết vĩnh viễn sau 1 lần suspend xấu).
  for (const d of desired.values()) {
    const ch = live.get(d.topic);
    const dead =
      !ch ||
      ch.state === "closed" ||
      ch.state === "errored" ||
      ch.state === "leaving";
    if (dead) attach(d);
  }
  for (const cb of resumeListeners) {
    try {
      cb();
    } catch {
      // listener lỗi không chặn resume
    }
  }
}

function onVisibilityChange(): void {
  if (document.visibilityState === "hidden") suspend();
  else resume();
}
function onPageShow(event: PageTransitionEvent): void {
  if (event.persisted && document.visibilityState === "visible") resume();
}
function environmentSuspended(): boolean {
  return (
    typeof document !== "undefined" &&
    (document.visibilityState === "hidden" ||
      (typeof navigator !== "undefined" && !navigator.onLine))
  );
}
function bindLifecycle(): void {
  if (lifecycleBound || typeof window === "undefined") return;
  lifecycleBound = true;
  suspended = environmentSuspended();
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("offline", suspend);
  window.addEventListener("online", resume);
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", onPageShow);
}
function unbindLifecycle(): void {
  if (!lifecycleBound || typeof window === "undefined") return;
  lifecycleBound = false;
  document.removeEventListener("visibilitychange", onVisibilityChange);
  window.removeEventListener("offline", suspend);
  window.removeEventListener("online", resume);
  window.removeEventListener("pagehide", suspend);
  window.removeEventListener("pageshow", onPageShow);
}

/**
 * Đăng ký (hoặc thay thế) 1 desired channel + attach ngay nếu đang online.
 * Generic — presence.ts & factories phía dưới đều qua đây.
 * `persistent: true` = channel sống qua suspend-on-hidden (call inbox).
 * Trả hàm unregister — gỡ khỏi cả desired lẫn live.
 */
export function registerChannel(d: Desired): () => void {
  upsertDesired(d);
  return () => dropTopic(d.topic);
}

function upsertDesired(d: Desired): void {
  bindLifecycle();
  const existing = live.get(d.topic);
  if (existing) {
    live.delete(d.topic);
    pgcStreaming.delete(d.topic);
    void getSupabase().removeChannel(existing);
  }
  desired.set(d.topic, d);
  if (!suspended) attach(d);
}

/** Gỡ hẳn 1 topic (khỏi cả desired lẫn live). */
export function dropTopic(topic: string): void {
  desired.delete(topic);
  if (topic.startsWith("conv:")) pgcDeduper.clear(topic.slice(5));
  if (topic.startsWith("pgc:")) pgcDeduper.clear(topic.slice(4));
  const ch = live.get(topic);
  if (ch) {
    live.delete(topic);
    pgcStreaming.delete(topic);
    void getSupabase().removeChannel(ch);
  }
}

/** Gỡ toàn bộ — dùng khi sign-out (kể cả persistent). Idempotent: channel,
 * DOM listener, resume/notify listener và dedupe đều được reset cùng một chỗ. */
export function dropAllChannels(): void {
  desired.clear();
  detachAll(true);
  pgcStreaming.clear();
  pgcDeduper.clear();
  resumeListeners.clear();
  userNotifyHandlers.clear();
  activeConv = null;
  unbindLifecycle();
  try {
    getSupabase().realtime.disconnect();
  } catch {
    // đã đóng
  }
  suspended = true;
}

// ── Channel factories ─────────────────────────────────────────────────────────

/**
 * Subscribe conv:{convId} — postgres_changes messages + broadcast
 * (typing / receipt / call.* passthrough). Gọi qua setActiveConv() —
 * chỉ MỘT conv được subscribe tại 1 thời điểm.
 */
export function subscribeConv(
  convId: string,
  handlers: ConvChannelHandlers,
): void {
  // postgres_changes gắn SONG SONG trên 2 channel:
  //  • public pgc:{id} — miễn nhiễm realtime.messages authz; source-table RLS
  //    vẫn lọc row theo JWT subscriber (chỉ member đọc được).
  //  • private conv:{id} — nếu project ở mode private-only (public access OFF)
  //    thì pgc join fail → private channel gánh stream (join authz probe
  //    broadcast/presence qua realtime_conv_select — 0004).
  // Nguồn chính private conv:{id}; public pgc:{id} là fallback. Event trùng
  // bị chặn tại đây — TRƯỚC cache/decrypt/preview/read ở store.
  const bindPgc = (ch: RealtimeChannel, topic: string) => {
    // Server confirm subscription batch qua `system` push — track để
    // fallback poll biết stream thật sự đang chạy (join OK ≠ streaming).
    ch.on("system", {}, (msg: RealtimeSystemPayload) => {
      if (msg.extension !== "postgres_changes") return;
      if (msg.status === "ok") {
        pgcStreaming.add(topic);
      } else {
        pgcStreaming.delete(topic);
        console.warn(
          `[realtime] postgres_changes ${msg.status ?? "?"} ${topic}:`,
          msg.message,
        );
      }
    });
    const dispatch = (
      table: string,
      p: {
        eventType: "INSERT" | "UPDATE" | "DELETE";
        new?: Record<string, unknown>;
        old?: Record<string, unknown>;
      },
      deliver: (change: PostgresChange) => void,
    ) => {
      const change: PostgresChange = {
        eventType: p.eventType,
        new: p.new ?? {},
        old: p.old ?? {},
      };
      if (
        pgcDeduper.accept(
          convId,
          topic,
          table,
          change,
          pgcStreaming.has(convTopic(convId)),
          pgcStreaming.has(`pgc:${convId}`),
        )
      ) {
        deliver(change);
      }
    };
    ch.on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "messages",
        filter: `conversation_id=eq.${convId}`,
      },
      (p) =>
        dispatch("messages", p, (change) => handlers.onMessage?.(change)),
    );
    ch.on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "message_reactions",
        // conv_id denormalized (0016) — filter được → chỉ nhận reaction
        // của conv đang mở thay vì mọi conv mình tham gia.
        filter: `conv_id=eq.${convId}`,
      },
      (p) =>
        dispatch("message_reactions", p, (change) =>
          handlers.onReaction?.(change),
        ),
    );
    ch.on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "pinned_messages",
        filter: `conversation_id=eq.${convId}`,
      },
      (p) => dispatch("pinned_messages", p, () => handlers.onPin?.()),
    );
    ch.on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "conversation_members",
        filter: `conversation_id=eq.${convId}`,
      },
      (p) =>
        dispatch("conversation_members", p, (change) =>
          handlers.onMember?.(change),
        ),
    );
  };
  const onSubscribed = (status: string) => {
    if (status === "SUBSCRIBED") handlers.onSubscribed?.();
  };
  upsertDesired({
    topic: `pgc:${convId}`,
    options: { config: { private: false } },
    setup: (ch) => bindPgc(ch, `pgc:${convId}`),
    onStatus: onSubscribed,
  });
  upsertDesired({
    topic: convTopic(convId),
    options: {
      config: {
        private: PRIVATE_CHANNELS,
        broadcast: { self: false }, // echo của mình qua postgres_changes đủ
      },
    },
    setup(ch) {
      bindPgc(ch, convTopic(convId));
      // wildcard binding — route theo event name (realtime-js hỗ trợ '*').
      ch.on("broadcast", { event: "*" }, (p) => {
        const event: string = p.event ?? "";
        const payload: unknown = p.payload;
        if (event === EVT_TYPING) handlers.onTyping?.(payload as TypingEvent);
        else if (event === EVT_RECEIPT)
          handlers.onReceipt?.(payload as ReceiptEvent);
        else if (event.startsWith("call."))
          handlers.onCallSignal?.(event, payload);
        else handlers.onBroadcast?.(event, payload);
      });
    },
    onStatus: onSubscribed,
  });
}

/** Channel đang ở trạng thái joined — poll fallback check qua đây. */
export function isChannelJoined(topic: string): boolean {
  return live.get(topic)?.state === "joined";
}

/**
 * Server đã confirm postgres_changes streaming cho topic (system ok).
 * Check này chặt hơn isChannelJoined: channel join được nhưng subscription
 * batch fail (vd table thiếu publication) thì vẫn trả false → poll fallback
 * chạy tiếp thay vì im lặng chết.
 */
export function isPgcStreaming(topic: string): boolean {
  return pgcStreaming.has(topic);
}

let activeConv: { convId: string } | null = null;

/**
 * Set conv đang active — unsubscribe conv cũ, subscribe conv mới.
 * null = rời màn chat (chỉ còn user/presence channels).
 */
export function setActiveConv(
  convId: string | null,
  handlers: ConvChannelHandlers = {},
): void {
  if (activeConv && activeConv.convId !== convId) {
    dropTopic(convTopic(activeConv.convId));
    dropTopic(`pgc:${activeConv.convId}`);
  }
  activeConv = convId ? { convId } : null;
  if (convId) subscribeConv(convId, handlers);
}

/**
 * user:{userId} — nhận broadcast "có gì mới" cho /chats list mà không cần
 * postgres_changes cho mọi conv (scaling §1).
 */
// Nhiều consumer share 1 channel user:{me} (chatStore notify + call inbox) —
// realtime-js dedupe channel theo topic, setup chỉ chạy 1 lần → dispatch qua
// handler set, không tạo channel thứ 2.
const userNotifyHandlers = new Set<(event: string, payload: unknown) => void>();

export function subscribeUser(
  userId: string,
  handlers: { onNotify?: (event: string, payload: unknown) => void } = {},
): () => void {
  if (handlers.onNotify) userNotifyHandlers.add(handlers.onNotify);
  upsertDesired({
    topic: userTopic(userId),
    options: { config: { private: PRIVATE_CHANNELS } },
    // persistent: socket phải sống khi hidden để call.incoming/new_message
    // còn deliver (call chỉ ring khi user KHÔNG nhìn app).
    persistent: true,
    setup(ch) {
      ch.on("broadcast", { event: "*" }, (p) => {
        for (const h of userNotifyHandlers) h(p.event ?? "", p.payload);
      });
    },
  });
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    if (handlers.onNotify) userNotifyHandlers.delete(handlers.onNotify);
    if (userNotifyHandlers.size === 0) dropTopic(userTopic(userId));
  };
}

/** Thêm listener vào channel user:{me} chung (call inbox dùng cho call.incoming). */
export function onUserNotify(
  cb: (event: string, payload: unknown) => void,
): () => void {
  userNotifyHandlers.add(cb);
  return () => {
    userNotifyHandlers.delete(cb);
  };
}

export function unsubscribeUser(userId: string): void {
  userNotifyHandlers.clear();
  dropTopic(userTopic(userId));
}

/** family:{familyId} — contact_request notify v.v. */
export function subscribeFamily(
  familyId: string,
  handlers: { onNotify?: (event: string, payload: unknown) => void } = {},
): void {
  upsertDesired({
    topic: familyTopic(familyId),
    options: { config: { private: PRIVATE_CHANNELS } },
    setup(ch) {
      ch.on("broadcast", { event: "*" }, (p) =>
        handlers.onNotify?.(p.event ?? "", p.payload),
      );
    },
  });
}

export function unsubscribeFamily(familyId: string): void {
  dropTopic(familyTopic(familyId));
}

/**
 * req:{scope} — postgres_changes trên contact_requests. RLS scope sẵn: con
 * chỉ nhận request của mình (unlock conv khi ba mẹ duyệt), parent nhận request
 * của các con (refresh /family). Bảng đã trong publication (0005).
 * Trả unregister — gỡ hẳn channel.
 */
export function subscribeContactRequests(
  scope: string,
  onChange: (change: PostgresChange) => void,
): () => void {
  return registerChannel({
    topic: `req:${scope}`,
    options: { config: { private: PRIVATE_CHANNELS } },
    setup(ch) {
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "contact_requests" },
        (p) =>
          onChange({
            eventType: p.eventType,
            new: (p.new ?? {}) as Record<string, unknown>,
            old: (p.old ?? {}) as Record<string, unknown>,
          }),
      );
    },
  });
}

// ── Broadcast send helpers ────────────────────────────────────────────────────

/**
 * Broadcast lên conv channel đang subscribe. Trả false nếu channel chưa join
 * (suspended/offline) — caller tự quyết fallback (typing: bỏ qua).
 */
export async function broadcastToConv(
  convId: string,
  event: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const ch = live.get(convTopic(convId));
  if (!ch || ch.state !== "joined") return false;
  const res = await ch.send({ type: "broadcast", event, payload });
  return res === "ok";
}

/**
 * Notify tới user:{id} qua REST broadcast (httpSend) — không cần subscribe
 * channel đích. Yêu cầu Realtime server ≥2.97; fail → silent, conv list
 * vẫn refetch khi focus/visible.
 */
export async function broadcastToUser(
  userId: string,
  event: string,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    const client = getSupabase();
    const ch = client.channel(userTopic(userId), {
      config: { private: PRIVATE_CHANNELS },
    });
    try {
      await ch.httpSend(event, payload);
    } finally {
      await client.removeChannel(ch);
    }
  } catch {
    // best-effort — xem docstring
  }
}

// ── Call-signal routing (A5) ──────────────────────────────────────────────────

type CallSignalHandler = (convId: string, event: string, payload: unknown) => void;
let callSignalHandler: CallSignalHandler | null = null;

/** A5 đăng ký 1 global handler cho broadcast events "call.*". */
export function setCallSignalHandler(fn: CallSignalHandler | null): void {
  callSignalHandler = fn;
}

/** Store forward call.* payloads vào đây — giữ channels.ts không phụ thuộc store. */
export function routeCallSignal(
  convId: string,
  event: string,
  payload: unknown,
): void {
  try {
    callSignalHandler?.(convId, event, payload);
  } catch (e) {
    console.warn("[realtime] call signal handler error:", e);
  }
}
