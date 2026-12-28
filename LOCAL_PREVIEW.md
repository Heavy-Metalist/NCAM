# NCAM interactive local preview

Use a Windows PC with Python 3.12+ and Node.js 24 LTS on PATH. The preview
uses only their built-in libraries. No npm install, Wrangler, GitHub token,
Discord account, Cloudflare account or environment file is needed.

## Start in PowerShell

Extract the repository ZIP first, or use a checkout. Open the directory
containing `preview.py` in File Explorer, right-click and choose **Open in
Terminal**. In PowerShell run

```powershell
py -3 -B .\preview.py
```

If your Python installation uses the `python` command, run
`python -B .\preview.py`. The console prints a fresh loopback URL and opens
your default browser. If the browser does not open, copy that URL into a tab.
Keep the terminal open. To choose a browser yourself, add `--no-browser`.
Press **Ctrl+C** to stop. By default restarting creates a new database and resets all
changes; use a dedicated private external `--state-dir` to retain local state. A Node SQLite experimental warning on some releases is expected.

## Optional published market data

```powershell
py -3 -B .\preview.py --live-market
py -3 -B .\preview.py --live-market --terrain "$HOME\Downloads\2026-12-27_18.17.25_x-2624_z14048.zip"
```

**Synthetic preview** is the offline default. **Live · published snapshot** means the launcher downloaded the existing aggregate export once from https://heavy-metalist.github.io/NCAM/data/market.json. GitHub Pages receives that HTTPS request. No Settlers or Discord requests are made. The timestamp shows the actual age of the published data. The five-minute browser checks read the same temporary local copy. Restart to retrieve another snapshot.

The launcher rejects redirects, oversized or invalid responses and stops on download failure. Retry or omit the flag for fixtures. Both modes use synthetic sign-in, a local isolated SQLite database and the same protected market interface. CI never needs the live feed.

## Private Caeldun terrain

Keep the original Xaero ZIP or PNG outside this checkout. From the extracted
NCAM project, run this instead of the plain launcher if the ZIP is in Downloads.

```powershell
py -3 -B .\preview.py --terrain "$HOME\Downloads\2026-12-27_18.17.25_x-2624_z14048.zip"
```

Choose **Owner** or **CopperFox** and open **Plot Editor**. Use
**EmberQuill** for read-only inspection. The terrain is local to this preview; the original footprint is seeded into private tiles on startup when the active version is empty.
Keep the preview on a trusted PC. Anyone who can reach the loopback preview
can select a synthetic Owner and download the image. Never tunnel it or share
private screenshots. [Terrain import, storage and bounds](ncam-api/TERRAIN.md).

## Walkthrough

1. On the real welcome screen choose **Owner** and **Connect locally**.
   Review the six members, filter the directory, approve Birchwood and
   change their module permissions. No real Discord sign-in occurs.
2. Use the sidebar to open **Market Exchange**. Use the menu button to
   collapse it on desktop or open it on mobile. Test the four charts, commodity table, trends
   and calculator. Check the connection indicator for the selected data source.
   Refresh checks read that same snapshot until restart.
3. Open **Plot Editor**. Right-drag across free chunks, then Shift +
   right-drag to erase. On touch choose **Draft shape** and **Paint** or
   **Erase**. Use **Create property**, name it, choose a classification and
   save. Reload, select the property and open **Tools** to edit or delete.
   Saved properties survive account switches and reloads; use `--state-dir` for persistence across launcher restarts.
   Without terrain the editor works on the grid. [Controls and migration](ncam-api/NCPA.md).
4. Sign out and choose **EmberQuill** to see all three member cards.
   Choose **CopperFox** for Market and Plot only. Grant CopperFox Trading
   access as Owner, then sign in again to see the new middle card.
5. Members can open the account dropdown using their username in the upper
   right. Press Escape to close it. Sign out to switch accounts. Use a private browser window with the same
   local URL to test a different user alongside the owner. Grant changes
   invalidate the affected member's session. Sign in again to see updates.

| Synthetic account | Starting access |
| --- | --- |
| Owner | Administration and all modules |
| CopperFox | Market Viewer, Plot Editor |
| EmberQuill | Viewer in all modules |
| AsterVale | Market Editor, Trading Viewer |
| JuniperSky | Trading Editor, Plot Viewer |
| Birchwood and FlintRiver | Pending |
| New member | Registration. Use a fictional Minecraft username |

