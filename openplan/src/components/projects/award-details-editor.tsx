"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { moneyCents, moneyFromCents } from "@/lib/money/optional-amount";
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
  workspaceCalendar: WorkspaceCalendar | null;
};

/** Up to twelve whole digits and two decimals, the size of the award's money columns. */
const TYPED_AMOUNT = /^\$?(\d{1,12}|\d{1,3}(?:,\d{3}){1,3})(\.\d{1,2})?$/;

function typedAmount(value: string, label: string): number {
  const text = value.trim();
  if (!TYPED_AMOUNT.test(text)) {
    throw new Error(`Enter the ${label} as a number with no more than two decimals. Use 0 for none.`);
  }
  return Number(text.replace(/[$,]/g, ""));
}

function toDraft(award: EditableAward, workspaceCalendar: WorkspaceCalendar | null): Draft {
  return {
    title: award.title,
    awardedAmount: String(moneyFromCents(moneyCents(award.awarded_amount ?? 0))),
    matchAmount: String(moneyFromCents(moneyCents(award.match_amount ?? 0))),
    matchPosture: award.match_posture ?? "",
    obligationDueAt: workspaceCalendar ? dateTimeInputOf(award.obligation_due_at, workspaceCalendar.timeZone) : "",
    spendingStatus: award.spending_status ?? "",
    riskFlag: award.risk_flag ?? "",
    notes: award.notes ?? "",
  };
}

/** Only what changed, so an untouched value keeps its exact stored form. */
function changedFields(initial: Draft, draft: Draft, calendar: WorkspaceCalendar | null): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (draft.title.trim() !== initial.title.trim()) {
    if (!draft.title.trim()) throw new Error("Enter a name.");
    patch.title = draft.title.trim();
  }
  for (const [name, label] of [
    ["awardedAmount", "award amount"],
    ["matchAmount", "match amount"],
  ] as const) {
    if (draft[name].trim() === initial[name]) continue;
    const amount = typedAmount(draft[name], label);
    if (amount !== Number(initial[name])) patch[name] = amount;
  }
  for (const name of ["matchPosture", "spendingStatus", "riskFlag"] as const) {
    if (draft[name] !== initial[name]) patch[name] = draft[name];
  }
  if (calendar && draft.obligationDueAt !== initial.obligationDueAt) {
    const instant = draft.obligationDueAt ? instantFromWallClock(draft.obligationDueAt, calendar.timeZone) : null;
    // A clock change skips an hour. Ask, rather than save a time nobody typed.
    if (draft.obligationDueAt && dateTimeInputOf(instant, calendar.timeZone) !== draft.obligationDueAt) {
      throw new Error("That obligation time does not exist on that day. Choose another time.");
    }
    patch.obligationDueAt = instant;
  }
  if (draft.notes.trim() !== initial.notes.trim()) patch.notes = draft.notes.trim() || null;
  return patch;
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
  const [message, setMessage] = useState<string | null>(null);

  return (
    <>
      <details className="mt-3" open={open}>
        <summary
          className="cursor-pointer text-sm font-semibold text-foreground"
          onClick={(event) => {
            event.preventDefault();
            if (busy) return;
            setMessage(null);
            setOpen(!open);
          }}
        >
          Edit award
        </summary>
        {open ? (
          <AwardForm
            {...props}
            onBusy={setBusy}
            onCancel={() => setOpen(false)}
            onSaved={(next) => {
              setOpen(false);
              setMessage(next);
            }}
          />
        ) : null}
      </details>
      {message ? (
        <p role="status" className="mt-2 text-sm text-emerald-700 dark:text-emerald-300">
          {message}
        </p>
      ) : null}
    </>
  );
}

function AwardForm({
  award,
  workspaceCalendar,
  onBusy,
  onCancel,
  onSaved,
}: Props & { onBusy: (busy: boolean) => void; onCancel: () => void; onSaved: (message: string) => void }) {
  const router = useRouter();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [initial] = useState(() => toDraft(award, workspaceCalendar));
  const [draft, setDraft] = useState(initial);
  const [dateIncomplete, setDateIncomplete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasConditions = Boolean(award.latest_handoff_revision_id);
  const isClosed = award.spending_status === FUNDING_AWARD_CLOSED_SPENDING_STATUS;
  const fieldId = (name: keyof Draft) => `award-details-${award.id}-${name}`;
  const unchanged = !dateIncomplete && (Object.keys(draft) as Array<keyof Draft>).every((name) => draft[name] === initial[name]);

  function update(name: keyof Draft, value: string) {
    setDraft((previous) => ({ ...previous, [name]: value }));
    setError(null);
  }

  async function send(patch: Record<string, unknown>): Promise<string | null> {
    const response = await fetch(`/api/funding-awards/${encodeURIComponent(award.id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    });
    const body = (await response.json().catch(() => null)) as {
      code?: unknown;
      error?: unknown;
      details?: unknown;
      warning?: unknown;
      claimedAmount?: unknown;
    } | null;
    if (response.ok) return ["Award saved.", body?.warning].filter((part) => typeof part === "string").join(" ");
    if (body?.code === "amount_below_claims" && typeof body.claimedAmount === "number") {
      const agreed = await confirm({
        headline: "Award amount below claims",
        prompt: "Save the lower amount?",
        consequence: String(body.error),
        confirmLabel: "Save lower amount",
        cancelLabel: "Keep editing",
        tone: "caution",
      });
      return agreed ? send({ ...patch, confirmedClaimedAmount: body.claimedAmount }) : null;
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
    try {
      if (dateIncomplete) throw new Error("Finish the obligation date and time, or clear both.");
      const patch = changedFields(initial, draft, workspaceCalendar);
      if (Object.keys(patch).length === 0) {
        onCancel();
        return;
      }
      setSaving(true);
      onBusy(true);
      const message = await send(patch);
      if (message === null) return;
      router.refresh();
      onSaved(message);
    } catch (cause) {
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
      />
    </div>
  );

  return (
    <form className="mt-3 space-y-3 text-sm" onSubmit={(event) => void save(event)}>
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
          />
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
              Obligation due{workspaceCalendar ? ` (${timeZoneInputLabel(workspaceCalendar)})` : ""}
            </label>
            {workspaceCalendar ? (
              <Input
                id={fieldId("obligationDueAt")}
                type="datetime-local"
                value={draft.obligationDueAt}
                disabled={saving}
                onChange={(event) => {
                  setDateIncomplete(event.target.validity.badInput);
                  update("obligationDueAt", event.target.value);
                }}
              />
            ) : (
              <p className="text-muted-foreground">The workspace time zone could not be read. Reload to edit this date.</p>
            )}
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
