# Cars, the helicopter and the wagon

```bash
npm ci
pip install numpy scipy scikit-image meshoptimizer trimesh embreex
python3 scripts/cars/build.py public/assets/cars            # all of them, two minutes
python3 scripts/cars/build.py public/assets/cars suv bus    # or some
```

Every body is a formula rather than a cage of points: how far a place is from the surface, put together from a dozen curves (`body.py`). So each panel is smooth, each edge has the radius it is given, and reflections run clean along a door.

1. `form.py` turns the formula into triangles, then cuts them exactly along every line that matters: windows, lamps, the gaps round doors and hood.
2. `parts.py` adds wheels, mirrors, handles, plates, seats, a dashboard and a driver.
3. `thin.mjs` takes away the triangles that nobody would miss, keeping lamps round.
4. `build.py` works out how much sky each corner sees, and saves everything with 13-bit places.

A car file holds `body`, `glass` and `wheel` for the nearest few, `mid` (5,200 triangles), `far` (2,000) and `low` (300) for the rest, and in `extras` its sizes and where the driver sits.

- **Another car:** add an entry to `KINDS` in `kinds.py`, then its name to `CAR_KINDS`, `MIX` and `FEEL` in the game. They are nobody's real make, and should stay that way.
- **Another surface:** a line in `look.py`, at the end, for the order counts.
- **The helicopter and wagon** are in `craft.py`. The game sets the helicopter's skids down at 0.24 m.
- The bus is 12.1 m long and 2.56 m wide, with its doors on the right. The game shows one of the two places on its front sign and lights it inside after dark, both by the fourth value of `paint` (`src/game/carpaint.ts`).
