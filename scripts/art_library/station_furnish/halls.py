"""What fills a wide floor and says what the hall is for: bays with ore, a table with the lanes of the system, a rack
with small drones, the mark of a guild in the floor, and paint on the floor of halls, streets and the arena.

Paint is flat and costs a few triangles; one walks over it."""

from math import cos, hypot, pi, sin
from random import Random

from control import drone_mark
from forms import GRAPHITE, STEEL, bar_lamp, cut_rect, fitting, inset, octagon, panel, ring, studs

RED, BLUE, GOLD, WHITE = "cargo:red", "cargo:blue", "cargo:amber", "cargo:white"
PAINT_M = 0.012  # paint lies this high over the plates
WORN = 0.82


# ---- paint on the floor --------------------------------------------------------------------------------
def stroke(p, slot, x0, y0, x1, y1, shade=WORN, z=PAINT_M):
    p.flat(slot, [(x0, y0), (x1, y0), (x1, y1), (x0, y1)], 0, 0, z, "top", shade)


def hoop(p, slot, r, wide, n, shade=WORN, z=PAINT_M, gaps=()):
    a, b = ring(r, n), ring(r - wide, n)
    for i in range(n):
        if i not in gaps:
            j = (i + 1) % n
            p.flat(slot, [a[i], a[j], b[j], b[i]], 0, 0, z, "top", shade)


def hatch(p, slot, x0, y0, x1, y1, step=0.5, wide=0.22, shade=WORN):
    """Slanted stripes in a rectangle, cut off at its edges."""
    h = y1 - y0
    n = int((x1 - x0 + h) / step)
    for i in range(n + 1):
        a = x0 - h + i * step
        q = [(a, y0), (a + wide, y0), (a + wide + h, y1), (a + h, y1)]
        for edge, keep in ((x0, lambda x: x >= x0 - 1e-9), (x1, lambda x: x <= x1 + 1e-9)):
            cut = []
            for k in range(len(q)):
                u, v = q[k - 1], q[k]
                if keep(u[0]) != keep(v[0]):
                    t = (edge - u[0]) / (v[0] - u[0])
                    cut.append((edge, u[1] + t * (v[1] - u[1])))
                if keep(v[0]):
                    cut.append(v)
            q = cut
        if len(q) > 2:
            p.flat(slot, q, 0, 0, PAINT_M, "top", shade)


