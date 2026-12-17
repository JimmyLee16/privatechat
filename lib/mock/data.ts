// Mock fixtures Phase 2 — dữ liệu giả theo đúng shape DB để build UI.
// Wave 3 thay bằng hooks/stores thật (lib/stores/*, lib/hooks/*).
import type {
  ConvTheme,
  ConvSummary,
  Msg,
  MockProfile,
  PresenceState,
} from "./types";

/* ---------- Helpers ---------- */
const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const dayAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();

/* ---------- Profiles (emoji avatars) ---------- */
export const PROFILES: MockProfile[] = [
  { id: "u-me", username: "nam", name: "Nam", emoji: "🐻",
    bg: "linear-gradient(135deg,#fcd34d,#f59e0b)", role: "parent", tag: "Ba" },
  { id: "u-an", username: "anh", name: "Anh", emoji: "🦊",
    bg: "linear-gradient(135deg,#fdba74,#fb7185)", role: "parent", tag: "Anh trai" },
  { id: "u-vy", username: "baovy", name: "Bảo Vy", emoji: "🐰",
    bg: "linear-gradient(135deg,#d8b4fe,#f9a8d4)", role: "child", tag: "Chị họ" },
  { id: "u-mom", username: "meyeu", name: "Mẹ yêu", emoji: "🐱",
    bg: "linear-gradient(135deg,#f9a8d4,#fb7185)", role: "parent", tag: "Mẹ" },
  { id: "u-minh", username: "minh", name: "Minh", emoji: "🐼",
    bg: "linear-gradient(135deg,#6ee7b7,#22d3ee)", role: "child", tag: "Em trai" },
  { id: "u-lan", username: "lan", name: "Cô Lan", emoji: "🌸",
    bg: "linear-gradient(135deg,#f9a8d4,#c4b5fd)", role: "parent", tag: "Cô" },
  { id: "u-bin", username: "bin", name: "Bin", emoji: "🤖",
    bg: "linear-gradient(135deg,#94a3b8,#38bdf8)", role: "child", tag: "Bạn cùng lớp" },
];

export const ME = PROFILES[0];

export function profile(id: string): MockProfile {
  return PROFILES.find((p) => p.id === id) ?? ME;
}

/* ---------- Presence ---------- */
export const PRESENCE: Record<string, PresenceState> = {
  "u-an": "online",
  "u-vy": "online",
  "u-mom": "away",
  "u-minh": "online",
  "u-lan": "offline",
  "u-bin": "offline",
};

export const LAST_SEEN: Record<string, string> = {
  "u-mom": "hoạt động 20 phút trước",
  "u-lan": "hoạt động hôm qua",
  "u-bin": "hoạt động 2 giờ trước",
};

/* ---------- Conversations ---------- */
export const CONVERSATIONS: ConvSummary[] = [
  {
    id: "c-an", kind: "dm", name: "Anh", emoji: "🦊",
    bg: "linear-gradient(135deg,#fdba74,#fb7185)",
    theme: "peach", memberIds: ["u-me", "u-an"], peerId: "u-an", unread: 2,
    monitored: true,
  },
  {
    id: "c-nha", kind: "group", name: "Team Nhà", emoji: "🏡",
    bg: "linear-gradient(135deg,#6ee7b7,#14b8a6)",
    theme: "mint", memberIds: ["u-me", "u-mom", "u-an", "u-minh", "u-vy"],
    unread: 0, label: "Gia đình",
  },
  {
    id: "c-vy", kind: "dm", name: "Bảo Vy", emoji: "🐰",
    bg: "linear-gradient(135deg,#d8b4fe,#f9a8d4)",
    theme: "lavender", memberIds: ["u-me", "u-vy"], peerId: "u-vy", unread: 0,
  },
  {
    id: "c-phoenix", kind: "group", name: "Dự án Phoenix", emoji: "🐸",
    bg: "linear-gradient(135deg,#a3e635,#34d399)",
    theme: "sunshine", memberIds: ["u-me", "u-minh", "u-vy"], unread: 5,
    label: "Học tập",
  },
  {
    id: "c-mom", kind: "dm", name: "Mẹ yêu", emoji: "🐱",
    bg: "linear-gradient(135deg,#f9a8d4,#fb7185)",
    theme: "rose", memberIds: ["u-me", "u-mom"], peerId: "u-mom", unread: 0,
  },
  {
    id: "c-lan", kind: "dm", name: "Cô Lan", emoji: "🌸",
    bg: "linear-gradient(135deg,#f9a8d4,#c4b5fd)",
    theme: "lilac", memberIds: ["u-me", "u-lan"], peerId: "u-lan", unread: 0,
  },
];

