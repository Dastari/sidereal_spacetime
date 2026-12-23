"""The outside skin: one family of panels, glass included, that mixes without an obvious repeat.

A panel is one deck pitch high (5 m, from Z=-0.5 to 4.5) and 1, 2, 3 or 4 m wide. Its origin is the lower left
corner on the wall line at the room's floor height; it looks to -Y. Every panel starts and ends in the same dark
frame, so any order fits. Depth steps from the wall line: recess 0.14, sheet 0.30, raised 0.42, ribs 0.58.
Which panel stands where is chosen from the plan by a fixed seed (packages/render/src/station-kit/runs.ts)."""

from math import cos, pi, radians, sin
from random import Random

from mesh import fillet
from structure import GRAPHITE, STEEL, bar_lamp, octagon, piece

LO, HI = -0.5, 4.5
RECESS, SHEET, RAISED, RIB = 0.14, 0.30, 0.42, 0.58
PALE = 0.62  # panel white under the flight light
INK = -SHEET - 0.012  # prints stand 12 mm in front of the calm plates' face: clear of it at flight distance


def skin(p, slot, x0, z0, x1, z1, depth=SHEET, cut=0.12, shade=1.0, bevel=0.045, back=0.10):
    p.prism(slot, octagon(x0, z0, x1, z1, cut), -depth, -back, "y", bevel, 1, shade, skip_ends="1")


def frame(p, w, belt=True):
    """What every panel shares: dark sheet, foot, and the band at the deck line."""
    p.face("metal", [(0, -0.10, LO), (w, -0.10, LO), (w, -0.10, HI), (0, -0.10, HI)], shade=GRAPHITE * 0.6)
    if belt:
        q = [(-0.10, 4.06), (-0.26, 4.06), (-0.34, 4.14), (-0.34, 4.42), (-0.26, HI), (-0.10, HI)]
        for (y0, z0), (y1, z1) in zip(q, q[1:]):
            p.face("secondary", [(0, y0, z0), (w, y0, z0), (w, y1, z1), (0, y1, z1)])
    q = [(-0.10, LO), (-0.26, LO), (-0.26, -0.12), (-0.18, -0.04), (-0.10, -0.04)]
    for (y0, z0), (y1, z1) in zip(q, q[1:]):
        p.face("metal", [(0, y0, z0), (w, y0, z0), (w, y1, z1), (0, y1, z1)], shade=STEEL * 0.62)


def bolts(p, points, depth, r=0.04):
    for x, z in points:
        p.cylinder_front("dark", x, z, r, -depth, 0.006, 6)


A, B = 0.04, 3.98  # lower and upper edge of the panel field


def panel(name, w, note, tags=()):
    def wrap(fn):
        def make(p):
            frame(p, w)
            fn(p, w)

        piece(f"hull.{name}.{w}", (w, 0, 5), "Hull panel: " + note, tags)(make)
        return fn

    return wrap


# ---- calm panels -------------------------------------------------------------------------------------
for w in (1, 2, 3, 4):

    @panel("plate", w, "one full-height plate, calm enough for a huge number")
    def _(p, w):
        skin(p, "primary", 0.03, A, w - 0.03, B, cut=0.10 if w == 1 else 0.20, shade=PALE)
        if w > 1:
            bolts(p, [(x, z) for x in (0.28, w - 0.28) for z in (0.38, B - 0.34)], SHEET)

    @panel("split", w, "two plates with a dark seam, the lower one toned")
    def _(p, w):
        skin(p, "primary", 0.03, 1.56, w - 0.03, B, cut=(0.05, 0.05, 0.16, 0.16), shade=PALE * 1.04)
        skin(p, "primary", 0.03, A, w - 0.03, 1.48, cut=(0.16, 0.16, 0.05, 0.05), shade=PALE * 0.82)
        bolts(p, [(x, z) for x in (0.2, w - 0.2) for z in (1.78, B - 0.24, 1.26)], SHEET, 0.03)

    @panel("dark", w, "graphite plate between pale ones")
    def _(p, w):
        skin(p, "metal", 0.03, A, w - 0.03, B, RECESS + 0.06, 0.10, STEEL * 0.72)
        for z in (1.0, 2.0, 3.0):
            p.box("metal", (0.10, w - 0.10), (-0.235, -0.20), (z - 0.03, z + 0.03), 0, skip="lrb", shade=STEEL)


for w in (2, 3, 4):

    @panel("raised", w, "raised armour over a recessed one, with a 45 degree step")
    def _(p, w):
        s = w * 0.62
        skin(p, "primary", 0.03, A, w - 0.03, B, RECESS + 0.05, 0.12, PALE * 0.72)
        pts = [(0.14, 1.10), (s - 0.55, 1.10), (s, 1.65), (s, 3.55), (s - 0.30, 3.86), (0.36, 3.86), (0.14, 3.64)]
        p.prism("primary", pts, -RAISED, -0.15, "y", 0.05, 1, PALE * 1.06, skip_ends="1")
        bolts(p, [(0.36, 1.36), (s - 0.66, 1.36), (0.42, 3.58), (s - 0.36, 3.58)], RAISED, 0.035)
        for i in range(3):
            z = 0.36 + i * 0.16
            p.box("dark", (0.30, w * 0.5), (-0.205, -0.18), (z, z + 0.07), 0, skip="lrb")
        if w > 2:
            skin(p, "metal", s + 0.18, 2.2, w - 0.20, 3.62, 0.26, 0.10, STEEL * 0.8, 0.025)

    @panel("notch", w, "plate with a cut corner that shows the dark frame and a small lamp", ("light",))
    def _(p, w):
        pts = [(0.03, 0.20), (0.19, A), (w - 1.05, A), (w - 0.03, 1.06), (w - 0.03, B - 0.16), (w - 0.19, B), (0.19, B), (0.03, B - 0.16)]
        p.prism("primary", pts, -SHEET, -0.10, "y", 0.045, 1, PALE * 0.96, skip_ends="1")
        skin(p, "metal", w - 0.58, 0.10, w - 0.08, 0.40, 0.20, 0.05, STEEL, 0.02)
        p.box("emit_b", (w - 0.48, w - 0.18), (-0.215, -0.19), (0.21, 0.29), 0, skip="b")
        bolts(p, [(0.3, 0.4), (0.3, B - 0.3), (w - 0.3, B - 0.3)], SHEET)

    @panel("tiles", w, "heat tiles in two tones")
    def _(p, w):
        r = Random(w)
        for i in range(w):
            for j in range(4):
                z = A + j * 0.985
                skin(p, "primary", i + 0.03, z, i + 0.97, z + 0.955, SHEET - 0.05 * (r.random() < 0.3), 0.07, PALE * (0.74, 0.86, 0.95, 1.0)[r.randrange(4)], 0.03)


