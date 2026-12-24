"""What stands round large machines: raised bases with exchangers, a hoist, walkways, a pipe rack, main boards.

The machines themselves come from the machine kit. A base has its middle under the middle of the machine, and the
machine stands `BASE` above the floor (`raisedM` in the station's services list). Nobody can go up yet: a chain closes
the steps, and the whole base is one obstacle. Lines go up to the rack: `LINE` is the height of its pipes."""

from math import dist, pi

from forms import GRAPHITE, fillet, fitting, ticks

BASE, LINE, WALK = 0.8, 2.52, 2.16
YELLOW, BLUE, AMBER = "safety", "cargo:blue", "cargo:amber"
# The rack across its length: thick power lines, two coolant pipes, two fuel pipes. y from its middle.
CABLE, COOL, FUEL = -0.9, (-0.3, 0.12), (0.5, 0.82)


def block(p, slot, x, y, z, w, d, h, c=0.015, paint="", shade=1.0, skip=""):
    """A box by its middle, its underside and its size."""
    with p.pin(paint):
        p.box(slot, (x - w / 2, x + w / 2), (y - d / 2, y + d / 2), (z, z + h), c, 1, shade, skip)


def line(p, paint, points, r, slot="primary", bend=0.0, sides=10, every=1.6, rings="metal", ring_paint=""):
    """A pipe with round corners and a ring every few metres."""
    with p.pin(paint):
        p.tube(slot, fillet(points, bend or r * 2.2, steps=3) if len(points) > 2 else points, r, sides)
    with p.pin(ring_paint), p.fine():
        for a, b in zip(points, points[1:]):
            long = dist(a, b)
            n = int(long / every) or (long > 0.7)
            for i in range(n):
                t = (i + 0.5) / n
                at = [u + (v - u) * t for u, v in zip(a, b)]
                way = [(v - u) / long * 0.05 for u, v in zip(a, b)]
                p.tube(rings, [tuple(q - w for q, w in zip(at, way)), tuple(q + w for q, w in zip(at, way))], r * 1.32, sides)


def cables(p, points, across, r=0.1, gap=0.26):
    """Three thick power lines side by side, black with yellow rings. `across` is the axis they lie beside each other on."""
    for k in (-1, 0, 1):
        moved = [tuple(v + (k * gap if a == across else 0) for a, v in enumerate(q)) for q in points]
        line(p, "", moved, r, "dark", 0.2, 8, 1.5, "primary", YELLOW)


def stripes(p, x0, x1, y0, y1, z, h):
    """Warning stripes round the four sides of a box."""
    for turn, half, off in ((0, x1 - x0, -y0), (pi, x1 - x0, y1), (pi / 2, y1 - y0, x1), (-pi / 2, y1 - y0, -x0)):
        mid = ((x0 + x1) / 2, 0) if turn in (0, pi) else (0, (y0 + y1) / 2)
        with p.at(*mid, 0, turn):
            ticks(p, -half / 2, z, half - h * 0.6, h, -off - 0.004)


def handrail(p, a, b, z, high=1.0):
    """Yellow hand rail between two floor points."""
    n = max(1, round(dist(a, b) / 1.5))
    with p.pin(YELLOW):
        for h, r in ((high, 0.032), (high * 0.54, 0.02)):
            p.tube("primary", [(*a, z + h), (*b, z + h)], r, 6)
        for i in range(n + 1):
            x, y = (u + (v - u) * i / n for u, v in zip(a, b))
            p.box("primary", (x - 0.03, x + 0.03), (y - 0.03, y + 0.03), (z, z + high), 0)


def ladder(p, x, y, z0, z1, wide=0.46):
    with p.pin(YELLOW):
        for s in (-1, 1):
            p.box("primary", (x + s * wide / 2 - 0.03, x + s * wide / 2 + 0.03), (y - 0.035, y + 0.035), (z0, z1), 0)
    for i in range(int((z1 - z0 - 0.2) / 0.3)):
        block(p, "metal", x, y, z0 + 0.25 + i * 0.3, wide, 0.045, 0.045, 0, shade=0.6)


