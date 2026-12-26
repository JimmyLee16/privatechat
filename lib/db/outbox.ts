import { getSupabase } from "../realtime/channels";
import { getMessageAudienceSnapshot } from "../crypto/sender-key";
import {
  cacheMessages,
  canDrainOutboxItem,
  db,
  wireToBytea,
  type CachedMessage,
  type OutboxItem,
} from "./index";

// ─────────────────────────────────────────────────────────────────────────────
// Outbox queue (plan §Offline — write path)
//
// send() đã encrypt xong mới enqueue → item ở đây CHỈ chứa ciphertext.
// flush() drain oldest-first; chạy khi: 'online' event, tab visible lại,
// interval trong lúc app mở. Background Sync ('sync' event) chỉ là progressive
// enhancement — Safari iOS không support → KHÔNG dựa vào (docs/scaling.md).
// ─────────────────────────────────────────────────────────────────────────────

export type OutboxEnqueueInput = Omit<
  OutboxItem,
  "local_id" | "retries" | "next_attempt_at" | "last_error" | "owner_uid"
> & { owner_uid?: string };

export type OutboxEvent =
  | { type: "sent"; item: OutboxItem }
  | { type: "retry"; item: OutboxItem; error: string }
  | { type: "failed"; item: OutboxItem; error: string }; // parked — cần user resend

const listeners = new Set<(e: OutboxEvent) => void>();

let boundOwnerUid: string | null = null;
let outboxEpoch = 0;
let outboxController: AbortController | null = null;

function isOutboxScopeCurrent(ownerUid: string, epoch: number): boolean {
  return (
    boundOwnerUid === ownerUid &&
    outboxEpoch === epoch &&
    outboxController?.signal.aborted === false
  );
}

/** Store subscribe để cập nhật status Msg ('sent'/'queued'+error). */
export function onOutboxEvent(cb: (e: OutboxEvent) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function emit(e: OutboxEvent): void {
  for (const cb of listeners) {
    try {
      cb(e);
    } catch {
      // listener lỗi không được chặn drain
    }
  }
}

/** Thêm tin đã encrypt vào queue. */
export async function enqueue(item: OutboxEnqueueInput): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const ownerUid = item.owner_uid ?? item.sender_id;
  if (!ownerUid || ownerUid !== item.sender_id) {
    throw new Error("outbox_owner_mismatch");
  }
  if (boundOwnerUid && boundOwnerUid !== ownerUid) {
    throw new Error("outbox_wrong_account");
  }
  await db.outbox.add({
    ...item,
    owner_uid: ownerUid,
    retries: 0,
    next_attempt_at: 0,
    last_error: null,
  });
}

/** Đánh thức 1 item đang park (user bấm retry) rồi flush. */
export async function resendQueued(
  msgId: string,
  ownerUid = boundOwnerUid,
): Promise<void> {
  if (typeof indexedDB === "undefined" || !ownerUid) return;
  if (ownerUid !== boundOwnerUid) return;
  await db.outbox
    .filter(
      (i) =>
        i.id === msgId && i.owner_uid === ownerUid && i.sender_id === ownerUid,
    )
    .modify({ next_attempt_at: 0, retries: 0, last_error: null });
  void flush(ownerUid);
}

const MAX_RETRIES = 8;
const BASE_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;

/** Lý do P2001 mà msg_insert_guarded trả về khi audience/key drift — không
 *  bao giờ auto-retry bằng fingerprint mới, park để user resend. */
export const GUARDED_STALE_REASONS = new Set([
  "audience_fingerprint_mismatch",
  "sender_key_version_stale",
  "sender_key_wrap_coverage",
  "sender_key_stale",
  // v3 (0064): device set đổi giữa encrypt và insert — park, resend sẽ
  // re-resolve + re-encrypt ở M3-PR6 control path.
  "destination_fingerprint_mismatch",
]);

