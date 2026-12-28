import { JurisdictionReadinessPanel } from "@/components/jurisdiction-readiness/jurisdiction-readiness-panel";
import { jurisdictionReadinessRegistrySha256 } from "@/lib/jurisdiction-readiness/custody";
import { buildProjectJurisdictionReadinessPayload } from "@/lib/jurisdiction-readiness/payload";
import type { ProjectJurisdictionRow } from "@/lib/projects/project-jurisdiction";

/** The page, download and new artifacts use the same project-context reader. */
export function ProjectJurisdictionReadiness({ project }: { project: ProjectJurisdictionRow & { id: string } }) {
  let payload;
  try { payload = buildProjectJurisdictionReadinessPayload(project, jurisdictionReadinessRegistrySha256()); }
  catch { return <p role="alert">Saved jurisdiction is invalid or could not be read. Jurisdiction assessment is unavailable.</p>; }
  // Planner wording for a project with no declaration. The payload's own
  // disclosure stays as is: it is part of the hashed export that reports keep.
  const undeclared = payload.contextSource === "legacy_study_place";
  return <section aria-labelledby="project-support-title" className="module-section-surface space-y-2 text-sm">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 className="module-section-title" id="project-support-title">Jurisdiction support</h2>
      <a className="block w-fit max-w-full underline underline-offset-2" href={`/api/projects/${project.id}/jurisdiction-readiness?download=1`}>Download assessment (JSON)</a>
    </div>
    <p className="text-muted-foreground">{undeclared ? "Jurisdiction not declared. This check uses the study place. It does not establish adopting authority or legal applicability." : payload.disclosure}</p>
    {payload.entries.length === 0 && <p>Jurisdiction explicitly unresolved. No study-place fallback applies.</p>}
    {payload.entries.map((entry, index) => <section key={index}>
      <h3 className="mb-1 font-medium">{entry.declaration?.label ?? (project.place_label?.trim() || "Study place not set")}</h3>
      {undeclared ? null : <p>{entry.assessmentScope}</p>}
      <JurisdictionReadinessPanel reports={entry.assessment.reports} compact />
      {entry.administrativeGuidance && (
        <details>
          <summary>State guidance for an unverified jurisdiction</summary>
          <p>This guidance covers state administration only. The jurisdiction’s identity remains unverified.</p>
          <JurisdictionReadinessPanel reports={entry.administrativeGuidance.reports} compact />
        </details>
      )}
    </section>)}
  </section>;
}
