"""Counters in parts, desks, the guard booth and what stands on them."""

from math import atan2, hypot, pi, radians, sin

from forms import GRAPHITE, STEEL, bar_lamp, bolts, cut_rect, feet, fillet, fitting, handle, inset, panel, rect, ring, screen, slashes, strip, structure, studs, ticks

D, TOP = 0.4, 1.05  # half depth and height of every counter


def end(c=0.34):
    """Plan of a left end: faceted at the front corner. Edges: front, joint, back, side, facet."""
    return [(-0.5 + c, -D), (0.5, -D), (0.5, D), (-0.5, D), (-0.5, -D + c)], "fjbff"


def mirror(plan):
    poly, kinds = plan
    pts = [(-x, y) for x, y in poly][::-1]
    n = len(poly)
    return pts, "".join(kinds[(n - 2 - i) % n] for i in range(n))


def mid(w):
    return rect((-w / 2, w / 2), (-D, D)), "fjbj"


def corner(c=0.34):
    """An outside corner: one run to +X, one run to +Y."""
    return [(-D + c, -D), (0.5, -D), (0.5, D), (D, D), (D, 0.5), (-D, 0.5), (-D, -D + c)], "fjbbjff"


def edges(plan):
    poly, kinds = plan
    n = len(poly)
    return [(poly[i], poly[(i + 1) % n], kinds[i], hypot(poly[(i + 1) % n][0] - poly[i][0], poly[(i + 1) % n][1] - poly[i][1])) for i in range(n)]


def level(plan, front, back, joint=0.0):
    poly, kinds = plan
    return inset(poly, [dict(f=front, b=back, j=joint)[k] for k in kinds])


def joints(plan):
    return tuple(i for i, k in enumerate(plan[1]) if k == "j")


def staff_side(p, plan):
    """Drawers and an open bay behind the counter."""
    for a, b, kind, n in edges(plan):
        if kind != "b" or n < 0.6:
            continue
        with p.edge(a, b):
            m = max(1, round(n))
            for i in range(m):
                x = n * i / m
                w = n / m
                p.box("dark", (x + 0.05, x + w - 0.05), (0.035, 0.05), (0.18, 0.92), 0, skip="b")
                for k in range(3):
                    z = 0.20 + k * 0.24
                    panel(p, "metal", x + 0.07, z, x + w - 0.07, z + 0.22, 0.045, 0.03, 0.02, 0.008, 0.40)
                    handle(p, x + w / 2 - 0.1, x + w / 2 + 0.1, z + 0.16, 0.025)


LEAN, SLOPE = atan2(0.12, 0.64), atan2(0.09, 0.17)


