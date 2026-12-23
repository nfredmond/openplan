import { NextRequest } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { timingSafeSecretEquals } from "@/lib/http/secret-compare";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { aerialIntakeResponse, sweepAerialPhotoIntakes } from "@/lib/aerial/imagery-intake";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Operator scheduler only. Retained exact-key custody survives parent deletion.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  const presented = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? null;
  if (!secret || !timingSafeSecretEquals(presented, secret)) return aerialIntakeResponse({ error: "Unauthorized" }, 401);
  const audit = createApiAuditLogger("cron.sweep_aerial_photo_intakes", request);
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(50_000)]);
    const service = createServiceRoleClient({ fetchImpl: (input, init) => fetch(input, { ...init,
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal }) });
    const result = await sweepAerialPhotoIntakes(service, signal);
    audit.info("aerial_intake_sweep_completed", result);
    return aerialIntakeResponse(result);
  } catch {
    audit.warn("aerial_intake_sweep_unconfirmed", {});
    return aerialIntakeResponse({ error: "Photo cleanup remains unconfirmed; retained keys and allowances will be retried." }, 503);
  }
}
