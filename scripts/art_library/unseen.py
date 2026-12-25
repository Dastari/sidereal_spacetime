"""Which triangles of a model no camera can ever see. Needs the Python of Blender (mathutils).

A triangle counts as seen when one straight line leads from any of its sample points out of the model
to where a camera can be. Points are in metres, Z up, the floor at zero.
"""

from math import cos, pi, sin, sqrt

from mathutils import Vector
from mathutils.bvhtree import BVHTree

# Metres between two points on a triangle, and from its edge to the nearest ones.
RAYS, SPACING, RIM = 144, 0.035, 0.004


def sphere(n):
    turn = pi * (3 - sqrt(5))
    for i in range(n):
        z = 1 - (2 * i + 1) / n
        r = sqrt(1 - z * z)
        yield Vector((r * cos(i * turn), r * sin(i * turn), z))


DIRECTIONS = list(sphere(RAYS))


def tree(triangles):
    """What stands in the way, from triangles of three points each."""
    points = [p for t in triangles for p in t]
    return BVHTree.FromPolygons(points, [(i, i + 1, i + 2) for i in range(0, len(points), 3)])


def samples(a, b, c):
    """Points along the edges first, then all over: a large plate often shows only a narrow rim."""
    middle, sides = (a + b + c) / 3, ((a, b), (b, c), (c, a))
    for p, q in sides:
        n = max(2, int((q - p).length / SPACING) + 1)
        for i in range(n):
            at = p.lerp(q, (i + 0.5) / n)
            inward = middle - at
            if inward.length > 1e-6:
                yield at + inward * min(1 / 3, RIM / inward.length)
    longest = max((q - p).length for p, q in sides)
    n = max(2, int(longest / SPACING) + 1)
    for i in range(n):
        for j in range(n - i):
            u, v = (i + 1 / 3) / n, (j + 1 / 3) / n
            yield a * (1 - u - v) + b * u + c * v


def seen(triangle, trees):
    a, b, c = (Vector(p) for p in triangle)
    normal = (b - a).cross(c - a)
    if normal.length < 1e-10:
        return False
    normal.normalize()
    facing = [d for d in DIRECTIONS if d.dot(normal) > 0.04]
    for p in samples(a, b, c):
        start = p + normal * 0.0015
        for d in facing:
            # The camera stands at least 0.3 m above the floor, 4 m away.
            if p.z + 4 * d.z < 0.3:
                continue
            if all(tree.ray_cast(start, d, 12)[0] is None for tree in trees):
                return True
    return False