def hero(p, plan, plate="plain"):
    """Pale faceted shell that leans out, dark foot, amber bars on the slope under the top and at the foot."""
    open_ = joints(plan)
    p.loft("dark", [(0, level(plan, 0.16, 0.07)), (0.17, level(plan, 0.16, 0.07))], 0, 1, 1, open_, "du")
    p.loft("primary", [(0.14, level(plan, 0.14, 0.05)), (0.78, level(plan, 0.02, 0.05)), (0.95, level(plan, 0.11, 0.05))], 0.03, 2, 1, open_, "u")
    p.loft("metal", [(0.94, level(plan, 0.13, 0.08)), (0.985, level(plan, 0.13, 0.08))], 0, 1, GRAPHITE, open_, "du")
    p.loft("primary", [(0.97, level(plan, 0.05, 0.0)), (TOP, level(plan, 0.05, 0.0))], 0.022, 2, 1.06, open_)
    for a, b, kind, n in edges(plan):
        if kind != "f" or n < 0.3:
            continue
        with p.edge(a, b):
            m = max(1, round(n))
            for i in range(m):
                x0, x1 = n * i / m, n * (i + 1) / m
                g = 0.10 if n > 0.6 else 0.09
                with p.at(0, 0.02, 0.78, 0, -SLOPE):
                    bar_lamp(p, x0 + g, x1 - g, 0.10, 0.004, 0.045)
                bar_lamp(p, x0 + g, x1 - g, 0.075, 0.155, 0.045)
            with p.at(0, 0.14, 0.14, 0, LEAN):
                if plate == "wide" and n > 1.5:
                    # One wide field for the badge between two facets with slanted ends.
                    p.prism("primary", [(0.42, 0.05), (1.58, 0.05), (1.84, 0.58), (0.16, 0.58)], -0.03, 0.01, "y", 0.014, 1, 1.03, "1")
                    p.prism("primary", [(0.03, 0.05), (0.38, 0.05), (0.13, 0.55), (0.03, 0.55)], -0.022, 0.01, "y", 0.012, 1, 0.86, "1")
                    p.prism("primary", [(1.62, 0.05), (1.97, 0.05), (1.97, 0.55), (1.87, 0.55)], -0.022, 0.01, "y", 0.012, 1, 0.86, "1")
                    slashes(p, 1.22, 0.24, 0.17, -0.0325)
                    studs(p, [(0.27, 0.52), (1.73, 0.52), (0.48, 0.1), (1.52, 0.1)], -0.03)
                    p.socket("badge", 0.78, -0.034, 0.33, [0.34, 0.34], LEAN)
                elif n > 0.6:
                    for i in range(m):
                        x0, x1 = n * i / m, n * (i + 1) / m
                        panel(p, "primary", x0 + 0.035, 0.05, x1 - 0.035, 0.58, 0.004, 0.09, 0.03, 0.014, 1.02)
                        studs(p, [(x0 + 0.12, 0.5), (x1 - 0.12, 0.5), (x0 + 0.12, 0.12), (x1 - 0.12, 0.12)], -0.03)
                else:
                    panel(p, "primary", 0.07, 0.06, n - 0.07, 0.56, 0.004, 0.05, 0.022, 0.012, 0.88)
    staff_side(p, plan)


def till(p, plan):
    """Shop counter: graphite front plates in a dark frame, accent rail, pale top."""
    open_ = joints(plan)
    p.loft("dark", [(0, level(plan, 0.12, 0.07)), (0.13, level(plan, 0.12, 0.07))], 0, 1, 1, open_, "du")
    p.loft("metal", [(0.11, level(plan, 0.09, 0.05)), (0.24, level(plan, 0.05, 0.05)), (0.95, level(plan, 0.05, 0.05))], 0.02, 1, GRAPHITE * 1.25, open_, "u")
    p.loft("primary", [(0.955, level(plan, 0.0, 0.0)), (TOP, level(plan, 0.0, 0.0))], 0.03, 2, 1.04, open_)
    for a, b, kind, n in edges(plan):
        if kind != "f" or n < 0.3:
            continue
        with p.edge(a, b):
            m = max(1, round(n))
            for i in range(m):
                x0, x1 = n * i / m + 0.03, n * (i + 1) / m - 0.03
                panel(p, "secondary", x0, 0.26, x1, 0.80, 0.05, 0.07 if n > 0.6 else 0.03, 0.035, 0.014, 1.5)
                bar_lamp(p, x0 + 0.13, x1 - 0.13, 0.19, 0.055, 0.05)
                studs(p, [(x0 + 0.08, 0.72), (x1 - 0.08, 0.72)], 0.015)
            p.box("accent", (0, n), (0.03, 0.06), (0.835, 0.895), 0.008, skip="blr")
            strip(p, "emit_a", (0, 0), (n, 0), 0.915, 0.025, -0.045)
    staff_side(p, plan)


