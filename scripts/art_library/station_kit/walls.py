"""One-sided walls: each room draws the face it sees.

A `face` stands on the wall line at Y=0 and is finished towards the room at -Y, with half of the wall's
top; two faces back to back make the whole 0.25 m wall. Runs of any length are laid from the 4, 2 and
1 m pieces. Nothing stands further out than 0.165 m, except pilasters and corner posts (0.30 m)."""

from math import pi

from mesh import fillet
from structure import (CUT, GRAPHITE, H, PANEL, STEEL, T, TALL, armour, bar_lamp, bolts, dado, frame_opening, grille,
                       octagon, piece, wall_face)

BACK = 0.075  # the dark sheet behind the plates; a door leaf slides behind it


def run(p, slot, profile, x0, x1, shade=1.0):
    """A straight moulding from an open (y, z) profile listed from the bottom up; no ends."""
    for (y0, z0), (y1, z1) in zip(profile, profile[1:]):
        p.face(slot, [(x0, y0, z0), (x1, y0, z0), (x1, y1, z1), (x0, y1, z1)], shade=shade)


def sheet(p, x0, x1, top=H, z0=0.0):
    p.face("metal", [(x0, -BACK, z0), (x1, -BACK, z0), (x1, -BACK, top), (x0, -BACK, top)], shade=GRAPHITE * 0.7)


def cap(p, x0, x1, top=H):
    """Half of the finished wall top."""
    run(p, "secondary", [(-BACK, top - 0.56), (-0.10, top - 0.56), (-T, top - 0.50), (-T, top - 0.07), (-0.08, top), (0, top)], x0, x1)
    p.face("metal", [(x0, -0.05, top + 0.004), (x1, -0.05, top + 0.004), (x1, 0, top + 0.004), (x0, 0, top + 0.004)], shade=0.55)


def plain(p, n, top, detail=0):
    sheet(p, 0, n, top - 0.5)
    cap(p, 0, n, top)
    wall_face(p, 0, n, detail, top)


for kind, top in (("wall", H), ("tall", TALL)):
    for n in (1, 2, 4):

        def _plain(p, n=n, top=top):
            plain(p, n, top)
            if n == 4:
                for x in (1.36, 2.64):
                    p.box("dark", (x - 0.008, x + 0.008), (PANEL - 0.003, PANEL + 0.01), (1.25, top - 0.68), 0, skip="budlr")

        piece(f"face.{kind}.{n}", (n, 0, top), "Wall face: one calm pale plate for print" if n == 4 else "Wall face, plain")(_plain)
    piece(f"face.{kind}.service.2", (2, 0, top), "Wall face with a service plate, handle and vent")(lambda p, top=top: plain(p, 2, top, 1))


def low(p, n, kind="plain"):
    """A cut wall: the player looks at its top and, from behind, at its back all the time, so both are finished.
    The back lies just inside the wall line and is hidden when a second room draws its own half there."""
    sheet(p, 0, n, 1.0)
    dado(p, 0, n, 0.96)
    run(p, "secondary", [(-BACK, 0.98), (-T, 0.98), (-T, 1.05), (-0.08, CUT), (0, CUT)], 0, n)
    run(p, "primary", [(-0.074, CUT + 0.002), (-0.066, CUT + 0.012), (-0.022, CUT + 0.012), (-0.014, CUT + 0.002)], 0, n)
    with p.at(n, 0, 0, pi):
        p.box("metal", (0, n), (0.03, 0.06), (0, CUT), 0, skip="lrudb", shade=GRAPHITE * 0.6)
        run(p, "secondary", [(0.03, 0.86), (0.0, 0.90), (0.0, CUT)], 0, n)
        p.box("accent" if kind != "mark" else "yellow", (0, n), (0.012, 0.03), (0.795, 0.845), 0, skip="lrb")
        for x in range(0, n, 2):
            w = min(2, n - x)
            armour(p, "metal", x + 0.03, 0.05, x + w - 0.03, 0.76, 0.08, 0.03, 0.0, 0.012, 1, STEEL * (0.95 if x % 4 else 0.8))
        if kind == "lamp":
            for a in (0.35, 1.25):
                p.box("dark", (a - 0.03, a + 0.43), (-0.002, 0.01), (0.36, 0.48), 0, skip="lrb")
                p.box("emit_b", (a, a + 0.40), (-0.006, 0.01), (0.39, 0.45), 0, skip="b")
        elif kind == "vent":
            for i in range(5):
                p.box("dark", (0.5, 1.5), (-0.002, 0.01), (0.18 + i * 0.10, 0.23 + i * 0.10), 0, skip="lrudb")
        elif kind == "mark":
            for i in range(5):
                a = 0.60 + i * 0.16
                p.flat("yellow", [(a, 0.26), (a + 0.08, 0.26), (a + 0.22, 0.54), (a + 0.14, 0.54)], 0, -0.003, 0)
        elif kind == "case":
            armour(p, "primary", 0.30, 0.16, 1.05, 0.66, 0.06, 0.01, -0.012, 0.008, 1)
            p.plate("dark", 1.20, 0.30, 1.62, 0.52, -0.002, 0.03)
            p.plate("emit_a", 1.24, 0.34, 1.34, 0.48, -0.005, 0.01, shade=0.4)


