"use client";

// Export dữ liệu kiểu Telegram — THUẦN CLIENT, không upload gì lên server.
//
// ⚠️ GIỚI HẠN TRUNG THỰC: chỉ xuất các cuộc trò chuyện đã tải trong phiên hiện
// tại (E2E — máy chủ không có bản giải mã); mở các cuộc trò chuyện cần xuất
// trước khi export. Plaintext chỉ tồn tại trong memory của chat store (đã
// unlock) — KHÔNG decrypt thêm từ Dexie (đó là ciphertext). File xuất là JSON
// bản ro thoát khỏi lớp mã hoá — người dùng tự giữ an toàn file trên máy.
//
// Attachment chỉ ghi meta (kind/name/size) — KHÔNG nhúng binary hay fileKey.

import {
  publicKeyFingerprint,
  type IdentityPublicJwk,
} from "@/lib/crypto/identity";
import { createClient } from "@/lib/supabase/client";
import { isMessageExpired } from "@/lib/db";
import {
  contentFilterEnabledFor,
  maskMessageForDisplay,
  shouldMaskContent,
} from "@/lib/utils/content-filter";
import { useChatStore, type Msg } from "@/lib/stores/chat";
import { useUnlockStore } from "@/lib/stores/unlock";

// ── Export JSON shapes ───────────────────────────────────────────────────────

/** 1 tin nhắn đã giải mã — field theo Msg shape thật trong store. */
export interface ExportMessage {
  /** created_at ISO. */
  at: string;
  /** Tên hiển thị (profiles cache) — fallback sender_id. */
  sender: string;
  /** Tin của chính mình. */
  me: boolean;
  /** message_type ('text' | 'file' | 'system' | 'game' | …). */
  type: string;
  /** Nội dung giải mã — null = locked (không giải được) hoặc đã xoá. */
  text: string | null;
  status: string;
  /** Meta attachment đầu tiên — không có nội dung file. */
  attachment?: {
    kind: "image" | "file" | "audio";
    name?: string;
    size?: string;
    duration_ms?: number;
  };
  sticker?: { pack: string; id: string };
  sys?: { event: string; target?: string; value?: string };
  game?: { event: string; name: string; emoji: string; score?: number };
  deleted?: boolean;
  edited?: boolean;
  /** Không giải mã được trong phiên này (vd parent monitor). */
  locked?: boolean;
  forwarded?: boolean;
  reactions?: { emoji: string; by: string }[];
}

export interface ExportConversation {
  id: string;
  kind: "dm" | "group";
  name: string;
  lastMessageAt: string | null;
  /** Tên hiển thị các thành viên (profiles cache). */
  members: string[];
  messages: ExportMessage[];
}

export interface ExportData {
  format: "privatechat-export/1";
  exportedAt: string;
  me: { id: string | null; username: string };
  /** Fingerprint khoá danh tính của mình (SHA-256 canonical JWK) — null khi
   *  offline hoặc profile chưa có identity_public_key. */
  keyFingerprint: string | null;
  conversations: ExportConversation[];
}

/** Error message khi store không có conv nào đã tải — UI dựa vào hằng số này
 *  để phân biệt với lỗi khác (offline…). */
export const EXPORT_EMPTY_MESSAGE =
  "Chưa có cuộc trò chuyện nào đã tải trong phiên này — hãy mở các cuộc trò chuyện muốn xuất rồi thử lại.";

// ── Build ────────────────────────────────────────────────────────────────────

