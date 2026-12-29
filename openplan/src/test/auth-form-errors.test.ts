import { describe, expect, it } from "vitest";
import {
  classifySignInError,
  isInvalidEmail,
  isResetSessionGone,
  passwordUpdateFailureMessage,
  SIGN_IN_FAILURE_COPY,
  SIGN_UP_FAILED,
  signUpFailureMessage,
} from "@/lib/auth/auth-form-errors";

const PROVIDER_ERRORS = [
  { message: "Email not confirmed", code: "email_not_confirmed", status: 400 },
  { message: "Invalid login credentials", code: "invalid_credentials", status: 400 },
  { message: "Request rate limit reached", code: "over_request_rate_limit", status: 429 },
  { message: "For security purposes, you can only request this after 42 seconds.", status: 429 },
  { message: "User already registered", code: "user_already_exists", status: 422 },
  { message: "Password should be at least 6 characters.", code: "weak_password", status: 422 },
  {
    message: "Password should contain at least one character of each: abcdefghijklmnopqrstuvwxyz, ABCDEFGHIJKLMNOPQRSTUVWXYZ, 0123456789.",
    code: "weak_password",
    status: 422,
    reasons: ["characters"],
  },
  { message: "New password should be different from the old password.", code: "same_password", status: 422 },
  { message: "Signups not allowed for this instance", code: "signup_disabled", status: 422 },
  { message: "Email address \"x@y\" is invalid", code: "email_address_invalid", status: 400 },
  { message: "Auth session missing!", status: 400 },
  { message: "Database error saving new user", code: "unexpected_failure", status: 500 },
  { message: "Failed to fetch", status: 0 },
  {},
];

describe("auth form error copy", () => {
  it("sorts a refused sign-in into the kind whose next step the page offers", () => {
    expect(classifySignInError({ code: "email_not_confirmed", message: "anything" })).toBe("unconfirmed");
    expect(classifySignInError({ code: "invalid_credentials", message: "anything" })).toBe("wrong-credentials");
    expect(classifySignInError({ code: "over_request_rate_limit", status: 429 })).toBe("too-many-tries");
    expect(classifySignInError({ code: "unexpected_failure", message: "Database error", status: 500 })).toBe("failed");
    expect(classifySignInError({})).toBe("failed");
  });

  it("falls back to the message when an older provider sends no code", () => {
    expect(classifySignInError({ message: "Email not confirmed" })).toBe("unconfirmed");
    expect(classifySignInError({ message: "Invalid login credentials" })).toBe("wrong-credentials");
  });

  it("lets the code decide, so a wrong password is never offered a confirmation email", () => {
    expect(classifySignInError({ code: "invalid_credentials", message: "Email not confirmed" })).toBe(
      "wrong-credentials"
    );
    expect(classifySignInError({ code: "email_not_confirmed", message: "Invalid login credentials" })).toBe(
      "unconfirmed"
    );
    expect(SIGN_IN_FAILURE_COPY.unconfirmed).toBe("Confirm your email first.");
    expect(SIGN_IN_FAILURE_COPY.failed).toBe("Could not sign in. Try again.");
  });

  it("gives sign-up one reply for a registered address and for an unknown failure", () => {
    const registered = signUpFailureMessage({ message: "User already registered", code: "user_already_exists" });
    expect(registered).toBe(signUpFailureMessage({ message: "Database error saving new user", status: 500 }));
    // The page adds the links to sign in and to reset the password after this.
    expect(registered).toBe(SIGN_UP_FAILED);
    expect(signUpFailureMessage({ code: "signup_disabled" })).toBe("New accounts are turned off on this site.");
    expect(signUpFailureMessage({ code: "email_address_invalid" })).toBe("That is not a valid email address. Check it and try again.");
    // What the provider really answers for "notanemail".
    expect(
      isInvalidEmail({ code: "validation_failed", message: "Unable to validate email address: invalid format" })
    ).toBe(true);
    expect(isInvalidEmail({ status: 500, message: "Error sending confirmation email" })).toBe(false);
    expect(signUpFailureMessage({ status: 429, code: "over_email_send_rate_limit" })).toMatch(/Too many tries/);
  });

  it("tells a person changing their password which rule the new one broke", () => {
    expect(passwordUpdateFailureMessage({ code: "same_password" })).toBe(
      "Use a password that is different from your current one."
    );
    expect(passwordUpdateFailureMessage({ code: "weak_password" })).toMatch(/not strong enough/);
    expect(passwordUpdateFailureMessage({ message: "Failed to fetch" })).toBe("Could not save the password. Try again.");
    expect(isResetSessionGone({ message: "Auth session missing!" })).toBe(true);
    expect(isResetSessionGone({ code: "weak_password", message: "Password should be longer" })).toBe(false);
  });

  it("names the kinds of character when that is the rule a password broke", () => {
    const LENGTH = "That password is not strong enough. Use a longer or less common one.";
    const CHARACTERS =
      "That password is not strong enough. Use a longer one with upper and lower case letters, numbers and symbols.";
    const characters = "Password should contain at least one character of each: abc, ABC, 012";

    for (const message of [signUpFailureMessage, passwordUpdateFailureMessage]) {
      // The provider's reasons decide when it sends them.
      expect(message({ code: "weak_password", reasons: ["characters"] })).toBe(CHARACTERS);
      expect(message({ code: "weak_password", reasons: ["length", "characters"] })).toBe(CHARACTERS);
      // An older provider only words it.
      expect(message({ code: "weak_password", message: characters })).toBe(CHARACTERS);
      expect(message({ message: characters })).toBe(CHARACTERS);
      // Too short or too common is not told to add symbols.
      expect(message({ code: "weak_password", reasons: ["length"] })).toBe(LENGTH);
      expect(message({ code: "weak_password", reasons: ["pwned"] })).toBe(LENGTH);
      expect(message({ code: "weak_password", message: "Password should be at least 6 characters." })).toBe(LENGTH);
    }
    // The reasons belong to a weak-password refusal only.
    expect(signUpFailureMessage({ code: "signup_disabled", reasons: ["characters"] })).toBe(
      "New accounts are turned off on this site."
    );
  });

  it("never hands back the provider's own words", () => {
    for (const error of PROVIDER_ERRORS) {
      const shown = [
        SIGN_IN_FAILURE_COPY[classifySignInError(error)],
        signUpFailureMessage(error),
        passwordUpdateFailureMessage(error),
      ];
      for (const text of shown) {
        expect(text.length).toBeGreaterThan(0);
        if (error.message) expect(text).not.toContain(error.message);
        expect(text).not.toMatch(/database|instance|fetch|credentials|registered|\d+ seconds/i);
      }
    }
  });
});
