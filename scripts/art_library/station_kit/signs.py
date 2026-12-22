"""Wayfinding, neon and the map kiosk. Signs are painted by a fixed table, never by the faction:
primary = paper white, secondary = sign black, accent and emit_a = the area colour, emit_b = lit white,
dark = ink. Frames that hold them are ordinary faction pieces."""

import json
from math import cos, pi, sin
from pathlib import Path

from mesh import fillet
from neon import NEON, STROKES
from structure import STEEL, armour, octagon, piece

ARROW = [(0, 0.38), (0.5, 0.38), (0.5, 0.12), (1.0, 0.5), (0.5, 0.88), (0.5, 0.62), (0, 0.62)]


def arrow(p, slot, x, y, z, size, turn=0, plane="front"):
    """turn counts quarter turns anticlockwise from 'right'."""
    out = []
    for a, b in ARROW:
        a, b = a - 0.5, b - 0.5
        for _ in range(turn % 4):
            a, b = -b, a
        out.append(((a + 0.5) * size, (b + 0.5) * size))
    p.flat(slot, out, x, y, z, plane)


# ---- hanging sign ------------------------------------------------------------------------------
BOARD = (3.6, 1.56)


@piece("sign.hanging.frame", (4, 0, 2), "Hanging sign housing with a thin edge light; tilted to the camera when placed", ("light",))
def _(p):
    w, h = BOARD
    p.prism("secondary", octagon(0, 0, w, h, 0.16), -0.08, 0.08, "y", 0.035, 2)
    for s in (0, 1):
        with p.at(w if s else 0, 0, 0, pi if s else 0):
            p.prism("emit_a", octagon(0.05, 0.05, w - 0.05, h - 0.05, 0.13), -0.0835, -0.078, "y", 0, skip_ends="1")
            p.prism("dark", octagon(0.072, 0.072, w - 0.072, h - 0.072, 0.12), -0.087, -0.082, "y", 0, skip_ends="1")
    for x in (0.9, w - 0.9):
        p.box("metal", (x - 0.05, x + 0.05), (-0.05, 0.05), (h - 0.02, h + 0.10), 0.015, shade=STEEL)


@piece("frame.sign.4", (4, 1, 4), "Slim free-standing frame that carries a hanging sign beside the walkway", ("light",))
def _(p):
    for x in (0.0, 3.6):
        p.box("metal", (x - 0.16, x + 0.16), (-0.20, 0.20), (0, 0.30), 0.04, 2, skip="d", shade=STEEL * 0.72)
        p.box("secondary", (x - 0.09, x + 0.09), (-0.10, 0.10), (0.26, 4.02), 0.035, 2, skip="d")
        p.box("emit_b", (x - 0.03, x + 0.03), (-0.118, -0.095), (0.75, 1.45), 0.008, skip="b")
        p.box("accent", (x - 0.095, x + 0.095), (-0.105, 0.105), (1.62, 1.74), 0.01)
        p.light(x, -0.4, 1.1, "emit_b", 6, 0.2)
    p.box("secondary", (-0.09, 3.69), (-0.10, 0.10), (3.92, 4.10), 0.035, 2)
    p.socket("sign.pivot", 1.8, -0.15, 3.12, [3.4, 1.56], 0.26)


def sign_row(letter, word, code, turn):
    def fn(p):
        arrow(p, "primary", 0.0, -0.090, 0.05, 0.28, turn)
        p.plate("emit_a", 0.42, 0.0, 0.80, 0.38, -0.090, 0.05, steps=2)
        p.text("dark", letter, 0.61, -0.093, 0.075, 0.24, "center")
        p.text("emit_b", word, 0.95, -0.090, 0.075, 0.235)
        p.text("emit_a", code, 3.16, -0.090, 0.075, 0.235, "right")

    return fn


for letter, word, code, turn in (("0", "Atrium", "0", 0), ("S", "Ships", "S1", 0), ("F", "Freight", "F1", 2)):
    piece(f"sign.row.{word.lower()}", (4, 0, 1), "Hanging sign row: arrow, area letter, place, code")(sign_row(letter, word, code, turn))


