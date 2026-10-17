# Empty-root guard preparation excludes the archive

October 16, 2026. SOURCE ONLY. ROOT chooses the empty-root alternative from
ARTIFACT01_SOURCE_DISPOSITION.md. Artifact01 remains FAILED1. Its request,
scripts, manifests, grant, output, streams, seals and the source disposition
remain unchanged. This packet neither explains its unretained namespace nor
retries that attempt.

Author remains T3 `gpt-6.1-sol` at high, assigned worktree
`/home/nathaniel/.t3/worktrees/openplan/t3-532d34c8`, branch
`t3/land-use-context-geography-correction`, commit
`cd9f210ce50a38125fac9b42a2a9d28ca0eeed45`, application tree
`88ba8fdeec9326b2f2253ddbe9e49c67a8269ee8`. ROOT reports separate abbreviated
source b1/app748379/424. These abbreviations are not independently expanded,
rebound to author source, or promoted to installed history.

Only the new private `empty-root-source-preparation-r1/` and additive public
`EMPTY_ROOT_GUARD_*` files belong to this preparation. No prepared subject is
imported, compiled or executed. No test, dependency, bwrap, manager, lock,
loader/tool, archive, database, SQL, socket, Docker, Auth or browser operation
runs. No target, grant, admission or commit is created. ROOT's publication
checks own the compiler queue. Their release would not authorize this request.

## The static paths fit an explicit namespace

The new INPUT_PATH_MAPPING.json retains all 1,248 original input entries,
including their exact paths, resolved paths, lengths, hashes, modes and UID/GID.
It maps each entry to a specific mount source and destination. It does not copy
or rehash the external corpus during preparation.

| Retained inputs | Proposed mapping |
| --- | --- |
| 1,240 files resolving under `/usr` | Fixed `/usr` tree bound RO at `/usr`. |
| Six exact old private source/closure files | Individual RO binds at their original absolute paths. They remain inert input bytes. |
| One copied `pg_restore` binary | Individual RO bind at its pinned absolute path. Hash and metadata only; no invocation. |
| One installed Python source file | Individual RO bind of `/etc/python3.14/sitecustomize.py`, preserving the existing `/usr/lib/python3.14/sitecustomize.py` link target. |

The 155-byte Python file contains the installed apport exception-hook source,
not application configuration or credentials. Its retained SHA is
`43d81125d92376b1a69d53a71126a041cc9a18d8080e92dea0a2ae23be138b1e`.
Python uses `-I -B -S`, so this module is not selected by site initialization.
It is exposed to preserve the complete old input population. No application
`.env`, PostgreSQL credential file, user configuration directory, or general
`/etc` tree is mounted.

The actual filesystem aliases are `/bin -> usr/bin`, `/sbin -> usr/sbin`,
`/lib -> usr/lib`, and `/lib64 -> usr/lib64`. The proposed namespace recreates
these four literal links. The old library directory is created in the new root;
its 19 literal links point to the retained `/usr` library files. No old library
directory is mutated or bound writable. The new guard checks every original
file's resolved path, bytes, mode and hash, the four aliases and all 19 library
links. Host UID/GID pins are checked separately before entering bwrap, as below.

The original INPUT_PINS manifest is also mounted RO and hash-checked against
d21774e6. Each new source file, mapping and request receives an exact RO bind.
The seven original private files are not exposed through an entire parent
directory. The home/code directory tree consists of fabricated empty parents
and these explicit mounts. The archive has no mount, argument, lookup, stat,
hash or read in this guard-only request. Reading an old request as inert source
does not authorize following the archive path it contains.

The fixed `/usr` tree exposes more files than the 1,240 individually pinned
entries. This is ROOT's selected runtime-tree boundary, not a complete hash of
every `/usr` file or proof of every dynamic loader dependency. Outer interpreter,
systemd-run, flock and bwrap file bytes are pinned as filesystem source. The
retained Python/tool ELF records remain static closure evidence. No ldd, loader,
ELF reader, version or help command runs here.

Source review identifies one ownership distinction in the initial new draft.
The installed bwrap README says user namespaces hide IDs other than the current
UID/GID. Directly comparing host ownership pins to displayed in-namespace IDs
would assume an identity mapping that this lane has not established. The final
launcher therefore validates all 1,248 host resolved paths, file types, lengths,
modes and UID/GID against the exact original manifest before entering bwrap.
It writes a bounded private receipt. The guard verifies that receipt against
the mapping, then checks paths, bytes and modes inside. It retains actual
in-namespace owners, user-namespace identity, uid_map and gid_map as separate
observations. It does not invent an ID translation or claim native access-right
equivalence. There is no ownership repair, grant, chown or namespace fallback.
This is a readback protocol correction, not evidence that any actual owner ID
has changed. Both initial new drafts remain preserved before sealing.

