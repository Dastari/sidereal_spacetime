"""Hotel, crew rooms, kitchen and sick bay. The medical mark is the owner-approved one, never a cross."""

from math import atan2, pi, sin, cos

from forms import GRAPHITE, STEEL, bar_lamp, cut_rect, fillet, fitting, handle, inset, medmark, octagon, panel, rect, ring, screen, slashes, strip, structure, studs


def cloth(p, slot, x, y, z, bevel=0.05, shade=1.0, paint="paper", steps=2, skip=""):
    with p.pin(paint):
        p.box(slot, x, y, z, bevel, steps, shade, skip=skip)


@fitting("bunk.pod.2", (2.2, 2.4, 2.6), "Two sleeping pods one above the other: pale shell, warm light inside, ladder; heads at the back", "living")
def _(p):
    p.box("dark", (-1.04, 1.04), (-1.1, 1.16), (0, 0.10), 0, skip="db")
    for s in (-1, 1):
        a, b = sorted((s * 1.09, s * 0.97))
        p.box("primary", (a, b), (-1.16, 1.19), (0.08, 2.50), 0.03, 2, skip="b")
    for z in (0.08, 1.24, 2.40):
        p.box("primary", (-1.0, 1.0), (-1.13, 1.19), (z, z + 0.14), 0.02, 1, 0.95, skip="b")
    p.box("metal", (-0.97, 0.97), (1.12, 1.19), (0.2, 2.42), 0, shade=0.9, skip="b")
    for k, z in enumerate((0.22, 1.38)):
        # Mouth: dark ring with cut corners, warm line inside.
        for s in (-1, 1):
            for zz, t in ((z, 1), (z + 1.02, -1)):
                p.prism("metal", [(s * 0.97, zz), (s * 0.80, zz), (s * 0.97, zz + 0.17 * t)], -1.14, -1.02, "y", 0, 1, GRAPHITE * 1.4)
        p.box("metal", (-0.97, 0.97), (-1.14, -1.06), (z, z + 0.05), 0.01, shade=GRAPHITE * 1.4)
        p.box("emit_b", (-0.70, 0.70), (-1.02, -0.99), (z + 0.985, z + 1.015), 0)
        p.box("emit_b", (-0.80, 0.80), (1.08, 1.12), (z + 0.86, z + 0.89), 0)
        cloth(p, "primary", (-0.90, 0.90), (-1.0, 1.08), (z, z + 0.20), 0.04, steps=1, skip="d")
        cloth(p, "primary", (-0.92, 0.92), (-1.02, 0.42), (z + 0.10, z + 0.25), 0.05, 0.9, ("cargo:blue", "cargo:amber")[k], 1, "d")
        cloth(p, "primary", (-0.36, 0.36), (0.58, 1.0), (z + 0.18, z + 0.30), 0.06, 1.05, skip="d")
        p.light(0, 0.2, z + 0.85, "warm", 6, 0.3)
        with p.pin("screen"):
            with p.at(0.62, 1.115, z + 0.42):
                screen(p, -0.16, 0, 0.32, 0.22, -0.002, "chart")
        p.use(0, 0.0, 180, "sleep")
    with p.pin("safety"):
        for x in (0.44, 0.74):
            p.tube("primary", fillet([(x, -1.17, 0.1), (x, -1.22, 0.2), (x, -1.22, 1.72), (x, -1.12, 1.80)], 0.05), 0.018, 6)
        for i in range(5):
            p.tube("primary", [(0.44, -1.22, 0.34 + i * 0.27), (0.74, -1.22, 0.34 + i * 0.27)], 0.014, 5, caps=False)
    # Dark service roof with a hatch, a vent and the pod's lit number plate.
    p.loft("metal", [(2.50, cut_rect((-1.0, 1.0), (-0.98, 1.10), 0.14)), (2.60, cut_rect((-0.95, 0.95), (-0.93, 1.05), 0.14))], 0.012, 1, GRAPHITE * 1.5, (), "d")
    p.plate("secondary", -0.62, -0.30, 0.20, 0.72, 2.603, 0.08, "top", 1.7)
    for k in range(6):
        p.plate("dark", 0.38, -0.30 + k * 0.17, 0.78, -0.21 + k * 0.17, 2.603, 0.01, "top")
    slashes_top = [(-0.62 + k * 0.13, -0.72) for k in range(3)]
    for a, b in slashes_top:
        p.flat("accent", [(a, b), (a + 0.07, b), (a + 0.17, b + 0.2), (a + 0.10, b + 0.2)], 0, 0, 2.603, "top")
    p.plate("emit_b", 0.38, -0.66, 0.78, -0.58, 2.604, 0.01, "top")
    bar_lamp(p, -0.8, 0.8, 2.47, -1.13, 0.05)
    p.socket("sign.code", -0.72, -1.135, 1.31, [0.3, 0.1])


