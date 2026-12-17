import type { EmailPayload } from "../index";

// Resend REST — timeout toàn request 5s, không follow redirect và không log body.
export async function sendViaResend({ to, subject, html }: EmailPayload) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("resend_not_configured");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: "PrivateChat <notify@yourdomain.com>", // TODO: domain thật sau verify
      to,
      subject,
      html,
    }),
    signal: AbortSignal.timeout(5_000),
    redirect: "error",
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`resend_failed_${res.status}`);
  }
}
