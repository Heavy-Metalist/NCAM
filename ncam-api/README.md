# NCAM · Municipal workspace

**Closed by default.** This separate Worker serves the NCAM shell and its API at
`https://ncam-api.espyros1997.workers.dev`. There is no Pages session, CORS
allowlist, cross-site cookie dependency, bot, guild access or production
deployment job. The Phase 1 preview remains local. Only its trusted module
definitions and registry helpers are imported by the Worker build. Public
assets are limited to `public/`. Never use the repository root as the assets
directory.

## Configuration

| Binding | Type | Purpose |
| --- | --- | --- |
| DB | Existing D1 binding | ncam-db in the EU |
| ASSETS | Workers Static Assets binding | Local shell directory packaged with this Worker |
| DISCORD_CLIENT_ID | Existing text variable | OAuth application identifier |
| DISCORD_CLIENT_SECRET | Existing encrypted secret | Confidential authorization code exchange |
| OWNER_TEST_SECRET | Encrypted Worker secret for owner testing only | Independent 32 random bytes encoded as 64 lowercase hex characters |
| OWNER_DISCORD_ID | Existing encrypted secret | Sole owner ID, derived into the same key space as a verified login |
| IDENTITY_HMAC_SECRET | Existing encrypted secret | Dedicated 32-byte random key encoded as 64 lowercase hex characters |
| PRIVACY_CONTACT_EMAIL | Encrypted Worker secret | Designated public contact, returned only on explicit request |
| NCAM_ACCESS_MODE | Text variable | Exact value `closed` (default), `owner_only`, `private` or `public` |
| NCAM_VERSION | Built-in Worker Version Metadata | Wrangler binds a platform-generated version ID automatically |

The Worker requires the exact origin above and the registered callback
`https://ncam-api.espyros1997.workers.dev/auth/discord/callback`. The ID
bindings must be decimal Discord snowflakes. Keep runtime secrets in Cloudflare.
The public OAuth application identifier is necessarily included in Discord's
authorization URL. The owner ID and secret are never returned to the browser.
Missing configuration fails closed. Public shell assets and a minimal liveness check
remain available. Closing the gate still permits authenticated logout when
the other bindings are valid. Closing denies access immediately on the new
version. Retired rows may remain until expiry cleanup or operator invalidation.

## Access modes

| Mode | Discord and sessions | Protected operations |
| --- | --- | --- |
| `closed` | Start denied, callbacks fail with a clean redirect, session checks return 503 | Denied, except authenticated logout |
| `owner_only` | A one-use testing ticket is required before OAuth. Only the verified configured owner can establish a session | Owner administration and supported module capabilities. Registration disabled |
| `private` | Discord only; only the configured Owner can establish a session. No testing secret or time window | Owner administration and supported module capabilities. Registration disabled |
| `public` | Verified Discord users can sign in. The owner still bypasses ordinary registration | New registrations are pending. Manual approval and explicit grants still apply |

The landing page, privacy notice, rate-limited contact and health check remain
public. The shell reads `X-NCAM-Access-Mode` on the session response for its
testing label. Client values cannot set policy. [The Worker](access.mjs)
accepts exact enabled modes only with a valid built-in version ID and **no**
legacy `NCAM_OPEN` binding. Missing, mistyped, conflicting or legacy-only
settings close authentication. This includes legacy `"true"` and `"false"`.

A new Worker version retires **all** existing logins and in-progress OAuth
flows, even on an ordinary code update. The Worker appends mode and version
to the session token digest and to the stored PKCE challenge, using existing
text columns. It checks both before accepting a session or exchanging a code.
Old untagged records cannot authenticate. Logout alone can match an unexpired
retired digest by token, after origin, HMAC configuration and CSRF checks.
The stable HMAC identity and grants survive. No migration is required.

