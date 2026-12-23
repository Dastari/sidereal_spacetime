"""Shapes that guns and mounts share, on the station kit's mesh builder. Metres, Z up, +Y ahead."""

import sys
from math import pi
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "station_kit"))
from mathutils import Matrix  # noqa: E402
from mesh import Piece  # noqa: E402

STEEL, GRAPHITE = 0.42, 0.20


def piece(name, scale=1.0, drop=0.0):
    """A part drawn at another size: `scale` first, then `drop` metres down."""
    p = Piece(name, (0, 0, 0))
    p.matrix = Matrix.Translation((0, 0, -drop)) @ Matrix.Scale(scale, 4)
    return p


def octagon(r, cut=0.42):
    """A square with cut corners, half width r."""
    c = r * (1 - cut)
    return [(r, -c), (r, c), (c, r), (-c, r), (-r, c), (-r, -c), (-c, -r), (c, -r)]


def octo(p, slot, r, z0, z1, cut=0.42, bevel=0.06, shade=1.0):
    p.prism(slot, octagon(r, cut), z0, z1, "z", bevel, 1, shade)


def along(p, x=0, y=0, z=0):
    """Local Z runs ahead, for barrels."""
    return p.at(x, y, z, tilt=-pi / 2)


def ring(p, slot, r, a, b, sides=8, bevel=0.05, shade=1.0, hole=0.0):
    """A sleeve from a to b along the local Z."""
    if p.lod:
        bevel = 0
    prof = [(hole, a), (r - bevel, a), (r, a + bevel), (r, b - bevel), (r - bevel, b), (hole, b)]
    prof = [q for i, q in enumerate(prof) if not i or q != prof[i - 1]]
    with p.at(turn=pi / sides):
        p.lathe(slot, prof, (0, 0), sides, shade=shade, sharp=0.95)


def side(x0, x1, s):
    """The span x0..x1 on the side s = 1 or, mirrored, s = -1."""
    return tuple(sorted((x0 * s, x1 * s)))


def slashes(p, x, s, y, z, n=3, h=0.62, w=0.24, gap=0.42, lean=0.34):
    """Hashes in the accent colour on a plate that stands at x."""
    for i in range(n):
        a = y + i * gap
        p.prism("accent", [(a, z), (a + w, z), (a + w + lean, z + h), (a + lean, z + h)], *side(x - 0.01, x + 0.014, s), "x", 0)


def lamp(p, slot, x, y, z, size=(0.5, 0.08, 0.14)):
    """`emit_a` shows power, `emit_b` that the gun is armed."""
    w, d, h = size
    if not p.lod:
        p.box("dark", (x - w / 2 - 0.07, x + w / 2 + 0.07), (y - d / 2 - 0.05, y + d / 2 + 0.05), (z - h / 2 - 0.05, z + h / 2 - 0.01), 0.02)
    p.box(slot, (x - w / 2, x + w / 2), (y - d / 2, y + d / 2), (z - h / 2, z + h / 2), 0.015)


def bolts(p, pts, z, r=0.05):
    if p.lod:
        return
    for x, y in pts:
        p.cylinder("metal", (x, y), r, (z, z + 0.035), 6, 0.01, STEEL)
