# Operating the hosted site

This page applies to the hosted installation: the app at
`openplan-zeta.vercel.app` on Vercel, Supabase project `lolckycpdjsgeejsmuzl`,
and the Railway workers. It names each secret and where it lives, never a
value. Recorded October 14, 2026. A later change to any account or variable
replaces the matching line here.

## Know when it breaks

- **Production Health workflow** (`.github/workflows/production-health.yml`).
  It checks the public `/api/health` after every successful Vercel production
  deployment and on a half-hourly schedule. GitHub delays scheduled runs: on
  October 13 and 14 it ran about every four to five hours. A failed run emails
  the repository owner.
- **External uptime monitor.** Not yet set up. A free monitor (for example
  UptimeRobot or Better Stack free plans) should poll `/api/health` every few
  minutes and alert by email. The OCR worker's `/healthz` is on a private
  Railway address and needs a public route or a Railway check instead.
- **Deep health and migration check.** The workflow's second step reads
  `/api/health/deep` and the hosted migration list, and fails when the
  deployed code expects a migration the database lacks. It also fails when a
  scheduled job in `vercel.json` that has succeeded before goes past its limit
  (three intervals, or two days and three hours for a daily job); a job that
  has never succeeded is only a notice. It stays off until the
  owner sets the three values listed under "Secrets and where they live."
- **Error reports.** Error pages send scrubbed reports to `/api/client-errors`,
  which appear in Vercel's runtime log as `client_error`. They reach Sentry
  only when `OPENPLAN_SENTRY_DSN` is set. Vercel keeps runtime logs for a short
  period only, so without Sentry or a log drain an error is visible for hours,
  not weeks.

## Apply a migration

Code deploys on merge; hosted migrations are applied by hand. Apply the
migration before the merge whose code reads it.

Follow the procedure in
[`scripts/ops/hosted-install/`](../../../scripts/ops/hosted-install/README.md):
a fresh offsite capture proven by a network-free restore, the whole window
rehearsed on that restored copy, a rollback-only dry run on hosted, then one
transaction through `psql` that installs every file and its history row, with
lock, statement and transaction timeouts and no retry. The install is pinned
to the dry run's catalog and history, and refuses any other change. No hosted
dry run or install runs between 10:05 and 10:50 UTC, around the daily capture.

Do not use `supabase migration up --linked` or `supabase db query --linked`
on hosted. A file that carries its own `BEGIN` and `COMMIT` commits before
its history row is written, and each linked call writes a login role on the
hosted database. `/api/health` reports only the migrations the build expects;
the kit's catalog read gives the applied history.

## Roll back