def exchanger(p, x, y, top=3.25, r=0.4):
    """Hot coolant from the machine goes in at the foot, cold goes on to the rack."""
    block(p, "dark", x, y, BASE, r * 2.5, r * 2.3, 0.14, 0.03)
    n = 10 if p.lod else 20
    p.lathe("primary", [(r, BASE + 0.14), (r, top - 0.08), (r * 0.8, top), (r * 0.8, top + 0.1), (0, top + 0.1)], (x, y), n)
    for z in (BASE + 0.32, (BASE + top) / 2, top - 0.2):
        p.lathe("metal", [(r, z - 0.045), (r * 1.09, z - 0.035), (r * 1.09, z + 0.035), (r, z + 0.045)], (x, y), n, shade=0.5, sharp=0.2)
    p.lathe("accent", [(r * 1.015, top - 0.62), (r * 1.015, top - 0.4)], (x, y), n)
    with p.pin(BLUE):
        p.lathe("primary", [(r * 1.015, BASE + 0.5), (r * 1.015, BASE + 0.72)], (x, y), n)
    block(p, "dark", x, y - r - 0.01, BASE + 0.95, 0.24, 0.08, 0.62, 0.015)
    with p.pin("screen"):
        for k in range(4):
            p.plate("emit_a", x - 0.08, BASE + 1.0 + k * 0.14, x + 0.08, BASE + 1.09 + k * 0.14, y - r - 0.0525, 0.01, shade=(1, 0.6, 0.35, 0.6)[k])


def console(p, x, y):
    block(p, "secondary", x, y, BASE, 1.2, 0.36, 0.62, 0.03, shade=1.3)
    block(p, "primary", x, y - 0.02, BASE + 0.62, 1.26, 0.42, 0.42, 0.04)
    y -= 0.2325
    p.plate("dark", x - 0.53, BASE + 0.67, x + 0.53, BASE + 0.98, y, 0.03)
    with p.pin("screen"):
        for i in range(8):
            p.plate("emit_a", x - 0.45 + i * 0.075, BASE + 0.71, x - 0.4 + i * 0.075, BASE + 0.77 + (i * 7 % 5) * 0.04, y - 0.002, 0, shade=(1, 0.5)[i % 2])
        for i in range(3):
            p.plate("emit_a", x + 0.24, BASE + 0.72 + i * 0.08, x + 0.46, BASE + 0.765 + i * 0.08, y - 0.002, 0, shade=0.6)


