"""Food and drink of the station as item models, near and far (issue #777).

blender -b --factory-startup -noaudio -P build.py -- [--out DIR] [--check]
Writes a near and a far model for each entry of packages/content/src/provisions.ts to
assets/runtime/crew/field-items-r001/field, and lists them in packages/content/src/field-items.catalog.json.
--check compares both with what it builds. Pictures come afterwards from scripts/build_item_icons.py.

Each thing must be known at 40 pixels: outline first, then colour. Drawn in decimetres (1 = 0.1 m), Z up, the front
to -Y, standing on its floor point, closed on all sides. One file has one mesh and at most eight plain colours."""

import argparse
import hashlib
import json
import struct
import sys
from math import cos, pi, sin
from pathlib import Path

import bpy  # noqa: F401  only inside Blender

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent / "station_furnish"))
import forms  # noqa: E402
import planes  # noqa: E402
from forms import Fitting, cut_rect, fillet, ring  # noqa: E402
from mathutils.geometry import tessellate_polygon  # noqa: E402
from pack import triangles  # noqa: E402
from sides import openings, seal  # noqa: E402

OUT = ROOT / "assets/runtime/crew/field-items-r001/field"
LIST = ROOT / "packages/content/src/field-items.catalog.json"
DM = 0.1
# Name: sRGB colour, roughness, metal. No real metal: a room without reflections would show it black.
COLOURS = {
    "white": ("#f4efe4", 0.55, 0), "paper": ("#d9b382", 0.8, 0), "ink": ("#23262e", 0.6, 0), "steel": ("#c3cad4", 0.3, 0),
    "red": ("#d8382e", 0.45, 0), "broth": ("#c9772a", 0.3, 0), "noodle": ("#f6cf6b", 0.6, 0), "leaf": ("#4fae3c", 0.6, 0),
    "yolk": ("#ffab1f", 0.45, 0), "wood": ("#a8683a", 0.7, 0), "dough": ("#fbeed3", 0.6, 0), "green": ("#2f8f57", 0.45, 0),
    "stew": ("#8a3d1c", 0.4, 0), "bean": ("#e3a04c", 0.45, 0), "bread": ("#eac58a", 0.75, 0), "tomato": ("#e2432f", 0.5, 0),
    "blue": ("#2f74d0", 0.4, 0), "oat": ("#c98f4b", 0.85, 0), "nut": ("#6f4022", 0.8, 0), "coffee": ("#4a2a1b", 0.5, 0),
    "mint": ("#bfe3c4", 0.45, 0), "water": ("#6cc4f2", 0.15, 0), "orange": ("#ff8a1c", 0.35, 0), "lemon": ("#ffe04a", 0.4, 0),
    "violet": ("#9a4be0", 0.15, 0), "gold": ("#f3b22e", 0.3, 0),
}
forms.mesh.SLOTS, forms.mesh.PINNED = tuple(COLOURS), {}
planes.GAP, planes.LIFT, planes.LEAST = 0.006, 0.012, 5e-3
THINGS = {}


def thing(name):
    def wrap(fn):
        THINGS[name] = fn
        return fn

    return wrap


def plate_under(p, r, z, n=14):
    """The lid of a bowl, which serves as its saucer."""
    p.lathe("white", [(0, 0), (r * 0.55, 0), (r * 0.62, 0.06), (r, z - 0.05), (r, z), (r * 0.6, z), (0, z - 0.02)], (0, 0), n)


def chunk(p, slot, x, y, z, r, turn=0.0, flat=0.7):
    """A piece of food: a small soft lump."""
    with p.at(x, y, z, turn):
        p.cbox(slot, (-r, r), (-r * 0.75, r * 0.75), (-r * flat, r * flat), r * 0.4, r * 0.28)


def sprig(p, x, y, z, r, turn=0.0):
    """Three leaves that lie on the food."""
    for i in range(3):
        a = turn + i * 2.1
        c, s = cos(a), sin(a)
        q = [(x, y, z), (x + r * (c * 0.55 - s * 0.35), y + r * (s * 0.55 + c * 0.35), z + 0.10), (x + r * c, y + r * s, z + 0.03), (x + r * (c * 0.55 + s * 0.35), y + r * (s * 0.55 - c * 0.35), z + 0.10)]
        p.face("leaf", q[::-1])
        p.face("leaf", q, shade=0.7)


