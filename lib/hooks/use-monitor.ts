"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { CallLog, Conversation, Message } from "@/types/database";
import type { GameSession } from "@/lib/games/types";
import type { ProfileLite } from "@/lib/stores/family";
import type { AADContext } from "@/lib/crypto/message";

// ---- Types ----

export type ChildConversation = {
  conversation: Conversation;
  /** DM: profile của peer (không phải con); group: null → dùng conv.name */
  peer: ProfileLite | null;
};

export type MonitorMessage = {
  row: Message;
  /** tin do con gửi → có thể decrypt nếu có wrapped sender key cho parent */
  isChild: boolean;
  /** peer msgs → parent không có key → LockedBubble */
  locked: boolean;
  /** plaintext sau khi decrypt (null nếu chưa giải được/crypto chưa sẵn sàng) */
  text: string | null;
};

// A2 crypto module (frozen interface, có thể là stub khi W2) — dynamic import +
// cast để tsc sạch dù export chưa tồn tại.
type MessageCryptoModule = {
  getSenderKey?: (
    convId: string,
    ownerId: string,
    keyVersion?: number,
  ) => Promise<CryptoKey>;
  decryptMessage?: (
    senderKey: CryptoKey,
    ciphertext: Uint8Array,
    iv: Uint8Array,
    context?: AADContext,
  ) => Promise<string | { text?: string }>;
};

// PostgREST trả bytea dạng "\x<hex>"
function byteaToBytes(v: string): Uint8Array {
  const hex = v.startsWith("\\x") ? v.slice(2) : v;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** Convs mà child là member — parent đọc được nhờ is_parent_of_member (RLS). */
export function useChildConversations(childId: string | undefined) {
  const supabase = useMemo(() => createClient(), []);
  const [items, setItems] = useState<ChildConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!childId) return;
    setLoading(true);
    try {
      const { data: rows, error: e1 } = await supabase
        .from("conversation_members")
        .select("conversation_id, conversations(*)")
        .eq("user_id", childId);
      if (e1) throw e1;

      type Row = {
        conversation_id: string;
        conversations: Conversation | Conversation[] | null;
      };
      const convs = (rows ?? [])
        .map((r) => (r as unknown as Row).conversations)
        .flatMap((c) => (c ? (Array.isArray(c) ? c : [c]) : []))
        .sort((a, b) =>
          (b.last_message_at ?? "").localeCompare(a.last_message_at ?? ""),
        );

      // Peer profile cho DM title
      const convIds = convs.map((c) => c.id);
      const peers: Record<string, ProfileLite | null> = {};
      if (convIds.length) {
        const { data: members } = await supabase
          .from("conversation_members")
          .select(
            "conversation_id, profile:profiles(id, username, display_name, avatar_emoji, avatar_bg, avatar_url)",
          )
          .in("conversation_id", convIds)
          .neq("user_id", childId);
        type MRow = {
          conversation_id: string;
          profile: ProfileLite | ProfileLite[] | null;
        };
        for (const m of (members ?? []) as unknown as MRow[]) {
          const p = Array.isArray(m.profile) ? m.profile[0] : m.profile;
          // DM → 1 peer đầu tiên; group → để null (title = conv.name)
          if (!peers[m.conversation_id]) peers[m.conversation_id] = p ?? null;
        }
      }

      setItems(
        convs.map((c) => ({
          conversation: c,
          peer: c.type === "dm" ? (peers[c.id] ?? null) : null,
        })),
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lỗi tải hội thoại");
    } finally {
      setLoading(false);
    }
  }, [supabase, childId]);

  useEffect(() => {
    // Defer qua microtask: tránh setState đồng bộ trong effect body
    // (react-hooks/set-state-in-effect — refresh() gọi setLoading(true) sync).
    queueMicrotask(() => void refresh());
  }, [refresh]);

  return { items, loading, error, refresh };
}

/** Call logs của con (caller hoặc callee) — metadata only, không nội dung. */
export function useChildCallLogs(childId: string | undefined) {
  const supabase = useMemo(() => createClient(), []);
  const [logs, setLogs] = useState<CallLog[]>([]);
  const [peers, setPeers] = useState<Record<string, ProfileLite | null>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!childId) return;
    setLoading(true);
    try {
      const { data, error: e1 } = await supabase
        .from("call_logs")
        .select("*")
        .or(`caller_id.eq.${childId},callee_id.eq.${childId}`)
        .order("started_at", { ascending: false })
        .limit(50);
      if (e1) throw e1;
      setLogs(data ?? []);

      const peerIds = [
        ...new Set(
          (data ?? []).map((l) =>
            l.caller_id === childId ? l.callee_id : l.caller_id,
          ),
        ),
      ];
      if (peerIds.length) {
        const { data: profs } = await supabase
          .from("profiles")
          .select(
            "id, username, display_name, avatar_emoji, avatar_bg, avatar_url",
          )
          .in("id", peerIds);
        const map: Record<string, ProfileLite | null> = {};
        for (const p of profs ?? []) map[p.id] = p;
        setPeers(map);
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lỗi tải cuộc gọi");
    } finally {
      setLoading(false);
    }
  }, [supabase, childId]);

  useEffect(() => {
    // Defer qua microtask: tránh setState đồng bộ trong effect body
    // (react-hooks/set-state-in-effect — refresh() gọi setLoading(true) sync).
    queueMicrotask(() => void refresh());
  }, [refresh]);

  return { logs, peers, loading, error, refresh };
}

/**
 * Game sessions của con (p1 hoặc p2) — parent đọc được cả 2 phía nhờ
 * game_moves/sessions plaintext + is_parent_of_member (RLS 0023).
 */
