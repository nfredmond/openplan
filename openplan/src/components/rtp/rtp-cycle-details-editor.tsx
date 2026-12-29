"use client";

/**
 * Correcting an RTP cycle's own details after it was created.
 *
 * `PATCH /api/rtp-cycles/[rtpCycleId]` has accepted ten fields since it
 * shipped. Its only caller was the phase control, which sends `{ status }` —
 * so the other nine were settable exactly once, in the creation form, and were
 * uncorrectable forever after. An agency that mistyped its public review
 * window, its horizon years, or its plan title had no way to fix any of it,
 * and a cycle pinned at the wrong coordinates could be neither moved nor
 * un-pinned, despite the route's own comment promising it could.
 *
 * Everything here is a field the route already validated and already
 * authorized. This is the missing control, not a new capability.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Loader2, PencilLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useInlineFormFocus } from "@/components/projects/use-inline-form-focus";
import { describeRequestFailure } from "@/lib/http/request-failure";
import { changedFields, type FieldKind } from "@/lib/api/changed-fields";
import { reviewWindowProblem } from "@/lib/rtp/review-window";
import { UTC_TIME_ZONE, dateTimeInputOf, workspaceZoneLabel, typedInstant, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

export type RtpCycleDetailsEditorProps = {
  rtpCycleId: string;
  financialOnly?: boolean;
  initialTitle: string;
  initialGeographyLabel: string | null;
  initialHorizonStartYear: number | null;
  initialHorizonEndYear: number | null;
  initialFinancialBasisYear: number | null;
  /** A fraction, as stored: 0.035 is 3.5%. */
  initialAnnualInflationRate: number | null;
  initialAdoptionTargetDate: string | null;
  initialPublicReviewOpenAt: string | null;
  initialPublicReviewCloseAt: string | null;
  initialSummary: string | null;
  initialAnchorLatitude: number | null;
  initialAnchorLongitude: number | null;
  /**
   * The workspace's calendar. The review window is shown and entered on its
   * clock, or on UTC without one. It was the browser's, so opening and saving
   * the form from another zone moved the window the plan prints.
   */
  calendar: WorkspaceCalendar | null;
};

function toDateInput(value: string | null): string {
  if (!value) return "";
  // The column is a DATE; a full timestamp may arrive from the row.
  return value.slice(0, 10);
}

function numberToInput(value: number | null): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

/** The stored rate as a percent. The column keeps five decimals of the fraction. */
function rateToPercent(rate: number | null): number | null {
  return rate === null ? null : Number((rate * 100).toFixed(3));
}

/** The details as the inputs hold them, keyed as the route names them. */
function detailsOf(props: RtpCycleDetailsEditorProps, timeZone: string) {
  return {
    title: props.initialTitle,
    geographyLabel: props.initialGeographyLabel ?? "",
    horizonStartYear: numberToInput(props.initialHorizonStartYear),
    horizonEndYear: numberToInput(props.initialHorizonEndYear),
    financialBasisYear: numberToInput(props.initialFinancialBasisYear),
    annualInflationRate: numberToInput(rateToPercent(props.initialAnnualInflationRate)),
    adoptionTargetDate: toDateInput(props.initialAdoptionTargetDate),
    publicReviewOpenAt: dateTimeInputOf(props.initialPublicReviewOpenAt, timeZone),
    publicReviewCloseAt: dateTimeInputOf(props.initialPublicReviewCloseAt, timeZone),
    summary: props.initialSummary ?? "",
    anchorLatitude: numberToInput(props.initialAnchorLatitude),
    anchorLongitude: numberToInput(props.initialAnchorLongitude),
  };
}
type Details = ReturnType<typeof detailsOf>;
type Field = keyof Details;

