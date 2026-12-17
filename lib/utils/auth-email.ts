// Supabase Auth yêu cầu email; con em không có email → username map sang
// email synthetic trong cùng domain app. Login/register đều đi qua đây.
// LƯU Ý: Supabase reject TLD giả (.local → 400 email_address_invalid).
// .app là TLD thật → pass validator. Email này không tồn tại thật — không sao
// vì ta không gửi mail tới nó (phải TẮT email confirmation trong dashboard).
export const AUTH_EMAIL_DOMAIN = "privatechat.app";

export function toAuthEmail(identifier: string): string {
  const id = identifier.trim().toLowerCase();
  return id.includes("@") ? id : `${id}@${AUTH_EMAIL_DOMAIN}`;
}
