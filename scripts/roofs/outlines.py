"""
Every building outline in town, in game metres, into bld.json, and the half-metre grid of ground
worth keeping scan points for.

  python3 outlines.py buildings.parquet

buildings.parquet is the Overture `building` theme cut to the bounding box in meta.json, with the
columns id, geometry, sources, height, num_floors, class and names. Downtown's outlines come from
the game's own tiles, so each measured building can be found again by the middle of its outline.
"""

import json
import sys

import numpy as np
import pyarrow.parquet as pq
import shapely
from PIL import Image, ImageDraw
from scipy import ndimage
from shapely.geometry import Polygon

from where import DATA, LAT, LON, M_LAT, M_LON, WORK, meta

GROUND = meta['terrain']


def overture(path):
    for i, row in enumerate(pq.read_table(path).to_pylist()):
        shape = shapely.from_wkb(row['geometry'])
        if shape.geom_type == 'MultiPolygon':
            shape = max(shape.geoms, key=lambda part: part.area)
        ring = np.array(shape.exterior.coords)[:-1]
        at = np.c_[(ring[:, 0] - LON) * M_LON, -(ring[:, 1] - LAT) * M_LAT].round(2)
        names = row['names'] or {}
        yield {'src': 'ov', 'i': i, 'h': row['height'], 'fl': row['num_floors'], 'cls': row['class'], 'name': names.get('primary'), 'p': at.ravel().tolist()}


def tiles():
    for path in sorted((DATA / 'tiles' / '16').glob('*/*.json')):
        for raw in json.loads(path.read_text()).get('building', []):
            at = 6 if isinstance(raw[3], str) else 3
            p = [float(v) for v in raw[at:]]
            n = len(p) // 2
            yield {'src': 'tile', 'h': raw[0], 'cls': raw[1], 'name': raw[2], 'tags': raw[3:at], 'p': p, 'c': [sum(p[0::2]) / n, sum(p[1::2]) / n]}


def main():
    found = [*overture(sys.argv[1]), *tiles()]
    (WORK / 'bld.json').write_text(json.dumps(found))
    size = int(GROUND['sizeX'] * 2), int(GROUND['sizeZ'] * 2)
    sheet = Image.new('1', size, 0)
    pen = ImageDraw.Draw(sheet)
    for item in found:
        ring = Polygon(np.array(item['p']).reshape(-1, 2)).buffer(0)
        if ring.is_empty:
            continue
        for part in getattr(ring, 'geoms', [ring]):
            pen.polygon([((x - GROUND['originX']) * 2, (z - GROUND['originZ']) * 2) for x, z in part.exterior.coords], fill=1)
    # Four and a half metres of ground round every building, for the level it stands on.
    near = ndimage.binary_dilation(np.array(sheet), iterations=9)
    np.save(WORK / 'near.npy', near.astype(np.uint8))
    print(len(found), 'outlines', f'{near.mean():.1%} of the ground kept')


if __name__ == '__main__':
    main()
