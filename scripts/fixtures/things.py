"""Piers, hydrants, bus stops, towers and the rest of what the open map knows, in the game's metres.

    python3 -I scripts/map/overture.py base infrastructure geometry,class,subtype,names,source_tags infrastructure.json
    python3 scripts/fixtures/things.py infrastructure.json things.json"""

import json
import math
import sys
from pathlib import Path

import shapely
import shapely.wkb

KX = 111320 * math.cos(math.radians(37.888))
KZ = 110990


def metres(points):
    points[:, 0] = (points[:, 0] + 122.125) * KX
    points[:, 1] = (37.888 - points[:, 1]) * KZ
    return points


def tidy(row):
    shape = shapely.transform(shapely.wkb.loads(bytes.fromhex(row["geometry"])), metres)
    middle = shape.centroid
    lines = [g for g in getattr(shape, "geoms", [shape]) if g.geom_type in ("LineString", "Polygon")]
    outline = [[[round(x, 1), round(z, 1)] for x, z in (g.exterior if g.geom_type == "Polygon" else g).coords] for g in lines]
    return {
        "kind": row.get("class") or row.get("subtype"),
        "name": (row.get("names") or {}).get("primary"),
        "x": round(middle.x, 1),
        "z": round(middle.y, 1),
        "shape": shape.geom_type,
        "at": outline,
        "tags": dict(row.get("source_tags") or []),
    }


if __name__ == "__main__":
    found = [tidy(row) for row in json.loads(Path(sys.argv[1]).read_text())]
    found.sort(key=lambda t: (str(t["kind"]), t["x"]))
    Path(sys.argv[2]).write_text(json.dumps(found, separators=(",", ":")))
    print(len(found), "things")
