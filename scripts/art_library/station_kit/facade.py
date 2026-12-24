"""The outside of a station as large blocks, one or two decks tall, on one frame for every faction.

A block stands on the wall line Y=0 and looks to -Y; Z=0 is the floor of its lowest deck. Piece names end in the
number of decks they cover (1 or 2). The frame is a base, a cornice, pylons and corners; between them stands a field:
glass with a shallow lit room behind it, plates, cabins, machinery or a berth code. Which block stands where, and how
wide, is decided by packages/render/src/station-kit/facade.ts.

Depths from the wall line: field 0.70, glass 0.95, base 1.70, cornice 1.90, pylons 2.15. Frames end 1 m before a
square corner, where a corner piece closes them."""

from math import cos, pi, sin, sqrt

from hull import louvres
from mesh import fillet
from structure import GRAPHITE, STEEL, octagon, piece

PALE = 0.90
GLASS, FIELD = -0.95, -0.70
FOOT = 0.35  # top of the base


def head(n):
    """Underside of the cornice."""
    return 5 * n - (1.15 if n == 1 else 1.45)


def top(n):
    return 5 * n - 0.10


def block(name, w, n, note, tags=()):
    def wrap(fn):
        piece(f"facade.{name}.{n}", (w, 0, 5 * n), "Outside block: " + note, tags)(lambda p: fn(p, n))
        return fn

    return wrap


def sloped(p, slot, side, x0, x1, bevel=0.05, shade=1.0, ends=""):
    """A solid with this side view (y, z) between two places along the wall."""
    p.prism(slot, side, x0, x1, "x", bevel, 1, shade, skip_ends=ends)


def hashes(p, x0, x1, z0, z1, y, count=3, slot="accent"):
    """The faction's slanted hashes on a flat front."""
    step, rise = (z1 - z0) / (count + 0.35), (x1 - x0) * 0.62
    for i in range(count):
        z = z0 + i * step
        p.flat(slot, [(x0, z), (x1, z + rise), (x1, min(z1, z + rise + step * 0.56)), (x0, z + step * 0.56)], 0, y, 0)


def lamp(p, x, y, z, w=0.9, slot="emit_a", watts=10):
    """One single lamp in a dark case. Lamps stand far apart; there is no light line."""
    p.box("dark", (x - w / 2 - 0.10, x + w / 2 + 0.10), (y - 0.05, y + 0.25), (z - 0.16, z + 0.16), 0.03, skip="b")
    p.box(slot, (x - w / 2, x + w / 2), (y - 0.085, y), (z - 0.085, z + 0.085), 0.02, skip="b")
    p.light(x, y - 0.5, z, slot, watts, 0.3)


# ---- base and cornice --------------------------------------------------------------------------------
BASE = [(-0.60, -1.10), (-1.15, -1.10), (-1.52, -0.72), (-1.52, -0.50), (-0.60, -0.50)]
BASE_TOP = [(-0.60, -0.46), (-1.62, -0.46), (-1.70, -0.38), (-1.70, -0.14), (-1.18, FOOT), (-0.60, FOOT)]
CROWN = 0.16  # the pale plates on the roof side stand this much above the roof


def cornice(n):
    h, t = head(n), top(n)
    return [(-0.30, h), (-1.02, h), (-1.90, h + 0.48), (-1.90, t - 0.36), (-1.62, t), (-0.30, t)]


for n in (1, 2):
    for w in (1, 2, 4):

        @block(f"base.{w}", w, n, "base plate")
        def _(p, n, w=w):
            sloped(p, "secondary", BASE, 0, w, 0, ends="01")
            sloped(p, "primary", BASE_TOP, 0.015, w - 0.015, 0.045, PALE)

        @block(f"cornice.{w}", w, n, "cornice: a deep dark edge under pale roof plates")
        def _(p, n, w=w):
            t = top(n)
            sloped(p, "secondary", cornice(n), 0, w, 0.0, ends="01")
            p.box("primary", (0.02, w - 0.02), (-1.52, 0.72), (t - 0.02, t + CROWN), 0.05, 1, PALE, skip="d")

    for w in (1, 2, 4):

        @block(f"mouth.{w}", w, n, "beam over the mouth of a bay: clear of what flies below it")
        def _(p, n, w=w):
            t = top(n)
            sloped(p, "secondary", [(0.30, t - 0.72), (-1.30, t - 0.72), (-1.90, t - 0.48), (-1.90, t - 0.36), (-1.62, t), (0.30, t)], 0, w, 0.0, ends="01")
            p.box("primary", (0.02, w - 0.02), (-1.52, 0.72), (t - 0.02, t + CROWN), 0.05, 1, PALE, skip="d")
            p.flat("yellow", [(0, t - 0.47), (w, t - 0.47), (w, t - 0.37), (0, t - 0.37)], 0, -1.912, 0)

    @block("base.vent.4", 4, n, "base plate with an air intake")
    def _(p, n):
        sloped(p, "secondary", BASE, 0, 4, 0, ends="01")
        for a, b in ((0.015, 0.95), (3.05, 3.985)):
            sloped(p, "primary", BASE_TOP, a, b, 0.045, PALE)
        sloped(p, "metal", [(-0.60, -0.46), (-1.50, -0.46), (-1.50, -0.20), (-1.02, 0.28), (-0.60, 0.28)], 0.95, 3.05, 0, GRAPHITE, ends="01")
        for i in range(7):
            x = 1.10 + i * 0.30
            sloped(p, "metal", [(-1.40, -0.44), (-1.64, -0.44), (-1.64, -0.20), (-1.08, 0.33), (-1.00, 0.33)], x - 0.035, x + 0.035, 0, STEEL)

    @block("base.lamp.2", 2, n, "base plate with a single lamp", ("light",))
    def _(p, n):
        sloped(p, "secondary", BASE, 0, 2, 0, ends="01")
        sloped(p, "primary", BASE_TOP, 0.015, 1.985, 0.045, PALE)
        lamp(p, 1.0, -1.52, -0.66, 0.9, watts=6)

    @block("cornice.lamp.2", 2, n, "cornice with a single lamp", ("light",))
    def _(p, n):
        t, m = top(n), (head(n) + 0.48 + top(n) - 0.36) / 2
        sloped(p, "secondary", cornice(n), 0, 2, 0.0, ends="01")
        p.box("primary", (0.02, 1.98), (-1.52, 0.72), (t - 0.02, t + CROWN), 0.05, 1, PALE, skip="d")
        lamp(p, 1.0, -1.90, m, 1.0)

    @block("cornice.box.2", 2, n, "cornice with a raised roof plate and a vent")
    def _(p, n):
        t = top(n)
        sloped(p, "secondary", cornice(n), 0, 2, 0.0, ends="01")
        p.box("primary", (0.02, 1.98), (-1.52, 0.72), (t - 0.02, t + CROWN + 0.16), 0.06, 1, PALE * 1.06, skip="d")
        p.box("metal", (0.35, 1.65), (-1.05, 0.25), (t + CROWN + 0.10, t + CROWN + 0.24), 0.03, 1, STEEL, skip="d")
        for i in range(5):
            p.box("dark", (0.48 + i * 0.22, 0.60 + i * 0.22), (-0.92, 0.12), (t + CROWN + 0.22, t + CROWN + 0.255), 0, skip="d")


    @block("cornice.mark.4", 4, n, "cornice with the faction's hashes on its roof plate")
    def _(p, n):
        t = top(n)
        sloped(p, "secondary", cornice(n), 0, 4, 0.0, ends="01")
        p.box("primary", (0.02, 3.98), (-1.52, 0.72), (t - 0.02, t + CROWN), 0.05, 1, PALE * 1.06, skip="d")
        for i in range(3):
            x = 0.55 + i * 0.95
            p.flat("accent", [(x, -1.20), (x + 0.50, -1.20), (x + 1.05, 0.40), (x + 0.55, 0.40)], 0, 0, t + CROWN + 0.012, "floor")


# ---- pylons and buttresses ---------------------------------------------------------------------------
def spine(n, out=0.0):
    """Side view of a pylon: a heavy foot, a slim shaft that leans back, a head that carries the cornice."""
    h = head(n)
    k = 1.0 if n == 2 else 0.62
    return [(-0.45, -1.16), (-1.55 - out, -1.16), (-2.05 - out, -0.72), (-2.05 - out, 0.45 * k), (-1.36 - out, 2.0 * k), (-1.22 - out, h - 1.35 * k), (-1.98 - out, h + 0.30),
            (-1.98 - out, top(n) - 0.42), (-1.66 - out, top(n) + 0.06), (-0.45, top(n) + 0.06)]


