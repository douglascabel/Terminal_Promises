# Terminal Promises

Terminal Promises is an interactive 3D digital art installation inspired by Eero Saarinen's TWA Flight Center and its Solari split-flap board. Its two boards track the world's governance commitments as if they were flights:

- **DEPARTURES**: newly agreed global commitments, with ambitious horizons and no immediate enforcement.
- **ARRIVALS**: older commitments whose target dates have slipped, been re-baselined or entered review.

Every entry is satire. Each one parodies a real initiative of the UN, COP, the plastics INC, the Basel Committee, the OECD, the WTO and others. Clicking a row opens its dossier, which links to the **official source** for the real initiative behind it.

## Getting started

Requires Node.js 20.19+ or 22.12+.

```sh
npm install
npm run dev
```

Create and preview a production build:

```sh
npm run build
npm run preview
```

The static site is written to `dist/`. Run `npm run check-links` to verify that every official source link still resolves.

`.github/workflows/daily-board-check.yml` replaces the old daily RSS sync. It runs every day at 05:17 UTC, on demand, and on every change to the content. It builds the site and checks the source links, failing if any link is broken. It never commits to the repository: the 24-hour rotation happens in the browser.

## Architecture

### Content

- `src/data/governancePool.json` (typed by `governancePool.ts`) holds the satirical database: 26 departures and 26 arrivals to start, growing as weekly refreshes are merged. Each entry has its board code, initiative, target year, status cycle, dossier, schedule history and official source.
- `src/data/governanceService.ts` holds the 24-hour rotation (`ROTATION_PERIOD = 86_400_000`). A seed derived from the UTC day shuffles each board's queue and picks the 7 featured rows. Each entry's status advances one step per day through its cycle, for example `PLEDGED → DRAFTING → SIGNED`. Ambient flips walk the rest of the queue, so nothing repeats until the pool runs out. There is no server or scheduled job; every visitor sees the same rotation on the same day.
- `src/App.tsx` re-syncs at each rotation boundary and whenever the tab regains focus. It also schedules ambient row flips: one row on one board turns over every 10 to 15 seconds, never skipped and never the row whose dossier is open. It renders the dossier panel and the **Sources** panel too. `src/components/SourcesPanel.tsx` lists every official website the database cites, grouped by site, with clickable links. It marks the entries on the board now, and clicking one opens its dossier.

### Weekly content refresh

The pool is `src/data/governancePool.json`. Edit it by hand any time; `npm run validate-pool` checks every rule the board depends on, and CI runs that check too.

`.github/workflows/refresh-board-content.yml` proposes new entries every Monday (and on demand from the Actions tab):

1. **Research:** `scripts/refresh-pool.mjs` asks Claude (`claude-opus-5-5`) to search official sites only (UN, UNFCCC, UNEP, WTO, OECD, BIS, FSB, CBD, IMO, ICAO, WHO and others listed in `scripts/pool-rules.mjs`) for real developments from about the last 30 days, including G20 and G7 summit outcomes. Summit texts are cited from g20.org or the host government's copy it links to (for example whitehouse.gov for the 2026 Doral Declaration), and from the EU Council's and Japan's Foreign Ministry's archives for G7, G8 and older G20 summits.
2. **Draft:** a second request turns that research into entries in the board's deadpan voice, as structured output. By default that's 2 departures and 2 arrivals.
3. **Check:** each draft must pass:
   - the flap width and character-set limits, and the allowed statuses;
   - no duplicate of an existing entry;
   - a source URL that the search actually returned (no invented links) and that resolves.

   Rejected drafts are listed with their reasons.
4. **Propose:** accepted entries are committed to a new branch and opened as a pull request, with each entry, its source and the research brief in the description. **Nothing reaches the live board until you merge it.**

Setup, once:
- Add the repository secret `ANTHROPIC_API_KEY` (Settings → Secrets and variables → Actions). Until it exists, the workflow only logs a warning.
- Allow Actions to open pull requests (Settings → Actions → General → Workflow permissions → "Allow GitHub Actions to create and approve pull requests").

Pull requests opened by the workflow don't trigger other workflows, so the refresh job validates and builds the site itself before opening one. A run uses two Claude requests plus up to 12 web searches.

To try it locally:

```sh
ANTHROPIC_API_KEY=... npm run refresh-pool -- --dry-run
```

### Split-flap engine (`src/components/SplitFlapChar.tsx`)

- Every cell has four single-sided leaves: a fixed top, a fixed bottom, and the hinged flap's front and back. All are batched into instanced meshes.
- Each leaf composites its background colour and its glyph in one shader (`mix(background, ink, atlas)`). There are no transparent glyph layers to sort or z-fight, and coplanar surfaces are at least 1.2 mm apart.
- The fixed top shows the incoming character as soon as the flap is released. The fixed bottom keeps the outgoing character until the flap lands, so colour changes happen behind the falling leaf and never bleed through.
- The flap swings 180° about the crease hinge, accelerating like a body under gravity (`θ = π·s²`), then settles with a two-bounce damped rebound.
- Steps run on wall-clock time, so the cascade stays correct at low frame rates and after a hidden tab returns.
- The drum only turns forward through the spool. Cells cascade row by row and left to right, and each drum motor runs at its own slightly different speed.

### Scene (`src/components/TWABoardHousing.tsx`, `src/components/scene/`)

- `layout.ts` defines one shared layout: floor plane, window-wall plan line, rake, and the shell surface function. Every element is placed against it, and a dev-time check rejects overlapping lounges or furniture that crosses the glass.
- `Shell.tsx` builds the double-curved, winged vault as a parametric surface, with baked ambient occlusion, rounded concrete rims, a skylight seam and flared piers.
- `GlassWall.tsx` builds the raked, faceted green-tinted curtain wall, whose top edge follows the shell, plus instanced mullions and transoms.
- `SideWalls.tsx` closes both flanks of the hall. Each white sculpted wall rises to meet the shell and follows the rake of the glass. It has a cove at the floor joint, an upper balcony with a rounded parapet and red-carpeted deck, and an oval portal into a red-carpeted flight tube lit from its far end.
- `Furnishings.tsx` adds the hall furnishings:
  - a sculpted TWA-style information desk under the board (white lacquer, red counter, screens, brass lettering);
  - pedestal benches with red cushions following the curve of the glass;
  - planters by the corner piers;
  - gate signs on the balcony parapets.
- `Lounge.tsx` builds three sculpted lounge islands and lays the crimson carpet floor. Each island has:
  - a low white parapet, undercut at the base;
  - a carpeted well one 15 cm step above the floor, entered through an opening in the parapet and the cushion ring, so there's nothing to climb over;
  - ten upholstered cushions, a tulip table with a globe lamp, a warm cove light under the seat fronts, and a short-range warm light at each lamp. Two lounges sit under the board, so an overhead downlight would light its face.

  The parts are merged per material, one draw call each.
- `Airliner.tsx` renders the jetliners from a 3D model, `public/models/airliner.glb` (540 kB):
  - it's recentred, turned nose-to-−x and scaled to 46 m, with service points (doors, refuel point, nose gear) and light positions measured from its fuselage and wing cross-sections;
  - five colourways (`classic`, `navy`, `sunset`, `teal`, `silver`) are made at runtime by recolouring the livery's saturated pixels, leaving the white body, windows and windscreen untouched;
  - while the model loads, or if it fails to, the original hand-built procedural jet is shown instead.
- `Exterior.tsx` places the sky, the woodland, a distant city skyline (one instanced draw call) and the parked and taxiing jets. `HAZE` sets the fog, and the sky's horizon uses the same colour, so distant geometry fades into the sky instead of standing against it.
- `Sky.tsx` draws the sky dome:
  - an atmosphere that is deep blue at the zenith and pales to the haze at the horizon, warmer toward the sun, with a sun disc and glow;
  - a deck of fair-weather cumulus seen in perspective: shapes are domain-warped noise eroded by fine detail, lit by a second density sample toward the sun (bright flanks, grey-blue bases, a silver lining near the sun);
  - faint cirrus above; both layers drift slowly.

  Cloud noise is a pre-baked, mip-mapped texture, so the shader does a few texture lookups per pixel instead of noise maths, and clouds near the horizon don't shimmer. Tuning lives in the `SKY` object.