@fitting("shower.1", (1, 1, 2.3), "Shower cell: glass front, drain, warm lamp", "living")
def _(p):
    p.box("primary", (-0.5, 0.5), (-0.5, 0.5), (0, 0.10), 0.02)
    p.plate("metal", -0.42, -0.42, 0.42, 0.42, 0.102, 0.05, "top", GRAPHITE)
    for i in range(5):
        p.plate("dark", -0.2, -0.12 + i * 0.05, 0.2, -0.10 + i * 0.05, 0.1035, 0, "top")
    p.box("metal", (-0.5, 0.5), (0.44, 0.5), (0.1, 2.25), 0.01, shade=0.95)
    p.box("metal", (0.44, 0.5), (-0.5, 0.45), (0.1, 2.25), 0.01, shade=0.85)
    with p.fine():
        for z in (0.55, 1.0, 1.45, 1.9):
            p.box("dark", (-0.5, 0.44), (0.436, 0.442), (z, z + 0.01), 0, skip="b")
    for x in (-0.5, 0.46):
        p.box("secondary", (x, x + 0.04), (-0.5, -0.46), (0.1, 2.28), 0.006, shade=1.4)
    p.box("secondary", (-0.5, 0.5), (-0.5, 0.5), (2.22, 2.30), 0.02, shade=1.4)
    p.face("glass", [(-0.46, -0.48, 0.12), (0.46, -0.48, 0.12), (0.46, -0.48, 2.2), (-0.46, -0.48, 2.2)])
    p.face("glass", [(-0.48, 0.44, 0.12), (-0.48, -0.46, 0.12), (-0.48, -0.46, 2.2), (-0.48, 0.44, 2.2)])
    p.tube("metal", fillet([(0, 0.44, 1.1), (0, 0.38, 1.1), (0, 0.38, 2.05), (0, 0.1, 2.05)], 0.05), 0.014, 6)
    p.lathe("metal", [(0.02, 2.05), (0.10, 2.0), (0.10, 1.985), (0, 1.985)][::-1], (0, 0.1), 14)
    p.light(0, 0, 2.0, "warm", 5, 0.2)


@fitting("wash.2", (2, 0.6, 2.0), "Wash stand: two basins, one long lit mirror", "living")
def _(p):
    p.box("primary", (-1, 1), (-0.28, 0.30), (0.66, 0.84), 0.03, 2)
    p.box("metal", (-0.9, 0.9), (-0.16, 0.28), (0.10, 0.67), 0.012, shade=GRAPHITE * 1.4)
    p.box("dark", (-0.86, 0.86), (-0.12, 0.28), (0, 0.11), 0, skip="d")
    for x in (-0.5, 0.5):
        o = cut_rect((x - 0.27, x + 0.27), (-0.20, 0.12), 0.07)
        p.flat("dark", o, 0, 0, 0.842, "top", 1.8)
        p.flat("metal", inset(o, 0.02), 0, 0, 0.843, "top", 0.7)
        p.tube("metal", fillet([(x, 0.20, 0.84), (x, 0.20, 1.02), (x, 0.03, 1.02), (x, 0.03, 0.97)], 0.04), 0.014, 6)
        panel(p, "secondary", x - 0.38, 0.16, x + 0.38, 0.62, -0.16, 0.05, 0.02, 0.01, 1.5)
    p.prism("metal", octagon(-0.92, 1.12, 0.92, 1.86, 0.08), 0.24, 0.30, "y", 0.01, 1, GRAPHITE * 1.4)
    p.prism("metal", octagon(-0.87, 1.17, 0.87, 1.81, 0.06), 0.236, 0.245, "y", 0, 1, 1.4)
    with p.pin("lamp"):
        p.box("emit_a", (-0.8, 0.8), (0.21, 0.24), (1.88, 1.92), 0)
    p.light(0, -0.1, 1.75, "cool", 7, 0.3)
    p.use(-0.5, -0.8, 0, "customer")


