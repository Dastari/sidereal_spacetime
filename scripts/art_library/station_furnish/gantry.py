"""Gantries: raised walkways that people really walk on, in tiles of one metre.

The game puts a gantry together from its plan (packages/content/src/gantry.ts): strips of grating, an edge with
or without a rail for each open side, a post at each corner, legs or wall brackets, stairs and ladders. So a corner,
a crossing or an end is no piece of its own. Edges and grates have z = 0 at the walking level, an edge lies on the
line of its tile with its outside to -Y. Stairs stand on the floor and go up to +X.
The grating is wide open bars, no texture: it is part of the mesh of the room and costs no draw call
and, in strips of 4 m, about 25 triangles a tile. A hall has a hundred metres of rail and fifty legs: their form
comes from cut corners, not from rounded edges, which nobody sees from the camera of the game."""

from math import atan2, cos, hypot, pi, sin

from forms import GRAPHITE, STEEL, bar_lamp, fitting, octagon, panel, screen, ticks
from plant_hall import block

DEEP, WIDE = 0.26, 0.15  # the beam round the floor
RAIL, KNEE, BAR = 0.97, 0.56, 0.065  # heights of the rail, half its thickness


def bar(p, slot, a, b, half, cut=0.022, shade=1.0, paint=""):
    """A thick bar with cut edges between two points at one y or one x, also at a slope."""
    dx, dy, dz = (v - u for u, v in zip(a, b))
    flat = hypot(dx, dy)
    with p.pin(paint), p.at(a[0], a[1], a[2], atan2(dy, dx) if flat > 1e-6 else 0, 0):
        up = atan2(dz, flat)
        long = hypot(flat, dz)
        c, s = cos(up), sin(up)
        ring = octagon(-half, -half, half, half, 0 if p.lod else cut)
        ends = [[(t * c - v * s, u, t * s + v * c) for u, v in ring] for t in (0, long)]
        n = len(ring)
        p.face(slot, ends[0][::-1], shade=shade)
        p.face(slot, ends[1], shade=shade)
        for i in range(n):
            j = (i + 1) % n
            p.face(slot, [ends[0][i], ends[0][j], ends[1][j], ends[1][i]], shade=shade)


def column(p, slot, x, y, z, cut, **finish):
    """Use square shafts and collars but keep the clipped corners of the wide feet."""
    if p.lod and cut < 0.075:
        p.box(slot, x, y, z, 0, **finish)
    else:
        p.cbox(slot, x, y, z, cut, 0, **finish)


def edge(p, long, rail):
    h = long / 2
    p.slab("primary", (-h, h), (0, WIDE), (-DEEP, 0.0), 0 if p.lod else 0.04, 0)
    p.plate("accent", -h, -DEEP + 0.09, h, -DEEP + 0.15, -0.002, 0)
    if not rail:
        with p.pin("safety"):
            p.plate("primary", -h, -WIDE + 0.02, h, -0.02, 0.003, 0, plane="top")
        return
    # Seen from far above a rail is little more than its colour: a high foot board and a thick rail carry it.
    p.box("primary", (-h, h), (0.02, 0.09), (0, 0.24), 0)
    bar(p, "accent", (-h, 0.07, RAIL), (h, 0.07, RAIL), BAR)
    p.box("primary", (-h, h), (0.02, 0.12), (KNEE - 0.05, KNEE + 0.05), 0, skip="lr")
    n = int(long)
    for i in range(n):
        x = -h + (i + 0.5) * long / n
        p.box("secondary", (x - 0.07, x + 0.07), (0.005, 0.125), (0, RAIL - 0.04), 0, shade=1.5, skip="ud")


for size in (1, 2, 4):
    fitting(f"gantry.edge.{size}", (size, WIDE, 1.3), f"Edge of a gantry with its rail, {size} m", "gantry")(lambda p, n=size: (edge(p, n, True), p.solid()))
    fitting(f"gantry.sill.{size}", (size, WIDE, 0.3), f"Edge of a gantry without a rail, {size} m: here stairs begin", "gantry")(lambda p, n=size: (edge(p, n, False), p.solid()))