for n in (1, 2, 4):
    piece(f"face.low.{n}", (n, 0, CUT), "Cut wall face for the near side of the game camera")(lambda p, n=n: low(p, n))
for kind, note in dict(lamp="two floor lamps", vent="an air grille", mark="yellow slashes", case="a service case").items():
    piece(f"face.low.{kind}.2", (2, 0, CUT), "Cut wall face with " + note + " on its back", ("light",))(lambda p, kind=kind: low(p, 2, kind))


# ---- wall equipment --------------------------------------------------------------------------------
def niche(p, w=2, top=H, lamp=True):
    """A dark recess in a pale frame; its contents stay behind the face of the plates."""
    sheet(p, 0, w, top - 0.5)
    cap(p, 0, w, top)
    p.box("dark", (0, w), (-0.11, -BACK), (0, 0.10), 0, skip="lrb")
    for a, b in ((0.03, 0.19), (w - 0.19, w - 0.03)):
        armour(p, "primary", a, 0.42, b, top - 0.62, 0.04, front=PANEL, bevel=0.03)
        armour(p, "metal", a, 0.12, b, 0.38, 0.03, bevel=0.015, shade=STEEL * 0.72)
    armour(p, "primary", 0.21, top - 1.02, w - 0.21, top - 0.62, 0.05, front=PANEL, bevel=0.03)
    if lamp:
        bar_lamp(p, w / 2 - 0.42, w / 2 + 0.42, top - 1.08, -0.11, 0.05)


@piece("bay.power.2", (2, 0, H), "Wall bay: switchboard with breaker rows and a main switch", ("light",))
def _(p):
    niche(p)
    armour(p, "metal", 0.24, 0.42, 1.12, 2.84, 0.05, -BACK, -0.150, 0.012, 1, STEEL * 1.1)
    armour(p, "metal", 1.16, 0.42, 1.76, 2.84, 0.05, -BACK, -0.150, 0.012, 1, STEEL * 0.8)
    for i in range(4):
        z = 2.42 - i * 0.40
        p.plate("dark", 0.31, z, 1.05, z + 0.28, -0.152, 0.02)
        for k in range(6):
            x = 0.345 + k * 0.115
            p.box("metal", (x, x + 0.085), (-0.163, -0.152), (z + 0.04, z + 0.20), 0, skip="b", shade=0.7)
            p.plate("emit_b" if (i * 5 + k * 3) % 7 else "emit_a", x + 0.02, z + 0.225, x + 0.065, z + 0.25, -0.154, 0)
    p.plate("dark", 0.31, 0.52, 1.05, 1.02, -0.152, 0.03)
    for k in range(5):
        p.box("metal", (0.36, 1.0), (-0.160, -0.152), (0.57 + k * 0.085, 0.60 + k * 0.085), 0, skip="b", shade=0.3)
    # Main switch and a meter.
    p.plate("dark", 1.24, 2.16, 1.68, 2.72, -0.152, 0.03)
    p.plate("emit_a", 1.27, 2.36, 1.65, 2.68, -0.155, 0.02, shade=0.3)
    for k, h in enumerate((0.10, 0.18, 0.14, 0.24, 0.20)):
        p.plate("emit_a", 1.30 + k * 0.068, 2.40, 1.345 + k * 0.068, 2.40 + h, -0.157, 0)
    p.cylinder_front("dark", 1.46, 1.62, 0.17, -0.150, 0.006, 12)
    p.box("accent", (1.43, 1.49), (-0.164, -0.152), (1.50, 1.78), 0.004, skip="b")
    for z in (0.62, 0.86, 1.10):
        p.box("dark", (1.24, 1.68), (-0.160, -0.15), (z, z + 0.05), 0, skip="b")


