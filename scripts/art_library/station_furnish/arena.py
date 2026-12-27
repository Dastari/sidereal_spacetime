"""What says at the first look: here one trains and fights, here one drinks, here a guild has its seat.

The two lit fighters, the bag and the mat of the Proving Ground, its cups, the bottle wall of a bar, and the long
banner with the mark of the station's faction (the same planet as on its ships and signs)."""

from math import cos, pi, radians, sin
from random import Random

from forms import GRAPHITE, STEEL, bar_lamp, cut_rect, fillet, fitting, octagon, ring, studs

RED, BLUE, GOLD = "cargo:red", "cargo:blue", "cargo:amber"

# Somebody who aims, looking to +X, one metre and a half high: head, body, arm and gun, two legs.
FIGURE = [
    [(-0.17, 0.62), (0.12, 0.62), (0.21, 1.00), (-0.14, 1.04)],
    [(0.10, 0.86), (0.50, 0.90), (0.50, 1.00), (0.17, 1.00)],
    [(0.48, 0.80), (0.57, 0.80), (0.60, 0.92), (0.80, 0.92), (0.80, 1.02), (0.48, 1.02)],
    [(-0.03, 0.60), (0.12, 0.60), (0.38, 0.38), (0.26, 0.28)],
    [(0.26, 0.36), (0.39, 0.36), (0.36, 0.12), (0.23, 0.12)],
    [(0.22, 0.11), (0.22, 0.03), (0.48, 0.03), (0.46, 0.09), (0.37, 0.11)],
    [(-0.17, 0.60), (-0.05, 0.60), (-0.25, 0.27), (-0.37, 0.33)],
    [(-0.37, 0.31), (-0.26, 0.25), (-0.43, 0.10), (-0.53, 0.16)],
    [(-0.55, 0.15), (-0.45, 0.10), (-0.32, 0.03), (-0.56, 0.03)],
]


def fighter(side, light, slot, body):
    @fitting(f"sign.fighter.{side}", (1.7, 0.24, 1.5), "Lit sign on the wall: somebody who aims, in the colour of one corner; the other one looks back at them", "combat")
    def _(p):
        k = 1 if side == "l" else -1
        for x in (-0.5, 0.5):
            p.box("metal", (x - 0.06, x + 0.06), (0.02, 0.12), (0.30, 1.20), 0.01, shade=GRAPHITE * 1.6, skip="b")
        with p.pin(body):
            p.prism("primary", octagon(-0.83, 0.02, 0.83, 1.48, 0.20), -0.06, 0.05, "y", 0.035, 2)
        p.prism("dark", octagon(-0.75, 0.10, 0.75, 1.40, 0.16), -0.075, -0.05, "y", 0.008, 1, 0.8)
        with p.pin(light):
            # Two slanted beams behind the figure, then the figure itself.
            for a in (-0.62, -0.42):
                q = [(a, 0.16), (a + 0.09, 0.16), (a + 0.47, 1.34), (a + 0.38, 1.34)]
                p.flat(slot, q if k > 0 else [(-x, z) for x, z in q[::-1]], 0, -0.0765, shade=0.05)
            for q in FIGURE:
                q = [(x * 0.92 - 0.06, z * 0.98 + 0.12) for x, z in q]
                p.flat(slot, q if k > 0 else [(-x, z) for x, z in q[::-1]], 0, -0.079, shade=0.45)
            p.flat(slot, ring(0.135, 14, 0, (k * -0.01, 1.255)), 0, -0.079, shade=0.45)
        studs(p, [(x, z) for x in (-0.68, 0.68) for z in (0.13, 1.37)], -0.06, 0.02)
        p.light(0, -0.6, 0.7, light if light != "screen" else (0.25, 0.5, 1.0), 3, 0.4)
        p.solid()


fighter("l", "signal", "emit_b", RED)
fighter("r", "screen", "emit_a", BLUE)


