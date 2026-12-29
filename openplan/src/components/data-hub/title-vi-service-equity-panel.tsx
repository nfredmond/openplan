"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Scale } from "lucide-react";

import { Button } from "@/components/ui/button";

import { downloadText } from "@/lib/export/download";
import type {
  MeasureComparison,
  ServiceEquityComparison,
  ServiceEquityResult,
} from "@/lib/title-vi/service-equity";
import type { TitleViPolicy, TractDefinitionMethod } from "@/lib/title-vi/policy";
import {
  SERVICE_EQUITY_NOT_A_FINDING,
  buildServiceEquityCsv,
  thresholdResultLabel,
} from "@/lib/title-vi/service-equity-csv";

/**
 * TITLE VI SERVICE EQUITY — the panel a planner actually reaches.
 *
 * ============================================ WHAT IT WILL NOT LET YOU DO
 *
 * It offers NO default thresholds and no "typical" starting policy to accept.
 * FTA C 4702.1B thresholds are values an agency's board adopts and publishes; a
 * number a planner clicked past is a number nobody adopted, and on a published
 * finding it would be indistinguishable from one that was. Every threshold
 * field starts empty, and the analysis refuses until they are recorded.
 *
 * ============================================== HOW IT SHOWS A DIFFERENCE
 *
 * A negative relative difference ALWAYS means the focus group is worse off,
 * whichever direction the underlying measure improves in — `service-equity.ts`
 * does that signing, and this panel must not re-derive it. Rendering the raw
 * gap would report minority areas waiting twice as long as an advantage, which
 * is the single worst thing this screen could say.
 *
 * A verdict badge appears ONLY when the agency adopted a threshold. Without one
 * the difference is shown as a number and named nothing.
 */

type PolicyBody = { policy: TitleViPolicy | null; gaps: string[]; canEdit: boolean };
type EquityBody = {
  serviceDay: string;
  availableServiceDays: string[];
  /** The transit feed version measured. Absent when no feed is ready. */
  feedVersionId?: string | null;
  feedName?: string;
  excludedFeeds?: string[];
  tractServiceComputedAt: string | null;
  /** The adopted policy the result was measured under. */
  policy?: TitleViPolicy | null;
  result: ServiceEquityResult | { ok: false; refusal: { code: string; message: string } };
};

const SERVICE_DAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

function formatDifference(measure: MeasureComparison): string {
  if (measure.thresholdDifference === null) return "—";
  const value = measure.thresholdDifference;
  const suffix = measure.thresholdMeasure === "percentage_points" ? " percentage points" : "%";
  return `${value > 0 ? "+" : ""}${value}${suffix}`;
}

function differenceTone(measure: MeasureComparison): string {
  if (measure.thresholdDifference === null) return "text-muted-foreground";
  if (measure.exceedsAdoptedThreshold) return "text-red-600 dark:text-red-400";
  return measure.thresholdDifference < 0
    ? "text-amber-600 dark:text-amber-400"
    : "text-emerald-700 dark:text-emerald-300";
}