@piece("bay.pipes.2", (2, 0, H), "Wall bay: risers for air, water and coolant with valves")
def _(p):
    niche(p, lamp=False)
    for x, r, slot, shade in ((0.40, 0.052, "yellow", 1), (0.62, 0.052, "metal", 0.6), (0.84, 0.052, "trim", 1), (1.10, 0.036, "metal", 0.4), (1.24, 0.036, "metal", 0.4), (1.56, 0.075, "metal", 0.5)):
        p.tube(slot, [(x, -0.10, 0.0), (x, -0.10, H - 1.0)], r, 8, caps=False, shade=shade)
        for z in (0.55, 1.62, 2.66):
            p.tube("dark", [(x, -0.10, z), (x, -0.10, z + 0.08)], r + 0.013, 8)
    for x, z in ((0.40, 1.22), (0.84, 2.10), (1.56, 1.22)):
        p.tube("red" if x != 0.40 else "metal", [(x, -0.150, z), (x, -0.164, z)], 0.095, 10, shade=0.9)
    p.box("metal", (0.24, 1.76), (-0.09, -BACK), (0.56, 0.62), 0, skip="b", shade=0.4)
    p.box("metal", (0.24, 1.76), (-0.09, -BACK), (2.67, 2.73), 0, skip="b", shade=0.4)


@piece("bay.vent.2", (2, 0, H), "Wall bay: large air grille")
def _(p):
    niche(p)
    p.plate("dark", 0.24, 0.42, 1.76, 2.84, -BACK - 0.004, 0.06)
    for i in range(12):
        z = 0.50 + i * 0.193
        p.prism("metal", [(-0.085, z + 0.13), (-0.150, z), (-0.135, z), (-0.080, z + 0.115)], 0.26, 1.74, "x", 0, shade=STEEL)
    for x in (0.72, 1.24):
        p.box("metal", (x, x + 0.04), (-0.156, -0.08), (0.42, 2.84), 0, skip="budb", shade=STEEL * 0.7)


def medical_mark(p, x, z, half, y, slot="mint"):
    """The Sidereal medical mark: a diamond over an open V. It replaces every cross; never redraw or turn it."""
    for shape in (((-1, 0.2), (0, -0.9), (0, -0.33), (-0.48, 0.2)), ((0, -0.9), (1, 0.2), (0.48, 0.2), (0, -0.33)), ((0, 0.08), (0.42, 0.5), (0, 0.92), (-0.42, 0.5))):
        p.flat(slot, [(x + a * half, z + b * half) for a, b in shape], 0, y, 0)


@piece("bay.fire.2", (2, 0, H), "Wall bay: fire bottles, first aid case and an alarm button", ("light",))
def _(p):
    niche(p)
    armour(p, "metal", 0.24, 0.42, 1.76, 2.84, 0.05, -BACK, -0.085, 0, 1, GRAPHITE)
    for x in (0.46, 0.80):
        p.tube("red", [(x, -0.105, 0.62), (x, -0.105, 1.24)], 0.058, 10)
        p.tube("dark", [(x, -0.105, 1.24), (x, -0.105, 1.32)], 0.026, 6)
        p.box("dark", (x - 0.09, x + 0.02), (-0.13, -0.10), (1.31, 1.345), 0)
        for z in (0.72, 1.08):
            p.box("metal", (x - 0.075, x + 0.075), (-0.160, -0.09), (z, z + 0.035), 0, skip="b", shade=0.5)
    armour(p, "primary", 1.08, 0.72, 1.66, 1.24, 0.06, -0.085, -0.155, 0.012, 1)
    p.plate("dark", 1.16, 0.77, 1.58, 1.19, -0.157, 0.05)
    medical_mark(p, 1.37, 0.98, 0.15, -0.162)
    p.plate("dark", 0.34, 1.62, 1.66, 2.70, -0.087, 0.05)
    p.plate("emit_b", 0.40, 1.68, 1.60, 1.72, -0.090, 0)
    p.cylinder_front("red", 1.36, 2.18, 0.12, -0.087, 0.03, 12)
    p.socket("sign.plate", 0.76, -0.09, 2.2, [0.7, 0.8])


