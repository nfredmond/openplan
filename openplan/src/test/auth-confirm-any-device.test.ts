import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const verifyOtpMock = vi.fn();
const exchangeCodeForSessionMock = vi.fn();
const getUserMock = vi.fn();

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { verifyOtp: verifyOtpMock, exchangeCodeForSession: exchangeCodeForSessionMock, getUser: getUserMock },
  }),
}));

import { GET as openLink, POST as pressButton } from "@/app/auth/confirm/route";
import { GET as callback } from "@/app/auth/callback/route";
import { isAuthLinkError } from "@/lib/auth/link-errors";
import { recoveryErrorLooksLikeSuccess } from "@/lib/auth/recovery-reply";

const ORIGIN = "https://openplan.example";

function get(route: string, query: Record<string, string>) {
  const url = new URL(route, ORIGIN);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return new NextRequest(url);
}

/** What a browser sends when the person presses the button on our page. */
function press(query: Record<string, string>, headers: Record<string, string> = { origin: ORIGIN }) {
  return new NextRequest(get("/auth/confirm", query).url, { method: "POST", headers });
}

function landing(response: Response) {
  return new URL(response.headers.get("location")!);
}

/**
 * M-1 of the hosted review: a PKCE code only redeems in the browser that asked
 * for the email, so a reset requested on a desktop failed on a phone. The email
 * templates link to /auth/confirm with a token hash, which any browser can
 * verify on the server.
 */
