# NCAM operator quick start

For the existing ncam-api, EU ncam-db and private EU ncam-terrain only. These
are future, separately authorized operations. No production job runs on push.

## Prepare once per approved main revision

1. Use a clean trusted checkout and Python 3.12, Git, Node 24 and pinned
   Wrangler 4.177.0 on PATH. Windows also supports Node and npx.cmd with
   a cached copy. If needed, explicitly prime it once with
   `npx.cmd --yes wrangler@4.177.0 --version` before entering credentials.
   The fallback resolves only that package offline, checks the manifest and
   version, and invokes Node directly for authenticated operations. If an
   installed Wrangler reports another version, stop and correct PATH.
   Use a private, encrypted workstation with shell
   recording and debugging off. **NCME pull request validation** runs automatically on each push to
   main. Both jobs must pass for the merged SHA; manually dispatch only if needed. Freeze changes to main, Worker
   versions, routes, bindings and D1 throughout testing. Keep previews off.
2. Check EU jurisdiction, private bucket, Worker logging, HMAC recovery and
   [owner privacy decisions](PRIVACY.md#before-supervised-owner-testing).
   Obtain short-lived, resource-scoped operator access. The three masked prompts
   request D1, Worker and R2 tokens in that order. Preflight needs read/query,
   execution needs D1 and Worker edit, R2 stays read-only. Verify API scopes
   independently. Enter account and database IDs at the prompts. No credential
   files, pasted command arguments, output redirection or environment setup.
3. From repository root run the first command below for a plan only. The second
   performs its own preflight, displays both configurations and waits for the
   full displayed SHA-256 digest. Check identifiers, approved SHA, current mode,
   flag changes, secret **names**, migration hash and duration before approving.
   A digest confirms the displayed plan, not legal or organizational approval.

```powershell
.\ncam-api\policy.ps1 install
.\ncam-api\policy.ps1 install --execute
```

On Linux substitute `python3.12 -B ncam-api/policy.py` for the launcher throughout.
Install while closed, or update an already-private Owner instance without changing access mode. From the 0001–0010 baseline this adds **0011 only**,
then publishes the reviewed code with unchanged settings and a version message
pinning main. No access window starts. Subsequent policy operations inherit the
checked version without rebuilding. Repeat install for a new approved main.
Never bypass a failed verification by changing the maintenance row to normal.

## Persistent private Owner access — current rollout

Use this route after the completed closed recovery and Owner/terrain pilot.
It replaces the repeated temporary capture window for the normal rollout.
Keep the existing Herald service secrets and approved 1.2.0 collector
settings; do not rotate secrets or edit Cloudflare bindings manually.

Once the automatic main validation is green, from the clean merged main run once:

```powershell
.\ncam-api\policy.ps1 owner --execute
```

This command includes read-only discovery, a single plan authorization, an
exclusive D1 fence and a reviewed code upload with ownership-only access.
It requires normal closed maintenance, aligned serving/latest versions,
no Owner window or auth records, and the staged terrain/ingestion settings
with both existing Herald bindings. Because access is already closed, it
does not wait five minutes. It changes no secrets or schema and opens no
temporary window. Existing production data and EU terrain references are
preserved. The deployment is never automatically closed at sign-out or
after ten minutes. The private site fails closed if the D1 version/fence
does not match. Production authorization remains mandatory.

After the command confirms `private`, visit NCAM and click **Connect with
Discord** using the configured Owner account. No separate testing password,
PowerShell window or deployment token is needed for routine login. Other
Discord accounts cannot establish a session or register. In Administration →
New Constance Herald → Collectors, register the work or home client once
if not already enrolled, then enter its issued credential privately in the
approved Minecraft collector. Run `/g info`, refresh collector status and
compare the displayed capture ID, member/online counts and timestamp with
the genuine output. Ingestion and terrain are enabled; read and scheduled
processing are disabled. The synchronization control remains unavailable
until the scheduler is approved. Do not enable the private sender yet.

Public registration remains a separate decision. Once a genuine eligible
capture exists and the public launch/privacy prerequisites are approved, use
the launch command in step 3 below directly from private mode. There is no
need to run `capture`, `close`, `install` or rehearse terrain again first.
Use `close --execute` only if you intentionally want to revoke all access.
Use `install --execute` for later approved code updates while private.
Real terrain can still be uploaded via the existing map interface when
available; no placeholder or repeat terrain acceptance is required.

The following revision-89 runbook is retained for historical recovery;
do not replay its recovery or temporary capture steps from a normal,
aligned private release.

## Revision 89 rollout

Use the preparation steps above on the **reviewed merged main** including this
operator, with the same SHA throughout. Do **not** run install or replay earlier
recoveries. Finish any required privacy notice changes before freezing main.
Each command includes read-only discovery and requires explicit approval before
any write. Omit `--execute` for inspection only. Keep journals private.

1. **Restore consistency while closed.** Confirm maintenance normal at 89,
   no job or Owner window, D1 and 100% traffic on
   `7e406ab8-d605-46cf-9a50-b5c162356797`, annotated for
   `08069cac4c4e2683ecbde20ddbcdaac296e02fd1`. Independently verify the
   dashboard audit trail shows only the two expected Herald secret writes
   and routing restoration. Check the displayed deployment and latest UUID.
   Redacted binding names cannot establish secret values or code provenance.
   Stop on drift or if the two matching private values are unavailable.
   Keep the private sender off (`HERALD_SYNC_ENABLED` absent/false), leave
   the existing Discord source unchanged and confirm Owner sync is off.

   ```powershell
   .\ncam-api\policy.ps1 realign89 --execute
   ```

   Enter the same two independent 64-character lowercase hex values used by
   the private sender in the masked prompts only. No dashboard edits.
   Under the normal maintenance fence the operator uploads reviewed closed
   code without traffic, reapplies both values to that upload and routes only
   the verified fresh final candidate. Confirm latest, serving and D1 agree,
   normal closed, no window, EU terrain and ingestion on, read and scheduler
   off. No migration. On any failure stop, preserve the journal, inspect
   routing and D1 independently. Never replay a write or force normal.

2. **Accept genuine ingestion.** Confirm collection authorization and
   [collector review](HERALD.md). Have the approved 1.2.0 client ready
   on Settlers. Use a fresh independent Owner gate at the masked prompt.

   ```powershell
   .\ncam-api\policy.ps1 capture --execute
   ```

   During the supervised ten minutes use the Owner gate and Discord to
   access Administration → New Constance Herald → Collectors. If necessary
   issue one collector credential and configure it privately in the client.
   Leave synchronization off. Manually run `/g info`, inspect a complete
   NewConstance response and check upload success, collector, freshness,
   time and member count. Compare the next plan's capture ID, timestamp
   and both counts with the genuine observation. Never accept a fixture,
   partial response or unexplained mismatch. Sign out and wait for verified
   automatic closure (Ctrl+C requests early closure). The previous flags
   survive, the gate is removed. Use the existing emergency close procedure
   if interrupted. No repeat login rehearsal or terrain test is required.

3. **Launch only with separate public and reconciliation approvals.** Meet
   the public checklist below, including tested rollback. Confirm the
   currently visible layers are approved for authorized members. Prior
   real Owner acceptance and synthetic terrain control acceptance stand.
   Real imagery is deferred, not accepted. The eligible latest receipt
   must remain fresh through verification (24 hours, allow maintenance time).
   If stale, collect a new genuine observation before proceeding.

   ```powershell
   .\ncam-api\policy.ps1 launch --enable HERALD_READ_ENABLED --enable HERALD_SCHEDULER_ENABLED --execute
   ```

   This explicitly authorizes both service gates in one public deployment.
   It does not enable the Owner database toggle or the private sender.
   Verify public registration, pending denial, grants and latest eligible
   collector status. Close on failure. Only after acceptance, enable Owner
   synchronization then set the private Actions variable
   `HERALD_SYNC_ENABLED=true`. Inspect the next normal 10:00 or 22:00
   Europe/Athens outcome and Owner status. Manual sync dispatch is offline
   only. Never force a slot or approve quarantine to obtain a pass. Leave
   `HERALD_DISCORD_SOURCE` unchanged. To pause, disable the sender, cancel
   in-flight jobs and disable Owner synchronization. For emergency access
   revocation use `close --execute` immediately.

   After launch the Owner can privately upload, inspect and explicitly
   activate real imagery through NCPE. Check alignment and reload as below,
   restore the previous layer version on mismatch. No permission expansion,
   parcel write, policy transition or new acceptance window is needed.

## Revision 70 failed terrain closure only

Use `recover70` only for the failed automatic terrain closure below. Do not
repeat Owner acceptance, run install, promote the abandoned candidate, or use
the revision 13 or 17 procedures. Leave maintenance fenced and freeze other
operators, deployments, routes, bindings, D1 and R2 changes. Confirm the
original operator has stopped. A later visible version is consistent with a
metadata delay but does not establish why the original read failed.

After independent approval and merge, follow preparation steps 1 and 2 above
for the reviewed recovery main, including manual CI and pinned Wrangler.
Keep the original private terrain journal.jsonl outside the checkout. Use the
journal containing both the successful terrain opening and interrupted
automatic closure. Never upload it. Compare its SHA-256 using `Get-FileHash`
on the trusted original. The journal and approval digest are unsigned.
Missing, edited or untrusted evidence requires separate review.

Run the first command for read-only inspection. The second repeats inspection
and requests explicit approval before taking the lock.

```powershell
.\ncam-api\policy.ps1 recover70
.\ncam-api\policy.ps1 recover70 --execute
```

1. Supply the original journal path at the private workstation prompt.
   Confirm original source `108dcd164bf9b7eaee3bae3b46261bc795ecc74a`,
   opening from normal revision 62, successful terrain window at revision
   67, failed revision 70 with job `4d15897f-478e-4bfc-bfbc-6072964a0d67`.
   Confirm release `bcb0897a-779c-40c4-b67d-a860c35c8244` still receives
   100% on deployment `84671c04-1f8a-4cdf-845e-29f39b9a876b`. The retained
   1800-second window must be ineffective. Latest must be the unrouted
   `2d5583bb-4350-4df8-bf5c-d6f7f76e6875`. Check the approved new SHA,
   private EU terrain, no pending migrations, gate removal, all flags off
   and closed target. Stop on any drift.
2. With separate authorization type `CLOSE TERRAIN` followed by a space and
   the complete failed job UUID, then the displayed plan digest. The operator
   rechecks evidence, claims revision 71 conditionally, records the bookmark
   and verifies the closure-time terrain. Epoch invalidation clears sessions
   and OAuth states at revision 72. A fresh closed build is uploaded without
   traffic. If its inventory still includes the gate, one staged patch removes
   it. Only a fresh verified gate-free version may receive traffic.
3. Require a new deployment with a matching 100% readback, verification at
   revision 73 and confirmed normal revision 74 pinned to the new closed
   version. Independently check zero owner windows, sessions and OAuth states,
   no gate binding and unchanged active terrain and working revision.
   Disabling terrain access does not delete D1 records or private R2 objects.
4. Only metadata GETs by the newly acknowledged UUID retry HTTP 404, after
   1, 2, 4 and 8 seconds. No upload, patch or deployment is retried.
   On interruption or uncertainty retain both journals privately and inspect
   routing and D1 read-only. Never replay, restore the old owner window or
   force maintenance to normal. A changed incident needs a new review.

## Verification only for failed revision 17

Use this section **instead of install, close or revision 13 recovery** for the
interrupted health probe after the closed deployment. Propagation delay is
possible but unconfirmed. Keep all other operators, writes and deployments
stopped. Follow preparation steps 1 and 2 above, including successful manual
validation on the approved merged operator commit. No Wrangler invocation is
needed. Use Worker and R2 read-only permissions, plus D1 query access for
inspection and separately approved D1 maintenance writes for execution.

From the clean checkout, omit `--execute` for preflight only. Execution repeats
preflight and waits for two explicit confirmations.

```powershell
.\ncam-api\policy.ps1 verify17 --execute
```

1. Enter the original, private **revision 13 recovery** journal.jsonl path
   when prompted. Keep it outside the checkout. Do not edit, upload or share
   it. Check its displayed SHA-256 independently with `Get-FileHash`. The
   original approval digest detects inconsistencies but is unsigned. Use only
   the trusted original. Missing evidence or unavailable historical validation
   requires review, never a reconstructed journal.
2. Confirm failed revision 17, job `c3917fd4-b4f8-497d-84b1-1bc10cd15728`,
   old D1 pin `04ef3651-5564-456c-9bb2-22f93ad78bef`, zero windows, sessions
   and OAuth states. Confirm deployment `d9d0623f-e934-4b17-a4c0-adb01440a09a`
   serves only `32064a43-5440-4a3e-8405-73797538b762`. Its release message
   must pin `ed549b3b708b0796533cdbb5f423b9754170239a`. This is a source
   annotation check backed by release evidence, not a byte-for-byte attestation.
3. Only after independent approval enter `VERIFY CLOSED` followed by a space
   and the full serving UUID, then the displayed plan digest. The operator
   rechecks the evidence, migration ledger through 0011, database integrity,
   closed policy, routing, private EU terrain and authentication records.
   It checkpoints a fresh bookmark, claims verifying revision 18 and
   conditionally pins the existing Worker at normal revision 19. Access stays
   closed. No upload, routing change, migration or secret update occurs.
4. Require the closed confirmation and independently check revision 19,
   unchanged deployment and no window. Keep both journals private. Only
   health GETs retry (four attempts with 2, 4 and 8 second waits). On any
   interruption, failed check or ambiguous write, stop and inspect D1 and
   routing read-only. Re-fencing is best effort if D1 is unreachable.
   Never force normal or replay the transition. Future policy changes retain
   their existing same-source guard and require separate release approval.

## Failed transition at revision 13 only

**Skip install for this incident.** Migration 0011 is already installed. Use
steps 1–2 above on the independently approved merged main. Confirm the previous
operator has stopped and freeze other writers. On Windows use the Password
field of each native NCAM dialog. Saving is disabled. Cancel if a dialog is
unexpected. Disable clipboard history and clear copied material after use.
Credentials still exist in process memory. Do not record the session.

For a separate read-only inspection omit `--execute`. To avoid entering
credentials twice, the following performs the inspection and pauses for review
before making any changes.

```powershell
.\ncam-api\policy.ps1 recover --execute
```

1. Compare the plan with independent read-only evidence. Expect failed revision
   13, job `e0506068-92b6-4f66-a030-91b1ffe7d998`, D1 release and 100% Worker
   `04ef3651-5564-456c-9bb2-22f93ad78bef`, deployment
   `6100dff1-934b-4076-9909-37dfc65ded7c`, no pending migration or owner
   window, EU terrain, closed to closed, flags off, and only the dormant
   OWNER_TEST_SECRET removed. The active message must pin
   `96e77b5e2a5b1d23e5af07791cebd9e994b598c9`. Compare the discovered latest
   UUID beginning `04f4c453` with the abandoned version in Cloudflare.
2. Only with separate authorization type `RECOVER CLOSED <full abandoned UUID>`
   and then the displayed digest. This identifies the version to exclude.
   Recovery claims that exact failed job, records the bookmark and terrain
   references, invalidates authentication, uploads a fresh closed build without
   traffic, then stages gate removal from that build. Only the verified final
   version can receive traffic. Keep the private journal.
3. Require a confirmed closed result, matching new version and deployment,
   normal maintenance pinned to that version, closed probes and no window,
   sessions or OAuth states. Owner testing and terrain acceptance each still
   require separate approval and a fresh gate secret.
4. On any discrepancy stop. Compare the journal with live deployment, D1 pin,
   job and revision under isolation. A missing acknowledgement can mean traffic
   already changed. Never replay a deployment, promote the abandoned version,
   replay 0011 or force normal. A different failed state needs fresh review.

## Supervised authentication

```powershell
.\ncam-api\policy.ps1 test --execute
```

Confirm privacy readiness and use a **new independent** password-manager-generated
32-byte secret encoded as 64 lowercase hex characters. Enter twice at masked
prompts. Keep the console connected. The maximum **10 minutes** starts at D1
reopening after verification, not at command start. All feature flags stay off.

1. At the [Worker](https://ncam-api.espyros1997.workers.dev/) confirm restricted
   mode. Enter the test secret and complete Discord login as the actual Owner.
2. Verify Owner administration and module access, with no registration prompt.
3. Sign out. Confirm the login screen, then wait for **Closed** in the terminal.
   Ctrl+C requests early closure. Never copy callback URLs, cookies or identities.

### Reading final acceptance diagnostics

Wait for the supervision prompt before signing in. The session GET must report
the approved access mode. It and all four protected GETs must return 401 during
an Owner window. Closed checks still require 503. Each request independently
evaluates the Worker version against D1. A 503 may indicate propagation,
a closed or expired grant, or an internal failure. The status alone cannot
identify the cause.

Only during Owner acceptance, transport failures and HTTP 502, 503 or 504
can retry the affected GET. All five routes share two extra attempts with
one and two second waits. D1 must still confirm the same version, maintenance
revision, active grant and deadline before and after each wait. Retries consume
the original window. A 429, redirect, incorrect session mode or any successful
anonymous response stops verification immediately.

An expiry diagnostic means D1 recorded the deadline passing. It does not
confirm cleanup. Keep the operator connected for automatic closure and check
the final closed state. Never restart a deployment solely to obtain diagnostics.
For review retain the fixed route, attempt, expected and actual status or
failure category. Do not share response bodies, headers or private journals.

## Optional pre-launch real terrain acceptance

```powershell
.\ncam-api\policy.ps1 terrain --execute
```

Start closed with all flags off, after the login test and separate data approval.
Use a fresh gate. This window allows **30 minutes** and enables only terrain.
Use the same login and logout steps. In NCPE:

- Note the original active version. Stage the approved 816×816 PNG through the
  private upload dialog. Confirm Caeldun, north up, one block per pixel and NW
  −2624,14048. Review before explicit activation. Check inclusive SE −1809,14863,
  chunks −164…−114 and 878…928 and native alignment at high zoom.
- Reload and check imagery. On an authorized free chunk create an approved
  planning parcel and edit its name or boundary. This writes real records.
  Avoid test residents. Check selected coordinates and alignment after reload.
- Restore the previous terrain version, verify the parcel and history remain,
  then restore the approved image version if desired. Never delete records or
  objects to roll back imagery. Leave the desired version active. Sign out.
  Closure disables terrain access without removing data.

The terminal reports aggregate session and map signals. Active-layer native
dimensions, property counts and summed revisions are observations, not proof
of correct pixels, authorship, edits or logout. Closure hashes every active
R2 tile and checks SQL integrity. Inactive versions are retained. The human
must judge visual alignment, the intended rollback and actual Discord identity.
Synthetic CI exercises denied roles. No automated production browser login.

## Stop, recover or close

```powershell
.\ncam-api\policy.ps1 close --execute
```

Use this independent command after a lost console or connection, or to close
public access. Reconnect promptly. D1 stops new owner requests, tickets, sessions
and protected commits at expiry without any operator timer. **Expiry does not
publish a closed version, erase rows or remove a binding.** Connected supervision
requests closure on observed session end, timeout or interrupt. Wait for verified
closed mode, zero transient records and absent active OWNER_TEST_SECRET. Retire
the password-manager copy and revoke temporary credentials. Never serve a retired
version. Historical Worker versions and database backups have separate retention.

If stopped mid-release, inspect the protected journal in NCAM-recovery under
your profile. Confirm actual deployment, effective mode, pending versions and
lock. An explicitly approved close can reclaim a failed owner deployment after
the previous process has stopped. If closed code already received traffic
but verification failed, a fresh approved close requires the previous window
to match the D1 release pin. Recovery never restarts its deadline. An ambiguous write, shadow version, stale
checkout, stranded managed job or broken provider access may require isolation
and the [recovery runbook](OPERATIONS.md#stop-and-recover). Never assume a
terminal exit means closure. Keep independent emergency ingress isolation access.

## Later gates

- `configure` operates while closed. Use repeated `--enable` or `--disable`
  with NCPE_TERRAIN_ENABLED, HERALD_INGEST_ENABLED, HERALD_READ_ENABLED or
  HERALD_SCHEDULER_ENABLED. Enabling a Herald flag requires separate approval of
  the actual 1.2.0 collector, evidence, data processing and retention. The
  version string alone is not evidence. Follow [HERALD.md](HERALD.md).
- Examples below are **plan only**. Review, then use `--execute` only with
  separate authorization. Secret prompts accept independent new 32-byte hex
  values. Rotate external consumers separately. Never enable the scheduler
  before verified captures, replay tests, quarantine and reconciliation review.
  The existing authenticated Owner toggle remains independent. This tool
  neither installs a collector nor starts a scheduler.

```powershell
.\ncam-api\policy.ps1 configure --enable NCPE_TERRAIN_ENABLED
.\ncam-api\policy.ps1 configure --enable HERALD_INGEST_ENABLED
.\ncam-api\policy.ps1 configure --replace HERALD_READ_SECRET --enable HERALD_READ_ENABLED
.\ncam-api\policy.ps1 configure --replace HERALD_SECRET --enable HERALD_SCHEDULER_ENABLED
.\ncam-api\policy.ps1 configure --disable HERALD_SCHEDULER_ENABLED --remove HERALD_SECRET
.\ncam-api\policy.ps1 launch
```

- Before `launch --execute`, require independent launch approval, closed source,
  real Owner and terrain control acceptance (synthetic imagery suffices),
  tested rollback, authorization,
  audit and recovery review, confirmed controller, lawful basis, rights and
  complaint contact, transfers, retention, privacy notice and deletion handling.
  See [public checklist](PRIVACY.md#before-public-registration). Leave unaccepted
  features off. The operator must attest separately with the exact main SHA and
  approve the plan digest. Public mode has **no automatic expiry**. Verify real
  registration, pending denial and permission grants with approved test accounts
  and close immediately on mismatch. No direct owner-only to public transition.

## QoL update on an already public installation

Use the preparation above after independent review and both green checks on
the merged main SHA. Review the Owner and NCPE Editor roster permissions and decision
retention with the Owner. Check backup recovery and freeze concurrent edits
to configuration. Do **not** run install, owner testing or launch again.
From the repository root, review the plan before separately authorizing execution.

```powershell
.\ncam-api\policy.ps1 update
.\ncam-api\policy.ps1 update --execute
```

Require normal, public, no window or gate, exact active/latest serving pin,
private EU R2, unchanged flags and secret inventory. The only pending migration
must be `0014_public_names.sql` on 0013 (none if already applied). Stop if
the ledger differs. Check its digest. Never run this migration separately.

Read-only preflight always shows `warning_seconds: 300`. On **update --execute**
press Enter for the normal five-minute warning. Only if interruption without
advance warning is separately authorized, type `IMMEDIATE` and then
`INTERRUPT USERS`. Invalid or missing confirmation cannot approve a skip.
This choice is available for this patch's own release using the merged checkout.
Review 300 or 0 in the final plan before typing `UPDATE <full merged SHA>`,
`HERALD` when requested and the displayed SHA-256 digest. The approved plan
and digest are recorded in the private journal. Keep it and the recovery point.
Both choices claim the same exclusive job. Zero sets the warning deadline
to D1 time now. The operator still verifies active maintenance, fences
writes, invalidates sessions, saves recovery evidence and checks migration,
upload, routing and health before conditional reopening.
Verify the serving version, health, D1 pin, normal phase, public mode and
unchanged flags after conditional reopening. Stop on failure or ambiguity.
Inspect the journal, ledger and routing before planning recovery. Never replay a
write blindly or run the old reconciler against the new review schema.
