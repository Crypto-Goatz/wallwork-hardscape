import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ADMIN_COOKIE, ADMIN_MAX_AGE, createAdminToken, isAdminRequest, passwordMatches } from "@/lib/admin-session";

export async function POST(req: NextRequest) {
  const { password } = await req.json().catch(() => ({ password: undefined }));

  if (!(await passwordMatches(password))) {
    // A short fixed pause makes guessing the password slow.
    await new Promise((r) => setTimeout(r, 750));
    return NextResponse.json({ error: "Invalid password" }, { status: 401 });
  }

  const token = await createAdminToken();
  if (!token) return NextResponse.json({ error: "Admin sign-in is not configured" }, { status: 500 });
  const cookieStore = await cookies();
  cookieStore.set(ADMIN_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: ADMIN_MAX_AGE,
    path: "/",
  });

  return NextResponse.json({ success: true });
}

export async function DELETE() {
  const cookieStore = await cookies();
  cookieStore.delete(ADMIN_COOKIE);
  return NextResponse.json({ success: true });
}

export async function GET(req: NextRequest) {
  if (!(await isAdminRequest(req))) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }
  return NextResponse.json({ authenticated: true });
}
