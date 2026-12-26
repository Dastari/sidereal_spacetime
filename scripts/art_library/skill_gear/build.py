"""What people set down with a skill, as models: the beacon of a rally point, the case of a triage field,
the air tanks left in space and the field bench (issue #1465).

blender -b --factory-startup -noaudio -P scripts/art_library/skill_gear/build.py [-- --out DIR | --check]
Writes assets/runtime/equipment/skill-gear-r001/<name>.glb. --check compares with what it builds.

Rescue gear looks the same whoever carries it: white and navy with one strong signal colour, like the medkit.
Metres, Z up, the front to -Y, standing on its floor point (the tanks: round their middle), closed on all sides.
A part with a name of its own is a node round its pivot, which the game moves. The paint `glow` gets the colour
of the skill from the game (packages/render/src/skill-gear.ts)."""

import argparse
import json
import struct
import sys
from math import pi
from pathlib import Path

import bpy  # noqa: F401  only inside Blender

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent / "station_furnish"))
import forms  # noqa: E402
import planes  # noqa: E402
from forms import Fitting, ring  # noqa: E402
from mathutils.geometry import tessellate_polygon  # noqa: E402
from pack import triangles  # noqa: E402
from sides import openings, seal  # noqa: E402

OUT = ROOT / "assets/runtime/equipment/skill-gear-r001"
# Name: sRGB colour, roughness. No real metal: a room without reflections would show it black.
COLOURS = {
    "white": ("#eef2fa", 0.4), "navy": ("#17338c", 0.38), "dark": ("#1f2431", 0.6), "steel": ("#a9b7cb", 0.3),
    "amber": ("#ffab12", 0.36), "green": ("#10b866", 0.36), "orange": ("#ff7414", 0.36), "red": ("#e0243a", 0.36),
    "linen": ("#f7efdd", 0.8), "glow": ("#ffffff", 0.4),
}
forms.mesh.SLOTS, forms.mesh.PINNED = tuple(COLOURS), {}
THINGS = {}


def thing(name):
    def wrap(fn):
        THINGS[name] = fn
        return fn

    return wrap


def mark(p, r, lo, hi, slot="glow"):
    """The medical mark of the stations, approved on 2026-12-23: a diamond above an open V. As in forms.medmark."""
    for q in (
        [(-1.0, 0.2), (0.0, -0.9), (0.0, -0.33), (-0.48, 0.2)],
        [(0.0, -0.9), (1.0, 0.2), (0.48, 0.2), (0.0, -0.33)],
        [(0.0, 0.08), (0.42, 0.5), (0.0, 0.92), (-0.42, 0.5)],
    ):
        p.prism(slot, [(r * a, r * b) for a, b in q], lo, hi, "y", 0)


