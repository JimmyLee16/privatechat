"use client";

// Tìm user để tạo chat — directory RPC (projection tối thiểu) + gate approved_contacts.
// Child: contact chưa được duyệt và không cùng family → `needsApproval`
// (bấm vẫn tạo conv, nhưng conv ra đời ở trạng thái approval_pending + sinh
// contact_request cho ba mẹ — xem get_or_create_dm 0022). `approvalPending` =
// đã có request pending thật trong DB. Parent: search không gate, nhưng DM với
// bé chưa duyệt giờ cũng ra conv approval_pending (request cho ba mẹ bé).
// TODO(W3-PERF-E): app/(app)/contacts/page.tsx ngoài ownership — effect cần
// deps stable dmPeers key (sorted unique peer ids), không phụ thuộc cả mảng conversations.

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useChatStore } from "@/lib/stores/chat";
import { isParentRole } from "@/lib/stores/family";
import { parentTitleTag } from "@/components/family/_shared";

interface DirectoryProfile {
  id: string;
  username: string;
  display_name: string | null;
  avatar_emoji: string | null;
  avatar_bg: string | null;
}

export interface SearchContact {
  id: string;
  username: string;
  name: string;
  emoji: string;
  bg: string;
  avatarUrl: string | null;
  tag?: string;
  /** child + contact chưa duyệt → conv tạo ra sẽ chờ ba mẹ duyệt */
  needsApproval: boolean;
  /** đã có contact_request pending (conv gated đã tồn tại) */
  approvalPending: boolean;
}

export interface ContactGate {
  /** mình là child (có row child_controls — tạo khi link family) */
  amIChild: boolean;
  /** contact_id mình đã được duyệt (approved_contacts.child_id = me) */
  approved: Set<string>;
  /** user_id cùng family — tin tưởng ngầm định */
  family: Set<string>;
  /** parent_title của member cùng family (chỉ role dad/mom) — tag "Bố"/"Mẹ" */
  familyParentTitles: Map<string, string | null>;
  /** contact_id đang có request pending */
  pendingRequests: Set<string>;
}

const CONTACT_GATE_TTL_MS = 15_000;
const contactGateCache = new Map<
  string,
  { gate: ContactGate; expiresAt: number }
>();
const contactGateInflight = new Map<string, Promise<ContactGate>>();
const contactGateVersions = new Map<string, number>();

/** Invalidate sau mutation family/contact; TTL ngắn xử lý thay đổi từ device khác. */
export function invalidateContactGateCache(uid?: string): void {
  const ids = uid
    ? [uid]
    : [
        ...new Set([
          ...contactGateCache.keys(),
          ...contactGateInflight.keys(),
          ...contactGateVersions.keys(),
        ]),
      ];
  for (const id of ids) {
    contactGateCache.delete(id);
    contactGateInflight.delete(id);
    contactGateVersions.set(id, (contactGateVersions.get(id) ?? 0) + 1);
  }
}

function emptyContactGate(): ContactGate {
  return {
    amIChild: false,
    approved: new Set(),
    family: new Set(),
    familyParentTitles: new Map(),
    pendingRequests: new Set(),
  };
}

async function fetchContactGate(me: string): Promise<ContactGate> {
  const supabase = createClient();
  const [{ data: ctrl }, { data: approved }, { data: myFams }, { data: reqs }] =
    await Promise.all([
      supabase
        .from("child_controls")
        .select("child_id")
        .eq("child_id", me)
        .maybeSingle(),
      supabase
        .from("approved_contacts")
        .select("contact_id")
        .eq("child_id", me),
      supabase.from("family_members").select("family_id").eq("user_id", me),
      supabase
        .from("contact_requests")
        .select("contact_id")
        .eq("child_id", me)
        .eq("status", "pending"),
    ]);

  const famIds = (myFams ?? []).map((r) => r.family_id);
  const { data: famMembers } = famIds.length
    ? await supabase
        .from("family_members")
        .select("user_id, role, parent_title")
        .in("family_id", famIds)
    : { data: [] };

  const familyParentTitles = new Map<string, string | null>();
  for (const r of (famMembers ?? []) as {
    user_id: string;
    role: string;
    parent_title: string | null;
  }[]) {
    if (isParentRole(r.role)) familyParentTitles.set(r.user_id, r.parent_title);
  }

  return {
    amIChild: !!ctrl,
    approved: new Set((approved ?? []).map((r) => r.contact_id)),
    family: new Set((famMembers ?? []).map((r) => r.user_id)),
    familyParentTitles,
    pendingRequests: new Set((reqs ?? []).map((r) => r.contact_id)),
  };
}

