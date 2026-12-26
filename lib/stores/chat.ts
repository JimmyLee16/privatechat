"use client";

import { useCallback, useEffect, useMemo } from "react";
import { create } from "zustand";
import { uid } from "../utils/ids";
import {
  byteaToWire,
  wireToBytea,
  cacheMessages,
  cacheConversations,
  db,
  deleteCachedMessage,
  deleteOwnedMeta,
  getCachedConversations,
  getCachedMessages,
  getCachedMessagesBefore,
  getOwnedMeta,
  isMessageExpired,
  MAX_CACHED_PER_CONV,
  setOwnedMeta,
  sweepExpiredCachedMessages,
  touchConversation,
  type CachedConversation,
  type CachedMessage,
} from "../db";
import {
  enqueue,
  flush,
  onOutboxEvent,
  resendQueued,
  startOutbox,
  stopOutbox,
  type OutboxEvent,
} from "../db/outbox";
import {
  broadcastToConv,
  broadcastToUser,
  convTopic,
  dropAllChannels,
  EVT_NEW_MESSAGE,
  EVT_RECEIPT,
  EVT_TYPING,
  getSupabase,
  isPgcStreaming,
  onResumed,
  routeCallSignal,
  setActiveConv as rtSetActiveConv,
  subscribeContactRequests,
  subscribeUser,
  type PostgresChange,
  type ReceiptEvent,
} from "../realtime/channels";
import { showToast } from "../push/toast";
import { m3V3ClientEnabled, prepareV3Fanout } from "../messages/v3-send";
import {
  decryptV3Message,
  hydrateV3Envelopes,
  V3ReceiveError,
} from "../messages/v3-receive";
import { storeLocalContent } from "../crypto/local-content";
import { utf8ToBytes } from "../crypto/encoding";
import { useUnlockStore } from "./unlock";
import type { MemberRole } from "./family";
import type {
  ConversationMemberRow,
  ConversationRow,
  MessageRow,
} from "../db/types";

// ─────────────────────────────────────────────────────────────────────────────
// CRYPTO ADAPTER — contract freeze (work-plan §Contracts) ↔ A2 thực tế
// ─────────────────────────────────────────────────────────────────────────────
// A2 đã ship lib/crypto thật — API thực hơi khác contract freeze:
//   contract: encryptMessage(k, payload) → {ciphertext: string; iv: string}
//   A2 thực:  encryptMessageB64(k, payload) → base64url strings
//             (bản bytes: encryptMessage → Uint8Array; decryptMessage nhận
//              object {ciphertext, iv} — adapter dưới map về đúng shape freeze)
//   contract: getSenderKey(convId, ownerId) → CryptoKey
//   A2 thực:  getSenderKey(convId, ownerId, keyVersion?) — nhận thêm version,
//             + ensureMySenderKey(convId) → {key, keyVersion} (lazy-create
//             lúc first-send, wrap audience — đúng path cho tin MÌNH gửi)
//
// Wire format ciphertext/iv = base64url string — bytea codec ở lib/db/index.ts
// (wireToBytea/byteaToWire) lo phần chuyển đổi khi đi qua Postgres.

import {
  decryptMessageB64,
  encryptMessageB64,
  type AADContext,
  type MessageAttachment,
  type MessagePayload,
} from "../crypto/message";
import {
  cacheAttachmentBlob,
  deleteAttachmentObjects,
  prepareImage,
  decryptAttachment,
  dropAttachmentUrls,
  encryptAndUpload,
} from "../chat/attachments";
import {
  ensureMySenderKey,
  getMessageAudienceSnapshot,
  syncAudienceIfNeeded,
  syncAudienceBackfill,
  getSenderKey as cryptoGetSenderKey,
  STALE_SENDER_KEY_ERROR,
} from "../crypto/sender-key";

export type PlaintextPayload = MessagePayload;
export type { MessageAttachment };

/** File outbound — blob để encrypt+upload, duration_ms cho voice. */
export interface OutFile {
  blob: Blob;
  name: string;
  mime: string;
  duration_ms?: number;
}

/** Row pinned_messages — theo conv, asc pinned_at. */
export interface PinnedMsg {
  message_id: string;
  pinned_by: string;
  pinned_at: string;
}

/** Contract-shape wrappers — call sites phía dưới code theo freeze signature. */
async function getSenderKey(
  convId: string,
  ownerId: string,
  keyVersion?: number,
): Promise<CryptoKey> {
  return cryptoGetSenderKey(convId, ownerId, keyVersion);
}
async function encryptMessage(
  senderKey: CryptoKey,
  payload: PlaintextPayload,
  context?: AADContext,
): Promise<{ ciphertext: string; iv: string }> {
  return encryptMessageB64(senderKey, payload, context);
}
async function decryptMessage(
  senderKey: CryptoKey,
  ciphertext: string,
  iv: string,
  context?: AADContext,
): Promise<PlaintextPayload> {
  return decryptMessageB64(senderKey, { ciphertext, iv }, context);
}

function outgoingAAD(
  convId: string,
  msgId: string,
  senderId: string,
  keyVersion: number,
  messageType: string,
): AADContext {
  return {
    conv: convId,
    msg: msgId,
    sender: senderId,
    key_version: keyVersion,
    type: messageType,
  };
}

function rowAAD(row: CachedMessage): AADContext {
  return outgoingAAD(
    row.conv_id,
    row.id,
    row.sender_id,
    row.key_version,
    row.message_type,
  );
}

/** Sender key của NGƯỜI KHÁC (decrypt) — cache Promise memory-only, evict khi
 * decrypt fail (key_version rotate). Key chính lưu trong unlockStore.senderKeys
 * (A2) — đây chỉ là inflight-dedupe + handle cache. */
const keyCache = new Map<string, Promise<CryptoKey>>();
function senderKey(
  convId: string,
  ownerId: string,
  keyVersion?: number,
): Promise<CryptoKey> {
  const k = `${convId}:${ownerId}:${keyVersion ?? "latest"}`;
  let p = keyCache.get(k);
  if (!p) {
    p = getSenderKey(convId, ownerId, keyVersion);
    p.catch(() => keyCache.delete(k)); // không cache lỗi
    keyCache.set(k, p);
  }
  return p;
}

/** Sender key của MÌNH (encrypt) — ensureMySenderKey lazy-create + wrap
 * audience lúc first-send (plan §1.1). Trước đó syncAudienceIfNeeded: member
 * set đổi (add/kick) → rotate v+1 → evict cache (version cũ stale). */
const myKeyCache = new Map<string, Promise<{ key: CryptoKey; keyVersion: number }>>();
async function mySenderKey(convId: string, token?: ChatSessionToken) {
  const scope = token ?? currentSessionScope();
  if (!scope) throw new Error("stale_chat_session");
  if (await syncAudienceIfNeeded(convId)) myKeyCache.delete(convId);
  if (!isSessionScopeCurrent(scope)) throw new Error("stale_chat_session");
  let p = myKeyCache.get(convId);
  if (!p) {
    p = ensureMySenderKey(convId);
    p.catch(() => myKeyCache.delete(convId));
    myKeyCache.set(convId, p);
  }
  return p;
}

// ── Frozen contract types (A1 codes against these — KHÔNG đổi) ────────────────

export type MsgStatus = "sending" | "sent" | "read" | "queued";

export interface MsgReaction {
  emoji: string;
  by: string;
}

export interface Msg {
  id: string;
  conv_id: string;
  sender_id: string;
  plaintext: string | null; // null → LockedBubble (undecryptable / deleted)
  status: MsgStatus;
  created_at: string;
  /** Server retention deadline — memory-only, không bao giờ export/render khi quá hạn. */
  expires_at?: string | null;
  reply_to?: string | null;
  // ── additive optional fields (contract-safe, mirror mock types A1) ──
  locked?: boolean; // decrypt fail — phân biệt với msg chỉ có attachment
  /**
   * Phân loại lý do locked (M3-PR6) — drive LockedBubble copy + retry affordance:
   *   "no-copy"       — device này không có envelope copy (tin trước khi enroll)
   *   "no-session"    — không khôi phục được session/prekey — cần peer gửi lại
   *   "corrupt"       — AEAD/derive fail — tin lỗi hoặc bị thay đổi
   *   "locked-device" — thiết bị chưa unlock đầy đủ (pre-unlock / thiếu device keys)
   *   "unknown"       — lỗi khác không phân loại được
   * undefined với v1/v2 legacy decrypt fail (không có coded error).
   */
  lockReason?: string;
  deleted?: boolean; // soft-deleted → "tin nhắn đã xoá"
  message_type?: string;
  /** reactions plaintext (message_reactions table) */
  reactions?: MsgReaction[];
  /** UI preview của attachment đầu tiên (kind theo mime) */
  attachment?: {
    kind: "image" | "file" | "audio";
    name?: string;
    size?: string;
    duration_ms?: number;
  };
  /** raw attachment descriptors từ ciphertext payload */
  attachments?: PlaintextPayload["attachments"];
  /** tin được chuyển tiếp từ conv khác (payload.fwd) */
  fwd?: boolean;
  /** system event (message_type='system') — render SystemBubble */
  sys?: { event: string; target?: string; value?: string };
  /** sticker {pack,id} → StickerBubble render /stickers/{pack}/{id}.png */
  sticker?: { pack: string; id: string };
  /** game envelope (message_type='game') → GameBubble: invite/result/score */
  game?: NonNullable<MessagePayload["game"]>;
  /** edited_at set → marker "đã sửa" cạnh timestamp */
  edited?: boolean;
  error?: string | null; // send lỗi (vd quiet hours RLS) → UI ⚠️ retry
}

/**
 * Conversation list item — superset của ConvSummary (A1 mock store) để
 * Wave 3 swap import không phải đổi UI. name/emoji/bg/peerId resolve từ
 * profiles của members; preview* = decrypted (memory-only, không persist).
 */
export interface ConvSummary {
  id: string;
  kind: "dm" | "group";
  type: "dm" | "group"; // alias của kind — db naming
  name: string; // dm: tên peer; group: conv.name
  emoji: string;
  bg: string;
  avatarUrl?: string | null; // dm: profiles.avatar_url của peer; group: conversations.avatar_url
  theme: string; // conversations.theme_color
  memberIds: string[];
  peerId?: string; // dm: member ≠ me
  unread: number;
  label?: string;
  monitored?: boolean;
  last_message_at: string | null;
  previewMessageId?: string | null;
  preview: string | null;
  previewLocked: boolean;
  previewSenderId: string | null;
  previewIsFile: boolean;
  /** tôi đã mute conv (conversation_members.muted) — suppress notify layer */
  muted?: boolean;
  /** conv DM sinh ra chờ ba mẹ duyệt (0022) — locked, peer chưa join. */
  approvalPending?: boolean;
}

/** send(text, replyTo) — replyTo = message id (positional, khớp mock A1). */
export type ReplyTo = string | null | undefined;

// ── Store ─────────────────────────────────────────────────────────────────────

interface ChatState {
  me: string | null;
  initDone: boolean;
  activeConvId: string | null;
  /** convId → messages asc theo created_at. Plaintext MEMORY-ONLY. */
  messages: Record<string, Msg[]>;
  conversations: ConvSummary[];
  convsLoaded: boolean;
  unread: Record<string, number>;
  /** convId → ISO ts — tin cuối tôi đã đọc (unread boundary). */
  lastRead: Record<string, string>;
  /** convId → ISO ts — msg created_at mới nhất đã thấy (resync cursor). */
  lastSeen: Record<string, string>;
  /** convId → còn tin cũ hơn trên server không (undefined = chưa biết → true). */
  hasMoreMsgs: Record<string, boolean>;
  /** convId → đang fetch trang tin cũ (load-older in-flight). */
  loadingOlder: Record<string, boolean>;
  /** convId → member user_ids (dùng notify user:{id} + receipts). */
  members: Record<string, string[]>;
  /** convId → userId → {role, nickname} — member mgmt + nickname display. */
  memberMeta: Record<
    string,
    Record<string, { role: string; nickname: string | null }>
  >;
  /** convId → userId → expiry ts (ephemeral typing, KHÔNG chạm DB). */
  typing: Record<string, Record<string, number>>;
  /** convId → readerId → last_read_at mà họ broadcast. */
  receipts: Record<string, Record<string, string>>;
  /** convId → tin đang ghim (pinned_messages, asc pinned_at). */
  pins: Record<string, PinnedMsg[]>;
  /** info page → chat page handoff: mở search bar cho conv này khi vào. */
  searchTarget: string | null;
  /** userId → public profile (name/emoji/bg) — cache cho DM names + sender labels */
  profiles: Record<
    string,
    { username: string; name: string; emoji: string; bg: string; avatarUrl?: string | null }
  >;

  /** Role của mình trong family — 'child' → receipts luôn bật (giám sát). */
  myRole: MemberRole | null;
  /** Privacy pref (profiles.send_read_receipts) — chỉ áp dụng khi ≠ child. */
  sendReceipts: boolean;
  /** Privacy pref (profiles.show_presence) — tắt → ẩn với người khác
   *  reciprocity-style: mình cũng không thấy trạng thái của họ. */
  showPresence: boolean;
  /** Privacy pref (profiles.send_typing) — tắt → không broadcast "đang gõ…"
   *  (1 chiều: vẫn thấy người khác gõ, giống read-receipts). */
  sendTypingPref: boolean;
  /** user_ids mình đã chặn (user_blocks 0017) — block DM 2 chiều + ẩn tin trong group. */
  blockedIds: Record<string, true>;
  blockUser: (userId: string) => Promise<boolean>;
  unblockUser: (userId: string) => Promise<boolean>;
  setSendReceipts: (v: boolean) => Promise<void>;

  init: () => Promise<void>;
  openConv: (convId: string) => Promise<void>;
  closeConv: () => void;
  send: (convId: string, text: string, replyTo?: string | null) => void;
  /** Gửi file blob (encrypt+upload→descriptor trong payload). Voice = mime audio/*. */
  sendFiles: (
    convId: string,
    files: OutFile[],
    replyTo?: string | null,
    caption?: string,
  ) => void;
  /** Gửi payload attachments đã upload sẵn (forward re-encrypt xong rồi). */
  sendAttachments: (
    convId: string,
    attachments: MessageAttachment[],
    opts?: { caption?: string; replyTo?: string | null; fwd?: boolean },
  ) => void;
  /** Gửi sticker pack-bundle — payload {sticker} trong ciphertext, không upload. */
  sendSticker: (
    convId: string,
    sticker: { pack: string; id: string },
  ) => void;
  /** Gửi game envelope (invite/result/score) — message_type='game', payload
   *  {game} trong ciphertext E2E như mọi tin nhắn. Session/move không qua
   *  đây — đó là bảng game_sessions/game_moves (api.ts). */
  sendGameMessage: (
    convId: string,
    game: NonNullable<MessagePayload["game"]>,
  ) => void;
  sendTyping: (convId: string) => void;
  sendStopTyping: (convId: string) => void;
  markRead: (convId: string) => Promise<void>;
  resend: (convId: string, msgId: string) => void;
  /** Load PAGE tin CŨ HƠN tin cũ nhất đang load — pagination lên lịch sử.
   *  Dexie trước → server khi thiếu. Trả số tin mới được upsert. */
  loadOlderMessages: (convId: string) => Promise<number>;
  refreshConversations: () => Promise<void>;
  setSearchTarget: (convId: string | null) => void;
}

const EMPTY_MSGS: Msg[] = [];
const TYPING_TTL_MS = 4_000; // typing event hết hạn sau 4s
const TYPING_THROTTLE_MS = 2_000; // gửi tối đa 1 event/2s (scaling §2)
const PAGE = 100;

/** Debounce có trailing run + single-flight. Mọi caller cùng chờ tới khi
 * generation mới nhất hoàn tất; cancel an toàn gọi lặp và cho phép session mới
 * tạo scheduler khác mà không bị completion cũ ghi đè. */
export class CoalescedSingleFlight {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private requested = 0;
  private completed = 0;
  private epoch = 0;
  private shared: Promise<void> | null = null;
  private resolveShared: (() => void) | null = null;
  private rejectShared: ((error: unknown) => void) | null = null;

  constructor(
    private readonly task: () => Promise<void>,
    private readonly delayMs = 300,
  ) {}

  request(): Promise<void> {
    this.requested += 1;
    if (!this.shared) {
      this.shared = new Promise<void>((resolve, reject) => {
        this.resolveShared = resolve;
        this.rejectShared = reject;
      });
    }
    this.schedule();
    return this.shared;
  }

  private schedule(): void {
    if (this.timer || this.running || this.completed === this.requested) return;
    const epoch = this.epoch;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.drain(epoch);
    }, this.delayMs);
  }

  private async drain(epoch: number): Promise<void> {
    if (epoch !== this.epoch || this.running) return;
    this.running = true;
    try {
      while (epoch === this.epoch && this.completed < this.requested) {
        const target = this.requested;
        await this.task();
        if (epoch !== this.epoch) return;
        this.completed = target;
      }
      if (epoch !== this.epoch) return;
      this.running = false;
      const resolve = this.resolveShared;
      this.shared = null;
      this.resolveShared = null;
      this.rejectShared = null;
      resolve?.();
    } catch (error) {
      if (epoch !== this.epoch) return;
      this.running = false;
      this.completed = this.requested;
      const reject = this.rejectShared;
      this.shared = null;
      this.resolveShared = null;
      this.rejectShared = null;
      reject?.(error);
    } finally {
      if (epoch === this.epoch) {
        this.running = false;
        if (this.completed < this.requested) this.schedule();
      }
    }
  }

  cancel(): void {
    this.epoch += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.running = false;
    this.requested = 0;
    this.completed = 0;
    const resolve = this.resolveShared;
    this.shared = null;
    this.resolveShared = null;
    this.rejectShared = null;
    resolve?.();
  }
}

