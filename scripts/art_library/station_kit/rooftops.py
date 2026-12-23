"""The released roof family. Everything lies on the 1 m grid with the roof deck at Z=0 and fits any plan.

Large calm plates, a few busy groups and long lines of service trench: which one stands where comes from the
fixed seed of the room (`roofTiles` in packages/render/src/station-kit/runs.ts). Mounts for ship components
follow packages/sim/src/ship-mounts.ts; the guns, aerials and emitters themselves are ship components."""

from math import cos, pi, radians, sin

import roofs  # noqa: F401  (the first roof pieces)
from roofs import WEATHERED, rivets, slab
from structure import G, GRAPHITE, STEEL, bar_lamp, octagon, piece, sector

SOFT = 0.05


@piece("roof.armour.8x8", (8, 8, 1), "Very large armour plate: room for a name or a number")
def _(p):
    slab(p, "metal", 0.06, 0.06, 7.94, 7.94, 0.52, 0, 0.16, 0.04, GRAPHITE * 1.5)
    slab(p, "primary", 0.18, 0.18, 7.82, 7.82, 0.50, 0.14, 0.44, 0.09, WEATHERED)
    rivets(p, [(x, y) for x in (0.7, 7.3) for y in (1.5, 4, 6.5)], 0.442)


@piece("roof.armour.2x2", (2, 2, 1), "Small armour plate")
def _(p):
    slab(p, "metal", 0.08, 0.08, 1.92, 1.92, 0.34, 0, 0.14, 0.03, GRAPHITE * 1.3)
    slab(p, "primary", 0.18, 0.18, 1.82, 1.82, 0.32, 0.12, 0.34, 0.06, WEATHERED * 0.92)


@piece("roof.sheet.4x4", (4, 4, 0), "Low toned plate, flush with the deck: the calm between the armour")
def _(p):
    slab(p, "metal", 0.06, 0.06, 3.94, 3.94, 0.16, -0.02, 0.09, 0.03, GRAPHITE * 1.7)
    slab(p, "metal", 0.45, 0.45, 3.55, 3.55, 0.40, 0.08, 0.13, 0.02, GRAPHITE * 1.35)


@piece("roof.repair.4x4", (4, 4, 1), "Armour plate with newer and older patches")
def _(p):
    slab(p, "metal", 0.06, 0.06, 3.94, 3.94, 0.42, 0, 0.16, 0.05, GRAPHITE * 1.5)
    slab(p, "primary", 0.18, 0.18, 3.82, 3.82, 0.40, 0.14, 0.40, 0.09, WEATHERED * 0.78)
    for x0, y0, x1, y1, slot, shade in ((0.5, 0.9, 1.9, 2.3, "primary", WEATHERED * 1.15), (2.1, 0.6, 3.4, 1.5, "metal", STEEL), (1.6, 2.5, 3.2, 3.4, "primary", WEATHERED * 0.95)):
        p.prism(slot, octagon(x0, y0, x1, y1, 0.12), 0.38, 0.43, "z", 0.012, 1, shade, skip_ends="0")
        rivets(p, [(x, y) for x in (x0 + 0.16, x1 - 0.16) for y in (y0 + 0.16, y1 - 0.16)], 0.432, 0.035)


@piece("roof.bay.4x4", (4, 4, 0), "Hangar roof: broad low plates that a huge number can run across")
def _(p):
    for i in (0, 1):
        slab(p, "primary", 0.03, i * 2 + 0.03, 3.97, i * 2 + 1.97, 0.06, -0.02, 0.22, 0.04, WEATHERED * (0.92 if i else 0.86))


for n in (2, 4):

    @piece(f"roof.bay.rail.{n}", (n, 1, 1), "Runner beside a hangar roof: hazard line and a row of amber lamps", ("light",))
    def _(p, n=n):
        p.box("secondary", (0, n), (0.15, 0.85), (-0.02, 0.42), 0.05, 1, skip="dlr")
        p.flat("yellow", [(0, 0.26), (n, 0.26), (n, 0.44), (0, 0.44)], 0, 0, 0.424, "top")
        for x in range(1, n, 2):
            p.box("emit_b", (x - 0.3, x + 0.3), (0.60, 0.70), (0.41, 0.44), 0, skip="d")
            p.light(x, 0.65, 0.8, "emit_b", 10, 0.3)


@piece("roof.radiator.4x4", (4, 4, 1), "Field of cooling fins between two headers")
def _(p):
    slab(p, "metal", 0.10, 0.10, 3.9, 3.9, 0.3, 0, 0.12, 0.03, GRAPHITE * 1.1)
    for y in (0.36, 3.64):
        p.tube("metal", [(0.3, y, 0.42), (3.7, y, 0.42)], 0.13, 8, shade=STEEL)
    for i in range(9):
        x = 0.5 + i * 0.375
        p.box("primary" if i % 4 else "secondary", (x - 0.05, x + 0.05), (0.42, 3.58), (0.16, 0.62), 0, skip="d", shade=WEATHERED if i % 4 else 1)


