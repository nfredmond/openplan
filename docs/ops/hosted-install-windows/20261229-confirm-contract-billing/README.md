# Check the confirmed invoice inside the billing transaction

Install `20261229050000_confirm_contract_billing.sql` after the December 29
reminder change and before deploying the new invoice form. Its SHA-256 is
`98f464a4ddab3ef837c7880aed2a5865696024c976f1e89c1bf8c3fcd263eb9c`.
The file has no transaction wrapper. Use `selfWrapped: false` in the
[installation plan](../../../../scripts/ops/hosted-install/README.md).

1. Run the [read-only check](prechecks/10-writer.sql). Expect `billing writer|1`.
   Stop if the prior function body, execution rights or search path differ.
2. Run the [postcheck](postchecks.sql) inside the installation transaction.
   A failure rolls back the whole window. The migration replaces one function.
   It leaves existing invoices, entries and time records unchanged.
3. After deployment, check access to contract billing. In an isolated test
   workspace, correct an approved entry after another tab has opened the
   invoice. Saving the old review must return a conflict and leave the entry
   unbilled. Refresh the amount and confirm it to create one draft.

The writer checks the baseline, entry versions and gross amount while holding
the workspace lock. Older clients that omit the review can still save under
the previous rules. Replace them promptly. If a problem surfaces after commit,
pause new billing and correct it with a follow-up migration. Reverting the
writer would remove the check from clients already relying on it.
