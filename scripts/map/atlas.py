"""Write what the in-game map knows beyond the game's other files: atlas.json and addresses.json.

    pip install numpy shapely
    python3 -I scripts/map/atlas.py <folder with land_use.json and addresses.json> [out folder]

atlas.json has the hand-picked places from places.txt, parks, fields and school grounds, and the few buildings that
only the map tiles have. addresses.json has the house numbers of every street, for the map's search. The two inputs
come from overture.py.
"""

import ast
import collections
import gzip
import json
import math
import re
import sys
from pathlib import Path

import numpy as np
import shapely
from shapely.affinity import affine_transform
from shapely.geometry import Polygon

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from town import PUBLIC, roads  # noqa: E402

RAW = Path(sys.argv[1])
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else PUBLIC / "data"
LAT, LON = 37.888, -122.125
KX, KZ = 111320 * math.cos(math.radians(LAT)), 110990.0
TOWN = shapely.box(-2899.2, -2226.4, 2899.2, 2226.4)
BART, STATION = (32, -577), 90


def metres(code):
    """An Overture shape in game metres."""
    return affine_transform(shapely.from_wkb(bytes.fromhex(code)), [KX, 0, 0, -KZ, -LON * KX, LAT * KZ])


def ring(shape, tidy=0.4):
    """The outline as x, z, x, z in decimetres."""
    points = np.round(np.array(shape.simplify(tidy).exterior.coords)[:-1] * 10).astype(int)
    return points.ravel().tolist()


# Places

def places():
    signs = json.loads((PUBLIC / "data/businesses.json").read_text())["businesses"]
    signs = {sign["name"]: ((sign["lon"] - LON) * KX, (LAT - sign["lat"]) * KZ) for sign in signs}
    for line in (Path(__file__).parent / "places.txt").read_text().splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        colour, icon, rank, name, *at = (part.strip() for part in line.split("|"))
        name, _, sign = name.partition(" = ")
        x, z = map(float, at[0].split()) if at else signs[sign or name]
        yield [name, colour, icon, int(rank), round(x), round(z)]


# Grounds

# How each class of land use is painted. Later ones lie on top.
PAINT = {
    "protected_landscape_seascape": "park",
    "nature_reserve": "park",
    "park": "park",
    "garden": "park",
    "cemetery": "park",
    "school": "school",
    "vineyard": "vines",
    "orchard": "vines",
    "farmyard": "farm",
    "recreation_ground": "court",
    "track": "track",
    "pitch": "field",
    "playground": "play",
}
WANTED_PARKS = {"Lafayette Reservoir Recreation Area", "Olympic Blvd. Staging Area", "Land Bank", "Acalanes Ridge Open Space"}
COURT = 900


def grounds():
    found = []
    for row in json.loads((RAW / "land_use.json").read_text()):
        paint = PAINT.get(row["class"])
        if not paint:
            continue
        names = row["names"] if isinstance(row["names"], dict) else ast.literal_eval(row["names"] or "{}")
        name = names.get("primary") or ""
        if row["class"] in ("nature_reserve", "protected_landscape_seascape") and name not in WANTED_PARKS:
            continue
        for part in shapely.get_parts(metres(row["geometry"])):
            if part.geom_type != "Polygon" or part.area < 60:
                continue
            for piece in shapely.get_parts(part.intersection(TOWN)):
                if piece.geom_type != "Polygon" or piece.area < 60:
                    continue
                kind = "court" if paint == "field" and (piece.area < COURT or row["surface"] == "recreation_paved") else paint
                found.append((list(PAINT.values()).index(paint), -piece.area, kind, piece))
    found.sort(key=lambda one: one[:2])
    return [[kind, ring(piece)] for _, _, kind, piece in found]


# Buildings that homes.json and shops.json do not have

