import Link from "next/link";
import type { ReactNode } from "react";
import { moduleMetadata } from "@/lib/ui/page-title";
import { SetupPendingNotice } from "@/components/ui/setup-pending-notice";
import { OperatorDetail, READ_FAILURE_PLANNER_ACTION, ReadFailureNotice } from "@/components/ui/read-failure-notice";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import { createClient } from "@/lib/supabase/server";
import { ProjectFundingAwardCreator } from "@/components/projects/project-funding-award-creator";
import { AwardConditionHandoff } from "@/components/grants/award-condition-handoff";
import { HANDOFF_AWARD_SELECT } from "@/lib/grants/award-handoff";
import { canAccessWorkspaceAction, isReadOnlyWorkspaceRole } from "@/lib/auth/role-matrix";
import { loadWorkspaceCalendar, verifiedCalendar } from "@/lib/time/workspace-calendar";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { readRecordWorkspaceRole } from "@/lib/workspaces/membership";
import { RecordWorkspaceGate } from "@/components/workspaces/record-workspace-gate";
import { ReadOnlyAccessNote } from "@/components/workspaces/read-only-access-note";

export const metadata = moduleMetadata("Award conditions");

function AwardConditionsState({ children }: { children: ReactNode }) {
  return (
    <div className="module-page">
      <Link href="/grants">Back to Grants</Link>
      <h1 className="text-2xl font-semibold">Award conditions</h1>
      {children}
    </div>
  );
}

/** An award recorded without an opportunity: the person says which of the project's grants it came from. */
async function ChooseAwardOpportunity({ client, award }: {
  client: Awaited<ReturnType<typeof createClient>>;
  award: { id: string; title: string; project_id: string };
}) {
  const grants = await client.from("funding_opportunities").select("id, title").eq("project_id", award.project_id).eq("pursuit_kind", "grant").order("title");
  if (grants.error) return <AwardConditionsState><p>This project&rsquo;s grant opportunities could not be read. {READ_FAILURE_PLANNER_ACTION}</p><OperatorDetail>{grants.error.message}</OperatorDetail></AwardConditionsState>;
  if (!grants.data.length) return (
    <AwardConditionsState>
      <p>{award.title} is not linked to a grant opportunity, and its project has none.</p>
      <Link className="underline" href="/grants?tab=gaps#grants-opportunity-creator">Add the grant opportunity first</Link>
    </AwardConditionsState>
  );
  return (
    <AwardConditionsState>
      <p>Which grant opportunity did {award.title} come from?</p>
      <ul className="space-y-2">
        {grants.data.map((grant) => (
          <li key={grant.id}>
            <Link className="underline" href={`/grants/award-conditions?opportunityId=${grant.id}&awardId=${award.id}`}>{grant.title}</Link>
          </li>
        ))}
      </ul>
    </AwardConditionsState>
  );
}

export default async function AwardConditionsPage({ searchParams }: { searchParams: Promise<{ opportunityId?: string; awardId?: string }> }) {
  const params = await searchParams; const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return <AwardConditionsState><p>Sign in to review award conditions.</p></AwardConditionsState>;
  let opportunityId = params.opportunityId;
  if (!opportunityId && params.awardId) {
    const award = await client.from("funding_awards").select("id, workspace_id, title, project_id, funding_opportunity_id").eq("id", params.awardId).maybeSingle();
    if (award.error) return <AwardConditionsState><p>This award could not be read. {READ_FAILURE_PLANNER_ACTION}</p><OperatorDetail>{award.error.message}</OperatorDetail></AwardConditionsState>;
    opportunityId = award.data?.funding_opportunity_id ?? undefined;
    if (award.data && !opportunityId) return <RecordWorkspaceGate workspaceId={award.data.workspace_id}><ChooseAwardOpportunity client={client} award={award.data} /></RecordWorkspaceGate>;
  }
  if (!opportunityId) return <AwardConditionsState><p>Open award conditions from a grant opportunity or an award.</p></AwardConditionsState>;
  const opportunity = await client.from("funding_opportunities").select("id, workspace_id, project_id, program_id, title, pursuit_kind, expected_award_amount").eq("id", opportunityId).maybeSingle();
  const o = opportunity.data;
  if (opportunity.error) return <AwardConditionsState><p>This grant could not be read. {READ_FAILURE_PLANNER_ACTION}</p><OperatorDetail>{opportunity.error.message}</OperatorDetail></AwardConditionsState>;
  if (!o) return <AwardConditionsState><p>This grant was not found. It may have been removed, or it belongs to another workspace.</p></AwardConditionsState>;
  if (o.pursuit_kind !== "grant" || !o.project_id) return <AwardConditionsState><p>Link this grant to a project first. Award conditions belong to a project&rsquo;s award.</p></AwardConditionsState>;
  const awards = await client.from("funding_awards").select(HANDOFF_AWARD_SELECT, { count: "exact" }).eq("workspace_id", o.workspace_id).eq("project_id", o.project_id).order("created_at");
  if (awards.error || awards.count !== awards.data?.length) {
    if (looksLikePendingSchema(awards.error?.message)) return <AwardConditionsState><SetupPendingNotice consequence="Award conditions are unavailable. Nothing was saved.">Apply migration 20261018000003_award_condition_handoff, then retry.</SetupPendingNotice></AwardConditionsState>;
    return <AwardConditionsState><p>Award conditions could not be read completely. Nothing was saved. {READ_FAILURE_PLANNER_ACTION}</p><OperatorDetail>{awards.error?.message ?? "The exact count does not match the returned award set."}</OperatorDetail></AwardConditionsState>;
  }
  // Recording an award needs programs.write, and recording one as already
  // closed is owner or admin only (awards.close). An unreadable role hides the
  // controls. The routes check again.
  const reads = new ReadFailureLog();
  const role = await readRecordWorkspaceRole(client, user.id, o.workspace_id, reads);
  const canRecordClosure = canAccessWorkspaceAction("awards.close", role);
  const canWrite = canAccessWorkspaceAction("programs.write", role);
  const available = awards.data.filter((a) => !a.funding_opportunity_id || a.funding_opportunity_id === o.id);
  const calendar = verifiedCalendar(await loadWorkspaceCalendar(client, o.workspace_id));
  return <RecordWorkspaceGate workspaceId={o.workspace_id}><div className="module-page space-y-6">
    <Link href="/grants?tab=awards">Back to Grants</Link>
    <header><h1 className="text-2xl font-semibold">Award conditions</h1><p>{o.title}</p>{canWrite ? <p className="text-sm text-muted-foreground">Enter the terms from the award notice and compare them with your application.</p> : null}</header>
    {isReadOnlyWorkspaceRole(role) ? <ReadOnlyAccessNote /> : null}
    <ReadFailureNotice reads={reads} />
    {available.map((a) => <AwardConditionHandoff key={a.id} userId={user.id} awardId={a.id} opportunityId={o.id} title={a.title} initiallyOpen={a.id === params.awardId} canWrite={canWrite} calendar={calendar} />)}
    {!available.length ? <p>No award is recorded for this grant yet.{canWrite ? " Record it below." : ""}</p> : null}
    {canWrite ? <ProjectFundingAwardCreator projectId={o.project_id} opportunityOptions={[{ id: o.id, title: o.title }]} defaultOpportunityId={o.id} defaultProgramId={o.program_id} titleLabel="Record another award" canRecordClosure={canRecordClosure} calendar={calendar} description="One grant can have more than one award." /> : null}
  </div></RecordWorkspaceGate>;
}
