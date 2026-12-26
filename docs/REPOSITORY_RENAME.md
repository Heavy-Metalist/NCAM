# NCAM repository transition and rollback

This is an operator procedure for a separately approved maintenance window.
Merging the preparation PR alone leaves the site on its current path.
Assume standard GitHub **project** Pages on the existing account. Stop and
review the URLs first if the owner, domain or Pages publishing method differs.

| Resource | Current | Target |
| --- | --- | --- |
| GitHub | `Heavy-Metalist/NCME` | `https://github.com/Heavy-Metalist/NCAM` |
| Public NCME site | `https://heavy-metalist.github.io/NCME/` | `https://heavy-metalist.github.io/NCAM/` |
| Public snapshot | Current site + `data/market.json` | `https://heavy-metalist.github.io/NCAM/data/market.json` |

GitHub repository redirects do not guarantee Pages redirects. Even a valid
redirect fails the clients' security checks. Plan for a short interruption
between the rename and verification of the new URL. Keep both names under
the owner's control and avoid reusing the old name for another project.

## Dependency audit

| Surface | Decision |
| --- | --- |
| [Market workflow](../.github/workflows/market-sync.yml) | Read the project name from GitHub's runner-provided `GITHUB_REPOSITORY`, retaining case and enforcing the existing owner and HTTPS host. The baseline works on either side of the rename. Both downloads require a direct 200. No cross-path retry. The Settlers source is unchanged. |
| [Pages staging](../stage_site.py) and website | The artifact root stays flat. HTML, scripts, styles, logo, SVG sprite and `./data/market.json` resolve relative to the project. Keep the same-origin CSP, Chart.js integrity check and strict public file list. No NCAM shell or identity files go to Pages. |
| [Discord Worker](../discord-worker/worker.mjs) | The standalone Worker has no repository context. Pin the new absolute snapshot URL and continue rejecting redirects. Keep `ncme-discord`, the interactions endpoint, application, dashboard, component IDs and bindings. No publisher run. |
| [NCAM API](../ncam-api/README.md) and [preview](../ncam/README.md) | Separate Worker origin and loopback preview. Keep `ncam-api`, `ncam-db`, `DB`, existing secrets, Phase 2.1 identity keys, cookies, origin checks and `NCAM_OPEN = "false"`. Keep `https://ncam-api.espyros1997.workers.dev/auth/discord/callback`. No OAuth, D1 or NCAM Worker operation. |
| Market names | Keep NCME branding, `ncme-logo.png`, `ncme:` identifiers, `/api/modules/ncme`, grant keys, `NCME_SOURCE`, `NCME_PREVIOUS` and the public data contract. |
| [Validation](../.github/workflows/validate.yml) and [Dependabot](../.github/dependabot.yml) | Checkout uses the current repository. Keep workflow and check names, action pins, main guard, concurrency group, environment and permission split. Dependabot already targets the repository root. Scheduled collection stays disabled. |

## Before the rename

1. Confirm the target name is available. Review and merge only after
   **NCME security and regression tests** passes. Coordinate a single operator
   and freeze unrelated releases. Pause any external auto-deploy integration
   first so a merge cannot switch the Discord Worker early. Prepare the
   reviewed `discord-worker/worker.mjs` locally and record the current
   `ncme-discord` version and binding names without exporting secrets.
2. Check Settings → Pages uses GitHub Actions. Verify the protected
   `github-pages` environment permits only main. Locate the most recent
   successful **NCME Market Synchronization** deployment on trusted main.
   Require a retained, verified `github-pages` artifact for that release
   covering the entire window. If needed, before renaming, obtain approval
   for a manual main run with `force_deploy` enabled to refresh the artifact.
   This performs upstream collection. Wait for successful deployment.