@piece("bay.screen.2", (2, 0, H), "Wall bay: status screen; code draws the picture", ("light",))
def _(p):
    niche(p)
    armour(p, "metal", 0.24, 0.42, 1.76, 1.16, 0.05, -BACK, -0.140, 0.012, 1, STEEL * 0.72)
    grille(p, 0.36, 0.52, 0.5, 5, -0.140)
    frame_opening(p, 0.24, 1.22, 1.76, 2.84, 0.10, (-0.160, -BACK), band=0.05)
    p.plate("dark", 0.28, 1.26, 1.72, 2.80, -0.110, 0.06)
    p.plate("emit_a", 0.32, 1.30, 1.68, 2.76, -0.113, 0.05, shade=0.1)
    p.socket("screen", 1.0, -0.116, 2.03, [1.36, 1.46])


@piece("bay.battery.2", (2, 0, H), "Wall bay: rack of battery cells", ("light",))
def _(p):
    niche(p)
    for i in range(3):
        z = 0.44 + i * 0.80
        p.box("metal", (0.24, 1.76), (-0.150, -BACK), (z, z + 0.05), 0, skip="b", shade=STEEL)
        for k in range(4):
            x = 0.27 + k * 0.375
            armour(p, "secondary", x, z + 0.07, x + 0.335, z + 0.72, 0.04, -BACK, -0.145, 0.012)
            p.plate("accent", x + 0.05, z + 0.56, x + 0.285, z + 0.62, -0.147, 0)
            for q in range(4):
                p.plate("emit_a" if q < 3 or (i + k) % 3 else "emit_b", x + 0.06 + q * 0.058, z + 0.17, x + 0.10 + q * 0.058, z + 0.20, -0.147, 0)
            p.box("dark", (x + 0.10, x + 0.235), (-0.162, -0.145), (z + 0.36, z + 0.40), 0, skip="b")


@piece("bay.riser.2", (2, 0, H), "Wall bay: cable riser between decks, bundles in clamps")
def _(p):
    niche(p, lamp=False)
    for i, (slot, shade) in enumerate((("dark", 1), ("accent", 1), ("dark", 1), ("metal", 0.35), ("trim", 1), ("dark", 1), ("metal", 0.35), ("accent", 1), ("dark", 1))):
        x = 0.33 + i * 0.167
        p.tube(slot, [(x, -0.112, 0.0), (x, -0.112, H - 1.0)], 0.036 + 0.012 * (i % 2), 6, caps=False, shade=shade)
    for z in (0.60, 1.50, 2.40):
        p.box("metal", (0.24, 1.76), (-0.164, -BACK), (z, z + 0.11), 0.01, skip="b", shade=STEEL)
        bolts(p, [(x, z + 0.055) for x in (0.32, 1.0, 1.68)], -0.164, 0.02, shade=0.8)


for n in (2, 4):

    @piece(f"face.case.{n}", (n, 0, H), "Wall face behind built-in cases: dark below, pale print band above")
    def _(p, n=n):
        sheet(p, 0, n, H - 0.5)
        cap(p, 0, n)
        armour(p, "primary", 0.02, 2.62, n - 0.02, H - 0.62, 0.10, front=PANEL, bevel=0.034)

    @piece(f"face.case.tall.{n}", (n, 0, TALL), "Tall wall face behind built-in cases")
    def _(p, n=n):
        sheet(p, 0, n, TALL - 0.5)
        cap(p, 0, n, TALL)
        armour(p, "primary", 0.02, 2.72, n - 0.02, TALL - 0.62, 0.12, front=PANEL, bevel=0.034)


