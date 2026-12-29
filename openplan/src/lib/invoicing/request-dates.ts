import { formatWorkDeadlineDate } from "@/lib/work/deadlines";

/**
 * Dates on a reimbursement request that a funder will question.
 *
 * Costs incurred before an award was obligated, authorized or allocated are
 * generally not reimbursable; the program sources are cited on
 * KI-2026-11-16-139 and in migration 20261117000200. OpenPlan does not know
 * which exception an agreement grants, so this warns and never refuses.
 *
 * Dates are compared as calendar days (YYYY-MM-DD text), never as instants, so
 * the answer does not depend on the server's time zone.
 */

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export type RequestDateWarning = {
  code: "costs_before_obligation";
  message: string;
};

type RequestDates = {
  obligatedOn: string | null | undefined;
  periodStart: string | null | undefined;
  invoiceDate: string | null | undefined;
};

/** The day a request's costs start, when that day is before the obligated date. */
function startBeforeObligation({ obligatedOn, periodStart, invoiceDate }: RequestDates) {
  if (!obligatedOn || !DATE_ONLY.test(obligatedOn)) return null;
  const start = periodStart && DATE_ONLY.test(periodStart) ? periodStart : null;
  const dated = invoiceDate && DATE_ONLY.test(invoiceDate) ? invoiceDate : null;
  const earliest = start ?? dated;
  if (!earliest || earliest >= obligatedOn) return null;
  return { earliest, said: start ? "period starts" : "dated" };
}

export function requestCostsBeforeObligation(dates: RequestDates): RequestDateWarning[] {
  const early = startBeforeObligation(dates);
  if (!early) return [];
  const which = early.said === "dated" ? " is dated" : "'s period starts";
  return [
    {
      code: "costs_before_obligation",
      message: `This request${which} ${formatWorkDeadlineDate(early.earliest)}, before the award was obligated on ${formatWorkDeadlineDate(dates.obligatedOn)}. Costs before that date are generally not reimbursable unless the agreement allows them.`,
    },
  ];
}

export function contractDateProblem(start?: string | null, end?: string | null) {
  return start && end && end < start ? "The end date cannot be before the start date." : null;
}

/**
 * What is wrong with the order of an invoice's dates, or null.
 *
 * An invoice cannot fall due before it is dated, and its billing period cannot
 * end before it starts. A blank or unreadable date is not compared. The
 * composers and the routes both ask this, so the form and the server refuse
 * the same thing in the same words.
 */
export function invoiceDateOrderProblem(dates: {
  invoiceDate?: string | null;
  dueDate?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
}): string | null {
  const day = (value: string | null | undefined) => (value && DATE_ONLY.test(value.trim()) ? value.trim() : null);
  const invoiceDate = day(dates.invoiceDate);
  const dueDate = day(dates.dueDate);
  const periodStart = day(dates.periodStart);
  const periodEnd = day(dates.periodEnd);
  if (periodStart && periodEnd && periodEnd < periodStart) return "The billing period cannot end before it starts.";
  if (invoiceDate && dueDate && dueDate < invoiceDate) return "The due date cannot be before the invoice date.";
  return null;
}

/**
 * One worksheet line naming every request on an award that starts before its
 * obligated date, or null when none does. A rejected request asks the funder
 * for nothing, so it is left out.
 */
export function requestsBeforeObligationNotice(
  obligatedOn: string | null | undefined,
  requests: readonly {
    status?: string | null;
    invoice_number?: string | null;
    period_start?: string | null;
    invoice_date?: string | null;
  }[]
): string | null {
  const named = requests.flatMap((request) => {
    if (request.status === "rejected") return [];
    const early = startBeforeObligation({ obligatedOn, periodStart: request.period_start, invoiceDate: request.invoice_date });
    return early ? [`${request.invoice_number?.trim() || "Unnumbered request"} (${early.said} ${early.earliest})`] : [];
  });
  if (named.length === 0) return null;
  const one = named.length === 1;
  return `${named.length} request${one ? " starts" : "s start"} before the award was obligated on ${obligatedOn}: ${named.join("; ")}. The agreement decides whether ${one ? "its" : "their"} costs qualify.`;
}
