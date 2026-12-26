"""The working machines that ships and stations share (#858): reactor, battery bank, fuel tank, coolant pump, shield
generator, air plant and computer. A machine is a component of packages/content/src/ship-components.v1.json, by the
same name and size. All but the battery are the machines that ships draw, taken over with their moving parts and their
lamps (ship_bodies.py). Nobody owns a look of their own: who places a machine gives it paint and light.

TAPS holds the connections of the component, seen from above; a line comes up through the floor there and goes into the
machine, in the same colour on every machine. They have no lamp of their own that lights the room: what glows goes out
with the power of the room."""

from math import cos, pi, sin

import ship_bodies
from forms import cut_rect, fillet, fitting, ticks

NAVY = 1.4  # shade of `secondary` on machines, as on the other pieces of the works
DECK = 0.05  # the machines stand on feet; lines cross this gap

# (what, x, y): the ports of the component, all in the floor.
TAPS = {
    "reactor": (("power", -1.28, -1.65), ("power", -0.64, -1.65), ("data", 0, -1.65), ("coolant", 0.64, -1.65), ("fuel", 1.28, -1.65)),
    "battery": (("power", -0.72, -0.65), ("power", -0.24, -0.65), ("data", 0.24, -0.65), ("coolant", 0.72, -0.65)),
    "fuel-tank": (("fuel", 0, -1.2),),
    "coolant-pump": (("power", -0.72, -0.225), ("data", -0.24, -0.225), ("coolant", 0.24, -0.225), ("coolant", 0.72, -0.225)),
    "shield-generator": (("power", -1.12, -1.15), ("data", 0, -1.15), ("coolant", 1.12, -1.15)),
    "life-support": (("power", -0.72, -0.65), ("data", -0.24, -0.65), ("coolant", 0.24, -0.65), ("air", 0.72, -0.65)),
    "computer-core": (("power", -0.72, -0.225), ("data", 0.72, -0.225)),
}
# The larger reactors stand on a deeper base: their lines come up in front of it.
TAPS["reactor.xl"] = tuple((what, x, -2.15) for what, x, _ in TAPS["reactor"])
TAPS["reactor.xxl"] = tuple((what, x, -3.65) for what, x, _ in TAPS["reactor"])
# What a line looks like: radius, slot and paint of the line, slot and paint of its collar.
LINE = {
    "power": (0.042, "dark", "", "primary", "safety"), "data": (0.026, "metal", "", "emit_a", "screen"),
    "coolant": (0.055, "primary", "cargo:blue", "metal", ""), "fuel": (0.055, "primary", "cargo:amber", "metal", ""),
    "air": (0.075, "primary", "cargo:white", "metal", ""),
}


def tap(p, kind, x, y, z, up, to, front=None):
    """A line that comes up through the plinth (top at z), rises to `up` and goes back into the machine at y = `to`.
    `front`: where it rises when the machine stands over the port; it runs there inside the plinth."""
    r, slot, paint, collar, mark = LINE[kind]
    out = y if front is None else front
    with p.pin(paint):
        p.tube(slot, fillet([(x, out, z - 0.01), (x, out, up), (x, to, up)], 0.10, False, 2), r, 6, caps=False)
    with p.fine():
        p.lathe("metal", [(r + 0.045, z - 0.005), (r + 0.045, z + 0.04), (r, z + 0.05)], (x, out), 8, shade=0.6)
        with p.pin(mark):
            p.lathe(collar, [(r + 0.002, z + 0.09), (r + 0.014, z + 0.09), (r + 0.014, z + 0.15), (r + 0.002, z + 0.15)], (x, out), 8)
        # Seen from below: the end that meets the line in the floor.
        p.lathe("metal", [(0, 0.004), (r + 0.045, 0.004), (r + 0.045, DECK + 0.01)], (x, y), 8, shade=0.6)


def taps(p, kind, z, up, to):
    for what, x, y in TAPS[kind]:
        tap(p, what, x, y, z, up, to(x) if callable(to) else to)


