"use client";

// ExportSheet — "Xuất dữ liệu" (settings): gộp plaintext đang có trong memory
// của chat store (đã unlock) thành 1 file JSON tải về máy. THUẦN CLIENT —
// không upload gì lên server. Store trống (chưa mở conv nào trong phiên) →
// hiện hướng dẫn mở conv rồi thử lại.

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Sheet } from "@/components/ui/Sheet";
import {
  EXPORT_EMPTY_MESSAGE,
  buildExportData,
  downloadExport,
} from "@/lib/account/export";
import { showToast } from "@/lib/push/toast";

export function ExportSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Reset mỗi lần sheet mở — render-phase adjust (pattern BackupSheet).
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setErr(null);
      setBusy(false);
    }
  }

  async function handleExport() {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const { data, convCount } = await buildExportData();
      downloadExport(data);
      showToast(`Đã tải ${convCount} cuộc trò chuyện`);
    } catch (e) {
      setErr(
        e instanceof Error && e.message === EXPORT_EMPTY_MESSAGE
          ? "Hãy mở các cuộc trò chuyện muốn xuất rồi thử lại"
          : "Không tạo được file xuất — kiểm tra mạng rồi thử lại",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Xuất dữ liệu">
      <div className="flex flex-col gap-4 px-2 pt-1 pb-2">
        {/* Cảnh báo bản ro — thoát khỏi lớp mã hoá */}
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4">
          <Icon
            name="alert"
            size={18}
            className="mt-0.5 shrink-0 text-amber-400"
          />
          <p className="text-[13px] leading-snug font-semibold text-amber-300">
            Dữ liệu xuất ra bản ro — thoát khỏi lớp mã hoá. File lưu plaintext
            trên máy bạn — cẩn thận người khác dùng máy.
          </p>
        </div>

        <p className="px-1 text-[12px] leading-relaxed font-medium text-foreground/50">
          Tạo 1 file JSON gồm tin nhắn đã giải mã trên thiết bị này (máy chủ
          không lưu bản rõ). Tệp đính kèm chỉ ghi tên và loại, không kèm nội
          dung tệp.
        </p>

        {/* Giới hạn phiên hiện tại */}
        <div className="flex items-start gap-2.5 rounded-2xl border border-line bg-surface-2 p-4">
          <Icon
            name="info"
            size={18}
            className="mt-0.5 shrink-0 text-foreground/45"
          />
          <p className="text-[12px] leading-snug font-medium text-foreground/55">
            Chỉ gồm các cuộc trò chuyện đã tải trong phiên này
          </p>
        </div>

        {err ? (
          <p className="rounded-2xl bg-red-500/10 px-4 py-2.5 text-sm font-semibold text-red-400">
            {err}
          </p>
        ) : null}

        <Button
          variant="primary"
          size="lg"
          full
          loading={busy}
          icon={<Icon name="download" size={18} />}
          onClick={() => void handleExport()}
        >
          {busy ? "Đang tạo file…" : "Tạo file xuất"}
        </Button>
      </div>
    </Sheet>
  );
}
