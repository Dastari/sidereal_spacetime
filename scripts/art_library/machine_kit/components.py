"""The round version of the working machines (#849, #858): reactor, battery bank, fuel tank, coolant pump, shield
generator, air plant and computer. Stations use it. Ships keep their own animated machines (owner, 2026-12-24), which
are drawn by orbital_reactor.py, orbital_power.py, orbital_sensors.py and orbital_deck_equipment.py. A machine is a component of packages/content/src/ship-components.v1.json, by the
same name and size. Nobody owns a look of their own: who places a machine gives it paint and light.

TAPS holds the connections of the component, seen from above; a line comes up through the floor there and goes into the
machine, in the same colour on every machine. They have no lamp of their own that lights the room: what glows goes out
with the power of the room."""

import json
from math import cos, pi, sin
from pathlib import Path

from mathutils import Vector

from forms import FITTINGS, armour, cut_rect, fillet, fitting, ring, screen, slashes, ticks

NAVY = 1.4  # shade of `secondary` on machines, as on the other pieces of the works
DECK = 0.05  # the machines stand on feet; lines cross this gap

SPECS = {c["id"]: c for c in json.loads((Path(__file__).resolve().parents[3] / "packages/content/src/ship-components.v1.json").read_text())["components"]}
# (what, x, y): the ports of each component, all in the floor, in the component's own order.
KINDS = {"ventilation": "air"}
TAPS = {
    c: tuple((KINDS.get(q["channel"], q["channel"]), *q["position"][:2]) for q in spec["ports"]) for c, spec in SPECS.items()
}
# What a line looks like: radius, slot and paint of the line, slot and paint of its collar.
LINE = {
    "power": (0.042, "dark", "", "primary", "safety"), "data": (0.026, "metal", "", "emit_a", "screen"),
    "coolant": (0.055, "primary", "cargo:blue", "metal", ""), "fuel": (0.055, "primary", "cargo:amber", "metal", ""),
    "air": (0.075, "primary", "cargo:white", "metal", ""),
}


def tap(p, kind, x, y, z, up, to):
    """A line that comes up through the plinth (top at z), rises to `up` and goes back into the machine at y = `to`."""
    r, slot, paint, collar, mark = LINE[kind]
    with p.pin(paint):
        p.tube(slot, fillet([(x, y, z - 0.01), (x, y, up), (x, to, up)], 0.10, False, 2), r, 6, caps=False)
    with p.fine():
        p.lathe("metal", [(r + 0.045, z - 0.005), (r + 0.045, z + 0.04), (r, z + 0.05)], (x, y), 8, shade=0.6)
        with p.pin(mark):
            p.lathe(collar, [(r + 0.002, z + 0.09), (r + 0.014, z + 0.09), (r + 0.014, z + 0.15), (r + 0.002, z + 0.15)], (x, y), 8)
        # Seen from below: the end that meets the line in the floor.
        p.lathe("metal", [(0, 0.004), (r + 0.045, 0.004), (r + 0.045, DECK + 0.01)], (x, y), 8, shade=0.6)


# A machine keeps 0.125 m to the edge of its cells: a wall of a ship stands on that edge. These are drawn wider and are
# made slimmer afterwards: (width, depth, height). Nothing that stands inside is higher than 2.20 m, under a roof at 2.31 m.
SLIM = {
    "battery.sm": (0.87, 0.87, 1), "battery.md": (0.87, 1, 1), "fuel-tank.sm": (0.87, 0.87, 1), "fuel-tank.md": (0.945, 0.945, 1),
    "fuel-tank.lg": (0.965, 0.965, 1), "coolant-pump.sm": (0.985, 0.985, 1), "coolant-pump.md": (0.87, 0.87, 1),
    "shield-generator.sm": (0.87, 0.87, 1), "shield-generator.lg": (1, 1, 0.956), "shield-emitter.sm": (1, 1, 0.997), "life-support.sm": (0.87, 0.87, 1),
    "computer-core.sm": (0.87, 0.87, 1), "computer-core.md": (0.87, 0.87, 1), "computer-core.lg": (1, 0.87, 1),
}  # fmt: skip
CELLS = {c: spec["mount"]["cells"] for c, spec in SPECS.items() if spec["mount"].get("cells")}


