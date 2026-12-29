import { redirect } from "next/navigation";

import { BuildIdentityLine } from "@/components/dashboard/build-identity-line";
import { DeploymentHealthPanel } from "@/components/dashboard/deployment-health-panel";
import { WorkspaceGeographyPanel } from "@/components/workspaces/workspace-geography-panel";
import { WorkspaceApiConnectionsPanel } from "@/components/workspaces/workspace-api-connections-panel";
import { WorkspaceIntegrationKeysPanel } from "@/components/workspaces/workspace-integration-keys-panel";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { WorkspaceNameField } from "@/components/workspaces/workspace-name-field";
import { WorkspaceStageGatePanel } from "@/components/workspaces/workspace-stage-gate-panel";
import { WorkspaceTeamPanel } from "@/components/workspaces/workspace-team-panel";
import { WorkspaceTimeZonePanel } from "@/components/workspaces/workspace-time-zone-panel";
import { navLabel } from "@/components/nav/nav-registry";
import { PageHeader } from "@/components/ui/page-header";
import { JurisdictionReadinessPanel } from "@/components/jurisdiction-readiness/jurisdiction-readiness-panel";
import { workspaceRoleLabel } from "@/lib/auth/role-matrix";
import { evaluateDeploymentHealth } from "@/lib/config/deployment-health";
import {
  loadModelingWorkerFacts,
  readDeploymentEnvFacts,
  resolveModelingWorkerDeclaration,
} from "@/lib/config/deployment-health-facts";
import { loadModelingWorkerHealth } from "@/lib/models/worker-health-server";
import {
  buildStageGateRebindChoices,
  STAGE_GATE_BINDING_WORKSPACE_COLUMNS,
} from "@/lib/stage-gates/rebind";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { moduleMetadata } from "@/lib/ui/page-title";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import { censusApiKey } from "@/lib/data-sources/census-api-key";
import { hasAnthropicAccess } from "@/lib/integrations/anthropic-access";
import { integrationKeyEncryptionAvailable } from "@/lib/integrations/key-crypto";
import { withWorkspaceIntegrationContext } from "@/lib/integrations/workspace-keys";
import { buildJurisdictionReadinessPayload } from "@/lib/jurisdiction-readiness/payload";
import { jurisdictionReadinessRegistrySha256 } from "@/lib/jurisdiction-readiness/custody";
import { parseWorkspaceHomeGeography } from "@/lib/workspaces/home-geography";
import { formatStorageBytes, readWorkspaceStorageUsage } from "@/lib/workspaces/storage-quota";
import { loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";

export const metadata = moduleMetadata("Workspace setup & health");

/**
 * One plain line: this workspace's stored bytes and its limit. The service role
 * reads Storage's own sizes, and only for a workspace the caller has already
 * been confirmed to belong to. Anything that stops the read, including a
 * missing service-role key, says so instead of showing zero.
 */
async function readStorageLine(workspaceId: string): Promise<string> {
  try {
    const usage = await readWorkspaceStorageUsage(createServiceRoleClient(), workspaceId);
    if (usage.status === "read") {
      return `Storage: ${formatStorageBytes(usage.usedBytes)} of ${formatStorageBytes(usage.quotaBytes)} used.`;
    }
  } catch {
    // Falls through to the plain refusal below.
  }
  return "Storage use could not be read.";
}

export default async function WorkspacePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/sign-in?next=/workspace");

  const { membership, workspace } = await loadCurrentWorkspaceMembership(supabase, user.id);
  if (!membership || !workspace) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="Workspace setup & health"
        title="Workspace access required"
        description="Create or join a workspace before configuring its geography, team, integrations, delivery gates, or deployment health."
        primaryHref="/projects"
        primaryLabel="Create or open a project workspace"
      />
    );
  }

  const workspaceId = membership.workspace_id;
  const canManage = membership.role === "owner" || membership.role === "admin";
  const workspaceRead = await supabase
    .from("workspaces")
    .select(STAGE_GATE_BINDING_WORKSPACE_COLUMNS)
    .eq("id", workspaceId)
    .maybeSingle();
  const stageGateChoices = buildStageGateRebindChoices(workspaceRead.data, {
    readError: workspaceRead.error,
  });
  const workspaceReadUnreadable = workspaceRead.error || !workspaceRead.data;
  // A separate read: it tolerates a database that does not have the column yet.
  const calendar = await loadWorkspaceCalendar(supabase, workspaceId);
  const workspaceGeography = workspaceReadUnreadable
    ? null
    : parseWorkspaceHomeGeography(workspaceRead.data);
  const jurisdictionReadiness = workspaceReadUnreadable
    ? null
    : buildJurisdictionReadinessPayload(
        {
          countryCode: workspaceGeography?.home_country_code ?? null,
          subdivisionCode: workspaceGeography?.home_subdivision_code ?? null,
          label: workspaceGeography?.home_geography_label ?? null,
        },
        jurisdictionReadinessRegistrySha256(),
      );
  const deploymentHealth = canManage
    ? await withWorkspaceIntegrationContext(workspaceId, async () => evaluateDeploymentHealth({
        ...readDeploymentEnvFacts(),
        // A key this workspace saved for itself counts, as it does when used.
        censusApiKeyPresent: censusApiKey() !== null,
        anthropicApiKeyPresent: hasAnthropicAccess(),
        modelingWorker: await loadModelingWorkerFacts(
          supabase as unknown as Parameters<typeof loadModelingWorkerFacts>[0],
          workspaceId,
        ),
      }))
    : null;
  const storageLine = await readStorageLine(workspaceId);
  const modelingWorkerHealth = canManage
    ? await loadModelingWorkerHealth(resolveModelingWorkerDeclaration())
    : null;

  return (
    <section className="module-page">
      <PageHeader
        title={navLabel("/workspace")}
        description="Manage geography, team access and integrations for all projects. Workspace owners and administrators can also check server and modeling services."
      >
        <div className="flex flex-wrap items-center gap-2">
          <WorkspaceNameField workspaceId={workspaceId} name={workspace.name ?? null} canManage={canManage} />
          <div className="module-record-chip">
            <span>Role</span>
            <strong>{workspaceRoleLabel(membership.role)}</strong>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">{storageLine}</p>
      </PageHeader>

      {deploymentHealth && modelingWorkerHealth ? (
        <DeploymentHealthPanel
          health={deploymentHealth}
          workerHealth={modelingWorkerHealth}
          canSaveWorkspaceKeys={integrationKeyEncryptionAvailable()}
        />
      ) : null}

      <WorkspaceGeographyPanel workspaceId={workspaceId} canManage={canManage} />

      <WorkspaceTimeZonePanel
        workspaceId={workspaceId}
        canManage={canManage}
        savedTimeZone={calendar.setting}
        effective={{ timeZone: calendar.timeZone, source: calendar.source }}
        fallback={calendar.fallback}
        unreadable={calendar.readError !== null && !looksLikePendingSchema(calendar.readError)}
        unavailable={calendar.readError !== null && looksLikePendingSchema(calendar.readError)}
      />

      <JurisdictionReadinessPanel
        reports={jurisdictionReadiness?.reports ?? []}
        downloadHref={jurisdictionReadiness
          ? `/api/workspaces/jurisdiction-readiness?workspaceId=${encodeURIComponent(workspaceId)}&download=1`
          : undefined}
        unreadableReason={workspaceReadUnreadable
          ? "The home geography could not be read, so local support is not shown."
          : undefined}
        noPlaceMessage={canManage
          ? "Set your home geography to see which local rules OpenPlan covers."
          : "No home geography is set, so OpenPlan cannot show which local rules it covers."}
      />

      <WorkspaceStageGatePanel
        workspaceId={workspaceId}
        canManage={canManage}
        choices={stageGateChoices}
      />

      <WorkspaceTeamPanel key={workspaceId} timeZone={calendar.timeZone} workspaceId={workspaceId} workspaceName={workspace.name ?? null} canManage={canManage} />

      <div id="workspace-integrations">
        <WorkspaceIntegrationKeysPanel workspaceId={workspaceId} canManage={canManage} />
        <WorkspaceApiConnectionsPanel workspaceId={workspaceId} canManage={canManage} />
      </div>

      <BuildIdentityLine />
    </section>
  );
}
