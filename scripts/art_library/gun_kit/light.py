"""Autocannon, laser, missile pod and point defence in every size (#761), approved by the owner on 2026-12-24.

Drawn in the size of the first sheet, like guns.py; the missile pod in tile widths.
The count tells the size: one, two, three barrels, light rings or rocket boxes."""
import sys
from math import cos, pi, sin
import guns as kit  # the outlines of the first three guns
from mathutils import Matrix, Vector
from mesh import Piece
from shapes import GRAPHITE, STEEL, along, bolts, lamp as kit_lamp, octo, ring, side

SIZE = {"sm": 1, "md": 2, "lg": 3}
SCALE = {"sm": 0.769 / 3, "md": 0.769 * 2 / 3, "lg": 0.769}
DROP = 0.4875  # of the sheet: how deep the LG guns stand in their mount
RAISE = {"autocannon": {1: 0.47, 2: 0.18, 3: 0.0}, "laser-cannon": {1: 0.55, 2: 0.25}}  # metres higher, so that nothing leaves the tiles below 1.0 m


def post(p, n, raised, cap=False):
    """SM and MD stand on a post: dark, with four pale plates."""
    if n > 2:
        return
    k = 0.769 * n / 3
    low, r = (0.12 * n - raised) / k + DROP, 1.42
    tall = 0.92 - low
    p.lathe("secondary", [(r, low), (1.15, 0.94)] + [(0, 0.94)] * cap if p.lod else [(r, low), (r, low + tall * 0.2), (1.12, low + tall * 0.55), (1.12, 0.94)], (0, 0), 8, start=pi / 8, sharp=0.99)
    for i in range(0 if p.lod else 4):
        with p.at(turn=i * pi / 2 + pi / 4):
            p.prism("primary", [(1.0, low + tall * 0.22), (1.50, low + tall * 0.22), (1.30, 0.90), (1.0, 0.90)], -0.36, 0.36, "x", 0)


def repaint(p, slot, new, x=(-9, 9), y=(-9, 9), z=(-9, 9)):
    """Faces drawn so far whose middle lies in the box change their paint slot. In sheet units of the current frame."""
    back = p.matrix.inverted()
    for i, face in enumerate(p.faces):
        if p.slots[i] == slot:
            c = back @ (sum((p.verts[k] for k in face), Vector()) / len(face))
            if x[0] < c.x < x[1] and y[0] < c.y < y[1] and z[0] < c.z < z[1]:
                p.slots[i] = new


def marks(p, x, s, y, z, n, h=0.62):
    """The red hashes as flat paint, for the small sizes."""
    X = (x + 0.012) * s
    for i in range(n):
        a = y + i * 0.42
        q = [(X, a, z), (X, a + 0.24, z), (X, a + 0.58, z + h), (X, a + 0.34, z + h)]
        p.face("accent", q if s > 0 else q[::-1])


# ------------------------------------------------- autocannon: the approved broad wedge and drum, one or two barrels
BARRELS = {1: (0.0,), 2: (-0.42, 0.42), 3: (-0.56, 0.0, 0.56)}