@fitting("kitchen.run.2", (2, 0.7, 2.2), "Small kitchen: worktop, hob, sink, cupboards above with a warm light", "living")
def _(p):
    p.box("dark", (-0.96, 0.96), (-0.26, 0.33), (0, 0.10), 0, skip="db")
    p.box("metal", (-1, 1), (-0.31, 0.35), (0.09, 0.86), 0.01, shade=GRAPHITE * 1.3, skip="b")
    for i in range(3):
        a = -0.98 + i * 0.655
        panel(p, "secondary", a, 0.13, a + 0.645, 0.82, -0.31, 0.05, 0.025, 0.012, 1.6)
        handle(p, a + 0.2, a + 0.45, 0.76, -0.335)
    with p.pin("wood"):
        p.box("primary", (-1, 1), (-0.36, 0.35), (0.86, 0.92), 0.012, 2)
    p.plate("dark", -0.86, -0.26, -0.22, 0.20, 0.9215, 0.03, "top")
    for x, y, r in ((-0.70, 0.04, 0.10), (-0.40, 0.04, 0.10), (-0.55, -0.16, 0.07)):
        p.flat("emit_b", ring(r, 16, 0, (x, y)), 0, 0, 0.923, "top", 0.35)
        p.flat("dark", ring(r * 0.86, 16, 0, (x, y)), 0, 0, 0.9238, "top")
    o = cut_rect((0.34, 0.84), (-0.20, 0.16), 0.05)
    p.flat("metal", o, 0, 0, 0.922, "top", 0.9)
    p.flat("metal", inset(o, 0.03), 0, 0, 0.923, "top", 0.35)
    p.tube("metal", fillet([(0.59, 0.24, 0.92), (0.59, 0.24, 1.16), (0.59, 0.0, 1.16), (0.59, 0.0, 1.10)], 0.05), 0.014, 6)
    p.box("metal", (-1, 1), (0.30, 0.35), (0.92, 1.50), 0, shade=0.85, skip="b")
    p.box("metal", (-1, 1), (0.0, 0.35), (1.48, 2.16), 0.01, shade=GRAPHITE * 1.3, skip="b")
    for i in range(3):
        a = -0.98 + i * 0.655
        panel(p, "primary", a, 1.52, a + 0.645, 2.12, 0.0, 0.05, 0.025, 0.012)
    p.box("emit_b", (-0.9, 0.9), (0.06, 0.10), (1.455, 1.48), 0)
    p.light(0, -0.1, 1.40, "warm", 7, 0.2)
    p.use(0.0, -0.8, 0, "staff")
    p.socket("top.1", 0.05, 0.12, 0.92, [0.4, 0.3])


@fitting("fridge.1", (0.8, 0.7, 2.0), "Tall cool store with a small blue panel", "living")
def _(p):
    p.box("dark", (-0.36, 0.36), (-0.28, 0.33), (0, 0.08), 0, skip="db")
    p.box("primary", (-0.40, 0.40), (-0.30, 0.35), (0.07, 2.0), 0.03, 2, skip="b")
    for z0, z1 in ((0.12, 0.70), (0.72, 1.94)):
        panel(p, "primary", -0.37, z0, 0.37, z1, -0.30, 0.05, 0.03, 0.016, 1.05, 2)
        handle(p, 0.18, 0.30, z1 - 0.10, -0.33)
    p.box("metal", (0.24, 0.28), (-0.37, -0.33), (0.90, 1.50), 0.01, shade=0.7)
    with p.pin("screen"):
        screen(p, -0.24, 1.46, 0.26, 0.20, -0.3315, "list")
    p.box("accent", (-0.37, 0.37), (-0.336, -0.32), (0.695, 0.725), 0, skip="b")