@thing("food-noodle-bowl")
def _(p):
    plate_under(p, 0.95, 0.20)
    n = 16
    p.lathe("red", [(0.42, 0.18), (0.42, 0.28), (0.78, 0.50), (0.98, 0.82), (1.04, 1.08), (0.92, 1.08), (0.92, 1.00), (0, 1.00)], (0, 0), n)
    p.lathe("white", [(1.04, 1.08), (1.07, 1.12), (1.07, 1.18), (1.02, 1.22), (0.95, 1.20), (0.92, 1.05)], (0, 0), n)
    p.lathe("broth", [(0.93, 1.05), (0, 1.05)], (0, 0), n)
    # Noodles: a heap of coils on the left and in the middle.
    for x, y, z, r in ((-0.30, 0.10, 1.10, 0.48), (-0.22, 0.02, 1.22, 0.34), (-0.30, 0.10, 1.32, 0.18)):
        k = 9
        p.tube("noodle", [(x + r * cos(2 * pi * i / k), y + r * sin(2 * pi * i / k), z + 0.03 * (i % 2)) for i in range(k)], 0.10, 5, closed=True)
    # Half an egg, greens, a red slice.
    with p.at(0.42, -0.36, 1.12, 0.4, 0.25):
        p.lathe("white", [(0.27, -0.10), (0.29, 0.02), (0.25, 0.10), (0.13, 0.11)], (0, 0), 10)
        p.lathe("yolk", [(0.14, 0.10), (0.10, 0.16), (0, 0.18)], (0, 0), 8)
    sprig(p, 0.42, 0.34, 1.10, 0.40, 0.3)
    p.lathe("tomato", [(0.17, 1.06), (0.17, 1.13), (0, 1.14)], (0.02, -0.62), 9)
    # Chopsticks across the rim.
    for s in (0, 1):
        p.tube("wood", [(0.10 + s * 0.17, 1.12, 1.30), (0.92 + s * 0.14, -0.86 + s * 0.10, 1.26)], 0.045, 5)


@thing("food-dumplings")
def _(p):
    # A folded box, open: the lid stands up behind.
    lv = lambda a, b: cut_rect((-a, a), (-b, b), 0.06)
    p.loft("paper", [(0, lv(0.92, 0.62)), (0.46, lv(1.06, 0.74))], 0.03, 1, 1, (), "u")
    for (x0, x1), (y0, y1) in (((-1.06, 1.06), (-0.74, -0.66)), ((-1.06, 1.06), (0.66, 0.74)), ((-1.06, -0.98), (-0.7, 0.7)), ((0.98, 1.06), (-0.7, 0.7))):
        p.box("paper", (x0, x1), (y0, y1), (0.40, 0.56), 0.02, shade=1.05)
    p.box("white", (-1.0, 1.0), (-0.68, 0.68), (0.30, 0.42), 0, skip="d", shade=0.95)
    with p.at(0, 0.72, 0.50, 0, -0.30):
        p.prism("paper", [(-1.06, 0), (1.06, 0), (1.06, 0.78), (0.90, 0.96), (-0.90, 0.96), (-1.06, 0.78)], -0.04, 0.04, "y", 0.02)
        p.flat("red", ring(0.26, 12, 0, (0, 0.50)), 0, -0.052)
        p.flat("white", [(-0.13, 0.42), (0.13, 0.42), (0.09, 0.56), (0, 0.63), (-0.09, 0.56)], 0, -0.066)
    p.box("red", (-1.07, 1.07), (-0.752, -0.62), (0.16, 0.27), 0.0)
    # Six dumplings with a twisted tip.
    for i, x in enumerate((-0.63, 0.0, 0.63)):
        for y in (-0.33, 0.31):
            p.lathe("dough", [(0.22, 0.40), (0.30, 0.50), (0.28, 0.62), (0.15, 0.74), (0.06, 0.78)], (x, y), 9, i * 0.4, sharp=0.5)
            p.lathe("dough", [(0.09, 0.76), (0.10, 0.83), (0, 0.87)], (x, y), 6, i * 0.9, shade=0.86)


