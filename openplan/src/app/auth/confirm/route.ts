import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { confirmDestination, RESET_PASSWORD_PATH } from "@/lib/auth/callback-destination";
import { classifyAuthLinkError, type AuthLinkError } from "@/lib/auth/link-errors";

/**
 * Email-link confirmation that works on any device.
 *
 * The /auth/callback route redeems a PKCE code, and that code only redeems in
 * the browser that asked for the email: a planner who requests a reset on a
 * desktop and opens the email on a phone gets a dead link. The email templates
 * link here instead, with a one-time token hash that `verifyOtp` checks on the
 * server, so any browser can finish the step.
 *
 * Opening the link redeems nothing. The token works once, and agency mail
 * systems open links to scan them, which used to spend the token before the
 * planner clicked. GET shows one button; pressing it POSTs back to the same
 * address, query included, and only that redeems the token. Nothing submits
 * the form by script, because scanners run script too.
 *
 * The templates pass `next={{ .RedirectTo }}`; `confirmDestination` keeps only
 * its same-origin app path.
 */

const LINK_TYPES: readonly EmailOtpType[] = ["signup", "email", "recovery", "invite", "magiclink", "email_change"];

function isLinkType(value: string | null): value is EmailOtpType {
  return value !== null && (LINK_TYPES as readonly string[]).includes(value);
}

const PAGES: Record<"confirm" | "recovery" | "signIn", { title: string; button: string }> = {
  confirm: { title: "Confirm your email", button: "Confirm email" },
  recovery: { title: "Reset your password", button: "Continue" },
  signIn: { title: "Sign in to OpenPlan", button: "Sign in" },
};

function pageFor(type: EmailOtpType) {
  if (type === "signup" || type === "email" || type === "email_change") return PAGES.confirm;
  return type === "recovery" ? PAGES.recovery : PAGES.signIn;
}

/**
 * Nothing from the link is written into the page: the form has no action, so
 * the browser posts to the address it is on. The site's Referrer-Policy is left
 * alone on purpose. Under `no-referrer` a browser sends `Origin: null` with a
 * form, and the POST below would refuse every real person; the site default
 * already keeps the token's address from other sites.
 */
function buttonPage(type: EmailOtpType): Response {
  const { title, button } = pageFor(type);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} | OpenPlan</title>
<style>
:root { color-scheme: light dark; }
body { font-family: system-ui, sans-serif; max-width: 26rem; margin: 4rem auto; padding: 0 1.25rem; }
p { margin: 0; font-weight: 600; }
h1 { font-size: 1.5rem; margin: 1.5rem 0; }
button { width: 100%; min-height: 2.75rem; font: inherit; font-weight: 600; color: #fff; background: #1f5a45; border: 1px solid #6f9c8b; border-radius: 0.5rem; cursor: pointer; }
button:focus-visible { outline: 3px solid Highlight; outline-offset: 2px; }
button:disabled { opacity: 0.7; cursor: default; }
</style>
</head>
<body onpageshow="if (event.persisted) location.reload()">
<main>
<p>OpenPlan</p>
<h1>${title}</h1>
<form method="post" onsubmit="const b = this.querySelector('button'); b.disabled = true; b.textContent = 'One moment…'">
<button type="submit">${button}</button>
</form>
</main>
</body>
</html>`;
  return new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

/** 303, so a browser that POSTed follows with a GET. */
function seeOther(destination: URL) {
  return NextResponse.redirect(destination, { status: 303, headers: { "cache-control": "no-store" } });
}

function signInWithError(url: NextRequest["nextUrl"], reason: AuthLinkError) {
  const failed = url.clone();
  failed.pathname = "/sign-in";
  failed.search = "";
  failed.hash = "";
  failed.searchParams.set("auth_error", reason);
  return seeOther(failed);
}

function readLink(url: NextRequest["nextUrl"]) {
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type");
  return tokenHash && isLinkType(type) ? { tokenHash, type } : null;
}

/**
 * Another site must not be able to submit this form and sign a visitor in. The
 * page's host must be the host the browser addressed, as it saw it or as a proxy
 * reports it, which is the rule Next applies to server actions such as Sign out.
 * The scheme is not compared: a proxy that ends TLS without saying so would
 * otherwise refuse every sign-up.
 */
function sentFromThisSite(request: NextRequest): boolean {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin)) return false;
  const addressed = [
    request.headers.get("host") ?? request.nextUrl.host,
    ...(request.headers.get("x-forwarded-host") ?? "").split(","),
  ];
  return addressed.some((host) => host.trim() === new URL(origin).host);
}

export async function GET(request: NextRequest) {
  const link = readLink(request.nextUrl);
  return link ? buttonPage(link.type) : signInWithError(request.nextUrl, "incomplete");
}

export async function POST(request: NextRequest) {
  const audit = createApiAuditLogger("auth.confirm", request);
  const url = request.nextUrl;
  const link = readLink(url);
  if (!link) return signInWithError(url, "incomplete");
  const { tokenHash, type } = link;

  if (!sentFromThisSite(request)) {
    audit.warn("auth_confirm_origin_refused", { type });
    return new Response("Open the link from your email and press the button there.", {
      status: 403,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });

  if (error) {
    audit.warn("auth_confirm_failed", { type, message: error.message });
    return signInWithError(url, classifyAuthLinkError({ code: error.code, message: error.message }));
  }

  // A reset link exists to set a new password. Its `next` is lost whenever the
  // provider refuses the address the page asked for, so the type decides.
  const destination =
    type === "recovery"
      ? new URL(RESET_PASSWORD_PATH, url.origin)
      : confirmDestination(url.searchParams.get("next"), url.origin);
  audit.info("auth_confirm_verified", { type, next: destination.pathname });
  return seeOther(destination);
}
