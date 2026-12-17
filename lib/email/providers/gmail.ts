import nodemailer from "nodemailer";
import type { EmailPayload } from "../index";

// Gmail SMTP + App Password. Ba timeout đều bounded 5s; transporter luôn đóng.
export async function sendViaGmail({ to, subject, html }: EmailPayload) {
  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: {
      user: process.env.GMAIL_USER,
      pass: process.env.GMAIL_APP_PASSWORD,
    },
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 5_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  try {
    await transporter.sendMail({
      from: `PrivateChat <${process.env.GMAIL_USER}>`,
      to,
      subject,
      html,
    });
  } finally {
    transporter.close();
  }
}
