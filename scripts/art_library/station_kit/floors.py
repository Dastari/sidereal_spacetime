"""Floors for every part of a station, grates and hatches that show the service deck, and what runs there.

Floor pieces have their origin at the south-west corner and their top at Z=0. The service deck is the metre
under the floor: trays and pipes hang at fixed heights and lanes, so that they meet at every cell edge.
Lanes from the cell's centre line: cable tray at 0, pipes at +0.28 (air), -0.28 (coolant), -0.42 (water)."""

from math import cos, pi, sin

from mesh import fillet
from structure import G, GRAPHITE, STEEL, bars, bolts, octagon, piece, tiles

CABLE, PIPES = -0.46, -0.50  # height of the tray's bottom and of the pipe centres


def base(p, w, d):
    p.face("dark", [(0, 0, -0.03), (w, 0, -0.03), (w, d, -0.03), (0, d, -0.03)])


def slab(p, x0, y0, x1, y1, slot="metal", shade=G, cut=0.0, gap=0.010):
    """One floor plate with a soft edge."""
    ring = octagon(x0 + gap, y0 + gap, x1 - gap, y1 - gap, cut) if cut else [(x0 + gap, y0 + gap), (x1 - gap, y0 + gap), (x1 - gap, y1 - gap), (x0 + gap, y1 - gap)]
    p.prism(slot, ring, -0.03, 0, "z", 0.014, 1, shade, skip_ends="0")


def studs(p, points, r=0.026, slot="dark", shade=1.0, z=0.002):
    for x, y in points:
        p.flat(slot, [(x + r * cos(pi * q / 3), y + r * sin(pi * q / 3)) for q in range(6)], 0, 0, z, "top", shade)


