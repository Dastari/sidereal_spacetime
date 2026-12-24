"""The small and medium sizes of the machines in components.py (#858), in the same design. The size can be read from
the machine: a battery has one, two or four cells, a computer one low rack, one tall rack or two, a pump one drum or two,
a fuel store one standing tank, one lying tank or two. The others are the same shape with fewer parts. Lines come up in
front of the body and go into a block at its foot.

A ship has 2.31 m between its floor and the underside of its roof: no machine that stands inside may be higher than
2.20 m with everything on it, whatever the envelope of the component says."""

from math import atan2, cos, pi, sin

from components import NAVY, fan, foot_lamp, louvres, machine, plinth, sides_of, taps, turns
from forms import armour, cut_rect, fillet, ring, screen, slashes, ticks


def marks(p, half, z, h, y, sides=(1, 2, 3)):
    for i in sides:
        with p.at(0, 0, 0, i * pi / 2):
            ticks(p, -half, z, 2 * half, h, -y - 0.0015)


def reactor(p, component, half, c, r, n, z, rods, brace):
    """z: top of the plinth, top of the block, light from and to, crown, top. brace: half width of a corner brace."""
    top, block, low, high, crown, end = z
    turn = pi / n
    plinth(p, (-half, half), (-half, half), top, half * 0.22)
    front = c[1] - r - 0.02
    p.cbox("secondary", (-half + 0.07, half - 0.07), (front, half - 0.05), (top, block), half * 0.24, 0.02, 1, NAVY, "d")
    core, mid = r * 0.9, (low + high) / 2
    p.lathe("emit_a", [(core, low), (core, mid - 0.05)], c, n, turn, shade=0.4)
    p.lathe("emit_a", [(core, mid - 0.05), (core, mid + 0.05)], c, n, turn)
    p.lathe("emit_a", [(core, mid + 0.05), (core, high)], c, n, turn, shade=0.4)
    for a in (low, high - 0.07):
        p.lathe("metal", [(core, a), (core + 0.04, a), (core + 0.04, a + 0.07), (core, a + 0.07)], c, n, turn, shade=0.45)
    p.lathe("primary", [(r * 0.95, block - 0.01), (r, block + 0.05), (r, low - 0.07), (r * 0.95, low), (core, low)], c, n, turn)
    p.lathe("primary", [(core, high), (r * 0.95, high), (r, high + 0.07), (r, crown - 0.07), (r * 0.94, crown), (r * 0.80, crown + 0.012)], c, n, turn)
    p.lathe("accent", [(r - 0.001, high + 0.12), (r + 0.011, high + 0.13), (r + 0.011, high + 0.19), (r - 0.001, high + 0.20)], c, n, turn)
    # The crown: armoured deck, a sunk ring of light, and the drives of the control rods.
    ringed = r * 0.52
    p.lathe("secondary", [(r * 0.82, crown), (r * 0.82, crown + 0.05), (r * 0.79, crown + 0.08), (ringed, crown + 0.08)], c, n, turn, shade=NAVY)
    p.lathe("emit_a", [(ringed, crown + 0.065), (ringed * 0.88, crown + 0.065)], c, n, turn)
    p.lathe("metal", [(ringed * 0.88, crown + 0.05), (ringed * 0.88, crown + 0.11), (ringed * 0.82, crown + 0.13), (0, crown + 0.13)], c, n, turn, shade=0.5)
    many, far, wide = rods
    for i in range(many + (many > 5)):
        a = 2 * pi * i / many + pi / many
        at = (c[0] + far * cos(a), c[1] + far * sin(a)) if i < many else c
        p.lathe("primary", [(wide, crown + 0.12), (wide, end - 0.06), (wide * 0.8, end - 0.045)], at, 8, pi / 8)
        p.lathe("secondary", [(wide * 0.8, end - 0.05), (wide * 0.6, end), (0, end)], at, 8, pi / 8, shade=NAVY)
    # A brace on every corner: it stands off the core and grips the crown.
    b = brace
    with p.at(c[0], c[1]):
        for i in range(4):
            with p.at(0, 0, 0, pi / 4 + i * pi / 2):
                out = -r * 1.27
                p.loft("secondary", [(block - 0.02, cut_rect((-b * 1.3, b * 1.3), (out, -r * 0.97), b * 0.4)), (crown - 0.10, cut_rect((-b, b), (-r * 1.16, -r * 0.985), b * 0.35)), (crown + 0.10, cut_rect((-b, b), (-r * 1.10, -r * 0.96), b * 0.35))], 0.014, 1, NAVY)
                p.box("secondary", (-b, b), (-r * 1.04, -r * 0.74), (crown + 0.0, crown + 0.10), 0.018, 1, NAVY)
                p.box("accent", (-b * 0.72, b * 0.72), (-r * 1.01, -r * 0.77), (crown + 0.095, crown + 0.115), 0.0, skip="d")
                rise = crown - 0.08 - block
                with p.at(0, out, block - 0.02, 0, -(r * 0.11) / rise):
                    p.plate("dark", -b * 0.42, rise * 0.14, b * 0.42, rise * 0.86, -0.0025, 0.02, shade=1.2, steps=1)
                    p.plate("emit_b", -b * 0.2, rise * 0.18, b * 0.2, rise * 0.82, -0.004, 0.0)
    taps(p, component, top, (top + block) / 2 + 0.03, front + 0.10)


