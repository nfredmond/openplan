# Links between records stay inside one workspace

December 28, 2026. Three migrations make the database refuse a link from a
record in one workspace to a record in another, for every writer. They add
three functions and 48 triggers. They change no table, policy or stored row.
Code already on `main` works with them installed.

| Migration | Tables locked | Time held |
| --- | --- | --- |
| `20261229000100_model_links_same_workspace.sql` | 3 | 13 to 28 ms |
| `20261229000200_record_links_same_workspace.sql` | 23 | 18 to 24 ms |
| `20261229000300_linked_records_keep_workspace.sql` | 22, of which 12 are new | 17 to 22 ms |

The times come from an empty private copy. The files read no table rows, so the
size of the hosted tables does not change them. Each lock is SHARE ROW
EXCLUSIVE, which lets reads continue and makes writes wait. Installing needs
the usual three second lock timeout, because one long write would hold it up.

Install the files in order. The second and third use functions from the first.

| File here | Use |
| --- | --- |
| [prechecks/10-old-links.sql](prechecks/10-old-links.sql) | Read only. Lists stored links the rule would refuse today, as counts and ids. A result does not block the installation. |
| [postchecks.sql](postchecks.sql) | Run in the installation transaction. It stops the installation if a function, permission or trigger is not as written. |
| [undo.sql](undo.sql) | Removes the triggers and functions. |

A stored row that breaks the rule stays as it is and stays editable. Someone
has to decide what each one should name instead. Do not repair them in the
installation window.

The live test is `openplan/src/test/same-workspace-links-rls.test.ts`.
