"""Torpedo launcher and side cannon: they stand on the side of a hull and bring their own mount.

Drawn in metres at LG with the origin in the middle of the mount on the hull line, +Y away from the hull, Z up;
MD and SM are 2/3 and 1/3 of it. The count of torpedoes or barrels tells the size."""
from math import cos, pi, sin

from heavy import hashes
from light import repaint
from shapes import GRAPHITE, STEEL, along, bolts, piece, ring, side


def cut(x, z, c):
    return [(x, -z + c), (x, z - c), (x - c, z), (-x + c, z), (-x, z - c), (-x, -z + c), (-x + c, -z), (x - c, -z)]


def plate(p, slot, x, z, c, a, b, bevel=0.0, shade=1.0, cz=0.0):
    p.prism(slot, [(u, v + cz) for u, v in cut(x, z, c)], a, b, "y", 0 if p.lod else bevel, 1, shade)


def frame(p, flat=False):
    """The mount: whole tiles on the hull, like the roof mounts but upright. Four pale shoes, a lamp in each."""
    plate(p, "secondary", 1.45, 1.30, 0.45, 0.0, 0.20, 0 if flat else 0.05)
    for s in (-1, 1):
        p.prism("primary", [(s * a, z) for a, z in ((1.12, -0.70), (1.46, -0.58), (1.46, 0.58), (1.12, 0.70))], 0.04, 0.30, "y", 0 if p.lod or flat else 0.04)
        p.prism("primary", [(x, s * z) for x, z in ((-0.80, 1.00), (0.80, 1.00), (0.66, 1.32), (-0.66, 1.32))], 0.04, 0.30, "y", 0 if p.lod or flat else 0.04)
        p.box("emit_a", (-0.30, 0.30), (0.12, 0.20), side(1.315, 1.335, s), 0)
        if not p.lod:
            p.box("emit_a", side(1.455, 1.475, s), (0.12, 0.20), (-0.26, 0.26), 0)
    plate(p, "metal", 0.98, 0.92, 0.30, 0.18, 0.34, 0 if flat else 0.03, GRAPHITE * 1.5)


# ------------------------------------------------- torpedo launcher: a torpedo lies in an open cage, doors in front
LIE = {2: [0.0], 3: [-0.66, 0.66]}
BORE = {2: 0.62, 3: 0.47}


def cage(n):
    def draw(p):
        far, r = p.lod, BORE[n]
        frame(p)
        w = 1.42 if n > 2 else 1.14
        # Rear block: loader and electronics.
        plate(p, "secondary", w - 0.08, 0.98, 0.28, 0.30, 1.60, 0.06)
        p.prism("primary", [(-w, -0.30), (-w, 0.62), (-w + 0.40, 1.12), (w - 0.40, 1.12), (w, 0.62), (w, -0.30)], 0.62, 1.42, "y", 0 if far else 0.08)
        for s in (-1, 1):
            p.box("emit_b", side(0.30, 0.62, s), (0.76, 0.90), (1.11, 1.16), 0, skip="d")
            if not far:
                p.box("dark", side(0.24, 0.68, s), (0.98, 1.30), (1.10, 1.135), 0, skip="d")
                for i in range(3):
                    p.box("metal", side(0.27, 0.65, s), (1.01 + i * 0.10, 1.06 + i * 0.10), (1.13, 1.155), 0, shade=GRAPHITE * 1.6, skip="d")
        # Trough: a dark floor and two pale side walls that stay below the torpedo's back.
        p.box("secondary", (-w + 0.10, w - 0.10), (1.30, 5.20), (-1.06, -0.60), 0.05)
        for s in (-1, 1):
            p.prism("primary", [(1.30, -0.98), (5.10, -0.98), (5.10, 0.16), (4.30, 0.16), (3.95, -0.10), (2.45, -0.10), (2.10, 0.16), (1.30, 0.16)], *side(w - 0.16, w, s), "x", 0 if far else 0.05)
            hashes(p, w, s, 2.55, -0.72, 4 if not far else 2, 0.42)
            if not far:
                p.tube("metal", [(s * (w - 0.05), 1.42, -0.74), (s * (w + 0.02), 1.75, -0.80), (s * (w + 0.02), 4.60, -0.80), (s * (w - 0.05), 4.95, -0.74)], 0.06, 6, shade=STEEL)
        if n > 2:
            p.box("secondary", (-0.13, 0.13), (1.30, 5.10), (-0.70, 0.30), 0.03)
            p.box("emit_a", (-0.06, 0.06), (1.70, 4.70), (0.295, 0.32), 0, skip="d")
        # Two hoops hold the load. They leave the red back free from above.
        for y in (2.02, 3.86):
            for x in LIE[n]:
                R = r + 0.20
                arc = [(x + R * cos(a), R * sin(a)) for a in (pi * k / 6 for k in range(7))]
                inn = [(x + (R - 0.13) * cos(a), (R - 0.13) * sin(a)) for a in (pi * k / 6 for k in range(6, -1, -1))]
                for i in range(6):  # quads: the hoop is not convex
                    p.prism("primary", [arc[i], arc[i + 1], inn[5 - i], inn[6 - i]], y, y + 0.30, "y", 0)
        # Muzzle block with a round mouth for each torpedo.
        plate(p, "secondary", w, 1.10, 0.36, 4.95, 5.20, 0.04)
        for s in (-1, 1):  # frame round the mouths, cut from four bars so that they stay open
            p.prism("primary", [(-w, s * 1.0), (-w + 0.32, s * 1.28), (w - 0.32, s * 1.28), (w, s * 1.0), (w, s * 0.74), (-w, s * 0.74)], 5.14, 6.10, "y", 0 if far else 0.07)
            x0 = max(LIE[n]) + r + 0.06
            p.box("primary", side(x0, w, s), (5.14, 6.10), (-0.80, 0.80), 0.05)
            p.box("accent", (-w + 0.42, w - 0.42), (5.36, 5.86), side(1.27, 1.30, s), 0, skip="d" if s > 0 else "u")
        if n > 2:
            p.box("primary", (-0.13, 0.13), (5.14, 6.06), (-0.80, 0.80), 0.04)
        for x in LIE[n]:  # corners make the mouth eight-sided
            a, c = r + 0.06, (r + 0.06) * 0.42
            for s in (-1, 1):
                for t in (-1, 1):
                    p.prism("primary", [(x + s * a, t * 0.76), (x + s * (a - c), t * 0.76), (x + s * a, t * (0.76 - c))], 5.96, 6.08, "y", 0)
                    if not far:
                        p.box("metal", side(x * s + a - 0.05, x * s + a + 0.005, s), (5.95, 6.09), side(0.0, 0.76 - c, t), 0, shade=STEEL)
        for s in (-1, 1):
            p.box("emit_b", side(w - 0.62, w - 0.50, s), (5.92, 6.02), (1.20, 1.30), 0)
    return draw


