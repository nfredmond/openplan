# Planner records, 478 to 487 migrations

This packet covers 20261230000100 through 20261230000900. Use the
[hosted installation procedure](../../../../scripts/ops/hosted-install/README.md)
and the coordination record. This packet gives no authorization to install.
For an independent installation, start at the [0.73.0 upgrade](../../../../openplan/docs/SELF_HOSTING.md#upgrading-to-0730)
if the site is still on 0.72.0. Use the [0.74.0 procedure](../../../../openplan/docs/SELF_HOSTING.md#upgrading-to-0740)
once the site has the complete 478-migration history.

1. Confirm that every instance serving shared plans runs the compatible
   reader from [PR 555](https://github.com/nfredmond/openplan/pull/555)
   or a verified successor. Retire older deployments, including direct
   URLs, or stop traffic. An old reader can show an edited monitoring
   figure as an adopted target. Confirm a draft still shows current
   figures and a legacy closure discloses missing history.
   Freeze the integration commit after GitHub checks. Verify the nine
   files, history format and prior 478 versions through 20261229050000.
   Take and verify a fresh database and private Storage capture. Rehearse
   on its isolated restore. Compare the rollback and installation maps.
2. Run the [precheck](prechecks/10-predecessors.sql) in kit read mode.
   Require success and zero rows. A division error indicates a failed
   prerequisite. Investigate every difference before continuing.
3. Install the nine files in timestamp order in one transaction. The
   [postcheck](postchecks.sql) runs inside both the trial and installation.
   It checks the ledger, function definitions, permissions, triggers,
   keys, initial records and plan snapshots. It expects empty new tables
   and denies receipt entry to every application role, including direct
   calls by authenticated users. An earlier rehearsal with 133 statements
   enabled the writer. Discard that plan and repeat the full rehearsal
   with the current 132 statements.
   Never rerun this particular check after the app starts writing records.
4. Verify the catalog against the trial, run the [access probes](probes/90-new-rules.sql)
   in kit probe mode and verify the catalog again. They use a random
   identity without membership and the anonymous role. They make no
   account or application writes. They cannot prove member workflows.
5. Merge, then check the actual deployment, health, migration history and
   access to project submittals, report files, measure claims, regional
   plan results, reimbursement requests, award contributions and schedules.
   Check that the register explains its read-only deposit history and
   that the existing one-step payment remains available. Keep the
   isolated signed-in journeys separate from public readback.

Never replay an uncertain installation. Compare the catalog with both
trial states first. After adoption records exist, roll back only to a
build that reads frozen targets and their original citations. Preserve
new records. Never backfill adopted plans from current values.

## Separate window for deposit entry

This installation stops at 487. Leave entry closed. An earlier build
can count a $980 deposit and a $20 disallowance as $1,000 paid. Blocking
close-out alone still leaves a misleading register and worksheet.

- Verify the serving commit, alias, health and signed-in reads. Retire
  every older reader of invoice amounts, including deployment URLs, API
  clients, pinned browser sessions and jobs. Drain pending requests and
  exports. Check an old tab against the changed service. If an old reader
  can still read fresh figures, do not activate entry.
- On an isolated copy, verify the direct call fails at 487. Exercise the
  proposed grant with the same request in the register, worksheet, report
  and close-out. Check the $980 payment, corrections, partial receipts,
  retention, withdrawals, simultaneous saves and the older one-step flow.
- Use a separately reviewed migration and coordinated window for 487 to
  488. Take a new database and Storage capture, verify the restore, rehearse
  and run the rollback trial again. Require an empty receipt table, the
  verified function body and owner, and only the intended authenticated
  execute grant and history change. Keep direct table writes denied.
  Enable entry in the app only after installation and verification.
- Retain the 487 reader build for recovery. After an actual or uncertain
  receipt save, preserve the records and repair forward. Withdrawing a
  grant cannot make an old reader understand existing deposits.
