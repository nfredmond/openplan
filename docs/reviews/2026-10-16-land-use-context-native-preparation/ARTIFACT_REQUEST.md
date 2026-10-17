# Exact four-call artifact request is prepared and ungranted

October 16, 2026. This supersedes the tool-availability blocker only as source
preparation. Prior DESIGN, predecessor response, blocker and manifests remain
unchanged. No pg_restore, host loader, readelf, ldd, test, import of prepared
sources, dependency, compiler, direction, manager, flock, Docker, socket, database,
SQL, Auth or browser operation runs here. The selected database dump is untouched,
including no new file hash or metadata read. No local commit or native admission.

## Tool acquisition and compatibility have separate evidence

ROOT's new acquisition trial02 copies exactly one installed pg_restore from its
fixed container and reads ELF metadata. This lane reads the complete intent,
entry, copy/ELF intents, returned-process/terminal receipts, complete record and
ELF output as data. The copy TAR stream is hashed as a retained receipt; it is
not the selected database dump and is not unpacked here. ROOT reports actual
unit02 terminal0, invocation8be12c6632f4436386d2033f21d02385, service198ms,
rounded24.2M memory and zero swap within512MiB/CPU50/Tasks64 and one NBEX.
That does not establish pg_restore version, help, host ABI or archive behavior.

Failed01 remains permanent HARNESS_SETUP_FAILURE before Docker: its `copy.py`
shadows stdlib copy. Its original source/intent/failure remain intact. Trial02
uses a distinct filename and Python-I. The new artifact sources use explicit
Python `-I -B -S`, excluding script/current-directory imports and site startup.
No original failed operation is retried or regraded.

Selected tool is the regular UID1000/mode0700,282504-byte file:

```text
/home/nathaniel/.local/state/openplan/m1-artifact-tool-acquisition-20261016/trial02/pg_restore
SHA256 34e80db8f1f644692e430bd8785fa17ae2b7072177da02d25b31d35d60b49339
```

Its ELF64 little-endian x86_64 interpreter points to the absent Nix glibc path.
ROOT selects `/lib64/ld-linux-x86-64.so.2` explicitly, resolving to
`/usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2` on this host. Loader SHA-256:
`bda779ea9e9ad234f60315477d7cfd0bdde861cd8ddd9df8cdaf62f18c4cec14`.
The original RUNPATH lists Nix PostgreSQL17.6, lz4, zstd, zlib, OpenSSL3.6 and
glibc2.40 directories. It is not rewritten. Every call uses the selected host
loader with `--inhibit-cache` and one explicit private library directory.
There is no direct invocation through the missing interpreter and no alternate.

Static ELF byte reading, without executable metadata tools, resolves19 unique
DT_NEEDED names to20 files including tool and loader. A flat private symlink
directory points to their selected resolved host files, all pinned by content,
path, size, mode and ownership. The practical Python interpreter/named-extension
ELF closure and available stdlib source/bytecode/extensions are also pinned.
INPUT_PINS contains1248 rows. These are static pins, not actual loader maps,
symbol-version acceptance or a complete dynamic dlopen/plugin census. Python-S
avoids site imports. Tool environment clears inherited PG/LD/provider settings,
uses private HOME/temp and disables external OpenSSL configuration/module paths.
A system ld.so.preload file must remain absent.

**Host-loader substitution and ABI remain UNPROVED.** The first granted version
call must return exactly `pg_restore (PostgreSQL) 17.6` plus LF, exit0 and empty
stderr. An ABI/setup/version failure stops before archive hashing or tool reads,
with actual error/streams retained. Tool-copy0 is not promoted to that result.

## Exact source and invocation packet

The new private source root is:

```text
/home/nathaniel/.local/state/openplan/land-use-context-native-preparation-20261016/artifact-request-r1
```

It contains `REQUEST.json`, `INPUT_PINS.json`, `ELF_CLOSURE.json`,
`PYTHON_STATIC_ELF.json`, `launch_artifact.py`, `run_artifact.py` and
`artifact_rules.py`. No file has been imported, compiled or tested. REQUEST
contains exact argv/environment/mount/resource data; ARTIFACT_REQUEST_PINS binds
its final source. The first unexecuted input manifest is retained as
INPUT_PINS.before-mode-seal.json. Its preparation-time mode snapshot was corrected
before final sealing; no failed runtime or retry is inferred.

Future ROOT invocation is the pinned Python with `-I -B -S`, the exact launcher,
`--dispatch`, ROOT's separately authored grant path and exact REQUEST SHA-256.
This is descriptive source, not an invocation here. The launcher requires a
ROOT grant with exact request/input-manifest hashes, limits, selected archive,
oneAttempt=true and nativeDBGranted=false. It creates output-01 exclusively;
an existing failed directory refuses. No grant/admission file is authored here.

The selected host-loader prefix in REQUEST precedes each tool call. The four
serial calls are exactly:

| Order | Tool arguments after prefix | Cap | Raw stdout destination/cap |
| --- | --- | ---: | --- |
| 1 | --version | 5s | version.stdout,32768B |
| 2 | --help | 5s | help.stdout,131072B |
| 3 | --list --file=- selected-dump | 10s | toc.txt,2097152B |
| 4 | --use-list=output-01/history.list --schema=supabase_migrations --table=schema_migrations --strict-names --file=- selected-dump | 30s | history.sql,67108864B |

All stderr streams cap at65536B each and must be empty on success. Exact full
absolute argv live in REQUEST, without shell interpretation. No `--dbname`,
connection URI, Docker, parallel jobs, SQL invocation or substitute tool appears.
Default output writes SQL text to stdout through `--file=-`; the bounded parent
writes that byte stream once to history.sql. It never executes the SQL.

