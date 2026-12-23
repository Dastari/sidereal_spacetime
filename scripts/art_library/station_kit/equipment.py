"""What stands on the roof mounts of a station: radiators, solar panels, aerials. One piece for each ship component
of the size XXL, on whole plates of the roof (4 m), so that it can be recognised from another ship. Each lies round
the origin, its foot at Z=0. Radiators and solar panels lie edge to edge and make one large bank or field."""

from math import cos, pi, sin

from hull import PALE
from rooftops import WEATHERED
from roofs import slab
from structure import GRAPHITE, STEEL, octagon, piece


def footing(p, w, d, cut):
    """The mount frame of the ships in the size of a station: a graphite pad, eight pale shoes, four lamps."""
    slab(p, "metal", -w / 2 + 0.1, -d / 2 + 0.1, w / 2 - 0.1, d / 2 - 0.1, cut, 0, 0.30, 0.08, GRAPHITE * 1.3)
    slab(p, "secondary", -w / 2 + 0.45, -d / 2 + 0.45, w / 2 - 0.45, d / 2 - 0.45, cut, 0.26, 0.62, 0.12)
    for turn in range(4):
        half, wide = (d if turn % 2 == 0 else w) / 2, (w if turn % 2 == 0 else d) * 0.17
        with p.at(turn=turn * pi / 2):
            for side in (-1, 1):
                x = side * wide * 1.25
                p.prism("primary", [(x - wide, half - 1.15), (x + wide, half - 1.15), (x + wide * 0.86, half - 0.12), (x - wide * 0.86, half - 0.12)], 0.05, 0.80, "z", 0.10, 1, PALE, skip_ends="0")
            p.box("emit_a", (-0.5, 0.5), (half - 0.62, half - 0.44), (0.60, 0.68), 0, skip="d")


def radiator_panel(p):
    """4 x 16 m: two slopes of broad blades from a ridge pipe down to the headers, which meet those of the next one."""
    p.box("metal", (-2, 2), (-7.85, 7.85), (0, 0.22), 0.04, 1, skip="dlr", shade=GRAPHITE * 1.3)
    ridge, eave, far = 2.45, 0.62, 7.35
    p.prism("metal", [(-far, 0.2), (far, 0.2), (far, eave - 0.18), (0, ridge - 0.18), (-far, eave - 0.18)], -2, 2, "x", 0, 1, GRAPHITE * 1.5, skip_ends="01")
    for i in range(5):
        x = -1.6 + i * 0.8
        for side in (-1, 1):
            blade = [(side * far, eave - 0.2), (side * 0.15, ridge - 0.25), (side * 0.15, ridge + 0.22), (side * far, eave + 0.27)]
            p.prism("primary", blade if side > 0 else blade[::-1], x - 0.25, x + 0.25, "x", 0.04, 1, WEATHERED * 1.35)
    p.tube("accent", [(-2, 0, ridge + 0.20), (2, 0, ridge + 0.20)], 0.36, 8 if p.lod else 12, caps=False)
    for side in (-1, 1):
        y = side * 7.55
        p.tube("accent", [(-2, y, 0.72), (2, y, 0.72)], 0.30, 8 if p.lod else 12, caps=False)
        p.box("secondary", (-2, -1.72), sorted((y - side * 0.45, y + side * 0.30)), (0, 1.12), 0.06, 1, skip="d")
        p.box("secondary", (1.72, 2), sorted((y - side * 0.45, y + side * 0.30)), (0, 1.12), 0.06, 1, skip="d")
        mid = lambda y, up: (side * y, eave + (ridge - eave) * (1 - y / far) + up)
        band = [mid(4.05, 0.1), mid(3.35, 0.1), mid(3.35, 0.40), mid(4.05, 0.40)]
        p.prism("secondary", band if side > 0 else band[::-1], -2, 2, "x", 0, 1, skip_ends="01")


@piece("roof.equip.radiator.xxl", (16, 16, 3), "Radiator bank of a station: four panels side by side, with a ridge pipe and two headers")
def _(p):
    for x in (-6, -2, 2, 6):
        with p.at(x):
            radiator_panel(p)


