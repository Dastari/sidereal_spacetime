"""Shield pylons and their two feet: a frame on whole roof tiles, or a platform that stands off the hull on an arm.
The same platform, larger, for the guns of a station.

`rim` and `arm` take their size, so guns and pylons share one look. A platform lies in the XY plane round the
origin with its arm towards +Y; `top` is the height of its deck."""

from math import pi

from hull import PALE
from mathutils import Matrix
from structure import GRAPHITE, STEEL, piece

CUT = 0.42  # of the half width: how much the corners lose
ARM_STEP = 1.8  # between two collars of an arm


def cut_square(r, cut=CUT):
    """A square of half width r with cut corners."""
    c = r * (1 - cut)
    return [(r, -c), (r, c), (c, r), (-c, r), (-r, c), (-r, -c), (-c, -r), (c, -r)]


def rim(p, r, top=0.0, lamps=True, hashes=True, plates=True):
    """An octagon of half width `r`: dark hull below, graphite deck, eight pale armour blocks round the edge."""
    k = min(1.0, 0.42 + r / 13.6)  # the section grows with the platform, but less
    side, diagonal = r * (1 - CUT), r * (2 - CUT) / 2**0.5
    p.prism("secondary", cut_square(r - 0.45 * k), top - 2.3 * k, top - 0.5 * k, "z", 0.12 * k, 1)
    p.prism("secondary", cut_square(r - 1.6 * k), top - 3.0 * k, top - 2.2 * k, "z", 0.10 * k, 1)
    p.prism("metal", cut_square(r - 0.35 * k), top - 0.55 * k, top - 0.12, "z", 0.02, 1, GRAPHITE)
    if plates and not p.lod:
        n = int((r - 1.0) / 0.95)
        for i in range(-n, n + 1):
            for j in range(-n, n + 1):
                x, y = i * 1.9, j * 1.9
                if abs(x) + abs(y) > r * 1.02 or max(abs(x), abs(y)) + 0.92 > r - 1.1 * k + 0.3:
                    continue
                shade = GRAPHITE * (1.15 if (i + 2 * j) % 3 else 0.92)
                p.box("metal", (x - 0.92, x + 0.92), (y - 0.92, y + 0.92), (top - 0.14, top), 0.03, skip="d", shade=shade)

    def block(d, half, out):
        q = [(-1.15, -0.30), (-0.95, 0.24), (-0.18, 0.24), (out, -0.10), (out, -1.10), (-0.20, -1.42), (-0.6, -1.42)]
        p.prism("primary", [(-d - y * k, top + z * k) for y, z in q], -half + 0.12 * k, half - 0.12 * k, "x", 0.09 * k, 1, 0.95)

    for turn in range(4):
        with p.at(turn=turn * pi / 2):
            block(r, side, 0.12)
            if hashes and turn % 2:
                for s in (-1, 1):
                    for j in range(3):
                        a = s * side * 0.5 + (j - 1) * 0.55 * k
                        quad = [(a - 0.28 * k, -r + 0.28 * k), (a + 0.02 * k, -r + 0.28 * k), (a + 0.28 * k, -r + 0.86 * k), (a - 0.02 * k, -r + 0.86 * k)]
                        p.flat("accent", quad, 0, 0, top + 0.247 * k, "top")
            if lamps:
                w, z = 0.55 * k + 0.1, top - 0.62 * k
                p.box("dark", (-w - 0.07, w + 0.07), (-r - 0.12 * k - 0.05, -r), (z - 0.17 * k, z + 0.17 * k), 0.02, skip="b")
                p.box("emit_a", (-w, w), (-r - 0.12 * k - 0.075, -r), (z - 0.10 * k, z + 0.10 * k), 0, skip="b")
        with p.at(turn=turn * pi / 2 + pi / 4):
            block(diagonal, (r - side) / 2**0.5, 0.10)
    return k


def arm(p, length, k, top=0.0):
    """`length` metres along +Y with one dark collar in the middle; stretch it to fit."""
    pale = [(-1.7, -0.25), (-1.35, 0.12), (1.35, 0.12), (1.7, -0.25), (1.7, -1.35), (1.35, -1.7), (-1.35, -1.7), (-1.7, -1.35)]
    collar = [(-1.88, -0.2), (-1.45, 0.24), (1.45, 0.24), (1.88, -0.2), (1.88, -1.42), (1.45, -1.86), (-1.45, -1.86), (-1.88, -1.42)]
    scale = lambda q: [(x * k, top + z * k) for x, z in q]
    p.prism("primary", scale(pale), 0, length, "y", 0, 1, PALE)
    p.prism("secondary", scale(collar), length / 2 - 0.24 * k, length / 2 + 0.24 * k, "y", 0.05 * k, 1)
    if not p.lod:
        p.prism("secondary", scale([(-1.3, -1.6), (1.3, -1.6), (1.0, -2.6), (-1.0, -2.6)]), 0, length, "y", 0, 1)


PYLON_R = 3.2
PYLON_K = min(1.0, 0.42 + PYLON_R / 13.6)
FIN = [(0.72, 0.02), (1.72, 0.02), (1.72, 0.42), (1.18, 1.15), (0.98, 3.10), (1.22, 3.72), (1.22, 4.02), (0.62, 4.02), (0.62, 0.6)]


