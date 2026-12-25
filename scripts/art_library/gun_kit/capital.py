"""The guns of size XL (#1047): what a turret of six tiles carries, or a fixed plate of four.

The autocannon of the family, one step on: four barrels, two long and two short, between two armoured shoulders. The
rounds come out of two drums that lie behind the breeches, open to the sky. Drawn in the size of the first sheet, like
guns.py, on a foot of 3.2 m."""

from math import pi

from light import repaint
from shapes import GRAPHITE, STEEL, along, bolts, lamp, octo, ring, side

SCALE = 0.769 * 4 / 3
# The barrels: across, and how far ahead of the hinge they end. The middle pair is the longer one.
BARRELS = [(-0.72, 6.35), (-0.24, 7.25), (0.24, 7.25), (0.72, 6.35)]


def hashes(p, x, s, y, z, n, h):
    """Slanted marks in the strong colour, painted on a side plate."""
    X = (x + 0.012) * s
    for i in range(n):
        a = y + i * 0.40
        q = [(X, a, z), (X, a + 0.22, z), (X, a + 0.22 + h * 0.9, z + h), (X, a + h * 0.9, z + h)]
        p.face("accent", q if s > 0 else q[::-1])


def body(p):
    far = p.lod
    octo(p, "secondary", 1.86, 0.92, 1.30, bevel=0.08)
    for s in (-1, 1):
        # Two storeys of armour with a dark joint between them.
        p.prism("secondary", [(-2.20, 1.24), (1.70, 1.24), (2.10, 1.62), (2.10, 2.10), (1.30, 2.86), (-2.20, 2.86)], *side(1.02, 1.80, s), "x", 0)
        p.prism("primary", [(-2.10, 1.20), (1.45, 1.20), (2.20, 1.62), (2.20, 1.92), (-2.42, 1.92), (-2.42, 1.52)], *side(1.10, 1.94, s), "x", 0.09)
        p.prism("primary", [(-2.42, 2.02), (2.16, 2.02), (2.16, 2.20), (1.02, 3.10), (-1.72, 3.10), (-2.42, 2.62)], *side(1.00, 1.90, s), "x", 0.12, 1 if far else 2)
        # The strong colour lies on top: a long plate on each shoulder, its front end on the slope.
        c, (x0, x1) = 0.14, side(1.12, 1.80, s)
        if far:
            p.box("accent", (x0, x1), (-1.60, 0.92), (3.07, 3.16), 0, skip="d")
        else:
            p.prism("accent", [(x0 + c, -1.60), (x1 - c, -1.60), (x1, -1.60 + c), (x1, 0.92 - c), (x1 - c, 0.92), (x0 + c, 0.92), (x0, 0.92 - c), (x0, -1.60 + c)], 3.07, 3.18, "z", 0.035, skip_ends="0")
            bolts(p, [(s * 1.24, -1.44), (s * 1.68, -1.44), (s * 1.24, 0.76), (s * 1.68, 0.76)], 3.18)
            # A hatch with a dark joint in the middle of the plate.
            p.box("dark", side(1.24, 1.68, s), (-0.72, -0.08), (3.17, 3.19), 0, skip="d")
            p.box("primary", side(1.28, 1.64, s), (-0.68, -0.12), (3.17, 3.25), 0.03, skip="d")
        with p.at(1.46 * s, 1.58, 2.66, tilt=-0.668):  # sight slit and armed lamp in the slope
            if not far:
                p.box("dark", (-0.32, 0.32), (-0.36, 0.36), (-0.03, 0.035), 0, skip="d")
            p.box("emit_b", (-0.24, 0.24), (-0.12, 0.12), (0.02, 0.075), 0, skip="d")
        hashes(p, 1.90, s, -1.95, 2.16, 3, 0.62)
        if not far:
            # Louvres of the shoulder, between steel lips.
            p.box("dark", side(1.89, 1.915, s), (0.10, 1.10), (2.18, 2.62), 0)
            for i in range(3):
                p.box("metal", side(1.90, 1.96, s), (0.14, 1.06), (2.21 + i * 0.14, 2.28 + i * 0.14), 0, shade=STEEL)
            for y in (-1.75, -0.35, 1.05):  # heavy bolts of the lower belt
                with p.at(1.93 * s, y, 1.56, roll=s * pi / 2):
                    p.lathe("metal", [(0.13, 0), (0.13, 0.04), (0.08, 0.07), (0, 0.07)], (0, 0), 6, shade=STEEL)
            # Steps for the crew that serves it.
            for i in range(3):
                p.box("metal", side(1.40, 1.78, s), (-2.50, -2.40), (1.60 + i * 0.36, 1.66 + i * 0.36), 0, shade=STEEL)
    # The open middle: a dark trough, four breeches, and a pale bridge over their front ends.
    p.box("secondary", (-1.05, 1.05), (-2.30, 0.30), (1.24, 2.14), 0)
    for i, (x, _) in enumerate(BARRELS):
        if far:
            continue
        with along(p, x, 0, 2.34):
            p.lathe("metal", [(0.215, -0.72), (0.215, -0.10), (0.175, -0.10), (0.175, 0.40)], (0, 0), 8, shade=STEEL)
            p.lathe("dark", [(0, -0.72), (0.215, -0.72)], (0, 0), 8)
            p.lathe("accent", [(0.225, -0.46), (0.225, -0.30)], (0, 0), 8)
    if far:
        p.box("metal", (-0.95, 0.95), (-0.72, 0.40), (2.1, 2.52), 0, shade=STEEL, skip="d")
    p.prism("primary", [(0.02, 2.44), (0.62, 2.30), (0.62, 2.62), (0.42, 2.84), (0.02, 2.84)], -1.08, 1.08, "x", 0.06)
    lamp(p, "emit_a", 0, 0.22, 2.86, (1.2, 0.16, 0.07))
    # Two drums side by side; the belts climb out of them and run forward into the breeches.
    k = 10 if far else 16
    for s in (-1, 1):
        with p.at(0.05 * s, -1.50, 2.22, roll=s * pi / 2):
            if far:
                p.lathe("primary", [(0.74, 0), (0.74, 0.30)], (0, 0), k)
                p.lathe("accent", [(0.74, 0.30), (0.74, 0.62)], (0, 0), k)
                p.lathe("primary", [(0.74, 0.62), (0.74, 0.88)], (0, 0), k)
                continue
            p.lathe("secondary", [(0.30, 0), (0.70, 0), (0.70, 0.06)], (0, 0), k)
            p.lathe("primary", [(0.70, 0.06), (0.76, 0.06), (0.76, 0.28)], (0, 0), k)
            p.lathe("accent", [(0.76, 0.28), (0.80, 0.28), (0.80, 0.62), (0.76, 0.62)], (0, 0), k)
            p.lathe("primary", [(0.76, 0.62), (0.76, 0.86), (0.66, 0.92)], (0, 0), k)
        for j in () if far else (0, 1):
            x = (0.24 + 0.48 * j) * s
            p.tube("dark", [(x, -1.42, 2.98), (x, -1.02, 3.02), (x, -0.70, 2.76), (x, -0.52, 2.46)], 0.17, 6, caps=False)
            for y, z in ((-1.24, 3.0), (-0.92, 2.95), (-0.68, 2.74)):
                p.box("trim", (x - 0.15, x + 0.15), (y - 0.05, y + 0.05), (z + 0.06, z + 0.20), 0, skip="d")
    # The stern: a pale plate with the exhaust in it.
    p.prism("primary", [(-2.52, 1.50), (-2.24, 1.36), (-2.24, 2.62), (-2.52, 2.40)], -1.06, 1.06, "x", 0.06)
    p.box("accent", (-0.88, 0.88), (-2.46, -2.27), (2.58, 2.68), 0, skip="d")
    for i in range(0 if far else 5):
        x = -0.68 + i * 0.34
        p.box("dark", (x - 0.11, x + 0.11), (-2.545, -2.50), (1.62, 2.30), 0, skip="b")


