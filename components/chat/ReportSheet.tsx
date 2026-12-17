"use client";

// ReportSheet — báo cáo thành viên (Wave 5, tasklog #37). Mở từ MemberSheet.
// Reporter insert THẲNG `user_reports` qua supabase client (RLS ur_insert chỉ
// cho reporter_id = auth.uid()) — server không nhận gì ngoài report_id. Nếu
// reporter là con → fire-and-forget POST /api/reports/notify để server push
// ping `type:'security'` tới ba mẹ (payload whitelist, KHÔNG nội dung).
// Adult → chỉ lưu DB, đội vận hành xem xét sau.
// Pattern reset: render-phase adjustment khi mở (BackupSheet/DeleteAccountSheet),
// touch targets ≥44px.

import { useState } from "react";
import { Sheet } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { showToast } from "@/lib/push/toast";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils/cn";
import { useChatStore } from "@/lib/stores/chat";

const REASONS = [
  { value: "spam", label: "Spam" },
  { value: "harassment", label: "Quấy rối" },
  { value: "inappropriate", label: "Nội dung không phù hợp" },
  { value: "other", label: "Lý do khác" },
] as const;

type Reason = (typeof REASONS)[number]["value"];

export function ReportSheet({
  open,
  onClose,
  target,
}: {
  open: boolean;
  onClose: () => void;
  target: { id: string; name: string };
}) {
  const me = useChatStore((s) => s.me);
  const myRole = useChatStore((s) => s.myRole);
  const [reason, setReason] = useState<Reason>("harassment");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  // Reset fields mỗi lần sheet mở — render-phase adjustment (pattern BackupSheet).
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setReason("harassment");
      setNote("");
      setBusy(false);
    }
  }

  const isChild = myRole === "child";

  const submit = async () => {
    if (busy || !me || !target.id) return;
    setBusy(true);
    const supabase = createClient();
    const { data, error } = await supabase
      .from("user_reports")
      .insert({
        reporter_id: me,
        target_id: target.id,
        reason,
        note: note.trim() || null,
      })
      .select("id")
      .single();
    setBusy(false);
    if (error || !data) {
      showToast("Không gửi được — thử lại");
      return;
    }
    // Fire-and-forget: server push tới ba mẹ nếu reporter là con (catch im lặng).
    fetch("/api/reports/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        report_id: data.id,
        event_id: `report:${data.id}`,
      }),
    }).catch(() => {});
    showToast("Đã gửi báo cáo ✓");
    onClose();
  };

  return (
    <Sheet open={open} onClose={onClose} title="Báo cáo người này">
      <div className="flex flex-col gap-4 px-2 pt-1 pb-2">
        {/* Copy theo role — con: ba mẹ xem xét; adult: đội vận hành */}
        <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface-2/50 p-3">
          <Icon
            name="shield"
            size={18}
            className="mt-0.5 shrink-0 text-foreground/50"
          />
          <p className="text-[13px] leading-snug font-semibold text-foreground/70">
            Báo cáo{" "}
            <span className="font-extrabold text-foreground">{target.name}</span>.{" "}
            {isChild
              ? "Báo cáo được gửi tới ba mẹ của bạn để xem xét."
              : "Báo cáo được ghi lại để đội vận hành xem xét."}
          </p>
        </div>

        {/* Lý do — radio-style, chọn 1, mặc định "Quấy rối" */}
        <div>
          <p className="mb-1.5 px-1 text-xs font-bold text-foreground/60">
            Lý do báo cáo
          </p>
          <div
            role="radiogroup"
            aria-label="Lý do báo cáo"
            className="flex flex-col gap-2"
          >
            {REASONS.map((r) => {
              const active = reason === r.value;
              return (
                <button
                  key={r.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={busy}
                  onClick={() => setReason(r.value)}
                  className={cn(
                    "flex min-h-[48px] w-full items-center gap-3 rounded-2xl border px-4 py-2 text-left text-[14px] font-bold transition-colors",
                    active
                      ? "border-rose-400/60 bg-rose-400/10 text-rose-500 dark:text-rose-300"
                      : "border-line bg-surface-2 text-foreground/75 active:bg-surface-2/60",
                  )}
                >
                  <span
                    className={cn(
                      "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2",
                      active ? "border-rose-500" : "border-foreground/30",
                    )}
                  >
                    {active ? (
                      <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
                    ) : null}
                  </span>
                  {r.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Ghi chú — optional, maxLength 500 */}
        <div>
          <label
            htmlFor="report-note"
            className="mb-1.5 block px-1 text-xs font-bold text-foreground/60"
          >
            Thêm chi tiết
          </label>
          <textarea
            id="report-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            rows={3}
            placeholder="Thêm chi tiết giúp ba mẹ xử lý nhanh hơn (không bắt buộc)"
            className="w-full resize-none rounded-2xl border border-line bg-surface-2 px-4 py-3 text-[14px] font-medium text-foreground outline-none placeholder:text-foreground/35 focus:border-rose-400 min-h-[44px]"
          />
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void submit()}
          className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-rose-500 px-6 text-[15px] font-extrabold text-white shadow-lg shadow-rose-500/25 transition-all hover:bg-rose-600 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none"
        >
          <Icon name="send" size={18} />
          {busy ? "Đang gửi…" : "Gửi báo cáo"}
        </button>
        <Button variant="surface" full onClick={onClose} disabled={busy}>
          Huỷ
        </Button>
      </div>
    </Sheet>
  );
}
