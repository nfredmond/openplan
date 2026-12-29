"use client";
import { clearSuccessOnEdit, useEntryRefusal } from "@/components/ui/entry-refusal";

import { readTypedAmount } from "@/lib/money/typed-amount";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { changedFields } from "@/lib/api/changed-fields";
import { FileSpreadsheet, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ActionFeedback } from "@/components/ui/action-feedback";
import {
  computeLineItemAmount,
  summarizeClientInvoiceTotals,
  type EngagementNteNotCompared,
  type EngagementNteWarning,
} from "@/lib/invoicing/receivables";
import {
  groupUnbilledTime,
  resolveHourlyRate,
  type RateTableLike,
  type TimeEntryLike,
} from "@/lib/invoicing/time-billing";
import { formatMoney } from "@/lib/money/format";
import { ENGAGEMENT_CURRENCY_DISCLOSURE, formatInvoiceFigure, formatInvoiceMoney } from "@/lib/invoicing/invoice-currency";
import { invoiceDateOrderProblem } from "@/lib/invoicing/request-dates";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { joinList } from "@/lib/text/words";
import { describeReadFailure, describeRequestFailure } from "@/lib/http/request-failure";

export type InvoiceClientOption = { id: string; name: string };
export type InvoiceEngagementOption = {
  id: string;
  clientId: string;
  projectId: string | null;
  title: string;
  notToExceedAmount: number | string | null;
};
export type InvoiceProjectOption = { id: string; name: string };
export type InvoiceDeliverableOption = { id: string; projectId: string; title: string };
export type InvoiceStaffOption = { id: string; name: string };

type ClientInvoiceComposerProps = {
  workspaceId: string;
  canWrite: boolean;
  clients: InvoiceClientOption[];
  engagements: InvoiceEngagementOption[];
  projects: InvoiceProjectOption[];
  deliverables: InvoiceDeliverableOption[];
  /** Null when they could not be read. */
  rateTables: RateTableLike[] | null;
  staff: InvoiceStaffOption[];
};

type LineDraft = {
  key: string;
  description: string;
  quantity: string;
  unitLabel: string;
  unitAmount: string;
  amount: string;
  deliverableId: string;
  sourceTimeEntryIds: string[];
  source?: { engagementId: string; dates: string[]; rateNotes: string[] };
  staleTime?: boolean;
  /** Why pulled time has no rate. The planner must then give a rate or an amount. */
  rateGap: "No rate found" | "No single rate" | null;
};

let lineKeyCounter = 0;
function nextLineKey(): string {
  lineKeyCounter += 1;
  return `line-${lineKeyCounter}`;
}

function emptyLine(): LineDraft {
  return {
    key: nextLineKey(),
    description: "",
    quantity: "",
    unitLabel: "",
    unitAmount: "",
    amount: "",
    deliverableId: "",
    sourceTimeEntryIds: [],
    rateGap: null,
  };
}

/** Anything on this line that a planner typed, chose or pulled. */
function isStarted(line: LineDraft) {
  return Boolean(line.source || line.description.trim() || line.amount || line.unitAmount || line.quantity || line.unitLabel || line.deliverableId);
}

/** A line with nothing in it is left out of the save. */
function isSent(line: LineDraft) {
  return Boolean(line.description.trim() || line.amount || line.unitAmount || line.quantity || line.sourceTimeEntryIds.length > 0);
}

/** Quantity and rate together set the amount, so there is none to type. */
function hasWorkedOutAmount(line: LineDraft) {
  return line.quantity !== "" && line.unitAmount.trim() !== "";
}

function readLine(line: LineDraft) {
  const rate = readTypedAmount(line.unitAmount, "unit rate");
  if (!rate.ok) return rate;
  if (hasWorkedOutAmount(line)) {
    return { ok: true as const, quantity: line.quantity, unit_amount: rate.value, amount: null };
  }
  const amount = readTypedAmount(line.amount, "line amount");
  if (!amount.ok) return amount;
  return { ok: true as const, quantity: line.quantity || null, unit_amount: rate.value, amount: amount.value };
}

