"""Works deck, refinery, combat deck, bar kitchen. Machines come from the factory kits; this is what stands round them."""

from math import atan2, cos, pi, sin, tau
from random import Random

from forms import GRAPHITE, STEEL, bar_lamp, bolts, cut_rect, feet, fillet, fitting, handle, inset, octagon, panel, rect, ring, screen, slashes, strip, structure, studs, ticks
from goods import bottle


def tank(p, r, h, sides):
    """Upright pressure tank: pale shell with steel hoops, domed head, ladder and a level gauge."""
    n = 6 if r > 1.2 else 4
    if p.lod:
        sides = 16
    for i in range(n):
        a = tau * i / n + pi / n
        with p.at(cos(a) * r * 0.82, sin(a) * r * 0.82, 0, a):
            p.prism("metal", [(-0.12, 0), (0.12, 0), (0.09, 0.42), (-0.09, 0.42)], -0.08, 0.08, "y", 0.01, 1, GRAPHITE * 1.6)
            p.box("dark", (-0.17, 0.17), (-0.13, 0.13), (0, 0.035), 0.008)
    dome = r * 0.42
    prof = [(r * 0.45, 0.30), (r * 0.86, 0.38), (r, 0.58), (r, h - dome), (r * 0.94, h - dome * 0.62), (r * 0.74, h - dome * 0.28), (r * 0.42, h - dome * 0.06), (0, h)]
    p.lathe("primary", prof, (0, 0), sides, sharp=0.45)
    hoops = max(2, round((h - dome - 0.6) / 1.0))
    for i in range(hoops + 1):
        z = 0.62 + (h - dome - 0.72) * i / hoops
        hoop = [(r + 0.02, z - 0.045), (r + 0.02, z + 0.045)] if p.lod else [(r, z - 0.045), (r + 0.03, z - 0.035), (r + 0.03, z + 0.035), (r, z + 0.045)]
        p.lathe("metal", hoop, (0, 0), sides, shade=0.45, sharp=0.2)
    z = 0.62 + (h - dome - 0.72) * 0.5
    p.lathe("accent", [(r + 0.006, z + 0.12), (r + 0.006, z + 0.30)], (0, 0), sides)
    p.lathe("metal", [(0.17, h - 0.03), (0.17, h + 0.08), (0.22, h + 0.09), (0.22, h + 0.13), (0, h + 0.13)], (0, 0), 12, shade=0.6)
    # Gauge and code field on the front.
    y = -r * cos(pi / sides) - 0.02
    p.box("secondary", (-0.34, 0.34), (y - 0.04, y + 0.10), (0.95, 1.75), 0.02, 2, 1.5, skip="b")
    p.plate("dark", 0.14, 1.05, 0.24, 1.65, y - 0.0415, 0.02)
    p.plate("emit_a", 0.155, 1.065, 0.225, 1.42, y - 0.043, 0.01)
    p.socket("sign.code", -0.10, y - 0.043, 1.40, [0.38, 0.36])
    ticks(p, -0.28, 1.02, 0.34, 0.09, y - 0.0415)
    # Ladder on the right side.
    with p.pin("safety"), p.at(0, 0, 0, pi / 2 - 0.5):
        for s in (-1, 1):
            p.tube("primary", fillet([(s * 0.19, -r - 0.02, h - dome), (s * 0.19, -r - 0.17, h - dome + 0.05), (s * 0.19, -r - 0.17, 0.1)], 0.06), 0.02, 6)
        for k in range(int((h - dome) / 0.3)):
            p.tube("primary", [(-0.19, -r - 0.17, 0.25 + k * 0.3), (0.19, -r - 0.17, 0.25 + k * 0.3)], 0.014, 5, caps=False)
    bar_lamp(p, -0.24, 0.24, 1.84, y + 0.02, 0.05)
    p.light(0, y - 0.4, 1.7, "emit_b", 6, 0.25)


fitting("tank.2", (2.0, 2.0, 3.4), "Tank, 2 m", "works")(lambda p: tank(p, 0.86, 3.2, 24))
fitting("tank.4", (4.0, 4.0, 4.6), "Tank, 4 m", "works")(lambda p: tank(p, 1.82, 4.4, 36))


# ---- floor pipes: 1 m parts, axis 0.45 above the floor, every open end at a cell edge --------------
R, Z = 0.13, 0.45


def collar(p, x, y, ax):
    """Flange pair at a pipe end; ax is the direction of the pipe in radians."""
    with p.at(x, y, Z, ax, 0, pi / 2):
        p.lathe("metal", [(R, -0.05), (R + 0.05, -0.05), (R + 0.05, 0.0), (R, 0.0)], (0, 0), 14, shade=0.55, sharp=0.2)


def foot(p, x=0.0, y=0.0, turn=0.0):
    with p.at(x, y, 0, turn):
        p.box("dark", (-0.10, 0.10), (-0.16, 0.16), (0, 0.03), 0.006)
        p.box("metal", (-0.04, 0.04), (-0.10, 0.10), (0.03, Z - R + 0.02), 0.008, shade=GRAPHITE * 1.6)
        p.box("metal", (-0.05, 0.05), (-0.17, 0.17), (Z - R - 0.01, Z - R + 0.05), 0.01, shade=GRAPHITE * 1.6)


def run(p, pts, slot="primary"):
    p.tube(slot, pts, R, 14, caps=False)


@fitting("pipe.straight", (1, 0.5, 0.65), "Floor pipe along X", "works", "cargo:amber")
def _(p):
    run(p, [(-0.5, 0, Z), (0.5, 0, Z)])
    collar(p, 0.5, 0, 0), collar(p, -0.45, 0, 0)
    foot(p)
    with p.pin("cargo:dark"):
        with p.at(0.16, 0, Z, 0, 0, pi / 2):
            p.lathe("primary", [(R + 0.002, 0), (R + 0.002, 0.07)], (0, 0), 14)