@fitting("bed.medical", (1.0, 2.2, 1.1), "Sick bay bed: raised head at +Y, side rails, teal light under the frame", "medical", "medical")
def _(p):
    p.box("dark", (-0.34, 0.34), (-0.80, 0.80), (0, 0.10), 0.0, skip="d")
    p.prism("primary", [(-0.92, 0.08), (0.92, 0.08), (0.80, 0.40), (-0.80, 0.40)], -0.36, 0.36, "x", 0.03, 2)
    for s in (-1, 1):
        with p.at(0, 0, 0, s * pi / 2):
            strip(p, "emit_a", (-0.66, -0.365), (0.66, -0.365), 0.30, 0.035, 0.0)
    p.box("secondary", (-0.46, 0.46), (-1.04, 1.06), (0.39, 0.48), 0.02, shade=1.1)
    cloth(p, "primary", (-0.43, 0.43), (-1.0, 0.42), (0.47, 0.58), 0.045)
    with p.at(0, 0.40, 0.47, 0, 0.42):
        cloth(p, "primary", (-0.43, 0.43), (0, 0.66), (0.0, 0.11), 0.045)
        cloth(p, "primary", (-0.30, 0.30), (0.28, 0.60), (0.10, 0.18), 0.05, 1.06)
    with p.pin("medical"):
        p.box("accent", (-0.44, 0.44), (-0.92, -0.30), (0.50, 0.60), 0.04, 2, 0.8)
    p.box("primary", (-0.46, 0.46), (1.02, 1.09), (0.44, 1.05), 0.025, 2)
    p.box("primary", (-0.46, 0.46), (-1.09, -1.03), (0.28, 0.74), 0.025, 2)
    medmark(p, 0, 0.51, 0.14, -1.0915)
    for s in (-1, 1):
        p.tube("metal", fillet([(s * 0.47, -0.30, 0.45), (s * 0.47, -0.30, 0.76), (s * 0.47, 0.34, 0.76), (s * 0.47, 0.34, 0.45)], 0.07), 0.016, 6)
    p.use(0, 0, 180, "lie")
    p.light(0, -0.2, 0.25, "emit_a", 3, 0.3)


@fitting("cabinet.medical", (1.0, 0.5, 2.0), "Medicine cabinet: glass doors, lit shelves, the medical mark", "medical", "medical")
def _(p):
    p.box("dark", (-0.46, 0.46), (-0.18, 0.24), (0, 0.08), 0, skip="db")
    for s in (-1, 1):
        a, b = sorted((s * 0.5, s * 0.45))
        p.box("primary", (a, b), (-0.23, 0.25), (0.06, 1.98), 0.016, 2, skip="b")
    p.box("metal", (-0.45, 0.45), (0.20, 0.25), (0.10, 1.95), 0, shade=1.0, skip="b")
    p.box("primary", (-0.45, 0.45), (-0.22, 0.25), (0.07, 0.72), 0.01, skip="b")
    panel(p, "primary", -0.43, 0.11, -0.01, 0.69, -0.22, 0.05, 0.02, 0.012, 1.04)
    panel(p, "primary", 0.01, 0.11, 0.43, 0.69, -0.22, 0.05, 0.02, 0.012, 1.04)
    p.box("primary", (-0.45, 0.45), (-0.23, 0.25), (1.66, 1.98), 0.016, 2, skip="b")
    medmark(p, 0, 1.825, 0.11, -0.2315)
    with p.pin("lamp"):
        p.box("emit_a", (-0.42, 0.42), (-0.19, -0.165), (1.625, 1.65), 0)
    from goods import bottle, carton, jar

    for k, z in enumerate((0.735, 1.04, 1.34)):
        p.box("metal", (-0.45, 0.45), (-0.18, 0.20), (z - 0.015, z), 0, shade=0.7, skip="b")
        for i in range(6):
            x = -0.36 + i * 0.145
            if (i + k) % 3 == 0:
                carton(p, x, 0.0, z, ("primary", "accent")[k % 2], 0.12, 0.12, 0.17)
            elif (i + k) % 3 == 1:
                jar(p, x, 0.0, z, "accent", 0.15, 0.048)
            else:
                bottle(p, x, 0.0, z, "trim", 0.21, 0.040, "secondary")
    p.face("glass", [(-0.45, -0.215, 0.73), (0.45, -0.215, 0.73), (0.45, -0.215, 1.65), (-0.45, -0.215, 1.65)])
    p.box("metal", (-0.012, 0.012), (-0.23, -0.21), (0.73, 1.65), 0, shade=0.5)
    p.light(0, -0.3, 1.5, "cool", 4, 0.2)