@fitting("bag.punch", (1.1, 1.3, 2.3), "Heavy bag on a stand: weights on the foot, a padded post, gloves on a hook", "combat")
def _(p):
    # The foot, open to the front, with a weight on each leg.
    for s in (-1, 1):
        p.box("metal", (s * 0.42 - 0.05, s * 0.42 + 0.05), (-0.45, 0.60), (0, 0.10), 0.015, shade=GRAPHITE * 1.8, skip="d")
        with p.at(s * 0.42, 0.30, 0.10):
            p.lathe("dark", [(0.15, 0), (0.15, 0.09), (0.05, 0.09)], (0, 0), 12, shade=1.8)
            p.lathe("accent", [(0.05, 0.08), (0.05, 0.12), (0, 0.12)], (0, 0), 8)
    p.box("metal", (-0.47, 0.47), (0.44, 0.60), (0.02, 0.13), 0.015, shade=GRAPHITE * 1.8, skip="d")
    p.box("primary", (-0.08, 0.08), (0.44, 0.60), (0.10, 2.26), 0.02, 2)
    with p.pin(RED):
        p.cbox("primary", (-0.12, 0.12), (0.40, 0.63), (0.45, 1.55), 0.05, 0.02)
    p.box("primary", (-0.07, 0.07), (-0.10, 0.50), (2.14, 2.28), 0.02, 2)
    p.prism("metal", [(0.44, 1.72), (0.44, 1.84), (0.08, 2.15), (0.0, 2.15)], -0.03, 0.03, "x", 0, 1, STEEL)
    # The bag hangs on three chains.
    top = 1.86
    p.lathe("metal", [(0.05, 2.06), (0.05, 2.15)], (0, 0), 8, shade=STEEL)
    for a in (0.5, 2.6, 4.7):
        p.tube("metal", [(0, 0, 2.08), (0.15 * cos(a), 0.15 * sin(a), top)], 0.012, 5)
    with p.pin(RED):
        p.lathe("primary", [(0, 0.60), (0.17, 0.60), (0.215, 0.66), (0.215, top - 0.05), (0.18, top), (0, top)], (0, 0), 16)
    for z in (0.74, 1.66):
        p.lathe("dark", [(0.2155, z), (0.223, z + 0.01), (0.223, z + 0.07), (0.2155, z + 0.08)], (0, 0), 16, shade=1.8)
    with p.pin("paper"):
        p.lathe("primary", [(0.2155, 1.14), (0.222, 1.15), (0.222, 1.30), (0.2155, 1.31)], (0, 0), 16)
    # A pair of gloves on its hook.
    p.box("metal", (0.08, 0.30), (0.50, 0.53), (1.60, 1.63), 0, shade=STEEL)
    with p.pin(BLUE):
        for x, z in ((0.20, 1.44), (0.31, 1.40)):
            p.cbox("primary", (x - 0.055, x + 0.055), (0.44, 0.58), (z - 0.10, z + 0.09), 0.03, 0.02)
            p.box("dark", (x - 0.045, x + 0.045), (0.46, 0.56), (z + 0.08, z + 0.16), 0.01, shade=1.8)
    p.solid((-0.47, -0.45, 0.47, 0.62, 2.28))


@fitting("mat.spar.3", (2.8, 2.8, 0.05), "Mat for training: one half red, one half blue, a ring in the middle and a mark for each of the two", "combat")
def _(p):
    p.loft("dark", [(0, cut_rect((-1.36, 1.36), (-1.36, 1.36), 0.22)), (0.03, cut_rect((-1.36, 1.36), (-1.36, 1.36), 0.22))], 0.01, 1, 1.6, (), "d")
    for s, paint in ((-1, RED), (1, BLUE)):
        half = [(0.02, -1.30), (1.10, -1.30), (1.30, -1.10), (1.30, 1.10), (1.10, 1.30), (0.02, 1.30)]
        with p.pin(paint):
            p.loft("primary", [(z, half if s > 0 else [(-x, y) for x, y in half[::-1]]) for z in (0.03, 0.042)], 0, 1, 0.9, (), "d")
    a, b = ring(0.98, 28), ring(0.89, 28)
    with p.pin("paper"):
        for i in range(28):
            j = (i + 1) % 28
            p.flat("primary", [a[i], a[j], b[j], b[i]], 0, 0, 0.0445, "top")
        for s in (-1, 1):  # where each of them stands
            x = s * 0.45
            p.flat("primary", [(x - 0.05, -0.28), (x + 0.05, -0.28), (x + 0.05, 0.28), (x - 0.05, 0.28)], 0, 0, 0.0445, "top")
    p.solid()


@fitting("mat.corner.2", (2.6, 1.6, 0.04), "Mat of one corner, in the colour of its side, with a pale line", "combat", RED)
def _(p):
    o = cut_rect((-1.28, 1.28), (-0.78, 0.78), 0.18)
    p.loft("primary", [(0, o), (0.03, o)], 0, 1, 0.9, (), "d")
    a, b = (cut_rect((-1.28 + k, 1.28 - k), (-0.78 + k, 0.78 - k), 0.18 - k * 0.6) for k in (0.09, 0.15))
    for i in range(8):
        j = (i + 1) % 8
        p.flat("accent", [a[i], a[j], b[j], b[i]], 0, 0, 0.0325, "top")
    p.solid()


