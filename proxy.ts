import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Route (app) cần session — group (app) không xuất hiện trong URL.
const PROTECTED_PREFIXES = [
  "/chats",
  "/new",
  "/chat",
  "/call",
  "/calls",
  "/games",
  "/contacts",
  "/settings",
  "/family",
];
const AUTH_PAGES = ["/login", "/register"];

// Refresh Supabase session cookie mỗi request + guard:
//   chưa login vào route (app)   → /login
//   đã login vào /login|/register → /chats
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    if (process.env.NODE_ENV === "production") {
      return new NextResponse(null, {
        status: 500,
        headers: { "Cache-Control": "no-store" },
      });
    }
    return response; // env chưa config (skeleton/dev)
  }

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
      },
    },
  });

  // getUser() verify JWT với server (an toàn hơn getSession local)
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;
  const isProtected = PROTECTED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );
  const isAuthPage = AUTH_PAGES.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );

  if (!user && isProtected) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/login";
    redirectUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(redirectUrl, 302);
  }

  if (user && isAuthPage) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/chats";
    redirectUrl.search = "";
    return NextResponse.redirect(redirectUrl, 302);
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icons/|serwist/|manifest.webmanifest|api/).*)",
  ],
};