function isPermanentError(err: { code?: string; message?: string }): boolean {
  // RLS refuse (quiet hours / not member / fake sender) + FK violation →
  // retry vô ích trong ngắn hạn → park item, giữ ciphertext để user resend sau.
  // guarded_stale/guarded_conflict đến từ msg_insert_guarded: audience đã đổi
  // giữa snapshot và insert (server chặn trong transaction) hoặc id đã tồn với
  // nội dung khác — retry với audience mới KHÔNG được phép tự động.
  return (
    err.code === "42501" || // insufficient_privilege (RLS)
    err.code === "23503" || // foreign_key_violation
    err.code === "peer_key_changed" ||
    err.code === "stale_sender_key" ||
    err.code === "guarded_stale" ||
    err.code === "guarded_conflict" ||
    /row.level security|quiet/i.test(err.message ?? "")
  );
}

function toCached(item: OutboxItem): CachedMessage {
  if (item.v3) {
    // v3: cache envelope self-copy (recipient = sender device) — decrypt path
    // thuộc M3-PR4. ciphertext ở đây là hex envelope, KHÔNG phải base64 wire.
    const ownCopy = item.v3.envelopes.find(
      (row) => row.recipient_device_id === item.v3?.sender_device_id,
    );
    return {
      id: item.id,
      owner_uid: item.owner_uid,
      conv_id: item.conv_id,
      sender_id: item.sender_id,
      ciphertext: ownCopy?.envelope_hex ?? "",
      iv: "",
      key_version: 0,
      message_type: item.message_type,
      created_at: item.created_at,
      edited_at: null,
      deleted_at: null,
      expires_at: null,
      envelope_version: 3,
      sender_device_id: item.v3.sender_device_id,
    };
  }
  return {
    id: item.id,
    owner_uid: item.owner_uid,
    conv_id: item.conv_id,
    sender_id: item.sender_id,
    ciphertext: item.ciphertext,
    iv: item.iv,
    key_version: item.key_version,
    message_type: item.message_type,
    created_at: item.created_at,
    edited_at: null,
    deleted_at: null,
    expires_at: null,
  };
}

async function handleAttemptError(
  item: OutboxItem,
  ownerUid: string,
  epoch: number,
  error: { code?: string; message?: string },
): Promise<void> {
  const retries = item.retries + 1;
  const permanent = isPermanentError(error) || retries > MAX_RETRIES;
  if (item.local_id != null) {
    await db.outbox.update(item.local_id, {
      retries,
      next_attempt_at: permanent
        ? Number.MAX_SAFE_INTEGER
        : Date.now() + Math.min(BASE_BACKOFF_MS * 2 ** retries, MAX_BACKOFF_MS),
      last_error: error.message ?? "outbox_failed",
    });
  }
  if (!isOutboxScopeCurrent(ownerUid, epoch)) return;
  emit({
    type: permanent ? "failed" : "retry",
    item,
    error: error.message ?? "outbox_failed",
  });
}

