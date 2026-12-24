"""Shapes of the crew packs (#738): fifteen backpacks in one box, each with a job that shows from across a room.

The box, in rig voxels (1/32 m): 20 wide, 13 to 44 high and at most 17 behind the spine. The body of a pack runs from the hips
to the shoulders. A head that looks up in flight or down a sight comes down to z 37 right behind the neck, 38.5 at y -12 and 44
at y -14, so nothing stands higher there, and anything tall stands on the left. The
right side is flat, because a long gun hangs there. Everything wider than the back starts behind y -7.6, where elbows swing.

+X is the wearer's right, +Y ahead, +Z up. No bpy in here: crew_packs.py turns these into models.
"""
import math

import numpy as np

from cr.armor import BK
from cr.blocks import EDGE, FACE, K, UNDER, VOX, _split, clear_planes

P, S, A, M, D, E, EB = "suit_primary", "suit_secondary", "accent", "metal", "dark", "emit", "emit_b"
GLOW = (E, EB)
B = "chest"
X = 9.85          # half width of a full pack
DROP = 1.2        # the packs are drawn this much higher than they hang; only the frame is drawn in place
SLIM = 0.955      # and this much wider: with a gun on the pack, a swinging arm needs the rest


def rect(x0, x1, z0, z1, c=0.0, low=None):
    """Outline of a box with cut corners; low = another cut for the two lower ones."""
    t, b = c, c if low is None else low
    out = [(x0 + b, z0), (x1 - b, z0)] if b else [(x0, z0), (x1, z0)]
    out += [(x1, z0 + b)] if b else []
    out += [(x1, z1 - t), (x1 - t, z1), (x0 + t, z1), (x0, z1 - t)] if t else [(x1, z1), (x0, z1)]
    return out + ([(x0, z0 + b)] if b else [])


def ngon(cx, cz, r, n=8, turn=None):
    a0 = math.pi / n if turn is None else math.radians(turn)
    return [(cx + r * math.cos(a0 + 2 * math.pi * i / n), cz + r * math.sin(a0 + 2 * math.pi * i / n)) for i in range(n)]


