"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { invitationPath } from "@/lib/workspaces/invitation-path";

/**
 * The way out for someone reading a work invitation while signed in with
 * another account. The page that names the two addresses had no control on it,
 * so the only exits were the wordmark or editing the URL.
 *
 * It signs out of THIS browser only and comes straight back to the same
 * invitation through sign-in. It answers nothing: the invitation stays open
 * until Accept or Decline is pressed by the invited account.
 */
export function InvitationSwitchAccount({ token }: { token: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<"still-signed-in" | "unknown" | null>(null);

  async function switchAccount() {
    setPending(true);
    setFailure(null);

    const auth = createClient().auth;
    let signedOut = false;
    try {
      const { error } = await auth.signOut({ scope: "local" });
      signedOut = !error;
    } catch {
      signedOut = false;
    }

    // An error does not mean the session survived. The auth library removes
    // this browser's session before it reports a network or server failure, so
    // what is stored now decides, and "still signed in" is said only when it
    // was read back.
    let problem: "still-signed-in" | "unknown" | null = null;
    if (!signedOut) {
      try {
        const { data, error } = await auth.getSession();
        if (error) problem = "unknown";
        else if (data.session) problem = "still-signed-in";
      } catch {
        problem = "unknown";
      }
    }
    if (problem) {
      setFailure(problem);
      setPending(false);
      return;
    }

    const params = new URLSearchParams({ invite: token, redirect: invitationPath(token) });
    router.push(`/sign-in?${params.toString()}`);
    router.refresh();
  }

  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={() => void switchAccount()}
        disabled={pending}
        className="min-h-11 rounded-md bg-foreground px-4 py-2 text-sm font-semibold text-background transition-opacity disabled:opacity-60"
      >
        {pending ? "Signing out…" : "Sign out and use the invited address"}
      </button>
      {failure ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {failure === "still-signed-in"
            ? "Could not sign you out. You are still signed in. Try again."
            : "Could not sign you out. Try again."}
        </p>
      ) : null}
    </div>
  );
}
