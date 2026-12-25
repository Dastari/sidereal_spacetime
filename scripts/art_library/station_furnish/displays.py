"""Shop displays. Places for goods follow SHOP_PIECE_SLOTS of packages/content/src/station-shop-layout.ts:
real items stand on the `goods.<n>` sockets, never models of our own."""

from math import atan2, cos, pi, radians, sin

from forms import GRAPHITE, STEEL, bar_lamp, bolts, cut_rect, feet, fillet, fitting, handle, inset, octagon, panel, rect, ring, screen, slashes, strip, structure, studs, ticks


def glow(p, x, y, z):
    """A cool white case strip, the same in every faction."""
    with p.pin("lamp"):
        p.box("emit_a", x, y, z, 0)


def pane(p, x0, z0, x1, z1, y):
    p.face("glass", [(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)])


@fitting("case.wall", (1.0, 0.6, 2.4), "Lit glass wall case for upright long guns or one suit part", "displays")
def _(p):
    # Dark carcass: open box with a pale lit back.
    p.box("metal", (-0.5, -0.44), (-0.26, 0.3), (0.10, 2.32), 0.012, shade=GRAPHITE, skip="b")
    p.box("metal", (0.44, 0.5), (-0.26, 0.3), (0.10, 2.32), 0.012, shade=GRAPHITE, skip="b")
    p.box("dark", (-0.48, 0.48), (-0.24, 0.29), (0, 0.12), 0, skip="db")
    p.box("metal", (-0.44, 0.44), (-0.25, 0.3), (0.10, 0.48), 0.0, shade=GRAPHITE, skip="b")
    panel(p, "secondary", -0.42, 0.14, 0.42, 0.44, -0.25, 0.06, 0.025, 0.012, 1.5)
    handle(p, -0.10, 0.10, 0.36, -0.275)
    p.box("metal", (-0.44, 0.44), (0.235, 0.30), (0.48, 2.16), 0, shade=0.95, skip="bud")
    with p.fine():
        for x in (-0.22, 0.0, 0.22):
            p.box("dark", (x - 0.006, x + 0.006), (0.231, 0.236), (0.52, 2.10), 0, skip="b")
    p.box("metal", (-0.44, 0.44), (-0.22, 0.235), (0.48, 0.515), 0, shade=0.55, skip="b")
    glow(p, (-0.42, 0.42), (-0.20, -0.165), (2.10, 2.135))
    glow(p, (-0.435, -0.415), (-0.20, -0.18), (0.54, 2.09))
    glow(p, (0.415, 0.435), (-0.20, -0.18), (0.54, 2.09))
    # Rest for the muzzles and a notch rail for the stocks.
    p.box("dark", (-0.40, 0.40), (0.13, 0.235), (1.50, 1.54), 0.006)
    p.box("dark", (-0.40, 0.40), (0.02, 0.235), (0.515, 0.545), 0.006)
    # Door frame with 45 degree inner corners.
    p.prism("metal", octagon(-0.47, 0.46, -0.40, 2.18, 0.0), -0.295, -0.25, "y", 0.008, 1, STEEL * 0.8)
    p.prism("metal", octagon(0.40, 0.46, 0.47, 2.18, 0.0), -0.295, -0.25, "y", 0.008, 1, STEEL * 0.8)
    for z0, z1 in ((0.46, 0.53), (2.11, 2.18)):
        p.box("metal", (-0.40, 0.40), (-0.295, -0.25), (z0, z1), 0.008, shade=STEEL * 0.8)
    for sx in (-1, 1):
        for z, s in ((0.53, 1), (2.11, -1)):
            p.flat("metal", [(0.40 * sx, z), (0.40 * sx - 0.08 * sx, z), (0.40 * sx, z + 0.08 * s)], 0, -0.29, shade=STEEL * 0.8)
    pane(p, -0.40, 0.53, 0.40, 2.11, -0.272)
    studs(p, [(sx * 0.435, z) for sx in (-1, 1) for z in (0.62, 1.32, 2.02)], -0.295, 0.011)
    with p.pin("safety"):
        p.box("primary", (0.412, 0.458), (-0.302, -0.29), (1.20, 1.44), 0.004, skip="b")
    # Head: chamfered hood with an amber bar.
    p.prism("secondary", [(-0.30, 2.18), (-0.30, 2.30), (-0.20, 2.40), (0.30, 2.40), (0.30, 2.18)], -0.5, 0.5, "x", 0.018, 1, 1.35, "")
    bar_lamp(p, -0.32, 0.32, 2.245, -0.30, 0.05)
    p.light(0, -0.12, 1.7, "cool", 7, 0.15)
    p.goods((0, -0.05, 0.55, (0.86, 1.45, 0.35), 0, "upright"))
    p.use(0, -0.9, 0, "customer")


