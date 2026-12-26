"""Offices and control rooms: wood shelves and slats, council table, consoles, big screens, information kiosk, bins."""

from math import atan2, pi

from forms import GRAPHITE, STEEL, bar_lamp, cut_rect, fillet, fitting, handle, inset, octagon, panel, ring, screen, slashes, strip, structure, studs, ticks


@fitting("shelf.office", (2, 0.45, 2.3), "Office shelf in warm wood with lit boards; takes books, boxes and hanging plants", "office")
def _(p):
    with p.pin("wood"):
        for x in (-0.98, -0.02, 0.94):
            p.box("primary", (x, x + 0.04), (-0.18, 0.22), (0.0, 2.28), 0.008)
        for z in (0.36, 0.96, 1.52, 2.24):
            p.box("primary", (-0.98, 0.98), (-0.19, 0.22), (z - 0.04, z), 0.008)
        p.box("trim", (-0.96, 0.96), (0.185, 0.22), (0.05, 2.22), 0, shade=0.7, skip="b")
        for i in range(4):
            a = -0.93 + i * 0.475
            p.box("primary", (a, a + 0.425), (-0.175, -0.15), (0.05, 0.31), 0.008, 1, 0.9)
    for i in range(4):
        a = -0.93 + i * 0.475
        handle(p, a + 0.14, a + 0.28, 0.25, -0.175)
    for z in (0.96, 1.52, 2.24):
        p.box("emit_b", (-0.92, 0.92), (0.14, 0.165), (z - 0.058, z - 0.042), 0)
    for i, z in enumerate((0.36, 0.96, 1.52)):
        p.socket(f"board.{i + 1}", 0, 0.0, z, [1.8, 0.34])
    p.light(0, -0.25, 1.4, "warm", 6, 0.3)


@fitting("slats.2", (2, 0.1, 2.6), "Warm wood slats for an office wall", "office")
def _(p):
    p.box("dark", (-1, 1), (0.02, 0.05), (0, 2.6), 0, skip="b")
    with p.pin("wood"):
        n = 16
        for i in range(n):
            x = -1 + 2 * (i + 0.5) / n
            p.box("primary", (x - 0.038, x + 0.038), (-0.045, 0.025), (0.06, 2.56), 0.008, 1, (1.0, 0.9, 1.06, 0.94)[i % 4], skip="b")
    p.box("emit_b", (-0.98, 0.98), (-0.02, 0.01), (2.57, 2.595), 0)
    p.solid()


# The large screens on the walls of stations: a deep case on two arms, its lower edge over 1 m from the floor.
# The glass (x, z, w, h) of the two widest is the same, so that one picture or page of the game fits on either.
GLASS = -1.88, 1.19, 3.76, 1.78
GLASS_2 = -1.08, 1.35, 2.16, 1.215


