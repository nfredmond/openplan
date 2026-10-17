# Root selects a prospective allocation oracle; installed state remains unproved

This additive response records root's engineering selection. It supersedes the
unselected-oracle discussion in DESIGN.md for this proposal only. DESIGN,
SOURCE_DELTA, INPUT_PINS, MANIFEST and every prior source/proof file stay unchanged.
The accepted design remains one allocation-only namespace, four SQL phases,
fourteen requests, one top-level CREATE with same-backend ACK and actual positive
OID binding. No consumer, SQL artifact, harness, grant, window or local commit is
authored. No native operation runs.

Source3f3639f54243f40dfe7ff093dbb7f4e982a18cbc/app44e638d6d79378042343bf5b18408f09ee991d57/
422 remains distinct from current rootb3/appd60/424. Accepted OBSERVE and old
runtime-v2 holds remain unchanged. No free compiler/native window supplies a grant.

## Source supports libc C, with two required template preconditions

The PostgreSQL17 documentation supports the selected explicit options,
template0 and UTF8+C, and prohibits CREATE DATABASE inside a transaction block.
Database permissions/settings do not copy from the template.
[CREATE DATABASE](https://www.postgresql.org/docs/17/sql-createdatabase.html).

REL_17_6 dbcommands.c resolves the owner and checks creator permissions;
explicit libc clears datlocale. It inherits missing ICU rules and checks/inherits
the template's stored collation version before computing a missing version.
It sets new datacl to NULL. Therefore the precreate template0 projection must
require **daticurules:null and datcollversion:null**. These are prospective
preconditions, not observed installed facts. A nonnull template version with
selected libc C would refuse rather than justify a forced version.
[dbcommands.c, lines898–914,973–985,1076–1078,1155–1197,1343–1360](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/backend/commands/dbcommands.c).

REL_17_6 pg_locale.c leaves the version result NULL for libc C. The builtin C
provider instead returns version1, so provider code must equalc, notb.
With the two template preconditions and no explicit COLLATION_VERSION, expected
new stored and actual versions are both JSON null.
[pg_locale.c, lines1629–1671,1723](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/backend/utils/adt/pg_locale.c).

The source conclusion is conditional on upstream17.6 behavior. It does not prove
the installed image has identical patches or that template0 retains its initial
contents. No new query, version diagnostic or template connection occurs here.
No ICU/en_US assumption is retained. C selection provides no human-language
collation parity with the source archive or another installation. Later
restore/native proof must assess its compatible declared use.

## Exact field sets and types precede any consumer

This is a projection contract, not operational SQL. All fields below must exist.
Missing/extra fields, unexpected NULL, duplicate envelope keys, strings standing
for numbers/booleans, and default-filled objects refuse. OID means an integer
in1..4294967295, never bool. PUBLIC's ACL grantee0 is the sole explicit exception.
Counts are nonnegative integers. Text has no implicit trimming/case folding.
SQL OIDs are emitted as int8; SQL names/provider chars become text. NULL becomes
JSON null, not empty text/array/object. SQL bool remains JSON bool.

Use separate fixed objects for identity, lookup profile, properties and empty
inventory. Do not add fields to or convert the existing full schema2 SCOPE.
The catalog type mappings come from the REL_17_6
[pg_database](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/include/catalog/pg_database.h),
[pg_extension](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/include/catalog/pg_extension.h)
and [pg_db_role_setting](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/include/catalog/pg_db_role_setting.h)
definitions.

### Precreate identity and named lookups

| Object/field | Type | Prospective gate |
| --- | --- | --- |
| catalogIdentity | Existing complete IDENTITY object | postgres/OID5; SYS7683856985084612646; session=current supabase_admin/OID10; postgresOID16384; PG170006; fresh positive backend PID |
| creator | {name:text,oid:OID,superuser:bool,canLogin:bool,createdb:bool} | namesupabase_admin,OID10,superusertrue,canLogintrue; record createdb as actual bool, do not requiretrue under the superuser path |
| owner | {name:text,oid:OID,superuser:bool} | namepostgres,OID16384,superuserfalse; owner login/CREATEDB is not required for ownership |
| databaseOwnerRole | {name:text,oid:OID,superuser:bool,canLogin:bool} | Fresh named lookup pg_database_owner; bind resultingG and verify the existing built-in role identity; superuserfalse/canLoginfalse. Do not infer its OID from ACL text |
| tablespace | {name:text,oid:OID} | Fresh named lookup pg_default; bind resultingT, no guessed OID |
| permissions | {canSetOwner:bool,canCreateInTablespace:bool} | Bothtrue, checked for actual creator/owner/T |
| template | Exact TemplateProfile object below | Fresh template0 row, isTemplatetrue, ICU rulesnull and stored versionnull; no template connection |

The selected superuser route satisfies upstream creation/SET-owner checks;
tablespace permission also applies. No membership, SET ROLE, grant or role repair
is proposed. Explicit permission booleans are reads, not permission changes.
[CREATE permissions](https://www.postgresql.org/docs/17/sql-createdatabase.html),
[role checks](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/backend/utils/adt/acl.c).

TemplateProfile has exactly{name,oid,owner,ownerOid,encoding,collate,ctype,
localeProvider,icuLocale,icuRules,collationVersion,actualCollationVersion,
tablespaceName,tablespaceOid,isTemplate,allowConnections,connectionLimit,acl,
settings}. Types follow the corresponding database-properties fields below;
name replaces database. Name must betemplate0, isTemplatetrue, icuRulesnull and
collationVersionnull. Other fields are actual retained metadata, not the new
target's expected defaults. No extra template fields are implicit.

Do not require template0's actual provider version to be NULL: an ICU template
can have an actual version while its stored version is NULL. No template
schema/extension state is inferred from this pg_database row. For G, verify the
fresh name/OID against the source-defined built-in pg_database_owner identity,
not just any same-named role. Its upstream catalog constant is6171, a source
reference, not a captured result. G remains UNCAPTURED until the fresh lookup
agrees; no installed lookup has occurred here.

### Complete new database properties object

| Field | SQL origin/type | Selected result |
| --- | --- | --- |
| database | datname/text | openplan_budget_native_9c47bd610f2a49e8a35c706d |
| oid | oid/int8 | Positive actual CREATE-ACK OID only; equal on target and final catalog readback |
| owner, ownerOid | datdba joined to pg_roles/text,int8 | postgres,16384, equal fresh owner lookup |
| encoding | encoding through pg_encoding_to_char/text | UTF8 |
| collate,ctype | datcollate,datctype/text | C,C |
| localeProvider | datlocprovider/text | c, meaninglibc |
| icuLocale | datlocale/text-or-null | null; retain this existing alias explicitly, not an ICU value |
| icuRules | daticurules/text-or-null | null |
| collationVersion | datcollversion/text-or-null | null |
| actualCollationVersion | pg_database_collation_actual_version(oid)/text-or-null | null |
| tablespaceName,tablespaceOid | dattablespace joined by OID/text,int8 | pg_default,T |
| allowConnections | datallowconn/bool | true |
| connectionLimit | datconnlimit/int4 | -1 exactly, not null/0/infinity text |
| isTemplate | datistemplate/bool | false |
| acl | datacl/aclitem[] rendered as nullable text array | null exactly |
| effectiveAcl | Ordered ACL-row array defined below | Exact five DB rows |
| settings | {rows:integer,digest:32-lowercase-hex-text} | rows0,digestd41d8cd98f00b204e9800998ecf8427e |

This selects all CREATE options listed by root, with TEMPLATE template0 and no
explicit OID or COLLATION_VERSION. It omits ICU/BUILTIN locale/rule options.
Use the explicit named tablespace and selected flags, not defaults inferred from
an example or an earlier DB. No creation SQL is written in this response.

The prospective property predicate is fixed before creation. First readback
records actual OID/PID and raw evidence, but does not redefine any other expected
value. Property mismatch after CREATE permanently fences that name/OID.

## DB and schema ACLs have different NULL rules

ACL rows have exactly{grantorOid,granteeOid,privilege,isGrantable}.
The two OIDs are integers, privilege is exact text, isGrantable is bool.
Sort expanded rows by numeric grantor/grantee then privilege using C ordering.
Keep multiplicity: extra, duplicate or missing rows refuse. PUBLIC maps to
grantee0 without a pg_roles row. No other role resolution may silently disappear.

The raw database acl remainsNULL. Expand its standard default through the
database-owner ACL default for ownerOID16384, without replacing the retained raw
field. A nonnull raw datacl, even equivalent rights, fails this prospective rule.

| DB grantor | DB grantee | Privilege | isGrantable |
| ---: | ---: | --- | --- |
|16384|0|CONNECT|false|
|16384|0|TEMPORARY|false|
|16384|16384|CONNECT|false|
|16384|16384|CREATE|false|
|16384|16384|TEMPORARY|false|

For public schema, raw nspacl must be a nonnull actual text array. Never apply a
schema default to turn NULL into success. Retain element strings and their order,
SQL array type/dimensions/cardinality and JSON null distinctions as actual
evidence. Do not reconstruct raw ACL text from the expansion or replace it with
a canonical literal. The selected logical ACL has these exact rows:

| Schema grantor | Schema grantee | Privilege | isGrantable |
| --- | --- | --- | --- |
|G|0|USAGE|false|
|G|G|CREATE|false|
|G|G|USAGE|false|

G is the fresh pg_database_owner role OID, not16384 or creator10.
No PUBLIC CREATE, extra grant option, grantor or grantee is accepted.
Raw array NULL, empty array and nonempty array remain different observations.
Root has not selected a prospective raw ACL literal/order; the acceptance rule
is nonnull raw retention plus the exact expanded rows. Thus byte-identical raw
ACL knowledge before creation is not claimed. Zero-rights raw ACL entries are
not independently excluded by expanded rights alone; any additional structural
cardinality gate requires root disposition before authoring.

ACL defaults grant database PUBLIC CONNECT/TEMPORARY and owner ordinary rights.
Expanded default owner entries have grantablefalse; ownership still carries
implicit grant options. Superuser GRANT uses the object owner as grantor.
[acl.c, lines781–785,831–862,5032–5051](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/backend/utils/adt/acl.c).

Upstream initial public owner ispg_database_owner. initdb grants PUBLIC USAGE
before cloning template0, materializing nspacl from the owner default. This
supportsG as grantor and the prospective three rows. It does not prove this
installation has those rows.
[pg_namespace.dat](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/include/catalog/pg_namespace.dat),
[initdb.c, lines1684–1698,2954–2964](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/bin/initdb/initdb.c).
Older upgraded installations can retain PUBLIC CREATE; the selected strict
oracle rejects that state, without a REVOKE repair.
[Schemas](https://www.postgresql.org/docs/17/ddl-schemas.html).

## Declared empty inventory has exact prospective rows

The inventory object has exactly{schemas,relations,routines,extensions}.
Schemas/extensions are complete ordered arrays within the declared scope;
relations/routines are nonnegative integer counts. Nonsystem means namespaces
whose names do not start with literalpg_, excluding information_schema.
This is a declared object-class boundary, not all-object/whole-installation proof.

- schemas contains exactly one row{name,oid,owner,ownerOid,acl,aclType,
  aclDimensions,aclCardinality,effectiveAcl}. Name ispublic; positive actual
  namespaceOID is retained; owner ispg_database_owner with OIDG.
  aclType isaclitem[]; raw acl is a nonnull text array; dimensions is retained
  text and cardinality is a positive integer. The three expanded rows above
  are exact. No synthetic NULL/default array is accepted.
- relations equals0 across all pg_class kinds in those namespaces.
- routines equals0 across all pg_proc kinds in those namespaces.
- extensions contains exactly one row{name,oid,version,namespace,namespaceOid,
  owner,ownerOid,relocatable}. Values areplpgsql, positive actual extensionOID,
  version1.0, namespacepg_catalog with its fresh target namespaceOID,
  ownersupabase_admin/OID10, relocatablefalse. No extra extension is accepted.

Fresh namespace/extension OIDs are readback metadata, never guessed authority.
pg_catalog's target namespace lookup must exist and match the extension row.
The schema ACL grantorG and extension owner10 intentionally differ from the
database owner16384; cloning does not imply ownership reassignment to the new
database owner.

plpgsql.control specifies1.0,pg_catalog and nonrelocatable. initdb installs it
before template0 is copied. extension.c records the installing user's OID.
The bootstrap role's upstream OID is10; its initialization name is replaceable.
The selected installed name must still be freshly verifiedsupabase_admin.
[plpgsql.control](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/pl/plpgsql/src/plpgsql.control),
[extension.c, lines1373,1550–1555,1770–1773](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/backend/commands/extension.c),
[bootstrap role](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/include/catalog/pg_authid.dat).

This is source justification for a strict prospective refusal, not proof of the
unqueried template's current schema or extension owner. Installed patches,
upgrades or template edits can produce a mismatch. After CREATE, such a mismatch
fences the new target without repair/adoption/retry. Other object classes,
extension member definitions and complete installation semantics remain unproved.

## Settings and phase joins retain the accepted privacy boundary

Use exactly the reviewed schema2 SETTINGS_SUMMARY expression, now also for the
new database: full per-database rows, ordered bysetrole, server-side full-row MD5
including setconfig SQL type and dimensions. Do not serialize raw setconfig or
filter empty/NULL rows before hashing. A row with NULL/empty settings still counts.
Zero rows must produce the selected empty digest through that fixed expression,
not a client-side default. The existing sql.py hash is
f9f612ed9f411f4347566b0d0d0d442049e89be0af81882f5014c1e04352df90.
MD5 collision/guessing and the independent native settings matrix remain limits.

The four-phase footprint stays unchanged. Before obtains the fresh role,
tablespace and template metadata within its single maintenance read. Repeat the
selected gates in the same-backend pre-CREATE guard. CREATE ACK and target/final
catalog reads join the actual new OID, owner, tablespaceT and full DB properties.
The target read alone captures its schema/extension raw inventory; no claim of a
second target-schema observation or hostile-writer continuity is made.
Full protected SCOPE stays on maintenancepostgres, preserving its established
ordering/digest context rather than evaluating it under the newC database.

No root authority/time window, runtime source, query or harness is created.
A typed missing future lookup/target OID stays missing until actual capture.
The accepted OBSERVE proves no current reservation. Old failure tiers and all
prior packet hashes stay fixed. Root must dispose these source preconditions and
raw-ACL interpretation before any further consumer authoring or operation.