Trading Company displays a permission-protected Coming Soon page. No local changes are sent to any
service. The test process uses the Worker router, synthetic OAuth responses,
synthetic secrets, isolated disk-backed SQLite and a private local tile directory. Server fetches are intercepted
and unknown destinations are rejected. Only the local welcome page gets the
account selector and local sign-in handler. For plain HTTP loopback the
adapter translates session cookies to a random local HttpOnly cookie.
Anyone on this machine with access to the preview can choose Owner.
Do not expose it through a tunnel, deploy it or enter real data.

### Checking Market Exchange

After opening Market Exchange, look for `NCME preview page 200` and
`NCME preview snapshot 200` in the launcher terminal. The first confirms
the browser requested the authorized workspace. The second confirms the
market script requested data. Failed asset requests also print a status.
If navigation fails, report just these status lines, your browser and
the address bar path. Never share cookies, headers or page source.

### Residents

Use Owner or CopperFox to select a private property and choose **Manage residents**.
Add fictional usernames such as River_01 and Birch, then remove them individually.
Check **Ownership history** as EmberQuill. The local preview gives each synthetic
session a separate simulated client rate budget. Records last until shutdown by default, or persist with the explicit external state directory.

### Synthetic Herald and multi-collector rehearsal

Run `py -3 -B .\preview.py` from the extracted archive (or
`python3 -B preview.py` on Linux/macOS). Choose Owner, open Administration →
New Constance Herald. The preview is loopback-only, uses synthetic credentials
and isolated SQLite, and resets on shutdown by default.

- Register a named synthetic collector. Copy/close its one-time credential;
  rotate, disable/enable or revoke it. Refresh cannot reveal an existing key.
- Stage collector A / B to see the newest collector and age without changing
  properties. Duplicate is idempotent; conflicting or older observations
  return 409, incomplete returns 400, revoked token returns 401. Concurrent
  captures produce a consistent latest observation.
- Enable synchronization locally, then Simulate next scheduled slot. Repeat
  scheduled slot does not process a second observation. The simulated slot
  labels advance independently of real time only in this test adapter.
- For resident safeguards create two Private parcels, one with Test_River and
  Test_Oak, one with Test_River alone. Full roster establishes baseline.
  Omit Test_River once to see pending assignments; Full roster cancels them.
  Omit twice on different simulated slots to remove the missing resident,
  leaving the shared parcel occupied and final empty private parcel locked
  pending manual Reclaim. Inspect history. Population drop is quarantined;
  reject or review a fresh eligible candidate.
- Switch to a non-owner preview account: no Herald collector management is
  accessible. The scenario adapter itself also requires an owner session.

All local scenario requests are synthetic and use the actual staged receiver
and reconciliation transaction. They do not contact Settlers, Dynmap, Atlas,
Discord or the production NCAM endpoint. Restart without a persistent state directory to reset demo credentials,
rate counters and slot history. After revoking fixture A, restart to reuse it.

## Step 35.4 — Private persistent terrain

See [TERRAIN.md](ncam-api/TERRAIN.md) for the Owner import workflow, synthetic maps,
regional expansion, rollback, working-region authorization and private storage limits.
The preview starts with the grid and supports generating synthetic terrain directly
from NCPE → Manage terrain. Use optional `--state-dir` outside the repository
to retain the isolated preview DB and tile store across restarts. The original
external `--terrain` option still seeds the 816 × 816 map. No actual terrain
is included in the repository or preview download.

For a persistent New Constance rehearsal, extract the preview ZIP and run
from its root in PowerShell. Use your existing private state directory if
you already have one. Back it up while the preview is stopped.

```powershell
py -3 -B .\preview.py --state-dir "$HOME\NCAM-preview-state" --terrain "$HOME\Downloads\2026-12-27_18.17.25_x-2624_z14048.zip"
```

As Owner, use **Manage terrain** to stage and explicitly activate an expansion.
Home fits connected terrain. Navigate to a distant settlement to fit it separately.
Restore the dated 816 × 816 version to recover the original view. **Show grid only**
intentionally hides imagery. To reimport, select the PNG, check X -2624 and Z 14048,
confirm staging, wait for the tile count to complete and click **Activate**.
Stop with Ctrl+C and restart with the same `--state-dir` to verify persistence.
Supplying the original again can repair missing matching seed tiles.
