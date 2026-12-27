"""Rooms of an ore works that others moved into: doors, cages, lamps, boards, stalls and what they made them of.

Lamps carry their own colour (den:red, den:teal ...), so one room holds pools of different light."""

from math import ceil, cos, pi, sin
from random import Random

from forms import cut_rect, fillet, fitting, octagon, rect, ring, slashes
from junk import CLOTH, IRON, JUNK, bag, blob, can, stain, wire

ROCK, BOARD = "den:rock", "den:board"
RED, TEAL, GREEN, COLD, AMBER, VIOLET = "den:red", "den:teal", "den:green", "den:cold", "den:amber", "den:violet"



# A strong red or violet lamp bleaches what it stands beside; these stay deep.
PART = {RED: 0.5, VIOLET: 0.7, GREEN: 0.75, TEAL: 0.8}


def shine(p, x, y, z, paint, watts):
    """A lamp that lights the room around it."""
    p.light(x, y, z, paint, watts * PART.get(paint, 1))


def glow(p, paint, x, y, z, bevel=0, slot="emit_a", shade=1.0, skip=""):
    with p.pin(paint):
        p.box(slot, x, y, z, bevel, shade=shade, skip=skip)


def bulkhead(p, paint, x, z, y, r=0.11, watts=0):
    """A round lamp in a cage on a face that looks to -Y."""
    with p.pin(IRON):
        p.prism("secondary", ring(r * 1.35, 10, 0, (x, z)), y - 0.05, y, "y", 0.01, 1, 1.6)
    with p.pin(paint):
        p.prism("emit_a", ring(r, 10, 0, (x, z)), y - 0.10, y - 0.05, "y", 0.02)
    with p.fine(), p.pin(IRON):
        for a in (-0.6, 0.0, 0.6):
            p.tube("metal", [(x + a * r, y - 0.05, z - r * 1.2), (x + a * r, y - 0.13, z - r * 0.5), (x + a * r, y - 0.13, z + r * 0.5), (x + a * r, y - 0.05, z + r * 1.2)], 0.010, 4)
    if watts:
        shine(p, x, y - 0.35, z, paint, watts)


def tube_lamp(p, paint, a, b, y, z, watts=0, tilt=0.0, dead=False):
    """A tube in its tray, seldom straight."""
    c, h = (a + b) / 2, (b - a) / 2
    with p.at(c, y, z, 0, 0, tilt):
        with p.pin(IRON):
            p.box("secondary", (-h - 0.05, h + 0.05), (0, 0.06), (-0.075, 0.075), 0.012, shade=1.5)
        if dead:
            with p.pin(IRON):
                p.box("dark", (-h, h), (-0.03, 0), (-0.035, 0.035), 0, shade=5)
        else:
            glow(p, paint, (-h, h), (-0.03, 0.0), (-0.035, 0.035), 0.01)
    if watts:
        shine(p, c, y - 0.35, z, paint, watts)


def mesh_wall(p, x0, x1, z0, z1, y=0.0, step=0.16, slot="metal", shade=0.9):
    """Welded mesh: upright bars, and a few across. Far away they are flat, but all of them are there: a cage that
    gets its bars when somebody comes near looks broken."""

    def bar(x, z, at, part=1.0, **more):
        if p.lod:
            p.flat(slot, rect(x, z), 0, at[0], 0, "front", shade * part)
        else:
            p.box(slot, x, at, z, 0, shade=shade * part, **more)

    with p.pin(IRON):
        n = max(2, round((x1 - x0) / step))
        for i in range(1, n):
            x = x0 + (x1 - x0) * i / n
            bar((x - 0.011, x + 0.011), (z0, z1), (y - 0.011, y + 0.011), skip="ud")
        n = max(2, round((z1 - z0) / (step * 2)))
        for i in range(1, n):
            z = z0 + (z1 - z0) * i / n
            bar((x0, x1), (z - 0.011, z + 0.011), (y - 0.02, y + 0.005), 0.85, skip="lr")


def post(p, x, y, h, w=0.05, slot="primary", shade=0.9):
    with p.pin(IRON):
        p.box(slot, (x - w, x + w), (y - w, y + w), (0, h), 0.012, skip="d", shade=shade)
        p.box("metal", (x - w * 2, x + w * 2), (y - w * 2, y + w * 2), (0, 0.03), 0, skip="d", shade=0.6)


def hook(p, x, z, y=0.15, out=0.17):
    """A plate on the wall at y with an arm, for what is hung between two of them."""
    with p.pin(IRON):
        p.box("metal", (x - 0.05, x + 0.05), (y - 0.03, y), (z - 0.09, z + 0.07), 0.008, shade=0.7)
        p.box("metal", (x - 0.022, x + 0.022), (y - out, y - 0.02), (z - 0.022, z + 0.022), 0, shade=0.8)
        p.box("metal", (x - 0.022, x + 0.022), (y - out - 0.02, y - out + 0.01), (z - 0.03, z + 0.05), 0, shade=0.8)


def wall_box(p, x, z, y=0.15, w=0.1, h=0.14, deep=0.16, slot="metal", lamp=None):
    """A box on the wall at y in which cables end."""
    with p.pin(IRON):
        p.box(slot, (x - w, x + w), (y - deep, y), (z - h, z + h), 0.015, shade=0.75)
        p.plate("dark", x - w + 0.03, z - h + 0.03, x + w - 0.03, z - h + 0.05, y - deep - 0.002, 0, shade=2)
    if lamp:
        glow(p, lamp, (x - 0.02, x + 0.02), (y - deep - 0.008, y - deep), (z + h - 0.06, z + h - 0.03))


# ---- red doors -------------------------------------------------------------------------------------------
HEAD, TOP = 3.19, 4.0  # lintel of the station's own doors (station_kit/openings.py): old doors stand in line with them


def number_plate(p, number, y):
    """The number of a cabin, as it hangs on a lintel."""
    with p.pin(RED):
        p.prism("primary", octagon(-0.42, 3.36, 0.42, 3.84, 0.07), y, y + 0.035, "y", 0.01, 1, 0.8)
        p.text("emit_b", str(number), 0, y - 0.003, 3.44, 0.32, "center")


def number_door(n):
    @fitting(f"den.door.{n}", (2.3, 0.4, 4.0), f"Cabin door {n}: an old red frame, shut", "den", RED)
    def _(p):
        r = Random(n)
        lit = n != 4
        with p.pin(RED):
            for s in (-1, 1):
                x0, x1 = sorted((s * 0.72, s * 1.08))
                p.box("primary", (x0, x1), (0.0, 0.13), (0, HEAD + 0.04), 0.03, 2, skip="d", shade=0.9)
                p.box("secondary", (x0 + 0.07, x1 - 0.07), (-0.012, 0.01), (0.3, 1.05), 0, shade=1.1)
                p.box("accent", (x0 + 0.02, x1 - 0.02), (-0.01, 0.01), (1.1, 1.18), 0, shade=0.7)
                a, b = sorted((s * 0.695, s * 0.725))
                p.box("emit_a", (a, b), (0.03, 0.08), (0.75, 2.45), 0, shade=1.0 if lit else 0.08)
        with p.pin(IRON):
            p.box("secondary", (-1.1, 1.1), (-0.10, 0.13), (HEAD, TOP), 0.04, 2, shade=1.3)
            p.box("secondary", (-0.73, 0.73), (0.09, 0.13), (0, HEAD), 0, skip="dlrb", shade=0.9)
        glow(p, RED, (-0.5, 0.5), (-0.06, 0.0), (HEAD - 0.07, HEAD - 0.01), 0, "emit_a", 1.0 if lit else 0.08)
        number_plate(p, n, -0.135)
        # The leaf has the lines of the others: a dark foot, a stripe, and plates above it.
        with p.pin(IRON):
            for z0, z1, slot, k in ((0.08, 0.96, "secondary", 1.5), (1.16, 2.28, "primary" if n % 2 else "trim", 0.75), (2.34, 3.02, "primary" if n % 2 else "trim", 0.65)):
                p.prism(slot, octagon(-0.69, z0, 0.69, z1, 0.09), 0.05, 0.095, "y", 0.014, 1, k * r.uniform(0.9, 1.1), "1")
            p.box("accent", (-0.71, 0.71), (0.06, 0.095), (1.0, 1.12), 0, skip="b", shade=0.6)
            if n == 3:  # welded shut
                for z, a in ((0.8, 0.16), (1.72, -0.13), (2.6, 0.05)):
                    with p.at(0, 0.03, z, 0, 0, a):
                        p.box("metal", (-0.66, 0.66), (-0.02, 0.02), (-0.09, 0.09), 0.01, shade=0.8)
            elif n == 6:  # forced once, and shut with a chain between two eyes
                for x in (-0.5, 0.5):
                    p.box("metal", (x - 0.05, x + 0.05), (-0.01, 0.06), (1.38, 1.54), 0.01, shade=0.8)
                p.tube("metal", fillet([(-0.5, -0.01, 1.45), (-0.2, -0.04, 1.3), (0.25, -0.04, 1.32), (0.5, -0.01, 1.45)], 0.1), 0.025, 6)
                p.box("accent", (-0.02, 0.12), (-0.08, 0.0), (1.18, 1.36), 0.015)
            else:
                p.box("metal", (0.44, 0.6), (0.0, 0.06), (1.3, 1.6), 0.01, shade=0.8)
        if n in (1, 4):
            glow(p, AMBER, (0.47, 0.57), (-0.006, 0.004), (1.64, 1.67))
        if lit:
            shine(p, 0, -0.55, 2.6, RED, 14)
        p.solid((-1.08, -0.02, 1.08, 0.13, 4.0))


for n in (1, 3, 4, 6):
    number_door(n)


for n in (2, 5):

    @fitting(f"den.number.{n}", (1.0, 0.1, 4.0), f"The number of cabin {n}, for the lintel of a door of the plan", "den", RED)
    def _(p, n=n):
        number_plate(p, n, -0.018)
        p.solid()


@fitting("den.hexframe.2", (3.0, 0.4, 3.1), "Six-sided steel frame of the old lock, lit all round", "den", COLD)
def _(p):
    out = [(-1.05, 0), (-1.45, 1.35), (-1.0, 2.9), (1.0, 2.9), (1.45, 1.35), (1.05, 0)]
    inn = [(-1.0, 0), (-1.12, 1.35), (-0.86, 2.55), (0.86, 2.55), (1.12, 1.35), (1.0, 0)]
    for i in range(5):
        a, b, c, d = out[i], out[i + 1], inn[i + 1], inn[i]
        with p.pin(COLD):
            p.prism("primary", [a, b, c, d], -0.02, 0.19, "y", 0.02, 1, 0.8 if i % 2 else 0.95)
            q = lambda u, v, t: (u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t)
            p.prism("emit_a", [q(a, d, 0.62), q(b, c, 0.62), q(b, c, 0.78), q(a, d, 0.78)], -0.035, -0.02, "y", 0)
    shine(p, 0, -0.5, 2.3, COLD, 16)
    p.solid((-1.45, -0.02, -1.0, 0.2, 3), (1.0, -0.02, 1.45, 0.2, 3))


@fitting("den.welded.2", (2.4, 0.3, 2.8), "A door of the old company, welded shut and painted over", "den")
def _(p):
    r = Random("welded")
    with p.pin(IRON):
        p.box("secondary", (-1.15, 1.15), (0.0, 0.14), (0, 2.7), 0.02, skip="db", shade=1.6)
        for s in (-1, 1):
            a, b = sorted((s * 0.03, s * 0.98))
            p.prism("trim", octagon(a, 0.08, b, 2.5, 0.1), -0.05, 0.02, "y", 0.014, 1, 0.7, "1")
        for z, a in ((0.7, 0.1), (1.35, -0.14), (2.0, 0.07)):
            with p.at(0, -0.075, z, 0, 0, a):
                p.box("metal", (-1.1, 1.1), (-0.025, 0.025), (-0.09, 0.09), 0.01, shade=0.75)
                for x in (-1.0, -0.4, 0.35, 0.95):
                    p.plate("dark", x - 0.07, -0.13, x + 0.07, 0.13, -0.0265, 0.03, shade=2)
        p.flat("accent", [(-0.7, 1.55), (0.6, 1.62), (0.75, 1.9), (-0.55, 1.82)], 0, -0.054, 0, shade=0.55)
    p.solid((-1.15, -0.05, 1.15, 0.15, 2.7))


# ---- the cage of the shop ----------------------------------------------------------------------------------
@fitting("den.cage.2", (2, 0.16, 3.4), "Cage of welded mesh, floor to ceiling; runs along X", "den")
def _(p):
    for x in (-1, 1):
        post(p, x * 0.95, 0, 3.35)
    with p.pin(IRON):
        for z in (0.06, 1.1, 2.3, 3.3):
            p.box("primary", (-0.95, 0.95), (-0.035, 0.035), (z - 0.035, z + 0.035), 0, shade=0.8, skip="lr")
    mesh_wall(p, -0.95, 0.95, 0.09, 1.07, slot="metal", shade=0.8)
    mesh_wall(p, -0.95, 0.95, 1.13, 3.27)
    p.solid((-1, -0.08, 1, 0.08, 3.4))


@fitting("den.cage.gate.1", (1.2, 1.1, 3.4), "The gate of the cage, left open", "den")
def _(p):
    post(p, -0.55, 0.45, 3.35)
    with p.at(-0.5, 0.45, 0, -1.2):
        with p.pin(IRON):
            for x in (0.03, 0.97):
                p.box("primary", (x - 0.03, x + 0.03), (-0.03, 0.03), (0.08, 2.3), 0, shade=1.0)
            for z in (0.1, 1.1, 2.28):
                p.box("primary", (0.03, 0.97), (-0.03, 0.03), (z - 0.03, z + 0.03), 0, shade=0.9, skip="lr")
            p.box("accent", (0.86, 1.0), (-0.07, 0.05), (1.0, 1.26), 0.01)
        mesh_wall(p, 0.06, 0.94, 0.12, 2.25)
    p.solid((-0.62, -0.5, -0.1, 0.52, 2.3))


