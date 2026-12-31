# Zona Sur: Marea City

An **original** open-world third-person driving/crime sandbox for the browser
(Three.js + Rapier physics + Vite), set in a real-scale Miami street layout
built from OpenStreetMap data: South Beach → MacArthur Causeway → Downtown/Brickell.

Everything else is original: characters, cars, businesses, names, signage, UI,
map styling, and the procedural radio music. No existing game's content,
brands, or trade dress are used.

## Play

Open the deployed GitHub Pages link (or run locally, below) and press **Play**.

| Action | Keys |
|---|---|
| Walk / drive | WASD · Shift sprint · Space jump / handbrake |
| Enter/exit vehicle or boat | E (by the driver door / dock) |
| Camera | Mouse drag · wheel zoom · C hood cam |
| Buy at a counter / rob it | E tap / hold E (~1.3 s) |
| Fists / pistol | 1 / 2, hold Tab for weapon wheel, click to shoot |
| Map with GPS route | M (drag pan, wheel zoom) |
| Phone | P · Radio R · Headlights H · Mute 0 |
| Pause | Esc |

**Touch devices** (coarse pointer, or force with `?touch=1`): left virtual stick
(analog — push to the edge to sprint; proportional throttle/brake/steer in cars),
drag to look, pinch to zoom (camera and GPS map), on-screen **E** button
(tap to enter/buy, hold to rob), **JUMP/BRAKE** hold button, **FIRE** button with
pistol, and a utility row (MAP / PHONE / PAUSE / CAM / LIGHT / RADIO / GUN).
Layout adapts to portrait and landscape phones with safe-area insets.

Features: enterable sushi counter (working conveyor), espresso café, wood-fired
pizzeria (flickering oven), cocktail bar (back-bar bottles, taps) — furniture has
real mass and can be knocked over; carjacking, traffic, police pursuits and a
5-star wanted system; swimming with climb-out; drivable boats with buoyancy;
day/night cycle; 3 procedural radio stations; gold-route GPS jobs.

## Develop / test

```bash
npm install
npm run dev        # dev server on 127.0.0.1:5174
npm run build      # production build to dist/
npm run preview    # frozen build on 127.0.0.1:5173

# rebuild the city data from OSM tiles in /data/tmp/opencode/tiles
python3 tools/build_osm.py

# headless play-test (muted Chromium + SwiftShader) against the preview build
node tools/bench.mjs bench    # writes report.json + tools/shots/bench-final.png
node tools/bench.mjs shots    # showcase screenshots
BASE=http://127.0.0.1:5173/ node tools/mobile_test.mjs   # touch-emulation play-test (writes mobile-report.json)
python3 tools/audit_maps.py   # tools/audit/*.png
```

## Layout notes for agents

One owner per file: `src/world.js` (terrain/roads/buildings/props),
`src/interiors.js` (enterable shops + dynamic furniture), `src/vehicles.js`
(cars/boats/traffic/police physics+AI), `src/player.js` (character, swimming,
pedestrian crowd), `src/audio.js` (procedural engine/radio), `src/main.js`
(loop, HUD/maps, wanted/missions, bench harness), `src/util.js` (helpers/RNG).

Known engine quirk (verified): `ColliderDesc.heightfield` panics in
rapier3d-compat 0.21.0, so terrain collision is a TriMesh built from the exact
visual vertices. RigidBody.setTranslation takes a Vector object, while
RigidBodyDesc.setTranslation takes three numbers — mixing them up NaNs bodies.

See `CREDITS.md` for data licensing (OSM ODbL attribution).
