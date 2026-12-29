/**
 * What the sign-in, sign-up, reset-request and new-password forms say when the
 * provider refuses.
 *
 * The pages used to print the provider's own message. "Email not confirmed"
 * named the problem and offered nothing to press, and any other wording the
 * provider chose went straight onto the page. Each failure now maps to a fixed
 * kind with its own copy, so the page can offer the next step and never shows
 * provider text.
 *
 * None of this reveals who has an account. The provider checks the password
 * before it reports an unconfirmed address, so only the person who set that
 * password sees "confirm your email". The sign-up fallback reads the same
 * whether or not the address is already registered.
 */

type ProviderError = {
  message?: string | null;
  code?: string | null;
  status?: number | null;
  /** Sent with a weak-password refusal: which rules the password broke. */
  reasons?: readonly string[] | null;
};

function parts(error: ProviderError) {
  return { code: error.code?.toLowerCase() ?? "", message: error.message?.toLowerCase() ?? "" };
}

function isRateLimited(error: ProviderError): boolean {
  const { code, message } = parts(error);
  return error.status === 429 || /rate_limit/.test(code) || /rate limit|security purposes/.test(message);
}

function isWeakPassword(error: ProviderError): boolean {
  const { code, message } = parts(error);
  return code === "weak_password" || /password should|weak password|password is (too )?(weak|short)/.test(message);
}

/** Says nothing about who has an account: the address itself was refused. */
export function isInvalidEmail(error: ProviderError): boolean {
  const { code, message } = parts(error);
  return code === "email_address_invalid" || /email address.*invalid|invalid email/.test(message);
}

export const INVALID_EMAIL = "That is not a valid email address. Check it and try again.";
const TOO_MANY_TRIES = "Too many tries. Wait a few minutes, then try again.";
const WEAK_PASSWORD = "That password is not strong enough. Use a longer or less common one.";
const WEAK_PASSWORD_CHARACTERS =
  "That password is not strong enough. Use a longer one with upper and lower case letters, numbers and symbols.";

/**
 * An installation may require certain kinds of character. A long lowercase
 * password is then refused, and "longer or less common" cannot fix it.
 */
function weakPasswordMessage(error: ProviderError): string {
  const needsCharacters =
    error.reasons?.includes("characters") || /character of each/.test(parts(error).message);
  return needsCharacters ? WEAK_PASSWORD_CHARACTERS : WEAK_PASSWORD;
}

export type SignInFailure = "unconfirmed" | "wrong-credentials" | "too-many-tries" | "failed";

export function classifySignInError(error: ProviderError): SignInFailure {
  const { code, message } = parts(error);
  // The code decides when there is one. The message is read only for a
  // provider too old to send codes.
  if (code ? code === "email_not_confirmed" : /email not confirmed/.test(message)) return "unconfirmed";
  if (code ? code === "invalid_credentials" : /invalid login credentials/.test(message)) return "wrong-credentials";
  if (isRateLimited(error)) return "too-many-tries";
  return "failed";
}

export const SIGN_IN_FAILURE_COPY: Record<SignInFailure, string> = {
  unconfirmed: "Confirm your email first.",
  "wrong-credentials": "That email and password do not match.",
  "too-many-tries": TOO_MANY_TRIES,
  failed: "Could not sign in. Try again.",
};

/**
 * The reply for an address that already has an account and for any failure
 * with no better reason. The sign-up page follows it with links to sign in and
 * to reset the password, as the sign-in page does for a wrong password.
 */
export const SIGN_UP_FAILED = "Could not create the account.";

export function signUpFailureMessage(error: ProviderError): string {
  const { code, message } = parts(error);
  if (isWeakPassword(error)) return weakPasswordMessage(error);
  if (isRateLimited(error)) return TOO_MANY_TRIES;
  if (code === "signup_disabled" || /signups? (are )?(not allowed|disabled)/.test(message)) {
    return "New accounts are turned off on this site.";
  }
  if (isInvalidEmail(error)) return INVALID_EMAIL;
  return SIGN_UP_FAILED;
}

/**
 * A reset request that really failed, so no email went out. Unknown addresses
 * and rate limits never reach this: `recoveryErrorLooksLikeSuccess` shows them
 * the same notice as a sent email.
 */
export const RESET_REQUEST_FAILED = "Could not send the email. Try again in a few minutes.";

/** The reset link's session is gone, so no retry of this form can work. */
export function isResetSessionGone(error: ProviderError): boolean {
  const { code, message } = parts(error);
  return code === "session_not_found" || /session missing|session not found/.test(message);
}

export function passwordUpdateFailureMessage(error: ProviderError): string {
  const { code, message } = parts(error);
  if (code === "same_password" || /different from the old password/.test(message)) {
    return "Use a password that is different from your current one.";
  }
  if (isWeakPassword(error)) return weakPasswordMessage(error);
  if (isRateLimited(error)) return TOO_MANY_TRIES;
  // Some installations refuse a change from an older sign-in or without the
  // current password. An emailed link meets both rules.
  if (/^(reauth|current_password)/.test(code) || /reauthentication|current password required/.test(message)) {
    return "Sign out, then choose Forgot password? to change it from an emailed link.";
  }
  return "Could not save the password. Try again.";
}