Follow [Roll back the hosted app](HOSTED_RECOVERY.md#roll-back-the-hosted-app).
An app rollback does not reverse migrations or encrypted records. The candidate
web build and credential-reading workers must work with the current schema and
read every required credential with their protected configuration. Additive
migrations alone do not establish this compatibility. After an integration
secret rotation, retained records may need both secrets; a build that reads only
one cannot read that required set. Keep compatible readers and both required
secrets, or use a compatible roll-forward fix. Do not rewrite retained rows or
queued envelopes to fit an older build. After a rollback, Vercel stops promoting
new `main` builds until someone promotes one, so record it in the coordination
file.

## Restore

Follow [hosted recovery](HOSTED_RECOVERY.md#restore-into-a-disposable-target)
and the offsite capture's [deployment record](../../../workers/hosted-backup/DEPLOY.md).
The decryption key for offsite captures exists only on the operator's
workstation, on two internal disks that are not encrypted; captures made
before the November 2026 rotation cannot be decrypted (see
[the capture key section](HOSTED_RECOVERY.md#capture-key-loss-and-the-install-kit-november-14-2026)).
A full replacement of Auth, Storage and the workers has not been rehearsed.

## Rotate a key

The general order for any shared secret: create the new value, set it
everywhere it lives, redeploy or restart each service, confirm the feature
works, then revoke the old value. Set Railway values with
`railway variable set NAME --stdin` so no value appears in shell history.

| Secret | How to rotate, and what it affects |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Legacy JWT keys rotate together: a new JWT secret replaces both keys and signs every user out. Update Vercel and every Railway service, then redeploy all of them in one window. Supabase's newer per-key secret keys are not yet tested with OpenPlan. |
| `NEXT_PUBLIC_MAPBOX_TOKEN`, `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN`, `MAPBOX_ACCESS_TOKEN`, `MAPBOX_TOKEN` | Create a new public token in the Mapbox account, restricted to the site's URL. Set all four names in Vercel and redeploy, because public values are built into the bundle. Then delete the old token. |
| `ANTHROPIC_API_KEY` | Not set on the hosted project's Production or Preview environments, and must not be: with public sign-up a deployment-wide key would bill every workspace. It was found set on both on November 14, 2026 (created about October 10) and removed that day; the app had been withholding it because `OPENPLAN_SHARED_AI_KEY` is not set. Workspace-owned keys are separate and belong to each workspace. A single-agency installation that wants a deployment key follows [self-hosting](../SELF_HOSTING.md). |
| `RESEND_API_KEY` | Create a sending key in Resend; set it in Vercel and the Railway application workers; restart; revoke the old key. Supabase Auth's SMTP uses its own key, set in the Supabase dashboard. |
| `CRON_SECRET` | Set a new random value in Vercel and redeploy. Vercel's scheduler sends it automatically. |
| `OPENPLAN_INTEGRATION_KEY_SECRET`, `OPENPLAN_INTEGRATION_KEY_PREVIOUS_SECRET` | Follow the staged [integration secret rotation procedure](../SELF_HOSTING.md#rotate-the-integration-encryption-secret). Prepare both secrets on Vercel and every credential-reading worker before changing the primary. Preserve both with database and journal backups. Reads do not re-encrypt retained records; no hosted rotation has been performed by this change. |
| `OPENPLAN_KB_OCR_WORKER_TOKEN`, `OPENPLAN_KB_OCR_CALLBACK_BEARER_TOKEN` | Set the same new values in Vercel and the Railway OCR service. Document extraction fails between the two changes. |
| `CENSUS_API_KEY` | Request a new key from the Census Bureau, activate it, set it in Vercel and the Railway model host. |
| `BACKUP_GPG_PUBLIC_KEY`, `BACKUP_GPG_FINGERPRINT` (offsite capture key) | Follow Phase B of the [install kit procedure](../../../scripts/ops/hosted-install/README.md): new pair on the workstation, both variables set with `--skip-deploys`, redeploy, one capture proven by decrypt and restore. Captures made before the change stay encrypted to the old key until they age out. |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (offsite backup) | Create new bucket credentials in Railway, set them on the `offsite-backup` service, confirm the next capture. |
| `OPENPLAN_HEALTH_TOKEN` | Set the same new random value in Vercel and as the GitHub repository secret, then redeploy. |
| `SUPABASE_ACCESS_TOKEN` (GitHub secret) | Create a new personal access token in the Supabase dashboard, replace the repository secret, delete the old token. |

## Secrets and where they live

Names only. "Vercel" means the `openplan` project's Production environment.

- **Vercel, read by the app:** `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
  `NEXT_PUBLIC_SITE_URL`, the four Mapbox names above,
  `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `CRON_SECRET`,
  `OPENPLAN_INTEGRATION_KEY_SECRET`, optional `OPENPLAN_INTEGRATION_KEY_PREVIOUS_SECRET`, `CENSUS_API_KEY`,
  `OPENPLAN_MODELING_WORKER`, `OPENPLAN_HOSTED_ARTIFACT_MIRROR`,
  `OPENPLAN_KB_OCR_WORKER_URL`, `OPENPLAN_KB_OCR_WORKER_TOKEN`,
  `OPENPLAN_KB_OCR_CALLBACK_URL`, `OPENPLAN_KB_OCR_CALLBACK_BEARER_TOKEN`,
  `OPENPLAN_KB_OCR_LANGUAGES`, `OPENPLAN_HEALTH_TOKEN` (the deep health check
  in GitHub Actions passed with it on December 29, 2026).
- **Vercel, not set yet:** `OPENPLAN_MONTHLY_RUN_CAP`,
  `OPENPLAN_MODELING_QUEUE_DEPTH`, and optionally
  `OPENPLAN_SENTRY_DSN`.
- **Vercel, read by no current code:** `OPENAI_API_KEY`, `STRIPE_SECRET_KEY`,
  `OPENPLAN_STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`,
  `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `OPENPLAN_STRIPE_WEBHOOK_SECRET`,
  `OPENPLAN_BILLING_WEBHOOK_SECRET`, `OPENPLAN_STRIPE_PRICE_ID_STARTER`,
  `OPENPLAN_STRIPE_PRICE_ID_PROFESSIONAL`, `OPENPLAN_STRIPE_ALLOW_GUARDED_FALLBACK`,
  `OPENPLAN_STRIPE_METER_EVENT_NAME_RUNS`, `OPENPLAN_BILLING_READINESS_SECRET`,
  `OPENPLAN_BILLING_USAGE_FLUSH_SECRET`, `OPENPLAN_WORKSPACE_PROVISIONING_SECRET`,
  `OPENPLAN_ACCESS_REQUEST_REVIEW_EMAILS`, `SUPABASE_JWT_SECRET`,
  `SUPABASE_SECRET_KEY`, `SUPABASE_PUBLISHABLE_KEY`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_ANON_KEY`, `SUPABASE_URL`
  and the seven `POSTGRES_*` names. A secret nothing reads is exposure with no
  purpose. Some may be maintained by the Vercel Supabase integration; remove
  them there or in the Vercel dashboard after confirming nothing outside this
  repository uses them.
- **Railway application workers:** Supabase URL, publishable key and service
  role, site URL, `OPENPLAN_INTEGRATION_KEY_SECRET`, the optional second secret
  during rotation, and the Resend sending key
  ([deployment record](../../../workers/hosted-node/DEPLOY.md)).
- **Railway model host:** Supabase URL and service role, `CENSUS_API_KEY`
  ([deployment record](../../../workers/hosted-models/DEPLOY.md)).
- **Railway OCR service:** `OPENPLAN_KB_OCR_WORKER_TOKEN`,
  `OPENPLAN_KB_OCR_CALLBACK_BEARER_TOKEN` and its dispatch URL
  ([deployment record](../../../workers/ocr_worker/DEPLOY.md)).
- **Railway `offsite-backup`:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
  the bucket's `AWS_*` credentials, `BACKUP_*` settings and the public
  encryption key ([deployment record](../../../workers/hosted-backup/DEPLOY.md)).
- **GitHub repository:** variable `OPENPLAN_HEALTH_URL` and secret
  `OPENPLAN_HEALTH_TOKEN` (set); variable `OPENPLAN_SUPABASE_PROJECT_REF` and
  secret `SUPABASE_ACCESS_TOKEN` (not set yet).
- **Supabase dashboard:** Auth SMTP password (a Resend key), Auth site URL and
  redirect list.
- **The operator's Windows workstation only:** the offsite capture private key
  and its passphrase, under
  `%USERPROFILE%\.local\state\openplan\offsite-capture-key-<date>\`, with a
  copy on the second internal disk at `D:\openplan-key-escrow\`. Neither disk
  is encrypted. Both copies are lost with this machine; the folder belongs on
  any machine-move checklist.

All four accounts (Vercel, Supabase, Railway, Resend) are under Nathaniel's
login. If he is unavailable, no one else can rotate a key, roll back or
restore.
