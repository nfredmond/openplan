import { Network } from "lucide-react";
import { inWords } from "@/lib/text/words";
import { SetupPendingNotice } from "@/components/ui/setup-pending-notice";
import { MetaItem, MetaList } from "@/components/ui/meta-item";
import { StatusBadge } from "@/components/ui/status-badge";
import { StateBlock } from "@/components/ui/state-block";
import { NetworkPackageUploadForm } from "@/app/(app)/models/_components/network-package-upload-form";
import { BODY_LIMITS } from "@/lib/http/body-limit";
import { createClient } from "@/lib/supabase/server";
import { formatModelDateTime } from "@/lib/models/catalog";
import { looksLikePendingSchema } from "@/lib/models/run-launch";
import type { StatusTone } from "@/lib/ui/status";

type NetworkPackageRow = {
  id: string;
  name: string;
  description: string | null;
  region_code: string | null;
  bbox: unknown;
  updated_at: string | null;
};

type NetworkPackageVersionRow = {
  id: string;
  package_id: string;
  version_name: string;
  status: string;
  created_at: string | null;
};

function versionStatusTone(status: string): StatusTone {
  if (status === "active") return "success";
  if (status === "archived") return "neutral";
  return "info";
}

/** A count is a number, or null when the count query failed — rendered as
 * "not counted", never as a fake zero. */
function formatComponentCount(count: number | null): string {
  return count === null ? "?" : String(count);
}

/**
 * What the ingest endpoint actually does, stated so a planner can predict the
 * result before spending an upload on it.
 *
 * This sentence used to end "…to run QA checks and store the bundle". It does
 * not store the bundle. The route validates the posted nodes/links GeoJSON,
 * writes `qa_report_json` and `manifest_json` onto the version row — and the
 * manifest holds fixed `nodes.geojson` / `links.geojson` filename strings plus
 * whatever `crs` the caller declared, not bytes, not a storage key, not a
 * feature count — and then the features go out of scope. The zones, corridors,
 * and connectors this panel counts are inserted one at a time by the separate
 * `.../zones`, `.../corridors`, and `.../connectors` POST routes, so a
 * successful ingest legitimately leaves those counts at zero. Promising storage
 * made that look like a bug and made the real next step invisible.
 *
 * UPDATED when the upload form was built. The sentence used to open "Ingest is
 * API-only for now — there is no in-app upload form yet", which was true and
 * was the defect: six complete, authorized, audited routes that only a person
 * writing curl could reach. `NetworkPackageUploadForm` below now drives all six
 * in order. Everything the paragraph says about what ingest does NOT keep is
 * unchanged, because none of that changed.
 */
const INGEST_HOW_TO =
  "Upload a network package below. It creates the package, adds a version, and sends the nodes/links GeoJSON for QA, which records a QA report and manifest on that version. Ingest does not retain the geometry (the posted features are checked and discarded), so the zone, corridor, and connector records counted here are the ones created from the optional zones, corridors, and connectors files, one record per feature, through the .../zones, .../corridors, and .../connectors endpoints.";

