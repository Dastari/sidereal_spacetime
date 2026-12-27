"""The outside of a works that was built into a rock in open space: broken stone, tanks, pipes, a mast, lamps on edges.

These stand outside, are lit by the sun and seen from a flying ship, so they are large and plain. `outside.py` says
where they stand for a plan. A thing on rock goes a little way into it: its origin is where it meets the ground."""

from math import atan2, cos, hypot, pi, sin
from random import Random

from den import AMBER, COLD, GREEN, RED, glow, shine
from forms import cut_rect, fitting, octagon, ring
from junk import IRON

ROCK, SAFE = "den:rock", "den:amber"
NAME = "outpost"


# ---- stone ---------------------------------------------------------------------------------------------
for _v, _r in {"a": (1.0, 0.8, 0.7), "b": (0.7, 0.6, 0.55), "c": (1.5, 1.1, 0.9)}.items():

    @fitting(f"outpost.shard.{_v}", (_r[0] * 2.1, _r[1] * 2.1, _r[2] * 2.1), "Loose stone that drifts along with the works. The game breaks it out of the same rock; this is its place holder", NAME, ROCK)
    def _(p, r=_r):
        with p.pin(ROCK):
            p.prism("primary", octagon(-r[0], -r[1], r[0], r[1], r[0] * 0.4), 0, r[2] * 2, "z", 0)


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


def flood(p, paint):
    """The mast stands behind its lamp; the lamp hangs in a fork at the end of an arm and looks down."""
    with p.pin(IRON):
        p.prism("secondary", cut_rect((-0.6, 0.6), (-0.5, 0.5), 0.15), 0, 0.3, "z", 0, 1, 1.1)
        p.tube("metal", [(0, 0, 0.2), (0.05, 0, 2.4), (0.0, -0.1, 4.7), (0.0, -0.75, 5.1)], 0.11, 6, shade=0.8)
        p.tube("primary", [(0, 0.38, 0.25), (0.04, 0.02, 2.2)], 0.06, 5)
        p.box("secondary", (-0.28, 0.28), (0.02, 0.3), (0.9, 1.6), 0.03, shade=1.2)
        with p.at(0, -0.75, 4.95, 0, 0.6):
            p.box("primary", (-0.78, 0.78), (-0.3, 0.3), (-0.3, 0.36), 0.05, shade=0.9)
            p.box("secondary", (-0.86, 0.86), (-0.1, 0.1), (0.3, 0.42), 0, shade=1.1)
            if paint:
                glow(p, paint, (-0.66, 0.66), (-0.36, -0.29), (-0.2, 0.26), 0, skip="b")
            else:
                p.box("dark", (-0.66, 0.66), (-0.34, -0.29), (-0.2, 0.26), 0, shade=2.2, skip="b")
                p.flat("trim", [(-0.4, -0.2), (0.1, -0.2), (0.3, 0.26), (-0.1, 0.1)], 0, -0.345, 0, shade=1.0)
    if paint:
        shine(p, 0, -1.8, 3.0, paint, 130)
        shine(p, 0, -5.5, 1.6, paint, 90)


for _name, _paint in {"": COLD, ".warm": AMBER, ".green": GREEN, ".red": RED, ".dead": None}.items():
    fitting(f"outpost.flood{_name}", (1.8, 2.0, 5.6), "Floodlight on a bent mast" if _paint else "Floodlight whose glass is broken", NAME, IRON)(lambda p, paint=_paint: flood(p, paint))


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


