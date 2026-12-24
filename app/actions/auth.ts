"use server";

import { SESSION_EXPIRED_MESSAGE } from "@/lib/server/errors";
import { clearAttempts, getClientKey, isRateLimited, recordAttempt } from "@/lib/server/rate-limit";
import {
  closeSession,
  getAdminPassword,
  hasSession,
  openSession,
  timingSafeEqualString,
} from "@/lib/server/session";

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 8;

/**
 * Validates the admin password on the server side against the environment variable.
 * If valid, sets a secure HTTP-Only session cookie.
 */
export async function verifyAdminPassword(password: string) {
  const attemptKey = `admin-login:${await getClientKey()}`;

  if (isRateLimited(attemptKey, MAX_LOGIN_ATTEMPTS, LOGIN_WINDOW_MS)) {
    return {
      success: false,
      error: "Trop de tentatives. Réessayez dans quelques minutes.",
    };
  }

  try {
    if (typeof password === "string" && timingSafeEqualString(password, getAdminPassword())) {
      await openSession("admin");
      clearAttempts(attemptKey);
      return { success: true };
    }
  } catch (error) {
    console.error("[Admin login configuration Error]:", error);
    return {
      success: false,
      error: "Connexion impossible : la configuration du serveur est incomplète.",
    };
  }

  recordAttempt(attemptKey, LOGIN_WINDOW_MS);
  return { success: false, error: "Mot de passe incorrect." };
}

/**
 * Logs out the administrator by deleting the secure session cookie.
 */
export async function logoutAdmin() {
  await closeSession("admin");
  return { success: true };
}

/**
 * Server-side check to determine if the active session is authorized.
 */
export async function checkAdminSession() {
  return hasSession("admin");
}

export async function requireAdminSession() {
  if (!(await checkAdminSession())) {
    throw new Error(SESSION_EXPIRED_MESSAGE);
  }
}
