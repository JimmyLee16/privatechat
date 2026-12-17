// Email templates — ping-only (E2E): không đưa nội dung tin nhắn vào email.
// TODO(Phase 12): style theo design tokens (Nunito, pastel accent) khi hoàn thiện.

// M9 (audit 2026-10-01): display_name/username là user-controlled — escape
// trước khi interpolate (chống chèn HTML/link giả mạo trong email) + strip
// CR/LF (chống email header injection, giữ subject một dòng).
function escapeHtml(s: string): string {
  return s
    .replace(/[\r\n]+/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "\u0026quot;")
    .replace(/'/g, "&#39;");
}

const wrap = (title: string, body: string) => `
  <div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px">
    <h2 style="color:#0ea5e9;margin:0 0 12px">${title}</h2>
    <p style="color:#334155;line-height:1.5">${body}</p>
    <p style="color:#94a3b8;font-size:12px;margin-top:24px">
      PrivateChat — mở app để xem chi tiết 🔒
    </p>
  </div>`;

export function contactRequestEmail(childName: string, requesterName: string) {
  const child = escapeHtml(childName);
  const requester = escapeHtml(requesterName);
  return {
    subject: `${child} muốn kết bạn với ${requester}`,
    html: wrap(
      "Yêu cầu kết bạn mới",
      `${child} vừa gửi yêu cầu trò chuyện với ${requester}. Mở app → Gia đình để duyệt.`,
    ),
  };
}

export function missedCallEmail(callerName: string) {
  const caller = escapeHtml(callerName);
  return {
    subject: `Cuộc gọi nhỡ từ ${caller}`,
    html: wrap("Cuộc gọi nhỡ 📞", `${caller} vừa gọi cho bạn. Mở app để gọi lại.`),
  };
}

export function unreadDigestEmail(count: number) {
  return {
    subject: `Bạn có ${count} tin nhắn chưa đọc`,
    html: wrap("Tin nhắn chưa đọc", `Bạn có ${count} tin nhắn mới chưa đọc. Mở app để xem.`),
  };
}
