# Three wrapper setup findings corrected in preparation

October 16, 2026. This candidate corrects the three P2 findings in independent
review `332925ed4c9763300d846101293f60a6e0156448`. It remains **PREPARATION ONLY**.
Root must obtain a new independent review before native admission. Root alone
may later allocate and execute. No native stage has been admitted or executed.

The assigned branch starts clean at wrapper candidate
`d20e58787072ca05b7414c26fe16355f20056d49`, whose source remains in Git and the
unchanged original private packet. Six existing wrapper source files change;
new response, controls and bindings live in this report directory. All new
private work lives under
`/home/nathaniel/.local/state/openplan/a0-usage-limit-native-wrapper-20261016-r2`.
The earlier source review `579c496` remains a separate, unchanged source verdict.

I agree with all three findings. The previous source generation and pure guards
could not establish these composed setup paths. No disagreement is suppressed,
and no old test, admission, report, trial or native acceptance grade is rewritten.

## P2-1: manager and child requests have separate durable namespaces

`launch()` reserves the stage, then a `manager` namespace before constructing its
real transport. The child `main()` separately reserves `controller`; the real
`Controller` transport writes there. Both can reserve `request-001` exclusively.
Case error and restoration readers now use the child's actual transport root.
The stage's intent, child completion and manager-terminal acknowledgement stay
separate. Every request retains its original exclusive intent, returned process
identity, input, streams, exit code and hashes. `journal.py` is unchanged.

The inert integration composes real `launch()`, `main()`, `Controller.run()` and
both real `Transport` instances. Only subprocess execution and native observation
boundaries are replaced. The test does not replace a transport constructor with
an exception. Successful setup retains one manager request and seven child
requests in separate directories. Controls inspect complete request custody.

A simulated lost manager acknowledgement occurs after child completion. It
retains the completion and unknown manager outcome, refuses stage retry and
refuses a successor. An independently simulated child process failure retains
its failed streams and prevents completion/manager acknowledgement and retry.
These are inert protocol observations, not actual systemd or native operation.

The targeted namespace fault sends the child into `manager`, reproducing the
specific exclusive `manager/request-001` collision. Only that path becomes the
named composition assertion. Removing manager acknowledgement separately fails
its named assertion. Arbitrary setup exceptions cannot count as these kills.

## P2-2: provider refusals use matching owned fixture rows

The r2 plan has distinct Claude and OpenCode connection, request, turn and
attempt UUIDs. Their new synthetic connections use the corresponding provider
and account mode. Their turns reference those exact six-field identities.
Claude uses `claude-owned`; OpenCode uses `owned-model`. Both satisfy the named
model patterns in the retained migrations. Each connection has its own newly
derived synthetic digest. The finish call uses that connection's exact token
digest and its turn/attempt, with a null user argument for native callers.

The fixture builder emits the corresponding connections and turns. Refusal
cases select those rows directly and make no provider-changing UPDATE. Their
prepared validator and finish assertions still require rejection of a version 2
Codex limit report, with expected SQLSTATE `22023`. No FK, model, caller, receipt
or service-only check is weakened. SQL18 and its configuration remain unchanged.

The pure control reads the actual Claude/OpenCode migrations, extracts the named
model patterns and audits the generated INSERT columns/values, six-field FK
tuples, provider modes, emitted seed inclusion, validator row and finish caller.
It also checks that no UPDATE/ALTER/DROP/DISABLE appears in those refusal cases.
This finite grammar audit covers the specified source constraints and caller
fields. It is not a PostgreSQL parser or a complete retained-schema validator.
The production functions have not been reached natively.

Four targeted faults exercise crossed connection provider, invalid Claude model,
invalid Claude account mode and a wrong finish token. Each fails its corresponding
named assertion before the campaign accepts the fault as detected.

## P2-3: caller types resolve through pg_catalog

`fixture.jsql()` emits `::pg_catalog.jsonb`. Caller-side casts, temporary helper
declarations, API case variables, snapshot declarations and signature lookups
now qualify their built-in types. Boolean uses the catalog name `pg_catalog.bool`.
Application composite types remain explicitly in `public`. The original SQL18
bytes, production function declarations and pinned proconfig are not rewritten.