async function attempt(
  item: OutboxItem,
  ownerUid: string,
  epoch: number,
): Promise<void> {
  const signal = outboxController?.signal;
  if (!signal || !isOutboxScopeCurrent(ownerUid, epoch)) return;
  // Fresh audience snapshot MỖI attempt — fingerprint KHÔNG được lưu như
  // completion: TOFU changed key / audience drift bị getMessageAudienceSnapshot
  // chặn TRƯỚC RPC. Server re-check fingerprint + sender key version + wrap
  // coverage trong transaction của msg_insert_guarded (table locks + P2001)
  // nên không còn TOCTOU giữa preflight và insert. Exact retry sau rotation
  // vẫn OK vì RPC trả already_present trước mọi current-audience rejection.
  if (item.v3) {
    // v3 fan-out: fingerprints + envelope bytes fix tại lúc encrypt — retry
    // byte-identical, KHÔNG recompute snapshot (envelopes bind device set tại
    // encrypt time; recompute vô nghĩa và phá exact-retry byte equality).
    // RPC chưa có trong generated types vì migration 0064 chưa apply —
    // untyped cast theo pattern lib/keys/devices.ts.
    interface V3RpcResult {
      status: "inserted" | "already_present" | "stale" | "conflict" | "rejected";
      reason: string | null;
    }
    const rpcV3 = getSupabase().rpc as unknown as (
      fn: "msg_insert_guarded_v3",
      args: Record<string, unknown>,
    ) => {
      abortSignal: (signal: AbortSignal) => Promise<{
        data: V3RpcResult | null;
        error: { code?: string; message?: string } | null;
      }>;
    };
    const { data: v3Data, error: v3Error } = await rpcV3(
      "msg_insert_guarded_v3",
      {
        p_id: item.id,
        p_conversation_id: item.conv_id,
        p_message_type: item.message_type,
        p_created_at: item.created_at,
        p_sender_device_id: item.v3.sender_device_id,
        p_envelopes: item.v3.envelopes,
        p_expected_audience_fingerprint: item.v3.audience_fingerprint,
        p_expected_destination_fingerprint: item.v3.destination_fingerprint,
      },
    ).abortSignal(signal);
    if (!isOutboxScopeCurrent(ownerUid, epoch)) return;
    if (!v3Error && v3Data) {
      if (v3Data.status === "inserted" || v3Data.status === "already_present") {
        if (item.local_id != null) await db.outbox.delete(item.local_id);
        if (!isOutboxScopeCurrent(ownerUid, epoch)) return;
        await cacheMessages([toCached(item)]);
        if (!isOutboxScopeCurrent(ownerUid, epoch)) return;
        void fetch("/api/messages/notify", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            conv_id: item.conv_id,
            type: "message",
            message_id: item.id,
            event_id: `message:${item.id}`,
          }),
          signal,
        }).catch(() => {});
        emit({ type: "sent", item });
        return;
      }
      // stale/conflict/rejected → park như v2. Re-encrypt-on-resend thuộc PR6.
      await handleAttemptError(item, ownerUid, epoch, {
        code:
          v3Data.status === "stale"
            ? "guarded_stale"
            : v3Data.status === "conflict"
              ? "guarded_conflict"
              : "42501",
        message: v3Data.reason ?? v3Data.status,
      });
      return;
    }
    await handleAttemptError(
      item,
      ownerUid,
      epoch,
      v3Error ?? { message: "outbox_failed" },
    );
    return;
  }

  const snapshot = await getMessageAudienceSnapshot(
    item.conv_id,
    item.sender_id,
    item.key_version,
  );
  if (!isOutboxScopeCurrent(ownerUid, epoch)) return;
  const { data, error } = await getSupabase()
    .rpc("msg_insert_guarded", {
      p_id: item.id,
      p_conversation_id: item.conv_id,
      p_ciphertext: wireToBytea(item.ciphertext),
      p_iv: wireToBytea(item.iv),
      p_key_version: item.key_version,
      p_message_type: item.message_type,
      p_created_at: item.created_at,
      p_expected_audience_fingerprint: snapshot.fingerprint,
    })
    .abortSignal(signal);
  if (!isOutboxScopeCurrent(ownerUid, epoch)) return;

  if (!error && data) {
    if (data.status === "inserted" || data.status === "already_present") {
      if (item.local_id != null) await db.outbox.delete(item.local_id);
      if (!isOutboxScopeCurrent(ownerUid, epoch)) return;
      await cacheMessages([toCached(item)]);
      if (!isOutboxScopeCurrent(ownerUid, epoch)) return;
      // Push ping tới member khác — fire-and-forget, không được chặn send.
      void fetch("/api/messages/notify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          conv_id: item.conv_id,
          type: "message",
          message_id: item.id,
          event_id: `message:${item.id}`,
        }),
        signal,
      }).catch(() => {});
      emit({ type: "sent", item });
      return;
    }
    // stale (audience_fingerprint_mismatch / sender_key_version_stale /
    // sender_key_wrap_coverage / sender_key_stale) hoặc conflict (id đã tồn với
    // nội dung khác): park vĩnh viễn — KHÔNG auto retry với audience mới.
    await handleAttemptError(item, ownerUid, epoch, {
      code: data.status === "stale" ? "guarded_stale" : "guarded_conflict",
      message: data.reason ?? data.status,
    });
    return;
  }

  await handleAttemptError(item, ownerUid, epoch, error ?? { message: "outbox_failed" });
}

