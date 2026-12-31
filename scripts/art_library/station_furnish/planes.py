"""No two surfaces in one place: a graphics card shows now one and now the other, and they flicker.

Where faces lie in one plane and cover each other, `part_planes` lifts the smaller surface off the larger one by a
millimetre. That holds for one paint as well, since the lamps of the room light each corner by itself. The game tests the finished files, and what stands beside what
(packages/render/src/station-furnish/shared-planes.test.ts)."""

from collections import defaultdict
from math import floor

from glb import CLEAR
from mathutils import Vector

GAP, LIFT = 0.0006, 0.0010  # what counts as one plane, and how far a surface is lifted
SAME_WAY, CELL, LEAST = 0.9998, 0.3, 5e-5


def shared(a, b, normal):
    """Area that two convex shapes of one plane share."""
    left = a
    n = len(b)
    for i in range(n):
        p, inwards = b[i], normal.cross(b[(i + 1) % n] - b[i])
        out = []
        for k, v in enumerate(left):
            w = left[(k + 1) % len(left)]
            s, t = inwards.dot(v - p), inwards.dot(w - p)
            if s >= 0:
                out.append(v)
            if s * t < 0:
                out.append(v.lerp(w, s / (s - t)))
        if len(out) < 3:
            return 0.0
        left = out
    return area(left).length


def area(points):
    return sum((points[i].cross(points[(i + 1) % len(points)]) for i in range(len(points))), Vector()) / 2


def part_planes(p, split):
    """`split(points)`: triangles of a face as corner numbers, in the direction of the face."""
    triangles, cells, size, planes = [], defaultdict(list), defaultdict(float), {}
    for i, face in enumerate(p.faces):
        points = [p.verts[k] for k in face]
        whole = area(points)
        if p.slots[i] in CLEAR or whole.length < 1e-7:
            continue
        normal = whole.normalized()
        paint = p.slots[i], p.pins[i], round(p.shades[i] * 20), p.parts[i]
        # Faces of one paint in one plane go together.
        plane = paint, tuple(round(c * 50) for c in normal), round(points[0].dot(normal) * 1000)
        planes[i] = plane
        size[plane] += whole.length
        for t in split(points):
            corners = [points[k] for k in t]
            low, high = ([f(v[a] for v in corners) for a in range(3)] for f in (min, max))
            k = len(triangles)
            triangles.append((plane, corners, normal, low, high, i))
            axis = max(range(3), key=lambda a: round(abs(normal[a]), 3))
            for x in range(floor((low[0] - GAP) / CELL), floor((high[0] + GAP) / CELL) + 1):
                for y in range(floor((low[1] - GAP) / CELL), floor((high[1] + GAP) / CELL) + 1):
                    for z in range(floor((low[2] - GAP) / CELL), floor((high[2] + GAP) / CELL) + 1):
                        cells[axis, normal[axis] < 0, x, y, z].append(k)
    met, twins = defaultdict(set), {}
    for cell in cells.values():
        for m, i in enumerate(cell):
            pa, a, na, la, ha, fa = triangles[i]
            for j in cell[:m]:
                pb, b, nb, lb, hb, fb = triangles[j]
                if fa == fb or pb in met[pa] or na.dot(nb) < SAME_WAY or any(la[k] > hb[k] + GAP or lb[k] > ha[k] + GAP for k in range(3)):
                    continue
                if abs(na.dot(a[0] - b[0])) < GAP and shared(a, b, na) > LEAST:
                    if pa[0] == pb[0]:
                        least = min((area([p.verts[c] for c in p.faces[f]]).length, f) for f in (fa, fb))[1]
                        twins[least] = 1
                        continue
                    met[pa].add(pb)
                    met[pb].add(pa)
    up = {}
    for plane in sorted((q for q in met if met[q]), key=lambda q: (-round(size[q], 6), q)):
        up[plane] = 1 + max((up[q] for q in met[plane] if q in up), default=-1)
    for i, plane in planes.items():
        if step := up.get(plane, 0) or twins.get(i, 0):
            points = [p.verts[k] for k in p.faces[i]]
            lift = area(points).normalized() * LIFT * step
            p.faces[i] = tuple(range(len(p.verts), len(p.verts) + len(points)))
            p.verts += [v + lift for v in points]
    return max((*up.values(), *twins.values()), default=0)