class Pack(K):
    """The study's block kit with outlined plates and drums, and a light fall-off painted down every block."""

    def __init__(self, name):
        super().__init__(name, "wide", tone=0.02)

    def _paint(self, mat, sh, first):
        if mat in GLOW:
            self.b.prim_shade[-1] = 1.0
            return
        at = np.asarray(self.b.verts[-1])
        base, (z0, z1) = self.b.nv - len(at), (at[:, 2].min(), at[:, 2].max())
        fall, out = 0.1 * min(1.0, (z1 - z0) / VOX / 4.0), []
        for face in self.b.faces[first:]:
            q = at[[i - base for i in face]]
            n = sum(np.cross(q[i], q[(i + 1) % len(q)]) for i in range(len(q)))
            n = n / max(np.linalg.norm(n), 1e-15)
            s = sh * (EDGE if max(abs(n)) < 0.98 else UNDER if n[2] < -0.9 else 0.97 if n[2] > 0.9 else FACE)
            out += [float(min(1.0, s * (1.0 - fall * (1.0 - (p[2] - z0) / max(z1 - z0, 1e-6))))) for p in q]
        self.b.prim_shade[-1] = out

    def c(self, bone, x0, x1, y0, y1, z0, z1, mat, r=0.24, seg=1, sh=1.0, cut=None, tone=None):
        n, first = len(self.b.verts), len(self.b.faces)
        mat, sh = _split(mat, sh)
        super().c(bone, x0, x1, y0, y1, z0, z1, mat, r=r, seg=seg, sh=1.0, cut=cut, tone=0.0)
        if len(self.b.verts) > n:
            self._paint(mat, sh, first)

    def plate(self, pts, a0, a1, mat, axis="y", r=0.3, sh=1.0):
        """Extruded outline: axis "y" = (x, z) seen from behind, "x" = (y, z) seen from the side, "z" = (x, y) from above."""
        mat, sh = _split(mat, sh)
        a0, a1 = min(a0, a1), max(a0, a1)
        if sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(pts, pts[1:] + pts[:1])) < 0:
            pts = pts[::-1]
        lo, hi = [min(p[i] for p in pts) for i in (0, 1)], [max(p[i] for p in pts) for i in (0, 1)]
        order = {"y": (0, 2, 1), "x": (1, 2, 0), "z": (0, 1, 2)}[axis]
        box = [0.0] * 6
        for i, (a, b) in zip(order, ((lo[0], hi[0]), (lo[1], hi[1]), (a0, a1))):
            box[i], box[i + 3] = a, b
        clear_planes(box, self.boxes)
        n0, n1 = [box[i] - self.skin for i in order], [box[i + 3] + self.skin for i in order]
        pts = [tuple(n0[i] + (p[i] - lo[i]) * (n1[i] - n0[i]) / max(hi[i] - lo[i], 1e-6) for i in (0, 1)) for p in pts]
        first = len(self.b.faces)
        with self.b.ctx(bone=B, shade=1.0):
            self.b.vprism(pts, n0[2], n1[2], mat, r=min(r, 0.32 * (a1 - a0)), axis=axis)
        self._paint(mat, sh, first)

    def drum(self, p0, p1, radius, mat, seg=8, r=0.3, sh=1.0):
        mat, sh = _split(mat, sh)
        first = len(self.b.faces)
        with self.b.ctx(bone=B, shade=1.0):
            self.b.vcyl(p0, p1, radius, mat, seg=seg, r=r)
        self._paint(mat, sh, first)

    # ---------------------------------------------------------------- what the packs share
    def box(self, x0, x1, z0, z1, y0, y1, mat, c=0.0, low=None, r=0.3, sh=1.0):
        """Plate from depth y0 to y1 with cut corners, seen from behind."""
        self.plate(rect(x0, x1, z0, z1, c, low), y0, y1, mat, r=r, sh=sh)

    def tile(self, x0, x1, z0, z1, y, d, mat, **kw):
        """Small thing standing d out of the face at y; its buried side is left out."""
        self.bk(B, x0, x1, z0, z1, y, d, mat, **kw)

    def tiles(self, x0, x1, z0, z1, y, d, mat, **kw):
        self.bm(B, x0, x1, z0, z1, y, d, mat, **kw)

    def left(self, y0, y1, z0, z1, x, d, mat):
        self.o(B, y0, y1, z0, z1, x, d, mat, side="L")

    def right(self, y0, y1, z0, z1, x, d, mat):
        self.o(B, y0, y1, z0, z1, x, d, mat, side="R")

    def lamp(self, x, z, w, h, y, mat, bezel=D, edge=0.55):
        """A light in a dark bezel."""
        self.tile(x - w / 2 - edge, x + w / 2 + edge, z - h / 2 - edge, z + h / 2 + edge, y, 0.45, bezel)
        self.tile(x - w / 2, x + w / 2, z - h / 2, z + h / 2, y, 0.75, mat)

    def frame(self, pad=S, buckle=A, w=6.2, z0=21.8, z1=36.6, y=-7.9):
        """How it is worn: a panel with pads against the back, a hip belt, and straps over both shoulders."""
        self.box(-w, w, z0, z1, y, BK + 0.1, D, c=1.0)
        self.m(B, 1.1, 4.8, BK - 0.4, BK + 0.75, 29.6, 36.4, pad + "@0.85", cut="-y")
        self.c(B, -5.0, 5.0, BK - 0.4, BK + 0.75, 24.0, 28.4, pad + "@0.85", cut="-y")
        strap = [(BK - 0.6, 37.15), (4.6, 37.15), (5.2, 36.6), (5.2, 33.8), (3.5, 33.8), (3.5, 35.6), (BK - 0.6, 35.6)]          # under the rim of a helmet
        for x in (-1, 1):
            self.plate(rect(-7.0, -1.8, 22.7, 24.5), x * 6.0, x * 7.75, D, axis="x", r=0.2)          # hip belt
            self.plate(strap, x * 4.8, x * 6.4, D, axis="x", r=0.2)                                 # shoulder strap
            self.plate(rect(3.8, 5.6, 35.0, 36.1), x * 4.6, x * 6.6, buckle, axis="x", r=0.15)
        self.framed = len(self.b.verts)

    def close(self, w, z0, z1, y, mat, c=1.0):
        """Block between the shell and the back: it fills the gap, and is narrow where the arms swing past."""
        self.box(-w, w, z0, z1, y, BK - 0.6, mat, c=c)

    def hang(self):
        """Lower everything but the frame to where the head is clear of it, and take it in for the arms."""
        for i in range(self.framed, len(self.b.verts)):
            self.b.verts[i] = np.asarray(self.b.verts[i], float) * (SLIM, 1.0, 1.0) - (0.0, 0.0, DROP * VOX)

    def handle(self, y=-12.6, z=38.0, w=2.7, mat=D):
        self.m(B, w - 0.8, w, y - 0.55, y + 0.55, z - 0.5, z + 1.5, mat)
        self.c(B, -w, w, y - 0.6, y + 0.6, z + 1.2, z + 2.0, mat)

    def aerial(self, x, y, z0, z1, tip=None, foot=M):
        self.c(B, x - 0.95, x + 0.95, y - 0.95, y + 0.95, z0, z0 + 1.7, foot)
        self.c(B, x - 0.38, x + 0.38, y - 0.38, y + 0.38, z0 + 1.4, z1 - 0.8, D)
        self.c(B, x - 0.6, x + 0.6, y - 0.6, y + 0.6, z1 - 1.3, z1, tip or A)


# ================================================================ Sidereal's medical mark (#497)
# Outlines in units of its half width, (across, up). Keep a quarter of its width clear all round; never turn or stretch it.
_V = [(-1.0, 0.2), (0.0, -0.9), (0.0, -0.33), (-0.48, 0.2)]
MARK = (_V, [(-u, w) for u, w in _V], [(0.0, 0.08), (0.42, 0.5), (0.0, 0.92), (-0.42, 0.5)])


def mark(b, bone, cx, cz, y0, y1, size, slot, wide=1.0):
    for outline in MARK:
        points = [(cx + size * wide * u, cz + size * w) for u, w in outline]
        turn = sum(points[i][0] * points[(i + 1) % 4][1] - points[(i + 1) % 4][0] * points[i][1] for i in range(4))
        with b.ctx(bone=bone, shade=1.0):
            b.vprism(points if turn > 0 else points[::-1], y0, y1, slot, r=0.04, axis="y")


