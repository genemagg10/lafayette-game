# The town's streets, ground, freeway and tracks

What this folder is about: every patch of asphalt in Lafayette in the shape a public laser scan saw it, with
its curbs, sidewalks and paint, the ground it lies on, Highway 24 with its bridges, and BART through the middle.

The scripts that first measured it are working notes, not tidied yet, so this describes the steps and the files.
Steps 9 and up have their scripts here. The game never runs them.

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
11. **Clear lanes.** `clear.py` moves lanes that strayed off the asphalt, over a median or through a house back onto
   open road, each on its own side, then moves trunks, signs, signals, lamps, poles and hydrants out of the lanes,
   those of the freeway too, off the trails and out of the walls. A parked car with a trunk or a post in it goes. It can
   be run again after any change to the streets.
12. **Lamps in the lots.** `lots.py` puts 319 lamps at the heads of the stall rows, about 25 m apart. Neither the map
   nor the scan has them, so they are a guess, and it can be run again.

13. **The boulevard by the Oakwood club.** The first survey had taken the long median there for the edge of the
   street. `oakwood.py` put back the outer lane on both sides, with its lines and its traffic, once.
14. **Islands and medians again.** The first survey measured them against the 3 m ground, so the crown of a narrow
   street passed for one, and planted beds stood in the middle that nobody built. `islands.py` measures against the
   asphalt around each spot and looks for a curb. 244 islands got the outline the scan saw, 133 are new, 255 stayed
   and 187 went. What neither the scan nor the photographs deny stays.
15. **Streets and ramps.** `patch.py` paves the slivers of bare ground between a street and a freeway ramp, drops
   scraps of asphalt beside the freeway, puts in the island with the signals at the ramp to Pleasant Hill Road, and
   gives Mt. Diablo Boulevard its edge by the community garden, where a tree had hidden it.
   `ramps.py` takes away the curbs and the line of dirt that ran across the foot of a ramp.
16. **Sidewalks.** `walks.py` compares each with two aerials: plants have a color, concrete has not. Walks of 3 to 5 m
   in front of houses became narrower, and islands with plants on them became beds.
17. **Middles.** `middles.py` gives narrow pavement points in its middle, so that not all of it counts as its edge.
18. **Parking stalls.** A row of parked cars hides the asphalt under it, so 250 rows lay partly on grass. `stalls.py`
   follows the ground from the aisle to the first curb and paves 6,900 m2 that far. 255 stalls went: they climbed a
   bank, lay on the freeway or crossed another row. 610 parked cars stood on beds and sidewalks. They rolled back
   between the curbs, or went where there was no room.
19. **Creeks.** Cells of 3 m, and trees too thick for the laser, had filled in 29% of the beds. `creeks.py` lets the
   water only ever fall on its way downstream and digs the ground out below it, but not under a street, a trail or a
   house. The game digs out the creeks under its bridges itself (`src/game/bridges.ts`).
20. **Creek signs.** `creeksigns.py` finds where a street with a name, a trail or a walk crosses a creek with a name
    and stands a sign on the closest free ground beside it.
21. **Streets under the freeway.** The first survey led five of them through there at half their width. The laser did
    reach them, through the gaps between the decks, and `below.py` lays them as wide as it found them.
22. **The barrier in the middle.** It wound from one metre beside the yellow line to seven and back. `barriers.py`
    follows its row of hits through the scan, 3.5 m from the line, and paves the shoulder up to it. Five stretches have
    none. Barriers and rails elsewhere that the laser never hit are gone.
23. **The bridges.** `spans.py` lays all 22 decks again between the edges that the laser hit, with the gaps between
    them, their girders and columns.
24. **Lane lines of the freeway.** `stripes.py` closes their gaps, takes out what the first survey took for lines, and
    paints the crossings at the ramps.
25. **The ground under the freeway.** `bed.py` lowers cells of 3 m that came through the asphalt where the road runs in
    a cut or along a bank.
26. **Bare earth.** The first survey took level, dry ground beside a road for asphalt. On the photographs ten such
    places have the color of earth, and to the laser they are as bright as a meadow. `earth.py` gives each of them back
    what is really paved on it: nothing, or a lane. The hill that Woodbury Highlands is built on gets the lanes that
    OpenStreetMap has there.
27. **Heights.** Where trees or cars had hidden the end of a driveway, the survey led it up banks and ridges that are not
    there, by up to 6.6 m. `settle.py` puts 18 such places back on the scan's own ground.
28. **Sidewalks by the shops.** Under street trees the survey missed six of them on Mt. Diablo Boulevard and Moraga Road,
    and paved the street up to the walls. `fronts.py` lays 610 m2 of sidewalk there, along the curb the scan shows, two
    walks at Acalanes High, planted strips beside two parking lots and a house, and what was made new round the
    classrooms of 2019 at Lafayette Elementary, from the photograph of 2021. Where a street and a parking lot had run
    together, 30 strips of sidewalk and lawn part them again, 3,300 m2, open where a driveway goes through.