/** Where a pulled hour's rate came from, or why it has none. A rate is never invented. */
function rateNoteFor(entry: TimeEntryLike, rateTables: RateTableLike[]): string {
  const category = entry.labor_category?.trim();
  if (!category) return "Uncategorized time: no labor category, so no rate; enter a rate or an amount";
  const { rate, tables } = resolveHourlyRate(entry, rateTables);
  if (tables.length === 0) {
    return `${category}: no rate found in any table in force on the day worked; enter a rate or an amount`;
  }
  const starts = tables[0].effectiveDate ? `effective ${formatWorkDeadlineDate(tables[0].effectiveDate)}` : "no start date";
  const names = tables.map((table) => table.name).join(" and ");
  if (rate === null) return `${category}: ${names} (${starts}) give no single rate; enter a rate or an amount`;
  const scope = tables[0].engagementId ? "contract" : "workspace default";
  return `${category}: ${formatMoney(rate, { precision: "cents" })}/hour from ${names} (${scope}, ${starts})`;
}

function workedOutAmount(line: LineDraft): string {
  const parsed = readLine(line);
  return parsed.ok ? computeLineItemAmount(parsed).toFixed(2) : "";
}

function lineAmountPreview(line: LineDraft, currencyCode: string) {
  const parsed = readLine(line);
  return parsed.ok ? formatInvoiceMoney(computeLineItemAmount(parsed), currencyCode) : "Check amount";
}

/**
 * Composer for a client invoice: pick the client (and optionally engagement
 * and project), write line items with live totals, or pull the engagement's
 * unbilled time into draft lines.
 *
 * Rates are only ever looked up from the table in force on the day worked: the
 * engagement's own first, then the workspace default. Pulled time with no
 * single rate comes in flagged, and this composer refuses to submit until each
 * such line gets a rate or an amount. The server recomputes every amount and total; the previews
 * here use the same pure helpers so the numbers cannot drift.
 */
