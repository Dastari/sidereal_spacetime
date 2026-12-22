"""Security: walk-through and bag scanners, gates, queue posts, lockers and cell fronts."""

from math import atan2, pi

from forms import GRAPHITE, STEEL, armour, bar_lamp, bolts, cut_rect, feet, fillet, fitting, handle, inset, octagon, panel, ring, screen, slashes, strip, structure, studs, ticks


def lamp(p, x, y, z, paint="lamp", slot="emit_a"):
    with p.pin(paint):
        p.box(slot, x, y, z, 0)


def arrow(p, x, z, h, y, paint="signal", slot="emit_a", up=False):
    """Green arrow on a face that looks to -Y; points right, or up."""
    q = [(-0.5, -0.12), (0.02, -0.12), (0.02, -0.38), (0.5, 0), (0.02, 0.38), (0.02, 0.12), (-0.5, 0.12)]
    if up:
        q = [(-b, a) for a, b in q]
    with p.pin(paint):
        # Two convex parts: shaft and head.
        p.flat(slot, [(x + a * h, z + b * h) for a, b in (q[0], q[1], q[5], q[6])], 0, y)
        p.flat(slot, [(x + a * h, z + b * h) for a, b in (q[2], q[3], q[4])], 0, y)


@fitting("gate.scan", (2, 1, 2.7), "Walk-through scanner: thick pale frame with a cool white inner edge; people pass along Y", "security")
def _(p):
    d = 0.44
    for s in (-1, 1):
        # Side column, thicker at the foot, chamfered into the head.
        o = [(s * 0.98, 0.0), (s * 0.98, 2.28), (s * 0.70, 2.62), (s * 0.40, 2.62), (s * 0.40, 2.36), (s * 0.58, 2.18), (s * 0.58, 0.0)]
        p.prism("primary", o, -d, d, "y", 0.035, 2)
        p.box("dark", (min(s * 0.56, s * 1.0), max(s * 0.56, s * 1.0)), (-d - 0.02, d + 0.02), (0, 0.10), 0.01)
        # Inner lining with the white scan bars.
        x0, x1 = sorted((s * 0.575, s * 0.55))
        p.box("metal", (x0, x1), (-d + 0.05, d - 0.05), (0.10, 2.12), 0.006, shade=GRAPHITE)
        for y in (-0.33, 0.29):
            a, b = sorted((s * 0.552, s * 0.540))
            lamp(p, (a, b), (y, y + 0.04), (0.16, 2.08))
        with p.fine():
            for k in range(6):
                a, b = sorted((s * 0.55, s * 0.543))
                p.box("metal", (a, b), (-0.24, 0.24), (0.30 + k * 0.30, 0.42 + k * 0.30), 0.004, shade=0.5)
    for side in (0, 1):
        with p.at(0, 0, 0, pi * side):
            for s in (-1, 1):
                a, b = sorted((s * 0.62, s * 0.94))
                panel(p, "secondary", a, 0.16, b, 0.98, -d, 0.06, 0.022, 0.012, 1.5)
                panel(p, "primary", a, 1.02, b, 2.14, -d, 0.06, 0.022, 0.012, 1.03)
                studs(p, [((a + b) / 2, 0.24), ((a + b) / 2, 0.90), ((a + b) / 2, 1.10), ((a + b) / 2, 2.06)], -d - 0.022)
                ticks(p, a + 0.03, 0.30, 0.26, 0.09, -d - 0.0235)
                a, b = sorted((s * 0.59, s * 0.605))
                lamp(p, (a, b), (-d - 0.012, -d + 0.01), (0.14, 2.14))
            # Head with a sign plate and a white bar.
            p.prism("secondary", octagon(-0.62, 2.40, 0.62, 2.66, 0.07), -d - 0.05, -d + 0.02, "y", 0.014, 1, 1.3)
            lamp(p, (-0.38, 0.38), (-d - 0.012, -d + 0.01), (2.345, 2.375))
            arrow(p, 0.44, 2.53, 0.13, -d - 0.052, up=True)
            p.socket("sign.header" + (".back" if side else ""), -0.12, -d - 0.053, 2.53, [0.9, 0.16])
    p.box("metal", (-0.56, 0.56), (-d, d), (0, 0.012), 0.004, shade=STEEL)
    with p.pin("safety"):
        for y in (-d + 0.03, d - 0.08):
            p.plate("primary", -0.54, y, 0.54, y + 0.05, 0.0135, 0, "top")
    p.light(0, 0, 2.1, "cool", 12, 0.3)
    p.light(0, -0.8, 1.2, "cool", 5, 0.3)
    p.use(0, 0, 0, "pass")
    p.solid((-1, -0.45, -0.55, 0.45, 2.7), (0.55, -0.45, 1, 0.45, 2.7))