# ================================================================ the packs
def field(k):
    """What everybody starts with: a canvas pack in the colours of the suit, two buckled straps and a bedroll."""
    k.frame()
    k.box(-8.3, 8.3, 22.4, 36.0, -12.6, -7.4, P, c=0.9)
    k.box(-X, X, 33.0, 38.4, -13.5, -7.6, S, c=1.1, low=0.4)                           # lid and its flap
    k.box(-7.3, 7.3, 30.2, 34.2, -14.1, -12.0, S, c=0.0, low=1.2)
    k.right(-12.2, -7.8, 23.0, 33.2, 8.2, 1.65, P + "@0.94")                           # flat pocket on the gun's side
    k.right(-11.4, -8.6, 28.2, 29.4, 9.7, 0.45, A)                                     # its clip
    k.tiles(4.3, 6.0, 22.8, 36.6, -12.5, 1.95, A)                                      # straps and buckles
    k.tiles(3.9, 6.4, 27.4, 29.6, -14.3, 0.55, M)
    k.tiles(4.6, 5.7, 28.0, 29.0, -14.8, 0.2, D)
    k.box(-3.4, 3.4, 23.0, 29.2, -14.6, -12.2, P, c=0.7)                               # pocket
    k.box(-3.7, 3.7, 26.9, 29.6, -15.0, -12.2, S, c=0.0, low=0.8)
    k.tile(-0.7, 0.7, 26.2, 27.6, -14.9, 0.5, A)
    k.lamp(0, 32.5, 4.4, 1.7, -14.0, E)
    k.left(-12.0, -8.0, 22.8, 27.4, 8.2, 1.7, S)                                       # flask in a side pocket
    k.drum((-8.5, -10.0, 25.0), (-8.5, -10.0, 32.0), 1.5, M)
    k.drum((-8.5, -10.0, 31.4), (-8.5, -10.0, 32.8), 1.0, A, r=0.2)
    k.drum((-8.0, -10.6, 20.4), (8.0, -10.6, 20.4), 2.15, S)                           # bedroll
    for x in (-5.8, 4.5):
        k.drum((x, -10.6, 20.4), (x + 1.3, -10.6, 20.4), 2.45, A, r=0.12)
    k.handle()


def engineer(k):
    """Tool cabinet: a lit status board over two drawers, a cable reel on the left and a beacon."""
    k.frame()
    k.box(-X, X, 22.0, 37.0, -12.8, -7.8, P, c=1.3)
    k.box(-X - 0.1, X + 0.1, 35.4, 38.4, -13.6, -7.6, S, c=0.9, low=0.3)
    k.box(-8.0, 8.0, 29.8, 35.0, -13.5, -12.2, D, c=0.5)                               # status board, four panes
    k.tiles(0.55, 7.2, 32.7, 34.3, -13.4, 0.45, E)
    k.tiles(0.55, 7.2, 30.5, 32.1, -13.4, 0.45, E)
    for z in (22.7, 26.2):                                                            # drawers
        k.box(-8.0, 8.0, z, z + 3.1, -13.9, -12.2, S, c=0.4)
        k.tile(-7.0, 7.0, z + 1.9, z + 2.8, -13.8, 0.75, A)
        k.tiles(5.2, 6.6, z + 0.5, z + 1.4, -13.8, 0.35, M)
    k.tiles(8.3, X + 0.1, 21.9, 24.6, -12.7, 0.7, A)                                   # corner guards
    k.right(-12.0, -8.4, 25.4, 34.4, X - 0.1, 0.2, S)
    k.drum((-10.1, -10.3, 30.4), (-8.6, -10.3, 30.4), 2.6, A, seg=10)                  # cable reel
    k.drum((-10.25, -10.3, 30.4), (-9.6, -10.3, 30.4), 1.5, D, r=0.15)
    k.left(-10.9, -9.7, 23.0, 28.4, X - 0.1, 0.35, A)
    k.c(B, -8.0, -5.4, -13.6, -11.4, 38.1, 38.9, D)
    k.c(B, -7.5, -5.9, -13.2, -11.8, 38.6, 40.3, EB)
    k.handle(w=3.2)


def medic(k):
    """White case with a dark plate for the medical mark, red latches, two vials and a rolled blanket."""
    k.frame(buckle=A)
    k.box(-9.5, 9.5, 22.0, 37.8, -12.6, -7.6, P, c=2.2)
    k.box(-X, X, 21.7, 38.1, -10.9, -9.7, A, c=2.3, r=0.2)                             # gasket between the halves
    k.box(-7.7, 7.7, 23.2, 36.6, -13.5, -12.0, P, c=1.7)
    k.box(-4.7, 4.7, 26.2, 35.2, -13.9, -13.0, D, c=1.0)
    mark(k.b, B, 0.0, 30.7, -14.35, -13.7, 3.0, E, wide=1 / SLIM)                       # keeps its shape
    k.tile(-5.2, 5.2, 23.9, 25.1, -13.4, 0.35, A)
    k.tiles(7.0, 8.9, 28.8, 32.0, -12.5, 1.5, A)                                       # latches
    k.tiles(7.4, 8.5, 29.8, 31.0, -13.9, 0.3, M)
    k.left(-12.2, -8.2, 24.6, 26.0, 9.4, 0.75, D)                                      # vials
    k.left(-12.2, -8.2, 32.6, 34.0, 9.4, 0.75, D)
    for y in (-11.2, -9.2):
        k.drum((-9.45, y, 25.6), (-9.45, y, 33.0), 0.72, EB, seg=6, r=0.15)
    k.right(-12.0, -8.4, 25.6, 34.2, 9.4, 0.4, S)
    k.drum((-6.4, -13.3, 38.8), (6.4, -13.3, 38.8), 1.6, S)                           # blanket
    k.m(B, 3.4, 4.7, -15.1, -11.9, 37.1, 40.6, A)


