# Scope source and saved-data comparison

This document describes source text and retained JSON data. It is not a SQL parser test, a native query, a consumer implementation or a replacement oracle. The private comparison receipts retain the exact descriptors and methods. No subject module or validator runs.

## Original bytes and current composition

The original actual native18 input is request 011 under `a0-native18-continuation-20261016/stages/apply18/controller`. Its input SHA256 is `98e8946f654ebb28744a7bcc9f616d83d941763c90a175084c593ff75a1e5295`. Its stdout is 85,048 bytes, SHA256 `e2915fb33d95ead898968356773c47e78157ab3b8333d32d7f9223c31e086ba6`. Removing one final LF gives the original protected-scope hash `450162489323f8e76e68614e7411001098892984e38d265ae6f2ed2e03bc7371`. No other byte is trimmed or reformatted.

The original inner expression is 710 UTF8 bytes. Its qualified successor is 952 bytes. Exactly 22 insertions of `pg_catalog.` explain the complete difference:

| Source token or relation context | Insertions |
| --- | ---: |
| json_build_object | 2 |
| json_agg | 2 |
| to_jsonb | 4 |
| md5 | 6 |
| string_agg | 3 |
| FROM pg_db_role_setting | 2 |
| FROM pg_database | 1 |
| FROM pg_authid | 1 |
| FROM pg_auth_members | 1 |

Existing pg_catalog.text casts remain unchanged. COALESCE remains the ordinary SQL construct. Field names, target-name exclusion, aggregate ordering, row inputs, predicates, nested MD5s and null handling remain textually unchanged. This exact source comparison establishes the composition delta. It does not claim resolution equivalence under every historical namespace.

The original design wraps the inner JSON text with UTF8 conversion, SHA256 and hex encoding. Its wrapped query SHA256 is `1b79b1fc412f3c8c6736a36d682f3079f6c528d3fba122e1393b87c27d37f4d7`. Applying that same wrapper to the 22-prefix successor gives `9e48b2c25b85c313681d3e93df470a9e7840f2b7bcf931686a714595a2d4eb23`. Both complete design strings reconstruct exactly as data. The namespace design retains the original expected hash.

The newest request004 prelude is 1,654 bytes, SHA256 `7cdedd57bd5d1abb5b7c1dc2770c24e5a0e79bd96025df3188c6fcd2d4e0ba54`. Its dependent SQL is 177,996 bytes, SHA256 `d0880d2d570785d92415b94fc155464b5b064d2c7b7d9783fb9b68c7121540af`. The exact qualified scope expression occurs once within that emitted envelope. The final supplied text includes ROLLBACK. The source does not substitute a newly read scope baseline.

Original request011 connects to postgres. Current captures connect to the A0 target and establish `pg_catalog, public, pg_temp`, standard strings on and read-only context before dependent input. The original caller search_path was not captured. Function-local proconfig does not establish that caller setting. The qualified source contract explicitly refuses unexpected definition rendering instead of normalizing old 027 definitions.

## Earlier actual captures narrow the source alternative

The request004 records from the two earlier failed catalogue attempts retain byte-identical preludes and dependent SQL to the newest request004. Their stdout hashes differ as records, but both scope fields equal the original `450162...` value:

| Retained attempt | Request004 stdout SHA256 | Scope |
| --- | --- | --- |
| Namespace catalogue | `18b18604706811b025e322aac18358be3e928fb33763ca61bba81dda2308d621` | Original450162 |
| Trigger-completeness catalogue | `f0c63b35c7e16507c0334e3daaf28fe4804b947831e51a407c827b72710aeaf0` | Original450162 |
| Dependency-multiset catalogue | `820b654484ff2b351c93ee2333a19e428b8c54c6f87aa0b65910cca649c4e988` | Actual820335 |

Those are saved native observations of this construction, not accepted whole catalogue runs. They show that the newest mismatch needs no new qualification or wrapper edit. They do not prove universal renderer or namespace equivalence, a globally atomic chronology or a culprit.

## What the original expression includes