@fitting("gantry.post", (0.24, 0.24, 1.35), "Corner post of a gantry", "gantry")
def _(p):
    column(p, "primary", (-0.1, 0.1), (-0.1, 0.1), (-DEEP - 0.02, RAIL + 0.02), 0.035)
    column(p, "accent", (-0.12, 0.12), (-0.12, 0.12), (RAIL - 0.09, RAIL + 0.095), 0.045)
    p.solid()


def grate(p, long):
    h = long / 2
    for i in range(5):
        y = -0.4 + i * 0.2
        if p.lod:
            # Taper each bar to a rib. Allow 11 mm on each side for the lost visible depth.
            p.prism("metal", [(y - 0.066, -0.004), (y + 0.066, -0.004), (y, -0.05)], -h, h, "x", 0, shade=STEEL * 0.62)
            continue
        p.box("metal", (-h, h), (y - 0.055, y + 0.055), (-0.05, -0.004), 0, shade=STEEL * 0.62, skip="lr")
    for i in range(int(long)):
        x = i + 0.5 - h
        if p.lod:
            p.prism("metal", [(x - 0.04, -0.05), (x + 0.04, -0.05), (x, -0.13)], -0.5, 0.5, "y", 0, shade=GRAPHITE * 1.4)
            continue
        p.box("metal", (x - 0.04, x + 0.04), (-0.5, 0.5), (-0.13, -0.05), 0, shade=GRAPHITE * 1.4, skip="fb")
    p.solid()


for size in (1, 2, 4):
    fitting(f"gantry.grate.{size}", (size, 1, 0.13), f"Open grating of a gantry, a strip of {size} m", "gantry")(lambda p, n=size: grate(p, n))


@fitting("gantry.plate", (1, 1, 0.12), "Closed floor of a gantry, one tile", "gantry")
def _(p):
    p.box("metal", (-0.5, 0.5), (-0.5, 0.5), (-0.1, -0.006), 0, shade=GRAPHITE * 1.2, skip="lrfb")
    with p.fine():
        for i in range(5):
            for j in range(5):
                x, y = -0.4 + i * 0.2, -0.4 + j * 0.2
                a = pi / 4 if (i + j) % 2 else -pi / 4
                c, s = cos(a), sin(a)
                q = [(-0.05, -0.012), (0.05, -0.012), (0.05, 0.012), (-0.05, 0.012)]
                p.flat("metal", [(x + u * c - v * s, y + u * s + v * c) for u, v in q], 0, 0, -0.003, "top", shade=STEEL * 0.7)
    p.solid()


# ---- what carries it ---------------------------------------------------------------------------------------------
def leg(p, high):
    top = high - 0.14
    column(p, "secondary", (-0.24, 0.24), (-0.24, 0.24), (0, 0.1), 0.08, shade=1.1, skip="d")
    column(p, "primary", (-0.13, 0.13), (-0.13, 0.13), (0.1, top), 0.045, skip="ud")
    column(p, "accent", (-0.14, 0.14), (-0.14, 0.14), (high * 0.42, high * 0.42 + 0.16), 0.048)
    column(p, "secondary", (-0.2, 0.2), (-0.2, 0.2), (top - 0.16, top), 0.06, shade=1.3)
    k = min(0.7, high * 0.36)
    for s in (-1, 1):
        bar(p, "secondary", (s * 0.1, 0, top - k), (s * k, 0, top - 0.04), 0.055, 0.018, 1.4)
    p.solid((-0.18, -0.18, 0.18, 0.18, top))


fitting("gantry.leg.30", (1.4, 0.48, 2.86), "Leg of a gantry one storey up", "gantry")(lambda p: leg(p, 3.0))
fitting("gantry.leg.15", (1.1, 0.48, 1.36), "Leg of a gantry at half height", "gantry")(lambda p: leg(p, 1.5))


def bracket(p, out):
    """Under the floor, from the wall at y = 0 to -Y. z = 0 is the walking level."""
    p.box("secondary", (-0.18, 0.18), (-0.1, 0), (-1.25, -0.14), 0.02, shade=1.2)
    p.box("primary", (-0.09, 0.09), (-out + 0.1, -0.1), (-0.32, -0.14), 0.016)
    bar(p, "primary", (0, -0.08, -1.1), (0, -out + 0.35, -0.28), 0.075, 0.022)
    p.box("accent", (-0.1, 0.1), (-out + 0.05, -out + 0.2), (-0.34, -0.13), 0.014)
    p.solid()