def desk(p, y, out, z, wide):
    """Work place on the left side: a screen in a hood."""
    with p.at(0, 0, 0, -pi / 2):
        with p.at(-y, 0):
            h = wide * 0.75
            p.prism("primary", [(-out + 0.26, z - 0.11), (-out, z - 0.11), (-out, z), (-out + 0.11, z + h + 0.05), (-out + 0.28, z + h + 0.05)][::-1], -wide / 2 - 0.045, wide / 2 + 0.045, "x", 0.02)
            p.box("secondary", (-0.10, 0.10), (-out + 0.06, -out + 0.28), (z - 0.46, z - 0.09), 0.016, shade=NAVY, skip="d")
            with p.at(0, -out, z, 0, -atan2(0.11, h + 0.05)):
                p.plate("dark", -wide / 2, 0.02, wide / 2, h + 0.02, -0.002, 0.025, shade=1.0, steps=1)
                screen(p, -wide / 2 + 0.025, 0.04, wide - 0.05, h - 0.04, -0.0035, "chart")


@machine("reactor.sm", (1.8, 1.8, 1.9), "Small reactor: one band of light round the core, three rod drives, four braces")
def _(p):
    reactor(p, "reactor.sm", 0.87, (0, 0.14), 0.61, 14, (0.20, 0.40, 0.66, 1.26, 1.62, 1.90), (3, 0.13, 0.075), 0.085)
    marks(p, 0.42, 0.13, 0.06, 0.87)
    foot_lamp(p, -0.55, 0.55, 0.135, -0.87)


@machine("reactor.md", (2.8, 2.8, 2.6), "Medium reactor: one band of light round the core, four rod drives, four braces, a screen")
def _(p):
    reactor(p, "reactor.md", 1.37, (0, 0.13), 1.00, 18, (0.24, 0.47, 0.76, 1.46, 1.87, 2.19), (4, 0.25, 0.105), 0.14)
    marks(p, 0.62, 0.135, 0.08, 1.37)
    foot_lamp(p, -0.8, 0.8, 0.15, -1.37)
    desk(p, 0.13, 1.23, 0.92, 0.46)


@machine("reactor.lg", (3.8, 3.8, 3.2), "Large reactor, low enough for a ship: one band of light round the core, seven rod drives, four braces, a screen")
def _(p):
    reactor(p, "reactor.lg", 1.87, (0, 0.10), 1.44, 22, (0.28, 0.50, 0.80, 1.48, 1.88, 2.19), (6, 0.40, 0.12), 0.19)
    marks(p, 0.80, 0.135, 0.10, 1.87)
    foot_lamp(p, -0.9, 0.9, 0.17, -1.87)
    desk(p, 0.10, 1.70, 0.98, 0.52)
    with p.fine():
        for i in range(12):
            a = 2 * pi * (i + 0.5) / 12
            p.lathe("metal", [(0.036, 1.955), (0.030, 1.985), (0, 1.985)], (0.96 * cos(a), 0.10 + 0.96 * sin(a)), 5, shade=0.8)


def cell(p, y, w, d, z0, z1, back):
    """One cell of a battery bank with its charge lamps, as in the large one."""
    p.cbox("primary", (-w, w), (y - d, y + d), (z0, z1 - 0.14), 0.07, 0.02, skip="d")
    p.cbox("secondary", (-w - 0.012, w + 0.012), (y - d - 0.012, y + d + 0.012), (z1 - 0.22, z1), 0.08, 0.03, 1, NAVY)
    p.cbox("accent", (-w - 0.010, w + 0.010), (y - d - 0.010, y + d + 0.010), (z1 - 0.36, z1 - 0.29), 0.075, 0, skip="du")
    for s in (-1, 1):
        p.lathe("metal", [(0.065, z1 - 0.01), (0.065, z1 + 0.05), (0, z1 + 0.05)], (s * 0.19, y), 6, shade=0.8)
    low, step = z0 + 0.36, (z1 - 0.42 - z0 - 0.36) / 5
    for turn in (0, pi) if back else (0,):
        with p.at(0, 0, 0, turn):
            face = (y if not turn else -y) - d
            p.plate("dark", -0.22, low - 0.05, 0.22, low + 5 * step + 0.02, face - 0.0015, 0.05, shade=1.2, steps=1)
            for m in range(5):
                p.plate("emit_a", -0.165, low + m * step, 0.165, low + (m + 0.6) * step, face - 0.003, 0, shade=0.4 if m < 4 else 0.12)


