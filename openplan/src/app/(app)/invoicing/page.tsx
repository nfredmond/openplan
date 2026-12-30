import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { navLabel } from "@/components/nav/nav-registry";
import { PageHeader } from "@/components/ui/page-header";
import { StateBlock } from "@/components/ui/state-block";
import { RecordWorkspaceGate } from "@/components/workspaces/record-workspace-gate";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { canAccessWorkspaceAction, isReadOnlyWorkspaceRole, workspaceRoleLabel } from "@/lib/auth/role-matrix";
import { getRenderUser } from "@/lib/workspaces/render";
import {
  CURRENT_WORKSPACE_MEMBERSHIP_SELECT,
  selectActiveWorkspace,
  resolveWorkspaceMembershipSelection,
  type WorkspaceMembershipRow,
  unwrapWorkspaceRecord,
} from "@/lib/workspaces/current";
import { InvoicingCashStrip } from "./_components/invoicing-cash-strip";
import {
  buildInvoicingDirectionHref,
  formatWorkspaceIdSnippet,
  insetClass,
  normalizeInvoicingDirection,
  noticeClass,
  panelClass,
  type InvoicingDirection,
} from "./_components/invoicing-page-helpers";
import { ReceivablesLane } from "./_components/receivables-lane";
import { ReimbursementLane } from "./_components/reimbursement-lane";
import { moduleMetadata } from "@/lib/ui/page-title";

export const metadata = moduleMetadata("Invoices & reimbursements");

const DIRECTION_TABS: Array<{ value: InvoicingDirection; label: string }> = [
  { value: "reimbursement", label: "Funder reimbursements" },
  { value: "receivables", label: "Client receivables" },
];

const DIRECTION_DESCRIPTIONS: Record<InvoicingDirection, string> = {
  reimbursement:
    "Requests this agency sends its funders, from draft to paid.",
  receivables:
    "Invoices this workspace sends its clients, from draft to paid.",
};

/** Explain register access in both invoicing directions. */
const ACCESS_NOTE =
  "Only workspace owners and administrators can add or change these records.";