for n in (1, 2, 4):

    @piece(f"floor.deck.{n}", (n, n, 0), "Graphite deck for streets and halls")
    def _(p, n=n):
        base(p, n, n)
        k = max(1, n // 2)
        for i in range(k):
            for j in range(k):
                s = n / k
                slab(p, i * s, j * s, (i + 1) * s, (j + 1) * s, shade=G * (1.0, 0.93, 0.96, 1.05)[(i * 2 + j) % 4])
                if n > 1:
                    studs(p, [(i * s + a, j * s + b) for a in (0.13, s - 0.13) for b in (0.13, s - 0.13)])

    @piece(f"floor.medical.{n}", (n, n, 0), "Pale, seamless floor for medical and laboratory rooms")
    def _(p, n=n):
        base(p, n, n)
        slab(p, 0, 0, n, n, "primary", 0.62, gap=0.006)

    @piece(f"floor.works.{n}", (n, n, 0), "Tread plate for works and plant rooms")
    def _(p, n=n):
        base(p, n, n)
        for i in range(n):
            # Plates of 2 m, the joints staggered from row to row.
            cuts = [0, *range(1 + i % 2, n, 2), n]
            for j, (a, b) in enumerate(zip(cuts, cuts[1:])):
                slab(p, i, a, i + 1, b, shade=G * (0.72, 0.82, 0.66, 0.77)[(i + 2 * j) % 4], gap=0.009)
        # Raised tread: short crossed bars, sparse enough to stay calm from above.
        for i in range(n * 2):
            for j in range(n * 2):
                x, y, s = i * 0.5 + 0.25, j * 0.5 + 0.25, 1 if (i + j) % 2 else -1
                a, b = 0.11, 0.022
                p.flat("metal", [(x - a - b * s, y - a * s + b), (x - a + b * s, y - a * s - b), (x + a + b * s, y + a * s - b), (x + a - b * s, y + a * s + b)], 0, 0, 0.004, "top", G * 1.3)


# ---- the border of a street or a hall ----------------------------------------------------------------
def border(p, x0, x1):
    """Along a wall at y = 0: a drain, a kerb, the faction's light line and a plate, one metre deep."""
    p.face("dark", [(x0, 0, -0.10), (x1, 0, -0.10), (x1, 0.99, -0.10), (x0, 0.99, -0.10)])
    for a, b, k in ((0.10, 0.20, 0.8), (0.50, 0.707, 0.8), (0.762, 0.992, 1.0)):
        p.box("metal", (x0, x1), (a, b), (-0.06, 0), 0.010, skip="dlr", shade=G * k)
    n = round((x1 - x0) / 0.125)
    for i in range(n):
        x = x0 + (i + 0.5) * (x1 - x0) / n
        p.box("metal", (x - 0.035, x + 0.035), (0.20, 0.50), (-0.07, -0.012), 0, skip="dfb", shade=0.34)
    p.box("emit_a", (x0, x1), (0.717, 0.752), (-0.05, -0.005), 0, skip="dlrfb")


for n in (1, 2, 4):

    @piece(f"floor.edge.{n}", (n, 1, 0), "Border along a wall: drain, kerb and the light line; the wall lies at Y=0", ("light",))
    def _(p, n=n):
        border(p, 0, n)

    @piece(f"floor.mark.line.{n}", (n, 0, 0), "Yellow line between a walkway and its border; runs along Y=0")
    def _(p, n=n):
        for i in range(n):
            p.flat("yellow", [(i + (0.012 if i % 3 == 1 else 0), -0.045), (i + 1, -0.045), (i + 1, 0.045), (i + (0.012 if i % 3 == 1 else 0), 0.045)], 0, 0, 0.005, "top", (1, 0.92, 0.96, 0.9)[i % 4])

    @piece(f"floor.mark.hazard.{n}", (n, 0, 0), "Keep-clear band in front of a door, on the yellow line; runs along Y=0")
    def _(p, n=n):
        for y in (-0.21, 0.21):
            p.flat("yellow", [(0, y - 0.025), (n, y - 0.025), (n, y + 0.025), (0, y + 0.025)], 0, 0, 0.005, "top")
        for i in range(n * 4):
            x = i * 0.25 + 0.02
            p.flat("yellow", [(x, -0.15), (x + 0.10, -0.15), (x + 0.21, 0.15), (x + 0.11, 0.15)], 0, 0, 0.005, "top", (1, 0.92, 0.97)[i % 3])


@piece("floor.edge.corner", (1, 1, 0), "Border where two walls meet, walls at X=0 and Y=0", ("light",))
def _(p):
    base(p, 1, 1)
    slab(p, 0, 0, 0.707, 0.707, shade=G * 0.8)
    p.prism("metal", [(0.762, 0.762), (0.99, 0.762), (0.99, 0.99), (0.762, 0.99)], -0.06, 0, "z", 0.010, 1, G, skip_ends="0")
    for x, y in (((0.717, 1), (0.717, 0.752)), ((0.717, 0.752), (0.752, 1))):
        p.box("emit_a", x, y, (-0.05, -0.005), 0, skip="dlrfb")


@piece("floor.deck.4b", (4, 4, 0), "Graphite deck with a flush service hatch")
def _(p):
    base(p, 4, 4)
    for i, (x, y) in enumerate(((0, 0), (2, 0), (0, 2), (2, 2))):
        slab(p, x, y, x + 2, y + 2, shade=G * (1.04, 0.94, 1.0, 0.91)[i])
    p.plate("dark", 0.5, 0.5, 1.5, 1.5, 0.003, 0.14, "top")
    p.plate("metal", 0.53, 0.53, 1.47, 1.47, 0.005, 0.12, "top", G * 1.2)
    for x in (0.66, 1.24):
        p.plate("dark", x, 0.90, x + 0.10, 1.10, 0.007, 0.03, "top")


@piece("floor.field.dark.4", (4, 4, 0), "Dark field under a big floor code")
def _(p):
    base(p, 4, 4)
    slab(p, 0, 0, 4, 4, shade=G * 0.42)
    studs(p, [(x, y) for x in (0.16, 3.84) for y in (0.16, 3.84)], 0.03, "metal", 0.6)


for n in (1, 2, 4):

    @piece(f"floor.hangar.{n}", (n, n, 0), "Hangar plate" + (" with tie-down rings" if n == 4 else ""))
    def _(p, n=n):
        base(p, n, n)
        slab(p, 0, 0, n, n, shade=G * 0.66, cut=0.10 if n > 1 else 0, gap=0.012)
        if n == 4:
            for x, y in ((0.7, 0.7), (3.3, 0.7), (3.3, 3.3), (0.7, 3.3)):
                p.plate("dark", x - 0.13, y - 0.13, x + 0.13, y + 0.13, 0.003, 0.06, "top")
                p.box("metal", (x - 0.09, x + 0.09), (y - 0.018, y + 0.018), (-0.01, 0.006), 0, skip="d", shade=STEEL)


@piece("floor.garden.2", (2, 2, 0), "Garden path: pale stone in a soft joint")
def _(p):
    p.face("trim", [(0, 0, -0.012), (2, 0, -0.012), (2, 2, -0.012), (0, 2, -0.012)], shade=0.55)
    for x0, y0, x1, y1, s in ((0, 0, 1.15, 0.8, 0.70), (1.15, 0, 2, 1.1, 0.62), (0, 0.8, 0.75, 2, 0.66), (0.75, 1.1, 2, 2, 0.72), (0.75, 0.8, 1.15, 1.1, 0.6)):
        slab(p, x0, y0, x1, y1, "primary", s, 0.05, 0.016)


# ---- the service deck shows through ------------------------------------------------------------------
def lanes(p, x0, x1, y=0.5, z=0.0, low=False):
    """What runs along +X under a cell: cable tray and three pipes."""
    n = 5 if low else 8
    p.face("dark", [(x0, y - 0.17, z + CABLE), (x1, y - 0.17, z + CABLE), (x1, y + 0.17, z + CABLE), (x0, y + 0.17, z + CABLE)])
    for s in (-0.17, 0.17):
        a, b = sorted((y + s, y + s * 0.88))
        p.box("metal", (x0, x1), (a, b), (z + CABLE - 0.01, z + CABLE + 0.09), 0, skip="lrd", shade=STEEL)
    for i, (slot, shade) in enumerate((("accent", 1), ("dark", 1), ("trim", 1), ("metal", 0.3), ("dark", 1))):
        c = y - 0.112 + i * 0.056
        p.tube(slot, [(x0, c, z + CABLE + 0.03), (x1, c, z + CABLE + 0.03)], 0.026, n, caps=False, shade=shade)
    for dy, r, slot, shade in ((0.30, 0.065, "metal", 0.6), (-0.27, 0.05, "yellow", 1), (-0.40, 0.05, "trim", 1)):
        p.tube(slot, [(x0, y + dy, z + PIPES), (x1, y + dy, z + PIPES)], r, n + 1, caps=False, shade=shade)


def pit(p, w, d):
    """Dark box under a grate."""
    lo = -0.62
    p.face("dark", [(0, 0, lo), (w, 0, lo), (w, d, lo), (0, d, lo)])
    for a, b in (((0, 0), (0, d)), ((0, d), (w, d)), ((w, d), (w, 0)), ((w, 0), (0, 0))):
        p.face("metal", [(*a, lo), (*b, lo), (*b, -0.1), (*a, -0.1)], shade=GRAPHITE * 0.5)


def wall_lanes(p, w):
    """The same colours again along both sides of a channel. Whoever looks across it, as the camera
    of the game does, sees the far side of the pit and not its bottom."""
    for y in (0.055, 0.945):
        for z, slot in ((-0.21, "accent"), (-0.30, "yellow"), (-0.39, "trim")):
            p.tube(slot, [(0, y, z), (w, y, z)], 0.034, 5, caps=False)
        for x in [w / 2] if w < 4 else [1, 3]:
            a, b, hidden = (0.0, 0.10, "f") if y < 0.5 else (0.90, 1.0, "b")
            # Its end in the wall is left out: it lay in the wall of a channel beside this one.
            p.box("metal", (x - 0.035, x + 0.035), (a, b), (-0.45, -0.16), 0, skip="d" + hidden, shade=STEEL)


def rim(p, w, d, band=0.07):
    for x, y in (((0, w), (0, band)), ((0, w), (d - band, d)), ((0, band), (band, d - band)), ((w - band, w), (band, d - band))):
        p.box("metal", x, y, (-0.12, 0), 0.008, skip="d", shade=G * 1.3)


for n in (1, 2, 4):

    @piece(f"floor.grate.run.{n}", (n, 1, 0), "Open floor grate over the service deck: the tray and pipes show")
    def _(p, n=n):
        pit(p, n, 1)
        lanes(p, 0, n, low=True)
        wall_lanes(p, n)
        rim(p, n, 1)
        for x in range(1, n):
            p.box("metal", (x - 0.03, x + 0.03), (0.07, 0.93), (-0.12, 0), 0, skip="dfb", shade=G * 1.3)
        k = n * 6
        for i in range(k):
            x = (i + 0.5) * n / k
            p.box("metal", (x - 0.022, x + 0.022), (0.07, 0.93), (-0.06, -0.008), 0, skip="dfb", shade=0.34)

    @piece(f"floor.glass.run.{n}", (n, 1, 0), "Walk-on glass over the service deck, lit from the side", ("light",))
    def _(p, n=n):
        pit(p, n, 1)
        lanes(p, 0, n, low=True)
        wall_lanes(p, n)
        rim(p, n, 1, 0.09)
        p.box("emit_b", (0.12, n - 0.12), (0.902, 0.915), (-0.09, -0.05), 0, skip="lrbud", shade=0.4)
        p.face("glass.armoured", [(0.09, 0.09, -0.012), (n - 0.09, 0.09, -0.012), (n - 0.09, 0.91, -0.012), (0.09, 0.91, -0.012)])


@piece("floor.hatch.1", (1, 1, 0), "Floor hatch to the service deck")
def _(p):
    base(p, 1, 1)
    rim(p, 1, 1, 0.06)
    slab(p, 0.06, 0.06, 0.94, 0.94, shade=G * 1.15, cut=0.10)
    for x in (0.26, 0.62):
        p.plate("dark", x, 0.70, x + 0.12, 0.80, 0.003, 0.03, "top")
    for i in range(3):
        a = 0.30 + i * 0.14
        p.flat("yellow", [(a, 0.18), (a + 0.06, 0.18), (a + 0.12, 0.28), (a + 0.06, 0.28)], 0, 0, 0.003, "top")
    studs(p, [(x, y) for x in (0.15, 0.85) for y in (0.15, 0.85)])


@piece("floor.hatch.open.1", (1, 1, 0.9), "The same hatch with its lid up: tray and pipes in reach")
def _(p):
    pit(p, 1, 1)
    lanes(p, 0, 1)
    rim(p, 1, 1, 0.06)
    with p.at(0, 0.95, 0.02, 0, 1.75):
        p.prism("metal", octagon(0.07, -0.88, 0.93, 0, 0.10), -0.02, 0.02, "z", 0.010, 1, G * 1.15)
        p.box("dark", (0.2, 0.8), (-0.70, -0.62), (-0.045, -0.02), 0)
    p.tube("metal", [(0.12, 0.5, -0.02), (0.12, 0.93, 0.45)], 0.014, 5, shade=0.8)


# ---- service runs: under the floor, in shafts and on walls --------------------------------------------
for n in (1, 2, 4):

    @piece(f"service.run.{n}", (n, 1, -1), "Service run: cable tray, air, coolant and water; meets at every cell edge")
    def _(p, n=n):
        lanes(p, 0, n)
        for x in [n / 2] if n < 4 else [1, 3]:
            p.box("metal", (x - 0.04, x + 0.04), (0.02, 0.88), (-0.60, -0.56), 0, shade=STEEL * 0.7)
            for y in (0.04, 0.84):
                p.box("metal", (x - 0.015, x + 0.015), (y - 0.015, y + 0.015), (-0.58, -0.12), 0, skip="ud", shade=STEEL * 0.7)


def swept(p, paths):
    for slot, pts, r, z, shade in paths:
        p.tube(slot, [(x, y, z) for x, y in fillet(pts, 0.22, steps=4)], r, 8, caps=False, shade=shade)


LANES = (("metal", 0.30, 0.065, 0.6), ("yellow", -0.27, 0.05, 1.0), ("trim", -0.40, 0.05, 1.0))


@piece("service.turn", (1, 1, -1), "Service run turning from west to north")
def _(p):
    for slot, dy, r, shade in LANES:
        # Enters at x=0, y=0.5+dy and leaves at y=1, x=0.5-dy.
        p.tube(slot, [(x, y, PIPES) for x, y in ((q.x, q.y) for q in fillet([(0, 0.5 + dy), (0.5 - dy, 0.5 + dy), (0.5 - dy, 1)], 0.2, steps=4))], r, 8, caps=False, shade=shade)
    box(p, [(0, 0.33), (0.67, 0.33), (0.67, 1), (0.33, 1), (0.33, 0.67), (0, 0.67)])


def box(p, outline):
    p.flat("dark", outline[:3] + [outline[4]], 0, 0, CABLE, "top")
    p.flat("dark", [outline[4], outline[2], outline[3]], 0, 0, CABLE, "top")
    p.flat("dark", [outline[0], outline[4], outline[5]], 0, 0, CABLE, "top")
    p.prism("metal", octagon(0.27, 0.27, 0.73, 0.73, 0.06), CABLE - 0.02, CABLE + 0.12, "z", 0.01, 1, STEEL)
    p.plate("accent", 0.38, 0.46, 0.62, 0.54, CABLE + 0.123, 0, "top")


@piece("service.tee", (1, 1, -1), "Junction box: the run goes on and branches north")
def _(p):
    lanes(p, 0, 1)
    p.prism("metal", octagon(0.24, 0.24, 0.76, 0.76, 0.06), CABLE - 0.02, CABLE + 0.13, "z", 0.01, 1, STEEL)
    p.plate("accent", 0.36, 0.46, 0.64, 0.54, CABLE + 0.133, 0, "top")
    p.box("metal", (0.33, 0.67), (0.74, 1.0), (CABLE - 0.01, CABLE + 0.08), 0, skip="fb", shade=STEEL * 0.8)
    for slot, dy, r, shade in LANES:
        p.tube(slot, [(0.5 - dy, 0.5 + dy, PIPES), (0.5 - dy, 0.5 + dy, PIPES - 0.13), (0.5 - dy, 1.0, PIPES - 0.13), (0.5 - dy, 1.0, PIPES)], r * 0.9, 7, caps=False, shade=shade)


@piece("service.up", (1, 1, -1), "End of a run: everything turns up into the floor above it")
def _(p):
    for slot, dy, r, shade in LANES:
        pts = fillet([(0, 0.5 + dy, PIPES), (0.5, 0.5 + dy, PIPES), (0.5, 0.5 + dy, 0)], 0.18, steps=4)
        p.tube(slot, pts, r, 8, caps=False, shade=shade)
    p.box("metal", (0, 0.42), (0.33, 0.67), (CABLE - 0.01, CABLE + 0.08), 0, skip="l", shade=STEEL * 0.8)
    p.box("metal", (0.42, 0.56), (0.33, 0.67), (CABLE - 0.01, 0), 0.01, skip="u", shade=STEEL)


@piece("riser.shaft.1", (1, 1, 5), "Open riser between decks: tray and pipes from floor to floor, in a slim frame")
def _(p):
    for x in (0.05, 0.95):
        for y in (0.05, 0.95):
            p.box("secondary", (x - 0.05, x + 0.05), (y - 0.05, y + 0.05), (0, 5), 0.012, skip="ud")
    for z in (0.0, 1.62, 3.24, 4.88):
        for a, b in (((0, 1), (0, 0.08)), ((0, 1), (0.92, 1)), ((0, 0.08), (0, 1)), ((0.92, 1), (0, 1))):
            p.box("secondary", a, b, (z, z + 0.12), 0.01)
    p.box("metal", (0.33, 0.67), (0.46, 0.50), (0, 5), 0, skip="ud", shade=STEEL * 0.8)
    for i, (slot, shade) in enumerate((("accent", 1), ("dark", 1), ("trim", 1), ("metal", 0.3), ("dark", 1))):
        p.tube(slot, [(0.388 + i * 0.056, 0.435, 0), (0.388 + i * 0.056, 0.435, 5)], 0.026, 6, caps=False, shade=shade)
    for slot, dy, r, shade in LANES:
        p.tube(slot, [(0.5 + dy, 0.66, 0), (0.5 + dy, 0.66, 5)], r, 8, caps=False, shade=shade)
        for z in (0.8, 2.4, 4.0):
            p.tube("dark", [(0.5 + dy, 0.66, z), (0.5 + dy, 0.66, z + 0.09)], r + 0.014, 8)


@piece("tray.wall.2", (2, 0, 4), "Cable tray and one pipe along a wall top")
def _(p):
    p.box("metal", (0, 2), (-0.46, -0.17), (3.44, 3.48), 0, skip="lr", shade=STEEL)
    for y in (-0.46, -0.19):
        p.box("metal", (0, 2), (y, y + 0.02), (3.44, 3.55), 0, skip="lrd", shade=STEEL)
    for i, slot in enumerate(("accent", "dark", "trim", "dark")):
        p.tube(slot, [(0, -0.40 + i * 0.058, 3.505), (2, -0.40 + i * 0.058, 3.505)], 0.027, 6, caps=False)
    p.tube("metal", [(0, -0.25, 3.36), (2, -0.25, 3.36)], 0.05, 8, caps=False, shade=0.6)
    for x in (0.5, 1.5):
        p.box("metal", (x - 0.03, x + 0.03), (-0.46, -0.10), (3.38, 3.44), 0, skip="b", shade=0.35)


# ---- power room fittings; the reactors, shields and turrets themselves are ship components ------------
SIZES = {"sm": 1, "md": 2, "lg": 4, "xl": 6}

for size, n in SIZES.items():

    @piece(f"plinth.{size}", (n, n, 0.3), f"Plinth for an {size.upper()} ship component indoors: anchors, light line and service stubs", ("light",))
    def _(p, n=n, size=size):
        p.amber = True
        c = min(0.3, n * 0.14)
        p.prism("metal", octagon(0.03, 0.03, n - 0.03, n - 0.03, c), 0, 0.16, "z", 0.03, 1, STEEL * 0.72, skip_ends="0")
        p.prism("secondary", octagon(0.10, 0.10, n - 0.10, n - 0.10, c * 0.9), 0.16, 0.26, "z", 0.03, 1, skip_ends="0")
        p.prism("emit_b", octagon(0.092, 0.092, n - 0.092, n - 0.092, c * 0.9), 0.172, 0.196, "z", 0, 1, 0.4, skip_ends="01")
        i = 0.2 if n > 1 else 0.17
        p.prism("metal", octagon(i, i, n - i, n - i, c * 0.7), 0.26, 0.28, "z", 0.008, 1, G, skip_ends="0")
        for x in (i + 0.13, n - i - 0.13):
            for y in (i + 0.13, n - i - 0.13):
                p.box("yellow", (x - 0.06, x + 0.06), (y - 0.06, y + 0.06), (0.28, 0.32), 0.012, skip="d")
        for k in range(n):
            # One service stub in each cell of the back edge: where the lanes come up.
            p.box("dark", (k + 0.36, k + 0.64), (n - 0.10, n + 0.0), (0, 0.13), 0.01, skip="db")
            p.box("accent", (k + 0.42, k + 0.58), (n - 0.02, n + 0.004), (0.04, 0.09), 0, skip="dfb")
        p.socket(f"mount.interior.{size}", n / 2, n / 2, 0.28, [n, n])


@piece("battery.rack.2", (2, 1, 2.2), "Free-standing battery rack", ("light",))
def _(p):
    for x in (0.04, 1.96):
        for y in (0.10, 0.90):
            p.box("secondary", (x - 0.04, x + 0.04), (y - 0.04, y + 0.04), (0, 2.16), 0.012, skip="d")
    for z in (0.10, 0.78, 1.46, 2.12):
        p.box("metal", (0, 2), (0.06, 0.94), (z, z + 0.05), 0.008, shade=STEEL * 0.8)
    for i in range(3):
        for k in range(4):
            x, z = 0.10 + k * 0.455, 0.17 + i * 0.68
            p.prism("secondary" if (i + k) % 5 else "primary", octagon(x, z, x + 0.42, z + 0.52, 0.05), 0.10, 0.88, "y", 0.02, 1)
            p.plate("accent", x + 0.05, z + 0.38, x + 0.37, z + 0.44, 0.097, 0)
            for q in range(4):
                p.plate("emit_a" if q < 3 else "emit_b", x + 0.08 + q * 0.07, z + 0.12, x + 0.13 + q * 0.07, z + 0.16, 0.097, 0)


@piece("breaker.box", (1, 0, 1), "Small breaker box for a wall, with its conduit")
def _(p):
    p.prism("metal", octagon(0.22, 1.10, 0.78, 1.90, 0.05), -0.30, -0.10, "y", 0.02, 1, STEEL, skip_ends="1")
    p.plate("dark", 0.28, 1.50, 0.72, 1.84, -0.302, 0.03)
    for k in range(4):
        p.box("metal", (0.31 + k * 0.10, 0.38 + k * 0.10), (-0.315, -0.30), (1.56, 1.72), 0, skip="b", shade=0.7)
        p.plate("emit_b" if k != 2 else "emit_a", 0.325 + k * 0.10, 1.76, 0.365 + k * 0.10, 1.785, -0.304, 0)
    p.box("yellow", (0.34, 0.66), (-0.308, -0.30), (1.20, 1.28), 0, skip="b")
    p.tube("metal", [(0.5, -0.19, 1.88), (0.5, -0.19, 3.40)], 0.035, 6, caps=False, shade=0.5)