def slimmer(p, scale):
    """The finished piece, narrower: the fans of a machine with fans must stay round."""
    assert scale[0] == scale[1] or not getattr(p, "turning", [])
    p.verts = [Vector([v[k] * scale[k] for k in range(3)]) for v in p.verts]
    p.normals = [[Vector([n[k] / scale[k] for k in range(3)]).normalized() for n in face] for face in p.normals]
    p.turning = [(joint, Vector([c[k] * scale[k] for k in range(3)]), r * scale[0]) for joint, c, r in getattr(p, "turning", [])]


def taps(p, component, z, up, to):
    scale = SLIM.get(component, (1, 1, 1))
    for what, x, y in TAPS[component]:
        # The line comes out of the floor beside its port when a wall may stand there.
        x, y = (max(-far, min(far, v)) for v, far in ((v, (CELLS[component][k] / 2 - 0.125) / scale[k] - LINE[what][0] - 0.047) for k, v in enumerate((x, y))))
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


def turns(p, joint, centre, radius):
    """The blades round this point turn on a ship: an even number of them, so that their middle is the axis."""
    p.__dict__.setdefault("turning", []).append((joint, p.matrix @ Vector(centre), radius))


def fan(p, x, y, z, r, blades=8, slot="accent"):
    """A fan that lies in a ring and blows up: rim, dark well, blades and hub."""
    n = 14
    p.lathe(slot, [(r, z - 0.10), (r, z - 0.02), (r - 0.02, z), (r - 0.06, z), (r - 0.07, z - 0.07)], (x, y), n)
    p.flat("dark", ring(r - 0.06, 8 if p.lod else n, 0, (x, y)), 0, 0, z - 0.07, "top")
    q = r - 0.075
    turns(p, "fan", (x, y, z - 0.03), q)
    for i in range(blades):
        a = 2 * pi * i / blades
        at = lambda s, t, h: (x + s * cos(a + t), y + s * sin(a + t), z + h)
        p.face("metal", [at(0.05, 0, -0.045), at(q, 0.0, -0.055), at(q, 0.55, -0.022), at(0.05, 0.9, -0.03)], shade=0.75)
    p.lathe("metal", [(0.075, z - 0.065), (0.065, z - 0.015), (0, z - 0.008)], (x, y), 8, shade=0.55)


def sides_of(p, x, y):
    """Local frames on the four sides of a box, front first: (frame, half width)."""
    cx, cy, w, d = sum(x) / 2, sum(y) / 2, (x[1] - x[0]) / 2, (y[1] - y[0]) / 2
    for i, (half, out) in enumerate(((w, d), (d, w), (w, d), (d, w))):
        yield i, p.at(cx, cy, 0, i * pi / 2), half, -out


def machine(component, size, note):
    def wrap(draw):
        fitting(component, size, note, "machines")(draw)
        make = FITTINGS[component]

        def slim(lod=0):
            p = make(lod)
            slimmer(p, SLIM[component])
            return p

        if component in SLIM:
            FITTINGS[component] = slim
        return draw

    return wrap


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
        # Charge: a dark window with bars of light, on both faces that show.
        for turn, k in ((0, 0), (pi, 1)):
            with p.at(0, 0, 0, turn):
                a, y = (x if not k else -x), (-0.485 if not k else -0.825)
                p.plate("dark", a - 0.24, 0.62, a + 0.24, 1.24, y - 0.0015, 0.05, shade=1.2, steps=1)
                for m in range(5):
                    p.plate("emit_a", a - 0.18, 0.68 + m * 0.105, a + 0.18, 0.74 + m * 0.105, y - 0.003, 0, shade=0.4 if m < 4 else 0.12)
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
    taps(p, "battery.lg", 0.20, 0.44, -0.44)
    foot_lamp(p, -0.55, 0.55, 0.135, -0.87)