function toExportMessage(
  m: Msg,
  me: string | null,
  profiles: Record<string, { username: string; name: string; emoji: string; bg: string }>,
): ExportMessage {
  const name = (uid: string) => profiles[uid]?.name ?? uid;
  const e: ExportMessage = {
    at: m.created_at,
    sender: name(m.sender_id),
    me: m.sender_id === me,
    type: m.message_type ?? "text",
    text: m.plaintext,
    status: m.status,
  };
  if (m.attachment) {
    e.attachment = {
      kind: m.attachment.kind,
      name: m.attachment.name,
      size: m.attachment.size,
      duration_ms: m.attachment.duration_ms,
    };
  }
  if (m.sticker) e.sticker = m.sticker;
  if (m.sys) e.sys = m.sys;
  if (m.game) {
    e.game = {
      event: m.game.event,
      name: m.game.name,
      emoji: m.game.emoji,
      score: m.game.score,
    };
  }
  if (m.deleted) e.deleted = true;
  if (m.edited) e.edited = true;
  if (m.locked) e.locked = true;
  if (m.fwd) e.forwarded = true;
  if (m.reactions?.length) {
    e.reactions = m.reactions.map((r) => ({ emoji: r.emoji, by: name(r.by) }));
  }
  return e;
}

/**
 * Gộp mọi conversation + plaintext đang có trong chat store memory thành 1
 * object JSON. KHÔNG decrypt thêm, KHÔNG gửi lên server.
 *
 * Throw EXPORT_EMPTY_MESSAGE khi chưa có conv nào trong store (chưa mở conv
 * nào trong phiên, hoặc đang lock/signed-out) — caller hiển thị hướng dẫn.
 */
export async function buildExportData(): Promise<{
  data: ExportData;
  convCount: number;
  msgCount: number;
}> {
  const s = useChatStore.getState();
  const me = s.me;
  const profiles = s.profiles;
  // Child export đi qua cùng content-filter policy với mọi render surface;
  // query lỗi vẫn fail-CLOSED cho child, không làm lộ plaintext ngoài file.
  const filterEnabled = me ? await contentFilterEnabledFor(me) : null;
  const maskForChild = shouldMaskContent(s.myRole, filterEnabled);

  const conversations: ExportConversation[] = s.conversations.map((c) => ({
    id: c.id,
    kind: c.kind,
    name: c.name,
    lastMessageAt: c.last_message_at,
    members: c.memberIds.map((uid) => profiles[uid]?.name ?? uid),
    messages: (s.messages[c.id] ?? [])
      .filter((m) => !isMessageExpired(m.expires_at))
      .map((m) => toExportMessage(maskMessageForDisplay(m, maskForChild), me, profiles)),
  }));

  if (conversations.length === 0) throw new Error(EXPORT_EMPTY_MESSAGE);

  const msgCount = conversations.reduce((n, c) => n + c.messages.length, 0);

  // Own username + key fingerprint — 1 query best-effort (offline vẫn export).
  let username = me ? (profiles[me]?.username ?? "") : "";
  let keyFingerprint: string | null = null;
  if (me) {
    try {
      const { data } = await createClient()
        .from("profiles")
        .select("username,identity_public_key")
        .eq("id", me)
        .maybeSingle();
      if (data?.username) username = data.username;
      const raw = data?.identity_public_key;
      if (
        raw &&
        typeof raw === "object" &&
        "x" in raw &&
        "y" in raw &&
        typeof (raw as { x?: unknown }).x === "string"
      ) {
        keyFingerprint = await publicKeyFingerprint(
          raw as unknown as IdentityPublicJwk,
        );
      }
    } catch {
      /* offline — bỏ qua fingerprint, export vẫn dùng được */
    }
  }

  if (
    useChatStore.getState().me !== me ||
    !useUnlockStore.getState().isUnlocked
  ) {
    throw new Error(EXPORT_EMPTY_MESSAGE);
  }

  const data: ExportData = {
    format: "privatechat-export/1",
    exportedAt: new Date().toISOString(),
    me: { id: me, username },
    keyFingerprint,
    conversations,
  };
  return { data, convCount: conversations.length, msgCount };
}

// ── Download ─────────────────────────────────────────────────────────────────

/** "YYYYMMDD-HHmm" giờ địa phương — tên file privatechat-export-… */
function localStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` +
    `-${p(d.getHours())}${p(d.getMinutes())}`
  );
}

/** JSON → Blob → objectURL → <a download> click → revokeObjectURL. */
export function downloadExport(data: object): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `privatechat-export-${localStamp(new Date())}.json`;
  document.body.appendChild(a); // Firefox cần anchor trong DOM
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
