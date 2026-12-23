"""Cargo: crates, stacks, racks, barrels, trolley, fork lifter, loader arm, cage, and the armoury crate."""

from math import atan2, cos, pi, radians, sin

from forms import GRAPHITE, STEEL, bar_lamp, bolts, cut_rect, feet, fillet, fitting, handle, inset, medmark, octagon, panel, ring, slashes, structure, studs, ticks


SEAM = inset(cut_rect((-0.48, 0.48), (-0.48, 0.48), 0.115), 0.012)


def crate_far(p, w, d, h, lid_slot):
    """The same case from across a hall: body, lid, straps, panels and latches as flat faces."""
    c, seam = min(w, d) * 0.12, h * 0.70
    o = lambda by: inset(cut_rect((-w / 2, w / 2), (-d / 2, d / 2), c), by)
    p.loft("primary", [(0, o(0.03)), (seam, o(0.02))], 0, 1, 0.92, (), "du")
    p.loft(lid_slot, [(seam, o(0.02)), (h - 0.05, o(0.02)), (h - 0.01, o(0.075))], 0, 1, 1.0, (), "d")
    p.face("secondary", [(x, y, h) for x, y in inset(o(0), 0.14)], shade=1.5)
    for i in range(4):
        L, D = (w, d) if i % 2 == 0 else (d, w)
        with p.at(0, 0, 0, i * pi / 2):
            y, m = -D / 2 + 0.005, L / 2 - c - 0.13
            quad = lambda slot, x0, z0, x1, z1, out=0.0, shade=1.5: p.flat(slot, [(x0, z0), (x1, z0), (x1, z1), (x0, z1)], 0, y - out, shade=shade)
            for s in (-1, 1):
                x = s * (L / 2 - c - 0.055)
                quad("secondary", x - 0.045, 0.02, x + 0.045, h - 0.045)
                if i % 2 == 0:
                    a = s * min(m * 0.62, 0.42)
                    quad("accent", a - 0.05, seam - 0.07, a + 0.05, seam + 0.07, 0.012, 1.0)
            if m > 0.10:
                quad("secondary", -m, 0.10, m, seam - 0.06, 0.006)


def crate(p, w, d, h, marks=True, lid_slot="primary", plain=False):
    """Tough moulded case: chamfered body, dark frame straps, corner blocks, lid seam, latches, code plate.
    `plain` crates stand in stacks: hard edges, panels front and back only."""
    if p.lod:
        return crate_far(p, w, d, h, lid_slot)
    seg, soft = 1, 0 if plain else 0.02
    c = min(w, d) * 0.12
    o = lambda by: inset(cut_rect((-w / 2, w / 2), (-d / 2, d / 2), c), by)
    seam = h * 0.70
    p.loft("dark", [(0, o(0.05)), (0.05, o(0.05))], 0, 1, 1, (), "du")
    p.loft("primary", [(0.04, o(0.035)), (seam - 0.012, o(0.02))], soft, seg, 0.92, (), "u")
    p.loft("dark", [(seam - 0.02, o(0.045)), (seam + 0.02, o(0.045))], 0, 1, 1, (), "du")
    p.loft(lid_slot, [(seam + 0.012, o(0.015)), (h - 0.07, o(0.02)), (h - 0.02, o(0.075))], soft, seg, 1.0)
    # Raised lid field with ribs.
    q = inset(cut_rect((-w / 2, w / 2), (-d / 2, d / 2), c), 0.14)
    p.loft("secondary", [(h - 0.03, q), (h, inset(q, 0.015))], 0 if plain else 0.008, 1, 1.5)
    with p.fine():
        n = max(2, int(w / 0.22))
        for i in range(0 if plain else n):
            x = -w / 2 + 0.22 + (w - 0.44) * i / (n - 1)
            p.box("dark", (x - 0.02, x + 0.02), (-d / 2 + 0.19, d / 2 - 0.19), (h - 0.002, h + 0.006), 0, skip="d")
    for i in range(4):
        a = i % 2
        L, D = (w, d) if a == 0 else (d, w)
        with p.at(0, 0, 0, i * pi / 2):
            y = -D / 2 + 0.02
            for s in (-1, 1):
                x = s * (L / 2 - c - 0.055)
                p.box("secondary", (x - 0.045, x + 0.045), (y - 0.022, y + 0.03), (0.02, h - 0.045), 0, shade=1.5, skip="bd")
            m = L / 2 - c - 0.13
            if m > 0.10 and not (plain and a):
                panel(p, "secondary", -m, 0.10, m, seam - 0.06, y + 0.008, 0.05, 0.02, 0 if plain else 0.01, 1.5)
                if marks:
                    ticks(p, -m + 0.05, 0.14, min(0.34, m * 0.9), 0.06, y - 0.0135)
                    if i == 0:
                        slashes(p, m - 0.20, seam - 0.20, 0.09, y - 0.0135)
                        p.socket("sign.code", -m * 0.3, y - 0.0145, seam - 0.15, [m * 0.9, 0.10])
                for s in (-1, 1):
                    x = s * min(m * 0.62, 0.42)
                    p.box("accent", (x - 0.05, x + 0.05), (y - 0.03, y + 0.02), (seam - 0.07, seam + 0.07), 0 if plain else 0.01, skip="b")
            if i % 2 and D > 0.5 and not plain:
                with p.fine():
                    p.tube("metal", fillet([(-0.12, y - 0.004, seam - 0.13), (-0.12, y - 0.045, seam - 0.13), (0.12, y - 0.045, seam - 0.13), (0.12, y - 0.004, seam - 0.13)], 0.02, steps=2), 0.012, 5)