@piece("roof.tanks.4x4", (4, 4, 2), "Four pressure tanks lying in cradles")
def _(p):
    slab(p, "metal", 0.10, 0.10, 3.9, 3.9, 0.3, 0, 0.12, 0.03, GRAPHITE * 1.1)
    for i in range(4):
        y, r = 0.6 + i * 0.93, 0.38
        p.tube("primary", [(0.70, y, 0.56), (3.30, y, 0.56)], r, 12, caps=False, shade=WEATHERED)
        for x0, x1 in ((0.70, 0.42), (3.30, 3.58)):
            ring = lambda x, k: [(x, y + r * k * cos(2 * pi * q / 12), 0.56 + r * k * sin(2 * pi * q / 12)) for q in range(12)]
            a, b = ring(x0, 1), ring(x1, 0.55)
            for q in range(12):
                f = [a[q], a[(q + 1) % 12], b[(q + 1) % 12], b[q]]
                p.face("primary", f[::-1] if x1 > x0 else f, shade=WEATHERED * 0.9)
            p.face("primary", b if x1 > x0 else b[::-1], shade=WEATHERED * 0.8)
        for x in (1.2, 2.8):
            p.tube("accent" if i == 1 else "secondary", [(x - 0.10, y, 0.56), (x + 0.10, y, 0.56)], r + 0.03, 12)
    for x in (1.2, 2.8):
        p.box("secondary", (x - 0.12, x + 0.12), (0.2, 3.8), (0.08, 0.34), 0.03, skip="d")


@piece("roof.walk.4", (4, 1, 1), "Roof path of grating with a low lit rail", ("light",))
def _(p):
    p.box("metal", (0, 4), (0.08, 0.92), (0.0, 0.10), 0.02, skip="dlr", shade=STEEL * 0.8)
    for i in range(16):
        p.box("dark", (i * 0.25 + 0.05, i * 0.25 + 0.16), (0.18, 0.82), (0.098, 0.104), 0, skip="d")
    p.tube("yellow", [(0, 0.90, 0.62), (4, 0.90, 0.62)], 0.035, 6, caps=False)
    for x in (0.5, 2.5):
        p.tube("yellow", [(x, 0.90, 0.08), (x, 0.90, 0.62)], 0.03, 6)
    p.box("emit_b", (1.2, 1.8), (0.86, 0.93), (0.10, 0.16), 0, skip="d")


@piece("roof.lamp", (0, 0, 2), "Small lamp post that lights a patch of roof", ("light",))
def _(p):
    p.prism("metal", octagon(-0.2, -0.2, 0.2, 0.2, 0.07), 0, 0.16, "z", 0.02, 1, STEEL, skip_ends="0")
    p.cylinder("secondary", (0, 0), 0.07, (0.14, 1.5), 8, 0.01)
    p.box("secondary", (-0.30, 0.30), (-0.42, 0.10), (1.46, 1.60), 0.03)
    p.box("emit_b", (-0.24, 0.24), (-0.38, 0.0), (1.445, 1.465), 0, skip="u")
    p.light(0, -0.3, 1.3, "emit_b", 30, 0.3)


# ---- mounts for ship components ---------------------------------------------------------------------------
CELLS = {"sm": 1, "md": 2, "lg": 3, "xl": 4}
for size, n in CELLS.items():

    @piece(f"roof.mount.fixed.{size}", (n, n, 0.4), f"Fixed roof frame for a ship component of size {size.upper()}")
    def _(p, n=n, size=size):
        slab(p, "metal", 0.04, 0.04, n - 0.04, n - 0.04, n * 0.14, 0, 0.16, 0.03, GRAPHITE * 1.3)
        c, i = n * 0.14, 0.12 + n * 0.03
        out, inn = octagon(0.10, 0.10, n - 0.10, n - 0.10, c), octagon(0.10 + i, 0.10 + i, n - 0.10 - i, n - 0.10 - i, c * 0.8)
        for k in range(8):
            j = (k + 1) % 8
            p.prism("secondary", [out[k], out[j], inn[j], inn[k]], 0.12, 0.34, "z", 0.03, 1, skip_ends="0")
        for x, y in ((n / 2, 0.10 + i / 2), (n / 2, n - 0.10 - i / 2), (0.10 + i / 2, n / 2), (n - 0.10 - i / 2, n / 2)):
            p.box("yellow", (x - 0.07, x + 0.07), (y - 0.07, y + 0.07), (0.33, 0.37), 0.01, skip="d")
        p.socket(f"mount.roof.fixed.{size}", n / 2, n / 2, 0.16, [n, n])