export function useChildGameSessions(childId: string | undefined) {
  const supabase = useMemo(() => createClient(), []);
  const [sessions, setSessions] = useState<GameSession[]>([]);
  const [peers, setPeers] = useState<Record<string, ProfileLite | null>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!childId) return;
    setLoading(true);
    try {
      const { data, error: e1 } = await supabase
        .from("game_sessions")
        .select("*")
        .or(`p1_id.eq.${childId},p2_id.eq.${childId}`)
        .order("created_at", { ascending: false })
        .limit(30);
      if (e1) throw e1;
      setSessions((data ?? []) as unknown as GameSession[]);

      const peerIds = [
        ...new Set(
          (data ?? [])
            .map((s) =>
              s.p1_id === childId ? s.p2_id : s.p1_id,
            )
            .filter(Boolean) as string[],
        ),
      ];
      if (peerIds.length) {
        const { data: profs } = await supabase
          .from("profiles")
          .select(
            "id, username, display_name, avatar_emoji, avatar_bg, avatar_url",
          )
          .in("id", peerIds);
        const map: Record<string, ProfileLite | null> = {};
        for (const p of profs ?? []) map[p.id] = p;
        setPeers(map);
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lỗi tải ván game");
    } finally {
      setLoading(false);
    }
  }, [supabase, childId]);

  useEffect(() => {
    queueMicrotask(() => void refresh());
  }, [refresh]);

  return { sessions, peers, loading, error, refresh };
}

/** Giữ đúng trang tin MỚI NHẤT nhưng trả ASC cho MonitorFeed. Query remote đã
 * DESC/LIMIT; helper cũng sort lại để regression test không cần Supabase. */
export function newestMonitorMessagePage<T extends { created_at: string }>(
  rows: T[],
  limit = 500,
): T[] {
  return [...rows]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, limit)
    .reverse();
}

/**
 * Monitor 1 conv của con — fetch messages (RLS parent-of-member) + sender key
 * của CON wrap cho parent (owner_id=child, audience_id=me — cmk_select tự lọc).
 * Tin của con → decrypt qua crypto module (A2); tin peer → locked → LockedBubble.
 */
export function useMonitorMessages(childId: string | undefined, convId: string) {
  const supabase = useMemo(() => createClient(), []);
  const [messages, setMessages] = useState<MonitorMessage[]>([]);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [hasChildKey, setHasChildKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!childId || !convId) return;
    setLoading(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Chưa đăng nhập");

      const [{ data: conv }, { data: msgs }, { data: keyRows }] =
        await Promise.all([
          supabase.from("conversations").select("*").eq("id", convId).maybeSingle(),
          supabase
            .from("messages")
            .select("*")
            .eq("conversation_id", convId)
            .order("created_at", { ascending: false })
            .limit(500),
          supabase
            .from("conversation_member_keys")
            .select("*")
            .eq("conversation_id", convId)
            .eq("owner_id", childId)
            .eq("audience_id", user.id)
            .order("key_version", { ascending: false }),
        ]);

      setConversation(conv ?? null);
      setHasChildKey((keyRows ?? []).length > 0);

      // Thử decrypt tin của con nếu crypto module đã có implementation
      let crypto: MessageCryptoModule = {};
      try {
        crypto = (await import("@/lib/crypto/message")) as MessageCryptoModule;
      } catch {
        crypto = {};
      }
      const canDecrypt =
        typeof crypto.getSenderKey === "function" &&
        typeof crypto.decryptMessage === "function" &&
        (keyRows ?? []).length > 0;

      // Sender key theo key_version của TỪNG tin — con rotate → vẫn giải được
      // history (backfill wrap mọi version). Cache per version trong refresh.
      // Cache Promise NGAY trước khi await để mọi tin cùng version chỉ tạo
      // một DB/ECDH request, không phải một request cho mỗi bubble.
      const keyByVersion = new Map<number, Promise<CryptoKey | null>>();
      const keyFor = (v: number) => {
        if (!keyByVersion.has(v)) {
          keyByVersion.set(v, crypto.getSenderKey!(convId, childId, v).catch(() => null));
        }
        return keyByVersion.get(v)!;
      };

      const out: MonitorMessage[] = await Promise.all(
        newestMonitorMessagePage(msgs ?? []).map(async (m) => {
          const isChild = m.sender_id === childId;
          if (!isChild) return { row: m, isChild, locked: true, text: null };
          const senderKey = canDecrypt ? await keyFor(m.key_version) : null;
          if (!senderKey || typeof crypto.decryptMessage !== "function") {
            return { row: m, isChild, locked: false, text: null };
          }
          try {
            const plain = await crypto.decryptMessage(
              senderKey,
              byteaToBytes(m.ciphertext),
              byteaToBytes(m.iv),
              {
                conv: convId,
                msg: m.id,
                sender: m.sender_id,
                key_version: m.key_version,
                type: m.message_type ?? "text",
              },
            );
            const text =
              typeof plain === "string"
                ? plain
                : ((plain as { text?: string }).text ?? null);
            return { row: m, isChild, locked: false, text };
          } catch {
            // AAD/schema/auth failure đều fail-closed thành LockedBubble.
            return { row: m, isChild, locked: true, text: null };
          }
        }),
      );
      setMessages(out);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lỗi tải tin nhắn");
    } finally {
      setLoading(false);
    }
  }, [supabase, childId, convId]);

  useEffect(() => {
    // Defer qua microtask: tránh setState đồng bộ trong effect body
    // (react-hooks/set-state-in-effect — refresh() gọi setLoading(true) sync).
    queueMicrotask(() => void refresh());
  }, [refresh]);

  return { messages, conversation, hasChildKey, loading, error, refresh };
}
