"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { useWorkspaceSwitchWarning } from "@/components/workspaces/workspace-switcher";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import type { WorkNotificationInbox } from "@/lib/notifications/work";
import { REMINDER_KIND_LABELS } from "@/lib/notifications/reminder-kinds";
import type { CronFreshness } from "@/lib/notifications/cron-heartbeat";
import { workspaceCalendarNotice } from "@/lib/time/workspace-calendar";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { OperatorDetail } from "@/components/ui/read-failure-notice";
import { chooseWorkspace } from "@/lib/workspaces/page-workspace";

/**
 * THE REMINDER PANEL — what the daily check told you, and when.
 *
 * WHY IT SITS ABOVE THE QUEUE RATHER THAN INSIDE IT. The queue below is the
 * live state of the world: every dated record, re-read on every page load. This
 * panel is a RECORD OF BEING TOLD — one row per thing the 13:00 UTC sweep
 * flagged for you, which is a different fact and the only one that survives you
 * closing the tab. Merging them would lose the distinction that makes a
 * reminder worth having.
 *
 * IT DISAPPEARS WHEN IT HAS NOTHING TO SAY. No "0 reminders" panel: an empty
 * inbox on a page that already lists your deadlines is furniture. It renders
 * for exactly two reasons — there are unread reminders, or the read failed and
 * that has to be disclosed.
 *
 * A FAILED READ IS NOT AN EMPTY INBOX, and a deployment behind the migration is
 * neither. Three distinct sentences, because "you have no reminders", "we could
 * not check" and "this deployment has not run 20260811000007 yet" send a
 * planner to three different places.
 */

export type NotificationInboxProps = {
  inbox: WorkNotificationInbox;
  /**
   * Whether the deadline sweep is ACTUALLY running, from its recorded heartbeat
   * — not inferred from a secret being set. `never` (it has not run, and may not
   * be scheduled at all) and `stale` (it ran once but not lately, so the
   * schedule has likely stopped) both mean an empty panel would lie by reading
   * as "nothing is due"; only `healthy` lets the empty panel stay silent.
   */
  sweepFreshness: CronFreshness;
  advanceDays?: number;
};

