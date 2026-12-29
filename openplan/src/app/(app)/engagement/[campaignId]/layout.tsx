import type { ReactNode } from "react";
import { RecordWorkspaceGate } from "@/components/workspaces/record-workspace-gate";
import { recordMetadata } from "@/lib/ui/page-title";
import { requireRecordRow } from "@/lib/routing/record-not-found";
import { loadCampaignRowForRequest } from "./_components/campaign-row-for-request";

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
  params: Promise<{ campaignId: string }>;
}) {
  const { campaignId } = await params;
  return recordMetadata({
    table: "engagement_campaigns",
    nameColumn: "title",
    id: campaignId,
    moduleName: "Engagement",
  });
}

/**
 * Answers a real HTTP 404 for a campaign the reader cannot see, before
 * `loading.tsx` starts the stream (see `requireRecordRow`). The two `preview`
 * pages sit under this layout and inherit the answer.
 */
export default async function EngagementCampaignRecordLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ campaignId: string }>;
}) {
  const { campaignId } = await params;
  const read = await requireRecordRow(campaignId, loadCampaignRowForRequest);
  return <RecordWorkspaceGate workspaceId={read?.data?.workspace_id}>{children}</RecordWorkspaceGate>;
}
