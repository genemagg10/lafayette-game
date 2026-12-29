# Lafayette Days — AAA realism plan

Lafayette Days is a family-friendly browser open world of Lafayette, California. The target is a local loading the page and saying “whoa, that’s my town,” with the visual and open-world richness people associate with a modern AAA game, still running in a tab on iPhone, iPad, and desktop.

Gene’s follow-up: no compromises. Stay web-based. Aim at the top of what a browser can do on capable hardware. Adaptive tiers keep phones smooth. The top tier stays dense.

This document is the research, the honest audit, and the ranked roadmap. The first vertical slice is downtown Lafayette and the near hills.

## What real-world recreations actually do

### GTA VI — Leonida / Vice City

Rockstar does not ship a 1:1 Miami. The world is compressed, selected, exaggerated, and recombined so the recognizable snapshots land: coastline, arterial roads, lighting, street-corner dressing, neighborhood sound. Field research came first. Implied expansiveness does more work than covering every suburb.

**For us:** keep the real street grid and real names. Spend art budget on the snapshots a Lafayette kid already knows: Mt. Diablo Boulevard at golden hour, the Plaza lawn, the Park Theatre marquee, BART in the freeway median, Diablo on the east sky. Compress travel only where the heightfield ends. Do not invent a fountain the Plaza does not have.

### Microsoft Flight Simulator

Photogrammetry for a few hundred cities, then procedural fill: DEM + aerial color, ML building footprints, roof color, tree placement, runtime grass and water. Three quality levels, including an offline synthesized ground.

**For us:** we already follow this stack in miniature — USGS DEM, OSM footprints, streamed tiles, instanced grass. The next Flight-Sim move that fits a static GitHub Pages build is better fill: canopy from public rasters, roof color from NAIP (public domain), and a DEM-true Diablo instead of a cone. Google photogrammetry is optional later, not the foundation.

### Forza Horizon

Playground rebuilds a real region from satellite DEM, then spends heavily on sky. 24-hour time-lapse HDRI, seasonal vegetation scans, billboard atlases that still light correctly at 10 km, and native plants instead of generic green.

**For us:** the sky and the hour are the AAA tell. Lafayette’s summer gold hills, winter green, oak silhouettes, and a real solar position matter more than extra building polygons. Billboard trees on the far ridges are the right cheap trick. A local dusk photo — bare oak and walnut, blue-to-peach sky, redwood and pine treeline, a V of geese — is the color script.

### Watch Dogs / Watch Dogs 2

Chicago and the Bay Area are riffs. Real maps go into the editor, then roads are carved for play. About fifty real vistas were checked against reference. Neighborhoods keep their people and their sound.

**For us:** pick the vistas. Boulevard from the hill, Res from the rim, station under 24, Plaza at Moraga. Check those frames. Ambient sound should change when you leave the boulevard for the reservoir.

### Marvel’s Spider-Man

A condensed Manhattan of the imagination: landmarks spaced so the next one is where you expect, districts with different grain, photo ops that make you look up.

**For us:** discovery cards and photo moments already exist. Landmarks need to look like themselves from the sidewalk, not only chime when you arrive. The Park Theatre marquee, the library’s stone-and-wood step-down, Stanley’s campus, Town Hall Theatre on Moraga.

### Pokémon GO / Niantic

Play layered on a real map. OSM water, parks, and paths change what happens. The fun is “this is my corner,” not a second invented city.

**For us:** activities should sit on real places — reservoir rim, library desk, Plaza lawn, dusk overlook — and never punish exploration.

### Google Photorealistic 3D Tiles / Cesium

Streaming photogrammetry mesh. Needs a Maps Tile API key, billing, on-screen Google attribution, and Google’s terms. Tiles are not a game mesh: collision, interiors, night lighting, and stylized characters all fight the scan. Cesium ion adds its own license tiers. A public kids’ game on GitHub Pages should not depend on a key in the client bundle.

**Tradeoff:** useful later as an optional “survey view” if Gene creates a restricted key. Not the playable town. The current splat doorway is the right place for owner-captured photoreal spots.

### Cities: Skylines

Heightmap in, OSM roads in, then the player builds. Realism is cartographic, not cinematic.

**For us:** we already bake OSM + DEM. The lesson is fidelity of the grid, not the city-builder camera.

