import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { requireNetworkPackageWriteAccess } from "@/lib/network-packages/access";
import { isUuid } from "@/lib/uuid";
import { saveFailedResponse } from "@/lib/http/write-outcome";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ packageId: string }> }
) {
  const audit = createApiAuditLogger("network_package_versions.list", request);
  const { packageId } = await params;
  if (!isUuid(packageId)) return NextResponse.json({ error: "Network package not found" }, { status: 404 });
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data, error } = await supabase
    .from("network_package_versions")
    .select("*")
    .eq("package_id", packageId)
    .order("created_at", { ascending: false });

  if (error) {
    audit.error("network_package_versions_list_failed", {
      packageId,
      message: error.message,
      code: error.code ?? null,
    });
    return NextResponse.json({ error: "Failed to load network package versions" }, { status: 500 });
  }

  return NextResponse.json({ data });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ packageId: string }> }
) {
  const audit = createApiAuditLogger("network_package_versions.create", request);
  const { packageId } = await params;
  if (!isUuid(packageId)) return NextResponse.json({ error: "Network package not found" }, { status: 404 });
  const supabase = await createClient();
  let body;
  try {
    const bodyBody = await readJsonOrNullWithLimit<Record<string, unknown>>(request, BODY_LIMITS.networkGeoJson);
    if (!bodyBody.ok) return bodyBody.response;
    body = bodyBody.data ?? {};
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { version_name, status, s3_prefix, manifest_json } = body;

  if (!version_name) {
    return NextResponse.json({ error: "Missing required field: version_name" }, { status: 400 });
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const writeAccess = await requireNetworkPackageWriteAccess(supabase, packageId, user.id);
  if (!writeAccess.ok) return writeAccess.response;

  const { data, error } = await supabase
    .from("network_package_versions")
    .insert({
      package_id: packageId,
      version_name,
      status: status || "draft",
      s3_prefix,
      manifest_json: manifest_json || {}
    })
    .select()
    .single();

  if (error) {
    audit.error("network_package_version_insert_failed", {
      packageId,
      versionName: version_name,
      message: error.message,
      code: error.code ?? null,
    });
    return saveFailedResponse(error, "Failed to create the network package version");
  }

  audit.info("network_package_version_created", {
    packageId,
    versionId: (data as { id?: string } | null)?.id ?? null,
    versionName: version_name,
  });

  return NextResponse.json({ data });
}
