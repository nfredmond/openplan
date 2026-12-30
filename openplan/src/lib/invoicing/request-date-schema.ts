import { z } from "zod";
import { refusedForm } from "@/lib/programs/work-program/refusals";

// The application records date-only values. PostgreSQL has no year zero.
export const requestDate = z.string().date().refine((date) => !date.startsWith("0000-"));

/** The same box names serve new invoices and edits nested under "edit". */
export function refusedInvoice(issues: z.ZodError["issues"]) {
  const fields = issues.map(issue => issue.path[0] === "edit" ? { ...issue, path: issue.path.slice(1) } : issue);
  const date = fields.find(({ path }) => ["periodStart", "periodEnd", "invoiceDate", "dueDate"].includes(String(path[0])));
  return refusedForm(date ? [{ path: date.path, message: "Use a valid calendar date." }] : fields);
}

// Older forms send an empty string for an optional field.
export const optionalRequestDate = z.string().trim().pipe(requestDate.or(z.literal(""))).optional();
