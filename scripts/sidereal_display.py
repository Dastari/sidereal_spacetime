#!/usr/bin/env python3
"""Build Sidereal Display from its original outlines. See pack_fonts.py for dependencies.

Draw in a 50-unit cap grid, y down. A second contour after | is a counter.
Lowercase maps to the same capitals so pasting mixed case preserves the word shape.
"""
from pathlib import Path
from string import ascii_uppercase

from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.recordingPen import RecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.svgLib.path import parse_path
from fontTools.ttLib import TTFont

FONTS = Path(__file__).resolve().parents[1] / "packages/canvas-ui/src/fonts"
NAME = "SiderealDisplay-Regular"
# Advance is the ink width plus five units of air either side.
LETTERS = {
    "A": "M0 50L26 0H37L63 50H50L31.5 13L13 50ZM31.5 30L39 45H24Z",
    "B": "M0 0H45L54 9V19L48 25L55 32V41L46 50H0Z|M11 10H40L43 13V17L40 20H11ZM11 30H41L44 33V37L41 40H11Z",
    "C": "M11 0H54L48 10H15L11 14V36L15 40H54L48 50H11L0 39V11Z",
    "D": "M0 0H42L57 15V35L42 50H0V14H11V40H37L46 31V19L37 10H0Z",
    "E": "M0 0H50L44 10H0ZM0 20H42L36 30H11V40H50L44 50H0Z",
    "F": "M0 0H50L44 10H0ZM0 20H43L37 30H11V50H0Z",
    "G": "M11 0H55L49 10H15L11 14V36L15 40H44V30H25L31 20H55V50H11L0 39V11Z",
    "H": "M0 0H11V20H44V0H55V50H44V30H11V50H0Z",
    "I": "M0 0H11V50H0Z",
    "J": "M37 0H48V39L37 50H10L0 40V29H11V36L15 40H33L37 36Z",
    "K": "M0 0H11V20H20L40 0H55L30 25L56 50H40L20 30H11V50H0Z",
    "L": "M0 0H11V40H47L41 50H0Z",
    "M": "M0 50V0H11L33 26L55 0H66V50H55V17L33 43L11 17V50Z",
    "N": "M0 50V0H11L45 34V0H56V50H45L11 16V50Z",
    "O": "M11 0H46L57 11V39L46 50H11L0 39V11Z|M15 10H42L46 14V36L42 40H15L11 36V14Z",
    "P": "M0 0H45L54 9V25L45 34H11V50H0V14H11V24H40L43 21V13L40 10H0Z",
    "Q": "M11 0H46L57 11V39L52 44L61 53H46L43 50H11L0 39V11Z|M15 10H42L46 14V35L45 37L37 29H22L33 40H15L11 36V14Z",
    "R": "M0 0H45L54 9V24L45 33H40L56 50H41L25 33H11V50H0V14H11V23H40L43 20V13L40 10H0Z",
    "S": "M10 0H54L48 10H14L11 13V17L14 20H44L54 30V40L44 50H0L6 40H40L43 37V33L40 30H10L0 20V10Z",
    "T": "M0 0H56L50 10H32V50H21V10H0Z",
    "U": "M0 0H11V36L15 40H40L44 36V0H55V39L44 50H11L0 39Z",
    "V": "M0 0H13L31 36L49 0H62L36 50H26Z",
    "W": "M0 0H12L23 34L34 9H44L55 34L66 0H78L61 50H50L39 26L28 50H17Z",
    "X": "M0 0H15L29 17L44 0H58L36 25L59 50H44L29 33L14 50H0L22 25Z",
    "Y": "M0 0H14L30 20L46 0H60L35.5 30V50H24.5V30Z",
    "Z": "M0 0H53V9L18 40H54L48 50H0V41L35 10H0Z",
}
FIGURES = [
    "M10 0H38L48 10V40L38 50H10L0 40V10Z|M14 10H30L11 32V13ZM37 18V37L34 40H18Z",
    "M0 12L16 0H27V40H39V50H2V40H16V13L0 24Z",
    "M0 0H38L48 10V21L39 30H14L11 33V40H48L42 50H0V29L9 20H34L37 17V13L34 10H0Z",
    "M0 0H38L48 10V19L42 25L48 31V40L38 50H0V40H34L37 37V33L34 30H12L18 20H34L37 17V13L34 10H0Z",
    "M19 0H32L13 28H32V13H43V28H50V38H43V50H32V38H0V29Z",
    "M0 0H48L42 10H11V20H39L48 29V40L38 50H0V40H34L37 37V33L34 30H0Z",
    "M10 0H46L40 10H14L11 13V20H39L48 29V40L38 50H10L0 40V10Z|M11 30H34L37 33V37L34 40H14L11 37Z",
    "M0 0H48V10L23 50H10L35 10H0Z",
    "M10 0H38L48 10V19L42 25L48 31V40L38 50H10L0 40V31L6 25L0 19V10Z|M14 10H34L37 13V17L34 20H14L11 17V13ZM14 30H34L37 33V37L34 40H14L11 37V33Z",
    "M10 0H38L48 10V40L38 50H2L8 40H34L37 37V30H9L0 21V10Z|M14 10H34L37 13V20H14L11 17V13Z",
]
DOT = "M0 40H11V50H0Z"
COLON = "M0 12H11V22H0Z"
COMMA = "M0 40H12V49L5 58H0L3 50H0Z"
SIGNS = {
    "!": "M0 0H11V23L7 34H0Z" + DOT,
    '"': "M0 0H9L6 16H0ZM14 0H23L20 16H14Z",
    "#": "M12 0H20L18 12H31L33 0H41L39 12H48V20H38L36 30H45V38H35L33 50H25L27 38H14L12 50H4L6 38H0V30H7L9 20H3V12H10Z|M17 20H30L28 30H15Z",
    "$": "M18 -6H27V0H44L39 9H12L10 11V18L12 20H36L45 29V41L36 50H27V56H18V50H0L5 41H33L35 39V32L32 29H9L0 20V9L9 0H18Z",
    "%": "M0 0H19V20H0ZM39 0H49L16 50H6ZM36 30H55V50H36Z|M6 6H13V14H6ZM42 36H49V44H42Z",
    "&": "M10 0H40L35 9H15L12 12V15L31 31L41 21H54L38 37L54 50H39L31 44L25 50H9L0 41V30L9 22L2 16V8Z|M16 28L24 37L20 41H13L10 38V34Z",
    "'": "M0 0H10L6 16H0Z",
    "(": "M12 -3H24L10 11V39L24 53H12L0 41V9Z",
    ")": "M0 -3H12L24 9V41L12 53H0L14 39V11Z",
    "*": "M14 0H22V10L32 5L36 12L26 17L36 23L32 30L22 24V35H14V24L4 30L0 23L10 17L0 12L4 5L14 10Z",
    "+": "M15 5H25V20H40V30H25V45H15V30H0V20H15Z",
    ",": COMMA, "-": "M0 20H32L27 30H0Z", ".": DOT,
    "/": "M27 0H38L11 50H0Z", ":": COLON + DOT, ";": COLON + COMMA,
    "<": "M36 3V14L15 25L36 36V47L0 28V22Z",
    "=": "M0 12H40V21H0ZM0 29H40V38H0Z",
    ">": "M0 3L36 22V28L0 47V36L21 25L0 14Z",
    "?": "M0 0H36L45 9V21L36 30H27V34H16V25L21 20H31L34 17V13L31 10H0ZM16 40H27V50H16Z",
    "@": "M10 0H48L58 10V37H18V15H40V29H49V12L45 8H13L9 12V38L13 42H52L47 50H10L0 40V10Z|M25 22H33V30H25Z",
    "[": "M0 -3H23V6H10V44H23V53H0Z",
    "\\": "M0 0H11L38 50H27Z",
    "]": "M0 -3H23V53H0V44H13V6H0Z",
    "^": "M0 22L15 0H24L39 22H28L19.5 10L11 22Z",
    "_": "M0 51H50V58H0Z", "`": "M0 0H10L16 13H8Z",
    "{": "M14 -3H30V5H19L16 8V19L10 25L16 31V42L19 45H30V53H14L7 46V33L0 26V24L7 17V4Z",
    "|": "M0 -3H8V53H0Z",
    "}": "M0 -3H16L23 4V17L30 24V26L23 33V46L16 53H0V45H11L14 42V31L20 25L14 19V8L11 5H0Z",
    "~": "M0 23L10 15H17L29 24L40 16V27L31 35H24L11 26L0 34Z",
    "–": "M0 21H48V29H0Z", "—": "M0 21H72V29H0Z",
    "…": DOT + "M17 40H28V50H17ZM34 40H45V50H34Z",
    "°": "M5 0H18L23 5V18L18 23H5L0 18V5Z|M7 7H16V16H7Z",
    "·": "M0 20H10V30H0Z",
}


