"use client";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Icon } from "@/components/ui/Icon";
import { Sheet } from "@/components/ui/Sheet";
import { showToast } from "@/lib/push/toast";
import { cn } from "@/lib/utils/cn";
import { removeMember, setNickname, useChatStore } from "@/lib/stores/chat";
import { ReportSheet } from "@/components/chat/ReportSheet";
import { useState } from "react";

/** Sheet thao tác trên 1 member — đổi biệt danh trong conv (mọi member được,
 *  Messenger-style) + admin xoá khỏi nhóm. */
export function MemberSheet({
  convId,
  memberId,
  isAdmin,
  isGroup,
  onClose,
}: {
  convId: string;
  memberId: string | null;
  isAdmin: boolean;
  isGroup: boolean;
  onClose: () => void;
}) {
  const me = useChatStore((s) => s.me);
  const profile = useChatStore((s) =>
    memberId ? s.profiles[memberId] : undefined,
  );
  const meta = useChatStore((s) =>
    memberId ? s.memberMeta[convId]?.[memberId] : undefined,
  );
  const isBlocked = useChatStore((s) =>
    memberId ? !!s.blockedIds[memberId] : false,
  );
  const [nick, setNick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmKick, setConfirmKick] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  const curNick = nick ?? meta?.nickname ?? "";
  const dirty = curNick.trim() !== (meta?.nickname ?? "");
  const canKick = isGroup && isAdmin && memberId && memberId !== me;

  const saveNick = async () => {
    if (!memberId || !dirty || busy) return;
    setBusy(true);
    const ok = await setNickname(convId, memberId, curNick);
    setBusy(false);
    if (ok) {
      showToast(
        curNick.trim()
          ? `🏷️ Đã đặt biệt danh “${curNick.trim()}”`
          : "🏷️ Đã xoá biệt danh",
      );
      onClose();
    } else {
      showToast("⚠️ Không đặt được biệt danh — thử lại");
    }
  };

  const kick = async () => {
    if (!memberId || busy) return;
    setBusy(true);
    const ok = await removeMember(convId, memberId);
    setBusy(false);
    setConfirmKick(false);
    if (ok) {
      showToast("👋 Đã xoá khỏi nhóm");
      onClose();
    } else {
      showToast("⚠️ Không xoá được — chỉ quản trị viên mới xoá thành viên");
    }
  };

  return (
    <>
      <Sheet
        open={!!memberId}
        onClose={onClose}
        title={profile?.name ?? "Thành viên"}
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface-2/50 p-3">
            <Avatar
              emoji={profile?.emoji ?? "🙂"}
              bg={profile?.bg ?? "bg-surface-2"}
              path={profile?.avatarUrl}
              size="md"
            />
            <div className="min-w-0">
              <p className="truncate text-[15px] font-extrabold">
                {meta?.nickname ?? profile?.name ?? "…"}
              </p>
              <p className="truncate text-[12px] font-medium text-foreground/50">
                @{profile?.username ?? "…"}
                {meta?.role === "admin" ? " · Quản trị viên" : ""}
              </p>
            </div>
          </div>

          {/* Biệt danh trong nhóm */}
          <div>
            <label
              htmlFor="member-nick"
              className="mb-1.5 block px-1 text-[11px] font-bold tracking-wider text-foreground/50 uppercase"
            >
              Biệt danh trong nhóm
            </label>
            <input
              id="member-nick"
              value={curNick}
              onChange={(e) => setNick(e.target.value)}
              placeholder={profile?.name ?? "Nhập biệt danh…"}
              maxLength={50}
              className="h-11 w-full rounded-2xl border border-line bg-surface-2 px-4 text-[14px] font-semibold text-foreground outline-none placeholder:text-foreground/35 focus:border-accent"
            />
            <p className="mt-1 px-1 text-[11px] text-foreground/45">
              Mọi thành viên trong nhóm đều thấy biệt danh này.
            </p>
          </div>

          <Button
            full
            disabled={!dirty || busy}
            onClick={() => void saveNick()}
            icon={<Icon name="check" size={18} />}
          >
            Lưu biệt danh
          </Button>

          {/* Báo cáo + Chặn — mọi user được report/block nhau (con↔con); RLS
              cấm con block parent. DM bị block thì cả 2 chiều không gửi được
              (server). Report insert user_reports trực tiếp (RLS reporter =
              auth.uid()) — ReportSheet lo phần còn lại. */}
          {memberId && memberId !== me ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => setReportOpen(true)}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-rose-400/30 bg-rose-400/10 text-[14px] font-bold text-rose-500 transition-colors active:bg-rose-400/20 dark:text-rose-400"
              >
                <Icon name="alert" size={18} />
                Báo cáo người này
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  if (busy) return;
                  setBusy(true);
                  const ok = isBlocked
                    ? await useChatStore.getState().unblockUser(memberId)
                    : await useChatStore.getState().blockUser(memberId);
                  setBusy(false);
                  if (ok) {
                    showToast(
                      isBlocked
                        ? `Đã bỏ chặn ${profile?.name ?? "người này"}`
                        : `🚫 Đã chặn ${profile?.name ?? "người này"} — họ không nhắn được cho bạn nữa`,
                    );
                    if (!isBlocked) onClose();
                  } else {
                    showToast("⚠️ Không chặn được — thử lại");
                  }
                }}
                className={cn(
                  "flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border text-[14px] font-bold transition-colors",
                  isBlocked
                    ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-500 active:bg-emerald-400/20"
                    : "border-amber-400/30 bg-amber-400/10 text-amber-600 active:bg-amber-400/20 dark:text-amber-400",
                )}
              >
                <Icon name={isBlocked ? "check" : "block"} size={18} />
                {isBlocked ? "Bỏ chặn" : "Chặn người này"}
              </button>
            </>
          ) : null}

          {canKick ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmKick(true)}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-red-400/30 bg-red-400/10 text-[14px] font-bold text-red-500 transition-colors active:bg-red-400/20 dark:text-red-400"
            >
              <Icon name="user-x" size={18} />
              Xoá khỏi nhóm
            </button>
          ) : null}
        </div>
      </Sheet>

      <ConfirmDialog
        open={confirmKick}
        onClose={() => !busy && setConfirmKick(false)}
        onConfirm={() => void kick()}
        title="Xoá thành viên?"
        description={`${meta?.nickname ?? profile?.name ?? "Thành viên"} sẽ không đọc được tin nhắn mới của nhóm (khoá mã hoá được xoay).`}
        confirmText={busy ? "Đang xử lý…" : "Xoá khỏi nhóm"}
        destructive
      />

      {/* Báo cáo member — overlay trên MemberSheet; tắt theo memberId để
          không bị treo khi parent đóng sheet. */}
      <ReportSheet
        open={reportOpen && !!memberId}
        onClose={() => setReportOpen(false)}
        target={{
          id: memberId ?? "",
          name: meta?.nickname ?? profile?.name ?? "Thành viên",
        }}
      />
    </>
  );
}
