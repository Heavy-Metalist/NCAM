# NCAM privacy notice review

The [public notice](public/privacy.html) at `/privacy` is the canonical
user-facing text. It is available before login and while access is closed.
Keep policy changes in that file and check them against the implementation
below. No consent, acceptance or notice-view record is created by NCAM.

## Operator and proposed basis

**Heavy_Metalist** is the public-facing operator of NCAM, an independently
operated, non-commercial New Constance community platform. The legal
controller remains to be identified. Legitimate interests in managing
access and preventing abuse are the proposed lawful basis, subject to
applicable law and a documented assessment of purpose, necessity and the
balance with users’ rights. Assess each purpose separately. The complaint
authority, international transfer arrangements and retention requirements
remain unresolved.

## Implementation and retention

| Processing | What the application does |
| --- | --- |
| [Discord OAuth2](oauth.mjs) | Requests only `identify`. The ID, profile and tokens are transient. D1 receives a digest of the random state and an S256 challenge for up to five minutes. The flow cookie carries the verifier. |
| [Identity](identity.mjs) | A domain-separated HMAC-SHA256 of the verified ID is stable across visits. This is pseudonymous personal data. Someone with the key and a candidate ID can match the record. The sole owner's raw ID is configured separately as an encrypted secret. |
| [Sessions](accounts.mjs) | D1 stores a SHA-256 token digest, identity key and expiry times even before registration. Both first-party cookies are Secure, HttpOnly and SameSite=Lax. Sessions end after 30 minutes idle or 12 hours total, or earlier on logout, a new sign-in, deletion or access changes. |
| [Accounts and grants](migrations/0001_identity.sql) | Registration adds a random ID, a self-reported Minecraft username, status, revision and change time. The owner manages usernames, statuses and module permissions through opaque handles. No identity keys are sent to the browser. There is no automatic ageing out of pending or inactive registrations. |
| [Deletion](accounts.mjs) | The registered user or owner can remove the account. Rejection also deletes a pending request. Foreign keys and triggers remove grants and sessions. Revocation clears grants and returns the account to Pending. A later sign-in derives the same key without restoring the registration. |
| [Rate limiting](security.mjs) | Minute counters include fresh salts and temporary hashes of the Cloudflare-provided address. No raw address is written by NCAM. Hashes are pseudonymous. The contact route consults only these counters. |
| [Audit](worker.mjs) | Owner actions and self-deletion record only action and time for 30 days. Normal admitted API traffic removes expired data in batches of up to 32 rows per table. Contact reveals prune only expired counters. Physical deletion can lag, particularly during closure. |
| [Privacy contact](public/privacy.js) | The button makes a credential-free same-origin request. The address is returned only on demand. Email sent by a visitor passes through mail providers outside NCAM. Neither the message nor the address is written to D1 by this feature. |

## Temporary authentication data

D1 records the Worker version, duration and expiry of the current supervised
owner window. It contains no identity or gate secret. Sessions and challenges
are capped to the remaining window. Verified closure clears the window and
transient records. Physical cleanup can lag after disconnection. The private
operator journal can include aggregate session presence and map changes.
Review its retention separately from provider backups.

During owner-only testing, the Worker checks a testing secret transiently
in a same-origin POST. It stores only the random ticket’s digest, scope and
five-minute deadline in the existing state records. The secret is held only
in an encrypted Worker binding. The extra HttpOnly cookie is required at
OAuth start and callback. Rejected gate requests still use rate counters.
The Worker consumes browser-bound state before the exchange, derives the
verified identity and checks the owner before any session write. Denial
creates no user or session and sends no candidate identity to D1. Temporary
state and security counters still apply. The mode and Worker version tags
stored with challenges and session digests force fresh sign-in after changes.
The callback returns a clean 303 redirect and clears the flow cookie on
success and failure. This limits further URL exposure after arrival. The
original request still passes through Cloudflare with its OAuth parameters.

## Provider observations and limits of evidence

These observations were supplied by the operator from a production dashboard
inspection. No live account inspection was performed as part of this PR.

