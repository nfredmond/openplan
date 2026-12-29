import Link from "next/link";
import { redirect } from "next/navigation";
import { InvitationDecision } from "@/components/workspaces/invitation-decision";
import { InvitationSwitchAccount } from "@/components/workspaces/invitation-switch-account";
import { WorkspaceSwitchButton } from "@/components/workspaces/workspace-switcher";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { formatHandoutDay, loadWorkspaceCalendar, verifiedCalendar } from "@/lib/time/workspace-calendar";
import {
  invitationPath,
  isInvitationExpired,
  loadInvitationByToken,
  normalizeInvitationEmail,
  WORKSPACE_ROLE_DESCRIPTIONS,
  type WorkspaceInvitationRow,
} from "@/lib/workspaces/invitations";
import { checkWorkspaceMembership } from "@/lib/workspaces/membership";

export const metadata = { title: "Workspace invitation" };

/**
 * THE PAGE WHERE SOMEONE DECIDES WHETHER TO JOIN A WORKSPACE.
 *
 * WHY IT EXISTS. Accepting used to be a side effect of signing in: the invite
 * link went to `/sign-up?invite=…`, the sign-in form POSTed the token to
 * `/api/workspaces/invitations/accept` on success, and the person landed inside
 * a workspace they had never been shown. They were told neither its name, nor
 * the role they had been granted, nor who invited them — and they could not
 * decline, because `/api/workspaces/invitations/decline` had been written,
 * tested and gated with nothing in the product calling it. An invitation with
 * no refusal is not an invitation.
 *
 * WHAT IS READ WITH THE SERVICE ROLE, AND WHY THAT IS SAFE. An invitee is by
 * definition not yet a member, so their RLS client cannot read the workspace
 * they are being invited to — not its name, not the invitation row. The lookup
 * therefore runs with the service role, and it is bounded three ways: the token
 * is matched by HASH (`loadInvitationByToken`), only a pending unexpired row
 * resolves, and NOTHING is shown until the signed-in user's email matches the
 * invited address. A stranger holding a leaked link learns nothing about the
 * workspace, because they cannot sign in as the invited person.
 *
 * WHAT IT DELIBERATELY DOES NOT DO. It performs no write. Reading an invitation
 * is not answering it, so a crawler, a link preview, or a mis-click cannot
 * enrol anybody. Both writes are POSTs from the buttons below.
 */

type PageProps = {
  params: Promise<{ token: string }>;
};

/**
 * The invited person's own email, resolved for display.
 *
 * A failed lookup yields null rather than failing the page: the identity that
 * MATTERS for the decision is the invitee's, which is already known, and an
 * inviter whose account was deleted must not make an otherwise valid invitation
 * unanswerable.
 */
async function inviterEmail(
  service: ReturnType<typeof createServiceRoleClient>,
  invitation: WorkspaceInvitationRow
): Promise<string | null> {
  if (!invitation.invited_by_user_id) return null;
  try {
    const lookup = await service.auth.admin.getUserById(invitation.invited_by_user_id);
    return lookup.data.user?.email ?? null;
  } catch {
    return null;
  }
}

/**
 * A workspace whose name could not be read is still a workspace someone may
 * join, so the caller gets null and renders a neutral placeholder.
 */
async function workspaceNameOf(
  service: ReturnType<typeof createServiceRoleClient>,
  workspaceId: string
): Promise<string | null> {
  const result = await service.from("workspaces").select("name").eq("id", workspaceId).maybeSingle();
  return (result.data as { name?: string | null } | null)?.name?.trim() || null;
}

/** A read that failed says nothing about the invitation, so ask for another try. */
function TemporarilyUnavailable() {
  return (
    <Refusal
      heading="Invitation temporarily unavailable"
      detail="The invitation could not be loaded because of a problem on our side. Try the same link again in a moment."
    />
  );
}

function Refusal({
  heading,
  detail,
  requestNewLink = false,
  children,
}: {
  heading: string;
  detail: string;
  requestNewLink?: boolean;
  /** The one thing to do next, where there is one. */
  children?: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-border/70 bg-background/60 px-6 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">{heading}</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{detail}</p>
      {requestNewLink ? (
        <p className="mt-4 text-sm leading-6 text-muted-foreground">
          Ask the person who invited you to send a new link from the workspace team panel.
        </p>
      ) : null}
      {children}
    </section>
  );
}

