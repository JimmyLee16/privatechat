"use client";
import { fetchAvatarObjectUrl, isSafeAvatarPath } from "@/lib/account/avatar";
import type { PresenceState } from "@/lib/hooks/use-presence";
import { cn } from "@/lib/utils/cn";
import { useEffect, useState } from "react";
import { PresenceDot } from "./PresenceDot";
import { Spinner } from "./Spinner";

export type AvatarSize = "xs" | "sm" | "md" | "lg" | "xl";

const SIZE_PX: Record<AvatarSize, { box: number; emoji: number; dot: number }> = {
  xs: { box: 24, emoji: 13, dot: 8 },
  sm: { box: 40, emoji: 20, dot: 11 },
  md: { box: 48, emoji: 24, dot: 13 },
  lg: { box: 56, emoji: 30, dot: 14 },
  xl: { box: 96, emoji: 48, dot: 18 },
};

function resolveSize(size: AvatarSize | number) {
  if (typeof size === "number") {
    return {
      box: size,
      emoji: Math.max(12, Math.round(size * 0.5)),
      dot: Math.max(8, Math.round(size * 0.18)),
    };
  }
  return SIZE_PX[size];
}

function avatarBackground(bg?: string | null): { className?: string; style?: string } {
  if (!bg) return { style: "var(--surface-2)" };
  const value = bg.trim();
  if (/^(#|rgb|hsl|var\(|linear-gradient|radial-gradient|conic-gradient)/i.test(value)) {
    return { style: value };
  }
  if (value.startsWith("bg-") || value.startsWith("from-")) return { className: value };
  const color = `var(--color-conv-${value}, #7dd3fc)`;
  return {
    style: `linear-gradient(135deg, ${color}, color-mix(in srgb, ${color} 55%, #312e81))`,
  };
}

/** Avatar thống nhất: ảnh thật (profiles.avatar_url) nếu có, fallback emoji + nền. */
export function Avatar({
  emoji,
  bg,
  path,
  size = "md",
  presence,
  ring,
  className,
  onClick,
}: {
  emoji: string;
  path?: string | null;
  bg?: string | null;
  size?: AvatarSize | number;
  presence?: PresenceState;
  ring?: boolean;
  className?: string;
  onClick?: () => void;
}) {
  const s = resolveSize(size);
  const safePath =
    typeof path === "string" && isSafeAvatarPath(path) ? path : null;
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [prevPath, setPrevPath] = useState(safePath);
  if (prevPath !== safePath) {
    setPrevPath(safePath);
    setUrl(null);
    setFailed(false);
  }

  useEffect(() => {
    if (!safePath) return;
    let alive = true;
    void fetchAvatarObjectUrl(safePath).then((u) => {
      if (!alive) return;
      if (u) setUrl(u);
      else setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [safePath]);

  const bgBits = avatarBackground(bg);
  const showPhoto = Boolean(safePath && url && !failed);
  const body = (
    <div
      className={cn(
        "relative shrink-0 select-none",
        onClick && "cursor-pointer active:scale-95 transition-transform",
        className,
      )}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
    >
      <div
        className={cn(
          "flex items-center justify-center overflow-hidden rounded-full border border-white/10 shadow-inner",
          bgBits.className,
          ring && "ring-2 ring-[var(--conv-accent,var(--accent))]/40",
        )}
        style={{
          width: s.box,
          height: s.box,
          fontSize: s.emoji,
          ...(bgBits.style ? { background: bgBits.style } : null),
        }}
      >
        {showPhoto ? (
          // eslint-disable-next-line @next/next/no-img-element -- objectURL động từ Storage SDK
          <img
            src={url ?? undefined}
            alt="Ảnh đại diện"
            className="h-full w-full object-cover"
            onError={() => setFailed(true)}
          />
        ) : safePath && !failed ? (
          <Spinner size={Math.max(14, Math.round(s.box / 4))} className="text-foreground/30" />
        ) : (
          <span className="leading-none filter drop-shadow-sm">{emoji}</span>
        )}
      </div>
      {presence ? (
        <PresenceDot state={presence} size={s.dot} className="border-background" />
      ) : null}
    </div>
  );
  return body;
}