def solar_panel(p):
    """8 x 16 m: two tables of large cells, tilted to the south."""
    p.box("metal", (-4, 4), (-7.9, 7.9), (0, 0.08), 0, skip="dlr", shade=GRAPHITE * 1.2)
    low, high, back = 0.42, 1.75, 0.20
    for y0 in (-7.7, 0.3):
        y1 = y0 + 7.0
        at = lambda y, up=0.0: low + (high - low) * (y - y0) / (y1 - y0) + up
        p.prism("primary", [(y0, at(y0, -back)), (y1, at(y1, -back)), (y1, at(y1)), (y0, at(y0))], -3.94, 3.94, "x", 0.06, 1, PALE)
        for x in (-2.6, 2.6):
            p.box("secondary", (x - 0.25, x + 0.25), (y1 - 0.9, y1 - 0.4), (0.05, high - 0.3), 0.04, 1, skip="d")
            p.box("secondary", (x - 0.35, x + 0.35), (y0 + 0.1, y0 + 0.9), (0.05, low), 0.04, 1, skip="d")
        for side in (-1, 1):
            for i in range(2):
                for j in range(4):
                    # A broad pale spine divides the table, narrow gaps the cells.
                    a = 0.22 + i * 1.78
                    b, x0, x1 = a + 1.68, side * a, side * (a + 1.68)
                    x0, x1 = min(x0, x1), max(x0, x1)
                    u0, u1 = y0 + 0.25 + j * 1.645, y0 + 0.25 + j * 1.645 + 1.545
                    p.face("emit_a", [(x0, u0, at(u0, 0.02)), (x1, u0, at(u0, 0.02)), (x1, u1, at(u1, 0.02)), (x0, u1, at(u1, 0.02))], shade=0.15 if (i + j + (side > 0)) % 2 else 0.095)


@piece("roof.equip.solar.xxl", (16, 16, 2), "Solar field of a station: two panels of two tables each. Side by side they make one larger field")
def _(p):
    for x in (-4, 4):
        with p.at(x):
            solar_panel(p)


@piece("roof.equip.radar.xxl", (16, 16, 12), "Great radar dish of a station, fourteen metres across, on an armoured turntable", ("light",))
def _(p):
    footing(p, 16, 16, 3.4)
    n = 40  # the far version halves it
    p.lathe("primary", [(5.0, 0.60), (5.0, 1.40), (4.5, 1.85), (0, 1.85)], (0, 0), n, shade=WEATHERED * 1.2, sharp=0.5)
    p.lathe("accent", [(5.06, 0.82), (5.06, 1.16), (4.98, 1.16)], (0, 0), n)
    for side in (-1, 1):
        x = side * 3.0
        p.prism("secondary", [(-2.6, 1.8), (2.4, 1.8), (1.0, 4.9), (-0.6, 4.9)], x - 0.55, x + 0.55, "x", 0.16, 1)
        p.cylinder("primary", (side * 6.3, 5.2), 0.95, (0.55, 2.5), 8 if p.lod else 14, 0.2, shade=WEATHERED * 1.2)
    p.box("secondary", (-2.1, 2.1), (1.5, 4.3), (1.7, 3.6), 0.22, 1, skip="d")
    with p.at(0, -0.1, 5.1, 0, 0.60):
        curve = lambda r: 2.15 * (r / 7.0) ** 2
        steps = (7.0, 5.6, 4.0, 2.1, 0.0)
        p.lathe("primary", [(r, curve(r)) for r in steps], (0, 0), n, shade=WEATHERED * 1.55, sharp=0.2)
        p.lathe("secondary", [(0, -0.7), (2.6, -0.4), (5.6, 0.9), (7.2, 1.95), (7.0, 2.15)], (0, 0), n, sharp=0.2)
        p.lathe("accent", [(7.30, 1.92), (7.30, 2.34), (6.92, 2.32), (6.92, 2.1)], (0, 0), n)
        # Two dark rings and the hub let it read as a dish and not as a white disc.
        for r, w in ((4.75, 0.16), (2.35, 0.13)):
            p.lathe("metal", [(r + w, curve(r + w) + 0.03), (r - w, curve(r - w) + 0.03)], (0, 0), n, shade=GRAPHITE * 2.2, sharp=0.2)
        p.cylinder("secondary", (0, 0), 0.85, (0, 0.55), 8 if p.lod else 14, 0.1)
        for a in range(3):
            t = 2 * pi * a / 3 + pi / 2
            p.tube("secondary", [(5.4 * cos(t), 5.4 * sin(t), curve(5.4)), (0, 0, 6.0)], 0.17, 6)
        p.cylinder("accent", (0, 0), 0.72, (5.5, 6.7), 8 if p.lod else 14, 0.12)
        p.cylinder("emit_a", (0, 0), 0.30, (6.68, 6.85), 8, 0)
    p.light(0, -6.5, 2.4, "emit_a", 40, 0.6)