# ---- busy panels -------------------------------------------------------------------------------------
def louvres(p, x0, x1, z0, z1, n, depth, shade=STEEL):
    p.plate("dark", x0, z0, x1, z1, -depth - 0.004, 0.05)
    h = (z1 - z0) / n
    for i in range(n):
        z = z0 + i * h
        p.prism("metal", [(-depth, z + h * 0.9), (-depth - 0.10, z + h * 0.35), (-depth - 0.10, z + h * 0.15), (-depth, z + h * 0.45)], x0 + 0.04, x1 - 0.04, "x", 0, 1, shade)


@panel("vent", 2, "large louvred air vent over a plate")
def _(p, w):
    skin(p, "metal", 0.03, 1.40, w - 0.03, B, 0.24, 0.16, STEEL * 0.72)
    louvres(p, 0.24, w - 0.24, 1.62, 3.76, 8, 0.24)
    skin(p, "primary", 0.03, A, w - 0.03, 1.32, cut=(0.16, 0.16, 0.05, 0.05), shade=PALE * 0.9)


@panel("vent", 1, "slim vent stack")
def _(p, w):
    skin(p, "metal", 0.03, A, w - 0.03, B, 0.24, 0.10, STEEL * 0.72)
    louvres(p, 0.20, 0.80, 0.30, 1.70, 5, 0.24)
    louvres(p, 0.20, 0.80, 2.30, 3.70, 5, 0.24)


@panel("hatch", 2, "service hatch with grab rails and a warning lamp", ("light",))
def _(p, w):
    skin(p, "primary", 0.03, A, w - 0.03, B, shade=PALE * 0.92, cut=0.16)
    skin(p, "metal", 0.36, 0.40, 1.64, 2.86, 0.34, 0.24, STEEL * 0.7, 0.03, 0.29)
    skin(p, "primary", 0.48, 0.52, 1.52, 2.74, RAISED, 0.20, PALE * 1.1, 0.04, 0.33)
    ring = [(1.0 + 0.21 * cos(pi * i / 8), -RAISED - 0.05, 1.66 + 0.21 * sin(pi * i / 8)) for i in range(16)]
    p.tube("red", ring, 0.032, 6, closed=True)
    for a in (0, pi / 2, pi):
        p.tube("metal", [(1, -RAISED - 0.03, 1.66), (1 + 0.2 * cos(a + 0.5), -RAISED - 0.05, 1.66 + 0.2 * sin(a + 0.5))], 0.02, 5, shade=0.6)
    for x in (0.20, 1.80):
        p.tube("accent", fillet([(x, -SHEET, 0.7), (x, -SHEET - 0.16, 0.7), (x, -SHEET - 0.16, 2.6), (x, -SHEET, 2.6)], 0.10), 0.03, 6)
    bar_lamp(p, 0.75, 1.25, 3.16, -SHEET, 0.09)


for w in (1, 2, 4):

    @panel("pipes", w, "recess with pipe and cable runs")
    def _(p, w):
        skin(p, "primary", 0.0 if w == 9 else 0.03, 3.20, w - 0.03, B, cut=(0.04, 0.04, 0.14, 0.14), shade=PALE)
        skin(p, "primary", 0.03, A, w - 0.03, 0.62, cut=(0.14, 0.14, 0.04, 0.04), shade=PALE * 0.8)
        for z, r, slot, shade in ((0.92, 0.14, "metal", 0.5), (1.30, 0.14, "metal", 0.5), (1.68, 0.09, "accent", 1), (1.95, 0.09, "trim", 0.9), (2.42, 0.20, "metal", 0.35), (2.86, 0.06, "dark", 1), (3.02, 0.06, "dark", 1)):
            p.tube(slot, [(0, -0.16 - r * 0.5, z), (w, -0.16 - r * 0.5, z)], r, 8, caps=False, shade=shade)
        for x in [w / 2] if w < 4 else [0.8, 3.2]:
            p.box("metal", (x - 0.09, x + 0.09), (-0.36, -0.10), (0.72, 3.12), 0.02, skip="b", shade=STEEL)


for w in (2, 4):

    @panel("radiator", w, "radiator fins, dark with a warm edge", ("light",))
    def _(p, w):
        skin(p, "secondary", 0.03, A, w - 0.03, B, 0.20, 0.10)
        for i in range(w * 4):
            x = 0.14 + i * (w - 0.28) / (w * 4 - 1)
            p.box("metal", (x - 0.025, x + 0.025), (-0.52, -0.2), (0.40, 3.62), 0, skip="bd", shade=0.32)
        for z in (0.30, 1.98, 3.62):
            p.box("secondary", (0.06, w - 0.06), (-0.54, -0.2), (z, z + 0.12), 0.02, skip="b")
        p.box("emit_b", (0.2, w - 0.2), (-0.22, -0.20), (3.80, 3.86), 0, skip="lrb", shade=0.4)


@panel("box", 2, "equipment boxes with conduits")
def _(p, w):
    skin(p, "primary", 0.03, A, w - 0.03, B, shade=PALE * 0.9, cut=0.16)
    skin(p, "metal", 0.24, 0.50, 1.10, 1.86, 0.52, 0.10, STEEL * 0.9, 0.035, 0.29)
    skin(p, "primary", 1.22, 0.50, 1.78, 1.30, 0.46, 0.08, PALE * 1.1, 0.03, 0.29)
    louvres(p, 0.36, 0.98, 0.64, 1.16, 4, 0.52)
    p.plate("accent", 0.36, 1.50, 0.98, 1.64, -0.525, 0.02)
    for x, z in ((0.42, 1.86), (0.62, 1.86), (1.5, 1.30)):
        p.tube("metal", fillet([(x, -0.38, z - 0.05), (x, -0.38, 2.9), (1.86, -0.38, 2.9), (1.86, -SHEET, 2.9)], 0.16), 0.035, 6, shade=0.45)
    bolts(p, [(0.3, B - 0.3), (w - 0.3, B - 0.3)], SHEET)


@panel("box", 1, "tall equipment locker")
def _(p, w):
    skin(p, "metal", 0.03, A, w - 0.03, B, 0.24, 0.10, STEEL * 0.72)
    skin(p, "primary", 0.12, 0.35, 0.88, 2.60, 0.52, 0.12, PALE * 1.05, 0.04, 0.23)
    p.plate("accent", 0.24, 2.20, 0.76, 2.32, -0.525, 0.02)
    p.box("dark", (0.68, 0.76), (-0.545, -0.52), (1.2, 1.6), 0.01, skip="b")
    louvres(p, 0.24, 0.72, 0.50, 0.92, 3, 0.52)
    p.tube("metal", [(0.5, -0.36, 2.55), (0.5, -0.36, B)], 0.05, 6, caps=False, shade=0.5)