for size in ("md", "lg", "xl"):

    @piece(f"roof.mount.turret.{size}", (CELLS[size], CELLS[size], 0.6), f"Turret ring for a {size.upper()} frame: takes a gun one size smaller. A plinth of the same plates can stand below it")
    def _(p, n=CELLS[size], size=size):
        c, r = n / 2, n / 2 - 0.14
        slab(p, "metal", 0.04, 0.04, n - 0.04, n - 0.04, n * 0.26, 0, 0.18, 0.04, GRAPHITE * 1.2)
        k = r * 0.80
        p.lathe("primary", [(r - 0.02, 0.16), (r - 0.02, 0.36), (r - 0.10, 0.46), (k + 0.04, 0.46), (k, 0.40)], (c, c), 28, shade=WEATHERED * 1.1, sharp=0.6)
        p.lathe("metal", [(k, 0.34), (k - 0.02, 0.52), (k - 0.08, 0.58), (0, 0.58)], (c, c), 24, shade=STEEL)
        for q in range(12):
            a = 2 * pi * q / 12
            ring = r - 0.02 - (r - k) * 0.5
            p.flat("yellow", [(c + (ring + s * (r - k) * 0.28) * cos(a + d), c + (ring + s * (r - k) * 0.28) * sin(a + d)) for s, d in ((-1, 0), (1, 0.07), (1, 0.20), (-1, 0.13))], 0, 0, 0.464, "top")
        p.socket(f"mount.roof.turret.{size}", c, c, 0.58, [n, n])


@piece("roof.turret.tower", (6, 6, 3), "Armoured foot that lifts a turret ring above the roofs round it", ("light",))
def _(p):
    p.prism("secondary", octagon(0.1, 0.1, 5.9, 5.9, 1.5), 0, 0.5, "z", 0.08, 1, skip_ends="0")
    base, top = octagon(0.35, 0.35, 5.65, 5.65, 1.4), octagon(0.95, 0.95, 5.05, 5.05, 1.1)
    for i in range(8):
        j = (i + 1) % 8
        a, b, c, d = base[i], base[j], top[j], top[i]
        mix = lambda u, v, t: (u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t)
        p.face("metal", [(*a, 0.5), (*b, 0.5), (*c, 2.5), (*d, 2.5)], shade=GRAPHITE)
        q = [(*mix(a, b, 0.06), 0.62), (*mix(a, b, 0.94), 0.62), (*mix(d, c, 0.94), 2.38), (*mix(d, c, 0.06), 2.38)]
        ox, oy = (b[1] - a[1]), -(b[0] - a[0])
        L = (ox * ox + oy * oy) ** 0.5
        out = [(x + ox / L * 0.10, y + oy / L * 0.10, z) for x, y, z in q]
        p.face("primary", out, shade=WEATHERED if i % 2 else WEATHERED * 0.85)
        for u in range(4):
            v = (u + 1) % 4
            p.face("primary", [q[u], q[v], out[v], out[u]], shade=WEATHERED * 0.7)
    p.prism("secondary", octagon(0.80, 0.80, 5.2, 5.2, 1.2), 2.45, 2.75, "z", 0.06, 1, skip_ends="0")
    p.prism("emit_b", octagon(0.785, 0.785, 5.215, 5.215, 1.2), 2.56, 2.62, "z", 0, 1, 0.4, skip_ends="01")
    p.socket("mount.frame", 3, 3, 2.75, [4, 4])


# ---- roof glass -------------------------------------------------------------------------------------------
@piece("roof.glass.4x4", (4, 4, 1), "Roof glass on the grid: four panes over a dark frame; any number lie side by side")
def _(p):
    for x0, x1, y0, y1 in ((0, 4, 0, 0.14), (0, 4, 3.86, 4), (0, 0.14, 0.14, 3.86), (3.86, 4, 0.14, 3.86)):
        p.box("secondary", (x0, x1), (y0, y1), (-0.1, 0.30), 0.03, skip="d")
    p.box("secondary", (1.95, 2.05), (0.14, 3.86), (0.0, 0.52), 0.015, skip="dfb")
    for x0, x1, z0, z1 in ((0.14, 1.95, 0.18, 0.46), (2.05, 3.86, 0.46, 0.18)):
        p.pane([(x0, 0.14, z0), (x1, 0.14, z1), (x1, 3.86, z1), (x0, 3.86, z0)])
    for y in (1.38, 2.62):
        for x0, x1, z0, z1 in ((0.14, 1.95, 0.20, 0.48), (2.05, 3.86, 0.48, 0.20)):
            p.face("secondary", [(x0, y - 0.04, z0), (x1, y - 0.04, z1), (x1, y + 0.04, z1), (x0, y + 0.04, z0)])