@fitting("den.glass.2", (2, 0.8, 3.4), "Counter of thick lit glass under the mesh: hands and goods fit through, no more", "den", TEAL)
def _(p):
    r = Random("glass")
    with p.pin(IRON):
        p.box("secondary", (-1, 1), (-0.36, 0.36), (0, 0.16), 0, skip="d", shade=1.4)
        p.box("primary", (-1, 1), (-0.38, 0.38), (0.80, 0.90), 0.02, shade=0.9)
        p.box("secondary", (-1, 1), (0.05, 0.36), (0.16, 0.80), 0, skip="du", shade=1.2)
        for x in (-0.98, 0, 0.98):
            p.box("primary", (x - 0.03, x + 0.03), (-0.38, -0.32), (0.16, 0.80), 0, shade=0.8, skip="ud")
    glow(p, TEAL, (-0.95, 0.95), (0.02, 0.05), (0.2, 0.76), 0, "emit_a", 0.55, "b")
    glow(p, TEAL, (-0.96, 0.96), (-0.395, -0.38), (0.835, 0.865), 0, "emit_a", 1.0, "b")
    # What lies in it.
    for i in range(6):
        x = -0.8 + i * 0.32
        with p.pin((JUNK, IRON, "pack:a", IRON, "pack:b", JUNK)[i]):
            p.box(("accent", "metal", "primary", "accent", "accent", "trim")[i], (x - 0.09, x + 0.09), (-0.22, -0.08), (0.16, 0.16 + r.uniform(0.12, 0.4)), 0.015)
    p.box("glass", (-0.95, 0.95), (-0.37, -0.355), (0.17, 0.79), 0, skip="lrudb")
    # The mesh above leaves a slot.
    for x in (-0.95, 0.95):
        with p.pin(IRON):
            p.box("primary", (x - 0.045, x + 0.045), (-0.04, 0.05), (0.9, 3.35), 0.01, skip="d", shade=0.9)
    with p.pin(IRON):
        for z in (1.24, 2.3, 3.3):
            p.box("primary", (-0.95, 0.95), (-0.035, 0.035), (z - 0.035, z + 0.035), 0, shade=0.85, skip="lr")
    mesh_wall(p, -0.95, 0.95, 1.27, 3.27)
    shine(p, 0, -0.75, 0.75, TEAL, 15)
    shine(p, 0, 0.7, 1.4, TEAL, 6)
    p.goods((-0.5, -0.12, 0.90, (0.7, 0.28, 0.36)), (0.5, -0.12, 0.90, (0.7, 0.28, 0.36)))
    p.use(0, -0.95, 0, "customer")
    p.solid((-1, -0.38, 1, 0.38, 3.4))


@fitting("den.net.2", (2, 0.5, 2.6), "Cargo net on the wall, heavy with things", "den", CLOTH)
def _(p):
    r = Random("net")
    with p.pin(JUNK):
        for x, z, a in ((-0.55, 0.9, 0.24), (0.1, 0.8, 0.28), (0.6, 1.0, 0.22), (-0.2, 1.35, 0.2), (0.42, 1.5, 0.17)):
            p.loft(r.choice(("primary", "accent", "trim")), [(z - a, cut_rect((x - a * 0.9, x + a * 0.9), (-0.02, 0.22), 0.06)), (z + a, cut_rect((x - a * 0.7, x + a * 0.7), (0.04, 0.22), 0.05))], 0.03, 1, 0.8)
    with p.pin(CLOTH):
        n = 5 if p.lod else 9
        deep = lambda t: -0.17 * sin(pi * min(1, max(0, t)) ** 1.4) - 0.03
        for i in range(n + 1):
            for s in (-1, 1):
                pts = []
                for k in range(7):
                    t = k / 6
                    x = -1 + 2 * i / n + s * (t - 0.5) * 0.9
                    if -1 <= x <= 1:
                        pts.append((x, 0.2 + deep(1 - t) * (1 - abs(x) ** 3), 0.45 + 2.0 * t))
                if len(pts) > 1:
                    p.tube("trim", pts, 0.016 if not p.lod else 0.026, 4, shade=1.1)
        p.tube("primary", [(-1, 0.18, 2.48), (1, 0.18, 2.48)], 0.03, 6)
        for x in (-0.95, 0, 0.95):
            p.box("trim", (x - 0.04, x + 0.04), (0.12, 0.22), (2.44, 2.54), 0.01, shade=0.6)
        for x, z in ((-0.95, 0.74), (0.95, 0.74), (-0.98, 0.45), (0.98, 0.45), (-0.86, 2.12), (0.86, 2.12)):
            p.box("trim", (x - 0.04, x + 0.04), (0.1, 0.22), (z - 0.04, z + 0.04), 0, shade=0.6)
        p.tube("primary", [(-0.95, 0.17, 0.74), (0.95, 0.17, 0.74)], 0.025, 6)
        p.tube("primary", fillet([(-1, 0.18, 0.45), (0, -0.02, 0.40), (1, 0.18, 0.45)], 0.3), 0.03, 6)
    p.solid()


@fitting("den.pledge.3", (3, 1.6, 2.4), "A locked cage with somebody's ship parts, held as a pledge", "den")
def _(p):
    with p.pin(IRON):
        for x in (-1.45, 1.45):
            for y in (-0.72, 0.72):
                p.box("accent", (x - 0.05, x + 0.05), (y - 0.05, y + 0.05), (0, 2.35), 0.01, skip="d", shade=0.7)
        for z in (0.05, 2.32):
            for y in (-0.72, 0.72):
                p.box("accent", (-1.45, 1.45), (y - 0.035, y + 0.035), (z - 0.035, z + 0.035), 0, shade=0.7)
            for x in (-1.45, 1.45):
                p.box("accent", (x - 0.035, x + 0.035), (-0.72, 0.72), (z - 0.035, z + 0.035), 0, shade=0.7)
        # A thruster bell, a wing plate and a crate of pipes.
        with p.at(-0.7, 0.05, 0.1):
            p.lathe("metal", [(0.52, 0), (0.44, 0.35), (0.26, 0.62), (0.22, 0.75), (0.34, 0.85), (0.34, 1.25), (0.2, 1.35), (0, 1.35)], (0, 0), 14, shade=0.7)
            p.lathe("primary", [(0.36, 0.95), (0.36, 1.08)], (0, 0), 14)
        with p.at(0.55, 0.45, 0.02, 0.05, -0.22):
            p.prism("trim", [(-0.75, 0), (0.75, 0), (0.75, 1.0), (0.35, 1.9), (-0.55, 1.9)], -0.05, 0.05, "y", 0.02, 1, 0.9)
        p.box("secondary", (0.2, 1.2), (-0.5, 0.05), (0, 0.45), 0.02, skip="d", shade=2)
        for i in range(5):
            p.prism("metal", ring(0.07, 8, 0, (-0.4 + i * 0.1, 0.5 + 0.06 * (i % 2))), 0.1, 1.25, "x", 0, shade=0.7)
        p.box("accent", (-0.11, 0.11), (-0.83, -0.74), (1.0, 1.26), 0.02)
        p.box("accent", (-0.36, 0.36), (-0.76, -0.71), (1.2, 1.3), 0.008, shade=0.7)
        p.tube("metal", fillet([(-0.3, -0.76, 1.25), (0, -0.80, 1.1), (0.3, -0.76, 1.25)], 0.1), 0.03, 6)
    with p.at(0, -0.74, 0):
        mesh_wall(p, -1.4, 1.4, 0.09, 2.28, 0, 0.2)
    with p.at(0, 0, 0, pi / 2):
        for s in (-1, 1):
            mesh_wall(p, -0.68, 0.68, 0.09, 2.28, s * 1.45, 0.2)
    with p.pin(BOARD), p.at(0.75, -0.80, 1.55, 0, 0, 0.08):
        p.prism("accent", octagon(-0.42, -0.2, 0.42, 0.2, 0.02), -0.012, 0.012, "y", 0)
        p.text("primary", "PAY FIRST", 0, -0.014, -0.06, 0.13, "center")
    p.solid()


# ---- lamps -------------------------------------------------------------------------------------------------
def stand_lamp(name, paint, watts, note, wide=False):
    @fitting(name, (0.7, 0.7, 1.5), note, "den", paint)
    def _(p):
        with p.pin(IRON):
            for k in range(3):
                a = pi / 2 + 2 * pi * k / 3
                p.tube("secondary", [(0, 0, 0.75), (0.32 * cos(a), 0.32 * sin(a), 0.02)], 0.025, 5, shade=1.8)
            p.tube("metal", [(0, 0, 0.7), (0, 0, 1.15)], 0.03, 6, shade=0.8)
            with p.at(0, 0, 1.28, 0, 0.35):
                p.box("secondary", (-0.24, 0.24), (-0.05, 0.12), (-0.17, 0.17), 0.03, 2, shade=1.8)
                p.box("accent", (-0.27, 0.27), (-0.08, -0.03), (-0.20, 0.20), 0.02, shade=0.7)
        with p.at(0, 0, 1.28, 0, 0.35):
            glow(p, paint, (-0.21, 0.21), (-0.1, -0.07), (-0.14, 0.14), 0.01)
        wire(p, [(0, 0.05), (0.15, 0.3), (0.05, 0.45), (0.3, 0.6)][:3])
        shine(p, 0, -0.6, 1.2, paint, watts)
        p.solid((-0.2, -0.2, 0.2, 0.2, 1.5))


stand_lamp("den.lamp.red", RED, 34, "Red work lamp on three legs")
stand_lamp("den.lamp.cold", COLD, 40, "Cold floodlight on three legs")
stand_lamp("den.lamp.amber", AMBER, 30, "Old amber work lamp on three legs")


@fitting("den.lamp.floor", (0.3, 0.3, 0.55), "Small red lamp that marks an edge", "den", RED)
def _(p):
    with p.pin(IRON):
        p.lathe("secondary", [(0.12, 0), (0.12, 0.05), (0.05, 0.08), (0.05, 0.28)], (0, 0), 8, shade=1.6)
    with p.pin(RED):
        p.lathe("emit_a", [(0.05, 0.28), (0.055, 0.30), (0.055, 0.46), (0.03, 0.50), (0, 0.50)], (0, 0), 8)
    shine(p, 0, 0, 0.55, RED, 5)
    p.solid()


for name, paint in (("red", RED), ("cold", COLD), ("green", GREEN), ("amber", AMBER), ("violet", VIOLET), ("teal", TEAL)):

    @fitting(f"den.tube.{name}", (1.4, 0.2, 3.1), "Wall tube, hung by whoever had a drill", "den", paint)
    def _(p, paint=paint, name=name):
        tube_lamp(p, paint, -0.6, 0.6, 0.0, 2.72, 30, {"red": 0.0, "cold": 0.07, "green": -0.05, "amber": 0.03, "violet": 0.0, "teal": -0.08}[name])
        wire_ = fillet([(0.62, 0.05, 2.7), (0.74, 0.06, 2.55), (0.66, 0.07, 2.2), (0.69, 0.07, 1.9)], 0.08)
        with p.pin(IRON):
            p.tube("secondary", wire_, 0.014, 5, shade=1.5)
        wall_box(p, 0.69, 1.8, 0.082, 0.055, 0.1, 0.07)
        p.solid()

    @fitting(f"den.cagelamp.{name}", (0.4, 0.3, 2.6), "Round lamp in a cage", "den", paint)
    def _(p, paint=paint):
        bulkhead(p, paint, 0, 2.35, 0.1, 0.13, 22)
        with p.pin(IRON):
            p.box("secondary", (-0.02, 0.02), (0.06, 0.1), (2.5, 2.6), 0, shade=1.5)
            p.box("secondary", (-0.06, 0.06), (0.03, 0.1), (2.58, 2.68), 0.01, shade=1.5)
        p.solid()


@fitting("den.tube.dead", (1.4, 0.2, 3.1), "A dead tube that hangs by one end", "den")
def _(p):
    with p.pin(IRON):  # the clip that still holds
        p.box("metal", (-0.62, -0.38), (0.0, 0.075), (2.86, 3.02), 0.01, shade=0.7)
    with p.at(-0.3, 0, 2.6, 0, 0, 0.5):
        tube_lamp(p, COLD, -0.6, 0.6, 0.0, 0.0, 0, 0, True)
    with p.pin(IRON):
        p.tube("secondary", fillet([(-0.5, 0.06, 2.95), (-0.45, 0.04, 3.05), (-0.28, 0.0, 2.6)], 0.05), 0.014, 5, shade=1.5)
    p.solid()


def string(n):
    @fitting(f"den.string.{n}", (n, 0.4, 3.6), "A string of small lamps between two hooks on a wall, over a bundle of cable", "den", AMBER)
    def _(p):
        h, y0 = n / 2 - 0.08, -0.02
        k = n / 4
        sag = lambda x, d, z: z - d * k * (1 - (x / h) ** 2)
        for s in (-1, 1):
            hook(p, s * h, 3.42)
        at = [h * q for q in (-1, -0.7, -0.35, 0, 0.35, 0.7, 1)]
        with p.pin(IRON):
            for d, z, y, rad, slot in ((0.34, 3.44, 0.02, 0.035, "secondary"), (0.44, 3.41, 0.0, 0.03, "primary"), (0.26, 3.45, 0.03, 0.04, "dark")):
                p.tube(slot, [(x, y0 + y, sag(x, d, z)) for x in at], rad, 5, shade=1.6)
            p.tube("dark", [(x, y0 - 0.05, sag(x, 0.66, 3.40)) for x in at], 0.012, 4, shade=2)
        count = 2 * n + 1
        for i in range(count):
            x = (i - (count - 1) / 2) * 0.45 * (h / (0.45 * (count - 1) / 2 + 0.2))
            z = sag(x, 0.66, 3.40) - 0.01
            if i == count // 2 + 1:
                continue  # one is always out
            glow(p, AMBER, (x - 0.035, x + 0.035), (y0 - 0.085, y0 - 0.015), (z - 0.1, z), 0.012)
        for x in (-1, 1) if n == 4 else (0,):
            shine(p, x, -0.45, 2.6, AMBER, 7)
        p.solid()


for n in (2, 4):
    string(n)


