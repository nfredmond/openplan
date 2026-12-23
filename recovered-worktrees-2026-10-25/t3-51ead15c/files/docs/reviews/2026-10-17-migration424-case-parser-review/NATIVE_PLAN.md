# One new-container single-user compiler test, prepared only

Root owns the short controller and final audit. This plan starts exactly one new isolated container, runs initdb once, and feeds one SQL input to one single-user PostgreSQL process. It does not start a listening server or restore predecessor migrations.

## Image and executable paths

Use only existing local image `sha256:ca7871b587ca2c401ac0f325df6249c9aa0d25647ded34631158efc51176767f`, tag `public.ecr.aws/supabase/postgres:17.6.1.156`, linux/amd64. Root confirms local presence through metadata only. Default entrypoint is `docker-entrypoint.sh`, default command is `postgres -D /etc/postgresql`, and Config.User is absent. The prepared test overrides these defaults.

The [tagged Dockerfile](https://github.com/supabase/postgres/blob/17.6.1.156/Dockerfile-17), lines 79–80, creates the named `postgres` account. Lines 93–106 create `/usr/lib/postgresql/bin` links from the built profile; line 154 puts that directory and the profile first in PATH. Root's `LOCAL_IMAGE_PATH_METADATA.json` independently records those PATH directories for the exact image ID. The plan uses `/usr/lib/postgresql/bin/initdb` and `/usr/lib/postgresql/bin/postgres`, with `--user postgres` and `/bin/sh` as entrypoint. It does not assume a numeric UID/GID or host-style `/17/bin` paths. The Dockerfile bytes are retained and hashed in SOURCE_PINS.json.

These are source-grounded paths, not a live filesystem or executable attestation. No further identity prerequisite is missing for source review. Failure to resolve the named account, shell, binary link, or required library during the separately authorized invocation must stop that attempt. Do not search alternatives, install, pull, or retry automatically.

## Minimum footprint and owning invocation

New container name: `openplan-m424-case-compiler-20261017-01`. New private operation directory: `.../migration424-case-parser-review-20261017/operation-01`. These resources do not yet exist. Refuse existing names or directories. Root holds one nonblocking exclusive lock at `.../migration424-case-parser-review-20261017/compilerfile` through creation, execution, observation, and teardown. Refuse contention. No unrelated compiler lock or campaign is reused.

The short controller runs in one new owned service with MemoryMax=512MiB, MemorySwapMax=0, CPUQuota=50%, TasksMax=64, and total RuntimeMaxSec no greater than 180. Record the exact controller source, arguments, and properties before authorization. Create at most one container. Retain its returned full ID before starting it; if creation acknowledgement is uncertain, stop and reconcile that exact new name and label instead of creating again.

The container itself requires these limits because Docker's daemon does not inherit the controller service's cap:

```text
--pull=never --network=none --no-healthcheck --read-only
--memory=512m --memory-swap=512m --cpus=0.5 --pids-limit=64
--shm-size=32m --cap-drop=ALL --security-opt=no-new-privileges
--log-driver=none --restart=no --user=postgres --entrypoint=/bin/sh
--label=openplan.purpose=migration424-case-parser-review-20261017
--tmpfs=/compiler:rw,noexec,nosuid,nodev,size=256m,mode=1777
--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777
--mount=type=bind,src=<new-private-root>/inputs,dst=/inputs,readonly
<exact-image-ID> /inputs/container-compile.sh
```

No published ports, volumes, existing PGDATA, Docker socket mount, host namespace, provider credential, predecessor fixture, or source database is available inside this container. Its only host bind is the new read-only input directory. PGDATA is `/compiler/pgdata`, created by initdb on this new tmpfs. The shell directly invokes initdb and `postgres --single -j`; it bypasses the image entrypoint and its initialization scripts. Locale is C. Preloads are explicitly empty. [PostgreSQL single-user options](https://www.postgresql.org/docs/17/app-postgres.html)

Equal positive memory and memory-swap values prohibit container swap; setting memory-swap to zero would not. [Docker resource limits](https://docs.docker.com/engine/containers/resource_constraints/)

The controller and container have separate 512MiB ceilings, not a combined 512MiB ceiling. Docker daemon/runtime metadata and attachment overhead remain host costs outside those service limits. No image extraction, pull, daemon reconfiguration, or host PostgreSQL process belongs to this plan. Tmpfs and shared memory belong to the container's memory accounting.

Inspect only the new returned ID before start. Require the exact image, command, user, label, mount set, no port bindings, and container limits (Memory=536870912, MemorySwap=536870912, NanoCpus=500000000, PidsLimit=64). Refuse warnings that limits are unsupported. Capture stdout and stderr separately into new private files, each capped at 1MiB. Keep daemon logging disabled. Start no later than the controller's 30-second deadline, terminate only this owned container by 150 seconds from controller start, and finish inspection/owned cleanup by 180 seconds. An owning stop/failure hook must address the captured ID; killing the attached Docker client alone is insufficient. Preserve the ID and receipts if teardown fails. No retry.

## Four finite cases and completion rule

The prepared SQL begins a transaction, enables function-body validation, and creates only three NOLOGIN roles (`anon`, `authenticated`, `service_role`) and one empty synthetic table (`public.land_use_plans`, with the three referenced columns). It requires server_version_num=170006 and records version(). It executes the entire migration in each case, in this order:

1. `01-harmless.sql`: fixed source with only the opening comment changed. Expected compilation survivor, before all other cases.
2. `02-fixed.sql`: exact root fixed bytes. Expected compilation success.
3. `03-original.sql`: exact committed 6,500-byte original. Expected SQLSTATE 42601 and exact C-locale message `syntax error at end of input`. Capture exception context.
4. `04-restored.sql`: bytes identical to fixed. Expected compilation success.

Each case uses a nested PL/pgSQL exception block. Successful full execution raises the private ZP001 rollback sentinel; the handler requires both the completed-execution flag and exact sentinel message. The original must fail before that flag is set, with the specified parser error. Every subtransaction rolls back its function, revocation, and trigger changes. The SQL checks that the function and trigger disappear after each case. Outer ROLLBACK removes the table and three roles; a final DO checks their absence.

Require four ordered PostgreSQL NOTICE case-result messages with observed states `ZP001, ZP001, 42601, ZP001`, followed by exactly one NOTICE message `M424 ALL_FOUR_CASES_OK` and exactly one NOTICE message `M424 ROLLBACK_CONFIRMED`. Match emitted NOTICE message fields, not substrings in echoed SQL or error context. Reject any uncaught ERROR, FATAL, PANIC, missing/duplicate/out-of-order marker, output overflow, timeout, OOM, signal, unexpected container exit, version mismatch, or failed cleanup. Exit zero alone is insufficient in single-user mode. Save source hashes, stdout/stderr hashes, exit details, and the new container's final state. No result exists yet.

The original case supplies the intended failure sensitivity; the first comment mutation supplies the survivor. This test can establish native compilation of these exact bytes on this exact image with synthetic dependencies. It cannot establish guard behavior on real rows, RLS, existing trigger ordering, predecessor compatibility, migration history, restore/recovery, browser acceptance, hosted acceptance, or release readiness.