def pilot(k):
    """Folded parachute: four flaps meet under a pin, a pull handle beside them, an oxygen bottle on the left."""
    k.frame(y=-7.6)
    k.close(7.3, 23.4, 37.2, -8.6, P)
    k.box(-9.3, 9.3, 22.4, 38.0, -10.9, -8.3, P, c=1.5)
    k.plate([(-8.7, 24.6), (-8.7, 36.0), (-1.0, 30.3)], -11.5, -10.4, P + "@0.9", r=0.35)
    k.plate([(8.7, 24.6), (8.7, 36.0), (1.0, 30.3)], -11.5, -10.4, P + "@0.9", r=0.35)
    k.plate([(-7.6, 23.0), (7.6, 23.0), (0.9, 30.6), (-0.9, 30.6)], -12.0, -10.4, S, r=0.35)
    k.plate([(-7.6, 37.5), (7.6, 37.5), (1.1, 29.4), (-1.1, 29.4)], -12.6, -10.4, S, r=0.35)
    k.box(-6.8, 6.8, 36.3, 37.7, -12.9, -10.4, A, c=0.0, low=0.6)
    k.plate(ngon(0, 30.6, 2.3), -13.2, -12.0, M)                                      # pin with a lamp
    k.plate(ngon(0, 30.6, 1.45), -13.55, -13.0, E, r=0.15)
    k.tile(5.7, 8.3, 25.6, 26.6, -11.3, 0.9, A)                                        # pull handle
    k.tile(5.7, 8.3, 29.0, 30.0, -11.3, 0.9, A)
    k.tile(5.4, 6.5, 25.6, 30.0, -11.3, 1.2, A)
    k.right(-10.4, -8.8, 24.6, 35.6, 9.2, 0.55, S)
    k.drum((-8.0, -12.4, 25.0), (-8.0, -12.4, 36.2), 1.75, M, r=0.5)                    # oxygen
    k.drum((-8.0, -12.4, 35.8), (-8.0, -12.4, 38.0), 0.95, A, r=0.2)
    for z in (27.0, 32.8):
        k.c(B, -10.0, -6.0, -13.9, -10.4, z, z + 1.1, D)
    k.left(-10.4, -8.6, 24.0, 30.0, 9.2, 0.6, D)                                       # gauge
    k.left(-10.1, -8.9, 27.2, 29.2, 9.7, 0.3, E)


def command(k):
    """Dispatch case: dark leather, gold edges, a sealed white flap and a short aerial."""
    k.frame()
    k.close(7.3, 23.4, 36.8, -8.6, P)
    k.box(-9.4, 9.4, 22.6, 37.6, -11.8, -8.3, P, c=1.2)
    k.box(-X, X, 22.2, 38.0, -10.5, -9.6, A, c=1.4, r=0.2)
    k.box(-7.9, 7.9, 23.8, 36.4, -12.5, -11.2, P + "@0.9", c=0.9)
    k.plate([(-8.2, 37.3), (8.2, 37.3), (8.2, 32.4), (2.2, 28.4), (-2.2, 28.4), (-8.2, 32.4)], -13.1, -11.2, S, r=0.35)
    k.plate([(-6.9, 36.3), (6.9, 36.3), (6.9, 33.0), (1.8, 29.6), (-1.8, 29.6), (-6.9, 33.0)], -13.4, -12.8, P, r=0.2)
    k.plate(ngon(0, 30.2, 2.5, 6, 30), -14.0, -13.0, A)                                # seal
    k.plate(ngon(0, 30.2, 1.35, 6, 30), -14.35, -13.8, E, r=0.15)
    k.tiles(5.0, 6.4, 23.4, 29.4, -12.3, 0.55, A)
    k.tile(-3.2, 3.2, 24.6, 26.4, -12.4, 0.45, S)
    k.tiles(8.0, X, 22.1, 24.4, -11.7, 0.6, A)                                         # corners
    k.right(-9.4, -8.6, 24.4, 35.8, 9.3, 0.35, S)
    k.right(-11.6, -10.7, 24.4, 35.8, 9.3, 0.35, S)
    k.aerial(-7.7, -13.5, 35.4, 44.4, tip=E)
    k.handle(w=3.4, mat=A)


