// Re-auth bằng mật khẩu tài khoản (H2 step-up — pattern reset-request).
// Dùng chung cho mọi keys/recovery mutation routes. Server-only.
//
// Verify bằng signInWithPassword trên anon client server-side, KHÔNG persist
// session, KHÔNG log password. Supabase Auth tự rate-limit brute-force.

import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";

export async function verifyAccountPassword(
  admin: SupabaseClient,
  userId: string,
  password: string,
): Promise<boolean> {
  if (!password) return false;
  const { data: authUser } = await admin.auth.admin.getUserById(userId);
  const email = authUser?.user?.email;
  if (!email) return false;
  const anon = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { error } = await anon.auth.signInWithPassword({ email, password });
  return !error;
}
