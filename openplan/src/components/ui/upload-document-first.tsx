/** Stands in for an empty list of documents to choose from. */
export function UploadDocumentFirst({ workspaceId }: { workspaceId: string }) {
  return <p className="text-sm">No document here has its original file. <a className="underline" href={`/knowledge-base?workspaceId=${encodeURIComponent(workspaceId)}`}>Upload it in Documents</a>, then reload this page.</p>;
}