def cup(p, x, y, z, h, wide=1.0):
    """A cup with two handles on a dark foot."""
    p.cbox("dark", (x - 0.075, x + 0.075), (y - 0.06, y + 0.06), (z, z + 0.06), 0.02, 0.006, 1, 1.8)
    with p.pin(GOLD):
        r = 0.095 * wide
        p.lathe("primary", [(0.055, z + 0.06), (0.018, z + 0.10), (0.018, z + h * 0.42), (r * 0.7, z + h * 0.50), (r, z + h * 0.78), (r * 1.06, z + h), (r * 0.92, z + h), (r * 0.6, z + h * 0.62), (0, z + h * 0.58)], (x, y), 10, shade=1.25)
        for s in (-1, 1):
            p.tube("primary", fillet([(x + s * r * 0.9, y, z + h * 0.92), (x + s * r * 1.75, y, z + h * 0.88), (x + s * r * 0.75, y, z + h * 0.55)], 0.03, steps=2), 0.012, 5, shade=1.25)


@fitting("case.cups.2", (2, 0.56, 2.1), "Lit case for the cups of the Proving Ground: two boards, medals on ribbons", "combat")
def _(p):
    p.box("dark", (-0.97, 0.97), (-0.18, 0.24), (0, 0.10), 0, skip="d")
    p.box("dark", (-0.95, 0.95), (0.17, 0.21), (0.10, 2.0), 0, shade=1.4, skip="b")
    for x in (-0.97, 0.97):
        p.box("primary", (x - 0.03, x + 0.03), (-0.24, 0.24), (0.06, 2.0), 0.014)
    p.box("primary", (-0.94, 0.94), (-0.24, 0.24), (0.10, 0.52), 0.02, 1)
    for x in (-0.47, 0.47):
        p.box("secondary", (x - 0.40, x + 0.40), (-0.252, -0.235), (0.16, 0.46), 0.008, shade=1.4, skip="b")
    p.cbox("primary", (-1.0, 1.0), (-0.25, 0.25), (1.96, 2.08), 0.04, 0.02, 2)
    bar_lamp(p, -0.6, 0.6, 2.02, -0.252, 0.05)
    p.box("metal", (-0.94, 0.94), (-0.18, 0.17), (1.22, 1.255), 0.006, shade=STEEL)
    for z in (1.20, 1.945):
        p.box("emit_b", (-0.90, 0.90), (0.10, 0.14), (z - 0.004, z + 0.02), 0, skip="u")
    # The lit back, so that the gold stands out in front of it.
    for z0, z1 in ((0.58, 1.14), (1.32, 1.88)):
        p.plate("emit_a", -0.90, z0, 0.90, z1, 0.168, 0.02, shade=0.10)
    cup(p, 0.0, 0.0, 0.52, 0.58, 1.5)
    cup(p, -0.62, -0.02, 0.52, 0.42, 1.15)
    cup(p, 0.62, -0.02, 0.52, 0.42, 1.15)
    for x, h in ((-0.66, 0.38), (-0.08, 0.46)):
        cup(p, x, -0.02, 1.255, h)
    # Two medals on their ribbons.
    for x, paint in ((0.42, RED), (0.70, BLUE)):
        with p.pin(paint):
            p.prism("primary", [(x - 0.06, 1.84), (x, 1.56), (x + 0.06, 1.84)][::1], 0.12, 0.145, "y", 0, 1, 1.0)
        with p.pin(GOLD), p.at(x, 0.115, 1.52, 0, pi / 2):
            p.lathe("primary", [(0, -0.02), (0.075, -0.02), (0.075, 0.02), (0, 0.02)], (0, 0), 10, shade=1.25)
    p.light(0, -0.4, 1.3, "warm", 9, 0.4)
    p.solid((-1.0, -0.25, 1.0, 0.25, 2.08))


def flask(p, x, y, z, slot, h):
    """A bottle that is only seen from across the room: six sides, a neck and a pale label."""
    p.lathe(slot, [(0.055, z), (0.055, z + h * 0.62), (0.020, z + h * 0.78), (0.020, z + h)], (x, y), 6, sharp=0.6)
    with p.fine(), p.pin("paper"):
        p.plate("primary", x - 0.032, z + h * 0.18, x + 0.032, z + h * 0.46, y - 0.0555, 0)


