# Parent reviews this preparation before admitting one stage

This successor binds source `607ee0895a79457181eda1d2ebbda1de4f2a4d40`
and application tree `bed283ab0c937ead65378a2e9d26c177ceee6938`.
It reuses the reviewed R2 recipe, controllers, journals and namespace composition.
It does not reuse any consumed f0 stage, admission or receipt. A new independent
preparation review and fresh parent capacity admission remain required.

The private packet is
`/home/nathaniel/.local/state/openplan/pr330-final-source-preview-20261016/packet.json`.
The proposed working root is
`/dev/shm/openplan-pr330-final-source-preview-20261016`. It remains absent.
`SEALS.json` pins the packet, runtime list, source inventory and parent script.
The script independently pins the packet and runtime list before admission.
All private directories use mode 0700; every private file uses mode 0600.
Scripts run through explicit interpreters.

Root reads a NEW independent review in full and disposes its findings. Only root
can then publish one exclusive private `admission.json` containing exact `head`,
`appTree`, `packetSealSHA256`, full `reviewCommit`, `acceptedByParent:true`
and `capacityAdmitted:true`. These fields record root's decision. Neither a
review commit's existence nor this preparation creates that decision.

Before admission, root reacquires disk, MemAvailable and tmpfs capacity using the
unchanged gates. Normal-user available disk excludes the remaining ext4 reserve.
The reported reserve change and later user cleanup do not admit memory or a
preview stage. Allocation checks capacity before its request and inside its
controller. The current preparation reading refuses `memory-total-budget`.
Do not lower a reservation, count root-only blocks, assume compression savings,
delete old evidence, borrow an old `.next`, or treat tmpfs free space as RAM.

After those separate decisions, the future command shape is:

```bash
/bin/sh /home/nathaniel/.t3/worktrees/openplan/t3-439a9ccf/docs/reviews/2026-10-16-pr330-final-source-preview-preparation/parent_recipe.sh ACCEPTED_NEW_REVIEW_FULL_COMMIT STAGE
```

This is a recipe, not an instruction to execute now. Retain actual parent
stdout/stderr privately. Never print raw private streams, environment, config,
credentials or command-intent payloads, including while diagnosing failures.
Read only whitelisted metadata, exit codes, identities and hashes into tools.
Original credential-incident history is not an input to this packet.

Use one stage per invocation under the existing compiler flock:
`/home/nathaniel/.local/state/openplan/compiler-repair-checks-20261015.lock`.
Inspect the actual parent result, manager receipt, domain receipt and resource
observations before accepting it or deciding a next stage. A returned manager
acknowledgement is not job completion, readiness or application acceptance.
No loop, queued successor, automatic retry or replacement identity belongs here.
Failure, partial effects or lost acknowledgement require a new reviewed
disposition using retained identities. Keep the original failure.

1. `allocate`: accept the exact review/source/seal and fresh capacity first.
   Exclusive durable intent precedes mkdir/copy. Verify all 42 input modes/hashes
   and the actual shebang execution probe. No application candidate exists yet.
2. `preflight`: reacquire the fixed source/dump, original DB/global/Storage/packet
   state, eight typed old helpers and fresh nonce host observation. Also protect
   the consumed f0 DB and pinned small f0 packet/receipt files. Recheck exclusive
   new target/helper names and both proposed ports. No new source capture occurs.
3. `restore`: create only the exclusive new target in the fixed local cluster.
   Retain create/restore/ACL intents, exact returned OID, streams and exits before
   proceeding. Restored 419 history, data, sequences, properties and copied
   Storage must match the retained source boundary.
4. `upgrade`: apply only exact candidate 17 to that new target. Require original
   419 history/body checks, actual 420/latest17, prior history bytes, stored SQL,
   function body and both complete CHECK definitions. Keep failed SQL private.
5. `services`: create/start four new helpers once, with pinned images, resources,
   roles and configuration. Each returned ID reaches durable custody before
   start. A failed endpoint does not authorize create/start/restart retry.
6. `active-check`: read-only configuration/HTTP/CORS/schema and preservation
   checks. If services fails, root must first review partial state and issue a
   retained disposition. This check does not retry a mutator.
7. `checkout`: one fresh local shared clone, detached at exact 607. Check clean
   source, application tree, all 17,445 tracked entries, 420 migrations, sealed
   environment and original read-only dependency donor. Preserve the tracked
   skills symlink literally. Require no `.next`. Retain actual Git exits.
