"""Docks and everything that stands free outside: collars, liner gates, hangar mouths, lights, masts, gun platforms.

Pieces on a wall have their origin on the wall line at the deck's floor height and look to -Y, away from the
station. Sizes follow STATION_DOCKING in packages/sim/src/station-docking.ts: a porch 3 m deep, a walkway
2.5 m wide, a collar of 6 to 12 m. Lamps that show whether a berth is free are in the `.signal` part."""

from math import cos, pi, sin

from hull import PALE, bolts, skin
from platforms import rim
from structure import GRAPHITE, STEEL, bar_lamp, octagon, piece

TOP = 2.7  # height of porch and collar, below the deck lip
HALF = 1.45  # middle of the collar's side wall


def beam(p, slot, a, b, w, h=None, shade=1.0, bevel=0.03):
    """A straight box beam between two points in a plane of constant y or x."""
    x, y, z = ((min(a[i], b[i]), max(a[i], b[i])) for i in range(3))
    h = h or w
    grow = lambda r, k: (r[0] - k / 2, r[1] + k / 2) if r[1] - r[0] < 1e-6 else r
    p.box(slot, grow(x, w), grow(y, w), grow(z, h), bevel, shade=shade)


def hazard(p, x0, x1, z0, z1, y, step=0.36):
    """Yellow and black stripes on a face to -Y."""
    p.flat("yellow", [(x0, z0), (x1, z0), (x1, z1), (x0, z1)], 0, y, 0)
    lean, x = (z1 - z0) * 0.8, x0 - (z1 - z0) * 0.8
    while x < x1:
        q = [(x, z0), (x + step / 2, z0), (x + step / 2 + lean, z1), (x + lean, z1)]
        # Cut the stripe at the two ends of the band.
        out = q
        for limit, sign in ((x0, 1), (x1, -1)):
            cut = []
            for i, a in enumerate(out):
                b = out[(i + 1) % len(out)]
                ina, inb = (a[0] - limit) * sign >= -1e-9, (b[0] - limit) * sign >= -1e-9
                if ina:
                    cut.append(a)
                if ina != inb:
                    t = (limit - a[0]) / (b[0] - a[0])
                    cut.append((limit, a[1] + (b[1] - a[1]) * t))
            out = cut
            if not out:
                break
        if len(out) > 2:
            p.flat("dark", out, 0, y - 0.006, 0)
        x += step


# ---- collar ---------------------------------------------------------------------------------------------
def grip(p, x0, x1, y0, y1, z=0.0):
    """A dark mat with raised bars across the way, set into a floor plate."""
    p.box("dark", (x0, x1), (y0, y1), (z - 0.02, z + 0.004), 0, skip="d")
    n = max(2, round((y1 - y0) / 0.15))
    for i in range(n):
        y = y0 + (i + 0.5) * (y1 - y0) / n
        p.box("metal", (x0 + 0.05, x1 - 0.05), (y - 0.03, y + 0.03), (z, z + 0.016), 0.006, skip="d", shade=STEEL * 1.1)


@piece("dock.porch.floor.1", (1, 3, 0), "Fixed porch of a collar berth: 1 m of floor, 3 m deep. Lies at -Y")
def _(p):
    p.box("metal", (0, 1), (-3, 0), (-0.45, -0.06), 0, skip="lru", shade=GRAPHITE)
    for i in range(3):
        p.box("metal", (0.02, 0.98), (-i - 0.98, -i - 0.02), (-0.08, 0), 0.02, 1, skip="d", shade=STEEL * 1.5)
        if i != 1:
            grip(p, 0.14, 0.86, -i - 0.80, -i - 0.20)
    for x in (0.07, 0.93):
        for y in (-1.92, -1.08):
            p.cylinder("metal", (x, y), 0.022, (-0.002, 0.008), 6, 0.004, 0.3)
    p.box("yellow", (0, 1), (-2.98, -2.86), (-0.002, 0.004), 0, skip="dlr")


@piece("dock.porch.lid.1", (1, 3, 3), "Roof over 1 m of porch, hidden with the roofs")
def _(p):
    q = [(-3.12, TOP - 0.18), (-3.12, TOP - 0.02), (-2.86, TOP + 0.24), (0, TOP + 0.24), (0, TOP - 0.18)]
    p.prism("secondary", q, 0, 1, "x", 0)
    p.prism("primary", [(-2.72, TOP + 0.20), (-2.62, TOP + 0.32), (-0.24, TOP + 0.32), (-0.14, TOP + 0.20)], 0.03, 0.97, "x", 0.02, 1, PALE)


@piece("dock.porch.side", (0, 3, 3), "End wall of a porch, 3 m deep; use it at both ends", ("light",))
def _(p):
    p.box("secondary", (-0.12, 0.12), (-3.0, 0), (-0.3, TOP), 0.03, skip="b")
    for s in (0, 1):
        with p.at(0, -3 if s else 0, 0, pi / 2 if s else -pi / 2):
            skin(p, "metal", 0.12, 0.05, 2.80, 0.95, 0.18, 0.10, STEEL * 0.7, 0.02)
            skin(p, "primary", 0.12, 1.12, 2.80, TOP - 0.16, 0.20, 0.14, PALE * 1.05, 0.025)
            p.box("accent", (0.12, 2.80), (-0.15, -0.10), (0.98, 1.08), 0, skip="blr")
    for z0, z1 in ((0.4, 2.3),):
        p.box("emit_b", (-0.035, 0.035), (-3.02, -2.98), (z0, z1), 0, skip="b")
    p.light(0, -3.3, 1.4, "emit_b", 16, 0.3)