for w in (2, 4):

    @panel("patch", w, "repaired plate: small replaced pieces, screwed over each other")
    def _(p, w):
        r = Random(40 + w)
        skin(p, "primary", 0.03, A, w - 0.03, B, shade=PALE * 0.86, cut=0.16)
        for i in range(w + 1):
            x, z = 0.25 + r.random() * (w - 1.3), 0.35 + r.random() * 2.4
            a, b = 0.45 + r.random() * 0.5, 0.4 + r.random() * 0.6
            slot, shade = (("primary", PALE * 1.12), ("metal", STEEL * 1.2), ("primary", PALE * 0.66), ("trim", 0.75))[i % 4]
            d = SHEET + 0.022 + i * 0.012
            p.prism(slot, octagon(x, z, x + a, z + b, 0.05), -d, -SHEET + 0.01, "y", 0.008, 1, shade, skip_ends="1")
            bolts(p, [(x + u, z + v) for u in (0.08, a - 0.08) for v in (0.08, b - 0.08)], d, 0.022)


@panel("ladder", 1, "climbing rungs up a recess")
def _(p, w):
    skin(p, "metal", 0.03, A, w - 0.03, B, 0.18, 0.08, STEEL * 0.62)
    for x in (0.03, 0.80):
        skin(p, "primary", x, A, x + 0.17, B, SHEET, 0.04, PALE * 0.9, 0.03)
    for i in range(9):
        z = 0.35 + i * 0.42
        p.tube("yellow", [(0.22, -0.32, z), (0.78, -0.32, z)], 0.025, 5)


@panel("rib", 1, "heavy structural rib with a running lamp", ("light",))
def _(p, w):
    prof = [(-0.10, LO), (-0.44, LO), (-RIB, -0.10), (-RIB, 1.0), (-0.46, 1.4), (-0.46, 3.3), (-RIB, 3.7), (-RIB, 4.34), (-0.46, HI), (-0.10, HI)]
    p.prism("secondary", prof, 0.12, 0.88, "x", 0.05, 1, skip_ends="")
    p.prism("primary", octagon(0.24, 1.52, 0.76, 3.18, 0.10), -0.53, -0.42, "y", 0.03, 1, PALE * 1.06, skip_ends="1")
    p.box("emit_b", (0.42, 0.58), (-RIB - 0.012, -RIB + 0.03), (0.12, 0.82), 0.01, skip="b")
    p.box("accent", (0.11, 0.89), (-RIB - 0.008, -0.3), (3.86, 4.06), 0, skip="b")


# ---- features that the eye catches from afar ----------------------------------------------------------
@panel("number", 8, "bright field for a section number, 3 m high, beside a block in the faction's colour")
def _(p, w):
    skin(p, "accent", 0.03, A, 1.94, B, cut=(0.20, 0.05, 0.05, 0.20))
    for i in range(3):
        p.flat("primary", [(0.36, 0.55 + i * 0.95), (1.62, 1.15 + i * 0.95), (1.62, 1.55 + i * 0.95), (0.36, 0.95 + i * 0.95)], 0, -SHEET - 0.012, 0, shade=1.0)
    skin(p, "primary", 2.02, A, w - 0.03, B, cut=(0.05, 0.20, 0.20, 0.05), shade=1.0)
    bolts(p, [(x, z) for x in (2.26, w - 0.28) for z in (0.34, B - 0.30)], SHEET)
    p.socket("sign.section", 5.0, INK, 2.0, [5.4, 3.1])


@panel("tanks", 6, "three long gas tanks in cradles, behind a hazard edge", ("light",))
def _(p, w):
    skin(p, "metal", 0.03, A, w - 0.03, B, 0.20, 0.12, STEEL * 0.62)
    for i, slot in enumerate(("primary", "accent", "primary")):
        z, y, r = 0.86 + i * 1.12, -0.62, 0.46
        with p.at(0, y, z, roll=pi / 2):
            p.lathe(slot, [(0.0, 0.42), (r * 0.62, 0.46), (r * 0.92, 0.62), (r, 0.86), (r, w - 0.86), (r * 0.92, w - 0.62), (r * 0.62, w - 0.46), (0.0, w - 0.42)], sides=16, shade=PALE * 1.05 if slot == "primary" else 1)
            for a in (1.55, w - 1.69):
                p.lathe("dark", [(r + 0.012, a), (r + 0.012, a + 0.14)], sides=16)
    for x in (1.0, w / 2, w - 1.0):
        p.prism("secondary", [(-0.10, 0.10), (-0.66, 0.10), (-1.12, 0.34), (-1.12, 0.52), (-0.30, 0.62), (-0.30, 3.56), (-1.02, 3.62), (-1.02, 3.80), (-0.10, 3.90)], x - 0.13, x + 0.13, "x", 0.03, 1)
    for x in (w * 0.34, w * 0.66):
        bar_lamp(p, x - 0.35, x + 0.35, 3.86, -SHEET, 0.08)


@panel("armour", 6, "three armour scales lying over each other like blades, their edges in the faction's colour")
def _(p, w):
    skin(p, "secondary", 0.03, A, w - 0.03, B, 0.17, 0.12)
    lean, step = 1.10, 1.46
    for i in range(3):
        a, d = 0.10 + i * step, 0.62 - 0.14 * i
        strip = lambda x0, x1: [(x0, A + 0.06), (x1, A + 0.06), (x1 + lean, B - 0.06), (x0 + lean, B - 0.06)]
        p.prism("primary", [(0.08, A + 0.06), (a + step - 0.30, A + 0.06), (a + step - 0.30 + lean, B - 0.06), (0.08, B - 0.06)] if i == 0 else strip(a, a + step - 0.30),
                -d, -0.14, "y", 0.05, 1, PALE * (1.10 - 0.12 * i), skip_ends="1")
        p.prism("accent", strip(a + step - 0.27, a + step - 0.05), -d + 0.05, -0.14, "y", 0.03, 1, skip_ends="1")
        bolts(p, [(a + 0.50 + lean * k, A + 0.06 + (B - A - 0.12) * k) for k in (0.12, 0.88)], d, 0.055)
    p.box("emit_b", (w - 0.42, w - 0.30), (-0.20, -0.165), (0.40, 1.60), 0, skip="b")


