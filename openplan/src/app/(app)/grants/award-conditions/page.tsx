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
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { readRecordWorkspaceRole } from "@/lib/workspaces/membership";
import { ReadOnlyAccessNote } from "@/components/workspaces/read-only-access-note";
import { loadWorkspaceCalendar, verifiedCalendar } from "@/lib/time/workspace-calendar";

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

export default async function AwardConditionsPage({ searchParams }: { searchParams: Promise<{ opportunityId?: string; awardId?: string }> }) {
  const params = await searchParams; const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return <AwardConditionsState><p>Sign in to review award conditions.</p></AwardConditionsState>;
  let opportunityId = params.opportunityId;
  if (!opportunityId && params.awardId) {
    const award = await client.from("funding_awards").select("id, funding_opportunity_id").eq("id", params.awardId).maybeSingle();
    opportunityId = award.data?.funding_opportunity_id ?? undefined;
  }
  if (!opportunityId) return <AwardConditionsState><p>Select the linked grant opportunity first. An unlinked award needs an explicit matching opportunity.</p></AwardConditionsState>;
  const opportunity = await client.from("funding_opportunities").select("id, workspace_id, project_id, program_id, title, pursuit_kind, expected_award_amount").eq("id", opportunityId).maybeSingle();
  const o = opportunity.data;
  if (!o || opportunity.error || o.pursuit_kind !== "grant" || !o.project_id) return <AwardConditionsState><p>Select a grant linked to a project.</p></AwardConditionsState>;
  const awards = await client.from("funding_awards").select(HANDOFF_AWARD_SELECT, { count: "exact" }).eq("workspace_id", o.workspace_id).eq("project_id", o.project_id).order("created_at");
  if (awards.error || awards.count !== awards.data?.length) {
    if (looksLikePendingSchema(awards.error?.message)) return <AwardConditionsState><SetupPendingNotice consequence="Award conditions are unavailable. No handoff was saved.">Apply migration 20261018000003_award_condition_handoff, then retry.</SetupPendingNotice></AwardConditionsState>;
    return <AwardConditionsState><p>Award conditions could not be read completely. No handoff was saved. {READ_FAILURE_PLANNER_ACTION}</p><OperatorDetail>{awards.error?.message ?? "The exact count does not match the returned award set."}</OperatorDetail></AwardConditionsState>;
  }
  // Recording an award as already closed is owner or admin only (awards.close).
  // An unreadable role hides the controls. The routes check again.
  const reads = new ReadFailureLog();
  const role = await readRecordWorkspaceRole(client, user.id, o.workspace_id, reads);
  const canRecordClosure = canAccessWorkspaceAction("awards.close", role);
  const canWrite = canAccessWorkspaceAction("programs.write", role);
  const available = awards.data.filter((a) => !a.funding_opportunity_id || a.funding_opportunity_id === o.id);
  const calendar = verifiedCalendar(await loadWorkspaceCalendar(client, o.workspace_id));
  return <div className="module-page space-y-6">
    <Link href="/grants?tab=awards">Back to Grants</Link>
    <header><h1 className="text-2xl font-semibold">Award conditions</h1><p>{o.title}</p><p className="text-sm text-muted-foreground">Select the specific award. Review the application beside actual notice terms. Issuance, recipient acceptance and spending authorization remain separate.</p></header>
    {isReadOnlyWorkspaceRole(role) ? <ReadOnlyAccessNote /> : null}
    <ReadFailureNotice reads={reads} />
    {available.map((a) => <AwardConditionHandoff key={a.id} awardId={a.id} opportunityId={o.id} title={a.title} initiallyOpen={a.id === params.awardId} canWrite={canWrite} />)}
    {!available.length ? <p>No matching award exists yet.{canWrite ? " Add it below, then select the returned award here." : null}</p> : null}
    {canWrite ? <ProjectFundingAwardCreator projectId={o.project_id} opportunityOptions={[{ id: o.id, title: o.title }]} defaultOpportunityId={o.id} defaultProgramId={o.program_id} titleLabel="Record another award" canRecordClosure={canRecordClosure} calendar={calendar} description="Multiple awards may fund the same opportunity and project. Award entry remains separate from source-confirmed conditions." /> : null}
  </div>;
}
