# Award payment calendar on the hosted installation

December 16, 2026 UTC. This revision changes how the operator verifies four
existing permissions. It changes no grants, migration, application code or
business records. The [December 15 packet](../20261215-award-calendar/README.md)
still describes the independently installed database used in the first rehearsal.

## Reason for a separate check

The operator stopped the first December 16 preparation before a hosted
rollback trial or installation. At history 461, the network-isolated restore
passed 19 of the 20 prerequisites. The check for direct and inherited function
execution rights found four differences. All 13 relevant predecessor function
records on that copy matched the source catalog collected with the capture.

Each of these trigger functions had a direct EXECUTE grant to its owner,
`postgres`, and to `service_role`. The original synthetic installation had
only the owner grant. Both profiles exclude PUBLIC, anonymous and authenticated
execution, grant options and extra grantees on these four functions.

- `public.guard_handoff_award()`
- `public.guard_handoff_invoice()`
- `public.handoff_statement_lock()`
- `public.workspaces_require_iana_time_zone()`

The [handoff migration](../../../../openplan/supabase/migrations/20261018000003_award_condition_handoff.sql)
and [workspace time zone migration](../../../../openplan/supabase/migrations/20261017000007_workspace_time_zone.sql)
revoke access for PUBLIC, anon and authenticated on these functions. Neither
revokes the service role there. The migration text alone cannot establish
which default grants were in force when a database created the functions.
The observed permissions establish a prerequisite for this installation only.

## Exact inputs for the next hosted window

Use the December 15 packet and its full operating sequence with exactly two
file substitutions, [the prerequisites](prechecks/10-award-calendar.sql)
and [the installation checks](postchecks.sql). Use both files together on
the restored copy and hosted target. Use the original plan template, traffic
screen, rollback probe and empty catalog difference list. Keep the original
migration SHA-256 `720cb75df3c352ddf22196ccef998e73123f0bfa529d395dd2cd47cb6a443a3c`.

Before building the private plan, run this read-only comparison from the
repository root.

```sh
python -B docs/ops/hosted-install-windows/20261216-award-calendar-hosted/verify_profile.py
```

The comparison pins the original SQL and permits only the four named
`service_execute` fields to change from false to true in each file.
It prints the SHA-256 of each verified hosted file.

| Input | Hosted SHA-256 |
| --- | --- |
| Prerequisites | `e0bc835207bd9d95792289404c82c964caddf6831d88de76b3c37d38a52b8028` |
| Installation checks | `411a66142b5e17b1ab3490a90ac2ce2386751e1af0e559f62e71322071905c08` |

Select the profile before execution. A mismatch stops the window. Do not try
another profile, adjust grants to match a test or reuse the stopped window.
The precheck must return 20 passing rows. The installation must leave the
four functions unchanged and produce the original six catalog changes only.

## Evidence limits

The offline comparison accepted both input pairs read in two ways and
rejected 86 altered cases. Faults included missing or duplicated rows,
changed service and authenticated flags, grant-option checks, function
metadata, unexpected bytes and matching edits to both inputs.
This check establishes file identity only. Require synthetic rehearsals for
both profiles, independent review, a new protected window, a fresh encrypted
capture and restore comparison, and a separate review after the hosted
rollback trial. Keep the private capture, readbacks and populated plans
outside Git. The prior preparation supplies no installation or release approval.
