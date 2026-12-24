"""Shapes for outside parts of a ship with new geometry (#885), on the station kit's mesh builder.

They stand beside solids of today's parts, so their surfaces have the names of the kit's and take its coat and paint.
Metres, Z up."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "station_kit"))
from mathutils import Vector  # noqa: E402
from mesh import Piece  # noqa: E402

KEPT = "kit:"


class Part(Piece):
    """A piece whose faces have texture coordinates."""

    def __init__(self, name):
        super().__init__(name, (0, 0, 0))
        self.uvs = []

    def face(self, slot, points, normals=None, shade=1.0):
        before = len(self.faces)
        super().face("primary", points, normals, shade)
        if len(self.faces) > before:
            self.slots[-1] = slot  # ships name their surfaces more freely than stations
            self.uvs.append(self.place([Vector(p) for p in points]))

    def place(self, pts):
        """Metres on the plane that the face looks away from, as in the kit."""
        n = sum((p.cross(pts[(i + 1) % len(pts)]) for i, p in enumerate(pts)), Vector())
        k = max(range(3), key=lambda i: abs(n[i]))
        i, j = [(1, 2), (0, 2), (0, 1)][k]
        return [(p[i], p[j]) for p in pts]

    def barrel(self, slot, w, h, cut, y, bevel=0.0, x=0.0, z=0.0, ends=""):
        """A block with four cut corners that runs along Y. `ends`: 0 or 1, ends that nobody sees."""
        a, b = w - cut, h - cut
        ring = [(w, -b), (w, b), (a, h), (-a, h), (-w, b), (-w, -b), (-a, -h), (a, -h)]
        self.prism(slot, [(x + p, z + q) for p, q in ring], *sorted(y), "y", bevel, 1, 1.0, ends)

    def keep(self, name, faces):
        """A solid of the present part, under its own name, so it keeps its material and its paint."""
        for points, normals, places in faces:
            super().face("primary", points, normals)
            self.slots[-1] = KEPT + name
            self.uvs.append(places)


def pressed(faces, marks, across=1.0):
    """The faces of a solid pushed together along Y and drawn out along X. `marks`: (y of today, new y), from the
    mounting plane aft; between two marks the change is even."""

    def at(y):
        for (a, a1), (b, b1) in zip(marks, marks[1:]):
            if y >= b - 1e-6 or (b, b1) == marks[-1]:
                k = (b1 - a1) / (b - a)
                return a1 + (y - a) * k, k

    for points, normals, places in faces:
        k = at(sum(p[1] for p in points) / len(points))[1]
        yield (
            [Vector((p[0] * across, at(p[1])[0], p[2])) for p in points],
            [Vector((n[0] / across, n[1] / k, n[2])).normalized() for n in normals],
            places,
        )