Use a fresh version with 100% traffic for each transition and for rollback.
Reactivating an earlier enabled version could make its unexpired credentials
valid again. Follow the [transition runbook](OPERATIONS.md#access-mode-transitions).

## Persistent private Owner access

Use the reviewed [Owner rollout](OPERATOR.md#persistent-private-owner-access--current-rollout).
The private release requires a matching D1 maintenance pin and an open
maintenance phase; a failed/locked or mismatched release closes access.
The verified configured Owner identity is required at OAuth callback and
again on every authenticated request. Standard session expiry, CSRF,
version-scoped credentials and role checks remain. No testing secret is
required; sign-out ends the session rather than the deployment. Public
registration and Herald reconciliation remain separate approvals.

## Private owner test

In `owner_only`, a missing or invalid testing binding or expired or absent D1 window closes access. See the [operator quick start](OPERATOR.md). The
masked field sends the secret only in the same-origin JSON body of
`POST /auth/owner/gate`. The Worker compares fixed-length values with
Workers Web Crypto timingSafeEqual. It issues a random Secure, HttpOnly,
SameSite=Lax cookie (`__Host-ncam-test`) for five minutes. D1 stores a
domain-separated digest of this random ticket with its mode, version and
expiry in the existing states table. No submitted secret is stored.

OAuth start atomically spends the ticket and binds its digest and original
deadline to the single-use PKCE state. The callback requires both cookies
before Discord exchange and clears the testing cookie. The verified owner
check is still mandatory. A retry requires fresh authorization. The secret
can issue more tickets until retired, so protect it for the whole window.
See [operator instructions](OPERATIONS.md#phase-24-owner-test-readiness).

## Public privacy notice

The static notice at `/privacy` is reachable without an account or D1, even
with the gate closed. The 12px link appears below the Discord button. Sign-in
remains disabled on a closed or unavailable service. The page has no account
script, consent prompt, acceptance tracking or automatic contact fetch.

**Show privacy contact** sends an empty JSON object to
`POST /api/privacy/contact` on this origin with `X-NCAM-Request: 1`.
The browser omits credentials, refuses redirects and displays only a
copyable email link after success. The endpoint requires no session or
OAuth configuration. It rejects query parameters, foreign origins, extra
fields and invalid bindings. It uses only the existing D1 rate counters.
A missing or invalid contact or unavailable database gives a generic 503
without blocking the notice or affecting the identity routes. A 429
includes `Retry-After: 60`. All responses use `Cache-Control: no-store`.

Read the [privacy review](PRIVACY.md) and [release steps](OPERATIONS.md#phase-22-privacy-contact-and-closed-mode-release)
before configuring the contact. No new D1 migration is needed.

## Pseudonymous identity

The OAuth callback validates the verified user ID as a decimal snowflake
string. It never converts it to a JavaScript number. Workers Web Crypto
imports the decoded secret as a non-extractable HMAC-SHA256 signing key.
The persisted identity is the full lowercase hex MAC over the UTF-8 bytes
of `ncam:discord:v1:` followed by the decimal string. Use the same key,
prefix and encoding for every login in one environment. These are part of
the storage format.

Both `users.identity_key` and `sessions.identity_key` require unique 64-digit
lowercase hex values. A session can precede registration. A separate random
account ID links permissions and identifies the account in administrative
requests. The Worker derives the owner's key from the encrypted owner ID
on each protected request and checks the session association against it. No client
field, username, role or database grant can designate the owner. The
session and admin APIs omit the identity key. No raw Discord user ID goes
into a SQL parameter, application log, response or cookie.

At the first enabled OAuth start on an empty database, the Worker pins a
separate HMAC of the fixed string `ncam:identity-key-check:v1` in the
singleton `identity_config` row. This value contains no user input. A
different secret cannot overwrite it. Sign-in, callback and authenticated
requests fail closed on mismatch. A missing row cannot be initialized over
existing sessions or accounts. This protects against accidental key changes.
It assumes trusted D1 write access. Treat the check value and database as
sensitive. A low-entropy secret could be guessed against the check value.

See [key custody, recovery and local D1 reset](OPERATIONS.md) before any
migration or secret change. The revised 0001 is only for a fresh database.

## Protocol

- POST requests use same-origin JSON objects up to 1 KiB, the exact Origin
  and `X-NCAM-Request: 1`. Only Discord initiation handles a missing or
  literal null Origin with a same-origin Fetch Metadata signal or an exact
  origin plus slash in the referrer. The custom header remains mandatory.
  Contradictory site, mode, destination, origin or referrer signals fail.
  The client selects a same-origin policy and sends only the site root for
  this request. All other requests keep the no-referrer default.
  Every authenticated POST also sends
  `X-NCAM-CSRF` from the session response. The value is domain-separated
  from the stored session digest and held only in page memory. There are no
  CORS grants. State-changing OAuth callbacks use single-use state instead.
- If Connect fails before Discord opens, record only the displayed
  `start/...` reason, approximate time, device OS and browser version.
  Marker, site, mode, destination, origin and referrer identify specific
  request checks. Missing/opaque origin means no independent proof.
  An HTTP-only code means no recognized Worker diagnostic arrived.
  Never request cookies, redirect URLs, codes, tokens or network captures.
  Check a physical iPhone through the Discord handoff and signed-in page.
- POST `/auth/discord/start` accepts an empty object. The shell navigates
  to a fixed Discord authorization endpoint with only identify. A new
  256-bit verifier goes in an HttpOnly flow cookie. Its version-tagged S256 challenge
  and a digest of a separate random state are stored in D1 for five minutes.
  [Discord documents S256 for confidential clients](https://docs.discord.com/developers/topics/oauth2#authorization-code-grant-pkce).
- GET `/auth/discord/callback` atomically consumes the matching unexpired
  state before exchange. The browser cookie supplies the PKCE verifier.
  Each of the two fixed Discord calls rejects redirects, times out after
  five seconds and accepts at most 16 KiB of JSON. The callback derives the
  identity key immediately and discards the raw ID, profile and tokens.
  The OAuth protocol requires transient state and code parameters.
  The callback always redirects to a fixed clean path on this host, with a generic failure fragment if needed. No code, session token
  or identity is placed in application links. Keep callback logging off.
- Session IDs use 256 random bits. D1 stores SHA-256 digests. Both cookies
  are host-only, Secure, HttpOnly, SameSite=Lax, Path=/ with the __Host-
  prefix. Idle expiry is 30 minutes and absolute expiry is 12 hours from
  authentication. Only one session is active per identity. Login replaces
  any presented current session and all previous sessions for that identity.
  Registration rotates the token without extending absolute expiry.
  Approval, grant changes and revocation invalidate the target's sessions.
  Reauthenticate after an owner decision. No background polling occurs.
- GET `/api/session` returns status, own username, owner flag, authorized
  modules and CSRF value. POST `/api/register` accepts only username
  (3–16 ASCII letters, digits or underscores). A verified Discord identity
  may register once. Minecraft ownership is self-reported. Case-insensitive
  duplicates return a generic conflict. Pending users start without grants.
  The owner bypasses registration. POST `/api/logout` and POST `/api/delete`
  accept empty objects. Self-deletion is for registered non-owners only.
- GET `/api/admin/users?page=1` returns up to 20 ordinary accounts plus a
  continuation flag. The console uses POST on the same path with CSRF
  protection and JSON such as `{"page":"1","search":"fox","status":"Approved"}`.
  Empty search and status strings disable those filters. Search matches literal
  Minecraft username fragments case-insensitively across pages. Status accepts
  Pending or Approved. Both methods return registered, approved and pending
  totals independent of filters, plus the filtered count (matched). The owner
  is excluded from all results and totals. Only random account handles,
  usernames, approval state, revision and permissions are returned.
  See the synthetic [desktop](screenshots/owner-1280.png) and
  [mobile](screenshots/owner-360.png) views. To regenerate them locally run
  `NCAM_SCREENSHOTS=1 python tests/browser_ci.py` from the repository root.
- POST `/api/admin/{approve,reject,revoke,delete,permission}` takes the
  opaque account id and revision from the listing. Permission also takes
  module and level (No access, Viewer or Editor). The Worker checks owner
  identity on every request and again inside mutations. A D1 batch claims
  a unique revision, checks status, invalidates sessions via triggers,
  applies the change and records a minimal audit event. Stale writers
  receive 409 and must reload. Revoke returns an approved account to
  Pending and clears grants. Reject deletes a pending request. Delete
  removes the account. Neither operation creates a permanent ban.
- Module access uses the shared registry and the authenticated account
  loaded by the Worker on each request. The session lists only accessible
  modules and effective capabilities. Pending, unregistered and ungranted
  members see none. Viewer can read, Editor can read and modify only the
  granted module. Neither grants administration. The configured owner
  receives all declared capabilities automatically. Register new modules
  in `ncam/modules.mjs` with a fresh stable ID. Never reuse retired IDs.
  Always update grants through the administration API so the user revision
  changes and the existing trigger invalidates every session.
- GET `/api/modules/{id}` checks Viewer access. POST
  `/api/modules/{id}/edit-check` takes module matching the path and checks
  Editor access without writing domain data. These are capability probes.
  The separate NCME document and snapshot routes enforce Viewer access. Future
  handlers must load resource scope from trusted storage and check it in
  the same transaction as the action. Never use a successful probe or a
  client-supplied scope as authority for another operation.
- The trusted registry is code-backed. Unknown modules fail closed.
  Approved ordinary accounts need explicit grants. A viewer-only module
  cannot receive Editor. The configured owner has every supported capability,
  including future modules. Changing the owner configuration requires an
  operator review and invalidation of existing sessions before reopening.
- GET `/health` returns only a liveness flag. It makes no D1 or OAuth call.
  Typical failures include 400 malformed, 401 signed out, 403 forbidden,
  404 unknown, 405 wrong method, 409 conflict, 413 oversized, 415 non-JSON,
  429 rate limited and 503 closed or unavailable. Responses use no-store.

## Limits and retention

Fixed one-minute windows apply globally and per network address using
Cloudflare's trusted CF-Connecting-IP. No raw address is stored. Each
group/window uses a fresh random salt to hash the address. These temporary
buckets are pseudonymous. Do not expose this Worker behind a proxy which
lets clients set this header.

| Group | Global/min | Per address/min |
| --- | ---: | ---: |
| Testing gate | 60 | 6 |
| OAuth starts and callbacks combined | 120 | 20 |
| Registration | 60 | 6 |
| Administration | 240 | 90 |
| Public contact reveals | 120 | 10 |
| Other API requests | 600 | 120 |

The 5,000-account ceiling includes pending registrations. Review inactive
requests manually. Limits protect storage but cannot prevent exhaustion
of Worker or D1 request quotas. Shared networks may see throttling.
Watch aggregate CPU, Worker requests, D1 row reads/writes, storage and
rate-limit errors. Review these initial limits before wider use.
Each admitted contact request prunes only expired rate counters.
Other admitted API requests prune at most 32 expired rows per maintenance
table. Expiry checks apply even before pruning. During inactivity physical
deletion can lag. Audit events contain only action and time, retained for
30 days plus cleanup lag. See the [privacy review](PRIVACY.md).

## Shared navigation

Approved members and the owner share a collapsible sidebar. The session
returns registered icons and authorized module names only. Administration
is exclusive to the owner. The desktop width preference uses one tab-scoped
sessionStorage flag with no identity or permission data. The mobile menu
starts closed. Sign out from any module. Use the NCAM breadcrumb to return
to the account page. The shell uses full same-origin navigation, so leaving
a module discards temporary drafts and unsaved controls.

Member cards follow NCME, NCTC, NCPE order and show only granted modules.
The top-right member menu includes status, sign-out and confirmed self-deletion.
See the [desktop](screenshots/member-1280.png) and [mobile](screenshots/member-360.png)
screens. The operator-supplied NCTC emblem is served locally as lossless WebP.

Trading Company at `/trading/` requires NCTC Viewer or Editor access and
shows only the [Coming Soon page](screenshots/trading-1280.png). No
monitoring, shop data or financial operations are connected.
The functional New Constance Trading Company workspace must wait until in-game shops are operational. Keep the standard NCAM dark navy base. Use the original emblem as a large, centred, non-repeating watermark covering most of the workspace, preserving its colours and proportions. Keep that layer stationary and non-interactive at 5–8% opacity. All foreground text, panels, tables and controls must remain fully opaque and readable.


## NCPE workspace

[Plot Editor](NCPA.md) covers the protected Caeldun map and private Xaero preview, Atlas review, controls, screenshots and the persistent municipal property editor.

## NCME workspace

Select **Market Exchange** from the authenticated workspace. Use **NCAM** to return. The owner, NCME Viewer and NCME Editor see the same
read-only interface. The calculator runs locally. No market mutation endpoint
exists. The standalone Pages market and the published JSON remain public.

The Worker checks the session and the NCME grant for each GET under
`/market/`, including assets and `data/market.json`. Only the document
renews idle time. The authorized no-store HTML carries the same filtered
session summary as the workspace API in an encoded attribute. Initialization
removes the attribute and uses that summary for navigation and CSRF without
a second session request. Never cache or log personalized HTML.
If access lapses the next protected request fails.
An open tab can still display its last valid public prices. Return to the
workspace to sign in again. Background checks never keep a session alive.

The Worker retrieves the same published JSON as Discord from the fixed
GitHub Pages URL. It sends no application cookies, usernames or search
terms. Each refresh uses one outbound request with a 15-second deadline,
no redirects and a 4 MiB limit. NCME performs the existing snapshot checks
and uses the published valuations. No Settlers collection, extra price
pipeline or persistent snapshot copy is involved.

### Packaging and review

Use Node 24.2+ and run `node build-market.mjs` from `ncam-api/` for local
packaging. The example Wrangler build runs this automatically. Existing
ignored Wrangler configurations need the same `[build]` section. Keep
`run_worker_first = true`, `ASSETS` pointing at `./public` and access closed.
Use a clean checkout and package Worker and assets together. The generated
`public/market/` is ignored. Never commit it or serve the static directory
directly. The build reuses the root document, CSS, JS, icons, Chart.js and
license and loads the shared workspace navigation. Check the asset list in
`market.mjs` on frontend upgrades. Roll back the Worker and assets together.

[Desktop](screenshots/market-1280.png) and [mobile](screenshots/market-360.png)
show synthetic data. To regenerate, run
`MARKET_SCREENSHOTS=1 python3 tests/browser_ci.py` from the repository root.

## Local review

From the repository root, use Node 24, Python 3.12 and Chrome.

    node --test ncam/*.test.mjs ncam-api/tests/*.test.mjs
    node --test discord-worker/worker.test.mjs
    python3 -m unittest discover -s tests
    python3 tests/browser_ci.py

The required **NCME security and regression tests** check runs all suites.
The isolated tests use Node's in-memory SQLite with the actual migrations,
synthetic IDs and intercepted Discord requests. No credentials or external
services are needed. Do not use a production redirect for local testing.
The exact origin restriction intentionally rejects browser requests sent
to a localhost API. For visual-only demos see the [Phase 1 preview](../ncam/README.md).
See [verification notes](TESTING.md) for additional local runtime checks.

## Deployment and recovery

For NCPE, review [migrations 0002–0007 and the property rollout](NCPA.md#storage-authorization-and-rollout) before any release.
Follow [closed installation, migration and rollback](OPERATIONS.md).
Use Wrangler 4.177.0 and the existing EU D1 database. Phase 2.3 adds no
tables or migration. Do not edit or replay an applied 0001. Keep authentication
closed during legacy removal, configuration review and recovery. Public launch
requires completion of the [privacy review](PRIVACY.md). The operator accepts
[Bitwarden as the sole HMAC recovery store](OPERATIONS.md#recovery-loss-and-rotation).

A future custom domain can serve this entire shell and API on one host or
route both through a single same-origin gateway. Update the exact origin,
callback registration, cookie and CSRF tests together. Reauthenticate on
the new host and retire the old callback after the transition. A Pages link
can navigate to NCAM at the top level without sharing any credentials.
See [Herald collectors and rollout](HERALD.md) for migration 0008, the retired legacy receiver, staging, owner credential management and disabled-by-default synchronization.

### NCPE private terrain (Step 35.4)

See [TERRAIN.md](TERRAIN.md). The optional R2 terrain binding and feature gate
are disabled in the review configuration. Migration 0009 is additive and
preserves the original editable working region and all absolute properties.
