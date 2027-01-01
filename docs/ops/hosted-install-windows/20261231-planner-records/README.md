# Planner records, 478 to 487 migrations

This packet covers 20261230000100 through 20261230000900. Use the
[hosted installation procedure](../../../../scripts/ops/hosted-install/README.md)
and the coordination record. This packet gives no authorization to install.

**Use the frozen integration checkout for this window.** This replaces the
merged `main` checkout and image setup in the kit's “Before you start”.
An earlier builder omits the ledger lock even with the right migrations,
postcheck hash and statement count. From the clean repository root in Git
Bash, set `FROZEN_HEAD` to the full reviewed PR head that passed GitHub
checks. Take it from the frozen review record, independently of the local
checkout. Run this in a dedicated shell before the capture and rehearsal.

```bash
KIT=scripts/ops/hosted-install
check_planner_checkout() {
  local head changes builder
  [[ "$FROZEN_HEAD" =~ ^[0-9a-f]{40}$ ]] || return 1
  head=$(git rev-parse --verify HEAD) || return 1
  [[ "$head" == "$FROZEN_HEAD" ]] || return 1
  changes=$(git status --porcelain --untracked-files=all) || return 1
  [[ -z "$changes" ]] || return 1
  builder=$(git hash-object --no-filters "$KIT/build_install.py") || return 1
  [[ "$builder" == 610fade5e90ce30d7019d7291d90c46c6532dca6 ]]
}
check_planner_kit() {
  local tagged
  check_planner_checkout || return 1
  tagged=$(MSYS_NO_PATHCONV=1 docker image inspect --format '{{.Id}}' "openplan-hosted-install:${FROZEN_HEAD:0:12}") || return 1
  [[ "$tagged" == "$KIT_IMAGE" ]]
}
check_planner_checkout || exit 1
KIT_IMAGE=$(bash "$KIT/image/build.sh" --id) || exit 1
check_planner_kit || exit 1
readonly KIT_IMAGE
export KIT_IMAGE
```

Keep the kit's other setup instructions. Record the head, builder blob and
image ID. Use that checkout for all host commands, the same image throughout
and that head for every file in the plan. The build script tests the image
by ID. The shell keeps that ID read-only and checks the tag against it.
Run `check_planner_kit || exit 1` again before steps 16, 18 and 19.
Stop if the tag changes or any check fails. On the
restored copy and before sending each hosted transaction, verify the actual
SQL has one `SHARE ROW EXCLUSIVE` lock on `supabase_migrations.schema_migrations`,
then a history hash comparison under that lock before any migration.
Require the catalog comparison and the pinned postcheck before `NOTIFY`.
Reject older outputs even when the catalog changes match.

**For Phase C, steps 14–20, use these counts and recovery rules in place
of the earlier window's examples.** Install nine files in one transaction.
Use the pinned postcheck unchanged. Do not rebase it.

- After a rollback trial on either target, require 478 history rows and
  that target's before digest. If the trial result is uncertain, read
  the catalog and stop. Require a completed trial before installation.
- If installation fails or its outcome is uncertain, keep writers stopped.
  Never replay the installation. A lost connection can leave the server
  running the transaction. Confirm it has ended before interpreting the
  full catalog. Compare it with the same target's completed trial.
  - If all keys and values match the after map with 487 history rows,
    the installation committed. Continue at step 20.
  - If they match the before map with 478 history rows, the installation
    did not commit. Stop.
  - Stop for review on any other result, including an incomplete read
    or an unresolved transaction. Counts alone cannot establish either state.

