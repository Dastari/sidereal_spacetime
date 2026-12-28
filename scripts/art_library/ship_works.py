"""What stands in the workrooms of a ship: ship_furniture.py makes models of it.

Metres, Z up, the front looks to -Y as on the stations; the ship turns it half round."""

from math import cos, pi, sin

import green
from forms import fillet, fitting, handle, octagon, panel, ring, screen, ticks


@fitting("cabin.drill", (0.75, 0.875, 1.75), "Pillar drill: a motor on a steel column, a table with a vice and a guard, a lamp on the work", "cabin")
def _(p):
    # Cast foot with four bolts, and the column with its rack.
    p.slab("dark", (-0.32, 0.32), (-0.36, 0.38), (0, 0.10), 0.07, 0.016, 1, 1.5)
    p.slab("primary", (-0.27, 0.27), (-0.31, 0.33), (0.09, 0.15), 0.05, 0.014, 1)
    for x in (-0.22, 0.22):
        for y in (-0.26, 0.28):
            p.cylinder("metal", (x, y), 0.028, (0.15, 0.172), 6, 0, shade=1.3)
    p.cylinder("metal", (0, 0.20), 0.085, (0.14, 1.46), 14, 0, shade=1.15)
    p.box("dark", (-0.022, 0.022), (0.098, 0.13), (0.30, 1.05), 0, shade=2.0)
    # The table on its collar, slots in it, and a vice with a red handle that holds the work.
    p.cylinder("accent", (0, 0.20), 0.125, (0.60, 0.78), 14, 0.012)
    p.box("secondary", (-0.075, 0.075), (-0.10, 0.14), (0.64, 0.74), 0.014)
    p.slab("metal", (-0.30, 0.30), (-0.36, 0.06), (0.74, 0.80), 0.05, 0.010, 1, 0.8)
    for x in (-0.20, 0.20):
        p.box("dark", (x - 0.014, x + 0.014), (-0.32, 0.02), (0.795, 0.803), 0, skip="d")
    p.box("secondary", (-0.15, 0.15), (-0.24, -0.06), (0.80, 0.84), 0.008)
    for x in (-0.13, 0.05):
        p.box("secondary", (x, x + 0.08), (-0.24, -0.06), (0.835, 0.92), 0.010, shade=1.4)
    p.box("metal", (-0.05, 0.05), (-0.20, -0.10), (0.84, 0.90), 0.004, shade=1.6)
    with p.pin("cargo:red"):
        p.box("primary", (0.13, 0.27), (-0.162, -0.138), (0.868, 0.892), 0.006)
        p.box("primary", (0.265, 0.285), (-0.21, -0.09), (0.868, 0.892), 0.006)
    # The head: a bevelled housing, a cowl over the belt, the motor behind, and a stripe.
    p.prism("primary", [(-0.34, 1.20), (-0.36, 1.26), (-0.36, 1.50), (-0.28, 1.60), (0.30, 1.60), (0.34, 1.54), (0.34, 1.30), (0.26, 1.20)], -0.19, 0.19, "x", 0.028, 2)
    p.prism("secondary", [(-0.31, 1.59), (-0.27, 1.68), (0.20, 1.68), (0.27, 1.59)], -0.165, 0.165, "x", 0.022, 2, 1.3)
    p.box("accent", (-0.196, 0.196), (-0.30, 0.28), (1.27, 1.31), 0)
    for side in (-1, 1):
        with p.at(0, 0, 0, side * pi / 2):
            ticks(p, -0.22 if side > 0 else 0.02, 1.38, 0.20, 0.10, -0.1935)
    with p.at(0, 0.36, 1.44, 0, pi / 2):
        p.lathe("dark", [(0, -0.02), (0.11, -0.02), (0.12, 0.0), (0.12, 0.05), (0, 0.05)], (0, 0), 14, shade=1.8)
    # Buttons on the face, a gauge, and the wheel that brings the drill down.
    p.prism("dark", octagon(-0.13, 1.35, 0.13, 1.54, 0.03), -0.372, -0.355, "y", 0.006, 1, 1.6)
    for x, paint in ((-0.07, "green"), (0.0, "red")):
        with p.pin("signal"):
            p.flat("emit_a" if paint == "green" else "emit_b", ring(0.024, 10, 0, (x, 1.44)), 0, -0.3735)
    p.flat("primary", ring(0.034, 12, 0, (0.075, 1.44)), 0, -0.3735)
    with p.at(0.205, -0.20, 1.30, pi / 2):
        for k in range(3):
            a = 2 * pi * k / 3 + 0.5
            tip = (0.17 * cos(a), 0, 0.17 * sin(a))
            p.tube("metal", [(0, 0, 0), tip], 0.011, 5, shade=1.4)
            with p.pin("cargo:red"):
                p.lathe("primary", [(0, tip[2] - 0.026), (0.024, tip[2] - 0.012), (0.024, tip[2] + 0.012), (0, tip[2] + 0.026)], (tip[0], 0), 8)
    # Spindle, chuck and drill, behind a guard that is lit amber.
    p.cylinder("metal", (0, -0.17), 0.055, (1.10, 1.22), 12, 0, shade=1.2)
    p.lathe("metal", [(0.0, 1.0), (0.026, 1.0), (0.042, 1.04), (0.042, 1.10), (0, 1.10)], (0, -0.17), 10, shade=0.7)
    p.cylinder("metal", (0, -0.17), 0.010, (0.91, 1.01), 6, 0, shade=1.8)
    with p.pin("safety"):
        p.box("primary", (-0.09, 0.09), (-0.262, -0.250), (1.16, 1.205), 0.004)
    p.face("glass", [(-0.085, -0.258, 0.98), (0.085, -0.258, 0.98), (0.085, -0.258, 1.16), (-0.085, -0.258, 1.16)])
    with p.pin("lamp"):
        p.box("emit_a", (-0.12, 0.12), (-0.30, -0.27), (1.188, 1.199), 0, skip="u")
    p.light(0, -0.25, 1.1, "cool", 3, 0.2)


