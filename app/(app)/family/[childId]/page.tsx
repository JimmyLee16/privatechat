"use client";

// /family/[childId] — chi tiết con: convs + call logs (metadata).
// Tin nhắn peer 🔒 — chỉ tin con gửi mới decrypt được (monitor view bên trong).
import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  useChildCallLogs,
  useChildConversations,
  useChildGameSessions,
} from "@/lib/hooks/use-monitor";
import { useFamily } from "@/lib/hooks/use-family";
import { gameMeta } from "@/lib/games/registry";
import { formatDuration, formatTime } from "@/lib/utils/format";
import {
  Card,
  EmojiAvatar,
  timeAgo,
} from "@/components/family/_shared";
import { Icon, type IconName } from "@/components/ui/Icon";

type Tab = "messages" | "calls" | "games";

function callLabel(l: {
  media: string;
  status: string;
  isOut: boolean;
}): { icon: IconName; text: string; tone: string } {
  const dir = l.isOut ? "đi" : "đến";
  if (l.status === "missed")
    return { icon: "phone-missed", text: "Cuộc gọi nhỡ", tone: "text-rose-400" };
  if (l.status === "declined")
    return {
      icon: "phone-missed",
      text: "Bị từ chối",
      tone: "text-rose-400",
    };
  const media = l.media === "video" ? "video" : "thoại";
  return {
    icon: l.media === "video" ? "video" : "phone",
    text: `Cuộc gọi ${media} ${dir}`,
    tone: l.isOut ? "text-accent" : "text-emerald-400",
  };
}

