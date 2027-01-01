# NCAM access, privacy and identity operations

Use Wrangler **4.177.0** for the reviewed procedure. All remote steps require
separate operator authorization. Do not change any other Worker or account-wide
setting. Authentication must stay closed throughout the initial release.

## Step 37.2 policy operations

For failed automatic terrain closure at revision 70, use only the
[incident-specific runbook](OPERATOR.md#revision-70-failed-terrain-closure-only).
The original window remains fenced. Do not repeat terrain acceptance.

Start with the [operator quick start](OPERATOR.md). It supersedes earlier manual
access-mode and owner-secret procedures. No first-install bootstrap is needed
for the verified ten-migration baseline. Use the existing release gate for
bookmarks, version checks, schema, R2 and recovery. The operator pins the
account and EU database, discovers the current release and maintenance
revision and checks the exact main validation run. Interactive approval binds
the displayed nonsecret plan. Only owner-test and Herald keys can be changed,
with removal forbidden while required. Identity, OAuth, owner identity and
privacy-contact credentials require their own separate review.

If the closed Worker is already serving and revision 17 failed during health
verification, use only the [verification-only procedure](OPERATOR.md#verification-only-for-failed-revision-17).
For the earlier interrupted transition at failed revision 13, follow the
[revision 13 procedure](OPERATOR.md#failed-transition-at-revision-13-only).
The abandoned version proves staging occurred. It does not identify which
subsequent check failed. Cloudflare's [merge patch](https://developers.cloudflare.com/api/workers/versions/latest/methods/edit/)
inherits latest, which may differ from the serving version. Validate the
[immutable version](https://developers.cloudflare.com/api/workers/versions/methods/get/)
by full UUID including release message, version D1 database_id and both binding
representations when present. Policy discovery and target checks read
bindings only from the UUID serving 100% of traffic. Script settings govern
logging, observability and Tail checks. The subdomain check verifies ingress.
The journal records the acknowledgement separately from observed routing.
On failed or mismatched readback keep maintenance locked and never replay. A deployment needs a fresh acknowledgement
ID and a matching single-version 100% readback. Keep the change freeze in
effect because latest-only PATCH has no specific parent selector. Share only
sanitized check names and HTTP status codes, never private journals or API bodies.

Migration 0011 stores one version-specific window, duration and absolute expiry.
The activation trigger starts the clock once on verified epoch change. D1
and the Worker deny expired grants even after restart. Time Travel recovery
must also retire any restored owner window and testing binding under external
isolation. Never use a database restore to extend an acceptance window.

The operator stages a Cloudflare version using a merge patch to
`/workers/workers/ncam-api/versions/latest?deploy=false`, checks its binding
inventory and revision message and explicitly deploys that new ID at 100%.
Only latest can be patched. Disallow parallel uploads, undeployed versions and
manual dashboard edits. A version annotation is an operational pin, not a
cryptographic attestation of Cloudflare code. Check trusted deployer access.
Unknown API response shapes, missing metadata and unverifiable releases stop
the process. Inspect actual traffic after an ambiguous acknowledgement.
Protected journals contain deployment IDs, approved settings, recovery
bookmarks, terrain references and aggregate signals. Keep them private and
expire them under the approved recovery retention policy. The console clears
its credential references on exit. Python cannot guarantee memory erasure.
Revoke credentials independently. Both platforms need an interactive terminal.

## Step 36 release gate (supersedes direct deploy and rollback instructions below)

**No deployment on push.** Only the trusted release operator can reopen. An authenticated
Owner can schedule or cancel an unclaimed warning before expiry. All clients should
finish work within five minutes of a scheduled warning. The separately
confirmed [immediate public update](OPERATOR.md#qol-update-on-an-already-public-installation)
allows no grace period. This choice is unavailable in the Owner console. D1 time enforces the deadline even if the operator
disconnects. A scheduled row with an elapsed deadline is already active. The console
cannot override a managed job or unlock writes. Keep drafts in their original tab,
never in browser storage. Start a fresh session after release and review work before
re-entering it. Logout, expiry, abuse controls and public privacy contact remain available.
A late immutable R2 upload can leave an unreferenced object but cannot publish it.

### Local rehearsal

From an extracted archive with Node 24 and Python 3.12, in PowerShell:

```powershell
$state = Join-Path $env:LOCALAPPDATA 'NCAM-Step36-Preview'
python -B preview.py --state-dir "$state"
```

Sign in as the synthetic Owner, schedule maintenance and inspect the countdown in a
module. In another terminal in the same folder set the same `$state` and run
`python -B ncam-api/preview_maintenance.py "$state" status`. Wait five minutes or
use `expire` instead of `status` to skip **only the local** countdown. Try `fail`,
stop and restart the preview and check status again. Use `verify` to validate local
SQLite and reopen, then sign in again. This simulation does not verify Cloudflare.
Use a separate disposable directory for old or incompatible fixtures.

### First installation with ingress isolated

These are future operator steps, each subject to separate production approval.
Do not start a routine release from a 0001-only database. The legacy Worker has
no maintenance gate. Never use a deploy to switch on ingress for verification.

1. Freeze deployers, consumers, collectors and scheduled writers. Drain requests.
   Confirm workers.dev and Preview URLs are disabled, no custom domains or routes
   exist and no other invocation path reaches the old code. Record prior versions,
   bindings, EU D1 ledger, Time Travel bookmark, private object inventory and
   recovery access. Stop if anything differs from the approved baseline.
2. Use the reviewed merged main SHA and its successful manual validation run.
   Rehearse all migrations locally. From `ncam-api/` prepare the ignored private
   `wrangler.toml` using the pinned example with the existing EU D1 ID, existing
   secrets by binding name, unchanged flags and closed mode. Check these top-level
   settings **before** any TOML tables and the separate bucket table at the end:

   ```toml
   workers_dev = false
   preview_urls = false

   # Other existing settings and tables, including NCAM_ACCESS_MODE = "closed" in vars
   [[r2_buckets]]
   binding = "TERRAIN"
   bucket_name = "ncam-terrain"
   jurisdiction = "eu"
   ```

   No routes or custom domains. Check Cloudflare bucket metadata with the EU
   header below, independently of any old Worker binding. Confirm the bucket
   already exists and is private. Never allow automatic provisioning. Inspect
   `wrangler deploy --dry-run --config wrangler.toml` and the effective config.
3. Only after migration approval, check
   `wrangler d1 migrations list ncam-db --remote --config wrangler.toml`.
   With only 0001 applied, compare the pending 0002–0011 names and local SHA-256
   digests against review. Stop on drift. Run
   `wrangler d1 migrations apply ncam-db --remote --config wrangler.toml` once.
   Confirm the full ledger, integrity and one maintenance_status row with phase
   `active`, job `bootstrap`. Never rerun 0001 or set normal manually.
4. Recheck isolation. Under explicit deployment approval, publish the reviewed
   Worker and assets together with `wrangler deploy --keep-vars --config wrangler.toml`
   **while both ingress settings are false**. No traffic split. Keep ingress off
   if any check fails. Through the control plane confirm a single new 100%
   deployment and its exact version, closed mode, DB, ASSETS, NCAM_VERSION,
   TERRAIN name and EU jurisdiction, flags and logging controls. Confirm the
   bootstrap lock still holds, the old Worker is retired and ingress is still off.
5. The fixed HTTPS probes cannot run in complete isolation. Only after confirming
   the new protected version, obtain separate approval to enable **only**
   workers.dev for verification through the Worker subdomain settings, with
   previews still disabled and no routes. Do not redeploy the legacy Worker.
   Confirm version and deployment IDs did not change. If approval is absent,
   stop isolated and locked. If probes fail, isolate again and follow recovery.
6. Run the operator command below with `operation: verify`, the installed IDs,
   current revision, closed mode, matching bindings and an empty pending list.
   This does not deploy. Verify the fresh health version, normal maintenance
   state and still-closed access mode. Keep collectors and writers paused until
   separately authorized. Never reuse a retired version for binding changes.

### Routine operator procedure

1. Use a clean, trusted Linux checkout of merged main, Python 3.12, Node 24 and
   separately installed Wrangler 4.177.0. Freeze other deployers. Dispatch **NCME pull
   request validation** on main and wait for both jobs on the exact SHA. This validation
   has no deployment permissions. Rehearse pending SQL locally. Reject destructive
   changes, changes to the lock or ledger and new write paths without guards.
2. Verify account, routes, EU jurisdiction, logging controls, secret inventory and
   private R2 policy separately. Disable debug logs, shell tracing and automatic
   credential capture. Inject short-lived, account-scoped environment credentials
   only into the trusted release process from a secure store. Use NCAM_DB_TOKEN
   for D1 edit and Time Travel bookmark, NCAM_DEPLOY_TOKEN for Worker script
   read/edit and asset publishing, NCAM_R2_READ_TOKEN for bucket metadata
   and object reads whenever TERRAIN is bound, even with no active layers. Restrict resource scopes wherever supported. No token in arguments,
   GitHub Actions, plans or recovery records. Use a private encrypted working volume.
3. Independently review an external JSON plan. Replace placeholders with exact live
   values. Read revision from `SELECT revision FROM maintenance_status`. Each pending
   entry is an object with name (SQL filename) and sha256 (lowercase file digest),
   in ledger order. Use the actual bucket name if bound and approved collector
   version if set. The EU bootstrap verification example is illustrative only.
   Use `deploy` for subsequent routine deployments. Update the reviewed plan
   digest after any change. Never infer jurisdiction from location or D1.

   | Binding | Plan fields | Wrangler and REST |
   | --- | --- | --- |
   | EU | `"bucket":"ncam-terrain","r2_jurisdiction":"eu"` | Require binding and bucket jurisdiction eu. Send `cf-r2-jurisdiction: eu` on bucket and object GETs. |
   | Unrestricted | `"bucket":"my-bucket","r2_jurisdiction":"default"` | Omit TOML jurisdiction and REST header. Binding jurisdiction may be omitted. Bucket metadata must explicitly report default. |
   | None | `"bucket":"","r2_jurisdiction":""` | Leave TERRAIN unbound and terrain disabled. No R2 calls. Legacy no-bucket plans may omit the field. |

   Only these cases are supported. Each target check compares Worker settings
   with `GET /accounts/{account}/r2/buckets/{bucket}`. No fallback to a different
   jurisdiction. Routine deploys also require workers.dev already enabled and
   previews disabled, checked again before Wrangler runs. Freeze concurrent
   configuration changes throughout. The release utility cannot atomically lock
   control-plane changes by another operator.

```json
{"environment":"production","operation":"verify","account":"<account hex>",
 "database":"<ncam-db UUID>","deployment":"<deployment UUID>","version":"<Worker version UUID>",
 "mode":"closed","revision":1,"bucket":"ncam-terrain","r2_jurisdiction":"eu","collector":"","pending":[],
 "flags":{"NCPE_TERRAIN_ENABLED":"false","HERALD_INGEST_ENABLED":"false",
 "HERALD_READ_ENABLED":"false","HERALD_SCHEDULER_ENABLED":"false"}}
```

4. With explicit authorization for the SHA and plan digest, from repository root run

```sh
python3.12 -B ncam-api/release.py --approve-production "$SHA" --plan "$PRIVATE/plan.json" \
  --plan-sha256 "$REVIEWED_DIGEST" --record "$PRIVATE/new-journal.jsonl"
```

   Use a new protected journal each time. The utility builds from a clean Git archive,
   checks the live target and migration prefix, claims the warning or adopts the
   Owner's warning without shortening it, and fences writes before recording the
   bookmark and active references. It reads and hashes every active tile before
   migration and after deployment. Allow time for large maps. No automatic retries.
   The release preserves variables and checks the exact mode, Worker ID, protected
   routes, SQL schema and integrity, resident projections, sequence and Herald
   triggers. NCME and authenticated flows are exercised with synthetic CI data.
   Reopening increments the epoch and discards sessions and OAuth states.
   Verify the final normal state and release ID separately. Protect and retain the
   journal through the recovery window. Never publish it or include private tiles.

### Stop and recover

- Preflight refusal before claiming the intended database makes no changes. Once
  claimed, failures attempt to latch failed. If interrupted or D1 is unreachable,
  the durable warning still expires into a lock. Inspect job, revision, effective
  phase, actual Worker versions and ledger before retrying. An ambiguous final
  acknowledgement may mean verified reopening already committed. Never replay
  blindly. For an abandoned job, first stop the operator process and verify no
  migrations/deployments are in flight. Under separate operator approval mark only
  that still-locked job failed with a conditional update matching job and revision,
  clearing deadline and incrementing revision. Never set normal manually.
- Prefer forward repair. Worker rollback **does not undo D1**. Confirm compatibility
  with the actual schema before publishing compatible code as a fresh version.
  Require independent authorization for destructive recovery. Freeze traffic and
  writers, preserve another current bookmark, inventory and assess writes after
  the target. Before restoring D1 isolate **all** ingress including workers.dev
  and place a fresh Worker version with NCAM_RECOVERY_LOCK present on every route.
  Drain previous versions. This external veto is independent of restored D1 state.
  Never restore under a serving legacy Worker. D1 alone cannot enforce this procedure.
- Check actual Time Travel availability (typically seven days Free, thirty Paid).
  Restore only the approved database and point. Check ledger, active and retained
  versions and referenced immutable R2 objects. Time Travel restores neither R2 nor
  Worker secrets. Recover missing objects from verified private copies or select a
  consistent recovery set. Data after the bookmark can be lost. Reconcile Herald
  slots, captures, assignments, history and sequence before allowing writers.
- Under isolation restore the guard schema if absent, force a durable failed state
  with deadline NULL and increment epoch and revision, clear sessions and OAuth
  states, and verify the lock. Only then remove the external veto using a new
  compatible version still gated by D1. With ingress restricted to verification,
  pin the independently attested running SHA and version, repeat exact CI and run
  operation `verify`. This path performs no migration or deploy. It accepts bootstrap,
  failed or expired manual locks only. Resolve any incompatible main revision by
  reviewed forward repair first. Restore ordinary routing only after verification.
  Retain private objects referenced by rollback versions and retained bookmarks.
  No zero-loss guarantee or automatic recovery is implied.

## Completed Phase 2.3 deployment

The operator confirmed the closed deployment of version
`ebe3e2b3-4582-4330-82cd-aa99530b8274`. The legacy `NCAM_OPEN` binding was
removed and `NCAM_ACCESS_MODE` was `closed`. Both `sessions` and `states`
contained zero rows at verification. These are deployment-time observations.
The following migration procedure is retained for reference. Do not
reintroduce the legacy variable on the current deployment.

## Closed deployment and legacy migration (historical only, not a bootstrap procedure)

1. Confirm the current `ncam-api` release is closed with legacy
   `NCAM_OPEN = "false"`. Keep it that way. Record the version, matching
   assets, binding names, callback and protected recovery references. Check
   the existing `ncam-db` EU jurisdiction and applied schema. Phase 2.3
   needs no new migration. Stop if the identity schema is absent, partial
   or incompatible. Never edit or replay an applied migration.
2. Run the [offline checks](README.md#local-review). Review the pinned
   Wrangler dry run with `wrangler deploy --dry-run --config wrangler.example.toml`
   in this folder. Prepare an ignored private `wrangler.toml` from the
   reviewed example and supply only the existing D1 identifier locally.
   Confirm `DB`, `ASSETS`, `NCAM_VERSION`, the existing Discord application
   ID and the four baseline encrypted bindings by name. Do not create resources,
   retrieve secret values or change identity material.
3. Check [logging controls](#logging-controls-and-verification) and the
   [privacy contact](#phase-22-privacy-contact-and-closed-mode-release).
   Review the private configuration with another dry run. Verify
   `NCAM_ACCESS_MODE = "closed"` and the built-in version metadata binding.
   Never define the version ID as an ordinary variable. Leave the existing
   dashboard `NCAM_OPEN` false for the first deployment.
4. Only after approval, publish the Worker and six static assets together
   with `wrangler deploy --config wrangler.toml`. Use a new version serving
   100% of traffic. No gradual split. `keep_vars = true` may retain the legacy
   dashboard variable. Its presence always vetoes enabled modes.
5. Check the version and traffic assignment, `/health`, landing page,
   disabled sign-in, privacy notice and contact. A signed-out
   `GET /api/session` must return 503 and `X-NCAM-Access-Mode: closed`.
   Confirm the same security headers, no-store and no authenticated access.
   Run the logging verification below. Liveness alone proves no access policy.
6. With the new variable still explicitly closed, remove **only** the
   legacy `NCAM_OPEN` variable from the Worker and private configuration.
   Preserve the Discord ID variable and secrets. Verify the resulting new
   version, absence of the legacy name and all closed checks again. Complete
   transient invalidation below. Stop here until separate testing approval.

## Phase 2.4 owner test readiness

While closed, after separate authorization, configure `OWNER_TEST_SECRET`
only as an encrypted secret on the existing Worker. For each window use
32 independent cryptographically random bytes encoded as 64 lowercase hex
characters. Never reuse another credential. Format checks cannot prove
entropy. Keep the value out of Wrangler files, URLs, shell history,
password saving, logs, screenshots and support requests. Never enable
body capture. No schema change is needed.

Verify the binding by name and the closed version before any approved
transition. Missing, malformed, repeated or reused identity keys block
owner testing. After the test or on suspected disclosure, close first,
drain and invalidate transient records, remove the testing binding and
verify closure again. Never roll back to an old enabled version.
The recorded Phase 2.3 closure is a historical point of reference. Before
any separately approved test, complete the [owner privacy checklist](PRIVACY.md#before-supervised-owner-testing)
and confirm the following without viewing or exporting secret values.

- Verify the current closed version serves all traffic, the legacy variable
  is absent, and the version metadata, DB and identity bindings match the
  [configuration](README.md#configuration). Preserve the original HMAC key.
- Confirm the Discord application and exact registered callback
  `https://ncam-api.espyros1997.workers.dev/auth/discord/callback`.
  Local mocks cannot establish live callback delivery or cookie continuity.
- Agree who will close the window and when. If the owner cannot sign in,
  registration appears, or unexpected access occurs, close immediately.
  Keep generic failure responses and never collect real callback URLs.

## Access mode transitions

A fresh Worker version has a different platform ID. The backend tags both
session digests and OAuth challenges with mode and ID, so a previous session
cannot return even if no requests occurred while closed. A callback received
by a new version must match its current mode and ID. Rejected callbacks clear
the flow cookie. In closed mode they skip the exchange entirely. Retired rows
can remain until cleanup. Login after any release requires fresh OAuth.

**Closure and transient invalidation.** Use the [operator workflow](OPERATOR.md).
A revocation claims the write lock immediately. Other transitions respect the
five-minute warning. The locked epoch change invalidates sessions and states
before publishing. Verification requires both tables empty. Only verified
reopening changes the release pin and starts an approved owner window. The
emergency fallback is external isolation and controlled forward recovery.

| Transition | Required sequence |
| --- | --- |
| closed → private | Reviewed combined code upload and persistent Owner-only Discord access. Requires normal closed staged baseline; no warning delay. |
| private → public | Separate public and reconciliation approval, a genuine eligible Herald capture, maintenance fence and fresh release. |
| private → closed | Immediate exclusive revocation and normal verified closure. |
| closed → owner_only | Complete closed checks and invalidation. Open `owner_only` and perform the supervised checks below. |
| owner_only → closed | Close immediately, drain and invalidate. Keep closed. |
| owner_only → public | Close, drain and invalidate. Complete public launch prerequisites. Open `public` only with separate public approval. |
| public → owner_only | Close, drain and invalidate all sessions including the owner. Open `owner_only` for the approved test. |
| public → closed | Close immediately, drain and invalidate. Keep closed. |

**Supervised owner test.** Enter the testing secret in the masked field
and select Connect with Discord. A valid ticket permits one start and
must still be present on return within five minutes. A leaked secret can
allow others to reach Discord, although only the verified owner can sign in. Review provider processing and quota exposure before enabling it.
Verify the restricted label and hidden registration controls. Only the
configured owner should complete a supervised sign-in, using the existing
identify-only callback. Verify a clean redirect, the owner workspace,
read-only inspection of existing controls and module checks, then sign out.
Do not modify real registrations for a smoke test. Use synthetic fixtures
for denial and replay testing. Close, drain and invalidate after testing.

**Public launch prerequisites.** Complete the [privacy decisions](PRIVACY.md)
and verify contact and deletion handling. Confirm the expected public registration,
pending denial, manual approval and explicit module grants with synthetic
tests first. Owner-only testing is not authorization for a public release.

## Rollback

Close, drain and invalidate as above. Rebuild reviewed compatible source and
matching assets into a **fresh closed version** with the same HMAC key and DB.
Do not route back to a previously enabled version. Its original version ID
could revalidate unexpired records. For a Phase 2.2 fallback explicitly
supply legacy `NCAM_OPEN = "false"`, keep the new mode closed and repeat
closed verification before considering a forward fix. Never restore the old
raw-ID implementation. Verify logging independently after rollback because
some settings are not versioned. No D1 restore is required for a code rollback.
If a separate incident requires a restore, reconcile subsequent deletions
and revocations, invalidate restored states and sessions and confirm the
matching identity key before seeking approval to reopen.

## First setup after separate approval

Keep `NCAM_ACCESS_MODE = "closed"` through review, migration and deployment. The
example configuration contains no identity key. Never reuse the Discord
client secret or a session token for this purpose.

1. On a trusted device generate **32 independent random bytes** using a
   cryptographically secure generator. Encode them as exactly 64 lowercase
   hexadecimal characters with no prefix, whitespace or newline. A secure
   password manager's uniform hex generator at length 64 is suitable. A
   command-line alternative is `openssl rand -hex 32` with output piped
   directly to a trusted secret manager's stdin import, stripping only the
   terminal newline. Never print the output in a recorded terminal, use a
   web generator or pass the secret as a command argument.
2. Keep the original in access-controlled Bitwarden, separate from D1
   exports. Record the environment, version and creation date without
   the value. Use distinct keys for different environments.
3. Set `IDENTITY_HMAC_SECRET` as an encrypted secret on the existing
   `ncam-api` Worker via the Cloudflare dashboard in the approved release
   window. Preserve `OWNER_DISCORD_ID` and `DISCORD_CLIENT_SECRET`. Do not
   add secrets to Wrangler vars, code, GitHub Actions, tickets, logs, shell
   history or local rehearsals. Secret updates can create a Worker version.
4. Confirm the closed gate and the secret binding names. Restrict changes
   to trusted operators. Do not fetch secret values to verify configuration.
   The Worker rejects missing, malformed and trivially repeated keys.
   Format validation cannot establish randomness. During a separately
   approved launch verify sign-in, returning account linkage and owner
   exclusion. A healthy liveness endpoint alone cannot verify the key.

## Recovery, loss and rotation

The operator explicitly accepts Bitwarden as the sole recovery store for
the HMAC key. The encrypted Worker binding is the runtime copy. An independent
backup is optional and is no longer a launch gate. Permanent loss of vault
access or the key could leave no way to restore identity matching if the
runtime key is lost. A replacement key cannot reconnect existing accounts.

- For an unexpected change, close access and investigate before allowing
  sign-in. Restore the **same key version** from Bitwarden with
  the matching Worker and database. Do not delete the check row to force
  access. Invalidate sessions and in-flight OAuth states during recovery.
  Reconcile deletions and revocations if restoring storage. Test with
  authorized accounts before a separately approved reopening.
- The check value and stored pseudonyms cannot reconstruct the secret.
  Without it the application cannot reliably associate returning accounts,
  including the owner session, with the old database. A new random key
  changes every identity. Previously claimed Minecraft names remain reserved.
  Never reassign accounts by username or grant access from client claims.
- This version intentionally blocks in-place key replacement. Planned
  rotation requires a separately reviewed migration. While both keys are
  available, a future version could match the old key during fresh Discord
  authentication and atomically relink to the new key, with a plan for
  dormant accounts, owner protections, rollback, and retirement of the old
  check value. No raw-ID export is needed. There is no bulk re-key operation
  here. Treat compromise as a privacy incident, close access and assess
  exposure. If the key is irretrievably lost, plan a supervised reset and
  fresh registration and approvals under an explicit retention decision.

## Safe local reset and migration rehearsal

Phase 2.1 replaces **0001** before its first production application.
Wrangler remembers filenames and will skip a previously applied 0001.
Changing the SQL file does not upgrade an existing local database.

Stop local dev processes. Check the directory and any prior `--persist-to`
setting. Keep old local state outside version control and protected while
needed. For a safe reset use a **new empty persistence directory** and
select it consistently for every local command. This leaves the previous
state untouched, including unrelated local bindings. Use only synthetic
records. From the repository root with Wrangler installed, run in a POSIX shell

```sh
cd ncam-api
state="$(mktemp -d)" || exit 1
wrangler d1 migrations apply ncam-db --local --persist-to "$state" --config wrangler.example.toml
wrangler d1 execute ncam-db --local --persist-to "$state" --config wrangler.example.toml \
  --command "PRAGMA table_info(users); PRAGMA table_info(sessions); PRAGMA foreign_key_check; PRAGMA quick_check;"
wrangler deploy --dry-run --config wrangler.example.toml
```

Check that Wrangler reports local execution. Expect the revised 0001,
`identity_key` in both tables, no `discord` columns, zero foreign-key
violations and a successful quick check. Reuse `--local --persist-to "$state"`
for D1 commands and `--persist-to "$state"` for local dev. Without the
explicit path Wrangler can select the old database. Never remove shared
Wrangler directories or edit the migration ledger. Once the new rehearsal
is verified, retire only confirmed disposable local state according to the
data retention policy. Do not retain obsolete raw-ID fixtures in shared
backups. No remote command is required to review this change.

If an earlier 0001 has reached a real database, **stop**. The local reset
procedure must never be used on production. Plan a separate data migration.

## Phase 2.2 privacy contact and closed-mode release

This procedure requires separate operator approval. No schema change,
new service, OAuth change or account opening is part of this release.

1. Complete the [privacy review](PRIVACY.md) and confirm a monitored mailbox.
   Record the previous compatible Worker version and matching assets. Verify
   `NCAM_ACCESS_MODE = "closed"`, `run_worker_first = true`, the existing EU D1 binding
   and the current logging restrictions. Disable request and response
   capture, payload tracing, exception exports and debug logs. Do not copy
   mailboxes, tokens, cookies or identities into tickets or monitoring.
2. Confirm that the existing Phase 2.1 schema is present, including
   `limits` and its expiry index. This feature adds no migration. If 0001
   has never been applied, complete that separately approved prerequisite
   before relying on contact retrieval. Do not replay 0001. Without working
   counters the page still loads and the button reports temporary failure.
3. On the existing `ncam-api` Worker, use Settings → Variables and Secrets
   to set **PRIVACY_CONTACT_EMAIL** as an encrypted secret. Enter only the
   designated plain mailbox directly into the protected form. Use a single
   ASCII address without display name, whitespace, query or message fields.
   Do not add a value to source, Wrangler vars, test fixtures, shell arguments
   or CI. Preserve all existing bindings. A secret update may create a new
   Worker version. Verify the binding by name and keep authentication closed.
4. Run the [local checks](README.md#local-review) and review a Wrangler
   deployment dry run with the approved private configuration. Release the
   reviewed Worker with all six files in `public/` as one version when
   authorized. Keep the existing Static Assets HTML handling so `/privacy`
   serves `privacy.html`. Do not deploy the NCME or Discord applications.
5. Without signing in, check the 12px link at `/`, the direct notice,
   keyboard access and the reveal button on mobile and desktop. Confirm
   the intended recipient without logging the response. Confirm `no-store`,
   no new cookie, existing CSP and the closed login and session routes.
   Test throttling only with synthetic local data. Verify the operator can
   receive and handle enquiries without requiring a Discord session.
6. If contact retrieval fails, check the binding name and format, service
   health and D1 schema before retrying. Monitor aggregate 429 and 503
   counts and D1 usage. Arrange another verified contact channel during a
   prolonged incident. For a regression, restore the previous compatible
   Worker and assets together with the gate closed. Preserve the same
   identity secret and database. A rollback to Phase 2.1 removes the public
   notice and contact route, so keep registration closed until repaired.

The contact is public once requested. Origin checks and an explicit click
reduce incidental harvesting. A determined client can reproduce the request.
The separate fixed window limits repeated requests but shared addresses or
a global burst may temporarily affect others. Do not rely on this mechanism
to keep the mailbox confidential.

## Logging controls and verification

The [operator observations](PRIVACY.md#provider-observations-and-limits-of-evidence)
describe a point-in-time dashboard review. This repository does not establish
the current remote state.

| Setting in Wrangler 4.177.0 | Intended effect and boundary |
| --- | --- |
| `preview_urls = false` | Disable version preview URLs independently of workers.dev. The first-install template disables both. This is separate from authentication and logging. |
| `observability.enabled = false` and nested logs and traces disabled | Request disabled Worker observability, application logs and traces. This does not erase historical data, remove external accounts or control all infrastructure telemetry. |
| `logpush = false` | Explicitly opt this Worker out of Workers Trace Events Logpush. No account Logpush jobs or destinations are deleted. |
| `tail_consumers = []` | Explicitly request an empty ordinary Tail Worker consumer list on this producer. This can detach existing consumers. It does not delete consumer Workers, address separate streaming tail bindings or prevent authorized live tail sessions. |

For the pinned CLI, verify with an isolated example-config dry run and
`--outfile` in a private temporary directory. The multipart metadata must
include boolean false for Logpush, an empty array for ordinary tails and
the three disabled observability flags. Omission would not express the
same intent. Preview URL handling is separate from that upload metadata.
The versioned deploy path in Wrangler 4.177.0 can activate a version
**before** patching non-versioned settings. That patch can fail with a
warning. A dry run proves local serialization only. A successful upload,
version-only operation or rollback does not prove remote configuration.

The operator observed disabled Worker Observability, `logpush = false` and
an empty ordinary Tail consumer list. Streaming Tail status remains unconfirmed.
Repeat Tail verification only when configuration changes or new evidence
warrants it. The streaming uncertainty alone does not trigger recurring checks.

Before and after approved releases, verify the following controls, applying
the separate trigger in step 2.

1. In Workers & Pages select the exact account and `ncam-api`. Check the
   current deployment, routes, preview URLs, observability, application
   and invocation logs, tracing, Issues and configured export destinations.
   Keep callback URLs, bodies, cookies and identifying fields out of logs.
2. Only on configuration changes or relevant new evidence, check ordinary
   and streaming Tail consumers on the producer. If the
   dashboard is inconclusive, have an authorized operator inspect only
   the relevant fields of the Worker settings via the read-only Cloudflare
   API or obtain provider confirmation. Do not record binding values or
   whole settings responses. Verify no live tails are running. Stop before
   detaching an unexpected integration and obtain independent review.
3. Confirm the Worker Logpush flag independently of account-level jobs and
   destinations. A subscription prompt cannot confirm all export paths.
   Do not modify account-wide jobs. If the Worker Logpush setting is unknown, record the
   gap and keep authentication closed pending review.
4. Separately inspect the HTTP logging surface and response headers using
   benign requests without credentials. Verify `NEL` and `Report-To` on
   the wire. No current per-Worker opt-out was identified. Do not rely on
   Worker header removal, application logging settings or EU D1 jurisdiction
   to suppress edge logs or browser network reports. Confirm provider
   retention, access controls and international processing independently.
   Never capture real callback URLs or enable debugging for these checks.