def security(k):
    """Armoured shell with red and blue warning lights, a radio with its mast on the left and three canisters."""
    k.frame()
    shell = [(-7.9, 21.8), (7.9, 21.8), (X, 24.0), (X, 36.8), (8.3, 38.4), (-8.3, 38.4), (-X, 36.8), (-X, 24.0)]
    k.plate(shell, -12.4, -7.6, S, r=0.4)
    k.box(-8.1, 8.1, 30.0, 36.0, -13.4, -11.8, P, c=1.0)
    k.box(-7.6, 7.6, 35.0, 38.0, -14.0, -11.8, D, c=0.5)                               # light bar
    k.tile(-6.9, -0.7, 35.7, 37.3, -13.9, 0.6, EB)
    k.tile(0.7, 6.9, 35.7, 37.3, -13.9, 0.6, E)
    k.box(-8.2, 8.2, 28.3, 30.2, -13.8, -11.8, A, c=0.0, low=0.5)                      # gold band
    for x in (-5.9, -2.9, 0.1, 3.1):
        k.plate([(x, 28.5), (x + 1.4, 28.5), (x + 2.8, 30.0), (x + 1.4, 30.0)], -14.0, -13.5, D, r=0.08)
    for x in (1.9, 4.6, 7.3):                                                         # canisters
        k.drum((x, -13.4, 22.0), (x, -13.4, 26.6), 1.25, P, seg=6)
        k.drum((x, -13.4, 26.2), (x, -13.4, 27.7), 1.0, A, seg=6, r=0.2)
    k.tile(0.4, 8.7, 23.4, 24.4, -14.4, 0.4, D)
    k.box(-8.6, -0.9, 22.4, 27.9, -14.6, -12.0, P, c=0.6)                              # radio
    for z in (23.4, 24.9, 26.4):
        k.tile(-5.2, -1.7, z, z + 0.75, -14.5, 0.35, M)
    k.lamp(-6.9, 25.9, 1.1, 1.1, -14.5, EB, edge=0.4)
    k.right(-11.6, -8.3, 24.8, 35.8, X - 0.1, 0.2, P)
    k.left(-11.6, -8.3, 24.8, 33.0, X - 0.1, 0.2, P)
    k.aerial(-8.2, -13.7, 34.0, 44.6, tip=EB)
    k.handle(w=2.4)


def salvage(k):
    """Roll cage round two striped gas tanks and a glowing cell, with a tow hook under it."""
    k.frame(y=-8.2)
    y0, y1 = -14.4, -7.8
    for y in (y0, y1 - 1.5):                                                          # cage
        k.m(B, 8.3, X, y, y + 1.5, 21.8, 38.5, D)
    k.m(B, 8.4, X - 0.1, y0 + 1.2, y1 - 1.2, 36.8, 38.3, D)
    k.m(B, 8.4, X - 0.1, y0 + 1.2, y1 - 1.2, 22.0, 23.5, D)
    k.c(B, -8.6, 8.6, y0 + 0.1, y0 + 1.4, 36.9, 38.4, A)
    k.c(B, -8.6, 8.6, y0 + 0.1, y0 + 1.4, 21.9, 23.4, A)
    k.box(-8.2, 8.2, 22.6, 23.6, y0 + 1.0, y1 - 0.4, M, r=0.2)                         # floor
    for x in (-5.0, 5.0):                                                             # tanks
        k.drum((x, -11.0, 23.4), (x, -11.0, 35.6), 2.95, P, seg=10, r=0.7)
        for z in (25.0, 29.0, 33.0):
            k.drum((x, -11.0, z), (x, -11.0, z + 1.9), 3.12, A, seg=10, r=0.15)
        k.drum((x, -11.0, 35.2), (x, -11.0, 37.6), 1.3, M, r=0.25)
    k.box(-1.7, 1.7, 23.6, 36.4, -13.6, -8.2, D, c=0.4)                                # cell between them
    k.tile(-0.9, 0.9, 25.2, 34.8, -13.5, 0.5, E)
    for z in (27.6, 31.4):
        k.tile(-1.8, 1.8, z, z + 0.9, -13.5, 0.75, M)
    k.right(-12.6, -9.5, 25.2, 35.0, X - 0.9, 0.95, A)                                 # side plates, the right one for the gun
    k.left(-12.6, -9.5, 25.2, 35.0, X - 0.9, 0.95, A)
    k.left(-11.9, -10.2, 28.0, 32.2, X - 0.1, 0.3, E)
    k.c(B, -1.0, 1.0, -14.9, -13.2, 19.0, 22.2, M)                                     # hook
    k.c(B, -1.0, 1.0, -13.4, -10.9, 18.2, 19.6, M)
    k.c(B, -1.0, 1.0, -11.9, -10.7, 19.2, 20.8, M)


def scout(k):
    """Camouflaged pack under crossed straps, a green sensor where they meet, a long aerial and a sleeping mat."""
    k.frame()
    k.box(-8.9, 8.9, 22.6, 36.4, -12.6, -7.6, P, c=1.6)
    k.box(-X, X, 34.0, 38.3, -13.2, -7.6, S, c=1.3, low=0.6)
    for x0, x1, z0, z1, m in ((-8.0, -4.8, 28.4, 31.2, S), (3.6, 7.9, 23.6, 26.0, S), (-3.2, 1.2, 23.4, 25.6, A), (5.4, 8.1, 30.6, 33.4, A),
                              (-7.6, -4.4, 24.2, 26.2, A), (-2.8, 2.4, 32.2, 33.8, S)):
        k.tile(x0, x1, z0, z1, -12.5, 0.3, m)
    for s in (1, -1):                                                                 # crossed straps
        k.plate([(s * -8.3, 23.6), (s * -6.6, 23.0), (s * 8.3, 33.6), (s * 6.9, 34.6)], -13.4 - 0.15 * s, -12.3, D, r=0.2)
    k.plate(ngon(0, 28.9, 3.1), -14.4, -13.0, S)                                      # sensor
    k.plate(ngon(0, 28.9, 2.3), -14.75, -14.2, EB, r=0.15)
    k.plate(ngon(0, 28.9, 1.2), -15.2, -14.6, D, r=0.2)
    k.tiles(3.2, 4.6, 33.2, 37.4, -13.1, 0.55, A)
    k.right(-12.2, -8.0, 23.8, 33.0, 8.8, 1.0, P + "@0.93")
    k.right(-11.6, -8.6, 30.0, 32.4, 9.7, 0.15, S)
    k.left(-12.2, -8.0, 23.4, 29.6, 8.8, 1.1, S)                                       # pouch with glow sticks
    k.left(-11.8, -10.6, 28.8, 32.4, 8.8, 0.9, EB)
    k.left(-9.8, -8.6, 28.8, 31.8, 8.8, 0.9, EB)
    k.drum((-8.0, -10.6, 20.5), (8.0, -10.6, 20.5), 2.05, A)                           # mat
    for x in (-6.2, 5.0):
        k.drum((x, -10.6, 20.5), (x + 1.2, -10.6, 20.5), 2.35, D, r=0.12)
    k.aerial(-7.6, -13.8, 35.6, 44.6, tip=EB, foot=D)


