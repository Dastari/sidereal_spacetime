"""Roofs: what a station shows from space. Layered armour on the 1 m grid, large forms first.

A roof piece has its deck surface at Z=0 and is placed one deck height above the room below. It is shown
outside and hidden while the player is inside, so nothing here is ever seen from a room."""

from math import cos, pi, radians, sin

from mesh import fillet
from signs import slashes_top
from structure import G, GRAPHITE, STEEL, bar_lamp, bars, grille, octagon, piece, sector, tiles


WEATHERED = 0.62  # roof plates are toned down: full panel white burns out under the flight light


def slab(p, slot, x0, y0, x1, y1, cut, z0, z1, bevel=0.10, shade=1.0):
    """A thick plate with 45 degree corners and a broad soft edge that catches the sun."""
    p.prism(slot, octagon(x0, y0, x1, y1, cut), z0, z1, "z", bevel, 2, shade, skip_ends="0")


def rivets_front(p, points, y):
    for x, z in points:
        p.cylinder_front("metal", x, z, 0.05, y, 0.015, 6, 0.4)


def rivets(p, points, z, r=0.055, shade=0.45):
    for x, y in points:
        p.flat("dark", [(x + r * cos(pi * q / 3), y + r * sin(pi * q / 3)) for q in range(6)], 0, 0, z, "top", 1)
        p.flat("metal", [(x + r * 0.7 * cos(pi * q / 3), y + r * 0.7 * sin(pi * q / 3)) for q in range(6)], 0, 0, z + 0.002, "top", shade)


@piece("roof.deck.4", (4, 4, 0), "Graphite roof deck, two broad plates")
def _(p):
    p.box("dark", (0, 4), (0, 4), (-0.3, -0.08), 0, skip="dlrfb")
    for i, s in enumerate((G * 0.92, G * 0.78)):
        p.box("metal", (0.02, 3.98), (i * 2 + 0.02, i * 2 + 1.98), (-0.15, 0), 0.03, skip="d", shade=s)


@piece("roof.deck.2", (2, 2, 0), "Graphite roof deck filler")
def _(p):
    p.box("dark", (0, 2), (0, 2), (-0.3, -0.08), 0, skip="dlrfb")
    p.box("metal", (0.02, 1.98), (0.02, 1.98), (-0.15, 0), 0.03, skip="d", shade=G * 0.85)


for w, d in ((4, 4), (8, 4), (4, 8)):

    def _armour(p, w=w, d=d):
        slab(p, "metal", 0.06, 0.06, w - 0.06, d - 0.06, 0.42, 0, 0.16, 0.05, GRAPHITE * 1.5)
        slab(p, "primary", 0.18, 0.18, w - 0.18, d - 0.18, 0.40, 0.14, 0.44, 0.09, WEATHERED)
        rivets(p, [(x, y) for x in (0.62, w - 0.62) for y in (1.05, d - 1.05)] + [(x, y) for x in (1.05, w - 1.05) for y in (0.62, d - 0.62)], 0.442)

    piece(f"roof.armour.{w}x{d}", (w, d, 1), "Raised armour plate on a graphite tray, calm enough for a huge number")(_armour)


@piece("roof.armour.split.4x4", (4, 4, 1), "Armour plate split at 45 degrees by a graphite seam")
def _(p):
    slab(p, "metal", 0.10, 0.10, 3.9, 3.9, 0.62, 0, 0.16, 0.05, GRAPHITE * 1.3)
    p.prism("primary", [(0.24, 0.82), (0.82, 0.24), (2.55, 0.24), (0.24, 2.55)], 0.14, 0.44, "z", 0.09, 2, WEATHERED, skip_ends="0")
    p.prism("primary", [(3.76, 0.24 + 0.58), (3.76, 3.18), (3.18, 3.76), (0.82, 3.76), (0.24, 3.18), (0.24, 2.95), (2.95, 0.24), (3.18, 0.24)], 0.14, 0.36, "z", 0.09, 2, WEATHERED * 0.8, skip_ends="0")


