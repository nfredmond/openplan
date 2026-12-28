import { csvCellForValue, escapeCsvField } from "@/lib/export/csv";
import { formatMoney } from "@/lib/money/format";
import { sumMoney } from "@/lib/money/optional-amount";
import { titleizeProgramValue } from "@/lib/programs/catalog";
import { formatProjectEstimate, INVALID_RECORDED_ESTIMATE } from "@/lib/projects/estimated-cost";
import { formatRtpPortfolioRoleLabel } from "@/lib/rtp/catalog";

/**
 * A program's projects as the table and the file show them. Both are built from
 * the same rows and the same words, so they cannot disagree.
 */

export type ProgramProjectRecord = {
  id: string;
  name: string | null;
  status: string | null;
  delivery_phase: string | null;
  /** Read as text, so a large cost keeps every digit. */
  estimated_cost_amount: string | null;
  estimated_cost_currency: string | null;
  estimated_cost_basis_year: number | null;
};

export type ProgramProjectPlanRecord = {
  project_id: string;
  portfolio_role: string | null;
  rtp_cycles: { title: string | null } | Array<{ title: string | null }> | null;
};

export type ProgramProjectRow = {
  id: string;
  /** False when the program links to a project that is no longer here. */
  found: boolean;
  name: string;
  status: string;
  phase: string;
  cost: string | null;
  currency: string | null;
  priceYear: number | null;
  plans: string;
};

const NOT_RECORDED = "Not recorded";

function planLabel(link: ProgramProjectPlanRecord): string {
  const cycle = Array.isArray(link.rtp_cycles) ? link.rtp_cycles[0] : link.rtp_cycles;
  return `${cycle?.title?.trim() || "Untitled plan"} (${formatRtpPortfolioRoleLabel(link.portfolio_role)})`;
}

/** One row per project id, in name order. An id with no project still gets a row. */
export function buildProgramProjectRows(input: {
  projectIds: readonly string[];
  projects: readonly ProgramProjectRecord[];
  planLinks: readonly ProgramProjectPlanRecord[];
}): ProgramProjectRow[] {
  const projectById = new Map(input.projects.map((project) => [project.id, project] as const));
  const plansByProject = new Map<string, string[]>();
  for (const link of input.planLinks) {
    plansByProject.set(link.project_id, [...(plansByProject.get(link.project_id) ?? []), planLabel(link)]);
  }

  return [...new Set(input.projectIds)]
    .map((id) => {
      const project = projectById.get(id);
      return {
        id,
        found: Boolean(project),
        name: project ? project.name?.trim() || "Untitled project" : "Project not found",
        status: titleizeProgramValue(project?.status),
        phase: titleizeProgramValue(project?.delivery_phase),
        cost: project?.estimated_cost_amount ?? null,
        currency: project?.estimated_cost_currency ?? null,
        priceYear: project?.estimated_cost_basis_year ?? null,
        plans: (plansByProject.get(id) ?? []).sort().join("; ") || "Not found in a plan here",
      };
    })
    .sort(
      (left, right) =>
        Number(right.found) - Number(left.found) ||
        left.name.localeCompare(right.name, "en-US", { numeric: true, sensitivity: "base" }) ||
        left.id.localeCompare(right.id)
    );
}

export function programProjectCostText(row: ProgramProjectRow): string {
  return row.cost === null ? NOT_RECORDED : formatProjectEstimate(row.cost, row.currency ?? "");
}

/** The file keeps the plain number, and says what the table says when there is none to give. */
function csvCost(row: ProgramProjectRow): string {
  const shown = programProjectCostText(row);
  return row.cost === null || shown === INVALID_RECORDED_ESTIMATE ? shown : row.cost;
}

/**
 * The line under the table. Costs are added only when they share one recorded
 * price year and one currency, and the line says how many projects it covers.
 */
export function programProjectTotalText(rows: readonly ProgramProjectRow[]): string | null {
  const priced = rows.filter((row) => row.cost !== null);
  if (priced.length === 0) return null;
  const [{ currency, priceYear }] = priced;
  const noTotal = "No total. The costs do not share one recorded price year and currency.";
  if (!currency || priceYear === null) return noTotal;
  if (priced.some((row) => row.currency !== currency || row.priceYear !== priceYear)) return noTotal;

  let total: string;
  try {
    total = formatMoney(sumMoney(priced.map((row) => row.cost)), {
      precision: "hundredths",
      currency,
      currencyDisplay: "code",
    });
  } catch {
    return "No total. A recorded cost is not a valid amount.";
  }
  const covers =
    priced.length === rows.length
      ? "Total"
      : `Total for the ${priced.length} of ${rows.length} projects with a recorded cost`;
  return `${covers}: ${total} in ${priceYear} prices`;
}

export function buildProgramProjectCsv(rows: readonly ProgramProjectRow[]): string {
  const header = ["Project", "Status", "Phase", "Estimated cost", "Currency", "Price year", "Regional plan"];
  const lines = rows.map((row) =>
    [
      escapeCsvField(row.name),
      escapeCsvField(row.status),
      escapeCsvField(row.phase),
      escapeCsvField(csvCost(row)),
      escapeCsvField(row.currency ?? NOT_RECORDED),
      csvCellForValue(row.priceYear ?? NOT_RECORDED),
      escapeCsvField(row.plans),
    ].join(",")
  );
  return `${[header.join(","), ...lines].join("\r\n")}\r\n`;
}

export function programProjectCsvFilename(title: string | null | undefined): string {
  const slug = (title ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en-US")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/, "");
  return `${slug || "program"}-projects.csv`;
}