@fitting("mark.ring.6", (6, 6, 0.02), "Paint on the floor of the arena: the ring in the middle, with four marks where fighters start", "combat")
def _(p):
    n = 18 if p.lod else 36
    with p.pin("paper"):
        hoop(p, "primary", 2.9, 0.13, n)
        hoop(p, "primary", 1.0, 0.10, n // 2)
        for k in range(4):
            with p.at(0, 0, 0, k * pi / 2):
                stroke(p, "primary", 1.25, -0.06, 2.45, 0.06)
    for k, pin in enumerate((RED, BLUE)):
        with p.pin(pin), p.at(0, 0, 0, k * pi):
            q = [(1.55 * cos(a), 1.55 * sin(a)) for a in (-0.55, -0.28, 0.0, 0.28, 0.55)]
            o = [(2.45 * cos(a), 2.45 * sin(a)) for a in (-0.55, -0.28, 0.0, 0.28, 0.55)]
            for i in range(4):
                p.flat("primary", [q[i], o[i], o[i + 1], q[i + 1]], 0, 0, PAINT_M - 0.004, "top", 0.9)
    p.solid()


@fitting("mark.zone.6", (6, 4, 0.02), "Paint on the floor: a field of one side of the arena, a frame with slanted stripes at both ends", "combat", RED)
def _(p):
    for y0, y1 in ((-1.95, -1.81), (1.81, 1.95)):
        stroke(p, "primary", -2.95, y0, 2.95, y1)
    for s in (-1, 1):
        stroke(p, "primary", s * 2.88 - 0.07, -1.81, s * 2.88 + 0.07, 1.81)
        hatch(p, "primary", min(s * 2.7, s * 1.9), -1.6, max(s * 2.7, s * 1.9), 1.6, 0.62, 0.26)
    p.solid()


@fitting("mark.line.4", (4, 0.2, 0.02), "Paint on the floor: a line of four metres", "cargo")
def _(p):
    with p.pin("paper"):
        stroke(p, "primary", -2, -0.06, 2, 0.06)
    p.solid()


@fitting("mark.arrow.2", (2, 1, 0.02), "Paint on the floor: an arrow for whoever drives here; it points to the south at a turn of 0", "cargo", GOLD)
def _(p):
    with p.at(0, 0, 0, -pi / 2):
        stroke(p, "primary", -0.85, -0.11, 0.25, 0.11)
        p.flat("primary", [(0.20, -0.42), (0.90, 0.0), (0.20, 0.42)], 0, 0, PAINT_M, "top", WORN)
    p.solid()


@fitting("mark.bay.3", (3, 3, 0.02), "Paint on the floor: a place for goods, four corners and a stripe", "cargo", GOLD)
def _(p):
    for k in range(4):
        with p.at(0, 0, 0, k * pi / 2):
            stroke(p, "primary", -1.45, -1.45, -0.75, -1.33)
            stroke(p, "primary", -1.45, -1.33, -1.33, -0.75)
    hatch(p, "primary", -0.55, -1.45, 0.55, -1.2, 0.32, 0.15)
    p.solid()


@fitting("mark.cross.4", (4, 2, 0.02), "Paint on the floor: here people walk over a street", "cargo")
def _(p):
    with p.pin("paper"):
        for i in range(5):
            x = -1.6 + i * 0.8
            stroke(p, "primary", x - 0.2, -0.95, x + 0.2, 0.95)
    p.solid()


# ---- ore -----------------------------------------------------------------------------------------------
def heap(p, wide, deep, high, seed, slot="primary", centre=(0, 0)):
    """A heap of broken ore: steps that shrink to the top, no two corners in line."""
    r = Random(seed)
    n, steps = (9, 3) if p.lod else (12, 4)
    rows = []
    for k in range(steps):
        t = k / steps
        s = (1 - t) ** 0.8
        row = []
        for i in range(n):
            a = 2 * pi * (i + 0.5 * (k % 2)) / n
            q = r.uniform(0.86, 1.0) if k else 1.0
            # Between a circle and a square, so that it fills its bay.
            c, d = cos(a), sin(a)
            f = 1 / max(abs(c), abs(d)) ** 0.6
            row.append((centre[0] + wide / 2 * s * q * c * min(f, 1.25), centre[1] + deep / 2 * s * q * d * min(f, 1.25), high * t + (r.uniform(-0.05, 0.08) if k else 0)))
        rows.append(row)
    top = (centre[0] + 0.05, centre[1] - 0.04, high)
    tone = lambda: r.uniform(0.72, 1.28)
    for a, b in zip(rows, rows[1:]):
        for i in range(n):
            j = (i + 1) % n
            p.face(slot, [a[i], a[j], b[i]], shade=tone())
            p.face(slot, [a[j], b[j], b[i]], shade=tone())
    for i in range(n):
        p.face(slot, [rows[-1][i], rows[-1][(i + 1) % n], top], shade=tone())


def shard(p, slot, x, y, z, r, h, lean, shade=1.0):
    """One pointed crystal."""
    tip = (x + lean[0], y + lean[1], z + h)
    q = [(x + r * cos(2 * pi * i / 4 + 0.4), y + r * sin(2 * pi * i / 4 + 0.4), z) for i in range(4)]
    for i in range(4):
        p.face(slot, [q[i], q[(i + 1) % 4], tip], shade=shade * (0.8, 1.2, 1.0, 0.65)[i])


def ore_bay(name, note, ore, slot, gem, gem_slot, seed, size=1.0):
    @fitting(name, (4, 3, 1.5), note, "cargo", "safety")
    def _(p):
        with p.pin(WHITE):
            # Blocks that hold the ore: a wall at the back and one on each side.
            for x in (-1.32, 0, 1.32):
                p.box("primary", (x - 0.64, x + 0.64), (1.14, 1.46), (0, 1.28), 0.03, 1, 0.8)
            for s in (-1, 1):
                for y in (-0.72, 0.52):
                    p.box("primary", (s * 1.80 - 0.16, s * 1.80 + 0.16), (y - 0.60, y + 0.60), (0, 0.98), 0.03, 1, 0.74)
        # A painted top edge, dark and yellow at the ends that a lifter may hit.
        with p.pin(GOLD):
            p.box("primary", (-1.98, 1.98), (1.10, 1.48), (1.27, 1.35), 0.015)
            for s in (-1, 1):
                p.box("primary", (s * 1.80 - 0.18, s * 1.80 + 0.18), (-1.36, 1.12), (0.97, 1.04), 0.015)
                p.box("primary", (s * 1.80 - 0.175, s * 1.80 + 0.175), (-1.345, -1.31), (0.22, 0.74), 0, skip="b")
        with p.pin(ore):
            heap(p, 3.2, 2.6, 1.15, seed, slot, (0, -0.10))
        r = Random(seed + 1)
        with p.pin(gem):
            for i in range(5 if p.lod else 9):
                a, d = r.uniform(0, 2 * pi), r.uniform(0.15, 0.85)
                x, y = 1.35 * d * cos(a), -0.10 + 1.05 * d * sin(a)
                z = 1.15 * max(0.0, 1 - d ** 1.25) * 0.92
                shard(p, gem_slot, x, y, z - 0.05, r.uniform(0.08, 0.13) * size, r.uniform(0.24, 0.40) * size, (cos(a) * 0.16 * size, sin(a) * 0.16 * size))
        # Lumps that rolled out in front.
        with p.pin(ore):
            for x, y, s in ((-0.9, -1.38, 0.10), (0.3, -1.42, 0.07), (1.1, -1.36, 0.12)):
                shard(p, slot, x, y, 0, s * 1.3, s * 1.5, (0.02, 0.0), 1.1)
        p.solid((-1.98, -1.36, 1.98, 1.48, 1.35))


ore_bay("bay.ore.iron", "Bay with iron ore: a rust-brown heap between blocks, with bright grains in it", "den:iron", "primary", "cargo:amber", "primary", 11)
ore_bay("bay.ore.crystal", "Bay with crystal ore: grey rock with blue-green crystals in it", "cargo:dark", "primary", "medical", "emit_a", 23, 1.7)
ore_bay("bay.ore.ice", "Bay with ice: a pale blue heap", "lamp", "trim", "cargo:blue", "primary", 37)


# ---- freight control -----------------------------------------------------------------------------------
@fitting("table.lanes.4", (4, 2.0, 1.0), "Table with the lanes of the system: planets on their paths, the station in the middle, small ships on the way", "control")
def _(p):
    o = cut_rect((-1.95, 1.95), (-1.0, 1.0), 0.4)
    p.loft("dark", [(0, inset(o, 0.32)), (0.12, inset(o, 0.32))], 0, 1)
    p.loft("secondary", [(0.12, inset(o, 0.22)), (0.62, inset(o, 0.06))], 0, 1, 1.4)
    p.loft("primary", [(0.60, o), (0.82, o), (0.88, inset(o, 0.05))], 0.03, 1)
    with p.pin("screen"):
        # The lamp line under the edge.
        r = inset(o, 0.072)
        for i in range(8):
            a, b = r[i], r[(i + 1) % 8]
            if hypot(b[0] - a[0], b[1] - a[1]) < 1:
                continue  # over a corner its halo would reach past the table
            a, b = [(u[0] * 0.94 if abs(a[1] - b[1]) < 1e-6 else u[0], u[1]) for u in (a, b)]
            p.face("emit_a", [(*a, 0.56), (*b, 0.56), (*b, 0.59), (*a, 0.59)], shade=0.8)
    p.face("dark", [(x, y, 0.884) for x, y in inset(o, 0.14)], shade=0.8)
    z = 0.888
    n = 20 if p.lod else 36
    path = lambda r, i, squash=0.5: (r * cos(2 * pi * i / n), r * squash * sin(2 * pi * i / n))
    with p.pin("screen"):
        for r in (0.55, 0.98, 1.42):
            for i in range(n):
                a, b, c, d = path(r, i), path(r, i + 1), path(r - 0.022, i + 1), path(r - 0.022, i)
                p.flat("emit_a", [a, b, c, d], 0, 0, z, "top", 0.45)
        # Lanes from planet to planet.
        for a, b in (((0, 0), path(1.42, n * 0.12)), ((0, 0), path(0.98, n * 0.42)), (path(0.98, n * 0.42), path(1.42, n * 0.62)), ((0, 0), path(1.42, n * 0.86))):
            k = hypot(b[0] - a[0], b[1] - a[1])
            u, v = -(b[1] - a[1]) / k * 0.014, (b[0] - a[0]) / k * 0.014
            p.flat("emit_a", [(a[0] - u, a[1] - v), (b[0] - u, b[1] - v), (b[0] + u, b[1] + v), (a[0] + u, a[1] + v)], 0, 0, z + 0.002, "top", 1.0)
    # The station: a small gold cross of modules over a lit disc. The planets: half balls in their colours.
    with p.pin(GOLD):
        p.box("primary", (-0.16, 0.16), (-0.045, 0.045), (0.90, 0.97), 0.012)
        p.box("primary", (-0.045, 0.045), (-0.15, 0.15), (0.90, 0.99), 0.012)
    for r, t, size, pin in ((1.42, 0.12, 0.13, RED), (0.98, 0.42, 0.17, BLUE), (1.42, 0.62, 0.10, GOLD), (1.42, 0.86, 0.15, "leaf"), (0.55, 0.70, 0.07, WHITE)):
        with p.pin(pin):
            p.lathe("primary", [(size, 0.885), (size * 0.92, 0.885 + size * 0.45), (size * 0.6, 0.885 + size * 0.85), (0, 0.885 + size)], path(r, n * t), 8 if p.lod else 14, shade=1.2)
    with p.pin("paper"):
        for x, y, a in ((0.42, 0.27, 0.7), (-0.42, 0.18, 2.6), (0.62, -0.36, -0.6), (-1.02, 0.05, 1.9)):
            with p.at(x, y, 0.93, a):
                p.prism("primary", [(0.085, 0), (-0.06, 0.05), (-0.035, 0), (-0.06, -0.05)], 0, 0.03, "z", 0)
    # Panels to work on, one at each long side and end.
    for turn, y in ((0, -0.87), (pi, -0.87), (pi / 2, -1.80), (-pi / 2, -1.80)):
        with p.at(0, 0, 0, turn), p.pin("screen"):
            stroke(p, "emit_a", -0.34, y - 0.045, 0.34, y + 0.045, 0.55, 0.8855)
    p.light(0, 0, 1.3, "screen", 6, 0.5)
    p.solid((-1.95, -1.0, 1.95, 1.0, 0.9))  # low enough for a depth of 2 m: one vaults over it


# ---- drones --------------------------------------------------------------------------------------------
def small_drone(p, x, y, z, paint):
    with p.at(x, y, z, 0):
        with p.pin(paint):
            p.cbox("primary", (-0.13, 0.13), (-0.15, 0.15), (0.07, 0.21), 0.05, 0.012)
        for a in (-1, 1):
            for b in (-1, 1):
                c, n = (a * 0.27, b * 0.19), 6 if p.lod else 8
                p.loft("dark", [(0.10, ring(0.115, n, 0, c)), (0.16, ring(0.115, n, 0, c))], 0, 1, 1.8, (), "d")
                with p.fine():
                    p.flat("metal", ring(0.07, 6, 0, c), 0, 0, 0.1625, "top", 0.5)
            p.box("metal", (min(a * 0.12, a * 0.24), max(a * 0.12, a * 0.24)), (-0.16, 0.16), (0.12, 0.145), 0, shade=STEEL)
        with p.pin("screen"):
            p.plate("emit_a", -0.075, 0.115, 0.075, 0.165, -0.1515, 0)


@fitting("rack.drones.3", (3, 0.7, 2.4), "Rack on the wall where small drones wait and charge: three bays on two boards, a lamp for each", "drones")
def _(p):
    p.box("dark", (-1.46, 1.46), (-0.26, 0.33), (0, 0.12), 0, skip="d")
    p.box("dark", (-1.44, 1.44), (0.28, 0.33), (0.12, 2.3), 0, shade=1.3, skip="b")
    for x in (-1.46, -0.49, 0.49, 1.46):
        p.box("primary", (x - 0.035, x + 0.035), (-0.30, 0.33), (0.10, 2.32), 0.014)
    p.cbox("primary", (-1.5, 1.5), (-0.33, 0.34), (2.28, 2.40), 0.05, 0.02)
    bar_lamp(p, -1.2, 1.2, 2.34, -0.332, 0.05)
    for i in range(3):  # drawers with spare parts below
        x = (i - 1) * 0.975
        p.box("secondary", (x - 0.44, x + 0.44), (-0.29, -0.24), (0.16, 0.62), 0.014, shade=1.4, skip="b")
        p.box("metal", (x - 0.14, x + 0.14), (-0.31, -0.285), (0.50, 0.53), 0, shade=STEEL, skip="b")
    paints = (GOLD, GOLD, RED), (BLUE, GOLD, WHITE)
    for k, z in enumerate((0.72, 1.50)):
        p.box("metal", (-1.44, 1.44), (-0.30, 0.28), (z - 0.05, z), 0.008, shade=GRAPHITE * 2)
        for i in range(3):
            x = (i - 1) * 0.975
            with p.pin("signal"):
                p.plate("emit_a" if (i + k) % 3 else "emit_b", x - 0.10, z - 0.04, x + 0.10, z - 0.012, -0.302, 0)
            if (i, k) == (2, 0):
                continue  # this one is out
            p.box("dark", (x - 0.16, x + 0.16), (-0.12, 0.16), (z, z + 0.06), 0, shade=1.6)
            small_drone(p, x, 0.0, z, paints[k][i])
        with p.pin("screen"):
            p.box("emit_a", (-1.40, 1.40), (0.255, 0.28), (z + 0.60, z + 0.625), 0, skip="b")
    p.light(0, -0.4, 1.5, "screen", 6, 0.4)
    p.solid((-1.5, -0.33, 1.5, 0.33, 2.4))


@fitting("mark.drone.3", (3, 3, 0.02), "Paint on the floor: a place where drones land, a ring with the mark of a drone", "drones", GOLD)
def _(p):
    n = 16 if p.lod else 32
    hoop(p, "primary", 1.42, 0.10, n)
    with p.pin("paper"):
        with p.at(0, 0, PAINT_M, 0, -pi / 2):
            drone_mark(p, 0, 0, 0.85, "primary")
    p.solid()


# ---- the seat of a guild -------------------------------------------------------------------------------
@fitting("seal.floor.5", (5, 5, 0.02), "Inlay in the floor: the planet with its ring, the mark of the station's faction, in a gold and a red band", "office")
def _(p):
    n = 24 if p.lod else 40
    z = 0.010
    with p.pin(BLUE):
        p.flat("primary", ring(2.42, n), 0, 0, z, "top", 0.62)
    with p.pin(GOLD):
        hoop(p, "primary", 2.42, 0.10, n, 1.0, z + 0.004)
        hoop(p, "primary", 1.80, 0.05, n, 1.0, z + 0.004)
    with p.pin(RED):
        for k in range(8):  # eight points between the two bands
            a = 2 * pi * (k + 0.5) / 8
            c, d = cos(a), sin(a)
            p.flat("primary", [(2.26 * c, 2.26 * d), (2.05 * c - 0.11 * d, 2.05 * d + 0.11 * c), (1.86 * c, 1.86 * d), (2.05 * c + 0.11 * d, 2.05 * d - 0.11 * c)], 0, 0, z + 0.004, "top", 1.0)
    with p.pin("paper"):
        p.flat("primary", ring(0.78, n), 0, 0, z + 0.004, "top", 1.05)
    turn = -0.32
    put = lambda a, u, v: (u * cos(a) * cos(turn) - v * sin(a) * sin(turn), u * cos(a) * sin(turn) + v * sin(a) * cos(turn))
    for i in range(n):
        a, b = 2 * pi * i / n, 2 * pi * (i + 1) / n
        if a >= pi - 1e-6:  # in front of the planet, on a band of the ground colour
            with p.pin(BLUE):
                p.flat("primary", [put(a, 1.16, 0.22), put(b, 1.16, 0.22), put(b, 1.52, 0.50), put(a, 1.52, 0.50)][::-1], 0, 0, z + 0.007, "top", 0.62)
        elif abs(put(a, 1.3, 0.35)[0]) < 0.74:
            continue  # behind it
        with p.pin("paper"):
            p.flat("primary", [put(a, 1.24, 0.28), put(a, 1.44, 0.44), put(b, 1.44, 0.44), put(b, 1.24, 0.28)], 0, 0, z + 0.010, "top", 1.05)
    p.solid()
