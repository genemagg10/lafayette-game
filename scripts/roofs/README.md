# Roofs from the laser scan

These scripts measure the town's buildings and write `public/data/homes.json` (houses),
`public/data/shops.json` (downtown) and `public/data/halls.json` (everything else that is not a house). The game never runs them. Run them again only if an outline
changes or a newer scan comes out.

Everything comes from public sources, listed in `public/data/ATTRIBUTION.txt`:

- **Shape and height:** the 2018 USGS 3DEP laser scan, `CA_NoCAL_Wildfires_B5b_2018`.
- **Roof color:** USDA NAIP aerial photographs, as printed on the 2018 and 2021 USGS US Topo maps.
- **Outlines:** Overture Maps for houses, and the game's own OpenStreetMap tiles for downtown.

```
pip install numpy scipy numba shapely pyarrow laspy[lazrs] pillow pymupdf
export ROOFS=~/roofs-work          # about 1 GB of scratch files
python3 outlines.py buildings.parquet
python3 octree.py 14               # which blocks of the scan cover the town
python3 scan.py                    # download them, keeping points near buildings (20 minutes)
python3 aerial.py 2018 && python3 aerial.py 2021   # needs the GeoPDF maps in $ROOFS/topo
python3 houses.py && python3 color.py $ROOFS/fit2.json
python3 downtown.py
python3 bake_houses.py && python3 bake_downtown.py && python3 bake_halls.py
```

The maps are the 7.5-minute US Topo sheets Walnut Creek, Briones Valley, Las Trampas Ridge and
Oakland East, from the USGS National Map. The county's 2022 scan does not reach Lafayette.

## What is measured, and what is not

A building is a set of rectangular wings. For each one the fit finds the plan, the height of the
eaves, the pitch, and which sides slope, by trying every combination against the scan points and
keeping the one that lies closest. All but about 30 of 6,500 houses and other buildings and all 147 downtown buildings are fitted.
In half of the downtown buildings, 96% or more of the points lie within 25 cm of the drawn roof.

The scan and the photographs look straight down, so they say nothing about walls. Siding, windows,
doors, garages and porches are chosen in `bake_houses.py` and `src/game/homeplan.ts` from the plan,
the pitch, the roofing and the years each neighborhood was built. Downtown's walls come from
photographs where we found one; `src/game/blocks.ts` lists which.

Downtown's tiles leave out 96 houses and small buildings round its edges, so `bake_houses.py` adds those
from Overture's outlines.

Overhanging trees and anything built since 2018 are the usual reasons for a poor fit. `BY_HAND` in
`bake_downtown.py` holds roofs read off the scan by eye.

`homes.json` in the repository is an older run of `bake_houses.py` with the buildings of `halls.txt` taken
out and the 96 of downtown added at its end by hand, because the streets it turns houses toward have been
measured again since. A fresh run moves some front doors.

## Schools, shops and churches outside downtown

`halls.txt` lists every building outside the downtown box that is not a house, with its look and the names on
its front. The names are Overture Maps places of December 2026. `bake_halls.py` measures the buildings,
`src/game/halls.ts` gives them walls and signs. Wall colors are stand-ins, chosen by the kind of building;
nobody has checked them against the street yet. Change one in `LOOKS`. Shops come and go: names that Overture marks as
closed, or that the news said had closed by December 2026, are off the signs and the map.

Woodbury Highlands, on the hill west of downtown, went up after the scan, and no open map shows its buildings yet. Its
lanes are OpenStreetMap's. Its homes are a stand-in in `src/game/highlands.ts`. Known are
[99 homes in row houses of two and three stories, town houses and flats, a clubhouse of two stories, and a park with
gardens, bocce and picnic tables](https://lamorindaweekly.com/archive/issue1016/Woodbury-Highlands-to-Offer-99-Housing-Units.html),
and [covered balconies, sundecks and garages](https://www.newhomesource.com/community/ca/lafayette/woodbury-highlands-by-davidon-homes/148903).
Where each building stands and how it looks is a guess.

## Landmarks

`src/game/marks.ts` and `src/game/crosses.ts` draw what no outline describes. Sizes come from the scan
where it saw the thing. Shapes follow written descriptions, so the sculptures are likenesses, not copies.

| Landmark | Stands |
| --- | --- |
| Lafayette Park Hotel | On its scanned outline, with the mansard and two courts read off the scan |
| The Crosses of Lafayette | On the slope the memorial's outline covers. About 2,000 markers in rows, not one for one |
| Memorial Gazebo | Where the scan shows its roof, by Golden Gate Way |
| Acalanes field and track | On the lines in the aerial photographs |
| Church towers and crosses | Where the scan has their tops |
| Welcome signs (Oak Hill, Pleasant Hill and Acalanes Roads) | The roads are known. The exact spot is the nearest clear ground |
| Woodbury Highlands' sign and park | The sign stands on the island where its lanes part. The place of the park is a guess |
| Sculptures: Over Easy, The Brant, Komorebi, Friendly Gathering, Blossoms | At the corner or the front each is listed for, on the nearest clear ground |
| Cemetery | Its real grounds. The stones are placed by chance and carry no names |
