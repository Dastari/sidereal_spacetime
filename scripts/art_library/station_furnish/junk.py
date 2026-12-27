"""What lies about where nobody cleans: heaps, scatter and stains. Against walls and in corners, never in the way.

Nothing here can be used, so nothing here is neat, lit or upright. Flat things have no box: one walks over them."""

from math import cos, pi, sin
from random import Random

from forms import cut_rect, fillet, fitting, octagon, ring

CLOTH, IRON, JUNK = "den:cloth", "den:iron", "den:junk"


def blob(r, rad, n=9, rough=0.45, wide=1.0):
    return [(wide * rad * (1 - rough * r.random()) * cos(2 * pi * i / n), rad * (1 - rough * r.random()) * sin(2 * pi * i / n)) for i in range(n)]


def bag(p, x, y, r, turn=0.0, slot="secondary"):
    """A tied sack that has settled."""
    q = Random(round(x * 91 + y * 57 + r * 13, 3))
    ringed = lambda k, n=9: [(k * r * (0.86 + 0.26 * q.random()) * cos(2 * pi * i / n), k * r * 0.86 * (0.86 + 0.26 * q.random()) * sin(2 * pi * i / n)) for i in range(n)]
    with p.at(x, y, 0, turn), p.pin(JUNK):
        p.loft(slot, [(0, ringed(0.86)), (r * 0.45, ringed(1.0)), (r * 1.0, ringed(0.72)), (r * 1.28, ringed(0.16))], 0.012, 1, q.uniform(1.0, 1.9))
        p.loft(slot, [(r * 1.27, ring(r * 0.12, 6)), (r * 1.5, ring(r * 0.26, 6, 0.4))], 0, 1, 1.5)
        with p.fine():
            p.lathe("accent", [(r * 0.15, r * 1.25), (r * 0.15, r * 1.31)], (0, 0), 7)


def can(p, x, y, turn, slot="accent", flat=False):
    with p.at(x, y, 0.045, turn), p.pin(JUNK):
        if flat:
            p.prism(slot, cut_rect((-0.06, 0.06), (-0.075, 0.075), 0.02), -0.04, -0.015, "z", 0, 1)
        else:
            p.prism(slot, ring(0.042, 8), -0.075, 0.075, "x", 0)
            p.prism("metal", ring(0.03, 8), -0.078, 0.078, "x", 0)


def tray(p, x, y, turn, r):
    with p.at(x, y, 0, turn), p.pin(JUNK):
        p.prism("metal", cut_rect((-0.17, 0.17), (-0.12, 0.12), 0.03), 0, 0.03, "z", 0, 1, 1.1)
        p.plate("dark", -0.14, -0.09, 0.14, 0.09, 0.032, 0.02, "top", 1.2)
        p.flat("trim", blob(r, 0.06), 0.04, 0.0, 0.035, "top")
        p.box("metal", (-0.12, 0.05), (0.04, 0.055), (0.034, 0.04), 0, shade=1.4)


def board_(p, x, y, z, w, d, turn, tilt, slot="primary", shade=1.0, pin=JUNK):
    with p.at(x, y, z, turn, tilt), p.pin(pin):
        p.box(slot, (-w / 2, w / 2), (-d / 2, d / 2), (0, 0.025), 0, shade=shade)


def stain(p, slot, pts, z=0.007, shade=1.0, pin=IRON):
    if len(pts) < 8 and max(abs(v) for q in pts for v in q) > 0.6:  # what gathers under a heap has no straight edge
        r, wide = Random(f"{len(pts)}{pts[0]}"), []
        for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]):
            wide += [(x0 + (x1 - x0) * k / 4, y0 + (y1 - y0) * k / 4) for k in range(4)]
        ragged = lambda k, way: [(x * (k + r.uniform(-way, way)), y * (k + r.uniform(-way, way))) for x, y in wide]
        with p.pin(pin):
            p.flat("secondary", ragged(0.96, 0.04), 0, 0, z - 0.003, "top", 0.75)
            p.flat(slot, ragged(0.78, 0.07), 0, 0, z, "top", shade * 1.7)
        return
    with p.pin(pin):
        p.flat(slot, pts, 0, 0, z, "top", shade)