def shaft_front(n, z, out=0.0):
    """Where the front of a shaft is at a height."""
    k = 1.0 if n == 2 else 0.62
    z0, z1 = 2.0 * k, head(n) - 1.35 * k
    return -1.36 - out + 0.14 * (z - z0) / (z1 - z0)


def pylon(p, n, x0, x1, print_=True):
    w, k = x1 - x0, 1.0 if n == 2 else 0.62
    cheek = min(0.42, w * 0.2)
    for a, b in ((x0, x0 + cheek), (x1 - cheek, x1)):
        sloped(p, "secondary", spine(n), a, b, 0.05)
    a, b = x0 + cheek + 0.02, x1 - cheek - 0.02
    z0, z1 = 2.0 * k, head(n) - 1.35 * k
    # The pale blade between the cheeks, in three pieces: foot, shaft and head.
    sloped(p, "primary", [(-0.8, -0.55), (-2.0, -0.55), (-2.12, -0.42), (-2.12, 0.48 * k), (-1.47, 1.92 * k), (-0.8, 1.92 * k)], a, b, 0.045, PALE)
    f0, f1 = shaft_front(n, z0, 0.07), shaft_front(n, z1, 0.07)
    sloped(p, "primary", [(-0.8, z0), (f0, z0), (f1, z1), (-0.8, z1)], a, b, 0.045, PALE * 1.05)
    sloped(p, "secondary", [(-0.8, z1 + 0.08), (f1 + 0.05, z1 + 0.08), (-1.92, head(n) + 0.32), (-1.92, top(n) - 0.45), (-0.8, top(n) - 0.1)], a, b, 0.03)
    if print_:
        # Slanted hashes that follow the lean of the shaft.
        hi, lo = z1 - 0.25 * k, z0 + (z1 - z0) * (0.42 if n == 2 else 0.30)
        count = 3 if n == 2 else 2
        step, rise = (hi - lo) / count, (b - a) * 0.55
        put = lambda x, z: (x, shaft_front(n, z, 0.07) - 0.012, z)
        for i in range(count):
            z = lo + i * step
            q = [(a + 0.08, z), (b - 0.08, z + rise * 0.9), (b - 0.08, min(hi, z + rise * 0.9 + step * 0.5)), (a + 0.08, min(hi, z + step * 0.5))]
            p.face("accent", [put(*v) for v in q])
    m = (a + b) / 2
    s = min(0.34, (b - a) * 0.3)
    p.box("dark", (m - s, m + s), (-2.135, -2.05), (-0.32, 0.32 * k), 0.02, skip="b")
    for i in range(3):
        p.box("metal", (m - s + 0.05, m + s - 0.05), (-2.15, -2.12), (-0.24 + i * 0.17 * k, -0.15 + i * 0.17 * k), 0, skip="b", shade=STEEL)


for n in (1, 2):

    @block("pylon", 2, n, "pylon between two blocks: heavy foot, leaning shaft with the faction's hashes, head round the cornice")
    def _(p, n):
        pylon(p, n, 0, 2)

    @block("pylon.plain", 2, n, "pylon without hashes, with a slim lamp", ("light",))
    def _(p, n):
        pylon(p, n, 0, 2, False)
        k = 1.0 if n == 2 else 0.62
        a, b = 2.6 * k, 2.6 * k + (2.4 if n == 2 else 0.9)
        y = shaft_front(n, a, 0.07) - 0.02
        p.box("dark", (0.86, 1.14), (y - 0.02, y + 0.12), (a - 0.12, b + 0.12), 0.02, skip="b")
        p.box("emit_b", (0.93, 1.07), (y - 0.045, y), (a, b), 0.015, skip="b")
        p.light(1.0, y - 0.6, (a + b) / 2, "emit_b", 9, 0.4)

    for flip in (0, 1):

        @block("buttress" + (".l" if flip else ".r"), 4, n, "raked arm from the cornice down to the base, across the glass")
        def _(p, n, flip=flip):
            h, k = head(n), 1.0 if n == 2 else 0.62
            run, wide = (2.7, 1.25) if n == 2 else (1.7, 1.0)
            X = (lambda x: 4 - x) if flip else (lambda x: x)
            at = lambda t: 0.25 + run * (1 - t)  # left edge of the arm at a share of its height
            z0, z1 = 0.55 * k, h + 0.2

            def arm(slot, t0, t1, inset, y0, y1, bevel, shade=1.0):
                za, zb = z0 + (z1 - z0) * t0, z0 + (z1 - z0) * t1
                pts = [(at(t0) + inset, za), (at(t0) + wide - inset, za), (at(t1) + wide - inset, zb), (at(t1) + inset, zb)]
                pts = [(X(x), z) for x, z in pts]
                p.prism(slot, pts, y0, y1, "y", bevel, 1, shade, skip_ends="1")

            arm("secondary", 0, 1, 0, -1.62, -0.98, 0.05)
            arm("primary", 0.02, 0.30, 0.10, -1.80, -1.3, 0.05, PALE)
            arm("primary", 0.315, 0.90, 0.10, -1.80, -1.3, 0.05, PALE * 1.05)
            count = 3 if n == 2 else 2
            for i in range(count):
                t = 0.36 + i * (0.42 / count)
                za, d = z0 + (z1 - z0) * t, wide * 0.55
                zb = za + (z1 - z0) * 0.42 / count * 0.5
                e = lambda z: at((z - z0) / (z1 - z0))
                q = [(e(za) + 0.17, za), (e(za + d) + wide - 0.17, za + d), (e(zb + d) + wide - 0.17, zb + d), (e(zb) + 0.17, zb)]
                q = [(X(x), z) for x, z in q]
                p.flat("accent", q, 0, -1.812, 0)
            foot = [(-0.5, -1.16), (-1.70, -1.16), (-2.20, -0.70), (-2.20, 0.30), (-1.70, 0.95 * k), (-0.98, 0.95 * k)]
            a, b = sorted((X(at(0) - 0.45), X(at(0) + wide + 0.30)))
            sloped(p, "secondary", foot, a, b, 0.06)
            sloped(p, "primary", [(-1.6, -0.50), (-2.24, -0.50), (-2.24, 0.26), (-1.86, 0.74 * k), (-1.6, 0.74 * k)], a + 0.18, b - 0.18, 0.04, PALE)
            a, b = sorted((X(at(1) - 0.30), X(at(1) + wide + 0.30)))
            sloped(p, "secondary", [(-0.6, h - 0.10), (-1.72, h - 0.10), (-2.12, h + 0.36), (-2.12, top(n) - 0.34), (-1.72, top(n) + 0.28), (-0.2, top(n) + 0.28)], a, b, 0.06)
            lamp(p, (a + b) / 2, -2.12, (h + 0.36 + top(n) - 0.34) / 2, 0.8)


# ---- corners -----------------------------------------------------------------------------------------
# The corner of the station is at (0, 0). One wall ends here along +X, the next one leaves along +Y with its outside
# at +X. Both frames stop 1 m short. The faces are cut by a slope that stays clear of the roof's corner.
def ring(d, cut=0.25):
    """Outline of a layer at depth d round the corner: along the first wall, over the cut, along the second."""
    s = cut + (d - 0.95) * sqrt(2) if d > 0.95 else cut - (0.95 - d)
    k = min(1.0, d - s)
    return [(-1.0, -d), (-k, -d), (d, k), (d, 1.0)]