@machine("fuel-tank.lg", (2.9, 2.9, 1.5), "Fuel tank: two lying tanks in saddles, one valve and one line through the floor")
def _(p):
    plinth(p, (-1.42, 1.42), (-1.42, 1.42), 0.20, 0.18)
    r, z, n = 0.555, 0.80, 16
    tanks = -0.42, 0.80
    for y in tanks:
        with p.at(0, y, z, 0, 0, pi / 2):
            t = pi / n
            p.lathe("primary", [(0, -1.36), (0.30, -1.325), (0.48, -1.22), (r, -1.03), (r, 1.03), (0.48, 1.22), (0.30, 1.325), (0, 1.36)], (0, 0), n, t)
            for s in (-0.76, 0.76):
                p.lathe("accent", [(r - 0.002, s - 0.085), (r + 0.013, s - 0.07), (r + 0.013, s + 0.07), (r - 0.002, s + 0.085)], (0, 0), n, t)
            for s in (-1.03, 1.03):
                p.lathe("metal", [(r - 0.004, s - 0.035), (r + 0.011, s), (r - 0.004, s + 0.035)], (0, 0), n, t, shade=0.6, sharp=0.2)
        for x in (-0.76, 0.76):
            p.prism("secondary", [(y - 0.60, 0.19), (y + 0.60, 0.19), (y + 0.60, 0.44), (y + 0.47, 0.54), (y + 0.30, 0.32), (y - 0.30, 0.32), (y - 0.47, 0.54), (y - 0.60, 0.44)], x - 0.12, x + 0.12, "x", 0.02, 1, NAVY)
    # The bridge between the tanks: manifold, valve wheel and a lamp.
    mid = sum(tanks) / 2
    with p.pin("cargo:amber"):
        p.tube("primary", fillet([(0, tanks[0], 1.33), (0, tanks[0], 1.40), (0, tanks[1], 1.40), (0, tanks[1], 1.33)], 0.05, False, 1), 0.06, 8)
    for y in tanks:
        p.lathe("metal", [(0.15, 1.33), (0.15, 1.375), (0.13, 1.39), (0.06, 1.39)], (0, y), 12, shade=0.6)
    p.cbox("secondary", (-0.22, 0.22), (mid - 0.20, mid + 0.20), (0.20, 1.12), 0.06, 0.02, 1, NAVY, "d")
    p.cbox("metal", (-0.13, 0.13), (mid - 0.13, mid + 0.13), (1.10, 1.36), 0.04, 0.015, 1, 0.6)
    p.lathe("metal", [(0.025, 1.44), (0.025, 1.485), (0, 1.485)], (0, mid), 6, shade=0.8)
    with p.pin("cargo:red"):
        p.tube("primary", [(0.17 * cos(2 * pi * i / 12), mid + 0.17 * sin(2 * pi * i / 12), 1.475) for i in range(12)], 0.02, 5, closed=True)
        for i in range(3):
            a = 2 * pi * i / 3
            p.tube("primary", [(0, mid, 1.475), (0.17 * cos(a), mid + 0.17 * sin(a), 1.475)], 0.013, 4, caps=False)
    # Gauge on the front tank: a housing with the level in amber.
    y = tanks[0] - r
    p.prism("secondary", [(y + 0.10, 0.52), (y - 0.055, 0.52), (y - 0.055, 1.02), (y + 0.02, 1.10), (y + 0.16, 1.10)][::-1], -0.44, 0.44, "x", 0.02, 1, NAVY)
    p.plate("dark", -0.36, 0.60, 0.36, 0.96, y - 0.0565, 0.04, shade=1.1, steps=1)
    for i in range(8):
        p.plate("emit_b", -0.31 + i * 0.079, 0.68, -0.31 + i * 0.079 + 0.055, 0.88, y - 0.058, 0, shade=1.0 if i < 6 else 0.3)
    taps(p, "fuel-tank.lg", 0.20, 0.36, -0.60)
    for i in range(4):
        with p.at(0, 0, 0, i * pi / 2):
            if i:
                ticks(p, -0.9, 0.115, 1.8, 0.07, -1.4215)
            else:
                foot_lamp(p, -0.95, 0.95, 0.135, -1.42)
    with p.fine():
        for s in (-1, 1):
            with p.at(0, 0, 0, s * pi / 2):
                for y in tanks:
                    slashes(p, y * s - 0.17, 0.72, 0.17, -1.3625)


