"""Floors, walls, columns, doors, shop fronts, lift, stair and deck edge."""

from math import cos, pi, radians, sin
from random import Random

from mesh import Piece, fillet

H = 4.0  # clear room height
CUT = 1.1  # height of the low walls the game camera uses
T = 0.125  # half the wall thickness; every wall, door and window end is flat at this section
PIECES = {}


def piece(name, size, note="", tags=()):
    def wrap(fn):
        def make():
            p = Piece(name, size, note, tags)
            fn(p)
            return p

        PIECES[name] = make
        return fn

    return wrap


def both(p, w):
    """Yield the front and the back face of a wall of width w as the same local frame."""
    for side in (0, 1):
        with p.at(w if side else 0, 0, 0, pi if side else 0):
            yield side


# ---- walls -------------------------------------------------------------------------------------
# Two layers inside the 0.25 m wall: a graphite frame at 5 cm and bolted armour out to 12.5 cm.
GRAPHITE = 0.20  # shade of `metal` for frames and floor plates
STEEL = 0.42


def octagon(x0, z0, x1, z1, c):
    c0, c1, c2, c3 = c if isinstance(c, tuple) else (c, c, c, c)
    pts = [(x0 + c0, z0), (x1 - c1, z0), (x1, z0 + c1), (x1, z1 - c2), (x1 - c2, z1), (x0 + c3, z1), (x0, z1 - c3), (x0, z0 + c0)]
    return [q for i, q in enumerate(pts) if q != pts[i - 1]]


def armour(p, slot, x0, z0, x1, z1, cut=0.12, back=-0.05, front=-T, bevel=0.022, seg=2, shade=1.0):
    """A bolted plate with 45 degree corners on a face looking to -Y."""
    p.prism(slot, octagon(x0, z0, x1, z1, cut), front, back, "y", bevel, seg, shade, skip_ends="1")


def bolts(p, points, y=-T, r=0.02, slot="metal", shade=0.3):
    for x, z in points:
        p.cylinder_front(slot, x, z, r, y, 0.008, 6, shade)


def grille(p, x, z, w=0.42, n=4, y=-T):
    p.plate("dark", x, z, x + w, z + 0.075 * n + 0.05, y - 0.003, 0.03)
    for i in range(n):
        p.box("metal", (x + 0.03, x + w - 0.03), (y - 0.022, y - 0.002), (z + 0.035 + i * 0.075, z + 0.075 + i * 0.075), 0.006, skip="b", shade=0.35)


def core(p, x0, x1, top=H):
    p.box("metal", (x0, x1), (-0.05, 0.05), (0, top - 0.05), 0, skip="lrud", shade=GRAPHITE * 0.8)


def crown(p, x0, x1, top=H):
    """Finished wall top: a chamfered graphite cap with a dark inlay; seen all the time in the cutaway."""
    cap = [(-0.05, -0.56), (-0.09, -0.56), (-T, -0.50), (-T, -0.07), (-0.08, 0), (0.08, 0), (T, -0.07), (T, -0.50), (0.09, -0.56), (0.05, -0.56)]
    p.prism("secondary", [(y, top + z) for y, z in cap], x0, x1, "x", 0)
    p.box("metal", (x0 + 0.04, x1 - 0.04), (-0.05, 0.05), (top - 0.004, top + 0.012), 0.006, skip="d", shade=0.55)


def dado(p, x0, x1, top=1.0):
    """The dark, tough lower part: shared by the full and the cut wall."""
    p.box("dark", (x0, x1), (-0.11, -0.05), (0, 0.10), 0.0, skip="lrb")
    armour(p, "metal", x0 + 0.03, 0.12, x1 - 0.03, top, 0.10, shade=STEEL * 0.72)
    bolts(p, [(x0 + 0.17, 0.2), (x1 - 0.17, 0.2)], shade=0.7)


PANEL = -0.165  # face of the big armour plates: 11 cm proud of the frame, so their edges throw a shadow


def wall_face(p, x0, x1, detail=0, top=H):
    dado(p, x0, x1)
    p.box("accent", (x0, x1), (-0.088, -0.05), (1.05, 1.14), 0.01, skip="lrb")
    w, hi = x1 - x0, top - 0.62
    plate = lambda a, z0, b, z1, cut, shade=1.0: armour(p, "primary", a, z0, b, z1, cut, front=PANEL, bevel=0.034, shade=shade)
    if w < 1.5 or detail == 0:
        plate(x0 + 0.035, 1.19, x1 - 0.035, hi, 0.13)
    else:
        # A tall calm plate beside a narrow service plate with a handle and a vent.
        m = x0 + w * 0.68
        plate(x0 + 0.035, 1.19, m - 0.016, hi, (0.13, 0.05, 0.05, 0.13))
        plate(m + 0.016, 2.30, x1 - 0.035, hi, (0.05, 0.05, 0.13, 0.05))
        plate(m + 0.016, 1.19, x1 - 0.035, 2.268, (0.05, 0.13, 0.05, 0.05), 0.86)
        grille(p, m + 0.10, hi - 0.52, w * 0.32 - 0.22, 4, PANEL)
        p.box("dark", (m + 0.08, m + 0.13), (PANEL - 0.02, PANEL), (1.62, 1.84), 0.01, skip="b")
    bolts(p, [(x, z) for x in (x0 + 0.13, x1 - 0.13) for z in (1.42, hi - 0.22)], PANEL, 0.024, shade=0.4)


TALL = 5.0  # a far wall fills the whole deck pitch: room for a big code above the shelves

for n in (1, 2, 4):
    for kind, top, use in (("bay", H, "Full wall"), ("tall", TALL, "Full wall for far sides, one deck pitch high")):

        def _wall(p, n=n, top=top):
            core(p, 0, n, top)
            crown(p, 0, n, top)
            for side in both(p, n):
                wall_face(p, 0, n, 1 if n == 2 else 0, top)
                if n == 4:
                    for x in (1.36, 2.64):
                        p.box("dark", (x - 0.008, x + 0.008), (PANEL - 0.003, PANEL + 0.01), (1.25, top - 0.68), 0, skip="budlr")

        piece(f"wall.{kind}.{n}", (n, 0, top), use + ", both faces finished" + (": one wide calm plate for print" if n == 4 else ""))(_wall)

    def _low(p, n=n):
        core(p, 0, n, CUT)
        for side in both(p, n):
            dado(p, 0, n, 0.96)
        cap = [(-0.05, 0.98), (-T, 0.98), (-T, 1.05), (-0.08, CUT), (0.08, CUT), (T, 1.05), (T, 0.98), (0.05, 0.98)]
        p.prism("secondary", cap, 0, n, "x", 0)
        p.box("metal", (0.04, n - 0.04), (-0.05, 0.05), (CUT - 0.004, CUT + 0.012), 0.006, skip="d", shade=0.55)

    if n < 4:
        piece(f"wall.low.{n}", (n, 0, CUT), "Cut wall for the near side of the game camera")(_low)


