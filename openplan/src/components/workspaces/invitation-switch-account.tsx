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
  const [failed, setFailed] = useState(false);

  async function switchAccount() {
    setPending(true);
    setFailed(false);

    let signedOut = false;
    try {
      const { error } = await createClient().auth.signOut({ scope: "local" });
      signedOut = !error;
    } catch {
      signedOut = false;
    }
    if (!signedOut) {
      setFailed(true);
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
      {failed ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          Could not sign you out. You are still signed in. Try again.
        </p>
      ) : null}
    </div>
  );
}
