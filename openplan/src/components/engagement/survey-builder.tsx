"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Loader2, Pencil, Plus, Trash2, ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { MoneyField, focusInvalidAmount } from "@/components/ui/money-field";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/ui/status-badge";
import { changedFields } from "@/lib/api/changed-fields";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import {
  SURVEY_CONDITION_OPERATORS_BY_TYPE,
  SURVEY_PLACE_SHAPES,
  SURVEY_QUESTION_TYPES,
  SURVEY_CONDITION_OPERATORS_LIST,
  SURVEY_QUESTION_TYPES_LIST,
  conditionValueIsNumber,
  conditionValueIsOptionId,
  surveyQuestionProblem,
  validateSurveyConditionGraph,
  type SurveyConditionOperator,
  type SurveyQuestionType,
} from "@/lib/engagement/survey";
import { useFocusReturn } from "@/lib/ui/use-focus-return";

const SELECT_CLASS =
  "flex h-11 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const LABEL_CLASS = "text-compact font-semibold text-foreground";
const ERROR_CLASS =
  "rounded-[0.5rem] border border-red-300/80 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200";

type OptionRow = { id: string; question_id: string; label: string; value: string | null; is_active: boolean; sort_order: number; metadata_json: Record<string, unknown> };
type QuestionRow = {
  id: string;
  campaign_id: string;
  category_id: string | null;
  question_type: SurveyQuestionType;
  prompt: string;
  help_text: string | null;
  required: boolean;
  is_active: boolean;
  /**
   * 'draft' means written but never shown to anybody — the state the Planner
   * Agent's proposals land in. `null` is a database that predates the column,
   * where every stored question is live.
   */
  status?: "draft" | "published" | null;
  sort_order: number;
  config_json: Record<string, unknown>;
  options?: OptionRow[];
};

/** A question the public is being asked, as opposed to one merely written. */
function isDraft(question: QuestionRow): boolean {
  return question.status === "draft";
}
function activeOptionCount(question: QuestionRow): number {
  return (question.options ?? []).filter((option) => option.is_active).length;
}
/** What to change before anybody could answer the saved question, or null. Residents are never asked one with a problem. */
function questionProblem(question: QuestionRow): string | null {
  return surveyQuestionProblem(question.question_type, question.config_json, activeOptionCount(question));
}
/** What a resident is asked, by the rule the public survey is read with. */
function isAsked(question: QuestionRow): boolean {
  return question.is_active && !isDraft(question) && !questionProblem(question);
}
type Category = { id: string; label: string };

async function api(url: string, method: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error((payload.error as string) || `Request failed (${res.status})`);
  return payload;
}

function num(value: string): number | undefined {
  const n = Number(value);
  return value.trim() === "" || Number.isNaN(n) ? undefined : n;
}

/** Compact per-type config editor — emits a partial config the routes validate. */
function ConfigEditor({ type, config, onChange }: { type: SurveyQuestionType; config: Record<string, unknown>; onChange: (next: Record<string, unknown>) => void }) {
  const set = (key: string, value: unknown) => onChange({ ...config, [key]: value });
  const bool = (key: string, label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={Boolean(config[key])} onChange={(e) => set(key, e.target.checked)} /> {label}
    </label>
  );
  const numField = (key: string, label: string, placeholder = "") => (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <Input type="number" value={(config[key] as number | undefined) ?? ""} placeholder={placeholder} onChange={(e) => set(key, num(e.target.value))} />
    </label>
  );

  switch (type) {
    case "single_choice":
      return <div className="space-y-2">{bool("allow_other", "Allow an “other” free-text answer")}</div>;
    case "multiple_choice":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {numField("min_select", "Fewest selections")}
          {numField("max_select", "Most selections")}
          <div className="sm:col-span-2">{bool("allow_other", "Allow an “other” answer")}</div>
        </div>
      );
    case "likert":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">Scale</span>
            <select className={SELECT_CLASS} value={(config.scale as number) ?? 5} onChange={(e) => set("scale", Number(e.target.value))}>
              <option value={5}>5-point</option>
              <option value={7}>7-point</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm sm:col-span-2">
            <span className="text-muted-foreground">Point labels (comma-separated, must match scale, optional)</span>
            <Input
              value={Array.isArray(config.labels) ? (config.labels as string[]).join(", ") : ""}
              placeholder="Strongly disagree, Disagree, Neutral, Agree, Strongly agree"
              onChange={(e) => {
                const labels = e.target.value.split(",").map((s) => s.trim()).filter(Boolean);
                set("labels", labels.length ? labels : undefined);
              }}
            />
          </label>
        </div>
      );
    case "rating":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {numField("max", "Max rating (2–10)", "5")}
          {bool("allow_half", "Allow half steps")}
        </div>
      );
    case "ranking":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {numField("max_ranked", "Max items to rank")}
          {bool("require_full", "Require ranking every option")}
        </div>
      );
    case "map_point":
      return (
        <fieldset className="space-y-2">
          <legend className="text-sm text-muted-foreground">Residents can mark</legend>
          <div className="flex flex-wrap gap-3">
            {(["Point", "LineString", "Polygon"] as const).map((g) => {
              const current = Array.isArray(config.geometry_types) ? (config.geometry_types as string[]) : ["Point"];
              return (
                <label key={g} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={current.includes(g)}
                    onChange={(e) => {
                      const next = e.target.checked ? [...new Set([...current, g])] : current.filter((x) => x !== g);
                      set("geometry_types", next.length ? next : ["Point"]);
                    }}
                  />
                  {SURVEY_PLACE_SHAPES[g]}
                </label>
              );
            })}
          </div>
        </fieldset>
      );
    case "budget_allocation":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {(config.unit ?? "usd") === "usd" ? (
            <MoneyField label="Total budget" value={(config.total as number | undefined) ?? null} onChange={(total) => set("total", total ?? undefined)} />
          ) : (
            numField("total", "Total budget", "1000")
          )}
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">Unit</span>
            <select className={SELECT_CLASS} value={(config.unit as string) ?? "usd"} onChange={(e) => { if (!focusInvalidAmount(e.currentTarget.closest("fieldset, form"))) set("unit", e.target.value); }}>
              <option value="usd">Dollars</option>
              <option value="points">Points</option>
              <option value="percent">Percent</option>
            </select>
          </label>
          <div className="sm:col-span-2">{bool("must_allocate_all", "Require the full budget be allocated")}</div>
        </div>
      );
    case "free_text":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {numField("min_length", "Min length")}
          {numField("max_length", "Max length (≤5000)", "2000")}
        </div>
      );
    case "file_upload":
      return <div className="grid gap-3 sm:grid-cols-2">{numField("max_files", "Max files (≤5)", "1")}</div>;
    default:
      return null;
  }
}

