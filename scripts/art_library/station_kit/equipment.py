"""What stands on the roof mounts of a station: radiators, solar panels, aerials. Each fills the tiles and stays
inside the box of its ship component (`ship-components.v1.json`) and lies round the origin, its foot at Z=0.
Radiators lie edge to edge: their headers meet, so a row of them reads as one large bank."""

from math import cos, pi, sin

from hull import PALE
from platforms import cut_square, roof_frame
from rooftops import WEATHERED
from roofs import slab
from structure import GRAPHITE, STEEL, octagon, piece


@piece("roof.equip.radiator.lg", (3, 3, 1.2), "Radiator of three by three tiles: fins tilted to the south between two headers that meet those of the next one")
def _(p):
    p.box("metal", (-1.5, 1.5), (-1.42, 1.42), (0, 0.16), 0.03, 1, skip="dlr", shade=GRAPHITE * 1.3)
    for x in (-1.42, 1.42):
        p.prism("secondary", [(-1.38, 0.12), (1.38, 0.12), (1.38, 0.86), (1.12, 0.94), (-1.16, 0.44), (-1.38, 0.34)], x - 0.08, x + 0.08, "x", 0.03, 1)
    # Broad blades, close together: from the height of the game it is one pale ribbed field.
    p.prism("metal", [(-1.05, 0.20), (1.05, 0.20), (1.05, 0.84), (-1.05, 0.36)], -1.3, 1.3, "x", 0, 1, GRAPHITE * 1.6)
    for i in range(9):
        x = -1.24 + i * 0.31
        p.prism("primary", [(-1.02, 0.36), (1.02, 0.84), (1.02, 1.08), (-1.02, 0.60)], x - 0.095, x + 0.095, "x", 0, 1, WEATHERED * 1.35)
    p.tube("accent", [(-1.5, 1.18, 0.98), (1.5, 1.18, 0.98)], 0.17, 9, caps=False)
    p.tube("accent", [(-1.5, -1.18, 0.42), (1.5, -1.18, 0.42)], 0.14, 8, caps=False)


@piece("roof.equip.solar.md", (2, 2, 0.65), "Solar panel of two by two tiles, tilted to the south on a low frame")
def _(p):
    p.box("metal", (-0.96, 0.96), (-0.92, 0.92), (0, 0.10), 0.03, 1, skip="d", shade=GRAPHITE * 1.3)
    low, high, back = 0.16, 0.52, 0.10
    p.prism("primary", [(-0.97, low - back), (0.97, high - back), (0.97, high), (-0.97, low)], -0.98, 0.98, "x", 0.03, 1, PALE)
    at = lambda x, y, up: (x, y, low + (high - low) * (y + 0.97) / 1.94 + up)
    for i in range(3):
        for j in range(3):
            x, y = -0.88 + i * 0.60, -0.87 + j * 0.59
            a, b = x + 0.56, y + 0.55
            p.face("emit_a", [at(x, y, 0.012), at(a, y, 0.012), at(a, b, 0.012), at(x, b, 0.012)], shade=0.20 if (i + j) % 2 else 0.14)


@piece("roof.equip.radar.lg", (3, 3, 2.7), "Radar: a broad curved bar of cells on a turntable, on a frame of three by three tiles", ("light",))
def _(p):
    roof_frame(p)
    p.lathe("primary", [(0.98, 0.22), (0.92, 0.62), (0.60, 0.88), (0, 0.88)], (0, 0), 16, shade=PALE, sharp=0.4)
    p.cylinder("metal", (0, 0), 0.24, (0.85, 1.25), 12, 0.02, shade=STEEL)
    # Seen from above it is a thick bow that looks to the south.
    bow = lambda x: -0.42 + 0.30 * (x / 1.4) ** 2 * 1.6
    xs = [-1.40, -0.85, -0.30, 0.30, 0.85, 1.40]
    for i, (a, b) in enumerate(zip(xs, xs[1:])):
        ring = [(a, bow(a)), (b, bow(b)), (b, bow(b) + 0.42), (a, bow(a) + 0.42)]
        p.prism("secondary", ring, 1.20, 2.62, "z", 0.04, 1)
        front = lambda t, z: (a + (b - a) * t, bow(a) + (bow(b) - bow(a)) * t - 0.012, z)
        for z0, z1 in ((1.32, 1.86), (1.96, 2.50)):
            p.face("primary", [front(0.12, z0), front(0.88, z0), front(0.88, z1), front(0.12, z1)], shade=PALE)
    p.box("accent", (-0.55, 0.55), (0.06, 0.34), (1.35, 2.30), 0.05, 1)
    for x in (-1.2, 1.2):
        p.cylinder("emit_a", (x, bow(x) + 0.21), 0.07, (2.60, 2.68), 6, 0)


@piece("roof.equip.beacon.md", (2, 2, 3.38), "Relay mast with four short aerials and a lamp, on a frame of two by two tiles", ("light",))
def _(p):
    roof_frame(p, 2, 0.2)
    p.lathe("primary", [(0.62, 0.18), (0.56, 0.50), (0.26, 0.86), (0, 0.86)], (0, 0), 12, shade=PALE, sharp=0.4)
    p.prism("secondary", cut_square(0.19), 0.8, 2.55, "z", 0.03, 1)
    for i, z in enumerate((1.35, 2.0)):
        with p.at(turn=i * pi / 2):
            p.box("metal", (-0.80, 0.80), (-0.05, 0.05), (z - 0.05, z + 0.05), 0.01, shade=STEEL)
            for x in (-0.74, 0.74):
                p.prism("primary", octagon(x - 0.13, -0.13, x + 0.13, 0.13, 0.05), z - 0.24, z + 0.46, "z", 0.03, 1, PALE)
    p.cylinder("accent", (0, 0), 0.25, (2.5, 2.72), 12, 0.04)
    p.tube("metal", [(0, 0, 2.7), (0, 0, 3.22)], 0.05, 6, shade=0.6)
    p.cylinder("emit_a", (0, 0), 0.10, (3.18, 3.36), 8, 0.02)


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
