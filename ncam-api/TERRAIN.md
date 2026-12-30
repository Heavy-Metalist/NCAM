# NCPE persistent terrain — Step 35.4 (review only)

No bucket, remote migration, upload, deployment or Herald activation is
performed by this change. Terrain is exclusively operator-supplied. Never
fetch or mirror Settlers, Dynmap or Atlas terrain, commit an actual export,
or place tiles under public assets.

## Coordinate contract

Caeldun, north up: X increases east, Z south. Coordinates are absolute signed
Minecraft block coordinates. Every source pixel at native resolution is one
block. A source rectangle is half-open `[x,x+width) × [z,z+height)`;
northwest inclusive, southeast exclusive. Current New Constance home is
X -2624, Z 14048, 816 × 816 blocks (51 × 51 chunks). Existing parcels use
absolute chunk pairs, with mathematical floor for negative block coordinates.
Migration 0009 does not modify any property, occupancy, resident, history,
archive, residence sequence, reclamation or Herald table. It seeds exactly
the old editable region, even if terrain storage is disabled or empty.

Each region has its own immutable local 256-pixel tile grid anchored to
its absolute northwest coordinate. For level L (0–7), a tile spans
256 × 2^L blocks along each axis (clipped at the region edge), encoded as
at most 256 × 256 pixels. The native level is lossless at one pixel/block;
coarser levels use nearest-neighbor sampling. Non-chunk-aligned terrain
origins and partial edge tiles are supported. Region placement is absolute;
expansion, overlay, rollback and changing camera do not translate parcel keys.
Home fits New Constance and all active imports connected to it by overlap
or a shared edge. A disconnected settlement does not shrink the city.
The region dropdown fits the chosen rectangle independently. The zoom floor
uses the smaller of viewport width / region width and viewport height / region
height, capped at the existing maximum zoom. Activation, restoration and resize
recompute this fit. Working boundaries are independent of the camera.

## Storage and atomic publication

D1 stores bounded region geometry, per-tile content digest/byte count/ready
receipt, immutable version manifests (ordered regional overlays), current
version and revision, and separate working-region geometry. R2 holds only PNG
tile bytes with internal keys
`caeldun/v1/<random-region-id>/<level>/<tx>/<tz>/<sha256>.png`.
No object URLs, bucket listing or R2 credentials reach the browser.

A new import stages over the current version without altering it. Every
tile dimension is derived server-side, PNG structure/CRC and bounded zlib
scanline length/filter bytes are verified, and its content hash is reserved
atomically before uploading to R2. Identical retries are idempotent;
a conflicting hash for a reserved position is rejected. Only ready receipts
count. Activation checks the complete expected tile count, exact base
revision, active Owner session and regional cap in one D1 INSERT with
transactional pointer update trigger. Two competing stages from the same
base cannot both activate. If a session ends during upload, an unfinished
reservation is not published. Abandon failed stages; retry identical bytes
within an active stage or start another after abandoning it. The browser
does not persist private files or credentials for cross-reload resume.
No auto-activation; failed or interrupted uploads leave active terrain intact.

Versions list the immutable region layers; a replacement is a new top
overlay restricted to the exact supplied rectangle. Existing pixels outside
that rectangle remain visible without copying the map. PNGs are drawn in
version order at absolute coordinates. New imports retain alpha, so transparent
holes show earlier imagery or the neutral background. A failed tile read
still falls back to the grid. Already flattened historical tiles retain their
stored pixels. Reimport the source if its original transparency is needed. Restoring
a prior version switches the active pointer with optimistic revision
checking; versions and property data remain intact. Abandoned and historical
objects stay private; only regions in the current active version are
readable through the normal tile API. An already-loaded browser image
cannot be remotely erased, but subsequent reads are reauthorized.

Coverage and authorization are distinct. Owner may add a new chunk-aligned
working rectangle, using an independent working revision. It never removes
or shrinks existing regions. A terrain import even over the entire world
does not grant property creation/editing outside authorized working regions.
Both frontend drawing and backend property validation use those regions.
All existing ownership and archival safeguards still apply. The property
body limit remains 64 KiB; the independent per-property chunk cap is 4,096
(rather than a terrain-size-derived cap).

## Owner import workflow

Open NCPE → Map layers → Manage terrain (Owner only).
1. Choose a PNG or ZIP with exactly one regular flat PNG entry. A filename
   ending `_x<X>_z<Z>.png` supplies proposed northwest coordinates; verify
   them or enter coordinates manually. The local browser validates signatures,
   dimensions, CRC, bounded compressed/decompressed size and archive structure
   before decoding. No original source is uploaded.