def plinth(p, half, y0, y1, steps, desk, columns, cabinets, wide):
    """A raised base: plated sides, a striped edge, a grating on top, rails, and steps up in front behind a chain."""
    mid, deep, w = (y0 + y1) / 2, y1 - y0, half * 2
    block(p, "trim", 0, mid, 0, w, deep, 0.12, 0.03, skip="d")
    block(p, "secondary", 0, mid, 0.12, w - 0.16, deep - 0.16, BASE - 0.24, 0, shade=1.4, skip="du")
    block(p, "dark", 0, mid, BASE - 0.12, w, deep, 0.12, 0.02)
    stripes(p, -half, half, y0, y1, BASE - 0.115, 0.1)
    n = round((w - 0.3) / 0.6)
    for k in range(n):
        block(p, "metal", -half + 0.15 + (k + 0.5) * (w - 0.3) / n, mid, BASE, (w - 0.3) / n - 0.06, deep - 0.3, 0.012, 0, shade=GRAPHITE * 1.5, skip="d")
    # Front: light plates with a lamp, and vents between them.
    n = max(3, round(w / 1.5))
    for k in range(n):
        x, s = -half + (k + 0.5) * w / n, w / n
        if abs(x - steps) < 0.9:
            continue
        if k % 2:
            block(p, "dark", x, y0 + 0.06, 0.2, s - 0.3, 0.05, 0.4)
            with p.fine():
                for h in range(4):
                    block(p, "metal", x, y0 + 0.03, 0.25 + h * 0.09, s - 0.44, 0.03, 0.035, 0, shade=0.5)
        else:
            block(p, "primary", x, y0 + 0.05, 0.18, s - 0.2, 0.08, 0.44, 0.02)
            p.plate("emit_a", x - s / 2 + 0.3, 0.5, x + s / 2 - 0.3, 0.55, y0 + 0.0075, 0.01)
    p.light(0, y0 - 0.5, 0.6, "emit_a", 8, 0.4)
    # Steps. Nobody goes up: a chain with a sign from rail to rail.
    for k in range(4):
        y = y0 - 0.14 - (3 - k) * 0.28
        block(p, "metal", steps, y, 0.2 * k + 0.1, 1.3, 0.28, 0.07, 0.01, shade=0.6)
        block(p, "primary", steps, y - 0.13, 0.2 * k + 0.14, 1.3, 0.03, 0.035, 0, YELLOW)
    foot = y0 - 1.0
    with p.pin(YELLOW):
        for s in (-1, 1):
            x = steps + s * 0.68
            p.prism("primary", [(foot - 0.12, 0), (foot + 0.16, 0), (y0, BASE - 0.2), (y0, BASE)], x - 0.02, x + 0.02, "x", 0)
            p.tube("primary", [(x, foot, 0.02), (x, foot, 1.15), (x, y0 + 0.05, BASE + 0.95), (x, y0 + 0.05, BASE)], 0.032, 6)
        for z, sag in ((0.92, 0.12), (0.62, 0.1)):
            p.tube("primary", [(steps - 0.68, foot, z), (steps - 0.35, foot, z - sag), (steps, foot, z - sag * 1.3), (steps + 0.35, foot, z - sag), (steps + 0.68, foot, z)], 0.018, 5)
    block(p, "primary", steps, foot, 0.5, 0.34, 0.03, 0.26, 0.004, YELLOW)
    p.plate("dark", steps - 0.1, 0.6, steps + 0.1, 0.65, foot - 0.0165, 0)
    gap = 1.6 if half > 4 else 0.95  # where a walkway comes in
    for s in (-1, 1):
        x = s * (half - 0.08)
        handrail(p, (x, y0 + 0.1), (x, -gap), BASE)
        handrail(p, (x, gap), (x, y1 - 0.1), BASE)
    # Painted floor round it.
    for x, y, a, b in ((0, y0 - 1.55, w + 0.9, 0.16), (0, y1 + 0.35, w + 0.9, 0.16), (-half - 0.37, mid - 0.6, 0.16, deep + 1.74), (half + 0.37, mid - 0.6, 0.16, deep + 1.74)):
        block(p, "dark", x, y, 0, a, b, 0.006, 0, skip="d")
        long = max(a, b)
        n = round(long / 0.6)
        with p.pin(YELLOW):
            for k in range(n):
                c = (k + 0.25) * long / n - long / 2
                q = (c, c + long / n * 0.5)
                (x0, x1), (z0, z1) = ((x + q[0], x + q[1]), (y - 0.08, y + 0.08)) if a > b else ((x - 0.08, x + 0.08), (y + q[0], y + q[1]))
                p.flat("primary", [(x0, z0), (x1, z0), (x1, z1), (x0, z1)], 0, 0, 0.009, "top")
    console(p, desk, y0 + 0.45)
    for x in columns:
        exchanger(p, x, y1 - 0.55)
    for x in cabinets:
        block(p, "secondary", x, y1 - 0.5, BASE, wide, 0.6, 1.0, 0.04, shade=1.3)
        block(p, "accent", x, y1 - 0.5, BASE + 1.0, wide + 0.04, 0.64, 0.1, 0.02)
        p.plate("emit_a", x - 0.3, BASE + 0.72, x + 0.3, BASE + 0.8, y1 - 0.8025, 0.02, shade=0.6)
    # One obstacle as high as its rails, and the steps in front of it.
    p.solid((-half, y0, half, y1, 1.8), (steps - 0.75, foot - 0.1, steps + 0.75, y0, 1.8))


@fitting("plinth.xl", (6.0, 8.6, 3.4), "Raised base for a machine up to 4.8 m: two heat exchangers, a power cabinet, a desk, rails, closed steps", "power")
def _(p):
    plinth(p, 3.0, -3.0, 3.35, 1.75, -1.2, (-0.7, 2.0), (-2.0,), 1.1)


@fitting("plinth.xxl", (9.3, 12.1, 3.4), "Raised base for a machine up to 7.8 m: four heat exchangers, two power cabinets, a desk, rails, closed steps", "power")
def _(p):
    plinth(p, 4.65, -4.75, 4.65, 2.9, -2.6, (-3.4, -1.7, 1.7, 3.4), (-0.05,), 1.9)