@piece("roof.glass.edge.4", (4, 1, 1), "Armoured curb round roof glass, on the outside of its edge", ("light",))
def _(p):
    p.prism("primary", [(0.0, 0.0), (0.98, 0.0), (0.98, 0.18), (0.62, 0.62), (0.0, 0.62)], 0.04, 3.96, "x", 0.05, 1, WEATHERED * 1.05)
    p.box("metal", (0, 4), (0.05, 0.6), (0, 0.5), 0, skip="du", shade=GRAPHITE)
    p.box("emit_b", (1.4, 2.6), (0.985, 1.0), (0.05, 0.11), 0, skip="f")


@piece("roof.dome.quarter", (18, 18, 12), "Quarter of a great dome, 36 m across: panes between ribs on an armoured ring. Stretch it to an oval", ("light",))
def _(p):
    p.calm = True
    R, H, n, m = 16.2, 8.6, 5, 9
    p.prism("metal", sector(R - 0.3, 17.9, 0, pi / 2, 18), 0, 0.5, "z", 0.06, 1, GRAPHITE * 1.3)
    for i in range(9):
        a0, a1 = radians(10 * i + 0.4), radians(10 * i + 9.6)
        p.prism("primary", sector(R + 0.2, 17.5, a0, a1, 3), 0.44, 1.35, "z", 0.14, 1, WEATHERED * (1.05 if i % 3 else 0.9), skip_ends="0")
        mid = radians(10 * i + 5)
        p.prism("emit_b", sector(17.49, 17.54, mid - 0.05, mid + 0.05, 2), 0.72, 0.90, "z", 0)
        if i % 3 == 1:
            p.light(18.2 * cos(mid), 18.2 * sin(mid), 0.8, "emit_b", 60, 0.6)
    # Corner of the square roof outside the ring, in small faces so that the ring lamps fade out over it.
    edge = lambda a, t: tuple(v * (17.8 + (18 / max(cos(a), sin(a)) - 17.8) * t) for v in (cos(a), sin(a)))
    for i in range(12):
        a, b = pi / 24 * i, pi / 24 * (i + 1)
        for k in range(4):
            p.face("metal", [(*edge(x, t / 4), 0.02) for x, t in ((a, k), (a, k + 1), (b, k + 1), (b, k))], shade=G * 0.85)
    ring = lambda k: (R * cos(pi / 2 * k / (n + 0.7)), 1.1 + H * sin(pi / 2 * k / (n + 0.7)))
    for k in range(n):
        (r0, z0), (r1, z1) = ring(k), ring(k + 1)
        for j in range(m):
            a, b = pi / 2 * j / m, pi / 2 * (j + 1) / m
            p.pane([(r0 * cos(a), r0 * sin(a), z0), (r0 * cos(b), r0 * sin(b), z0), (r1 * cos(b), r1 * sin(b), z1), (r1 * cos(a), r1 * sin(a), z1)])
        p.tube("metal", [(r1 * cos(pi / 2 * j / m), r1 * sin(pi / 2 * j / m), z1) for j in range(m + 1)], 0.09, 6, shade=GRAPHITE * 1.8, caps=False)
    for j in range(m):
        a = pi / 2 * j / m
        p.tube("secondary" if j % 3 == 0 else "metal", [(ring(k)[0] * cos(a), ring(k)[0] * sin(a), ring(k)[1]) for k in range(n + 1)], 0.24 if j % 3 == 0 else 0.08, 6, caps=False,
               shade=1 if j % 3 == 0 else GRAPHITE * 1.8)
    r, z = ring(n)
    fan = lambda s, c=10: [(0, 0)] + [(s * cos(pi / 2 * j / c), s * sin(pi / 2 * j / c)) for j in range(c + 1)]
    p.prism("secondary", fan(r + 0.35), z - 0.2, z + 0.40, "z", 0.08, 1)
    p.prism("primary", fan(r - 0.5), z + 0.36, z + 0.62, "z", 0.06, 1, WEATHERED * 1.1, skip_ends="0")
    p.prism("emit_b", sector(r + 0.345, r + 0.37, 0.3, pi / 2 - 0.3, 5), z + 0.02, z + 0.14, "z", 0)


# ---- large forms for wide roofs: streets that divide a roof into fields, and one big thing per field -------------
def big_plate(p, slot, w, d, shade=1.0, lift=0.0):
    """One plate as large as it can be: a wide soft edge, two long seams, nothing else."""
    cut = 0.62 if min(w, d) < 8 else 0.95
    slab(p, "metal", 0.06, 0.06, w - 0.06, d - 0.06, cut, 0, 0.16, 0.04, GRAPHITE * 1.5)
    slab(p, slot, 0.18, 0.18, w - 0.18, d - 0.18, cut - 0.03, 0.14, 0.46 + lift, 0.10, shade)
    z = 0.462 + lift
    if w >= 16:
        p.flat("dark", [(w / 2 - 0.05, 0.4), (w / 2 + 0.05, 0.4), (w / 2 + 0.05, d - 0.4), (w / 2 - 0.05, d - 0.4)], 0, 0, z, "top")
    if d >= 16:
        p.flat("dark", [(0.4, d / 2 - 0.05), (w - 0.4, d / 2 - 0.05), (w - 0.4, d / 2 + 0.05), (0.4, d / 2 + 0.05)], 0, 0, z, "top")


