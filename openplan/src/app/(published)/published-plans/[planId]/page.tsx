import { formatRecordStamp, UTC_TIME_ZONE } from "@/lib/time/workspace-calendar";
import { notFound } from "next/navigation";
import { inWords } from "@/lib/text/words";

import { loadPublishedLandUsePlanPacket } from "@/lib/land-use-plans/public";
import { describeDescriptorCustody } from "@/lib/land-use-plans/descriptor-snapshot";
import { PublicDesignationMap } from "@/components/land-use-plans/public-designation-map";
import { describePlanSourceReview } from "@/lib/land-use-plans/source-review";
import { PlanContentBranches } from "@/components/land-use-plans/plan-content-branches";
import { LandUsePlanPublicContext } from "@/components/land-use-plans/land-use-plan-public-context";
import { isUuid } from "@/lib/uuid";

export const metadata = {
  title: "Published land use plan",
  description: "A frozen, adopted land use plan.",
};

type FrozenAction = { id?: string; title?: string; description?: string | null; responsible_party?: string | null; due_on?: string | null; status?: string };
type FrozenDesignation = { id?: string; designation_set_label?: string; map_note?: string; layer_version_id?: string; layer_version_evidence?: { bbox?: unknown; feature_hash?: string } | null };

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object") : [];
}

export default async function PublishedLandUsePlanPage({ params }: { params: Promise<{ planId: string }> }) {
  const { planId } = await params;
  if (!isUuid(planId)) notFound();
  const result = await loadPublishedLandUsePlanPacket(planId);
  if (!result.ok && result.reason === "not_found") notFound();
  if (!result.ok) {
    return <main className="mx-auto max-w-3xl px-5 py-12"><h1 className="min-w-0 break-words [overflow-wrap:anywhere] text-3xl font-semibold">Published plan unavailable</h1><p className="mt-4 text-lg leading-relaxed">The plan is not shown because its frozen version and adoption decision could not be verified. This does not mean the agency withdrew the plan.</p></main>;
  }

  const { packet } = result;
  const actions = records(packet.content.implementationActions) as FrozenAction[];
  const designations = records(packet.content.designations) as FrozenDesignation[];
  const version = packet.content.version && typeof packet.content.version === "object" ? packet.content.version as Record<string, unknown> : {};

  return (
    <main className="mx-auto max-w-3xl px-5 py-12 print:max-w-none">
      <header className="border-b pb-8">
        <p className="text-sm font-semibold text-muted-foreground">Published {packet.descriptor?.terminology.plan ?? "land use plan"} · frozen version {packet.version.versionNumber}</p>
        <h1 className="min-w-0 break-words [overflow-wrap:anywhere] mt-3 text-4xl font-semibold tracking-tight">{packet.plan.title}</h1>
        <p className="mt-3 text-lg text-muted-foreground">{packet.plan.authorityLabel} · {packet.plan.geographyLabel}</p>
        <p className="mt-4 break-all rounded-lg bg-secondary p-3 font-mono text-xs">Content hash: {packet.version.contentHash}</p>
        <a className="mt-4 inline-block text-sm font-medium underline" href={`/api/public/land-use-plans/${planId}`} download={`openplan-adopted-v${packet.version.versionNumber}.json`}>Download the frozen plan data</a>
      </header>

      <div className="mt-8"><LandUsePlanPublicContext snapshot={packet.content} /></div>

      <section className="mt-8 rounded-lg border p-5">
        <h2 className="min-w-0 break-words [overflow-wrap:anywhere] text-2xl font-semibold">Adoption decision</h2>
        <p className="mt-3 leading-relaxed">{packet.decision.decision_body} adopted this exact frozen version by {packet.decision.instrument_type} {packet.decision.instrument_identifier} on {formatRecordStamp(packet.decision.decided_on, UTC_TIME_ZONE)}{packet.decision.effective_on ? `, effective ${formatRecordStamp(packet.decision.effective_on, UTC_TIME_ZONE)}` : ""}.</p>
        {packet.decision.vote ? <p className="mt-2">Vote: {packet.decision.vote}</p> : null}
      </section>

      <section className="mt-8 space-y-8">
        <h2 className="min-w-0 break-words [overflow-wrap:anywhere] text-3xl font-semibold">Plan content</h2>
        <PlanContentBranches nodes={records(packet.content.nodes)} applicableRequirementKeys={version.applicableRequirementKeys} />
      </section>

      <section className="mt-10 border-t pt-8"><h2 className="min-w-0 break-words [overflow-wrap:anywhere] text-3xl font-semibold">Mapped designations</h2>{designations.map((designation, index) => <div key={designation.id ?? index} className="mt-4 rounded-lg border p-4"><h3 className="min-w-0 break-words [overflow-wrap:anywhere] font-semibold">{designation.designation_set_label ?? "Designation layer"}</h3><p className="mt-1 break-all text-sm text-muted-foreground">Frozen GIS feature hash {designation.layer_version_evidence?.feature_hash ?? "unavailable"}</p>{designation.id ? <PublicDesignationMap endpoint={`/api/public/land-use-plans/${planId}/map/${designation.id}`} bbox={designation.layer_version_evidence?.bbox} label={designation.designation_set_label ?? "Mapped designations"}/> : null}{designation.map_note ? <p className="mt-2">{designation.map_note}</p> : null}</div>)}</section>

      <section className="mt-10 border-t pt-8"><h2 className="min-w-0 break-words [overflow-wrap:anywhere] text-3xl font-semibold">Implementation program</h2>{actions.map((action, index) => <article key={action.id ?? index} className="mt-5"><h3 className="min-w-0 break-words [overflow-wrap:anywhere] text-xl font-semibold">{action.title ?? "Implementation action"}</h3><p className="mt-2 leading-relaxed">{action.description || "No description provided."}</p><p className="mt-2 text-sm text-muted-foreground">{action.responsible_party || "No responsible party"} · {action.due_on ? formatRecordStamp(action.due_on, UTC_TIME_ZONE) : "No due date"} · {inWords(action.status ?? "not_started")}</p></article>)}</section>

      <aside className="mt-10 rounded-lg border border-amber-300 bg-amber-50 p-5 text-amber-950 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-100"><p className="mb-3 text-sm">{describeDescriptorCustody(packet.descriptorCustody)}</p><p>{packet.descriptor?.disclosure ?? "Local legal requirements were not configured for this plan."}</p><p className="mt-3 text-sm">{packet.privacy}</p>{packet.descriptor ? <p className="mt-3 text-sm">{describePlanSourceReview(packet.descriptor)}</p> : null}</aside>
    </main>
  );
}
