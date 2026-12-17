import { create } from "zustand";
import type {
  ChildControls,
  ContactRequest,
  Database,
  Family,
  Profile,
  Tables,
} from "@/types/database";

// Profile rút gọn đủ cho UI (avatar emoji + tên)
export type ProfileLite = Pick<
  Profile,
  "id" | "username" | "display_name" | "avatar_emoji" | "avatar_bg" | "avatar_url"
>;

// Role model mới (redesign role family): 'dad'/'mom' mới là parent (quyền
// đọc tin nhắn con, duyệt contact request, mời thành viên); 'family_member'
// = thành viên mở rộng không có quyền parent.
export type MemberRole = "dad" | "mom" | "child" | "family_member";
export type ParentRole = "dad" | "mom";

/** Type guard: chỉ dad/mom đếm là parent — dùng cho mọi gate quyền parent. */
export function isParentRole(
  r: MemberRole | string | null | undefined,
): r is ParentRole {
  return r === "dad" || r === "mom";
}

// Member của family kèm profile
export type FamilyMemberRow = {
  user_id: string;
  role: MemberRole;
  added_at: string;
  /** Nhãn bố/mẹ (0030) — display-only, null = "Phụ huynh" */
  parent_title?: string | null;
  profile: ProfileLite | null;
};

// contact_request join profiles của con + contact (+ conv cho label DM/group,
// + decider = profile người duyệt cho dòng "Bố/Mẹ đã duyệt lúc…" ở request đã
// quyết — decided_by/decided_at nằm sẵn trong ContactRequest row).
export type PendingRequest = ContactRequest & {
  child: ProfileLite | null;
  contact: ProfileLite | null;
  conversation: Pick<Tables<"conversations">, "type" | "name"> | null;
  decider: ProfileLite | null;
};

// Row family_invites — bảng mời dad/mom/family_member vào family (0033)
export type FamilyInviteRow =
  Database["public"]["Tables"]["family_invites"]["Row"];

interface FamilyData {
  family: Family | null;
  myRole: MemberRole | null;
  members: FamilyMemberRow[];
  children: ProfileLite[];
  requests: PendingRequest[];
  /** Requests đã quyết gần đây (approved/denied ≤30 ngày) — audit "ai duyệt". */
  decidedRequests: PendingRequest[];
}

interface FamilyState extends FamilyData {
  loading: boolean;
  error: string | null;
  /** Giữ tên từ skeleton: số request đang chờ (badge) */
  pendingRequests: number;
  controls: Record<string, ChildControls>; // childId → controls
  /** Lời mời pending cho TÔI (invitee) — useFamilyInvites (0033) */
  invites: FamilyInviteRow[];
  invitesLoading: boolean;
  /** true sau khi query family_members của mình xong — phân biệt
   *  "chưa check" (loading) vs "checked, không có row" (unlinked). */
  membershipChecked: boolean;
  setMembership: (role: MemberRole | null) => void;
  setInvites: (rows: FamilyInviteRow[]) => void;
  setInvitesLoading: (b: boolean) => void;
  setData: (d: Partial<FamilyData>) => void;
  setControls: (childId: string, c: ChildControls) => void;
  setPendingRequests: (n: number) => void;
  setLoading: (b: boolean) => void;
  setError: (e: string | null) => void;
  reset: () => void;
}

const emptyData: FamilyData = {
  family: null,
  myRole: null,
  members: [],
  children: [],
  requests: [],
  decidedRequests: [],
};

export const useFamilyStore = create<FamilyState>((set) => ({
  ...emptyData,
  loading: true,
  error: null,
  pendingRequests: 0,
  controls: {},
  membershipChecked: false,
  invites: [],
  invitesLoading: false,
  setMembership: (role) =>
    set({ myRole: role, membershipChecked: true }),
  setInvites: (invites) => set({ invites }),
  setInvitesLoading: (invitesLoading) => set({ invitesLoading }),
  setData: (d) =>
    set((s) => ({
      ...d,
      pendingRequests: (d.requests ?? s.requests).length,
    })),
  setControls: (childId, c) =>
    set((s) => ({ controls: { ...s.controls, [childId]: c } })),
  setPendingRequests: (pendingRequests) => set({ pendingRequests }),
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),
  reset: () =>
    set({
      ...emptyData,
      loading: false,
      error: null,
      pendingRequests: 0,
      membershipChecked: false,
      invites: [],
      invitesLoading: false,
    }),
}));
