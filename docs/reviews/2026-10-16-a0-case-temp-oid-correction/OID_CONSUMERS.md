# Strict integer consumers use the actual generated queries

October 16, 2026. This audit covers the new R5 runtime. Prepared SQL templates
are supporting review artifacts. They do not replace Controller's actual inputs.

`Controller.native()` reads database OID from its generated identity SELECT.
It projects `pg_database.oid::pg_catalog.int8` before JSON construction.
`policy.native()` requires a positive Python integer, excluding booleans and
strings. Its expected-OID comparison stays exact. Allocation stores that validated
identity; `identity_guard()` uses the stored numeric target OID in a server-side
comparison. The existing OID campaign reaches native/sql/inspect/argv/transport
and captures the actual SELECT. The captured r3 string remains a refused input.

`Controller.case()` reads `caseTempSchema` from its own generated case input,
not from the 56 prepared SQL templates. That SELECT now projects
`pg_my_temp_schema()::pg_catalog.int8`. The consumer requires an integer at least
zero. It never converts a received string. An ordinary case accepts numeric zero
as the no-temporary-schema sentinel. A shadow case separately requires a positive
schema OID because its generated input creates temporary relations and types.
The case campaign captures the actual projection and absence-query input.
Synthetic raw string zero refuses; numeric zero reaches all restoration reads.

The same generated input obtains `caseBackend` from `pg_backend_pid()`, which
returns an integer rather than OID. The consumer requires a positive integer,
excluding booleans and strings. The absence query uses that exact recorded PID
and the exact schema OID for backend, relation and type absence. Controls change
the projection, PID, schema, type and bounds. They also remove or fail each
absence/restoration readback. They use actual Controller.case and Transport,
with Popen as the sole inert boundary.

Other integer session consumers do not project OIDs. Native identity's PID and
race session PIDs come from `pg_backend_pid()`. Race blocker arrays come from
`pg_blocking_pids()`. `policy.blocking()` retains distinct positive integer PID
checks. Migration-history counts and restore object counts use `count(*)`, whose
bigint JSON conversion is numeric. The native and race session guards, history
and restore count comparisons remain unchanged.

Original-scope database/owner/role OIDs and installed ACL grantor/grantee OIDs
remain retained JSON values. Their consumers compare the complete prior/current
objects or reviewed pins; they do not require Python integers or substitute
them into numeric absence queries. Installed definition keys already convert
OID through regprocedure to text. Snapshot sequence digests are text; row counts
are numeric. Those representations stay unchanged.

This identifies two strict integer OID projections: database OID and temporary
schema OID. Source inspection, generated inputs and inert replies establish this
bounded mapping. They do not observe a real pg_my_temp_schema value, parse SQL,
execute either cast, authenticate a session or establish native restoration.
