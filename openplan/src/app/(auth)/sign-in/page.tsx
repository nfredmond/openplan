"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { safeNextPath } from "@/lib/auth/callback-destination";
import { classifySignInError, SIGN_IN_FAILURE_COPY, type SignInFailure } from "@/lib/auth/auth-form-errors";
import { authLinkErrorMessage } from "@/lib/auth/link-errors";
import { invitationPath } from "@/lib/workspaces/invitation-path";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

function noticeClass(tone: "info" | "success" | "warning" | "danger") {
  const toneMap = {
    info: "border-sky-300/80 bg-sky-50/75 text-sky-950 dark:border-sky-900 dark:bg-sky-950/20 dark:text-sky-100",
    success: "border-emerald-300/80 bg-emerald-50/75 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/20 dark:text-emerald-100",
    warning: "border-amber-300/80 bg-amber-50/75 text-amber-950 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-100",
    danger: "border-red-300/80 bg-red-50/75 text-red-800 dark:border-red-900 dark:bg-red-950/20 dark:text-red-200",
  } as const;

  return `border-l-2 px-4 py-3 text-sm ${toneMap[tone]}`;
}

function SignInForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectTarget = searchParams.get("redirect") ?? "/dashboard";
  // Set by /auth/callback or /auth/confirm when an emailed link could not be
  // redeemed. Only fixed codes are shown, never text from the URL. The route
  // does not say WHICH kind of link failed, a confirmation link or a password
  // reset link, so the notice below covers both.
  const authError = authLinkErrorMessage(searchParams.get("auth_error"));
  const inviteToken = searchParams.get("invite");
  const signUpHref = useMemo(() => {
    const params = new URLSearchParams();
    params.set("redirect", redirectTarget);
    if (inviteToken) params.set("invite", inviteToken);
    return `/sign-up?${params.toString()}`;
  }, [inviteToken, redirectTarget]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [failure, setFailure] = useState<SignInFailure | null>(null);
  const [loading, setLoading] = useState(false);
  const [resendState, setResendState] = useState<"idle" | "sending" | "sent" | "needs-email" | "failed">("idle");

  // A failed link does not end a session the browser already has: pressing the
  // button on a used link fails for someone who is signed in. Only a visit that
  // carries a link failure asks. The account is named, because the link may
  // have been for another one: "another" is that reader's way back to the form.
  const [session, setSession] = useState<"checking" | "none" | "another" | { email?: string }>(
    authError ? "checking" : "none",
  );
  useEffect(() => {
    if (!authError) return;
    let active = true;
    createClient()
      .auth.getUser()
      .then(
        ({ data }) => active && setSession(data.user ? { email: data.user.email } : "none"),
        () => active && setSession("none"),
      );
    return () => {
      active = false;
    };
  }, [authError]);

  // The right next step after a failed CONFIRMATION link, or a sign-in refused
  // because the address is not confirmed yet, is a new confirmation email, not
  // a password reset. The reply is the same whether or not the
  // address has an account, so this does not reveal who has signed up.
  async function resendConfirmation() {
    if (!email.trim()) {
      setResendState("needs-email");
      return;
    }
    setResendState("sending");
    const supabase = createClient();
    const { error: resendError } = await supabase.auth.resend({
      type: "signup",
      email: email.trim(),
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNextPath(redirectTarget))}`,
      },
    });
    setResendState(resendError ? "failed" : "sent");
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFailure(null);
    setResendState("idle");
    setLoading(true);

    const supabase = createClient();
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (signInError) {
      // A fixed kind, never the provider text: the notice below offers the
      // next step for each.
      setFailure(classifySignInError(signInError));
      setLoading(false);
      return;
    }

    /*
      SIGNING IN IS NOT ACCEPTING.

      This form used to POST the invite token to
      `/api/workspaces/invitations/accept` right here, so a person who followed
      an invitation link to SEE what they had been sent joined the workspace by
      the act of authenticating — never shown its name, the role they were
      granted, or who invited them, and with no way to decline. The decision now
      belongs to `/invitations/[token]`, which the invitation link points at and
      which `redirectTarget` carries us to.

      The token is still read from the URL, but only to keep it attached to the
      sign-up link and the redirect. Authentication decides who you are; it does
      not answer a question on your behalf.
    */
    const nextPath =
      inviteToken && !redirectTarget.startsWith("/invitations/")
        ? invitationPath(inviteToken)
        : // The same same-origin check the auth callback applies to `next`, so
          // `redirect=//elsewhere.example` cannot send a signed-in person off site.
          safeNextPath(redirectTarget);
    router.push(nextPath);
    router.refresh();
  }

  if (authError && session === "checking") {
    return (
      <section className="rounded-xl border border-border bg-card shadow-sm">
        <div className="px-6 py-6 text-sm text-muted-foreground sm:px-7">Checking your sign-in…</div>
      </section>
    );
  }

  if (authError && typeof session === "object") {
    return (
      <section className="rounded-xl border border-border bg-card shadow-sm">
        <header className="border-b border-border/60 px-6 py-5 sm:px-7">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">You are already signed in</h1>
          {session.email ? (
            <p className="mt-2 text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">{session.email}</p>
          ) : null}
        </header>
        <div className="space-y-5 px-6 py-5 sm:px-7">
          <p className={noticeClass("info")} role="alert">
            {authError}
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button asChild className="min-h-11 sm:flex-1">
              <Link href="/dashboard">Go to your dashboard</Link>
            </Button>
            <Button asChild variant="outline" className="min-h-11 sm:flex-1">
              <Link href="/reset-password">Set a new password</Link>
            </Button>
          </div>
          <Button type="button" variant="ghost" className="min-h-11 w-full" onClick={() => setSession("another")}>
            Use another account
          </Button>
        </div>
      </section>
    );
  }

  const resendStatus = (
    <>
      {resendState === "needs-email" ? (
        <p className="mt-2 font-semibold">Type your email in the form below first.</p>
      ) : null}
      {resendState === "sent" ? (
        <p className="mt-2 font-semibold" role="status">
          If that address has an account waiting for confirmation, a new link is on its way.
        </p>
      ) : null}
      {resendState === "failed" ? (
        <p className="mt-2 font-semibold">
          The confirmation email could not be sent. Try again in a few minutes.
        </p>
      ) : null}
    </>
  );

  return (
    <section className="rounded-xl border border-border bg-card shadow-sm">
      <header className="border-b border-border/60 px-6 py-5 sm:px-7">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Sign in to your workspace</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Use the email address associated with your OpenPlan account.
        </p>
      </header>

      <div className="space-y-4 px-6 py-5 sm:px-7">
        {authError ? (
          <article className={noticeClass("warning")} role="alert">
            <p className="font-semibold">The link from your email did not work.</p>
            <p className="mt-1.5">
              {authError}
            </p>
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li>
                If you were confirming a new account and already opened the link once, your account is confirmed.
                Sign in below.
              </li>
              <li>
                If your account is not confirmed yet, type your email below and{" "}
                <button
                  type="button"
                  onClick={resendConfirmation}
                  disabled={resendState === "sending"}
                  className="font-semibold underline underline-offset-4"
                >
                  send a new confirmation email
                </button>
                .
              </li>
              <li>
                If you were resetting your password,{" "}
                <Link href="/forgot-password" className="font-semibold underline underline-offset-4">
                  request a new reset link
                </Link>
                .
              </li>
            </ul>
            {failure === "unconfirmed" ? null : resendStatus}
          </article>
        ) : null}

        {inviteToken ? (
          <article className={noticeClass("info")}>
            <p className="font-semibold">You were invited to a workspace.</p>
            <p className="mt-1.5">Sign in with the invited work email and OpenPlan will show you the invitation to accept or decline.</p>
          </article>
        ) : null}

        <form className="space-y-5" onSubmit={onSubmit}>
          <div className="grid gap-4">
            <div className="space-y-2">
              <label htmlFor="email" className="text-sm font-medium text-foreground">
                Work email
              </label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="name@agency.gov"
                autoFocus={session === "another"}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-baseline justify-between">
                <label htmlFor="password" className="text-sm font-medium text-foreground">
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  className="text-xs font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground"
                >
                  Forgot password?
                </Link>
              </div>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
          </div>

          {failure ? (
            <div className={noticeClass("danger")} role="alert">
              <p>
                {SIGN_IN_FAILURE_COPY[failure]}
                {failure === "wrong-credentials" ? (
                  <>
                    {" "}
                    Try again, or{" "}
                    <Link href="/forgot-password" className="font-semibold underline underline-offset-4">
                      reset your password
                    </Link>
                    .
                  </>
                ) : null}
                {failure === "unconfirmed" ? (
                  <>
                    {" "}
                    <button
                      type="button"
                      onClick={resendConfirmation}
                      disabled={resendState === "sending"}
                      className="font-semibold underline underline-offset-4"
                    >
                      {resendState === "sending" ? "Sending…" : "Send a new confirmation email"}
                    </button>
                  </>
                ) : null}
              </p>
              {failure === "unconfirmed" ? resendStatus : null}
            </div>
          ) : null}

          <div className="flex flex-col gap-3 border-t border-border/60 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <Button type="submit" className="min-h-11 w-full" disabled={loading}>
              {loading ? "Signing in..." : "Sign in"}
            </Button>
          </div>
        </form>
      </div>

      <footer className="border-t border-border/60 px-6 py-4 text-sm text-muted-foreground sm:px-7">
        New to OpenPlan?{" "}
        <Link href={signUpHref} className="font-semibold text-foreground underline underline-offset-4">
          Create an account
        </Link>
        .
      </footer>
    </section>
  );
}

export default function SignInPage() {
  return (
    <Suspense
      fallback={
        <section className="rounded-xl border border-border bg-card shadow-sm">
          <div className="px-6 py-6 text-sm text-muted-foreground sm:px-7">Loading sign-in…</div>
        </section>
      }
    >
      <SignInForm />
    </Suspense>
  );
}