for n in (2, 4):

    def _edge(p, n=n):
        lip = [(-0.35, -0.95), (-0.35, -0.10), (0.15, 0.55), (0.72, 0.55), (0.98, 0.30), (0.98, 0.0), (0.0, 0.0), (0.0, -0.95)]
        p.box("metal", (0, n), (0.1, 0.9), (0.0, 0.42), 0, skip="lrdu", shade=GRAPHITE * 0.7)
        for x in range(0, n, 2):
            p.prism("secondary", lip, x + 0.02, x + 1.98, "x", 0.05, 2)
            p.box("metal", (x + 0.10, x + 1.90), (0.24, 0.68), (0.53, 0.575), 0.02, 1, skip="d", shade=STEEL)
            bar_lamp(p, x + 0.7, x + 1.3, -0.42, -0.35)
            p.light(x + 1, -0.8, -0.5, "emit_b", 14, 0.3)

    piece(f"roof.edge.{n}", (n, 1, 1), "Roof edge: chamfered lip with pale caps and edge lamps", ("light",))(_edge)

    def _side(p, n=n):
        """Outer wall below the roof lip: one calm armour belt, a dark window band and a graphite service belt."""
        p.box("metal", (0, n), (0.0, 0.3), (-6, -0.9), 0, skip="lrbud", shade=GRAPHITE * 0.8)
        p.prism("primary", octagon(0.06, -2.85, n - 0.06, -1.05, (0.10, 0.10, 0.34, 0.34)), -0.24, 0.0, "y", 0.07, 2, 0.75, skip_ends="1")
        rivets_front(p, [(x, z) for x in (0.45, n - 0.45) for z in (-2.6, -1.45)], -0.24)
        p.prism("secondary", octagon(0.02, -4.0, n - 0.02, -2.95, 0.12), -0.14, 0.0, "y", 0.04, 2, skip_ends="1")
        for i in range(n):
            if (i + n) % 3 != 1:
                p.prism("emit_b", octagon(i + 0.16, -3.74, i + 0.84, -3.24, 0.12), -0.146, -0.135, "y", 0, 1, 0.10, skip_ends="1")
            else:
                p.prism("dark", octagon(i + 0.16, -3.74, i + 0.84, -3.24, 0.12), -0.146, -0.135, "y", 0, skip_ends="1")
        p.prism("metal", octagon(0.06, -6, n - 0.06, -4.1, (0.0, 0.0, 0.10, 0.10)), -0.20, 0.0, "y", 0.05, 2, STEEL * 0.8, skip_ends="1")
        with p.at(0, 0, -5.3):
            grille(p, 0.4, 0, 1.0, 7, -0.20)
        p.box("emit_a", (0, n), (-0.20, -0.02), (-2.93, -2.87), 0, skip="lrb")
        if n == 4:
            p.prism("primary", octagon(1.8, -5.6, 3.7, -4.45, 0.24), -0.28, -0.1, "y", 0.05, 2, 0.85, skip_ends="1")

    piece(f"hull.side.{n}", (n, 0, 5), "Outer wall below the roof lip with a lit window band")(_side)


@piece("roof.edge.corner", (1, 1, 1), "Roof edge corner post with a navigation lamp", ("light",))
def _(p):
    p.prism("secondary", octagon(-0.42, -0.42, 1.0, 1.0, (0.5, 0.2, 0.2, 0.2)), -0.95, 0.66, "z", 0.08, 2)
    p.box("primary", (0.05, 0.72), (0.05, 0.72), (0.64, 0.74), 0.04, 2, skip="d")
    p.cylinder("dark", (0.38, 0.38), 0.17, (0.72, 0.84), 12, 0.02)
    p.lathe("emit_a", [(0.12, 0.83), (0.12, 0.93), (0.07, 1.0), (0, 1.02)], (0.38, 0.38), 12, sharp=0.4)


