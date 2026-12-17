"use client";
import { ThemePicker } from "@/components/chat/ThemePicker";
import { AddMemberSheet } from "@/components/chat/AddMemberSheet";
import { DisappearingPicker } from "@/components/chat/DisappearingPicker";
import { MemberSheet } from "@/components/chat/MemberSheet";
import { Avatar } from "@/components/ui/Avatar";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Header } from "@/components/ui/Header";
import { Icon, type IconName } from "@/components/ui/Icon";
import { ListRow, RowIcon } from "@/components/ui/ListRow";
import { Sheet } from "@/components/ui/Sheet";
import { Switch } from "@/components/ui/Switch";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useConversations } from "@/lib/hooks/use-conversations";
import {
  convPresenceScope,
  usePresence,
  usePresenceScope,
} from "@/lib/hooks/use-presence";
import {
  leaveConversation,
  renameConv,
  setConvMuted,
  useChatStore,
} from "@/lib/stores/chat";
import { useUnlockStore } from "@/lib/stores/unlock";
import {
  publicKeyFingerprint,
  type IdentityPublicJwk,
} from "@/lib/crypto/identity";
import {
  approvePeerHistory,
  canBackfillWithPeerPin,
  listPendingHistoryApprovals,
  observePeerPublicKey,
  verifyPeerKey,
} from "@/lib/crypto/peer-pin";
import { syncAudienceBackfill } from "@/lib/crypto/sender-key";
import type { PeerKeyPinRow } from "@/lib/db";
import { createClient } from "@/lib/supabase/client";
import { showToast } from "@/lib/push/toast";
import type { ConvTheme } from "@/lib/utils/theme";
import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";

