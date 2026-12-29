import { createHash, createHmac } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  buildPublicSubmissionBodyFingerprint,
  buildPublicParticipantDeviceFingerprint,
  buildPublicSubmissionClientFingerprint,
  buildPublicSubmissionSupportMetadata,
  evaluatePublicSubmissionSafety,
  PUBLIC_SUBMISSION_DUPLICATE_WINDOW_MINUTES,
  PUBLIC_SUBMISSION_MAX_PER_WINDOW,
  PUBLIC_SUBMISSION_RATE_WINDOW_MINUTES,
  type RecentPublicSubmissionRecord,
} from "@/lib/engagement/public-submit";
import { BODY_LIMITS, readJsonWithLimit } from "@/lib/http/body-limit";
import { classifyRouteReadFailure } from "@/lib/http/read-outcome";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { recordOperatorNotification } from "@/lib/notifications/engagement";
import {
  computeEngagementGeometryRepresentativePoint,
  parseEngagementGeometry,
  type EngagementGeometry,
} from "@/lib/engagement/geometry";
import {
  ENGAGEMENT_PHOTO_BUCKET,
  ENGAGEMENT_PHOTO_UPLOAD_LOOKBACK_MINUTES,
  isEngagementPhotoPathForCampaign,
  splitEngagementPhotoPath,
} from "@/lib/engagement/photo";
import {
  AGE_BANDS,
  HOUSEHOLD_TENURE,
  LANGUAGES,
  RACE_ETHNICITY,
  demographicsRowFromInput,
  type DemographicsInput,
} from "@/lib/engagement/demographics";
import type { GeofenceCoordinate } from "@/lib/engagement/geofence";
import { refuseSubmissionOutsideCampaignArea } from "@/lib/engagement/geofence-enforcement";

const PUBLIC_SUBMISSION_MAX_BODY_BYTES = BODY_LIMITS.smallJson;

const paramsSchema = z.object({
  shareToken: z.string().min(8).max(64),
});

const submitSchema = z.object({
  configurationVersionId: z.string().uuid().optional(),
  requestId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  // E6 — when present, this submission is a reply to an approved top-level
  // comment. Validated (approved, same campaign, itself top-level) below.
  parentItemId: z.string().uuid().optional(),
  title: z.string().trim().max(160).optional(),
  body: z.string().trim().min(1).max(4000),
  submittedBy: z.string().trim().max(200).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  // GeoJSON Point | LineString | Polygon; fully validated by
  // parseEngagementGeometry after the base parse.
  geometry: z.unknown().optional(),
  // Storage path returned by /api/engage/[shareToken]/photo-upload.
  photoPath: z.string().trim().max(200).optional(),
  // Honeypot field: should be empty. Bots fill this in.
  website: z.string().max(500).optional(),
  // E5a — optional demographics, parsed separately + non-fatally below so a
  // malformed optional field can never block a valid comment.
  demographics: z.unknown().optional(),
});

// Parsed on its own after the comment is saved; failure just skips storage.
const demographicsSchema = z.object({
  ageBand: z.enum(AGE_BANDS).optional(),
  zip5: z.string().trim().regex(/^\d{5}$/).optional(),
  primaryLanguage: z.enum(LANGUAGES).optional(),
  raceEthnicity: z.array(z.enum(RACE_ETHNICITY)).max(8).optional(),
  householdTenure: z.enum(HOUSEHOLD_TENURE).optional(),
  consented: z.boolean().optional(),
});

type RouteContext = {
  params: Promise<{ shareToken: string }>;
};

/**
 * The campaign's opt-in flag and its area, WITHOUT the boundary polygon.
 *
 * Read as its own query rather than folded into the campaign lookup above, and
 * that is a deliberate reversal of what `public-portal-data.ts` does with the
 * same columns. The portal's select can afford the ship-order note: between a
 * deploy and its migration the portal shows a disclosure. THIS route's select
 * cannot — a column that does not exist yet would error the campaign lookup and
 * every resident, on every campaign in the deployment, would be told the
 * campaign could not be verified. A consultation that stops accepting comments
 * is a worse failure than one that accepts a pin it would rather not have.
 */


/**
 * Every point the geofence has to answer for, for THIS submission.
 *
 * The whole shape, not the representative point. `latitude`/`longitude` on the
 * row are the vertex centroid of a drawn line or area, and a square drawn around
 * the study area has its centroid squarely inside it — so a centroid-only check
 * is one an adversary walks straight through while the stored geometry, which is
 * what the operator's map and the hotspot screen actually draw, was never
 * tested. A Point submission is unchanged: it is its own single vertex.
 */
