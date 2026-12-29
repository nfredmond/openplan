/** The one field of each table that signed-in readers may see only through its view. */
const PROTECTED_FIELDS = { engagement_items: "metadata_json", engagement_item_history: "record_json" };

/**
 * Signed-in reads that name a protected field anywhere in the request, whole,
 * as `field->>key`, or in a filter or sort, use these RLS views.
 * Leave filters, paging, cancellation and the caller's credentials intact.
 * A self-host without the views still has the old table grants. Never retry
 * a write or a refusal, or redirect the service's repeat-submission checks.
 * Temporary: once every supported database has 20261229000800, name the views
 * at the read sites and delete this.
 */
export const fetchCommentReads: typeof fetch = async (input, init) => {
  const request = input instanceof Request ? input : null;
  const method = init?.method ?? request?.method ?? "GET";
  const url = new URL(request?.url ?? String(input));
  const table = Object.entries(PROTECTED_FIELDS).find(([name, field]) =>
    url.pathname.endsWith(`/rest/v1/${name}`) && url.search.includes(field));
  if (!table || (method !== "GET" && method !== "HEAD")) return fetch(input, init);
  url.pathname += "_for_review";
  const response = await fetch(request ? new Request(url, request) : url, init);
  if (response.status !== 404) return response;
  // A count (HEAD) has no body to name the reason. Only a missing view answers it 404.
  if (method === "HEAD") return fetch(input, init);
  const error = await response.clone().json().catch(() => null);
  return error?.code === "PGRST205" || error?.code === "42P01" ? fetch(input, init) : response;
};