export default function ChildDetailPage() {
  const { childId } = useParams<{ childId: string }>();
  const { children } = useFamily();
  const child = children.find((c) => c.id === childId);

  const { items: convs, loading: convsLoading } =
    useChildConversations(childId);
  const { logs, peers, loading: logsLoading } = useChildCallLogs(childId);
  const {
    sessions: gameSessions,
    peers: gamePeers,
    loading: gamesLoading,
  } = useChildGameSessions(childId);

  const [tab, setTab] = useState<Tab>("messages");

  const childName = child?.display_name ?? child?.username ?? "Con";
  const convCount = convs.length;

  const rows = useMemo(() => convs, [convs]);

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-40 flex items-center justify-between px-4 h-16 bg-background/80 backdrop-blur-md safe-top">
        <Link
          href="/family"
          aria-label="Quay lại danh sách Gia đình"
          className="w-10 h-10 rounded-full flex items-center justify-center text-foreground hover:bg-surface-2/60 active:scale-95 transition-all"
        >
          <Icon name="back" size={22} />
        </Link>
        <div className="flex items-center gap-2.5 min-w-0">
          <EmojiAvatar
            emoji={child?.avatar_emoji}
            bg={child?.avatar_bg}
            path={child?.avatar_url}
            size={40}
          />
          <div className="flex flex-col text-left min-w-0">
            <h1 className="text-base font-bold tracking-tight text-foreground truncate">
              {childName}
            </h1>
            <span className="text-[11px] text-foreground/55">
              @{child?.username ?? "…"}
            </span>
          </div>
        </div>
        <Link
          href={`/family/${childId}/settings`}
          aria-label={`Cài đặt an toàn cho ${childName}`}
          className="w-10 h-10 rounded-full flex items-center justify-center text-foreground hover:bg-surface-2/60 active:scale-95 transition-all"
        >
          <Icon name="settings" size={22} />
        </Link>
      </header>

      <main className="flex-1 px-4 pt-3 pb-10 space-y-4 max-w-md w-full mx-auto">
        {/* Privacy banner */}
        <section className="bg-surface rounded-2xl p-3.5 border border-line flex items-start gap-3 shadow-sm">
          <div className="w-9 h-9 rounded-full bg-surface-2 flex items-center justify-center shrink-0 text-accent">
            <Icon name="eye" size={20} />
          </div>
          <div className="flex-1">
            <p className="text-xs font-bold text-accent mb-0.5">
              Giám sát tôn trọng quyền riêng tư
            </p>
            <p className="text-[11px] text-foreground/60 leading-relaxed">
              Ba mẹ chỉ xem được tin nhắn {childName} gửi và lịch sử gọi —
              nội dung cuộc gọi và tin của bạn bè vẫn riêng tư.
            </p>
          </div>
        </section>

        {/* Segmented tabs */}
        <nav
          aria-label="Phân loại hoạt động"
          className="bg-surface-2 p-1.5 rounded-full flex items-center gap-1 border border-line"
        >
          {(
            [
              { id: "messages", icon: "message-circle", label: "Tin nhắn" },
              { id: "calls", icon: "phone", label: "Cuộc gọi" },
              { id: "games", icon: "gamepad", label: "Trò chơi" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex-1 min-h-[40px] py-2 px-4 rounded-full text-sm flex items-center justify-center gap-1.5 transition-all duration-200 ${
                tab === t.id
                  ? "bg-accent text-accent-ink font-bold shadow-sm"
                  : "text-foreground/60 hover:text-foreground font-medium"
              }`}
            >
              <Icon name={t.icon} size={18} />
              {t.label}
            </button>
          ))}
        </nav>

        {tab === "messages" && (
          <section className="flex flex-col gap-2 mt-1">
            <div className="flex items-baseline justify-between px-1">
              <h2 className="text-base font-bold text-foreground tracking-tight flex items-center gap-2">
                Tin nhắn gần đây
                <span className="text-[11px] font-semibold text-accent px-2 py-0.5 rounded-full bg-accent/15">
                  {convCount} hội thoại
                </span>
              </h2>
              <span className="text-[11px] text-foreground/50">
                Chỉ hiển thị tin do {childName} gửi
              </span>
            </div>
            <Card className="p-2 divide-y divide-line/60">
              {convsLoading && (
                <p className="p-4 text-sm text-foreground/50 text-center">
                  Đang tải…
                </p>
              )}
              {!convsLoading && rows.length === 0 && (
                <p className="p-6 text-sm text-foreground/50 text-center">
                  Con chưa có cuộc trò chuyện nào
                </p>
              )}
              {rows.map(({ conversation: c, peer }) => {
                const title =
                  c.type === "dm"
                    ? (peer?.display_name ?? peer?.username ?? "DM")
                    : (c.name ?? "Nhóm");
                const avatarEmoji =
                  c.type === "dm" ? (peer?.avatar_emoji ?? "💬") : (c.avatar_emoji ?? "👥");
                const avatarBg =
                  c.type === "dm" ? (peer?.avatar_bg ?? null) : null;
                const avatarUrl =
                  c.type === "dm" ? (peer?.avatar_url ?? null) : (c.avatar_url ?? null);
                return (
                  <Link
                    key={c.id}
                    href={`/family/${childId}/chat/${c.id}`}
                    className="p-3 flex items-center gap-3.5 hover:bg-surface-2/40 rounded-xl transition-colors min-h-[44px]"
                  >
                    <EmojiAvatar emoji={avatarEmoji} bg={avatarBg} path={avatarUrl} size={48} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <h3 className="text-sm font-semibold text-foreground truncate flex items-center gap-1.5">
                          {title}
                          {c.type === "group" && (
                            <Icon
                              name="users"
                              size={15}
                              className="text-foreground/40"
                            />
                          )}
                        </h3>
                        <span className="text-[11px] text-foreground/50 shrink-0">
                          {c.last_message_at ? timeAgo(c.last_message_at) : ""}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded-md bg-surface-2 text-accent text-[10px] font-bold shrink-0">
                          Con gửi:
                        </span>
                        <p className="text-xs text-foreground/55 italic truncate">
                          tin mới nhất · chạm để xem chi tiết
                        </p>
                      </div>
                    </div>
                    <Icon
                      name="chevron-right"
                      size={20}
                      className="text-foreground/30 shrink-0"
                    />
                  </Link>
                );
              })}
            </Card>
          </section>
        )}

        {tab === "calls" && (
          <section className="flex flex-col gap-2 mt-1">
            <div className="flex items-center gap-1.5 px-1">
              <Icon name="phone" size={20} className="text-accent" />
              <h2 className="text-base font-bold text-foreground tracking-tight">
                Cuộc gọi gần đây
              </h2>
            </div>
            <Card className="p-3.5 space-y-3.5">
              {logsLoading && (
                <p className="py-4 text-sm text-foreground/50 text-center">
                  Đang tải…
                </p>
              )}
              {!logsLoading && logs.length === 0 && (
                <p className="py-6 text-sm text-foreground/50 text-center">
                  Chưa có cuộc gọi nào
                </p>
              )}
              {logs.map((l, i) => {
                const isOut = l.caller_id === childId;
                const peerId = isOut ? l.callee_id : l.caller_id;
                const peer = peers[peerId];
                const cl = callLabel({ media: l.media, status: l.status, isOut });
                const dur =
                  l.answered_at && l.ended_at
                    ? formatDuration(
                        (new Date(l.ended_at).getTime() -
                          new Date(l.answered_at).getTime()) /
                          1000,
                      )
                    : null;
                return (
                  <div key={l.id}>
                    {i > 0 && <div className="h-px bg-line/40 w-full mb-3.5" />}
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <EmojiAvatar
                          emoji={peer?.avatar_emoji}
                          bg={peer?.avatar_bg}
                          path={peer?.avatar_url}
                          size={40}
                        />
                        <div className="flex flex-col min-w-0">
                          <div className="flex items-center gap-1.5">
                            <h4 className="text-sm font-semibold text-foreground truncate">
                              {peer?.display_name ?? peer?.username ?? "?"}
                            </h4>
                            <span
                              className={`text-[11px] ${cl.tone} flex items-center gap-0.5 font-medium`}
                            >
                              <Icon name={cl.icon} size={14} />
                              {cl.text}
                            </span>
                          </div>
                          <p className="text-[11px] text-foreground/55 truncate">
                            {dur ? `${dur} · ` : ""}
                            {timeAgo(l.started_at)} lúc{" "}
                            {formatTime(l.started_at)}
                          </p>
                        </div>
                      </div>
                      <div className="w-8 h-8 rounded-full bg-surface-2 flex items-center justify-center shrink-0">
                        <Icon
                          name={l.media === "video" ? "video" : "phone"}
                          size={18}
                          className={cl.tone}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </Card>
          </section>
        )}

        {tab === "games" && (
          <section className="flex flex-col gap-2 mt-1">
            <div className="flex items-center gap-1.5 px-1">
              <span className="text-lg">🎮</span>
              <h2 className="text-base font-bold text-foreground tracking-tight">
                Ván game gần đây
              </h2>
              <span className="text-[11px] text-foreground/50 ml-auto">
                Xem được cả 2 phía
              </span>
            </div>
            <Card className="p-3.5 space-y-3.5">
              {gamesLoading && (
                <p className="py-4 text-sm text-foreground/50 text-center">
                  Đang tải…
                </p>
              )}
              {!gamesLoading && gameSessions.length === 0 && (
                <p className="py-6 text-sm text-foreground/50 text-center">
                  Con chưa chơi ván nào
                </p>
              )}
              {gameSessions.map((g, i) => {
                const meta = gameMeta(g.game_type);
                const oppId = g.p1_id === childId ? g.p2_id : g.p1_id;
                const peer = oppId ? gamePeers[oppId] : null;
                const label =
                  g.status === "finished"
                    ? g.winner_id === childId
                      ? { text: "🏆 Thắng", tone: "text-emerald-400" }
                      : g.winner_id
                        ? { text: "😢 Thua", tone: "text-rose-400" }
                        : { text: "🤝 Hoà", tone: "text-foreground/60" }
                    : g.status === "active"
                      ? { text: "▶️ Đang chơi", tone: "text-accent" }
                      : g.status === "pending"
                        ? { text: "⏳ Chờ nhận", tone: "text-foreground/50" }
                        : { text: "✖️ Đã huỷ", tone: "text-foreground/40" };
                return (
                  <div key={g.id}>
                    {i > 0 && <div className="h-px bg-line/40 w-full mb-3.5" />}
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-10 h-10 rounded-2xl flex items-center justify-center text-xl shrink-0 ${meta.bg}`}
                        >
                          {meta.emoji}
                        </span>
                        <div className="flex flex-col min-w-0">
                          <div className="flex items-center gap-1.5">
                            <h4 className="text-sm font-semibold text-foreground truncate">
                              {meta.name}
                            </h4>
                            <span
                              className={`text-[11px] ${label.tone} font-medium`}
                            >
                              {label.text}
                            </span>
                          </div>
                          <p className="text-[11px] text-foreground/55 truncate">
                            {peer
                              ? `với ${peer.display_name ?? peer.username}`
                              : oppId
                                ? "với bạn"
                                : "chưa có đối thủ"}{" "}
                            · {timeAgo(g.created_at)}
                          </p>
                        </div>
                      </div>
                      {g.status === "finished" && (
                        <EmojiAvatar
                          emoji={peer?.avatar_emoji}
                          bg={peer?.avatar_bg}
                          path={peer?.avatar_url}
                          size={36}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </Card>
          </section>
        )}

        {/* Quick actions → settings */}
        <section className="mt-2 grid grid-cols-2 gap-2.5">
          <Link
            href={`/family/${childId}/settings`}
            className="bg-surface rounded-2xl p-3 border border-line flex flex-col justify-between gap-2 hover:border-accent/40 transition-colors min-h-[44px]"
          >
            <div className="flex items-center justify-between">
              <span className="text-indigo-300">
                <Icon name="moon" size={20} />
              </span>
            </div>
            <div>
              <span className="text-[11px] text-foreground/55 block">
                Giờ nghỉ & giới hạn
              </span>
              <p className="text-sm text-foreground font-bold">Cài đặt →</p>
            </div>
          </Link>
          <Link
            href={`/family/${childId}/settings`}
            className="bg-surface rounded-2xl p-3 border border-line flex flex-col justify-between gap-2 hover:border-accent/40 transition-colors min-h-[44px]"
          >
            <div className="flex items-center justify-between">
              <span className="text-accent">
                <Icon name="shield" size={20} />
              </span>
            </div>
            <div>
              <span className="text-[11px] text-foreground/55 block">
                Danh bạ & giám sát
              </span>
              <p className="text-sm text-foreground font-bold">Cài đặt →</p>
            </div>
          </Link>
        </section>

        <footer className="mt-3 text-center px-4 py-3">
          <p className="text-[11px] text-foreground/40">
            PrivateChat Family Edition · Bảo vệ quyền riêng tư & an toàn cho con
            🛡️
          </p>
        </footer>
      </main>
    </div>
  );
}
