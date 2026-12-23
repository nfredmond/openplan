# Award payment calendar on the hosted installation, second revision

December 23, 2026 UTC. This revision changes how the operator verifies one
existing rule. It changes no migration, grants, application code or business
records. The [December 15 packet](../20261215-award-calendar/README.md) still
describes the change and its operating sequence. The
[December 16 revision](../20261216-award-calendar-hosted/README.md) still
explains the four function permissions.

## Reason for the revision

Window `20261223-01` stopped on the hosted prerequisites. The restored copy
passed all 20. Hosted passed 19. The check that failed compares the text of
nine CHECK rules. One of them, `workspaces_time_zone_shape`, reads differently
in the two databases.

| Database | Middle of the rule |
| --- | --- |
| Hosted | `(((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 64)) AND (time_zone ~ ...))` |
| Restored copy | `((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 64) AND (time_zone ~ ...))` |

The [migration](../../../../openplan/supabase/migrations/20261017000007_workspace_time_zone.sql)
says `BETWEEN 1 AND 64`. PostgreSQL keeps that pair grouped in the database
that ran the migration. A dump writes the rule out in full, and restoring it
joins the three conditions in one list. The bounds, pattern and AND operators
are the same, so both forms accept and refuse the same values. The other eight
rules read the same in both databases.

The operator's script did not stop at the failed prerequisite. It sent the
rollback-only trial, which failed the same check and rolled back. The complete
hosted catalog, 15,605 entries, was identical before and after. No installation
or hosted probe was sent. The next window must stop at the first check that
does not pass.

## Exact inputs for the next hosted window

Use the December 15 packet with these two files in place of its own. Use both
on the restored copy and on hosted. The migration SHA-256 remains
`720cb75df3c352ddf22196ccef998e73123f0bfa529d395dd2cd47cb6a443a3c`.

| Input | SHA-256 |
| --- | --- |
| [Prerequisites](prechecks/10-award-calendar.sql) | `e9e7e2b99c63d0efb1b65f620ea5fbb8990513f9b2ce8cc58faf68861ab6506c` |
| [Installation checks](postchecks.sql) | `fc3d0e2023e6de408feb1085d99f2a7005adff62f58d9b7d646c3ddff9897b7a` |

Each file accepts exactly two texts for `workspaces_time_zone_shape` and one
text for every other rule. Before building the private plan, run this
comparison from the repository root.

```sh
python -B docs/ops/hosted-install-windows/20261223-award-calendar-hosted/verify_profile.py
```

It pins the December 16 files and permits only this change to each.

## Checks run

On a network-isolated restore of the December 23 capture, both files passed
with the restored text and with the text the migration produces. Both refused
nine altered cases, a different limit, OR in place of AND, a third grouping, a
missing pattern, a changed pattern, an unvalidated rule, a missing rule, a
change to another rule and this rule's text placed on another rule. Each case
ran in a transaction that rolled back. The December 16 installation checks
refused the text the migration produces, which reproduces the stop.

These checks cover the rule comparison. The next window still needs its own
capture, restore comparison, copy rehearsal, hosted rollback-only trial and a
separate review before installation.