for w in (1, 2):

    @piece(f"dock.porch.front.{w}", (w, 0, 3), "Front wall of a porch beside the collar; place it 3 m out")
    def _(p, w=w):
        p.box("metal", (0, w), (-0.10, 0.10), (-0.3, TOP), 0, skip="lrd", shade=GRAPHITE)
        skin(p, "metal", 0.03, 0.02, w - 0.03, 0.80, 0.20, 0.10, STEEL * 0.7, 0.02)
        skin(p, "primary", 0.03, 0.90, w - 0.03, TOP - 0.10, 0.22, 0.14, PALE, 0.03)
        bolts(p, [(x, z) for x in (0.2, w - 0.2) for z in (1.08, TOP - 0.28)], 0.22, 0.025)


@piece("dock.porch.mouth", (4, 0, 3), "Portal where the collar comes out of the porch, 3 m out; origin in the middle of the walkway", ("light",))
def _(p):
    # Set behind the front so that the collar slides through it.
    outer, inner = octagon(-1.98, -0.32, 1.98, TOP + 0.34, 0.42), octagon(-1.62, -0.12, 1.62, TOP - 0.02, 0.32)
    for i in range(8):
        j = (i + 1) % 8
        p.prism("secondary", [outer[i], outer[j], inner[j], inner[i]], -0.36, 0.14, "y", 0.04, 1, skip_ends="")
    for m in (-1, 1):
        a, b = sorted((m * 1.70, m * 1.92))
        hazard(p, a, b, 0.25, 1.0, -0.366, 0.3)
        with p.signal():
            p.box("emit_b", (m * 1.81 - 0.05, m * 1.81 + 0.05), (-0.385, -0.35), (1.2, 2.2), 0.01, skip="b")
    p.box("dark", (-1.2, 1.2), (-0.40, -0.35), (TOP + 0.02, TOP + 0.28), 0.03, skip="b")
    p.socket("sign.berth", 0, -0.405, TOP + 0.15, [2.3, 0.24])
    p.light(0, -0.9, TOP - 0.2, "emit_b", 30, 0.4)


@piece("dock.tube.1", (3, 1, 3), "1 m of collar walkway without its roof; the middle of the walkway is X=0, the station at Y=0. Stretch it along Y")
def _(p):
    p.box("metal", (-HALF, HALF), (-1, 0), (-0.32, -0.02), 0, skip="fb", shade=GRAPHITE)
    p.box("metal", (-1.22, 1.22), (-0.98, -0.02), (-0.03, 0.0), 0.012, skip="d", shade=STEEL * 1.5)
    # Mats on both sides of a bare middle, and a yellow line along each wall.
    for m in (-1, 1):
        a, b = sorted((m * 0.16, m * 0.98))
        grip(p, a, b, -0.90, -0.10)
        a, b = sorted((m * 1.07, m * 1.17))
        p.box("yellow", (a, b), (-1, 0), (-0.002, 0.005), 0, skip="dfb")
    for m in (-1, 1):
        a, b = sorted((m * 1.28, m * 1.56))
        p.box("secondary", (a, b), (-1, 0), (-0.34, 0.24), 0, skip="fb")
        p.box("primary", (m * 1.45 - 0.09, m * 1.45 + 0.09), (-1, 0), (0.24, 1.10), 0, skip="fb", shade=PALE * 1.05)
        p.box("secondary", (m * 1.45 - 0.13, m * 1.45 + 0.13), (-1, 0), (1.10, 1.24), 0, skip="fb")
        p.box("secondary", (m * 1.45 - 0.12, m * 1.45 + 0.12), (-1, 0), (TOP - 0.42, TOP - 0.18), 0, skip="fb")
        x = m * 1.45
        q = [(x, 0, 1.24), (x, -1, 1.24), (x, -1, TOP - 0.42), (x, 0, TOP - 0.42)]
        p.face("glass.armoured", q)
        p.face("glass.armoured", q[::-1])
        p.box("emit_b", (m * 1.27 - 0.012, m * 1.27 + 0.012), (-0.9, -0.1), (0.05, 0.09), 0, skip="r" if m > 0 else "l")


@piece("dock.tube.ring", (4, 0, 3), "Frame between two lengths of collar")
def _(p):
    outer, inner = octagon(-1.72, -0.42, 1.72, TOP + 0.02, 0.26), octagon(-1.40, -0.02, 1.40, TOP - 0.26, 0.16)
    for i in range(8):
        j = (i + 1) % 8
        p.prism("secondary" if i % 2 else "metal", [outer[i], outer[j], inner[j], inner[i]], -0.10, 0.10, "y", 0.025, 1, 1 if i % 2 else STEEL, skip_ends="")