def bar(p, plan):
    """Bar front: upright planks, a deep pale top with a warm line under it, and a foot rail."""
    open_ = joints(plan)
    p.loft("dark", [(0, level(plan, 0.24, 0.07)), (0.12, level(plan, 0.24, 0.07))], 0, 1, 1, open_, "du")
    p.loft("accent", [(0.10, level(plan, 0.20, 0.05)), (0.97, level(plan, 0.20, 0.05))], 0.02, 1, 0.55, open_, "u")
    p.loft("primary", [(0.965, level(plan, -0.03, 0.0)), (TOP + 0.015, level(plan, -0.03, 0.0))], 0.035, 2, 1, open_)
    for a, b, kind, n in edges(plan):
        if kind != "f" or n < 0.3:
            continue
        with p.edge(a, b):
            m = max(2, round(n * 4))
            for i in range(m):
                x0, x1 = n * i / m + 0.012, n * (i + 1) / m - 0.012
                p.box("trim", (x0, x1), (0.165, 0.205), (0.25, 0.88), 0.012, shade=(1.0, 0.86, 1.1, 0.93)[i % 4], skip="b")
            strip(p, "emit_b", (0, 0.10), (n, 0.10), 0.925, 0.04, 0.0)
            bar_lamp(p, 0.14, n - 0.14, 0.185, 0.20, 0.05)
            if n > 0.6:
                p.tube("metal", [(0, 0.10, 0.20), (n, 0.10, 0.20)], 0.024, 8, caps=False)
                for x in ([0.5] if n < 1.5 else [0.5, 1.5]):
                    p.tube("metal", [(x, 0.10, 0.20), (x, 0.21, 0.20)], 0.014, 5, caps=False)
    staff_side(p, plan)


for name, build, paint, note in (
    ("hero", hero, "faction", "Reception counter"),
    ("till", till, "faction", "Shop counter"),
    ("bar", bar, "fit:warm", "Bar and food counter"),
):

    def _mid(w, name=name, build=build):
        def make(p):
            build(p, mid(w), "wide") if name == "hero" and w == 2 else build(p, mid(w))
            for i in range(w):
                x = i + 0.5 - w / 2
                p.use(x, -0.76, 0, "customer")
                p.use(x, 0.78, 180, "staff")
            p.socket("top.1", 0, 0, TOP, [w - 0.1, 0.7])
            # Goods on show stand at the customer's edge.
            z = TOP + 0.015 * (name == "bar")
            p.goods(*[(i + 0.5 - w / 2, -0.15, z, (0.6, 0.45, 0.4)) for i in range(w)])

        return make

    def _end(right, name=name, build=build):
        def make(p):
            build(p, mirror(end()) if right else end())
            p.socket("top.1", -0.05 if right else 0.05, 0.05, TOP, [0.6, 0.5])

        return make

    fitting(f"{name}.mid.1", (1, 0.8, 1.05), note + ", 1 m part", "counters", paint)(_mid(1))
    fitting(f"{name}.mid.2", (2, 0.8, 1.05), note + ", 2 m part" + (" with a field for the badge" if name == "hero" else ""), "counters", paint)(_mid(2))
    fitting(f"{name}.end.l", (1, 0.8, 1.05), note + ", left end with a 45 degree facet", "counters", paint)(_end(False))
    fitting(f"{name}.end.r", (1, 0.8, 1.05), note + ", right end with a 45 degree facet", "counters", paint)(_end(True))

    def _turn(p, build=build):
        build(p, corner())
        p.solid((-0.4, -0.4, 0.5, 0.4, 1.05), (-0.4, 0.4, 0.4, 0.5, 1.05))

    fitting(f"{name}.turn", (1, 1, 1.05), note + ", outside corner for L and U shapes", "counters", paint)(_turn)