for n in (2, 4):

    def _case(p, n=n):
        core(p, 0, n, TALL)
        crown(p, 0, n, TALL)
        for side in both(p, n):
            if side:
                wall_face(p, 0, n, 1 if n == 2 else 0, TALL)
                continue
            p.box("metal", (0, n), (-0.08, -0.05), (0, 2.62), 0, skip="lrb", shade=GRAPHITE)
            armour(p, "primary", 0.02, 2.72, n - 0.02, 4.36, 0.12, front=PANEL, bevel=0.034)
            bolts(p, [(x, z) for x in (0.14, n - 0.14) for z in (2.90, 4.18)], PANEL, 0.024, shade=0.4)

    piece(f"wall.case.{n}", (n, 0, TALL), "Tall wall bay: dark lower part for built-in cases, pale print band above")(_case)


@piece("wall.post.tall", (0, 0, TALL), "Closes corners and free ends of tall walls")
def _(p):
    p.box("secondary", (-0.18, 0.18), (-0.18, 0.18), (0, TALL + 0.012), 0.035, 2, skip="d")
    p.box("metal", (-0.195, 0.195), (-0.195, 0.195), (0, 0.24), 0.025, skip="d")


@piece("lamp.wall", (1, 0, 1), "Amber bar lamp for wall frames and case tops", ("light",))
def _(p):
    p.box("secondary", (0.1, 0.9), (-0.24, -0.10), (-0.05, 0.07), 0.025, 2, skip="b")
    p.box("emit_b", (0.15, 0.85), (-0.252, -0.2), (-0.03, 0.03), 0.01, skip="b")
    p.light(0.5, -0.4, -0.1, "emit_b", 9, 0.2)


@piece("pipe.wall.2", (2, 0, 4), "Pipe run with clamps under a wall top")
def _(p):
    p.tube("accent", [(0, -0.24, 3.68), (2, -0.24, 3.68)], 0.075, 10, caps=False)
    p.tube("metal", [(0, -0.20, 3.50), (2, -0.20, 3.50)], 0.035, 8, caps=False, shade=0.5)
    for x in (0.35, 1.65):
        p.tube("dark", [(x - 0.05, -0.24, 3.68), (x + 0.05, -0.24, 3.68)], 0.092, 10)
        p.box("metal", (x - 0.05, x + 0.05), (-0.24, -0.1), (3.44, 3.76), 0.015, skip="b", shade=0.4)


@piece("pipe.drop", (0, 0, 4), "Pipe end: elbow and drop with a valve")
def _(p):
    path = fillet([(-0.01, -0.24, 3.68), (0.28, -0.24, 3.68), (0.28, -0.24, 0.0)], 0.2, steps=5)
    p.tube("accent", path, 0.075, 10)
    for z in (3.2, 1.9, 0.5):
        p.tube("dark", [(0.28, -0.24, z - 0.05), (0.28, -0.24, z + 0.05)], 0.095, 10)
        p.box("metal", (0.24, 0.32), (-0.24, -0.1), (z - 0.04, z + 0.04), 0.01, skip="b", shade=0.4)
    p.tube("metal", [(0.28, -0.36, 1.30), (0.28, -0.39, 1.30)], 0.13, 12, shade=0.6)
    p.tube("metal", [(0.28, -0.30, 1.30), (0.28, -0.38, 1.30)], 0.03, 6)


def rib_outline(set_back=0.0):
    s = set_back
    return [
        (0.05, 0.0), (-0.58 + s, 0.0), (-0.58 + s, 0.70), (-0.40 + s, 1.02), (-0.36 + s, 2.82),
        (-0.60 + s, 3.30), (-0.60 + s, 3.86), (-0.46 + s, H), (0.05, H),
    ]


def rib(p, top):
    """Two armoured ribs with a recessed light channel between them."""
    full = top >= H
    clip = lambda pts: pts if full else [q for q in pts if q[1] < top] + [(-0.40 - (-0.58 - pts[1][0]) * 1.0, top), (0.05, top)]
    for x0, x1 in ((0.10, 0.39), (0.61, 0.90)):
        if full:
            p.prism("metal", [(0.05, 0), (-0.56, 0), (-0.56, 0.70), (-0.40, 0.98), (0.05, 0.98)], x0, x1, "x", 0.035, 2, STEEL * 0.72)
            p.prism("primary", [(0.05, 1.02), (-0.41, 1.02), (-0.37, 2.84), (0.05, 2.84)], x0, x1, "x", 0.04, 2)
            p.prism("secondary", [(0.05, 2.88), (-0.37, 2.88), (-0.61, 3.34), (-0.61, 3.86), (-0.47, H), (0.05, H)], x0, x1, "x", 0.04, 2)
        else:
            p.prism("metal", [(0.05, 0), (-0.56, 0), (-0.56, 0.70), (-0.42, 0.98), (0.05, 0.98)], x0, x1, "x", 0.035, 2, STEEL * 0.72)


@piece("column.rib.1", (1, 1, 4), "Rib column: armoured ribs, light channel and the faction collar", ("light",))
def _(p):
    core(p, 0, 1)
    crown(p, 0, 1)
    with p.at(1, 0, 0, pi):
        wall_face(p, 0, 1)
    rib(p, H)
    p.prism("metal", rib_outline(0.10), 0.37, 0.63, "x", 0, skip_ends="01", shade=GRAPHITE * 0.7)
    for z0, z1 in ((1.36, 1.98), (2.12, 2.74)):
        lean = lambda z: -0.315 + (z - 1.06) * 0.0247
        p.prism("emit_b", [(lean(z0) + 0.02, z0), (lean(z0) - 0.03, z0), (lean(z1) - 0.03, z1), (lean(z1) + 0.02, z1)], 0.445, 0.555, "x", 0.01)
    p.prism("emit_a", [(-0.27, 2.86), (-0.30, 2.86), (-0.48, 3.22), (-0.45, 3.22)], 0.47, 0.53, "x", 0)
    p.box("accent", (0.08, 0.92), (-0.445, -0.1), (1.04, 1.20), 0.025, 2, skip="b")
    p.box("dark", (0.06, 0.94), (-0.60, 0.0), (0, 0.10), 0.02, skip="bd")
    p.box("metal", (0.18, 0.82), (-0.40, 0.03), (H - 0.004, H + 0.014), 0.01, skip="d", shade=0.55)
    p.box("emit_b", (0.42, 0.58), (-0.50, -0.46), (0.28, 0.40), 0.01, skip="b")
    p.light(0.5, -0.6, 2.05, "emit_b", 14, 0.25)