@fitting("pipe.turn", (1, 1, 0.65), "Floor pipe from the west edge to the south edge", "works", "cargo:amber")
def _(p):
    run(p, fillet([(-0.5, 0, Z), (0, 0, Z), (0, -0.5, Z)], 0.30, steps=5))
    collar(p, -0.45, 0, 0), collar(p, 0, -0.45, pi / 2)
    foot(p, -0.09, -0.09, pi / 4)


@fitting("pipe.tee", (1, 1, 0.65), "Floor pipe along X with a branch to the south", "works", "cargo:amber")
def _(p):
    run(p, [(-0.5, 0, Z), (0.5, 0, Z)])
    run(p, [(0, 0, Z), (0, -0.5, Z)])
    with p.at(0, 0, Z, 0, 0, pi / 2):
        p.lathe("metal", [(R, -0.19), (R + 0.03, -0.18), (R + 0.03, 0.18), (R, 0.19)], (0, 0), 14, shade=0.6, sharp=0.2)
    collar(p, 0.5, 0, 0), collar(p, -0.45, 0, 0), collar(p, 0, -0.45, pi / 2)
    foot(p, 0, 0.0)


@fitting("pipe.valve", (1, 0.6, 1.1), "Floor pipe along X with a hand wheel", "works", "cargo:amber")
def _(p):
    run(p, [(-0.5, 0, Z), (0.5, 0, Z)])
    collar(p, 0.5, 0, 0), collar(p, -0.45, 0, 0), collar(p, -0.16, 0, 0), collar(p, 0.21, 0, 0)
    p.box("secondary", (-0.17, 0.17), (-0.19, 0.19), (Z - 0.19, Z + 0.19), 0.05, 2, 1.5)
    p.cylinder("metal", (0, 0), 0.045, (Z + 0.15, Z + 0.44), 10, 0, 0.7)
    with p.pin("cargo:red"):
        pts = [(0.21 * cos(tau * i / 18), 0.21 * sin(tau * i / 18), Z + 0.44) for i in range(18)]
        p.tube("primary", pts, 0.022, 6, True)
        for a in (0, tau / 3, tau * 2 / 3):
            p.tube("primary", [(0, 0, Z + 0.43), (0.20 * cos(a), 0.20 * sin(a), Z + 0.44)], 0.016, 5, caps=False)
    foot(p, -0.33), foot(p, 0.33)


@fitting("pipe.pump", (2, 1, 1.0), "Pump and motor on a skid, pipe ends west and east", "works", "cargo:amber")
def _(p):
    for y in (-0.30, 0.30):
        p.box("metal", (-0.95, 0.95), (y - 0.06, y + 0.06), (0, 0.12), 0.012, shade=GRAPHITE * 1.6)
    p.box("metal", (-0.80, 0.85), (-0.34, 0.34), (0.12, 0.17), 0.01, shade=GRAPHITE * 1.2)
    run(p, [(-1.0, 0, Z), (-0.5, 0, Z)])
    run(p, fillet([(0.62, 0.0, Z), (1.0, 0, Z)], 0.1))
    collar(p, -0.95, 0, 0), collar(p, 1.0, 0, 0)
    with p.at(-0.36, 0, Z, 0, pi / 2):
        p.lathe("secondary", [(0, -0.20), (0.26, -0.20), (0.32, -0.12), (0.32, 0.12), (0.26, 0.20), (0, 0.20)], (0, 0), 20, shade=1.4)
        p.lathe("accent", [(0.325, -0.05), (0.325, 0.05)], (0, 0), 20)
    with p.at(0.30, 0, Z, 0, 0, pi / 2):
        p.lathe("primary", [(0, -0.42), (0.17, -0.42), (0.22, -0.36), (0.22, 0.30), (0.17, 0.36), (0, 0.36)], (0, 0), 16)
        with p.fine():
            for i in range(7):
                p.lathe("metal", [(0.225, -0.26 + i * 0.08), (0.24, -0.255 + i * 0.08), (0.24, -0.235 + i * 0.08), (0.225, -0.23 + i * 0.08)], (0, 0), 16, shade=0.5)
    p.box("secondary", (0.12, 0.46), (-0.14, 0.14), (Z + 0.18, Z + 0.40), 0.03, 2, 1.5)
    with p.pin("signal"):
        p.plate("emit_a", 0.18, Z + 0.25, 0.24, Z + 0.31, -0.1415, 0.01)
    ticks(p, -0.9, 0.03, 1.8, 0.07, -0.3615)


@fitting("pipe.riser", (1, 0.5, 2.6), "Floor pipe from the west edge up to a wall or ceiling run", "works", "cargo:amber")
def _(p):
    run(p, fillet([(-0.5, 0, Z), (0.1, 0, Z), (0.1, 0, 2.6)], 0.26, steps=5))
    collar(p, -0.45, 0, 0)
    for z in (1.1, 2.0):
        p.lathe("metal", [(R, z - 0.05), (R + 0.05, z - 0.05), (R + 0.05, z + 0.05), (R, z + 0.05)], (0.1, 0), 14, shade=0.55, sharp=0.2)


# ---- rails, gantry, stairs -------------------------------------------------------------------------
def rail(p, x0, x1, y, z, posts=2):
    with p.pin("safety"):
        for i in range(posts):
            x = x0 + (x1 - x0) * i / (posts - 1)
            p.box("primary", (x - 0.025, x + 0.025), (y - 0.025, y + 0.025), (z, z + 1.05), 0.008)
        p.tube("primary", [(x0, y, z + 1.06), (x1, y, z + 1.06)], 0.028, 8)
        p.tube("primary", [(x0, y, z + 0.60), (x1, y, z + 0.60)], 0.018, 6)
    p.box("metal", (x0, x1), (y - 0.012, y + 0.012), (z, z + 0.12), 0, shade=GRAPHITE * 1.6)