def tyre(p, x, y, z, r, tilt=0.0, turn=0.0):
    with p.at(x, y, z, turn, tilt), p.pin(JUNK):
        w = r * 0.42
        p.lathe("dark", [(r * 0.56, 0), (r * 0.9, 0), (r, w * 0.25), (r, w * 0.75), (r * 0.9, w), (r * 0.56, w), (r * 0.56, 0)], (0, 0), 14, shade=2.2)
        p.lathe("metal", [(r * 0.56, w * 0.3), (r * 0.2, w * 0.45), (0, w * 0.45)], (0, 0), 10, shade=0.6)


def lamp_dead(p, x, y, turn, tilt=0.12):
    """A tube lamp that fell down, its glass grey."""
    with p.at(x, y, 0.045 + 0.5 * abs(sin(tilt)), turn, 0, tilt), p.pin(IRON):
        p.slab("metal", (-0.5, 0.5), (-0.06, 0.06), (-0.04, 0.03), 0.02, 0, 1, 0.6)
        p.box("dark", (-0.44, 0.44), (-0.035, 0.035), (0.03, 0.055), 0, shade=4)


def wire(p, pts, slot="secondary", rad=0.016, shade=1.4):
    with p.pin(IRON):
        p.tube(slot, fillet([(x, y, rad) for x, y in pts], 0.14, steps=2), rad if not p.lod else 0.025, 5, shade=shade)


# ---- the family ------------------------------------------------------------------------------------------
@fitting("junk.bags", (1.5, 0.8, 0.75), "Four refuse sacks against a wall", "junk")
def _(p):
    stain(p, "dark", [(-0.8, -0.35), (0.1, -0.5), (0.8, -0.3), (0.7, 0.35), (-0.6, 0.38)], shade=0.9)
    bag(p, -0.42, 0.08, 0.36, 0.3)
    bag(p, 0.18, 0.12, 0.40, 1.1)
    bag(p, 0.57, -0.11, 0.29, 2.2, "primary")
    bag(p, -0.12, -0.2, 0.24, 0.8)
    can(p, 0.32, -0.33, 0.5)
    p.solid((-0.72, -0.2, 0.75, 0.4, 0.5))


@fitting("junk.cans", (1.0, 0.7, 0.12), "Crushed cans and bottles", "junk")
def _(p):
    r = Random("cans")
    for i in range(9):
        can(p, r.uniform(-0.42, 0.42), r.uniform(-0.26, 0.26), r.uniform(0, 6.2), ("accent", "trim", "metal")[i % 3], i % 3 == 1)
    with p.pin(JUNK), p.at(0.1, 0.05, 0.05, 0.7):
        p.prism("trim", ring(0.045, 8), -0.13, 0.08, "x", 0, shade=0.6)
        p.prism("trim", ring(0.018, 6), 0.08, 0.17, "x", 0, shade=0.6)
    p.solid()


@fitting("junk.trays", (1.0, 0.7, 0.2), "Food trays that nobody carried back", "junk")
def _(p):
    r = Random("trays")
    stain(p, "secondary", blob(r, 0.4, wide=1.15), shade=0.8)
    tray(p, -0.22, 0.02, 0.3, r)
    tray(p, 0.24, 0.12, 1.4, r)
    with p.at(0, 0, 0.034):
        tray(p, -0.18, 0.05, 0.8, r)
    can(p, 0.1, -0.24, 0.9)
    p.solid()


@fitting("junk.crate", (1.3, 0.9, 0.7), "A broken crate, its lid beside it", "junk")
def _(p):
    with p.at(-0.12, 0.05, 0, 0.12), p.pin(JUNK):
        p.box("primary", (-0.45, 0.45), (-0.32, 0.32), (0, 0.06), 0, skip="d")
        p.box("primary", (-0.45, 0.45), (0.28, 0.32), (0.06, 0.62), 0.01, shade=0.9)
        p.box("primary", (-0.45, -0.41), (-0.32, 0.28), (0.06, 0.62), 0.01, shade=0.8)
        p.box("primary", (0.41, 0.45), (-0.05, 0.28), (0.06, 0.46), 0.01, shade=0.8)
        for x in (-0.36, 0.36):
            p.box("trim", (x - 0.05, x + 0.05), (0.32, 0.34), (0, 0.62), 0)
    board_(p, 0.36, -0.22, 0.02, 0.85, 0.36, -0.4, 0.06, "primary", 1.1)
    board_(p, 0.05, -0.2, 0.05, 0.6, 0.1, 0.9, 0.0, "trim")
    bag(p, -0.1, 0.0, 0.2)
    p.solid((-0.6, -0.3, 0.36, 0.42, 0.6))


