"use client";

import { useState, type FormEvent, type RefObject } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { flushSync } from "react-dom";
import { useFieldRefusal } from "@/components/projects/use-field-refusal";
import { useInlineFormFocus } from "@/components/projects/use-inline-form-focus";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { moneyCents, moneyFromCents } from "@/lib/money/optional-amount";
import { readTypedAmount } from "@/lib/money/typed-amount";
import {
  FUNDING_AWARD_CLOSED_SPENDING_STATUS,
  FUNDING_AWARD_MATCH_POSTURE_OPTIONS,
  FUNDING_AWARD_OPEN_SPENDING_STATUS_OPTIONS,
  FUNDING_AWARD_RISK_FLAG_OPTIONS,
} from "@/lib/programs/catalog";
import {
  dateTimeInputOf,
  instantFromWallClock,
  timeZoneInputLabel,
  type WorkspaceCalendar,
} from "@/lib/time/workspace-calendar";

export type EditableAward = {
  id: string;
  title: string;
  awarded_amount: number | string | null;
  match_amount: number | string | null;
  match_posture: string | null;
  obligation_due_at: string | null;
  spending_status: string | null;
  risk_flag: string | null;
  currency_code?: string | null;
  notes: string | null;
  latest_handoff_revision_id?: string | null;
};

type Draft = {
  title: string;
  awardedAmount: string;
  matchAmount: string;
  matchPosture: string;
  obligationDueAt: string;
  spendingStatus: string;
  riskFlag: string;
  notes: string;
};

type Props = {
  award: EditableAward;
  /** Null when the workspace's time zone could not be read: the date then stays as it is. */
  calendar: WorkspaceCalendar | null;
};

function toDraft(award: EditableAward, calendar: WorkspaceCalendar | null): Draft {
  return {
    title: award.title,
    awardedAmount: String(moneyFromCents(moneyCents(award.awarded_amount ?? 0))),
    matchAmount: String(moneyFromCents(moneyCents(award.match_amount ?? 0))),
    matchPosture: award.match_posture ?? "",
    obligationDueAt: calendar ? dateTimeInputOf(award.obligation_due_at, calendar.timeZone) : "",
    spendingStatus: award.spending_status ?? "",
    riskFlag: award.risk_flag ?? "",
    notes: award.notes ?? "",
  };
}

/** A refusal that belongs to one box on this form. */
class FieldError extends Error {
  constructor(readonly field: keyof Draft, message: string) {
    super(message);
  }
}

/** Only what changed, so an untouched value keeps its exact stored form. */
function changedFields(initial: Draft, draft: Draft, calendar: WorkspaceCalendar | null): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (draft.title.trim() !== initial.title.trim()) {
    if (!draft.title.trim()) throw new FieldError("title", "Enter a name.");
    patch.title = draft.title.trim();
  }
  for (const [name, label] of [
    ["awardedAmount", "award amount"],
    ["matchAmount", "match amount"],
  ] as const) {
    if (draft[name].trim() === initial[name]) continue;
    const amount = readTypedAmount(draft[name], label);
    if (!amount.ok) throw new FieldError(name, amount.message);
    if (amount.value === null) throw new FieldError(name, `Enter the ${label}. Use 0 for none.`);
    if (amount.value !== Number(initial[name])) patch[name] = amount.value;
  }
  for (const name of ["matchPosture", "spendingStatus", "riskFlag"] as const) {
    if (draft[name] !== initial[name]) patch[name] = draft[name];
  }
  if (calendar && draft.obligationDueAt !== initial.obligationDueAt) {
    const instant = draft.obligationDueAt ? instantFromWallClock(draft.obligationDueAt, calendar.timeZone) : null;
    // A clock change skips an hour. Ask, rather than save a time nobody typed.
    if (draft.obligationDueAt && dateTimeInputOf(instant, calendar.timeZone) !== draft.obligationDueAt) {
      throw new FieldError("obligationDueAt", "That obligation time does not exist on that day. Choose another time.");
    }
    patch.obligationDueAt = instant;
  }
  if (draft.notes.trim() !== initial.notes.trim()) patch.notes = draft.notes.trim() || null;
  return patch;
}

const MONEY_TERMS = ["awardedAmount", "matchAmount", "matchPosture", "spendingStatus", "currencyCode"];

/**
 * What the changed fields showed when the form opened, so the route can keep
 * another person's change to the rest. Changing one money term sends them all:
 * none is saved beside terms this person did not see.
 */