@fitting("bar.case.1", (1, 0.66, 0.46), "Glass food case that stands on a counter; four trays", "counters", "fit:warm")
def _(p):
    z = 0.0
    p.cbox("metal", (-0.46, 0.46), (-0.30, 0.30), (z, z + 0.07), 0.04, 0.012, 1, GRAPHITE * 1.4)
    glass = [(-0.28, z + 0.07), (-0.28, z + 0.24), (-0.10, z + 0.42), (0.28, z + 0.42)]
    for a, b in zip(glass, glass[1:]):
        p.face("glass", [(-0.45, *a), (0.45, *a), (0.45, *b), (-0.45, *b)])
    for x in (-0.455, 0.455):
        p.prism("metal", [(-0.29, z + 0.06), (-0.29, z + 0.25), (-0.10, z + 0.44), (0.29, z + 0.44), (0.29, z + 0.06)], x - 0.012, x + 0.012, "x", 0, 1, GRAPHITE * 1.4)
    p.box("metal", (-0.45, 0.45), (-0.24, 0.26), (z + 0.235, z + 0.25), 0, shade=0.7)
    with p.pin("lamp"):
        p.box("emit_a", (-0.42, 0.42), (-0.12, -0.09), (z + 0.400, z + 0.415), 0)
    p.goods((-0.22, -0.02, z + 0.075, (0.4, 0.14, 0.4)), (0.22, -0.02, z + 0.075, (0.4, 0.14, 0.4)),
            (-0.22, 0.05, z + 0.255, (0.4, 0.12, 0.3)), (0.22, 0.05, z + 0.255, (0.4, 0.12, 0.3)))
    p.light(0, -0.2, z + 0.35, "cool", 3, 0.1)
    p.solid()


# ---- on top ---------------------------------------------------------------------------------------
@fitting("top.monitor", (0.72, 0.54, 0.55), "Desk screen; the picture looks to -Y", "counters")
def _(p):
    p.cbox("metal", (-0.14, 0.14), (-0.10, 0.12), (0, 0.02), 0.03, 0.006, 1, GRAPHITE * 1.5)
    p.box("metal", (-0.03, 0.03), (0.04, 0.07), (0.02, 0.24), 0.006, shade=GRAPHITE * 1.5)
    with p.at(0, 0.0, 0.32, 0, -0.12):
        p.prism("secondary", structure.octagon(-0.35, -0.20, 0.35, 0.21, 0.03), 0.0, 0.045, "y", 0.012, 1)
        with p.pin("screen"):
            screen(p, -0.325, -0.175, 0.65, 0.36, -0.002, "list")
    with p.fine():
        p.cbox("metal", (-0.20, 0.20), (-0.27, -0.14), (0.0, 0.018), 0.015, 0.004, 1, GRAPHITE * 1.2)
        for k in range(3):
            p.plate("metal", -0.185, -0.260 + k * 0.038, 0.185, -0.232 + k * 0.038, 0.0185, 0, "top", 0.55)
    p.solid()


@fitting("top.trays", (0.5, 0.36, 0.32), "Paper trays and three folders", "counters")
def _(p):
    for k in range(3):
        z = 0.01 + k * 0.085
        p.box("metal", (-0.24, 0.10), (-0.16, 0.16), (z, z + 0.012), 0, shade=GRAPHITE * 1.4)
        for x in (-0.24, 0.09):
            p.box("metal", (x, x + 0.012), (-0.16, 0.16), (z, z + 0.075), 0, shade=GRAPHITE * 1.4)
        with p.pin("paper"):
            p.box("primary", (-0.215, 0.075), (-0.15, 0.13), (z + 0.012, z + 0.035 + 0.012 * (k % 2)), 0.003)
    with p.pin("paper"):
        for i, slot in enumerate(("secondary", "trim", "secondary")):
            p.box(slot, (0.125 + i * 0.042, 0.163 + i * 0.042), (-0.12, 0.14), (0, 0.30), 0.004, shade=1 + 0.2 * i)
            with p.fine():
                p.plate("primary", 0.133 + i * 0.042, 0.17, 0.155 + i * 0.042, 0.25, -0.1215, 0)
    p.solid()


