import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { requireNetworkPackageWriteAccess } from "@/lib/network-packages/access";
import { isUuid } from "@/lib/uuid";
import { saveFailedResponse } from "@/lib/http/write-outcome";

// GET /api/network-packages/[packageId]/versions/[versionId]/connectors
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ packageId: string; versionId: string }> }
) {
  const audit = createApiAuditLogger("network_connectors.list", req);
  const { packageId, versionId } = await params;
  if (!isUuid(packageId)) return NextResponse.json({ error: "Network package not found" }, { status: 404 });
  if (!isUuid(versionId)) return NextResponse.json({ error: "Network package version not found" }, { status: 404 });
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data, error } = await supabase
    .from("network_connectors")
    .select("*, network_zones(zone_id_external, name)")
    .eq("package_version_id", versionId)
    .order("created_at", { ascending: true });

  if (error) {
    audit.error("network_connectors_list_failed", {
      versionId,
      message: error.message,
      code: error.code ?? null,
    });
    return NextResponse.json({ error: "Failed to load connectors" }, { status: 500 });
  }
  return NextResponse.json(data ?? []);
}

// POST /api/network-packages/[packageId]/versions/[versionId]/connectors
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ packageId: string; versionId: string }> }
) {
  const audit = createApiAuditLogger("network_connectors.create", req);
  const { packageId, versionId } = await params;
  if (!isUuid(packageId)) return NextResponse.json({ error: "Network package not found" }, { status: 404 });
  if (!isUuid(versionId)) return NextResponse.json({ error: "Network package version not found" }, { status: 404 });
  const supabase = await createClient();
  const bodyBody = await readJsonOrNullWithLimit<Record<string, unknown>>(req, BODY_LIMITS.networkGeoJson);
  if (!bodyBody.ok) return bodyBody.response;
  const body = bodyBody.data ?? {};

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const writeAccess = await requireNetworkPackageWriteAccess(supabase, packageId, user.id);
  if (!writeAccess.ok) return writeAccess.response;

  const { data, error } = await supabase
    .from("network_connectors")
    .insert({
      zone_id: body.zone_id,
      package_version_id: versionId,
      target_node_id: body.target_node_id ?? null,
      connector_type: body.connector_type ?? "auto",
      impedance_minutes: body.impedance_minutes ?? 0,
      geometry_geojson: body.geometry_geojson ?? null,
    })
    .select()
    .single();

  if (error) {
    audit.error("network_connector_insert_failed", {
      versionId,
      message: error.message,
      code: error.code ?? null,
    });
    return saveFailedResponse(error, "Failed to create the connector");
  }
  return NextResponse.json(data, { status: 201 });
}
