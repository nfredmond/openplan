# Artifact01 remains failed; a raw mount record does not establish path reachability

October 16, 2026. Engineering SOURCE-ONLY disposition. The original request,
scripts, manifest, grant, output and parent evidence remain permanently frozen.
Only new `trial02-source-preparation` private metadata and this additive public
response are authored. No corrected runner, guard implementation, executable
request, grant or target is created pending ROOT's choice below. No source is
imported, compiled or tested. No loader, pg_restore, bwrap, manager, lock,
Docker, archive, SQL/socket, database, dependency or other runtime operation runs.

## Actual artifact01 stops before tool or archive activity

ROOT's exact request3380afbd and input manifestd21774e6 are consumed once.
Unit `openplan-m1-history-artifact-20261016-01`, invocation
`ee1288f163cb445ba6c73f86c88e72e7`, exits1. The full grant, parent intent,
returned-process record, empty stdout, full stderr and terminal are read.
Parent elapsed is0.3485399939818308s with no transport failure. Manager reports
296ms service,150ms CPU, rounded13.3M peak and0B swap. The requested limits are
60s/512MiB/zero swap/CPU50/Tasks64; an actual cgroup entry record is absent, so
requested limits are not promoted to observed cgroup proof. ROOT separately
reports the exact compiler-lock inode has no holder. No lock is inspected here.

The raw stack points to `run_artifact.py:65`, through mount_guard at line126
and require at `artifact_rules.py:10`:

```text
<run_path>.Refusal: unexpected-writable-mount:/run/docker/netns/default
```

`output-01/failure.json` retains completedCalls=[] and archiveRead=false.
Entry and complete files are absent. Source order places this refusal before
pins(), entry, supplied controls, version, help, archive hashing and either
archive tool call. This is an observed setup/guard refusal, not an archive,
tool/ABI, application or native database failure, and not a named mutation kill.
There is no same-root retry or alternate. Failure01 remains FAILED1.

The new FAILED01_INVENTORY hashes every original regular file under the failed
request and ROOT decision trees:25 regular files,19 symlinks, plus directory
metadata. It verifies all10 entries of ROOT's FAILED_TRIAL_SEAL, including modes,
UID/GID, lengths and hashes. Symlink targets are inventoried as link text;
external library files are not recopied. Original1248 input corpus is neither
copied nor rehashed; the exact original INPUT_PINS bytes remain sealed. Original
REQUEST and INPUT_PINS still match3380afbd andd21774e6. The inventory includes
all scripts/request/manifests, grant, output and parent raw streams/receipts.

## Retained source supports a possible visibility issue, not its actual cause

The retained **host preparation** mountinfo contains298 records. These exact
lines are relevant source evidence, not the missing artifact01 namespace view:

```text
34 44 0:29 / /run rw,nosuid,nodev shared:13 - tmpfs tmpfs rw,size=6551496k,nr_inodes=819200,mode=755,inode64
4240 34 0:5 net:[4026531833] /run/docker/netns/default rw shared:1835 - nsfs nsfs rw
```

They establish a host nsfs mount under the host /run mount. Original REQUEST
intends a new tmpfs at /run followed by `--remount-ro /run`. Its installed bwrap
manual says tmpfs mounts a new tmpfs at its destination; remount-ro affects only
that specified mount point and does not change other mount points below it.
The manual's ro-bind is a read-only bind, not a blanket assertion about all
inherited child records. Namespace creation is not itself mount visibility
classification. No new bwrap or man command is executed; only saved/manual text
is read as data.

Source inference: a raw inherited child mount record and its flags are not a
kernel path-lookup result. Covered/stacked mount records can require visibility
classification even when a new mount is intended at an ancestor. Raw labels and
row order alone cannot establish which mount a lookup reaches. This explains
why the original predicate is insufficient to distinguish a reachable unsafe
mount from a covered inherited record. It is a plausible failure explanation,
not a determination that artifact01's Docker record was covered.

**Evidence gap:** artifact01 did not retain its raw in-unit mountinfo, effective
mount IDs, path probes or mount setup readbacks. The failure proves that the
parser saw that path with an rw option. It does not establish the actual record
ID/parent/flags beyond that predicate, that /run was successfully read-only, that
the child was hidden, or that the namespace was unsafe or confined. Host record
IDs34/4240 cannot be substituted for unretained in-unit IDs. Do not call this a
confirmed false positive or retroactively pass artifact01.

Two cases therefore remain open: correctly covered inherited noise, or a truly
reachable RW mount from incomplete setup. A correction must distinguish them;
whitelisting Docker paths, ignoring /run descendants, dropping the guard or
choosing the highest/last mount ID would hide the second case.

