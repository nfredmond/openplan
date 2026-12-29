import { isUuid } from "@/lib/uuid";
import { ImplementationComparison, ComparisonUnavailable } from "./implementation-comparison";
import { LandUsePlanReportDetail } from "@/components/reports/land-use-plan-report-detail";
import { LandUsePlanReportAdoption } from "@/components/reports/land-use-plan-report-adoption";
import { LandUsePlanPublicContext } from "@/components/land-use-plans/land-use-plan-public-context";
import { loadAdoptedReportSnapshot } from "@/lib/land-use-plans/report-snapshot";
import { loadImplementationReportSnapshot } from "@/lib/land-use-plans/implementation-report-snapshot";
import { createClient } from "@/lib/supabase/server";

type Report = {
  id: string;
  workspace_id: string;
  land_use_plan_id?: string | null;
  title: string;
  report_type: string;
  summary: string | null;
  generated_at: string | null;
};

function latestArtifact(supabase: Awaited<ReturnType<typeof createClient>>, reportId: string) {
  return supabase.from("report_artifacts").select("id, generated_at, metadata_json").eq("report_id", reportId)
    .order("generated_at", { ascending: false }).order("id").limit(1).maybeSingle();
}

export async function LandUsePlanReportPage({ report, compareActions }: { report: Report; compareActions?: string | string[] }) {
  if (!report.land_use_plan_id) return null;
  const supabase = await createClient();
  const [planResult, artifactsResult] = await Promise.all([
    supabase.from("land_use_plans").select("id, title, authority_label, geography_label").eq("id", report.land_use_plan_id).maybeSingle(),
    latestArtifact(supabase, report.id),
  ]);
  if (planResult.error || artifactsResult.error || !planResult.data || !artifactsResult.data) {
    if (compareActions !== undefined) return <ComparisonUnavailable planId={report.land_use_plan_id} />;
    return <div className="mx-auto max-w-3xl p-8"><h1 className="text-3xl font-semibold">Plan report unavailable</h1><p className="mt-4">The linked plan or frozen report file is missing or unreadable. OpenPlan did not substitute an empty report.</p></div>;
  }
  const artifact = artifactsResult.data;
  const metadata = artifact.metadata_json && typeof artifact.metadata_json === "object" && !Array.isArray(artifact.metadata_json)
    ? artifact.metadata_json as Record<string, unknown> : {};
  if (report.report_type === "land_use_plan_implementation_report") {
    const retained = await loadImplementationReportSnapshot(supabase, report, metadata);
    if (!retained && compareActions !== undefined) return <ComparisonUnavailable planId={report.land_use_plan_id} />;
    if (!retained) return <div className="mx-auto max-w-3xl p-8"><h1 className="text-3xl font-semibold">Implementation report unverified</h1><p role="alert" className="mt-4">The saved report does not match its implementation history and adopted plan version. OpenPlan withheld the report content. This does not establish whether the agency completed any action.</p></div>;
    if (compareActions !== undefined) {
      const unavailable = <ComparisonUnavailable planId={report.land_use_plan_id} />;
      if (!isUuid(compareActions) || compareActions.toLowerCase() === report.id) return unavailable;
      const earlier = await supabase.from("reports").select("id, workspace_id, land_use_plan_id, report_type")
        .eq("id", compareActions).eq("workspace_id", report.workspace_id)
        .eq("land_use_plan_id", report.land_use_plan_id).eq("report_type", report.report_type).maybeSingle();
      const row = earlier.data;
      if (earlier.error || !row || row.id !== compareActions.toLowerCase() || row.workspace_id !== report.workspace_id
        || row.land_use_plan_id !== report.land_use_plan_id || row.report_type !== report.report_type) return unavailable;
      const previous = await latestArtifact(supabase, row.id);
      if (previous.error || !previous.data?.metadata_json) return unavailable;
      const first = await loadImplementationReportSnapshot(supabase, row, previous.data.metadata_json);
      if (!first) return unavailable;
      return <ImplementationComparison first={first.snapshot} second={retained.snapshot} plan={retained.identity}
        firstId={row.id} secondId={report.id} />;
    }
    return <LandUsePlanReportDetail report={{ ...report, summary: retained.summary }}
      plan={{ id: retained.identity.id, title: retained.identity.title, authority_label: retained.identity.authorityLabel, geography_label: retained.identity.geographyLabel }}
      artifact={artifact} retainedContext={<LandUsePlanPublicContext snapshot={retained.frozen} />} />;
  }
  const snapshot = await loadAdoptedReportSnapshot(supabase, report, metadata);
  if (!snapshot) {
    return <div className="mx-auto max-w-3xl p-8"><h1 className="text-3xl font-semibold">Plan report unverified</h1><p role="alert" className="mt-4">The saved report does not match its frozen plan version. OpenPlan withheld the report content. This does not mean the agency withdrew the plan.</p></div>;
  }
  const { identity, frozen } = snapshot;
  return <LandUsePlanReportDetail report={report}
    plan={{ id: identity.id, title: identity.title, authority_label: identity.authorityLabel, geography_label: identity.geographyLabel }}
    artifact={artifact} retainedContext={<LandUsePlanPublicContext snapshot={frozen} />}
    retainedAdoption={await LandUsePlanReportAdoption({ supabase, metadata, planId: identity.id, versionId: snapshot.versionId, contentHash: snapshot.contentHash })} />;
}