for size, (w, d, h), note in (("s", (0.7, 0.7, 0.55), "Small case"), ("m", (0.96, 0.96, 0.85), "Medium crate, one cell"), ("l", (1.92, 0.96, 0.95), "Long crate, two cells")):
    fitting("crate." + size, (w, d, h), note + "; crates stack", "cargo", "cargo:dark")(lambda p, w=w, d=d, h=h: (crate(p, w, d, h), p.socket("top.1", 0, 0, h)))


@fitting("crate.store", (0.96, 0.96, 0.85), "Medium crate for racks and big piles, which hold hundreds", "cargo", "cargo:dark")
def _(p):
    crate_far(p, 0.96, 0.96, 0.85, "primary")
    if not p.lod:
        p.loft("dark", [(0.575, SEAM), (0.615, SEAM)], 0, 1, 1, (), "du")
        ticks(p, -0.23, 0.14, 0.3, 0.06, -0.482)
        slashes(p, 0.05, 0.40, 0.09, -0.482)


@fitting("crate.medical", (0.96, 0.96, 0.85), "Medium crate with medical supplies: the mint mark on the front and the back", "medical", "medical")
def _(p):
    crate(p, 0.96, 0.96, 0.85, marks=False)
    for turn in (0, pi):
        with p.at(0, 0, 0, turn):
            medmark(p, 0, 0.32, 0.13, -0.4745)
    p.socket("top.1", 0, 0, 0.85)


@fitting("pallet", (1.2, 1.2, 0.16), "Steel pallet with fork slots", "cargo", "cargo:amber")
def _(p):
    for x in (-0.52, 0, 0.52):
        p.box("primary", (x - 0.07, x + 0.07), (-0.6, 0.6), (0, 0.11), 0.012, skip="d")
    for i in range(6):
        y = -0.53 + i * 0.212
        p.box("primary", (-0.6, 0.6), (y - 0.075, y + 0.075), (0.105, 0.15), 0.012, 1, (1.0, 0.86)[i % 2])
    p.socket("top.1", 0, 0, 0.15)


def stack(p, rows):
    """rows: (paint, w, d, h, x, y, z, turn)."""
    for paint, w, d, h, x, y, z, turn in rows:
        with p.pin(paint), p.at(x, y, z, radians(turn)):
            crate(p, w, d, h, plain=True)
    p.sockets = [s for s in p.sockets if s["name"] != "sign.code"]


