# Poles, wires, hydrants, bus stops, the reservoir's docks and December's lights

These scripts write `public/data/fixtures.json`, which the game loads once the town is open. The game never runs them.

    pip install numpy scipy opencv-python-headless laspy[lazrs] shapely pyarrow
    python3 -I scripts/map/overture.py base infrastructure geometry,class,subtype,names,source_tags infrastructure.json
    python3 scripts/fixtures/things.py infrastructure.json things.json
    python3 scripts/forest/scan.py <work>                        # the ground, one metre to a cell
    python3 scripts/fixtures/scan.py <work>                      # what hangs in the air; 3 GB to download
    python3 scripts/fixtures/bake.py things.json <work>/lone.npz
    python3 scripts/fixtures/stays.py homes.json                 # the wires that hold up the last pole of a line
    python3 scripts/fixtures/strings.py                          # which trees wear lights in December

`bake.py` takes a minute and gives the same file every time. It also marks the street lamps in `posts.json` that
hang on a wooden pole, so the game draws no steel one under them. Run it again after a change to `roads.json`, to the
street tiles or to the lamps. `strings.py` only needs the game's own files. Run it again after a change to the trees.
`stays.py` comes after `scripts/streets/aside.py`, which may move a pole. Its header says what is in `homes.json`.

## What is real, and what is not

| | From |
| --- | --- |
| Which streets have overhead lines, on which side, how high | the 2018 laser scan (USGS 3DEP): a wire shows as a row of single hits in the air |
| Where each pole stands | the scan where it hit one, or a street lamp on the line; about every 43 m in between |
| The wires that hold up the last pole of a line | made up, by rules: 85 of the 114 ends have bare ground for the anchor, off the street, the sidewalk and the drives |
| The line from Moraga over the hills, 115,000 volts | towers from OpenStreetMap, heights from the scan |
| Bus stops, their names, and about 100 hydrants | OpenStreetMap |
| Where bus 6 stops, and in what order | OpenStreetMap, and County Connection's [route map](https://countyconnection.com/wp-content/uploads/maps/6.pdf) |
| The streets it takes between the Boulevard and BART | read off the one-way busway: up Happy Valley Road, back down Oak Hill Road |
| The other 400 or so hydrants | spaced as the fire code asks, at corners where there is one |
| Docks and walkways at the reservoir | OpenStreetMap |
| Which boats are out | made up; rowboats at the north dock and pedal boats at the south one, as in the aerials |
| The outlet tower | the scan's shape, 40 feet shorter, as EBMUD rebuilt it in the summer of 2026 |
| Water tanks (`src/game/tanks.ts`) | OpenStreetMap and the scan |
| White lights in the trees on Mt. Diablo Boulevard's islands, Dolores Drive to Brown Avenue | the [Lamorinda Weekly](https://lamorindaweekly.com/archive/issue0920/More-Sparkle-in-Downtown-Lafayette.html), which also gives the season: the weekend before Thanksgiving to New Year's |
| The redwood in front of Diablo Foods | [the same paper](https://lamorindaweekly.com/archive/issue1319/Thousands-of-lights-adorn-historic-tree.html); its place and height from the aerials and the scan |
| Which tree on the plaza is lit | made up: [one is](https://lamorindaweekly.com/archive/issue1420/Lafayette-lights-up-with-Holiday-cheer.html), but nobody says which |

Under trees the scan does not see wires, so a line is carried on between two places where it does, for up to 460 m.
Only two lines cross Highway 24. The rest pass it underground.
Mount Diablo Boulevard's lines are underground but for three short pieces in the west. Nothing is taken from Google or
Apple.

## The code

`bus.py` lays the line that a bus's front axle follows. It takes the lanes from `roads.json`, bends in to the curb at each
stop, pulls a bus of 12 metres along it, and moves the line over wherever the tail would cut a curb or swing across the
middle of the road. It prints how far each door ends up from its sign.

`src/game/wires.ts` stands the poles and hangs the wires, `fixtures.ts` has hydrants, bus stops, tanks and huts,
`shore.ts` the docks, the boats and the tower, `strings.ts` hangs December's lights in the trees, `buses.ts` drives the buses and `passenger.ts` is the seat. A `Deck` in `shore.ts` is a floor somebody can stand on.
