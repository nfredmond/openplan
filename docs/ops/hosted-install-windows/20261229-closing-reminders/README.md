# Turn on application closing reminders

December 29, 2026. `20261229040000_application_closing_reminders.sql` drops the old
four-column key on `work_notifications` and makes `work_notification_kind_activation()`
return true. No reminder row changes. SHA-256
`367f8e73b6338b5d009e7e02d840114359ffc1a53b437997f93a86fc63dc7914`.

The file has its own `BEGIN;` and `COMMIT;`, so set `selfWrapped` to true in the
[window plan](../../../../scripts/ops/hosted-install/README.md). Any app since October 18
works with it installed. An older app writes with the dropped key and must not run again.

It takes ACCESS EXCLUSIVE on `work_notifications` until commit. With 50,000 reminders in a
private database it held the lock for 8 to 10 ms before the commit, which took about 7 ms.
Avoid 13:00 UTC, when the daily check runs.

| File here | Use |
| --- | --- |
| [prechecks/10-first-run.sql](prechecks/10-first-run.sql) | Read only. Counts the reminders and emails the first daily check could add. Run it within 24 hours before that check. |
| [postchecks.sql](postchecks.sql) | Run in the installation transaction. |
| [undo.sql](undo.sql) | Turns the reminders off again as a new migration. Stored reminders stay. |

## The first daily check

It reminds the person who recorded each pursued call that closes within the workspace's
reminder window, and each pursued call that has already closed, however long ago. When an
award's two dates fall on one day, it also adds the one the old key held back.

It can send email. Each person with a new reminder gets one digest per workspace when
`RESEND_API_KEY` is set and the workspace's email digest is on, which is the default. Without
the key the digest is stored as skipped and is not sent later. The next check repeats nothing.
