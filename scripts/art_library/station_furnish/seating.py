"""Seats, benches and tables."""

from math import cos, pi, sin

from forms import GRAPHITE, STEEL, bar_lamp, bolts, cut_rect, fillet, fitting, inset, octagon, panel, ring, slashes, strip, studs


def pad(p, x, y, z, bevel=0.035, shade=1.0, slot="primary"):
    with p.pin("leather"):
        p.box(slot, x, y, z, bevel, 2, shade)


def arm(p, x, front=-0.36, back=0.26, z=0.60):
    """Bent steel arm that comes out of the plinth."""
    p.tube("metal", fillet([(x, back, 0.28), (x, back, z), (x, front, z), (x, front, 0.24)], 0.11, steps=4), 0.026, 8, shade=1.0)


def seats(p, n):
    w = n
    # Pale plinth in blocks on a dark foot, a lamp under the seat edge.
    p.box("dark", (-w / 2 + 0.05, w / 2 - 0.05), (-0.26, 0.34), (0, 0.10), 0, skip="d")
    for i in range(n):
        a = -w / 2 + i
        p.box("primary", (a + 0.008, a + 0.992), (-0.34, 0.40), (0.08, 0.27), 0.025, 2, skip="u")
        bar_lamp(p, a + 0.14, a + 0.86, 0.15, -0.34, 0.045)
        p.box("metal", (a + 0.02, a + 0.98), (-0.36, 0.36), (0.26, 0.30), 0.008, shade=GRAPHITE)
        pad(p, (a + 0.045, a + 0.955), (-0.46, 0.20), (0.295, 0.42), 0.045)
        with p.at(a + 0.5, 0.22, 0.38, 0, -0.20):
            p.box("metal", (-0.44, 0.44), (0.045, 0.075), (0.0, 0.50), 0.01, shade=GRAPHITE * 1.4)
            pad(p, (-0.455, 0.455), (-0.05, 0.06), (0.03, 0.62), 0.045)
            with p.fine():
                pad(p, (-0.36, 0.36), (-0.066, -0.03), (0.36, 0.56), 0.016, 1.5)
        with p.at(a + 0.5, 0.40, 0, pi):
            panel(p, "primary", -0.44, 0.10, 0.44, 0.26, 0.0, 0.04, 0.014, 0.008)
        p.use(a + 0.5, -0.10, 180, "sit")
    for i in range(1, n):
        arm(p, -w / 2 + i)


fitting("seat.row.2", (2, 1, 1.05), "Two padded seats on pale plinths; rows join end to end", "seating")(lambda p: seats(p, 2))
fitting("seat.row.3", (3, 1, 1.05), "Three padded seats on pale plinths", "seating")(lambda p: seats(p, 3))


@fitting("seat.row.end", (0.24, 1, 0.75), "Closes a seat row: arm, plate for the seat code and an amber lamp; the outside looks to -X", "seating")
def _(p):
    p.prism("primary", [(-0.40, 0.04), (-0.40, 0.44), (-0.32, 0.54), (0.32, 0.54), (0.42, 0.44), (0.42, 0.04)], -0.08, 0.10, "x", 0.025, 2)
    p.box("dark", (-0.05, 0.10), (-0.34, 0.36), (0, 0.06), 0, skip="du")
    arm(p, 0.02)
    with p.at(-0.08, 0, 0, -pi / 2):
        panel(p, "primary", -0.33, 0.10, 0.12, 0.46, 0.0, 0.05, 0.016, 0.008)
        bar_lamp(p, 0.225, 0.275, 0.27, 0.0, 0.28)
        p.socket("sign.code", -0.10, -0.018, 0.30, [0.34, 0.16])


@fitting("bench.2", (2, 0.8, 0.5), "Backless bench: quilted pads in the colour of the house between pale ends, lamp below", "seating")
def _(p):
    p.box("dark", (-0.88, 0.88), (-0.22, 0.22), (0, 0.10), 0, skip="d")
    p.box("metal", (-0.86, 0.86), (-0.27, 0.27), (0.09, 0.28), 0.012, shade=GRAPHITE * 1.2)
    for s in (-1, 1):
        p.prism("primary", octagon(-0.37, 0.05, 0.37, 0.415, 0.10), s * 0.906 - 0.076, s * 0.906 + 0.076, "x", 0.032, 2)
        with p.at(s * 0.978, 0, 0, s * pi / 2):
            slashes(p, -0.12, 0.14, 0.11, -0.0015)
    for side in (0, 1):
        with p.at(0, 0, 0, pi * side):
            bar_lamp(p, -0.62, 0.62, 0.185, -0.27, 0.055)
    # From above one sees the pads alone: three rolls in each, and piping along both edges.
    for i in (0, 1):
        a, b = -0.835 + i * 0.885, -0.05 + i * 0.885
        p.box("secondary", (a, b), (-0.36, 0.36), (0.28, 0.38), 0.03, 1, 0.85)
        for k in range(3):
            y = -0.355 + k * 0.24
            p.box("secondary", (a + 0.012, b - 0.012), (y, y + 0.23), (0.33, 0.42), 0.045, 2, 1.35)
        for y in (-0.356, 0.356):
            p.box("accent", (a + 0.01, b - 0.01), (y - 0.014, y + 0.014), (0.315, 0.345), 0.008)
    p.prism("primary", octagon(-0.37, 0.20, 0.37, 0.415, 0.08), -0.045, 0.045, "x", 0.025, 2)
    p.light(0, -0.5, 0.2, "emit_b", 4, 0.3)
    p.use(-0.5, 0, 180, "sit")
    p.use(0.5, 0, 180, "sit")


