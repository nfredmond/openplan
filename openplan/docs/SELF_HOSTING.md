# Operating your own OpenPlan instance

OpenPlan is free, open-source software. Running it still requires a computer,
storage, maintenance and, for some integrations, an external account or paid
usage. Start with the [local setup](../../README.md). Use
[FIRST_DEPLOYMENT](FIRST_DEPLOYMENT.md) to record what actually works on your
chosen installation; use this page for configuration and operating requirements.

Production builds allow a 6 GiB Node heap for TypeScript checking. Leave memory
for the operating system and other build processes as well. The default 4 GiB
heap exhausted during a clean v0.60 build; `npm run build` sets the larger
allowance without skipping type checks. This is a build-time requirement, not
the application server's runtime allocation.

## Deployment profiles and current evidence

| Profile | What exists | What remains unproved |
|---|---|---|
| Local evaluation on Linux with Docker Engine | Supabase CLI configuration, app commands, county-worker Compose and local modeling launchers | Installation by someone unfamiliar with the project, on a clean computer, using only the published instructions |
| Agency-owned production | App build/start commands and separate worker deployment guides | A complete hardened reference installation, unattended recovery and a full restore/cutover of representative agency data |
| Optional hosted providers | Supabase and Vercel integration plus worker deployment examples | Eligibility, cost, capacity, persistence and operating evidence for the agency's actual workload |

