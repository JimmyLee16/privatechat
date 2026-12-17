import { redirect } from "next/navigation";

// Splash → route theo session (Phase 4: check Supabase session → /chats | /login,
// rồi unlock gate trong (app)/layout)
export default function SplashPage() {
  redirect("/login");
}
