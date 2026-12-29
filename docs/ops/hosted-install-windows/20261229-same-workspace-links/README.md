# Workspace links, program edits and budget clears

December 29, 2026. The first three migrations make the database refuse a link from a
record in one workspace to a record in another, for every writer. They add
three functions and 49 triggers. They change no table, policy or stored row.
Code already on `main` works with them installed.

| Migration | Tables locked | Time held |
| --- | --- | --- |
| `20261229000100_model_links_same_workspace.sql` | 3 | 15 to 21 ms |
| `20261229000200_record_links_same_workspace.sql` | 24 | 27 to 35 ms |
| `20261229000300_linked_records_keep_workspace.sql` | 22, of which 12 are new | 25 to 51 ms |

The first three times come from an empty private copy. The files read no table rows, so the
size of the hosted tables does not change them. Each lock is SHARE ROW
EXCLUSIVE, which lets reads continue and makes writes wait. Installing needs
the usual three second lock timeout, because one long write would hold it up.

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

| File here | Use |
| --- | --- |
| [prechecks/10-old-links.sql](prechecks/10-old-links.sql) | Read only. Lists stored links the rule would refuse today, as counts and ids. A result does not block the installation. |
| [prechecks/20-program-links.sql](prechecks/20-program-links.sql) | Lists program ids and counts above 500. These do not block installation. |
| [prechecks/30-budget-history.sql](prechecks/30-budget-history.sql) | Lists ids and counts of approved clears recognized by wording. No backfill or decision review is required to install. |
| [postchecks.sql](postchecks.sql) | Run in the installation transaction. It stops the installation if a function, permission or trigger is not as written. |
| [undo.sql](undo.sql) | Before cutover only. Removes all five changes and refuses if any clear is already recorded. After cutover keep the history and repair forward. |

A stored row that breaks the rule stays as it is and stays editable. Someone
has to decide what each one should name instead. Do not repair them in the
installation window.

Saving a link now locks the linked record the way a foreign key does, until the
save commits. Ordinary edits to that record do not wait. Moving it to another
workspace or deleting it does. Without that lock, a link and a move made at the
same moment could both succeed.

The live test is `openplan/src/test/same-workspace-links-rls.test.ts`.