export interface MessageCursor {
  created_at: string;
  id: string;
}

export function compareMessageCursor(
  a: MessageCursor,
  b: MessageCursor,
): number {
  return a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
}

export function isMessageAfterCursor(
  row: MessageCursor,
  cursor: MessageCursor,
): boolean {
  return compareMessageCursor(row, cursor) > 0;
}

/** PostgREST tương đương `(created_at,id) > (cursor.ts,cursor.id)`. */
export function messageCursorFilter(cursor: MessageCursor): string {
  return `created_at.gt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.gt.${cursor.id})`;
}

export function newestMessageMarker(
  messages: Pick<Msg, "id" | "created_at" | "expires_at">[],
): string | null {
  let newest: MessageCursor | null = null;
  for (const message of messages) {
    if (isMessageExpired(message.expires_at)) continue;
    const cursor = { created_at: message.created_at, id: message.id };
    if (!newest || compareMessageCursor(cursor, newest) > 0) newest = cursor;
  }
  return newest ? `${newest.created_at}\u0000${newest.id}` : null;
}

export function normalizeSearchText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .trim();
}

export class GenerationGate {
  private generation = 0;
  next(): number {
    this.generation += 1;
    return this.generation;
  }
  invalidate(): void {
    this.generation += 1;
  }
  isCurrent(token: number): boolean {
    return token === this.generation;
  }
}

interface SearchCacheEntry {
  fingerprint: string;
  plaintext: string | null;
  normalized: string | null;
}

/** Plaintext/normalized chỉ sống trong RAM, tách theo uid+epoch và LRU-bounded. */
export class SessionSearchCache {
  private scope = "";
  private readonly entries = new Map<string, SearchCacheEntry>();

  constructor(private readonly maxEntries = 1_000) {}

  setScope(uid: string, epoch: number): void {
    const scope = `${uid}:${epoch}`;
    if (scope === this.scope) return;
    this.scope = scope;
    this.entries.clear();
  }

  reset(): void {
    this.scope = "";
    this.entries.clear();
  }

  clear(): void {
    this.entries.clear();
  }

  clearConv(convId: string): void {
    const prefix = `${this.scope}:${convId}:`;
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) this.entries.delete(key);
    }
  }

  private key(convId: string, messageId: string): string | null {
    return this.scope ? `${this.scope}:${convId}:${messageId}` : null;
  }

  get(convId: string, messageId: string, fingerprint: string) {
    const key = this.key(convId, messageId);
    if (!key) return undefined;
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.fingerprint !== fingerprint) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry); // LRU touch
    return entry;
  }

  set(
    convId: string,
    messageId: string,
    fingerprint: string,
    plaintext: string | null,
  ): void {
    const key = this.key(convId, messageId);
    if (!key) return;
    this.entries.delete(key);
    this.entries.set(key, {
      fingerprint,
      plaintext,
      normalized: plaintext === null ? null : normalizeSearchText(plaintext),
    });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (!oldest) break;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (!items.length) return [];
  const results = new Array<R>(items.length);
  let next = 0;
  const width = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await worker(items[index], index);
      }
    }),
  );
  return results;
}

const searchCache = new SessionSearchCache();
const searchGeneration = new GenerationGate();
const markReadMarkers = new Map<string, string>();
const lastSeenCursors = new Map<string, MessageCursor>();
const resyncInFlight = new Map<string, Promise<void>>();
let conversationRefreshScheduler: CoalescedSingleFlight | null = null;
let stopFocusListener: (() => void) | null = null;
let stopUserSubscription: (() => void) | null = null;
let stopContactRequests: (() => void) | null = null;
let openConvAttempt = 0;

// plaintext của tin đang queued — memory-only, dùng cho resend sau restart-free
const retryPayloads = new Map<
  string,
  {
    text?: string;
    reply_to: string | null;
    sticker?: { pack: string; id: string };
    game?: NonNullable<MessagePayload["game"]>;
  }
>();
// ciphertext đã encrypt — để resend mà không cần encrypt lại
const pendingCipher = new Map<
  string,
  { ciphertext: string; iv: string; key_version: number }
>();
// blob của file-msg đang chờ upload — memory-only (resend cần blob gốc)
const pendingFiles = new Map<string, OutFile[]>();
const retiredMessageIds = new Set<string>();

// ── Session/lock scope ───────────────────────────────────────────────────────
// Mọi async read/decrypt/write capture token này. Lock hoặc đổi uid abort fetch
// và làm completion cũ không thể ghi plaintext/metadata vào session mới.
interface ChatSessionToken {
  epoch: number;
  uid: string;
  signal: AbortSignal;
}
let chatSessionEpoch = 0;
let activeChatSession:
  | { token: ChatSessionToken; controller: AbortController }
  | null = null;

function beginSessionScope(uid: string): ChatSessionToken {
  activeChatSession?.controller.abort();
  conversationRefreshScheduler?.cancel();
  conversationRefreshScheduler = null;
  searchGeneration.invalidate();
  markReadMarkers.clear();
  lastSeenCursors.clear();
  resyncInFlight.clear();
  const controller = new AbortController();
  const token = { epoch: ++chatSessionEpoch, uid, signal: controller.signal };
  searchCache.setScope(uid, token.epoch);
  activeChatSession = { token, controller };
  return token;
}

function invalidateSessionScope(): void {
  chatSessionEpoch += 1;
  activeChatSession?.controller.abort();
  activeChatSession = null;
  conversationRefreshScheduler?.cancel();
  conversationRefreshScheduler = null;
  searchGeneration.invalidate();
  searchCache.reset();
  markReadMarkers.clear();
  lastSeenCursors.clear();
  resyncInFlight.clear();
}

function isSessionScopeCurrent(token: ChatSessionToken): boolean {
  return (
    activeChatSession?.token === token &&
    token.epoch === chatSessionEpoch &&
    !token.signal.aborted &&
    useChatStore.getState().me === token.uid
  );
}

function currentSessionScope(uid?: string): ChatSessionToken | null {
  const active = activeChatSession?.token;
  if (!active || (uid && active.uid !== uid)) return null;
  return isSessionScopeCurrent(active) ? active : null;
}

const typingSentAt = new Map<string, number>();
const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const typingStopTimers = new Map<string, ReturnType<typeof setTimeout>>();
const TYPING_IDLE_STOP_MS = 3_000;

function scheduleTypingStop(convId: string): void {
  const t = typingStopTimers.get(convId);
  if (t) clearTimeout(t);
  typingStopTimers.set(
    convId,
    setTimeout(() => {
      typingStopTimers.delete(convId);
      useChatStore.getState().sendStopTyping(convId);
    }, TYPING_IDLE_STOP_MS),
  );
}

// Poll fallback: chạy cho tới khi server CONFIRM postgres_changes đang stream
// (system ok) trên ít nhất 1 channel — channel SUBSCRIBED nhưng subscription
// batch fail (vd table thiếu publication → batch rollback) thì delivery vẫn
// chết, tin chỉ hiện khi re-open. Poll incremental theo cursor lastSeen +
// upsertMsgs dedupe — rẻ và an toàn gọi lặp; confirm xong thì interval idle.
const RESYNC_FALLBACK_MS = 4_000;
const RESYNC_FALLBACK_JITTER_MS = 1_000;
let resyncFallbackTimer: ReturnType<typeof setTimeout> | null = null;
let resyncFallbackGeneration = 0;

function startResyncFallback(convId: string, sync: () => Promise<void>): void {
  stopResyncFallback();
  const generation = ++resyncFallbackGeneration;
  const schedule = () => {
    if (generation !== resyncFallbackGeneration) return;
    resyncFallbackTimer = setTimeout(() => {
      void (async () => {
        const visible =
          typeof document === "undefined" ||
          document.visibilityState === "visible";
        const streaming =
          isPgcStreaming(convTopic(convId)) ||
          isPgcStreaming(`pgc:${convId}`);
        // Một poll tại một thời điểm; chờ sync xong mới hẹn nhịp kế tiếp.
        if (visible && !streaming && generation === resyncFallbackGeneration) {
          try {
            await sync();
          } catch {
            // nhịp sau retry — realtime vẫn là đường chính
          }
        }
        schedule();
      })();
    }, RESYNC_FALLBACK_MS + Math.random() * RESYNC_FALLBACK_JITTER_MS);
  };
  schedule();
}

function stopResyncFallback(): void {
  resyncFallbackGeneration += 1;
  if (resyncFallbackTimer) {
    clearTimeout(resyncFallbackTimer);
    resyncFallbackTimer = null;
  }
}

const LOCAL_EXPIRY_SWEEP_MS = 60_000;
let localExpirySweepTimer: ReturnType<typeof setInterval> | null = null;
function startLocalExpirySweep(sweep: () => Promise<void>): void {
  stopLocalExpirySweep();
  localExpirySweepTimer = setInterval(() => void sweep(), LOCAL_EXPIRY_SWEEP_MS);
}
function stopLocalExpirySweep(): void {
  if (localExpirySweepTimer) {
    clearInterval(localExpirySweepTimer);
    localExpirySweepTimer = null;
  }
}

let initStarted = false;
let initAttempt = 0;
let stopOutboxEvents: (() => void) | null = null;
let stopResumed: (() => void) | null = null;
let stopUnlockSubscription: (() => void) | null = null;
let stopAuthSubscription: (() => void) | null = null;

function disposeSessionWork(): void {
  invalidateSessionScope();
  stopResyncFallback();
  stopLocalExpirySweep();
  typingSentAt.clear();
  for (const timer of typingTimers.values()) clearTimeout(timer);
  for (const timer of typingStopTimers.values()) clearTimeout(timer);
  typingTimers.clear();
  typingStopTimers.clear();
  stopOutbox();
  stopOutboxEvents?.();
  stopOutboxEvents = null;
  stopResumed?.();
  stopResumed = null;
}

function ensureConversationFocusListener(): void {
  if (stopFocusListener || typeof window === "undefined") return;
  const onFocus = () => {
    if (currentSessionScope()) void useChatStore.getState().refreshConversations();
  };
  window.addEventListener("focus", onFocus);
  stopFocusListener = () => {
    window.removeEventListener("focus", onFocus);
    stopFocusListener = null;
  };
}

function disposeChatRuntime(): void {
  disposeSessionWork();
  stopUnlockSubscription?.();
  stopUnlockSubscription = null;
  stopAuthSubscription?.();
  stopAuthSubscription = null;
  stopFocusListener?.();
  stopFocusListener = null;
  stopUserSubscription?.();
  stopUserSubscription = null;
  stopContactRequests?.();
  stopContactRequests = null;
  rtSetActiveConv(null);
}

