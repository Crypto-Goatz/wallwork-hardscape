/**
 * Admin sign-in for this site (2026-12-13).
 *
 * The admin_session cookie is "<expiry>.<HMAC-SHA256(SESSION_SECRET, 'admin:' + expiry)>".
 * It cannot be made without SESSION_SECRET, it expires, and nothing works when
 * ADMIN_PASSWORD or SESSION_SECRET is unset (no built-in default password).
 * Web Crypto only, so the same code runs in middleware and in route handlers.
 */
export const ADMIN_COOKIE = "admin_session";
export const ADMIN_MAX_AGE = 60 * 60 * 24 * 7; // 7 days

const enc = new TextEncoder();

function secret(): string | null {
  const s = process.env.SESSION_SECRET || "";
  return s ? s : null;
}

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmac(key: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** True when the typed password is the configured ADMIN_PASSWORD. False when none is configured. */
export async function passwordMatches(password: unknown): Promise<boolean> {
  const want = process.env.ADMIN_PASSWORD || "";
  const s = secret();
  if (!want || !s || typeof password !== "string") return false;
  // Compare fixed-length digests so the comparison time says nothing about the password.
  return sameString(await hmac(s, "pw:" + password), await hmac(s, "pw:" + want));
}

export async function createAdminToken(): Promise<string | null> {
  const s = secret();
  if (!s || !process.env.ADMIN_PASSWORD) return null;
  const exp = Math.floor(Date.now() / 1000) + ADMIN_MAX_AGE;
  return `${exp}.${await hmac(s, "admin:" + exp)}`;
}

export async function isValidAdminToken(token: string | undefined | null): Promise<boolean> {
  const s = secret();
  if (!s || !process.env.ADMIN_PASSWORD || !token) return false;
  const [expStr, sig] = token.split(".");
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000) || !sig) return false;
  return sameString(sig, await hmac(s, "admin:" + exp));
}

/** For route handlers: is the caller signed in as the site admin? */
export async function isAdminRequest(req: { cookies: { get(name: string): { value: string } | undefined } }): Promise<boolean> {
  return isValidAdminToken(req.cookies.get(ADMIN_COOKIE)?.value);
}

/** Route handlers call this first: `const denied = await requireAdmin(req); if (denied) return denied;` */
export async function requireAdmin(req: { cookies: { get(name: string): { value: string } | undefined } }): Promise<Response | null> {
  if (await isAdminRequest(req)) return null;
  return new Response(JSON.stringify({ error: "Admin sign-in required" }), {
    status: 401,
    headers: { "content-type": "application/json" },
  });
}
