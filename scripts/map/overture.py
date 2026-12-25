"""Fetch one kind of thing around Lafayette from Overture Maps, straight from its public files.

    pip install pyarrow
    python3 scripts/map/overture.py <theme> <type> <columns,with,commas> <out.json> [release]

The map needs these two:

    python3 -I scripts/map/overture.py base land_use geometry,class,names,surface land_use.json
    python3 -I scripts/map/overture.py addresses address geometry,number,street addresses.json

Only the parts of the files that touch the town are read, a few megabytes instead of many gigabytes.
"""

import io
import json
import re
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import pyarrow.parquet as pq

STORE = "https://overturemaps-us-west-2.s3.amazonaws.com/"
WEST, EAST, SOUTH, NORTH = -122.162, -122.088, 37.864, 37.912
SIDES = ("xmin", "xmax", "ymin", "ymax")


def listing(prefix):
    """Every file under a prefix, with its size."""
    found, token = [], ""
    while True:
        more = "&continuation-token=" + urllib.parse.quote(token, safe="") if token else ""
        text = urllib.request.urlopen(f"{STORE}?list-type=2&prefix={prefix}{more}", timeout=60).read().decode()
        found += zip(re.findall("<Key>([^<]+)", text), map(int, re.findall(r"<Size>(\d+)", text)))
        token = re.search("<NextContinuationToken>([^<]+)", text)
        if not token:
            return found
        token = token.group(1)


class Remote(io.RawIOBase):
    """A file on the web that is read in pieces."""

    def __init__(self, key, size):
        self.url, self.size, self.at = STORE + key, size, 0

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.at

    def seek(self, to, how=0):
        self.at = (0, self.at, self.size)[how] + to
        return self.at

    def readinto(self, into):
        if not len(into):
            return 0
        ask = urllib.request.Request(self.url, headers={"Range": f"bytes={self.at}-{self.at + len(into) - 1}"})
        for left in (3, 2, 1, 0):
            try:
                got = urllib.request.urlopen(ask, timeout=90).read()
                break
            except OSError:
                if not left:
                    raise
        into[: len(got)] = got
        self.at += len(got)
        return len(got)


def near(key, size, columns):
    file = pq.ParquetFile(io.BufferedReader(Remote(key, size), 1 << 16))
    rows = []
    for group in range(file.metadata.num_row_groups):
        meta = file.metadata.row_group(group)
        paths = {meta.column(i).path_in_schema: meta.column(i).statistics for i in range(meta.num_columns)}
        box = [paths[f"bbox.{side}"] for side in SIDES]
        if box[0].min > EAST or box[1].max < WEST or box[2].min > NORTH or box[3].max < SOUTH:
            continue
        for row in file.read_row_group(group, columns=[*columns, "bbox"]).to_pylist():
            at = row.pop("bbox")
            if at["xmin"] < EAST and at["xmax"] > WEST and at["ymin"] < NORTH and at["ymax"] > SOUTH:
                rows.append(row)
    return rows


if __name__ == "__main__":
    theme, kind, columns, out = sys.argv[1:5]
    release = sys.argv[5] if len(sys.argv) > 5 else "2026-12-16.0"
    files = listing(f"release/{release}/theme={theme}/type={kind}/")
    with ThreadPoolExecutor(16) as pool:
        rows = [row for part in pool.map(lambda file: near(*file, columns.split(",")), files) for row in part]
    with open(out, "w") as file:
        json.dump(rows, file, default=lambda value: value.hex() if isinstance(value, bytes) else str(value))
    print(len(rows), "rows from", len(files), "files")
