import type { ReactNode } from "react";
import { formatMoney } from "@/lib/money/format";
import { reconcileStructuredWorkProgram } from "@/lib/programs/work-program/reconciliation";
import type { WorkProgramDraft } from "@/lib/programs/work-program/schema";

function Passage({ title, children }: { title: string; children: ReactNode }) {
  return children ? <div><h5 className="font-medium">{title}</h5><div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{children}</div></div> : null;
}
const units = { hours: "hours", fte: "FTE", person_months: "person-months" };
/** The rows of `WorkProgramProposalText` that a link can point to. */
export function rowsToRead(draft: WorkProgramDraft): Set<string> {
  const elements = new Set(draft.elements.map(element => element.id)), p = draft.preparation;
  return new Set([...elements, ...(p ? [...p.allocations, ...p.costs, ...p.staffing] : []).filter(row => elements.has(row.elementId)).map(row => row.id)]);
}
/** The saved work program to read, for a role that cannot edit it. */
export function WorkProgramProposalText({ draft, staff = [] }: { draft: WorkProgramDraft; staff?: { value: string; label: string }[] }) {
  const money = (amount: number | null | undefined, absent = "Not set") => formatMoney(amount, { precision: "auto", currency: draft.currency, absent });
  const p = draft.preparation, funds = new Map(p?.funds.map(fund => [fund.id, fund.name]));
  const labor = new Map(p && reconcileStructuredWorkProgram(draft).staff.map(row => [row.id, row.cost]));
  return <section className="space-y-4 rounded-lg border p-4">
    <h3 className="text-xl font-semibold">{draft.agency || "Work program"}</h3>
    <p className="text-sm">{draft.periodStart && draft.periodEnd ? `${draft.periodStart} to ${draft.periodEnd}` : "No dates set"}{draft.responsibleAuthority && ` · ${draft.responsibleAuthority}`}</p>
    <div className="space-y-3 text-sm"><Passage title="Program narrative">{draft.introduction}</Passage><Passage title="Staffing and organization">{draft.staffing}</Passage><Passage title="Financial notes">{draft.financialNotes}</Passage></div>
    <h4 className="font-semibold">Work elements</h4>
    {draft.elements.length === 0 && <p className="text-sm text-muted-foreground">No work elements yet.</p>}
    {draft.elements.map(element => {
      const here = (row: { elementId: string }) => row.elementId === element.id;
      // The funding and staffing tables replace an element's own budget lines, which stay in the draft beside them.
      const lines = p ? [
        ...p.allocations.filter(here).map(row => ({ id: row.id, kind: "Funding", label: funds.get(row.fundId), value: money(row.amount) })),
        ...p.costs.filter(here).map(row => ({ id: row.id, kind: "Cost", label: row.label, value: money(row.amount) })),
        ...p.staffing.filter(here).map(row => ({ id: row.id, kind: "Staffing", label: row.role || staff.find(person => person.value === row.staffId)?.label, value: row.costTreatment === "calculate" ? money(labor.get(row.id), "not known yet") : `${row.quantity === null ? "hours not set" : `${row.quantity} ${units[row.unit]}`}, not in the cost` })),
      ] : element.budget.map(line => ({ id: line.id, kind: line.kind === "revenue" ? "Funding" : "Cost", label: line.label, value: money(line.amount) }));
      return <details key={element.id} id={`owp-row-${element.id}`} className="rounded-md border p-3"><summary className="cursor-pointer font-medium [overflow-wrap:anywhere]">{element.code} {element.title}</summary><div className="mt-3 space-y-3 text-sm">
        <Passage title="Responsible">{element.responsible}</Passage><Passage title="Schedule">{element.schedule}</Passage><Passage title="Objective">{element.objective}</Passage><Passage title="Discussion">{element.discussion}</Passage>
        {([["Tasks", element.tasks], ["Products", element.products]] as const).map(([title, rows]) => <Passage key={title} title={title}>{rows.length > 0 && <ul className="list-inside list-disc">{rows.map(row => <li key={row.id}>{row.description}</li>)}</ul>}</Passage>)}
        <Passage title="Budget">{lines.length > 0 && <ul className="list-inside list-disc">{lines.map(line => <li key={line.id} id={`owp-row-${line.id}`} className="scroll-mt-24">{[line.kind, line.label].filter(Boolean).join(", ")}: {line.value}</li>)}</ul>}</Passage>
      </div></details>;
    })}
  </section>;
}
