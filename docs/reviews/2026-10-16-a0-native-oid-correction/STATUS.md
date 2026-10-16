# Database identity serialization needs a new native packet

October 16, 2026. This local candidate repairs the observed OID serialization
failure. It has not passed correction controls or independent review.
No new native stage is admitted by this report.

## The first observation failed before target allocation

The r3 wrapper at `53e17b03b48e07a564346487adb55aadd93c2632` passed its scoped
source review at `7468c58b8c84c860dbaf3a484d7c7e274a480e48`. The parent then
admitted only its `observe` stage. The actual stage and parent unit exit 1.
All seven external requests exit 0: five source checks, container inspection
and one catalog identity query in the existing `postgres` database.

That query returns the OID as a JSON string. The unchanged policy requires a
positive integer and refuses it with `native-oid`. A pure diagnostic also
confirms that `ready('observe')` passes. This is an identity serialization
failure, not permission to replay a failed stage.

The request-007 stdout contains 289 bytes, with SHA-256
`98037722bca388ec99cc548a35841057e5db13629b0126120a398d936121b908`.
Its stderr is empty and its exit record reports zero. The retained parent unit
reports 639 ms runtime, 15.8M peak memory and zero swap. The wrapper produces
neither an observed receipt nor a completed stage receipt.

The failed stage remains at
`/home/nathaniel/.local/state/openplan/a0-usage-limit-native-wrapper-20261016-r3/stages/observe`.
Parent receipts remain at
`/home/nathaniel/.local/state/openplan/a0-native-wrapper-parent-operation-20261016/observe`.
No target allocation, restore, migration, fixture or provider/account operation
occurs. There is no automatic retry.

## The candidate keeps strict identity validation

The new isolated checkout is
`/home/nathaniel/.local/state/openplan/a0-native-oid-correction-20261016`,
branch `work/a0-native-oid-correction-20261016`, based on the reviewed r3 commit.
It changes the identity query to `oid::pg_catalog.int8` before JSON conversion.
PostgreSQL converts numeric values to JSON numbers in
[its JSON conversion functions](https://www.postgresql.org/docs/17/functions-json.html).
The positive-integer policy stays unchanged.

The other three edits name a new r4 private root, checkout and unit prefix.
They do not reuse the failed stage's namespace. The actual nested-package
direction check exits zero under a 1 GiB, zero-swap, 50 percent CPU test unit,
with the existing review reminders. No application, connector, SQL18, claim
tier, release or hosted setting changes.

## Preparation and acceptance remain separate

Next work prepares new target and fixture identities, seals the corrected
source, and adds harmless and targeted controls against the captured string
OID regression. Controls must exercise the actual query construction and
retain strict rejection of strings, booleans, zero and mismatched OIDs.
Prior r3 controls and the actual failure remain preserved.

A fresh independent review must assess the new packet before native admission.
No r4 private packet, admission or stage exists at this checkpoint. Source
controls will not establish native cast execution, RLS, account/model behavior,
browser acceptance, provider compatibility, independent installation or v1.