@piece("roof.trench.4", (4, 1, 0), "Service trench between armour plates: grating over amber light", ("light",))
def _(p):
    p.box("dark", (0, 4), (0, 1), (-0.5, -0.45), 0, skip="dlrfb")
    for y in ((0, 0.12), (0.88, 1.0)):
        p.box("metal", (0, 4), y, (-0.45, 0.03), 0.02, skip="dlr", shade=GRAPHITE * 1.5)
    bars(p, 0, 4, 0.12, 0.88, 0.20)
    for x in (1.0, 3.0):
        p.box("emit_b", (x - 0.45, x + 0.45), (0.42, 0.58), (-0.30, -0.18), 0.02, skip="d")
        p.box("metal", (x - 1.0, x - 0.9), (0.0, 1.0), (-0.1, 0.06), 0.02, skip="d", shade=GRAPHITE * 1.5)


@piece("roof.pipe.4", (4, 1, 1), "Pair of roof pipes on saddles")
def _(p):
    p.tube("accent", [(0, 0.34, 0.34), (4, 0.34, 0.34)], 0.16, 12, caps=False)
    p.tube("metal", [(0, 0.72, 0.24), (4, 0.72, 0.24)], 0.09, 10, caps=False, shade=0.55)
    for x in (0.7, 2.7):
        p.tube("dark", [(x - 0.09, 0.34, 0.34), (x + 0.09, 0.34, 0.34)], 0.19, 12)
        p.box("metal", (x - 0.12, x + 0.12), (0.08, 0.92), (0, 0.24), 0.03, 2, skip="d", shade=STEEL)


@piece("roof.pipe.corner", (1, 1, 1), "Roof pipe corner: elbow down through the deck")
def _(p):
    p.tube("accent", fillet([(0, 0.34, 0.34), (0.55, 0.34, 0.34), (0.55, 0.34, -0.1)], 0.3, steps=5), 0.16, 12)
    p.tube("metal", fillet([(0, 0.72, 0.24), (0.55, 0.72, 0.24), (0.55, 0.72, -0.1)], 0.18, steps=4), 0.09, 10, shade=0.55)
    p.cylinder("metal", (0.55, 0.34), 0.27, (0, 0.08), 12, 0.02, STEEL)


@piece("roof.vent.2", (2, 2, 1), "Louvred vent housing")
def _(p):
    p.box("metal", (0.1, 1.9), (0.1, 1.9), (0, 0.18), 0.03, skip="d", shade=GRAPHITE * 1.2)
    p.prism("primary", octagon(0.2, 0.2, 1.8, 1.8, 0.26), 0.12, 0.82, "z", 0.08, 2, skip_ends="0")
    p.plate("dark", 0.42, 0.42, 1.58, 1.58, 0.823, 0.08, "top")
    for i in range(6):
        y = 0.50 + i * 0.175
        with p.at(0, y, 0.83, 0, -0.5):
            p.box("metal", (0.48, 1.52), (0, 0.15), (0, 0.03), 0.01, shade=STEEL)


@piece("roof.machine.4x4", (4, 4, 2), "Machinery housing with two fans", ("light",))
def _(p):
    slab(p, "metal", 0.12, 0.12, 3.88, 3.88, 0.5, 0, 0.22, 0.05, GRAPHITE * 1.2)
    slab(p, "secondary", 0.35, 0.35, 3.65, 3.65, 0.55, 0.2, 1.35, 0.14)
    slab(p, "primary", 0.55, 2.30, 3.45, 3.45, 0.3, 1.30, 1.62, 0.08)
    for x in (1.22, 2.78):
        p.lathe("metal", [(0.66, 1.33), (0.66, 1.50), (0.60, 1.54), (0.56, 1.50), (0.56, 1.38)], (x, 1.34), 20, shade=STEEL)
        p.flat("dark", [(x + 0.56 * cos(2 * pi * i / 20), 1.34 + 0.56 * sin(2 * pi * i / 20)) for i in range(20)], 0, 0, 1.385, "top")
        for k in range(6):
            a = 2 * pi * k / 6
            q = [(0.10, a - 0.4), (0.53, a - 0.10), (0.53, a + 0.32), (0.10, a + 0.4)]
            p.flat("metal", [(x + r * cos(t), 1.34 + r * sin(t)) for r, t in q], 0, 0, 1.42, "top", 0.42)
        p.cylinder("accent", (x, 1.34), 0.14, (1.40, 1.50), 12, 0.02)
    with p.at(0, 0.35, 0):
        for x in (0.95, 1.95):
            grille(p, x, 0.55, 0.8, 5, 0)
    for i in range(3):
        a = 0.95 + i * 0.32
        p.flat("accent", [(a, 2.68), (a + 0.18, 2.68), (a + 0.40, 3.08), (a + 0.22, 3.08)], 0, 0, 1.625, "top")
    with p.at(0, 0.35, 0):
        bar_lamp(p, 1.3, 2.7, 1.15, 0.0)
    p.light(2, -0.2, 1.1, "emit_b", 14, 0.3)