def wall_case(p, back, glass=GLASS):
    """The case behind a glass with its arms and its cable. `back` is the wall. The face it returns is where the picture lies."""
    face, skin = back - 0.305, back - 0.105
    x, z, w, h = glass
    top, half, run = z + h, w / 2 + 0.12, min(0.52, h * 0.3)
    # Two arms carry it, a hand's breadth off the wall. From above one sees them, and the gap.
    for s in (-1, 1):
        arm = s * half * 0.56
        p.box("dark", (arm - 0.17, arm + 0.17), (back - 0.022, back), (z + 0.25, top + 0.20), 0.008, skip="b", shade=1.7)
        for a in (-0.11, 0.11):
            p.box("metal", (arm + a - 0.028, arm + a + 0.028), (skin - 0.03, back - 0.015), (z + 0.32, top + 0.145), 0.010, 1, STEEL)
        studs(p, [(arm + a, top + 0.165) for a in (-0.13, 0.0, 0.13)], back - 0.022, 0.015)
    p.prism("metal", octagon(-half, z - 0.13, half, top + 0.10, 0.17), face + 0.035, skin, "y", 0.022, 1, GRAPHITE * 1.5)
    # Light from its back falls on the wall all round: that is what shows from steep above that it hangs free.
    with p.pin("screen"):
        for i, shade in enumerate((0.55, 0.30, 0.15, 0.07)):
            a, b = (octagon(-half - g, z - 0.13 - g, half + g, top + 0.10 + g, 0.17 + g * 0.6) for g in (0.045 * i - 0.05, 0.045 * i - 0.005))
            for k in range(8):
                p.flat("emit_a", [a[k], a[(k + 1) % 8], b[(k + 1) % 8], b[k]], 0, back - 0.004, shade=shade)
    # The rim before the glass stands proud, in the colour of the room; its corners are bolted.
    for s in (-1, 1):
        rim = [(-0.40, -0.13), (-0.17, -0.13), (0, 0.04), (0, run), (-0.09, run - 0.08), (-0.09, 0.02), (-0.14, -0.03), (-0.30, -0.03)]
        for end in ([(s * (half + a), z + c) for a, c in rim], [(s * (half + a), top - 0.015 - c) for a, c in rim]):
            p.prism("primary", end, face - 0.030, face + 0.045, "y", 0.012, 1)
        studs(p, [(s * (half - 0.045), z + run - 0.16), (s * (half - 0.045), top - run + 0.145)], face - 0.030, 0.013)
    p.prism("dark", octagon(x - 0.025, z - 0.025, x + w + 0.025, top + 0.025, 0.05), face - 0.004, face + 0.04, "y", 0.005, 1, 0.7)
    # The lip under the glass: lamp bar, slashes and the small light that says it is on.
    bar_lamp(p, -half * 0.275, half * 0.275, z - 0.082, face + 0.036, 0.030)
    slashes(p, half * 0.43, z - 0.112, 0.055, face + 0.0345, 4)
    with p.fine():
        p.cylinder_front("emit_b", -half * 0.43, z - 0.082, 0.014, face + 0.036, 0.010, 8)
        for i in range(5):
            a = -half * 0.66 - 0.10 + i * 0.07
            p.box("dark", (a, a + 0.04), (face + 0.028, face + 0.04), (z - 0.105, z - 0.06), 0, skip="b", shade=0.5)
    # Its long sides are not bare: a groove runs round the middle of the case.
    for s in (-1, 1):
        p.box("dark", (min(s * half, s * (half + 0.004)), max(s * half, s * (half + 0.004))), (skin - 0.075, skin - 0.055), (z + 0.10, top - 0.13), 0, shade=0.5)
    # Warm air leaves at the top, where the camera of the game looks.
    groups = int(2 * half - 0.4)
    for a in (i + 0.02 - groups / 2 for i in range(groups)):
        for i in range(7):
            p.box("dark", (a + i * 0.145, a + 0.09 + i * 0.145), (face + 0.075, skin - 0.022), (top + 0.09, top + 0.104), 0, skip="d", shade=0.4)
    # The cable runs down to its box on the wall.
    c = half * 0.68
    p.tube("dark", fillet([(c, skin - 0.02, z - 0.06), (c, skin - 0.02, z - 0.24), (c, back - 0.045, z - 0.36), (c, back - 0.045, 0.60)], 0.05), 0.022, 7, shade=1.5)
    p.box("metal", (c - 0.15, c + 0.15), (back - 0.085, back), (0.36, 0.62), 0.014, 1, GRAPHITE * 1.5, skip="b")
    p.box("emit_b", (c - 0.085, c + 0.085), (back - 0.09, back - 0.08), (0.555, 0.575), 0, skip="b")
    studs(p, [(c + a, 0.40) for a in (-0.11, 0.11)], back - 0.085, 0.012)
    # One centimetre before the painted picture, so that a live one covers it cleanly.
    p.socket("screen", 0, face - 0.023, z + h / 2, [w, h])
    p.solid()
    return face - 0.006