for tone, slot, note in (("dark", "secondary", "in the faction's second colour"), ("steel", "metal", "in graphite")):
    for w, d in ((16, 8), (8, 16), (8, 8), (8, 4), (4, 8), (4, 4)):

        @piece(f"roof.armour.{tone}.{w}x{d}", (w, d, 1), f"Roof plate {note}")
        def _(p, w=w, d=d, slot=slot):
            big_plate(p, slot, w, d, 1.0 if slot == "secondary" else GRAPHITE * 2.4)

for w, d in ((16, 16), (16, 8), (8, 16)):

    @piece(f"roof.armour.{w}x{d}", (w, d, 1), "Giant armour plate with a single seam")
    def _(p, w=w, d=d):
        big_plate(p, "primary", w, d, WEATHERED)


@piece("roof.armour.mark.8x8", (8, 8, 1), "Very large armour plate with a broad field in the faction's colour")
def _(p):
    slab(p, "metal", 0.06, 0.06, 7.94, 7.94, 0.52, 0, 0.16, 0.04, GRAPHITE * 1.5)
    slab(p, "primary", 0.18, 0.18, 7.82, 7.82, 0.50, 0.14, 0.44, 0.09, WEATHERED * 1.12)
    for i, w in enumerate((1.5, 0.8, 0.4)):
        x = 0.9 + (0, 2.1, 3.5)[i]
        p.flat("accent", [(x, 0.8), (x + w, 0.8), (x + w + 2.2, 7.2), (x + 2.2, 7.2)], 0, 0, 0.446, "top")


def grating(p, x0, x1, y0, y1, z, along="x", n=6):
    """Dark gap under a few broad slats."""
    p.box("dark", (x0, x1), (y0, y1), (z - 0.02, z), 0, skip="dlrfb")
    span = (y1 - y0) if along == "x" else (x1 - x0)
    for i in range(n):
        a = i * span / n + span * 0.18 / n
        b = a + span * 0.55 / n
        if along == "x":
            p.box("metal", (x0, x1), (y0 + a, y0 + b), (z, z + 0.05), 0, skip="dlr", shade=GRAPHITE * 1.9)
        else:
            p.box("metal", (x0 + a, x0 + b), (y0, y1), (z, z + 0.05), 0, skip="dfb", shade=GRAPHITE * 1.9)


def lane(p, turned):
    """A street 4 m long between two fields: path, pipes, a low lamp."""
    q = (lambda x, y: (y, x)) if turned else (lambda x, y: (x, y))

    def box(slot, x, y, z, bevel=0.0, shade=1.0, skip="d"):
        a, b = q(x, y)
        ends = "dfb" if turned else "dlr"
        p.box(slot, a, b, z, bevel, 1, shade, skip=ends if skip == "ends" else skip)

    box("metal", (0, 4), (0, 4), (-0.10, 0.0), shade=GRAPHITE * 0.62, skip="ends")
    for y in ((0.06, 0.34), (3.66, 3.94)):
        box("secondary", (0, 4), y, (0, 0.30), 0.0, skip="ends")
    if turned:
        grating(p, 1.95, 3.25, 0, 4, 0.02, "y", 5)
    else:
        grating(p, 0, 4, 1.95, 3.25, 0.02, "x", 5)
    for y, z, r, slot, shade in ((0.80, 0.30, 0.19, "accent", 1), (1.30, 0.24, 0.13, "metal", 0.62)):
        ends = [(*q(0, y), z), (*q(4, y), z)]
        p.tube(slot, ends, r, 8, caps=False, shade=shade)
    box("metal", (1.75, 2.10), (0.50, 1.55), (0, 0.50), 0.03, STEEL)
    for x in (0.45, 3.55):
        box("dark", (x - 0.3, x + 0.3), (3.40, 3.60), (0.0, 0.20))
    box("emit_b", (3.32, 3.78), (3.44, 3.56), (0.19, 0.235))
    x, y = q(3.55, 3.4)
    p.light(x, y, 0.9, "emit_b", 9, 0.3)


@piece("roof.street.x.4", (4, 4, 0), "Street between two roof fields, running east and west: path, pipes and a low lamp", ("light",))
def _(p):
    lane(p, False)


@piece("roof.street.y.4", (4, 4, 0), "Street between two roof fields, running north and south", ("light",))
def _(p):
    lane(p, True)