def barrel(p):
    far = p.lod
    p.box("secondary", (-0.96, 0.96), (-0.30, 1.30), (-0.62, 0.46), 0)
    # The shield the four of them stick out of, with cheeks in the strong colour.
    p.prism("primary", [(-0.98, -0.42), (-0.74, -0.66), (0.74, -0.66), (0.98, -0.42), (0.98, 0.36), (0.72, 0.62), (-0.72, 0.62), (-0.98, 0.36)], 1.10, 2.10, "y", 0.12)
    p.box("accent", (-0.60, 0.60), (1.28, 1.92), (0.58, 0.66), 0, skip="d")
    for i in range(0 if far else 3):
        p.box("dark", (-0.44, 0.44), (1.38 + i * 0.16, 1.46 + i * 0.16), (0.65, 0.675), 0, skip="d")
    for x, tip in BARRELS:
        k = 6 if far else 8
        long = abs(x) < 0.5
        with along(p, x):
            ring(p, "metal", 0.225, 2.0, 3.70, k, 0, GRAPHITE * 1.6)
            if not far:
                for a in (2.42, 3.02):
                    p.lathe("dark", [(0.225, a), (0.255, a + 0.04), (0.255, a + 0.14), (0.225, a + 0.18)], (0, 0), k, start=pi / k)
            p.lathe("metal", [(0.165, 3.6), (0.165, tip - 0.8)], (0, 0), k, shade=STEEL)
            r = 0.29 if long else 0.265
            ring(p, "accent", r, tip - 0.92, tip - 0.12, k, 0.05)
            if far:
                p.lathe("dark", [(r * 0.96, tip - 0.12), (r * 0.96, tip), (0, tip)], (0, 0), k)
                continue
            ring(p, "metal", r * 1.05, tip - 0.14, tip, k, 0, STEEL, r * 0.56)
            p.lathe("dark", [(r * 0.56, tip), (r * 0.5, tip - 0.4), (0, tip - 0.4)], (0, 0), 8)
        if not far:  # ports of the muzzle brake
            for s in (-1, 1):
                for a in (tip - 0.74, tip - 0.46):
                    p.box("dark", side(x * s + r * 0.90, x * s + r * 1.02, s), (a, a + 0.16), (-0.08, 0.08), 0)
    # Two cylinders below take up the recoil.
    for x in () if far else (-0.48, 0.48):
        with along(p, x, 0, -0.40):
            p.lathe("secondary", [(0.17, 2.0), (0.17, 3.20), (0.10, 3.26)], (0, 0), 8)
            p.lathe("metal", [(0.10, 3.26), (0.10, 3.9)], (0, 0), 6, shade=STEEL)
    # A pale clamp with a red mark holds them together, a dark one stands farther out.
    p.prism("primary", [(-1.02, -0.30), (-0.82, -0.52), (0.82, -0.52), (1.02, -0.30), (1.02, 0.20), (0.82, 0.38), (-0.82, 0.38), (-1.02, 0.20)], 3.72, 4.26, "y", 0.08)
    p.box("accent", (-0.62, 0.62), (3.86, 4.12), (0.37, 0.40), 0, skip="d")
    if not far:
        p.prism("secondary", [(-0.94, -0.12), (-0.80, -0.27), (0.80, -0.27), (0.94, -0.12), (0.94, 0.12), (0.80, 0.27), (-0.80, 0.27), (-0.94, 0.12)], 5.0, 5.2, "y", 0)


def table():
    return {"autocannon.xl": dict(scale=SCALE, drop=0.5, foot=1.6, pivot=(0, 0.25, 2.30), muzzles=BARRELS,
                                  parts=[("yaw", None, body), ("pitch", "yaw", None), ("barrel", "pitch", barrel)])}
