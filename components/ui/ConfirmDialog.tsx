"use client";
import { useState } from "react";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

/** Dialog xác nhận — variant destructive cho hành động xoá/nguy hiểm */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmText = "Xác nhận",
  cancelText = "Huỷ",
  destructive,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  destructive?: boolean;
}) {
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
      onClose();
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title={title}>
      {description ? (
        <p className="mb-5 text-center text-[13px] leading-relaxed font-medium text-foreground/60">
          {description}
        </p>
      ) : null}
      <div className="flex gap-2.5">
        <Button variant="surface" full onClick={onClose} disabled={busy}>
          {cancelText}
        </Button>
        <Button
          variant={destructive ? "danger" : "primary"}
          full
          onClick={confirm}
          loading={busy}
        >
          {confirmText}
        </Button>
      </div>
    </Dialog>
  );
}
