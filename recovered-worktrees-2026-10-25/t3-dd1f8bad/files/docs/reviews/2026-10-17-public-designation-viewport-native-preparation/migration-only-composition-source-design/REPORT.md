# The authentic migration-only composition remains blocked

This packet returns a concrete source conflict before selecting dependent
commands. CLI2.111 enables a separate Realtime initialization job by default.
The joined config omits a Realtime override. Excluding the normal Realtime
service does not exclude this job. Its exact source reference uses
Realtimev2.120.3 in addition to the three previously pinned platform images.
No fourth image is selected here.

The inherited Realtime entrypoint runs release migrations, then self-host
seeding, then the requested eval. Seeding calls
`Application.ensure_all_started(:realtime)`. Production runtime config sets
the endpoint to `server: true`; application startup includes that endpoint,
database pools, extension supervisors and janitor workers. The CLI job sets
SEED_SELF_HOST and RUN_JANITOR true. Running that reference job unchanged
therefore does not satisfy the proposed no-listener boundary. No runtime was
observed. This is source behavior, not an installed defect.

The tag resolves to immutable Realtime source commit
`2bfc08bb538db800428632d55067fbd683c54963`. Its repo migration task alone is
not the CLI job: it omits self-host tenant/extension seeding, tenant migrations
and maintenance. The tenant path can load a PG17 schema SQL body on fresh
history and fall back to81 Ecto migrations. Thirty-two repo migration files
and81 tenant files are indexed as source metadata. Their complete bodies and
the PG17 schema SQL body are not reviewed by this packet. Substituting a raw
SQL glob or omitting this path would not close the authentic composition.

The decisive source is pinned in place and linked in [COMPOSITION.md](COMPOSITION.md).
No listener suppression, entrypoint bypass, fourth artifact, library setting,
repair grant, fake Auth helper, reduced GIS transcript or disabled trigger is
chosen. ROOT must dispose this dependency boundary before executable choices.

## What the ordered source read establishes

PG initialization, service migrations and application migrations have separate
creator roles and ordering domains. Sorting all timestamps across repositories
would change their meaning. [COMPOSITION.md](COMPOSITION.md) records the order,
including later grants that run after earlier-dated source migrations.

An additive Auth history correction is necessary. The PG init source inserts
seven2017/2018 version IDs. The locked Auth service has70 different source
version IDs. Pop checks exact version membership and retains prior IDs. The
intended successful full-chain union is77 IDs, not a70-row final catalogue.
The previous packet's phrase “70 declared source versions, including initial7”
cannot serve as the complete PG-initialized history oracle. Its original bytes
remain unchanged. The new private correction lists all77 IDs and their source
basis. No native catalogue, embedded artifact or successful application is
claimed.

All426 joined migration descriptors match the previously sealed descriptors.
Their3421472 bytes and54946 source lines are indexed without SQL parsing or
evaluation. The original425 manifest remains
`f80186e27fe29da985531536e55a0cedad118e9f5394410f7fb84d4bb64bfe81`.
Corrected424 and candidate426 remain exact. The text discovery finds Auth
references in194 files, Storage references in28, and12 Storage bucket INSERT
occurrences. These are source occurrences, not an installed dependency graph,
executed writes or generated-row totals. It finds no Realtime schema reference
in that lexical category, which does not cancel the independently enabled
platform setup job. Full426 semantic and generated-object closure remains open.

## Wire and footprint remain finite design

The18 RPC clients remain two harmless batches, two original batches, seven
faults and seven restored cases,156 calls total. Each71-case pass keeps the
original order:21 cases total222243 response bytes;50 cases total216948 bytes.
Each fits the unchanged262144-byte physical stream cap. These are independent
literal calculations, not native output or diagnostic bounds.

All properties, the synthetic private_note, geometry, IDs and returned
ordinality remain. matched_count remains actual int8 canonical decimal text
encoded as a JSON string. [WIRE_CAPTURE.md](WIRE_CAPTURE.md) exposes one proposed
session-local capture relation per client so complete actual rows precede a
separate native assertion without a second RPC. No capture SQL or consumer is
authored or approved for implementation.

Eighteen is not a complete process count. The unchanged reference needs a PG
container and three service job containers, with entrypoint children and
background workers. The three-image selection does not contain that fourth
service artifact. No total command count, daemon containment, no-port schedule,
mount closure, hard storage bound or300-second full-chain feasibility is
established. [FOOTPRINT.md](FOOTPRINT.md) states those obligations and unknowns.

This is a frozen source/design handoff. It does not admit fixture, consumer,
harness, runner, request, grant, epoch, attempt, image inspection or native
operation. The prior focused evidence and all native, Auth/RLS, SDK, performance,
build, desktop390, artifact, practitioner, fullM1, science, fullV1 and release
holds retain their separate meaning.
