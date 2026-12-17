import { create } from "zustand";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { dropTopic, getSupabase, registerChannel } from "./channels";

// ─────────────────────────────────────────────────────────────────────────────
// Scoped presence (M12) — KHÔNG còn presence:global (mọi user nhận presence
// event của nhau kể cả stranger = privacy leak). Channel theo quan hệ:
//   presence:dm:{uidLo}:{uidHi}  DM pair — uid sort = dm_key của
//                                get_or_create_dm (least||':'||greatest)
//   presence:conv:{convId}       group conv — chỉ member (join khi conv đang mở)
//   presence:fam:{familyId}      family — parent xem con online (2 chiều)
//
// Scope được join qua 2 đường (ref-counted chung registry):
//   • Auto scopes (joinPresence): mọi DM conv trong chat store + family của
//     mình — peer thấy "online" ≈ app đang mở màn có presence consumer,
//     giữ semantics của global cũ nhưng chỉ trong quan hệ.
//   • Explicit scopes (watchPresenceScope): conv đang mở (ChatHeader/info)
//     — group chỉ join khi đang xem conv đó.
//
// Store API giữ nguyên: online = union uids của MỌI scope channel; mỗi
// channel sync → cập nhật uid-set của channel đó rồi rebuild union (leave
// channel → prune uid chỉ có ở channel đó). Connection manager giữ nguyên:
// hidden/offline → auto-leave, resume → re-join + re-track (track payload
// nằm trong joinPush/onStatus của từng channel).
// Realtime authorization: realtime_presence_{dm,conv,fam}_* (0042).
// ─────────────────────────────────────────────────────────────────────────────

/** Khớp mock PresenceState của A1 — MVP chỉ phân biệt online/absent. */
export type PresenceState = "online" | "away" | "offline";

interface PresenceStoreState {
  /** userId → "online" — union qua mọi scope channel; absent = offline/away */
  online: Record<string, PresenceState>;
  joined: boolean;
}

export const usePresenceStore = create<PresenceStoreState>(() => ({
  online: {},
  joined: false,
}));

// ── Topic builders ──────────────────────────────────────────────────────────

/**
 * presence:dm:{lo}:{hi} — dm_key = least(uid1,uid2)||':'||greatest(uid1,uid2),
 * cùng format RPC get_or_create_dm. UUID lowercase-hex → JS '<' sort khớp
 * text comparison của Postgres. Tính client-side được từ peerId.
 */
export function dmPresenceTopic(a: string, b: string): string {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return `presence:dm:${lo}:${hi}`;
}

/** presence:conv:{convId} — group conv (join khi đang xem conv). */
export const convPresenceTopic = (convId: string) =>
  `presence:conv:${convId}`;

/** presence:fam:{familyId} — member của family (parent monitor con). */
export const famPresenceTopic = (familyId: string) =>
  `presence:fam:${familyId}`;

/** Scope channel của 1 conv: dm → pair channel; group → conv channel. */
export function convPresenceScope(
  conv: { kind: "dm" | "group"; id: string; peerId?: string },
  meId: string | null,
): string | null {
  if (conv.kind === "dm") {
    return meId && conv.peerId ? dmPresenceTopic(meId, conv.peerId) : null;
  }
  return convPresenceTopic(conv.id);
}

// ── Scope registry (ref-counted, mọi nguồn share chung) ─────────────────────

let joinCount = 0;
let trackedUser: string | null = null;
/** topic → tổng refs (auto + explicit watchers). Attach ở ref đầu. */
const scopeRefs = new Map<string, number>();
/** topics có channel đang sống (đã registerChannel). */
const attached = new Set<string>();
/** topic → uids từ presence sync cuối của channel đó. */
const scopeUids = new Map<string, Set<string>>();

/** Rebuild union online map từ mọi scope channel. */
function rebuildOnline(): void {
  const online: Record<string, PresenceState> = {};
  for (const uids of scopeUids.values()) {
    for (const uid of uids) online[uid] = "online";
  }
  usePresenceStore.setState({ online });
}

function attachScope(topic: string): void {
  // presence.key = trackedUser — cần joinPresence chạy trước (usePresence
  // gate me+showPresence đảm bảo; watcher tới sớm → attach deferred tới
  // joinPresence).
  if (!trackedUser || attached.has(topic)) return;
  attached.add(topic);
  registerChannel({
    topic,
    options: { config: { private: true, presence: { key: trackedUser } } },
    setup: (ch: RealtimeChannel) => {
      ch.on("presence", { event: "sync" }, () => {
        const state = ch.presenceState<{ online_at?: string }>();
        scopeUids.set(topic, new Set(Object.keys(state)));
        rebuildOnline();
      });
    },
    onStatus: (status, _err, ch) => {
      if (status === "SUBSCRIBED") {
        usePresenceStore.setState({ joined: true });
        void ch.track({ online_at: new Date().toISOString() });
      }
    },
  });
}

function detachScope(topic: string): void {
  attached.delete(topic);
  scopeUids.delete(topic);
  dropTopic(topic);
  rebuildOnline();
}

/**
 * +1 ref cho scope channel — join + track ngay khi trackedUser đã set.
 * Nhiều consumer share 1 topic (auto-sync + ChatHeader cùng watch 1 dm
 * channel) → chỉ 1 channel vật lý.
 */
