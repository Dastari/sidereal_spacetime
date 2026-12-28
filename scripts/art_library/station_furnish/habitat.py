"""What people do in a hotel, in crew rooms and in custody: wash, do laundry, leave shoes and luggage, wait, be held.

Drawn at the height of the game, for crew with hips at 0.5 m. Dividers end at 1.25 m, so the camera looks over them."""

from math import cos, pi, sin

from forms import GRAPHITE, bar_lamp, cut_rect, fillet, fitting, handle, inset, octagon, panel, ring, screen, slashes
from living import cloth
from security import lamp

CLOTH = (("paper", "primary"), ("cargo:blue", "primary"), ("paper", "primary"), ("cargo:amber", "primary"), ("cargo:dark", "primary"))


# ---- dividers ----------------------------------------------------------------------------------------
@fitting("divider.2", (2, 0.16, 1.1), "Low divider: pale panels, a frosted top; runs along X and joins end to end", "habitat")
def _(p):
    p.box("dark", (-1, 1), (-0.05, 0.05), (0, 0.10), 0, skip="dlr")
    p.box("secondary", (-1, 1), (-0.06, 0.06), (0.10, 0.80), 0.0, shade=1.3, skip="dlr")
    for side in (0, 1):
        with p.at(0, 0, 0, pi * side):
            for a in (-0.99, 0.01):
                panel(p, "primary", a, 0.14, a + 0.98, 0.76, -0.06, 0.06, 0.02, 0.012)
            p.box("accent", (-1, 1), (-0.075, -0.05), (0.775, 0.805), 0, skip="blr")
    p.box("glass", (-0.97, 0.97), (-0.015, 0.015), (0.81, 1.04), 0, skip="dulr")
    p.box("metal", (-1, 1), (-0.04, 0.04), (1.04, 1.10), 0.012, shade=GRAPHITE * 1.5, skip="lr")
    p.solid((-1, -0.08, 1, 0.08, 1.1))


@fitting("divider.post", (0.24, 0.24, 1.18), "Post for the ends and corners of a divider, with a small lamp", "habitat")
def _(p):
    p.cbox("primary", (-0.11, 0.11), (-0.11, 0.11), (0, 1.11), 0.03, 0.012)
    p.cbox("secondary", (-0.12, 0.12), (-0.12, 0.12), (1.09, 1.17), 0.03, 0.01, 1, 1.4)
    for side in range(4):
        with p.at(0, 0, 0, pi / 2 * side):
            p.box("emit_b", (-0.05, 0.05), (-0.113, -0.10), (1.00, 1.03), 0, skip="b")


# ---- washing -----------------------------------------------------------------------------------------
def bowl(p, slot="primary", shade=1.0, back=0.30):
    """A toilet with its back at y = back; the seat is 0.32 m high."""
    p.loft(slot, [(0, cut_rect((-0.13, 0.13), (back - 0.34, back), 0.05)), (0.20, cut_rect((-0.15, 0.15), (back - 0.44, back), 0.07)), (0.30, cut_rect((-0.19, 0.19), (back - 0.52, back), 0.10))], 0.012, 1, shade, (), "d")
    o = cut_rect((-0.17, 0.17), (back - 0.50, back - 0.10), 0.10)
    p.loft(slot, [(0.302, o), (0.325, o)], 0.006, 1, shade * 0.92, (), "d")
    p.flat("dark", inset(o, 0.07), 0, 0, 0.3265, "top", 1.4)


@fitting("toilet.stall.1", (1.0, 1.6, 1.9), "Toilet stall: thin walls, a door with a free lamp, open above; stalls share a wall line", "habitat")
def _(p):
    for s in (-1, 1):
        a, b = sorted((s * 0.5, s * 0.465))
        p.box("primary", (a, b), (-0.74, 0.78), (0.14, 1.84), 0.008)
        for y in (-0.68, 0.70):
            p.box("metal", (a, b), (y - 0.025, y + 0.025), (0, 0.15), 0, shade=0.6, skip="du")
    p.box("metal", (-0.47, 0.47), (0.74, 0.79), (0, 1.84), 0, shade=0.85, skip="bd")
    p.plate("metal", -0.46, -0.72, 0.46, 0.74, 0.004, 0, "top", GRAPHITE * 1.5)
    p.box("secondary", (-0.50, 0.50), (-0.78, -0.72), (1.80, 1.90), 0.012, shade=1.4)
    p.box("secondary", (-0.44, 0.44), (-0.765, -0.73), (0.16, 1.77), 0.012, 1, 1.6)
    p.box("accent", (-0.44, 0.44), (-0.769, -0.76), (0.30, 0.35), 0, skip="b")
    p.box("metal", (0.28, 0.34), (-0.80, -0.76), (0.84, 1.02), 0.008, shade=0.8)
    with p.pin("signal"):
        p.box("emit_a", (0.25, 0.37), (-0.772, -0.76), (1.10, 1.13), 0, skip="b")
    bowl(p, back=0.72)
    p.box("primary", (-0.22, 0.22), (0.60, 0.74), (0.32, 0.78), 0.02, 2)
    with p.pin("paper"):
        p.cylinder("primary", (-0.36, 0.40), 0.055, (0.46, 0.56), 10, 0.0)
    p.light(0, 0.1, 1.5, "cool", 3, 0.2)


@fitting("laundry.2", (2, 0.8, 2.05), "Two washers with a dryer on each: round glass doors, small screens", "habitat")
def _(p):
    p.box("dark", (-0.96, 0.96), (-0.30, 0.38), (0, 0.08), 0, skip="db")
    p.box("metal", (-1, 1), (-0.32, 0.39), (0.07, 1.98), 0.012, shade=GRAPHITE * 1.4, skip="b")
    for x in (-0.5, 0.5):
        for k, z in enumerate((0.09, 1.04)):
            panel(p, "primary", x - 0.48, z, x + 0.48, z + 0.92, -0.32, 0.06, 0.03, 0.016, 1.0, 2)
            y, c = -0.352, z + 0.40
            p.prism("metal", ring(0.31, 10 if p.lod else 20, 0.1, (x, c)), y - 0.03, y + 0.01, "y", 0.01, 1, 0.8)
            p.prism("dark", ring(0.24, 10 if p.lod else 20, 0.1, (x, c)), y - 0.034, y, "y", 0, 1, 1.5)
            with p.fine(), p.pin(("cargo:blue", "paper", "cargo:amber", "pack:b")[k + (x > 0) * 2]):
                p.prism("primary", [(x + 0.21 * cos(pi + pi * i / 8), c + 0.02 + 0.21 * sin(pi + pi * i / 8)) for i in range(9)], y - 0.037, y - 0.03, "y", 0)
            with p.pin("screen"):
                screen(p, x - 0.40, z + 0.76, 0.34, 0.12, y - 0.001, "list")
            with p.pin("signal"):
                p.box("emit_a" if k == 0 else "emit_b", (x + 0.30, x + 0.38), (y - 0.006, y), (z + 0.80, z + 0.84), 0, skip="b")
    bar_lamp(p, -0.8, 0.8, 1.985, -0.335, 0.03)
    p.use(0, -0.9, 0, "customer")