@piece("column.low.1", (1, 1, CUT), "Cut rib column")
def _(p):
    core(p, 0, 1, CUT)
    with p.at(1, 0, 0, pi):
        dado(p, 0, 1, 0.96)
    rib(p, 1.0)
    p.box("metal", (0.37, 0.63), (-0.44, 0.0), (0, 0.98), 0, skip="bdlr", shade=GRAPHITE * 0.7)
    p.box("dark", (0.06, 0.94), (-0.60, 0.0), (0, 0.10), 0.02, skip="bd")
    p.prism("secondary", [(0, -T), (0.08, -T), (0.08, -0.46), (0.92, -0.46), (0.92, -T), (1, -T), (1, T), (0, T)], 0.98, CUT, "z", 0.02, 1)
    p.box("metal", (0.2, 0.8), (-0.36, 0.05), (CUT - 0.004, CUT + 0.012), 0.006, skip="d", shade=0.55)


@piece("window.rib.2", (2, 2, 4), "Tall window leaning out over space between ribs, with a lamp-lit handrail", ("light",))
def _(p):
    # The sill and the head stay on the wall line, so it joins any wall; the glass leans out behind it.
    core(p, 0, 2, 0.9)
    crown(p, 0, 2)
    dado(p, 0, 2, 0.86)
    p.box("metal", (0, 2), (-0.12, 0.95), (0.86, 0.96), 0.03, 2, skip="lr", shade=STEEL * 0.8)
    p.box("metal", (0, 2), (-0.05, 0.20), (3.30, 3.50), 0.02, skip="lr", shade=GRAPHITE)
    p.face("glass", [(0.16, 0.90, 0.96), (1.84, 0.90, 0.96), (1.84, 0.14, 3.34), (0.16, 0.14, 3.34)])
    rib = [(-0.16, 0.0), (-0.16, 0.92), (0.72, 0.98), (0.0, 3.30), (-0.16, 3.40), (-0.16, 3.96), (0.12, 3.96), (0.30, 3.40), (1.04, 0.98), (1.04, 0.80), (0.10, 0.80), (0.10, 0)]
    for x0, x1 in ((0.0, 0.17), (1.83, 2.0)):
        p.prism("secondary", rib, x0, x1, "x", 0.03, 2)
        for t0, t1 in ((0.16, 0.42), (0.58, 0.84)):
            at = lambda t: (0.70 - 0.72 * t, 1.0 + 2.30 * t)
            (y0, z0), (y1, z1) = at(t0), at(t1)
            p.prism("emit_b", [(y0, z0), (y0 - 0.03, z0), (y1 - 0.03, z1), (y1, z1)], x0 + 0.055, x1 - 0.055, "x", 0)
    p.tube("metal", [(0, -0.42, 1.08), (2, -0.42, 1.08)], 0.045, 8, caps=False, shade=0.6)
    for x in (0.3, 1.7):
        p.tube("metal", [(x, -0.42, 1.08), (x, -0.42, 0.55), (x, -0.12, 0.40)], 0.03, 6, shade=0.6)
    bar_lamp(p, 0.45, 1.55, 0.52, -0.125)
    p.light(1, -0.5, 0.6, "emit_b", 10, 0.3)


@piece("wall.over.1", (1, 0, 1), "Panel over a one-cell door in a tall wall")
def _(p):
    p.box("metal", (0, 1), (-0.05, 0.05), (3.9, TALL - 0.05), 0, skip="lrud", shade=GRAPHITE * 0.8)
    crown(p, 0, 1, TALL)
    for side in both(p, 1):
        armour(p, "primary", 0.035, 4.03, 0.965, 4.38, 0.06, front=PANEL, bevel=0.03)


@piece("wall.post", (0, 0, 4), "Closes corners and free wall ends; also takes the wing joint")
def _(p):
    p.box("secondary", (-0.18, 0.18), (-0.18, 0.18), (0, H + 0.012), 0.035, 2, skip="d")
    p.box("metal", (-0.195, 0.195), (-0.195, 0.195), (0, 0.24), 0.025, skip="d")


@piece("wall.post.low", (0, 0, CUT), "Cut post")
def _(p):
    p.box("secondary", (-0.15, 0.15), (-0.15, 0.15), (0, CUT + 0.012), 0.035, 2, skip="d")


@piece("bracket.sign.6", (1, 6, 1), "Slim wall bracket that carries a sign over the street")
def _(p):
    arm = [(0, 3.36), (0, 3.98), (-6.1, 3.98), (-6.2, 3.92), (-6.2, 3.86), (-1.0, 3.80)]
    p.prism("metal", arm, 0.43, 0.57, "x", 0.02, 1, STEEL)
    for y in (-0.9, -3.4):
        p.box("secondary", (0.40, 0.60), (y - 0.08, y + 0.08), (3.74, 4.005), 0.02)
    p.box("metal", (-0.75, 1.75), (-6.26, -6.12), (3.84, 3.98), 0.03, 2, shade=STEEL)
    p.box("accent", (0.40, 0.60), (-6.30, -6.08), (3.81, 4.01), 0.025)


# ---- floors ------------------------------------------------------------------------------------
def tiles(p, w, d, size, slot="metal", shades=(GRAPHITE,), gap=0.010, bolt=True):
    p.box("dark", (0, w), (0, d), (-0.12, -0.03), 0, skip="dlrfb")
    k = 0
    for i in range(round(w / size)):
        for j in range(round(d / size)):
            x, y, t = i * size, j * size, shades[k % len(shades)]
            p.box(slot, (x + gap, x + size - gap), (y + gap, y + size - gap), (-0.05, 0), 0.014, skip="d", shade=t)
            if bolt:
                for a, b in ((0.13, 0.13), (size - 0.13, 0.13), (size - 0.13, size - 0.13), (0.13, size - 0.13)):
                    ring = [(x + a + 0.026 * cos(pi * q / 3), y + b + 0.026 * sin(pi * q / 3)) for q in range(6)]
                    p.flat("dark", ring, 0, 0, 0.002, "top")
            k += 1


