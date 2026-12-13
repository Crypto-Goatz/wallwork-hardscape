import { NextRequest, NextResponse } from "next/server";
import { ADMIN_COOKIE, isValidAdminToken } from "@/lib/admin-session";

// The /admin pages need the admin sign-in (2026-12-13). API routes check it
// themselves (security/routes.json lists who may call each one).
export async function middleware(req: NextRequest) {
  if (await isValidAdminToken(req.cookies.get(ADMIN_COOKIE)?.value)) return NextResponse.next();
  const url = new URL("/admin-login", req.url);
  url.searchParams.set("next", req.nextUrl.pathname);
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/admin", "/admin/:path*"] };
