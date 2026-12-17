import { sendViaGmail } from "./providers/gmail";
import { sendViaResend } from "./providers/resend";

export interface EmailPayload {
  to: string;
  subject: string;
  html: string;
}

// Pluggable provider — EMAIL_PROVIDER=gmail (default, free ~500/ngày) | resend (upgrade path).
// Server-only: gọi từ /api/notify/email. Ping-only — không đưa nội dung tin nhắn (E2E).
export async function sendEmail(payload: EmailPayload) {
  const provider = process.env.EMAIL_PROVIDER ?? "gmail";
  if (provider === "resend") return sendViaResend(payload);
  return sendViaGmail(payload);
}