### Browser showcases

- **Bruno Simon’s portfolio (2025):** Three.js WebGPU/TSL, weather, seasons, wind on everything, a toy world with expensive feel. Proof that a browser can carry atmosphere. Not a city sim.
- **mrdoob Slop New York:** WebGPU/TSL city, teleports to real landmarks, night toggle. Landmark readability at a glance.
- **ericrius1 San Francisco:** OSM + USGS, walk/drive/fly, WebGPU-only. Closest cousin. We keep the WebGL fallback they dropped.
- **GTA: THE 6 (Toronto):** real streets, parked cars, transit, time and weather, WebGL2 fallback. Street density is the living-town cue.
- **Three.js r186:** SSGI, TRAA, GTAO, CSM, LightProbeGrid on WebGPU. This is the high-tier post stack.

**For us:** WebGPU on capable devices gets SSGI or probe GI, cascaded shadows, dense grass, cinematic grade. WebGL stays a complete game, not a broken page.

## Honest audit of the current game

### What already feels real

- OSM streets, names, footprints, trails, and the reservoir shoreline. Downtown blocks read as those blocks.
- USGS 3DEP heightfield. The valley sits in hills instead of a plane.
- NOAA solar position for Lafayette, seasons, fog, rain, wet roads.
- Mt. Diablo Boulevard trees, shop signs, parked cars, a thin traffic stream, BART rails and a toy train.
- Reservoir ducks, rim trail, discovery cards with sourced history.
- Family cast, no combat, traffic that yields, WebGPU with WebGL fallback, three quality names, device-loss recovery hooks.
- Memory doors for owner splat captures.

### What breaks the illusion

- Mt. Diablo is a cone. Locals know the twin-peak massif. A cone is a generic mountain.
- Afternoon sun is lerped toward a staged 38° / 225° pose. The real Lafayette sun is the point.
- The sky shader paints a gradient. Perez coefficients are computed and then unused.
- Dusk does not match a Lafayette backyard: the photo is a deep blue zenith, peach horizon, black oak lace, geese.
- Plaza dressing is a lawn and two posts. The real Plaza has cedar colonnades, the grist-mill wheel, and the Lafayette statue. City sources do not document a fountain; adding one would fail the local test.
- Park Theatre marquee reads “PARK” on a blank board. The library is a tinted extrusion. Town Hall Theatre on Moraga is easy to miss.
- Traffic is sparse. Pedestrians are capsules. Birds are boxes. No dusk geese.
- Audio is wind, footsteps, a horn, a few chirps. The boulevard, the freeway, and the Res do not sound different.
- High tier still uses 1024 shadows, GTAO, and a light bloom. r186 can do SSGI and denser vegetation.
- Touch arms on `maxTouchPoints > 0`, which is true on many laptops. Quality also keys off window height.
- `prefers-reduced-motion` is unused.
- Acalanes sits at the north-east edge of the bake. Happy Valley is only a start. The town still ends in a soft wall.

### Performance

- Desktop Vivid: WebGPU, two CSM cascades at 1024, GTAO, bloom, ~11k grass blades.
- Phones start at Balanced. Soft drops shadows.
- Adapt steps down under 34 fps, back up after a smooth stretch.
- Headless software GL on this agent VM cannot present Vivid; device checks belong on real Safari and desktop Chrome.
- iPhone Safari WebGPU is the hard ceiling. High-tier extras must be gated on WebGPU + fine pointer + Vivid, and must fall back without a blank canvas.

## Ranked roadmap

Weight: local recognition first, AAA feel second. Real data where the license allows.

### Now — downtown vertical slice

1. DEM-true Mt. Diablo on the east sky, hazed, always the anchor.
2. Real Lafayette sun. Golden hour, dusk, blue hour, night. Color script from the backyard photo.
3. Physically based sky mixed with that dusk grade. Stars after civil twilight.
4. Vivid WebGPU: 2048 shadows, three cascades, SSGI, stronger bloom, denser grass. Balanced and Soft unchanged in spirit. WebGL stays up.
5. Plaza, Park Theatre, library, Town Hall Theatre as recognizable street objects.
6. More parked cars, benches, downtown pedestrians, a dusk V of geese, circling birds.
7. Spatial beds: boulevard, freeway/BART, reservoir, night insects.
8. Family activities: Plaza lawn, library return, reservoir loop, dusk goose watch. No fail state.
9. Input from the device: coarse pointer gets touch; first keypress returns to keyboard.
10. Reduced-motion: shorten camera elasticity and skip decorative pulses.

