# NCAM Herald — authenticated collectors (Step 35.3.5A)

**Review only. Production ingestion, read service and scheduled processing are
disabled. No real credentials, remote migration, deployment or scheduler were
created in this step.** The private Discord Herald and its repository are not
changed.

## Trust boundary and collector review

The local Fabric `1.1.0-review` source and candidate contract were inspected:
an isolated manual command, exact guild banner, authoritative rendered member
and online counts, one-message complete roster grammar, unique usernames,
one Guildmaster, per-row tooltip coverage, monotonic window and candidate
digest. The operator reported 44 offline tests, a Java 25 Windows build and
two live collections matching the in-game response. These support the parser
review but do not prove every future client submission came from the server.
Minecraft provides no cryptographic server attestation/request ID for this
response. A compromised authorized collector can fabricate evidence; a
credential authenticates its holder, not the Minecraft server.

The API reserves release **1.2.0**, evidence schema **2**, for the next
separately reviewed collector build. It explicitly rejects the review version,
candidate schema, arbitrary complete flags and unknown versions. The release
is not approved merely because this code exists: the operator must separately
review the actual release and set the exact approved-version binding. Do not
change `1.1.0-review` to say verified or install live credentials in it. The
review build's uploads must remain disabled. No local Java files were edited.

## Independent credentials and owner administration

Administration → New Constance Herald → Collectors uses the existing
owner-authenticated session, same-origin POST and CSRF protection.
The owner can register a unique named collector (1–48 ASCII letters/digits,
space, dot, underscore or hyphen; first character alphanumeric), rotate,
disable, enable or permanently revoke it. Mutations check the live session and
revision in the database. A rotation invalidates the old token immediately;
a disabled credential cannot submit and rotation does not enable it. Revoked
credentials cannot be reactivated. Register/rotate returns a generated
credential once, never on a list/read. It is a submission-only Bearer token:

    hc1.<43-character base64url collector ID>.<43-character base64url random secret>

Both ID and secret are independently generated 32-byte random values. D1 stores
only a domain-separated SHA-256 hash of the full token, never the token itself.
Do not log, commit, share via public channels or retain it in a browser store.
Provide it securely to the authorized Steward; the next Java step must store it
in a protected local credential location and redact it from all diagnostics.
No GitHub PAT, Discord credential or NCAM user/admin credentials are required.

Admin API: GET `/api/admin/herald/collectors`; POST same path with
`{"action":"register","name":"Synthetic device"}` or
`{"action":"rotate|disable|enable|revoke","id":"<id>","revision":"<current revision>"}`
(use one action string). Response exposes collector metadata (not hashes),
latest staged source/age/eligibility and gate states. Register/rotate alone
includes `created_credential:{id,credential}`. No credentials in URLs.
Use a new label for a revoked collector if needed. The cap is 128 registered
records including revoked records; no silent deletion of revocation history.

## Collector ingestion contract — future Java sender

Fixed HTTPS origin: `https://ncam-api.espyros1997.workers.dev`

**POST `/api/herald/collect`**, no query, cookies, Origin or redirects.
`Authorization: Bearer <collector credential>`, `Content-Type: application/json`.
Require normal HTTPS certificate/hostname validation, bounded timeout, response
size limits and no sensitive logs. Only the exact compact UTF-8 JSON object
below is supported (synthetic example with matching digest):

```json
{"guild":"NewConstance","collected_at":"2026-01-15T08:00:00.123456789Z","member_count":2,"tooltip_count":2,"online_count":1,"members":[{"username":"Test_River","rank":"Guildmaster","online":true},{"username":"Test_Oak","rank":"Steward","online":false}],"collector_verification":{"schema_version":2,"collector_version":"1.2.0","status":"verified","capture_id":"12345678-1234-4123-8123-123456789abc","command":"g info","server":"play.settlers-mc.org","capture_started_at":"2026-01-15T08:00:00Z","capture_completed_at":"2026-01-15T08:00:00.123456789Z","capture_elapsed_ms":123,"server_member_count":2,"server_online_count":1,"parsed_member_count":2,"parsed_tooltip_count":2,"parsed_online_count":1,"roster_sha256":"17540ae38e224a4972df973d81018ec62db76ee13aca5582bcd99bbe21326ad4"}}
```

