# Planner records, 478 to 487 migrations

This packet covers 20261230000100 through 20261230000900. Use the
[hosted installation procedure](../../../../scripts/ops/hosted-install/README.md)
and the coordination record. This packet gives no authorization to install.
For an independent upgrade from 0.72.0 use the
[operator guide](../../../../openplan/docs/SELF_HOSTING.md#upgrading-to-0730).

1. Freeze the integration commit after GitHub checks. Verify the nine
   files, history format and prior 478 versions through 20261229050000.
   Take and verify a fresh database and private Storage capture. Rehearse
   on its isolated restore. Compare the rollback and installation maps.
2. Run the [precheck](prechecks/10-predecessors.sql) in kit read mode.
   Require success and zero rows. A division error indicates a failed
   prerequisite. Investigate every difference before continuing.
3. Install the nine files in timestamp order in one transaction. The
   [postcheck](postchecks.sql) runs inside both the trial and installation.
   It checks the ledger, function definitions, permissions, triggers,
   keys, initial records and plan snapshots. It expects empty new tables.
   Never rerun this particular check after the app starts writing records.
4. Verify the catalog against the trial, run the [access probes](probes/90-new-rules.sql)
   in kit probe mode and verify the catalog again. They use a random
   identity without membership and the anonymous role. They make no
   account or application writes. They cannot prove member workflows.
5. Merge, then check the actual deployment, health, migration history and
   access to project submittals, report files, measure claims, regional
   plan results, reimbursement requests, award contributions and schedules.
   Keep the isolated signed-in journeys separate from public readback.

Never replay an uncertain installation. Compare the catalog with both
trial states first. Older app instances can refuse to close awards with
recorded receipts. Keep that protection during rollback. Preserve new
records and repair forward. Existing adopted or archived plans get no
invented snapshot. Do not backfill them from current values.