@thing("food-bean-stew")
def _(p):
    plate_under(p, 0.95, 0.20)
    n = 16
    p.lathe("green", [(0.70, 0.18), (0.88, 0.28), (0.96, 0.52), (0.96, 1.00)], (0, 0), n)
    p.lathe("white", [(0.96, 1.00), (1.03, 1.02), (1.03, 1.12), (0.97, 1.16), (0.90, 1.14), (0.87, 1.00)], (0, 0), n)
    p.lathe("stew", [(0.88, 1.02), (0.5, 1.08), (0, 1.10)], (0, 0), n)
    # Two ears make a pot of it.
    for s in (-1, 1):
        with p.at(0, 0, 0, 0 if s > 0 else pi):
            p.tube("green", fillet([(0.90, -0.30, 0.86), (1.28, -0.26, 0.90), (1.28, 0.26, 0.90), (0.90, 0.30, 0.86)], 0.14, False, 2), 0.095, 6)
    for x, y, slot, r, t in ((-0.45, 0.28, "bean", 0.17, 0.3), (0.05, 0.46, "bean", 0.16, 1.2), (-0.10, -0.05, "bean", 0.17, 2.0), (-0.52, -0.26, "tomato", 0.15, 0.7), (0.38, -0.42, "bean", 0.16, 2.6), (-0.06, -0.56, "bean", 0.16, 0.1), (0.36, 0.16, "yolk", 0.15, 0.8)):
        chunk(p, slot, x, y, 1.12, r, t)
    sprig(p, -0.16, 0.24, 1.16, 0.34, 1.0)
    # The spoon stands in it.
    with p.at(0.46, 0.20, 1.06, -0.55, 0, 0.62):
        p.box("steel", (-0.05, 0.05), (-0.025, 0.025), (0, 0.98), 0.012)
        p.prism("steel", [(-0.06, 0.92), (0.06, 0.92), (0.13, 1.06), (0.13, 1.20), (0, 1.27), (-0.13, 1.20), (-0.13, 1.06)], -0.03, 0.03, "y", 0.015)


@thing("food-garden-wrap")
def _(p):
    # One wrap, cut in two: each half in its paper, the cut end up, side by side on a tray.
    n = 14
    p.box("wood", (-1.02, 1.02), (-0.52, 0.52), (0, 0.10), 0.04)
    for s in (-1, 1):
        with p.at(s * 0.44, s * 0.05, 0.08, s * 0.5, 0.16, 0.20 * s):
            p.lathe("bread", [(0.40, 0.50), (0.43, 0.60), (0.43, 1.18), (0.40, 1.26), (0.35, 1.27)], (0, 0), n)
            p.lathe("leaf", [(0.35, 1.26), (0.35, 1.32), (0.27, 1.33), (0.26, 1.27)], (0, 0), n)
            p.lathe("bread", [(0.265, 1.275), (0, 1.275)], (0, 0), n, shade=0.92)
            chunk(p, "tomato", -0.09, -0.10, 1.29, 0.13, 0.4)
            chunk(p, "yolk", 0.12, -0.04, 1.29, 0.11, 1.4)
            chunk(p, "leaf", -0.01, 0.13, 1.29, 0.11, 2.2)
            # Paper: folded under, turned over at the top, with one white band.
            p.lathe("green", [(0.30, 0.02), (0.38, 0.10), (0.455, 0.70), (0.48, 0.72), (0.48, 0.80), (0.42, 0.80)], (0, 0), n)
            p.lathe("white", [(0.418, 0.36), (0.435, 0.36), (0.450, 0.48), (0.432, 0.48)], (0, 0), n)
            # Toasted spots on the dough.
            for k in range(4):
                with p.at(0, 0, 0.96 + 0.08 * (k % 2), k * 1.57 + 0.3):
                    p.prism("oat", [(-0.10, -0.05), (0.10, -0.03), (0.09, 0.05), (-0.08, 0.04)], -0.436, -0.38, "y", 0, skip_ends="1")


@thing("food-ration-bar")
def _(p):
    # The sleeve is torn open on the right: a bitten bar looks out.
    p.slab("blue", (-0.98, 0.34), (-0.42, 0.42), (0.03, 0.42), 0.10, 0.03)
    p.box("blue", (-1.24, -0.96), (-0.40, 0.40), (0.17, 0.26), 0.0, shade=0.85)
    for i in range(4):
        p.box("white", (-1.30, -1.22), (-0.40 + i * 0.2, -0.28 + i * 0.2), (0.175, 0.255), 0.0)
    p.slab("white", (0.30, 0.42), (-0.435, 0.435), (0.015, 0.435), 0.11, 0.0, shade=0.95)
    p.box("oat", (0.36, 1.22), (-0.35, 0.35), (0.07, 0.37), 0.05)
    p.box("oat", (1.10, 1.36), (-0.35, 0.02), (0.07, 0.36), 0.05, shade=0.92)
    for x, y, r, t in ((0.60, -0.16, 0.10, 0.2), (0.86, 0.12, 0.11, 1.0), (1.06, -0.18, 0.09, 1.9), (0.62, 0.20, 0.08, 2.4), (1.24, -0.12, 0.08, 0.4)):
        chunk(p, "nut", x, y, 0.37, r, t, 0.6)
    p.plate("lemon", -0.80, -0.26, 0.16, 0.26, 0.432, 0.08, "top")
    for i in range(3):
        a = -0.62 + i * 0.27
        p.flat("blue", [(a, -0.16), (a + 0.12, -0.16), (a + 0.24, 0.16), (a + 0.12, 0.16)], 0, 0, 0.446, "top")