export const useChatStore = create<ChatState>((set, get) => {
  // ── state helpers ──────────────────────────────────────────────────────────

  const upsertMsgs = (
    convId: string,
    incoming: Msg[],
    token?: ChatSessionToken,
  ) => {
    if (token && !isSessionScopeCurrent(token)) return;
    const previous = get().messages[convId] ?? EMPTY_MSGS;
    const cur = previous.filter((m) => !isMessageExpired(m.expires_at));
    const live = incoming.filter((m) => !isMessageExpired(m.expires_at));
    if (!live.length && cur.length === previous.length) return;
    const byId = new Map(cur.map((m) => [m.id, m] as const));
    for (const m of live) {
      retiredMessageIds.delete(m.id);
      const old = byId.get(m.id);
      byId.set(
        m.id,
        old
          ? {
              ...old,
              ...m,
              plaintext: m.plaintext ?? old.plaintext,
              reactions: m.reactions ?? old.reactions,
            }
          : m,
      );
    }
    const merged = [...byId.values()].sort(
      (a, b) =>
        a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
    );
    if (token && !isSessionScopeCurrent(token)) return;
    set((s) => ({ messages: { ...s.messages, [convId]: merged } }));
  };

  const patchMsg = (
    convId: string,
    id: string,
    patch: Partial<Msg>,
    token?: ChatSessionToken,
  ) => {
    if (token && !isSessionScopeCurrent(token)) return;
    const cur = get().messages[convId];
    if (!cur) return;
    set((s) => ({
      messages: {
        ...s.messages,
        [convId]: cur
          .filter((m) => !isMessageExpired(m.expires_at))
          .map((m) => (m.id === id ? { ...m, ...patch } : m)),
      },
    }));
  };

  const removeMsg = (convId: string, id: string) => {
    retiredMessageIds.add(id);
    retryPayloads.delete(id);
    pendingCipher.delete(id);
    pendingFiles.delete(id);
    const target = (get().messages[convId] ?? []).find((m) => m.id === id);
    if (target?.attachments?.length) dropAttachmentUrls();
    set((s) => ({
      messages: {
        ...s.messages,
        [convId]: (s.messages[convId] ?? [])
          .filter((m) => m.id !== id)
          .map((m) => (m.reply_to === id ? { ...m, reply_to: null } : m)),
      },
      pins: {
        ...s.pins,
        [convId]: (s.pins[convId] ?? []).filter((p) => p.message_id !== id),
      },
      conversations: s.conversations.map((c) =>
        c.id === convId && c.previewMessageId === id
          ? {
              ...c,
              previewMessageId: null,
              preview: null,
              previewLocked: false,
              previewSenderId: null,
              previewIsFile: false,
            }
          : c,
      ),
    }));
  };

  const recomputeUnread = (convId: string, token?: ChatSessionToken) => {
    if (token && !isSessionScopeCurrent(token)) return;
    const { me, lastRead, messages } = get();
    if (!me) return;
    const lr = lastRead[convId] ?? "";
    const n = (messages[convId] ?? []).filter(
      (m) =>
        m.sender_id !== me &&
        m.created_at > lr &&
        !m.deleted &&
        !isMessageExpired(m.expires_at),
    ).length;
    set((s) => ({ unread: { ...s.unread, [convId]: n } }));
  };

  /** reader R đã đọc tới `ts` → tin CỦA MÌNH trong conv ≤ ts → 'read'. */
  const applyReceipt = (
    convId: string,
    reader: string,
    ts: string,
    token?: ChatSessionToken,
  ) => {
    if (token && !isSessionScopeCurrent(token)) return;
    const { me, receipts } = get();
    if (!me || reader === me) return;
    const prev = receipts[convId]?.[reader] ?? "";
    // Map vẫn monotonic (chỉ tăng), nhưng pass đánh dấu LUÔN chạy với max(prev, ts):
    // upsert re-fetch reset status về 'sent' mỗi lần, server receipt (clock khác
    // broadcast client-clock) phải re-apply được — idempotent, không downgrade.
    const effective = ts > prev ? ts : prev;
    if (ts > prev) {
      set((s) => ({
        receipts: {
          ...s.receipts,
          [convId]: { ...s.receipts[convId], [reader]: ts },
        },
      }));
    }
    const cur = get().messages[convId];
    if (!cur) return;
    set((s) => ({
      messages: {
        ...s.messages,
        [convId]: cur.map((m) =>
          m.sender_id === me && m.created_at <= effective && m.status !== "read"
            ? { ...m, status: "read" }
            : m,
        ),
      },
    }));
  };

  /** Re-mark tin của mình theo receipts map hiện có — gọi sau mỗi upsert
   *  re-fetch vì merge cho status bản mới ('sent') đè 'read'. */
  const reapplyConvReceipts = (convId: string, token?: ChatSessionToken) => {
    if (token && !isSessionScopeCurrent(token)) return;
    const { me, receipts } = get();
    if (!me) return;
    const reads = receipts[convId];
    if (!reads) return;
    let maxTs = "";
    for (const t of Object.values(reads)) if (t > maxTs) maxTs = t;
    if (!maxTs) return;
    const cur = get().messages[convId];
    if (!cur) return;
    set((s) => ({
      messages: {
        ...s.messages,
        [convId]: cur.map((m) =>
          m.sender_id === me && m.created_at <= maxTs && m.status !== "read"
            ? { ...m, status: "read" }
            : m,
        ),
      },
    }));
  };

  // ── decrypt pipeline ───────────────────────────────────────────────────────

  // V3ReceiveError.code → lockReason cho LockedBubble (M3-PR6):
  //   no-envelope                         → "no-copy" (device không có copy —
  //     tin gửi trước khi device enroll, forward-only D06)
  //   no-session / establish-failed /
  //     missing-prekey                    → "no-session" (không tự khôi phục
  //     được — cần peer resend / session reset)
  //   decrypt-failed                      → "corrupt" (AEAD/derive fail)
  //   no-device-keys / no-local-state-key → "locked-device" (chưa unlock đầy đủ)
  //   error không phải V3ReceiveError     → "unknown"
  const v3LockReason = (e: unknown): string => {
    if (e instanceof V3ReceiveError) {
      switch (e.code) {
        case "no-envelope":
          return "no-copy";
        case "no-session":
        case "establish-failed":
        case "missing-prekey":
          return "no-session";
        case "gap-too-large":
          return "gap";
        case "decrypt-failed":
          return "corrupt";
        case "no-device-keys":
        case "no-local-state-key":
          return "locked-device";
        default:
          return "unknown";
      }
    }
    return "unknown";
  };

  const decryptRow = async (
    row: CachedMessage,
    token?: ChatSessionToken,
  ): Promise<Msg | null> => {
    if (
      isMessageExpired(row.expires_at) ||
      (token && !isSessionScopeCurrent(token))
    ) {
      return null;
    }
    const base: Msg = {
      id: row.id,
      conv_id: row.conv_id,
      sender_id: row.sender_id,
      plaintext: null,
      status: "sent",
      created_at: row.created_at,
      expires_at: row.expires_at,
      reply_to: null,
      message_type: row.message_type,
      deleted: Boolean(row.deleted_at),
      edited: Boolean(row.edited_at),
    };
    if (row.deleted_at) return { ...base, locked: false };
    // Chưa unlock → locked tạm thời (heal qua redecryptConv sau unlock).
    // lockReason "locked-device" phản ánh đúng trạng thái này cho mọi version.
    if (!useUnlockStore.getState().isUnlocked) {
      return { ...base, locked: true, lockReason: "locked-device" };
    }
    const attempt = async (): Promise<PlaintextPayload> => {
      const key = await senderKey(row.conv_id, row.sender_id, row.key_version);
      if (token && !isSessionScopeCurrent(token)) throw new Error("stale_chat_session");
      return decryptMessage(key, row.ciphertext, row.iv, rowAAD(row));
    };
    const toMsg = (p: PlaintextPayload): Msg | null => {
      if (
        isMessageExpired(row.expires_at) ||
        (token && !isSessionScopeCurrent(token))
      ) {
        return null;
      }
      const att = p.attachments?.[0];
      return {
        ...base,
        plaintext:
          p.text ??
          (p.attachments?.length || p.sys || p.sticker || p.game ? "" : null),
        reply_to: p.reply_to ?? null,
        attachments: p.attachments,
        attachment: att
          ? {
              kind: att.mime?.startsWith("image/")
                ? "image"
                : att.mime?.startsWith("audio/")
                  ? "audio"
                  : "file",
              name: att.name,
              size: att.size != null ? String(att.size) : undefined,
              duration_ms: att.duration_ms,
            }
          : undefined,
        fwd: Boolean(p.fwd),
        sys: p.sys,
        sticker: p.sticker,
        game: p.game,
        locked: false,
        // Explicit undefined — key phải TỒN TẠI để upsertMsgs spread-merge
        // ({...old, ...m}) xoá lockReason cũ khi tin locked được heal
        // (redecrypt sau unlock / resend thành công).
        lockReason: undefined,
      };
    };
    // v3 fan-out decrypt (M3-PR4) — session/prekey errors map LockedBubble,
    // không có key-cache retry semantics của v2. JSON payload parse chung
    // toMsg pipeline với v1/v2. "me" = owner của cache copy này.
    if (row.envelope_version === 3) {
      try {
        const plaintextJson = await decryptV3Message(row, row.owner_uid);
        if (token && !isSessionScopeCurrent(token)) return null;
        return toMsg(JSON.parse(plaintextJson) as PlaintextPayload);
      } catch (e) {
        return { ...base, locked: true, lockReason: v3LockReason(e) };
      }
    }
    try {
      return toMsg(await attempt());
    } catch {
      if (token && !isSessionScopeCurrent(token)) return null;
      keyCache.delete(`${row.conv_id}:${row.sender_id}:${row.key_version}`);
      keyCache.delete(`${row.conv_id}:${row.sender_id}:latest`);
      try {
        return toMsg(await attempt());
      } catch {
        if (token && !isSessionScopeCurrent(token)) return null;
        return isMessageExpired(row.expires_at) ? null : { ...base, locked: true };
      }
    }
  };

  const decryptRows = async (
    rows: CachedMessage[],
    token: ChatSessionToken,
  ): Promise<Msg[]> => {
    const msgs = await Promise.all(rows.map((row) => decryptRow(row, token)));
    if (!isSessionScopeCurrent(token)) return [];
    return msgs.filter((m): m is Msg => m !== null);
  };

  type RemoteMessageRow = MessageRow & {
    expires_at?: string | null;
    envelope_version?: number;
    sender_device_id?: string | null;
  };
  const normalizeRemote = (
    r: RemoteMessageRow,
    ownerUid: string,
  ): CachedMessage | null => {
    if (isMessageExpired(r.expires_at)) return null;
    return {
      id: r.id,
      owner_uid: ownerUid,
      conv_id: r.conversation_id,
      sender_id: r.sender_id,
      ciphertext: byteaToWire(r.ciphertext),
      iv: byteaToWire(r.iv),
      key_version: r.key_version ?? 1,
      message_type: r.message_type ?? "text",
      created_at: r.created_at,
      edited_at: r.edited_at ?? null,
      deleted_at: r.deleted_at ?? null,
      expires_at: r.expires_at ?? null,
      envelope_version: r.envelope_version ?? 2,
      sender_device_id: r.sender_device_id ?? null,
    };
  };
  const normalizeRemoteRows = (
    rows: RemoteMessageRow[],
    ownerUid: string,
  ): CachedMessage[] =>
    rows
      .map((row) => normalizeRemote(row, ownerUid))
      .filter((row): row is CachedMessage => row !== null);

  const bumpLastSeen = (
    convId: string,
    ts: string,
    id: string,
    token?: ChatSessionToken,
  ) => {
    if (token && !isSessionScopeCurrent(token)) return;
    const me = get().me;
    if (!me) return;
    const next = { created_at: ts, id };
    const current = lastSeenCursors.get(convId) ?? {
      created_at: get().lastSeen[convId] ?? "",
      id: "",
    };
    if (compareMessageCursor(next, current) > 0) {
      lastSeenCursors.set(convId, next);
      set((s) => ({ lastSeen: { ...s.lastSeen, [convId]: ts } }));
      // Một record chứa cả hai nửa cursor — không thể persist ts mới + id cũ.
      void setOwnedMeta(me, `last_seen_cursor:${convId}`, JSON.stringify(next));
    }
  };

  const purgeMessageEverywhere = (
    convId: string,
    id: string,
    token: ChatSessionToken,
  ) => {
    if (!isSessionScopeCurrent(token)) return;
    removeMsg(convId, id);
    void deleteCachedMessage(id, token.uid).catch(() => {});
    void db.outbox
      .filter((item) => item.id === id && item.owner_uid === token.uid)
      .delete()
      .catch(() => {});
    // Nếu server chưa cascade pin, retiredMessageIds vẫn chặn nó quay lại local.
    void getSupabase()
      .from("pinned_messages")
      .delete()
      .eq("conversation_id", convId)
      .eq("message_id", id)
      .abortSignal(token.signal)
      .then(() => {}, () => {});
  };

  const sweepExpiredForSession = async (token: ChatSessionToken) => {
    if (!isSessionScopeCurrent(token)) return;
    const expired = await sweepExpiredCachedMessages(token.uid);
    if (!isSessionScopeCurrent(token)) return;
    for (const row of expired) purgeMessageEverywhere(row.conv_id, row.id, token);
  };

  // ── realtime handlers ──────────────────────────────────────────────────────

  const handleMessageChange = async (convId: string, p: PostgresChange) => {
    const token = currentSessionScope();
    if (!token) return;
    const me = token.uid;
    if (p.eventType === "DELETE") {
      const id = p.old.id as string | undefined;
      if (id) purgeMessageEverywhere(convId, id, token);
      return;
    }
    const remote = p.new as unknown as RemoteMessageRow;
    const row = normalizeRemote(remote, me);
    if (!row) {
      purgeMessageEverywhere(convId, remote.id, token);
      return;
    }
    // v3: await hydration TRƯỚC decryptRow bên dưới — envelope fetch là điều
    // kiện decrypt được. v1/v2 fire-and-forget như cũ.
    if (m3V3ClientEnabled() && row.envelope_version === 3) {
      if (!isSessionScopeCurrent(token)) return;
      await hydrateV3Envelopes([row], me);
      if (!isSessionScopeCurrent(token)) return;
    }
    void cacheMessages([row]);
    bumpLastSeen(convId, row.created_at, row.id, token);
    void updateConvPreview(convId, row, token);

    const existing = (get().messages[convId] ?? []).find((m) => m.id === row.id);
    if (existing) {
      const patch: Partial<Msg> = { expires_at: row.expires_at };
      if (row.sender_id === me && existing.status !== "read") patch.status = "sent";
      if (row.deleted_at) {
        patch.deleted = true;
        patch.plaintext = null;
        patch.locked = false;
      } else if (row.edited_at && !existing.locked) {
        const fresh = await decryptRow(row, token);
        if (!fresh) {
          purgeMessageEverywhere(convId, row.id, token);
          return;
        }
        patch.plaintext = fresh.plaintext;
        patch.attachments = fresh.attachments;
        patch.edited = true;
      }
      if (Object.keys(patch).length) patchMsg(convId, row.id, patch, token);
      return;
    }

    const msg = await decryptRow(row, token);
    if (!msg) {
      purgeMessageEverywhere(convId, row.id, token);
      return;
    }
    if (!isSessionScopeCurrent(token)) return;
    if (msg.sender_id === me) msg.status = "sent";
    upsertMsgs(convId, [msg], token);

    if (msg.sender_id !== me) {
      const active =
        get().activeConvId === convId &&
        (typeof document === "undefined" ||
          document.visibilityState === "visible");
      if (active) void get().markRead(convId);
      else if (isSessionScopeCurrent(token)) {
        set((s) => ({
          unread: { ...s.unread, [convId]: (s.unread[convId] ?? 0) + 1 },
        }));
      }
    }
    recomputeUnread(convId, token);
  };

  const handleTyping = (convId: string, p: { user_id: string; typing: boolean }) => {
    const me = get().me;
    if (!me || p.user_id === me) return;
    set((s) => {
      const cur = { ...(s.typing[convId] ?? {}) };
      if (p.typing) cur[p.user_id] = Date.now() + TYPING_TTL_MS;
      else delete cur[p.user_id];
      return { typing: { ...s.typing, [convId]: cur } };
    });
    // prune sau TTL để store không giữ entry cũ
    const tk = `${convId}:${p.user_id}`;
    const old = typingTimers.get(tk);
    if (old) clearTimeout(old);
    if (p.typing) {
      typingTimers.set(
        tk,
        setTimeout(() => {
          typingTimers.delete(tk);
          set((s) => {
            const cur = { ...(s.typing[convId] ?? {}) };
            if (cur[p.user_id] <= Date.now()) {
              delete cur[p.user_id];
              return { typing: { ...s.typing, [convId]: cur } };
            }
            return {};
          });
        }, TYPING_TTL_MS + 100),
      );
    }
  };

  const handleReceipt = (convId: string, p: ReceiptEvent) => {
    if (!p?.user_id || !p?.last_read_at) return;
    applyReceipt(convId, p.user_id, p.last_read_at);
  };

  /** message_reactions changes — plaintext emoji (metadata, không sensitive). */
  const handleReactionChange = (p: PostgresChange) => {
    const row = (p.eventType === "DELETE" ? p.old : p.new) as {
      message_id?: string;
      user_id?: string;
      emoji?: string;
      conv_id?: string;
    };
    const msgId = row.message_id;
    if (!msgId) return;
    // INSERT/UPDATE payload có conv_id (0016) → route trực tiếp; DELETE chỉ
    // gửi PK (replica identity) → fallback quét messages map như cũ.
    const convId =
      row.conv_id ??
      Object.keys(get().messages).find((c) =>
        (get().messages[c] ?? []).some((m) => m.id === msgId),
      );
    if (!convId) return; // msg chưa load — resync sẽ fetch reactions cùng lúc
    const msgs = get().messages[convId] ?? [];
    const target = msgs.find((m) => m.id === msgId);
    if (!target) return;
    const cur = target.reactions ?? [];
    let next: MsgReaction[];
    if (p.eventType === "DELETE") {
      next = cur.filter((r) => r.by !== row.user_id);
    } else {
      const mine = cur.some((r) => r.by === row.user_id);
      next = mine
        ? cur.map((r) => (r.by === row.user_id ? { emoji: row.emoji!, by: r.by } : r))
        : [...cur, { emoji: row.emoji!, by: row.user_id! }];
    }
    patchMsg(convId, msgId, { reactions: next });
  };

  /** Fetch reactions cho batch message ids → gắn vào msgs đã load. */
  const fetchReactions = async (
    convId: string,
    msgIds: string[],
    token?: ChatSessionToken,
  ) => {
    const scope = token ?? currentSessionScope();
    if (!msgIds.length || !scope) return;
    const { data } = await getSupabase()
      .from("message_reactions")
      .select("message_id,user_id,emoji")
      .in("message_id", msgIds)
      .abortSignal(scope.signal);
    if (!data?.length || !isSessionScopeCurrent(scope)) return;
    const byMsg = new Map<string, MsgReaction[]>();
    for (const r of data as { message_id: string; user_id: string; emoji: string }[]) {
      const list = byMsg.get(r.message_id) ?? [];
      list.push({ emoji: r.emoji, by: r.user_id });
      byMsg.set(r.message_id, list);
    }
    if (!isSessionScopeCurrent(scope)) return;
    set((s) => {
      const msgs = s.messages[convId];
      if (!msgs) return {};
      return {
        messages: {
          ...s.messages,
          [convId]: msgs.map((m) =>
            byMsg.has(m.id) && !isMessageExpired(m.expires_at)
              ? { ...m, reactions: byMsg.get(m.id) }
              : m,
          ),
        },
      };
    });
  };

  /** Fetch pinned_messages của conv → pins map (id asc theo pinned_at). */
  const fetchPins = async (convId: string, token?: ChatSessionToken) => {
    const scope = token ?? currentSessionScope();
    if (!scope) return;
    const { data } = await getSupabase()
      .from("pinned_messages")
      .select("message_id,pinned_by,pinned_at")
      .eq("conversation_id", convId)
      .order("pinned_at", { ascending: true })
      .abortSignal(scope.signal);
    if (!data || !isSessionScopeCurrent(scope)) return;
    const pins = (data as PinnedMsg[]).filter(
      (pin) => !retiredMessageIds.has(pin.message_id),
    );
    set((s) => ({ pins: { ...s.pins, [convId]: pins } }));
  };

  /** Encrypt payload + enqueue (send pipeline tail — send/sendFiles/forward
   *  dùng chung). Throw → caller patch status 'queued'. */
  const deliverEncrypted = async (
    convId: string,
    id: string,
    payload: PlaintextPayload,
    messageType: string,
    createdAt: string,
    token?: ChatSessionToken,
  ) => {
    const me = get().me;
    const scope = token ?? currentSessionScope(me ?? undefined);
    if (!me || !scope) throw new Error("signed_out");

    // ── v3 fan-out (M3-PR3, internal flag) ──────────────────────────────────
    // Flag ON + runtime đủ điều kiện → encrypt per-device envelopes và enqueue
    // payload v3. Bất kỳ unavailable nào (no device keys, chưa migrate, session
    // establish fail) đều fallback v2 sender-key — không bao giờ chặn gửi tin.
    if (m3V3ClientEnabled() && isSessionScopeCurrent(scope)) {
      try {
        const serialized = JSON.stringify(
          typeof payload === "string" ? { text: payload } : payload,
        );
        const fanout = await prepareV3Fanout({
          convId,
          msgId: id,
          plaintextPayload: serialized,
          messageType,
          senderId: me,
        });
        if (!isSessionScopeCurrent(scope)) throw new Error("stale_chat_session");
        if (fanout.status === "ready") {
          // Own-copy vào encrypted local history (§10.5) — message keys của
          // chính mình cũng one-time, render lại sau reload phải qua store.
          // Storage fail không chặn send (history degradation, không mất tin).
          void storeLocalContent({
            userId: me,
            convId,
            messageId: id,
            createdAt,
            plaintextPayload: utf8ToBytes(serialized),
            messageType,
          }).catch(() => "no-key" as const);
          await enqueue({
            id,
            owner_uid: me,
            conv_id: convId,
            sender_id: me,
            ciphertext: "",
            iv: "",
            key_version: 0,
            message_type: messageType,
            created_at: createdAt,
            v3: {
              sender_device_id: fanout.senderDeviceId,
              envelopes: fanout.envelopes.map((row) => ({
                recipient_device_id: row.deviceId,
                envelope_hex: row.envelopeHex,
              })),
              audience_fingerprint: fanout.audienceFingerprint,
              destination_fingerprint: fanout.destinationFingerprint,
            },
          });
          if (isSessionScopeCurrent(scope)) void flush(me);
          return;
        }
      } catch (e) {
        if (e instanceof Error && e.message === "stale_chat_session") throw e;
        // fallthrough v2 — v3 failure không được chặn gửi tin
      }
    }

    const { key, keyVersion } = await mySenderKey(convId, scope);
    if (!isSessionScopeCurrent(scope)) throw new Error("stale_chat_session");
    const { ciphertext, iv } = await encryptMessage(
      key,
      payload,
      outgoingAAD(convId, id, me, keyVersion, messageType),
    );
    if (!isSessionScopeCurrent(scope)) throw new Error("stale_chat_session");
    pendingCipher.set(id, { ciphertext, iv, key_version: keyVersion });
    await enqueue({
      id,
      owner_uid: me,
      conv_id: convId,
      sender_id: me,
      ciphertext,
      iv,
      key_version: keyVersion,
      message_type: messageType,
      created_at: createdAt,
    });
    if (isSessionScopeCurrent(scope)) void flush(me);
  };

  /** Encrypt+upload từng file → descriptors + cache local blob URL (sender
   *  xem/nghe ngay, không re-download). */
  const uploadFiles = async (
    convId: string,
    msgId: string,
    files: OutFile[],
    token?: ChatSessionToken,
  ): Promise<MessageAttachment[]> => {
    const scope = token ?? currentSessionScope();
    if (!scope) throw new Error("stale_chat_session");
    const atts: MessageAttachment[] = [];
    for (const f of files) {
      const prep = await prepareImage(f.blob, f.name);
      if (!isSessionScopeCurrent(scope)) throw new Error("stale_chat_session");
      const blob = prep?.blob ?? f.blob;
      const att = await encryptAndUpload(
        convId,
        msgId,
        blob,
        prep?.name ?? f.name,
        prep?.mime ?? f.mime,
        prep?.thumb ?? undefined,
      );
      if (!isSessionScopeCurrent(scope)) throw new Error("stale_chat_session");
      if (f.duration_ms != null) att.duration_ms = f.duration_ms;
      atts.push(att);
      try {
        if (isSessionScopeCurrent(scope)) cacheAttachmentBlob(att.path, blob);
      } catch {
        /* URL.createObjectURL fail — không chặn send */
      }
    }
    return atts;
  };

  const attachmentKind = (mime: string): "image" | "audio" | "file" =>
    mime.startsWith("image/")
      ? "image"
      : mime.startsWith("audio/")
        ? "audio"
        : "file";

  // ── conv preview / list ────────────────────────────────────────────────────

  const updateConvPreview = async (
    convId: string,
    row: CachedMessage,
    token?: ChatSessionToken,
  ) => {
    const scope = token ?? currentSessionScope(row.owner_uid);
    if (!scope || isMessageExpired(row.expires_at)) return;
    let preview: string | null = null;
    let previewLocked = false;
    if (!row.deleted_at && useUnlockStore.getState().isUnlocked) {
      if (row.envelope_version === 3) {
        // v3 preview — cùng payload JSON shape như v2, failure → previewLocked.
        // Fallthrough xuống shared tail (reorder + Dexie cache) như v2.
        try {
          const plaintextJson = await decryptV3Message(row, row.owner_uid);
          const p = JSON.parse(plaintextJson) as PlaintextPayload;
          if (!isSessionScopeCurrent(scope) || isMessageExpired(row.expires_at)) return;
          preview =
            p.text ??
            (p.sticker
              ? "🏷️ Nhãn dán"
              : p.game
                ? gamePreviewText(p.game)
                : p.sys
                  ? sysPreviewText(row.sender_id, p.sys, convId)
                : p.attachments?.length
                  ? p.attachments[0].mime?.startsWith("audio/")
                    ? "🎤 Tin nhắn thoại"
                    : p.attachments[0].mime?.startsWith("image/")
                      ? "🖼️ Ảnh"
                      : "📎 Tệp đính kèm"
                  : null);
        } catch {
          if (!isSessionScopeCurrent(scope)) return;
          previewLocked = true;
        }
      } else try {
        const key = await senderKey(row.conv_id, row.sender_id, row.key_version);
        const p = await decryptMessage(key, row.ciphertext, row.iv, rowAAD(row));
        if (!isSessionScopeCurrent(scope) || isMessageExpired(row.expires_at)) return;
        preview =
          p.text ??
          (p.sticker
            ? "🏷️ Nhãn dán"
            : p.game
              ? gamePreviewText(p.game)
              : p.sys
                ? sysPreviewText(row.sender_id, p.sys, convId)
              : p.attachments?.length
                ? p.attachments[0].mime?.startsWith("audio/")
                  ? "🎤 Tin nhắn thoại"
                  : p.attachments[0].mime?.startsWith("image/")
                    ? "🖼️ Ảnh"
                    : "📎 Tệp đính kèm"
                : null);
      } catch {
        if (!isSessionScopeCurrent(scope)) return;
        previewLocked = true;
      }
    }
    if (!isSessionScopeCurrent(scope)) return;
    const patch = {
      last_message_at: row.created_at,
      previewMessageId: row.id,
      preview,
      previewLocked,
      previewSenderId: row.sender_id,
      previewIsFile: row.message_type === "file",
    };
    const convs = get().conversations;
    const idx = convs.findIndex((c) => c.id === convId);
    if (idx >= 0) {
      const next = [...convs];
      next[idx] = { ...next[idx], ...patch };
      next.sort((a, b) =>
        (b.last_message_at ?? "").localeCompare(a.last_message_at ?? ""),
      );
      set({ conversations: next });
    } else {
      void get().refreshConversations();
    }
    // Dexie preview giữ CIPHERTEXT
    void touchConvCache(convId, {
      owner_uid: scope.uid,
      last_message_at: row.created_at,
      last_message_id: row.id,
      last_sender_id: row.sender_id,
      last_ciphertext: row.ciphertext,
      last_iv: row.iv,
      last_key_version: row.key_version,
      last_message_type: row.message_type,
    });
  };

  const touchConvCache = async (
    convId: string,
    patch: Partial<CachedConversation>,
  ) => {
    try {
      await touchConversation(convId, {
        ...patch,
        updated_at: new Date().toISOString(),
      });
    } catch {
      // cache miss/IDB down — non-fatal
    }
  };

  const syncMembers = async (convId: string, token?: ChatSessionToken) => {
    const scope = token ?? currentSessionScope();
    if (!scope) return;
    const { data, error } = await getSupabase()
      .from("conversation_members")
      .select("user_id,last_read_at,role,nickname")
      .eq("conversation_id", convId)
      .abortSignal(scope.signal);
    if (error || !data || !isSessionScopeCurrent(scope)) return;
    const rows = data as unknown as Pick<
      ConversationMemberRow,
      "user_id" | "last_read_at" | "role" | "nickname"
    >[];
    const me = scope.uid;
    const meta: Record<string, { role: string; nickname: string | null }> = {};
    for (const r of rows) meta[r.user_id] = { role: r.role, nickname: r.nickname };
    const ids = rows.map((r) => r.user_id);
    set((s) => ({
      members: { ...s.members, [convId]: ids },
      memberMeta: { ...s.memberMeta, [convId]: meta },
      conversations: s.conversations.map((c) =>
        c.id === convId ? { ...c, memberIds: ids } : c,
      ),
    }));
    for (const r of rows) {
      if (r.user_id === me && r.last_read_at) {
        // server authoritative cho unread boundary của mình (cross-device)
        const cur = get().lastRead[convId] ?? "";
        if (r.last_read_at > cur) {
          set((s) => ({ lastRead: { ...s.lastRead, [convId]: r.last_read_at! } }));
        }
      } else if (r.last_read_at) {
        applyReceipt(convId, r.user_id, r.last_read_at, scope);
      }
    }
    recomputeUnread(convId, scope);
  };

  /** postgres_changes trên conversation_members của conv đang mở:
   *  - DELETE row của MÌNH → bị kick (conv_select chặn) → purge local.
   *  - INSERT row của mình → được add vào conv mới → refresh list.
   *  - còn lại (member khác join/leave/kick, nickname đổi) → syncMembers. */
  const handleMemberChange = async (convId: string, p: PostgresChange) => {
    const scope = currentSessionScope();
    if (!scope) return;
    if (p.eventType === "DELETE" && p.old.user_id === scope.uid) {
      purgeConvLocal(convId, scope.uid);
      return;
    }
    if (p.eventType === "INSERT" && p.new.user_id === scope.uid) {
      void get().refreshConversations();
      return;
    }
    void syncMembers(convId, scope);
  };

  /** Fetch tin mới + reconcile cache với server (DELETE/expiry/edit). Poll
   * incremental không chạy reconcile/fetch phụ khi cursor không có row mới. */
  const resyncConvNow = async (
    convId: string,
    mode: "full" | "incremental",
  ) => {
    const scope = currentSessionScope();
    if (!scope) return;
    await sweepExpiredForSession(scope);
    if (!isSessionScopeCurrent(scope)) return;
    const supabase = getSupabase();

    let cursor = lastSeenCursors.get(convId);
    if (!cursor) {
      const raw = await getOwnedMeta(scope.uid, `last_seen_cursor:${convId}`);
      if (!isSessionScopeCurrent(scope)) return;
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as Partial<MessageCursor>;
          if (typeof parsed.created_at === "string" && typeof parsed.id === "string") {
            cursor = { created_at: parsed.created_at, id: parsed.id };
          }
        } catch {
          // legacy/corrupt local cursor → fallback timestamp bên dưới
        }
      }
    }
    if (!cursor) {
      const legacyTs =
        get().lastSeen[convId] ??
        (await getOwnedMeta(scope.uid, `last_seen:${convId}`));
      if (!isSessionScopeCurrent(scope)) return;
      if (legacyTs) {
        // Cursor cũ chỉ có timestamp: id='' giữ lại mọi row cùng timestamp;
        // in-memory/Dexie dedupe bỏ row cũ rồi nâng lên tuple đầy đủ.
        const sameTsId = (get().messages[convId] ?? [])
          .filter((m) => m.created_at === legacyTs)
          .reduce((id, m) => (m.id > id ? m.id : id), "");
        cursor = { created_at: legacyTs, id: sameTsId };
      }
    }
    if (cursor) lastSeenCursors.set(convId, cursor);
    const hasLocal = (get().messages[convId] ?? []).length > 0;

    let rows: RemoteMessageRow[];
    if (cursor || hasLocal) {
      const q = supabase
        .from("messages")
        .select("*")
        .eq("conversation_id", convId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(PAGE * 2)
        .abortSignal(scope.signal);
      const { data, error } = cursor
        ? await q.or(messageCursorFilter(cursor))
        : await q;
      if (error || !isSessionScopeCurrent(scope)) return;
      rows = (data ?? []) as unknown as RemoteMessageRow[];
    } else {
      const { data, error } = await supabase
        .from("messages")
        .select("*")
        .eq("conversation_id", convId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(PAGE)
        .abortSignal(scope.signal);
      if (error || !isSessionScopeCurrent(scope)) return;
      rows = ((data ?? []) as unknown as RemoteMessageRow[]).reverse();
      if (rows.length < PAGE) {
        set((s) => ({ hasMoreMsgs: { ...s.hasMoreMsgs, [convId]: false } }));
      }
    }

    const afterRows = cursor
      ? rows.filter((row) =>
          isMessageAfterCursor(
            { created_at: row.created_at, id: row.id },
            cursor!,
          ),
        )
      : rows;
    const advanceCursor = () => {
      const newest = afterRows.reduce<MessageCursor | null>(
        (max, row) => {
          const next = { created_at: row.created_at, id: row.id };
          return !max || compareMessageCursor(next, max) > 0 ? next : max;
        },
        null,
      );
      if (newest) bumpLastSeen(convId, newest.created_at, newest.id, scope);
    };
    if (mode === "incremental" && afterRows.length === 0) return;

    const known = new Map((get().messages[convId] ?? []).map((m) => [m.id, m]));
    const freshRows = afterRows.filter((row) => {
      const current = known.get(row.id);
      if (!current) return true;
      // INSERT lặp không cần decrypt lại; UPDATE edit/delete/retention vẫn đi
      // qua pipeline để reconcile đúng ciphertext và expiry.
      return Boolean(
        row.edited_at ||
          row.deleted_at ||
          (current.expires_at ?? null) !== (row.expires_at ?? null),
      );
    });
    if (mode === "incremental" && freshRows.length === 0) {
      advanceCursor();
      return;
    }

    // Cursor không phát hiện hard DELETE hoặc expires_at của tin cũ. Chỉ full
    // resync mới đối chiếu toàn bộ id cache; poll idle không phát request phụ.
    const byId = new Map(freshRows.map((row) => [row.id, row] as const));
    if (mode === "full") {
      const localRows = await getCachedMessages(convId, MAX_CACHED_PER_CONV, scope.uid);
      if (!isSessionScopeCurrent(scope)) return;
      if (localRows.length) {
        const { data: existingData, error: existingError } = await supabase
          .from("messages")
          .select("*")
          .eq("conversation_id", convId)
          .in("id", localRows.map((row) => row.id))
          .abortSignal(scope.signal);
        if (!existingError && isSessionScopeCurrent(scope)) {
          const existing = new Map(
            ((existingData ?? []) as unknown as RemoteMessageRow[]).map(
              (row) => [row.id, row] as const,
            ),
          );
          for (const local of localRows) {
            const remote = existing.get(local.id);
            if (!remote || isMessageExpired(remote.expires_at)) {
              purgeMessageEverywhere(convId, local.id, scope);
            } else if (
              remote.edited_at !== local.edited_at ||
              remote.deleted_at !== local.deleted_at ||
              (remote.expires_at ?? null) !== local.expires_at
            ) {
              byId.set(remote.id, remote);
            }
          }
        }
      }
    }
    for (const remote of afterRows) {
      if (isMessageExpired(remote.expires_at)) {
        purgeMessageEverywhere(convId, remote.id, scope);
      }
    }

    const cached = normalizeRemoteRows([...byId.values()], scope.uid);
    if (cached.length) {
      if (m3V3ClientEnabled()) await hydrateV3Envelopes(cached, scope.uid);
      await cacheMessages(cached);
      const msgs = await decryptRows(cached, scope);
      upsertMsgs(convId, msgs, scope);
      void fetchReactions(convId, cached.map((r) => r.id), scope);
    }
    advanceCursor();
    if (isSessionScopeCurrent(scope)) {
      if (mode === "full") void syncMembers(convId, scope);
      recomputeUnread(convId, scope);
    }
  };

  const resyncConv = (
    convId: string,
    mode: "full" | "incremental" = "full",
  ): Promise<void> => {
    const existing = resyncInFlight.get(convId);
    if (existing) return existing;
    const task = resyncConvNow(convId, mode).finally(() => {
      if (resyncInFlight.get(convId) === task) resyncInFlight.delete(convId);
    });
    resyncInFlight.set(convId, task);
    return task;
  };

  const handleOutbox = (e: OutboxEvent) => {
    const { item } = e;
    const scope = currentSessionScope(item.owner_uid);
    if (!scope) return;
    if (e.type === "sent") {
      patchMsg(item.conv_id, item.id, { status: "sent", error: null }, scope);
      retryPayloads.delete(item.id);
      pendingCipher.delete(item.id);
      // notify members qua user:{id} channel — /chats list không subscribe
      // postgres_changes (scaling §1). Best-effort: fail → refetch on focus.
      const me = get().me;
      for (const uid2 of get().members[item.conv_id] ?? []) {
        if (uid2 !== me) {
          void broadcastToUser(uid2, EVT_NEW_MESSAGE, {
            conv_id: item.conv_id,
            sender_id: me,
          });
        }
      }
    } else {
      patchMsg(item.conv_id, item.id, { status: "queued", error: e.error }, scope);
    }
  };

  const startSessionWork = (scope: ChatSessionToken) => {
    stopOutbox();
    stopOutboxEvents?.();
    stopResumed?.();
    startOutbox(scope.uid);
    stopOutboxEvents = onOutboxEvent(handleOutbox);
    stopResumed = onResumed(() => {
      if (isSessionScopeCurrent(scope)) void resyncAll();
    });
    startLocalExpirySweep(async () => {
      if (isSessionScopeCurrent(scope)) await sweepExpiredForSession(scope);
    });
  };

  const resyncAll = async () => {
    const scope = currentSessionScope();
    if (!scope) return;
    void flush(scope.uid);
    await get().refreshConversations();
    if (!isSessionScopeCurrent(scope)) return;
    const active = get().activeConvId;
    if (active) await resyncConv(active);
  };

  const purgePlaintext = () => {
    searchGeneration.invalidate();
    searchCache.clear();
    keyCache.clear();
    myKeyCache.clear();
    retryPayloads.clear();
    pendingCipher.clear();
    pendingFiles.clear();
    dropAttachmentUrls();
    set({
      messages: {},
      conversations: get().conversations.map((c) => ({
        ...c,
        previewMessageId: null,
        preview: null,
        previewLocked: false,
        previewSenderId: null,
        previewIsFile: false,
      })),
      typing: {},
      pins: {},
      loadingOlder: {},
    });
  };

  /**
   * Re-decrypt 1 conv đã load khi locked — openConv chạy trước unlock (deep
   * link từ noti) nên mọi msg gắn locked:true. Dexie giữ ciphertext → giải
   * mã lại + upsert thay bubble. Giống đoạn Dexie của openConv (không đụng
   * channel/subscription).
   */
  const redecryptConv = async (convId: string) => {
    const scope = currentSessionScope();
    if (!scope) return;
    const [cachedRows, queuedRows] = await Promise.all([
      getCachedMessages(convId, PAGE, scope.uid),
      db.outbox
        .filter((item) => item.owner_uid === scope.uid && item.conv_id === convId)
        .toArray(),
    ]);
    if (!isSessionScopeCurrent(scope)) return;
    const msgs = await decryptRows(cachedRows, scope);
    const queuedMsgs: Msg[] = [];
    for (const o of queuedRows) {
      const msg = await decryptRow(
        {
          id: o.id,
          owner_uid: scope.uid,
          conv_id: o.conv_id,
          sender_id: o.sender_id,
          ciphertext: o.ciphertext,
          iv: o.iv,
          key_version: o.key_version,
          message_type: o.message_type,
          created_at: o.created_at,
          edited_at: null,
          deleted_at: null,
          expires_at: null,
        },
        scope,
      );
      if (msg) queuedMsgs.push({ ...msg, status: "queued", error: o.last_error });
    }
    upsertMsgs(convId, [...msgs, ...queuedMsgs], scope);
    reapplyConvReceipts(convId, scope);
  };

  /** Unlock transition → scope mới, rồi heal dữ liệu locked. */
  const onUnlocked = async () => {
    const me = get().me;
    if (!me) return;
    const scope = beginSessionScope(me);
    startSessionWork(scope);
    await get().refreshConversations();
    if (!isSessionScopeCurrent(scope)) return;
    await Promise.all(Object.keys(get().messages).map((c) => redecryptConv(c)));
    if (!isSessionScopeCurrent(scope)) return;
    const active = get().activeConvId;
    if (active) await resyncConv(active);
    if (isSessionScopeCurrent(scope)) void syncAudienceBackfill().catch(() => {});
  };

  const clearAccountState = () => {
    purgePlaintext();
    retiredMessageIds.clear();
    typingSentAt.clear();
    for (const timer of typingTimers.values()) clearTimeout(timer);
    for (const timer of typingStopTimers.values()) clearTimeout(timer);
    typingTimers.clear();
    typingStopTimers.clear();
    set({
      me: null,
      initDone: true,
      activeConvId: null,
      messages: {},
      conversations: [],
      convsLoaded: false,
      unread: {},
      lastRead: {},
      lastSeen: {},
      hasMoreMsgs: {},
      loadingOlder: {},
      members: {},
      memberMeta: {},
      typing: {},
      receipts: {},
      pins: {},
      searchTarget: null,
      profiles: {},
      myRole: null,
      sendReceipts: true,
      showPresence: true,
      sendTypingPref: true,
      blockedIds: {},
    });
  };

  // ── public actions ─────────────────────────────────────────────────────────

  return {
    me: null,
    initDone: false,
    activeConvId: null,
    messages: {},
    conversations: [],
    convsLoaded: false,
    unread: {},
    lastRead: {},
    lastSeen: {},
    hasMoreMsgs: {},
    loadingOlder: {},
    members: {},
    memberMeta: {},
    typing: {},
    receipts: {},
    pins: {},
    searchTarget: null,
    profiles: {},
    myRole: null,
    sendReceipts: true,
    showPresence: true,
    sendTypingPref: true,
    blockedIds: {},

    async init() {
      if (initStarted) return;
      initStarted = true;
      const attempt = ++initAttempt;
      try {
        const supabase = getSupabase();
        const { data } = await supabase.auth.getUser();
        if (attempt !== initAttempt) return;
        const me = data.user?.id ?? null;
        if (!me) {
          set({ me: null, initDone: true });
          initStarted = false;
          return;
        }
        if (get().me && get().me !== me) {
          disposeChatRuntime();
          dropAllChannels();
          clearAccountState();
        }
        set({ me, initDone: true });
        const scope = beginSessionScope(me);
        ensureConversationFocusListener();

        if (useUnlockStore.getState().isUnlocked) startSessionWork(scope);

        stopUserSubscription?.();
        stopUserSubscription = subscribeUser(me, {
          onNotify: (event, payload) => {
            if (event === EVT_NEW_MESSAGE && isSessionScopeCurrent(scope)) {
              void get().refreshConversations();
              return;
            }
            if (event === "profile.updated" && isSessionScopeCurrent(scope)) {
              const p = (payload ?? {}) as {
                user_id?: string;
                avatar_url?: string | null;
                avatar_emoji?: string | null;
                avatar_bg?: string | null;
              };
              const uid = p.user_id;
              if (!uid) return;
              set((s) => {
                const cur = s.profiles[uid];
                if (!cur) return {};
                return {
                  profiles: {
                    ...s.profiles,
                    [uid]: {
                      ...cur,
                      avatarUrl: p.avatar_url ?? null,
                      emoji: p.avatar_emoji ?? cur.emoji,
                      bg: p.avatar_bg ?? cur.bg,
                    },
                  },
                  conversations: s.conversations.map((c) =>
                    c.kind === "dm" && c.peerId === uid
                      ? { ...c, avatarUrl: p.avatar_url ?? null }
                      : c,
                  ),
                };
              });
            }
          },
        });

        stopContactRequests?.();
        stopContactRequests = subscribeContactRequests(`me:${me}`, (p) => {
          if (!isSessionScopeCurrent(scope)) return;
          void get().refreshConversations();
          if (p.eventType === "UPDATE" && p.new.status === "approved") {
            showToast("🎉 Ba mẹ đã duyệt — nhắn được rồi!");
          }
        });

        void Promise.all([
          supabase
            .from("family_members")
            .select("role")
            .eq("user_id", me)
            .abortSignal(scope.signal)
            .maybeSingle(),
          supabase
            .from("profiles")
            .select("send_read_receipts,show_presence,send_typing")
            .eq("id", me)
            .abortSignal(scope.signal)
            .maybeSingle(),
          supabase
            .from("user_blocks")
            .select("blocked_id")
            .eq("blocker_id", me)
            .abortSignal(scope.signal),
        ])
          .then(([fam, prof, blocks]) => {
            if (!isSessionScopeCurrent(scope)) return;
            const role = (fam.data?.role as MemberRole | undefined) ?? null;
            const blockedIds: Record<string, true> = {};
            for (const b of blocks.data ?? []) blockedIds[b.blocked_id] = true;
            set({
              myRole: role,
              sendReceipts: prof.data?.send_read_receipts ?? true,
              showPresence: prof.data?.show_presence ?? true,
              sendTypingPref: prof.data?.send_typing ?? true,
              blockedIds,
            });
          })
          .catch(() => {});

        stopUnlockSubscription?.();
        stopUnlockSubscription = useUnlockStore.subscribe((u, prev) => {
          if (!u.isUnlocked) {
            disposeSessionWork();
            purgePlaintext();
          } else if (!prev.isUnlocked) {
            void onUnlocked();
          }
        });
        stopAuthSubscription?.();
        const authListener = supabase.auth.onAuthStateChange((event, session) => {
          const nextUid = session?.user?.id ?? null;
          const accountChanged = Boolean(
            nextUid && get().me && nextUid !== get().me,
          );
          if (event === "SIGNED_OUT" || accountChanged) {
            initAttempt += 1;
            disposeChatRuntime();
            dropAllChannels();
            rtSetActiveConv(null);
            clearAccountState();
            initStarted = false;
            if (nextUid && event !== "SIGNED_OUT") void get().init();
          }
        });
        stopAuthSubscription = () => authListener.data.subscription.unsubscribe();

        if (useUnlockStore.getState().isUnlocked) {
          void syncAudienceBackfill().catch(() => {});
        }
        await get().refreshConversations();
      } catch {
        if (attempt === initAttempt) initStarted = false;
      }
    },

    async openConv(convId) {
      await get().init();
      const attempt = ++openConvAttempt;
      const scope = currentSessionScope();
      if (!scope) return;
      set({ activeConvId: convId });
      await sweepExpiredForSession(scope);
      if (!isSessionScopeCurrent(scope) || attempt !== openConvAttempt || get().activeConvId !== convId) return;

      const [cachedRows, queuedRows, localRead] = await Promise.all([
        getCachedMessages(convId, PAGE, scope.uid),
        db.outbox
          .filter((item) => item.owner_uid === scope.uid && item.conv_id === convId)
          .toArray(),
        getOwnedMeta(scope.uid, `last_read:${convId}`),
      ]);
      if (!isSessionScopeCurrent(scope) || attempt !== openConvAttempt || get().activeConvId !== convId) return;
      if (localRead) {
        set((s) => ({
          lastRead: {
            ...s.lastRead,
            [convId]: localRead > (s.lastRead[convId] ?? "") ? localRead : s.lastRead[convId],
          },
        }));
      }
      const msgs = await decryptRows(cachedRows, scope);
      const queuedMsgs: Msg[] = [];
      for (const o of queuedRows) {
        const msg = await decryptRow(
          {
            id: o.id,
            owner_uid: scope.uid,
            conv_id: o.conv_id,
            sender_id: o.sender_id,
            ciphertext: o.ciphertext,
            iv: o.iv,
            key_version: o.key_version,
            message_type: o.message_type,
            created_at: o.created_at,
            edited_at: null,
            deleted_at: null,
            expires_at: null,
          },
          scope,
        );
        if (msg) queuedMsgs.push({ ...msg, status: "queued", error: o.last_error });
      }
      if (!isSessionScopeCurrent(scope) || attempt !== openConvAttempt || get().activeConvId !== convId) return;
      upsertMsgs(convId, [...msgs, ...queuedMsgs], scope);
      reapplyConvReceipts(convId, scope);
      void fetchReactions(convId, cachedRows.map((r) => r.id), scope);
      recomputeUnread(convId, scope);

      rtSetActiveConv(convId, {
        onMessage: (p) => void handleMessageChange(convId, p),
        onReaction: (p) => {
          if (isSessionScopeCurrent(scope)) handleReactionChange(p);
        },
        onTyping: (p) => {
          if (isSessionScopeCurrent(scope)) handleTyping(convId, p);
        },
        onReceipt: (p) => {
          if (isSessionScopeCurrent(scope)) handleReceipt(convId, p);
        },
        onPin: () => void fetchPins(convId, scope),
        onMember: (p) => void handleMemberChange(convId, p),
        onCallSignal: (event, payload) => {
          if (isSessionScopeCurrent(scope)) routeCallSignal(convId, event, payload);
        },
        onSubscribed: () => {
          if (isSessionScopeCurrent(scope)) void resyncConv(convId);
        },
      });

      void fetchPins(convId, scope);
      await resyncConv(convId);
      if (!isSessionScopeCurrent(scope) || attempt !== openConvAttempt || get().activeConvId !== convId) return;
      void get().markRead(convId);
      startResyncFallback(convId, async () => {
        if (isSessionScopeCurrent(scope) && get().activeConvId === convId) {
          await resyncConv(convId, "incremental");
        }
      });
    },

    closeConv() {
      openConvAttempt += 1;
      stopResyncFallback();
      rtSetActiveConv(null);
      set({ activeConvId: null });
    },

    async loadOlderMessages(convId) {
      const scope = currentSessionScope();
      if (!scope) return 0;
      const cur = get().messages[convId] ?? [];
      // oldest timestamp đang load — cursor lùi lịch sử
      const oldest = cur.reduce(
        (m, x) => (x.created_at < m ? x.created_at : m),
        cur[0]?.created_at ?? "",
      );
      if (
        !oldest ||
        get().hasMoreMsgs[convId] === false ||
        get().loadingOlder[convId]
      ) {
        return 0;
      }
      set((s) => ({
        loadingOlder: { ...s.loadingOlder, [convId]: true },
      }));
      try {
        // 1) Dexie trước — tin cũ đã cache (instant, offline được)
        let rows = await getCachedMessagesBefore(convId, oldest, PAGE, scope.uid);
        if (!isSessionScopeCurrent(scope)) return 0;
        if (rows.length < PAGE) {
          const supabase = getSupabase();
          const { data, error } = await supabase
            .from("messages")
            .select("*")
            .eq("conversation_id", convId)
            .lt("created_at", oldest)
            .order("created_at", { ascending: false })
            .limit(PAGE)
            .abortSignal(scope.signal);
          if (!isSessionScopeCurrent(scope)) return 0;
          if (!error && data && data.length > 0) {
            const remote = normalizeRemoteRows(
              data as unknown as RemoteMessageRow[],
              scope.uid,
            );
            void cacheMessages(remote);
            const seen = new Set(rows.map((r) => r.id));
            rows = [...remote, ...rows.filter((r) => !seen.has(r.id))].sort(
              (a, b) => a.created_at.localeCompare(b.created_at),
            );
          }
          if (error || (data ?? []).length < PAGE) {
            set((s) => ({
              hasMoreMsgs: { ...s.hasMoreMsgs, [convId]: false },
            }));
          }
        }
        if (rows.length === 0) return 0;
        const msgs = await decryptRows(rows, scope);
        upsertMsgs(convId, msgs, scope);
        reapplyConvReceipts(convId, scope);
        void fetchReactions(convId, rows.map((r) => r.id), scope);
        return msgs.length;
      } finally {
        if (isSessionScopeCurrent(scope)) {
          set((s) => ({
            loadingOlder: { ...s.loadingOlder, [convId]: false },
          }));
        }
      }
    },

    setSearchTarget(convId) {
      set({ searchTarget: convId });
    },

    send(convId, text, replyTo) {
      const me = get().me;
      const body = text.trim();
      const scope = currentSessionScope(me ?? undefined);
      if (!me || !scope || !convId || !body) return;
      const id = uid();
      const now = new Date().toISOString();
      upsertMsgs(convId, [
        {
          id,
          conv_id: convId,
          sender_id: me,
          plaintext: body,
          status: "sending",
          created_at: now,
          reply_to: replyTo ?? null,
          locked: false,
        },
      ], scope);
      retryPayloads.set(id, { text: body, reply_to: replyTo ?? null });
      get().sendStopTyping(convId);

      void (async () => {
        try {
          // ensureMySenderKey: lazy-create + wrap audience lúc first-send
          const { key, keyVersion } = await mySenderKey(convId, scope);
          if (!isSessionScopeCurrent(scope)) return;
          const { ciphertext, iv } = await encryptMessage(
            key,
            {
              text: body,
              reply_to: replyTo ?? undefined,
            },
            outgoingAAD(convId, id, me, keyVersion, "text"),
          );
          if (!isSessionScopeCurrent(scope)) return;
          pendingCipher.set(id, { ciphertext, iv, key_version: keyVersion });
          await enqueue({
            id,
            owner_uid: me,
            conv_id: convId,
            sender_id: me,
            ciphertext,
            iv,
            key_version: keyVersion,
            message_type: "text",
            created_at: now,
          });
          if (isSessionScopeCurrent(scope)) void flush(me);
        } catch (e) {
          // crypto chưa sẵn sàng (A2 pending / bị lock) hoặc IDB fail —
          // giữ 'queued', plaintext trong retryPayloads → resend() sau.
          patchMsg(convId, id, {
            status: "queued",
            error: e instanceof Error ? e.message : String(e),
          }, scope);
        }
      })();
    },

    sendFiles(convId, files, replyTo, caption) {
      const me = get().me;
      const scope = currentSessionScope(me ?? undefined);
      if (!me || !scope || !convId || !files.length) return;
      const id = uid();
      const now = new Date().toISOString();
      const first = files[0];
      upsertMsgs(convId, [
        {
          id,
          conv_id: convId,
          sender_id: me,
          plaintext: caption?.trim() ?? "",
          status: "sending",
          created_at: now,
          reply_to: replyTo ?? null,
          locked: false,
          attachment: {
            kind: attachmentKind(first.mime),
            name: first.name,
            size: String(first.blob.size),
            duration_ms: first.duration_ms,
          },
        },
      ], scope);
      pendingFiles.set(id, files);
      get().sendStopTyping(convId);
      void (async () => {
        try {
          const atts = await uploadFiles(convId, id, files, scope);
          await deliverEncrypted(
            convId,
            id,
            {
              text: caption?.trim() || undefined,
              attachments: atts,
              reply_to: replyTo ?? undefined,
            },
            "file",
            now,
            scope,
          );
          if (!isSessionScopeCurrent(scope)) return;
          pendingFiles.delete(id);
          patchMsg(convId, id, { attachments: atts }, scope);
        } catch (e) {
          patchMsg(convId, id, {
            status: "queued",
            error: e instanceof Error ? e.message : String(e),
          }, scope);
        }
      })();
    },

    sendSticker(convId, sticker) {
      const me = get().me;
      const scope = currentSessionScope(me ?? undefined);
      if (!me || !scope || !convId || !sticker?.id) return;
      const id = uid();
      const now = new Date().toISOString();
      upsertMsgs(convId, [
        {
          id,
          conv_id: convId,
          sender_id: me,
          plaintext: "",
          status: "sending",
          created_at: now,
          locked: false,
          sticker,
        },
      ], scope);
      retryPayloads.set(id, { sticker, reply_to: null });
      get().sendStopTyping(convId);
      void (async () => {
        try {
          await deliverEncrypted(convId, id, { sticker }, "text", now, scope);
        } catch (e) {
          patchMsg(convId, id, {
            status: "queued",
            error: e instanceof Error ? e.message : String(e),
          }, scope);
        }
      })();
    },

    sendGameMessage(convId, game) {
      const me = get().me;
      const scope = currentSessionScope(me ?? undefined);
      if (!me || !scope || !convId || !game?.type) return;
      const id = uid();
      const now = new Date().toISOString();
      upsertMsgs(convId, [
        {
          id,
          conv_id: convId,
          sender_id: me,
          plaintext: "",
          status: "sending",
          created_at: now,
          locked: false,
          message_type: "game",
          game,
        },
      ], scope);
      retryPayloads.set(id, { game, reply_to: null });
      void (async () => {
        try {
          await deliverEncrypted(convId, id, { game }, "game", now, scope);
        } catch (e) {
          patchMsg(convId, id, {
            status: "queued",
            error: e instanceof Error ? e.message : String(e),
          }, scope);
        }
      })();
    },

    sendAttachments(convId, attachments, opts) {
      const me = get().me;
      const scope = currentSessionScope(me ?? undefined);
      if (!me || !scope || !convId || !attachments.length) return;
      const id = uid();
      const now = new Date().toISOString();
      const first = attachments[0];
      upsertMsgs(convId, [
        {
          id,
          conv_id: convId,
          sender_id: me,
          plaintext: opts?.caption?.trim() ?? "",
          status: "sending",
          created_at: now,
          reply_to: opts?.replyTo ?? null,
          locked: false,
          fwd: Boolean(opts?.fwd),
          attachment: {
            kind: attachmentKind(first.mime),
            name: first.name,
            size: String(first.size),
            duration_ms: first.duration_ms,
          },
          attachments,
        },
      ], scope);
      void (async () => {
        try {
          await deliverEncrypted(
            convId,
            id,
            {
              text: opts?.caption?.trim() || undefined,
              attachments,
              reply_to: opts?.replyTo ?? undefined,
              fwd: opts?.fwd || undefined,
            },
            "file",
            now,
            scope,
          );
        } catch (e) {
          patchMsg(convId, id, {
            status: "queued",
            error: e instanceof Error ? e.message : String(e),
          }, scope);
        }
      })();
    },

    resend(convId, msgId) {
      const me = get().me;
      const scope = currentSessionScope(me ?? undefined);
      const msg = (get().messages[convId] ?? []).find((m) => m.id === msgId);
      if (!me || !scope || !msg) return;
      patchMsg(convId, msgId, { status: "sending", error: null }, scope);
      void (async () => {
        // Item còn trong outbox → đánh thức, trừ ciphertext đã bị chặn vì
        // stale version: xoá nó để re-encrypt bằng key/AAD version hiện tại.
        let cipher = pendingCipher.get(msgId);
        try {
          const queued =
            typeof indexedDB !== "undefined"
              ? await db.outbox
                  .filter((i) => i.id === msgId && i.owner_uid === me)
                  .first()
              : undefined;
          if (!isSessionScopeCurrent(scope)) return;
          if (queued && queued.last_error !== STALE_SENDER_KEY_ERROR) {
            await resendQueued(msgId, me);
            return;
          }
          if (queued) {
            await db.outbox
              .filter((i) => i.id === msgId && i.owner_uid === me)
              .delete();
            pendingCipher.delete(msgId);
            cipher = undefined;
          }
        } catch {
          // IDB fail → rơi xuống re-encrypt path
        }
        if (!isSessionScopeCurrent(scope)) return;
        try {
          // đã encrypt sẵn → chỉ re-enqueue ciphertext
          let ct = cipher;
          if (!ct) {
            // file-msg: upload fail trước khi enqueue → blob còn trong
            // pendingFiles → chạy lại pipeline upload+encrypt
            const files = pendingFiles.get(msgId);
            if (files) {
              const atts = await uploadFiles(convId, msgId, files, scope);
              await deliverEncrypted(
                convId,
                msgId,
                {
                  text: msg.plaintext || undefined,
                  attachments: atts,
                  reply_to: msg.reply_to ?? undefined,
                  fwd: msg.fwd || undefined,
                },
                msg.message_type ?? "file",
                msg.created_at,
                scope,
              );
              if (!isSessionScopeCurrent(scope)) return;
              pendingFiles.delete(msgId);
              patchMsg(convId, msgId, { attachments: atts }, scope);
              return;
            }
            const payload = retryPayloads.get(msgId) ?? {
              text: msg.plaintext ?? undefined,
              reply_to: msg.reply_to ?? null,
              sticker: msg.sticker,
              game: msg.game,
            };
            if (
              payload.text === undefined &&
              !payload.sticker &&
              !payload.game &&
              !msg.attachments?.length
            ) {
              return;
            }
            const { key, keyVersion } = await mySenderKey(convId, scope);
            if (!isSessionScopeCurrent(scope)) return;
            const { ciphertext, iv } = await encryptMessage(
              key,
              {
                text: payload.text,
                reply_to: payload.reply_to ?? undefined,
                sticker: payload.sticker,
                game: payload.game,
                attachments: msg.attachments,
                fwd: msg.fwd || undefined,
              },
              outgoingAAD(
                convId,
                msgId,
                me,
                keyVersion,
                msg.message_type ?? "text",
              ),
            );
            if (!isSessionScopeCurrent(scope)) return;
            ct = { ciphertext, iv, key_version: keyVersion };
            pendingCipher.set(msgId, ct);
          }
          await enqueue({
            id: msgId,
            owner_uid: me,
            conv_id: convId,
            sender_id: me,
            ciphertext: ct.ciphertext,
            iv: ct.iv,
            key_version: ct.key_version,
            message_type: msg.message_type ?? "text",
            created_at: msg.created_at,
          });
          if (isSessionScopeCurrent(scope)) void flush(me);
        } catch (e) {
          patchMsg(convId, msgId, {
            status: "queued",
            error: e instanceof Error ? e.message : String(e),
          }, scope);
        }
      })();
    },

    sendTyping(convId) {
      const me = get().me;
      if (!me || !convId) return;
      // Pref (profiles.send_typing) tắt → không broadcast. 1 chiều — vẫn nhận
      // typing của người khác. Stop-typing không cần gửi vì typingSentAt rỗng
      // (sendStopTyping guard ở has(convId)).
      if (!get().sendTypingPref) return;
      const last = typingSentAt.get(convId) ?? 0;
      const nowTs = Date.now();
      if (nowTs - last < TYPING_THROTTLE_MS) {
        // vẫn trong throttle — nhưng gia hạn idle-stop timer
        scheduleTypingStop(convId);
        return;
      }
      typingSentAt.set(convId, nowTs);
      void broadcastToConv(convId, EVT_TYPING, { user_id: me, typing: true });
      // idle 3s → auto gửi typing:false (scaling §2)
      scheduleTypingStop(convId);
    },

    sendStopTyping(convId) {
      const me = get().me;
      if (!me || !typingSentAt.has(convId)) return;
      typingSentAt.delete(convId);
      const t = typingStopTimers.get(convId);
      if (t) {
        clearTimeout(t);
        typingStopTimers.delete(convId);
      }
      void broadcastToConv(convId, EVT_TYPING, { user_id: me, typing: false });
    },

    async markRead(convId) {
      const me = get().me;
      const scope = currentSessionScope(me ?? undefined);
      if (!me || !scope || !convId) return;
      const marker = newestMessageMarker(get().messages[convId] ?? []);
      if (!marker || markReadMarkers.get(convId) === marker) return;
      const newestTs = marker.slice(0, marker.indexOf("\u0000"));
      const cur = get().lastRead[convId] ?? "";
      // Sau restart, marker memory trống nhưng last_read persisted đã phủ
      // newest thật → không RPC lại. Marker mới (tin mới) luôn được xử lý.
      if (
        !markReadMarkers.has(convId) &&
        newestTs <= cur &&
        (get().unread[convId] ?? 0) === 0
      ) {
        markReadMarkers.set(convId, marker);
        return;
      }
      markReadMarkers.set(convId, marker); // chặn concurrent call trước side effect
      const nowValue = new Date().toISOString();
      const now = nowValue > cur ? nowValue : cur;
      set((s) => ({
        lastRead: { ...s.lastRead, [convId]: now },
        unread: { ...s.unread, [convId]: 0 },
        // Badge ở list render từ ConvSummary.unread — zero luôn để thoát conv
        // không hiện số cũ (refresh có thể chưa chạy vì SPA nav không phát focus).
        conversations: s.conversations.map((c) =>
          c.id === convId ? { ...c, unread: 0 } : c,
        ),
      }));
      void setOwnedMeta(me, `last_read:${convId}`, now);
      // Receipt outbound chỉ khi được phép: child luôn gửi (giám sát — không
      // có quyền tắt), adult theo pref send_read_receipts. Local bookkeeping
      // (lastRead/unread) vẫn chạy — đó là state của chính mình.
      const maySend = get().myRole === "child" ? true : get().sendReceipts;
      if (!maySend) return;
      // receipt = broadcast only, KHÔNG ghi DB per-msg (scaling §2);
      // last_read_at trên member row = fallback cross-device (1 update gom).
      void broadcastToConv(convId, EVT_RECEIPT, {
        user_id: me,
        last_read_at: now,
      });
      try {
        // RPC security-definer: conversation_members cố ý không có UPDATE
        // policy (0010) — direct update bị RLS nuốt lặng lẽ.
        await getSupabase().rpc("set_conv_last_read", { p_conv: convId }).abortSignal(scope.signal);
      } catch {
        // offline — local meta đã ghi, server sync lần markRead sau
      }
    },

    /** Chặn user — insert user_blocks. RLS cấm con block parent mình. */
    async blockUser(userId) {
      const me = get().me;
      if (!me || userId === me || get().blockedIds[userId]) return false;
      const { error } = await getSupabase()
        .from("user_blocks")
        .insert({ blocker_id: me, blocked_id: userId });
      if (error) return false; // vd con block parent → RLS deny
      set((s) => ({ blockedIds: { ...s.blockedIds, [userId]: true } }));
      return true;
    },

    async unblockUser(userId) {
      const me = get().me;
      if (!me || !get().blockedIds[userId]) return false;
      const { error } = await getSupabase()
        .from("user_blocks")
        .delete()
        .eq("blocker_id", me)
        .eq("blocked_id", userId);
      if (error) return false;
      set((s) => {
        const next = { ...s.blockedIds };
        delete next[userId];
        return { blockedIds: next };
      });
      return true;
    },

    /** Toggle 'đã xem' — child bị gate ở UI; persist profiles. */
    async setSendReceipts(v) {
      const me = get().me;
      if (!me || get().myRole === "child") return;
      set({ sendReceipts: v });
      try {
        await getSupabase()
          .from("profiles")
          .update({ send_read_receipts: v })
          .eq("id", me);
      } catch {
        /* offline — optimistic giữ, next init đọc lại server truth */
      }
    },

    async refreshConversations() {
      if (!currentSessionScope()) return;
      const run = async () => {
      const me = get().me;
      const scope = currentSessionScope(me ?? undefined);
      if (!me || !scope) return;
      const supabase = getSupabase();

      // Dexie fallback trước — cold start instant
      if (!get().convsLoaded) {
        const cached = await getCachedConversations(me);
        if (!isSessionScopeCurrent(scope)) return;
        if (cached.length) {
          set({
            conversations: cached.map((c) => ({
              id: c.id,
              kind: c.type,
              type: c.type,
              name: c.name ?? "…",
              emoji: c.emoji ?? "💬",
              bg: c.bg ?? c.theme_color ?? "sky",
              avatarUrl: c.avatar_url,
              theme: c.theme_color,
              memberIds: c.member_ids,
              peerId: c.peer_id ?? undefined,
              last_message_at: c.last_message_at,
              previewMessageId: c.last_message_id,
              preview: null,
              previewLocked: Boolean(c.last_ciphertext), // decrypt sau khi có key
              previewSenderId: c.last_sender_id,
              previewIsFile: c.last_message_type === "file",
              muted: c.muted ?? false,
              approvalPending: c.approval_pending ?? false,
              unread: get().unread[c.id] ?? 0,
            })),
          });
        }
      }

      const { data, error } = await supabase
        .from("conversations")
        .select("*,conversation_members!inner(user_id,last_read_at,muted)")
        .eq("conversation_members.user_id", me)
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .abortSignal(scope.signal);
      if (!isSessionScopeCurrent(scope)) return;
      if (error || !data) {
        set({ convsLoaded: true }); // offline → xài cache
        return;
      }

      type ConvEmbed = ConversationRow & {
        conversation_members: Pick<
          ConversationMemberRow,
          "user_id" | "last_read_at" | "muted"
        >[];
      };
      const convs = data as unknown as ConvEmbed[];
      const ids = convs.map((c) => c.id);

      // members của mọi conv + profiles — resolve name/emoji/bg + memberIds
      const { data: memberRows } = ids.length
        ? await supabase
            .from("conversation_members")
            .select("conversation_id,user_id,last_read_at,role,nickname")
            .in("conversation_id", ids)
            .abortSignal(scope.signal)
        : { data: [] };
      if (!isSessionScopeCurrent(scope)) return;
      const memberRowsTyped = (memberRows ?? []) as unknown as Pick<
        ConversationMemberRow,
        "conversation_id" | "user_id" | "last_read_at" | "role" | "nickname"
      >[];
      const membersByConv = new Map<string, string[]>();
      const metaByConv = new Map<
        string,
        Record<string, { role: string; nickname: string | null }>
      >();
      const allUserIds = new Set<string>();
      for (const r of memberRowsTyped) {
        const list = membersByConv.get(r.conversation_id) ?? [];
        list.push(r.user_id);
        membersByConv.set(r.conversation_id, list);
        const mMeta = metaByConv.get(r.conversation_id) ?? {};
        mMeta[r.user_id] = { role: r.role, nickname: r.nickname };
        metaByConv.set(r.conversation_id, mMeta);
        allUserIds.add(r.user_id);
      }
      // hydrate receipts mọi conv từ server (list screen không mở conv) —
      // merge max với in-memory (broadcast client-clock có thể mới hơn server).
      const receiptUpdates: Record<string, Record<string, string>> = {};
      for (const r of memberRowsTyped) {
        if (r.user_id === me || !r.last_read_at) continue;
        (receiptUpdates[r.conversation_id] ??= {})[r.user_id] = r.last_read_at;
      }
      const missing = [...allUserIds].filter((u) => !get().profiles[u]);
      if (missing.length) {
        const { data: profs } = await supabase
          .from("profiles")
           .select("id,username,display_name,avatar_emoji,avatar_bg,avatar_url")
           .in("id", missing)
           .abortSignal(scope.signal);
        if (!isSessionScopeCurrent(scope)) return;
        const add: ChatState["profiles"] = {};
        for (const p of (profs ?? []) as unknown as {
          id: string;
          username: string;
          display_name: string | null;
          avatar_emoji: string | null;
          avatar_bg: string | null;
          avatar_url: string | null;
        }[]) {
          add[p.id] = {
            username: p.username,
            name: p.display_name || p.username,
            emoji: p.avatar_emoji ?? "🙂",
            bg: p.avatar_bg ?? "sky",
            avatarUrl: p.avatar_url ?? null,
          };
        }
        if (isSessionScopeCurrent(scope)) {
          set((s) => ({ profiles: { ...s.profiles, ...add } }));
        }
      }
      const profiles = get().profiles;

      // last message mỗi conv — 1 query gom, tránh N+1 (TODO: RPC
      // get_my_conversations() khi A3 thêm — scaling §3)
      const latestByConv = new Map<string, RemoteMessageRow>();
      const fetchedByConv = new Map<string, RemoteMessageRow[]>();
      if (ids.length) {
        const { data: mrows } = await supabase
          .from("messages")
          .select(
            "id,conversation_id,sender_id,ciphertext,iv,key_version,message_type,created_at,edited_at,deleted_at,expires_at",
          )
          .in("conversation_id", ids)
          .order("created_at", { ascending: false })
          .limit(300)
          .abortSignal(scope.signal);
        if (!isSessionScopeCurrent(scope)) return;
        for (const r of (mrows ?? []) as unknown as RemoteMessageRow[]) {
          if (isMessageExpired(r.expires_at)) continue;
          const list = fetchedByConv.get(r.conversation_id) ?? [];
          list.push(r);
          fetchedByConv.set(r.conversation_id, list);
          if (!latestByConv.has(r.conversation_id))
            latestByConv.set(r.conversation_id, r);
        }
      }

      // decrypt preview tin cuối mỗi conv
      const summaries = await Promise.all(
        convs.map(async (c) => {
          const memberIds = membersByConv.get(c.id) ?? [];
          const kind: "dm" | "group" = c.type === "group" ? "group" : "dm";
          const peerId =
            kind === "dm" ? memberIds.find((u) => u !== me) : undefined;
          const peer = peerId ? profiles[peerId] : undefined;
          const myMember = c.conversation_members.find(
            (m: { user_id: string; last_read_at: string | null }) =>
              m.user_id === me,
          );
          // Boundary merged: local lastRead (markRead offline/chưa sync RPC)
          // mới hơn thì thắng — nhất quán với merge lastRead ở dưới.
          const serverRead = myMember?.last_read_at ?? "";
          const localRead = get().lastRead[c.id] ?? "";
          const myRead = serverRead > localRead ? serverRead : localRead;
          const last = latestByConv.get(c.id);
          let preview: string | null = null;
          let previewLocked = Boolean(
            last && !last.deleted_at && !useUnlockStore.getState().isUnlocked,
          );
          if (
            last &&
            !last.deleted_at &&
            useUnlockStore.getState().isUnlocked
          ) {
            try {
              const key = await senderKey(c.id, last.sender_id, last.key_version);
              const cachedLast = normalizeRemote(last, me);
              if (!cachedLast) throw new Error("expired_preview");
              const p = await decryptMessage(
                key,
                byteaToWire(last.ciphertext),
                byteaToWire(last.iv),
                rowAAD(cachedLast),
              );
              if (!isSessionScopeCurrent(scope) || isMessageExpired(last.expires_at)) {
                throw new Error("stale_or_expired_preview");
              }
              preview =
                p.text ??
                (p.sticker
                  ? "🏷️ Nhãn dán"
                  : p.game
                    ? gamePreviewText(p.game)
                    : p.sys
                      ? sysPreviewText(last.sender_id, p.sys, c.id)
                    : p.attachments?.length
                      ? p.attachments[0].mime?.startsWith("audio/")
                        ? "🎤 Tin nhắn thoại"
                        : p.attachments[0].mime?.startsWith("image/")
                          ? "🖼️ Ảnh"
                          : "📎 Tệp đính kèm"
                      : null);
            } catch {
              if (isSessionScopeCurrent(scope)) previewLocked = true;
            }
          }
          // unread = tin của người khác sau last_read_at (trong window fetch;
          // TODO: A3 unread_counts view → count chính xác ngoài window)
          const unread = (fetchedByConv.get(c.id) ?? []).filter(
            (m) =>
              m.sender_id !== me && !m.deleted_at && m.created_at > myRead,
          ).length;
          return {
            id: c.id,
            kind,
            type: kind,
            name:
              kind === "group"
                ? (c.name ?? "Nhóm")
                : (peer?.name ?? c.name ?? "…"), // pending dm: peer denormalized vào conv.name
            emoji:
              kind === "group"
                ? (c.avatar_emoji ?? "👥")
                : (peer?.emoji ?? c.avatar_emoji ?? "🙂"),
            bg:
              kind === "group"
                ? c.theme_color
                : (peer?.bg ?? c.theme_color),
            avatarUrl:
              kind === "group"
                ? (c.avatar_url ?? null)
                : (peer?.avatarUrl ?? c.avatar_url ?? null),
            theme: c.theme_color,
            memberIds,
            peerId,
            approvalPending: c.approval_pending,
            last_message_at:
              last?.created_at ?? c.last_message_at ?? null,
            previewMessageId: last?.id ?? null,
            preview,
            previewLocked,
            previewSenderId: last?.sender_id ?? null,
            previewIsFile: last?.message_type === "file",
            muted: myMember?.muted ?? false,
            unread,
          } satisfies ConvSummary;
        }),
      );

      summaries.sort((a, b) =>
        (b.last_message_at ?? "").localeCompare(a.last_message_at ?? ""),
      );
      const unreadMap: Record<string, number> = {};
      const readMap: Record<string, string> = {};
      const membersMap: Record<string, string[]> = {};
      const metaMap: ChatState["memberMeta"] = {};
      for (const c of convs) {
        const myRead =
          c.conversation_members.find(
            (m: { user_id: string; last_read_at: string | null }) =>
              m.user_id === me,
          )?.last_read_at ?? "";
        if (myRead) readMap[c.id] = myRead;
        membersMap[c.id] = membersByConv.get(c.id) ?? [];
        const mm = metaByConv.get(c.id);
        if (mm) metaMap[c.id] = mm;
      }
      summaries.forEach((s) => (unreadMap[s.id] = s.unread));
      const prevReceipts = get().receipts;
      const mergedReceipts = { ...prevReceipts };
      for (const [cid, readers] of Object.entries(receiptUpdates)) {
        const cur = { ...(mergedReceipts[cid] ?? {}) };
        for (const [uid, ts] of Object.entries(readers)) {
          if (!cur[uid] || ts > cur[uid]) cur[uid] = ts;
        }
        mergedReceipts[cid] = cur;
      }
      if (!isSessionScopeCurrent(scope)) return;
      const remoteIds = new Set(ids);
      for (const old of get().conversations) {
        if (!remoteIds.has(old.id)) purgeConvLocal(old.id, me);
      }
      set((s) => ({
        conversations: summaries,
        convsLoaded: true,
        unread: { ...s.unread, ...unreadMap },
        lastRead: { ...readMap, ...s.lastRead }, // local mới hơn thắng
        members: { ...s.members, ...membersMap },
        memberMeta: { ...s.memberMeta, ...metaMap },
        receipts: mergedReceipts,
      }));

      // persist conv cache — ciphertext preview only
      void cacheConversations(
        summaries.map((s2) => {
          const last = latestByConv.get(s2.id);
          return {
            id: s2.id,
            owner_uid: me,
            type: s2.kind,
            name: s2.name,
            emoji: s2.emoji,
            bg: s2.bg,
            avatar_url: s2.avatarUrl ?? null,
            theme_color: s2.theme,
            member_ids: s2.memberIds,
            peer_id: s2.peerId ?? null,
            last_message_at: s2.last_message_at,
            last_message_id: last?.id ?? null,
            last_sender_id: last?.sender_id ?? null,
            last_ciphertext: last ? byteaToWire(last.ciphertext) : null,
            last_iv: last ? byteaToWire(last.iv) : null,
            last_key_version: last?.key_version ?? null,
            last_message_type: last?.message_type ?? null,
            my_last_read_at: readMap[s2.id] ?? null,
            muted: s2.muted ?? false,
            approval_pending: s2.approvalPending ?? false,
            updated_at: new Date().toISOString(),
          } satisfies CachedConversation;
        }),
        me,
      );
      };
      conversationRefreshScheduler ??= new CoalescedSingleFlight(run, 300);
      return conversationRefreshScheduler.request();
    },
  };
});

