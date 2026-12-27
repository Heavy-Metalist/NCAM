# New Constance Architects Matrix · Phase 1

This is a loopback-only design preview. Anyone running the preview can open the
owner screen. The owner label describes the proposed interface. **Client-side
checks provide no security boundary.** Use fictional usernames only.

## Review locally

From the repository root on the PR branch, run

    python3 -m http.server 8080 --bind 127.0.0.1 --directory ncam

Open [the welcome screen](http://127.0.0.1:8080/). Use **Connect with Discord**
to navigate locally, enter `Sample_Builder`, then select **Continue**.
There is no Discord redirect, token, login or transmitted request. The
3–16 character letters, digits and underscore rule is a preview assumption.
It does not verify account ownership.

Open [Owner preview](http://127.0.0.1:8080/#admin) in the same tab. Filter by
Pending, search for the fictional name and approve it. Switch to Approved and
click a module tag to cycle No access → Viewer → Editor → No access.
Revoke clears all grants and returns the user to Pending. Reject removes a
pending entry. Counters include the immutable approved owner. **Reset preview**
or a full reload restores the six fixtures. State is local to one tab.
Stop the server with Ctrl+C.

Run `node --test ncam/registry.test.mjs` locally. The read-only pull request
workflow also runs these tests. The NCME Pages artifact excludes this
directory. No build, package installation, credentials or Cloudflare
configuration are needed.

| Screen | Desktop | Mobile |
| --- | --- | --- |
| Welcome | [1440 px](screenshots/welcome-1440.png) | [390 px](screenshots/welcome-390.png) |
| Registration | [1440 px](screenshots/register-1440.png) | [390 px](screenshots/register-390.png) |
| Pending | [1440 px](screenshots/pending-1440.png) | [390 px](screenshots/pending-390.png) |
| Owner administration | [1440 px](screenshots/admin-1440.png) | [390 px](screenshots/admin-390.png) |

## Frontend boundaries

- `index.html`, `matrix.svg` and `preview.css` provide the screens and local
  NCAM mark. CSP disallows outbound connections, form submissions and remote
  assets. The loopback check prevents accidental activation on public hosts.
- `modules.mjs` declares each stable ID, display name, SVG path, capabilities
  and render hook. Import an independent component there to add a workspace.
  The hook receives the preview access level and returns a DOM node. The
  initial three hooks show empty workspaces with no live connections.
- `registry.mjs` validates registration and derives permission tags from the
  same registry used for owner navigation in `preview.mjs`. Unknown, missing
  and unsupported grants default to No access. New modules default to No access
  for ordinary members. The owner automatically receives the highest
  supported capability, including Viewer for read-only modules.
  Retired IDs should never be reused.
- The six fixtures declare sample grants only. No account data, cookies,
  local storage, NCME imports or production routes are involved. Keep this
  directory outside the Pages allowlist. Do not publish this preview as a
  production authorization system.

## Production boundary

The separate [Phase 2.1 Worker](../ncam-api/README.md) implements the
identity service. This local preview never connects to it.

1. **Discord OAuth2.** A separate Cloudflare Worker should start an
   authorization-code flow with the minimum `identify` scope, an exact
   registered HTTPS callback and a single-use expiring state bound to the
   browser. Use PKCE S256 where supported. Exchange the code server-side
   using a Worker secret. Read the stable Discord snowflake as text and
   discard OAuth tokens once the identity is established. Never accept an
   identity, owner role or callback destination asserted by the client.
2. **Registration and D1.** Store a unique HMAC pseudonym for the verified
   Discord ID, a self-reported Minecraft name, approval status and timestamps.
   Enforce uniqueness and define a separate ownership verification policy
   for Minecraft accounts.
   Store grants keyed by (user ID, module ID) with constrained viewer/editor
   roles and foreign keys. A missing row denies access. Use bound statements
   and atomic updates for approval changes, grant removal and session
   invalidation. Retain minimal audit records under an explicit retention
   policy. Keep NCME data and the Discord interaction Worker separate.
3. **Sessions.** Issue an opaque cryptographically random session ID in a
   host-only Secure, HttpOnly, SameSite=Lax cookie with Path=/ and the
   __Host- prefix. Store only its digest with idle and absolute expiration.
   Rotate sessions on sign-in and privilege changes. Invalidate on logout
   or revocation. Check origin and anti-CSRF tokens on state changes. Use
   no-store for private responses. Redact cookies, callback parameters,
   credentials and user data from logs and traces.
4. **Authorization.** Match the pseudonym derived from the encrypted owner
   Discord ID on every admin request. Reject attempts to mutate the owner,
   including through batch operations. Resolve session, approval, known module,
   current grant, permitted operation and resource scope on the server for
   every read and write. Viewers may read, editors may read and edit within
   scope. Neither can administer accounts. Fail closed on missing policy or
   storage failure. Never send protected content before those checks pass.
5. Before any release, remove the preview switcher and fixtures from the
   production build. Test expired and revoked sessions, OAuth state reuse,
   unauthorized writes, direct API access, concurrent changes and isolation
   between modules. Review deployment and data handling separately.
