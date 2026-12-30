"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useFieldRefusal } from "@/components/projects/use-field-refusal";
import { WORKSPACE_NAME_LIMIT, workspaceNameSchema } from "@/lib/workspaces/workspace-name";
import { SIGN_UP_FAILED, signUpFailureMessage } from "@/lib/auth/auth-form-errors";
import { safeNextPath } from "@/lib/auth/callback-destination";
import { invitationPath } from "@/lib/workspaces/invitation-path";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * The database gives every new account a workspace of its own and names it from
 * `org_name`. An invited person is joining someone else's agency, so they are
 * not asked for one and theirs gets this name.
 */
const INVITED_OWN_WORKSPACE_NAME = "Personal workspace";

function noticeClass(tone: "info" | "success" | "danger") {
  const toneMap = {
    info: "border-sky-300/80 bg-sky-50/75 text-sky-950 dark:border-sky-900 dark:bg-sky-950/20 dark:text-sky-100",
    success: "border-emerald-300/80 bg-emerald-50/75 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/20 dark:text-emerald-100",
    danger: "border-red-300/80 bg-red-50/75 text-red-800 dark:border-red-900 dark:bg-red-950/20 dark:text-red-200",
  } as const;

  return `border-l-2 px-4 py-3 text-sm ${toneMap[tone]}`;
}

function SignUpForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // What the visitor said they came for. The landing page's two sign-up doors
  // send ?intent=modeling or ?intent=engagement; folding it into the redirect
  // target carries it through sign-in and email confirmation without a cookie
  // or any storage, so the first dashboard visit can point its
  // getting-started checklist at the matching first step. Unrecognized values
  // are dropped, and an explicit redirect to anywhere but the dashboard wins.
  const intentParam = searchParams.get("intent");
  const intent =
    intentParam === "modeling" || intentParam === "engagement" ? intentParam : null;
  const baseRedirect = searchParams.get("redirect") ?? "/dashboard";
  const redirectTarget =
    intent && baseRedirect === "/dashboard" ? `/dashboard?intent=${intent}` : baseRedirect;
  const inviteToken = searchParams.get("invite");
  const invited = Boolean(inviteToken) || redirectTarget.startsWith("/invitations/");
  const signInHref = useMemo(() => {
    const params = new URLSearchParams();
    if (redirectTarget) params.set("redirect", redirectTarget);
    if (inviteToken) params.set("invite", inviteToken);
    return `/sign-in?${params.toString()}`;
  }, [inviteToken, redirectTarget]);
  const organization = useFieldRefusal<"name">(() => "org-name");
  const [orgName, setOrgName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);
  const [resendState, setResendState] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  // Confirmation mail can land in spam or arrive late, so the notice offers a
  // second copy without leaving the page. Supabase limits how often it sends.
  async function resendConfirmation() {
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
    setError(null);
    const name = workspaceNameSchema.safeParse(invited ? INVITED_OWN_WORKSPACE_NAME : orgName);
    if (!name.success) {
      organization.refuse("name", name.error.issues[0].message);
      return;
    }
    setLoading(true);

    const supabase = createClient();
    const emailRedirectTo =
      typeof window !== "undefined"
        ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(redirectTarget)}`
        : undefined;
    const { data, error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { org_name: name.data },
        emailRedirectTo,
      },
    });

    if (signUpError) {
      setError(signUpFailureMessage(signUpError));
      setLoading(false);
      return;
    }

    // A hosted Supabase project can require email confirmation. When it does,
    // signUp returns a user but NO session, and the account cannot sign in until
    // the emailed link is clicked. Detect that and say so, instead of routing to
    // a sign-in screen that tells the user to use a password that won't work
    // yet (the bug on any deployment with confirmations enabled).
    if (!data?.session) {
      setAwaitingConfirmation(true);
      setLoading(false);
      return;
    }

    // signUp returned a live session, so the person is already signed in.
    // Sending them to /sign-in to type the same password again was a second
    // login for no reason. Go where they were headed: the invitation if they
    // came from one (creating an account does not accept it), otherwise the
    // redirect target, checked the same way the auth callback checks `next`.
    const destination =
      inviteToken && !redirectTarget.startsWith("/invitations/")
        ? invitationPath(inviteToken)
        : safeNextPath(redirectTarget);
    router.push(destination);
    router.refresh();
  }

  return (
    <section className="rounded-xl border border-border bg-card shadow-sm">
      <header className="border-b border-border/60 px-6 py-5 sm:px-7">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Create your OpenPlan account</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          OpenPlan is free and open source. Use your work email to create an account.
        </p>
      </header>

      <div className="space-y-4 px-6 py-5 sm:px-7">
        {awaitingConfirmation ? (
          <article className={noticeClass("success")} role="status">
            <p className="font-semibold">Confirm your email to finish.</p>
            <p className="mt-1.5">
              We sent a link to <span className="font-medium">{email}</span>. Open it to activate your
              account, then{" "}
              <Link href={signInHref} className="font-semibold underline underline-offset-4">
                sign in
              </Link>
              . Not in your inbox after a few minutes? Check your spam folder, or{" "}
              <Link href="/forgot-password" className="font-semibold underline underline-offset-4">
                reset your password
              </Link>{" "}
              if you already have an account.
            </p>
            <p className="mt-1.5">
              <button
                type="button"
                onClick={resendConfirmation}
                disabled={resendState === "sending" || resendState === "sent"}
                className="font-semibold underline underline-offset-4"
              >
                Send the link again
              </button>
              {resendState === "sent" ? " · A new link is on its way. Only the newest link works." : null}
              {resendState === "failed" ? " · It could not be sent. Try again in a few minutes." : null}
            </p>
          </article>
        ) : null}

        {invited && !awaitingConfirmation ? (
          <article className={noticeClass("info")}>
            <p className="font-semibold">You were invited to a workspace.</p>
            <p className="mt-1.5">
              Create the account with the invited work email. OpenPlan then shows you the invitation to accept or decline.
            </p>
          </article>
        ) : null}

        <form className="space-y-5" onSubmit={onSubmit}>
          <div className="grid gap-4">
            {invited ? null : (
              <div className="space-y-2">
                <label htmlFor="org-name" className="text-sm font-medium text-foreground">
                  Organization
                </label>
                <Input
                  id="org-name"
                  type="text"
                  autoComplete="organization"
                  placeholder="Regional Planning Commission"
                  aria-describedby="org-name-limit"
                  {...organization.propsFor("name")}
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  required
                />
                {organization.noteFor("name") ?? (
                  <p id="org-name-limit" className="text-sm text-muted-foreground">Up to {WORKSPACE_NAME_LIMIT} characters.</p>
                )}
              </div>
            )}
            <div className="space-y-2">
              <label htmlFor="email" className="text-sm font-medium text-foreground">
                Work email
              </label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="planner@agency.gov"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="password" className="text-sm font-medium text-foreground">
                Password
              </label>
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                aria-describedby="password-rule"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              {/* The rule stays on screen while the person types. A placeholder
                  disappears at the first keystroke. */}
              <p id="password-rule" className="text-sm text-muted-foreground">
                Use at least 8 characters.
              </p>
            </div>
          </div>

          {error ? (
            <p className={noticeClass("danger")} role="alert">
              {error}
              {error === SIGN_UP_FAILED ? (
                <>
                  {" "}
                  If you already have one,{" "}
                  <Link href={signInHref} className="font-semibold underline underline-offset-4">
                    sign in
                  </Link>{" "}
                  or{" "}
                  <Link href="/forgot-password" className="font-semibold underline underline-offset-4">
                    reset your password
                  </Link>
                  .
                </>
              ) : null}
            </p>
          ) : null}

          <div className="flex flex-col gap-3 border-t border-border/60 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <Button type="submit" className="min-h-11 w-full" disabled={loading}>
              {loading ? "Creating account..." : "Create account"}
            </Button>
          </div>
        </form>
      </div>

      <footer className="flex flex-col gap-2 border-t border-border/60 px-6 py-4 text-sm text-muted-foreground sm:px-7">
        <p>
          Already have an account?{" "}
          <Link href={signInHref} className="font-semibold text-foreground underline underline-offset-4">
            Sign in
          </Link>
          .
        </p>
        <p className="text-xs text-muted-foreground">
          By creating an account you agree to the{" "}
          <Link href="/terms" className="underline underline-offset-4 hover:text-foreground">
            terms of use
          </Link>
          ,{" "}
          <Link href="/privacy" className="underline underline-offset-4 hover:text-foreground">
            privacy practices
          </Link>
          , and{" "}
          <Link href="/legal" className="underline underline-offset-4 hover:text-foreground">
            legal notice
          </Link>{" "}
          that govern your use of OpenPlan.
        </p>
      </footer>
    </section>
  );
}

export default function SignUpPage() {
  return (
    <Suspense
      fallback={
        <section className="rounded-xl border border-border bg-card shadow-sm">
          <div className="px-6 py-6 text-sm text-muted-foreground sm:px-7">Loading sign-up…</div>
        </section>
      }
    >
      <SignUpForm />
    </Suspense>
  );
}
