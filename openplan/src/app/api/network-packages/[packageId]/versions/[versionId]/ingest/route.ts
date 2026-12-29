import { createHash } from "node:crypto";
import { counted } from "@/lib/text/words";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { BODY_LIMITS, readJsonWithLimit } from "@/lib/http/body-limit";
import { isReadOnlyWorkspaceRole } from "@/lib/auth/role-matrix";
import { isUuid } from "@/lib/uuid";
import {
  checkMonthlyRunCap,
  isRunCapExceeded,
  isRunCapLookupError,
  RUN_WEIGHTS,
} from "@/lib/config/run-cap";
import { saveFailedResponse } from "@/lib/http/write-outcome";

type QaCheck = {
  name: string;
  status: "pass" | "warn" | "fail";
  message: string;
  count?: number;
};

const NETWORK_PACKAGE_INGEST_MAX_BODY_BYTES = BODY_LIMITS.networkGeoJson;

function validateGeoJsonFeatures(geojson: unknown, label: string): QaCheck[] {
  const checks: QaCheck[] = [];

  if (!geojson || typeof geojson !== "object") {
    checks.push({ name: `${label}_present`, status: "fail", message: `${label} is missing or not valid JSON.` });
    return checks;
  }

  const fc = geojson as Record<string, unknown>;
  const features = Array.isArray(fc.features) ? fc.features : [];

  if (features.length === 0) {
    checks.push({ name: `${label}_present`, status: "fail", message: `${label} has zero features.` });
  } else {
    checks.push({ name: `${label}_present`, status: "pass", message: `Found ${features.length} features in ${label}.` });
  }

  // Check geometry validity (basic: all features have geometry with coordinates)
  let missingGeom = 0;
  for (const f of features) {
    const feat = f as Record<string, unknown>;
    const geom = feat.geometry as Record<string, unknown> | null | undefined;
    if (!geom || !geom.coordinates) {
      missingGeom++;
    }
  }

  if (missingGeom > 0) {
    checks.push({
      name: `${label}_geometry_valid`,
      status: missingGeom === features.length ? "fail" : "warn",
      message: `${counted(missingGeom, "feature")} in ${label} missing geometry/coordinates.`,
      count: missingGeom,
    });
  } else {
    checks.push({ name: `${label}_geometry_valid`, status: "pass", message: `All ${label} features have valid geometry.` });
  }

  return checks;
}