- `Vegetation.tsx` builds the boundary woodland:
  - broadleaf, lime and pine models made of noise-displaced foliage masses, with ambient occlusion and leaf speckle baked into vertex colours;
  - each instance has its own size, lean, yaw and tint;
  - a dense mixed belt behind the runway, copses at the ends of the field, and a farther, lighter woodland for depth.

  Six instanced draw calls, about 110k triangles in all; phones get fewer, lighter trees.
- `Ground.tsx` lays out the airfield surface in world coordinates:
  - grass, the concrete apron slabs, and asphalt for the taxiway, its connectors and the runway;
  - pads under the hangar and warehouse;
  - painted markings: taxiway centre and edge lines, service-road lanes, the red equipment line, runway edge, centreline, threshold, aiming-point and touchdown-zone markings, runway-holding positions (pattern A) on the exits, and lead-in lines with stop bars computed from each parked jet's real nose-gear position;
  - painted signs to ICAO conventions (`GroundSigns.tsx`), elongated along the direction of travel: stand numbers, taxiway information and location markings (A, A1 to A3), mandatory instruction markings (09-27) at the holding positions, and runway designators 09 and 27. They're drawn on one canvas atlas and rendered in one draw call.

  Ground textures are procedural PBR sets: weathered slabs with sawn joints, sealant, chipped edges, hairline cracks, replacement slabs and oil stains; turf with clover, flowers and bare spots; and asphalt with chippings and sealed cracks. `surfaceMaterial` adds world-space shading on top:
  - broad tonal variation, so no texture visibly tiles; on grass, the tile is also blended with rotated, rescaled re-samplings of itself;
  - a finer detail layer near the camera;
  - mowing stripes and drier patches on the grass;
  - rubber deposits in the runway touchdown zones and along the centrelines;
  - oil staining and tyre wear around the parked jets and along the service road.
- `Vehicles.tsx` builds the ground-support vehicles in detail, each authored to real proportions and merged per material (one draw call per material):
  - an aircraft refueller with a glazed cab, a 3-axle chassis with twin tyres, an elliptical tank with JET A-1 markings, a catwalk and handrails, a ladder, a rear pumping cabinet and a UN 1863 plate;
  - a baggage tractor and canvas-covered carts with bags inside;
  - a belt loader with railings and rollers;
  - a scissor-lift catering truck;
  - a pushback tug and a ground power unit.
- `Apron.tsx` runs a turnaround around each parked jet, laid out in the aircraft's own frame and checked for clearance against the airframe:
  - a baggage train that drives in, waits while bags ride up the belt loader, and leaves;
  - a catering truck whose box rises to the rear door;
  - a fuel truck with its hose to the wing;
  - a pushback tug, a ground power unit, and flashing amber beacons.