The CLI stack created by `npm exec -- supabase start` is for local development
and testing. Supabase says it is not hardened for production and must not be
exposed to external traffic. Agency production needs the separate
[Supabase self-hosting deployment](https://supabase.com/docs/guides/self-hosting),
or an appropriately configured managed service. Putting the web app behind a
public address does not change the CLI stack's status.

The free reference path uses an existing Linux computer and
[Docker Engine](https://docs.docker.com/engine/). Docker Desktop has separate
terms: [government entities require a paid subscription](https://docs.docker.com/subscription-billing/desktop-license/).
No paid provider is provisioned by these instructions. Every OpenPlan map can
use a configured MapLibre style without a Mapbox key; a few Mapbox-only
features (place search, the background picker and satellite imagery) are off
without one. See the map configuration below. This does not establish a
complete no-egress installation.

OpenPlan's target remains core planning work throughout all 50 states and DC,
with California the deepest implementation and separately validated AequilibraE
and ActivitySim methods. An installation that omits compute or other services
has reduced capability; it does not reduce that product commitment. See the
[v1 contract](../../docs/product/V1_PRODUCT_CONTRACT.md).

## Application configuration

Run app commands from the repository's nested `openplan/` directory. The root
README owns the local install sequence. The reference toolchain is Node 24;
[package.json](../package.json) declares the npm version and commands. This is
not a claim that every other Node version has been tested.

Copy [the environment template](../.env.example) to a private `.env.local` and
configure the services you actually run. Do not commit credentials. Public
browser keys and server secrets have different purposes; the Supabase service
role bypasses row-level security and belongs only in trusted server/worker
configuration.

| Setting | Purpose and acceptance check |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Point all components at the intended database. Confirm a saved project survives sign-out/sign-in and that a second workspace cannot read it. Local credentials belong only to the selected local instance. |
| `NEXT_PUBLIC_SITE_URL` | Canonical origin. Set the Supabase Auth Site URL to the same origin. Add `https://<address>/**` to its Redirect URLs for every other address people open the app on; a reset or confirmation asked for from an address that is not listed returns to the Site URL. The checked-in local Auth configuration uses `http://127.0.0.1:3000` and also allows `localhost` and `127.0.0.1` on any port. Test actual links. |
| `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN` | Public `pk.` token for map surfaces. The legacy `NEXT_PUBLIC_MAPBOX_TOKEN` alias is accepted. A secret `sk.` token is refused. The maps listed under "Maps without a Mapbox key" below can instead use a MapLibre style. Check the visible map and browser console, not token shape alone. |
| `CENSUS_API_KEY` | ACS requests: census tract loading for the equity map (a tract is stored only with its ACS demographics), ACS corridor demographics, model zone attributes and the equity overlay on model runs. Place search, including counties, county equivalents and their boundaries, reads keyless TIGERweb and works without it. A workspace can add its own key under Integration keys. Activate the key and confirm the required source data can be retrieved for the selected geography. A configured key does not establish data coverage. |
| `OPENPLAN_INTEGRATION_KEY_SECRET` | Primary high-entropy secret for stored workspace keys and sealed worker credentials. Generate securely, preserve with recovery configuration, and restrict access. New ciphertext uses this secret. Follow [integration secret rotation](#rotate-the-integration-encryption-secret) before changing it. |
| `OPENPLAN_INTEGRATION_KEY_PREVIOUS_SECRET` | Optional second secret for reading retained ciphertext during rotation. It does not enable storage without a usable primary. Reads preserve the stored bytes. Web and every worker that decrypts credentials need the same two secrets during a rolling transition. |
| `ANTHROPIC_API_KEY` | Optional cloud AI requests. Inspect the material being sent and the provider cost before enabling. Model overrides are listed in the environment template. |
| `OPENPLAN_SHARED_AI_KEY` | Set to `allow` so a production build lets workspaces without their own key use `ANTHROPIC_API_KEY`. Set it for a single-agency installation. Leave it unset on any deployment with public signup; each workspace then adds its own key. |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Optional outbound application email. Without these, teammate invitations use a copyable link. Supabase Auth email delivery is configured separately. Test invitation and password-reset flows independently. |
| `CHROME_EXECUTABLE_PATH` | Local Chrome/Chromium used for report PDF typesetting. If unavailable, the app uses its disclosed built-in writer tier; inspect the exported document. |
| `CRON_SECRET` | Shared secret for the authenticated maintenance requests listed below. Configure the scheduler's protected environment as well as the app. |
| `OPENPLAN_MAX_OWNED_WORKSPACES` | How many workspaces one person may own. Unset means 5, which includes the workspace created at signup. Each workspace has its own AI and run allowance, so this keeps one account from multiplying them on a deployment with public signup. Use a positive whole number; any other value falls back to 5. Requires migration `20261017000010`. This is an operator limit, not a paid tier. |
| `OPENPLAN_WORKSPACE_STORAGE_QUOTA_BYTES` | Total bytes one workspace may keep in Storage. Unset means 5 GiB (5368709120). Uploads, transit feeds fetched from an address (checked at their downloaded size), aerial previews copied into reports, generated report files, grant application exports, engagement review files, project evidence bundles and work program exports that would pass it are refused before any upload URL is issued or any byte is stored; if current use cannot be read, the file is refused. The total counts every object whose path begins with the workspace id. Public engagement photos have their own allowance and are not counted. Use a positive whole number; any other value falls back to 5 GiB. Requires migration `20261017000010`; migration `20261017000013` stops members from uploading report and grant export files around it. This is an operator limit, not a paid tier. |
| `OPENPLAN_MONTHLY_RUN_CAP` | Runs one workspace may start per UTC calendar month. Corridor analyses, report generations, scenario comparisons and network ingests are checked against the analysis runs recorded this month; model-run launches are checked against the model runs recorded this month and need room for 5. Unset, or any value that is not a positive whole number, means unlimited, so a deployment with public signup must set it to bound compute. If the count cannot be read, the run is refused. This is an operator limit, not a paid tier. |
| `OPENPLAN_MODELING_QUEUE_DEPTH` | Model runs one workspace may have queued or running on the processing worker at once. Unset, or any value that is not a positive whole number, means unlimited, so a deployment with public signup must set it to keep one workspace from filling the worker queue. This is an operator limit, not a paid tier. |
| `OPENPLAN_HEALTH_TOKEN` | Turns on `GET /api/health/deep`, which answers only `Authorization: Bearer <token>`. Unset means the route answers 404. It reads the database once and Storage once, gives each modeling worker's heartbeat age, checks each scheduled job's last success, and lists every migration version the build expects. Use a long random value and give the same value to your monitor. |
| `OPENPLAN_OPERATOR_NAME` | Optional public operator name for the footer and policy pages. Set before building. |
| `OPENPLAN_OPERATOR_CONTACT` | Optional public email address or phone number for the same pages. Set before building. |
| `OPENPLAN_SENTRY_DSN` | Optional. A Sentry project DSN (Sentry's free Developer plan works). Unset means error reports stay in this deployment's server log. When set, each browser error an error page catches, and each server request error, is scrubbed and sent to that project from the server. Browsers never contact Sentry, so the content-security policy does not change. |

`NEXT_PUBLIC_*` values are included at build time: rebuild after changing them.
Restart server processes after changing their private environment. A worker
container's environment file is read when the container is created; changing
the file and restarting only the app leaves that worker with old values.

For a fresh local evaluation or a verified, in-order update, use the
commands below. For an existing installation, follow each upgrade in order,
including [0.73.0](#upgrading-to-0730) and [0.74.0](#upgrading-to-0740).
The automatic demo updater and
`predev` cannot fill a gap below the last installed version.

```bash
npm exec -- supabase migration up --local
npm run dev
```

`npm run dev` also runs `predev`, which synchronizes local migrations. For an
already provisioned deployment, the app-only build/start sequence is:

```bash
npm ci
npm run build
npm start
```

`npm start` does not apply migrations, configure TLS, supervise services or
install Supabase. Apply release-appropriate migrations to the intended target
before admitting traffic. A linked project targets a remote database. Keep
local rehearsals on `--local`. Independent Supabase provisioning, roles and
extensions still need a tested OpenPlan installation recipe.

### Limits on public signup and public input

OpenPlan limits public input per connection: comments, supports, photos,
survey responses and saved drafts, and update sign-ups. A connection is the
leftmost address in the first of `x-forwarded-for`, `x-real-ip` and
`cf-connecting-ip`. An IPv4 address counts as itself. An IPv6 address counts by
its /64 network, because one household or phone normally holds a whole /64 and
picks new addresses inside it. Vercel overwrites `x-forwarded-for` with the
address it received the request from
([request headers](https://vercel.com/docs/headers/request-headers), read
November 2, 2026). Anywhere else, put a proxy in front of the app that replaces
these headers with the real client address; otherwise each limit takes the
client's word for who it is.

Signup, confirmation and password-reset email never pass through OpenPlan. The
sign-up and sign-in pages call Supabase Auth from the browser, so OpenPlan
cannot cap that email. Supabase Auth limits it instead
([Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits), read
November 2, 2026):

- **Emails sent by Supabase Auth.** Counted per project, per hour, across every
  Auth endpoint that sends email. The built-in email provider allows 2 per hour.
  With custom SMTP, as on the hosted installation, the operator sets the number
  in the Supabase dashboard under **Authentication > Rate Limits**, or through
  the Management API field `rate_limit_email_sent`.
- **Sign-ups and sign-ins.** Counted per IP address; the default is 30 requests
  per 5 minutes. Supabase does not say whether it groups IPv6 addresses.

The email limit is hourly, so the most Auth can send in a day is 24 times it.
Choose a number whose daily total fits the email provider's daily quota after
the mail OpenPlan sends itself (such as teammate invitations and update sign-up
confirmations, at most 30 per campaign per day). When the limit is reached,
Auth sends nothing more that hour, including password resets for existing
accounts. An independently hosted Supabase Auth has its own setting for this
limit; this guide has not verified its name.

## Rotate the integration encryption secret

This procedure changes the secret that encrypts provider credentials. It does
not change the provider's API key. Keep a protected copy of both secrets with
the database and worker-journal backups. Do not put either value in a command
argument, report, log or public environment variable.

1. Deploy the version with second-secret support to the web app and every
   worker that reads sealed credentials. Keep the existing primary secret.
   Before replacing an already configured distinct second secret, establish
   that no required record, request, journal or restore point needs it. If it
   is still needed, stop this rotation and retain both existing secrets.
   Two slots cannot preserve three required secrets. This procedure supplies
   no automatic inventory or migration to retire an occupied slot.
2. Generate a new high-entropy secret. Keep the old primary, and set
   `OPENPLAN_INTEGRATION_KEY_PREVIOUS_SECRET` to the new secret on every reader.
   Restart or redeploy each process. Although named "previous", this setting
   can prepare the next secret for reading. Confirm every reader has this
   configuration before proceeding. An old process with only the old secret
   cannot read new ciphertext.
3. Change each process to the new primary with the old secret in
   `OPENPLAN_INTEGRATION_KEY_PREVIOUS_SECRET`. Restart or redeploy each one.
   During this transition, prepared processes can read writes from either
   primary. New writes use that process's configured primary.
4. Check an existing workspace key and a new save through the normal workflow.
   Check retained worker requests separately, without dispatching an uncertain
   provider request again. A successful key save does not prove queue recovery.

Reads do not re-encrypt workspace rows or sealed request envelopes. Rewriting
them can change the ciphertext fingerprints that protect queued requests.
Before an app or worker rollback, establish that the candidate readers support
every secret needed by required records. Once required records need both
secrets, keep the web app and credential-reading workers on a build with
second-secret support. Schema compatibility alone does not make an older
single-secret build safe. Do not rewrite retained rows or queued envelopes
to fit it. Use a compatible roll-forward fix if compatibility is uncertain.
See the [hosted rollback procedure](ops/HOSTED_RECOVERY.md#roll-back-the-hosted-app).
There is no automatic inventory or bulk re-encryption command. Keep the old
secret until an inventory establishes that no required live record, retained
request, journal or restore point still needs it. Saving a workspace key again
does not update older queued envelopes or backups. Removing the second secret
makes ciphertext written with it unreadable. A missing or short primary still
disables key storage and decryption, even with a usable second secret.

This read compatibility is not provider-key revocation or a complete response
to a disclosed encryption secret. Plan those actions separately. No hosted
secret rotation is implied by shipping this code.

## Local compute and document processing

A shared public worker service has not been commissioned by this review. The planned hosted preview will need the services for its advertised workflows. Independent operators run those services on
their own infrastructure or arrange a separate provider. Long-running compute
needs a durable worker process, its inputs and persistent artifact storage.

**County-onramp worker.** Before creating its container, configure
`CENSUS_API_KEY`, `OPENPLAN_COUNTY_ONRAMP_WORKER_URL` (the local job endpoint is
`http://127.0.0.1:8686/jobs`), `OPENPLAN_COUNTY_ONRAMP_WORKER_TOKEN` and a separate
`OPENPLAN_COUNTY_ONRAMP_CALLBACK_BEARER_TOKEN` in `.env.local`. Both sides must
use the matching token for each direction. Set
`OPENPLAN_COUNTY_ONRAMP_CALLBACK_ORIGIN` when the worker needs a different
reachable callback origin. Then, from the app directory:

```bash
npm run modeling:up
npm run modeling:logs
```

The [Compose file](../../workers/county_onramp_worker/docker-compose.yml) uses
host networking, a loopback listener and a repository bind mount. This is the
Linux reference topology. Check host/user permissions and callback reachability;
a Docker Desktop installation needs its own networking review. After changing
worker environment values, recreate the affected container with the configured
environment and preserve its mounted data. Restart the app too. An accepted job,
authenticated callback and inspectable output establish more than a health reply.

**General demand-model workers.** `npm run modeling:local` starts the local
AequilibraE and ActivitySim pollers. It is a separate path from `modeling:up`,
which starts the county-onramp service. The launchers discover existing Python
environments; they do not install a complete execution environment. Follow the
[AequilibraE guide](../../workers/aequilibrae_worker/DEPLOY.md) and
[ActivitySim guide](../../workers/activitysim_worker/DEPLOY.md).
Both local AequilibraE launchers check installed AequilibraE, NumPy and pandas
versions against `workers/aequilibrae_worker/requirements.txt`, then check imports.
The preflight uses `packaging`, included in that requirements file. Automatic
selection tries `.venv311`, then `.venv`, and reports rejected candidates. To bind
an existing external environment, set an absolute interpreter path, quoted when
it contains spaces:

```bash
OPENPLAN_AEQUILIBRAE_PYTHON="/path to execution env/bin/python" npm run modeling:local
```

The same variable works with `npm run worker:aequilibrae`. An explicitly selected
missing, nonexecutable or incompatible interpreter stops the launcher without
fallback. The check does not install or modify an environment. Dependency
adherence and imports do not establish numerical behavior or scientific validity.
ActivitySim explicitly falls back to preflight-only when its execution
environment is missing. A running poller therefore does not establish that
ActivitySim executed, and an executed model does not establish scientific validity.

For co-located run artifacts, configure `OPENPLAN_WORKER_LOCAL_ROOT` to the
persistent filesystem root shared by the app and worker. Include required
`local://` artifacts in recovery inventory. A remote worker cannot use an
unshared local path as if it were object storage.

`OPENPLAN_MODELING_WORKER` declares whether a poller is deployed or absent;
observed run and heartbeat evidence also matter. The optional push endpoint uses
`OPENPLAN_MODELING_WORKER_URL` and `OPENPLAN_MODELING_WORKER_TOKEN` together.
Follow its deployment guide for polling versus push-only configuration. Current
heartbeat/reaper behavior still needs long-run interruption and recovery proof;
keep a failed or inconclusive run in that state until its evidence is resolved.

**Documents and aerial processing.** Local text extraction and OCR are distinct
from cloud AI extraction of structured material. OCR uses
`OPENPLAN_KB_OCR_WORKER_URL`, `OPENPLAN_KB_OCR_WORKER_TOKEN`,
`OPENPLAN_KB_OCR_CALLBACK_BEARER_TOKEN` and `OPENPLAN_KB_OCR_CALLBACK_URL`.
Install the language data selected by `OPENPLAN_KB_OCR_LANGUAGES`; the callback
ceiling is configured by `OPENPLAN_KB_OCR_CALLBACK_MAX_BYTES`. Follow the
[OCR deployment guide](../../workers/ocr_worker/DEPLOY.md). Aerial processing has
its own [worker deployment guide](../../workers/odm_worker/DEPLOY.md) and
configuration in the environment template. An external worker receives the
inputs needed for its job; selecting a remote endpoint changes where those
inputs are processed.

**OWP review-file rendering.** After applying the additive migrations, run
`npm run worker:document-exports` from `openplan/` as a supervised process.
It uses the same private Documents bucket and database job records as intake;
there is no additional queue service. Configure the app's Supabase URL and
service-role key in the private `.env.local` read by this command. Install
Poppler (`pdftoppm`) and a compatible Chrome/Chromium executable; set
`CHROME_EXECUTABLE_PATH` if it is not `/usr/bin/google-chrome`. A proposal with
cited source charts cannot silently fall back to a PDF renderer that omits them.
No AI provider account is required for manual preparation, text/OCR intake,
reconciliation or review files.

`OPENPLAN_DOCUMENT_EXPORT_WORK_DIR` selects a private persistent cache directory;
the default is `~/.local/state/openplan/document-exports`. Back it up with the
Documents bucket and database. A completed artifact records its revision,
format, checksum and storage identity. A worker restart can resume an expired
lease and reuse verified rendered bytes; a failed job offers retry in Programs.
The cache is retained without automatic cleanup. Treat it as confidential and
monitor disk use. Print the workbook's selected **Print summary** sheet; use the
PDF for the complete formatted program. Wide editable workbook tabs are intended
for on-screen review, not entire-workbook printing.

**Engagement translation worker.** Staff and public comment generation uses
`npm run worker:translation-generation` from `openplan/`. Apply all migrations
through `20261014000020_engagement_public_translation_queue.sql` first; an
upgrade from v0.58.1 applies eleven migrations without resetting saved data.
Use the app's Supabase service credential and integration encryption secret.
Keep `OPENPLAN_TRANSLATION_GENERATION_WORK_DIR` on private durable storage and
reuse it after restart so retained output can be delivered without another model
call. The default directory is partitioned by database beneath
`~/.local/state/openplan/translation-generation-worker/`. Back it up with the
database. Requests stay queued until the worker runs; `-- --once` performs one
claim or recovery cycle. The [runbook](ops/RUNBOOK.md#translation-recovery-worker)
explains interrupted attempts and retained output. Manual translation wording
and saved reads do not require new provider usage.

**Synthesis preparation worker.** Apply migrations through
`20261015000012_engagement_synthesis_preparation_queue.sql`, then run
`npm run worker:synthesis-preparation` from `openplan/`. It prepares explicitly
enqueued segment, context and thematic requests using retained inputs. It does
not create provider authorization or make model calls. Staff generation controls
remain under development. Add `-- --once` for one bounded recovery/discovery pass.

Use the app's Supabase URL and service credential. Keep
`OPENPLAN_SYNTHESIS_PREPARATION_WORK_DIR` on private durable storage; the worker
partitions that absolute root by database target. The default root is
`~/.local/state/openplan/synthesis-preparation-worker`. SIGINT and SIGTERM stop
active work and polling. Restart with the same root and database to recover
pending attempts. The [preparation runbook](ops/RUNBOOK.md#synthesis-preparation-worker)
defines exit codes, retained custody, limits and supervisor requirements.

**Saved API generation worker.** The retained API-job worker
can be started with `npm run worker:provider-api` from `openplan/`, after applying
migration `20261012000002_assistant_api_turns.sql`. `npm run worker:provider-api --
--once` performs one recovery or queue cycle. In a project, open Planner Agent, then Project task · choose provider, and select
Saved API. Choose a connection and one of its configured model IDs,
review its destination and sharing scope, and acknowledge any provider charges.
The request stays queued until this worker receives it. Workspace settings
retains each configuration revision; editing or revoking a connection interrupts
its active old-revision requests and keeps completed history.
Use the same private Supabase URL, service-role key and integration encryption
configuration as the app. No provider key is read from an environment fallback.

The command needs Node 24 and Linux `/usr/bin/flock` plus `/usr/bin/cat`, as does
the native connector. `OPENPLAN_PROVIDER_API_WORK_DIR` selects a private persistent
directory. The default is a deployment-specific directory under
`~/.local/state/openplan/provider-api-worker`, derived from the configured
Supabase URL. Its journal retains that exact destination and attempt identity.
Back it up privately with the database; it contains frozen project information
and may contain an undelivered answer, but does not store provider credentials.

A restart of a running attempt records interruption and never calls the model
again. A completed journal retries only its exact result delivery. If database
access fails, retain the journal and restart against the same deployment. A
corrupt or differently targeted journal is refused before dispatch. Preserve the
directory for recovery; do not erase it or transplant it between deployments to
clear an error. SIGINT/SIGTERM abort active work and preserve delivery state.
Cancellation is observed periodically and rechecked at database completion; it
cannot reverse a provider request or charge already accepted. Reservations are
conservative dispatch accounting, not invoices. Real process and browser recovery checks use a synthetic local API, so live
provider account access, billing and answer usefulness remain unmeasured. See the
[worker evidence](../../docs/reviews/2026-09-12-api-worker/VERIFICATION.md) and
[project UI evidence](../../docs/reviews/2026-09-12-api-project-ui/RESUME.md).

**Map packages.** Migration `20261017000001_project_map_packages.sql` adds map
package records and the private `project-map-packages` bucket, 1 GiB per object.
Files arrive through short-lived signed upload URLs, so the storage service's
own upload limit must allow them: the local `supabase/config.toml` sets
`file_size_limit = "1GiB"`, and a hosted project needs the same in its storage
settings. `OPENPLAN_MAP_PACKAGE_MAX_BYTES` lowers the ZIP size the app accepts.
OpenPlan runs no model for a package and holds no provider key for it. Claude
Fable 5.1 builds packages on a planner's own computer through the connector's
`maps` command; see the [connector guide](../../workers/planner_agent_connector/README.md#map-packages).

When working with multiple local stacks, supply `OPENPLAN_SUPABASE_WORKDIR`
explicitly to **every** live test/QA command. The application `.env.local` is not
implicitly loaded by Vitest. Example: `OPENPLAN_SUPABASE_WORKDIR=/absolute/stack
npm run test:rls-live` (one shell command). The guarded `db:sync` additionally
refuses a stack whose API URL differs from the application's effective URL.

## Services, schedules and upgrades

The opt-in retained transit import candidate has a separate
[worker and recovery procedure](ops/GTFS_MANAGED_INGESTION.md). It requires
coordinated private file persistence and explicit worker installation. Its four
migrations remain unreleased; do not enable it on an unverified installation.

A production installation needs named ownership of TLS, firewall rules,
service supervision, database and storage persistence, secrets, outbound
connections, monitoring, backups and recovery. No single checked-in command
currently establishes all of those for a new agency.

The schedules in [vercel.json](../vercel.json) are:

| Authenticated GET endpoint | Required schedule |
|---|---|
| `/api/cron/reap-model-runs` | Every 5 minutes |
| `/api/cron/reap-gtfs-ingests` | Every 15 minutes |
| `/api/cron/sweep-deadlines` | Daily at 13:00 UTC |
| `/api/cron/sweep-engagement-photos` | Daily at 10:30 UTC |
| `/api/cron/sweep-staged-uploads` | Daily at 11:47 UTC |

On a self-hosted installation, arrange a scheduler that sends
`Authorization: Bearer <CRON_SECRET>` using a protected environment and records
failures. Merely setting a variable in an interactive shell does not configure
cron. Confirm the intended cleanup/reminder effects as well as delivery.

### Monitoring

- `GET /api/health` is public and reads nothing. It names the commit, the
  version, and how many migrations the build expects with the latest version.
  Point a free uptime monitor at it; a reply proves the app answers, not that
  its database works.
- `GET /api/health/deep` needs `OPENPLAN_HEALTH_TOKEN`. It answers 503 when the
  database or Storage read fails. Only the modeling workers write heartbeats;
  the Node queues do not yet, so a stopped queue does not show here.
  It also answers 503 when a scheduled job that has succeeded before goes past
  its limit: three intervals for the two frequent schedules above, and two days
  and three hours for the daily ones. A job that has never succeeded is only a
  notice, so a job you run once by hand and then stop scheduling will fail the
  check.
- `npm run ops:check-deep-health` compares the migrations the deployed build
  expects with the ones a Supabase-hosted project has applied, and fails when
  the database lacks one. It needs `OPENPLAN_HEALTH_URL`,
  `OPENPLAN_HEALTH_TOKEN`, `OPENPLAN_SUPABASE_PROJECT_REF` and a Supabase
  personal access token in `SUPABASE_ACCESS_TOKEN`, which it uses only to list
  migrations. It compares whole sets, because migrations may be applied out of
  numeric order. The repository's Production Health workflow runs it when the
  repository variable `OPENPLAN_SUPABASE_PROJECT_REF` and the secrets
  `OPENPLAN_HEALTH_TOKEN` and `SUPABASE_ACCESS_TOKEN` are set; until then it
  prints a notice. An independently hosted Supabase has no Management API; run
  `npm exec -- supabase migration list` against it instead.
- Error pages report what they caught to `/api/client-errors` on the same
  deployment, which writes one scrubbed line to the server log (and to Sentry
  when `OPENPLAN_SENTRY_DSN` is set). Reports carry the page path with share
  and invitation tokens replaced, the error's type, message, digest and stack,
  and no user, workspace, cookie or query string.
- Responses carry a `Content-Security-Policy-Report-Only` header beside the
  enforced policy. It is the same policy without `'unsafe-eval'`; browsers
  report what it would block to `/api/csp-report` and block nothing.

Before upgrading, read the [release notes](../../CHANGELOG.md), capture the
[recovery inventory](ops/BACKUP_AND_RESTORE.md), and rehearse the release against
populated data. Coordinate migrations and app/worker rollout rather than racing
an automatic deployment. Forward migrations are not an automatic rollback path;
old-code compatibility must be established for the particular release. Keep the
previous instance and recovery point until the new one is accepted.

### Upgrading to 0.74.0

**Start at the complete 478-migration history from 0.73.x.** An older
installation must first finish the [0.73.0 upgrade](#upgrading-to-0730)
using that release's files. Check all versions, names, source files and
schema against the installed release. Stop if any differ. The nine new
files run together from `20261230000100` through `20261230000900`.
Do not replay an earlier group or use `--include-all` for this step.

Use the [reviewed migration and postcheck hashes](../../docs/ops/hosted-install-windows/20261231-planner-records/README.md#release-identity).
The generator requires the 487-file digest
`230c62f7e1d74d903e9cf9bb8fb8a32b71ac95672a5f1b267e74975999d3b825`.
The nine files contain 133 statements, including a separate revocation
on the request cost sequence. Discard the 132-statement plan and the old
133-statement plan that opened receipt entry. Rehearse the corrected files.

Use this procedure only for an independent PostgreSQL 17 installation
with the Supabase schema, `postgres` database and role, permission to read
`pg_control_system()`, a direct connection and Python 3.11 or later.
The hosted OpenPlan service requires its own [reviewed installation
packet](../../docs/ops/hosted-install-windows/20261231-planner-records/README.md).

1. Schedule a maintenance window. Stop old instances, workers, scheduled
   jobs and direct API clients. Keep writes paused through readback.
   Capture the database and private Storage. Keep integration keys, local
   files and worker state separately. Verify a logical restore in a new
   isolated cluster with a different system identifier. Keep outbound
   integrations disabled. Check file contents, records and permissions.
2. Configure direct libpq services `op073_source` and `op074_rehearsal`
   with verified endpoints and transport settings. Keep credentials out of
   commands and logs. Set `source_id` and `rehearsal_id` from the separate
   provisioning records. From the 0.74.0 repository root in Bash, compare
   identities and histories before generating the rehearsal file.

```bash
set -euo pipefail
umask 077
work=$(mktemp -d)
packet=docs/ops/hosted-install-windows/20261231-planner-records
history='SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version'
identity='SELECT current_database(), current_user, system_identifier FROM pg_catalog.pg_control_system()'
read_openplan_database() { psql -X -w -v ON_ERROR_STOP=1 -At -d "service=${1:?}" -c "${2:?}"; }
check_openplan_identity() {
  local actual
  actual=$(read_openplan_database "${1:?}" "$identity") || return
  test "$actual" = "postgres|postgres|${2:?}"
}
test "${source_id:?}" != "${rehearsal_id:?}"
check_openplan_identity op073_source "$source_id"
check_openplan_identity op074_rehearsal "$rehearsal_id"
read_openplan_database op073_source "$history" > "$work/original"
test "$(wc -l < "$work/original")" -eq 478
service=op074_rehearsal
expected_id=$rehearsal_id
```

3. Start here for each target in the same Bash session. Run the precheck
   in a read-only transaction. It must succeed with no rows. The offline
   generator then writes a file for that cluster. Review it before use.
   When run, the file checks the database, role and cluster, locks the
   ledger and verifies the complete history before and after the upgrade.
   It runs the pinned postcheck after all nine history inserts and before
   schema notification and commit. A failed check aborts the transaction.

```bash
check_openplan_identity "$service" "$expected_id"
read_openplan_database "$service" "$history" > "$work/before"
cmp "$work/original" "$work/before"
psql -X -w -v ON_ERROR_STOP=1 -qAt -d "service=${service:?}" \
  -c 'BEGIN READ ONLY' -f "$packet/prechecks/10-predecessors.sql" \
  -c 'COMMIT' > "$work/$service-precheck"
test ! -s "$work/$service-precheck"
out="$work/$service"
python3 scripts/ops/hosted-install/prepare_local_074.py \
  --system-id "$expected_id" --output "$out"
```

4. After review, run this block once. The second connection repeats the
   postcheck after commit. It expects empty new tables. Only `postgres`
   may hold rights on the request cost identity sequence. The application
   roles must have no effective read, update or usage rights on it.

```bash
psql -X -w -v ON_ERROR_STOP=1 -d "service=${service:?}" -f "${out:?}/478-to-487.sql"
psql -X -w -v ON_ERROR_STOP=1 -d "service=$service" \
  -c 'BEGIN READ ONLY' -f "$packet/postchecks.sql" -c 'COMMIT'
read_openplan_database "$service" "$history" > "$work/$service-after"
test "$(wc -l < "$work/$service-after")" -eq 487
head -n 478 "$work/$service-after" > "$work/previous"
cmp "$work/original" "$work/previous"
```

5. Verify the nine new names against the [changelog](../../CHANGELOG.md).
   Check submittals, reports, claims, plan targets, close-out, contributions
   and schedules on the isolated copy. Verify that authenticated cost
   edits preserve their order, direct receipt calls fail and one-step
   payment still works. Confirm the source still matches
   the captured history. After a successful rehearsal, verify the source
   backup is current and writes are still paused. Set `service=op073_source`
   and `expected_id=$source_id`. Repeat steps 3 and 4 with a newly generated
   file. Deploy the matching app and workers. Check the serving commit,
   health, full history and affected workflows before restoring traffic.

**If any step fails or the connection drops, stop.** A readback failure
can follow a successful commit. Reconnect and verify the actual history
and records before deciding how to recover. Never replay a committed
transaction. Preserve new records. A recovery build must show the targets
and citations saved at adoption, even after later monitoring edits.

**Keep individual deposits and retention releases read-only.** One-step
payment remains available. Older readers can count a disallowed amount as
cash received. Do not grant entry manually. Follow the [separate activation
checks](../../docs/ops/hosted-install-windows/20261231-planner-records/README.md#separate-window-for-deposit-entry)
before enabling entry in a later release.

### Upgrading to 0.73.0

**Use a maintenance window for a direct upgrade from 0.72.0.** That release
contains 430 migrations. The new release contains 478. The 48 additions
include a file that sorts below the previous maximum.

1. Identify the running commit, database, Storage and workers. Save the full
   ordered list of migration versions and names for the original database.
   Compare it to the files shipped in the running release, including their
   contents and any local changes. Stop on unexpected gaps, extra versions,
   edited files or schema drift. Reconcile any prerelease October award
   renumbering described in the [changelog](../../CHANGELOG.md) first.
2. Restore a populated copy to a new, isolated PostgreSQL cluster with a
   distinct system identifier. Disable outbound integrations and workers.
   Rehearse **all seven groups** below on that copy. Check representative
   records, file contents and permissions. Verify that the original history
   remains unchanged. A physical clone can share a system identifier. Use
   a logical restore into a freshly initialized cluster for this exercise.
3. Drain writes, scheduled tasks and workers, including crash retrieval.
   Stop old app instances. An old client can fail to close an award or
   read comments after these changes. Make and verify a fresh database
   and private Storage backup. Retain integration keys, worker journals,
   volumes and local files separately. Test restoration before proceeding.
4. For an independent installation, repeat the rehearsed steps with a new
   set of files bound to the original cluster. For the OpenPlan hosted
   site use the [hosted installation kit](../../scripts/ops/hosted-install/README.md)
   and its own reviewed plan, restored-copy rehearsal and rollback trial.
   The hosted kit rejects versions below the installed maximum. Never use
   these independent upgrade files on that site.

#### Apply one group at a time

The [offline generator](../../scripts/ops/hosted-install/prepare_local_073.py)
supports the exact 430-file 0.72.0 baseline on PostgreSQL 17 with the
Supabase schema, the `postgres` role and database, and permission to read
`pg_control_system()`. It requires Python 3.11 or later and unmodified
release files. Use a direct connection. If any prerequisite is missing,
stop. A custom or managed installation needs its own reviewed procedure.

Configure separate libpq service profiles named `op072_source` and
`op073_rehearsal` with explicit hosts, ports, database, user and appropriate
transport verification. Keep credentials out of commands and logs. From
the repository root in Bash, save the original history to a **new** private
directory and identify both targets. Compare each result with the endpoint
and system identifier recorded when that cluster was provisioned.
Set `source_id` and `rehearsal_id` from those separate records.

```bash
set -euo pipefail
umask 077
work=$(mktemp -d)
history='SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version'
identity='SELECT current_database(), current_user, system_identifier FROM pg_catalog.pg_control_system()'
read_openplan_database() { psql -X -w -v ON_ERROR_STOP=1 -At -d "service=${1:?}" -c "${2:?}"; }
check_openplan_identity() {
  local actual
  actual=$(read_openplan_database "${1:?}" "$identity") || return
  test "$actual" = "postgres|postgres|${2:?}"
}
test "${source_id:?}" != "${rehearsal_id:?}"
check_openplan_identity op072_source "$source_id"
check_openplan_identity op073_rehearsal "$rehearsal_id"
read_openplan_database op072_source "$history" > "$work/original"
read_openplan_database op073_rehearsal "$history" > "$work/restored"
cmp "$work/original" "$work/restored"
service=op073_rehearsal
expected_id=$rehearsal_id
```

Run this block once per target in the same Bash session. Start on the
rehearsal copy. After the rehearsal and fresh backup,
repeat this block with `service=op072_source` and `expected_id=$source_id`.
Keep the original inventory. Each service gets its own directory.

```bash
check_openplan_identity "$service" "$expected_id"
read_openplan_database "$service" "$history" > "$work/before"
cmp "$work/original" "$work/before"
out="$work/$service"
python3 scripts/ops/hosted-install/prepare_local_073.py \
  --system-id "$expected_id" --output "$out"
```

Review the generated SQL. Each file checks the cluster and exact starting
history, locks the migration ledger, runs one READ COMMITTED transaction
and records the statements for each new version. The first group includes
the earlier award file. The generator removes the seven known outer
transaction wrappers, including both November commits, and checks the
new history before committing. It requests an API schema reload.

Run the checks in the table for each group. Use this command for the first
one, then change `group` to the next filename, such as `448-to-455`, only
after checking the result and preparing the next checkpoint. Keep the
same verified service and generated directory. Do not run a loop.

```bash
group=430-to-448
psql -X -w -v ON_ERROR_STOP=1 -d "service=${service:?}" -f "${out:?}/$group.sql"
read_openplan_database "$service" "$history" > "$work/$service-$group"
test "$(wc -l < "$work/$service-$group")" -eq "${group##*-}"
```

On any error or lost connection, stop. Read the actual history in a
fresh session, verify all records at the last committed checkpoint and
resolve the cause before continuing. Earlier groups may already be
committed. Never replay a completed group or edit the history to force
progress. After the rehearsal, check that the original did not change.

```bash
read_openplan_database op072_source "$history" > "$work/after-rehearsal"
cmp "$work/original" "$work/after-rehearsal"
```

| History | Check before advancing |
|---|---|
| 430 to 448 | Check the award exception, the October grants and constraints and the final safety seed lock. Refresh the API schema cache. |
| 448 to 455 | Apply the [seven November files](../../docs/ops/hosted-install-windows/20261114-seven-migrations/README.md) in one transaction. |
| 455 to 458 | Check duplicate request numbers on each award, ignoring case. Apply [award custody](../../docs/ops/hosted-install-windows/20261117-award-custody/README.md) in one transaction. |
| 458 to 459 | Check historic closures and review outstanding handoffs under the [reimbursement controls](../../docs/ops/hosted-install-windows/20261212-reimbursement-controls/README.md). |
| 459 to 461 | Apply both [measure controls](../../docs/ops/hosted-install-windows/20261215-measure-controls/README.md) in one READ COMMITTED transaction. |
| 461 to 462 | Take a new backup. Install the [award calendar](../../docs/ops/hosted-install-windows/20261215-award-calendar/README.md) separately. |
| 462 to 478 | Check workspace links, crash geometry, reminder recipients and billing. Only sites already at this starting history can use the [rolling comment reader sequence](../../docs/ops/hosted-install-windows/20261229-private-comment-codes/README.md). |

Check the entire final history through `20261229050000`, then deploy the
matching app and workers. Build AequilibraE from the repository root and
include the shared modeling code for both engines. If using aerial processing,
rebuild that worker and regenerate saved flight lines. Verify the commit on
each instance, authorized reads, saved records and private downloads before
restoring traffic. Review signup limits, staged-upload cleanup and reminder
delivery before resuming scheduled work. Keep the previous build and recovery
materials until these checks pass.

#### Optional local CLI compatibility test

Use a **different disposable copy** for this test. It cannot replace the
grouped rehearsal. In the nested `openplan/` app directory, set `copy` to
the absolute work directory of that local Supabase CLI stack. Check its
`supabase/config.toml`, unique project ID, API and database ports, running
container and database identifier against the rehearsal inventory. Confirm
that the directory contains exactly the 478 migration files from 0.73.0.
Compare the original and copy histories before the test. Verify the original
again afterward. Never point this command at an installed service.

```bash
npm exec -- supabase migration list --local --workdir "${copy:?}"
```

Only if the history matches a listed 0.70.0, 0.71.0 or 0.72.0 base, and
`20261018000003_award_condition_handoff.sql` is the **only** missing file
below its maximum, use the [listed exception](../supabase/inserted-below-shipped-mark.json).
Stop on any unexplained difference.

```bash
npm exec -- supabase migration up --include-all --local --workdir "${copy:?}"
npm exec -- supabase migration list --local --workdir "${copy:?}"
```

### Updating a local walkthrough

The [safe walkthrough updater](../scripts/ops/safe-refresh-walkthrough.py)
maintains an already configured local service. The desktop control uses this
entry point. It checks the service directory and reported predecessor commit,
builds a separate candidate, retains changed source/runtime and recovers after
a failed promotion. Its local journal supports interrupted-update recovery.
The underlying shell builder remains a low-level tool; direct invocation does
not provide these recovery protections. See the [operator instructions](ops/RUNBOOK.md#local-demo-update-and-recovery)
and [isolated exercise record](../../docs/reviews/2026-09-06-housekeeping/VERIFICATION.md).
Runtime database identity and accepted-release selection remain unproved. Use
[which-openplan.sh](../scripts/ops/which-openplan.sh) and recorded build identity
alongside actual saved-work checks.

## External connections and optional providers

Local storage does not mean offline operation. The following is the inspected
integration inventory; a complete network trace of every reachable workflow has
not been performed. Record the services enabled for your installation and verify
sensitive workflows before using private planning material.

| Destination | Information sent or retrieved |
|---|---|
| Mapbox | Map styles, tiles and camera/area requests. GIS import static previews send the imported layer's bounding polygon in the image request. The public engagement map's place search sends what a resident types and the map's centre to Mapbox's geocoder; `OPENPLAN_PUBLIC_PLACE_SEARCH=off` removes it. See [pricing](https://www.mapbox.com/pricing) and [GL JS license](https://github.com/mapbox/mapbox-gl-js/blob/main/LICENSE.txt). |
| Map style host (only without a Mapbox key) | When `NEXT_PUBLIC_OPENPLAN_MAP_STYLE_URL` names a public style such as OpenFreeMap's, the resident's browser fetches the style, tiles, fonts and sprites from that host. A style served by the deployment itself sends nothing out. |
| Configured Supabase origin | Accounts, planning records, files and database queries. Local CLI evaluation keeps this service local; choosing a hosted origin sends this traffic to that provider. See [hosting responsibilities](https://supabase.com/docs/guides/self-hosting) and [managed pricing](https://supabase.com/pricing). |
| Census, TIGERweb, LEHD, OSM and other source services | Geography/source queries and downloads. Consult [Census](https://www.census.gov/data/developers.html), [TIGERweb](https://tigerweb.geo.census.gov/), [LEHD](https://lehd.ces.census.gov/data/), [OSM terms](https://www.openstreetmap.org/copyright) and [Mobility Database](https://mobilitydatabase.org/). Transit, crash and other integrations add their own source endpoints. |
| Anthropic | Material selected for enabled AI actions: prompts/context, comments and document text or images. [API usage is priced separately](https://platform.claude.com/docs/en/about-claude/pricing). |
| Resend | Recipients, message content and relevant invitation/reminder links. [Provider limits and pricing](https://resend.com/pricing) apply. |
| Sentry (only with `OPENPLAN_SENTRY_DSN`) | Scrubbed error reports: the failing page's path with tokens replaced, error type, message, digest, stack, release and commit. Sent from the server, not the browser. See [Sentry pricing](https://sentry.io/pricing/). |
| Configured workers | Job inputs, document/image locators or bytes, configuration, callbacks and outputs. Processing is local only when the configured service and storage are local. |
| Source/package/image registries and tooling | Installation/update downloads and tool telemetry where enabled. Supabase distinguishes CLI telemetry from its self-hosted service in its [documentation](https://supabase.com/docs/guides/self-hosting). |

### Maps without a Mapbox key

With no Mapbox key, these maps are drawn by MapLibre from a style you choose:

- the public engagement map on `/engage/<token>` and `/embed/<token>`;
- the Safety crash map on `/safety`;
- Corridor Analysis on `/explore`;
- the drawing map used by comment forms, surveys and study-area pickers, and
  the map of engagement responses;
- the published land use designation map on published plans, plan reviews and
  land use reports;
- the RTP cycle project map on staff cycle pages and `/plan/<shareToken>`
  (source candidate; runtime and browser validation pending);
- the saved project map on project pages;
- the shell map on the Aerial index, the aerial mission map, the mission area
  editor and the flight plan editor;
- the traffic volume and model agreement maps on model runs;
- the participation heat map in campaign analysis;
- the extent preview in GIS layer import, drawn on a small fixed map because
  MapLibre has no static image service.

October 19 source checks pass 44 focused RTP tests and strict scoped lint.
The tests use map doubles. Browser behavior, emitted worker/CSS assets, WebGL
and provider operation remain unverified.

The maps added on November 2 (Aerial, flight plan, traffic volume, model
agreement, participation heat map and GIS import preview) pass focused tests
with map doubles. In a development build with no Mapbox key and the OpenFreeMap
Liberty style, the heat map and the GIS import preview drew with their credits
at 1440px and 390px. The other maps in that group have not been opened in a
browser.

Set `NEXT_PUBLIC_OPENPLAN_MAP_STYLE_URL` and rebuild, since `NEXT_PUBLIC_*`
values are fixed at build time. A Mapbox key, when set, takes precedence. Each
map credits the sources its style declares, so keep the style's attribution.
If a browser cannot start MapLibre (it needs WebGL2), the map shows a notice in
its place and the rest of the page still works.

The RTP map preserves its refusal of an unusable configured Mapbox token when
neither token variable supplies a public `pk.` token, even if an open style is
configured. Remove the unusable token and rebuild to choose the open style.
A public token that fails at runtime does not trigger a provider switch.

If the public engagement map says it is unavailable although a style or key is
set, check these. Residents never see the cause.

- `OPENPLAN_PUBLIC_BASEMAPS` names only backgrounds OpenPlan does not know. Unset
  it to use the default set.
- The Mapbox token was revoked, is restricted to another site's address or lacks
  the `styles:read` scope. The deployment check on the dashboard reads only
  whether a public token is set, so it does not catch these.
- The network blocks `api.mapbox.com` or your style's host, or the style's tile,
  font or sprite hosts are missing from `OPENPLAN_MAP_EXTRA_ORIGINS`.

The browser console holds the exact error.

What still needs a Mapbox key:

- Place search on the public engagement map, which uses Mapbox's geocoder.
- The background picker (streets, satellite, terrain), on the public map and on
  Safety. Its backgrounds are Mapbox styles. Without a key there is no picker
  and the map uses your one style.
- Satellite imagery under the aerial mission map. Without a key the imagery
  sits on your style, and the map says it has no satellite background.
- Separate light and dark backgrounds on the Aerial index shell map. Your style
  is used in both modes.
- Transit cluster counts on the shell map, when your style serves no fonts.

On Corridor Analysis your style is used in both light and dark mode; with a key
the map follows the page's mode. Labels for uploaded workspace layers and land
use designations use the fonts your style serves, and are left off if it
serves none.

Two ways to set it:

- **Fully local, no outside requests.** Cut a regional extract from a Protomaps
  build with the [pmtiles CLI](https://docs.protomaps.com/pmtiles/cli), for
  example `pmtiles extract https://build.protomaps.com/<YYYYMMDD>.pmtiles
  region.pmtiles --bbox=<west>,<south>,<east>,<north>`, and place it with a
  MapLibre style JSON under `openplan/public/maps/`. Point the style's vector
  source at `pmtiles:///maps/region.pmtiles` and set
  `NEXT_PUBLIC_OPENPLAN_MAP_STYLE_URL` to the style's path on the deployment,
  such as `/maps/<style>.json`. Street names and the
  pin-group counts appear only if the style also lists `glyphs` (fonts) the
  deployment serves; without them the map draws without labels. Keep the style's
  OpenStreetMap attribution.
- **A free public style, no key or account.** For example
  `NEXT_PUBLIC_OPENPLAN_MAP_STYLE_URL=https://tiles.openfreemap.org/styles/liberty`.
  The style's host is added to the content-security policy automatically; list
  any other tile, font or sprite hosts in `OPENPLAN_MAP_EXTRA_ORIGINS`. Read the
  host's terms before relying on it for a public campaign.

Both were checked in a browser on October 11, 2026, against a Ukiah-area
extract and against OpenFreeMap's Liberty style.

Hosted providers are optional integrations, with separate terms and costs.
[Vercel Hobby](https://vercel.com/docs/plans/hobby) is for personal,
non-commercial use; its [once-daily cron limit](https://vercel.com/docs/cron-jobs/usage-and-pricing)
does not satisfy the two frequent schedules above. It is not the documented
free agency reference. [Render's free service](https://render.com/docs/free)
is unsuitable as an assumed durable production worker: its documented limits
include ephemeral storage and service interruption. [Fly](https://fly.io/docs/about/pricing/)
and [Railway](https://docs.railway.com/pricing/plans) charge according to their
current plans and resource usage. No fixed monthly estimate or continuing
free allowance is promised here. The cited deployment, Docker Desktop, Vercel cron and hosting-plan boundaries
were rechecked September 6, 2026;
check them again before choosing a service.

## What a successful setup proves

`npm run doctor` diagnoses selected configuration, local services and shallow
worker liveness. It does not prove authenticated dispatch, correct output,
complete schema state, tenant isolation or usability; some unavailable checks
remain warnings. A readiness panel is also a diagnostic, not independent proof.
Complete [the commissioning record](FIRST_DEPLOYMENT.md), preserving failed,
skipped and inconclusive checks. This documentation does not itself establish
a successful new installation or a production-ready release.

## Hosted evaluation and optional administration

Nathaniel's mid-term hosted preview is planned under M15. It must run the same software with working background services and persistent trial data, and disclose remaining release limitations. It is not established as commissioned by this guide. Operator-set resource controls protect the shared machine and approved external spend; they do not create paid software features.

Customers may self-host independently or pay for installation, annual administration and separately scoped customization. Prefer customer-owned hosting, domain and provider accounts with delegated support access. A service agreement states monitoring, updates, backup checks, recovery, support windows and exclusions. It does not promise unlimited compute or customization. When a trial moves to a separate installation, verify complete isolated record/object/artifact transfer, user access and continued work; report export alone does not establish migration. Ending administration must leave a documented, usable installation and its records under customer control.

Public deployment uses production Supabase, real mail/TLS, private admin/worker interfaces, persistent artifacts and tested recovery. Do not expose the local CLI stack. Provider choice, capacity, recurring costs and variable usage require a dated reviewed budget before spending; see the [September 4 hosted-preview research](../../docs/reviews/2026-09-04-pre-handoff/HOSTED_PREVIEW_COST_AND_OPERATIONS_RESEARCH.md)
and the [roadmap](../../docs/ROADMAP.md) for implementation scope.