# ---- the works in the rock ------------------------------------------------------------------------------
def lattice(p, a, b, wide, high, step, slot="metal", shade=0.8, r=0.11):
    """A truss from `a` to `b` (x, y, z), its two sides `wide` apart and `high` deep, with a cross in every field."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    flat = hypot(dx, dy)
    nx, ny = -dy / flat * wide / 2, dx / flat * wide / 2
    n = max(1, round(flat / step))
    at = lambda t, s, up: (a[0] + dx * t + nx * s, a[1] + dy * t + ny * s, a[2] + (b[2] - a[2]) * t + up)
    for s in (-1, 1):
        for up in (0, high):
            p.tube(slot, [at(0, s, up), at(1, s, up)], r, 5, shade=shade)
        for k in range(n + 1):
            p.tube(slot, [at(k / n, s, 0), at(k / n, s, high)], r * 0.7, 4, shade=shade * 0.9)
            if k < n:
                u, v = (0, high) if k % 2 else (high, 0)
                p.tube(slot, [at(k / n, s, u), at((k + 1) / n, s, v)], r * 0.6, 4, shade=shade * 0.85)
    for k in range(n + 1):
        p.tube(slot, [at(k / n, -1, 0), at(k / n, 1, 0)], r * 0.7, 4, shade=shade * 0.9)
        if k < n:
            p.tube(slot, [at(k / n, -1 if k % 2 else 1, high), at((k + 1) / n, 1 if k % 2 else -1, high)], r * 0.55, 4, shade=shade * 0.8)


def scrap(p, q, n, wide, low, big=0.6):
    """Pieces of stone and plate that fell off here."""
    for _ in range(n // 2 if p.lod else n):
        a, d, k = q.uniform(0, 2 * pi), wide * q.random() ** 0.6, big * q.uniform(0.4, 1.0)
        with p.at(d * cos(a), d * sin(a), low, q.uniform(0, 3), q.uniform(-0.2, 0.2)), p.pin(ROCK if q.random() < 0.7 else IRON):
            p.prism(q.choice(("primary", "secondary", "metal")), octagon(-k, -k * 0.7, k, k * 0.7, k * 0.35), -0.2, k * 0.8, "z", 0, 1, q.uniform(0.8, 1.2))


@fitting("outpost.portal", (12, 16, 8), "Mouth of a tunnel: a ring of steel with rails that come out of it, half the teeth of its warning gone", NAME, IRON)
def _(p):
    """The ground comes from -Y; the hill stands behind it at +Y."""
    q = Random("portal")
    outer = [(-4.6, 0), (-4.6, 4.4), (-2.9, 6.3), (2.9, 6.3), (4.6, 4.4), (4.6, 0)]
    inner = [(-3.3, 0), (-3.3, 3.8), (-2.1, 5.1), (2.1, 5.1), (3.3, 3.8), (3.3, 0)]
    with p.pin(IRON):
        for i in range(5):
            quad = [outer[i], outer[i + 1], inner[i + 1], inner[i]]
            p.prism("secondary", quad, -1.6, 4.2, "y", 0.05, 1, 1.5)
        # A roof over the way in, and the plates that lie on it.
        p.prism("primary", [(-4.9, 4.2), (-3.0, 6.45), (3.0, 6.45), (4.9, 4.2), (4.9, 4.7), (3.2, 6.85), (-3.2, 6.85), (-4.9, 4.7)], -2.2, 5.0, "y", 0.06, 1, 0.95)
        for x, y, w, d, slot in ((-1.6, 0.4, 1.3, 1.8, "trim"), (1.2, 2.8, 1.6, 1.4, "metal")):
            p.box(slot, (x - w, x + w), (y - d, y + d), (6.8, 6.95), 0.03, shade=0.9)
        for i in range(8):  # teeth over the mouth
            if i not in (2, 5):
                x = -2.8 + i * 0.8
                p.prism("accent" if i % 2 else "dark", [(x, -2.28), (x + 0.4, -2.28), (x + 0.65, -1.7), (x + 0.25, -1.7)], 6.86, 6.9, "z", 0, 1, 1.0 if i % 2 else 2.0)
        p.box("dark", (-3.3, 3.3), (2.2, 2.3), (0, 5.1), 0, shade=0.4)
        # Rails and sleepers. One car stands on them since the last shift.
        for x in (-0.9, 0.9):
            p.box("metal", (x - 0.08, x + 0.08), (-10.5, 2.2), (0.16, 0.34), 0, shade=1.1)
        for k in range(9):
            if k != 6:
                p.box("trim", (-1.5, 1.5), (-10.2 + k * 1.35, -9.8 + k * 1.35), (0, 0.18), 0, shade=0.7)
        with p.at(0, -5.4, 0.35, 0.05):
            p.prism("accent", [(-1.15, 0.5), (1.15, 0.5), (1.5, 1.9), (-1.5, 1.9)], -1.7, 1.7, "y", 0.05, 1, 0.85)
            p.box("dark", (-1.3, 1.3), (-1.5, 1.5), (1.84, 1.92), 0, shade=2.0)
            for y in (-1.1, 1.1):
                p.box("secondary", (-1.05, 1.05), (y - 0.3, y + 0.3), (0, 0.55), 0, shade=1.0)
    with p.at(0, -5.4, 2.1), p.pin(ROCK):
        for _ in range(9):
            x, y, k = q.uniform(-0.9, 0.9), q.uniform(-1.1, 1.1), q.uniform(0.3, 0.55)
            p.prism("trim", octagon(x - k, y - k, x + k, y + k, k * 0.5), -0.1, k * 0.8, "z", 0, 1, q.uniform(0.7, 1.1))
    for x in (-3.3, 3.3):
        s = 1 if x > 0 else -1
        glow(p, RED if x > 0 else AMBER, (x - 0.2, x + 0.2), (-1.78, -1.58), (0.8, 3.2))
        with p.pin(IRON):
            p.box("secondary", (x - 0.3, x + 0.3), (-1.66, -1.5), (0.6, 3.4), 0, shade=1.2)
    shine(p, 1.6, -3.4, 2.4, RED, 110)
    shine(p, -2.0, -7.0, 2.4, AMBER, 60)


@fitting("outpost.shaft.fallen", (21, 21, 13), "Shaft that fell in: the frame over it leans, its wheel still hangs, and somebody put props under the edge", NAME, IRON)
def _(p):
    """The origin is the middle of the hole, at the height of the ground round it. The hole is up to 8 m wide each way
    (`rock.holes` in the plan): all that stands, stands outside of that."""
    q = Random("shaft")
    r = 9.9
    with p.pin(IRON):
        # Props round the edge, each on its own plate; some gave way.
        for i in range(12):
            a = 2 * pi * i / 12 + 0.1
            if i in (3, 4, 9):
                continue
            x, y = r * cos(a), r * sin(a)
            p.box("secondary", (x - 0.6, x + 0.6), (y - 0.6, y + 0.6), (-0.4, 0.15), 0.03, shade=1.2)
            p.tube("trim", [(x, y, 0.1), (x * 0.93, y * 0.93, 2.0)], 0.16, 5, shade=0.9)
            b = a + 2 * pi / 12
            if i not in (2, 8, 11):
                p.tube("accent" if i % 2 else "primary", [(x * 0.95, y * 0.95, 1.6), (r * cos(b) * 0.95, r * sin(b) * 0.95, 1.6)], 0.1, 4, shade=0.8)
        # Two beams over the hole, planks between them, and a gap in the middle of the planks.
        for y in (-1.5, 1.5):
            p.box("secondary", (-9.1, 9.1), (y - 0.3, y + 0.3), (-0.1, 0.75), 0.04, shade=1.3)
        for k in range(13):
            if k not in (5, 6, 7, 10):
                x = -8.4 + k * 1.4
                with p.at(x, 0, 0.75, q.uniform(-0.12, 0.12)):
                    p.box("trim", (-0.5, 0.5), (-2.1, 2.1), (0, 0.14), 0, shade=q.uniform(0.6, 1.0))
        # The frame: four legs that lean over to one side, their feet still where they were.
        feet = [(-7.4, -5.2), (7.4, -5.2), (7.4, 5.2), (-7.4, 5.2)]
        head = [(1.6, -1.2, 10.4), (4.2, -1.0, 9.4), (4.2, 1.4, 9.4), (1.6, 1.2, 10.4)]
        for (x, y), h in zip(feet, head):
            p.box("secondary", (x - 0.7, x + 0.7), (y - 0.7, y + 0.7), (-0.3, 0.9), 0.05, shade=1.2)
            p.tube("primary", [(x, y, 0.7), h], 0.3, 6, shade=0.95)
        mid = lambda i, t: tuple(a + (b - a) * t for a, b in zip((*feet[i], 0.7), head[i]))
        for t in (0.35, 0.68):
            for i in range(4):
                p.tube("metal", [mid(i, t), mid((i + 1) % 4, t)], 0.15, 5, shade=0.8)
                if (i, t) != (1, 0.35):
                    p.tube("metal", [mid(i, t - 0.3), mid((i + 1) % 4, t)], 0.1, 4, shade=0.75)
        for i in range(4):
            p.tube("primary", [head[i], head[(i + 1) % 4]], 0.28, 6, shade=1.0)
        # The wheel, and its rope down into the dark.
        with p.at(2.9, 0.1, 10.2, 0, 0, 0.35):
            for k in range(20):
                a, b = 2 * pi * k / 20, 2 * pi * (k + 1) / 20
                p.tube("accent", [(2.3 * cos(a), 0, 2.3 * sin(a)), (2.3 * cos(b), 0, 2.3 * sin(b))], 0.17, 4, shade=0.85)
            for k in range(6):
                a = pi * k / 6
                p.tube("metal", [(-2.3 * cos(a), 0, -2.3 * sin(a)), (2.3 * cos(a), 0, 2.3 * sin(a))], 0.09, 4)
            p.cylinder_front("secondary", 0, 0, 0.4, -0.3, 0.6, 8, 1.2)
        p.tube("dark", [(0.7, 0.1, 9.4), (0.3, 0.0, 0.0), (0.2, 0.0, -9.0)], 0.07, 4, shade=2.0)
    # A light somebody lowered into it.
    glow(p, GREEN, (-0.1, 0.5), (-0.3, 0.3), (-5.6, -4.9))
    shine(p, 0.2, -1.2, -4.6, GREEN, 150)


def conveyor(p, a, b, legs, gap=None):
    """Belt on a truss, from a feed box in the ground to a head over what it feeds. `gap`: here the roof is gone."""
    q = Random("belt")
    dx, dz = b[0] - a[0], b[2] - a[2]
    long = hypot(dx, dz)
    lean = atan2(dz, dx)
    with p.pin(IRON):
        lattice(p, a, b, 3.2, 1.7, 2.6, "metal", 0.75, 0.13)
        with p.at(a[0], a[1], a[2], 0, 0, -lean):
            p.box("dark", (0, long), (-1.0, 1.0), (1.0, 1.14), 0, shade=2.2)
            for k in range(int(long / 0.9)):
                p.box("secondary", (0.3 + k * 0.9, 0.4 + k * 0.9), (-1.0, 1.0), (1.14, 1.2), 0, shade=1.4)
            for y in (-1.2, 1.2):
                p.box("trim", (0, long), (y - 0.12, y + 0.12), (1.0, 1.35), 0, shade=1.0)
            # A roof of bent sheets over the upper part, most of them still there.
            for k in range(int(long / 2.4)):
                x = 0.4 + k * 2.4
                if x > long * 0.4 and k % 5 != 3:
                    with p.at(x, 0, 2.7, 0, q.uniform(-0.03, 0.03)):
                        p.prism(q.choice(("primary", "primary", "metal", "trim")), [(-1.8, 0), (-0.7, 0.45), (0.7, 0.45), (1.8, 0), (1.8, 0.1), (0.7, 0.56), (-0.7, 0.56), (-1.8, 0.1)], 0, 2.3, "x", 0, 1, q.uniform(0.7, 1.0))
                        for y in (-1.6, 1.6):
                            p.tube("metal", [(0.2, y, 0.1), (0.2, y, -1.0)], 0.07, 4, shade=0.7)
        for x, down in legs:
            t = (x - a[0]) / dx
            z = a[2] + dz * t
            for s in (-1, 1):
                p.tube("metal", [(x, s * 1.6, z), (x, s * 2.6, down)], 0.2, 5, shade=0.85)
            if z - down > 4:
                for u in (0.35, 0.7):
                    w, h = 1.6 + 1.0 * u, z + (down - z) * u
                    p.tube("metal", [(x, -w, h), (x, w, h)], 0.12, 4, shade=0.8)
                p.tube("metal", [(x, -1.95, z + (down - z) * 0.35), (x, 2.3, z + (down - z) * 0.7)], 0.1, 4, shade=0.75)
        # Feed box at the foot, the drum and its motor at the head.
        p.prism("primary", [(-2.6, 3.4), (2.6, 3.4), (1.5, 1.2), (-1.5, 1.2)], a[0] - 1.8, a[0] + 1.6, "x", 0.06, 1, 0.9)
        p.cbox("secondary", (b[0] - 0.9, b[0] + 0.9), (-2.0, 2.0), (b[2] + 0.5, b[2] + 2.5), 0.3, 0.05, shade=1.3)
        p.box("accent", (b[0] - 0.6, b[0] + 0.6), (2.0, 3.0), (b[2] + 0.8, b[2] + 1.9), 0.05, shade=0.9)
    with p.at(a[0], a[1], a[2], 0, 0, -lean), p.pin(ROCK):  # it stopped with ore on it
        for k in range(int(long * 1.6)):
            if q.random() < 0.7:
                x, y, w = 0.8 + k * 0.62, q.uniform(-0.5, 0.5), q.uniform(0.22, 0.5)
                p.prism("trim" if q.random() < 0.3 else "primary", octagon(x - w, y - w, x + w, y + w, w * 0.6), 1.1, 1.2 + w * 0.7, "z", 0, 1, q.uniform(0.8, 1.2))


@fitting("outpost.conveyor.30", (34, 7, 24), "Conveyor that brought the ore out of the pit, stopped with a load on it", NAME, IRON)
def _(p):
    conveyor(p, (0, 0, 0), (30, 0, 21), ((7.5, 1.5), (15.5, 5.5), (23.5, 9.5)))


@fitting("outpost.crusher.house", (12, 11, 12), "The outdoor crusher: a funnel on legs, two drums with teeth, and the spout below", NAME, IRON)
def _(p):
    q = Random("mouth")
    with p.pin(IRON):
        for x in (-3.6, 3.6):
            for y in (-3.0, 3.0):
                p.box("secondary", (x - 0.45, x + 0.45), (y - 0.45, y + 0.45), (-2.0, 7.4), 0.05, shade=1.2)
        p.box("secondary", (-4.1, 4.1), (-3.5, 3.5), (4.6, 5.2), 0.05, shade=1.3)
        p.cbox("primary", (-3.2, 3.2), (-2.6, 2.6), (1.4, 4.6), 0.4, 0.06, shade=0.9)
        # The funnel: four sloping sides with a rim, one side torn and patched.
        out, low = 4.6, 2.0
        for i in range(4):
            c, s = ((1, 0), (0, 1), (-1, 0), (0, -1))[i]
            t = lambda u, v, z: (u * c - v * s, u * s + v * c, z)
            for face in ([t(out, -out, 9.0), t(out, out, 9.0), t(low, low, 5.4), t(low, -low, 5.4)], ):
                p.face("trim" if i == 1 else "metal", face, shade=0.55)
                p.face("primary" if i != 1 else "trim", face[::-1], shade=0.8)
            with p.at(turn=(0, pi / 2, pi, -pi / 2)[i]):
                end = out + 0.25 if i % 2 else out - 0.15  # two of the bars stand between the other two
                p.box("accent" if i != 2 else "secondary", (out - 0.15, out + 0.25), (-end, end), (8.7, 9.2), 0.03, shade=0.8)
                for k in range(4):
                    p.prism("dark", [(out + 0.26, -3.6 + k * 2.2), (out + 0.26, -2.9 + k * 2.2), (out - 0.16, -2.3 + k * 2.2), (out - 0.16, -3.0 + k * 2.2)], 9.2, 9.215, "z", 0, 1, 2.0)
        # Two drums with teeth in the throat.
        for x, way in ((-0.95, 1), (0.95, -1)):
            with p.at(x, 0, 5.7, 0, pi / 2):
                p.cylinder("secondary", (0, 0), 0.85, (-1.95, 1.95), 10, 0, 1.6, True)
            for k in range(5):
                for a in range(5):
                    u = 2 * pi * (a + 0.5 * (k % 2)) / 5
                    with p.at(x + 0.9 * cos(u), -1.5 + k * 0.75, 5.7 + 0.9 * sin(u), 0, 0, -u):
                        p.box("metal", (-0.12, 0.16), (-0.16, 0.16), (-0.14, 0.14), 0, shade=1.3)
        # Motor, belt cover and a gantry to climb to it.
        p.cbox("trim", (3.4, 5.6), (-1.3, 1.3), (5.2, 6.9), 0.2, 0.05, shade=1.2)
        p.box("accent", (3.7, 5.3), (-0.4, 0.4), (6.9, 7.1), 0, shade=0.9)
        p.box("metal", (-5.6, -3.4), (-3.6, 3.6), (5.0, 5.14), 0, shade=0.9)
        for y in (-3.5, 0, 3.5):
            p.tube("trim", [(-5.5, y, 5.1), (-5.5, y, 6.2)], 0.06, 4)
        p.tube("trim", [(-5.5, -3.5, 6.2), (-5.5, 3.5, 6.2)], 0.06, 4)
        for x in (-5.2, -4.4):
            p.tube("trim", [(x, -4.4, -1.5), (x, -3.7, 5.1)], 0.06, 4)
        for k in range(12):
            t = (k + 0.7) / 12.5
            p.tube("trim", [(-5.2, -4.4 + 0.7 * t, -1.5 + 6.6 * t), (-4.4, -4.4 + 0.7 * t, -1.5 + 6.6 * t)], 0.045, 4)
        # The spout, and what it dropped last.
        p.prism("metal", [(2.4, 2.2), (2.4, 3.6), (6.2, 0.9), (6.2, 0.3)], -1.2, 1.2, "y", 0.05, 1, 0.7)
    with p.pin(ROCK):
        for _ in range(16):
            x, y, k = q.uniform(-1.6, 1.6), q.uniform(-1.4, 1.4), q.uniform(0.3, 0.7)
            p.prism("trim" if q.random() < 0.4 else "primary", octagon(x - k, y - k, x + k, y + k, k * 0.5), 5.9, 6.4 + k * 0.7, "z", 0, 1, q.uniform(0.7, 1.1))
        for _ in range(12):
            a, d, k = q.uniform(0, 2 * pi), 2.0 * q.random() ** 0.7, q.uniform(0.35, 0.8)
            p.prism("primary", octagon(6.8 + d * cos(a) - k, d * sin(a) - k, 6.8 + d * cos(a) + k, d * sin(a) + k, k * 0.5), -0.6, 0.6 + (2.0 - d) * 0.5, "z", 0, 1, q.uniform(0.7, 1.1))
    glow(p, AMBER, (-0.4, 0.4), (-3.75, -3.5), (4.1, 4.5))
    shine(p, 0, -4.4, 4.0, AMBER, 60)
    shine(p, 0, 0, 7.6, AMBER, 50)


@fitting("outpost.truss.28", (28, 3, 4), "Truss that holds a pad out over the void: it runs along the wall and is bolted to it", NAME, IRON)
def _(p):
    """The wall is at +Y 1.6. It is thick over the rock and runs out thin."""
    with p.pin(IRON):
        lattice(p, (0, 0, 0), (28, 0, 0), 2.2, 2.4, 3.5, "metal", 0.9, 0.2)
        for k in range(5):
            x = 1.2 + k * 6.4
            p.box("secondary", (x - 0.5, x + 0.5), (0.9, 1.75), (-0.3, 2.8), 0.04, shade=1.2)
        for x, w, slot in ((4.2, 2.4, "primary"), (14.0, 1.6, "trim"), (21.5, 2.0, "metal")):
            p.box(slot, (x - w, x + w), (-1.25, 1.25), (2.5, 2.62), 0.02, shade=0.85)
    for x in (10.6, 24.2):
        with p.pin(IRON):
            p.box("secondary", (x - 0.3, x + 0.3), (-1.4, -1.0), (1.6, 2.3), 0, shade=1.2)
        glow(p, RED, (x - 0.2, x + 0.2), (-1.5, -1.4), (1.7, 2.2))


@fitting("outpost.boom", (3, 9, 3), "Arm that keeps a wreck at the wall: a truss with a clamp", NAME, IRON)
def _(p):
    """The wall is at +Y 0; the clamp holds at -Y 7."""
    with p.pin(IRON):
        p.box("secondary", (-1.2, 1.2), (-0.35, 0.3), (-0.4, 2.0), 0.05, shade=1.2)
        lattice(p, (0, -0.2, 0), (0, -7.0, 0), 1.7, 1.5, 2.2, "accent", 0.8, 0.14)
        p.box("secondary", (-1.5, 1.5), (-7.5, -6.9), (-0.5, 2.0), 0.05, shade=1.3)
        for x in (-1.3, 1.3):
            p.prism("metal", [(-7.4, 1.9), (-8.6, 1.5), (-9.0, 0.4), (-8.6, 0.4), (-8.3, 1.1), (-7.4, 1.4)], x - 0.2, x + 0.2, "x", 0.03, 1, 0.9)


def sheets(p, seed, w, d, n, over=0.0):
    """Plates of other ships over what broke: no two alike, all of them welded round the edge."""
    q = Random(seed)
    with p.pin(IRON):
        for k in range(n):
            a, b = q.uniform(1.0, 2.2), q.uniform(0.8, 1.7)
            x, y = q.uniform(-w / 2 + a, w / 2 - a), q.uniform(-d / 2 + b, d / 2 - b)
            z = 0.03 + 0.055 * k
            with p.at(x, y, 0, q.choice((0, 0, pi / 2, q.uniform(-0.25, 0.25)))):
                slot = q.choice(("primary", "metal", "trim", "accent", "secondary", "metal"))
                p.box("secondary", (-a - 0.09, a + 0.09), (-b - 0.09, b + 0.09), (-0.05, z + 0.03), 0, shade=0.55, skip="d")
                p.prism(slot, octagon(-a, -b, a, b, 0.18), z, z + 0.05, "z", 0, 1, q.uniform(0.6, 1.0) * (0.7 if slot == "accent" else 1), "0")
                with p.fine():
                    for u in (-a + 0.22, a - 0.22):
                        for v in (-b + 0.22, b - 0.22):
                            p.prism("dark", ring(0.09, 6, 0, (u, v)), z + 0.05, z + 0.08, "z", 0, 1, 2.0, "0")


for _v, _q in {"a": (9, 6.5, 9), "b": (6, 8, 7), "c": (5, 4, 5)}.items():
    fitting(f"outpost.patch.{_v}", (_q[0] + 0.4, _q[1] + 0.4, 0.8), "Plates of other ships over a leaking roof", NAME, IRON)(lambda p, v=_v, q=_q: sheets(p, f"patch-{v}", *q))


@fitting("outpost.tarp", (7, 5, 1.6), "Canvas over a hole nobody closed, held by weights", NAME, IRON)
def _(p):
    q = Random("tarp")
    nx, ny = 6, 4
    z = {(i, j): 0.12 + (0 if i in (0, nx) or j in (0, ny) else q.uniform(0.25, 1.0)) for i in range(nx + 1) for j in range(ny + 1)}
    at = lambda i, j: (-3.3 + 6.6 * i / nx + 0.12 * ((i * j) % 3 - 1), -2.3 + 4.6 * j / ny + 0.12 * ((i + 2 * j) % 3 - 1), z[i, j])
    with p.pin("den:cloth"):
        for i in range(nx):
            for j in range(ny):
                a, b, c, d = at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)
                p.face("accent" if (i, j) == (4, 1) else "primary", [a, b, c], shade=0.75 + 0.08 * ((i + j) % 3))
                p.face("accent" if (i, j) == (4, 1) else "primary", [a, c, d], shade=0.70 + 0.08 * ((i + j) % 3))
    with p.pin(IRON):
        for i, j in ((0, 0), (3, 0), (6, 0), (6, 4), (2, 4), (0, 3)):
            x, y, _ = at(i, j)
            p.cylinder("secondary", (x, y), 0.42, (0, 0.5), 8, 0.04, 1.3)


@fitting("outpost.stairhouse", (6.2, 2.9, 5.4), "House over the head of a stair that comes up through a roof, beside the door it leads to", NAME, IRON)
def _(p):
    """The wall it leans on is at y 0, its door between x 0 and 2; the stair goes down to -X."""
    with p.pin(IRON):
        # Its back goes a little into the wall, so the edges of the wall end inside it.
        p.cbox("primary", (-0.3, 2.3), (-2.1, 0.4), (0, 5.2), 0.18, 0.05, shade=0.95)
        p.box("secondary", (-0.45, 2.45), (-2.3, 0.4), (5.1, 5.35), 0.03, shade=1.1)
        for z in (0.0, 2.5):
            p.box("secondary", (-0.38, 2.38), (-2.18, 0.3), (z, z + 0.22), 0.02, shade=0.9)
        # The flight under its lean-to.
        p.prism("trim", [(-3.7, 0.0), (-0.25, 0.0), (-0.25, 3.3), (-3.7, 0.7)], -1.85, 0.2, "y", 0.03, 1, 0.9)
        for x in (-0.55, -2.0, -3.45):
            p.box("secondary", (x - 0.1, x + 0.1), (-1.95, 0.1), (0, 0.84 + (x + 3.7) * 0.7536), 0.02, shade=1.1)
        # A barred gate, and plates over what leaked.
        p.box("dark", (0.3, 1.7), (-2.15, -2.08), (0.3, 2.3), 0, shade=2.0, skip="b")
        for x in (0.4, 0.8, 1.2, 1.6):
            p.box("metal", (x - 0.05, x + 0.05), (-2.23, -2.1), (0.25, 2.35), 0, shade=0.8)
        p.box("accent", (-0.1, 1.0), (-2.16, -2.08), (3.3, 4.5), 0, shade=0.7, skip="b")
        p.box("metal", (0.8, 2.0), (-2.2, -2.08), (3.7, 4.8), 0, shade=0.8, skip="b")
        p.box("secondary", (0.55, 1.45), (-2.45, -2.08), (2.86, 3.02), 0.02, shade=1.2)
    with p.pin(AMBER):
        p.box("emit_b", (0.62, 1.38), (-2.42, -2.2), (2.78, 2.86), 0)
    shine(p, 1.0, -3.1, 2.2, AMBER, 34)


@fitting("outpost.hoses", (6, 5.5, 14), "Cables and hoses that go over the edge of a roof and down the wall", NAME, IRON)
def _(p):
    """The roof ends at y 0, its wall looks to -Y; z 0 is the edge."""
    q = Random("hoses")
    with p.pin(IRON):
        p.cbox("primary", (-2.4, 2.4), (2.4, 4.2), (-0.5, 0.9), 0.2, 0.05, shade=0.95)
        p.box("accent", (-2.0, -0.9), (2.32, 2.4), (0.0, 0.6), 0, shade=0.8)
        for k in range(7):
            x = -2.1 + 0.7 * k
            slot, r = (("dark", 0.17), ("accent", 0.12), ("trim", 0.2), ("dark", 0.14), ("primary", 0.17), ("dark", 0.2), ("metal", 0.12))[k]
            low = -q.uniform(6.5, 11.0)
            u = x + q.uniform(-0.3, 0.3)
            p.tube(slot, [(x, 2.6, 0.35), (x, 1.2, 0.3 + r), (x + 0.1, 0.15, 0.2 + r), (x + 0.15, -0.38, -0.2), (u, -0.42, -1.6), (u, -0.42, low)], r, 6, shade=2.0 if slot == "dark" else 0.9)
            p.box("secondary", (u - 0.35, u + 0.35), (-0.72, 0), (low - 0.5, low + 0.2), 0.03, shade=1.3)
        for z in (-2.0, -5.0):
            p.box("secondary", (-2.7, 2.7), (-0.74, -0.62), (z - 0.16, z + 0.16), 0, shade=1.2)
            for x in (-2.7, 2.7):
                p.box("secondary", (x - 0.1, x + 0.1), (-0.72, 0), (z - 0.16, z + 0.16), 0, shade=1.0)


@fitting("outpost.scorch", (20, 15, 0.05), "Soot of thousands of landings, blown over the edge of a pad", NAME, IRON)
def _(p):
    """The mouth of the pad is at y 0; the soot runs in to +Y."""
    q = Random("scorch")
    with p.pin(IRON):
        for layer, (n, wide, deep, shade) in enumerate(((5, 2.6, 11, 1.5), (7, 1.7, 14, 1.0), (6, 1.0, 8, 0.6))):
            for k in range(n):
                x = -8 + 16 * (k + 0.5) / n + q.uniform(-0.8, 0.8)
                far, w, lean = deep * q.uniform(0.55, 1.0), wide * q.uniform(0.7, 1.2), q.uniform(-1.5, 1.5)
                pts = [(x - w, 0.0), (x + w, 0.0)]
                for t in (0.3, 0.6, 0.85):
                    pts.append((x + lean * t + w * (1 - 0.75 * t) * q.uniform(0.75, 1.2), far * t))
                pts.append((x + lean, far))
                for t in (0.85, 0.6, 0.3):
                    pts.append((x + lean * t - w * (1 - 0.75 * t) * q.uniform(0.75, 1.2), far * t))
                p.flat("dark", pts, 0, 0, 0.006 * layer + 0.0007 * k, "top", shade)


STROKES = {
    "O": [[(0.1, 0.05), (0, 0.5), (0.12, 0.97), (0.55, 1), (0.62, 0.5), (0.5, 0.02), (0.1, 0.05)]],
    "U": [[(0.02, 1), (0, 0.25), (0.15, 0), (0.45, 0.02), (0.6, 0.3), (0.62, 1.02)]],
    "R": [[(0, 0), (0.03, 1), (0.45, 0.95), (0.55, 0.7), (0.4, 0.5), (0.04, 0.48)], [(0.25, 0.48), (0.62, -0.03)]],
    "S": [[(0.58, 0.9), (0.3, 1.02), (0.04, 0.8), (0.12, 0.55), (0.5, 0.45), (0.58, 0.18), (0.3, -0.02), (0, 0.12)]],
    "N": [[(0, 0), (0.02, 1), (0.55, 0.02), (0.6, 1.03)]],
    "W": [[(0, 1), (0.2, 0), (0.42, 0.7), (0.64, 0), (0.85, 1.02)]],
    "P": [[(0, -0.02), (0.03, 1), (0.48, 0.95), (0.58, 0.7), (0.42, 0.46), (0.03, 0.44)]],
    "A": [[(0, 0), (0.3, 1.03), (0.62, -0.03)], [(0.1, 0.36), (0.55, 0.33)]],
    "Y": [[(0, 1), (0.3, 0.5), (0.62, 1.02)], [(0.3, 0.5), (0.28, 0)]],
    "F": [[(0, 0), (0.02, 1), (0.58, 0.98)], [(0.02, 0.54), (0.45, 0.52)]],
    "I": [[(0.1, 1), (0.08, 0)]],
    "T": [[(0, 1), (0.64, 0.97)], [(0.32, 0.98), (0.3, 0)]],
}


def brush(p, words, cap, paint, slot, seed):
    """Letters somebody rolled on by hand, four metres high; the roller ran dry now and then."""
    q = Random(seed)
    lines = words.split("/")
    with p.pin(paint):
        for row, word in enumerate(lines):
            wide = sum((0.35 if c == "I" else 0.45 if c == " " else 1.05 if c == "W" else 0.85) for c in word) * cap
            x, y = -wide / 2, (len(lines) / 2 - row - 1) * cap * 1.35 + 0.17 * cap
            for c in word:
                up = q.uniform(-0.05, 0.05) * cap
                for line in STROKES.get(c, []):
                    for k, (a, b) in enumerate(zip(line, line[1:])):
                        (x0, y0), (x1, y1) = [(x + u * cap, y + up + v * cap) for u, v in (a, b)]
                        dx, dy = x1 - x0, y1 - y0
                        d = hypot(dx, dy) or 1
                        w = cap * 0.075 * q.uniform(0.85, 1.15)
                        nx, ny, ex, ey = -dy / d * w, dx / d * w, dx / d * w * 0.8, dy / d * w * 0.8
                        p.flat(slot, [(x0 + nx - ex, y0 + ny - ey), (x0 - nx - ex, y0 - ny - ey), (x1 - nx + ex, y1 - ny + ey), (x1 + nx + ex, y1 + ny + ey)], 0, 0, 0.004 + 0.0011 * (k % 6), "top", q.uniform(0.85, 1.05))
                    if q.random() < 0.6:  # it ran
                        x0, y0 = x + line[-1][0] * cap, y + up + line[-1][1] * cap
                        p.flat(slot, [(x0 - 0.05, y0 - q.uniform(0.6, 1.4)), (x0 + 0.05, y0 - 0.5), (x0 + 0.07, y0), (x0 - 0.07, y0)], 0, 0, 0.003, "top", 0.9)
                x += (0.35 if c == "I" else 0.45 if c == " " else 1.05 if c == "W" else 0.85) * cap


fitting("outpost.paint.ours", (16, 12, 0.05), "Painted on a roof by hand, for whoever flies over: OURS NOW", NAME, IRON)(lambda p: brush(p, "OURS/NOW", 4.2, "den:red", "primary", "ours"))
fitting("outpost.paint.pay", (15, 11, 0.05), "Painted on a roof by hand, for whoever flies over: PAY FIRST", NAME, IRON)(lambda p: brush(p, "PAY/FIRST", 3.4, "den:board", "trim", "pay"))


@fitting("outpost.rig", (7, 8, 9), "Drill rig on tracks. It made the row of holes behind it and then stopped", NAME, IRON)
def _(p):
    with p.pin(IRON):
        for x in (-1.7, 1.7):
            p.prism("dark", [(-2.8, 0.5), (-2.3, 0), (2.3, 0), (2.8, 0.5), (2.3, 1.1), (-2.3, 1.1)], x - 0.5, x + 0.5, "x", 0.04, 1, 2.2)
        p.cbox("accent", (-1.6, 1.6), (-0.8, 2.8), (0.9, 2.7), 0.25, 0.05, shade=0.85)
        p.cbox("primary", (-1.5, 0.1), (-2.2, -0.6), (0.9, 3.2), 0.2, 0.05, shade=0.9)
        p.box("dark", (-1.3, -0.1), (-2.24, -2.16), (2.0, 2.9), 0, shade=2.0)
        for x in (0.5, 1.3):
            p.tube("metal", [(x, -2.6, 0.2), (x, -2.2, 8.4)], 0.13, 5, shade=0.9)
        for k in range(8):
            p.tube("metal", [(0.5, -2.55 + 0.04 * k, 1.0 + k), (1.3, -2.55 + 0.04 * k, 1.0 + k)], 0.07, 4, shade=0.8)
        p.box("secondary", (0.4, 1.4), (-3.0, -2.2), (4.6, 5.9), 0.05, shade=1.3)
        p.tube("trim", [(0.9, -2.75, 4.7), (0.9, -2.95, -0.6)], 0.12, 5, shade=1.1)
        p.tube("metal", [(0.9, -2.1, 6.6), (0.6, 1.4, 2.5)], 0.12, 5, shade=0.8)
        for k in range(5):  # the holes it left, each with a rim of dust
            y = 5.0 + k * 1.7
            with p.at(0.9, y, 0):
                p.lathe("dark", [(0.75, 0.0), (0.34, 0.24), (0.3, 0.24), (0.28, -0.5), (0, -0.5)], (0, 0), 9, shade=1.6)
    glow(p, AMBER, (-1.1, -0.4), (-2.3, -2.2), (3.0, 3.15))
    shine(p, -0.7, -3.4, 2.4, AMBER, 50)


@fitting("outpost.rubble", (9, 9, 2), "Broken stone and bits of plate at the foot of a slope", NAME, ROCK)
def _(p):
    scrap(p, Random("rubble"), 34, 4.2, 0.0, 0.75)
