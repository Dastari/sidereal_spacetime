"""Flightline loose locks and box plaits in the study's Z-up, 32-voxel frame."""

from math import pi, sin

from mathutils import Vector

# Sweep, return, drop and rear clearance below the nape, in voxels. Keep the
# sides of the face, scalp, hat seam and all authored seated cuts untouched.
FALL = {
    "hair.long_straight": (1.1, -0.5, 1.5, 0.9),
    "hair.long_wavy": (-2.8, 1.9, 2.4, 0.5),
    "hair.long_ponytail": (2.8, -1.9, 0.4, 1.0),
    "hair.high_ponytail": (-2.4, 1.6, 2.6, 0.5),
    "groom.high_ponytail": (2.4, -1.3, 2.1, 0.5),
    "hair.long_curls": (1.4, -0.7, 0.9, 0.9),
    "hair.twin_tails": (1.8, -0.7, 1.0, 1.5),
    "groom.twin_tails": (2.0, -1.2, 1.7, 0.6),
}


def flowing(g):
    return g.mode in ("cap", "full") and (g.name in FALL or g.name == "hair.braids")


def comb(g):
    """Bend the lower silhouette, transporting normals with the inverse transpose."""
    cap = g.mode == "cap"
    braids = g.name == "hair.braids"
    if braids:
        bend, tip, drop, rear = (1, 1, 5, 0.8) if cap else (2.3, -5, 1, 3.5)
    else:
        bend, tip, drop, rear = FALL[g.name]
    start = 42
    length = start - min(p.z for p, *_ in g.vertices if p.y < -3)
    for p, normal, *_ in g.vertices:
        if p.z >= start or p.y >= -3:
            continue
        u = (start - p.z) / length
        # Ease from the temples to the back. Both factors and derivatives
        # vanish at the fixed edge, including on split face normals.
        t = min(1, (-3 - p.y) / 4)
        mask = t * t * (3 - 2 * t)
        side = -1 if "twin" in g.name and p.x < 0 else 1
        curve = Vector(
            (
                side * (bend * 0.6 * sin(pi * u) ** 2 + tip * u * u * (3 - 2 * u)),
                -rear * u * u,
                -drop * u * u,
            )
        )
        dy = curve * (-1.5 * t * (1 - t))
        dz = Vector(
            (
                side * (bend * 0.6 * pi * sin(2 * pi * u) + 6 * tip * u * (1 - u)),
                -2 * rear * u,
                -2 * drop * u,
            )
        ) * (-mask / length)
        p += curve * mask
        det = (1 + dy.y) * (1 + dz.z) - dy.z * dz.y
        ny, nz = normal.y - dy.x * normal.x, normal.z - dz.x * normal.x
        normal.y = (ny * (1 + dz.z) - dy.z * nz) / det
        normal.z = (nz * (1 + dy.y) - dz.y * ny) / det
        normal.normalize()
    if braids:
        # Start inside the gathered knot; split into staggered, woven ends.
        if cap:
            plait(g, (0, -11.3, 46), (-5, -12.3, 30), -1)
            plait(g, (2, -11.1, 46), (7, -11.8, 32), 1)
            plait(g, (1, -12.2, 46), (2, -13.4, 26), 1)
        else:
            plait(g, (10, -10, 50), (3.5, -12.8, 29), -1)
            plait(g, (12, -10, 49), (13, -12, 27), 1)
            plait(g, (11, -11, 51), (7, -13.6, 25), 1)


def plait(g, root, end, side):
    """Overlapping, bevelled half twists along a curved centreline."""
    origin, tip = Vector(root), Vector(end)
    count = round((origin.z - tip.z) / 1.45)

    def centre(u):
        p = origin.lerp(tip, u)
        p.x += side * 0.95 * sin(pi * u)
        p.y -= 0.95 * sin(pi * u)
        return p

    # Clockwise as seen from below. A short, lighter binding and a tapered
    # brush finish each strand. Each ring inherits the skin at its own height.
    ring = (
        (-0.65, -1),
        (0.65, -1),
        (1, -0.65),
        (1, 0.65),
        (0.65, 1),
        (-0.65, 1),
        (-1, 0.65),
        (-1, -0.65),
    )
    faces = [tuple(range(8)), tuple(reversed(range(8, 16)))]
    faces += [(i, i + 8, 8 + (i + 1) % 8, (i + 1) % 8) for i in range(8)]
    for k in range(count):
        u = k / count
        cross = side * (-1 if k % 2 else 1)
        radius = 1.31 - 0.39 * u
        shade = 1.12 if cross > 0 else 0.86
        if k == count - 2:
            shade, cross, radius = 1.55, 0, 1.08
        points = []
        for lower in (0, 1):
            c = centre((k + lower) / count)
            c.x += (0.39 if lower else -0.39) * cross
            c.y += cross * 0.17
            c.z += -0.19 if lower else 0.19
            r = 0.42 if lower and k == count - 1 else radius
            points.extend((c.x + x * r, c.y + y * r, c.z) for x, y in ring)
        g.plates.append((points, faces, "hair", braid_skin, shade))


def braid_skin(g, p):
    """Match the source chain at the nape, crossing each joint over six voxels."""
    t = min(2, max(0, (50 - p.z) / 6))
    joints = tuple(g.joints.index(name) for name in ("head", "hair.1", "hair.2"))
    return (*joints, 0), (max(0, 1 - t), 1 - abs(t - 1), max(0, t - 1), 0)