@fitting("top.terminal", (0.36, 0.3, 0.28), "Till and card reader; the customer's side looks to -Y", "counters")
def _(p):
    p.prism("secondary", [(-0.14, 0), (0.14, 0), (0.14, 0.05), (0.02, 0.24), (-0.02, 0.24), (-0.14, 0.05)], -0.17, 0.17, "x", 0.014, 1, 1.4)
    with p.at(0, -0.14, 0.05, 0, -atan2(0.12, 0.19)):
        with p.pin("screen"):
            screen(p, -0.15, 0.03, 0.19, 0.17, -0.002, "list")
        p.box("dark", (0.07, 0.15), (-0.014, 0), (0.03, 0.19), 0.006)
        with p.pin("signal"):
            p.box("emit_a", (0.085, 0.135), (-0.018, -0.01), (0.155, 0.175), 0)
    p.solid()


@fitting("top.lamp", (0.3, 0.3, 0.5), "Warm desk lamp", "counters")
def _(p):
    p.cylinder("metal", (0.05, 0.08), 0.075, (0, 0.018), 14, 0.006, GRAPHITE * 1.4)
    with p.pin("wood"):
        p.tube("metal", fillet([(0.05, 0.08, 0.02), (0.05, 0.08, 0.40), (-0.06, -0.02, 0.44)], 0.08), 0.010, 6)
        p.lathe("metal", [(0.085, 0.32), (0.055, 0.42), (0.02, 0.44), (0, 0.44)], (-0.06, -0.02), 14)
        p.lathe("emit_b", [(0, 0.335), (0.074, 0.335)], (-0.06, -0.02), 14, shade=0.9)
    p.light(-0.06, -0.02, 0.28, "warm", 2.5, 0.08)
    p.solid()


# ---- desks ----------------------------------------------------------------------------------------
def desk_top(p, plan, h=0.75):
    poly, kinds = plan
    p.loft("primary", [(h - 0.055, poly), (h, poly)], 0.018, 2, 1.04)
    p.loft("metal", [(h - 0.095, inset(poly, 0.05)), (h - 0.05, inset(poly, 0.05))], 0, 1, GRAPHITE * 1.3, (), "u")


def pedestal(p, x0, x1, y0, y1, h=0.66):
    """Drawer block; the drawers look to +Y."""
    p.box("primary", (x0, x1), (y0, y1), (0.07, h), 0.02, 2, shade=0.92, skip="du")
    p.box("dark", (x0 + 0.03, x1 - 0.03), (y0 + 0.03, y1 - 0.03), (0, 0.08), 0, skip="du")
    with p.at((x0 + x1) / 2, y1, 0, pi):
        w = (x1 - x0) / 2 - 0.03
        for z0, z1 in ((0.10, 0.27), (0.28, 0.45), (0.46, 0.64)):
            panel(p, "metal", -w, z0, w, z1, 0.005, 0.02, 0.016, 0.006, 0.55)
            handle(p, -0.07, 0.07, z1 - 0.06, -0.012)


@fitting("desk.office", (2, 1, 0.75), "Office desk: pale top, dark frame, drawers, amber line on the front; the worker sits at +Y", "counters")
def _(p):
    plan = cut_rect((-0.97, 0.97), (-0.46, 0.46), 0.10)
    desk_top(p, (plan, ""))
    pedestal(p, 0.44, 0.88, -0.38, 0.38)
    p.slab("metal", (-0.90, -0.80), (-0.36, 0.36), (0, 0.68), 0.03, 0.012, 1, GRAPHITE * 1.4, "y")
    panel(p, "primary", -0.78, 0.26, 0.46, 0.64, -0.33, 0.07, 0.03, 0.014, 0.95, 2)
    bar_lamp(p, -0.50, 0.18, 0.55, -0.36, 0.04)
    slashes(p, -0.02, 0.34, 0.10, -0.363)
    p.socket("top.1", -0.30, 0.12, 0.75, [0.8, 0.5])
    p.socket("top.2", 0.62, 0.0, 0.75, [0.5, 0.7])
    p.use(-0.25, 0.95, 180, "sit")