@piece("roof.hatch.2", (2, 2, 1), "Roof hatch with wheel and grab rails")
def _(p):
    slab(p, "metal", 0.12, 0.12, 1.88, 1.88, 0.4, 0, 0.14, 0.04, GRAPHITE * 1.3)
    slab(p, "secondary", 0.35, 0.35, 1.65, 1.65, 0.34, 0.12, 0.36, 0.07)
    p.lathe("metal", [(0.36, 0.40), (0.40, 0.44), (0.36, 0.48), (0.32, 0.44), (0.36, 0.40)], (1, 1), 16, shade=0.7, sharp=0.2)
    for k in range(3):
        a = k * pi / 3
        p.tube("metal", [(1 - 0.36 * cos(a), 1 - 0.36 * sin(a), 0.44), (1 + 0.36 * cos(a), 1 + 0.36 * sin(a), 0.44)], 0.025, 6, shade=0.7)
    for x in (0.22, 1.78):
        p.tube("accent", fillet([(x, 0.6, 0.1), (x, 0.6, 0.42), (x, 1.4, 0.42), (x, 1.4, 0.1)], 0.1), 0.03, 6)


@piece("roof.skylight.4x4", (4, 4, 2), "Raised skylight: a glass ridge in a pale frame, the lit room dim behind it", ("light",))
def _(p):
    slab(p, "metal", 0.06, 0.06, 3.94, 3.94, 0.42, 0, 0.18, 0.05, GRAPHITE * 1.5)
    for x, y in (((0.3, 3.7), (0.3, 0.72)), ((0.3, 3.7), (3.28, 3.7)), ((0.3, 0.72), (0.72, 3.28)), ((3.28, 3.7), (0.72, 3.28))):
        p.box("primary", x, y, (0.15, 0.62), 0.09, 2, skip="d", shade=WEATHERED)
    for y0, z0, y1, z1 in ((0.70, 0.60, 2.0, 1.12), (3.30, 0.60, 2.0, 1.12)):
        at = lambda x, t, up=0.0: (x, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t + up)
        turn = lambda q: q if y0 < y1 else q[::-1]
        p.pane(turn([at(0.7, 0), at(3.3, 0), at(3.3, 1), at(0.7, 1)]))
        for x in (0.72, 1.36, 2.0, 2.64, 3.28):
            p.tube("metal", [(x, y0, z0), (x, y1, z1)], 0.045, 6, shade=GRAPHITE * 1.6)
    p.tube("metal", [(0.65, 2, 1.13), (3.35, 2, 1.13)], 0.07, 8, shade=GRAPHITE * 1.6)
    p.light(2, 2, 2.0, "emit_b", 8, 0.8)