@fitting("rack.gun", (2.0, 0.4, 2.4), "Open wall rack: six long guns on a leaning lit board, drawers below", "displays")
def _(p):
    p.box("dark", (-0.96, 0.96), (-0.16, 0.2), (0, 0.10), 0, skip="db")
    p.box("metal", (-1.0, 1.0), (-0.2, 0.2), (0.08, 0.66), 0.018, shade=GRAPHITE * 1.1, skip="b")
    for i in range(3):
        x = -0.65 + i * 0.65
        panel(p, "secondary", x - 0.31, 0.12, x + 0.31, 0.36, -0.2, 0.05, 0.02, 0.01, 1.6)
        panel(p, "secondary", x - 0.31, 0.38, x + 0.31, 0.62, -0.2, 0.05, 0.02, 0.01, 1.6)
        handle(p, x - 0.10, x + 0.10, 0.30, -0.22)
        handle(p, x - 0.10, x + 0.10, 0.56, -0.22)
    for s in (-1, 1):
        p.prism("primary", [(-0.20, 0.66), (-0.08, 2.30), (0.0, 2.40), (0.20, 2.40), (0.20, 0.66)], s * 0.97 - 0.03, s * 0.97 + 0.03, "x", 0.014, 1)
    p.face("metal", [(-0.94, -0.02, 0.66), (0.94, -0.02, 0.66), (0.94, 0.10, 2.32), (-0.94, 0.10, 2.32)], shade=0.62)
    tilt = -atan2(0.12, 1.66)
    with p.at(0, -0.02, 0.66, 0, tilt):
        for z in (0.36, 1.02):
            p.box("metal", (-0.92, 0.92), (-0.045, 0), (z, z + 0.07), 0.008, shade=GRAPHITE * 1.3, skip="b")
            for i in range(6):
                x = -0.76 + i * 0.304
                p.box("dark", (x - 0.035, x + 0.035), (-0.11, -0.04), (z + 0.01, z + 0.055), 0, skip="b")
    p.prism("secondary", [(-0.16, 2.28), (-0.16, 2.35), (-0.10, 2.40), (0.2, 2.40), (0.2, 2.28)], -0.936, 0.936, "x", 0.012, 1, 1.4)
    glow(p, (-0.90, 0.90), (-0.14, -0.10), (2.262, 2.282))
    glow(p, (-0.90, 0.90), (-0.075, -0.045), (0.665, 0.685))
    p.light(0, -0.35, 1.9, "cool", 9, 0.2)
    # The back is seen too: racks stand free in the armoury. It ends flush with the sides, so a rack still fits a wall.
    with p.at(0, 0.2, 0, pi):
        p.face("metal", [(-0.94, 0.024, 0.66), (0.94, 0.024, 0.66), (0.94, 0.024, 2.30), (-0.94, 0.024, 2.30)], shade=GRAPHITE * 1.2)
        for x in (-0.62, 0, 0.62):
            panel(p, "primary", x - 0.295, 0.80, x + 0.295, 1.72, 0.024, 0.05, 0.02, 0.008)
            panel(p, "secondary", x - 0.295, 1.78, x + 0.295, 2.22, 0.024, 0.05, 0.02, 0.008, 1.5)
            p.plate("secondary", x - 0.29, 0.14, x + 0.29, 0.60, -0.0015, 0.05, shade=1.5)
        p.box("accent", (-0.92, 0.92), (0.006, 0.03), (1.735, 1.765), 0, skip="b")
        glow(p, (-0.90, 0.90), (0.006, 0.024), (0.70, 0.73))
        with p.fine():
            # The sign of a gun rack: a long gun, plain and flat.
            for a in ([(-0.23, 1.30), (0.02, 1.30), (0.02, 1.35), (-0.23, 1.35)], [(-0.10, 1.345), (0.16, 1.345), (0.16, 1.41), (-0.10, 1.41)],
                      [(0.0, 1.22), (0.05, 1.22), (0.07, 1.35), (0.02, 1.35)], [(0.10, 1.24), (0.14, 1.24), (0.12, 1.35), (0.08, 1.35)],
                      [(0.16, 1.27), (0.25, 1.24), (0.25, 1.38), (0.16, 1.39)]):
                p.flat("dark", a, 0, 0.002)
            slashes(p, 0.40, 1.95, 0.10, 0.002)
            for x in (-0.80, -0.44, 0.44, 0.80):
                p.plate("dark", x - 0.05, 0.86, x + 0.05, 0.874, 0.002, 0)
    # A long gun at its real size takes two of the six rests.
    p.goods(*[(x, -0.10, 0.70, (0.58, 1.5, 0.22), 0, "upright") for x in (-0.608, 0, 0.608)])