29. **Onto the ground.** The corners of the asphalt lie on the ground, but a crest between them came through it as a patch
    of grass, at 869 spots. `drape.py` puts another corner on each such crest, and points on the edges in between. It
    does the same for the lines painted on the asphalt, cuts off the 350 m of them that ran on over curbs and grass, and
    moves a line that ran along a gutter onto the asphalt beside it, 400 m in 82 places.
30. **Medians.** Many here are no wider than a person is long, and the first survey missed them, or took a median and the
    turn lane beside it for one wide island. In the scan they are a strip ten centimetres higher than the street.
    `strips.py` lays 29 of them between the curbs traced there, 1,800 m2, and paves 2,100 m2 of turn lanes beside them.
31. **Paint.** `marks.py` puts it where the scan is bright: every word and arrow on Mt. Diablo Boulevard, Pleasant Hill
    Road, Deer Hill Road, Moraga Road and 1st Street, and a yellow line at each edge of a turn lane instead of one down
    its middle. The line between two lanes is mostly a row of dots there, which the laser misses. Averaged over ten
    metres of street it shows after all, in 30 of 33 places less than 0.3 m from the middle between the lines beside
    it. So 4 km of these lines that were missing run in the middle, and 2 km that had strayed from it are back. Every
    other line, 72 km of them, was then held against the asphalt on both sides of it: 14 km of white ones are not in
    the scan and are gone, and those between two directions of traffic are yellow. So were the stop lines and each
    STOP: of the 457 lines of the first survey 248 are left, each across its own lane. The words before a school are
    yellow. `marks.json` has it all; a line there takes the place of the one beside it.
32. **Side by side.** The lanes in `roads.json` were measured from the asphalt alone. On 12 km of Pleasant Hill Road, Deer
    Hill Road and the boulevard that sent all cars down the dashes between two lanes. `abreast.py` reads the paint and
    gives each file of cars the middle of its own lane.
33. **Out of the walls.** No map shows the buildings that `scripts/roofs/unseen.py` adds, so the first survey had paved
    through some. `walls.py` takes 2,700 m2 of asphalt out of them, with a metre of garden round each house.
34. **Under the solar roofs.** The laser never saw the ground below BART's, Acalanes High's and the library's, so grass grew
    there. The edges of the roofs give the rows away, the lines that stick out from under them the stalls, and the
    photograph from 2018 shows the lots before the roofs stood. `shade.py` paves the rows, paints and fills them, and
    lays the islands at their ends.
35. **The lines of the two-lane roads.** On the photographs the first survey lost them under every tree, and often went on
    along the wrong one. `twolane.py` looks for the yellow line and the white ones along both edges together, down the
    whole road at once, on 20 km of 18 roads. Averaged over twelve metres they show in the scan almost everywhere. Its
    traffic drives in the middle between them. Across the mouth of a side street a white line only runs where it shows.
36. **As wide as they are.** Dry earth beside a road is as level as the road, so the first survey had paved it, on both
    sides. `verges.py` measures where the asphalt ends on those 20 km: the earth beyond is brighter, and a curb is a step.
    It takes 27,700 m2 off the verges, paves 4,600 m2 that were missing under the lines, and keeps every mouth and
    driveway. 51 trees that the wide roads had pushed away stand again where the scan saw them.
37. **Walks and paths beside them.** The same bright earth had been taken for sidewalks. `sidewalks.py` lays those that
    are there, among them the asphalt paths along Happy Valley Road and Upper Happy Valley Road, and takes away the rest.
    Concrete and asphalt are flat to a centimetre in the scan and gray on the photographs, and the city's Walkways Plan
    says which streets have a walk, and on which side.

38. **From tile to tile.** Along 660 m of the seams between two tiles the asphalt of one ended a few centimetres early,
    and the ground showed as a pale hairline right across the road. `seams.py` closes those cracks, gives both tiles the
    same points on their seam, and takes away the bump of up to 13 cm that many streets had there.
39. **What the first survey left out.** It took a street for asphalt only where the scan showed enough of it, so 189 rows of
    the map ran over bare ground. Looked at one by one, smooth and dark in the scan or gray on the photographs, about 135
    of them are paved: Visitor Center Road at the reservoir with its loop, long drives in the hills, the lanes between the
    apartments by the freeway, the lot of the glass offices, and one downtown behind a bridge of its own. `gaps.json`
    holds their outlines, 55,000 m2, with their islands, curbs and stalls. `gaps.py` paves them, each as light or dark as
    the scan shows it, and `middles.py` after it gives the narrow ones points along their middle. One is younger than the
    scan: the path that the city laid in 2025 between Springhill Elementary School and the lot at Briones, 8 feet wide,
    with a fence along the road (`src/game/railfence.ts`). Its ends are known, and where it runs between them is a guess.
