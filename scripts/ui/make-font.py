"""Make public/fonts/overpass.woff2 from the npm package @fontsource-variable/overpass.

Overpass sits high in its line box, so labels look off-center in buttons. Safari ignores
`ascent-override`, so the line box is corrected in the file instead.

    pip install fonttools brotli
    python3 scripts/ui/make-font.py path/to/overpass-latin-wght-normal.woff2
"""
import sys
from fontTools.ttLib import TTFont

font = TTFont(sys.argv[1])
em = font['head'].unitsPerEm
cap = font['OS/2'].sCapHeight or round(em * 0.7)
box = round(em * 1.2)
# Equal space above the capitals and below the baseline.
descent = (box - cap) // 2
ascent = box - descent
hhea, os2 = font['hhea'], font['OS/2']
hhea.ascent, hhea.descent, hhea.lineGap = ascent, -descent, 0
os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap = ascent, -descent, 0
os2.usWinAscent, os2.usWinDescent = ascent, descent
# The middle dot is filed as an accent, which gives it no width and swallows the space after it.
classes = font['GDEF'].table.GlyphClassDef.classDefs
for name in font.getGlyphOrder():
    if classes.get(name) == 3 and font['hmtx'][name][0] > 0:
        print('not an accent:', name)
        classes[name] = 1
font.flavor = 'woff2'
font.save('public/fonts/overpass.woff2')
print('cap', cap / em, 'ascent', ascent / em, 'descent', descent / em)
