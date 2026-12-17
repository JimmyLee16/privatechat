"use client";

// BackupSheet — xem trạng thái sao lưu khoá + đặt/đổi mật khẩu khoá, mở từ
// /settings. Per-credential rows: GET /api/keys/backup?status=1 →
// {methods, prf_count} — mỗi credential 1 prf row riêng + tối đa 1 passphrase
// row sentinel (credential_id=''). Hai kênh sao lưu ĐỘC LẬP: đặt passphrase
// khi đã có prf = THÊM kênh dự phòng, không ghi đè/tắt sinh trắc học.
//
// Đặt passphrase khi đã có prf row: route PUT vẫn chặn no-ticket (chống
// session trộm ghi thêm/đổi row) → cần 1 assertion ceremony lấy ticket
// (recoverBio trong EnrollSheet.tsx) rồi PassphraseSheet "set" →
// applyPassphraseBackup(pair, pw, ticket).
//
// Z-order: PassphraseSheet z-[60] < Sheet z-[70] → đóng Sheet trước khi mở
// (parent render <BackupSheet open=…> unconditional — component sống tiếp).

import { useEffect, useState } from "react";
import { Sheet } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { PassphraseSheet } from "@/components/auth/PassphraseSheet";
import { showToast } from "@/lib/push/toast";
import {
  applyPassphraseBackup,
  fetchBackupStatus,
  recoverReasonText,
  useWrappableIdentity,
  WrapGateBody,
  type BackupStatus,
} from "./EnrollSheet";

type Status = "loading" | "error" | BackupStatus;

