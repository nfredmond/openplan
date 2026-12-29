/**
 * Only signed-in reads of the two protected fields use these RLS views.
 * Leave filters, paging, cancellation and the caller's credentials intact.
 * A self-host without the views still has the old table grants. Never retry
 * a write or a refusal, or redirect the service's repeat-submission checks.
 * Temporary: once every supported database has 20261229000800, name the views
 * at the read sites and delete this.
 */
export const fetchCommentReads: typeof fetch = async (input, init) => {
  const request = input instanceof Request ? input : null;
  if ((init?.method ?? request?.method ?? "GET") !== "GET") return fetch(input, init);
  const url = new URL(request?.url ?? String(input));
  const fields = url.searchParams.get("select")?.split(",").map((field) => field.trim());
  if (url.pathname.endsWith("/rest/v1/engagement_items") && fields?.includes("metadata_json")) {
    url.pathname += "_for_review";
  } else if (url.pathname.endsWith("/rest/v1/engagement_item_history") && fields?.includes("record_json")) {
    url.pathname += "_for_review";
  } else {
    return fetch(input, init);
  }
  const response = await fetch(request ? new Request(url, request) : url, init);
  if (response.status !== 404) return response;
  const error = await response.clone().json().catch(() => null);
  return error?.code === "PGRST205" || error?.code === "42P01" ? fetch(input, init) : response;
};