def wrap(p, slot, side, shade=1.0, gap=0.0):
    """A side view (depth, z) swept round the corner; the three faces of the ring meet in clean mitres."""
    rings = [ring(d) for d, _ in side]
    for (i, (_, z0)), (j, (_, z1)) in zip(list(enumerate(side)), list(enumerate(side))[1:]):
        for s in range(3):
            a, b, c, d = rings[i][s], rings[i][s + 1], rings[j][s + 1], rings[j][s]
            if (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 < 1e-6 and (c[0] - d[0]) ** 2 + (c[1] - d[1]) ** 2 < 1e-6:
                continue
            pts = []
            for q in ((*a, z0), (*b, z0), (*c, z1), (*d, z1)):
                if not pts or max(abs(u - v) for u, v in zip(q, pts[-1])) > 1e-5:
                    pts.append(q)
            if len(pts) > 2:
                p.face(slot, pts, shade=shade)


def corner_frame(p, n):
    t = top(n)
    wrap(p, "secondary", [(1.15, -1.10), (1.52, -0.72), (1.52, -0.46)])
    wrap(p, "primary", [(1.62, -0.46), (1.70, -0.38), (1.70, -0.14), (1.18, FOOT), (0.95, FOOT)], PALE)
    wrap(p, "secondary", [(0.95, head(n)), (1.02, head(n)), (1.90, head(n) + 0.48), (1.90, t - 0.36), (1.62, t), (1.40, t)])
    q = ring(1.52)
    p.prism("primary", [*q, (-0.72, 1.0), (-0.72, 0.72), (-1.0, 0.72)], t - 0.02, t + CROWN, "z", 0.05, 1, PALE, skip_ends="0")
    a, b = ring(1.90)[1:3]
    with p.at((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0, pi / 4):
        lamp(p, 0, 0.0, (head(n) + 0.48 + t - 0.36) / 2, 1.0)
    a, b = ring(1.52)[1:3]
    with p.at((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0, pi / 4):
        lamp(p, 0, 0.0, -0.66, 0.9, watts=6)


for n in (1, 2):

    @block("corner.glass", 0, n, "corner with the glass running round it", ("light",))
    def _(p, n):
        corner_frame(p, n)
        q = ring(0.95)
        for a, b in zip(q, q[1:]):
            if abs(a[0] - b[0]) + abs(a[1] - b[1]) > 0.05:
                film(p, [(*a, FOOT), (*b, FOOT), (*b, head(n)), (*a, head(n))])
        for x, y in q[1:3]:
            p.prism("secondary", [(x + 0.09 * cos(pi / 4 + i * pi / 2 - pi / 8), y + 0.09 * sin(pi / 4 + i * pi / 2 - pi / 8)) for i in range(4)], FOOT - 0.05, head(n) + 0.05, "z", 0, skip_ends="01")
        room_corner(p, n)

    @block("corner.blade", 0, n, "closed corner: a leaning blade with the faction's hashes")
    def _(p, n):
        corner_frame(p, n)
        z0, z1 = FOOT - 0.1, head(n) + 0.1
        wrap(p, "metal", [(0.70, z0), (0.70, z1)], GRAPHITE)
        # Returns that close the step to a field that lies deeper.
        p.face("metal", [(-1.0, -0.70, z0), (-1.0, -0.70, z1), (-1.0, 0.2, z1), (-1.0, 0.2, z0)], shade=GRAPHITE)
        p.face("metal", [(0.70, 1.0, z0), (0.70, 1.0, z1), (-0.2, 1.0, z1), (-0.2, 1.0, z0)][::-1], shade=GRAPHITE)
        with p.at(0, 0, 0, pi / 4):
            with p.at(0, 0.42, 0):
                pylon(p, n, -1.25, 1.25)


# ---- glass, with a shallow room behind it ------------------------------------------------------------
# The room is a stage set 3.5 m deep in warm colours that are the same for every faction. It shows nothing of the
# real plan; close to a public hall the game takes it away and shows the hall itself.
BACK = 2.5


class behind:
    """Faces drawn in here belong to the stage set: they go when the real room is shown."""

    def __init__(self, p):
        self.p = p

    def __enter__(self):
        self.p.part = "glow"

    def __exit__(self, *_):
        self.p.part = ""


def film(p, points):
    """A pane in front of the real hall: a faint warm film, not the cool glass of a ship, so that the hall keeps the
    colour its stage set had from afar."""
    p.part = "clear"
    p.face("in.lamp", points, shade=0.5)
    p.part = ""


def shop(p, x0, x1, z0, z1, kind):
    """A lit front in the back wall."""
    y = BACK - 0.03
    p.flat("in.dark", [(x0 - 0.1, z0), (x1 + 0.1, z0), (x1 + 0.1, z1 + 0.1), (x0 - 0.1, z1 + 0.1)], 0, y + 0.01, 0)
    p.flat("in.lamp", [(x0, z0 + 0.1), (x1, z0 + 0.1), (x1, z1 - 0.55), (x0, z1 - 0.55)], 0, y, 0, shade=0.4)
    p.flat("in.lamp", [(x0, z1 - 0.40), (x1, z1 - 0.40), (x1, z1), (x0, z1)], 0, y, 0, shade=1.0 if kind % 2 else 0.4)
    w = x1 - x0
    for i in range(1, 3):
        x = x0 + w * i / 3
        p.flat("in.dark", [(x - 0.04, z0), (x + 0.04, z0), (x + 0.04, z1), (x - 0.04, z1)], 0, y - 0.01, 0)
    for a, h in ((0.08, 0.36), (0.40, 0.55), (0.72, 0.30)):
        b = z0 + 0.1 + (z1 - z0) * h * 0.8
        p.flat("in.dark" if kind % 3 else "in.wall", [(x0 + w * a, z0 + 0.1), (x0 + w * (a + 0.2), z0 + 0.1), (x0 + w * (a + 0.2), b), (x0 + w * a, b)], 0, y - 0.006, 0, shade=0.7)


def planter(p, x, y, size=1.0):
    p.cylinder("in.wall", (x, y), 0.55 * size, (0, 0.42), 8, 0, 0.8)
    p.tube("in.wood", [(x, y, 0.3), (x + 0.05, y, 1.5 * size)], 0.07, 5)
    for dx, dy, z, r in ((0, 0, 2.15, 0.85), (-0.45, 0.1, 1.75, 0.55), (0.45, -0.1, 1.85, 0.6)):
        r, z = r * size, z * size
        p.lathe("in.plant", [(0, z - r * 0.7), (r * 0.8, z - r * 0.35), (r, z + 0.1), (r * 0.6, z + r * 0.6), (0, z + r * 0.8)], (x + dx * size, y + dy), 7, shade=0.8 + dx * 0.3, sharp=0.2)


def bench(p, x, y):
    p.box("in.wood", (x - 0.8, x + 0.8), (y - 0.22, y + 0.22), (0.30, 0.44), 0, skip="d")
    p.box("in.wood", (x - 0.8, x + 0.8), (y + 0.16, y + 0.24), (0.44, 0.86), 0, skip="d", shade=0.8)


def rail(p, x0, x1, y, z):
    p.box("in.steel", (x0, x1), (y - 0.03, y + 0.03), (z + 1.02, z + 1.10), 0, skip="lrd")
    for i in range(round((x1 - x0) / 1.0)):
        p.box("in.steel", (x0 + i + 0.48, x0 + i + 0.52), (y - 0.02, y + 0.02), (z, z + 1.02), 0, skip="dub")


def gallery(p, x0, x1, y, light=True):
    """The floor of the upper deck, with its edge and railing."""
    p.box("in.wall", (x0, x1), (y, BACK), (4.48, 5.0), 0, skip="lrb", shade=0.55)
    p.box("in.steel", (x0, x1), (y - 0.05, y), (4.86, 5.04), 0, skip="lrb")
    if light:
        p.box("in.lamp", (x0 + 0.4, x1 - 0.4), (y - 0.02, y + 0.02), (4.60, 4.66), 0, skip="lrb")


def person(p, x, y, z, coat, turn=0.0):
    """A small figure of a few boxes: enough to read as somebody at this distance."""
    with p.at(x, y, z, turn):
        p.box("in.dark", (-0.17, 0.17), (-0.11, 0.11), (0.0, 0.82), 0, skip="d")
        p.box(coat, (-0.25, 0.25), (-0.15, 0.15), (0.80, 1.45), 0.03, skip="d")
        p.box("in.wall", (-0.12, 0.12), (-0.12, 0.12), (1.50, 1.78), 0.03)


PEOPLE = {
    "a": [(3.4, 0.2, 0, "in.wood", 0.4)],
    "b": [(2.6, 0.5, 0, "in.steel", -0.3), (3.15, 0.6, 0, "in.dark", 0.5), (1.4, 1.5, 5.0, "in.wood", 0)],
    "c": [(2.1, 0.1, 0, "in.wood", 0.8)],
}


def back_wall(p, w, h, z=0.0):
    """The wall at the back, brightest where the shop light falls on it."""
    cuts = [(z, z + 1.6, 1.0), (z + 1.6, z + 3.2, 0.80), (z + 3.2, z + 4.5, 0.55)]
    for a, b, shade in cuts:
        b = min(b, h)
        if b > a:
            p.face("in.wall", [(0, BACK, a), (w, BACK, a), (w, BACK, b), (0, BACK, b)], shade=shade)


def room(p, w, n, style, kind):
    with behind(p):
        h = 5 * n - 0.55
        p.face("in.floor", [(0, GLASS, 0.02), (w, GLASS, 0.02), (w, 0.9, 0.02), (0, 0.9, 0.02)], shade=0.85)
        p.face("in.floor", [(0, 0.9, 0.02), (w, 0.9, 0.02), (w, BACK, 0.02), (0, BACK, 0.02)], shade=1.2)
        for d in range(n):
            back_wall(p, w, h, 5.0 * d)
        p.face("in.dark", [(0, BACK, h), (w, BACK, h), (w, GLASS, h), (0, GLASS, h)])
        for i in range(max(1, w // 2)):
            # Light pools on the floor before every front, and small lamps above.
            p.flat("in.floor", [(i * 2 + 0.35, 1.1), (i * 2 + 1.75, 1.1), (i * 2 + 1.6, 2.45), (i * 2 + 0.5, 2.45)], 0, 0, 0.03, "floor", shade=1.7)
            p.box("in.lamp", (i * 2 + 0.6, i * 2 + 1.4), (0.5, 0.62), (h - 0.06, h - 0.01), 0, skip="lru")
        if style == "hall":
            gallery(p, 0, w, 1.15)
            rail(p, 0, w, 1.18, 5.0)
        if w == 4:
            if kind != 2:
                shop(p, 0.35, 1.75, 0, 2.9, kind)
                shop(p, 2.25, 3.65, 0, 2.9, kind + 1)
            if n == 2:
                shop(p, 0.35 + kind * 0.2, 1.75 + kind * 0.2, 5.0, 7.7, kind + 1)
                if kind != 1:
                    shop(p, 2.45, 3.65, 5.0, 7.7, kind)
        elif kind != 2:
            shop(p, 0.3, 1.7, 0, 2.9, kind)
        if kind == 0 and w == 4:
            planter(p, 2.0, 0.35, 1.15)
            bench(p, 0.7, 0.3)
        if kind == 1 and w == 4:
            bench(p, 1.2, 0.2)
        if kind == 2 and w == 4 and style == "hall":
            # A moving stair up to the gallery.
            for y in (0.05, 0.85):
                p.prism("in.steel", [(0.2, 0.0), (0.9, 0.0), (3.9, 4.6), (3.9, 5.5), (3.6, 5.5), (0.2, 0.9)], y, y + 0.08, "y", 0, 1, 1.25)
            p.face("in.dark", [(0.5, 0.13, 0.1), (3.9, 0.13, 4.95), (3.9, 0.85, 4.95), (0.5, 0.85, 0.1)][::-1])
            shop(p, 2.4, 3.6, 0, 2.6, 1)
        elif kind == 2 and w == 4:
            planter(p, 1.1, 0.5, 0.95)
            planter(p, 3.0, 0.5, 0.8)
    for d in range(n):
        p.light(w / 2, 1.2, 5 * d + 3.0, "interior", (12 if d == 0 else 9) * w, 0.4)


def room_corner(p, n):
    """What stands behind a glazed corner: floor, ceiling and a planted column."""
    with behind(p):
        h = 5 * n - 0.55
        for z, slot, up in ((0.02, "in.floor", 1), (h, "in.dark", 0)):
            q = [(*v, z) for v in [*ring(0.94), (-1.0, 1.0)]]
            p.face(slot, q if up else q[::-1])
        planter(p, -0.35, 0.35, 0.85)
        if n == 2:
            q = [(-1.0, -0.20), (-0.75, -0.20), (0.20, 0.75), (0.20, 1.0), (-1.0, 1.0)]
            p.prism("in.wall", q, 4.48, 5.0, "z", 0, 1, 0.55)
    p.light(-0.3, 0.3, 3.0, "interior", 14, 0.4)


for n in (1, 2):
    for w in (1, 2):

        @block(f"glass.{w}", w, n, "one pane from the base to the cornice with a slim post")
        def _(p, n, w=w):
            film(p, [(0, GLASS, FOOT), (w, GLASS, FOOT), (w, GLASS, head(n)), (0, GLASS, head(n))])
            p.box("secondary", (-0.05, 0.05), (GLASS - 0.07, GLASS + 0.16), (FOOT - 0.02, head(n) + 0.02), 0, skip="dub")
            p.box("metal", (0, w), (GLASS - 0.10, GLASS + 0.10), (FOOT, FOOT + 0.10), 0, skip="lrdb", shade=STEEL)
            p.box("metal", (0, w), (GLASS - 0.10, GLASS + 0.10), (head(n) - 0.10, head(n)), 0, skip="lrub", shade=STEEL)

    for kind in (0, 1, 2):

        @block(f"room.{'abc'[kind]}", 4, n, "stage set behind the glass" + (": a hall of two storeys with a gallery" if n == 2 else ""), ("light",))
        def _(p, n, kind=kind):
            room(p, 4, n, "hall" if n == 2 else "one", kind)

    for kind in "abc":

        @block(f"people.{kind}", 4, n, "small figures in a stage set: a layer of their own, so that they can be left out")
        def _(p, n, kind=kind):
            with behind(p):
                for x, y, z, coat, turn in PEOPLE[kind]:
                    if z < 5 * n - 1:
                        person(p, x, y, z, coat, turn)

    for side in "lr":

        @block(f"room.side.{side}", 0, n, "side wall that closes a stage set")
        def _(p, n, side=side):
            with behind(p):
                h = 5 * n - 0.55
                e = 0.06 if side == "l" else -0.06
                for a, b, shade in ((0, 2.4, 0.85), (2.4, 4.6, 0.55), (4.6, 7.0, 0.80), (7.0, 9.45, 0.5)):
                    if b <= h + 0.2:
                        q = [(e, GLASS, a), (e, GLASS, min(b, h)), (e, BACK, min(b, h)), (e, BACK, a)]
                        p.face("in.wall", q[::-1] if side == "l" else q, shade=shade)

    @block("room.d", 2, n, "stage set behind the glass, short", ("light",))
    def _(p, n):
        room(p, 2, n, "hall" if n == 2 else "one", 1)


for w in (1, 2, 4):

    @block(f"floor.{w}", w, 2, "floor between two rooms, as a band behind one pane")
    def _(p, n, w=w):
        p.box("secondary", (0, w), (GLASS + 0.06, 0.2), (4.40, 5.0), 0, skip="lrbd")
        p.box("metal", (0, w), (GLASS + 0.02, GLASS + 0.10), (4.62, 5.06), 0, skip="lrb", shade=STEEL)
        for i in range(w):
            p.box("metal", (i + 0.48, i + 0.52), (GLASS + 0.10, GLASS + 0.14), (5.0, 6.0), 0, skip="dub", shade=STEEL)
        p.box("metal", (0, w), (GLASS + 0.08, GLASS + 0.16), (6.0, 6.08), 0, skip="lrd", shade=STEEL * 1.4)

    @block(f"belt.{w}", w, 2, "belt between two decks that show different fields")
    def _(p, n, w=w):
        sloped(p, "secondary", [(-0.3, 3.80), (-0.95, 3.80), (-1.25, 4.10), (-1.25, 4.80), (-0.95, 5.40), (-0.3, 5.40)], 0, w, 0, ends="01")
        sloped(p, "primary", [(-0.8, 4.12), (-1.32, 4.12), (-1.36, 4.18), (-1.36, 4.70), (-1.30, 4.78), (-0.8, 4.78)], 0.015, w - 0.015, 0.03, PALE)


# ---- closed fields -----------------------------------------------------------------------------------
def sheet(p, w, n):
    p.face("metal", [(0, -0.30, FOOT - 0.3), (w, -0.30, FOOT - 0.3), (w, -0.30, head(n) + 0.3), (0, -0.30, head(n) + 0.3)], shade=GRAPHITE * 0.75)


def armour(p, slot, x0, z0, x1, z1, depth=-FIELD, cut=0.25, shade=PALE, bevel=0.055, back=0.25):
    p.prism(slot, octagon(x0, z0, x1, z1, cut), -depth, -back, "y", bevel, 1, shade, skip_ends="1")


KEEL = -3.6  # how far the hull reaches down where nothing lies below
KEEL_TOP = -1.10  # under the lower hull of a ship in the mouth of a bay


def keel_side(d=0.0):
    return [(-0.3, KEEL), (-0.85 - d, KEEL), (-1.30 - d, KEEL + 0.45), (-1.30 - d, KEEL_TOP), (-0.3, KEEL_TOP)]


for w in (1, 2, 4, 8):

    @block(f"keel.{w}", w, 1, "hull under a front that nothing lies below: one long plate over a dark waist")
    def _(p, n, w=w):
        sloped(p, "metal", keel_side(), 0, w, 0, GRAPHITE, ends="01")
        armour(p, "primary", 0.05, KEEL + 0.60, w - 0.05, -1.45, 1.44, (0.08, 0.30 if w > 2 else 0.08, 0.08, 0.08), PALE * 0.80, 0.05, 1.2)


@block("keel.band.4", 4, 1, "hull under a front with a broad stripe in the faction's colour")
def _(p, n):
    sloped(p, "metal", keel_side(), 0, 4, 0, GRAPHITE, ends="01")
    armour(p, "secondary", 0.0, KEEL + 0.60, 4.0, -1.45, 1.42, 0.0, 1, 0, 1.2)
    p.flat("accent", [(0, KEEL + 0.95), (4, KEEL + 0.95), (4, KEEL + 1.55), (0, KEEL + 1.55)], 0, -1.43, 0)
    for i in range(4):
        p.flat("primary", [(i + 0.2, KEEL + 1.72), (i + 0.6, KEEL + 1.72), (i + 0.6, KEEL + 1.88), (i + 0.2, KEEL + 1.88)], 0, -1.43, 0, shade=PALE)


@block("keel.grate.4", 4, 1, "hull under a front, with an intake")
def _(p, n):
    sloped(p, "metal", keel_side(), 0, 4, 0, GRAPHITE, ends="01")
    armour(p, "secondary", 0.05, KEEL + 0.60, 3.95, -1.45, 1.40, 0.12, 1, 0.04, 1.2)
    louvres(p, 0.35, 3.65, KEEL + 0.82, -1.67, 4, 1.41)


for w in (1, 2, 4):

    @block(f"bay.{w}", w, 1, "inside of a bay as seen past its roof: deck, dark wall and lamp bars; it goes with the roof", ("light",))
    def _(p, n, w=w):
        with behind(p):
            h = 4.3
            p.face("metal", [(0, -1.2, 0.0), (w, -1.2, 0.0), (w, 5.0, 0.0), (0, 5.0, 0.0)], shade=STEEL * 0.9)
            p.flat("yellow", [(0, -0.5), (w, -0.5), (w, -0.3), (0, -0.3)], 0, 0, 0.012, "floor")
            for a, b, shade in ((0, 1.5, 0.75), (1.5, 3.0, 0.55), (3.0, h, 0.35)):
                p.face("secondary", [(0, 5.0, a), (w, 5.0, a), (w, 5.0, b), (0, 5.0, b)], shade=shade)
            p.face("dark", [(0, 5.0, h), (w, 5.0, h), (w, -0.3, h), (0, -0.3, h)], shade=0.5)
            if w == 4:
                p.box("primary", (0.3, 3.7), (4.8, 5.0), (0.2, 2.0), 0.05, 1, PALE * 0.7, skip="b")
                p.box("emit_a", (0.8, 3.2), (4.74, 4.8), (2.35, 2.5), 0, skip="b")
                p.light(2.0, 4.0, 2.2, "emit_a", 26, 0.4)

    @block(f"sill.{w}", w, 1, "edge of a floor that is open to space")
    def _(p, n, w=w):
        sloped(p, "secondary", [(0.3, -1.10), (-1.15, -1.10), (-1.35, -0.85), (-1.35, -0.12), (-1.25, -0.03), (0.3, -0.03)], 0, w, 0, ends="01")
        p.flat("yellow", [(0, -0.36), (w, -0.36), (w, -0.22), (0, -0.22)], 0, -1.36, 0)


@block("corner.keel", 0, 1, "corner of the hull under two fronts")
def _(p, n):
    wrap(p, "metal", [(0.85, KEEL), (1.30, KEEL + 0.45), (1.30, KEEL_TOP)], GRAPHITE)
    wrap(p, "primary", [(1.32, KEEL + 0.60), (1.44, KEEL + 0.65), (1.44, -1.50), (1.32, -1.45)], PALE * 0.80)


@block("corner.cap", 0, 1, "corner of the roof edge alone, over the mouth of a bay")
def _(p, n):
    t = top(n)
    wrap(p, "secondary", [(0.60, t - 0.72), (1.30, t - 0.72), (1.90, t - 0.48), (1.90, t - 0.36), (1.62, t), (1.40, t)])
    q = ring(1.52)
    p.prism("primary", [*q, (-0.72, 1.0), (-0.72, 0.72), (-1.0, 0.72)], t - 0.02, t + CROWN, "z", 0.05, 1, PALE, skip_ends="0")


def studs(p, points, depth=-FIELD, r=0.06):
    for x, z in points:
        p.cylinder_front("dark", x, z, r, -depth, 0.008, 6)


def window(p, x0, x1, z0, z1, depth):
    """A cabin window: warm, blurred, with a dark frame."""
    p.prism("secondary", octagon(x0 - 0.14, z0 - 0.14, x1 + 0.14, z1 + 0.14, 0.20), -depth - 0.07, -depth + 0.1, "y", 0.03, 1, skip_ends="1")
    q = octagon(x0, z0, x1, z1, 0.12)
    p.flat("in.lamp", q, 0, -depth - 0.075, 0, shade=0.4)
    m, h = (x0 + x1) / 2, z1 - z0
    p.flat("in.lamp", [(x0 + 0.05, z0 + h * 0.5), (x1 - 0.05, z0 + h * 0.5), (x1 - 0.05, z1 - 0.14), (x0 + 0.05, z1 - 0.14)], 0, -depth - 0.08, 0, shade=0.15)
    p.flat("in.dark", [(m - 0.03, z0), (m + 0.03, z0), (m + 0.03, z1), (m - 0.03, z1)], 0, -depth - 0.085, 0)


for n in (1, 2):

    @block("back.1", 1, n, "dark wall behind a pylon")
    def _(p, n):
        sheet(p, 1, n)

    @block("code.5", 5, n, "narrow plate for a code")
    def _(p, n):
        sheet(p, 5, n)
        h = head(n)
        armour(p, "primary", 0.05, FOOT + 0.05, 4.95, h - 0.05, 0.78, (0.08, 0.45, 0.45, 0.08), PALE * 1.08)
        armour(p, "accent", 0.05, FOOT + 0.05, 0.40, h - 0.05, 0.80, 0.04, 1, 0.03)
        studs(p, [(x, z) for x in (0.80, 4.5) for z in (FOOT + 0.45, h - 0.55)], 0.78)
        p.socket("sign.section", 2.7, -0.80, (FOOT + h) / 2, [3.9, 5.4 if n == 2 else 2.8])

    for w in (4, 6):

        @block(f"plate.a.{w}", w, n, "one large armour plate over a toned one")
        def _(p, n, w=w):
            sheet(p, w, n)
            m = FOOT + (head(n) - FOOT) * 0.30
            armour(p, "primary", 0.05, m + 0.05, w - 0.05, head(n) - 0.05, cut=(0.10, 0.10, 0.45, 0.45))
            armour(p, "primary", 0.05, FOOT + 0.05, w - 0.05, m - 0.05, 0.62, (0.35, 0.35, 0.08, 0.08), PALE * 0.80)
            studs(p, [(x, z) for x in (0.45, w - 0.45) for z in (m + 0.40, head(n) - 0.65)])

        @block(f"plate.b.{w}", w, n, "stepped armour: a raised plate with a slanted edge over a dark one")
        def _(p, n, w=w):
            sheet(p, w, n)
            h, s = head(n), w * 0.60
            armour(p, "metal", 0.05, FOOT + 0.05, w - 0.05, h - 0.05, 0.50, 0.30, STEEL * 0.78)
            a, b = FOOT + 0.25, h - 0.25
            k = min((b - a) * 0.30, w * 0.27)
            p.prism("primary", [(0.20, a + 0.3), (0.50, a), (s, a), (s + k * 0.6, a + k), (s + k * 0.6, b - 0.3), (s + k * 0.6 - 0.3, b), (0.50, b), (0.20, b - 0.3)], -0.92, -0.4, "y", 0.06, 1, PALE * 1.04, skip_ends="1")
            studs(p, [(0.55, a + 0.4), (0.55, b - 0.4), (s + k * 0.6 - 0.4, b - 0.4)], 0.92)
            for i in range(3 * n):
                z = a + 0.3 + i * 0.32
                p.box("dark", (s + k * 0.6 + 0.25, w - 0.30), (-0.52, -0.48), (z, z + 0.12), 0, skip="lrb")

    @block("cabin.4", 4, n, "cabins: plates with a wide window on every deck", ("light",))
    def _(p, n):
        sheet(p, 4, n)
        for d in range(n):
            a = FOOT + 0.05 if d == 0 else 4.95
            b = 4.85 if d == 0 and n == 2 else head(n) - 0.05
            armour(p, "primary", 0.05, a, 3.95, b, cut=(0.12, 0.12, 0.30, 0.30), shade=PALE * (1.03 if d else 0.94))
            z = 5 * d + 1.35
            window(p, 0.75, 1.85, z, z + 1.25, 0.70)
            window(p, 2.20, 3.30, z, z + 1.25, 0.70)

    @block("cabin.2", 2, n, "one cabin window on every deck", ("light",))
    def _(p, n):
        sheet(p, 2, n)
        for d in range(n):
            a = FOOT + 0.05 if d == 0 else 4.95
            b = 4.85 if d == 0 and n == 2 else head(n) - 0.05
            armour(p, "primary", 0.05, a, 1.95, b, cut=(0.12, 0.12, 0.30, 0.30), shade=PALE * 0.98)
            window(p, 0.45, 1.55, 5 * d + 1.35, 5 * d + 2.6, 0.70)

    @block("louvre.4", 4, n, "large louvred air intake in a pale frame")
    def _(p, n):
        sheet(p, 4, n)
        armour(p, "primary", 0.05, FOOT + 0.05, 3.95, head(n) - 0.05, 0.62, 0.35, PALE * 0.92)
        p.prism("secondary", octagon(0.40, FOOT + 0.45, 3.60, head(n) - 0.45, 0.30), -0.82, -0.5, "y", 0.05, 1, skip_ends="1")
        louvres(p, 0.62, 3.38, FOOT + 0.70, head(n) - 0.70, 5 + 6 * (n - 1), 0.83)

    @block("grid.4", 4, n, "radiator field over a row of small hatches", ("light",))
    def _(p, n):
        sheet(p, 4, n)
        m = FOOT + (head(n) - FOOT) * 0.36
        armour(p, "secondary", 0.05, m + 0.05, 3.95, head(n) - 0.05, 0.52, 0.22, 1)
        for i in range(12):
            x = 0.36 + i * 0.298
            p.box("metal", (x - 0.04, x + 0.04), (-0.88, -0.5), (m + 0.30, head(n) - 0.32), 0, skip="bd", shade=0.40)
        for i in range(2):
            armour(p, "primary", 0.05 + i * 1.98, FOOT + 0.05, 1.93 + i * 1.98, m - 0.05, 0.66, 0.18, PALE * (0.95 - 0.12 * i))
            p.box("accent", (0.40 + i * 1.98, 1.58 + i * 1.98), (-0.675, -0.64), (m - 0.50, m - 0.36), 0, skip="b")
        p.box("emit_b", (0.5, 3.5), (-0.54, -0.51), (head(n) - 0.26, head(n) - 0.19), 0, skip="lrb", shade=0.4)

    @block("tanks.6", 6, n, "gas tanks in cradles over pipes and a valve box")
    def _(p, n):
        sheet(p, 6, n)
        armour(p, "metal", 0.05, FOOT + 0.05, 5.95, head(n) - 0.05, 0.42, 0.30, STEEL * 0.62)
        rows = ("primary", "accent", "primary") if n == 2 else ("primary", "accent")
        r, z = (0.62, 3.05) if n == 2 else (0.52, 1.75)
        for i, slot in enumerate(rows):
            with p.at(0, -0.98, z + i * r * 2.35, roll=pi / 2):
                p.lathe(slot, [(0.0, 0.55), (r * 0.62, 0.60), (r * 0.92, 0.80), (r, 1.1), (r, 4.9), (r * 0.92, 5.2), (r * 0.62, 5.4), (0.0, 5.45)], sides=14, shade=PALE * 1.05 if slot == "primary" else 1)
                for a in (1.7, 4.1):
                    p.lathe("dark", [(r + 0.02, a), (r + 0.02, a + 0.2)], sides=14)
        z0, z1 = z - r - 0.15, z + (len(rows) - 1) * r * 2.35 + r + 0.15
        for x in (1.0, 3.0, 5.0):
            sloped(p, "secondary", [(-0.30, z0 - 0.3), (-0.9, z0 - 0.3), (-1.5, z0), (-1.5, z0 + 0.18), (-0.52, z0 + 0.30), (-0.52, z1 - 0.30), (-1.4, z1 - 0.18), (-1.4, z1), (-0.30, z1 + 0.2)], x - 0.13, x + 0.13, 0.03)
        if n == 2:
            for zz, r2, slot, shade in ((0.75, 0.12, "accent", 1), (1.10, 0.12, "metal", 0.6), (1.45, 0.12, "trim", 1)):
                p.tube(slot, fillet([(0.0, -0.62, zz), (3.4 + zz * 0.4, -0.62, zz), (3.4 + zz * 0.4, -0.62, zz + 0.9), (6.0, -0.62, zz + 0.9)], 0.25), r2, 8, caps=False, shade=shade)
            armour(p, "primary", 0.5, 0.60, 1.9, 1.85, 0.95, 0.12, PALE, 0.04)
            armour(p, "primary", 0.5, head(n) - 1.1, 5.5, head(n) - 0.25, 0.60, 0.20, PALE * 0.9)

    @block("boxes.4", 4, n, "switch cases, conduits and a service ladder")
    def _(p, n):
        sheet(p, 4, n)
        h = head(n)
        armour(p, "primary", 0.05, FOOT + 0.05, 3.95, h - 0.05, 0.56, 0.35, PALE * 0.88)
        armour(p, "metal", 0.45, 0.9, 1.75, min(3.3, h - 0.5), 1.02, 0.14, STEEL * 0.9, 0.045, 0.5)
        armour(p, "accent", 0.62, 1.15, 1.58, 1.42, 1.04, 0.03, 1, 0, 1.0)
        louvres(p, 0.65, 1.55, 1.7, min(2.7, h - 0.9), 4, 1.02)
        if n == 2:
            armour(p, "metal", 0.45, 4.6, 1.45, 6.2, 0.90, 0.12, STEEL * 0.8, 0.04, 0.5)
            armour(p, "primary", 0.45, 6.6, 2.1, 7.9, 0.76, 0.14, PALE * 1.08, 0.04, 0.5)
            for i, x in enumerate((0.8, 1.1)):
                p.tube("metal", [(x, -0.74, 3.2), (x, -0.74, 4.7)], 0.07, 6, caps=False, shade=0.5)
            p.tube("accent", fillet([(1.40, -0.72, 5.4), (2.2, -0.72, 5.4), (2.2, -0.72, h)], 0.2), 0.08, 7, caps=False)
        for x in (2.75, 3.45):
            p.box("secondary", (x - 0.05, x + 0.05), (-0.92, -0.5), (0.55, h - 0.25), 0.02, skip="b")
        for i in range(int((h - 1.0) / 0.42)):
            p.tube("yellow", [(2.78, -0.86, 0.75 + i * 0.42), (3.42, -0.86, 0.75 + i * 0.42)], 0.03, 5)

    @block("code.8", 8, n, "plate for a berth or section code beside a field in the faction's colour")
    def _(p, n):
        sheet(p, 8, n)
        h = head(n)
        armour(p, "primary", 0.05, FOOT + 0.05, 2.35, h - 0.05, cut=(0.40, 0.08, 0.08, 0.40))
        hashes(p, 0.35, 2.10, FOOT + 0.5, h - 0.45, FIELD - 0.012, 4 if n == 2 else 2)
        armour(p, "primary", 2.45, FOOT + 0.05, 7.95, h - 0.05, 0.78, (0.08, 0.45, 0.45, 0.08), PALE * 1.12)
        studs(p, [(x, z) for x in (2.85, 7.5) for z in (FOOT + 0.45, h - 0.55)], 0.78)
        p.socket("sign.section", 5.2, -0.80, (FOOT + h) / 2, [4.8, 5.4 if n == 2 else 2.8])

    @block("crest.8", 8, n, "centre piece of a long wall: a raised roof block with the faction's field and lamps", ("light",))
    def _(p, n):
        t = top(n)
        side = [(1.6, t), (-1.70, t), (-2.12, t - 0.42), (-2.12, t - 0.10), (-1.75, t + 1.05), (-1.30, t + 1.35), (1.2, t + 1.35), (1.6, t + 0.95)]
        sloped(p, "secondary", side, 0.35, 7.65, 0.07)
        p.box("primary", (0.9, 7.1), (-1.15, 1.05), (t + 1.33, t + 1.50), 0.05, 1, PALE, skip="d")
        p.box("metal", (1.5, 3.4), (-0.7, 0.6), (t + 1.48, t + 1.62), 0.03, 1, STEEL, skip="d")
        for i in range(6):
            p.box("dark", (1.64 + i * 0.29, 1.80 + i * 0.29), (-0.55, 0.45), (t + 1.60, t + 1.635), 0, skip="d")
        f = lambda x, z: (x, -2.12 + (z - (t - 0.10)) * 0.37 / 1.15 - 0.015, z)
        for i in range(5):
            x = 2.45 + i * 0.62
            p.face("accent", [f(x, t + 0.10), f(x + 0.36, t + 0.10), f(x + 0.66, t + 0.90), f(x + 0.30, t + 0.90)])
        for x in (1.35, 6.65):
            lamp(p, x, f(x, t + 0.5)[1] + 0.04, t + 0.5, 0.9)


def rotor(p, x, z, r, depth):
    """A great fan in the wall, behind three broad bars."""
    n = 14 if p.lod else 24
    ring_ = lambda q: [(x + q * cos(2 * pi * i / n), z + q * sin(2 * pi * i / n)) for i in range(n)]
    outer, inner = ring_(r + 0.24), ring_(r)
    for i in range(n):
        j = (i + 1) % n
        a, b, c, d = outer[i], outer[j], inner[j], inner[i]
        p.face("secondary", [(a[0], -depth, a[1]), (b[0], -depth, b[1]), (b[0], -depth - 0.28, b[1]), (a[0], -depth - 0.28, a[1])][::-1])
        p.face("secondary", [(a[0], -depth - 0.28, a[1]), (b[0], -depth - 0.28, b[1]), (c[0], -depth - 0.28, c[1]), (d[0], -depth - 0.28, d[1])])
        p.face("metal", [(d[0], -depth - 0.28, d[1]), (c[0], -depth - 0.28, c[1]), (c[0], -depth + 0.02, c[1]), (d[0], -depth + 0.02, d[1])], shade=GRAPHITE)
    p.flat("dark", inner, 0, -depth - 0.02, 0)
    for k in range(6):
        a = 2 * pi * k / 6 + 0.2
        q = [(0.18 * r, a - 0.4), (0.95 * r, a - 0.10), (0.95 * r, a + 0.38), (0.18 * r, a + 0.4)]
        p.flat("metal", [(x + s * cos(t), z + s * sin(t)) for s, t in q], 0, -depth - 0.08, 0, shade=STEEL * 1.1)
    p.prism("accent", ring_(0.2 * r)[:: 2], -depth - 0.24, -depth, "y", 0.03, 1, skip_ends="1")


for n in (1, 2):

    @block("fans.8", 8, n, "two great fans side by side in a dark plate between pale shoulders", ("light",))
    def _(p, n):
        sheet(p, 8, n)
        h = head(n)
        m = (FOOT + h) / 2
        r = 1.28 if n == 1 else 1.62
        armour(p, "primary", 0.05, FOOT + 0.05, 7.95, h - 0.05, 0.62, 0.40, PALE)
        z = m if n == 1 else h - r - 0.75
        for x in (4 - r - 0.42, 4 + r + 0.42):
            p.prism("metal", octagon(x - r - 0.34, z - r - 0.34, x + r + 0.34, z + r + 0.34, 0.75), -0.80, -0.5, "y", 0.05, 1, GRAPHITE * 1.5, skip_ends="1")
            rotor(p, x, z, r, 0.82)
        if n == 2:
            for i in range(3):
                x = 1.05 + i * 2.05
                armour(p, "metal", x, 0.75, x + 1.8, 3.35, 0.86, 0.22, STEEL * 0.85, 0.05, 0.5)
                louvres(p, x + 0.25, x + 1.55, 1.05, 2.6, 5, 0.87)
                p.box("accent", (x + 0.25, x + 1.55), (-0.90, -0.84), (2.85, 3.05), 0, skip="b")
        for x in (0.62, 7.38):
            p.box("dark", (x - 0.16, x + 0.16), (-0.68, -0.6), (m - 0.62, m + 0.62), 0.02, skip="b")
            p.box("emit_b", (x - 0.07, x + 0.07), (-0.705, -0.66), (m - 0.5, m + 0.5), 0.01, skip="b")
        p.light(4, -2.0, m, "emit_b", 12, 0.5)

    @block("pipes.8", 8, n, "open gallery with three heavy pipes, valves and a walkway behind pale jambs", ("light",))
    def _(p, n):
        sheet(p, 8, n)
        h = head(n)
        for a, b, cut in ((0.05, 1.15, (0.35, 0.08, 0.08, 0.35)), (6.85, 7.95, (0.08, 0.35, 0.35, 0.08))):
            armour(p, "primary", a, FOOT + 0.05, b, h - 0.05, 0.82, cut, PALE)
        rows = [(1.05, 0.30, "accent", 1), (1.85, 0.24, "primary", PALE * 0.9), (2.55, 0.18, "metal", 0.55)]
        if n == 2:
            rows += [(4.9, 0.42, "primary", PALE), (6.2, 0.30, "accent", 1), (7.1, 0.22, "metal", 0.55)]
        for i, (z, r, slot, shade) in enumerate(rows):
            up = 0.52 if i % 2 else 0.0
            pts = [(1.0, -0.72, z), (3.1 + i % 3 * 0.8, -0.72, z), (3.1 + i % 3 * 0.8 + up, -0.72, z + up), (7.0, -0.72, z + up)]
            if not up:
                pts = [pts[0], pts[-1]]
            p.tube(slot, pts, r, 9, caps=False, shade=shade)
        for x in (2.2, 5.6):
            p.box("secondary", (x - 0.16, x + 0.16), (-1.06, -0.3), (FOOT, h), 0.03, skip="bdu")
        for x, z in ((3.9, 1.05), (6.3, 1.05)):
            p.prism("secondary", octagon(x - 0.38, z - 0.42, x + 0.38, z + 0.42, 0.16), -1.12, -0.4, "y", 0.05, 1, skip_ends="1")
            p.prism("trim", octagon(x - 0.20, z - 0.20, x + 0.20, z + 0.20, 0.10), -1.20, -1.0, "y", 0.03, 1, skip_ends="1")
        lamp(p, 4.0, -0.42, h - 0.32, 1.4, "emit_b", 16)

    @block("lounge.8", 8, n, "one long warm window in a deep frame, plates above and below", ("light",))
    def _(p, n):
        sheet(p, 8, n)
        h = head(n)
        for d in range(n):
            a, b = 5 * d + (FOOT + 0.05 if d == 0 else -0.05), (h - 0.05 if d == n - 1 else 4.85)
            armour(p, "primary", 0.05, a, 7.95, b, 0.66, 0.40, PALE)
            z0, z1 = 5 * d + 1.25, 5 * d + 2.95
            p.prism("secondary", octagon(0.50, z0 - 0.26, 7.50, z1 + 0.26, 0.55), -0.96, -0.4, "y", 0.06, 1, skip_ends="1")
            for i in range(4):
                x0, x1 = 0.86 + i * 1.58, 0.86 + i * 1.58 + 1.50
                for t0, t1, shade in ((z0, z0 + 0.75, 0.42), (z0 + 0.75, z1, 0.18)):
                    p.flat("in.lamp", [(x0, t0), (x1, t0), (x1, t1), (x0, t1)], 0, -0.965, 0, shade=shade)
                w = 0.3 + 0.22 * ((i * 2 + d) % 3)
                p.flat("in.dark", [(x0 + 0.2, z0), (x0 + 0.2 + w, z0), (x0 + 0.2 + w, z0 + 0.5 + 0.2 * (i % 2)), (x0 + 0.2, z0 + 0.5 + 0.2 * (i % 2))], 0, -0.97, 0, shade=0.8)
            p.box("primary", (0.62, 7.38), (-1.30, -0.9), (z1 + 0.10, z1 + 0.26), 0.04, 1, PALE)

    @block("badge.8", 8, n, "wide plate in the faction's second colour with its hashes, between two pale wings")
    def _(p, n):
        sheet(p, 8, n)
        h = head(n)
        a, b, k = FOOT + 0.05, h - 0.05, (h - FOOT) * 0.42
        p.prism("primary", [(0.05, a), (1.55, a), (1.55 + k, b), (0.05, b)], -0.72, -0.25, "y", 0.06, 1, PALE, skip_ends="1")
        p.prism("primary", [(6.45 - k + k, a), (7.95, a), (7.95, b), (6.45 - 0.0 + 0.0 + k * 0.0 + 0.9, b)], -0.72, -0.25, "y", 0.06, 1, PALE, skip_ends="1")
        p.prism("secondary", [(1.72, a), (6.32, a), (7.22, b), (1.72 + k, b)], -0.92, -0.3, "y", 0.07, 1, skip_ends="1")
        lo, hi = a + 0.45, b - 0.45
        g = k * (hi - lo) / (h - FOOT)
        for i, w in enumerate((1.05, 0.62, 0.34)):
            x = 2.15 + k * 0.45 / (h - FOOT) + (0, 1.45, 2.45)[i]
            p.flat("accent", [(x, lo), (x + w, lo), (x + w + g, hi), (x + g, hi)], 0, -0.932, 0)


for n in (1, 2):

    @block("frieze.4", 4, n, "painted band under the cornice beside a berth: flat, with the faction's hashes")
    def _(p, n):
        h = head(n)
        p.box("secondary", (0, 4), (-1.04, -0.5), (h - 0.62, h + 0.05), 0, skip="blr")
        for i in range(4):
            x = 0.12 + i * 0.42
            p.flat("accent", [(x, h - 0.52), (x + 0.22, h - 0.52), (x + 0.44, h - 0.10), (x + 0.22, h - 0.10)], 0, -1.045, 0)
        p.flat("primary", [(2.0, h - 0.40), (4.0, h - 0.40), (4.0, h - 0.22), (2.0, h - 0.22)], 0, -1.045, 0, shade=PALE)
        # The same band again on the sill, so that the strip is framed.
        p.box("secondary", (0, 4), (-1.02, -0.5), (FOOT, FOOT + 0.42), 0, skip="blr")
        p.flat("accent", [(0, FOOT + 0.14), (4, FOOT + 0.14), (4, FOOT + 0.28), (0, FOOT + 0.28)], 0, -1.025, 0)


for side in "lr":

    @block(f"gate.wing.{side}", 2, 1, "flat painted plate beside a berth: yellow arrows to the door over the faction's colour", ("light",))
    def _(p, n, side=side):
        sheet(p, 2, n)
        h = head(n)
        X = (lambda x: x) if side == "l" else (lambda x: 2 - x)
        armour(p, "primary", 0.04, FOOT + 0.05, 1.96, h - 0.05, 0.80, 0.16, PALE * 1.08)
        p.flat("accent", [(0.10, FOOT + 0.22), (1.90, FOOT + 0.22), (1.90, FOOT + 0.82), (0.10, FOOT + 0.82)], 0, -0.808, 0)
        for i in range(3):
            x, z = 0.30 + i * 0.46, 2.35
            for up in (-1, 1):
                p.flat("yellow", [(X(x), z + up * 0.62), (X(x + 0.24), z + up * 0.62), (X(x + 0.60), z), (X(x + 0.36), z)], 0, -0.808, 0)
        a, b = sorted((X(1.72), X(1.86)))
        p.box("dark", (a - 0.04, b + 0.04), (-0.86, -0.7), (1.55, 3.15), 0.02, skip="b")
        p.box("amber", (a, b), (-0.885, -0.8), (1.62, 3.08), 0.01, skip="b")
        p.light(1, -1.6, 2.4, "amber", 6, 0.4)


@block("keel.pod.8", 8, 1, "belly under a wide block: the hull hangs lower here, with a row of small windows and two lamps", ("light",))
def _(p, n):
    sloped(p, "metal", keel_side(), 0, 8, 0, GRAPHITE, ends="01")
    p.prism("secondary", [(0.25, -1.30), (0.25, -4.1), (1.55, -5.9), (6.45, -5.9), (7.75, -4.1), (7.75, -1.30)][::-1], -1.62, 1.2, "y", 0.12, 1, skip_ends="1")
    p.prism("primary", [(0.62, -1.62), (0.62, -3.35), (7.38, -3.35), (7.38, -1.62)][::-1], -1.78, -1.2, "y", 0.06, 1, PALE * 0.86, skip_ends="1")
    p.prism("primary", [(0.72, -3.62), (0.80, -4.0), (1.72, -5.35), (6.28, -5.35), (7.20, -4.0), (7.28, -3.62)][::-1], -1.72, -1.2, "y", 0.06, 1, PALE * 0.72, skip_ends="1")
    for i in range(5):
        x = 1.55 + i * 1.05
        p.prism("dark", octagon(x - 0.06, -2.92, x + 0.76, -2.10, 0.18), -1.83, -1.7, "y", 0.02, 1, skip_ends="1")
        p.flat("in.lamp", octagon(x + 0.02, -2.84, x + 0.68, -2.18, 0.14), 0, -1.835, 0, shade=0.30 if i % 3 else 0.12)
    for x in (2.2, 5.8):
        lamp(p, x, -1.72, -4.55, 0.9)
    louvres(p, 3.2, 4.8, -5.0, -4.0, 4, 1.73)


@block("gate.3", 3, 1, "frame round an airlock in the wall, with its outer door", ("light",))
def _(p, n):
    h = 4.05
    # A stepped portal: dark mass, pale lining, the door deep inside.
    for a, b in ((0.0, 0.42), (2.58, 3.0)):
        sloped(p, "secondary", [(-0.2, -1.10), (-1.35, -1.10), (-1.75, -0.7), (-1.75, 0.3), (-1.30, 0.9), (-1.30, h), (-0.2, h)], a, b, 0.05)
    p.box("secondary", (0.0, 3.0), (-1.30, -0.2), (2.95, h), 0.05, skip="b")
    p.box("primary", (0.30, 2.70), (-1.38, -1.0), (3.15, 3.80), 0.05, 1, PALE * 1.05, skip="b")
    p.box("metal", (0.42, 2.58), (-1.30, -0.1), (-0.25, 0.02), 0.03, shade=STEEL, skip="b")
    p.box("secondary", (0.40, 2.60), (-1.22, -0.1), (-1.10, -0.22), 0, skip="blr")
    p.face("metal", [(0.42, -0.30, 0), (2.58, -0.30, 0), (2.58, -0.30, 2.95), (0.42, -0.30, 2.95)], shade=GRAPHITE)
    for a, b in ((0.46, 1.48), (1.52, 2.54)):
        p.prism("primary", octagon(a, 0.05, b, 2.85, 0.14), -0.46, -0.3, "y", 0.03, 1, PALE * 0.95, skip_ends="1")
        m = (a + b) / 2
        p.prism("dark", octagon(m - 0.26, 1.35, m + 0.26, 2.25, 0.10), -0.50, -0.4, "y", 0.02, 1, skip_ends="1")
        p.flat("in.lamp", octagon(m - 0.18, 1.43, m + 0.18, 2.17, 0.07), 0, -0.505, 0, shade=0.5)
        p.box("yellow", (a + 0.02, b - 0.02), (-0.475, -0.45), (0.45, 0.62), 0, skip="b")
    for x in (0.21, 2.79):
        p.box("dark", (x - 0.09, x + 0.09), (-1.34, -1.2), (1.2, 2.6), 0.02, skip="b")
        p.box("amber", (x - 0.045, x + 0.045), (-1.365, -1.3), (1.28, 2.52), 0.01, skip="b")
    p.light(1.5, -0.9, 2.7, "interior", 14, 0.4)
    p.light(1.5, -2.0, 1.9, "amber", 8, 0.4)
