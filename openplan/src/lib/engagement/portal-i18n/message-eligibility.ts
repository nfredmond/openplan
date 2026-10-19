import legacy from "./legacy-source-association.json";
import { catalogFingerprint } from "./catalog-fingerprint";

export type PortalMessageEligibility = "eligible" | "stale" | "unbound" | "missing" | "script_incompatible" | "placeholder_invalid";
export type PortalCatalogAssociation = {
  outputSha256: string;
  english: Readonly<Record<string, string>>;
};

/** This association proves freshness only. The immutable commit co-locates
 * these source/output bytes; it is not a captured generation request or review.
 * A catalog edit invalidates its entire legacy output binding. A replacement
 * association requires separate source/output custody, never a dynamic rebind.
 */
export function legacyPortalCatalogAssociation(locale: string): PortalCatalogAssociation | null {
  const entry = (legacy.catalogs as Record<string, { outputSha256: string }>)[locale];
  return entry ? { outputSha256: entry.outputSha256, english: legacy.english } : null;
}

function placeholders(text: string): string | null {
  // Sorting retains repeated names. A Set would silently lose multiplicity.
  if (/[{}]/.test(text.replace(/\{[a-zA-Z0-9_]+\}/g, ""))) return null;
  return (text.match(/\{[a-zA-Z0-9_]+\}/g) ?? []).sort().join("\n");
}

/** One reader supplies both coverage and the rendered bundle. */
export function portalCatalogEligibility(input: {
  english: Readonly<Record<string, string>>;
  catalog: Readonly<Record<string, string | undefined>>;
  association: PortalCatalogAssociation | null;
  scriptCompatible?: boolean;
}): Record<string, PortalMessageEligibility> {
  const { english, catalog, association } = input;
  const outputBound = association !== null && catalogFingerprint(catalog) === association.outputSha256;
  return Object.fromEntries(Object.entries(english).map(([key, source]) => {
    const value = catalog[key];
    const status: PortalMessageEligibility = input.scriptCompatible === false ? "script_incompatible"
      : typeof value !== "string" || !value.trim() ? "missing"
      : placeholders(value) === null || placeholders(source) === null || placeholders(value) !== placeholders(source) ? "placeholder_invalid"
      : !association || !Object.hasOwn(association.english, key) ? "unbound"
      : association.english[key] !== source ? "stale"
      : !outputBound ? "unbound" : "eligible";
    return [key, status];
  }));
}