function replacedValues(award: EditableAward, patch: Record<string, unknown>) {
  const opened: Record<string, unknown> = {
    title: award.title,
    awardedAmount: award.awarded_amount,
    matchAmount: award.match_amount,
    matchPosture: award.match_posture,
    spendingStatus: award.spending_status,
    currencyCode: award.currency_code ?? null,
    obligationDueAt: award.obligation_due_at,
    riskFlag: award.risk_flag,
    notes: award.notes,
  };
  const names = new Set([...Object.keys(patch), ...(MONEY_TERMS.some((name) => name in patch) ? MONEY_TERMS : [])]);
  return Object.fromEntries([...names].map((name) => [name, opened[name]]));
}

/**
 * Corrects a saved award through the award PATCH route. Mounted only for
 * members who may write programs. It corrects OpenPlan's record; it is not a
 * funder amendment. An award with saved conditions takes its money and dates
 * from them, and a closed award keeps its money until it is reopened. The route
 * enforces both.
 */
export function AwardDetailsEditor(props: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ warning: string | null } | null>(null);
  const { triggerRef, formRef } = useInlineFormFocus<HTMLElement>(open);

  return (
    <>
      <details className="mt-3" open={open}>
        <summary
          ref={triggerRef}
          className="cursor-pointer text-sm font-semibold text-foreground"
          onClick={(event) => {
            event.preventDefault();
            if (busy) return;
            setSaved(null);
            setOpen(!open);
          }}
        >
          Edit award
        </summary>
        {open ? (
          <AwardForm
            {...props}
            formRef={formRef}
            onBusy={setBusy}
            onCancel={() => setOpen(false)}
            onSaved={(warning) => {
              setOpen(false);
              setSaved({ warning });
            }}
          />
        ) : null}
      </details>
      {saved ? (
        <p role="status" className="mt-2 text-sm text-emerald-700 dark:text-emerald-300">
          Award saved.
        </p>
      ) : null}
      {saved?.warning ? (
        <p role="alert" className="mt-1 break-words text-sm text-amber-800 dark:text-amber-200">
          {saved.warning}
        </p>
      ) : null}
    </>
  );
}