def cell_sides(p, ys, w, z0, z1):
    """Cooling plates on the left and the right."""
    for s in (-1, 1):
        with p.at(0, 0, 0, s * pi / 2):
            for y in ys:
                a = y * s
                p.plate("metal", a - 0.17, z0 + 0.16, a + 0.17, z1 - 0.42, -w - 0.0015, 0.04, shade=0.75, steps=1)
                with p.fine():
                    louvres(p, a - 0.11, z1 - 0.72, a + 0.11, z1 - 0.48, -w - 0.003, 4)


@machine("battery.sm", (0.9, 0.9, 1.4), "Small battery bank: one cell, charge lamps in front, a red bus bar on top")
def _(p):
    plinth(p, (-0.425, 0.425), (-0.425, 0.425), 0.18, 0.10)
    cell(p, 0.15, 0.385, 0.245, 0.18, 1.27, True)
    cell_sides(p, (0.15,), 0.385, 0.18, 1.27)
    p.box("accent", (-0.29, 0.29), (0.10, 0.20), (1.315, 1.385), 0.016)
    taps(p, "battery.sm", 0.18, 0.38, -0.05)
    foot_lamp(p, -0.26, 0.26, 0.118, -0.425)
    marks(p, 0.24, 0.112, 0.05, 0.425)


@machine("battery.md", (0.9, 1.8, 1.6), "Medium battery bank: two cells one behind the other, charge lamps on both ends, red bus bars on top")
def _(p):
    plinth(p, (-0.425, 0.425), (-0.87, 0.87), 0.20, 0.10)
    ys = (-0.17, 0.51)
    for y in ys:
        cell(p, y, 0.385, 0.315, 0.20, 1.47, y > 0)
        p.box("accent", (-0.29, 0.29), (y - 0.055, y + 0.055), (1.515, 1.585), 0.016)
    # The second window looks forward only where a gap would show it; the bar in the middle joins both cells.
    p.box("accent", (-0.055, 0.055), (-0.12, 0.46), (1.52, 1.58), 0.0)
    cell_sides(p, ys, 0.385, 0.20, 1.47)
    taps(p, "battery.md", 0.20, 0.42, -0.44)
    foot_lamp(p, -0.26, 0.26, 0.135, -0.87)
    with p.at(0, 0, 0, pi):
        ticks(p, -0.24, 0.115, 0.48, 0.06, -0.8715)
    for s in (-1, 1):
        with p.at(0, 0, 0, s * pi / 2):
            ticks(p, -0.45, 0.115, 0.9, 0.06, -0.4265)


def wheel(p, x, y, z, r):
    """The red wheel of a valve, lying."""
    p.lathe("metal", [(0.022, z - 0.10), (0.022, z + 0.01), (0, z + 0.01)], (x, y), 6, shade=0.8)
    with p.pin("cargo:red"):
        p.tube("primary", [(x + r * cos(2 * pi * i / 10), y + r * sin(2 * pi * i / 10), z) for i in range(10)], 0.017, 5, closed=True)
        for i in range(3):
            a = 2 * pi * i / 3
            p.tube("primary", [(x, y, z), (x + r * cos(a), y + r * sin(a), z)], 0.011, 4, caps=False)


def level(p, x0, x1, z0, z1, y, n, full):
    """How much fuel there is, in amber."""
    p.plate("dark", x0, z0, x1, z1, y - 0.0015, 0.03, shade=1.1, steps=1)
    step = (x1 - x0 - 0.06) / n
    for i in range(n):
        p.plate("emit_b", x0 + 0.03 + i * step + step * 0.15, z0 + 0.06, x0 + 0.03 + (i + 0.85) * step, z1 - 0.06, y - 0.003, 0, shade=1.0 if i < full else 0.3)