// /chat/[id]/info — thông tin conv: members, theme, cài đặt conv.
export default function ChatInfoPage({ params }: PageProps<"/chat/[id]/info">) {
  const { id } = use(params);
  const router = useRouter();
  const presence = usePresence();
  const convs = useConversations();
  const conv = convs.find((c) => c.id === id);
  const me = useChatStore((s) => s.me);
  // M12 scoped presence — group: join presence:conv:{id} khi đang xem info
  // (dm pair channel đã được auto-scope cover).
  usePresenceScope(conv ? convPresenceScope(conv, me) : null);
  const profiles = useChatStore((s) => s.profiles);
  const memberMeta = useChatStore((s) => s.memberMeta[id]);
  const [theme, setTheme] = useState<ConvTheme>(conv?.theme as ConvTheme ?? "sky");
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [memberSheet, setMemberSheet] = useState<string | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameVal, setRenameVal] = useState("");
  const [renaming, setRenaming] = useState(false);

  // ── Tin tự huỷ + Mã bảo mật (D8) ─────────────────────────────────────────
  const myRole = useChatStore((s) => s.myRole);
  const identityKey = useUnlockStore((s) => s.identityKey);
  const [disappearing, setDisappearing] = useState<string | null>(null);
  const [disappearLoaded, setDisappearLoaded] = useState(false);
  const [mineFp, setMineFp] = useState<string | null>(null);
  const [trustById, setTrustById] = useState<Record<string, PeerKeyPinRow>>({});
  const [trustBusy, setTrustBusy] = useState<string | null>(null);
  const peerTrustVersion = useUnlockStore((s) => s.peerTrustVersion);
  const trustMemberKey = (conv?.memberIds ?? [])
    .filter((memberId) => memberId !== me)
    .sort()
    .join(",");
  const pendingHistory = Object.values(trustById).filter(
    (pin) =>
      pin.history_requested_convs.includes(id) &&
      !canBackfillWithPeerPin(pin, id),
  );
  const trustPeerIds = [
    ...new Set([
      ...(trustMemberKey ? trustMemberKey.split(",") : []),
      ...pendingHistory.map((pin) => pin.peer_id),
    ]),
  ];

  // conversations.disappearing_after — fetch 1 lần khi mount (member đọc
  // được conv qua conv_select). Offline/error → fallback "Tắt", chọn lại
  // sẽ revert nếu RPC lỗi.
  useEffect(() => {
    let alive = true;
    void createClient()
      .from("conversations")
      .select("disappearing_after")
      .eq("id", id)
      .maybeSingle()
      .then(({ data }) => {
        if (!alive) return;
        setDisappearing(data?.disappearing_after ?? null);
        setDisappearLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [id]);

  // Mã bảo mật — fingerprint public key CỦA MÌNH (identity key trong RAM,
  // unlock store; chỉ tính được khi app đang mở khoá).
  useEffect(() => {
    if (!identityKey) return;
    let alive = true;
    void publicKeyFingerprint(identityKey.publicKey).then((fp) => {
      if (alive) setMineFp(fp);
    });
    return () => {
      alive = false;
    };
  }, [identityKey]);

  // TOFU + verified-state cho mọi member; pending history cũng nạp parent
  // không nằm trong member list. Observe chỉ bump revision khi trust đổi.
  useEffect(() => {
    if (!me) return;
    let alive = true;
    void (async () => {
      const pending = await listPendingHistoryApprovals(me, id).catch(() => []);
      const memberIds = trustMemberKey ? trustMemberKey.split(",") : [];
      const profileIds = [
        ...new Set([...memberIds, ...pending.map((pin) => pin.peer_id)]),
      ];
      const next: Record<string, PeerKeyPinRow> = {};
      for (const pin of pending) next[pin.peer_id] = pin;
      if (profileIds.length) {
        const { data: profs, error } = await createClient()
          .from("profiles")
          .select("id,identity_public_key")
          .in("id", profileIds);
        if (!error) {
          for (const profile of profs ?? []) {
            const raw = profile.identity_public_key;
            if (!raw || typeof raw !== "object") continue;
            try {
              next[profile.id] = await observePeerPublicKey(
                me,
                profile.id,
                raw as IdentityPublicJwk,
              );
            } catch {
              // Key malformed/IDB lỗi: giữ pin pending hiện có, không hiển thị
              // một candidate chưa validate như thể đã được ghim.
            }
          }
        }
      }
      if (alive) setTrustById(next);
    })();
    return () => {
      alive = false;
    };
  }, [id, me, trustMemberKey, peerTrustVersion]);

  if (!conv) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center">
        <EmptyState emoji="🫥" title="Không tìm thấy cuộc trò chuyện" />
      </main>
    );
  }

  const online = conv.memberIds.filter(
    (m) => m !== me && presence[m] === "online",
  ).length;

  // muted persist trên conversation_members.muted — scope theo user
  const muted = conv.muted ?? false;
  const toggleMute = () => {
    setConvMuted(id, !muted);
    showToast(!muted ? "🔕 Đã tắt thông báo" : "🔔 Đã bật thông báo");
  };

  const isAdmin = !!me && memberMeta?.[me]?.role === "admin";
  const doRename = async () => {
    if (!renameVal.trim() || renaming) return;
    setRenaming(true);
    const ok = await renameConv(id, renameVal);
    setRenaming(false);
    if (ok) {
      setRenameOpen(false);
      showToast("✏️ Đã đổi tên nhóm");
    } else {
      showToast("⚠️ Đổi tên thất bại — cần quyền quản trị viên");
    }
  };

  const doLeave = async () => {
    setLeaving(true);
    const ok = await leaveConversation(id);
    if (ok) {
      showToast(
        conv.kind === "group" ? "Đã rời nhóm" : "Đã xoá cuộc trò chuyện",
      );
      router.replace("/chats");
    } else {
      showToast("⚠️ Thao tác thất bại — thử lại");
      setLeaving(false);
      setConfirmLeave(false);
    }
  };

  const doVerifyPeer = async (pin: PeerKeyPinRow) => {
    if (!me || trustBusy) return;
    setTrustBusy(pin.peer_id);
    try {
      const verified = await verifyPeerKey(me, pin.peer_id, pin.fingerprint);
      setTrustById((current) => ({ ...current, [pin.peer_id]: verified }));
      showToast("✓ Đã xác minh danh tính — có thể gửi lại tin");
    } catch (error) {
      showToast(`⚠️ ${error instanceof Error ? error.message : "Xác minh thất bại"}`);
    } finally {
      setTrustBusy(null);
    }
  };

  const doApproveHistory = async (pin: PeerKeyPinRow) => {
    if (!me || trustBusy || pin.status !== "verified") return;
    setTrustBusy(pin.peer_id);
    try {
      const approved = await approvePeerHistory(me, pin.peer_id, id);
      setTrustById((current) => ({ ...current, [pin.peer_id]: approved }));
      // Chỉ sau cả verify + duyệt mới được wrap các key_version lịch sử.
      await syncAudienceBackfill();
      showToast("✓ Đã lưu duyệt chia sẻ lịch sử đã mã hoá");
    } catch (error) {
      showToast(`⚠️ ${error instanceof Error ? error.message : "Duyệt thất bại"}`);
    } finally {
      setTrustBusy(null);
    }
  };

  const actions: { icon: IconName; label: string; onClick?: () => void }[] = [
    { icon: "bell-off", label: muted ? "Bật chuông" : "Tắt chuông", onClick: toggleMute },
    { icon: "search", label: "Tìm kiếm", onClick: () => {
      useChatStore.getState().setSearchTarget(id);
      router.push(`/chat/${id}`);
    } },
    { icon: "image", label: "File & Ảnh", onClick: () => showToast("🖼️ Kho media mã hoá — Phase 13") },
    { icon: "user-plus", label: "Thêm người", onClick: () => setAddOpen(true) },
  ];

  return (
    <div data-conv-theme={theme} className="flex min-h-dvh flex-col">
      <Header
        back
        title={conv.kind === "group" ? "Thông tin nhóm" : "Thông tin"}
        center
        trailing={<span className="w-11" />}
      />

      <main className="flex-1 space-y-5 px-4 pt-5 pb-10">
        {/* Profile */}
        <section className="flex flex-col items-center pt-1 text-center">
          <div className="conv-own mb-3 flex h-24 w-24 items-center justify-center rounded-full p-[3px] shadow-lg">
            <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-surface">
              <Avatar emoji={conv.emoji} bg={conv.bg} path={conv.avatarUrl} size={84} />
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <h2 className="text-lg font-extrabold tracking-tight text-foreground">
              {conv.name}
            </h2>
            {conv.kind === "group" ? (
              <button
                type="button"
                aria-label="Đổi tên nhóm"
                onClick={() => {
                  setRenameVal(conv.name);
                  setRenameOpen(true);
                }}
                className="flex h-6 w-6 items-center justify-center rounded-full text-foreground/40 hover:text-foreground"
              >
                <Icon name="pencil" size={13} />
              </button>
            ) : null}
          </div>
          <p className="mt-0.5 text-xs font-medium text-foreground/55">
            {conv.kind === "group"
              ? `${conv.memberIds.length} thành viên`
              : `@${profiles[conv.peerId ?? ""]?.username ?? "…"}`}
            {online > 0 && (
              <span className="font-semibold text-emerald-500">
                {" "}
                · {online} đang hoạt động
              </span>
            )}
          </p>
          <div className="conv-accent mt-3 inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[12px] font-semibold">
            <Icon name="lock" size={13} filled />
            Mã hoá đầu-cuối AES-256
          </div>
        </section>

        {/* Quick actions */}
        <section className="grid grid-cols-4 gap-2.5">
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              onClick={a.onClick}
              className="flex flex-col items-center gap-1.5 rounded-[22px] border border-line bg-surface p-2.5 transition-all hover:bg-surface-2 active:scale-95"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-2 text-foreground/70">
                <Icon name={a.icon} size={20} />
              </span>
              <span className="text-[11px] font-bold text-foreground/70">
                {a.label}
              </span>
            </button>
          ))}
        </section>

        {/* Theme */}
        <section className="rounded-3xl border border-line bg-surface p-4 shadow-sm">
          <h3 className="mb-3 flex items-center gap-2 text-[12px] font-bold tracking-wider text-foreground/50 uppercase">
            <Icon name="palette" size={15} className="conv-accent" />
            Màu cuộc trò chuyện
          </h3>
          <ThemePicker
            value={theme}
            onChange={(t) => {
              setTheme(t);
              void createClient()
                .from("conversations")
                .update({ theme_color: t })
                .eq("id", id)
                .then(({ error }) =>
                  showToast(error ? "⚠️ Đổi theme thất bại" : "🎨 Đã đổi theme"),
                );
            }}
          />
        </section>

        {/* Mã bảo mật (safety number) — 2 máy so fingerprint public key
            của nhau để chừng chừng bị nghe lén/MITM (WhatsApp-style). */}
        <section className="rounded-3xl border border-line bg-surface p-4 shadow-sm">
          <h3 className="mb-3 flex items-center gap-2 text-[12px] font-bold tracking-wider text-foreground/50 uppercase">
            <Icon name="fingerprint" size={15} className="conv-accent" />
            Mã bảo mật
          </h3>
          <div className="space-y-2.5">
            <FpBlock label="Mã của bạn" fp={mineFp} />
            {trustPeerIds.map((peerId) => {
              const pin = trustById[peerId] ?? null;
              const profile = profiles[peerId];
              return (
                <div key={peerId} className="space-y-2">
                  <FpBlock
                    label={`Mã của ${profile?.name ?? `@${profile?.username ?? peerId.slice(0, 8)}`}`}
                    fp={pin?.fingerprint ?? null}
                  />
                  <TrustControls
                    pin={pin}
                    busy={trustBusy === peerId}
                    needsHistory={
                      !!pin?.history_requested_convs.includes(id) &&
                      !canBackfillWithPeerPin(pin, id)
                    }
                    onVerify={() => pin && void doVerifyPeer(pin)}
                    onApproveHistory={() => pin && void doApproveHistory(pin)}
                  />
                </div>
              );
            })}
          </div>
          <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-foreground/50">
            <Icon name="info" size={14} className="conv-accent mt-0.5 shrink-0" />
            Đối chiếu fingerprint qua kênh tin cậy rồi mới xác minh. TOFU chỉ
            phát hiện khoá đổi, không tự chứng minh danh tính lần đầu.
          </p>
        </section>

        {/* Members */}
        <section className="overflow-hidden rounded-3xl border border-line bg-surface shadow-sm">
          <h3 className="px-4 pt-3.5 pb-1 text-[12px] font-bold tracking-wider text-foreground/50 uppercase">
            Thành viên ({conv.memberIds.length})
          </h3>
          <div className="divide-y divide-line/60">
            {conv.memberIds.map((mid) => {
              const p = profiles[mid] ?? { name: "…", username: "", emoji: "🙂", bg: "bg-surface-2", avatarUrl: null };
              const st = presence[mid];
              const meta = memberMeta?.[mid];
              const nick = meta?.nickname;
              return (
                <ListRow
                  key={mid}
                  onClick={() => setMemberSheet(mid)}
                  leading={
                    <Avatar emoji={p.emoji} bg={p.bg} path={p.avatarUrl} size="sm" presence={mid === me ? "online" : st} />
                  }
                  title={
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate">
                        {mid === me ? "Bạn" : (nick ?? p.name)}
                      </span>
                      {meta?.role === "admin" ? (
                        <Icon name="crown" size={13} className="shrink-0 text-amber-400" filled />
                      ) : null}
                    </span>
                  }
                  subtitle={
                    nick
                      ? `${p.name} · @${p.username}`
                      : `@${p.username}`
                  }
                  trailing={
                    st === "online" ? (
                      <span className="text-[11px] font-bold text-emerald-500">online</span>
                    ) : undefined
                  }
                />
              );
            })}
            <ListRow
              leading={
                <RowIcon
                  icon={<Icon name="user-plus" size={19} className="conv-accent" />}
                  className="border-dashed"
                />
              }
              title={conv.kind === "group" ? "Thêm thành viên" : "Tạo nhóm từ chat này"}
              onClick={() => setAddOpen(true)}
            />
          </div>
        </section>

        {/* Conv settings */}
        <section className="divide-y divide-line/60 rounded-3xl border border-line bg-surface shadow-sm">
          <ListRow
            leading={<RowIcon icon={<Icon name="bell-off" size={19} />} />}
            title="Tắt thông báo"
            subtitle={muted ? "Đang tắt" : "Đang bật"}
            trailing={<Switch checked={muted} onChange={toggleMute} label="Tắt thông báo" />}
          />
          {/* Tin tự huỷ — CHỈ người lớn (myRole !== 'child'): trẻ không thấy
              option để không lách monitor view; RPC còn chặn 'not_allowed'. */}
          {myRole !== "child" && (
            <div className="p-4">
              <div className="flex items-center gap-3">
                <RowIcon icon={<Icon name="hourglass" size={19} />} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-bold text-foreground">
                    Tin nhắn tự huỷ
                  </div>
                  <div className="text-xs font-medium text-foreground/55">
                    Tin nhắn mới tự xoá sau khoảng thời gian chọn
                  </div>
                </div>
              </div>
              <div className="mt-3 pl-14">
                {disappearLoaded ? (
                  <DisappearingPicker convId={id} initialAfter={disappearing} />
                ) : null}
              </div>
            </div>
          )}
          <ListRow
            leading={<RowIcon icon={<Icon name="log-out" size={19} className="text-red-400" />} />}
            title={conv.kind === "group" ? "Rời nhóm" : "Xoá cuộc trò chuyện"}
            danger
            onClick={() => setConfirmLeave(true)}
          />
        </section>
      </main>

      <ConfirmDialog
        open={confirmLeave}
        onClose={() => !leaving && setConfirmLeave(false)}
        onConfirm={() => void doLeave()}
        title={conv.kind === "group" ? "Rời nhóm?" : "Xoá cuộc trò chuyện?"}
        description="Lịch sử tin nhắn trên thiết bị này sẽ bị xoá. Thành viên khác vẫn giữ bản của họ."
        confirmText={
          leaving ? "Đang xử lý…" : conv.kind === "group" ? "Rời nhóm" : "Xoá"
        }
        destructive
      />

      <AddMemberSheet
        convId={id}
        kind={conv.kind}
        peerId={conv.peerId}
        existingIds={conv.memberIds}
        open={addOpen}
        onClose={() => setAddOpen(false)}
      />

      <MemberSheet
        convId={id}
        memberId={memberSheet}
        isAdmin={isAdmin}
        isGroup={conv.kind === "group"}
        onClose={() => setMemberSheet(null)}
      />

      {/* Rename nhóm — group only, conv_update yêu cầu admin (RLS) */}
      <Sheet
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title="Đổi tên nhóm"
      >
        <div className="flex flex-col gap-4">
          <input
            autoFocus
            value={renameVal}
            onChange={(e) => setRenameVal(e.target.value)}
            placeholder="Tên nhóm…"
            maxLength={60}
            className="h-11 w-full rounded-2xl border border-line bg-surface-2 px-4 text-[14px] font-semibold text-foreground outline-none placeholder:text-foreground/35 focus:border-accent"
          />
          <Button
            full
            disabled={!renameVal.trim() || renaming}
            onClick={() => void doRename()}
            icon={<Icon name="check" size={18} />}
          >
            {renaming ? "Đang lưu…" : "Lưu tên nhóm"}
          </Button>
        </div>
      </Sheet>
    </div>
  );
}

