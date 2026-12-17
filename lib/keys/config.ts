// WebAuthn RP config — env với localhost defaults (docs §env.example).
// Server-only.

export const WEBAUTHN_RP_ID = process.env.WEBAUTHN_RP_ID ?? "localhost";
export const WEBAUTHN_RP_NAME = process.env.WEBAUTHN_RP_NAME ?? "PrivateChat";
export const WEBAUTHN_ORIGIN =
  process.env.WEBAUTHN_ORIGIN ?? "http://localhost:3000";

/** Session user bắt buộc cho mọi webauthn/keys route. */
export async function requireSessionUser(): Promise<{
  id: string;
} | null> {
  // Lazy import tránh kéo next/headers vào non-route bundles.
  const { createClient } = await import("@/lib/supabase/server");
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) return null;
  return { id: user.id };
}

export function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

/** Response chứa challenge/ticket/wrapped key/reset secret không được cache. */
export function jsonNoStore(body: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "no-store");
  return Response.json(body, { ...init, headers });
}

/** Giữ jsonError legacy cho caller khác; security routes dùng bản no-store. */
export function jsonErrorNoStore(message: string, status: number) {
  return jsonNoStore({ error: message }, { status });
}
