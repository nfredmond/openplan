"use client";

import { readTypedDecimal } from "@/lib/money/typed-amount";
import { useContext, useEffect, useRef, useState, useTransition, type ComponentProps } from "react";
import { CostReview } from "./request-costs";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { changedFields } from "@/lib/api/changed-fields";
import { Button } from "@/components/ui/button";
import { useEntryRefusal, type Refusal } from "@/components/ui/entry-refusal";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { BILLING_BASIS_OPTIONS, SUPPORTING_DOCS_OPTIONS } from "@/lib/invoicing/invoice-records";
import { invoiceDateOrderProblem } from "@/lib/invoicing/request-dates";
import { readRequestAmounts } from "@/lib/invoicing/typed-request-amounts";
import { formatMoney } from "@/lib/money/format";
import { moneyCents } from "@/lib/money/optional-amount";
import { describeRequestFailure } from "@/lib/http/request-failure";
import { useRegisterNotice } from "./register-with-notice";

/** The saved request, as the register read it. */
export type EditableInvoiceRequest = {
  id: string;
  status: string;
  updated_at?: string | null;
  invoice_number: string;
  consultant_name: string | null;
  billing_basis: string;
  amount: number | string | null;
  retention_percent: number | string | null;
  period_start?: string | null;
  period_end?: string | null;
  invoice_date: string | null;
  due_date: string | null;
  submitted_to: string | null;
  notes: string | null;
  supporting_docs_status: string;
  currency_code?: string | null;
};

type Draft = {
  invoiceNumber: string;
  consultantName: string;
  billingBasis: string;
  amount: string;
  retentionPercent: string;
  periodStart: string;
  periodEnd: string;
  invoiceDate: string;
  dueDate: string;
  submittedTo: string;
  notes: string;
};

const MONEY_FIELDS = ["amount", "retentionPercent"] as const;

function draftFrom(request: EditableInvoiceRequest): Draft {
  return {
    invoiceNumber: request.invoice_number,
    consultantName: request.consultant_name ?? "",
    billingBasis: request.billing_basis,
    amount: request.amount === null ? "" : String(request.amount),
    retentionPercent: request.retention_percent === null ? "0" : String(request.retention_percent),
    periodStart: request.period_start ?? "",
    periodEnd: request.period_end ?? "",
    invoiceDate: request.invoice_date ?? "",
    dueDate: request.due_date ?? "",
    submittedTo: request.submitted_to ?? "",
    notes: request.notes ?? "",
  };
}

function sameMoney(left: string, right: string): boolean {
  try {
    return moneyCents(left) === moneyCents(right);
  } catch {
    return left === right;
  }
}

/** What the form would send: only the fields that differ from the request as it was opened. */
export function draftRequestChanges(
  opened: EditableInvoiceRequest,
  draft: Draft
): { changes: Partial<Draft>; problem: string | null } {
  const saved = draftFrom(opened);
  const gross = readTypedDecimal(draft.amount, "gross amount");
  if (!gross.ok) return { changes: {}, problem: gross.message };
  const amount = gross.value ?? "";
  const changes: Partial<Draft> = {};
  for (const field of Object.keys(saved) as Array<keyof Draft>) {
    const value = field === "amount" ? amount : draft[field].trim();
    const isMoney = (MONEY_FIELDS as readonly string[]).includes(field);
    if (isMoney ? !sameMoney(value, saved[field]) : value !== saved[field].trim()) changes[field] = value;
  }

  let problem: string | null = null;
  if (!draft.invoiceNumber.trim()) problem = "Enter the request number.";
  else if (changes.amount !== undefined || changes.retentionPercent !== undefined) {
    const typed = readRequestAmounts(draft.amount, draft.retentionPercent);
    if (!typed.ok) problem = typed.message;
  }
  // A due date saved before its invoice date does not hold back the other fields.
  const datesEntered = changes.invoiceDate !== undefined || changes.dueDate !== undefined;
  problem ??= invoiceDateOrderProblem(datesEntered ? draft : { periodStart: draft.periodStart, periodEnd: draft.periodEnd });
  return { changes, problem };
}

function Field({ id, label, ...input }: { id: string; label: string } & ComponentProps<typeof Input>) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-muted-foreground" htmlFor={id}>
      {label}
      <Input id={id} {...input} />
    </label>
  );
}

/**
 * Corrections to a saved reimbursement request. A draft can be edited in
 * place or deleted; the database fixes its money once it leaves draft. The document
 * status can move until the request is paid or rejected.
 */
