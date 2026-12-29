import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { PARTICIPANT_DEVICE_HEADER, PARTICIPANT_DEVICE_ID_PATTERN } from "@/lib/engagement/participant-device";
import { clientConnectionKey } from "@/lib/http/client-connection";

export const PUBLIC_SUBMISSION_RATE_WINDOW_MINUTES = 10;
export const PUBLIC_SUBMISSION_DUPLICATE_WINDOW_MINUTES = 60;
// Per CONNECTION. Raised from 3 on 2026-10-11 so a meeting room on one Wi-Fi
// can take part; comments are moderated before they appear, and the same text
// from the same device is still refused.
export const PUBLIC_SUBMISSION_MAX_PER_WINDOW = 12;
export const PUBLIC_SUBMISSION_RECENT_LOOKBACK_MINUTES = Math.max(
  PUBLIC_SUBMISSION_RATE_WINDOW_MINUTES,
  PUBLIC_SUBMISSION_DUPLICATE_WINDOW_MINUTES
);

export type RecentPublicSubmissionRecord = {
  id: string;
  title: string | null;
  body: string;
  created_at: string | null;
  metadata_json: Record<string, unknown> | null;
};

function hashValue(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}

function parseTimestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function firstHeader(request: NextRequest, keys: string[]): string | null {
  for (const key of keys) {
    const value = request.headers.get(key);
    if (value) {
      return value;
    }
  }
  return null;
}

export function normalizePublicSubmissionText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

export function getPublicSubmissionUserAgent(request: NextRequest): string {
  return normalizePublicSubmissionText(request.headers.get("user-agent") ?? "unknown").slice(0, 240);
}

export function buildPublicSubmissionClientFingerprint(request: NextRequest): string {
  // Keyed on the platform-provided client IP ONLY. The User-Agent is a
  // client-controlled header — including it let an attacker mint a fresh
  // fingerprint per request (rotating UA) and thereby bypass the vote
  // idempotency guard, the submission rate limit, and the photo-upload
  // limit that all key on this value. The UA is still recorded separately
  // for moderation context (user_agent column), just not trusted for identity.
  //
  // The connection key is an IPv4 address as it arrived, or an IPv6 /64
  // (since 2026-11-02); see `client-connection.ts`. The `ip|` prefix and the
  // hash are unchanged, so stored IPv4 counts still match.
  return hashValue(`ip|${clientConnectionKey(request)}`);
}

export function buildPublicSubmissionBodyFingerprint(input: {
  title?: string | null;
  body: string;
}): string {
  return hashValue(
    `${normalizePublicSubmissionText(input.title).toLowerCase()}|${normalizePublicSubmissionText(input.body).toLowerCase()}`
  );
}

export function countUrlsInPublicSubmission(text: string): number {
  return (text.match(/\b(?:https?:\/\/|www\.)\S+/gi) ?? []).length;
}

function parseRefererHost(request: NextRequest): string | null {
  const referer = firstHeader(request, ["referer", "referrer"]);
  if (!referer) return null;

  try {
    return new URL(referer).host;
  } catch {
    return null;
  }
}

/**
 * One browser's token, hashed for ONE campaign; null when the request carried
 * none or a malformed one. Used to tell people on a shared connection apart,
 * never to identify anyone. See `participant-device.ts`.
 *
 * The campaign id is part of the hash, so the same browser leaves a different
 * value in every consultation and stored activity cannot be joined across
 * campaigns. Before 2026-10-12 the hash was the same everywhere.
 */
export function buildPublicParticipantDeviceFingerprint(request: NextRequest, campaignId: string): string | null {
  const raw = request.headers.get(PARTICIPANT_DEVICE_HEADER)?.trim() ?? "";
  return PARTICIPANT_DEVICE_ID_PATTERN.test(raw)
    ? hashValue(`device:${campaignId.toLowerCase()}:${raw.toLowerCase()}`)
    : null;
}

export function buildPublicSubmissionSupportMetadata(
  request: NextRequest,
  input: {
    campaignId: string;
    title?: string | null;
    body: string;
    connectionCode: string;
    receivedAt?: string;
    autoFlagReason?: string | null;
  }
) {
  return {
    submitted_via: "public_portal",
    source_fingerprint: input.connectionCode,
    device_fingerprint: buildPublicParticipantDeviceFingerprint(request, input.campaignId),
    body_fingerprint: buildPublicSubmissionBodyFingerprint(input),
    referer_host: parseRefererHost(request),
    user_agent: getPublicSubmissionUserAgent(request),
    received_at: input.receivedAt ?? new Date().toISOString(),
    auto_flag_reason: input.autoFlagReason ?? null,
  };
}

export function evaluatePublicSubmissionSafety(input: {
  request: NextRequest;
  campaignId: string;
  title?: string | null;
  body: string;
  connectionCodes: string[];
  recentItems: RecentPublicSubmissionRecord[];
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const recentWindowMs = PUBLIC_SUBMISSION_RATE_WINDOW_MINUTES * 60 * 1000;
  const duplicateWindowMs = PUBLIC_SUBMISSION_DUPLICATE_WINDOW_MINUTES * 60 * 1000;
  const sameConnection = (item: RecentPublicSubmissionRecord) =>
    input.connectionCodes.some((code) => item.metadata_json?.source_fingerprint === code);
  const bodyFingerprint = buildPublicSubmissionBodyFingerprint({
    title: input.title,
    body: input.body,
  });
  const recentFromClient = input.recentItems.filter((item) => {
    const createdAt = parseTimestamp(item.created_at);
    if (createdAt === null || nowMs - createdAt > recentWindowMs) {
      return false;
    }

    return sameConnection(item);
  });
  /*
    A DUPLICATE IS THE SAME TEXT FROM THE SAME DEVICE. Two neighbours at one
    meeting may well type the same short sentence, and each is a person heard.
    Without a device token the connection stands in for the device, as before.
  */
  const deviceFingerprint = buildPublicParticipantDeviceFingerprint(input.request, input.campaignId);
  const sameSender = (item: RecentPublicSubmissionRecord) =>
    deviceFingerprint
      ? item.metadata_json?.device_fingerprint === deviceFingerprint
      : sameConnection(item);
  const duplicateRecentItem = input.recentItems.find((item) => {
    const createdAt = parseTimestamp(item.created_at);
    if (createdAt === null || nowMs - createdAt > duplicateWindowMs) {
      return false;
    }
    if (!sameSender(item)) return false;

    if (item.metadata_json?.body_fingerprint === bodyFingerprint) {
      return true;
    }

    return buildPublicSubmissionBodyFingerprint({ title: item.title, body: item.body }) === bodyFingerprint;
  });

  const urlCount = countUrlsInPublicSubmission(
    `${normalizePublicSubmissionText(input.title)} ${normalizePublicSubmissionText(input.body)}`
  );
  const autoFlagReason =
    urlCount >= 3 ? "Auto-flagged for unusually high link count in a public submission." : null;

  return {
    clientFingerprint: input.connectionCodes[0],
    bodyFingerprint,
    recentFromClientCount: recentFromClient.length,
    duplicateRecentItemId: duplicateRecentItem?.id ?? null,
    isRateLimited: recentFromClient.length >= PUBLIC_SUBMISSION_MAX_PER_WINDOW,
    isDuplicate: Boolean(duplicateRecentItem),
    autoFlagReason,
  };
}