- `Facilities.tsx` builds the airfield beyond the apron:
  - a runway with a jet taking off and landing on a loop (moving jets show beacon, navigation and strobe lights);
  - an arched maintenance hangar: telescoping door leaves on their tracks, clerestory windows and an office annex with ribbon windows;
  - inside the hangar (`HangarInterior.tsx`), a jet in for maintenance with yellow docks at its nose, engines and tail, under roof trusses, high-bay lamps and an overhead crane, plus lit mezzanine offices, a spare engine on its stand, tool chests, workbenches, crates and floor markings. Interior lighting is baked into vertex colours (daylight spilling in at the doors, lamp pools, the jet's shade on the floor), so it stays dim against the sunlit apron. The shell and props are one draw call, and the jet gets matte, dimmed materials;
  - a cargo warehouse with a sawtooth roof, a window band, a dock canopy, containers and a working forklift.

  Both buildings are clad in profiled steel (`cladding.ts`), shaded procedurally in world space with no textures: ribs fade out below pixel size so distance never shimmers, plus per-sheet tone, rain streaks, grime at the base and weathering patches.
  - floodlight masts and the control tower.
- `textures.ts` generates tileable procedural PBR maps (colour, normal, roughness) for concrete, carpet, upholstery, apron, grass and asphalt, plus the cloud noise. There are no binary image assets.
  - Generation (about 0.9 s of CPU) runs in background workers (`textureWorker.ts`), so it never blocks the page.
  - Surfaces start with a placeholder of their average colour, and the real pixels swap in when ready, without recompiling any material.
  - If workers are unavailable, generation falls back to the main thread, one set per task.
- Rendering uses soft shadow maps and contact shadows, image-based lighting from code-generated light cards (no HDRI download), bloom, AgX tone mapping with a slight saturation lift, SMAA and a vignette.
- Sun shadows cover the hall and the near apron (±80 m, centred 40 m out), so parked jets and vehicles cast real shadows. The map is rendered once, so moving aircraft and vehicles don't cast into it; they keep soft contact shadows instead. Quality adapts to the GPU (see Performance below).
- Performance:
  - **Code splitting:** the 3D scene loads as a lazy chunk, so the page chrome paints first. The entry is ~62 kB gzipped.
  - **Shared, off-thread textures:** each procedural texture set is generated once, in a background worker, and shared (`textures.ts`).
  - **Static shadows:** the sun's shadow map renders on load instead of every frame, since nothing inside it moves (`RenderBudget.tsx`).
  - **Merged geometry:** vehicles, buildings, landing gear and engines are merged per material.
  - **Same pace in every browser** (Safari, Chrome, Edge, Firefox):
    - `FrameCap` renders at most 60 frames a second. Safari already caps pages at 60 on 120 Hz displays, while Chromium browsers would otherwise render at 120 and double the GPU load.
    - `QualityGovernor` picks quality the same way everywhere: the native pixel ratio up to a pixel budget (no supersampling on 1x screens), then steps the pixel ratio, MSAA and bloom down if the measured frame rate stays under 48 fps. During the tour it settles before the camera moves, then locks.
    - No CSS `backdrop-filter` over the canvas. Chromium re-blurs it on every frame, which was a large, browser-specific cost; the panels use near-opaque backgrounds instead.
  - **Live stats:** add `?stats` to the URL for frame rate, draw calls, triangles, shader programs, pixel ratio and canvas size, to compare browsers on the same machine.
- `CameraControls` provides damped orbit and zoom, and glides to a row when it's selected.
  - `colliders.ts` holds invisible low-resolution copies of the vault, walls, glass, balconies and floor. The camera collides with these, so it can never pass through a surface. Clipping through geometry was what made walls look see-through.
  - Phones in portrait get a wider lens and frame one board at a time, with a Departures / Arrivals switch. They also get lighter shadow maps and a capped pixel ratio.
- There's no screen-space ambient occlusion: its halos slid across the floor as the view moved. Grounding comes from the sun's shadow maps, contact shadows and the occlusion baked into the vault.
- The carpet is a fabric material: almost no specular, and a faint rough sheen at grazing angles.

### Sound (`src/utils/soundEngine.ts`)

The board plays a recorded split-flap clatter, `public/sounds/split-flap-loop.mp3`, **only while flaps are moving**.
- **Two voices:** one loop voice per board, panned to its side. Each voice's level follows how many of that board's drums are turning, so one row is quieter than a full cascade.
- **Start and stop:** each voice starts at a random point in the loop and fades out within a fraction of a second when the board comes to rest.
- **Fallback:** if the file can't be loaded, the engine falls back to physically modelled per-flap synthesis (plate modes, housing knock, rebound, latch tick and motor whir) through a generated hall reverb.

Sound is on by default. Browsers only allow audio after a visitor interacts with the page, so it starts on the first tap, click or key press anywhere (immediately where the browser permits autoplay). The header toggle turns it off and on.

**iPhone and iPad** (Safari, and Chrome, Edge or Firefox on iOS, which all use Safari's engine):
- **Silent switch:** web audio is normally muted by the ring/silent switch. The page declares its audio as playback, using the Audio Session API on iOS 17+, or a silent, looping audio element started on the first tap on older iOS, so the board is heard with the switch on silent.
- **Unlock:** a one-sample silent buffer plays inside the first tap, which iOS needs to start audio reliably.
- **Interruptions:** after a call, a screen lock or switching apps, the next tap brings the sound back.

**About the recording.** The loop was cut from a clip of the *Jet Lag: The Game* intro on a split-flap display, which you supplied. Its rights belong to that show's creators. Before distributing the site publicly, replace it with a recording you own or one licensed for reuse (for example CC0). Swapping that single file is all it takes. To rebuild a loop from a new recording:
1. trim it to the clatter only;
2. even out its level;
3. crossfade the end into the start;
4. encode it as MP3.

## Static deployment

All three platforms use the same static build:

| Platform | Build command | Output directory | Base path |
| --- | --- | --- | --- |
| Vercel | `npm run build` | `dist` | `/` by default |
| Netlify | `npm run build` | `dist` | `/` by default |
| GitHub Pages | `npm run build` | `dist` | Set `VITE_BASE_PATH` for a project site |

For GitHub Pages hosted at `https://<user>.github.io/<repository>/`, build with the repository path as `VITE_BASE_PATH`:

```sh
VITE_BASE_PATH=/<repository>/ npm run build
```

### Glass reflections

About 2.5 seconds after load, a cube camera photographs the hall from just inside the window wall, without the glass itself. That snapshot becomes the glass's reflection map, so the panes faintly mirror the vault, the red carpet, the walls and the back of the board. It is a single render, not one per frame. Each reflected ray is corrected against the hall's bounding box (box projection), so the reflections stay in place across the wide wall as the camera moves. The capture point, the box and the snapshot size are in `HALL_PROBE` in `src/components/scene/GlassWall.tsx`, and the glass's look is in `src/components/scene/glassMaterial.ts`.

## Promotional camera tour

Add `?tour=1` to the address (for example `https://terminal-promises-xi.vercel.app/?tour=1`) to run a scripted, looping camera tour (about 70 seconds per loop) for recording a video. Without that parameter nothing changes for visitors: the tour code is a separate chunk that is never downloaded.

- `?tour=1` shows "Click anywhere to start the tour". That click also starts the sound.
- `?tour=1&autostart=1` starts by itself after 4 seconds, for headless recording. Launch Chrome with `--autoplay-policy=no-user-gesture-required` if you want sound there.
- `?tour=1&shot=x,y,z,tx,ty,tz` holds the camera still at (x, y, z), looking at (tx, ty, tz). Use it to try out a waypoint before putting it in the file.

Each loop runs these phases:

1. A slow zoom from far down the hall to the full board, over a full reshuffle cascade.
2. A departures row is clicked; it flips, with sound, and its dossier stays open for 5 seconds.
3. Back to the board.
4. Up and over the board, then one continuous swoop: out to the left behind the board looking across the left apron, looping round toward the glass, and a fast arc across to the right apron, banking into each turn with the lens widening slightly at speed (`OVER_THE_BOARD.sweep`, `TOUR_TIMING.sweep*`).
5. Back over the board and down to an arrivals row, which is clicked the same way.
6. Back to the board.
7. The title card opens for 5 seconds.
8. A glide back to the opening frame, and the loop starts again. With `loop: false` in `TOUR_OPTIONS`, the tour instead ends on a hard cut to black.

While the tour runs, the visitor's camera controls, the 3D scene's mouse events and the automatic quality drop are off, and the mouse pointer is hidden. A soft ring marks each click.

To change it, edit the objects at the top of `src/components/TourCamera.tsx`:

- **`TOUR_TIMING`** holds the duration of every phase, in seconds.
- **`TOUR_OPTIONS`** sets which rows are clicked, whether they flip, the click rings, the cursor and the field of view.
- **`TOUR_SHOTS`**, **`ROW_FRAMING`** and **`OVER_THE_BOARD`** set the camera: each shot is a camera `position` and the `target` it looks at. The file's header lists the main world coordinates.

On start, the browser console prints the timeline with each phase's start time. During the tour, the page's `<html>` element carries `data-tour` (`waiting`, `running`, or `done` after a cut) and `data-tour-phase`, so a recording script can wait for a given phase or for the cut.

## Link previews

`index.html` carries the search description and the Open Graph and X/Twitter tags used for link previews. The preview image is `public/og-image.jpg` (1200 x 630, a screenshot of the board). Its tags use the absolute production address, `https://terminal-promises-xi.vercel.app/`, because most preview services ignore relative image paths: update them if the site moves to another domain.

## Credits

The airliner model is ["Airplane"](https://sketchfab.com/3d-models/airplane-c93fcd7042e3451bb82e03f6cda0ea81) by [gompirulo](https://sketchfab.com/gompirulo), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It has been modified:
- the airline wordmarks and flag were removed from its colour texture, and the windows behind them restored;
- its textures were resized to 1024 px and converted to WebP;
- an unused UV set was removed;
- it is recoloured at runtime.

The site's Sources panel shows the same credit.