@fitting("junk.panels", (1.8, 0.7, 1.4), "Bent plates leaning on the wall", "junk")
def _(p):
    with p.pin(IRON):
        for i, (x, w, h, lean, slot, shade) in enumerate(((-0.45, 0.9, 1.3, 0.26, "primary", 0.9), (0.2, 1.0, 1.0, 0.36, "metal", 0.6), (0.55, 0.6, 1.2, 0.3, "trim", 0.8))):
            with p.at(x, -0.1 - i * 0.07, 0, 0.06 * (i - 1), -lean, 0.05 * (1 - i)):
                p.prism(slot, octagon(-w / 2, 0, w / 2, h, 0.08), -0.015, 0.015, "y", 0, 1, shade)
                p.prism(slot, octagon(-w / 2 + 0.08, 0.1, w / 2 - 0.08, h - 0.1, 0.05), -0.035, -0.015, "y", 0, 1, shade * 0.8, "1")
    board_(p, -0.3, -0.24, 0.01, 0.7, 0.2, 0.3, 0.03, "metal", 0.6, IRON)
    p.solid((-0.9, -0.2, 0.9, 0.34, 1.1))


@fitting("junk.lamps", (1.3, 0.7, 0.3), "Dead lamps, taken down and left", "junk")
def _(p):
    lamp_dead(p, 0.0, 0.08, 0.15)
    lamp_dead(p, 0.1, -0.12, -0.35, 0.05)
    lamp_dead(p, -0.2, 0.2, 0.05, 0.02)
    wire(p, [(-0.6, -0.2), (-0.3, -0.3), (0.1, -0.28), (0.4, 0.0), (0.6, -0.1)])
    p.solid()


@fitting("junk.cables", (1.4, 1.0, 0.25), "Cable ends in a tangle", "junk")
def _(p):
    r = Random("cables")
    for i in range(6):
        a = r.uniform(0, 6.2)
        pts = [(0.35 * cos(a + k * 1.25) * r.uniform(0.6, 1.5), 0.27 * sin(a + k * 1.25) * r.uniform(0.6, 1.4)) for k in range(6)]
        wire(p, pts, ("secondary", "accent", "primary")[i % 3], r.uniform(0.014, 0.028), 1.2)
    with p.pin(IRON):
        for z, rad in ((0.03, 0.26), (0.09, 0.25), (0.15, 0.24)):
            p.tube("secondary", [(0.3 + rad * cos(pi * k / 6), 0.1 + rad * sin(pi * k / 6), z) for k in range(12)], 0.03, 5, closed=True, shade=1.6)
    p.solid()


@fitting("junk.tyres", (1.4, 1.0, 0.75), "Loader wheels, worn out", "junk")
def _(p):
    tyre(p, -0.28, 0.08, 0, 0.36)
    tyre(p, -0.24, 0.05, 0.155, 0.34)
    tyre(p, -0.3, 0.1, 0.30, 0.35)
    tyre(p, 0.42, 0.02, 0.32, 0.36, 1.05, 0.5)
    p.solid((-0.66, -0.28, 0.7, 0.45, 0.5))