@fitting("cabin.pump", (1.375, 0.875, 1.0), "A pump taken apart on its skid: motor with fins, open housing with its wheel, the lid and the bolts beside it", "cabin")
def _(p):
    for y in (-0.30, 0.30):
        p.box("dark", (-0.68, 0.68), (y - 0.05, y + 0.05), (0, 0.10), 0.012, shade=1.5)
    p.slab("primary", (-0.66, 0.66), (-0.40, 0.40), (0.09, 0.14), 0.05, 0.012, 1)
    # The motor lies along X: a ribbed body between two caps, and its terminal box.
    with p.at(0, 0.06, 0.52, 0, 0, pi / 2):
        p.lathe("secondary", [(0, -0.60), (0.20, -0.60), (0.25, -0.56), (0.25, -0.08), (0.20, -0.04), (0, -0.04)], (0, 0), 16, shade=1.4)
        for k in range(6):
            z = -0.52 + k * 0.08
            p.lathe("secondary", [(0.24, z), (0.292, z), (0.292, z + 0.030), (0.24, z + 0.030)], (0, 0), 16, shade=1.7)
        p.lathe("dark", [(0, -0.655), (0.14, -0.655), (0.19, -0.62), (0.19, -0.59), (0, -0.59)], (0, 0), 14, shade=1.8)
        p.lathe("metal", [(0, -0.05), (0.05, -0.05), (0.05, 0.08), (0, 0.08)], (0, 0), 10, shade=1.3)
    for x in (-0.50, -0.16):
        p.box("dark", (x - 0.04, x + 0.04), (-0.12, 0.24), (0.13, 0.32), 0.008, shade=1.6)
    p.box("primary", (-0.44, -0.20), (-0.03, 0.15), (0.79, 0.90), 0.014, 2)
    with p.pin("signal"):
        p.box("emit_b", (-0.40, -0.34), (0.03, 0.09), (0.898, 0.915), 0, skip="d")
    # The housing in the bright colour, open to the front: one sees the wheel in it. An outlet goes up.
    with p.at(0.34, 0, 0.50, 0, 0, 0):
        p.prism("accent", ring(0.34, 16), -0.02, 0.26, "y", 0.022, 2)
        p.prism("dark", ring(0.265, 16), -0.026, -0.018, "y", 0, 1, 1.4)
        for k in range(8):
            a = 2 * pi * k / 8 + 0.2
            p.prism("metal", ring(0.020, 6, 0, (0.30 * cos(a), 0.30 * sin(a))), -0.040, -0.018, "y", 0, 1, 1.5)
        for k in range(6):
            a = 2 * pi * k / 6
            c, s = cos(a), sin(a)
            blade = [(0.06 * c + 0.022 * s, 0.06 * s - 0.022 * c), (0.22 * c + 0.050 * s, 0.22 * s - 0.050 * c), (0.235 * c + 0.010 * s, 0.235 * s - 0.010 * c), (0.06 * c - 0.012 * s, 0.06 * s + 0.012 * c)]
            p.prism("metal", blade, -0.075, -0.022, "y", 0, 1, 1.35)
        p.prism("metal", ring(0.085, 12), -0.095, -0.020, "y", 0.010, 1, 0.9)
    p.box("accent", (0.20, 0.48), (-0.02, 0.26), (0.13, 0.30), 0.012, shade=0.8)
    p.cylinder("accent", (0.52, 0.12), 0.10, (0.62, 0.86), 12, 0.010)
    p.cylinder("metal", (0.52, 0.12), 0.145, (0.86, 0.91), 12, 0.008, shade=1.1)
    p.cylinder("dark", (0.52, 0.12), 0.075, (0.905, 0.915), 12, 0, shade=0.8)
    # The lid leans on the skid, and three bolts and a spanner lie on a red cloth.
    with p.at(-0.10, -0.335, 0.14, 0, 0.30):
        p.prism("accent", ring(0.20, 14, 0, (0, 0.20)), -0.012, 0.022, "y", 0.008, 1, 1.15)
        p.prism("metal", ring(0.07, 10, 0, (0, 0.20)), -0.030, -0.010, "y", 0.006, 1, 1.2)
    with p.pin("cargo:red"):
        p.box("primary", (-0.60, -0.30), (-0.37, -0.17), (0.139, 0.148), 0, skip="d")
    p.box("metal", (-0.57, -0.36), (-0.33, -0.30), (0.147, 0.162), 0.004, shade=1.6)
    for k in range(3):
        p.cylinder("metal", (-0.54 + k * 0.08, -0.23), 0.022, (0.147, 0.175), 6, 0, shade=1.5)


