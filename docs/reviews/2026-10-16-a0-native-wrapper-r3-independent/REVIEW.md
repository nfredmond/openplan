# Round 3 approves the bounded source correction

October 16, 2026. Independent preparation/source review of exact candidate
`53e17b03b48e07a564346487adb55aadd93c2632`.

**Disposition: scoped source approval. P2-R2-1 is addressed at the source and
inert composition boundaries. No new P1 or P2 source finding is established.
This is not native admission, allocation or acceptance. Root alone decides
later admissions and executes one stage per call.**

The three original P2 findings remain addressed at their reviewed source
boundaries. Original review `332925ed4c9763300d846101293f60a6e0156448`, response
`3c79ca18f344adcceaaca61c20ec367feb94b513`, Round 2 review
`857453290c6c490beede5f328079243e0fb091fd`, retained failures and independent
objections remain unchanged. This verdict does not amend application source
review `579c496` or promote the wrapper's evidence tier.

## The manager request now carries its derived location

`journal.Transport.start()` has a keyword-only `manager` selector. It builds
fixed PATH, HOME and LANG values. Only a selected manager request adds
`XDG_RUNTIME_DIR=/run/user/<os.getuid()>`. `Transport.run()` forwards the selector;
the sole real `launch()` request selects it. Ordinary requests retain exactly
three environment keys. No inherited DBUS address, runtime directory, provider
credential, PostgreSQL password or Docker configuration supplies the location.

The exclusive request intent records this exact environment before `Popen`.
The correction keeps the manager/controller request namespaces, durable input,
returned process identity, stream receipts, terminal acknowledgement and retry
fences. Only `controller.py` and `journal.py` change in the existing runtime
directory. The changed root and unit prefix identify the new r3 packet.

The installed offline systemd reference and library evidence explain why a local
runtime-directory location is necessary. Supplying that location addresses the
Round 2 source defect. It does not establish that the directory exists, has the
right ownership, contains a usable socket or authenticates this user. The
correction chooses the real UID returned by `os.getuid()`, not HOME, caller JSON,
a supplied runtime path or another user's UID. This fixed local same-user
wrapper does not promise an alternate transport for unusual UID arrangements.
Actual identity and manager operation still require later observation.

## Independent controls exercise the composed boundary

A new private copy reproduces the candidate's 24-trial campaign. It uses real
`launch()`, child `main()`, `Controller.run()` and both real transports. Subject
`Popen` and native observations remain replaced. Four harmless comments survive;
18 faults fail their named assertions; baseline and restored baseline pass.
Every copied source restores its exact bytes and modes. Mutated source inputs,
executed hashes, streams and outcomes remain private before restoration.

Seven faults remove the bus location, omit the launch selector, select the wrong
UID, add a manager authentication key, leak the location to ordinary requests,
inherit the surrounding environment or omit the environment intent. The other
11 retain the binding, request namespace, acknowledgement, provider tuple/model/
mode/token and caller type counterfactuals. Arbitrary nonzero setup exits do not
count as named kills.

An additional six-trial independent campaign supplies fake real UIDs 0, 1000,
4242 and 65534 at the inert boundary. Baseline, harmless comment and restored
baseline pass. Selecting the fake effective UID, hardcoding 1000 or making the
selector positional fails its named assertion. These are simulated UID values,
not changed operating-system identities or proof that any associated bus exists.

A separate inert `Popen` raises a synthetic manager-unavailable `OSError` during
actual launch composition. The request retains its failure and exact environment;
no child completion or manager acknowledgement appears. The second launch refuses
the exclusive stage reservation, and the successor refuses missing completion.
Only one inert dispatch is reached. This preserves the intended fail-stop behavior;
it is not an observed manager error or an instruction to retry a native stage.

The manifest checker also has a harmless mtime survivor, named byte/mode/symlink
failures and exact restoration. The bounded runner guard receives a harmless
survivor and a guard-omission control in private pure code. No unbounded test
execution is used to test its refusal.

## Prior setup corrections remain within their source claims

The real manager and child transports reserve separate namespaces. Lost manager
acknowledgement and child failure retain their distinct fences. Claude and
OpenCode refusal rows use their matching six-field connection identities, modes,
models, token digests, turns and attempts. Their native finish caller has a null
user argument and matching connection/token. Neither refusal case changes the
Codex row's provider. The retained FK and model rules remain intact.

Caller-side built-in casts, declarations and signature lookups use `pg_catalog`.
Temporary application relations and JSONB/UUID shadow domains remain. The actual
`Controller.case('shadow')` construction includes the two production calls.
SQL18 still gives both functions explicit `pg_catalog,public,pg_temp` ordering.
The effective preceding finish configuration includes migration
`20261014000032_application_temporary_schema_order.sql:60`, not just its earlier
CREATE. Service-only grants and actual role-denial probes remain prepared.
These checks do not establish PostgreSQL compilation, complete fixture
compatibility, role refusal or actual production entry.

## Exact inputs and retained custody match

The assigned checkout starts clean at
`05dd3e8da4a4572437f06e771b0a2477873e681f`, branch
`t3/a0-native-wrapper-r3-independent-review`, in
`/home/nathaniel/.t3/worktrees/openplan/t3-73218528`. A successful local ancestry
check precedes its authorized fast-forward to exact `53e17b0`. The author
checkout at `/home/nathaniel/.t3/worktrees/openplan/t3-a858767e` is clean at that
commit when inspected. Live thread inventory confirms root, this review and the
separate budget and418 bootstrap children. No nested work occurs.