@fitting("hoist.9", (9.0, 3.0, 2.95), "Fixed portal with a trolley over a large machine, 9 m; stands on a base of 0.8 m", "power")
def _(p):
    top, x1, y1 = 2.62, 4.35, 1.3
    for s in (-1, 1):
        for y in (-y1, y1):
            block(p, "primary", s * x1, y, 0, 0.22, 0.22, top, 0.02, YELLOW)
            block(p, "trim", s * x1, y, 0, 0.42, 0.42, 0.1)
            with p.fine():
                for k in range(3):
                    block(p, "dark", s * x1, y, 0.4 + k * 0.34, 0.228, 0.228, 0.17, 0)
        block(p, "primary", s * x1, 0, top, 0.26, y1 * 2 + 0.3, 0.24, 0.02, YELLOW)
        p.plate("emit_b", s * x1 - 0.08, top + 0.06, s * x1 + 0.08, top + 0.18, -y1 - 0.1525, 0.01)
    span = x1 * 2 + 0.3
    block(p, "primary", 0, 0, top + 0.24, span, 0.34, 0.06, 0, YELLOW)
    block(p, "primary", 0, 0, top + 0.02, span, 0.1, 0.22, 0, YELLOW)
    block(p, "primary", 0, 0, top - 0.04, span, 0.34, 0.06, 0, YELLOW)
    with p.fine():
        for k in range(9):
            block(p, "dark", (k - 4) * 0.92, 0, top + 0.05, 0.4, 0.108, 0.13, 0)
    block(p, "dark", 1.9, 0, top - 0.24, 0.9, 0.62, 0.2)
    block(p, "accent", 1.9, 0, top - 0.2, 0.36, 0.66, 0.13)
    for s in (-1, 1):
        p.tube("metal", [(1.9 + s * 0.1, 0, top - 0.62), (1.9 + s * 0.1, 0, top - 0.2)], 0.02, 6)
    block(p, "primary", 1.9, 0, top - 0.76, 0.36, 0.24, 0.17, 0.02, YELLOW)
    p.solid()


@fitting("walkway.5", (5.45, 1.5, 3.3), "Walkway between two bases, 5.45 m; one passes below it", "power")
def _(p):
    half, z = 5.45 / 2, WALK
    block(p, "secondary", 0, 0, z, half * 2, 1.3, 0.1, 0.01, shade=1.3)
    n = round(half * 2 / 0.3)
    with p.fine():
        for k in range(n):
            block(p, "metal", -half + (k + 0.5) * half * 2 / n, 0, z + 0.1, 0.2, 1.16, 0.015, 0, shade=GRAPHITE * 1.6, skip="d")
    stripes(p, -half, half, -0.65, 0.65, z + 0.005, 0.09)
    for s in (-1, 1):
        handrail(p, (-half + (0.62 if s < 0 else 0.05), s * 0.6), (half - (0.62 if s < 0 else 0.05), s * 0.6), z + 0.1, 0.95)
        ladder(p, s * (half - 0.32), -0.72, BASE, z + 1.0)
        x = s * 1.1
        for y in (-0.5, 0.5):
            block(p, "secondary", x, y, 0, 0.16, 0.16, z, shade=1.4)
            block(p, "trim", x, y, 0, 0.3, 0.3, 0.07)
        block(p, "secondary", x, 0, z - 0.26, 0.14, 1.1, 0.14, 0, shade=1.4)
    p.light(0, 0, z - 0.2, "emit_b", 8, 0.4)
    p.solid(*((x - 0.1, y - 0.1, x + 0.1, y + 0.1, 3.3) for x in (-1.1, 1.1) for y in (-0.5, 0.5)))


# ---- the rack ---------------------------------------------------------------------------------------------------
@fitting("rack.post", (0.4, 2.8, 2.65), "Frame of the pipe rack", "power")
def _(p):
    for y in (-1.25, 1.15):
        block(p, "secondary", 0, y, 0, 0.2, 0.2, 2.62, 0.02, shade=1.4)
        block(p, "primary", 0, y, 0.5, 0.212, 0.212, 0.2, 0, YELLOW)
        block(p, "trim", 0, y, 0, 0.36, 0.36, 0.08)
    block(p, "secondary", 0, -0.05, 2.1, 0.2, 2.6, 0.12, 0.01, shade=1.4)
    p.plate("emit_b", -0.06, 2.36, 0.06, 2.48, -1.3525, 0.01)
    p.solid(*((-0.12, y - 0.12, 0.12, y + 0.12, 2.6) for y in (-1.25, 1.15)))


