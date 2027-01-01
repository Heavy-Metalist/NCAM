# NCAM · New Constance Architects Matrix

[Run the interactive NCAM preview locally on Windows](LOCAL_PREVIEW.md)

NCAM is the parent platform. **NCME (New Constance Market Exchange)** is
the market module. The authenticated NCAM proxy and the
[Discord application](discord-worker/README.md) already read the same
public aggregate at `https://heavy-metalist.github.io/NCAM/data/market.json`.
Pages must stay enabled. NCAM packages its own protected UI from the
shared sources. The old NCME repository redirects to this repository.
The old /NCME/ Pages paths returned 404 during review.

## Market prices and freshness

The public NCME v2 snapshot uses completed trades in both directions. Each
payment is a total in gold nuggets. For the [Settlers market](https://wiki.settlers-mc.org/market.html)
sales average, weight each unit price by the item count, divide the sum by
total volume, then multiply by 64. The engine mirrors the official JavaScript
operation order in source order for coin-boundary parity. Turnover sums
actual payments. Daily history includes VWAP, observed low and high per 64,
quantity, transaction count and turnover. Empty periods have null sales
prices. Charts, turnover, volumes, changes and rankings use trades exclusively.

### Price Checker

All Commodities and the Trade Calculator follow the official
[Price Checker](https://wiki.settlers-mc.org/assets/market.js?v=d54d27acf9)
fair-price calculation across all regions. Both start on Buy and 30D.
They support 7D, 30D, 90D and All available trades, plus NCME's 1D.
The selected window applies only to trades. If completed sales exist,
both directions use their VWAP. Otherwise use the following snapshot prices.

| Customer direction | Eligible shops | Contribution per open shop |
| --- | --- | --- |
| Buy | Selling | Lowest asking price per item |
| Sell | Buying | Highest purchase offer per item |

Divide each bundle payment by its item count before selecting the best
price. Average those per-shop prices with equal weight. Only the exact
state `open` qualifies, regardless of inventory or desired quantity.
No eligible price on the selected side means N/A. A Buy only or Sell only
label points to the other direction. Listings never supply percentage changes.
This is a fair-price estimate, without a specific shop or bundle recommendation.

Only the optional v2 field `listing_averages` contains current listing data,
keyed by public commodity ID with optional numeric `ask` and `bid` in GN per
item. An average may reflect one contributor. No shop records, locations,
names, individual bundles or contributor counts are exported. The snapshot
time also applies to listings. A listing-only change triggers publication
when synchronization runs.

- 1D includes today since 00:00 UTC. 7D and 30D include today and the
  previous six or 29 UTC dates, up to the source generation time.
- The primary item quote and both clients default to 30D. Each period
  has its own unit and stack quote in `period_valuations`. Changes compare
  the preceding equal-length UTC window. If the feed starts too late or
  either price is absent, price change is unavailable.
- The overview activity totals, every `_7d` metric and all ranking quotes
  remain seven-day figures. Percentage rankings require five trades in
  each week. The four initial charts use seven-day transaction counts.
- Compact payments omit zero units. One Gold Block (GB) equals 9 Gold
  Ingots (GI), 81 Gold Nuggets (GN) or 729 Gold Coins (GC). Payable amounts
  use `Math.max(1, Math.ceil(unitPrice * quantity * 9))` for positive quotes
  and quantities. Only the final payment rounds. Price sorting, percentages,
  charts and calculator inputs use numeric values before display rounding.
  The optional nuggets-only payment rounds the payable coin count up to a
  multiple of nine.

The website reads only the published snapshot on load and every five minutes
while visible. A restored or newly visible page checks immediately if overdue.
The source time and age describe the published observation. The next local
check time does not promise a new publication. Failed checks preserve the last
valid data in memory. Discord reads Pages for each market view.

## Compatible release order

1. After independent approval, merge and wait for both main checks.
   Follow the [public Worker update](ncam-api/OPERATOR.md#qol-update-on-an-already-public-installation)
   for the application and migration. No Discord deployment or secret change.
2. Keep the relocation variable unset. Verify a manual **NCME Market
   Synchronization** run on main. Check a direct 200 from the aggregate,
   matching published generation time, NCAM charts, icons, search, price
   history and calculator, plus a private Discord price/chart request.
3. After automated collection approval set the Actions repository variable
   `NCME_AUTO_SYNC` to `true`. Verify scheduled publication. If a scheduled
   run fails, inspect the failure and dispatch manually for that slot.
4. Only after both readers are verified and retirement is explicitly
   approved, set `NCME_RELOCATE=true` under Actions variables. Dispatch
   on main with `force_deploy` selected. Check the NCAM sign-in link,
   JSON and both readers again. The only Pages files will be the relocation
   page and public aggregate including its historical series. No raw feed,
   bot credentials or private NCAM routes are published. To undo, unset
   the variable and force a reviewed manual publication. Both operations
   require a healthy validated feed. Keep the prior Pages deployment ID.
   Never delete the shared market sources or turn off Pages.

Run `python -m unittest discover -s tests -v` and
`node --test discord-worker/worker.test.mjs`. Serve the repository locally
with `python -m http.server --bind 127.0.0.1` and open
`/tests/browser.html` for mocked refresh and chart regressions.

## Commodity icons

The original pixel artwork in [items.svg](assets/items.svg) and its palette
are dedicated to the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
These are stylized representations, not official game textures.

In [items.js](assets/items.js), each row maps a sprite ID and hex color to
one or more market IDs separated by `|`. Bare IDs use the `minecraft:`
namespace. Use the full namespace for mods, for example `example:tin_ingot`.
Exact custom IDs such as `potion#apple cider` take priority over the base
item. Unknown IDs use a muted cube. Keep new sprite shapes within the
16 × 16 grid and use `currentColor` for their main fill.

## Market synchronization safeguards

### Timing and approval

One timezone-aware schedule runs at 00:00, 06:00, 12:00 and 18:00
Europe/Athens (EET/EEST). No slot falls in the repeated or skipped hour.
Only main runs. Manual dispatch stays available independently. A read-only
Actions query checks scheduled creation times and run IDs before any source
request. Only the first run per local six-hour slot is eligible, excluding
reruns. GitHub may delay, replace pending runs or miss schedules. A delayed
event is attributed to its creation slot. All builds and deployments share
one concurrency group. Unset `NCME_AUTO_SYNC` to pause future collection.
No Worker update, maintenance, Herald or Discord job is involved.

Each build replaces the aggregate from the entire available upstream
window. Never append an overlapping snapshot or collapse distinct trades
that share values. This retains the existing rolling history policy.

### Publication

After validation, compare the public export with the deployed JSON. Ignore
key order and generation time changes within the same UTC day. A new UTC
date moves the chart windows, so it triggers publication even on quiet days.
The displayed update time reflects the last published snapshot. For frontend
releases with unchanged market data, select `force_deploy` on manual dispatch.
This bypasses only the change check.

The Pages workflow runs `python -m unittest discover -s tests -v`
before downloading data. The runner compares the source with the currently
published NCME snapshot. The workflow takes the case-sensitive project path
from GitHub's `GITHUB_REPOSITORY` and restricts the host to
`heavy-metalist.github.io`. Both downloads require a direct HTTP 200.
A failed download, test, validation or build stops the job before Pages
upload. The dependent deployment job requires success.

For local runs, set `NCME_SOURCE` to the private Settlers v1 JSON path
(default `/tmp/market.json`). Set `NCME_PREVIOUS` to a copy of the deployed
public JSON to enable the same rollback and count checks as the workflow.
Run `python market_engine.py`. Keep both inputs outside the website.
Only the validated aggregate export replaces `data/market.json`.

A snapshot may be up to six hours old or five minutes ahead of UTC. Require
at least 10 items, 20 trades, 10 historical rows, a shop list and a completed trade
in the last seven UTC days. Reject a generation time older than the deployed
snapshot or a drop exceeding 80% in item, trade or seven-day trade counts.
These are feed health checks. A market reset or upstream format change
may require review. If the deployed baseline is unavailable, restore access
and retry the manual sync.

Only reviewed entries in `public_items.json` supply public names and exact
IDs. Add new commodities there after checking both fields for identifying
text. Other items remain distinct under neutral labels and deterministic
SHA-256-derived IDs. These IDs support matching across refreshes and are
not secret. Someone who already knows a candidate item ID can test a match.
For an already published placeholder, add the reviewed display name under its
**existing public ID** in `public_items.json`. Check the exact source identity
before approval. Do not copy unreviewed labels or infer names from the base
material. Distinct suffixes stay distinct. Add an exact icon mapping in
`assets/items.js` if the base icon is unsuitable. The next normal build uses
the approved label without rekeying history. Unidentified commodities remain
in full-market totals and history but are omitted from selectors, tables and
rankings. Existing snapshots may show shorter rankings until the next build.

Shop and player fields are discarded before valuation. Logs contain counts
and fixed diagnostics only. Daily aggregates can reflect a single sale.