def autocannon_body(n):
    def draw(p):
        big, thin = n > 1, p.lod and n == 1
        gap = {1: 0.62, 2: 0.90, 3: 0.96}[n]  # half the slot for the breech
        post(p, n, RAISE["autocannon"][n], cap=thin)
        if not thin:
            octo(p, "secondary", 1.9, 0.92, 1.26, bevel=0.08 if big else 0)
        for s, back, wide in ((1, -2.34, 1.93), (-1, -0.05, 1.93), (-1, -2.34, {1: 1.0, 2: 1.20, 3: 1.26}[n])):
            whole = back < -1
            q = [(back if not whole else -1.92, 1.18), (1.35, 1.18), (1.92, 1.52), (1.92, 1.84), (back if not whole else -1.92, 1.84)]
            if whole and n > 2:  # clear of the ring below
                q = [(-1.72, 1.18)] + q[1:] + [(-1.92, 1.4)]
            if not thin or whole:
                p.prism("secondary", q, *side(gap + 0.02, wide - 0.04, s), "x", 0.05 if big else 0)
            top = [(0.95, 2.98), (-1.55, 2.98), (-2.34, 2.42)] if whole else [(0.95, 2.98), (back, 2.98)]
            p.prism("primary", [(back, 1.80), (2.22, 1.80), (2.34, 2.02)] + top, *side(gap, wide, s), "x", 0.11, 2 if n > 2 and wide > 1.5 else 1)
        mid = (gap + 1.93) / 2
        for s in (-1, 1):  # dark sight slit and a lamp in the wedge
            with p.at(mid * s, 1.62, 2.52, tilt=-0.606):
                if not p.lod:
                    p.box("dark", (-0.32, 0.32), (-0.34, 0.34), (-0.03, 0.035), 0.0, skip="d")
                p.box("emit_b", (-0.22, 0.22), (-0.11, 0.11), (0.02, 0.07), 0, skip="d")
        # The roof wears the strong colour: a long plate on the right, a short one before the drum.
        for s, y0 in ((1, -1.48), (-1, 0.02)):
            x0, x1 = side(gap + 0.09, 1.85, s)
            if p.lod or not big:
                p.box("accent", (x0, x1), (y0, 0.90), (2.95, 3.04), 0, skip="d")
            else:
                c = 0.14
                p.prism("accent", [(x0 + c, y0), (x1 - c, y0), (x1, y0 + c), (x1, 0.9 - c), (x1 - c, 0.9), (x0 + c, 0.9), (x0, 0.9 - c), (x0, y0 + c)], 2.95, 3.05, "z", 0.03 if n > 2 else 0, skip_ends="0")
            if n > 2:
                bolts(p, [(s * (gap + 0.24), y0 + 0.16), (s * 1.70, 0.74)], 3.05)
        if not thin:
            marks(p, 1.93, 1, -1.60, 1.98, 3, 0.66)
            marks(p, 1.93, -1, 0.30, 1.98, 2, 0.66)
        # An open dark middle: the steel breeches of the barrels lie in it, a pale bar closes it at the back.
        p.box("secondary", (-gap - 0.05, gap + 0.05), (-1.90, 0.10), (1.24, 2.30), 0)
        for x in BARRELS[n]:
            q = {1: 0.40, 2: 0.33, 3: 0.27}[n]
            if thin:
                p.box("metal", (-q, q), (-1.80, 0.10), (2.2, 2.32 + q), 0, skip="d", shade=STEEL)
                continue
            with along(p, x, 0, 2.32):
                step = n > 1 and not p.lod
                p.lathe("metal", [(q, -1.80), (q, -0.95), (q * 0.78, -0.95), (q * 0.78, 0.0)] if step else [(q, -1.80), (q, 0.0)], (0, 0), 8, shade=STEEL)
                if n > 2 and not p.lod:
                    p.lathe("dark", [(q * 0.78, -0.70), (q * 0.98, -0.70), (q * 0.98, -0.45), (q * 0.78, -0.45)], (0, 0), 8)
        p.box("primary", (-gap - 0.02, gap + 0.02), (-2.44, -1.74), (1.90 if not thin else 2.2, 2.90), 0.09 if big else 0)
        if big:
            kit_lamp(p, "emit_a", 0, -2.02, 2.93, (0.9, 0.16, 0.06))
        else:
            p.box("emit_a", (-0.36, 0.36), (-2.14, -1.92), (2.88, 2.95), 0, skip="d")
        k = 14 if big else 6 if thin else 10
        with p.at(-1.22, -0.98, 2.08, roll=-pi / 2):  # the drum
            if thin:
                p.lathe("accent", [(0, 0), (0.76, 0), (0.76, 0.55), (0.36, 0.65), (0, 0.65)], (0, 0), k)
                return
            if big:
                p.lathe("secondary", [(0, 0), (0.82, 0), (0.82, 0.10), (0.76, 0.14)], (0, 0), k)
            p.lathe("primary", [(0.76, 0.0), (0.76, 0.25)] if big else [(0, 0), (0.76, 0), (0.76, 0.25)], (0, 0), k)
            p.lathe("accent", [(0.76, 0.25), (0.76, 0.40)], (0, 0), k)
            p.lathe("primary", [(0.76, 0.40), (0.76, 0.55), (0.36, 0.65)] if p.lod else [(0.76, 0.40), (0.76, 0.52), (0.62, 0.65), (0.36, 0.65)], (0, 0), k)
            p.lathe("metal", [(0.36, 0.62), (0.36, 0.67), (0.28, 0.71), (0, 0.71)] if big else [(0.36, 0.65), (0, 0.67)] if p.lod else [(0.36, 0.65), (0.30, 0.71), (0, 0.71)], (0, 0), 8, shade=STEEL)
        if big and not p.lod:  # the belt climbs out of the drum and runs into the breech
            end = BARRELS[n][0]
            path = [(-1.56, -0.98, 2.74), (-1.36, -0.98, 3.10), (-gap - 0.02, -0.98, 3.12), (end, -0.98, 2.56)]
            p.tube("dark", path, 0.20, 6, caps=False)
            for x, z in ((-1.36, 3.10), ((-1.36 - gap) / 2, 3.11), (-gap - 0.02, 3.12)):
                p.box("trim", (x - 0.06, x + 0.06), (-1.24, -0.72), (z + 0.02, z + 0.23), 0, skip="d")
    return draw


