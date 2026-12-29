"use client";

import { inWords } from "@/lib/text/words";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChatReviewCancelled, advanceRetainedChatProgress, type RetainedChatProgress } from "@/lib/assistant/chat-stream";
import type { AssistantChatAcceptedGrantV1 } from "@/lib/assistant/provider-chat-task";
import type { ChatIntentReview } from "@/lib/assistant/provider-chat-intents";
import { Button } from "@/components/ui/button";

type Option = { id: string; selection: Pick<AssistantChatAcceptedGrantV1["selection"], "modelId" | "endpoint" | "authMode"> };
type OtherProject = { id: string; name: string; workspace_id: string };
// One request can cover 25 projects, counting the one this page is about.
const MAX_PROJECTS = 25;
type Prepared = { canonical: string; digest: string; turnId: string };
type IntentStatus = { intentId: string; state: string; executionState: string; receiptState: string; originalApprovalId: string | null; recoveryHref: string };
const chatUrl = "/api/assistant/providers/chat";
async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json();
  if (!response.ok || body.error) throw new Error(body.error ?? "Saved API chat is unavailable. Check its retained status.");
  return body as T;
}
const post = <T,>(url: string, body: unknown) => json<T>(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export function ProviderChatPanel({ workspaceId, projectId, onReview }: { workspaceId: string; projectId: string | null; onReview: (review: ChatIntentReview) => Promise<void> }) {
  const [opened, setOpened] = useState(false), [options, setOptions] = useState<Option[]>([]), [selected, setSelected] = useState("");
  const [question, setQuestion] = useState(""), [otherIds, setOtherIds] = useState<string[]>([]), [includeIndex, setIncludeIndex] = useState(false);
  const [prepared, setPrepared] = useState<Prepared | null>(null), [acknowledged, setAcknowledged] = useState(false);
  const [active, setActive] = useState<string | null>(null), [view, setView] = useState<RetainedChatProgress | null>(null);
  const [history, setHistory] = useState<Array<{ id: string; state: string }>>([]), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [readTurns, setReadTurns] = useState<Array<{ id: string; state: string; workspaceId: string }>>([]);
  const [statuses, setStatuses] = useState<Record<string, IntentStatus>>({}), [uncertain, setUncertain] = useState<Record<string, boolean>>({});
  const [repeatAcknowledged, setRepeatAcknowledged] = useState<Record<string, boolean>>({});
  // Reads run when the drawer mounts this panel and again each time it opens.
  const [readAttempt, setReadAttempt] = useState(0), [reloading, setReloading] = useState(false), [loadFailed, setLoadFailed] = useState(false);
  const [otherProjects, setOtherProjects] = useState<OtherProject[]>([]), [projectsFailed, setProjectsFailed] = useState(false);
  const repeatRequests = useRef<Record<string, string>>({});
  const retainedCursor = useRef<{ turnId: string; sequence: number } | null>(null);
  const reading = useRef(false);
  const selectedTurn = useRef<string | null>(null), retainedView = useRef<RetainedChatProgress | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const [cancelledReviewFocus, setCancelledReviewFocus] = useState<{ control: HTMLButtonElement; turnId: string | null } | null>(null);
  // Keep cancellation focus in the retained parent while reads disable review.
  // Restore the original control after React commits its enabled state.
  useEffect(() => {
    const target = cancelledReviewFocus;
    if (busy) {
      if (target && selectedTurn.current === target.turnId && panelRef.current?.isConnected) panelRef.current.focus();
      return;
    }
    if (target) setCancelledReviewFocus(null);
    if (target?.control.isConnected && !target.control.disabled && selectedTurn.current === target.turnId) target.control.focus();
  }, [busy, cancelledReviewFocus]);
  // Retain summaries from actual reads separately so a late history listing
  // cannot replace their newer states or remove a newly selected retained ID.
  const rememberRead = useCallback((turnId: string, state: string) => {
    setReadTurns(old => [...old.filter(t => t.id !== turnId), { id: turnId, state, workspaceId }]);
  }, [workspaceId]);
  function chooseTurn(turnId: string | null) {
    if (selectedTurn.current !== turnId) { retainedCursor.current = null; retainedView.current = null; setView(null); }
    selectedTurn.current = turnId; setActive(turnId);
  }
  const refresh = useCallback(async (turnId: string) => {
    if (reading.current) return;
    reading.current = true;
    try {
      // Always GET. Remounting, polling and reconnecting cannot restart generation.
      const afterSequence = retainedCursor.current?.turnId === turnId ? retainedCursor.current.sequence : 0;
      const next = await json<RetainedChatProgress>(`${chatUrl}?turnId=${turnId}&afterSequence=${afterSequence}`);
      if (selectedTurn.current !== turnId) return;
      if (next.turnId !== turnId) throw new Error("Retained chat response identity changed.");
      const merged = advanceRetainedChatProgress(retainedView.current?.turnId === turnId ? retainedView.current : null, next);
      retainedView.current = merged; setView(merged);
      rememberRead(turnId, merged.state);
      retainedCursor.current = next.released ? { turnId, sequence: next.cursor } : null;
      if (!next.released) { setPrepared(null); setAcknowledged(false); }
    } catch (reason) {
      if (selectedTurn.current !== turnId) return;
      const withheld = { turnId, released: false, state: "unavailable", cursor: 0, recoveryHref: `/assistant-activity?workspaceId=${workspaceId}` };
      retainedView.current = withheld; setView(withheld);
      rememberRead(turnId, withheld.state);
      retainedCursor.current = null;
      setPrepared(null); setAcknowledged(false);
      setError(reason instanceof Error ? reason.message : "Retained chat could not be read.");
    } finally { reading.current = false; }
  }, [workspaceId, rememberRead]);
  useEffect(() => {
    let current = true;
    void Promise.allSettled([json<{ options: Option[] }>(`${chatUrl}?operation=options&workspaceId=${workspaceId}`),
      json<{ turns: Array<{ id: string; state: string }> }>(`${chatUrl}?operation=history&workspaceId=${workspaceId}`)])
      .then(([available, saved]) => {
        if (!current) return;
        // A failed read is not an empty list. Keep what was already shown and say so.
        const nextOptions = available.status === "fulfilled" && Array.isArray(available.value.options) ? available.value.options : null;
        const nextTurns = saved.status === "fulfilled" && Array.isArray(saved.value.turns) ? saved.value.turns : null;
        if (nextOptions) setOptions(nextOptions);
        if (nextTurns) setHistory(nextTurns);
        setLoadFailed(!nextOptions || !nextTurns); setReloading(false);
      });
    return () => { current = false; };
  }, [readAttempt, workspaceId]);
  const canAsk = options.length > 0;
  useEffect(() => {
    if (!opened || !canAsk) return;
    let current = true;
    void json<{ projects: OtherProject[] }>("/api/projects")
      .then(({ projects }) => {
        const others = projects.filter(p => p.workspace_id === workspaceId && p.id !== projectId);
        if (!current) return;
        setOtherProjects(others); setProjectsFailed(false);
        // A project the planner can no longer see must not stay chosen out of sight.
        setOtherIds(old => old.filter(id => others.some(p => p.id === id)));
      })
      .catch(() => { if (current) setProjectsFailed(true); });
    return () => { current = false; };
  }, [opened, canAsk, readAttempt, workspaceId, projectId]);
  useEffect(() => {
    if (!active || !opened) return;
    let stopped = false, timer: ReturnType<typeof setTimeout>;
    const read = async () => { if (stopped) return; await refresh(active); if (!stopped) timer = setTimeout(() => { void read(); }, 2000); };
    void read(); return () => { stopped = true; clearTimeout(timer); };
  }, [active, opened, refresh]);
  function invalidate() { setPrepared(null); setAcknowledged(false); }
  async function prepare() {
    setBusy(true); setError(null); invalidate();
    try {
      const ids = [projectId, ...otherIds].filter((id): id is string => Boolean(id));
      const response = await post<Prepared>(chatUrl, { operation: "prepare", input: { prepareRequestId: crypto.randomUUID(), acceptanceRequestId: crypto.randomUUID(), turnRequestId: crypto.randomUUID(),
        capabilityRecordId: selected, question, scope: { target: { kind: projectId ? "project" : "workspace", id: projectId, workspaceId },
          selectedProjectIds: [...new Set(ids)].sort(), includeWorkspaceIndex: includeIndex } } });
      if (!response.canonical || !response.digest) throw new Error("The disclosure preview was withheld.");
      setPrepared(response);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Disclosure preparation failed."); }
    finally { setBusy(false); }
  }
  async function accept() {
    if (!prepared || !acknowledged) return;
    const grant = JSON.parse(prepared.canonical) as AssistantChatAcceptedGrantV1;
    setBusy(true); setError(null);
    try {
      await post(chatUrl, { operation: "accept", turnId: prepared.turnId, digest: prepared.digest, acceptanceRequestId: grant.acceptanceRequestId });
      chooseTurn(prepared.turnId); setAcknowledged(false);
      // This explicit click starts the turn once. No catch/reconnect retries POST.
      await post(chatUrl, { operation: "drive", turnId: prepared.turnId });
    } catch { setError("The reply was lost or refused. Read the retained turn before requesting new work. Possible provider usage remains unknown."); chooseTurn(prepared.turnId); }
    finally { setBusy(false); await refresh(prepared.turnId); }
  }
  async function checkIntent(intentId: string) {
    try {
      // review=true includes a fresh authorized body read. Minimal owner status
      // alone cannot restore review after a disclosure or issuance uncertainty.
      const response = await json<{ status: IntentStatus; review: ChatIntentReview | null }>(`${chatUrl}/intents?intentId=${intentId}&review=true`);
      const status = response.status;
      if (status.intentId !== intentId) throw new Error("Intent status identity changed.");
      setStatuses(old => ({ ...old, [intentId]: status }));
      const unbound = Boolean(response.review && response.review.intentId === intentId && status.state === "proposed" &&
        status.originalApprovalId === null && status.executionState === "not_requested");
      setUncertain(old => ({ ...old, [intentId]: !unbound }));
    }
    catch { setUncertain(old => ({ ...old, [intentId]: true })); setError("Checking the original approval is unavailable. No replacement approval or execution is offered."); }
  }
  async function reviewIntent(intentId: string, control: HTMLButtonElement) {
    const turnId = selectedTurn.current;
    setBusy(true); setError(null);
    try {
      const response = await json<{ review: ChatIntentReview | null; status: IntentStatus }>(`${chatUrl}/intents?intentId=${intentId}&review=true`);
      setStatuses(old => ({ ...old, [intentId]: response.status }));
      if (!response.review || response.review.intentId !== intentId || response.status.intentId !== intentId || response.status.state !== "proposed" || response.status.originalApprovalId !== null || response.status.executionState !== "not_requested") return;
      await onReview(response.review);
    } catch (reason) {
      if (reason instanceof ChatReviewCancelled) {
        setCancelledReviewFocus({ control, turnId });
      } else {
        setUncertain(old => ({ ...old, [intentId]: true }));
        setError(reason instanceof Error ? reason.message : "Check the original approval and result.");
      }
    } finally { await checkIntent(intentId); if (active) await refresh(active); setBusy(false); }
  }
  async function reconcile(intentId: string) {
    setBusy(true);
    try { await post(`${chatUrl}/intents`, { operation: "reconcile", intentId }); }
    catch { setUncertain(old => ({ ...old, [intentId]: true })); setError("The original result remains uncertain. Use approved-submittal recovery."); }
    finally { setBusy(false); await checkIntent(intentId); }
  }
  const grant = prepared ? JSON.parse(prepared.canonical) as AssistantChatAcceptedGrantV1 : null;
  const retainedTurns = new Map(history.map(t => [t.id, t]));
  for (const turn of readTurns) if (turn.workspaceId === workspaceId) retainedTurns.set(turn.id, turn);
  if (active && !retainedTurns.has(active)) retainedTurns.set(active, { id: active, state: "not read yet" });
  const hasContent = canAsk || retainedTurns.size > 0;
  // Nothing to use and nothing saved, so there is nothing to show.
  if (!opened && !hasContent && !loadFailed) return null;
  function toggle() { if (!opened) setReadAttempt(n => n + 1); setOpened(v => !v); }
  const projectLimitReached = otherIds.length + (projectId ? 1 : 0) >= MAX_PROJECTS;
  return <section ref={panelRef} tabIndex={-1} aria-label="Saved API Planner Agent chat" className="min-w-0 rounded-lg border border-border bg-background p-3 text-sm text-foreground">
    {opened || hasContent ? <Button type="button" variant="outline" className="h-auto min-h-10 w-full whitespace-normal" aria-expanded={opened} onClick={toggle}>Ask with a saved API</Button> : null}
    {loadFailed ? <div className={opened || hasContent ? "mt-3 space-y-2" : "space-y-2"}>
      <p role="alert">Saved API chats could not be loaded.</p>
      <Button type="button" variant="outline" size="sm" disabled={reloading} onClick={() => { setReloading(true); setReadAttempt(n => n + 1); }}>{reloading ? "Loading…" : "Try again"}</Button>
    </div> : null}
    {opened ? <div className="mt-3 min-w-0 space-y-3">
      {error ? <p role="alert">{error}</p> : null}
      {!canAsk && !loadFailed ? <p role="status">No saved API is ready for new questions.</p> : null}
      {canAsk ? <>
      <label className="block">Saved API and model<select aria-label="Saved API and model" value={selected} disabled={busy} className="block w-full border border-border bg-background text-foreground" onChange={e => { setSelected(e.target.value); invalidate(); }}>
        <option value="">Choose a saved API and model</option>{options.map(o => <option key={o.id} value={o.id}>{o.selection.modelId} · {o.selection.endpoint} · {o.selection.authMode}</option>)}</select></label>
      {projectsFailed ? <p role="alert">Your other projects could not be loaded. Close and reopen this box to try again.</p> : null}
      {otherProjects.length ? <details><summary className="cursor-pointer">{projectId ? "Include other projects" : "Include projects"}{otherIds.length ? ` (${otherIds.length} selected)` : ""}</summary>
        <div role="group" aria-label={projectId ? "Include other projects" : "Include projects"} className="mt-2 max-h-48 space-y-2 overflow-y-auto">
          {otherProjects.map(p => { const chosen = otherIds.includes(p.id); return <label key={p.id} className="flex gap-2 break-words"><input type="checkbox" checked={chosen} disabled={busy || (!chosen && projectLimitReached)}
            onChange={e => { const add = e.target.checked; setOtherIds(old => add ? [...old, p.id] : old.filter(id => id !== p.id)); invalidate(); }} />{p.name}</label>; })}
        </div>
        {projectLimitReached ? <p role="status" className="mt-2">{MAX_PROJECTS} projects is the most one question can cover.</p> : null}
      </details> : null}
      <label className="flex gap-2"><input type="checkbox" checked={includeIndex} disabled={busy} onChange={e => { setIncludeIndex(e.target.checked); invalidate(); }} />Include the project list (up to 25 names and statuses)</label>
      <label className="block">Saved API chat question<textarea aria-label="Saved API chat question" className="block w-full border border-border bg-background text-foreground" maxLength={2000} value={question} disabled={busy} onChange={e => { setQuestion(e.target.value); invalidate(); }} /></label>
      <button type="button" disabled={busy || !selected || !question.trim()} onClick={() => { void prepare(); }}>Preview exact disclosure</button>
      </> : null}
      {prepared && grant ? <div aria-label="Exact API chat disclosure" className="space-y-2 border border-border p-2">
        <p>Destination: {grant.selection.endpoint}. Model: {grant.selection.modelId}. Authentication: {grant.selection.authMode}.</p>
        <p>Saved connection {grant.selection.connectionId}, revision {grant.selection.revisionId}. Credential source: {grant.selection.credentialSource.kind}.</p>
        <p>Executing installation {grant.selection.execution.installationId}, pool {grant.selection.execution.poolId}, configuration {grant.selection.execution.poolConfigurationRevision}.</p>
        <p>Cost: unknown. {grant.selection.costDisclosure.reason} A reservation is not a bill. Missing usage stays unknown.</p>
        <p>Disclosed classes: {grant.scope.dataClasses.join(", ")}. History: none. Expires: {grant.expiresAt}.</p>
        <p>Maximum: six model invocations, 2,000 output tokens each, 12 tool calls. This profile cannot approve business actions.</p>
        <p className="whitespace-pre-wrap break-words">Question: {grant.packet.question}</p>
        {grant.packet.initialEnvelopes.map(e => <div key={e.envelopeId}><p>Captured {e.capturedAt}: {e.dataClass}</p><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words">{e.canonicalProjectedContent}</pre></div>)}
        <details><summary>Complete disclosure record</summary><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words">{prepared.canonical}</pre><p className="break-all">Accepted digest: {prepared.digest}</p></details>
        <label className="flex gap-2"><input type="checkbox" checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} />I accept this exact disclosure and possible unknown provider charges for this selected API/model and installation.</label>
        <button type="button" disabled={busy || !acknowledged} onClick={() => { void accept(); }}>Accept disclosure and start once</button>
      </div> : null}
      {retainedTurns.size ? <label className="block">Saved chats<select aria-label="Saved chats" value={active ?? ""} onChange={e => { chooseTurn(e.target.value || null); invalidate(); }} className="block w-full border border-border bg-background text-foreground"><option value="">Choose a saved chat</option>{[...retainedTurns.values()].map(t => <option key={t.id} value={t.id}>{t.id} · {inWords(t.state)}</option>)}</select></label> : null}
      {view ? <div aria-live="polite" className="space-y-2"><p>Status: {inWords(view.state)}. {view.complete ? "Checked completion retained." : "No complete answer is confirmed."}</p>
        {view.released && view.state === "accepted" && active ? <button type="button" disabled={busy} onClick={() => { setBusy(true); void post(chatUrl, { operation: "drive", turnId: active }).catch(() => setError("Start outcome is uncertain. Read retained status.")).finally(() => setBusy(false)); }}>Start this accepted turn once</button> : null}
        {active ? <button type="button" onClick={() => { void post(chatUrl, { operation: "cancel", turnId: active }).then(() => refresh(active)).catch(() => setError("Cancellation could not be confirmed. Read retained status.")); }}>Cancel further work</button> : null}
        {view.released ? <>
          <p>Reserved model invocations: {view.modelSteps}. Provider-reported output tokens: {view.usageUnknown ? "unknown for at least one step" : view.reportedOutputTokens}. Actual bill: unverified.</p>
          <p>Checked provider responses: {view.checkedResponses ?? 0}. Reservations without a checked response: {view.unconfirmedReservations ?? 0}.</p>
          {view.texts?.map(t => <p key={t.stepId} className="whitespace-pre-wrap break-words">{t.text}</p>)}
          {view.state === "running" ? <p className="whitespace-pre-wrap break-words" aria-label="Partial streamed answer">{view.events?.filter(e => e.kind === "text_delta").map(e => { const b = e.body as { text?: unknown }; return typeof b.text === "string" ? b.text : ""; }).join("")}</p> : null}
          <ol aria-label="Retained tool and model progress">{view.events?.filter(e => !["scope_checked", "text_delta"].includes(e.kind)).map(e => <li key={e.sequence}>{e.sequence}. {e.kind.replace(/_/g, " ")}</li>)}</ol>
          {view.intents?.map(i => { const status = statuses[i.intentId], state = status?.state ?? i.state, bound = Boolean(status?.originalApprovalId ?? i.originalApprovalId);
            const reviewable = view.complete && state === "proposed" && !bound && (status?.executionState ?? i.executionState) === "not_requested" && !uncertain[i.intentId];
            return <div key={i.intentId} className="space-y-2 border border-border p-2"><p>Draft proposal {i.intentId}. State: {inWords(state)}. Receipt: {inWords(status?.receiptState ?? i.receiptState)}.</p>
              {reviewable ? <button type="button" disabled={busy} onClick={event => { void reviewIntent(i.intentId, event.currentTarget); }}>Review exact draft submittal</button> : <p>Recovering the original approval/result. No fresh approval or execution is offered.</p>}
              <button type="button" disabled={busy} onClick={() => { void checkIntent(i.intentId); }}>Check original approval</button>
              <button type="button" disabled={busy || !bound} onClick={() => { void reconcile(i.intentId); }}>Reconcile original result</button>
              <a className="block underline" href={status?.recoveryHref ?? i.recoveryHref}>Open approved-submittal recovery</a>
              {bound ? <><label className="flex gap-2"><input type="checkbox" checked={repeatAcknowledged[i.intentId] ?? false} onChange={e => setRepeatAcknowledged(old => ({ ...old, [i.intentId]: e.target.checked }))} />Request a separate intentional repeat. Prior state: {inWords(state)}. This can create another record even when the prior result is uncertain.</label>
                <button type="button" disabled={busy || !repeatAcknowledged[i.intentId]} onClick={() => { setBusy(true); repeatRequests.current[i.intentId] ??= crypto.randomUUID(); void post(`${chatUrl}/intents`, { operation: "repeat", intentId: i.intentId, repeatRequestId: repeatRequests.current[i.intentId], acknowledgePossibleDuplicate: true })
                  .then(() => { delete repeatRequests.current[i.intentId]; setRepeatAcknowledged(old => ({ ...old, [i.intentId]: false })); if (active) return refresh(active); }).catch(() => setError("Repeat request is uncertain. Read retained intents before requesting another." )).finally(() => setBusy(false)); }}>Request separate repeat draft</button></> : null}
            </div>; })}
        </> : <p>Source text, answers and draft bodies are withheld. <a href={view.recoveryHref ?? `/assistant-activity?workspaceId=${workspaceId}`} className="underline">Open recovery</a></p>}
      </div> : null}
    </div> : null}
  </section>;
}
