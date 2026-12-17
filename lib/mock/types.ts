// Mock types cho Phase 2 UI — mirror shape dữ liệu thật (types/database.ts)
// và các contract đã freeze trong docs/work-plan.md. Wave 3: swap sang stores thật.

/** 10 preset pastel của conversations.theme_color (generalplan §2.1) */
export type ConvTheme =
  | "sky" | "blue" | "pink" | "mint" | "lavender"
  | "peach" | "coral" | "lilac" | "sunshine" | "rose";

export const CONV_THEMES: ConvTheme[] = [
  "sky", "blue", "pink", "mint", "lavender",
  "peach", "coral", "lilac", "sunshine", "rose",
];

export type PresenceState = "online" | "away" | "offline";

export interface MockProfile {
  id: string;
  username: string;
  name: string;
  /** Avatar = emoji + nền gradient (profiles.avatar_emoji / avatar_bg) */
  emoji: string;
  /** CSS gradient string cho nền avatar */
  bg: string;
  role: "parent" | "child";
  /** Nhãn quan hệ hiển thị kèm tên — 'Ba', 'Mẹ', 'Anh trai'... */
  tag?: string;
}

export type ConvKind = "dm" | "group";

export interface ConvSummary {
  id: string;
  kind: ConvKind;
  /** Tên hiển thị — group: tên nhóm; dm: tên peer */
  name: string;
  emoji: string;
  bg: string;
  theme: ConvTheme;
  memberIds: string[];
  /** dm: id của người kia (để lấy presence/avatar) */
  peerId?: string;
  unread: number;
  /** Nhãn phụ — 'Gia đình', 'Bạn bè'... */
  label?: string;
  /** Ba mẹ đang xem conv của con (monitor mode) */
  monitored?: boolean;
}

/** Frozen interface từ lib/stores/chat.ts (A4) — giữ đúng shape. */
export type MsgStatus = "sending" | "sent" | "read" | "queued";

export interface Msg {
  id: string;
  conv_id: string;
  sender_id: string;
  /** null = không giải được (monitor view → LockedBubble) */
  plaintext: string | null;
  status: MsgStatus;
  created_at: string; // ISO
  reply_to?: string | null;
  /** Emoji reactions đơn giản (message_reactions) */
  reactions?: { emoji: string; by: string }[];
  attachment?: {
    kind: "image" | "file";
    name: string;
    size: string;
    /** mock: emoji dùng làm thumbnail cho image */
    emoji?: string;
  };
}

export interface MockContact {
  profile: MockProfile;
  approved: boolean;
  /** đang chờ parent duyệt */
  pending?: boolean;
}
