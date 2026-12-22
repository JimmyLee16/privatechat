"use client";

// DevicesSheet — sheet "Thiết bị & khoá" trong /settings:
// liệt kê webauthn credentials (Face ID / vân tay) của account + thu hồi từng
// khoá. Client KHÔNG đọc bảng trực tiếp (RLS deny) — mọi đọc/xoá qua
// /api/webauthn/credentials.
// "Thiết bị này" = credential_id ghi trong wrapped-key local (IndexedDB) —
// chính là credential đã unlock trên máy này; không có thì không hiện badge.

import { useCallback, useEffect, useState } from "react";
import { Sheet } from "@/components/ui/Sheet";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { showToast } from "@/lib/push/toast";
import { loadWrappedKey } from "@/lib/crypto/keystore";
import { useUnlockStore } from "@/lib/stores/unlock";
import { createClient } from "@/lib/supabase/client";

interface CredentialItem {
  /** base64url — khoá để DELETE. */
  credential_id: string;
  device_name: string | null;
  transports: string[] | null;
  last_used_at: string | null;
  created_at: string;
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("vi-VN");

export function DevicesSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [items, setItems] = useState<CredentialItem[] | null>(null); // null = loading
  const [error, setError] = useState(false);
  const [thisCredId, setThisCredId] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<CredentialItem | null>(null);
  // H2 step-up: sau ConfirmDialog → form mật khẩu đăng nhập gửi kèm DELETE body
  const [pwStep, setPwStep] = useState(false);
  const [pw, setPw] = useState("");
  const [pwBusy, setPwBusy] = useState(false);

