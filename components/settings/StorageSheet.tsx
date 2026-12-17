"use client";

// StorageSheet — Settings → "Quản lý dung lượng" (kiểu WhatsApp Storage and
// data). Mở từ /settings. Cho phép:
//   - xem usage/quota (navigator.storage.estimate) + % đã dùng
//   - xoá cache tin nhắn Dexie (tải lại từ máy chủ khi mở conv)
//   - xoá media ciphertext đã tải (Cache Storage `pc-attachment-blobs`)
//   - bật storage persisted (chống iOS dọn IndexedDB khi hết chỗ)
// Xoá 2 row dùng inline confirm 2 bước (bấm "Xoá" → "Xoá?" đỏ → thực thi;
// đóng sheet là reset armed) — KHÔNG dùng ConfirmDialog modal cho thao tác nhẹ.
// Helpers pure: lib/account/storage.ts.

import { useEffect, useState } from "react";
import { Sheet } from "@/components/ui/Sheet";
import { ListRow, RowIcon } from "@/components/ui/ListRow";
import { Switch } from "@/components/ui/Switch";
import { Icon } from "@/components/ui/Icon";
import { showToast } from "@/lib/push/toast";
import {
  formatBytes,
  getStorageEstimate,
  purgeBlobCache,
  purgeMessageCache,
  setPersisted,
  type StorageEstimateResult,
} from "@/lib/account/storage";

type EstState = "loading" | "unsupported" | StorageEstimateResult;
/** Row đang ở bước confirm thứ 2 (bấm lần nữa mới thực sự xoá). */
type Armed = "msg" | "media" | null;

