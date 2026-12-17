"use client";

import { Avatar } from "@/components/ui/Avatar";
import { Icon } from "@/components/ui/Icon";
import { Sheet } from "@/components/ui/Sheet";
import { createClient } from "@/lib/supabase/client";
import { showToast } from "@/lib/push/toast";
import { useChatStore } from "@/lib/stores/chat";
import { useEffect, useState } from "react";

// BlockedSheet — danh sách user mình đã chặn + bỏ chặn.
// user_blocks RLS: chỉ blocker (và parent của blocker) đọc được.
export function BlockedSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const blockedIds = useChatStore((s) => s.blockedIds);
  const profiles = useChatStore((s) => s.profiles);
  const [busyId, setBusyId] = useState<string | null>(null);

  const ids = Object.keys(blockedIds);

  // Backfill profiles cho id chưa có trong cache store.
  useEffect(() => {
    if (!open) return;
    const missing = ids.filter((id) => !profiles[id]);
    if (!missing.length) return;
    let alive = true;
    void createClient()
      .from("profiles")
       .select("id,username,display_name,avatar_emoji,avatar_bg,avatar_url")
      .in("id", missing)
      .then(({ data }) => {
        if (!alive || !data?.length) return;
        useChatStore.setState((s) => {
          const next = { ...s.profiles };
          for (const p of data) {
            next[p.id] = {
              username: p.username,
              name: p.display_name || p.username,
              emoji: p.avatar_emoji ?? "🙂",
              bg: p.avatar_bg ?? "bg-surface-2",
              avatarUrl: p.avatar_url ?? null,
            };
          }
          return { profiles: next };
        });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ cần khi mở/đổi list
  }, [open, ids.join(",")]);

  const unblock = async (id: string) => {
    if (busyId) return;
    setBusyId(id);
    const ok = await useChatStore.getState().unblockUser(id);
    setBusyId(null);
    showToast(
      ok ? "Đã bỏ chặn" : "⚠️ Không bỏ chặn được — thử lại",
    );
  };

  return (
    <Sheet open={open} onClose={onClose} title="Đã chặn">
      <div className="flex flex-col gap-2">
        {ids.length === 0 ? (
          <p className="px-1 py-6 text-center text-[13px] font-medium text-foreground/45">
            Bạn chưa chặn ai. Chặn ai đó → họ không nhắn riêng cho bạn được
            và tin của họ bị ẩn trong nhóm chung.
          </p>
        ) : (
          ids.map((id) => {
            const p = profiles[id];
            return (
              <div
                key={id}
                className="flex min-h-[56px] items-center gap-3 rounded-2xl border border-line bg-surface-2/50 px-3 py-2"
              >
                <Avatar
                  emoji={p?.emoji ?? "🙂"}
                  bg={p?.bg ?? "bg-surface-2"}
                  path={p?.avatarUrl}
                  size="sm"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-bold">
                    {p?.name ?? "…"}
                  </p>
                  <p className="truncate text-[11px] font-medium text-foreground/45">
                    @{p?.username ?? "…"}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyId === id}
                  onClick={() => void unblock(id)}
                  className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3.5 text-[12px] font-bold text-emerald-500 active:scale-[0.97] disabled:opacity-50"
                >
                  <Icon name="check" size={14} />
                  Bỏ chặn
                </button>
              </div>
            );
          })
        )}
        {ids.length > 0 && (
          <p className="px-1 pt-1 text-[11px] leading-relaxed font-medium text-foreground/40">
            Người bị chặn không được báo — họ chỉ thấy tin không gửi được.
          </p>
        )}
      </div>
    </Sheet>
  );
}