2. Review the small north-up image preview, NW/SE-exclusive coordinates,
   dimensions and tile count. Confirm and stage. The browser preprocesses
   one region at a time into small PNGs, sending serial bounded requests
   authenticated by the existing Owner session + same-origin CSRF checks.
   Progress is shown. Select **Activate** only after all tiles are ready.
3. For an overlapping update, supply just the changed rectangle, confirmed
   at its true absolute coordinates. To expand, import another regional
   export (overlap is safe) or a larger individual map. For distant settlements,
   use a separate region. There is no need to stitch a giant PNG.
4. To change pixel versions, use Restore in history; to authorize additional
   property editing, separately enter a chunk-aligned working rectangle and
   confirm. This authorization is additive and survives terrain rollback.

The source PNG/ZIP limit is 32 MiB, each dimension ≤4,096 blocks and
≤16,777,216 pixels. PNG accepts noninterlaced 8-bit RGB/RGBA/gray/gray-alpha
and standard indexed/low-bit grayscale, with bounded fixed-size metadata;
animated, interlaced, 16-bit and compressed metadata variants are rejected
rather than fed to an unconstrained decoder. Re-export unsupported inputs
as ordinary RGB PNG. ZIP supports one flat regular PNG, stored or deflate,
no ZIP64, encryption, data descriptors, paths, archive comments or multiple
entries. Extract unsupported archives locally with a trusted archive utility
and import the PNG; never extract browser-supplied paths on a server.
The preview source allocation may reach about 64 MiB decoded for a 4096²
region plus bounded compressed data and browser decoder overhead. Use
smaller regions on low-memory devices. No world-size canvas or download.

## Practical sizes and resource estimates

| Region | Native tiles (edge tiles included) | All 8 levels |
| --- | ---: | ---: |
| 816 × 816 (51 chunks) | 16 | 26 |
| 1600 × 1600 (100 chunks) | 49 | 74 |
| 4096 × 4096 (256 chunks) | 256 | 344 |

At most 300,000 bytes per encoded tile; actual PNG sizes depend on source.
For a rough 40 KiB average tile, these are ~1.1 MiB, ~2.9 MiB and ~13.4 MiB
per imported region, respectively. Worst-case caps ~7.8 MB, 22.2 MB and
103.2 MB. Uncompressed pixel pyramid overhead at full coverage is roughly
one third above native raster (small edge/upper levels add overhead).
The browser cache retains at most 96 decoded tiles (~24 MiB max for RGBA
pixels, plus decoder overhead), at most 4 parallel tile requests, and
selects a resolution based on camera scale. It prioritizes newest and
visible tiles; extremely dense overlaps may display grid until zoomed in
or recentered. No world-size grid iteration.

Safety bounds: up to 256 total import registrations (including abandoned),
4 concurrent staging records, 128 active layers per version, 64 editable
working regions (each dimension ≤65,536 blocks, chunk-aligned), world
coordinates within ±30,000,000 blocks, 512 tile receipts per import
(actual max 344). The hard total receipt upper bound is 131,072, actual
maximum by source geometry 88,064; worst-case retained payload about 26.4 GB
at the actual maximum. History shares tile sets rather than duplicating
them. The private read/write tile rate limit is 1,200/minute aggregate,
360/minute/source; metadata 240/90. Imports use serial requests, bounded
timeouts and up to three attempts for transient tile failures; excessive
requests may temporarily show grid. No background prefetch, no external
terrain requests. Provider billing/CPU/D1 limits still apply; measure
typical compressed storage, R2 operation counts and D1 queries before
production. The absolute theoretical Minecraft world is not supported
within these review caps; progressively larger coverage is possible by
adding regions, with reviewed capacity increases/compaction if needed.
There is intentionally no automatic R2 garbage collection. Failed/unpublished
receipts and previous versions consume capacity; review safe retention,
backup and reference-aware cleanup separately before raising caps. No
silent deletion or loss of rollback history.

## Private API and deployment (future, separate authorization)

- `GET /api/ncpa/terrain`: authenticated NCPE Viewer or Editor, world,
  active revision, working revision, ordered active region metadata.
- `GET /api/ncpa/terrain/tile/<region>/<level>/<tx>/<tz>`: authenticated
  NCPE Viewer or Editor, current-active tiles only, no-store PNG; no query.
- `GET /api/ncpa/terrain/admin`: Owner, bounded versions/stages/working list.
- `POST /api/ncpa/terrain/admin`: Owner plus existing same-origin/CSRF
  authentication. JSON exact action-specific fields:
  start/expand `{action,revision,x,z,width,height}` (expand uses working
  revision); activate/rollback/abandon `{action,id,revision}`.