def scrap(p, seed, w, d, h, n):
    """A heap: plates, beams, pipe ends and a gear or two, the large ones low."""
    r = Random(seed)
    stain(p, "dark", blob(r, d * 0.62, 11, 0.3, w / d), shade=0.8)
    with p.pin(IRON):
        p.loft("secondary", [(0, blob(r, d * 0.44, 9, 0.3, w / d)), (h * 0.35, blob(r, d * 0.3, 9, 0.3, w / d)), (h * 0.62, blob(r, d * 0.12, 9, 0.3, w / d))], 0, 1, 1.5, (), "d")
        for i in range(n):
            t = (i / n) ** 0.7
            x, y, z = r.uniform(-w, w) * 0.42 * (1 - t), r.uniform(-d, d) * 0.40 * (1 - t), h * 0.72 * t * r.uniform(0.75, 1) + 0.03
            slot, shade = r.choice((("primary", 0.9), ("metal", 0.6), ("trim", 0.8), ("accent", 0.6), ("metal", 0.9)))
            k, turn, tilt, roll = i % 5, r.uniform(0, 6.2), r.uniform(-0.6, 0.6), r.uniform(-0.5, 0.5)
            # Nothing goes through the floor: half its length and half its width, as steep as they lie.
            half = ((0.42, 0.3), (0.55, 0.05), (0.45, 0.06), (0.42, 0.3), (0.2, 0.2))[k]
            z = max(z, half[0] * abs(sin(roll)) + half[1] * abs(sin(tilt)))
            with p.at(x, y, z, turn, tilt, roll):
                if k in (0, 3):
                    a, b = r.uniform(0.2, 0.42), r.uniform(0.14, 0.3)
                    p.prism(slot, octagon(-a, -b, a, b, 0.07), -0.012, 0.012, "z", 0, 1, shade)
                elif k == 1:
                    a = r.uniform(0.3, 0.55)
                    p.box(slot, (-a, a), (-0.045, 0.045), (-0.012, 0.012), 0, shade=shade)
                    p.box(slot, (-a, a), (-0.012, 0.012), (0.012, 0.09), 0, shade=shade)
                elif k == 2:
                    p.prism(slot, ring(0.055, 8), -r.uniform(0.2, 0.45), r.uniform(0.2, 0.4), "x", 0, shade=shade)
                else:
                    p.prism(slot, [((0.16 if j % 2 else 0.2) * cos(pi * j / 8), (0.16 if j % 2 else 0.2) * sin(pi * j / 8)) for j in range(16)], -0.03, 0.03, "z", 0, 1, shade)


@fitting("junk.scrap.s", (1.2, 0.9, 0.5), "Small scrap heap for a corner", "junk")
def _(p):
    scrap(p, "scrap-s", 1.2, 0.9, 0.5, 13)
    p.solid((-0.42, -0.3, 0.42, 0.3, 0.36))


@fitting("junk.scrap.l", (2.6, 1.6, 1.0), "Large scrap heap", "junk")
def _(p):
    scrap(p, "scrap-l", 2.6, 1.6, 1.0, 34)
    p.solid((-0.95, -0.55, 0.95, 0.55, 0.7))


@fitting("junk.leak", (1.8, 1.4, 0.02), "Puddle under something that leaks", "junk")
def _(p):
    r = Random("leak")
    stain(p, "secondary", blob(r, 0.68, 13, 0.32, 1.25), 0.003, 0.7)
    with p.pin(JUNK):
        p.flat("glass", blob(r, 0.48, 12, 0.3, 1.25), 0.03, 0.02, 0.006, "top", 0.7)
        p.flat("glass", blob(r, 0.12, 8), 0.74, -0.36, 0.006, "top", 0.7)
    p.solid()


@fitting("junk.soot", (2.0, 0.06, 1.8), "Soot and a burn on the wall, patched once", "junk")
def _(p):
    r = Random("soot")
    with p.pin(IRON):
        p.flat("dark", [(x * 0.9, 0.9 + z * 1.0) for x, z in blob(r, 0.8, 13, 0.35)], 0, 0.004, 0, shade=1.2)
        p.flat("secondary", [(x * 0.8, 0.8 + z * 0.9) for x, z in blob(r, 0.5, 11, 0.35)], 0, -0.001, 0, shade=0.5)
        with p.at(0.12, 0, 0.75, 0, 0, 0.12):
            p.prism("metal", octagon(-0.26, -0.2, 0.26, 0.2, 0.03), -0.02, 0.0, "y", 0, 1, 0.7)
    p.solid()


@fitting("junk.oil", (2.2, 1.6, 0.01), "Oil, and the boots that walked through it", "junk")
def _(p):
    r = Random("oil")
    stain(p, "dark", blob(r, 0.5, 12, 0.35, 1.2), 0.004, 1.4)
    with p.pin(IRON):
        for i in range(7):
            x, y = 0.45 + i * 0.09 - 0.1, -0.5 + i * 0.17
            s = 0.07 if i % 2 else -0.07
            with p.at(x + s, y, 0, -0.45):
                p.plate("dark", -0.042, -0.10, 0.042, 0.04, 0.005, 0.02, "top", 1.5)
                p.plate("dark", -0.036, 0.055, 0.036, 0.11, 0.005, 0.015, "top", 1.5)
    p.solid()