# ---- blade, door plate, badges -----------------------------------------------------------------
@piece("sign.blade", (1, 1, 1), "Wedge blade sign on a column: two lit faces, read from both ends of the street")
def _(p):
    # Apex points into the street; the two faces look half left and half right.
    a, d = 0.44, 0.50
    p.prism("secondary", [(-a, 0), (0, -d), (a, 0)], 0, 0.96, "z", 0.04, 2)
    p.box("metal", (-0.07, 0.07), (-0.02, 0.26), (0.36, 0.60), 0.02)
    for s in (-1, 1):
        with p.at(0.22 * s, -0.25, 0, s * 0.849):
            p.socket("sign.blade." + ("left" if s < 0 else "right"), 0, -0.012, 0.48, [0.54, 0.78])


def blade_face(code):
    def fn(p):
        for s in (-1, 1):
            with p.at(0.22 * s, -0.25, 0, s * 0.849):
                p.plate("emit_a", -0.27, 0.09, 0.27, 0.87, -0.012, 0.05, steps=3)
                p.text("dark", code, 0, -0.016, 0.42, 0.30, "center")
                p.box("dark", (-0.17, 0.17), (-0.017, -0.012), (0.25, 0.29), 0, skip="b")

    return fn


piece("sign.blade.face", (1, 1, 1), "Printed faces for the blade sign: shop code")(blade_face("M1"))


@piece("sign.door.frame", (2, 0, 1), "Header plate housing over a double door")
def _(p):
    p.box("metal", (0, 1.56), (-0.05, 0.02), (0, 0.56), 0.03, 2, skip="b")
    p.socket("sign.plate", 0.78, -0.053, 0.28, [1.5, 0.5])


@piece("sign.door.face", (2, 0, 1), "Door plate print: deck, area, room and name")
def _(p):
    p.plate("primary", 0.03, 0.03, 1.53, 0.53, -0.053, 0.03)
    p.plate("accent", 0.03, 0.03, 0.62, 0.53, -0.056, 0.03)
    p.text("dark", "2-M2", 0.325, -0.06, 0.19, 0.185, "center")
    p.text("dark", "STORES", 0.70, -0.057, 0.30, 0.16)


@piece("sign.pill", (1, 0, 1), "Door state pill")
def _(p):
    p.plate("emit_a", 0, 0, 0.52, 0.165, -0.057, 0.08, steps=4)
    p.text("dark", "OPEN", 0.26, -0.06, 0.035, 0.095, "center")


# ---- floor print -------------------------------------------------------------------------------
# Route lines: solid, 24 cm, on the cell edge so that two routes run side by side in one lane.
Z = 0.007
R = 0.12
K = R * (2 ** 0.5 - 1)


def route(name, size, note, *outlines):
    def fn(p):
        for q in outlines:
            p.flat("accent", q, 0, 0, Z, "top")

    piece(name, size, note)(fn)


for n in (1, 2, 4):
    route(f"route.line.{n}", (n, 1, 0), "Route line in the colour of the place it leads to", [(0, -R), (n, -R), (n, R), (0, R)])
D = R * 0.7071
# A bend turns within one cell: half a cell straight, then half a cell of diagonal.
BEND = [(0, -R), (0.5 + K, -R), (1 + D, 0.5 - D), (1 - D, 0.5 + D), (0.5 - K, R), (0, R)]
route("route.bend.l", (1, 1, 0), "Route line turning 45 degrees left", BEND)
route("route.bend.r", (1, 1, 0), "Route line turning 45 degrees right", [(x, -y) for x, y in BEND])
route("route.diagonal.1", (1, 1, 0), "Route line at 45 degrees, one cell", [(R * 0.7071, -R * 0.7071), (1 + R * 0.7071, 1 - R * 0.7071), (1 - R * 0.7071, 1 + R * 0.7071), (-R * 0.7071, R * 0.7071)])
route("route.end", (1, 1, 0), "Route line end: arrow head at the door", [(0, -R), (0.30, -R), (0.30, -0.36), (0.80, 0.0), (0.30, 0.36), (0.30, R), (0, R)])


def route_name(word, turn):
    """Arrow, name and slashes beside a split; read from the south."""

    def fn(p):
        big = 0.66
        if turn == 2:
            arrow(p, "primary", 0.0, 0.42, Z, 0.80, 2, "top")
            w = p.text("primary", word, 1.02, 0.50, Z, big, "left", "top", 0.92)
            x = 1.02
        else:
            w = p.text("primary", word, 0.0, 0.50, Z, big, "left", "top", 0.92)
            arrow(p, "primary", w + 0.22, 0.42, Z, 0.80, turn, "top")
            x = 0.0
        for i in range(4):
            a = x + i * 0.40
            p.flat("accent", [(a, 0.06), (a + 0.24, 0.06), (a + 0.50, 0.34), (a + 0.26, 0.34)], 0, 0, Z, "top")

    return fn