@fitting("rail.guard.2", (2, 0.1, 1.1), "Yellow guard rail", "works")
def _(p):
    rail(p, -0.96, 0.96, 0, 0, 3)
    p.solid()


def grate(p, x0, x1, y0, y1, z, bars):
    p.box("metal", (x0, x1), (y0, y0 + 0.06), (z - 0.16, z), 0.008, shade=GRAPHITE * 1.8)
    p.box("metal", (x0, x1), (y1 - 0.06, y1), (z - 0.16, z), 0.008, shade=GRAPHITE * 1.8)
    p.box("metal", (x0, x1), (y0 + 0.06, y1 - 0.06), (z - 0.05, z - 0.03), 0, shade=GRAPHITE * 0.7)
    for i in range(bars):
        x = x0 + (x1 - x0) * (i + 0.5) / bars
        p.box("metal", (x - 0.03, x + 0.03), (y0 + 0.06, y1 - 0.06), (z - 0.035, z), 0, shade=0.42, skip="dfb")


@fitting("gantry.4", (4, 1.4, 4.1), "Raised walkway at 3 m on four legs, rails on both sides, lamps below", "works")
def _(p):
    z = 3.0
    grate(p, -2, 2, -0.68, 0.68, z, 32)
    for x in (-1.85, 1.85):
        for y in (-0.6, 0.6):
            p.box("secondary", (x - 0.07, x + 0.07), (y - 0.07, y + 0.07), (0, z - 0.12), 0.014, shade=1.4)
            p.box("dark", (x - 0.14, x + 0.14), (y - 0.14, y + 0.14), (0, 0.04), 0.008)
        p.tube("secondary", [(x, -0.56, 1.9), (x, 0.56, 2.8)], 0.035, 6, shade=1.4, caps=False)
    for y in (-0.66, 0.66):
        rail(p, -1.96, 1.96, y, z, 5)
    for side in (0, 1):
        with p.at(0, 0, 0, pi * side):
            ticks(p, -1.9, z - 0.13, 3.8, 0.10, -0.6815)
            bar_lamp(p, -0.6, 0.6, z - 0.21, -0.62, 0.05)
    p.light(0, 0, 2.6, "emit_b", 14, 0.4)
    p.solid((-1.95, -0.7, -1.75, 0.7, 4.1), (1.75, -0.7, 1.95, 0.7, 4.1))


@fitting("gantry.stair", (4, 1.4, 4.1), "Steel stair from the floor at -X up to 3 m at +X", "works")
def _(p):
    n = 15
    with p.pin("safety"):
        for y in (-0.62, 0.62):
            p.prism("primary", [(-2.0, 0.0), (-1.72, 0.0), (2.0, 2.86), (2.0, 3.0), (1.86, 3.0), (-2.0, 0.10)], y - 0.03, y + 0.03, "y", 0.01)
            p.tube("primary", fillet([(-1.95, y, 0.0), (-1.95, y, 1.05), (1.96, y, 4.06), (1.96, y, 3.0)], 0.12), 0.028, 8)
            for i in range(1, 4):
                x = -1.95 + i * 0.98
                p.box("primary", (x - 0.02, x + 0.02), (y - 0.02, y + 0.02), (0.04 + i * 0.755, 1.05 + i * 0.755), 0.004)
    for i in range(n):
        x, z = -1.86 + i * 3.86 / n, (i + 1) * 3.0 / n
        p.box("metal", (x - 0.02, x + 0.26), (-0.60, 0.60), (z - 0.045, z), 0.008, shade=0.5)
        with p.pin("safety"), p.fine():
            p.box("primary", (x - 0.024, x + 0.01), (-0.60, 0.60), (z - 0.03, z + 0.003), 0)
    p.solid()


@fitting("hopper.4", (4, 4, 3.8), "Ore hopper on legs: pale funnel with hazard rim, chute and lamps", "works")
def _(p):
    lv = lambda r, c: cut_rect((-r, r), (-r, r), c)
    p.loft("primary", [(1.0, lv(0.50, 0.14)), (2.5, lv(1.80, 0.5)), (3.5, lv(1.90, 0.52))], 0.03, 2, 1, (), "u")
    a, b, c = lv(1.90, 0.52), lv(1.72, 0.47), lv(0.40, 0.12)
    for i in range(8):
        j = (i + 1) % 8
        with p.pin("safety"):
            p.face("primary", [(*a[i], 3.5), (*a[j], 3.5), (*b[j], 3.52), (*b[i], 3.52)])
        p.face("metal", [(*b[j], 3.5), (*b[i], 3.5), (*c[i], 1.3), (*c[j], 1.3)][::-1], shade=GRAPHITE * 1.2)
    p.flat("dark", c, 0, 0, 1.3, "top")
    p.loft("metal", [(2.42, lv(1.84, 0.51)), (2.58, lv(1.86, 0.51))], 0.02, 1, GRAPHITE * 1.6)
    for x in (-1.45, 1.45):
        for y in (-1.45, 1.45):
            p.box("secondary", (x - 0.12, x + 0.12), (y - 0.12, y + 0.12), (0, 2.45), 0.02, shade=1.4)
            p.box("dark", (x - 0.22, x + 0.22), (y - 0.22, y + 0.22), (0, 0.06), 0.012)
    p.cbox("metal", (-0.42, 0.42), (-0.42, 0.42), (0.62, 1.04), 0.10, 0.02, 1, 0.5)
    for i in range(4):
        with p.at(0, 0, 0, i * pi / 2):
            bar_lamp(p, -0.7, 0.7, 2.66, -1.86, 0.06)
            ticks(p, -1.3, 3.10, 2.6, 0.18, -1.89)
            p.tube("secondary", [(-1.40, -1.45, 0.5), (1.40, -1.45, 2.2)], 0.04, 6, shade=1.4, caps=False)
    p.light(0, -2.2, 2.4, "emit_b", 12, 0.4)
    p.solid((-1.6, -1.6, 1.6, 1.6, 3.8))