@machine("fuel-tank.sm", (0.9, 0.9, 1.3), "Small fuel tank: one standing tank in a cradle, a valve on top, a gauge in front")
def _(p):
    plinth(p, (-0.425, 0.425), (-0.425, 0.425), 0.18, 0.10)
    c, r, n = (0, 0.10), 0.30, 16
    t = pi / n
    p.lathe("metal", [(0.27, 0.17), (0.27, 0.25), (0.24, 0.29)], c, n, t, shade=0.55)
    p.lathe("primary", [(0.20, 0.25), (0.27, 0.30), (r, 0.38), (r, 0.90), (0.27, 1.01), (0.17, 1.08), (0.10, 1.095)], c, n, t)
    for z in (0.42, 0.80):
        p.lathe("accent", [(r - 0.002, z), (r + 0.012, z + 0.012), (r + 0.012, z + 0.088), (r - 0.002, z + 0.10)], c, n, t)
    p.lathe("metal", [(0.12, 1.075), (0.12, 1.13), (0.09, 1.16), (0, 1.16)], c, 10, shade=0.6)
    wheel(p, *c, 1.25, 0.13)
    # The cradle: three posts that hold the tank.
    for x, y in ((-0.30, -0.08), (0.30, -0.08), (-0.27, 0.33), (0.27, 0.33)):
        p.box("secondary", (x - 0.055, x + 0.055), (y - 0.05, y + 0.05), (0.17, 0.66), 0.014, 1, NAVY, "d")
    # Foot of the tank with the gauge: the line goes in under it.
    p.prism("secondary", [(-0.02, 0.17), (-0.135, 0.17), (-0.135, 0.33), (-0.235, 0.52), (-0.235, 0.80), (-0.16, 0.86), (-0.02, 0.86)][::-1], -0.19, 0.19, "x", 0.016, 1, NAVY)
    level(p, -0.15, 0.15, 0.56, 0.77, -0.235, 4, 3)
    taps(p, "fuel-tank.sm", 0.18, 0.30, -0.10)
    foot_lamp(p, -0.26, 0.26, 0.118, -0.425)
    marks(p, 0.24, 0.112, 0.05, 0.425)


@machine("fuel-tank.md", (1.9, 1.9, 1.3), "Medium fuel tank: one lying tank in saddles, a valve and a gauge in front of it")
def _(p):
    plinth(p, (-0.92, 0.92), (-0.92, 0.92), 0.20, 0.16)
    y, z, r, n = 0.29, 0.745, 0.50, 16
    t = pi / n
    with p.at(0, y, z, 0, 0, pi / 2):
        p.lathe("primary", [(0, -0.88), (0.27, -0.85), (0.43, -0.76), (r, -0.60), (r, 0.60), (0.43, 0.76), (0.27, 0.85), (0, 0.88)], (0, 0), n, t)
        for s in (-0.46, 0.46):
            p.lathe("accent", [(r - 0.002, s - 0.075), (r + 0.013, s - 0.06), (r + 0.013, s + 0.06), (r - 0.002, s + 0.075)], (0, 0), n, t)
        for s in (-0.60, 0.60):
            p.lathe("metal", [(r - 0.004, s - 0.03), (r + 0.011, s), (r - 0.004, s + 0.03)], (0, 0), n, t, shade=0.6, sharp=0.2)
    for x in (-0.46, 0.46):
        p.prism("secondary", [(y - 0.55, 0.19), (y + 0.55, 0.19), (y + 0.55, 0.42), (y + 0.43, 0.52), (y + 0.27, 0.31), (y - 0.27, 0.31), (y - 0.43, 0.52), (y - 0.55, 0.42)], x - 0.11, x + 0.11, "x", 0.02, 1, NAVY)
    # Valve block in front; the amber line goes from it over the tank.
    p.cbox("secondary", (-0.21, 0.21), (-0.52, -0.20), (0.20, 0.58), 0.05, 0.02, 1, NAVY, "d")
    p.lathe("metal", [(0.07, 0.57), (0.07, 0.62), (0, 0.62)], (0, -0.38), 8, shade=0.6)
    wheel(p, 0, -0.38, 0.70, 0.13)
    with p.pin("cargo:amber"):
        p.tube("primary", fillet([(-0.62, -0.20, 0.30), (-0.62, -0.42, 0.30), (-0.62, -0.42, 0.86), (-0.62, -0.12, 0.86)], 0.10, False, 2), 0.045, 8)
        p.tube("primary", fillet([(-0.20, -0.42, 0.42), (-0.62, -0.42, 0.42)], 0.05, False, 1), 0.045, 8, caps=False)
    p.lathe("metal", [(0.13, 1.22), (0.13, 1.265), (0.10, 1.285), (0, 1.285)], (0, y), 12, shade=0.6)
    # Gauge on the tank, to the right of the valve.
    front = y - r
    p.prism("secondary", [(front + 0.14, 0.60), (front - 0.055, 0.60), (front - 0.055, 0.98), (front + 0.02, 1.05), (front + 0.18, 1.05)][::-1], 0.18, 0.78, "x", 0.02, 1, NAVY)
    level(p, 0.23, 0.73, 0.65, 0.94, front - 0.055, 6, 4)
    taps(p, "fuel-tank.md", 0.20, 0.36, -0.46)
    marks(p, 0.55, 0.115, 0.06, 0.92)
    foot_lamp(p, -0.6, 0.6, 0.135, -0.92)
    with p.fine():
        for s in (-1, 1):
            with p.at(0, 0, 0, s * pi / 2):
                slashes(p, y * s - 0.17, 0.66, 0.17, -0.8815)


