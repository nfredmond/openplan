# Find crashes by place

December 29, 2026. In a workspace with many crashes, the campaign page read every
crash in the workspace for each comment and reached the statement timeout. These two
migrations replace three read functions and add one index. They change no table, policy,
grant or stored row. Code already on `main` works with them installed, and the new app
works without them, only slower.

| Migration | What it does | Locks until commit | Time held |
| --- | --- | --- | --- |
| `20261229030000_nearby_crashes_by_place.sql` | Adds `idx_safety_crashes_workspace_place` and replaces `engagement_items_with_nearby_crashes` | SHARE on `safety_crashes`. Reads continue and writes wait. | 0.65 to 0.75 s with 500,000 crashes, 3.5 s with 1.1 million |
| `20261229030100_tract_crash_counts_by_place.sql` | Replaces `safety_ksi_tract_burden_for_ingests` and `safety_ksi_tract_burden` | No lock that blocks reads or writes | About 13 ms |

The index takes 24 MB for 500,000 crashes. The kit installs in one transaction, so the
index cannot be built with CONCURRENTLY. The hosted table is reported to be small. The
precheck gives its row count, so estimate the time from that. A crash pull that saves
during the window waits, or makes the installation stop at its one second lock timeout and
roll back. Install when no pull is running.

Install the files in order. The second needs the index from the first to be fast.

| File | SHA-256 |
| --- | --- |
| `20261229030000` | `1aec000ebecfa6412cc8d67dd921c650723526fe31e7aad1aa06416b353538cc` |
| `20261229030100` | `1397220c78f5caf8b67307c29d5491d9574d27a80eeb7204a1e0ea29b4ee3a08` |

| File here | Use |
| --- | --- |
| [prechecks/10-crash-rows.sql](prechecks/10-crash-rows.sql) | Read only. Counts crashes, and confirms that `geom` always matches latitude and longitude. Stop if `places_that_differ` is not 0. |
| [postchecks.sql](postchecks.sql) | Run in the installation transaction. Checks the index, and each function's bounds, settings and permissions. |
| [undo.sql](undo.sql) | Restores the three earlier functions and drops the index. |

## What was measured

A private database on a busy computer, as a signed-in member, with 200 approved comments.

| Read | Before | After |
| --- | --- | --- |
| Comments within 100 m of crashes, dense city, 100,000 crashes | 70 s | 0.2 s |
| The same, spread over a county | 76 s | 0.2 s |
| Dense city, 500,000 crashes, 100 m | 285 s | 0.2 s |
| Spread county, 500,000 crashes, 100 m | 284 s | 0.2 s |
| Dense city, 500,000 crashes, 500 m | Not run | 1.5 s |
| Dense city, 500,000 crashes, 1,000 m | Not run | 4.2 s |
| Tract counts, 500,000 crashes, 400 tracts | 408 s | 1.7 s |

The app offers 500 m at most. A larger distance can only be typed in the address.

## What was compared

The new comment function was compared with the exact distance check and no bounds, for 865
comments and 43,140 crashes at every latitude, across the equator and 180 degrees, beside
both poles, on the edge of the circle and with coordinates missing. Twelve pairings of
distance and years gave no difference in any row or in the order.

Compared with the old function, the new one never counts fewer. It counts more in three
places where the old box was narrower than the circle: across 180 degrees, beside a pole,
and along a line or area that is very wide or tall. Ordinary pins and shapes gave the same rows.

The tract functions matched the old ones in every row for 16 pairings of project, severity
and area, including tracts with holes and an area at 180 degrees.

## Undo

Before commit, let the transaction roll back. After it, the kit has no undo step. Send
[undo.sql](undo.sql) unchanged as a new migration with a later version, through the
[kit](../../../../scripts/ops/hosted-install/README.md) in a new window, and leave out this
folder's postchecks. DROP INDEX takes ACCESS EXCLUSIVE on `safety_crashes` until commit, so
reads and writes wait for a moment. The undo was run on a private copy and gave back the
earlier function bodies and permissions. The app keeps working after it, slowly. Remove
`crash-place-search-rls.test.ts` in the same pull request, because it fails on the old functions.

The live test is `openplan/src/test/crash-place-search-rls.test.ts`.
