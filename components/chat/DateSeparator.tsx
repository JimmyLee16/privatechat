/** Pill phân cách ngày — "Hôm nay" / "Hôm qua" / "Thứ Hai" / "24/10" */
export function DateSeparator({ label }: { label: string }) {
  return (
    <div className="my-2 flex items-center justify-center">
      <span className="rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold text-foreground/50 shadow-sm">
        {label}
      </span>
    </div>
  );
}