@piece("roof.dome.6", (6, 6, 4), "Quarter of the Atrium dome: glass between ribs on an armoured ring", ("light",))
def _(p):
    p.prism("metal", sector(5.6, 6.4, 0, pi / 2, 12), 0, 0.3, "z", 0.05, 2, GRAPHITE * 1.3)
    for i in range(3):
        a0, a1 = radians(30 * i + 0.8), radians(30 * i + 29.2)
        p.prism("primary", sector(5.35, 6.2, a0, a1, 5), 0.26, 0.82, "z", 0.11, 2, skip_ends="0")
        m = radians(30 * i + 15)
        p.prism("emit_b", sector(6.19, 6.23, m - 0.12, m + 0.12, 3), 0.46, 0.56, "z", 0)
        p.light(6.7 * cos(m), 6.7 * sin(m), 0.5, "emit_b", 12, 0.3)
    for lo, hi in ((0, pi / 4), (pi / 4, pi / 2)):
        arc = [(6.05 * cos(lo + (hi - lo) * i / 9), 6.05 * sin(lo + (hi - lo) * i / 9)) for i in range(10)]
        p.flat("metal", arc + [(6, 6)], 0, 0, 0, "top", G * 0.85)
    n, R, H = 5, 5.4, 2.6
    ring = lambda k: (R * cos(pi / 2 * k / n), 0.72 + H * sin(pi / 2 * k / n))
    for k in range(n - 1):
        (r0, z0), (r1, z1) = ring(k), ring(k + 1)
        for j in range(6):
            a, b = pi / 2 * j / 6, pi / 2 * (j + 1) / 6
            p.face("glass", [(r0 * cos(a), r0 * sin(a), z0), (r0 * cos(b), r0 * sin(b), z0), (r1 * cos(b), r1 * sin(b), z1), (r1 * cos(a), r1 * sin(a), z1)])
        p.tube("metal", [(r1 * cos(pi / 2 * j / 12), r1 * sin(pi / 2 * j / 12), z1) for j in range(13)], 0.05 if k < n - 2 else 0.11, 6, shade=GRAPHITE * 1.8, caps=False)
    for j in range(4):
        a = radians(30 * j)
        if j == 3:
            continue
        p.tube("secondary", [(ring(k)[0] * cos(a), ring(k)[0] * sin(a), ring(k)[1]) for k in range(n)], 0.12, 8, caps=False)
    r, z = ring(n - 1)
    p.prism("secondary", [(0, 0)] + [(1.9 * cos(pi / 2 * j / 8), 1.9 * sin(pi / 2 * j / 8)) for j in range(9)], z - 0.08, z + 0.22, "z", 0.06, 2)
    p.prism("primary", [(0, 0)] + [(1.35 * cos(pi / 2 * j / 8), 1.35 * sin(pi / 2 * j / 8)) for j in range(9)], z + 0.2, z + 0.34, "z", 0.04, 2, skip_ends="0")
    p.light(1.5, 1.5, 0.4, "warm", 60, 1.0)


@piece("roof.mast.1", (1, 1, 7), "Aerial mast with a red lamp", ("light",))
def _(p):
    p.prism("metal", octagon(0.1, 0.1, 0.9, 0.9, 0.2), 0, 0.4, "z", 0.05, 2, GRAPHITE * 1.4)
    p.cylinder("secondary", (0.5, 0.5), 0.13, (0.35, 3.2), 10, 0.02)
    p.cylinder("metal", (0.5, 0.5), 0.06, (3.1, 6.2), 8, 0.01, STEEL)
    for z, w in ((2.6, 0.8), (4.2, 0.6), (5.2, 0.4)):
        p.tube("metal", [(0.5 - w, 0.5, z), (0.5 + w, 0.5, z)], 0.03, 6, shade=0.6)
    p.lathe("accent", [(0.09, 6.15), (0.11, 6.25), (0.07, 6.36), (0, 6.38)], (0.5, 0.5), 10, sharp=0.3)


