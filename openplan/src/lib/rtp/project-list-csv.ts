/**
 * The plan's project list as a spreadsheet file: one row per project.
 *
 * Built from the same document input the HTML and PDF are, so the three cannot
 * list different projects, periods or costs. Reached only through
 * `renderRtpProjectListCsv` in `./export-input`, which opens the sealed
 * document.
 *
 * A project with no cost has an EMPTY cost cell, never 0: a spreadsheet sums a
 * zero as a price. Costs are written as numbers so the column sorts and adds.
 * Names go through the shared CSV layer, so one that starts with `=` opens as
 * text.
 */
import { csvCellForValue, escapeCsvField } from "@/lib/export/csv";
import { parseOptionalAmount } from "@/lib/money/optional-amount";
import { formatRtpPortfolioRoleLabel, projectListPeriodOrder, projectListRoleRank, titleizeRtpValue } from "@/lib/rtp/catalog";
import type { RtpExportDocumentInput } from "@/lib/rtp/export";
import { exportProvenanceLine } from "@/lib/rtp/extraction/display";
import { projectsPricedAfterSpending } from "@/lib/rtp/fiscal-constraint";
import { todayIn, UTC_TIME_ZONE } from "@/lib/time/workspace-calendar";

export const RTP_PROJECT_LIST_CSV_COLUMNS = [
  "Period",
  "Period years",
  "List",
  "Project",
  "Project status",
  "Cost",
  "Price year",
  "Cost source",
  "Priority rationale",
  "Cost note",
] as const;

/** Printed in every priced row when the page citations could not be read. A blank would mean "typed by hand". */
export const RTP_PROJECT_LIST_CSV_SOURCE_UNREAD = "Source could not be read";

/** So Excel reads accented names as UTF-8. */
const UTF8_BOM = "\uFEFF";

type ProjectListDocument = Pick<RtpExportDocumentInput, "cycle" | "linkedProjects"> & {
  options: Pick<RtpExportDocumentInput["options"], "horizonBands" | "transcriptions" | "calendar" | "fiscalConstraint">;
};

export function buildRtpProjectListCsv(document: ProjectListDocument): string {
  const bands = document.options.horizonBands ?? [];
  const transcriptions = document.options.transcriptions;
  const bandById = projectListPeriodOrder(bands);
  const notCounted = projectsPricedAfterSpending(document.options.fiscalConstraint);

  const rows = document.linkedProjects
    .map((link) => {
      const period = link.horizon_band_id ? bandById.get(link.horizon_band_id) : undefined;
      const cost = parseOptionalAmount(link.estimated_cost);
      const transcription = transcriptions?.[link.id] ?? null;
      return {
        periodRank: period?.index ?? Number.MAX_SAFE_INTEGER,
        listRank: projectListRoleRank(link.portfolio_role),
        name: link.project?.name ?? "Linked project",
        cells: [
          period?.band.label ?? "No period assigned",
          period ? `${period.band.startYear}-${period.band.endYear}` : "",
          formatRtpPortfolioRoleLabel(link.portfolio_role),
          link.project?.name ?? "Linked project",
          link.project?.status ? titleizeRtpValue(link.project.status) : "",
          cost,
          cost !== null && link.cost_basis_year ? link.cost_basis_year : null,
          cost === null
            ? ""
            : transcriptions === null
              ? RTP_PROJECT_LIST_CSV_SOURCE_UNREAD
              : transcription
                ? exportProvenanceLine(transcription)
                : "",
          link.priority_rationale?.trim() ?? "",
          notCounted.get(link.id) ?? "",
        ],
      };
    })
    .sort(
      (a, b) => a.periodRank - b.periodRank || a.listRank - b.listRank || a.name.localeCompare(b.name, "en")
    );

  const lines = [
    RTP_PROJECT_LIST_CSV_COLUMNS.map(escapeCsvField).join(","),
    ...rows.map((row) => row.cells.map(csvCellForValue).join(",")),
  ];
  return `${UTF8_BOM}${lines.join("\r\n")}\r\n`;
}

/** `<plan>-project-list-YYYY-MM-DD.csv`, dated on the workspace calendar. */
export function rtpProjectListCsvFilename(document: ProjectListDocument, now: Date = new Date()): string {
  const slug =
    document.cycle.title
      .normalize("NFKD")
      // The accents NFKD split off, so "Cañon" is "canon" and not "can-on".
      .replace(/\p{M}+/gu, "")
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "plan";
  return `${slug}-project-list-${todayIn(document.options.calendar?.timeZone ?? UTC_TIME_ZONE, now)}.csv`;
}