def rack(p, x0, x1):
    for y in (-1.25, 1.15):
        block(p, "metal", (x0 + x1) / 2, y, 2.22, x1 - x0, 0.07, 0.12, 0, shade=GRAPHITE * 1.8)


@fitting("rack.pipe.6", (6, 2.6, 2.8), "Pipe rack over head height, 6 m along X: power, coolant there and back, fuel", "power")
def _(p):
    rack(p, -3, 3)
    for y, paint, r in ((COOL[0], BLUE, 0.17), (COOL[1], BLUE, 0.17), (FUEL[0], AMBER, 0.13), (FUEL[1], AMBER, 0.1)):
        line(p, paint, [(-3, y, LINE), (3, y, LINE)], r, every=3)
    cables(p, [(-3, CABLE, LINE + 0.1), (3, CABLE, LINE + 0.1)], 1)
    p.solid()


def rack_end(p, s):
    """Its last 4 m: coolant and fuel through the wall in the north, power on to the main board."""
    wall = 3.97
    rack(p, *sorted((s * -2, s * 1)))
    for k, (y, paint, r) in enumerate(((COOL[0], BLUE, 0.17), (COOL[1], BLUE, 0.17), (FUEL[0], AMBER, 0.13), (FUEL[1], AMBER, 0.1))):
        x = s * (0.75 - 0.42 * (3 - k))
        line(p, paint, [(s * -2, y, LINE), (x, y, LINE), (x, wall, LINE)], r)
        p.tube("trim", [(x, wall - 0.1, LINE), (x, wall, LINE)], r * 1.6, 12)
    cables(p, [(s * -2, CABLE, LINE + 0.1), (s * 1.9, CABLE, LINE + 0.1)], 1)
    for k in (-1, 0, 1):
        x = s * 1.9 + k * 0.26
        line(p, "", [(x, CABLE - 0.36, LINE + 0.28), (x, wall - 0.5, LINE + 0.28), (x, wall - 0.5, 2.4)], 0.1, "dark", 0.2, 8, 1.5, "primary", YELLOW)
    block(p, "dark", s * 1.9, CABLE, LINE - 0.06, 0.8, 0.8, 0.46, 0.03)
    p.solid()


fitting("rack.end.w", (4.6, 5.4, 2.95), "West end of the pipe rack: pipes through the wall, power to the board", "power")(lambda p: rack_end(p, -1))
fitting("rack.end.e", (4.6, 5.4, 2.95), "East end of the pipe rack: pipes through the wall, power to the board", "power")(lambda p: rack_end(p, 1))


def riser(kind, start, run):
    """From the base up and over to the rack: the start of the line is the origin, the rack `run` metres behind it."""

    def make(p):
        up = {"cool": LINE + 0.95, "power": LINE + 0.42, "fuel": LINE + 0.55, "tank": LINE + 0.3}[kind]
        points = [(0, 0, start), (0, 0, up), (0, run, up), (0, run, LINE)]
        if kind == "power":
            cables(p, points, 0)
        else:
            line(p, BLUE if kind == "cool" else AMBER, points, 0.12 if kind == "cool" else 0.1)
        p.solid()

    return make


WHAT = dict(cool="Coolant", power="Power", fuel="Fuel", tank="Fuel")
for name, kind, start, run, wide in (("cool.xl", "cool", 3.3, 4.8, 0.4), ("cool.xxl", "cool", 3.3, 3.5, 0.4), ("power.xl", "power", 1.86, 4.15, 0.8), ("power.xxl", "power", 1.86, 2.85, 0.8),
                                     ("fuel.xl", "fuel", 0.8, 5.35, 0.3), ("fuel.xxl", "fuel", 0.8, 4.05, 0.3), ("tank", "tank", 1.4, -0.28, 0.3)):  # fmt: skip
    fitting(f"riser.{name}", (wide, 2 * abs(run) + 0.4, 3.6), f"{WHAT[kind]} line up and over to the pipe rack", "power")(riser(kind, start, run))