@fitting("island", (4.8, 1.4, 1.25), "Glass locker island: pale chamfered shell, eight lit bays, sloped screen ends", "displays")
def _(p):
    bay, x0 = 1.1, -2.2
    p.box("dark", (-2.28, 2.28), (-0.60, 0.60), (0, 0.10), 0, skip="du")
    p.box("metal", (-2.32, 2.32), (-0.66, 0.66), (0.08, 0.18), 0.02, shade=GRAPHITE * 1.3)
    # Middle wall between both sides and the bay floors.
    p.box("metal", (-2.2, 2.2), (-0.03, 0.03), (0.18, 1.12), 0, shade=0.9, skip="ud")
    for side in (0, 1):
        with p.at(0, 0, 0, pi * side):
            for z in (0.62, 0.18):
                p.box("metal", (-2.2, 2.2), (-0.62, -0.03), (z - 0.022 if z > 0.3 else 0.17, z + 0.002), 0, shade=0.55, skip="b")
            glow(p, (-2.18, 2.18), (-0.60, -0.575), (1.055, 1.075))
            with p.fine():
                glow(p, (-2.18, 2.18), (-0.62, -0.60), (0.585, 0.596))
            for i in range(4):
                a, b = x0 + i * bay, x0 + (i + 1) * bay
                pane(p, a + 0.05, 0.22, b - 0.05, 1.08, -0.645)
                handle(p, b - 0.19, b - 0.11, 0.66, -0.65)
            for i in range(5):
                x = x0 + i * bay
                p.prism("metal", [(-0.70, 0.12), (-0.70, 1.02), (-0.60, 1.14), (-0.03, 1.14), (-0.03, 0.12)] if i in (0, 4) else [(-0.68, 0.14), (-0.68, 1.03), (-0.60, 1.12), (-0.50, 1.12), (-0.50, 0.14)], x - 0.045, x + 0.045, "x", 0.012, 1, GRAPHITE * 1.5)
                with p.pin("safety"):
                    if 0 < i < 4:
                        p.box("primary", (x - 0.022, x + 0.022), (-0.69, -0.67), (0.56, 0.78), 0.004, skip="b")
    # Roof plates with a chamfer to both sides.
    for i in range(4):
        a, b = x0 + i * bay + 0.012, x0 + (i + 1) * bay - 0.012
        p.prism("primary", [(-0.68, 1.09), (-0.68, 1.14), (-0.54, 1.245), (0.54, 1.245), (0.68, 1.14), (0.68, 1.09)], a, b, "x", 0.02, 2)
        p.box("dark", (a + 0.32, b - 0.32), (-0.16, 0.16), (1.24, 1.252), 0 if p.lod else 0.004, skip="d")
        with p.fine():
            bolts_top(p, [(a + 0.09, -0.46), (b - 0.09, -0.46), (a + 0.09, 0.46), (b - 0.09, 0.46)], 1.246)
    # Ends: a dark lower box with the code plate, a screen on the slope.
    for s in (0, 1):
        with p.at(0, 0, 0, pi * s):
            p.prism("primary", [(-2.245, 0.10), (-2.40, 0.10), (-2.40, 0.72), (-2.26, 1.10), (-2.245, 1.20)][::-1], -0.68, 0.68, "y", 0.03, 2, 1)
            with p.at(-2.40, 0, 0.0, -pi / 2):
                panel(p, "metal", -0.50, 0.14, 0.50, 0.68, 0.0, 0.09, 0.022, 0.012, GRAPHITE * 1.2)
                ticks(p, -0.42, 0.20, 0.36, 0.07, -0.0235)
                p.socket("sign.code" + (".back" if s else ""), 0, -0.024, 0.46, [0.7, 0.26])
                with p.at(0, 0, 0.72, 0, -atan2(0.14, 0.38)):
                    p.prism("metal", octagon(-0.46, 0.03, 0.46, 0.37, 0.05), -0.025, 0.0, "y", 0.01, 1, GRAPHITE, skip_ends="1")
                    with p.pin("screen"):
                        screen(p, -0.42, 0.055, 0.84, 0.29, -0.026, "list" if s else "chart")
    p.light(-1.1, -0.45, 0.9, "cool", 8, 0.2)
    p.light(1.1, -0.45, 0.9, "cool", 8, 0.2)
    p.light(0, 0.45, 0.9, "cool", 12, 0.3)
    xs = (-1.65, -0.55, 0.55, 1.65)
    p.goods(*[(x * (1 if turn == 0 else -1), -0.45 if turn == 0 else 0.45, z, (0.85, 0.36, 0.42), turn)
              for turn in (0, 180) for z in (0.68, 0.2) for x in xs])


def bolts_top(p, points, z, r=0.014):
    for x, y in points:
        p.cylinder("metal", (x, y), r, (z - 0.002, z + 0.006), 6, 0, 0.35)


def plinth(p, w, d, h):
    """Square lit plinth: dark foot, pale chamfered body with a slight taper, light line under the top."""
    c = 0.10 if w < 1.5 else 0.22
    o = lambda by: inset(cut_rect((-w / 2, w / 2), (-d / 2, d / 2), c), by)
    p.loft("dark", [(0, o(0.07)), (0.09, o(0.07))], 0, 1, 1, (), "du")
    p.loft("primary", [(0.07, o(0.03)), (h - 0.10, o(0.06))], 0.025, 2, 0.96, (), "u")
    p.loft("metal", [(h - 0.12, o(0.08)), (h - 0.05, o(0.08))], 0, 1, GRAPHITE, (), "du")
    p.loft("secondary", [(h - 0.065, o(0.02)), (h, o(0.02))], 0.016, 1, 1.5)


@fitting("stand.plinth", (0.9, 0.9, 0.9), "Lit plinth for one special item", "displays")
def _(p):
    plinth(p, 0.9, 0.9, 0.9)
    o = inset(cut_rect((-0.45, 0.45), (-0.45, 0.45), 0.10), 0.079)
    for a, b in zip(o, o[1:] + o[:1]):
        strip(p, "emit_b", a, b, 0.795, 0.035, 0.0)
    for i in range(4):
        with p.at(0, 0, 0, i * pi / 2):
            panel(p, "primary", -0.27, 0.16, 0.27, 0.70, -0.40, 0.07, 0.022, 0.012, 1.04)
            bar_lamp(p, -0.16, 0.16, 0.10, -0.415, 0.035)
    slashes(p, -0.12, 0.40, 0.15, -0.4235)
    p.flat("emit_a", ring(0.30, 24), 0, 0, 0.9015, "top", 0.35)
    p.flat("metal", ring(0.275, 24), 0, 0, 0.903, "top", GRAPHITE)
    p.light(0, -0.2, 1.5, "cool", 7, 0.2)
    p.goods((0, 0, 0.905, (0.8, 0.8, 0.8)))
    p.use(0, -0.95, 0, "customer")