  // Reset khi sheet vừa mở — render-phase adjustment (không setState trong effect).
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setItems(null);
      setError(false);
      setThisCredId(null);
      setRevoking(null);
      setPwStep(false);
      setPw("");
    }
  }

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/webauthn/credentials");
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { credentials?: CredentialItem[] };
      setItems(data.credentials ?? []);
      setError(false);

      // "Thiết bị này": credential lưu trong wrapped-key local của máy này.
      const uid =
        useUnlockStore.getState().userId ??
        (await createClient().auth.getUser()).data.user?.id ??
        null;
      const blob = uid ? await loadWrappedKey(uid).catch(() => null) : null;
      setThisCredId(blob?.credentialId ?? null);
    } catch {
      setItems(null);
      setError(true);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    // Defer sang task sau — tránh setState sync trong effect body
    // (pattern setTimeout-callback của repo: NotificationPrompt/use-user-search).
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [open, load]);

  const retry = () => {
    setItems(null);
    setError(false);
    void load();
  };

  const cancelRevoke = () => {
    setRevoking(null);
    setPwStep(false);
    setPw("");
  };

  const revoke = async (item: CredentialItem, password: string) => {
    // fetch throw (mất mạng) → toast, không để rejection trốt qua ConfirmDialog.
    setPwBusy(true);
    try {
      const res = await fetch(
        `/api/webauthn/credentials?credential_id=${encodeURIComponent(item.credential_id)}`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password }),
        },
      ).catch(() => null);
      const data = (await res?.json().catch(() => ({}))) as
        | {
            remaining?: number;
            // Contract cũ gọi revoked_wrapped_backup; route hiện trả
            // removed_backup — nhận cả hai cho chắc.
            revoked_wrapped_backup?: boolean;
            removed_backup?: boolean;
            removed_v3_backups?: number;
            error?: string;
          }
        | undefined;
      if (!res?.ok) {
        showToast(
          data?.error
            ? `⚠️ ${data.error}`
            : "Không thu hồi được — kiểm tra mật khẩu rồi thử lại",
          "⚠️",
        );
        return;
      }
      cancelRevoke();
      showToast("Đã thu hồi ✓");
      // Per-credential backup rows: cred vừa xoá có thể còn backup row gắn —
      // server xoá theo và báo cờ trong response.
      if (
        data?.revoked_wrapped_backup ||
        data?.removed_backup ||
        (data?.removed_v3_backups ?? 0) > 0
      ) {
        showToast(
          "Bản sao lưu gắn thiết bị này đã xoá theo — các thiết bị khác không bị ảnh hưởng",
          "🗑️",
        );
      }
      if (data?.remaining === 0) {
        showToast("Bạn cần mật khẩu khoá để mở trên thiết bị mới", "🔑");
      }
      void load();
    } finally {
      setPwBusy(false);
    }
  };

  const revokingIsThisDevice =
    revoking !== null && revoking.credential_id === thisCredId;

  return (
    <>
      <Sheet open={open} onClose={onClose} title="📱 Thiết bị & khoá">
        <p className="mx-auto mb-4 max-w-xs text-center text-[13px] leading-relaxed font-medium text-foreground/55">
          Khoá sinh trắc học (Face ID / vân tay) giúp mở khoá tin nhắn trên từng
          thiết bị.
        </p>

        {revoking && pwStep && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (revoking && !pwBusy && pw) void revoke(revoking, pw);
            }}
            className="mb-4 space-y-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4"
          >
            <p className="text-[12px] leading-snug font-semibold text-amber-300">
              Xác nhận mật khẩu đăng nhập để thu hồi khoá trên “
              {revoking.device_name ?? "Thiết bị không tên"}”.
            </p>
            <input
              type="password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              placeholder="Mật khẩu đăng nhập"
              autoComplete="current-password"
              autoFocus
              className="w-full rounded-2xl border border-line bg-surface-2 px-4 py-3.5 text-base font-medium text-foreground outline-none focus:border-accent min-h-[44px]"
            />
            <div className="flex gap-2">
              <Button
                type="button"
                variant="surface"
                size="sm"
                onClick={cancelRevoke}
              >
                Hủy
              </Button>
              <Button
                type="submit"
                variant="danger"
                size="sm"
                loading={pwBusy}
                disabled={!pw}
              >
                Xác nhận thu hồi
              </Button>
            </div>
          </form>
        )}

        {items === null && !error ? (
          /* Skeleton loading */
          <div className="space-y-2.5" aria-label="Đang tải">
            {[0, 1].map((i) => (
              <div
                key={i}
                className="flex animate-pulse items-center gap-3 rounded-3xl border border-line bg-surface-2/60 p-4"
              >
                <div className="h-11 w-11 rounded-2xl bg-foreground/10" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-28 rounded-full bg-foreground/10" />
                  <div className="h-3 w-40 rounded-full bg-foreground/10" />
                </div>
                <div className="h-9 w-20 rounded-full bg-foreground/10" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <p className="text-sm font-semibold text-foreground/60">
              Không tải được danh sách thiết bị
            </p>
            <Button variant="surface" size="sm" onClick={retry}>
              Thử lại
            </Button>
          </div>
        ) : items && items.length === 0 ? (
          <EmptyState
            emoji="📱"
            title="Chưa có thiết bị nào đăng ký sinh trắc học"
            hint="Dùng “Đăng ký lại khuôn mặt” trong Cài đặt để thêm khoá cho thiết bị."
          />
        ) : (
          <div className="divide-y divide-line/60 overflow-hidden rounded-3xl border border-line bg-surface-2/40">
            {(items ?? []).map((item) => {
              const isThisDevice = item.credential_id === thisCredId;
              return (
                <div
                  key={item.credential_id}
                  className="flex min-h-[56px] items-center gap-3 p-4"
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-sky-400/25 bg-sky-400/10 text-sky-500">
                    <Icon name="smartphone" size={20} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[15px] font-bold text-foreground">
                        {item.device_name ?? "Thiết bị không tên"}
                      </span>
                      {isThisDevice && (
                        <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-500">
                          Thiết bị này
                        </span>
                      )}
                    </div>
                    <div className="truncate text-xs font-medium text-foreground/55">
                      Thêm {fmtDate(item.created_at)}
                      {item.last_used_at
                        ? ` · Dùng gần nhất ${fmtDate(item.last_used_at)}`
                        : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRevoking(item)}
                    className="min-h-[44px] shrink-0 rounded-full border border-red-500/25 bg-red-500/10 px-4 text-[13px] font-bold text-red-500 transition-colors hover:bg-red-500/15 active:scale-95 dark:text-red-400"
                  >
                    Thu hồi
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Sheet>

      <ConfirmDialog
        open={revoking !== null && !pwStep}
        onClose={cancelRevoke}
        onConfirm={() => setPwStep(true)}
        title="Thu hồi khoá trên thiết bị này?"
        description={`Thiết bị “${revoking?.device_name ?? "Thiết bị không tên"}” sẽ không mở được khoá bằng sinh trắc học nữa.${
          revokingIsThisDevice
            ? " Đây là thiết bị hiện tại — lần mở sau sẽ cần mật khẩu khoá."
            : ""
        } Bạn sẽ cần xác nhận mật khẩu đăng nhập.`}
        confirmText="Tiếp tục"
        destructive
      />
    </>
  );
}
