"""Lighter recycler and chemical refinery (#778): the same machines without the triangles nobody can see.

The parts, colours, ports and five clips are those of R004 and R005. Two things go:
- triangles that no camera above the floor can see in any pose of the moving parts, such as the
  inside of a joint, the back of a tooth in its rotor and the underside of the chassis;
- the bevels of slats and stripes thinner than THIN, which are smaller than a pixel in the game.

Run from the project root:
blender -b --factory-startup -P scripts/art_library/industry/variants_r006.py [-- machine ...]
"""

import sys
from collections import defaultdict
from math import pi, sqrt
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), str(Path(__file__).parents[1])]

from mathutils import Quaternion, Vector

import variants_r004 as r004
from unseen import seen, tree
from variants_r005 import SmallLane

LIGHTER = ("recycler", "chemical_refinery")
# Widest side of a bevel that goes, in metres.
THIN = 0.0085
POSES = 8


class LightLane(r004.Lane):
    revision = "r006"


class LightSmallLane(SmallLane):
    revision = "r006"


def moved(point, drive, pose):
    """A point of a driven part in one of the poses. Pose 0 is at rest."""
    pivot, axis, amount, mode = drive
    p, share = Vector(point), pose / (POSES - 1)
    if mode in ("spin", "rock"):
        turn = amount * share * (2 * pi if mode == "spin" else 1)
        return Vector(pivot) + Quaternion(Vector(axis), turn) @ (p - Vector(pivot))
    return p + Vector(axis) * amount * share


def flat(geometry):
    """Triangles as three points each."""
    p, ids = geometry.points, geometry.indices
    return [(p[ids[i]], p[ids[i + 1]], p[ids[i + 2]]) for i in range(0, len(ids), 3)]


def scenes(lane):
    """What stands in the way, in every pose: one tree for the still parts, one for the moving ones."""
    still, moving = [], defaultdict(list)
    for key, parts in lane.parts.items():
        drive = lane.drives.get(key)
        # Lamps shrink to nothing, and the plates of a theme or a longer machine come and go.
        if key in ("livery", "tie", "couplers") or (drive and drive[3] == "lamp"):
            continue
        for geometry in parts.values():
            (moving[key] if drive else still).extend(flat(geometry))

    base = tree(still)
    return [
        (
            base,
            tree(
                [
                    tuple(moved(p, lane.drives[key], pose) for p in t)
                    for key, triangles in moving.items()
                    for t in triangles
                ]
            ),
        )
        for pose in range(POSES)
    ]


def keep(geometry, wanted):
    """The wanted triangles, with only the points they use."""
    out, lookup = r004.Geometry(), {}
    for i in range(0, len(geometry.indices), 3):
        if not wanted(i // 3):
            continue
        for k in geometry.indices[i : i + 3]:
            key = (geometry.points[k], geometry.normals[k])
            if key not in lookup:
                lookup[key] = len(out.points)
                out.points.append(key[0])
                out.normals.append(key[1])
            out.indices.append(lookup[key])
    return out


def visible(lane, poses, keys):
    for key in keys:
        drive = lane.drives.get(key)
        for name, geometry in list(lane.parts[key].items()):
            triangles = flat(geometry)

            def wanted(i):
                for pose, trees in enumerate(poses):
                    t = triangles[i]
                    if drive and drive[3] != "lamp":
                        t = tuple(moved(p, drive, pose) for p in t)
                    if seen(t, trees):
                        return True
                return False

            left = keep(geometry, wanted)
            if left.indices:
                lane.parts[key][name] = left
            else:
                del lane.parts[key][name]


def sharp(piece):
    """A box whose bevels are too small to see, as a plain box; anything else as it is."""
    mat, middle, points, normals, ids = piece
    corners = list(dict.fromkeys(tuple(round(v, 5) for v in p) for p in points))
    if len(ids) != 44 * 3 or len(corners) != 24:
        return piece
    # Each corner of the box is a small triangle: the only three points that lie that close.
    size = min((Vector(a) - Vector(b)).length for a in corners[:1] for b in corners[1:])
    if size > THIN * sqrt(2):
        return piece
    left, groups = [Vector(p) for p in corners], []
    while left:
        first = left[0]
        near = sorted(left, key=lambda p: (p - first).length)[:3]
        groups.append(near)
        left = [p for p in left if p not in near]
    hull = [sum(g, Vector()) / 3 for g in groups]
    centre = sum(hull, Vector()) / 8
    # The three axes run from one corner to its neighbours along the edges.
    faces = defaultdict(float)
    for i in range(0, len(ids), 3):
        a, b, c = (Vector(points[k]) for k in ids[i : i + 3])
        n = (b - a).cross(c - a)
        if n.length > 1e-12:
            faces[tuple(round(v, 3) for v in n.normalized())] += n.length
    main = [Vector(n) for n, _ in sorted(faces.items(), key=lambda f: -f[1])]
    axes = []
    for n in main:
        if all(abs(n.dot(a)) < 0.02 for a in axes):
            axes.append(n)
        if len(axes) == 3:
            break
    if len(axes) < 3:
        return piece
    half = [max((Vector(p) - centre).dot(a) for p in corners) for a in axes]
    box = r004.Geometry()
    for i in range(3):
        for s in (-1, 1):
            n, u, v = axes[i] * s, axes[i - 2], axes[i - 1]
            ring = [
                centre + n * half[i] + u * a * half[i - 2] + v * b * half[i - 1]
                for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))
            ]
            if (ring[1] - ring[0]).cross(ring[2] - ring[0]).dot(n) < 0:
                ring.reverse()
            box.face([tuple(p) for p in ring])
    return mat, middle, box.points, box.normals, box.indices


def count(lane):
    return sum(len(g.indices) // 3 for parts in lane.parts.values() for g in parts.values())


def generate(name):
    sockets, materials, pieces = r004.load(name)
    source = sockets, materials, [sharp(p) for p in pieces]
    for manual in (True, False):
        lane = (LightSmallLane if manual else LightLane)(name, source, manual)
        before = count(lane)
        poses = scenes(lane)
        visible(lane, poses, list(lane.parts))
        print(name, "small" if manual else "lane", before, "->", count(lane), flush=True)
        for theme in r004.PALETTES:
            for key in ("livery", "tie"):
                lane.parts.pop(key, None)
            lane.trim(theme)
            visible(lane, poses, [k for k in ("livery", "tie") if k in lane.parts])
            for n, size in enumerate(r004.SIZES, 1):
                if manual == (n == 1):
                    r004.build(lane, theme, size, n)


if __name__ == "__main__":
    for machine in sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else LIGHTER:
        generate(machine)