@piece("dock.tube.head", (4, 1, 3), "Head of the collar: yellow bumper frame and a soft black seal that meets the ship", ("light",))
def _(p):
    outer, inner = octagon(-1.86, -0.52, 1.86, TOP + 0.14, 0.34), octagon(-1.36, -0.02, 1.36, TOP - 0.28, 0.18)
    mid = octagon(-1.62, -0.28, 1.62, TOP - 0.08, 0.26)
    for i in range(8):
        j = (i + 1) % 8
        p.prism("yellow" if i % 2 == 0 else "secondary", [outer[i], outer[j], inner[j], inner[i]], -0.42, 0.0, "y", 0.03, 1, skip_ends="")
        p.prism("dark", [mid[i], mid[j], inner[j], inner[i]], -0.66, -0.40, "y", 0.06, 1, skip_ends="1")
    with p.signal():
        for m in (-1, 1):
            p.box("emit_b", (m * 1.76 - 0.05, m * 1.76 + 0.05), (-0.445, -0.40), (0.7, 1.9), 0.01, skip="b")


@piece("dock.tube.lid.1", (3, 1, 3), "Roof over 1 m of collar, hidden with the roofs")
def _(p):
    q = octagon(-1.60, TOP - 0.20, 1.60, TOP + 0.10, (0.02, 0.02, 0.26, 0.26))
    p.prism("yellow", q, -1, 0, "y", 0, skip_ends="01")
    p.prism("metal", octagon(-0.9, TOP + 0.08, 0.9, TOP + 0.13, 0.03), -0.94, -0.06, "y", 0.01, 1, STEEL * 0.8)


@piece("dock.clamp.arm.1", (1, 1, 1), "1 m of clamp arm: two rails with the ram between them; the middle is X=0, it reaches to -Y")
def _(p):
    p.box("metal", (-0.30, 0.30), (-1, 0), (0.42, 0.92), 0, skip="fb", shade=GRAPHITE)
    p.box("secondary", (-0.38, 0.38), (-1, 0), (0.30, 0.44), 0, skip="fb")
    for m in (-1, 1):
        a, b = sorted((m * 0.20, m * 0.38))
        p.box("secondary", (a, b), (-1, 0), (0.86, 1.08), 0, skip="fb")
        a, b = sorted((m * 0.225, m * 0.355))
        p.box("primary", (a, b), (-0.94, -0.06), (1.07, 1.10), 0.012, skip="d", shade=PALE)
        x = m * 0.305
        q = [(x, -0.30, 0.48), (x, -0.70, 0.48), (x, -0.55, 0.86), (x, -0.45, 0.86)]
        p.face("dark", q if m < 0 else q[::-1])
    # The ram, and a yoke in warning colours over it.
    p.tube("metal", [(0, 0, 1.0), (0, -1, 1.0)], 0.095, 8, caps=False, shade=STEEL * 1.8)
    p.box("yellow", (-0.24, 0.24), (-0.60, -0.40), (0.90, 1.13), 0.03, 1, skip="d")
    for x in (-0.14, 0.02):
        p.face("dark", [(x, -0.602 + 0.03, 1.132), (x + 0.08, -0.602 + 0.03, 1.132), (x + 0.14, -0.428, 1.132), (x + 0.06, -0.428, 1.132)])


@piece("dock.clamp.hand", (2, 1, 2), "Clamp head with rubber pads and a lamp", ("light",))
def _(p):
    p.prism("yellow", octagon(-0.72, -0.75, 0.72, 0.05, (0.24, 0.24, 0.10, 0.10)), 0.10, 1.28, "z", 0.05, 1)
    for m in (-1, 1):
        p.box("dark", (m * 0.42 - 0.22, m * 0.42 + 0.22), (-0.92, -0.70), (0.22, 1.16), 0.05, skip="b")
    p.prism("metal", octagon(-0.44, -0.55, 0.44, -0.05, 0.10), 1.26, 1.40, "z", 0.02, 1, STEEL)
    with p.signal():
        p.box("emit_b", (-0.16, 0.16), (-0.40, -0.20), (1.40, 1.45), 0.01, skip="d")


# ---- liner gate --------------------------------------------------------------------------------------------
@piece("dock.gate.8", (8, 1, 5), "Outside frame of a liner gate: 6 m clear, header for its number", ("light",))
def _(p):
    out, inn = octagon(0.04, -0.46, 7.96, 4.46, 0.9), octagon(0.94, -0.06, 7.06, 3.50, 0.62)
    for i in range(8):
        j = (i + 1) % 8
        p.prism("secondary", [out[i], out[j], inn[j], inn[i]], -1.10, -0.10, "y", 0.07, 2, skip_ends="1")
    for m in (0, 1):
        X = lambda a, b: (8 - b, 8 - a) if m else (a, b)
        a, b = X(0.20, 0.82)
        p.prism("primary", octagon(a, 0.72, b, 3.10, 0.10), -1.16, -1.05, "y", 0.03, 1, PALE * 1.08, skip_ends="1")
        hazard(p, a, b, 0.14, 0.60, -1.106)
        with p.signal():
            c = (a + b) / 2
            p.box("emit_b", (c - 0.06, c + 0.06), (-1.19, -1.15), (1.0, 2.8), 0.01, skip="b")
    p.prism("dark", octagon(1.3, 3.66, 6.7, 4.32, 0.18), -1.15, -1.05, "y", 0.02, 1, skip_ends="1")
    p.socket("sign.berth", 4, -1.155, 3.99, [5.0, 0.56])
    p.face("dark", [(0.94, -0.16, -0.06), (7.06, -0.16, -0.06), (7.06, -0.16, 3.5), (0.94, -0.16, 3.5)])
    for i in range(6):
        skin(p, "metal", 0.98 + i * 1.01, 0.02, 1.97 + i * 1.01, 3.42, 0.30, 0.10, STEEL * (0.9 if i % 2 else 0.75), 0.03, 0.15)
        p.box("yellow", (0.98 + i * 1.01, 1.97 + i * 1.01), (-0.31, -0.28), (1.02, 1.14), 0, skip="blr")
    for x in (2, 4, 6):
        p.light(x, -1.8, 3.2, "emit_b", 24, 0.4)