@fitting("stand.armour", (1.0, 1.0, 2.2), "Lit round plinth with a lit mast; a suit of the armour lane stands on it", "displays")
def _(p):
    p.loft("dark", [(0, inset(cut_rect((-0.5, 0.5), (-0.5, 0.5), 0.24), 0.05)), (0.08, inset(cut_rect((-0.5, 0.5), (-0.5, 0.5), 0.24), 0.05))], 0, 1, 1, (), "du")
    o = cut_rect((-0.5, 0.5), (-0.5, 0.5), 0.24)
    p.loft("primary", [(0.06, inset(o, 0.02)), (0.20, inset(o, 0.02)), (0.28, inset(o, 0.10))], 0.02, 2)
    for a, b in zip(o, o[1:] + o[:1]):
        with p.edge(a, b):
            n = ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5
            bar_lamp(p, 0.07, n - 0.07, 0.13, 0.02, 0.045)
    p.flat("metal", ring(0.34, 28), 0, 0, 0.2815, "top", GRAPHITE * 1.2)
    n = 28
    a, b = ring(0.385, n), ring(0.35, n)
    with p.pin("lamp"):
        for i in range(n):
            j = (i + 1) % n
            p.flat("emit_a", [a[i], a[j], b[j], b[i]], 0, 0, 0.283, "top")
    # Back mast with a head light.
    p.box("secondary", (-0.13, 0.13), (0.34, 0.45), (0.26, 2.10), 0.02, shade=1.4)
    p.prism("secondary", [(-0.16, 2.12), (-0.16, 2.17), (-0.06, 2.21), (0.45, 2.21), (0.45, 2.06), (0.30, 2.06)], -0.20, 0.20, "x", 0.012, 1, 1.4)
    glow(p, (-0.15, 0.15), (-0.12, 0.10), (2.095, 2.115))
    for s in (-1, 1):
        glow(p, (s * 0.10 - 0.012, s * 0.10 + 0.012), (0.328, 0.342), (0.50, 1.95))
    p.box("metal", (-0.03, 0.03), (0.10, 0.36), (1.18, 1.24), 0.008, shade=0.5)
    p.light(0, -0.25, 1.95, "cool", 12, 0.25)
    p.socket("suit", 0, 0, 0.285, [0.8, 0.8, 1.75])
    p.goods((0, 0, 0.285, (0.8, 1.75, 0.7), 0, "worn"))
    p.use(0, -1.0, 0, "customer")


BOARDS = (0.35, 1.0, 1.65)


@fitting("shelf", (2.0, 0.6, 2.4), "Lit shop shelf, three boards; real goods or a filling per board", "displays")
def shelf(p):
    p.box("dark", (-0.96, 0.96), (-0.22, 0.29), (0, 0.10), 0, skip="db")
    for s in (-1, 1):
        p.prism("primary", [(-0.30, 0.06), (-0.30, 0.42), (-0.24, 0.52), (-0.24, 2.24), (-0.10, 2.38), (0.30, 2.38), (0.30, 0.06)], s * 0.965 - 0.035, s * 0.965 + 0.035, "x", 0.016, 2)
        bar_y = -0.245
        with p.fine():
            p.box("metal", (s * 0.965 - 0.018, s * 0.965 + 0.018), (bar_y - 0.004, bar_y + 0.01), (0.60, 2.16), 0, shade=GRAPHITE, skip="b")
    p.box("metal", (-0.93, 0.93), (0.25, 0.30), (0.10, 2.32), 0, shade=GRAPHITE * 1.5, skip="budlr")
    with p.fine():
        for i in range(1, 4):
            p.box("dark", (-0.93 + i * 0.465 - 0.005, -0.93 + i * 0.465 + 0.005), (0.246, 0.251), (0.4, 2.2), 0, skip="budlr")
    p.box("metal", (-0.93, 0.93), (-0.27, 0.25), (0.08, 0.26), 0, shade=GRAPHITE * 1.3, skip="bd")
    panel(p, "secondary", -0.90, 0.10, 0.90, 0.25, -0.27, 0.03, 0.02, 0.01, 1.5)
    for z in BOARDS:
        d = -0.27 if z < 0.5 else -0.25
        p.box("metal", (-0.93, 0.93), (d, 0.25), (z - 0.035, z), 0.008, shade=0.62, skip="b")
        p.box("accent", (-0.93, 0.93), (d - 0.012, d + 0.004), (z - 0.05, z + 0.012), 0.004, skip="b")
        with p.fine(), p.pin("paper"):
            for k in range(3):
                p.plate("primary", -0.80 + k * 0.62, z - 0.042, -0.62 + k * 0.62, z + 0.004, d - 0.0135, 0)
    for z in (BOARDS[1], BOARDS[2], 2.30):
        glow(p, (-0.90, 0.90), (-0.215, -0.19), (z - 0.052, z - 0.036))
    p.prism("secondary", [(-0.26, 2.27), (-0.26, 2.31), (-0.12, 2.40), (0.30, 2.40), (0.30, 2.27)], -0.93, 0.93, "x", 0.012, 1, 1.4)
    p.socket("sign.header", 0, -0.20, 2.335, [1.6, 0.1])
    p.light(0, -0.35, 1.5, "cool", 9, 0.3)
    p.goods(*[(x, -0.05, z, (0.58, 0.55, 0.42)) for z in BOARDS[::-1] for x in (-0.62, 0.0, 0.62)])
    for i, z in enumerate(BOARDS):
        p.socket(f"board.{i + 1}", 0, -0.02, z, [1.8, 0.42])


