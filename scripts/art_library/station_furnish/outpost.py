"""The outside of a works that was built into a rock in open space: broken stone, tanks, pipes, a mast, lamps on edges.

These stand outside, are lit by the sun and seen from a flying ship, so they are large and plain. `outside.py` says
where they stand for a plan. A thing on rock goes a little way into it: its origin is where it meets the ground."""

from math import cos, pi, sin
from random import Random

import bmesh
from mathutils import Vector

from den import AMBER, COLD, RED, glow, shine
from forms import cut_rect, fitting, octagon, ring
from junk import IRON

ROCK, SAFE = "den:rock", "den:amber"
NAME = "outpost"
STONE_LIGHT = 0.5  # the sun is on it, and it has to stay darker than the steel


# ---- stone ---------------------------------------------------------------------------------------------
def stone(p, r, seed, cuts=26):
    """Broken stone: a block that planes cut into large flat sides with hard edges between them."""
    q = Random(f"stone-{seed}")
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.4)
    if p.lod:
        cuts = cuts * 2 // 3
    for k in range(cuts):
        # Spread over a ball, so that no side is left out.
        z = 1 - 2 * (k + 0.5) / cuts
        a = k * 2.39996 + q.uniform(-0.45, 0.45)
        w = (1 - z * z) ** 0.5
        way = Vector((w * cos(a), w * sin(a), z + q.uniform(-0.2, 0.2))).normalized()
        bmesh.ops.bisect_plane(bm, geom=[*bm.verts, *bm.edges, *bm.faces], plane_co=way * q.uniform(0.7, 0.96), plane_no=way, clear_outer=True)
        rim = [e for e in bm.edges if e.is_boundary]
        if rim:
            bmesh.ops.contextual_create(bm, geom=rim)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.02)
    far = [max(abs(v.co[i]) for v in bm.verts) for i in range(3)]
    low = min(v.co.z for v in bm.verts)
    for v in bm.verts:
        v.co = Vector((v.co.x / far[0] * r[0], v.co.y / far[1] * r[1], (v.co.z - low) / (max(far[2], 0.01) * 2) * r[2] * 2 - r[2]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.normal_update()
    for f in bm.faces:
        # Dust lies on what looks up; the sides are darker, and here and there runs a vein of the old ore.
        up, vein = f.normal.z, f.calc_area() < 2 and q.random() < 0.12
        with p.pin(ROCK):
            p.face("trim" if vein else "primary" if up > 0.2 else "secondary", [tuple(v.co) for v in f.verts], shade=STONE_LIGHT * (0.72 + 0.34 * max(0, up) + 0.2 * q.random()))
    bm.free()


SIZES = {"a": (6, 5, 5), "b": (7.5, 4.5, 4), "c": (5, 5, 6.5), "d": (9, 7, 5), "e": (4, 3.4, 3)}
for _v, _r in SIZES.items():

    @fitting(f"outpost.rock.{_v}", (_r[0] * 2.1, _r[1] * 2.1, _r[2] * 2.1), "Broken stone, as large as a house", NAME, ROCK)
    def _(p, v=_v, r=_r):
        with p.at(0, 0, r[2]):
            stone(p, r, v)


for _v, _r in {"a": (1.0, 0.8, 0.7), "b": (0.7, 0.6, 0.55), "c": (1.5, 1.1, 0.9)}.items():

    @fitting(f"outpost.shard.{_v}", (_r[0] * 2.1, _r[1] * 2.1, _r[2] * 2.1), "Loose stone that drifts along with the works", NAME, ROCK)
    def _(p, v=_v, r=_r):
        with p.at(0, 0, r[2]):
            stone(p, r, f"shard-{v}", 13)


# ---- lamps ---------------------------------------------------------------------------------------------
@fitting("outpost.lamp.red", (0.7, 0.7, 0.8), "Edge lamp of a landing pad", NAME, RED)
def _(p):
    with p.pin(IRON):
        p.cylinder("secondary", (0, 0), 0.34, (0, 0.26), 8, 0, 1.2)
    with p.pin(RED):
        p.lathe("emit_a", [(0.25, 0.26), (0.25, 0.6), (0.12, 0.76), (0, 0.76)], (0, 0), 8)
    shine(p, 0, 0, 1.1, RED, 60)


@fitting("outpost.lamp.dead", (0.7, 0.7, 0.8), "Edge lamp of a landing pad, burnt out", NAME, RED)
def _(p):
    with p.pin(IRON):
        p.cylinder("secondary", (0, 0), 0.34, (0, 0.26), 8, 0, 1.2)
        p.lathe("dark", [(0.25, 0.26), (0.25, 0.4), (0.08, 0.48), (0, 0.48)], (0, 0), 8, shade=3)


@fitting("outpost.flood", (1.4, 1.2, 5.2), "Floodlight on a bent mast", NAME, IRON)
def _(p):
    with p.pin(IRON):
        p.prism("secondary", cut_rect((-0.6, 0.6), (-0.5, 0.5), 0.15), 0, 0.3, "z", 0, 1, 1.1)
        p.tube("metal", [(0, 0, 0.2), (0.05, 0, 2.4), (0.0, -0.15, 4.6)], 0.11, 6, shade=0.8)
        p.tube("primary", [(0, 0.38, 0.25), (0.04, 0.02, 2.2)], 0.06, 5)
        with p.at(0, -0.3, 4.5, 0, 0.6):
            p.box("primary", (-0.62, 0.62), (-0.3, 0.3), (-0.3, 0.36), 0.05, shade=0.9)
            glow(p, COLD, (-0.5, 0.5), (-0.36, -0.29), (-0.2, 0.26), 0, skip="b")
    shine(p, 0, -1.8, 3.0, COLD, 130)
    shine(p, 0, -5.5, 1.6, COLD, 90)


@fitting("outpost.tower", (5, 5, 30), "Tall mast of the works with two lines of red light", NAME, IRON)
def _(p):
    with p.pin(IRON):
        p.prism("secondary", octagon(-2.4, -2.4, 2.4, 2.4, 0.7), 0, 2.2, "z", 0.08, 1, 1.15)
        p.prism("primary", octagon(-1.7, -1.7, 1.7, 1.7, 0.5), 2.2, 3.4, "z", 0.06, 1, 0.9)
        # Four legs lean in to a narrow head.
        lean = lambda z: 1.35 - 0.75 * (z - 3.2) / 21
        for x in (-1, 1):
            for y in (-1, 1):
                p.tube("metal", [(x * lean(3.2), y * lean(3.2), 3.2), (x * lean(24.2), y * lean(24.2), 24.2)], 0.16, 5, shade=0.85)
        for k in range(7):
            z = 5.2 + k * 2.9
            a = lean(z)
            p.box("primary", (-a - 0.12, a + 0.12), (-a - 0.12, a + 0.12), (z, z + 0.16), 0, shade=0.75 + 0.1 * (k % 2))
            if k < 6:
                b = lean(z + 2.9)
                for s in (-1, 1):
                    p.tube("metal", [(-a * s, -a, z + 0.1), (b * s, -b, z + 2.9)], 0.07, 4, shade=0.7)
                    p.tube("metal", [(-a, a * s, z + 0.1), (-b, -b * s, z + 2.9)], 0.07, 4, shade=0.7)
        p.prism("secondary", octagon(-1.1, -1.1, 1.1, 1.1, 0.35), 24.2, 25.6, "z", 0.06, 1, 1.1)
        p.tube("metal", [(0.4, 0.3, 25.4), (0.4, 0.3, 29.8)], 0.06, 5)
        p.tube("metal", [(-0.5, -0.2, 25.4), (-0.62, -0.2, 28.0)], 0.05, 5)
        p.box("primary", (-1.0, -0.2), (-0.24, -0.16), (27.0, 27.8), 0, shade=1.2)
    # Two lines of light up its south side, one of them with a gap where it broke.
    for x, runs in ((-0.45, ((3.6, 13.4), (14.2, 24.0))), (0.45, ((3.6, 9.0), (11.8, 24.0)))):
        for z0, z1 in runs:
            with p.pin(RED):
                y = lambda z: -lean(z) - 0.24
                p.tube("emit_a", [(x, y(z0), z0), (x, y(z1), z1)], 0.14, 4)
    with p.pin(IRON):
        for x in (-0.45, 0.45):
            p.tube("secondary", [(x, -lean(3.4) - 0.1, 3.4), (x, -lean(24) - 0.1, 24)], 0.12, 4)
    with p.pin(RED):
        p.lathe("emit_a", [(0.16, 29.6), (0.16, 29.9), (0, 30)], (0.4, 0.3), 6)
    for z in (6, 14, 22):
        shine(p, 0, -2.6, z, RED, 60)


# ---- tanks, silos, pipes -------------------------------------------------------------------------------
def hoops(p, r, zs, slot="secondary"):
    for z in zs:
        p.lathe(slot, [(r, z - 0.14), (r + 0.1, z - 0.1), (r + 0.1, z + 0.1), (r, z + 0.14)], (0, 0), 14, shade=1.0)


@fitting("outpost.silo", (4.4, 4.4, 10), "Ore silo", NAME, IRON)
def _(p):
    with p.pin(IRON):
        p.lathe("primary", [(2.0, 0), (2.0, 7.6), (1.7, 8.4), (0.6, 9.3), (0.6, 9.8), (0, 9.8)], (0, 0), 14, shade=1.05)
        hoops(p, 2.0, (1.4, 3.6, 5.8, 7.5))
        p.box("trim", (-0.5, 0.5), (-2.12, -1.9), (2.0, 3.1), 0.03, shade=1.1)
        p.tube("metal", [(1.5, -1.62, 0), (1.5, -1.62, 7.8), (0.4, -0.5, 9.4)], 0.09, 5)
        p.box("accent", (-1.0, 0.2), (-2.09, -1.7), (4.4, 5.0), 0, shade=0.55)


@fitting("outpost.tank", (9, 3.6, 4), "Lying tank on two saddles", NAME, IRON)
def _(p):
    with p.pin(IRON):
        with p.at(0, 0, 2.2, 0, 0, pi / 2):
            p.lathe("trim", [(0, -4.3), (0.8, -4.3), (1.3, -3.95), (1.6, -3.5), (1.6, 3.5), (1.3, 3.95), (0.8, 4.3), (0, 4.3)], (0, 0), 14, shade=1.15)
            for z in (-2.6, 0, 2.6):
                p.cylinder("secondary", (0, 0), 1.7, (z - 0.14, z + 0.14), 14, 0, 1.0, True)
        for x in (-2.6, 2.6):
            p.box("secondary", (x - 0.35, x + 0.35), (-1.4, 1.4), (0, 1.2), 0.05, shade=1.2)
        p.tube("metal", [(3.2, 0.2, 3.5), (3.2, 0.2, 3.7), (3.45, 0.2, 3.9), (4.05, 0.2, 3.9), (4.3, 0.2, 3.7), (4.3, 0.2, 0)], 0.16, 6)
        p.box("accent", (-1.6, 0.6), (-0.5, 0.5), (3.77, 3.84), 0, shade=0.6)


@fitting("outpost.dome", (7, 7, 4), "Dome over an old shaft, some panes lit", NAME, IRON)
def _(p):
    n = 10
    with p.pin(IRON):
        p.prism("secondary", ring(3.45, n), 0, 0.9, "z", 0.06, 1, 1.15)
        levels = ((3.2, 0.9), (2.8, 2.2), (1.7, 3.3), (0.5, 3.75))
        for (r0, z0), (r1, z1) in zip(levels, levels[1:]):
            for i in range(n):
                a, b = 2 * pi * i / n, 2 * pi * (i + 1) / n
                quad = [(r0 * cos(a), r0 * sin(a), z0), (r0 * cos(b), r0 * sin(b), z0), (r1 * cos(b), r1 * sin(b), z1), (r1 * cos(a), r1 * sin(a), z1)]
                lit = (i * 7 + int(z0 * 3)) % 5 == 0 and z0 < 3
                with p.pin(AMBER if lit else IRON):
                    p.face("emit_b" if lit else "trim" if (i + int(z0)) % 3 else "primary", quad, shade=0.3 if lit else 0.85 + 0.1 * (i % 3))
                p.tube("metal", [quad[0], quad[3]], 0.08, 4, shade=0.8)
        p.prism("secondary", ring(0.6, n), 3.7, 4.0, "z", 0.03, 1, 1.0)
    shine(p, 0, -4.0, 1.4, AMBER, 40)


@fitting("outpost.cabins", (9, 5, 5.6), "Two storeys of old cabins with rows of small windows", NAME, IRON)
def _(p):
    q = Random("cabins")
    with p.pin(IRON):
        p.cbox("primary", (-4.4, 4.4), (-2.2, 2.3), (0, 2.6), 0.3, 0.06, shade=0.95)
        p.cbox("trim", (-3.4, 4.2), (-1.8, 2.2), (2.6, 5.0), 0.3, 0.06, shade=1.05)
        p.box("secondary", (-4.45, 4.45), (-2.3, -2.0), (2.42, 2.7), 0, shade=1.0)
        p.box("secondary", (-1.2, 0.8), (-0.8, 0.8), (5.0, 5.5), 0.05, shade=1.2)
    for z, x0, n, y in ((1.2, -3.9, 9, -2.2), (3.6, -2.9, 8, -1.8)):
        for i in range(n):
            x, luck = x0 + i * 0.86, q.random()
            with p.pin(AMBER if luck < 0.55 else COLD if luck < 0.66 else IRON):
                p.box("emit_b" if luck < 0.66 else "dark", (x, x + 0.46), (y - 0.04, y + 0.02), (z, z + 0.42), 0, shade=1.0, skip="b")
    shine(p, -1.5, -3.6, 1.6, AMBER, 34)


@fitting("outpost.pipe.8", (8, 1.4, 1.5), "Fat pipe", NAME, IRON)
def _(p):
    with p.pin(IRON):
        with p.at(0, 0, 0.7, 0, 0, pi / 2):
            p.cylinder("primary", (0, 0), 0.55, (-4, 4), 10, 0, 1.0, True)
            for z in (-3.6, 0, 3.6):
                p.cylinder("metal", (0, 0), 0.7, (z - 0.16, z + 0.16), 10, 0, 0.8, True)


@fitting("outpost.pipe.up", (1.6, 6, 7.4), "Fat pipe that climbs out of the rock and bends over", NAME, IRON)
def _(p):
    with p.pin(IRON):
        p.tube("primary", [(0, -2.6, 0), (0, -2.6, 4.2), (0, -2.0, 5.8), (0, -0.4, 6.6), (0, 2.8, 6.6)], 0.6, 10, shade=1.0)
        p.cylinder("metal", (0, -2.6), 0.78, (0.6, 0.95), 10, 0, 0.8, True)
        p.cylinder("metal", (0, -2.6), 0.78, (3.8, 4.15), 10, 0, 0.8, True)
        with p.at(0, 2.4, 6.6, 0, pi / 2):
            p.cylinder("metal", (0, 0), 0.78, (-0.2, 0.2), 10, 0, 0.8, True)


@fitting("outpost.wreck", (12, 7, 5), "Half a freighter, bolted on where it struck", NAME, IRON)
def _(p):
    """The near end is whole, the far end only ribs."""
    form = lambda k, y=1.0: [(-3.0 * k, 0), (3.0 * k, 0), (3.2 * k, 1.8 * k * y), (2.0 * k, 4.0 * k * y), (-2.0 * k, 4.0 * k * y), (-3.2 * k, 1.8 * k * y)]
    with p.pin(IRON):
        for x0, x1, k, slot, shade in ((-6, -4.4, 0.8, "accent", 0.5), (-4.4, -1.2, 1.0, "trim", 1.0), (-1.2, 0.4, 0.96, "secondary", 1.3)):
            p.prism(slot, form(k), x0, x1, "x", 0.05, 1, shade)
        for i, x in enumerate((1.6, 3.0, 4.4, 5.6)):
            k = 0.95 - 0.05 * i
            pts = form(k)[1:] + form(k)[:1]
            p.tube("metal", [(x, a, b + 0.1) for a, b in pts[: 5 - (i == 3)]], 0.13, 5, shade=0.9)
        p.tube("metal", [(0.3, 2.8, 1.7), (5.7, 2.4, 1.5)], 0.11, 4, shade=0.8)
        p.tube("metal", [(0.3, -2.9, 1.7), (4.5, -2.6, 1.5)], 0.11, 4, shade=0.8)
        p.box("dark", (0.3, 4.6), (-2.2, 2.2), (0.05, 0.3), 0, shade=2.5)
    with p.pin(COLD):
        p.box("emit_b", (-6.06, -5.98), (-1.1, 1.1), (1.7, 2.3), 0, shade=0.4)
    glow(p, RED, (2.0, 2.3), (-0.2, 0.1), (0.3, 0.5))
    shine(p, 2.2, 0, 1.4, RED, 40)


@fitting("outpost.aerials", (3, 3, 7), "Aerials that nobody took down", NAME, IRON)
def _(p):
    with p.pin(IRON):
        p.prism("secondary", octagon(-1.1, -1.1, 1.1, 1.1, 0.3), 0, 0.5, "z", 0.04, 1, 1.1)
        p.tube("metal", [(0, 0, 0.4), (0.1, 0, 6.8)], 0.08, 5)
        p.tube("metal", [(0.7, 0.5, 0.4), (1.1, 0.7, 4.4)], 0.06, 5)
        p.tube("metal", [(-0.8, -0.5, 0.4), (-0.7, -0.6, 3.2)], 0.06, 5)
        for z, w in ((3.4, 1.2), (4.4, 0.9), (5.4, 0.6)):
            p.box("primary", (-w, w), (-0.04, 0.04), (z, z + 0.09), 0, shade=1.1)
        with p.at(-0.7, -0.6, 3.1, 0.5, 0.9):
            p.lathe("trim", [(0, -0.12), (0.5, 0.02), (0.75, 0.26), (0.7, 0.3), (0.4, 0.12), (0, 0.02)], (0, 0), 10, shade=1.3)
    glow(p, RED, (0.0, 0.2), (-0.1, 0.1), (6.7, 6.95))


@fitting("outpost.scars", (22, 14, 0.03), "Where the paint of a landing pad came off: lies on its number", NAME, IRON)
def _(p):
    q = Random("scars")
    with p.pin(IRON):
        for k in range(6 if p.lod else 17):
            x, y, turn = q.uniform(-10, 10), q.uniform(-6, 6), q.uniform(0, 6.3)
            long, wide = q.uniform(0.5, 2.6), q.uniform(0.12, 0.55)
            n = 8
            pts = [(long * q.uniform(0.6, 1.0) * cos(2 * pi * i / n), wide * q.uniform(0.5, 1.0) * sin(2 * pi * i / n)) for i in range(n)]
            with p.at(x, y, 0, turn):
                p.flat("dark" if k % 3 else "secondary", pts, 0, 0, 0.004 + 0.0008 * k, "top", 2.2 if k % 3 else 0.9)
