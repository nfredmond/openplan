# Protect public comment connection codes

December 29, 2026. **Do not install until every running copy of the app has both reader changes**, or verified cherry-picks of them:

| Reader change | Without it, after this file is installed |
| --- | --- |
| `15dbb46ca295b130d6c479b60fdff64381889e80` | Comment review, privacy checks, comment history, adding a staff comment, the campaign export and a plan's comment and response record fail. |
| `e04474aa417af2dae5383ad48f93a0aafc3386a5` | Comment counts on a plan, chapter drafts, plan packets and plan exports fail. They show an error, not a wrong count. |

Commit `896a6e414` holds the first as `e346fc74e` and lacks the second. `086106218` (pull request 550) adds the second to it. v0.72.0 has neither. Read `deployment.commit` from `/api/health` on each running copy, then run `git merge-base --is-ancestor e04474aa4 <commit>`. For a cherry-pick, compare `openplan/src/lib/supabase/comment-reads.ts` in that commit instead.

The readers send signed-in requests for comment metadata or history records to two redacted views. On a missing view only, they use the original read, so the app can go live before this file. The staff insert no longer requests the protected field.

This packet covers only `20261229000800_private_comment_codes.sql`. SQL rehearsal passed before and after the [other four migrations](../20261229-awards-invitations-title-vi/README.md). The hosted installer requires increasing versions. Place this file between 00700 and 00900.

1. Follow the [hosted procedure](../../../../scripts/ops/hosted-install/README.md), including a fresh database and Storage capture. Run [counts](prechecks/10-reader-and-counts.sql) read-only. No stored values need to change.
2. Rehearse the migration and [postchecks](postchecks.sql) in one transaction. Use the three-second lock timeout. The private transactions, including lock inspection and commit, took 66 to 69 ms. The trigger takes share row exclusive on engagement_items, delaying writers. The two new views take access exclusive. Existing comments, campaigns, members, history and response entries took access share. The grant changes also cover engagement_response_write_receipts. All locks last until commit.
3. Verify history and health. With synthetic records, check a plan's comment counts, a chapter draft, a plan packet and both plan exports. Also check a repeat submission, staff moderation, comment history and a prior attachment. Check that members cannot select raw metadata, history JSON or withdrawal payloads, while signed-in readers can still see the permitted fields. Confirm that private items stay out of public response snapshots.

The two invoker views use the caller's row policies. Their functions need owner access to the hidden columns and independently check membership, including the staff-only history rule. The trigger preserves the original code on moderation. Publication checks and the translation cache still use the privacy flags. Automatic response withdrawals retain copies of the comment inside their receipt, so signed-in clients lose access to that payload too.

The views have no `security_barrier`. They filter no rows, and the table's row policies run first. With the setting, the first 500 of 10,002 comments took about 400 ms because every comment was read before the limit. Without it they took about 30 ms. Reading every page of 2,000, 5,000 and 10,002 comments took about 0.3, 1.3 and 4.4 seconds in a private database on a busy computer, about half the earlier times.

The reader release keys new comment codes using the existing server secret and a campaign-specific label. Rate and duplicate checks also match the older code. Rotating the secret can interrupt matching of previously keyed comments during the short rate and duplicate windows. This change concerns public comments only. Survey, vote and upload limits keep their existing identities. Until SQL is installed, the original direct API exposure remains.

Prefer a transaction rollback before cutover. [Undo](undo.sql) restores the prior functions and grants, including the exposure. Remove only this history entry in the same transaction. After use, preserve the restriction and repair forward. The private role fixture is in `openplan/src/test/permission-integrity-rls.test.ts`.