@fitting("shelf.gondola", (2.0, 1.0, 1.5), "Two-sided floor shelf, low enough to see over", "displays")
def _(p):
    p.box("dark", (-0.96, 0.96), (-0.44, 0.44), (0, 0.10), 0, skip="du")
    for s in (-1, 1):
        p.prism("primary", [(-0.50, 0.06), (-0.50, 0.34), (-0.30, 1.30), (-0.16, 1.46), (0.16, 1.46), (0.30, 1.30), (0.50, 0.34), (0.50, 0.06)], s * 0.965 - 0.035, s * 0.965 + 0.035, "x", 0.018, 2)
        with p.at(s * 1.0, 0, 0, s * pi / 2):
            slashes(p, -0.10, 0.66, 0.15, -0.0015)
            ticks(p, -0.34, 0.14, 0.68, 0.07, -0.0015)
    p.box("metal", (-0.93, 0.93), (-0.03, 0.03), (0.1, 1.40), 0, shade=GRAPHITE * 1.6, skip="dlr")
    n = 0
    for side in (0, 1):
        with p.at(0, 0, 0, pi * side):
            for k, (z, d) in enumerate(((0.30, -0.48), (0.86, -0.38))):
                p.box("metal", (-0.93, 0.93), (d, -0.03), (z - 0.035, z), 0.008, shade=0.62, skip="b")
                p.box("accent", (-0.93, 0.93), (d - 0.012, d + 0.004), (z - 0.05, z + 0.012), 0.004, skip="b")
                n += 1
                p.socket(f"board.{n}", 0, d + 0.21, z, [1.8, 0.40])
            glow(p, (-0.90, 0.90), (-0.33, -0.31), (0.808, 0.822))
            glow(p, (-0.90, 0.90), (-0.22, -0.20), (1.372, 1.386))
            p.light(0, -0.45, 1.1, "cool", 5, 0.3)
    p.prism("secondary", [(-0.27, 1.385), (-0.17, 1.48), (0.17, 1.48), (0.27, 1.385)], -0.93, 0.93, "x", 0.014, 1, 1.4)
    p.goods(*[(x * (1 if t == 0 else -1), y * (1 if t == 0 else -1), z, (0.58, 0.46, 0.38), t) for t in (0, 180) for z, y in ((0.86, -0.19), (0.30, -0.27)) for x in (-0.62, 0.0, 0.62)])