export function InvoiceRequestEditor({
  workspaceId,
  request,
  canWrite,
}: {
  workspaceId: string;
  request: EditableInvoiceRequest;
  canWrite: boolean;
}) {
  const router = useRouter();
  const announceInRegister = useRegisterNotice();
  const costs = useContext(CostReview);
  const [isRefreshing, startRefresh] = useTransition();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // `opened` is the request as it stood when Edit was pressed. The draft is
  // compared with that copy, and the server refuses if the request has changed.
  const [editing, setEditing] = useState<{ opened: EditableInvoiceRequest; draft: Draft } | null>(null);
  const [docsStatus, setDocsStatus] = useState<string | null>(null);
  const [isDeleted, setIsDeleted] = useState(false);
  const { confirm, confirmDialog } = useConfirmDialog();
  const refusal = useEntryRefusal();
  const firstField = useRef<HTMLInputElement>(null);
  const docsField = useRef<HTMLSelectElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  const isDraft = request.status === "draft";
  // The register or another tab can change the request while the dialog is open.
  const deletable = useRef<string | null | undefined>(null);
  useEffect(() => {
    deletable.current = canWrite && isDraft && !costs?.blocked ? request.updated_at : null;
  }, [canWrite, isDraft, costs?.blocked, request.updated_at]);
  const formOpen = editing !== null && isDraft;
  const docsOpen = docsStatus !== null;
  useEffect(() => { if (formOpen) firstField.current?.focus(); }, [formOpen]);
  useEffect(() => { if (docsOpen) docsField.current?.focus(); }, [docsOpen]);
  // Closing a form removes the button that had focus. Without this, a keyboard
  // user is sent back to the top of a long page.
  useEffect(() => {
    if (wasOpen.current && !formOpen && !docsOpen) actions.current?.focus();
    wasOpen.current = formOpen || docsOpen;
  }, [formOpen, docsOpen]);

  useLeaveWarning(formOpen && Object.keys(changedFields(draftFrom(editing.opened), editing.draft)).length > 0);

  if (!canWrite || request.status === "paid" || request.status === "rejected") return null;

  async function save(body: Record<string, unknown>, done: string) {
    refusal.clear();
    setError(null);
    setMessage(null);
    setIsSaving(true);
    try {
      const response = await fetch(`/api/invoicing/invoices/${request.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId, ...body }),
      });
      const payload = (await response.json().catch(() => ({}))) as Refusal & { warnings?: Array<{ message?: string }> };
      if (!response.ok && payload.field && refusal.refuse(payload)) return;
      if (!response.ok) throw new Error(payload.error || "The request was not saved. Try again.");
      setEditing(null);
      setDocsStatus(null);
      setMessage([done, ...(payload.warnings ?? []).map((warning) => warning.message)].filter(Boolean).join(" "));
      startRefresh(() => router.refresh());
    } catch (saveError) {
      setError(describeRequestFailure(saveError, "save the request"));
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteDraft(updatedAt: string) {
    if (costs?.blocked) return;
    start(() => undefined);
    const confirmed = await confirm({
      headline: `Delete draft ${request.invoice_number}?`,
      consequence: "The request, its amounts and its notes are removed. This cannot be undone.",
      confirmLabel: "Delete draft",
    });
    if (!confirmed) return;
    if (deletable.current !== updatedAt) return setError("Check the request and its costs before deleting the draft.");
    costs?.setMoving(true);
    setIsSaving(true);
    try {
      const params = new URLSearchParams({ workspaceId, updatedAt });
      const response = await fetch(`/api/invoicing/invoices/${request.id}?${params}`, { method: "DELETE" });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "The draft was not deleted. Try again.");
      setIsDeleted(true);
      costs?.balancesChanged();
      announceInRegister(`Draft ${request.invoice_number} deleted.`);
      startRefresh(() => router.refresh());
    } catch (deleteError) {
      costs?.setMoving(false);
      setError(describeRequestFailure(deleteError, "delete the draft"));
      actions.current?.focus();
    } finally {
      setIsSaving(false);
    }
  }

  function start(open: () => void) {
    setError(null);
    setMessage(null);
    open();
  }

  const fieldId = (name: string) => `request-${name}-${request.id}`;
  const outcome = (
    <>
      {message ? <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">{message}</p> : null}
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </>
  );

  if (editing && isDraft) {
    const { opened, draft } = editing;
    const { changes, problem } = draftRequestChanges(opened, draft);
    const set = (name: keyof Draft) => ({
      id: fieldId(name),
      name,
      value: draft[name],
      onChange: (event: { target: { value: string } }) => {
        const { value } = event.target;
        setEditing((current) => current && { ...current, draft: { ...current.draft, [name]: value } });
      },
    });
    const money = (value: number | string) =>
      opened.currency_code
        ? formatMoney(value, { precision: "cents", currency: opened.currency_code, currencyDisplay: "code" })
        : formatMoney(value, { precision: "cents" });
    const typed = readRequestAmounts(draft.amount, draft.retentionPercent);
    const preview = typed.ok
      ? `Retention ${money(typed.exact.retentionAmount)} · Net ${money(typed.exact.netAmount)}`
      : "Retention and net need a valid amount.";

    return (
      <form
        {...refusal.pressed}
        aria-label={`Edit ${opened.invoice_number}`}
        className="w-full border border-border/60 bg-background/70 px-4 py-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (problem || !Object.keys(changes).length) return;
          void save({ edit: changes, editedFrom: opened.updated_at }, "Changes saved.");
        }}
      ><fieldset disabled={isSaving} className="min-w-0 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Request number" ref={firstField} maxLength={120} required {...set("invoiceNumber")} />
          <Field label="Consultant" maxLength={160} {...set("consultantName")} />
          <Field label="Gross amount" inputMode="decimal" required {...set("amount")} />
          <Field label="Retention %" inputMode="decimal" required {...set("retentionPercent")} />
          <Field label="Period start" type="date" {...set("periodStart")} />
          <Field label="Period end" type="date" {...set("periodEnd")} />
          <Field label="Invoice date" type="date" {...set("invoiceDate")} />
          <Field label="Due date" type="date" {...set("dueDate")} />
          <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-muted-foreground" htmlFor={fieldId("billingBasis")}>
            Billing basis
            <select className="module-select" {...set("billingBasis")}>
              {BILLING_BASIS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <Field label="Submitted to" maxLength={160} {...set("submittedTo")} />
        </div>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground" htmlFor={fieldId("notes")}>
          Notes
          <Textarea rows={2} maxLength={4000} {...set("notes")} />
        </label>
        <p aria-live="polite" className="text-sm text-foreground">{preview}</p>
        {problem ? <p role="status" className="text-xs text-muted-foreground">{problem}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={problem !== null || !Object.keys(changes).length}>
            {isSaving ? "Saving…" : "Save changes"}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => start(() => setEditing(null))}>
            Cancel
          </Button>
        </div>
        {outcome}
      </fieldset></form>
    );
  }

  return (
    <div ref={actions} tabIndex={-1} role="group" aria-label={`Actions for ${request.invoice_number}`} className="flex flex-col gap-2">
      {isDeleted ? null : docsStatus === null ? (
        <div className="flex flex-wrap gap-2">
          {isDraft && request.updated_at ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={`Edit ${request.invoice_number}`}
              disabled={isRefreshing || isSaving}
              onClick={() => start(() => setEditing({ opened: request, draft: draftFrom(request) }))}
            >
              Edit
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isRefreshing || isSaving}
            onClick={() => start(() => setDocsStatus(request.supporting_docs_status))}
          >
            Update document status
          </Button>
          {isDraft && request.updated_at ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Delete draft ${request.invoice_number}`}
              disabled={isRefreshing || isSaving || costs?.blocked}
              onClick={() => void deleteDraft(request.updated_at!)}
            >
              {isSaving ? "Deleting…" : "Delete draft"}
            </Button>
          ) : null}
        </div>
      ) : (
        <form
          {...refusal.pressed}
          onSubmit={(event) => {
            event.preventDefault();
            void save({ supportingDocsStatus: docsStatus }, "Document status saved.");
          }}
        ><fieldset disabled={isSaving} className="flex min-w-0 flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground" htmlFor={fieldId("docs")}>
            Supporting documents
            <select name="supportingDocsStatus" id={fieldId("docs")} ref={docsField} className="module-select" value={docsStatus} onChange={(event) => setDocsStatus(event.target.value)}>
              {SUPPORTING_DOCS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <Button type="submit" size="sm" disabled={docsStatus === request.supporting_docs_status}>
            {isSaving ? "Saving…" : "Save"}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => start(() => setDocsStatus(null))}>
            Cancel
          </Button>
        </fieldset></form>
      )}
      {outcome}
      {confirmDialog}
    </div>
  );
}