## Recommended smallest change: classify each record through kernel mount identity

ROOT can choose a visibility-aware guard in a NEW packet. Keep the original
namespace intent and every resource/device/source/stream/tool/archive gate. The
new guard would replace only the raw-rw predicate and add durable diagnostic
capture before evaluation. It must satisfy all conditions below. This is a
reviewable algorithm specification, not implemented or natively verified code.

1. Retain bounded raw in-unit mountinfo BEFORE the first assertion, with length,
   SHA and actual namespace identities. Parse bytes strictly, preserving mount
   ID, parent ID, device, root, mountpoint, per-mount options, optional fields,
   filesystem type and super options separately. Decode only kernel path escape
   forms. Keep duplicate mountpoint records; reject invalid/duplicate IDs,
   unsupported escapes, NUL, excessive rows/paths, cycles and ambiguous state.
   A missing parent needed for coverage is UNKNOWN, not an invented ancestor.
2. For every raw mount record, walk its absolute mountpoint from a held root
   directory descriptor, component by component, using O_PATH|O_NOFOLLOW|
   O_CLOEXEC and directory-relative opens. Do not use realpath or follow an
   arbitrary symlink. For each opened descriptor read its bounded
   `/proc/self/fdinfo/<fd>` and require exactly one positive integer mnt_id.
   Correlate that kernel ID to the same retained mount table. Preserve fstat
   type and device/inode metadata. Errors, absent IDs or inconsistent correlation
   are UNKNOWN/refusal. The requested O_PATH/fdinfo interface remains a future
   kernel observation; none is probed in this source-only task.
3. If the final descriptor's mnt_id equals the raw record ID, that raw mount is
   reachable at its recorded path. Any rw mount refuses unless it is one of the
   exact approved output, /tmp alias, new /proc, or /dev/null mounts with the
   backing/type/identity checks below. This rule applies equally to visible
   `/run/docker/netns/default` and any other path. No name-based exemption.
4. If a successful final lookup yields a DIFFERENT ID, do not inspect the raw
   record as though it were the visible mount. Correlate and validate the actual
   effective record, including its flags and component-aware path relationship.
   The raw record can be labelled covered only with this retained kernel-ID
   evidence. Any reachable effective RW mount outside the exact exceptions
   still refuses. An unknown effective ID or unexplained relationship refuses.
5. ENOENT or ENOTDIR does NOT by itself mean safe/covered. Retain the last opened
   prefix and its mnt_id. To classify a covered-and-absent descendant, establish
   a specific overmount at an ancestor: the raw record's retained parent chain
   includes the old ancestor record, a lookup at that same ancestor reaches a
   different correlated covering mount, and that covering mount passes the
   exact visibility/RO policy. The missing component must lie below that
   confirmed coverage boundary. Otherwise return UNKNOWN and refuse. If this
   proof cannot be obtained from the real table, stop rather than weaken it.
6. Any symlink at an intermediate or final lookup component is explicitly
   UNKNOWN/refusal in this minimal design. Do not silently resolve it into an
   allowed tree. EACCES, EPERM, ELOOP, ESTALE, EIO, malformed fdinfo, unsupported
   path bytes or any other probe error also refuse. This may retain conservative
   setup failures; it cannot become an allow-by-error mechanism.
7. Examine every record, not just one Docker path. Bind aliases have distinct
   mount records and must also be checked, so a hidden raw record cannot excuse
   a reachable alias. Do not infer visibility from parent IDs alone, ID numeric
   order or line order. Complete coverage of the bounded mount table is required;
   no drop-on-parse-error or unexamined record is accepted.
8. Retain a typed per-record decision: original record/flags, probe outcome,
   effective ID/record, any exact coverage-ancestor evidence, and allow/refuse
   reason. Take a second raw mountinfo snapshot after the walk and require exact
   equality. Recheck held/probed IDs as appropriate. Changed/unstable evidence
   refuses without retry. This is a finite preflight, not a continuous guarantee
   against later mounts, inode changes, inherited descriptors or a hostile
   same-user actor.

The exact RW exceptions must not become prefix whitelists. Output and /tmp need
fresh launcher-created directory identity/backing checks against their actual
visible mount roots, not just matching strings. An unexpected RW submount below
output refuses. /proc must be the newly mounted proc filesystem in the expected
different PID namespace; a separate RW descendant is not automatically allowed.
/dev/null must be the single intended character device with rdev1:3 and the
expected visible mount. Every other device/runtime/host path remains RO or
unreachable through proven coverage. A new alias outside policy refuses.