# ---- cables -------------------------------------------------------------------------------------------------
@fitting("den.cables.3", (3, 0.35, 3.8), "Cables of twenty years on one wall, taped where they were cut", "den")
def _(p):
    r = Random("cables3")
    with p.pin(IRON):
        for i in range(7):
            z, y, rad = 3.6 - i * 0.12, 0.08 - (i % 3) * 0.05, r.uniform(0.022, 0.045)
            pts = [(x, y, z - r.uniform(0.0, 0.32) * (1 - (x / 1.4) ** 2)) for x in (-1.4, -0.7, 0, 0.7, 1.4)]
            p.tube(("secondary", "dark", "primary", "secondary", "accent", "dark", "trim")[i], fillet(pts, 0.3), rad, 5, shade=1.5)
        for x in (-0.95, 0.9):
            p.box("metal", (x - 0.03, x + 0.03), (-0.09, 0.15), (2.75, 3.72), 0.008, shade=0.7)
        for s in (-1, 1):  # from one box on the wall to another
            p.box("metal", (s * 1.42 - 0.08, s * 1.42 + 0.08), (-0.07, 0.15), (2.78, 3.7), 0.015, shade=0.6)
        for x, low in ((-0.26, 0.25), (0.46, 0.35)):
            p.box("metal", (x - 0.07, x + 0.07), (0.04, 0.15), (low - 0.1, low + 0.06), 0.01, shade=0.7)
        p.box("metal", (-0.42, 0.58), (-0.1, 0.15), (2.84, 3.12), 0.015, shade=0.65)
        p.box("metal", (0.08, 0.26), (0.0, 0.15), (0.62, 0.86), 0.01, shade=0.7)
        for i, x in enumerate((-0.3, 0.05, 0.42)):  # out of the box in the middle some go down
            low = (0.25, 0.8, 0.35)[i]
            p.tube(("secondary", "accent", "dark")[i], fillet([(x, 0.0, 3.0), (x + 0.05, 0.06, 2.2), (x - 0.1, 0.1, 1.4), (x + 0.04, 0.1, low)], 0.3), 0.024, 5, shade=1.5)
        p.box("metal", (0.2, 0.62), (0.0, 0.15), (0.95, 1.5), 0.02, shade=0.7)
        p.box("accent", (0.26, 0.56), (-0.012, 0.0), (1.32, 1.42), 0, skip="b", shade=0.7)
    p.solid()


@fitting("den.hose.floor.3", (3, 0.8, 0.12), "Hoses and cables over the floor, taped down", "den")
def _(p):
    with p.pin(IRON):
        for i, (d, rad, slot) in enumerate(((-0.1, 0.05, "secondary"), (0.05, 0.035, "accent"), (0.16, 0.028, "dark"))):
            pts = [(-1.5, d, rad), (-0.7, d + 0.12 * (i - 1), rad), (0.1, d - 0.13, rad), (0.8, d + 0.1, rad), (1.5, d, rad)]
            p.tube(slot, fillet(pts, 0.4), rad, 6, shade=1.5, caps=False)
        for x in (-1.44, 1.44):  # and into a box on the floor at both ends
            p.box("metal", (x - 0.09, x + 0.09), (-0.24, 0.27), (0, 0.13), 0.015, skip="d", shade=0.6)
        for x in (-0.9, 0.35):
            with p.at(x, 0.0, 0, 0.1):
                p.prism("accent", [(-0.06, 0.0), (0.06, 0.0), (0.05, 0.11), (-0.05, 0.11)], -0.26, 0.26, "y", 0, shade=0.55)
    p.solid()


@fitting("den.drop.1", (0.9, 0.3, 3.2), "A fuse box on the wall: its door is gone, and every fuse is bridged with wire", "den", AMBER)
def _(p):
    with p.pin(IRON):
        p.box("secondary", (-0.32, 0.32), (0.0, 0.15), (1.9, 2.7), 0.015, shade=1.4)
        p.box("dark", (-0.27, 0.27), (-0.004, 0.0), (1.95, 2.65), 0, skip="b", shade=1.5)
        for k in range(3):
            for i in range(4):
                p.box(("accent", "metal", "trim", "metal")[(i + k) % 4], (-0.23 + i * 0.12, -0.14 + i * 0.12), (-0.035, 0.0), (2.06 + k * 0.2, 2.18 + k * 0.2), 0, shade=0.7)
        for i, (a, b, d) in enumerate(((-0.18, 0.06, 0.34), (-0.06, 0.18, 0.46), (-0.18, 0.18, 0.28))):  # out of the box and in again
            p.tube(("accent", "secondary", "primary")[i], fillet([(a, -0.03, 2.1), (a, -0.10, 1.95), ((a + b) / 2, -0.09, 1.95 - d), (b, -0.10, 1.95), (b, -0.03, 2.1)], 0.12), 0.018, 5, shade=1.3)
        p.tube("secondary", [(-0.2, 0.09, 2.68), (-0.2, 0.09, 3.1)], 0.035, 6, shade=1.4)
        p.box("metal", (-0.28, -0.12), (0.03, 0.15), (3.06, 3.2), 0.01, shade=0.7)
    glow(p, AMBER, (0.2, 0.25), (-0.012, 0.0), (2.58, 2.62))
    shine(p, 0.1, -0.4, 2.4, AMBER, 4)
    p.solid()


# ---- boards ---------------------------------------------------------------------------------------------------
PAGES = {
    # Head, lines (big first), foot. Our own words.
    "race": ("NEXT RACE", ["NO RACE", "TODAY"], "THE PILOT IS ASLEEP"),
    "drone": ("DRONE FIGHT", ["OFF"], "ONE DRONE LEFT"),
    "rules": ("HOUSE RULES", ["PAY FIRST", "SHOOT", "OUTSIDE"], "NO THIRD RULE"),
    "wait": ("THE LANE", ["CLOSED", "ROCKS"], "AGAIN"),
    "odds": ("ODDS", None, "ALL BETS ARE LOST"),
    "luck": ("ADVICE", ["BET LESS", "RUN FAST"], "THE HOUSE"),
    "last": ("LAST RACE", ["NOBODY", "WON"], "NOBODY PAID"),
}


def board(p, w, h, page, r, tilt=0.0):
    """One betting board, its face to -Y and its middle at the origin."""
    head, lines, foot = PAGES[page]
    with p.at(roll=tilt), p.pin(BOARD):
        p.prism("secondary", octagon(-w / 2, -h / 2, w / 2, h / 2, min(w, h) * 0.05), -0.03, 0.05, "y", 0.012, 1, 0.8)
        p.plate("primary", -w / 2 + 0.03, -h / 2 + 0.03, w / 2 - 0.03, h / 2 - 0.03, -0.032, 0)
        cap = min(h * 0.10, w * 0.13)
        p.plate("emit_a", -w / 2 + 0.04, h / 2 - cap * 1.9, w / 2 - 0.04, h / 2 - 0.04, -0.034, 0, shade=0.55)
        p.text("dark", head, 0, -0.036, h / 2 - cap * 1.45, min(cap, (w - 0.2) / (len(head) * 0.74)), "center")
        if h > 0.6:
            p.plate("trim", -w / 2 + 0.04, -h / 2 + 0.05, w / 2 - 0.04, -h / 2 + 0.05 + cap * 0.9, -0.034, 0, shade=0.9)
            p.text("dark", foot, 0, -0.036, -h / 2 + 0.05 + cap * 0.2, min(cap * 0.5, (w - 0.2) / (len(foot) * 0.6)), "center")
        if lines:
            room = h - cap * 3.4
            size = min(room / len(lines) * 0.62, (w - 0.16) / (max(map(len, lines)) * 0.84))
            for i, line in enumerate(lines):
                z = h / 2 - cap * 1.9 - room * (i + 0.5) / len(lines) - size / 2
                p.text("emit_b", line, 0, -0.036, z, size, "center")
        else:
            n = max(4, int(h / 0.14))
            for i in range(n):
                z = h / 2 - cap * 2.4 - (h - cap * 3.6) * i / n
                p.plate("emit_b", -w / 2 + 0.1, z - 0.02, -w / 2 + 0.1 + (w - 0.45) * r.uniform(0.3, 0.75), z + 0.012, -0.034, 0, shade=0.35)
                p.plate("emit_a", w / 2 - 0.25, z - 0.025, w / 2 - 0.1, z + 0.02, -0.034, 0, shade=0.9 if i % 3 else 0.2)


def chains(p, w, h, z, up):
    """Two chains from the head of a board to what holds it."""
    with p.pin(IRON):
        for s in (-0.35, 0.35):
            p.tube("metal", [(s * w, 0.06, z + h / 2 - 0.08), (s * w * 0.9, 0.1, up)], 0.014, 5)


SIZE = {"s": (0.62, 0.5), "m": (0.85, 1.25), "l": (1.25, 1.9), "xl": (1.7, 2.5)}
for size, page, tilt in (("s", "wait", 0.13), ("s", "drone", -0.1), ("m", "rules", 0.05), ("m", "luck", -0.09), ("l", "race", 0.07), ("l", "odds", -0.05), ("xl", "odds", 0.09), ("xl", "race", -0.03), ("l", "last", 0.08)):

    @fitting(f"den.board.{size}.{page}", (SIZE[size][0] + 0.3, 0.3, 3.7), "Betting board on the wall, hung by eye", "den", BOARD)
    def _(p, size=size, page=page, tilt=tilt):
        w, h = SIZE[size]
        r = Random(size + page)
        z = 3.55 - h / 2 - 0.12
        with p.at(0, 0, z, 0, -0.12):
            board(p, w, h, page, r, tilt)
        chains(p, w, h, z, 3.68)
        for s in (-0.35, 0.35):
            wall_box(p, s * w * 0.9, 3.7, 0.2, 0.04, 0.05, 0.13)
        shine(p, 0, -0.6, z, "den:board", 3 + 3 * w)
        p.solid()


@fitting("den.rack.7", (7.2, 0.9, 4.0), "A frame of old rails at the edge of the pit: the race boards hang from its beam", "den", BOARD)
def _(p):
    with p.pin(IRON):
        for x in (-3.1, 3.1):
            p.box("primary", (x - 0.09, x + 0.09), (0.0, 0.18), (0, 3.95), 0.015, skip="d", shade=0.8)
            p.box("metal", (x - 0.2, x + 0.2), (-0.3, 0.4), (0, 0.05), 0.01, skip="d", shade=0.6)
            with p.at(x, 0.0, 0.04, 0, -0.42):
                p.box("primary", (-0.05, 0.05), (-0.26, -0.18), (0, 0.8), 0, skip="d", shade=0.7)
            s = -1 if x > 0 else 1
            p.prism("primary", [(x + s * 0.09, 3.2), (x + s * 0.65, 3.76), (x + s * 0.5, 3.76), (x + s * 0.09, 3.36)], 0.04, 0.14, "y", 0, 1, 0.7)
        p.box("primary", (-3.25, 3.25), (0.02, 0.16), (3.76, 3.9), 0.015, shade=0.9)
        for x in (-2.7, -0.3, 2.0):
            p.box("trim", (x - 0.1, x + 0.1), (0.0, 0.18), (3.74, 3.92), 0.01, shade=0.8)
        wall_box(p, -3.1, 0.42, 0.0)
        # The cable that feeds them runs along the beam and down one post.
        p.tube("dark", fillet([(2.9, 0.0, 3.92), (0.0, -0.01, 3.93), (-3.08, 0.0, 3.92), (-3.1, -0.02, 2.0), (-3.1, -0.02, 0.5)], 0.12), 0.026, 5, shade=1.8)
    for size, page, x, tilt in (("xl", "race", -1.95, -0.03), ("l", "last", 0.35, 0.05), ("m", "rules", 2.1, -0.05)):
        w, h = SIZE[size]
        z = 3.5 - h / 2
        with p.at(x, 0.02, z, 0, -0.07):
            board(p, w, h, page, Random(page), tilt)
            with p.at(roll=tilt), p.pin(IRON):  # its back is seen from the pit
                for up in (0.26, -0.26):
                    p.box("metal", (-w / 2 + 0.06, w / 2 - 0.06), (0.045, 0.08), (h * up - 0.04, h * up + 0.04), 0, shade=0.55)
        with p.at(x):
            chains(p, w, h, z, 3.78)
        shine(p, x, -0.6, z, "den:board", 3 + 3 * w)
    p.solid((-3.3, -0.3, -2.9, 0.4, 3.9), (2.9, -0.3, 3.3, 0.4, 3.9), (-2.85, -0.12, -1.05, 0.15, 3.5), (-0.35, -0.12, 1.05, 0.15, 3.5))


@fitting("den.noise.4", (4, 0.3, 2.8), "Large wall screen: it has lost its picture, and keeps some of a race", "den", COLD)
def _(p):
    r = Random("noise")
    with p.at(0, 0.02, 1.95, 0, -0.08, 0.035):
        with p.pin(IRON):
            p.prism("secondary", octagon(-1.9, -0.95, 1.9, 0.95, 0.08), -0.05, 0.1, "y", 0.02, 1, 1.3)
        with p.pin("den:screen"):
            p.plate("emit_a", -1.8, -0.85, 1.8, 0.85, -0.052, 0, shade=0.13)
            for i in range(26):
                z = r.uniform(-0.82, 0.8)
                a, w = r.uniform(-1.78, 1.2), r.uniform(0.2, 1.3)
                p.plate("emit_a", a, z, min(1.78, a + w), z + r.uniform(0.012, 0.05), -0.054, 0, shade=r.uniform(0.05, 0.3))
        with p.pin("den:screen"):
            for i in range(13):
                x, z, s = r.uniform(-1.2, 1.5), r.uniform(-0.6, 0.55), r.uniform(0.1, 0.32)
                p.flat("emit_b", [(x, z), (x + 0.04, z), (x + 0.04 - s * 0.4, z + s), (x - s * 0.4, z + s)], 0, -0.056, 0, shade=r.uniform(0.4, 0.9))
        with p.pin(IRON):  # a corner of the glass is gone
            p.flat("dark", [(1.8, -0.85), (1.8, -0.2), (1.45, -0.42), (1.3, -0.7), (1.05, -0.85)], 0, -0.057, 0, shade=1.5)
    shine(p, -0.8, -0.8, 1.9, COLD, 12)
    shine(p, 0.8, -0.8, 1.9, RED, 9)
    p.solid()


# ---- the hall ----------------------------------------------------------------------------------------------------
@fitting("den.bar.2", (2, 0.9, 0.95), "The bar: a stretch of ore conveyor with planks on it", "den", RED)
def _(p):
    with p.pin(IRON):
        for x in (-0.85, 0.85):
            p.box("primary", (x - 0.06, x + 0.06), (-0.34, 0.34), (0, 0.72), 0.015, skip="d", shade=0.8)
        for y in (-0.36, 0.36):
            p.box("accent", (-1, 1), (y - 0.035, y + 0.035), (0.6, 0.82), 0.01, skip="lr", shade=0.65)
        for i in range(8):
            p.prism("metal", ring(0.055, 8, 0, (-0.875 + i * 0.25, 0.70)), -0.33, 0.33, "y", 0, shade=0.6)
        p.box("dark", (-1, 1), (-0.3, 0.3), (0.22, 0.24), 0, shade=2)
    with p.pin("wood"):
        for i in range(3):
            p.box("primary", (-1, 1), (-0.42 + i * 0.29, -0.15 + i * 0.29), (0.82, 0.87), 0.01, skip="lr", shade=0.55 + 0.1 * (i % 2))
    glow(p, RED, (-0.95, 0.95), (-0.375, -0.355), (0.52, 0.56), 0)
    shine(p, 0, -0.8, 0.5, RED, 12)
    p.socket("top.1", -0.5, 0, 0.87, [0.4, 0.4])
    p.socket("top.2", 0.5, 0, 0.87, [0.4, 0.4])
    p.use(0, -0.95, 0, "customer")
    p.solid((-1, -0.42, 1, 0.42, 0.88))