// POST /api/network-packages/[packageId]/versions/[versionId]/ingest
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ packageId: string; versionId: string }> }
) {
  const audit = createApiAuditLogger("network_package_versions.ingest", req);
  const { packageId, versionId } = await params;
  if (!isUuid(packageId)) return NextResponse.json({ error: "Network package not found" }, { status: 404 });
  if (!isUuid(versionId)) return NextResponse.json({ error: "Network package version not found" }, { status: 404 });

  const bodyRead = await readJsonWithLimit<Record<string, unknown>>(req, NETWORK_PACKAGE_INGEST_MAX_BODY_BYTES);
  if (!bodyRead.ok) {
    audit.warn("request_body_too_large", {
      packageId,
      versionId,
      byteLength: bodyRead.byteLength,
      maxBytes: NETWORK_PACKAGE_INGEST_MAX_BODY_BYTES,
    });
    return bodyRead.response;
  }

  if (bodyRead.parseError) {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  const body = bodyRead.data;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: pkg, error: pkgError } = await supabase
    .from("network_packages")
    .select("id, workspace_id")
    .eq("id", packageId)
    .maybeSingle();

  if (pkgError) {
    audit.error("network_package_lookup_failed", {
      packageId,
      userId: user.id,
      message: pkgError.message,
      code: pkgError.code ?? null,
    });
    return NextResponse.json({ error: "Failed to verify network package" }, { status: 500 });
  }

  if (!pkg) {
    return NextResponse.json({ error: "Network package not found" }, { status: 404 });
  }

  const { data: membership, error: membershipError } = await supabase
    .from("workspace_members")
    .select("role")
    .eq("workspace_id", pkg.workspace_id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (membershipError) {
    audit.error("workspace_membership_lookup_failed", {
      packageId,
      workspaceId: pkg.workspace_id,
      userId: user.id,
      message: membershipError.message,
      code: membershipError.code ?? null,
    });
    return NextResponse.json({ error: "Failed to verify workspace membership" }, { status: 500 });
  }

  if (!membership) {
    audit.warn("workspace_access_denied", {
      packageId,
      workspaceId: pkg.workspace_id,
      userId: user.id,
    });
    return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
  }

  if (isReadOnlyWorkspaceRole((membership as { role?: string }).role)) {
    return NextResponse.json(
      { error: "Viewers have read-only access to this workspace" },
      { status: 403 }
    );
  }

  // The workspace billing lookup and subscription gate that stood here are
  // gone with the plan concept: OpenPlan is free, so there is no state in
  // which a member may not do this. Only an operator-set cap can refuse.
  const runCap = await checkMonthlyRunCap(supabase, {
    workspaceId: pkg.workspace_id,
    tableName: "runs",
    weight: RUN_WEIGHTS.DEFAULT,
  });

  if (isRunCapLookupError(runCap)) {
    audit.error("run_cap_count_failed", {
      workspaceId: pkg.workspace_id,
      userId: user.id,
      message: runCap.message,
      code: runCap.code,
    });
    return NextResponse.json({ error: "Failed to validate the run limit" }, { status: 500 });
  }

  if (isRunCapExceeded(runCap)) {
    audit.warn("run_cap_reached", {
      workspaceId: pkg.workspace_id,
      userId: user.id,
      usedRuns: runCap.usedRuns,
      cap: runCap.cap,
    });
    return NextResponse.json({ error: runCap.message }, { status: 429 });
  }

  const nodesGeojson = body.nodes ?? null;
  const linksGeojson = body.links ?? null;

  // Run QA checks
  const checks: QaCheck[] = [];
  checks.push(...validateGeoJsonFeatures(nodesGeojson, "nodes"));
  checks.push(...validateGeoJsonFeatures(linksGeojson, "links"));

  // Check for duplicate node IDs
  if (nodesGeojson && typeof nodesGeojson === "object") {
    const fc = nodesGeojson as Record<string, unknown>;
    const features = Array.isArray(fc.features) ? fc.features : [];
    const ids = features
      .map((f) => ((f as Record<string, unknown>).properties as Record<string, unknown> | undefined)?.id)
      .filter(Boolean);
    const uniqueIds = new Set(ids);
    if (uniqueIds.size < ids.length) {
      checks.push({
        name: "duplicate_node_ids",
        status: "warn",
        message: `${counted(ids.length - uniqueIds.size, "duplicate node ID")} detected.`,
        count: ids.length - uniqueIds.size,
      });
    } else {
      checks.push({ name: "duplicate_node_ids", status: "pass", message: "No duplicate node IDs." });
    }
  }

  // Missing link attributes check
  if (linksGeojson && typeof linksGeojson === "object") {
    const fc = linksGeojson as Record<string, unknown>;
    const features = Array.isArray(fc.features) ? fc.features : [];
    let missingAttrs = 0;
    for (const f of features) {
      const props = (f as Record<string, unknown>).properties as Record<string, unknown> | undefined;
      if (!props?.speed && !props?.capacity) {
        missingAttrs++;
      }
    }
    if (missingAttrs > 0) {
      checks.push({
        name: "link_attributes",
        status: "warn",
        message: `${counted(missingAttrs, "link")} missing speed or capacity attributes.`,
        count: missingAttrs,
      });
    } else {
      checks.push({ name: "link_attributes", status: "pass", message: "All links have speed/capacity attributes." });
    }
  }

  const totalChecks = checks.length;
  const passed = checks.filter((c) => c.status === "pass").length;
  const warnings = checks.filter((c) => c.status === "warn").length;
  const failures = checks.filter((c) => c.status === "fail").length;

  const overallStatus = failures > 0 ? "fail" : warnings > 0 ? "warn" : "pass";

  const qaReport = {
    run_at: new Date().toISOString(),
    status: overallStatus,
    checks,
    summary: { total_checks: totalChecks, passed, warnings, failures },
  };

  /**
   * A DIGEST OF THE NETWORK THIS VERSION WAS BUILT FROM.
   *
   * `network_package_versions.file_hash` has carried the comment "SHA-256 hash
   * of the primary network bundle for integrity verification" since
   * 20260318000029 and nothing has ever written it. The unread-column sweep of
   * 2026-08-07 found it, and looking at how ingest actually works sharpened the
   * finding: THERE IS NO PRIMARY BUNDLE. Network content arrives here as parsed
   * GeoJSON in the request body, not as an uploaded file, so the column's
   * premise never matched the design and a file checksum was never available to
   * compute.
   *
   * What IS available, and is what the column was reaching for, is provenance:
   * which network did this run model? Two versions with the same digest carry
   * the same nodes and links; a re-ingest that changes one link changes it.
   * That is the question a planner defending a model gets asked.
   *
   * WHAT IT IS NOT, stated because the column's old comment promised more: it
   * is a digest of the PARSED payload, not a checksum of a file anybody holds.
   * Two semantically identical GeoJSON files whose keys are ordered differently
   * produce different digests, and nothing here can detect that they are the
   * same network. It answers "is this the same ingest?", not "is this file
   * uncorrupted?".
   */
  const fileHash = createHash("sha256")
    .update(JSON.stringify({ nodes: nodesGeojson ?? null, links: linksGeojson ?? null }))
    .digest("hex");

  // Build manifest
  const manifest: Record<string, unknown> = {};
  if (nodesGeojson) manifest.nodes_file = "nodes.geojson";
  if (linksGeojson) manifest.links_file = "links.geojson";
  if (body.crs) manifest.crs = body.crs;

  // Update the version record with QA report and manifest. Scoped by both
  // version id and package id so a versionId that doesn't belong to this
  // package can't be silently ingested. .select("id") + length check turns
  // the zero-rows case into an explicit 404.
  const { data: updated, error: updateError } = await supabase
    .from("network_package_versions")
    .update({
      qa_report_json: qaReport,
      manifest_json: manifest,
      file_hash: fileHash,
      status: overallStatus === "fail" ? "draft" : "active",
    })
    .eq("id", versionId)
    .eq("package_id", packageId)
    .select("id");

  if (updateError) {
    audit.error("network_package_version_ingest_update_failed", {
      packageId,
      versionId,
      userId: user.id,
      message: updateError.message,
      code: updateError.code ?? null,
    });
    return saveFailedResponse(updateError, "Failed to update the network package version");
  }

  if (!updated || updated.length === 0) {
    audit.warn("network_package_version_not_found", {
      packageId,
      versionId,
      userId: user.id,
    });
    return NextResponse.json(
      { error: "Network package version not found" },
      { status: 404 }
    );
  }

  audit.info("network_package_version_ingested", {
    packageId,
    versionId,
    userId: user.id,
    workspaceId: pkg.workspace_id,
    overallStatus,
    totalChecks,
    warnings,
    failures,
  });

  if (overallStatus !== "fail") {
  }

  return NextResponse.json({
    status: overallStatus,
    qa_report: qaReport,
    message:
      overallStatus === "fail"
        ? "Ingestion failed QA checks. Fix the issues and re-upload."
        : overallStatus === "warn"
        ? "Ingestion completed with warnings. Review the QA report."
        : "Ingestion passed all QA checks.",
  });
}