@panel("array", 6, "sensor wall: a tilted dish, whip antennas and a row of round receivers on a dark deep field", ("light",))
def _(p, w):
    skin(p, "metal", 0.03, A, w - 0.03, B, 0.20, 0.14, GRAPHITE * 1.3)
    skin(p, "primary", 0.10, A + 0.06, 3.00, 0.86, 0.40, 0.12, PALE)
    skin(p, "primary", 3.20, A + 0.06, w - 0.10, 0.86, 0.40, 0.12, PALE)
    with p.at(1.55, -0.34, 2.40, tilt=pi / 2 - 0.22):
        p.tube("secondary", [(0, 0, -0.30), (0, 0, 0.20)], 0.16, 10)
        p.lathe("primary", [(0.10, 0.14), (0.62, 0.24), (1.08, 0.46), (1.14, 0.46), (1.10, 0.52), (1.04, 0.52), (0.60, 0.32), (0.0, 0.22)], sides=20, shade=PALE * 1.05, sharp=0.5)
        p.lathe("accent", [(1.145, 0.40), (1.145, 0.50)], sides=20)
        p.tube("dark", [(0, 0, 0.22), (0, 0, 0.74)], 0.035, 6)
        p.tube("accent", [(0, 0, 0.70), (0, 0, 0.84)], 0.10, 8)
    for i in range(3):
        x = 3.62 + i * 0.86
        # No small buttons: they have to show in the far version too.
        disc = lambda r, n: [(x + r * cos(2 * pi * k / n), 1.62 + r * sin(2 * pi * k / n)) for k in range(n)]
        p.prism("secondary", disc(0.38, 10), -0.42, -0.20, "y", 0.03, 1, skip_ends="1")
        p.prism("dark", disc(0.27, 10), -0.44, -0.41, "y", 0, skip_ends="1")
        p.prism("emit_a", disc(0.09, 6), -0.46, -0.43, "y", 0, skip_ends="1")
    skin(p, "metal", 3.24, 2.30, w - 0.16, 3.60, 0.36, 0.10, STEEL * 0.9)
    louvres(p, 3.40, 4.40, 2.46, 3.40, 6, 0.36)
    p.box("emit_b", (4.62, 5.60), (-0.375, -0.35), (3.20, 3.28), 0, skip="b")
    for i, h in enumerate((1.5, 1.0, 1.25)):
        p.tube("dark", [(4.72 + i * 0.36, -0.48, 2.1), (4.72 + i * 0.36, -0.48, 2.1 + h)], 0.03, 5)


@panel("alcove", 6, "deep service bay between two cheeks: louvres, tanks and pipes under a lamp bar", ("light",))
def _(p, w):
    out = -0.98
    for m in (0, 1):
        X = lambda a, b: (w - b, w - a) if m else (a, b)
        p.prism("secondary", [(-0.10, -0.04), (out + 0.16, -0.04), (out, 0.20), (out, 3.70), (out + 0.28, B + 0.02), (-0.10, B + 0.02)], *X(0.02, 0.66), "x", 0.05, 1)
        a, b = X(0.10, 0.58)
        p.prism("primary", octagon(a, 0.42, b, 3.42, 0.12), out - 0.05, out + 0.03, "y", 0.03, 1, PALE * 1.15, skip_ends="1")
        p.box("accent", (a, b), (out - 0.056, out), (2.62, 2.96), 0, skip="b")
    p.prism("secondary", [(-0.10, 3.34), (-0.62, 3.34), (-0.80, 3.50), (-0.80, B - 0.10), (-0.68, B + 0.02), (-0.10, B + 0.02)], 0.60, w - 0.60, "x", 0.04, 1)
    p.prism("secondary", [(-0.10, -0.04), (-0.72, -0.04), (-0.72, 0.18), (-0.62, 0.30), (-0.10, 0.30)], 0.60, w - 0.60, "x", 0.03, 1)
    p.box("emit_b", (1.0, w - 1.0), (-0.60, -0.52), (3.28, 3.345), 0, skip="u")
    for x in (1.6, w - 1.6):
        p.light(x, -0.62, 3.0, "emit_b", 26, 0.4)
    # What stands in it, from left to right.
    louvres(p, 0.78, 2.28, 0.48, 3.10, 9, 0.22)
    for i, slot in enumerate(("metal", "metal")):
        x = 2.72 + i * 0.62
        p.tube(slot, [(x, -0.36, 0.62), (x, -0.36, 2.86)], 0.25, 12, shade=STEEL)
        for z in (1.0, 2.4):
            p.tube("accent" if i else "yellow", [(x, -0.36, z), (x, -0.36, z + 0.14)], 0.262, 12, caps=False)
    for z, slot in ((0.62, "accent"), (0.88, "trim"), (1.14, "metal")):
        p.tube(slot, fillet([(3.62, -0.26, z), (4.10, -0.26, z), (4.10, -0.26, z + 1.9), (w - 0.66, -0.26, z + 1.9)], 0.16), 0.075, 7, caps=False, shade=STEEL if slot == "metal" else 1)
    skin(p, "metal", 4.42, 0.46, w - 0.78, 2.20, 0.42, 0.08, STEEL * 0.9, 0.025)
    p.box("emit_a", (4.56, 5.06), (-0.435, -0.41), (1.86, 1.94), 0, skip="b")
    hazard_low = [(0.66 + i * 0.58, 0.05) for i in range(8)]
    p.flat("yellow", [(0.68, 0.0), (w - 0.68, 0.0), (w - 0.68, 0.15), (0.68, 0.15)], 0, -0.726, 0)
    for x, z in hazard_low:
        p.flat("dark", [(x + 0.04, 0.0), (x + 0.30, 0.0), (x + 0.42, 0.15), (x + 0.16, 0.15)], 0, -0.732, 0)


for n in (1, 2, 4):

    @piece(f"hull.stripe.{n}", (n, 0, 1), "Bumper rail in the faction's colour: one long stripe over the panels, broken only by ribs and windows")
    def _(p, n=n):
        q = [(-0.10, 3.22), (-0.30, 3.22), (-0.36, 3.28), (-0.36, 3.80), (-0.30, 3.86), (-0.10, 3.86)]
        for (y0, z0), (y1, z1) in zip(q, q[1:]):
            p.face("accent", [(0, y0, z0), (n, y0, z0), (n, y1, z1), (0, y1, z1)])
        p.box("primary", (0, n), (-0.368, -0.35), (3.32, 3.40), 0, skip="lrb", shade=1.0)


for w in (3, 4):

    @panel("emitter", w, "sunk mount in the wall rhythm for a 3 x 3 m ship component, such as a shield emitter", ("light",))
    def _(p, w):
        c = w / 2
        ring = lambda r: [(c + r * cos(radians(22.5 + 45 * i)) / cos(radians(22.5)), 2.0 + r * sin(radians(22.5 + 45 * i)) / cos(radians(22.5))) for i in range(8)]
        out, inn = ring(1.47), ring(1.20)
        for i in range(8):
            j = (i + 1) % 8
            p.prism("secondary", [out[i], out[j], inn[j], inn[i]], -0.46, -0.10, "y", 0.03, 1, skip_ends="1")
        p.prism("metal", ring(1.22), -0.20, -0.10, "y", 0, 1, GRAPHITE * 1.3, skip_ends="1")
        for i in range(0, 8, 2):
            j = (i + 1) % 8
            a, b = out[i], out[j]
            m = lambda t, k: (c + ((a[0] + (b[0] - a[0]) * t) - c) * k, 2.0 + ((a[1] + (b[1] - a[1]) * t) - 2.0) * k)
            p.prism("emit_a", [m(0.3, 0.93), m(0.7, 0.93), m(0.7, 0.89), m(0.3, 0.89)], -0.47, -0.45, "y", 0, skip_ends="1")
        k = 0.42
        for sx in (-1, 1):
            for z0, z1 in ((A, A + k), (B - k, B)):
                x = c + sx * (c - 0.03)
                lower = z0 == A
                tri = [(x, z0), (x - sx * k, z0), (x, z1)] if lower else [(x, z1), (x, z0), (x - sx * k, z1)]
                p.prism("primary", tri, -SHEET, -0.1, "y", 0.02, 1, PALE, skip_ends="1")
        p.socket("mount.hull.face.lg", c, -0.20, 2.0, [3, 3])


