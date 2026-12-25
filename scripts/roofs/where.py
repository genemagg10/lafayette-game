"""Where things are: the game's data, the scratch folder for the evidence, and the game's own ground."""

import json
import math
import os
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1]))
from town import Ground  # noqa: E402

DATA = Path(__file__).resolve().parents[2] / 'public' / 'data'
WORK = Path(os.environ.get('ROOFS', 'roofs-work')).resolve()
WORK.mkdir(parents=True, exist_ok=True)

meta = json.loads((DATA / 'meta.json').read_text())
LAT, LON = meta['origin']['lat'], meta['origin']['lon']
M_LAT = 111320
M_LON = M_LAT * math.cos(math.radians(LAT))

# The game's own ground, which agrees with the scan's bare earth to a few centimetres.
ground = Ground().at