function TrustControls({
  pin,
  busy,
  needsHistory,
  onVerify,
  onApproveHistory,
}: {
  pin: PeerKeyPinRow | null;
  busy: boolean;
  needsHistory: boolean;
  onVerify: () => void;
  onApproveHistory: () => void;
}) {
  if (!pin) {
    return (
      <p className="px-2 text-[11px] font-medium text-foreground/45">
        Chưa ghim được public key của người này.
      </p>
    );
  }
  const changed = pin.status === "changed";
  return (
    <div
      className={`rounded-2xl border p-3 ${
        changed
          ? "border-red-400/35 bg-red-400/10"
          : "border-line bg-surface-2"
      }`}
    >
      <p
        className={`text-[12px] font-bold ${
          changed
            ? "text-red-400"
            : pin.status === "verified"
              ? "text-emerald-400"
              : "text-amber-300"
        }`}
      >
        {changed
          ? "Khoá đã đổi — đang chặn gửi và chia sẻ lịch sử"
          : pin.status === "verified"
            ? "✓ Danh tính đã xác minh"
            : "Đã ghim khoá lần đầu (TOFU) · chưa xác minh"}
      </p>
      {changed && pin.previous_fingerprint ? (
        <p className="mt-2 break-all font-mono text-[10px] leading-relaxed text-foreground/45">
          Fingerprint trước: {pin.previous_fingerprint}
        </p>
      ) : null}
      {pin.status !== "verified" ? (
        <button
          type="button"
          disabled={busy}
          onClick={onVerify}
          className="mt-2 min-h-[44px] w-full rounded-full bg-accent px-4 text-[12px] font-bold text-accent-ink disabled:opacity-50"
        >
          {busy
            ? "Đang xác minh…"
            : changed
              ? "Đã đối chiếu khoá mới — xác minh"
              : "Đã đối chiếu — xác minh danh tính"}
        </button>
      ) : null}
      {needsHistory ? (
        <div className="mt-3 border-t border-line/60 pt-3">
          <p className="text-[11px] leading-relaxed font-medium text-foreground/55">
            Người này đang chờ quyền đọc <b>toàn bộ lịch sử tin nhắn do bạn gửi</b>
            trong cuộc trò chuyện này. Cần xác minh danh tính trước, sau đó duyệt
            riêng quyền lịch sử.
          </p>
          {pin.status === "verified" ? (
            <button
              type="button"
              disabled={busy}
              onClick={onApproveHistory}
              className="mt-2 min-h-[44px] w-full rounded-full border border-amber-400/40 bg-amber-400/10 px-4 text-[12px] font-bold text-amber-300 disabled:opacity-50"
            >
              {busy ? "Đang đồng bộ…" : "Duyệt chia sẻ lịch sử"}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Block 1 mã bảo mật: label + hex nhóm 4 (font-mono, break-all) + nút copy ≥44px. */
function FpBlock({ label, fp }: { label: string; fp: string | null }) {
  return (
    <div className="rounded-2xl border border-line bg-surface-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[11px] font-bold uppercase tracking-wide text-foreground/50">
          {label}
        </span>
        <button
          type="button"
          disabled={!fp}
          aria-label={`Sao chép ${label}`}
          onClick={() => {
            if (!fp) return;
            void navigator.clipboard.writeText(fp).then(
              () => showToast("📋 Đã sao chép mã bảo mật"),
              () => showToast("⚠️ Không sao chép được"),
            );
          }}
          className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-2 text-[11px] font-bold text-accent transition-colors hover:bg-foreground/5 active:bg-foreground/10 disabled:opacity-40"
        >
          <Icon name="copy" size={14} />
          Sao chép
        </button>
      </div>
      <p className="mt-1 font-mono text-[12px] leading-relaxed break-all text-foreground">
        {fp ?? "…"}
      </p>
    </div>
  );
}