@fitting("cabinet.power", (1, 0.6, 2.0), "Power cabinet: two doors, meters, warning ticks", "works")
def _(p):
    p.box("dark", (-0.46, 0.46), (-0.24, 0.26), (0, 0.10), 0, skip="db")
    p.box("primary", (-0.5, 0.5), (-0.28, 0.30), (0.08, 1.98), 0.03, 2, skip="b")
    for a, b in ((-0.46, -0.01), (0.01, 0.46)):
        panel(p, "primary", a, 0.14, b, 1.92, -0.28, 0.05, 0.022, 0.014, 1.04, 2)
    p.box("metal", (-0.05, -0.02), (-0.33, -0.30), (0.95, 1.20), 0.006, shade=0.6)
    for i, x in enumerate((-0.34, -0.17)):
        p.plate("dark", x - 0.065, 1.52, x + 0.065, 1.72, -0.3035, 0.02)
        with p.pin("screen"):
            p.plate("emit_a", x - 0.045, 1.55, x + 0.045, 1.55 + 0.05 + 0.07 * i, -0.305, 0)
    for i, paint in enumerate(("signal", "signal", "")):
        with p.pin(paint):
            p.plate("emit_a" if paint else "emit_b", 0.10 + i * 0.09, 1.62, 0.15 + i * 0.09, 1.67, -0.3035, 0.01)
    with p.pin("safety"):
        t = [(0.23, 1.10), (0.39, 1.10), (0.31, 1.25)]
        p.flat("primary", t, 0, -0.3035)
        p.flat("trim", [(0.325, 1.215), (0.285, 1.165), (0.308, 1.165), (0.296, 1.12), (0.336, 1.175), (0.313, 1.175)], 0, -0.305)
    ticks(p, -0.42, 0.20, 0.84, 0.09, -0.3035)
    p.use(0, -0.8, 0, "use")


@fitting("drum.cable", (1, 0.8, 1.0), "Cable drum", "works", "cargo:amber")
def _(p):
    with p.at(0, 0, 0.48, 0, pi / 2):
        for y in (-0.32, 0.27):
            p.lathe("primary", [(0, y), (0.46, y), (0.48, y + 0.015), (0.48, y + 0.035), (0.46, y + 0.05), (0, y + 0.05)], (0, 0), 20)
        p.lathe("dark", [(0.33, -0.27)] + [(0.33 + 0.025 * (i % 2), -0.27 + i * 0.045) for i in range(13)], (0, 0), 18, shade=2.2, sharp=0.2)
        p.lathe("metal", [(0, -0.35), (0.09, -0.35), (0.09, 0.35), (0, 0.35)], (0, 0), 10, shade=0.6)
    for x in (-0.3, 0.3):
        p.prism("dark", [(x - 0.12, 0), (x + 0.12, 0), (x + 0.12 * (1 if x > 0 else 0.2), 0.12), (x - 0.12 * (0.2 if x > 0 else 1), 0.12)], -0.30, 0.30, "y", 0)


@fitting("bench.work.3", (3, 0.9, 1.9), "Workbench with a tool wall, vice and lamp", "works")
def _(p):
    for x in (-1.44, 0.6, 1.36):
        p.box("secondary", (x, x + 0.08), (-0.36, 0.38), (0, 0.84), 0.012, shade=1.4)
    p.box("metal", (0.68, 1.36), (-0.34, 0.38), (0.10, 0.84), 0.01, shade=GRAPHITE * 1.4)
    for z0, z1 in ((0.13, 0.35), (0.37, 0.59), (0.61, 0.81)):
        panel(p, "primary", 0.70, z0, 1.34, z1, -0.34, 0.03, 0.02, 0.01)
        handle(p, 0.90, 1.14, z1 - 0.06, -0.36)
    p.box("metal", (-1.40, 0.60), (-0.30, 0.36), (0.22, 0.26), 0.006, shade=0.5)
    with p.pin("wood"):
        p.box("primary", (-1.5, 1.5), (-0.44, 0.40), (0.84, 0.92), 0.014)
    p.box("metal", (-1.46, 1.46), (0.38, 0.44), (0.92, 1.86), 0.01, shade=GRAPHITE * 1.5)
    with p.pin("lamp"):
        p.box("emit_a", (-1.3, 1.3), (0.30, 0.33), (1.84, 1.87), 0)
    # Tools as plain silhouettes.
    y = 0.378
    for i in range(6):
        x = -1.25 + i * 0.13
        L = 0.42 - i * 0.045
        p.box("metal", (x - 0.018, x + 0.018), (y - 0.02, y), (1.68 - L, 1.68), 0, shade=0.9)
        p.flat("metal", ring(0.038, 8, 0, (x, 1.68)), 0, y - 0.022, shade=1.0)
        p.flat("metal", ring(0.030, 8, 0, (x, 1.68 - L)), 0, y - 0.022, shade=1.0)
    with p.pin("cargo:red"):
        for i in range(4):
            x = -0.32 + i * 0.12
            p.box("primary", (x - 0.022, x + 0.022), (y - 0.03, y), (1.50, 1.64), 0)
            p.box("metal", (x - 0.007, x + 0.007), (y - 0.018, y - 0.004), (1.28, 1.50), 0, shade=1)
    for i in range(3):
        for j in range(2):
            with p.pin(("cargo:amber", "cargo:blue")[(i + j) % 2]):
                p.prism("primary", [(y - 0.17, 1.12 + j * 0.24), (y - 0.17, 1.19 + j * 0.24), (y, 1.29 + j * 0.24), (y, 1.12 + j * 0.24)], 0.40 + i * 0.32, 0.68 + i * 0.32, "x", 0)
    p.box("metal", (-1.22, -0.98), (-0.46, -0.22), (0.92, 1.04), 0.02, shade=0.5)
    p.box("metal", (-1.24, -0.96), (-0.52, -0.46), (0.94, 1.10), 0.012, shade=0.7)
    p.light(0, 0.0, 1.7, "cool", 9, 0.4)
    p.use(-0.3, -0.9, 0, "use")