function AwardForm({
  award,
  calendar: pageCalendar,
  formRef,
  onBusy,
  onCancel,
  onSaved,
}: Props & { formRef: RefObject<HTMLFormElement | null>; onBusy: (busy: boolean) => void; onCancel: () => void; onSaved: (warning: string | null) => void }) {
  const router = useRouter();
  const { confirm, confirmDialog } = useConfirmDialog();
  // The clock the form opened on, which is the one a typed date is read on.
  const [calendar] = useState(pageCalendar);
  const [opened] = useState(() => ({ draft: toDraft(award, calendar), award }));
  const initial = opened.draft;
  const [draft, setDraft] = useState(initial);
  const [dateIncomplete, setDateIncomplete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasConditions = Boolean(award.latest_handoff_revision_id);
  const isClosed = award.spending_status === FUNDING_AWARD_CLOSED_SPENDING_STATUS;
  const fieldId = (name: keyof Draft) => `award-details-${award.id}-${name}`;
  const refusal = useFieldRefusal(fieldId);
  const unchanged = !dateIncomplete && (Object.keys(draft) as Array<keyof Draft>).every((name) => draft[name] === initial[name]);
  useLeaveWarning(!unchanged);

  function update(name: keyof Draft, value: string) {
    setDraft((previous) => ({ ...previous, [name]: value }));
    setError(null);
  }

  async function send(patch: Record<string, unknown>, confirmed: { confirmedClaimedAmount?: number } = {}): Promise<{ warning: string | null } | null> {
    const response = await fetch(`/api/funding-awards/${encodeURIComponent(award.id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...patch, ...confirmed, replaces: replacedValues(opened.award, patch) }),
    });
    const body = (await response.json().catch(() => null)) as {
      code?: unknown;
      error?: unknown;
      details?: unknown;
      warning?: unknown;
      claimedAmount?: unknown;
    } | null;
    if (response.ok) return { warning: typeof body?.warning === "string" ? body.warning : null };
    if (body?.code === "amount_below_claims" && typeof body.claimedAmount === "number") {
      const agreed = await confirm({
        headline: "Award amount below claims",
        prompt: "Save the lower amount?",
        consequence: String(body.error),
        confirmLabel: "Save lower amount",
        cancelLabel: "Keep editing",
        tone: "caution",
      });
      return agreed ? send(patch, { confirmedClaimedAmount: body.claimedAmount }) : null;
    }
    throw new Error(
      [body?.error, body?.details].filter((part) => typeof part === "string" && part).join(" ") ||
        "The award was not saved. Your changes are still here."
    );
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    refusal.clear();
    try {
      if (dateIncomplete) throw new FieldError("obligationDueAt", "Finish the obligation date and time, or clear both.");
      const patch = changedFields(initial, draft, calendar);
      if (Object.keys(patch).length === 0) {
        onCancel();
        return;
      }
      setSaving(true);
      onBusy(true);
      const result = await send(patch);
      if (!result) {
        // The amount is the question the person kept. A disabled field cannot take focus.
        flushSync(() => setSaving(false));
        document.getElementById(fieldId("awardedAmount"))?.focus();
        return;
      }
      router.refresh();
      onSaved(result.warning);
    } catch (cause) {
      if (cause instanceof FieldError) return refusal.refuse(cause.field, cause.message);
      setError(
        cause instanceof TypeError || !(cause instanceof Error)
          ? "The save could not be confirmed. Your changes are still here. Check your connection and try again."
          : cause.message
      );
    } finally {
      setSaving(false);
      onBusy(false);
    }
  }

  const select = (
    name: "matchPosture" | "spendingStatus" | "riskFlag",
    label: string,
    options: ReadonlyArray<{ value: string; label: string }>
  ) => (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={fieldId(name)} className="font-semibold text-foreground">
        {label}
      </label>
      <select
        id={fieldId(name)}
        className="module-select"
        value={draft[name]}
        disabled={saving}
        onChange={(event) => update(name, event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );

  const amount = (name: "awardedAmount" | "matchAmount", label: string) => (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={fieldId(name)} className="font-semibold text-foreground">
        {label}
      </label>
      <Input
        id={fieldId(name)}
        inputMode="decimal"
        value={draft[name]}
        disabled={saving}
        onChange={(event) => update(name, event.target.value)}
        {...refusal.propsFor(name)}
      />
      {refusal.noteFor(name)}
    </div>
  );

  return (
    <form ref={formRef} className="mt-3 space-y-3 text-sm" onSubmit={(event) => void save(event)}>
      {hasConditions ? (
        <p>
          <Link className="underline" href={`/grants/award-conditions?awardId=${award.id}`}>
            Change amounts and dates in award conditions
          </Link>
        </p>
      ) : null}
      {isClosed ? (
        <p className="text-muted-foreground">
          To change {hasConditions ? "the" : "the amount, match or"} spending status, an owner or admin must{" "}
          <Link className="underline" href="/grants#grants-awards-reimbursement">
            reopen the award in Grants
          </Link>
          .
        </p>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="min-w-0 space-y-1.5 md:col-span-2">
          <label htmlFor={fieldId("title")} className="font-semibold text-foreground">
            Award name
          </label>
          <Input
            id={fieldId("title")}
            value={draft.title}
            maxLength={160}
            disabled={saving}
            onChange={(event) => update("title", event.target.value)}
            {...refusal.propsFor("title")}
          />
          {refusal.noteFor("title")}
        </div>
        {hasConditions || isClosed ? null : (
          <>
            {amount("awardedAmount", "Award amount")}
            {amount("matchAmount", "Local match")}
          </>
        )}
        {isClosed ? null : (
          <>
            {select("matchPosture", "Matching funds", FUNDING_AWARD_MATCH_POSTURE_OPTIONS)}
            {select("spendingStatus", "Spending status", FUNDING_AWARD_OPEN_SPENDING_STATUS_OPTIONS)}
          </>
        )}
        {select("riskFlag", "Risk flag", FUNDING_AWARD_RISK_FLAG_OPTIONS)}
        {hasConditions ? null : (
          <div className="min-w-0 space-y-1.5">
            <label htmlFor={fieldId("obligationDueAt")} className="font-semibold text-foreground">
              Obligation due{calendar ? ` (${timeZoneInputLabel(calendar)})` : ""}
            </label>
            {calendar ? (
              <Input
                id={fieldId("obligationDueAt")}
                type="datetime-local"
                value={draft.obligationDueAt}
                disabled={saving}
                onChange={(event) => {
                  setDateIncomplete(event.target.validity.badInput);
                  update("obligationDueAt", event.target.value);
                }}
                {...refusal.propsFor("obligationDueAt")}
              />
            ) : (
              <p className="text-muted-foreground">The workspace time zone could not be read. Reload to edit this date.</p>
            )}
            {refusal.noteFor("obligationDueAt")}
          </div>
        )}
      </div>
      <div className="space-y-1.5">
        <label htmlFor={fieldId("notes")} className="font-semibold text-foreground">
          Notes
        </label>
        <Textarea
          id={fieldId("notes")}
          rows={3}
          value={draft.notes}
          maxLength={4000}
          disabled={saving}
          onChange={(event) => update("notes", event.target.value)}
        />
      </div>
      {error ? (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving || unchanged}>
          {saving ? "Saving…" : "Save award"}
        </Button>
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {confirmDialog}
    </form>
  );
}
