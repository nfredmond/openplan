import { NextRequest } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { subscriptionLinkPage } from "@/lib/engagement/subscription-link-page";
import { unsubscribeByToken } from "@/lib/notifications/engagement";

function invalidLinkPage(): Response {
  return subscriptionLinkPage("Invalid unsubscribe link", "This unsubscribe link is missing its token.");
}

/**
 * Opening the link WRITES NOTHING. Mail systems open every link in a message to
 * scan it, and that scan used to drop residents from the list with each update.
 */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token");
  if (!token) return invalidLinkPage();

  // Match the same token as POST, even after a project changes its public link.
  // A failed title lookup must never prevent someone from opting out.
  const { data, error } = await createServiceRoleClient()
    .from("engagement_subscriptions")
    .select("engagement_campaigns(title)")
    .eq("unsubscribe_token", token)
    .maybeSingle<{ engagement_campaigns: { title: string } | null }>();
  const title = error ? null : data?.engagement_campaigns?.title;
  const project = title ? `"${title}"` : "this project";
  return subscriptionLinkPage("Stop email updates?", `You will stop receiving email updates about ${project}.`, {
    button: "Stop these updates",
  });
}

/** The button on that page. Audits outcomes only — never the token and never the email address. */
export async function POST(request: NextRequest) {
  const audit = createApiAuditLogger("engagement.subscribe.unsubscribe", request);
  const token = request.nextUrl.searchParams.get("token") ?? "";
  if (!token) {
    audit.warn("invalid_link");
    return invalidLinkPage();
  }

  // Unsubscribe works on the token alone (no campaign/status gate) so it always
  // honors the request, even for a paused campaign.
  const supabase = createServiceRoleClient();
  const result = await unsubscribeByToken(supabase, token);
  // "Already unsubscribed" is the wrong thing to tell someone whose unsubscribe
  // the database refused — they are still subscribed, and would only find out
  // when the next email arrives.
  if (!result.ok) {
    audit.error("unsubscribe_write_failed");
    return subscriptionLinkPage(
      "We couldn't unsubscribe you just now",
      "Something went wrong on our side, so you are still subscribed. Please open this link again in a few minutes.",
      { status: 500 }
    );
  }
  if (!result.found) {
    audit.info("token_not_active");
    return subscriptionLinkPage("Already unsubscribed", "This link is no longer active. You may already be unsubscribed.");
  }
  audit.info("unsubscribed");
  return subscriptionLinkPage("You're unsubscribed", "You will no longer receive email updates about this project.");
}