@machine("coolant-pump.lg", (1.8, 0.9, 1.4), "Coolant pump: two pumps with fans on top, a gauge between them")
def _(p):
    plinth(p, (-0.87, 0.87), (-0.37, 0.37), 0.18, 0.10)
    y, n = 0.07, 14
    for x in (-0.48, 0.48):
        p.lathe("metal", [(0.30, 0.17), (0.30, 0.25), (0.275, 0.27)], (x, y), n, shade=0.55)
        p.lathe("primary", [(0.25, 0.25), (0.275, 0.29), (0.275, 0.68), (0.25, 0.72)], (x, y), n)
        p.lathe("emit_a", [(0.235, 0.71), (0.235, 0.80)], (x, y), n, shade=0.4)
        p.lathe("primary", [(0.25, 0.79), (0.275, 0.83), (0.275, 1.20), (0.265, 1.24)], (x, y), n)
        p.lathe("accent", [(0.274, 0.50), (0.286, 0.51), (0.286, 0.59), (0.274, 0.60)], (x, y), n)
        p.lathe("secondary", [(0.265, 1.22), (0.295, 1.25), (0.295, 1.30)], (x, y), n, shade=NAVY)
        fan(p, x, y, 1.39, 0.295)
        for i in range(4):
            a = pi / 4 + i * pi / 2
            p.box("secondary", (x + 0.262 * cos(a) - 0.035, x + 0.262 * cos(a) + 0.035), (y + 0.262 * sin(a) - 0.035, y + 0.262 * sin(a) + 0.035), (0.18, 1.27), 0, 1, NAVY, "du")
    # Between them: the pipe that joins both, and the gauge.
    p.box("secondary", (-0.16, 0.16), (-0.08, 0.30), (0.18, 1.02), 0.022, 1, NAVY, "d")
    p.plate("dark", -0.125, 0.62, 0.125, 0.94, -0.0815, 0.03, shade=1.1, steps=1)
    with p.pin("screen"):
        p.plate("emit_a", -0.095, 0.66, 0.095, 0.90, -0.083, 0.015, shade=0.1, steps=1)
        for i in range(4):
            p.plate("emit_a", -0.075 + i * 0.04, 0.69, -0.047 + i * 0.04, 0.74 + 0.045 * (i * 3 % 4), -0.0845, 0, shade=0.9)
    with p.pin("cargo:blue"):
        p.tube("primary", fillet([(-0.30, 0.11, 1.10), (-0.10, 0.11, 1.10), (0.10, 0.11, 1.10), (0.30, 0.11, 1.10)], 0.02, False, 1), 0.06, 8, caps=False)
    taps(p, "coolant-pump.lg", 0.18, 0.40, 0.04)
    foot_lamp(p, -0.55, 0.55, 0.118, -0.37)
    with p.at(0, 0, 0, pi):
        ticks(p, -0.6, 0.112, 1.2, 0.05, -0.3715)
        with p.fine():
            p.plate("metal", -0.12, 0.28, 0.12, 0.94, -0.3015, 0.03, shade=0.7, steps=1)
            louvres(p, -0.08, 0.70, 0.08, 0.88, -0.303, 4)