export function ClientInvoiceComposer({
  workspaceId,
  canWrite,
  clients,
  engagements,
  projects,
  deliverables,
  rateTables,
  staff,
}: ClientInvoiceComposerProps) {
  const router = useRouter();
  const [clientId, setClientId] = useState("");
  const [engagementId, setEngagementId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [currencyCode, setCurrencyCode] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [allDates, setAllDates] = useState(false);
  const [outsideCounts, setOutsideCounts] = useState({ older: 0, later: 0 });
  /** The engagement whose last pull stopped at the entry limit. */
  const [cappedEngagementId, setCappedEngagementId] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState("");
  const [retentionPercent, setRetentionPercent] = useState("0");
  const [paymentTerms, setPaymentTerms] = useState("");
  const [notes, setNotes] = useState("");
  const [lineItems, setLineItems] = useState<LineDraft[]>([emptyLine()]);
  const [pullNotice, setPullNotice] = useState<string | null>(null);
  const [isPulling, setIsPulling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refusal = useEntryRefusal();
  const [message, setMessage] = useState<string | null>(null);
  const [nteNotice, setNteNotice] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  // These stay in the form after a save, ready for the next invoice.
  const reused = { clientId, engagementId, projectId, currencyCode, retentionPercent, paymentTerms };
  const [savedReused, setSavedReused] = useState(reused);
  useLeaveWarning(
    [invoiceNumber, invoiceDate, periodStart, periodEnd, dueDate, notes].some((value) => value.trim()) ||
      lineItems.some(isStarted) ||
      Object.keys(changedFields(savedReused, reused)).length > 0
  );

  const visibleEngagements = useMemo(
    () => engagements.filter((engagement) => !clientId || engagement.clientId === clientId),
    [engagements, clientId]
  );
  const selectedEngagement = visibleEngagements.find((engagement) => engagement.id === engagementId) ?? null;
  const visibleDeliverables = useMemo(
    () => deliverables.filter((deliverable) => projectId && deliverable.projectId === projectId),
    [deliverables, projectId]
  );
  /** What the picker shows is what is saved: a deliverable outside this project is neither. */
  function shownDeliverableId(line: LineDraft): string {
    return visibleDeliverables.some((deliverable) => deliverable.id === line.deliverableId) ? line.deliverableId : "";
  }

  const totals = useMemo(() => {
    const lines = lineItems.map(readLine);
    if (!lines.every((line) => line.ok)) return null;
    return summarizeClientInvoiceTotals(lines, retentionPercent || 0);
  }, [lineItems, retentionPercent]);

  function updateLine(key: string, patch: Partial<LineDraft>) {
    setLineItems((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function removeLine(key: string) {
    setError(null);
    setLineItems((current) => {
      const remaining = current.filter((line) => line.key !== key);
      return remaining.length > 0 ? remaining : [emptyLine()];
    });
  }

  const readyToPull = allDates || Boolean(periodStart && periodEnd && periodStart <= periodEnd);
  const timeProblems = lineItems.map(({ source, staleTime }) => {
    if (!source) return null;
    if (staleTime) return "This time changed. Remove this line and pull time again.";
    if (source.engagementId !== engagementId) return "This time belongs to another contract. Restore it or remove this line.";
    if (!readyToPull) return "Check both period dates or choose all service dates.";
    const outside = !allDates && source.dates.find((date) => date < periodStart || date > periodEnd);
    return outside ? `Time on ${outside} falls outside this period. Adjust the dates or remove this line and pull again.` : null;
  });
  const hasTimeProblem = timeProblems.some(Boolean);
  // Both notices follow the pulled lines still on the invoice, not the last pull.
  const pulledSources = lineItems.flatMap(({ source }) => (source?.engagementId === engagementId ? [source] : []));
  const rateSourceNotes = [...new Set(pulledSources.flatMap((source) => source.rateNotes))];
  const moreTimeRemains = pulledSources.length > 0 && cappedEngagementId === engagementId;

  function resetPull() {
    setAllDates(false);
    setPullNotice(null);
    setOutsideCounts({ older: 0, later: 0 });
  }

  function handleClientChange(nextClientId: string) {
    resetPull();
    setClientId(nextClientId);
    setEngagementId("");
  }

  function handleEngagementChange(nextEngagementId: string) {
    resetPull();
    setEngagementId(nextEngagementId);
    const engagement = engagements.find((candidate) => candidate.id === nextEngagementId) ?? null;
    if (engagement?.projectId) {
      setProjectId(engagement.projectId);
    }
    if (engagement && !clientId) {
      setClientId(engagement.clientId);
    }
  }

  async function handlePullUnbilledTime() {
    if (!engagementId || !readyToPull) return;
    setPullNotice(null);
    setOutsideCounts({ older: 0, later: 0 });
    if (!rateTables) {
      setError("Rate tables could not be loaded. Reload the page, then pull time.");
      return;
    }
    setError(null);
    setIsPulling(true);

    try {
      const params = new URLSearchParams({ workspaceId, engagementId, unbilled: "1" });
      if (allDates) params.set("allDates", "1");
      else {
        params.set("periodStart", periodStart);
        params.set("periodEnd", periodEnd);
      }
      const response = await fetch(`/api/invoicing/time-entries?${params}`);
      const payload = (await response.json()) as {
        timeEntries?: (TimeEntryLike & { id: string; entry_date: string })[];
        hasMore?: boolean;
        olderCount?: number;
        laterCount?: number;
        error?: string;
      };
      if (!response.ok || !payload.timeEntries || payload.timeEntries.some((entry) => !entry.id || !entry.entry_date)) {
        throw new Error(payload.error || "Could not load unbilled time. Try again.");
      }
      setOutsideCounts({ older: payload.olderCount ?? 0, later: payload.laterCount ?? 0 });
      setCappedEngagementId(payload.hasMore ? engagementId : null);

      // A second pull must not re-draft hours already sitting in this
      // composer's lines — the server would 409 the duplicate ids, but the
      // honest UX is to never offer the same hours twice.
      const alreadyPulledIds = new Set(
        lineItems.flatMap((line) => line.sourceTimeEntryIds ?? [])
      );
      const entries = payload.timeEntries.filter((entry) => !alreadyPulledIds.has(entry.id));
      if (entries.length === 0) {
        setPullNotice(payload.timeEntries.length
          ? "The entries read are already drafted below."
          : "No unbilled time found. Check the dates or add time to the ledger.");
        return;
      }

      const drafts = groupUnbilledTime(entries, rateTables, Object.fromEntries(staff.map((member) => [member.id, member.name])));
      const entriesById = new Map(entries.map((entry) => [entry.id, entry]));

      const pulledLines: LineDraft[] = drafts.map((draft) => {
        const sources = draft.sourceTimeEntryIds.map((id) => entriesById.get(id)!);
        return {
          key: nextLineKey(),
          description: draft.description,
          quantity: String(draft.quantity),
          unitLabel: draft.unit_label,
          unitAmount: draft.unit_amount === null ? "" : String(draft.unit_amount),
          amount: "",
          deliverableId: draft.deliverableId ?? "",
          sourceTimeEntryIds: draft.sourceTimeEntryIds,
          source: {
            engagementId,
            dates: sources.map((entry) => entry.entry_date),
            rateNotes: [...new Set(sources.map((entry) => rateNoteFor(entry, rateTables)))],
          },
          rateGap:
            draft.unit_amount !== null
              ? null
              : sources.some((entry) => resolveHourlyRate(entry, rateTables).tables.length > 0)
                ? "No single rate"
                : "No rate found",
        };
      });

      const kept = lineItems.filter(isStarted);
      const added = pulledLines.slice(0, 200 - kept.length);
      setLineItems([...kept, ...added]);
      const count = added.reduce((total, line) => total + line.sourceTimeEntryIds.length, 0);
      setPullNotice(
        `${added.length} draft line${added.length === 1 ? "" : "s"} pulled from ${count} unbilled time entr${count === 1 ? "y" : "ies"}.` +
          (added.length < drafts.length ? " This invoice has 200 lines. Save it and pull the remaining time on another invoice." : "")
      );
    } catch (pullError) {
      setError(describeReadFailure(pullError, "load the unbilled time"));
    } finally {
      setIsPulling(false);
    }
  }

  const activeLines = lineItems.filter(isSent);
  const sentIndex = new Map(activeLines.map((line, index) => [line.key, index]));

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    refusal.clear();
    setMessage(null);
    setNteNotice(null);

    if (isPulling || isSaving || hasTimeProblem) return;
    if (activeLines.length === 0) {
      setError("Add at least one line item before saving the invoice.");
      return;
    }
    if (activeLines.some((line) => !line.description.trim())) {
      setError("Every line item needs a description.");
      return;
    }

    const lines = activeLines.map(readLine);
    if (!lines.every((line) => line.ok)) {
      const invalid = lines.find((line) => !line.ok);
      setError(invalid?.message ?? "Check the invoice amounts.");
      return;
    }
    if (activeLines.some((line, index) => line.rateGap && !hasWorkedOutAmount(line) && lines[index].amount === null)) {
      setError("Enter a rate or an amount for every pulled line without one.");
      return;
    }

    if (!/^[A-Z]{3}$/.test(currencyCode)) {
      setError("Enter the invoice currency as a three-letter code from the agreement.");
      return;
    }
    const dateOrderProblem = invoiceDateOrderProblem({ invoiceDate, dueDate, periodStart, periodEnd });
    if (dateOrderProblem) {
      setError(dateOrderProblem);
      return;
    }
    setIsSaving(true);
    try {
      const response = await fetch("/api/invoicing/client-invoices", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          clientId,
          engagementId: engagementId || undefined,
          projectId: projectId || undefined,
          invoiceNumber,
          currencyCode,
          invoiceDate: invoiceDate || undefined,
          allDates: allDates || undefined,
          periodStart: periodStart || undefined,
          periodEnd: periodEnd || undefined,
          dueDate: dueDate || undefined,
          retentionPercent: retentionPercent === "" ? undefined : Number(retentionPercent),
          paymentTerms: paymentTerms || undefined,
          notes: notes || undefined,
          lineItems: activeLines.map((line, index) => ({
            description: line.description.trim(),
            quantity: line.quantity === "" ? undefined : Number(line.quantity),
            unitLabel: line.unitLabel || undefined,
            unitAmount: lines[index].unit_amount ?? undefined,
            amount: lines[index].amount ?? undefined,
            deliverableId: shownDeliverableId(line) || undefined,
            sourceTimeEntryIds: line.sourceTimeEntryIds.length > 0 ? line.sourceTimeEntryIds : undefined,
          })),
        }),
      });

      const payload = (await response.json()) as {
        error?: string;
        details?: string;
        problem?: string;
        field?: string;
        timeLine?: number;
        nteWarning?: EngagementNteWarning;
        ntePositionSource?: { state: "complete" | "pending" | "unavailable" };
        nteNotCompared?: EngagementNteNotCompared;
      };
      if (!response.ok) {
        if (payload.field && refusal.refuse(payload)) return;
        const stale = payload.timeLine === undefined ? null : activeLines[payload.timeLine];
        if (stale?.source) updateLine(stale.key, { staleTime: true });
        throw new Error(payload.details || payload.error || "Failed to save client invoice");
      }

      if (payload.ntePositionSource && payload.ntePositionSource.state !== "complete") {
        setNteNotice(`Client invoice saved. The contract's billing totals could not be read, so this invoice was not compared with the not-to-exceed.`);
      } else if (payload.nteNotCompared) {
        setNteNotice(`Client invoice saved. Invoices on this contract state more than one currency (${payload.nteNotCompared.currencies.join(", ")}), so this one was not compared with the not-to-exceed.`);
      } else if (payload.nteWarning) {
        const drafts = payload.nteWarning.otherDrafts;
        setNteNotice(
          `This invoice takes the contract to ${formatInvoiceFigure(payload.nteWarning.projectedBilledToDate)} projected gross billing against its ${formatInvoiceFigure(payload.nteWarning.notToExceed)} not-to-exceed, ${formatInvoiceFigure(payload.nteWarning.overBy)} over.${drafts ? ` Not counted: ${drafts.invoiceNumbers.length === 1 ? "unsent draft" : "unsent drafts"} ${joinList(drafts.invoiceNumbers)}, ${drafts.amount === null ? "amount unavailable" : `${formatInvoiceFigure(drafts.amount)} gross`}.` : ""} ${ENGAGEMENT_CURRENCY_DISCLOSURE} Recorded as a warning; nothing was blocked.`
        );
      }

      setSavedReused(reused);
      setInvoiceNumber("");
      setInvoiceDate("");
      setPeriodStart("");
      setPeriodEnd("");
      setDueDate("");
      setNotes("");
      setLineItems([emptyLine()]);
      resetPull();
      setMessage("Client invoice saved as draft.");
      router.refresh();
    } catch (submitError) {
      setError(describeRequestFailure(submitError, "save the invoice"));
    } finally {
      setIsSaving(false);
    }
  }

  if (!canWrite) {
    return (
      <article className="border border-border/70 bg-background/70 px-5 py-5">
        <p className="text-sm text-muted-foreground">
          Members can review client invoices; owner or admin role is required to compose new ones.
        </p>
      </article>
    );
  }

  return (
    <article className="border border-border/70 bg-[linear-gradient(180deg,rgba(255,255,255,0.74),rgba(246,248,244,0.96))] px-5 py-5 shadow-[0_18px_40px_rgba(15,23,42,0.04)] dark:bg-[linear-gradient(180deg,rgba(15,23,32,0.86),rgba(11,18,26,0.96))]">
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_280px]">
        <div>
          <div className="flex items-start gap-3 border-b border-border/60 pb-4">
            <span className="mt-0.5 flex h-10 w-10 items-center justify-center border border-emerald-300/40 bg-emerald-500/10 text-emerald-700 dark:border-emerald-700/30 dark:text-emerald-300">
              <FileSpreadsheet className="h-5 w-5" />
            </span>
            <div>
              <p className="text-label font-semibold text-muted-foreground">Client invoice</p>
              <h2 className="text-lg font-semibold tracking-tight text-foreground">New client invoice</h2>
            </div>
          </div>

          <form className="mt-5" onSubmit={handleSubmit} {...refusal.pressed}>
          <fieldset disabled={isPulling || isSaving} {...clearSuccessOnEdit(() => { setMessage(null); setNteNotice(null); })} className="min-w-0 space-y-5">
            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-2">
                <label htmlFor="client-invoice-client" className="text-sm font-medium">
                  Client
                </label>
                <select
                  id="client-invoice-client"
                  name="clientId"
                  className="module-select"
                  value={clientId}
                  onChange={(event) => handleClientChange(event.target.value)}
                  required
                >
                  <option value="">Choose a client</option>
                  {clients.map((clientOption) => (
                    <option key={clientOption.id} value={clientOption.id}>
                      {clientOption.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <label htmlFor="client-invoice-engagement" className="text-sm font-medium">
                  Contract
                </label>
                <select
                  id="client-invoice-engagement"
                  name="engagementId"
                  className="module-select"
                  value={engagementId}
                  onChange={(event) => handleEngagementChange(event.target.value)}
                >
                  <option value="">No linked contract</option>
                  {visibleEngagements.map((engagement) => (
                    <option key={engagement.id} value={engagement.id}>
                      {engagement.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <label htmlFor="client-invoice-project" className="text-sm font-medium">
                  Project link
                </label>
                <select
                  id="client-invoice-project"
                  name="projectId"
                  className="module-select"
                  value={projectId}
                  onChange={(event) => setProjectId(event.target.value)}
                >
                  <option value="">No linked project</option>
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="client-invoice-currency" className="text-sm font-medium">Invoice currency code</label>
              <Input id="client-invoice-currency" name="currencyCode" value={currencyCode} onChange={event=>setCurrencyCode(event.target.value.trim().toUpperCase())} required maxLength={3} pattern="[A-Z]{3}" placeholder="Three-letter code from the agreement"/>
              <p className="text-xs text-muted-foreground">State the currency agreed with the client. Amounts and rates are not converted. Previously issued invoices keep their original currency; correct them by voiding and reissuing.</p>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-2">
                <label htmlFor="client-invoice-number" className="text-sm font-medium">
                  Invoice number
                </label>
                <Input
                  id="client-invoice-number"
                  name="invoiceNumber"
                  value={invoiceNumber}
                  onChange={(event) => setInvoiceNumber(event.target.value)}
                  placeholder="INV-2026-001"
                  required
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="client-invoice-date" className="text-sm font-medium">
                  Invoice date
                </label>
                <Input id="client-invoice-date" name="invoiceDate" type="date" value={invoiceDate} onChange={(event) => setInvoiceDate(event.target.value)} />
              </div>
              <div className="space-y-2">
                <label htmlFor="client-invoice-due-date" className="text-sm font-medium">
                  Due date
                </label>
                <Input id="client-invoice-due-date" name="dueDate" type="date" min={invoiceDate || undefined} value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-2">
                <label htmlFor="client-invoice-period-start" className="text-sm font-medium">
                  Period start
                </label>
                <Input id="client-invoice-period-start" name="periodStart" type="date" value={periodStart} onChange={(event) => { resetPull(); setPeriodStart(event.target.value); }} />
              </div>
              <div className="space-y-2">
                <label htmlFor="client-invoice-period-end" className="text-sm font-medium">
                  Period end
                </label>
                <Input id="client-invoice-period-end" name="periodEnd" type="date" min={periodStart || undefined} value={periodEnd} onChange={(event) => { resetPull(); setPeriodEnd(event.target.value); }} />
              </div>
              <div className="space-y-2">
                <label htmlFor="client-invoice-retention" className="text-sm font-medium">
                  Retention %
                </label>
                <Input
                  id="client-invoice-retention"
                  name="retentionPercent"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={retentionPercent}
                  onChange={(event) => setRetentionPercent(event.target.value)}
                />
              </div>
            </div>

            <div className="space-y-3 border border-border/60 bg-background/70 px-4 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-muted-foreground">Line items</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="openplan-inline-label"
                    disabled={lineItems.length >= 200}
                    onClick={() => setLineItems((current) => [...current, emptyLine()])}
                  >
                    Add line
                  </button>
                  <button
                    type="button"
                    className="openplan-inline-label"
                    disabled={!engagementId || !readyToPull || lineItems.length >= 200}
                    onClick={() => void handlePullUnbilledTime()}
                  >
                    {isPulling ? "Pulling…" : "Pull unbilled time"}
                  </button>
                </div>
              </div>
              {!engagementId ? (
                <p className="text-xs text-muted-foreground">
                  Choose a contract to pull its unbilled time.
                </p>
              ) : null}
              {engagementId && !periodStart && !periodEnd ? (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={allDates} onChange={(event) => {
                    setAllDates(event.target.checked);
                    setPullNotice(null);
                  }} />
                  Include all service dates
                </label>
              ) : null}
              {engagementId && !readyToPull ? (
                <p className="text-xs text-muted-foreground">{periodStart && periodEnd && periodEnd < periodStart ? "The end date is before the start date." : "Enter both period dates to pull time, including the first and last day."}</p>
              ) : null}
              <div role="status" className="space-y-1 text-xs text-muted-foreground">
                {pullNotice && <p>{pullNotice}</p>}
                {moreTimeRemains && (
                  <p>More unbilled time remains. Only the newest 500 entries were read. Narrow the period or save these and pull again.</p>
                )}
                {outsideCounts.older > 0 && (
                  <p>{outsideCounts.older} older unbilled {outsideCounts.older === 1 ? "entry" : "entries"} before {periodStart}. Move the start date back to include them.</p>
                )}
                {outsideCounts.later > 0 && (
                  <p>{outsideCounts.later} later unbilled {outsideCounts.later === 1 ? "entry" : "entries"} after {periodEnd}. Move the end date forward to include them.</p>
                )}
              </div>
              {rateSourceNotes.length > 0 ? (
                <div className="border-l-2 border-sky-300/80 bg-sky-50/80 px-3 py-2 text-xs text-sky-950 dark:border-sky-800/60 dark:bg-sky-950/25 dark:text-sky-100">
                  <p className="font-semibold">Rate sources</p>
                  <ul className="mt-1 space-y-0.5">
                    {rateSourceNotes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <ul className="space-y-3">
                {lineItems.map((line, index) => {
                  const sent = `lineItems.${sentIndex.get(line.key) ?? -1}`;
                  return (
                  <li
                    key={line.key}
                    className={`space-y-2 border px-3 py-3 ${
                      line.rateGap
                        ? "border-amber-300/80 bg-amber-50/40 dark:border-amber-700/60 dark:bg-amber-950/15"
                        : "border-border/50 bg-background/80"
                    }`}
                  >
                    {timeProblems[index] && (
                      <p role="alert" className="text-sm font-medium text-amber-800 dark:text-amber-200">{timeProblems[index]}</p>
                    )}
                    <div className="grid gap-2 md:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
                      <div className="space-y-1">
                        <label htmlFor={`line-description-${line.key}`} className="text-xs font-medium">
                          Description (line {index + 1})
                        </label>
                        <Input
                          id={`line-description-${line.key}`}
                          name={`${sent}.description`}
                          value={line.description}
                          onChange={(event) => updateLine(line.key, { description: event.target.value })}
                          placeholder="Task, deliverable, or labor line"
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor={`line-quantity-${line.key}`} className="text-xs font-medium">
                          Quantity
                        </label>
                        <Input
                          id={`line-quantity-${line.key}`}
                          name={`${sent}.quantity`}
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.quantity}
                          onChange={(event) => updateLine(line.key, { quantity: event.target.value })}
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor={`line-unit-amount-${line.key}`} className="text-xs font-medium">
                          Unit rate
                        </label>
                        <Input
                          id={`line-unit-amount-${line.key}`}
                          name={`${sent}.unitAmount`}
                          type="text"
                          inputMode="decimal"
                          value={line.unitAmount}
                          onChange={(event) => updateLine(line.key, { unitAmount: event.target.value })}
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor={`line-amount-${line.key}`} className="text-xs font-medium">
                          Amount
                        </label>
                        <Input
                          id={`line-amount-${line.key}`}
                          name={`${sent}.amount`}
                          type="text"
                          inputMode="decimal"
                          readOnly={hasWorkedOutAmount(line)}
                          className="read-only:bg-muted/60"
                          value={hasWorkedOutAmount(line) ? workedOutAmount(line) : line.amount}
                          onChange={(event) => updateLine(line.key, { amount: event.target.value })}
                          placeholder={line.rateGap ? "Rate or amount" : "Or quantity × rate"}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label={`Deliverable for line ${index + 1}`}
                          name={`${sent}.deliverableId`}
                          className="module-select max-w-56"
                          value={shownDeliverableId(line)}
                          onChange={(event) => updateLine(line.key, { deliverableId: event.target.value })}
                          disabled={visibleDeliverables.length === 0}
                        >
                          <option value="">
                            {visibleDeliverables.length === 0 ? "No project deliverables" : "No linked deliverable"}
                          </option>
                          {visibleDeliverables.map((deliverable) => (
                            <option key={deliverable.id} value={deliverable.id}>
                              {deliverable.title}
                            </option>
                          ))}
                        </select>
                        {line.sourceTimeEntryIds.length > 0 ? (
                          <span className="text-xs text-muted-foreground">
                            From {line.sourceTimeEntryIds.length} time entr{line.sourceTimeEntryIds.length === 1 ? "y" : "ies"}.
                          </span>
                        ) : null}
                        {line.source && line.deliverableId && !shownDeliverableId(line) ? (
                          <span className="text-xs text-amber-800 dark:text-amber-200">
                            {projectId
                              ? "This time's deliverable is not listed for the invoice's project and will not be saved."
                              : "Choose the project to keep this time's deliverable."}
                          </span>
                        ) : null}
                        {line.rateGap && !hasWorkedOutAmount(line) && !line.amount.trim() ? (
                          <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                            {line.rateGap}. Enter a rate or an amount.
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-sm font-semibold text-foreground">{lineAmountPreview(line, currencyCode)}</span>
                        <button
                          type="button"
                          className="openplan-inline-label openplan-inline-label-muted"
                          onClick={() => removeLine(line.key)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </li>
                  );
                })}
              </ul>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <label htmlFor="client-invoice-terms" className="text-sm font-medium">
                  Payment terms
                </label>
                <Input
                  id="client-invoice-terms"
                  name="paymentTerms"
                  value={paymentTerms}
                  onChange={(event) => setPaymentTerms(event.target.value)}
                  placeholder="Net 30"
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="client-invoice-notes" className="text-sm font-medium">
                  Notes
                </label>
                <Textarea
                  id="client-invoice-notes"
                  name="notes"
                  rows={2}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                />
              </div>
            </div>

            {/* The save outcome goes through the shared renderer. `nteNotice`
                stays its own element on purpose: it is not the outcome of this
                save but a caution about the not-to-exceed ceiling, and it
                appears ALONGSIDE a successful save. */}
            <ActionFeedback state={{ busy: isSaving, error, details: null, message }} />

            {nteNotice ? (
              <p className="border-l-2 border-amber-400 bg-amber-50/80 px-4 py-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-200">
                {nteNotice}
              </p>
            ) : null}

            <div className="flex flex-col gap-3 border-t border-border/60 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-muted-foreground">
                {hasTimeProblem ? "Fix the flagged time lines to save." : "Saves as a draft; send it from the register when it is ready."}
              </p>
              <Button type="submit" disabled={isSaving || isPulling || hasTimeProblem} className="sm:min-w-44">
                {isSaving ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving invoice…
                  </span>
                ) : (
                  "Save client invoice"
                )}
              </Button>
            </div>
          </fieldset>
          </form>
        </div>

        <aside className="border border-border/60 bg-background/70 px-4 py-4" aria-live="polite">
          <p className="text-label font-semibold text-muted-foreground">Invoice totals</p>
          <dl className="mt-4 space-y-3 text-sm text-muted-foreground">
            <div className="flex items-center justify-between gap-3 border-b border-border/50 pb-3">
              <dt>Subtotal</dt>
              <dd className="font-semibold text-foreground">{totals ? formatInvoiceMoney(totals.subtotalAmount, currencyCode) : "Check amounts"}</dd>
            </div>
            <div className="flex items-center justify-between gap-3 border-b border-border/50 pb-3">
              <dt>Retention ({totals?.retentionPercent.toFixed(2) ?? "?"}%)</dt>
              <dd className="font-semibold text-foreground">{totals ? formatInvoiceMoney(totals.retentionAmount, currencyCode) : "Check amounts"}</dd>
            </div>
            <div className="space-y-1 pt-1">
              <dt className="text-label font-semibold text-muted-foreground">Invoice total</dt>
              <dd className="text-2xl font-semibold tracking-tight text-foreground">{totals ? formatInvoiceMoney(totals.totalAmount, currencyCode) : "Check amounts"}</dd>
            </div>
          </dl>
          {selectedEngagement?.notToExceedAmount != null ? (
            <p className="mt-5 border-l-2 border-[color:var(--pine)] bg-[color:var(--pine)]/6 px-3 py-3 text-sm text-foreground">
              {selectedEngagement.title} carries a {formatInvoiceMoney(selectedEngagement.notToExceedAmount, null)} not-to-exceed.
              Billing past it records a warning on save. It never blocks.
            </p>
          ) : null}
        </aside>
      </div>
    </article>
  );
}
