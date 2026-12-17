"use client";
import { LinkFamilySheet } from "@/components/family/LinkFamilySheet";
import { Icon } from "@/components/ui/Icon";
import { useFamilyMembership } from "@/lib/hooks/use-family";
import { useState } from "react";

/**
 * Banner trên /chats khi account chưa thuộc family nào — đường link-sau cho
 * con đã register nhưng chưa nhập mã (bỏ dở bước family-code / chưa có mã).
 * Dismiss chỉ ẩn phiên hiện tại; vẫn mở lại được từ Settings → Nhập mã gia đình.
 */
export function LinkFamilyBanner() {
  const { status, refresh } = useFamilyMembership();
  const [dismissed, setDismissed] = useState(false);
  const [open, setOpen] = useState(false);

  if (status !== "unlinked" || dismissed) return null;

  return (
    <>
      <div className="mx-4 mt-3 flex items-center gap-3 rounded-3xl border border-accent/30 bg-accent/10 p-3.5 shadow-sm">
        <span className="text-2xl select-none">👨‍👩‍👧</span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-extrabold text-foreground">
            Chưa kết nối gia đình
          </p>
          <p className="text-[11px] font-medium text-foreground/55">
            Nhập mã 6 số từ ba mẹ để vào nhóm nhà mình
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="min-h-[44px] shrink-0 rounded-full bg-accent px-4 text-[13px] font-extrabold text-accent-ink shadow-sm transition-transform active:scale-95"
        >
          Nhập mã
        </button>
        <button
          type="button"
          aria-label="Để sau"
          onClick={() => setDismissed(true)}
          className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-foreground/40 transition-colors hover:text-foreground/70"
        >
          <Icon name="x" size={16} />
        </button>
      </div>

      <LinkFamilySheet
        open={open}
        onClose={() => setOpen(false)}
        onLinked={refresh}
      />
    </>
  );
}