## Build the root before making it read-only

REQUEST.json contains the exact ordered argv, not a shell-expanded command.
Its setup uses these steps:

1. Create a new mount namespace, network namespace and PID namespace. Start
   with a new tmpfs `/`; never bind the host `/`. Drop process capabilities.
2. Bind fixed `/usr` RO, recreate the four aliases, and create empty mount
   targets and ancestor directories within the new root.
3. Bind only the eight exact non-/usr input files, original manifest, and seven
   new source/mapping/request files RO. Recreate the 19 library links.
4. Mount fresh `/proc`, bind `/sys/fs/cgroup` RO, and dev-bind only `/dev/null`.
   `/run` and `/var` are empty directories in the new root. No host runtime,
   Docker, containerd, data volume, workspace, root or whole-device bind exists.
5. Bind the newly created private output RW. Bind its tmp directory at `/tmp`;
   bind its empty HOME RO. The launcher creates these directories exclusively
   after an exact future grant. None exists from this source preparation.
6. Remount `/` RO after assembling all mount targets. Clear the environment and
   set the exact private environment, including explicit PWD. Enter the output
   directory and execute only the new Python guard entry with `-I -B -S`.

Only output, `/tmp`, fresh `/proc`, and the single null mount may be RW. HOME,
cgroup metadata, `/usr`, exact files and the root must be RO. A separate RW
descendant under output or `/proc` refuses. Output/tmp/HOME backing identities
come from the launcher's newly created directories. The guard compares them
inside the namespace. `/dev` must contain only `null`, a character device 1:3.

The retained installed bwrap manual supports tmpfs, RO binds, literal symlinks,
proc mounting, capability dropping and remount-ro. It says remount-ro affects
the specified mount, not all child mounts; child RO/RW flags therefore remain
separately checked. The retained host preparation table has no `/usr` descendant
mount record. That old source observation does not predict the next namespace.
Actual setup, mount topology and alias resolution remain unproved.

## Refuse undeclared raw mounts without classifying visibility

The guard records bounded raw in-unit mountinfo before its first policy check.
It retains up to 2 MiB plus one overflow byte, then refuses an overflow with
partial raw evidence preserved. An unreadable proc file can still prevent raw
capture; its failure and stack are retained when the output remains writable.

The parser retains every raw record. It requires valid IDs, explicit ro/rw
flags, bounded fields, supported path escapes and no duplicate IDs or paths.
There is no hidden-mount exemption, Docker exemption, parent-order inference,
highest-ID rule, prefix permission or path-visibility classifier. Any raw RW
mount outside the four exact exceptions refuses. Any undeclared RO mount also
refuses. Missing required mount points refuse.

Five explicitly named sensitive proc descendants may exist RO:
`/proc/bus`, `/proc/fs`, `/proc/irq`, `/proc/sys`, `/proc/sysrq-trigger`.
Their presence is optional. Their writable presence still refuses; other proc
descendants do not acquire permission from this list. No alternate proc layout
is silently accepted. Unexpected inherited or covered records would stop this
new attempt, not justify weakening the guard or retrying it.

The guard also checks distinct network/PID/mount namespace identities against
the parent's captured identities, a namespace PID no greater than eight,
Seccomp mode 2, NoNewPrivs 1, and zero effective/permitted/inheritable/ambient
capabilities. It retains CapBnd without converting that observation into a
broader privilege claim. It checks actual memory.max, memory.swap.max, cpu.max
and pids.max against the requested values. It compares the exact private
environment and requires empty `/run`, `/var` and HOME.

After the supplied controls and all input readbacks, it retains final raw
mountinfo and requires byte equality with the initial snapshot, then repeats
the guard. Any error or change stops without retry. It does not attempt a socket
operation. The launcher's fixed x86_64 seccomp source denies socket creation,
connection and related calls plus io_uring, rejects other ABI/x32 paths, and
retains the earlier filter. Seccomp status alone does not test every denial.

## Supplied controls are prepared, not observed

The new controls use only small supplied mount tables and the actual new policy.
No old suite, namespace, archive, SQL fixture or database is replayed.