export async function NetworkPackagesPanel({ workspaceId }: { workspaceId: string }) {
  const supabase = await createClient();

  const packagesResult = await supabase
    .from("network_packages")
    .select("id, name, description, region_code, bbox, updated_at")
    .eq("workspace_id", workspaceId)
    .order("updated_at", { ascending: false });

  const schemaPending = Boolean(packagesResult.error && looksLikePendingSchema(packagesResult.error.message));

  if (packagesResult.error && !schemaPending) {
    return (
      <article id="network-packages" className="module-section-surface">
        <StateBlock
          tone="warning"
          title="Network packages unavailable"
          description="The workspace's network package records did not load. Retry, and if this persists check the deployment's database logs. This panel refuses to present a load failure as an empty catalog."
        />
      </article>
    );
  }

  const packages = (packagesResult.data ?? []) as NetworkPackageRow[];
  const packageIds = packages.map((pkg) => pkg.id);

  const versionsResult = packageIds.length
    ? await supabase
        .from("network_package_versions")
        .select("id, package_id, version_name, status, created_at")
        .in("package_id", packageIds)
        .order("created_at", { ascending: false })
    : { data: [], error: null };

  const versions = (versionsResult.data ?? []) as NetworkPackageVersionRow[];
  const versionCountByPackage = new Map<string, number>();
  const latestVersionByPackage = new Map<string, NetworkPackageVersionRow>();
  for (const version of versions) {
    versionCountByPackage.set(version.package_id, (versionCountByPackage.get(version.package_id) ?? 0) + 1);
    // versions are ordered newest-first, so the first row per package is the latest.
    if (!latestVersionByPackage.has(version.package_id)) {
      latestVersionByPackage.set(version.package_id, version);
    }
  }

  const latestVersionIds = Array.from(latestVersionByPackage.values()).map((version) => version.id);

  // Exact HEAD counts per latest version. Row-fetch tallies were rejected:
  // PostgREST caps responses at max_rows (1000 locally), which would present
  // a truncated tally as a real count for any real-sized network.
  const countByVersion = async (table: string): Promise<Map<string, number | null>> => {
    const entries = await Promise.all(
      latestVersionIds.map(async (versionId) => {
        const { count, error } = await supabase
          .from(table)
          .select("id", { count: "exact", head: true })
          .eq("package_version_id", versionId);
        return [versionId, error ? null : (count ?? 0)] as const;
      })
    );
    return new Map(entries);
  };

  const [zoneCounts, corridorCounts, connectorCounts] = latestVersionIds.length
    ? await Promise.all([
        countByVersion("network_zones"),
        countByVersion("network_corridors"),
        countByVersion("network_connectors"),
      ])
    : [new Map<string, number | null>(), new Map<string, number | null>(), new Map<string, number | null>()];

  return (
    <article id="network-packages" className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <h2 className="module-section-title">Network packages</h2>
          <p className="module-section-description">
            Versioned network bundles ingested for this workspace: the zones, corridors, and connectors a model run can be
            read against. A model records its network basis via the model update API; each model&apos;s detail page shows
            the version it is bound to.
          </p>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full border border-border/70 bg-background/80 px-3 py-1 text-xs font-semibold text-muted-foreground">
          <Network className="h-3.5 w-3.5" />
          {schemaPending ? "schema pending" : `${packages.length} total`}
        </span>
      </div>

      {schemaPending ? (
        <div className="mt-5">
          <SetupPendingNotice consequence="Network packages cannot be listed or added.">
            The network package tables are not present in this deployment&apos;s database yet. Apply the
            latest migrations to enable this panel.
          </SetupPendingNotice>
        </div>
      ) : packages.length === 0 ? (
        <div className="mt-5">
          <StateBlock
            tone="neutral"
            title="No ingested network packages"
            description={INGEST_HOW_TO}
          />
        </div>
      ) : (
        <div className="mt-5 module-record-list">
          {packages.map((pkg) => {
            const latestVersion = latestVersionByPackage.get(pkg.id) ?? null;
            const versionCount = versionCountByPackage.get(pkg.id) ?? 0;

            return (
              <div key={pkg.id} className="module-record-row">
                <div className="module-record-head">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      {latestVersion ? (
                        <StatusBadge tone={versionStatusTone(latestVersion.status)}>
                          {latestVersion.version_name} · {inWords(latestVersion.status)}
                        </StatusBadge>
                      ) : (
                        <StatusBadge tone="warning">No versions yet</StatusBadge>
                      )}
                      {pkg.region_code ? <StatusBadge tone="info">{pkg.region_code}</StatusBadge> : null}
                    </div>
                    <h3 className="module-record-title">{pkg.name}</h3>
                    <p className="module-record-summary">
                      {pkg.description ||
                        "No description recorded. The ingest QA report and manifest live on each version."}
                    </p>
                  </div>
                </div>
                <MetaList>
                  <MetaItem>
                    {versionCount} version{versionCount === 1 ? "" : "s"}
                  </MetaItem>
                  <MetaItem>{pkg.bbox ? "Bounding box on file" : "No bounding box"}</MetaItem>
                  {latestVersion ? (
                    <MetaItem>
                      Latest: {formatComponentCount(zoneCounts.get(latestVersion.id) ?? null)} zones ·{" "}
                      {formatComponentCount(corridorCounts.get(latestVersion.id) ?? null)} corridors ·{" "}
                      {formatComponentCount(connectorCounts.get(latestVersion.id) ?? null)} connectors
                    </MetaItem>
                  ) : null}
                  <MetaItem>Updated {formatModelDateTime(pkg.updated_at)}</MetaItem>
                </MetaList>
              </div>
            );
          })}
        </div>
      )}

      {/* The path to the six network-package routes. Withheld only when the
          tables are absent, because a form whose every request would 404 on a
          missing table is an offer the deployment cannot keep. The viewer floor
          is enforced by the routes themselves (`requireNetworkPackageWriteAccess`)
          and surfaced verbatim by the form; this panel deliberately runs no
          second role query of its own. */}
      {schemaPending ? null : (
        <NetworkPackageUploadForm
          workspaceId={workspaceId}
          packages={packages.map((pkg) => ({ id: pkg.id, name: pkg.name }))}
          maxRequestBytes={BODY_LIMITS.networkGeoJson}
        />
      )}
    </article>
  );
}
