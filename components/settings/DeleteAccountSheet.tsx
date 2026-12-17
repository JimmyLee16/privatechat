"use client";

// DeleteAccountSheet — "Xoá tài khoản" trong /settings (Settings Phase 2).
// Hai bước, kiểu Telegram (quyết định chủ dự án: con TỰ XOÁ được tài khoản):
//  1. Confirm: copy đỏ honest — xoá là vĩnh viễn, khoá mã hoá mất ⇒ tin cũ
//     không khôi phục được; tin đã gửi trong hội thoại chung cũng bị xoá.
//     Con thì thêm "Ba mẹ sẽ nhận thông báo." Phải gõ đúng username để mở nút
//     (chống bấm nhầm).
//  2. Re-auth: nhập mật khẩu → POST /api/account/delete tạo durable job.
//     Sheet resume từng step bằng one-time resume token (session bị revoke ở
//     step đầu). Chỉ khi status=done mới báo đã xoá → signOut + /login. Nếu đóng
//     sheet giữa chừng, coordinator vẫn phải gọi worker endpoint để tiếp tục.
// Pattern: BackupSheet (render-phase reset khi mở) + PassphraseSheet (input
// mật khẩu + toggle hiện, touch ≥44px). Accent rose-500 — danger zone.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { showToast } from "@/lib/push/toast";
import { createClient } from "@/lib/supabase/client";