@thing("beacon")
def _(p):
    # Three folding legs with broad feet.
    for i in range(3):
        with p.at(turn=i * 2 * pi / 3 + pi / 6):
            p.prism("navy", [(0.10, 0.16), (0.10, 0.27), (0.17, 0.27), (0.42, 0.11), (0.42, 0.05), (0.34, 0.05)], -0.05, 0.05, "y", 0.012)
            p.cbox("dark", (0.33, 0.50), (-0.085, 0.085), (0, 0.06), 0.03, 0.012)
            p.cbox("amber", (0.36, 0.475), (-0.06, 0.06), (0.058, 0.095), 0.02, 0.01)
            p.tube("steel", [(0.15, 0, 0.36), (0.30, 0, 0.17)], 0.018, 6)
    # The battery: a heavy octagon, then a slim body with light bars on four sides.
    p.loft("white", [(0.12, ring(0.16, 8, pi / 8)), (0.17, ring(0.205, 8, pi / 8)), (0.36, ring(0.205, 8, pi / 8)), (0.42, ring(0.16, 8, pi / 8))], 0.014)
    for i in range(4):
        with p.at(turn=i * pi / 2 + pi / 4):
            p.box("navy", (-0.055, 0.055), (-0.202, -0.18), (0.20, 0.34), 0.01)
            with p.fine():
                for z in (0.225, 0.262, 0.299):
                    p.box("dark", (-0.04, 0.04), (-0.208, -0.19), (z, z + 0.018), 0)
    p.loft("navy", [(0.41, ring(0.135, 8, pi / 8)), (0.79, ring(0.115, 8, pi / 8))], 0.012)
    for i in range(4):
        with p.at(turn=i * pi / 2):
            p.box("white", (-0.047, 0.047), (-0.136, -0.10), (0.44, 0.77), 0.01)
            p.box("glow", (-0.024, 0.024), (-0.146, -0.12), (0.48, 0.73), 0.008)
    # A striped collar carries the cage of the lamp.
    p.loft("white", [(0.78, ring(0.15, 8, pi / 8)), (0.80, ring(0.178, 8, pi / 8)), (0.88, ring(0.178, 8, pi / 8)), (0.90, ring(0.16, 8, pi / 8))], 0.01)
    for i in range(8):
        with p.at(turn=i * pi / 4):
            p.box("amber" if i % 2 else "dark", (-0.05, 0.05), (-0.176, -0.15), (0.815, 0.868), 0.006)
    for i in range(4):
        with p.at(turn=i * pi / 2 + pi / 4):
            p.box("dark", (-0.018, 0.018), (-0.155, -0.12), (0.88, 1.22), 0.007)
    p.loft("white", [(1.20, ring(0.172, 8, pi / 8)), (1.25, ring(0.172, 8, pi / 8)), (1.31, ring(0.10, 8, pi / 8))], 0.012)
    p.lathe("amber", [(0.062, 1.30), (0.062, 1.335), (0.045, 1.355), (0, 1.355)], (0, 0), 10)
    p.tube("steel", [(0.12, 0.06, 1.24), (0.12, 0.06, 1.56)], 0.009, 5)
    p.lathe("amber", [(0.0, 1.545), (0.022, 1.56), (0.022, 1.58), (0, 1.60)], (0.12, 0.06), 8)
    # A grip, so that somebody can have carried it here.
    p.tube("steel", [(-0.06, 0.12, 0.76), (-0.06, 0.20, 0.73), (-0.06, 0.20, 0.55), (-0.06, 0.13, 0.50)], 0.016, 6)
    p.tube("steel", [(0.06, 0.12, 0.76), (0.06, 0.20, 0.73), (0.06, 0.20, 0.55), (0.06, 0.13, 0.50)], 0.016, 6)
    p.slab("dark", (-0.075, 0.075), (0.182, 0.222), (0.62, 0.66), 0.012, 0.006)
    with p.moving("lamp", (0, 0, 1.05)):
        p.lathe("glow", [(0.0, 0.905), (0.06, 0.905), (0.092, 0.94), (0.092, 0.99), (0.076, 1.005), (0.092, 1.02), (0.092, 1.07), (0.076, 1.085), (0.092, 1.10), (0.092, 1.15), (0.06, 1.185), (0, 1.185)], (0, 0), 12)
    # The shade that runs round the lamp.
    with p.moving("shade", (0, 0, 1.05)):
        for a in (-0.62, 0, 0.62):
            with p.at(turn=a):
                p.box("steel", (-0.038, 0.038), (0.104, 0.117), (0.915, 1.175), 0.004)