def science(k):
    """Specimen tube: a glowing column in gold rings, instruments to its left and samples to its right."""
    k.frame()
    k.box(-X, X, 22.0, 38.2, -11.6, -7.6, P, c=1.4)
    k.m(B, 4.4, 9.3, -13.2, -11.0, 22.8, 36.8, S)
    k.drum((0, -12.6, 25.0), (0, -12.6, 35.4), 3.3, EB, seg=10, r=0.2)                 # tube
    k.drum((0, -12.6, 21.8), (0, -12.6, 25.4), 4.05, A, seg=10)
    k.drum((0, -12.6, 34.8), (0, -12.6, 38.4), 4.05, A, seg=10)
    k.drum((0, -14.0, 38.0), (0, -14.0, 39.8), 1.7, M)
    k.drum((0, -12.6, 29.5), (0, -12.6, 30.7), 3.6, M, seg=10, r=0.12)
    k.lamp(-6.8, 33.8, 2.9, 3.0, -13.1, E)                                            # instruments
    for i, z in enumerate((29.6, 27.8, 26.0)):
        k.tile(-8.5, -5.1, z, z + 1.0, -13.1, 0.3, (E, A, M)[i])
    for x in (5.7, 8.0):                                                              # samples
        k.tile(x - 0.75, x + 0.75, 26.4, 33.6, -13.1, 0.6, E if x < 6 else EB)
    k.tile(4.7, 9.0, 24.6, 26.8, -13.1, 0.95, A)
    k.tile(4.7, 9.0, 33.2, 35.4, -13.1, 0.95, A)
    k.right(-11.0, -8.2, 24.4, 35.6, X - 0.1, 0.2, S)
    k.left(-11.0, -8.2, 24.4, 27.0, X - 0.1, 0.25, A)
    k.left(-11.0, -8.2, 28.6, 35.0, X - 0.1, 0.2, S)


def mechanic(k):
    """Tool board: spanner, mallet and gas bottle in clips above an orange toolbox."""
    k.frame()
    k.box(-X, X, 22.0, 38.4, -9.8, -7.6, S, c=1.0)
    k.box(-X + 0.1, X - 0.1, 21.6, 28.0, -14.2, -9.0, A, c=0.7)                        # toolbox
    k.box(-X, X, 26.4, 28.6, -14.6, -9.0, P, c=0.3)
    k.tiles(4.6, 6.6, 24.8, 27.4, -14.4, 0.7, M)
    k.tile(-2.6, 2.6, 23.0, 25.2, -14.1, 0.45, D)
    k.tile(-1.9, 1.9, 23.6, 24.6, -14.1, 0.6, E)
    jaw = [(-7.3, 28.8), (-5.1, 28.8), (-5.1, 33.4), (-3.7, 34.6), (-3.7, 38.2), (-5.3, 38.2), (-5.3, 35.6), (-7.1, 35.6),
           (-7.1, 38.2), (-8.7, 38.2), (-8.7, 34.6), (-7.3, 33.4)]
    k.plate(jaw, -11.7, -9.6, M, r=0.3)
    k.tile(-6.7, -5.7, 29.4, 33.0, -11.6, 0.2, D)
    k.c(B, -8.2, -4.2, -12.1, -9.6, 30.6, 31.9, D)
    k.c(B, -0.8, 0.8, -11.8, -9.9, 28.4, 35.4, P)                                      # mallet
    k.box(-2.9, 2.9, 34.4, 38.0, -13.0, -9.6, A, c=0.7)
    k.m(B, 2.5, 3.3, -12.6, -9.9, 34.9, 37.5, D)
    k.c(B, -1.6, 1.6, -12.1, -9.6, 30.6, 31.9, D)
    k.drum((6.5, -11.8, 28.4), (6.5, -11.8, 36.0), 2.15, A, seg=10, r=0.5)             # gas bottle
    k.drum((6.5, -11.8, 35.7), (6.5, -11.8, 38.2), 0.95, M, r=0.2)
    k.c(B, 5.3, 7.7, -12.4, -11.2, 37.2, 38.2, M)
    k.c(B, 4.1, 8.9, -14.1, -9.6, 31.2, 32.4, D)
    k.tile(5.6, 7.4, 33.0, 34.6, -13.7, 0.5, E)
    k.right(-9.6, -7.8, 28.8, 37.0, X - 0.1, 0.2, P)
    k.right(-13.6, -9.6, 22.4, 25.8, X - 0.2, 0.25, P)
    k.left(-13.0, -10.0, 22.6, 25.6, X - 0.2, 0.35, M)


