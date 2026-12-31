"""No open sides: a player may move, turn or tip over any piece, so it is finished at the back and below too.

The shapes leave out faces that another part hides (`skip`, open ends). `seal` puts back what can be seen from any
of 14 directions, as plain flat plates, and gives a back to single faces that show theirs. `openings` measures what
is left. 14 directions: the six axes and the eight corners of a cube."""

from itertools import product
from math import atan2

from glb import CLEAR
from mathutils import Vector
from mathutils.bvhtree import BVHTree

AWAY = [Vector(d).normalized() for d in product((-1, 0, 1), repeat=3) if sum(map(abs, d)) in (1, 3)]


# What only lies inside something else, with its back to it.
INSIDE = "fill.", "rug.", "worn."


def tree(p, extra=()):
    """What stops the eye (`extra`: more plates), and the number of the face behind each polygon: glass does not."""
    points, faces, of = [], [], []
    for i, face in enumerate(p.faces):
        if p.slots[i] not in CLEAR:
            faces.append(range(len(points), len(points) + len(face)))
            points += [p.verts[k] for k in face]
            of.append(i)
    for plate in extra:
        faces.append(range(len(points), len(points) + len(plate)))
        points += plate
        of.append(-1)
    return BVHTree.FromPolygons(points, [list(f) for f in faces], epsilon=0.0), of


def seen(bvh, points, normal):
    """Can a flat plate be seen from outside?"""
    middle = sum(points, Vector()) / len(points)
    ring = list(zip(points, points[1:] + points[:1]))
    spots = [middle] + [middle.lerp(q, t) for a, b in ring for q in (a, (a + b) / 2) for t in (0.5, 0.92)]
    for d in AWAY:
        if d.dot(normal) > 0.1 and any(bvh.ray_cast(s + normal * 2e-4, d)[0] is None for s in spots):
            return True
    return False


def outline(points, normal):
    """Corners of a flat convex plate in order, counter-clockwise seen from outside."""
    middle = sum(points, Vector()) / len(points)
    u = max((q - middle for q in points), key=lambda v: v.length).normalized()
    v = normal.cross(u)
    out = []
    for q in sorted(points, key=lambda q: atan2((q - middle).dot(v), (q - middle).dot(u))):
        if not out or (q - out[-1]).length > 1e-4:
            out.append(q)
    while len(out) > 1 and (out[0] - out[-1]).length < 1e-4:
        out.pop()
    # Points in the middle of an edge only cost triangles.
    n = len(out)
    return [q for i, q in enumerate(out) if (q - out[i - 1]).normalized().cross((out[(i + 1) % n] - q).normalized()).length > 1e-3]


def rays(p, bvh, cells):
    """Parallel rays from outside for each direction, on a grid of about `cells` by `cells`: yields the direction and the hit."""
    used = [p.verts[k] for face in p.faces for k in face]
    low, high = (Vector([f(v[a] for v in used) for a in range(3)]) for f in (min, max))
    middle, reach = (low + high) / 2, (high - low).length / 2 + 0.05
    for d in AWAY:
        up = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((0, 1, 0))
        u = d.cross(up).normalized()
        v = d.cross(u)
        a = max(abs((q - middle).dot(u)) for q in used)
        b = max(abs((q - middle).dot(v)) for q in used)
        step = max(a, b) * 2 / cells
        na, nb = max(4, int(2 * a / step)), max(4, int(2 * b / step))
        for i in range(na):
            for j in range(nb):
                at = middle + d * reach + u * (a * ((2 * i + 1.01) / na - 1)) + v * (b * ((2 * j + 1.01) / nb - 1))
                hit = bvh.ray_cast(at, -d)
                if hit[0] is not None:
                    yield d, hit


def backed(bvh, at, d):
    _, normal, _, _ = bvh.ray_cast(at - d * 1e-4, -d, 0.09)
    return normal is not None and normal.dot(d) > 0.02


def wide(bvh, at, d, by=0.004):
    """False for a slit: a millimetre beside the edge of a surface that planes.py lifted nobody sees."""
    u = d.orthogonal().normalized() * by
    v = d.cross(u)
    hits = [bvh.ray_cast(at + d * 20 + o, -d) for o in (u, -u, v, -v)]
    return sum(normal is not None and normal.dot(d) < -0.02 for _, normal, _, _ in hits) > 2


def openings(p, cells=36, slits=True):
    """{direction: share of the outline of the piece through which one sees the inside of a face}, and those faces.
    Without `slits` only what is wider than some millimetres counts."""
    bvh, of = tree(p)
    count, faces = {}, {}
    for d, (at, normal, index, _) in rays(p, bvh, cells):
        row = count.setdefault(tuple(round(c) if abs(c) > 0.9 or c == 0 else (1 if c > 0 else -1) for c in d), [0, 0])
        row[0] += 1
        # Where two faces touch, for example both sides of a leaf, a ray may meet either (planes.py lifts one of them). And behind a strap or a
        # panel that lies just before a body one sees that body, not a hole.
        if normal.dot(d) < -0.02 and not any(n.dot(d) > 0.02 for _, n, _, _ in bvh.find_nearest_range(at, 0.0026)) and not backed(bvh, at, d) and (slits or wide(bvh, at, d)):
            row[1] += 1
            faces[of[index]] = faces.get(of[index], 0) + 1
    return {k: b / a for k, (a, b) in count.items() if b}, faces


def seal(p):
    # Behind another plate nothing can be seen: only the outermost ones are drawn.
    bvh, _ = tree(p, [points for slot, points, *_ in p.caps if slot not in CLEAR])
    for slot, points, normal, shade, pin, part in p.caps:
        if seen(bvh, points, normal):
            p.raw(slot, points, normal, shade * 0.9, pin, part)
    for cells in (60, 47, 71, 36):
        _, faces = openings(p, cells)
        for i in sorted(faces):
            points = [p.verts[k] for k in p.faces[i]][::-1]
            normal = sum((q.cross(points[(k + 1) % len(points)]) for k, q in enumerate(points)), Vector()).normalized()
            points = [q + normal * 0.0008 for q in points]
            p.raw(p.slots[i] if not p.slots[i].startswith("emit") else "dark", points, None, p.shades[i] * 0.8, p.pins[i], p.parts[i])