// ── useMessages — FROZEN CONTRACT (A1): { messages, send, sendTyping, markRead }

/**
 * Hook chính cho màn chat — init Dexie → render instant → subscribe conv
 * channel → fetch tin mới → merge → markRead. Unmount → unsubscribe (chỉ
 * active conv được subscribe).
 * `send(text, replyTo?)` — replyTo = message id (positional, khớp mock).
 */
export function useMessages(convId: string): {
  messages: Msg[];
  send: (text: string, replyTo?: ReplyTo) => void;
  sendTyping: () => void;
  markRead: () => void;
} {
  const messages = useChatStore((s) => s.messages[convId] ?? EMPTY_MSGS);

  useEffect(() => {
    if (!convId) return;
    void useChatStore.getState().openConv(convId);
    return () => useChatStore.getState().closeConv();
  }, [convId]);

  const send = useCallback(
    (text: string, replyTo?: ReplyTo) =>
      useChatStore.getState().send(convId, text, replyTo),
    [convId],
  );
  const sendTyping = useCallback(
    () => useChatStore.getState().sendTyping(convId),
    [convId],
  );
  const markRead = useCallback(
    () => void useChatStore.getState().markRead(convId),
    [convId],
  );

  return useMemo(
    () => ({ messages, send, sendTyping, markRead }),
    [messages, send, sendTyping, markRead],
  );
}