3. Freeze further syncs. Record the deployment ID, workflow run ID, head SHA,
   artifact ID, digest and expiration. Verify provenance and exact contents
   under the [recovery rules](../SECURITY.md#failed-sync-baseline-recovery-and-rollback).
   Record the validated snapshot's SHA-256, UTC timestamp and summary counts.
   Compare the served snapshot against the artifact. Stop on any discrepancy.
   Keep the verified public bundle available for rollback.
4. Agree a rollback deadline before starting. Confirm no release is running
   or queued. Prepare the external updates below. Keep the old Worker live.

### Direct snapshot check

Run in Bash from the reviewed checkout. Use `snapshot_check NCME` before
the move and on full rollback, and `snapshot_check NCAM` after the move.
Require successful exit and identical hashes until manual sync resumes.
Compare the output to the verified artifact independently. A 200 HTML error
page or a stale but well-formed snapshot must not pass.

```bash
snapshot_check() (
  set -euo pipefail
  case "$1" in NCME|NCAM) ;; *) exit 1 ;; esac
  file=$(mktemp)
  trap 'rm -f -- "$file"' EXIT
  status=$(curl --disable --silent --show-error --fail --max-time 20 \
    --max-filesize 4194304 --write-out '%{http_code}' --output "$file" \
    "https://heavy-metalist.github.io/$1/data/market.json")
  [[ "$status" == 200 ]] || exit 1
  python3 -B - "$file" <<'PY'
import hashlib, sys
from pathlib import Path
from stage_site import public_snapshot

path = Path(sys.argv[1])
public_snapshot(path)
print(hashlib.sha256(path.read_bytes()).hexdigest())
PY
)
```

## Cutover

1. In GitHub Settings → General, rename only the repository to **NCAM**.
   Confirm the same owner, main SHA, rulesets and Pages source. Check the
   Actions environment and any repository-specific approval rules.
2. Check the target site and run `snapshot_check NCAM`. If Pages has not
   rebound the site, allow propagation within the agreed window. If a
   republish is necessary, use only the verified release's **deploy** job
   through the protected environment where GitHub offers an isolated job
   rerun. Confirm the artifact still matches and the job targets the renamed
   repository. Never rerun the entire workflow to bootstrap a missing baseline.
   If isolation or provenance cannot be confirmed, the artifact expired,
   or verification fails, stop and follow rollback below.
3. Verify direct 200 responses at the target, matching snapshot hash,
   CSS, logo, sprite, local chart script, four charts and prices on desktop
   and mobile. Check the browser requests `/NCAM/data/market.json` without
   CSP errors. Only now release the prepared module to the existing
   [ncme-discord Worker](../discord-worker/README.md#configure-and-deploy)
   with all bindings intact. Verify the four private tools, chart attachments,
   navigation and snapshot time in the authorized channel.
4. Update external references. Ask users to open the new URL in old tabs.
   Check the five-minute refresh. After acceptance, resume approved manual
   main runs only. On the first authorized sync check the baseline download,
   validation and unchanged-data decision or successful publication. Record
   the new verified release if a publication occurs.

### Manual external checks

- Update clones with `git remote set-url origin https://github.com/Heavy-Metalist/NCAM.git`
  or `git remote set-url origin git@github.com:Heavy-Metalist/NCAM.git`.
  Verify with `git ls-remote origin refs/heads/main`.
- Check GitHub Apps, webhooks, CI consumers, OIDC subject conditions,
  external action references and any Cloudflare Git integration for literal
  repository filters. Update applicable references without broadening access.
  Confirm the existing required check remains selected and automatic Worker
  releases remain under operator control.
- Update external documentation, badges, bookmarks, Discord channel links,
  monitoring targets and third-party consumers of the public JSON as needed.
  These settings cannot be established from the tracked files.

## Rollback

1. Freeze dispatches and releases. Keep the latest validated public bundle
   and record which Worker version and URL are live. If the rename never
   happened, keep the old Worker and leave the site alone.
2. If only a Worker regression occurred and the new Pages path is healthy,
   use a reviewed compatible build pinned to the **new** URL. An old-path
   Worker cannot restore service against the new path. If unavailable, or
   Pages fails the checks by the deadline, perform the full reversal.
3. Rename the same repository back to **NCME**. Verify Pages, rulesets and
   the protected environment. Run `snapshot_check NCME` against the latest
   verified hash. If necessary use the same isolated deploy-only recovery.
   If blocked, follow [controlled recovery](../SECURITY.md#failed-sync-baseline-recovery-and-rollback).
   Never discard newer data, bypass baseline validation or enable redirects.
4. Once the old site and snapshot pass, restore the recorded old-path
   `ncme-discord` version if it changed. Recheck all tools and website
   refresh. Reverse external URL and remote changes. Reconcile the Worker
   source and documentation via reviewed PR before further releases.
   Resume manual operation only after verification. No identity rollback
   or database migration is part of this procedure.