All fields are required; unknown fields, duplicate keys, whitespace outside
JSON strings/noncompact encodings, invalid UTF-8 and noncanonical numeric
representations are rejected. Maintain the same serialized bytes on retry.
The cap is 512 KiB. No raw tooltips, influence, last seen, player locations,
Discord identifiers, or extra metadata may be submitted. The private roster
retains only original username and rank; online booleans are needed to
validate the aggregate and are discarded.

- `guild` exactly NewConstance, `member_count` 1–4096 integer;
  list length, independent server count, parsed count, tooltip count and
  distinct valid tooltips must agree. `online_count` 0–total, server/parsed
  online counts and actual boolean `online` total must agree. Do not derive the
  declared server counts from parsed names.
- Names match `[A-Za-z0-9_]{3,16}`, unique case-insensitively. Exactly one
  Guildmaster; other allowed ranks are Steward and Guildsmen. Preserve
  original capitalization and roster order. Map the genuine tooltip online
  marker to true/false, not a live lookup. Verify each parsed row actually has
  one valid tooltip in the isolated matching game response before sending.
- Capture ID is a new canonical lowercase UUID v4 per isolated command;
  retries preserve it. Timestamp is the original UTC ISO 8601 Instant, with
  seconds and optional 1–9 fractional digits and literal Z. Root and
  completion timestamp strings must be identical. Milliseconds are truncated
  (not rounded) for freshness and monotonically ordered snapshots. Start must
  precede/equal completion, wall elapsed ≤11 seconds, monotonic elapsed integer
  0–10,000 ms and within 1 second of wall elapsed. No more than 24 hours old
  or five minutes future. Use the actual capture time, never upload time.
- Command is exactly `g info` or `guild info`; server is one of
  `play.settlers-mc.org`, `play.settlers-mc.org:25565`,
  `152.53.39.182`, `152.53.39.182:25565`. No additional game requests.
- Evidence schema 2 and approved release 1.2.0 only, with `status:"verified"`.
  These values are necessary but never sufficient. Do not produce them for
  missing/unknown/truncated/mixed/disconnected/overlapping responses.

### Canonical consistency digest

SHA-256 of exactly these UTF-8 lines separated by LF, including the final LF.
Use the root timestamp string verbatim, not a normalized representation;
decimal counts; each member in original order, original case, exact rank,
and its online flag encoded as **1** or **0**. No extra spaces.

```
ncam-herald-collector-v2
NewConstance
12345678-1234-4123-8123-123456789abc
2026-01-15T08:00:00.123456789Z
2
1
Test_River
Guildmaster
1
Test_Oak
Steward
0
```

Convert the digest to 64 lowercase hex characters. This intentionally differs
from the schema 1 candidate digest. It detects inconsistent evidence, **not**
malicious fabrication or Minecraft server attestation.

### Ingestion outcomes

- 201 `{"status":"staged","capture_id":"..."}`: committed private snapshot,
  no property update. 200 `{"status":"duplicate","capture_id":"..."}`:
  same collector, credential revision, capture ID and exact payload; no new
  observation or last-success update, even after a newer capture.
- 400/413/415 invalid, oversized or malformed; 401 bad/revoked/disabled token;
  403 access/ingestion/version gate disabled; 409 conflicting ID or timestamp
  or older/out-of-order observation. Stop; do not generate a new ID/timestamp
  to bypass rejection. Other errors are generic by design.
- 429 rate limited (Retry-After 60); 503 temporary/unavailable or capacity.
  Bounded backoff for network/429/transient 5xx only. Preserve original bytes,
  capture ID and time. No client-side approval or property mutations.

