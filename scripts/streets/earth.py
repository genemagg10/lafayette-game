"""Takes the asphalt off bare earth.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/earth.py

The first survey took level, dry ground beside a road for asphalt: a ranch yard, fields, a riding ring, the shoulder of
the freeway behind a school. On both aerial photographs these places are the color of earth, and to the laser they are
as bright as a meadow, where asphalt is dark. Here each of them gets back what is really paved on it: nothing, or a
lane as wide as the scan shows it.

West of downtown the scan and the later photograph found two office buildings gone and their lots torn up for Woodbury
Highlands. That hill gets the lanes that OpenStreetMap has there. A street that has no asphalt left is a track from now
on, so that no traffic drives there. It can be run again: then it finds nothing to do.
"""
import json
import sys
from pathlib import Path

import numpy as np
from shapely import contains_xy
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import town  # noqa: E402
from medians import CURB, TILES  # noqa: E402
from patch import Tile, parts  # noqa: E402
from stalls import Row  # noqa: E402

TURN = 4.0
"""Radius of the corners where lanes meet."""
KERB = CURB | 2 << 5
"""A curb with a sidewalk of a metre and a half."""
TRACK = 4.2
"""How wide a track is."""

# The bank between the freeway and the school's lot, along the foot of the school's fence.
FENCE = [(-2420.2, -459.1), (-2412.8, -456.2), (-2405.5, -453.7), (-2398.1, -451.9), (-2390.8, -449.5), (-2383.4, -447.7),
         (-2376.1, -446.1), (-2368.7, -444.4), (-2361.4, -443.1), (-2354, -441.8), (-2346.7, -440.3), (-2339.3, -438.5),
         (-2332, -437.4), (-2324.6, -436.2), (-2317.3, -435.4), (-2309.9, -433.4), (-2302.6, -431.7), (-2295.2, -430.1),
         (-2287.8, -428.8), (-2280.5, -427.5), (-2273.1, -425.9), (-2265.8, -424.5), (-2259.9, -423.4), (-2254, -421.9),
         (-2248.1, -420.4), (-2242.3, -418.9), (-2236.4, -417.4), (-2229, -416), (-2221.7, -414.5), (-2214.3, -413),
         (-2207, -411.6), (-2199.6, -410.3), (-2192.3, -408.6), (-2184.9, -406.9), (-2181.2, -406.1), (-2173.9, -405.1),
         (-2166.5, -404.4), (-2159.2, -403.4), (-2149.8, -402), (-2143, -401.2), (-2135.8, -400.4), (-2126, -399.8), (-2118, -399.5)]