let flushing = false;

/** Drain queue oldest-first của ĐÚNG account đang bind. */
export async function flush(ownerUid = boundOwnerUid): Promise<void> {
  if (!ownerUid || ownerUid !== boundOwnerUid) return;
  if (flushing || typeof indexedDB === "undefined") return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  const epoch = outboxEpoch;
  flushing = true;
  try {
    const items = await db.outbox
      .where("owner_uid")
      .equals(ownerUid)
      .sortBy("local_id");
    if (!isOutboxScopeCurrent(ownerUid, epoch)) return;
    for (const item of items) {
      if (!isOutboxScopeCurrent(ownerUid, epoch)) break;
      if (typeof navigator !== "undefined" && !navigator.onLine) break;
      if (!canDrainOutboxItem(item, ownerUid)) continue;
      try {
        await attempt(item, ownerUid, epoch);
      } catch (e) {
        if (!isOutboxScopeCurrent(ownerUid, epoch)) break;
        await handleAttemptError(item, ownerUid, epoch, {
          code: (e as { code?: string } | null)?.code,
          message: e instanceof Error ? e.message : String(e),
        });
      }
    }
  } finally {
    flushing = false;
  }
}

// ── pump: listeners gắn 1 lần khi app chạy ────────────────────────────────────

let started = false;
let stopCurrentOutbox: (() => void) | null = null;
const FLUSH_INTERVAL_MS = 15_000;

/** Abort attempt + gỡ listener/timer. Idempotent giữa lock/logout/re-init. */
export function stopOutbox(): void {
  const stop = stopCurrentOutbox;
  if (stop) {
    stop();
    return;
  }
  started = false;
  boundOwnerUid = null;
  outboxEpoch += 1;
  outboxController?.abort();
  outboxController = null;
}

/** Bind pump vào một uid; không bao giờ drain khi chưa bind hoặc đổi account. */
export function startOutbox(
  ownerUid?: string,
  intervalMs = FLUSH_INTERVAL_MS,
): () => void {
  if (!ownerUid || typeof window === "undefined") return () => {};
  if (started && boundOwnerUid === ownerUid && stopCurrentOutbox) {
    return stopCurrentOutbox;
  }
  stopOutbox();
  boundOwnerUid = ownerUid;
  const controller = new AbortController();
  outboxController = controller;
  const epoch = ++outboxEpoch;
  started = true;

  const onOnline = () => void flush(ownerUid);
  const onVisible = () => {
    if (document.visibilityState === "visible") void flush(ownerUid);
  };
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisible);
  const timer = window.setInterval(() => {
    if (
      isOutboxScopeCurrent(ownerUid, epoch) &&
      navigator.onLine &&
      document.visibilityState === "visible"
    ) {
      void flush(ownerUid);
    }
  }, intervalMs);

  const stop = () => {
    if (epoch !== outboxEpoch) return;
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisible);
    window.clearInterval(timer);
    started = false;
    boundOwnerUid = null;
    controller.abort();
    outboxController = null;
    outboxEpoch += 1;
    if (stopCurrentOutbox === stop) stopCurrentOutbox = null;
  };
  stopCurrentOutbox = stop;

  try {
    void navigator.serviceWorker?.ready
      .then((reg) => {
        if (!isOutboxScopeCurrent(ownerUid, epoch)) return;
        const syncCapable = reg as ServiceWorkerRegistration & {
          sync?: { register(tag: string): Promise<void> };
        };
        return syncCapable.sync?.register("privatechat-outbox");
      })
      .catch(() => {});
  } catch {
    // Safari — bỏ qua
  }

  void flush(ownerUid);
  return stop;
}