def plinth(p, x, y, top, cut=0.14):
    """Navy base on four feet, closed below, with a pale rim."""
    p.loft("metal", [(DECK, cut_rect((x[0] + 0.05, x[1] - 0.05), (y[0] + 0.05, y[1] - 0.05), cut)), (DECK + 0.05, cut_rect((x[0] + 0.02, x[1] - 0.02), (y[0] + 0.02, y[1] - 0.02), cut))], 0, shade=0.42, skip="u")
    p.cbox("secondary", x, y, (DECK + 0.05, top), cut, 0.022, 1, NAVY)
    for a in (x[0] + 0.16, x[1] - 0.16):
        for b in (y[0] + 0.16, y[1] - 0.16):
            p.box("metal", (a - 0.08, a + 0.08), (b - 0.08, b + 0.08), (0, DECK + 0.01), 0, shade=0.7, skip="u")


def foot_lamp(p, x0, x1, z, y, slot="emit_b"):
    """The amber line at the foot of every piece of the station, in a dark bed."""
    p.plate("dark", x0 - 0.02, z - 0.018, x1 + 0.02, z + 0.038, y - 0.0015, 0.012, shade=1.2, steps=1)
    p.plate(slot, x0, z, x1, z + 0.02, y - 0.003, 0)


def louvres(p, x0, z0, x1, z1, y, n, slot="dark", shade=1.4):
    """Slots for the air, flat."""
    h = (z1 - z0) / n
    for i in range(n):
        p.plate(slot, x0, z0 + i * h, x1, z0 + i * h + h * 0.55, y, 0, shade=shade)


CHARGE_BARS = 6  # as on the large battery of the ships (orbital_power.py)


def charge_lamps(p, x, y):
    """The bars that show the charge, a part of their own with the name of the lamp on ships. The game burns them from the
    bottom, amber and red when little is left (packages/render/src/prefab-ship/store-lights.ts), and tells them apart by
    a gap of at least 5 cm. The far version of the room draws them too: this part is in the near file only."""
    if p.lod:
        return
    with p.moving("emit_g", (0, 0, 0)), p.pin("signal"):
        for i in range(CHARGE_BARS):
            z = 0.618 + i * 0.112
            p.box("emit_a", (x - 0.215, x + 0.215), (y - 0.02, y + 0.002), (z, z + 0.056), 0, skip="b")


def machine(component, size, note):
    return fitting(component, size, note, "machines")


@machine("battery.lg", (1.8, 1.8, 1.8), "Battery bank: four cells on one base, charge lamps in front, red bus bars on top")
def _(p):
    plinth(p, (-0.87, 0.87), (-0.87, 0.87), 0.20)
    for i, x in enumerate((-0.43, 0.43)):
        for j, y in enumerate((-0.17, 0.51)):
            w, d = 0.395, 0.315
            p.cbox("primary", (x - w, x + w), (y - d, y + d), (0.20, 1.52), 0.07, 0.02, skip="d")
            p.cbox("secondary", (x - w - 0.012, x + w + 0.012), (y - d - 0.012, y + d + 0.012), (1.44, 1.66), 0.08, 0.03, 1, NAVY)
            p.cbox("accent", (x - w - 0.010, x + w + 0.010), (y - d - 0.010, y + d + 0.010), (1.30, 1.37), 0.075, 0, skip="du")
            for s in (-1, 1):
                p.lathe("metal", [(0.075, 1.65), (0.075, 1.72), (0, 1.72)], (x + s * 0.20, y), 6, shade=0.8)
        # Charge: bars of light on a dark case that stands proud of the cell, on both faces that show.
        for turn, k in ((0, 0), (pi, 1)):
            with p.at(0, 0, 0, turn):
                a, y = (x if not k else -x), (-0.485 if not k else -0.825)
                p.cbox("dark", (a - 0.27, a + 0.27), (y - 0.036, y + 0.03), (0.575, 1.285), 0.02, 0.012, shade=1.2)
                charge_lamps(p, a, y - 0.036)
                with p.fine():
                    louvres(p, a - 0.24, 0.30, a + 0.24, 0.54, y - 0.0015, 4)
    # Bus bars: front pair, back pair, and the one that joins them.
    for y in (-0.17, 0.51):
        p.box("accent", (-0.70, 0.70), (y - 0.055, y + 0.055), (1.715, 1.785), 0.016)
    for s in (-1, 1):
        p.box("accent", (s * 0.63 - 0.055, s * 0.63 + 0.055), (-0.10, 0.44), (1.72, 1.78), 0.0)
        with p.at(0, 0, 0, s * pi / 2):
            with p.fine():
                for y in (-0.17, 0.51):
                    a = y * s
                    p.plate("metal", a - 0.20, 0.36, a + 0.20, 1.18, -0.8265, 0.04, shade=0.75, steps=1)
                    louvres(p, a - 0.12, 0.84, a + 0.12, 1.08, -0.828, 4)
                ticks(p, -0.50, 0.115, 1.0, 0.06, -0.8715)
    taps(p, "battery", 0.20, 0.44, -0.44)
    foot_lamp(p, -0.55, 0.55, 0.135, -0.87)