@fitting("den.backbar.3", (3, 0.6, 2.4), "Bottles on the teeth of an old crusher drum", "den", RED)
def _(p):
    r = Random("backbar")
    with p.pin(IRON):
        for x in (-1.42, 1.42):
            p.box("primary", (x - 0.07, x + 0.07), (-0.2, 0.28), (0, 2.35), 0.02, skip="d", shade=0.8)
        for z in (0.5, 1.15, 1.8):
            p.box("metal", (-1.4, 1.4), (-0.16, 0.26), (z - 0.04, z), 0, shade=0.6)
            for i in range(9):
                p.prism("metal", [(-1.3 + i * 0.325 - 0.07, z - 0.04), (-1.3 + i * 0.325 + 0.07, z - 0.04), (-1.3 + i * 0.325, z - 0.17)][::-1], -0.18, 0.1, "y", 0, shade=0.8)
    glow(p, RED, (-1.3, 1.3), (0.26, 0.28), (0.6, 2.2), 0, "emit_a", 0.28, "b")
    for z in (0.5, 1.15, 1.8):
        for i in range(11):
            if r.random() < 0.25:
                continue
            x, h, w = -1.25 + i * 0.25, r.uniform(0.2, 0.36), r.uniform(0.045, 0.07)
            with p.pin(("pack:a", "pack:b", JUNK)[i % 3]):
                p.lathe(("accent", "primary", "secondary", "trim")[r.randrange(4)], [(w, z), (w, z + h * 0.62), (w * 0.4, z + h * 0.8), (w * 0.4, z + h), (0, z + h)], (x, 0.02), 7)
    shine(p, 0, -0.5, 1.5, RED, 16)
    p.solid()


@fitting("den.crusher", (4.6, 3, 3.6), "The ore crusher, dead: its jaw is a stage for bottles now", "den")
def _(p):
    r = Random("crusher")
    with p.pin(IRON):
        for y in (-1.3, 1.3):
            s = 1 if y > 0 else -1
            p.prism("primary", [(-2.1, 0), (2.1, 0), (2.25, 1.6), (1.6, 3.3), (-1.6, 3.3), (-2.25, 1.6)], y - 0.14, y + 0.14, "y", 0.03, 1, 0.8)
            for x in (-1.05, 1.05):
                p.prism("metal", ring(0.42, 12, 0, (x, 1.75)), y - 0.26, y + 0.26, "y", 0.03, 1, 0.55)
                p.prism("secondary", ring(0.16, 8, 0, (x, 1.75)), y - 0.36, y + 0.36, "y", 0.02, 1, 1.6)
        for x, turn in ((-1.05, 0.0), (1.05, 0.2)):
            p.prism("metal", ring(0.72, 14, turn, (x, 1.75)), -1.16, 1.16, "y", 0.02, 1, 0.6)
            for k in range(8):
                a = turn + pi * k / 4
                for j in range(3):
                    y = -0.8 + j * 0.8 + (0.35 if k % 2 else 0)
                    if y > 1.1 or r.random() < 0.15:
                        continue
                    with p.at(x + 0.72 * cos(a), y, 1.75 + 0.72 * sin(a), 0, 0, -a + pi / 2):
                        p.loft("trim", [(-0.03, cut_rect((-0.13, 0.13), (-0.13, 0.13), 0.03)), (0.2, cut_rect((-0.05, 0.05), (-0.05, 0.05), 0.01))], 0, 1, 0.8, (), "d")
        p.prism("accent", [(-1.9, 2.9), (1.9, 2.9), (2.2, 3.6), (-2.2, 3.6)], -1.45, -1.2, "y", 0.03, 1, 0.55)
        p.prism("accent", [(-1.9, 2.9), (1.9, 2.9), (2.2, 3.6), (-2.2, 3.6)], 1.2, 1.45, "y", 0.03, 1, 0.55)
        for i in range(8):
            a = -1.85 + i * 0.5
            p.flat("dark", [(a, 3.0), (a + 0.2, 3.0), (a + 0.4, 3.5), (a + 0.2, 3.5)], 0, -1.453, 0, shade=1.2)
        p.box("secondary", (-1.9, 1.9), (-1.1, 1.1), (0, 0.5), 0.03, skip="d", shade=1.5)
    glow(p, RED, (-1.5, 1.5), (-1.16, -1.12), (0.52, 0.58))
    shine(p, 0, -1.9, 1.3, RED, 26)
    shine(p, 0, 0, 3.2, RED, 10)
    p.solid((-2.2, -1.45, 2.2, 1.45, 3.4))


@fitting("den.conveyor.6", (6, 1.6, 5.2), "The slanted conveyor tube, with nothing left to carry", "den")
def _(p):
    a, b = (-2.4, 0.95), (2.9, 4.55)
    from math import atan2, hypot

    t, n = atan2(b[1] - a[1], b[0] - a[0]), hypot(b[0] - a[0], b[1] - a[1])
    with p.pin(IRON):
        with p.at(a[0], 0, a[1], 0, 0, -t):
            p.prism("metal", ring(0.62, 14), 0, n, "x", 0.02, 1, 0.5)
            for i in range(5):
                x = 0.12 + i * (n - 0.35) / 4
                p.prism("primary", ring(0.70, 14), x, x + 0.16, "x", 0.015, 1, 0.9)
            p.prism("dark", ring(0.5, 12), -0.02, 0.05, "x", 0, 1, 0.5)
            p.box("trim", (0.3, n - 0.3), (-0.12, 0.12), (0.6, 0.72), 0.01, shade=0.7)
            for i in range(7):
                p.box("accent", (0.6 + i * 0.75, 0.9 + i * 0.75), (-0.645, -0.6), (-0.1, 0.02), 0, shade=0.6)
        for x, h in ((-1.8, 0.75), (0.0, 1.95), (1.6, 3.0)):
            for y in (-0.55, 0.55):
                p.box("primary", (x - 0.08, x + 0.08), (y - 0.08, y + 0.08), (0, h), 0.015, skip="d", shade=0.75)
            p.box("primary", (x - 0.06, x + 0.06), (-0.55, 0.55), (h * 0.5, h * 0.5 + 0.12), 0, shade=0.7)
    p.solid((-2.6, -0.7, -0.4, 0.7, 1.3), (-0.15, -0.65, 0.15, 0.65, 2), (1.45, -0.65, 1.75, 0.65, 2.6))


@fitting("den.column", (1.1, 1.1, 4), "Two fat pipes that hold the roof", "den")
def _(p):
    with p.pin(IRON):
        for x, y, r, slot in ((-0.24, 0.06, 0.26, "metal"), (0.27, -0.05, 0.2, "primary")):
            p.lathe(slot, [(r * 1.35, 0), (r * 1.35, 0.14), (r, 0.2), (r, 1.7), (r * 1.25, 1.74), (r * 1.25, 1.95), (r, 2.0), (r, 3.98), (0, 3.98)], (x, y), 12, shade=0.7)
        for k in range(4):
            p.box("accent", (-0.44 + k * 0.1, -0.38 + k * 0.1), (-0.21, -0.2), (1.02, 1.3), 0, shade=0.6)
    p.solid((-0.55, -0.35, 0.5, 0.4, 4))


@fitting("den.bench.red", (2, 0.9, 0.85), "Bench out of a ship, red, its seat torn and taped", "den", RED)
def _(p):
    with p.pin(IRON):
        for x in (-0.8, 0.8):
            p.box("secondary", (x - 0.05, x + 0.05), (-0.34, 0.34), (0, 0.2), 0, skip="d", shade=1.6)
            p.box("secondary", (x - 0.05, x + 0.05), (0.2, 0.3), (0.1, 0.52), 0, shade=1.6)  # carries the back
    with p.pin(RED):
        for i in range(2):
            a = -0.98 + i * 0.99
            p.box("primary", (a, a + 0.97), (-0.42, 0.22), (0.18, 0.31), 0.04, 2)
            with p.at(0, 0.3, 0.3, 0, -0.18):
                p.box("primary", (a, a + 0.97), (-0.07, 0.07), (0, 0.5), 0.04, 2, 0.9)
    with p.pin(IRON):
        p.plate("metal", 0.3, -0.25, 0.55, -0.12, 0.3125, 0, "top", 0.9)
        p.plate("metal", 0.38, -0.36, 0.48, 0.0, 0.314, 0, "top", 0.8)
    p.use(-0.5, -0.1, 180, "sit")
    p.use(0.5, -0.1, 180, "sit")
    p.solid((-1, -0.42, 1, 0.2, 0.31), (-1, 0.2, 1, 0.45, 0.8))


def seat_(p, x, y, turn, paint="accent"):
    with p.at(x, y, 0, turn), p.pin(IRON):
        p.cylinder(paint, (0, 0), 0.19, (0, 0.30), 10, 0.02, 0.7)
        p.lathe("metal", [(0.195, 0.08), (0.2, 0.11), (0.195, 0.14)], (0, 0), 10, shade=0.7)


@fitting("den.table.guns", (1.4, 1.2, 0.95), "Table from a cable drum: a pistol, cards and cups", "den")
def _(p):
    with p.pin("wood"):
        p.cylinder("primary", (0, 0), 0.52, (0.5, 0.58), 14, 0.015, 0.55)
        p.cylinder("primary", (0, 0), 0.4, (0, 0.06), 12, 0.01, 0.45)
        p.cylinder("secondary", (0, 0), 0.2, (0.06, 0.5), 10, 0, 0.9)
    with p.pin(IRON), p.at(-0.12, -0.16, 0.6, 0.5):
        p.box("dark", (-0.17, 0.12), (-0.02, 0.02), (-0.005, 0.045), 0.005, shade=3)
        p.box("metal", (0.02, 0.1), (-0.02, 0.02), (-0.018, -0.005), 0)
        p.box("dark", (0.04, 0.11), (-0.12, -0.02), (-0.005, 0.03), 0.004, shade=2)
    with p.pin("paper"):
        for i, (x, y, a) in enumerate(((0.2, 0.1, 0.3), (0.26, 0.06, 0.7), (0.1, 0.25, -0.5), (-0.25, 0.2, 1.1))):
            with p.at(x, y, 0, a):
                p.plate("primary", -0.035, -0.05, 0.035, 0.05, 0.583 + i * 0.002, 0, "top", 0.8)
    with p.pin(JUNK):
        for x, y in ((0.3, -0.18), (-0.34, 0.02), (-0.02, 0.36)):
            p.cylinder("accent", (x, y), 0.04, (0.58, 0.68), 8, 0)
    for s in (0.06,):
        shine(p, 0, 0, 1.5, AMBER, 5)
    p.solid((-0.45, -0.45, 0.45, 0.45, 0.62))


@fitting("den.seat.can", (0.45, 0.45, 0.32), "Seat made of an oil can", "den")
def _(p):
    seat_(p, 0, 0, 0)
    p.use(0, 0, 0, "sit")
    p.solid((-0.19, -0.19, 0.19, 0.19, 0.3))


@fitting("den.tarp.2", (2.2, 0.7, 1.2), "A tarpaulin over the rail", "den", CLOTH)
def _(p):
    r = Random("tarp")
    n = 6 if p.lod else 10
    rows = [(-0.28, 0.25), (-0.16, 0.8), (-0.06, 1.14), (0.06, 1.14), (0.16, 0.7), (0.24, 0.42)]
    pts = [[(-1.05 + 2.1 * i / n, y * r.uniform(0.75, 1.25), z + r.uniform(-0.05, 0.05) * (1 if 0 < k < 3 or k > 3 else 2.4)) for i in range(n + 1)] for k, (y, z) in enumerate(rows)]
    with p.pin(CLOTH):
        for k in range(len(rows) - 1):
            for i in range(n):
                a, b, c, d = pts[k][i], pts[k][i + 1], pts[k + 1][i + 1], pts[k + 1][i]
                s = 0.8 + 0.35 * ((i + k) % 2) + r.uniform(-0.1, 0.1)
                p.face("primary", [a, b, c], shade=s)
                p.face("primary", [a, c, d], shade=s * 0.92)
    p.solid()


@fitting("den.pipe.down", (1, 0.6, 0.65), "Floor pipe from the west edge down through a collar in the floor", "den", AMBER)
def _(p):
    with p.pin(IRON):
        p.tube("primary", fillet([(-0.5, 0, 0.45), (0.12, 0, 0.45), (0.12, 0, 0.0)], 0.2), 0.13, 14, caps=False)
        with p.at(-0.45, 0, 0.45, 0, 0, pi / 2):
            p.lathe("metal", [(0.13, -0.05), (0.18, -0.05), (0.18, 0.05), (0.13, 0.05)], (0, 0), 14, shade=0.55)
        p.prism("metal", octagon(-0.14, -0.26, 0.38, 0.26, 0.08), 0, 0.05, "z", 0.01, 1, 0.6)
        for x, y in ((-0.06, -0.18), (0.3, -0.18), (-0.06, 0.18), (0.3, 0.18)):
            p.cylinder("metal", (x, y), 0.03, (0.05, 0.075), 6, 0, 0.9)
    p.solid((-0.5, -0.2, 0.35, 0.2, 0.62))


# ---- black market -----------------------------------------------------------------------------------------------
def loot(p, r, x0, x1, y0, y1, z, n):
    for i in range(n):
        x, y = r.uniform(x0, x1), r.uniform(y0, y1)
        with p.at(x, y, z, r.uniform(0, 6)):
            k = i % 4
            with p.pin((JUNK, "pack:a", IRON, "pack:b")[k]):
                if k == 0:
                    p.box("accent", (-0.09, 0.09), (-0.06, 0.06), (0, 0.1), 0.01)
                elif k == 1:
                    p.cylinder("primary", (0, 0), 0.05, (0, 0.16), 8, 0.01)
                elif k == 2:
                    p.box("metal", (-0.14, 0.14), (-0.035, 0.035), (0, 0.05), 0.01, shade=0.8)
                else:
                    p.box("trim", (-0.07, 0.07), (-0.07, 0.07), (0, 0.07), 0.01)


