"""Shop fittings, street furniture, freight and planting. Shop fittings wear the shop's own livery and
plants wear natural colours; both are paint tables over the same nine slots."""

from math import cos, pi, radians, sin
from random import Random

from mathutils import Vector

from mesh import fillet
from structure import GRAPHITE, STEEL, armour, bar_lamp, frame_opening, octagon, piece, sector


# ---- weapons shop ------------------------------------------------------------------------------
@piece("case.wall.1", (1, 1, 3), "Lit glass wall case, one cell; holds two long guns upright", ("light",))
def _(p):
    p.box("metal", (0.0, 1.0), (-0.50, -0.05), (0, 0.42), 0.03, 2, skip="b", shade=GRAPHITE * 1.2)
    p.box("dark", (0.08, 0.92), (-0.515, -0.45), (0.10, 0.32), 0.012, skip="b")
    p.box("accent", (0.40, 0.60), (-0.525, -0.5), (0.18, 0.24), 0.008, skip="b")
    for x0, x1 in ((0.0, 0.09), (0.91, 1.0)):
        p.box("metal", (x0, x1), (-0.50, -0.05), (0.40, 2.30), 0.02, skip="bud", shade=GRAPHITE * 1.4)
    p.box("primary", (0.08, 0.92), (-0.10, -0.06), (0.40, 2.30), 0, skip="lrudb", shade=0.75)
    frame_opening(p, 0.05, 0.40, 0.95, 2.32, 0.14, (-0.515, -0.46), band=0.05, shade=GRAPHITE * 1.8)
    p.prism("glass", octagon(0.09, 0.44, 0.91, 2.28, 0.12), -0.49, -0.48, "y", 0)
    p.box("emit_a", (0.14, 0.86), (-0.42, -0.36), (2.24, 2.275), 0)
    p.box("emit_b", (0.14, 0.86), (-0.42, -0.36), (0.43, 0.455), 0)
    p.box("metal", (0.14, 0.86), (-0.20, -0.10), (1.60, 1.65), 0.01, shade=0.35)
    p.box("metal", (0.14, 0.86), (-0.24, -0.10), (0.62, 0.68), 0.01, shade=0.35)
    p.prism("secondary", [(-0.05, 2.30), (-0.52, 2.30), (-0.52, 2.46), (-0.40, 2.58), (-0.05, 2.58)], 0, 1, "x", 0.025, 2)
    p.box("emit_a", (0.26, 0.74), (-0.535, -0.50), (2.355, 2.405), 0.008, skip="b")
    p.light(0.5, -0.36, 1.9, "cool", 12, 0.15)
    for i, x in enumerate((0.31, 0.69)):
        p.socket(f"socket.goods.{i + 1}", x, -0.30, 1.0, [0.36, 1.7])