@fitting("chart.orbit", (4, 0.34, 3.18), "Large wall screen at eye height, on two arms: the system with its orbits", "office")
def _(p):
    y = wall_case(p, 0.06)
    x, z, w, h = GLASS
    with p.pin("screen"):
        screen(p, x, z, w, h, y, "system")
    p.light(0, -0.6, z + h / 2, "cool", 5, 0.4)


@fitting("screen.wall.1", (1.2, 0.1, 2.2), "Small wall screen in a pale frame, hung at eye height", "office")
def _(p):
    p.prism("primary", octagon(-0.6, 1.30, 0.6, 2.14, 0.10), -0.03, 0.05, "y", 0.018, 2)
    with p.pin("screen"):
        screen(p, -0.52, 1.38, 1.04, 0.68, -0.032, "list")
    p.box("emit_b", (-0.30, 0.30), (-0.034, -0.02), (1.325, 1.35), 0)
    p.socket("screen", 0, -0.044, 1.72, [1.04, 0.68])
    p.light(0, -0.4, 1.7, "cool", 2.5, 0.3)
    p.solid()


@fitting("shelf.wall.2", (2, 0.3, 2.1), "Two wood boards on the wall with books, a plant and a small lamp", "office")
def _(p):
    with p.pin("wood"):
        for z in (1.28, 1.74):
            p.box("primary", (-0.98, 0.98), (-0.14, 0.15), (z, z + 0.045), 0.01, 2)
    p.box("emit_b", (-0.90, 0.90), (0.11, 0.14), (1.715, 1.735), 0)
    for x in (-0.7, 0.7):
        p.box("dark", (x - 0.02, x + 0.02), (0.09, 0.15), (1.16, 1.90), 0.004)
    with p.pin("pack:a"):
        for z, x0, k in ((1.325, -0.88, 9), (1.785, 0.10, 11)):
            x = x0
            for i in range(k):
                w, h = 0.035 + 0.011 * (i * 7 % 4), 0.21 + 0.03 * (i * 5 % 4)
                p.box(("primary", "trim", "accent", "secondary", "metal")[(i * 3 + k) % 5], (x, x + w), (-0.08, 0.10), (z, z + h), 0.004, skip="bd")
                x += w + 0.004
    p.lathe("primary", [(0.055, 1.325), (0.08, 1.33), (0.095, 1.45), (0.08, 1.45), (0, 1.43)], (0.45, 0), 10)
    p.lathe("accent", [(0.05, 1.785), (0.06, 1.79), (0.045, 1.95), (0.02, 1.99), (0, 1.99)], (-0.6, 0), 10)
    p.socket("top.1", 0.45, 0, 1.43, [0.2, 0.2])
    p.light(0, -0.2, 1.65, "warm", 4, 0.3)
    p.solid()


@fitting("table.council", (6, 2.4, 0.76), "Council table in wood with a light line and a screen well; ten seats", "office")
def _(p):
    o = cut_rect((-2.95, 2.95), (-1.15, 1.15), 0.55)
    with p.pin("wood"):
        p.loft("primary", [(0.69, o), (0.76, o)], 0.02, 2)
    p.loft("metal", [(0.63, inset(o, 0.10)), (0.70, inset(o, 0.10))], 0, 1, GRAPHITE * 1.4, (), "u")
    q = inset(o, 0.42)
    p.loft("metal", [(0.75, q), (0.768, inset(q, 0.01))], 0.004, 1, GRAPHITE * 1.2, (), "d")
    with p.pin("screen"):
        c = inset(q, 0.10)
        p.flat("emit_a", c, 0, 0, 0.7695, "top", 0.12)
        for k in range(9):
            x = -1.9 + k * 0.475
            p.plate("emit_a", x, -0.45, x + 0.012, 0.45, 0.7705, 0, "top", 0.4)
        for r in (0.18, 0.32):
            a, b = ring(r, 28), ring(r - 0.012, 28)
            for i in range(28):
                j = (i + 1) % 28
                p.flat("emit_a", [a[i], a[j], b[j], b[i]], 0, 0, 0.771, "top", 0.9)
    for x in (-1.75, 1.75):
        f = cut_rect((x - 0.55, x + 0.55), (-0.45, 0.45), 0.16)
        p.loft("dark", [(0, f), (0.08, f)], 0.01, 1)
        p.loft("primary", [(0.07, inset(f, 0.05)), (0.62, inset(f, 0.14))], 0.025, 2)
        for a, b in zip(f, f[1:] + f[:1]):
            if abs(b[0] - a[0]) + abs(b[1] - a[1]) > 0.45:
                strip(p, "emit_b", a, b, 0.095, 0.03, -0.052)
    n = 0
    for x in (-1.8, -0.6, 0.6, 1.8):
        for s in (-1, 1):
            n += 1
            p.use(x, s * 1.5, 0 if s < 0 else 180, "sit")
            p.socket(f"top.{n}", x, s * 0.94, 0.76, [0.5, 0.28])