# ---- hangar mouth -------------------------------------------------------------------------------------------
for side, m in (("l", 1), ("r", -1)):

    @piece(f"dock.mouth.post.{side}", (1, 2, 5), "Heavy jamb of a hangar mouth, " + ("left end: the mouth is at +X" if m > 0 else "right end: the mouth is at -X"), ("light",))
    def _(p, m=m):
        X = lambda a, b: tuple(sorted((a * m, b * m)))
        prof = [(-0.85, -0.5), (-0.85, 4.1), (-0.45, 4.5), (0.55, 4.5), (0.55, -0.5)]
        p.prism("secondary", prof, *X(0.0, 0.92), "x", 0.07, 2)
        a, b = X(0.12, 0.80)
        p.prism("primary", octagon(a, 1.45, b, 4.02, 0.12), -0.93, -0.80, "y", 0.04, 1, PALE * 1.06, skip_ends="1")
        hazard(p, a, b, 0.10, 1.30, -0.856, 0.44)
        for y in (-0.70, 0.25):
            with p.signal():
                p.box("emit_b", X(0.90, 0.945), (y, y + 0.12), (0.4, 3.7), 0.01, skip="l" if m > 0 else "r")
        p.light(1.3 * m, -0.3, 2.2, "emit_b", 40, 0.4)


for n in (1, 2, 4):

    @piece(f"dock.mouth.beam.{n}", (n, 2, 5), "Beam over a hangar mouth with its row of lamps", ("light",))
    def _(p, n=n):
        prof = [(-0.70, 3.95), (-0.95, 4.20), (-0.95, 4.62), (-0.60, 4.98), (0.50, 4.98), (0.50, 3.95)]
        p.prism("secondary", prof, 0, n, "x", 0, skip_ends="01")
        p.prism("primary", [(-0.94, 4.26), (-1.02, 4.32), (-1.02, 4.54), (-0.94, 4.60)], 0.04, n - 0.04, "x", 0.01, 1, PALE)
        if n > 1:
            for x in range(1, n, 2):
                p.box("emit_b", (x - 0.45, x + 0.45), (-0.45, -0.25), (3.92, 3.96), 0, skip="u")
                p.light(x, -0.4, 3.6, "emit_b", 20, 0.4)

    @piece(f"dock.mouth.sill.{n}", (n, 2, 0), "Sill of a hangar mouth: hazard band outside, slot for the force curtain")
    def _(p, n=n):
        p.box("metal", (0, n), (-0.80, 0.50), (-0.5, -0.004), 0, skip="lrd", shade=GRAPHITE)
        p.face("yellow", [(0, -0.78, 0), (n, -0.78, 0), (n, -0.30, 0), (0, -0.30, 0)])
        k = n * 2
        for i in range(k):
            a = i * n / k
            p.face("dark", [(a + 0.03, -0.78, 0.004), (a + 0.25, -0.78, 0.004), (min(n, a + 0.47), -0.30, 0.004), (a + 0.25, -0.30, 0.004)])
        for y in (-0.16, 0.10):
            p.box("secondary", (0, n), (y, y + 0.08), (-0.05, 0.03), 0, skip="lrd")
        p.face("emit_a", [(0, -0.08, -0.002), (n, -0.08, -0.002), (n, 0.10, -0.002), (0, 0.10, -0.002)])

    @piece(f"dock.door.{n}", (n, 0, 4), "One panel of a hangar door, 4 m high; panels slide behind each other")
    def _(p, n=n):
        p.box("metal", (0, n), (-0.09, 0.09), (0.02, 3.95), 0.02, shade=GRAPHITE * 1.2)
        for s in (0, 1):
            with p.at(n if s else 0, 0, 0, pi if s else 0):
                skin(p, "metal", 0.05, 0.10, n - 0.05, 1.20, 0.13, 0.08, STEEL * 0.8, 0.02, 0.08)
                skin(p, "metal", 0.05, 1.30, n - 0.05, 3.85, 0.15, min(0.3, n * 0.12), STEEL * 1.05, 0.03, 0.08)
                hazard(p, 0.0, n, 1.21, 1.29, -0.094, 0.24)


