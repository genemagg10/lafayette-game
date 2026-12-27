# Lafayette Days

A family-friendly 3D ramble through Lafayette, California. Walk Mt. Diablo Boulevard, take off on foot when the street isn’t enough, bike the reservoir rim, drive, or fly a helicopter over the hills as the light goes gold and the fog rolls in.

Gems and Explorer notes are optional. The town is the point.

## Play

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:4731/](http://127.0.0.1:4731/). The baked map is already in `public/data`, so the game runs offline after install. Asset paths are relative, so the same `dist/` folder works at a domain root and at [https://genemagg10.github.io/lafayette-game/](https://genemagg10.github.io/lafayette-game/).

### Keyboard and mouse

| | |
| --- | --- |
| WASD or arrows | Walk, pedal, drive, or pitch the helicopter |
| Mouse | Look. Click the view to capture the pointer. Wheel zooms. |
| Shift | Run on foot. Keep holding for turbo, on foot and in or on everything else. |
| Space | Jump, drift a car, hop the bike (hold longer to go higher), or climb in the air. Hold it on foot to take off. |
| F | Take off on foot. In the air, settle toward a landing. |
| Q or Ctrl | Descend in the helicopter, or dive while flying. Use Q with W on Windows and Linux, where Ctrl+W closes the tab |
| G | Things to do |
| E | Do what the prompt says: start a game, cast, throw, kick. Otherwise enter or leave a nearby bike, car, wagon, or helicopter, borrow any parked or stopped car, or get on the bus at a stop and ring to get off. At speed it pulls up first. Beside another ride, E swaps seats without a camera cut. Also steps through a memory door, or winds the town clock |
| K | The controls, for a phone, a tablet, a computer or a gamepad. Also in the menu and on the pause sheet. The words are in `src/game/controls.ts`: change them there when a control changes |
| H | Bike bell or car horn |
| C | Chase, first-person, or cinematic camera |
| V | At a viewpoint, keep the view. Press again to step back into the ramble. |
| M | The map. Search for a street, a shop or an address, see what there is to do, and get directions on foot, by bike, by car or flying. `+`, `-` and the arrow keys move it, `/` starts a search |
| F3 | Settings: time of day, weather, hills, picture, places |
| Enter | Start from the title, or leave the pause menu |
| Esc | Pause, swap between Milo and Juniper, and wind the town clock |
| P | Hide the HUD |

Play asks who is exploring today. Milo is nine, in a straw hat, a striped T-shirt and a red cape, and he bounces when he runs. Juniper is eleven, in a teal jacket and a sky-blue scarf with a school bag on her back, and she is lighter on her feet. Hover either of them and they wave, and the other one turns to look. They blink, glance at passing cars, people and keepsakes, look back at you when you face them, fidget when you leave them standing, and cheer when something goes well. The choice stays in this browser, and Esc opens it again from the boulevard.

On foot, hold Space or press F and you lift off. In the air, F glides you down to a soft landing. You hover, then W glides and Shift boosts, with the view widening and the wind coming up as you go faster. A and D bank, and a hard turn at speed barrel-rolls. Space climbs, Q or Ctrl dives, and a pull-up trades the dive for a swoop. Meeting the ground gently is a soft landing. Diving into it is a ground pound. The cape stays out the whole time. Buildings and the hills stay solid, and you can set down on a roof.

Everything you ride has weight. Bodies lean on their springs, curbs knock the wheels up, and a crest taken fast enough is a jump. Turbo builds for about three seconds while you hold it: some 45 km/h on foot, 65 on the bike, 150 in a car, and 270 in the air.

The bike runs free downhill and works uphill. Hold and let go of Space to hop, and steer as you leave the ground for a 360. A car slides while you hold Space in a bend. Sparks go blue, orange, then pink, and letting go turns the slide into a boost. Bumped cars slide, blink and chirp, cones and carts fly, and people hop clear, so nobody is ever hurt. The helicopter tips into every change of speed, and lands on roofs. Let it touch down before you hop out.

Any parked car can be borrowed. The town gave Milo and Juniper the Key to the City, and it turns out to start every car in Lafayette. The neighbor waves you off, each kind of car drives its own way, and when you leave one it chirps twice and drives itself home.

County Connection's bus 6 runs from Moraga Road past the plaza to Lafayette BART and back, and it takes passengers. Wait at one of its stops, and the board there says how far off the next one is. Press E at the open door to get on, E again to ring the bell for the next stop, and hold Shift to have the driver hurry. The map shows the stops from close up and every bus on its way.

Kitchens around downtown have food to deliver. Walk, ride, or drive onto the turning paper bag outside one and it names a real address across town. A blue line shows the way along the streets, and an on-time bag earns more gems, with a little extra for a run of them. A late one still pays, and an order you wander away from goes to someone else.

**Things to do** (the star at the top, or G) lists six games set in real places, how far away each one is, and your stars:

- **Paper Route**, Bickerstaff Road. Twelve houses, sixteen papers. Throw from a moving bike just before each gold column and aim for the mat.
- **Pier Fishing**, on the reservoir's real T-shaped pier. Cast, wait for the float to go under, then hold to reel and let go when it runs. The lake's trout, bass, catfish and sunfish bite by season and hour, and everything goes back.
- **Long Shot**, on the Stanley school field. A ball, a goal, and the longest shot you dare. A bike or a car can score too.
- **Old Railway Sprint**, by bike on the Lafayette-Moraga Trail, **Happy Valley Sweep** by car, and **Rings over Downtown** in the air. Each is timed through gates, and your best run comes back as a ghost to race.

*Show me the way* gives directions and strings gems along the streets, so the trip pays as well. Finishing anything earns at least one star, and nothing takes a star or a gem away. Gems buy new colors for Milo's cape and Juniper's scarf at the bottom of the list. Bests stay in this browser. The code is in `src/game/fun`; add a game by writing a `Pastime` (`types.ts`) and listing it in `fun.ts`. The gates, the prize ball, the paper stand and the pier's furniture are invented; the places are not. None of it exists in 1955.

**Tour**, in the menu, leads turn by turn from one landmark to the nearest you haven't found yet. None of these can be failed. The corner map is a circle with the way ahead at the top. It pulls back as you speed up and while you’re in the air, and a tap opens the big one.

Esc opens the town clock. Today is the town as it stands. 1955 is Mt. Diablo Boulevard before the freeway bypass: Highway 24 still runs along that street (the bypass comes about 1957–59 and is rebuilt about 1969–70), the Park Theater is the bright spot, and BART is not in the valley yet. A farm wagon and a two-tone sedan replace the modern car. The helicopter and on-foot flight stay in every year. The other years on the clock — the 1860s settlement, the orchard town with the electric railway (passengers 1913–41), and the 1970s — are listed from the history pack and locked, because those towns are not rebuilt to walk yet. A brass clock also stands on the downtown sidewalk; press E there. The year dissolves and the street rebuilds around you. Discovery cards in 1955 show the sourced year and what the same place is today. A line marked placeholder is an invented look. The orchard rows, wagon, and sedan are those stand-ins.

### Gamepad

Left stick moves or steers. Right stick looks. A jumps, drifts, or climbs. Hold A to take off on foot. B is the bell or horn. X enters or exits. Y opens the map. RB changes the camera. RT is throttle, sprint, or a flight boost. LT brakes, descends, or dives. LB, or pressing the left stick, is turbo.

### Touch

On a phone or iPad the stick appears wherever your left thumb lands, the right side of the screen looks, and two fingers zoom. The buttons change with what you are doing: jump and fly on foot, gas and brake pedals in a car. Turbo stays on after one tap, until you brake or tap it again. The game can be added to the home screen and then runs without browser bars. Hold Jump to take off, and hold Down to land. The bike button's Walk lands softly. At a viewpoint, Photo keeps the view. At a memory door the Ride button reads Enter, and inside the memory it reads Back.

## What’s on the map

This slice covers downtown Lafayette, Lafayette BART, the reservoir and its rim trail, the start of the Lafayette–Moraga Regional Trail, pieces of Happy Valley and Burton Valley, and the Hwy 24 corridor.

Landmarks from the research file chime when you arrive, inside the playable heightfield. The card names the place, gives the sourced history, and lists who made it possible. A card marked **Approximate location** is a low-confidence, interpolated, or partial-segment geocode. Open the map and choose Builders: that page stays empty until you have visited a place, then enters the people and organizations behind it. Three viewpoints — the boulevard from the hill, the Res from the rim, and across the water — open a photo moment. The clock holds, the frame letterboxes, and a shutter keeps a card. Press V or tap Photo again and the day starts moving.

Keepsakes are optional and remembered in this browser: six brass medallions on the reservoir rim, a red kite in an oak near the overlook, and a token on the library roof, the community hall roof, and the town hall roof. The map draws the streets you have walked in green and keeps count, street by street. A landmark's badge is hollow until you have found it.

**Directions** start from any place on the map, or from a tap anywhere on it. They follow the lanes of the real streets, mind the one-way ones, take the freeway where that is quicker, and park a car or lean a bike where the last stretch is a path. Each way of getting there shows how long it takes in the game. Under way a green sign names the next turn, blue arrows lie on the road ahead, and a wrong turn just finds another way.

**Neighbors.** Wild turkeys graze the front lawns of Happy Valley, black-tailed deer come down from the hills early and late, mallards and geese keep to the reservoir, pigeons to Plaza Park, and vultures and hawks ride the warm air. In spring the toms fan their tails and the ducks have ducklings, in summer the deer have fawns. Walk and they step aside, run and they scatter. Cars stop for them, and nothing is ever hit. A short note says who somebody is the first time you meet. Four people in town walk a dog, and each dog has a name. Press E to pet it.

A glowing door stands at a landmark that has a splat capture. Walk up and the scan fades in against the mesh town, depth-tested so a wall in front of it still wins. Press E to step through. The street gives way to the photoreal capture, and the door behind you steps back out. The plaza door is a stand-in until a real Lafayette scan arrives: the lion there is not the fountain.

## Accuracy and playability

Streets, buildings, trees and hills are measured from public laser scans and aerial photographs, and names and businesses follow OpenStreetMap, so a block downtown should read as that block. Where a surveyed detail would make the ramble worse, playability wins, and the bend is listed here.

- Every patch of asphalt is drawn in the shape the 2018 laser scan saw it, with its curbs, sidewalks, medians, lane lines, crosswalks, turn arrows, bike lanes and parking stalls ([how](scripts/streets/README.md)). Anything rebuilt or restriped since is missing. The signals, stop signs and lamps stand where the map and the scan put them; the timing of the lights is made up.
- Highway 24 stands on its real bridges, so every underpass is open to walk and drive through, and BART runs in its median. The barriers hold a car in on the median side. On the outside they stand only where the scan shows one.
- After dark the lamps on the map, the signals, shop windows and headlamps light the streets around them. Neither map nor scan shows a lamp in a parking lot or on a porch, so those are placed by rule. In winter the trees on Mt. Diablo Boulevard's islands, the redwood at Diablo Foods and a tree on the plaza wear lights, as they do in town every December ([sources](scripts/fixtures/README.md)).
- Paved trails follow the strip of asphalt the scan saw. The others keep the map's line. Footways, paths, and tracks are drawn at least 2.65 m wide, and steps at least 2.05 m, so a bike fits a path the map recorded as narrower.
- The ground is a 3 m grid made from the same scan. Streets are level across and smooth along. Creeks run downhill in their channels, and out of sight where they pass under a street or a house.
- Las Trampas, Lafayette, Happy Valley and the other creeks are crossed by 22 bridges, as long and as wide as the scan and the photographs show them, and you can walk along the creek underneath where there is room to stand. The decks of five of them show in the scan. How the railings look is a guess (`src/game/bridges.ts`).
- 39 signs name the creeks where a street or a trail crosses one. The city chose 36 such places and a scout put up 21 signs; which places and how the signs look is not written anywhere, so ours are our own (`scripts/streets/creeksigns.py`).
- The 14 green signs over Highway 24 hang where the scan saw them, each as long and as high as there, and most of the signs beside its ramps stand where it saw one (`src/game/guides.ts`). A scan can't read. Which sign leads to which exit follows from where it hangs, the names come from [Caltrans' list of exits](https://dot.ca.gov/-/media/dot-media/programs/safety-programs/documents/exit/calnexus-sr-24-03-2020-a11y.pdf), their order from photo logs of the drive, [east](https://www.aaroads.com/california/ca-024ea.html) and [west](https://www.aaroads.com/california/ca-024wa.html), and the miles from the map, to the nearest quarter. Seven of the ten "Freeway entrance" signs are placed by rule.
- The file has an edge. Inside a band about 64 m wide the hills ease you back along your walk, ride, or flight, and a line 12 m in keeps you on the heightfield. The note you get is that the real hills continue. There is no fail state for wandering, and flight is left intact.
- Cars drive between the painted lines, follow at a distance, stop at red lights and stop signs, and brake for you. Freeway traffic does the same at freeway speed, and changes lanes to pass. People on the paths step around you. Nothing in traffic is allowed to hit you. Cars are solid, parked or moving. Hit one hard and it slides, then finds its place again.
- The reservoir’s surface sits at the height where the elevation data puts its shoreline (134.7 m), which is below the level in the map data.
- Downtown’s landmarks stand on their map outlines: the Park Theater on Golden Gate Way, Plaza Park and the old row behind it (the Wayside Inn, the Geils Building, the Pioneer Store), Postino in the Garrett Building, the Clocktower building, La Fiesta Square, the library and community hall, and the Town Hall Theatre. Earlier builds put the theater and the plaza where a street-address lookup had guessed; both were moved after checking the outlines against photographs. Their size, height and roofs were then matched to the 2018 laser scan, which moved La Fiesta Square’s lookout tower to its Lafayette Circle corner and brought most of the others down by 1 to 5 m. Materials, colors, windows and signs were read from photographs by eye, and the films on the theater’s marquee and posters are made up. Shops inside La Fiesta Square and the Clocktower are the real tenants, but which door is whose is approximate.
- Plaza Park follows the scan to about a third of a metre: the lawn, its two vine pergolas along Moraga Road, the walks, the planters, the statue and the flagpole. The medians of Mt. Diablo Boulevard and the islands in the parking lots are planted where the scan and the aerial photographs show planting, but which shrubs is a guess. The public art comes from the city's list, and the drawing on it is ours: the mural at Oak Hill Road shows the real one's panther, dragon, monarchs and flowers in an arrangement of our own, and the history boxes stand at their real crossings, on a corner that is a guess (`src/game/art.ts`). In the community garden, across the boulevard from the reservoir, 41 raised beds stand where the scan shows them. What grows in them, the fence and the gate are a guess (`src/game/garden.ts`).
- The plan, height, roof shape and roof color of every house and downtown building are measured: all but about 30 of 7,000 houses and other buildings, and all 147 along the streets of downtown, from the 2018 USGS laser scan and two aerial surveys ([how](scripts/roofs/README.md)). Neither sees walls. A house's siding, windows, doors, garage and porch are stand-ins, chosen to suit its plan, its roof and the years its neighborhood was built. 35 downtown buildings follow photographs of their real fronts, and the rest wear a finish picked to suit the street (`src/game/blocks.ts` says which). About one building in twelve, from garden sheds to whole wings of a school, is on no open map, and stands here because the scan saw it. Buildings put up since 2018 are not measured. To set one yourself, edit `style.wall` and `style.awning` on a business in `public/data/businesses.json`. The gas stations are the exception: a map draws a pump canopy as one more building, so `stations.ts` names them, and stands ordinary posts and pumps under the measured roof.
- Outside downtown, 280 schools, churches, shops, offices and apartment buildings stand on their measured outlines with their real names on them, 60 covered walks, carports and solar roofs stand on posts, and the landmarks you steer by have their own shapes: the Park Hotel, the Crosses, the Memorial Gazebo, the welcome signs, the field at Acalanes and five sculptures. Wall colors there are stand-ins picked by the kind of building, and the sculptures follow written descriptions, so they are likenesses ([which is which](scripts/roofs/README.md#landmarks)). Woodbury Highlands, the homes on the hill west of downtown, was built after the scan. Its lanes are real, and its buildings stand in for ones no open map has yet. The line under the street name says which part of town you are in; the parts have no official edges, and `src/game/whereabouts.ts` says where the game draws them.
- Bus 6 calls at its thirteen real stops in the order the real one does, from Via Granada Drive to the BART station and back. Which streets it takes between the Boulevard and the station is our reading of the one-way busway there. It has run since 1980, so 1955 has no stops. A slab of concrete at two of them is ours, where the scan saw no sidewalk to wait on. The timetable is made up, so that nobody waits long.
- 659 wooden poles carry wires along the 42 streets where the laser scan saw some hanging, on the side and at the height it saw them. The 115,000 volt line from Moraga crosses the hills on its own towers. Bus stops, about 100 of the hydrants, the water tanks and the reservoir's docks stand where OpenStreetMap has them; the other 400 hydrants are spaced as a fire code would, and which boats are out is made up ([what is measured](scripts/fixtures/README.md)). The outlet tower in the reservoir is the lower one of summer 2026. The numbers on 5,335 houses and their letterboxes are the county's.
- The map is drawn by the game from its own measurements of the town: hills, woods, streets with their paint, roofs, trees and parked cars ([how](scripts/map/README.md)). It is not a copy of any other map. The 152 shops, schools, parks and landmarks named on it were picked by hand from open data of December 2026, and shops come and go. House numbers are Contra Costa County's.
- The trees are the town's own: 85,903 of them, each standing where the 2018 laser scan saw it, at its measured height and spread and in the color the aerial photographs show. The kind of tree is a guess from its shape. About 2,300 trunks were moved a step to the edge of a street or a wall, and anything planted since 2018 is missing.
- The ground is colored from two aerial surveys with the trees, roofs, cars and shadows taken out, so a lawn, a dry hillside, a dirt lot or a school field is where it really is. One pixel covers 1.4 m, and the blades, soil and asphalt up close are textures.
- Past the edge of the map the real hills go on for 52 km, seen but not walked: Mt. Diablo, Las Trampas, Briones and the bay. They are drawn from elevation data and aerial and satellite pictures, without trees or buildings.
- There is no combat. Finding a place, a view, or a keepsake is the whole reward.
- Memory doors are a scanned layer on top of the mesh town. The shipped plaza capture is a CC BY lion by Renaud, not a survey of the plaza. A real capture replaces it by dropping a file in `public/splats/` and pointing the manifest at that landmark.
- The same terrain draws every year. A building, road, or plant with no `start_year` / `end_year` stays in all of them, so Today matches the untimed town until you wind the clock. Lafayette Station, the tracks and the trains are there from 1973, when BART opened on May 21. The freeway starts in 1957, when Highway 24’s bypass was built through town; before that the highway was Mt. Diablo Boulevard, and the bypass was rebuilt about 1969–70. The reservoir has been here since the dam was finished in 1933 and opened to the public on June 13, 1966, so the shore still chimes in 1955. The city incorporated in July 1968. The 1955 orchard rows, wagon, and cream coupe are placeholder dressing, and the landmarks wear today’s look in 1955 too. The film grade and the quiet street bed are part of that year, and they drop back out in Today.

## Data

Shapes and heights come from the USGS 3DEP laser scan of 2018, colors from USDA aerial photographs, both in the public domain, and names from OpenStreetMap. Curated research lives in `data/` (the brief, the source list, and the GeoJSON). The raw OSM extracts were left out of the repo.

| File | What it holds |
| --- | --- |
| `public/assets/land/height.lft` | The ground, 3 m cells, and what kind of place each spot is |
| `public/assets/streets/{i}_{j}.lft` | One 512 m tile of pavement: asphalt, curbs, sidewalks, paint, stalls and parked cars |
| `public/assets/streets/freeway.lft` | Highway 24 with its bridges and barriers, the BART tracks and the platform |
| `public/data/roads.json` | The line, name, class and lanes of every street and trail, for traffic, routes and the map |
| `public/assets/map/land.webp` | The hills, woods and lawns the map is drawn on |
| `public/data/atlas.json` | Places on the map with their badges, and the outlines of parks, fields and school grounds |
| `public/data/addresses.json` | House numbers by street, for the map's search |
| `public/data/posts.json` | Signals, stop signs, street and creek name signs, lamps, benches and planters |
| `public/data/fixtures.json` | Utility poles and their wires, hydrants, bus stops and the way of bus 6, docks and boats, and the trees that wear December lights |
| `public/data/walked-{n}.lft` | Carries walked streets over from an older road list |
| `public/data/chunks.json` | Source bake for buildings and parking. The game streams the packed tiles instead. |
| `public/data/tileset.json` | OpenMapTiles-style index: zoom, origin, which tiles exist |
| `public/data/tiles/{z}/{x}/{y}.json` | One vector tile: building, transportation, poi, landuse, plus parking and crossings |
| `public/data/homes.json` | Every house outside downtown: where it stands, which way it faces, its style, and the measured roof of each wing |
| `public/data/shops.json` | Every downtown building: its measured wings, roofs, parapets and rooftop machines |
| `public/data/halls.json` | The same for the schools, shops, churches and offices outside downtown, with a look and the names on the front |
| `public/data/water.json` | Reservoir, ponds, creeks |
| `public/data/meta.json` | Names, signals, places, spawn |
| `public/data/pois.json` | Landmark stories generated from `data/pois.geojson` |
| `public/data/businesses.json` | Downtown businesses and the facade colors you can override |
| `data/LAFAYETTE_RESEARCH.md` | Sourced brief. Gaps are marked UNKNOWN or GAP |
| `data/data_sources.csv` | Licenses and endpoints |
| `data/pois.geojson` | 93 POIs: 68 businesses and 25 landmarks |
| `data/HISTORY.md` | Era notes. Public-domain USGS topo URLs are listed there. Lafayette Historical Society photos are rights-reserved and are not in the game |
| `data/history_pois.geojson` | 26 era-tagged places. Five have no geometry and do not chime |
| `public/data/history_pois.geojson` | The same file, fetched at startup for year windows and card copy |
| `public/data/eras.json` | Fallback then-and-now lines. `[Placeholder]` marks an invented look |
| `public/splats/manifest.json` | Where each capture sits, and which landmark anchors it |
| `public/splats/*.spz` | Gaussian splat files. The lion is a placeholder |

### Landmark stories

`python3 scripts/import-research.py` reads `data/pois.geojson` and writes the two public JSON files. A landmark record is `name`, `lat`, `lon`, `history`, `people[{name, role, contribution, source}]`, plus `approximate` when the geocode is low-confidence, interpolated, or only a trail segment. The game also accepts a GeoJSON FeatureCollection, or a wrapper `{ "pois": [...] }` / `{ "places": [...] }`. Research credits use `blurb` for the contribution line.

A landmark inside the heightfield that does not match an existing place becomes its own discovery. Places outside this slice (Briones, the Caldecott Tunnel, Heather Farm, and the far south) stay in the file and do not chime, because the walk cannot reach them yet.

`public/data/history_pois.geojson` is the era pack: 26 features, five with null geometry. The game copies a feature onto a landmark it already knows (the plaza, the Park Theater, Lafayette Station, the library on the veterans hall site, the reservoir) and, when the point is inside the heightfield and not in the water, adds the others as their own stops. Null geometry, the Rancho Acalanes centroid, the Caldecott third bore, the freeway median point, and the lake centroid do not chime. A `start_year` hides a place until that year: BART from 1973, the Highway 24 bypass from 1957, the Lafayette–Moraga Trail from 1974. An `end_year` removes a place only when the use itself ended — the hotel corner in 1925, the cornfield in 1915, Carrie Van Meter’s post office in 1927, and Sacramento Northern passengers in 1941. The dam’s 1933 is the year construction finished, and the Park Theater’s 2005 is the year it closed; both sites stay on the map. Dates come from `data/HISTORY.md`. A sentence with `[Placeholder]` is an invented look, and the card says so. The clock’s other years are in the catalog and not playable yet. A mesh with no years is drawn in every era. The choice of year stays in this browser under `lafayette-days-era`.

USGS historical topo maps (Walnut Creek and Briones Valley 1:24,000, 1947–95; Concord 1:62,500, 1897–1959) are public domain. The GeoPDF links are in `data/HISTORY.md` and can stand in as era ground-truth. They are not painted into the minimap in this slice. Lafayette Historical Society photographs are rights-reserved and are not embedded.

Downtown building footprints are OpenStreetMap, under the ODbL. Houses outside downtown come from Overture Maps (ODbL), which fills the gaps in OpenStreetMap with Microsoft's traced footprints. The shape of every roof is measured from the USGS 3DEP laser scan of 2018, and its color from USDA NAIP aerial photographs, both public domain. Trees come from the same scan, and the colors of the ground from the same photographs. Google imagery is not used.

© OpenStreetMap contributors, available under the [Open Database License](https://opendatacommons.org/licenses/odbl/). Elevation: USGS 3DEP 1 m DEM, public domain, tiles x57y420 and x58y420 from CA_NoCAL_Wildfires_B5b_2018, plus CA_AlamedaCounty_2021_B21 x57y420 on the west. The placeholder lion splat is by Renaud, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), from [superspl.at/scene/56155c3f](https://superspl.at/scene/56155c3f). See `public/data/ATTRIBUTION.txt`.

### Memory captures

The owner’s captures are a first-class layer. Three.js draws them with the same WebGPU renderer as the town, depth-tested against the mesh world so a building in front of a splat still occludes it. One capture is resident at a time. It streams in near its landmark and fades out as you leave. The door opens once the capture is loaded, sorted and compiled, so stepping through does not wait on anything. All the doors share one light that moves, because Three rebuilds every shader in view when the number of lights changes. There is no splat octree in this renderer, so the level of detail is a count budget: the file is stride-sampled down to a cap before it becomes a mesh.

| Picture | WebGPU cap | WebGL fallback cap |
| --- | --- | --- |
| Vivid | 80,000 | 12,000 |
| Balanced | 36,000 | 8,000 |
| Soft | 16,000 | 5,000 |

A record can set a lower `budget` of its own. The WebGL fallback sorts splats on the CPU, which is why that column is smaller. If the frame rate stays under 34, the game still steps the whole picture down, and the splat cap steps with it. The goal is to stay near 60 fps with one doorway live, not to draw every Gaussian in a raw export.

Until the iPhone scans arrive, `public/splats/lion.spz` stands on the plaza lawn. It is a free capture, not Lafayette.

**Capture a landmark**

1. On an iPhone, open Scaniverse or Polycam and walk a slow loop around the spot: the ground, the facade, and the way in. Keep people out of the frame if you can.
2. Export a Gaussian splat as `.spz` if the app offers it, otherwise `.ply` or `.splat`. `.spz` is the smallest.
3. Drop the file in `public/splats/`. Do not put it in a subfolder.
4. Trim it to what the game will draw: `node scripts/trim-splat.mjs scan.spz public/splats/scan.spz 48000`. The rest of a raw export is only download time. The number is the record’s `budget`, 80,000 at most.
5. Add a record to `public/splats/manifest.json`:

```json
{
  "id": "theater-marquee",
  "file": "theater.spz",
  "format": "spz",
  "anchor": "theater",
  "title": "Park Theater",
  "blurb": "The marquee, scanned from the sidewalk.",
  "credit": "Captured on iPhone, Lafayette.",
  "position": [0, 0, 0],
  "rotation": [0, 0, 0],
  "yaw": 0,
  "scale": 1,
  "fitHeight": 8,
  "memoryFitHeight": 14,
  "blendIn": 12,
  "blendOut": 28,
  "stream": 80,
  "budget": 48000
}
```

`anchor` is the place id the game already knows: `plaza`, `theater`, `library`, `cross`, `bart`, `reservoir`, or the slug of a researched landmark inside the heightfield. `position` is meters from that anchor, x east, y up, z south. `rotation` is degrees. `yaw` turns the glowing door. `fitHeight` is how tall the scan stands on the street; `memoryFitHeight` is how tall it stands after you step through. Optional `lat` and `lon` override the anchor point when the scan was taken a few meters off the pin.

5. Reload. The door appears at the landmark. Walk close and the scan fades in. Press E to step into it, and E again at the door behind you to come back. Settings (F3) has a Plaza button that stands you in front of the sample door.

Replace the lion record when the real plaza scan is ready, or leave the lion and add the new landmark beside it. Only the nearest capture within `stream` meters is loaded.

### Houses and downtown buildings

The scripts in `scripts/roofs` measure the town's buildings from the USGS laser scan and write `public/data/homes.json`, `shops.json` and `halls.json`. [Their README](scripts/roofs/README.md) says what to download and how well the result fits.

A building is a set of rectangular wings, each with its own eave height, pitch and sloping sides. `src/game/massing.ts` turns the wings into solids and `src/game/solid.ts` cuts them against one another, so a wall always stops at the underside of the roof above it and nothing hidden is drawn. `src/game/homes.ts` builds houses, in the styles and finishes of `src/game/homeplan.ts`. `src/game/shops.ts` builds downtown, in the finishes of `src/game/blocks.ts`.

Walls, roofs, and glass for the whole town stay in the scene. Doors, trim, driveways, fences, and shrubs are built within about 220 m of the camera on Vivid, 140 m on Balanced, and 90 m on Soft. Outside downtown the game ignores the buildings in the vector tiles, apart from the school campuses and the station.

### Streets, ground, freeway and tracks

[scripts/streets](scripts/streets/README.md) says where they come from, how they were measured and what each file holds. [scripts/forest](scripts/forest/README.md) does the same for the trees, [scripts/map](scripts/map/README.md) for the map in the game, and [scripts/fixtures](scripts/fixtures/README.md) for poles, wires, hydrants, bus stops and docks. A script that needs the streets or the ground reads them with `scripts/town.py`.

### Rebuild the map

`npm run bake` writes a first draft of the map from OpenStreetMap to `.cache/bake`, to compare with and copy from. It never writes to `public/data`, because the game's own files have been measured or put right by hand since. It needs a network connection: it queries the Overpass API and downloads zoom-15 terrain tiles for the bounding box in `scripts/bake-map.mjs`.

`npm run tiles` packs `public/data` into OpenMapTiles-style vector tiles with no network. Layer names follow the [OpenMapTiles schema](https://openmaptiles.org/schema/) (`building`, `transportation`, `poi`, `landuse`). Parking, crossings, and reeds are a Lafayette detail layer a whole-Earth stream would collapse into landcover. Tiles are `{z}/{x}/{y}` in a local meter grid (x east, y south). Downtown, the station, the reservoir, and the overlook are marked rich: parapets, shop fronts, street names, and category pins. The rest of the map stays a clean extrusion so the same reader can later point at a real tile endpoint and keep Lafayette as the dense city layer.

## Build and deploy

```bash
npm run build
npm run preview
```

`vite.config.ts` sets `base: './'`, so `dist/` is a static site. GitHub Pages and Vercel can both host it with no extra rewrite rules. Point the host at `dist` after `npm run build`.

## Stack

Vite, TypeScript, and Three.js. The picture uses a WebGPU renderer and falls back to WebGL2 when the browser needs it. Gaussian splats use that same renderer (`GaussianSplat` in Three r186), so they share the town’s depth and the post stack. WebGPU sorts them on the GPU; WebGL sorts them on the CPU, under a smaller count cap. The look is a sunny, slightly filmic Lafayette: real-scale streets, shopfronts you can see into, modelled cars and people, and hills that turn with the season.

Every tier ends in the same colour grade, worked out in display space so the light, the night, and 1955 read the same on both renderers.

| | Vivid | Balanced | Soft |
| --- | --- | --- | --- |
| Drawn at, longest side | 2×, 1920 px | 1.75×, 1440 px | 1.25×, 1024 px |
| Shadows | 2048, three cascades on desktop WebGPU | 1024 | Contact shade under cars and people only |
| Bloom and edge smoothing | Yes | Yes | No |
| Ambient occlusion | WebGPU | WebGPU | No |
| Reservoir and wet streets | Mirror the hills and the town on WebGPU, the sky on WebGL | The same, a little softer | Mirror the sky |
| Lines of sunlight in fog | WebGPU | WebGPU | No |
| Grass reach | 62 m | 42 m | 26 m |

Computers start on Sharpest and phones on Balanced. If the frame rate drops, the game gives up sharpness first, then shadows and bloom, then a tier, and takes them back when the picture has been smooth for a while. At 30 frames a second it leaves the picture standing for a moment and asks how often the screen wants one: a phone in low-power mode never wants more than 30, so it is left alone. A phone with a 120 Hz screen draws every other frame, which keeps it from getting warm and slowing down.

A page on a phone may only use so much memory, and the browser closes it past that. So the page lets go of its own copy of the big pictures once the graphics card has them, and `again.ts` keeps a way to make each one again for when the card is taken away, as phones do. Street names seen from the air are cut from one sheet of letters (`streetnames.ts`). Settings (F3) has the time of day, the weather, the hills and the picture, plus a list of places. The fps line and the WebGPU adapter dump stay behind `?debug`. `?gpu=webgl` starts on WebGL, `?gpu=lose` drops the device twice so recovery can be checked, and `?gpu=info` prints the adapter line.

The sun follows the real Lafayette solar position. One wind bends the grass, the crowns, the boulevard flags, and Milo’s cape or Juniper’s scarf together. Summer hills go gold, winter hills go green, and spring adds flowers. The skyline is the real one, from Mt. Diablo to the bay, and fades with the distance. At dusk geese cross in a V, the street lamps come on, cars switch on their headlamps, and a full moon rises across from the sunset. In winter the boulevard hangs up its December lights. Settings has a button for each season. The colors, lettering and pieces of the interface are described in [docs/interface.md](docs/interface.md).

At night some 1,300 street and parking-lot lamps, thousands of porches and every lit window light the town as one light (`src/game/lamplight.ts`). What each lamp puts on the ground, with the buildings in its way, is worked out once for each square of 32 m, in quiet moments, and kept in a sheet that also says which way the light comes from. The shaders read that sheet, so a wall, a car or a face is lit from the right side at the price of one lamp. A coarse sheet of the whole town takes over further out, and moving headlamps have a sheet of their own. `src/game/halos.ts` draws the glow around the lamps themselves, all in a few draws.

Rain falls in two curtains around you (`src/game/rain.ts`), one draw each. A coarse map of what is overhead stops it at roofs, bridges and canopies, so it is dry in the station and under the freeway, and it splashes where it lands. Water darkens each material by how much that material drinks, gathers in the low spots of the asphalt, and lies there a minute or so after the rain has gone (`src/game/wet.ts`). A wet street mirrors the last picture that was drawn (`src/game/mirror.ts`), which costs no second look at the town, and lamps, signals and tail lights pull their long streaks across it (`src/game/glints.ts`). When the sun comes out over a wet town, and stands low enough, there is a rainbow across from it, at the angle a real one has.

The fog is the bay's (`src/game/fog.ts`). It comes over the western ridge in the evening, lies on the hills through the night, and is gone by lunch. It is a layer at one height, so from the street it is a ceiling that the hills go up into, and from the air a white sea with the ridges standing out of it. How much of it lies between you and a thing follows from their two heights, which is one short sum and no steps along the way, and in clear weather the shaders skip it. It thins the shadows, spreads the glow of the lamps, and shows the sun's light in lines between the trees. The hours and heights follow the habit of summer fog around the bay and were not measured in Lafayette.

The reservoir is `src/game/water.ts`: three layers of ripples that drift apart so nothing repeats, gusts that run over them, a bed that shows through near the shore, and glitter where the sun stands. Ripples too small for a pixel are not dropped but blur what the water mirrors, which is what a real lake does with distance.

### Loading

The title screen is plain HTML over `public/poster.webp`, a picture of the flyover’s first view, so it is there before the game’s code is. Behind it the game builds the ground and the one tile the boulevard starts on, draws a frame, and fades the picture away. Play can be pressed at any time. If the street is not up yet, it opens as soon as it is.

Everything else is built while the game runs: the tiles close by, then scenery such as the hills and the meadow, then the tiles beyond. `src/game/slices.ts` cuts that work into pieces of a few milliseconds a frame. A finished piece has its shaders compiled and its buffers uploaded before it goes into the scene, so nothing stutters when it appears. Two rules keep that cheap:

- Repeated things use `Instances` (`src/game/instances.ts`), not `THREE.InstancedMesh`, which writes a new shader for every mesh.
- Lights stay on, at zero if need be. Every shader is written for the lights that are on, so switching one off or on rebuilds them all.

If the flyover’s first view changes, take a new picture for `poster.webp` (1280 × 720).

Terrain is one heightfield. Buildings stream by tile. Cars, crowds, trees, lamps, and grass are instanced, and cars and crowns carry a lighter model for the distance.

### Trees, ground and skyline

`scripts/forest` finds the town's trees in the laser scan and makes `public/assets/forest`: where each one stands (442 KB before packing), ten tree meshes in two sizes, their leaves, and pictures of each from 24 sides for the distance. [Its README](scripts/forest/README.md) says how. `src/game/forest.ts` draws them: whole trees close by, lighter ones further off, and pictures past that, faded from one to the next so nothing pops. `src/game/headroom.ts` keeps a map of the streets around you with how low a leaf may hang there, and the shader trims every crown to it, 14 feet over a street. The woods go on past the edge of the map, read off an aerial photograph and built once the town is up.

`scripts/land` makes `public/assets/land`: `ground.py` the colors of the ground, `far.py` the hills beyond the map, `asphalt.py` the grain and the cracks of the roads. Each says at the top what it needs. `src/game/ground.ts` and `src/game/horizon.ts` draw them. In winter one rule in `ground.ts` turns whatever is straw-colored green, near and far.

### Sound

No recordings. `src/game/voices.ts` writes every bird, frog, cricket, bark, creek, train and stretch of traffic from scratch, in a worker, the first time it is needed. `src/game/ambience.ts` decides who is heard: birds sing from real trees, suited to the season and the hour, creeks and the freeway sound from the nearest point of the real ones, and a wall, a car's windows or a memory shuts them out. What you hear from an animal you can see comes from that animal.

### Animals

`src/game/animals` builds each body out of rounded tubes and thin sheets with hinges in them (`flesh.ts`, `birds.ts`, `beasts.ts`), so there is nothing to download, and bends it on the graphics card (`herd.ts`). `kinds.ts` lists them. `fauna.ts` says where each kind lives: every square of town either has a flock or not, the same one each time, and it is put there while you look elsewhere. `flock.ts`, `deer.ts`, `raft.ts`, `sky.ts`, `perched.ts`, `squirrel.ts` and `dog.ts` are how they behave.

### Models

Everything is made by scripts, so it can be changed and rebuilt.

`scripts/cars` makes the ten cars, the helicopter and the wagon from measurements, without a modelling program: `python3 scripts/cars/build.py public/assets/cars`. [Its README](scripts/cars/README.md) says how, and how to add another. `src/game/cars.ts` draws them, `src/game/carpaint.ts` is their paint and glass.

The kids and the people in town run in Blender’s Python module:

```bash
python3 -m venv .venv && .venv/bin/pip install bpy numpy pillow meshoptimizer
```

`scripts/blender/people.py` builds the kids and the townspeople from the CC0 MakeHuman body, skins, clothes and hair. Its header says where to get those and how to run it. Each person is one mesh with one 1024 picture, and the game dyes the clothes and hair per vertex, so five townspeople make a crowd of ten. Drawing somebody new means a new entry in `PEOPLE`. The two kids also have bones for eyes, lids, brows and smile (`alive`), which `src/game/face.ts` moves. What they look at is chosen in `sights.ts`, and how the head and body follow is in `manner.ts`.