@fitting("junk.machine", (1.4, 1.0, 1.3), "A pump, half of it taken away", "junk")
def _(p):
    with p.pin(IRON):
        p.box("secondary", (-0.65, 0.65), (-0.42, 0.42), (0, 0.12), 0.02, shade=1.6)
        p.cbox("trim", (-0.55, 0.05), (-0.34, 0.36), (0.12, 1.05), 0.06, 0.02, 1, 0.8)
        p.box("dark", (-0.46, -0.06), (-0.36, -0.2), (0.26, 0.92), 0, shade=1.5)
        for i in range(3):
            p.tube(("accent", "primary", "metal")[i], fillet([(-0.38 + i * 0.12, -0.3, 0.8), (-0.36 + i * 0.12, -0.46, 0.6), (-0.3 + i * 0.17, -0.44, 0.13)], 0.08), 0.02, 5)
        with p.at(0.36, 0.02, 0.44, 0, 0, 0):
            p.prism("metal", ring(0.3, 14), -0.24, 0.24, "y", 0.015, 1, 0.6)
            p.prism("primary", ring(0.13, 10), -0.4, -0.22, "y", 0.01, 1, 0.9)
            for k in range(6):
                a = pi * k / 3
                p.prism("dark", ring(0.028, 6, 0, (0.21 * cos(a), 0.21 * sin(a))), -0.25, -0.235, "y", 0)
        p.box("secondary", (0.12, 0.6), (-0.2, 0.24), (0.12, 0.2), 0, shade=1.4)
        with p.at(0.02, -0.46, 0.0, 0.5, 0, 0):
            p.prism("trim", octagon(-0.24, 0, 0.24, 0.36, 0.04), -0.01, 0.01, "y", 0, 1, 0.9)
    p.solid((-0.62, -0.42, 0.66, 0.42, 1.0))


@fitting("junk.wood", (1.4, 0.7, 0.3), "Pallet slats and a torn sheet of packing", "junk")
def _(p):
    for i, (x, y, w, a) in enumerate(((0, 0.1, 1.2, 0.1), (0.1, -0.05, 1.0, -0.25), (-0.15, 0.0, 0.9, 0.5), (0.25, 0.15, 0.7, 0.9))):
        board_(p, x, y, 0.03 + i * 0.028, w, 0.12, a, 0.0, "primary" if i % 2 else "trim", 0.9)
    board_(p, -0.3, -0.12, 0.01, 0.5, 0.34, 0.3, 0.0, "primary", 1.2)
    p.solid()


# ---- sets ------------------------------------------------------------------------------------------------
@fitting("heap.wall.3", (3.2, 1.0, 0.9), "What gathers along a corridor wall in a year: sacks, a wheel, plates, cans", "junk")
def _(p):
    r = Random("wall3")
    stain(p, "dark", [(-1.6, -0.3), (-0.8, -0.48), (0.2, -0.36), (1.0, -0.5), (1.6, -0.2), (1.55, 0.4), (-1.55, 0.42)], shade=0.8)
    bag(p, -1.1, 0.1, 0.36)
    bag(p, -0.6, 0.18, 0.28, 1.0, "primary")
    tyre(p, 0.0, 0.18, 0.31, 0.34, 1.1, 0.3)
    with p.pin(IRON):
        with p.at(0.75, 0.22, 0, 0.05, -0.3, 0.04):
            p.prism("primary", octagon(-0.45, 0, 0.45, 0.85, 0.08), -0.015, 0.015, "y", 0, 1, 0.8)
        with p.at(1.15, 0.12, 0, -0.06, -0.4, -0.05):
            p.prism("metal", octagon(-0.32, 0, 0.32, 0.7, 0.05), -0.015, 0.015, "y", 0, 1, 0.6)
    tray(p, 0.55, -0.24, 0.5, r)
    can(p, -0.2, -0.28, 0.4)
    can(p, 0.1, -0.36, 2.0, "trim", True)
    can(p, 1.25, -0.26, 1.2, "metal")
    wire(p, [(-1.5, -0.2), (-1.1, -0.36), (-0.7, -0.2), (-0.35, -0.38)], "accent")
    p.solid((-1.45, -0.2, -0.3, 0.42, 0.5), (-0.3, -0.05, 1.45, 0.42, 0.6))