def extras():
    shops = []
    for shop in json.loads((PUBLIC / "data/shops.json").read_text()):
        turn, c, s = shop["yaw"], math.cos(shop["yaw"]), math.sin(shop["yaw"])
        for x0, z0, x1, z1, *_ in shop["wings"]:
            corners = [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]
            shops.append(Polygon([(shop["x"] + c * a + s * b, shop["z"] - s * a + c * b) for a, b in corners]))
    measured = shapely.union_all(shops)
    seen, found = set(), []
    for file in sorted((PUBLIC / "data/tiles").rglob("*.json*")):
        raw = file.read_bytes()
        tile = json.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)
        for building in tile.get("building", []):
            # Height, kind, name, sometimes three words on the roof and colours, then the outline.
            name = str(building[2])
            poly = building[6 if isinstance(building[3], str) else 3 :]
            shape = Polygon(np.array(poly, float).reshape(-1, 2)).buffer(0)
            x, z = shape.centroid.coords[0] if not shape.is_empty else (0, 0)
            key = (round(x), round(z))
            if shape.geom_type != "Polygon" or shape.area < 12 or key in seen:
                continue
            seen.add(key)
            downtown = 20 < x < 1040 and -720 < z < -220
            station = math.hypot(x - BART[0], z - BART[1]) < STATION
            campus = 2140 < x < 2340 and -2220 < z < -1980 or 2280 < x < 2520 and -1960 < z < -1650
            if not (downtown or station or campus or re.search("visitor center", name, re.I)):
                continue
            if not station and shape.intersection(measured).area > 0.25 * shape.area:
                continue
            found.append([1 if station else 0, ring(shape, 0.2)])
    return found


# House numbers

LONG = dict(
    rd="road", dr="drive", ln="lane", ct="court", ave="avenue", av="avenue", blvd="boulevard", st="street", pl="place",
    cir="circle", ter="terrace", mt="mount", hwy="highway", trl="trail", tr="trail", pkwy="parkway", sq="square",
    n="north", s="south", e="east", w="west", ctr="center", aly="alley", xing="crossing", vw="view", hts="heights",
    plz="plaza", dl="dale", mnr="manor",
)
# County spellings of streets that OpenStreetMap, and so the game, spells another way.
SAME = {
    "meadow view road": "Meadowview Road", "oconner drive": "O'Connor Drive", "timothy lane": "Timothy Road",
    "dianne court": "Diane Court", "solana court": "Solana Drive", "parklane drive": "Park Lane Drive",
    "la canada": "La Cañada", "palomares avenue": "Palomares Street", "pidgeon court": "Pigeon Court",
    "mountain view lane": "Mountainview Lane", "mountain view place": "Mountainview Place",
    "mcellen court": "Mc Ellen Court", "vista bella": "Vista Bella Drive", "patrick lane": "Meadow Park Court",
    "rancho diablo road": "Rancho Diablo Drive", "hilary way": "Hilary Lane", "grondine drive": "Grondine Road",
    "oliveira lane": "Olivera Lane", "corte de oro": "Corte del Oro", "bel air court": "Belair Court",
    "bradena lane": "Brandena Lane", "sunnyhill road": "Sunnyhills Road", "deer trail road": "Deer Trail",
    "ewart dale": "Ewart Dale Road", "perales street": "Pearles Street", "via magnalena": "Via Magdalena",
    "lenelle drive": "Lenelle Court", "scenic drive": "North Scenic Drive",
}


def plain(name):
    """A street name with nothing abbreviated, in small letters."""
    words = re.sub(r"[^a-z0-9ñ ]", "", name.lower().replace("-", " ")).split()
    if words and words[0] == "st":
        words[0] = "saint"
    return " ".join(LONG.get(word, word) for word in words)


def addresses():
    known = {}
    for road in roads():
        if road["n"]:
            known.setdefault(plain(road["n"]), road["n"])
    streets = collections.defaultdict(dict)
    for row in json.loads((RAW / "addresses.json").read_text()):
        if not re.match("[A-Za-z]|[1-9](st|nd|rd|th)", row["street"] or "") or not re.fullmatch(r"\d+", row["number"] or ""):
            continue
        at = metres(row["geometry"])
        if not TOWN.contains(at):
            continue
        key = re.sub(" [a-c]$", "", plain(row["street"]))
        name = SAME.get(key) or known.get(key)
        if not name:
            name = " ".join(word.capitalize() for word in key.split())
        # Flats share a number. One is enough.
        streets[name].setdefault(int(row["number"]), (round(at.x), round(at.y)))
    out = {}
    for name in sorted(streets):
        flat, last = [], (0, 0, 0)
        for number, (x, z) in sorted(streets[name].items()):
            flat += [number - last[0], x - last[1], z - last[2]]
            last = (number, x, z)
        out[name] = flat
    return out


def save(name, data):
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    (OUT / name).write_text(text)
    print(name, len(text) // 1024, "KB,", len(gzip.compress(text.encode())) // 1024, "KB packed")


atlas = {"places": list(places()), "grounds": grounds(), "extras": extras()}
save("atlas.json", atlas)
numbers = addresses()
save("addresses.json", numbers)
print({key: len(value) for key, value in atlas.items()}, len(numbers), "streets", sum(len(v) // 3 for v in numbers.values()), "numbers")