export function WorkNotificationInboxPanel({ inbox, sweepFreshness, advanceDays = 7 }: NotificationInboxProps) {
  const { canSwitch, confirmDialog } = useWorkspaceSwitchWarning();
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [afterRead, setAfterRead] = useState<{ id: string; index: number } | null>(null);
  const restore = useRef(false);
  useEffect(() => {
    if (!restore.current || !afterRead || !inbox.ok || inbox.rows.some(row => row.id === afterRead.id)) return;
    restore.current = false;
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>("[data-mark-read]");
    (buttons?.[Math.min(afterRead.index, buttons.length - 1)] ?? heading.current)?.focus();
  }, [inbox, afterRead]);

  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  async function openRecord(workspaceId: string, href: string, key: string) {
    if (!(await canSwitch())) return;
    setBusy(key);
    setFailure(null);
    try {
      await chooseWorkspace(workspaceId);
      router.push(href);
      router.refresh();
    } catch {
      setFailure("The workspace could not be opened. Reload and try again.");
    } finally {
      setBusy(null);
    }
  }

  async function markRead(payload: { notificationId: string } | { notificationIds: string[] }, key: string) {
    setBusy(key);
    setFailure(null);
    try {
      const response = await fetch("/api/work-notifications/read", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        // The route already distinguishes "not yours / no longer there" (404)
        // from "the database refused" (500). Neither is reported as success,
        // and neither leaves the row looking cleared when it is not.
        const detail = (await response.json().catch(() => null)) as { error?: string } | null;
        setFailure(
          detail?.error ??
            "That reminder could not be marked read. It is still in your list, which is the honest state."
        );
        return;
      }
      if (inbox.ok) {
        const index = inbox.rows.findIndex(row => row.id === key);
        restore.current = true;
        setAfterRead({ id: index < 0 ? inbox.rows[0].id : key, index: Math.max(0, index) });
      }
      router.refresh();
    } catch {
      setFailure("The request did not reach OpenPlan, so nothing was marked read.");
    } finally {
      setBusy(null);
    }
  }

  if (!inbox.ok) {
    return (
      <article className="module-section-surface">
        <h2 className="module-section-title">Reminders</h2>
        {/* Two facts, two registers: the planner learns what this panel is and
            is not saying, and the migration number or the database's own words
            wait underneath for whoever can act on them. */}
        <div className="module-alert" role="status">
          {inbox.pending ? (
            <>
              <p>
                Reminders cannot be listed on this copy of OpenPlan yet. That part of the database
                is not set up. Whoever installed OpenPlan for your agency can finish the setup, and
                then this panel will fill in.
              </p>
              <OperatorDetail>
                <p>
                  Migration 20260811000007 adds the table these reminders are read from. Apply the
                  pending migrations and reload.
                </p>
              </OperatorDetail>
            </>
          ) : (
            <>
              <p>
                Your reminders could not be read, so this panel is unavailable rather than empty.
                It does not mean nothing is due. Reload, and if it persists ask whoever runs this
                OpenPlan to look at the detail below.
              </p>
              <OperatorDetail>
                <p className="break-words font-mono">The database said: {inbox.message}</p>
              </OperatorDetail>
            </>
          )}
        </div>
      </article>
    );
  }

  const neverRan = sweepFreshness === "never";
  const warning = neverRan
    ? "It looks like daily deadline reminders are not running. Ask whoever runs OpenPlan to check the schedule."
    : "Daily deadline reminders have not run recently. Ask whoever runs OpenPlan to check the schedule.";

  if (inbox.rows.length === 0 && !inbox.truncated) {
    // Only a HEALTHY sweep may leave the panel silent when there is nothing due
    // — that is the one state where an empty panel is honest. A sweep that has
    // never run, or has gone quiet, must say so rather than imply "nothing is
    // due"; both keyed on the recorded heartbeat, never on a secret's presence.
    if (sweepFreshness === "healthy") return afterRead ? (
      <h2 ref={heading} tabIndex={-1} className="module-section-title">Reminders (0)</h2>
    ) : null;
    return (
      <article className="module-section-surface">
        <h2 ref={heading} tabIndex={-1} className="module-section-title">Reminders</h2>
        {/* What is off and who can turn it on, in the planner's sentence. The
            schedule to add is the operator's business and stays folded away. */}
        <div className="module-note">
          <p>{warning} Check the work list above for deadlines.</p>
          <OperatorDetail>
            <p>
              {neverRan
                ? "The daily sweep has never recorded a run. On Vercel this cron is automatic; on any other host you must schedule "
                : "The daily sweep last recorded a run more than two days ago, so its scheduler may have stopped. Confirm your scheduler is still calling "}
              <code>/api/cron/sweep-deadlines</code> daily with{" "}
              <code>Authorization: Bearer $CRON_SECRET</code>. See SELF_HOSTING.md.
            </p>
          </OperatorDetail>
        </div>
      </article>
    );
  }

  // Said once above the list. Rows are stamped only when they do not all share one calendar state.
  const utcNotice = (row: (typeof inbox.rows)[number]) =>
    row.calendar === null || row.calendar?.source === "utc_fallback" ? workspaceCalendarNotice(row.calendar) : null;
  const utcNotices = new Set(inbox.rows.map(utcNotice));
  const stampUtcRows = utcNotices.size > 1;

  return (
    <article className="module-section-surface">
      {confirmDialog}
      <div className="module-section-header">
        <h2 ref={heading} tabIndex={-1} className="module-section-title">
          Reminders ({inbox.rows.length}
          {inbox.truncated ? "+" : ""})
        </h2>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy !== null}
          onClick={() => markRead({ notificationIds: inbox.rows.map(row => row.id) }, "all")}
        >
          {busy === "all" ? "Marking…" : "Mark shown read"}
        </Button>
      </div>
      {sweepFreshness !== "healthy" ? (
        <div className="module-alert" role="status" data-testid="scheduler-health-warning">
          {warning} Reminders below may be out of date.
        </div>
      ) : null}
      <p className="module-note">
        Deadline reminders arrive after the daily check for work due within {advanceDays} {advanceDays === 1 ? "day" : "days"} and overdue work.
        Recorded grant deadline changes arrive when an edit is saved, including cleared dates.
        Marking a notice read removes it from here; it does not change the record itself.
      </p>
      {inbox.truncated ? (
        <p className="module-note">
          {inbox.rows.length > 0 ? `Showing the ${inbox.rows.length} newest. ` : ""}
          There are more unread notices than this panel lists.
        </p>
      ) : null}
      {failure ? (
        <p className="module-alert" role="alert">
          {failure}
        </p>
      ) : null}
      {[...utcNotices].map((notice) => (notice ? <p key={notice} className="module-note">{notice}</p> : null))}
      <div ref={list} className="module-record-list">
        {inbox.rows.map((row) => (
          <div key={row.id} className="module-record-row">
            <div className="module-record-main">
              <div className="module-record-head">
                <span className="module-record-title">{row.title}</span>
                <StatusBadge tone="info">{REMINDER_KIND_LABELS[row.kind] ?? "Reminder"}</StatusBadge>
                <span className="module-record-stamp">
                  {row.kind === "grant_deadline_changed"
                    ? `Recorded ${formatWorkDeadlineDate(row.createdAt, row.calendar?.timeZone) ?? "date unavailable"}`
                    : formatWorkDeadlineDate(row.dueOn, row.calendar?.timeZone) ?? row.dueOn}
                  {stampUtcRows && utcNotice(row) ? " (UTC)" : null}
                </span>
              </div>
              <p className="module-record-summary">{row.body}</p>
            </div>
            <div className="module-record-actions">
              {row.opportunity || row.record ? (
                <Button type="button" variant="outline" size="sm" disabled={busy !== null}
                  onClick={() => {
                    if (row.record) return openRecord(row.record.workspaceId, row.record.href, row.id);
                    if (!row.opportunity) return;
                    const id = encodeURIComponent(row.opportunity.id);
                    return openRecord(row.opportunity.workspaceId, `/grants?focusOpportunityId=${id}#funding-opportunity-${id}`, row.id);
                  }}>
                  Open {row.record?.label ?? "opportunity"}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy !== null}
                aria-label={`Mark read for ${row.title}, ${REMINDER_KIND_LABELS[row.kind] ?? "Reminder"}`}
                data-mark-read
                onClick={() => markRead({ notificationId: row.id }, row.id)}
              >
                {busy === row.id ? "Marking…" : "Mark read"}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </article>
  );
}
