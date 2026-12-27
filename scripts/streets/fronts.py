"""Lays the sidewalks that the first survey missed, in front of shops and parking lots on the main streets.

    pip install numpy scipy shapely triangle
    python3 scripts/streets/fronts.py          # after walks.py, before drape.py

Street trees hid these from it, and the asphalt ran right up to the walls. The curbs below were measured on the 2018
scan: every three metres, where the ground steps up by the height of a curb along seven metres of street. Only those
at Lafayette Elementary, rebuilt a year after the scan, follow the photograph of 2021. It can be run again: then it
finds nothing to do.
"""
import sys
from pathlib import Path

import numpy as np
from shapely import distance, points
from shapely.geometry import LineString, Polygon

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from earth import bare  # noqa: E402
from medians import CURB, TILES  # noqa: E402
from patch import Tile  # noqa: E402

WALK = CURB | 7 << 5
"""A curb with five metres of sidewalk, or as much as there is up to the wall."""

# Each one: the curb, and then back behind the front of the shops.
FRONTS = {
    'the boulevard, north side, east of South Thompson Road': [
        (277.5, -414.4), (280.7, -415.5), (283.7, -415.9), (286.7, -416.4), (289.7, -416.9), (292.6, -417.5), (295.6, -418),
        (297.4, -418.5), (298.3, -419.5), (298.3, -421.9), (296, -423.4), (291, -423.4), (277.5, -421)],
    'the boulevard, north side, west of Oak Hill Road': [
        (319.3, -424), (320.3, -422.6), (323.9, -422.9), (326.8, -423.4), (329.8, -423.9), (332.8, -424.4), (335.7, -424.9),
        (338.7, -425.3), (341.6, -425.8), (344.6, -426.3), (347.6, -426.8), (351, -427.3), (351, -434.2), (321.5, -429.6), (319.3, -427.6)],
    'the boulevard, south side, west of Lafayette Circle': [
        (331, -400.7), (334, -401.4), (337, -402), (340, -402.5), (343, -402.9), (346, -403.4), (350, -404.1), (353, -404.4),
        (356, -404.7), (359, -405.1), (361.9, -405.6), (364.8, -406.3), (367.8, -406.9), (370.7, -407.4), (373.7, -407.8),
        (376.7, -408.1), (379.7, -408.5), (382.6, -409), (385.5, -409.7), (388.5, -410.2), (391.4, -410.7), (394.4, -411.2),
        (397.4, -411.8), (400.3, -412.5), (403.2, -413.1), (405.8, -413.4), (407.6, -412.8), (408.3, -411.2), (408, -404.5),
        (405, -404.5), (399, -404.5), (366, -400.5), (360.4, -400.8), (353.6, -400), (348, -399), (331, -399)],
    'the corner of the boulevard and Mountain View Drive': [
        (-243.6, -296.8), (-240.4, -298.6), (-237.6, -299.7), (-234.8, -300.6), (-231.9, -301.4), (-229, -302.2), (-226, -302.7),
        (-223.1, -303.1), (-221.3, -302.2), (-220.4, -300.1), (-219.9, -297.1), (-219.2, -294.2), (-218.7, -291.2), (-218.1, -288.3),
        (-217.6, -285.3), (-217.2, -282.3), (-216.6, -279.4), (-216.1, -276.4), (-215.8, -273.4), (-215.5, -270.4), (-219, -268),
        (-222, -285), (-225, -296), (-232, -295.5), (-240, -293.5), (-243.6, -294)],
    'Moraga Road, north of Wilkinson Lane': [
        (558.9, -291.5), (560, -289), (560.3, -287), (560.5, -285.4), (557.5, -284.8), (557.5, -291.5)],
    'Moraga Road, south of Wilkinson Lane': [
        (561.3, -278.7), (561.9, -275.1), (562.2, -272.1), (562.3, -269.5), (561.9, -266), (560, -266), (557.5, -270), (557.5, -278)],
    'Acalanes High School, west of the drive between the solar roofs': [
        (2407.4, -1684), (2411.9, -1672.4), (2416.2, -1661.2), (2420.6, -1650), (2424.9, -1638.8), (2429.1, -1628.1), (2426.7, -1627.2),
        (2405, -1683.1)],
    'Acalanes High School, east of it': [
        (2412.6, -1687.1), (2417.1, -1675.5), (2421.4, -1664.3), (2425.8, -1653.1), (2430.1, -1641.9), (2434.5, -1630.7), (2436.1, -1628.1),
        (2438.5, -1625.8), (2437.6, -1629.8), (2435.3, -1633.2), (2414.2, -1687.7)],
    'Lafayette Elementary, around the classrooms of 2019': [
        (621, -141.5), (615, -141.5), (613.9, -143.2), (613.4, -146), (612.9, -150), (612.6, -156), (612.2, -166), (611.9, -176.8),
        (621, -176.8), (621, -171), (633.2, -171), (633.2, -165), (614.4, -165), (614.4, -143.4), (621, -143.4)],
}