export function DeleteAccountSheet({
  open,
  onClose,
  username,
  isChild,
}: {
  open: boolean;
  onClose: () => void;
  username: string;
  isChild: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = useState<"confirm" | "reauth">("confirm");
  const [typed, setTyped] = useState("");
  const [pw, setPw] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [resume, setResume] = useState<{ jobId: string; token: string } | null>(null);

  // Reset fields mỗi lần sheet mở — render-phase adjustment (pattern BackupSheet).
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setStep("confirm");
      setTyped("");
      setPw("");
      setShowPw(false);
      setBusy(false);
      setErr(null);
      setResume(null);
    }
  }

  const typedMatch = typed.trim() === username && username.length > 0;

  async function handleDelete(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr(null);
    type Job = {
      jobId: string;
      resumeToken?: string;
      status: "pending" | "deleting" | "failed" | "done";
      step: string;
      error?: string | null;
    };
    const readJob = async (res: Response) =>
      (await res.json().catch(() => null)) as (Job & { error?: string }) | null;
    let hasResume = resume !== null;

    try {
      let job: Job | null = null;
      let active = resume;
      if (!active) {
        const res = await fetch("/api/account/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: pw }),
        });
        const data = await readJob(res);
        if (!res.ok || !data?.jobId || !data.resumeToken) {
          setErr(data?.error ?? "Không tạo được tiến trình xoá — thử lại");
          return;
        }
        active = { jobId: data.jobId, token: data.resumeToken };
        setResume(active); // giữ retry được kể cả khi session vừa bị revoke
        hasResume = true;
        job = data;
      }

      while (active) {
        if (job?.status === "done") {
          await createClient().auth.signOut().catch(() => {});
          showToast("Tài khoản đã được xoá vĩnh viễn");
          router.push("/login");
          return;
        }
        if (job?.status === "failed") {
          setErr(
            `Tiến trình tạm dừng ở bước ${job.step}. Lỗi đã được ghi lại; bấm Tiếp tục xoá để thử lại, không tạo job mới.`,
          );
          return;
        }

        await new Promise((resolve) => setTimeout(resolve, 400));
        const res = await fetch("/api/account/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobId: active.jobId, resumeToken: active.token }),
        });
        // Worker khác đang giữ lease/backoff: chờ rồi resume, không chạy song song.
        if (res.status === 409 || res.status === 425) {
          await new Promise((resolve) => setTimeout(resolve, 1200));
          continue;
        }
        const data = await readJob(res);
        if (!res.ok || !data) {
          setErr(data?.error ?? "Không resume được tiến trình — thử lại");
          return;
        }
        job = data;
      }
    } catch {
      setErr(
        hasResume
          ? "Lỗi mạng — tiến trình đã được lưu. Bấm Tiếp tục xoá khi có mạng."
          : "Lỗi mạng — kiểm tra kết nối rồi thử lại",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Xoá tài khoản">
      <div className="flex flex-col gap-4 px-2 pt-1 pb-2">
        {/* Cảnh báo đỏ — honest: không có đường quay lại */}
        <div className="flex items-start gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4">
          <Icon
            name="alert"
            size={20}
            className="mt-0.5 shrink-0 text-rose-400"
          />
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-bold text-rose-300">
              Xoá vĩnh viễn
            </p>
            <p className="mt-1 text-[13px] leading-snug font-semibold text-rose-200/90">
              Khoá mã hoá mất — tin nhắn cũ KHÔNG thể khôi phục bằng cách nào.
              Tin bạn gửi trong hội thoại chung cũng bị xoá.
            </p>
            {isChild && (
              <p className="mt-2 flex items-center gap-1.5 text-[13px] leading-snug font-semibold text-rose-200/90">
                <Icon name="bell" size={14} className="shrink-0" />
                Ba mẹ sẽ nhận thông báo.
              </p>
            )}
          </div>
        </div>

        {step === "confirm" ? (
          <>
            <div>
              <label
                htmlFor="delete-confirm-input"
                className="mb-1.5 block px-1 text-xs font-bold text-foreground/60"
              >
                Gõ <span className="font-extrabold text-foreground">{username}</span>{" "}
                để xác nhận
              </label>
              <input
                id="delete-confirm-input"
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder={username}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className="w-full rounded-2xl border border-line bg-surface-2 px-4 py-3.5 text-base font-medium text-foreground outline-none focus:border-rose-400 min-h-[44px]"
              />
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                disabled={!typedMatch || busy}
                onClick={() => {
                  setErr(null);
                  setStep("reauth");
                }}
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-rose-500 px-6 text-[15px] font-extrabold text-white shadow-lg shadow-rose-500/25 transition-all hover:bg-rose-600 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none"
              >
                <Icon name="trash" size={18} />
                Tiếp tục
              </button>
              <Button variant="surface" full onClick={onClose} disabled={busy}>
                Huỷ
              </Button>
            </div>
          </>
        ) : (
          <form onSubmit={handleDelete} className="flex flex-col gap-3">
            <div>
              <label
                htmlFor="delete-pw-input"
                className="mb-1.5 block px-1 text-xs font-bold text-foreground/60"
              >
                Xác nhận bằng mật khẩu đăng nhập
              </label>
              <div className="relative">
                <input
                  id="delete-pw-input"
                  type={showPw ? "text" : "password"}
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                  placeholder="Mật khẩu"
                  autoComplete="current-password"
                  className="w-full rounded-2xl border border-line bg-surface-2 px-4 py-3.5 pr-12 text-base font-medium text-foreground outline-none focus:border-rose-400 min-h-[44px]"
                />
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-2 text-foreground/50 hover:text-foreground min-h-[44px] min-w-[44px]"
                  aria-label={showPw ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                >
                  <Icon name={showPw ? "eye-off" : "eye"} size={18} />
                </button>
              </div>
            </div>

            {err ? (
              <p className="rounded-2xl bg-red-500/10 px-4 py-2.5 text-sm font-semibold text-red-400">
                {err}
              </p>
            ) : null}

            <div className="flex gap-2.5">
              <Button
                variant="surface"
                full
                onClick={() => setStep("confirm")}
                disabled={busy || resume !== null}
              >
                Quay lại
              </Button>
              <button
                type="submit"
                disabled={busy || (!resume && !pw)}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full bg-rose-500 px-6 text-sm font-extrabold text-white shadow-lg shadow-rose-500/25 transition-all hover:bg-rose-600 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none"
              >
                <Icon name="trash" size={16} />
                {busy ? "Đang xoá…" : resume ? "Tiếp tục xoá" : "Xoá vĩnh viễn"}
              </button>
            </div>
          </form>
        )}
      </div>
    </Sheet>
  );
}