@fitting("stool.bar", (0.5, 0.5, 0.8), "Bar stool; the pad follows the shop's accent colour", "seating")
def _(p):
    p.lathe("metal", [(0.21, 0.0), (0.21, 0.02), (0.05, 0.055), (0.032, 0.09), (0.032, 0.66)], (0, 0), 16, shade=0.9)
    p.tube("metal", [(0.165 * cos(2 * pi * i / 12), 0.165 * sin(2 * pi * i / 12), 0.28) for i in range(12)], 0.011, 5, True)
    with p.fine():
        for a in (0, 2.1, 4.2):
            p.tube("metal", [(0.03 * cos(a), 0.03 * sin(a), 0.28), (0.165 * cos(a), 0.165 * sin(a), 0.28)], 0.008, 4, caps=False)
    p.lathe("metal", [(0.06, 0.64), (0.185, 0.68), (0.185, 0.70)], (0, 0), 18, shade=0.7)
    p.lathe("accent", [(0.17, 0.695), (0.195, 0.72), (0.195, 0.765), (0.165, 0.795), (0, 0.80)], (0, 0), 18, shade=0.95)
    p.use(0, 0, 0, "sit")


@fitting("chair.cafe", (0.5, 0.5, 0.85), "Moulded chair on steel legs; looks to -Y", "seating")
def _(p):
    for sx in (-1, 1):
        p.tube("metal", fillet([(sx * 0.21, -0.20, 0), (sx * 0.18, -0.15, 0.36), (sx * 0.18, 0.16, 0.36), (sx * 0.21, 0.22, 0)], 0.05, steps=2), 0.013, 6)
    p.cbox("secondary", (-0.22, 0.22), (-0.22, 0.20), (0.36, 0.40), 0.06, 0.02, 2, 1.7)
    with p.at(0, 0.19, 0.43, 0, -0.18):
        p.prism("secondary", octagon(-0.21, 0.02, 0.21, 0.40, 0.08), -0.02, 0.022, "y", 0.016, 2, 1.7)
        # A padded back, a pale stripe over it and a slot to carry the chair by.
        p.prism("accent", octagon(-0.155, 0.075, 0.155, 0.275, 0.05), -0.034, -0.018, "y", 0.010, 1, 1.0)
        p.plate("primary", -0.155, 0.292, 0.155, 0.306, -0.0205, 0)
        for turn in (0, pi):
            with p.at(0, 0.001, 0, turn):
                p.plate("dark", -0.07, 0.335, 0.07, 0.368, -0.0215 if not turn else -0.0225, 0.012)
    for s in (-1, 1):
        p.tube("metal", [(s * 0.13, 0.17, 0.37), (s * 0.13, 0.215, 0.53)], 0.014, 5)
    p.box("accent", (-0.18, 0.18), (-0.18, 0.16), (0.395, 0.425), 0.014, 2)
    p.use(0, -0.02, 180, "sit")


for _w, _d in ((3, 2), (4, 3), (6, 4), (10, 4)):  # the last one lies under a whole row of tables

    def _rug(p, w=_w, d=_d):
        """Flat carpet: a dark field in a paler border with cut corners; people walk over it."""
        o = cut_rect((-w / 2 + 0.05, w / 2 - 0.05), (-d / 2 + 0.05, d / 2 - 0.05), 0.35)
        p.loft("accent", [(0, o), (0.018, o)], 0, 1, 0.5, (), "d")
        for by, z, slot, shade in ((0.10, 0.020, "trim", 0.7), (0.15, 0.022, "secondary", 1.6), (0.42, 0.024, "secondary", 1.15)):
            i = inset(o, by)
            p.face(slot, [(x, y, z) for x, y in i], shade=shade)
        p.solid()

    fitting(f"rug.{_w}", (_w, _d, 0.03), f"Carpet of {_w} x {_d} m for offices and lounges", "seating")(_rug)


