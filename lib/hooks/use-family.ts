"use client";

import { useCallback, useEffect, useMemo } from "react";
import { createClient } from "@/lib/supabase/client";
import { subscribeContactRequests } from "@/lib/realtime/channels";
import { invalidateContactGateCache } from "@/lib/hooks/use-user-search";
import {
  isParentRole,
  useFamilyStore,
  type FamilyMemberRow,
  type MemberRole,
  type PendingRequest,
  type ProfileLite,
} from "@/lib/stores/family";
import type { ChildControls, Database, Family } from "@/types/database";

const PROFILE_COLS = "id, username, display_name, avatar_emoji, avatar_bg, avatar_url";

type MemberJoin = {
  family_id: string;
  user_id: string;
  role: MemberRole;
  added_at: string;
  parent_title: string | null;
  profile: ProfileLite | ProfileLite[] | null;
};

type FamilyProjection = Omit<Family, "invite_code">;

type FamilyInviteSecret = {
  code: string | null;
  expires_at: string | null;
};

type MyMembership = {
  family_id: string;
  role: MemberRole;
  families: FamilyProjection | FamilyProjection[] | null;
};

function pickOne<T>(v: T | T[] | null | undefined): T | null {
  if (!v) return null;
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

const CHILD_CONTROLS_TTL_MS = 15_000;
const childControlsCache = new Map<
  string,
  { controls: ChildControls | null; expiresAt: number }
>();
const childControlsInflight = new Map<
  string,
  Promise<ChildControls | null>
>();
const childControlsVersions = new Map<string, number>();

async function queryChildControls(uid: string): Promise<ChildControls | null> {
  const { data, error } = await createClient()
    .from("child_controls")
    .select("*")
    .eq("child_id", uid)
    .maybeSingle();
  if (error) throw error;
  return data;
}

function loadChildControls(
  uid: string,
  force = false,
): Promise<ChildControls | null> {
  const cached = childControlsCache.get(uid);
  if (!force && cached && cached.expiresAt > Date.now()) {
    return Promise.resolve(cached.controls);
  }
  const existing = childControlsInflight.get(uid);
  if (existing) return existing;
  if (force) childControlsCache.delete(uid);

  const version = childControlsVersions.get(uid) ?? 0;
  const request: Promise<ChildControls | null> = queryChildControls(uid)
    .then((controls) => {
      if ((childControlsVersions.get(uid) ?? 0) === version) {
        childControlsCache.set(uid, {
          controls,
          expiresAt: Date.now() + CHILD_CONTROLS_TTL_MS,
        });
      }
      return controls;
    })
    .finally(() => {
      if (childControlsInflight.get(uid) === request) {
        childControlsInflight.delete(uid);
      }
    });
  childControlsInflight.set(uid, request);
  return request;
}

/** Snapshot controls dùng chung cho family/chat/games/filter/screen-time. */
export function childControlsFor(uid: string): Promise<ChildControls | null> {
  return loadChildControls(uid);
}

function primeChildControls(uid: string, controls: ChildControls): void {
  childControlsVersions.set(uid, (childControlsVersions.get(uid) ?? 0) + 1);
  childControlsInflight.delete(uid);
  childControlsCache.set(uid, {
    controls,
    expiresAt: Date.now() + CHILD_CONTROLS_TTL_MS,
  });
}

function invalidateChildControls(uid: string): void {
  childControlsVersions.set(uid, (childControlsVersions.get(uid) ?? 0) + 1);
  childControlsInflight.delete(uid);
  childControlsCache.delete(uid);
}

const membershipInflight = new Map<string, Promise<MyMembership | null>>();

/** Dedupe snapshot membership khi useFamily + useFamilyMembership cùng mount. */
function myMembershipSnapshot(uid: string): Promise<MyMembership | null> {
  const existing = membershipInflight.get(uid);
  if (existing) return existing;
  const request: Promise<MyMembership | null> = (async () => {
    const { data: mems, error } = await createClient()
      .from("family_members")
      .select(
        `family_id, role, families(id, name, invite_expires_at, created_by, created_at)`,
      )
      .eq("user_id", uid);
    if (error) throw error;
    return (mems?.[0] as MyMembership | undefined) ?? null;
  })().finally(() => {
    if (membershipInflight.get(uid) === request) membershipInflight.delete(uid);
  });
  membershipInflight.set(uid, request);
  return request;
}

/**
 * useFamily — dữ liệu màn /family:
 * family hiện tại (invite code), members, children, pending contact_requests,
 * child_controls của các con. Tất cả qua browser client + RLS.
 */
export function useFamily() {
  const supabase = useMemo(() => createClient(), []);
  const store = useFamilyStore();

  const refresh = useCallback(async () => {
    store.setLoading(true);
    store.setError(null);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        invalidateContactGateCache();
        store.reset();
        return;
      }

      // Membership → projection KHÔNG chứa invite_code (0052). Snapshot này
      // được dedupe với useFamilyMembership khi Settings mount đồng thời.
      const mem = await myMembershipSnapshot(user.id);
      if (!mem) {
        invalidateContactGateCache(user.id);
        store.reset();
        return;
      }
      const familyRow = pickOne(mem.families);
      const baseFamily: Family | null = familyRow
        ? { ...familyRow, invite_code: null }
        : null;

      // Sau membership, các nhánh độc lập chạy song song. Controls chỉ chờ
      // members/children, không chờ invite hay contact requests.
      const familyPromise = (async (): Promise<Family | null> => {
        let family = baseFamily;
        if (family && isParentRole(mem.role)) {
          // types/database.ts do coordinator cập nhật sau migration 0052 (R2).
          const rpc = supabase.rpc as unknown as (
            fn: "get_family_invite_code",
            args: { p_family: string },
          ) => Promise<{
            data: FamilyInviteSecret[] | null;
            error: { message: string } | null;
          }>;
          const { data: inviteRows, error: inviteErr } = await rpc(
            "get_family_invite_code",
            { p_family: mem.family_id },
          );
          if (inviteErr) {
            // Root bị revoke chỉ khóa invite secret; dashboard/monitor vẫn tải tiếp.
            if (!inviteErr.message.includes("family_not_verified")) throw inviteErr;
            family = { ...family, invite_code: null };
          } else {
            const invite = inviteRows?.[0];
            family = {
              ...family,
              invite_code: invite?.code ?? null,
              invite_expires_at: invite?.expires_at ?? null,
            };
          }
        }
        return family;
      })();

      const membersPromise = (async () => {
        // Mọi member + profile (RLS: is_family_member)
        const { data: memberRows } = await supabase
          .from("family_members")
          .select(`family_id, user_id, role, added_at, parent_title, profile:profiles(${PROFILE_COLS})`)
          .eq("family_id", mem.family_id);
        const members: FamilyMemberRow[] = (memberRows ?? []).map((m) => {
          const r = m as unknown as MemberJoin;
          return {
            user_id: r.user_id,
            role: r.role,
            added_at: r.added_at,
            parent_title: r.parent_title,
            profile: pickOne(r.profile),
          };
        });
        const children = members
          .filter((m) => m.role === "child")
          .map((m) => m.profile)
          .filter((p): p is ProfileLite => !!p);
        return { members, children };
      })();

      const controlsPromise = membersPromise.then(async ({ children }) => {
        // child_controls của các con (RLS: is_parent_of)
        const controls: Record<string, ChildControls> = {};
        if (children.length) {
          const { data: ctrlRows } = await supabase
            .from("child_controls")
            .select("*")
            .in(
              "child_id",
              children.map((c) => c.id),
            );
          for (const c of ctrlRows ?? []) controls[c.child_id] = c;
        }
        return controls;
      });

      const requestsPromise = (async (): Promise<PendingRequest[]> => {
        // Pending contact_requests + decider/conv joins.
        const { data: reqs } = await supabase
          .from("contact_requests")
          .select(
            `*, child:profiles!contact_requests_child_id_fkey(${PROFILE_COLS}), contact:profiles!contact_requests_contact_id_fkey(${PROFILE_COLS}), conversation:conversations!contact_requests_conversation_id_fkey(type, name), decider:profiles!contact_requests_decided_by_fkey(${PROFILE_COLS})`,
          )
          .eq("status", "pending")
          .order("requested_at", { ascending: false });
        return (reqs ?? []) as unknown as PendingRequest[];
      })();

      const decidedPromise = (async (): Promise<PendingRequest[]> => {
        // Requests ĐÃ QUYẾT 30 ngày gần nhất — audit "Bố/Mẹ đã duyệt lúc…"
        const decidedCutoff = new Date(
          Date.now() - 30 * 24 * 60 * 60 * 1000,
        ).toISOString();
        const { data: decidedRows } = await supabase
          .from("contact_requests")
          .select(
            `*, child:profiles!contact_requests_child_id_fkey(${PROFILE_COLS}), contact:profiles!contact_requests_contact_id_fkey(${PROFILE_COLS}), conversation:conversations!contact_requests_conversation_id_fkey(type, name), decider:profiles!contact_requests_decided_by_fkey(${PROFILE_COLS})`,
          )
          .neq("status", "pending")
          .gte("decided_at", decidedCutoff)
          .order("decided_at", { ascending: false })
          .limit(10);
        return (decidedRows ?? []) as unknown as PendingRequest[];
      })();

      const [family, { members, children }, requests, decidedRequests, controls] =
        await Promise.all([
          familyPromise,
          membersPromise,
          requestsPromise,
          decidedPromise,
          controlsPromise,
        ]);

      store.setData({
        family,
        myRole: mem.role,
        members,
        children,
        requests,
        decidedRequests,
      });
      for (const [childId, c] of Object.entries(controls)) {
        store.setControls(childId, c);
        primeChildControls(childId, c);
      }
      invalidateContactGateCache(user.id);
    } catch (e) {
      store.setError(e instanceof Error ? e.message : "Lỗi tải dữ liệu gia đình");
    } finally {
      store.setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Realtime: request mới (con vừa tạo) hoặc quyết định từ device khác của
  // parent → refresh list. RLS scope tự lọc rows parent được thấy.
  const familyId = useFamilyStore((s) => s.family?.id);
  useEffect(() => {
    if (!familyId) return;
    return subscribeContactRequests(`fam:${familyId}`, () => void refresh());
  }, [familyId, refresh]);

  // ---- Actions ----

  /** Parent duyệt / từ chối request qua API route (verify is_parent_of server-side) */
  const decideRequest = useCallback(
    async (requestId: string, approve: boolean) => {
      const res = await fetch(
        `/api/family/contacts/${approve ? "approve" : "reject"}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ request_id: requestId }),
        },
      );
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? "Lỗi xử lý yêu cầu");
      }
      invalidateContactGateCache();
      await refresh();
    },
    [refresh],
  );

  /** Parent rotate invite code → {code, expires_at} */
  const rotateInvite = useCallback(async () => {
    const res = await fetch("/api/family/invite/rotate", { method: "POST" });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error ?? "Không đổi được mã");
    await refresh();
    return j as { code: string; expires_at: string };
  }, [refresh]);

  /** Parent tạo tài khoản con → trả {child_id, username, initial_password} */
  const createChild = useCallback(
    async (input: {
      username: string;
      display_name?: string;
      avatar_emoji?: string;
      avatar_bg?: string;
    }) => {
      const res = await fetch("/api/family/child", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Không tạo được tài khoản con");
      await refresh();
      return j as {
        child_id: string;
        username: string;
        initial_password: string;
        family_id: string;
      };
    },
    [refresh],
  );

  /** Parent update child_controls (RLS is_parent_of) */
  const updateControls = useCallback(
    async (childId: string, patch: Partial<ChildControls>) => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const { error } = await supabase
        .from("child_controls")
        .update({ ...patch, updated_by: user?.id })
        .eq("child_id", childId);
      if (error) throw error;
      const current = useFamilyStore.getState().controls[childId];
      if (current) {
        const next = { ...current, ...patch };
        store.setControls(childId, next);
        primeChildControls(childId, next);
      } else {
        invalidateChildControls(childId);
      }
    },
    [supabase, store],
  );

  return {
    family: store.family,
    myRole: store.myRole,
    members: store.members,
    children: store.children,
    requests: store.requests,
    decidedRequests: store.decidedRequests,
    pendingRequests: store.pendingRequests,
    controls: store.controls,
    loading: store.loading,
    error: store.error,
    refresh,
    decideRequest,
    rotateInvite,
    createChild,
    updateControls,
  };
}

/** useChildControls — controls của 1 con (cho settings page + quiet-hours UI
 * của chính con — cc_select cho child đọc row mình). childId=null → skip. */
export function useChildControls(childId: string | null) {
  const supabase = useMemo(() => createClient(), []);
  const controls = useFamilyStore((s) => (childId ? s.controls[childId] : undefined));

  const load = useCallback(
    async (force: boolean) => {
      if (!childId) return;
      try {
        const data = await loadChildControls(childId, force);
        if (data) useFamilyStore.getState().setControls(childId, data);
      } catch {
        // Giữ semantics cũ: lỗi controls không chặn chat/settings.
      }
    },
    [childId],
  );
  const refresh = useCallback(() => load(true), [load]);

  useEffect(() => {
    void load(false);
  }, [load]);

  const update = useCallback(
    async (patch: Partial<ChildControls>) => {
      if (!childId) return;
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const { error } = await supabase
        .from("child_controls")
        .update({ ...patch, updated_by: user?.id })
        .eq("child_id", childId);
      if (error) throw error;
      const current = useFamilyStore.getState().controls[childId];
      if (current) {
        const next = { ...current, ...patch };
        useFamilyStore.getState().setControls(childId, next);
        primeChildControls(childId, next);
      } else {
        invalidateChildControls(childId);
      }
    },
    [supabase, childId],
  );

  return { controls: controls ?? null, refresh, update };
}

/**
 * useFamilyMembership — query nhẹ: user hiện tại đã thuộc family nào chưa.
 * Khác useFamily (load full dashboard cho parent) — cái này chỉ 1 select.
 * State sống trong familyStore (share giữa banner /chats + row /settings;
 * tránh React setState-in-effect).
 * Dùng cho: banner "nhập mã gia đình" — gap flow B: con register xong nhưng
 * chưa có mã → vẫn link được sau.
 */
export function useFamilyMembership(): {
  status: "loading" | "linked" | "unlinked";
  role: MemberRole | null;
  refresh: () => void;
} {
  const supabase = useMemo(() => createClient(), []);
  const checked = useFamilyStore((s) => s.membershipChecked);
  const role = useFamilyStore((s) => s.myRole);

  const refresh = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      invalidateContactGateCache();
      useFamilyStore.getState().setMembership(null);
      return;
    }
    try {
      const mem = await myMembershipSnapshot(user.id);
      useFamilyStore.getState().setMembership(mem?.role ?? null);
    } catch {
      // Giữ semantics query nhẹ cũ: lỗi đọc membership → unlinked.
      useFamilyStore.getState().setMembership(null);
    }
    invalidateContactGateCache(user.id);
  }, [supabase]);

  useEffect(() => {
    if (!checked) void refresh();
  }, [checked, refresh]);

  return {
    status: !checked ? "loading" : role ? "linked" : "unlinked",
    role,
    refresh,
  };
}

/** Row family_invites (types/database.ts) — lời mời vào family. */
export type FamilyInviteRow =
  Database["public"]["Tables"]["family_invites"]["Row"];

/**
 * useFamilyInvites — danh sách lời mời pending cho TÔI (invitee). Query
 * trực tiếp bảng family_invites qua browser client (RLS cho invitee select);
 * accept/decline gọi API route — server verify + xử lý membership.
 * Accept xong: setMembership(role_to_assign) cập nhật myRole ngay vào
 * familyStore (banner/gate đổi tức thì); members/family dashboard load lại
 * khi UI vào màn /family (useFamily refresh on mount).
 */
export function useFamilyInvites(): {
  invites: FamilyInviteRow[];
  loading: boolean;
  refresh: () => Promise<void>;
  accept: (inviteId: string) => Promise<{ ok: boolean; error?: string }>;
  decline: (inviteId: string) => Promise<{ ok: boolean; error?: string }>;
} {
  const supabase = useMemo(() => createClient(), []);
  const invites = useFamilyStore((s) => s.invites);
  const loading = useFamilyStore((s) => s.invitesLoading);

  const refresh = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const store = useFamilyStore.getState();
    if (!user) {
      store.setInvites([]);
      return;
    }
    store.setInvitesLoading(true);
    try {
      const { data, error } = await supabase
        .from("family_invites")
        .select("*")
        .eq("invitee_id", user.id)
        .eq("status", "pending")
        .order("created_at", { ascending: false });
      if (error) throw error;
      store.setInvites((data ?? []) as FamilyInviteRow[]);
    } catch {
      // Lỗi load invites không chặn UI — lần refresh sau sẽ thử lại
      store.setInvites([]);
    } finally {
      store.setInvitesLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Chấp nhận lời mời → role mới cập nhật ngay vào familyStore. */
  const accept = useCallback(
    async (inviteId: string): Promise<{ ok: boolean; error?: string }> => {
      const res = await fetch("/api/family/invites/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invite_id: inviteId }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        return { ok: false, error: j.error ?? "Không chấp nhận được lời mời" };
      }
      const invite = invites.find((i) => i.id === inviteId);
      useFamilyStore
        .getState()
        .setMembership((invite?.role_to_assign as MemberRole | undefined) ?? null);
      invalidateContactGateCache();
      await refresh();
      return { ok: true };
    },
    [invites, refresh],
  );

  /** Từ chối lời mời — server chỉ đổi status, membership giữ nguyên. */
  const decline = useCallback(
    async (inviteId: string): Promise<{ ok: boolean; error?: string }> => {
      const res = await fetch("/api/family/invites/decline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invite_id: inviteId }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        return { ok: false, error: j.error ?? "Không từ chối được lời mời" };
      }
      await refresh();
      return { ok: true };
    },
    [refresh],
  );

  return { invites, loading, refresh, accept, decline };
}

/**
 * inviteFamilyMember — parent (dad/mom) mời user theo username vào family
 * với role mới ('mom' | 'dad' | 'family_member'). Route tự verify quyền
 * parent + resolve username → tạo row family_invites pending.
 */
export async function inviteFamilyMember(
  username: string,
  role: "mom" | "dad" | "family_member",
): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch("/api/family/invites", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, role }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, error: j.error ?? "Không gửi được lời mời" };
  return { ok: true };
}