/** A server reason as a full sentence, so another can follow it. */
function sentence(reason: string): string {
  return /[.!?]$/.test(reason.trim()) ? reason.trim() : `${reason.trim()}.`;
}

/** The largest position the survey routes accept. */
const MAX_SORT_ORDER = 10000;

/**
 * The order a list is in AFTER one row moves one place, or null when the move
 * would leave the list as it is (first row up, last row down).
 */
function moved<T>(rows: T[], index: number, delta: -1 | 1): T[] | null {
  const target = index + delta;
  if (target < 0 || target >= rows.length) return null;
  const next = [...rows];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/**
 * `onChange` takes a function of the list AS IT IS WHEN THE WRITE LANDS, not a
 * finished list. A finished list is built from the copy a handler was created
 * with, so whichever of two writes answered last put its old copy back and the
 * other's row left the screen: saved, but looking lost, which a planner fixes
 * by adding it again.
 */
function OptionManager({ campaignId, question, canWrite, onChange, onUnsaved }: { campaignId: string; question: QuestionRow; canWrite: boolean; onChange: (update: (current: OptionRow[]) => OptionRow[]) => void; /** Told when an option is typed or on its way but not yet saved. */ onUnsaved: (unsaved: boolean) => void }) {
  const { confirm, confirmDialog } = useConfirmDialog();
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  // `${optionId}:${action}` names the button that shows the spinner.
  const [pending, setPending] = useState<string | null>(null);
  // One option write at a time, Add included. A new option is given the place
  // after the last one, and a move renumbers the list, so the two together
  // would put the new option somewhere neither asked for.
  const locked = busy || pending !== null;
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Why a typed name was refused, and the box it was typed in: an option's id,
  // or "new". Its own state, because typing answers this one and does not
  // answer an order that may be partly saved.
  const [nameError, setNameError] = useState<{ at: string; message: string } | null>(null);
  const [container, returnFocus] = useFocusReturn<HTMLDivElement>();
  const options = question.options ?? [];
  const base = `/api/engagement/campaigns/${campaignId}/survey/questions/${question.id}/options`;
  const typed =
    label.trim() !== "" || (editing !== null && editing.label.trim() !== options.find((option) => option.id === editing.id)?.label);
  useLeaveWarning(typed);
  const unsaved = locked || typed;
  useEffect(() => {
    onUnsaved(unsaved);
    // Closing the card drops what was typed here.
    return () => onUnsaved(false);
  }, [unsaved, onUnsaved]);

  /** Typing in a box, or leaving it, answers the refusal shown beside that box only. */
  const answerNameError = (at: string) => setNameError((current) => (current?.at === at ? null : current));

  function clearErrors() {
    setError(null);
    setNameError(null);
  }

  /** Why this name cannot join the list, or null. Two identical choices split one answer in two. */
  function alreadyListed(name: string, exceptId?: string): string | null {
    const plain = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
    const twin = options.find((option) => option.id !== exceptId && plain(option.label) === plain(name));
    if (!twin) return null;
    return twin.is_active ? `“${twin.label}” is already in the list.` : `“${twin.label}” is already in the list, archived. Restore it to use it again.`;
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim() || locked) return;
    const listed = alreadyListed(label);
    if (listed) return setNameError({ at: "new", message: listed });
    clearErrors();
    setBusy(true);
    try {
      // A new option goes LAST, and says so. Left to the route's default every
      // option was stored at position 0, so the public survey's order rested on
      // how the database happened to return tied rows.
      const sortOrder = options.reduce((max, option) => Math.max(max, option.sort_order + 1), 0);
      const payload = await api(base, "POST", { label: label.trim(), sortOrder });
      onChange((current) => [...current, payload.option as OptionRow]);
      setLabel("");
    } catch (err) {
      setNameError({ at: "new", message: err instanceof Error ? err.message : "Failed to add option" });
    } finally {
      setBusy(false);
      returnFocus("new-option");
    }
  }

  async function patch(option: OptionRow, action: string, body: Record<string, unknown>, failure: string): Promise<boolean> {
    if (locked) return false;
    clearErrors();
    setPending(`${option.id}:${action}`);
    try {
      const payload = await api(`${base}/${option.id}`, "PATCH", body);
      onChange((current) => current.map((o) => (o.id === option.id ? (payload.option as OptionRow) : o)));
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : failure;
      if (action === "rename") setNameError({ at: option.id, message });
      else setError(message);
      return false;
    } finally {
      setPending(null);
      // A refused rename leaves its field open, so the name can be corrected.
      returnFocus(`${option.id}:${action}`, `${option.id}:name`);
    }
  }

  function closeRename(optionId: string) {
    setEditing(null);
    answerNameError(optionId);
    returnFocus(`${optionId}:rename`);
  }

  async function rename(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const option = options.find((o) => o.id === editing.id);
    const next = editing.label.trim();
    if (!option || !next) return;
    if (next === option.label) return closeRename(option.id);
    const listed = alreadyListed(next, option.id);
    if (listed) return setNameError({ at: option.id, message: listed });
    // The typed text stays in the field when the save is refused.
    if (await patch(option, "rename", { label: next }, "Failed to rename option")) closeRename(option.id);
  }

  /**
   * MOVE ONE OPTION, BY NUMBERING THE WHOLE LIST.
   *
   * Swapping two positions is only right when every position is distinct, and
   * options added before positions were sent all share position 0. So each row
   * is given its place in the new order and only the rows whose stored number
   * differs are written: two writes for a list already numbered, more the first
   * time a tied list is touched.
   *
   * The writes are separate requests. If one fails the list on screen is no
   * longer known to be the saved one, so it is read again instead of guessed.
   */
  async function move(index: number, delta: -1 | 1) {
    const next = moved(options, index, delta);
    if (!next || locked) return;
    const { id } = options[index];
    clearErrors();
    setPending(`${id}:${delta < 0 ? "up" : "down"}`);
    try {
      for (const [position, option] of next.entries()) {
        if (option.sort_order !== position) await api(`${base}/${option.id}`, "PATCH", { sortOrder: position });
      }
      onChange(() => next.map((option, position) => ({ ...option, sort_order: position })));
    } catch (err) {
      const reason = sentence(err instanceof Error ? err.message : "Failed to move option");
      try {
        const saved = await api(base, "GET");
        onChange(() => saved.options as OptionRow[]);
        setError(`${reason} The order was not saved. This list shows the saved order.`);
      } catch {
        setError(`${reason} The order may be partly saved. Reload the page to see it.`);
      }
    } finally {
      setPending(null);
      // At the end of the list the button just used is off, so the other one.
      returnFocus(`${id}:${delta < 0 ? "up" : "down"}`, `${id}:${delta < 0 ? "down" : "up"}`);
    }
  }

  async function remove(option: OptionRow) {
    if (locked) return;
    const archive = () => patch(option, "archive", { isActive: false }, "Failed to archive option").then(() => undefined);
    const confirmed = await confirm({
      headline: "Delete this option?",
      prompt: `Delete “${option.label}”?`,
      consequence:
        "Past answers that picked it will read “(removed option)” in review files and exports. Archive takes it off the survey and keeps its name.",
      confirmLabel: "Delete option",
      alternative: option.is_active ? { label: "Archive instead", onSelect: archive } : undefined,
    });
    if (!confirmed) return;
    const index = options.indexOf(option);
    const neighbor = options[index + 1] ?? options[index - 1];
    clearErrors();
    setPending(`${option.id}:delete`);
    try {
      await api(`${base}/${option.id}`, "DELETE");
      onChange((current) => current.filter((o) => o.id !== option.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete option");
    } finally {
      setPending(null);
      returnFocus(`${option.id}:delete`, `${neighbor?.id}:delete`, "new-option");
    }
  }

  const spinner = <Loader2 className="h-3.5 w-3.5 animate-spin" />;

  return (
    <div ref={container} className="space-y-2">
      <p className={LABEL_CLASS}>Options</p>
      <ul className="space-y-1">
        {options.map((option, index) =>
          editing?.id === option.id ? (
            <li key={option.id} className="rounded-lg border border-border/60 px-3 py-1.5 text-sm">
              <form onSubmit={rename} className="flex flex-wrap items-center gap-2">
                <Input
                  aria-label="Option label"
                  data-focus-key={`${option.id}:name`}
                  className="min-w-0 flex-1 basis-full sm:basis-0"
                  value={editing.label}
                  onChange={(e) => {
                    setEditing({ id: option.id, label: e.target.value });
                    answerNameError(option.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== "Escape" || locked) return;
                    e.preventDefault();
                    closeRename(option.id);
                  }}
                  autoFocus
                  disabled={locked}
                />
                <Button type="submit" variant="outline" size="sm" disabled={locked || !editing.label.trim()}>
                  {pending === `${option.id}:rename` ? spinner : null} Rename
                </Button>
                <Button type="button" variant="ghost" size="sm" disabled={locked} onClick={() => closeRename(option.id)}>
                  Cancel
                </Button>
              </form>
              {nameError?.at === option.id ? <p role="alert" className={`mt-2 ${ERROR_CLASS}`}>{nameError.message}</p> : null}
            </li>
          ) : (
            <li key={option.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg border border-border/60 px-3 py-1.5 text-sm">
              {/* On a phone the name takes the whole line and the buttons sit under it. With no width of its own the name was squeezed to a sliver beside them. */}
              <span className="flex min-w-0 flex-1 basis-full flex-wrap items-center gap-2 sm:basis-0">
                <span className={option.is_active ? "min-w-0 break-words" : "min-w-0 break-words text-muted-foreground"}>{option.label}</span>
                {!option.is_active ? <StatusBadge tone="neutral">Archived</StatusBadge> : null}
              </span>
              {canWrite ? (
                <span className="flex flex-wrap items-center gap-1">
                  <Button type="button" variant="ghost" size="icon-xs" data-focus-key={`${option.id}:up`} aria-label={`Move ${option.label} up`} title="Move up" disabled={locked || index === 0} onClick={() => void move(index, -1)}>
                    {pending === `${option.id}:up` ? spinner : <ArrowUp className="h-3.5 w-3.5" />}
                  </Button>
                  <Button type="button" variant="ghost" size="icon-xs" data-focus-key={`${option.id}:down`} aria-label={`Move ${option.label} down`} title="Move down" disabled={locked || index === options.length - 1} onClick={() => void move(index, 1)}>
                    {pending === `${option.id}:down` ? spinner : <ArrowDown className="h-3.5 w-3.5" />}
                  </Button>
                  <Button type="button" variant="ghost" size="icon-xs" data-focus-key={`${option.id}:rename`} aria-label={`Rename ${option.label}`} title="Rename" disabled={locked} onClick={() => setEditing({ id: option.id, label: option.label })}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    data-focus-key={`${option.id}:archive`}
                    aria-label={`${option.is_active ? "Archive" : "Restore"} ${option.label}`}
                    disabled={locked}
                    onClick={() => void patch(option, "archive", { isActive: !option.is_active }, "Failed to update option")}
                  >
                    {pending === `${option.id}:archive` ? spinner : null} {option.is_active ? "Archive" : "Restore"}
                  </Button>
                  <Button type="button" variant="ghost" size="icon-xs" data-focus-key={`${option.id}:delete`} aria-label={`Delete ${option.label}`} title="Delete" disabled={locked} onClick={() => void remove(option)}>
                    {pending === `${option.id}:delete` ? spinner : <Trash2 className="h-3.5 w-3.5" />}
                  </Button>
                </span>
              ) : null}
            </li>
          )
        )}
      </ul>
      {canWrite ? (
        <form onSubmit={add} className="flex items-center gap-2">
          <Input data-focus-key="new-option" aria-label="New option label" value={label} disabled={busy} onChange={(e) => { setLabel(e.target.value); answerNameError("new"); }} placeholder="Add an option label" />
          <Button type="submit" variant="outline" size="sm" disabled={locked || !label.trim()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add
          </Button>
        </form>
      ) : null}
      {error ? <p role="alert" className={ERROR_CLASS}>{error}</p> : null}
      {nameError?.at === "new" ? <p role="alert" className={ERROR_CLASS}>{nameError.message}</p> : null}
      {confirmDialog}
    </div>
  );
}


/** What each operator means, in the words an operator would use. */
const CONDITION_OPERATOR_LABELS: Record<SurveyConditionOperator, string> = {
  answered: "was answered",
  not_answered: "was not answered",
  equals: "is",
  not_equals: "is not",
  includes: "includes",
  gte: "is at least",
  lte: "is at most",
};

const VALUE_FREE_OPERATORS: SurveyConditionOperator[] = ["answered", "not_answered"];

/** A condition as it exists WHILE it is being written, which is not yet valid. */
type DraftCondition = { question_id: string; operator: SurveyConditionOperator; value?: string | number };

/**
 * READ A HALF-WRITTEN CONDITION, which `readSurveyVisibilityCondition` will not.
 *
 * That function answers "is this a condition the server can evaluate", and the
 * honest answer for a condition mid-authoring is NO — an operator who has picked
 * "is" but not yet picked WHICH option has written something the schema rejects,
 * because `value` must be a non-empty string or a number. Deriving the editor's
 * own state from the strict parser therefore made every value-carrying condition
 * unauthorable: the moment the operator chose "is", "is not", "includes", "at
 * least" or "at most", the parse failed, the editor read back `null`, and their
 * chosen question silently reverted to "Always show it" in front of them. Only
 * "was answered" and "was not answered" could ever be saved.
 *
 * So the EDITOR reads leniently and the SERVER stays strict. What is still
 * missing is named on screen rather than discovered as a rejected save, and
 * `validateSurveyConfig` remains the only thing that decides what may be stored.
 */
function readDraftCondition(config: Record<string, unknown>): DraftCondition | null {
  const raw = config.visible_when;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.question_id !== "string") return null;
  const operator = SURVEY_CONDITION_OPERATORS_LIST.find((candidate) => candidate === record.operator);
  if (!operator) return null;
  const value =
    typeof record.value === "string" || typeof record.value === "number" ? record.value : undefined;
  return { question_id: record.question_id, operator, value };
}

/**
 * WHEN THIS QUESTION APPLIES — the authoring half of conditional logic.
 *
 * Only questions ABOVE this one are offered, which is the same rule the API
 * refuses a violation of: a respondent reaching question 3 has not answered
 * question 7, so a condition pointing forward is a question that never appears.
 * Enforcing it in the picker means the operator meets the rule as a shorter list
 * rather than as an error message — the server still refuses it, because a
 * reorder can turn a valid backward reference into a forward one after the fact.
 *
 * The condition is stored in the question's own `config_json` under
 * `visible_when`, so it saves through the same PATCH as every other setting and
 * needs no separate write path.
 */
function ConditionEditor({
  earlier,
  config,
  onChange,
}: {
  earlier: QuestionRow[];
  config: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const current = readDraftCondition(config);
  const controller = earlier.find((q) => q.id === current?.question_id) ?? null;
  const allowedOperators = controller ? SURVEY_CONDITION_OPERATORS_BY_TYPE[controller.question_type] : [];
  const operator = current?.operator ?? "answered";
  // WHICH COMPARISON FIELD TO OFFER IS THE CONTROLLING QUESTION'S DECISION, not
  // the operator's, and it is read from the same two helpers the server
  // evaluates with. `is` against a single-choice question names an option; `is`
  // against a Likert or rating question names a number on the scale, and those
  // types carry no options at all — deciding from the operator alone offered an
  // empty option dropdown for a condition that could then never be saved.
  const needsOption = controller ? conditionValueIsOptionId(controller.question_type, operator) : false;
  const needsNumber = controller ? conditionValueIsNumber(controller.question_type, operator) : false;
  const controllerOptions = (controller?.options ?? []).filter((option) => option.is_active);
  // A comparison with no value yet is refused by the API (the schema requires
  // one), so it is named here rather than met as "Invalid config" after a save.
  const valueMissing =
    controller !== null &&
    !VALUE_FREE_OPERATORS.includes(operator) &&
    (needsOption ? typeof current?.value !== "string" || current.value === "" : typeof current?.value !== "number");

  function write(next: { question_id: string; operator: SurveyConditionOperator; value?: string | number } | null) {
    const rest = { ...config };
    if (!next) {
      delete rest.visible_when;
      onChange(rest);
      return;
    }
    onChange({ ...rest, visible_when: next });
  }

  function chooseController(questionId: string) {
    if (!questionId) return write(null);
    // A new controller resets the comparison: an operator or an option id
    // carried over from another question is a condition that cannot be true.
    write({ question_id: questionId, operator: "answered" });
  }

  function chooseOperator(nextOperator: SurveyConditionOperator) {
    if (!current) return;
    // No placeholder value. An operator that needs one starts WITHOUT one and is
    // told so (`valueMissing` below) — writing an empty string instead made the
    // whole condition unparseable, which is what erased the operator's work.
    write({ question_id: current.question_id, operator: nextOperator });
  }

  if (earlier.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        No published question comes before this one, so there is no earlier answer it could depend on.
      </p>
    );
  }

  return (
    <div className="space-y-2 rounded-[0.5rem] border border-border/60 p-3">
      <p className={LABEL_CLASS}>When this question applies</p>
      <p className="text-xs text-muted-foreground">
        Leave this unset and every respondent sees the question. Set it and only the respondents whose earlier
        answer matches are asked.
      </p>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">Show this question only when</span>
        <select className={SELECT_CLASS} value={current?.question_id ?? ""} onChange={(e) => chooseController(e.target.value)}>
          <option value="">Always show it</option>
          {earlier.map((q) => (
            <option key={q.id} value={q.id}>
              {q.prompt}
            </option>
          ))}
        </select>
      </label>
      {current && controller ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">…that answer</span>
            <select
              className={SELECT_CLASS}
              value={operator}
              onChange={(e) => chooseOperator(e.target.value as SurveyConditionOperator)}
            >
              {allowedOperators.map((op) => (
                <option key={op} value={op}>
                  {CONDITION_OPERATOR_LABELS[op]}
                </option>
              ))}
            </select>
          </label>
          {needsOption ? (
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">…this option</span>
              <select
                className={SELECT_CLASS}
                value={typeof current.value === "string" ? current.value : ""}
                onChange={(e) => write({ question_id: current.question_id, operator, value: e.target.value })}
              >
                <option value="">Choose an option</option>
                {controllerOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {needsNumber ? (
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">…this value</span>
              <Input
                type="number"
                value={typeof current.value === "number" ? current.value : ""}
                onChange={(e) => write({ question_id: current.question_id, operator, value: num(e.target.value) ?? 0 })}
              />
            </label>
          ) : null}
          {valueMissing ? (
            <p className="sm:col-span-2 text-xs text-red-700 dark:text-red-300">
              This condition needs something to compare against. Until it has one, the question would never appear.
            </p>
          ) : null}
        </div>
      ) : null}
      {current && !controller ? (
        <p className={ERROR_CLASS}>
          This question depends on a question that is no longer above it in the survey. Choose another, or set it
          back to “Always show it”.
        </p>
      ) : null}
    </div>
  );
}

/**
 * What the list tells one card about moving it. `onUp` and `onDown` are absent
 * at that end of the list. `locked` holds the move buttons; `saving` says a
 * move anywhere in the list is on its way, and holds the card's own writes.
 */
type QuestionMove = { number: number; onUp?: () => void; onDown?: () => void; pending: "up" | "down" | null; locked: boolean; saving: boolean; error: string | null };

/**
 * `onUpdate` takes a function of the question as the list holds it when the
 * write lands. A saved question comes back without its options, and carrying
 * over the options this card was drawn with dropped any option added while the
 * save was on its way.
 */
function QuestionCard({ campaignId, question, earlier, move, canWrite, hasAnswers, onUpdate, onRemove }: { hasAnswers: boolean; campaignId: string; question: QuestionRow; earlier: QuestionRow[]; move: QuestionMove; canWrite: boolean; onUpdate: (update: (current: QuestionRow) => QuestionRow) => void; onRemove: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState(question.prompt);
  const [helpText, setHelpText] = useState(question.help_text ?? "");
  const [required, setRequired] = useState(question.required);
  const [config, setConfig] = useState<Record<string, unknown>>(question.config_json ?? {});
  const fields = { prompt, helpText: helpText.trim() || null, required, config };
  // What this card opened with or last saved. A save names only what differs.
  const [saved, setSaved] = useState(fields);
  const changes = changedFields(saved, fields);
  const changed = Object.keys(changes).length > 0;
  useLeaveWarning(changed);
  const [nothingToSave, setNothingToSave] = useState(false);
  // Which of the card's own writes is on its way. One at a time, and the settings are held still.
  const [pending, setPending] = useState<"save" | "publish" | "archive" | "delete" | null>(null);
  const busy = pending !== null;
  const [optionUnsaved, setOptionUnsaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settings = useRef<HTMLFieldSetElement>(null);
  const [container, returnFocus] = useFocusReturn<HTMLDivElement>();
  const def = SURVEY_QUESTION_TYPES[question.question_type];
  const base = `/api/engagement/campaigns/${campaignId}/survey/questions/${question.id}`;
  const problem = questionProblem(question);
  const published = !isDraft(question);
  // Publishing puts the saved question in front of residents, and so does
  // restoring a published one. What is on screen has to be that question.
  const goesLive = !published ? "publishing" : !question.is_active ? "restoring" : null;
  const notReady = !goesLive
    ? null
    : optionUnsaved
      ? `Finish your option change before ${goesLive}.`
      : changed
        ? `Save your changes before ${goesLive}.`
        : problem;
  const notReadyId = `${question.id}-not-ready`;

  /** Send one of the card's own writes, with the card held still until it answers. */
  async function run(action: NonNullable<typeof pending>, failure: string, write: () => Promise<void>) {
    setError(null);
    setPending(action);
    try {
      await write();
    } catch (err) {
      setError(err instanceof Error ? err.message : failure);
    } finally {
      setPending(null);
      returnFocus(`${question.id}:${action}`, `${question.id}:save`);
    }
  }
  async function patch(changes: Record<string, unknown>) {
    const payload = await api(base, "PATCH", changes);
    onUpdate((current) => ({ ...(payload.question as QuestionRow), options: current.options }));
  }

  async function save() {
    // An unreadable total stays on screen with its reason, and nothing is sent.
    if (focusInvalidAmount(settings.current)) return;
    setError(null);
    setNothingToSave(!changed);
    if (!changed) return;
    await run("save", "Failed to save question", async () => {
      await patch(changes);
      setSaved(fields);
    });
  }
  async function toggleArchive() {
    if (goesLive === "restoring" && focusInvalidAmount(settings.current)) return;
    await run("archive", "Failed to update question", () => patch({ isActive: !question.is_active }));
  }
  /**
   * The one control that puts a question in front of the public.
   *
   * It is a separate button from Save on purpose. Publishing is not an edit —
   * it is the moment wording written by somebody else, possibly by the Planner
   * Agent, becomes a question your agency is asking residents. Folding it into
   * Save would make it something that happens while doing something else.
   */
  async function togglePublished() {
    // A total that cannot be read is on screen but not in the saved question.
    if (goesLive === "publishing" && focusInvalidAmount(settings.current)) return;
    await run("publish", "Failed to update question", () => patch({ status: published ? "draft" : "published" }));
  }
  const { confirm, confirmDialog } = useConfirmDialog();
  async function del() {
    // Even a draft may have received answers before it was unpublished.
    const confirmed = await confirm({
      headline: "Delete this question?",
      prompt: `Delete “${question.prompt}”?`,
      consequence: `${published && question.is_active ? "This question is live on the survey. " : ""}${hasAnswers ? "This question has answers. Deleting it stops those answers from counting in the results." : "Deleting it stops any past answers from counting in the results."} Archive keeps the question and its options for later.`,
      confirmLabel: "Delete question",
      alternative: question.is_active ? { label: "Archive instead", onSelect: toggleArchive } : undefined,
    });
    if (!confirmed) return;
    await run("delete", "Failed to delete question", async () => {
      await api(base, "DELETE");
      onRemove(question.id);
    });
  }

  return (
    <div ref={container} className="module-record-row">
      <div className="flex items-start justify-between gap-3">
        <button type="button" data-focus-key={`${question.id}:open`} className="flex flex-1 items-start gap-2 text-left" onClick={() => { if (!focusInvalidAmount(settings.current)) setOpen((v) => !v); }} aria-expanded={open}>
          {open ? <ChevronDown className="mt-1 h-4 w-4 shrink-0" /> : <ChevronRight className="mt-1 h-4 w-4 shrink-0" />}
          <span className="flex-1">
            <span className="module-record-kicker">
              <StatusBadge tone="info">{def.label}</StatusBadge>
              {question.required ? <StatusBadge tone="warning">Required</StatusBadge> : null}
              {!question.is_active ? <StatusBadge tone="neutral">Archived</StatusBadge> : null}
              {isDraft(question) ? <StatusBadge tone="warning">Draft, not public</StatusBadge> : null}
              {problem ? <StatusBadge tone="warning">{def.usesOptions && activeOptionCount(question) === 0 ? "Needs an option" : "Cannot be answered"}</StatusBadge> : null}
            </span>
            <span className="mt-1 block font-medium text-foreground">{question.prompt}</span>
          </span>
        </button>
        {canWrite ? (
          <span className="flex shrink-0 items-center gap-1">
            <Button type="button" variant="ghost" size="icon-xs" data-focus-key={`${question.id}:up`} aria-label={`Move question ${move.number} up`} title="Move up" disabled={move.locked || !move.onUp} onClick={move.onUp}>
              {move.pending === "up" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowUp className="h-3.5 w-3.5" />}
            </Button>
            <Button type="button" variant="ghost" size="icon-xs" data-focus-key={`${question.id}:down`} aria-label={`Move question ${move.number} down`} title="Move down" disabled={move.locked || !move.onDown} onClick={move.onDown}>
              {move.pending === "down" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowDown className="h-3.5 w-3.5" />}
            </Button>
          </span>
        ) : null}
      </div>
      {move.error ? <p role="alert" className={`mt-2 ${ERROR_CLASS}`}>{move.error}</p> : null}

      {open ? (
        // A fieldset, so a role that can only view reads every setting and can change none.
        <fieldset ref={settings} disabled={!canWrite} className="mt-4 min-w-0 space-y-4 border-t border-border/60 pt-4">
          {problem ? <p className="text-sm text-foreground">Residents are not asked this question. {problem}</p> : null}
          {/* Closed to typing while these save. Answer options save on their own, so they stay open. */}
          <fieldset disabled={busy} className="min-w-0 space-y-4">
          <label className="flex flex-col gap-1">
            <span className={LABEL_CLASS}>Prompt</span>
            <Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={2} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL_CLASS}>Help text</span>
            <Input value={helpText} onChange={(e) => setHelpText(e.target.value)} placeholder="Optional guidance shown under the question" />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> Required
          </label>
          <ConfigEditor type={question.question_type} config={config} onChange={setConfig} />
          <ConditionEditor earlier={earlier} config={config} onChange={setConfig} />
          </fieldset>
          {def.usesOptions ? (
            <OptionManager
              campaignId={campaignId}
              question={question}
              canWrite={canWrite}
              onChange={(update) => onUpdate((current) => ({ ...current, options: update(current.options ?? []) }))}
              onUnsaved={setOptionUnsaved}
            />
          ) : null}
          {error ? <p role="alert" className={ERROR_CLASS}>{error}</p> : null}
          {nothingToSave && !changed ? (
            <p role="status" className="text-sm text-foreground">No changes to save.</p>
          ) : null}
          {/* These wait for a move to finish: it is rewriting positions, and a question deleted or archived under it would come back or break the order check. */}
          {canWrite ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" data-focus-key={`${question.id}:save`} onClick={() => void save()} disabled={busy || move.saving}>
                {pending === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save
              </Button>
              <Button
                type="button"
                variant={published ? "outline" : "default"}
                size="sm"
                data-focus-key={`${question.id}:publish`}
                disabled={busy || move.saving || (goesLive === "publishing" && notReady !== null)}
                aria-describedby={goesLive === "publishing" && notReady ? notReadyId : undefined}
                onClick={() => void togglePublished()}
              >
                {pending === "publish" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {published ? "Unpublish" : "Publish to the public survey"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-focus-key={`${question.id}:archive`}
                disabled={busy || move.saving || (goesLive === "restoring" && notReady !== null)}
                aria-describedby={goesLive === "restoring" && notReady ? notReadyId : undefined}
                onClick={() => void toggleArchive()}
              >
                {pending === "archive" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {question.is_active ? "Archive" : "Restore"}
              </Button>
              <Button type="button" variant="ghost" size="sm" data-focus-key={`${question.id}:delete`} disabled={busy || move.saving} onClick={() => void del()}>
                {pending === "delete" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete
              </Button>
              {notReady ? <p id={notReadyId} className="text-sm text-muted-foreground">{notReady}</p> : null}
            </div>
          ) : null}
        </fieldset>
      ) : null}
    {confirmDialog}
    </div>
  );
}

export function EngagementSurveyBuilder({
  campaignId,
  categories,
  initialQuestions,
  answeredQuestionIds = [],
  canWrite,
}: {
  campaignId: string;
  categories: Category[];
  initialQuestions: QuestionRow[];
  answeredQuestionIds?: string[];
  /** The page's own engagement.write answer. Every write route asks the same question again. */
  canWrite: boolean;
}) {
  const [questions, setQuestions] = useState<QuestionRow[]>(initialQuestions);
  const [type, setType] = useState<SurveyQuestionType>("single_choice");
  const [prompt, setPrompt] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [required, setRequired] = useState(false);
  // Settings a type cannot be added without. Only a budget has one, its total.
  const [config, setConfig] = useState<Record<string, unknown>>({});
  useLeaveWarning(Boolean(prompt.trim()) || Object.keys(config).length > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ id: string; direction: "up" | "down" } | null>(null);
  const [moveError, setMoveError] = useState<{ id: string; message: string } | null>(null);
  const [container, returnFocus] = useFocusReturn<HTMLElement>();

  /**
   * MOVE ONE QUESTION ONE PLACE.
   *
   * The order is checked HERE first, with the same function the server uses,
   * against the survey a resident is asked (active and published). A question
   * shown only after an earlier answer cannot go above the question it waits
   * on, and saying so before anything is written matters: a move is more than
   * one write, and part way through two questions can share a position, where
   * the server's own check compares against an order nobody chose.
   *
   * Positions that are all different are swapped, two writes. When any are
   * shared (a question deleted and another added reuses a number), every
   * question is given a fresh position above the highest in use, last question
   * first, so the list never passes through an order other than the old one
   * and the new one.
   *
   * The writes are separate requests. If one is refused the earlier ones are
   * put back, and the list changes on screen only when every write landed.
   */
  async function moveQuestion(index: number, delta: -1 | 1) {
    const next = moved(questions, index, delta);
    // Not while a question is being added either: it is given the place after
    // the last one, and a move may be about to renumber them all.
    if (!next || moving || busy) return;
    const question = questions[index];
    setMoveError(null);

    const asked = (rows: QuestionRow[]) =>
      rows
        .filter(isAsked)
        .map((q) => ({
          id: q.id,
          prompt: q.prompt,
          question_type: q.question_type,
          config: q.config_json,
          optionIds: (q.options ?? []).filter((option) => option.is_active).map((option) => option.id),
        }));
    const already = new Set(validateSurveyConditionGraph(asked(questions)).map((problem) => `${problem.code}:${problem.questionId}`));
    const refused = validateSurveyConditionGraph(asked(next)).find((problem) => !already.has(`${problem.code}:${problem.questionId}`));
    if (refused) return setMoveError({ id: question.id, message: refused.message });

    const positions = questions.map((q) => q.sort_order);
    const top = Math.max(...positions) + 1;
    const writes: { row: QuestionRow; sortOrder: number }[] =
      new Set(positions).size === positions.length
        ? [
            { row: question, sortOrder: questions[index + delta].sort_order },
            { row: questions[index + delta], sortOrder: question.sort_order },
          ]
        : next.map((row, position) => ({ row, sortOrder: top + position })).reverse();
    if (writes.some((write) => write.sortOrder > MAX_SORT_ORDER)) {
      return setMoveError({ id: question.id, message: "This survey has run out of positions. Delete a question you no longer need, then try again." });
    }

    setMoving({ id: question.id, direction: delta < 0 ? "up" : "down" });
    const url = (id: string) => `/api/engagement/campaigns/${campaignId}/survey/questions/${id}`;
    const landed: typeof writes = [];
    try {
      for (const write of writes) {
        await api(url(write.row.id), "PATCH", { sortOrder: write.sortOrder });
        landed.push(write);
      }
      const saved = new Map(writes.map((write) => [write.row.id, write.sortOrder]));
      // Reorder the list as it is NOW. A question deleted while the writes
      // were on their way stays gone, and one this move never saw keeps its
      // place after the rest.
      const place = new Map(next.map((row, position) => [row.id, position]));
      setQuestions((prev) => [
        ...prev
          .filter((q) => place.has(q.id))
          .sort((a, b) => place.get(a.id)! - place.get(b.id)!)
          .map((q) => ({ ...q, sort_order: saved.get(q.id) ?? q.sort_order })),
        ...prev.filter((q) => !place.has(q.id)),
      ]);
    } catch (err) {
      const reason = sentence(err instanceof Error ? err.message : "Failed to move question");
      try {
        for (const write of landed.reverse()) await api(url(write.row.id), "PATCH", { sortOrder: write.row.sort_order });
        setMoveError({ id: question.id, message: landed.length > 0 ? `${reason} The order was not changed.` : reason });
      } catch {
        setMoveError({ id: question.id, message: `${reason} The order may be partly saved. Reload the page to see it.` });
      }
    } finally {
      setMoving(null);
      returnFocus(`${question.id}:${delta < 0 ? "up" : "down"}`, `${question.id}:${delta < 0 ? "down" : "up"}`);
    }
  }

  async function addQuestion(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // An unreadable total stays on screen with its reason, and nothing is sent.
    if (!prompt.trim() || busy || moving || focusInvalidAmount(e.currentTarget)) return;
    setError(null);
    setBusy(true);
    try {
      const payload = await api(`/api/engagement/campaigns/${campaignId}/survey/questions`, "POST", {
        questionType: type,
        prompt: prompt.trim(),
        required,
        config,
        // After the highest position in use. `questions.length` repeats a
        // number once any earlier question has been deleted.
        sortOrder: questions.reduce((max, q) => Math.max(max, q.sort_order + 1), 0),
        categoryId: categoryId || undefined,
      });
      setQuestions((prev) => [...prev, { ...(payload.question as QuestionRow), options: [] }]);
      setPrompt("");
      setRequired(false);
      setConfig({});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add question");
    } finally {
      setBusy(false);
      returnFocus("new-question");
    }
  }

  // "Live" is what a participant is actually asked: active AND published. The
  // count in the header used to say "active", which after drafts exist would
  // include questions nobody outside this workspace can see.
  const liveCount = questions.filter(isAsked).length;
  const draftCount = questions.filter((q) => isDraft(q)).length;

  return (
    <article ref={container} className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <p className="module-section-label">Survey builder</p>
          <h3 className="module-section-title">Survey and form questions</h3>
          <p className="module-section-description">
            Build a structured survey participants answer alongside map comments. {liveCount} question
            {liveCount === 1 ? "" : "s"} on the public survey
            {draftCount > 0
              ? `, and ${draftCount} draft${draftCount === 1 ? "" : "s"} nobody outside this workspace can see`
              : ""}
            .
          </p>
        </div>
      </div>

      <div className="mt-5 space-y-3">
        {questions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{canWrite ? "No questions yet. Add your first below." : "No questions yet."}</p>
        ) : (
          questions.map((question, index) => (
            <QuestionCard
              hasAnswers={answeredQuestionIds.includes(question.id)}
              key={question.id}
              campaignId={campaignId}
              question={question}
              // Only questions a respondent reaches FIRST can gate this one —
              // and only ones a respondent reaches AT ALL, so a draft is not
              // offered as something to condition on. Publishing re-validates
              // the graph server-side, which is what catches a draft that was
              // gated on another draft before either went live.
              earlier={questions.slice(0, index).filter(isAsked)}
              move={{
                number: index + 1,
                onUp: index > 0 ? () => void moveQuestion(index, -1) : undefined,
                onDown: index < questions.length - 1 ? () => void moveQuestion(index, 1) : undefined,
                pending: moving?.id === question.id ? moving.direction : null,
                locked: moving !== null || busy,
                saving: moving !== null,
                error: moveError?.id === question.id ? moveError.message : null,
              }}
              canWrite={canWrite}
              onUpdate={(update) => setQuestions((prev) => prev.map((q) => (q.id === question.id ? update(q) : q)))}
              onRemove={(id) => {
                setQuestions((prev) => prev.filter((q) => q.id !== id));
                returnFocus(`${(questions[index + 1] ?? questions[index - 1])?.id}:open`, "new-question");
              }}
            />
          ))
        )}
      </div>

      {canWrite ? (
        <form onSubmit={addQuestion} className="mt-6 border-t border-border/60 pt-5"><fieldset disabled={busy} className="min-w-0 space-y-3">
          <p className={LABEL_CLASS}>Add a question</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">Type</span>
              <select className={SELECT_CLASS} value={type} onChange={(e) => { setType(e.target.value as SurveyQuestionType); setConfig({}); }}>
                {SURVEY_QUESTION_TYPES_LIST.map((t) => (
                  <option key={t} value={t}>{SURVEY_QUESTION_TYPES[t].label}</option>
                ))}
              </select>
            </label>
            {categories.length > 0 ? (
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-muted-foreground">Section (optional)</span>
                <select className={SELECT_CLASS} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                  <option value="">No section</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
          <label className="flex flex-col gap-1">
            <span className={LABEL_CLASS}>Prompt</span>
            <Textarea data-focus-key="new-question" value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={2} placeholder="What would you like to ask?" />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> Required
          </label>
          {/* Keyed on the list, so a total typed for the question just added does not stay in the box. */}
          {type === "budget_allocation" ? <ConfigEditor key={questions.length} type={type} config={config} onChange={setConfig} /> : null}
          {error ? <p role="alert" className={ERROR_CLASS}>{error}</p> : null}
          <Button type="submit" disabled={busy || moving !== null || !prompt.trim()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add question
          </Button>
          <p className="text-xs text-muted-foreground">
            A new question starts as a draft. Open it to {SURVEY_QUESTION_TYPES[type].usesOptions ? "add its options and " : ""}publish it.
          </p>
        </fieldset></form>
      ) : null}
    </article>
  );
}
