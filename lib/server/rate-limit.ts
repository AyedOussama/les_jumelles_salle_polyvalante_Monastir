import { headers } from "next/headers";

type Attempts = { count: number; firstAttemptAt: number };

const globalForRateLimit = globalThis as typeof globalThis & {
  rateLimitAttempts?: Map<string, Attempts>;
};

// In memory: each server instance counts on its own, which is enough to slow abuse down.
const attempts = (globalForRateLimit.rateLimitAttempts ??= new Map<string, Attempts>());

export async function getClientKey() {
  const requestHeaders = await headers();
  const forwardedFor = requestHeaders.get("x-forwarded-for");
  const ip = forwardedFor?.split(",")[0]?.trim();

  return ip || requestHeaders.get("x-real-ip") || "unknown";
}

export function isRateLimited(key: string, max: number, windowMs: number) {
  const attempt = attempts.get(key);
  return Boolean(attempt && Date.now() - attempt.firstAttemptAt <= windowMs && attempt.count >= max);
}

export function recordAttempt(key: string, windowMs: number) {
  const now = Date.now();

  if (attempts.size > 5000) {
    for (const [storedKey, stored] of attempts) {
      if (now - stored.firstAttemptAt > 24 * 60 * 60 * 1000) attempts.delete(storedKey);
    }
  }

  const attempt = attempts.get(key);
  if (!attempt || now - attempt.firstAttemptAt > windowMs) {
    attempts.set(key, { count: 1, firstAttemptAt: now });
  } else {
    attempt.count += 1;
  }
}

export function clearAttempts(key: string) {
  attempts.delete(key);
}