G = 0.46  # floor plates: a step lighter than the frames so that print and people read


@piece("floor.street.4", (4, 4, 0), "Graphite deck, four 2 m plates")
def _(p):
    tiles(p, 4, 4, 2, shades=(G, G * 0.92, G * 0.95, G * 1.05))


@piece("floor.street.4b", (4, 4, 0), "Graphite deck with a service hatch and a cable cover")
def _(p):
    tiles(p, 4, 4, 2, shades=(G * 1.04, G * 0.94, G, G * 0.91))
    p.plate("dark", 0.5, 0.5, 1.5, 1.5, 0.003, 0.14, "top")
    p.plate("metal", 0.53, 0.53, 1.47, 1.47, 0.006, 0.12, "top", G * 1.25)
    for x in (0.66, 1.24):
        p.plate("dark", x, 0.90, x + 0.10, 1.10, 0.009, 0.03, "top")
    p.box("metal", (2.7, 3.3), (0.02, 1.98), (-0.01, 0.006), 0.004, skip="d", shade=G * 1.08)


@piece("floor.street.2", (2, 2, 0), "Graphite deck filler")
def _(p):
    tiles(p, 2, 2, 2)


@piece("floor.street.2d", (2, 2, 0), "Graphite deck filler, darker plate")
def _(p):
    tiles(p, 2, 2, 2, shades=(G * 0.93,))


@piece("floor.street.2h", (2, 1, 0), "Graphite deck, half plate beside a grate")
def _(p):
    p.box("dark", (0, 2), (0, 1), (-0.12, -0.03), 0, skip="dlrfb")
    p.box("metal", (0.01, 1.99), (0.01, 0.99), (-0.05, 0), 0.014, skip="d", shade=G * 0.95)


@piece("floor.field.4", (4, 4, 0), "One dark plate field for a big code")
def _(p):
    p.box("dark", (0, 4), (0, 4), (-0.12, -0.03), 0, skip="dlrfb")
    p.box("metal", (0.01, 3.99), (0.01, 3.99), (-0.05, 0), 0.014, skip="d", shade=G * 0.42)
    for x, y in ((0.16, 0.16), (3.84, 0.16), (3.84, 3.84), (0.16, 3.84)):
        p.flat("metal", [(x + 0.03 * cos(pi * q / 3), y + 0.03 * sin(pi * q / 3)) for q in range(6)], 0, 0, 0.002, "top", 0.6)


def bars(p, x0, x1, y0, y1, pitch=0.105, along="y"):
    n = int((x1 - x0) / pitch)
    step = (x1 - x0) / n
    for i in range(n):
        x = x0 + (i + 0.5) * step
        p.box("metal", (x - step * 0.29, x + step * 0.29), (y0, y1), (-0.07, -0.012), 0, skip="dfb", shade=0.30)


@piece("floor.grate.2", (2, 1, 0), "Recessed steel grate")
def _(p):
    p.box("dark", (0, 2), (0, 1), (-0.16, -0.12), 0, skip="dlrfb")
    for x, y in (((0, 2), (0, 0.08)), ((0, 2), (0.92, 1)), ((0, 0.08), (0.08, 0.92)), ((1.92, 2), (0.08, 0.92)), ((0.96, 1.04), (0.08, 0.92))):
        p.box("metal", x, y, (-0.12, 0), 0.008, skip="d", shade=G * 1.3)
    bars(p, 0.08, 0.96, 0.08, 0.92)
    bars(p, 1.04, 1.92, 0.08, 0.92)


@piece("floor.edge.2", (2, 1, 0), "Edge band: drain channel at the wall, steel kerb and the light line", ("light",))
def _(p):
    p.box("dark", (0, 2), (-1, 0), (-0.14, -0.10), 0, skip="dlrfb")
    p.box("metal", (0, 2), (-0.707, -0.50), (-0.05, 0.0), 0.010, skip="dlr", shade=G * 0.8)
    p.box("metal", (0, 2), (-0.16, 0.0), (-0.05, 0.0), 0.010, skip="dlr", shade=G * 0.8)
    bars(p, 0, 2, -0.50, -0.16, 0.10)
    p.box("emit_a", (0, 2), (-0.752, -0.717), (-0.04, -0.006), 0, skip="dlr")
    p.box("metal", (0, 2), (-0.998, -0.762), (-0.05, 0.0), 0.010, skip="dlr", shade=G)


for n in (1, 2):
    piece(f"floor.shop.{n}", (n, n, 0), "Shop floor, 1 m tiles in the shop's own colours")(
        lambda p, n=n: tiles(p, n, n, 1, "secondary", (1.0, 0.80, 0.86, 1.0), gap=0.007, bolt=False)
    )


# Safety marks are printed in the fixed safety paint: accent = yellow.
Z = 0.005


LINE = 0.075  # half width of a walkway line


def worn(p, x0, x1, y0, y1, seed, lo=None, hi=None):
    """A painted bar in long strokes with a few hairline chips; same outline every time."""
    rnd = Random(seed)
    x = x0
    while x < x1 - 1e-6:
        e = min(x1, x + rnd.uniform(0.35, 0.8))
        gap = 0.012 if e < x1 and rnd.random() < 0.45 else 0.0
        p.flat("accent", [(x, y0), (e - gap, y0), (e - gap, y1), (x, y1)], 0, 0, Z, "top", rnd.uniform(0.86, 1.0))
        x = e


@piece("mark.line.1", (1, 1, 0), "Walkway edge line, one cell; runs along the cell's south edge")
def _(p):
    worn(p, 0, 1, -LINE, LINE, 1)


@piece("mark.line.4", (4, 1, 0), "Walkway edge line, four cells")
def _(p):
    worn(p, 0, 4, -LINE, LINE, 2)


@piece("mark.line.45", (2, 2, 0), "Walkway edge line, 45 degree step over two cells")
def _(p):
    k = LINE * (2 ** 0.5 - 1)
    p.flat("accent", [(0, -LINE), (k, -LINE), (2, 2 - LINE - k), (2, 2 + LINE), (2 - k, 2 + LINE), (0, LINE + k)], 0, 0, Z, "top")


@piece("mark.ring.4", (5, 5, 0), "Quarter of a broken yellow circle round a planter")
def _(p):
    for i in range(6):
        p.flat("accent", sector(4.24, 4.38, radians(15 * i + 1.2), radians(15 * i + 13.8), 4), 0, 0, Z, "top")