def civilian(k):
    """Day pack: small and round, one big pocket, gold zips."""
    k.frame(w=5.6, z0=22.4, z1=35.8, y=-7.2)
    k.close(6.7, 24.0, 37.0, -7.4, P, c=1.8)
    k.box(-7.7, 7.7, 23.2, 38.0, -11.6, -7.0, P, c=2.4, low=1.2)
    k.box(-7.9, 7.9, 30.6, 31.5, -11.9, -7.4, A, r=0.15)                               # zip
    k.tile(6.0, 7.0, 28.6, 31.2, -11.7, 0.6, A)
    k.box(-5.8, 5.8, 24.2, 29.8, -13.2, -11.0, S, c=1.3)
    k.tile(-4.2, 4.2, 28.0, 28.8, -13.1, 0.3, A)
    k.tile(-1.6, 1.6, 25.4, 27.0, -13.1, 0.3, P)
    k.lamp(0, 34.2, 3.4, 1.5, -11.5, E, bezel=S)
    k.left(-10.8, -8.0, 24.4, 28.4, 7.6, 1.0, S)
    k.drum((-8.0, -9.4, 27.0), (-8.0, -9.4, 32.4), 1.05, EB)
    k.handle(y=-11.8, z=37.6, w=2.2, mat=S)


def light(k):
    """Light module: an orange shell in a dark harness, a warm lamp, a tube on the left."""
    k.frame()
    k.box(-X, X, 22.4, 38.2, -12.2, -7.6, P, c=1.4)
    k.box(-X - 0.1, X + 0.1, 28.6, 31.0, -12.8, -7.8, S, r=0.25)
    k.tiles(5.2, 7.2, 21.9, 38.0, -12.1, 0.95, S)
    k.tiles(4.9, 7.5, 28.9, 30.7, -12.9, 0.5, M)
    k.box(-3.9, 3.9, 31.6, 37.4, -13.2, -11.8, S, c=1.0)
    k.plate(ngon(0, 34.5, 2.2), -13.8, -13.0, D, r=0.2)
    k.plate(ngon(0, 34.5, 1.55), -14.1, -13.6, EB, r=0.15)
    k.box(-3.9, 3.9, 23.0, 28.0, -14.0, -11.8, P, c=0.7)
    k.box(-4.2, 4.2, 26.2, 28.4, -14.4, -11.8, S, c=0.0, low=0.6)
    k.tile(-0.7, 0.7, 25.4, 26.8, -14.3, 0.45, EB)
    k.right(-11.6, -8.2, 23.8, 28.2, X - 0.1, 0.2, S)
    k.right(-11.6, -8.2, 31.6, 36.4, X - 0.1, 0.2, S)
    k.left(-11.8, -8.0, 23.8, 28.2, X - 0.1, 0.3, S)
    k.drum((-8.5, -13.2, 24.0), (-8.5, -13.2, 36.0), 1.3, M)
    k.c(B, -9.9, -7.1, -14.6, -12.0, 34.4, 35.6, D)
    k.handle(w=2.9)


def expedition(k):
    """Expedition pack: a blue spine with a gold arrow between two white canisters, a roll across the top."""
    k.frame()
    k.box(-X + 0.2, X - 0.2, 22.2, 37.6, -10.6, -7.6, S, c=1.0)
    for x in (-6.75, 6.75):                                                           # canisters
        k.drum((x, -11.4, 23.4), (x, -11.4, 36.4), 3.05, P, seg=10, r=0.7)
        k.drum((x, -11.4, 22.0), (x, -11.4, 24.2), 2.5, M, seg=10)
        k.drum((x, -11.4, 25.6), (x, -11.4, 26.9), 3.2, S, seg=10, r=0.12)
        k.drum((x, -11.4, 32.8), (x, -11.4, 34.1), 3.2, S, seg=10, r=0.12)
    k.tiles(5.9, 7.6, 28.4, 31.4, -14.2, 0.55, D)
    k.tiles(6.25, 7.25, 28.9, 30.9, -14.2, 0.8, EB)
    k.box(-3.3, 3.3, 22.6, 37.4, -14.2, -10.0, S, c=0.8)                               # spine
    k.plate([(-2.3, 31.0), (0, 34.6), (2.3, 31.0), (0.8, 31.0), (0.8, 26.8), (-0.8, 26.8), (-0.8, 31.0)], -14.8, -13.9, A, r=0.15)
    k.tile(-2.2, 2.2, 23.6, 25.4, -14.1, 0.4, M)
    k.right(-13.0, -9.6, 24.6, 35.4, 9.0, 0.85, P + "@0.94")
    k.left(-12.6, -10.2, 27.6, 32.0, 9.4, 0.5, A)
    k.drum((-7.4, -13.8, 38.9), (7.4, -13.8, 38.9), 1.95, S)                           # roll
    for x in (-5.4, 4.2):
        k.drum((x, -13.8, 38.9), (x + 1.2, -13.8, 38.9), 2.2, A, r=0.12)