# ---- the machines of the ships -------------------------------------------------------------------------------
def ship_machine(component, size, note, lines):
    """The machine ships draw under this name. `lines` puts the taps on it."""

    @machine(component, size, note)
    def _(p):
        ship_bodies.take(p, component, bool(p.lod))
        lines(p)


def reactor_lines(size):
    """Their lines come up in front of the base, through a sill of their own."""
    kind = "reactor" if size == "lg" else "reactor." + size
    y = TAPS[kind][0][2]
    front = {"lg": -1.24, "xl": -1.87, "xxl": -3.57}[size]

    def lines(p):
        p.cbox("secondary", (-1.46, 1.46), (y - 0.13, front + 0.1), (0, 0.13), 0.06, 0.02, 1, NAVY)
        for what, x, at in TAPS[kind]:
            tap(p, what, x, at, 0.13, 0.36, front + (0.75 if size != "lg" else 0.30))

    return lines


def rise(kind, z, up, to, front=None):
    def lines(p):
        for what, x, y in TAPS[kind]:
            at = lambda v: v(x) if callable(v) else v
            tap(p, what, x, y, z, at(up), at(to), at(front))

    return lines


def fuel_lines(p):
    """The line through the floor, and on top a valve with a branch to each bottle: the feed of a plant room ends there."""
    rise("fuel-tank", 0.142, 0.46, 0.0)(p)
    y, bottle = 0.19, 0.661
    p.cbox("metal", (-0.13, 0.13), (0.02, y + 0.13), (1.27, 1.44), 0.04, 0.015, 1, 0.6)
    p.lathe("metal", [(0.025, 1.435), (0.025, 1.485), (0, 1.485)], (0, y), 6, shade=0.8)
    with p.pin("cargo:amber"):
        for a in (-1, 1):
            for b in (-1, 1):
                p.tube("primary", [(a * 0.10, y + b * 0.06, 1.40), (a * (bottle - 0.10), b * (bottle - 0.10), 1.40)], 0.042, 6, caps=False)
    with p.pin("cargo:red"), p.fine():
        wheel = [(0.17 * cos(2 * pi * i / 12), y + 0.17 * sin(2 * pi * i / 12), 1.475) for i in range(12)]
        p.tube("primary", wheel, 0.02, 5, closed=True)
        for i in (0, 4, 8):
            p.tube("primary", [(0, y, 1.475), wheel[i]], 0.013, 4, caps=False)


ship_machine("reactor.lg", (3.8, 3.8, 3.2), "Reactor of ships and stations: a lying drum with a band of light, the coolant tanks behind it", reactor_lines("lg"))
ship_machine("reactor.xl", (4.8, 4.8, 2.3), "Large reactor of ships and stations: a lying drum with two bands of light, coolant tanks on both sides", reactor_lines("xl"))
ship_machine("reactor.xxl", (7.8, 7.8, 2.3), "Largest reactor: two drums side by side with three bands of light each, a walkway between them", reactor_lines("xxl"))
ship_machine("fuel-tank.lg", (2.9, 2.9, 1.5), "Fuel tank: four bottles on one pallet, joined by a valve on top", fuel_lines)
ship_machine("coolant-pump.lg", (1.8, 0.9, 1.4), "Coolant pump: two pumps with fans on top, a gauge between them", rise("coolant-pump", 0.142, 0.40, 0.10))
ship_machine("shield-generator.lg", (2.8, 2.8, 2.4), "Shield generator: six armoured jaws that turn round a glowing field",
             rise("shield-generator", 0.142, lambda x: 0.40 if x else 0.32, -1.1, -1.295))
ship_machine("life-support.lg", (1.8, 1.8, 2.2), "Air plant: a big fan and green bottles that make the air, louvres on top", rise("life-support", 0.187, 0.42, -0.62, lambda x: {-0.72: -0.81, -0.24: -0.83, 0.24: -0.80, 0.72: -0.775}[x]))
ship_machine("computer-core.lg", (1.8, 0.9, 2.1), "Station computer: two racks of drawers with running lamps", rise("computer-core", 0.02, 0.40, -0.10, lambda x: -0.36))