// ── Message actions (module fns — khớp mock API của A1) ───────────────────────

/** Toggle reaction emoji của mình trên 1 tin (message_reactions, plaintext). */
export function reactToMessage(
  convId: string,
  msgId: string,
  emoji: string,
): void {
  const s = useChatStore.getState();
  const me = s.me;
  if (!me) return;
  const msg = (s.messages[convId] ?? []).find((m) => m.id === msgId);
  if (!msg) return;
  const cur = msg.reactions ?? [];
  const mine = cur.find((r) => r.by === me);
  const togglingOff = mine?.emoji === emoji;
  // PK(message_id,user_id) = 1 reaction/user: same emoji → toggle off,
  // emoji khác → replace, chưa có → add.
  const next = mine
    ? togglingOff
      ? cur.filter((r) => r.by !== me)
      : cur.map((r) => (r.by === me ? { ...r, emoji } : r))
    : [...cur, { emoji, by: me }];
  // optimistic
  useChatStore.setState((st) => ({
    messages: {
      ...st.messages,
      [convId]: (st.messages[convId] ?? []).map((m) =>
        m.id === msgId ? { ...m, reactions: next } : m,
      ),
    },
  }));
  void (async () => {
    try {
      if (mine && togglingOff) {
        await getSupabase()
          .from("message_reactions")
          .delete()
          .eq("message_id", msgId)
          .eq("user_id", me);
      } else {
        await getSupabase()
          .from("message_reactions")
          .upsert(
            { message_id: msgId, user_id: me, emoji, conv_id: convId },
            { onConflict: "message_id,user_id" },
          );
      }
    } catch {
      // offline — optimistic state giữ nguyên, resync sẽ reconcile
    }
  })();
}

