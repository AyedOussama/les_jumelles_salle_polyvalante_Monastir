export const SESSION_EXPIRED_MESSAGE = "Session administrateur invalide ou expirée.";

/** An error whose message is written for the person using the site. */
export class UserFacingError extends Error {}

export type ActionFailure = { success: false; error: string; sessionExpired: boolean };

/**
 * In production, Next.js hides the message of any error thrown by a server
 * action. Actions therefore return their failures instead of throwing them.
 */
export function toActionFailure(error: unknown, fallback: string): ActionFailure {
  const sessionExpired = error instanceof Error && error.message === SESSION_EXPIRED_MESSAGE;

  return {
    success: false,
    error: sessionExpired
      ? "Votre session a expiré. Reconnectez-vous pour continuer."
      : error instanceof UserFacingError
        ? error.message
        : fallback,
    sessionExpired,
  };
}
