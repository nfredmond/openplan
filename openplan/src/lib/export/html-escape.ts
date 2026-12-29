/**
 * The one HTML escaper for every document, email page and chart OpenPlan writes.
 *
 * Every string that came from a person (an award title, a vendor label, a
 * resident's comment) is text, not markup, and must arrive as visible
 * characters. Copies of this function drift, and the copy that drifts is the
 * one that stops escaping something, so
 * `src/test/one-html-escaper-for-every-document.test.ts` refuses a new one.
 *
 * It covers text content and quoted attributes. It does not cover URLs, inline
 * script or inline style; those need their own encoder.
 */
export function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Escape any value, printing `missing` where there is none. */
export function escOr(value: unknown, missing: string): string {
  return esc(String(value ?? missing));
}

/** The same five characters for XML and SVG, which name the apostrophe. */
export function escapeXml(value: string): string {
  return esc(value).replaceAll("&#39;", "&apos;");
}