def pump(p, x, y, r, z, n):
    """A drum with a band of light and a fan on top. z: foot, light from and to, top."""
    foot, low, high, top = z
    p.lathe("metal", [(r + 0.02, foot - 0.01), (r + 0.02, foot + 0.06), (r, foot + 0.08)], (x, y), n, shade=0.55)
    p.lathe("primary", [(r - 0.02, foot + 0.06), (r, foot + 0.10), (r, low - 0.03), (r - 0.02, low + 0.005)], (x, y), n)
    p.lathe("emit_a", [(r - 0.035, low), (r - 0.035, high)], (x, y), n, shade=0.4)
    p.lathe("primary", [(r - 0.02, high - 0.005), (r, high + 0.03), (r, top - 0.18), (r - 0.01, top - 0.15)], (x, y), n)
    p.lathe("accent", [(r - 0.001, high + 0.07), (r + 0.010, high + 0.08), (r + 0.010, high + 0.14), (r - 0.001, high + 0.15)], (x, y), n)
    p.lathe("secondary", [(r - 0.01, top - 0.17), (r + 0.02, top - 0.14), (r + 0.02, top - 0.09)], (x, y), n, shade=NAVY)
    fan(p, x, y, top, r + 0.02)


@machine("coolant-pump.sm", (0.8, 0.8, 0.9), "Small coolant pump: one drum with a fan on top")
def _(p):
    plinth(p, (-0.375, 0.375), (-0.375, 0.375), 0.16, 0.09)
    p.cbox("secondary", (-0.36, 0.36), (-0.09, 0.355), (0.16, 0.32), 0.10, 0.016, 1, NAVY, "d")
    pump(p, 0, 0.13, 0.215, (0.32, 0.50, 0.58, 0.89), 14)
    for x in (-0.26, 0.26):
        p.box("secondary", (x - 0.03, x + 0.03), (0.09, 0.17), (0.31, 0.77), 0, 1, NAVY, "d")
    # Blue: the two lines of the cooling water leave the drum here.
    with p.pin("cargo:blue"):
        p.tube("primary", fillet([(-0.31, 0.24, 0.31), (-0.31, 0.24, 0.46), (-0.16, 0.18, 0.46)], 0.05, False, 1), 0.035, 6)
        p.tube("primary", fillet([(0.31, 0.24, 0.31), (0.31, 0.24, 0.46), (0.16, 0.18, 0.46)], 0.05, False, 1), 0.035, 6)
    taps(p, "coolant-pump.sm", 0.16, 0.28, -0.04)
    foot_lamp(p, -0.22, 0.22, 0.108, -0.375)
    marks(p, 0.20, 0.106, 0.04, 0.375)


@machine("coolant-pump.md", (0.9, 0.9, 1.2), "Medium coolant pump: two slim drums with fans on top, a gauge between them")
def _(p):
    plinth(p, (-0.425, 0.425), (-0.425, 0.425), 0.18, 0.10)
    p.cbox("secondary", (-0.41, 0.41), (-0.09, 0.405), (0.18, 0.40), 0.10, 0.018, 1, NAVY, "d")
    for x in (-0.215, 0.215):
        pump(p, x, 0.17, 0.165, (0.40, 0.66, 0.75, 1.19), 12)
    p.box("secondary", (-0.09, 0.09), (-0.05, 0.36), (0.39, 0.92), 0.016, 1, NAVY, "d")
    p.plate("dark", -0.07, 0.56, 0.07, 0.86, -0.0515, 0.02, shade=1.1, steps=1)
    with p.pin("screen"):
        p.plate("emit_a", -0.05, 0.59, 0.05, 0.83, -0.053, 0.01, shade=0.1, steps=1)
        for i in range(3):
            p.plate("emit_a", -0.04 + i * 0.03, 0.61, -0.02 + i * 0.03, 0.66 + 0.05 * (i * 2 % 3), -0.0545, 0, shade=0.9)
    with p.pin("cargo:blue"):
        p.tube("primary", [(-0.10, 0.17, 0.98), (0.10, 0.17, 0.98)], 0.045, 8, caps=False)
    taps(p, "coolant-pump.md", 0.18, 0.31, -0.04)
    foot_lamp(p, -0.26, 0.26, 0.118, -0.425)
    marks(p, 0.24, 0.112, 0.05, 0.425)


