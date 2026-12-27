# New Constance Plot Arrangement

## Phase 6 scope

Open **Plot Arrangement** from the NCAM workspace. Drag to pan, use the
wheel or +/− to zoom, and use the crosshair button to reset the camera.
Tap a chunk to inspect it. With the canvas focused, use the arrow keys
to move by one chunk and Enter to select the centre. Inspecting and
drafting are separate modes. Switching modes clears the local selection.

The NCAM Worker checks the session and the NCPA Viewer capability on
every request for the document and its four dependencies under `/plots/`.
The owner and NCPA Editors can also start **Draft shape**. This checks
`POST /api/modules/ncpa/edit-check` with the session CSRF token before
enabling multi-selection. Tap again to remove a cell. All geometry is
temporary browser memory. A revoked session cannot fetch fresh resources
or reauthorize a draft. An already open canvas can still display and
manipulate local synthetic data. There is no property write endpoint.
Do not treat the browser or a successful earlier check as write authority.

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
  proposed today. NCPA makes no Atlas requests and keeps NCAM's CSP intact.
- Before a live adapter, obtain explicit authorization from the relevant
  operators for the specific terrain and territory sources, attribution,
  audience, caching, refresh limits and withdrawal. Verify projection and
  zoom against control points, data freshness, guild identity and boundary
  provenance. Prefer an approved versioned export or documented read-only
  interface. Do not scrape, mirror, proxy around restrictions or forward
  NCAM credentials. Retain the labelled fixture when authorization is absent.

## Geometry and future data model

The original synthetic terrain SVG spans chunk X −24 to 24 and Z −18 to 18.
One drawing unit is 16 blocks. The camera works in blocks and converts
pointer offsets in CSS pixels before rounding down. Chunk −1 covers blocks
−16 through −1. The grid, sample overlays and selection share that transform.
The draft is a set of unique integer chunk pairs. Only edges with no adjacent
selected cell are drawn, preserving holes, islands and concave corners.
The sample zones are illustration layers, never ownership assertions.

Future implementation plan, with no schema changes in this phase:

1. Separate a versioned terrain provider and independently sourced territory
   masks from municipal parcel records. Key each parcel by stable ID and
   world, with display name, approved colour, category and revision. Store
   membership by integer chunk coordinates. Enforce unique occupancy per
   world and validate bounds, overlap and territory policy on the server.
2. Reference assignments by stable internal member key, with the Minecraft
   username resolved for authorized readers. Keep dated assignment events
   and actor/reason metadata under an approved retention policy. Require a
   fresh server-side Editor check and atomic revision check for every change.
3. Only introduce Herald after permission and identity mapping review.
   A verified current roster can mark departures. Failed or incomplete syncs
   must leave membership unknown. Derive an orange **Ex-username** label
   with a textual former-member status from confirmed departure, without
   changing the saved username, grants or property ownership.
4. Require explicit authorized reclamation and reassignment with confirmation,
   a reason and a history event. Never release plots automatically on departure.

## Local review

Run `PLOT_SCREENSHOTS=1 python3 tests/browser_ci.py` from the repository root
using Node 24, Python and Chrome. The loopback harness uses synthetic accounts,
the real Worker router and local fixtures. No production sign-in is needed.
See the [desktop](screenshots/plots-1280.png) and [mobile](screenshots/plots-360.png) captures.