def autocannon_barrel(n):
    xs = BARRELS[n]
    r, w = {1: (0.40, 0.60), 2: (0.31, 0.86)}[n]  # sleeve, half width of the breech
    tip = {1: 5.0, 2: 5.7}[n]

    def draw(p):
        big, thin = n > 1, p.lod and n == 1
        c = w - 0.24
        if not thin:
            p.prism("secondary", [(-w, -0.62), (w, -0.62), (w, 0.42), (c, 0.62), (-c, 0.62), (-w, 0.42)], -0.5, 1.45, "y", 0)
        p.prism("primary", [(-w, -0.38), (-c, -0.58), (c, -0.58), (w, -0.38), (w, 0.38), (c, 0.62), (-c, 0.62), (-w, 0.38)], 1.36, 1.90, "y", 0.10)
        for x in xs:
            with along(p, x, 0, 0):
                k = 10 if big else 8
                ring(p, "metal", r, 1.8, 3.45, k, 0, GRAPHITE * 1.6)
                for a in () if p.lod else (2.15, 2.80):
                    p.lathe("dark", [(r, a), (r + 0.05, a + 0.04), (r + 0.05, a + 0.14), (r, a + 0.18)] if big else [(r, a), (r + 0.07, a + 0.12), (r, a + 0.24)], (0, 0), k, start=pi / k)
                p.lathe("metal", [(r * 0.73, 3.4), (r * 0.73, tip - 0.6)], (0, 0), k, shade=STEEL)
                ring(p, "accent", r * 1.10, tip - 0.85, tip - 0.10, 6 if thin else 8, 0.05)
                if p.lod:
                    p.lathe("dark", [(r * 1.05, tip - 0.10), (r * 1.05, tip), (0, tip)], (0, 0), 6 if thin else 8)
                    continue
                p.lathe("metal", [(r * 0.6, tip - 0.2), (r * 1.14, tip - 0.2), (r * 1.14, tip), (r * 0.62, tip)], (0, 0), 8, shade=STEEL)
                p.lathe("dark", [(r * 0.62, tip), (r * 0.56, tip - 0.4), (0, tip - 0.4)], (0, 0), 8)
        # The pale clamp with its red mark.
        a, h = xs[-1] + r + 0.10, r + 0.11
        if thin:
            return
        p.prism("primary", [(-a, -h * 0.55), (-a + 0.16, -h), (a - 0.16, -h), (a, -h * 0.55), (a, h * 0.55), (a - 0.16, h), (-a + 0.16, h), (-a, h * 0.55)], 3.30, 3.76, "y", 0.07)
        if not thin:
            p.box("accent", (-a * 0.62, a * 0.62), (3.42, 3.64), (h - 0.01, h + 0.015), 0.0, skip="d")
        if big and not p.lod:
            b, g = xs[-1] + r * 0.9, r * 1.02
            p.prism("secondary", [(-b, -g * 0.5), (-b + 0.12, -g), (b - 0.12, -g), (b, -g * 0.5), (b, g * 0.5), (b - 0.12, g), (-b + 0.12, g), (-b, g * 0.5)], 4.45, 4.62, "y", 0)
    return draw


def lg_autocannon_barrel(p):
    """The kit's own, with muzzle brakes in the strong colour."""
    kit.autocannon_barrel(p)
    repaint(p, "secondary", "accent", y=(5.5, 6.4))


def lg_laser_body(p):
    kit.laser_body(p)
    repaint(p, "primary", "accent", x=(-0.95, 0.95), y=(-2.7, -1.3), z=(2.7, 3.1))


def lg_laser_barrel(p):
    kit.laser_barrel(p)
    repaint(p, "primary", "accent", y=(6.0, 6.9))


