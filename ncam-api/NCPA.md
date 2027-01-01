# New Constance Plot Editor

## Step 34 · New Constance Municipality, Tirwenn

Open **Plot Editor**. The map uses Caeldun world coordinates. The export
is a working extent and makes no claim about municipal jurisdiction.

| Task | Mouse | Touch or keyboard |
| --- | --- | --- |
| Inspect | Left-click | Tap or use arrows and Enter on the map |
| Move | Left-drag, wheel zoom | Drag in Inspect, pinch, or use Tools zoom, arrows, +/− and reset |
| Open actions | Right-click | Tap a chunk then Tools, or Shift+F10 at the centre |
| Draft | Right-drag across free chunks | Edit Claim → Paint, or arrows and Enter to toggle |
| Erase | Shift + right-drag | Erase, or Enter on a selected cell |
| History | Undo and Redo | Ctrl+Z and Ctrl+Y |
| Dismiss | Click outside a menu | Escape closes the menu or cancels a draft |

Use menu arrows, Home, End and Enter to choose an action. Paint and Erase
toggle off to resume panning. A continuous stroke is one operation, with
up to 60 draft steps. **Edit boundaries** starts in Paint with the saved shape.
Inspect or a property search result pauses the draft. **Edit Claim** restores
the geometry and undo/redo stacks and selects Paint. Refresh ticks and the
fullscreen toggle preserve manual tool choices. In fullscreen, **Inspector**
opens the tools and directories. Use the same corner icon to exit. Pinching
cancels the in-progress stroke. Tap the active brush again to pan. Cancel or a page reload discards the draft.
**Create property** saves the name, classification and absolute chunks.
Select a saved parcel and open Tools to edit details or boundaries or to
confirm deletion. Property fills default to 35%. Opacity affects only fills.
Labels stay inside solid parcels and wrap at spaces only. The renderer tries
the full label, then the name, then the type, and hides only when none fits.
Inspection always shows the full stored name when present.

