"use client";

import { useState } from "react";
import { EmojiAvatar, parentTitleBadge } from "./_shared";
import { isParentRole, type MemberRole } from "@/lib/stores/family";
import { Icon } from "@/components/ui/Icon";

// MemberRow — member trong group info / family: avatar, tên, admin badge,
// dad/mom → badge nhãn bố/mẹ, family_member → badge "Thành viên",
// child → tag "Trẻ em 🛡️". Admin/owner thấy nút remove → inline confirm
// (spec: ConfirmDialog + note re-key khi kick member khỏi conv).
export function MemberRow({
  name,
  username,
  emoji,
  bg,
  path,
  role,
  parentTitle,
  isChild,
  canRemove,
  removing,
  onRemove,
  sublabel,
}: {
  name: string;
  username?: string;
  emoji?: string | null;
  bg?: string | null;
  path?: string | null;
  /** 'admin' | 'member' | 'dad' | 'mom' | 'child' | 'family_member' */
  role?: "admin" | "member" | MemberRole;
  /** 0030 — nhãn bố/mẹ cho role='parent' (null = "Phụ huynh") */
  parentTitle?: string | null;
  isChild?: boolean;
  canRemove?: boolean;
  removing?: boolean;
  onRemove?: () => Promise<void> | void;
  sublabel?: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const doRemove = async () => {
    setErr(null);
    try {
      await onRemove?.();
      setConfirming(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Không xoá được");
    }
  };

  return (
    <div className="p-3.5 min-h-[44px]">
      <div className="flex items-center gap-3">
        <EmojiAvatar emoji={emoji} bg={bg} path={path} size={44} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-sm font-semibold text-foreground truncate">
              {name}
            </span>
            {(role === "admin" || isParentRole(role)) && (
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-accent/15 text-accent border border-accent/20 whitespace-nowrap">
                {role === "admin" ? "Quản trị" : parentTitleBadge(parentTitle)}
              </span>
            )}
            {role === "family_member" && (
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-surface-2 text-foreground/60 border border-line whitespace-nowrap">
                Thành viên
              </span>
            )}
            {(isChild || role === "child") && (
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/25 whitespace-nowrap inline-flex items-center gap-1">
                <Icon name="shield" size={10} />
                Trẻ em
              </span>
            )}
          </div>
          {(username || sublabel) && (
            <p className="text-xs text-foreground/55 truncate">
              {sublabel ?? `@${username}`}
            </p>
          )}
        </div>
        {canRemove && !confirming && (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            aria-label={`Xoá ${name}`}
            className="w-11 h-11 rounded-full flex items-center justify-center text-foreground/40 hover:text-rose-500 hover:bg-rose-500/10 transition-colors shrink-0"
          >
            <Icon name="user-x" size={20} />
          </button>
        )}
      </div>

      {/* Inline confirm (ConfirmDialog stub của A1 xong → swap) */}
      {confirming && (
        <div className="mt-3 ml-1 rounded-2xl border border-rose-500/25 bg-rose-500/10 p-3 space-y-2">
          <p className="text-xs text-foreground/80 leading-snug">
            Xoá <b>{name}</b> khỏi đây?{" "}
            <span className="text-foreground/55">
              Tin nhắn cũ vẫn đọc được — member còn lại sẽ được cấp key mới.
            </span>
          </p>
          {err && <p className="text-xs text-rose-500">{err}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="min-h-[36px] px-4 rounded-full text-xs font-medium bg-surface-2 text-foreground/70 border border-line"
            >
              Huỷ
            </button>
            <button
              type="button"
              disabled={removing}
              onClick={() => void doRemove()}
              className="min-h-[36px] px-4 rounded-full text-xs font-bold bg-rose-500 text-white disabled:opacity-50"
            >
              {removing ? "Đang xoá…" : "Xoá"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