@fitting("heap.corner", (1.6, 1.6, 1.0), "A corner that became the bin; its walls are at +X and +Y", "junk")
def _(p):
    r = Random("corner")
    stain(p, "dark", [(-0.75, 0.78), (-0.7, 0.2), (-0.1, -0.1), (0.2, -0.7), (0.78, -0.72), (0.78, 0.78)], shade=0.8)
    bag(p, 0.36, 0.36, 0.40)
    bag(p, -0.22, 0.44, 0.30, 0.8, "primary")
    bag(p, 0.44, -0.2, 0.28, 1.4)
    board_(p, 0.1, 0.05, 0.02, 0.6, 0.4, 0.7, 0.1, "primary", 1.1)
    can(p, -0.2, -0.05, 0.3)
    can(p, 0.0, -0.3, 1.7, "metal", True)
    can(p, -0.5, 0.2, 2.4, "trim")
    lamp_dead(p, 0.0, 0.18, 0.75, 0.2)
    tray(p, 0.25, -0.5, 0.2, r)
    p.solid((-0.45, 0.15, 0.75, 0.75, 0.5), (0.15, -0.42, 0.75, 0.15, 0.4))


@fitting("scatter.a", (2.0, 1.4, 0.12), "Cans, a tray, cable ends and boot marks", "junk")
def _(p):
    r = Random("sc-a")
    for i in range(6):
        can(p, r.uniform(-0.9, 0.9), r.uniform(-0.6, 0.6), r.uniform(0, 6), ("accent", "metal", "trim")[i % 3], i % 2 == 0)
    tray(p, 0.3, 0.1, 0.8, r)
    wire(p, [(-0.8, 0.1), (-0.4, 0.35), (0.0, 0.2), (0.1, -0.2)], "primary")
    stain(p, "dark", blob(r, 0.35), 0.003, 1.3)
    p.solid()


@fitting("scatter.b", (2.0, 1.4, 0.1), "Paper, bolts, a rag and crumbs of rock", "junk")
def _(p):
    r = Random("sc-b")
    with p.pin(JUNK):
        for i in range(5):
            with p.at(r.uniform(-0.8, 0.8), r.uniform(-0.55, 0.55), 0, r.uniform(0, 6)):
                p.box("metal", (-0.1, 0.1), (-0.07, 0.07), (0, 0.006 + i * 0.0015), 0, skip="d", shade=1.5)
    with p.pin("den:rock"):
        for _ in range(9):
            q = r.uniform(0.03, 0.08)
            with p.at(r.uniform(-0.9, 0.9), r.uniform(-0.6, 0.6), 0, r.uniform(0, 6)):
                p.loft("primary", [(0, ring(q, 5)), (q * 0.9, ring(q * 0.5, 5, 0.5))], 0, 1, r.uniform(0.9, 1.5))
    with p.pin(CLOTH):
        with p.at(-0.3, 0.2):
            p.loft("accent", [(0, blob(r, 0.18, 9, 0.3, 1.4)), (0.03, ring(0.07, 9))], 0, 1, 1.0, (), "d")
    p.solid()


# ---- heaps that say what is next door ------------------------------------------------------------------------
@fitting("heap.packs", (3.0, 1.1, 1.3), "Empty packing by a shop: boxes in boxes, foam, straps", "junk")
def _(p):
    r = Random("packs")
    stain(p, "dark", [(-1.4, -0.45), (0.2, -0.54), (1.4, -0.4), (1.45, 0.5), (-1.45, 0.5)], shade=1.0)
    with p.pin(JUNK):
        for x, y, z, w, h, t, slot, k in ((-1.0, 0.15, 0, 0.7, 0.6, 0.12, "primary", 1.0), (-0.95, 0.18, 0.6, 0.55, 0.42, -0.25, "primary", 1.25), (-0.15, 0.2, 0, 0.62, 0.48, -0.1, "trim", 1.1), (0.55, 0.1, 0, 0.75, 0.36, 0.3, "primary", 0.8), (0.5, 0.2, 0.36, 0.5, 0.5, 0.1, "accent", 0.7), (1.15, 0.22, 0, 0.42, 0.7, -0.15, "primary", 1.1)):
            with p.at(x, y, z, t):
                p.box(slot, (-w / 2, w / 2), (-0.28, 0.28), (0, h), 0, shade=k, skip="d")
                p.plate("metal", -0.045, -0.28, 0.045, 0.28, h + 0.003, 0, "top", 1.2)
                if r.random() < 0.6:  # a flap that stands up
                    with p.at(0, -0.28, h, 0, -0.7):
                        p.box(slot, (-w / 2, w / 2), (-0.2, 0), (-0.008, 0.008), 0, shade=k * 1.2)
        for _ in range(9):
            with p.at(r.uniform(-1.3, 1.3), r.uniform(-0.5, -0.2), 0, r.uniform(0, 6)):
                p.box("metal", (-0.09, 0.09), (-0.05, 0.05), (0, r.uniform(0.03, 0.08)), 0, skip="d", shade=1.7)
    wire(p, [(-0.6, -0.35), (-0.2, -0.48), (0.3, -0.3), (0.7, -0.45), (1.2, -0.3)], "accent", 0.012, 0.9)
    p.solid((-1.4, -0.2, 1.4, 0.5, 0.7))