Embedded tool strings source-establish the named options and compiled version
text only. Actual future help must contain file/list/use-list/schema/table/
strict-names options before either archive call. Unsupported version/help
refuses without fallback. The same selected archive is only then opened through
a strict regular-file/UID1000/mode0600/nlink1/16232305B and SHA-256 check.
Its expected SHA remains181caa01d5ebe66b50da9dcba1242b225e75cfdc8bd0fe03e3c4a9ae86e4d398.
None of those present-file assertions is claimed observed now.

The TOC gate selects exactly one TABLE and one TABLE DATA entry for literal
supabase_migrations.schema_migrations, with distinct numeric TOC IDs. It copies
only those two exact lines to history.list, at most4096B per line. Other archive
objects are not selected. The extraction also uses exact schema/table filters
and strict names. No Auth/application/Storage table rows are intentionally
extracted. Empty, ambiguous, duplicate or unsupported TOC shapes stop before
extraction. This is a narrow TOC-selection reader, not a general pg_restore TOC
parser or SQL/COPY/array/history classifier. The raw files remain private and
are never printed to user-facing streams.

## The one future unit enforces a finite artifact boundary

The manager argv names unit openplan-m1-history-artifact-20261016-01 with
RuntimeMaxSec60,MemoryMax512M,MemorySwapMax0,CPUQuota50%,TasksMax64 and UMask0077.
One `flock -n -x` on ROOT's existing compiler lock wraps the sandbox stage.
The outer grant/dispatch/terminal collector remains ROOT-owned. No manager or
lock call occurs in preparation. Compiler availability supplies no permission.
The runner's55-second aggregate deadline clips each call’s remaining cap.
The unit’s60-second kernel wall bound also covers setup and final readbacks.
No timeout widening or retry follows an unexpected failure.

Kernel mounts start host/source/archive read-only. The source mount inventory
finds writable nested mounts under runtime/container roots plus /boot/efi and
/home/nathaniel/Data. The proposal masks /run, Docker/containerd roots, /sys and
/dev with new empty filesystems, remounts masks read-only, rebinds cgroup metadata
read-only, and binds the two other host mount roots read-only. Only output-01
and its /tmp alias are persistent writable locations; HOME is private and
read-only. /proc is a newly mounted PID-namespace pseudo-filesystem. Final /dev
contains only bound /dev/null. No old socket namespace is exposed through /run
or /tmp. Kernel network and PID namespaces are unshared.

A cBPF seccomp source allows x86_64 only, rejects x32/other ABI, and denies
socket/connect/socketpair and related network calls plus io_uring entry. Its FD
is created inside the unit, after the single lock and before bwrap; it is not
assumed to survive a systemd FD boundary. The prepared filter is unexecuted.
Before any tool call the runner requires an actual differing network namespace,
small namespace PID, Seccomp2, exact cgroup limits, final devnull-only/emptyrun,
and no writable mount outside owned output/tmp/new proc/devnull. Any additional
inherited writable mount refuses. No live socket probe or network test is part
of this grant. Manager D-Bus communication outside the artifact sandbox is only
the explicitly proposed resource-control transport, not database connectivity.

All child stdout/stderr are drained through bounded pipes during writes, with
observed and retained byte counts, bounded partial files and exact hashes.
The same charged writer enforces total96MiB output. Maximum declared raw stream
caps sum below67MiB; metadata records cap128KiB each. No second64MiB extraction
copy is made. Direct child output paths are not supplied. Control/receipt/list
writes use exclusive files. Source/tool/library pins are checked before and
after the four calls; archive SHA is checked before the TOC and after extraction.
Changed input, nonzero, unexplained stderr, timeout or cap breach stops the chain.
Only that owned child process group is terminated on its timeout/overflow.
Partial streams and failure metadata remain; no other process is cancelled.

## Supplied controls and blind categories remain explicit

The prepared rules first require a harmless TOC comment survivor, then a correct
supplied baseline. Wrong schema and duplicate history entries must refuse for
their exact named reasons. The same wrong-schema-refusal oracle is applied to
an intentionally weakened selector and must produce exact
AssertionError:control:wrong-schema-accepted with its actual traceback.
Missing use-list help and stream-overflow inputs exercise the actual helper
used by the live capture loop. An unrelated TypeError must propagate rather
than count as the intended refusal. A final supplied baseline must pass.
These controls are unexecuted source, not archive/parser/native evidence or an
old suite replay. They do not substitute for actual version/help/TOC behavior.

The request does not prove current419 names/statements/nulls/array shapes, their
relationship to source, SQL validity, database parsing/execution, actual roles/
RLS/ACL/trigger closure, genuine Auth, restore compatibility or installation.
After extraction, separate source-data classification still requires ROOT’s
next disposition; this runner only bounds and seals raw selected artifacts.
Host ABI and sandbox setup may fail even before the version gate. Static pins
cannot prove every dynamic plugin/read, malicious archive safety, transient
same-user tampering, a future loader behavior or power-loss durability.

No M1 target, role, UUID, fixture, consumer/native controller, operational SQL,
local commit, source join, push, PR, main update, release or successor is created.
Author stays cd9/app88, ROOT's joined appd60/424 stays separate. Full V1/M1/KI-025,
independent installation/native/browser/practitioner/science holds remain.
ROOT must review these exact sealed bytes and issue its exact grant before any
source execution, tool version/help, lock, manager or artifact operation.