function MeasureTable({
  title,
  measures,
  focusLabel,
  adoptedThresholdPct,
}: {
  title: string;
  measures: MeasureComparison[];
  focusLabel: string;
  adoptedThresholdPct: number | null;
}) {
  return (
    <div className="overflow-x-auto">
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="py-1 pr-3">Measure</th>
            <th className="py-1 pr-3">{focusLabel}</th>
            <th className="py-1 pr-3">Rest of service area</th>
            <th className="py-1 pr-3">Difference
              <span className="block font-normal">{measures[0]?.thresholdMeasure === "percentage_points" ? "Percentage points" : "Relative percent"}</span>
            </th>
            <th className="py-1">Against adopted threshold</th>
          </tr>
        </thead>
        <tbody>
          {measures.map((measure) => (
            <tr key={measure.measure.key} className="border-t border-border/60">
              <td className="py-1.5 pr-3">
                {measure.measure.label}
                <span className="block text-xs text-muted-foreground">
                  {measure.measure.unit}
                  {measure.measure.direction === "lower_is_better" ? " · lower is better" : ""}
                </span>
              </td>
              <td className="py-1.5 pr-3 tabular-nums">{measure.focusValue ?? "—"}</td>
              <td className="py-1.5 pr-3 tabular-nums">{measure.comparisonValue ?? "—"}</td>
              <td className={`py-1.5 pr-3 tabular-nums ${differenceTone(measure)}`}>
                {formatDifference(measure)}
              </td>
              <td className="py-1.5 text-xs">
                <span
                  className={
                    measure.exceedsAdoptedThreshold
                      ? "font-semibold text-red-600 dark:text-red-400"
                      : "text-muted-foreground"
                  }
                >
                  {thresholdResultLabel(measure, adoptedThresholdPct)}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Comparison({
  comparison,
  policy,
  feed,
}: {
  comparison: ServiceEquityComparison;
  policy: TitleViPolicy;
  feed: Parameters<typeof buildServiceEquityCsv>[2];
}) {
  const download = () =>
    downloadText(
      buildServiceEquityCsv(comparison, policy, feed),
      // The day of the comparison on screen, not the day picked in the menu.
      `title-vi-service-equity-${comparison.serviceDay}.csv`,
      "text/csv;charset=utf-8"
    );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 max-w-3xl text-sm text-muted-foreground">{comparison.classificationBasis}</p>
        <Button type="button" variant="outline" size="sm" onClick={download}>
          <Download className="h-4 w-4" />
          Download CSV
        </Button>
      </div>

      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">Minority tracts</dt>
          <dd className="tabular-nums">{comparison.minorityFocus.tracts}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Residents in them</dt>
          <dd className="tabular-nums">{comparison.minorityFocus.population.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">With no stop at all</dt>
          <dd className="tabular-nums">
            {comparison.minorityFocus.populationWithNoService.toLocaleString("en-US")}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Service-area minority share</dt>
          <dd className="tabular-nums">
            {comparison.serviceAreaMinoritySharePct === null
              ? "—"
              : `${comparison.serviceAreaMinoritySharePct}%`}
          </dd>
        </div>
      </dl>

      <MeasureTable
        title="Minority tracts compared with the rest of the service area"
        measures={comparison.minorityMeasures}
        focusLabel="Minority tracts"
        adoptedThresholdPct={policy.disparateImpactThresholdPct}
      />
      <MeasureTable
        title="Low-income tracts compared with the rest of the service area"
        measures={comparison.lowIncomeMeasures}
        focusLabel="Low-income tracts"
        adoptedThresholdPct={policy.disproportionateBurdenThresholdPct}
      />

      <div className="rounded-[0.5rem] border border-border/60 bg-muted/30 p-3">
        <p className="mb-1 text-xs font-semibold text-muted-foreground">
          Service equity interpretation limits
        </p>
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          {comparison.disclosures.map((line) => (
            <li key={line}>{line}</li>
          ))}
          <li>{SERVICE_EQUITY_NOT_A_FINDING}</li>
        </ul>
      </div>
    </div>
  );
}

/** The policy form's number boxes, in the order they appear, named as a refusal names them. */
const POLICY_NUMBER_LABELS = {
  minorityThresholdPct: "minority threshold",
  lowIncomeThresholdPct: "low-income threshold",
  disparateImpactThresholdPct: "disparate-impact threshold",
  disproportionateBurdenThresholdPct: "disproportionate-burden threshold",
  standardPeakHeadwayMinutes: "peak headway",
  standardSpanHours: "span",
} as const;
type PolicyNumberField = keyof typeof POLICY_NUMBER_LABELS;
const POLICY_NUMBER_FIELDS = Object.keys(POLICY_NUMBER_LABELS) as PolicyNumberField[];
/** A tract threshold is sent only when its definition is a fixed percentage. */
const FIXED_THRESHOLD_METHOD: Partial<Record<PolicyNumberField, "minorityDefinitionMethod" | "lowIncomeDefinitionMethod">> = {
  minorityThresholdPct: "minorityDefinitionMethod",
  lowIncomeThresholdPct: "lowIncomeDefinitionMethod",
};
// `parseFloat` read "1,000" as 1 and "20%" as 20.
const PLAIN_NUMBER = /^(\d+\.?\d*|\.\d+)$/;

export function TitleViServiceEquityPanel({
  workspaceId,
  today,
  readOnly = false,
  feedVersionRevision = "",
}: {
  workspaceId: string;
  /** `YYYY-MM-DD` from the server, so an adoption date never depends on a browser clock. */
  today: string;
  readOnly?: boolean;
  /** Current adopted feed identities from the scoped server read. */
  feedVersionRevision?: string;
}) {
  const [policy, setPolicy] = useState<PolicyBody | null>(null);
  const [equity, setEquity] = useState<EquityBody | null>(null);
  const [serviceDay, setServiceDay] = useState<string>("monday");
  const [error, setError] = useState<string | null>(null);
  const [equityError, setEquityError] = useState<string | null>(null);
  const equityGeneration = useRef(0);
  const invalidateEquity = useCallback(() => { equityGeneration.current++; }, []);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refusedEntry, setRefusedEntry] = useState<{ field: PolicyNumberField; text: string; message: string } | null>(null);

  const [form, setForm] = useState({
    adoptedOn: today,
    adoptedBy: "",
    boardActionReference: "",
    minorityDefinitionMethod: "service_area_average" as TractDefinitionMethod,
    minorityThresholdPct: "",
    lowIncomeDefinitionMethod: "service_area_average" as TractDefinitionMethod,
    lowIncomeThresholdPct: "",
    disparateImpactThresholdPct: "",
    disparateImpactMeasure: "",
    disproportionateBurdenMeasure: "",
    disproportionateBurdenThresholdPct: "",
    standardPeakHeadwayMinutes: "",
    standardSpanHours: "",
  });

  const loadPolicy = useCallback(async () => {
    try {
      const response = await fetch(`/api/title-vi/policy?workspaceId=${workspaceId}`);
      if (!response.ok) {
        setError("Could not read the adopted Title VI policy.");
        return;
      }
      setPolicy((await response.json()) as PolicyBody);
    } catch {
      setError("Could not read the adopted Title VI policy.");
    }
  }, [workspaceId]);

  const loadEquity = useCallback(
    async (day: string) => {
      const generation = ++equityGeneration.current;
      setEquity(null);
      setEquityError(null);
      try {
        const response = await fetch(
          `/api/title-vi/service-equity?workspaceId=${workspaceId}&serviceDay=${day}`,
          { cache: "no-store" }
        );
        if (!response.ok) {
          const body = (await response.json().catch(() => ({}))) as { error?: string; hint?: string };
          if (generation !== equityGeneration.current) return;
          setEquityError(body.hint ? `${body.error ?? "Read failed"} ${body.hint}` : body.error ?? "Read failed");
          return;
        }
        const body = (await response.json()) as EquityBody;
        if (generation !== equityGeneration.current) return;
        setEquity(body);
      } catch {
        if (generation !== equityGeneration.current) return;
        setEquityError("Could not compare service equity.");
      }
    },
    [workspaceId]
  );

  useEffect(() => {
    void loadPolicy();
  }, [loadPolicy]);

  useEffect(() => {
    let active = true;
    // Defer the loading state until after this render. A replacement feed or
    // service-day read supersedes an older response without erasing policy edits.
    void Promise.resolve().then(() => { if (active) void loadEquity(serviceDay); });
    return () => { active = false; invalidateEquity(); };
  }, [loadEquity, serviceDay, feedVersionRevision, invalidateEquity]);

  // The refusal lasts until the planner changes the entry it names.
  const refused = refusedEntry && form[refusedEntry.field] === refusedEntry.text ? refusedEntry : null;

  async function adopt() {
    // Read every box first. A blank box means none is adopted. An entry that
    // is not a number is refused: sent as blank, the new adoption would
    // replace the current policy with no threshold and say nothing.
    const read: Partial<Record<PolicyNumberField, number | null>> = {};
    for (const field of POLICY_NUMBER_FIELDS) {
      const method = FIXED_THRESHOLD_METHOD[field];
      if (method && form[method] !== "fixed_threshold") {
        read[field] = null;
        continue;
      }
      const text = form[field].trim();
      if (text !== "" && !PLAIN_NUMBER.test(text)) {
        setRefusedEntry({
          field,
          text: form[field],
          message: `Give the ${POLICY_NUMBER_LABELS[field]} as a plain number, with no commas or symbols.`,
        });
        document.getElementById(`title-vi-${field}`)?.focus();
        return;
      }
      read[field] = text === "" ? null : Number(text);
    }
    setRefusedEntry(null);
    for (const field of ["disparateImpact", "disproportionateBurden"] as const) {
      if (read[`${field}ThresholdPct`] != null && !form[`${field}Measure`]) {
        setError("Choose the measure named in the adopted policy.");
        document.getElementById(`title-vi-${field}Measure`)?.focus();
        return;
      }
    }
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/title-vi/policy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          adoptedOn: form.adoptedOn,
          adoptedBy: form.adoptedBy.trim(),
          boardActionReference: form.boardActionReference.trim() || null,
          minorityDefinitionMethod: form.minorityDefinitionMethod,
          lowIncomeDefinitionMethod: form.lowIncomeDefinitionMethod,
          disparateImpactMeasure: read.disparateImpactThresholdPct == null ? null : form.disparateImpactMeasure,
          disproportionateBurdenMeasure: read.disproportionateBurdenThresholdPct == null ? null : form.disproportionateBurdenMeasure,
          ...read,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string; detail?: string };
      if (!response.ok) {
        setError(body.detail ?? body.error ?? "Could not record the policy.");
        return;
      }
      setEditing(false);
      await loadPolicy();
      await loadEquity(serviceDay);
    } catch {
      setError("Could not confirm the adoption. Check the current policy before trying again.");
    } finally {
      setSaving(false);
    }
  }

  const result = equity?.result;

  return (
    <article className="module-section-surface" data-testid="title-vi-service-equity-panel">
      <div className="module-section-header">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">
            <Scale className="h-5 w-5" />
          </span>
          <div>
            <h2 className="module-section-title">Title VI service equity</h2>
            <p className="module-section-subtitle">
              Compares transit service in your minority and low-income tracts with the rest of your
              service area, against the thresholds your agency adopted.
            </p>
          </div>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mb-4 rounded-[0.5rem] border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          {error}
        </p>
      ) : null}

      {/* ---- The adopted policy ------------------------------------------- */}
      <section className="mb-5 rounded-[0.5rem] border border-border/60 p-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold">Adopted Title VI policy</h3>
          {policy?.canEdit && !readOnly ? (
            <button
              type="button"
              className="text-xs underline"
              onClick={() => setEditing((open) => !open)}
            >
              {editing ? "Cancel" : policy.policy ? "Record a new adoption" : "Record your adopted policy"}
            </button>
          ) : null}
        </div>

        {policy?.policy ? (
          <p className="mt-1 text-sm text-muted-foreground">
            Adopted {policy.policy.adoptedOn} by {policy.policy.adoptedBy}
            {policy.policy.boardActionReference ? ` (${policy.policy.boardActionReference})` : ""}.
          </p>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">
            No adopted policy is recorded. OpenPlan supplies no default thresholds. They are values
            your agency adopts and publishes.
          </p>
        )}

        {/* With no policy, the only gap is the sentence above. Listing it
            again said the same thing twice. */}
        {policy?.policy && policy.gaps.length ? (
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            {policy.gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        ) : null}

        {editing ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs">
              Adoption date
              <input
                type="date"
                className="mt-1 w-full rounded border border-border bg-background p-1.5 text-sm"
                value={form.adoptedOn}
                onChange={(event) => setForm((f) => ({ ...f, adoptedOn: event.target.value }))}
              />
            </label>
            <label className="text-xs">
              Adopted by
              <input
                className="mt-1 w-full rounded border border-border bg-background p-1.5 text-sm"
                placeholder="e.g. Board of Directors"
                value={form.adoptedBy}
                onChange={(event) => setForm((f) => ({ ...f, adoptedBy: event.target.value }))}
              />
            </label>
            <label className="text-xs">
              Board action reference
              <input
                className="mt-1 w-full rounded border border-border bg-background p-1.5 text-sm"
                placeholder="e.g. Resolution 2026-04"
                value={form.boardActionReference}
                onChange={(event) =>
                  setForm((f) => ({ ...f, boardActionReference: event.target.value }))
                }
              />
            </label>
            <label className="text-xs">
              Minority tract definition
              <select
                className="mt-1 w-full rounded border border-border bg-background p-1.5 text-sm"
                value={form.minorityDefinitionMethod}
                onChange={(event) =>
                  setForm((f) => ({
                    ...f,
                    minorityDefinitionMethod: event.target.value as TractDefinitionMethod,
                  }))
                }
              >
                <option value="service_area_average">Above the service-area average</option>
                <option value="fixed_threshold">Above a fixed percentage</option>
              </select>
            </label>
            {form.minorityDefinitionMethod === "fixed_threshold" ? (
              <label className="text-xs">
                Minority threshold (%)
                <input
                  className="mt-1 w-full rounded border border-border bg-background p-1.5 text-sm"
                  id="title-vi-minorityThresholdPct"
                  inputMode="decimal"
                  aria-invalid={refused?.field === "minorityThresholdPct" || undefined}
                  value={form.minorityThresholdPct}
                  onChange={(event) =>
                    setForm((f) => ({ ...f, minorityThresholdPct: event.target.value }))
                  }
                />
              </label>
            ) : null}
            <label className="text-xs">
              Low-income tract definition
              <select
                className="mt-1 w-full rounded border border-border bg-background p-1.5 text-sm"
                value={form.lowIncomeDefinitionMethod}
                onChange={(event) =>
                  setForm((f) => ({
                    ...f,
                    lowIncomeDefinitionMethod: event.target.value as TractDefinitionMethod,
                  }))
                }
              >
                <option value="service_area_average">Above the service-area average</option>
                <option value="fixed_threshold">Above a fixed percentage</option>
              </select>
            </label>
            {form.lowIncomeDefinitionMethod === "fixed_threshold" ? (
              <label className="text-xs">
                Low-income threshold (%)
                <input
                  className="mt-1 w-full rounded border border-border bg-background p-1.5 text-sm"
                  id="title-vi-lowIncomeThresholdPct"
                  inputMode="decimal"
                  aria-invalid={refused?.field === "lowIncomeThresholdPct" || undefined}
                  value={form.lowIncomeThresholdPct}
                  onChange={(event) =>
                    setForm((f) => ({ ...f, lowIncomeThresholdPct: event.target.value }))
                  }
                />
              </label>
            ) : null}
            <label className="text-xs">
              Disparate-impact threshold
              <input
                className="mt-1 w-full rounded border border-border bg-background p-1.5 text-sm"
                placeholder="Leave blank if none is adopted"
                id="title-vi-disparateImpactThresholdPct"
                inputMode="decimal"
                aria-invalid={refused?.field === "disparateImpactThresholdPct" || undefined}
                value={form.disparateImpactThresholdPct}
                onChange={(event) =>
                  setForm((f) => ({ ...f, disparateImpactThresholdPct: event.target.value }))
                }
              />
            </label>
            <label className="text-xs">
              Disparate-impact measure
              <select
                id="title-vi-disparateImpactMeasure"
                className="mt-1 w-full rounded border border-border bg-background p-1.5 text-sm"
                value={form.disparateImpactMeasure}
                onChange={(event) => setForm((f) => ({ ...f, disparateImpactMeasure: event.target.value }))}
              >
                <option value="">Choose the adopted measure</option>
                <option value="relative_percent">Relative percent</option>
                <option value="percentage_points">Percentage points</option>
              </select>
            </label>
            <label className="text-xs">
              Disproportionate-burden threshold
              <input
                className="mt-1 w-full rounded border border-border bg-background p-1.5 text-sm"
                placeholder="Leave blank if none is adopted"
                id="title-vi-disproportionateBurdenThresholdPct"
                inputMode="decimal"
                aria-invalid={refused?.field === "disproportionateBurdenThresholdPct" || undefined}
                value={form.disproportionateBurdenThresholdPct}
                onChange={(event) =>
                  setForm((f) => ({ ...f, disproportionateBurdenThresholdPct: event.target.value }))
                }
              />
            </label>
            <label className="text-xs">
              Disproportionate-burden measure
              <select
                id="title-vi-disproportionateBurdenMeasure"
                className="mt-1 w-full rounded border border-border bg-background p-1.5 text-sm"
                value={form.disproportionateBurdenMeasure}
                onChange={(event) => setForm((f) => ({ ...f, disproportionateBurdenMeasure: event.target.value }))}
              >
                <option value="">Choose the adopted measure</option>
                <option value="relative_percent">Relative percent</option>
                <option value="percentage_points">Percentage points</option>
              </select>
            </label>
            <label className="text-xs">
              Service standard: peak headway (minutes)
              <input
                className="mt-1 w-full rounded border border-border bg-background p-1.5 text-sm"
                id="title-vi-standardPeakHeadwayMinutes"
                inputMode="decimal"
                aria-invalid={refused?.field === "standardPeakHeadwayMinutes" || undefined}
                value={form.standardPeakHeadwayMinutes}
                onChange={(event) =>
                  setForm((f) => ({ ...f, standardPeakHeadwayMinutes: event.target.value }))
                }
              />
            </label>
            <label className="text-xs">
              Service standard: span (hours)
              <input
                className="mt-1 w-full rounded border border-border bg-background p-1.5 text-sm"
                id="title-vi-standardSpanHours"
                inputMode="decimal"
                aria-invalid={refused?.field === "standardSpanHours" || undefined}
                value={form.standardSpanHours}
                onChange={(event) =>
                  setForm((f) => ({ ...f, standardSpanHours: event.target.value }))
                }
              />
            </label>
            <div className="sm:col-span-2">
              <button
                type="button"
                className="rounded bg-primary px-3 py-1.5 text-sm text-primary-foreground disabled:opacity-50"
                disabled={saving || form.adoptedBy.trim() === ""}
                onClick={() => void adopt()}
              >
                {saving ? "Recording…" : "Record this adoption"}
              </button>
              {refused ? (
                <p role="alert" className="mt-1 text-sm text-destructive">
                  {refused.message}
                </p>
              ) : null}
              <p className="mt-1 text-xs text-muted-foreground">
                Recording a new adoption supersedes the previous one and keeps it on the record, so a
                finding stays reproducible against the policy it was measured under.
              </p>
            </div>
          </div>
        ) : null}
      </section>

      {/* ---- The comparison ------------------------------------------------ */}
      <div className="mb-3 flex items-center gap-2">
        <label className="text-xs text-muted-foreground" htmlFor="title-vi-service-day">
          Service day
        </label>
        <select
          data-nothing-to-save
          id="title-vi-service-day"
          className="rounded border border-border bg-background p-1 text-sm"
          value={serviceDay}
          onChange={(event) => setServiceDay(event.target.value)}
        >
          {SERVICE_DAYS.map((day) => (
            <option key={day} value={day}>
              {day[0].toUpperCase()}
              {day.slice(1)}
            </option>
          ))}
        </select>
        <span className="text-xs text-muted-foreground">
          Days are never combined. A system with no weekend service is a common finding a weekly
          total would erase.
        </span>
      </div>

      {equity?.feedName && (
        <div className="mb-3 text-sm [overflow-wrap:anywhere]">
          <p><strong>Transit feed</strong> {equity.feedName}</p>
          {equity.excludedFeeds?.length ? (
            <p>The comparison uses the most recent import in use. It excludes {equity.excludedFeeds.join(", ")}.</p>
          ) : null}
        </div>
      )}
      {result?.ok && equity?.policy ? (
        <Comparison
          comparison={result.comparison}
          policy={equity.policy}
          feed={{ versionId: equity.feedVersionId ?? null, computedAt: equity.tractServiceComputedAt,
            feedName: equity.feedName, excludedFeeds: equity.excludedFeeds }}
        />
      ) : result && !result.ok ? (
        <p className="rounded-[0.5rem] border border-border/60 bg-muted/30 p-3 text-sm">
          {result.refusal.message}
        </p>
      ) : equityError ? (
        <div className="space-y-2">
          <p role="alert" className="rounded-[0.5rem] border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            {equityError}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadEquity(serviceDay)}>
            Retry comparison
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Loading service equity…</p>
      )}
    </article>
  );
}