# ------------------------------------------------- laser: the approved cheeks and lance, one or two shells with light between
def laser_body(n):
    def draw(p):
        big, thin = n > 1, p.lod and n == 1
        post(p, n, RAISE["laser-cannon"][n])
        octo(p, "secondary", 1.95, 0.92, 1.24, bevel=0.08 if big else 0)
        p.box("secondary", (-0.93, 0.93), (-1.95, -0.75), (1.2, 2.85), 0)
        for s in (-1, 1):
            if not thin:
                p.prism("secondary", [(-1.80, 1.18), (1.45, 1.18), (1.92, 1.72), (2.12, 1.90), (2.12, 2.36), (1.22, 3.30), (-1.32, 3.30), (-2.35, 2.60), (-2.35, 2.05), (-1.93, 1.72)], *side(0.92, 1.22, s), "x", 0.05 if big else 0)
            p.prism("primary", [(-1.55, 1.30), (1.30, 1.30), (1.92, 1.90), (1.92, 2.26), (1.08, 3.14), (-1.20, 3.14), (-2.12, 2.50), (-2.12, 2.04), (-1.80, 1.72)], *side(0.92 if thin else 1.18, 1.72, s), "x", 0.12)
            if not thin:
                marks(p, 1.72, s, -1.50, 1.62, 3)
            p.box("dark", side(1.70, 1.735, s), (0.30, 1.35), (1.62, 2.32), 0.0, skip="l" if s > 0 else "r")
            for i in range(0 if p.lod else 3 if big else 1):
                z = 1.70 + i * 0.21 if big else 1.9
                p.box("metal", side(1.72, 1.80, s), (0.34, 1.31), (z, z + 0.10), 0, shade=STEEL, skip="l" if s > 0 else "r")
            if big and not p.lod:
                with p.at(1.70 * s, 0.10, 2.62, roll=pi / 2 * s):
                    p.lathe("metal", [(0.34, 0), (0.34, 0.08), (0.27, 0.13), (0, 0.13)], (0, 0), 10, shade=STEEL)
            with p.at(1.47 * s, 0, 3.16):
                if big:
                    kit_lamp(p, "emit_b", 0, 0.55, 0.05, (0.18, 0.62, 0.10))
                else:
                    p.box("emit_b", (-0.10, 0.10), (0.24, 0.86), (-0.03, 0.10), 0, skip="d")
            if big:
                p.box("metal", side(1.10, 1.62, s), (-1.05, -0.35), (3.12, 3.22), 0, shade=GRAPHITE * 1.5, skip="d")
        for i in range(0 if p.lod else 5 if big else 4):  # cooler at the back
            x = -0.66 + i * (0.33 if big else 0.44)
            p.box("metal", (x - 0.06, x + 0.06), (-2.62, -1.94), (1.80, 2.74), 0, shade=STEEL * 1.1, skip="bu")
        p.box("accent", (-0.90, 0.90), (-2.66, -1.35), (2.72, 3.02), 0.09)
        if not thin:
            p.box("secondary", (-0.94, 0.94), (-2.62, -1.9), (1.76, 1.90), 0)
        if big:
            kit_lamp(p, "emit_a", 0, -1.9, 3.03, (0.9, 0.16, 0.06))
        else:
            p.box("emit_a", (-0.42, 0.42), (-2.0, -1.78), (3.0, 3.07), 0, skip="d")
    return draw


def laser_tip(n):
    return 7.52 - 1.38 * (3 - n)


def laser_barrel(n):
    def draw(p):
        big, thin, end = n > 1, p.lod and n == 1, laser_tip(n)
        back = end - 7.52  # the emitter moves back, one shell for each size
        p.prism("primary", [(-0.74, -0.42), (-0.74, 0.42), (-0.46, 0.70), (0.46, 0.70), (0.74, 0.42), (0.74, -0.42), (0.46, -0.62), (-0.46, -0.62)], -1.30, 1.55, "y", 0.07 if big else 0)
        p.box("secondary", (-0.40, 0.40), (-0.95, 1.05), (0.66, 0.80), 0, skip="d")
        p.box("emit_a", (-0.13, 0.13), (-0.75, 0.85), (0.79, 0.825), 0.0, skip="d")
        with along(p):
            p.lathe("dark", [(0.46, 1.5), (0.46, 6.9 + back)], (0, 0), 8, start=pi / 8)
            for i in range(n):
                a = 1.72 + 1.38 * i
                if big and not p.lod:
                    ring(p, "secondary", 0.64, a - 0.08, a + 1.08, 8, 0)
                ring(p, "primary", 0.76, a + 0.04, a + 0.92, 8, 0.09, hole=0 if big and not p.lod else 0.4)
                ring(p, "emit_a", 0.52, a + 1.0, a + 1.36, 8, 0.0)
            ring(p, "secondary", 0.84, 5.92 + back, end if p.lod else 7.30 + back, 8, 0.10)
            ring(p, "accent", 0.93, 6.08 + back, 6.82 + back, 8, 0.10)
            if p.lod:
                p.lathe("emit_a", [(0.6, end + 0.01), (0, end + 0.01)], (0, 0), 8, start=pi / 8)
            else:
                ring(p, "metal", 0.80, 7.22 + back, end, 8, 0.08, STEEL, 0.52)
                with p.at(turn=pi / 8):
                    p.lathe("dark", [(0.52, end), (0.44, end - 0.32)], (0, 0), 8)
                    p.lathe("emit_a", [(0.46, end - 0.30), (0.30, end - 0.22), (0, end - 0.18)], (0, 0), 8)
        for s in (-1, 1):  # coolant pipes along both sides
            if not p.lod:
                p.tube("metal", [(0.62 * s, 1.35, -0.42), (0.86 * s, 1.75, -0.46), (0.86 * s, 5.75 + back, -0.46), (0.70 * s, 6.05 + back, -0.40)], 0.10, 6 if big else 4, shade=STEEL, caps=False)
            if not thin:
                p.prism("primary", [(6.2 + back, -0.24), (6.42 + back, -0.24), (6.68 + back, 0.24), (6.46 + back, 0.24)], *side(0.85, 0.945, s), "x", 0)
    return draw