/** What the page read for each field, in the form the plan stores it. */
function storedDetails(props: RtpCycleDetailsEditorProps): Record<Field, string | number | null> {
  return {
    title: props.initialTitle,
    geographyLabel: props.initialGeographyLabel,
    horizonStartYear: props.initialHorizonStartYear,
    horizonEndYear: props.initialHorizonEndYear,
    financialBasisYear: props.initialFinancialBasisYear,
    annualInflationRate: props.initialAnnualInflationRate,
    adoptionTargetDate: props.initialAdoptionTargetDate,
    publicReviewOpenAt: props.initialPublicReviewOpenAt,
    publicReviewCloseAt: props.initialPublicReviewCloseAt,
    summary: props.initialSummary,
    anchorLatitude: props.initialAnchorLatitude,
    anchorLongitude: props.initialAnchorLongitude,
  };
}

/** Each entry is saved together, because the plan holds both halves of a pair or neither. */
const SAVED_TOGETHER: Field[][] = [
  ["title"], ["geographyLabel"], ["horizonStartYear", "horizonEndYear"], ["financialBasisYear"], ["annualInflationRate"], ["adoptionTargetDate"],
  ["publicReviewOpenAt", "publicReviewCloseAt"], ["summary"], ["anchorLatitude", "anchorLongitude"],
];

const INPUT_IDS: Record<Field, string> = {
  title: "rtp-edit-title",
  geographyLabel: "rtp-edit-geography",
  horizonStartYear: "rtp-edit-horizon-start",
  horizonEndYear: "rtp-edit-horizon-end",
  financialBasisYear: "rtp-edit-basis-year",
  annualInflationRate: "rtp-edit-inflation-rate",
  adoptionTargetDate: "rtp-edit-adoption",
  publicReviewOpenAt: "rtp-edit-review-open",
  publicReviewCloseAt: "rtp-edit-review-close",
  summary: "rtp-edit-summary",
  anchorLatitude: "rtp-edit-lat",
  anchorLongitude: "rtp-edit-lon",
};

const FIELD_KINDS: Partial<Record<Field, FieldKind>> = {
  horizonStartYear: "number", horizonEndYear: "number", financialBasisYear: "number", annualInflationRate: "number", anchorLatitude: "number", anchorLongitude: "number",
};

/** An answer that cannot be saved as typed, and the input it belongs to. */
type Problem = { field: Field; message: string };

/** Three decimals of a percent is all the plan stores. */
const RATE_PATTERN = /^\d*\.?\d{0,3}$/;

/** The same limits the route holds, said beside the input they are about. */
function problemWith(field: Field, text: string, details: Details): Problem | null {
  const partner = (other: Field) => details[other].trim();
  if (field === "title" && !text) return { field, message: "A plan needs a title." };
  if ((field === "horizonStartYear" || field === "horizonEndYear" || field === "financialBasisYear") && text &&
    (!Number.isInteger(Number(text)) || Number(text) < 1900 || Number(text) > 2200)) {
    return { field, message: "Enter a year between 1900 and 2200." };
  }
  if (field === "annualInflationRate" && text && !(RATE_PATTERN.test(text) && Number(text) <= 100)) {
    return { field, message: "Enter a percent from 0 to 100, such as 2.5, with up to three decimals." };
  }
  if (field === "horizonStartYear" || field === "horizonEndYear") {
    const start = partner("horizonStartYear");
    const end = partner("horizonEndYear");
    if (!text && (start || end)) return { field, message: "Enter both horizon years, or leave both blank." };
    if (field === "horizonEndYear" && start && end && Number(end) < Number(start)) {
      return { field, message: "The last year cannot come before the first year." };
    }
  }
  if (field === "anchorLatitude" || field === "anchorLongitude") {
    const limit = field === "anchorLatitude" ? 90 : 180;
    if (!text && (partner("anchorLatitude") || partner("anchorLongitude"))) {
      return { field, message: "Enter both a map pin latitude and longitude, or clear both to remove the pin." };
    }
    if (text && !(Math.abs(Number(text)) <= limit)) return { field, message: `Enter a number between -${limit} and ${limit}.` };
  }
  return null;
}

