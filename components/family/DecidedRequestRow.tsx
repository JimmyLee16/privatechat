"use client";

import type { FamilyMemberRow, PendingRequest } from "@/lib/stores/family";
import { EmojiAvatar, parentTitleTag } from "./_shared";
import { Icon } from "@/components/ui/Icon";

// DecidedRequestRow — dòng audit nhỏ cho contact_request ĐÃ QUYẾT
// (approved/denied, hook nạp 30 ngày gần nhất):
//   "{Con} ↔ {liên hệ}"  +  "{Bố|Mẹ|<tên>} đã duyệt|từ chối lúc HH:mm"
// Nhãn người duyệt: parent_title của member (dad→Bố, mom→Mẹ) → fallback
// display_name/username của decider (profile join) → "Ba mẹ" (decided_by
// null — vd tài khoản đã xoá, hoặc RLS/profile không đọc được).
export function DecidedRequestRow({
  request,
  members,
}: {
  request: PendingRequest;
  members: FamilyMemberRow[];
}) {
  const approved = request.status === "approved";
  const childName =
    request.child?.display_name ?? request.child?.username ?? "Con";
  const contactName =
    request.contact?.display_name ?? request.contact?.username ?? "liên hệ";

  const member = members.find((m) => m.user_id === request.decided_by);
  const title = member?.parent_title;
  const deciderLabel =
    title === "dad" || title === "mom"
      ? parentTitleTag(title)
      : (request.decider?.display_name ??
        request.decider?.username ??
        member?.profile?.display_name ??
        member?.profile?.username ??
        "Ba mẹ");

  const at = request.decided_at ? new Date(request.decided_at) : null;
  const hhmm = at
    ? at.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })
    : null;
  // Khác ngày → kèm dd/MM cho khỏi nhầm "hôm nay".
  const dateSuffix =
    at && at.toDateString() !== new Date().toDateString()
      ? ` · ${at.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" })}`
      : "";

  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <span
        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
          approved
            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
            : "bg-rose-500/15 text-rose-600 dark:text-rose-300"
        }`}
      >
        <Icon name={approved ? "check" : "x"} size={16} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-foreground truncate">
          <span className="font-medium">{childName}</span>
          <span className="text-foreground/45"> ↔ </span>
          <span className="font-medium">{contactName}</span>
        </p>
        <p
          className={`text-xs ${
            approved
              ? "text-emerald-600 dark:text-emerald-300"
              : "text-rose-500 dark:text-rose-300"
          }`}
        >
          {deciderLabel} {approved ? "đã duyệt" : "đã từ chối"}
          {hhmm ? ` lúc ${hhmm}${dateSuffix}` : ""}
        </p>
      </div>
      <EmojiAvatar
        emoji={request.contact?.avatar_emoji}
        bg={request.contact?.avatar_bg}
        path={request.contact?.avatar_url}
        size={36}
      />
    </div>
  );
}