40. **Side streets, as wide as they are.** Most of them run under trees. The first survey kept what it saw of them between
    the leaves, half the width or an edge with a bite out of it, and where it saw nothing it went by the line of the map,
    which in the hills lies up to 8 m beside the road. Both edges of all 160 km were measured again in the scan, metre by
    metre, and the whole town was searched for round ends and parking bays that were missing. Where the first survey was
    off by more than half a metre, `sides.json` has outlines of what to pave and what to take away. A second look went by
    how level the ground is as well as by how dark, because a road is flat to a centimetre and earth under leaves is not.
    It took the two edges of each street from end to end that have the most road between them and the most ground beside
    them. That moved another 25 km of edge on 250 streets, by 1.4 m on average. Sweet Drive and a part of Glenside
    Drive had been half as wide as they are, because one half was freshly paved and darker than the other. `sides.py`
    lays all of it, 49,000 m2 more and 33,000 m2 less, with the curb and the walk of the old edge next to it, and moves
    the traffic along. Where the line of the map ran beside the asphalt, `lines.py` moves its points to the middle of the
    road, because names, walked streets and travellers go by that line.
41. **Curbs and sidewalks of the side streets.** The first survey put a curb wherever the ground beside the asphalt lay
    higher. In the hills that is one side of nearly every road, and many a real curb looked like level ground to it. With
    all points of the scan from 40 m along an edge laid on top of each other a real one is easy to tell: a gutter of
    bright concrete, a step of 8 to 13 cm within half a metre, and level ground behind it. `curbs.json` has the line of
    each, 52 km in 452 pieces, with the width of the walk behind it. `curbs.py` paves the streets up to them, 43,000 m2,
    lays 39 km of curb and 11 km of walk that were missing, and takes 96 km of curb and 30 km of walk away that nobody
    ever built.
42. **No slits.** The edges of medians, sidewalks and streets come from different steps. Where two of them should have
    been one, a strip of asphalt half a metre wide stayed between them, across the two halves of a median or behind the
    bed at the edge of a lot. In the scan the ground goes on in all of them. `slits.py` closes 199, 252 m2.
43. **No teeth.** Where the edge from one step met that from another, it doubled back on itself for a metre, left a cut
    in the asphalt as thin as a hair, or jumped a metre to the side: from the driver's place a brown notch in the road.
    `even.py` paves 170 such cuts, takes 355 corners out and lets the edge go over gently in 250 places. Curbs keep
    their corners.
44. **No gaps between sidewalks.** Where two walks meet at an odd corner, a bare triangle was left between them. How far
    a walk goes is settled in the game, see below, so `scraps.mjs` lays them all as the game does. `scraps.py` takes
    what stays open in the middle of a walk, 197 gaps with 112 m2, and puts each into the tile as a shape that is paved
    with it. What lies behind the walk of an island, 25 beds, goes in as shapes that are planted.
45. **As level as they are.** The first survey levelled the ground across each street it knew. Since then streets were
    moved, made wider or added, and in the hills their edges climbed a bank or hung over one. `level.py` takes every
    corner of the 3 m grid under a street or a lot to where the asphalt fits the scan best, all of them at once, 242,000
    of them by more than 5 cm and up to 1.1 m. Half of the asphalt is now less than 1.3 cm off the scan instead of 6,
    and 99% of it less than 18 cm instead of 37. Streets lean into their bends as they really do.
46. **Out of the gutters.** Trees, signs and lamps were found to half a metre, and the edges of the streets were laid
    after them, so 1,900 trunks stood with one foot in the gutter, and 87 signs and signals and 174 lamps in it.
    `aside.py` steps each to the nearest place behind the curb, at most a metre and a half away. What stood where cars
    drive, 11 trees, 12 lamps and a stop sign, and every bench, flower pot and hydrant on asphalt goes to the nearest
    side, up to seven metres.
47. **Corners and islands.** Where a sidewalk has the gray of the street, only its height tells them apart. With the
    heights of the scan lit from the side, a curb of 8 to 15 cm is a clear line. `corners.json` has the line, or the
    outline, of 26 places where one ran through the middle of our asphalt, or where the asphalt went on behind ours,
    such as the corner by the BART lot. `corners.py` lays them.
48. **Crosswalks from curb to curb.** They had been measured from their paint, which wears off at the ends, and stopped
    2 to 4 m short of the curb or ran on over an island. `crosswalks.json` is the one list of them, 221: the style, the
    width and the middle line, each read again off the scan. `crosswalks.py` takes both sides of each to the curb by
    plain rules, lets the curb down there, with a yellow bumpy pad, and stops lane lines in front of it. Brick ones
    have no white lines, but for those of Golden Gate Way and 1st Street, and their bricks fill the corner where two
    of them meet, up to the curb.