def shield(p, c, r, z, n, coils, steps):
    """Armoured shells round glowing coils. r: widest part of the shells; z: foot, top of the shells, top."""
    foot, shoulder, top = z
    h = shoulder - foot
    drum = r * 0.76
    p.lathe("dark", [(drum, foot), (drum, foot + h * 0.86), (r * 0.55, shoulder - 0.01)], c, n, shade=1.4)
    for i in range(coils):
        a = foot + h * (0.17 + 0.62 * i / (coils - 1))
        if p.lod:
            p.lathe("emit_a", [(drum + 0.02, a), (drum + 0.02, a + 0.07)], c, n, shade=0.4)
        for k in range(0 if p.lod else 4):
            p.lathe("emit_a", [(drum, a - 0.004), (drum + 0.028, a + 0.014), (drum + 0.028, a + 0.062), (drum, a + 0.08)], c, 2, k * pi / 2 - 0.36, 0.72, 0.4)
    out = [(r * 0.89, foot + h * 0.03), (r * 0.98, foot + h * 0.24), (r, foot + h * 0.45), (r * 0.94, foot + h * 0.72), (r * 0.65, shoulder)]
    back = [(r * 0.57, shoulder - 0.05), (r * 0.83, foot + h * 0.67), (r * 0.84, foot + h * 0.27), (r * 0.80, foot + h * 0.03)]
    shell = [*out, *back, out[0]]
    wide = 0.36 * pi
    for i in range(4):
        a = pi / 4 + i * pi / 2 - wide / 2
        p.lathe("primary", shell, c, steps, a, wide, sharp=0.7)
        for t, way in ((a, -1), (a + wide, 1)):
            q = [(c[0] + s * cos(t), c[1] + s * sin(t), v) for s, v in shell[:-1]]
            p.face("secondary", q if way < 0 else q[::-1], shade=NAVY)
        k = lambda v: next(r0 + (r1 - r0) * (v - z0) / (z1 - z0) for (r0, z0), (r1, z1) in zip(out, out[1:]) if z0 <= v <= z1) + 0.007
        z0, z1 = foot + h * 0.27, foot + h * 0.40
        p.lathe("accent", [(k(z0) - 0.007, z0), (k(z0), z0 + 0.004), (k(z1), z1 - 0.004), (k(z1) - 0.007, z1)], c, steps, a + 0.02, wide - 0.04)
    e = top - shoulder
    p.lathe("secondary", [(r * 0.54, shoulder - 0.03), (r * 0.60, shoulder + 0.01), (r * 0.60, shoulder + e * 0.40), (r * 0.55, shoulder + e * 0.52), (r * 0.42, shoulder + e * 0.52)], c, n, shade=NAVY)
    p.lathe("metal", [(r * 0.42, shoulder + e * 0.48), (r * 0.42, shoulder + e * 0.66), (r * 0.37, shoulder + e * 0.74), (r * 0.33, shoulder + e * 0.74)], c, n, shade=0.7)
    p.lathe("emit_a", [(r * 0.33, shoulder + e * 0.72), (r * 0.24, shoulder + e * 0.88), (r * 0.12, top - 0.004), (0, top)], c, 12, shade=0.4)


@machine("shield-generator.sm", (0.9, 0.9, 1.4), "Small shield generator: four armoured shells round glowing coils, an emitter on top")
def _(p):
    plinth(p, (-0.425, 0.425), (-0.425, 0.425), 0.18, 0.10)
    p.cbox("secondary", (-0.41, 0.41), (-0.09, 0.405), (0.18, 0.36), 0.10, 0.018, 1, NAVY, "d")
    shield(p, (0, 0.12), 0.295, (0.36, 1.18, 1.40), 12, 3, 3)
    taps(p, "shield-generator.sm", 0.18, 0.31, -0.04)
    foot_lamp(p, -0.26, 0.26, 0.118, -0.425)
    marks(p, 0.24, 0.112, 0.05, 0.425)