@fitting("gate.scan.wide", (4.4, 1, 3.2), "Wide walk-through scanner for a main way: 3.4 m clear, a deep lit head", "security")
def _(p):
    d, foot, inner = 0.44, 2.2, 1.70
    for s in (-1, 1):
        o = [(s * foot, 0.0), (s * foot, 2.70), (s * (foot - 0.34), 3.12), (s * 1.30, 3.12), (s * 1.30, 2.82), (s * 1.44, 2.82), (s * inner, 2.52), (s * inner, 0.0)]
        p.prism("primary", o, -d, d, "y", 0.04, 2)
        p.box("dark", (min(s * (inner - 0.02), s * (foot + 0.01)), max(s * (inner - 0.02), s * (foot + 0.01))), (-d - 0.02, d + 0.02), (0, 0.10), 0.01)
        a, b = sorted((s * (inner - 0.012), s * (inner + 0.02)))
        p.box("metal", (a, b), (-d + 0.05, d - 0.05), (0.10, 2.46), 0.006, shade=GRAPHITE)
        for y in (-0.33, 0.29):
            a, b = sorted((s * (inner - 0.012), s * (inner - 0.026)))
            lamp(p, (a, b), (y, y + 0.04), (0.16, 2.42))
    p.box("secondary", (-1.32, 1.32), (-d + 0.02, d - 0.02), (2.80, 3.08), 0.03, 2, 1.2)
    for side in (0, 1):
        with p.at(0, 0, 0, pi * side):
            for s in (-1, 1):
                a, b = sorted((s * 1.77, s * 2.14))
                panel(p, "secondary", a, 0.16, b, 1.10, -d, 0.07, 0.022, 0.012, 1.5)
                panel(p, "primary", a, 1.14, b, 2.56, -d, 0.07, 0.022, 0.012, 1.03)
                studs(p, [((a + b) / 2, 0.24), ((a + b) / 2, 1.02), ((a + b) / 2, 1.22), ((a + b) / 2, 2.48)], -d - 0.022)
                ticks(p, a + 0.04, 0.32, 0.28, 0.10, -d - 0.0235)
                a, b = sorted((s * 1.712, s * 1.728))
                lamp(p, (a, b), (-d - 0.012, -d + 0.01), (0.14, 2.50))
                arrow(p, s * 0.98, 2.94, 0.17, -d - 0.052, up=True)
            p.prism("secondary", octagon(-1.24, 2.80, 1.24, 3.08, 0.08), -d - 0.05, -d + 0.02, "y", 0.014, 1, 1.3)
            lamp(p, (-1.05, 1.05), (-d - 0.012, -d + 0.01), (2.745, 2.785))
            p.socket("sign.header" + (".back" if side else ""), 0, -d - 0.053, 2.94, [1.5, 0.2])
    # The scan line across the head, seen from below and from behind.
    lamp(p, (-1.40, 1.40), (-0.03, 0.03), (2.785, 2.80))
    p.box("metal", (-1.68, 1.68), (-d, d), (0, 0.012), 0.004, shade=STEEL)
    with p.pin("safety"):
        for y in (-d + 0.03, d - 0.08):
            p.plate("primary", -1.66, y, 1.66, y + 0.05, 0.0135, 0, "top")
    p.light(0, 0, 2.6, "cool", 20, 0.5)
    p.use(0, 0, 0, "pass")
    p.solid((-2.2, -0.45, -1.68, 0.45, 3.1), (1.68, -0.45, 2.2, 0.45, 3.1))


BELT = 0.72


