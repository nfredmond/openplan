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

export function requestCostsBeforeObligation({
  obligatedOn,
  periodStart,
  invoiceDate,
}: {
  obligatedOn: string | null | undefined;
  periodStart: string | null | undefined;
  invoiceDate: string | null | undefined;
}): RequestDateWarning[] {
  if (!obligatedOn || !DATE_ONLY.test(obligatedOn)) return [];
  const start = periodStart && DATE_ONLY.test(periodStart) ? periodStart : null;
  const dated = invoiceDate && DATE_ONLY.test(invoiceDate) ? invoiceDate : null;
  const earliest = start ?? dated;
  if (!earliest || earliest >= obligatedOn) return [];
  const which = start ? "'s period starts" : " is dated";
  return [
    {
      code: "costs_before_obligation",
      message: `This request${which} ${earliest}, before the award was obligated on ${obligatedOn}. Costs before that date are generally not reimbursable unless the agreement allows them.`,
    },
  ];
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
