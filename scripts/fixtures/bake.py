"""Writes public/data/fixtures.json: poles and wires, hydrants, bus stops, and what stands at the reservoir.

    python3 scripts/fixtures/bake.py things.json lone.npz

README.md says where the two files come from."""

import json
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from bus import bus  # noqa: E402
from shore import shore  # noqa: E402
from street import hydrants, stops  # noqa: E402
from strings import strings  # noqa: E402
from town import DEEP, NORTH, PUBLIC, WEST, WIDE, Ground  # noqa: E402
from wires import towers, wires  # noqa: E402

WATER = 134.7


def main(things, scan):
    things = [t for t in json.loads(Path(things).read_text()) if WEST - 200 < t["x"] < WEST + WIDE + 200 and NORTH - 200 < t["z"] < NORTH + DEEP + 200]
    ground = Ground()
    posts = json.loads((PUBLIC / "data/posts.json").read_text())
    lines, lamps = wires(np.load(scan), posts)
    # A street light on a wooden pole needs no pole of its own.
    hung = {tuple(p) for p in lamps}
    for lamp in posts["lamps"]:
        if lamp[3] in (0, 2):
            lamp[3] = 2 if tuple(lamp[:2]) in hung else 0
    called = stops(things)
    out = {
        "lines": lines,
        "grid": towers(things),
        "hydrants": hydrants(things),
        "stops": called,
        "bus": bus(called),
        "shore": shore(things, lambda x, z: WATER - float(ground.at(x, z))),
        "strings": strings(),
    }
    dense = lambda data: json.dumps(data, separators=(",", ":"), ensure_ascii=False)
    (PUBLIC / "data/fixtures.json").write_text(dense(out) + "\n")
    (PUBLIC / "data/posts.json").write_text(dense(posts))
    poles = [math.dist(a[i : i + 2], a[i + 3 : i + 5]) for a in lines for i in range(0, len(a) - 3, 3)]
    print(f"{len(lines)} lines, {len(poles) + len(lines)} poles, {sum(poles) / 1000:.1f} km, {len(hung)} lamps on them")
    print(f"{len(out['grid']) // 3} towers, {len(out['hydrants']) // 2} hydrants, {len(out['stops'])} bus stops")
    print({k: len(v) for k, v in out["shore"].items()}, len(dense(out)), "bytes")


if __name__ == "__main__":
    main(*sys.argv[1:])