@thing("drink-coffee")
def _(p):
    n = 14
    p.lathe("white", [(0.44, 0), (0.46, 0.03), (0.60, 1.42)], (0, 0), n)
    p.lathe("wood", [(0.505, 0.38), (0.535, 0.38), (0.605, 1.05), (0.575, 1.05)], (0, 0), n)
    p.lathe("ink", [(0.60, 1.38), (0.67, 1.40), (0.67, 1.50), (0.62, 1.54), (0.60, 1.66), (0.55, 1.70), (0.50, 1.70), (0.48, 1.64), (0, 1.64)], (0, 0), n, shade=1.3)
    p.box("coffee", (-0.10, 0.10), (-0.47, -0.36), (1.62, 1.672), 0.0)
    # A bean on the sleeve.
    with p.at(0, 0, 0.72, 0, -0.104):
        y = -0.60
        with p.at(0, y, 0, 0, 0, 0.5):
            p.prism("white", [(0.15 * cos(2 * pi * i / 10), 0.21 * sin(2 * pi * i / 10)) for i in range(10)], -0.02, 0.10, "y", 0, skip_ends="1")
            p.flat("coffee", [(-0.045, -0.20), (0.0, -0.20), (0.045, 0.0), (0.02, 0.20), (-0.02, 0.20), (0.01, 0.0)], 0, -0.034)


@thing("drink-tea")
def _(p):
    # A low mug with a handle, a lid and the label of the bag.
    n = 16
    p.lathe("mint", [(0.48, 0), (0.56, 0.05), (0.62, 0.20), (0.64, 0.92)], (0, 0), n)
    p.lathe("green", [(0.632, 0.24), (0.650, 0.25), (0.655, 0.42), (0.638, 0.43)], (0, 0), n)
    p.lathe("green", [(0.62, 0.90), (0.70, 0.92), (0.70, 1.00), (0.60, 1.07), (0.18, 1.12)], (0, 0), n)
    p.lathe("green", [(0.09, 1.11), (0.09, 1.17), (0.15, 1.22), (0.13, 1.30), (0, 1.32)], (0, 0), 10)
    p.tube("mint", fillet([(0.60, 0, 0.80), (1.06, 0, 0.80), (1.02, 0, 0.26), (0.58, 0, 0.26)], 0.22, False, 3), 0.085, 6)
    with p.at(0, 0, 0, 0.12):
        p.tube("white", [(0, -0.68, 0.96), (0, -0.735, 0.90), (0, -0.70, 0.70)], 0.018, 4)
        p.prism("white", [(-0.13, 0.36), (0.13, 0.36), (0.13, 0.64), (0, 0.74), (-0.13, 0.64)], -0.72, -0.685, "y", 0.0)
        p.flat("leaf", [(0, 0.40), (0.085, 0.51), (0, 0.63), (-0.085, 0.51)], 0, -0.734)


@thing("drink-water")
def _(p):
    n = 14
    p.lathe("water", [(0.36, 0), (0.42, 0.05), (0.42, 0.62), (0.385, 0.70), (0.385, 0.76), (0.42, 0.84), (0.42, 1.52), (0.34, 1.80), (0.20, 1.98), (0.19, 2.06)], (0, 0), n)
    p.lathe("blue", [(0.424, 0.92), (0.436, 0.93), (0.436, 1.44), (0.424, 1.45)], (0, 0), n)
    p.lathe("white", [(0.25, 2.04), (0.26, 2.06), (0.26, 2.26), (0.22, 2.31), (0, 2.31)], (0, 0), 12)
    # Bring it back: a loop at the cap.
    p.tube("white", [(0.20 + 0.17 * (1 - cos(2 * pi * i / 10)), 0, 2.10 + 0.17 * sin(2 * pi * i / 10)) for i in range(10)], 0.035, 5, closed=True)
    # A drop on the label.
    p.prism("white", [(0.0, 1.38), (-0.09, 1.23), (-0.13, 1.12), (-0.10, 1.03), (0, 0.99), (0.10, 1.03), (0.13, 1.12), (0.09, 1.23)], -0.462, -0.38, "y", 0, skip_ends="1")