Suggested implementation bounds for later review are2MiB raw mountinfo,
512 records,4096 bytes per path,64 path components and16KiB per fdinfo read.
Use a bounded number of simultaneously held descriptors and close only owned
ones. Any bound exceeded refuses with partial metadata retained. These are
proposed guard limits, not measured in-unit counts or a grant. The earlier298
host count does not predict the next namespace’s table size.

This would establish a better point-in-time visible-mount decision under the
admitted namespace and source. It would not certify host-wide confinement,
archive safety, inaccessible FD absence, no transient same-user mutation or
all Linux mount semantics. The independent network/device/seccomp/limits and
input custody checks remain necessary and separately bounded.

## Focused controls must establish both refusal and harmless survival

Plan one new supplied-data cohort against the actual corrected decision logic
and its injected probe interface. No controller or controls are implemented here.
No old archive, DB, suite or failed namespace is replayed.

| Control | Required result |
| --- | --- |
| First harmless equivalent mount-option ordering/comment in new source fixture | SURVIVED; same decisions. |
| Exact RO table plus approved output/tmp/proc/devnull baseline | PASS. |
| Reachable RW mount outside exceptions, including a visible Docker-labelled path | Exact reachable-rw refusal, never a Docker whitelist. |
| Hidden inherited RW record with a correlated effective RO covering mount | Covered classification with retained ID evidence; no raw-flag refusal. |
| Covered descendant ENOENT/ENOTDIR with complete ancestor proof | Covered/absent classification only under the confirmed covering record. |
| ENOENT without complete coverage proof | Exact unknown-visibility refusal. |
| Missing effective ID, malformed fdinfo, permission/stale/I/O errors | Exact UNKNOWN/refusal, no generic success or drop. |
| Intermediate/final symlink | Explicit refusal; no realpath fallback. |
| Unexpected RW alias or child under output/proc | Refusal despite an otherwise hidden original record. |
| Different row ordering and overmount IDs | Same kernel-ID-based result; highest/last-ID shortcuts must fail. |
| Changed second snapshot or inconsistent repeated identity | Refusal, no retry. |
| Unrelated TypeError from the probe | Stop as unrelated failure, not an intended kill. |
| Final restored source/data baseline | PASS and exact source/mode restoration. |

The same assertion must reject a deliberately weakened decision that ignores a
reachable RW mount or accepts UNKNOWN; it must also detect the original
raw-only wrong behavior on a supplied covered-RW case. Retain named assertion
class/message/location and full unexpected-error custody. A generic nonzero
exit is not a kill. These controls establish finite source-logic sensitivity,
not actual O_PATH/mnt_id behavior, masking or namespace coverage.

After ROOT chooses the design and reviews corrected source, a distinct tiny
**guard-only** namespace preflight could establish real mountinfo/probe evidence
without binding/reading the archive or invoking any tool/loader. Its concrete
request, caps, pins and collector would be authored only after that choice.
Any later version/help/TOC/extraction remains a separate exact artifact grant.
This response seals no future operating request and infers no successor.

## Stronger setup is an alternative, not an assumed fix

A second option is an empty new root with a strict read-only input whitelist,
instead of binding the complete host root. Installed bwrap documentation supports
new tmpfs roots, explicit directories, RO binds, new proc and device setup. Such
a design could expose only pinned /usr/runtime/tool/library/source inputs,
selected archive, cgroup metadata and owned output. It would avoid intentionally
carrying the Docker/containerd and user-data trees into the process root.

That is a larger setup/dependency-closure change. Python’s absolute input pins,
loader aliases, library links, source paths and readback requirements must be
reviewed against it. The manual alone does not establish the resulting live
mount table or prove every old record disappears. Merely adding --unshare-all
or --remount-ro /run is not evidence that inherited child records become RO or
unreachable. This alternative also needs fresh retained kernel evidence before
any tool/archive operation, with no grant or code implied now.

## Decision held for ROOT

Recommendation: choose the narrow visibility-aware guard specification and
retain the existing setup intent, then review source/controls and a guard-only
request in a new namespace/output root. If ROOT prefers the empty-root whitelist,
prepare that distinct source design instead. Because artifact01’s actual
namespace evidence is missing, this lane does not declare either design proven
or author a concrete future execution request before ROOT chooses.

Author remains original verified T3 Sol6.1/high at cd9/app88. ROOT reports its
separate source4031/app748379/424; this response neither expands those abbreviated
IDs nor rebases the author or old424 source comparison onto that later app.
No production/test/fixture/migration, original report, old private source/manifest
or failed output changes. Full V1/M1/KI-025, installation/native/tool/ABI,
history/role/catalog/browser/practitioner/science holds remain.