@thing("triage")
def _(p):
    # The case stands open, its lid is the back wall.
    p.cbox("white", (-0.37, 0.37), (-0.25, 0.25), (0.05, 0.25), 0.06, 0.02)
    p.cbox("green", (-0.378, 0.378), (-0.258, 0.258), (0.135, 0.185), 0.062, 0.01)
    p.cbox("dark", (-0.33, 0.33), (-0.21, 0.21), (0.24, 0.262), 0.04, 0.006)
    for x in (-0.29, 0.29):
        for y in (-0.18, 0.18):
            p.cbox("dark", (x - 0.055, x + 0.055), (y - 0.055, y + 0.055), (0, 0.06), 0.02, 0.01)
    for x in (-0.2, 0.2):
        p.box("steel", (x - 0.035, x + 0.035), (-0.272, -0.24), (0.15, 0.235), 0.008)
    # What lies in it: five ampoules, two bandages, an injector.
    for i in range(5):
        x = -0.285 + i * 0.062
        p.box("steel", (x - 0.024, x + 0.024), (-0.17, 0.03), (0.258, 0.272), 0.004)
        with p.at(x, -0.155, 0.292, tilt=-pi / 2):
            p.lathe("glow" if i % 2 == 0 else "red", [(0, 0), (0.02, 0.004), (0.02, 0.125), (0.01, 0.14)], (0, 0), 8)
            p.lathe("white", [(0.012, 0.135), (0.016, 0.14), (0.016, 0.17), (0, 0.17)], (0, 0), 8)
    for i, y in enumerate((-0.10, 0.03)):
        with p.at(0.08, y, 0.312, roll=pi / 2):
            p.lathe("linen", [(0.018, 0.0), (0.05, 0.0), (0.054, 0.012), (0.054, 0.098), (0.05, 0.11), (0.018, 0.11), (0.018, 0.0)], (0, 0), 12)
            p.lathe("green", [(0.0555, 0.04), (0.0555, 0.07)], (0, 0), 12)
    p.box("navy", (0.235, 0.30), (-0.16, 0.05), (0.262, 0.31), 0.012)
    p.box("white", (0.244, 0.291), (-0.13, -0.03), (0.305, 0.325), 0.006)
    p.tube("steel", [(0.2675, -0.155, 0.287), (0.2675, -0.205, 0.287)], 0.009, 6)
    p.box("orange", (0.247, 0.288), (0.045, 0.075), (0.27, 0.303), 0.006)
    p.cbox("linen", (-0.30, -0.02), (0.075, 0.19), (0.258, 0.30), 0.02, 0.012)
    p.box("green", (-0.185, -0.135), (0.07, 0.195), (0.262, 0.306), 0.006)
    p.cbox("navy", (0.05, 0.31), (0.09, 0.19), (0.258, 0.315), 0.02, 0.012)
    # The lid, a little past upright: pictures of the patients inside, the mark outside.
    with p.at(0, 0.235, 0.24, tilt=-0.22):
        p.prism("white", [(-0.37, 0.0), (0.37, 0.0), (0.37, 0.36), (0.31, 0.42), (-0.31, 0.42), (-0.37, 0.36)], 0.0, 0.085, "y", 0.018)
        p.prism("dark", [(-0.32, 0.05), (0.32, 0.05), (0.32, 0.33), (0.28, 0.37), (-0.28, 0.37), (-0.32, 0.33)], -0.012, 0.01, "y", 0.005)
        p.box("glow", (-0.28, 0.02), (-0.018, 0.0), (0.10, 0.12), 0)
        for i, h in enumerate((0.05, 0.13, 0.08, 0.19, 0.11, 0.15)):
            p.box("glow", (-0.28 + i * 0.05, -0.25 + i * 0.05), (-0.018, 0.0), (0.12, 0.12 + h), 0)
        for i, z in enumerate((0.11, 0.18, 0.25)):
            p.box(("red", "amber", "green")[i], (0.09, 0.27), (-0.03, 0.0), (z, z + 0.045), 0.006)
        p.prism("green", [(-0.378, 0.20), (0.378, 0.20), (0.378, 0.25), (-0.378, 0.25)], -0.004, 0.093, "y", 0.006)
        with p.at(0, 0, 0.215):
            p.prism("green", ring(0.15, 12), 0.08, 0.10, "y", 0.006)
            with p.at(0, 0.10, 0, turn=pi):
                mark(p, 0.105, -0.012, 0.002)
        p.tube("steel", [(-0.10, 0.045, 0.41), (-0.10, 0.045, 0.47), (0.10, 0.045, 0.47), (0.10, 0.045, 0.41)], 0.014, 6)
    # A pole with a bag of saline.
    p.tube("steel", [(0.33, 0.20, 0.22), (0.33, 0.20, 0.99), (0.33, 0.10, 1.03), (0.33, 0.02, 1.00)], 0.014, 6)
    p.cbox("dark", (0.295, 0.365), (0.165, 0.235), (0.235, 0.33), 0.012, 0.006)
    p.cbox("white", (0.285, 0.375), (0.0, 0.04), (0.71, 0.97), 0.01, 0.012)
    p.box("green", (0.283, 0.377), (-0.004, 0.044), (0.72, 0.85), 0.012)
    p.tube("steel", [(0.33, 0.02, 0.72), (0.33, 0.01, 0.60), (0.30, -0.02, 0.45), (0.29, -0.06, 0.32)], 0.006, 5)
    # The mark that stands over it.
    with p.moving("mark", (0, 0, 0.80)):
        with p.at(-0.02, 0, 0.80):
            mark(p, 0.17, -0.025, 0.025)