export default async function InvitationPage({ params }: PageProps) {
  const { token } = await params;

  const service = createServiceRoleClient();

  let lookup;
  try {
    lookup = await loadInvitationByToken(service, token);
  } catch {
    // A read that FAILED is not an invitation that does not exist, and saying
    // "this link is not valid" about a database outage sends someone to ask for
    // a replacement link that will fail in exactly the same way.
    return <TemporarilyUnavailable />;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    // Only an open link needs an account. Keep every closed outcome anonymous.
    const target = invitationPath(token);
    if (!lookup.ok) {
      // The same sign-in link for every closed or unknown link, so it says
      // nothing about this one. A member who reopens the emailed link gets back in.
      return (
        <Refusal requestNewLink heading="Closed invitation" detail="This invitation is no longer open.">
          <p className="mt-4 text-sm text-muted-foreground">
            Already joined?{" "}
            <Link
              href={`/sign-in?redirect=${encodeURIComponent(target)}`}
              className="font-semibold text-foreground underline underline-offset-4"
            >
              Sign in
            </Link>
          </p>
        </Refusal>
      );
    }
    redirect(`/sign-up?invite=${encodeURIComponent(token)}&redirect=${encodeURIComponent(target)}`);
  }

  const signedInEmail = normalizeInvitationEmail(user.email ?? "");

  if (!lookup.ok) {
    // A link opened again after joining is not a problem to solve. Only the
    // invited person is told so, and their own membership decides: a stranger
    // learns nothing, and a teammate checking a link they sent still sees that
    // it expired or closed.
    if (lookup.invitation && signedInEmail && signedInEmail === lookup.invitation.email_normalized) {
      const workspaceId = lookup.invitation.workspace_id;
      const membership = await checkWorkspaceMembership(supabase, user.id, workspaceId);
      if (membership.ok) {
        const joinedName = await workspaceNameOf(service, workspaceId);
        return (
          <Refusal
            heading="You already joined this workspace"
            detail={joinedName ?? "This invitation needs no answer."}
          >
            <div className="mt-4">
              <WorkspaceSwitchButton
                workspaceId={workspaceId}
                workspaceName={joinedName ?? "the workspace"}
                href="/dashboard"
                className="min-h-11 px-4"
              />
            </div>
          </Refusal>
        );
      }
      if (membership.kind !== "not_member") return <TemporarilyUnavailable />;
    }

    const expired =
      lookup.reason === "expired" ||
      (lookup.invitation ? isInvitationExpired(lookup.invitation) : false);
    return (
      <Refusal
        requestNewLink
        heading={expired ? "Expired invitation" : "Closed invitation"}
        detail={
          expired
            ? "This invitation has expired."
            : "This invitation is no longer open. It may have been accepted, declined or withdrawn."
        }
      >
        <p className="mt-4 text-sm">
          <Link href="/dashboard" className="font-semibold text-foreground underline underline-offset-4">
            Go to your dashboard
          </Link>
        </p>
      </Refusal>
    );
  }

  const invitation = lookup.invitation;

  // The signed-in account must be the invited one. Stated as a mismatch rather
  // than a refusal to look at, because the ordinary cause is a person signed in
  // on a personal account reading a work invitation — a fixable situation, not
  // an attack. Both addresses are named so they can see WHICH two disagree.
  if (!signedInEmail || signedInEmail !== invitation.email_normalized) {
    return (
      <Refusal
        heading="Invitation for a different address"
        detail={`It was sent to ${invitation.email}, and you are signed in as ${user.email ?? "an account with no email"}. Sign in with the invited address to answer it.`}
      >
        <InvitationSwitchAccount token={token} />
      </Refusal>
    );
  }

  return (
    <InvitationDecision
      token={token}
      workspaceName={await workspaceNameOf(service, invitation.workspace_id)}
      role={invitation.role}
      roleDescription={WORKSPACE_ROLE_DESCRIPTIONS[invitation.role]}
      invitedEmail={invitation.email}
      invitedBy={await inviterEmail(service, invitation)}
      openUntil={formatHandoutDay(
        invitation.expires_at,
        verifiedCalendar(await loadWorkspaceCalendar(service, invitation.workspace_id))
      )}
    />
  );
}
