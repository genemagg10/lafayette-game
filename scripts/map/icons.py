"""Write src/game/map/icons.ts: every icon the map draws, as one path each on a 24 by 24 grid.

    npm pack lucide-static && tar xzf lucide-static-*.tgz
    python3 scripts/map/icons.py package/icons

The names come from places.txt, plus the ones listed here.
"""

import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
LUCIDE = Path(sys.argv[1])
OUT = HERE.parents[1] / "src/game/map/icons.ts"
ALSO = """train-front library clapperboard sailboat binoculars tree-pine droplets scroll-text house map-pin star car bird
helicopter footprints bike bus-front palette fish-symbol flag cross signpost trophy tree-deciduous milestone""".split()
# Not in Lucide.
OWN = {
    "star-of-david": "M12 2.5 20.2 16.8H3.8ZM12 21.5 3.8 7.2h16.4Z",
    "slide": "M5 21V5M10 21V5M5 9h5M5 13h5M5 17h5M10 5c4 0 4 12 11 13",
}

NUMBER = r"[-+]?(?:\d+\.?\d*|\.\d+)"


def number(value):
    return f"{value:.3f}".rstrip("0").rstrip(".")


def path(node):
    """One SVG shape as path data."""
    kind = node.tag.rpartition("}")[2]
    get = lambda name, other=0.0: float(node.get(name, other))
    if kind == "path":
        # Joined up, a relative start would count from the end of the path before.
        data = node.get("d").strip()
        if data[0] != "m":
            return data
        x, y, rest = re.match(rf"m\s*({NUMBER})[\s,]*({NUMBER})\s*(.*)", data, re.S).groups()
        return f"M{x} {y}" + ("l" if rest and rest[0] in "0123456789.-+" else "") + rest
    if kind in ("circle", "ellipse"):
        rx, ry = (get("r"), get("r")) if kind == "circle" else (get("rx"), get("ry"))
        x, y, a, b = number(get("cx") - rx), number(get("cy")), number(rx), number(ry)
        return f"M{x} {y}a{a} {b} 0 1 0 {number(2 * rx)} 0a{a} {b} 0 1 0 {number(-2 * rx)} 0"
    if kind == "rect":
        x, y, w, h, r = get("x"), get("y"), get("width"), get("height"), get("rx", node.get("ry", 0))
        n = [number(v) for v in (x + r, y, w - 2 * r, r, h - 2 * r)]
        arc = lambda dx, dy: f"a{n[3]} {n[3]} 0 0 1 {number(dx)} {number(dy)}"
        return f"M{n[0]} {n[1]}h{n[2]}{arc(r, r)}v{n[4]}{arc(-r, r)}h-{n[2]}{arc(-r, -r)}v-{n[4]}{arc(r, -r)}z"
    if kind == "line":
        return f"M{node.get('x1')} {node.get('y1')}L{node.get('x2')} {node.get('y2')}"
    if kind in ("polyline", "polygon"):
        return "M" + node.get("points") + ("z" if kind == "polygon" else "")
    raise ValueError(kind)


names = {line.split("|")[1].strip() for line in (HERE / "places.txt").read_text().splitlines() if "|" in line and line[0] != "#"}
rows = []
for name in sorted(names | set(ALSO) | set(OWN)):
    data = OWN.get(name) or "".join(path(node) for node in ET.parse(LUCIDE / f"{name}.svg").getroot())
    rows.append(f"  '{name}': '{data}',")
OUT.parent.mkdir(exist_ok=True)
OUT.write_text(
    "/** The map's icons, on a 24 by 24 grid, drawn as lines. Lucide (ISC), joined by scripts/map/icons.py. */\n"
    "export const GLYPHS: Record<string, string> = {\n" + "\n".join(rows) + "\n}\n"
)
print(len(rows), "icons,", OUT.stat().st_size // 1024, "KB")
