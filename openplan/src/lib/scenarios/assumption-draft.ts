import { TRIP_GEN_COMPARISON_BASES, computeTripGeneration, type TripGenProgramInput } from "@/lib/models/ite-trip-generation";
import { parseGuidedBuildAssumption } from "@/lib/models/project-comparison";
import { PLANNER_ASSUMPTION_ALIASES, PLANNER_ASSUMPTION_LABELS, asRecord, isTypedName, planningValue } from "@/lib/scenarios/comparison-source-context";
import { inWords } from "@/lib/text/words";

export type Assumptions = Record<string, unknown>;

/** One line of the assumptions form. */
export type AssumptionRow = {
  id: string;
  /** Where the value is saved. Null for a line the planner just added. */
  path: string[] | null;
  label: string;
  text: string;
  /** Set for a saved list, which the form shows and leaves as it is. */
  fixed?: string;
  multiline?: boolean;
};

export type AssumptionDraft = { rows: AssumptionRow[]; program: Assumptions | null };

/** The road traffic change of a guided comparison. Its other fields are not the planner's to edit. */
const GUIDED_LABELS: Record<string, string> = {
  autoTripChangePct: "Assigned auto trip change (%)",
  basis: "Basis for trip change",
};

export const isGuidedRow = (row: AssumptionRow) => row.path?.[0] === "guidedProjectChange";

function fieldLabel(key: string): string {
  if (Object.hasOwn(PLANNER_ASSUMPTION_LABELS, key)) return PLANNER_ASSUMPTION_LABELS[key];
  return isTypedName(key) ? key : inWords(key.replace(/([a-z\d])([A-Z])(?![A-Z])/g, (_, end, start) => `${end} ${start.toLowerCase()}`));
}

function savedRows(record: Assumptions, parent: string[] = [], prefix = ""): AssumptionRow[] {
  return Object.entries(record).flatMap(([key, value]): AssumptionRow[] => {
    const nested = asRecord(value);
    if (!parent.length && key === "tripGenProgram" && nested) return [];
    const path = [...parent, key];
    const guided = parent[0] === "guidedProjectChange";
    if (guided && !Object.hasOwn(GUIDED_LABELS, key)) return [];
    if (nested && Object.keys(nested).length) return savedRows(nested, path, `${prefix}${fieldLabel(key)} · `);
    const row = { id: JSON.stringify(path), path, label: guided ? GUIDED_LABELS[key] : prefix + fieldLabel(key) };
    if (value !== null && typeof value === "object") return [{ ...row, text: "", fixed: planningValue(value) ?? "Saved list" }];
    const text = value === null ? "" : typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
    return [{ ...row, text, multiline: text.includes("\n") }];
  });
}

export function assumptionDraft(saved: Assumptions): AssumptionDraft {
  return { rows: savedRows(saved), program: asRecord(saved.tripGenProgram) };
}

function typedValue(text: string, saved?: unknown, mustBeNumber = false): unknown {
  const typed = text.trim();
  if (!typed) return null;
  if (typeof saved === "boolean" && /^(yes|no)$/i.test(typed)) return /^yes$/i.test(typed);
  if (typeof saved === "string") return typed;
  const number = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(typed) ? typed.replaceAll(",", "") : typed;
  // Text a number would rewrite, such as code 007 or version 2.10, stays as typed.
  const value = /^-?\d[\d.]*$/.test(number) ? Number(number) : NaN;
  return (mustBeNumber ? Number.isFinite(value) : String(value) === number) ? value : typed;
}

/** The saved key for a name the planner typed: a known field by its label, anything else as a name the card lists. */
function assumptionKey(name: string): string {
  if (Object.hasOwn(PLANNER_ASSUMPTION_LABELS, name)) return PLANNER_ASSUMPTION_ALIASES[name] ?? name;
  const known = Object.keys(PLANNER_ASSUMPTION_LABELS).find(
    (key) => !PLANNER_ASSUMPTION_ALIASES[key] && PLANNER_ASSUMPTION_LABELS[key].toLowerCase() === name.toLowerCase()
  );
  return known ?? (/^[a-z]+\s/.test(name) || !isTypedName(name) ? inWords(name.replaceAll("_", " ").trim()) : name);
}