@thing("air")
def _(p):
    # Two bottles beside each other, with round shoulders in the colour of air.
    for x in (-0.29, 0.29):
        with p.at(x, -0.66, 0, tilt=-pi / 2):
            p.lathe("steel", [(0, -0.05), (0.05, -0.05), (0.06, -0.03), (0.06, 0.02)], (0, 0), 10)
            p.lathe("green", [(0.06, 0.0), (0.15, 0.025), (0.215, 0.09), (0.235, 0.17), (0.235, 0.27)], (0, 0), 16)
            p.lathe("white", [(0.235, 0.27), (0.24, 0.275), (0.24, 1.03), (0.235, 1.035)], (0, 0), 16)
            p.lathe("glow", [(0.241, 0.33), (0.249, 0.335), (0.249, 0.385), (0.241, 0.39)], (0, 0), 16)
            p.lathe("green", [(0.235, 1.035), (0.235, 1.12), (0.215, 1.20), (0.15, 1.27), (0.07, 1.295), (0, 1.295)], (0, 0), 16)
            # The tap.
            p.lathe("steel", [(0.045, -0.12), (0.045, -0.05)], (0, 0), 8)
            p.lathe("red", [(0, -0.155), (0.08, -0.155), (0.09, -0.14), (0.09, -0.12), (0.08, -0.105), (0, -0.105)], (0, 0), 8)
    # The frame that holds them: two hoops and four bumpers.
    for y in (-0.30, 0.34):
        for z0, z1 in ((0.235, 0.30), (-0.30, -0.235)):
            p.slab("navy", (-0.50, 0.50), (y - 0.055, y + 0.055), (z0, z1), 0.018, 0.012)
        for s in (-1, 1):
            p.prism("navy", [(s * 0.46, -0.30), (s * 0.60, -0.17), (s * 0.60, 0.17), (s * 0.46, 0.30), (s * 0.46, 0.23), (s * 0.535, 0.14), (s * 0.535, -0.14), (s * 0.46, -0.23)], y - 0.055, y + 0.055, "y", 0.01)
            p.box("amber", (s * 0.615 - 0.022, s * 0.615 + 0.022), (y - 0.065, y + 0.065), (-0.12, 0.12), 0.012)
    for s in (-1, 1):
        p.slab("steel", (s * 0.585 - 0.022, s * 0.585 + 0.022), (-0.30, 0.34), (-0.022, 0.022), 0.01, 0.006, axis="y")
    # The box in the middle divides the air. Its three lamps are the game's.
    p.cbox("white", (-0.12, 0.12), (-0.24, 0.50), (0.12, 0.27), 0.035, 0.016)
    p.cbox("dark", (-0.075, 0.075), (-0.17, 0.435), (0.262, 0.284), 0.03, 0.006)
    p.cbox("navy", (-0.10, 0.10), (-0.50, -0.24), (0.06, 0.235), 0.03, 0.014)
    with p.at(0, -0.37, 0.235):
        p.lathe("steel", [(0.075, -0.01), (0.075, 0.018), (0.065, 0.025), (0.056, 0.018)], (0, 0), 12)
        p.lathe("linen", [(0.058, 0.012), (0, 0.012)], (0, 0), 12)
        p.box("red", (-0.007, 0.007), (-0.01, 0.045), (0.012, 0.02), 0)
    p.box("dark", (-0.08, 0.08), (-0.45, 0.46), (-0.16, 0.13), 0.02)
    # Two hoses with a mouthpiece each, for whoever comes.
    for s in (-1, 1):
        p.tube("dark", [(s * 0.06, -0.49, 0.16), (s * 0.07, -0.60, 0.19), (s * 0.16, -0.70, 0.24), (s * 0.27, -0.62, 0.285), (s * 0.29, -0.48, 0.29)], 0.022, 7)
        p.cbox("orange", (s * 0.29 - 0.05, s * 0.29 + 0.05), (-0.50, -0.38), (0.245, 0.33), 0.018, 0.012)
    # The foot of the light at the far end.
    p.cbox("navy", (-0.10, 0.10), (0.52, 0.72), (0.02, 0.22), 0.03, 0.014)
    p.box("dark", (-0.05, 0.05), (0.44, 0.60), (0.06, 0.18), 0.01)
    p.lathe("steel", [(0.07, 0.215), (0.085, 0.22), (0.085, 0.25), (0.06, 0.27)], (0, 0.62), 12)


