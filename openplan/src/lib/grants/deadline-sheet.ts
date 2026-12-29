import { csvCellForValue, escapeCsvField } from "@/lib/export/csv";
import { parseExactDecimal, sumMoney, type ExactMoneyAmount } from "@/lib/money/optional-amount";
import { awardSpendByDue } from "@/lib/my-work/sources";
import {
  formatFundingAwardRiskFlagLabel,
  formatFundingAwardSpendingStatusLabel,
  FUNDING_AWARD_CLOSED_SPENDING_STATUS,
  fundingAwardMatchZeroOrBlankText,
  fundingAwardObligationStanding,
  isFundingAwardMatchZeroOrBlank,
} from "@/lib/programs/catalog";
import { calendarDayOf, monthsAfter, todayIn, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { isDeadlinePast } from "@/lib/work/deadlines";

/**
 * The award deadline sheet as a page and as a file. Pure: both are built from
 * the same rows, and a late date is late by the rule My Work and the reminder
 * email use, so they cannot disagree.
 */

export const DEADLINE_SHEET_MONTHS = [3, 6, 12] as const;
export type DeadlineSheetMonths = (typeof DEADLINE_SHEET_MONTHS)[number];
const DEFAULT_MONTHS: DeadlineSheetMonths = 6;

export const NOT_RECORDED = "Not recorded";

export type DeadlineSheetAward = {
  id: string;
  projectId: string;
  /** Null when the project's name could not be read with the award. */
  projectName: string | null;
  title: string;
  awardedAmount: number | string | null;
  matchAmount: number | string | null;
  matchPosture: string | null;
  /**
   * The currency its money is counted in. An award with no terms recorded is in
   * the register's dollars. Null when its terms are not current or name none.
   */
  currencyCode: string | null;
  obligationDueAt: string | null;
  /** The award's own date, or the date on its completed obligation milestone. */
  obligatedOn: string | null;
  expenditureDeadlineAt: string | null;
  spendingStatus: string | null;
  closureBasis: string | null;
  closedAt: string | null;
  riskFlag: string | null;
  /**
   * Its reviewed notice: "current" once those terms apply, and its dates then
   * live in its award conditions. "pending" until then, when the award's own
   * dates are still the deadlines, as on My Work and in the reminder email.
   */
  conditions: "current" | "pending" | null;
  /** Its current terms say the funder rescinded it. */
  rescinded: boolean;
};

export type DeadlineSheetRow = {
  award: DeadlineSheetAward;
  /** The deadline on the workspace calendar, `YYYY-MM-DD`. Null in the two undated lists. */
  day: string | null;
  overdue: boolean;
  /** Billing is closed, but the record cannot show the obligation date was met. */
  needsReview: boolean;
};

export type DeadlineSheetSubtotal = {
  /** Null when the awards have no currency to count in. Never added to a named one. */
  currency: string | null;
  /** Null when no award in the group has an amount. */
  amount: ExactMoneyAmount | null;
  amountMissing: number;
  match: ExactMoneyAmount | null;
  matchMissing: number;
};

export type DeadlineSheetSection = {
  rows: DeadlineSheetRow[];
  subtotals: DeadlineSheetSubtotal[];
  /** Dated after the last day the sheet covers. */
  laterCount: number;
};

export type DeadlineSheet = {
  today: string;
  /** The last day the sheet covers. */
  through: string;
  obligate: DeadlineSheetSection;
  spend: DeadlineSheetSection;
  conditions: DeadlineSheetSection;
  undated: DeadlineSheetSection;
  /** Listed so nobody looks for them, with no total: their money is not open. */
  rescinded: DeadlineSheetSection;
};

export function deadlineSheetMonths(value: string | string[] | undefined): DeadlineSheetMonths {
  return DEADLINE_SHEET_MONTHS.find((months) => String(months) === value) ?? DEFAULT_MONTHS;
}

/** An award with nothing entered is stored as zero, so zero is not an amount. */
export function recordedAwardAmount(award: DeadlineSheetAward): number | string | null {
  const amount = parseExactDecimal(award.awardedAmount);
  return amount && amount.units > BigInt(0) ? award.awardedAmount : null;
}

/**
 * A match left blank is stored as zero. It is a real zero when no match is
 * required, or when the award's terms are current: those state their match,
 * zero included. Any other zero is null here and reads as zero or not entered.
 */
export function recordedMatchAmount(award: DeadlineSheetAward): number | string | null {
  if (award.conditions !== "current" && isFundingAwardMatchZeroOrBlank(award.matchAmount, award.matchPosture)) return null;
  return parseExactDecimal(award.matchAmount) ? award.matchAmount : null;
}

/** A match that is zero or was left blank, in the award's currency when it has one. */
export function matchZeroOrBlankText(currency: string | null): string {
  return currency ? fundingAwardMatchZeroOrBlankText(currency) : "0.00 or not entered";
}

function subtotalsOf(rows: readonly DeadlineSheetRow[]): DeadlineSheetSubtotal[] {
  const totalOf = (values: Array<number | string | null>) => {
    const recorded = values.filter((value) => value !== null);
    return { total: recorded.length > 0 ? sumMoney(recorded) : null, missing: values.length - recorded.length };
  };
  return [...new Set(rows.map((row) => row.award.currencyCode))]
    .sort((left, right) => (left ?? "").localeCompare(right ?? ""))
    .map((currency) => {
      const awards = rows.map((row) => row.award).filter((award) => award.currencyCode === currency);
      const amount = totalOf(awards.map(recordedAwardAmount));
      const match = totalOf(awards.map(recordedMatchAmount));
      return {
        currency,
        amount: amount.total,
        amountMissing: amount.missing,
        match: match.total,
        matchMissing: match.missing,
      };
    });
}

function compareAwards(left: DeadlineSheetAward, right: DeadlineSheetAward): number {
  return (left.projectName ?? "").localeCompare(right.projectName ?? "", "en-US")
    || left.title.localeCompare(right.title, "en-US")
    || (left.id < right.id ? -1 : 1);
}

function compareRows(left: DeadlineSheetRow, right: DeadlineSheetRow): number {
  if (left.overdue !== right.overdue) return left.overdue ? -1 : 1;
  return (left.day ?? "").localeCompare(right.day ?? "")
    || compareAwards(left.award, right.award);
}

function sectionOf(rows: readonly DeadlineSheetRow[], through: string): DeadlineSheetSection {
  const shown = rows.filter((row) => row.overdue || row.day === null || row.day <= through).sort(compareRows);
  return { rows: shown, subtotals: subtotalsOf(shown), laterCount: rows.length - shown.length };
}

type PlacedAward = {
  award: DeadlineSheetAward;
  obligate: DeadlineSheetRow | null;
  spend: DeadlineSheetRow | null;
  list: "dated" | "conditions" | "undated" | "rescinded";
};

/** Which lists an award belongs in, or null when it is finished with. */
function placeAward(award: DeadlineSheetAward, now: Date, calendar: WorkspaceCalendar): PlacedAward | null {
  const { timeZone } = calendar;
  const closed = award.spendingStatus === FUNDING_AWARD_CLOSED_SPENDING_STATUS;
  if (award.rescinded) return closed ? null : { award, obligate: null, spend: null, list: "rescinded" };
  if (award.conditions === "current") return closed ? null : { award, obligate: null, spend: null, list: "conditions" };

  let obligate: DeadlineSheetRow | null = null;
  const obligateBy = calendarDayOf(award.obligationDueAt, timeZone);
  if (!award.obligatedOn && obligateBy) {
    const standing = fundingAwardObligationStanding(award, now);
    if (standing.state !== "closed_before_deadline") {
      obligate = { award, day: obligateBy, overdue: standing.pastDue, needsReview: standing.state === "review" };
    }
  }

  const spendDue = awardSpendByDue(award.expenditureDeadlineAt);
  const spendBy = calendarDayOf(spendDue, timeZone);
  const spend = !closed && spendBy
    ? { award, day: spendBy, overdue: isDeadlinePast(spendDue, now, calendar), needsReview: false }
    : null;

  if (obligate || spend) return { award, obligate, spend, list: "dated" };
  return closed ? null : { award, obligate, spend, list: "undated" };
}

function placeAwards(awards: readonly DeadlineSheetAward[], now: Date, calendar: WorkspaceCalendar): PlacedAward[] {
  return awards.flatMap((award) => placeAward(award, now, calendar) ?? []);
}

export function buildDeadlineSheet(
  awards: readonly DeadlineSheetAward[],
  { now, calendar, months }: { now: Date; calendar: WorkspaceCalendar; months: DeadlineSheetMonths }
): DeadlineSheet {
  const today = todayIn(calendar.timeZone, now);
  const through = monthsAfter(today, months);
  const placed = placeAwards(awards, now, calendar);
  const undatedRows = (list: PlacedAward["list"]) =>
    placed
      .filter((item) => item.list === list)
      .map(({ award }) => ({ award, day: null, overdue: false, needsReview: false }));
  return {
    today,
    through,
    obligate: sectionOf(placed.flatMap((item) => item.obligate ?? []), through),
    spend: sectionOf(placed.flatMap((item) => item.spend ?? []), through),
    conditions: sectionOf(undatedRows("conditions"), through),
    undated: sectionOf(undatedRows("undated"), through),
    rescinded: { ...sectionOf(undatedRows("rescinded"), through), subtotals: [] },
  };
}

export const DEADLINE_SECTION_TITLES = {
  obligate: "Must be obligated",
  spend: "Must be spent",
  conditions: "Check award conditions",
  undated: "No open deadline recorded",
  rescinded: "Rescinded by the funder",
} as const;

const CSV_COLUMNS = [
  "Section",
  "Project",
  "Award",
  "Amount",
  "Currency",
  "Match",
  "Obligation due",
  "Obligated on",
  "Spend by",
  "Status",
  "Risk flag",
  "Check award conditions",
] as const;

function csvCells({ award, obligate, spend, list }: PlacedAward, timeZone: string): unknown[] {
  const sections = list === "dated"
    ? [obligate && DEADLINE_SECTION_TITLES.obligate, spend && DEADLINE_SECTION_TITLES.spend].filter(Boolean)
    : [DEADLINE_SECTION_TITLES[list]];
  // Current terms keep their dates in their condition records. The row's own
  // dates may be older, so the file does not offer them as deadlines.
  const day = (value: string | null) =>
    award.conditions === "current" ? "See award conditions" : calendarDayOf(value, timeZone) ?? NOT_RECORDED;
  return [
    sections.join("; "),
    award.projectName ?? "Project unavailable",
    award.title,
    recordedAwardAmount(award) ?? NOT_RECORDED,
    award.currencyCode ?? NOT_RECORDED,
    recordedMatchAmount(award) ?? matchZeroOrBlankText(award.currencyCode),
    day(award.obligationDueAt),
    award.obligatedOn ?? NOT_RECORDED,
    day(awardSpendByDue(award.expenditureDeadlineAt)),
    award.rescinded ? "Rescinded" : formatFundingAwardSpendingStatusLabel(award.spendingStatus),
    formatFundingAwardRiskFlagLabel(award.riskFlag),
    award.conditions ? "Yes" : "No",
  ];
}

/**
 * Every open award, one line each, by project. The page's months ahead do not
 * narrow it. With no workspace time zone the obligation days are UTC days, and
 * their heading says so, as the page does.
 */
export function deadlineSheetCsv(
  awards: readonly DeadlineSheetAward[],
  { now, calendar }: { now: Date; calendar: WorkspaceCalendar }
): string {
  const { timeZone, source } = calendar;
  const columns = CSV_COLUMNS.map((column) =>
    column === "Obligation due" && source === "utc_fallback" ? `${column} (UTC)` : column
  );
  const lines = placeAwards(awards, now, calendar)
    .sort((left, right) => compareAwards(left.award, right.award))
    .map((item) => csvCells(item, timeZone).map(csvCellForValue).join(","));
  return [columns.map(escapeCsvField).join(","), ...lines].join("\n") + "\n";
}
