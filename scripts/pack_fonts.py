#!/usr/bin/env python3
"""Packs the fonts of the interface for the browser: TTF in, WOFF2 out.

    pip install fonttools==4.60.1 brotli==1.1.0
    python3 scripts/pack_fonts.py

The TTF files stay the source and are not published. Two files come out of a
font: `NAME.woff2` with the characters of the game's own text, which every
player loads first, and `NAME-more.woff2` with all others (Cyrillic, Greek,
Devanagari, ...), which the browser fetches when such a character is drawn.
Outlines, widths, kerning and hinting stay as they are. Glyphs that no
character leads to, such as small capitals, are left out.
Prints the character ranges for `packages/canvas-ui/src/typography.ts`.
"""
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

FONTS = Path(__file__).resolve().parents[1] / "packages/canvas-ui/src/fonts"
SPLIT = ["FiraSans-Regular", "GeistMono-Regular", "Rajdhani-Bold"]
# "Orbitron" is a reserved name: that font may be packed, but not cut.
# Rebuild the original outlines with scripts/sidereal_display.py.
WHOLE = ["Orbitron-Variable", "SiderealDisplay-Regular"]
# No combining marks here: with them the browser would build a rarer letter from
# this file (a "t" and a caron) in place of asking for the right one.
FIRST = [range(0x0, 0x100), range(0x2000, 0x2C00)]


def is_first(char):
    return any(char in part for part in FIRST)


def write(font, name):
    font.flavor = "woff2"
    file = FONTS / f"{name}.woff2"
    font.save(file)
    print(f"{file.name}: {file.stat().st_size} bytes")


def cut(source, name, chars):
    options = subset.Options()
    options.name_IDs = ["*"]  # the licence is in there
    options.notdef_outline = True
    options.drop_tables += ["FFTM", "meta"]
    font = subset.load_font(str(source), options)
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=chars)
    subsetter.subset(font)
    write(font, name)


def ranges(chars, gap=16):
    """Few ranges: small holes are closed, except over the first characters."""
    out = []
    for char in sorted(chars):
        near = out and char - out[-1][1] <= gap
        if near and not any(is_first(c) for c in range(out[-1][1], char)):
            out[-1][1] = char
        else:
            out.append([char, char])
    return ", ".join(f"U+{a:X}" + (f"-{b:X}" if b > a else "") for a, b in out)


for name in SPLIT:
    source = FONTS / f"{name}.ttf"
    chars = set(TTFont(source).getBestCmap())
    first = {c for c in chars if is_first(c)}
    more = chars - first
    cut(source, name, first)
    cut(source, f"{name}-more", more)
    print(f"  more: {ranges(more)}")
for name in WHOLE:
    write(TTFont(FONTS / f"{name}.ttf", recalcTimestamp=name != "SiderealDisplay-Regular"), name)
