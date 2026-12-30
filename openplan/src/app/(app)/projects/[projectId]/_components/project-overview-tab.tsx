export { ProjectContracts, readProjectContracts } from "@/components/invoicing/contracts/project-contracts";
import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProjectIdentityEditor } from "@/components/projects/project-identity-editor";
import { ProjectStageGateBoard } from "@/components/projects/project-stage-gate-board";
import { ProjectJurisdictionReadiness } from "./project-jurisdiction-readiness";
import { ProjectPlanLinks, ProjectPostureHeader, ProjectReportStatus } from "./project-posture-header";
import { ProjectPostureUnified } from "./project-posture-unified";
import { ProjectSpineBoard } from "./project-spine-board";

/**
 * The Overview tab of a project: where this project stands, what its linked
 * lanes look like, which gate it is at, and what to do next.
 *
 * Extracted from the page for the ordinary reason — `page.tsx` has a hard line
 * ceiling and panel markup is the wrong thing to compress. The panels run from
 * what is opened most to what is set once: decisions waiting, reports, linked
 * records and contracts, then plan links, saved figures and project details.
 *
 * THE TWO POSTURE PANELS ARE BOTH HERE ON PURPOSE. They look like a duplicate
 * pair and are not: `ProjectPostureHeader` is the project's identity, its
 * portfolio position and its reporting state, all computed on this request;
 * `ProjectPostureUnified` is the funding and aerial posture SAVED on the
 * project row by the last closeout or evidence package, which is a different
 * claim with a different age and says so. The two spine panels genuinely did
 * say the same thing twice, and are now one `ProjectSpineBoard`.
 */
export function ProjectOverviewTab({
  contractSection,
  currentFunding,
  postureHeader,
  aerialCachedPosture,
  aerialCachedPostureUpdatedAt,
  spineSummary,
  spineRollup,
  stageGateSummary,
  reviewUnavailableReason,
  stageGateRunOptions,
  citedRuns,
  canRecordDecision,
  identity,
  canWriteIdentity,
  workspaceHomeGeographyLabel,
  timeZone,
}: {
  contractSection: ReactNode;
  currentFunding?: ComponentProps<typeof ProjectPostureUnified>["currentFunding"];
  postureHeader: Omit<ComponentProps<typeof ProjectPostureHeader>, "timeZone">;
  aerialCachedPosture: ComponentProps<typeof ProjectPostureUnified>["aerialPosture"];
  aerialCachedPostureUpdatedAt: string | null;
  spineSummary: ComponentProps<typeof ProjectSpineBoard>["summary"];
  spineRollup: ComponentProps<typeof ProjectSpineBoard>["rollup"];
  stageGateSummary: ComponentProps<typeof ProjectStageGateBoard>["stageGateSummary"] | null;
  reviewUnavailableReason: string | null;
  stageGateRunOptions: ComponentProps<typeof ProjectStageGateBoard>["runOptions"];
  citedRuns: ComponentProps<typeof ProjectStageGateBoard>["citedRuns"];
  canRecordDecision: boolean;
  identity: ComponentProps<typeof ProjectIdentityEditor>["project"];
  canWriteIdentity: boolean;
  workspaceHomeGeographyLabel: string;
  /** The workspace's time zone. Every time here is printed on its clock. */
  timeZone: string;
}) {
  const project = postureHeader.project;
  const posture = { ...postureHeader, timeZone };

  return (
    <>
      <nav aria-label="On this overview" className="flex flex-wrap gap-x-5 gap-y-1 text-sm font-medium">
        {[
          ["project-governance", "Review decisions"],
          ["project-reporting", "Reports"],
          ["project-spine-crosslinks", "Linked work"],
          ["project-spine-readiness", "Changes since the last packet"],
          ["project-identity", "Project details"],
        ].map(([id, label]) => (
          <a key={id} href={`#${id}`} className="inline-flex min-h-10 items-center underline underline-offset-4">{label}</a>
        ))}
      </nav>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm">
          <a href={`/api/projects/${project.id}/fact-sheet`} download>
            <Download aria-hidden="true" />
            Fact sheet (PDF)
          </a>
        </Button>
        <Button asChild variant="outline" size="sm">
          <a href={`/api/projects/${project.id}/fact-sheet?format=html`} target="_blank" rel="noreferrer">
            Fact sheet (web page)
          </a>
        </Button>
      </div>
      <ProjectPostureHeader {...posture} />

      <nav aria-label="Related work" className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium underline underline-offset-4">
        <Link href={`/explore?projectId=${project.id}`}>Explore this project</Link>
        <Link href={`/engagement?projectId=${project.id}`}>Public engagement</Link>
        <Link href={`/reports?projectId=${project.id}`}>Reports for this project</Link>
      </nav>

      {stageGateSummary ? (
        <ProjectStageGateBoard
          stageGateSummary={stageGateSummary}
          workspaceId={project.workspace_id}
          projectId={project.id}
          canRecordDecision={canRecordDecision}
          runOptions={stageGateRunOptions}
          citedRuns={citedRuns}
          timeZone={timeZone}
        />
      ) : (
        <section id="project-governance" tabIndex={-1} aria-labelledby="project-review-heading" className="module-section-surface scroll-mt-24">
          <h2 id="project-review-heading" className="module-section-title">Project review unavailable</h2>
          <p className="mt-2 text-sm">
            OpenPlan cannot show or record decisions because {reviewUnavailableReason ?? "the review template is unavailable"}.
            {" "}Check the workspace settings or try again later.
          </p>
        </section>
      )}

      <ProjectReportStatus {...posture} />

      <ProjectSpineBoard summary={spineSummary} rollup={spineRollup} timeZone={timeZone} />

      {contractSection}

      <ProjectPlanLinks {...posture} />

      <ProjectPostureUnified
        rtpPosture={project.rtp_posture}
        currentFunding={currentFunding}
        rtpPostureUpdatedAt={project.rtp_posture_updated_at}
        aerialPosture={aerialCachedPosture}
        aerialPostureUpdatedAt={aerialCachedPostureUpdatedAt}
        timeZone={timeZone}
      />

      <ProjectJurisdictionReadiness project={project} />

      <ProjectIdentityEditor
        project={identity}
        canWrite={canWriteIdentity}
        workspaceHomeLabel={workspaceHomeGeographyLabel}
      />
    </>
  );
}