Public land can be created or renamed with an empty name. Find unnamed
parcels by Public land or ID. Results show a chunk coordinate and the map
shows only the type. Save a name before conversion to Private. Other land
types still require a name. Migration 0014 replaces only the name column
because 0002 enforced a one-character minimum. It copies names exactly,
reinstalls affected triggers in the same migration and guards non-public
names on insert and update. Rebuilding the table could cascade to children.
Follow the [fenced update](OPERATOR.md#qol-update-on-an-already-public-installation).
Do not roll old name validation back over unnamed parcels without review.

 Unclassified land is the absence of
a property. New plots default to **Private**. Edits retain their current type.
For private creation or conversion, select residents for an occupied plot
(#BF6666) or choose **Open — Vacant property** for an empty orange plot
(#E87924). Conversion keeps the name. Existing private plots still require
individual removal or review decisions to release ownership.

**Find property** searches saved names and assigned usernames, ignoring case.
Results centre inspection on a real chunk, including for irregular parcels.
Owners and Editors can switch to **Available vacancies** (no residents,
holds or pending decisions) or **Guildmember claims** (the accepted roster,
including zero claims). **Guild & ownership** counts occupied and vacant
private plots, unassigned members and distinct properties pending review.
A reviewed parcel remains occupied until all residents are removed. A vacant
parcel on hold counts as vacant but is unavailable. The map legend explains the
colours and review marker. Directory searches and selections stay local.
Shift + right-drag without a selection
does nothing. No automatic reclassification or reclamation occurs. Landmarks include churches, parks, monuments and
cultural sites. Use fictional names and no personal information in previews.

### Storage, authorization and rollout

The disposable SQLite preview applies all migrations at startup. Saved
properties persist across reloads and users until the launcher stops.
CI uses generated images and synthetic properties. Keep private maps and
screenshots off GitHub.

Review [0002_properties.sql](migrations/0002_properties.sql) and [0003_private_reclamation.sql](migrations/0003_private_reclamation.sql)
and [0004_residents.sql](migrations/0004_residents.sql) in order after 0001. Existing properties start without a reclamation hold.
Rehearse on an isolated local database with the existing Wrangler setup:

```sh
wrangler d1 migrations apply ncam-db --local --config wrangler.example.toml
```

For a future separately approved release, verify a recovery point, apply the
additive migrations before the Worker, then verify read and write access with
test roles. Roll back the Worker and assets together if necessary. Leave the
new tables intact to preserve saved data. No production migration is part of
this step.

The Worker checks Viewer access on the assets and GET /api/ncpa/properties.
POST requires the live Editor capability or owner access, same origin and
CSRF. Only this endpoint accepts up to 64 KiB. Assignment events record a server-derived actor reference. No custom colour is stored. Only private land accepts a boolean occupied flag.
Private creation and conversion require either `occupied:true` with distinct
residents or `occupied:false` without `name` or `residents`. Ordinary edits preserve occupancy. Names are limited to 64 characters and may include underscores, forward
slashes, apostrophes and semicolons. Use at least one letter or number.
Outer whitespace, control characters and markup are rejected.
World is server-selected. Each write rechecks the live session in SQL.
A property has an opaque ID and an increasing revision. Updates and deletes
require the exact revision. SQLite triggers maintain a unique world/X/Z
occupancy index from the chunk pairs in the same statement. Overlap or a
stale revision returns 409. Reload to review the latest state before retrying.
Changes from another tab are visible after reload or the next successful save.
Revoked clients cannot re-fetch or save. An open tab may still show old data.

## Settlers Atlas review

Source reviewed: [the public New Constance guild page](https://settlers-atlas.pages.dev/guild/NewConstance),
its response headers and its included map code. No tile, live feed,
membership, territory API or authenticated requests were made. The findings
below describe references in the page, without verifying service availability
or importing any guild records.

- The viewer references Caeldun flat and isometric Dynmap JPEG tiles,
  a stitched 16-block-per-pixel overview and vector chart and smooth
  terrain layers. Its flat renderer describes 128-pixel tiles covering
  32 × 2^N blocks per side, grouped by signed tile indexes. X increases
  east, Z south. Its base tile origin uses X = 32 tx and Z = −32 ty − 32.
  This differs from a standard web mapping tile scheme. The isometric
  projection rotates the plane and depends on height, with sea level at
  Y = 63. It cannot provide unambiguous ground picking without a height model.
- Territory code maps blocks to chunks by flooring each coordinate divided
  by 16 and expands runs of (chunk Z, starting chunk X, length). The page
  distinguishes player-drawn, admin-reviewed territories from server claims.
  Neither a verified current New Constance boundary nor a municipal cadastre
  was established.
- The response specified `frame-ancestors 'self'`, excluding an NCAM iframe.
  The page's wildcard CORS header says nothing about resource-specific
  policies or permission to collect, cache or redistribute tiles. No reusable
  licence or approved integration contract was identified in the page.
  Ordinary navigation to the original public page is the only option
  proposed today. NCPE makes no Atlas requests and keeps NCAM's CSP intact.
- Before a live adapter, obtain explicit authorization from the relevant
  operators for the specific terrain and territory sources, attribution,
  audience, caching, refresh limits and withdrawal. Verify projection and
  zoom against control points, data freshness, guild identity and boundary
  provenance. Prefer an approved versioned export or documented read-only
  interface. Do not scrape, mirror, proxy around restrictions or forward
  NCAM credentials. Use the grid alone when an authorized export is absent.

## Geometry and persistent terrain

The [terrain implementation](TERRAIN.md) stores independent, private regional
tile pyramids in R2 and bounded metadata in D1. The original New Constance
home remains:

| Corner | Inclusive block X, Z | Chunk X, Z |
| --- | --- | --- |
| NW | −2624, 14048 | −164, 878 |
| NE | −1809, 14048 | −114, 878 |
| SW | −2624, 14863 | −164, 928 |
| SE | −1809, 14863 | −114, 928 |

North is up. Add pixel column to X and row to Z. One native pixel equals one
block. The home rectangle covers 816 × 816 blocks or 51 × 51 chunks (2,601);
camera centre (−2216, 14456). East/south exclusive boundaries are −1808 and
14864. Floor absolute block coordinates divided by 16, including negatives.
Drafts remain sets of absolute chunk pairs. Terrain version changes never
translate properties or change ownership. New coverage does not expand
editing permission: the separate working-region registry begins with exactly
this rectangle. Only Owner may add aligned working regions.

### Replacement, expansion and rollback

Use the NCPE Owner terrain manager, not edits to `terrain.js`. Choose a
private Xaero PNG or single-image ZIP, confirm northwest coordinates and
dimensions, stage the bounded local tiles and explicitly activate. Update
only a changed rectangle, add distant regional exports, or restore a previous
version. See [TERRAIN.md](TERRAIN.md) for all supported formats, limits,
private R2 configuration and review procedures. Native map orientation and
scale must be independently verified against landmarks; no automatic
external terrain retrieval. No actual terrain exports are committed.
The [local launcher](../LOCAL_PREVIEW.md) continues to accept the original
external PNG/ZIP. Local region presets change only the camera, leaving imagery and working regions intact.

Future work outside this migration:

1. Keep any independently sourced territory masks separate from parcel records.
   Validate future territory policies server-side before accepting changes.
2. Apply [0004](migrations/0004_residents.sql) after 0003 before running the new API. Existing manual markers remain unchanged. Owners and Editors can open Manage residents on private parcels. Use individual Minecraft usernames, independent of NCAM accounts and property names. Identity matches exactly ignoring ASCII case. Removing the last resident manually leaves orange Vacant private land. Resolve all assignments before reclassification or deletion.
3. Viewers can inspect residents and open Ownership history. The guarded event insert also changes membership, occupancy and revision via triggers in one statement. Read historical events after deletion with the original ID at `GET /api/ncpa/history/{id}` using the same authenticated module request headers. Append `/{next}` for older pages. Determine retention before real use.
4. [Herald reconciliation](HERALD.md) is off by default. After 0012 the visible map refreshes every minute. Two confirmed absences flag the orange property with a blue ! for an Owner or Editor to review. Restore keeps the resident protected until a verified return. Remove ends only that assignment. The last manual removal frees the plot. Historical holds still require reclamation. Only the Owner and NCPE Editors can see the accepted roster and select unassigned residents. Viewers retain read-only property inspection and history. Manual Herald synchronization is Owner-only. Matching ignores ASCII case only. With 0013 a member may hold multiple properties. Empty resident searches show only unassigned members. Type any part of a name to include owners with their claim counts. Each parcel permits the same username only once. Confirmed departures open separate reviews on every affected parcel. If earlier roster spelling was superseded, its lowercase key is used until a fresh acceptance. Stale edits are rejected.

## Local review

Run `PLOT_SCREENSHOTS=1 python3 tests/browser_ci.py` from the repository root
using Node 24, Python and Chrome. The loopback harness uses synthetic accounts,
the real Worker router and local fixtures. No production sign-in is needed.
See the [desktop](screenshots/plots-1280.png) and [mobile](screenshots/plots-360.png) captures. They use a synthetic four-colour test image.

## Property Archive

Apply 0005_property_archive.sql after 0004. The inspector's **Property Archive** lists deleted parcels with retained events for all authorized NCPE roles. Choose a result to read its existing timeline. Search matches part of a name (ASCII case insensitive) or stable ID (case sensitive). Ten results per page. The read-only POST /api/ncpa/archive uses the session and CSRF header and keeps queries out of URLs.

The deletion trigger records only parcel metadata and captures renames after the last resident event. Earlier deletions use the last known event name. Backfilled entries follow last-event order because deletion times were not recorded. History remains separate. Include the index in any future retention cleanup.

### Map labels

Private uses the assigned Minecraft names on separate lines.
Beyond six names the label shows a count of the remainder. Select the property
for label priority and read the complete list in the inspector. Property names
remain independent of occupants. Manual final removal immediately shows **Open**.
For a legacy hold after a final Herald removal, the map retains the stored name until an Owner
or Editor clicks **Reclaim property**. This acts immediately without a confirmation
dialog. The orange label then changes to **Open**. Assigning a resident restores
the red fill and resident labels. The inspector continues to show the stored name.

### Creating a residence

Apply `0006_residence_sequence.sql` after 0005 before serving the updated Worker.
Enter a Minecraft username, use **Add resident** for additional occupants,
or explicitly select **Open — Vacant property**. The D1 batch allocates the
residence number and records only real assignments. Open creates no resident,
departure candidate or assignment history. The singleton counter advances on successful creation and survives
renaming and deletion. Keep it with the property database during recovery.
Each assignment advances the revision. Clients reload the committed parcel.

**Rename property** allows an ordinary custom name. Generated numbers are
reserved for the allocator. Later resident changes never rewrite that name.
Legacy parcels and existing reclassification controls remain available.