/** Thu hồi tin của mình — soft delete (deleted_at) → "tin nhắn đã xoá".
 *  Kèm xoá storage objects của attachment (best-effort — ciphertext đã wipe
 *  khỏi DB nên file không giải mã được nữa, nhưng xoá luôn để tiết kiệm
 *  dung lượng free-tier). */
export function unsendMessage(convId: string, msgId: string): void {
  const now = new Date().toISOString();
  const attPaths = (
    useChatStore.getState().messages[convId] ?? []
  ).find((m) => m.id === msgId)?.attachments?.map((a) => a.path) ?? [];
  useChatStore.setState((st) => ({
    messages: {
      ...st.messages,
      [convId]: (st.messages[convId] ?? []).map((m) =>
        m.id === msgId ? { ...m, deleted: true, plaintext: null, locked: false } : m,
      ),
    },
  }));
  void db.messages.update(msgId, { deleted_at: now }).catch(() => {});
  void (async () => {
    try {
      await getSupabase()
        .from("messages")
        .update({ deleted_at: now })
        .eq("id", msgId);
      await deleteAttachmentObjects(attPaths);
    } catch {
      // offline — UPDATE postgres_changes/retention sẽ reconcile sau
    }
  })();
}

/**
 * Chỉnh sửa tin đã gửi — re-encrypt plaintext mới rồi update ciphertext qua
 * msg_update_guarded (CAS previous edited_at + audience fingerprint, giữ
 * reply_to gốc). E2E giữ nguyên: DB chỉ thấy ciphertext mới; RPC giới hạn
 * sender tự sửa tin mình. Peer nhận UPDATE qua postgres_changes → re-decrypt
 * (handleMessageChange).
 */