49. **Where cars stop.** The first survey put a stop sign on many roads that go straight on, and in a roundabout.
    `stopsigns.json` says which of them nothing speaks for, neither paint nor the open map: 58 are gone. It also moves
    16 to the lane that has the STOP on it and puts up 27 that were missing. `halts.py` then finds the stop line in
    front of each light and sign, or else the crosswalk, so that cars wait there and not on it, and the lanes that each
    sign speaks to, so that nobody stops for the sign of the next lane.
50. **The words that were missing.** The first survey read what lies on the big roads. With all our paint taken away from
    the scan, the bright spots that stay are what it missed. Read one by one they were some 160 words and arrows: the
    yellow SLOW SCHOOL XING on both sides of the schools, SIGNAL AHEAD, KEEP CLEAR, and the STOP at the end of side
    streets. 98 painted lines that had broken off for a metre or two go on again, and 22 stop lines that were a gutter
    or the edge line of the road ahead are gone. All of it is in `marks.json`, so `marks.py` lays it.

After any change to the streets run `below.py`, `barriers.py`, `spans.py`, `stripes.py`, `bed.py`, `stalls.py`,
`islands.py`, `patch.py`, `walks.py`, `shade.py`, `gaps.py`, `sides.py`, `lines.py`, `fronts.py`, `strips.py`,
`walls.py`, `verges.py`, `sidewalks.py`, `curbs.py`, `corners.py`, `marks.py`, `abreast.py`, `twolane.py`,
`level.py`, `creeks.py`, `ramps.py`, `slits.py`, `even.py`, `middles.py`, `seams.py`, `crosswalks.py`, `drape.py`,
`stalls.py` without the heights, which only moves cars, `scraps.py`, `scripts/fixtures/bake.py`, `stopsigns.py`,
`clear.py`, `aside.py`, `halts.py` and `scripts/fixtures/stays.py`, in this order. After a change to the freeway
alone the second to the fifth and the last four are enough, and after one to the ground alone `creeks.py` and what
follows it. All of them can be run again, and so can `earth.py`, `settle.py` and `creeksigns.py`. The color of the
ground follows the edge of the asphalt, so where a street got narrower, `scripts/land/ground.py` belongs to it too.
How far a sidewalk really goes is settled in the game: `fit` in `pavement.ts` stops each one where the walk across
from it begins, and paves small islands from curb to curb.

**Does it make sense?** Each thing was measured by itself and may be right to half a metre, while two of them
together are nonsense: a lamp in the gutter, a crosswalk that ends in the street, a car that waits on it. So at the
end run `scripts/rules.py`. It walks through the whole town in 15 seconds, holds everything against eight plain
rules, which are written at its top, and prints each place that breaks one.

## The files

| File | What it holds |
| --- | --- |
| `public/assets/streets/{i}_{j}.lft` | One 512 m tile: a mesh of asphalt, what borders each metre of its rim, its paint, stalls and parked cars. Read by `pavement.ts` and `paint.ts` |
| `public/assets/streets/freeway.lft` | Pavement, decks, barriers and columns of the freeway, its lines, the tracks, and the platform. Read by `freeway.ts` and `bart.ts` |
| `public/assets/land/height.lft` | The ground, 3 m cells, and what kind of place each 13 m is. Read by `height.ts` and, for scripts, `scripts/town.py` |
| `public/data/roads.json` | A row for each block or so: `n` name, `t` class, `w` width, `s` sidewalk, `o` one way, `d` path. `p` is x and z in decimetres, each less the one before. `y` is height in centimetres where the road leaves the ground. `l` is where the lanes run: decimetres right of the way each goes, every 10 m, for the left and right lane onward, then back |
| `public/data/posts.json` | Signals, stop signs, street and creek name signs, lamps, benches and planters |
| `public/data/walked-{n}.lft` | For someone who walked streets on an older road list of `n` stretches: which of them each new stretch lies on. Make one whenever `roads.json` changes, or their walked streets are lost |

In `freeway.lft` everything is in centimetres from the map's north-west corner, the first point of a list whole and
the rest as steps, in the order x, z, y. The rims have the outside on their left.

## What is measured, and what is not

Pavement, curbs, lines, stalls, bridges, tracks and the fence beside them are where the scan saw them in 2018.
Anything repaved, restriped or rebuilt since then is missing, but for the lanes of Woodbury Highlands. Sidewalks
that the scan shows poorly get an ordinary width. Islands under thick trees, where the scan saw no curb, keep the
rough outline of the first survey. The timing of the signals, the traffic, the trains and the lamps in parking lots
are made up.