@fitting("heap.bottles", (2.6, 1.0, 1.0), "Empties by a bar: crates of bottles, and those that missed the crate", "junk")
def _(p):
    r = Random("bottles")

    def bottle(x, y, z, slot, lying=None):
        with p.at(x, y, z, lying or 0.0, 0.0, 1.5708 if lying is not None else 0.0), p.pin(JUNK if slot != "glass" else "den:green"):
            p.lathe("accent" if slot != "glass" else "primary", [(0.05, 0), (0.05, 0.17), (0.02, 0.23), (0.02, 0.3), (0, 0.3)], (0, 0), 7, shade=0.8 if slot != "glass" else 0.9)

    stain(p, "dark", [(-1.2, -0.42), (0.3, -0.5), (1.2, -0.38), (1.2, 0.45), (-1.2, 0.45)], shade=0.8)
    for x, z, t, slot in ((-0.75, 0, 0.08, "primary"), (-0.7, 0.36, -0.12, "trim"), (0.15, 0, -0.06, "trim")):
        with p.at(x, 0.12, z, t):
            with p.pin(JUNK):
                for a, b, c, d in ((-0.38, 0.38, -0.27, -0.24), (-0.38, 0.38, 0.24, 0.27), (-0.38, -0.35, -0.24, 0.24), (0.35, 0.38, -0.24, 0.24)):
                    p.box(slot, (a, b), (c, d), (0, 0.3), 0, shade=1.0, skip="d")
                p.plate("dark", -0.35, -0.24, 0.35, 0.24, 0.03, 0, "top", 1.5)
            if z or x > 0:
                for i in range(4):
                    for j in range(3):
                        if r.random() < 0.7:
                            bottle(-0.26 + i * 0.17, -0.15 + j * 0.15, 0.03, "glass" if r.random() < 0.6 else "")
    for x, y, a in ((0.75, -0.1, 0.4), (0.9, -0.3, 1.7), (-0.2, -0.38, 2.9), (0.55, 0.3, 5.0), (1.05, 0.1, 2.2)):
        bottle(x, y, 0.052, "glass" if x > 0.7 else "", a)
    bag(p, 0.98, 0.3, 0.26, 0.5)
    for x, y, t in ((0.35, -0.35, 1.0), (-0.55, -0.4, 0.2)):
        can(p, x, y, t, "accent", t > 0.5)
    p.solid((-1.15, -0.2, 0.55, 0.42, 0.6))


