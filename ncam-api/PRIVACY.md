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

During owner-only testing, even a non-owner can start the Discord flow.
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

Before enabling authentication, review the following with the responsible
operator and update the public text with verified details as applicable.
This review makes no determination of legal compliance.

- Identify the controller by legal name and provide any required address,
  representative or data protection officer details. Verify the monitored
  mailbox and establish a fallback for prolonged outages.
- Determine applicable law, purpose and lawful basis for each operation,
  including access management, security and handling privacy requests.
  Discord authorization does not establish a legal basis for all processing.
- Confirm rights, complaint authority, response deadlines, proportionate
  verification for people without login access and any applicable special
  requirements for minors.
- Verify the existing D1 resource's EU jurisdiction in Cloudflare. Establish
  actual processing locations, roles, subprocessors and applicable transfer
  arrangements for Cloudflare, Discord and email. Database jurisdiction
  alone does not determine where traffic, support or mail is processed.
- Confirm retention for recovery copies and exports, provider logs,
  unreviewed and inactive accounts, delayed cleanup and mailbox records.
  Determine how to honour deletion requests following a restore. No backup
  expiry is inferred from a service plan.

See [operations](OPERATIONS.md) for private configuration and checks.
