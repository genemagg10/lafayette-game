# The map in the game

What this folder is about: the big map, the round one in the corner, and the directions. The game draws the map
itself, live, from the files the town is built from, so the two always agree. These scripts only prepare what the
town does not need: the painted ground, the names of places, and the house numbers.

## What is drawn from what

| On the map | From |
| --- | --- |
| Hills, woods, lawns | `public/assets/map/land.webp`, painted by `land.py` from the 3 m ground, the surveyed trees and the houses |
| Streets, trails, names | `public/data/roads.json` |
| Asphalt, curbs, paint, stalls, parked cars | `public/assets/streets`, from close up |
| Roofs | `public/data/homes.json`, `shops.json` and `halls.json`, shaded by the way each slope faces |
| Trees | `public/assets/forest` |
| Freeway, BART | `public/assets/streets/freeway.lft` |
| Badges, parks, fields | `public/data/atlas.json`, written by `atlas.py` |
| House numbers | `public/data/addresses.json`, written by `atlas.py` |

## Where the rest comes from

- **Places:** `places.txt`, 155 of them, picked by hand from the 1,500 or so that Overture Maps lists here
  (CDLA Permissive 2.0; Apache 2.0 for the records from Foursquare). Edit that file to add or move one, then run
  `atlas.py`. A place without coordinates stands where the game puts its sign.
- **Parks, fields, school grounds:** Overture Maps land use, from OpenStreetMap (ODbL).
- **House numbers:** Contra Costa County's addresses, by way of Overture Maps, public domain.
- **Icons:** [Lucide](https://lucide.dev) (ISC), and a few drawn here where it has none.

Nothing is taken from Google or Apple.

## Running them

    pip install numpy scipy opencv-python-headless pillow shapely pyarrow
    python3 scripts/map/land.py public/assets/map
    python3 -I scripts/map/overture.py base land_use geometry,class,names,surface raw/land_use.json
    python3 -I scripts/map/overture.py addresses address geometry,number,street raw/addresses.json
    python3 -I scripts/map/atlas.py raw public/data
    npm pack lucide-static && tar xzf lucide-static-*.tgz && python3 scripts/map/icons.py package/icons

Run `land.py` again after a change to the ground, the trees or the houses.

## The code

All in `src/game/map`: `chart.ts` paints, `names.ts` writes the names so that none touch, `sheet.ts` is the big map
and its cards, `mini.ts` the round one, `find.ts` the search, `guide.ts` the turn sign. `src/game/route.ts` finds the
way, `trip.ts` follows it, and `chevrons.ts` lays the arrows on the road.