describe("/auth/confirm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    verifyOtpMock.mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: null } });
  });

  it("tells a person who is already signed in so, and shows the way on", async () => {
    const open = async (type: string) =>
      new DOMParser().parseFromString(
        await (await openLink(get("/auth/confirm", { token_hash: "h", type }))).text(),
        "text/html",
      );
    const wayOn = (page: Document) =>
      [...page.querySelectorAll("main a")].map((link) => link.getAttribute("href"));

    expect(wayOn(await open("signup"))).toEqual([]);
    getUserMock.mockResolvedValue({ data: { user: { id: "u1", email: "planner@example.gov" } } });
    const confirm = await open("signup");
    expect(confirm.querySelector("main")!.textContent).toContain("You are already signed in.");
    expect(wayOn(confirm)).toEqual(["/dashboard"]);
    const reset = await open("recovery");
    expect(wayOn(reset)).toEqual(["/reset-password", "/dashboard"]);
    // The session may be another account's, so the link's own button comes first.
    for (const page of [confirm, reset]) {
      expect(page.querySelector("main form + p")!.textContent).toContain("You are already signed in.");
    }
    // A new link opened in a signed-in browser must still work.
    expect(confirm.querySelectorAll("button")).toHaveLength(1);
    expect(verifyOtpMock).not.toHaveBeenCalled();

    getUserMock.mockRejectedValue(new Error("offline"));
    expect((await open("signup")).querySelectorAll("button")).toHaveLength(1);
  });

  it("redeems nothing when the link is opened, however often", async () => {
    const link = { token_hash: "pkce_abc", type: "signup", next: `${ORIGIN}/auth/callback?next=/dashboard` };
    for (let opened = 0; opened < 2; opened += 1) {
      const response = await openLink(get("/auth/confirm", link));
      expect(response.status).toBe(200);
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(verifyOtpMock).not.toHaveBeenCalled();

    expect(landing(await pressButton(press(link))).href).toBe(`${ORIGIN}/dashboard`);
    expect(verifyOtpMock).toHaveBeenCalledTimes(1);
  });

  it("names the step on one button that posts back to the same address", async () => {
    for (const [type, button] of [
      ["signup", "Confirm email"],
      ["email", "Confirm email"],
      ["email_change", "Confirm email"],
      ["recovery", "Continue"],
      ["magiclink", "Sign in"],
      ["invite", "Sign in"],
    ]) {
      const response = await openLink(
        get("/auth/confirm", { token_hash: 'x"><script>alert(1)</script>', type, next: '"><b>hi' }),
      );
      const html = await response.text();
      const page = new DOMParser().parseFromString(html, "text/html");
      expect([...page.querySelectorAll("button")].map((node) => node.textContent)).toEqual([button]);
      const form = page.querySelector("form")!;
      expect(form.getAttribute("method")).toBe("post");
      // No action: the browser posts to the address it is on, query included.
      expect(form.hasAttribute("action")).toBe(false);
      // Nothing from the link reaches the page, and nothing submits by script.
      expect(html).not.toContain("alert(1)");
      expect(html).not.toContain("<b>hi");
      expect(html).not.toMatch(/\.(submit|requestSubmit|click)\(/);
      // Following a link must not hand on this address, token included.
      for (const link of page.querySelectorAll("a")) expect(link.getAttribute("rel")).toBe("noreferrer");
    }
  });

  it("keeps a referrer policy under which browsers still send Origin", async () => {
    const response = await openLink(get("/auth/confirm", { token_hash: "h", type: "signup" }));
    expect(response.headers.get("referrer-policy") ?? "").not.toContain("no-referrer");
    expect(await response.text()).not.toMatch(/name="referrer"/);
  });

  it("refuses a form another site submitted, without spending the token", async () => {
    for (const headers of [
      {},
      { origin: "https://evil.example" },
      { origin: "null" },
      { origin: "https://openplan.example.evil.example" },
      { origin: ORIGIN, "sec-fetch-site": "cross-site" },
    ] as Record<string, string>[]) {
      const response = await pressButton(press({ token_hash: "h", type: "magiclink" }, headers));
      expect(response.status, JSON.stringify(headers)).toBe(403);
    }
    expect(verifyOtpMock).not.toHaveBeenCalled();
  });

  it("accepts the address the browser used when the server sees an internal one", async () => {
    for (const proxy of [
      { host: "openplan.example" },
      { host: "localhost:3000", "x-forwarded-host": "openplan.example" },
    ] as Record<string, string>[]) {
      const response = await pressButton(
        new NextRequest("http://localhost:3000/auth/confirm?token_hash=h&type=recovery&next=/reset-password", {
          method: "POST",
          headers: { ...proxy, origin: ORIGIN },
        }),
      );
      expect(response.status).toBe(303);
    }
    expect(verifyOtpMock).toHaveBeenCalledTimes(2);
  });

  it("verifies the token hash on the server and lands on the path inside the old callback URL", async () => {
    const response = await pressButton(
      press({
        token_hash: "pkce_abc",
        type: "recovery",
        next: `${ORIGIN}/auth/callback?next=/reset-password`,
      }),
    );
    expect(verifyOtpMock).toHaveBeenCalledWith({ type: "recovery", token_hash: "pkce_abc" });
    expect(landing(response).href).toBe(`${ORIGIN}/reset-password`);
    // 307 would make the browser POST to the new page.
    expect(response.status).toBe(303);
  });

  it("keeps a query string on the destination path", async () => {
    const response = await pressButton(
      press({
        token_hash: "h",
        type: "signup",
        next: `${ORIGIN}/auth/callback?next=${encodeURIComponent("/dashboard?intent=modeling")}`,
      }),
    );
    expect(landing(response).href).toBe(`${ORIGIN}/dashboard?intent=modeling`);
  });

  it("accepts a plain same-origin path as next", async () => {
    const response = await pressButton(press({ token_hash: "h", type: "email", next: "/projects" }));
    expect(landing(response).href).toBe(`${ORIGIN}/projects`);
  });

  it("refuses to leave the site, even when wrapped in a callback URL", async () => {
    for (const hostile of [
      "https://evil.example/dashboard",
      "//evil.example",
      `${ORIGIN}/auth/callback?next=${encodeURIComponent("//evil.example")}`,
      `${ORIGIN}/auth/callback?next=${encodeURIComponent("/\t/evil.example")}`,
      `https://evil.example/auth/callback?next=/reset-password`,
    ]) {
      const response = await pressButton(press({ token_hash: "h", type: "signup", next: hostile }));
      expect(landing(response).href).toBe(`${ORIGIN}/dashboard`);
    }
  });

  it("opens the new password page for a reset link whose next is the bare site address", async () => {
    // The provider puts the site address in the email when it refuses the one the page asked for.
    for (const next of [ORIGIN, `${ORIGIN}/`, ""]) {
      const query: Record<string, string> = { token_hash: "h", type: "recovery" };
      if (next) query.next = next;
      expect(landing(await pressButton(press(query))).href).toBe(`${ORIGIN}/reset-password`);
    }
  });

  it("opens the dashboard for a confirmation link whose next is the bare site address", async () => {
    const response = await pressButton(press({ token_hash: "h", type: "signup", next: `${ORIGIN}/` }));
    expect(landing(response).href).toBe(`${ORIGIN}/dashboard`);
  });

  it("does not call the provider for a missing token or an unknown type", async () => {
    const queries: Record<string, string>[] = [{ type: "signup" }, { token_hash: "h" }, { token_hash: "h", type: "phone_change" }];
    for (const response of [
      ...(await Promise.all(queries.map((query) => openLink(get("/auth/confirm", query))))),
      ...(await Promise.all(queries.map((query) => pressButton(press(query))))),
    ]) {
      expect(landing(response).pathname).toBe("/sign-in");
      expect(landing(response).searchParams.get("auth_error")).toBe("incomplete");
    }
    expect(verifyOtpMock).not.toHaveBeenCalled();
  });

  it("reports an expired or used link with a fixed code", async () => {
    verifyOtpMock.mockResolvedValue({ error: { code: "otp_expired", message: "Email link is invalid or has expired" } });
    const response = await pressButton(press({ token_hash: "h", type: "signup" }));
    expect(landing(response).pathname).toBe("/sign-in");
    expect(landing(response).searchParams.get("auth_error")).toBe("expired");
  });
});