# ---- pilaster and corners ----------------------------------------------------------------------------
@piece("face.rib.1", (1, 0, H), "Pilaster: two armoured ribs and the light channel, 0.3 m deep", ("light",))
def _(p):
    sheet(p, 0, 1, H - 0.4)
    cap(p, 0, 1)
    for x0, x1 in ((0.06, 0.37), (0.63, 0.94)):
        p.prism("metal", [(0, 0), (-0.30, 0), (-0.30, 0.74), (-0.24, 0.98), (0, 0.98)], x0, x1, "x", 0.03, 1, STEEL * 0.72)
        p.prism("primary", [(0, 1.18), (-0.25, 1.18), (-0.23, 2.84), (0, 2.84)], x0, x1, "x", 0.035, 1)
        p.prism("secondary", [(0, 2.88), (-0.23, 2.88), (-0.30, 3.20), (-0.30, 3.80), (-0.18, H + 0.02), (0, H + 0.02)], x0, x1, "x", 0.035, 1)
    p.box("accent", (0.04, 0.96), (-0.27, -0.05), (1.02, 1.15), 0.02, skip="b")
    p.box("metal", (0.37, 0.63), (-0.18, -0.05), (0, H - 0.3), 0, skip="blrd", shade=GRAPHITE)
    p.box("dark", (0.02, 0.98), (-0.315, -0.05), (0, 0.10), 0.015, skip="bd")
    for z0, z1 in ((1.36, 1.98), (2.12, 2.74)):
        p.box("emit_b", (0.45, 0.55), (-0.205, -0.17), (z0, z1), 0.01, skip="b")
    p.light(0.5, -0.4, 2.05, "emit_b", 10, 0.25)


def quoin(c, d):
    """Plan outline of a corner post: the wall corner is the origin, the room lies at -X, -Y."""
    return [(0, 0), (-d, 0), (-d, -c), (-c, -d), (0, -d)]


for name, top in (("post.corner", H), ("post.corner.tall", TALL)):

    @piece(name, (0, 0, top), "Inside corner post with a lamp on its 45 degree face; the corner is at the back right", ("light",))
    def _(p, top=top):
        p.prism("secondary", quoin(0.17, 0.30), 0, top + 0.015, "z", 0.02, 1, skip_ends="0")
        p.prism("metal", quoin(0.18, 0.325), 0, 0.98, "z", 0.025, 1, STEEL * 0.72, skip_ends="0")
        p.prism("accent", quoin(0.176, 0.312), 1.02, 1.13, "z", 0, 1, skip_ends="01")
        with p.at(-0.235, -0.235, 0, -pi / 4):
            p.box("dark", (-0.055, 0.055), (-0.012, 0.03), (1.28, top - 0.75), 0.006, skip="b")
            p.box("emit_b", (-0.026, 0.026), (-0.026, 0.0), (1.36, top - 0.83), 0.006, skip="b")
        p.light(-0.45, -0.45, 2.1, "emit_b", 7, 0.25)


@piece("post.corner.low", (0, 0, CUT), "Cut corner post")
def _(p):
    p.prism("metal", quoin(0.18, 0.325), 0, 0.98, "z", 0.025, 1, STEEL * 0.72, skip_ends="0")
    p.prism("secondary", quoin(0.17, 0.31), 0.98, CUT + 0.015, "z", 0.015, 1, skip_ends="0")


@piece("post.end", (0, 0, H), "Closes a free wall end or an outside corner")
def _(p):
    p.box("secondary", (-0.18, 0.18), (-0.18, 0.18), (0, H + 0.015), 0.035, 1, skip="d")
    p.box("metal", (-0.20, 0.20), (-0.20, 0.20), (0, 0.98), 0.03, skip="d", shade=STEEL * 0.72)
    p.box("accent", (-0.19, 0.19), (-0.19, 0.19), (1.02, 1.13), 0, skip="ud")


@piece("post.end.low", (0, 0, CUT), "Cut wall end")
def _(p):
    p.box("metal", (-0.20, 0.20), (-0.20, 0.20), (0, 0.98), 0.03, skip="d", shade=STEEL * 0.72)
    p.box("secondary", (-0.18, 0.18), (-0.18, 0.18), (0.98, CUT + 0.015), 0.02, 1, skip="d")