@fitting("bar.wall.3", (3, 0.5, 2.6), "The wall behind a bar: bottles on three lit boards between wooden posts, a cupboard below", "kitchen", "fit:warm")
def _(p):
    r = Random(75)
    p.box("dark", (-1.46, 1.46), (-0.18, 0.24), (0, 0.10), 0, skip="d")
    p.box("dark", (-1.44, 1.44), (0.19, 0.235), (0.10, 2.5), 0, shade=1.3, skip="b")
    p.box("trim", (-1.44, 1.44), (-0.22, 0.20), (0.10, 0.90), 0.015)
    for i in range(4):
        a = -1.40 + i * 0.705
        p.box("accent", (a, a + 0.68), (-0.236, -0.21), (0.16, 0.84), 0.012, shade=(0.9, 0.78, 0.95, 0.82)[i], skip="b")
        p.box("metal", (a + 0.26, a + 0.42), (-0.252, -0.232), (0.74, 0.77), 0, shade=STEEL, skip="b")
    p.cbox("primary", (-1.48, 1.48), (-0.25, 0.24), (0.89, 0.95), 0.03, 0.016, 1)
    for x in (-1.45, -0.49, 0.49, 1.45):
        p.box("trim", (x - 0.045, x + 0.045), (-0.12, 0.22), (0.94, 2.48), 0.014, shade=1.1)
    p.cbox("trim", (-1.5, 1.5), (-0.20, 0.24), (2.46, 2.58), 0.04, 0.02, 1, 1.1)
    bar_lamp(p, -1.2, 1.2, 2.52, -0.202, 0.05)
    boards = 0.95, 1.46, 1.97
    for k, z in enumerate(boards):
        if k:
            p.box("trim", (-1.42, 1.42), (-0.12, 0.20), (z - 0.035, z), 0.008)
        # Light from under each board, on the wall behind the bottles.
        p.box("emit_b", (-1.40, 1.40), (0.165, 0.188), (z + 0.002, z + 0.03), 0, skip="b")
        for a in (-0.96, 0.0, 0.96):
            p.plate("emit_b", a - 0.42, z + 0.05, a + 0.42, z + 0.44, 0.186, 0, shade=0.10)
            n = 4
            for i in range(n):
                x = a - 0.36 + (i + 0.5) * 0.72 / n + r.uniform(-0.02, 0.02)
                with p.pin(r.choice(("pack:a", "pack:b"))):
                    flask(p, x, 0.02, z, r.choice(("primary", "secondary", "accent", "trim")), r.uniform(0.30, 0.40))
    p.light(0, -0.4, 1.6, "warm", 14, 0.5)
    p.solid((-1.5, -0.25, 1.5, 0.25, 2.58))


@fitting("banner.hang.1", (1.0, 0.22, 3.1), "Long banner on a rod at the wall: the planet of the station's faction, a red hem, brass ends", "office")
def _(p):
    for x in (-0.30, 0.30):
        p.box("metal", (x - 0.03, x + 0.03), (-0.04, 0.10), (2.93, 3.02), 0.008, shade=GRAPHITE * 1.8, skip="b")
    with p.pin(GOLD):
        p.tube("primary", [(-0.46, -0.03, 2.98), (0.46, -0.03, 2.98)], 0.028, 8)
        for s in (-1, 1):
            p.cbox("primary", (s * 0.46 - 0.04, s * 0.46 + 0.04), (-0.07, 0.01), (2.94, 3.02), 0.015, 0.006)
    with p.pin(BLUE):
        p.prism("primary", [(-0.42, 2.99), (-0.42, 1.00), (0.0, 0.74), (0.42, 1.00), (0.42, 2.99)][::-1], -0.045, -0.015, "y", 0.008, 1)
    with p.pin(RED):
        # The hem follows the point below.
        for s in (-1, 1):
            q = [(0.0, 0.79), (0.40, 1.035), (0.40, 1.16), (0.0, 0.915)]
            p.flat("primary", q if s > 0 else [(-x, z) for x, z in q[::-1]], 0, -0.0465)
        p.flat("primary", [(-0.40, 2.80), (0.40, 2.80), (0.40, 2.88), (-0.40, 2.88)], 0, -0.0465)
    # The planet with its ring, as on the ships.
    c, turn = (0.0, 2.02), radians(-18)
    put = lambda a, u, v: (c[0] + u * cos(a) * cos(turn) - v * sin(a) * sin(turn), c[1] + u * cos(a) * sin(turn) + v * sin(a) * cos(turn))
    with p.pin("lamp"):
        p.flat("primary", ring(0.205, 20, 0, c), 0, -0.0465)
    n = 28
    for i in range(n):
        a, b = 2 * pi * i / n, 2 * pi * (i + 1) / n
        front = pi <= a
        if front:  # a gap of cloth, so that the ring goes round the planet
            with p.pin(BLUE):
                p.flat("primary", [put(a, 0.31, 0.070), put(b, 0.31, 0.070), put(b, 0.375, 0.115), put(a, 0.375, 0.115)][::-1], 0, -0.0480) if abs(put(a, 0.34, 0.09)[0]) < 0.2 else None
        elif abs(put(a, 0.34, 0.09)[0]) < 0.17:
            continue
        with p.pin("lamp"):
            p.flat("primary", [put(a, 0.325, 0.080), put(a, 0.365, 0.104), put(b, 0.365, 0.104), put(b, 0.325, 0.080)], 0, -0.0495)
    p.solid()