export function StorageSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [est, setEst] = useState<EstState>("loading");
  const [armed, setArmed] = useState<Armed>(null);
  const [busy, setBusy] = useState<Armed>(null);
  const [persistBusy, setPersistBusy] = useState(false);

  // Reset mỗi lần sheet mở — render-phase adjust cho sync reset (BackupSheet).
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setEst("loading");
      setArmed(null);
      setBusy(null);
      setPersistBusy(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    let dead = false;
    void (async () => {
      const e = await getStorageEstimate();
      if (!dead) setEst(e ?? "unsupported");
    })();
    return () => {
      dead = true;
    };
  }, [open]);

  async function refresh() {
    setEst("loading");
    const e = await getStorageEstimate();
    setEst(e ?? "unsupported");
  }

  function arm(which: Exclude<Armed, null>) {
    setArmed(which);
  }

  function disarm() {
    setArmed(null);
  }

  async function handlePurgeMessages() {
    if (busy) return;
    setBusy("msg");
    disarm();
    try {
      await purgeMessageCache();
      showToast("Đã xoá cache tin nhắn ✓");
    } catch {
      showToast("⚠️ Không xoá được cache — thử lại");
    } finally {
      setBusy(null);
      void refresh();
    }
  }

  async function handlePurgeBlobs() {
    if (busy) return;
    setBusy("media");
    disarm();
    try {
      const n = await purgeBlobCache();
      showToast(n > 0 ? `Đã xoá ${n} mục` : "Không có media nào trong bộ nhớ tạm");
    } catch {
      showToast("⚠️ Không xoá được media — thử lại");
    } finally {
      setBusy(null);
      void refresh();
    }
  }

  async function handlePersist(v: boolean) {
    if (persistBusy) return;
    setPersistBusy(true);
    try {
      const now = await setPersisted(v);
      if (v && now) showToast("Đã bật giữ dữ liệu trên thiết bị ✓");
      else if (v && !now)
        showToast("⚠️ Trình duyệt chưa cấp — có thể bật trong cài đặt site");
      else if (!v && now)
        // Honest: không có API un-persist chuẩn từ JS.
        showToast(
          "Trình duyệt không hỗ trợ tắt từ đây — tắt trong cài đặt site của trình duyệt",
        );
      await refresh();
    } finally {
      setPersistBusy(false);
    }
  }

  // Nút hành động 2 bước: bấm 1 → "Xoá?" đỏ, bấm 2 → chạy. min 44px touch.
  function confirmButton(which: Exclude<Armed, null>) {
    const isArmed = armed === which;
    const isBusy = busy === which;
    const onClick =
      which === "msg" ? () => void handlePurgeMessages() : () => void handlePurgeBlobs();
    return (
      <button
        type="button"
        disabled={busy !== null}
        onClick={() => (isArmed ? onClick() : arm(which))}
        className={`min-h-[44px] shrink-0 rounded-full px-4 text-[13px] font-bold transition-all active:scale-[0.97] disabled:opacity-50 ${
          isArmed
            ? "border border-red-400/30 bg-red-500/15 text-red-500 dark:text-red-400"
            : "border border-accent/25 bg-accent/10 text-accent"
        }`}
      >
        {isBusy ? "Đang xoá…" : isArmed ? "Xoá?" : "Xoá"}
      </button>
    );
  }

  const data = est !== "loading" && est !== "unsupported" ? est : null;
  const pct =
    data && data.quota > 0
      ? Math.min(100, Math.round((data.usage / data.quota) * 100))
      : 0;
  const pctText =
    data && data.usage > 0 && pct === 0 ? "<1%" : `${pct}%`;

  return (
    <Sheet open={open} onClose={onClose} title="Quản lý dung lượng">
      <div className="flex flex-col gap-4 px-1 pt-1 pb-2">
        {/* Usage / quota — navigator.storage.estimate */}
        <div className="rounded-2xl border border-line bg-surface-2/50 p-4">
          {est === "loading" ? (
            <div className="flex items-center gap-3">
              <Icon
                name="hourglass"
                size={20}
                className="animate-pulse text-foreground/40"
              />
              <p className="text-[14px] font-semibold text-foreground/60">
                Đang kiểm tra dung lượng…
              </p>
            </div>
          ) : est === "unsupported" ? (
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-400/10 text-amber-400">
                <Icon name="alert" size={20} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-bold text-foreground">
                  Không xem được dung lượng
                </p>
                <p className="text-xs font-medium text-foreground/55">
                  Trình duyệt không hỗ trợ báo dung lượng
                </p>
              </div>
              <button
                type="button"
                onClick={() => void refresh()}
                className="flex min-h-[44px] shrink-0 items-center rounded-full px-3 text-[13px] font-bold text-accent hover:bg-surface"
              >
                <Icon name="refresh-cw" size={16} />
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-baseline justify-between">
                <p className="text-[14px] font-bold text-foreground">
                  Đã dùng{" "}
                  <span className="text-accent">
                    {formatBytes(est.usage)}
                  </span>{" "}
                  / {formatBytes(est.quota)}
                </p>
                <span className="text-[12px] font-bold text-accent">
                  {pctText}
                </span>
              </div>
              {/* Thanh usage — gradient accent theo tokens */}
              <div
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-2.5 overflow-hidden rounded-full bg-surface"
              >
                <div
                  className="h-full rounded-full bg-gradient-to-r from-accent-soft to-accent transition-[width] duration-300"
                  style={{ width: `${Math.max(pct, est.usage > 0 ? 2 : 0)}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Row xoá cache tin nhắn — Dexie `messages` (outbox/meta KHÔNG đụng) */}
        <ListRow
          leading={
            <RowIcon
              icon={<Icon name="message-circle" size={20} />}
              className={
                armed === "msg"
                  ? "border-red-400/30 bg-red-400/10 text-red-400"
                  : "border-sky-400/25 bg-sky-400/10 text-sky-500"
              }
            />
          }
          title="Xoá cache tin nhắn"
          subtitle={
            armed === "msg"
              ? "Bấm “Xoá?” lần nữa để xác nhận"
              : "Tin nhắn sẽ tải lại từ máy chủ khi mở cuộc trò chuyện"
          }
          trailing={confirmButton("msg")}
        />

        {/* Row xoá media ciphertext đã tải — Cache Storage SW */}
        <ListRow
          leading={
            <RowIcon
              icon={<Icon name="image" size={20} />}
              className={
                armed === "media"
                  ? "border-red-400/30 bg-red-400/10 text-red-400"
                  : "border-violet-400/25 bg-violet-400/10 text-violet-400"
              }
            />
          }
          title="Xoá media đã tải"
          subtitle={
            armed === "media"
              ? "Bấm “Xoá?” lần nữa để xác nhận"
              : "Ảnh/video mã hoá đã lưu tạm sẽ tải lại khi xem"
          }
          trailing={confirmButton("media")}
        />

        {/* Row persisted storage — chống eviction khi hết chỗ */}
        <ListRow
          leading={
            <RowIcon
              icon={<Icon name="pin" size={20} />}
              className="border-emerald-400/25 bg-emerald-400/10 text-emerald-500"
            />
          }
          title="Giữ dữ liệu trên thiết bị"
          subtitle="Giảm nguy cơ trình duyệt (vd iOS) dọn tin nhắn lưu tạm khi hết bộ nhớ"
          trailing={
            <Switch
              checked={data ? data.persisted : false}
              onChange={(v) => void handlePersist(v)}
              disabled={!data || persistBusy}
              label="Giữ dữ liệu trên thiết bị"
            />
          }
        />

        <p className="px-1 text-[12px] leading-relaxed font-medium text-foreground/50">
          🔒 Xoá ở đây chỉ giải phóng bộ nhớ tạm của thiết bị — tin nhắn vẫn
          được lưu <b>mã hoá</b> đầy đủ trên máy chủ. Trình duyệt quyết định
          việc cấp “giữ dữ liệu”, không đảm bảo 100%.
        </p>
      </div>
    </Sheet>
  );
}