The shadow domains and temporary application relations remain. The caller does
not set a search path that would hide them. An inert test composes the real
`Controller.case('shadow')` input construction and private journal with the real
builders. It audits that input, every ordinary case, emitted fixture, authored
caller source, helper SQL and function signatures. The production validator and
finish calls remain in the assembled input. A future native run must establish
that PostgreSQL resolves and reaches them.

Targeted faults remove catalog qualification from the JSONB receipt cast, an API
variable and a validator signature argument. Each fails its named assertion.
The source audit cannot demonstrate temporary-schema resolution, compilation,
service privileges or actual rollback in PostgreSQL.

## New r2 bindings preserve the original packet

The corrected controller points only at the new r2 private root and reads new
`bindings/`. The original manifest formats and seals are untouched. New binding
hash/symlink refusals receive actual filesystem fault controls and targeted
guard-omission controls, with exact file/mode restoration. Historical tests are
not rerun or regraded. `prepare.py` builds the new runtime copies, source/package
bindings, new proposed target, inventory and 56 concrete SQL artifacts.

The corrected inventory retains 70 stages, 50 ordinary SQL cases, five native
mutation controls and eight concurrency cases. The new `openplan_a0_limit_<24hex>`
name is a proposal, not an allocation. The retained419 dump, reviewed17 then
candidate18 sequence, fixed container/image, source exclusions, role checks,
resource limits, finite SQL/concurrency bounds and no-retry contract remain.
No original database becomes a target, and no419 downgrade is prepared.

Before/after inventories cover the entire original private root: 1,393 file and
directory entries, including all 1,052 original evidence files. Every byte,
length, mode and entry remains unchanged. The 56 original SQL artifacts and
original package seal remain unchanged. `preservation.json` binds the actual
snapshots and canonical equality. The review's full 365-entry private evidence
inventory and all selected report/evidence pins also match. An initial JSON
inspection encounters one intentionally malformed retained input; byte/mode
verification succeeds without reclassifying or repairing it.

## Checks have limited, explicit claims

The final campaign has 16 trials: baseline, three harmless comment survivors,
11 intended assertion failures and a restored run. Mutations operate on new
private source copies. `finally` restores exact bytes; every restored hash
matches its assigned original. The three seams and new binding guards receive
their own harmless/fault coverage. `controls.json` binds the assertions, exits,
restored subject hashes and private logs. No arbitrary nonzero exit counts as
an intended fault.

The first r2 baseline stops because the inert SQL output uses a JSON spacing
form outside the wrapper's accepted PostgreSQL/compact forms. The fake output
is corrected to the compact form. No production guard is relaxed, no native
SQL error is inferred and that trial counts as no kill. Its driver, logs and
subjects remain. Trial02 then passes the three seams. Trial03 adds binding
hash/symlink counterfactuals and passes all final trials. Earlier success and
failure evidence remains intact.

Pure checks wait serially on the shared compiler flock, including while root's
separate preview holds it. They request 1 GiB maximum memory, zero swap and
50 percent CPU; the final unit reports 44.4M peak memory and zero swap.
The direction check passes with its dated reminders intact. It uses
`npm_config_update_notifier=false`, `npm_config_audit=false`,
`npm_config_fund=false` and new private npm cache/log paths. It reports 135.3M
peak memory and zero swap. No dependency installation or donor cache is used.
Python compilation, shell syntax and byte/mode/seal checks cover preparation.

The private r2 launcher returns `MISSING_ROOT_ADMISSION:observe` before transport.
Neither real private root has an admissions or native stages directory. Inert
test admissions exist only below marked control fixtures. Actual admin/socket
identity, system identifier, allocated OID, native installed definitions/grants
and fresh independent approval remain missing. No credential file or platform
stand-in is invented to fill them.

No database, SQL parser/execution, Docker, role, provider/account, network,
browser, application service, build, full suite, install, push, PR, release or
nested delegation runs. Only bounded pure/direction check units run locally.
There is no native pass. Actual manager custody, physical interruption durability,
schema compatibility, role refusal, shadow resolution, RLS, concurrency,
restoration, route-to-database retention, reader/UI, provider authenticity and
clean install/recovery remain unproved. T1, T15 and full v1 remain open.