def pylon(p):
    """Four armour fins round three glowing coils, on a deck at 0: 5.7 m high, 3.8 m wide."""
    p.prism("secondary", cut_square(1.9), -0.14, 0.34, "z", 0.08, 1, skip_ends="0")
    # The core: dark, with three coils that glow between the fins.
    p.lathe("metal", [(0.62, 0.3), (0.62, 4.1), (0.0, 4.1)], (0, 0), 8, shade=GRAPHITE * 1.2)
    for z in (1.15, 2.0, 2.85):
        p.lathe("secondary", [(0.62, z - 0.24), (0.80, z - 0.18), (0.80, z + 0.18), (0.62, z + 0.24)], (0, 0), 8)
        p.lathe("emit_a", [(0.815, z - 0.09), (0.815, z + 0.09)], (0, 0), 8)
    for turn in range(4):
        with p.at(turn=turn * pi / 2):
            p.prism("primary", [(-y, z + 0.32) for y, z in FIN], -0.34, 0.34, "x", 0.06, 1, PALE)
            if not p.lod:
                p.box("secondary", (-0.12, 0.12), (-1.30, -0.9), (1.62, 3.2), 0.02, skip="bd")
                p.box("metal", (-0.44, 0.44), (-1.86, -1.60), (0.30, 0.46), 0.03, skip="d", shade=STEEL)
            for i in range(2):  # hashes on the foot of the fin
                a = -0.24 + i * 0.26
                p.face("accent", [(a, -1.735, 0.42), (a + 0.12, -1.735, 0.42), (a + 0.24, -1.735, 0.68), (a + 0.12, -1.735, 0.68)])
    # The head: a collar, a bowl and four prongs round the light that the shield starts from.
    p.prism("secondary", cut_square(1.42), 4.22, 4.56, "z", 0.07, 1)
    p.prism("primary", cut_square(1.16), 4.52, 4.70, "z", 0.05, 1, PALE)
    p.lathe("emit_a", [(0.58, 4.70), (0.72, 5.00), (0.58, 5.38), (0.24, 5.58), (0.0, 5.62)], (0, 0), 10, sharp=0.2)
    for turn in range(4):
        with p.at(turn=turn * pi / 2 + pi / 4):
            q = [(-1.42, 4.50), (-1.02, 4.50), (-0.96, 5.10), (-0.70, 5.62), (-0.86, 5.72), (-1.28, 5.22)]
            p.prism("primary", q, -0.15, 0.15, "x", 0.03, 1, PALE)


@piece("platform.pylon", (7, 7, 6), "Shield pylon on a small platform: four armour fins round three glowing coils, a lit head between four prongs", ("light",))
def _(p):
    rim(p, PYLON_R)
    pylon(p)
    p.light(0, 0, 6.2, "emit_a", 40, 0.6)
    p.light(0, -1.5, 2.0, "emit_a", 16, 0.4)


def roof_frame(p, tiles=3, h=0.25):
    """The fixed mount of the Gun Mount Standard, on a roof at 0: whole tiles, four pale shoes with a lamp, a round socket."""
    half = tiles / 2
    w, deep = half * 0.54, 0.15 * half + 0.08
    p.prism("secondary", cut_square(half - 0.05, 0.36), 0, h * 0.72, "z", 0.05, 1, skip_ends="0")
    for turn in range(4):
        with p.at(turn=turn * pi / 2):
            shoe = [(-w, half - deep), (w, half - deep), (w * 0.86, half - 0.02), (-w * 0.86, half - 0.02)]
            p.prism("primary", shoe, 0.03, h - 0.03, "z", 0.035, 1, 0.95, skip_ends="0")
            x, y, z = 0.15 * half + 0.05, half - 0.005, h * 0.36
            p.face("emit_a", [(x, y, z), (-x, y, z), (-x, y, z + 0.09), (x, y, z + 0.09)])
            if not p.lod:
                with p.at(turn=pi / 4):
                    d = half * 1.13
                    p.box("metal", (-0.13, 0.13), (d - 0.34, d), (0.02, h * 0.86), 0, skip="d", shade=GRAPHITE * 1.3)
    foot = 0.4 * tiles
    p.lathe("metal", [(foot + 0.05, h * 0.6), (foot + 0.05, h - 0.02), (foot + 0.03, h), (0, h)], (0, 0), 24, shade=GRAPHITE * 1.3)


ROOF_SCALE = 0.68  # 4.1 m with its frame, the size of the large shield emitter


@piece("platform.pylon.roof", (3, 3, 4.14), "The same pylon on three by three roof tiles, in the mount frame that ships use", ("light",))
def _(p):
    roof_frame(p)
    with p.at(z=0.23):
        p.matrix = p.matrix @ Matrix.Scale(ROOF_SCALE, 4)
        pylon(p)
    p.light(0, 0, 4.5, "emit_a", 24, 0.5)
    p.light(0, -1.2, 1.6, "emit_a", 9, 0.3)


@piece("platform.pylon.arm", (3, 2, 1), "1.8 m of the arm from a pylon's platform to the hull, along +Y")
def _(p):
    arm(p, ARM_STEP, PYLON_K)


GUN_R = 5.6
GUN_K = min(1.0, 0.42 + GUN_R / 13.6)


@piece("platform.gun", (12, 12, 1), "Platform for guns, bare: their mounts stand on its deck, at 0", ("light",))
def _(p):
    rim(p, GUN_R)


@piece("platform.gun.arm", (4, 2, 1), "1.8 m of the arm from a gun platform to the hull, along +Y")
def _(p):
    arm(p, ARM_STEP, GUN_K)
