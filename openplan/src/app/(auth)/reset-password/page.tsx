"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { isResetSessionGone, passwordUpdateFailureMessage } from "@/lib/auth/auth-form-errors";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

function noticeClass(tone: "info" | "success" | "danger") {
  const toneMap = {
    info: "border-sky-300/80 bg-sky-50/75 text-sky-950 dark:border-sky-900 dark:bg-sky-950/20 dark:text-sky-100",
    success:
      "border-emerald-300/80 bg-emerald-50/75 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/20 dark:text-emerald-100",
    danger: "border-red-300/80 bg-red-50/75 text-red-800 dark:border-red-900 dark:bg-red-950/20 dark:text-red-200",
  } as const;
  return `border-l-2 px-4 py-3 text-sm ${toneMap[tone]}`;
}

/** Supabase's own minimum. Stated up front rather than only on rejection. */
const MIN_PASSWORD_LENGTH = 8;

function ResetPasswordForm() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sessionState, setSessionState] = useState<"checking" | "ready" | "missing" | "saved">("checking");
  // The account the change applies to. The form is also opened by choice from
  // the account area, where nothing else on the page names it.
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const savedHeadingRef = useRef<HTMLHeadingElement>(null);

  // The callback route redeems the emailed code into a session before landing
  // here, so a real recovery visit already has one. Arriving without a session
  // means the link expired, was already used, or the page was opened directly —
  // say so instead of showing a form whose submit could only fail.
  useEffect(() => {
    let active = true;
    void createClient()
      .auth.getUser()
      .then(({ data }) => {
        if (!active) return;
        setAccountEmail(data.user?.email ?? null);
        setSessionState(data.user ? "ready" : "missing");
      });
    return () => {
      active = false;
    };
  }, []);

  // The form and its focused button are gone once the password is saved.
  useEffect(() => {
    if (sessionState === "saved") savedHeadingRef.current?.focus();
  }, [sessionState]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setError("Those passwords do not match.");
      return;
    }

    setLoading(true);
    const { error: updateError } = await createClient().auth.updateUser({ password });
    setLoading(false);

    if (updateError) {
      // The session ended while the form was open: show the same dead-link
      // view a late arrival gets, which links to a new reset request.
      if (isResetSessionGone(updateError)) {
        setSessionState("missing");
        return;
      }
      setError(passwordUpdateFailureMessage(updateError));
      return;
    }

    setSessionState("saved");
  }

  if (sessionState === "checking") {
    return (
      <section className="rounded-xl border border-border bg-card shadow-sm">
        <div className="px-6 py-6 text-sm text-muted-foreground sm:px-7">Checking your sign-in…</div>
      </section>
    );
  }

  if (sessionState === "missing") {
    return (
      <section className="rounded-xl border border-border bg-card shadow-sm">
        <header className="border-b border-border/60 px-6 py-5 sm:px-7">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Invalid reset link</h1>
        </header>
        <div className="px-6 py-5 sm:px-7">
          <article className={noticeClass("info")}>
            <p>
              This reset link has expired or is no longer valid. You can use a reset link only once.
            </p>
          </article>
          <div className="mt-4">
            <Link
              href="/forgot-password"
              className="font-semibold text-foreground underline underline-offset-4"
            >
              Request a new reset link
            </Link>
          </div>
        </div>
      </section>
    );
  }

  if (sessionState === "saved") {
    return (
      <section className="rounded-xl border border-border bg-card shadow-sm">
        <header className="border-b border-border/60 px-6 py-5 sm:px-7">
          <h1
            ref={savedHeadingRef}
            tabIndex={-1}
            className="text-2xl font-semibold tracking-tight outline-none sm:text-3xl"
          >
            Password changed
          </h1>
          {accountEmail ? (
            <p className="mt-2 text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">{accountEmail}</p>
          ) : null}
        </header>
        <div className="px-6 py-5 sm:px-7">
          <Button asChild className="min-h-11 w-full">
            <Link href="/dashboard">Go to your dashboard</Link>
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-border bg-card shadow-sm">
      <header className="border-b border-border/60 px-6 py-5 sm:px-7">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">New password</h1>
        {accountEmail ? (
          <p className="mt-2 text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">For {accountEmail}</p>
        ) : null}
      </header>

      <div className="space-y-4 px-6 py-5 sm:px-7">
        <form className="space-y-5" onSubmit={onSubmit}>
          <div className="grid gap-4">
            <div className="space-y-2">
              <label htmlFor="password" className="text-sm font-medium text-foreground">
                New password
              </label>
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-describedby="password-rule"
                required
              />
              <p id="password-rule" className="text-sm text-muted-foreground">
                Use at least {MIN_PASSWORD_LENGTH} characters.
              </p>
            </div>
            <div className="space-y-2">
              <label htmlFor="confirm" className="text-sm font-medium text-foreground">
                Confirm new password
              </label>
              <Input
                id="confirm"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
              />
            </div>
          </div>

          {error ? (
            <p className={noticeClass("danger")} role="alert">
              {error}
            </p>
          ) : null}

          <div className="flex flex-col gap-3 border-t border-border/60 pt-4 sm:flex-row">
            <Button type="submit" className="min-h-11 sm:flex-1" disabled={loading}>
              {loading ? "Saving..." : "Set new password"}
            </Button>
            <Button asChild variant="outline" className="min-h-11 sm:flex-1">
              <Link href="/dashboard">Cancel</Link>
            </Button>
          </div>
        </form>
      </div>
    </section>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <section className="rounded-xl border border-border bg-card shadow-sm">
          <div className="px-6 py-6 text-sm text-muted-foreground sm:px-7">Loading…</div>
        </section>
      }
    >
      <ResetPasswordForm />
    </Suspense>
  );
}