# Beds with a curb: the edge by the street, then the rest of the outline, and how wide the walk behind the curb is, as
# a number of the file. What is left of the bed is planted.
BEDS = {
    'Moraga Road, between the street and the parking lot south of School Street': (
        [(594, -144), (594.3, -140), (594.8, -135), (595.3, -130), (595.8, -125), (596.3, -120), (596.9, -115), (597.5, -110),
         (598, -105), (598.5, -100), (598.9, -96), (599.4, -93.6), (600.4, -91.8), (601.8, -90.4), (603, -89.6), (605.2, -89.4)],
        [(606.2, -90.6), (605.4, -92), (602.6, -92.6), (601.6, -95), (601.1, -100), (600.5, -105), (599.9, -110), (599.3, -115),
         (598.7, -120), (598.1, -125), (597.6, -130), (597.2, -135), (596.8, -140), (596.3, -143), (595.2, -144.6)], 2),
    'the corner of Crescent Drive': (
        [(-98.3, -146), (-98.7, -150), (-99.3, -155), (-100.1, -160), (-100.8, -163), (-101.8, -164.6), (-103.5, -165.1),
         (-105.3, -164.6), (-106.3, -162.8), (-106.2, -160), (-106, -157.2)],
        [(-107, -156.5), (-107, -152), (-101, -145)], 0),
    'Stanley Boulevard, by the Shell station': (
        [(2411, -1589.4), (2412.6, -1590), (2418.1, -1592.8), (2423.2, -1595.9), (2427.6, -1598.4)],
        [(2429.1, -1595.8), (2424.7, -1593.3), (2419.7, -1590.2), (2419.5, -1590.1), (2414.0, -1587.3), (2413.7, -1587.2), (2412.1, -1586.6)], 3),
    'Lafayette Elementary, the lawn between Moraga Road and the drive': (
        [(607.7, -176.6), (608.1, -166), (608.5, -156), (608.3, -153.6), (607.2, -152.6), (595, -152.6), (593.4, -153.2),
         (592.4, -154.6), (591.8, -157)],
        [(591, -159), (596, -161.6), (604, -162), (604, -176.6)], 2),
    'Lafayette Elementary, the playground': (
        [(633, -164.6), (650.4, -164.6)],
        [(650.4, -160), (633, -160)], 0),
}


def lay(tiles, name, outline, flag):
    """Takes the asphalt off this outline, with its paint and parked cars, and gives the new edge this flag."""
    walk, off, gone = Polygon(outline).buffer(0), 0, 0
    for tile in tiles:
        if tile.frame.intersects(walk) and (paved := tile.road().intersection(walk).area) > 1:
            off += paved
            gone += bare(tile, walk.buffer(-0.1))
            tile.shape(cut=walk, flag=flag)
    print(f'{name}: {off:.0f} m2, {gone} lines and signs gone')


def main():
    tiles = [Tile(p) for p in sorted(TILES.glob('[0-9]*_[0-9]*.lft'))]
    for name, outline in FRONTS.items():
        lay(tiles, name, outline, WALK)
    for name, (street, back, walk) in BEDS.items():
        curb = LineString(street)
        lay(tiles, name, street + back, lambda p: np.where(distance(points(p), curb) < 0.1, CURB | walk << 5, CURB))
    print(sum(t.save() for t in tiles), 'tiles changed')


if __name__ == '__main__':
    main()