@fitting("rail.clothes", (2.0, 0.6, 1.8), "Clothes rail with a full row of hanging jackets and overalls", "displays")
def _(p):
    for s in (-1, 1):
        p.box("primary", (s * 0.92 - 0.04, s * 0.92 + 0.04), (-0.28, 0.28), (0.0, 0.10), 0.02, 2, skip="d")
        p.tube("metal", [(s * 0.92, 0, 0.08), (s * 0.92, 0, 1.76)], 0.024, 8)
    p.tube("metal", [(-0.92, 0, 1.74), (0.92, 0, 1.74)], 0.02, 8)
    p.box("metal", (-0.90, 0.90), (-0.20, 0.20), (0.12, 0.15), 0.008, shade=0.5)
    sets = [("cargo:dark", "primary"), ("cargo:amber", "primary"), ("paper", "secondary"), ("cargo:red", "primary"), ("cargo:blue", "primary"), ("paper", "primary"), ("cargo:white", "secondary")]
    n = 12
    for i in range(n):
        x = -0.78 + i * 1.56 / (n - 1)
        paint, slot = sets[(i * 3 + i // 5) % len(sets)]
        shade = 0.75 + 0.25 * ((i * 7) % 4) / 3
        long = 1.02 if i % 5 == 3 else 0.74
        with p.pin(paint):
            # A jacket seen from its side: shoulders wide in Y, thin in X.
            t = 0.042
            q = [(-0.24, 1.56), (-0.06, 1.65), (0.06, 1.65), (0.24, 1.56), (0.27, 1.60 - long * 0.72), (0.21, 1.60 - long * 0.74), (0.20, 1.60 - long), (-0.20, 1.60 - long), (-0.21, 1.60 - long * 0.74), (-0.27, 1.60 - long * 0.72)]
            p.prism(slot, q, x - t, x + t, "x", 0.018, 1, shade)
            with p.fine():
                p.box("trim", (x - t - 0.004, x + t + 0.004), (-0.216, 0.216), (1.60 - long * 0.60, 1.60 - long * 0.52), 0, shade=1.2)
        with p.fine():
            p.tube("metal", [(x, 0, 1.64), (x, 0, 1.765)], 0.007, 4)
    p.socket("stock", 0, 0, 1.74, [1.6, 0.5])


def ship_stand(p, w):
    """Heavy low base for a ship part: hazard edge, four cradle blocks, lamps at the corners."""
    h, c = 0.42, 0.28 if w < 3 else 0.5
    o = cut_rect((-w / 2, w / 2), (-w / 2, w / 2), c)
    p.loft("dark", [(0, inset(o, 0.10)), (0.12, inset(o, 0.10))], 0, 1, 1, (), "du")
    p.loft("primary", [(0.10, inset(o, 0.04)), (0.30, inset(o, 0.04)), (0.40, inset(o, 0.16))], 0.025, 2)
    p.loft("metal", [(0.385, inset(o, 0.19)), (h, inset(o, 0.19))], 0.01, 1, GRAPHITE * 1.3)
    n = len(o)
    for i in range(n):
        a, b = o[i], o[(i + 1) % n]
        k = ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5
        with p.edge(a, b):
            if k > 0.9:
                bar_lamp(p, 0.16, k / 2 - 0.32, 0.20, 0.04, 0.05)
                bar_lamp(p, k / 2 + 0.32, k - 0.16, 0.20, 0.04, 0.05)
                panel(p, "metal", k / 2 - 0.26, 0.13, k / 2 + 0.26, 0.28, 0.04, 0.03, 0.02, 0.008, GRAPHITE * 1.4)
                ticks(p, k / 2 - 0.22, 0.165, 0.44, 0.07, 0.0185)
            else:
                bar_lamp(p, 0.08, k - 0.08, 0.20, 0.04, 0.05)
    r = w / 2 - 0.55
    for sx in (-1, 1):
        for sy in (-1, 1):
            with p.at(sx * r * 0.72, sy * r * 0.72, h, atan2(sy, sx) + pi / 2):
                p.prism("secondary", [(-0.14, 0), (0.14, 0), (0.11, 0.16), (-0.11, 0.16)], -0.09, 0.09, "y", 0.012, 1, 1.5)
                p.box("dark", (-0.12, 0.12), (-0.08, 0.08), (0.155, 0.18), 0.008)
    with p.pin("safety"):
        q, s = inset(o, 0.24), inset(o, 0.30)
        for i in range(n):
            j = (i + 1) % n
            p.flat("primary", [q[i], q[j], s[j], s[i]], 0, 0, h + 0.0015, "top")
    for i in (0, 4):
        x, y = o[i]
        p.light(x * 0.8, y * 1.15, 0.5, "emit_b", 5, 0.2)
    p.light(-w * 0.35, -w * 0.62, 1.8, "cool", 10 if w < 3 else 26, 0.4)
    p.goods((0, 0, h + 0.18, (w - 0.6, 1.8 if w < 3 else 3.0, w - 0.6)))
    p.socket("sign.code", 0, -w / 2, 0.20, [0.5, 0.14])
    p.use(0, -w / 2 - 0.6, 0, "customer")


fitting("stand.part.2", (2, 2, 0.6), "Lit stand for one ship part up to 1.4 m", "displays")(lambda p: ship_stand(p, 2.0))
fitting("stand.part.4", (4, 4, 0.6), "Lit stand for a big ship part up to 3.4 m", "displays")(lambda p: ship_stand(p, 4.0))


@fitting("rack.paint", (2.0, 0.5, 2.0), "Hull paint sampler: 28 hull tiles in real paint colours, tins below", "displays")
def _(p):
    p.box("dark", (-0.95, 0.95), (-0.18, 0.22), (0, 0.08), 0, skip="d")
    for s in (-1, 1):
        p.prism("primary", [(-0.25, 0.04), (-0.25, 0.50), (0.06, 1.90), (0.12, 1.98), (0.25, 1.98), (0.25, 0.04)], s * 0.965 - 0.035, s * 0.965 + 0.035, "x", 0.016, 2)
    p.box("metal", (-0.93, 0.93), (-0.22, 0.25), (0.44, 0.48), 0.008, shade=0.6)
    p.box("metal", (-0.93, 0.93), (0.16, 0.25), (0.06, 1.94), 0, shade=GRAPHITE * 1.3, skip="b")
    sets = ("pack:a", "pack:b", "cargo:amber", "cargo:blue", "cargo:red", "wood", "leaf", "medical", "cargo:white")
    slots = ("primary", "secondary", "accent", "trim")
    with p.at(0, -0.20, 0.50, 0, -atan2(0.30, 1.40)):
        p.box("metal", (-0.93, 0.93), (0, 0.03), (0, 1.42), 0, shade=GRAPHITE, skip="b")
        for r in range(4):
            for c in range(7):
                k = r * 7 + c
                with p.pin(sets[(k * 4 + r) % len(sets)]):
                    x, z = -0.90 + c * 0.258, 0.05 + r * 0.335
                    p.prism(slots[(k + r) % 4], octagon(x + 0.01, z, x + 0.242, z + 0.29, 0.05), -0.035, 0, "y", 0, 1, 1, skip_ends="1")
    for i in range(8):
        with p.pin(sets[i % 5]):
            x = -0.78 + i * 0.222
            p.cylinder(slots[i % 4], (x, 0.0), 0.085, (0.12, 0.36), 12, 0.008)
        with p.fine():
            p.cylinder("metal", (x, 0.0), 0.088, (0.35, 0.38), 12, 0.006, 0.7)
    p.box("metal", (-0.93, 0.93), (-0.16, 0.18), (0.09, 0.12), 0, shade=0.5)
    glow(p, (-0.90, 0.90), (-0.02, 0.01), (1.93, 1.95))
    p.light(0, -0.4, 1.7, "cool", 8, 0.3)


@fitting("rack.news", (2.0, 0.6, 1.7), "News and magazine rack with a screen", "displays")
def _(p):
    p.box("dark", (-0.95, 0.95), (-0.24, 0.27), (0, 0.10), 0, skip="d")
    for s in (-1, 1):
        p.prism("primary", [(-0.30, 0.06), (-0.30, 0.30), (0.02, 1.60), (0.10, 1.68), (0.30, 1.68), (0.30, 0.06)], s * 0.965 - 0.035, s * 0.965 + 0.035, "x", 0.016, 2)
    p.box("metal", (-0.93, 0.93), (0.20, 0.30), (0.08, 1.62), 0, shade=GRAPHITE * 1.3)
    p.box("metal", (-0.93, 0.93), (-0.26, 0.25), (0.08, 0.28), 0, shade=GRAPHITE * 1.3)
    bar_lamp(p, -0.6, 0.6, 0.18, -0.26, 0.045)
    sets = ("pack:a", "paper", "pack:b", "cargo:blue")
    slots = ("primary", "trim", "accent", "secondary")
    for r in range(3):
        with p.at(0, -0.22 + r * 0.115, 0.30 + r * 0.33, 0, -0.30):
            p.box("metal", (-0.92, 0.92 if r < 2 else 0.12), (0.0, 0.02), (0, 0.30), 0, shade=0.45)
            p.box("metal", (-0.92, 0.92 if r < 2 else 0.12), (-0.05, 0.0), (0, 0.055), 0.006, shade=0.7)
            for c in range(8 if r < 2 else 4):
                x = -0.88 + c * 0.224
                with p.pin(sets[(c + r * 3) % 4]):
                    p.box(slots[(c * 3 + r) % 4], (x, x + 0.19), (-0.022, -0.002), (0.03, 0.285), 0, shade=0.95, skip="b")
                with p.fine(), p.pin("paper"):
                    p.plate("primary", x + 0.015, 0.225, x + 0.155, 0.262, -0.0225, 0)
                    p.plate("primary", x + 0.03, 0.08, x + 0.16, 0.17, -0.0225, 0, shade=0.7)
    with p.at(0.52, -0.02, 0.98, 0, -0.22):
        p.prism("secondary", octagon(-0.36, 0, 0.36, 0.58, 0.05), -0.03, 0.05, "y", 0.014, 1, 1.4)
        with p.pin("screen"):
            screen(p, -0.32, 0.04, 0.64, 0.50, -0.032, "chart")
    p.light(0.5, -0.4, 1.3, "cool", 3, 0.2)
    p.use(0, -0.9, 0, "customer")


def vending(p, drink):
    p.cbox("dark", (-0.44, 0.44), (-0.38, 0.40), (0, 0.10), 0.05, 0, skip="d")
    # Shell with a recessed window on the left and controls on the right.
    p.box("primary", (-0.5, -0.43), (-0.42, 0.44), (0.08, 2.0), 0.02, 2)
    p.box("primary", (0.21, 0.5), (-0.42, 0.44), (0.08, 2.0), 0.02, 2)
    p.box("metal", (-0.44, 0.22), (0.10, 0.44), (0.08, 2.0), 0, shade=0.9, skip="b")
    p.box("secondary", (-0.44, 0.22), (-0.40, 0.12), (0.08, 0.62), 0.012, shade=1.5)
    p.box("dark", (-0.36, 0.14), (-0.41, -0.39), (0.26, 0.50), 0.01, skip="b")
    p.prism("accent", [(-0.45, 1.92), (-0.45, 2.02), (-0.36, 2.10), (0.44, 2.10), (0.44, 1.92)], -0.5, 0.5, "x", 0.02, 2)
    p.socket("sign.header", 0, -0.45, 1.975, [0.86, 0.12])
    pane(p, -0.43, 0.62, 0.21, 1.92, -0.40)
    glow(p, (-0.42, 0.20), (-0.36, -0.33), (1.885, 1.905))
    glow(p, (-0.425, -0.41), (-0.36, -0.34), (0.66, 1.88))
    from goods import bottle, can, carton

    for r in range(4):
        z = 0.66 + r * 0.31
        p.box("metal", (-0.43, 0.21), (-0.34, 0.10), (z - 0.02, z), 0, shade=0.5, skip="b")
        for c in range(5 if drink else 4):
            slot = ("primary", "secondary", "accent", "trim")[(c // 2 + r) % 4]
            with p.pin(("pack:a", "pack:b")[(r + c // 3) % 2]):
                for y in (-0.25,):
                    if drink:
                        x = -0.36 + c * 0.122
                        bottle(p, x, y, z, slot, 0.24, 0.04) if r % 2 else can(p, x, y, z, slot, 0.15, 0.038)
                    else:
                        carton(p, -0.345 + c * 0.155, y, z, slot, 0.13, 0.05, 0.22)
    with p.pin("screen"):
        screen(p, 0.255, 1.36, 0.20, 0.32, -0.4205, "list")
    p.plate("dark", 0.27, 1.06, 0.44, 1.30, -0.4205, 0.015)
    with p.fine():
        for r in range(4):
            for c in range(3):
                p.plate("trim", 0.285 + c * 0.048, 1.08 + r * 0.05, 0.32 + c * 0.048, 1.115 + r * 0.05, -0.4215, 0)
    with p.pin("signal"):
        p.box("emit_a", (0.30, 0.41), (-0.426, -0.42), (0.985, 1.005), 0)
    p.box("dark", (0.28, 0.43), (-0.425, -0.41), (0.86, 0.95), 0.006)
    slashes(p, 0.27, 0.30, 0.12, -0.4215)
    p.light(-0.1, -0.6, 1.4, "cool", 7, 0.2)
    p.use(0, -0.95, 0, "customer")


fitting("vend.drink", (1.0, 0.9, 2.1), "Drinks machine", "displays")(lambda p: vending(p, True))
fitting("vend.snack", (1.0, 0.9, 2.1), "Snack machine", "displays")(lambda p: vending(p, False))


@fitting("kiosk.shell", (3, 3, 2.8), "Stand-alone kiosk: counter on three sides, open roof frame, back wall with shelves", "displays", "fit:warm")
def _(p):
    import counters

    o = [(-1.12, -1.46), (1.12, -1.46), (1.46, -1.12), (1.46, 1.46), (-1.46, 1.46), (-1.46, -1.12)]
    p.loft("dark", [(0, inset(o, 0.10)), (0.12, inset(o, 0.10))], 0, 1, 1, (), "d")
    for i in (0, 1, 2, 4, 5):
        a, b = o[i], o[(i + 1) % 6]
        n = ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5
        with p.edge(a, b):
            p.prism("metal", [(0.06, 0.10), (0.03, 0.90), (0.12, 0.96), (0.30, 0.96), (0.30, 0.10)], 0, n, "x", 0.01, 1, GRAPHITE * 1.3, "01")
            m = max(1, round(n / 1.1))
            for k in range(m):
                x0, x1 = n * k / m + 0.04, n * (k + 1) / m - 0.04
                panel(p, "primary", x0, 0.24, x1, 0.82, 0.04, 0.09 if n > 0.8 else 0.05, 0.035, 0.014, 1.0, 2)
                bar_lamp(p, x0 + 0.08, x1 - 0.08, 0.165, 0.05, 0.05)
            if n > 1.8:
                p.box("accent", (0.06, n - 0.06), (-0.006, 0.02), (0.60, 0.68), 0.006, skip="b")
                slashes(p, n - 0.56, 0.34, 0.14, 0.0035)
            strip(p, "emit_b", (0, 0.04), (n, 0.04), 0.905, 0.03, 0)
    # Counter top as a U of slabs, 0.5 deep, with an opening for the keeper at the back.
    inn = inset(o, 0.52)
    for i in (0, 1, 2, 4, 5):
        j = (i + 1) % 6
        quad = [o[i], o[j], inn[j], inn[i]]
        if i == 2:
            quad = [o[2], (1.46, 0.96), (0.94, 0.96), inn[2]]
        if i == 4:
            quad = [(-1.46, 0.96), o[5], inn[5], (-0.94, 0.96)]
        p.loft("primary", [(0.955, quad), (1.03, quad)], 0.014, 1, 1.05, (1, 3))
    with p.pin("wood"):
        p.box("accent", (-1.30, 1.30), (-1.0, 1.3), (0.118, 0.13), 0, shade=0.8, skip="d")
    # Back wall with two lit boards.
    p.box("metal", (-1.46, 1.46), (1.30, 1.46), (0.10, 2.40), 0.02, shade=GRAPHITE * 1.2)
    panel(p, "secondary", -1.36, 1.05, 1.36, 2.36, 1.30, 0.12, 0.02, 0.012, 1.5)
    with p.at(0, 1.46, 0, pi):
        for x0, x1 in ((-1.40, -0.02), (0.02, 1.40)):
            panel(p, "primary", x0, 0.20, x1, 2.30, 0.0, 0.12, 0.03, 0.016, 1.0, 2)
        bar_lamp(p, -1.0, 1.0, 2.36, -0.005, 0.05)
    for z in (1.18, 1.66):
        with p.pin("wood"):
            p.box("primary", (-1.24, 1.24), (1.02, 1.29), (z - 0.035, z), 0.006, skip="b")
        strip(p, "emit_b", (-1.2, 1.26), (1.2, 1.26), z - 0.055, 0.02, 0)
    # Posts and an open roof frame: the camera looks in from above.
    for x, y in ((-1.30, -1.12), (1.30, -1.12)):
        p.cbox("secondary", (x - 0.07, x + 0.07), (y - 0.07, y + 0.07), (1.02, 2.42), 0.03, 0.01, 1, 1.4)
        with p.at(x, y - 0.07, 0):
            bar_lamp(p, -0.035, 0.035, 1.95, 0.0, 0.30)
    for i in range(6):
        a, b = o[i], o[(i + 1) % 6]
        n = ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5
        with p.edge(a, b):
            p.prism("accent", [(0.0, 2.38), (-0.06, 2.46), (-0.06, 2.68), (0.06, 2.80), (0.34, 2.80), (0.34, 2.70), (0.16, 2.38)], -0.03, n + 0.03, "x", 0.018, 1, 1.0, "01")
            # Awning stripes: the roof is what the camera sees of a kiosk.
            m = max(1, round((n - 0.6) / 0.36)) if n > 1 else 0
            for k in range(0, m, 2):
                x0, x1 = 0.3 + (n - 0.6) * k / m, 0.3 + (n - 0.6) * (k + 1) / m
                for (y0, z0), (y1, z1) in (((-0.063, 2.48), (-0.063, 2.672)), ((-0.050, 2.694), (0.050, 2.794)), ((0.075, 2.803), (0.325, 2.803))):
                    p.face("primary", [(x0, y0, z0), (x1, y0, z0), (x1, y1, z1), (x0, y1, z1)], shade=1.05)
            strip(p, "emit_b", (0.0, 0.03), (n, 0.03), 2.372, 0.03, 0.0)
            if n > 1.8:
                p.box("accent", (0.10, n - 0.10), (-0.07, -0.05), (2.47, 2.50), 0.004, skip="b")
                p.socket(f"sign.{'front' if i == 0 else 'right' if i == 2 else 'back' if i == 3 else 'left'}", n / 2, -0.065, 2.585, [n - 0.5, 0.2])
    p.goods(*[(x, -1.18, 1.035, (0.6, 0.5, 0.42)) for x in (-0.72, 0.72)],
            (1.18, -0.2, 1.035, (0.6, 0.5, 0.42), 90), (-1.18, -0.2, 1.035, (0.6, 0.5, 0.42), 270))
    p.socket("board.1", -0.0, 1.14, 1.18, [2.4, 0.26])
    p.socket("board.2", 0.0, 1.14, 1.66, [2.4, 0.26])
    p.socket("top.1", 0.1, -1.2, 1.03, [0.4, 0.4])
    p.light(0, 0.2, 2.2, "warm", 26, 0.4)
    p.light(0, -1.75, 0.8, "emit_b", 6, 0.3)
    p.use(0, -2.0, 0, "customer")
    p.use(0, -0.45, 180, "staff")
    p.solid((-1.46, -1.46, 1.46, -0.94, 1.05), (-1.46, -0.94, -0.94, 1.0, 1.05), (0.94, -0.94, 1.46, 1.0, 1.05), (-1.46, 1.0, 1.46, 1.46, 2.8))
