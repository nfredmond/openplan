# Source implementation pauses at the cleanup identity boundary

The new native suite is incomplete and not ready for execution. A cleanup
contract gap needs ROOT's technical disposition before the drop path, native
driver, inert tests, package append or workflow step is authored. This is a
source finding, not an observed database race or a migration426 defect.

## The remaining cleanup interval

The accepted contract requires a fresh read of the original clone name, OID,
owner and marker, followed by a separate ordinary drop. It also prohibits
cleanup of an unmarked or adopted database. Those requirements need a stated
concurrency boundary.

PostgreSQL17 names the target in DROP DATABASE. Its documented syntax has no
expected-OID, owner or marker operand. The command cannot run inside a
transaction block. The dropdb utility wraps that command. These are documented
interfaces, not measurements of the selected CI image.

Sources: [PostgreSQL17 DROP DATABASE](https://www.postgresql.org/docs/17/sql-dropdatabase.html)
and [PostgreSQL17 dropdb](https://www.postgresql.org/docs/17/app-dropdb.html).

The source counterfactual is:

1. Cleanup reads original name N, OID O, owner P, marker M and zero sessions.
2. Another privileged actor drops O and creates a different database named N.
   Its owner can still be P, its marker can be absent, and it can have zero
   sessions. No global-role change is needed for this model.
3. The reviewed name-based drop resolves N after that replacement. The earlier
   read does not bind the command to O or M. A subsequent absence read cannot
   establish which database was dropped.

This is an inference about the separate read/drop schedule. No such actor,
interleaving, privilege or installed server behavior has been observed here.
Another read, the same psql session or a cooperative advisory lock alone does
not establish exclusion of an actor that does not honor that lock. I have not
selected a new lock, role, extension, session-termination mechanism or cluster.

## Smallest disposition before dependent code

The existing CI route can remain the proposed home. ROOT needs to state whether
the cleanup proof is conditional on an exclusive, cooperating CI catalogue
writer model, with post-read privileged replacement explicitly outside the
proved boundary. The current source contract does not state that assumption.
If the prohibition must hold against that replacement model, the reviewed
separate-read/name-drop composition does not establish it. Until disposed, the
candidate has no drop implementation and no native orchestration entry point.

Retaining an uncertain clone is the current refusal behavior, not successful
cleanup. It does not satisfy the contract's confirmed-absence completion gate.
No broader bootstrap, extra child, cap increase or coverage reduction is
selected. The private no-TCP proposal remains held.

## Partial sources retained for review

Three announced new files contain source drafts:

- viewport-native-custody.ts contains admission, historical marker state,
  bounded stream, strict outcome, process capture and evidence-write primitives.
  It does not compose target/catalogue binding, fixture admission, the producer
  or clone cleanup. Its marker guard checks publication history and observed
  identity. It does not close the interval described above.
- viewport-native.sql contains the literal2019-feature seed and an owned-name/
  marker filter. The caller still must establish acknowledged ownership,
  source/clone bindings and an explicit transaction before using it. The SQL
  has not been parsed or executed.
- viewport-native-expected.json contains the full declared2019 features,
  all71 cases, seven source-inferred wrong-result vectors and the unchanged
  prospective156-call/18-client plan. Counts are plans, not process receipts.

Data-only reconstruction matches all71 frozen baseline hashes, both frozen
batch sizes222243/216948, and all seven frozen wrong-result hashes. That checks
authored literal data, not PostgreSQL, PostGIS, RLS, helper execution or syntax.
The partial helper has not been imported, evaluated, compiled or tested.
It remains unreviewed source and must not be treated as a usable runner.
Its incomplete native composition must also close partial-file size accounting,
a narrow filesystem fault facade and pending-input cancellation before any
claim about the full capture/resource boundary. No accepted check exists for
these primitives.

The two new test files remain absent. package.json and the workflow remain
unchanged. Production source, generic helpers and all426 migrations remain
unchanged. The own checkout stays98833/appa238; ROOTdeb402/app6c2 is read-only.
PINS.json and the private readback delimit the comparisons made in this round.

All prior failures, accepted focused tiers, reader corrections and native,
Auth/RLS, build, browser390, practitioner, M1/V1 and release holds remain.
No runtime, commit, CI action, operating request or successor is authorized.