Ownership covers only this new report directory and
`/home/nathaniel/.local/state/openplan/a0-native-wrapper-r3-independent-20261016`.
AGENTS, planner-writing, prove-it, Supabase source guidance, contract, sole roadmap,
capability matrix, current direction review, known issues, architecture, original
wrapper source/report, both reviews, full responses, usage-limit receipt/correction
and native boundary receive review. Relevant SQL18, preceding finish/configuration,
provider constraints, grants, RLS and helper pins receive source inspection.
The task's explicit no-network/no-database boundary excludes operational skill
steps. No dependency donor, isolation helper, installation or npm execution is
needed. Earlier direction-check evidence remains dated evidence, not a new run.

All 15 current response public pins, 4,746 r3 private pins, two changed-runtime
pins and 61 selected private pins match. The 13 r2 public/3,416 private and two
Round 2 review public/2,253 private pins also match. The current bindings match
506 source pins, nine runtime files, five binding files and seven preceding
helpers. Counts overlap and are not distinct artifacts. All 56 SQL artifacts
rebuild byte for byte. Inventory remains 70 stages, 50 ordinary cases, five
native mutation controls and eight concurrency cases.

Package SHA-256 is
`5f714981a7186862938348a762f2ea94277c80baf40ef283eec3eef590ff1101`;
plan SHA-256 is
`8f3981e60f45e169aff751a7307105df28d0e5610d69475f834872e44917a1c0`.
Application tree remains `d577a9cd955018b3253f42b3d9af2a96a9a10b53`, connector
`228ce912b1cf63dba408445422dc6e2b690d91f4`, source base
`f8a571bb0a18b8b6501870acb5ef1e760d487e1c` and SQL18 SHA-256
`655e625878b3e62f332a7f17d6e126879813cc2bf881ca745593978d8eed6559`.

Protected snapshots match entries, kinds, bytes and modes for the original root
(1,393 entries), r2 (4,386), prior independent proof (2,831), r3 (5,994) and the
subject/response source directories. The r3 supplied historical before/after
inventories also match independently. No existing proof is rewritten, repaired
or regraded. Read-path mistakes during document retrieval are retained separately;
they are not test failures or mutation kills.

## Root admission and native acceptance remain separate

The actual r3 root refuses `MISSING_ROOT_ADMISSION:observe` before any intercepted
subject `Popen`. It has no real admissions or stages directory. The target
`openplan_a0_limit_23a0fea0c300fe8f2044eceb` remains an unallocated proposal in
this review. Inert admissions exist only in new marked private test fixtures.

The fixed target command scope, protected database exclusions, original catalog/
role/configuration comparisons and retained419 then17 then18 sequence remain.
Actual source identity, container/image, socket/admin, system ID, target OID,
preceding finish and installed function definition/proconfig/ACL inputs still
need their specified later observations and admissions. Placeholder pins do not
supply them. The bounded representative fixture does not acquire an invented
whole-installation or clean418 recovery prerequisite from this review.

The source prepares rollback, temporary-object/backend absence, complete target
table/sequence digests and exact function restoration. Protected database contents
are not independently rehashed. Concurrency prepares finite two-session ordering,
not every interleaving or committed races. Synthetic local claims exercise a
future RLS boundary, not current JWT authentication.

All new Python tests run through expressly authorized user-manager TEST units
with 1 GiB memory, zero swap, CPU50, finite RuntimeMaxSec and the shared compiler
flock. Actual cgroup limits are read in each unit. Composition peaks at 56.9M,
verification at 97.5M and UID checks at 21.5M; each terminates zero with zero swap.
These harness units do not admit or exercise a subject native stage. Unit/PID
receipts are retained; omitted invocation IDs are not invented.

Hash comparisons detect retained changes, not all transient effects or power-loss
durability. Inert subprocess/native replacements cannot prove real Git, systemd,
Docker, PostgreSQL, socket, role, system-ID/OID or provider behavior. Finite SQL
source scans are not a complete parser or schema oracle. The wrapper remains a
trusted same-user mechanism, not protection against a hostile local owner.

No subject transport, SQL/database, Docker, network, browser, provider/account,
application service/build, install, push, PR, integration merge or release runs.
The authorized local fast-forward is the sole merge. Root's cache/schema proof
and disk/RAM hold remain separate. Route-to-database retention, reader/UI,
desktop/390px journeys, provider recordings, CLI compatibility, clean418 install/
recovery, human/scientific acceptance, T1, T15 and full v1 remain open. Generic
Codex reset timing remains unknown. Scoped source approval supplies none of those
missing claims.

The final custody unit also terminates zero, with 89.7M peak memory and zero swap.
It repeats protected inventory comparisons after the UID/failure probes and adds
an explicit `bounded-runner-refusal-missing` failing oracle for guard omission.
Earlier private control receipts remain intact. This fourth Python TEST unit
uses the same limits and flock. The final offline reference check also matches
the installed manual, systemd-run executable and shared-library bytes to the
Round 2 evidence, without calling their bus APIs.