@machine("shield-generator.lg", (2.8, 2.8, 2.4), "Shield generator: four armoured shells round glowing coils, an emitter on top")
def _(p):
    plinth(p, (-1.37, 1.37), (-1.37, 1.37), 0.24, 0.30)
    c = (0, 0.08)
    n = 20
    # What the shells protect: coils of light round a dark drum.
    p.lathe("dark", [(0.84, 0.24), (0.84, 1.84), (0.60, 2.04)], c, n, shade=1.4)
    for i in range(5):
        z = 0.52 + i * 0.27
        if p.lod:
            p.lathe("emit_a", [(0.87, z), (0.87, z + 0.10)], c, n, shade=0.4)
        for k in range(0 if p.lod else 4):  # only where a gap shows them
            p.lathe("emit_a", [(0.84, z - 0.005), (0.878, z + 0.02), (0.878, z + 0.09), (0.84, z + 0.115)], c, 3, k * pi / 2 - 0.36, 0.72, 0.4)
    p.lathe("metal", [(1.10, 0.23), (1.10, 0.34), (1.04, 0.38), (0.84, 0.38)], c, n, shade=0.5)
    # Four shells with a gap on each axis; the front of a gap shows the coils.
    out = [(0.98, 0.36), (1.08, 0.66), (1.10, 1.06), (1.03, 1.54), (0.72, 2.06)]
    back = [(0.63, 1.98), (0.92, 1.46), (0.93, 0.70), (0.89, 0.36)]
    shell = [*out, *back, out[0]]
    wide, steps = 0.36 * pi, 6
    for i in range(4):
        a = pi / 4 + i * pi / 2 - wide / 2
        p.lathe("primary", shell, c, steps, a, wide, sharp=0.7)
        for t, way in ((a, -1), (a + wide, 1)):
            q = [(c[0] + r * cos(t), c[1] + r * sin(t), z) for r, z in shell[:-1]]
            p.face("secondary", q if way < 0 else q[::-1], shade=NAVY)
        k = lambda z: next(r0 + (r1 - r0) * (z - z0) / (z1 - z0) for (r0, z0), (r1, z1) in zip(out, out[1:]) if z0 <= z <= z1) + 0.008
        for z0, z1, slot in ((0.72, 0.98, "accent"), (1.34, 1.44, "secondary"))[: 1 if p.lod else 2]:
            p.lathe(slot, [(k(z0) - 0.008, z0), (k(z0), z0 + 0.004), (k(z1), z1 - 0.004), (k(z1) - 0.008, z1)], c, steps, a + 0.02, wide - 0.04, 1.0 if slot == "accent" else NAVY)
    # The emitter.
    p.lathe("secondary", [(0.60, 2.02), (0.66, 2.05), (0.66, 2.12), (0.61, 2.16), (0.46, 2.16)], c, n, shade=NAVY)
    p.lathe("metal", [(0.46, 2.14), (0.46, 2.20), (0.41, 2.22), (0.36, 2.22)], c, n, shade=0.7)
    p.lathe("emit_a", [(0.36, 2.21), (0.27, 2.26), (0.14, 2.285), (0, 2.29)], c, 14, shade=0.4)
    # Small coils at the back corners and field posts at the front ones.
    for x in (-1.10, 1.10):
        for y in (-0.72, 1.08):
            p.cylinder("primary", (x, y), 0.15, (0.24, 0.62), 8, 0.03)
            p.lathe("emit_a", [(0.12, 0.62), (0.12, 0.69)], (x, y), 8, shade=0.4)
            p.cylinder("accent", (x, y), 0.15, (0.68, 0.76), 8, 0.025, bottom=True)
    taps(p, "shield-generator.lg", 0.24, 0.50, lambda x: -0.72 if not x else -0.60)
    for i in range(4):
        with p.at(0, 0, 0, i * pi / 2):
            if i:
                ticks(p, -0.8, 0.125, 1.6, 0.08, -1.3715)
            else:
                foot_lamp(p, -0.8, 0.8, 0.15, -1.37)


@machine("life-support.lg", (1.8, 1.8, 2.2), "Air plant: a big fan in front, two on top, and green tubes that make the air")
def _(p):
    plinth(p, (-0.87, 0.87), (-0.87, 0.87), 0.20)
    x, y = (-0.84, 0.84), (-0.48, 0.84)
    p.cbox("primary", x, y, (0.20, 1.96), 0.11, 0.03, 1, skip="d")
    p.cbox("secondary", (-0.80, 0.80), (-0.44, 0.80), (1.95, 2.08), 0.12, 0.025, 1, NAVY, "d")
    p.cbox("accent", (x[0] - 0.008, x[1] + 0.008), (y[0] - 0.008, y[1] + 0.008), (1.76, 1.84), 0.112, 0, skip="du")
    for a in (-0.40, 0.40):
        fan(p, a, 0.18, 2.19, 0.34, 8, "primary")
    front = y[0]
    # Right: the fan that draws the air in, behind bars.
    with p.at(0.36, front, 1.12, 0, pi / 2):
        # In this frame Z points out of the front.
        p.lathe("secondary", [(0.40, -0.01), (0.40, 0.03), (0.38, 0.05), (0.33, 0.05), (0.31, 0.012)], (0, 0), 16, shade=NAVY)
        p.flat("dark", ring(0.33, 8 if p.lod else 16), 0, 0, 0.012, "top")
        turns(p, "blower", (0, 0, 0.03), 0.30)
        for i in range(6):
            t = i * pi / 3
            at = lambda s, u, h: (s * cos(t + u), s * sin(t + u), h)
            p.face("metal", [at(0.05, 0, 0.018), at(0.30, 0, 0.018), at(0.30, 0.6, 0.034), at(0.05, 1.0, 0.03)], shade=0.7)
        p.lathe("accent", [(0.07, 0.02), (0.06, 0.05), (0, 0.055)], (0, 0), 8)
    # Left: two tubes of green water between a foot and a head, lit from behind.
    p.box("dark", (-0.74, -0.12), (front - 0.012, front + 0.04), (0.60, 1.64), 0.0, shade=1.3, skip="b")
    for z0, z1 in ((0.56, 0.68), (1.58, 1.70)):
        p.box("secondary", (-0.77, -0.09), (front - 0.13, front + 0.02), (z0, z1), 0.02, 1, NAVY, "b")
    for a in (-0.58, -0.28):
        with p.pin("signal"):
            p.box("emit_a", (a - 0.022, a + 0.022), (front - 0.024, front - 0.012), (0.68, 1.58), 0, shade=0.4, skip="bdu")
        with p.pin("leaf"):
            p.lathe("accent", [(0.095, 0.66), (0.095, 1.36)], (a, front - 0.025), 8, pi - 0.05, pi + 0.1)
        p.lathe("glass", [(0.10, 1.36), (0.10, 1.60)], (a, front - 0.025), 8, pi - 0.05, pi + 0.1)
    # Three lamps under the fan: running.
    with p.pin("signal"):
        for i in range(3):
            p.plate("emit_a", 0.26 + i * 0.08, 0.60, 0.30 + i * 0.08, 0.64, front - 0.0015, 0.0)
    for i, frame, half, out in sides_of(p, x, y):
        if not i:
            continue
        with frame:
            for s in ((-0.5, 0.5) if i == 2 else (0.0,)):
                w = half * (0.40 if i == 2 else 0.62)
                m = s * half * 0.94
                armour(p, "primary", m - w, 0.32, m + w, 1.66, 0.06, out, out - 0.018, 0.010, 1, 1.0)
                louvres(p, m - w * 0.7, 1.12, m + w * 0.7, 1.52, out - 0.0195, 6)
                if i == 2:
                    slashes(p, m - w * 0.7, 0.42, 0.10, out - 0.0195)
    taps(p, "life-support.lg", 0.20, 0.42, -0.44)
    foot_lamp(p, -0.55, 0.55, 0.135, -0.87)