# ---- lights and masts ------------------------------------------------------------------------------------------
@piece("dock.pad.light", (0, 0, 0), "Flush pad light: a ring of landing lamps round a berth is laid from these. For cargo bays, never for a collar or a liner gate")
def _(p):
    p.cylinder("metal", (0, 0), 0.30, (0, 0.05), 12, 0.02, STEEL)
    with p.signal():
        p.cylinder("emit_b", (0, 0), 0.18, (0.04, 0.065), 12, 0.01)


@piece("dock.mast", (2, 2, 9), "Approach light mast: three arms of lamps and a red top light. For cargo bays, never for a collar or a liner gate", ("light",))
def _(p):
    p.prism("secondary", octagon(-0.8, -0.8, 0.8, 0.8, 0.3), -0.3, 0.5, "z", 0.06, 1, skip_ends="0")
    p.prism("primary", octagon(-0.55, -0.55, 0.55, 0.55, 0.2), 0.46, 0.95, "z", 0.06, 1, PALE, skip_ends="0")
    for x, y in ((-0.28, -0.28), (0.28, -0.28), (0.28, 0.28), (-0.28, 0.28)):
        p.tube("metal", [(x, y, 0.8), (x * 0.55, y * 0.55, 8.0)], 0.05, 6, caps=False, shade=STEEL)
    for i in range(8):
        z, k = 1.4 + i * 0.85, 1 - 0.45 * (0.6 + i * 0.85) / 7.2
        a = 0.28 * k
        s = 1 if i % 2 else -1
        p.tube("metal", [(-a * s, -a, z), (a * s, -a, z + 0.8)], 0.025, 4, caps=False, shade=STEEL)
        p.tube("metal", [(-a * s, a, z), (a * s, a, z + 0.8)], 0.025, 4, caps=False, shade=STEEL)
    for z, w in ((4.4, 1.7), (5.9, 1.35), (7.4, 1.0)):
        p.box("secondary", (-w, w), (-0.14, 0.06), (z, z + 0.16), 0.03)
        with p.signal():
            for x in (-w + 0.18, -w * 0.45, w * 0.45, w - 0.18):
                p.cylinder_front("emit_b", x, z + 0.08, 0.13, -0.14, 0.05, 8)
                p.box("emit_b", (x - 0.07, x + 0.07), (-0.08, 0.02), (z + 0.155, z + 0.18), 0, skip="d")
    p.lathe("red", [(0.12, 8.0), (0.14, 8.16), (0.08, 8.32), (0, 8.35)], (0, 0), 10, sharp=0.3)
    p.light(0, -0.8, 5.6, "emit_b", 80, 0.8)


@piece("dock.buoy", (2, 2, 3), "Lane buoy that floats beside a flight lane; its lamp takes the lane's signal. For cargo bays, never for a collar or a liner gate", ("light",))
def _(p):
    p.lathe("secondary", [(0.0, -1.0), (0.35, -0.9), (0.62, -0.35), (0.62, 0.0)], (0, 0), 10, sharp=0.5)
    p.lathe("yellow", [(0.62, 0.0), (0.72, 0.04), (0.72, 0.26), (0.62, 0.30)], (0, 0), 10, sharp=0.5)
    p.lathe("primary", [(0.62, 0.30), (0.42, 0.66), (0.0, 0.70)], (0, 0), 10, shade=PALE, sharp=0.4)
    for q in range(3):
        with p.at(0, 0, 0, 2 * pi * q / 3):
            p.prism("metal", [(-0.05, -1.05), (0.05, -1.05), (0.05, -0.6), (-0.05, -0.6)], -0.5, 0.10, "z", 0.01, 1, STEEL)
    with p.signal():
        p.lathe("emit_b", [(0.24, 0.68), (0.24, 0.86), (0.12, 0.98), (0, 1.0)], (0, 0), 10, sharp=0.4)


@piece("dock.lane.post", (5, 5, 10), "Tall post at the side of a lane gate; its top lamp takes the lane's signal. For cargo bays, never for a collar or a liner gate", ("light",))
def _(p):
    p.prism("secondary", octagon(-2.2, -2.2, 2.2, 2.2, 0.8), -3.0, -1.6, "z", 0.12, 1)
    p.prism("metal", octagon(-1.25, -1.25, 1.25, 1.25, 0.45), -1.7, 5.4, "z", 0.06, 1, GRAPHITE * 1.4, skip_ends="0")
    for turn in range(4):
        with p.at(0, 0, 0, turn * pi / 2):
            for z0, z1, s in ((-1.2, 1.2, 0.9), (1.4, 3.2, 1.05)):
                p.prism("primary", octagon(-0.85, z0, 0.85, z1, 0.22), -1.38, -1.2, "y", 0.05, 1, PALE * s, skip_ends="1")
            hazard(p, -0.8, 0.8, 3.5, 4.1, -1.256, 0.6)
    p.prism("secondary", octagon(-1.7, -1.7, 1.7, 1.7, 0.6), 5.2, 6.1, "z", 0.10, 1)
    with p.signal():
        p.prism("emit_b", octagon(-1.72, -1.72, 1.72, 1.72, 0.6), 5.5, 5.8, "z", 0, skip_ends="01")
        p.lathe("emit_b", [(0.55, 6.1), (0.55, 6.5), (0.3, 6.75), (0, 6.8)], (0, 0), 12, sharp=0.4)
    p.light(0, 0, 8.0, "emit_b", 200, 1.0)