# ------------------------------------------------- missile pod: boxes of tubes that look up, a red nose in every tube
class Pen(Piece):
    """The station kit's piece, measured in tile widths."""
    def _solid(self, bm, slot, bevel, segments, shade, keep=lambda n: True):
        if not self.lod:
            return super()._solid(bm, slot, bevel, segments, shade, keep)
        size = sorted(max(v.co[i] for v in bm.verts) - min(v.co[i] for v in bm.verts) for i in range(3))
        if size[2] < .10 or (size[1] < .03 and not slot.startswith(("emit", "amber"))):
            return bm.free()
        self.lod = 0
        super()._solid(bm, slot, 0, 1, shade, keep)
        del self.lod

    def cut(self, slot, ring, lo, hi, axis="z", bevel=0.0, shade=1.0, skip=""):
        self.prism(slot, ring, lo, hi, axis, bevel, 1, shade, skip)

    def quad(self, slot, pts, shade=1.0):
        self.face(slot, pts, shade=shade)


def octagon(r, cut=0.42):
    c = r * (1 - cut)
    return [(r, -c), (r, c), (c, r), (-c, r), (-r, c), (-r, -c), (-c, -r), (c, -r)]


def chamfered(x0, x1, z0, z1, c):
    return [(x0 + c, z0), (x1 - c, z0), (x1, z0 + c), (x1, z1 - c), (x1 - c, z1), (x0 + c, z1), (x0, z1 - c), (x0, z0 + c)]


def both(p, slot, ring, inner, outer, bevel, shade=1.0, skip_inner=True):
    """The same plate on both sides, cut from its side view."""
    for s in (-1, 1):
        lo, hi = sorted((inner * s, outer * s))
        p.cut(slot, ring, lo, hi, "x", bevel, shade, ("0" if s > 0 else "1") if skip_inner else "")


def plate_slashes(p, x, s, y, z, n=3, h=.13, w=.05, gap=.09, lean=.07):
    """Red hashes painted on a side plate at x."""
    X = (x + .003) * s
    for i in range(n):
        a = y + i * gap
        q = [(X, a, z), (X, a + w, z), (X, a + w + lean, z + h), (X, a + lean, z + h)]
        p.quad("accent", q if s > 0 else q[::-1])


def slab(p, slot, x, y, z, shade=1.0, skip=""):
    if p.lod and p.W < 3 and slot in ("metal", "dark"):
        return
    p.box(slot, x, y, z, 0, 1, shade, skip)


def lathe_y(p, slot, prof, x, z, sides, shade=1.0, sharp=.95, y=0.0, turn=None):
    """A turned part along the barrel. prof: (radius, distance ahead)."""
    with p.at(x, y, z, tilt=-pi / 2):
        with p.at(turn=pi / sides if turn is None else turn):
            p.lathe(slot, prof, (0, 0), sides, shade=shade, sharp=sharp)


def vents(p, x, z, y0, y1, count, axis_x, lift=.004):
    """Dark slot with steel ribs on a flat top."""
    a, b = axis_x
    slab(p, "dark", (a, b), (y0, y1), (z - .01, z + lift), skip="d")
    step = (y1 - y0) / count
    for i in range(count):
        c = y0 + step * (i + .5)
        slab(p, "metal", (a + .012, b - .012), (c - step * .22, c + step * .22), (z, z + .016), GRAPHITE * 1.6, "d")


