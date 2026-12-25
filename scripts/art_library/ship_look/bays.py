"""Drone bays with a lift under double doors (#986): the case of today, opened, with folded builder drones in it.

Z up, the mounting plane is z = 0, X across the ship. The leaves are joints of their own, `hatchL…` and `hatchR…`; each
turns on its outer edge, and the game opens them while a drone leaves or comes home."""

from math import cos, sin, tau

from shapes import Part

#: Half size of one opening, the middles of the openings, floor of the lift, seat of the leaves, and the drones in one lift.
LIFTS = dict(
    md=dict(open=(0.50, 0.66), at=(0,), floor=0.72, seat=1.20, drones=(-0.325, 0.325)),
    lg=dict(open=(0.46, 1.06), at=(-0.8, 0.8), floor=1.16, seat=1.80, drones=(-0.52, 0.52)),
)


def folded(p, x, y, z, sides=6, s=1.0):
    """A builder drone asleep: body, rings swung up beside it, hazard band and its lamp."""
    b = lambda slot, xs, ys, zs, c=0.02, **k: p.box(slot, tuple(x + s * v for v in xs), tuple(y + s * v for v in ys), tuple(z + s * v for v in zs), c, **k)
    b("primary", (-0.20, 0.20), (-0.31, 0.31), (0.06, 0.27), 0.045, skip="d")
    b("hazard", (-0.206, 0.206), (-0.20, 0.20), (0.115, 0.165), 0.0, skip="du")
    b("dark", (-0.055, 0.055), (-0.13, 0.13), (0.265, 0.282), 0.0, skip="d")
    b("emit_a", (-0.032, 0.032), (-0.10, 0.10), (0.28, 0.291), 0.0, skip="d")
    for side in (-1, 1):
        for k in (-0.16, 0.16):
            lo, hi = sorted((side * 0.225, side * 0.285))
            ring = [(k + 0.16 * cos((n + 0.5) * tau / sides), 0.22 + 0.16 * sin((n + 0.5) * tau / sides)) for n in range(sides)]
            p.prism("primary", [(y + s * a, z + s * c) for a, c in ring], x + s * lo, x + s * hi, "x", 0)


def leaf(p, side, tag, x, half, seat):
    """Half of the double door, shut. The hinge is on its outer edge."""
    w, d = half[0], half[1]
    span = lambda a, b: tuple(sorted((x + side * a, x + side * b)))
    p.box(f"secondary~{tag}", span(0.006, w), (-d, d), (seat, seat + 0.05), 0)
    p.box(f"primary~{tag}", span(0.075, w - 0.05), (-d + 0.05, d - 0.05), (seat + 0.045, seat + 0.095), 0.022, skip="d")
    # Teeth in the warning colour where the leaves meet, so that they read from far above.
    n = 2 * round(d / 0.36) + 1
    step = (2 * d - 0.10) / n
    for k in range(n):
        a = -d + 0.05 + k * step
        p.box(f"{'hazard' if k % 2 else 'dark'}~{tag}", span(0.008, 0.070), (a, a + step), (seat + 0.045, seat + 0.085), 0, skip="d")
    p.box(f"emit_a~{tag}", span(w - 0.11, w - 0.08), (-d * 0.55, d * 0.55), (seat + 0.09, seat + 0.104), 0, skip="dlr")


def bay(size, solids):
    p = Part("drone-bay")
    k = LIFTS[size]
    ox, oy = k["open"]
    for name, low, high, faces in solids:
        inside = any(low[0] < x + ox - 0.02 and high[0] > x - ox + 0.02 for x in k["at"]) and low[1] < oy and high[1] > -oy
        # Everything that lies over or in the new openings goes: the old lids and the closed top of the case.
        # So does what the case around the lift now hides.
        reach, foot = (0.7, 0.42) if size == "md" else (1.03, 0.6)
        hidden = max(abs(v) for v in (*low[:2], *high[:2])) < reach and low[2] > foot
        if "~" in name or hidden or (inside and high[2] > k["floor"] + 0.02):
            continue
        p.keep(name, faces)
    top, floor = k["seat"], k["floor"]
    base = 0.55 if size == "md" else 0.80
    for i, x in enumerate(k["at"]):
        rx, ry = (0.915, 0.905) if size == "md" else (0.655, 1.40)
        # Case around the lift: a dark wall inside, the shell outside, a broad rim on top.
        for s in (-1, 1):
            a, b = sorted((x + s * ox, x + s * rx))
            p.box("trim", (a, b), (-ry, ry), (base, top - 0.19), 0, skip="d")
            if size == "lg":  # the smaller one keeps its shoulders of today
                p.box("primary", (a, b), (-ry + 0.02, ry - 0.02), (top - 0.21, top - 0.02), 0.045, skip="d")
            a, b = sorted((s * oy, s * ry))
            p.box("trim", (x - ox, x + ox), (a, b), (base, top - 0.19), 0, skip="dlr")
            p.box("primary", (x - ox, x + ox), (a, b), (top - 0.21, top - 0.02), 0, skip="dlr")
            # Light along the lift, seen only while the doors stand open, and the hinge outside them.
            a, b = sorted((x + s * (ox - 0.012), x + s * ox))
            p.box("emit_a", (a, b), (-oy * 0.86, oy * 0.86), (top - 0.17, top - 0.12), 0, skip="d")
            a, b = sorted((x + s * (ox - 0.004), x + s * (ox + 0.05)))
            for y in (-oy * 0.62, 0, oy * 0.62):
                p.box("metal", (a, b), (y - 0.09, y + 0.09), (top - 0.035, top + 0.045), 0, skip="d")
            # An amber lamp at each end of the rim.
            p.box("emit_b", (x - 0.11, x + 0.11), tuple(sorted((s * (oy + 0.07), s * (oy + 0.13)))), (top - 0.03, top + 0.012), 0, skip="d")
        p.box("dark", (x - ox, x + ox), (-oy, oy), (floor - 0.06, floor), 0, skip="dlrfb")
        for y in k["drones"]:
            folded(p, x, y, floor)
        for s, n in ((-1, "L"), (1, "R")):
            leaf(p, s, f"hatch{n}{i}", x, (ox, oy), top)
    return p