# ---- glass, in the same frame -------------------------------------------------------------------------
def pane(p, outline, y, bars=()):
    p.pane([(x, y, z) for x, z in outline])
    for x0, x1, z0, z1 in bars:
        p.box("secondary", (x0, x1), (y - 0.05, y + 0.03), (z0, z1), 0.012, skip="b")


def opening(p, x0, z0, x1, z1, cut, depth=SHEET, band=0.10):
    outer, inner = octagon(x0, z0, x1, z1, cut), octagon(x0 + band, z0 + band, x1 - band, z1 - band, cut * 0.8)
    for i in range(8):
        j = (i + 1) % 8
        p.prism("secondary", [outer[i], outer[j], inner[j], inner[i]], -depth - 0.05, -0.08, "y", 0.02, 1, skip_ends="1")
    return inner


def around(p, w, x0, z0, x1, z1, shade=PALE):
    """Pale plating around a window."""
    if z0 - A > 0.15:
        skin(p, "primary", 0.03, A, w - 0.03, z0 - 0.02, cut=(0.14, 0.14, 0.03, 0.03), shade=shade * 0.9)
    if B - z1 > 0.15:
        skin(p, "primary", 0.03, z1 + 0.02, w - 0.03, B, cut=(0.03, 0.03, 0.14, 0.14), shade=shade)
    if x0 > 0.12:
        skin(p, "primary", 0.03, z0 + 0.02, x0 - 0.02, z1 - 0.02, cut=0.03, shade=shade * 0.96)
        skin(p, "primary", w - x0 + 0.02, z0 + 0.02, w - 0.03, z1 - 0.02, cut=0.03, shade=shade * 0.96)


for w in (1, 2):

    @panel("window", w, "single window in plating", ("light",))
    def _(p, w):
        m = 0.10 if w == 1 else 0.42
        around(p, w, m, 1.25, w - m, 2.95)
        pane(p, opening(p, m, 1.25, w - m, 2.95, 0.22), -0.12)
        bar_lamp(p, w / 2 - 0.22, w / 2 + 0.22, 3.16, -SHEET, 0.06)


for w in (1, 2, 3, 4):

    @panel("strip", w, "window strip: side by side it reads as one long band")
    def _(p, w):
        around(p, w, 0, 1.45, w, 2.65)
        p.box("secondary", (0, w), (-SHEET - 0.05, -0.08), (1.45, 1.57), 0.02, skip="lrb")
        p.box("secondary", (0, w), (-SHEET - 0.05, -0.08), (2.53, 2.65), 0.02, skip="lrb")
        pane(p, [(0, 1.57), (w, 1.57), (w, 2.53), (0, 2.53)], -0.14, [(x - 0.04, x + 0.04, 1.57, 2.53) for x in range(1, w)] + [(0, 0.05, 1.57, 2.53), (w - 0.05, w, 1.57, 2.53)])

    @panel("glass", w, "full-height window wall", ("light",))
    def _(p, w):
        inner = opening(p, 0.01, A, w - 0.01, B, 0.22 if w > 1 else 0.12, 0.24)
        x0, x1 = 0.11, w - 0.11
        pane(p, inner, -0.14, [(x - 0.035, x + 0.035, A + 0.1, B - 0.1) for x in range(1, w)] + [(x0, x1, 1.02, 1.10), (x0, x1, 3.02, 3.08)])
        for x in (0.055, w - 0.055):
            p.box("emit_b", (x - 0.018, x + 0.018), (-0.305, -0.28), (1.3, 2.8), 0, skip="b")


for w in (2, 4):

    @panel("lean", w, "leaning window between armoured ribs", ("light",))
    def _(p, w):
        # The glass leans out to 0.9 m at breast height, the ribs carry it.
        y = lambda z: -0.95 + (z - 1.0) * 0.30
        p.prism("secondary", [(-0.1, 0.05), (-0.45, 0.05), (-1.05, 0.72), (-1.05, 0.98), (-0.1, 0.98)], 0.0, w, "x", 0.03, 1, skip_ends="01")
        p.box("primary", (0.2, w - 0.2), (-1.075, -1.0), (0.76, 0.93), 0.02, skip="b", shade=PALE)
        p.pane([(0.1, y(1.0), 1.0), (w - 0.1, y(1.0), 1.0), (w - 0.1, y(3.55), 3.55), (0.1, y(3.55), 3.55)])
        p.prism("secondary", [(-0.1, 3.5), (y(3.5) - 0.06, 3.5), (y(3.5) - 0.06, 3.72), (-0.30, B), (-0.1, B)], 0, w, "x", 0.02, 1, skip_ends="01")
        for x in range(0, w + 1, 2):
            a, b = max(0, x - 0.13), min(w, x + 0.13)
            p.prism("secondary", [(-0.1, 0.9), (-1.12, 0.9), (-1.12, 1.06), (y(3.6) - 0.10, 3.6), (-0.1, 3.7)], a, b, "x", 0.02, 1)
            for z0, z1 in ((1.35, 2.1), (2.35, 3.1)):
                p.prism("emit_b", [(y(z0) - 0.16, z0), (y(z0) - 0.19, z0), (y(z1) - 0.155, z1), (y(z1) - 0.12, z1)], a + 0.08 if x else 0.02, b - 0.08 if x < w else w - 0.02, "x", 0)


# Kinds of bay for a wall of glass. One section of the wall keeps one kind, so it has a rhythm; the next has another.
def sill(p, w, z, depth=0.40, shade=PALE):
    """Armoured foot of a window bay, with a cap in the frame's colour."""
    skin(p, "primary", 0.03, A, w - 0.03, z - 0.10, cut=(0.14, 0.14, 0.03, 0.03), shade=shade * 0.95)
    p.box("secondary", (0, w), (-depth, -0.08), (z - 0.10, z), 0.025, skip="lrb")


