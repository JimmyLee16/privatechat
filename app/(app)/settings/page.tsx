"use client";
import { Avatar } from "@/components/ui/Avatar";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Header } from "@/components/ui/Header";
import { Icon, type IconName } from "@/components/ui/Icon";
import { ListRow, RowIcon } from "@/components/ui/ListRow";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Switch } from "@/components/ui/Switch";
import { LinkFamilySheet } from "@/components/family/LinkFamilySheet";
import { parentTitleBadge, roleLabel } from "@/components/family/_shared";
import { BackupSheet } from "@/components/settings/BackupSheet";
import { BlockedSheet } from "@/components/settings/BlockedSheet";
import { DeleteAccountSheet } from "@/components/settings/DeleteAccountSheet";
import { DevicesSheet } from "@/components/settings/DevicesSheet";
import { EnrollSheet } from "@/components/settings/EnrollSheet";
import { ExportSheet } from "@/components/settings/ExportSheet";
import { InstallSheet, useStandalone } from "@/components/settings/InstallSheet";
import { NotifySheet } from "@/components/settings/NotifySheet";
import { NotifyTokensSheet } from "@/components/settings/NotifyTokensSheet";
import { ProfileSheet } from "@/components/settings/ProfileSheet";
import { StorageSheet } from "@/components/settings/StorageSheet";
import { showToast } from "@/lib/push/toast";
import {
  getPushStatus,
  subscribeToPush,
  unsubscribeFromPush,
  type PushStatus,
} from "@/lib/push/subscribe";
import { useFamily, useFamilyMembership } from "@/lib/hooks/use-family";
import { isParentRole } from "@/lib/stores/family";
import { useChatStore } from "@/lib/stores/chat";
import { useUnlock } from "@/lib/hooks/use-unlock";
import { createClient } from "@/lib/supabase/client";
import { useFontScale, type FontScale } from "@/lib/utils/font";
import { useThemeMode, type ThemeMode } from "@/lib/utils/theme";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

function Section({
  emoji,
  title,
  note,
  children,
}: {
  emoji: string;
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between px-1">
        <h3 className="flex items-center gap-1.5 text-[12px] font-bold tracking-wider text-foreground/50 uppercase">
          <span>{emoji}</span>
          {title}
        </h3>
        {note ? (
          <span className="text-[11px] font-medium text-foreground/45">{note}</span>
        ) : null}
      </div>
      <div className="divide-y divide-line/60 overflow-hidden rounded-3xl border border-line bg-surface shadow-sm">
        {children}
      </div>
    </section>
  );
}