/** 1 dòng kênh sao lưu trong status card. */
function ChannelRow({
  icon,
  ok,
  title,
  sub,
  okClass,
}: {
  icon: IconName;
  ok: boolean;
  title: string;
  sub: string;
  okClass: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <div
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border ${
          ok ? okClass : "border-line bg-surface text-foreground/35"
        }`}
      >
        <Icon name={icon} size={20} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-bold text-foreground">
          {title}
          {ok ? " ✓" : ""}
        </p>
        <p className="text-xs font-medium text-foreground/55">{sub}</p>
      </div>
    </div>
  );
}

export function BackupSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const w = useWrappableIdentity();
  const [status, setStatus] = useState<Status>("loading");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [gateVisible, setGateVisible] = useState(false);
  const [actionErr, setActionErr] = useState<string | null>(null);

  // Reset + fetch lại mỗi lần sheet mở — render-phase adjust cho sync reset.
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setStatus("loading");
      setConfirmOpen(false);
      setPwOpen(false);
      setGateVisible(false);
      setActionErr(null);
      w.clearError();
    }
  }

  // Fetch trạng thái — async trong effect (setState sau await là OK).
  useEffect(() => {
    if (!open) return;
    let dead = false;
    void (async () => {
      const s = await fetchBackupStatus();
      if (!dead) setStatus(s);
    })();
    return () => {
      dead = true;
    };
  }, [open]);

  async function refreshStatus() {
    setStatus(await fetchBackupStatus());
  }

  /** PassphraseSheet z-[60] < Sheet z-[70] → đóng sheet trước khi mở. */
  function openPassphraseSheet() {
    setPwOpen(true);
    onClose();
  }

  /** Gate recover xong → chain mở PassphraseSheet đặt mật khẩu. */
  function handleGateReady() {
    setGateVisible(false);
    openPassphraseSheet();
  }

  function handleAction() {
    setActionErr(null);
    if (status !== "loading" && status !== "error" && status.prf) {
      // Đã có prf row → PUT passphrase cần ticket assertion → confirm trước.
      setConfirmOpen(true);
      return;
    }
    if (w.wrappable) openPassphraseSheet();
    else setGateVisible(true);
  }

  /** Confirm "thêm kênh passphrase" → ceremony lấy ticket + extractable pair. */
  async function handleConfirmAdd() {
    const r = await w.recoverBio();
    if (r.ok) {
      openPassphraseSheet();
    } else if (r.reason === "need-passphrase") {
      setGateVisible(true); // blob thực tế là passphrase-wrap → gate pw
    } else if (r.reason !== "cancelled") {
      setActionErr(r.message ?? recoverReasonText(r.reason));
    }
  }

  async function handleSetPassphrase(pw: string, accountPw?: string) {
    if (!w.wrappable) {
      return { ok: false as const, reason: "error" as const };
    }
    const r = await applyPassphraseBackup(w.wrappable, pw, w.ticket, accountPw);
    if (!r.ok) showToast(`⚠️ ${r.message}`);
    return r;
  }

  const statusData =
    status !== "loading" && status !== "error" ? status : null;
  const canSetPw = statusData !== null;
  const noBackup = statusData !== null && !statusData.prf && !statusData.passphrase;
  const prfOnly =
    statusData !== null && statusData.prf && !statusData.passphrase;

  return (
    <>
      <Sheet open={open} onClose={onClose} title="Sao lưu khoá">
        <div className="flex flex-col gap-4 px-2 pt-1 pb-2">
          {/* Status card — 2 kênh sao lưu độc lập (per-credential rows) */}
          <div className="rounded-2xl border border-line bg-surface-2 p-4">
            {status === "loading" ? (
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-line bg-surface">
                  <Icon
                    name="hourglass"
                    size={20}
                    className="animate-pulse text-foreground/40"
                  />
                </div>
                <p className="text-[14px] font-semibold text-foreground/60">
                  Đang kiểm tra…
                </p>
              </div>
            ) : status === "error" ? (
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-red-400/30 bg-red-400/10 text-red-400">
                  <Icon name="alert" size={20} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-bold text-foreground">
                    Không kiểm tra được
                  </p>
                  <p className="text-xs font-medium text-foreground/55">
                    Kiểm tra mạng rồi thử lại
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshStatus()}
                  className="min-h-[44px] shrink-0 rounded-full px-3 text-[13px] font-bold text-accent hover:bg-surface"
                >
                  Thử lại
                </button>
              </div>
            ) : statusData ? (
              <div className="space-y-3">
                <ChannelRow
                  icon="fingerprint"
                  ok={statusData.prf}
                  title="Sinh trắc học"
                  sub={
                    statusData.prf
                      ? `Đã sao lưu · ${statusData.prf_count} thiết bị`
                      : "Chưa có trên thiết bị nào"
                  }
                  okClass="border-emerald-400/30 bg-emerald-400/10 text-emerald-400"
                />
                <ChannelRow
                  icon="key"
                  ok={statusData.passphrase}
                  title="Mật khẩu khoá"
                  sub={statusData.passphrase ? "Đã đặt" : "Chưa đặt"}
                  okClass="border-sky-400/30 bg-sky-400/10 text-sky-400"
                />
              </div>
            ) : null}
          </div>

          {/* Nudge: chưa có backup nào / chỉ có prf thiếu kênh dự phòng */}
          {noBackup && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4">
              <Icon
                name="alert"
                size={18}
                className="mt-0.5 shrink-0 text-amber-400"
              />
              <p className="text-[13px] leading-snug font-semibold text-amber-300">
                Chưa có bản sao lưu — mất thiết bị = mất tin nhắn cũ. Đặt mật
                khẩu khoá ngay.
              </p>
            </div>
          )}
          {prfOnly && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4">
              <Icon
                name="alert"
                size={18}
                className="mt-0.5 shrink-0 text-amber-400"
              />
              <p className="text-[13px] leading-snug font-semibold text-amber-300">
                Chưa có mật khẩu khoá dự phòng — mất Face ID vẫn vào được nếu
                đặt.
              </p>
            </div>
          )}

          <p className="px-1 text-[12px] leading-relaxed font-medium text-foreground/50">
            🔒 Khoá mã hoá được sao lưu <b>đã mã hoá</b> — máy chủ không đọc
            được. Mật khẩu khoá khác mật khẩu đăng nhập và không khôi phục được
            nếu quên.
          </p>

          {actionErr ? (
            <p className="rounded-2xl bg-red-500/10 px-4 py-2.5 text-sm font-semibold text-red-400">
              {actionErr}
            </p>
          ) : null}

          {/* Actions */}
          {canSetPw && !gateVisible && (
            <Button
              variant={statusData?.passphrase ? "surface" : "primary"}
              size="lg"
              full
              icon={<Icon name="key" size={18} />}
              onClick={handleAction}
            >
              {statusData?.passphrase
                ? "Đặt / đổi mật khẩu khoá"
                : "Đặt mật khẩu khoá"}
            </Button>
          )}

          {gateVisible && !w.wrappable && (
            <WrapGateBody
              api={w}
              open={open}
              intro="Mở khoá mã hoá trước khi đặt mật khẩu khoá."
              onReady={handleGateReady}
            />
          )}
        </div>
      </Sheet>

      {/* Thêm kênh passphrase khi đã có prf — KHÔNG ghi đè: passphrase là row
          riêng (sentinel credential_id=''), sinh trắc học vẫn mở bình thường.
          Vẫn cần 1 assertion lấy ticket (route chặn ghi khi có prf row). */}
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={handleConfirmAdd}
        title="Thêm mật khẩu khoá dự phòng?"
        description="Mật khẩu khoá sẽ được thêm như kênh mở khoá dự phòng — sinh trắc học vẫn hoạt động bình thường. Bạn cần xác thực sinh trắc học một lần để xác nhận."
        confirmText="Tiếp tục"
      />

      <PassphraseSheet
        open={pwOpen}
        mode="set"
        onClose={() => setPwOpen(false)}
        onSubmit={handleSetPassphrase}
        onSuccess={() => {
          showToast("Đã cập nhật mật khẩu khoá ✓");
          void refreshStatus();
        }}
      />
    </>
  );
}