S, M, L = (0.7, 0.7, 0.55), (0.96, 0.96, 0.85), (1.92, 0.96, 0.95)
fitting("crate.stack.a", (2, 2, 1.8), "Stack: two long crates, a medium and two cases", "cargo")(lambda p: stack(p, (
    ("cargo:dark", *L, 0, -0.5, 0, 0), ("cargo:white", *L, 0, 0.5, 0, 180), ("cargo:amber", *M, -0.45, 0.42, 0.95, 90), ("cargo:dark", *S, 0.52, 0.45, 0.95, 8), ("cargo:amber", *S, 0.45, -0.46, 0.95, -6))))
fitting("crate.stack.b", (2, 2, 1.8), "Stack: four medium crates and two cases", "cargo")(lambda p: stack(p, (
    ("cargo:amber", *M, -0.5, -0.5, 0, 0), ("cargo:dark", *M, 0.5, -0.5, 0, 0), ("cargo:blue", *M, 0.5, 0.5, 0, 90), ("cargo:dark", *M, -0.5, 0.5, 0, 0), ("cargo:white", *M, -0.46, 0.46, 0.85, 4), ("cargo:amber", *S, 0.5, 0.42, 0.85, 14))))
fitting("crate.stack.c", (2, 1, 1.5), "Low stack along a wall", "cargo")(lambda p: stack(p, (
    ("cargo:white", *M, -0.5, 0, 0, 0), ("cargo:dark", *M, 0.5, 0, 0, 0), ("cargo:amber", *S, -0.42, 0.02, 0.85, 5), ("cargo:dark", *S, 0.40, 0, 0.85, -8))))


def barrel(p, x, y, slot="primary", z=0.0):
    r = 0.28
    if p.lod:
        p.lathe(slot, [(r, z), (r, z + 0.88)], (x, y), 10)
        p.lathe("metal", [(r, z + 0.88), (0, z + 0.88)], (x, y), 10, shade=0.6)
        p.lathe("secondary", [(r + 0.006, z + 0.38), (r + 0.006, z + 0.50)], (x, y), 10, shade=1.3)
        return
    hoop = lambda at: [(r, at - 0.022), (r + 0.02, at), (r, at + 0.022)]
    prof = [(r - 0.03, 0), (r, 0.02), *hoop(0.295), *hoop(0.585), (r, 0.86), (r - 0.02, 0.885), (r - 0.05, 0.885), (r - 0.05, 0.87)]
    p.lathe(slot, [(a, z + b) for a, b in prof], (x, y), 12, sharp=0.5)
    p.lathe("metal", [(r - 0.05, z + 0.87), (0, z + 0.87)], (x, y), 12, shade=0.6)
    p.cylinder("metal", (x + 0.13, y), 0.035, (z + 0.87, z + 0.895), 6, 0)
    p.lathe("secondary", [(r + 0.002, z + 0.38), (r + 0.002, z + 0.50)], (x, y), 12, shade=1.3)


fitting("barrel", (0.62, 0.62, 0.9), "Steel barrel", "cargo", "cargo:blue")(lambda p: barrel(p, 0, 0))


@fitting("barrel.4", (1.3, 1.3, 1.1), "Four barrels on a pallet with a strap", "cargo")
def _(p):
    with p.pin("cargo:amber"):
        for x in (-0.55, 0, 0.55):
            p.box("primary", (x - 0.06, x + 0.06), (-0.62, 0.62), (0, 0.11), 0.01, skip="d")
        p.box("primary", (-0.62, 0.62), (-0.62, 0.62), (0.105, 0.15), 0.012)
    for x, y, paint in ((-0.31, -0.31, "cargo:blue"), (0.31, -0.31, "cargo:amber"), (-0.31, 0.31, "cargo:amber"), (0.31, 0.31, "cargo:red")):
        with p.pin(paint):
            barrel(p, x, y, "primary", 0.15)
    p.tube("dark", fillet([(-0.61, -0.61, 0.72), (0.61, -0.61, 0.72), (0.61, 0.61, 0.72), (-0.61, 0.61, 0.72)], 0.29, True, 3), 0.018, 4, True)


