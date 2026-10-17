# Fixed projections precede any consumer implementation

These are proposed SELECT shapes for source review. They are not a runnable
script, prepared operation or admission. No query below has been parsed or sent
to PostgreSQL. The future consumer must add the declared section/count/byte
limits, fixed transport and exact authority gates before root reviews its code.
No SQL value or captured definition becomes executable input. Missing source
closure prevents fixture launch, even if catalogue capture exits zero.

The six literal roots are auth.users, public.workspaces,
public.workspace_members, public.projects, public.assistant_provider_connections
and public.assistant_provider_turns. Every structural section repeats this fixed
root relation CTE; it creates no temporary table or function:

```sql
WITH roots(name) AS (VALUES
 ('auth.users'),('public.workspaces'),('public.workspace_members'),
 ('public.projects'),('public.assistant_provider_connections'),
 ('public.assistant_provider_turns')),
targets AS (SELECT name,pg_catalog.to_regclass(name)::oid AS oid FROM roots)
SELECT name,oid FROM targets ORDER BY name;
```

Exactly six distinct nonnull OIDs and literal names are required. A partial
catalogue does not classify a missing object as absent fixture data. Foreign-key
referenced relations and dependencies extend the structural projection under a
reviewed finite allowlist; they never extend the target database or row-query scope.

## Identity and no-write session

The owned backend establishes the fixed database/OID/system and
session_user=current_user=supabase_admin, then a positive typed backend PID,
UTF8, effective-on setting and read-only transaction state. The design uses
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY with finite local timeouts and
fresh physical lines. It does not switch role or invoke auth.uid in this stage.
Capture only these controlled configuration values; exclude arbitrary settings.

```sql
SELECT pg_catalog.json_build_object(
 'database',current_database(),
 'oid',(SELECT oid::pg_catalog.int8 FROM pg_catalog.pg_database
        WHERE datname=current_database()),
 'systemIdentifier',(SELECT system_identifier::text
                     FROM pg_catalog.pg_control_system()),
 'sessionRole',session_user,'currentRole',current_user,
 'pid',pg_catalog.pg_backend_pid(),
 'scs',current_setting('standard_conforming_strings'),
 'clientEncoding',current_setting('client_encoding'),
 'serverEncoding',current_setting('server_encoding'),
 'readOnly',current_setting('transaction_read_only'),
 'serverVersionNum',current_setting('server_version_num'));
```

A current backend PID is not the historical native18 PID. No start-job identity
is treated as completion. Every later section stays in this same owned backend.

## Role, membership and effective rights

Project only oid, rolname, rolsuper, rolbypassrls, rolinherit and rolcanlogin
from pg_roles. The roots are the five named roles plus all captured table/schema/
function owners and ACL grantees/grantors. Compute and capture the complete
relevant pg_auth_members closure with roleid/member/grantor/admin_option/
inherit_option/set_option, bounded with a full-count sentinel. Include effective
pg_has_role membership/usage/set answers. Unknown names, OID mappings or closure
edges refuse. Do not read rolpassword or rolconfig.

For every required role and target relation, project these builtin answers:

```sql
SELECT r.oid AS role_oid,r.rolname,c.oid AS table_oid,c.relowner,
       r.rolsuper,r.rolbypassrls,
       pg_catalog.has_schema_privilege(r.oid,n.oid,'USAGE') AS schema_usage,
       pg_catalog.has_schema_privilege(r.oid,n.oid,'CREATE') AS schema_create,
       pg_catalog.has_table_privilege(r.oid,c.oid,'SELECT') AS table_select,
       pg_catalog.has_table_privilege(r.oid,c.oid,'INSERT') AS table_insert
FROM pg_catalog.pg_roles r
CROSS JOIN targets t
JOIN pg_catalog.pg_class c ON c.oid=t.oid
JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace;
```