@machine("shield-generator.md", (1.8, 1.8, 1.9), "Medium shield generator: four armoured shells round glowing coils, an emitter on top, two coils behind")
def _(p):
    plinth(p, (-0.87, 0.87), (-0.87, 0.87), 0.20, 0.18)
    p.cbox("secondary", (-0.82, 0.82), (-0.52, 0.82), (0.20, 0.42), 0.20, 0.02, 1, NAVY, "d")
    shield(p, (0, 0.13), 0.63, (0.42, 1.60, 1.90), 16, 4, 5)
    for x in (-0.66, 0.66):
        p.cylinder("primary", (x, 0.66), 0.115, (0.41, 0.72), 8, 0.025)
        p.lathe("emit_a", [(0.09, 0.72), (0.09, 0.78)], (x, 0.66), 8, shade=0.4)
        p.cylinder("accent", (x, 0.66), 0.115, (0.77, 0.84), 8, 0.02, bottom=True)
    taps(p, "shield-generator.md", 0.20, 0.33, -0.42)
    foot_lamp(p, -0.55, 0.55, 0.135, -0.87)
    marks(p, 0.5, 0.115, 0.06, 0.87)


def intake(p, x, y, z, r, n=14):
    """The fan that draws the air in, on the front."""
    with p.at(x, y, z, 0, pi / 2):
        # In this frame Z points out of the front.
        p.lathe("secondary", [(r, -0.01), (r, 0.03), (r - 0.02, 0.045), (r - 0.06, 0.045), (r - 0.08, 0.012)], (0, 0), n, shade=NAVY)
        p.flat("dark", ring(r - 0.06, 8 if p.lod else n), 0, 0, 0.012, "top")
        q = r - 0.09
        turns(p, "blower", (0, 0, 0.03), q)
        for i in range(6):
            t = i * pi / 3
            at = lambda s, u, h: (s * cos(t + u), s * sin(t + u), h)
            p.face("metal", [at(0.04, 0, 0.018), at(q, 0, 0.018), at(q, 0.6, 0.032), at(0.04, 1.0, 0.028)], shade=0.7)
        p.lathe("accent", [(0.055, 0.018), (0.048, 0.045), (0, 0.05)], (0, 0), 8)


def algae(p, xs, x0, x1, y, z0, z1):
    """Tubes of green water between a foot and a head, lit from behind."""
    p.box("dark", (x0 + 0.02, x1 - 0.02), (y - 0.012, y + 0.04), (z0 + 0.04, z1 - 0.04), 0.0, shade=1.3, skip="b")
    for a, b in ((z0, z0 + 0.10), (z1 - 0.10, z1)):
        p.box("secondary", (x0, x1), (y - 0.12, y + 0.02), (a, b), 0.018, 1, NAVY, "b")
    level = z0 + (z1 - z0) * 0.72
    for a in xs:
        with p.pin("signal"):
            p.box("emit_a", (a - 0.020, a + 0.020), (y - 0.024, y - 0.012), (z0 + 0.10, z1 - 0.10), 0, shade=0.4, skip="bdu")
        with p.pin("leaf"):
            p.lathe("accent", [(0.082, z0 + 0.08), (0.082, level)], (a, y - 0.024), 8, pi - 0.05, pi + 0.1)
        p.lathe("glass", [(0.087, level), (0.087, z1 - 0.08)], (a, y - 0.024), 8, pi - 0.05, pi + 0.1)


def air_body(p, x, y, z0, z1):
    p.cbox("primary", x, y, (z0, z1), 0.09, 0.026, 1, skip="d")
    p.cbox("secondary", (x[0] + 0.04, x[1] - 0.04), (y[0] + 0.03, y[1] - 0.03), (z1 - 0.01, z1 + 0.09), 0.08, 0.022, 1, NAVY, "d")
    p.cbox("accent", (x[0] - 0.008, x[1] + 0.008), (y[0] - 0.008, y[1] + 0.008), (z1 - 0.19, z1 - 0.12), 0.092, 0, skip="du")


def air_sides(p, x, y, z0, z1, two):
    for i, frame, half, out in sides_of(p, x, y):
        if not i:
            continue
        with frame:
            split = two and i == 2
            for s in (-0.47, 0.47) if split else (0.0,):
                w, m = half * (0.40 if split else 0.62), s * half
                armour(p, "primary", m - w, z0 + 0.10, m + w, z1 - 0.28, 0.05, out, out - 0.014, 0.009, 1, 1.0)
                louvres(p, m - w * 0.7, z1 - 0.74, m + w * 0.7, z1 - 0.40, out - 0.0155, 5)