def belt(p, x0, x1, w=0.82):
    """Roller belt along X with pale side rails."""
    y = w / 2
    p.box("dark", (x0 + 0.08, x1 - 0.08), (-y + 0.10, y - 0.10), (0, 0.10), 0, skip="d")
    p.box("metal", (x0, x1), (-y + 0.02, y - 0.02), (0.10, BELT - 0.10), 0.012, shade=GRAPHITE * 1.3)
    for s in (-1, 1):
        a, b = sorted((s * y, s * (y - 0.075)))
        p.box("primary", (x0, x1), (a, b), (BELT - 0.16, BELT + 0.035), 0.018, 2)
    for side in (0, 1):
        with p.at((x0 + x1) / 2 * (1), 0, 0, pi * side):
            h = (x1 - x0) / 2
            n = max(1, round(2 * h))
            for i in range(n):
                a, b = -h + 2 * h * i / n + 0.03, -h + 2 * h * (i + 1) / n - 0.03
                panel(p, "primary", a, 0.14, b, BELT - 0.20, -y + 0.02, 0.06, 0.028, 0.012)
                bar_lamp(p, a + 0.14, b - 0.14, 0.24, -y - 0.008, 0.04)
    n = max(2, round((x1 - x0) / 0.105))
    for i in range(n):
        x = x0 + (x1 - x0) * (i + 0.5) / n
        with p.at(x, 0, BELT - 0.035, 0, pi / 2):
            p.lathe("metal", [(0.036, -y + 0.08), (0.036, y - 0.08)], (0, 0), 8, shade=0.75)


@fitting("scan.belt.2", (2, 1, 0.8), "Roller belt for trays, runs along X", "security")
def _(p):
    belt(p, -1, 1)
    p.goods((-0.5, 0, BELT + 0.002, (0.8, 0.5, 0.6)), (0.5, 0, BELT + 0.002, (0.8, 0.5, 0.6)))
    p.use(0, -0.9, 0, "customer")


@fitting("scan.bag", (4, 1.4, 1.7), "Bag scanner: belt, thick pale tunnel with a white inner edge, operator screen at the back", "security")
def _(p):
    belt(p, -2, 2)
    w, h, d = 0.56, 1.42, 0.66
    # Tunnel as a frame around the belt.
    for s in (-1, 1):
        p.prism("primary", [(s * d, 0.06), (s * d, h - 0.14), (s * (d - 0.16), h), (0, h), (0, h - 0.10), (s * (d - 0.22), h - 0.10), (s * (d - 0.22), 0.06)], -0.86, 0.86, "x", 0.03, 2)
    for side in (0, 1):
        with p.at(0, 0, 0, pi * side):
            panel(p, "secondary", -0.78, 0.14, -0.02, 1.16, -d, 0.10, 0.03, 0.016, 1.5, 2)
            panel(p, "secondary", 0.02, 0.14, 0.78, 1.16, -d, 0.10, 0.03, 0.016, 1.5, 2)
            ticks(p, -0.66, 0.24, 0.50, 0.10, -d - 0.0315)
            slashes(p, 0.36, 0.26, 0.16, -d - 0.0315)
            bar_lamp(p, -0.62, 0.62, 1.215, -d - 0.004, 0.05)
            studs(p, [(-0.70, 1.06), (0.70, 1.06), (-0.10, 0.24), (0.10, 0.24)], -d - 0.03)
        with p.at(0, 0, 0, pi / 2 + pi * side):
            # Mouth: dark ring, white inner edge and a curtain.
            p.prism("metal", [(-0.45, 0.76), (0.45, 0.76), (0.45, 1.24), (0.36, 1.32), (-0.36, 1.32), (-0.45, 1.24)], -0.86, -0.80, "y", 0, 1, GRAPHITE * 0.6)
            lamp(p, (-0.42, 0.42), (-0.874, -0.858), (1.265, 1.295))
            for s in (-1, 1):
                a, b = sorted((s * 0.43, s * 0.405))
                lamp(p, (a, b), (-0.874, -0.858), (0.80, 1.24))
            for i in range(7):
                p.box("dark", (-0.385 + i * 0.112, -0.283 + i * 0.112), (-0.882, -0.868), (0.80, 1.24), 0.0, shade=1.6)
    p.box("metal", (-0.80, 0.80), (-0.44, 0.44), (h - 0.005, h + 0.05), 0.02, shade=GRAPHITE * 1.4)
    with p.pin("signal"):
        for x in (-0.6, 0.6):
            p.cylinder("emit_a" if x > 0 else "trim", (x, 0), 0.045, (h + 0.05, h + 0.13), 10, 0.01)
    # Operator screen on an arm at the far side.
    p.tube("metal", fillet([(0.2, 0.40, h), (0.2, 0.52, h + 0.10), (0.2, 0.56, h + 0.22)], 0.05), 0.022, 6)
    with p.at(0.2, 0.60, h + 0.02, pi, -0.15):
        p.prism("secondary", octagon(-0.36, 0, 0.36, 0.42, 0.04), -0.0, 0.05, "y", 0.012, 1, 1.4)
        with p.pin("screen"):
            screen(p, -0.33, 0.03, 0.66, 0.36, -0.002, "map")
    p.light(-1.1, 0, 1.2, "cool", 5, 0.2)
    p.light(1.1, 0, 1.2, "cool", 5, 0.2)
    p.goods((-1.5, 0, BELT + 0.002, (0.8, 0.5, 0.6)), (1.5, 0, BELT + 0.002, (0.8, 0.5, 0.6)))
    p.use(0.2, 1.15, 180, "staff")
    p.use(-1.5, -1.1, 0, "customer")
    p.solid((-2, -0.42, 2, 0.42, 0.76), (-0.86, -0.7, 0.86, 0.7, 1.7))