def wheel(p, x, y, r=0.09, w=0.06):
    with p.at(x, y, r, 0, 0, pi / 2):
        p.lathe("dark", [(0, -w / 2), (r - 0.015, -w / 2), (r, -w / 2 + 0.012), (r, w / 2 - 0.012), (r - 0.015, w / 2), (0, w / 2)], (0, 0), 14)


@fitting("trolley", (2, 1, 1.05), "Hand trolley with yellow rails", "cargo")
def _(p):
    p.slab("metal", (-0.90, 0.90), (-0.42, 0.42), (0.18, 0.30), 0.03, 0.014, 1, GRAPHITE * 1.4)
    p.box("dark", (-0.84, 0.84), (-0.37, 0.37), (0.295, 0.315), 0.004, skip="d")
    for x in (-0.68, 0.68):
        for y in (-0.33, 0.33):
            wheel(p, x, y)
    with p.pin("safety"):
        for x, top in ((-0.88, 0.98), (0.88, 0.62)):
            p.tube("primary", fillet([(x, -0.38, 0.28), (x, -0.38, top), (x, 0.38, top), (x, 0.38, 0.28)], 0.08), 0.024, 8)
            p.tube("primary", [(x, -0.38, 0.28 + (top - 0.28) * 0.5), (x, 0.38, 0.28 + (top - 0.28) * 0.5)], 0.016, 6)
        for s in (-1, 1):
            p.tube("primary", fillet([(-0.88, s * 0.38, 0.62), (0.0, s * 0.38, 0.62), (0.0, s * 0.38, 0.30)], 0.06), 0.018, 6)
    for side in (0, 1):
        with p.at(0, 0, 0, pi * side):
            ticks(p, -0.80, 0.21, 1.6, 0.06, -0.4215)
    p.socket("top.1", 0.02, 0, 0.315, [1.6, 0.7])


@fitting("lifter", (2.1, 1.1, 1.9), "Hand-driven fork lifter; the forks look to -X", "cargo")
def _(p):
    p.prism("primary", [(0.10, 0.10), (0.10, 1.02), (0.22, 1.14), (0.78, 1.14), (0.94, 0.90), (0.94, 0.10)], -0.40, 0.40, "y", 0.04, 2)
    p.box("dark", (0.14, 0.90), (-0.36, 0.36), (0.05, 0.12), 0)
    for side in (0, 1):
        with p.at(0.52 if side == 0 else 0.52, 0, 0, pi * side):
            panel(p, "secondary", -0.36, 0.20, 0.34, 0.86, -0.40, 0.08, 0.02, 0.012, 1.5)
            ticks(p, -0.28, 0.26, 0.55, 0.08, -0.4215)
    with p.pin("safety"):
        for y in (-0.30, 0.30):
            p.box("primary", (-0.02, 0.09), (y - 0.055, y + 0.055), (0.08, 1.86), 0.012)
        for z in (0.9, 1.78):
            p.box("primary", (0.0, 0.07), (-0.30, 0.30), (z, z + 0.08), 0.01)
        p.tube("primary", fillet([(0.90, -0.24, 0.95), (1.03, -0.24, 1.16), (1.03, 0.24, 1.16), (0.90, 0.24, 0.95)], 0.05), 0.02, 6)
    p.box("metal", (-0.07, -0.02), (-0.34, 0.34), (0.14, 0.52), 0.01, shade=0.5)
    for y in (-0.22, 0.22):
        p.prism("metal", [(-1.04, 0.09), (-1.04, 0.105), (-0.10, 0.15), (-0.04, 0.15), (-0.04, 0.06), (-0.85, 0.06)], y - 0.07, y + 0.07, "y", 0.008, 1, 0.8)
        wheel(p, -0.80, y, 0.05, 0.08)
    for y in (-0.30, 0.30):
        wheel(p, 0.74, y, 0.13, 0.09)
    p.box("dark", (0.30, 0.66), (-0.20, 0.20), (1.13, 1.18), 0.012)
    p.cylinder("emit_b", (0.50, 0), 0.05, (1.18, 1.28), 10, 0.012)
    for y in (-0.36, 0.36):
        p.tube("dark", [(0.03, y * 0.4, 1.0), (0.03, y * 0.4, 1.84)], 0.02, 6)
    p.solid((-1.05, -0.35, 0.1, 0.35, 0.5), (0.0, -0.42, 1.05, 0.42, 1.9))


