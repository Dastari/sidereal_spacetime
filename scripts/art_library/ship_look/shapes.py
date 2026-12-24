"""Shapes for the machines of a ship in the look of its hull (#885), on the station kit's mesh builder.

Big shapes are geometry, small detail comes from the one set of maps that hull and rooms wear. So every corner also has a
place in those maps: a plate of two metres shows the picture of a plate of two metres. Metres, Z up."""

import json
import sys
from math import log
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "station_kit"))
from mathutils import Vector  # noqa: E402
from mesh import Piece  # noqa: E402

ATLAS = json.loads((HERE.parents[2] / "packages/render/src/structure/skin-atlas.json").read_text())
PLAIN, EDGE = ATLAS["plain.2x2.a"], ATLAS["edge.4x1.a"]
KEPT = "kit:"
AXES = dict(l=(0, -1), r=(0, 1), f=(1, -1), b=(1, 1), d=(2, -1), u=(2, 1))


def into(tile, u, v):
    return tile[0] + tile[2] * u, tile[1] + tile[3] * v


def choose(family, w, h):
    """The picture that has to change least, and whether it lies on its side."""
    best = None
    for name, tile in ATLAS.items():
        if name.split(".")[0] != family:
            continue
        for turned in (False, True):
            a, b = (tile[5], tile[4]) if turned else tile[4:6]
            cost = abs(log(w / a)) + abs(log(h / b)) + (9 if turned and tile[6] else 0)
            if not best or cost < best[0] - 1e-6:
                best = cost, tile, turned
    return best[1:]


class Part(Piece):
    """A piece whose faces know their place in the maps."""

    def __init__(self, name):
        super().__init__(name, (0, 0, 0))
        self.uvs, self.skins, self.solid = [], {}, None

    def face(self, slot, points, normals=None, shade=1.0):
        before = len(self.faces)
        super().face("primary", points, normals, shade)
        if len(self.faces) > before:
            self.slots[-1] = slot  # ships name their surfaces more freely than stations
            self.uvs.append(self.place([Vector(p) for p in points]))

    def place(self, pts):
        n = sum((p.cross(pts[(i + 1) % len(pts)]) for i, p in enumerate(pts)), Vector())
        n = n.normalized() if n.length > 1e-12 else Vector((0, 0, 1))
        k = max(range(3), key=lambda i: abs(n[i]))
        side = next(c for c, (axis, sign) in AXES.items() if axis == k and sign * n[k] > 0)
        i, j = [(1, 2), (0, 2), (0, 1)][k]
        flat = abs(n[k]) > 0.985
        if self.solid and flat and side in self.skins:
            (a0, a1), (b0, b1) = self.solid[i], self.solid[j]
            tile, turned = choose(self.skins[side], a1 - a0, b1 - b0)
            mirror = side in "lbd"
            out = []
            for p in pts:
                u, v = (p[i] - a0) / (a1 - a0), (p[j] - b0) / (b1 - b0)
                u = 1 - u if mirror else u
                u, v = (v, 1 - u) if turned else (u, v)
                out.append(into(tile, min(1, max(0, u)), min(1, max(0, v))))
            return out
        if self.solid and not flat:
            # Soft edges are worn: across them lies the top of the long edge strip.
            run = max(range(3), key=lambda q: max(p[q] for p in pts) - min(p[q] for p in pts))
            low = min(p[run] for p in pts)
            across = [i for i in range(3) if i != run]
            at = lambda p: p[across[0]] + p[across[1]]
            first, wide = min(map(at, pts)), max(map(at, pts)) - min(map(at, pts)) or 1
            return [into(EDGE, 0.01 + min(0.98, (p[run] - low) / EDGE[4]), 0.98 - 0.16 * (at(p) - first) / wide) for p in pts]
        return [into(PLAIN, 0.15 + 0.35 * (p[i] % 1.9) / 1.9, 0.15 + 0.35 * (p[j] % 1.9) / 1.9) for p in pts]

    def slab(self, slot, x, y, z, bevel=0.03, skip="", shade=1.0, **skins):
        """A thick plate. `u="vent"`: the picture for its upper side, and so on for l r f b d."""
        x, y, z = (tuple(sorted(v)) for v in (x, y, z))
        self.solid, self.skins = (x, y, z), skins
        self.box(slot, x, y, z, bevel, 1, shade, skip)
        self.solid, self.skins = None, {}

    def barrel(self, slot, w, h, cut, y, bevel=0.03, x=0.0, z=0.0, ends="", shade=1.0, **skins):
        """A block with four cut corners that runs along Y. `ends`: 0 or 1, ends that nobody sees."""
        y = tuple(sorted(y))
        a, b = w - cut, h - cut
        ring = [(w, -b), (w, b), (a, h), (-a, h), (-w, b), (-w, -b), (-a, -h), (a, -h)]
        # The pictures lie on the flat sides, not across the cut corners.
        self.solid, self.skins = ((x - a, x + a), y, (z - b, z + b)), skins
        self.prism(slot, [(x + p, z + q) for p, q in ring], *y, "y", bevel, 1, shade, ends)
        self.solid, self.skins = None, {}

    def keep(self, name, faces):
        """A solid of the present part, under its own name, so it keeps its material and its place in the paint table."""
        for points, normals, places in faces:
            super().face("primary", points, normals)
            self.slots[-1] = KEPT + name
            self.uvs.append(places)