@fitting("console.desk.2", (2, 1.2, 1.25), "Control console: sloped desk with keys, two raised screens; the operator sits at +Y", "control")
def _(p):
    p.box("dark", (-0.96, 0.96), (-0.42, 0.30), (0, 0.10), 0, skip="d")
    # Back shell with a chamfer; the desk leans to the operator.
    side = [(-0.56, 0.08), (-0.56, 0.86), (-0.42, 1.0), (-0.10, 1.0), (0.10, 0.84), (0.56, 0.74), (0.56, 0.64), (0.22, 0.60), (0.22, 0.08)]
    p.prism("primary", side, -1.0, 1.0, "x", 0.028, 2)
    panel(p, "secondary", -0.90, 0.16, -0.03, 0.80, -0.56, 0.09, 0.028, 0.014, 1.5)
    panel(p, "secondary", 0.03, 0.16, 0.90, 0.80, -0.56, 0.09, 0.028, 0.014, 1.5)
    bar_lamp(p, -0.78, 0.78, 0.115, -0.56, 0.045)
    slashes(p, 0.52, 0.28, 0.16, -0.5895)
    ticks(p, -0.80, 0.26, 0.40, 0.08, -0.5895)
    # Keys and lamps on the slope, drawn for somebody at +Y.
    tilt = atan2(0.10, 0.46)
    with p.at(0, 0.33, 0.792, pi, 0):
        with p.at(0, 0, 0, 0, tilt):
            p.box("dark", (-0.90, 0.90), (-0.19, 0.20), (-0.004, 0.008), 0.003, skip="d")
            for bx in (-0.82, 0.10):
                for r in range(4):
                    for c in range(9):
                        k = (r * 5 + c * 3) % 11
                        slot, paint = ("metal", "") if k > 2 else ("emit_a", "screen") if k == 0 else ("emit_b", "")
                        with p.pin(paint or p._pin):
                            if p.lod:  # far away only the lit keys show
                                if k < 3:
                                    p.plate(slot, bx + c * 0.082, -0.15 + r * 0.082, bx + c * 0.082 + 0.062, -0.092 + r * 0.082, 0.012, 0, "top", 0.8)
                            else:
                                p.box(slot, (bx + c * 0.082, bx + c * 0.082 + 0.062), (-0.15 + r * 0.082, -0.092 + r * 0.082), (0.008, 0.020), 0, shade=0.55 if slot == "metal" else 0.8, skip="d")
    for x, kind in ((-0.48, "chart"), (0.48, "map")):
        with p.at(x, -0.22, 0.98, pi, -0.20):
            p.prism("secondary", octagon(-0.44, -0.05, 0.44, 0.30 + 0.0, 0.05), -0.03, 0.04, "y", 0.014, 1, 1.4)
            with p.pin("screen"):
                screen(p, -0.405, -0.02, 0.81, 0.29, -0.032, kind)
    p.light(0, 0.35, 1.15, (0.25, 0.5, 1.0), 4, 0.3)
    p.use(-0.0, 1.0, 180, "sit")