@fitting("desk.staff.l", (2, 2, 0.75), "Corner desk for one official: faceted front, screen side to +Y", "counters")
def _(p):
    poly = [(-0.66, -0.98), (0.96, -0.98), (0.96, -0.20), (-0.18, -0.20), (-0.18, 0.96), (-0.96, 0.96), (-0.96, -0.68)]
    p.loft("primary", [(0.69, poly), (0.75, poly)], 0.018, 2, 1.04)
    p.loft("dark", [(0, inset(poly, 0.16)), (0.12, inset(poly, 0.16))], 0, 1, 1, (), "du")
    p.loft("primary", [(0.10, inset(poly, 0.13)), (0.66, inset(poly, 0.05))], 0.02, 2, 0.95, (), "u")
    p.loft("metal", [(0.65, inset(poly, 0.09)), (0.70, inset(poly, 0.09))], 0, 1, GRAPHITE, (), "du")
    for a, b in ((poly[0], poly[1]), (poly[5], poly[6])):
        n = hypot(b[0] - a[0], b[1] - a[1])
        with p.edge(a, b):
            with p.at(0, 0.13, 0.10, 0, atan2(0.08, 0.56)):
                panel(p, "secondary", 0.10, 0.05, n - 0.10, 0.44, 0.004, 0.08, 0.026, 0.012, 1.7)
                slashes(p, n / 2 - 0.16, 0.16, 0.17, -0.0235)
                bar_lamp(p, 0.22, n - 0.22, 0.505, 0.004, 0.04)
            bar_lamp(p, 0.25, n - 0.25, 0.06, 0.15, 0.04)
            p.box("accent", (0.02, n - 0.02), (-0.003, 0.010), (0.700, 0.722), 0, skip="b")
    # A dark mat let into the top, where the work lies.
    p.loft("secondary", [(0.748, inset(poly, 0.075)), (0.7535, inset(poly, 0.075))], 0, 1, 1.25, (), "d")
    p.socket("top.1", 0.35, -0.60, 0.75, [0.9, 0.5])
    p.socket("top.2", -0.58, 0.45, 0.75, [0.5, 0.8])
    p.use(0.35, 0.35, 180, "sit")
    p.use(0.2, -1.5, 0, "customer")
    p.solid((-0.96, -0.98, 0.96, -0.20, 0.75), (-0.96, -0.20, -0.18, 0.96, 0.75))


def swivel(p, h=0.33):
    for i in range(5):
        with p.at(0, 0, 0, 2 * pi * i / 5 + 0.3):
            p.prism("metal", [(0.03, 0.05), (0.27, 0.045), (0.27, 0.075), (0.03, 0.10)], -0.022, 0.022, "y", 0.006, 1, 0.5)
            with p.fine():
                p.cylinder("dark", (0.27, 0), 0.03, (0, 0.05), 8, 0.008)
    p.cylinder("metal", (0, 0), 0.032, (0.08, h), 8, 0)


@fitting("chair.desk", (0.7, 0.7, 1.05), "Office chair: black padding, steel arms; looks to -Y", "counters")
def _(p):
    swivel(p)
    with p.pin("leather"):
        p.cbox("primary", (-0.27, 0.27), (-0.27, 0.25), (0.32, 0.42), 0.07, 0.03, 2)
        with p.at(0, 0.26, 0.47, 0, -0.14):
            p.prism("primary", structure.octagon(-0.25, 0.0, 0.25, 0.56, 0.08), -0.035, 0.05, "y", 0.03, 2)
            with p.fine():
                p.prism("primary", structure.octagon(-0.17, 0.10, 0.17, 0.46, 0.06), -0.05, -0.02, "y", 0.012, 1, 1.5)
    p.box("metal", (-0.05, 0.05), (0.25, 0.30), (0.34, 0.58), 0.01, shade=0.5)
    for s in (-1, 1):
        p.tube("metal", fillet([(0.26 * s, 0.10, 0.36), (0.31 * s, 0.10, 0.60), (0.31 * s, -0.20, 0.60)], 0.05), 0.016, 6)
    p.use(0, 0, 180, "sit")