@fitting("arm.loader", (2, 2, 3.3), "Loader arm: turning base, two booms, a magnet head and a warning lamp", "cargo")
def _(p):
    o = cut_rect((-0.8, 0.8), (-0.8, 0.8), 0.26)
    p.loft("dark", [(0, o), (0.12, o)], 0.02, 1)
    p.loft("primary", [(0.10, inset(o, 0.05)), (0.42, inset(o, 0.05)), (0.52, inset(o, 0.17))], 0.03, 2)
    for i in range(4):
        with p.at(0, 0, 0, i * pi / 2):
            ticks(p, -0.46, 0.17, 0.92, 0.12, -0.752)
            bar_lamp(p, -0.40, 0.40, 0.355, -0.75, 0.045)
    p.lathe("metal", [(0.52, 0.50), (0.52, 0.66), (0.46, 0.72), (0, 0.72)], (0, 0), 24, shade=GRAPHITE * 1.6)
    with p.pin("safety"):
        p.prism("primary", [(-0.32, 0.70), (0.32, 0.70), (0.26, 1.16), (0.12, 1.34), (-0.12, 1.34), (-0.26, 1.16)], -0.28, 0.28, "y", 0.04, 2)
        a, b, c = (0.0, 1.15), (0.62, 2.72), (-0.72, 3.02)
        for q0, q1, w, y in ((a, b, 0.17, 0.13), (b, c, 0.13, 0.10)):
            ang = atan2(q1[1] - q0[1], q1[0] - q0[0])
            n = (-sin(ang), cos(ang))
            k = lambda q, s, t: (q[0] + n[0] * w * s * t, q[1] + n[1] * w * s * t)
            p.prism("primary", [k(q0, -1, 1), k(q1, -1, 0.72), k(q1, 1, 0.72), k(q0, 1, 1)], -y, y, "y", 0.03, 2)
    for (x, z), r in ((a, 0.21), (b, 0.18), (c, 0.13)):
        with p.at(x, 0, z, 0, pi / 2):
            p.lathe("metal", [(0, -0.22), (r - 0.02, -0.22), (r, -0.20), (r, 0.20), (r - 0.02, 0.22), (0, 0.22)], (0, 0), 16, shade=0.4)
    p.tube("metal", [(0.16, 0.19, 1.3), (0.62, 0.19, 2.3)], 0.045, 8, shade=0.9)
    p.tube("dark", fillet([(0.25, -0.18, 1.2), (0.95, -0.20, 2.2), (0.55, -0.18, 2.95), (-0.5, -0.16, 3.12)], 0.35), 0.03, 6)
    x, z = c
    p.tube("metal", [(x, 0, z), (x, 0, z - 0.42)], 0.05, 8)
    p.lathe("secondary", [(0.10, z - 0.40), (0.26, z - 0.46), (0.26, z - 0.60), (0.22, z - 0.62), (0, z - 0.62)][::-1], (x, 0), 18, shade=1.4)
    p.lathe("emit_a", [(0.262, z - 0.55), (0.262, z - 0.51)], (x, 0), 18)
    p.cylinder("emit_b", (0.62, 0), 0.06, (2.88, 2.99), 10, 0.014)
    p.light(0.62, -0.3, 3.0, "emit_b", 8, 0.2)
    p.solid((-0.8, -0.8, 0.8, 0.8, 3.0))


