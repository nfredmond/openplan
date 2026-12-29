import type { ReactNode } from "react";
import { RecordWorkspaceGate } from "@/components/workspaces/record-workspace-gate";
import { recordMetadata } from "@/lib/ui/page-title";
import { requireRecordRow } from "@/lib/routing/record-not-found";
import { loadModelRowForRequest } from "./_components/model-row-for-request";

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
  params: Promise<{ modelId: string }>;
}) {
  const { modelId } = await params;
  return recordMetadata({
    table: "models",
    nameColumn: "title",
    id: modelId,
    moduleName: "Models",
  });
}

/** Answers a real HTTP 404 for a model the reader cannot see (see `requireRecordRow`). */
export default async function ModelRecordLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ modelId: string }>;
}) {
  const { modelId } = await params;
  const read = await requireRecordRow(modelId, loadModelRowForRequest);
  return <RecordWorkspaceGate workspaceId={read?.data?.workspace_id}>{children}</RecordWorkspaceGate>;
}