@machine("life-support.sm", (0.9, 0.9, 1.8), "Small air plant: a fan in front, one on top, and green tubes that make the air")
def _(p):
    plinth(p, (-0.425, 0.425), (-0.425, 0.425), 0.18, 0.10)
    x, y = (-0.41, 0.41), (-0.10, 0.41)
    air_body(p, x, y, 0.18, 1.60)
    fan(p, 0, 0.155, 1.79, 0.21, 8, "primary")
    intake(p, 0, y[0], 1.185, 0.205)
    algae(p, (-0.20, 0.0, 0.20), -0.34, 0.34, y[0], 0.50, 0.94)
    air_sides(p, x, y, 0.18, 1.60, False)
    taps(p, "life-support.sm", 0.18, 0.36, -0.06)
    foot_lamp(p, -0.26, 0.26, 0.118, -0.425)
    marks(p, 0.24, 0.112, 0.05, 0.425)


@machine("life-support.md", (1.8, 0.9, 2.0), "Medium air plant: a big fan in front, two on top, and green tubes that make the air")
def _(p):
    plinth(p, (-0.87, 0.87), (-0.37, 0.37), 0.18, 0.10)
    x, y = (-0.84, 0.84), (-0.10, 0.355)
    air_body(p, x, y, 0.18, 1.80)
    for a in (-0.40, 0.40):
        fan(p, a, 0.13, 1.99, 0.205, 8, "primary")
    intake(p, 0.38, y[0], 1.06, 0.35, 16)
    algae(p, (-0.60, -0.40, -0.20), -0.74, -0.06, y[0], 0.56, 1.52)
    with p.pin("signal"):
        for i in range(3):
            p.plate("emit_a", 0.28 + i * 0.08, 0.58, 0.32 + i * 0.08, 0.62, y[0] - 0.0015, 0.0)
    air_sides(p, x, y, 0.18, 1.80, True)
    taps(p, "life-support.md", 0.18, 0.38, -0.06)
    foot_lamp(p, -0.55, 0.55, 0.118, -0.37)
    with p.at(0, 0, 0, pi):
        ticks(p, -0.6, 0.112, 1.2, 0.05, -0.3715)


def rack(p, component, top, drawers):
    """One rack of drawers with running lamps, cooled through the top."""
    plinth(p, (-0.425, 0.425), (-0.425, 0.425), 0.16, 0.10)
    x, y = (-0.41, 0.41), (-0.10, 0.41)
    p.cbox("primary", x, y, (0.16, top - 0.12), 0.09, 0.028, 1, skip="d")
    p.cbox("secondary", (-0.33, 0.33), (-0.02, 0.34), (top - 0.13, top - 0.03), 0.07, 0.025, 1, NAVY, "d")
    p.cbox("accent", (x[0] - 0.008, x[1] + 0.008), (y[0] - 0.008, y[1] + 0.008), (top - 0.30, top - 0.24), 0.092, 0, skip="du")
    for i in range(5):
        p.plate("dark", -0.24, 0.02 + i * 0.058, 0.24, 0.05 + i * 0.058, top - 0.0285, 0, "top", 1.2)
    low = 0.49
    high = low + 0.065 * 2 + drawers * 0.151 - 0.033
    p.box("secondary", (-0.33, 0.33), (-0.135, -0.02), (low, high), 0.022, 1, NAVY, "b")
    for i in range(drawers):
        z = low + 0.065 + i * 0.151
        p.box("dark", (-0.285, 0.285), (-0.158, -0.13), (z, z + 0.118), 0.010, 1, 1.5, "b")
        for k in range(4):
            on = (i * 5 + k * 3 + drawers) % 7
            p.plate("emit_a" if on < 5 else "emit_b", -0.24 + k * 0.075, z + 0.045, -0.19 + k * 0.075, z + 0.073, -0.1595, 0, shade=1.0 if on % 2 else 0.4)
        with p.fine():
            p.plate("metal", 0.10, z + 0.05, 0.24, z + 0.068, -0.1595, 0, shade=1.0)
    for i, frame, half, out in sides_of(p, x, y):
        if not i:
            continue
        with frame:
            w = half * 0.62
            armour(p, "primary", -w, 0.26, w, top - 0.40, 0.05, out, out - 0.012, 0.008, 1, 1.0)
            louvres(p, -w * 0.66, 0.36, w * 0.66, 0.66, out - 0.0135, 5)
    taps(p, component, 0.16, 0.34, -0.06)
    foot_lamp(p, -0.26, 0.26, 0.105, -0.425)


@machine("computer-core.sm", (0.9, 0.9, 1.2), "Small computer: one low rack of drawers with running lamps")
def _(p):
    rack(p, "computer-core.sm", 1.18, 2)


@machine("computer-core.md", (0.9, 0.9, 1.9), "Medium computer: one tall rack of drawers with running lamps")
def _(p):
    rack(p, "computer-core.md", 1.88, 6)