@fitting("den.stall.tarp.2", (2.2, 1.8, 2.3), "Goods on a tarp under a second tarp, and a lamp nobody looks at", "den", AMBER)
def _(p):
    r = Random("stall")
    with p.pin(IRON):
        for x in (-1.0, 1.0):
            for y, h in ((-0.75, 2.0), (0.8, 2.25)):
                p.tube("metal", [(x, y, 0), (x, y, h)], 0.028, 6, shade=0.7)
        for y, h in ((-0.75, 1.98), (0.8, 2.22)):
            p.tube("metal", [(-1.02, y, h), (1.02, y, h)], 0.02, 5, shade=0.7)
        p.tube("metal", [(0.2, -0.75, 1.99), (0.2, 0.8, 2.2)], 0.016, 5, shade=0.7)
    with p.pin(CLOTH):
        n = 6
        for i in range(n):
            for k in range(3):
                def q(a, b):
                    sag = 0.12 * sin(pi * a / n) + 0.1 * sin(pi * b / 3)
                    return (-1.05 + 2.1 * a / n, -0.82 + 1.66 * b / 3, 2.0 + 0.25 * b / 3 - sag)
                s = 0.85 + 0.25 * ((i + k) % 2)
                p.face("primary" if i != 4 else "trim", [q(i, k), q(i + 1, k), q(i + 1, k + 1), q(i, k + 1)], shade=s)
        p.plate("secondary", -0.95, -0.55, 0.95, 0.35, 0.012, 0, "top", 0.9)
    with p.pin(JUNK):
        p.box("primary", (-0.95, -0.2), (0.0, 0.42), (0.012, 0.34), 0.015, skip="d")
        p.box("primary", (0.1, 0.8), (0.05, 0.42), (0.012, 0.26), 0.015, skip="d", shade=0.8)
    loot(p, r, -0.8, 0.8, -0.45, -0.1, 0.014, 9)
    loot(p, r, -0.8, -0.3, 0.1, 0.3, 0.34, 4)
    loot(p, r, 0.2, 0.7, 0.12, 0.32, 0.26, 3)
    with p.pin(IRON):
        p.tube("secondary", [(0.2, 0.0, 2.05), (0.2, 0.0, 1.6)], 0.012, 4)
    glow(p, AMBER, (0.13, 0.27), (-0.07, 0.07), (1.46, 1.6), 0.03)
    shine(p, 0.2, -0.2, 1.3, AMBER, 20)
    p.solid((-1.0, -0.55, 1.0, 0.45, 0.4))


@fitting("den.suitcase", (1.0, 0.8, 0.7), "An open case on a crate, ready to be shut", "den")
def _(p):
    r = Random("suitcase")
    with p.pin(JUNK):
        p.box("primary", (-0.45, 0.45), (-0.3, 0.3), (0, 0.42), 0.015, skip="d", shade=0.8)
    with p.pin(IRON):
        p.box("dark", (-0.32, 0.32), (-0.24, 0.16), (0.42, 0.52), 0.015, shade=3)
        with p.at(0, 0.17, 0.52, 0, -0.35):
            p.box("dark", (-0.32, 0.32), (-0.02, 0.06), (0, 0.36), 0.015, shade=3)
    with p.pin(CLOTH):
        p.plate("accent", -0.28, -0.2, 0.28, 0.12, 0.5215, 0, "top", 0.8)
    loot(p, r, -0.22, 0.22, -0.14, 0.06, 0.522, 5)
    p.solid((-0.45, -0.3, 0.45, 0.3, 0.5))


@fitting("den.tank.stall", (3.2, 2.4, 3.0), "An ore washer cut open with a torch: a shop with a curtain", "den", GREEN)
def _(p):
    n, R = 18, 1.15
    with p.pin(IRON):
        for z in (0.0, 0.9, 2.55):
            p.lathe("metal", [(R + 0.06, z), (R + 0.06, z + 0.12)], (0, 0.05), n, shade=0.6)
        # The front is cut out; the edge of the cut is bare metal.
        a0, a1 = -pi / 2 + 0.72, 1.5 * pi - 0.72
        p.lathe("primary", [(R, 0), (R, 2.75)], (0, 0.05), n, a0, a1 - a0, 0.8)
        p.lathe("dark", [(R - 0.03, 2.75), (R - 0.03, 0)], (0, 0.05), n, a0, a1 - a0, 2.0)
        p.lathe("primary", [(R, 2.75), (0.6, 2.95), (0.35, 3.0)], (0, 0.05), n, shade=0.7)
        for a in (a0, a1):
            x, y = R * cos(a), 0.05 + R * sin(a)
            p.box("metal", (x - 0.04, x + 0.04), (y - 0.04, y + 0.04), (0, 2.75), 0, skip="d", shade=1.4)
        p.box("metal", (-0.8, 0.8), (-0.95, -0.55), (0.72, 0.78), 0.01, shade=0.7)
        for x in (-0.7, 0.7):
            p.box("secondary", (x - 0.04, x + 0.04), (-0.9, -0.6), (0, 0.72), 0, skip="d", shade=1.6)
        p.tube("trim", fillet([(1.1, 0.6, 2.2), (1.45, 0.75, 2.2), (1.45, 0.75, 0.0)], 0.2), 0.09, 8, shade=0.8)
        p.text("accent", "WASH 2", 0.0, -1.17, 2.25, 0.2, "center", shade=0.6)
    loot(p, Random("tank"), -0.65, 0.65, -0.88, -0.62, 0.78, 7)
    with p.pin(CLOTH):
        for i in range(4):
            x = 0.32 + i * 0.13
            p.box("accent", (x, x + 0.13), (-0.42 - 0.04 * (i % 2), -0.37 - 0.04 * (i % 2)), (0.25, 2.3), 0, shade=0.7 + 0.2 * (i % 2))
    glow(p, GREEN, (-0.5, 0.5), (0.95, 1.0), (1.9, 1.98))
    shine(p, 0, -0.2, 1.9, GREEN, 26)
    shine(p, 0, -1.6, 1.4, GREEN, 12)
    p.solid((-1.1, -0.95, 1.1, 1.15, 2.7))


@fitting("den.locker.stall", (1.2, 0.6, 2.0), "A miner's locker that opens for the right knock", "den", AMBER)
def _(p):
    r = Random("locker")
    with p.pin(IRON):
        p.box("trim", (-0.55, 0.03), (-0.2, 0.28), (0, 1.95), 0.015, skip="d", shade=0.8)
        for x0, x1, y0, y1 in ((0.05, 0.09, -0.2, 0.28), (0.51, 0.55, -0.2, 0.28), (0.09, 0.51, 0.24, 0.28)):
            p.box("trim", (x0, x1), (y0, y1), (0, 1.95), 0, skip="d", shade=0.7)
        p.box("trim", (0.05, 0.55), (-0.2, 0.28), (1.91, 1.95), 0, shade=0.8)
        for z in (0.08, 0.6, 1.1, 1.55):
            p.box("metal", (0.09, 0.51), (-0.16, 0.24), (z - 0.02, z), 0, shade=0.6)
        with p.at(0.55, -0.2, 0, -1.1):
            p.box("trim", (0, 0.46), (-0.02, 0.02), (0.03, 1.92), 0.008, shade=0.9)
        for i in range(4):
            p.plate("dark", -0.42, 1.6 + i * 0.05, -0.1, 1.62 + i * 0.05, -0.202, 0, shade=2)
    for z in (0.08, 0.6, 1.1):
        loot(p, r, 0.18, 0.42, -0.08, 0.12, z, 4)
    glow(p, AMBER, (0.12, 0.48), (-0.12, -0.08), (1.86, 1.9))
    shine(p, 0.3, -0.5, 1.4, AMBER, 12)
    p.solid((-0.55, -0.2, 0.55, 0.28, 1.95))


@fitting("den.curtain.2", (2, 0.24, 2.4), "A torn curtain on a cable, half drawn", "den", CLOTH)
def _(p):
    r = Random("curtain")
    with p.pin(IRON):
        for x in (-0.97, 0.97):
            p.box("metal", (x - 0.03, x + 0.03), (-0.03, 0.03), (0, 2.38), 0, skip="d", shade=0.7)
            p.box("metal", (x - 0.1, x + 0.1), (-0.1, 0.1), (0, 0.03), 0, skip="d", shade=0.6)
        p.tube("metal", [(-0.97, 0, 2.33), (0.97, 0, 2.33)], 0.015, 5)
    with p.pin(CLOTH):
        x = -0.93
        for i in range(10):
            w, s = 0.125, 1 if i % 2 else -1
            low = 0.18 + (0.55 if i in (6, 7) else 0) + r.uniform(0, 0.14)
            for back in (0, 1):
                q = [(x, 0.05 * s, low), (x + w, -0.05 * s, low + r.uniform(-0.05, 0.1) * (1 - back)), (x + w, -0.05 * s, 2.3), (x, 0.05 * s, 2.3)]
                p.face("trim" if i != 3 else "accent", q if not back else [(a, b + 0.006, c) for a, b, c in q][::-1], shade=1.0 + 0.2 * s)
            x += w
    p.solid((-1, -0.08, 1, 0.08, 1.0))


# ---- clinic ------------------------------------------------------------------------------------------------------
@fitting("den.surgery", (1.6, 1.6, 2.6), "The one good lamp of the port, over the one good table", "den", COLD)
def _(p):
    with p.pin(IRON):
        p.box("secondary", (0.5, 0.78), (0.45, 0.75), (0, 0.1), 0.02, skip="d", shade=1.6)
        p.tube("metal", fillet([(0.64, 0.6, 0.1), (0.64, 0.6, 2.35), (0.1, 0.1, 2.42), (0, 0, 2.2)], 0.2), 0.035, 7, shade=0.9)
        p.tube("accent", fillet([(0.68, 0.56, 0.3), (0.7, 0.55, 1.6), (0.66, 0.6, 2.2)], 0.1), 0.016, 5)
    with p.pin(COLD):
        p.lathe("primary", [(0.3, 2.06), (0.44, 2.08), (0.46, 2.14), (0.2, 2.24), (0, 2.24)], (0, 0), 14)
        for k in range(5):
            a = 2 * pi * k / 5
            p.lathe("emit_a", [(0, 2.045), (0.1, 2.045), (0.1, 2.07)], (0.24 * cos(a), 0.24 * sin(a)), 8, shade=1.0 if k != 3 else 0.12)
        p.lathe("emit_a", [(0.462, 2.09), (0.462, 2.13)], (0, 0), 14)
    shine(p, 0, -0.2, 1.7, COLD, 60)
    shine(p, 0, 0.2, 1.5, COLD, 25)
    p.solid((0.45, 0.4, 0.8, 0.8, 1.2))


@fitting("den.medcart", (1.0, 0.6, 1.1), "Instruments on a tool cart, bandages in an ammunition box", "den")
def _(p):
    r = Random("medcart")
    with p.pin(IRON):
        for x in (-0.42, 0.42):
            for y in (-0.2, 0.2):
                p.box("metal", (x - 0.02, x + 0.02), (y - 0.02, y + 0.02), (0.0, 0.86), 0, shade=0.8, skip="ud")
        for z in (0.25, 0.82):
            p.box("primary", (-0.46, 0.46), (-0.24, 0.24), (z, z + 0.04), 0.01, shade=0.9)
        for i in range(6):
            p.box("metal", (-0.38 + i * 0.07, -0.36 + i * 0.07), (-0.16, 0.0 + 0.03 * (i % 2)), (0.86, 0.875), 0, shade=1.3)
    with p.pin("paper"):
        for i in range(3):
            p.cylinder("primary", (0.12 + i * 0.12, 0.05), 0.05, (0.86, 0.96), 9, 0)
        p.box("primary", (-0.3, 0.1), (-0.14, 0.14), (0.29, 0.42), 0.02)
    with p.pin(JUNK):
        p.box("trim", (0.14, 0.4), (-0.16, 0.16), (0.29, 0.52), 0.02)
        p.flat("accent", blob(r, 0.09), -0.1, 0.1, 0.863, "top")
    p.solid((-0.46, -0.24, 0.46, 0.24, 0.9))


# ---- assay room: goods lose their marks --------------------------------------------------------------------------
@fitting("den.press.2", (2, 1.1, 2.2), "The assay press: it takes numbers off things now", "den", VIOLET)
def _(p):
    r = Random("press")
    with p.pin(IRON):
        p.box("secondary", (-0.95, 0.95), (-0.45, 0.45), (0, 0.7), 0.03, skip="d", shade=1.6)
        for x in (-0.62, 0.62):
            p.box("primary", (x - 0.1, x + 0.1), (0.05, 0.35), (0.7, 2.0), 0.02, shade=0.8)
        p.box("primary", (-0.75, 0.75), (-0.05, 0.42), (1.75, 2.15), 0.03, shade=0.9)
        p.cylinder("metal", (0, 0.12), 0.16, (1.2, 1.76), 12, 0.02, 0.8)
        p.box("metal", (-0.26, 0.26), (-0.1, 0.34), (1.1, 1.22), 0.02, shade=0.9)
        p.box("metal", (-0.5, 0.5), (-0.3, 0.4), (0.7, 0.76), 0.01, shade=0.7)
        for i in range(5):
            p.plate("accent", -0.85 + i * 0.36, 0.52, -0.67 + i * 0.36, 0.62, -0.453, 0, shade=0.6)
    with p.pin(JUNK):
        p.box("primary", (-0.2, 0.2), (-0.1, 0.25), (0.76, 1.0), 0.02)
    glow(p, VIOLET, (-0.45, 0.45), (-0.07, -0.05), (1.8, 1.86))
    glow(p, VIOLET, (-0.2, 0.2), (0.3, 0.36), (1.02, 1.06))
    shine(p, 0, -0.6, 1.5, VIOLET, 30)
    p.solid((-0.95, -0.45, 0.95, 0.45, 2.1))


