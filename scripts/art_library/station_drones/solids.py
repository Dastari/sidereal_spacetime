"""Extra solids for the drone models, on top of the station kit's `Piece`.

Metres, Z up, the drone faces +Y. The origin of every part is its own pivot.
"""

import sys
from math import cos, pi, sin
from pathlib import Path

import bmesh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "station_kit"))
from mesh import Piece  # noqa: E402


def mirror(points):
    """Right half of a plan outline (x >= 0, front to back) to the closed outline."""
    return [tuple(p) for p in points] + [(-x, y) for x, y in reversed(points) if x > 1e-6]


def cut(w, d, c, cy=0.0):
    """A w x d rectangle with 45 degree corners."""
    x, y = w / 2, d / 2
    return [(x - c, cy + y), (x, cy + y - c), (x, cy - y + c), (x - c, cy - y),
            (-x + c, cy - y), (-x, cy - y + c), (-x, cy + y - c), (-x + c, cy + y)]


def grow(outline, s, dx=0.0, dy=0.0, sy=None):
    return [(x * s + dx, y * (s if sy is None else sy) + dy) for x, y in outline]


class Part(Piece):
    """One moving part. `pivot` is where it sits in its parent."""

    # The far model is the same design without bevels, with fewer sides and no detail
    # smaller than FINE. Lights always stay.
    far = False
    FINE = 0.05

    def __init__(self, name, pivot=(0, 0, 0), parent=None, tags=()):
        super().__init__(name, None, tags=tags)
        self.pivot, self.parent = pivot, parent

    def _solid(self, bm, slot, bevel, segments, shade, *more, **named):
        if Part.far:
            size = [max(v.co[i] for v in bm.verts) - min(v.co[i] for v in bm.verts) for i in range(3)]
            if sorted(size)[1] < self.FINE and not slot.startswith("emit"):
                bm.free()
                return
            bevel = 0
        super()._solid(bm, slot, bevel, segments, shade, *more, **named)

    def lathe(self, slot, profile, centre=(0, 0), sides=16, *more, **named):
        super().lathe(slot, profile, centre, max(6, sides // 2) if Part.far else sides, *more, **named)

    def loft(self, slot, layers, axis="z", bevel=0.02, seg=2, shade=1.0):
        """Join outlines of the same point count: [(t, outline), ...] along the axis."""
        place = {"z": lambda a, b, t: (a, b, t), "y": lambda a, b, t: (a, t, b), "x": lambda a, b, t: (t, a, b)}[axis]
        bm = bmesh.new()
        rings = [[bm.verts.new(place(*p, t)) for p in outline] for t, outline in layers]
        bm.faces.new(rings[0])
        bm.faces.new(rings[-1])
        n = len(rings[0])
        for lo, hi in zip(rings, rings[1:]):
            for i in range(n):
                bm.faces.new((lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        self._solid(bm, slot, bevel, seg, shade)

    def barrel(self, slot, y0, y1, r, x=0.0, z=0.0, sides=10, bore=0.0, shade=1.0, bevel=0.008):
        """A round bar along Y, the muzzle at y1."""
        ring = [(cos(2 * pi * (i + 0.5) / sides) * r + x, sin(2 * pi * (i + 0.5) / sides) * r + z) for i in range(sides)]
        self.loft(slot, [(y0, ring), (y1, ring)], "y", bevel, 1, shade)
        if bore:
            hole = [(cos(2 * pi * i / sides) * bore + x, sin(2 * pi * i / sides) * bore + z) for i in range(sides)]
            self.loft("dark", [(y1 - 0.004, hole), (y1 + 0.002, hole)], "y", 0, 1, 0.5)

    def eye(self, slot, x, y, z, r, depth=0.02, sides=16):
        """A round lens facing +Y."""
        ring = [(cos(2 * pi * i / sides) * r + x, sin(2 * pi * i / sides) * r + z) for i in range(sides)]
        small = [((a - x) * 0.7 + x, (b - z) * 0.7 + z) for a, b in ring]
        self.loft(slot, [(y - 0.01, ring), (y + depth * 0.4, ring), (y + depth, small)], "y", 0, 1)

    def duct(self, cx, cy, r, z0, z1, wall=0.045, sides=20, shell="primary", glow="emit_b", halo=0.0):
        """A lift ring: shell outside, dark throat, thin light line round the inner foot.
        `halo` is the width of the warning ring on its top rim, seen from above."""
        b = min(0.02, wall * 0.4)
        self.lathe(shell, [(r - b, z0), (r, z0 + b), (r, z1 - b), (r - b, z1), (r - wall + b, z1), (r - wall, z1 - b)], (cx, cy), sides, sharp=0.6)
        self.lathe("dark", [(r - wall, z1 - b), (r - wall, z0 + 0.03)], (cx, cy), sides, shade=0.8)
        self.lathe(glow, [(r - wall, z0 + 0.03), (r - wall, z0)], (cx, cy), sides)
        self.lathe("dark", [(r - wall, z0), (r - b, z0)], (cx, cy), sides, shade=0.8)
        if halo:
            m = r - wall / 2
            a, c = m - halo / 2, m + halo / 2
            self.lathe(glow, [(c, z1 - 0.004), (c, z1 + 0.010), (a, z1 + 0.010), (a, z1 - 0.004)], (cx, cy), sides)


def fan(name, pivot, parent, r, blades=5):
    """The spinning part of a lift ring."""
    p = Part(name, pivot, parent, ("spin",))
    p.lathe("secondary", [(r * 0.3, -0.03), (r * 0.3, 0.02), (r * 0.18, 0.045), (0, 0.045)], sides=10)
    for i in range(blades):
        with p.at(turn=2 * pi * i / blades):
            with p.at(x=r * 0.62, roll=0, tilt=0.45):
                p.box("metal", (-r * 0.36, r * 0.36), (-r * 0.13, r * 0.13), (-0.006, 0.006), 0.004)
    return p
