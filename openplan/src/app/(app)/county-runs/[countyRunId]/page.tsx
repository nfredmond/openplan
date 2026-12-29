import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import { isReadOnlyWorkspaceRole } from "@/lib/auth/role-matrix";
import { readRecordWorkspaceRole } from "@/lib/workspaces/membership";
import { RecordWorkspaceGate } from "@/components/workspaces/record-workspace-gate";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { CountyRunDetailClient } from "@/components/county-runs/county-run-detail-client";
import { CountyRunCeqaVmtScreen } from "@/components/county-runs/county-run-ceqa-vmt-screen";
import { loadBehavioralOnrampKpisForWorkspace } from "@/lib/models/behavioral-onramp-kpis";
import { countyRunShowsCeqaScreen, type CountyRunGeography } from "@/lib/models/county-run-vmt-framework";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { CountyRunBehavioralKpisSection } from "./_components/county-run-behavioral-kpis";
import { isUuid } from "@/lib/uuid";
import { recordRowIsAbsent } from "@/lib/routing/record-not-found";
import { isCountyOnrampWorkerConfigured } from "@/lib/config/deployment-health-facts";

type CountyRunDetailPageProps = {
  params: Promise<{ countyRunId: string }>;
  searchParams?: Promise<{ includeScreening?: string }>;
};

export default async function CountyRunDetailPage({ params, searchParams }: CountyRunDetailPageProps) {
  const { countyRunId } = await params;
  if (!isUuid(countyRunId)) notFound();
  const resolvedSearchParams = (await searchParams) ?? {};
  const acceptingScreeningGrade = resolvedSearchParams.includeScreening === "1";

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(`/sign-in?next=/county-runs/${countyRunId}`);
  }

  const { membership } = await loadCurrentWorkspaceMembership(supabase, user.id);

  if (!membership?.workspace_id) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="County onboarding"
        title="Workspace access required"
        description="A county run's outputs belong to the workspace that produced them. You are signed in, but this account is not in a workspace yet, so there is nothing here to review."
      />
    );
  }

  // The row gives the run's name, its workspace and its county. Row security
  // decides which runs the reader may see, as in `/api/county-runs/[id]`, which
  // loads the run for the client view; `RecordWorkspaceGate` offers the switch
  // for a run in another of the reader's workspaces. A failed
  // read is disclosed below as unreadable, never as a run with no name. The
  // county decides whether the CEQA screen applies, so an unread row shows no
  // CEQA screen.
  const countyRunResult = await supabase
    .from("county_runs")
    .select("id, workspace_id, run_name, geography_type, geography_id")
    .eq("id", countyRunId)
    .maybeSingle();

  // No row, with no error, is a run this reader cannot see: a real 404
  // (KI-2026-11-14-280). This route has no `loading.tsx`, so the status holds.
  if (recordRowIsAbsent(countyRunResult)) notFound();

  const reads = new ReadFailureLog();
  reads.check("this county run's record", countyRunResult);
  const countyRun = countyRunResult.data as
    | ({ id: string; workspace_id: string; run_name: string | null } & CountyRunGeography)
    | null;

  // As requireWorkspaceWriteAccess decides in the county run routes. An unread
  // run or role offers no controls.
  const role = countyRun ? await readRecordWorkspaceRole(supabase, user.id, countyRun.workspace_id, reads) : null;

  // The indicators come from the run's own workspace. When the row could not
  // be read, the current workspace is the only one known.
  const kpiResult = await loadBehavioralOnrampKpisForWorkspace({
    supabase,
    workspaceId: countyRun?.workspace_id ?? membership.workspace_id,
    consent: { acceptScreeningGrade: acceptingScreeningGrade },
  });

  const isThisRunRejected = kpiResult.rejectedCountyRunIds.includes(countyRunId);
  const basePathname = `/county-runs/${countyRunId}`;
  const runName = countyRun?.run_name ?? null;
  // CEQA is California law. Outside California this page shows no CEQA screen.
  const showsCeqaScreen = countyRunShowsCeqaScreen(countyRun);

  const kpisForThisRun = kpiResult.kpis.filter((kpi) => kpi.county_run_id === countyRunId);

  return (
    <RecordWorkspaceGate workspaceId={countyRun?.workspace_id}>
      <CountyRunDetailClient
        countyRunId={countyRunId}
        canWrite={role !== null && !isReadOnlyWorkspaceRole(role)}
        readOnly={isReadOnlyWorkspaceRole(role)}
        countyOnrampWorkerConfigured={isCountyOnrampWorkerConfigured()}
      />
      {reads.any ? (
        // Internal page, so the database's own message is shown — the reader
        // here is the person who can act on it.
        <section className="module-page pb-0 pt-0">
          <div
            className="rounded-[0.75rem] border border-destructive/40 bg-destructive/5 px-5 py-4 text-sm text-foreground"
            data-testid="county-run-read-failures"
            role="alert"
          >
            <p>{reads.describe()}</p>
            <p className="mt-1.5 text-label text-muted-foreground">{reads.messages().join(" · ")}</p>
          </div>
        </section>
      ) : null}
      <section className="module-page pb-10 pt-0">
        <CountyRunBehavioralKpisSection
          countyRunId={countyRunId}
          kpis={kpiResult.kpis}
          isThisRunRejected={isThisRunRejected}
          rejectedTotalCount={kpiResult.rejectedCountyRunIds.length}
          acceptingScreeningGrade={acceptingScreeningGrade}
          basePathname={basePathname}
          error={kpiResult.error?.message ?? null}
        />
      </section>
      {showsCeqaScreen ? (
        <section className="module-page pb-10 pt-0">
          <CountyRunCeqaVmtScreen
            countyRunId={countyRunId}
            runName={runName}
            kpis={kpisForThisRun}
            heldBackByScreeningGate={isThisRunRejected && !acceptingScreeningGrade}
            includeScreeningHref={`${basePathname}?includeScreening=1`}
            kpiReadError={kpiResult.error?.message ?? null}
          />
        </section>
      ) : null}
    </RecordWorkspaceGate>
  );
}