/** L-1: the callback forwards a fixed code, never the provider's words. */
describe("/auth/callback error codes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("turns provider text into a known code", async () => {
    const response = await callback(
      get("/auth/callback", { error: "access_denied", error_description: "Call 555-0100 now", next: "/dashboard" }),
    );
    const code = landing(response).searchParams.get("auth_error");
    expect(isAuthLinkError(code)).toBe(true);
    expect(landing(response).href).not.toContain("555");
  });

  it("reads otp_expired from the redirect as expired", async () => {
    const response = await callback(
      get("/auth/callback", { error: "access_denied", error_code: "otp_expired", error_description: "x" }),
    );
    expect(landing(response).searchParams.get("auth_error")).toBe("expired");
  });

  it("names a link opened in another browser", async () => {
    exchangeCodeForSessionMock.mockResolvedValue({
      error: { code: "pkce_code_verifier_not_found", message: "PKCE code verifier not found in storage." },
    });
    const response = await callback(get("/auth/callback", { code: "abc" }));
    expect(landing(response).searchParams.get("auth_error")).toBe("other-browser");
  });
});

/**
 * M-2: for a real account, a second reset request inside the mail interval is
 * refused with HTTP 429; for an unknown address Supabase replies with success.
 * The page must show both the same way.
 */
describe("password reset reply", () => {
  it("treats a rate-limit refusal like success", () => {
    expect(
      recoveryErrorLooksLikeSuccess({
        status: 429,
        code: "over_email_send_rate_limit",
        message: "For security purposes, you can only request this after 59 seconds.",
      }),
    ).toBe(true);
    expect(recoveryErrorLooksLikeSuccess({ message: "User not found" })).toBe(true);
  });

  it("still shows a real failure", () => {
    expect(recoveryErrorLooksLikeSuccess({ status: 500, message: "Error sending recovery email" })).toBe(false);
    expect(recoveryErrorLooksLikeSuccess({ message: "Failed to fetch" })).toBe(false);
  });
});