def heavy(k):
    """Power unit of the heavy armour: a reactor behind armour blocks, vents that glow, two exhausts below."""
    k.frame(y=-8.4)
    k.box(-X, X, 22.4, 38.1, -12.8, -7.8, P, c=1.8)
    for x in (-1, 1):                                                                 # armour corners
        k.box(*sorted((x * 5.0, x * (X + 0.1))), 32.6, 38.3, -14.4, -8.6, S, c=1.1)
        k.box(*sorted((x * 5.4, x * (X + 0.1))), 22.0, 27.4, -14.4, -8.2, S, c=1.1)
        k.box(*sorted((x * 5.9, x * 9.0)), 33.8, 37.4, -14.9, -14.0, A, c=0.6, r=0.2)
        k.box(*sorted((x * 6.1, x * 9.0)), 23.2, 26.2, -14.9, -14.0, A, c=0.6, r=0.2)
        k.drum((x * 4.3, -11.0, 19.4), (x * 4.3, -11.0, 22.8), 2.3, M, r=0.3)          # exhausts
        k.drum((x * 4.3, -11.0, 19.1), (x * 4.3, -11.0, 19.7), 1.6, E, r=0.1)
    k.plate(ngon(0, 30.2, 5.4), -14.2, -12.2, S, r=0.45)                               # reactor
    k.plate(ngon(0, 30.2, 4.2), -14.8, -13.6, D, r=0.3)
    k.plate(ngon(0, 30.2, 3.2), -15.1, -14.4, E, r=0.2)
    k.plate(ngon(0, 30.2, 1.7), -15.7, -14.8, D, r=0.3)
    for z in (28.2, 29.7, 31.2):                                                      # vents
        k.tiles(6.2, 9.2, z, z + 0.8, -12.7, 0.6, EB)
    k.tile(-3.0, 3.0, 36.2, 37.6, -12.7, 0.7, A)
    k.right(-13.2, -8.8, 28.0, 32.0, X - 0.1, 0.2, D)
    k.left(-13.2, -8.8, 28.0, 32.0, X - 0.1, 0.25, D)
    k.left(-12.6, -9.4, 29.4, 30.6, X, 0.3, E)
    k.handle(w=3.6)


def jetpack(k):
    """EVA jetpack: life support between two white tanks, main nozzles under it. The reverse and side jets fold out in flight
    (crew_eva_ports.py), from the clamps on the tanks."""
    k.frame(buckle=A)
    k.box(-5.4, 5.4, 22.8, 38.0, -13.6, -7.4, D, c=0.6)
    k.box(-4.1, 4.1, 28.6, 37.2, -14.9, -12.8, P, c=0.8)                               # life support
    k.box(-2.6, 2.6, 31.4, 36.2, -15.3, -14.4, D, c=0.5, r=0.2)
    k.tile(-1.9, 0.6, 32.0, 35.6, -15.2, 0.4, E)
    for z in (32.2, 33.6, 35.0):
        k.tile(1.1, 2.1, z, z + 0.7, -15.2, 0.35, EB)
    k.tile(-2.8, 2.8, 29.4, 30.5, -14.8, 0.35, M)
    k.box(-4.1, 4.1, 23.2, 28.0, -14.5, -12.8, S, c=0.5)                               # radiator
    for i in range(3):
        k.tile(-3.3, 3.3, 24.1 + 1.25 * i, 24.75 + 1.25 * i, -14.4, 0.45, M)
    for x in (-7.05, 7.05):                                                           # tanks
        k.drum((x, -11.2, 23.0), (x, -11.2, 37.0), 2.8, P, seg=10, r=0.8)
        k.drum((x, -11.2, 21.8), (x, -11.2, 23.8), 2.35, S, seg=10)
        for z in (25.0, 33.6):
            k.drum((x, -11.2, z), (x, -11.2, z + 1.0), 2.92, E, seg=10, r=0.12)
        k.drum((x, -12.4, 36.6), (x, -12.4, 38.4), 1.3, M, r=0.25)
    k.tiles(5.9, 8.2, 27.0, 32.6, -13.8, 0.55, D)                                      # gauges on the tanks
    k.tiles(6.5, 7.6, 27.9, 31.7, -13.8, 0.8, E)
    k.m(B, 7.6, 9.85, -12.6, -9.8, 28.6, 31.0, D)                                      # clamps of the side jets
    k.c(B, -8.4, 8.4, -13.4, -12.2, 38.0, 39.1, D)                                     # feed line and top unit
    k.box(-4.9, 4.9, 37.6, 41.6, -15.9, -12.6, S, c=0.9)
    k.lamp(0, 39.7, 3.2, 1.5, -15.8, EB)
    k.tiles(3.4, 4.2, 38.7, 40.7, -15.8, 0.3, A)
    k.handle(y=-14.4, z=41.3, w=2.4)
    k.c(B, -3.4, 3.4, -14.2, -8.6, 21.2, 23.2, S)                                      # manifold and nozzles
    for x in (-4.4, 4.4):
        k.drum((x, -12.4, 20.0), (x, -12.4, 22.4), 1.75, M)
        k.drum((x, -12.4, 18.2), (x, -12.4, 20.4), 2.2, S)
        k.drum((x, -12.4, 17.9), (x, -12.4, 18.6), 1.6, E, r=0.1)
    k.tile(-1.5, 1.5, 21.6, 22.8, -14.1, 0.4, A)