def torpedo(n):
    def draw(p):
        r = BORE[n]
        for x in LIE[n]:
            with along(p, x, 0, 0):
                k = 12
                p.lathe("accent", [(0, 1.46), (r * 0.72, 1.46), (r, 1.80), (r, 2.60)], (0, 0), k)
                p.lathe("primary", [(r, 2.60), (r, 2.86)], (0, 0), k)
                p.lathe("accent", [(r, 2.86), (r, 4.50)], (0, 0), k)
                p.lathe("primary", [(r, 4.50), (r, 4.72)], (0, 0), k)
                p.lathe("accent", [(r, 4.72), (r, 4.92), (r * 0.88, 5.32), (r * 0.52, 5.62), (0, 5.74)], (0, 0), k, sharp=0.3)
            if not p.lod:
                for s in (-1, 1):  # a dark strip with a seam lamp along the back
                    p.box("dark", (x - 0.07 + s * 0.16, x + 0.07 + s * 0.16), (3.10, 4.36), (r * 0.93, r + 0.015), 0, skip="d")
    return draw


def door(n, s):
    """The upper or lower leaf in front of every mouth; it slides into the frame."""
    def draw(p):
        r = BORE[n]
        for x in LIE[n]:
            w = r + 0.05
            p.box("secondary", (x - w, x + w), (5.80, 5.94), side(0.012, r + 0.03, s), 0.02)
            if p.lod:
                continue
            p.box("primary", (x - w + 0.10, x + w - 0.10), (5.93, 5.985), side(0.08, r - 0.04, s), 0.02)
            p.box("accent", (x - w + 0.10, x + w - 0.10), (5.98, 6.0), side(0.08, 0.17, s), 0, skip="f")
    return draw


# ------------------------------------------------- side cannon: a turning drum between two pale jaws
GUNS = {1: [0.0], 2: [-0.42, 0.42], 3: [-0.62, 0.0, 0.62]}
LONG = {1: 6.35, 2: 6.35, 3: 6.35}
AXIS = 1.35


def half_disc(r, back, k=6):
    """Round towards space, straight at the hull. (x, y)."""
    return [(r, back)] + [(r * cos(a), AXIS + r * sin(a)) for a in (pi * i / k for i in range(k + 1))] + [(-r, back)]


def jaws(n):
    def draw(p):
        far, flat = p.lod, p.lod or n == 1
        frame(p, n == 1)
        p.box("secondary", (-1.10, 1.10), (0.30, 0.95), (-0.98, 0.98), 0 if flat else 0.06)
        k = 6 if flat else 8
        for s in (-1, 1):
            if not far:
                p.prism("secondary", half_disc(1.30, 0.30, k), *side(0.70, 0.92, s), "z", 0)
            p.prism("primary", half_disc(1.42, 0.40, k), *side(0.70 if far else 0.86, 1.18, s), "z", 0 if far else 0.09 if n > 1 else 0.05)
            p.prism("accent", half_disc(0.98, 0.72, k), *side(1.16, 1.24, s), "z", 0)
            if not far:
                with p.at(0, AXIS, 0):
                    p.lathe("metal", [(0, 1.23), (0.42, 1.23), (0.42, 1.29), (0.30, 1.33), (0, 1.33)] if s > 0 else [(0, -1.33), (0.30, -1.33), (0.42, -1.29), (0.42, -1.23), (0, -1.23)], (0, 0), 10, shade=STEEL)
            for t in (-1, 1):
                p.box("emit_b", side(0.62, 0.90, t), (0.52, 0.64), side(1.17, 1.22, s), 0)
            # Posts behind the drum carry the upper jaw.
            p.box("primary", side(1.06, 1.36, s), (0.42, 1.02), (-0.90, 0.90), 0 if flat else 0.06)
            hashes(p, 1.36, s, 0.44, -0.30, 1 if far else 2, 0.6)
    return draw


