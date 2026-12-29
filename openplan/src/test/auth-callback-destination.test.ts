import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";
import path from "node:path";

import {
  confirmDestination,
  resolveCallbackDestination,
  safeNextPath,
  strayAuthLinkQuery,
} from "@/lib/auth/callback-destination";

const ORIGIN = "https://openplan.example";

describe("auth callback destination", () => {
  it("keeps a query string on `next` as a query string, not as part of the path", () => {
    const destination = resolveCallbackDestination("/dashboard?intent=modeling", ORIGIN);

    expect(destination.pathname).toBe("/dashboard");
    expect(destination.searchParams.get("intent")).toBe("modeling");
    expect(destination.toString()).toBe("https://openplan.example/dashboard?intent=modeling");
  });

  it("passes a plain path through unchanged", () => {
    expect(resolveCallbackDestination("/reset-password", ORIGIN).toString()).toBe(
      "https://openplan.example/reset-password"
    );
  });

  it("preserves a valid local query and fragment", () => {
    expect(resolveCallbackDestination("/dashboard?intent=modeling#start", ORIGIN).href).toBe(
      `${ORIGIN}/dashboard?intent=modeling#start`
    );
  });

  it.each(["/\n/[", "/\t/[", "/\r/[::1"])("falls back for a malformed destination %j", (next) => {
    expect(resolveCallbackDestination(next, ORIGIN).href).toBe(`${ORIGIN}/dashboard`);
  });

  it("rejects an origin change revealed by URL normalization", () => {
    expect(resolveCallbackDestination("/\n/elsewhere.example/x", ORIGIN).href).toBe(`${ORIGIN}/dashboard`);
  });

  // The sign-in and sign-up pages pass safeNextPath straight to router.push,
  // with no origin check of their own. Each value below passes a prefix-only
  // check and resolves off site once the URL parser drops the control
  // character or reads "\" as "/".
  it.each(["/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "/\t\\evil.example", "/x/../\t/evil.example"])(
    "never returns a path that leaves the site: %j",
    (hostile) => {
      expect(safeNextPath(hostile)).toBe("/dashboard");
    }
  );

  it("keeps an ordinary local path with its query and fragment", () => {
    expect(safeNextPath("/projects/abc?tab=maps#layers")).toBe("/projects/abc?tab=maps#layers");
    expect(safeNextPath("/dashboard?intent=engagement")).toBe("/dashboard?intent=engagement");
  });

  it("falls back to the dashboard for a missing, absolute or protocol-relative `next`", () => {
    for (const hostile of [null, "", "https://evil.example/x", "//evil.example/x", "/\\evil.example/x", "dashboard"]) {
      expect(safeNextPath(hostile)).toBe("/dashboard");
      expect(resolveCallbackDestination(hostile, ORIGIN).toString()).toBe("https://openplan.example/dashboard");
    }
  });
});

/**
 * A provider that refuses the requested return address sends the emailed link
 * to the site root instead: `/?code=...`. The single-use link was then spent on
 * the home page, which redeems nothing.
 */
describe("an emailed link that landed on the home page", () => {
  const query = (search: string) => strayAuthLinkQuery("/", new URLSearchParams(search));

  it("hands the code to the callback", () => {
    expect(query("code=abc123")).toBe("code=abc123");
  });

  it("hands the provider's failure to the callback", () => {
    const forwarded = new URLSearchParams(
      query("error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid")!,
    );
    expect(forwarded.get("error_code")).toBe("otp_expired");
    expect(forwarded.get("error_description")).toBe("Email link is invalid");
  });

  it("carries nothing else, so the visitor cannot choose where the callback sends them", () => {
    expect(query("code=abc&next=/admin&utm_source=mail")).toBe("code=abc");
  });

  it("leaves every other request alone", () => {
    expect(query("")).toBeNull();
    expect(query("utm_source=mail")).toBeNull();
    expect(query("code=")).toBeNull();
    expect(query("error=access_denied")).toBeNull();
    expect(strayAuthLinkQuery("/projects", new URLSearchParams("code=abc"))).toBeNull();
    expect(strayAuthLinkQuery("/auth/callback", new URLSearchParams("code=abc"))).toBeNull();
  });
});

describe("confirmation destination", () => {
  it("treats the bare site address as no destination", () => {
    for (const bare of [ORIGIN, `${ORIGIN}/`, "/"]) {
      expect(confirmDestination(bare, ORIGIN).toString()).toBe("https://openplan.example/dashboard");
    }
  });

  it("keeps a home page address that carries its own query", () => {
    expect(confirmDestination("/?intent=modeling", ORIGIN).toString()).toBe("https://openplan.example/?intent=modeling");
  });
});

/**
 * The local auth server compiles each allowed address as a glob in which `*`
 * stops at "." and "/" and `**` does not. This reads the checked-in list the
 * same way, so a reset asked for from localhost on any port is not sent to the
 * site root.
 */
describe("local auth redirect allow-list", () => {
  const config = readFileSync(path.join(process.cwd(), "supabase", "config.toml"), "utf8");
  const list = /^additional_redirect_urls\s*=\s*\[([^\]]*)\]/m.exec(config)?.[1] ?? "";
  const patterns = [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  const literal = (text: string) => text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  const compile = (pattern: string) => {
    const body = pattern
      .split("**")
      .map((part) => part.split("*").map(literal).join("[^./]*"))
      .join(".*");
    return new RegExp(`^${body}$`);
  };
  const allowed = (address: string) => patterns.some((pattern) => compile(pattern).test(address));

  it("lets a reset or confirmation return to the app on localhost or 127.0.0.1, on any port", () => {
    expect(patterns.length).toBeGreaterThan(0);
    for (const origin of ["http://localhost:3000", "http://localhost:3110", "http://127.0.0.1:3110", "http://127.0.0.1"]) {
      expect(allowed(`${origin}/auth/callback?next=/reset-password`), origin).toBe(true);
      expect(allowed(`${origin}/auth/callback?next=%2Fdashboard%3Fintent%3Dmodeling`), origin).toBe(true);
    }
  });

  it("allows no other host", () => {
    for (const address of [
      "http://evil.example/auth/callback",
      "https://localhost.evil.example/auth/callback",
      "http://localhost.evil.example:3000/auth/callback",
      "http://127.0.0.1.evil.example/auth/callback",
    ]) {
      expect(allowed(address), address).toBe(false);
    }
  });
});