@fitting("cabin.cabinet.power", (1.0, 0.5, 2.0), "Power cabinet of a ship: two doors in its colour, meters, switches and cables to the ceiling", "cabin")
def _(p):
    p.box("dark", (-0.46, 0.46), (-0.19, 0.24), (0, 0.10), 0, skip="d", shade=1.5)
    p.box("secondary", (-0.49, 0.49), (-0.21, 0.245), (0.08, 1.90), 0.030, 2, 1.35)
    p.box("accent", (-0.494, 0.494), (-0.214, 0.245), (1.34, 1.40), 0.004)
    p.box("primary", (-0.47, 0.47), (-0.18, 0.245), (1.89, 1.98), 0.020, 2)
    for a, b in ((-0.455, -0.012), (0.012, 0.455)):
        panel(p, "primary", a, 0.16, b, 1.29, -0.21, 0.05, 0.022, 0.014, 1.04, 2)
    handle(p, -0.20, -0.06, 0.86, -0.236)
    handle(p, 0.06, 0.20, 0.86, -0.236)
    p.prism("dark", octagon(-0.42, 1.46, 0.42, 1.82, 0.04), -0.226, -0.206, "y", 0.008, 1, 1.5)
    for k in range(3):
        x = -0.30 + k * 0.17
        p.flat("primary", ring(0.066, 14, 0, (x, 1.64)), 0, -0.2275)
        lean = (0.03, -0.02, 0.035)[k]
        p.flat("accent", [(x - 0.008, 1.61), (x + 0.008, 1.61), (x + lean + 0.005, 1.69), (x + lean - 0.005, 1.69)], 0, -0.2285)
    for k in range(3):
        with p.pin("signal"):
            p.plate("emit_b" if k == 2 else "emit_a", 0.18 + k * 0.075, 1.71, 0.225 + k * 0.075, 1.755, -0.2275, 0)
        p.box("metal", (0.185 + k * 0.075, 0.22 + k * 0.075), (-0.262, -0.224), (1.52, 1.60), 0.005, shade=1.4)
    with p.pin("safety"):
        t = [(-0.31, 1.02), (-0.15, 1.02), (-0.23, 1.17)]
        p.flat("primary", t, 0, -0.2335)
        p.flat("trim", [(-0.215, 1.135), (-0.255, 1.085), (-0.232, 1.085), (-0.244, 1.04), (-0.204, 1.095), (-0.227, 1.095)], 0, -0.2345)
    ticks(p, -0.40, 0.20, 0.34, 0.09, -0.2335)


