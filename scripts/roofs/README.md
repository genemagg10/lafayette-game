# Roofs from the laser scan

These scripts measure the town's buildings and write `public/data/homes.json` (houses) and
`public/data/shops.json` (downtown). The game never runs them. Run them again only if an outline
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
python3 bake_houses.py && python3 bake_downtown.py
```

The maps are the 7.5-minute US Topo sheets Walnut Creek, Briones Valley, Las Trampas Ridge and
Oakland East, from the USGS National Map. The county's 2022 scan does not reach Lafayette.

## What is measured, and what is not

A building is a set of rectangular wings. For each one the fit finds the plan, the height of the
eaves, the pitch, and which sides slope, by trying every combination against the scan points and
keeping the one that lies closest. All but about 30 of 6,440 houses and all 147 downtown buildings are fitted.
In half of the downtown buildings, 96% or more of the points lie within 25 cm of the drawn roof.

The scan and the photographs look straight down, so they say nothing about walls. Siding, windows,
doors, garages and porches are chosen in `bake_houses.py` and `src/game/homeplan.ts` from the plan,
the pitch, the roofing and the years each neighborhood was built. Downtown's walls come from
photographs where we found one; `src/game/blocks.ts` lists which.

Downtown's tiles leave out 96 houses and small buildings round its edges, so `bake_houses.py` adds those
from Overture's outlines. They were merged into the `homes.json` of December 2026 by hand: a full run after
the streets were measured also shifts 19 driveways and fences elsewhere.

Overhanging trees and anything built since 2018 are the usual reasons for a poor fit. `BY_HAND` in
`bake_downtown.py` holds roofs read off the scan by eye.