@fitting("cage.2", (2, 1.2, 2.2), "Wire cage on a pale base for goods held by customs", "cargo")
def _(p):
    p.box("primary", (-0.98, 0.98), (-0.58, 0.58), (0.03, 0.20), 0.025, 2)
    p.box("dark", (-0.90, 0.90), (-0.50, 0.50), (0, 0.05), 0, skip="d")
    p.box("metal", (-0.92, 0.92), (-0.52, 0.52), (0.195, 0.215), 0.0, shade=GRAPHITE * 1.4, skip="d")
    for x in (-0.94, 0.94):
        for y in (-0.54, 0.54):
            p.box("secondary", (x - 0.035, x + 0.035), (y - 0.035, y + 0.035), (0.18, 2.14), 0.01, shade=1.4)
    for a, b in (((-0.94, -0.54), (0.94, -0.54)), ((0.94, -0.54), (0.94, 0.54)), ((0.94, 0.54), (-0.94, 0.54)), ((-0.94, 0.54), (-0.94, -0.54))):
        with p.edge(a, b):
            n = abs(b[0] - a[0]) + abs(b[1] - a[1])
            p.box("secondary", (0, n), (-0.035, 0.035), (2.08, 2.16), 0.01, shade=1.4)
            p.box("secondary", (0, n), (-0.02, 0.02), (1.12, 1.17), 0.006, shade=1.4)
            k = round(n / 0.16)
            for i in range(1, k):
                p.tube("metal", [(n * i / k, 0, 0.20), (n * i / k, 0, 2.1)], 0.008, 4, caps=False)
            for z in (0.42, 0.65, 0.88, 1.38, 1.62, 1.86):
                p.tube("metal", [(0, 0, z), (n, 0, z)], 0.007, 4, caps=False)
    p.box("accent", (-0.12, 0.12), (-0.60, -0.56), (1.02, 1.28), 0.015)
    ticks(p, -0.5, 0.075, 1.0, 0.08, -0.5815)
    p.goods((-0.45, 0, 0.22, (0.8, 0.9, 0.8)), (0.45, 0, 0.22, (0.8, 0.9, 0.8)))


@fitting("rack.pallet.3", (3, 1.2, 3.4), "Pallet rack with three levels; crates stand on the sockets", "cargo")
def _(p):
    with p.pin("cargo:blue"):
        for x in (-1.44, 1.44):
            for y in (-0.52, 0.52):
                p.box("primary", (x - 0.05, x + 0.05), (y - 0.05, y + 0.05), (0, 3.38), 0.01)
            for z0, z1 in ((0.2, 1.0), (1.2, 2.0), (2.2, 3.0)):
                p.tube("primary", [(x, -0.50, z0), (x, 0.50, z1)], 0.022, 5, caps=False)
                with p.fine():
                    p.tube("primary", [(x, 0.50, z1), (x, -0.50, z1 + 0.18)], 0.022, 5, caps=False)
    with p.pin("safety"):
        for z in (1.12, 2.22):
            for y in (-0.54, 0.54):
                p.box("primary", (-1.40, 1.40), (y - 0.035, y + 0.035), (z - 0.12, z), 0.01)
        for x in (-1.44, 1.44):
            p.box("primary", (x - 0.09, x + 0.09), (-0.66, -0.56), (0, 0.42), 0.02)
    for z in (1.12, 2.22):
        if p.lod:
            p.box("metal", (-1.40, 1.40), (-0.5, 0.5), (z - 0.03, z + 0.004), 0, shade=0.5, skip="d")
            continue
        for i in range(7):
            y = -0.45 + i * 0.15
            p.box("metal", (-1.40, 1.40), (y - 0.05, y + 0.05), (z - 0.03, z + 0.004), 0, shade=0.55)
    n = 0
    for z in (0.0, 1.13, 2.23):
        for x in (-0.94, 0.02, 0.98):
            n += 1
            p.socket(f"crate.{n}", x * 0.98, 0, z, [0.96, 0.96])
    p.socket("sign.code", 0, -0.58, 1.06, [0.5, 0.09])


# ---- armoury ---------------------------------------------------------------------------------------
W, D2, H = 1.4, 0.9, 1.1


