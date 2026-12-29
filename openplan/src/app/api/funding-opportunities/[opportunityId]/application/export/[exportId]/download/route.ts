import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { signedStorageRedirect } from "@/lib/http/signed-redirect";
import { loadFundingOpportunityAccess } from "@/lib/programs/api";
import { resolveTenantScopedStorageTarget } from "@/lib/files/tenant-scoped-storage";
import { calendarDayOf, loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import {
  APPLICATION_EXPORT_CUSTODY_PENDING_SCHEMA_ERROR,
  APPLICATION_PENDING_SCHEMA_ERROR,
  looksLikePendingExportCustodySchema,
  looksLikePendingAssemblySchema,
} from "@/lib/grants/application";

/**
 * Authorize the parent and confine the path before using the service client.
 * Members can insert register rows. A matching hash checks file consistency,
 * not who created the record. Only legacy exports lack a recorded hash.
 */

const EXPORT_BUCKET = "grant-application-exports";
const SIGNED_URL_TTL_SECONDS = 15 * 60;

const paramsSchema = z.object({
  opportunityId: z.string().uuid(),
  exportId: z.string().uuid(),
});

type RouteContext = {
  params: Promise<{ opportunityId: string; exportId: string }>;
};

function downloadFilename(title: string, day: string | null): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return [slug || "application-packet", day].filter(Boolean).join("-") + ".pdf";
}

export async function GET(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const audit = createApiAuditLogger("funding-opportunities.application.export.download", request);
  const routeParams = await context.params;
  const parsedParams = paramsSchema.safeParse(routeParams);

  if (!parsedParams.success) {
    return NextResponse.json({ error: "Invalid export route params" }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const access = await loadFundingOpportunityAccess(
    supabase,
    parsedParams.data.opportunityId,
    user.id,
    "programs.read"
  );

  if (access.error) {
    audit.error("funding_opportunity_access_failed", {
      opportunityId: parsedParams.data.opportunityId,
      message: access.error.message,
    });
    return NextResponse.json({ error: "Failed to load funding opportunity" }, { status: 500 });
  }
  if (!access.opportunity) {
    return NextResponse.json({ error: "Funding opportunity not found" }, { status: 404 });
  }
  if (!access.membership || !access.allowed) {
    return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
  }

  const opportunity = access.opportunity;

  // Scoped to the parent opportunity, so an export id from another opportunity
  // cannot be dereferenced through one this caller can read.
  const { data: exportData, error: exportError } = await supabase
    .from("funding_opportunity_application_exports")
    .select("id, opportunity_id, storage_path, generated_at, sha256")
    .eq("id", parsedParams.data.exportId)
    .eq("opportunity_id", opportunity.id)
    .maybeSingle();

  if (exportError) {
    if (looksLikePendingExportCustodySchema(exportError.message)) {
      return NextResponse.json({ error: APPLICATION_EXPORT_CUSTODY_PENDING_SCHEMA_ERROR }, { status: 503 });
    }
    if (looksLikePendingAssemblySchema(exportError.message)) {
      return NextResponse.json({ error: APPLICATION_PENDING_SCHEMA_ERROR }, { status: 503 });
    }
    audit.error("application_export_lookup_failed", {
      exportId: parsedParams.data.exportId,
      message: exportError.message,
    });
    return NextResponse.json({ error: "Failed to load export" }, { status: 500 });
  }

  const exportRow = (exportData ?? null) as {
    id: string;
    storage_path: string | null;
    generated_at: string | null;
    sha256: string | null;
  } | null;
  if (!exportRow) {
    return NextResponse.json({ error: "Export not found" }, { status: 404 });
  }

  const storagePath = typeof exportRow.storage_path === "string" ? exportRow.storage_path.trim() : "";
  const ref = resolveTenantScopedStorageTarget(storagePath, {
    bucket: EXPORT_BUCKET,
    objectPathPrefix: `${opportunity.workspace_id}/${opportunity.id}/`,
    extension: ".pdf",
  });

  if (!ref) {
    audit.warn("application_export_ref_out_of_scope", {
      exportId: exportRow.id,
      opportunityId: opportunity.id,
    });
    return NextResponse.json({ error: "Export not found" }, { status: 404 });
  }

  // Named for the day it was generated on the workspace calendar; a failed read is UTC.
  const { timeZone } = await loadWorkspaceCalendar(supabase, opportunity.workspace_id);
  const filename = downloadFilename(
    typeof opportunity.title === "string" ? opportunity.title : "",
    calendarDayOf(exportRow.generated_at, timeZone)
  );
  const bucket = createServiceRoleClient().storage.from(ref.bucket);
  if (exportRow.sha256 !== null) {
    const ids = { exportId: exportRow.id, opportunityId: opportunity.id };
    let bytes: ArrayBuffer;
    try {
      const { data, error } = await bucket.download(ref.objectPath);
      if (error || !data) throw new Error("Export unavailable");
      bytes = await data.arrayBuffer();
    } catch {
      audit.error("application_export_read_failed", ids);
      return NextResponse.json({ error: "Could not read the saved export. Try again." }, { status: 502 });
    }
    if (createHash("sha256").update(new Uint8Array(bytes)).digest("hex") !== exportRow.sha256) {
      audit.warn("application_export_hash_mismatch", ids);
      return NextResponse.json({ error: "This file differs from the saved export. Create a new export." }, { status: 409 });
    }
    // Return this read. A signed URL would let a later replacement bypass the check.
    // Sent as a stream: some hosts cap the size of a buffered response.
    audit.info("application_export_hash_matched", ids);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(bytes));
        controller.close();
      },
    });
    return new NextResponse(body, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  }

  const { data, error } = await bucket.createSignedUrl(ref.objectPath, SIGNED_URL_TTL_SECONDS, { download: filename });

  if (error || !data?.signedUrl) {
    audit.error("application_export_sign_failed", {
      exportId: exportRow.id,
      message: error?.message ?? "no signed url",
    });
    return NextResponse.json({ error: "Failed to sign export URL" }, { status: 500 });
  }

  audit.info("application_export_download_signed", {
    opportunityId: opportunity.id,
    exportId: exportRow.id,
  });
  return signedStorageRedirect(data.signedUrl);
}