For an independent installation, start at the [0.73.0 upgrade](../../../../openplan/docs/SELF_HOSTING.md#upgrading-to-0730)
if the site is still on 0.72.0. Use the [0.74.0 procedure](../../../../openplan/docs/SELF_HOSTING.md#upgrading-to-0740)
once the site has the complete 478-migration history.

## Release identity

Preserve prior evidence. Rebuild plans, transactions, maps, trial results,
pins and installation hashes even for the same 133 migration statements.
The earlier postcheck did not verify the writer's table and helper rights.
Rehearse again on an isolated populated restore before opening a window.

| Migration set | Statements in the nine files | SHA-256 of all 487 migration inputs |
| --- | ---: | --- |
| 0.74.0 with sequence access revoked and receipt entry closed | 133 | `230c62f7e1d74d903e9cf9bb8fb8a32b71ac95672a5f1b267e74975999d3b825` |
| Obsolete plan without the sequence denial | 132 | `ad4e9d91fd7ecfb426b8c9ed6bbbf1b69190c562c1c54850e7dc8bb779f8a75c` |
| Invalid rehearsal with receipt entry open | 133 | `e3d3017fa8bec9480e972c47775e6a6ed972c159bd123e47a4883b26060b3ba6` |

The digest covers each ordered filename, a zero byte and the binary SHA-256
of its contents. The same calculation for just the nine new files gives
`80bf3eb2b5665aef7d0b1368e3f1df00b4fd96ad18c19a2b98f89f32bb297418`.
Set `postchecks` in the plan to a byte-for-byte copy of [postchecks.sql](postchecks.sql).
Require `postchecksSha256` of
`b48ec39a6213d511cf47e1b8f4f4248c17fc5ff4f90abec5071d90ff59c61e44`
and 144 statement checks in the bundle. These cover 133 migration statements,
nine history inserts, the catalog comparison and one postcheck.

## Installation and readback

1. Confirm that every instance serving shared plans runs the compatible
   reader from [PR 555](https://github.com/nfredmond/openplan/pull/555)
   or a verified successor. Retire older deployments, including direct
   URLs, or stop traffic. An old reader can show an edited monitoring
   figure as an adopted target. Confirm a draft still shows current
   figures and a legacy closure discloses missing history.
   Freeze the integration commit after GitHub checks. Verify the nine
   files, history format and prior 478 versions through 20261229050000.
   Stop writers, including jobs and direct API clients, through readback.
   Take and verify a fresh database and private Storage capture. On its
   isolated restore, confirm that a retained service role grant on the
   sequence aborts the upgrade at 478. Rehearse the exact release on a
   clean restore. Compare the rollback and installation maps.
2. Run the [precheck](prechecks/10-predecessors.sql) in kit read mode.
   Require success and zero rows. A division error indicates a failed
   prerequisite. Investigate every difference before continuing.
3. Run the rollback trial before installation. Both transactions lock the
   migration ledger and recheck its contents before the nine files run.
   After the history and catalog checks, the postcheck verifies functions,
   permissions, triggers, keys, empty new tables and plan snapshots before
   schema notification. A failure aborts the transaction. Receipt entry
   stays closed to all application roles.
4. Verify the catalog against the trial. Before writes resume, repeat the
   full postcheck in kit probe mode on a separate copy with a final
   `ROLLBACK;` appended. Keep the pinned original unchanged. After any
   application writes, the empty-table checks no longer apply.
   Run the [access probes](probes/90-new-rules.sql)
   in kit probe mode and verify the catalog again. They use a random
   identity without membership and the anonymous role. They make no
   account or application writes. They cannot prove member workflows.
5. Merge, then check the actual deployment, health, migration history and
   access to project submittals, report files, measure claims, regional
   plan results, reimbursement requests, award contributions and schedules.
   Check that the register explains its read-only deposit history and
   that the existing one-step payment remains available. Keep the
   isolated signed-in journeys separate from public readback.

Only `postgres` may hold rights on `public.request_cost_links_sequence_seq`.
The postcheck verifies the always-generated bigint identity, its internal
dependency, the table and writer owners, all three owner rights and the
absence of effective access for `anon`, `authenticated` and `service_role`.
Review memberships that allow switching roles separately. Do not advance
or reset the counter to check access. The owner must also be able to read
and insert on all eight record tables, delete report deliveries when a
report is removed and execute the helpers called by the definers. On the
isolated restore, verify two authenticated edits to the same request and
check both entries in the cost history.

After adoption records exist, roll back only to a build that reads
frozen targets and their original citations. Preserve new records.
Never backfill adopted plans from current values.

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