- `POST /api/ncpa/terrain/tile/<region>/<level>/<tx>/<tz>`: Owner with
  same-origin/CSRF, raw image/png ≤300,000 bytes. No user-defined object key.
  400 invalid, 401/403 auth, 404 missing/nonactive read, 409 conflict/stale
  stage, 413 oversized, 415 wrong content type, 429 limited, 503 disabled
  or unavailable. Responses and tiles no-store, same-origin.

Future rollout: review/merge independently; backup and verify D1 restore
and property row invariants; rehearse 0009 locally. Review private R2
location/jurisdiction, bucket access, Worker permissions, capacity, retention,
operator consent and backup/recovery. Create a private R2 bucket only after
explicit authorization; turn off r2.dev public access and custom public
domains. Configure Worker binding `TERRAIN` via a private deployment config:

```toml
[[r2_buckets]]
binding = "TERRAIN"
bucket_name = "<existing-private-bucket>"
```

Actual name is not committed. Keep `NCPE_TERRAIN_ENABLED = "false"` until
migration and binding separately reviewed; set exactly "true" only to enable
storage. The example configuration is closed, no real bucket, no Herald
changes. Missing binding or disabled flag shows grid with existing
properties/working regions. The R2 binding, rather than Cloudflare admin
credentials, is the only object access route. Review:
[Cloudflare R2 Worker API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/).
Use local Wrangler migration and deploy dry-run only during this review.
Do not apply remote migrations or deploy. For rollback, disable terrain
storage (grid with existing properties), or restore an eligible older version
through Owner controls. Preserve D1 metadata and R2 objects together; do
not remove the additive working-region migration on rollback.

## Pilot camera coverage

Production builds omit the preview adapter's 100 × 100 camera preset. The
region menu uses the connected overview, active imagery and working rectangles.
To offer the same view in a future release, add one named camera extent to
the protected plot page's existing terrain-region data-extents list with a
unique ID, X -3024, Z 13648 and width and height 1600. Keep the synthetic
preview presets local. The selector already deduplicates matching rectangles
and fits the camera independently of rendering and edit authorization.

Do not use the Owner expansion action to provide a camera preset. That action
persists working regions. A camera-only release should verify that the grid
outside existing working regions is visible, the editor and server still
reject out-of-bounds edits, and changing views leaves the working revision,
active layers, rollback versions and property coordinates unchanged.

## Interactive preview

Run Node.js 24 and Python 3, then `py -3 -B preview.py` (Windows) or
`python3 -B preview.py`. In the local preview open NCPE → Map layers →
Navigate to region. Choose **Expanded · 100 × 100 chunks** to fit 1,600 × 1,600
blocks from X -3024, Z 13648. The original 816 × 816 footprint at X -2624,
Z 14048 stays at its world coordinates. Unmapped space is neutral with a
toggleable chunk grid. Choose the 51 × 51 view to return to the original footprint.
Distant views fit independently. These local presets only change the camera.
They do not register layers, create tiles, persist edits or grant working regions.
For actual imagery use Owner → Manage terrain and explicitly stage and activate
the PNG. A previously activated synthetic image remains an immutable version.
Restore a pre-demo version to remove that overlay from view.
No external game or Cloudflare requests. The preview disk-backed
bucket and SQLite DB are local and isolated. By default all state is removed
on shutdown; to keep test data across restarts supply `--state-dir` pointing
to a dedicated private directory outside the extracted repository
(e.g. `--state-dir C:\\Users\\YourName\\NCAM-preview-state`).
Keep this directory private; it stores synthetic accounts, properties,
version metadata and private tile bytes. Delete it after rehearsal if
desired; never commit or distribute it. Never use actual guildmember data.

Existing `--terrain <external PNG or single-image ZIP>` remains compatible
for the original 816×816 chunk-aligned New Constance export with its original
coordinate suffix. It seeds the tiled local store on an empty version.
Use the Owner import UI for expanded/nonaligned region exports instead.
The old preview-only full image compatibility response is not used by the
new renderer. No operator data is included in the interactive preview ZIP.

Tests use only synthetic PNGs/ZIPs and local D1/R2 adapters. Dedicated
terrain tests exercise geometry, format/signature bounds, permissions,
partial edge tiles, failed upload/retry, overlap preservation, distinct
regions, concurrent activation, rollback and unchanged property, resident
and sequence/history data. Browser CI also exercises actual Owner import
controls and the existing desktop/mobile NCPE regressions. Real Cloudflare
R2 persistence and account-specific throughput remain rollout verification.