def lamp(p, slot, x, y, z):
    slab(p, "dark", (x[0] - .012, x[1] + .012), (y[0] - .012, y[1] + .012), (z[0] - .01, z[1] - .006))
    slab(p, slot, x, y, z)



MOUTH = .058


def missiles(y, n):
    y.cut("secondary", octagon(.485), .112, .195, "z", .012 if n > 1 else 0)
    y.lathe("secondary", [(.36, .19), (.33, .30)], (0, 0), 8, start=pi / 8, sharp=.98)
    # Boxes side by side: centre x, half width, tubes across and up. One tube for each missile of a salvo, so that a
    # player can count what is loaded: 4, 8 and 12. packages/render/src/loaded-tubes.ts knows where they are.
    boxes = {1: [(0, .37, 2, 2)], 2: [(-.26, .205, 2, 2), (.26, .205, 2, 2)], 3: [(-.325, .138, 2, 2), (0, .138, 2, 2), (.325, .138, 2, 2)]}[n]
    zc, hh = .62, {1: .25, 2: .275, 3: .285}[n]
    back, front = -.33, .30
    tilt = .56
    # Yoke: a dark cradle under the boxes, a mast between them.
    y.cut("secondary", chamfered(-.36, .36, .22, .34, .03), -.24, .20, "y", .014)
    if n == 1:
        both(y, "secondary", [(-.17, .24), (.13, .24), (.09, .68), (.03, .74), (-.07, .74), (-.13, .68)], .37, .455, 0, skip_inner=False)
        for s in (-1, 1):
            with y.at(.455 * s, -.02, .64, roll=pi / 2 * s):
                y.lathe("metal", [(.055, 0), (.055, .012), (.038, .022), (0, .022)], (0, 0), 6, shade=STEEL)
    else:
        # A dark mast with a pale cap and a lamp in every gap between the boxes.
        gap = (boxes[1][0] - boxes[1][1] - boxes[0][0] - boxes[0][1]) / 2
        for mx in (0,) if n == 2 else (-.1625, .1625):
            y.cut("secondary", [(-.30, .24), (.22, .24), (.20, zc + hh + .02), (.10, zc + hh + .08), (-.22, zc + hh + .08), (-.30, zc + hh)], mx - gap - .005, mx + gap + .005, "x", 0)
            w = gap + .032
            y.cut("primary", [(-.27, zc + hh + .05), (.12, zc + hh + .05), (.16, zc + hh + .08), (.10, zc + hh + .14), (-.20, zc + hh + .14), (-.27, zc + hh + .09)], mx - w, mx + w, "x", .018)
            lamp(y, "emit_a", (mx - w * .4, mx + w * .4), (-.14, .02), (zc + hh + .135, zc + hh + .150))
    for cx, hw, nx, nz in boxes:
        with y.at(cx, 0, zc, tilt=tilt):
            y.cut("secondary", chamfered(-hw, hw, -hh, hh, .03), back + .03, front - .05, "y", .01)
            # Pale armour: roof, floor and the two flanks, with dark joints between them.
            y.cut("primary", chamfered(-hw - .022, hw + .022, -hh - .022, hh + .022, .05), back + .10, front - .13, "y", .02)
            y.cut("primary", chamfered(-hw - .012, hw + .012, -hh - .012, hh + .012, .04), front - .10, front - .02, "y", .016)
            # Roof: red hashes and an amber lamp.
            Z = hh + .022 + .003
            y.quad("accent", [(-hw * .84, -.205, Z), (hw * .84, -.205, Z), (hw * .84, -.03, Z), (-hw * .84, -.03, Z)])
            lamp(y, "amber", (-hw * .70, -hw * .20), (.06, .11), (Z - .006, Z + .014))
            vents(y, 0, Z - .003, .02, .15, 3, (hw * .1, hw * .8)) if n > 1 else None
            outside = [(-1, 1)] if n == 1 else [()] if not cx else [(1,) if cx > 0 else (-1,)]
            for s in outside[0]:
                plate_slashes(y, hw + .022, s, -.22, -hh * .45, 3, .15, .05, .092, .07)
            # Back: blast doors with ribs.
            slab(y, "dark", (-hw * .82, hw * .82), (back + .015, back + .04), (-hh * .82, hh * .82), skip="b")
            for i in range(nz):
                z0 = -hh * .82 + (i + .5) * hh * 1.64 / nz
                slab(y, "metal", (-hw * .74, hw * .74), (back, back + .02), (z0 - hh * .55 / nz, z0 + hh * .55 / nz), STEEL, "b")
            # Tubes with a missile in each.
            px, pz = 2 * hw / nx, 2 * hh / nz
            r = min(px, pz) * .44; sd = 8
            y.cut("secondary", chamfered(-hw + .012, hw - .012, -hh + .012, hh - .012, .03), front - .03, front + .004, "y", 0)
            if n == 3:  # the narrow boxes have room between their rows: a pale rib with a red mark
                slab(y, "primary", (-hw * .80, hw * .80), (front, front + .022), (-.040, .040), skip="f")
                y.quad("accent", [(x, front + .0235, z) for x, z in ((-hw * .30, .018), (hw * .30, .018), (hw * .30, -.018), (-hw * .30, -.018))])
            for i in range(nx):
                for k in range(nz):
                    x, z = -hw + (i + .5) * px, -hh + (k + .5) * pz
                    if y.lod:
                        for sl, rr, lift in (("dark", r, .008), ("accent", r * .56, .014)):
                            y.quad(sl, [(x + rr * cos(k6 * pi / 3), front + lift, z - rr * sin(k6 * pi / 3)) for k6 in range(6)])
                        continue
                    # The mouth stands further out than the nose: without a missile it is a dark hole.
                    lathe_y(y, "metal", [(r, front), (r, front + MOUTH), (r * .84, front + MOUTH)], x, z, sd, STEEL, y=0)
                    lathe_y(y, "dark", [(r * .84, front + MOUTH), (r * .80, front + .006), (r * .5, front + .006)], x, z, sd)
                    lathe_y(y, "accent", [(r * .56, front + .004), (r * .44, front + .026), (0, front + .05)], x, z, 6, sharp=.2)


