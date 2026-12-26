"""Furniture of small rooms: cabins, washrooms, galleys and lounges of ships, and small quarters of stations (#907).

Drawn at the height of the game, for crew with hips at 0.5 m: seats 0.30, tables 0.58, counters 0.90 m. The outline is
the place a piece takes, so rows join and nothing stands out. Small loose things (mugs, a towel, a pan) are part of
the piece and no items: nobody can take them. scripts/art_library/ship_furniture.py makes the ship models of these."""

from math import cos, pi, sin, tau
from random import Random

from forms import GRAPHITE, STEEL, Vector, cut_rect, fillet, fitting, handle, inset, medmark, octagon, panel, ring, screen, slashes, strip, ticks, wall_case
from green import crown, limb, rosette, soil
from habitat import bowl as pan_of_toilet

BLUE = 1.7  # shade of `secondary` that shows its colour in a dim room


def soft(p, paint, slot, x, y, z, bevel=0.03, shade=1.0, steps=2, skip=""):
    with p.pin(paint):
        p.box(slot, x, y, z, bevel, steps, shade, skip=skip)


def disc(p, slot, x, y, z, r, shade=1.0, n=16):
    p.flat(slot, ring(r, n // 2 if p.lod else n, 0, (x, y)), 0, 0, z, "top", shade)


def mug(p, x, y, z, paint="cargo:red", turn=0.0, h=0.085, r=0.036):
    with p.pin(paint):
        p.lathe("primary", [(r * 0.86, z), (r, z + 0.01), (r, z + h), (r * 0.84, z + h), (r * 0.80, z + h * 0.72)], (x, y), 10, sharp=0.5)
        with p.fine(), p.at(x, y, z, turn):
            p.tube("primary", fillet([(r * 0.9, 0, h * 0.78), (r + 0.030, 0, h * 0.78), (r + 0.030, 0, h * 0.25), (r * 0.9, 0, h * 0.25)], 0.012, steps=1), 0.006, 4)
    with p.pin("wood"):
        disc(p, "secondary", x, y, z + h * 0.74, r * 0.84, 0.6, 10)


def plate(p, x, y, z, r=0.10, food=None):
    with p.pin("paper"):
        p.lathe("primary", [(r * 0.6, z), (r, z + 0.016), (r * 0.94, z + 0.018), (r * 0.62, z + 0.007), (0, z + 0.007)], (x, y), 14, sharp=0.6)
    if food:
        with p.fine(), p.pin(food):
            p.lathe("accent", [(r * 0.48, z + 0.008), (r * 0.40, z + 0.034), (0, z + 0.040)], (x, y), 9, sharp=0.3)


def pan(p, x, y, z, r, turn, h=0.06, paint="cargo:red"):
    """A frying pan or a pot with its handle."""
    with p.pin(paint):
        p.lathe("primary", [(r * 0.86, z), (r, z + 0.014), (r, z + h), (r * 0.93, z + h), (r * 0.88, z + 0.016), (0, z + 0.016)], (x, y), 14, sharp=0.5)
    with p.at(x, y, z, turn):
        p.box("dark", (r * 0.9, r + 0.17), (-0.014, 0.014), (h - 0.03, h - 0.008), 0.006, shade=2)


def pot_plant(p, x, y, z, seed=3, size=1.0, paint="cargo:red"):
    with p.pin(paint):
        p.lathe("primary", [(0.040 * size, z), (0.056 * size, z + 0.08 * size), (0.047 * size, z + 0.08 * size), (0.045 * size, z + 0.066 * size)], (x, y), 9, sharp=0.6)
    with p.pin("leaf"):
        disc(p, "trim", x, y, z + 0.067 * size, 0.046 * size, 0.6, 9)
        rosette(p, seed, ((6, 0.15 * size, 0.030 * size, 0.13 * size, 0.08 * size, "primary", 1.0), (5, 0.09 * size, 0.026 * size, 0.17 * size, 0.03 * size, "accent", 0.9)), (x, y, z + 0.06 * size))


def book(p, x, y, z, w, d, paint, turn=0.0, h=0.028):
    with p.at(x, y, z, turn):
        with p.pin(paint):
            p.box("primary", (-w / 2, w / 2), (-d / 2, d / 2), (0, h), 0.004)
        with p.fine(), p.pin("paper"):
            p.box("primary", (-w / 2 + 0.004, w / 2 + 0.002), (-d / 2 - 0.002, d / 2 + 0.002), (h * 0.22, h * 0.78), 0, skip="l")


def towel(p, x0, x1, y, z0, z1, paint="cargo:blue", slot="primary"):
    """Hangs over a rail at height z1, in front of a face at y (which looks to -Y)."""
    with p.pin(paint):
        p.box(slot, (x0, x1), (y - 0.036, y - 0.008), (z0, z1), 0.010, 2)
        with p.fine():
            for k in (0.12, 0.19):
                p.box("trim", (x0 + 0.002, x1 - 0.002), (y - 0.0385, y - 0.03), (z0 + (z1 - z0) * k, z0 + (z1 - z0) * (k + 0.035)), 0, skip="b")


def back_of(p, w, y, z0, z1):
    """The finished back of a piece that mostly stands at a wall: the pale plate, two ribs and a line of light air."""
    with p.at(0, y, 0, pi):
        p.plate("metal", -w / 2 + 0.05, z0, w / 2 - 0.05, z1, -0.0015, 0.04, shade=0.62, steps=1)
        with p.fine():
            for k in range(3):
                p.plate("dark", -w * 0.22, z1 - 0.10 - k * 0.045, w * 0.22, z1 - 0.082 - k * 0.045, -0.003, 0)
        slashes(p, -w / 2 + 0.10, z0 + 0.06, 0.07, -0.003)


# ---- washing -------------------------------------------------------------------------------------------
@fitting("cabin.shower", (0.8125, 0.8125, 2.0), "Small shower: two pale walls, a glass corner, towel outside, blue line that breathes", "cabin")
def _(p):
    a = 0.40
    p.cbox("primary", (-a, a), (-a, a), (0, 0.11), 0.05, 0.018, 2)
    p.cbox("secondary", (-a + 0.05, a - 0.05), (-a + 0.05, a - 0.05), (0.10, 0.114), 0.05, 0, 1, BLUE, "d")
    with p.fine():
        for k in range(5):
            p.plate("dark", -0.13, -0.065 + k * 0.03, 0.13, -0.051 + k * 0.03, 0.1155, 0, "top")
    for x, y in (((-a, a), (a - 0.055, a)), ((a - 0.055, a), (-a, a - 0.055))):
        p.box("primary", x, y, (0.10, 1.93), 0.012)
    # Blue tiles inside, in three rows with pale joints.
    for k in range(4):
        z0, z1 = 0.17 + k * 0.42, 0.17 + k * 0.42 + 0.40
        for i in range(2):
            u0, u1 = -0.375 + i * 0.36, -0.375 + i * 0.36 + 0.345
            tone = BLUE * (1.0 if (i + k) % 2 else 1.35)
            p.plate("secondary", u0, z0, u1, z1, a - 0.0565, 0.012, shade=tone, steps=1)
            with p.at(0, 0, 0, pi / 2 * 3):
                p.plate("secondary", -u1, z0, -u0, z1, a - 0.0565, 0.012, shade=tone, steps=1)
    p.box("accent", (-a - 0.002, a + 0.002), (a - 0.06, a + 0.002), (1.87, 1.92), 0)
    p.box("accent", (a - 0.06, a + 0.002), (-a - 0.002, a - 0.05), (1.87, 1.92), 0)
    # Glass on the two open sides, a pale frame with the door's edge in the middle.
    for turn in (0, -pi / 2):
        with p.at(0, 0, 0, turn):
            y = -a + 0.02
            if turn == 0:
                p.face("glass", [(-a + 0.03, y, 0.12), (a - 0.06, y, 0.12), (a - 0.06, y, 1.90), (-a + 0.03, y, 1.90)])
            else:
                p.face("glass", [(-a + 0.06, y, 0.12), (a - 0.03, y, 0.12), (a - 0.03, y, 1.90), (-a + 0.06, y, 1.90)])
    p.box("metal", (-a, -a + 0.04), (-a, -a + 0.04), (0.10, 1.95), 0.008)
    p.box("metal", (-a, a), (-a, -a + 0.04), (1.90, 1.95), 0.008)
    p.box("metal", (-a, -a + 0.04), (-a + 0.03, a), (1.90, 1.95), 0.008)
    p.box("metal", (-0.02, 0.0), (-a + 0.004, -a + 0.03), (0.11, 1.91), 0, shade=0.8)
    p.tube("metal", fillet([(0.05, -a + 0.004, 0.90), (0.05, -a - 0.0, 0.90), (0.05, -a - 0.0, 1.20), (0.05, -a + 0.004, 1.20)], 0.01, steps=1), 0.010, 5)
    # Rain head, its light ring, mixer, soap.
    p.tube("metal", fillet([(0.0, a - 0.05, 0.98), (0.0, a - 0.11, 0.98), (0.0, a - 0.11, 1.82), (0.0, 0.03, 1.82)], 0.06), 0.014, 6)
    p.lathe("metal", [(0, 1.765), (0.125, 1.765), (0.135, 1.775), (0.125, 1.795), (0.02, 1.81)], (0.0, 0.03), 16)
    p.lathe("emit_a", [(0.0, 1.762), (0.095, 1.762), (0.095, 1.766)], (0.0, 0.03), 14, shade=0.9)
    p.box("metal", (-0.09, 0.09), (a - 0.105, a - 0.05), (0.93, 0.99), 0.014, 2)
    with p.pin("signal"):
        p.box("trim", (0.055, 0.085), (a - 0.112, a - 0.10), (0.945, 0.975), 0)
    p.box("metal", (a - 0.15, a - 0.055), (-0.10, 0.20), (1.02, 1.035), 0.004, shade=0.9)
    for y, paint, h in ((-0.04, "cargo:red", 0.15), (0.05, "cargo:amber", 0.12), (0.13, "cargo:white", 0.10)):
        with p.pin(paint):
            p.box("primary", (a - 0.125, a - 0.08), (y - 0.022, y + 0.022), (1.035, 1.035 + h), 0.008)
    # The breathing line runs up the back corner.
    with p.breathe("trace.0"):
        p.box("emit_a", (a - 0.085, a - 0.0565), (a - 0.085, a - 0.0565), (0.20, 1.84), 0, shade=1.0)
    # Outside: rail with towels on the side, the back finished.
    with p.at(0, 0, 0, pi / 2):
        p.plate("metal", -0.33, 0.20, 0.33, 1.78, -a - 0.0015, 0.05, shade=0.66, steps=1)
        slashes(p, 0.12, 0.28, 0.08, -a - 0.003)
    with p.at(0, 0, 0, pi):
        p.plate("metal", -0.33, 0.20, 0.33, 1.78, -a - 0.0015, 0.05, shade=0.66, steps=1)
        with p.fine():
            for k in range(3):
                p.plate("dark", -0.18, 1.55 + k * 0.05, 0.18, 1.572 + k * 0.05, -a - 0.003, 0)
    p.light(0, 0, 1.7, "emit_a", 3, 0.2)


@fitting("cabin.toilet", (0.625, 0.6875, 1.0), "Toilet with its cistern box, paper and a green lamp", "cabin")
def _(p):
    b = 0.34
    pan_of_toilet(p, "primary", 1.0, b - 0.16)
    with p.pin("wood"):
        o = cut_rect((-0.175, 0.175), (b - 0.665, b - 0.255), 0.10)
        i = inset(o, 0.065)
        for k in range(8):
            j = (k + 1) % 8
            p.face("primary", [(*o[k], 0.336), (*o[j], 0.336), (*i[j], 0.336), (*i[k], 0.336)], shade=1.05)
            p.face("primary", [(*o[j], 0.336), (*o[k], 0.336), (*o[k], 0.326), (*o[j], 0.326)], shade=0.8)
        # Lid, up against the box.
        with p.at(0, b - 0.215, 0.34, 0, -0.10):
            p.prism("primary", octagon(-0.17, 0, 0.17, 0.36, 0.07), -0.012, 0.012, "y", 0.006, 1, 1.0)
    p.box("primary", (-0.30, 0.30), (b - 0.17, b), (0, 0.80), 0.02, 2)
    p.box("secondary", (-0.305, 0.305), (b - 0.18, b), (0.80, 0.85), 0.012, 2, BLUE)
    p.box("accent", (-0.302, 0.302), (b - 0.173, b + 0.002), (0.735, 0.765), 0)
    p.box("metal", (-0.06, 0.06), (b - 0.182, b - 0.165), (0.62, 0.70), 0.006)
    with p.pin("signal"):
        p.box("emit_a", (0.12, 0.17), (b - 0.174, b - 0.168), (0.65, 0.67), 0, skip="b")
    with p.pin("paper"):
        p.cylinder("primary", (-0.215, b - 0.09), 0.048, (0.85, 0.94), 12, 0.004)
        p.cylinder("primary", (-0.115, b - 0.09), 0.048, (0.85, 0.94), 12, 0.004)
    with p.fine():
        disc(p, "dark", -0.215, b - 0.09, 0.9405, 0.018, 2, 8)
        disc(p, "dark", -0.115, b - 0.09, 0.9405, 0.018, 2, 8)
    pot_plant(p, 0.19, b - 0.09, 0.85, 4, 0.8)
    with p.at(0, b, 0, pi):
        p.plate("metal", -0.25, 0.10, 0.25, 0.70, -0.0015, 0.04, shade=0.62, steps=1)


def tap(p, x, y, z, reach=0.12, high=0.16):
    p.tube("metal", fillet([(x, y, z), (x, y, z + high), (x, y - reach, z + high), (x, y - reach, z + high - 0.05)], 0.045), 0.013, 6)
    p.cylinder("metal", (x, y), 0.026, (z, z + 0.018), 10, 0.004)
    with p.fine():
        for s, slot in ((-1, "accent"), (1, "primary")):
            p.cylinder("metal", (x + s * 0.07, y), 0.018, (z, z + 0.035), 8, 0.004)
            with p.pin("cargo:red" if s < 0 else "cargo:blue"):
                disc(p, "primary", x + s * 0.07, y, z + 0.0355, 0.011, 1, 8)


def sink(p, x0, x1, y0, y1, z, water=False):
    """A steel basin sunk into a top at height z: the walls and the floor inside are drawn, the top has a hole there."""
    o = cut_rect((x0, x1), (y0, y1), 0.05)
    i = inset(o, 0.018)
    low = inset(o, 0.045)
    d = 0.12
    n = len(o)
    for k in range(n):
        j = (k + 1) % n
        p.face("metal", [(*o[k], z + 0.004), (*o[j], z + 0.004), (*i[j], z + 0.004), (*i[k], z + 0.004)], shade=1.2)
        p.face("metal", [(*i[k], z + 0.004), (*i[j], z + 0.004), (*low[j], z - d), (*low[k], z - d)], shade=0.62)
        p.face("metal", [(*o[j], z + 0.004), (*o[k], z + 0.004), (*o[k], z - 0.002), (*o[j], z - 0.002)], shade=1.0)
    p.face("metal", [(*q, z - d) for q in low], shade=0.8)
    if water:
        # Blue on every ship, whatever the colour of its lamps.
        with p.pin("screen"):
            p.face("emit_a", [(*q, z - d * 0.55) for q in inset(o, 0.032)], shade=0.3)
    with p.fine():
        disc(p, "dark", (x0 + x1) / 2, (y0 + y1) / 2, z - d + (0.0 if water else 0.002), 0.022, 1.5, 8)


def top_with_hole(p, slot, x, y, z, hole, shade=1.0, bevel=0.010):
    """A counter top with a rectangular hole: four bars round it."""
    (hx0, hx1), (hy0, hy1) = hole
    p.box(slot, x, (y[0], hy0), z, bevel, 2, shade, skip="b")
    p.box(slot, x, (hy1, y[1]), z, bevel, 1, shade, skip="f")
    p.box(slot, (x[0], hx0), (hy0, hy1), z, 0, 1, shade, skip="fb")
    p.box(slot, (hx1, x[1]), (hy0, hy1), z, 0, 1, shade, skip="fb")


@fitting("cabin.basin", (0.875, 0.5, 1.8), "Wash basin for one: lit mirror, cup with brushes, soap, a towel at the side", "cabin")
def _(p):
    w, f, b = 0.4325, -0.22, 0.24
    p.box("dark", (-w + 0.05, w - 0.05), (f + 0.06, b), (0, 0.10), 0, skip="d")
    p.box("primary", (-w, w), (f + 0.02, b), (0.09, 0.76), 0.014, 2, skip="u")
    p.caps.pop()
    for s in (-1, 1):
        a, c = sorted((s * 0.012, s * (w - 0.02)))
        panel(p, "secondary", a, 0.13, c, 0.70, f + 0.02, 0.04, 0.018, 0.008, BLUE)
        with p.fine():
            p.box("metal", (s * 0.05 - 0.012, s * 0.05 + 0.012), (f - 0.022, f + 0.004), (0.42, 0.58), 0.006)
    hole = ((-0.24, 0.24), (-0.155, 0.095))
    with p.pin("wood"):
        top_with_hole(p, "primary", (-w - 0.004, w + 0.004), (f - 0.02, b), (0.76, 0.81), hole)
    sink(p, *hole[0], *hole[1], 0.81, True)
    tap(p, 0, 0.145, 0.81, 0.12, 0.15)
    # Mirror on its own post, with a white lamp above and a blue one below.
    p.box("primary", (-w, w), (b - 0.065, b), (0.80, 1.78), 0.014, 2)
    p.box("metal", (-0.42, 0.42), (b - 0.078, b - 0.06), (1.02, 1.62), 0.008, shade=0.6)
    p.plate("glass", -0.40, 1.04, 0.40, 1.60, b - 0.0785, 0.03)
    with p.pin("screen"):
        p.plate("trim", -0.40, 1.04, 0.40, 1.60, b - 0.0782, 0.03, shade=2.6)
        p.flat("trim", [(-0.30, 1.04), (-0.18, 1.04), (0.14, 1.60), (0.02, 1.60)], 0, b - 0.079, 0, shade=4.2)
        p.flat("trim", [(-0.13, 1.04), (-0.09, 1.04), (0.23, 1.60), (0.19, 1.60)], 0, b - 0.079, 0, shade=4.2)
    with p.pin("lamp"):
        p.box("emit_a", (-0.34, 0.34), (b - 0.095, b - 0.065), (1.67, 1.71), 0.006, skip="b")
    p.box("accent", (-w - 0.002, w + 0.002), (b - 0.068, b + 0.002), (1.735, 1.76), 0)
    # Cup with two brushes, soap bottle, a small plant.
    mug(p, 0.33, 0.10, 0.81, "cargo:blue", 0.6)
    for dx, tilt, paint in ((-0.012, 0.18, "cargo:red"), (0.012, -0.2, "cargo:amber")):
        with p.fine(), p.at(0.33 + dx, 0.10, 0.83, 0, 0, tilt), p.pin(paint):
            p.box("primary", (-0.005, 0.005), (-0.005, 0.005), (0, 0.15), 0)
            p.box("trim", (-0.006, 0.006), (-0.016, 0.004), (0.12, 0.15), 0)
    with p.pin("cargo:amber"):
        p.lathe("primary", [(0.028, 0.81), (0.03, 0.82), (0.03, 0.91), (0.010, 0.925), (0.010, 0.95), (0, 0.95)], (-0.33, 0.12), 10, sharp=0.5)
    pot_plant(p, -0.355, 0.0, 0.81, 9, 0.7, "cargo:white")
    # A folded towel on the top and one on the rail at the right.
    soft(p, "paper", "primary", (0.25, 0.41), (-0.19, -0.02), (0.81, 0.85), 0.016)
    soft(p, "cargo:red", "primary", (0.255, 0.405), (-0.185, -0.025), (0.85, 0.885), 0.016)
    back_of(p, 0.865, b, 0.16, 1.62)
    p.light(0, -0.1, 1.5, "cool", 4, 0.2)


# ---- galley ----------------------------------------------------------------------------------------------
def carcass(p, w, doors, shade=BLUE, b=0.31, f=-0.26, hole=False):
    """Base of a kitchen unit, 0.90 m high with its wooden top; the top itself is drawn by the piece."""
    p.box("dark", (-w / 2 + 0.03, w / 2 - 0.03), (f + 0.06, b - 0.01), (0, 0.10), 0, skip="d")
    p.box("primary", (-w / 2, w / 2), (f, b), (0.09, 0.855), 0.008, skip="u")
    if hole:  # a sink hangs in it: no plate over the open top
        p.caps.pop()
    n = len(doors)
    for i, kind in enumerate(doors):
        a = -w / 2 + 0.012 + i * (w - 0.024) / n
        c = a + (w - 0.024) / n - 0.010
        if kind == "door":
            panel(p, "secondary", a, 0.13, c, 0.83, f, 0.04, 0.02, 0.010, shade)
            handle(p, a + 0.12, c - 0.12, 0.775, f - 0.02)
        elif kind == "drawers":
            for z0, z1 in ((0.13, 0.42), (0.435, 0.63), (0.645, 0.83)):
                panel(p, "secondary", a, z0, c, z1, f, 0.03, 0.02, 0.010, shade)
                handle(p, a + 0.12, c - 0.12, z1 - 0.06, f - 0.02)


def splash(p, w, b=0.31):
    """Low back board with the rail for tools and a warm lamp under its cap."""
    p.box("primary", (-w / 2, w / 2), (b - 0.05, b), (0.89, 1.16), 0.008)
    p.plate("secondary", -w / 2 + 0.02, 0.92, w / 2 - 0.02, 1.10, b - 0.0515, 0.02, shade=BLUE * 1.25, steps=1)
    p.box("accent", (-w / 2, w / 2), (b - 0.062, b + 0.002), (1.135, 1.17), 0.006)
    p.box("emit_b", (-w / 2 + 0.05, w / 2 - 0.05), (b - 0.060, b - 0.05), (1.118, 1.133), 0, skip="b")


def wooden_top(p, w, b=0.31, f=-0.30, hole=None):
    with p.pin("wood"):
        if hole:
            top_with_hole(p, "primary", (-w / 2, w / 2), (f, b), (0.855, 0.90), hole, 1.05)
        else:
            p.box("primary", (-w / 2, w / 2), (f, b), (0.855, 0.90), 0.010, 2, 1.05)


def hob(p, x, y, z, r, lit):
    with p.at(x, y, z):
        p.lathe("dark", [(r * 1.25, 0.0), (r * 1.25, 0.006), (0, 0.006)], (0, 0), 16, shade=3, sharp=0.9)
        for k, (q, t) in enumerate(((1.0, 0.14), (0.62, 0.16))):
            o, i = ring(r * q, 16, 0), ring(r * (q - t), 16, 0)
            for a in range(16):
                b = (a + 1) % 16
                p.face("emit_b" if lit else "metal", [(*o[a], 0.0075), (*o[b], 0.0075), (*i[b], 0.0075), (*i[a], 0.0075)], shade=1.0 if lit else 0.5)


@fitting("cabin.stove", (1.0, 0.625, 1.2), "Galley stove: a glowing plate under a pot, a pan, oven with a lit window", "cabin")
def _(p):
    b = 0.31
    carcass(p, 1.0, ("oven", "drawers"))
    wooden_top(p, 1.0)
    splash(p, 1.0)
    # Oven at the left.
    panel(p, "metal", -0.488, 0.13, -0.012, 0.83, -0.26, 0.04, 0.02, 0.010, 0.75)
    p.plate("dark", -0.43, 0.24, -0.07, 0.62, -0.2815, 0.03, shade=1.5)
    p.plate("emit_b", -0.40, 0.27, -0.10, 0.36, -0.283, 0.015, shade=0.4)
    p.plate("emit_b", -0.40, 0.375, -0.10, 0.39, -0.283, 0, shade=0.2)
    handle(p, -0.40, -0.10, 0.70, -0.28)
    with p.fine():
        for x in (-0.38, -0.30, -0.22):
            p.cylinder_front("primary", x, 0.775, 0.022, -0.28, 0.016, 10)
        with p.pin("screen"):
            p.plate("emit_a", -0.16, 0.755, -0.06, 0.795, -0.2815, 0, shade=0.5)
    # Glass hob with four plates; two are on.
    p.cbox("dark", (-0.46, 0.14), (-0.24, 0.20), (0.90, 0.908), 0.03, 0, 1, 1.6, "d")
    for x, y, r, lit in ((-0.31, 0.07, 0.085, 1), (0.0, 0.08, 0.07, 0), (-0.32, -0.135, 0.065, 0), (-0.02, -0.12, 0.085, 1)):
        hob(p, x, y, 0.908, r, lit)
    # A pot over the first plate, a pan beside the second.
    with p.pin("cargo:red"):
        p.lathe("primary", [(0.066, 0.922), (0.076, 0.93), (0.076, 1.03), (0.070, 1.03), (0.070, 0.955)], (-0.31, 0.07), 14, sharp=0.6)
        for s in (-1, 1):
            p.box("primary", (-0.31 + s * 0.088 - 0.016, -0.31 + s * 0.088 + 0.016), (0.05, 0.09), (0.995, 1.008), 0.004)
    with p.pin("cargo:amber"):
        disc(p, "primary", -0.31, 0.07, 1.012, 0.071, 1.2, 12)
        with p.fine():
            for k in range(4):
                a = tau * k / 4 + 0.4
                p.lathe("primary", [(0.014, 1.012), (0.010, 1.022), (0, 1.025)], (-0.31 + 0.036 * cos(a), 0.07 + 0.036 * sin(a)), 6, shade=1.6, sharp=0.3)
    pan(p, 0.0, 0.08, 0.918, 0.082, -0.5, 0.04, "cargo:dark")
    # On the wood: board with a knife and bread, a jar with spoons.
    with p.pin("wood"):
        p.box("trim", (0.19, 0.44), (-0.22, -0.03), (0.90, 0.918), 0.006, shade=1.5)
        p.box("accent", (0.23, 0.35), (-0.17, -0.08), (0.918, 0.975), 0.024, 2)
    with p.fine():
        p.box("metal", (0.375, 0.395), (-0.20, -0.09), (0.918, 0.924), 0, shade=1.5)
        p.box("dark", (0.372, 0.398), (-0.09, -0.045), (0.918, 0.932), 0.004)
    with p.pin("cargo:blue"):
        p.lathe("primary", [(0.038, 0.90), (0.044, 0.91), (0.044, 1.01), (0.037, 1.01), (0.036, 0.97)], (0.36, 0.13), 10, sharp=0.6)
    with p.fine(), p.pin("wood"):
        for dx, dy, t in ((-0.012, 0, 0.16), (0.012, 0.008, -0.15), (0, -0.012, 0.02)):
            with p.at(0.36 + dx, 0.13 + dy, 0.95, 0, 0.1, t):
                p.box("accent", (-0.006, 0.006), (-0.004, 0.004), (0, 0.15), 0)
                p.box("accent", (-0.016, 0.016), (-0.005, 0.005), (0.135, 0.18), 0.004)
    back_of(p, 1.0, b, 0.16, 0.80)
    p.light(-0.1, -0.1, 1.1, "warm", 4, 0.2)
    p.use(0, -0.7, 0, "staff")


@fitting("cabin.sink", (1.0, 0.625, 1.2), "Galley sink with water, a dish rack, mugs on hooks", "cabin")
def _(p):
    b = 0.31
    hole = ((-0.42, -0.02), (-0.20, 0.13))
    carcass(p, 1.0, ("door", "door"), hole=True)
    wooden_top(p, 1.0, hole=hole)
    splash(p, 1.0)
    sink(p, *hole[0], *hole[1], 0.90, True)
    tap(p, -0.22, 0.185, 0.90, 0.14, 0.19)
    # Rack with plates standing in it.
    p.box("metal", (0.08, 0.40), (-0.16, 0.14), (0.90, 0.912), 0.004, shade=0.8)
    for y in (-0.155, 0.135):
        p.tube("metal", fillet([(0.085, y, 0.91), (0.085, y, 0.975), (0.395, y, 0.975), (0.395, y, 0.91)], 0.02, steps=1), 0.007, 4)
    for k in range(4):
        x = 0.125 + k * 0.045
        with p.at(x, -0.01, 0.995, 0, 0, pi / 2 - 0.14), p.pin("paper" if k % 2 else "cargo:blue"):
            p.lathe("primary", [(0, -0.006), (0.085, -0.004), (0.088, 0.004), (0.06, 0.008), (0, 0.008)], (0, 0), 14, sharp=0.6)
    mug(p, 0.345, -0.09, 0.912, "cargo:amber", 0.4)
    mug(p, 0.345, 0.04, 0.912, "cargo:red", -0.5)
    # Two mugs on the rail of the back board and a cloth over the front edge.
    p.tube("metal", [(-0.44, b - 0.075, 1.075), (0.44, b - 0.075, 1.075)], 0.007, 5)
    soft(p, "cargo:red", "primary", (-0.40, -0.24), (-0.312, -0.296), (0.70, 0.905), 0.006)
    soft(p, "cargo:red", "primary", (-0.40, -0.24), (-0.306, -0.235), (0.898, 0.910), 0.004)
    with p.pin("cargo:amber"):
        p.lathe("primary", [(0.024, 0.90), (0.027, 0.91), (0.027, 0.985), (0.009, 1.0), (0.009, 1.02), (0, 1.02)], (-0.455, 0.19), 9, sharp=0.5)
    pot_plant(p, 0.41, 0.17, 0.90, 5, 0.55, "cargo:white")
    back_of(p, 1.0, b, 0.16, 0.80)
    p.light(0, -0.1, 1.1, "warm", 4, 0.2)
    p.use(-0.2, -0.7, 0, "staff")


@fitting("cabin.galley", (1.0, 0.625, 1.2), "Whole galley in one metre: sink, two plates with a pot, a cold drawer", "cabin")
def _(p):
    b = 0.31
    hole = ((-0.43, -0.13), (-0.19, 0.12))
    carcass(p, 1.0, ("door", "cold"), hole=True)
    wooden_top(p, 1.0, hole=hole)
    splash(p, 1.0)
    panel(p, "primary", 0.006, 0.13, 0.478, 0.83, -0.26, 0.04, 0.022, 0.012, 1.05)
    p.box("accent", (0.01, 0.474), (-0.286, -0.27), (0.60, 0.625), 0, skip="b")
    handle(p, 0.12, 0.36, 0.765, -0.282)
    with p.pin("screen"):
        screen(p, 0.16, 0.655, 0.16, 0.06, -0.2835, "list")
    sink(p, *hole[0], *hole[1], 0.90, True)
    tap(p, -0.28, 0.175, 0.90, 0.13, 0.18)
    p.cbox("dark", (-0.05, 0.27), (-0.24, 0.20), (0.90, 0.908), 0.03, 0, 1, 1.6, "d")
    hob(p, 0.11, 0.085, 0.908, 0.08, 1)
    hob(p, 0.11, -0.125, 0.908, 0.07, 0)
    with p.pin("cargo:red"):
        p.lathe("primary", [(0.062, 0.922), (0.072, 0.93), (0.072, 1.01), (0.066, 1.01), (0.066, 0.95)], (0.11, 0.085), 14, sharp=0.6)
    with p.pin("cargo:amber"):
        disc(p, "primary", 0.11, 0.085, 0.995, 0.067, 1.2, 12)
    pan(p, 0.11, -0.125, 0.918, 0.075, 0.2, 0.035, "cargo:dark")
    mug(p, 0.36, 0.14, 0.90, "cargo:blue", 0.4)
    mug(p, 0.44, 0.06, 0.90, "cargo:amber", 1.4)
    plate(p, 0.385, -0.13, 0.90, 0.075)
    plate(p, 0.385, -0.13, 0.912, 0.075)
    pot_plant(p, -0.42, 0.175, 0.90, 5, 0.5, "cargo:white")
    back_of(p, 1.0, b, 0.16, 0.80)
    p.light(0, -0.1, 1.1, "warm", 4, 0.2)
    p.use(0, -0.7, 0, "staff")


@fitting("cabin.worktop", (0.5, 0.625, 1.25), "Half a metre of worktop with a kettle, fruit and drawers", "cabin")
def _(p):
    carcass(p, 0.5, ("drawers",))
    wooden_top(p, 0.5)
    splash(p, 0.5)
    # Kettle.
    with p.pin("cargo:red"):
        p.lathe("primary", [(0.066, 0.906), (0.072, 0.918), (0.056, 1.03), (0.02, 1.05), (0, 1.052)], (-0.10, 0.09), 14, sharp=0.4)
        with p.at(-0.10, 0.09, 0, -0.8):
            p.prism("primary", [(0.055, 0.98), (0.115, 1.035), (0.10, 1.045), (0.045, 1.015)], -0.012, 0.012, "y", 0.003)
    p.lathe("dark", [(0.074, 0.90), (0.074, 0.908), (0, 0.908)], (-0.10, 0.09), 14, shade=2)
    with p.at(-0.10, 0.09, 0, -0.8):
        p.tube("dark", fillet([(-0.052, 0, 1.03), (-0.125, 0, 1.03), (-0.125, 0, 0.94), (-0.066, 0, 0.94)], 0.03, steps=2), 0.010, 5, shade=2)
    # Fruit bowl: plain round fruit.
    with p.pin("paper"):
        p.lathe("primary", [(0.045, 0.90), (0.05, 0.91), (0.105, 0.955), (0.098, 0.955), (0.05, 0.922), (0, 0.922)], (0.10, -0.11), 14, sharp=0.6)
    r = Random(4)
    for i, (dx, dy, dz, paint, slot) in enumerate(((-0.04, -0.02, 0, "pack:a", "primary"), (0.04, -0.028, 0, "pack:a", "accent"), (0.0, 0.045, 0, "pack:b", "primary"), (0.0, 0.0, 0.04, "leaf", "accent"))):
        with p.pin(paint):
            p.lathe(slot, [(0, 0.925 + dz), (0.022, 0.93 + dz), (0.034, 0.952 + dz), (0.022, 0.976 + dz), (0, 0.98 + dz)], (0.10 + dx, -0.11 + dy), 8, sharp=0.2)
    mug(p, 0.17, 0.11, 0.90, "cargo:white", 0.5)
    back_of(p, 0.5, 0.31, 0.16, 0.80)
    p.use(0, -0.7, 0, "staff")


@fitting("cabin.counter", (1.5, 0.625, 1.15), "Breakfast bar: drawers for the cook, blue panels and a foot rail for whoever sits behind it on stools", "cabin")
def _(p):
    b = 0.24
    carcass(p, 1.5, ("drawers", "door", "door"), b=b)
    wooden_top(p, 1.5)
    # The side of the guests: panels, a warm line under the top, a rail for the feet.
    with p.at(0, 0, 0, pi):
        for k in (-1, 0, 1):
            panel(p, "secondary", k * 0.49 - 0.225, 0.13, k * 0.49 + 0.225, 0.76, -b, 0.04, 0.014, 0.008, BLUE)
        strip(p, "emit_b", (-0.70, -b - 0.002), (0.70, -b - 0.002), 0.80, 0.018)
        p.tube("metal", [(-0.68, -b - 0.05, 0.20), (0.68, -b - 0.05, 0.20)], 0.012, 6, shade=1.1)
        for x in (-0.60, 0, 0.60):
            p.box("metal", (x - 0.012, x + 0.012), (-b - 0.05, -b), (0.19, 0.21), 0)
    # Coffee machine at one end, its cups on top.
    p.box("primary", (-0.70, -0.44), (-0.12, 0.16), (0.90, 1.12), 0.018, 2)
    p.plate("dark", -0.67, 0.93, -0.47, 1.03, -0.1215, 0.015, shade=1.5, steps=1)
    p.box("accent", (-0.70, -0.44), (-0.135, -0.118), (1.05, 1.10), 0.004)
    p.box("metal", (-0.59, -0.55), (-0.15, -0.12), (1.02, 1.05), 0.004)
    p.box("emit_a", (-0.50, -0.47), (-0.139, -0.134), (1.065, 1.085), 0, skip="b")
    mug(p, -0.57, -0.17, 0.90, "cargo:white", 1.2, 0.07)
    for k, paint in enumerate(("cargo:red", "cargo:blue", "cargo:amber")):
        mug(p, -0.64 + k * 0.075, 0.06, 1.12, paint, 0.6 + k, 0.025, 0.032)
    # Bread on a board with its knife.
    with p.at(-0.12, -0.08, 0, 0.12):
        with p.pin("wood"):
            p.box("secondary", (-0.17, 0.17), (-0.10, 0.10), (0.90, 0.918), 0.006, shade=1.3)
        with p.pin("cargo:amber"):
            p.box("primary", (-0.13, 0.05), (-0.05, 0.05), (0.915, 0.985), 0.028, 3, 0.62)
            for x in (0.075, 0.105):
                p.box("primary", (x - 0.008, x + 0.008), (-0.048, 0.048), (0.916, 0.975), 0.006, 1, 0.8)
        p.box("metal", (-0.10, 0.06), (-0.082, -0.068), (0.918, 0.922), 0)
        p.box("dark", (0.06, 0.13), (-0.084, -0.066), (0.918, 0.93), 0.003)
    # Two breakfasts for the stools, a plant between them.
    for x, food, cup in ((-0.28, "pack:b", "cargo:blue"), (0.45, "pack:a", "cargo:red")):
        plate(p, x, 0.17, 0.90, 0.085, food)
        mug(p, x + 0.15, 0.20, 0.90, cup, 2.4, 0.075)
    pot_plant(p, 0.28, -0.04, 0.90, 6, 0.85, "cargo:white")
    p.light(0, 0.5, 0.7, "warm", 3, 0.2)
    p.use(0, -0.7, 0, "staff")


@fitting("cabin.workbench", (1.0, 0.625, 1.7), "Workbench for one metre of wall: vice, lamp on an arm, tools on the wall, a motor taken apart whose core breathes", "cabin")
def _(p):
    w, f, b = 0.5, -0.29, 0.31
    # Steel frame, three drawers at the left, a tool box and a coil of cable on the shelf at the right.
    p.box("dark", (-w + 0.03, w - 0.03), (f + 0.07, b - 0.01), (0, 0.08), 0, skip="d")
    p.box("primary", (-w, -0.02), (f + 0.02, b), (0.07, 0.83), 0.010, skip="u")
    for z0, z1 in ((0.11, 0.38), (0.395, 0.60), (0.615, 0.805)):
        panel(p, "secondary", -w + 0.012, z0, -0.03, z1, f + 0.02, 0.03, 0.02, 0.010, BLUE)
        handle(p, -0.36, -0.16, z1 - 0.055, f)
    p.box("primary", (w - 0.06, w), (f + 0.02, b), (0.0, 0.83), 0.010)
    p.box("primary", (-0.03, w - 0.05), (b - 0.03, b), (0.07, 0.83), 0.006)
    p.box("metal", (-0.03, w - 0.05), (f + 0.03, b - 0.02), (0.20, 0.225), 0.004, shade=0.8)
    with p.pin("cargo:red"):
        p.box("primary", (0.05, 0.38), (-0.20, 0.02), (0.225, 0.37), 0.012, 2)
        p.box("primary", (0.05, 0.38), (-0.20, 0.02), (0.376, 0.42), 0.012, 2, 1.15)
    with p.fine():
        for x in (0.12, 0.31):
            p.box("metal", (x - 0.018, x + 0.018), (-0.212, -0.198), (0.345, 0.40), 0.003, shade=1.3)
        p.tube("metal", fillet([(0.14, -0.09, 0.42), (0.14, -0.09, 0.47), (0.29, -0.09, 0.47), (0.29, -0.09, 0.42)], 0.02, steps=1), 0.009, 5)
    with p.pin("cargo:amber"):
        for k in range(3):
            p.lathe("primary", [(0.055, 0.225 + k * 0.03), (0.092, 0.225 + k * 0.03), (0.098, 0.24 + k * 0.03), (0.092, 0.255 + k * 0.03), (0.055, 0.255 + k * 0.03)], (0.22, 0.15), 12, sharp=0.3)
    # Thick wooden top with a steel edge.
    with p.pin("wood"):
        p.box("primary", (-w, w), (f - 0.005, b), (0.83, 0.90), 0.010, 2, 1.05)
    p.box("metal", (-w, w), (f - 0.02, f - 0.004), (0.835, 0.895), 0.004, shade=0.9)
    # Tool wall with a white lamp under its cap.
    p.box("primary", (-w, w), (b - 0.05, b), (0.89, 1.68), 0.010, 2)
    p.plate("secondary", -w + 0.03, 0.94, w - 0.03, 1.58, b - 0.0515, 0.02, shade=BLUE * 1.25, steps=1)
    p.box("accent", (-w - 0.002, w + 0.002), (b - 0.11, b + 0.002), (1.63, 1.67), 0.006)
    with p.pin("lamp"):
        p.box("emit_a", (-w + 0.06, w - 0.06), (b - 0.10, b - 0.065), (1.618, 1.632), 0, skip="b")
    y = b - 0.055
    # Four spanners from long to short, three screwdrivers, a hammer.
    for i in range(4):
        x, long = -0.42 + i * 0.075, 0.30 - i * 0.045
        p.box("metal", (x - 0.012, x + 0.012), (y - 0.014, y), (1.52 - long, 1.52), 0, shade=1.5)
        p.flat("metal", ring(0.029, 8, 0, (x, 1.52)), 0, y - 0.016, shade=1.7)
        p.flat("metal", ring(0.022, 8, 0, (x, 1.52 - long)), 0, y - 0.016, shade=1.7)
    for i, paint in enumerate(("cargo:red", "cargo:amber", "cargo:red")):
        x = -0.10 + i * 0.07
        with p.pin(paint):
            p.box("primary", (x - 0.016, x + 0.016), (y - 0.030, y), (1.42, 1.53), 0.004)
        p.box("metal", (x - 0.005, x + 0.005), (y - 0.018, y - 0.008), (1.26, 1.42), 0, shade=1.5)
    with p.pin("wood"):
        p.box("primary", (0.155, 0.18), (y - 0.026, y - 0.004), (1.22, 1.50), 0.004, shade=1.3)
    p.box("metal", (0.115, 0.225), (y - 0.040, y), (1.49, 1.54), 0.006, shade=0.9)
    # Bins with small parts at the right.
    for i in range(2):
        for j in range(2):
            x0, z0 = 0.26 + i * 0.105, 1.24 + j * 0.15
            with p.pin(("cargo:amber", "cargo:blue")[(i + j) % 2]):
                p.prism("primary", [(y - 0.085, z0), (y - 0.095, z0 + 0.05), (y, z0 + 0.11), (y, z0)], x0, x0 + 0.095, "x", 0)
    ticks(p, -0.46, 0.955, 0.92, 0.045, b - 0.053)
    # Vice at the left front corner.
    p.box("metal", (-0.44, -0.28), (-0.22, -0.06), (0.90, 0.945), 0.010, shade=0.7)
    p.box("metal", (-0.43, -0.29), (-0.17, -0.11), (0.945, 1.03), 0.010, 2, 0.9)
    p.box("metal", (-0.43, -0.29), (-0.275, -0.225), (0.955, 1.03), 0.010, 2, 0.9)
    p.box("metal", (-0.38, -0.34), (-0.30, -0.12), (0.955, 0.99), 0.004, shade=1.2)
    p.tube("metal", [(-0.41, -0.306, 0.972), (-0.31, -0.306, 0.972)], 0.007, 6, shade=1.4)
    # A motor on a blue mat: housing off, windings and a core that breathes.
    with p.pin("cargo:blue"):
        p.cbox("primary", (-0.18, 0.24), (-0.245, 0.03), (0.90, 0.907), 0.025, 0, 1, 0.8, "d")
    p.lathe("metal", [(0.082, 0.907), (0.088, 0.915), (0.088, 0.955), (0.074, 0.965), (0.052, 0.965)], (-0.07, -0.10), 16, shade=1.1, sharp=0.6)
    with p.pin("cargo:amber"):
        for k in range(8):
            with p.at(-0.07, -0.10, 0, tau * k / 8):
                p.box("primary", (0.044, 0.070), (-0.013, 0.013), (0.95, 0.985), 0.004, shade=1.1)
    with p.breathe("core.1"):
        p.lathe("emit_a", [(0.034, 0.93), (0.034, 1.0), (0.022, 1.015), (0, 1.018)], (-0.07, -0.10), 12, shade=1.0, sharp=0.4)
    with p.pin("cargo:red"):
        p.lathe("primary", [(0.086, 0.907), (0.090, 0.915), (0.086, 0.965), (0.05, 0.99), (0.03, 0.99)], (0.135, -0.14), 16, sharp=0.5)
    with p.fine():
        for k, (x, q) in enumerate(((0.05, -0.03), (0.08, 0.0), (0.11, -0.035), (0.15, -0.02))):
            p.cylinder("metal", (x, q), 0.010, (0.907, 0.917), 6, 0, 1.6)
        with p.at(-0.07, -0.215, 0.907, 0.35):
            p.box("metal", (-0.07, 0.07), (-0.006, 0.006), (0, 0.007), 0, shade=1.6)
    # Lamp on a bent arm, over the motor.
    p.cylinder("dark", (0.40, 0.15), 0.05, (0.90, 0.92), 12, 0.004, 2)
    p.tube("accent", fillet([(0.40, 0.15, 0.92), (0.42, 0.17, 1.12), (0.27, 0.02, 1.19)], 0.03, steps=2), 0.010, 6)
    p.lathe("accent", [(0.018, 1.21), (0.03, 1.20), (0.062, 1.145), (0.056, 1.143), (0.02, 1.175)], (0.25, 0.0), 14, sharp=0.5)
    with p.pin("lamp"):
        p.lathe("emit_a", [(0.0, 1.152), (0.045, 1.152), (0.045, 1.158)], (0.25, 0.0), 12)
    mug(p, 0.43, -0.20, 0.90, "cargo:white", 0.7)
    back_of(p, 1.0, b, 0.16, 1.50)
    p.light(0.1, -0.1, 1.3, "cool", 4, 0.25)
    p.use(0, -0.7, 0, "use")


@fitting("cabin.cold-store", (0.5, 0.625, 1.8), "Narrow cold store with a small blue screen and notes on its door", "cabin")
def _(p):
    f, b = -0.26, 0.31
    p.box("dark", (-0.22, 0.22), (f + 0.05, b - 0.01), (0, 0.08), 0, skip="d")
    p.box("primary", (-0.25, 0.25), (f, b), (0.07, 1.72), 0.02, 2)
    for z0, z1 in ((0.11, 0.58), (0.60, 1.68)):
        panel(p, "primary", -0.235, z0, 0.235, z1, f, 0.04, 0.026, 0.014, 1.05, 2)
    p.box("accent", (-0.235, 0.235), (f - 0.03, f - 0.015), (0.578, 0.604), 0, skip="b")
    p.box("metal", (0.155, 0.185), (f - 0.058, f - 0.022), (0.72, 1.18), 0.010, shade=0.8)
    p.box("metal", (0.155, 0.185), (f - 0.058, f - 0.022), (0.32, 0.52), 0.010, shade=0.8)
    with p.pin("screen"):
        screen(p, -0.17, 1.40, 0.24, 0.17, f - 0.0275, "list")
    with p.fine():
        for x, z, paint, slot in ((-0.15, 1.18, "cargo:amber", "primary"), (-0.04, 1.12, "paper", "primary"), (-0.13, 1.03, "cargo:red", "primary")):
            with p.pin(paint):
                p.plate(slot, x, z, x + 0.075, z + 0.09, f - 0.0275, 0)
    # On top: a basket.
    with p.pin("wood"):
        p.cbox("primary", (-0.17, 0.17), (-0.12, 0.16), (1.72, 1.80), 0.04, 0.010)
    back_of(p, 0.5, b, 0.16, 1.60)
    p.light(-0.05, -0.5, 1.4, "emit_a", 1.5, 0.1)


# ---- tables and seats -------------------------------------------------------------------------------------
def cushion(p, x, y, z, shade=1.0, slot="accent", bevel=0.035):
    p.box(slot, x, y, z, bevel, 2, shade)


def setting(p, x, y, z, turn, k=0):
    """A plate, a mug and a spoon for one person who sits at -Y of this place."""
    with p.at(x, y, z, turn):
        plate(p, 0, 0, 0, 0.085, ("pack:a", "pack:b", "leaf")[k % 3])
        mug(p, 0.15, 0.07, 0, ("cargo:blue", "cargo:red", "cargo:amber")[k % 3], 0.6)
        with p.fine():
            p.box("metal", (-0.125, -0.115), (-0.07, 0.06), (0, 0.004), 0, shade=1.4)


def mess(p, w):
    """Long table with a bench on both sides, on one frame."""
    a = w / 2
    # Two frames that carry the top and both benches.
    for s in (-1, 1):
        x = s * (a - 0.42)
        p.prism("primary", [(-0.72, 0.06), (0.72, 0.06), (0.72, 0.12), (0.30, 0.16), (0.17, 0.30), (0.17, 0.50), (-0.17, 0.50), (-0.17, 0.30), (-0.30, 0.16), (-0.72, 0.12)], x - 0.05, x + 0.05, "x", 0.012, 2)
        for y in (-0.70, 0.0, 0.70):
            p.box("dark", (x - 0.09, x + 0.09), (y - 0.09, y + 0.09), (0, 0.065), 0.006, skip="d")
        for y in (-0.72, 0.72):
            p.box("metal", (x - 0.04, x + 0.04), (y - 0.05, y + 0.05), (0.10, 0.22), 0, shade=0.6, skip="du")
    p.box("metal", (-a + 0.42, a - 0.42), (-0.035, 0.035), (0.30, 0.37), 0.008, shade=0.7)
    # Top: wood in a pale rim, a blue runner down the middle.
    o = cut_rect((-a + 0.03, a - 0.03), (-0.40, 0.40), 0.10)
    p.loft("primary", [(0.50, inset(o, 0.05)), (0.535, o), (0.572, o)], 0.012, 1, 1, (), "u")
    with p.pin("wood"):
        p.loft("primary", [(0.566, inset(o, 0.028)), (0.580, inset(o, 0.028))], 0.004, 1, 1.05, (), "d")
    p.box("secondary", (-a + 0.25, a - 0.25), (-0.085, 0.085), (0.5805, 0.5835), 0, 1, BLUE * 1.2, "d")
    n = int(w)
    for i in range(n):
        x = -a + 0.5 + i
        for s in (-1, 1):
            if (i + (s > 0)) % 2 == 0:
                setting(p, x, s * 0.24, 0.580, 0 if s < 0 else pi, i + (s > 0))
    # A bowl of fruit and a plant on the runner.
    with p.pin("paper"):
        p.lathe("primary", [(0.05, 0.583), (0.055, 0.594), (0.12, 0.645), (0.112, 0.645), (0.055, 0.606), (0, 0.606)], (0.17, 0), 14, sharp=0.6)
    for dx, dy, dz, paint, slot in ((-0.045, -0.02, 0, "pack:a", "primary"), (0.045, -0.02, 0, "pack:b", "primary"), (0.0, 0.05, 0, "leaf", "accent"), (0.0, 0.0, 0.045, "pack:a", "accent")):
        with p.pin(paint):
            p.lathe(slot, [(0, 0.61 + dz), (0.026, 0.617 + dz), (0.038, 0.642 + dz), (0.025, 0.668 + dz), (0, 0.672 + dz)], (0.17 + dx, dy), 8, sharp=0.2)
    pot_plant(p, -0.16, 0, 0.583, 7, 1.2)
    # Benches: red cushions in a pale tray.
    for s in (-1, 1):
        y = s * 0.76
        p.box("primary", (-a + 0.04, a - 0.04), (y - 0.18, y + 0.18), (0.20, 0.245), 0.014, 2)
        for i in range(n):
            x0 = -a + 0.055 + i * (w - 0.11) / n
            cushion(p, (x0 + 0.006, x0 + (w - 0.11) / n - 0.006), (y - 0.172, y + 0.172), (0.238, 0.305), 1.0 if i % 2 else 1.18, bevel=0.026)
            p.use(round(-a + 0.5 + i, 3), y, 0 if s < 0 else 180, "sit")
        with p.at(0, y + s * 0.18, 0, 0 if s < 0 else pi):
            strip(p, "emit_b", (-a + 0.3, 0), (a - 0.3, 0), 0.212, 0.018, 0.002)
    p.light(0, -1.05, 0.2, "emit_b", 3, 0.3)
    p.solid((-a + 0.03, -0.40, a - 0.03, 0.40, 0.58), (-a + 0.04, -0.94, a - 0.04, -0.58, 0.30), (-a + 0.04, 0.58, a - 0.04, 0.94, 0.30))


fitting("cabin.mess.2", (2, 1.9375, 0.85), "Mess table for four with fixed benches, laid for a meal", "cabin")(lambda p: mess(p, 2))
fitting("cabin.mess.3", (3, 1.9375, 0.85), "Mess table for six with fixed benches, laid for a meal", "cabin")(lambda p: mess(p, 3))


@fitting("cabin.table.wall", (0.6875, 0.6875, 0.8), "Small table for two on one foot, with a mug and a book", "cabin")
def _(p):
    o = cut_rect((-0.335, 0.335), (-0.335, 0.335), 0.09)
    p.cylinder("dark", (0, 0), 0.20, (0, 0.03), 16, 0.010)
    p.cylinder("primary", (0, 0), 0.045, (0.03, 0.52), 12, 0)
    p.loft("primary", [(0.50, inset(o, 0.05)), (0.535, o), (0.572, o)], 0.010, 1, 1, (), "u")
    with p.pin("wood"):
        p.loft("primary", [(0.566, inset(o, 0.026)), (0.580, inset(o, 0.026))], 0.004, 1, 1.05, (), "d")
    mug(p, -0.16, -0.12, 0.58, "cargo:red", 0.5)
    mug(p, 0.17, 0.14, 0.58, "cargo:blue", 2.5)
    book(p, 0.14, -0.13, 0.58, 0.13, 0.18, "cargo:amber", 0.35)
    pot_plant(p, -0.13, 0.15, 0.58, 6, 1.0, "cargo:white")


def low_table(p, r):
    n = 24 if r < 0.7 else 32
    p.lathe("dark", [(r * 0.60, 0), (r * 0.60, 0.05)], (0, 0), n)
    p.lathe("primary", [(r * 0.55, 0.05), (r * 0.66, 0.07), (r * 0.70, 0.20), (r * 0.86, 0.255), (r * 0.97, 0.262), (r * 0.985, 0.275), (r * 0.985, 0.292), (r * 0.97, 0.30), (r * 0.90, 0.30)], (0, 0), n, sharp=0.75)
    p.lathe("emit_a", [(r * 0.672, 0.115), (r * 0.688, 0.165)], (0, 0), n, shade=0.9)
    with p.pin("wood"):
        p.lathe("primary", [(r * 0.90, 0.300), (r * 0.60, 0.302), (r * 0.60, 0.302)][:2], (0, 0), n, shade=1.05)
        p.lathe("trim", [(r * 0.60, 0.302), (r * 0.56, 0.302)], (0, 0), n, shade=0.9)
        p.lathe("primary", [(r * 0.56, 0.302), (0, 0.302)], (0, 0), n, shade=1.05)
    # A round cloth, a tray with a pot of tea, mugs and a book.
    with p.pin("cargo:red"):
        disc(p, "primary", 0, 0, 0.3035, min(0.30, r * 0.52), 1.0, 20)
    with p.pin("paper"):
        disc(p, "primary", 0, 0, 0.3045, min(0.26, r * 0.45), 0.95, 20)
    with p.pin("cargo:red"):
        disc(p, "primary", 0, 0, 0.3055, min(0.245, r * 0.42), 1.0, 20)
    with p.pin("cargo:blue"):
        p.lathe("primary", [(0.05, 0.306), (0.075, 0.325), (0.082, 0.37), (0.06, 0.41), (0.018, 0.425), (0.018, 0.44), (0, 0.445)], (-0.06, 0.05), 12, sharp=0.3)
        with p.at(-0.06, 0.05, 0.306, 2.4):
            p.prism("primary", [(0.07, 0.04), (0.135, 0.085), (0.125, 0.10), (0.065, 0.075)], -0.011, 0.011, "y", 0.003)
    with p.at(-0.06, 0.05, 0.306, 2.4 + pi):
        p.tube("metal", fillet([(0.06, 0, 0.085), (0.125, 0, 0.085), (0.125, 0, 0.03), (0.075, 0, 0.03)], 0.02, steps=1), 0.007, 4)
    mug(p, 0.12, 0.05, 0.306, "cargo:white", 0.4, 0.07)
    mug(p, 0.02, -0.13, 0.306, "cargo:amber", 1.7, 0.07)
    q = r * 0.70
    book(p, q * cos(-0.6), q * sin(-0.6), 0.302, 0.14, 0.19, "cargo:blue", 0.5, 0.03) if r > 0.7 else None


@fitting("cabin.low-table.1", (1, 1, 0.45), "Round low table with a cloth and a pot of tea, a blue ring below", "cabin")
def _(p):
    low_table(p, 0.49)


@fitting("cabin.low-table.2", (2, 2, 0.45), "Large round low table for a circle of floor cushions", "cabin")
def _(p):
    low_table(p, 0.985)
    for k, a in enumerate((0.5, 1.9, 3.3, 4.7)):
        plate(p, 0.68 * cos(a), 0.68 * sin(a), 0.302, 0.085, ("pack:a", "leaf", "pack:b", "pack:a")[k])
        mug(p, 0.68 * cos(a + 0.32), 0.68 * sin(a + 0.32), 0.302, ("cargo:red", "cargo:blue", "cargo:amber", "cargo:white")[k], a, 0.07)


@fitting("cabin.cushion", (0.5, 0.5, 0.3), "Round floor cushion with a button, to sit on", "cabin")
def _(p):
    p.lathe("secondary", [(0.17, 0.0), (0.225, 0.04), (0.24, 0.10), (0.225, 0.155), (0.21, 0.165)], (0, 0), 20, shade=BLUE * 1.2, sharp=0.4)
    p.lathe("accent", [(0.236, 0.088), (0.245, 0.10), (0.236, 0.112)], (0, 0), 20, shade=1.3, sharp=0.3)
    p.lathe("accent", [(0.21, 0.165), (0.23, 0.20), (0.225, 0.255), (0.18, 0.288), (0.03, 0.272), (0.026, 0.262)], (0, 0), 20, sharp=0.4)
    with p.fine():
        p.lathe("primary", [(0.028, 0.262), (0.022, 0.275), (0, 0.277)], (0, 0), 10, sharp=0.4)
        for k in range(8):
            a = tau * k / 8
            with p.at(0, 0, 0, a):
                p.face("accent", [(0.045, -0.004, 0.276), (0.16, -0.003, 0.2875), (0.16, 0.003, 0.2875), (0.045, 0.004, 0.276)], shade=0.6)
    p.use(0, 0, 180, "sit")


def bench(p, w):
    a = w / 2
    p.box("dark", (-a + 0.08, a - 0.08), (-0.16, 0.16), (0, 0.08), 0, skip="d")
    p.box("primary", (-a + 0.02, a - 0.02), (-0.21, 0.21), (0.07, 0.235), 0.018, 2)
    for side in (0, 1):
        with p.at(0, 0, 0, pi * side):
            n = int(w)
            for i in range(n):
                c = -a + 0.5 + i
                panel(p, "secondary", c - 0.40, 0.095, c + 0.40, 0.175, -0.21, 0.02, 0.010, 0.005, BLUE)
            strip(p, "emit_b", (-a + 0.14, -0.212), (a - 0.14, -0.212), 0.193, 0.018)
    n = int(w)
    for i in range(n):
        x0 = -a + 0.01 + i * (w - 0.02) / n
        cushion(p, (x0 + 0.005, x0 + (w - 0.02) / n - 0.005), (-0.235, 0.235), (0.23, 0.305), 1.0 if i % 2 else 1.18)
        with p.fine():
            for k in (1, 2):
                x = x0 + (w - 0.02) / n * k / 3
                p.plate("accent", x - 0.004, -0.19, x + 0.004, 0.19, 0.3055, 0, "top", 0.6)
        p.use(round(-a + 0.5 + i, 3), 0, 180, "sit")


fitting("cabin.bench.1", (1, 0.5, 0.35), "Slim bench for one, a red cushion on a pale box", "cabin")(lambda p: bench(p, 1))
fitting("cabin.bench.2", (2, 0.5, 0.35), "Slim bench for two, red cushions on a pale box", "cabin")(lambda p: bench(p, 2))


@fitting("cabin.sofa.2", (2, 0.8125, 0.8), "Straight red sofa for two with cushions, for narrow lounges", "cabin")
def _(p):
    p.box("dark", (-0.88, 0.88), (-0.30, 0.34), (0, 0.08), 0, skip="d")
    p.box("primary", (-0.97, 0.97), (-0.36, 0.39), (0.07, 0.19), 0.02, 2)
    strip(p, "emit_a", (-0.85, -0.362), (0.85, -0.362), 0.12, 0.022)
    for s in (-1, 1):
        a, b = sorted((s * 0.985, s * 0.80))
        p.box("accent", (a, b), (-0.37, 0.39), (0.18, 0.46), 0.05, 3, 0.85)
        x0, x1 = sorted((s * 0.004, s * 0.80))
        p.box("accent", (x0, x1), (-0.39, 0.20), (0.18, 0.315), 0.04, 3, 1.12)
        with p.at(0, 0.16, 0.30, 0, -0.13):
            p.box("accent", (x0, x1), (-0.02, 0.15), (0.0, 0.40), 0.05, 3, 1.0)
        p.use(s * 0.40, -0.12, 180, "sit")
    p.box("accent", (-0.97, 0.97), (0.29, 0.40), (0.16, 0.64), 0.03, 2, 0.75)
    for x, turn, paint, slot in ((-0.62, 0.25, "cargo:blue", "primary"), (0.58, -0.3, "paper", "primary")):
        with p.at(x, 0.06, 0.32, turn, -0.35), p.pin(paint):
            p.box(slot, (-0.15, 0.15), (-0.05, 0.05), (0, 0.28), 0.045, 3)


@fitting("cabin.desk", (1.5, 0.625, 1.0), "Writing desk: screen, lamp, open book, mug, two drawers", "cabin")
def _(p):
    f, b = -0.28, 0.30
    for s in (-1, 1):
        x0, x1 = sorted((s * 0.735, s * 0.36)) if s > 0 else (-0.735, -0.685)
        p.box("primary", (x0, x1), (f + 0.03, b), (0.04, 0.53), 0.012, 2)
        p.box("dark", (x0 + 0.01, x1 - 0.01), (f + 0.06, b - 0.02), (0, 0.045), 0, skip="d")
    for z0, z1 in ((0.07, 0.285), (0.30, 0.51)):
        panel(p, "secondary", 0.372, z0, 0.723, z1, f + 0.03, 0.03, 0.016, 0.008, BLUE)
        handle(p, 0.48, 0.61, z1 - 0.06, f + 0.014)
    p.box("secondary", (-0.69, 0.37), (b - 0.05, b - 0.02), (0.20, 0.53), 0.006, 1, BLUE)
    with p.pin("wood"):
        p.box("primary", (-0.745, 0.745), (f, b), (0.53, 0.58), 0.012, 2, 1.05)
    p.box("accent", (-0.745, 0.745), (f - 0.002, f + 0.01), (0.548, 0.562), 0, skip="b")
    # Shelf along the back with books and a small plant.
    p.box("primary", (-0.745, 0.745), (b - 0.17, b), (0.76, 0.785), 0.006)
    for x in (-0.735, -0.05, 0.722):
        p.box("primary", (x - 0.01, x + 0.013), (b - 0.16, b), (0.58, 0.765), 0)
    p.box("primary", (-0.745, 0.745), (b - 0.015, b), (0.58, 0.95), 0.004)
    p.box("emit_b", (-0.69, 0.68), (b - 0.155, b - 0.135), (0.748, 0.76), 0)
    x = 0.12
    for i, (paint, slot, w, h) in enumerate((("cargo:red", "primary", 0.034, 0.17), ("cargo:blue", "primary", 0.044, 0.19), ("paper", "primary", 0.026, 0.155), ("cargo:amber", "primary", 0.040, 0.18), ("cargo:dark", "primary", 0.036, 0.165), ("cargo:red", "primary", 0.028, 0.185), ("leaf:dark", "primary", 0.040, 0.16))):
        with p.pin(paint):
            p.box(slot, (x, x + w), (b - 0.14, b - 0.02), (0.785, 0.785 + h), 0.004)
        with p.fine(), p.pin("paper"):
            p.plate("primary", x + w * 0.25, 0.785 + h * 0.62, x + w * 0.75, 0.785 + h * 0.8, b - 0.141, 0)
        x += w + 0.003
    pot_plant(p, 0.60, b - 0.09, 0.785, 11, 0.62)
    with p.pin("wood"):  # a little model rocket: a keepsake
        p.lathe("primary", [(0.030, 0.785), (0.030, 0.795), (0.008, 0.80)], (-0.55, b - 0.08), 10)
    with p.pin("cargo:white"):
        p.lathe("primary", [(0.010, 0.80), (0.024, 0.83), (0.024, 0.90), (0.0, 0.96)], (-0.55, b - 0.08), 10, sharp=0.4)
        for k in range(3):
            with p.at(-0.55, b - 0.08, 0.80, tau * k / 3):
                p.prism("accent", [(0.02, 0.0), (0.05, 0.0), (0.05, 0.03), (0.02, 0.06)], -0.003, 0.003, "y", 0)
    # Screen on an arm.
    with p.at(-0.30, 0.09, 0.62, 0, -0.10):
        p.prism("dark", octagon(-0.20, 0.0, 0.20, 0.26, 0.03), 0, 0.022, "y", 0.006, 1, 2)
        screen(p, -0.18, 0.02, 0.36, 0.22, -0.0015, "orbit")
    p.box("metal", (-0.33, -0.27), (0.10, 0.13), (0.58, 0.74), 0.005)
    p.box("metal", (-0.38, -0.22), (0.04, 0.16), (0.58, 0.592), 0.004)
    # Lamp.
    p.cylinder("metal", (-0.64, 0.04), 0.050, (0.58, 0.596), 12, 0.004)
    p.tube("metal", fillet([(-0.64, 0.04, 0.59), (-0.66, 0.06, 0.80), (-0.57, -0.02, 0.92)], 0.03), 0.008, 5)
    with p.at(-0.55, -0.04, 0.88, 0, 0.35, 0.35):
        p.lathe("accent", [(0.060, -0.02), (0.060, -0.012), (0.026, 0.055), (0, 0.06)], (0, 0), 12, shade=1.3, sharp=0.6)
        p.lathe("emit_b", [(0, -0.018), (0.056, -0.018)], (0, 0), 12)
    # Open book, pen and mug.
    with p.at(0.10, -0.10, 0.58, 0.15), p.pin("paper"):
        for s in (-1, 1):
            p.face("primary", [(0, -0.09, 0.010), (s * 0.13, -0.09, 0.016), (s * 0.13, 0.09, 0.016), (0, 0.09, 0.010)] if s > 0 else [(s * 0.13, -0.09, 0.016), (0, -0.09, 0.010), (0, 0.09, 0.010), (s * 0.13, 0.09, 0.016)], shade=1.0)
            with p.fine():
                for k in range(5):
                    y = 0.055 - k * 0.026
                    a, c = sorted((s * 0.02, s * (0.11 if k < 4 else 0.07)))
                    z = lambda q: 0.0115 + abs(q) / 0.13 * 0.006
                    p.face("trim", [(a, y, z(a)), (c, y, z(c)), (c, y + 0.007, z(c)), (a, y + 0.007, z(a))], shade=0.8)
        with p.pin("cargo:red"):
            p.box("primary", (-0.136, 0.136), (-0.095, 0.095), (0, 0.009), 0)
    mug(p, 0.38, -0.02, 0.58, "cargo:blue", 0.4)
    book(p, 0.58, -0.10, 0.58, 0.15, 0.20, "cargo:amber", -0.12, 0.03)
    book(p, 0.585, -0.095, 0.61, 0.13, 0.18, "cargo:red", 0.15, 0.024)
    with p.at(0, b, 0, pi):
        p.plate("metal", -0.68, 0.10, 0.68, 0.50, -0.0015, 0.04, shade=0.62, steps=1)
        slashes(p, -0.60, 0.68, 0.10, -0.0015)
    p.light(-0.5, -0.1, 0.85, "warm", 3, 0.1)


# ---- beds ---------------------------------------------------------------------------------------------------
@fitting("cabin.bed", (0.9375, 1.875, 0.95), "Captain's bed: wooden head, drawers below, blue blanket with a red fold; the head is at +Y", "cabin")
def _(p):
    w, a = 0.45, 0.93
    p.box("dark", (-w + 0.05, w - 0.05), (-a + 0.06, a - 0.04), (0, 0.07), 0, skip="d")
    p.box("primary", (-w, w), (-a, a - 0.05), (0.06, 0.30), 0.02, 2)
    # Drawers on both long sides, a warm line above them.
    for s in (-1, 1):
        with p.at(0, 0, 0, s * pi / 2):
            for k in (-1, 1):
                x0, x1 = sorted((k * 0.03, k * 0.82))
                panel(p, "secondary", x0, 0.09, x1, 0.245, -w, 0.03, 0.012, 0.008, BLUE)
                p.box("metal", ((x0 + x1) / 2 - 0.08, (x0 + x1) / 2 + 0.08), (-w - 0.018, -w - 0.008), (0.18, 0.20), 0.004)
            strip(p, "emit_b", (-0.80, -w - 0.002), (0.78, -w - 0.002), 0.262, 0.018)
    soft(p, "paper", "primary", (-w + 0.015, w - 0.015), (-a + 0.015, a - 0.06), (0.285, 0.42), 0.045)
    # Blanket over the lower two thirds, folded back with its red side out.
    p.box("secondary", (-w + 0.003, w - 0.003), (-a + 0.004, 0.20), (0.31, 0.445), 0.04, 2, BLUE * 1.1)
    p.box("accent", (-w + 0.001, w - 0.001), (0.10, 0.34), (0.315, 0.458), 0.035, 2, 1.25)
    with p.fine():
        for y in (-0.62, -0.28):
            p.plate("accent", -w + 0.05, y, w - 0.05, y + 0.035, 0.4458, 0, "top", 1.25)
        for y in (-0.76, -0.45, -0.10):
            p.plate("secondary", -w + 0.05, y, w - 0.05, y + 0.008, 0.4455, 0, "top", BLUE * 0.8)
    soft(p, "paper", "primary", (-0.34, 0.34), (0.50, 0.82), (0.405, 0.52), 0.05, 1.05, 3)
    with p.at(0.05, 0.50, 0.44, 0.08, -0.45), p.pin("cargo:red"):
        p.box("primary", (-0.17, 0.17), (-0.045, 0.045), (0, 0.23), 0.04, 3)
    # Head board with a shelf, a reading lamp and books.
    with p.pin("wood"):
        p.prism("primary", octagon(-w, 0.06, w, 0.90, (0, 0, 0.08, 0.08)), a - 0.055, a - 0.005, "y", 0.012, 2)
    p.prism("accent", octagon(-0.38, 0.50, 0.38, 0.84, 0.05), a - 0.075, a - 0.05, "y", 0.012, 2, 1.0)
    p.box("emit_b", (-0.30, 0.30), (a - 0.085, a - 0.07), (0.865, 0.88), 0)
    p.box("metal", (-0.32, 0.32), (a - 0.088, a - 0.05), (0.880, 0.892), 0.003, shade=0.6)
    with p.at(0, a - 0.005, 0, pi):
        p.plate("metal", -0.36, 0.14, 0.36, 0.78, -0.0015, 0.05, shade=0.62, steps=1)
    # Foot board.
    p.box("primary", (-w, w), (-a - 0.003, -a + 0.035), (0.06, 0.48), 0.014, 2)
    p.plate("secondary", -0.34, 0.13, 0.34, 0.40, -a - 0.0045, 0.04, shade=BLUE)
    slashes(p, -0.10, 0.20, 0.12, -a - 0.006)
    p.use(0, 0, 180, "lie")
    p.light(0, 0.7, 0.8, "warm", 3, 0.2)


# ---- lockers and keepsakes ------------------------------------------------------------------------------------
def tall_sides(p, w, f, b, h, slot="secondary", shade=BLUE):
    """Both sides and the back of a tall cabinet: framed plates in the ship's colour, hinges, a grip and air slots."""
    d, m = b - f, (b + f) / 2
    for s in (-1, 1):
        # In here -Y looks out of the side, and `s` points to the front of the cabinet.
        with p.at(0, m, 0, s * pi / 2):
            y, u = -w / 2 + 0.013, d / 2 - 0.035
            panel(p, slot, -u, 0.13, u, 0.62, y, 0.045, 0.011, 0.006, shade)
            panel(p, slot, -u, 0.70, u, h - 0.10, y, 0.045, 0.011, 0.006, shade)
            p.box("accent", (-u, u), (y - 0.011, y + 0.004), (0.645, 0.675), 0.003, skip="b")
            e = y - 0.0125
            with p.fine():
                for k in range(5):
                    p.plate("dark", -u * 0.62, 0.20 + k * 0.045, u * 0.62, 0.222 + k * 0.045, e, 0.006)
                for z in (0.17, 0.58, 0.74, h - 0.14):
                    for x in (-u + 0.03, u - 0.03):
                        p.plate("metal", x - 0.009, z - 0.009, x + 0.009, z + 0.009, e, 0.004, shade=0.5, steps=1)
            slashes(p, -0.075, h - 0.34, 0.12, e)
            # A sunk grip to move it by.
            p.plate("dark", -0.075, 1.02, 0.075, 1.10, e, 0.02, steps=1)
            p.box("metal", (-0.065, 0.065), (e - 0.001, y + 0.004), (1.065, 1.09), 0.004, shade=1.0, skip="b")
    with p.at(0, 0, 0, pi):
        y, u = -b, w / 2 - 0.05
        for z0, z1 in ((0.13, 0.62), (0.70, h - 0.10)):
            for x0, x1 in ((-u, -0.045), (0.045, u)):
                panel(p, slot, x0, z0, x1, z1, y, 0.045, 0.009, 0.005, shade)
        p.box("accent", (-u, u), (y - 0.009, y + 0.004), (0.645, 0.675), 0.003, skip="b")
        # The duct in the middle, with its clamps, and the slots for warm air.
        p.box("metal", (-0.030, 0.030), (y - 0.009, y + 0.004), (0.10, h - 0.05), 0.004, shade=0.9, skip="b")
        with p.fine():
            for z in (0.30, 0.95, 1.35, h - 0.16):
                p.plate("dark", -0.030, z, 0.030, z + 0.03, y - 0.0105, 0)
            for x in (-u + 0.09, 0.135):
                for k in range(5):
                    p.plate("dark", x, h - 0.22 - k * 0.045, x + u - 0.225, h - 0.198 - k * 0.045, y - 0.0105, 0.006)
        slashes(p, -u + 0.07, 0.19, 0.10, y - 0.0105)


def tall_top(p, w, f, b, h):
    """The roof, which the camera sees most of: a coloured cap, a plate with slots and two lifting eyes."""
    p.box("secondary", (-w / 2 + 0.002, w / 2 - 0.002), (f - 0.012, b + 0.002), (h - 0.03, h + 0.03), 0.012, 2, BLUE)
    p.cbox("primary", (-w / 2 + 0.075, w / 2 - 0.075), (f + 0.065, b - 0.065), (h + 0.02, h + 0.045), 0.035, 0.007, 1, skip="d")
    with p.fine():
        for k in range(4):
            p.plate("dark", -0.15, f + 0.13 + k * 0.05, 0.15, f + 0.152 + k * 0.05, h + 0.0465, 0.006, "top")
    for s in (-1, 1):
        x = s * (w / 2 - 0.155)
        p.box("accent", (x - 0.022, x + 0.022), (f + 0.11, b - 0.11), (h + 0.04, h + 0.052), 0.004, skip="d")


def locker(p, w, h=1.92, f=-0.22, b=0.24):
    p.box("dark", (-w / 2 + 0.03, w / 2 - 0.03), (f + 0.04, b - 0.01), (0, 0.08), 0, skip="d")
    p.box("primary", (-w / 2 + 0.014, w / 2 - 0.014), (f, b - 0.010), (0.07, h), 0.018, 2)
    tall_top(p, w, f, b, h)
    tall_sides(p, w, f, b - 0.010, h)


def hinge(p, x, z, y):
    p.cylinder("metal", (x, y), 0.013, (z - 0.055, z + 0.055), 8, 0.004, 1.0, True)
    with p.fine():
        p.cylinder("dark", (x, y), 0.0145, (z - 0.004, z + 0.004), 8, 0, 1.0)


GUN_HOOKS = (-0.31, -0.11, 0.09)


@fitting("cabin.locker.suit", (1.0, 0.5, 2.0), "Suit locker: two tall doors with a lit helmet sign and air gauges", "cabin")
def _(p):
    f = -0.22
    locker(p, 1.0)
    for s in (-1, 1):
        x0, x1 = sorted((s * 0.008, s * 0.478))
        c = (x0 + x1) / 2
        panel(p, "secondary", x0, 0.11, x1, 1.86, f, 0.05, 0.022, 0.012, BLUE)
        # The helmet: a round shell with a lit visor.
        with p.pin("cargo:white"):
            p.prism("primary", ring(0.135, 12 if p.lod else 22, 0, (c, 1.45)), f - 0.036, f - 0.02, "y", 0.008, 1)
            p.prism("primary", octagon(c - 0.10, 1.29, c + 0.10, 1.345, 0.02), f - 0.036, f - 0.02, "y", 0.006)
        p.plate("dark", c - 0.095, 1.405, c + 0.095, 1.525, f - 0.0375, 0.05, shade=1.2)
        p.plate("emit_a", c - 0.080, 1.420, c + 0.080, 1.510, f - 0.039, 0.04, shade=0.5)
        with p.fine():
            p.flat("emit_a", [(c - 0.05, 1.435), (c - 0.03, 1.435), (c + 0.0, 1.495), (c - 0.02, 1.495)], 0, f - 0.040, 0, shade=1.0)
        # Gauge and handle, vents at the foot.
        p.box("metal", (s * 0.045 - 0.014, s * 0.045 + 0.014), (f - 0.055, f - 0.02), (0.86, 1.10), 0.008)
        with p.pin("signal"):
            p.box("emit_a", (c - 0.06, c + 0.06), (f - 0.026, f - 0.02), (1.16, 1.18), 0, skip="b")
        p.box("accent", (x0 + 0.03, x1 - 0.03), (f - 0.026, f - 0.02), (0.66, 0.70), 0, skip="b")
        with p.fine():
            for k in range(4):
                p.plate("dark", c - 0.13, 0.22 + k * 0.05, c + 0.13, 0.243 + k * 0.05, f - 0.0235, 0)
    for s in (-1, 1):
        for z in (0.32, 0.98, 1.64):
            hinge(p, s * 0.482, z, f - 0.012)
    p.light(0, -0.6, 1.4, "emit_a", 3, 0.2)


@fitting("cabin.locker.gear", (0.807, 0.657, 1.75), "Gear locker: twin doors with a grille window on the kit inside, name strips, pulls and air slots", "cabin")
def _(p):
    w, f, b, h = 0.807, -0.268, 0.318, 1.70
    p.box("dark", (-w / 2 + 0.03, w / 2 - 0.03), (f + 0.04, b - 0.02), (0, 0.08), 0, skip="d")
    p.box("primary", (-w / 2 + 0.014, w / 2 - 0.014), (f, b - 0.010), (0.07, h), 0.016, 2)
    tall_top(p, w, f, b, h)
    tall_sides(p, w, f, b - 0.010, h)
    for s in (-1, 1):
        x0, x1 = sorted((s * 0.006, s * 0.385))
        c = (x0 + x1) / 2
        panel(p, "primary", x0, 0.11, x1, h - 0.05, f, 0.035, 0.022, 0.010, 1.05)
        e = f - 0.0235
        # The window: a dark niche with a pack, a bedroll and a bottle, behind bars.
        p.plate("dark", c - 0.135, 1.04, c + 0.135, 1.42, e, 0.03, shade=1.6)
        kit = "cargo:amber" if s < 0 else "cargo:red"
        with p.pin(kit):
            p.box("primary", (c - 0.105, c + 0.035), (e - 0.010, e), (1.055, 1.245), 0.007, 1, skip="b")
        with p.pin("paper"):
            p.box("primary", (c - 0.080, c + 0.010), (e - 0.014, e - 0.009), (1.085, 1.150), 0, skip="b")
        with p.pin("cargo:blue"):
            p.box("primary", (c - 0.115, c + 0.050), (e - 0.012, e), (1.262, 1.345), 0.008, 1, skip="b")
        with p.pin("cargo:white"):
            p.box("primary", (c + 0.066, c + 0.112), (e - 0.010, e), (1.055, 1.205), 0.006, 1, skip="b")
        for z in (1.03, 1.42):
            p.box("secondary", (c - 0.150, c + 0.150), (e - 0.018, e), (z - 0.013, z + 0.013), 0.004, 1, BLUE, "b")
        for x in (c - 0.142, c + 0.142):
            p.box("secondary", (x - 0.010, x + 0.010), (e - 0.018, e), (1.03, 1.42), 0, 1, BLUE, "bdu")
        for k in range(5):
            x = c - 0.092 + k * 0.046
            p.box("metal", (x - 0.0045, x + 0.0045), (e - 0.020, e - 0.013), (1.04, 1.41), 0, skip="bdu")
        # Whose it is: a lit strip and a name plate.
        p.box("emit_a", (c - 0.115, c + 0.035), (e - 0.005, e), (1.475, 1.530), 0, skip="b")
        p.box("metal", (c + 0.060, c + 0.115), (e - 0.005, e), (1.475, 1.530), 0, skip="b")
        # The pulls stand together in the middle, each in its own cup, with a lamp for the lock.
        x = s * 0.075
        p.plate("secondary", x - 0.040, 0.70, x + 0.040, 0.985, e, 0.015, shade=BLUE)
        p.box("metal", (x - 0.013, x + 0.013), (e - 0.034, e), (0.735, 0.895), 0.006, 1, 1.05, "b")
        with p.pin("safety"):
            p.box("emit_b", (x - 0.018, x + 0.018), (e - 0.004, e), (0.925, 0.955), 0, skip="b")
        # The lower half: a coloured field with air slots and a kick plate.
        p.plate("secondary", c - 0.150, 0.235, c + 0.150, 0.655, e, 0.025, shade=BLUE)
        p.box("accent", (c - 0.150, c + 0.150), (e - 0.006, e), (0.665, 0.688), 0, skip="b")
        p.box("metal", (c - 0.155, c + 0.155), (e - 0.004, e), (0.135, 0.205), 0.002, 1, 0.85, "b")
        with p.fine():
            for k in range(5):
                p.plate("dark", c - 0.105, 0.30 + k * 0.05, c + 0.105, 0.324 + k * 0.05, e - 0.0015, 0.004, steps=1)
            slashes(p, c - 0.105, 0.575, 0.09, e - 0.0015)
        for z in (0.30, 0.90, 1.50):
            hinge(p, s * 0.389, z, f - 0.012)
    p.light(0, -0.6, 1.4, "emit_a", 3, 0.2)


@fitting("cabin.locker.gun", (1.0, 0.5, 2.0), "Gun locker: a lit rack for three long guns behind barred armour glass, a lock with a red lamp, ammunition drawer below", "cabin")
def _(p):
    f, b, h = -0.205, 0.23, 1.92
    low, top = 0.52, 1.79  # the window
    # An open case: walls, floor and roof round the rack.
    p.box("dark", (-0.47, 0.47), (f + 0.04, b - 0.01), (0, 0.08), 0, skip="d")
    p.box("primary", (-0.486, 0.486), (f, b), (0.07, low), 0.014, 1, skip="d")
    p.box("primary", (-0.486, 0.486), (f, b), (top, h), 0.014, 1, skip="u")
    # A little inside the block below and above, and deep into them, so that no light shows at a corner.
    # The back is its outer face only: a face inside, seen on its edge, shows as a dotted line on the roof.
    p.box("primary", (-0.480, 0.480), (0.155, b - 0.003), (low - 0.05, top + 0.05), 0, skip="dulrf")
    for s in (-1, 1):
        x0, x1 = sorted((s * 0.484, s * 0.440))
        p.box("primary", (x0, x1), (f + 0.002, b - 0.002), (low - 0.05, top + 0.05), 0, skip="du")
    tall_top(p, 1.0, f, b, h)
    tall_sides(p, 1.0, f, b, h)
    # The rack: a coloured back plate with a lamp above and beside it, a rest for the butts and a rail with clips.
    p.plate("secondary", -0.445, low, 0.445, top, 0.153, 0, shade=BLUE * 1.15)
    with p.fine():
        for k in range(5):
            p.plate("dark", -0.42, low + 0.17 + k * 0.23, 0.42, low + 0.176 + k * 0.23, 0.1515, 0)
    with p.pin("lamp"):
        p.box("emit_a", (-0.40, 0.40), (-0.10, -0.06), (top - 0.014, top + 0.002), 0, skip="u")
        for x in (-0.438, 0.426):
            p.box("emit_a", (x, x + 0.012), (0.11, 0.13), (low + 0.10, top - 0.08), 0)
    p.box("dark", (-0.436, 0.436), (-0.165, 0.15), (low - 0.004, low + 0.055), 0.006, 1, 2.4, "dblr")
    p.box("accent", (-0.436, 0.436), (-0.177, -0.161), (low + 0.010, low + 0.045), 0.004)
    p.box("metal", (-0.436, 0.436), (0.125, 0.152), (1.235, 1.275), 0.006, shade=0.8)
    # The clips of the three places. The guns are what lies in the locker: `HOOK_X` in ship-racks.ts.
    for x in GUN_HOOKS:
        with p.pin("safety"):
            p.box("primary", (x - 0.034, x + 0.030), (0.098, 0.128), (1.243, 1.267), 0, shade=1.4)
    # The door: a thick frame round armour glass, with bars before it.
    y = f - 0.034
    door = lambda x, z, slot="metal", shade=0.95: p.box(slot, x, (y, f + 0.004), z, 0.010, 1, shade, "b")
    door((-0.478, -0.395), (low - 0.03, top + 0.075))
    door((0.300, 0.478), (low - 0.03, top + 0.075))
    door((-0.400, 0.305), (low - 0.03, low + 0.045))
    door((-0.400, 0.305), (top - 0.035, top + 0.075))
    p.face("glass", [(-0.395, f - 0.010, low + 0.04), (0.300, f - 0.010, low + 0.04), (0.300, f - 0.010, top - 0.03), (-0.395, f - 0.010, top - 0.03)])
    for z in (0.80, 1.13, 1.46):
        p.box("metal", (-0.405, 0.310), (y + 0.004, f - 0.013), (z - 0.013, z + 0.013), 0.005, 1, 1.1, "lrb")
        for x in (-0.436, 0.340):
            p.cylinder_front("accent", x, z, 0.018, y, 0.008, 8)
    for z in (0.66, 1.15, 1.70):
        hinge(p, -0.483, z, y + 0.012)
    # The sign over the window: a rifle from the side.
    panel(p, "accent", -0.30, top - 0.022, 0.205, top + 0.064, y, 0.022, 0.006, 0.003, 1.1)
    with p.pin("cargo:white"):
        z, e, k = top + 0.030, y - 0.0075, 0.56
        for q in ([(-0.33, 0.0), (-0.33, -0.09), (-0.20, -0.03), (-0.20, 0.03)], [(-0.20, -0.035), (0.10, -0.035), (0.10, 0.045), (-0.20, 0.045)],
                  [(0.10, -0.005), (0.34, -0.005), (0.34, 0.025), (0.10, 0.025)], [(-0.12, -0.035), (-0.16, -0.10), (-0.10, -0.10), (-0.065, -0.035)],
                  [(0.0, -0.035), (0.015, -0.10), (0.075, -0.09), (0.065, -0.035)]):
            p.flat("primary", [(a * k - 0.05, z + c * k) for a, c in q], 0, e, shade=1.5)
    # The lock: a coloured case with a keypad, its lamp and a lever, and two bolts into the frame.
    panel(p, "accent", 0.322, 0.92, 0.462, 1.42, y, 0.025, 0.012, 0.005, 1.1)
    e = y - 0.012
    with p.pin("screen"):
        screen(p, 0.345, 1.27, 0.094, 0.10, e - 0.0015, "logo")
    with p.fine():
        for i in range(3):
            for j in range(3):
                p.plate("dark", 0.350 + i * 0.030, 1.165 + j * 0.030, 0.372 + i * 0.030, 1.187 + j * 0.030, e - 0.0015, 0)
    with p.pin("signal"):
        p.box("emit_b", (0.345, 0.439), (e - 0.006, e + 0.002), (1.112, 1.134), 0.002, skip="b")
    with p.at(0.392, e, 1.035, 0, pi / 2):
        p.lathe("metal", [(0.034, 0.0), (0.034, 0.010), (0.024, 0.016), (0.0, 0.016)], (0, 0), 14, shade=1.0, sharp=0.6)
    p.box("metal", (0.378, 0.406), (e - 0.026, e - 0.012), (0.945, 1.050), 0.005, 1, 1.15)
    for z in (0.74, 1.60):
        p.box("metal", (0.405, 0.470), (y - 0.016, y + 0.004), (z - 0.028, z + 0.028), 0.006, 1, 1.15, "b")
        p.box("accent", (0.340, 0.395), (y - 0.010, y + 0.004), (z - 0.016, z + 0.016), 0.004, 1, 1.0, "b")
    # The drawer for ammunition: its front with three rounds on it, a grip and hazard ticks.
    panel(p, "secondary", -0.470, 0.105, 0.470, 0.475, f, 0.045, 0.030, 0.010, BLUE)
    e = f - 0.0315
    p.box("metal", (-0.17, 0.17), (f - 0.058, f - 0.028), (0.395, 0.425), 0.008, 1, 1.0)
    for i in range(3):
        x = -0.395 + i * 0.062
        with p.pin("cargo:amber"):
            p.plate("primary", x, 0.20, x + 0.040, 0.305, e, 0)
            p.plate("primary", x - 0.004, 0.185, x + 0.044, 0.197, e, 0)
        with p.pin("cargo:red"):
            p.flat("primary", [(x, 0.309), (x + 0.040, 0.309), (x + 0.032, 0.342), (x + 0.020, 0.357), (x + 0.008, 0.342)], 0, e)
    p.cylinder_front("metal", 0.395, 0.30, 0.026, e, 0.010, 12, 1.0)
    with p.fine():
        p.plate("dark", 0.392, 0.288, 0.398, 0.312, e - 0.0115, 0)
    with p.pin("safety"):
        for i in range(5):
            a = -0.13 + i * 0.086
            p.flat("primary", [(a, 0.145), (a + 0.040, 0.145), (a + 0.075, 0.195), (a + 0.035, 0.195)], 0, e)
    p.light(0.0, -0.45, 1.2, (0.9, 0.95, 1.0), 2, 0.15)


@fitting("cabin.safe", (0.625, 0.625, 1.1), "Safe with a dial, a green lamp and a wooden top with a globe", "cabin")
def _(p):
    p.box("dark", (-0.26, 0.26), (-0.24, 0.26), (0, 0.06), 0, skip="d")
    p.cbox("metal", (-0.30, 0.30), (-0.27, 0.30), (0.05, 0.80), 0.03, 0.016, 2, 0.45)
    panel(p, "secondary", -0.255, 0.10, 0.255, 0.75, -0.27, 0.05, 0.030, 0.014, BLUE, 2)
    with p.pin("wood"):
        p.cbox("primary", (-0.305, 0.305), (-0.285, 0.305), (0.80, 0.84), 0.03, 0.010, 2, 1.05)
    with p.at(-0.02, -0.30, 0.46, 0, pi / 2):
        p.lathe("metal", [(0.115, 0.0), (0.115, 0.012), (0.09, 0.02), (0.0, 0.02)], (0, 0), 20, shade=1.1, sharp=0.6)
        p.lathe("dark", [(0.05, 0.02), (0.045, 0.05), (0, 0.05)], (0, 0), 14, shade=2.4, sharp=0.6)
        with p.fine():
            for k in range(12):
                a = tau * k / 12
                with p.at(0, 0, 0, a):
                    p.face("dark", [(0.068, -0.003, 0.0205), (0.088, -0.003, 0.0205), (0.088, 0.003, 0.0205), (0.068, 0.003, 0.0205)])
    p.box("metal", (0.13, 0.20), (-0.345, -0.30), (0.42, 0.50), 0.010, shade=1.2)
    with p.pin("signal"):
        p.box("emit_a", (0.12, 0.21), (-0.306, -0.298), (0.60, 0.62), 0, skip="b")
    for z in (0.22, 0.64):
        p.box("accent", (-0.28, -0.245), (-0.312, -0.265), (z - 0.05, z + 0.05), 0.008, shade=1.2)
    # A globe on a stand: blue sea, green land.
    p.lathe("metal", [(0.075, 0.84), (0.075, 0.85), (0.012, 0.862), (0.010, 0.89)], (0.04, 0.05), 14)
    p.lathe("emit_a", [(0, 0.885), (0.055, 0.90), (0.092, 0.95), (0.098, 0.985), (0.088, 1.03), (0.05, 1.07), (0, 1.082)], (0.04, 0.05), 18, shade=0.35, sharp=0.2)
    with p.pin("leaf"):
        r = Random(6)
        for k in range(7):
            v, u = r.uniform(-0.55, 0.7), tau * k / 7 + r.uniform(-0.3, 0.3)
            s = (1 - v * v) ** 0.5
            d = Vector((s * cos(u), s * sin(u), v))
            e = Vector((-sin(u), cos(u), 0))
            g = d.cross(e)
            c = Vector((0.04, 0.05, 0.984)) + d * 0.0975
            p.face("accent", [c + e * q * cos(t) + g * q * sin(t) for t, q in ((0, 0.036), (1.0, 0.024), (2.1, 0.034), (3.2, 0.030), (4.4, 0.024), (5.3, 0.032))], [d] * 6)
    p.tube("metal", [(0.04 + 0.108 * cos(t), 0.05, 0.984 + 0.108 * sin(t)) for t in (-1.57, -1.0, -0.4, 0.2, 0.8, 1.4)], 0.007, 5)
    with p.at(0, 0.30, 0, pi):
        p.plate("metal", -0.22, 0.12, 0.22, 0.72, -0.0015, 0.04, shade=0.8, steps=1)


def rock(p, seed, x, y, z, r, slot, shade=1.0, n=7):
    q = Random(seed)
    lv = []
    for k, (h, w) in enumerate(((0, 0.75), (0.35, 1.0), (0.8, 0.72), (1.12, 0.30))):
        lv.append((z + h * r, [(x + r * w * q.uniform(0.8, 1.12) * cos(tau * i / n + 0.1 * k), y + r * w * q.uniform(0.8, 1.12) * sin(tau * i / n + 0.1 * k)) for i in range(n)]))
    p.loft(slot, lv, 0, 1, shade)


def shard(p, x, y, z, r, h, lean=(0.0, 0.0), slot="emit_a", shade=1.0, sides=6, turn=0.3):
    """A standing crystal: a column that widens a little and ends in a point."""
    c = lambda t: (x + lean[0] * t, y + lean[1] * t)
    lv = [(z, r * 0.78, 0), (z + h * 0.62, r, 0.62)]
    rings = [[(c(t)[0] + q * cos(tau * i / sides + turn), c(t)[1] + q * sin(tau * i / sides + turn), zz) for i in range(sides)] for zz, q, t in lv]
    tip = (*c(1.0), z + h)
    for i in range(sides):
        j = (i + 1) % sides
        k = shade if i % 2 else 0.45 * shade
        p.face(slot, [rings[0][i], rings[0][j], rings[1][j], rings[1][i]], shade=k)
        p.face(slot, [rings[1][i], rings[1][j], tip], shade=0.45 * shade if i % 2 else shade)


def found(p):
    """What a journey brings home, on the two boards."""
    # Lower row: a chest, a fossil slab, a round stone.
    with p.pin("wood"):
        p.box("secondary", (-0.66, -0.32), (-0.16, 0.14), (0.078, 0.26), 0.010, shade=1.6)
        p.prism("secondary", [(-0.16, 0.26), (0.14, 0.26), (0.12, 0.33), (0.06, 0.37), (-0.08, 0.37), (-0.14, 0.33)], -0.66, -0.32, "x", 0.008, 1, 1.9)
    for x in (-0.62, -0.38):
        p.box("metal", (x, x + 0.025), (-0.166, 0.142), (0.078, 0.30), 0.003, shade=1.2)
    p.box("metal", (-0.51, -0.47), (-0.172, -0.155), (0.23, 0.29), 0.004, shade=1.4)
    with p.at(0.0, 0.10, 0.08, 0, -0.18), p.pin("cargo:amber"):
        p.prism("primary", octagon(-0.17, 0, 0.17, 0.32, 0.05), 0, 0.035, "y", 0.008, 1, 0.55)
        for k in range(18):
            a, c = k * 0.62, (k + 1) * 0.62
            q0, q1 = 0.018 + k * 0.0056, 0.018 + (k + 1) * 0.0056
            t = 0.55 + k * 0.012
            p.face("primary", [(q * cos(t0), -0.0015, 0.155 + q * sin(t0)) for q, t0 in ((q0 * t, a), (q0, a), (q1, c), (q1 * t, c))][::-1], shade=1.5)
    rock(p, 3, 0.40, 0.02, 0.078, 0.11, "accent", 0.9)
    rock(p, 8, 0.60, 0.05, 0.078, 0.075, "metal", 0.7)
    # Middle row: crystal, shell, a jar with sand, small stones.
    with p.pin("cargo:dark"):
        rock(p, 12, -0.49, 0.02, 0.528, 0.075, "primary", 0.8)
    for dx, dy, r, h, lean in ((0, 0, 0.034, 0.26, (0.0, 0.0)), (-0.045, 0.01, 0.024, 0.17, (-0.05, 0.0)), (0.045, -0.015, 0.026, 0.19, (0.055, -0.01)), (0.01, -0.045, 0.018, 0.12, (0.01, -0.05))):
        with p.breathe("core.2"):
            shard(p, -0.49 + dx, 0.02 + dy, 0.575, r, h, lean, "emit_a", 0.9)
    with p.pin("paper"):
        for k in range(9):
            t = k / 9
            with p.at(-0.06 + 0.16 * t, 0.02, 0.528 + 0.075 * (1 - t) ** 1.2, 0, 0, pi / 2 - 0.15):
                r0, r1 = 0.075 * (1 - t), 0.075 * (1 - t - 1 / 9)
                p.lathe("primary", [(r0 * 0.94, 0), (r0, 0.008), (max(r1 * 0.94, 0.001), 0.019)], (0, 0), 10, shade=1.0 if k % 2 else 0.78, sharp=0.6)
    with p.pin("cargo:red"):
        p.lathe("primary", [(0.05, 0.528), (0.055, 0.54), (0.055, 0.66), (0.045, 0.675), (0.045, 0.70), (0, 0.70)], (0.36, 0.04), 12, sharp=0.5)
    with p.pin("leaf:dark"):
        rock(p, 21, 0.52, 0.0, 0.528, 0.065, "accent", 1.0)
    with p.pin("cargo:amber"):
        rock(p, 23, 0.64, 0.06, 0.528, 0.055, "primary", 1.1)


@fitting("cabin.finds", (1.5, 0.5, 1.25), "Shelf of finds from the journey: stones, a shell, a glowing crystal, a fossil", "cabin")
def finds(p, bare=False):
    """bare: its six places are free, for a ship, where the things of the player stand there."""
    b = 0.24
    for x in (-0.735, -0.245, 0.245, 0.735):
        p.box("primary", (x - 0.014, x + 0.014), (-0.22, b), (0, 0.96), 0.006)
    p.box("secondary", (-0.735, 0.735), (b - 0.02, b), (0.04, 0.95), 0, 1, BLUE * 1.2)
    with p.pin("wood"):
        for z in (0.05, 0.50):
            p.box("primary", (-0.722, 0.722), (-0.22, b - 0.018), (z, z + 0.028), 0.004)
        p.box("primary", (-0.75, 0.75), (-0.235, b + 0.002), (0.945, 0.985), 0.010, 2, 1.05)
    for z in (0.485, 0.932):
        p.box("emit_b", (-0.70, 0.70), (-0.20, -0.18), (z, z + 0.012), 0)
    if not bare:
        found(p)
    # On top: a brass sky ring, a plant, a stone.
    p.lathe("metal", [(0.06, 0.985), (0.06, 0.995), (0.012, 1.005), (0.010, 1.03)], (-0.45, 0.02), 14)
    with p.pin("cargo:amber"):
        for tilt, r in ((0.0, 0.10), (1.1, 0.088), (2.2, 0.094)):
            pts = [(-0.45 + r * cos(t) * cos(tilt), 0.02 + r * cos(t) * sin(tilt), 1.125 + r * sin(t)) for t in (tau * k / 16 for k in range(16))]
            p.tube("primary", pts, 0.006, 4, True)
    p.lathe("emit_b", [(0, 1.095), (0.022, 1.105), (0.030, 1.125), (0.022, 1.145), (0, 1.155)], (-0.45, 0.02), 10, sharp=0.2)
    pot_plant(p, 0.10, 0.03, 0.985, 13, 1.3)
    rock(p, 31, 0.52, 0.03, 0.985, 0.085, "secondary", BLUE * 1.3)
    back_of(p, 1.5, b, 0.14, 0.86)
    p.light(0, -0.3, 0.8, "warm", 3, 0.3)


@fitting("cabin.telescope", (0.625, 0.625, 1.25), "Brass and white telescope on three legs, looking up to -Y", "cabin")
def _(p):
    for k in range(3):
        with p.at(0, 0, 0, tau * k / 3 + pi / 6):
            with p.pin("wood"):
                p.prism("primary", [(0.02, 0.70), (0.05, 0.70), (0.285, 0.02), (0.255, 0.02)], -0.018, 0.018, "y", 0.004)
            p.box("dark", (0.245, 0.30), (-0.025, 0.025), (0, 0.03), 0.006, shade=2)
            p.box("metal", (0.02, 0.16), (-0.007, 0.007), (0.36, 0.375), 0, shade=0.9)
    p.cylinder("metal", (0, 0), 0.055, (0.68, 0.76), 14, 0.010)
    with p.pin("cargo:amber"):
        p.lathe("primary", [(0.058, 0.70), (0.062, 0.71), (0.062, 0.725), (0.058, 0.735)], (0, 0), 14, sharp=0.5)
    p.box("metal", (-0.055, -0.035), (-0.03, 0.03), (0.75, 0.90), 0.006)
    p.box("metal", (0.035, 0.055), (-0.03, 0.03), (0.75, 0.90), 0.006)
    # The tube leans 38 degrees up, its eye end to the crew behind it.
    with p.at(0, 0, 0.86, 0, pi / 2 - 0.66):
        s = 18
        p.lathe("primary", [(0.036, -0.22), (0.038, -0.05), (0.046, 0.0), (0.050, 0.26), (0.060, 0.28), (0.060, 0.345), (0.052, 0.35), (0.050, 0.33)], (0, 0), s, sharp=0.6)
        p.lathe("accent", [(0.0465, 0.02), (0.0515, 0.022), (0.053, 0.09), (0.049, 0.092)], (0, 0), s, shade=1.2, sharp=0.6)
        with p.pin("cargo:amber"):
            for z, r in ((-0.22, 0.040), (-0.055, 0.042), (0.265, 0.056)):
                p.lathe("primary", [(r, z), (r + 0.004, z + 0.004), (r + 0.004, z + 0.016), (r, z + 0.020)], (0, 0), s, sharp=0.5)
        p.lathe("metal", [(0, -0.30), (0.018, -0.30), (0.022, -0.29), (0.022, -0.22), (0.036, -0.215)], (0, 0), 12, shade=0.6)
        p.lathe("emit_a", [(0.050, 0.335), (0, 0.342)], (0, 0), s, shade=0.5)
        with p.fine():
            with p.at(0.0, -0.075, 0):
                p.lathe("dark", [(0, -0.09), (0.013, -0.09), (0.013, 0.07), (0.018, 0.075), (0.018, 0.10), (0, 0.10)], (0, 0), 8, shade=2.4, sharp=0.5)
                p.box("metal", (-0.006, 0.006), (0.0, 0.035), (-0.04, -0.028), 0)
                p.box("metal", (-0.006, 0.006), (0.0, 0.035), (0.03, 0.042), 0)
    p.use(0, 0.5, 0, "use")


@fitting("cabin.table.map", (1.0, 1.0, 1.15), "Map table: a glowing chart with planets that stand above it", "cabin")
def _(p):
    o = cut_rect((-0.49, 0.49), (-0.49, 0.49), 0.14)
    p.loft("dark", [(0, inset(o, 0.14)), (0.07, inset(o, 0.14))], 0, 1, 1, (), "d")
    p.loft("primary", [(0.06, inset(o, 0.12)), (0.12, inset(o, 0.10)), (0.50, inset(o, 0.16)), (0.66, inset(o, 0.03)), (0.70, o), (0.76, o)], 0.012, 2, 1, (), "u")
    p.caps.pop()
    q, r = o, inset(o, 0.07)
    for i in range(8):
        j = (i + 1) % 8
        p.face("secondary", [(*q[i], 0.76), (*q[j], 0.76), (*r[j], 0.765), (*r[i], 0.765)], shade=BLUE)
        p.face("dark", [(*r[j], 0.735), (*r[i], 0.735), (*r[i], 0.765), (*r[j], 0.765)])
    p.face("emit_a", [(*c, 0.735) for c in r], shade=0.12)
    for k, rad in enumerate((0.12, 0.21, 0.30, 0.385)):
        n = 16 if p.lod else 32
        a, c = ring(rad, n), ring(rad - 0.007, n)
        for i in range(n):
            j = (i + 1) % n
            p.face("emit_a", [(*a[i], 0.7365), (*a[j], 0.7365), (*c[j], 0.7365), (*c[i], 0.7365)], shade=0.5)
    for i in range(-4, 5):
        if i:
            x = i * 0.085
            p.plate("emit_a", x - 0.0012, -0.40, x + 0.0012, 0.40, 0.736, 0, "top", 0.3)
            p.plate("emit_a", -0.40, x - 0.0012, 0.40, x + 0.0012, 0.736, 0, "top", 0.3)
    # Sun and planets float above the glass on thin lines.
    ball = lambda slot, x, y, z, s, shade: p.lathe(slot, [(0, z - s), (s * 0.7, z - s * 0.7), (s, z), (s * 0.7, z + s * 0.7), (0, z + s)], (x, y), 12, shade=shade, sharp=0.2)
    ball("emit_b", 0, 0, 0.93, 0.055, 1.0)
    for rad, a, s, z in ((0.21, 0.6, 0.026, 0.90), (0.30, 2.7, 0.036, 0.96), (0.385, 4.5, 0.030, 0.91)):
        x, y = rad * cos(a), rad * sin(a)
        with p.breathe("core.1"):
            ball("emit_a", x, y, z, s, 0.9)
        p.box("emit_a", (x - 0.0015, x + 0.0015), (y - 0.0015, y + 0.0015), (0.737, z - s), 0, shade=0.4)
    for side in range(4):
        with p.at(0, 0, 0, side * pi / 2):
            panel(p, *(("secondary", -0.24, 0.17, 0.24, 0.46, -0.385, 0.05, 0.02, 0.010, BLUE) if side % 2 else ("accent", -0.24, 0.17, 0.24, 0.46, -0.385, 0.05, 0.02, 0.010, 1.1)))
            strip(p, "emit_a", (-0.32, -0.4915), (0.32, -0.4915), 0.722, 0.018)
    p.light(0, 0, 1.0, "emit_a", 6, 0.3)
    p.use(0, -0.9, 0, "use")


# ---- the command post of a bridge: a half ring round the pilot's chair -----------------------------------------
# A front piece and one side piece for both sides. Together 3 x 2.25 m; the chair stands in a free 1 x 1 m.
# Outline of the desk from the inner edge (0) to the outside (1), and height.
POST = [(0.92, 0.0), (0.92, 0.10), (1.0, 0.16), (1.0, 0.98), (0.93, 1.20), (0.84, 1.24), (0.78, 1.22), (0.60, 0.80), (0.56, 0.79), (0.53, 0.755), (0.03, 0.655), (0.0, 0.62), (0.03, 0.575), (0.34, 0.52), (0.34, 0.0)]
POST_PAINT = ["dark", "metal", "primary", "primary", "primary", "secondary", "dark", "dark", "primary", "dark", "primary", "secondary", "dark", "dark"]


def post(p, joints, screens, closed=()):
    """Sweeps the desk along `joints`, pairs of an inner and an outer point. `screens`: what each part shows."""
    at = lambda j, u, z: Vector((joints[j][0][0] + (joints[j][1][0] - joints[j][0][0]) * u, joints[j][0][1] + (joints[j][1][1] - joints[j][0][1]) * u, z))

    def quad(slot, k, a, b, c, d, out, shade=1.0, lift=0.0):
        """Between two points of the outline: a, b along the part from 0 to 1, c, d (u, z) from low to high."""
        f = lambda t, uz: at(k, *uz).lerp(at(k + 1, *uz), t)
        pts = [f(a, c), f(b, c), f(b, d), f(a, d)]
        n = (pts[1] - pts[0]).cross(pts[2] - pts[0]).normalized()
        mid = sum((at(j, u, 0) for j in (k, k + 1) for u in (0, 1)), Vector()) / 4
        want = {"up": Vector((0, 0, 1)), "down": Vector((0, 0, -1))}.get(out) or Vector((pts[0].x - mid.x, pts[0].y - mid.y, 0))
        if n.dot(want) < 0:
            pts, n = pts[::-1], -n
        p.face(slot, [q + n * lift for q in pts], shade=shade)

    mix = lambda a, b, t: (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
    for k in range(len(joints) - 1):
        for i, slot in enumerate(POST_PAINT):
            a, b = POST[i], POST[i + 1]
            quad(slot, k, 0, 1, a, b, "up" if 4 <= i <= 9 else "down" if i == 12 else "side", BLUE if slot == "secondary" else 1.0)
        back0, back1 = POST[2], POST[3]
        quad("secondary", k, 0.0, 1.0, mix(back0, back1, 0.10), mix(back0, back1, 0.52), "side", BLUE, 0.004)
        quad("accent", k, 0.0, 1.0, mix(back0, back1, 0.56), mix(back0, back1, 0.63), "side", 1.1, 0.004)
        quad("emit_a", k, 0.0, 1.0, mix(back0, back1, 0.86), mix(back0, back1, 0.89), "side", 0.9, 0.004)
        quad("emit_a", k, 0.0, 1.0, mix(POST[0], POST[1], 0.35), mix(POST[0], POST[1], 0.65), "side", 0.5, 0.003)
        # A soft light under the edge, and air slots before the knees.
        quad("emit_a", k, 0.0, 1.0, mix(POST[12], POST[13], 0.30), mix(POST[12], POST[13], 0.42), "down", 0.5, 0.003)
        with p.fine():
            for i in range(3):
                quad("metal", k, 0.2, 0.8, mix(POST[14], POST[13], 0.62 + i * 0.09), mix(POST[14], POST[13], 0.66 + i * 0.09), "side", 0.7, 0.003)
        # The screen, and what it shows.
        lo, hi = POST[7], POST[6]
        s = lambda slot, a, b, c, d, shade, lift: quad(slot, k, a, b, mix(lo, hi, c), mix(lo, hi, d), "up", shade, lift)
        kind = screens[k]
        s("emit_a", 0.06, 0.94, 0.07, 0.93, 0.13, 0.004)
        s("emit_a", 0.10, 0.90, 0.84, 0.88, 0.8, 0.006)
        if kind == "chart":  # the way ahead: rings, a line and the ship
            for r in (0.40, 0.27, 0.14):
                ringed(p, at, k, lo, hi, mix, r, 0.45)
            s("emit_b", 0.485, 0.515, 0.42, 0.50, 1.0, 0.008)
            for a, c in ((0.24, 0.62), (0.70, 0.30), (0.62, 0.70)):
                s("emit_a", a, a + 0.035, c, c + 0.05, 1.0, 0.007)
        elif kind == "bars":
            for i, h in enumerate((0.42, 0.60, 0.34, 0.52, 0.25, 0.46)):
                s("emit_b" if i == 1 else "emit_a", 0.15 + i * 0.122, 0.23 + i * 0.122, 0.16, 0.16 + h, 0.9, 0.006)
        elif kind == "list":
            for i, w in enumerate((0.55, 0.38, 0.62, 0.30, 0.48)):
                s("emit_a", 0.14, 0.20, 0.68 - i * 0.12, 0.74 - i * 0.12, 1.0, 0.006)
                s("emit_b" if i == 3 else "emit_a", 0.25, 0.25 + w, 0.68 - i * 0.12, 0.74 - i * 0.12, 0.5, 0.006)
        elif kind == "wave":
            y = (0.40, 0.55, 0.32, 0.66, 0.36, 0.50, 0.44, 0.60, 0.40)
            for i in range(8):
                lo_, hi_ = sorted((y[i], y[i + 1]))
                s("emit_a", 0.14 + i * 0.09, 0.14 + i * 0.09 + 0.05, lo_, hi_ + 0.03, 0.9, 0.006)
            s("emit_a", 0.12, 0.88, 0.17, 0.19, 0.4, 0.006)
        # Keys and dials on the slope.
        lo, hi = POST[10], POST[9]
        t = lambda slot, a, b, c, d, shade, lift: quad(slot, k, a, b, mix(lo, hi, c), mix(lo, hi, d), "up", shade, lift)
        t("metal", 0.05, 0.95, 0.10, 0.90, 0.5, 0.003)
        wide = (joints[k][0][0] - joints[k + 1][0][0]) ** 2 + (joints[k][0][1] - joints[k + 1][0][1]) ** 2 > 0.12
        n = 9 if wide else 4
        for row, (c, d) in enumerate(((0.20, 0.36), (0.44, 0.60))):
            for i in range(n):
                a = 0.12 + i * 0.76 / n
                lit = (i * 5 + row * 3 + k * 2) % 7
                slot, shade = {0: ("emit_a", 0.9), 3: ("emit_b", 1.0)}.get(lit, ("primary", 0.8))
                with p.fine():
                    t(slot, a, a + 0.52 / n, c, d, shade, 0.012)
        t("emit_a", 0.12, 0.88, 0.70, 0.80, 0.45, 0.005)
    for j, side in closed:
        # The free end: a plate that follows the outline.
        pts = [at(j, u, z) for u, z in POST]
        away = (at(j, 0.5, 0) - at(j - 1 if j else 1, 0.5, 0)).normalized()
        c = Vector((0, 0, 0))
        area = sum((pts[i].cross(pts[(i + 1) % len(pts)]) for i in range(len(pts))), c)
        if area.dot(away) < 0:
            pts = pts[::-1]
        p.face("primary", pts)
        for slot, a, b, c_, d, lift, shade in (("secondary", 0.44, 0.92, 0.16, 0.60, 0.004, BLUE), ("emit_a", 0.62, 0.66, 0.66, 0.74, 0.004, 1.0)):
            q = [at(j, a, c_), at(j, b, c_), at(j, b, d), at(j, a, d)]
            if (q[1] - q[0]).cross(q[2] - q[0]).dot(away) < 0:
                q = q[::-1]
            p.face(slot, [v + away * lift for v in q], shade=shade)


def ringed(p, at, k, lo, hi, mix, r, shade):
    """A ring on a screen, flat on its glass."""
    a, b = at(k, *lo).lerp(at(k + 1, *lo), 0.5), at(k, *hi).lerp(at(k + 1, *hi), 0.5)
    mid, up = (a + b) / 2, (b - a).normalized()
    across = (at(k + 1, *lo) - at(k, *lo)).normalized()
    n = across.cross(up)
    if n.z < 0:
        n, across = -n, -across
    m = 12 if p.lod else 24
    size = (b - a).length
    q = lambda i, s: mid + (across * cos(tau * i / m) + up * sin(tau * i / m)) * s * size + n * 0.007
    for i in range(m):
        p.face("emit_a", [q(i, r), q(i + 1, r), q(i + 1, r - 0.025), q(i, r - 0.025)], shade=shade)


def bend(steps, x=0.5, y0=0.0):
    """Joints of the round corner to the right, from the front to the side."""
    return [((x + 0.5 * sin(a), y0 + 0.5 * cos(a)), (x + 1.0 * sin(a), y0 + 1.0 * cos(a))) for a in (pi / 2 * i / steps for i in range(steps + 1))]


@fitting("cabin.command.front", (3.0, 1.0, 1.25), "Command post, front: a round desk with five screens before the pilot; two side pieces close the half ring", "cabin")
def _(p):
    right = bend(3, 0.5, -0.5)
    left = [((-i[0], i[1]), (-o[0], o[1])) for i, o in right[::-1]]
    joints = left + right
    post(p, joints, ["list", "bars", "wave", "chart", "bars", "wave", "list"], ((0, 0), (7, 0)))
    p.light(0, 0.0, 1.0, "emit_a", 6, 0.35)


@fitting("cabin.command.side", (1.25, 0.5, 1.25), "Command post, side: a straight desk with two screens; the same piece stands left and right", "cabin")
def _(p):
    x = (-0.625, 0.0, 0.625)
    post(p, [((v, -0.25), (v, 0.25)) for v in x], ["wave", "chart"], ((0, 0), (2, 0)))
    p.light(0, -0.1, 1.0, "emit_a", 4, 0.25)


# ---- care: small sick bays -------------------------------------------------------------------------------------
@fitting("cabin.table.operating", (0.9375, 1.8125, 1.15), "Operating table: teal pad, tray with tools, an arm with a white lamp", "cabin", "medical")
def _(p):
    p.box("dark", (-0.24, 0.24), (-0.42, 0.42), (0, 0.06), 0.008, skip="d")
    p.box("primary", (-0.28, 0.28), (-0.46, 0.46), (0.05, 0.14), 0.02, 2)
    p.cbox("metal", (-0.16, 0.16), (-0.24, 0.24), (0.13, 0.46), 0.04, 0.010, 1, 0.8)
    p.box("primary", (-0.33, 0.33), (-0.86, 0.86), (0.45, 0.53), 0.02, 2)
    for s in (-1, 1):
        with p.at(0, 0, 0, s * pi / 2):
            strip(p, "emit_a", (-0.62, -0.332), (0.62, -0.332), 0.48, 0.022)
        p.box("metal", (s * 0.345 - 0.012, s * 0.345 + 0.012), (-0.70, 0.70), (0.53, 0.556), 0.004, shade=1.1)
    with p.pin("medical"):
        for y0, y1 in ((-0.85, -0.29), (-0.28, 0.40), (0.41, 0.85)):
            p.box("accent", (-0.315, 0.315), (y0, y1), (0.525, 0.60), 0.03, 2, 0.95)
    soft(p, "paper", "primary", (-0.20, 0.20), (0.55, 0.80), (0.595, 0.655), 0.03)
    # Tray at the left: steel tools on a green cloth.
    p.tube("metal", fillet([(-0.41, -0.10, 0.10), (-0.41, -0.10, 0.70)], 0.01), 0.013, 6)
    p.box("metal", (-0.42, -0.26), (-0.12, -0.08), (0.08, 0.11), 0.004, shade=0.8)
    p.box("metal", (-0.465, -0.30), (-0.30, 0.10), (0.70, 0.716), 0.004, shade=1.1)
    with p.pin("medical"):
        p.plate("trim", -0.455, -0.29, -0.31, 0.09, 0.7165, 0, "top", 0.9)
    with p.fine():
        for k in range(6):
            y = -0.26 + k * 0.055
            p.box("metal", (-0.44, -0.335), (y, y + 0.010), (0.717, 0.724), 0, shade=1.5)
            p.box("dark", (-0.44, -0.40), (y - 0.002, y + 0.012), (0.717, 0.727), 0, shade=3)
    # Lamp on its arm at the right.
    p.box("primary", (0.36, 0.46), (0.20, 0.34), (0, 0.24), 0.014, 2)
    p.tube("metal", fillet([(0.41, 0.27, 0.22), (0.41, 0.27, 1.13), (0.10, 0.12, 1.13)], 0.07), 0.017, 7)
    p.lathe("primary", [(0.0, 1.075), (0.150, 1.075), (0.158, 1.085), (0.14, 1.115), (0.03, 1.135), (0, 1.135)], (0.06, 0.10), 18, sharp=0.6)
    with p.pin("lamp"):
        for k in range(5):
            a = tau * k / 5
            c = ring(0.036, 10, 0, (0.06 + 0.085 * cos(a), 0.10 + 0.085 * sin(a)))
            p.face("emit_a", [(*q, 1.0735) for q in c[::-1]])
        c = ring(0.034, 10, 0, (0.06, 0.10))
        p.face("emit_a", [(*q, 1.0735) for q in c[::-1]])
    with p.at(0, -0.86, 0, 0):
        medmark(p, 0, 0.49, 0.034, -0.0015)
    p.use(0, 0, 180, "lie")
    p.solid((-0.45, -0.88, 0.46, 0.88, 0.62))
    p.light(0.06, 0.1, 1.05, "cool", 8, 0.1)


@fitting("cabin.camera", (0.25, 0.25, 2.0), "Camera on a post at the wall, for the screens of the ship", "cabin")
def _(p):
    # Foot, post and cable; the back is against the wall.
    p.box("dark", (-0.125, 0.125), (-0.125, 0.125), (0, 0.05), 0.012, 1, skip="d")
    p.box("primary", (-0.105, 0.105), (-0.095, 0.12), (0.045, 0.26), 0.022, 2, skip="d")
    p.box("accent", (-0.107, 0.107), (-0.097, 0.10), (0.20, 0.225), 0.005)
    p.box("metal", (-0.055, 0.055), (0.0, 0.11), (0.25, 1.84), 0.014, 1, STEEL)
    for z in (0.62, 1.12, 1.56):
        p.box("primary", (-0.075, 0.075), (-0.015, 0.12), (z, z + 0.09), 0.012, 1)
    p.tube("dark", fillet([(0.085, 0.06, 0.24), (0.085, 0.06, 1.72), (0.02, 0.06, 1.80)], 0.03), 0.014, 6)
    # A knee that carries the head clear of the post.
    p.prism("trim", [(0.11, 1.66), (0.11, 1.98), (-0.14, 1.98), (-0.17, 1.93), (-0.02, 1.66)], -0.06, 0.06, "x", 0.014, 2)
    p.cylinder("metal", (0, -0.10), 0.07, (1.88, 1.99), 14, 0.01, STEEL, bottom=True)
    with p.at(0, -0.10, 1.86, 0, 0.42):
        p.box("dark", (-0.125, 0.125), (-0.24, 0.20), (-0.12, 0.04), 0.025, 2)
        p.prism("primary", [(-0.16, -0.03), (-0.16, 0.06), (-0.105, 0.115), (0.105, 0.115), (0.16, 0.06), (0.16, -0.03)], -0.30, 0.18, "y", 0.02, 2)
        p.box("secondary", (-0.105, 0.105), (-0.14, 0.12), (0.11, 0.128), 0.006, skip="d")
        p.box("accent", (-0.163, 0.163), (0.03, 0.08), (-0.028, 0.05), 0.005)
        with p.at(0, -0.24, -0.04, 0, pi / 2):
            p.lathe("metal", [(0.10, 0.0), (0.10, 0.075), (0.082, 0.085), (0.082, 0.05), (0, 0.05)], sides=18, shade=STEEL * 1.6)
            p.lathe("emit_a", [(0.080, 0.052), (0.078, 0.066), (0.060, 0.066), (0.058, 0.052)], sides=18)
            p.lathe("dark", [(0.055, 0.05), (0.048, 0.072), (0.02, 0.082), (0, 0.084)], sides=14)


@fitting("cabin.screen.wall", (2.0, 0.25, 1.5625), "Wall screen on two arms, two tiles wide, for a camera or a page of the ship", "cabin")
def _(p):
    x, z, w, h = glass = -0.80, 0.535, 1.60, 0.90
    wall_case(p, 0.125, glass, out=0.22, gap=0.06, arm=0.125, cable=False)
    p.light(0, -0.4, z + h / 2, "cool", 4, 0.3)


@fitting("cabin.scanner", (2.5, 0.5, 1.6), "Wall scanner: a wide screen with a body outline, two arms and a chart", "cabin", "medical")
def _(p):
    f, b = -0.10, 0.24
    p.box("dark", (-1.18, 1.18), (f + 0.04, b - 0.01), (0, 0.10), 0, skip="d")
    p.box("primary", (-1.24, 1.24), (f, b), (0.09, 0.62), 0.02, 2)
    for i in range(4):
        x = -1.22 + i * 0.612
        panel(p, "secondary", x, 0.13, x + 0.604, 0.56, f, 0.05, 0.02, 0.010, 1.5)
    p.prism("primary", octagon(-1.24, 0.60, 1.24, 1.58, (0, 0, 0.12, 0.12)), 0.02, b, "y", 0.02, 2)
    p.prism("dark", octagon(-0.78, 0.70, 0.78, 1.46, 0.06), 0.0, 0.03, "y", 0.010, 1, 1.6)
    y = -0.0015
    p.plate("emit_a", -0.74, 0.74, 0.74, 1.42, y, 0.04, shade=0.10)
    # A lying body in light: head, chest, arms, legs.
    fig = lambda pts, k=0.55: p.flat("emit_a", pts, 0, y - 0.0015, 0, shade=k)
    fig(ring(0.075, 14, 0, (-0.50, 1.08)), 0.9)
    fig([(-0.40, 0.98), (0.02, 1.0), (0.02, 1.16), (-0.40, 1.18)])
    fig([(-0.38, 1.20), (-0.02, 1.23), (-0.02, 1.27), (-0.38, 1.25)])
    fig([(-0.38, 0.91), (-0.02, 0.89), (-0.02, 0.93), (-0.38, 0.96)])
    fig([(0.04, 1.09), (0.56, 1.10), (0.56, 1.16), (0.04, 1.16)])
    fig([(0.04, 1.0), (0.56, 1.0), (0.56, 1.06), (0.04, 1.07)])
    with p.pin("mark"):
        p.flat("emit_a", ring(0.03, 10, 0, (-0.27, 1.10)), 0, y - 0.003)
    for k in range(9):
        x = -0.68 + k * 0.17
        p.plate("emit_a", x, 0.78, x + 0.003, 1.38, y - 0.0008, 0, shade=0.25)
    for x in (-1.13, 0.86):
        p.plate("dark", x - 0.02, 0.86, x + 0.29, 1.40, 0.0185, 0.03, shade=1.6)
        screen(p, x, 0.88, 0.27, 0.50, 0.017, "chart" if x < 0 else "list")
    with p.pin("medical"):
        p.box("accent", (-1.244, 1.244), (0.012, b + 0.002), (0.625, 0.66), 0)
    with p.pin("lamp"):
        p.box("emit_a", (-0.95, 0.95), (0.005, 0.03), (1.50, 1.525), 0, skip="b")
    # Two folded arms with heads.
    for s in (-1, 1):
        p.tube("metal", fillet([(s * 0.70, 0.0, 0.67), (s * 0.70, -0.13, 0.67), (s * 0.46, -0.17, 0.80)], 0.04), 0.020, 7)
        p.box("primary", (s * 0.46 - 0.07, s * 0.46 + 0.07), (-0.235, -0.13), (0.76, 0.87), 0.02, 2)
        p.box("emit_a", (s * 0.46 - 0.045, s * 0.46 + 0.045), (-0.242, -0.23), (0.80, 0.825), 0, skip="b")
    medmark(p, 0, 0.345, 0.12, f - 0.022)
    back_of(p, 2.48, b, 0.16, 1.42)
    p.light(0, -0.5, 1.2, "emit_a", 6, 0.4)
    p.use(0, -0.6, 0, "staff")


@fitting("cabin.stretcher", (0.9375, 1.875, 0.95), "Stretcher on wheels: teal pad, straps, folded blanket, rails", "cabin", "medical")
def _(p):
    for x in (-0.30, 0.30):
        for y in (-0.62, 0.62):
            p.cylinder("dark", (x, y), 0.055, (0, 0.10), 10, 0.010, 2)
            p.box("metal", (x - 0.02, x + 0.02), (y - 0.02, y + 0.02), (0.09, 0.17), 0, shade=0.8, skip="du")
    p.box("primary", (-0.34, 0.34), (-0.70, 0.70), (0.15, 0.20), 0.014, 2)
    for s in (-1, 1):
        for d in (-1, 1):
            p.tube("metal", [(s * 0.27, d * 0.52, 0.19), (s * 0.27, -d * 0.40, 0.42)], 0.016, 6, caps=False)
    p.box("primary", (-0.36, 0.36), (-0.91, 0.91), (0.41, 0.46), 0.016, 2)
    with p.pin("safety"):
        for s in (-1, 1):
            a, c = sorted((s * 0.362, s * 0.355))
            p.box("primary", (a, c), (-0.70, 0.70), (0.422, 0.445), 0)
    with p.pin("medical"):
        p.box("accent", (-0.34, 0.34), (-0.89, 0.36), (0.455, 0.54), 0.035, 2, 0.95)
        with p.at(0, 0.36, 0.455, 0, 0.35):
            p.box("accent", (-0.34, 0.34), (0.0, 0.54), (0.0, 0.085), 0.035, 2, 1.05)
    with p.at(0, 0.36, 0.455, 0, 0.35):
        soft(p, "paper", "primary", (-0.22, 0.22), (0.24, 0.50), (0.08, 0.14), 0.03)
    for y in (-0.52, -0.05):
        p.box("dark", (-0.345, 0.345), (y - 0.025, y + 0.025), (0.50, 0.545), 0.006, shade=2)
        p.box("metal", (-0.04, 0.04), (y - 0.032, y + 0.032), (0.543, 0.555), 0.004, shade=1.2)
    soft(p, "cargo:red", "primary", (-0.26, 0.26), (-0.84, -0.60), (0.535, 0.60), 0.025)
    for s in (-1, 1):
        p.tube("metal", fillet([(s * 0.40, -0.38, 0.43), (s * 0.40, -0.38, 0.70), (s * 0.40, 0.28, 0.70), (s * 0.40, 0.28, 0.43)], 0.06), 0.015, 6)
        p.box("metal", (s * 0.38 - 0.025, s * 0.38 + 0.025), (-0.40, 0.30), (0.42, 0.44), 0.004, shade=0.8)
    p.tube("metal", fillet([(-0.26, -0.90, 0.44), (-0.26, -0.925, 0.60), (0.26, -0.925, 0.60), (0.26, -0.90, 0.44)], 0.05), 0.014, 6)
    p.use(0, 0, 180, "lie")
    p.solid((-0.42, -0.93, 0.42, 0.93, 0.6))


# ---- one for each faction -----------------------------------------------------------------------------------------
@fitting("cabin.tree", (1.5, 1.5, 2.15), "A small tree in a round pale planter with gold rims and a warm ring of light", "cabin")
def _(p):
    n = 28
    p.lathe("dark", [(0.52, 0), (0.52, 0.06)], (0, 0), n)
    p.lathe("primary", [(0.50, 0.05), (0.60, 0.07), (0.70, 0.28), (0.735, 0.44), (0.735, 0.50), (0.62, 0.50), (0.60, 0.44)], (0, 0), n, sharp=0.75)
    p.caps.pop()  # the soil closes it
    p.lathe("accent", [(0.737, 0.445), (0.748, 0.455), (0.748, 0.485), (0.737, 0.495), (0.737, 0.445)], (0, 0), n, shade=1.2, sharp=0.5)
    p.lathe("accent", [(0.618, 0.088), (0.634, 0.095), (0.642, 0.12), (0.636, 0.13), (0.618, 0.088)], (0, 0), n, shade=1.2, sharp=0.5)
    p.lathe("emit_b", [(0.672, 0.205), (0.687, 0.235)], (0, 0), n)
    soil(p, ring(0.61, n), 0.44)
    r = Random(8)
    with p.pin("leaf"):
        for k in range(9):
            a, q = tau * k / 9 + r.uniform(-0.2, 0.2), r.uniform(0.34, 0.50)
            rosette(p, 40 + k, ((6, 0.15, 0.030, 0.12, 0.07, ("primary", "secondary", "accent")[k % 3], 1.0),), (q * cos(a), q * sin(a), 0.43))
        for a in (0.4, 2.3, 4.6):
            limb(p, [(0.22 * cos(a), 0.22 * sin(a), 0.42), (0.08 * cos(a), 0.08 * sin(a), 0.50), (0, 0, 0.70)], 0.025, 0.05, 5)
        limb(p, [(0, 0, 0.42), (0.05, 0.02, 0.85), (-0.05, -0.02, 1.20), (0, 0, 1.55)], 0.065, 0.035, 8)
        clouds = [(0.0, 0.0, 1.76, 0.46)]
        for a, q, z, s in ((0.4, 0.36, 1.50, 0.34), (2.4, 0.36, 1.58, 0.32), (4.4, 0.34, 1.44, 0.35)):
            limb(p, [(0, 0, 1.0), (q * 0.5 * cos(a), q * 0.5 * sin(a), 1.25), (q * cos(a), q * sin(a), z)], 0.030, 0.014, 5)
            clouds.append((q * cos(a), q * sin(a), z, s))
        crown(p, 17, clouds, 0.22)
    # Golden fruit between the leaves.
    for k in range(9):
        a, v = k * 2.4, 0.25 + 0.075 * k
        x, y, z = 0.44 * cos(a), 0.44 * sin(a), 1.24 + v * 0.75
        p.lathe("accent", [(0, z - 0.035), (0.026, z - 0.022), (0.034, z), (0.022, z + 0.026), (0, z + 0.032)], (x, y), 8, shade=1.3, sharp=0.2)
    p.light(0, -0.85, 0.3, "emit_b", 4, 0.3)
    p.solid((-0.70, -0.45, 0.70, 0.45, 0.55), (-0.45, -0.70, 0.45, 0.70, 0.55), (-0.1, -0.1, 0.1, 0.1, 2.0))


@fitting("cabin.crystal", (1.5, 1.5, 2.1), "The singing crystal: tall shards on a dark stone, rings of light that breathe", "cabin")
def _(p):
    n = 28
    p.lathe("dark", [(0.60, 0), (0.60, 0.05)], (0, 0), n)
    p.lathe("primary", [(0.56, 0.045), (0.70, 0.06), (0.73, 0.10), (0.73, 0.17), (0.69, 0.21), (0.55, 0.21), (0.53, 0.17)], (0, 0), n, sharp=0.75)
    p.lathe("emit_a", [(0.7315, 0.120), (0.7315, 0.150)], (0, 0), n)
    disc(p, "dark", 0, 0, 0.17, 0.54, 1.6, n)
    for k in range(6):
        with p.at(0, 0, 0, tau * k / 6 + 0.26):
            p.box("accent", (0.545, 0.70), (-0.05, 0.05), (0.19, 0.225), 0.010, 1, 1.2)
    q = Random(5)
    with p.pin("cargo:dark"):
        for k in range(8):
            a = tau * k / 8 + q.uniform(-0.2, 0.2)
            rock(p, 60 + k, 0.36 * cos(a), 0.36 * sin(a), 0.165, q.uniform(0.09, 0.14), "primary", 0.8)
    for x, y, r, h, lean, tone in ((0, 0, 0.155, 1.88, (0.03, 0.02), 1.0), (0.22, 0.06, 0.105, 1.36, (0.10, 0.04), 0.9), (-0.20, 0.10, 0.10, 1.18, (-0.12, 0.06), 0.9),
                                   (0.02, -0.23, 0.095, 1.02, (0.02, -0.14), 1.0), (-0.21, -0.15, 0.075, 0.76, (-0.13, -0.09), 0.8), (0.23, -0.17, 0.07, 0.66, (0.14, -0.10), 0.8),
                                   (0.08, 0.27, 0.075, 0.80, (0.05, 0.15), 0.9), (0.36, -0.02, 0.05, 0.42, (0.12, 0.0), 0.7), (-0.35, 0.0, 0.05, 0.40, (-0.12, -0.01), 0.7)):
        with p.breathe("ion"):
            shard(p, x, y, 0.17, r, h, lean, "emit_a", tone, 6, q.uniform(0, 1))
    p.light(0, -0.5, 1.0, "emit_a", 10, 0.4)
    p.solid((-0.70, -0.45, 0.70, 0.45, 1.0), (-0.45, -0.70, 0.45, 0.70, 1.0), (-0.2, -0.2, 0.2, 0.2, 1.9))