@fitting("tray.bag", (0.72, 0.5, 0.2), "Grey scanner tray", "security")
def _(p):
    o = cut_rect((-0.33, 0.33), (-0.22, 0.22), 0.06)
    q, i0, i1 = inset(o, -0.025), inset(o, 0.02), inset(o, -0.003)
    p.loft("metal", [(0.0, o), (0.13, q)], 0.008, 1, 0.62, (), "u")
    n = len(o)
    for i in range(n):
        j = (i + 1) % n
        p.face("metal", [(*q[i], 0.13), (*q[j], 0.13), (*i1[j], 0.13), (*i1[i], 0.13)], shade=0.8)
        p.face("metal", [(*i0[j], 0.02), (*i0[i], 0.02), (*i1[i], 0.13), (*i1[j], 0.13)], shade=0.42)
    p.flat("metal", i0, 0, 0, 0.02, "top", 0.36)
    p.goods((0, 0, 0.022, (0.55, 0.35, 0.3)))
    p.solid()


@fitting("post.queue", (0.4, 0.4, 1.0), "Queue post with a belt head; belts run between posts", "security")
def _(p):
    p.lathe("metal", [(0.18, 0), (0.18, 0.02), (0.06, 0.05), (0.032, 0.07), (0.032, 0.90)], (0, 0), 16, shade=0.8)
    p.lathe("secondary", [(0.05, 0.84), (0.055, 0.86), (0.055, 0.95), (0.03, 0.98), (0, 0.98)], (0, 0), 12, shade=1.4)
    with p.pin("safety"):
        p.lathe("primary", [(0.0335, 0.70), (0.0335, 0.76)], (0, 0), 12)


@fitting("belt.queue.2", (2, 0.05, 1.0), "Two metres of queue belt between two posts", "security")
def _(p):
    pts = [(-0.95, 0.915), (-0.5, 0.885), (0, 0.875), (0.5, 0.885), (0.95, 0.915)]
    for (x0, z0), (x1, z1) in zip(pts, pts[1:]):
        for y, order in ((-0.004, 1), (0.004, -1)):
            q = [(x0, y, z0 - 0.045), (x1, y, z1 - 0.045), (x1, y, z1), (x0, y, z0)]
            p.face("accent", q[::order])
    p.solid((-1, -0.03, 1, 0.03, 0.95))


@fitting("gate.slim", (0.35, 1.0, 1.1), "Slim gate post with a green arrow and a card reader; two of them make a lane along Y", "security")
def _(p):
    p.box("dark", (-0.15, 0.15), (-0.46, 0.46), (0, 0.08), 0, skip="d")
    p.prism("primary", [(-0.48, 0.06), (-0.48, 0.92), (-0.38, 1.05), (0.38, 1.05), (0.48, 0.92), (0.48, 0.06)], -0.14, 0.14, "x", 0.03, 2)
    for side in (0, 1):
        with p.at(0, 0, 0, pi * side):
            p.box("metal", (-0.10, 0.10), (-0.492, -0.47), (0.14, 0.90), 0.008, shade=GRAPHITE, skip="b")
            p.plate("dark", -0.08, 0.66, 0.08, 0.86, -0.4935, 0.02)
            arrow(p, 0, 0.76, 0.12, -0.495, up=True)
            with p.pin("safety"):
                p.box("primary", (-0.08, 0.08), (-0.497, -0.49), (0.20, 0.24), 0, skip="b")
        with p.at(0, 0, 0, pi / 2 + pi * side):
            panel(p, "secondary", -0.40, 0.14, 0.40, 0.84, -0.14, 0.06, 0.012, 0.008, 1.5)
            strip(p, "emit_b", (-0.36, -0.14), (0.36, -0.14), 0.90, 0.03, 0.002)
    p.box("metal", (-0.10, 0.10), (-0.34, 0.34), (1.045, 1.06), 0.006, shade=GRAPHITE * 1.2, skip="d")
    p.plate("emit_a", -0.06, -0.30, 0.06, -0.18, 1.0615, 0.01, "top", 0.6)


