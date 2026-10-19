# REQUEST_CHANGES: BCA project-place source review

October 19, 2026. Independent review by GPT-6.1 Sol, high reasoning. Evidence tier: source inspection and file-identity data only. No subject code ran.

## Candidate and custody

The candidate is read-only at `/home/nathaniel/.t3/worktrees/openplan/t3-91c80c22`, branch `t3/bca-analysis-project-place-binding`, HEAD `981446636dc28a2ac61cfeb676e0156bdfbf22b9`, plus the 20 files in `candidate.sha256`. All 20 initial digests match the supplied `/tmp/bca-place-source-20261019.sha256`. The preserved manifest digest is `599c71114b0c98beabd729f3953b2a9c8b4ec274a33737737ee30c9c25ffcc76`. Initial and final observations are retained separately beside this report. They are data checks, not executed product controls.

The application root is `openplan/`, package version `0.69.0`. The original migration is `openplan/supabase/migrations/20261016000001_bca_workbench_versions.sql`. The additive candidate is `20261019000003_bca_project_place_snapshot.sql`. The original migration is unchanged by this candidate.

Review ownership is limited to `docs/reviews/2026-10-19-bca-project-place-independent-source/` in `/home/nathaniel/.t3/worktrees/openplan/t3-37c5ea10`, branch `t3/review-bca-project-place-binding`, starting HEAD `05dd3e8da4a4572437f06e771b0a2477873e681f`. The review checkout started clean. App-owned thread inventory identifies this assigned review and the completed implementation lane; unrelated active work remains untouched. No earlier review findings were imported into this lane. A memory lookup found historical BCA scope only; it supplies no candidate evidence or finding.

## P1: enforce binding at the native insert boundary

**Location:** candidate migration, lines 23–35, especially the predicate at lines 28–34.

The migration preserves authenticated direct INSERT access. The original migration grants it at line 16. Its INSERT RLS policy at lines 21–24 checks the attributed author and writer membership in the project's workspace. Neither predicate checks the supplied place against the actual project. Repository migration references contain no BCA insert trigger that supplies that check. The new comparison exists only in the Next route at `openplan/src/app/api/projects/[projectId]/bca-analyses/route.ts:134–140`.

An authorized writer can therefore bypass that route and append an arbitrary place snapshot for their project. A complete, Zod-valid v2 analysis with an invented source, extent, revision or jurisdiction snapshot satisfies the native CHECK as long as its snapshot projectId matches the outer project. It never needs to match a project read. History then treats it as a retained v2 snapshot, and `bcaPlaceReview` labels a mismatch `changed-since-review` at `openplan/src/lib/bca/workbench/project-place.ts:96–100`, even though no valid matching review had to occur.

The native predicate also accepts incomplete data. This is a static witness, not an executed reproduction:

```json
{
  "schemaVersion": 2,
  "projectId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "projectPlace": {
    "projectId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "place": {},
    "projectUpdatedAt": "",
    "status": "recorded"
  }
}
```

With a fresh row id, matching existing project, current writer as created_by, and non-null engine_version, every BCA CHECK and INSERT policy in the inspected source permits that document. `placeSetAt`, jurisdiction and every inner place field are absent. An empty timestamp is still a JSON string. Changing numeric schemaVersion `2` to string `"2"` also satisfies the `->>` comparison, although the application rejects it. Newly inserted v1 documents still bypass the place constraint altogether.

This is a provenance gap within an authorized project, not a demonstrated cross-workspace read or write. The `IS TRUE` wrapper correctly rejects SQL NULL from missing fields that the predicate actually checks. It does not validate fields that the predicate omits, establish JSON version type, or establish project-source equality. The acknowledged race after the route's project read is a separate limitation: this path needs no matching read at all.

**Minimal bounded fix:** enforce the new-save contract in a narrow native insertion guard. Require a numeric v2 document, complete valid snapshot states and equality with the authorized project's stored place/context at a defined native read. Keep country-specific resolution behind existing adapters. Reject a new unbound v1 insertion while preserving existing v1 rows, original documents and exact replay through the existing SELECT path. Do not rewrite, stamp, normalize or automatically upgrade retained inputs. An alternative is to close direct authenticated INSERT and provide one guarded write entrypoint that performs these checks. Revocation alone would break the current route because it uses the ordinary authenticated client. Preserve author attribution, writer checks, assistant-header refusal and the action-registry boundary whichever approach is selected. Retain a trusted archive-restoration path without granting ordinary writers a bypass.

