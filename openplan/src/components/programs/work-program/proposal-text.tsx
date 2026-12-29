import type { ReactNode } from "react";
import { formatMoney } from "@/lib/money/format";
import type { WorkProgramDraft } from "@/lib/programs/work-program/schema";

function Passage({ title, children }: { title: string; children: ReactNode }) {
  return children ? <div><h5 className="font-medium">{title}</h5><div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{children}</div></div> : null;
}
/** The saved work program to read, for a role that cannot edit it. */
export function WorkProgramProposalText({ draft }: { draft: WorkProgramDraft }) {
  const money = (amount: number | null) => formatMoney(amount, { precision: "auto", currency: draft.currency, absent: "Not set" });
  const funds = new Map(draft.preparation?.funds.map(fund => [fund.id, fund.name]));
  return <section className="space-y-4 rounded-lg border p-4">
    <h3 className="text-xl font-semibold">{draft.agency || "Work program"}</h3>
    <p className="text-sm">{draft.periodStart && draft.periodEnd ? `${draft.periodStart} to ${draft.periodEnd}` : "No dates set"}{draft.responsibleAuthority && ` · ${draft.responsibleAuthority}`}</p>
    <div className="space-y-3 text-sm"><Passage title="Program narrative">{draft.introduction}</Passage><Passage title="Staffing and organization">{draft.staffing}</Passage><Passage title="Financial notes">{draft.financialNotes}</Passage></div>
    <h4 className="font-semibold">Work elements</h4>
    {draft.elements.length === 0 && <p className="text-sm text-muted-foreground">No work elements yet.</p>}
    {draft.elements.map(element => {
      const lines = [
        ...element.budget.map(line => ({ id: line.id, label: line.label, amount: line.amount, kind: line.kind === "revenue" ? "Funding" : "Cost" })),
        ...(draft.preparation?.allocations ?? []).filter(row => row.elementId === element.id).map(row => ({ id: row.id, label: funds.get(row.fundId) ?? "", amount: row.amount, kind: "Funding" })),
        ...(draft.preparation?.costs ?? []).filter(row => row.elementId === element.id).map(row => ({ id: row.id, label: row.label, amount: row.amount, kind: "Cost" })),
      ];
      return <details key={element.id} id={`owp-row-${element.id}`} className="rounded-md border p-3"><summary className="cursor-pointer font-medium [overflow-wrap:anywhere]">{element.code} {element.title}</summary><div className="mt-3 space-y-3 text-sm">
        <Passage title="Responsible">{element.responsible}</Passage><Passage title="Schedule">{element.schedule}</Passage><Passage title="Objective">{element.objective}</Passage><Passage title="Discussion">{element.discussion}</Passage>
        {([["Tasks", element.tasks], ["Products", element.products]] as const).map(([title, rows]) => <Passage key={title} title={title}>{rows.length > 0 && <ul className="list-inside list-disc">{rows.map(row => <li key={row.id}>{row.description}</li>)}</ul>}</Passage>)}
        <Passage title="Budget">{lines.length > 0 && <ul className="list-inside list-disc">{lines.map(line => <li key={line.id}>{[line.kind, line.label].filter(Boolean).join(", ")}: {money(line.amount)}</li>)}</ul>}</Passage>
      </div></details>;
    })}
  </section>;
}