Ingress limit: 60 aggregate/minute, 20/minute/IP, 6/minute/authorized collector.
Counters use bounded expiry; no raw client IP is retained by this logic.
An atomic INSERT verifies active credential hash/revision, unique capture ID,
strictly increasing epoch milliseconds across collectors and compared with the
processed watermark. A transaction trigger publishes only the newest capture
and collector last-success. Concurrent order can yield two successful staged
captures (older commits first), or older 409; latest always wins. No fallback
to a superseded snapshot if the newest is revoked/disabled/rotated or stale.

## Separate read-only service — future private Herald scheduler

**GET `/api/herald/latest`**, no query, cookies, Origin, body or redirects.
`Authorization: Bearer <HERALD_READ_SECRET>` (64 lowercase hex representing
32 independent random bytes, encrypted GitHub/Worker secret). Never use a
collector token or synchronization HMAC key. HTTPS and no-store.
Response (200) has exactly `guild,capture_id,collected_at,member_count,online_count,
members,slot`, where members contain only `username,rank`, and slot is the
current due local Athens slot. 404 means no eligible latest snapshot, including
stale/revoked/rotated/wrong-version; 401 bad authentication; 403 disabled.
This interface cannot stage, modify properties or manage collectors. It
permits repeated reads of the same original capture for Discord formatting;
it does not count them as observations. Existing Discord script can use ranks
and usernames as before; it must not make any additional Settlers/Atlas/Dynmap
requests as part of this migration. Private sender changes are a later step.

## Separate scheduled reconciliation — future scheduler

**POST `/api/herald/sync`** with the independently configured 32-byte
`HERALD_SECRET` (64 lowercase hex, decoded before signing), never the read key,
collector credential, OAuth or identity secret. Use compact UTF-8 JSON:

    {"slot":"2026-01-15T10:00","capture_id":"12345678-1234-4123-8123-123456789abc"}

The collector/read credential cannot authenticate this endpoint. Send
`X-Herald-Time` current Unix seconds, `X-Herald-Nonce` 16 fresh random bytes
as 32 lowercase hex and `X-Herald-Signature` lowercase hex HMAC-SHA256 of:

    v1\nPOST\n/api/herald/sync\n{timestamp}\n{nonce}\n

followed by the exact JSON request body bytes. Time tolerance ±300 seconds.
No cookies/Origin or query. Use TLS validation and bounded retry: fresh nonce
and signature, same original slot/capture ID. A reused nonce returns 409.
No arbitrary roster field is accepted. The former direct endpoint
`/api/herald/roster` returns 410 and cannot circumvent this design.

The future private GitHub Actions workflow must use 10:00 and 22:00
`Europe/Athens` (IANA timezone, including DST), keeping the existing 22:00
Discord report unchanged. No workflow in the private repository was edited and
no Worker cron is installed. Slot identifiers are Athens local calendar
`YYYY-MM-DDT10:00` or `YYYY-MM-DDT22:00`, without offset; these hours are
unambiguous across DST. Server computes the most recent due slot, rejects any
other slot. The scheduler must preserve the intended scheduled slot on retries/
reruns, not reinterpret an old run as a new slot. If delayed beyond the next
slot, stop. A delayed run within the same slot can use the newest eligible
capture. Do not fabricate a fresh slot or collection to retry. If read returns
no eligible capture, no processing. Server enforces freshness/monotonicity
again and requires the exact currently eligible newest capture.

A durable unique slot/capture ledger and SQL trigger reserve one observation
per slot and one slot per capture in the same transaction as the existing
accepted/quarantine and NCPE reconciliation update. Concurrent submission,
newer staged snapshot, owner revision or credential change is rechecked at
commit. 200 `status:"accepted"` or `"quarantined"` completes the slot;
a same-slot/same-capture retry with fresh authentication returns
`{"status":"already_processed","decision":"accepted|quarantined"}` (initial
decision, not a second observation or later owner review). 409 on conflict,
old slot, already-used capture in another slot, no eligible capture or stale
revision; do not bypass. Authentication/disabled/invalid/replay failures stop.
Rate limits: 60/minute aggregate, 12/minute/source each for read and processing.
Only inspect/retry transient failures with bounded backoff.