# ---- the gate of a flight lane -----------------------------------------------------------------------------------
# A gantry over the lane, X across it: two towers, a girder between their heads and a board for its name. A pilot looks
# down on it, so signals and print lie on top. The light itself is code's: no lamp of these shines by itself.
HEAD = 10.5  # deck of a tower's head
GIRDER = 9.55  # nothing hangs lower over the lane: the dish of a large ship reaches 8.5 m


@piece("dock.lane.tower", (7, 7, 15), "Tower at the side of a lane gate; the signal of the lane shines on the dark face of its head. The girder comes in at +X")
def _(p):
    # Keel with its jets, below the lane.
    p.lathe("metal", [(0.0, -4.2), (0.55, -4.2), (0.8, -3.5)], (0, 0), 8, shade=GRAPHITE, sharp=0.5)
    p.prism("secondary", octagon(-1.5, -1.5, 1.5, 1.5, 0.55), -3.6, -2.7, "z", 0.12, 1)
    p.prism("secondary", octagon(-2.1, -2.1, 2.1, 2.1, 0.75), -2.8, -1.5, "z", 0.16, 1)
    p.prism("metal", octagon(-1.2, -1.2, 1.2, 1.2, 0.42), -1.6, HEAD - 1.6, "z", 0.05, 1, GRAPHITE * 1.4, skip_ends="01")
    for turn in range(4):
        with p.at(0, 0, 0, turn * pi / 2):
            for z0, z1, s in ((-1.3, 0.9, 0.92), (1.1, 3.4, 1.05), (4.4, 6.7, 0.98)):
                p.prism("primary", octagon(-0.86, z0, 0.86, z1, 0.24), -1.40, -1.15, "y", 0.06, 1, PALE * s, skip_ends="1")
            hazard(p, -0.8, 0.8, 3.6, 4.2, -1.206, 0.6)
            # Struts from the shaft to the head.
            p.prism("secondary", [(-1.15, 7.0), (-1.5, 7.0), (-2.55, 8.7), (-1.15, 8.7)], -0.22, 0.22, "x", 0.05, 1)
    # A pod with a jet before and behind holds the tower in its place.
    for s in (-1, 1):
        with p.at(0, 0, 0, 0 if s < 0 else pi):
            p.box("metal", (-0.35, 0.35), (-2.5, -1.1), (-0.65, 0.05), 0, shade=STEEL * 0.8, skip="fb")
            p.prism("secondary", octagon(-1.15, -1.15, 1.15, 0.95, 0.4), -3.7, -2.3, "y", 0.12, 1)
            p.prism("primary", octagon(-0.85, 0.70, 0.85, 1.25, 0.20), -3.5, -2.5, "y", 0.07, 1, PALE)
            p.box("accent", (-1.18, 1.18), (-3.18, -2.82), (-0.45, 0.25), 0)
            for x in (-0.55, 0.55):
                p.prism("dark", octagon(x - 0.34, -0.45, x + 0.34, 0.23, 0.12), -3.86, -3.66, "y", 0, skip_ends="1")
    # Head: a small platform, as below the guns and the pylons. No accent here: red beside the sign reads as "stop".
    rim(p, 3.4, HEAD, lamps=False, hashes=False, plates=False)
    p.prism("secondary", octagon(-2.55, -2.55, 2.55, 2.55, 0.9), HEAD - 0.16, HEAD + 0.16, "z", 0.08, 1, skip_ends="0")
    p.prism("dark", octagon(-2.3, -2.3, 2.3, 2.3, 0.8), HEAD + 0.1, HEAD + 0.18, "z", 0, skip_ends="0")
    for turn in range(4):
        with p.at(0, 0, 0, turn * pi / 2 + pi / 4):
            p.prism("secondary", octagon(-0.55, -3.0, 0.55, -2.55, 0.14), HEAD + 0.02, HEAD + 0.30, "z", 0.04, 1, skip_ends="0")


@piece("dock.lane.girder.2", (2, 2, 11), "2 m of the girder over a lane gate, along X, with a groove on top for its line of light. Stretch it along X")
def _(p):
    z0, z1 = GIRDER, GIRDER + 0.85
    for m in (-1, 1):
        p.box("secondary", (0, 2), (m * 0.92 - 0.17, m * 0.92 + 0.17), (z1 - 0.36, z1), 0, skip="lr")
        p.box("secondary", (0, 2), (m * 0.62 - 0.12, m * 0.62 + 0.12), (z0, z0 + 0.24), 0, skip="lr")
        p.box("accent", (0.08, 1.92), (m * 1.10 - 0.015, m * 1.10 + 0.015), (z1 - 0.26, z1 - 0.10), 0, skip="lr" + ("f" if m > 0 else "b"))
        p.tube("metal", [(0, m * 0.86, z1 - 0.3), (1, m * 0.62, z0 + 0.12), (2, m * 0.86, z1 - 0.3)], 0.07, 6, caps=False, shade=STEEL)
        # Pale armour on both sides of the groove.
        a, b = sorted((m * 0.30, m * 0.98))
        for x in (0, 1):
            p.box("primary", (x + 0.03, x + 0.97), (a, b), (z1 - 0.04, z1 + 0.12), 0.035, skip="d", shade=PALE * (1.05 if x else 0.98))
    p.box("dark", (0, 2), (-0.32, 0.32), (z1 - 0.22, z1 - 0.02), 0, skip="lr")
    p.box("metal", (0.86, 1.14), (-0.92, 0.92), (z1 - 0.34, z1 - 0.18), 0.02, skip="u", shade=STEEL * 0.8)