# ---- glass ---------------------------------------------------------------------------------------------
def glazing(p, w, sill, head):
    """Fixed glass in chamfered frames, one face. Origin at the left end, like a wall."""
    sheet(p, 0, w, H - 0.5, head)
    cap(p, 0, w)
    armour(p, "primary", 0.03, head + 0.06, w - 0.03, H - 0.62, 0.06, front=PANEL, bevel=0.025)
    bar_lamp(p, w / 2 - 0.4, w / 2 + 0.4, head - 0.03, -0.17, 0.05)
    if sill > 0.5:
        sheet(p, 0, w, sill)
        dado(p, 0, w, sill - 0.10)
    else:
        p.box("metal", (0, w), (-0.11, 0.0), (0, sill), 0.015, skip="lrdb", shade=STEEL * 0.72)
    band, cut, step = (0.08, 0.20, 2) if sill > 0.5 else (0.05, 0.10, 1)
    n = max(1, round(w / step))
    for i in range(n):
        a, b = w * i / n, w * (i + 1) / n
        inner = frame_opening(p, a + 0.01, sill + 0.01, b - 0.01, head, cut, (-0.17, 0.0), band=band)
        p.pane([(x, -0.02, z) for x, z in inner])


for w in (1, 2, 3, 4):
    piece(f"face.window.{w}", (w, 0, H), "Window face over a solid sill")(lambda p, w=w: glazing(p, w, 0.96, 2.90))
    piece(f"face.glass.{w}", (w, 0, H), "Glass wall face from floor to header in slim black frames")(lambda p, w=w: glazing(p, w, 0.14, 2.90))


# ---- rails -----------------------------------------------------------------------------------------------
for n in (1, 2, 4):

    @piece(f"rail.{n}", (n, 0, CUT), "Balcony rail: pale kick plate, glass and a lit handrail; finished on both sides")
    def _(p, n=n):
        p.prism("metal", octagon(-0.09, 0, 0.09, 0.16, (0, 0, 0.03, 0.03)), 0, n, "x", 0, 1, STEEL * 0.72, skip_ends="01")
        p.prism("secondary", octagon(-0.055, 1.0, 0.055, 1.10, 0.025), 0, n, "x", 0, 1, skip_ends="01")
        p.box("emit_b", (0.12, n - 0.12), (-0.012, 0.012), (0.984, 1.0), 0, skip="lru")
        posts = {1: [0.5], 2: [0.5, 1.5], 4: [0.5, 2.0, 3.5]}[n]
        for x in posts:
            p.box("primary", (x - 0.05, x + 0.05), (-0.045, 0.045), (0.16, 1.0), 0.012, skip="ud")
        edges = [0] + posts + [n]
        for a, b in zip(edges, edges[1:]):
            l, r = a + (0.05 if a in posts else 0), b - (0.05 if b in posts else 0)
            p.face("glass", [(l, 0, 0.17), (r, 0, 0.17), (r, 0, 0.98), (l, 0, 0.98)])
            p.face("glass", [(r, 0, 0.17), (l, 0, 0.17), (l, 0, 0.98), (r, 0, 0.98)])

    @piece(f"edge.deck.{n}", (n, 0, 1), "Cut face of the deck: service floor with pipes and trays; the drop is at -Y")
    def _(p, n=n):
        p.box("secondary", (0, n), (-0.16, 0.10), (-0.22, 0.0), 0.02, 1, skip="lrb")
        p.face("dark", [(0, 0.05, -1.0), (n, 0.05, -1.0), (n, 0.05, -0.2), (0, 0.05, -0.2)])
        p.box("secondary", (0, n), (-0.16, 0.0), (-1.02, -0.86), 0.02, 1, skip="lrb")
        for x in range(0, n, 2):
            p.box("secondary", (x + 0.02, x + 0.24), (-0.12, 0.05), (-0.9, -0.18), 0, skip="bud")
        for i, (slot, r) in enumerate((("metal", 0.07), ("accent", 0.05), ("trim", 0.06), ("metal", 0.045))):
            p.tube(slot, [(0, -0.03, -0.32 - i * 0.15), (n, -0.03, -0.32 - i * 0.15)], r, 6, caps=False)


@piece("rail.post", (0, 0, CUT), "Rail corner and end post")
def _(p):
    p.box("secondary", (-0.08, 0.08), (-0.08, 0.08), (0, 1.13), 0.025, 1, skip="d")
    p.box("emit_b", (-0.085, 0.085), (-0.085, 0.085), (0.92, 0.95), 0, skip="ud")
