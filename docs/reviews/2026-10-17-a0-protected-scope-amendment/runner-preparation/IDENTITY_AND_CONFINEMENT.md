# Source-bound identity and empty-root projection

This is runner source preparation. No namespace, unit, lock, loader or control has run. ROOT_CONTROL_SOURCE_DISPOSITION_05.json authorizes preparation only. It does not approve imports, native work or the subject implementation. The frozen control handoff remains1ccaa4d6, pinsbc1e25, with18 observations,36 fake Popen constructions and a160s control deadline.

## The explicit mapping preserves the existing1000 checks

The selected options are `--unshare-user --uid 1000 --gid 1000`. There is no devpts mount, `--dev`, supplied userns FD, disable-userns option or alternative mapping. Host entry requires real/effective UID/GID1000. Before the first control import, the inner requires all four actual UID and GID slots to equal1000 and both actual maps to contain exactly the numeric triple1000/1000/1. It retains the raw map text and parsed triples. A mismatch refuses. No UID/GID is normalized, stubbed or removed from the frozen control/data readers.

The retained applied Ubuntu bwrap source is116652 bytes, SHAa8fb979c3a5d03227f1e461a60889ad93fdaba731a865136753b394457f42b61. The installed binary is80424 bytes, SHA523da3e7399044be5163aee6f57a77a6bef7454376e28f0a0627920bae1b76b6. The accepted old runtime manifest pins that binary as a host tool. These are source and installed-metadata joins, not a reproducible build.

In that source, write_uid_gid_map writes sandbox UID to parent UID for one entry when map_root is false, and does the same for GID, lines960–1015. Options select the sandbox IDs; unprivileged mapping uses those IDs against real_uid/real_gid at3284–3305. The devpts workaround is conditional on opt_needs_devpts. That flag is initially false and only the excluded `--dev` path sets it. With the selected options, the explicit sandbox IDs and real IDs are1000, and no second corrective user namespace is needed. The privileged mapping path also uses the selected IDs without a root mapping when devpts is absent. Any installed failure or unexpected map stops rather than selecting a fallback.

All1513 retained input descriptors have UID/GID1000. The new source/control/config files also require those IDs. Real direct lstat/fstat comparisons therefore remain active. The frozen record reader still checks actual UID1000/GID1000/mode0600, FD stability,64KiB bound and hash before strict decoding. The original26 provenance reads and every inherited source guard remain actual.

Host-root-owned runtime files are a different category. Their namespace SHA/length/mode must match, and actual namespace UID/GID are recorded. Those IDs are not compared to host0, not replaced with0 and not promoted to host-owner equivalence. Recreated symlinks must match the32 fixed target strings and modes; their namespace owners are recorded without a host-owner claim. Dynamic loading, ABI and resource closure remain unproved. This source choice needs actual map/data readbacks before it can establish the intended mapping in a future TEST.

## One new writable TEST subtree, separate logical and physical paths

The source and authority root stays literal:

`/home/nathaniel/.local/state/openplan/a0-catalogue-protected-scope-amendment-20261017`

The new physical writable subtree is its `runner-preparation/test-01`. It is absent during preparation. A future outer creates only wrapper-attempt, empty home and tmp under that subtree. The namespace binds it at the frozen entry's literal `control-tests/TEST-01`. The entry's `scratch` child remains absent until the unchanged control_entry.run creates it. Wrapper receipts use the logical wrapper-attempt inside and the physical wrapper-attempt outside. The source/record/authority root is never bound writable.

The root and /usr start empty. No host-root, whole-/usr, application-tree, donor, credential, daemon socket, old test corpus or old operating parent mount exists. Only individually named regular inputs are projected. Separate fresh tmpfs mounts form the private source root, frozen control-source directory and new runner source directory; these receive named files and are remounted read-only. /usr and the global root are remounted read-only. The new TEST subtree and its tmp alias are the intended writable storage. This is a named projection claim, not hostwide confinement.

The reused runtime has1247 regular files totaling93,261,249 bytes and32 fixed aliases. It is exactly the accepted selected runtime, with no addition or resource-directory widening. The1513 data files total45,121,599 bytes. Required private subject files, seven control files, three wrapper files and MODEL_EXPECTATIONS.json are additional individually named source/metadata mounts. Configuration, request, prepared pins and a future ROOT grant have four fixed dynamic RO paths. Exact union counts and descriptors are in CONFIG.json, not inferred from these categories.

Skeleton directories serve only those files, alias targets, proc/cgroup observation and the new TEST projection. No old directory tree is copied or recursively exposed. Logical production ROOT, unit, argv and module-local path semantics remain unchanged. Host preservation checks retain all frozen22, control source, private preparation and draft14 descriptors in place; historical data not consumed in the namespace is not mounted just to replay a check.

## Devices, environment and observed confinement

An initial read-only /dev/null bind creates its exact destination before root and /usr become read-only. The final dev-bind of that same1:3 device is immediately before clearenv. No whole /dev, devpts or other device is projected. The inner requires /dev to contain only null, verifies its character-device numbers, and requires empty /run and /var.

The shared environment constructor declares and checks the exact same map. It includes literal PWD equal to the private source root, matching the selected chdir. It retains LC_ALL=C, private empty HOME, /tmp, fixed PATH and actual TEST invocation. Python uses-I-B-S. No ambient fields are adopted or dropped. Raw environment values are not retained; only an actual exact-equality pass could be reported. The old TEST03 environment difference remains NOT_CAPTURED and is not assigned a cause here.

Fresh user, network, PID and mount namespaces, caps0, NNP1 and seccomp2 are future readbacks. The filter permits x86_64 ordinary pipe/file work and denies socket and io_uring syscalls. /proc and /sys/fs/cgroup, including visible child mounts, must be read-only. Four exact user-owned RO files receive write-open probes; only EROFS30 proves the selected RO boundary. ENOENT/EACCES and every other error propagate. Full mountinfo, all parsed mounts, namespaces, maps, caps, resource files and samples remain saved data. Additional RW/pseudo mounts are visible to ROOT audit and cannot be called measured hostwide confinement.

Actual manager-client PID, host entry PID/INV, inner namespace PID, outer PID and configured/actual caps remain distinct from supplied710xxx/730xxx IDs and INV314159. No postshow, native manager-self command, Docker, SQL, socket or old parent dispatch occurs. ROOT must independently audit actual resource/mount/net/lock receipts later. No current observation or permission follows from this source contract.