@fitting("heap.parts", (3.0, 1.2, 1.0), "Spares by a workshop: what came off ships and never went back on", "junk")
def _(p):
    r = Random("parts")
    stain(p, "dark", [(-1.4, -0.5), (0.0, -0.58), (1.4, -0.45), (1.4, 0.5), (-1.4, 0.5)], shade=0.7)
    with p.pin(IRON):
        # A bell of an engine on its side, gears, a bundle of pipe, a hatch.
        with p.at(-0.9, 0.05, 0.53, 0.5, 0.35):
            p.lathe("metal", [(0.42, -0.4), (0.3, -0.05), (0.16, 0.2), (0.2, 0.36), (0, 0.36)], (0, 0), 12, shade=0.8)
            p.lathe("dark", [(0, 0.0), (0.24, -0.1), (0.4, -0.4)], (0, 0), 12, shade=1.5)
        for x, y, z, k, tilt in ((0.0, 0.1, 0.02, 0.36, 0.0), (0.25, 0.25, 0.14, 0.26, 0.2)):
            with p.at(x, y, z, r.uniform(0, 1), tilt):
                p.prism("trim", ring(k, 10), 0, 0.12, "z", 0.01, 1, 0.8)
                p.cylinder("metal", (0, 0), k * 0.4, (0.12, 0.17), 8, 0, 0.9)
        for i in range(5):
            p.tube("trim" if i % 2 else "metal", [(0.5, -0.2 + i * 0.09, 0.05 + 0.03 * (i % 2)), (1.4, -0.32 + i * 0.13, 0.05 + 0.03 * (i % 2))], 0.04, 6, shade=0.8)
        with p.at(0.95, 0.42, 0.42, 0.1, 0.35):
            p.prism("primary", octagon(-0.42, -0.4, 0.42, 0.4, 0.12), -0.04, 0.04, "y", 0.012, 1, 0.8)
            p.prism("dark", octagon(-0.2, -0.12, 0.2, 0.18, 0.05), -0.05, -0.04, "y", 0, 1, 2)
        for _ in range(8):
            with p.at(r.uniform(-1.3, 1.3), r.uniform(-0.55, -0.25), 0, r.uniform(0, 6)):
                p.cylinder("metal", (0, 0), r.uniform(0.02, 0.05), (0, 0.04), 6, 0, 1.0)
    wire(p, [(-0.5, -0.3), (-0.1, -0.5), (0.2, -0.32), (0.45, -0.45)], "primary", 0.02, 0.9)
    p.solid((-1.35, -0.3, 1.35, 0.5, 0.6))


@fitting("junk.tracks", (4.0, 1.4, 0.01), "The way everybody walks: paint gone, boots and one trolley wheel in the dirt", "junk")
def _(p):
    r = Random("tracks")
    for k in range(9):  # boots, left and right
        x = -1.85 + k * 0.44
        for s, slot in ((-1, "metal"), (1, "metal")):
            y = s * 0.16 + r.uniform(-0.06, 0.06)
            stain(p, "dark", [(x - 0.13, y - 0.05), (x + 0.1, y - 0.06), (x + 0.15, y), (x + 0.1, y + 0.05), (x - 0.13, y + 0.045)], 0.011, 1.8 if k % 3 else 1.2)
    for y in (-0.5, 0.52):
        pts = [(-1.95 + 0.55 * i, y + r.uniform(-0.05, 0.05)) for i in range(8)]
        for a, b in zip(pts, pts[1:]):
            if r.random() < 0.8:
                stain(p, "dark", [(a[0], a[1] - 0.035), (b[0], b[1] - 0.03), (b[0], b[1] + 0.03), (a[0], a[1] + 0.035)], 0.010, 1.4)
    p.solid()


@fitting("junk.riser", (1.2, 0.5, 3.9), "Cables that somebody pulled later: out of a plate in the floor, up the wall, into a box", "junk")
def _(p):
    r = Random("riser")
    with p.pin(IRON):
        p.box("metal", (-0.62, 0.22), (-0.42, -0.2), (0, 0.05), 0.01, skip="d", shade=0.6)
        p.box("metal", (-0.34, 0.4), (-0.14, 0.02), (3.5, 3.85), 0.02, shade=0.7)
        for i, (slot, rad) in enumerate((("accent", 0.035), ("secondary", 0.05), ("primary", 0.03), ("secondary", 0.028))):
            x = -0.3 + i * 0.15
            p.tube(slot, fillet([(x - 0.15, -0.32, 0.03), (x - 0.05, -0.04, 0.25), (x + r.uniform(-0.06, 0.06), -0.03, 1.6), (x + r.uniform(-0.12, 0.12), -0.05, 2.9), (x + 0.1, -0.02, 3.8)], 0.12, steps=2), rad, 5, shade=1.3 if slot == "secondary" else 0.75)
        for z in (0.8, 1.9, 3.1):
            p.box("metal", (-0.42, 0.34), (-0.1, 0.02), (z - 0.03, z + 0.03), 0, shade=0.9)
        p.box("trim", (0.3, 0.58), (-0.16, 0.02), (1.2, 1.62), 0.02, shade=1.0)
        p.tube("accent", fillet([(0.44, -0.1, 1.2), (0.46, -0.14, 0.95), (0.2, -0.08, 0.8)], 0.08), 0.02, 5, shade=0.8)
    p.solid()