**Required future evidence, not authorized or run here:** valid missing/drawn/uploaded/resolved/opaque-adapter snapshots succeed; absent fields, JSON null/type variants, mismatched project, arbitrary place/context and new v1 inserts fail at the native boundary; legacy records and hashes survive a nonempty upgrade; same-author exact v1/v2 replay succeeds after current-place changes; foreign author/content/id and foreign-project requests remain refused. Apply the no-op survivor, intended failure and byte-restoration protocol to each changed guard. CI R15 owns runtime coordination.

## Source behavior that remains coherent

All 20 sealed files were read, including STATUS, the untracked reader, migration, fixtures and changed/new tests. Supporting inspection covered shared place/jurisdiction readers, project place writers, Supabase client selection, original BCA grants/RLS/CHECKs, project place/jurisdiction constraints and guard, the calculation/parser entrypoint, canonical hashing and action-registry BCA references.

- Page and access helper select the shared complete scope projection, including updated_at and jurisdiction_context, without boundary geometry. Tests explicitly assert the projection and actor/workspace filters. A missing projection is unavailable; undefined, partial or malformed data is invalid. No workspace-home substitution appears.
- The reader uses the existing project and jurisdiction readers. Valid declared/unresolved context stays separate from place identity. Missing, drawn and uploaded states remain explicit. Antimeridian longitude ordering is permitted. Opaque source/kind/reference fields preserve adapter extensibility. The TIGERweb-specific check delegates to the existing reference reader. This is stored identity validation, not fresh upstream resolution.
- The document adds v2 without removing v1 parsing. The affected-area/users narrative remains separate. Explicit local review creates a successor draft. Loading/importing legacy history does not bind it automatically. No changed numerical formula, monetary input convention, engine version, provider-use tier or scientific claim was found in the sealed changes.
- POST retains route authorization and assistant-header refusal. It checks a same-project prior request before mutable place validation, then verifies author and canonical input hash. A new route save requires v2 and exact equality with the project snapshot read by authorization. Initial unresolved identity reads refuse insertion. Duplicate insertion recovery reuses the same comparison.
- The workbench retains pending requests during uncertain saves, disables editing, and requires an explicit download/release before a successor. Schema-invalid recovery preserves the raw browser storage instead of replacing it. Successful history refresh updates the current-place observation. Save, history and export remain scoped to project access. This is source tracing, not observed DOM behavior.
- Export adds status and separate retained/current scope data to the package, keeps analysis inputs separate, includes project-place.json in checksums, and carries identity/authority and concurrent-change limits. Standalone exports disclose the absent live read. HTML escapes narrative content. No artifact was generated or opened.

The draft recursion now handles the discriminated document union and preserves the strict project-place schema. Shared jurisdiction string parsing can trim labels/kinds; the snapshot represents that established reader's validated result, not a byte-for-byte capture of raw jurisdiction JSON. Existing legacy BCA text parsing also trims defined fields. The new test's pending-byte assertion covers its normalized synthetic fixture; it does not establish arbitrary imported raw-byte preservation. No new silent legacy upgrade was found, but arbitrary raw input equality remains outside that test's proof.

## Migration and evidence limits

The migration locates exactly one original version CHECK by relation, constraint type and deparsed expression, fails closed otherwise, and changes constraints inside an explicit transaction. There is no source UPDATE/DELETE of retained BCA documents. The original required-fields CHECK prevents existing null/missing schemaVersion values; existing permitted v1 values pass the new legacy branch on paper. This does not prove the catalogue expression matches the actual installation, that all deployed data is compatible, or that the upgrade succeeds. The new native acceptance gap above is independently visible in its predicate.

No tests, subject imports, Node commands, compilation, installation, database commands, browser operations, process inspection, managers, compiler locks, credential reads or cleanup ran. The candidate STATUS reports one prior ordinary direction check with exit 0; that is a candidate claim, not a check repeated or independently verified here. No mutation ran. Test source has no passing status in this review.

Blind categories remain explicit: Zod/client runtime compatibility; harmless-survivor and wrong-behavior failures; native SQL semantics/catalogue readback, RLS roles, triggers, concurrency and restored/nonempty data; route/network lost-response behavior; navigation, desktop/390px layout, console and download usability; hosted migration/deployment ordering; provider coverage and current legal/scientific validity. No live instance, release or installed-provider acceptance follows from this report.

The full v1 contract remains active across all states/DC, territories, tribal and overlapping authorities, California depth and global adapter architecture. The October 17 acceptance policy keeps planner feedback after v1. Neither changes the finding or promotes M6b/KI-2026-10-12-024 to accepted. No nested agent, successor implementation, push or release is authorized by this report.
