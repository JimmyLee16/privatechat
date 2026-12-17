import type { ChildControls } from "@/types/database";

// Mirror is_quiet_blocked() (migrations 0002 + 0008) — client-side UI state.
// Server vẫn là authoritative (msg_insert RLS chặn insert); helper này chỉ
// khoá composer cho UX khớp server. quiet_days: 0=CN … 6=T7 (isodow%7), NULL
// = mọi ngày. Khung qua đêm: from > to → wrap (vd 21:00 → 06:00).

export interface QuietState {
  blocked: boolean;
  /** quiet_to HH:mm — "quay lại lúc 06:00" */
  until: string | null;
}

const DOW: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function quietStateNow(
  controls: Pick<
    ChildControls,
    | "quiet_hours_enabled"
    | "quiet_from"
    | "quiet_to"
    | "quiet_timezone"
    | "quiet_days"
  > | null,
  at: Date = new Date(),
): QuietState {
  if (
    !controls?.quiet_hours_enabled ||
    !controls.quiet_from ||
    !controls.quiet_to
  ) {
    return { blocked: false, until: null };
  }
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone: controls.quiet_timezone || "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      weekday: "short",
    }).formatToParts(at);
  } catch {
    return { blocked: false, until: null }; // tz lạ → không chặn UI (server quyết)
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const hour = parseInt(get("hour"), 10) % 24; // Intl có thể trả "24"
  const cur = hour * 60 + parseInt(get("minute"), 10);
  const dow = DOW[get("weekday")] ?? 0;

  if (controls.quiet_days?.length && !controls.quiet_days.includes(dow)) {
    return { blocked: false, until: null };
  }

  const parse = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + m;
  };
  const from = parse(controls.quiet_from);
  const to = parse(controls.quiet_to);
  const inWindow =
    from <= to ? cur >= from && cur <= to : cur >= from || cur <= to;
  return {
    blocked: inWindow,
    until: inWindow ? controls.quiet_to.slice(0, 5) : null,
  };
}