def drum(n):
    def draw(p):
        far = p.lod
        p.lathe("secondary", [(0, -0.69), (1.16, -0.69), (1.16, 0.69), (0, 0.69)], (0, 0), (20 if n > 1 else 18) if far else 16 if n > 1 else 12, sharp=0.9)
        w = {1: 0.62, 2: 0.88, 3: 0.98}[n]
        p.prism("primary", [(0.55, -0.62), (1.20, -0.62), (1.52, -0.36), (1.52, 0.36), (1.20, 0.62), (0.55, 0.62)], -w, w, "x", 0 if far else 0.07)
        for s in (-1, 1):
            p.box("emit_a", side(w - 0.02, w + 0.03, s), (0.86, 1.18), (-0.07, 0.07), 0)
        if not far:
            for x in GUNS[n]:  # dark collar where a barrel leaves the shield
                with along(p, x, 0, 0):
                    p.lathe("dark", [(0.34, 1.50), (0.34, 1.60), (0.27, 1.60)], (0, 0), 10)
    return draw


def cannon(n):
    r = {1: 0.33, 2: 0.29, 3: 0.235}[n]

    def draw(p):
        far, end = p.lod, LONG[n] - AXIS
        for x in GUNS[n]:
            with along(p, x, 0, 0):
                if far:
                    ring(p, "metal", r, 1.45, end - 0.9, 8, 0, GRAPHITE * 1.8)
                    ring(p, "accent", r * 1.42, end - 0.95, end, 8, 0)
                    continue
                ring(p, "secondary", r * 1.24, 1.45, 2.55, 10, 0.04)
                ring(p, "accent", r * 1.30, 2.05, 2.30, 10, 0.0)
                ring(p, "metal", r * 0.82, 2.50, end - 0.85, 10, 0.0, GRAPHITE * 1.9)
                ring(p, "accent", r * 1.34, end - 1.02, end - 0.10, 8, 0.06)
                ring(p, "metal", r * 1.16, end - 0.14, end, 8, 0.03, STEEL, r * 0.62)
                p.lathe("dark", [(r * 0.64, end - 0.02), (r * 0.60, end - 0.095), (0, end - 0.095)], (0, 0), 8)
            for s in () if far else (-1, 1):  # slots of the muzzle brake
                for i in range(2):
                    p.box("dark", side(r * 1.18, r * 1.265, s) if not x else tuple(sorted((x + r * 1.18 * s, x + r * 1.265 * s))), (end - 0.84 + i * 0.32, end - 0.64 + i * 0.32), (-0.11, 0.11), 0)
        if n > 1:  # one pale clamp holds them together
            w = max(GUNS[n]) + r * 1.1
            p.prism("primary", [(-w, -0.24), (-w + 0.12, -0.36), (w - 0.12, -0.36), (w, -0.24), (w, 0.24), (w - 0.12, 0.36), (-w + 0.12, 0.36), (-w, 0.24)], 2.85, 3.25, "y", 0 if far else 0.06)
    return draw


def table():
    out = {}
    for size, n in (("md", 2), ("lg", 3)):
        out[f"torpedo-launcher.{size}"] = (n, [("frame", (0, 0, 0), cage(n)), ("load", (0, 0, 0), torpedo(n)), ("doorU", (0, 0, 0), door(n, 1)), ("doorD", (0, 0, 0), door(n, -1))],
                                           [(x, 6.1, 0) for x in LIE[n]])
    for size, n in (("sm", 1), ("md", 2), ("lg", 3)):
        out[f"side-cannon.{size}"] = (n, [("frame", (0, 0, 0), jaws(n)), ("yaw", (0, AXIS, 0), drum(n)), ("barrel", (0, AXIS, 0), cannon(n))], [(x, LONG[n], 0) for x in GUNS[n]])
    return out


def build(name):
    """As family.build: the nodes with their parent, place and piece, and the sockets."""
    n, parts, muzzles = table()[name]
    k, out = n / 3, []
    for node, at, draw in parts:
        p = piece(f"{name}.{node}", k)
        draw(p)
        out.append((node, "yaw" if node == "barrel" else None, (0, 0, 0) if node == "barrel" else tuple(v * k for v in at), p))
    return out, {f"socket.muzzle{'' if not i else f'_{i + 1}'}": tuple(v * k for v in at) for i, at in enumerate(muzzles)}