The original 10% missing-members anomaly rule (even with replacements), first
baseline, separate accepted absences, reappearance, assignment-before-capture
second, manual reassignment and historical System/Herald records remain.
With migration 0012 two confirmed absences create a review per assignment.
Existing reclamation holds remain. An Owner or NCPE Editor can restore
(protect until accepted return) or remove (manual history and audit).
In public mode the Owner can use Synchronize now on a fresh eligible staged
capture with processing enabled. Its separate manual receipt does not occupy
either Athens schedule slot. A capture counts at most once across both paths. Review requires an active unchanged current
collector, still-fresh latest staged candidate, current owner revision and
enabled reconciliation. Rejected/quarantined candidates are not counted as
new observations on retry. Approvals do not consume another slot; they accept
the one staged observation. Owner can reject an uncertain candidate. All
property changes and slot reservation roll back together on reconciliation
failure.

## Configuration and rollout (not performed)

Production gates require exact string `true` for
`HERALD_INGEST_ENABLED`, `HERALD_READ_ENABLED`, `HERALD_SCHEDULER_ENABLED`
independently, and exact `HERALD_APPROVED_COLLECTOR_VERSION=1.2.0` only after
the actual release receives independent approval. Example Worker config sets
all three gates false and omits approved version and secrets. The existing
NCAM access mode must not be closed. Reconciliation also requires the owner
database toggle. No production secret or value has been configured.

Migration 0008 is additive and explicitly turns reconciliation off. It clears
legacy pending absence markers (new verified observations must confirm departures)
and any unverified quarantine, preserving accepted baseline, all assignments,
history and reclamation state. Do not apply remotely as part of review.
Backup, verify Restore, rehearse local migration and dry run; any future
production apply/deploy requires separate authorization. Resolve privacy,
collector approval, credential issuance/storage and operational review first.
Stage and inspect before enabling read; independently authorize reconciliation.
To pause, disable all relevant gates and the owner synchronization toggle;
rotate/revoke individual compromised credentials, stop scheduler, check in-flight
jobs and review the last capture. Do not replay older rosters to undo changes.

Only latest private staged material remains (username/rank, aggregate counts,
original timestamp); superseded material is cleared. Durable receipt identifiers,
collector reference/revision, version, epoch time, received time and digest
are retained for replay/order protection; slots store capture ID, time and
initial decision. Cap 100,000 receipts, fail closed at capacity, no silent
deletion. Review retention/backup/erasure before production and plan a safe
capacity policy without reopening replay. No raw tooltip, influence, individual
online status or activity history. Collector names/status/timestamps owner-only.
Read-only service secret is separate from all credentials.

## Rehearsal

Use local preview, synthetic fixtures and mocked HTTP only. In extracted ZIP
run `py -3 -B .\preview.py` (Windows) or `python3 -B preview.py`;
Python 3 and Node.js 24 required. Default is synthetic offline market.
Login Owner, open Herald, register a synthetic collector, view/close the one-time
credential, and exercise Local scenarios. Preview requests use the production
validation and DB transactions but synthetic credentials, local server and
explicit simulated slot advancement; no production call. The private collector
still requires Minecraft running and a manually issued guild-info command;
scheduling only transmits/reads a previously collected observation.

Run `node --test ncam-api/tests/collectors.test.mjs`, existing regression
suite, browser CI and local Wrangler migration/dry run per `validate.yml`.
The historical receiver vectors are retained as an offline-only reference;
new tests exercise actual Worker ingestion, read and slot endpoints plus the
unchanged municipal trigger. No production credentials are used.
