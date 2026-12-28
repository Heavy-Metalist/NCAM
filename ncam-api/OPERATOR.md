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
   recording and debugging off. Run **NCME pull request validation** manually on
   merged main. Both jobs must pass for that SHA. Freeze changes to main, Worker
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
Install only while closed. From the 0001–0010 baseline this adds **0011 only**,
then publishes the reviewed code with unchanged settings and a version message
pinning main. No access window starts. Subsequent policy operations inherit the
checked version without rebuilding. Repeat install for a new approved main.
Never bypass a failed verification by changing the maintenance row to normal.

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

## Separate real terrain acceptance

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
  successful real owner and terrain acceptance, tested rollback, authorization,
  audit and recovery review, confirmed controller, lawful basis, rights and
  complaint contact, transfers, retention, privacy notice and deletion handling.
  See [public checklist](PRIVACY.md#before-public-registration). Leave unaccepted
  features off. The operator must attest separately with the exact main SHA and
  approve the plan digest. Public mode has **no automatic expiry**. Verify real
  registration, pending denial and permission grants with approved test accounts
  and close immediately on mismatch. No direct owner-only to public transition.