@piece("dock.lane.board", (24, 7, 11), "Board beside a lane gate that carries its name in print by code; it lies flat, the middle is the origin and the arm comes in at +-Y")
def _(p):
    x, y, z = 11.7, 3.3, HEAD - 0.55
    p.prism("secondary", octagon(-x, -y, x, y, 0.9), z, HEAD, "z", 0.12, 1)
    p.prism("dark", octagon(-x + 0.55, -y + 0.55, x - 0.55, y - 0.55, 0.6), HEAD - 0.05, HEAD + 0.05, "z", 0.02, 1, skip_ends="0")
    for m in (-1, 1):
        for n in (-1, 1):
            q = [(m * (x + 0.12), n * (y - 1.9)), (m * (x + 0.12), n * (y - 0.85)), (m * (x - 0.85), n * (y + 0.12)), (m * (x - 3.2), n * (y + 0.12)),
                 (m * (x - 3.2), n * (y - 0.42)), (m * (x - 1.1), n * (y - 0.42)), (m * (x - 0.42), n * (y - 1.1)), (m * (x - 0.42), n * (y - 1.9))]
            p.prism("primary", q, z + 0.12, HEAD + 0.16, "z", 0.06, 1, PALE)
        p.box("accent", (-6.4, 6.4), (m * (y - 0.24) - 0.12, m * (y - 0.24) + 0.12), (HEAD - 0.02, HEAD + 0.07), 0.02, skip="d")
        # Ribs below.
        p.box("secondary", (m * 5.8 - 0.3, m * 5.8 + 0.3), (-y + 0.3, y - 0.3), (z - 0.5, z + 0.05), 0.06, skip="u")
    p.box("metal", (-x + 1.2, x - 1.2), (-0.45, 0.45), (z - 0.4, z + 0.05), 0.05, skip="u", shade=STEEL * 0.8)


@piece("dock.lane.lamp", (2, 2, 2), "Floating lamp beside a flight lane, and on the piers of a cargo bay; its light is code's, over the dark lens on top")
def _(p):
    p.lathe("secondary", [(0.0, -1.0), (0.32, -0.9), (0.62, -0.35), (0.62, 0.05)], (0, 0), 12, sharp=0.5)
    p.lathe("yellow", [(0.62, 0.05), (0.74, 0.10), (0.74, 0.34), (0.62, 0.38)], (0, 0), 12, sharp=0.5)
    p.lathe("primary", [(0.62, 0.38), (0.50, 0.78), (0.36, 0.86)], (0, 0), 12, shade=PALE, sharp=0.4)
    p.lathe("dark", [(0.36, 0.86), (0.30, 0.96), (0.0, 1.0)], (0, 0), 12, sharp=0.4)
    for q in range(0 if p.lod else 3):
        with p.at(0, 0, 0, 2 * pi * q / 3):
            p.prism("secondary", [(-0.16, -1.12), (0.16, -1.12), (0.10, -0.6), (-0.10, -0.6)], -0.45, 0.16, "z", 0.03, 1)