@fitting("cart.tool", (0.9, 0.6, 1.0), "Rolling tool cart", "works", "cargo:red")
def _(p):
    from cargo import wheel

    for x in (-0.34, 0.34):
        for y in (-0.20, 0.20):
            wheel(p, x, y, 0.06, 0.04)
    p.box("primary", (-0.40, 0.40), (-0.27, 0.27), (0.12, 0.86), 0.025, 2)
    for i in range(4):
        z = 0.17 + i * 0.165
        panel(p, "primary", -0.36, z, 0.36, z + 0.15, -0.27, 0.02, 0.016, 0.008, 0.9)
        handle(p, -0.14, 0.14, z + 0.11, -0.286)
    p.box("dark", (-0.37, 0.37), (-0.24, 0.24), (0.855, 0.87), 0, skip="d")
    p.tube("metal", fillet([(0.40, -0.20, 0.80), (0.48, -0.20, 0.92), (0.48, 0.20, 0.92), (0.40, 0.20, 0.80)], 0.05), 0.014, 6)


# ---- combat deck -----------------------------------------------------------------------------------
def cover(p, w, h, kind):
    """One metre of cover along X. Runs join end to end; `metal` can be broken, `thick` cannot. Tops are grey:
    in the arena red and orange on the ground only ever mean danger."""
    t = 0.40 if kind == "thick" else 0.24
    p.box("dark", (-w / 2 + 0.02, w / 2 - 0.02), (-t - 0.06, t + 0.06), (0, 0.10), 0.01, skip="d")
    if kind == "glass":
        for x in (-w / 2 + 0.05, w / 2 - 0.05):
            p.box("secondary", (x - 0.05, x + 0.05), (-0.12, 0.12), (0.08, h), 0.014, 1, 1.4)
        p.box("secondary", (-w / 2, w / 2), (-0.14, 0.14), (0.08, 0.42), 0.02, 1, 1.4)
        p.box("secondary", (-w / 2, w / 2), (-0.12, 0.12), (h - 0.08, h), 0.014, 1, 1.4)
        for y in (-0.05, 0.05):
            p.face("glass.armoured", [(-w / 2 + 0.1, y, 0.42), (w / 2 - 0.1, y, 0.42), (w / 2 - 0.1, y, h - 0.08), (-w / 2 + 0.1, y, h - 0.08)])
    else:
        lean = 0.10 if h < 1.5 else 0.06
        p.prism("metal", [(-t - lean, 0.08), (-t, h - 0.12), (-t + 0.10, h), (t - 0.10, h), (t, h - 0.12), (t + lean, 0.08)], -w / 2 + 0.006, w / 2 - 0.006, "x", 0.025, 2, 1.0 if kind == "metal" else 0.5)
    for side in (0, 1):
        with p.at(0, 0, 0, pi * side):
            if kind == "metal":
                panel(p, "primary", -0.40, 0.18, 0.40, h - 0.30, -t - 0.055 if h < 1.5 else -t - 0.04, 0.08, 0.03, 0.014, 1.5)
                ticks(p, -0.34, h - 0.24, 0.68, 0.09, -t - 0.02)
            elif kind == "thick":
                panel(p, "secondary", -0.42, 0.16, 0.42, h - 0.22, -t - 0.07 if h < 1.5 else -t - 0.05, 0.12, 0.05, 0.02, 1.7, 2)
                studs(p, [(sx * 0.33, z) for sx in (-1, 1) for z in (0.30, h - 0.36)], -t - 0.12, 0.024)
            else:
                ticks(p, -0.40, 0.18, 0.80, 0.12, -0.1415)
    p.solid((-w / 2, -t, w / 2, t, h))


for kind in ("metal", "thick", "glass"):
    for h in (1, 2):
        high = 1.1 if h == 1 else 2.0  # the standard height of cover: COVER_HEIGHT_M in packages/sim/src/cover.ts
        fitting(f"cover.{kind}.{h}", (1, 1, high), f"Arena cover, {kind}, {high} m high; 1 m part of a run along X", "combat", "cargo:amber" if kind == "metal" else "faction")(lambda p, h=high, kind=kind: cover(p, 1.0, h, kind))


