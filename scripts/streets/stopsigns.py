"""Stop signs: takes the false ones away and puts up the ones that were missing.

    pip install numpy
    python3 scripts/streets/stopsigns.py        # after marks.py, before clear.py and halts.py

The survey put a stop sign wherever two streets meet, on every arm that it held for the smaller one. Some of those
stood on roads that go straight on, such as Moraga Road, and in a roundabout, and cars stopped there for no reason.
`stopsigns.json` has the outcome of a look at every one of them: in the 2018 scan a stop shows by its line and by the
word on the asphalt, and the open map knows a quarter of the signs.

    gone   x and z of a sign that has nothing to speak for it
    more   x, z, the way its traffic runs in degrees, that street and the one ahead

It can be run again. Two signs at one place for the same traffic become one.
"""
import json
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve()
POSTS = HERE.parents[2] / "public/data/posts.json"
NEAR = 4
"""Metres within which a sign of the list is the one that stands there: `clear.py` may have moved it a little."""


def turn(a, b):
    return abs((a - b + 180) % 360 - 180)


def main():
    posts, table = json.loads(POSTS.read_text()), json.loads(HERE.with_suffix(".json").read_text())
    names, kept = posts["names"], []
    gone = np.array(table["gone"], float)
    for row in posts["stops"]:
        x, z, heading = row[:3]
        false = np.hypot(gone[:, 0] - x, gone[:, 1] - z).min() < 0.6 if len(gone) else False
        twin = any(np.hypot(x - u, z - v) < 1 and turn(heading, h) < 30 for u, v, h, *_ in kept)
        if not (false or twin):
            kept.append(row)
    before, new = len(posts["stops"]), 0
    for x, z, heading, own, other in table["more"]:
        if any(np.hypot(x - u, z - v) < NEAR and turn(heading, h) < 40 for u, v, h, *_ in kept):
            continue
        for name in (own, other):
            if name and name not in names:
                names.append(name)
        kept.append([x, z, heading, *(names.index(name) if name else -1 for name in (own, other))])
        new += 1
    posts["stops"] = kept
    POSTS.write_text(json.dumps(posts, separators=(",", ":"), ensure_ascii=False))
    print(f"{before + new - len(kept)} stop signs taken away, {new} new, {len(kept)} stand")


if __name__ == "__main__":
    main()