- Worker observability, application logs and traces were disabled. No
  telemetry export destinations appeared in the inspected Worker settings.
  Worker Logpush was false and the ordinary Tail consumer list was empty.
  Streaming Tail status remains unconfirmed. The account-level Logpush
  subscription prompt does not establish the absence of all exports.
  See [logging checks](OPERATIONS.md#logging-controls-and-verification).
- Cloudflare HTTP analytics remained accessible. They showed the raw
  source IP, country, timestamp, hostname, request method, path, status,
  cache status, Ray ID and security action. D1 rate-limit hashing does
  nothing to suppress those records.
- A synthetic callback with fake code and state showed neither parameter in
  the inspected record. The provider may still process or retain query data.
  A 30-day search returned historical activity. The exact provider retention
  period remains unconfirmed and is independent of NCAM's 30-day audit policy.
- Cloudflare injected `NEL` and `Report-To` response headers. Browsers may
  submit network reports. No per-Worker opt-out was identified on the current
  workers.dev host. Wrangler's Worker logging settings do not disable these
  headers or infrastructure HTTP records.
- Discord processes authorization and sign-in under its own policies. Email
  providers process correspondence outside NCAM. EU D1 jurisdiction applies
  to database storage and says nothing about those providers or edge traffic.

## Decisions the operator must confirm

### Before supervised owner testing

Anyone can attempt the gate. Only a ticket holder can start OAuth. Review processing of
unsuccessful visitors as well as the owner. Keep access closed if a
requirement applicable to the test is unresolved.

- [ ] Assess applicable law, controller disclosures, proposed legitimate
  interests and any required safeguards for this limited test.
- [ ] Review Discord and Cloudflare processing, international transfers,
  HTTP analytics, network reporting and unknown provider retention.
  Confirm the notice accurately describes the exposure.
- [ ] Verify the privacy contact, request handling and incident response.
  Agree a test window and [closure procedure](OPERATIONS.md#access-mode-transitions).

### Before public registration

Reassess the above for ordinary users. Resolve any item earlier if it
already applies to the supervised test.

- [ ] Confirm legal controller identity and required contact details,
  lawful basis for each purpose, complaint authority, rights procedures,
  response deadlines, identity verification and requirements for minors.
- [ ] Confirm EU D1 jurisdiction, provider roles, locations, subprocessors
  and transfer safeguards for Cloudflare, Discord and email providers.
- [ ] Set handling and retention rules for pending and inactive accounts,
  mailbox records, delayed cleanup, provider logs, exports and recovery
  copies. Document how deletions survive a restore.
- [ ] Update the public notice with verified decisions and obtain separate
  launch approval. This checklist makes no legal determination.

## Municipal records

Plot Editor stores Minecraft resident names independently of platform accounts. Authorized Plot Editor users can read assignments and history, including event times, property names and actor roles. The database retains an internal actor reference. Removing a resident, deleting a property or deleting an NCAM account does not erase this separate history. Retention duration is unresolved. Contact the operator for review or correction.

### Optional Herald reconciliation

Guild membership includes people without NCAM accounts. The restricted receiver stores
the latest accepted roster with lowercase keys and available original spelling, at most one quarantine candidate, the latest
staged username/rank roster with aggregate member/online counts and original
collection time, synchronization metadata, replay nonces and per-assignment
pending absences. Individual online booleans are validated but discarded; no
activity history, raw tooltips, influence or other identifiers are transmitted.
Superseded roster lists and aggregate counts are replaced, not archived.
Collector labels, credential hashes, status and last collection times are
owner-only. A distinct read-only private service can retrieve the latest eligible
username/rank snapshot for the Discord report. Durable capture/slot receipts
retain minimal identifiers, timestamps, digest and decision for replay protection,
with a fail-closed capacity cap. Expired nonces are pruned on authenticated
submissions. Disabling pauses processing without purging state. The owner can
review missing names. Authorized NCPE users see assignment changes and durable
System / Herald history. Viewers can inspect assigned residents, review markers
and property history. Only the Owner and NCPE Editors may request the accepted
roster, see unassigned usernames, select new residents or decide ownership
reviews. Only the Owner can start manual Herald synchronization. Decisions retain the
property, actor reference, username, observation, action and time. Agree
retention and access with the operator before deploying this expansion.
Before activation assess notice to guild members, lawful basis, automated decisions,
correction and appeal procedures, retention during pauses, backup retention and
provider processing. Keep signed requests, usernames and secret material out of logs.


### NCPE private terrain (review-only)

Operator-supplied pixels can reveal private in-game settlements. The proposed
terrain integration retains only private R2 tiles and bounded D1 metadata,
not raw source ZIPs/PNG archives, filenames, player activity or external
map requests. NCPE authorization is checked on every tile read; only Owner
may stage, activate, restore versions or expand working regions. No public
bucket, public URLs, client administrative credentials or sensitive logging.
History and abandoned staging receipts intentionally remain until an
independently reviewed retention/cleanup policy; account deletion alone
does not delete municipal terrain. Backup access, jurisdiction, consent,
retention and reference-aware deletion must be reviewed before activation.
The local preview state directory is synthetic-only and should be kept private.
See [TERRAIN.md](TERRAIN.md).
