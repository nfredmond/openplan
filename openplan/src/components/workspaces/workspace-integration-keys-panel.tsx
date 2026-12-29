"use client";

import { useRecordDay } from "@/components/workspaces/workspace-time-zone-context";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";

/**
 * Guided setup for the external services OpenPlan calls — one row per
 * registered provider, rendered entirely from the API payload
 * (`/api/workspaces/integration-keys`, backed by the registry in
 * src/lib/integrations/providers.ts) so adding a provider needs no UI change.
 *
 * Honesty rules inherited from the subsystem:
 *   - A key is stored only after the server probes it live. A probe refusal
 *     (422) is shown verbatim and nothing is saved — the panel never claims a
 *     key works when the provider just said otherwise.
 *   - When the deployment cannot encrypt (no OPENPLAN_INTEGRATION_KEY_SECRET),
 *     the paste input is withheld and the panel says exactly why, instead of
 *     offering a save that would fail.
 *   - Providers whose keys cannot take effect at runtime (build-time browser
 *     tokens) get no input at all — only env instructions and a live check of
 *     the key this deployment is actually using.
 */

type StoredKeyMeta = {
  keyLast4: string;
  updatedAt: string | null;
  /**
   * Whether the stored ciphertext still decrypts under the deployment's
   * CURRENT secret. False after an OPENPLAN_INTEGRATION_KEY_SECRET rotation —
   * the row exists but requests are falling back to the deployment env key,
   * and the panel must say so instead of claiming workspace-key billing.
   */
  decryptable?: boolean;
};

type ProviderStatus = {
  id: string;
  label: string;
  purpose: string;
  keySignupUrl: string;
  envVar: string;
  workspaceConfigurable: boolean;
  workspaceConfigurableNote?: string;
  envKeyPresent: boolean;
  storedKey: StoredKeyMeta | null;
};

type RowMessage = {
  tone: "notice" | "error";
  text: string;
};

type WorkspaceIntegrationKeysPanelProps = {
  workspaceId: string;
  /** Only owners and admins may manage keys; the API enforces this too. */
  canManage: boolean;
  /**
   * Render only these provider rows. The dashboard uses this to hoist the
   * Anthropic row into the first-run checklist's AI step while no AI key
   * resolves, and to render the remaining providers in the main panel — each
   * provider row is still mounted exactly once. Omit for all providers.
   */
  providerIds?: string[];
  /**
   * True when this panel is mounted INSIDE another card — today, the first-run
   * checklist's AI step, filtered to the Anthropic row. It then drops its own
   * border, radius, padding and heading and renders as the step's content.
   *
   * Same reason as `WorkspaceGeographyPanel`: shell › checklist card › step
   * card › this panel is four frames deep, and the step already supplies the
   * heading and the state sentence. The frame is REMOVED, never swapped for a
   * background tint — a tint still reads as a box to a person while vanishing
   * from the browser nesting audit.
   */
  embedded?: boolean;
};