# Each place: its shape, the lanes in it with their widths, and what borders them.
PLACES = {
    'the bank below the school': ([(x, z - 0.4) for x, z in FENCE] + [(-2118, -385), (-2260, -408), (-2420, -440)], [], 0),
    'the ranch yard below Oleander Drive': ([
        (-2601, -1356), (-2613, -1340), (-2625, -1300), (-2580, -1250), (-2480, -1255), (-2470, -1300), (-2515, -1345),
        (-2515, -1395), (-2512, -1440), (-2620, -1440), (-2625, -1395), (-2601, -1370)], [], 0),
    'the field on Deer Hill Road': ([
        (2017.3, -1212), (2017.3, -1188.5), (2012.5, -1184), (2010, -1178), (2006, -1168), (2012, -1150), (2050, -1150),
        (2081.6, -1157.8), (2085.9, -1161), (2089.7, -1165.5), (2096, -1172), (2096, -1240), (2044, -1240)], [
        ([(2015.6, -1201.8), (2015.9, -1194), (2016.5, -1187.4), (2017.8, -1181.8), (2020.3, -1174.9), (2022.8, -1169.3),
          (2025.9, -1165.8), (2031.5, -1164.6), (2037.2, -1165.2), (2045.3, -1169.3), (2054.7, -1174.3), (2062.2, -1177.7),
          (2067.8, -1179), (2074, -1178), (2078.4, -1174.3), (2082.2, -1168.7), (2085.3, -1163.7), (2089, -1158)], 4.2)], 0),
    'the lane between the freeway and the boulevard': ([
        (-1509, -270), (-1509, -252), (-1560, -262), (-1640, -280), (-1680, -300), (-1680, -326), (-1662, -328),
        (-1650, -329), (-1637, -326.5), (-1628, -323.5), (-1616, -330), (-1598, -330), (-1560, -312)], [
        ([(-1641, -335), (-1628, -331), (-1614.6, -324.9), (-1602.7, -319), (-1594, -313.4), (-1585.4, -307.5), (-1580, -302.8),
          (-1572.4, -297.7), (-1563.8, -291.8), (-1555.2, -286.9), (-1546.5, -282.6), (-1535.7, -277.1), (-1528.2, -273.1),
          (-1520.6, -268.8), (-1514.1, -264.8), (-1500, -256.5)], 7)], 0),
    'a yard off Camino Vallecito': ([
        (-2095, -1672), (-2039, -1672), (-2038.6, -1656), (-2038.2, -1648), (-2037.2, -1640), (-2036.2, -1634),
        (-2060, -1628), (-2095, -1655)], [], 0),
    'a yard off Las Trampas Road': ([
        (2106.5, 466), (2106.5, 455), (2112, 447), (2126, 447), (2134, 466), (2124, 484), (2112, 478)], [], 0),
    'the long driveway off Laurel Drive': ([
        (588, -1420), (645, -1420), (645, -1500), (628, -1500), (628, -1622), (578, -1622), (578, -1500), (604, -1480),
        (604, -1450), (588, -1440)], [
        ([(584, -1425.5), (590.2, -1428.7), (594.8, -1431), (599.9, -1433.5), (605, -1436.1), (610.1, -1438.4), (615.2, -1440.8),
          (618.8, -1443.5), (620.8, -1447.6), (621.5, -1452.7), (621, -1457.8), (620.1, -1464), (619.3, -1471.1), (618.6, -1477.2),
          (616.5, -1484), (613, -1489.5), (609.2, -1495), (605.1, -1501.7), (602.5, -1507.3), (600, -1513.5), (597.9, -1519.6),
          (596.7, -1526.7), (596.6, -1532.8), (597.4, -1540), (598.9, -1547.1), (599.5, -1554.3), (598.9, -1560.4), (595, -1566.5),
          (593.2, -1572), (594, -1579), (599, -1587), (605, -1593.5), (609.5, -1601), (612.6, -1608), (612.6, -1615)], 3.8)], 0),
    'a garden west of Pleasant Hill Road': ([
        (2128, -1603), (2156.5, -1603), (2156.5, -1586), (2154.8, -1581), (2154.8, -1574), (2128, -1574)], [], 0),
    'the riding ring off Pine Lane': ([
        (-1646, -461.8), (-1640, -464.6), (-1634, -468.6), (-1628, -472), (-1600, -470), (-1530, -478), (-1470, -478),
        (-1470, -430), (-1610, -430), (-1646, -455)], [], 0),
    'Woodbury Highlands': ([
        (-750, -292), (-748.6, -277), (-748.3, -271.5), (-746.2, -266.7), (-744.2, -262.4), (-741.7, -258), (-739.8, -250.5),
        (-738.2, -243), (-738.2, -225), (-600, -225), (-597, -232), (-589, -232), (-588.5, -226), (-582, -226), (-581, -232),
        (-568, -232), (-560, -240), (-515, -290), (-515, -350), (-560, -345), (-745, -310)], [
        ([(-585.8, -224.6), (-571.7, -237.6), (-564.5, -248.1), (-552.9, -261.8), (-541.5, -277.9), (-536.5, -290.9), (-534.7, -296.8),
          (-533.8, -306.9), (-533.3, -322)], 6.6),
        ([(-592.5, -222.9), (-590.3, -230.1), (-589.4, -237.3), (-589.8, -244.5), (-592.4, -251.1)], 6.6),
        ([(-571.7, -237.6), (-579.5, -246.6), (-583.1, -248.4), (-590.5, -251.1), (-592.4, -251.1), (-637.3, -241.1), (-641.3, -240.6),
          (-653.2, -240.9), (-657.1, -241.6), (-660.8, -243.2), (-665.7, -246.5), (-667.3, -247.1), (-669.2, -247.1), (-688.9, -243.8),
          (-714.8, -241.3), (-728.7, -239.5), (-745, -237)], 6.6),
        ([(-667.3, -247.1), (-675.4, -278.7), (-678.8, -286.9)], 6.6),
        ([(-586, -322), (-616.3, -312), (-633.7, -307.3), (-650.6, -300.9), (-665.7, -295.7), (-671.1, -293), (-677.2, -287.9),
          (-680.5, -286.4), (-716, -280.8), (-727, -277), (-733, -272.6), (-735.6, -268), (-735.8, -264.5), (-733.2, -255),
          (-729.2, -240)], 6.6)], KERB),
}