/** Gate data của user hiện tại — cache/dedupe theo uid cho search + tạo conv. */
export async function myContactGate(): Promise<ContactGate> {
  const me = useChatStore.getState().me;
  if (!me) return emptyContactGate();

  const cached = contactGateCache.get(me);
  if (cached && cached.expiresAt > Date.now()) return cached.gate;
  const existing = contactGateInflight.get(me);
  if (existing) return existing;

  const version = contactGateVersions.get(me) ?? 0;
  const request: Promise<ContactGate> = fetchContactGate(me)
    .then((gate) => {
      if ((contactGateVersions.get(me) ?? 0) === version) {
        contactGateCache.set(me, {
          gate,
          expiresAt: Date.now() + CONTACT_GATE_TTL_MS,
        });
      }
      return gate;
    })
    .finally(() => {
      if (contactGateInflight.get(me) === request) {
        contactGateInflight.delete(me);
      }
    });
  contactGateInflight.set(me, request);
  return request;
}

/** Directory RPC — stranger chỉ exact username; prefix chỉ trong quan hệ visible. */
export function useUserSearch(query: string) {
  const me = useChatStore((s) => s.me);
  const [results, setResults] = useState<SearchContact[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!me) return;
    let alive = true;
    const controller = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const supabase = createClient();
        // types/database.ts do coordinator cập nhật sau migration 0052 (R2).
        const rpc = supabase.rpc as unknown as (
          fn: "get_directory_profiles",
          args: { p_query: string },
        ) => {
          abortSignal(signal: AbortSignal): Promise<{
            data: DirectoryProfile[] | null;
            error: { message: string } | null;
          }>;
        };
        const [{ data: rows, error }, gate] = await Promise.all([
          rpc("get_directory_profiles", { p_query: query.trim() }).abortSignal(
            controller.signal,
          ),
          myContactGate(),
        ]);
        if (!alive) return;
        if (error) {
          setResults([]);
          return;
        }
        const trusted = (id: string) =>
          gate.approved.has(id) || gate.family.has(id);

        const rowIds = (rows ?? []).map((r) => r.id);
        const { data: avatarRows } = rowIds.length
          ? await supabase
              .from("profiles")
              .select("id,avatar_url")
              .in("id", rowIds)
          : { data: [] as { id: string; avatar_url: string | null }[] };
        const avatarById = new Map(
          (avatarRows ?? []).map((p) => [p.id, p.avatar_url] as const),
        );

        setResults(
          (rows ?? []).map((r) => ({
            id: r.id,
            username: r.username,
            name: r.display_name ?? r.username,
            emoji: r.avatar_emoji ?? "🙂",
            bg: r.avatar_bg ?? "bg-surface-2",
            avatarUrl: avatarById.get(r.id) ?? null,
            // Cùng family + role dad/mom → tag "Bố"/"Mẹ"/"Phụ huynh" (0030)
            tag: gate.familyParentTitles.has(r.id)
              ? parentTitleTag(gate.familyParentTitles.get(r.id))
              : undefined,
            approvalPending: gate.pendingRequests.has(r.id),
            needsApproval:
              gate.amIChild &&
              !trusted(r.id) &&
              !gate.pendingRequests.has(r.id),
          })),
        );
      } catch {
        // Abort của request cũ và lỗi network đều không được ghi đè kết quả mới.
        if (alive) setResults([]);
      } finally {
        if (alive) setLoading(false);
      }
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
      controller.abort();
    };
  }, [query, me]);

  return { results, loading };
}

export interface CreatedConv {
  id: string;
  /** DM conv sinh ra ở trạng thái chờ ba mẹ duyệt (approval_pending). */
  pending: boolean;
  /** group: số member chưa duyệt đang chờ ba mẹ duyệt (request mới qua RPC
   *  hoặc request pending có sẵn từ trước). */
  pendingCount: number;
}

/**
 * RPC request_group_member — xin thêm user vào group conv. Server quyết có
 * cần duyệt không + tự tạo contact_request đúng hướng (con → ba mẹ mình,
 * adult thêm bé chưa duyệt → ba mẹ bé; thay cho insert client-side chỉ chạy
 * được khi caller là con). Raises trong error.message: 'not_member' (mình
 * không thuộc conv), 'already_member' (đã ở trong), 'not_needed' (không cần
 * duyệt → caller fallback insert member thường), 'already_pending' (đã có
 * request chờ). types/database.ts chưa có signature → cast cục bộ (coordinator
 * sẽ thêm type sau).
 */
export async function requestGroupMember(
  convId: string,
  userId: string,
): Promise<{ data: unknown; error: { message: string } | null }> {
  const supabase = createClient();
  const rpc = supabase.rpc as unknown as (
    fn: "request_group_member",
    args: { p_conv: string; p_user: string },
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
  const result = await rpc("request_group_member", {
    p_conv: convId,
    p_user: userId,
  });
  if (!result.error) invalidateContactGateCache();
  return result;
}

/**
 * Fire-and-forget: báo server push ping "request" tới parents của các
 * contact_request pending trên conv (server tự verify + resolve parents —
 * client không gửi user_ids). Gọi sau khi tạo/reopen conv pending hoặc sau
 * RPC request_group_member có người chờ duyệt.
 */
export function notifyContactRequests(convId: string): void {
  void (async () => {
    const supabase = createClient();
    const { data: requests, error } = await supabase
      .from("contact_requests")
      .select("id")
      .eq("conversation_id", convId)
      .eq("status", "pending");
    if (error) return;
    await Promise.all(
      (requests ?? []).map((request) =>
        fetch("/api/family/contacts/notify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversation_id: convId,
            request_id: request.id,
            event_id: `request:${request.id}`,
          }),
        }).catch(() => {}),
      ),
    );
  })().catch(() => {});
}