@piece("roof.street.cross", (4, 4, 1), "Where two streets meet: a round hatch on a graphite pad", ("light",))
def _(p):
    p.box("metal", (0, 4), (0, 4), (-0.10, 0), 0, skip="dlrfb", shade=GRAPHITE * 0.62)
    slab(p, "metal", 0.35, 0.35, 3.65, 3.65, 0.95, 0, 0.22, 0.05, STEEL * 0.8)
    p.lathe("secondary", [(1.30, 0.20), (1.30, 0.48), (1.16, 0.60), (0.95, 0.60)], (2, 2), 20, sharp=0.5)
    p.lathe("primary", [(0.92, 0.50), (0.84, 0.66), (0.0, 0.74)], (2, 2), 20, shade=WEATHERED * 1.2, sharp=0.5)
    p.box("accent", (1.86, 2.14), (1.3, 2.7), (0.70, 0.78), 0.02, skip="d")


def louvre_front(p, x0, x1, z0, z1, y, n):
    p.flat("dark", [(x0, z0), (x1, z0), (x1, z1), (x0, z1)], 0, y, 0)
    for i in range(n):
        z = z0 + (i + 0.25) * (z1 - z0) / n
        p.box("metal", (x0, x1), (y - 0.10, y), (z, z + (z1 - z0) / n * 0.45), 0, skip="blr", shade=STEEL)


def fan(p, x, y, r, z):
    n = 16 if p.lod else 28
    p.lathe("metal", [(r + 0.22, z - 0.05), (r + 0.22, z + 0.22), (r + 0.10, z + 0.34), (r, z + 0.22), (r, z - 0.02)], (x, y), n, shade=STEEL, sharp=0.6)
    p.flat("dark", [(x + r * cos(2 * pi * i / n), y + r * sin(2 * pi * i / n)) for i in range(n)], 0, 0, z + 0.01, "top")
    for k in range(7):
        a = 2 * pi * k / 7
        q = [(0.16 * r, a - 0.4), (0.96 * r, a - 0.06), (0.96 * r, a + 0.36), (0.16 * r, a + 0.4)]
        p.flat("metal", [(x + s * cos(t), y + s * sin(t)) for s, t in q], 0, 0, z + 0.08, "top", 0.46)
    p.cylinder("accent", (x, y), 0.20 * r, (z + 0.04, z + 0.24), 12, 0.03)


def house(p, x0, y0, x1, y1, h, cut=0.8):
    """The body of a roof house: graphite foot, dark walls that lean in, a pale roof plate over a dark edge."""
    slab(p, "metal", x0 - 0.22, y0 - 0.22, x1 + 0.22, y1 + 0.22, cut, 0, 0.24, 0.05, GRAPHITE * 1.4)
    slab(p, "primary", x0 + 0.15, y0 + 0.15, x1 - 0.15, y1 - 0.15, cut, 0.2, h - 0.5, 0.04, WEATHERED * 1.1)
    slab(p, "secondary", x0, y0, x1, y1, cut, h - 0.56, h - 0.06, 0.10)
    slab(p, "primary", x0 + 0.32, y0 + 0.32, x1 - 0.32, y1 - 0.32, cut, h - 0.08, h + 0.10, 0.05, WEATHERED * 1.2)


@piece("roof.house.8x8", (8, 8, 3), "Plant house with one great fan: the largest thing on a roof", ("light",))
def _(p):
    house(p, 0.5, 0.5, 7.5, 7.5, 2.5, 1.2)
    fan(p, 4, 4.3, 2.15, 2.6)
    louvre_front(p, 2.1, 5.9, 0.42, 1.72, 0.62, 4)
    for x in (1.75, 6.25):
        p.box("secondary", (x - 0.16, x + 0.16), (0.42, 0.70), (0.2, 1.95), 0.03, 1, skip="db")
    for i in range(3):
        x = 2.75 + i * 0.75
        p.flat("accent", [(x, 1.02), (x + 0.42, 1.02), (x + 0.72, 1.62), (x + 0.30, 1.62)], 0, 0, 2.604, "top")
    bar_lamp(p, 3.2, 4.8, 2.2, 0.5)
    p.light(4, -0.2, 1.9, "emit_b", 22, 0.4)
    for x in (0.9, 7.1):
        p.tube("metal", [(x, 7.0, 0.1), (x, 7.0, 3.3)], 0.10, 8, shade=0.6)


@piece("roof.house.8x4", (8, 4, 2), "Long low plant house with intakes, a door and the faction's hashes", ("light",))
def _(p):
    house(p, 0.4, 0.5, 7.6, 3.5, 1.9, 0.6)
    louvre_front(p, 0.95 + 0.4, 3.4, 0.38, 1.18, 0.62, 3)
    p.box("secondary", (4.35, 5.45), (0.46, 0.66), (0.2, 1.32), 0.03, 1, skip="db")
    p.box("metal", (4.50, 5.30), (0.40, 0.5), (0.24, 1.20), 0.02, 1, skip="db", shade=STEEL * 1.2)
    p.box("accent", (5.75, 6.9), (0.60, 0.68), (0.80, 1.0), 0, skip="db")
    for x in (2.0, 3.6):
        fan(p, x, 2.05, 0.60, 1.98)
    for i in range(3):
        x = 4.7 + i * 0.62
        p.flat("accent", [(x, 1.0), (x + 0.36, 1.0), (x + 1.02, 3.0), (x + 0.66, 3.0)], 0, 0, 2.004, "top")
    bar_lamp(p, 4.5, 5.3, 1.62, 0.5)
    p.light(4.9, -0.2, 1.4, "emit_b", 14, 0.3)


