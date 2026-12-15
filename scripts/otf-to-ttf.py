#!/usr/bin/env python3
"""
Convert a CFF (OpenType, CID-keyed is fine) font to TrueType outlines, so pdf-lib's subsetting works.
Why: @pdf-lib/fontkit 1.1.1 subsets CID-keyed CFF fonts into wrong glyphs; glyf-based fonts subset correctly.

Source:  /Volumes/work/30_Workflows/Fonts/NotoSerifKR/NotoSerifKR-Regular.otf (Noto Serif KR, SIL OFL 1.1)
Output:  assets/fonts/SayAndKeepSerifKR-Regular.ttf (renamed: an OFL Modified Version must not use the original name)
Tool:    fonttools 4.69.1 (one-time build tool, never a site dependency)
Run:     python3 -m venv venv && venv/bin/pip install fonttools
         venv/bin/python scripts/otf-to-ttf.py <in.otf> assets/fonts/SayAndKeepSerifKR-Regular.ttf
License: SIL Open Font License 1.1 — see assets/fonts/OFL.txt
"""
import sys
from fontTools.ttLib import TTFont, newTable
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen

FAMILY, FULL, PS = "SayAndKeep Serif KR", "SayAndKeep Serif KR Regular", "SayAndKeepSerifKR-Regular"


def convert(src, dst):
    font = TTFont(src)
    order = font.getGlyphOrder()
    gs = font.getGlyphSet()
    glyf = newTable("glyf")
    glyf.glyphOrder = order
    glyf.glyphs = {}
    # glyph data padded to 4 bytes: fontkit's subsetter writes a short loca (offset/2), which breaks on odd-length glyphs
    glyf.padding = 4
    for name in order:
        pen = TTGlyphPen(gs)
        gs[name].draw(Cu2QuPen(pen, 1.0, reverse_direction=True))
        glyf.glyphs[name] = pen.glyph()
    font["loca"] = newTable("loca")
    font["glyf"] = glyf
    for t in ("CFF ", "CFF2", "VORG", "DSIG"):  # DSIG: the signature no longer matches
        if t in font:
            del font[t]
    font.sfntVersion = "\x00\x01\x00\x00"
    maxp = font["maxp"]
    maxp.tableVersion = 0x00010000
    for a in ("maxZones", "maxTwilightPoints", "maxStorage", "maxFunctionDefs", "maxInstructionDefs", "maxStackElements", "maxSizeOfInstructions", "maxComponentElements"):
        setattr(maxp, a, getattr(maxp, a, 0))
    maxp.maxZones = 1
    font["head"].glyphDataFormat = 0
    font["post"].formatType = 3.0
    font["post"].extraNames = []
    font["post"].mapping = {}
    for rec in font["name"].names:
        if rec.nameID in (1, 16):
            rec.string = FAMILY
        elif rec.nameID == 4:
            rec.string = FULL
        elif rec.nameID == 6:
            rec.string = PS
        elif rec.nameID == 3:
            rec.string = PS + ";converted"
    # maxp is recalculated by font.save() (recalcBBoxes) after glyf is compiled, with glyf.padding still in effect
    font.save(dst)


if __name__ == "__main__":
    convert(sys.argv[1], sys.argv[2])
