# Phase 2.1 verification report

Baseline main was `7ca6ddf`. All tests used synthetic inputs. No production
database, Cloudflare account, OAuth credentials or real Discord exchange
was used.

| Local checks | Outcome |
| --- | --- |
| Python market, privacy, staging and workflow suite | 31 passed |
| Existing Discord Worker tests | 37 passed |
| Phase 1 module registry tests | 5 passed |
| Phase 2.1 Worker tests with SQLite and mocked Discord | 22 passed |
| JavaScript syntax | Passed |
| Existing NCME Chrome fixtures and real chart smoke | Passed at 1280 and 360 px |

The required GitHub job runs the above checks. The new tests exercise
authorization code handling, S256 binding, state reuse and expiry, exchange
errors, withheld profile data, session replacement, logout and expiry, CSRF,
origin checks, size limits, registration conflicts and impersonation.
Coverage includes owner protection, module and capability checks, pagination,
deletion, stale writes, concurrent approval and grant changes, audit rollback,
throttling, bounded cleanup, database exceptions and the launch gate.

Six new identity tests cover independent HMAC reference checks and adjacent
snowflakes, missing or malformed secrets, replacement and recovery, account
continuity and erasure, database format constraints and end-to-end privacy.
The privacy test inspects bound parameters and all tables, intercepts console
calls, and checks response bodies and headers, including the owner listing.
Existing owner protection tests also cover an account row matching the
configured owner's derived key. All test keys are randomly generated fixtures.

## Additional local checks outside CI

- Applied the revised `0001_identity.sql` using Wrangler with `--local` and
  a newly created empty persistence directory. Confirmed both triggers,
  both `identity_key` columns and the absence of the old columns. D1
  rejected the optional SQLite `integrity_check` pragma. The supported
  `quick_check` returned `ok` and `foreign_key_check` returned no violations.

- Bundled the Worker in an isolated temporary tool directory with Wrangler
  4.177.0 tooling and ran it in Miniflare 5.20261217.1 with local D1. Loaded
  the migration into an empty disposable database. Intercepted outbound
  requests with synthetic Discord replies. Verified callback, registration,
  pending denial, owner listing and approval, permission change, re-login,
  editor access check, revocation, owner deletion and self-deletion. Confirmed
  all five expected audit events on this path, account recognition after
  reauthentication and the absence of raw account IDs in the local tables.
  Checked generated pseudonyms against independent synthetic test values
  and verified they never appeared in responses. No application package or
  runtime dependency was added.
- Wrangler dry run with the example configuration packaged four static files
  and left `NCAM_OPEN` false. This checks bundling only.
- Chromium at 390 and 1280 px rendered signed-out, registration, pending,
  approved and owner views with intercepted responses. No horizontal overflow,
  external requests or script errors were observed. Local Chromium used the
  isolated runner's sandbox workaround. The hosted CI launcher is unchanged.

## Remaining verification

Mocked flows cannot validate production Discord settings, live callback
delivery, browser cookie behavior across real redirects, provider telemetry,
database jurisdiction, production quotas or D1 contention at scale. Check
those under separate approval. The production shell provides access probes
only. Future module endpoints need resource-specific authorization tests.