def hazard(p, x0, x1, y0, y1, left=0.0, right=0.0):
    """Hazard band with optional 45 degree mitres; stripes lean with the direction of travel."""
    h = y1 - y0
    edge = lambda y: (x0 + left * (y - y0), x1 - right * (y - y0))
    lines = [(y0, y0 + h * 0.12), (y1 - h * 0.12, y1)]
    for a, b in lines:
        (l0, r0), (l1, r1) = edge(a), edge(b)
        p.flat("accent", [(l0, a), (r0, a), (r1, b), (l1, b)], 0, 0, Z, "top")
    a, b = y0 + h * 0.24, y1 - h * 0.24
    pitch, x = 0.25, x0 - 0.25
    while x < x1:
        q = [(x, a), (x + pitch * 0.5, a), (x + pitch * 0.5 + (b - a), b), (x + (b - a), b)]
        # Clip to the mitred ends.
        lo, hi = max(edge(a)[0], edge(b)[0]), min(edge(a)[1], edge(b)[1])
        if min(v[0] for v in q) >= lo - 0.02 and max(v[0] for v in q) <= hi + 0.02:
            p.flat("accent", q, 0, 0, Z, "top")
        x += pitch


BAND = 0.26

for n in (1, 2, 4):
    piece(f"mark.hazard.{n}", (n, 1, 0), "Keep-clear band along the south edge of a cell")(
        lambda p, n=n: hazard(p, 0, n, 0, BAND)
    )


@piece("mark.hazard.corner", (1, 1, 0), "Mitred keep-clear corner: outside at the south-west")
def _(p):
    hazard(p, 0, 1, 0, BAND, left=1.0)
    with p.at(0, 1, 0, -pi / 2):
        hazard(p, 0, 1, 0, BAND, right=1.0)


def sector(r0, r1, a0, a1, n):
    return [(r1 * cos(a0 + (a1 - a0) * i / n), r1 * sin(a0 + (a1 - a0) * i / n)) for i in range(n + 1)] + [
        (r0 * cos(a1 - (a1 - a0) * i / n), r0 * sin(a1 - (a1 - a0) * i / n)) for i in range(n + 1)
    ]


@piece("floor.ring.6", (6, 6, 0), "Quarter of the Atrium ring: paving, light line and square corner", ("light",))
def _(p):
    p.box("dark", (0, 6), (0, 6), (-0.12, -0.03), 0, skip="dlrfb")
    for i in range(3):
        a0, a1 = radians(30 * i + 0.17), radians(30 * i + 29.83)
        p.prism("metal", sector(2.6, 4.62, a0, a1, 6), -0.05, 0, "z", 0.012, skip_ends="0", shade=G * (0.95, 1.05, 0.92)[i])
        p.prism("metal", sector(4.65, 5.62, a0, a1, 6), -0.05, 0, "z", 0.012, skip_ends="0", shade=G * 0.62)
        for k in range(3):
            am = radians(30 * i + 5 + 10 * k)
            for r in (4.78, 5.50):
                x, y = r * cos(am), r * sin(am)
                p.flat("dark", [(x + 0.026 * cos(pi * q / 3), y + 0.026 * sin(pi * q / 3)) for q in range(6)], 0, 0, 0.002, "top")
    n = 18
    for r0, r1, slot, top in ((5.65, 5.69, "emit_a", -0.004), (5.72, 5.97, "secondary", 0.0)):
        p.prism(slot, sector(r0, r1, 0, pi / 2, n), -0.05, top, "z", 0, skip_ends="0")
    # Square corner outside the ring, cut in two so each half stays a clean polygon.
    for lo, hi, corner in ((0, pi / 4, [(6, 6), (6, 0)]), (pi / 4, pi / 2, [(0, 6), (6, 6)])):
        arc = [(6 * cos(lo + (hi - lo) * i / 9), 6 * sin(lo + (hi - lo) * i / 9)) for i in range(10)]
        p.flat("metal", arc + corner[:1] if lo == 0 else arc + corner[1:], 0, 0, 0, "top", G)


@piece("deck.edge.4", (4, 0, 1), "Cut face of the deck: the service floor with pipes and cable trays")
def _(p):
    p.box("secondary", (0, 4), (-0.16, 0.0), (-0.22, 0.0), 0.03, 2, skip="lrb")
    p.box("dark", (0, 4), (0.05, 0.1), (-1.0, -0.2), 0, skip="lrbud")
    p.box("secondary", (0, 4), (-0.16, 0.0), (-1.02, -0.86), 0.03, 2, skip="lrb")
    for x in (0.0, 2.0):
        p.box("secondary", (x + 0.02, x + 0.24), (-0.12, 0.05), (-0.9, -0.18), 0.03, skip="bud")
    for i, (slot, r) in enumerate((("metal", 0.07), ("accent", 0.05), ("trim", 0.06), ("metal", 0.045))):
        p.tube(slot, [(0, -0.03, -0.32 - i * 0.15), (4, -0.03, -0.32 - i * 0.15)], r, 8, caps=False)


# ---- doors -------------------------------------------------------------------------------------
def leaf_solid(p, w, h, seam):
    """One sliding leaf; origin at its free lower corner, `seam` is +1 when the seal is on the right."""
    p.box("primary", (0, w), (-0.05, 0.05), (0.02, h), 0.03, 2)
    for s in (0, 1):
        with p.at(w if s else 0, 0, 0, pi if s else 0):
            p.box("trim", (0.1, w - 0.1), (-0.066, -0.045), (0.12, 0.62), 0.015, skip="b")
            p.box("accent", (0.0, w), (-0.062, -0.045), (0.98, 1.16), 0.01, skip="blr")
            p.box("dark", (w / 2 - 0.17, w / 2 + 0.17), (-0.066, -0.045), (1.5, 2.45), 0.03, skip="b")
            p.plate("glass", w / 2 - 0.13, 1.54, w / 2 + 0.13, 2.41, -0.069, 0.04)
            p.box("emit_a", (w / 2 - 0.13, w / 2 + 0.13), (-0.074, -0.06), (1.44, 1.475), 0, skip="b")
    x = w if seam > 0 else 0
    p.box("dark", (x - 0.02, x + 0.02), (-0.04, 0.04), (0.02, h), 0)


@piece("leaf.slide.r", (1, 0, 3), "Sliding leaf, seal on the right")
def _(p):
    leaf_solid(p, 0.72, 2.9, 1)


@piece("leaf.slide.l", (1, 0, 3), "Sliding leaf, seal on the left")
def _(p):
    leaf_solid(p, 0.72, 2.9, -1)