export function RtpCycleDetailsEditor(props: RtpCycleDetailsEditorProps) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [isRefreshing, startRefresh] = useTransition();
  const { formRef, triggerRef } = useInlineFormFocus<HTMLButtonElement>(isOpen);

  if (!isOpen) {
    return (
      // Not `disabled` while the saved plan loads: that would drop the keyboard focus the closing form returns here.
      <Button
        ref={triggerRef} type="button" variant="outline" size="sm" className="aria-disabled:opacity-50"
        aria-disabled={isRefreshing} onClick={() => { if (!isRefreshing) setIsOpen(true); }}
      >
        <PencilLine className="mr-1.5 h-4 w-4" />
        {props.financialOnly ? "Edit base year and inflation" : "Edit plan details"}
      </Button>
    );
  }
  // Mounted on opening, so the form always starts from the plan as this page last read it.
  return (
    <RtpCycleDetailsForm
      {...props}
      ref={formRef}
      onClose={() => setIsOpen(false)}
      onSaved={() => {
        setIsOpen(false);
        startRefresh(() => router.refresh());
      }}
    />
  );
}

function RtpCycleDetailsForm({
  ref, onClose, onSaved, ...props
}: RtpCycleDetailsEditorProps & { ref: React.Ref<HTMLFormElement>; onClose: () => void; onSaved: () => void }) {
  const { rtpCycleId } = props;
  // The clock the times were shown on when the form opened, which is the one a typed time is read on.
  const [calendar] = useState(props.calendar);
  const timeZone = calendar?.timeZone ?? UTC_TIME_ZONE;
  const zoneLabel = workspaceZoneLabel(calendar);
  const [details, setDetails] = useState(() => detailsOf(props, timeZone));
  // What this form was opened on. Kept, because the page can refresh underneath it.
  const [opened] = useState(() => ({ shown: details, stored: storedDetails(props) }));
  const [isSaving, setIsSaving] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [error, setError] = useState<string | null>(null);

  useLeaveWarning(Object.keys(changedFields(opened.shown, details, FIELD_KINDS)).length > 0);

  /** One input's value, and its mark and message when it is the one to correct. */
  const control = (field: Field) => ({
    id: INPUT_IDS[field],
    value: details[field],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const { value } = event.target;
      setDetails((current) => ({ ...current, [field]: value }));
    },
    "aria-invalid": problem?.field === field ? true : undefined,
    "aria-describedby": problem?.field === field ? "rtp-edit-problem" : undefined,
  });
  const problemAt = (field: Field) => problem?.field === field
    ? <p id="rtp-edit-problem" role="alert" className="text-sm text-destructive">{problem.message}</p>
    : null;

  function refuse(found: Problem) {
    setProblem(found);
    document.getElementById(INPUT_IDS[found.field])?.focus();
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setProblem(null);

    // Only what was changed here is checked and sent, so anything a colleague
    // saved since stays.
    const edited = changedFields(opened.shown, details, FIELD_KINDS);
    const changed = SAVED_TOGETHER.filter((fields) => fields.some((field) => field in edited)).flat();
    if (changed.length === 0) {
      onClose();
      return;
    }

    // `null`, not `undefined`: an emptied field means "clear this".
    const changes: Partial<Record<Field, string | number | null>> = {};
    for (const field of changed) {
      const text = details[field].trim();
      const found = problemWith(field, text, details);
      if (found) return refuse(found);
      if (!(field in edited)) {
        // The untouched half of a pair goes back exactly as stored.
        changes[field] = opened.stored[field];
      } else if (field === "publicReviewOpenAt" || field === "publicReviewCloseAt") {
        try {
          changes[field] = typedInstant(text, timeZone, field === "publicReviewOpenAt" ? "when public review opens" : "when public review closes");
        } catch (caught) {
          return refuse({ field, message: caught instanceof Error ? caught.message : "Enter a date and time." });
        }
      } else {
        changes[field] = !text ? null : field === "annualInflationRate" ? Number((Number(text) / 100).toFixed(5)) : FIELD_KINDS[field] === "number" ? Number(text) : text;
      }
    }
    const window = changed.includes("publicReviewOpenAt") ? reviewWindowProblem(details.publicReviewOpenAt, details.publicReviewCloseAt) : null;
    if (window) return refuse(window);

    setIsSaving(true);

    try {
      const response = await fetch(`/api/rtp-cycles/${rtpCycleId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...changes, replaces: Object.fromEntries(changed.map((field) => [field, opened.stored[field]])) }),
      });

      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "The plan details were not saved. Try again.");
      }

      onSaved();
    } catch (caught) {
      setError(describeRequestFailure(caught, "save the plan details"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <form ref={ref} onSubmit={handleSubmit} className="rounded-[0.5rem] border border-border/60 bg-muted/20 p-4"><fieldset disabled={isSaving} className="min-w-0 space-y-3">
      <h2 className="min-w-0 break-words [overflow-wrap:anywhere] text-xs font-semibold text-muted-foreground">{props.financialOnly ? "Plan base year and inflation" : "Plan details"}</h2>

      {!props.financialOnly && <>
        <div className="space-y-1">
          <label htmlFor="rtp-edit-title" className="text-xs font-medium text-foreground">
            Plan title
          </label>
          <Input {...control("title")} maxLength={160} required />
          {problemAt("title")}
        </div>

        <div className="space-y-1">
          <label htmlFor="rtp-edit-geography" className="text-xs font-medium text-foreground">
            Geography label
          </label>
          <Input {...control("geographyLabel")} maxLength={160} />
          {problemAt("geographyLabel")}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="rtp-edit-horizon-start" className="text-xs font-medium text-foreground">
              Horizon start year
            </label>
            <Input {...control("horizonStartYear")} type="number" />
            {problemAt("horizonStartYear")}
          </div>
          <div className="space-y-1">
            <label htmlFor="rtp-edit-horizon-end" className="text-xs font-medium text-foreground">
              Horizon end year
            </label>
            <Input {...control("horizonEndYear")} type="number" />
            {problemAt("horizonEndYear")}
          </div>
        </div>
      </>}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor={INPUT_IDS.financialBasisYear} className="text-xs font-medium text-foreground">
            Base year for costs
          </label>
          <Input {...control("financialBasisYear")} type="number" />
          {problemAt("financialBasisYear")}
        </div>
        <div className="space-y-1">
          <label htmlFor={INPUT_IDS.annualInflationRate} className="text-xs font-medium text-foreground">
            Annual inflation rate (%)
          </label>
          <Input {...control("annualInflationRate")} inputMode="decimal" />
          {problemAt("annualInflationRate")}
        </div>
      </div>

      {!props.financialOnly && <>
        <div className="space-y-1">
          <label htmlFor="rtp-edit-adoption" className="text-xs font-medium text-foreground">
            Adoption target date
          </label>
          <Input {...control("adoptionTargetDate")} type="date" />
          {problemAt("adoptionTargetDate")}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="rtp-edit-review-open" className="text-xs font-medium text-foreground">
              Public review opens ({zoneLabel})
            </label>
            <Input {...control("publicReviewOpenAt")} type="datetime-local" />
            {problemAt("publicReviewOpenAt")}
          </div>
          <div className="space-y-1">
            <label htmlFor="rtp-edit-review-close" className="text-xs font-medium text-foreground">
              Public review closes ({zoneLabel})
            </label>
            <Input {...control("publicReviewCloseAt")} type="datetime-local" />
            {problemAt("publicReviewCloseAt")}
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="rtp-edit-summary" className="text-xs font-medium text-foreground">
            Summary
          </label>
          <Textarea {...control("summary")} rows={3} maxLength={4000} />
          {problemAt("summary")}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="rtp-edit-lat" className="text-xs font-medium text-foreground">
              Map pin latitude
            </label>
            <Input {...control("anchorLatitude")} />
            {problemAt("anchorLatitude")}
          </div>
          <div className="space-y-1">
            <label htmlFor="rtp-edit-lon" className="text-xs font-medium text-foreground">
              Map pin longitude
            </label>
            <Input {...control("anchorLongitude")} />
            {problemAt("anchorLongitude")}
          </div>
          <p className="text-label text-muted-foreground sm:col-span-2">
            Clearing both removes this plan&apos;s pin from the shared map.
          </p>
        </div>
      </>}

      {error ? (
        <p role="alert" className="rounded-[0.5rem] border border-red-300/80 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </p>
      ) : null}

      <div className="flex items-center gap-2">
        <Button type="submit" size="sm">
          {isSaving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
          Save details
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </fieldset></form>
  );
}
