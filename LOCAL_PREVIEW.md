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
Press **Ctrl+C** to stop. Restarting creates a new database and resets all
changes. A Node SQLite experimental warning on some releases is expected.

## Optional published market data

```powershell
py -3 -B .\preview.py --live-market
py -3 -B .\preview.py --live-market --terrain "$HOME\Downloads\2026-12-27_18.17.25_x-2624_z14048.zip"
```

**Synthetic preview** is the offline default. **Live · published snapshot** means the launcher downloaded the existing aggregate export once from https://heavy-metalist.github.io/NCAM/data/market.json. GitHub Pages receives that HTTPS request. No Settlers or Discord requests are made. The timestamp shows the actual age of the published data. The five-minute browser checks read the same temporary local copy. Restart to retrieve another snapshot.

The launcher rejects redirects, oversized or invalid responses and stops on download failure. Retry or omit the flag for fixtures. Both modes use synthetic sign-in, a local in-memory database and the same protected market interface. CI never needs the live feed.

## Private Caeldun terrain

Keep the original Xaero ZIP or PNG outside this checkout. From the extracted
NCAM project, run this instead of the plain launcher if the ZIP is in Downloads.

```powershell
py -3 -B .\preview.py --terrain "$HOME\Downloads\2026-12-27_18.17.25_x-2624_z14048.zip"
```

Choose **Owner** or **CopperFox** and open **Plot Editor**. Use
**EmberQuill** for read-only inspection. The terrain is local to this run.
Keep the preview on a trusted PC. Anyone who can reach the loopback preview
can select a synthetic Owner and download the image. Never tunnel it or share
private screenshots. [Terrain replacement and bounds](ncam-api/NCPA.md).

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
   Saved properties survive account switches until you stop the launcher.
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
random per-run secrets and SQLite in memory. Server fetches are intercepted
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
session a separate simulated client rate budget. Records last until shutdown.

### Synthetic Herald rehearsal

Run `py -3 -B .\preview.py` from the extracted archive with the prerequisites
above. As Owner create two Private parcels, one with Test_River and
Test_Oak, one with Test_River alone. Return to Administration, expand New
Constance Herald and enable synchronization. Wait for status after each click.

* Full roster establishes the baseline. Omit Test_River once to see two pending
  assignments. Full roster cancels them.
* Omit Test_River twice more. Reopen Plot Editor to see Test_Oak still assigned
  and the second parcel awaiting manual reclamation. Inspect history and click Reclaim. Its label changes to Open immediately.
* Population drop opens owner review. Reject or approve it. Incomplete increments
  validation failures without advancing departures.

The preview signs synthetic requests locally with an ephemeral key. The scenario
controls exist only in the local adapter. No Herald or Settlers request is made.
