# Poles, wires, hydrants, bus stops and the reservoir's docks

These scripts write `public/data/fixtures.json`, which the game loads once the town is open. The game never runs them.

    pip install numpy scipy opencv-python-headless laspy[lazrs] shapely pyarrow
    python3 -I scripts/map/overture.py base infrastructure geometry,class,subtype,names,source_tags infrastructure.json
    python3 scripts/fixtures/things.py infrastructure.json things.json
    python3 scripts/forest/scan.py <work>                        # the ground, one metre to a cell
    python3 scripts/fixtures/scan.py <work>                      # what hangs in the air; 3 GB to download
    python3 scripts/fixtures/bake.py things.json <work>/lone.npz

`bake.py` takes a few seconds and gives the same file every time. It also marks the street lamps in `posts.json` that
hang on a wooden pole, so the game draws no steel one under them. Run it again after a change to `roads.json`, to the
street tiles or to the lamps.

## What is real, and what is not

| | From |
| --- | --- |
| Which streets have overhead lines, on which side, how high | the 2018 laser scan (USGS 3DEP): a wire shows as a row of single hits in the air |
| Where each pole stands | the scan where it hit one, or a street lamp on the line; about every 43 m in between |
| The line from Moraga over the hills, 115,000 volts | towers from OpenStreetMap, heights from the scan |
| Bus stops, their names, and about 100 hydrants | OpenStreetMap |
| The other 400 or so hydrants | spaced as the fire code asks, at corners where there is one |
| Docks and walkways at the reservoir | OpenStreetMap |
| Which boats are out | made up; rowboats at the north dock and pedal boats at the south one, as in the aerials |
| The outlet tower | the scan's shape, 40 feet shorter, as EBMUD rebuilt it in the summer of 2026 |
| Water tanks (`src/game/tanks.ts`) | OpenStreetMap and the scan |

Under trees the scan does not see wires, so a line is carried on between two places where it does, for up to 460 m.
Mount Diablo Boulevard's lines are underground but for three short pieces in the west. Nothing is taken from Google or
Apple.

## The code

`src/game/wires.ts` stands the poles and hangs the wires, `fixtures.ts` has hydrants, bus stops, tanks and huts,
`shore.ts` the docks, the boats and the tower. A `Deck` in `shore.ts` is a floor somebody can stand on.
