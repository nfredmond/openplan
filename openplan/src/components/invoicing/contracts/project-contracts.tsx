import Link from "next/link";
import { canAccessWorkspaceAction, isReadOnlyWorkspaceRole } from "@/lib/auth/role-matrix";
import { inWords } from "@/lib/text/words";
import { createClient } from "@/lib/supabase/server";
type ProjectContractRow = { id: string; title: string; engagement_kind: string };
/** Every contract on the project, or null when the list could not be read whole. */
export async function readProjectContracts(projectId: string, workspaceId: string): Promise<ProjectContractRow[] | null> {
 const client = await createClient(), rows: ProjectContractRow[] = [];
 for (let offset = 0; ; offset += 200) {
  const result = await client.from("invoicing_engagements").select("id,title,engagement_kind").eq("project_id", projectId).eq("workspace_id", workspaceId).order("id").range(offset, offset + 199);
  if (result.error) return null;
  rows.push(...result.data);
  if (result.data.length < 200) return rows;
 }
}
export function ProjectContracts({ projectId, workspaceId, rows, role }: {
 projectId: string; workspaceId: string; rows: ProjectContractRow[] | null;
 /** The reader's role in the project's workspace. */
 role: string | null | undefined;
}) {
 // The contract pages refuse a viewer, so a viewer reads the titles without links.
 const canOpen = Boolean(role) && !isReadOnlyWorkspaceRole(role);
 // Only an owner or administrator gets the form that adds a contract.
 const canCreate = canAccessWorkspaceAction("invoices.write", role);
 if (!rows) return <section className="rounded border p-4"><h2 className="font-semibold">Planning contracts</h2><p>Contracts could not be read. No contract totals are asserted.</p></section>;
 return <section className="space-y-3 rounded border p-4">
  <h2 className="text-lg font-semibold">Planning contracts</h2>
  {canOpen ? <><Link className="underline" href={`/projects/${projectId}/management`}>Weekly assignment management</Link><p className="text-sm text-muted-foreground">Review approved scope, task budgets, source actuals and remaining work.</p></> : null}
  {rows.map(r => <p key={r.id}>{canOpen ? <Link className="underline" href={`/invoicing/engagements/${r.id}`}>{r.title}</Link> : r.title} <span className="text-sm text-muted-foreground">{inWords(r.engagement_kind)}</span></p>)}
  {!rows.length && !canCreate ? <p className="text-sm text-muted-foreground">No contracts linked to this project yet.</p> : null}
  <Link className="text-sm underline" href={`/invoicing?direction=receivables&workspaceId=${workspaceId}`}>{rows.length || !canCreate ? "Open the engagement register" : "Create a project-linked contract in Invoicing"}</Link>
 </section>;
}