export function conversation(id: string): ConvSummary | undefined {
  return CONVERSATIONS.find((c) => c.id === id);
}

/* ---------- Messages (tiếng Việt, nhiều ngày) ---------- */
const M = (
  id: string, conv: string, sender: string, text: string | null,
  at: string, extra?: Partial<Msg>,
): Msg => ({
  id, conv_id: conv, sender_id: sender, plaintext: text,
  status: "read", created_at: at, ...extra,
});

export const MESSAGES: Record<string, Msg[]> = {
  "c-an": [
    // Hôm qua
    M("m01", "c-an", "u-an", "Nam ơi mai ba có bận không?", dayAgo(26)),
    M("m02", "c-an", "u-me", "Không con, ba rảnh. Có gì không?", dayAgo(26)),
    M("m03", "c-an", "u-an", "Xe con hết xăng rồi, sáng mai ba chở con đi học với 😅", dayAgo(26)),
    M("m04", "c-an", "u-me", "Ok con, 6h45 xuống nhé 👍", dayAgo(25), {
      reactions: [{ emoji: "❤️", by: "u-an" }],
    }),
    M("m05", "c-an", "u-an", "Dạaaaa 🥰", dayAgo(25)),
    M("m06", "c-an", "u-an", "À ba ơi, con định thi học bổng tháng sau", dayAgo(24)),
    M("m07", "c-an", "u-me", "Hay đó con! Ba mẹ ủng hộ. Cần ba giúp ôn môn nào không?", dayAgo(24)),
    M("m08", "c-an", "u-an", "Toán với Lý nha ba. Cuối tuần mình ôn nha", dayAgo(24)),
    M("m09", "c-an", "u-me", "Hứa rồi đấy 🤝", dayAgo(23)),
    // Hôm nay
    M("m10", "c-an", "u-an", "Ba dậy chưa, con xuống rồi nè", ago(360)),
    M("m11", "c-an", "u-me", "Ba ra liền, 2 phút!", ago(358), { status: "read" }),
    M("m12", "c-an", "u-an", "🏃‍♂️💨", ago(357)),
    M("m13", "c-an", "u-me", "Sáng nay trời lạnh, con mặc áo khoác chưa?", ago(240)),
    M("m14", "c-an", "u-an", "Rồi ba, mẹ bắt mặc 2 cái luôn 😂", ago(239)),
    M("m15", "c-an", "u-an", "Chiều nay con có tiết thể dục, ba nhớ mang giày cho con nha", ago(60)),
    M("m16", "c-an", "u-me", "Ok con. Ba để sẵn trong cốp xe rồi 👌", ago(58), { status: "read" }),
    M("m17", "c-an", "u-an", "Nhớ check file báo cáo tài liệu mật nhé ba", ago(12), {
      status: "sent",
      attachment: { kind: "file", name: "bao_cao_tai_chinh_q3.pdf.enc", size: "2.4 MB" },
    }),
    M("m18", "c-an", "u-an", "Tài liệu đã được khoá bảo mật, ba kiểm tra nhé 🔐", ago(11), { status: "sent" }),
  ],
  "c-nha": [
    M("n01", "c-nha", "u-mom", "Cả nhà ơi, chủ nhật này về quê ăn giỗ ông nha 🏡", dayAgo(30)),
    M("n02", "c-nha", "u-an", "Dạ con đi được ạ", dayAgo(29)),
    M("n03", "c-nha", "u-minh", "Con cũng đi! Con nhớ bà lắm rồi 🥹", dayAgo(29)),
    M("n04", "c-nha", "u-mom", "Tốt 👏 Ba Nam chở cả nhà sáng 7h nhé", dayAgo(28)),
    M("n05", "c-nha", "u-me", "Ok vợ, để ba đổ xăng trước 😄", dayAgo(28)),
    M("n06", "c-nha", "u-vy", "Cho con đi với nha cô chú! Con đang ở nhà bà ngoại", dayAgo(27)),
    M("n07", "c-nha", "u-mom", "Con qua sớm ăn sáng với mình nha Vy", dayAgo(27)),
    M("n08", "c-nha", "u-minh", "🎉🎉🎉", dayAgo(4)),
    M("n09", "c-nha", "u-minh", "Mọi người ơi con vừa được điểm 10 toán!!!", ago(200)),
    M("n10", "c-nha", "u-mom", "Giỏi quá con trai!!! 🎊 Mẹ nấu món ngon ăn mừng", ago(198)),
    M("n11", "c-nha", "u-an", "Pro quá em 🔥", ago(195)),
    M("n12", "c-nha", "u-me", "Ba tự hào về con 😎", ago(190)),
    M("n13", "c-nha", "u-minh", "Hihi cả nhà yêu quá ❤️", ago(188)),
    M("n14", "c-nha", "u-minh", "Tối nay ai chơi cờ với con hông ♟️", ago(30), { status: "sent" }),
  ],
  "c-vy": [
    M("v01", "c-vy", "u-vy", "Chú Nam ơi, con gửi chú bản design mới nè", dayAgo(28)),
    M("v02", "c-vy", "u-vy", "Mockup màn chats xong rồi á 🎨", dayAgo(28), {
      attachment: { kind: "image", name: "chats-list-v2.png", size: "1.1 MB", emoji: "🖼️" },
    }),
    M("v03", "c-vy", "u-me", "Đẹp quá Vy! Màu pastel nhìn thân thiện ghê 😍", dayAgo(27), { status: "read" }),
    M("v04", "c-vy", "u-vy", "Dạ con theo vibe Messenger Kids + LINE á chú 😆", dayAgo(27)),
    M("v05", "c-vy", "u-vy", "Khi nào chú rảnh review giúp con phần màn gọi nha", dayAgo(27)),
    M("v06", "c-vy", "u-me", "Tối nay chú xem nhé 👍", dayAgo(26), { status: "read" }),
  ],
  "c-phoenix": [
    M("p01", "c-phoenix", "u-vy", "Nhóm ơi, deadline bài nhóm thứ 6 tuần này nha 📌", dayAgo(50)),
    M("p02", "c-phoenix", "u-minh", "Chị chia phần đi chị", dayAgo(49)),
    M("p03", "c-phoenix", "u-vy", "Minh làm slide 1-10, anh Nam phần thuyết trình, em làm demo", dayAgo(49)),
    M("p04", "c-phoenix", "u-me", "Oke luôn 👍", dayAgo(48)),
    M("p05", "c-phoenix", "u-minh", "Nhớ nha mọi người, tin nhắn tự huỷ sau 24h ⏳", dayAgo(5)),
    M("p06", "c-phoenix", "u-vy", "Ai chưa làm xong báo sớm nha", ago(400), { status: "sent" }),
    M("p07", "c-phoenix", "u-vy", "Tối mai học chung online nha cả nhóm 📹", ago(90), { status: "sent" }),
    M("p08", "c-phoenix", "u-minh", "Ok chị 💪", ago(85), { status: "sent" }),
    M("p09", "c-phoenix", "u-minh", "Em xong slide rồi nè", ago(20), { status: "sent" }),
    M("p10", "c-phoenix", "u-vy", "Nhanh quá trời 🔥", ago(15), { status: "sent" }),
  ],
  "c-mom": [
    M("mm01", "c-mom", "u-mom", "Anh ơi chiều nay đi chợ giúp em nha", dayAgo(52)),
    M("mm02", "c-mom", "u-me", "Ok em, anh đi lúc 5h", dayAgo(51), { status: "read" }),
    M("mm03", "c-mom", "u-mom", "Mua thêm sữa cho tụi nhỏ nha anh 🥛", dayAgo(51)),
    M("mm04", "c-mom", "u-me", "Nhớ rồi em ❤️", dayAgo(50), { status: "read" }),
    M("mm05", "c-mom", "u-mom", "Tối về ăn cơm không con?", dayAgo(20)),
    M("mm06", "c-mom", "u-me", "Về nha mẹ, con nhớ canh chua của mẹ 😋", dayAgo(20), { status: "read" }),
  ],
  "c-lan": [
    M("l01", "c-lan", "u-lan", "Nam ơi, cô gửi cháu ít bánh trung thu nha", dayAgo(100)),
    M("l02", "c-lan", "u-me", "Dạ cảm ơn cô nhiều ạ ❤️", dayAgo(99), { status: "read" }),
  ],
};

/* ---------- Contacts cho NewChatSheet ---------- */
export interface ContactFixture {
  profile: MockProfile;
  approved: boolean;
  pending?: boolean;
}

export const CONTACTS: ContactFixture[] = [
  { profile: PROFILES[1], approved: true },   // Anh
  { profile: PROFILES[2], approved: true },   // Bảo Vy
  { profile: PROFILES[3], approved: true },   // Mẹ yêu
  { profile: PROFILES[4], approved: true },   // Minh
  { profile: PROFILES[5], approved: true },   // Cô Lan
  { profile: PROFILES[6], approved: false, pending: true }, // Bin — chờ ba mẹ duyệt
];

/* ---------- Theme mặc định cho conv mới ---------- */
export const DEFAULT_THEME: ConvTheme = "sky";

/** Preview text cho conv list (từ tin cuối) */
export function lastMessageOf(convId: string): Msg | undefined {
  const list = MESSAGES[convId];
  return list?.[list.length - 1];
}
