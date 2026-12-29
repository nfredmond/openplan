"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { calendarDayOf, formatRecordedMoment } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { WORKSPACE_ROLES, WORKSPACE_ROLE_DESCRIPTIONS, workspaceRoleLabel } from "@/lib/auth/role-matrix";

/**
 * Invite teammates into a workspace, and manage the members already in it.
 *
 * The invitation API has existed for a while — but nothing in the app could
 * CREATE an invitation, so a workspace owner had no way to add anyone. That made OpenPlan single-player for every
 * multi-person organization, which is every MPO, city, county, tribe, and
 * consultancy.
 *
 * Member management closes the other half of that gap: roles can be changed
 * and members removed here, backed by /api/workspaces/members, which enforces
 * the authority rules (owner-only owner changes, last-owner protection)
 * server-side. Error copy from that API is rendered verbatim.
 *
 * Delivery is deliberately manual and said so plainly: the server does not send
 * email (`delivery: "manual"`), so the owner copies the link. Claiming "invite
 * sent" when nothing was sent would be exactly the kind of overclaim this
 * codebase guards against elsewhere.
 *
 * SELF-AFFECTING MUTATIONS ARE DIFFERENT. `canManage` is computed on the SERVER
 * from the caller's role, so the moment a caller demotes or removes THEMSELVES
 * this panel's authority is stale — and it cannot re-read its own way out of
 * it, because the members API answers 403 to a non-manager and 404 to a
 * non-member. Those two cases therefore ask the server to re-render the page
 * (`router.refresh()`) instead of trusting local state, and hold the controls
 * disabled until that lands. Anything else would keep offering management
 * actions whose next request is already refused.
 */

type Invitation = {
  id: string;
  email: string;
  role: string;
  status: string;
  expires_at: string | null;
  created_at: string;
  accepted_at: string | null;
  declined_at: string | null;
  revoked_at: string | null;
};

type InvitationOutcome = { word: "Joined" | "Declined" | "Expired" | "Withdrawn"; at: string | null };

/**
 * What became of an invitation, or null while it can still be answered.
 *
 * A lapsed invitation usually keeps the status "pending": only an attempt to
 * answer it writes "expired". Its date decides, so it stops counting as
 * pending the moment it can no longer be accepted.
 */
function invitationOutcome(invitation: Invitation, now: number): InvitationOutcome | null {
  switch (invitation.status) {
    case "accepted":
      return { word: "Joined", at: invitation.accepted_at };
    case "declined":
      return { word: "Declined", at: invitation.declined_at };
    case "revoked":
      return { word: "Withdrawn", at: invitation.revoked_at };
    case "expired":
      return { word: "Expired", at: invitation.expires_at };
    case "pending":
      return invitation.expires_at && Date.parse(invitation.expires_at) <= now
        ? { word: "Expired", at: invitation.expires_at }
        : null;
    default:
      return null;
  }
}

const RECENT_INVITATION_LIMIT = 5;

/** Latest answer first. An answer with no readable date goes last. */
function byLatestOutcome(a: { outcome: InvitationOutcome }, b: { outcome: InvitationOutcome }): number {
  const when = (outcome: InvitationOutcome) => {
    const time = outcome.at ? Date.parse(outcome.at) : Number.NaN;
    return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
  };
  const [left, right] = [when(a.outcome), when(b.outcome)];
  return left === right ? 0 : right > left ? 1 : -1;
}

/**
 * Opens the planner's own mail program with the link already written out.
 * OpenPlan still sends nothing.
 */
