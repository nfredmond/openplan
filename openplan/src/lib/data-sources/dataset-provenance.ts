export type DatasetProvenanceInput = {
  connectorId?: string | null;
  citationText?: string | null;
  sourceUrl?: string | null;
  licenseLabel?: string | null;
  schemaVersion?: string | null;
  checksum?: string | null;
  vintageLabel?: string | null;
  lastRefreshedAt?: string | null;
};

export type DatasetTrustLevel = "verified" | "traceable" | "partial" | "unverified";

export type DatasetTrustLabel = {
  level: DatasetTrustLevel;
  label: string;
  detail: string;
  missing: string[];
};

function hasText(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

export function resolveDatasetTrustLabel(dataset: DatasetProvenanceInput): DatasetTrustLabel {
  const hasOrigin = hasText(dataset.connectorId) || hasText(dataset.sourceUrl);
  const hasCitation = hasText(dataset.citationText);
  const hasLicense = hasText(dataset.licenseLabel);
  const hasVersion = hasText(dataset.schemaVersion) || hasText(dataset.vintageLabel);
  const hasIntegrity = hasText(dataset.checksum);
  const hasRefresh = hasText(dataset.lastRefreshedAt);

  const missing = [
    !hasOrigin ? "source" : null,
    !hasCitation ? "citation" : null,
    !hasLicense ? "license" : null,
    !hasVersion ? "version or vintage" : null,
    !hasIntegrity ? "checksum" : null,
    !hasRefresh ? "refresh date" : null,
  ].filter((item): item is string => Boolean(item));

  if (hasOrigin && hasCitation && hasLicense && hasVersion && hasIntegrity && hasRefresh) {
    return {
      level: "verified",
      // Six fields a planner typed are filled in. OpenPlan has not opened the
      // address or compared the checksum, so the label claims only the record.
      label: "Source fully recorded",
      detail: "Source, citation, license, version, checksum and refresh date are recorded.",
      missing,
    };
  }

  if (hasOrigin && (hasCitation || hasLicense) && hasVersion && (hasIntegrity || hasRefresh)) {
    return {
      level: "traceable",
      label: "Source traceable",
      detail: `Add ${missing.slice(0, 2).join(" and ")} to complete the source record.`,
      missing,
    };
  }

  if (hasOrigin || hasCitation || hasLicense || hasVersion || hasIntegrity || hasRefresh) {
    return {
      level: "partial",
      label: "Source partly recorded",
      detail: `Missing ${missing.slice(0, 3).join(", ")}.`,
      missing,
    };
  }

  return {
    level: "unverified",
    label: "Source not recorded",
    detail: "No source, citation, license, version, checksum or refresh date is recorded.",
    missing,
  };
}

export function toneForDatasetTrustLevel(level: DatasetTrustLevel): "info" | "success" | "warning" | "danger" | "neutral" {
  if (level === "verified") return "success";
  if (level === "traceable") return "info";
  if (level === "partial") return "warning";
  return "neutral";
}