export function WorkspaceIntegrationKeysPanel({
  workspaceId,
  canManage,
  providerIds,
  embedded = false,
}: WorkspaceIntegrationKeysPanelProps) {
  const day = useRecordDay();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [storageAvailable, setStorageAvailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [working, setWorking] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, RowMessage | null>>({});

  const setMessage = useCallback((providerId: string, message: RowMessage | null) => {
    setMessages((current) => ({ ...current, [providerId]: message }));
  }, []);

  const load = useCallback(async () => {
    if (!canManage || !workspaceId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(
        `/api/workspaces/integration-keys?workspaceId=${encodeURIComponent(workspaceId)}`,
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Failed to load integration keys");
      setProviders(Array.isArray(body.providers) ? (body.providers as ProviderStatus[]) : []);
      setStorageAvailable(body.storageAvailable === true);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Failed to load integration keys");
    } finally {
      setLoading(false);
    }
  }, [workspaceId, canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveKey(provider: ProviderStatus, e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const key = (keyInputs[provider.id] ?? "").trim();
    if (!key) return;
    setWorking(provider.id);
    setMessage(provider.id, null);
    try {
      const res = await fetch("/api/workspaces/integration-keys", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId, provider: provider.id, key }),
      });
      const body = await res.json().catch(() => ({}));
      // A 422 means the live probe refused the key and the server did NOT
      // store it; the server's refusal copy is shown verbatim.
      if (!res.ok) throw new Error(body.error ?? "Could not save the key");
      const stored = (body.storedKey ?? null) as StoredKeyMeta | null;
      setProviders((current) =>
        current.map((row) => (row.id === provider.id ? { ...row, storedKey: stored } : row)),
      );
      setKeyInputs((current) => ({ ...current, [provider.id]: "" }));
      setMessage(provider.id, {
        tone: "notice",
        text: typeof body.detail === "string" ? body.detail : "Key verified and saved.",
      });
    } catch (saveError) {
      setMessage(provider.id, {
        tone: "error",
        text: saveError instanceof Error ? saveError.message : "Could not save the key",
      });
    } finally {
      setWorking(null);
    }
  }

  async function removeKey(provider: ProviderStatus) {
    const fallback = provider.envKeyPresent
      ? `OpenPlan will fall back to this deployment's ${provider.envVar}.`
      : `This deployment has no ${provider.envVar} either, so these features become unavailable or degraded.`;
    const confirmed = await confirm({
      headline: "Integration key removal",
      prompt: `Remove the workspace ${provider.label} key?`,
      consequence: fallback,
      confirmLabel: "Remove this key",
    });
    if (!confirmed) return;
    setWorking(provider.id);
    setMessage(provider.id, null);
    try {
      const res = await fetch("/api/workspaces/integration-keys", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId, provider: provider.id }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not remove the key");
      setProviders((current) =>
        current.map((row) => (row.id === provider.id ? { ...row, storedKey: null } : row)),
      );
      setMessage(provider.id, { tone: "notice", text: `Workspace key removed. ${fallback}` });
    } catch (removeError) {
      setMessage(provider.id, {
        tone: "error",
        text: removeError instanceof Error ? removeError.message : "Could not remove the key",
      });
    } finally {
      setWorking(null);
    }
  }

  async function validateDeploymentKey(provider: ProviderStatus) {
    setWorking(provider.id);
    setMessage(provider.id, null);
    try {
      const res = await fetch("/api/workspaces/integration-keys/validate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId, provider: provider.id }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not check the key");
      const sourceLabel =
        body.source === "workspace"
          ? "workspace key"
          : body.source === "env"
            ? "deployment env key"
            : "no key configured";
      const detail =
        typeof body.detail === "string"
          ? body.detail
          : body.ok
            ? "The key works."
            : "The key check failed.";
      setMessage(provider.id, {
        tone: body.ok ? "notice" : "error",
        text: `${detail} (${sourceLabel})`,
      });
    } catch (validateError) {
      setMessage(provider.id, {
        tone: "error",
        text: validateError instanceof Error ? validateError.message : "Could not check the key",
      });
    } finally {
      setWorking(null);
    }
  }

  if (!canManage) return null;

  // The API always answers with every registered provider; the filter is
  // presentational, so a filtered mount and an unfiltered one can never
  // disagree about a provider's state.
  const visibleProviders = providerIds
    ? providers.filter((provider) => providerIds.includes(provider.id))
    : providers;

  const configuredCount = visibleProviders.filter(
    (provider) => provider.storedKey !== null || provider.envKeyPresent,
  ).length;

  function statusLine(provider: ProviderStatus) {
    if (provider.storedKey) {
      // Rotation honesty: the row exists but no longer decrypts under the
      // deployment's current secret, so the workspace key is NOT in effect.
      if (provider.storedKey.decryptable === false) {
        return (
          <div className="mt-2 text-sm text-amber-800 dark:text-amber-200" role="status">
            {/* The planner sentence leads; the server-side detail follows,
                addressed to whoever operates the deployment, with the exact
                names in copyable code blocks. */}
            <p>
              <span className="font-medium">
                Stored workspace key ••••{provider.storedKey.keyLast4} can no longer be read
              </span>{". "}
              The key this workspace saved is no longer usable, through no action of yours.
            </p>
            <p className="mt-1">
              {provider.envKeyPresent ? (
                <>
                  Requests are using this deployment&apos;s own key instead, so these features
                  keep working. Re-enter the workspace key below to restore it.
                </>
              ) : (
                <>
                  This deployment has no key of its own for this either, so these features are
                  unavailable or degraded until the key is re-entered below.
                </>
              )}
            </p>
            <p className="mt-1 text-xs">
              For whoever operates this deployment: the server setting{" "}
              <code className="rounded bg-secondary px-1 py-0.5 text-xs">
                OPENPLAN_INTEGRATION_KEY_SECRET
              </code>{" "}
              has changed since this key was saved
              {provider.envKeyPresent ? (
                <>
                  , and requests currently fall back to{" "}
                  <code className="rounded bg-secondary px-1 py-0.5 text-xs">{provider.envVar}</code>.
                </>
              ) : (
                <>
                  , and no{" "}
                  <code className="rounded bg-secondary px-1 py-0.5 text-xs">{provider.envVar}</code>{" "}
                  is set to fall back to.
                </>
              )}
            </p>
          </div>
        );
      }
      const saved = provider.storedKey.updatedAt
        ? ` · saved ${day(provider.storedKey.updatedAt)}`
        : "";
      return (
        <p className="mt-2 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">
            Workspace key ••••{provider.storedKey.keyLast4}
          </span>
          {saved}
        </p>
      );
    }
    if (provider.envKeyPresent) {
      return (
        <p className="mt-2 text-sm text-muted-foreground">
          Ready: running on a key set up by whoever operates this deployment (
          <code className="rounded bg-secondary px-1 py-0.5 text-xs">{provider.envVar}</code>)
        </p>
      );
    }
    return (
      <p className="mt-2 text-sm text-amber-800 dark:text-amber-200">
        Not configured: {provider.label} features will be unavailable or degraded. Whoever
        operates this deployment can set it up{provider.workspaceConfigurable && storageAvailable ? ", or paste a workspace key below" : ""}.
      </p>
    );
  }

  return (
    <section
      className={embedded ? undefined : "rounded-xl border border-border/70 p-5"}
      aria-label="Integration keys"
    >
      {embedded ? null : (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">Integration keys</h2>
            <p className="text-xs text-muted-foreground">
              {loading || visibleProviders.length === 0
                ? ""
                : `${configuredCount} of ${visibleProviders.length} configured`}
            </p>
          </div>

          <p className="mt-1 text-xs text-muted-foreground">
            The outside services OpenPlan calls. Each one runs on a key this deployment already
            holds or, where the service allows it, on a key your agency adds here.
          </p>
        </>
      )}

      {loading ? (
        <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
      ) : error ? (
        <p className="mt-3 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : visibleProviders.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          No integration providers are registered for this deployment.
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-border/60">
          {visibleProviders.map((provider) => {
            const message = messages[provider.id] ?? null;
            return (
              <li key={provider.id} className="py-4 first:pt-2 last:pb-0">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-sm font-medium text-foreground">{provider.label}</h3>
                  <a
                    href={provider.keySignupUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  >
                    Where to get a key
                  </a>
                </div>

                <p className="mt-1 text-xs text-muted-foreground">{provider.purpose}</p>

                {statusLine(provider)}

                {/* Your-key-your-spend disclosure: with a stored workspace key,
                    the workspace's own provider account carries the AI usage —
                    staff features AND the public engagement portal (visitor
                    translation runs on the same key). Suppressed when the key
                    no longer decrypts, because then it is not what's billed. */}
                {provider.id === "anthropic" &&
                provider.storedKey &&
                provider.storedKey.decryptable !== false ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    AI usage from this workspace, including its public engagement portal, bills
                    this workspace&apos;s own Anthropic account.
                  </p>
                ) : null}

                {provider.workspaceConfigurable ? (
                  storageAvailable ? (
                    <form
                      className="mt-3 flex flex-wrap items-end gap-2"
                      onSubmit={(e) => void saveKey(provider, e)}
                    >
                      <div className="min-w-56 flex-1 space-y-1">
                        <label
                          htmlFor={`integration-key-${provider.id}`}
                          className="text-xs font-medium text-muted-foreground"
                        >
                          {provider.storedKey ? "Replace workspace key" : "Workspace key"}
                        </label>
                        <Input
                          id={`integration-key-${provider.id}`}
                          type="password"
                          autoComplete="off"
                          placeholder="Paste an API key"
                          value={keyInputs[provider.id] ?? ""}
                          onChange={(e) =>
                            setKeyInputs((current) => ({
                              ...current,
                              [provider.id]: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <Button
                        type="submit"
                        disabled={working !== null || !(keyInputs[provider.id] ?? "").trim()}
                      >
                        {working === provider.id ? "Validating…" : "Validate & save"}
                      </Button>
                      {provider.storedKey ? (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={working !== null}
                          onClick={() => void removeKey(provider)}
                        >
                          Remove
                        </Button>
                      ) : null}
                    </form>
                  ) : (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Per-workspace keys are unavailable on this deployment: its operator has not
                      set{" "}
                      <code className="rounded bg-secondary px-1 py-0.5">
                        OPENPLAN_INTEGRATION_KEY_SECRET
                      </code>
                      . Until that is configured, set{" "}
                      <code className="rounded bg-secondary px-1 py-0.5">{provider.envVar}</code> as a
                      deployment environment variable instead.
                    </p>
                  )
                ) : (
                  <div className="mt-2">
                    {provider.workspaceConfigurableNote ? (
                      <p className="text-xs text-muted-foreground">
                        {provider.workspaceConfigurableNote}
                      </p>
                    ) : null}
                    <p className="mt-1 text-xs text-muted-foreground">
                      Deployment environment variable:{" "}
                      <code className="rounded bg-secondary px-1 py-0.5">{provider.envVar}</code>
                    </p>
                    <div className="mt-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={working !== null}
                        onClick={() => void validateDeploymentKey(provider)}
                      >
                        {working === provider.id ? "Checking…" : "Validate deployment key"}
                      </Button>
                    </div>
                  </div>
                )}

                {message ? (
                  message.tone === "error" ? (
                    <p className="mt-2 text-sm text-destructive" role="alert">
                      {message.text}
                    </p>
                  ) : (
                    <p className="mt-2 text-sm text-muted-foreground">{message.text}</p>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {confirmDialog}
    </section>
  );
}
