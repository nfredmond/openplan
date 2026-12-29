import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { requireNetworkPackageWriteAccess } from "@/lib/network-packages/access";
import { isUuid } from "@/lib/uuid";
import { saveFailedResponse } from "@/lib/http/write-outcome";

// GET /api/network-packages/[packageId]/versions/[versionId]/zones
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ packageId: string; versionId: string }> }
) {
  const audit = createApiAuditLogger("network_zones.list", req);
  const { packageId, versionId } = await params;
  if (!isUuid(packageId)) return NextResponse.json({ error: "Network package not found" }, { status: 404 });
  if (!isUuid(versionId)) return NextResponse.json({ error: "Network package version not found" }, { status: 404 });
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data, error } = await supabase
    .from("network_zones")
    .select("*")
    .eq("package_version_id", versionId)
    .order("zone_id_external", { ascending: true });

  if (error) {
    audit.error("network_zones_list_failed", {
      versionId,
      message: error.message,
      code: error.code ?? null,
    });
    return NextResponse.json({ error: "Failed to load zones" }, { status: 500 });
  }
  return NextResponse.json(data ?? []);
}

// POST /api/network-packages/[packageId]/versions/[versionId]/zones
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ packageId: string; versionId: string }> }
) {
  const audit = createApiAuditLogger("network_zones.create", req);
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

  const writeAccess = await requireNetworkPackageWriteAccess(supabase, packageId, user.id, versionId);
  if (!writeAccess.ok) return writeAccess.response;

  const { data, error } = await supabase
    .from("network_zones")
    .insert({
      package_version_id: versionId,
      zone_id_external: body.zone_id_external ?? null,
      zone_type: body.zone_type ?? "taz",
      name: body.name ?? null,
      centroid_lat: body.centroid_lat ?? null,
      centroid_lng: body.centroid_lng ?? null,
      geometry_geojson: body.geometry_geojson ?? null,
      properties: body.properties ?? {},
    })
    .select()
    .single();

  if (error) {
    audit.error("network_zone_insert_failed", {
      versionId,
      message: error.message,
      code: error.code ?? null,
    });
    return saveFailedResponse(error, "Failed to create the zone");
  }
  return NextResponse.json(data, { status: 201 });
}
