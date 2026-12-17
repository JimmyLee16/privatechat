"use client";
import { useState } from "react";
import { Card, roleLabel } from "./_shared";
import { Icon } from "@/components/ui/Icon";
import { showToast } from "@/lib/push/toast";
import { useFamilyInvites } from "@/lib/hooks/use-family";

/**
 * Banner lời mời gia đình — hiện khi MÌNH có invite pending (mới nhất),
 * render null khi không có. Đồng ý → tham gia gia đình + toast;
 * Từ chối → ẩn banner.
 */
export function FamilyInviteBanner() {
  const { invites, refresh, accept, decline } = useFamilyInvites();
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);

  const invite = invites.find((i) => i.status === "pending") ?? null;

  if (!invite) return null;

  const act = async (kind: "accept" | "decline") => {
    if (busy || !invite) return;
    setBusy(kind);
    try {
      const r =
        kind === "accept" ? await accept(invite.id) : await decline(invite.id);
      if (!r.ok) {
        showToast(`⚠️ ${r.error ?? "Không xử lý được — thử lại"}`);
        return;
      }
      await refresh();
      if (kind === "accept") showToast("Đã tham gia gia đình 🎉");
    } catch {
      showToast("⚠️ Không xử lý được — thử lại");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="border-accent/40 p-5 space-y-4 relative overflow-hidden">
      <div className="absolute -top-10 -right-10 w-28 h-28 bg-accent/10 rounded-full blur-2xl pointer-events-none" />
      <div className="flex items-center gap-3">
        <span className="w-11 h-11 rounded-2xl bg-accent/15 text-accent flex items-center justify-center shrink-0">
          <Icon name="user-plus" size={22} />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-foreground">
            Lời mời gia đình
          </p>
          <p className="text-[13px] leading-snug text-foreground/60">
            Bạn được mời làm{" "}
            <strong className="text-accent">
              {roleLabel(invite.role_to_assign)}
            </strong>{" "}
            trong gia đình
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void act("decline")}
          className="flex-1 min-h-[44px] bg-surface-2 hover:bg-surface-2/70 text-foreground/80 px-5 rounded-full text-sm font-medium transition-all duration-150 active:scale-95 border border-line disabled:opacity-50"
        >
          {busy === "decline" ? "Đang xử lý…" : "Từ chối"}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void act("accept")}
          className="flex-1 min-h-[44px] bg-accent hover:bg-accent-soft text-accent-ink px-5 rounded-full text-sm font-bold shadow-lg shadow-accent/20 transition-all duration-150 active:scale-95 flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          <Icon name="check" size={16} />
          {busy === "accept" ? "Đang xử lý…" : "Đồng ý"}
        </button>
      </div>
    </Card>
  );
}