/**
 * Tạo DM/group — DM qua RPC get_or_create_dm (server dedup dm_key + rejoin
 * conv cũ; 0022: child + contact chưa duyệt → conv approval_pending + sinh
 * contact_request thay vì not_allowed; adult → bé chưa duyệt giờ cũng ra conv
 * approval_pending, cả hai là member). Group: member trusted (đã duyệt/cùng
 * family) insert thẳng, còn lại qua RPC request_group_member — auto-join khi
 * ba mẹ duyệt.
 */
export async function createConversation(
  memberIds: string[],
  opts: { name?: string; emoji?: string } = {},
): Promise<CreatedConv> {
  const supabase = createClient();
  const me = useChatStore.getState().me;
  if (!me) throw new Error("Chưa đăng nhập");

  if (memberIds.length === 1) {
    const { data, error } = await supabase.rpc("get_or_create_dm", {
      p_peer: memberIds[0],
    });
    if (error) {
      if (error.message.includes("pending_approval"))
        throw new Error("Người này đang chờ phụ huynh duyệt");
      if (error.message.includes("not_allowed"))
        throw new Error("Chưa được phụ huynh cho phép");
      throw error;
    }
    const convId = data as string;
    // Conv mới tạo hoặc rejoin — check cờ pending để UI báo đúng.
    const { data: conv } = await supabase
      .from("conversations")
      .select("approval_pending")
      .eq("id", convId)
      .maybeSingle();
    if (conv?.approval_pending === true) {
      invalidateContactGateCache();
      // Push ping "request" tới parents (con↔con → đủ cả 2 phía) — best-effort.
      notifyContactRequests(convId);
    }
    await useChatStore.getState().refreshConversations();
    return {
      id: convId,
      pending: conv?.approval_pending === true,
      pendingCount: 0,
    };
  }

  // KHÔNG .select() sau insert — conv_select/cm_select yêu cầu is_conv_member
  // mà conv mới chưa có member → read-back 403 dù insert đã OK. Tự gen id.
  const gate = await myContactGate();
  // Trusted (đã duyệt / cùng family) → insert thẳng; còn lại hỏi server qua
  // RPC request_group_member (conv mới đã có mình là member nên qua được
  // guard 'not_member') — server tạo request đúng hướng, 'not_needed' thì
  // fallback insert thường, 'already_pending' thì vẫn tính là đang chờ duyệt.
  const trusted = (id: string) => gate.approved.has(id) || gate.family.has(id);
  const directIds = memberIds.filter(trusted);
  const checkIds = memberIds.filter((id) => !trusted(id));

  const convId = crypto.randomUUID();
  const { error } = await supabase.from("conversations").insert({
    id: convId,
    type: "group",
    dm_key: null,
    name: opts.name ?? null,
    avatar_emoji: opts.emoji ?? null,
    created_by: me,
  });
  if (error) throw error;

  const { error: mErr } = await supabase.from("conversation_members").insert(
    [me, ...directIds].map((uid) => ({
      conversation_id: convId,
      user_id: uid,
      role: uid === me ? "admin" : "member",
    })),
  );
  if (mErr) throw mErr;

  // Member chưa duyệt → RPC xin ba mẹ duyệt, auto-join khi được duyệt
  // (approve route upsert member theo conversation_id).
  const rpcResults = await Promise.all(
    checkIds.map((uid) =>
      requestGroupMember(convId, uid).then((r) => ({ uid, error: r.error })),
    ),
  );
  const fallbackIds: string[] = [];
  let pendingCount = 0;
  for (const { uid, error: rErr } of rpcResults) {
    const msg = rErr?.message ?? "";
    if (!rErr || msg.includes("already_pending")) {
      pendingCount++;
    } else if (msg.includes("not_needed")) {
      fallbackIds.push(uid);
    } else if (!msg.includes("already_member")) {
      // already_member = đã trong conv (race hiếm) → bỏ qua; còn lại lỗi thật
      throw new Error(msg);
    }
  }
  if (fallbackIds.length) {
    const { error: fErr } = await supabase.from("conversation_members").insert(
      fallbackIds.map((uid) => ({
        conversation_id: convId,
        user_id: uid,
        role: "member",
      })),
    );
    if (fErr) throw fErr;
  }

  if (pendingCount > 0) {
    // Push ping "request" tới parents của các member đang chờ duyệt.
    notifyContactRequests(convId);
  }
  await useChatStore.getState().refreshConversations();
  return { id: convId, pending: false, pendingCount };
}
