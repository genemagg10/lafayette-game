# The town's trees

These scripts find every tree in Lafayette in a public laser scan and make the files the game
plants from, in `public/assets/forest/`. The game never runs them.

- **Where, how tall, how wide:** the 2018 USGS 3DEP laser scan, `CA_NoCAL_Wildfires_B5b_2018`.
- **Color of each crown:** USDA aerial photographs, as printed on the 2018 and 2021 USGS US Topo maps.
- **Leaf and bark pictures:** [ez-tree](https://github.com/dgreenheck/ez-tree) by Daniel Greenheck, MIT.

```
pip install numpy scipy numba scikit-image opencv-python-headless laspy[lazrs] pillow
python3 scan.py <work>                      # downloads the scan, about 3 GB, ten minutes
python3 survey.py <map data> <work>         # finds the crowns
python3 plant.py <work>                     # trees.lft: 85,914 trees in five bytes each, before the streets were measured
python3 leaves.py <ez-tree textures> <work> # sprays of leaves, from single twigs
python3 bake.py <ez-tree textures> <work>   # models.lft and the pictures
python3 beyond.py <US Topo folder> <work>   # beyond.lft: the woods around the map
```

`trees.lft` in the repository has been corrected in place since, so a fresh run loses that.

`<map data>` holds `ortho_2018.png`, `ortho_2021.png` and `overture-buildings.json`: the same aerial
photographs and outlines the roofs and the ground picture are made from.
`<ez-tree textures>` holds `oak.png`, `ash.png`, `aspen.png`, `pine.png` and `bark.jpg`, saved from its
leaf and bark textures.

## What is measured, and what is not

Position, height, spread and color are measured. The kind of tree is a guess from its shape and where
it stands: wide and low on the open hills is a live oak, narrow and tall is a redwood or a pine, small
is a shrub or a young street tree. A crown much wider than it is tall is split into several trees.
Trunks that fell inside a wall or a road are moved to its edge. When the streets were measured
(`scripts/streets`), 2,346 more were moved off the asphalt and 368 dropped, which leaves 85,518.
The survey skipped whatever stood over a road, so `gaps.py` then went back for the medians and downtown's
sidewalks, and added 430: 85,940 with the few vines, umbrellas and flags taken out that had passed for trees.
`scripts/streets/clear.py` then moved 230 trunks off lanes and trails and dropped 5.
Some trees were none: `solid.py` counts how much of the light went through each crown, and how flat it is. It took out
37 roofs, 15 pieces of the freeway's bridges and 12 of its signs, and left 85,871.
`young.py` planted 51 young trees along the lanes of Woodbury Highlands, which was built after the scan. Where those stand
is a guess. The scan sees a tree by its top, and that can lean over a roof: `clear.py` let 220 trunks that had come up in
a house step out of it and dropped 15 that had no room, which leaves 85,903.
`points.py` fetches the scan's points over any part of town.
Anything else planted since 2018 is missing.

The scan ends with the map, but the woods do not. `beyond.py` learns from the town what a crown looks like on the aerial
photograph and looks for more out to 1.7 km past the edge: 75,000 trees in 23 KB. There a tree stands where leaves cover
its eleven metres of ground, or 22 m further out, and its shape and size are those of some tree in town.