// /settings — profile, gia đình, bảo mật, giao diện, đăng xuất.
export default function SettingsPage() {
  const router = useRouter();
  const [theme, setTheme] = useThemeMode();
  const [font, setFont] = useFontScale();
  const me = useChatStore((s) => s.me);
  const myProfile = useChatStore((s) => (s.me ? s.profiles[s.me] : undefined));
  const { lock } = useUnlock();
  const standalone = useStandalone();
  const [confirmOut, setConfirmOut] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [notifyTokensOpen, setNotifyTokensOpen] = useState(false);
  const [storageOpen, setStorageOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const sendReceipts = useChatStore((s) => s.sendReceipts);
  const showPresence = useChatStore((s) => s.showPresence);
  const sendTypingPref = useChatStore((s) => s.sendTypingPref);
  const blockedCount = useChatStore((s) => Object.keys(s.blockedIds).length);
  // Push: null = đang kiểm tra support/subscription (async — tránh setState sync
  // trong effect + hydration mismatch với SSR).
  const [push, setPush] = useState<PushStatus | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [memberSince, setMemberSince] = useState<string | null>(null);
  // Path ảnh đại diện của mình (profiles.avatar_url) — fetch cùng effect
  // memberSince dưới đây; store profiles không có avatar_url nên giữ local.
  const [myAvatarUrl, setMyAvatarUrl] = useState<string | null>(null);
  // Giới thiệu (profiles.about) — cùng effect fetch trên, giữ local vì store
  // profiles cache không có about.
  const [myAbout, setMyAbout] = useState<string | null>(null);
  // Busy guard cho 2 pref privacy mới (presence/typing) — chống spam toggle.
  const [prefBusy, setPrefBusy] = useState(false);
  const {
    status: familyStatus,
    role,
    refresh: refreshMembership,
  } = useFamilyMembership();
  const {
    children,
    members,
    pendingRequests,
    refresh: refreshFamily,
  } = useFamily();

  // Push status hiện tại — đọc SW/permission một lần khi mount.
  useEffect(() => {
    let alive = true;
    void getPushStatus().then((s) => {
      if (alive) setPush(s);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Profile row của mình — lấy created_at ("Thành viên từ") + avatar ảnh
  // (profiles.avatar_url) + backfill profiles map khi store chưa cache
  // (account mới chưa có conv nào). Chạy lại khi đóng ProfileSheet: sheet
  // lưu avatar_url/name thẳng DB, card cần refetch để hiện trạng thái mới.
  useEffect(() => {
    if (!me) return;
    let alive = true;
    void createClient()
      .from("profiles")
      .select("id,username,display_name,avatar_emoji,avatar_bg,avatar_url,created_at,about")
      .eq("id", me)
      .maybeSingle()
      .then(({ data }) => {
        if (!alive || !data) return;
        setMemberSince(data.created_at);
        setMyAvatarUrl(data.avatar_url ?? null);
        setMyAbout(data.about ?? null);
        if (!useChatStore.getState().profiles[me]) {
          useChatStore.setState((s) => ({
              profiles: {
                ...s.profiles,
                [me]: {
                  username: data.username,
                  name: data.display_name || data.username,
                  emoji: data.avatar_emoji ?? "🙂",
                  bg: data.avatar_bg ?? "bg-surface-2",
                  avatarUrl: data.avatar_url ?? null,
                },
              },
          }));
        }
      });
    return () => {
      alive = false;
    };
  }, [me, profileOpen]);

  const ME = {
    emoji: myProfile?.emoji ?? "🙂",
    bg: myProfile?.bg ?? "bg-surface-2",
    path: myProfile?.avatarUrl ?? myAvatarUrl ?? null,
    name: myProfile?.name ?? "…",
    username: myProfile?.username ?? "",
  };

  // 0037 privacy prefs (presence/typing) — optimistic qua store: presence gate
  // đọc ngay ở use-presence (leave/join channel tức thì), typing gate đọc ở
  // store.sendTyping. Ghi profiles own row, rollback + toast khi fail.
  const togglePrivacyPref = async (
    field: "show_presence" | "send_typing",
    v: boolean,
  ) => {
    if (prefBusy || !me) return;
    const patch = field === "show_presence" ? { show_presence: v } : { send_typing: v };
    useChatStore.setState(
      field === "show_presence" ? { showPresence: v } : { sendTypingPref: v },
    );
    setPrefBusy(true);
    try {
      const { error } = await createClient()
        .from("profiles")
        .update(patch)
        .eq("id", me);
      if (error) throw new Error("update failed");
    } catch {
      useChatStore.setState(
        field === "show_presence"
          ? { showPresence: !v }
          : { sendTypingPref: !v },
      );
      showToast("Không lưu được — thử lại nhé");
    } finally {
      setPrefBusy(false);
    }
  };

  // 0030 — nhãn bố/mẹ của chính mình (badge profile theo parent_title).
  const myParentTitle =
    members.find((m) => m.user_id === me)?.parent_title ?? null;

  const togglePush = async (v: boolean) => {
    if (pushBusy) return;
    setPushBusy(true);
    try {
      if (v) {
        const r = await subscribeToPush();
        if (r.ok) {
          setPush((s) => (s ? { ...s, subscribed: true } : s));
          showToast("Đã bật thông báo 🔔");
        } else if (r.reason === "ios_not_installed") {
          // iOS cần cài PWA trước — mở sheet hướng dẫn luôn.
          setInstallOpen(true);
        } else {
          showToast(
            r.reason === "denied"
              ? "⚠️ Trình duyệt đang chặn thông báo — bật lại trong cài đặt trình duyệt"
              : r.reason === "no_vapid_key"
                ? "⚠️ App chưa cấu hình push"
                : "⚠️ Không bật được thông báo — thử lại sau",
          );
        }
      } else {
        const result = await unsubscribeFromPush();
        setPush((s) => (s ? { ...s, subscribed: false } : s));
        showToast(
          result.ok
            ? "Đã tắt thông báo"
            : "Đã tắt trên thiết bị; chưa xoá đăng ký trên máy chủ do mất mạng/lỗi — thử lại sau",
        );
      }
    } finally {
      setPushBusy(false);
    }
  };

  const pushSubtitle = !push
    ? "Đang kiểm tra…"
    : !push.supported
      ? "Trình duyệt không hỗ trợ"
      : push.iosNeedsInstall
        ? "Cần cài app lên màn hình chính trước"
        : "Tin nhắn & cuộc gọi mới";

  // Note section Gia đình — số THẬT: parent thấy con + yêu cầu chờ duyệt;
  // child chỉ thấy tổng thành viên (không có quyền duyệt).
  const familyNote =
    isParentRole(role)
      ? [
          children.length ? `${children.length} con` : "",
          pendingRequests ? `${pendingRequests} yêu cầu` : "",
        ]
          .filter(Boolean)
          .join(" · ") || undefined
      : role === "child" && members.length
        ? `${members.length} thành viên`
        : undefined;

  const secRow = (
    icon: IconName,
    iconClass: string,
    title: string,
    subtitle: string,
    onClick: () => void,
  ) => (
    <ListRow
      leading={
        <RowIcon icon={<Icon name={icon} size={20} />} className={iconClass} />
      }
      title={title}
      subtitle={subtitle}
      onClick={onClick}
    />
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <Header back title="Cài đặt" center trailing={<span className="w-11" />} />

      <main className="flex flex-1 flex-col gap-6 px-4 pt-4 pb-28">
        {/* Profile card → ProfileSheet */}
        <button
          type="button"
          onClick={() => setProfileOpen(true)}
          className="group w-full rounded-3xl border border-line bg-surface p-4 text-left shadow-sm transition-all hover:border-foreground/15 active:scale-[0.99]"
        >
          <div className="flex items-center gap-3.5">
            <Avatar emoji={ME.emoji} bg={ME.bg} path={ME.path} size={64} presence="online" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <h2 className="truncate text-[16px] font-extrabold">{ME.name}</h2>
                <Icon name="verified" size={15} className="conv-accent text-accent" />
              </div>
              <p className="text-xs font-medium text-foreground/50">@{ME.username}</p>
              {myAbout ? (
                <p className="mt-0.5 truncate text-xs font-medium text-foreground/50">
                  {myAbout}
                </p>
              ) : null}
              {role ? (
                <div className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent/10 px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                  <Icon
                    name={isParentRole(role) ? "shield" : "heart"}
                    size={11}
                    filled
                  />
                  {isParentRole(role)
                    ? parentTitleBadge(myParentTitle)
                    : roleLabel(role)}
                </div>
              ) : null}
            </div>
            <Icon name="chevron-right" size={18} className="text-foreground/35" />
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-line/60 pt-2.5 text-[11px] font-medium text-foreground/45">
            <span className="truncate">
              {memberSince
                ? `Thành viên từ ${new Date(memberSince).toLocaleDateString(
                    "vi-VN",
                    { month: "long", year: "numeric" },
                  )}`
                : ""}
            </span>
            <span className="flex shrink-0 items-center gap-1 font-medium text-emerald-500">
              <Icon name="lock" size={11} filled />
              Đã mã hoá đầu-cuối
            </span>
          </div>
        </button>

        <Section emoji="👨‍👩‍👦" title="Gia đình" note={familyNote}>
          {/* Account chưa thuộc family → đường nhập mã link-sau (con register
              bỏ dở bước family-code vẫn join được). Linked → ẩn row này. */}
          {familyStatus === "unlinked" && (
            <ListRow
              leading={
                <RowIcon
                  icon={<Icon name="users" size={20} />}
                  className="border-violet-400/30 bg-violet-400/10 text-violet-400"
                />
              }
              title="Nhập mã gia đình"
              subtitle="8 chữ số từ ba mẹ để vào nhóm"
              onClick={() => setLinkOpen(true)}
              trailing={
                <Icon name="chevron-right" size={18} className="text-foreground/35" />
              }
            />
          )}
          <ListRow
            leading={<RowIcon emoji="👨‍👩‍👧" className="border-amber-400/30 bg-amber-400/10" />}
            title="Gia đình"
            subtitle={
              role === "child"
                ? "Xem gia đình của mình"
                : "Con của bạn · yêu cầu duyệt kết bạn"
            }
            onClick={() => router.push("/family")}
            trailing={
              <span className="flex items-center gap-2">
                {isParentRole(role) && pendingRequests > 0 ? (
                  <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-500">
                    {pendingRequests} chờ duyệt ⏳
                  </span>
                ) : null}
                <Icon name="chevron-right" size={18} className="text-foreground/35" />
              </span>
            }
          />
        </Section>

        <Section emoji="🛡️" title="Bảo mật">
          {secRow(
            "key",
            "border-sky-400/25 bg-sky-400/10 text-sky-500",
            "Thiết bị & khoá",
            "Các thiết bị có khoá mở sinh trắc học",
            () => setDevicesOpen(true),
          )}
          {secRow(
            "scan-face",
            "border-purple-400/25 bg-purple-400/10 text-purple-400",
            "Đăng ký lại khuôn mặt",
            "Làm mới Face ID / vân tay thiết bị này",
            () => setEnrollOpen(true),
          )}
          {secRow(
            "shield",
            "border-emerald-400/25 bg-emerald-400/10 text-emerald-500",
            "Sao lưu khoá",
            "Bản sao khoá mã hoá trên máy chủ",
            () => setBackupOpen(true),
          )}
        </Section>

        <Section emoji="�" title="Quyền riêng tư">
          {/* Toggle 'đã xem' chỉ cho adult — con không được tắt (giám sát). */}
          {role !== "child" && (
            <ListRow
              leading={
                <RowIcon
                  icon={<Icon name="check-check" size={20} />}
                  className="border-cyan-400/25 bg-cyan-400/10 text-cyan-500"
                />
              }
              title="Gửi trạng thái 'Đã xem'"
              subtitle="Tắt → người khác không biết bạn đã đọc"
              trailing={
                <Switch
                  checked={sendReceipts}
                  onChange={(v) =>
                    void useChatStore.getState().setSendReceipts(v)
                  }
                  label="Gửi trạng thái đã xem"
                />
              }
            />
          )}
          {/* 0037 — presence reciprocity: tắt → mình ẩn với người khác và
              cũng không thấy trạng thái của họ (gate ở use-presence). */}
          <ListRow
            leading={
              <RowIcon
                icon={<Icon name="eye" size={20} />}
                className="border-emerald-400/25 bg-emerald-400/10 text-emerald-500"
              />
            }
            title="Hiện trạng thái 'đang hoạt động'"
            subtitle="Tắt → bạn ẩn với người khác và cũng không thấy trạng thái của họ"
            trailing={
              <Switch
                checked={showPresence}
                disabled={prefBusy}
                onChange={(v) => void togglePrivacyPref("show_presence", v)}
                label="Hiện trạng thái đang hoạt động"
              />
            }
          />
          {/* 0037 — typing 1 chiều: tắt → người khác không thấy mình gõ,
              mình vẫn thấy họ gõ (giống read-receipts). */}
          <ListRow
            leading={
              <RowIcon
                icon={<Icon name="message-circle" size={20} />}
                className="border-sky-400/25 bg-sky-400/10 text-sky-500"
              />
            }
            title="Gửi 'đang gõ…'"
            subtitle="Tắt → người khác không thấy bạn đang gõ"
            trailing={
              <Switch
                checked={sendTypingPref}
                disabled={prefBusy}
                onChange={(v) => void togglePrivacyPref("send_typing", v)}
                label="Gửi đang gõ"
              />
            }
          />
          <ListRow
            leading={
              <RowIcon
                icon={<Icon name="block" size={20} />}
                className="border-amber-400/25 bg-amber-400/10 text-amber-500"
              />
            }
            title="Đã chặn"
            subtitle={
              blockedCount
                ? `${blockedCount} người — họ không nhắn riêng cho bạn được`
                : "Chặn ai đó để họ không nhắn riêng cho bạn"
            }
            onClick={() => setBlockedOpen(true)}
            trailing={
              <Icon name="chevron-right" size={18} className="text-foreground/35" />
            }
          />
        </Section>

        <Section emoji="�🔔" title="Thông báo">
          <ListRow
            leading={
              <RowIcon
                icon={<Icon name="bell" size={20} />}
                className="border-rose-400/25 bg-rose-400/10 text-rose-400"
              />
            }
            title="Thông báo đẩy"
            subtitle={pushSubtitle}
            trailing={
              <Switch
                checked={push?.subscribed ?? false}
                onChange={(v) => void togglePush(v)}
                disabled={pushBusy || !push?.supported}
                label="Thông báo đẩy"
              />
            }
          />
          {secRow(
            "tune",
            "border-cyan-400/25 bg-cyan-400/10 text-cyan-500",
            "Tùy chỉnh thông báo",
            "Chọn loại thông báo đẩy — tin nhắn, cuộc gọi, tên người gửi",
            () => setNotifyOpen(true),
          )}
          {secRow(
            "smartphone",
            "border-indigo-400/25 bg-indigo-400/10 text-indigo-400",
            "Kết nối iOS (Shortcuts)",
            "Tạo token cho phím tắt iOS nhận số tin mới",
            () => setNotifyTokensOpen(true),
          )}
          <ListRow
            leading={
              <RowIcon
                icon={<Icon name="download" size={20} />}
                className="border-teal-400/25 bg-teal-400/10 text-teal-500"
              />
            }
            title="Cài app lên thiết bị"
            subtitle={standalone ? "Đã cài đặt ✓" : "Mở nhanh + nhận thông báo iOS"}
            onClick={() => setInstallOpen(true)}
          />
        </Section>

        <Section emoji="🎨" title="Giao diện">
          <div className="flex flex-col gap-3.5 p-4">
            <div className="flex items-center gap-3">
              <RowIcon
                icon={<Icon name="palette" size={19} />}
                className="border-pink-400/25 bg-pink-400/10 text-pink-400"
              />
              <div>
                <span className="block text-[15px] font-bold">Chế độ hiển thị</span>
                <p className="text-xs text-foreground/50">Tuỳ biến ngày và đêm</p>
              </div>
            </div>
            <SegmentedControl<ThemeMode>
              aria-label="Chế độ hiển thị"
              value={theme}
              onChange={setTheme}
              options={[
                { value: "auto", label: "Tự động", icon: <Icon name="smartphone" size={14} /> },
                { value: "dark", label: "Tối", icon: <Icon name="moon" size={14} /> },
                { value: "light", label: "Sáng", icon: <Icon name="sun" size={14} /> },
              ]}
            />
          </div>
          <div className="flex flex-col gap-3.5 p-4">
            <div className="flex items-center gap-3">
              <RowIcon
                icon={<span className="text-[15px] font-extrabold">Aa</span>}
                className="border-indigo-400/25 bg-indigo-400/10 text-indigo-400"
              />
              <div>
                <span className="block text-[15px] font-bold">Cỡ chữ</span>
                <p className="text-xs text-foreground/50">Phóng to chữ toàn app</p>
              </div>
            </div>
            <SegmentedControl<FontScale>
              aria-label="Cỡ chữ"
              value={font}
              onChange={setFont}
              options={[
                { value: "sm", label: "Nhỏ" },
                { value: "md", label: "Vừa" },
                { value: "lg", label: "Lớn" },
                { value: "xl", label: "Rất lớn" },
              ]}
            />
          </div>
        </Section>

        <Section emoji="🗂️" title="Dữ liệu">
          {secRow(
            "file",
            "border-amber-400/25 bg-amber-400/10 text-amber-500",
            "Quản lý dung lượng",
            "Xoá cache tin nhắn & media đã tải",
            () => setStorageOpen(true),
          )}
          {secRow(
            "download",
            "border-violet-400/25 bg-violet-400/10 text-violet-400",
            "Xuất dữ liệu",
            "Tải tin nhắn đã giải mã về máy — cẩn thận",
            () => setExportOpen(true),
          )}
        </Section>

        {/* Danger zone */}
        <section className="flex flex-col gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => setDeleteOpen(true)}
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full border border-rose-500/20 bg-rose-500/10 py-3.5 text-[15px] font-bold text-rose-500 shadow-sm transition-all hover:bg-rose-500/15 active:scale-[0.98] dark:text-rose-400"
          >
            <Icon name="trash" size={19} />
            Xoá tài khoản
          </button>
          <p className="-mt-1 px-3 text-center text-[11px] font-semibold text-rose-500/80 dark:text-rose-400/80">
            Vĩnh viễn — không khôi phục được
          </p>
          <button
            type="button"
            onClick={() => setConfirmOut(true)}
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full border border-red-500/20 bg-red-500/10 py-3.5 text-[15px] font-bold text-red-500 shadow-sm transition-all hover:bg-red-500/15 active:scale-[0.98] dark:text-red-400"
          >
            <Icon name="log-out" size={19} />
            Đăng xuất
          </button>
          <p className="px-3 text-center text-[12px] leading-relaxed font-medium text-foreground/45">
            Đăng xuất sẽ xoá khoá phiên trên thiết bị này. Bạn sẽ cần khoá sao lưu
            để đọc lại tin nhắn cũ.
          </p>
        </section>

        <footer className="flex flex-col items-center gap-1 border-t border-line/60 pt-4 pb-6 text-center">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-foreground/50">
            PrivateChat · Tin nhắn gia đình luôn riêng tư
            <Icon name="lock" size={12} />
          </span>
          <span className="text-[11px] text-foreground/35">
            Phiên bản 2.4 (Family Edition)
          </span>
        </footer>
      </main>

      <ConfirmDialog
        open={confirmOut}
        onClose={() => setConfirmOut(false)}
        onConfirm={async () => {
          // Giữ auth session để API unsubscribe được authorize; chờ xong mới
          // khoá key + signOut. Offline vẫn tiếp tục logout sau timeout 4s.
          const pushResult = await unsubscribeFromPush();
          lock();
          let signOutOk = true;
          try {
            await createClient().auth.signOut();
          } catch {
            signOutOk = false;
          }
          router.push("/login");
          if (!pushResult.ok || !signOutOk) {
            showToast(
              "Đã khoá phiên trên thiết bị. Máy chủ chưa xác nhận hết đăng ký push/phiên do mất mạng — kiểm tra lại khi online.",
            );
          }
        }}
        title="Đăng xuất?"
        description="Khoá phiên trên thiết bị này sẽ bị xoá — cần khoá sao lưu để đọc lại tin cũ."
        confirmText="Đăng xuất"
        destructive
      />

      <LinkFamilySheet
        open={linkOpen}
        onClose={() => setLinkOpen(false)}
        onLinked={() => {
          refreshMembership();
          refreshFamily();
        }}
      />

      <ProfileSheet open={profileOpen} onClose={() => setProfileOpen(false)} />
      <DevicesSheet open={devicesOpen} onClose={() => setDevicesOpen(false)} />
      <EnrollSheet open={enrollOpen} onClose={() => setEnrollOpen(false)} />
      <BackupSheet open={backupOpen} onClose={() => setBackupOpen(false)} />
      <InstallSheet open={installOpen} onClose={() => setInstallOpen(false)} />
      <BlockedSheet open={blockedOpen} onClose={() => setBlockedOpen(false)} />
      <NotifySheet open={notifyOpen} onClose={() => setNotifyOpen(false)} />
      <NotifyTokensSheet
        open={notifyTokensOpen}
        onClose={() => setNotifyTokensOpen(false)}
      />
      <StorageSheet open={storageOpen} onClose={() => setStorageOpen(false)} />
      <ExportSheet open={exportOpen} onClose={() => setExportOpen(false)} />
      <DeleteAccountSheet
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        username={ME.username}
        isChild={role === "child"}
      />
    </div>
  );
}
