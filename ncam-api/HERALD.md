# NCPE Herald receiver

Receiver only. No timer, external request or sender is installed. The future private
sender should reuse a verified collection at 10:00 Europe/Athens (NCAM only) and
22:00 Europe/Athens (NCAM plus existing Discord report). Use the local timezone
including DST. Never mint a new collection time to retry an old file.

## Sender contract

POST /api/herald/roster to the configured HTTPS Worker origin. Do not follow redirects
or send a query, cookies or Origin. Send application/json, at most 65,536 bytes.
The exact compact UTF-8 body has these five fields only (synthetic example):

    {"guild":"NewConstance","complete":true,"collected_at":1800000000000,"member_count":2,"members":["Test_River","Test_Oak"]}

Use the original UTC collected_at converted to Unix **milliseconds** (truncate
sub-millisecond precision), not the send time. Extract only members[].username.
Send the original declared member_count and require a successful complete collection,
nonempty exact count, unique case-insensitive ASCII usernames matching
[A-Za-z0-9_]{3,16} and the exact guild above. Set complete only after verifying
source completeness. If uncertain, do not send. The receiver cannot independently
prove completeness. No verified semantics establish tooltip_count as a completeness
guarantee. Do not send it, ranks, online status, activity, tooltips or raw records.

Use a separate random 32-byte key stored as 64 lowercase hex characters in encrypted
HERALD_SECRET on both ends. Never reuse an identity, OAuth or testing key.
Python standard library signing example (payload already validated):

    body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    stamp = str(int(time.time()))
    nonce = secrets.token_hex(16)
    prefix = f"v1\nPOST\n/api/herald/roster\n{stamp}\n{nonce}\n".encode()
    mac = hmac.new(bytes.fromhex(secret), prefix + body, hashlib.sha256).hexdigest()
    headers = {"Content-Type": "application/json", "X-Herald-Time": stamp,
               "X-Herald-Nonce": nonce, "X-Herald-Signature": mac}

Send those exact bytes. Signature time is Unix **seconds**, tolerance ±300 seconds.
Signed nonces are consumed once through their validity window, including on failure.
Retry transient failures with backoff, new signature and nonce, same collection.
Limits are 12 per source and 60 total per minute. Do not log bodies, headers or keys.
HTTP 200 status field is accepted, quarantined or rejected (retry after owner rejection).
A retry of the latest timestamp with the same normalized set returns its existing
decision. Older or conflicting collections, reused nonces and write races get 409.
Inspect status before retrying races. Stop on invalid input (400/413), authentication
or disabled access (401/403). Check configuration on persistent 503. Back off on 429.

## Operation

1. Rehearse locally. Before any separately authorized rollout back up D1, apply
   0007 after 0006, then release the matching Worker and assets. Leave sync disabled.
   Closed access blocks ingestion. No production settings change in this step.
2. Before activation resolve privacy and sender completeness checks, configure
   independent secrets and verify clocks. Owner opens Administration → New Constance
   Herald, enables synchronization and checks the first baseline. Refresh status
   for current age. Attempts count authenticated submissions after replay checks.
   Validation failures exclude transport and authentication errors.
3. Collections must be within 24 hours past and five minutes future. Missing at least
   10% of accepted identities triggers review regardless of replacements. Check the
   missing names against the verified source before approval. Approval accepts one
   fresh observation only. Reject uncertain or expired candidates. A newer valid
   collection supersedes the candidate. A stale review revision cannot apply.
4. The first baseline never counts as an absence. Each later accepted absence
   counts per assignment made before the collection second. Presence cancels it.
   Removing and reassigning clears any previous observation. A second absence
   removes that assignment and records System / Herald. Reopen NCPE to refresh.
   Only the last automatic departure locks the orange parcel. Owner or Editor
   must inspect and explicitly reclaim it before assigning again.
5. Disable to pause, including before key rotation or rollback. Pending observations
   and baseline survive pauses. Stop the sender, verify no in-flight jobs, keep the
   additive schema and restore the prior application if needed. Do not undo history
   by replaying old snapshots. Review incorrect removals manually before reclaiming
   and reassigning. Reconciliation errors roll back the accepted state and all
   property writes together. Attempt metadata and replay protection remain separate.