Here r is restricted to the reviewed complete role set, not every login. Also
capture per-column SELECT/INSERT answers and full table/column ACL, including
NULL versus explicit raw ACL and expanded numeric entries. A table privilege
alone does not establish all column privileges. Capture required function EXECUTE
rights and schema usage for roles that must use policy/trigger/default functions.
The seed's postgres role must have actual current required rights; the catalogue
never tests rights by writing. Inherited/SET-role reachability must be established,
not assumed from session superuser or a raw grantee number.

## Complete six-table structure

Capture the following fixed catalogues with exact field and row sets:

| Section | Exact required fields |
| --- | --- |
| pg_class/pg_namespace | OIDs/names/schema owner, relowner, relkind, persistence, relrowsecurity, relforcerowsecurity, raw relacl and expanded ACL |
| pg_attribute/pg_type/pg_collation | attnum/name/type OID/formatted type/typmod/collation/notnull/identity/generated/dropped, column raw/expanded ACL |
| pg_attrdef | oid/relid/attnum, complete pg_get_expr(adbin,adrelid), dependency OIDs |
| pg_constraint | oid/name/type/relid/confrelid, conkey/confkey, deferrable/deferred/validated/noinherit, complete pg_get_constraintdef |
| pg_index | indexrelid/indrelid/key/expression predicate, unique/primary/exclusion/immediate/valid/ready flags and complete pg_get_indexdef |
| pg_trigger | oid/name/relid/funcid/enabled/internal/constraint relation IDs, complete pg_get_triggerdef and dependencies |
| pg_rewrite/pg_inherits/partition metadata | Full target rewrite rules, parent/child OIDs and partition bounds/routing; unexpected write routing refuses |
| pg_policy | oid/name/relid/permissive/command/full roleOID list, complete USING and WITH CHECK via pg_get_expr |
| pg_default_acl | oid/role/schema/object type/raw ACL/full expanded numeric ACL, including applicable global namespace0 |

Do not filter out internal triggers, disabled triggers, restrictive policies,
partial unique indexes, generated columns or implicit FK relations. The presence
of an unreviewed insert effect is not a license to expand the footprint.
Projection helpers are builtin catalogue functions, not the captured application
functions. Values remain privately retained and bounded; no setting or row value
is printed to the conversation.

## Function roots and closure

The initial function OIDs include every pg_trigger.tgfoid, function dependency
from target constraints/defaults/policies, and auth.uid(). Include auth.jwt or
other claim readers if actual source references them. For each selected function:

```sql
SELECT p.oid,p.pronamespace,p.proname,p.proowner,p.prolang,p.prokind,
       p.prosecdef,p.provolatile,p.proisstrict,p.proleakproof,p.proparallel,
       p.proargtypes,p.proallargtypes,p.proargmodes,p.proargnames,
       p.pronargdefaults,p.proargdefaults::text,
       p.prorettype,p.proretset,p.proconfig,p.proacl,p.prosrc,p.probin,
       pg_catalog.pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_catalog.pg_get_function_result(p.oid) AS result,
       CASE WHEN p.prokind IN ('f','p','w')
            THEN pg_catalog.pg_get_functiondef(p.oid) END AS definition
FROM pg_catalog.pg_proc p
WHERE p.oid IN (/* source-reviewed numeric OID set derived from captured roots */);
```

The placeholder is deliberate, not a psql variable interpolation or executable
empty-list fallback. The future source may construct only typed numeric OIDs
from the captured and root-reviewed allowlist. Capture full config/ACL and body
for every node and explicit SHA/length identities. Aggregate/window/builtin or
extension leaves receive an explicit source/version disposition; unsupported
kinds refuse, rather than letting pg_get_functiondef error stand in for closure.

Record pg_depend edges from pg_attrdef/pg_constraint/pg_policy/pg_trigger/pg_proc,
and type/operator/sequence dependencies. Capture extension membership/version
and referenced structural type/domain/collation details. Compare these edges
with an explicit source reference ledger. pg_depend does not supply complete
PL/pgSQL/dynamic SQL call graphs. Unresolved calls/relations/claims readers or
opaque leaves keep sourceClosureComplete false. No consumer currently exists to
perform or attest that classification.