@piece("roof.dish.2", (2, 2, 2), "Small tracking dish")
def _(p):
    p.prism("metal", octagon(0.3, 0.3, 1.7, 1.7, 0.3), 0, 0.3, "z", 0.05, 2, GRAPHITE * 1.4)
    p.cylinder("secondary", (1, 1), 0.28, (0.25, 0.9), 14, 0.04)
    with p.at(1, 1, 1.05, 0.7, 0.75):
        p.lathe("primary", [(0.0, -0.02), (0.45, 0.06), (0.85, 0.30), (0.89, 0.34), (0.82, 0.33), (0.42, 0.12), (0, 0.05)], sides=20, sharp=0.5)
        p.tube("metal", [(0, 0, 0.0), (0, 0, 0.62)], 0.035, 6, shade=0.6)
        p.cylinder("accent", (0, 0), 0.08, (0.55, 0.70), 8, 0.02)


@piece("roof.turret.4", (4, 4, 1), "Turret base with a keep-clear ring; takes a station gun")
def _(p):
    slab(p, "metal", 0.08, 0.08, 3.92, 3.92, 1.0, 0, 0.22, 0.05, GRAPHITE * 1.2)
    p.lathe("primary", [(1.5, 0.2), (1.5, 0.48), (1.38, 0.60), (1.05, 0.60), (1.0, 0.5)], (2, 2), 32, sharp=0.6)
    p.lathe("metal", [(1.0, 0.45), (0.98, 0.72), (0.90, 0.80), (0.0, 0.80)], (2, 2), 24, shade=STEEL)


@piece("mark.roof.turret", (4, 4, 0), "Keep-clear ring for a turret or a hatch")
def _(p):
    with p.at(2, 2, 0):
        for i in range(24):
            a = 2 * pi * i / 24
            p.flat("accent", [(r * cos(a + d), r * sin(a + d)) for r, d in ((1.58, 0.0), (1.58, 0.13), (1.80, 0.20), (1.80, 0.07))], 0, 0, 0, "top")


@piece("hull.buttress.1", (1, 1, 6), "Buttress on the outer wall: covers a joint every 8 m and carries an amber lamp", ("light",))
def _(p):
    rib = [(0.1, -6), (-0.55, -6), (-0.62, -5.2), (-0.62, -2.2), (-0.98, -1.5), (-0.98, 0.10), (-0.60, 0.68), (0.9, 0.68), (0.9, 0.3), (0.1, 0.3)]
    p.prism("secondary", rib, 0.10, 0.90, "x", 0.07, 2)
    p.prism("primary", [(-0.60, -5.1), (-0.70, -5.0), (-0.70, -2.35), (-0.60, -2.2)], 0.26, 0.74, "x", 0.03, 2, 0.75)
    p.prism("primary", [(-0.95, -1.30), (-1.06, -1.2), (-1.06, -0.1), (-0.95, 0.05)], 0.26, 0.74, "x", 0.03, 2, 0.75)
    p.box("emit_b", (0.44, 0.56), (-0.735, -0.69), (-4.5, -2.9), 0.01, skip="b")
    p.light(0.5, -1.2, -3.6, "emit_b", 24, 0.4)


# ---- roof print: read from the south, large enough for flight ------------------------------------
def number(text, cap):
    return lambda p: p.text("dark", text, 0, 0, 0.45, cap, "center", "top", resolution=3)


piece("print.roof.m1", (4, 4, 0), "Huge room code for an armour plate")(number("M1", 2.3))
piece("print.roof.name", (8, 2, 0), "Station name for armour plates")(number("KEYSTONE", 1.0))


@piece("print.roof.slashes", (3, 2, 0), "Three slashes for an armour plate")
def _(p):
    slashes_top(p, 0, 0, 1.5, 3, 0.45)


@piece("mark.roof.4", (4, 1, 0), "Hazard band for the roof, 0.6 m wide")
def _(p):
    p.box("dark", (0, 4), (0.15, 0.85), (-0.05, 0.012), 0.005, skip="d")
    for i in range(5):
        x = 0.02 + i * 0.8
        p.flat("accent", [(x, 0.20), (x + 0.38, 0.20), (min(4, x + 0.78 + 0.18), 0.80), (x + 0.58, 0.80)], 0, 0, 0.016, "top")