@fitting("armoury.crate", (W, D2, H), "Armoury crate: one body for every category; paint set and icon tell which. The lid opens on its back edge", "armoury", "crate:weapon")
def _(p):
    c, seam = 0.13, 0.70
    o = lambda by: inset(cut_rect((-W / 2, W / 2), (-D2 / 2, D2 / 2), c), by)
    n = 8
    p.loft("dark", [(0, o(0.06)), (0.10, o(0.06))], 0, 1, 1, (), "du")
    p.loft("primary", [(0.08, o(0.045)), (seam, o(0.02))], 0.025, 2, 1.0, (), "u")
    # Rim and inside, seen when the lid is up.
    a, b, floor = o(0.02), o(0.075), 0.26
    for i in range(n):
        j = (i + 1) % n
        p.face("metal", [(*a[i], seam), (*a[j], seam), (*b[j], seam), (*b[i], seam)], shade=0.6)
        p.face("dark", [(*b[j], floor), (*b[i], floor), (*b[i], seam), (*b[j], seam)], shade=1.6)
    p.flat("secondary", b, 0, 0, floor, "top", 1.4)
    for i, (u, v) in enumerate(zip(a, a[1:] + a[:1])):
        if i % 2 == 0:
            with p.edge(b[i], b[(i + 1) % n]):
                k = ((b[(i + 1) % n][0] - b[i][0]) ** 2 + (b[(i + 1) % n][1] - b[i][1]) ** 2) ** 0.5
                p.face("emit_a", [(k - 0.04, 0.006, 0.62), (0.04, 0.006, 0.62), (0.04, 0.006, 0.65), (k - 0.04, 0.006, 0.65)])
    for i in range(4):
        L2, D = (W, D2) if i % 2 == 0 else (D2, W)
        with p.at(0, 0, 0, i * pi / 2):
            y = -D / 2 + 0.03
            for s in (-1, 1):
                x = s * (L2 / 2 - c - 0.07)
                p.box("secondary", (x - 0.06, x + 0.06), (y - 0.03, y + 0.03), (0.04, seam - 0.01), 0.014, 1, 1.5, skip="b")
                bolts(p, [(x, 0.13), (x, seam - 0.10)], y - 0.03, 0.013)
            m = L2 / 2 - c - 0.16
            panel(p, "secondary", -m, 0.13, m, 0.52, y + 0.004, 0.06, 0.024, 0.012, 1.5)
            bar_lamp(p, -m + 0.10, m - 0.10, 0.60, y, 0.045, -1) if i == 0 else None
            if i == 0:
                p.socket("icon.front", -0.20, y - 0.022, 0.325, [0.30, 0.30])
                slashes(p, 0.08, 0.22, 0.15, y - 0.0215)
            elif i % 2:
                p.tube("metal", fillet([(-0.14, y - 0.01, 0.40), (-0.14, y - 0.07, 0.40), (0.14, y - 0.07, 0.40), (0.14, y - 0.01, 0.40)], 0.03, steps=2), 0.016, 6)
                ticks(p, -0.14, 0.17, 0.28, 0.07, y - 0.0215)
    with p.moving("lid", (0, D2 / 2 - 0.05, seam)):
        p.loft("dark", [(seam + 0.004, o(0.05)), (seam + 0.03, o(0.05))], 0, 1, 1, (), "u")
        p.loft("primary", [(seam + 0.02, o(0.012)), (H - 0.16, o(0.012)), (H - 0.03, o(0.12))], 0.028, 2)
        q = inset(o(0.0), 0.19)
        p.loft("secondary", [(H - 0.05, q), (H, inset(q, 0.02))], 0.012, 1, 1.5)
        p.socket("icon.top", 0, 0, H + 0.002, [0.42, 0.34])
        for s in (-1, 1):
            p.box("accent", (s * 0.30 - 0.07, s * 0.30 + 0.07), (-D2 / 2 - 0.023, -D2 / 2 + 0.05), (seam - 0.06, seam + 0.13), 0.014, 1)
            p.box("secondary", (s * 0.49 - 0.05, s * 0.49 + 0.05), (-D2 / 2 + 0.0, D2 / 2 - 0.0), (seam + 0.06, H - 0.145), 0.014, 1, 1.5)
    p.goods((0, 0, 0.27, (1.1, 0.40, 0.6)))
    p.light(0, -0.6, 0.7, "emit_a", 2, 0.2)
    p.use(0, -0.95, 0, "open")
