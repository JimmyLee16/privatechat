"use client";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/utils/cn";
import { CONV_THEMES, type ConvTheme } from "@/lib/utils/theme";

const THEME_LABEL: Record<ConvTheme, string> = {
  sky: "Trời",
  blue: "Xanh",
  pink: "Hồng",
  mint: "Bạc hà",
  lavender: "Oải hương",
  peach: "Đào",
  coral: "San hô",
  lilac: "Tử đinh",
  sunshine: "Nắng",
  rose: "Hoa hồng",
};

/** Lưới swatch 10 theme pastel — member bất kỳ đổi → lưu conversations.theme_color */
export function ThemePicker({
  value,
  onChange,
}: {
  value: ConvTheme;
  onChange: (t: ConvTheme) => void;
}) {
  return (
    <div className="grid grid-cols-5 gap-3">
      {CONV_THEMES.map((t) => (
        <button
          key={t}
          type="button"
          data-conv-theme={t}
          onClick={() => onChange(t)}
          aria-label={`Theme ${THEME_LABEL[t]}`}
          aria-pressed={t === value}
          className="group flex flex-col items-center gap-1.5"
        >
          <span
            className={cn(
              "flex h-12 w-12 items-center justify-center rounded-full shadow-inner transition-transform duration-200",
              "bg-[linear-gradient(135deg,var(--conv-a),var(--conv-b))]",
              "active:scale-90 group-hover:scale-105",
              t === value &&
                "ring-2 ring-foreground/70 ring-offset-2 ring-offset-surface scale-105",
            )}
          >
            {t === value ? (
              <Icon name="check" size={18} className="text-[var(--conv-ink)]" />
            ) : null}
          </span>
          <span
            className={cn(
              "text-[10px] font-bold",
              t === value ? "text-foreground" : "text-foreground/50",
            )}
          >
            {THEME_LABEL[t]}
          </span>
        </button>
      ))}
    </div>
  );
}