export function watchPresenceScope(topic: string): void {
  scopeRefs.set(topic, (scopeRefs.get(topic) ?? 0) + 1);
  attachScope(topic);
}

/** -1 ref — về 0 → gỡ channel + prune uids chỉ có ở scope này. */
export function unwatchPresenceScope(topic: string): void {
  const n = (scopeRefs.get(topic) ?? 0) - 1;
  if (n > 0) {
    scopeRefs.set(topic, n);
    return;
  }
  scopeRefs.delete(topic);
  if (attached.has(topic)) detachScope(topic);
}

// ── Auto scopes: mọi DM conv + family của mình ──────────────────────────────

const autoTopics = new Set<string>();
let convSyncUnsub: (() => void) | null = null;
/** family_id cache per user — query 1 lần/session (family_members). */
let famIdCache: { user: string; id: string | null } | null = null;

async function ensureFamId(userId: string): Promise<void> {
  if (famIdCache?.user === userId) return;
  famIdCache = { user: userId, id: null };
  try {
    const { data } = await getSupabase()
      .from("family_members")
      .select("family_id")
      .eq("user_id", userId)
      .maybeSingle();
    // user có thể đã đổi trong lúc query — chỉ ghi nếu còn đúng user
    if (famIdCache?.user === userId) {
      famIdCache.id = data?.family_id ?? null;
    }
  } catch {
    // lỗi query → không có fam scope lần này (retry ở lần join sau)
  }
}

function desiredAutoTopics(): Set<string> {
  const want = new Set<string>();
  const me = trackedUser;
  if (!me) return want;
  for (const c of useChatStore.getState().conversations) {
    if (c.kind === "dm" && c.peerId) want.add(dmPresenceTopic(me, c.peerId));
  }
  if (famIdCache?.user === me && famIdCache.id) {
    want.add(famPresenceTopic(famIdCache.id));
  }
  return want;
}

/** Diff autoTopics vs desired — watch/unwatch cho khớp conv list hiện tại. */
function syncAutoScopes(): void {
  const want = desiredAutoTopics();
  for (const t of [...autoTopics]) {
    if (!want.has(t)) {
      autoTopics.delete(t);
      unwatchPresenceScope(t);
    }
  }
  for (const t of want) {
    if (!autoTopics.has(t)) {
      autoTopics.add(t);
      watchPresenceScope(t);
    }
  }
}

function teardown(): void {
  convSyncUnsub?.();
  convSyncUnsub = null;
  for (const topic of [...attached]) dropTopic(topic);
  attached.clear();
  scopeRefs.clear();
  autoTopics.clear();
  scopeUids.clear();
  joinCount = 0;
  trackedUser = null;
  famIdCache = null;
  usePresenceStore.setState({ online: {}, joined: false });
}

/**
 * Bật presence service cho userId. Ref-counted — nhiều hooks/components gọi
 * usePresence()/usePresenceScope() mà không churn channel. Idempotent per
 * userId. Ref đầu: attach scope đã desired + start auto-scope sync
 * (conv list subscribe + family query).
 */
export function joinPresence(userId: string): void {
  if (trackedUser !== null && trackedUser !== userId) {
    teardown(); // user đổi (re-login) — reset toàn bộ
  }
  trackedUser = userId;
  joinCount++;
  if (joinCount > 1) return; // đã active rồi

  // Explicit scopes registered trước khi có trackedUser (attachScope đã
  // no-op lúc đó) → attach bù ngay bây giờ.
  for (const topic of scopeRefs.keys()) attachScope(topic);

  // Auto scopes: sync lần đầu + re-sync khi conv list đổi + fam query.
  syncAutoScopes();
  convSyncUnsub = useChatStore.subscribe((s, prev) => {
    if (s.conversations !== prev.conversations) syncAutoScopes();
  });
  void ensureFamId(userId).then(() => syncAutoScopes());
}

/** Leave — decrement ref count, chỉ thật sự teardown khi count về 0. */
export function leavePresence(): void {
  joinCount = Math.max(0, joinCount - 1);
  if (joinCount > 0) return;
  teardown();
}

// ── Conv-level helpers (khớp mock helpers của A1) ────────────────────────────

interface ConvLike {
  kind: "dm" | "group";
  peerId?: string;
  memberIds: string[];
}

/** Presence của peer (dm) hoặc "online" nếu group có ≥1 member khác online. */
export function presenceOf(
  presence: Record<string, PresenceState>,
  conv: ConvLike,
  meId?: string,
): PresenceState | undefined {
  const me = meId ?? meFromChatStore();
  if (conv.kind === "dm" && conv.peerId) return presence[conv.peerId];
  const anyOnline = conv.memberIds.some(
    (id) => id !== me && presence[id] === "online",
  );
  return anyOnline ? "online" : undefined;
}

/** Số member ≠ mình đang online. */
export function onlineCount(
  presence: Record<string, PresenceState>,
  conv: ConvLike,
  meId?: string,
): number {
  const me = meId ?? meFromChatStore();
  return conv.memberIds.filter(
    (id) => id !== me && presence[id] === "online",
  ).length;
}

export function isOnline(
  presence: Record<string, PresenceState>,
  userId: string,
): boolean {
  return presence[userId] === "online";
}

// chat.ts không import presence.ts → không có cycle; đọc me từ store trực tiếp.
import { useChatStore } from "../stores/chat";

function meFromChatStore(): string | null {
  return useChatStore.getState().me;
}