@thing("drink-citrus-fizz")
def _(p):
    n = 16
    p.lathe("steel", [(0.38, 0), (0.42, 0.02), (0.48, 0.12)], (0, 0), n)
    p.lathe("orange", [(0.48, 0.12), (0.50, 0.17), (0.50, 1.36), (0.48, 1.42)], (0, 0), n)
    p.lathe("steel", [(0.48, 1.42), (0.41, 1.52), (0.43, 1.55), (0.43, 1.60), (0.39, 1.60), (0.37, 1.54), (0, 1.54)], (0, 0), n)
    p.lathe("white", [(0.502, 0.22), (0.512, 0.23), (0.512, 0.33), (0.502, 0.34)], (0, 0), n)
    with p.at(0, 0, 1.545, 0.5):
        p.box("steel", (-0.10, 0.10), (-0.24, 0.10), (0, 0.05), 0.015, shade=0.8)
        p.box("ink", (-0.09, 0.09), (0.12, 0.27), (-0.01, 0.012), 0)
    # A slice of lemon, front and back.
    for t in (0, pi):
        with p.at(0, 0, 0.86, t):
            p.prism("white", ring(0.35, 14), -0.535, -0.30, "y", 0, skip_ends="1")
            p.flat("lemon", ring(0.30, 14), 0, -0.548)
            for i in range(6):
                a = i * pi / 3
                c, s = cos(a), sin(a)
                p.flat("white", [(-s * 0.018, c * 0.018), (s * 0.018, -c * 0.018), (0.29 * c + s * 0.018, 0.29 * s - c * 0.018), (0.29 * c - s * 0.018, 0.29 * s + c * 0.018)], 0, -0.561)


@thing("drink-ring-tonic")
def _(p):
    # A sealed glass on a stem with a golden ring round it, like a planet.
    n = 16
    p.lathe("gold", [(0, 0), (0.40, 0), (0.42, 0.05), (0.38, 0.09), (0.09, 0.15), (0.075, 0.50), (0.12, 0.56)], (0, 0), n)
    p.lathe("violet", [(0.12, 0.54), (0.36, 0.66), (0.48, 0.90), (0.50, 1.14), (0.44, 1.40)], (0, 0), n)
    p.lathe("white", [(0.44, 1.38), (0.47, 1.40), (0.47, 1.47), (0.40, 1.52), (0, 1.54)], (0, 0), n)
    p.lathe("gold", [(0.10, 1.53), (0.10, 1.62), (0, 1.64)], (0, 0), 8)
    with p.at(0, 0, 1.02, 0, -0.10, -0.20):
        p.lathe("gold", [(0.50, -0.02), (0.76, -0.035), (0.79, 0), (0.76, 0.035), (0.50, 0.02)], (0, 0), 20)
    for x, z, r in ((-0.16, 1.22, 0.055), (0.05, 1.30, 0.04), (-0.05, 0.80, 0.045)):
        p.prism("white", ring(r, 7, 0, (x, z)), -0.505, -0.36, "y", 0, skip_ends="1")


def build(name, lod):
    p = Fitting(name, (1, 1, 1), "", "provisions", lod)
    THINGS[name](p)
    seal(p)
    for _ in range(6):
        if not planes.part_planes(p, lambda points: triangles(points, tessellate_polygon)):
            break
    return p