@fitting("riser.pump", (0.4, 4.4, 2.7), "Coolant line from a pump up to the pipe rack", "power")
def _(p):
    line(p, BLUE, [(0, 0, 1.2), (0, 2.12, 1.2), (0, 2.12, LINE)], 0.12)
    p.solid()


# ---- power ------------------------------------------------------------------------------------------------------
@fitting("board.main", (6.4, 1.0, 2.6), "Main switchboard: six cabinets, two with open bus bars, mains through the wall", "power")
def _(p):
    y = 0.0
    block(p, "trim", 0, y, 0, 6.3, 0.9, 0.14, 0.02)
    for k in range(6):
        x = (k - 2.5) * 1.02
        block(p, "primary", x, y, 0.14, 0.98, 0.8, 2.3, 0.03)
        if k in (2, 3):  # bus bars behind the front
            block(p, "dark", x, y - 0.4, 0.5, 0.82, 0.05, 1.05)
            for z in (0.62, 0.9, 1.18):
                block(p, "primary", x, y - 0.44, z, 0.92, 0.05, 0.12, 0.01, AMBER)
        else:
            block(p, "secondary", x, y - 0.4, 0.34, 0.8, 0.05, 1.2, 0.015, shade=1.4)
            block(p, "metal", x + 0.28, y - 0.44, 0.85, 0.06, 0.05, 0.3, 0.005)
            with p.fine():
                for h in range(4):
                    block(p, "trim", x - 0.08, y - 0.43, 0.42 + h * 0.08, 0.5, 0.03, 0.04, 0)
        block(p, "dark", x, y - 0.4, 1.68, 0.82, 0.05, 0.56)
        with p.pin("screen"), p.fine():
            for h in range(6):
                p.plate("emit_a", x - 0.33 + h * 0.085, 1.75, x - 0.275 + h * 0.085, 1.85 + ((h + k) * 7 % 5) * 0.07, y - 0.4275, 0, shade=(1, 0.5)[h % 2])
        p.plate("emit_b" if k == 4 else "emit_a", x + 0.24, 2.0, x + 0.34, 2.1, y - 0.4275, 0.01)
    block(p, "accent", 0, y, 2.44, 6.2, 0.82, 0.12, 0.02)
    ticks(p, -3.1, 0.02, 6.1, 0.1, y - 0.4525)
    p.light(0, -0.9, 2.0, "emit_a", 8, 0.4)


@fitting("frame.battery", (2.6, 2.6, 2.5), "Frame with bus bars round one battery block of 1.8 m", "power")
def _(p):
    block(p, "trim", 0, 0, 0, 2.6, 2.6, 0.06, 0.02, skip="d")
    ticks(p, -1.28, 0.005, 2.5, 0.05, -1.3025)
    for x in (-1.15, 1.15):
        for y in (-1.15, 1.15):
            block(p, "secondary", x, y, 0.06, 0.16, 0.16, 2.24, 0.02, shade=1.4)
        block(p, "secondary", x, 0, 2.3, 0.16, 2.46, 0.16, 0.02, shade=1.4)
        block(p, "secondary", 0, x, 2.3, 2.14, 0.16, 0.16, 0.02, shade=1.4)
    for s in (-0.4, 0.4):
        block(p, "primary", s, 0, 2.12, 0.12, 2.1, 0.12, 0.01, AMBER)
        block(p, "metal", s, 0, 1.76, 0.16, 0.16, 0.36)
    for k in range(3):
        p.plate("emit_a", -0.92 + k * 0.7, 2.34, -0.47 + k * 0.7, 2.42, -1.2325, 0.01, shade=0.6)
    p.solid((-1.3, -1.3, 1.3, 1.3, 2.4))


@fitting("tray.cable.2", (0.6, 2, 0.12), "Flat cable tray on the floor, 2 m along Y; one steps over it", "power")
def _(p):
    for k in (-0.12, 0.12):
        with p.pin(""):
            p.tube("dark", [(k, -1, 0.06), (k, 1, 0.06)], 0.05, 8)
        with p.pin(YELLOW), p.fine():
            p.tube("primary", [(k, -0.05, 0.06), (k, 0.05, 0.06)], 0.058, 8)
    for s in (-0.27, 0.27):
        block(p, "metal", s, 0, 0, 0.05, 2, 0.11, 0, shade=0.6, skip="d")
    p.solid()