def shapes(outline, lanes):
    """What is paved in a place, and what is not."""
    zone = Polygon(outline).buffer(0)
    paved = unary_union([LineString(p).buffer(wide / 2, cap_style='flat', join_style='round') for p, wide in lanes])
    paved = paved.buffer(TURN).buffer(-TURN).intersection(zone).buffer(0)
    return paved, zone.difference(paved)


def bare(tile, zone):
    """Takes everything painted and parked out of a shape. Says whether there was anything."""
    paint = tile.t['paint']
    seen = lambda p: contains_xy(zone, *(np.array(p) / 100 + tile.org))  # noqa: E731
    lines = [r for r in paint['lines'] if not LineString(np.cumsum(np.reshape(r[3:], (-1, 2)), 0) / 100 + tile.org).intersects(zone)]
    rows = [Row(tile, k) for k in range(len(paint['stalls']))]
    kept = dict(lines=lines, marks=[m for m in paint['marks'] if not seen(m[1:3])], cars=[c for c in paint['cars'] if not seen(c[:2])],
                stalls=[s for s, r in zip(paint['stalls'], rows) if not contains_xy(zone, *r.at(r.n / 2, r.deep / 2))])
    gone = sum(len(paint[k]) - len(kept[k]) for k in kept)
    paint.update(kept)
    return gone


def tracks(zones):
    """Turns each street that lies in one of the shapes, and has no asphalt, into a track. Gives back how many."""
    path = town.PUBLIC / 'data/roads.json'
    rows = json.loads(path.read_text())
    count = 0
    for row, street in zip(rows, town.roads()):
        if street['path'] or street['over'] or row['t'] not in ('residential', 'unclassified'):
            continue
        line = LineString(street['p'])
        if line.intersection(zones).length < line.length * 0.8:
            continue
        x, z = np.array([line.interpolate(t, normalized=True).coords[0] for t in np.linspace(0.05, 0.95, 40)]).T
        if (town.off_street(x, z) > 0).mean() > 0.8:
            row.update(t='track', w=TRACK)
            row.pop('l', None)
            count += 1
    if count:
        path.write_text(json.dumps(rows, separators=(',', ':')))
    return count


def main():
    tiles = [Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))]
    for name, (outline, lanes, flag) in PLACES.items():
        paved, earth = shapes(outline, lanes)
        off = on = gone = 0
        for tile in tiles:
            if not tile.frame.intersects(earth):
                continue
            road = tile.road()
            extra, short = road.intersection(earth), paved.intersection(tile.frame).difference(road)
            gone += (count := bare(tile, earth.buffer(-0.3)))
            tile.changed |= count > 0
            if extra.area > 6 or short.area > 6:
                off, on = off + extra.area, on + short.area
                tile.shape(cut=earth, flag=flag)
                for g in parts(paved):
                    tile.shape(add=g, flag=flag)
        print(f'{name}: {off:.0f} m2 off, {on:.0f} m2 paved, {gone} lines and cars gone')
    print(sum(t.save() for t in tiles), 'tiles changed')
    print(tracks(unary_union([Polygon(outline).buffer(0) for outline, _, _ in PLACES.values()])), 'streets are tracks now')


if __name__ == '__main__':
    main()
