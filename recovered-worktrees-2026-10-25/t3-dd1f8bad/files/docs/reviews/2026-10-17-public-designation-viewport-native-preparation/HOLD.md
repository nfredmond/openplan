# Source identity changed during preparation

Final sealing stopped before IN_PLACE_PINS.json or the completed design seal
was written. The metadata utility raised `RuntimeError: HEAD mismatch`.
This is a source-custody hold, not a native or product finding.

The instruction binds joined HEAD `6961a8dd6e92ec7787445b54f2357230a3f930d3`.
Initial read-only Git metadata matched it. At final sealing, combined HEAD is
`3d6255870f9f17131f38e661fd5c11a29ee846e2`, with parent equal to that instructed
6961 commit. Its application tree remains
`fa58f935d012d01da7738cc3a3351c51d2804bab` and its worktree is clean. The intervening
Git name/status delta adds only these paths:

- docs/reviews/2026-10-17-viewport-reviewed-root-integration/TYPECHECK.md
- docs/reviews/2026-10-17-viewport-reviewed-root-integration/TYPECHECK_EVIDENCE.json

Their contents were not read or adopted. This lane does not infer a new type
result or expand its evidence tier. Own HEAD remains
`98833fbffc78a693bd5ce6bd8b3ab6e227835a28` and app remains
`a238785cf72fce241237bb7691e4e4ea4907c3b4`. Its tracked files are unchanged.

DESIGN, FOOTPRINT, PREREQUISITES and EXPECTED_RESULTS are retained drafts for
ROOT's source review. The five-document design is not a completed frozen
handoff. PINS records the narrow preservation state, not acceptance of a new
base. No SQL fixture, source code, consumer, harness, runner, operating request,
grant, attempt or native operation was created. No commit occurred.

Before the failing HEAD check, the data-only utility matched nine authority
hashes, both trees' 11 source pins, the joined 426 migration count and original
425 compact manifest, corrected 424, candidate 426, and all 45 prior sealed
private files. It had not written those collected descriptor arrays to disk.
Do not mistake the stopped utility for a completed custody seal or a native
preflight. Raw proof history remains in place and was not copied.

ROOT disposition must resolve the joined identity before finalizing the source
packet. No alternate target, rebind, retry or successor operation is assumed.
The bootstrap/role/PostGIS/dependency prerequisites in the drafts remain open.