def arch(p, slot, w, out, post, head, top, y, cut, bevel=0.035, shade=1.0):
    """Portal frame with 45 degree inner corners, in two mirrored halves. `out` is the outer edge."""
    half = [(out, 0), (post, 0), (post, head - cut), (post + cut, head), (w / 2, head), (w / 2, top), (out, top)]
    p.prism(slot, half, y[0], y[1], "y", bevel, 2, shade)
    p.prism(slot, [(w - x, z) for x, z in half], y[0], y[1], "y", bevel, 2, shade)


def jamb_lamp(p, x, y, z0, z1, side):
    """Warm upright lamp in a dark housing; side -1 faces the street."""
    a, b = sorted((y, y + side * 0.02))
    p.box("dark", (x - 0.065, x + 0.065), (a, b), (z0 - 0.06, z1 + 0.06), 0.008, skip="b" if side < 0 else "f")
    a, b = sorted((y + side * 0.015, y + side * 0.04))
    with p.signal():
        p.box("emit_b", (x - 0.03, x + 0.03), (a, b), (z0, z1), 0.008)


def bar_lamp(p, a, b, z, y, h=0.075, side=-1):
    """The station's signature: a short framed amber bar on an edge."""
    y0, y1 = sorted((y, y + side * 0.05))
    p.box("metal", (a - 0.05, b + 0.05), (y0, y1), (z - h / 2 - 0.035, z + h / 2 + 0.035), 0.014, skip="b" if side < 0 else "f", shade=GRAPHITE * 0.9)
    y0, y1 = sorted((y + side * 0.03, y + side * 0.062))
    p.box("emit_b", (a, b), (y0, y1), (z - h / 2, z + h / 2), 0.010, skip="b" if side < 0 else "f")


def threshold(p, x0, x1, d):
    p.box("metal", (x0, x1), (-d, d), (0, 0.018), 0.008, skip="d", shade=STEEL)
    p.box("dark", (x0, x1), (-0.02, 0.02), (0.016, 0.022), 0, skip="d")


@piece("door.slide.2", (2, 0, 4), "Chamfered portal for a sliding double door", ("light",))
def _(p):
    arch(p, "metal", 2, 0.0, 0.28, 2.96, 3.10, (-0.27, 0.27), 0.22, shade=GRAPHITE * 1.3)
    for s in (0, 1):
        with p.at(2 if s else 0, 0, 0, pi if s else 0):
            for x0, x1 in ((0.0, 0.2), (1.8, 2.0)):
                armour(p, "primary", x0 + 0.005, 1.19, x1 - 0.005, 2.86, 0.05, -0.2, -0.31, 0.025)
                armour(p, "metal", x0 + 0.005, 0.10, x1 - 0.005, 1.02, 0.05, -0.2, -0.31, 0.025, shade=STEEL * 0.72)
                p.box("accent", (x0, x1), (-0.295, -0.2), (1.05, 1.15), 0.01, skip="b")
            jamb_lamp(p, 0.245, -0.27, 1.25, 2.1, -1)
            jamb_lamp(p, 1.755, -0.27, 1.25, 2.1, -1)
            p.box("emit_b", (0.62, 1.38), (-0.285, -0.2), (3.015, 3.06), 0.008, skip="b")
    p.prism("secondary", octagon(0, 3.10, 2, H, (0.05, 0.05, 0.2, 0.2)), -0.33, 0.33, "y", 0.045, 2)
    p.box("metal", (0.25, 1.75), (-0.2, 0.2), (H - 0.004, H + 0.012), 0.006, skip="d", shade=0.55)
    p.socket("sign.header", 1, -0.335, 3.55, [1.8, 0.7])
    threshold(p, 0.28, 1.72, 0.25)
    p.light(1, -0.55, 2.9, "emit_b", 16, 0.3)


@piece("door.slide.1", (1, 0, 4), "Staff door: one cell")
def _(p):
    arch(p, "metal", 1, 0.0, 0.14, 2.96, 3.10, (-0.2, 0.2), 0.12, shade=GRAPHITE * 1.3)
    p.prism("secondary", octagon(0, 3.10, 1, H, (0.03, 0.03, 0.12, 0.12)), -0.22, 0.22, "y", 0.035, 2)
    p.box("emit_b", (0.3, 0.7), (-0.215, -0.15), (3.015, 3.06), 0.008, skip="b")
    threshold(p, 0.14, 0.86, 0.2)


@piece("portal.shop.4", (4, 1, 4), "Heavy shop portal: 2 m door, sign header, warm light bar and jamb lamps", ("light",))
def _(p):
    # Body, then the chamfered steel arch, then bolted pale armour on the shoulders.
    for x0, x1 in ((0.0, 0.95), (3.05, 4.0)):
        p.box("metal", (x0, x1), (-0.46, 0.30), (0, 3.02), 0.03, 2, skip="d", shade=GRAPHITE)
    arch(p, "metal", 4, 0.70, 1.0, 2.88, 3.04, (-0.60, 0.36), 0.34, 0.04, GRAPHITE * 1.5)
    for m in (0, 1):
        X = (lambda a, b: (4 - b, 4 - a)) if m else (lambda a, b: (a, b))
        cut = (0.12, 0.04, 0.04, 0.12) if not m else (0.04, 0.12, 0.12, 0.04)
        a, b = X(0.04, 0.66)
        armour(p, "primary", a, 1.52, b, 2.94, cut, -0.44, -0.56, 0.035)
        armour(p, "metal", a, 0.12, b, 1.36, cut, -0.44, -0.56, 0.035, shade=STEEL * 0.72)
        a, b = X(0.04, 0.68)
        p.box("accent", (a, b), (-0.52, -0.44), (1.39, 1.49), 0.012, skip="b")
        jamb_lamp(p, X(0.85, 0.85)[0], -0.60, 0.62, 2.05, -1)
        bolts(p, [(X(0.2, 0.2)[0], 1.70), (X(0.2, 0.2)[0], 2.76), (X(0.2, 0.2)[0], 0.3)], -0.56, 0.022, shade=0.5)
        grille(p, X(0.2, 0.55)[0], 0.52, 0.35, 4, -0.56)
    p.box("dark", (1.30, 2.70), (-0.63, -0.55), (2.915, 3.01), 0.02, skip="b")
    p.box("emit_b", (1.36, 2.64), (-0.645, -0.60), (2.93, 2.995), 0.01, skip="b")
    p.box("emit_b", (1.4, 2.6), (-0.3, 0.1), (2.865, 2.885), 0, skip="u")
    for m in (0, 1):
        # Amber bar on each 45 degree corner of the arch.
        q = [(1.05, 2.60), (1.26, 2.81), (1.21, 2.86), (1.00, 2.65)]
        q = [(4 - x, z) for x, z in q][::-1] if m else q
        p.prism("emit_b", q, -0.625, -0.59, "y", 0.008)
    # Header: a deep chamfered box with a recessed black face for neon.
    p.prism("secondary", octagon(0.0, 3.02, 4.0, H + 0.12, (0.10, 0.10, 0.26, 0.26)), -0.72, 0.32, "y", 0.05, 2)
    p.prism("metal", octagon(0.10, 3.09, 3.90, H + 0.05, (0.08, 0.08, 0.22, 0.22)), -0.745, -0.70, "y", 0.012, 1, STEEL, skip_ends="1")
    p.prism("dark", octagon(0.14, 3.13, 3.86, H + 0.01, (0.06, 0.06, 0.20, 0.20)), -0.752, -0.74, "y", 0, skip_ends="1")
    for x in (0.55, 3.0):
        p.box("metal", (x, x + 0.45), (-0.5, 0.1), (H + 0.11, H + 0.135), 0.01, skip="d", shade=STEEL)
    threshold(p, 1.0, 3.0, 0.4)
    p.light(2, -0.9, 2.7, "emit_b", 40, 0.35)
    p.socket("sign.neon", 2, -0.86, 3.57, [3.6, 0.8])
    p.light(2, 0.1, 2.6, "emit_b", 16, 0.35)