| Prepared control | Required result |
| --- | --- |
| Equivalent RO option ordering, first | SURVIVED. |
| Complete supplied baseline | PASS. |
| Extra RW Docker-labelled mount | Refusal `unexpected-writable-mount:/run/docker/netns/default`. |
| Unknown RO mount | Refusal `unexpected-readonly-mount:/run/docker/netns/default`. |
| Unknown RW output child | Exact child-path refusal. |
| RW root | Refusal `unexpected-writable-mount:/`. |
| Malformed record, missing proc, duplicate ID | Each exact named refusal. |
| Reader deliberately ignoring undeclared RW mounts | Same oracle raises `AssertionError: mount-default-refusal:visible-rw`. |
| Unrelated TypeError | Propagates to the explicit unrelated-error control, never counted as an intended refusal. |
| Original policy restored as callback | PASS; source files are not rewritten. |

There are 12 planned result entries. Refusal and intended AssertionError records
retain class, full message and actual traceback. The wrong-behavior control
passes the same assertion oracle the real policy uses. Finally the original
policy runs again. ROOT can compare exact source bytes/modes before and after;
there is no file mutation or automatic runtime retry.

These controls remain unexecuted. They address finite policy sensitivity,
not actual mount construction, isolation, native kernel permissions, seccomp
denial efficacy, tool ABI, archive compatibility or history validity. An early
real guard failure can prevent the controls from running. That remains a setup
failure with partial evidence, not a named kill or a green control result.

## The only proposed window is a new guard-only attempt

The distinct prepared unit is `openplan-m1-empty-root-guard-20261016-01`.
It requests 30 seconds, 512 MiB, zero swap, CPU 50%, TasksMax 64, with one
nonblocking exclusive compiler lock. The guard's inner deadline is 25 seconds.
The parent drains bounded stdout/stderr for at most 40 seconds, with up to two
seconds for owned-parent cleanup. Suggested outer bound is 45 seconds.
No successor grant follows a terminal result.

Unit output is capped at 8 MiB, initial/final mountinfo at 2 MiB each plus one
overflow byte, 512 mount records, 4,096 encoded path bytes, and 1 MiB per parent
stream. Request argv and input mappings are sealed. The parent creates a fresh
exclusive evidence directory and uses stdin `/dev/null`, isolated Python
imports, bounded stream writes and an explicit terminal record. It does not
query a database or invoke a tool. The only launcher process chain is parent
Python, exact launcher, systemd-run, one flock, launcher in the unit, bwrap,
and the new Python guard. Systemd's hard service deadline bounds that service.
Killing a parent process is not claimed to cancel a separately managed service.
ROOT must retain prompt unit disposition and actual resource evidence.
The unit budget reserves 1 MiB for the host metadata receipt and 64 KiB for the
dispatch receipt. The launcher bounds each before writing; the guard charges
those reservations within its 8 MiB ceiling. Parent streams are a separate
bounded custody tier. Setup failure before entry can leave only parent streams
and partial receipts; it is not promoted to guard acceptance.

REQUEST.json requires a NEW exact ROOT grant with status
`GRANTED_ONE_EMPTY_ROOT_GUARD_WINDOW`, exact request/mapping hashes, matching
limits, oneAttempt true, archiveGranted false, toolInvocationsGranted false,
and nativeDBGranted false. This packet does not create that grant or output
directory. ROOT must independently review/seal its outer before any dispatch.

The archive and explicit pg_restore/loader invocation counts are zero. The
copied binary and loader files may be read only as pinned inputs. No selected
dump path is even probed. Any later version/help/TOC/extraction needs a separate
source packet and exact grant after ROOT reads this guard result. Successful
guard output would not itself admit the archive or establish 419 history,
423 compatibility, installation roles/ACL/locale/ownership, 424 installation,
M1 native behavior, Auth or browser acceptance.

## Source preparation preserves old evidence and all holds

The private preseal-source-draft-01 directory preserves the initial new draft
before source review added explicit original-manifest verification, directory
backing identities and mountinfo overflow retention. These are pre-execution
source corrections, not failed runtime trials. Preseal-source-draft-02 preserves
the draft before separating host and namespace ownership readbacks and adding
parent process-launch failure custody. No prior artifact01 or public
disposition file changes. PRIOR_CUSTODY and final readback seal the old entries;
the old external 1,248-file corpus is not recopied or rehashed here.

There is no current static path gap requiring a broader mount. This conclusion
is a source mapping assessment, not ABI or sandbox acceptance. Fixed `/usr`
exposure is not host-wide confinement. The finite preflight cannot prove absence
of all inherited descriptors, transient same-user file changes, every Linux
mount behavior or all dynamic imports. Unknown runtime evidence must stop,
remain failed and receive a separate ROOT disposition.

Full V1, independent installation, M1/KI-025/native, real history/role/catalog,
browser, practitioner and science holds remain. No production, test, fixture,
migration, old report, old proof, branch binding, push, join, PR, main or release
change belongs to this packet.