fitting("gantry.bracket.1", (0.4, 1, 1.25), "Wall bracket below a gantry of 1 m", "gantry")(lambda p: bracket(p, 1.0))
fitting("gantry.bracket.2", (0.4, 2, 1.25), "Wall bracket below a gantry of 2 m", "gantry")(lambda p: bracket(p, 2.0))


# ---- ways up -----------------------------------------------------------------------------------------------------
def stair(p, run, wide, high):
    """From the floor at -X up to `high` at +X."""
    x0, x1, w = -run / 2, run / 2, wide / 2
    n = round(high / 0.2)
    slope = high / run
    for s in (-1, 1):
        y = s * (w - 0.075)
        # A thick cheek with a flat foot and a flat head.
        d = 0.3 * hypot(1, slope)
        side = [(x0, 0), (x0 + d / slope * 0.8, 0), (x1, high - d * 0.8), (x1, high), (x1 - 0.06, high), (x0, 0.13)]
        p.prism("primary", side, y - 0.07, y + 0.07, "y", 0.012)
        bar(p, "accent", (x0 + 0.08, y, RAIL), (x1, y, high + RAIL - 0.08 * slope), BAR)
        bar(p, "primary", (x0 + 0.08, y, KNEE), (x1, y, high + KNEE - 0.08 * slope), 0.05, 0.016)
        m = max(2, round(run * 1.05))
        for i in range(m):
            t = (0.08 + (run - 0.14) * i / (m - 1)) if m > 1 else 0.08
            z = t * slope
            p.box("secondary", (x0 + t - 0.06, x0 + t + 0.06), (y - 0.055, y + 0.055), (max(0, z - 0.02), z + RAIL - 0.08 * slope - 0.02), 0.012, shade=1.5)
    step = run / n
    for i in range(n - 1):
        x, z = x0 + (i + 0.5) * step, (i + 1) * high / n
        deep = max(step * 0.86, 0.2)
        p.box("metal", (x - deep / 2, x + deep / 2), (-w + 0.145, w - 0.145), (z - 0.055, z), 0.008, shade=STEEL * 0.72)
        with p.pin("safety"):
            p.box("primary", (x - deep / 2 - 0.004, x - deep / 2 + 0.05), (-w + 0.15, w - 0.15), (z - 0.05, z + 0.004), 0, skip="d")
    p.solid()


fitting("gantry.stair.30", (4, 2, 4.1), "Stairs of a gantry, 3 m up over 4 m", "gantry")(lambda p: stair(p, 4, 2, 3))
fitting("gantry.stair.15", (2, 2, 2.6), "Stairs of a gantry, 1.5 m up over 2 m", "gantry")(lambda p: stair(p, 2, 2, 1.5))
fitting("gantry.steep.30", (2, 1, 4.1), "Steep stairs of a gantry, 3 m up over 2 m", "gantry")(lambda p: stair(p, 2, 1, 3))
fitting("gantry.steep.15", (1, 1, 2.6), "Steep stairs of a gantry, 1.5 m up over 1 m", "gantry")(lambda p: stair(p, 1, 1, 1.5))


@fitting("gantry.ladder.30", (1, 1, 4.1), "Caged ladder of a gantry, 3 m", "gantry")
def _(p):
    x = 0.4
    for y in (-0.3, 0.3):
        p.box("primary", (x - 0.055, x + 0.055), (y - 0.055, y + 0.055), (0, 4.0), 0.016)
        p.box("secondary", (x - 0.12, x + 0.1), (y - 0.12, y + 0.12), (0, 0.07), 0.012, shade=1.2)
    for i in range(9):
        z = 0.32 + i * 0.32
        with p.pin("safety"):
            p.box("primary", (x - 0.035, x + 0.035), (-0.25, 0.25), (z - 0.03, z + 0.03), 0)
    # Round the back of whoever climbs; its front looks to the stairs' foot.
    ring = [(x, -0.38), (0.05, -0.42), (-0.3, -0.26), (-0.42, 0.0), (-0.3, 0.26), (0.05, 0.42), (x, 0.38)]
    for z in (1.75, 2.6, 3.45):
        for a, b in zip(ring, ring[1:]):
            bar(p, "primary", (*a, z), (*b, z), 0.05, 0.016)
    for a in ring[2:5]:
        p.box("accent", (a[0] - 0.04, a[0] + 0.04), (a[1] - 0.04, a[1] + 0.04), (1.75, 3.45), 0)
    p.solid()


