import { NextRequest } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { classifyRouteReadFailure } from "@/lib/http/read-outcome";
import { subscriptionLinkPage } from "@/lib/engagement/subscription-link-page";
import { confirmSubscription } from "@/lib/notifications/engagement";

/**
 * The one page for "this deployment failed, not you".
 *
 * Shared by the campaign read and the confirmation write so the two cannot drift
 * apart: from the participant's side they are the same event — the subscription
 * is still unconfirmed and still fixable — and the only thing that differs is
 * the status code an operator sees in the logs.
 */
function couldNotConfirmPage(status: number): Response {
  return subscriptionLinkPage(
    "We couldn't confirm you just now",
    "Something went wrong on our side, so you are not subscribed yet. Please open this link again in a few minutes.",
    { status }
  );
}

type RouteContext = { params: Promise<{ shareToken: string }> };
type Audit = ReturnType<typeof createApiAuditLogger>;
type ServiceClient = ReturnType<typeof createServiceRoleClient>;

/** The campaign and token a confirmation link names, or the page that says why it cannot be used. */
async function readLink(supabase: ServiceClient, request: NextRequest, context: RouteContext, audit: Audit) {
  const { shareToken } = await context.params;
  const token = request.nextUrl.searchParams.get("token") ?? "";
  if (!shareToken || shareToken.length < 8 || !token) {
    audit.warn("invalid_link");
    return { page: subscriptionLinkPage("Invalid confirmation link", "This confirmation link is missing or malformed.") };
  }

  // The status filter is the access control: this is a service-role client and
  // the confirmation token is not checked yet. A draft, closed or archived
  // campaign matches no row, as on the public page, so an old email can neither
  // read its title nor add a subscriber to it.
  const campaignResult = await supabase
    .from("engagement_campaigns")
    .select("id, title")
    .eq("share_token", shareToken)
    .eq("status", "active")
    .maybeSingle();

  // A campaign this deployment could not READ is not an expired link. Telling a
  // participant the link expired sends them away from a subscription that is
  // still confirmable, over a fault that is entirely ours — so that sentence is
  // reserved for a successful read that genuinely found no campaign.
  const campaignFailure = classifyRouteReadFailure("the campaign", campaignResult);
  if (campaignFailure) {
    audit.error("campaign_lookup_failed", {
      message: campaignFailure.message,
      pendingSchema: campaignFailure.pending,
    });
    return { page: couldNotConfirmPage(campaignFailure.status) };
  }

  const campaign = campaignResult.data as { id: string; title: string } | null;
  if (!campaign) {
    audit.warn("campaign_not_found");
    return {
      page: subscriptionLinkPage("Confirmation link expired", "We couldn't find that campaign. The link may have expired."),
    };
  }
  return { campaign, token };
}

/**
 * Opening the link WRITES NOTHING. Mail systems open every link in a message to
 * scan it, and that scan used to confirm sign-ups nobody had agreed to.
 */
export async function GET(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("engagement.subscribe.confirm", request);
  const link = await readLink(createServiceRoleClient(), request, context, audit);
  if (link.page) return link.page;
  // The token is not checked until the button is pressed, so this page names no campaign.
  return subscriptionLinkPage("Get email updates?", "Updates about this project will come to this email address.", {
    button: "Confirm email updates",
  });
}

/** The button on that page. Audits outcomes only — never the token and never the email address. */
export async function POST(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("engagement.subscribe.confirm", request);
  const supabase = createServiceRoleClient();
  const link = await readLink(supabase, request, context, audit);
  if (link.page) return link.page;
  const { campaign, token } = link;

  const result = await confirmSubscription(supabase, { campaignId: campaign.id, token });
  // A confirmation the database refused is not a stale link. Telling the
  // participant their link was already used would send them away from a
  // subscription that is still unconfirmed and still fixable by trying again.
  if (!result.ok) {
    audit.error("confirm_write_failed", { campaignId: campaign.id });
    return couldNotConfirmPage(500);
  }
  if (!result.found) {
    audit.info("token_not_recognized", { campaignId: campaign.id });
    return subscriptionLinkPage(
      "Confirmation link not recognized",
      "This link is no longer valid. A newer link may have replaced it, or the updates were stopped. You can sign up again on the project page."
    );
  }
  audit.info("subscription_confirmed", { campaignId: campaign.id });
  return subscriptionLinkPage("You're subscribed", `You'll now receive email updates for "${campaign.title}". You can unsubscribe from any update email.`);
}