function invitationMailto(address: string, url: string, workspaceName: string | null): string {
  const workspace = `${workspaceName?.trim() || "our workspace"} on OpenPlan`;
  const subject = `Invitation to ${workspace}`;
  const body = `I invited you to ${workspace}. Open this link, sign in or create an account with this email address, then choose Accept and join.\n\n${url}`;
  return `mailto:${encodeURIComponent(address).replace(/%40/g, "@")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

type Member = {
  userId: string;
  email: string | null;
  role: string;
  joinedAt: string | null;
};

const INVITE_ROLES = ["member", "admin", "viewer"] as const;
type InviteRole = (typeof INVITE_ROLES)[number];

// The descriptions come from the role vocabulary itself, so this panel and the
// invitation page a colleague reads cannot describe the same role differently.

type WorkspaceTeamPanelProps = {
  timeZone?: string;
  workspaceId: string;
  /** Named in the ready-written email. */
  workspaceName: string | null;
  /** Only owners and admins may manage members; the API enforces this too. */
  canManage: boolean;
};

/** The roles the members API lets manage a team; everything else is read-only there. */
function isManagerRole(role: string): boolean {
  return role === "owner" || role === "admin";
}

export function WorkspaceTeamPanel({ workspaceId, workspaceName, canManage, timeZone = "UTC" }: WorkspaceTeamPanelProps) {
  const router = useRouter();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  // When the list was last read, so a lapsed invitation is judged against the
  // same moment on every render. 0 until a read succeeds and again after one
  // fails, so a failed read never shows a list or says there are no invitations.
  const [loadedAt, setLoadedAt] = useState(0);
  const [members, setMembers] = useState<Member[]>([]);
  const [callerUserId, setCallerUserId] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InviteRole>("member");
  const [readyInvite, setReadyInvite] = useState<{
    invitationId: string | null;
    url: string;
    email: string;
    replacedEarlier: boolean;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selfChangeNotice, setSelfChangeNotice] = useState<string | null>(null);
  const [review, setReview] = useState(false);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  // Tracks the server re-render that follows a self-affecting mutation: it
  // stays pending until the page comes back with the caller's NEW role, which
  // is exactly how long the controls must stay disabled.
  const [refreshingAccess, startAccessRefresh] = useTransition();
  const busy = working || refreshingAccess;

  const load = useCallback(async (reviewing = false) => {
    if (!canManage || !workspaceId) return;
    setLoading(true);
    setReview(reviewing);
    setError(null);
    try {
      const [invitationsRes, membersRes] = await Promise.all([
        fetch(`/api/workspaces/invitations?workspaceId=${encodeURIComponent(workspaceId)}${reviewing ? "&pendingOnly=1" : ""}`),
        fetch(`/api/workspaces/members?workspaceId=${encodeURIComponent(workspaceId)}`),
      ]);
      if (!invitationsRes.ok) {
        throw new Error((await invitationsRes.json().catch(() => ({}))).error ?? "Failed to load team");
      }
      if (!membersRes.ok) {
        throw new Error((await membersRes.json().catch(() => ({}))).error ?? "Failed to load members");
      }
      const invitationsBody = await invitationsRes.json();
      const membersBody = await membersRes.json();
      const at = Date.parse(invitationsBody.reviewedAt);
      if (!Array.isArray(invitationsBody.invitations) || !Array.isArray(membersBody.members)
        || (reviewing && (!Number.isFinite(at) || !membersBody.members.length
          || membersBody.members.length !== invitationsBody.memberCount))) {
        throw new Error("Could not read the whole team. Reload and try again.");
      }
      setInvitations(invitationsBody.invitations);
      setLoadedAt(Number.isFinite(at) ? at : Date.now());
      setMembers(membersBody.members);
      setCallerUserId(typeof membersBody.callerUserId === "string" ? membersBody.callerUserId : null);
      setError(null);
    } catch (loadError) {
      setMembers([]);
      setInvitations([]);
      setLoadedAt(0);
      setCallerUserId(null);
      setError(loadError instanceof Error ? loadError.message : "Failed to load team");
    } finally {
      setLoading(false);
    }
  }, [workspaceId, canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  // Entering or leaving the review replaces the whole section, button included.
  // Its heading takes focus so a keyboard or screen reader user stays in place.
  const heading = useRef<HTMLHeadingElement>(null);
  const wasReview = useRef(review);
  useEffect(() => {
    if (wasReview.current !== review) heading.current?.focus();
    wasReview.current = review;
  }, [review]);

  /**
   * The caller just changed their OWN membership and the server confirmed it.
   * Re-render the page from the server so `canManage` — and every other surface
   * rendered for this role — reflects the new truth; this panel disappears on
   * its own if management is no longer the caller's. Only re-list the team when
   * the caller can still read it; after leaving or dropping to member/viewer,
   * that request would be refused and its error would be noise, not news.
   *
   * `fact` states only what the server confirmed; the "reloading" half of the
   * message is rendered from the live transition state, so it is never claimed
   * after the reload has landed.
   */
  function applySelfMembershipChange(fact: string, callerStillManages: boolean) {
    setSelfChangeNotice(fact);
    if (callerStillManages) void load();
    startAccessRefresh(() => {
      router.refresh();
    });
  }

  async function invite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setWorking(true);
    setError(null);
    setReadyInvite(null);
    setCopied(false);
    try {
      const res = await fetch("/api/workspaces/invitations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId, email, role }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not create the invitation");
      setReadyInvite(
        typeof body.invitationUrl === "string"
          ? {
              invitationId: typeof body.invitationId === "string" ? body.invitationId : null,
              url: body.invitationUrl,
              email: typeof body.email === "string" ? body.email : email.trim(),
              replacedEarlier: body.reissued === true,
            }
          : null
      );
      setEmail("");
      await load();
    } catch (inviteError) {
      setError(inviteError instanceof Error ? inviteError.message : "Could not create the invitation");
    } finally {
      setWorking(false);
    }
  }

  async function withdraw(invitation: Invitation) {
    const confirmed = await confirm({
      headline: "Invitation withdrawal",
      prompt: `Withdraw the invitation to ${invitation.email}?`,
      consequence: "The link stops working at once.",
      confirmLabel: "Withdraw invitation",
    });
    if (!confirmed) return;

    setWorking(true);
    setError(null);
    try {
      const res = await fetch("/api/workspaces/invitations", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId, invitationId: invitation.id }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Could not withdraw the invitation");
      // Do not keep offering a link that has just stopped working.
      setReadyInvite((ready) => (ready?.invitationId === invitation.id ? null : ready));
      await load();
    } catch (withdrawError) {
      setError(withdrawError instanceof Error ? withdrawError.message : "Could not withdraw the invitation");
    } finally {
      setWorking(false);
    }
  }

  async function changeMemberRole(member: Member, nextRole: string) {
    if (nextRole === member.role) return;
    const isSelf = callerUserId !== null && member.userId === callerUserId;
    setWorking(true);
    setError(null);
    setSelfChangeNotice(null);
    try {
      const res = await fetch("/api/workspaces/members", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId, userId: member.userId, role: nextRole }),
      });
      if (!res.ok) {
        throw new Error((await res.json().catch(() => ({}))).error ?? "Could not change the role");
      }
      if (isSelf) {
        const stillManages = isManagerRole(nextRole);
        applySelfMembershipChange(
          stillManages
            ? `You changed your own role to ${workspaceRoleLabel(nextRole)}.`
            : `Your role is now ${workspaceRoleLabel(nextRole)}, which cannot manage this team.`,
          stillManages
        );
        return;
      }
      await load();
    } catch (roleError) {
      setError(roleError instanceof Error ? roleError.message : "Could not change the role");
    } finally {
      setWorking(false);
    }
  }

  async function removeMember(member: Member) {
    const isSelf = callerUserId !== null && member.userId === callerUserId;
    const who = member.email ?? "this member";
    const confirmed = await confirm(
      isSelf
        ? {
            headline: "Workspace departure",
            prompt: "Leave this workspace?",
            consequence:
              "You will immediately lose access to all of its projects and data.",
            confirmLabel: "Leave this workspace",
            cancelLabel: "Stay",
          }
        : {
            headline: "Team member removal",
            prompt: `Remove ${who} from the workspace?`,
            consequence:
              "They will immediately lose access to all of its projects and data.",
            confirmLabel: "Remove this member",
          }
    );
    if (!confirmed) return;

    setWorking(true);
    setError(null);
    setSelfChangeNotice(null);
    try {
      const res = await fetch("/api/workspaces/members", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId, userId: member.userId }),
      });
      if (!res.ok) {
        throw new Error((await res.json().catch(() => ({}))).error ?? "Could not remove the member");
      }
      if (isSelf) {
        applySelfMembershipChange("You left this workspace.", false);
        return;
      }
      await load();
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Could not remove the member");
    } finally {
      setWorking(false);
    }
  }

  if (!canManage) return null;

  const shortDate = (value: string | null) => formatWorkDeadlineDate(calendarDayOf(value, timeZone));
  const pending = invitations.filter(
    (invitation) => invitation.status === "pending" && !invitationOutcome(invitation, loadedAt)
  );
  if (review) {
    return (
      <section id="workspace-team" aria-label="Workspace access review"
        className="safety-print-sheet space-y-3 rounded-xl border border-border/70 p-5 text-sm [overflow-wrap:anywhere]">
        <h2 ref={heading} tabIndex={-1} className="font-semibold">Team access review</h2>
        <div className="flex flex-wrap gap-2 print:hidden">
          <Button variant="outline" disabled={loading} onClick={() => void load()}>Manage team</Button>
          <Button variant="outline" disabled={loading} onClick={() => void load(true)}>Refresh review</Button>
          {!loading && !error ? <Button onClick={() => window.print()}>Print review</Button> : null}
        </div>
        {loading ? <p role="status">Checking access…</p> : error ? (
          <p role="alert">Could not verify access. Refresh the review or check your role.</p>
        ) : (
          <>
            <p><strong>{workspaceName || workspaceId}</strong> · {formatRecordedMoment(new Date(loadedAt).toISOString(), timeZone)}</p>
            <p>Private. Keep contact details with the review team. This sheet changes no access.</p>
            <p>This list excludes people using public links and access to contract information with separate restrictions.</p>
            <h3 className="font-semibold">Current members ({members.length})</h3>
            <ul className="divide-y divide-border">
              {members.map((member) => (
                <li key={member.userId} className="break-inside-avoid py-1">
                  {member.email || "Unknown email"} · {workspaceRoleLabel(member.role)} · Joined {shortDate(member.joinedAt) ?? "date unknown"}
                </li>
              ))}
            </ul>
            <h3 className="font-semibold">Pending invitations ({pending.length})</h3>
            {pending.length ? (
              <ul className="divide-y divide-border">
                {pending.map((invitation) => (
                  <li key={invitation.id} className="break-inside-avoid py-1">
                    {invitation.email} · {workspaceRoleLabel(invitation.role)} · Expires {formatRecordedMoment(invitation.expires_at, timeZone)}
                  </li>
                ))}
              </ul>
            ) : <p>No invitations await a response. Use Manage team to invite someone.</p>}
            <h3 className="font-semibold">Team roles</h3>
            <ul>{WORKSPACE_ROLES.map((key) => (
              <li key={key}><strong>{workspaceRoleLabel(key)}</strong> · {WORKSPACE_ROLE_DESCRIPTIONS[key]}</li>
            ))}</ul>
            <p className="hidden print:block">Reviewed by ________________________ Date ______________</p>
          </>
        )}
      </section>
    );
  }
  // Newest first from the API. Only an address's latest invitation is shown, so
  // an old "Declined" does not sit beside the new invitation that replaced it.
  // The answers are then ordered by when they happened, not by when the
  // invitation was created, so today's decline of an old invitation is not cut.
  const memberAddresses = new Set(members.map((member) => member.email?.trim().toLowerCase()));
  const seenAddresses = new Set<string>();
  const recent = invitations
    .filter((invitation) => {
      const address = invitation.email.trim().toLowerCase();
      if (seenAddresses.has(address)) return false;
      seenAddresses.add(address);
      return true;
    })
    .flatMap((invitation) => {
      const outcome = invitationOutcome(invitation, loadedAt);
      return outcome ? [{ invitation, outcome }] : [];
    })
    .sort(byLatestOutcome)
    .slice(0, RECENT_INVITATION_LIMIT);

  function inviteAgain(invitation: Invitation) {
    setEmail(invitation.email);
    if (invitation.role === "member" || invitation.role === "admin" || invitation.role === "viewer") {
      setRole(invitation.role);
    }
    document.getElementById("invite-email")?.focus();
  }
  const selfRole = callerUserId
    ? (members.find((member) => member.userId === callerUserId)?.role ?? null)
    : null;
  // The API is the authority; the select just avoids offering actions that
  // would be refused: only an owner may grant/revoke the owner role or touch
  // another owner at all.
  const assignableRoles = selfRole === "owner" ? ["owner", "admin", "member", "viewer"] : ["admin", "member", "viewer"];

  return (
    <section id="workspace-team" className="rounded-xl border border-border/70 p-5 print:hidden" aria-label="Workspace team">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 ref={heading} tabIndex={-1} className="text-sm font-semibold text-foreground">Team</h2>
        <Button variant="outline" disabled={busy || loading} onClick={() => void load(true)}>Review access</Button>
        <p className="text-xs text-muted-foreground">
          {members.length === 0 ? "" : `${members.length} member${members.length === 1 ? "" : "s"}`}
          {pending.length > 0 ? ` · ${pending.length} pending invitation${pending.length === 1 ? "" : "s"}` : ""}
        </p>
      </div>

      <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={invite}>
        <div className="min-w-56 flex-1 space-y-1">
          <label htmlFor="invite-email" className="block text-xs font-medium text-muted-foreground">
            Work email
          </label>
          <Input
            id="invite-email"
            type="email"
            placeholder="colleague@agency.gov"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="invite-role" className="block text-xs font-medium text-muted-foreground">
            Role
          </label>
          <select
            id="invite-role"
            value={role}
            onChange={(e) => setRole(e.target.value as InviteRole)}
            className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
          >
            {INVITE_ROLES.map((option) => (
              <option key={option} value={option}>
                {workspaceRoleLabel(option)}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" disabled={busy}>
          {working ? "Creating…" : "Create invitation"}
        </Button>
      </form>
      <p className="mt-1 text-xs text-muted-foreground">{WORKSPACE_ROLE_DESCRIPTIONS[role]}</p>

      {readyInvite ? (
        <div className="mt-4 rounded-md border border-emerald-300/70 bg-emerald-50/60 p-3 text-sm dark:border-emerald-900 dark:bg-emerald-950/20">
          <p className="font-medium">Invitation link ready. Send it yourself.</p>
          <p className="mt-1 text-muted-foreground">
            OpenPlan does not email invitations. This link is shown once. If you lose it, create a
            new invitation.
          </p>
          {readyInvite.replacedEarlier ? (
            <p className="mt-1 [overflow-wrap:anywhere]">The earlier link for {readyInvite.email} no longer works.</p>
          ) : null}
          <code className="mt-2 block break-all rounded bg-background/70 px-2 py-1 text-xs">{readyInvite.url}</code>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void navigator.clipboard?.writeText(readyInvite.url).then(() => setCopied(true));
              }}
            >
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button asChild variant="outline">
              <a href={invitationMailto(readyInvite.email, readyInvite.url, workspaceName)}>Email the link</a>
            </Button>
          </div>
        </div>
      ) : null}

      {selfChangeNotice ? (
        <p className="mt-3 text-sm text-muted-foreground" role="status">
          {selfChangeNotice}
          {refreshingAccess ? " Reloading your access…" : ""}
        </p>
      ) : null}

      {error ? (
        <p className="mt-3 text-sm text-destructive [overflow-wrap:anywhere]" role="alert">
          {error}
        </p>
      ) : null}

      <div className="mt-4">
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading team…</p>
        ) : !loadedAt ? null : (
          <>
            {members.length > 0 ? (
              <ul className="divide-y divide-border/60 text-sm" aria-label="Workspace members">
                {members.map((member) => {
                  const isSelf = callerUserId !== null && member.userId === callerUserId;
                  const targetIsOwner = member.role === "owner";
                  // An admin may not touch an owner; the API refuses it too.
                  const canEditTarget = selfRole === "owner" || !targetIsOwner;
                  return (
                    <li
                      key={member.userId}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <span className="min-w-0">
                        <span className="font-medium">{member.email ?? "Unknown email"}</span>
                        {isSelf ? <span className="text-muted-foreground"> (you)</span> : null}{" "}
                        <span className="rounded bg-secondary px-1.5 py-0.5 text-xs text-muted-foreground">
                          {workspaceRoleLabel(member.role)}
                        </span>
                      </span>
                      <span className="flex items-center gap-2">
                        {canEditTarget ? (
                          <select
                            data-nothing-to-save
                            aria-label={`Role for ${member.email ?? member.userId}`}
                            value={member.role}
                            disabled={busy}
                            onChange={(e) => void changeMemberRole(member, e.target.value)}
                            className="h-8 rounded-md border border-input bg-transparent px-2 text-xs"
                          >
                            {(assignableRoles.includes(member.role)
                              ? assignableRoles
                              : [member.role, ...assignableRoles]
                            ).map((option) => (
                              <option key={option} value={option}>
                                {workspaceRoleLabel(option)}
                              </option>
                            ))}
                          </select>
                        ) : null}
                        {canEditTarget || isSelf ? (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void removeMember(member)}
                          >
                            {isSelf ? "Leave" : "Remove"}
                          </Button>
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : null}

            {pending.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">
                No pending invitations. People join after they open your link and accept.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-border/60 text-sm" aria-label="Pending invitations">
                {pending.map((invitation) => (
                  <li key={invitation.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <span className="font-medium">{invitation.email}</span>{" "}
                      <span className="text-muted-foreground">· {workspaceRoleLabel(invitation.role)}</span>
                      {invitation.expires_at ? (
                        <span className="text-muted-foreground">
                          {" "}
                          · expires {shortDate(invitation.expires_at) ?? "on an unknown date"}
                        </span>
                      ) : null}
                    </span>
                    <Button type="button" variant="outline" disabled={busy} onClick={() => void withdraw(invitation)}>
                      Withdraw
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            {recent.length > 0 ? (
              <>
                <h3 className="mt-4 text-xs font-medium text-muted-foreground">Recent invitations</h3>
                <ul className="divide-y divide-border/60 text-sm" aria-label="Recent invitations">
                  {recent.map(({ invitation, outcome }) => {
                    const when = shortDate(outcome.at);
                    return (
                      <li key={invitation.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          <span className="font-medium">{invitation.email}</span>{" "}
                          <span className="text-muted-foreground">
                            · {workspaceRoleLabel(invitation.role)} · {outcome.word}
                            {when ? ` ${when}` : ""}
                          </span>
                        </span>
                        {outcome.word !== "Joined" && !memberAddresses.has(invitation.email.trim().toLowerCase()) ? (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy}
                            onClick={() => inviteAgain(invitation)}
                          >
                            Invite again
                          </Button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : null}
          </>
        )}
      </div>
      {confirmDialog}
    </section>
  );
}