@fitting("frame.target", (1, 0.4, 2.0), "Target frame: a board with rings on a steel stand", "combat")
def _(p):
    p.box("dark", (-0.42, 0.42), (-0.16, 0.16), (0, 0.06), 0.01)
    for x in (-0.40, 0.40):
        p.box("secondary", (x - 0.03, x + 0.03), (-0.03, 0.03), (0.05, 1.96), 0.008, shade=1.4)
    p.box("secondary", (-0.43, 0.43), (-0.03, 0.03), (1.90, 1.98), 0.008, shade=1.4)
    with p.pin("paper"):
        p.prism("primary", octagon(-0.34, 0.55, 0.34, 1.86, 0.10), -0.02, 0.02, "y", 0.006)
    with p.moving("board", (0, 0, 0.55)):
        with p.pin("pack:a"):
            for k, (r, slot) in enumerate(((0.27, "dark"), (0.20, "secondary"), (0.13, "accent"), (0.06, "primary"))):
                if slot == "secondary":
                    with p.pin("paper"):
                        p.flat("primary", ring(r, 24, 0, (0, 1.25)), 0, -0.0215 - 0.001 * k)
                else:
                    p.flat(slot, ring(r, 24, 0, (0, 1.25)), 0, -0.0215 - 0.001 * k)
    p.socket("target", 0, -0.025, 1.25, [0.54, 0.54])
    p.solid((-0.45, -0.1, 0.45, 0.1, 2.0))


@fitting("rail.target.2", (2, 0.4, 0.2), "Floor rail a target frame rides on", "combat")
def _(p):
    p.box("metal", (-1, 1), (-0.18, 0.18), (0, 0.05), 0.01, shade=GRAPHITE * 1.4)
    for y in (-0.10, 0.10):
        p.box("metal", (-1, 1), (y - 0.02, y + 0.02), (0.05, 0.10), 0.006, shade=0.8)
    p.solid()


@fitting("frame.wall.3", (3, 1.3, 3.0), "Heavy frame that holds a wall panel for damage tests", "combat")
def _(p):
    for s in (-1, 1):
        p.box("primary", (s * 1.36 - 0.13, s * 1.36 + 0.13), (-0.20, 0.20), (0, 2.96), 0.03, 2, skip="d")
        for t in (-1, 1):
            p.prism("metal", [(t * 0.20, 0.0), (t * 0.62, 0.0), (t * 0.62, 0.07), (t * 0.20, 0.95)][::t], s * 1.36 - 0.05, s * 1.36 + 0.05, "x", 0.01, 1, GRAPHITE * 1.8)
        with p.pin("safety"):
            p.box("primary", (s * 1.18 - 0.05, s * 1.18 + 0.05), (-0.13, 0.13), (1.2, 1.5), 0.012)
    p.prism("secondary", octagon(-1.5, 2.74, 1.5, 3.0, 0.07), -0.22, 0.22, "y", 0.02, 1, 1.4)
    p.box("metal", (-1.24, 1.24), (-0.18, 0.18), (0, 0.14), 0.012, shade=GRAPHITE * 1.4)
    bar_lamp(p, -0.9, 0.9, 2.80, -0.22, 0.05)
    ticks(p, -1.16, 0.03, 2.32, 0.09, -0.1815)
    p.socket("panel", 0, 0, 0.14, [2.4, 2.6])
    p.light(0, -0.6, 2.5, "cool", 8, 0.3)
    p.solid((-1.5, -0.6, -1.2, 0.6, 3.0), (1.2, -0.6, 1.5, 0.6, 3.0))


@fitting("deck.test.2", (2, 2, 0.25), "Test platform deck; legs, stairs and rails build it to any height", "combat")
def _(p):
    p.box("metal", (-1, 1), (-1, 1), (0, 0.25), 0.016, shade=GRAPHITE * 1.8)
    for x in (-0.5, 0.5):
        for y in (-0.5, 0.5):
            p.plate("metal", x - 0.47, y - 0.47, x + 0.47, y + 0.47, 0.2515, 0.05, "top", 0.42)
    for i in range(4):
        with p.at(0, 0, 0, i * pi / 2):
            ticks(p, -0.94, 0.07, 1.88, 0.11, -1.0015)


@fitting("leg.test", (0.4, 0.4, 1.0), "Leg of a test platform, one metre", "combat")
def _(p):
    p.box("secondary", (-0.10, 0.10), (-0.10, 0.10), (0, 1.0), 0.02, shade=1.4)
    p.box("dark", (-0.20, 0.20), (-0.20, 0.20), (0, 0.05), 0.01)
    p.box("metal", (-0.16, 0.16), (-0.16, 0.16), (0.93, 1.0), 0.01, shade=0.5)


@fitting("stair.test.2", (2, 2.4, 1.5), "Steps to a 1.5 m platform; they climb to +Y", "combat")
def _(p):
    n = 7
    for i in range(n):
        y, z = -1.2 + i * 2.4 / n, (i + 1) * 1.5 / n
        p.box("metal", (-0.92, 0.92), (y, y + 2.4 / n + 0.03), (z - 0.06, z), 0.01, shade=0.5)
        with p.pin("safety"):
            p.box("primary", (-0.92, 0.92), (y - 0.004, y + 0.035), (z - 0.045, z + 0.003), 0)
    for s in (-1, 1):
        p.prism("secondary", [(-1.2, 0), (-0.85, 0), (1.2, 1.28), (1.2, 1.5), (1.05, 1.5), (-1.2, 0.18)], s * 0.96 - 0.04, s * 0.96 + 0.04, "x", 0.01, 1, 1.4)


@fitting("pad.drone", (2, 2, 0.12), "Marked pad where test drones start", "combat")
def _(p):
    o = cut_rect((-0.96, 0.96), (-0.96, 0.96), 0.3)
    p.loft("metal", [(0, o), (0.05, o), (0.09, inset(o, 0.07))], 0.008, 1, GRAPHITE * 1.4)
    n = 28
    for r0, r1, slot in ((0.78, 0.72, "emit_a"), (0.42, 0.38, "emit_a")):
        a, b = ring(r0, n), ring(r1, n)
        for i in range(n):
            j = (i + 1) % n
            p.flat(slot, [a[i], a[j], b[j], b[i]], 0, 0, 0.0915, "top")
    for i in range(4):
        with p.at(0, 0, 0, i * pi / 2):
            p.plate("accent", -0.05, 0.50, 0.05, 0.66, 0.0915, 0, "top")
    p.solid()


