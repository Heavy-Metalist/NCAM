# NCAM identity key operations

## First setup after separate approval

Keep `NCAM_OPEN = "false"` through review, migration and deployment. The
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
2. Keep the original in an access-controlled encrypted vault. Maintain a
   separately recoverable encrypted backup under restricted access, apart
   from D1 exports. Record the environment, version and creation date in
   the operations inventory without the value. Verify recovery before
   opening access. Use distinct keys for different environments.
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

- For an unexpected change, close access and investigate before allowing
  sign-in. Restore the **same key version** from the protected backup with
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
   `NCAM_OPEN = "false"`, `run_worker_first = true`, the existing EU D1 binding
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
