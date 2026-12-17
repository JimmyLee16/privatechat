// Format thời gian cho mock UI — list preview + date separator trong chat.
const DAY = 86_400_000;

export function timeLabel(iso: string): string {
  const d = new Date(iso);
  const nowD = new Date();
  const startToday = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate()).getTime();
  const diff = startToday - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

  if (diff <= 0) {
    return d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  }
  if (diff <= DAY) return "Hôm qua";
  if (diff < 7 * DAY) {
    const wd = d.getDay();
    return wd === 0 ? "Chủ nhật" : `Thứ ${wd + 1}`;
  }
  return d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
}

export function msgTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Nhãn separator ngày trong MessageList */
export function dayLabel(iso: string): string {
  const label = timeLabel(iso);
  if (/^\d{2}:\d{2}$/.test(label)) return "Hôm nay";
  return label;
}

/** Cùng ngày? (để chèn DateSeparator) */
export function sameDay(a: string, b: string): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}