@panel("brace", 4, "one great pane behind a steel V, with node plates in the faction's colour", ("light",))
def _(p, w):
    inner = opening(p, 0.01, A, w - 0.01, B, 0.22, 0.24)
    pane(p, inner, -0.14, [(0.11, w - 0.11, 1.02, 1.08)])
    beam = lambda x0, z0, x1, z1, r: [(x0 - r, z0), (x0 + r, z0), (x1 + r, z1), (x1 - r, z1)]
    for m in (0, 1):
        X = (lambda x: w - x) if m else (lambda x: x)
        q = [(X(x), z) for x, z in beam(0.30, A + 0.08, 1.86, B - 0.08, 0.10)]
        p.prism("secondary", q, -0.44, -0.18, "y", 0.025, 1, skip_ends="1")
        p.prism("secondary", octagon(X(0.36) - 0.24, A + 0.08, X(0.36) + 0.24, A + 0.46, 0.10), -0.49, -0.20, "y", 0.02, 1, skip_ends="1")
    p.prism("accent", octagon(w / 2 - 0.42, B - 0.58, w / 2 + 0.42, B - 0.10, 0.14), -0.49, -0.20, "y", 0.02, 1, skip_ends="1")
    p.box("emit_a", (w / 2 - 0.24, w / 2 + 0.24), (-0.505, -0.48), (B - 0.37, B - 0.31), 0, skip="b")


@panel("oriel", 4, "bay window: a chamfered glass box that stands out of the wall, with a lamp under it", ("light",))
def _(p, w):
    out, x0, x1, c, lo, hi = -1.02, 0.22, w - 0.22, 0.62, 1.00, 3.10
    skin(p, "primary", 0.03, A, w - 0.03, B, 0.24, 0.16, PALE * 0.9)
    ring = lambda grow=0.0: [(x0 - grow, -0.08), (x0 - grow, -0.24 - grow), (x0 + c, out - grow), (x1 - c, out - grow), (x1 + grow, -0.24 - grow), (x1 + grow, -0.08)]
    # Foot, tapering back to the wall, and a sloping hood.
    p.prism("secondary", ring(0.05), lo - 0.20, lo, "z", 0.03, 1)
    p.prism("primary", [(-0.10, 0.22), (-0.26, 0.22), (out + 0.10, lo - 0.20), (-0.10, lo - 0.20)], x0 + c * 0.7, x1 - c * 0.7, "x", 0.03, 1, PALE)
    p.prism("secondary", ring(0.05), hi, hi + 0.18, "z", 0.03, 1)
    p.prism("primary", [(-0.10, hi + 0.18), (out + 0.06, hi + 0.18), (out + 0.16, hi + 0.30), (-0.30, B - 0.06), (-0.10, B - 0.06)], x0 + c * 0.6, x1 - c * 0.6, "x", 0.04, 1, PALE * 1.05)
    p.box("accent", (x0 + c, x1 - c), (out - 0.06, out - 0.03), (hi + 0.03, hi + 0.15), 0, skip="b")
    corners = ring()[1:5]
    for (ax, ay), (bx, by) in zip(corners, corners[1:]):
        p.pane([(ax, ay, lo), (bx, by, lo), (bx, by, hi), (ax, ay, hi)])
    for x, y in corners:
        p.prism("secondary", [(x - 0.06, y - 0.05), (x + 0.06, y - 0.05), (x + 0.06, y + 0.06), (x - 0.06, y + 0.06)], lo, hi, "z", 0.015, 1, skip_ends="01")
    p.box("secondary", (w / 2 - 0.035, w / 2 + 0.035), (out - 0.03, out + 0.03), (lo, hi), 0.01, skip="bud")
    bar_lamp(p, w / 2 - 0.5, w / 2 + 0.5, 0.40, -0.52, 0.08)


for w, slats in ((4, (3, 2)), (2, (3,))):

    @panel("blind", w, "window with armoured shutters, some let down further than others", ("light",))
    def _(p, w, slats=slats):
        sill(p, w, 0.92)
        n = len(slats)
        for i, down in enumerate(slats):
            a, b = i * w / n, (i + 1) * w / n
            inner = opening(p, a + 0.01, 0.92, b - 0.01, B, 0.14, 0.30, 0.10)
            pane(p, inner, -0.14)
            # Slats of plate that overlap like scales, the last with a safety edge in the faction's colour.
            for k in range(down):
                z1 = B - 0.14 - k * 0.46
                p.prism("primary", [(-0.16, z1 - 0.50), (-0.30, z1 - 0.50), (-0.24, z1), (-0.16, z1)], a + 0.13, b - 0.13, "x", 0.015, 1, PALE * (1.0 - 0.05 * k))
            z = B - 0.14 - (down - 1) * 0.46 - 0.50
            p.box("accent", (a + 0.13, b - 0.13), (-0.315, -0.16), (z - 0.09, z), 0.01, skip="b")
            p.box("emit_b", ((a + b) / 2 - 0.22, (a + b) / 2 + 0.22), (-0.36, -0.33), (0.70, 0.76), 0, skip="b")


for w in (2, 4):

    @panel("band", w, "two bands of glass between pale belts; side by side they run on", ("light",))
    def _(p, w):
        skin(p, "primary", 0.0, A, w, 0.62, cut=0, shade=PALE * 0.92, bevel=0)
        skin(p, "primary", 0.0, 2.10, w, 2.52, cut=0, shade=PALE, bevel=0)
        for z0, z1 in ((0.62, 2.10), (2.52, B)):
            p.box("secondary", (0, w), (-SHEET - 0.05, -0.08), (z0, z0 + 0.09), 0.02, skip="lrb")
            p.box("secondary", (0, w), (-SHEET - 0.05, -0.08), (z1 - 0.09, z1), 0.02, skip="lrb")
            pane(p, [(0, z0 + 0.09), (w, z0 + 0.09), (w, z1 - 0.09), (0, z1 - 0.09)], -0.14, [(x - 0.03, x + 0.03, z0 + 0.09, z1 - 0.09) for x in range(1, w)] + [(0, 0.03, z0 + 0.09, z1 - 0.09), (w - 0.03, w, z0 + 0.09, z1 - 0.09)])
        p.flat("accent", [(0, 2.25), (w, 2.25), (w, 2.37), (0, 2.37)], 0, INK, 0)


@panel("fin", 1, "tall blade in the faction's colour between two sections of glass", ("light",))
def _(p, w):
    skin(p, "metal", 0.03, A, w - 0.03, B, 0.24, 0.08, STEEL * 0.7)
    blade = [(-0.10, LO), (-0.52, LO), (-0.98, 0.55), (-0.98, 3.05), (-0.60, HI), (-0.10, HI)]
    p.prism("secondary", blade, 0.24, 0.76, "x", 0.05, 1)
    p.prism("accent", [(-0.30, 0.55), (-1.015, 0.80), (-1.015, 2.95), (-0.62, 4.05), (-0.30, 4.05)], 0.33, 0.67, "x", 0.025, 1)
    for x in (0.232, 0.768):
        p.box("primary", (x - 0.012, x + 0.012), (-0.86, -0.34), (0.90, 2.85), 0.008, shade=PALE * 1.05)
    p.box("emit_b", (0.42, 0.58), (-1.03, -1.0), (1.15, 2.55), 0, skip="b")