@thing("bench")
def _(p):
    # A folding plate on two trestles, low enough for somebody on one knee.
    for x in (-0.30, 0.30):
        for s in (-1, 1):
            p.prism("steel", [(s * 0.02, 0.27), (s * 0.06, 0.27), (s * 0.205, 0.03), (s * 0.165, 0.03)], x - 0.02, x + 0.02, "x", 0.006)
            p.cbox("dark", (x - 0.04, x + 0.04), (s * 0.185 - 0.045, s * 0.185 + 0.045), (0, 0.04), 0.012, 0.008)
        p.box("dark", (x - 0.028, x + 0.028), (-0.11, 0.11), (0.13, 0.16), 0.006)
    p.cbox("orange", (-0.42, 0.42), (-0.22, 0.22), (0.26, 0.31), 0.05, 0.014)
    p.cbox("steel", (-0.385, 0.385), (-0.185, 0.185), (0.305, 0.322), 0.04, 0.005)
    p.box("navy", (-0.17, 0.12), (-0.15, 0.06), (0.318, 0.33), 0.004)
    # A vice at the left, trays of small parts at the right.
    p.cbox("navy", (-0.36, -0.22), (-0.09, 0.05), (0.32, 0.37), 0.02, 0.01)
    p.box("steel", (-0.35, -0.23), (-0.005, 0.04), (0.365, 0.44), 0.01)
    p.box("steel", (-0.35, -0.23), (-0.085, -0.045), (0.365, 0.44), 0.01)
    p.tube("steel", [(-0.29, -0.08, 0.395), (-0.29, -0.17, 0.395)], 0.012, 6)
    p.tube("red", [(-0.335, -0.17, 0.395), (-0.245, -0.17, 0.395)], 0.01, 6)
    p.box("amber", (-0.315, -0.265), (-0.047, -0.003), (0.385, 0.455), 0.006)
    p.box("dark", (0.17, 0.36), (-0.15, 0.03), (0.32, 0.36), 0.008)
    for i, slot in enumerate(("red", "amber", "white", "green")):
        x, y = 0.217 + (i % 2) * 0.095, -0.105 + (i // 2) * 0.09
        p.box(slot, (x - 0.034, x + 0.034), (y - 0.031, y + 0.031), (0.355, 0.378), 0.006)
    # What is being made, with the spark on it.
    p.cbox("white", (-0.11, 0.06), (-0.10, 0.02), (0.328, 0.40), 0.025, 0.012)
    p.box("orange", (-0.112, 0.062), (-0.065, -0.015), (0.35, 0.378), 0.004)
    p.tube("steel", [(0.13, -0.13, 0.35), (0.045, -0.055, 0.415)], 0.011, 6)
    p.tube("navy", [(0.20, -0.19, 0.31), (0.13, -0.13, 0.35)], 0.018, 7)
    # The back wall is the lid of the case, with tools in their clips.
    with p.at(0, 0.20, 0.30, tilt=-0.16):
        p.prism("orange", [(-0.42, 0.0), (0.42, 0.0), (0.42, 0.21), (0.37, 0.26), (-0.37, 0.26), (-0.42, 0.21)], 0.0, 0.05, "y", 0.014)
        p.prism("dark", [(-0.38, 0.03), (0.38, 0.03), (0.38, 0.20), (0.35, 0.23), (-0.35, 0.23), (-0.38, 0.20)], -0.008, 0.01, "y", 0.004)
        for x, slot, h in ((-0.31, "red", 0.15), (-0.23, "amber", 0.13), (-0.15, "red", 0.16)):
            p.box(slot, (x - 0.018, x + 0.018), (-0.034, -0.004), (0.12, 0.12 + h * 0.5), 0.007)
            p.box("steel", (x - 0.007, x + 0.007), (-0.024, -0.010), (0.045, 0.125), 0)
        p.prism("steel", [(-0.05, 0.05), (-0.015, 0.05), (-0.015, 0.15), (0.005, 0.17), (0.005, 0.205), (-0.02, 0.19), (-0.045, 0.19), (-0.07, 0.205), (-0.07, 0.17), (-0.05, 0.15)], -0.026, -0.006, "y", 0.004)
        p.box("glow", (0.07, 0.33), (-0.016, 0.0), (0.075, 0.19), 0.004)
        for i in range(3):
            p.box("dark", (0.09, 0.31 - i * 0.05), (-0.020, -0.01), (0.165 - i * 0.032, 0.175 - i * 0.032), 0)
        # Its outer side, which everybody else in the room sees.
        p.cbox("white", (-0.24, 0.24), (0.046, 0.064), (0.055, 0.205), 0.03, 0.006)
        p.box("navy", (-0.19, 0.19), (0.060, 0.070), (0.115, 0.145), 0.003)
        p.box("glow", (0.12, 0.19), (0.060, 0.070), (0.165, 0.182), 0.002)
        for x in (-0.33, 0.33):
            p.box("dark", (x - 0.045, x + 0.045), (0.046, 0.068), (0.0, 0.10), 0.008)
            p.box("steel", (x - 0.022, x + 0.022), (0.064, 0.078), (0.03, 0.085), 0.005)
            p.box("amber", (x - 0.045, x + 0.045), (0.046, 0.062), (0.15, 0.20), 0.006)
        p.tube("steel", [(-0.12, 0.025, 0.25), (-0.12, 0.025, 0.30), (0.12, 0.025, 0.30), (0.12, 0.025, 0.25)], 0.012, 6)
    # A lamp on a bent neck.
    p.tube("dark", [(0.37, 0.15, 0.31), (0.37, 0.16, 0.58), (0.33, 0.12, 0.66), (0.24, 0.04, 0.68)], 0.013, 6)
    with p.at(0.20, 0.0, 0.655, turn=0.75, tilt=0.35):
        p.cbox("orange", (-0.075, 0.075), (-0.045, 0.045), (0.0, 0.045), 0.02, 0.012)
        p.box("glow", (-0.055, 0.055), (-0.03, 0.03), (-0.012, 0.004), 0.004)


def build(name):
    p = Fitting(name, (1, 1, 1), "", "skill-gear", 0)
    THINGS[name](p)
    seal(p)
    for _ in range(6):
        if not planes.part_planes(p, lambda points: triangles(points, tessellate_polygon)):
            break
    return p


def linear(hex_):
    v = [int(hex_[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return [round(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4, 5) for c in v] + [1]


def glb(p):
    """One node for each part, in it one piece for each colour. Same input, same bytes."""
    low, high = min(v.z for v in p.verts), max(v.z for v in p.verts)
    parts = {}
    for face, slot, normals, shade, part in zip(p.faces, p.slots, p.normals, p.shades, p.parts):
        rows, index, seen = parts.setdefault(part, {}).setdefault(slot, ([], [], {}))
        points, ids = [p.verts[k] for k in face], []
        px, py, pz = p.hinges.get(part, (0, 0, 0))
        for v, n in zip(points, normals):
            # Soft shade towards the floor, as on the other items.
            grey = 1 if slot == "glow" else round(min(1, shade * (0.72 + 0.28 * min(1, (v.z - low) / (high - low) / 0.45))), 3)
            row = (round(v.x - px, 5), round(v.z - pz, 5), round(py - v.y, 5), round(n.x, 3), round(n.z, 3), round(-n.y, 3), grey)
            if row not in seen:
                seen[row] = len(rows)
                rows.append(row)
            ids.append(seen[row])
        for t in triangles(points, tessellate_polygon):
            t = [ids[k] for k in t]
            if len(set(t)) == 3:
                index += t
    blob, views, accessors, meshes, nodes, count = bytearray(), [], [], [], [], 0
    used = sorted({slot for slots in parts.values() for slot in slots})

    def add(data, target, kind, n, type_, **more):
        views.append(dict(buffer=0, byteOffset=len(blob), byteLength=len(data), target=target))
        blob.extend(data)
        blob.extend(b"\0" * (-len(blob) % 4))
        accessors.append(dict(bufferView=len(views) - 1, componentType=kind, count=n, type=type_, **more))
        return len(accessors) - 1

    f32 = lambda v: struct.unpack("<f", struct.pack("<f", v))[0]
    for part in sorted(parts):
        prims = []
        for slot in sorted(parts[part]):
            rows, index, _ = parts[part][slot]
            n = len(rows)
            attributes = dict(
                POSITION=add(b"".join(struct.pack("<3f", *r[:3]) for r in rows), 34962, 5126, n, "VEC3", min=[f32(min(r[a] for r in rows)) for a in range(3)], max=[f32(max(r[a] for r in rows)) for a in range(3)]),
                NORMAL=add(b"".join(struct.pack("<3f", *r[3:6]) for r in rows), 34962, 5126, n, "VEC3"),
                COLOR_0=add(b"".join(struct.pack("<3f", *[r[6]] * 3) for r in rows), 34962, 5126, n, "VEC3"),
            )
            prims.append(dict(attributes=attributes, indices=add(struct.pack(f"<{len(index)}H", *index), 34963, 5123, len(index), "SCALAR"), material=used.index(slot)))
            count += len(index) // 3
        x, y, z = p.hinges.get(part, (0, 0, 0))
        nodes.append(dict(name=f"gear.{part or 'body'}", mesh=len(meshes), **(dict(translation=[x, z, -y]) if part else {})))
        meshes.append(dict(name=part or "body", primitives=prims))
    materials = [dict(name=f"gear:{slot}", pbrMetallicRoughness=dict(baseColorFactor=linear(COLOURS[slot][0]), roughnessFactor=COLOURS[slot][1], metallicFactor=0)) for slot in used]
    doc = dict(asset=dict(version="2.0", generator="sidereal skill gear"), scene=0, scenes=[dict(nodes=list(range(len(nodes))))], nodes=nodes, meshes=meshes,
               materials=materials, accessors=accessors, bufferViews=views, buffers=[dict(byteLength=len(blob))])
    text = json.dumps(doc, separators=(",", ":"), sort_keys=True).encode()
    text += b" " * (-len(text) % 4)
    body = struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob)
    return struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body, count


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=OUT)
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
    a.out.mkdir(parents=True, exist_ok=True)
    wrong = []
    for name in sorted(THINGS):
        p = build(name)
        loose = {k: round(v, 4) for k, v in openings(p, slits=False)[0].items() if v > 2e-4}
        if loose:
            wrong.append(f"{name} open side {loose}")
        data, count = glb(p)
        size = [round(max(v[k] for v in p.verts) - min(v[k] for v in p.verts), 2) for k in range(3)]
        print(f"  {name:8} {count:5} triangles  {len(data) // 1024} KiB  {size} m")
        file = a.out / f"{name}.glb"
        if a.check:
            wrong += [] if file.read_bytes() == data else [f"{name} differs"]
        else:
            file.write_bytes(data)
    if wrong:
        raise SystemExit("\n".join(wrong))
    print("SKILL GEAR", "same as in the repository" if a.check else "written")


main()