## Exact absence predicates return no private values

Use the original plan's two actor UUIDs and primary workspace/project/connection/
request/turn/attempt IDs. Check proposed actor IDs and normalized email uniqueness;
primary workspace ID and slug; project ID and any actual unique keys; connection
ID, token-hash uniqueness and tuple; turn ID and (user_id,request_id). Derive the
two handle_new_user slugs from exact reviewed trigger source, never guessed runtime
behavior. Test those slugs before actor insert. Current constraint/index metadata
must establish all additional unique/exclusion keys and their exact predicates.
Unknown extra keys or expression semantics refuse.

A projection returns fixed check labels and integer conflict counts or booleans,
not existing emails, tokens, user rows or credentials. Values enter future SQL
only from the sealed plan with reviewed strict typing and setting-independent
encoding. No donor lookup, ON CONFLICT reuse, approximate prefix or newly sampled
identity is permitted. Absence is a current precondition inside a later owned
transaction too; this historical catalogue alone cannot ensure future absence.

## Maps, history, definitions and protected scope

Use SELECT-only full-map construction with an exact typed relation inventory and
safely quoted two-part identifiers. Compare all383 labels before and after.
Reject duplicated/ambiguous labels or relation-kind changes. Preserve all376
ordinary digests, six sequence last_value/log_cnt/is_called objects and census.
Do not invoke nextval or use CREATE TEMP TABLE as in the inherited snapshot.
The full generated SELECT must be pinned/reviewed before any future operation.

History and exact18 row use the already reviewed independent projections by
source; definitions use the full accepted027 projection and its source oracle.
No history exception applies to a read-only stage. Protected scope can be
projected as a digest of the identical inherited scope JSON text, compared with
SHA256 of actual retained request011 stdout excluding its single terminal LF.
That byte oracle must first prove identical source construction and formatting;
otherwise keep the scope projection pending. This avoids exporting global setting
values or role secrets. Do not compare a freshly generated digest with itself.
The exact source composition is given below; its native parsing and formatting
behavior remains unproved until separately admitted catalogue evidence.

Every query needs section/full-count/length sentinels and hard aggregate byte/time
limits from CATALOGUE_DESIGN. An oversized body, missing section or unsupported
edge is a retained refusal. No silent truncation, dynamic captured-code execution,
write probe, source query to another database or permission repair is allowed.

The identical inner scope expression is taken from actual18 request011 input.
Its exact retained stdout byte oracle, after removing one terminal LF, is SHA256
450162489323f8e76e68614e7411001098892984e38d265ae6f2ed2e03bc7371. No normalization occurs. Proposed projection:

```sql
SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to((json_build_object('databases',(SELECT json_agg(json_build_object('name',datname,'oid',oid,'owner',datdba,'acl',datacl,'config',(SELECT json_agg(to_jsonb(s)) FROM pg_db_role_setting s WHERE s.setdatabase=d.oid)) ORDER BY datname) FROM pg_database d WHERE datname<>'openplan_a0_limit_c730358675ac8bb47ac15fdd'),'roles',(SELECT md5(string_agg(md5(to_jsonb(r)::pg_catalog.text),'' ORDER BY oid)) FROM pg_authid r),'memberships',(SELECT md5(coalesce(string_agg(md5(to_jsonb(m)::pg_catalog.text),'' ORDER BY roleid,member,grantor),'')) FROM pg_auth_members m),'globalSettings',(SELECT md5(coalesce(string_agg(md5(to_jsonb(s)::pg_catalog.text),'' ORDER BY setrole),'')) FROM pg_db_role_setting s WHERE setdatabase=0)))::pg_catalog.text,'UTF8')),'hex') AS retained_scope_sha256;
```

No global setting value or password leaves this projection. Selected role/setting
rows remain hashed internally as in original source; no raw values are printed.