for w in (4,):

    @panel("control", w, "big control window over a hangar: tilted down so that people can look at the ships", ("light",))
    def _(p, w):
        y = lambda z: -0.35 - (z - 1.0) * 0.28
        skin(p, "primary", 0.03, A, w - 0.03, 0.86, cut=(0.14, 0.14, 0.03, 0.03), shade=PALE * 0.9)
        p.prism("secondary", [(-0.1, 0.84), (-0.46, 0.84), (-0.46, 1.02), (-0.1, 1.02)], 0, w, "x", 0.02, 1, skip_ends="01")
        p.pane([(0.0, y(1.0), 1.0), (w, y(1.0), 1.0), (w, y(3.4), 3.4), (0.0, y(3.4), 3.4)])
        p.prism("secondary", [(-0.1, 3.36), (-1.10, 3.36), (-1.16, 3.46), (-1.16, 3.86), (-0.95, B), (-0.1, B)], 0, w, "x", 0.03, 1, skip_ends="01")
        for x in (0.0, 1.33, 2.67, 4.0):
            a, b = max(0, x - 0.05), min(w, x + 0.05)
            p.prism("secondary", [(y(1.0) + 0.05, 1.0), (y(1.0) - 0.06, 1.0), (y(3.4) - 0.06, 3.4), (y(3.4) + 0.05, 3.4)], a, b, "x", 0.01, 1)
        for x in (0.7, 2.7):
            bar_lamp(p, x, x + 0.6, 3.62, -1.16, 0.10)


# ---- corners, wing joint, lip and keel ------------------------------------------------------------------
@piece("hull.corner", (0, 0, 5), "Outside corner of the hull: the wall lines meet at the origin, the station lies at +X, +Y", ("light",))
def _(p):
    # Fills the square between the two skins; 45 degree face.
    p.prism("secondary", [(0.05, 0.05), (-0.10, 0.05), (-0.34, -0.02), (-0.34, -0.10), (-0.10, -0.34), (-0.02, -0.34), (0.05, -0.10)], LO, HI, "z", 0.02, 1)
    with p.at(-0.225, -0.225, 0, -pi / 4):
        p.prism("primary", octagon(-0.12, 0.6, 0.12, 3.4, 0.05), -0.05, 0.02, "y", 0.02, 1, PALE * 1.05, skip_ends="1")
        p.box("emit_a", (-0.05, 0.05), (-0.05, 0.02), (3.62, 3.86), 0.01, skip="b")


@piece("hull.corner.glass", (0, 0, 5), "Glass outside corner, to stand between two window walls")
def _(p):
    for z0, z1 in ((LO, 0.14), (1.02, 1.10), (3.02, 3.08), (B - 0.1, HI)):
        p.prism("secondary", [(0.02, -0.10), (0.02, -0.24), (-0.10, -0.24), (-0.24, -0.10), (-0.24, 0.02), (-0.10, 0.02)], z0, z1, "z", 0.01, 1)
    p.pane([(-0.20, -0.08, 0.14), (-0.08, -0.20, 0.14), (-0.08, -0.20, B - 0.1), (-0.20, -0.08, B - 0.1)])


@piece("hull.corner.in", (0, 0, 5), "Inside corner of the hull: the station lies at every side but -X, -Y")
def _(p):
    p.prism("secondary", [(0, 0), (-0.52, 0), (-0.52, -0.16), (-0.16, -0.52), (0, -0.52)], LO, HI, "z", 0.03, 1, skip_ends="")
    with p.at(-0.34, -0.34, 0, -pi / 4):
        p.box("emit_b", (-0.05, 0.05), (-0.03, 0.02), (1.0, 2.6), 0.01, skip="b")


@piece("hull.joint.2", (2, 0, 5), "Wing joint: ribbed collar over the seam of two wings; carries tray and pipes", ("light",))
def _(p):
    p.face("dark", [(0, -0.08, LO), (2, -0.08, LO), (2, -0.08, HI), (0, -0.08, HI)])
    for i in range(5):
        x = 0.12 + i * 0.36
        p.prism("metal" if i % 2 else "secondary", [(-0.05, LO), (-0.42, LO), (-0.50, -0.3), (-0.50, 4.3), (-0.42, HI), (-0.05, HI)], x, x + 0.30, "x", 0.04, 1, STEEL * 0.6 if i % 2 else 1)
    for z, slot in ((0.35, "accent"), (0.62, "trim"), (0.89, "metal")):
        p.tube(slot, [(0, -0.58, z), (2, -0.58, z)], 0.08, 8, caps=False, shade=0.6 if slot == "metal" else 1)
    for x in (0.2, 1.8):
        p.box("metal", (x - 0.06, x + 0.06), (-0.68, -0.4), (0.22, 1.02), 0.015, skip="b", shade=STEEL)
    p.box("emit_b", (0.94, 1.06), (-0.53, -0.49), (1.8, 3.2), 0.01, skip="b")