# ---- platforms, trusses -----------------------------------------------------------------------------------------
for n in (2, 4):

    @piece(f"truss.{n}", (3, n, 3), "Box girder along Y, 2.6 m wide, that carries platforms, wings and pipes away from the hull")
    def _(p, n=n):
        for x in (-1.2, 1.2):
            for z in (-0.35, -2.45):
                p.box("secondary", (x - 0.13, x + 0.13), (0, n), (z - 0.13, z + 0.13), 0, skip="fb")
        for i in range(n // 2):
            a, b = i * 2, i * 2 + 2
            for x in (-1.2, 1.2):
                p.tube("metal", [(x, a, -0.35), (x, a + 1, -2.45), (x, b, -0.35)], 0.07, 6, caps=False, shade=STEEL)
                p.box("secondary", (x - 0.10, x + 0.10), (a + 0.92, a + 1.08), (-2.45, -0.35), 0, skip="du")
            for z in (-0.35, -2.45):
                p.box("secondary", (-1.2, 1.2), (a + 0.90, a + 1.10), (z - 0.09, z + 0.09), 0, skip="lr")
        # Walkway plates, pipes and a cable tray on top.
        for i in range(n):
            p.box("metal", (-0.95, 0.35), (i + 0.02, i + 0.98), (-0.24, -0.16), 0.01, skip="d", shade=STEEL * 0.7)
        p.tube("yellow", [(0.62, 0, -0.08), (0.62, n, -0.08)], 0.11, 8, caps=False)
        p.tube("metal", [(0.92, 0, -0.10), (0.92, n, -0.10)], 0.09, 8, caps=False, shade=0.55)


# ---- aerials and the frames of big signs --------------------------------------------------------------------------
@piece("aerial.dish.6", (6, 6, 7), "Large dish on a turning yoke")
def _(p):
    p.prism("secondary", octagon(-1.6, -1.6, 1.6, 1.6, 0.6), 0, 0.5, "z", 0.08, 1, skip_ends="0")
    p.lathe("primary", [(1.1, 0.48), (1.0, 1.0), (0.7, 1.4), (0.0, 1.45)], (0, 0), 16, shade=PALE, sharp=0.4)
    for m in (-1, 1):
        p.prism("secondary", [(-0.35, 1.2), (0.35, 1.2), (0.25, 3.2), (-0.25, 3.2)], m * 0.85 - 0.14, m * 0.85 + 0.14, "x", 0.04, 1)
    with p.at(0, 0, 3.0, 0, 0.85):
        dish = [(0.0, 0.0), (1.0, 0.16), (2.0, 0.62), (2.8, 1.25)]
        p.lathe("primary", dish, sides=28, shade=PALE * 1.05, sharp=0.2)
        p.lathe("metal", [(2.8, 1.25), (2.86, 1.33), (2.76, 1.36)], sides=28, shade=STEEL)
        p.lathe("primary", [(r, z + 0.11) for r, z in dish[::-1]], sides=28, shade=PALE * 0.9, sharp=0.2)
        for q in range(3):
            a = 2 * pi * q / 3
            p.tube("metal", [(2.1 * cos(a), 2.1 * sin(a), 0.82), (0.12 * cos(a), 0.12 * sin(a), 2.7)], 0.05, 6, shade=0.6)
        p.cylinder("accent", (0, 0), 0.22, (2.55, 2.95), 10, 0.04)


@piece("aerial.array.4", (4, 1, 6), "Row of whip aerials on a rail")
def _(p):
    p.box("metal", (0.1, 3.9), (0.2, 0.8), (0, 0.24), 0.04, skip="d", shade=GRAPHITE * 1.4)
    for i, h in enumerate((4.2, 5.6, 3.2, 4.8)):
        x = 0.5 + i
        p.cylinder("secondary", (x, 0.5), 0.12, (0.2, 1.1), 8, 0.02)
        p.tube("metal", [(x, 0.5, 1.0), (x, 0.5, h)], 0.035, 5, shade=0.6)
        p.box("primary", (x - 0.20, x + 0.20), (0.42, 0.58), (h * 0.55, h * 0.55 + 0.5), 0.03, shade=PALE)


for w in (4, 8, 12):

    @piece(f"sign.frame.{w}", (w, 1, 4), "Frame of a big outside sign: dark board on struts; code prints it", ("light",))
    def _(p, w=w):
        p.prism("secondary", octagon(0.05, 0.75, w - 0.05, 3.75, 0.4), -0.62, -0.36, "y", 0.05, 1)
        p.prism("dark", octagon(0.22, 0.92, w - 0.22, 3.58, 0.32), -0.635, -0.60, "y", 0, skip_ends="1")
        for x in (0.8, w - 0.8):
            p.box("metal", (x - 0.12, x + 0.12), (-0.48, 0.5), (0.0, 0.2), 0.02, skip="d", shade=STEEL)
            p.box("metal", (x - 0.10, x + 0.10), (-0.48, -0.30), (0.1, 3.3), 0.02, skip="d", shade=STEEL)
            p.tube("metal", [(x, 0.4, 0.15), (x, -0.32, 2.6)], 0.07, 6, shade=STEEL)
        for x in range(1, w, 2):
            p.box("secondary", (x - 0.08, x + 0.08), (-1.15, -0.55), (3.74, 3.84), 0.015)
            bar_lamp(p, x - 0.4, x + 0.4, 3.72, -1.12, 0.07)
            p.light(x, -1.2, 3.4, "emit_b", 24, 0.4)
        p.socket("sign.board", w / 2, -0.64, 2.25, [w - 0.8, 2.3])


# ---- between wings -----------------------------------------------------------------------------------------------
for n in (1, 2, 4):

    @piece(f"joint.collar.{n}", (n, 1, 1), "Collar over the seam where a turned wing meets the station: pipes and trays run on through it")
    def _(p, n=n):
        p.prism("secondary", [(-0.62, 0.0), (-0.62, 0.30), (-0.40, 0.52), (0.40, 0.52), (0.62, 0.30), (0.62, 0.0)], 0, n, "x", 0, skip_ends="01")
        for x in range(n):
            p.prism("primary", [(-0.36, 0.50), (-0.30, 0.58), (0.30, 0.58), (0.36, 0.50)], x + 0.05, x + 0.95, "x", 0.02, 1, PALE)
        p.box("yellow", (0, n), (-0.63, -0.60), (0.08, 0.18), 0, skip="lrb")
        for dy, r, slot in ((0.0, 0.09, "metal"), (0.22, 0.07, "yellow"), (-0.22, 0.07, "trim")):
            p.tube(slot, [(0, dy, 0.70), (n, dy, 0.70)], r, 8, caps=False, shade=0.6 if slot == "metal" else 1)