@piece("roof.cooler.8x4", (8, 4, 1), "Bank of cooling fins, tilted to the south, between two headers in the faction's colour")
def _(p):
    slab(p, "metal", 0.10, 0.10, 7.9, 3.9, 0.45, 0, 0.20, 0.05, GRAPHITE * 1.3)
    for a, b in ((0.35, 3.85), (4.15, 7.65)):
        p.prism("secondary", [(0.45, 0.18), (3.55, 0.18), (3.55, 1.02), (3.30, 1.10), (0.62, 0.52), (0.45, 0.40)], a, b, "x", 0.05, 1)
        n = 9
        for i in range(n):
            x = a + 0.3 + i * (b - a - 0.6) / (n - 1)
            p.prism("primary", [(0.70, 0.50), (3.22, 1.05), (3.22, 1.27), (0.70, 0.72)], x - 0.055, x + 0.055, "x", 0, 1, WEATHERED * 1.15)
        p.tube("accent", [(a - 0.05, 3.40, 1.22), (b + 0.05, 3.40, 1.22)], 0.17, 9)
        p.tube("accent", [(a - 0.05, 0.52, 0.55), (b + 0.05, 0.52, 0.55)], 0.13, 8)


@piece("roof.ridge.8x4", (8, 4, 2), "Long roof window over a lit hall: warm panes between dark ribs", ("light",))
def _(p):
    slab(p, "metal", 0.06, 0.06, 7.94, 3.94, 0.5, 0, 0.18, 0.05, GRAPHITE * 1.5)
    slab(p, "primary", 0.30, 0.30, 7.70, 3.70, 0.5, 0.15, 0.62, 0.09, WEATHERED * 1.15)
    slab(p, "secondary", 0.75, 0.70, 7.25, 3.30, 0.3, 0.55, 0.72, 0.03)
    low, high = 0.70, 1.55
    for y0, y1 in ((0.85, 1.75), (3.15, 2.25)):
        for i in range(4):
            a, b = 1.0 + i * 1.5, 2.5 + i * 1.5
            at = lambda x, t: (x, y0 + (y1 - y0) * t, low + (high - low) * t)
            # A picture of the hall below: lit floor, a dark gallery, the wall behind it.
            for t0, t1, slot, shade in ((0.0, 0.34, "in.lamp", 0.62), (0.34, 0.44, "in.dark", 1.0), (0.44, 1.0, "in.wall", 1.25 - 0.18 * (i % 2))):
                q = [at(a, t0), at(b, t0), at(b, t1), at(a, t1)]
                p.face(slot, q if y0 < y1 else q[::-1], shade=shade)
        for i in range(5):
            x = 1.0 + i * 1.5
            p.tube("secondary", [(x, y0, low + 0.02), (x, y1, high + 0.02)], 0.07, 4, caps=False)
    for x, s in ((1.0, 1), (7.0, -1)):
        q = [(x, 0.85, low), (x, 1.75, high), (x, 2.25, high), (x, 3.15, low)]
        p.face("secondary", q if s > 0 else q[::-1])
    p.box("secondary", (0.9, 7.1), (1.66, 2.34), (high - 0.04, high + 0.10), 0.04, 1, skip="d")
    p.light(4, -0.1, 1.9, "interior", 30, 0.6)


# ---- landmarks: one on each very large roof, seen from as far as the station itself ------------------------------
@piece("roof.landmark.turbine", (16, 12, 6), "Two great turbines in one armoured housing", ("light",))
def _(p):
    slab(p, "metal", 0.2, 0.2, 15.8, 11.8, 1.8, 0, 0.35, 0.08, GRAPHITE * 1.4)
    slab(p, "primary", 0.9, 0.9, 15.1, 11.1, 1.7, 0.3, 2.4, 0.08, WEATHERED * 1.15)
    slab(p, "secondary", 0.6, 0.6, 15.4, 11.4, 1.8, 2.3, 3.5, 0.18)
    for x in (4.35, 11.65):
        fan(p, x, 6.2, 3.0, 3.6)
        slab(p, "secondary", x - 0.5, 6.2 - 0.35, x + 0.5, 6.2 + 0.35, 0.2, 3.9, 4.25, 0.06)
    louvre_front(p, 2.4, 6.6, 0.55, 2.0, 0.88, 4)
    louvre_front(p, 9.4, 13.6, 0.55, 2.0, 0.88, 4)
    for i in range(3):
        x = 7.05 + i * 0.62
        p.flat("accent", [(x, 1.1), (x + 0.36, 1.1), (x + 0.86, 2.5), (x + 0.50, 2.5)], 0, 0, 3.505, "top")
    p.box("accent", (0.62, 15.38), (0.52, 0.7), (2.68, 2.95), 0, skip="dblr")
    bar_lamp(p, 7.2, 8.8, 1.7, 0.86)
    p.light(8, -0.4, 1.8, "emit_b", 40, 0.6)