@machine("computer-core.lg", (1.8, 0.9, 2.1), "Station computer: two racks of drawers with running lamps, cooled through the top")
def _(p):
    plinth(p, (-0.87, 0.87), (-0.425, 0.425), 0.16, 0.10)
    x, y = (-0.85, 0.85), (-0.10, 0.41)
    p.cbox("primary", x, y, (0.16, 1.98), 0.09, 0.028, 1, skip="d")
    p.cbox("secondary", (-0.76, 0.76), (-0.02, 0.34), (1.97, 2.07), 0.07, 0.025, 1, NAVY, "d")
    p.cbox("accent", (x[0] - 0.008, x[1] + 0.008), (y[0] - 0.008, y[1] + 0.008), (1.78, 1.85), 0.092, 0, skip="du")
    for a in (-0.38, 0.38):
        # Slots on the lid.
        for i in range(5):
            p.plate("dark", a - 0.28, 0.02 + i * 0.058, a + 0.28, 0.05 + i * 0.058, 2.0715, 0, "top", 1.2)
        p.box("secondary", (a - 0.33, a + 0.33), (-0.135, -0.02), (0.56, 1.72), 0.022, 1, NAVY, "b")
        for i in range(7):
            z = 0.625 + i * 0.151
            p.box("dark", (a - 0.285, a + 0.285), (-0.158, -0.13), (z, z + 0.118), 0.010, 1, 1.5, "b")
            # Lamps in a rhythm that does not repeat.
            for k in range(4):
                on = (i * 5 + k * 3 + (a > 0)) % 7
                p.plate("emit_a" if on < 5 else "emit_b", a - 0.24 + k * 0.075, z + 0.045, a - 0.19 + k * 0.075, z + 0.073, -0.1595, 0, shade=1.0 if on % 2 else 0.4)
            with p.fine():
                p.plate("metal", a + 0.10, z + 0.05, a + 0.24, z + 0.068, -0.1595, 0, shade=1.0)
    p.plate("emit_a", -0.013, 0.62, 0.013, 1.66, -0.1015, 0, shade=0.5)
    for i, frame, half, out in sides_of(p, x, y):
        if not i:
            continue
        with frame:
            for s in ((-1, 1) if i == 2 else (0,)):
                w = half * 0.42 if i == 2 else half * 0.58
                m = s * half * 0.48
                armour(p, "primary", m - w, 0.28, m + w, 1.68, 0.05, out, out - 0.012, 0.008, 1, 1.0)
                louvres(p, m - w * 0.66, 0.42, m + w * 0.66, 0.86, out - 0.0135, 6)
    taps(p, "computer-core.lg", 0.16, 0.38, -0.06)
    foot_lamp(p, -0.45, 0.45, 0.105, -0.425)