export function editMessage(convId: string, msgId: string, text: string): void {
  const trimmed = text.trim();
  const st = useChatStore.getState();
  const me = st.me;
  const msg = (st.messages[convId] ?? []).find((m) => m.id === msgId);
  if (!trimmed || !me || !msg || msg.sender_id !== me) return;
  if (!msg.plaintext || msg.deleted || msg.locked) return;
  if (trimmed === msg.plaintext) return;
  const now = new Date().toISOString();
  // optimistic — plaintext memory + flag "đã sửa"; Dexie chỉ ghi sau khi
  // server nhận (server là source of truth cho ciphertext).
  useChatStore.setState((s) => ({
    messages: {
      ...s.messages,
      [convId]: (s.messages[convId] ?? []).map((m) =>
        m.id === msgId ? { ...m, plaintext: trimmed, edited: true } : m,
      ),
    },
  }));
  void (async () => {
    try {
      const { key, keyVersion } = await mySenderKey(convId);
    const { ciphertext, iv } = await encryptMessage(
      key,
      {
        text: trimmed,
        reply_to: msg.reply_to ?? undefined,
      },
      outgoingAAD(
        convId,
        msgId,
        me,
        keyVersion,
        msg.message_type ?? "text",
      ),
    );
      // CAS previous edited_at: ưu tiên Dexie cache nếu row thuộc đúng owner,
      // fallback remote select scoped theo sender — không bao giờ đọc row của
      // người khác. null khi chưa edit lần nào.
      let prevEditedAt: string | null = null;
      try {
        const cached = await db.messages.get(msgId);
        if (cached && cached.owner_uid === me) {
          prevEditedAt = cached.edited_at ?? null;
        } else {
          const { data: prevRow } = await getSupabase()
            .from("messages")
            .select("edited_at")
            .eq("id", msgId)
            .eq("sender_id", me)
            .maybeSingle();
          prevEditedAt = (prevRow?.edited_at as string | null | undefined) ?? null;
        }
      } catch {
        const { data: prevRow } = await getSupabase()
          .from("messages")
          .select("edited_at")
          .eq("id", msgId)
          .eq("sender_id", me)
          .maybeSingle();
        prevEditedAt = (prevRow?.edited_at as string | null | undefined) ?? null;
      }
      // 0054: crypto UPDATE chỉ qua guarded RPC (trigger chặn direct update
      // ciphertext/iv/key_version). Snapshot audience mới nhất khớp keyVersion.
      const audience = await getMessageAudienceSnapshot(convId, me, keyVersion);
      const { data, error } = await getSupabase().rpc("msg_update_guarded", {
        p_id: msgId,
        p_ciphertext: wireToBytea(ciphertext),
        p_iv: wireToBytea(iv),
        p_key_version: keyVersion,
        p_edited_at: now,
        p_expected_previous_edited_at: prevEditedAt,
        p_expected_audience_fingerprint: audience.fingerprint,
      });
      if (error) return;
      if (data?.status !== "updated" && data?.status !== "already_applied") {
        // stale/conflict — giữ resync: fetch ciphertext/edited_at hiện tại về
        return;
      }
      await db.messages
        .update(msgId, {
          ciphertext,
          iv,
          key_version: keyVersion,
          edited_at: now,
        })
        .catch(() => {});
    } catch {
      // offline/crypto fail — resync sau sẽ fetch ciphertext cũ về đè lại
    }
  })();
}

/**
 * Rời group / "xoá" DM — DELETE row membership của mình (cm_delete: self hoặc
 * admin rời). DM: bên kia vẫn giữ conv của họ; sau khi rời, conv_select chặn
 * mình đọc → conv biến mất khỏi list. Local Dexie purge luôn (ciphertext
 * cache + outbox pending của conv).
 */
/** Purge local state + Dexie của conv — dùng chung cho leaveConversation và
 *  khi bị kick (handleMemberChange DELETE row của mình). Hoisted fn. */
function purgeConvLocal(convId: string, ownerUid?: string): void {
  const scope = currentSessionScope(ownerUid);
  if (!scope) return;
  searchCache.clearConv(convId);
  markReadMarkers.delete(convId);
  lastSeenCursors.delete(convId);
  useChatStore.setState((s) => {
    const messages = { ...s.messages };
    const typing = { ...s.typing };
    const receipts = { ...s.receipts };
    const unread = { ...s.unread };
    const members = { ...s.members };
    const memberMeta = { ...s.memberMeta };
    const pins = { ...s.pins };
    delete messages[convId];
    delete typing[convId];
    delete receipts[convId];
    delete unread[convId];
    delete members[convId];
    delete memberMeta[convId];
    delete pins[convId];
    return {
      conversations: s.conversations.filter((c) => c.id !== convId),
      messages,
      typing,
      receipts,
      unread,
      members,
      memberMeta,
      pins,
      activeConvId: s.activeConvId === convId ? null : s.activeConvId,
    };
  });
  void Promise.all([
    db.messages
      .filter((row) => row.owner_uid === scope.uid && row.conv_id === convId)
      .delete(),
    db.outbox
      .filter((row) => row.owner_uid === scope.uid && row.conv_id === convId)
      .delete(),
    db.conversations
      .filter((row) => row.owner_uid === scope.uid && row.id === convId)
      .delete(),
    deleteOwnedMeta(scope.uid, `last_seen:${convId}`),
    deleteOwnedMeta(scope.uid, `last_seen_cursor:${convId}`),
    deleteOwnedMeta(scope.uid, `last_read:${convId}`),
    deleteOwnedMeta(scope.uid, `audience:${convId}`),
  ]).catch(() => {});
}

export async function leaveConversation(convId: string): Promise<boolean> {
  const me = useChatStore.getState().me;
  if (!me) return false;
  // sys msg "đã rời" trước khi xoá member row (best-effort — offline thì bỏ)
  await sendSystemMessage(convId, { event: "leave" });
  const { error } = await getSupabase()
    .from("conversation_members")
    .delete()
    .eq("conversation_id", convId)
    .eq("user_id", me);
  if (error) return false;
  purgeConvLocal(convId);
  return true;
}

/** System message — message_type='system', payload {sys} encrypt qua sender
 *  key chuẩn (drift check trong mySenderKey → audience mới nhất áp cho tin
 *  này: member vừa add đọc được, member vừa kick thì không). Best-effort:
 *  insert qua msg_insert_guarded (không qua outbox) để giữ ordering với member
 *  mutation; optimistic append chỉ khi inserted/already_present. */