@fitting("monitor.medical", (0.6, 0.5, 1.7), "Bedside monitor on a wheeled stand", "medical", "medical")
def _(p):
    for a in range(5):
        with p.at(0, 0, 0, 2 * pi * a / 5):
            p.box("metal", (0.02, 0.24), (-0.02, 0.02), (0.05, 0.08), 0.006, shade=0.5)
            with p.fine():
                p.cylinder("dark", (0.24, 0), 0.028, (0, 0.05), 8, 0.006)
    p.cylinder("metal", (0, 0), 0.022, (0.08, 1.2), 8, 0)
    p.box("primary", (-0.16, 0.16), (-0.10, 0.10), (0.62, 0.86), 0.02, 2)
    with p.at(0, -0.02, 1.16, 0, -0.12):
        p.prism("primary", octagon(-0.29, 0, 0.29, 0.44, 0.05), 0, 0.07, "y", 0.016, 2)
        screen(p, -0.25, 0.04, 0.50, 0.36, -0.002, "chart")
    p.tube("metal", fillet([(0.10, 0.05, 1.2), (0.22, 0.10, 1.2), (0.22, 0.10, 1.68), (0.14, 0.10, 1.68)], 0.04), 0.010, 5)
    p.lathe("glass", [(0.045, 1.42), (0.05, 1.56), (0.02, 1.62)], (0.14, 0.10), 10)
    p.light(0, -0.3, 1.3, "emit_a", 2, 0.2)


@fitting("stool.medical", (0.5, 0.5, 0.5), "Round stool on wheels", "medical", "medical")
def _(p):
    for a in range(5):
        with p.at(0, 0, 0, 2 * pi * a / 5):
            p.box("metal", (0.02, 0.19), (-0.018, 0.018), (0.045, 0.07), 0.005, shade=0.6)
            p.cylinder("dark", (0.19, 0), 0.026, (0, 0.045), 8, 0.006)
    p.cylinder("metal", (0, 0), 0.025, (0.06, 0.36), 8, 0)
    with p.pin("medical"):
        p.lathe("accent", [(0.17, 0.35), (0.19, 0.37), (0.19, 0.41), (0.165, 0.43), (0, 0.435)], (0, 0), 18)
    p.use(0, 0, 0, "sit")


@fitting("headwall.medical.2", (2, 0.12, 1.7), "Bed wall of the sick bay: long lamp, gas and power outlets, small chart; hangs behind a bed", "medical", "medical")
def _(p):
    p.prism("primary", octagon(-0.97, 0.62, 0.97, 1.62, 0.12), -0.03, 0.06, "y", 0.02, 2)
    p.prism("secondary", octagon(-0.90, 0.98, 0.90, 1.30, 0.06), -0.045, -0.02, "y", 0.01)
    p.box("emit_b", (-0.80, 0.80), (-0.055, -0.03), (1.50, 1.535), 0)
    p.box("accent", (-0.97, 0.97), (-0.036, -0.02), (0.72, 0.745), 0, skip="b")
    with p.fine():
        for i, slot in enumerate(("accent", "trim", "metal", "accent")):
            with p.at(-0.72 + i * 0.17, -0.045, 1.14, 0, 0):
                p.cylinder("metal", (0, 0), 0.045, (-0.045, 0.045), 10, 0.006)
                p.plate(slot, -0.028, -0.028, 0.028, 0.028, -0.047, 0.012)
        for i in range(3):
            p.plate("dark", 0.06 + i * 0.13, 1.09, 0.15 + i * 0.13, 1.19, -0.047, 0.015)
    with p.pin("screen"):
        screen(p, 0.50, 1.03, 0.34, 0.22, -0.047, "chart")
    p.light(0, -0.4, 1.45, "cool", 5, 0.4)
    p.solid()


@fitting("curtain.2", (2, 0.2, 2.2), "Teal curtain on a rail between two beds", "medical", "medical")
def _(p):
    for s in (-1, 1):
        p.cylinder("metal", (s * 0.97, 0), 0.022, (0, 2.16), 8, 0)
        p.cylinder("dark", (s * 0.97, 0), 0.09, (0, 0.03), 10, 0.008)
    p.tube("metal", [(-0.97, 0, 2.16), (0.97, 0, 2.16)], 0.02, 6)
    n = 9 if p.lod else 19
    line = [(-0.93 + 1.86 * i / (n - 1), 0.055 * (1 if i % 2 else -1)) for i in range(n)]
    for (ax, ay), (bx, by) in zip(line, line[1:]):
        k = 1.0 if by > ay else 0.78
        with p.pin("medical"):
            p.face("trim", [(ax, ay, 0.25), (bx, by, 0.25), (bx, by, 2.12), (ax, ay, 2.12)], shade=k)
            p.face("trim", [(bx, by, 0.25), (ax, ay, 0.25), (ax, ay, 2.12), (bx, by, 2.12)], shade=1.78 - k)
    p.solid((-1, -0.08, 1, 0.08, 2.2))