for n in (1, 2, 4):

    @piece(f"hull.lip.{n}", (n, 1, 1), "Top edge of the hull: chamfered lip, docking light line and edge lamps; Z=0 is the roof deck", ("light",))
    def _(p, n=n):
        q = [(-0.10, -0.52), (-0.40, -0.44), (-0.46, -0.36), (-0.46, -0.06), (0.0, 0.42), (0.56, 0.42), (0.80, 0.20), (0.80, 0.0)]
        for (y0, z0), (y1, z1) in zip(q, q[1:]):
            p.face("secondary", [(0, y0, z0), (n, y0, z0), (n, y1, z1), (0, y1, z1)])
        p.box("emit_a", (0, n), (-0.475, -0.45), (-0.24, -0.18), 0, skip="lrb")
        for x in range(n if n < 2 else n // 2):
            s = 1 if n < 2 else 2
            p.box("primary", (x * s + 0.05, x * s + s - 0.05), (0.08, 0.50), (0.41, 0.475), 0.02, 1, skip="d", shade=PALE)
            if n >= 2:
                bar_lamp(p, x * s + 0.7, x * s + 1.3, -0.335, -0.46, 0.07)

    @piece(f"hull.keel.{n}", (n, 0, 2), "Under the lowest deck: sloped keel plating down to Z=-2")
    def _(p, n=n):
        p.face("metal", [(0, 0.6, -2.0), (n, 0.6, -2.0), (n, -0.10, LO), (0, -0.10, LO)], shade=GRAPHITE * 0.6)
        for x in range(0, n, 2) if n > 1 else [0]:
            s = min(n, 2)
            p.prism("primary", [(-0.24, LO), (0.0, LO), (0.56, -1.96), (0.36, -1.96), (-0.24, -0.90)], x + 0.04, x + s - 0.04, "x", 0.03, 1, PALE * 0.7)


@piece("hull.lip.corner", (1, 1, 1), "Hull lip corner with a navigation lamp; the station lies at +X, +Y", ("light",))
def _(p):
    p.prism("secondary", octagon(-0.46, -0.46, 0.80, 0.80, (0.42, 0.10, 0.10, 0.10)), -0.52, 0.46, "z", 0.05, 1, skip_ends="0")
    p.box("primary", (0.02, 0.62), (0.02, 0.62), (0.45, 0.52), 0.03, 1, skip="d", shade=PALE)
    p.cylinder("dark", (0.32, 0.32), 0.15, (0.51, 0.62), 10, 0.02)
    p.lathe("emit_a", [(0.11, 0.61), (0.11, 0.70), (0.06, 0.77), (0, 0.79)], (0.32, 0.32), 10, sharp=0.4)


# ---- prints on the skin ---------------------------------------------------------------------------------
CAP = 2.3
for c in "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-":

    @piece(f"decal.char.{c.lower() if c != '-' else 'dash'}", (2, 0, 3), f"Huge {c} for bay numbers and district letters: 2.3 m high, left edge at X=0")
    def _(p, c=c):
        p.text("dark", c, 0, INK, 0.86, CAP, resolution=1)


@piece("decal.slashes", (4, 0, 3), "Five tall slashes in the faction's colour")
def _(p):
    for i in range(5):
        a = i * 0.50
        p.flat("accent", [(a, 0.7), (a + 0.31, 0.7), (a + 1.23, 3.3), (a + 0.92, 3.3)], 0, INK, 0)


@piece("decal.lines", (4, 0, 3), "Two racing lines that climb over the plate")
def _(p):
    for z, h in ((0.55, 0.30), (1.02, 0.12)):
        k = h * 0.6  # the rising part is as thick as the level ones
        for quad in ([(0, z), (1.4, z), (1.4 - k, z + h), (0, z + h)], [(1.4, z), (2.3, z + 1.5), (2.3 - k, z + 1.5 + h), (1.4 - k, z + h)],
                     [(2.3, z + 1.5), (3.3, z + 1.5), (3.3, z + 1.5 + h), (2.3 - k, z + 1.5 + h)]):
            p.flat("accent", quad, 0, INK, 0)


@piece("decal.chevrons", (4, 0, 3), "Three broad chevrons")
def _(p):
    for i in range(3):
        a = 0.1 + i * 1.02
        p.flat("trim" if i == 1 else "accent", [(a, 0.7), (a + 0.52, 0.7), (a + 1.30, 2.0), (a + 0.78, 2.0)], 0, INK, 0)
        p.flat("trim" if i == 1 else "accent", [(a + 0.78, 2.0), (a + 1.30, 2.0), (a + 0.52, 3.3), (a, 3.3)], 0, INK, 0)


@piece("decal.block", (4, 0, 3), "Half a plate in the frame's colour with a slanted edge and a thin line beside it")
def _(p):
    p.flat("secondary", [(-0.22, 0.28), (1.10, 0.28), (2.30, 3.72), (-0.22, 3.72)], 0, INK, 0)
    p.flat("accent", [(1.26, 0.28), (1.42, 0.28), (2.62, 3.72), (2.46, 3.72)], 0, INK, 0)


@piece("decal.hazard.4", (4, 0, 1), "Hazard band for a 4 m plate, in the fixed safety paint")
def _(p):
    p.flat("yellow", [(0, 0.30), (3.3, 0.30), (3.3, 0.66), (0, 0.66)], 0, INK, 0)
    for i in range(7):
        a = i * 0.45
        p.flat("dark", [(a, 0.30), (a + 0.22, 0.30), (a + 0.58, 0.66), (a + 0.36, 0.66)], 0, INK - 0.006, 0)


@piece("decal.arrow", (3, 0, 1), "Arrow to a dock or airlock; mirror it by a half turn of the text-free side")
def _(p):
    p.flat("accent", [(0.9, 1.5), (3.0, 1.5), (3.0, 1.86), (0.9, 1.86)], 0, INK, 0)
    p.flat("accent", [(0, 1.68), (0.96, 1.08), (0.96, 2.28)], 0, INK, 0)


for key, lines in dict(airlock=("AIRLOCK", "CREW ACCESS"), dock=("DOCKING PORT", "ALIGN TO LIGHTS"), step=("NO STEP",), load=("MAX LOAD 40 T", "CHECK CLAMPS"),
                       intake=("INTAKE", "KEEP CLEAR"), power=("HIGH VOLTAGE", "TWO PERSONS ONLY"), hatch=("SERVICE HATCH", "PULL, THEN TURN")).items():

    @piece(f"decal.text.{key}", (3, 0, 1), f"Small print: {' / '.join(lines)}")
    def _(p, lines=lines):
        p.text("dark", lines[0], 0, INK, 0.62, 0.26)
        if len(lines) > 1:
            p.text("dark", lines[1], 0, INK, 0.40, 0.13)


@piece("decal.stain", (2, 0, 3), "Runs of soot below a vent: long thin tapers a little darker than the plate")
def _(p):
    r = Random(5)
    for i in range(11):
        x, w, h = 0.08 + i * 0.165 + r.random() * 0.07, 0.03 + r.random() * 0.07, 0.6 + r.random() * 1.8
        tone, top = 0.80 + 0.12 * r.random(), 3.2 - r.random() * 0.12
        # Each run fades in two steps, with blunt ends.
        p.flat("primary", [(x, top), (x + w * 0.15, top - h * 0.6), (x + w * 0.85, top - h * 0.6), (x + w, top)], 0, INK, 0, shade=PALE * tone)
        p.flat("primary", [(x + w * 0.15, top - h * 0.6), (x + w * 0.35, top - h), (x + w * 0.65, top - h), (x + w * 0.85, top - h * 0.6)], 0, INK, 0, shade=PALE * (tone + 1) / 2)


@piece("decal.scuff", (2, 0, 2), "Scuffs and bare metal where ships and crates have touched")
def _(p):
    r = Random(11)
    for i in range(10):
        x, z, w, s = r.random() * 1.6, 0.3 + r.random() * 1.2, 0.12 + r.random() * 0.5, r.uniform(-0.05, 0.05)
        p.flat("metal", [(x, z), (x + w, z + s), (x + w * 0.9, z + s + 0.035), (x + w * 0.1, z + 0.02)], 0, INK, 0, shade=0.5)