async function sendSystemMessage(
  convId: string,
  sys: { event: string; target?: string; value?: string },
): Promise<void> {
  const st = useChatStore.getState();
  const me = st.me;
  if (!me) return;
  try {
    const { key, keyVersion } = await mySenderKey(convId);
    const id = uid();
    const now = new Date().toISOString();
    const { ciphertext, iv } = await encryptMessage(
      key,
      { sys },
      outgoingAAD(convId, id, me, keyVersion, "system"),
    );
    // 0054: mọi message INSERT (kể cả system) đi qua guarded RPC với audience
    // fingerprint mới nhất — trigger server fail-closed nếu drift. Direct
    // insert ciphertext/iv/key_version không còn được grant.
    const audience = await getMessageAudienceSnapshot(convId, me, keyVersion);
    const { data, error } = await getSupabase().rpc("msg_insert_guarded", {
      p_id: id,
      p_conversation_id: convId,
      p_ciphertext: wireToBytea(ciphertext),
      p_iv: wireToBytea(iv),
      p_key_version: keyVersion,
      p_message_type: "system",
      p_created_at: now,
      p_expected_audience_fingerprint: audience.fingerprint,
    });
    if (error) return;
    if (data?.status !== "inserted" && data?.status !== "already_present") {
      // stale/conflict — best-effort: nuốt như trước, membership đã đổi là chính
      return;
    }
    useChatStore.setState((s) => ({
      messages: {
        ...s.messages,
        [convId]: [
          ...(s.messages[convId] ?? []),
          {
            id,
            conv_id: convId,
            sender_id: me,
            plaintext: "",
            status: "sent" as const,
            created_at: now,
            reply_to: null,
            message_type: "system",
            sys,
          },
        ],
      },
    }));
  } catch {
    // offline/lock/RLS — sys msg best-effort, membership đã đổi là chính
  }
}

/** Refetch member ids + role/nickname của conv → memberMeta + members +
 *  conv.memberIds + profiles của member mới. Sau member mutations/events. */
async function refreshMemberList(convId: string): Promise<void> {
  const { data, error } = await getSupabase()
    .from("conversation_members")
    .select("user_id,role,nickname")
    .eq("conversation_id", convId);
  if (error || !data) return;
  const rows = data as {
    user_id: string;
    role: string;
    nickname: string | null;
  }[];
  const ids = rows.map((r) => r.user_id);
  const meta: Record<string, { role: string; nickname: string | null }> = {};
  for (const r of rows) meta[r.user_id] = { role: r.role, nickname: r.nickname };
  useChatStore.setState((s) => ({
    members: { ...s.members, [convId]: ids },
    memberMeta: { ...s.memberMeta, [convId]: meta },
    conversations: s.conversations.map((c) =>
      c.id === convId ? { ...c, memberIds: ids } : c,
    ),
  }));
  const missing = ids.filter((u) => !useChatStore.getState().profiles[u]);
  if (missing.length) {
    const { data: profs } = await getSupabase()
      .from("profiles")
        .select("id,username,display_name,avatar_emoji,avatar_bg,avatar_url")
        .in("id", missing);
    const     add: Record<
      string,
      { username: string; name: string; emoji: string; bg: string; avatarUrl: string | null }
    > = {};
    for (const p of (profs ?? []) as {
      id: string;
      username: string;
      display_name: string | null;
      avatar_emoji: string | null;
      avatar_bg: string | null;
      avatar_url: string | null;
    }[]) {
      add[p.id] = {
        username: p.username,
        name: p.display_name || p.username,
        emoji: p.avatar_emoji ?? "🙂",
        bg: p.avatar_bg ?? "bg-surface-2",
        avatarUrl: p.avatar_url ?? null,
      };
    }
    if (Object.keys(add).length) {
      useChatStore.setState((s) => ({
        profiles: { ...s.profiles, ...add },
      }));
    }
  }
}

/** Thêm member vào group conv — cm_insert RLS (child cần approved_contacts).
 *  Drift check ở send kế tiếp tự rotate sender key → member mới được wrap. */
export async function addMembers(
  convId: string,
  userIds: string[],
): Promise<boolean> {
  const me = useChatStore.getState().me;
  if (!me || !userIds.length) return false;
  const { error } = await getSupabase()
    .from("conversation_members")
    .insert(
      userIds.map((uid) => ({ conversation_id: convId, user_id: uid })),
    );
  if (error) return false;
  await refreshMemberList(convId);
  for (const uid of userIds) {
    await sendSystemMessage(convId, { event: "member_add", target: uid });
  }
  return true;
}

/** Admin kick member — cm_delete (admin of same conv). Delete TRƯỚC khi
 *  gửi sys msg → drift check rotate audience loại họ khỏi key mới. */
export async function removeMember(
  convId: string,
  userId: string,
): Promise<boolean> {
  const me = useChatStore.getState().me;
  if (!me || userId === me) return false;
  const { error } = await getSupabase()
    .from("conversation_members")
    .delete()
    .eq("conversation_id", convId)
    .eq("user_id", userId);
  if (error) return false;
  await sendSystemMessage(convId, { event: "member_remove", target: userId });
  await refreshMemberList(convId);
  return true;
}

/** Đặt/xoá biệt danh member trong conv — RPC set_conv_nickname (cột-scoped,
 *  không mở cm_update). nick rỗng → xoá. Member bất kỳ đặt cho member bất kỳ. */
export async function setNickname(
  convId: string,
  userId: string,
  nickname: string,
): Promise<boolean> {
  const { error } = await getSupabase().rpc("set_conv_nickname", {
    p_conv: convId,
    p_target: userId,
    p_nickname: nickname,
  });
  if (error) return false;
  useChatStore.setState((s) => {
    const meta = s.memberMeta[convId];
    if (!meta?.[userId]) return {};
    const nick = nickname.trim() || null;
    return {
      memberMeta: {
        ...s.memberMeta,
        [convId]: { ...meta, [userId]: { ...meta[userId], nickname: nick } },
      },
    };
  });
  void sendSystemMessage(convId, {
    event: "nick",
    target: userId,
    value: nickname.trim() || undefined,
  });
  return true;
}

/** Đổi tên group conv — conv_update: group cần role admin. */
export async function renameConv(
  convId: string,
  name: string,
): Promise<boolean> {
  const trimmed = name.trim();
  if (!trimmed) return false;
  const { error } = await getSupabase()
    .from("conversations")
    .update({ name: trimmed })
    .eq("id", convId);
  if (error) return false;
  useChatStore.setState((s) => ({
    conversations: s.conversations.map((c) =>
      c.id === convId ? { ...c, name: trimmed } : c,
    ),
  }));
  void sendSystemMessage(convId, { event: "rename", value: trimmed });
  return true;
}

/**
 * Mute/unmute 1 conv — persist conversation_members.muted qua RPC
 * (không UPDATE trực tiếp: cm_update policy không tồn tại — tránh đường
 * tự sửa role). Push layer lọc member muted khi resolve conv_id.
 */
export function setConvMuted(convId: string, muted: boolean): void {
  const patch = (value: boolean) =>
    useChatStore.setState((s) => ({
      conversations: s.conversations.map((c) =>
        c.id === convId ? { ...c, muted: value } : c,
      ),
    }));
  patch(muted);
  void db.conversations.update(convId, { muted }).catch(() => {});
  void getSupabase()
    .rpc("set_conv_muted", { p_conv: convId, p_muted: muted })
    .then(({ error }) => {
      if (error) patch(!muted); // revert optimistic nếu RPC fail
    });
}

/** Ghim tin — pinned_messages (member-level RLS). Optimistic + refetch. */
export function pinMessage(convId: string, msgId: string): void {
  const me = useChatStore.getState().me;
  if (!me) return;
  const cur = useChatStore.getState().pins[convId] ?? [];
  if (cur.some((p) => p.message_id === msgId)) return;
  useChatStore.setState((s) => ({
    pins: {
      ...s.pins,
      [convId]: [
        ...(s.pins[convId] ?? []),
        { message_id: msgId, pinned_by: me, pinned_at: new Date().toISOString() },
      ],
    },
  }));
  void getSupabase()
    .from("pinned_messages")
    .insert({ conversation_id: convId, message_id: msgId, pinned_by: me })
    .then(() => refetchPins(convId));
}

export function unpinMessage(convId: string, msgId: string): void {
  useChatStore.setState((s) => ({
    pins: {
      ...s.pins,
      [convId]: (s.pins[convId] ?? []).filter((p) => p.message_id !== msgId),
    },
  }));
  void getSupabase()
    .from("pinned_messages")
    .delete()
    .eq("conversation_id", convId)
    .eq("message_id", msgId)
    .then(() => refetchPins(convId));
}

/** Refetch pins sau mutation (optimistic đã patch trước). */
function refetchPins(convId: string): void {
  const scope = currentSessionScope();
  if (!scope) return;
  void getSupabase()
    .from("pinned_messages")
    .select("message_id,pinned_by,pinned_at")
    .eq("conversation_id", convId)
    .order("pinned_at", { ascending: true })
    .abortSignal(scope.signal)
    .then(({ data }) => {
      if (!data || !isSessionScopeCurrent(scope)) return;
      const pins = (data as PinnedMsg[]).filter(
        (pin) => !retiredMessageIds.has(pin.message_id),
      );
      useChatStore.setState((s) => ({
        pins: { ...s.pins, [convId]: pins },
      }));
    });
}

/**
 * Chuyển tiếp tin sang conv khác — text đi thẳng; attachment PHẢI
 * download+decrypt+re-encrypt+re-upload dưới path conv đích (storage RLS
 * gắn segment conv_id đầu — member conv đích không đọc được path conv nguồn).
 */
export async function forwardMessage(
  targetConvId: string,
  msg: Msg,
): Promise<boolean> {
  const st = useChatStore.getState();
  const scope = currentSessionScope(st.me ?? undefined);
  if (!st.me || !scope || msg.deleted || isMessageExpired(msg.expires_at)) return false;
  if (msg.attachments?.length) {
    const newMsgId = uid();
    const atts: MessageAttachment[] = [];
    for (const a of msg.attachments) {
      const blob = await decryptAttachment(a);
      if (!isSessionScopeCurrent(scope)) return false;
      // Re-prepare: blob đã là webp nén thì prepareImage tự bỏ qua (không
      // nén chồng), chỉ regen thumb — hoặc carry thumb gốc khi skip.
      const prep = await prepareImage(blob, a.name);
      const na = await encryptAndUpload(
        targetConvId,
        newMsgId,
        prep?.blob ?? blob,
        prep?.name ?? a.name,
        prep?.mime ?? a.mime,
        prep?.thumb ?? a.thumb,
      );
      if (!isSessionScopeCurrent(scope)) return false;
      if (a.duration_ms != null) na.duration_ms = a.duration_ms;
      atts.push(na);
      cacheAttachmentBlob(na.path, prep?.blob ?? blob);
    }
    if (!isSessionScopeCurrent(scope)) return false;
    st.sendAttachments(targetConvId, atts, {
      caption: msg.plaintext || undefined,
      fwd: true,
    });
    return true;
  }
  if (msg.plaintext) {
    // text-only: gửi qua send() thường rồi mark fwd — cần fwd flag trong
    // payload → dùng sendAttachments khi có file; text thuần encrypt tay.
    sendForwardedText(targetConvId, msg.plaintext);
    return true;
  }
  return false;
}

/** Text forward — payload {text, fwd:true} qua pipeline send chuẩn. */
function sendForwardedText(convId: string, text: string): void {
  const st = useChatStore.getState();
  const me = st.me;
  const scope = currentSessionScope(me ?? undefined);
  if (!me || !scope) return;
  const id = uid();
  const now = new Date().toISOString();
  useChatStore.setState((s) => ({
    messages: {
      ...s.messages,
      [convId]: [
        ...(s.messages[convId] ?? []),
        {
          id,
          conv_id: convId,
          sender_id: me,
          plaintext: text,
          status: "sending" as const,
          created_at: now,
          reply_to: null,
          locked: false,
          fwd: true,
        },
      ],
    },
  }));
  void (async () => {
    try {
      const { key, keyVersion } = await mySenderKey(convId, scope);
      if (!isSessionScopeCurrent(scope)) return;
      const { ciphertext, iv } = await encryptMessage(
        key,
        { text, fwd: true },
        outgoingAAD(convId, id, me, keyVersion, "text"),
      );
      if (!isSessionScopeCurrent(scope)) return;
      pendingCipher.set(id, { ciphertext, iv, key_version: keyVersion });
      await enqueue({
        id,
        owner_uid: me,
        conv_id: convId,
        sender_id: me,
        ciphertext,
        iv,
        key_version: keyVersion,
        message_type: "text",
        created_at: now,
      });
      if (isSessionScopeCurrent(scope)) void flush(me);
    } catch {
      if (!isSessionScopeCurrent(scope)) return;
      useChatStore.setState((s) => ({
        messages: {
          ...s.messages,
          [convId]: (s.messages[convId] ?? []).map((m) =>
            m.id === id ? { ...m, status: "queued" as const } : m,
          ),
        },
      }));
    }
  })();
}

/** Search trong conv — session plaintext/normalized cache + decrypt tối đa 6
 * worker. Generation token loại kết quả query cũ; AAD/TOFU/expiry giữ nguyên. */
export async function searchConvMessages(
  convId: string,
  query: string,
): Promise<string[]> {
  const generation = searchGeneration.next();
  const q = normalizeSearchText(query);
  if (!q) return [];
  const scope = currentSessionScope();
  if (!scope) return [];
  const current = () =>
    searchGeneration.isCurrent(generation) && isSessionScopeCurrent(scope);
  const mem = new Map(
    (useChatStore.getState().messages[convId] ?? []).map((m) => [m.id, m]),
  );
  const rows = await getCachedMessages(convId, MAX_CACHED_PER_CONV, scope.uid);
  if (!current()) return [];

  const hits = await mapWithConcurrency(rows, 6, async (row) => {
    if (!current() || row.deleted_at || isMessageExpired(row.expires_at)) {
      return null;
    }
    const fingerprint = JSON.stringify([
      row.edited_at ?? null,
      row.deleted_at ?? null,
      row.key_version,
    ]);
    let entry = searchCache.get(convId, row.id, fingerprint);
    const known = mem.get(row.id);
    // Optimistic edit có thể đổi plaintext trước khi Dexie nhận edited_at mới;
    // không được reuse cache cũ trong khoảng đó.
    if (known && entry && entry.plaintext !== known.plaintext) entry = undefined;
    if (!entry) {
      let plaintext: string | null = null;
      if (known) {
        plaintext = known.plaintext;
      } else {
        try {
          const key = await senderKey(convId, row.sender_id, row.key_version);
          if (!current()) return null;
          plaintext =
            (await decryptMessage(key, row.ciphertext, row.iv, rowAAD(row))).text ??
            null;
        } catch {
          return null; // không cache locked/decrypt failure — có thể retry sau unlock
        }
      }
      if (!current() || isMessageExpired(row.expires_at)) return null;
      searchCache.set(convId, row.id, fingerprint, plaintext);
      entry = searchCache.get(convId, row.id, fingerprint);
    }
    if (entry?.normalized?.includes(q)) {
      return { id: row.id, ts: row.created_at };
    }
    return null;
  });
  if (!current()) return [];
  return hits
    .filter((hit): hit is { id: string; ts: string } => hit !== null)
    .sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id))
    .map((hit) => hit.id);
}

/** Preview text cho game message trong conv list — name/emoji nhúng sẵn
 *  trong payload nên không cần tra registry. */
function gamePreviewText(
  game: NonNullable<MessagePayload["game"]>,
): string {
  switch (game.event) {
    case "invite":
      return `${game.emoji} Mời chơi ${game.name}`;
    case "score":
      return `${game.emoji} Điểm ${game.name}: ${game.score ?? 0}`;
    default:
      return `${game.emoji} Kết quả ${game.name}`;
  }
}

/** Preview text cho system message trong conv list — resolve tên qua
 *  memberMeta/profiles (nickname thắng). */
function sysPreviewText(
  senderId: string,
  sys: { event: string; target?: string; value?: string },
  convId: string,
): string {
  const s = useChatStore.getState();
  const nm = (uid: string) =>
    uid === s.me
      ? "Bạn"
      : (s.memberMeta[convId]?.[uid]?.nickname ??
        s.profiles[uid]?.name ??
        "ai đó");
  switch (sys.event) {
    case "member_add":
      return `${nm(senderId)} đã thêm ${sys.target ? nm(sys.target) : "thành viên"}`;
    case "member_remove":
      return `${nm(senderId)} đã xoá ${sys.target ? nm(sys.target) : "thành viên"}`;
    case "leave":
      return `${nm(senderId)} đã rời nhóm`;
    case "nick":
      return sys.value
        ? `${nm(senderId)} đặt biệt danh “${sys.value}”`
        : `${nm(senderId)} xoá biệt danh`;
    case "rename":
      return `${nm(senderId)} đổi tên nhóm`;
    default:
      return "Tin hệ thống";
  }
}

/** Tên hiển thị của sender (group bubbles) — nickname trong conv thắng
 *  profile name (Messenger-style); profiles cache fallback. */
export function senderName(senderId: string, convId?: string): string {
  const s = useChatStore.getState();
  if (senderId === s.me) return "Bạn";
  const nick = convId
    ? s.memberMeta[convId]?.[senderId]?.nickname
    : null;
  return nick ?? s.profiles[senderId]?.name ?? "…";
}

