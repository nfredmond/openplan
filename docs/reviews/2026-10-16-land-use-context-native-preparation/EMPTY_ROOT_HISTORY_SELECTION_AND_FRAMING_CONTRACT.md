# Two selected entries require an inert script contract

October 16, 2026. SOURCE ONLY. Author remains GPT-6.1 Sol/high on assigned
`t3-532d34c8`, branch `t3/land-use-context-geography-correction`, commit
`cd9f210ce50a38125fac9b42a2a9d28ca0eeed45`, app
`88ba8fdeec9326b2f2253ddbe9e49c67a8269ee8`. ROOT provisionally selects
TABLE645 and TABLE DATA13880 only. This is no consumer, extraction or grant.
The separate A0 catalogue failure does not change M1 authority.

## The release source supports the selection, with explicit limits

In REL_17_6, SortTocFromFile selects numeric IDs, discards text after semicolons,
and preserves requested order. Invalid/duplicate IDs can warn and continue;
unresolved in-range IDs fail. The caller must validate full identities itself.
_tocEntryRequired rejects unlisted ordinary entries before dependency checks;
the serial path does not add their dependencies. ENCODING, STDSTRINGS and
SEARCHPATH remain special; DATABASE requires createDB.

Script output adds comments, restrict/unrestrict, session settings and optional
tablespace/access-method settings. Selected definitions print as stored;
ownership can add ALTER OWNER. Data uses stored copyStmt when present. Search
path text is copied verbatim. Thus entry selection is not a SQL-content filter.

ReadToc counts all archive entries. PrintTOCSummary prints ordinary required
entries in nonverbose mode. This explains a filtered-count mechanism, not this
archive's exact four omissions. Three special settings plus a database entry
are a source-supported possibility. Their identities remain unknown. The two
printed identities remain independently pinned.
([archiver source](https://github.com/postgres/postgres/blob/REL_17_6/src/bin/pg_dump/pg_backup_archiver.c), functions/lines in private SOURCE_LOCATIONS.json.)

pg_restore.c accepts use-list, file and restrict-key. Without dbname it selects
script output; dbname and file conflict. A supplied valid key avoids random-key
generation. [Option flow](https://github.com/postgres/postgres/blob/REL_17_6/src/bin/pg_dump/pg_restore.c#L315-L344).
The proposed `OpenPlanM1HistoryInspection20261016` is nonempty ASCII
alphanumeric, matching the key validator. It is deterministic framing metadata,
not a security or execution authorization. [Key validator](https://github.com/postgres/postgres/blob/REL_17_6/src/bin/pg_dump/dumputils.c#L874-L908).

The CUSTOM reader checks the requested block ID, then decompresses its data.
It can scan/skip other blocks while locating it. Selected output is narrower
than physical archive access. [CUSTOM reader](https://github.com/postgres/postgres/blob/REL_17_6/src/bin/pg_dump/pg_backup_custom.c#L387-L544).
The COPY dumper appends a terminator; an INSERT dumper also exists. Actual COPY
form is not established by this TOC. [Data dumpers](https://github.com/postgres/postgres/blob/REL_17_6/src/bin/pg_dump/pg_dump.c#L2147-L2189).

## Pin the choice before accepting any future classification

The saved 706,854-byte TOC remains SHA802b17ac. The exact two original lines,
ordered TABLE then TABLE DATA with final LF, total146 bytes and SHA-256
`1d734465ad89f4d6cbdac4392bef29d748ae2e2e71c004440496869a131c52ab`.
Their IDs are645/13880, object OID6078981, schema supabase_migrations,
relation schema_migrations and owner label postgres. Require exact full lines
against saved TOC SHA before any tool process. Do not trust pg_restore to
validate the ignored tails. No other schema, constraint10750, ACL or object is
selected. No actual selection file is authored now.

The future argv choice remains the accepted loader/library/tool prefix, exact
RO selection, file stdout, literal restrict key and exact selected dump.
Exclude connection, role, create/clean, jobs, transaction, trigger, verbose,
filter, version/help/list and alternate selection options. No dependency or
framing clause grants access to another data subject.

Classify a future capture only if it fits the reviewed narrow script envelope:
one matching table definition/owner target, one matching COPY FROM stdin target
and reviewed columns, bounded opaque COPY body, exact completion and matching
framing key. Admit only reviewed literal session/frame forms. Check encoding,
standard strings and search-path values explicitly; do not accept arbitrary
SET/SELECT because its keyword looks familiar. Wrong/extra relations, COPY
targets, INSERT form, psql commands, truncation or unfamiliar framing refuse
classification. Preserve raw private output and stop without normalization or
another extraction. The exact table columns and archived framing values are
still unknown; a generic SQL parser is not a substitute.

Even an eligible envelope proves no original array/null/element semantics.
Keep COPY data opaque. A subsequent decoder needs separate source review for
COPY escapes, text arrays/bounds, NULL distinctions and original UTF-8 bytes.
Never infer rows by splitting commas, semicolons or arbitrary physical lines.
Raw statements and rows remain private data and never executable SQL/psql.

## Keep the finite ceiling and controls separate from permission

Retain64 MiB stdout,128 KiB stderr with zero accepted stderr,96 MiB artifacts;
one10-second call in30 seconds,512 MiB, zero swap, CPU50 percent, Tasks64;
inner25 seconds, parent40 plus two cleanup seconds. No broader ceiling or
history-size prediction is justified. Overflow, nonzero, any stderr, timeout,
unknown output or uncertain terminal retain partial custody and stop. No retry.

Use the same accepted binary34e80db8, loader bda779ea and pinned libraries,
explicit empty-root RO mappings, private paths/environment, isolation/security
guards and exact archive metadata/pre-post binary checks. No new broad mount,
credentials, sockets or native target. Previous capture is not a future grant.

New guards would need supplied controls only: harmless valid selection/framing
first, one wrong identity accepted by a disabled identity fence, and one wrong
or extra relation/COPY/frame accepted by its disabled fence. Require named
missing-refusal failures, reject unrelated reasons, restore exact bytes and
prove the intact baseline again. Add bounded stream refusal controls if that
guard changes. ROOT must review exact guards and cases before implementation.
No old9/12/5/nine-fixture replay follows automatically. No harness is authored.

ROOT can retain the hold or approve this source contract for later consumer
engineering. Archive-specific framing, table shape, all history contents and
the four hidden identities remain questions. Official release-tag excerpt
receipts are pinned, not full-source hashes or a binary build attestation; the
GitHub tag API returned Internal Error and remains retained. Old sources,
failures and custody stay unchanged. No runtime, original-dump contact, target
admission, local commit, join, push, PR, main update or release occurs. Native
M1/KI025,423/424/425 compatibility, roles/ACL/Auth, restore/installation,
browser/practitioner/science and full-V1 holds remain.