function geofenceCoordinatesOfSubmission(
  geometry: EngagementGeometry | null,
  latitude: number,
  longitude: number
): GeofenceCoordinate[] {
  if (!geometry) return [{ latitude, longitude }];

  const positions =
    geometry.type === "Point"
      ? [geometry.coordinates]
      : geometry.type === "LineString"
        ? geometry.coordinates
        : geometry.coordinates[0];

  return positions.map(([lon, lat]) => ({ latitude: lat, longitude: lon }));
}


export async function POST(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("engage.public_submit", request);
  try {
    const routeParams = await context.params;
    const parsedParams = paramsSchema.safeParse(routeParams);

    if (!parsedParams.success) {
      return NextResponse.json({ error: "Invalid share token" }, { status: 400 });
    }

    const bodyRead = await readJsonWithLimit(request, PUBLIC_SUBMISSION_MAX_BODY_BYTES);
    if (!bodyRead.ok) {
      audit.warn("engagement_public_submission_body_too_large", {
        byteLength: bodyRead.byteLength,
        maxBytes: PUBLIC_SUBMISSION_MAX_BODY_BYTES,
      });
      return bodyRead.response;
    }

    const payload = bodyRead.data;
    const parsed = submitSchema.safeParse(payload);

    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid submission", details: parsed.error.issues }, { status: 400 });
    }

    // A filled honeypot is evidence for moderation, not permission to discard
    // a submission while telling the participant it was saved. Keep the value
    // itself out of storage, but retain the comment as a flagged record so the
    // response, moderation queue, exports, and evidence all describe the same
    // event.
    const honeypotTriggered = Boolean(parsed.data.website?.length);

    const supabase = createServiceRoleClient();

    const { data: campaign, error: campaignError } = await supabase
      .from("engagement_campaigns")
      .select("id, workspace_id, title, status, allow_public_submissions, submissions_closed_at, demographics_enabled, configuration_version_id, participation_starts_at, participation_ends_at")
      .eq("share_token", parsedParams.data.shareToken)
      .maybeSingle();

    if (campaignError) {
      audit.error("engagement_campaign_submit_lookup_failed", {
        message: campaignError.message,
        code: campaignError.code ?? null,
      });
      return NextResponse.json({ error: "Failed to verify campaign" }, { status: 500 });
    }

    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found or not publicly available" }, { status: 404 });
    }

    const requestHash = createHash("sha256").update(JSON.stringify(parsed.data)).digest("hex");
    const receiptRequestId = parsed.data.requestId;
    const receiptCampaignId = campaign.id;
    async function retainedReceipt() {
      if (!receiptRequestId) return null;
      const saved = await supabase.from("engagement_items").select("id, request_sha256, created_at")
        .eq("campaign_id", receiptCampaignId).eq("request_id", receiptRequestId).maybeSingle();
      if (saved.error) return NextResponse.json({ error: "Could not verify your previous submission. Keep your draft and retry." }, { status: 503 });
      if (!saved.data) return null;
      if (saved.data.request_sha256 !== requestHash) return NextResponse.json({ error: "This request identifier already belongs to different feedback. Keep that receipt and start a new contribution.", previousReceipt: { submissionId: saved.data.id, receivedAt: saved.data.created_at } }, { status: 409 });
      return NextResponse.json({ success: true, submissionId: saved.data.id, receivedAt: saved.data.created_at, reviewStatus: "received", replayed: true }, { status: 200 });
    }
    const previousReceipt = await retainedReceipt();
    if (previousReceipt) return previousReceipt;
    if(campaign.status!=="active")return NextResponse.json({error:"Campaign not found or not publicly available"},{status:404});


    if (!campaign.allow_public_submissions || campaign.submissions_closed_at) {
      return NextResponse.json({ error: "This campaign is not currently accepting public submissions" }, { status: 403 });
    }

    if ((campaign.participation_starts_at && Date.parse(campaign.participation_starts_at) > Date.now()) || (campaign.participation_ends_at && Date.parse(campaign.participation_ends_at) <= Date.now())) {
      return NextResponse.json({ error: "This campaign is outside its participation dates." }, { status: 403 });
    }
    if ((parsed.data.configurationVersionId ?? null) !== (campaign.configuration_version_id ?? null)) {
      return NextResponse.json({ error: "The campaign questions or instructions changed. Your draft is retained. Reload and review them before sending.", code: "CAMPAIGN_CHANGED" }, { status: 409 });
    }

    // Geometry: validate structure, vertex cap, ring closure, and WGS84
    // bounds; then derive the representative lat/lng that keeps every legacy
    // point surface working. A geometry, when present, wins over any
    // separately supplied latitude/longitude.
    let geometry: EngagementGeometry | null = null;
    let latitude = parsed.data.latitude ?? null;
    let longitude = parsed.data.longitude ?? null;

    if (parsed.data.geometry !== undefined && parsed.data.geometry !== null) {
      const geometryResult = parseEngagementGeometry(parsed.data.geometry);
      if (!geometryResult.ok) {
        return NextResponse.json({ error: geometryResult.error }, { status: 400 });
      }
      geometry = geometryResult.geometry;
      const representative = computeEngagementGeometryRepresentativePoint(geometry);
      latitude = representative.latitude;
      longitude = representative.longitude;
    } else if (latitude !== null && longitude !== null) {
      // Legacy lat/lng-only payload: synthesize a Point geometry so newer
      // geometry-aware surfaces see a consistent record.
      geometry = { type: "Point", coordinates: [longitude, latitude] };
    }

    // What a participant marked has to be somewhere this consultation is about
    // (20260730000002). Checked only when they marked something, and only for a
    // campaign that asked for the rule — a comment with no location is not
    // outside anything, and a campaign that never opted in behaves exactly as it
    // did before this existed, down to the number of queries it runs. The WHOLE
    // shape is checked, not its centroid; see `geofenceCoordinatesOfSubmission`.
    if (latitude !== null && longitude !== null) {
      const outsideArea = await refuseSubmissionOutsideCampaignArea(
        supabase,
        audit,
        campaign.id,
        geofenceCoordinatesOfSubmission(geometry, latitude, longitude)
      );
      if (outsideArea) return outsideArea;
    }

    // Validate category belongs to this campaign if provided. "Invalid category"
    // is a claim about what the resident sent, so only a successful read that
    // found no row may make it — a read this deployment could not perform says
    // nothing about their submission, and answering 400 would blame them for it.
    if (parsed.data.categoryId) {
      const categoryResult = await supabase
        .from("engagement_categories")
        .select("id")
        .eq("id", parsed.data.categoryId)
        .eq("campaign_id", campaign.id)
        .maybeSingle();

      const categoryFailure = classifyRouteReadFailure("the selected category", categoryResult);
      if (categoryFailure) {
        audit.error("engagement_category_lookup_failed", {
          campaignId: campaign.id,
          message: categoryFailure.message,
          pendingSchema: categoryFailure.pending,
        });
        // The classifier decides the status; the wording stays this route's,
        // because every sentence here is read by a member of the public rather
        // than by whoever operates the deployment.
        return NextResponse.json(
          { error: "Failed to verify the selected category" },
          { status: categoryFailure.status }
        );
      }

      if (!categoryResult.data) {
        return NextResponse.json({ error: "Invalid category for this campaign" }, { status: 400 });
      }
    }

    // E6 — reply target: must be an APPROVED, top-level (parent_item_id IS NULL)
    // item in THIS campaign. One level of nesting only, so a reply can't be
    // replied to. An unknown/non-approved/nested parent returns 400 rather than
    // silently dropping the link, and never lets a reply attach to a
    // pending/rejected item (which would leak its existence).
    let parentItemId: string | null = null;
    if (parsed.data.parentItemId) {
      const { data: parent, error: parentError } = await supabase
        .from("engagement_public_items")
        .select("id, parent_item_id")
        .eq("id", parsed.data.parentItemId)
        .eq("campaign_id", campaign.id)
        .eq("status", "approved")
        .maybeSingle();

      if (parentError) {
        audit.error("engagement_reply_parent_lookup_failed", {
          campaignId: campaign.id,
          message: parentError.message,
          code: parentError.code ?? null,
        });
        return NextResponse.json({ error: "Failed to verify the comment being replied to" }, { status: 500 });
      }

      if (!parent || (parent as { parent_item_id: string | null }).parent_item_id !== null) {
        return NextResponse.json(
          { error: "You can only reply to an approved top-level comment." },
          { status: 400 }
        );
      }
      parentItemId = (parent as { id: string }).id;
    }

    // Photo path: never trust a client-provided storage path. It must match
    // the strict <campaignId>/<uuid>.<ext> shape for THIS campaign, and the
    // object must actually exist in the private bucket with a recent
    // created_at (i.e. it came from this campaign's photo-upload lane).
    const photoPath = parsed.data.photoPath || null;
    if (photoPath) {
      if (!isEngagementPhotoPathForCampaign(photoPath, campaign.id)) {
        return NextResponse.json({ error: "Invalid photo reference for this campaign" }, { status: 400 });
      }

      const pathParts = splitEngagementPhotoPath(photoPath);
      const { data: photoObjects, error: photoLookupError } = await supabase.storage
        .from(ENGAGEMENT_PHOTO_BUCKET)
        .list(pathParts?.folder ?? campaign.id, { limit: 1, search: pathParts?.fileName ?? "" });

      if (photoLookupError) {
        audit.error("engagement_photo_lookup_failed", {
          campaignId: campaign.id,
          message: photoLookupError.message,
        });
        return NextResponse.json({ error: "Failed to verify photo upload" }, { status: 500 });
      }

      const photoObject = (photoObjects ?? []).find((object) => object.name === pathParts?.fileName);
      const createdAtMs = photoObject?.created_at ? Date.parse(photoObject.created_at) : Number.NaN;
      const lookbackMs = ENGAGEMENT_PHOTO_UPLOAD_LOOKBACK_MINUTES * 60 * 1000;

      if (!photoObject || Number.isNaN(createdAtMs) || Date.now() - createdAtMs > lookbackMs) {
        return NextResponse.json({ error: "Photo upload not found or expired. Please re-attach the photo." }, { status: 400 });
      }
    }

    /*
      THE TWO SAFETY CHECKS ASK FOR EXACTLY WHAT THEY TEST. This used to read
      the campaign's 25 most recent public items and filter them here, so on a
      busy campaign a connection's own earlier posts fell outside the sample and
      the rate limit stopped applying. Each check now filters on the fingerprint
      it compares, stored on every public item since submission metadata began.
    */
    const sinceMinutes = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000).toISOString();
    const recentMatching = (
      filters: Array<[key: "source_fingerprint" | "body_fingerprint" | "device_fingerprint", value: string | string[]]>,
      windowMinutes: number,
      limit: number
    ) => {
      let query = supabase
        .from("engagement_items")
        .select("id, title, body, created_at, metadata_json")
        .eq("campaign_id", campaign.id)
        .eq("source_type", "public");
      for (const [key, value] of filters) query = Array.isArray(value)
        ? query.in(`metadata_json->>${key}`, value)
        : query.eq(`metadata_json->>${key}`, value);
      return query
        .gte("created_at", sinceMinutes(windowMinutes))
        .order("created_at", { ascending: false })
        .limit(limit);
    };
    // The service client above already requires this key. Keep the previous
    // code in both lookups until older submissions age out of their windows.
    const legacy = buildPublicSubmissionClientFingerprint(request);
    const current = createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY!.trim())
      .update(`openplan:public-comment:v1:${campaign.id}:${legacy}`).digest("hex");
    const connectionCodes = [current, legacy];
    const deviceFingerprint = buildPublicParticipantDeviceFingerprint(request, campaign.id);
    const [fromClient, sameText] = await Promise.all([
      recentMatching(
        [["source_fingerprint", connectionCodes]],
        PUBLIC_SUBMISSION_RATE_WINDOW_MINUTES,
        PUBLIC_SUBMISSION_MAX_PER_WINDOW
      ),
      // The same text from the same DEVICE; the connection stands in when the
      // browser sent no device token. Neighbours on one Wi-Fi may agree.
      recentMatching(
        [
          ["body_fingerprint", buildPublicSubmissionBodyFingerprint({ title: parsed.data.title, body: parsed.data.body })],
          deviceFingerprint ? ["device_fingerprint", deviceFingerprint] : ["source_fingerprint", connectionCodes],
        ],
        PUBLIC_SUBMISSION_DUPLICATE_WINDOW_MINUTES,
        1
      ),
    ]);
    const recentItemsError = fromClient.error ?? sameText.error;
    const recentById = new Map(
      [...(fromClient.data ?? []), ...(sameText.data ?? [])].map((item) => [item.id, item])
    );
    const recentItemsData = [...recentById.values()];

    if (recentItemsError) {
      audit.error("engagement_recent_items_lookup_failed", {
        campaignId: campaign.id,
        message: recentItemsError.message,
        code: recentItemsError.code ?? null,
      });
      return NextResponse.json({ error: "Failed to verify recent submission activity" }, { status: 500 });
    }

    const safety = evaluatePublicSubmissionSafety({
      request,
      campaignId: campaign.id,
      title: parsed.data.title,
      body: parsed.data.body,
      connectionCodes,
      recentItems: (recentItemsData ?? []) as RecentPublicSubmissionRecord[],
    });
    const autoFlagReason = honeypotTriggered
      ? "Auto-flagged because the hidden website field was completed."
      : safety.autoFlagReason;

    if (parsed.data.requestId && (safety.isDuplicate || safety.isRateLimited)) {
      const racingReceipt = await retainedReceipt();
      if (racingReceipt) return racingReceipt;
    }

    if (safety.isRateLimited) {
      return NextResponse.json(
        { error: "Too many recent submissions from this connection. Please wait a few minutes and try again." },
        { status: 429 }
      );
    }

    if (safety.isDuplicate) {
      return NextResponse.json(
        {
          error:
            "This feedback looks like a recent duplicate. If you need to add more detail, please revise the note and try again.",
        },
        { status: 409 }
      );
    }

    const receivedAt = new Date().toISOString();
    const metadata = buildPublicSubmissionSupportMetadata(request, {
      connectionCode: current,
      campaignId: campaign.id,
      title: parsed.data.title,
      body: parsed.data.body,
      receivedAt,
      autoFlagReason,
    });

    const { data: item, error: insertError } = await supabase
      .from("engagement_items")
      .insert({
        campaign_id: campaign.id,
        configuration_version_id: parsed.data.configurationVersionId ?? null,
        request_id: parsed.data.requestId ?? null,
        request_sha256: parsed.data.requestId ? requestHash : null,
        category_id: parsed.data.categoryId ?? null,
        parent_item_id: parentItemId,
        title: parsed.data.title?.trim() || null,
        body: parsed.data.body.trim(),
        submitted_by: parsed.data.submittedBy?.trim() || null,
        status: autoFlagReason ? "flagged" : "pending",
        source_type: "public",
        latitude,
        longitude,
        geometry,
        photo_path: photoPath,
        metadata_json: metadata,
        moderation_notes: autoFlagReason,
        created_by: null,
      })
      .select("id, created_at")
      .single();

    if (insertError?.code === "23505" && parsed.data.requestId) {
      const concurrentReceipt = await retainedReceipt();
      if (concurrentReceipt) return concurrentReceipt;
    }
    if (insertError || !item) {
      audit.error("engagement_item_insert_failed", {
        campaignId: campaign.id,
        message: insertError?.message ?? null,
        code: insertError?.code ?? null,
      });
      return NextResponse.json({ error: "Failed to submit feedback" }, { status: 500 });
    }

    // E5a — persist optional demographics only when the campaign opted in, into
    // the service-role-only sibling table. Parsed + stored non-fatally: the
    // comment is already saved, so nothing here can fail the submission.
    if (campaign.demographics_enabled && parsed.data.demographics !== undefined) {
      const demographicsParse = demographicsSchema.safeParse(parsed.data.demographics);
      if (demographicsParse.success) {
        const demographicsRow = demographicsRowFromInput(
          item.id,
          campaign.id,
          demographicsParse.data as DemographicsInput
        );
        if (demographicsRow) {
          const { error: demographicsError } = await supabase
            .from("engagement_item_demographics")
            .insert(demographicsRow);
          if (demographicsError) {
            audit.warn("engagement_demographics_insert_failed", {
              campaignId: campaign.id,
              submissionId: item.id,
              message: demographicsError.message,
            });
          }
        }
      }
    }

    // Best-effort operator notification — the submission is already saved, so a
    // failure here never fails the request (mirrors the demographics insert).
    const flagged = Boolean(autoFlagReason);
    await recordOperatorNotification(supabase, {
      workspaceId: campaign.workspace_id,
      campaignId: campaign.id,
      type: flagged ? "comment_flagged" : "comment_submitted",
      title: flagged
        ? `Flagged submission needs review on “${campaign.title}”`
        : `New public submission on “${campaign.title}”`,
      body: parsed.data.title?.trim() || parsed.data.body.trim().slice(0, 140),
      payload: { itemId: item.id, isReply: parentItemId !== null, reviewStatus: flagged ? "flagged" : "pending" },
    }).catch(() => {});

    audit.info("engagement_public_submission_accepted", {
      campaignId: campaign.id,
      submissionId: item.id,
      reviewStatus: autoFlagReason ? "flagged" : "pending",
    });

    return NextResponse.json(
      {
        success: true,
        message: "Thank you for your feedback. Your submission will be reviewed by the project team.",
        submissionId: item.id,
        receivedAt: item.created_at,
        reviewStatus: autoFlagReason ? "flagged" : "pending",
      },
      { status: 201 }
    );
  } catch (error) {
    audit.error("engage_public_submit_unhandled_error", { error });
    return NextResponse.json({ error: "Unexpected error while submitting feedback" }, { status: 500 });
  }
}