piece("floor.name.freight", (5, 1, 0), "Route name print: arrow, name and slashes in the route colour")(route_name("FREIGHT", 2))
piece("floor.name.ships", (4, 1, 0), "Route name print: name, arrow and slashes in the route colour")(route_name("SHIPS", 0))


def stencil(p, slot, string, x, y, z, cap, align="left", plane="top", shade=1.0, base=None, cuts=()):
    """Paint through a plate: glyphs broken by thin bridges. `cuts` are x offsets from the text origin."""
    w = p.text(slot, string, x, y, z, cap, align, plane, shade, resolution=3)
    left = x - (w / 2 if align == "center" else 0)
    for c in cuts:
        q = [(left + w * c - cap * 0.028, 0), (left + w * c + cap * 0.028, 0), (left + w * c + cap * 0.028, cap), (left + w * c - cap * 0.028, cap)]
        if plane == "top":
            p.flat(base, [(a, y + b) for a, b in q], 0, 0, z + 0.0015, "top", GROUND)
        else:
            p.flat(base, [(a, z + b) for a, b in q], 0, y - 0.0015, 0, "front")
    return w


GROUND = 0.46 * 0.42


@piece("floor.code.m1", (4, 4, 0), "Big pale stencil on the dark plate field: room code and name, read from the south")
def _(p):
    stencil(p, "primary", "M1", 2.0, 1.72, Z, 1.95, "center", "top", 0.92, "metal", (0.255, 0.80))
    p.text("primary", "MARKET ROW", 2.0, 0.98, Z, 0.52, "center", "top", 0.92)
    for i in range(4):
        x = 0.38 + i * 0.40
        p.flat("accent", [(x, 0.48), (x + 0.24, 0.48), (x + 0.50, 0.76), (x + 0.26, 0.76)], 0, 0, Z, "top")
    p.text("primary", "DECK 2", 3.62, 0.49, Z, 0.26, "right", "top", 0.62)


# ---- wall print --------------------------------------------------------------------------------
def slashes(p, x, z, h, n=2, y=-0.128):
    for i in range(n):
        a = x + i * h * 0.95
        p.flat("accent", [(a, z), (a + h * 0.55, z), (a + h * 1.05, z + h), (a + h * 0.5, z + h)], 0, y, 0)


def slashes_top(p, x, y, h, n, z):
    for i in range(n):
        a = x + i * h * 0.62
        p.flat("accent", [(a, y), (a + h * 0.36, y), (a + h * 0.80, y + h), (a + h * 0.44, y + h)], 0, 0, z, "top")


@piece("print.station", (4, 0, 1), "Wall stencil: station name; the faction badge goes to its left")
def _(p):
    p.text("dark", "KEYSTONE", 0, -0.128, 0.40, 0.36)
    p.text("dark", "STATION", 0, -0.128, 0.07, 0.24, shade=1.0)
    slashes(p, 1.25, 0.07, 0.24, 3)


@piece("print.weapons", (6, 0, 1), "Wall stencil over the gun wall: code, name and slashes")
def _(p):
    p.text("dark", "M1", 0, -0.128, 0.02, 0.56)
    p.text("dark", "WEAPONS", 0.92, -0.128, 0.02, 0.34)
    p.text("dark", "AUTHORISED STATION DEALER", 0.93, -0.128, 0.45, 0.115)
    slashes(p, 4.3, 0.04, 0.50, 2)


@piece("print.header", (4, 0, 1), "Small second line for a shop header")
def _(p):
    p.text("emit_b", "WEAPONS + AMMO", 0, -0.004, 0, 0.115, shade=0.75)
    p.text("emit_a", "2-M1", 1.62, -0.004, 0, 0.115)


# ---- neon --------------------------------------------------------------------------------------
TUBE = 0.034