def bright(p):
    """The lifter of the stations, with its body in the bright colour of the ship."""
    p.slots[:] = ["accent" if slot == "primary" and not pin else slot for slot, pin in zip(p.slots, p.pins)]


@fitting("cabin.bed.head", (1.25, 0.25, 1.75), "What belongs at the head of a sickbed: two bottles, outlets, a screen with a pulse and a lamp", "cabin", "medical")
def _(p):
    w = 0.625
    p.cbox("dark", (-w + 0.04, w - 0.04), (-0.06, 0.115), (0, 0.10), 0.03, 0, 1, 1.4, "d")
    p.box("primary", (-w, w), (-0.03, 0.125), (0.08, 1.62), 0.022, 2)
    panel(p, "primary", -w + 0.05, 0.14, w - 0.05, 0.70, -0.03, 0.04, 0.02, 0.012, 1.04)
    p.box("secondary", (-w - 0.002, w + 0.002), (-0.055, 0.126), (0.74, 0.90), 0.014, 2, 1.4)
    for k, paint in enumerate(("cargo:blue", "cargo:amber", "cargo:red")):
        with p.pin(paint):
            p.cylinder("primary", (-0.44 + k * 0.13, -0.066), 0.032, (0.79, 0.85), 8, 0.004)
    # The bottles in their clamp.
    for x, paint in ((0.36, "cargo:blue"), (0.51, "cargo:white")):
        with p.pin(paint):
            p.lathe("primary", [(0.0, 0.93), (0.055, 0.93), (0.062, 0.95), (0.062, 1.32), (0.040, 1.39), (0, 1.39)], (x, -0.07), 12)
        p.cylinder("metal", (x, -0.07), 0.018, (1.385, 1.45), 6, 0, shade=1.3)
    p.box("metal", (0.28, 0.59), (-0.10, -0.03), (1.10, 1.14), 0.006, shade=0.7)
    # The screen and the lit mark.
    p.prism("dark", octagon(-0.50, 0.98, 0.16, 1.42, 0.05), -0.075, -0.025, "y", 0.014, 2, 1.5)
    screen(p, -0.46, 1.02, 0.58, 0.36, -0.077, "chart")
    p.box("primary", (-w, w), (-0.115, 0.125), (1.60, 1.73), 0.025, 2)
    with p.pin("lamp"):
        p.box("emit_a", (-w + 0.08, w - 0.08), (-0.10, -0.02), (1.592, 1.602), 0, skip="u")
    p.light(0, -0.3, 1.5, "emit_a", 3, 0.2)


@fitting("cabin.planter", (1.0, 1.0, 1.5), "Square planter with large leaves and flowers", "cabin")
def _(p):
    green.box_planter(p, 0.94, 0.94, 0.56)
    with p.pin("leaf"):
        green.rosette(p, 21, ((7, 0.50, 0.12, 0.58, 0.44, "secondary", 1.15), (6, 0.42, 0.11, 0.86, 0.36, "primary", 0.95), (4, 0.26, 0.09, 0.98, 0.18, "primary", 1.2)), (0, 0, 0.49))
    p.light(0, -0.6, 0.25, "emit_b", 3, 0.2)