@piece("roof.equip.beacon.xxl", (8, 8, 16), "Mast group of a station: one tall mast and a shorter one with flat aerials, and a white radome beside them", ("light",))
def _(p):
    footing(p, 8, 8, 1.7)
    n = 10 if p.lod else 18

    def mast(x, y, top, r, aerials):
        ring = lambda s: octagon(x - s, y - s, x + s, y + s, s * 0.55)
        p.lathe("primary", [(r * 2.7, 0.60), (r * 2.5, 1.5), (r * 1.4, 2.6), (0, 2.6)], (x, y), n, shade=PALE, sharp=0.4)
        p.prism("secondary", ring(r), 2.4, top * 0.62, "z", 0.05, 1, skip_ends="0")
        p.prism("primary", ring(r * 0.68), top * 0.62, top * 0.90, "z", 0.05, 1, PALE, skip_ends="0")
        p.prism("accent", ring(r * 1.35), top * 0.60, top * 0.60 + 0.5, "z", 0.08, 1)
        for z, reach, half in aerials:
            for turn in range(4):
                with p.at(x, y, 0, turn * pi / 2 + pi / 4):
                    p.box("metal", (-0.10, 0.10), (-reach, 0), (z - 0.10, z + 0.10), 0, skip="b", shade=STEEL)
                    p.box("primary", (-0.42, 0.42), (-reach - 0.24, -reach), (z - half, z + half), 0.07, 1, PALE)
        p.cylinder("metal", (x, y), 0.09, (top * 0.88, top - 0.3), 6, 0, shade=0.6)
        p.cylinder("emit_a", (x, y), 0.26, (top - 0.36, top), 8, 0.05)

    mast(-1.3, 1.3, 16, 0.62, ((7.4, 1.5, 0.95), (11.4, 1.2, 0.85)))
    mast(1.9, 1.9, 10.5, 0.46, ((5.2, 1.15, 0.75),))
    # A round white cover over an aerial: the shape one knows from afar.
    z, r = 2.35, 1.75
    dome = [(r * cos(a), z + r * sin(a)) for a in [-0.95 + k * (pi / 2 + 0.95) / 8 for k in range(8)]] + [(0, z + r)]
    p.lathe("primary", dome[::-1], (1.2, -1.75), n, shade=WEATHERED * 1.55, sharp=0.1)
    p.lathe("secondary", [(1.45, 0.55), (1.45, 1.05), (1.1, 1.2)], (1.2, -1.75), n)
    p.lathe("accent", [(r + 0.02, z - 0.13), (r + 0.02, z + 0.13)], (1.2, -1.75), n)
    p.light(-1.3, -1.0, 3.4, "emit_a", 24, 0.5)


@piece("roof.tanks.8x4", (8, 4, 2), "Two long pressure tanks in heavy cradles: the stores of the rooms below")
def _(p):
    slab(p, "metal", 0.10, 0.10, 7.9, 3.9, 0.45, 0, 0.18, 0.05, GRAPHITE * 1.3)
    n = 12 if p.lod else 18
    for k, y in enumerate((1.10, 2.90)):
        r, z = 0.80, 1.02
        with p.at(4, y, z):
            ring = lambda x, s: [(x, r * s * cos(2 * pi * q / n), r * s * sin(2 * pi * q / n)) for q in range(n)]
            p.tube("primary", [(-2.75, 0, 0), (2.75, 0, 0)], r, n, caps=False, shade=WEATHERED * 1.2)
            for side in (-1, 1):
                steps = [ring(side * x, s) for x, s in ((2.75, 1), (3.12, 0.86), (3.34, 0.50))]
                for a, b in zip(steps, steps[1:]):
                    for q in range(n):
                        f = [a[q], a[(q + 1) % n], b[(q + 1) % n], b[q]]
                        p.face("primary", f if side > 0 else f[::-1], shade=WEATHERED * 1.1)
                p.face("primary", steps[-1] if side > 0 else steps[-1][::-1], shade=WEATHERED)
            for x in (-1.9, 1.9):
                p.tube("secondary", [(x - 0.22, 0, 0), (x + 0.22, 0, 0)], r + 0.06, n)
            p.tube("accent", [(-0.45, 0, 0), (0.45, 0, 0)], r + 0.02, n)
    for x in (2.1, 5.9):
        p.box("secondary", (x - 0.30, x + 0.30), (0.25, 3.75), (0.15, 0.62), 0.06, 1, skip="d")
    p.box("metal", (3.6, 4.4), (1.75, 2.25), (0.15, 1.35), 0.05, 1, skip="d", shade=STEEL)
