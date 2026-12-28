# Credits & Licenses

**Zona Sur: Marea City** is an original work. All game code, character/vehicle/prop
designs, business names, signage, UI, music (procedural WebAudio), and textures
(canvas-generated at runtime) were created for this project. No existing game's
art, models, brands, trademarks, layouts, or music are used or imitated.

## Data & third-party components

- **Street layout / building footprints / POI categories** — OpenStreetMap
  contributors, available under the <https://opendatacommons.org/licenses/odbl/>
  (ODbL). Tiles were downloaded from the OSM API for the Miami bbox
  (-80.195…-80.118, 25.770…25.7905) and converted by `tools/build_osm.py`.
  Business *names* from OSM were deliberately discarded; the game generates its
  own original names/themes per POI category.
- **three.js** (r188) — MIT License, © three.js authors. <https://threejs.org>
- **Rapier493 physics** (`@dimforge/rapier3d-compat` 0.21.0) — Apache-2.0 / MIT,
  © DIMPL/rapier-rs contributors. <https://rapier.rs>
- **Vite** (8.x) — MIT License. <https://vite.dev>
- **puppeteer-core** (test harness only, not shipped) — MIT License.

No CC-BY/CC0 third-party models, textures, or audio samples are bundled.
Vegetation (palms), facades, vehicles, boats, people, and interiors are
procedural/original geometry with runtime-generated canvas textures.

## Attribution notice (ODbL)

This product includes OpenStreetMap data under the Open Database License.
You are free to copy, distribute and use the database, to produce works from
the database, and to adapt the database, subject to the terms of the ODbL
(share-alike and attribution: © OpenStreetMap contributors).