@fitting("table.cafe", (1, 1, 0.75), "Square café table with cut corners", "seating")
def _(p):
    p.cylinder("metal", (0, 0), 0.26, (0, 0.03), 18, 0.012, 0.6)
    p.cylinder("metal", (0, 0), 0.04, (0.03, 0.70), 10, 0, 0.8)
    o = cut_rect((-0.44, 0.44), (-0.44, 0.44), 0.12)
    p.loft("metal", [(0.67, inset(o, 0.06)), (0.71, inset(o, 0.03))], 0, 1, GRAPHITE * 1.5, (), "u")
    p.loft("primary", [(0.705, o), (0.75, o)], 0.018, 2)
    p.box("metal", (-0.05, 0.05), (-0.05, 0.05), (0.75, 0.83), 0.01, shade=0.6)
    with p.fine(), p.pin("paper"):
        p.box("primary", (-0.035, 0.035), (-0.035, 0.035), (0.82, 0.845), 0)
    p.socket("top.1", 0, -0.24, 0.75, [0.5, 0.3])
    p.socket("top.2", 0, 0.24, 0.75, [0.5, 0.3])


@fitting("table.long", (3, 1, 0.75), "Long mess table", "seating")
def _(p):
    o = cut_rect((-1.47, 1.47), (-0.44, 0.44), 0.12)
    p.loft("metal", [(0.66, inset(o, 0.07)), (0.71, inset(o, 0.03))], 0, 1, GRAPHITE * 1.5, (), "u")
    p.loft("primary", [(0.705, o), (0.75, o)], 0.018, 2)
    for s in (-1, 1):
        p.prism("secondary", [(-0.32, 0), (0.32, 0), (0.32, 0.06), (0.16, 0.16), (0.16, 0.56), (0.30, 0.68), (-0.30, 0.68), (-0.16, 0.56), (-0.16, 0.16), (-0.32, 0.06)], s * 1.08 - 0.05, s * 1.08 + 0.05, "x", 0.014, 1, 1.5)
    p.box("metal", (-1.05, 1.05), (-0.04, 0.04), (0.30, 0.38), 0.01, shade=0.6)
    for k, x in enumerate((-1.0, 0, 1.0)):
        p.socket(f"top.{k + 1}", x, 0, 0.75, [0.8, 0.7])


@fitting("table.low", (1, 1, 0.42), "Low lounge table: pale top on a dark drawer block, as beside the waiting seats", "seating")
def _(p):
    p.box("dark", (-0.36, 0.36), (-0.36, 0.36), (0, 0.06), 0, skip="d")
    p.box("metal", (-0.42, 0.42), (-0.42, 0.42), (0.05, 0.36), 0.015, shade=GRAPHITE * 1.4)
    for i in range(4):
        with p.at(0, 0, 0, i * pi / 2):
            panel(p, "primary", -0.37, 0.09, 0.37, 0.31, -0.42, 0.04, 0.02, 0.010)
            studs(p, [(-0.31, 0.27), (0.31, 0.27)], -0.44, 0.011)
    p.cbox("primary", (-0.48, 0.48), (-0.48, 0.48), (0.35, 0.42), 0.05, 0.02, 2, 1.04)
    p.socket("top.1", 0, 0, 0.42, [0.8, 0.8])


@fitting("booth.seat", (2, 1, 1.2), "Padded booth bench for two with a high back; rows stand back to back", "seating", "fit:warm")
def _(p):
    p.box("dark", (-0.96, 0.96), (-0.38, 0.42), (0, 0.10), 0, skip="d")
    p.box("secondary", (-0.99, 0.99), (-0.44, 0.44), (0.08, 0.30), 0.02, shade=1.2)
    bar_lamp(p, -0.75, 0.75, 0.17, -0.44, 0.045)
    for i in range(2):
        x0, x1 = -0.975 + i * 0.98, -0.005 + i * 0.98
        p.box("accent", (x0, x1), (-0.49, 0.22), (0.295, 0.42), 0.045, 2)
        for k in range(3):
            a, b = x0 + (x1 - x0) * k / 3 + 0.004, x0 + (x1 - x0) * (k + 1) / 3 - 0.004
            with p.at(0, 0.20, 0.42, 0, -0.10):
                p.box("accent", (a, b), (0, 0.13), (0.02, 0.62), 0.04, 2, 0.9)
        p.use((x0 + x1) / 2, -0.12, 180, "sit")
    p.box("secondary", (-0.99, 0.99), (0.33, 0.49), (0.08, 1.14), 0.02, shade=1.2)
    with p.pin("wood"):
        p.box("primary", (-1.0, 1.0), (0.29, 0.50), (1.13, 1.18), 0.012)
