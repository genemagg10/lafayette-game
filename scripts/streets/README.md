# The town's streets, ground, freeway and tracks

What this folder is about: every patch of asphalt in Lafayette in the shape a public laser scan saw it, with
its curbs, sidewalks and paint, the ground it lies on, Highway 24 with its bridges, and BART through the middle.

The scripts that first measured it are working notes, not tidied yet, so this describes the steps and the files.
Only step 9 has its scripts here. The game never runs them.

## Where it comes from

- **Shape and height:** the 2018 USGS 3DEP laser scan, `CA_NoCAL_Wildfires_B5b_2018`, public domain. Asphalt
  reflects little of the laser and paint and concrete reflect a lot, so the scan shows pavement, lane lines,
  crosswalks, parking stalls and even most parked cars, by night and under trees.
- **Color and a second look:** USDA aerial photographs printed on the 2018 and 2021 USGS US Topo maps, public domain.
- **Names, classes, one-way streets, signals and bus stops:** © OpenStreetMap contributors, ODbL.

Nothing is taken from Google or Apple.

## How it is done

1. **Asphalt.** Half-metre pictures of how the ground reflects, how level it is, and what stands on it.
2. **Edges.** Along every street, both edges of the pavement, the curb, and the sidewalk behind it.
3. **Lines.** Painted lines are followed from their clearest stretch in both directions until they are gone, then
   sorted into center lines, lane lines, edge lines, bike lanes, stop bars, crosswalks and turn arrows. The 63
   signals were placed by hand from the pictures.
4. **Outlines.** One outline for each stretch, with corners, cul-de-sacs, medians, islands and parking lots, and
   the stalls fitted to the painted teeth and the parked cars together.
5. **Freeway and tracks.** Each carriageway and ramp with its own height and fall, the bridges with their columns,
   the median, both tracks, the pocket track and the platform.
6. **Ground.** A 3 m grid of bare earth. Streets are level across and smooth along, creeks run in their channels,
   and nothing pokes through the pavement of the freeway.
7. **Lanes.** The middle of every through lane on the streets that have lines, so cars drive between them.
8. **Trees and posts.** 2,346 trunks that stood on the new asphalt were moved to its edge and 368 were dropped.
9. **Downtown again.** `medians.py` put the planted medians of Mt. Diablo Boulevard through downtown, where the
   height of the road surface shows them, `lanes.py` moved the traffic beside them into the painted lanes, and
   `deck.py` took the parking deck on Golden Gate Way out of the bare ground. All three change the files below in
   place and were run once, in that order.
10. **The dam.** The parking lot along the top of the reservoir's dam stopped at the edge of tile 3_4. `dam.py` drew
   the rest of it into tile 3_5 from the 2018 and 2021 aerials, and evened out the bank at the waterline, once.
11. **Clear lanes.** `clear.py` moves lanes that strayed off the asphalt back onto it, then moves trunks, signs,
   poles and hydrants out of the lanes and off the trails: 184 streets, 230 trees and about 70 posts, poles and hydrants. It can be run
   again after any change to the streets. Bake the bus line of `fixtures.json` again after it.
12. **Lamps in the lots.** `lots.py` puts 319 lamps at the heads of the stall rows, about 25 m apart. Neither the map
   nor the scan has them, so they are a guess, and it can be run again.

## The files

| File | What it holds |
| --- | --- |
| `public/assets/streets/{i}_{j}.lft` | One 512 m tile: a mesh of asphalt, what borders each metre of its rim, its paint, stalls and parked cars. Read by `pavement.ts` and `paint.ts` |
| `public/assets/streets/freeway.lft` | Pavement, decks, barriers and columns of the freeway, its lines, the tracks, and the platform. Read by `freeway.ts` and `bart.ts` |
| `public/assets/land/height.lft` | The ground, 3 m cells, and what kind of place each 13 m is. Read by `height.ts` and, for scripts, `scripts/town.py` |
| `public/data/roads.json` | A row for each block or so: `n` name, `t` class, `w` width, `s` sidewalk, `o` one way, `d` path. `p` is x and z in decimetres, each less the one before. `y` is height in centimetres where the road leaves the ground. `l` is where the lanes run: decimetres right of the way each goes, every 10 m, for the left and right lane onward, then back |
| `public/data/posts.json` | Signals, stop signs, street name signs, lamps, benches and planters |
| `public/data/walked-{n}.lft` | For someone who walked streets on an older road list of `n` stretches: which of them each new stretch lies on. Make one whenever `roads.json` changes, or their walked streets are lost |

In `freeway.lft` everything is in centimetres from the map's north-west corner, the first point of a list whole and
the rest as steps, in the order x, z, y. The rims have the outside on their left.

## What is measured, and what is not

Pavement, curbs, lines, stalls, bridges and tracks are where the scan saw them in 2018. Anything repaved,
restriped or rebuilt since then is missing. Sidewalks that the scan shows poorly get an ordinary width. The
timing of the signals, the traffic, the trains and the lamps in parking lots are made up.