@fitting("locker.row.2", (2, 0.6, 2.1), "Four tall crew lockers with vents, name slots and a small lamp each", "security")
def _(p):
    p.box("dark", (-0.98, 0.98), (-0.25, 0.29), (0, 0.10), 0, skip="db")
    p.box("metal", (-1.0, 1.0), (-0.27, 0.30), (0.08, 2.0), 0.012, shade=GRAPHITE * 1.2, skip="b")
    for i in range(4):
        x0, x1 = -0.98 + i * 0.49, -0.51 + i * 0.49
        panel(p, "primary" if i % 2 == 0 else "secondary", x0 + 0.008, 0.13, x1 - 0.008, 1.95, -0.27, 0.05, 0.028, 0.014, 1.0 if i % 2 == 0 else 1.6, 2)
        y = -0.2985
        with p.fine():
            for k in range(4):
                p.box("dark", (x0 + 0.10, x1 - 0.10), (y - 0.002, y + 0.01), (1.66 + k * 0.045, 1.68 + k * 0.045), 0, skip="b")
            p.plate("dark", x0 + 0.12, 1.44, x1 - 0.12, 1.54, y - 0.001, 0.01)
        p.box("metal", (x1 - 0.09, x1 - 0.06), (y - 0.025, y), (0.92, 1.14), 0.006, shade=0.7)
        with p.pin("signal"):
            p.box("emit_a", (x1 - 0.09, x1 - 0.06), (y - 0.004, y), (1.19, 1.215), 0, skip="b")
        p.box("accent", (x0 + 0.03, x1 - 0.03), (y - 0.004, y + 0.01), (0.40, 0.46), 0.003, skip="b")
    p.prism("secondary", [(-0.30, 1.98), (-0.30, 2.03), (-0.20, 2.10), (0.30, 2.10), (0.30, 1.98)], -1, 1, "x", 0.012, 1, 1.4)
    bar_lamp(p, -0.80, 0.80, 2.01, -0.30, 0.035)


@fitting("cell.front.3", (3, 0.3, 2.6), "Cell front: thick frame, steel bars, sliding gate and a lock with a red lamp", "security")
def _(p):
    for x0, x1 in ((-1.5, -1.36), (1.36, 1.5), (0.28, 0.40)):
        p.box("primary", (x0, x1), (-0.13, 0.13), (0, 2.45), 0.02, 2, skip="d")
    p.prism("secondary", octagon(-1.5, 2.36, 1.5, 2.60, 0.06), -0.15, 0.15, "y", 0.018, 1, 1.3)
    p.box("metal", (-1.36, 1.36), (-0.09, 0.09), (0, 0.12), 0.012, shade=GRAPHITE * 1.4)
    for i in range(12):
        x = -1.28 + i * 0.133
        p.tube("metal", [(x, 0, 0.12), (x, 0, 2.38)], 0.018, 6, caps=False)
    for i in range(7):
        x = 0.48 + i * 0.133
        p.tube("metal", [(x, -0.03, 0.10), (x, -0.03, 2.36)], 0.018, 6, caps=False)
    for z in (0.95, 1.65):
        p.box("metal", (-1.36, 0.28), (-0.03, 0.03), (z, z + 0.06), 0.006, shade=0.6)
        p.box("metal", (0.42, 1.36), (-0.06, 0.0), (z, z + 0.06), 0.006, shade=0.6)
    p.box("secondary", (0.40, 0.62), (-0.10, 0.02), (1.08, 1.50), 0.02, 2, 1.5)
    with p.pin("signal"):
        p.box("emit_b", (0.45, 0.57), (-0.106, -0.098), (1.38, 1.42), 0, skip="b")
    p.plate("dark", 0.45, 1.14, 0.57, 1.32, -0.1015, 0.01)
    bar_lamp(p, -1.1, 0.0, 2.32, -0.13, 0.045)
    p.socket("sign.plate", 0, -0.153, 2.48, [1.2, 0.16])
    p.solid((-1.5, -0.13, 1.5, 0.13, 2.6))
