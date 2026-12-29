import { countyOnrampManifestSchema, type CountyOnrampManifest } from "@/lib/models/county-onramp";

export function getCountyInlineScaffoldCsvContent(manifest: CountyOnrampManifest | null | undefined): string | null {
  const scaffold = manifest?.summary?.scaffold;
  if (!scaffold) {
    return null;
  }

  const candidate = (scaffold as Record<string, unknown>).inline_csv_content;
  return typeof candidate === "string" && candidate.length > 0 ? candidate : null;
}

export function withCountyInlineScaffoldCsvContent(
  manifest: CountyOnrampManifest,
  csvContent: string | null | undefined
): CountyOnrampManifest {
  const scaffold = manifest.summary.scaffold;
  if (!scaffold) {
    return manifest;
  }

  const nextScaffold = { ...(scaffold as Record<string, unknown>) };
  if (typeof csvContent === "string" && csvContent.length > 0) {
    nextScaffold.inline_csv_content = csvContent;
  } else {
    delete nextScaffold.inline_csv_content;
  }

  return countyOnrampManifestSchema.parse({
    ...manifest,
    summary: {
      ...manifest.summary,
      scaffold: nextScaffold,
    },
  });
}