/** Deletes a saved value, and any group that is left empty by it. */
function removeAt(record: Assumptions, [key, ...rest]: string[]) {
  const group = asRecord(record[key]);
  if (rest.length && group) removeAt(group, rest);
  if (!rest.length || (group && !Object.keys(group).length)) delete record[key];
}

export class TripFieldError extends Error {
  constructor(readonly field: string, message: string) {
    super(message);
  }
}

/** Check the editable inputs in screen order, then let the engine check the full program. */
function checkProgram(program: Assumptions) {
  if (!Array.isArray(program.lineItems) || !program.lineItems.length) {
    throw new TripFieldError("add-use", "Add at least one land use.");
  }
  for (const [index, value] of program.lineItems.entries()) {
    const item = asRecord(value);
    if (!item || (!item.rateKey && !item.rate)) {
      throw new TripFieldError(`use-${index}`, "Remove this land use and add it again to choose a rate.");
    }
    if (typeof item.quantity !== "number" || !Number.isFinite(item.quantity) || item.quantity < 0) {
      throw new TripFieldError(`use-${index}`, "Enter a quantity of zero or more.");
    }
    for (const [field, share] of [["internal", item.internalCaptureShare], ["passby", item.passByShare]] as const) {
      if (share != null && (typeof share !== "number" || !Number.isFinite(share) || share < 0 || share > 1)) {
        throw new TripFieldError(`${field}-${index}`, "Enter a share from 0 to 1.");
      }
    }
  }
  const length = program.avgTripLengthMiles;
  if (typeof length !== "number" || !Number.isFinite(length) || length <= 0) {
    throw new TripFieldError("trip-length", "Enter an average trip length above zero.");
  }
  if (!(TRIP_GEN_COMPARISON_BASES as readonly unknown[]).includes(program.comparisonBasis)) {
    throw new TripFieldError("trip-basis", "Choose a comparison basis.");
  }
  try {
    computeTripGeneration(program as unknown as TripGenProgramInput);
  } catch {
    throw new Error("Check the land use rates and quantities. The trip totals could not be calculated.");
  }
}

/**
 * The saved assumptions with this form's changes made to them. Everything the
 * planner did not change keeps its key, value and type. Throws a sentence for
 * the planner when a change cannot be saved.
 */
export function applyAssumptionDraft(saved: Assumptions, draft: AssumptionDraft): Assumptions {
  const next = structuredClone(saved);
  for (const before of savedRows(saved)) {
    const now = draft.rows.find((row) => row.id === before.id);
    if (now?.text === before.text) continue;
    const path = before.path ?? [];
    const key = path[path.length - 1];
    const parent = path.slice(0, -1).reduce((record, step) => record[step] as Assumptions, next);
    if (now) parent[key] = typedValue(now.text, parent[key], path[0] === "guidedProjectChange");
    else removeAt(next, path);
  }

  const names = new Set(draft.rows.filter((row) => row.path).map((row) => row.label.toLowerCase()));
  for (const row of draft.rows) {
    if (row.path) continue;
    const name = row.label.trim();
    if (!name && !row.text.trim()) continue;
    const key = assumptionKey(name);
    if (!key) throw new Error("Give each assumption a name.");
    const label = fieldLabel(key).toLowerCase();
    if (names.has(label) || Object.hasOwn(next, key)) throw new Error(`${name} is already listed. Change the value there.`);
    names.add(label);
    next[key] = typedValue(row.text);
  }

  if (parseGuidedBuildAssumption(saved) && !parseGuidedBuildAssumption(next)) {
    throw new Error("Enter a trip change from -90 to 200 percent and what it is based on.");
  }

  if (draft.program !== asRecord(saved.tripGenProgram)) {
    if (!draft.program) delete next.tripGenProgram;
    else {
      checkProgram(draft.program);
      next.tripGenProgram = draft.program;
    }
  }
  return next;
}