@piece("leaf.glass", (1, 0, 3), "Glass sliding leaf")
def _(p):
    p.box("metal", (0, 0.86), (-0.03, 0.03), (0.02, 0.16), 0.012)
    p.box("metal", (0, 0.86), (-0.03, 0.03), (2.78, 2.88), 0.012)
    for x in (0, 0.80):
        p.box("metal", (x, x + 0.06), (-0.03, 0.03), (0.02, 2.88), 0.012)
    p.box("glass", (0.05, 0.81), (-0.01, 0.01), (0.15, 2.79), 0, skip="lrud")
    p.box("accent", (0.05, 0.81), (-0.016, 0.016), (1.02, 1.10), 0)
    p.tube("metal", [(0.72, -0.03, 0.9), (0.72, -0.09, 0.95), (0.72, -0.09, 1.45), (0.72, -0.03, 1.5)], 0.018, 6)


# ---- shop fronts -------------------------------------------------------------------------------
def frame_opening(p, x0, z0, x1, z1, cut, y, slot="metal", band=0.10, shade=GRAPHITE * 1.4):
    """Chamfered picture frame around an opening."""
    outer = octagon(x0, z0, x1, z1, cut)
    inner = octagon(x0 + band, z0 + band, x1 - band, z1 - band, cut * 0.82)
    for i in range(8):
        j = (i + 1) % 8
        p.prism(slot, [outer[i], outer[j], inner[j], inner[i]], y[0], y[1], "y", 0.008, 1, shade)
    return inner


@piece("shop.window.2", (2, 1, 4), "Shop window: deep chamfered frame, display shelf and its own lamps", ("light",))
def _(p):
    p.box("metal", (0, 2), (-0.05, 0.05), (0, 0.86), 0, skip="lrud", shade=GRAPHITE)
    p.box("metal", (0, 2), (-0.05, 0.05), (2.86, 3.5), 0, skip="lrud", shade=GRAPHITE)
    crown(p, 0, 2)
    p.box("dark", (0, 2), (-0.11, -0.05), (0, 0.10), 0, skip="lrb")
    armour(p, "metal", 0.03, 0.12, 1.97, 0.80, 0.10, shade=STEEL * 0.72)
    p.box("accent", (0.12, 1.88), (-0.135, -0.12), (0.62, 0.70), 0.008, skip="b")
    armour(p, "primary", 0.03, 2.90, 1.97, 3.40, 0.10, bevel=0.025)
    inner = frame_opening(p, 0.02, 0.82, 1.98, 2.88, 0.26, (-0.20, 0.16), band=0.11)
    p.prism("glass", inner, -0.13, -0.11, "y", 0)
    p.box("primary", (0.14, 1.86), (-0.08, 0.44), (0.90, 0.955), 0.015, shade=0.9)
    p.box("emit_a", (0.36, 1.64), (-0.10, -0.06), (2.735, 2.765), 0)
    p.box("emit_b", (0.55, 1.45), (-0.225, -0.18), (2.79, 2.84), 0.008, skip="b")
    with p.at(2, 0, 0, pi):
        armour(p, "metal", 0.03, 0.12, 1.97, 0.80, 0.10, shade=STEEL * 0.72)
        armour(p, "primary", 0.03, 2.90, 1.97, 3.40, 0.10, bevel=0.025)
    p.light(1, 0.2, 2.6, "cool", 16, 0.3)
    p.light(1, -0.4, 2.7, "emit_b", 6, 0.2)


def fascia(p, w):
    p.prism("secondary", octagon(0.02, 3.0, w - 0.02, H + 0.06, (0.08, 0.08, 0.22, 0.22)), -0.62, -0.05, "y", 0.045, 2)
    p.prism("metal", octagon(0.10, 3.07, w - 0.10, H, (0.06, 0.06, 0.18, 0.18)), -0.645, -0.6, "y", 0.012, 1, STEEL, skip_ends="1")
    p.prism("dark", octagon(0.14, 3.11, w - 0.14, H - 0.04, (0.05, 0.05, 0.16, 0.16)), -0.652, -0.64, "y", 0, skip_ends="1")
    p.box("dark", (0.5, w - 0.5), (-0.6, -0.48), (2.96, 3.02), 0.015)
    p.box("emit_b", (0.6, w - 0.6), (-0.615, -0.56), (2.97, 3.01), 0.008)
    p.box("metal", (0.5, w - 0.5), (-0.45, -0.15), (H + 0.05, H + 0.072), 0.008, skip="d", shade=STEEL)
    p.socket("sign.neon", w / 2, -0.76, 3.53, [w - 0.4, 0.8])


piece("shop.fascia.5", (5, 1, 1), "Chamfered sign box over an open front; takes neon letters")(lambda p: fascia(p, 5))


@piece("shop.open.5", (5, 0, 4), "Open front for food and service counters")
def _(p):
    p.box("metal", (0, 5), (-0.05, 0.05), (2.94, 3.6), 0, skip="lrud", shade=GRAPHITE)
    crown(p, 0, 5)
    arch(p, "metal", 5, 0.0, 0.16, 2.94, 3.04, (-0.24, 0.24), 0.30, shade=GRAPHITE * 1.4)
    jamb_lamp(p, 0.08, -0.24, 1.2, 2.2, -1)
    jamb_lamp(p, 4.92, -0.24, 1.2, 2.2, -1)