# ------------------------------------------------- small point defence: the approved one with a single drum and a low eye
def defence_body(p):
    """The approved outline; one drum for SM, two for MD."""
    p.lathe("secondary", [(1.10, 0.0), (0.84, 0.7), (0.78, 1.72)] if p.lod else [(1.10, 0.0), (1.10, 0.18), (0.80, 0.8), (0.80, 1.62), (0.88, 1.72)], (0, 0), 10, sharp=0.99)
    for k in range(0 if p.lod else 4):
        with p.at(turn=k * pi / 2 + pi / 4):
            p.prism("primary", [(0.70, 0.30), (1.16, 0.30), (0.96, 0.86), (0.96, 1.50), (0.70, 1.50)], -0.30, 0.30, "x", 0)
    octo(p, "secondary", 0.90, 1.70, 1.98, bevel=0)
    for s in (-1, 1):
        p.prism("primary", [(-0.95, 1.95), (0.62, 1.95), (0.86, 2.20), (0.86, 2.70), (0.40, 3.18), (-0.62, 3.18), (-0.95, 2.90)], *side(0.46, 0.84, s), "x", 0.08)
        repaint(p, "primary", "accent", x=side(0.40, 0.90, s), y=(-0.9, 0.80), z=(2.75, 3.30))
        p.box("accent", side(0.49, 0.81, s), (-0.58, 0.36), (3.14, 3.24), 0, skip="d")
        if not p.lod:
            p.box("dark", side(0.52, 0.78, s), (0.02, 0.30), (3.22, 3.26), 0, skip="d")
        p.box("emit_b", side(0.56, 0.74, s), (0.07, 0.25), (3.24, 3.29), 0, skip="d")
    with p.at(-0.82, -0.22, 2.56, roll=-pi / 2):  # the drum
        if p.lod:
            p.lathe("accent", [(0.50, 0.0), (0.50, 0.46), (0, 0.50)], (0, 0), 12)
        else:
            p.lathe("accent", [(0, 0), (0.50, 0), (0.50, 0.14)], (0, 0), 12)
            p.lathe("primary", [(0.50, 0.14), (0.50, 0.26)], (0, 0), 12)
            p.lathe("accent", [(0.50, 0.26), (0.50, 0.42), (0.40, 0.52), (0.18, 0.52)], (0, 0), 12)
            p.lathe("metal", [(0.18, 0.52), (0.18, 0.58), (0, 0.58)], (0, 0), 8, shade=STEEL)
    if not p.lod:
        with p.at(0.82, -0.22, 2.56, roll=pi / 2):
            p.lathe("metal", [(0.30, 0), (0.30, 0.10), (0.22, 0.16), (0, 0.16)], (0, 0), 8, shade=STEEL)
    p.box("secondary", (-0.50, 0.50), (-1.05, -0.30), (1.96, 3.02), 0)
    # The eye leans behind the head.
    with p.at(0, -0.98, 3.38, tilt=-0.30):
        p.prism("secondary", [(-0.62, -0.18), (-0.46, -0.34), (0.46, -0.34), (0.62, -0.18), (0.62, 0.18), (0.46, 0.32), (-0.46, 0.32), (-0.62, 0.18)], -0.13, 0.05, "y", 0)
        p.box("dark", (-0.50, 0.50), (0.04, 0.07), (-0.24, 0.24), 0, skip="f")
        for i in range(2):
            p.box("emit_a", (-0.38, 0.38), (0.06, 0.085), (-0.14 + i * 0.22, -0.08 + i * 0.22), 0, skip="f")
        if not p.lod:
            p.box("accent", (-0.44, 0.44), (-0.18, -0.12), (-0.20, 0.20), 0, skip="b")