@fitting("console.end", (1, 1.2, 1.25), "Closes a console row on the left; the mirror of it stands turned in the plan", "control")
def _(p):
    p.box("dark", (-0.40, 0.48), (-0.40, 0.26), (0, 0.10), 0, skip="d")
    q = [(-0.12, -0.56), (0.5, -0.56), (0.5, 0.44), (-0.12, 0.44), (-0.46, 0.10), (-0.46, -0.22)]
    p.loft("primary", [(0.08, q), (0.84, q), (1.0, inset(q, (0.14, 0, 0.0, 0.10, 0.10, 0.10)))], 0.028, 2)
    for i, (a, b) in enumerate(zip(q, q[1:] + q[:1])):
        n = ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5
        if i in (0, 3, 4, 5):
            with p.edge(a, b):
                panel(p, "secondary", 0.05, 0.16, n - 0.05, 0.78, 0.0, 0.06, 0.026, 0.012, 1.5)
                bar_lamp(p, 0.08, n - 0.08, 0.115, 0.0, 0.04)
    p.socket("top.1", 0.08, -0.05, 1.0, [0.5, 0.6])


def drone_mark(p, x, z, r, slot="accent", y=0.0):
    """A drone from above: body, four arms and four rings. x, z is the middle, r half of its width."""
    n = 8 if p.lod else 14
    for a in (-1, 1):
        for b in (-1, 1):
            c = x + a * r * 0.66, z + b * r * 0.66
            o, i = ring(r * 0.34, n, 0, c), ring(r * 0.21, n, 0, c)
            for k in range(n):
                j = (k + 1) % n
                p.flat(slot, [o[k], o[j], i[j], i[k]], 0, y)
            t = r * 0.07
            p.flat(slot, [(x + a * t, z - b * t), (x + a * r * 0.52 + a * t, z + b * r * 0.52 - b * t), (x + a * r * 0.52 - a * t, z + b * r * 0.52 + b * t), (x - a * t, z + b * t)][:: a * b], 0, y - 0.0012)
    p.flat(slot, octagon(x - r * 0.24, z - r * 0.32, x + r * 0.24, z + r * 0.32, r * 0.1), 0, y - 0.0024)