export default async function InvoicingPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolvedParams = (await searchParams) ?? {};
  const requestedWorkspaceId = typeof resolvedParams.workspaceId === "string" ? resolvedParams.workspaceId : null;
  const direction = normalizeInvoicingDirection(resolvedParams.direction);

  const { supabase, user } = await getRenderUser();

  if (!user) {
    redirect("/sign-in");
  }

  const membershipsResult = await supabase
    .from("workspace_members")
    .select(CURRENT_WORKSPACE_MEMBERSHIP_SELECT)
    .eq("user_id", user.id);

  // A membership read that FAILED must never become "no workspace membership
  // was found for this account". That sentence is a claim about the world, and
  // on this module the world it describes is grant reimbursement — money this
  // agency has claimed from its funder. "Could not be read" and "not recorded"
  // are different facts, and only the read itself knows which one happened.
  // This is an internal page, so the database's own message is shown: the
  // person looking at it is the person who can act on it.
  if (membershipsResult.error) {
    return (
      <section className="space-y-6">
        <header className="space-y-2">
          <p className="text-xs font-semibold text-muted-foreground">Invoices &amp; reimbursements</p>
          <h1 className="text-3xl font-semibold tracking-tight">Invoice register unavailable</h1>
        </header>
        <StateBlock
          tone="danger"
          title="Workspace membership unavailable"
          description={`The invoice register is workspace-scoped, so nothing below it could be loaded. This is a failed read, not a finding that you have no workspace and not a finding that this workspace has no invoices. Reload, and if it persists give an operator this message: ${
            membershipsResult.error.message ?? "no message reported"
          }`}
        />
      </section>
    );
  }

  // No workspace in the address means the one the header shows (October 10,
  // 2026). This page used to stop every multi-workspace planner at a
  // "Choose a workspace" screen even though the header already named their
  // current workspace; the register now opens on that one and names it.
  // An explicit ?workspaceId still wins, and an invalid one still stops.
  const memberships = (membershipsResult.data ?? []) as WorkspaceMembershipRow[];
  const currentWorkspaceId =
    requestedWorkspaceId || memberships.length < 2
      ? null
      : (await selectActiveWorkspace(memberships)).membership?.workspace_id ?? null;
  const selection = resolveWorkspaceMembershipSelection(memberships, {
    requestedWorkspaceId: requestedWorkspaceId ?? currentWorkspaceId,
    requireExplicitSelectionForMultiWorkspace: true,
  });

  if (!selection.memberships.length) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="Invoices & reimbursements"
        title="Invoice workspace required"
        description="Reimbursement invoices are workspace records. You are signed in, but no workspace membership was found for this account, so there is no invoice register to show yet."
        primaryHref="/projects"
        primaryLabel="Create or open project workspace"
      />
    );
  }

  if (selection.invalidWorkspaceId || selection.requiresExplicitSelection || !selection.membership || !selection.workspace) {
    return (
      <section className="space-y-6">
        <header className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px] xl:items-end">
          <div className="space-y-2">
            <p className="text-xs font-semibold text-muted-foreground">Invoices &amp; reimbursements</p>
            <h1 className="text-3xl font-semibold tracking-tight">Invoice workspace</h1>
            <p className="text-sm text-muted-foreground sm:text-base">
              Invoice registers are workspace-specific. This account has access to multiple workspaces, so pick the one whose reimbursement invoices you want to review.
            </p>
          </div>
          <div className={`${insetClass()} px-4 py-4 text-sm text-muted-foreground`}>
            Each workspace keeps its own invoices, awards, and retention. Open the right one so your review lands in the right place.
          </div>
        </header>

        {selection.invalidWorkspaceId ? (
          <article className={noticeClass("warning")}>
            The requested workspace was not found for this account. Choose one of your accessible workspaces below.
          </article>
        ) : null}

        <article className={panelClass()}>
          <div className="border-b border-border/60 pb-4">
            <h2 className="text-lg font-semibold tracking-tight">Available workspaces</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Opening the right workspace prevents reviewing or relinking invoices against the wrong ledger.
            </p>
          </div>

          <ul className="mt-4 space-y-3">
            {selection.memberships.map((membershipOption) => {
              const workspaceOption = unwrapWorkspaceRecord(membershipOption.workspaces);
              return (
                <li key={membershipOption.workspace_id} className="grid gap-3 border border-border/60 bg-background/70 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold tracking-tight text-foreground [overflow-wrap:anywhere]">{workspaceOption?.name ?? "Workspace"}</h3>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Workspace ID {formatWorkspaceIdSnippet(membershipOption.workspace_id)} · Role {workspaceRoleLabel(membershipOption.role)}
                    </p>
                  </div>

                  <Link
                    href={`/invoicing?workspaceId=${membershipOption.workspace_id}`}
                    className="text-sm font-semibold text-foreground transition hover:text-primary"
                  >
                    Open invoicing
                  </Link>
                </li>
              );
            })}
          </ul>
        </article>
      </section>
    );
  }

  const membership = selection.membership;
  const workspaceId = membership.workspace_id;
  const canWriteInvoices = canAccessWorkspaceAction("invoices.write", membership.role);

  return (
    <RecordWorkspaceGate workspaceId={workspaceId}>
      <section className="space-y-6">
        <PageHeader title={navLabel("/invoicing")} description={DIRECTION_DESCRIPTIONS[direction]}>
          <p className="text-sm text-muted-foreground">
            Showing <strong className="font-semibold text-foreground">{selection.workspace.name ?? formatWorkspaceIdSnippet(workspaceId)}</strong>.
            Your role: <strong className="font-semibold text-foreground">{workspaceRoleLabel(membership.role)}</strong>. {ACCESS_NOTE} {direction==="receivables" && "Invoice balances depend on your contract access."}
          </p>
        </PageHeader>

        {/* The strip reads every client contract, so it may not hold back the register. */}
        <Suspense
          fallback={
            <div role="status" className={`${insetClass()} flex min-h-32 items-center px-4 py-4 text-sm text-muted-foreground`}>
              Loading balances…
            </div>
          }
        >
          <InvoicingCashStrip workspaceId={workspaceId} />
        </Suspense>

        <nav aria-label="Invoicing direction" className="flex flex-wrap items-center gap-2 border-b border-border/60 pb-3">
          {DIRECTION_TABS.map((tab) => {
            const active = direction === tab.value;
            return (
              <Link
                key={tab.value}
                href={buildInvoicingDirectionHref(resolvedParams, tab.value)}
                aria-current={active ? "page" : undefined}
                className={active ? "openplan-inline-label" : "openplan-inline-label openplan-inline-label-muted"}
              >
                {tab.label}
              </Link>
            );
          })}
        </nav>

        {direction === "receivables" ? (
          <ReceivablesLane workspaceId={workspaceId} canWriteInvoices={canWriteInvoices} canOpenContracts={!isReadOnlyWorkspaceRole(membership.role)} />
        ) : (
          <ReimbursementLane owner={user.id} workspaceId={workspaceId} canWriteInvoices={canWriteInvoices} resolvedParams={resolvedParams} />
        )}
      </section>
    </RecordWorkspaceGate>
  );
}
