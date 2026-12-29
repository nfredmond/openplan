# Workspace links, program edits and budget clears

December 29, 2026. For the links listed in
[prechecks/10-old-links.sql](prechecks/10-old-links.sql), the first three migrations
make the database refuse a link from a record in one workspace to a record in
another, for every writer. They add three functions and 49 triggers. They change
no table, policy or stored row. Other links are not covered. One is known to
accept a project in another workspace, before and after these files:
`aerial_missions.project_id`. It is left for a later migration.
Code already on `main` works with them installed, except on records whose stored
links already break the rule. See [Old links](#old-links) before installing.

| Migration | Tables locked | Time held |
| --- | --- | --- |
| `20261229000100_model_links_same_workspace.sql` | 3 | 9 to 21 ms |
| `20261229000200_record_links_same_workspace.sql` | 24 | 18 to 35 ms |
| `20261229000300_linked_records_keep_workspace.sql` | 22, of which 12 are new | 23 to 25 ms |

The first three times come from an empty private copy. The files read no table rows, so the
size of the hosted tables does not change them. Each lock is SHARE ROW
EXCLUSIVE, which lets reads continue and makes writes wait. The kit's dry run and
installation set a lock timeout of one second. A write that holds one of these
tables for longer stops the installation, and everything rolls back.

The fourth migration, `20261229000400_change_program_links.sql`, adds an
authenticated caller function. It took 2 to 14 ms in three private trials,
with no lock on an application table. A save locks one program row for update
until commit. Additions and removals count together. A program over 500 links
can shrink or swap links. The limit applies to saves through this function.
Older clients can still write directly. If the function is missing, the app
uses its previous recount and undo steps, which can refuse both concurrent saves.

The function locks the program and then its links. A direct link delete locks the
link and then the program, so a large save can deadlock with one while the old app
is still running. PostgreSQL rolls one of them back whole. The new app saves again
once, then says nothing was changed.

The fifth migration, `20261229000500_clear_project_budget.sql`, adds a
table, `project_budget_clears`, that names the decisions which cleared a budget,
and an authenticated caller function. `project_decisions` keeps its columns:
stored checksums and the decision link API cover its whole row, so a new column
would report saved links and contract records as changed. The foreign key takes
SHARE ROW EXCLUSIVE on `project_decisions` until commit, so reads continue and
writes wait. Three private trials took 23 to 48 ms each. The measurements for
individual files cover the transaction through the lock check before commit.
In a combined installation all locks last through the final commit, including
time spent on later files and the postchecks.

A clear updates the project only if its workspace and exact budget still
match. It inserts an approved decision and its `project_budget_clears` row as the
caller in the same transaction. The first two writes keep their existing row
policies. The new table takes a row only from a writer, for their own approved
decision on a project with no budget. No one can edit or delete a row through
the API. Older app versions can still save clears without one, and the new app
finds those by their generated wording. Without the migration, it uses the old
two writes and attempts to restore the budget if the decision fails.

Install the files in order. The second and third use functions from the first.
These are the SHA-256 values of the files tested here.

| Migration | SHA-256 |
| --- | --- |
| `20261229000100` | `9ac6180a1cbbe40e85941890f3b8a5c7d49e66bbf166bf54f0792dc9c7111e1b` |
| `20261229000200` | `aef3c1d861f37ea3c4f14476bca40b8f3d1a32acc9b80d845723c4defad439ae` |
| `20261229000300` | `a29572debf1d38171cc1b1ba28dab43a487d71983bde02b3d0607cd9943ceaab` |
| `20261229000400` | `0326b772d1bb26f5f55f5155b5c60804d1a7acd645be118344b3f8cedc12ada3` |
| `20261229000500` | `746308f2c5e29a7177370d689f4a4890ce8d368be90580fcedddafec3d73bc81` |

| File here | Use |
| --- | --- |
| [prechecks/10-old-links.sql](prechecks/10-old-links.sql) | Read only. Lists stored links the rule would refuse today, as counts and ids. A result does not stop the installation, but read [Old links](#old-links) first. |
| [prechecks/20-program-links.sql](prechecks/20-program-links.sql) | Lists program ids and counts above 500. These do not block installation. |
| [prechecks/30-budget-history.sql](prechecks/30-budget-history.sql) | Lists ids and counts of approved clears recognized by wording. No backfill or decision review is required to install. |
| [postchecks.sql](postchecks.sql) | Run in the installation transaction. For the first three files it compares each function's body, settings, owner and grants, and all 49 triggers, with fixed values. A later edit to one of those files needs new values here. For the last two it checks the parts that matter, and that `project_budget_clears` has exactly its two policies as written. Any difference stops the installation. |
| [undo-links.sql](undo-links.sql) | Removes the first three files. Works at any time, also after a budget clear is recorded. |
| [undo-program-and-budget.sql](undo-program-and-budget.sql) | Removes the last two files. Refuses once a budget clear is recorded. After that keep the history and repair forward. |

## Undo

The kit has no undo step, and its read and probe modes keep no change. Send an undo
to the hosted database as a new migration, in a new window.

1. On a branch from the installed commit, copy the undo file unchanged to
   `openplan/supabase/migrations/<version>_undo_same_workspace_links.sql` or
   `<version>_undo_program_and_budget_clears.sql`. The version must be later than the
   newest one in the hosted history. Commit it. The kit reads the file from that commit.
2. Write a new `plan.json` with that one file, its SHA-256 and `"selfWrapped": false`.
   Set `history` to the count and newest version read from the hosted database. Leave
   out `postchecks`, because this folder's checks expect the five migrations.
3. Follow steps 14 to 20 of the [kit README](../../../../scripts/ops/hosted-install/README.md),
   with a fresh capture, a rehearsal on the restored copy, a dry run and one installation.
4. Merge the new file through a pull request. Name it in the changelog and remove the live
   tests for what it undid. `undo-program-and-budget.sql` drops a table, so it also needs
   an entry in `openplan/src/test/migrations/no-destructive-migration.test.ts`.

The old history rows stay, and the undo adds its own. Until the pull request is live,
the deep health check lists the new version as extra, which does not fail it. To bring
the rule or the functions back later, write another new migration.

The two undo files do not depend on each other and can go in either order. Dropping a
trigger takes ACCESS EXCLUSIVE on its table until the commit, so `undo-links.sql` makes
reads and writes wait on 39 tables. The other file does that to `project_budget_clears`
and `project_decisions`. The kit sets a lock timeout of one second, and a timeout rolls
everything back. On December 29, 2026, the kit rehearsed and installed both files on a
private copy, in both orders. They held locks for 286 to 1,657 ms, against the kit's limit
of 2,000 ms. The longest times came while plain catalog reads on that computer were also
slow, so rehearse when it is quiet.

## Old links

A stored row that breaks the rule stays as it is, and its other columns stay
editable. Some saves copy a stored link into a new row, and the database refuses
that copy. Run [prechecks/10-old-links.sql](prechecks/10-old-links.sql) first.

| Listed by the precheck | What fails once installed |
| --- | --- |
| `land_use_plan_content_nodes`, `land_use_plan_implementation_actions` | Amending or revising that plan, on `main` only. It answers "Failed to copy plan content into the amendment" or "Failed to copy implementation actions into the amendment", and the new version is removed. The new app leaves the old link out and says so. |
| `models.scenario_set_id` | Starting any run of that model, on `main` and in the new app. |
| `model_runs.model_id`, `.scenario_set_id` or `.scenario_entry_id` | Starting a replacement run from that run's saved population, on `main` and in the new app. |
| `model_runs.source_analysis_run_id` | Promoting that run to a scenario, on `main` and in the new app. `main` answers "Failed to update scenario entry attachment". The new app answers "A linked record was not found in this workspace." Nothing is saved. |
| `plan_links`, `model_links` | Changing that plan's or model's links, on `main` only, if a later step of the save fails. That save removes the old links first and puts them all back in one statement. One bad link refuses that statement, and every link on the record is lost. The new app only adds and removes the links that changed. |

If the precheck returns none of these, there is nothing to do. If it returns any,
decide before the window what each row should name, or clear the link, and make
that change through a reviewed save. Do not repair rows inside the installation
window. If they must wait, keep the time between installation and deployment short
and expect these failures until then. No other save was found that copies a
stored link, so rows in other tables need no action first.

## Locks while saving

Saving a link now locks the linked record the way a foreign key does, until the
save commits. Ordinary edits to that record do not wait. Moving it to another
workspace, changing its id or deleting it does. Without that lock, a link and a
move made at the same moment could both succeed. A move under any isolation level
but read committed is refused, because it could miss a link saved a moment
before. The Data API uses read committed.

The live test is `openplan/src/test/same-workspace-links-rls.test.ts`.
