"use client";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/utils/cn";

/** Ô tìm kiếm pill trong header chats */
export function SearchBar({
  value,
  onChange,
  placeholder = "Tìm kiếm bạn bè, gia đình, tin nhắn…",
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={cn("relative flex items-center", className)}>
      <Icon
        name="search"
        size={18}
        className="pointer-events-none absolute left-3.5 text-foreground/40"
      />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label="Tìm kiếm"
        className="h-11 w-full rounded-full border border-line bg-surface-2 pl-10 pr-9 text-sm font-semibold text-foreground placeholder:text-foreground/45 outline-none transition-all focus:border-accent/50 focus:ring-2 focus:ring-accent/20"
      />
      {value ? (
        <button
          type="button"
          aria-label="Xoá tìm kiếm"
          onClick={() => onChange("")}
          className="absolute right-2.5 flex h-7 w-7 items-center justify-center rounded-full text-foreground/40 hover:text-foreground active:scale-90"
        >
          <Icon name="x" size={14} />
        </button>
      ) : null}
    </div>
  );
}