@piece("roof.landmark.dish", (12, 12, 8), "Great tracking dish, ten metres across, on an armoured turntable", ("light",))
def _(p):
    slab(p, "metal", 0.3, 0.3, 11.7, 11.7, 2.6, 0, 0.35, 0.08, GRAPHITE * 1.4)
    slab(p, "secondary", 1.2, 1.2, 10.8, 10.8, 2.6, 0.3, 1.1, 0.14)
    p.lathe("primary", [(3.4, 1.05), (3.4, 1.55), (3.1, 1.80), (0, 1.80)], (6, 6), 28, shade=WEATHERED * 1.15, sharp=0.5)
    for side in (-1, 1):
        p.prism("secondary", [(4.6, 1.7), (7.4, 1.7), (6.5, 4.2), (5.5, 4.2)], 6 + side * 1.9 - 0.35, 6 + side * 1.9 + 0.35, "x", 0.1, 1)
    with p.at(6, 6.1, 3.9, 0, 0.62):
        n = 20 if p.lod else 36
        p.lathe("primary", [(0.0, 0.0), (2.2, 0.28), (4.2, 1.05), (5.0, 1.55)], (0, 0), n, shade=WEATHERED * 1.5, sharp=0.2)
        p.lathe("secondary", [(5.0, 1.55), (5.12, 1.40), (4.3, 0.75), (2.2, -0.15), (0, -0.4)], (0, 0), n, sharp=0.2)
        p.lathe("accent", [(4.98, 1.60), (5.16, 1.62), (5.16, 1.38)], (0, 0), n)
        for a in range(3):
            t = 2 * pi * a / 3 + pi / 2
            p.tube("metal", [(3.9 * cos(t), 3.9 * sin(t), 1.0), (0, 0, 4.3)], 0.10, 6, shade=0.6)
        p.cylinder("accent", (0, 0), 0.42, (4.0, 4.7), 12, 0.06)
    for x, y in ((1.8, 1.8), (10.2, 1.8)):
        p.box("emit_b", (x - 0.35, x + 0.35), (y - 0.06, y + 0.06), (1.10, 1.17), 0, skip="d")
    p.light(6, 0.4, 1.8, "emit_b", 30, 0.6)


@piece("roof.landmark.garden", (16, 12, 5), "Glasshouse: beds of green under a long vault of ribs, warm light inside", ("light",))
def _(p):
    slab(p, "metal", 0.2, 0.2, 15.8, 11.8, 1.4, 0, 0.30, 0.06, GRAPHITE * 1.4)
    slab(p, "primary", 0.7, 0.7, 15.3, 11.3, 1.3, 0.25, 1.15, 0.12, WEATHERED * 1.2)
    p.box("in.dark", (1.6, 14.4), (1.7, 10.3), (1.10, 1.18), 0, skip="d")
    p.box("in.lamp", (1.8, 14.2), (5.75, 6.25), (1.16, 1.22), 0, skip="d", shade=0.8)
    for row, y in enumerate((2.6, 4.6, 7.4, 9.4)):
        p.box("in.plant", (1.9, 14.1), (y - 0.80, y + 0.80), (1.16, 1.46), 0, skip="d", shade=0.42)
        count = 6 if p.lod else 9
        for i in range(count):
            x = 2.5 + i * 11.0 / (count - 1)
            r = 0.70 + 0.22 * ((i * 5 + row * 3) % 4) / 3
            z = 1.35 + r * 0.75
            p.lathe("in.plant", [(0, z - r * 0.8), (r, z - r * 0.1), (r * 0.72, z + r * 0.62), (0, z + r * 0.85)], (x, y), 7, shade=0.75 + 0.14 * ((i + row * 2) % 4), sharp=0.2)
    half, high = 4.55, 2.6
    curve = lambda t: (6 - half * cos(pi * t), 1.15 + high * sin(pi * t))
    for i in range(9):
        x = 1.5 + i * 13.0 / 8
        p.tube("secondary", [(x, *curve(k / 8)) for k in range(9)], 0.13 if i % 4 else 0.24, 6, caps=False)
    for t in (0.22, 0.5, 0.78):
        y, z = curve(t)
        p.tube("secondary", [(1.5, y, z), (14.5, y, z)], 0.10 if t != 0.5 else 0.2, 6, caps=False)
    for x in (4.0, 12.0):
        p.light(x, 6, 3.2, "interior", 60, 1.0)