@fitting("booth.guard", (3, 2, 2.7), "Guard booth: hero counter below, glass above, open roof so the camera sees the guard", "counters")
def _(p):
    plan = [(-1.1, -0.96), (1.1, -0.96), (1.46, -0.60), (1.46, 0.96), (-1.46, 0.96), (-1.46, -0.60)]
    front = ((0, 1), (1, 2), (2, 3), (4, 5), (5, 0))
    lv = lambda by: inset(plan, by)
    p.loft("dark", [(0, lv(0.08)), (0.16, lv(0.08))], 0, 1, 1, (), "du")
    # Shell as a ring of walls, so the inside stays open.
    for i, j in front:
        a, b = plan[i], plan[j]
        n = hypot(b[0] - a[0], b[1] - a[1])
        with p.edge(a, b):
            p.prism("primary", [(0.05, 0.13), (0.0, 0.80), (0.05, 0.98), (0.18, 0.98), (0.18, 0.13)], 0, n, "x", 0.022, 2, 1, "01")
            with p.at(0, 0.05, 0.13, 0, atan2(0.05, 0.67)):
                panel(p, "secondary", 0.08, 0.08, n - 0.08, 0.60, 0.004, 0.08 if n > 0.7 else 0.04, 0.026, 0.012, 1.4)
                if n > 1.6:
                    p.socket("badge", n / 2, -0.032, 0.34, [0.40, 0.40])
                    slashes(p, n - 0.62, 0.28, 0.13, -0.0235)
            bar_lamp(p, 0.14, n - 0.14, 0.885, 0.028, 0.05)
            bar_lamp(p, 0.14, n - 0.14, 0.075, 0.085, 0.045)
            p.face("glass", [(0.05, 0.10, 1.04), (n - 0.05, 0.10, 1.04), (n - 0.05, 0.10, 2.32), (0.05, 0.10, 2.32)])
            p.box("metal", (-0.02, n + 0.02), (0.06, 0.15), (1.0, 1.05), 0.01, shade=GRAPHITE * 1.5)
            # Header: chamfered, with the lamps under a lip.
            p.prism("secondary", [(-0.04, 2.36), (-0.04, 2.58), (0.05, 2.70), (0.20, 2.70), (0.20, 2.30), (0.02, 2.30)], -0.012, n + 0.012, "x", 0.02, 1)
            bar_lamp(p, 0.16, n - 0.16, 2.47, -0.035, 0.05)
    for x, y in plan[:3] + [(1.40, 0.90), (-1.40, 0.90), plan[5]]:
        p.cylinder("metal", (x * 0.965, y * 0.94), 0.05, (0.9, 2.4), 8, 0.0, GRAPHITE * 1.5)
    p.prism("secondary", [(0.80, 2.30), (0.80, 2.70), (0.96, 2.70), (0.96, 2.30)], -1.46, 1.46, "x", 0.02, 1)
    p.box("metal", (-1.30, 1.30), (-0.80, 0.90), (0.0, 0.03), 0, shade=GRAPHITE * 1.6, skip="d")
    p.slab("primary", (-1.15, 1.15), (-0.76, -0.24), (0.70, 0.76), 0.02, 0.012)
    p.socket("top.1", -0.45, -0.50, 0.76, [0.9, 0.45])
    p.socket("top.2", 0.55, -0.50, 0.76, [0.9, 0.45])
    p.socket("sign.header", 0, -1.02, 2.47, [1.6, 0.2])
    p.light(0, 0, 2.2, "warm", 16, 0.4)
    p.light(0, -1.3, 0.9, "emit_b", 6, 0.3)
    p.use(0, 0.15, 180, "staff")
    p.use(0, -1.6, 0, "customer")
    p.solid((-1.46, -0.96, 1.46, -0.24, 2.7), (-1.46, -0.24, -1.2, 0.96, 2.7), (1.2, -0.24, 1.46, 0.96, 2.7))