@fitting("console.drone", (1, 0.9, 1.06), "Drone console: raked screen, two sticks, and behind it the lit ring over which the game shows a small drone", "drones")
def _(p):
    o = cut_rect((-0.40, 0.40), (-0.24, 0.40), 0.12)
    p.loft("dark", [(0, o), (0.08, o)], 0.01, 1)
    p.loft("primary", [(0.07, inset(o, 0.05)), (0.50, inset(o, 0.03)), (0.66, inset(o, -0.03))], 0.024, 2)
    # Legs of the desk run up its sides as one orange band.
    with p.pin("cargo:amber"):
        for s in (-1, 1):
            p.prism("primary", [(-0.30, 0.0), (-0.06, 0.0), (0.02, 0.44), (0.10, 0.80), (-0.02, 0.86), (-0.42, 0.62), (-0.42, 0.54), (-0.14, 0.50)], s * 0.45 - 0.045, s * 0.45 + 0.045, "x", 0.016, 2)
    # The desk: a ledge with two sticks, then the screen, raked to the person before it.
    p.box("metal", (-0.41, 0.41), (-0.42, -0.24), (0.55, 0.61), 0.014, 2, GRAPHITE * 1.6)
    with p.at(0, -0.30, 0.60, 0, -0.98):
        p.prism("metal", octagon(-0.41, 0.0, 0.41, 0.46, 0.05), -0.03, 0.05, "y", 0.012, 1, GRAPHITE * 1.2)
        p.prism("dark", octagon(-0.37, 0.04, 0.37, 0.42, 0.03), -0.036, -0.026, "y", 0.004, 1, 0.7)
        p.socket("screen", 0, -0.0385, 0.23, [0.72, 0.36], 0.98)
    for x in (-0.27, 0.27):
        p.cylinder("dark", (x, -0.355), 0.045, (0.605, 0.625), 12, 0.004)
        p.tube("metal", [(x, -0.355, 0.62), (x, -0.365, 0.68)], 0.010, 6, caps=False)
        with p.pin("cargo:amber"):
            p.lathe("primary", [(0, 0.672), (0.022, 0.678), (0.026, 0.694), (0.018, 0.708), (0, 0.712)], (x, -0.366), 10)
    # The ring the small drone floats over, held by two horns.
    p.lathe("secondary", [(0.24, 0.60), (0.25, 0.78), (0.23, 0.80)], (0, 0.18), 20, shade=1.4)
    p.lathe("metal", [(0.23, 0.80), (0.215, 0.815), (0.185, 0.815), (0.175, 0.80)], (0, 0.18), 20, shade=0.8)
    p.flat("dark", ring(0.176, 10 if p.lod else 20, 0, (0, 0.18)), 0, 0, 0.806, "top")
    n = 10 if p.lod else 20
    a, b = ring(0.150, n, 0, (0, 0.18)), ring(0.115, n, 0, (0, 0.18))
    with p.pin("leather"):  # its lamps are orange in every faction, as in the arena
        for i in range(n):
            j = (i + 1) % n
            p.flat("emit_b", [a[i], a[j], b[j], b[i]], 0, 0, 0.8085, "top")
        p.flat("emit_b", ring(0.045, 8, 0, (0, 0.18)), 0, 0, 0.8085, "top")
    p.socket("drone", 0, 0.18, 0.80, [0.6, 0.6])
    with p.pin("cargo:amber"):
        for s in (-1, 1):
            with p.at(0, 0.18, 0, s * pi / 2):
                p.prism("primary", [(-0.25, 0.62), (-0.33, 0.70), (-0.33, 0.94), (-0.27, 1.04), (-0.235, 1.04), (-0.285, 0.92), (-0.285, 0.78), (-0.235, 0.74)], -0.05, 0.05, "x", 0.010, 1)
    # Its back is what one sees first from the south: the mark of a drone, large, and a lamp line.
    with p.at(0, 0, 0, pi):
        panel(p, "secondary", -0.24, 0.14, 0.24, 0.60, -0.372, 0.05, 0.024, 0.012, 1.5)
        with p.pin("cargo:amber"):
            drone_mark(p, 0, 0.37, 0.17, "primary", -0.3975)
        with p.pin("leather"):
            bar_lamp(p, -0.20, 0.20, 0.105, -0.40, 0.03)
    p.use(0, -0.85, 0, "use")
    p.light(0, 0.18, 1.0, "emit_b", 5, 0.2)
    p.solid((-0.5, -0.45, 0.5, 0.45, 1.05))


@fitting("screen.wall.4", (4, 0.34, 3.18), "Wall of screens at eye height, on two arms: map in the middle, lists at the sides", "control")
def _(p):
    y = wall_case(p, 0.10)
    x, z, w, h = GLASS
    with p.pin("screen"):
        for a, wide, kind in ((0, 0.92, "list"), (0.96, 1.84, "map"), (2.84, 0.92, "chart")):
            screen(p, x + a, z, wide, h, y, kind)
    p.socket("screen.main", 0, y - 0.017, z + h / 2, [1.84, h])
    p.light(0, -0.8, z + h / 2, (0.25, 0.5, 1.0), 16, 0.6)


@fitting("screen.wall.2", (2.4, 0.34, 2.78), "Wall screen at eye height, on two arms, as wide as two people: a map until a live picture is on it", "control")
def _(p):
    y = wall_case(p, 0.10, GLASS_2)
    x, z, w, h = GLASS_2
    with p.pin("screen"):
        screen(p, x, z, w, h, y, "map")
    p.light(0, -0.7, z + h / 2, (0.25, 0.5, 1.0), 8, 0.4)