# ---- control cabin -----------------------------------------------------------------------------------------------
@fitting("gantry.cabin", (3.26, 3.26, 2.22), "Control cabin of a crane on a gantry: glass on four sides, open to the front", "gantry")
def _(p):
    """Stands on the tiles of a gantry; z = 0 is the walking level. The way in is the middle metre of the front."""
    h, t = 1.44, 0.14
    for sx in (-1, 1):
        for sy in (-1, 1):
            p.cbox("primary", (sx * h - 0.13, sx * h + 0.13), (sy * h - 0.13, sy * h + 0.13), (-DEEP, 2.2), 0.05, 0.016)
    for turn in (pi / 2, pi, -pi / 2):
        with p.at(0, 0, 0, turn):
            p.box("primary", (-h + 0.13, h - 0.13), (-h - t / 2, -h + t / 2), (-DEEP, 0.72), 0.016)
            panel(p, "secondary", -1.1, 0.12, 1.1, 0.58, -h - t / 2, 0.08, 0.02, shade=1.4)
            p.plate("accent", -1.3, 0.62, 1.3, 0.69, -h - t / 2 - 0.002, 0)
            p.plate("glass", -1.31, 0.72, 1.31, 1.98, -h, 0)
    for s in (-1, 1):
        a, b = sorted((s * 0.5, s * (h - 0.13)))
        p.box("primary", (a, b), (-h - t / 2, -h + t / 2), (-DEEP, 0.72), 0.016)
        p.plate("glass", a, 0.72, b, 1.98, -h, 0)
        p.box("secondary", (s * 0.5 - 0.05, s * 0.5 + 0.05), (-h - 0.05, -h + 0.05), (0, 2.0), 0.012, shade=1.4)
    # A ring instead of a roof: one looks in from above.
    for turn in (0, pi / 2, pi, -pi / 2):
        with p.at(0, 0, 0, turn):
            p.slab("primary", (-1.57, 1.57), (-h - 0.13, -h + 0.13), (1.98, 2.22), 0.05, 0.016)
            bar_lamp(p, -0.9, 0.9, 2.1, -h - 0.13, 0.06)
    for y in (-0.5, 0.5):
        p.box("secondary", (-1.32, 1.32), (y - 0.06, y + 0.06), (2.02, 2.16), 0.012, shade=1.3)
    # The desk at the back, with a view over the hall.
    with p.at(0, 0.98, 0):
        p.prism("secondary", [(-0.3, 0), (0.3, 0), (0.3, 0.95), (0.1, 0.95), (-0.3, 0.66)], -1.1, 1.1, "x", 0.02, shade=1.3)
        for i, kind in enumerate(("map", "chart", "list")):
            with p.at(-0.7 + i * 0.7, 0.0, 0.812, 0, 0):
                p.box("dark", (-0.3, 0.3), (-0.02, 0.05), (0.06, 0.5), 0.012)
                screen(p, -0.26, 0.1, 0.52, 0.36, -0.024, kind)
        with p.pin("safety"):
            for x in (-0.95, 0.95):
                p.box("primary", (x - 0.03, x + 0.03), (-0.16, -0.1), (0.72, 0.98), 0.008)
    p.lathe("dark", [(0.22, 0.0), (0.22, 0.05), (0.05, 0.08), (0.05, 0.3), (0.24, 0.32), (0.25, 0.42), (0, 0.44)], (0, 0.2), 14)
    p.box("secondary", (-0.24, 0.24), (-0.1, -0.02), (0.4, 0.86), 0.03, shade=1.2)
    p.light(0, 0, 1.9, "emit_b", 12, 0.4)
    p.solid()
