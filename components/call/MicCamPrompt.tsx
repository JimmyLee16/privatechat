"use client";

// Xin quyền mic/cam lúc call (không xin trước — plan §2.6).
// Render khi getUserMedia fail/denied: giải thích + hướng dẫn mở lại quyền.

import type { CallMedia } from "@/lib/call/rtc";
import { Icon } from "@/components/ui/Icon";

interface MicCamPromptProps {
  open: boolean;
  media: CallMedia;
  /** 'denied' = user/OS chặn → hướng dẫn mở lại trong Settings; 'error' = lỗi khác */
  kind?: "denied" | "error";
  onRetry?: () => void;
  onClose?: () => void;
}

export function MicCamPrompt({
  open,
  media,
  kind = "denied",
  onRetry,
  onClose,
}: MicCamPromptProps) {
  if (!open) return null;

  const need = media === "video" ? "micro và camera" : "micro";

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm sm:items-center">
      <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-[#1E1B29] p-6 shadow-2xl">
        <div className="mb-4 flex justify-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-sky-300/15">
            <Icon
              name={media === "video" ? "video" : "mic"}
              size={30}
              className="text-sky-300"
            />
          </div>
        </div>
        <h2 className="mb-2 text-center text-lg font-bold text-slate-100">
          {kind === "denied"
            ? `Cần quyền ${need}`
            : `Không mở được ${need}`}
        </h2>
        <p className="mb-4 text-center text-sm leading-relaxed text-slate-300">
          {kind === "denied"
            ? `PrivateChat cần dùng ${need} để gọi. Quyền đang bị tắt — mở lại trong phần cài đặt trang web của trình duyệt, rồi bấm "Thử lại".`
            : `Có lỗi khi truy cập ${need}. Kiểm tra thiết bị rồi thử lại nhé.`}
        </p>
        {kind === "denied" && (
          <div className="mb-5 rounded-2xl bg-white/5 p-3 text-xs leading-relaxed text-slate-400">
            <p className="mb-1 font-semibold text-slate-300">Cách mở lại:</p>
            <p>
              • Chrome/Edge: bấm icon{" "}
              <Icon
                name="lock"
                size={12}
                className="inline-block align-[-2px] text-slate-300"
              />{" "}
              trên thanh địa chỉ → Quyền → bật{" "}
              {media === "video" ? "Mic + Camera" : "Mic"}.
            </p>
            <p>• Safari iOS: Settings → Safari → {media === "video" ? "Camera & Microphone" : "Microphone"}.</p>
          </div>
        )}
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="h-12 flex-1 rounded-full bg-white/10 font-semibold text-slate-200 transition-all hover:bg-white/15 active:scale-95"
          >
            Để sau
          </button>
          <button
            type="button"
            onClick={onRetry}
            className="h-12 flex-1 rounded-full bg-sky-400 font-semibold text-slate-900 transition-all hover:bg-sky-300 active:scale-95"
          >
            Thử lại
          </button>
        </div>
      </div>
    </div>
  );
}