@fitting("range.table.2", (1.74, 0.8, 1.05), "Firing point: padded table with a lamp line, as wide as a lane", "combat")
def _(p):
    p.box("dark", (-0.81, 0.81), (-0.28, 0.30), (0, 0.10), 0, skip="d")
    p.prism("metal", [(-0.24, 0.08), (-0.34, 0.92), (0.34, 0.92), (0.30, 0.08)], -0.83, 0.83, "x", 0.02, 1, GRAPHITE * 1.4)
    p.slab("primary", (-0.87, 0.87), (-0.40, 0.40), (0.92, 1.0), 0.025, 0.014, 2)
    with p.pin("leather"):
        p.box("primary", (-0.76, 0.76), (-0.30, 0.30), (0.995, 1.03), 0.012, 2)
    with p.at(0, -0.30, 0.10, 0, atan2(0.10, 0.84)):
        panel(p, "secondary", -0.76, 0.08, 0.76, 0.68, 0.03, 0.08, 0.025, 0.012, 1.5)
        bar_lamp(p, -0.7, 0.7, 0.745, 0.03, 0.045)
    p.goods((-0.5, 0, 1.032, (0.9, 0.36, 0.5)), (0.5, 0, 1.032, (0.9, 0.36, 0.5)))
    p.use(0, 0.85, 180, "use")


@fitting("range.lane", (0.2, 1.4, 2.1), "Divider between two firing lanes", "combat")
def _(p):
    p.prism("primary", [(-0.66, 0.06), (-0.66, 1.50), (-0.30, 2.06), (0.66, 2.06), (0.66, 0.06)], -0.05, 0.05, "x", 0.02, 2)
    p.box("dark", (-0.08, 0.08), (-0.68, 0.68), (0, 0.10), 0.01, skip="d")
    for s in (-1, 1):
        with p.at(0, 0, 0, s * pi / 2):
            panel(p, "secondary", -0.56, 0.18, 0.56, 1.30, -0.05, 0.10, 0.016, 0.01, 1.5)
            p.socket("sign.lane" + ("" if s < 0 else ".back"), 0, -0.068, 1.65, [0.5, 0.4])
    p.box("emit_b", (-0.02, 0.02), (-0.668, -0.655), (0.3, 1.4), 0)


# ---- noodle kitchen and bar -------------------------------------------------------------------------
@fitting("kitchen.range.2", (2, 0.8, 2.6), "Range: two big pots, a wok ring, steel hood with a warm lamp", "kitchen", "fit:warm")
def _(p):
    p.box("dark", (-0.95, 0.95), (-0.29, 0.38), (0, 0.10), 0, skip="db")
    p.box("metal", (-1, 1), (-0.35, 0.40), (0.09, 0.88), 0.016, shade=0.75, skip="b")
    for a, b in ((-0.95, -0.02), (0.02, 0.95)):
        panel(p, "metal", a, 0.15, b, 0.66, -0.35, 0.05, 0.022, 0.012, 0.95)
        handle(p, a + 0.15, b - 0.15, 0.60, -0.372, "dark")
    for i in range(6):
        with p.at(-0.75 + i * 0.30, -0.35, 0.77, 0, pi / 2):
            p.lathe("dark", [(0.04, 0.0), (0.04, 0.035), (0, 0.035)], (0, 0), 10)
    p.box("metal", (-1, 1), (0.36, 0.40), (0.88, 1.50), 0, shade=0.85, skip="b")
    for x, r, h in ((-0.60, 0.24, 0.36), (0.04, 0.20, 0.30)):
        p.lathe("dark", [(r + 0.05, 0.88), (r + 0.05, 0.92), (0, 0.92)], (x, 0), 18, shade=1.6)
        p.lathe("metal", [(r, 0.92), (r, 0.92 + h), (r + 0.015, 0.93 + h), (r - 0.01, 0.94 + h), (r - 0.02, 0.90 + h)], (x, 0), 20, sharp=0.4)
        with p.pin("wood"):
            p.lathe("trim", [(r - 0.015, 0.88 + h), (0, 0.885 + h)], (x, 0), 20)
        for s in (-1, 1):
            p.tube("metal", fillet([(x + s * r, -0.06, 0.86 + h), (x + s * (r + 0.06), -0.06, 0.86 + h), (x + s * (r + 0.06), 0.06, 0.86 + h), (x + s * r, 0.06, 0.86 + h)], 0.03, steps=2), 0.012, 5)
    p.lathe("emit_b", [(0.17, 0.895), (0.14, 0.90)], (0.64, 0), 18)
    p.lathe("dark", [(0.10, 0.93), (0.27, 1.06), (0.28, 1.06), (0.12, 0.92)][::-1], (0.64, 0), 18, shade=2)
    p.lathe("dark", [(0.27, 1.055), (0.10, 0.94), (0, 0.935)], (0.64, 0), 18, shade=1.4)
    with p.pin("wood"):
        # The handle points along the range, not out into the aisle.
        p.tube("primary", [(0.83, -0.19, 1.08), (0.96, -0.36, 1.16)], 0.018, 6)
    p.prism("metal", [(-0.36, 1.86), (-0.36, 1.98), (0.05, 2.32), (0.40, 2.32), (0.40, 1.86)], -0.98, 0.98, "x", 0.02, 1, 0.9)
    p.box("metal", (-0.30, 0.30), (0.02, 0.40), (2.31, 2.6), 0.02, shade=0.8)
    p.box("emit_b", (-0.8, 0.8), (-0.24, -0.16), (1.845, 1.862), 0)
    p.light(0, -0.2, 1.7, "warm", 14, 0.3)
    p.use(-0.4, -0.85, 0, "staff")


