"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { INVALID_EMAIL, isInvalidEmail, RESET_REQUEST_FAILED } from "@/lib/auth/auth-form-errors";
import { recoveryErrorLooksLikeSuccess } from "@/lib/auth/recovery-reply";

function noticeClass(tone: "info" | "success" | "danger") {
  const toneMap = {
    info: "border-sky-300/80 bg-sky-50/75 text-sky-950 dark:border-sky-900 dark:bg-sky-950/20 dark:text-sky-100",
    success:
      "border-emerald-300/80 bg-emerald-50/75 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/20 dark:text-emerald-100",
    danger: "border-red-300/80 bg-red-50/75 text-red-800 dark:border-red-900 dark:bg-red-950/20 dark:text-red-200",
  } as const;
  return `border-l-2 px-4 py-3 text-sm ${toneMap[tone]}`;
}

function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const supabase = createClient();
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
      // Land on the shared callback so the code is redeemed into a session
      // before the user is asked for a new password.
      redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
    });

    setLoading(false);

    // Says nothing about accounts: the address could never have one.
    if (resetError && isInvalidEmail(resetError)) {
      setError(INVALID_EMAIL);
      return;
    }

    // Deliberately NOT branching the visible outcome on whether the address
    // exists, including the rate-limit refusal only a real account gets.
    // Network and server failures still surface, because those are actionable.
    if (resetError && !recoveryErrorLooksLikeSuccess(resetError)) {
      setError(RESET_REQUEST_FAILED);
      return;
    }
    setSent(true);
  }

  return (
    <section className="rounded-xl border border-border bg-card shadow-sm">
      <header className="border-b border-border/60 px-6 py-5 sm:px-7">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Password reset</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          We&apos;ll email you a link to set a new password. The link is single-use and expires.
        </p>
      </header>

      <div className="space-y-4 px-6 py-5 sm:px-7">
        {sent ? (
          <article className={noticeClass("success")} role="status">
            <p className="font-semibold">Check your email.</p>
            <p className="mt-1.5">
              If an account exists for {email || "that address"}, a reset link is on its way. It can take
              a few minutes to arrive. Check spam before asking for another.
            </p>
          </article>
        ) : (
          <form className="space-y-5" onSubmit={onSubmit}>
            <div className="space-y-2">
              <label htmlFor="email" className="text-sm font-medium text-foreground">
                Work email
              </label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="name@agency.gov"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            {error ? (
              <p className={noticeClass("danger")} role="alert">
                {error}
              </p>
            ) : null}

            <div className="border-t border-border/60 pt-4">
              <Button type="submit" className="min-h-11 w-full" disabled={loading}>
                {loading ? "Sending..." : "Email me a reset link"}
              </Button>
            </div>
          </form>
        )}
      </div>

      <footer className="border-t border-border/60 px-6 py-4 text-sm text-muted-foreground sm:px-7">
        Remembered it?{" "}
        <Link href="/sign-in" className="font-semibold text-foreground underline underline-offset-4">
          Back to sign in
        </Link>
        .
      </footer>
    </section>
  );
}

export default function ForgotPasswordPage() {
  return (
    <Suspense
      fallback={
        <section className="rounded-xl border border-border bg-card shadow-sm">
          <div className="px-6 py-6 text-sm text-muted-foreground sm:px-7">Loading…</div>
        </section>
      }
    >
      <ForgotPasswordForm />
    </Suspense>
  );
}
