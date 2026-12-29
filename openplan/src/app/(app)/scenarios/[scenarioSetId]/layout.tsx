import type { ReactNode } from "react";
import { RecordWorkspaceGate } from "@/components/workspaces/record-workspace-gate";
import { recordMetadata } from "@/lib/ui/page-title";
import { requireRecordRow } from "@/lib/routing/record-not-found";
import { loadScenarioSetRowForRequest } from "./_components/scenario-set-row-for-request";

/**
 * The browser-tab title for this record.
 *
 * It lives in the layout rather than in `page.tsx` because the title belongs to
 * the route segment that owns the record id — every page beneath this one is
 * about the same record, and each may add its own section to the name. It also
 * keeps a tab title from being the change that pushes an already-large page file
 * past the line cap the lint config enforces.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ scenarioSetId: string }>;
}) {
  const { scenarioSetId } = await params;
  return recordMetadata({
    table: "scenario_sets",
    nameColumn: "title",
    id: scenarioSetId,
    moduleName: "Scenarios",
  });
}

/** Answers a real HTTP 404 for a scenario set the reader cannot see (see `requireRecordRow`). */
export default async function ScenarioSetRecordLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ scenarioSetId: string }>;
}) {
  const { scenarioSetId } = await params;
  const read = await requireRecordRow(scenarioSetId, loadScenarioSetRowForRequest);
  return <RecordWorkspaceGate workspaceId={read?.data?.workspace_id}>{children}</RecordWorkspaceGate>;
}