def defence_housing(p):
    p.box("secondary", (-0.42, 0.42), (-0.45, 0.70), (-0.36, 0.40), 0)
    with along(p):
        ring(p, "accent", 0.44, 0.62, 1.42, 8, 0.07)
        ring(p, "primary", 0.46, 1.06, 1.24, 8, 0.0)


def defence_barrels(p):
    with along(p):
        if p.lod:
            return ring(p, "metal", 0.28, 1.4, 3.15, 6, 0, GRAPHITE * 1.8)
        for k in range(6):
            a = 2 * pi * k / 6
            p.lathe("metal", [(0.075, 1.4), (0.075, 3.15), (0, 3.15)], (0.21 * cos(a), 0.21 * sin(a)), 5, shade=GRAPHITE * 1.8)
        ring(p, "metal", 0.31, 2.18, 2.30, 8, 0, STEEL)
        ring(p, "accent", 0.33, 2.80, 3.02, 8, 0)


def md_defence_body(p):
    kit.defence_body(p)
    for s in (-1, 1):  # both drums in the strong colour, with a pale band
        repaint(p, "accent", "trim", *[side(0.7, 1.4, s)])
        repaint(p, "primary", "accent", x=side(0.79, 1.4, s), y=(-0.8, 0.4), z=(2.0, 3.1))
        repaint(p, "trim", "primary", *[side(0.7, 1.4, s)])
        repaint(p, "primary", "accent", x=side(0.47, 0.83, s), y=(-0.9, 0.80), z=(2.75, 3.30))


def pod(n):
    def draw(p):
        p.__class__ = Pen; p.W = float(n)  # far versions drop parts by their share of a tile
        missiles(p, n)
        p.__class__ = Piece
    return draw


def table():
    out = {}
    for size, n in SIZE.items():
        foot = dict(foot=0.4 * n, top=0.12 * n)
        raised = lambda kind: dict(scale=SCALE[size], drop=DROP * SCALE[size] - RAISE[kind][n], **foot)
        out[f"autocannon.{size}"] = dict(raised("autocannon"), pivot=(0, 0.2, 2.2), muzzles=[(x, {1: 5.0, 2: 5.7, 3: 6.42}[n]) for x in BARRELS[n]],
                                         parts=[("yaw", None, autocannon_body(n)), ("pitch", "yaw", None), ("barrel", "pitch", autocannon_barrel(n) if n < 3 else lg_autocannon_barrel)])
        if n < 3:
            out[f"laser-cannon.{size}"] = dict(raised("laser-cannon"), pivot=(0, 0.1, 2.4), muzzles=[(0, laser_tip(n))], parts=[("yaw", None, laser_body(n)), ("pitch", "yaw", None), ("barrel", "pitch", laser_barrel(n))])
        # Rockets leave from the middle of the tubes, which look up by 32 degrees.
        out[f"missile-pod.{size}"] = dict(scale=float(n), drop=0.0, **foot, pivot=(0, 0, 0.78), muzzles=[(0, 0.26)], parts=[("yaw", None, pod(n))])
    out["laser-cannon.lg"] = dict(kit.SHEET["laser-cannon.lg"], parts=[("yaw", None, lg_laser_body), ("pitch", "yaw", None), ("barrel", "pitch", lg_laser_barrel)])
    out["point-defense.sm"] = dict(scale=0.31, drop=2.56 * 0.31 - 0.91, foot=0.4, top=0.12, pivot=(0, 0.05, 2.56), muzzles=[(0, 3.15)],
                                   parts=[("yaw", None, defence_body), ("pitch", "yaw", None), ("barrel", "pitch", defence_housing), ("spin", "barrel", defence_barrels)])
    md = kit.SHEET["point-defense.md"]
    out["point-defense.md"] = dict(md, parts=[("yaw", None, md_defence_body)] + md["parts"][1:])
    return out