def stack(p, x, y, z, k, n, w=0.36, d=0.34):
    for i in range(n):
        paint, slot = CLOTH[(k + (i // 2)) % len(CLOTH)]
        with p.pin(paint):
            top = i == n - 1  # only the upper one shows its round edge
            p.box(slot, (x - w / 2, x + w / 2), (y - d / 2, y + d / 2), (z + i * 0.062, z + i * 0.062 + 0.058), 0.018 if top else 0, 1, 1.0 - 0.10 * (i % 2), "d" if top else "db")


@fitting("shelf.linen.2", (2, 0.5, 1.9), "Open shelf with folded towels and sheets, baskets below", "habitat")
def _(p):
    for x in (-0.98, 0.0, 0.98):
        p.box("primary", (x - 0.02, x + 0.02), (-0.23, 0.25), (0, 1.86), 0.008)
    p.box("metal", (-0.97, 0.97), (0.22, 0.25), (0.06, 1.84), 0, shade=0.9, skip="b")
    for z in (0.08, 0.50, 0.92, 1.34):
        with p.pin("wood"):
            p.box("primary", (-0.97, 0.97), (-0.23, 0.24), (z, z + 0.035), 0.006, skip="b")
    p.box("secondary", (-1, 1), (-0.25, 0.25), (1.82, 1.90), 0.012, 1, 1.4)
    p.box("emit_b", (-0.92, 0.92), (-0.20, -0.17), (1.80, 1.825), 0)
    for i, x in enumerate((-0.74, -0.25, 0.25, 0.74)):
        with p.pin("cargo:amber" if i % 2 else "wood"):
            p.cbox("trim" if i % 2 == 0 else "primary", (x - 0.21, x + 0.21), (-0.20, 0.18), (0.115, 0.38), 0.04, 0.012)
        cloth(p, "primary", (x - 0.17, x + 0.17), (-0.16, 0.14), (0.36, 0.42), 0.03)
        for j, z in enumerate((0.535, 0.955, 1.375)):
            stack(p, x, 0.0, z, i + j, (5, 4, 5, 3)[(i + 2 * j) % 4])
    p.light(0, -0.3, 1.6, "warm", 5, 0.2)


@fitting("cart.linen", (1.2, 0.6, 1.1), "Housekeeping cart: towels on top, a laundry bag at the end", "habitat")
def _(p):
    for x in (-0.50, 0.24):
        for y in (-0.22, 0.22):
            p.cylinder("dark", (x, y), 0.05, (0, 0.09), 8, 0.006)
            p.box("metal", (x - 0.018, x + 0.018), (y - 0.018, y + 0.018), (0.08, 0.92), 0, shade=0.8, skip="du")
    for z in (0.12, 0.50, 0.82):
        p.box("primary", (-0.54, 0.28), (-0.26, 0.26), (z, z + 0.05), 0.012)
    for i, x in enumerate((-0.34, 0.07)):
        stack(p, x, 0, 0.17, i, 4)
        stack(p, x, 0, 0.55, i + 2, 3)
        stack(p, x, 0.02, 0.87, i + 1, 3, 0.34, 0.30)
    cloth(p, "primary", (0.30, 0.56), (-0.22, 0.22), (0.14, 0.84), 0.08, 0.95)
    p.tube("metal", fillet([(0.28, -0.22, 0.86), (0.58, -0.22, 0.90), (0.58, 0.22, 0.90), (0.28, 0.22, 0.86)], 0.05), 0.016, 6)
    p.tube("metal", fillet([(-0.52, -0.22, 0.86), (-0.58, -0.22, 1.02), (-0.58, 0.22, 1.02), (-0.52, 0.22, 0.86)], 0.05), 0.016, 6)


@fitting("hooks.2", (2, 0.24, 1.75), "Hook rail on the wall with towels, a coat and a bag", "habitat")
def _(p):
    with p.pin("wood"):
        p.box("primary", (-1, 1), (0.06, 0.12), (1.52, 1.70), 0.012, skip="b")
    for i, x in enumerate((-0.80, -0.40, 0.0, 0.40, 0.80)):
        p.tube("metal", fillet([(x, 0.06, 1.60), (x, -0.04, 1.57), (x, -0.05, 1.63)], 0.02, steps=2), 0.014, 5)
        paint = ("paper", "cargo:blue", "cargo:dark", "paper", "cargo:amber")[i]
        with p.pin(paint):
            if i == 2:  # a coat
                p.loft("primary", [(0.74, cut_rect((x - 0.20, x + 0.20), (-0.07, 0.06), 0.03)), (1.40, cut_rect((x - 0.15, x + 0.15), (-0.06, 0.05), 0.03)), (1.55, cut_rect((x - 0.06, x + 0.06), (-0.05, 0.04), 0.02))], 0.012, 1, 1.5)
            elif i == 4:  # a bag
                p.cbox("primary", (x - 0.15, x + 0.15), (-0.09, 0.06), (1.0, 1.34), 0.04, 0.02)
                p.tube("primary", [(x - 0.10, -0.01, 1.33), (x, -0.04, 1.58), (x + 0.10, -0.01, 1.33)], 0.014, 5)
            else:
                p.box("primary", (x - 0.13, x + 0.13), (-0.045, 0.015), (0.92 + 0.08 * (i % 2), 1.56), 0.018)
                p.box("trim", (x - 0.132, x + 0.132), (-0.048, 0.018), (1.02, 1.07), 0.0)
    p.solid()


@fitting("rack.shoes.2", (2, 0.45, 1.05), "Shoe shelf: twelve boxes, most with a pair of shoes; plants or bags may stand on it", "habitat")
def _(p):
    p.box("dark", (-0.96, 0.96), (-0.18, 0.20), (0, 0.07), 0, skip="db")
    with p.pin("wood"):
        for x in [-0.98 + i * 0.3267 for i in range(7)]:
            p.box("primary", (x - 0.015, x + 0.015), (-0.21, 0.22), (0.06, 0.99), 0, skip="du")
        for z in (0.06, 0.37, 0.68):
            p.box("primary", (-0.99, 0.99), (-0.21, 0.22), (z, z + 0.03), 0, skip="b")
        p.box("secondary", (-0.98, 0.98), (0.19, 0.22), (0.08, 0.98), 0, skip="b")
        p.box("primary", (-1, 1), (-0.22, 0.225), (0.98, 1.03), 0.012, 2)
    for k in range(18):
        if k % 5 == 3:
            continue
        x, z = -0.817 + (k % 6) * 0.3267, 0.09 + (k // 6) * 0.31
        with p.pin(("cargo:dark", "cargo:amber", "paper", "cargo:blue", "cargo:red")[k * 7 % 5]):
            for s in (-0.055, 0.055):
                p.box("primary", (x + s - 0.042, x + s + 0.042), (-0.17, 0.08), (z, z + 0.075), 0.016, 1, 1.0, "d")
                p.box("primary", (x + s - 0.040, x + s + 0.040), (-0.04, 0.085), (z + 0.05, z + 0.15), 0, 1, 0.85, "db")
    for x in (-0.5, 0.5):
        p.socket(f"top.{1 if x < 0 else 2}", x, 0, 1.03, [0.5, 0.3])


# ---- luggage and small service -----------------------------------------------------------------------
def case(p, x, y, z, w, d, h, paint, turn=0.0):
    """A hard travel case that lies on its back, w along X."""
    with p.at(x, y, z, turn), p.pin(paint):
        p.box("primary", (-w / 2, w / 2), (-d / 2, d / 2), (0, h), 0.035, 2)
        for a in (-0.30, 0.0, 0.30):
            p.box("secondary", (a * w - 0.02, a * w + 0.02), (-d / 2 - 0.006, d / 2 + 0.006), (0.02, h + 0.006), 0.004)
        handle(p, -0.09, 0.09, h * 0.55, -d / 2)


@fitting("bag.case", (0.5, 0.35, 0.85), "Travel case on wheels with a pulled-out handle", "habitat", "cargo:blue")
def _(p):
    for x in (-0.16, 0.16):
        p.cylinder("dark", (x, 0), 0.035, (0, 0.06), 8, 0)
    p.box("primary", (-0.22, 0.22), (-0.13, 0.13), (0.05, 0.62), 0.04, 2)
    for x in (-0.12, 0.0, 0.12):
        p.box("secondary", (x - 0.018, x + 0.018), (-0.137, 0.137), (0.09, 0.58), 0.004)
    p.box("accent", (-0.225, 0.225), (-0.02, 0.02), (0.08, 0.60), 0)
    p.tube("metal", fillet([(-0.11, 0.08, 0.60), (-0.11, 0.08, 0.84), (0.11, 0.08, 0.84), (0.11, 0.08, 0.60)], 0.03, steps=2), 0.013, 5)


@fitting("rack.luggage.2", (2, 0.8, 1.1), "Luggage rack: two decks with travel cases and soft bags", "habitat")
def _(p):
    for x in (-0.96, 0.96):
        p.tube("metal", fillet([(x, -0.34, 0), (x, -0.34, 0.92), (x, 0.34, 0.92), (x, 0.34, 0)], 0.08, steps=2), 0.024, 6)
    for z in (0.22, 0.66):
        for y in (-0.30, -0.10, 0.10, 0.30):
            p.box("metal", (-0.97, 0.97), (y - 0.035, y + 0.035), (z - 0.025, z), 0, shade=0.75)
        p.box("primary", (-0.98, 0.98), (-0.37, -0.33), (z - 0.06, z + 0.02), 0.01)
    case(p, -0.52, 0, 0.22, 0.78, 0.56, 0.26, "cargo:dark")
    case(p, 0.42, 0.02, 0.22, 0.86, 0.54, 0.30, "cargo:red")
    case(p, 0.48, 0, 0.66, 0.76, 0.52, 0.24, "cargo:amber", 0.06)
    case(p, 0.45, 0, 0.90, 0.60, 0.44, 0.18, "cargo:white", -0.10)
    with p.pin("cargo:blue"):
        p.slab("primary", (-0.86, -0.12), (-0.22, 0.22), (0.66, 0.96), 0.12, 0.03, 2)
        p.tube("secondary", fillet([(-0.70, 0, 0.94), (-0.66, 0, 1.08), (-0.32, 0, 1.08), (-0.28, 0, 0.94)], 0.06, steps=2), 0.016, 5)


@fitting("cooler.1", (0.5, 0.5, 1.4), "Water dispenser with a clear bottle and cups", "habitat")
def _(p):
    p.box("primary", (-0.20, 0.20), (-0.19, 0.21), (0.0, 0.92), 0.025, 2, skip="d")
    p.box("dark", (-0.14, 0.14), (-0.20, -0.08), (0.52, 0.78), 0.0, shade=1.4)
    for x, pin in ((-0.06, "cargo:blue"), (0.06, "cargo:red")):
        with p.pin(pin):
            p.box("primary", (x - 0.02, x + 0.02), (-0.225, -0.19), (0.72, 0.77), 0.004)
    p.box("metal", (-0.13, 0.13), (-0.22, -0.18), (0.52, 0.54), 0, shade=0.8)
    p.lathe("metal", [(0.10, 0.92), (0.10, 0.96)], (0, 0.02), 12, shade=0.7)
    with p.pin("screen"):
        p.lathe("emit_a", [(0.10, 0.96), (0.145, 1.02), (0.145, 1.24), (0.05, 1.32), (0, 1.33)], (0, 0.02), 8 if p.lod else 14, shade=0.15)
    p.light(0, -0.2, 1.1, "cool", 2, 0.2)


@fitting("board.pods.2", (2, 0.1, 2.2), "Wall board of the hotel: one lamp for each pod, green when it is free", "habitat")
def _(p):
    p.prism("primary", octagon(-1, 0.98, 1, 2.16, 0.08), -0.02, 0.05, "y", 0.016, 2)
    p.prism("metal", octagon(-0.94, 1.04, 0.94, 2.10, 0.05), -0.03, -0.015, "y", 0, 1, GRAPHITE * 0.7)
    slashes(p, -0.86, 1.95, 0.08, -0.032)
    with p.pin("lamp"):
        p.box("emit_a", (-0.55, 0.86), (-0.033, -0.03), (1.97, 2.0), 0, skip="b")
    for i in range(30):
        x, z = -0.86 + (i % 10) * 0.176, 1.12 + (i // 10) * 0.27
        taken = i * 13 % 7 < 3
        with p.pin("signal"):
            p.plate("emit_b" if taken else "emit_a", x, z, x + 0.13, z + 0.16, -0.033, 0.015, shade=0.45 if taken else 0.8)
        with p.fine(), p.pin("paper"):
            p.plate("primary", x, z + 0.18, x + 0.08, z + 0.20, -0.033, 0)
    p.light(0, -0.3, 1.6, "cool", 3, 0.3)
    p.solid()


# ---- custody -----------------------------------------------------------------------------------------
def bars(p, x0, x1, z0, z1, y=0.0, step=0.133):
    n = max(1, round((x1 - x0) / step))
    for i in range(n):
        x = x0 + (x1 - x0) * (i + 0.5) / n
        p.tube("metal", [(x, y, z0), (x, y, z1)], 0.018, 4 if p.lod else 6, caps=False)


@fitting("cell.open.3", (3, 0.3, 2.6), "Cell front with the gate slid open: 0.96 m clear at the right", "habitat")
def _(p):
    for x0, x1 in ((-1.5, -1.36), (1.36, 1.5), (0.28, 0.40)):
        p.box("primary", (x0, x1), (-0.13, 0.13), (0, 2.45), 0.02, 2, skip="d")
    p.prism("secondary", octagon(-1.5, 2.36, 1.5, 2.60, 0.06), -0.15, 0.15, "y", 0.018, 1, 1.3)
    p.box("metal", (-1.36, 0.28), (-0.09, 0.09), (0, 0.12), 0.012, shade=GRAPHITE * 1.4)
    p.plate("metal", 0.40, -0.09, 1.36, 0.09, 0.006, 0, "top", GRAPHITE * 1.4)
    bars(p, -1.34, 0.26, 0.12, 2.38)
    bars(p, -0.78, 0.18, 0.12, 2.36, 0.07)
    for z in (0.95, 1.65):
        p.box("metal", (-1.36, 0.28), (-0.03, 0.03), (z, z + 0.06), 0.006, shade=0.6)
    p.box("secondary", (0.27, 0.41), (-0.17, -0.12), (1.08, 1.50), 0.016, 2, 1.5)
    with p.pin("signal"):
        p.box("emit_a", (0.30, 0.38), (-0.176, -0.168), (1.38, 1.42), 0, skip="b")
    bar_lamp(p, -1.1, 0.0, 2.32, -0.13, 0.045)
    p.socket("sign.plate", 0, -0.153, 2.48, [1.2, 0.16])
    p.solid((-1.5, -0.13, 0.40, 0.13, 2.6), (1.36, -0.13, 1.5, 0.13, 2.6))


@fitting("cell.side.3", (3, 0.2, 2.45), "Side of a cell: pale wall to the waist, bars above; runs along X", "habitat")
def _(p):
    p.box("primary", (-1.5, 1.5), (-0.07, 0.07), (0, 0.90), 0.016, skip="d")
    for side in (0, 1):
        with p.at(0, 0, 0, pi * side):
            for a in (-1.46, -0.48, 0.50):
                panel(p, "secondary", a, 0.12, a + 0.96, 0.80, -0.07, 0.06, 0.016, 0.01, 1.6)
    p.box("metal", (-1.5, 1.5), (-0.05, 0.05), (0.90, 0.95), 0, shade=GRAPHITE * 1.5, skip="d")
    bars(p, -1.44, 1.44, 0.95, 2.36, 0, 0.18)
    p.box("secondary", (-1.5, 1.5), (-0.07, 0.07), (2.34, 2.45), 0.016, 1, 1.3)
    p.solid((-1.5, -0.08, 1.5, 0.08, 2.45))


@fitting("bunk.cell", (1.0, 2.0, 0.7), "Bed of a cell: a riveted steel box with locked drawers, an orange mattress and a folded blanket; the head is at +Y", "habitat")
def _(p):
    w, a = 0.46, 0.96
    p.box("dark", (-w + 0.06, w - 0.06), (-a + 0.06, a - 0.04), (0, 0.08), 0, skip="d")
    p.box("metal", (-w, w), (-a, a), (0.07, 0.36), 0.022, 1, 0.9)
    for s in (-1, 1):
        with p.at(0, 0, 0, s * pi / 2):
            # Two drawers with a flat lock each, a warm line above them.
            for k in (-1, 1):
                x0, x1 = sorted((k * 0.03, k * 0.86))
                panel(p, "secondary", x0, 0.10, x1, 0.275, -w, 0.04, 0.016, 0.010, 1.7)
                m = (x0 + x1) / 2
                p.box("metal", (m - 0.045, m + 0.045), (-w - 0.026, -w - 0.014), (0.155, 0.225), 0.008, shade=1.3)
                with p.pin("signal"):
                    p.plate("emit_b", m - 0.010, 0.178, m + 0.010, 0.202, -w - 0.0265, 0)
            p.box("emit_b", (-0.84, 0.84), (-w - 0.004, -w + 0.01), (0.298, 0.316), 0, skip="b")
    # Raised rim that holds the mattress, then the mattress in three quilted parts.
    for s in (-1, 1):
        x0, x1 = sorted((s * w, s * (w - 0.035)))
        p.box("metal", (x0, x1), (-a, a), (0.34, 0.41), 0.010, 1, 1.15, skip="d")
    p.box("metal", (-w, w), (-a, -a + 0.035), (0.34, 0.41), 0.010, 1, 1.15, skip="d")
    for y0, y1 in ((-0.92, -0.32), (-0.315, 0.285), (0.29, 0.89)):
        with p.pin("cargo:amber"):
            p.box("primary", (-0.418, 0.418), (y0, y1), (0.35, 0.47), 0.035, 2, 1.0)
    # Blanket over the foot, folded back with its pale side out, and a flat pillow.
    cloth(p, "primary", (-0.438, 0.438), (-0.945, -0.42), (0.40, 0.492), 0.035, 1.25, "cargo:blue")
    cloth(p, "primary", (-0.441, 0.441), (-0.52, -0.36), (0.405, 0.502), 0.035, 1.0, "paper")
    with p.fine(), p.pin("cargo:blue"):
        p.plate("primary", -0.40, -0.485, 0.40, -0.460, 0.5025, 0, "top", 1.2)
    cloth(p, "primary", (-0.30, 0.30), (0.52, 0.84), (0.455, 0.545), 0.04)
    # Steel head end with a cup shelf, a small lamp behind a grille and a ring for the cuffs.
    p.prism("metal", octagon(-w, 0.07, w, 0.70, (0, 0, 0.09, 0.09)), a - 0.045, a + 0.02, "y", 0.014, 1, 1.0)
    p.prism("accent", octagon(-0.36, 0.52, 0.36, 0.645, 0.03), a - 0.062, a - 0.04, "y", 0.010, 1, 1.0)
    with p.pin("lamp"):
        p.box("emit_a", (-0.24, 0.24), (a - 0.072, a - 0.058), (0.592, 0.616), 0)
    with p.at(0, a + 0.02, 0, pi):
        p.plate("metal", -0.34, 0.16, 0.34, 0.60, -0.0015, 0.05, shade=0.6, steps=1)
    p.tube("metal", fillet([(-0.10, -a, 0.24), (-0.10, -a - 0.028, 0.24), (0.10, -a - 0.028, 0.24), (0.10, -a, 0.24)], 0.02, steps=1), 0.011, 6, shade=1.4)
    with p.fine():
        for x in (-0.36, 0.36):
            for z in (0.13, 0.30):
                with p.at(x, -a, z, 0, pi / 2):
                    p.cylinder("metal", (0, 0), 0.018, (0, 0.010), 8, 0, 1.5)


@fitting("bunk.open.2", (2, 1, 1.9), "Open bunk bed for two: both beds made, a ladder and a rail in front, drawers below; its back is at +Y, the heads at -X", "habitat")
def _(p):
    with p.at(0, 0.035):
        bunk(p, 0.985, 0.45)
    p.solid((-1, -0.5, 1, 0.5, 1.8))


def bunk(p, w, d):
    # Four posts with feet and caps carry two trays.
    for x in (-w, w):
        for y in (-d, d):
            a, b = sorted((x, x - 0.09 * (1 if x > 0 else -1)))
            c, e = sorted((y, y - 0.09 * (1 if y > 0 else -1)))
            p.cbox("metal", (a, b), (c, e), (0, 1.74), 0.02, 0.008, 1, 0.85)
            p.cbox("accent", (a - 0.012, b + 0.012), (c - 0.012, e + 0.012), (1.72, 1.79), 0.024, 0.010)
            p.cbox("dark", (a - 0.012, b + 0.012), (c - 0.012, e + 0.012), (0, 0.05), 0.024, 0.008)
    for level, z in enumerate((0.30, 1.10)):
        p.box("metal", (-w + 0.09, w - 0.09), (-d + 0.01, d - 0.01), (z, z + 0.13), 0.02, 1, 1.3)
        for x0, x1 in ((-w + 0.01, -w + 0.09), (w - 0.09, w - 0.01)):
            p.box("metal", (x0, x1), (-d + 0.09, d - 0.09), (z, z + 0.13), 0.012, 1, 1.3)
        p.box("accent", (-w + 0.12, w - 0.12), (-d - 0.004, -d + 0.02), (z + 0.045, z + 0.085), 0, skip="b")
        # The bed: mattress, a blanket in the paint of the bunk with its pale side folded back, and a pillow.
        top = z + 0.13
        with p.pin("paper"):
            p.box("primary", (-0.88, 0.88), (-0.385, 0.385), (top - 0.02, top + 0.10), 0.035, 2, 0.95)
        p.box("primary", (-0.33, 0.895), (-0.41, 0.41), (top + 0.03, top + 0.13), 0.035, 2)
        cloth(p, "primary", (-0.44, -0.24), (-0.413, 0.413), (top + 0.035, top + 0.14), 0.035, 1.0, "paper")
        cloth(p, "primary", (-0.81, -0.50), (-0.28, 0.28), (top + 0.08, top + 0.19), 0.045, 1.15, "paper")
        # Head and foot board; the lamp to read by is at the head.
        p.box("secondary", (-w + 0.02, -w + 0.06), (-d + 0.09, d - 0.09), (z + 0.13, z + 0.46), 0.014, 1, 1.3)
        p.box("secondary", (w - 0.06, w - 0.02), (-d + 0.09, d - 0.09), (z + 0.13, z + 0.28), 0.014, 1, 1.3)
        with p.pin("lamp"):
            p.box("emit_a", (-w + 0.058, -w + 0.072), (-0.20, 0.20), (z + 0.385, z + 0.415), 0, skip="l")
    # Two drawers below for what somebody carries.
    p.box("dark", (-w + 0.12, w - 0.12), (-d + 0.05, d - 0.03), (0.03, 0.30), 0, skip="du")
    for x in (-0.435, 0.435):
        panel(p, "secondary", x - 0.41, 0.06, x + 0.41, 0.275, -d + 0.05, 0.03, 0.02, 0.010, 1.5)
        handle(p, x - 0.12, x + 0.12, 0.17, -d + 0.03)
    # Rail so that nobody falls out, and the ladder beside it.
    p.tube("metal", fillet([(-w + 0.045, -d + 0.045, 1.52), (0.38, -d + 0.045, 1.52), (0.38, -d + 0.045, 1.20)], 0.08, steps=3), 0.022, 7, shade=1.2)
    p.tube("metal", [(-0.32, -d + 0.045, 1.22), (-0.32, -d + 0.045, 1.52)], 0.016, 6, shade=1.2)
    for x in (0.50, 0.80):
        p.tube("metal", [(x, -d - 0.045, 0.0), (x, -d - 0.045, 1.48), (x, -d + 0.03, 1.55)], 0.022, 7, shade=1.3)
    for i in range(5):
        with p.pin("cargo:amber"):
            p.box("primary", (0.50, 0.80), (-d - 0.07, -d - 0.02), (0.20 + i * 0.25, 0.235 + i * 0.25), 0.008)


@fitting("toilet.steel", (0.6, 0.7, 1.05), "Steel toilet for cells: a hand basin with a tap on top, paper in a niche, one push button", "habitat")
def _(p):
    from cabin import sink, top_with_hole

    # The column behind the bowl; the basin is sunk into its top.
    p.box("dark", (-0.24, 0.24), (0.06, 0.33), (0, 0.07), 0, skip="d")
    p.box("metal", (-0.27, 0.27), (0.03, 0.34), (0.06, 0.90), 0.018, 1, 0.95, skip="u")
    p.caps.pop()
    hole = ((-0.17, 0.17), (0.075, 0.265))
    top_with_hole(p, "metal", (-0.285, 0.285), (0.0, 0.345), (0.895, 0.945), hole, 1.25, 0.012)
    sink(p, *hole[0], *hole[1], 0.945, True)
    p.tube("metal", fillet([(0, 0.305, 0.94), (0, 0.305, 1.035), (0, 0.18, 1.035), (0, 0.18, 0.995)], 0.03, steps=2), 0.014, 6, shade=1.4)
    p.box("accent", (-0.274, 0.274), (0.022, 0.345), (0.845, 0.873), 0, skip="b")
    panel(p, "secondary", -0.235, 0.40, 0.235, 0.82, 0.03, 0.05, 0.018, 0.010, 1.7)
    # Push button with its lamp at the left, a roll of paper in a niche at the right.
    p.box("metal", (-0.185, -0.075), (-0.004, 0.014), (0.63, 0.74), 0.010, shade=1.4)
    p.plate("emit_a", -0.155, 0.660, -0.105, 0.710, -0.0045, 0.012)
    p.plate("dark", 0.045, 0.60, 0.195, 0.75, 0.0105, 0.02, shade=1.2)
    with p.at(0.12, 0.0, 0.675, pi / 2), p.pin("paper"):
        p.prism("primary", ring(0.052, 12), -0.055, 0.055, "x", 0)
    with p.fine():
        for x, z in ((-0.21, 0.44), (0.21, 0.44), (-0.21, 0.78), (0.21, 0.78)):
            with p.at(x, 0.012, z, 0, pi / 2):
                p.cylinder("metal", (0, 0), 0.011, (0, 0.006), 8, 0, 1.5)
    for s in (-1, 1):
        with p.at(0, 0.185, 0, s * pi / 2):
            panel(p, "secondary", -0.12, 0.12, 0.12, 0.80, -0.27, 0.04, 0.014, 0.008, 1.5)
    # The bowl: steel with a black seat of rubber, bolted to the deck.
    bowl(p, "metal", 1.15, 0.165)
    with p.pin("cargo:dark"):
        o, i = cut_rect((-0.178, 0.178), (-0.343, 0.067), 0.10), cut_rect((-0.105, 0.105), (-0.270, 0.0), 0.06)
        for k in range(8):
            j = (k + 1) % 8
            p.face("primary", [(*o[k], 0.332), (*o[j], 0.332), (*i[j], 0.332), (*i[k], 0.332)], shade=1.3)
            p.face("primary", [(*o[j], 0.332), (*o[k], 0.332), (*o[k], 0.318), (*o[j], 0.318)], shade=1.3)
    p.cbox("metal", (-0.19, 0.19), (-0.30, 0.08), (0, 0.022), 0.05, 0.009, 1, 0.8, "d")
    with p.fine():
        for x in (-0.155, 0.155):
            p.cylinder("metal", (x, -0.23), 0.016, (0.02, 0.034), 8, 0, 1.5)
    p.solid((-0.27, -0.35, 0.27, 0.35, 1.05))


@fitting("rack.evidence.2", (2, 0.6, 2.1), "Evidence shelf: sealed boxes with labels and red tape, bags in trays", "habitat")
def _(p):
    for x in (-0.97, 0.97):
        for y in (-0.26, 0.26):
            p.box("metal", (x - 0.025, x + 0.025), (y - 0.025, y + 0.025), (0, 2.08), 0, shade=GRAPHITE * 1.8, skip="d")
    for z in (0.12, 0.62, 1.12, 1.62):
        p.box("metal", (-0.98, 0.98), (-0.28, 0.28), (z, z + 0.035), 0.0, shade=0.75)
        p.box("accent", (-0.98, 0.98), (-0.286, -0.275), (z, z + 0.035), 0, skip="b")
    wide = (0.42, 0.34, 0.50, 0.30)
    for k, z in enumerate((0.157, 0.657, 1.157, 1.657)):
        x = -0.92
        for i in range(5):
            w = wide[(i + 2 * k) % 4]
            if x + w > 0.94:
                break
            h = (0.30, 0.24, 0.33)[(i + k) % 3]
            if (i * 3 + k) % 6 == 5:  # a grey tray with sealed bags
                p.box("metal", (x, x + w), (-0.22, 0.20), (z, z + 0.10), 0.008, shade=0.55)
                with p.pin("paper"):
                    p.box("primary", (x + 0.03, x + w - 0.03), (-0.18, 0.16), (z + 0.08, z + 0.15), 0.02)
            else:
                with p.pin("wood" if (i + k) % 3 else "paper"):
                    p.box("accent" if (i + k) % 3 else "primary", (x, x + w), (-0.23, 0.20), (z, z + h), 0.008, 1, 0.95)
                with p.pin("cargo:red"):
                    p.box("primary", (x + w * 0.44, x + w * 0.56), (-0.234, 0.204), (z + 0.01, z + h + 0.003), 0, skip="db")
                with p.fine(), p.pin("paper"):
                    p.plate("primary", x + 0.03, z + 0.07, x + w * 0.40, z + 0.17, -0.2325, 0)
            x += w + 0.045


def mesh(p, x0, x1, z0, z1):
    """Wire mesh in a frame; far away only the frame and a few wires stay."""
    for z in (z0, z1 - 0.05):
        p.box("secondary", (x0, x1), (-0.025, 0.025), (z, z + 0.05), 0.0, shade=1.5)
    n = max(2, round((x1 - x0) / (0.34 if p.lod else 0.17)))
    for i in range(1, n):
        x = x0 + (x1 - x0) * i / n
        p.tube("metal", [(x, 0, z0 + 0.04), (x, 0, z1 - 0.04)], 0.014 if p.lod else 0.009, 4, caps=False)
    n = max(2, round((z1 - z0) / (0.6 if p.lod else 0.24)))
    for i in range(1, n):
        z = z0 + (z1 - z0) * i / n
        p.tube("metal", [(x0, 0, z), (x1, 0, z)], 0.014 if p.lod else 0.008, 4, caps=False)


@fitting("fence.mesh.2", (2, 0.12, 2.2), "Wire wall of a store; runs along X and joins end to end", "habitat")
def _(p):
    for x in (-0.97, 0.97):
        p.box("secondary", (x - 0.03, x + 0.03), (-0.04, 0.04), (0, 2.2), 0.008, shade=1.4, skip="d")
    p.box("primary", (-0.95, 0.95), (-0.035, 0.035), (0.04, 0.34), 0.01)
    mesh(p, -0.94, 0.94, 0.36, 2.16)
    p.solid((-1, -0.06, 1, 0.06, 2.2))


@fitting("fence.gate.2", (2, 0.2, 2.3), "Gate frame of a wire store: 1.2 m clear, a lock with a lamp. fence.leaf.1 is its leaf", "habitat")
def _(p):
    for x0, x1 in ((-1.0, -0.90), (0.32, 0.42), (0.94, 1.0)):
        p.box("primary" if x0 < 0.9 else "secondary", (x0, x1), (-0.06, 0.06), (0, 2.2), 0.01, skip="d")
    p.box("secondary", (-1, 1), (-0.07, 0.07), (2.18, 2.30), 0.014, 1, 1.4)
    p.box("primary", (0.42, 0.95), (-0.035, 0.035), (0.04, 0.34), 0.01)
    mesh(p, 0.42, 0.95, 0.36, 2.16)
    p.box("secondary", (0.31, 0.43), (-0.10, -0.05), (0.92, 1.24), 0.014, 1, 1.5)
    with p.pin("signal"):
        p.box("emit_a", (0.34, 0.40), (-0.106, -0.098), (1.14, 1.18), 0, skip="b")
    p.solid((-1, -0.07, -0.88, 0.07, 2.3), (0.32, -0.07, 1, 0.07, 2.3))


@fitting("fence.leaf.1", (1.1, 0.1, 2.2), "Leaf of the wire gate; runs along X. Open: turned a quarter, 0.92 m left and 0.60 m in front of the frame", "habitat")
def _(p):
    p.box("primary", (-0.54, 0.54), (-0.03, 0.03), (0.06, 0.34), 0.01)
    mesh(p, -0.54, 0.54, 0.36, 2.12)
    p.solid((-0.55, -0.05, 0.55, 0.05, 2.2))


@fitting("board.case.2", (2, 0.1, 2.0), "Case board: photos, notes and red threads on a dark board", "habitat")
def _(p):
    p.prism("primary", octagon(-1, 0.80, 1, 1.98, 0.05), -0.01, 0.05, "y", 0.014)
    with p.pin("cargo:dark"):
        p.plate("primary", -0.94, 0.86, 0.94, 1.92, -0.012, 0.02, shade=0.8)
    spots = [(-0.70, 1.62), (-0.30, 1.30), (0.10, 1.66), (0.02, 1.08), (0.52, 1.36), (0.74, 1.70), (-0.72, 1.12), (0.70, 1.02)]
    for i, (x, z) in enumerate(spots):
        with p.pin("paper"):
            p.plate("primary", x - 0.12, z - 0.13, x + 0.12, z + 0.13, -0.016, 0)
            if i % 3 != 2:
                p.plate(("trim", "secondary")[i % 2], x - 0.09, z - 0.06, x + 0.09, z + 0.10, -0.018, 0)
        with p.pin("cargo:red"):
            p.plate("primary", x - 0.018, z + 0.105, x + 0.018, z + 0.14, -0.022, 0.01)
    with p.pin("cargo:red"):
        for a, b in ((0, 1), (1, 2), (1, 3), (2, 4), (4, 5), (3, 7), (6, 1)):
            (x0, z0), (x1, z1) = spots[a], spots[b]
            z0, z1 = z0 + 0.12, z1 + 0.12
            k = 0.009 / max(0.01, ((x1 - x0) ** 2 + (z1 - z0) ** 2) ** 0.5)
            dx, dz = -(z1 - z0) * k, (x1 - x0) * k
            if x1 < x0:
                x0, z0, x1, z1, dx, dz = x1, z1, x0, z0, -dx, -dz
            p.flat("primary", [(x0 - dx, z0 - dz), (x1 - dx, z1 - dz), (x1 + dx, z1 + dz), (x0 + dx, z0 + dz)], 0, -0.021)
    lamp(p, (-0.8, 0.8), (-0.06, -0.03), (1.98, 2.0))
    p.light(0, -0.3, 1.8, "cool", 4, 0.2)
    p.solid()


@fitting("board.own.3", (3, 0.2, 2.12), "Empty board under a lamp for the owner's own sign", "habitat")
def _(p):
    p.prism("primary", octagon(-1.5, 1.02, 1.5, 2.02, 0.10), -0.02, 0.05, "y", 0.016)
    with p.pin("cargo:dark"):
        p.plate("primary", -1.40, 1.12, 1.40, 1.92, -0.024, 0.02, shade=0.9)
    for x in (-1.32, 1.32):  # the clamps that will hold a sign
        for z in (1.20, 1.84):
            p.box("metal", (x - 0.04, x + 0.04), (-0.04, -0.02), (z - 0.03, z + 0.03), 0.006)
    p.box("secondary", (-1.2, 1.2), (-0.10, 0.03), (2.06, 2.12), 0.012, 1, 1.4)
    lamp(p, (-1.1, 1.1), (-0.09, -0.04), (2.045, 2.06))
    p.light(0, -0.4, 1.7, "warm", 4, 0.25)
    p.solid()


@fitting("mug.wall.1", (1.2, 0.1, 2.1), "Wall with height lines for photographs of who is brought in", "habitat")
def _(p):
    with p.pin("paper"):
        p.box("primary", (-0.6, 0.6), (0.0, 0.05), (0.30, 2.08), 0.008, skip="b")
        for i in range(8):
            z = 0.60 + i * 0.18
            p.plate("secondary", -0.56 if i % 2 == 0 else -0.30, z, 0.56 if i % 2 == 0 else 0.30, z + 0.025, -0.002, 0)
    p.box("secondary", (-0.62, 0.62), (-0.03, 0.05), (2.06, 2.12), 0.01, 1, 1.4)
    lamp(p, (-0.5, 0.5), (-0.025, 0.0), (2.04, 2.06))
    p.light(0, -0.5, 1.8, "cool", 5, 0.2)
    p.solid()


@fitting("camera.stand", (0.7, 0.7, 1.35), "Camera on three legs with a lamp", "habitat")
def _(p):
    for a in (0.5, 2.6, 4.7):
        p.tube("metal", [(0.30 * cos(a), 0.30 * sin(a), 0.0), (0, 0, 0.92)], 0.014, 5, shade=0.6)
    p.box("secondary", (-0.10, 0.10), (-0.12, 0.14), (0.94, 1.14), 0.016, 2, 1.5)
    with p.at(0, -0.12, 1.04, 0, pi / 2):
        p.lathe("metal", [(0.06, 0), (0.075, 0.10), (0.055, 0.10), (0, 0.06)], (0, 0), 10, shade=0.6)
    lamp(p, (-0.13, 0.13), (-0.07, -0.05), (1.20, 1.30))
    p.box("dark", (-0.15, 0.15), (-0.05, 0.02), (1.18, 1.32), 0.008, shade=1.6)


@fitting("lectern.1", (0.8, 0.6, 1.1), "Lectern for briefings, with a small screen for the speaker at +Y", "habitat")
def _(p):
    p.box("dark", (-0.30, 0.30), (-0.18, 0.20), (0, 0.06), 0, skip="d")
    p.prism("primary", [(-0.20, 0.05), (0.22, 0.05), (0.26, 0.92), (-0.24, 0.80)], -0.32, 0.32, "x", 0.02, 2)
    with p.at(0, 0, 0):
        panel(p, "secondary", -0.26, 0.14, 0.26, 0.70, -0.225, 0.06, 0.02, 0.01, 1.5)
        slashes(p, -0.10, 0.36, 0.12, -0.247)
    with p.pin("wood"):
        p.prism("primary", [(-0.28, 0.98), (0.30, 0.86), (0.30, 0.90), (-0.28, 1.02)], -0.38, 0.38, "x", 0.01)
    p.tube("metal", fillet([(0.24, -0.20, 0.96), (0.24, -0.20, 1.05), (0.22, -0.10, 1.08)], 0.04, steps=2), 0.012, 5)
    p.use(0, 0.65, 180, "staff")


@fitting("rack.duty.2", (2, 0.5, 1.9), "Duty rack: clear shields, helmets and batons for a shift", "habitat")
def _(p):
    p.box("dark", (-0.96, 0.96), (-0.18, 0.22), (0, 0.08), 0, skip="db")
    p.box("metal", (-1, 1), (0.10, 0.24), (0.07, 1.86), 0.012, shade=GRAPHITE * 1.4, skip="b")
    p.box("primary", (-1, 1), (-0.22, 0.24), (0.07, 0.22), 0.016, 2, skip="b")
    p.box("primary", (-1, 1), (-0.16, 0.24), (1.40, 1.46), 0.012, 1, skip="b")
    p.box("secondary", (-1, 1), (-0.05, 0.24), (1.82, 1.90), 0.014, 1, 1.4, skip="b")
    lamp(p, (-0.9, 0.9), (-0.03, -0.005), (1.80, 1.82))
    for i, x in enumerate((-0.70, -0.22, 0.26)):
        with p.at(x, -0.10, 0.22, 0, -0.10):
            o = octagon(-0.20, 0.0, 0.20, 1.04, 0.07)
            p.prism("secondary", o, -0.012, 0.012, "y", 0.004, 1, 1.9)
            p.prism("primary", octagon(-0.15, 0.66, 0.15, 0.92, 0.04), -0.02, -0.008, "y", 0)
            p.prism("accent", octagon(-0.15, 0.30, 0.15, 0.40, 0.02), -0.02, -0.008, "y", 0)
    for i, x in enumerate((-0.72, -0.36, 0.0, 0.36, 0.72)):
        with p.pin("cargo:blue" if i % 2 else "cargo:dark"):
            p.lathe("primary", [(0.115, 1.46), (0.125, 1.56), (0.09, 1.66), (0, 1.69)], (x, 0.03), 8 if p.lod else 14)
        with p.pin("screen"):
            p.box("emit_a", (x - 0.075, x + 0.075), (-0.112, -0.08), (1.51, 1.56), 0.0, shade=0.3)
    for i in range(5):
        x = 0.60 + i * 0.08
        p.cylinder("dark", (x, -0.06), 0.022, (0.24, 0.92), 6, 0, 1.8)
        p.cylinder("accent", (x, -0.06), 0.024, (0.70, 0.76), 6, 0)
    p.box("metal", (0.55, 0.97), (-0.10, 0.12), (0.62, 0.65), 0, shade=0.7)
    p.light(0, -0.4, 1.6, "cool", 4, 0.2)


@fitting("suit.stand.1", (1, 1, 2.1), "A space suit ready to step into, hung in its frame by the pack: helmet with a gold visor, chest unit, hoses; it faces -Y", "habitat")
def _(p):
    # The frame: a heavy foot with a lit edge, two posts, a top bar with the hook, and the feed on its back.
    p.cbox("dark", (-0.44, 0.44), (-0.36, 0.42), (0, 0.10), 0.10, 0.02, 1, 1.4, "d")
    p.cbox("secondary", (-0.38, 0.38), (-0.30, 0.36), (0.10, 0.13), 0.09, 0.012, 1, 1.3, "d")
    p.box("emit_a", (-0.28, 0.28), (-0.368, -0.355), (0.045, 0.075), 0)
    for s in (-1, 1):
        p.box("primary", (s * 0.40 - 0.035, s * 0.40 + 0.035), (0.24, 0.36), (0.12, 2.02), 0.015, 1)
        p.box("accent", (s * 0.40 - 0.038, s * 0.40 + 0.038), (0.236, 0.364), (1.10, 1.18), 0)
    p.box("primary", (-0.435, 0.435), (0.12, 0.36), (1.96, 2.06), 0.025, 2)
    p.box("emit_b", (-0.24, 0.24), (0.14, 0.20), (1.945, 1.962), 0, skip="u")
    p.box("metal", (-0.06, 0.06), (0.14, 0.28), (1.78, 1.97), 0, shade=GRAPHITE * 1.8)
    with p.pin("cargo:white"):
        # Legs with thick joints, boots just clear of the foot plate.
        for s in (-1, 1):
            x = s * 0.135
            p.cbox("primary", (x - 0.105, x + 0.105), (-0.13, 0.10), (0.40, 0.86), 0.035, 0.03, 2)
            p.box("primary", (x - 0.10, x + 0.10), (-0.20, 0.10), (0.16, 0.26), 0.035, 2, 1.1)
            # Upper arms hang a little out, gloves below.
            with p.at(s * 0.30, -0.01, 1.42, 0, 0, -s * 0.12):
                p.cbox("primary", (-0.085, 0.085), (-0.10, 0.09), (-0.52, 0.06), 0.03, 0.03, 2)
        # Body, wider at the shoulders.
        p.prism("primary", [(-0.215, 0.84), (0.215, 0.84), (0.27, 1.30), (0.24, 1.47), (-0.24, 1.47), (-0.27, 1.30)], -0.155, 0.13, "y", 0.045, 2)
    # Helmet: round shell, gold visor, collar.
    with p.pin("cargo:white"):
        p.box("primary", (-0.19, 0.19), (-0.18, 0.16), (1.50, 1.87), 0.085, 3, 1.05)
    with p.pin("cargo:amber"):
        p.box("primary", (-0.145, 0.145), (-0.205, -0.10), (1.56, 1.79), 0.05, 2, 1.15)
        with p.fine():
            p.box("primary", (-0.10, 0.02), (-0.212, -0.20), (1.70, 1.745), 0.012, 1, 1.9)
    p.cbox("metal", (-0.17, 0.17), (-0.16, 0.14), (1.455, 1.515), 0.05, 0.014, 1, 1.1)
    # Paint of the room: shoulders, knees, belt, cuffs and the soles.
    for s in (-1, 1):
        x = s * 0.135
        p.box("primary", (s * 0.29 - 0.10, s * 0.29 + 0.10), (-0.125, 0.115), (1.34, 1.50), 0.04, 2)
        p.box("primary", (x - 0.085, x + 0.085), (-0.165, -0.10), (0.56, 0.70), 0.025, 2)
        p.cbox("dark", (x - 0.115, x + 0.115), (-0.14, 0.11), (0.26, 0.40), 0.035, 0.02, 1, 1.6)
        p.box("dark", (x - 0.108, x + 0.108), (-0.21, 0.108), (0.132, 0.17), 0, shade=1.4)
        with p.at(s * 0.30, -0.01, 1.42, 0, 0, -s * 0.12):
            p.cbox("primary", (-0.094, 0.094), (-0.108, 0.098), (-0.50, -0.42), 0.03, 0.012, 1)
            p.box("dark", (-0.07, 0.07), (-0.09, 0.08), (-0.66, -0.50), 0.03, 2, 1.6)
    p.cbox("primary", (-0.235, 0.235), (-0.168, 0.14), (0.86, 0.95), 0.05, 0.014, 1)
    # The unit on the chest: display, two knobs, and two hoses round to the pack.
    p.box("dark", (-0.13, 0.13), (-0.225, -0.14), (1.08, 1.28), 0.02, 2, 1.5)
    p.box("emit_a", (-0.095, 0.025), (-0.231, -0.222), (1.17, 1.245), 0)
    with p.fine():
        for x, paint in ((0.055, "cargo:red"), (0.10, "cargo:blue")):
            with p.pin(paint):
                p.box("primary", (x - 0.018, x + 0.018), (-0.245, -0.22), (1.20, 1.236), 0.006)
        p.box("metal", (-0.095, 0.095), (-0.234, -0.222), (1.105, 1.135), 0.004, shade=1.2)
    for s, paint in ((-1, "cargo:red"), (1, "cargo:blue")):
        with p.pin(paint):
            p.tube("primary", fillet([(s * 0.10, -0.20, 1.10), (s * 0.20, -0.20, 1.02), (s * 0.265, -0.02, 1.08), (s * 0.22, 0.16, 1.16)], 0.05, steps=2), 0.018, 6)
    # The pack hangs on the hook and drinks from the feed on the post.
    p.box("secondary", (-0.20, 0.20), (0.12, 0.29), (0.98, 1.62), 0.035, 2, 1.4)
    p.box("metal", (-0.05, 0.05), (0.16, 0.26), (1.60, 1.80), 0, shade=1.0)
    p.solid((-0.44, -0.36, 0.44, 0.42, 2.06))