@fitting("kitchen.prep.2", (2, 0.8, 1.3), "Prep table with boards, bowls and boxes", "kitchen", "fit:warm")
def _(p):
    from goods import bowl

    p.box("metal", (-1, 1), (-0.38, 0.40), (0.84, 0.90), 0.014, shade=0.9)
    for x in (-0.94, 0.94):
        for y in (-0.32, 0.34):
            p.box("metal", (x - 0.03, x + 0.03), (y - 0.03, y + 0.03), (0, 0.85), 0.006, shade=0.6)
    p.box("metal", (-0.94, 0.94), (-0.32, 0.34), (0.24, 0.27), 0.006, shade=0.6)
    with p.pin("wood"):
        p.box("primary", (-0.62, -0.18), (-0.24, 0.10), (0.90, 0.93), 0.01, 2)
    with p.pin("leaf"):
        for i in range(5):
            p.lathe(("accent", "primary")[i % 2], [(0, 0.93), (0.03, 0.94), (0.03, 0.965), (0, 0.98)], (-0.52 + i * 0.07, -0.05 + 0.05 * (i % 2)), 7)
    for i in range(3):
        bowl(p, 0.15 + i * 0.24, -0.14, 0.90, ("accent", "primary")[i % 2])
        with p.pin("cargo:white"):
            p.box("primary", (0.02 + i * 0.30, 0.29 + i * 0.30), (0.10, 0.36), (0.90, 1.05), 0.012)
    with p.pin("wood"):
        for i in range(2):
            p.box("secondary", (-0.80 + i * 0.75, -0.16 + i * 0.75), (-0.24, 0.26), (0.27, 0.62), 0.014)


@fitting("kitchen.sink.2", (2, 0.7, 1.5), "Double sink with a tall tap", "kitchen", "fit:warm")
def _(p):
    p.box("dark", (-0.95, 0.95), (-0.27, 0.33), (0, 0.10), 0, skip="db")
    p.box("metal", (-1, 1), (-0.33, 0.35), (0.09, 0.90), 0.016, shade=0.8, skip="b")
    for a, b in ((-0.95, -0.02), (0.02, 0.95)):
        panel(p, "metal", a, 0.15, b, 0.84, -0.33, 0.05, 0.02, 0.012, 1.0)
    for x in (-0.42, 0.42):
        o = cut_rect((x - 0.33, x + 0.33), (-0.24, 0.18), 0.07)
        p.flat("metal", o, 0, 0, 0.9015, "top", 1.0)
        p.flat("dark", inset(o, 0.03), 0, 0, 0.903, "top", 3.0)
    p.box("metal", (-1, 1), (0.30, 0.35), (0.90, 1.12), 0.01, shade=0.9)
    p.tube("metal", fillet([(0, 0.26, 0.90), (0, 0.26, 1.46), (0, 0.02, 1.46), (0, 0.02, 1.30)], 0.10), 0.018, 8)
    p.tube("metal", [(0.12, 0.26, 0.90), (0.12, 0.26, 1.0)], 0.02, 6)


@fitting("bar.back.2", (2, 0.5, 1.05), "Low back bar with two lit boards of bottles; stands in front of a window", "kitchen", "fit:warm")
def _(p):
    r = Random(21)
    p.box("dark", (-0.98, 0.98), (-0.19, 0.22), (0, 0.12), 0)
    p.box("metal", (-0.97, 0.97), (0.19, 0.24), (0.10, 0.99), 0, shade=GRAPHITE)
    for x in (-0.97, 0.97):
        p.box("trim", (x - 0.03, x + 0.03), (-0.235, 0.24), (0.10, 0.99), 0.012)
    for z in (0.10, 0.54):
        p.box("trim", (-0.94, 0.94), (-0.22, 0.20), (z, z + 0.045), 0.008, shade=0.9)
        bar_lamp(p, -0.90, 0.90, z + 0.0225, -0.222, 0.026)
        x = -0.85
        while x < 0.88:
            with p.pin(r.choice(("pack:a", "pack:b"))):
                bottle(p, x, -0.04, z + 0.045, r.choice(("primary", "secondary", "accent", "trim")), r.uniform(0.25, 0.33), 0.042, r.choice(("metal", "dark")))
            x += r.uniform(0.13, 0.2)
    p.cbox("primary", (-1.0, 1.0), (-0.25, 0.25), (0.985, 1.05), 0.03, 0.018, 1)
    p.socket("top.1", 0, 0, 1.05, [1.8, 0.4])
    p.light(0, -0.3, 0.6, "warm", 5, 0.3)
    p.solid((-1.0, -0.25, 1.0, 0.25, 1.05))


@fitting("bar.taps", (0.8, 0.3, 0.55), "Three taps on a chrome bridge; stands on a counter", "kitchen", "fit:warm")
def _(p):
    p.tube("metal", fillet([(-0.34, 0.03, 0), (-0.34, 0.03, 0.30), (0.34, 0.03, 0.30), (0.34, 0.03, 0)], 0.07), 0.035, 10)
    for i, slot in enumerate(("primary", "accent", "trim")):
        x = -0.19 + i * 0.19
        p.tube("metal", fillet([(x, 0.03, 0.30), (x, -0.09, 0.30), (x, -0.09, 0.22)], 0.03), 0.014, 6)
        with p.pin("pack:a"):
            p.prism(slot, [(x - 0.018, 0.33), (x + 0.018, 0.33), (x + 0.03, 0.52), (x - 0.03, 0.52)], -0.0, 0.05, "y", 0.008)
    p.box("metal", (-0.30, 0.30), (-0.14, -0.02), (0, 0.022), 0.004, shade=0.5)
    p.solid()