def linear(hex_):
    v = [int(hex_[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return [round(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4, 5) for c in v] + [1]


def glb(p, name, *, held=False):
    """One mesh, one part for each colour. Same input, same bytes."""
    high = max(v.z for v in p.verts)
    groups = {}
    for face, slot, normals, shade in zip(p.faces, p.slots, p.normals, p.shades):
        rows, index, seen = groups.setdefault(slot, ([], [], {}))
        points = [p.verts[k] for k in face]
        ids = []
        for v, n in zip(points, normals):
            # Soft shade towards the floor, as on the other items.
            grey = round(min(1, shade * (0.74 + 0.26 * min(1, v.z / high / 0.45))), 3)
            row = (round(v.x * DM, 5), round(v.z * DM, 5), round(-v.y * DM, 5), round(n.x, 3), round(n.z, 3), round(-n.y, 3), grey)
            if row not in seen:
                seen[row] = len(rows)
                rows.append(row)
            ids.append(seen[row])
        for t in triangles(points, tessellate_polygon):
            t = [ids[k] for k in t]
            if len(set(t)) == 3:
                index += t
    blob, views, accessors, parts, materials, count = bytearray(), [], [], [], [], 0

    def add(data, target, kind, n, type_, **more):
        views.append(dict(buffer=0, byteOffset=len(blob), byteLength=len(data), target=target))
        blob.extend(data)
        blob.extend(b"\0" * (-len(blob) % 4))
        accessors.append(dict(bufferView=len(views) - 1, componentType=kind, count=n, type=type_, **more))
        return len(accessors) - 1

    f32 = lambda v: struct.unpack("<f", struct.pack("<f", v))[0]
    for slot in sorted(groups):
        rows, index, _ = groups[slot]
        n = len(rows)
        attributes = dict(
            POSITION=add(b"".join(struct.pack("<3f", *r[:3]) for r in rows), 34962, 5126, n, "VEC3", min=[f32(min(r[a] for r in rows)) for a in range(3)], max=[f32(max(r[a] for r in rows)) for a in range(3)]),
            NORMAL=add(b"".join(struct.pack("<3f", *r[3:6]) for r in rows), 34962, 5126, n, "VEC3"),
            COLOR_0=add(b"".join(struct.pack("<3f", *[r[6]] * 3) for r in rows), 34962, 5126, n, "VEC3"),
        )
        hex_, rough, metal = COLOURS[slot]
        parts.append(dict(attributes=attributes, indices=add(struct.pack(f"<{len(index)}H", *index), 34963, 5123, len(index), "SCALAR"), material=len(materials)))
        materials.append(dict(name=f"food:{slot}", pbrMetallicRoughness=dict(baseColorFactor=linear(hex_), roughnessFactor=rough, metallicFactor=metal)))
        count += len(index) // 3
    doc = dict(asset=dict(version="2.0", generator="sidereal provisions"), scene=0, scenes=[dict(nodes=[0])], nodes=[dict(name=f"item.{name.replace('-', '_')}", mesh=0)],
               meshes=[dict(name=name, primitives=parts)], materials=materials, accessors=accessors, bufferViews=views, buffers=[dict(byteLength=len(blob))])
    if held:
        doc["asset"]["generator"] = "sidereal hand tools"
        doc["scenes"][0]["nodes"].append(1)
        doc["nodes"].append(dict(name="socket.grip"))
        for material in materials:
            slot = material["name"].split(":")[1]
            material["name"] = "tool:" + slot
            if slot == "signal":
                material["emissiveFactor"] = linear(COLOURS[slot][0])[:3]
    text = json.dumps(doc, separators=(",", ":"), sort_keys=True).encode()
    text += b" " * (-len(text) % 4)
    body = struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob)
    return struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body, count, len(materials)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path)
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
    out, wrong, made = a.out or OUT, [], {}
    text = LIST.read_text()
    listed = json.loads(text)
    out.mkdir(parents=True, exist_ok=True)
    for name in sorted(THINGS):
        files = {}
        for lod in (0, 1):
            p = build(name, lod)
            loose = {k: round(v, 3) for k, v in openings(p, slits=False)[0].items() if v > 0.012}
            if loose:
                wrong.append(f"{name}.lod{lod} open side {loose}")
            data, count, colours = glb(p, name)
            file = f"{name.replace('-', '_')}{'.lod1' if lod else ''}.glb"
            made[file] = data
            files[f"lod{lod}"] = dict(file=f"field/{file}", sha256=hashlib.sha256(data).hexdigest(), bytes=len(data), tris=count)
            size = [round((max(v[k] for v in p.verts) - min(v[k] for v in p.verts)) * DM, 3) for k in range(3)]
            print(f"  {file:24} {count:5} triangles  {colours} colours  {size} m")
        listed["items"][f"item.{name.replace('-', '_')}"] = dict(files=files, palette={}, families={}, fixedGlow=True)
    if a.check:
        wrong += [f"{f} differs" for f, d in made.items() if (OUT / f).read_bytes() != d] + ([] if json.loads(text) == listed else ["the list differs"])
    else:
        for file, data in made.items():
            (out / file).write_bytes(data)
        if not a.out:
            LIST.write_text(json.dumps(listed, indent=2) + "\n")
    if wrong:
        raise SystemExit("\n".join(wrong))
    print("PROVISIONS", "same as in the repository" if a.check else "written")


if __name__ == "__main__":
    main()