@fitting("den.labels.2", (2, 0.6, 1.6), "Bench with peeled labels, new labels and a bin of old plates", "den")
def _(p):
    r = Random("labels")
    with p.pin(IRON):
        p.box("primary", (-0.98, 0.98), (-0.26, 0.28), (0.56, 0.62), 0.01, shade=0.7)
        for x in (-0.9, 0.9):
            p.box("secondary", (x - 0.05, x + 0.05), (-0.22, 0.24), (0, 0.56), 0, skip="d", shade=1.6)
        p.box("metal", (-0.95, 0.95), (0.24, 0.28), (0.62, 1.5), 0, shade=0.45)
    with p.pin("paper"):
        for i in range(12):
            with p.at(r.uniform(-0.8, 0.8), r.uniform(-0.15, 0.1), 0, r.uniform(0, 6)):
                p.plate(("primary", "accent", "trim")[i % 3], -0.07, -0.045, 0.07, 0.045, 0.623 + i * 0.0012, 0, "top", 0.9)
        for i in range(10):
            p.plate(("primary", "trim", "accent")[i % 3], -0.85 + (i % 5) * 0.36, 0.78 + (i // 5) * 0.34, -0.62 + (i % 5) * 0.36, 0.96 + (i // 5) * 0.34, 0.238, 0, shade=0.8)
    bag(p, 0.45, 0.0, 0.2)
    p.use(0, -0.7, 0, "staff")
    p.solid((-0.98, -0.26, 0.98, 0.28, 0.7))


# ---- lamp room: the board of lost ships -------------------------------------------------------------------------
@fitting("den.tags.4", (4, 0.3, 2.8), "The miners' tag board. A tag hangs for every ship that did not come back", "den", AMBER)
def _(p):
    r = Random("tags")
    with p.pin("wood"):
        p.prism("secondary", octagon(-1.95, 0.5, 1.95, 2.6, 0.05), 0.02, 0.13, "y", 0.012, 1, 0.9)
    with p.pin(IRON):
        p.box("primary", (-1.98, 1.98), (-0.02, 0.13), (2.58, 2.72), 0.012, shade=0.9)
        p.text("accent", "SHIFT", -1.85, 0.018, 2.3, 0.15, shade=0.4)
        for i in range(15):
            for k in range(5):
                if r.random() < 0.22:
                    continue
                x, z = -1.76 + i * 0.25, 2.1 - k * 0.34
                p.box("metal", (x - 0.008, x + 0.008), (-0.01, 0.02), (z, z + 0.016), 0)
                with p.at(x, -0.004, z, 0, 0, r.uniform(-0.25, 0.25)):
                    p.prism(r.choice(("metal", "metal", "accent", "trim", "primary")), octagon(-0.075, -0.2, 0.075, 0.02, 0.025), -0.01, 0.008, "y", 0, 1, r.uniform(0.6, 1.1))
    for i, x in enumerate((-1.3, -0.4, 0.7, 1.5)):
        with p.pin(JUNK):
            p.cylinder("metal", (x, -0.06), 0.045, (0.0, 0.08 + 0.03 * (i % 2)), 8, 0)
        glow(p, AMBER, (x - 0.014, x + 0.014), (-0.074, -0.046), (0.12, 0.17), 0)
    shine(p, 0, -0.6, 1.6, AMBER, 18)
    p.solid()


# ---- cabins -------------------------------------------------------------------------------------------------------
@fitting("den.mattress", (1.0, 2.0, 0.3), "A mattress on two pallets, a blanket and a bag", "den", CLOTH)
def _(p):
    with p.pin(JUNK):
        for y in (-0.8, -0.25, 0.3, 0.85):
            p.box("primary", (-0.46, 0.46), (y - 0.1, y + 0.1), (0, 0.1), 0, skip="d", shade=0.7)
    with p.pin(CLOTH):
        p.box("primary", (-0.45, 0.45), (-0.95, 0.95), (0.1, 0.25), 0.05, 2, 1.0)
        p.flat("secondary", blob(Random("m"), 0.24, 9, 0.4), 0.1, -0.4, 0.2525, "top", 0.9)
        with p.at(0, -0.3, 0.25, 0.06):
            p.box("trim", (-0.47, 0.47), (-0.6, 0.35), (-0.03, 0.05), 0.03, 2)
        with p.at(0, 0.72, 0.25, -0.1):
            p.box("secondary", (-0.3, 0.3), (-0.16, 0.16), (0, 0.1), 0.04, 2, 1.3)
    p.use(0.75, 0, 90, "sleep")
    p.solid((-0.45, -0.95, 0.45, 0.95, 0.28))


@fitting("den.laundry.3", (3, 0.45, 2.9), "Washing on a line between two brackets on the wall", "den", CLOTH)
def _(p):
    y0 = -0.12
    for s in (-1, 1):
        hook(p, s * 1.44, 2.84, 0.17, 0.29)
    with p.pin(IRON):
        p.tube("secondary", [(-1.44, y0, 2.84), (-0.7, y0, 2.72), (0.1, y0, 2.69), (0.8, y0, 2.72), (1.44, y0, 2.84)], 0.012, 4, shade=1.6)
    for x, w, h, slot, pin in ((-1.05, 0.34, 0.62, "primary", CLOTH), (-0.5, 0.42, 0.75, "trim", CLOTH), (0.02, 0.22, 0.5, "accent", CLOTH), (0.45, 0.4, 0.6, "secondary", CLOTH), (0.98, 0.3, 0.8, "primary", "paper")):
        z = 2.70 + 0.09 * (x / 1.44) ** 2
        with p.pin(pin):
            p.loft(slot, [(z - h, cut_rect((x - w / 2 - 0.02, x + w / 2 + 0.02), (y0 - 0.045, y0 + 0.045), 0.02)), (z + 0.02, cut_rect((x - w / 2, x + w / 2), (y0 - 0.018, y0 + 0.018), 0.008))], 0, 1, 0.8)
            if w > 0.3:  # sleeves
                for s in (-1, 1):
                    p.box(slot, (x + s * w * 0.62 - 0.05, x + s * w * 0.62 + 0.05), (y0 - 0.02, y0 + 0.02), (z - h * 0.55, z - 0.02), 0, shade=0.7)
    p.solid()


# ---- the workshop -------------------------------------------------------------------------------------------------
@fitting("den.wreck", (6.4, 4.2, 3.8), "The nose of a taken ship on blocks, half its skin off", "den")
def _(p):
    r = Random("wreck")
    sec = lambda s, up: [(-1.75 * s, up + 0.5 * s), (-1.35 * s, up), (1.35 * s, up), (1.75 * s, up + 0.5 * s), (1.6 * s, up + 1.7 * s), (0.9 * s, up + 2.3 * s), (-0.9 * s, up + 2.3 * s), (-1.6 * s, up + 1.7 * s)]
    st = [(-2.9, 1.0, 0.75), (-1.2, 1.0, 0.75), (0.6, 0.97, 0.78), (2.0, 0.78, 0.92), (2.95, 0.45, 1.2)]
    rings_ = [[(x, a, b) for a, b in sec(s, up)] for x, s, up in st]
    for k in range(4):
        A, B = rings_[k], rings_[k + 1]
        for i in range(8):
            j = (i + 1) % 8
            q = [A[i], A[j], B[j], B[i]]
            gone = (k, i) in {(0, 2), (0, 5), (1, 6), (1, 2), (0, 6), (2, 4), (0, 3)}
            if gone:
                continue
            c = [sum(v[t] for v in q) / 4 for t in range(3)]
            q2 = [tuple(v[t] + (c[t] - v[t]) * 0.035 for t in range(3)) for v in q]
            pin, slot, shade = (("cargo:white", "primary", 0.75), ("cargo:blue", "primary", 0.8), (IRON, "primary", 0.8), (IRON, "metal", 0.6))[0 if r.random() < 0.55 else r.randrange(4)]
            with p.pin(pin):
                p.face(slot, q2[::-1], shade=shade)
            with p.pin(IRON):
                p.face("dark", [tuple(v[t] + (0 if t == 0 else (c[t] * 0 + (0 if t == 1 else 1.9) - v[t]) * 0.02) for t in range(3)) for v in q2], shade=2)
    with p.pin(IRON):  # frames, where the skin is gone
        for x, s, up in ((-2.9, 1.0, 0.75), (-2.05, 0.985, 0.76), (-1.2, 0.985, 0.76), (-0.3, 0.97, 0.77), (0.6, 0.955, 0.79)):
            pts = [(x, a, b) for a, b in sec(s * 0.975, up + 0.03)]
            p.tube("accent", pts, 0.06, 5, closed=True, shade=0.7)
        for a, b in (sec(0.96, 0.8)[i] for i in (0, 3, 5, 6)):
            p.tube("metal", [(-2.9, a, b), (0.6, a, b)], 0.04, 5, shade=0.7)
        p.box("secondary", (-2.8, 0.4), (-1.2, 1.2), (0.86, 0.95), 0, shade=1.6)
        for x in (-2.3, 0.3):  # blocks
            for y in (-1.1, 1.1):
                p.box("trim", (x - 0.25, x + 0.25), (y - 0.3, y + 0.3), (0, 0.4), 0.02, skip="d", shade=0.7)
                p.box("metal", (x - 0.2, x + 0.2), (y - 0.25, y + 0.25), (0.4, 0.78), 0.02, shade=0.6)
        # Cables of the ship: out of their box, through where the skin is gone, cut off on the floor.
        p.box("metal", (-2.78, -1.42), (0.92, 1.16), (0.95, 1.13), 0.015, shade=0.75)
        for i, x in enumerate((-2.68, -2.5, -1.82, -1.6)):
            p.tube(("accent", "secondary", "primary", "dark")[i], fillet([(x, 1.1, 1.05), (x, 1.5, 0.98), (x + 0.12, 1.75, 0.4), (x - 0.04, 1.9, 0.04)], 0.2), 0.03, 5, shade=1.4)
        # A lamp under a bar from beam to beam.
        p.box("metal", (-1.62, -1.48), (-0.88, 0.88), (2.95, 3.03), 0.01, shade=0.7)
    with p.pin(IRON):
        p.face("dark", [(2.2, 0.75, 2.45), (2.2, -0.75, 2.45), (2.85, -0.35, 2.1), (2.85, 0.35, 2.1)][::-1], shade=1.6)
    glow(p, AMBER, (-1.6, -1.5), (-0.4, 0.4), (2.88, 2.95))
    shine(p, -1.4, -1.2, 1.7, AMBER, 26)
    shine(p, -1.4, 0.4, 2.2, AMBER, 14)
    p.solid((-3.0, -1.7, 3.0, 1.7, 3.0))


@fitting("den.engine", (2, 1.2, 1.9), "A ship's engine on a stand, being asked where it came from", "den")
def _(p):
    with p.pin(IRON):
        for x in (-0.6, 0.6):
            for s in (-1, 1):
                p.tube("accent", [(x, s * 0.5, 0.03), (x, 0, 0.85)], 0.045, 6, shade=0.7)
            p.tube("accent", [(x, -0.5, 0.05), (x, 0.5, 0.05)], 0.04, 6, shade=0.7)
        p.box("accent", (-0.7, 0.7), (-0.05, 0.05), (0.8, 0.9), 0, shade=0.7)
        with p.at(-0.85, 0, 1.3, 0, 0, pi / 2):
            p.lathe("metal", [(0.36, 0), (0.4, 0.12), (0.4, 0.7), (0.3, 0.85), (0.22, 1.05), (0.34, 1.35), (0.46, 1.75), (0.42, 1.75), (0.2, 1.1)], (0, 0), 14, shade=0.75)
            for z in (0.2, 0.45):
                p.lathe("primary", [(0.42, z), (0.42, z + 0.1)], (0, 0), 14)
        p.tube("accent", fillet([(-0.6, -0.35, 1.45), (-0.5, -0.55, 1.2), (-0.1, -0.5, 1.1), (0.0, -0.3, 1.25)], 0.1), 0.03, 6)
    p.solid((-0.95, -0.5, 0.95, 0.5, 1.7))


@fitting("den.generator", (2.2, 1.2, 1.7), "Generator from three others, taped, with its cover off", "den", AMBER)
def _(p):
    r = Random("generator")
    with p.pin(IRON):
        p.box("secondary", (-1.05, 1.05), (-0.5, 0.5), (0, 0.16), 0.02, skip="d", shade=1.6)
        p.box("trim", (-1.0, -0.15), (-0.42, 0.42), (0.16, 1.3), 0.03, shade=0.8)
        for i in range(5):
            p.box("dark", (-0.9, -0.25), (-0.435, -0.40), (0.5 + i * 0.14, 0.56 + i * 0.14), 0, shade=2)
        p.prism("metal", ring(0.42, 14, 0, (0, 0.72)), -0.12, 0.72, "x", 0.02, 1, 0.6)
        for i in range(4):
            p.prism("primary", ring(0.45, 14, 0, (0, 0.72)), 0.02 + i * 0.17, 0.08 + i * 0.17, "x", 0, 1, 0.9)
        p.prism("accent", ring(0.3, 10, 0, (0, 0.72)), 0.72, 0.98, "x", 0.02, 1, 0.7)
        p.tube("metal", fillet([(-0.75, 0.2, 1.3), (-0.75, 0.2, 1.62), (-0.3, 0.3, 1.66)], 0.1), 0.08, 8, shade=0.6)
        for i in range(5):
            p.tube(("accent", "secondary", "dark", "primary", "accent")[i], fillet([(-0.2, -0.3 + i * 0.05, 1.2), (0.1 + i * 0.1, -0.6, 1.0 - i * 0.08), (0.4 + i * 0.1, -0.56, 0.4), (0.2 + i * 0.14, -0.56, 0.12)], 0.15), 0.024, 5, shade=1.5)
        p.box("metal", (0.1, 0.88), (-0.6, -0.49), (0.0, 0.18), 0.015, shade=0.7)  # where they are plugged in
        for x, z in ((0.3, 1.14), (0.5, 1.1)):  # tape
            p.box("accent", (x - 0.05, x + 0.05), (-0.32, 0.32), (z - 0.02, z + 0.02), 0, shade=1.1)
    glow(p, RED, (-0.4, -0.3), (-0.45, -0.42), (1.14, 1.2))
    glow(p, AMBER, (-0.62, -0.5), (-0.45, -0.42), (1.14, 1.2))
    shine(p, -0.4, -0.8, 1.1, AMBER, 10)
    p.solid((-1.05, -0.5, 1.05, 0.5, 1.3))


# ---- nobody is in charge ---------------------------------------------------------------------------------------------
@fitting("den.bracket", (0.6, 0.5, 3.2), "Where a camera hung", "den")
def _(p):
    with p.pin(IRON):
        p.box("metal", (-0.12, 0.12), (0.18, 0.23), (2.75, 3.05), 0.01, shade=0.7)
        p.tube("metal", fillet([(0, 0.18, 2.95), (0, -0.05, 2.95), (0.05, -0.12, 2.72)], 0.05), 0.022, 6, shade=0.8)
        p.box("dark", (-0.02, 0.12), (-0.17, -0.08), (2.62, 2.74), 0.01, shade=2)
        p.tube("accent", fillet([(0.05, -0.12, 2.64), (0.08, -0.02, 2.42), (0.04, 0.2, 2.6), (0.04, 0.2, 2.78)], 0.08), 0.012, 4)
    p.solid()


@fitting("den.notice.2", (2.2, 0.1, 2.5), "The old company's rules, painted over by hand", "den", CLOTH)
def _(p):
    r = Random("notice")
    with p.pin("paper"):
        p.prism("primary", octagon(-0.95, 1.2, 0.95, 2.4, 0.04), -0.01, 0.045, "y", 0.008, 1, 0.45)
        p.text("secondary", "ALL HANDS", -0.82, -0.012, 2.14, 0.15, shade=0.9)
        for i in range(4):
            p.plate("secondary", -0.82, 1.92 - i * 0.14, -0.82 + r.uniform(0.9, 1.55), 1.955 - i * 0.14, -0.012, 0, shade=1.3)
    with p.pin(RED):
        p.flat("primary", [(-0.98, 1.42), (-0.2, 1.35), (0.98, 1.5), (0.96, 1.86), (0.1, 1.78), (-0.95, 1.9)], 0, -0.015, 0, shade=0.8)
        for x in (-0.7, -0.1, 0.5):
            p.plate("primary", x, r.uniform(0.95, 1.2), x + 0.03, 1.45, -0.015, 0, shade=0.8)
    with p.pin("paper"):
        p.text("primary", "NO ONE HOME", 0, -0.018, 1.55, 0.18, "center", shade=0.9)
    p.solid()


@fitting("den.dart.1", (1.0, 0.1, 2.4), "A wanted poster of some station watch. It is the dart board", "den")
def _(p):
    r = Random("dart")
    with p.pin("wood"):
        p.prism("primary", ring(0.46, 14, 0, (0, 1.72)), 0.0, 0.05, "y", 0.01, 1, 0.5)
    with p.pin("paper"), p.at(0, 0, 0, 0, 0, 0.0):
        with p.at(0.02, 0, 1.72, 0, 0, 0.09):
            p.plate("primary", -0.26, -0.36, 0.26, 0.36, -0.003, 0, shade=0.7)
            p.text("accent", "WANTED", 0, -0.006, 0.22, 0.095, "center")
            p.flat("secondary", ring(0.11, 10, 0, (0, 0.02)), 0, -0.006, 0)
            p.flat("secondary", [(-0.17, -0.26), (0.17, -0.26), (0.13, -0.1), (-0.13, -0.1)], 0, -0.006, 0)
    with p.pin(RED):
        for q in (0.3, 0.16):
            a, b = ring(q, 16, 0, (0.0, 1.72)), ring(q + 0.018, 16, 0, (0.0, 1.72))
            for i in range(16):
                p.flat("primary", [a[i], a[(i + 1) % 16], b[(i + 1) % 16], b[i]], 0, -0.009, 0)
    with p.pin(IRON):
        for _ in range(5):
            x, z = r.uniform(-0.17, 0.17), 1.72 + r.uniform(-0.17, 0.17)
            p.tube("metal", [(x, 0, z), (x + 0.01, -0.12, z + 0.03)], 0.007, 4)
            p.box("accent", (x - 0.02, x + 0.04), (-0.16, -0.11), (z + 0.02, z + 0.05), 0)
    p.solid()


@fitting("den.bullets.2", (2, 0.06, 2.2), "Bullet marks, and a plate over the worst", "den")
def _(p):
    r = Random("bullets")
    with p.pin(IRON):
        for i in range(16):
            x, z = r.uniform(-0.9, 0.9), 1.3 + 0.45 * r.uniform(-1, 1) + x * 0.12 if i else 1.3
            q = r.uniform(0.022, 0.04)
            p.flat("metal", blob(r, q * 2, 7, 0.4), x, 0.006, z, shade=1.1)
            p.flat("dark", ring(q, 7), x, 0.003, z, shade=0.4)
        with p.at(0.35, 0, 1.55, 0, 0, -0.15):
            p.prism("trim", octagon(-0.24, -0.2, 0.24, 0.2, 0.03), -0.02, 0.002, "y", 0, 1, 0.8)
    p.solid()


# What the old company called the place. Somebody rolled paint over it, not very well.
OLD = {"crusher": "CRUSHER HALL", "wash": "ORE WASH", "decon": "DECONTAMINATION", "assay": "ASSAY", "tools": "TOOL STORE", "cabins": "SHIFT CABINS", "control": "CONTROL", "dock": "ORE DOCK", "cells": "SAMPLE CELLS"}
for key, word in OLD.items():

    @fitting(f"den.old.{key}", (2.8, 0.1, 3.7), f"Old sign of the works, painted over: {word}", "den", CLOTH)
    def _(p, key=key, word=word):
        r = Random("old" + key)
        cap = min(0.34, 2.45 / (len(word) * 0.8))
        with p.at(0, 0, 3.3, 0, 0, r.uniform(-0.015, 0.015)):
            with p.pin(IRON):
                p.prism("secondary", octagon(-1.35, -0.27, 1.35, 0.27, 0.05), -0.02, 0.045, "y", 0.008, 1, 1.1)
                p.plate("accent", -1.3, -0.24, 1.3, -0.19, -0.0215, 0, shade=0.5)
            with p.pin("paper"):
                p.text("primary", word, 0, -0.03, -cap / 2 + 0.02, cap, "center", shade=0.62)
            # A roller went over some of the letters and ran dry at both ends; the letters are raised and show through.
            with p.pin(RED if key in ("crusher", "cabins", "dock") else CLOTH):
                w = min(1.15, len(word) * cap * 0.3)
                x, tone = r.uniform(-0.9, 0.9 - w), 0.5
                edge = [(x + w * i / 6, -0.21 + r.uniform(-0.012, 0.012)) for i in range(7)] + [(x + w + 0.05 * (k % 2) + 0.02, -0.12 + k * 0.1) for k in range(4)]
                edge += [(x + w * i / 6, 0.215 + r.uniform(-0.012, 0.012)) for i in range(6, -1, -1)] + [(x - 0.05 * (k % 2) - 0.02, 0.18 - k * 0.1) for k in range(4)]
                p.flat("primary", edge, 0, -0.0245, 0, shade=tone)
                for k in range(11):
                    z = -0.19 + k * 0.038
                    for a, s in ((x + w, 1), (x, -1)):
                        d = r.uniform(0.05, 0.4)
                        lo, hi = sorted((a, max(-1.3, min(1.3, a + s * d))))
                        if hi - lo > 0.03:
                            p.plate("primary", lo, z, hi, z + r.uniform(0.006, 0.02), -0.0245, 0, shade=tone)
                for _ in range(3):
                    d = x + r.uniform(0.1, 0.9) * w
                    p.plate("primary", d, -0.265, d + 0.018, -0.2, -0.0245, 0, shade=tone)
        p.solid()


HANDS = {"bar": ("BAR", RED), "beds": ("BEDS", RED), "doctor": ("DOCTOR?", GREEN), "shop": ("WE BUY", AMBER), "pit": ("PIT", VIOLET)}
for key, (word, paint) in HANDS.items():

    @fitting(f"den.sign.{key}", (2.0, 0.2, 3.5), f"Sign bent from old tubes: {word}; not every letter works", "den", paint)
    def _(p, word=word, paint=paint):
        wide = [{"W": 0.9, "M": 0.85, "I": 0.3, " ": 0.3}.get(c, 0.62) + 0.16 for c in word]  # of a letter with the gap behind it, in caps
        cap = min(0.40, 1.58 / (sum(wide) - 0.16))
        with p.pin(IRON), p.at(0, 0, 3.0, 0, 0, 0.03):
            p.prism("secondary", octagon(-0.95, -0.32, 0.95, 0.32, 0.05), -0.0, 0.08, "y", 0.012, 1, 0.9)
        dead = len(word) - 2
        with p.pin(paint), p.at(0, 0, 3.0, 0, 0, 0.03):
            for i, c in enumerate(word):
                if c != " ":
                    p.text("emit_a", c, (sum(wide[:i]) + (wide[i] - 0.16) / 2 - (sum(wide) - 0.16) / 2) * cap, -0.012, -cap / 2, cap, "center", shade=0.1 if i == dead else 1.0)
        shine(p, 0, -0.5, 2.7, paint, 16)
        p.solid()


# ---- what other rooms were for ------------------------------------------------------------------------------
@fitting("den.cell.3", (3.2, 2.6, 2.6), "Cells for ore samples: people sleep in them now, two high; the gates slide, and a ladder goes up between them", "den", CLOTH)
def _(p):
    for x in (-1.5, 0, 1.5):
        for y in (-0.8, 1.2):
            post(p, x, y, 2.5, 0.05)
    with p.pin(IRON):
        for z in (0.12, 1.26, 2.46):
            p.box("primary", (-1.55, 1.55), (-0.85, 1.25), (z - 0.05, z + 0.02), 0, shade=0.7)
        # Back and sides are mesh, the front is a rail with a gate for each bed.
        for z0, z1 in ((0.16, 1.2), (1.3, 2.4)):
            with p.at(0, 1.2, 0):
                mesh_wall(p, -1.45, 1.45, z0, z1, 0, 0.2)
            for x in (-1.5, 1.5):
                with p.at(x, 0.2, 0, pi / 2):
                    mesh_wall(p, -0.95, 0.95, z0, z1, 0, 0.2)
            p.box("metal", (-1.45, 1.45), (-0.92, -0.86), (z1 + 0.0, z1 + 0.05), 0, shade=0.8)
    for s in (-1, 1):
        for k, (z0, z1) in enumerate(((0.16, 1.18), (1.3, 2.38))):
            # Pushed to the outside, so the half beside the ladder is open.
            a, b = sorted((s * 0.78, s * 1.44))
            with p.at(0, -0.89, 0):
                mesh_wall(p, a, b, z0 + 0.03, z1, 0, 0.13)
            with p.pin(IRON):
                for x in (a, b):
                    p.box("accent", (x - 0.025, x + 0.025), (-0.915, -0.865), (z0, z1 + 0.02), 0, shade=0.7)
                p.box("accent", (a, b), (-0.915, -0.865), (z0, z0 + 0.05), 0, shade=0.7)
                x = s * 1.11
                p.box("accent", (x - 0.2, x + 0.2), (-0.94, -0.905), (z1 - 0.34, z1 - 0.1), 0, shade=0.8)
                p.text("dark", str(11 + (s > 0) + 2 * k), x, -0.943, z1 - 0.29, 0.14, "center")
            x0, x1 = sorted((s * 0.12, s * 1.4))
            with p.pin(CLOTH):
                p.slab("primary" if (k + (s > 0)) % 2 else "secondary", (x0, x1), (-0.74, 1.1), (z0, z0 + 0.14), 0.05, 0.02, 1, 0.9)
                p.slab("trim", (x0 + 0.05, x1 - 0.2 * k), (-0.55, 0.6), (z0 + 0.13, z0 + 0.24), 0.06, 0.03, 1, 0.9)
                p.slab("accent", (x0 + 0.25, x1 - 0.25), (0.68, 1.04), (z0 + 0.13, z0 + 0.27), 0.05, 0.03, 1, 0.8)
    with p.pin(IRON):  # the ladder, bolted to the post in the middle
        for x in (-0.2, 0.2):
            p.tube("metal", fillet([(x, -1.06, 0.0), (x, -1.06, 2.5), (x, -0.84, 2.5)], 0.08), 0.024, 6, shade=0.9)
        for i in range(8):
            p.tube("metal", [(-0.2, -1.06, 0.28 + i * 0.28), (0.2, -1.06, 0.28 + i * 0.28)], 0.018, 5, shade=1.0)
        for z in (0.6, 1.7):
            p.box("metal", (-0.22, 0.22), (-1.05, -0.84), (z - 0.02, z + 0.02), 0, shade=0.6)
    with p.pin(CLOTH):  # a blanket for a door, pushed aside
        for i in range(3):
            p.box("accent", (-1.42 + i * 0.09, -1.34 + i * 0.09), (-0.80 - 0.02 * (i % 2), -0.76 - 0.02 * (i % 2)), (1.34, 2.38), 0, shade=0.7 + 0.15 * (i % 2))
    with p.pin(IRON):
        p.box("secondary", (0.55, 0.75), (-0.6, -0.4), (2.38, 2.44), 0.01, shade=1.5)
    glow(p, AMBER, (0.59, 0.71), (-0.56, -0.44), (2.32, 2.38))
    shine(p, 0.66, -1.2, 2.2, AMBER, 8)
    p.solid((-1.55, -0.92, 1.55, 1.25, 2.5), (-0.24, -1.1, 0.24, -0.92, 2.5))


def old_tank(p, r, h, n, hoops):
    """Every rail of its ladder is held by stays that reach the shell."""
    q = Random("tank")
    with p.pin(IRON):
        for i in range(4):
            with p.at(r * 0.785 * cos(pi / 4 + i * pi / 2), r * 0.785 * sin(pi / 4 + i * pi / 2), 0, pi / 4 + i * pi / 2):
                p.box("secondary", (-0.1, 0.1), (-0.08, 0.08), (0, 0.55), 0.01, skip="d", shade=1.5)
                p.box("metal", (-0.17, 0.17), (-0.14, 0.14), (0, 0.04), 0, skip="d", shade=0.6)
    p.lathe("primary", [(0.4, 0.34), (r * 0.9, 0.42), (r, 0.6), (r, h - 0.4), (r * 0.9, h - 0.2), (r * 0.55, h - 0.04), (0, h)], (0, 0), n, shade=0.75)
    with p.pin(IRON):
        p.lathe("primary", [(r + 0.004, 0.62), (r + 0.004, 0.86)], (0, 0), n, shade=0.6)
        for z in hoops:
            p.lathe("metal", [(r, z - 0.05), (r + 0.03, z - 0.04), (r + 0.03, z + 0.04), (r, z + 0.05)], (0, 0), n, shade=0.45)
        p.lathe("metal", [(0.2, h - 0.04), (0.2, h + 0.1), (0, h + 0.1)], (0, 0), 12, shade=0.6)
        for a, z in ((-0.3, 1.32), (0.35, 2.14), (2.2, 1.4)):
            with p.at(0, 0, z, a, 0, q.uniform(-0.2, 0.2)):
                p.prism("trim", octagon(-0.22, -0.18, 0.22, 0.18, 0.03), -r - 0.015, -r + 0.06, "y", 0, 1, 0.8, "1")
        p.tube("metal", fillet([(-0.3, -r + 0.04, 0.8), (-0.3, -r - 0.12, 0.8), (-0.3, -r - 0.12, 0.05)], 0.06), 0.05, 7, shade=0.7)
        p.prism("accent", ring(0.1, 8, 0, (-0.3, 1.0)), -r - 0.14, -r - 0.10, "y", 0, shade=0.8)
        p.box("accent", (-0.32, -0.28), (-r - 0.135, -r - 0.105), (0.8, 1.0), 0, shade=0.8)
        # Its outlet, at the height of the floor pipes.
        p.tube("primary", [(r - 0.2, 0, 0.45), (ceil(r), 0, 0.45)], 0.13, 14, caps=False)
        with p.at(ceil(r) - 0.05, 0, 0.45, 0, 0, pi / 2):
            p.lathe("metal", [(0.13, -0.05), (0.18, -0.05), (0.18, 0.05), (0.13, 0.05)], (0, 0), 14, shade=0.55)
        # Every rail of the ladder is held by stays that reach the shell.
        with p.at(0, 0, 0, pi / 2 - 0.5):
            for x in (-0.19, 0.19):
                p.tube("accent", fillet([(x, -r - 0.17, 0.0), (x, -r - 0.17, h - 0.3), (x, -r + 0.1, h - 0.24)], 0.08), 0.022, 6, shade=0.7)
                for z in hoops:
                    p.box("accent", (x - 0.015, x + 0.015), (-r - 0.17, -r + 0.05), (z - 0.03, z + 0.03), 0, shade=0.6)
            for k in range(int((h - 0.55) / 0.32)):
                p.tube("accent", [(-0.19, -r - 0.17, 0.25 + k * 0.32), (0.19, -r - 0.17, 0.25 + k * 0.32)], 0.015, 5, shade=0.8)
    glow(p, AMBER, (-0.06, 0.06), (-r - 0.035, -r - 0.02), (1.9, 1.95))
    shine(p, 0, -r - 0.35, 1.8, AMBER, 4)
    p.solid((-r - 0.02, -r - 0.02, r + 0.02, r + 0.02, h + 0.1))


fitting("den.tank.2", (2.0, 2.2, 3.4), "Old tank of the works: patched, rusty round the feet, its ladder on stays", "den")(lambda p: old_tank(p, 0.84, 3.1, 22, (0.95, 1.75, 2.55)))
fitting("den.tank.4", (4.0, 4.2, 4.4), "The big old tank of the pump room, patched with whatever was left", "den")(lambda p: old_tank(p, 1.8, 4.2, 36, (0.95, 1.85, 2.75, 3.65)))


@fitting("den.lock.stall.3", (3.2, 1.3, 3.2), "An old airlock whose inner door jammed half open. Somebody put shelves in it", "den", AMBER)
def _(p):
    r = Random("lock")
    shape = lambda k: octagon(-1.5 * k, 1.5 - 1.5 * k, 1.5 * k, 1.5 + 1.5 * k, 0.6 * k)
    with p.pin(IRON):
        # A thick frame of eight sides, with the yellow teeth of a warning still on it.
        outer, inner = shape(1.0), shape(0.8)
        for i in range(8):
            j = (i + 1) % 8
            quad = [outer[i], outer[j], inner[j], inner[i]]
            p.prism("trim" if i % 2 else "secondary", quad, -0.55, 0.5, "y", 0.02, 1, 0.9 if i % 2 else 1.5)
            for t in (0.2, 0.55):
                q = lambda u, v, f: (u[0] + (v[0] - u[0]) * f, u[1] + (v[1] - u[1]) * f)
                p.flat("accent", [q(outer[i], outer[j], t), q(outer[i], outer[j], t + 0.18), q(inner[i], inner[j], t + 0.28), q(inner[i], inner[j], t + 0.1)], 0, -0.555, 0, shade=0.7)
        p.box("dark", (-1.2, 1.2), (0.42, 0.5), (0.4, 2.7), 0, shade=1.4)
        # The leaf that stayed where it was, and the pry bar in it.
        p.prism("primary", [(0.55, 0.42), (1.18, 0.62), (1.18, 2.48), (0.55, 2.68)], -0.2, -0.06, "y", 0.02, 1, 0.75)
        p.tube("metal", [(0.4, -0.3, 0.5), (0.62, -0.18, 1.5)], 0.03, 5)
        for z in (0.95, 1.6, 2.2):
            p.box("trim", (-1.15, 0.55), (0.0, 0.42), (z - 0.04, z), 0, shade=1.0)
        p.box("secondary", (-1.2, 0.5), (-0.5, -0.1), (0.35, 0.98), 0.03, shade=1.8)
    for z in (0.95, 1.6):
        loot(p, r, -1.05, 0.4, 0.06, 0.36, z, 6)
    loot(p, r, -1.05, 0.35, -0.42, -0.18, 0.98, 5)
    glow(p, AMBER, (-0.7, 0.2), (0.1, 0.18), (2.52, 2.6))
    shine(p, -0.3, -0.5, 2.2, AMBER, 30)
    p.solid((-1.5, -0.55, 1.5, 0.5, 3.1))


@fitting("den.shower.2", (2.0, 0.8, 3.0), "Nozzles that once washed dust off miners. One still drips", "den", COLD)
def _(p):
    with p.pin(IRON):
        for x in (-0.95, 0.95):
            p.tube("trim", [(x, 0.0, 0), (x, 0.0, 2.7), (x * 0.9, -0.12, 2.85)], 0.06, 7, shade=0.9)
        p.tube("trim", [(-0.86, -0.14, 2.86), (0.86, -0.14, 2.86)], 0.06, 7, shade=0.9)
        for x in (-0.6, 0, 0.6):
            p.cylinder("metal", (x, -0.16), 0.11, (2.66, 2.78), 8, 0, 0.9)
        p.tube("metal", [(0.95, -0.06, 1.1), (0.95, -0.2, 1.1)], 0.09, 8, shade=1.0)
        for i in range(5):
            p.plate("accent", -0.9 + i * 0.38, -0.36, -0.72 + i * 0.38, -0.26, 0.005, 0, "top", 0.6)
        p.box("metal", (-0.5, 0.5), (-0.2, 0.2), (0.0, 0.02), 0, shade=0.5, skip="d")
    p.solid((-1.0, -0.06, -0.88, 0.06, 2.7), (0.88, -0.06, 1.0, 0.06, 2.7))


# ---- small life ------------------------------------------------------------------------------------------------------
@fitting("den.pipe.leak", (2.7, 0.5, 2.35), "A pipe on the wall with a joint that nobody ever repaired", "den", IRON)
def _(p):
    """It drips from (0.3, -0.27, 1.71) into den.bucket.drip under it: station-small-life.ts."""
    y, z = -0.27, 1.9
    with p.pin(IRON):
        # Out of the wall and into it again, each end through a collar.
        p.tube("trim", fillet([(-1.15, 0.0, z), (-1.15, y, z), (1.15, y, z), (1.15, 0.0, z)], 0.17), 0.1, 12, caps=False, shade=1.1)
        for x in (-1.15, 1.15):
            with p.at(x, 0, z, 0, pi / 2):
                p.lathe("secondary", [(0.09, 0.0), (0.2, 0.0), (0.2, 0.045), (0.1, 0.06)], (0, 0), 12, shade=1.5)
        for x in (-0.72, 0.78):
            p.box("secondary", (x - 0.035, x + 0.035), (y - 0.13, 0.0), (z - 0.15, z - 0.11), 0, shade=1.4)
            p.box("secondary", (x - 0.035, x + 0.035), (y - 0.14, y - 0.105), (z - 0.15, z + 0.1), 0, shade=1.4)
        # The joint: two flanges that do not meet any more.
        with p.at(0.0, y, z, 0, 0, 0):
            for x, turn in ((0.22, 0.05), (0.33, -0.06)):
                with p.at(x, 0, 0, turn):
                    p.prism("metal", ring(0.165, 12), -0.024, 0.024, "x", 0.006, 1, 0.7)
            with p.fine():
                for i in range(5):
                    a = 0.5 + 2 * pi * i / 6
                    p.tube("metal", [(0.17, 0.135 * cos(a), 0.135 * sin(a)), (0.38, 0.135 * cos(a), 0.135 * sin(a))], 0.014, 5, shade=1.2)
        # What it did to the wall: damp under the bracket, and runs that end round.
        for x, wide, low in ((0.13, 0.045, 1.2), (0.27, 0.07, 0.62), (0.4, 0.04, 0.95), (0.78, 0.04, 1.3)):
            end = [(x + wide * cos(a), low - wide * sin(a) * 1.4) for a in (0.0, 0.6, 1.2, pi / 2, pi - 1.2, pi - 0.6, pi)]
            p.flat("trim", [(x + wide * 1.5, 1.8), *end, (x - wide * 1.4, 1.8)], 0, -0.004, 0, shade=0.42)
        # A valve, shut, for all the good it did.
        p.cylinder("secondary", (-0.32, y), 0.045, (z + 0.09, z + 0.24), 8, 0, 1.6)
    with p.pin(RED):
        with p.at(-0.32, y, z + 0.25):
            p.lathe("primary", [(0.105, -0.018), (0.135, -0.018), (0.135, 0.018), (0.105, 0.018), (0.105, -0.018)], (0, 0), 12, shade=1.2)
            for a in (0.4, 0.4 + pi / 2):
                with p.at(0, 0, 0, a):
                    p.box("primary", (-0.115, 0.115), (-0.014, 0.014), (-0.01, 0.01), 0, shade=1.0)
    with p.pin(CLOTH):
        # Rags and tape round it, and an end that hangs down.
        for k, (x, wide) in enumerate(((0.235, 0.05), (0.29, 0.05), (0.345, 0.045))):
            p.prism("trim" if k == 1 else "primary", ring(0.185 + 0.012 * (k % 2), 9, 0.2 * k, (y, z)), x - wide / 2, x + wide / 2, "x", 0.01, 1, 1.15)
        with p.at(0.29, y, z - 0.17, 0.25, 0.08):
            p.prism("primary", [(-0.05, 0.02), (0.06, 0.02), (0.045, -0.13), (0.01, -0.19), (-0.035, -0.12)], -0.008, 0.008, "y", 0, 1, 0.95)
    p.solid()


@fitting("den.bucket.drip", (0.62, 0.62, 0.38), "A bucket that has been full for years, and the water round it", "den", JUNK)
def _(p):
    """It stands under the joint of den.pipe.leak; its water is at 0.21: station-small-life.ts."""
    r = Random("drip")
    with p.pin(JUNK):
        p.lathe("trim", [(0.0, 0.02), (0.15, 0.02), (0.2, 0.36), (0.215, 0.36), (0.165, 0.0), (0.0, 0.0)], (0, 0), 14, shade=1.1)
        p.lathe("metal", [(0.2, 0.35), (0.222, 0.35), (0.222, 0.375), (0.2, 0.375), (0.2, 0.35)], (0, 0), 14, shade=0.8)
        p.flat("dark", ring(0.178, 14), 0, 0, 0.21, "top", 2.2)
        with p.fine():
            p.tube("metal", [(-0.215, 0.0, 0.34), (-0.2, -0.13, 0.2), (0.0, -0.225, 0.13), (0.2, -0.13, 0.2), (0.215, 0.0, 0.34)], 0.008, 4)
        p.flat("glass", [(x, v) for x, v in blob(r, 0.36, 15, 0.22, 1.35)], 0.02, -0.12, 0.006, "top", 0.6)
    p.solid((-0.22, -0.22, 0.22, 0.22, 0.36))


@fitting("den.sweeper", (0.66, 0.62, 0.36), "A small floor cleaner of the old company. It looks to -Y", "den", AMBER)
def _(p):
    """Nobody told it that the mine has closed. It moves by itself: station-small-life.ts."""
    with p.pin(AMBER):
        p.loft("primary", [(0.05, ring(0.255, 14)), (0.16, ring(0.265, 14)), (0.21, ring(0.215, 14))], 0.018, 2, 1.25)
        p.prism("trim", ring(0.2, 14), 0.2, 0.225, "z", 0.008, 1, 0.8)
    with p.pin(IRON):
        # The bumper, worn from all the walls, and what it rolls on.
        p.lathe("dark", [(0.262, 0.07), (0.292, 0.07), (0.292, 0.125), (0.262, 0.125)], (0, 0), 14, pi + 0.35, pi - 0.7, shade=2.6)
        p.cylinder("dark", (0, 0), 0.2, (0.012, 0.06), 10, 0, 2.0)
        # A brush at each side of its nose.
        for s in (-1, 1):
            p.cylinder("metal", (s * 0.19, -0.2), 0.035, (0.03, 0.085), 8, 0, 0.9)
            with p.pin(CLOTH):
                p.prism("accent", ring(0.105, 9, 0.3 * s, (s * 0.19, -0.2)), 0.008, 0.032, "z", 0, 1, 1.3)
        # The lid of its bin is open: it is full.
        p.box("secondary", (-0.12, 0.12), (0.02, 0.17), (0.225, 0.26), 0.008, shade=1.4)
        with p.at(0, 0.17, 0.26, 0, -0.95):
            p.box("trim", (-0.13, 0.13), (-0.16, 0.0), (0.0, 0.018), 0.004, shade=1.1)
    with p.pin(JUNK):
        with p.at(0.03, 0.09, 0.285, 0.5):
            p.prism("accent", ring(0.04, 8), -0.06, 0.06, "x", 0)
        with p.at(-0.06, 0.1, 0.27, -0.4, 0.3):
            p.box("trim", (-0.045, 0.045), (-0.04, 0.04), (0, 0.045), 0, shade=1.2)
    with p.pin("safety"):
        slashes(p, 0.0, 0.14, 0.05, -0.294, 3)
    # One eye.
    with p.pin(IRON):
        p.box("dark", (-0.07, 0.07), (-0.15, -0.07), (0.22, 0.285), 0.014, shade=2.0)
    glow(p, COLD, (-0.045, 0.045), (-0.158, -0.148), (0.24, 0.268), 0)
    p.solid()