def neon(p, strokes, size, r=TUBE):
    for pts, closed in strokes:
        path = [(x * size, 0, z * size) for x, z in pts]
        p.tube("emit_a", fillet(path, 0.10 * size / 0.6, bool(closed), 3), r, 6, bool(closed))
    # Two stand-offs hold the glass clear of the box behind it.
    for pts, _ in strokes[:1]:
        for x, z in (pts[0], pts[len(pts) // 2]):
            p.box("metal", (x * size - 0.018, x * size + 0.018), (0.02, 0.10), (z * size - 0.018, z * size + 0.018), 0, skip="b")


for ch, (width, strokes) in STROKES.items():

    def _neon(p, strokes=strokes, width=width):
        neon(p, strokes, NEON)
        p.light(width * NEON / 2, -0.25, NEON / 2, "emit_a", 5, 0.2)

    piece(f"neon.{ch.lower()}", (1, 0, 1), "Neon letter: bent glass tube on stand-offs", ("light",))(_neon)


def circle(cx, cz, r, a0=0.0, a1=2 * pi, n=16):
    full = abs(a1 - a0 - 2 * pi) < 1e-6
    return [(cx + r * cos(a0 + (a1 - a0) * i / n), cz + r * sin(a0 + (a1 - a0) * i / n)) for i in range(n if full else n + 1)]


@piece("neon.shape.sight", (1, 0, 1), "Neon gun sight", ("light",))
def _(p):
    p.tube("emit_a", [(x, 0, z) for x, z in circle(0.33, 0.33, 0.24)], 0.026, 6, True)
    for a in range(4):
        c, s = cos(a * pi / 2), sin(a * pi / 2)
        p.tube("emit_a", [(0.33 + c * 0.13, 0, 0.33 + s * 0.13), (0.33 + c * 0.35, 0, 0.33 + s * 0.35)], 0.022, 6)
    p.light(0.33, -0.2, 0.33, "emit_a", 4, 0.2)


@piece("neon.shape.bowl", (2, 0, 2), "Neon noodle bowl with chopsticks and steam", ("light",))
def _(p):
    bowl = [(0.05, 0.60), (1.15, 0.60)] + circle(0.6, 0.60, 0.52, 0, -pi, 12)[1:-1]
    p.tube("emit_a", [(x, 0, z) for x, z in bowl], 0.032, 6, True)
    p.tube("emit_a", [(0.38, 0, 0.06), (0.82, 0, 0.06)], 0.032, 6)
    for x in (0.0, 0.16):
        p.tube("emit_b", [(0.62 + x * 0.6, 0, 0.66), (1.12 + x, 0, 1.18)], 0.02, 6)
    for x in (0.24, 0.44):
        p.tube("emit_b", fillet([(x, 0, 0.72), (x + 0.1, 0, 0.84), (x - 0.02, 0, 0.98), (x + 0.08, 0, 1.12)], 0.08), 0.02, 6)
    p.light(0.6, -0.3, 0.6, "emit_a", 9, 0.25)


@piece("neon.shape.cup", (1, 0, 1), "Neon cup", ("light",))
def _(p):
    p.tube("emit_a", fillet([(0.02, 0, 0.44), (0.08, 0, 0.02), (0.40, 0, 0.02), (0.46, 0, 0.44)], 0.07, True), 0.026, 6, True)
    p.tube("emit_a", fillet([(0.45, 0, 0.36), (0.62, 0, 0.34), (0.58, 0, 0.12), (0.42, 0, 0.12)], 0.07), 0.022, 6)
    for x in (0.17, 0.31):
        p.tube("emit_b", fillet([(x, 0, 0.5), (x + 0.05, 0, 0.56), (x, 0, 0.63), (x + 0.04, 0, 0.69)], 0.04), 0.016, 6)
    p.light(0.25, -0.2, 0.3, "emit_a", 4, 0.2)


# ---- map kiosk ---------------------------------------------------------------------------------
ROOMS = json.loads((Path(__file__).parent / "map_deck2.json").read_text())
SCALE = 1.62 / 220


@piece("kiosk.map", (2, 1, 2), "Map kiosk: leaning screen on a solid foot", ("light",))
def _(p):
    p.box("metal", (0.35, 1.65), (-0.42, 0.30), (0, 0.10), 0.03, 2, skip="d", shade=0.7)
    p.prism("primary", [(-0.22, 0.08), (0.22, 0.08), (0.20, 1.10), (-0.02, 1.10)], 0.70, 1.30, "x", 0.05, 2)
    p.box("accent", (0.69, 1.31), (-0.235, -0.1), (0.26, 0.38), 0.01)
    with p.at(1, -0.02, 1.52, 0, -0.38):
        p.box("primary", (-0.98, 0.98), (-0.06, 0.10), (-0.66, 0.66), 0.07, 2)
        p.plate("dark", -0.90, -0.58, 0.90, 0.58, -0.063, 0.06)
        p.socket("screen", 0, -0.066, 0, [1.8, 1.1], 0.38)
        p.box("emit_a", (-0.90, 0.90), (-0.075, -0.06), (0.555, 0.58), 0, skip="b")
        p.box("emit_a", (-0.90, 0.90), (-0.075, -0.06), (-0.58, -0.555), 0, skip="b")
    p.light(1, -0.7, 1.7, "emit_a", 5, 0.4)


def map_layer(area):
    def fn(p):
        with p.at(1, -0.02, 1.52, 0, -0.38):
            for a, x0, y0, x1, y1 in ROOMS:
                if a != area:
                    continue
                q = [(x - 110) * SCALE for x in (x0, x1)] + [(y - 69) * SCALE for y in (y0, y1)]
                g = 0.006
                p.plate("emit_a", q[0] + g, q[2] + g, q[1] - g, q[3] - g, -0.066, 0.0, shade=0.55)
            if area == "0":
                dot = circle((112 - 110) * SCALE, (80 - 69) * SCALE, 0.035, n=12)
                p.flat("emit_b", dot, 0, -0.070, 0)

    return fn


for a in sorted({r[0] for r in ROOMS}):
    piece(f"kiosk.map.{a.lower()}", (2, 1, 2), "Map print, one layer per area colour")(map_layer(a))


@piece("sign.info", (1, 0, 1), "Round i that tops the map kiosk")
def _(p):
    p.prism("emit_a", circle(0, 0, 0.21, n=20), -0.03, 0.03, "y", 0.01)
    p.box("dark", (-0.035, 0.035), (-0.035, -0.03), (-0.12, 0.03), 0, skip="b")
    p.box("dark", (-0.035, 0.035), (-0.035, -0.03), (0.07, 0.135), 0, skip="b")


# ---- faction badge -----------------------------------------------------------------------------
EMBLEMS = json.loads((Path(__file__).parent / "emblems.json").read_text())


def badge(ops):
    """The ship emblems (packages/render/src/prefab-ship/decal-art.ts) on a pale disc, 1 m across."""

    def fn(p):
        p.prism("primary", circle(0, 0, 0.5, n=32), -0.02, 0, "y", 0.008, 1, skip_ends="1")
        p.prism("dark", circle(0, 0, 0.455, n=32), -0.022, -0.019, "y", 0, skip_ends="1")
        p.prism("primary", circle(0, 0, 0.435, n=32), -0.024, -0.021, "y", 0, skip_ends="1")
        y = -0.026
        for o in ops:
            slot = "primary" if o["cut"] else "dark"
            for path in o["paths"]:
                pts = [((a - 128) / 256 * 0.86, (128 - b) / 256 * 0.86) for a, b in path]
                if pts[0] == pts[-1]:
                    pts = pts[:-1]
                if o["op"] == "fill":
                    p.flat(slot, pts, 0, y, 0)
                    continue
                h, n = o["width"] / 256 * 0.86 / 2, len(pts)
                loop = len(path) != n
                for i in range(n if loop else n - 1):
                    (ax, az), (bx, bz) = pts[i], pts[(i + 1) % n]
                    d = ((bx - ax) ** 2 + (bz - az) ** 2) ** 0.5 or 1
                    ux, uz = (bx - ax) / d * h * 0.35, (bz - az) / d * h * 0.35
                    nx, nz = -(bz - az) / d * h, (bx - ax) / d * h
                    p.flat(slot, [(ax + nx - ux, az + nz - uz), (bx + nx + ux, bz + nz + uz), (bx - nx + ux, bz - nz + uz), (ax - nx - ux, az - nz - uz)], 0, y, 0)
            y -= 0.0015

    return fn


for name, ops in EMBLEMS.items():
    piece(f"badge.{name}", (1, 0, 1), "Faction badge, 1 m disc")(badge(ops))