@fitting("kiosk.info", (0.8, 0.8, 2.0), "Information kiosk body: raked screen for the station map, amber foot; the signs lane draws the map", "public")
def _(p):
    o = cut_rect((-0.38, 0.38), (-0.34, 0.34), 0.12)
    p.loft("dark", [(0, o), (0.07, o)], 0.01, 1)
    p.loft("primary", [(0.06, inset(o, 0.04)), (0.62, inset(o, (0.12, 0.10, 0.08, 0.06, 0.05, 0.06, 0.08, 0.10)))], 0.028, 2)
    bar_lamp(p, -0.20, 0.20, 0.14, -0.29, 0.05)
    slashes(p, -0.10, 0.34, 0.14, -0.268)
    with p.at(0, -0.10, 0.66, 0, -0.26):
        p.prism("primary", octagon(-0.40, 0.0, 0.40, 1.24, 0.10), -0.04, 0.10, "y", 0.03, 2)
        p.prism("metal", octagon(-0.35, 0.05, 0.35, 1.19, 0.07), -0.055, -0.035, "y", 0.008, 1, GRAPHITE)
        with p.pin("screen"):
            screen(p, -0.31, 0.10, 0.62, 1.04, -0.056, "map")
        p.socket("map", 0, -0.062, 0.62, [0.62, 1.04], 0.26)
        for s in (-1, 1):
            with p.at(0, 0.0, 0, s * pi / 2):
                strip(p, "emit_b", (-0.02 if s > 0 else -0.05, -0.402), (0.06 if s > 0 else 0.02, -0.402), 0.30, 0.6)
    p.light(0, -0.6, 1.2, (0.25, 0.5, 1.0), 4, 0.3)
    p.use(0, -0.9, 0, "map")


@fitting("bin.sort", (1, 0.5, 1.05), "Two-part waste bin with flaps", "public")
def _(p):
    p.box("dark", (-0.44, 0.44), (-0.18, 0.18), (0, 0.08), 0, skip="d")
    p.prism("primary", [(-0.24, 0.06), (-0.24, 0.86), (-0.12, 1.02), (0.24, 1.02), (0.24, 0.06)], -0.48, 0.48, "x", 0.03, 2)
    for s, slot in ((-1, "accent"), (1, "secondary")):
        a, b = sorted((s * 0.03, s * 0.44))
        panel(p, "secondary", a, 0.14, b, 0.62, -0.24, 0.05, 0.022, 0.012, 1.5)
        p.plate("dark", a + 0.05, 0.70, b - 0.05, 0.84, -0.2415, 0.03)
        p.box(slot, (a + 0.05, b - 0.05), (-0.255, -0.24), (0.645, 0.675), 0.004, skip="b")
    bar_lamp(p, -0.30, 0.30, 0.105, -0.24, 0.035)


# ---- signs of life for desks and tables ------------------------------------------------------------
@fitting("top.mug", (0.12, 0.12, 0.12), "Mug", "office")
def _(p):
    p.lathe("accent", [(0.038, 0), (0.042, 0.01), (0.042, 0.095)], (0, 0), 12)
    p.lathe("dark", [(0.040, 0.08), (0, 0.08)], (0, 0), 12, shade=2)
    p.tube("accent", fillet([(0.04, 0, 0.075), (0.07, 0, 0.075), (0.07, 0, 0.03), (0.04, 0, 0.03)], 0.015, steps=2), 0.007, 5, caps=False)
    p.solid()


@fitting("top.tablet", (0.32, 0.24, 0.04), "Tablet and two sheets of paper", "office")
def _(p):
    with p.pin("paper"):
        with p.at(-0.03, 0.02, 0, 0.25):
            p.box("primary", (-0.12, 0.08), (-0.13, 0.13), (0, 0.006), 0, skip="d")
        with p.at(-0.02, 0.0, 0.006, -0.08):
            p.box("primary", (-0.12, 0.08), (-0.13, 0.13), (0, 0.004), 0, 1, 0.92, skip="d")
    with p.at(0.08, -0.01, 0.0, -0.2):
        p.box("secondary", (-0.10, 0.10), (-0.075, 0.075), (0.008, 0.022), 0.006, 1, 1.3)
        with p.pin("screen"):
            p.plate("emit_a", -0.085, -0.062, 0.085, 0.062, 0.0225, 0.005, "top", 0.35)
    p.solid()
