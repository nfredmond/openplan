# Award reviews, invitations, submittals and Title VI

December 29, 2026. Install these four files in ascending order. They have no SQL dependency on the same-workspace changes or on the [private comment window](../20261229-private-comment-codes/README.md). The hosted installer requires increasing versions across windows. Include 00800 between 00700 and 00900 in a combined plan only after [both comment readers](../20261229-private-comment-codes/README.md) are live. Otherwise stop at 00700, deploy them, then continue. Include both sets of postchecks in that plan.

Take a fresh database and Storage capture and follow the [hosted procedure](../../../../scripts/ops/hosted-install/README.md). Run [counts](prechecks/10-counts.sql) read-only. A nonzero count needs no repair during installation. Run [postchecks](postchecks.sql) in the installation transaction. Verify the migration history, health and the routes after cutover.

| Version | Change | Public table locks | Private elapsed time |
| --- | --- | --- | --- |
| 20261229000600 | Preserve numbers in award review JSON | None observed | 30 to 86 ms |
| 20261229000700 | Limit invitation reads | Access exclusive on workspace_invitations, access share on workspace_members | 17 to 19 ms |
| 20261229000900 | Validate submittal awards and prevent moves that break links | Share row exclusive on project_submittals, projects and funding_awards | 25 to 41 ms |
| 20261229001000 | Name each Title VI threshold measure | Access exclusive on title_vi_policies | 19 to 55 ms |

These are rounded bounds from two private schema copies, one with the five same-workspace migrations. Each time covers a file through its lock inspection and commit. A combined install holds locks through the last postcheck and commit. Use the three-second lock timeout. Access exclusive blocks reads and writes. Share row exclusive blocks writers. No change rewrites existing rows or scans them under the installation lock.

## What to verify

- In Grants, review and save award conditions with several reimbursement requests. A preview made before installation may need a fresh review. The database now returns safe whole numbers without decimal scale and other numbers as exact strings. A digest of the original state distinguishes changes in type. A stale source, outcome or amount still fails. Existing revisions keep their original payloads and hashes. Retrying a saved key still returns its receipt. A copy without this migration can still refuse unchanged reviews.
- Only owners and admins can list invitation history. The signed-in list uses ten explicit fields. Issuance, token lookup, acceptance, decline and revocation use the service role. Older databases still allow members to read invitations and token fields directly.
- Save a submittal under an award on its own project. The existing embed remains unambiguous. The database rechecks the project and workspace when a link changes, including direct writes. Earlier mismatches stay editable in unrelated fields. A lagging copy has only the route checks for ordinary records. The original foreign key still prevents deleting a referenced award. In private tests, deleting the entire workspace with a linked award also hit that original foreign key on the baseline. Unlinking first allowed deletion. No cascade or history restrictions changed.
- In Data Hub, record each threshold as relative percent or percentage points. The two nullable fields let one adoption use both. Constraints check new writes without validating old rows under lock. Earlier policies keep the relative comparison with a reminder to confirm the unit. A copy without the fields can save relative values without a unit. It refuses points before superseding the current record. Download the comparison and check the units and unsupported measures in the CSV.

## Undo

Prefer rolling back the installation transaction. [Undo](undo.sql) is for a failed cutover before use, after confirming the previous function and grants match the rehearsal. It refuses to remove a recorded measure. It restores the previous invitation exposure and the earlier award defect. Remove only the four matching history entries in the same transaction. After use, retain the records and repair forward.

The live checks are in `openplan/src/test/award-condition-handoff-rls.test.ts` and `openplan/src/test/permission-integrity-rls.test.ts`. The award fixture uses synthetic storage metadata. It does not verify uploaded bytes.