def contours(path):
    for i, part in enumerate(path.split("|")):
        recording = RecordingPen()
        parse_path(part, recording)
        for command, points in recording.value:
            if command == "moveTo":
                shape = []
            if command == "closePath":
                if shape[0] == shape[-1]:
                    shape.pop()
                area = sum(x * v - y * u for (x, y), (u, v) in zip(shape, shape[1:] + shape[:1]))
                if (area < 0) != bool(i):
                    shape.reverse()
                yield shape
            else:
                shape.append(points[0])


def build():
    fb = FontBuilder(1000, isTTF=True)
    glyphs, metrics, cmap = {}, {}, {}

    def add(name, path, width=None):
        shapes = list(contours(path)) if path else []
        ink = max((x for shape in shapes for x, _ in shape), default=0)
        advance = width or ink + 10
        bearing = (advance - ink) / 2
        pen = TTGlyphPen(None)
        for shape in shapes:
            for i, (x, y) in enumerate(shape):
                (pen.lineTo if i else pen.moveTo)((round((x + bearing) * 14), round((50 - y) * 14)))
            pen.closePath()
        glyphs[name] = pen.glyph()
        metrics[name] = (round(advance * 14), round(bearing * 14) if ink else 0)

    add(".notdef", "M0 0H38V50H0Z|M7 7H31V43H7Z")
    add("space", "", 28)
    cmap[32] = cmap[160] = "space"
    for letter in ascii_uppercase:
        add(letter, LETTERS[letter])
        cmap[ord(letter)] = cmap[ord(letter.lower())] = letter
    for char, path in list(SIGNS.items()) + [(str(i), p) for i, p in enumerate(FIGURES)]:
        name = f"uni{ord(char):04X}"
        add(name, path, 60 if char.isdigit() else None)
        cmap[ord(char)] = name
    for char, base in zip("‘’“”−", "''\"\"-"):
        cmap[ord(char)] = cmap[ord(base)]
    fb.setupGlyphOrder(list(glyphs))
    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=840, descent=-160)
    fb.setupNameTable({
        "familyName": "Sidereal Display", "styleName": "Regular",
        "uniqueFontIdentifier": "Sidereal Display Regular 1.000",
        "fullName": "Sidereal Display Regular", "psName": NAME,
        "version": "Version 1.000", "designer": "Sidereal",
        "description": "Original all-caps display lettering for Sidereal.",
    })
    fb.setupOS2(sTypoAscender=840, sTypoDescender=-160, usWinAscent=840,
                usWinDescent=160, sxHeight=700, sCapHeight=700, fsType=0)
    fb.setupPost()
    addOpenTypeFeaturesFromString(fb.font, """
        feature kern {
            pos A [T V W Y] -70;
            pos [T V W Y] A -70;
            pos L [T V W Y] -70;
            pos [P F] A -42;
            pos [V W Y] [C G O Q] -35;
        } kern;
    """)
    fb.font.recalcTimestamp = False
    fb.font["head"].created = fb.font["head"].modified = 3881260800
    target = FONTS / (NAME + ".ttf")
    fb.save(target)
    face = TTFont(target, recalcTimestamp=False)
    assert set(range(32, 127)) <= face.getBestCmap().keys()
    assert sum(face["hmtx"][letter][0] for letter in "SIDEREAL") == (458 + 10) * 14
    face.flavor = "woff2"
    face.save(target.with_suffix(".woff2"))


if __name__ == "__main__":
    build()