The database component enumerates every database except the exact owned target name. Each row contains name, OID, owner OID, raw ACL and a JSON aggregate of pg_db_role_setting rows for that database. The database array orders by name. The settings aggregate inside each database row has no explicit order.

The role component hashes complete pg_authid rows, orders their row hashes by OID, then applies MD5. The membership component similarly uses full pg_auth_members rows and roleid/member/grantor order. The globalSettings component uses complete pg_db_role_setting rows where setdatabase is zero and setrole order. The outer exact JSON text is hashed with SHA256.

This scope can change after an authorized database allocation. Such a change does not imply table corruption, unauthorized configuration activity or an A0 target mutation. Other-database table contents are outside this particular metadata projection. Nested MD5 collision and aggregate ordering limitations remain. Values related to passwords and settings stay in their original private records; only fingerprints are retained here.

The original raw JSON supplies historical component byte spans. Its database component is 84,878 bytes. The other three components each occupy 34 bytes as quoted MD5 strings. The private OLD_COMPONENT_FINGERPRINTS.json records SHA256 of those exact spans. These fingerprints neither reveal the raw source rows nor identify which component changed in the newest capture. The newest wire contains only the outer aggregate SHA.

## Original A0 and accepted budget schemas differ

The old database array has 615 rows. Every row emits OID and owner as JSON strings. There are 614 null config entries and one one-element config array. Exactly 601 rows use the null-ACL/null-config format used to derive the added row.

The budget allocation uses source `3f3639f54243f40dfe7ff093dbb7f4e982a18cbc`, application `44e638d6d79378042343bf5b18408f09ee991d57` and 422 migrations. Its ACCEPTANCE tier is one allocation and declared empty inventory. That is separate from A0 source and authority. Its database projection casts OID and owner to int8, returning numeric fields, and represents settings with row-count/digest metadata. Direct equality of its rich property object to old A0 database rows would therefore be invalid.

The independent derivation selects only the original A0 five-field projection. Accepted request010 creation ACK, request012 target properties and request014 maintenance properties agree. The new database is `openplan_budget_native_9c47bd610f2a49e8a35c706d`, numeric OID 6243567 and numeric owner OID 16384, with raw ACL null and zero settings rows. The model renders only these new OIDs as original A0 decimal strings. It does not cast, rewrite or normalize old values.

Observed original ASCII name order determines a single modeled insertion position, index 519. The byte location is 71,275. New row bytes are 129, plus two separator bytes. The resulting 85,178-byte model has 616 database rows. All original bytes remain unchanged. No full candidate serialization is written. The source-derived row and exact original slices produce the saved actual hash.

## Data reader and verification limits

The assessment's standard-library data reader refuses duplicate JSON keys. Recursive comparisons distinguish booleans from integers. It compares saved envelope map/history/exact/functions to original retained records without invoking source validators. Inventory comparison checks complete labels, exact types, unique OIDs, positive uint32 values and sequence versus ordinary kinds. This is data auditing, not repeated native acceptance.

All four request intents match the fixed contract arrays and their accepted PURE source-construction input oracles. Source-construction oracles are input bytes, not native response baselines. Stream hashes and lengths join the saved terminal records. Request004 readiness and ready.stdout join the first raw stdout line. Missing later request and output paths remain missing. No completion or direct invocation field is invented.

Reader mistakes remain additive private records. A guessed budget PROOF_MANIFEST filename is absent; the real file is NATIVE_PROOF_MANIFEST.json. Request010 contains two JSON lines, so whole-document JSON parsing initially refuses extra data. A corrected data reader reads each line separately. An earlier display used the wrong audit field name and produced a truncated descriptor display; all 38 actual descriptors were subsequently processed in full. No truncated display or failed reader is treated as complete evidence.

ROOT's separate explanation preserves its own initial datname/name lookup mistake and schema-comparison mismatch. The independent derivation does not rely on either. No source, oracle or failed runtime record is altered to resolve a reader error.

The full contract still requires retained target maps/history/functions, current inventory and protected scope. The parent still classifies successful wait and custody separately from native semantic acceptance. This saved-data explanation changes none of those checks or claims.
