"use client";

import { describeRequestFailure } from "@/lib/http/request-failure";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Globe, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBrowserOrigin } from "@/lib/ui/use-browser-origin";
import { ReplacePublicLinkButton } from "@/components/ui/replace-public-link-button";

export function RtpPublicShareControls({
  rtpCycleId,
  initialEnabled,
  initialToken,
  canWrite,
}: {
  rtpCycleId: string;
  initialEnabled: boolean;
  initialToken: string | null;
  /** plans.write, as the share route checks. A read-only member keeps the link to a published page. */
  canWrite: boolean;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [token, setToken] = useState(initialToken);
  // A new key clears "Link replaced", which was about the page before the switch.
  const [switches, setSwitches] = useState(0);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const publicPath = token ? `/plan/${token}` : null;
  const origin = useBrowserOrigin();
  const publicUrl = publicPath ? `${origin}${publicPath}` : null;
  // The two public surfaces the same token opens. Both are emitted here because
  // this component is the ONLY producer of a public plan URL in the product —
  // a page nothing links to is a page nobody can reach, however complete it is.
  const documentPath = token ? `/plan/${token}/document` : null;

  async function toggle(next: boolean) {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/rtp-cycles/${rtpCycleId}/public-share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const payload = (await response.json()) as { error?: string; enabled?: boolean; token?: string | null };
      if (!response.ok) throw new Error(payload.error || "Failed to update public sharing");
      setEnabled(Boolean(payload.enabled));
      if (payload.token) setToken(payload.token);
      setSwitches((count) => count + 1);
      router.refresh();
    } catch (toggleError) {
      setError(describeRequestFailure(toggleError, "update public sharing"));
    } finally {
      setSaving(false);
    }
  }

  async function copy() {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't copy. Select and copy the link manually.");
    }
  }

  // Nothing to change and nothing published: a viewer has no use for the card.
  if (!canWrite && !enabled) return null;

  return (
    <div className="rounded-[0.5rem] border border-border/70 bg-background/60 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <Globe className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div>
            <h2 className="min-w-0 break-words [overflow-wrap:anywhere] text-sm font-semibold text-foreground">Public project priorities</h2>
            {canWrite ? (
              <p className="text-xs text-muted-foreground">
                Publish a read-only page showing the prioritized portfolio and the reasons behind it, to share with the community.
              </p>
            ) : null}
          </div>
        </div>
        {canWrite ? (
          <Button
            type="button"
            size="sm"
            variant={enabled ? "outline" : "default"}
            onClick={() => void toggle(!enabled)}
            disabled={saving}
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {enabled ? "Unpublish" : "Publish public view"}
          </Button>
        ) : null}
      </div>

      {/* One row for both states, so Replace link keeps its place and its
          "Link replaced" note when the page turns out to be unpublished. */}
      {publicUrl && (enabled || canWrite) ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded border border-border bg-muted/30 px-3 py-2">
          {enabled ? (
            <>
              <a
                href={publicPath ?? "#"}
                target="_blank"
                rel="noopener noreferrer"
                className="min-w-0 flex-[1_1_14rem] [overflow-wrap:anywhere] text-xs text-foreground underline-offset-2 hover:underline"
              >
                {publicUrl}
              </a>
              <button
                type="button"
                onClick={() => void copy()}
                className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "Copied" : "Copy link"}
              </button>
            </>
          ) : (
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">Publishing again uses the same link.</p>
          )}
          {canWrite && token ? (
            <ReplacePublicLinkButton
              key={switches}
              endpoint={`/api/rtp-cycles/${rtpCycleId}/share-token`}
              currentToken={token}
              onReplaced={(next) => {
                setToken(next.token);
                setEnabled(next.enabled);
                router.refresh();
              }}
              onError={setError}
            />
          ) : null}
          {enabled && documentPath ? (
            <a
              href={documentPath}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              Open the draft document
            </a>
          ) : null}
        </div>
      ) : null}

      {error ? <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-300">{error}</p> : null}
    </div>
  );
}