@piece("shelf.wall.2", (2, 1, 3), "Open wall shelves in a steel bay", ("light",))
def _(p):
    p.box("metal", (0, 2), (-0.08, -0.05), (0, 2.5), 0, skip="lrb", shade=GRAPHITE * 0.8)
    for x0, x1 in ((0.0, 0.10), (1.90, 2.0)):
        p.box("metal", (x0, x1), (-0.52, -0.05), (0, 2.58), 0.025, 2, skip="bd", shade=GRAPHITE * 1.4)
    for z in (0.10, 0.92, 1.72):
        p.box("metal", (0.08, 1.92), (-0.50, -0.05), (z, z + 0.06), 0.012, skip="b", shade=0.5)
        p.box("emit_b", (0.2, 1.8), (-0.46, -0.42), (z + 0.70 if z < 1.7 else 2.44, z + 0.722 if z < 1.7 else 2.462), 0)
    p.prism("secondary", [(-0.05, 2.46), (-0.54, 2.46), (-0.54, 2.52), (-0.42, 2.64), (-0.05, 2.64)], 0, 2, "x", 0.025, 2)
    p.box("emit_a", (0.6, 1.4), (-0.555, -0.52), (2.475, 2.52), 0.008, skip="b")
    p.light(1, -0.6, 1.7, "emit_b", 9, 0.4)
    for i in range(6):
        p.socket(f"socket.goods.{i + 1}", 0.5 + (i % 2), -0.28, (0.16, 0.98, 1.78)[i // 2], [0.8, 0.6])


ISLAND = [(0.0, 0.10), (0.0, 0.82), (0.20, 1.12), (1.10, 1.12), (1.30, 0.82), (1.30, 0.10)]


@piece("locker.island.3", (4, 2, 1), "Locker island: pale chamfered shell, lit glass bays, sloped screen end", ("light",))
def _(p):
    inset = lambda d: [(min(max(y, d), 1.3 - d), z - (d if z > 1 else 0)) for y, z in ISLAND]
    p.box("dark", (0.1, 3.4), (0.08, 1.22), (0, 0.12), 0, skip="d")
    p.box("metal", (0.04, 3.46), (0.03, 1.27), (0.08, 0.24), 0.03, 2, skip="d", shade=GRAPHITE * 1.2)
    # Core with white display backs, then ribs, lid and glass.
    p.box("primary", (0.5, 3.4), (0.60, 0.70), (0.2, 1.0), 0, skip="lrud", shade=0.8)
    p.prism("primary", [(0.16, 1.0), (0.24, 1.115), (1.06, 1.115), (1.14, 1.0)], 0.45, 3.45, "x", 0.02, 2, 0.82)
    for x in (0.42, 1.40, 2.38, 3.36):
        p.prism("primary", ISLAND, x, x + 0.14, "x", 0.028, 2)
        for y in (-0.012, 1.292):
            p.box("emit_a", (x + 0.045, x + 0.095), (y, y + 0.02), (0.42, 0.66), 0.006)
    for x in (0.56, 1.54, 2.52):
        a, b = x, x + 0.84
        for y, s in ((0.04, 1), (1.26, -1)):
            p.box("glass", (a, b), (y - 0.005, y + 0.005), (0.24, 0.80), 0, skip="lrud")
            lo, hi = sorted((y + 0.05 * s, y + 0.40 * s))
            p.box("metal", (a, b), (lo, hi), (0.52, 0.54), 0, shade=0.6)
            lo, hi = sorted((y + 0.03 * s, y + 0.07 * s))
            p.box("emit_b", (a + 0.04, b - 0.04), (lo, hi), (0.92, 0.945), 0)
            p.box("emit_b", (a + 0.04, b - 0.04), (lo, hi), (0.245, 0.265), 0)
        for y in ((0.05, 0.20), (1.10, 1.25)):
            z = (0.82, 1.06) if y[0] < 0.5 else (1.06, 0.82)
            n = 1 if y[0] < 0.5 else -1
            q = [(a, y[0], z[0]), (b, y[0], z[0]), (b, y[1], z[1]), (a, y[1], z[1])]
            p.face("glass", q)
        for i, yy in enumerate((0.36, 0.94)):
            for k in range(5):
                c = ("accent", "trim", "secondary")[(k + i) % 3]
                p.box(c, (a + 0.05 + k * 0.155, a + 0.17 + k * 0.155), (yy - 0.09, yy + 0.09), (0.24, 0.24 + 0.14 + 0.05 * ((k + i) % 3)), 0.012)
                p.box(("secondary", "accent", "metal")[(k * 2 + i) % 3], (a + 0.05 + k * 0.155, a + 0.16 + k * 0.155), (yy - 0.07, yy + 0.07), (0.54, 0.54 + 0.12 + 0.04 * (k % 2)), 0.012)
    # Console end: dark block, sloped screen seat, stencil code and hazard ticks.
    p.prism("secondary", [(0.0, 0.10), (0.0, 0.72), (0.26, 1.12), (0.45, 1.12), (0.45, 0.10)], 0.06, 1.24, "y", 0.035, 2)
    p.light(1.95, -0.25, 0.6, "emit_b", 7, 0.3)
    p.light(1.95, 0.65, 0.95, "emit_b", 5, 0.3)


@piece("print.island", (4, 2, 1), "Code print on the end of a locker island")
def _(p):
    with p.at(0, 1.24, 0, -pi / 2):
        p.text("primary", "M2-07", 0.59, -0.004, 0.40, 0.20, "center")
        p.text("primary", "LOCKER BAY", 0.59, -0.004, 0.28, 0.08, "center")


@piece("screen.slope", (1, 1, 1), "Small sloped screen, blue")
def _(p):
    p.box("dark", (0, 0.86), (-0.03, 0.01), (0, 0.40), 0.015, skip="b")
    screen(p, 0.03, 0.03, 0.80, 0.34, -0.033)


def screen(p, x, z, w, h, y):
    """Blue console picture: header, a gun outline and data lines."""
    p.plate("emit_a", x, z, x + w, z + h, y, 0.012, shade=0.10)
    p.plate("emit_a", x + w * 0.05, z + h * 0.84, x + w * 0.55, z + h * 0.91, y - 0.002, 0, shade=0.9)
    gx, gz, k = x + w * 0.12, z + h * 0.44, w * 0.76
    gun = [(0, 0.06), (0.16, 0.10), (0.30, 0.10), (0.34, 0.15), (0.58, 0.15), (0.60, 0.10), (1.0, 0.10), (1.0, 0.05), (0.62, 0.05), (0.60, 0.0), (0.50, 0.0), (0.47, -0.12), (0.41, -0.12), (0.42, 0.0), (0.36, 0.0), (0.31, -0.10), (0.25, -0.10), (0.28, 0.0), (0.16, 0.0), (0.0, -0.07)]
    p.flat("emit_a", [(gx + a * k, gz + b * k) for a, b in gun], 0, y - 0.002, 0, shade=1.0)
    for i in range(3):
        p.plate("emit_a", x + w * 0.05, z + h * (0.06 + i * 0.07), x + w * (0.42 - 0.08 * i), z + h * (0.09 + i * 0.07), y - 0.002, 0, shade=0.5)
        p.plate("emit_a", x + w * 0.62, z + h * (0.06 + i * 0.07), x + w * (0.95 - 0.06 * i), z + h * (0.09 + i * 0.07), y - 0.002, 0, shade=0.5)


@piece("screen.wall", (1, 0, 1), "Wall control screen in a chamfered frame", ("light",))
def _(p):
    p.prism("secondary", octagon(0, 0, 0.62, 0.86, 0.09), -0.09, 0, "y", 0.02, 2, skip_ends="1")
    screen(p, 0.06, 0.08, 0.50, 0.70, -0.093)
    p.light(0.31, -0.3, 0.4, "emit_a", 2.5, 0.2)


@piece("counter.shop.3", (3, 1, 2), "Sales counter: dark front, pale top, light lines", ("light",))
def _(p):
    p.box("dark", (0.08, 2.92), (0.16, 0.84), (0, 0.12), 0, skip="d")
    p.prism("metal", [(0.10, 0.10), (0.06, 0.30), (0.06, 0.92), (0.88, 0.92), (0.88, 0.10)], 0.02, 2.98, "x", 0.03, 2, GRAPHITE * 1.3)
    for x in (0.10, 1.04, 1.98):
        armour(p, "secondary", x, 0.24, x + 0.90, 0.82, 0.08, 0.10, 0.035, 0.02)
    p.box("primary", (0, 3), (0.02, 0.94), (0.94, 1.03), 0.035, 2)
    p.box("emit_a", (0.08, 2.92), (0.030, 0.055), (0.895, 0.925), 0)
    for x in (0.26, 1.20, 2.14):
        bar_lamp(p, x + 0.08, x + 0.50, 0.17, 0.10)
    p.box("metal", (0.30, 0.62), (0.34, 0.60), (1.03, 1.10), 0.015, shade=0.5)
    p.socket("socket.goods.1", 1.6, 0.48, 1.03, [1.0, 0.6])
    p.socket("screen", 2.45, 0.5, 1.03, [0.73, 0.34], 0.35)
    p.light(1.5, -0.3, 0.6, "emit_a", 10, 0.5)


# ---- noodle bar --------------------------------------------------------------------------------
@piece("counter.bar.4", (4, 1, 1), "Bar counter with a foot rail and a warm underglow", ("light",))
def _(p):
    p.box("accent", (0.0, 4), (-0.20, 0.42), (0.10, 0.98), 0.04, 2, skip="d")
    p.box("dark", (0.04, 3.96), (-0.12, 0.38), (0, 0.12), 0.01, skip="d")
    for i in range(8):
        p.box("trim", (0.06 + i * 0.49, 0.45 + i * 0.49), (-0.235, -0.18), (0.24, 0.86), 0.025, skip="b")
    p.box("primary", (-0.06, 4.06), (-0.44, 0.50), (0.98, 1.08), 0.04, 2)
    p.box("emit_b", (0.05, 3.95), (-0.32, -0.29), (0.955, 0.982), 0)
    for x in (0.55, 2.02, 3.0):
        bar_lamp(p, x, x + 0.50, 0.17, -0.20)
    p.tube("metal", [(0.05, -0.34, 0.20), (3.95, -0.34, 0.20)], 0.028, 8)
    for x in (0.3, 2.0, 3.7):
        p.box("metal", (x - 0.02, x + 0.02), (-0.34, -0.18), (0.18, 0.22), 0)
    p.light(2, -0.6, 0.6, "emit_b", 10, 0.6)


@piece("stool.bar", (1, 1, 1), "Bar stool")
def _(p):
    p.cylinder("metal", (0, 0), 0.21, (0, 0.05), 16, 0.02)
    p.cylinder("metal", (0, 0), 0.035, (0.04, 0.68), 8, 0)
    p.lathe("metal", [(0.15, 0.28), (0.17, 0.28), (0.17, 0.31), (0.15, 0.31)], sides=16)
    p.lathe("trim", [(0.10, 0.66), (0.21, 0.66), (0.23, 0.69)], sides=16)
    p.lathe("accent", [(0.23, 0.69), (0.235, 0.74), (0.20, 0.78), (0, 0.785)], sides=16, sharp=0.5)


@piece("lamp.lantern", (1, 1, 1), "Paper lantern, hangs from its top", ("light",))
def _(p):
    p.tube("dark", [(0, 0, 0), (0, 0, -0.16)], 0.012, 5, caps=False)
    p.lathe("dark", [(0, -0.60), (0.09, -0.60), (0.10, -0.555)], sides=12)
    body = [(0.10, -0.555), (0.17, -0.50), (0.205, -0.42), (0.21, -0.36), (0.205, -0.30), (0.17, -0.22), (0.10, -0.165)]
    p.lathe("emit_b", body, sides=16, sharp=0.3, shade=0.75)
    p.lathe("dark", [(0.10, -0.165), (0.09, -0.12), (0, -0.12)], sides=12)
    p.light(0, 0, -0.75, "emit_b", 14, 0.18)


@piece("kitchen.range.2", (2, 1, 3), "Noodle range: two pots, a hob and a hood", ("light",))
def _(p):
    p.box("metal", (0.02, 1.98), (-0.86, -0.13), (0.08, 0.92), 0.03, 2, skip="b", shade=0.75)
    p.box("dark", (0.05, 1.95), (-0.82, -0.13), (0, 0.1), 0, skip="bd")
    for x in (0.12, 1.06):
        p.box("dark", (x, x + 0.82), (-0.875, -0.8), (0.2, 0.7), 0.02, skip="b")
        p.box("metal", (x + 0.1, x + 0.72), (-0.91, -0.87), (0.62, 0.65), 0.01)
    p.box("metal", (0, 2), (-0.90, -0.13), (0.90, 0.96), 0.02, skip="b")
    for x, s in ((0.52, 1.0), (1.46, 0.85)):
        p.cylinder("emit_b", (x, -0.5), 0.17 * s, (0.955, 0.975), 12, 0, shade=0.6)
        p.lathe("metal", [(0.24 * s, 0.98), (0.27 * s, 1.0), (0.27 * s, 1.30), (0.29 * s, 1.32), (0.25 * s, 1.33), (0.24 * s, 1.27), (0, 1.27)], (x, -0.5), 16, sharp=0.6)
    p.lathe("primary", [(0.23, 1.275), (0, 1.29)], (0.52, -0.5), 16, sharp=0.3)
    p.prism("metal", [(-0.12, 2.3), (-0.95, 2.3), (-0.95, 2.42), (-0.45, 2.85), (-0.12, 2.85)], 0.05, 1.95, "x", 0.03, 2)
    p.box("metal", (0.7, 1.3), (-0.42, -0.13), (2.8, 3.46), 0.02, skip="b")
    p.box("emit_b", (0.3, 1.7), (-0.75, -0.45), (2.285, 2.302), 0, skip="u")
    p.light(1, -0.6, 2.2, "warm", 14, 0.3)


@piece("shelf.bowls.2", (2, 1, 2), "Shelf of bowls and bottles")
def _(p):
    rnd = Random(7)
    for z in (1.42, 2.02):
        p.box("trim", (0.04, 1.96), (-0.42, -0.12), (z, z + 0.05), 0.015)
        x = 0.16
        while x < 1.84:
            kind = rnd.random()
            if kind < 0.55:
                for k in range(rnd.choice((1, 2, 3))):
                    b = z + 0.05 + k * 0.045
                    p.lathe("primary" if rnd.random() < 0.6 else "accent", [(0.045, b), (0.10, b + 0.07), (0.105, b + 0.085), (0.09, b + 0.08), (0, b + 0.05)], (x + 0.06, -0.27), 10, sharp=0.5)
                x += 0.27
            else:
                h = rnd.uniform(0.20, 0.30)
                p.lathe(rnd.choice(("emit_a", "metal", "accent")), [(0.05, z + 0.05), (0.05, z + 0.05 + h * 0.6), (0.02, z + 0.05 + h * 0.8), (0.02, z + 0.05 + h), (0, z + 0.05 + h)], (x + 0.03, -0.27), 8, sharp=0.6, shade=0.3)
                x += 0.15


@piece("menu.board.2", (2, 0, 1), "Backlit menu", ("light",))
def _(p):
    p.box("dark", (0.04, 1.96), (-0.20, -0.12), (0, 0.80), 0.03, 2, skip="b")
    for x, rows in ((0.12, ("RAMEN 12", "UDON 11", "SOBA 9")), (1.06, ("GYOZA 6", "MISO 4", "TEA 2"))):
        for i, r in enumerate(rows):
            p.text("emit_b" if i else "emit_a", r, x, -0.204, 0.56 - i * 0.215, 0.125)
    p.light(1, -0.6, 0.3, "emit_b", 5, 0.3)


# ---- street kiosk ------------------------------------------------------------------------------
@piece("kiosk.stall.3", (3, 3, 3), "Stand-alone 3 x 3 m stall: counter on three sides, roof, shutter boxes", ("light",))
def _(p):
    p.box("metal", (0.05, 2.95), (0.05, 2.95), (0, 0.06), 0.02, skip="d", shade=0.45)
    # Counters: front, left, right. The back is a stock wall with a staff gap.
    for x, y in (((0.14, 2.86), (0.14, 0.62)), ((0.14, 0.62), (0.6, 2.3)), ((2.38, 2.86), (0.6, 2.3))):
        p.box("primary", x, y, (0.05, 0.98), 0.05, 2, skip="d")
    p.box("accent", (0.125, 2.875), (0.125, 0.3), (0.26, 0.38), 0.01)
    p.box("accent", (0.125, 0.3), (0.3, 2.3), (0.26, 0.38), 0.01)
    p.box("accent", (2.7, 2.875), (0.3, 2.3), (0.26, 0.38), 0.01)
    top = [(0.02, 0.02), (2.98, 0.02), (2.98, 2.36), (2.32, 2.36), (2.32, 0.70), (0.68, 0.70), (0.68, 2.36), (0.02, 2.36)]
    p.prism("trim", top, 0.98, 1.07, "z", 0.03, 2)
    p.box("emit_b", (0.12, 2.88), (0.10, 0.125), (0.945, 0.975), 0)
    p.box("emit_b", (0.10, 0.125), (0.12, 2.3), (0.945, 0.975), 0)
    for x in (0.45, 1.95):
        bar_lamp(p, x, x + 0.6, 0.62, 0.14)
    with p.at(0.14, 2.3, 0, -pi / 2):
        for x in (0.25, 1.35):
            bar_lamp(p, x, x + 0.6, 0.62, 0.0)
    p.box("secondary", (0.14, 2.0), (2.62, 2.86), (0.05, 2.5), 0.04, 2, skip="d")
    for z in (1.15, 1.72):
        p.box("trim", (0.2, 1.94), (2.36, 2.64), (z, z + 0.05), 0.015)
    p.box("emit_b", (0.24, 1.9), (2.58, 2.615), (2.28, 2.32), 0)
    for x in (0.16, 2.84):
        for y in (0.16, 2.84):
            p.box("metal", (x - 0.055, x + 0.055), (y - 0.055, y + 0.055), (0.05, 2.52), 0.02, skip="d")
    # Shutter boxes under the eaves, rolled up.
    p.box("metal", (0.22, 2.78), (0.10, 0.26), (2.30, 2.46), 0.05, 2, shade=0.6)
    p.box("metal", (0.10, 0.26), (0.26, 2.74), (2.30, 2.46), 0.05, 2, shade=0.6)
    p.box("metal", (2.74, 2.90), (0.26, 2.74), (2.30, 2.46), 0.05, 2, shade=0.6)
    # Roof: a deep dark eaves ring around a glass lantern, so the game camera looks inside.
    for x, y in (((-0.12, 3.12), (-0.12, 0.62)), ((-0.12, 3.12), (2.38, 3.12)), ((-0.12, 0.62), (0.5, 2.5)), ((2.38, 3.12), (0.5, 2.5))):
        p.box("secondary", x, y, (2.46, 3.02), 0.08, 2)
    p.box("accent", (-0.135, 3.135), (-0.135, 0.2), (2.50, 2.57), 0.012)
    p.box("accent", (-0.135, 0.2), (-0.135, 3.135), (2.50, 2.57), 0.012)
    for a in (0.56, 1.5, 2.44):
        p.box("trim", (a - 0.04, a + 0.04), (0.56, 2.44), (2.98, 3.06), 0.015)
        p.box("trim", (0.56, 2.44), (a - 0.04, a + 0.04), (2.98, 3.06), 0.015)
    p.plate("glass", 0.56, 0.56, 2.44, 2.44, 3.02, 0.0, "top")
    for x, y, w, d in ((0.05, 2.62, 1.0, 0.34),):
        p.box("metal", (x, x + w), (y, y + d), (3.0, 3.16), 0.04, 2, shade=0.7)
        for i in range(5):
            p.box("dark", (x + 0.1 + i * 0.17, x + 0.2 + i * 0.17), (y + 0.06, y + d - 0.06), (3.155, 3.17), 0)
    p.light(1.5, 1.4, 2.4, "warm", 38, 0.4)
    p.socket("sign.neon", 1.5, -0.23, 2.74, [3.0, 0.45])
    for i in range(6):
        p.socket(f"socket.goods.{i + 1}", 0.45 + (i % 3) * 0.62, 2.49, (1.20, 1.77)[i // 3], [0.5, 0.45])
    p.light(1.5, -0.5, 2.3, "warm", 14, 0.4)


@piece("stock.brew", (2, 1, 2), "Jars, cups and a coffee machine for a drinks stall")
def _(p):
    for z in (1.20, 1.77):
        for i in range(7):
            slot = ("emit_b", "emit_a", "accent")[(i + (z > 1.5)) % 3]
            p.cylinder(slot, (0.32 + i * 0.25, 2.49), 0.08, (z, z + 0.24), 10, 0.015, shade=0.35)
            p.cylinder("dark", (0.32 + i * 0.25, 2.49), 0.07, (z + 0.24, z + 0.28), 10, 0.01)
    p.box("metal", (0.2, 0.62), (0.85, 1.55), (1.07, 1.50), 0.05, 2)
    p.box("dark", (0.6, 0.64), (0.95, 1.45), (1.12, 1.40), 0.01)
    p.box("emit_a", (0.635, 0.645), (1.0, 1.1), (1.42, 1.46), 0)
    for x, y in ((1.0, 0.35), (1.18, 0.42), (2.2, 0.32), (2.55, 1.2)):
        p.lathe("primary", [(0.035, 1.07), (0.05, 1.19), (0.045, 1.19), (0.04, 1.16), (0, 1.16)], (x, y), 10)


# ---- street furniture --------------------------------------------------------------------------
@piece("bench.2", (2, 1, 1), "Steel bench: dark cushions on a pale base")
def _(p):
    armour_box = lambda x0, x1: p.box("primary", (x0, x1), (0.16, 0.78), (0.05, 0.36), 0.04, 2, skip="d")
    p.box("dark", (0.15, 1.85), (0.22, 0.72), (0, 0.08), 0, skip="d")
    armour_box(0.10, 0.98)
    armour_box(1.02, 1.90)
    bar_lamp(p, 0.30, 0.80, 0.22, 0.165)
    bar_lamp(p, 1.20, 1.70, 0.22, 0.165)
    p.light(1, -0.2, 0.25, "emit_b", 6, 0.3)
    for i in range(3):
        x = 0.10 + i * 0.605
        p.box("secondary", (x, x + 0.59), (0.10, 0.74), (0.37, 0.49), 0.045, 2)
        with p.at(x, 0.76, 0.52, 0, -0.18):
            p.box("secondary", (0, 0.59), (-0.05, 0.06), (0, 0.44), 0.04, 2)
    for x in (0.03, 1.97):
        p.tube("metal", fillet([(x, 0.78, 0.18), (x, 0.80, 0.70), (x, 0.10, 0.70), (x, 0.10, 0.02)], 0.12), 0.028, 8)


@piece("bin.street", (1, 1, 1), "Street bin, two flaps")
def _(p):
    p.box("primary", (0.2, 0.8), (0.24, 0.76), (0.06, 0.92), 0.06, 2, skip="d")
    p.box("dark", (0.23, 0.77), (0.27, 0.73), (0, 0.08), 0, skip="d")
    p.box("secondary", (0.17, 0.83), (0.21, 0.79), (0.86, 1.04), 0.05, 2)
    p.box("dark", (0.28, 0.72), (0.225, 0.26), (0.62, 0.80), 0.02, skip="b")
    p.box("accent", (0.19, 0.81), (0.23, 0.3), (0.36, 0.46), 0.01)
    p.plate("dark", 0.36, 0.36, 0.64, 0.64, 1.043, 0.08, "top")


@piece("banner.2", (1, 1, 2), "Faction banner on a column; takes the badge")
def _(p):
    p.tube("metal", [(0.12, 0, 2.26), (0.88, 0, 2.26)], 0.03, 8)
    p.box("accent", (0.17, 0.83), (-0.025, 0.0), (0.22, 2.26), 0.01)
    p.prism("accent", [(0.17, 0.23), (0.83, 0.23), (0.5, 0.0)], -0.025, 0.0, "y", 0.008)
    p.box("trim", (0.17, 0.83), (-0.032, 0.004), (2.02, 2.08), 0)
    p.box("trim", (0.17, 0.83), (-0.032, 0.004), (0.40, 0.44), 0)


@piece("poster.a", (1, 0, 2), "Screen print: noodles, day and night", ("light",))
def _(p):
    p.plate("emit_a", 0.0, 0.0, 1.24, 1.40, 0, 0.04, shade=0.16)
    disc = [(0.62 + 0.36 * cos(2 * pi * i / 28), 0.82 + 0.36 * sin(2 * pi * i / 28)) for i in range(28)]
    p.flat("emit_a", disc, 0, -0.004, 0, shade=0.8)
    for i, w in enumerate((0.62, 0.50, 0.34)):
        p.plate("dark", 0.62 - w / 2, 0.60 + i * 0.09, 0.62 + w / 2, 0.65 + i * 0.09, -0.008, 0.0)
    p.text("emit_b", "FLY SAFE", 0.62, -0.008, 0.20, 0.19, "center")
    p.text("emit_b", "EAT FIRST", 0.62, -0.008, 0.07, 0.085, "center", shade=0.7)
    p.light(0.62, -0.5, 0.7, "emit_a", 6, 0.4)


@piece("robot.sweeper", (1, 1, 1), "Floor cleaning robot")
def _(p):
    p.lathe("dark", [(0.30, 0.02), (0.33, 0.05), (0.33, 0.12)], sides=20)
    p.lathe("primary", [(0.33, 0.12), (0.34, 0.16), (0.30, 0.25), (0.20, 0.30), (0, 0.31)], sides=20, sharp=0.4)
    p.lathe("emit_a", [(0.336, 0.125), (0.345, 0.14), (0.336, 0.155)], sides=20, sharp=0.2)
    p.cylinder("secondary", (0, 0.05), 0.11, (0.29, 0.37), 12, 0.02)
    p.box("emit_b", (-0.05, 0.05), (-0.07, -0.05), (0.32, 0.345), 0)
    for s in (-1, 1):
        p.cylinder("accent", (0.22 * s, -0.24), 0.10, (0.01, 0.04), 10, 0.01)


# ---- freight -----------------------------------------------------------------------------------
def crate(p, w, d, h, tag=True):
    """Hard case: body, corner guards, lid seam, latches and a tag plate."""
    p.box("primary", (0.03, w - 0.03), (0.03, d - 0.03), (0.04, h * 0.66), 0.045, 2, skip="d")
    p.box("primary", (0.02, w - 0.02), (0.02, d - 0.02), (h * 0.69, h), 0.055, 2)
    p.box("dark", (0.05, w - 0.05), (0.05, d - 0.05), (0, h * 0.72), 0, skip="du")
    g = min(w, d) * 0.17
    for x in (0, w - g):
        for y in (0, d - g):
            p.box("secondary", (x, x + g), (y, y + g), (0, h * 0.24), 0.03, 2, skip="d")
            p.box("secondary", (x, x + g), (y, y + g), (h * 0.78, h + 0.012), 0.03, 2)
    for k in (0.32, 0.62):
        p.box("accent", (w * k, w * k + 0.07), (0.0, 0.04), (h * 0.58, h * 0.80), 0.012, skip="b")
        p.box("accent", (0.0, 0.04), (d * k, d * k + 0.07), (h * 0.58, h * 0.80), 0.012, skip="r")
    if tag:
        p.box("secondary", (w * 0.28, w * 0.72), (d * 0.28, d * 0.72), (h - 0.01, h + 0.012), 0.015, 1, skip="d")
        for i in range(3):
            x = w * 0.36 + i * 0.09
            p.flat("trim", [(x, d * 0.36), (x + 0.05, d * 0.36), (x + 0.12, d * 0.46), (x + 0.07, d * 0.46)], 0, 0, h + 0.014, "top")
        p.box("emit_b", (w * 0.45, w * 0.55), (0.015, 0.03), (h * 0.30, h * 0.35), 0, skip="b")


piece("crate.m", (1, 1, 1), "Hard freight case, 0.96 m")(lambda p: crate(p, 0.96, 0.96, 0.80))
piece("crate.s", (1, 1, 1), "Hard freight case, 0.64 m")(lambda p: crate(p, 0.70, 0.50, 0.42, False))


@piece("trolley", (2, 1, 1), "Hand trolley with safety rails")
def _(p):
    p.box("secondary", (0.05, 1.95), (0.05, 0.95), (0.16, 0.28), 0.035, 2)
    for s in (0.05, 0.95):
        p.tube("accent", fillet([(0.12, s, 0.26), (0.12, s, 0.62), (1.88, s, 0.62), (1.88, s, 0.26)], 0.12), 0.028, 8)
    p.tube("accent", fillet([(1.93, 0.08, 0.26), (2.06, 0.08, 1.05), (2.06, 0.92, 1.05), (1.93, 0.92, 0.26)], 0.12), 0.032, 8)
    for i in range(6):
        x = 0.35 + i * 0.2
        p.flat("accent", [(x, 0.185), (x + 0.1, 0.185), (x + 0.16, 0.255), (x + 0.06, 0.255)], 0, 0.047, 0)
    for x in (0.3, 1.7):
        for y in (0.12, 0.88):
            with p.at(x, y, 0.1, 0, pi / 2):
                p.cylinder("dark", (0, 0), 0.10, (-0.035, 0.035), 12, 0.015, bottom=True)


# ---- planting ----------------------------------------------------------------------------------
@piece("planter.ring.4", (4, 4, 1), "Quarter of the round tree planter: pale plinths, black seats and amber lamps at the foot", ("light",))
def _(p):
    p.prism("metal", sector(2.05, 2.36, 0, pi / 2, 9), 0, 0.80, "z", 0.04, 2, GRAPHITE * 1.3, skip_ends="0")
    p.prism("dark", sector(2.4, 3.42, 0, pi / 2, 9), 0, 0.12, "z", 0, skip_ends="0")
    # Three seats and one wedge console per quarter.
    for a0, a1 in ((13, 38), (39, 64), (65, 90)):
        lo, hi = radians(a0 + 0.4), radians(a1 - 0.4)
        p.prism("primary", sector(2.42, 3.48, lo, hi, 4), 0.09, 0.36, "z", 0.035, 2, skip_ends="0")
        p.prism("secondary", sector(2.60, 3.44, lo, hi, 4), 0.37, 0.50, "z", 0.05, 2, 0.8)
        for k in range(2):
            m0, m1 = lo + (hi - lo) * k / 2 + 0.006, lo + (hi - lo) * (k + 1) / 2 - 0.006
            p.prism("secondary", sector(2.37, 2.60, m0, m1, 2), 0.48, 0.92, "z", 0.06, 2, 0.8)
        p.prism("emit_b", sector(3.475, 3.50, lo + 0.07, hi - 0.07, 4), 0.15, 0.21, "z", 0)
    lo, hi = radians(0.4), radians(12.6)
    p.prism("primary", sector(2.36, 3.56, lo, hi, 2), 0.06, 0.74, "z", 0.05, 2, skip_ends="0")
    p.prism("emit_b", sector(3.55, 3.575, lo + 0.05, hi - 0.05, 2), 0.50, 0.56, "z", 0)
    p.light(2.75, 2.75, 0.3, "emit_b", 16, 0.35)


@piece("planter.soil.4", (4, 4, 1), "Soil for the Atrium planter")
def _(p):
    p.flat("trim", [(0, 0)] + [(2.10 * cos(pi / 2 * i / 9), 2.10 * sin(pi / 2 * i / 9)) for i in range(10)], 0, 0, 0.70, "top")


@piece("planter.box.2", (2, 1, 1), "Planter box")
def _(p):
    p.box("primary", (0.03, 1.97), (0.12, 0.88), (0.06, 0.56), 0.05, 2, skip="d")
    p.box("dark", (0.08, 1.92), (0.17, 0.83), (0, 0.08), 0, skip="d")
    p.box("accent", (0.02, 1.98), (0.11, 0.89), (0.20, 0.29), 0.01)
    p.box("secondary", (0.0, 2.0), (0.09, 0.91), (0.50, 0.60), 0.03, 2)
    p.plate("dark", 0.12, 0.2, 1.88, 0.8, 0.602, 0.03, "top")


@piece("planter.box.1", (1, 1, 1), "Square pale planter with an amber lamp bar", ("light",))
def _(p):
    p.box("dark", (0.12, 0.88), (0.12, 0.88), (0, 0.10), 0, skip="d")
    p.prism("primary", [(0.14, 0.07), (0.86, 0.07), (0.94, 0.72), (0.06, 0.72)], 0.08, 0.92, "y", 0.05, 2)
    p.box("metal", (0.04, 0.96), (0.06, 0.94), (0.70, 0.80), 0.03, 2, shade=GRAPHITE * 1.3)
    p.plate("trim", 0.14, 0.16, 0.86, 0.84, 0.803, 0.03, "top", 0.4)
    bar_lamp(p, 0.30, 0.70, 0.42, 0.085)
    with p.at(0, 1, 0, -pi / 2):
        bar_lamp(p, 0.30, 0.70, 0.42, 0.10)
    p.light(0.5, -0.2, 0.4, "emit_b", 4, 0.15)


def blade_leaf(p, slot, base, yaw, length, width, lift, droop, shade):
    """A folded, bent leaf: two rows of quads, lit from both sides."""
    c, s = cos(yaw), sin(yaw)
    pts = []
    for i in range(5):
        t = i / 4
        r = length * t
        z = lift * t - droop * t * t
        w = width * (0.35 + 1.5 * t) * (1 - t) * 1.35 + 0.004
        mid = Vector((base[0] + c * r, base[1] + s * r, base[2] + z))
        side = Vector((-s, c, 0)) * w
        pts.append((mid + side + Vector((0, 0, w * 0.35)), mid, mid - side + Vector((0, 0, w * 0.35))))
    for a, b in zip(pts, pts[1:]):
        for q in ([a[0], a[1], b[1], b[0]], [a[1], a[2], b[2], b[1]]):
            n = (q[1] - q[0]).cross(q[3] - q[0])
            if n.z < 0:
                q = q[::-1]
            p.face(slot, q, shade=shade)
            p.face(slot, q[::-1], [(0, 0, -1)] * 4, shade * 0.6)


def fern(p, seed, n, length, tone):
    r = Random(seed)
    for i in range(n):
        y = 2 * pi * i / n + r.uniform(-0.25, 0.25)
        k = r.uniform(0.75, 1.1)
        inner = i % 2
        blade_leaf(p, "accent" if inner and tone else "primary", (0.03 * cos(y), 0.03 * sin(y), 0), y,
                   length * k * (0.7 if inner else 1), length * 0.13, length * (1.15 if inner else 0.75) * k,
                   length * (0.55 if inner else 0.7) * k, r.uniform(0.7, 1.0))


piece("plant.fern", (1, 1, 1), "Fern")(lambda p: fern(p, 3, 14, 0.62, True))
piece("plant.palm", (1, 1, 2), "Broad-leaved plant")(lambda p: fern(p, 9, 11, 0.95, False))


@piece("plant.big", (1, 1, 2), "Big glossy leaf plant for square planters")
def _(p):
    r = Random(21)
    for ring, (n, length, lift, tone) in enumerate(((7, 0.80, 0.95, 0.72), (6, 0.66, 1.25, 0.90), (4, 0.42, 1.35, 1.0))):
        for i in range(n):
            y = 2 * pi * (i + ring * 0.4) / n + r.uniform(-0.2, 0.2)
            k = r.uniform(0.85, 1.1)
            blade_leaf(p, "primary" if ring < 2 else "accent", (0.04 * cos(y), 0.04 * sin(y), 0), y, length * k, 0.115, lift * k, 0.62 * k, tone * r.uniform(0.85, 1))


def blob(p, slot, c, r, seed, shade=1.0, sides=8, squash=0.8):
    """Clipped foliage: a soft many-sided cushion with a flat underside."""
    rnd = Random(seed)
    rings = [(-0.55, 0.62), (-0.30, 0.93), (0.12, 1.0), (0.55, 0.80), (0.86, 0.42)]
    pts = []
    for z, k in rings:
        row = []
        for i in range(sides):
            a = 2 * pi * (i + rnd.uniform(-0.12, 0.12)) / sides
            q = r * k * rnd.uniform(0.92, 1.08)
            row.append(Vector((c[0] + q * cos(a), c[1] + q * sin(a), c[2] + z * r * squash)))
        pts.append(row)
    centre = Vector((c[0], c[1], c[2] - 0.1 * r))
    nrm = lambda v: (v - centre).normalized()
    for a, b in zip(pts, pts[1:]):
        for i in range(sides):
            j = (i + 1) % sides
            q = [a[i], a[j], b[j], b[i]]
            f = (q[1] - q[0]).cross(q[3] - q[0]).normalized()
            p.face(slot, q, [(nrm(v) + f * 1.1) for v in q], shade * (0.72 + 0.28 * max(0, f.z)))
    top = Vector((c[0], c[1], c[2] + r * squash * 0.98))
    for i in range(sides):
        q = [pts[-1][i], pts[-1][(i + 1) % sides], top]
        p.face(slot, q, [nrm(v) + Vector((0, 0, 1)) for v in q], shade)
    p.face(slot, pts[0][::-1], shade=shade * 0.4)


@piece("plant.bush", (1, 1, 1), "Clipped bush")
def _(p):
    for i, (x, y, z, r) in enumerate(((0, 0, 0.22, 0.32), (0.26, 0.10, 0.17, 0.22), (-0.2, 0.18, 0.18, 0.24), (0.04, -0.24, 0.15, 0.2))):
        blob(p, "primary" if i % 2 else "secondary", (x, y, z), r, i, 0.95)


@piece("plant.flowers", (1, 1, 1), "Low flowers")
def _(p):
    r = Random(5)
    blob(p, "secondary", (0, 0, 0.10), 0.26, 2, 0.9)
    for i in range(9):
        a, q = r.uniform(0, 2 * pi), r.uniform(0.03, 0.24)
        blob(p, "emit_a", (q * cos(a), q * sin(a), 0.28 + r.uniform(0, 0.08)), 0.055, i, 1, 5)


@piece("tree.atrium", (5, 5, 8), "The Atrium tree")
def _(p):
    r = Random(11)
    def limb(points, r0, r1):
        pts = fillet(points, 0.4, steps=2)
        # A tapering tube: short frusta share their rings closely enough for the game camera.
        n = len(pts)
        for i in range(n - 1):
            a, b = Vector(pts[i]), Vector(pts[i + 1])
            ra, rb = (r0 + (r1 - r0) * k / (n - 1) for k in (i, i + 1))
            t = (b - a).normalized()
            u = t.cross(Vector((0.3, 1, 0.1))).normalized()
            w = t.cross(u)
            for k in range(8):
                c0, c1 = 2 * pi * k / 8, 2 * pi * (k + 1) / 8
                d0, d1 = u * cos(c0) + w * sin(c0), u * cos(c1) + w * sin(c1)
                p.face("trim", [a + d0 * ra, a + d1 * ra, b + d1 * rb, b + d0 * rb], [d0, d1, d1, d0])

    for a in range(5):
        y = 2 * pi * a / 5 + 0.3
        limb([(0.62 * cos(y), 0.62 * sin(y), -0.02), (0.25 * cos(y), 0.25 * sin(y), 0.14), (0, 0, 0.7)], 0.05, 0.16)
    limb([(0, 0, 0), (0.06, 0.02, 1.3), (-0.06, 0.05, 2.7)], 0.30, 0.20)
    tips = []
    for i in range(6):
        y = 2 * pi * i / 6 + 0.2
        q = 1.35 if i % 2 else 1.05
        z = 3.7 if i % 2 else 4.4
        limb([(-0.05, 0.05, 2.45), (q * 0.45 * cos(y), q * 0.45 * sin(y), 3.0), (q * cos(y), q * sin(y), z)], 0.13, 0.05)
        tips.append((q * cos(y), q * sin(y), z))
    # Crown: dark cushions give the volume, a skin of folded leaves gives the outline.
    for k, (x, y, z) in enumerate(tips + [(0, 0, 4.9), (0.2, -0.3, 4.2)]):
        rad = r.uniform(0.80, 1.0)
        blob(p, "secondary", (x, y, z), rad * 0.86, 40 + k, 0.62, 8, 0.66)
        for i in range(44):
            u = r.uniform(-0.45, 1.0)
            a = r.uniform(0, 2 * pi)
            c = (1 - u * u) ** 0.5
            n = Vector((c * cos(a), c * sin(a), u))
            o = Vector((x, y, z)) + Vector((n.x, n.y, n.z * 0.72)) * rad * r.uniform(0.82, 1.08)
            t = n.cross(Vector((r.uniform(-1, 1), r.uniform(-1, 1), 0.4))).normalized()
            b = n.cross(t).normalized()
            s = r.uniform(0.15, 0.25)
            lift = n * s * 0.45
            quad = [o - t * s * 1.25, o - b * s * 0.62 + lift * 0.6, o + t * s * 1.25 + lift * 0.3, o + b * s * 0.62 + lift * 0.6]
            soft = (n + Vector((0, 0, 0.35))).normalized()
            slot = "accent" if u > 0.55 and r.random() < 0.45 else "primary" if u > -0.1 else "secondary"
            shade = 0.62 + 0.38 * max(0, u)
            p.face(slot, quad, [soft] * 4, shade)
            p.face(slot, quad[::-1], [-soft] * 4, shade * 0.7)
