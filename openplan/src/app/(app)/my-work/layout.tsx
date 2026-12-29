import { Suspense, use, type ReactNode } from "react";

import { WorkNotificationInboxPanel } from "@/components/my-work/notification-inbox";
import { applicationRemindersAreOff, loadWorkNotifications } from "@/lib/notifications/work";
import {
  CRON_JOB_SWEEP_DEADLINES,
  classifyCronFreshness,
  readCronHeartbeatAt,
} from "@/lib/notifications/cron-heartbeat";
import { getRenderUser, getRenderWorkspace } from "@/lib/workspaces/render";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { loadWorkspaceRoster, type RosterServiceClient } from "@/lib/workspaces/roster";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { loadWorkspaceReminderPreference } from "@/lib/notifications/reminder-preferences";
import { ReminderPreferencesPanel } from "@/components/my-work/reminder-preferences";

/**
 * The reminder panels, below the work queue.
 *
 * The read uses the CALLER'S client on purpose. `work_notifications`' SELECT
 * policy is `recipient_user_id = auth.uid() AND <member of the workspace>`, so
 * the database is the access control; a service-role read here would replace a
 * policy with an `.eq()` and quietly become the only thing standing between one
 * planner's reminders and another's.
 */
export default async function MyWorkLayout({ children }: { children: ReactNode }) {
  const { supabase, user } = await getRenderUser();

  // Signed out: the page below redirects to sign-in, and a reminder panel on
  // the way there would be noise. No read is attempted for nobody.
  if (!user) return children;

  const reminders = readReminders(supabase, user.id);
  return (
    <div className="grid gap-6">
      {children}
      <Suspense fallback={null}>
        <ReminderPanels reminders={reminders} />
      </Suspense>
    </div>
  );
}

async function readReminders(supabase: Awaited<ReturnType<typeof getRenderUser>>["supabase"], userId: string) {
  // Only the service role can read the sweep's heartbeat and what the database sends.
  const service = createServiceRoleClient();
  return Promise.all([
    loadWorkNotifications(supabase, userId, {
      // The roster checks this person's membership before reading anyone else.
      loadRoster: (workspaceId) => loadWorkspaceRoster(createServiceRoleClient() as unknown as RosterServiceClient, userId, workspaceId),
    }),
    getRenderWorkspace(supabase, userId).then(async ({ membership }) => ({
      membership,
      reminderPreference: membership
        ? await loadWorkspaceReminderPreference(supabase, membership.workspace_id)
        : null,
    })),
    readCronHeartbeatAt(
      service as unknown as Parameters<typeof readCronHeartbeatAt>[0],
      CRON_JOB_SWEEP_DEADLINES
    ),
    applicationRemindersAreOff(service),
  ]);
}

function ReminderPanels({ reminders }: { reminders: ReturnType<typeof readReminders> }) {
  const [inbox, { membership, reminderPreference }, heartbeat, closingRemindersOff] = use(reminders);
  return (
    <>
      <WorkNotificationInboxPanel
        inbox={inbox}
        sweepFreshness={classifyCronFreshness(heartbeat)}
        advanceDays={reminderPreference?.preference.advanceDays ?? 7}
      />
      {closingRemindersOff ? (
        <p className="module-note">Application closing reminders are off. Closing dates are in the work list above.</p>
      ) : null}
      {reminderPreference ? (
        <details data-testid="reminder-settings">
          <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">
            Reminder settings
          </summary>
          <div className="mt-3">
            <ReminderPreferencesPanel
              preference={reminderPreference.preference}
              canManage={canAccessWorkspaceAction("workspace.configure", membership?.role)}
            />
          </div>
        </details>
      ) : null}
    </>
  );
}