# ---- up and down -------------------------------------------------------------------------------
@piece("lift.front.3", (3, 3, 6), "Glass passenger lift: shaft, cab and doors", ("light",))
def _(p):
    w = 3
    p.box("metal", (0.05, w - 0.05), (0.05, 2.95), (0, 0.06), 0.02, skip="d", shade=0.55)
    for x in (0.0, w - 0.3):
        for y in (0.0, 2.7):
            p.box("primary", (x, x + 0.3), (y, y + 0.3), (0, 6.0), 0.06, 2, skip="d")
            p.box("metal", (x - 0.02, x + 0.32), (y - 0.02, y + 0.32), (0, 0.26), 0.03, skip="d")
    for z in (3.0, 5.6):
        for y in ((-0.04, 0.34), (2.66, 3.04)):
            p.box("secondary", (0.02, w - 0.02), y, (z, z + 0.42), 0.05, 2)
        for x in ((-0.04, 0.34), (w - 0.34, w + 0.04)):
            p.box("secondary", x, (0.02, 2.98), (z, z + 0.42), 0.05, 2)
        p.box("emit_a", (0.3, w - 0.3), (-0.05, -0.035), (z + 0.06, z + 0.1), 0, skip="b")
    # Shaft glass, sides and back; the front only above the doors.
    for x in (0.1, w - 0.1):
        p.box("glass", (x - 0.012, x + 0.012), (0.3, 2.7), (0.26, 5.6), 0, skip="fbud")
    p.box("glass", (0.3, w - 0.3), (2.84, 2.86), (0.26, 5.6), 0, skip="lrud")
    p.box("glass", (0.3, w - 0.3), (0.1, 0.12), (3.42, 5.6), 0, skip="lrud")
    # Cab: glowing floor ring, back panel, roof.
    p.box("primary", (0.42, w - 0.42), (0.42, 2.58), (0.06, 0.16), 0.03, 2, skip="d", shade=0.8)
    p.box("emit_b", (0.42, w - 0.42), (2.50, 2.56), (0.3, 0.36), 0)
    p.box("trim", (0.42, w - 0.42), (2.50, 2.60), (0.16, 1.2), 0.02, skip="d")
    p.box("primary", (0.38, w - 0.38), (0.38, 2.62), (2.74, 2.98), 0.05, 2)
    p.box("emit_b", (0.7, w - 0.7), (0.7, 2.3), (2.725, 2.745), 0, skip="u")
    # Portal and doors, half open.
    for x0, x1 in ((0.3, 0.52), (w - 0.52, w - 0.3)):
        p.box("secondary", (x0, x1), (0.0, 0.22), (0, 3.02), 0.03, 2, skip="d")
    p.box("emit_a", (0.52, 0.56), (-0.01, 0.03), (0.06, 2.96), 0)
    p.box("emit_a", (w - 0.56, w - 0.52), (-0.01, 0.03), (0.06, 2.96), 0)
    p.box("emit_a", (0.52, w - 0.52), (-0.01, 0.03), (2.92, 2.96), 0)
    for x0, x1 in ((0.52, 0.98), (w - 0.98, w - 0.52)):
        p.box("metal", (x0, x1), (0.10, 0.14), (0.06, 2.94), 0.012)
        p.box("glass", (x0 + 0.08, x1 - 0.08), (0.09, 0.15), (0.5, 2.6), 0, skip="lrud")
    p.box("dark", (w / 2 - 0.42, w / 2 + 0.42), (-0.10, 0.02), (3.10, 3.38), 0.03, skip="b")
    p.light(w / 2, 1.4, 2.6, "warm", 45, 0.4)
    p.light(w / 2, -0.5, 2.6, "emit_a", 12, 0.4)


@piece("stair.grand.4", (4, 4, 2.5), "One flight of the grand stair: 4 m wide, half a deck up", ("light",))
def _(p):
    n = 14
    rise, run = 2.5 / n, 4 / n
    for i in range(n):
        y, z = i * run, (i + 1) * rise
        p.box("primary", (0.3, 3.7), (y - 0.03, y + run + 0.02), (z - 0.09, z), 0.018, skip="lr", shade=0.55)
        p.box("dark", (0.3, 3.7), (y + 0.02, y + 0.05), (z - rise, z - 0.08), 0, skip="lrbud")
        if i % 3 == 0:
            p.box("emit_b", (0.42, 3.58), (y - 0.004, y + 0.02), (z - 0.120, z - 0.098), 0, skip="lrb", shade=0.7)
    slope = 2.5 / 4
    side = [(-0.35, 0), (-0.35, 0.42), (0, 0.62), (4, 0.62 + 2.5), (4, 2.1), (0.9, 0)]
    for x0, x1 in ((0.0, 0.3), (3.7, 4.0)):
        p.prism("primary", side, x0, x1, "x", 0.045, 2)
    for x in (0.15, 3.85):
        p.box("secondary", (x - 0.05, x + 0.05), (-0.28, 4), (0, 0.0101), 0, skip="lrfbd")
        with p.at(x, 0, 0):
            rail = [(0, -0.22, 0.45), (0, -0.22, 1.02), (0, 0.02, 1.22), (0, 4, 1.22 + 2.5)]
            p.tube("metal", rail, 0.045, 8)
            for y in (1.0, 2.0, 3.0, 3.92):
                p.tube("metal", [(0, y, 0.6 + y * slope), (0, y, 1.2 + y * slope)], 0.028, 6, caps=False)
            for a, b in ((0.0, 1.0), (1.0, 2.0), (2.0, 3.0), (3.0, 3.92)):
                q = [(0, a + 0.05, 0.68 + a * slope), (0, b - 0.05, 0.68 + b * slope), (0, b - 0.05, 1.14 + b * slope), (0, a + 0.05, 1.14 + a * slope)]
                p.face("glass", q)
                p.face("glass", q[::-1])
    p.box("accent", (0.0, 0.3), (-0.365, -0.3), (0.14, 0.26), 0.01)
    p.box("accent", (3.7, 4.0), (-0.365, -0.3), (0.14, 0.26), 0.01)


@piece("room.lid", (5, 6, CUT), "Stand-in for a room the player cannot see (sample only)")
def _(p):
    p.box("dark", (0.1, 4.9), (0.1, 5.95), (0, 0.98), 0, skip="d")
