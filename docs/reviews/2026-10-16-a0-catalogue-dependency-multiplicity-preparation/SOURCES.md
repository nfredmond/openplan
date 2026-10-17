# Official source explains permitted dependency multiplicity

Accessed October17,2026 UTC, October16 in America/Los_Angeles. Manuals are
PostgreSQL17. Code references use the explicit REL_17_6 tag. Saved ready records
report170006, but no installed binary/source equivalence is established.

Only the sources below support the semantic explanation. The raw native data
supports the2215/2191/24 observations separately. Private retrieval files retain
documentation-tool-rendered excerpts and their hashes; they are not original
upstream file-byte snapshots or a complete source checkout. GitHub anchor views
initially showed navigation. Raw upstream content supplies the decisive evidence.

| ID | Official title/version and URL | Specific use |
| --- | --- | --- |
| S1 | [PostgreSQL17,51.18 pg_depend](https://www.postgresql.org/docs/17/catalog-pg-depend.html) | Seven projected fields describe dependent/reference addresses and dependency semantics. Multiple relationships are allowed. Pinned/omitted edges prevent a complete-graph claim. The manual alone does not establish identical seven-field multiplicity. |
| S2 | [REL_17_6,src/backend/catalog/pg_depend.c](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/backend/catalog/pg_depend.c) | recordMultipleDependencies writes records without checking existing duplicates. Its comment says “there's no harm in them.” This is decisive source evidence against a universal unique-row assumption. No target insertion runs. |
| S3 | [REL_17_6,src/backend/commands/policy.c](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/backend/commands/policy.c) | CreatePolicy and AlterPolicy record normal expression dependencies separately for qual and with_check_qual. AlterPolicy rebuilds dependencies. This can explain equal-expression references, without proving the installed objects' history. |
| S4 | [REL_17_6,src/backend/catalog/dependency.c](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/backend/catalog/dependency.c) | recordDependencyOnExpr allocates its own reference collection, deduplicates that collection, then records it. Its within-call deduplication does not merge the two policy calls. |
| S5 | [REL_17_6,src/include/catalog/pg_depend.h](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/include/catalog/pg_depend.h) | Seven stored fields, no separate catalogue row OID, and two nonunique address lookup indexes. A projected dependency tuple is not declared unique. The header also warns the catalogue does not represent every possible pair. |
| S6 | [REL_17_6,src/include/catalog/pg_policy.h](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/include/catalog/pg_policy.h) | Policy catalogue class OID3256 and separate stored qualification/check fields. Used to label saved dependent classids, not to query a target. |
| S7 | [PostgreSQL17,51.38 pg_policy](https://www.postgresql.org/docs/17/catalog-pg-policy.html) | Policy metadata meanings: w means UPDATE, and the two expression fields serve distinct policy roles. Equal rendered expressions do not authenticate a user or prove native RLS behavior. |
| S8 | [REL_17_6,src/include/catalog/pg_proc.h](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/include/catalog/pg_proc.h) | Fixed catalogue OID1255 labels saved referenced functions. No source/configuration export is authorized. |
| S9 | [REL_17_6,src/include/catalog/pg_class.h](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/include/catalog/pg_class.h) | Fixed catalogue OID1259 labels saved referenced relations/columns. Column subobject numbers remain distinct from OIDs. |
| S10 | [REL_17_6,src/include/catalog/dependency.h](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/include/catalog/dependency.h) | DependencyType ASCII codes n,a,i,P,S,e,x. Proposed keys retain the exact code and case, without collapsing distinct dependency flavors. |

The actual query and consumer excerpts come from exact4fbb private/public policy,
not these upstream files. Private saved-data-readback pins source and emitted
query hashes. Unknown function definitions/configuration remain NULL. Neither
the upstream evidence nor the observed duplicate-policy mapping establishes
full installed closure, a corrupted catalogue, hostile activity, or acceptance
of the failed native stage.
