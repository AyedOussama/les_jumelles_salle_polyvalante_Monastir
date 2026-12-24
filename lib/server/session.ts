import crypto from "crypto";
import { cookies } from "next/headers";
import { SESSION_EXPIRED_MESSAGE } from "@/lib/server/errors";

const SESSION_TTL_SECONDS = 60 * 60 * 2;

/** "admin" opens the whole dashboard, "ramadan-admin" only the Ramadan 2027 area. */
type SessionScope = "admin" | "ramadan-admin";

const COOKIE_NAMES: Record<SessionScope, string> = {
  admin: "admin_session",
  "ramadan-admin": "ramadan_admin_session",
};

export function getAdminPassword() {
  const password = process.env.ADMIN_PASSWORD;

  if (!password || password === "admin123" || password.length < 12) {
    throw new Error(
      "ADMIN_PASSWORD doit être configuré avec une valeur forte dans les variables d'environnement."
    );
  }

  return password;
}

function getSessionSecret() {
  const configuredSecret =
    process.env.ADMIN_SESSION_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET;

  if (configuredSecret) {
    if (configuredSecret.length < 32) {
      throw new Error("ADMIN_SESSION_SECRET doit contenir au moins 32 caractères.");
    }

    return configuredSecret;
  }

  return crypto
    .createHash("sha256")
    .update(`admin-session:${getAdminPassword()}`)
    .digest("hex");
}

export function timingSafeEqualString(left: string, right: string) {
  const digest = (value: string) => crypto.createHash("sha256").update(value).digest();
  return crypto.timingSafeEqual(digest(left), digest(right));
}

function signValue(value: string) {
  return crypto.createHmac("sha256", getSessionSecret()).update(value).digest("base64url");
}

function createSessionToken(scope: SessionScope) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({
    sub: scope,
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
    nonce: crypto.randomBytes(16).toString("base64url"),
  })).toString("base64url");

  return `${payload}.${signValue(payload)}`;
}

function verifySessionToken(token: string | undefined, scope: SessionScope) {
  if (!token) return false;

  const [payload, signature] = token.split(".");
  if (!payload || !signature || !timingSafeEqualString(signature, signValue(payload))) return false;

  try {
    const { sub, exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8"));
    return sub === scope && Number.isFinite(exp) && exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

async function writeSessionCookie(scope: SessionScope, value: string, maxAge: number) {
  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAMES[scope], value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge,
    path: "/",
  });
}

export async function openSession(scope: SessionScope) {
  await writeSessionCookie(scope, createSessionToken(scope), SESSION_TTL_SECONDS);
}

export async function closeSession(scope: SessionScope) {
  await writeSessionCookie(scope, "", 0);
}

export async function hasSession(scope: SessionScope) {
  const cookieStore = await cookies();
  return verifySessionToken(cookieStore.get(COOKIE_NAMES[scope])?.value, scope);
}

/** The main administrator can always manage Ramadan; the reverse is not true. */
export async function hasRamadanAccess() {
  return (await hasSession("admin")) || (await hasSession("ramadan-admin"));
}

export async function requireRamadanAccess() {
  if (!(await hasRamadanAccess())) throw new Error(SESSION_EXPIRED_MESSAGE);
}
