"use client";

import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { describeRequestFailure } from "@/lib/http/request-failure";

/**
 * Replace a page's public link after one confirmation. The old link stops
 * working, and the page stays as published or unpublished as it was.
 */
export function ReplacePublicLinkButton({
  endpoint,
  currentToken,
  onReplaced,
  onError,
}: {
  /** The share-token route for the plan or fund. */
  endpoint: string;
  /** The link on the page now. Only this one is replaced, so a link a colleague just made is not undone. */
  currentToken: string;
  /** The new link, and whether the page is public now. */
  onReplaced: (next: { token: string; enabled: boolean }) => void;
  onError: (message: string | null) => void;
}) {
  const { confirm, confirmDialog } = useConfirmDialog();
  const [replacing, setReplacing] = useState(false);
  const [replaced, setReplaced] = useState(false);

  async function replace() {
    const confirmed = await confirm({
      headline: "Replace link",
      consequence: "The current link will stop working. Replace it?",
      confirmLabel: "Replace link",
      cancelLabel: "Keep the current link",
      tone: "caution",
    });
    if (!confirmed) return;

    setReplacing(true);
    setReplaced(false);
    onError(null);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentToken }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        details?: string;
        token?: string;
        enabled?: boolean;
      };
      if (response.status === 409 && payload.token) {
        onReplaced({ token: payload.token, enabled: Boolean(payload.enabled) });
        onError(payload.error ?? "Someone else replaced this link.");
        return;
      }
      if (!response.ok || !payload.token) {
        throw new Error(payload.details || payload.error || "The link was not replaced. Try again.");
      }
      onReplaced({ token: payload.token, enabled: Boolean(payload.enabled) });
      setReplaced(true);
    } catch (error) {
      onError(describeRequestFailure(error, "replace the link"));
    } finally {
      setReplacing(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void replace()}
        disabled={replacing}
        className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      >
        {replacing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
        {replacing ? "Replacing" : "Replace link"}
      </button>
      {replaced ? (
        <span role="status" className="text-xs text-muted-foreground">
          Link replaced
        </span>
      ) : null}
      {confirmDialog}
    </>
  );
}