### Next

- NAIP roof color and Meta/WRI canopy height (CC BY 4.0) for tree placement beyond OSM points.
- Stanley and Acalanes as walkable campuses, not just labels.
- Happy Valley Road and Moraga Road as dressed corridors.
- Light-probe grid baked over downtown for WebGPU, cheaper than SSGI on laptops.
- Owner splat captures of the Plaza, marquee, library steps, station.
- Reservoir outlet tower and visitor center as hero props.
- Music bed that stays quiet and local, with a mute that already exists.

### Later

- Widen the heightfield toward Briones and the south valley.
- Optional Google Photorealistic 3D Tiles survey mode, only with Gene’s key, attribution, and a non-playable camera.
- 1955 already exists; other clock years stay locked until the towns can be walked.
- Microsoft / Overture footprints where OSM is thin, still ODbL-clean.

### Needs Gene

- iPhone splat or photo loops: Plaza, Park Theatre, library, station, reservoir tower.
- Confirmation of storefront colors. OSM has none.
- Optional Google Maps Tile API key if he wants the survey mode. Not required.
- A short dusk video from the overlook or a backyard, if the still is not enough for the grade.

## Data and licenses

| Source | Use | License |
| --- | --- | --- |
| OpenStreetMap | streets, buildings, POIs, trees | ODbL, attribution on screen |
| USGS 3DEP 1 m | playable heightfield | public domain |
| AWS Terrain Tiles / Terrarium | Diablo horizon DEM | public-domain sources (USGS, SRTM, others); credit in ATTRIBUTION |
| NOAA solar equations | sun | public domain formulas |
| NAIP | future roof/ground reference | public domain |
| Meta/WRI canopy | future trees | CC BY 4.0 |
| Mapillary | future street reference | CC BY-SA 4.0 |
| Google Photorealistic 3D Tiles | optional photoreal mode when a referrer-restricted key is baked in | Google Maps Platform terms; logo and tile copyright stay on screen |

No keys or tokens belong in this repo.

## Photoreal mode

Gene picked both paths. The hand-built town stays the automatic fallback. Photoreal mode loads Google Photorealistic 3D Tiles from `https://tile.googleapis.com/v1/3dtiles/root.json` through `3d-tiles-renderer`, on WebGPU with the existing WebGL2 fallback.

The key is read only from `import.meta.env.VITE_GOOGLE_MAPS_KEY` at build time. It is never committed. Gene creates a key restricted by HTTP referrer and adds it when he builds. If the key is missing, the root tileset fails, the first ground tile does not arrive, quality is Soft, or the device reports 2 GB of memory or less, the game stays on the hand-built town and says nothing about the miss.

Tiles are recentered on the baked map origin (37.888 N, 122.125 W) and rotated so east and south match the town frame. Downtown play still starts on the Plaza and Mt. Diablo Boulevard, about 37.8858 N, 122.1186 W. After the first ground hit, the tileset is shifted vertically so the boulevard matches the heightfield. Walking uses a downward ray against the tiles, and falls back to the heightfield if a ray misses. When the tiles are covering the town, the hand-built terrain, roads, buildings, freeway dressing, meadow, and Diablo horizon hide. Characters, geese, landmarks, sky, sun, fog, and the filmic grade stay.

Phone tiers use a higher error target and a smaller tile cache. Tiles fade in as they stream. The loading line says the real town is being looked up. The Google Maps logo and the copyright strings collected from visible tiles stay on screen while photoreal mode is active. Tiles are not written to offline storage. The browser may keep them only as the response Cache-Control headers allow.

A build without the key is the fallback town. To build with photoreal mode:

```bash
VITE_GOOGLE_MAPS_KEY=your-referrer-restricted-key npm run build
```

## Vertical slice success

A Lafayette local walks Mt. Diablo Boulevard at golden hour, sees Diablo, the Plaza, the marquee, and the library, hears the town, and can hand the iPad to an 8-year-old without a fail state. Desktop Vivid should look like a small AAA diorama. The phone should still ramble.
