OpenPlan worktrees with uncommitted changes, captured 2026-10-25 from
~/.t3/worktrees/openplan before reformatting the system drive.

One folder per worktree:
  STATUS.txt             branch, HEAD commit, and `git status` at capture time
  tracked-changes.patch  `git diff HEAD --binary` (staged + unstaged edits to tracked files)
  files/                 copies of modified and untracked files, at their repo paths

MANIFEST.tsv lists all 48. To restore one: check out its HEAD commit in an OpenPlan
clone, then `git apply tracked-changes.patch` and copy untracked files from files/.
Where head_on_remote = no, the HEAD commit exists only in the local repository
(~/code/openplan/.git), so back that repository up too.