8. `build`: one webpack build. Keep 10 GiB MemoryMax, zero swap, CPU 50 percent
   and 6 GiB Node heap. Preserve the reviewed read-only controller/seal/donor
   mounts, writable candidate/execution/tmp and isolated build network. Retain
   actual controller exit, events/peak, manifest, BUILD_ID and output inventory.
9. `archive`: confirm build termination and web absence. Preserve preceding
   custody, exact inputs and successful or incomplete output. Recheck actual
   raw member bytes plus tar/gzip overhead and 256 MiB margin. Publish exclusive
   archive/manifest only through streaming mode/link/hash readback. Incomplete
   archive cannot admit startup. No compression saving is a capacity input.
10. `start`: require successful bound build, complete verified archive and
    candidate equality. Retain archive/build hashes before exec. One manager
    request runs under 512 MiB, zero swap, CPU 50 percent and 320 MiB heap.
    Retain web streams and stop status privately. Acknowledgement is not ready.
11. `attest`: root first observes readiness. Use the inherited strict host
    listener PID, cwd, cgroup, exact environment/npm PATH, source/build byte,
    resource and fresh health checks. Health expects 420 and reports
    `database:not_checked`; actual DB history is a separate native receipt.
12. `post-journey`: only after root's actual new-build journeys. Reacquire old
    source/global/DB/Storage/packet/helper/host-web preservation. Intended writes
    in the new preview are excluded from old-data equality. This receipt does
    not establish journey success by itself.

The DB proposal is `openplan_pr330_final_90e91b0476b3933d87c45da1`.
Helpers use `openplan-pr330-final-20261016-{auth,rest,storage,gateway}`.
Units use `openplan-pr330-final-607ee0895-` plus their stage, with `web` for
startup. API is `http://127.74.19.14:29953`; web is
`http://127.74.19.14:3588`. Names and ports are proposals. This preparation does
not query their availability.

Only cluster `a4181e334bb0da63e213aaea5966d163e24faab58ddb3e6122665b3c41042cce`,
container `/supabase_db_openplan-restore-target-2026091050`, can receive that DB.
The protected source remains
`openplan_jurisdiction_native_3d281df106064b8cbb9e0c82_up`. Its original anchor
is `82fda3004c8dd5d3f1e26eb179e11d1da159eb79a33253a636de37ef68213547`.
The retained 419 dump is 16,232,305 bytes, SHA-256
`181caa01d5ebe66b50da9dcba1242b225e75cfdc8bd0fe03e3c4a9ae86e4d398`.
Candidate17 stays
`b129f80e37aa9be71069683acd42df3fb6fdb94078ed0458f20b6e9c5155a41b`.
No source DB write, new dump, old helper/DB/Storage change, global role/config
change, dependency installation or hosted change belongs to this recipe.

The source reservation is 528,937,508 bytes. Output stays 3 GiB, evidence stays
512 MiB, host memory reserve stays 2 GiB and disk margin stays 256 MiB.
Pre-allocation memory requires 13,950,710,308 available bytes; tmpfs retains its
8 GiB floor. Durable archive planning requires 4,598,339,686 normal-user bytes.
Actual larger output or resource pressure can still refuse. The existing DB
server, old/new helper totals and retained tmpfs are outside the build cap.

Root's future journeys must use ordinary sign-in, navigation and forms. Repeat
mixed create/invalid-skip import, currency/year and actor/source/audit custody,
repeat-import identity, UUID/count/value-complete workbook and geography artifact
downloads, and both reverse active-workspace/project-owning-role interactions.
Generate and download the actual ordinary 420 HTML report; inspect final wording,
jurisdiction/place disclosure, canonical hash/revision and stored/downloaded bytes.
Do not seed missing UI states or reuse frozen f0 browser acceptance.

Retain identified source, BUILD_ID, process and DB provenance, usable desktop and
390 by 844 raster captures, navigation, overflow, console and artifact readback.
Use the local browser workflow and T3 preview status/open when that later task
begins. No browser opens here. Complete420 cannot exercise a genuinely missing
jurisdiction column. Keep that separate418/transport proof separate, along with
its real PostgREST projection behavior. Mock/source guards cannot establish it.

All old R2 failures, archives and receipts remain historical. The original
services failure is not regraded by strict attestation/post-journey success.
The native `pg_class` difference remains cause unknown and unaccepted. Neither
this packet nor a later agent journey establishes practitioner/public,
accessibility, scientific, hosted, production or release acceptance. Candidate 420
versus hosted 418 and the relevant rollout prerequisites remain separate holds.
