"""Blender 4.3. Run from repository root with blender -b -P scripts/art_library/snub_kit/build.py.
Append -- --review for the private studio angles in /tmp/snub422.
"""

import json
import math
from pathlib import Path
import sys
import bpy
from mathutils import Vector, Matrix, Euler

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from orbital_kit import Block, material
from orbital_furniture import _helm

bpy.ops.wm.read_factory_settings(use_empty=True)
OUT = Path.cwd() / "assets/art-library/snub-kit/r001"
OUT.mkdir(parents=True, exist_ok=True)
REVIEW = Path("/tmp/snub422")
P, T, D, M, R, A, B, N, G = (
    "primary",
    "trim",
    "dark",
    "metal",
    "accent",
    "emit_a",
    "emit_b",
    "secondary",
    "glass_canopy",
)
q = math.pi / 2
parts = {}
anchors = {}
interfaces = {}


def part(name, anchor, interface, size):
    global b
    b = Block(name)
    parts[name] = b
    anchors[name] = anchor
    interfaces[name] = dict(type=interface, faceM=size)


def face(indices, color):
    b.faces.append(indices)
    b.slots.append(color)


def ngon(points, color):
    i = len(b.verts)
    b.verts.extend(points)
    face(list(range(i, i + len(points))), color)


def loft(rings, c):
    n = len(rings[0])
    k = len(b.verts)
    for pts in rings:
        b.verts.extend(pts)
    face(list(reversed(range(k, k + n))), c)
    for _ in rings[1:]:
        for i in range(n):
            u, v = k + i, k + (i + 1) % n
            face([u, v, v + n, u + n], c)
        k += n
    face(list(range(k, k + n)), c)


def plate(c, path, z, h, edge=0.018):
    """Extrude an armoured plan polygon with a light-catching bevel at both lips."""
    if (
        sum(x * path[(i + 1) % len(path)][1] - y * path[(i + 1) % len(path)][0] for i, (x, y) in enumerate(path))
        < 0
    ):
        path = path[::-1]
    e = min(edge, h * 0.28)
    center = sum((Vector(p) for p in path), Vector((0, 0))) / len(path)

    def ring(d, r):
        return [(*(Vector(p) + (center - Vector(p)).normalized() * r), d) for p in path]

    loft([ring(z, e), ring(z + e, 0), ring(z + h - e, 0), ring(z + h, e)], c)


def box(c, x, y, z, w, d, h, cut=0.025, rot=None):
    # Keep bevels on major surfaces. Small fittings and indicator strips use six faces.
    if min(w, d, h) < 0.047 or sorted((w, d, h))[1] < 0.09:
        cut = 0
    start = len(b.verts)
    b.panel(c, x - w / 2, y - d / 2, w, d, z - h / 2, z + h / 2, cut, min(0.012, h * 0.25), top=True)
    if rot:
        pivot = Vector((x, y, z))
        mat = Euler(rot).to_matrix() if isinstance(rot, tuple) else rot
        for i in range(start, len(b.verts)):
            b.verts[i] = tuple(pivot + mat @ (Vector(b.verts[i]) - pivot))


def rod(c, a, end, w, d=None):
    v = Vector(end) - Vector(a)
    box(
        c,
        *((Vector(a) + Vector(end)) * 0.5),
        w,
        d or w,
        v.length + 0.006,
        w * 0.21,
        v.to_track_quat("Z", "Y").to_matrix()
    )


def drum(c, x, y, z, r, h, n=12, axis=0):
    mat = Matrix.Rotation(axis, 3, "X")
    u = min(0.015, h * 0.2, r * 0.13)
    loft(
        [
            [
                tuple(
                    Vector((x, y, z))
                    + mat
                    @ Vector(
                        (radius * math.cos((j + 0.5) * 4 * q / n), radius * math.sin((j + 0.5) * 4 * q / n), a)
                    )
                )
                for j in range(n)
            ]
            for a, radius in [(-h / 2, r - u), (-h / 2 + u, r), (h / 2 - u, r), (h / 2, r - u)]
        ],
        c,
    )


def fastener(x, y, z):
    box(D, x, y, z, 0.039, 0.039, 0.007, 0.009)
    box(M, x, y, z + 0.005, 0.018, 0.018, 0.005, 0)


def cover(c, x, y, z, w, d, h=0.11):
    box(c, x, y, z - h / 2, w, d, h)
    for i in (-1, 1):
        for j in (-1, 1):
            fastener(x + i * (w * 0.5 - 0.056), y + j * (d * 0.5 - 0.056), z + 0.001)


def grille(x, y, z, w, d, n=7):
    box(T, x, y, z, w, d, 0.04)
    box(D, x, y, z + 0.022, w - 0.052, d - 0.052, 0.032)
    for i in range(n):
        box(
            N,
            x,
            y + (0.5 - (i + 0.5) / n) * (d - 0.08),
            z + 0.046,
            w - 0.067,
            0.033,
            0.039,
            0.006,
            (-0.24, 0, 0),
        )
    for s in (-1, 1):
        box(T, x + s * w * 0.21, y, z + 0.064, 0.022, d - 0.056, 0.016, 0.004)


def walllight(s, x, y, z, length, c):
    box(D, s * x, y, z, 0.06, length + 0.09, 0.151, 0.024)
    box(c, s * (x + 0.031), y, z, 0.025, length, 0.079, 0.01)


def stencil(text, center, right, up, height, color=N):
    """Integrate lettering into the owning panel so no external fonts or decal files are required."""
    curve = bpy.data.curves.new("Stencil", "FONT")
    curve.body = text
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    curve.size = height
    curve.offset = 0.021 * height
    curve.resolution_u = 3
    obj = bpy.data.objects.new("GEO-stencil", curve)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.update()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    start = len(b.verts)
    for v in mesh.vertices:
        b.verts.append(tuple(Vector(center) + Vector(right) * v.co.x + Vector(up) * v.co.y))
    for f in mesh.polygons:
        if f.area > 1e-8:
            face([start + i for i in f.vertices], color)
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    bpy.data.curves.remove(curve)


def badge(x, y, z):
    drum(N, x, y, z, 0.226, 0.012, 32)
    for i in range(32):
        t = i * math.pi / 16

        def pt(a):
            u, v = 0.344 * math.cos(a), 0.082 * math.sin(a)
            return (
                x + 0.925 * u - 0.38 * v,
                y + 0.38 * u + 0.925 * v,
                z + (0.015 if math.sin(a) < 0 else -0.003),
            )

        rod(R, pt(t), pt(t + math.pi / 16), 0.028, 0.015)


# The frame carries the seal, fixed cockpit, floor and two keyed side rails.
part("keel", (0, 0, 0), "datum", [3, 5.5])
plate(
    N,
    [(-1.2, -2.5), (1.2, -2.5), (1.5, -2.1), (1.5, 0.7), (1.06, 3), (-1.06, 3), (-1.5, 0.7), (-1.5, -2.1)],
    -0.42,
    0.375,
    0.075,
)
box("deck", 0, 0.91, -0.046, 1.86, 4.13, 0.092)
for y in [-0.81, -0.3, 0.21, 0.72, 1.23, 1.74, 2.25]:
    box("deck_dark", 0, y, 0.002, 1.75, 0.491, 0.012)
    for s in (-1, 1):
        box("hazard", s * 0.73, y, 0.011, 0.037, 0.49, 0.007, 0)
        box(T, s * 0.8, y, 0.009, 0.055, 0.15, 0.008)
for s in (-1, 1):
    side = lambda pts: [(s * x, y) for x, y in pts]
    plate(N, side([(0.82, -1.25), (1.468, -1.25), (1.469, 0.62), (1.056, 3), (0.82, 3)]), -0.22, 0.995)
    for y, d, w, c in [
        (-0.89, 0.7, 0.67, P),
        (-0.16, 0.735, 0.69, T),
        (0.49, 0.54, 0.674, P),
        (1.18, 0.812, 0.564, P),
        (1.86, 0.5, 0.453, T),
        (2.561, 0.877, 0.338, P),
    ]:
        x = 0.815 + w / 2
        cover(c, s * x, y, 0.82, w, d, 0.19)
        if y < 0 or y > 2.4:
            box(T, s * x, y, 0.829, w * 0.6, d * 0.55, 0.039, 0.014)
            for i in range(4):
                box(D, s * x, y + (i - 1.5) * d * 0.1, 0.851, w * 0.41, 0.036, 0.021, 0.004)
        elif y > 1.75:
            box(R, s * x, y, 0.828, w * 0.55, d * 0.96, 0.053)
        elif y > 1:
            stencil("EJECT", (s * x, y, 0.824), (0, s, 0), (-s, 0, 0), 0.103)
            box(R, s * x + s * 0.104, y, 0.824, 0.033, 0.349, 0.013, 0.004)
        outer = x + w * 0.5
        box(c, s * (outer - 0.048), y, 0.186, 0.203, d, 0.862, 0.045)
        box(N, s * (outer + 0.056), y, -0.11, 0.041, d * 0.824, 0.187)
        for jj in (-1, 1):
            box(M, s * (outer + 0.082), y + jj * d * 0.307, -0.112, 0.013, 0.073, 0.056, 0.009)
        if c == P and y < 1.7:
            box(T, s * (outer + 0.064), y, 0.126, 0.044, d * 0.541, 0.15)
            for i in range(5):
                box(D, s * (outer + 0.083), y + (i - 2) * d * 0.082, 0.126, 0.016, 0.023, 0.115, 0.003)
        box(N, s * (outer + 0.042), y, -0.15, 0.041, d * 0.93, 0.118)
        box(T, s * (outer + 0.04), y, 0.574, 0.051, d * 0.95, 0.058)
        for jj in (-1, 1):
            box(D, s * (outer + 0.055), y + jj * (d / 2 - 0.07), 0.465, 0.012, 0.04, 0.042, 0.001)
        if c == T or y > 2.5:
            walllight(s, outer + 0.064, y, 0.25, d * 0.61, B if y > 2.5 else A)
    for y in [0.075, 1.612]:
        box(R, 1.38 * s if y < 1 else 1.286 * s, y, 0.59, 0.31, 0.135, 0.47, 0.024)
    # Inner instrument rails, split control strips and cabin courtesy lights
    for y in [0.39, 1.26, 2.13]:
        box(T, 0.785 * s, y, 0.44, 0.116, 0.83, 0.72)
        box(D, 0.719 * s, y, 0.61, 0.055, 0.74, 0.23)
        box(A, 0.688 * s, y, 0.655, 0.021, 0.56, 0.041)
        for i in range(5):
            box(M if i != 2 else B, 0.688 * s, y - 0.24 + i * 0.12, 0.545, 0.024, 0.068, 0.048, 0.006)
    for y in [-1.01, -0.58, -0.15]:
        box(M, s * 0.87, y, 0.412, 0.14, 0.055, 0.78)
    box(P, s * 0.748, -0.58, 0.43, 0.197, 0.6, 0.71, 0.042)
    box(R, s * 0.635, -0.58, 0.44, 0.074, 0.45, 0.5)
    box(P, s * 0.592, -0.58, 0.44, 0.02, 0.28, 0.072, 0)
    box(P, s * 0.593, -0.58, 0.44, 0.019, 0.072, 0.28, 0)
# Pressure bulkhead separates the cockpit from the external equipment bay.
box(T, 0, -0.059, 0.437, 1.814, 0.118, 0.874)
box(D, 0, -0.112, 0.821, 1.729, 0.229, 0.047)
for s in [-1, 1]:
    # Matching wing rails, bearing lugs and a rear service hard stop.
    box(N, 1.436 * s, -0.86, 0.144, 0.129, 2.942, 0.438)
    for y in [-2.091, -0.905, 0.351]:
        box(M, s * 1.493, y, 0.154, 0.106, 0.227, 0.307)
        box(T, s * 1.532, y, 0.154, 0.053, 0.135, 0.247)
    box(T, s * 1.129, -2.369, 0.149, 0.66, 0.263, 0.397)
for s in (-1, 1):
    box(D, s * 0.882, 1.412, 0.811, 0.127, 2.846, 0.046)
    box(N, s * 0.693, 0.006, 0.835, 0.305, 0.124, 0.08)
    box(M, s * 0.817, 0.015, 0.876, 0.155, 0.103, 0.094)
    box(T, s * 0.5, 0.012, 0.48, 0.058, 0.042, 0.62)
    box(B, s * 0.5, 0.043, 0.65, 0.051, 0.037, 0.176)
    # Boarding handles and positive footholds on each side.
    for y in (0.98, 1.379):
        box(T, s * 1.449, y, 0.494, 0.156, 0.079, 0.083)
    rod("hazard", (s * 1.51, 0.98, 0.494), (s * 1.51, 1.379, 0.494), 0.052)
    for y in (0.965, 1.396):
        box(T, s * 1.48, y, -0.134, 0.154, 0.086, 0.083)
    rod(M, (s * 1.558, 0.965, -0.134), (s * 1.558, 1.396, -0.134), 0.086)
    box(T, s * 0.127, 1.922, 0.116, 0.24, 0.212, 0.197)
    box(M, s * 0.127, 1.922, 0.205, 0.205, 0.19, 0.034)
box(T, 0, -1.16, 0.434, 1.75, 0.162, 0.87)
box(D, 0, -1.056, 0.55, 1.08, 0.058, 0.55)
box(N, 0, -1.025, 0.55, 0.92, 0.027, 0.432)
for i in range(6):
    box(A, -0.286, -1.007, 0.401 + i * 0.051, 0.22 + 0.067 * math.sin(i), 0.012, 0.014, 0)
    box(B if i == 2 else A, 0.079 + i * 0.05, -1.007, 0.482, 0.024, 0.012, 0.052 + i * 0.034, 0)
# Front dash with recessed avionics
box(N, 0, 2.76, 0.405, 1.79, 0.475, 0.808, 0.08)
box(D, 0, 2.836, 0.811, 1.77, 0.122, 0.045)
for x in [-0.51, 0, 0.51]:
    box(T, x, 2.51, 0.63, 0.493, 0.153, 0.377, 0.043)
    box(D, x, 2.419, 0.655, 0.43, 0.06, 0.296)
    box(N, x, 2.385, 0.656, 0.363, 0.013, 0.218)
    if x == 0:
        for i in range(16):
            a = i * math.pi / 8
            box("emit_a@low", 0.087 * math.cos(a), 2.375, 0.657 + 0.087 * math.sin(a), 0.016, 0.016, 0.016, 0)
        box(B, 0.034, 2.375, 0.672, 0.025, 0.013, 0.025, 0)
        box(A, 0, 2.375, 0.655, 0.039, 0.016, 0.012, 0)
    elif x < 0:
        for i in range(7):
            height = 0.094 + 0.067 * math.cos(i)
            box(
                B if i == 0 else "emit_a@low",
                x - 0.133 + i * 0.044,
                2.375,
                0.574 + height * 0.5,
                0.027,
                0.016,
                height,
                0,
            )
    else:
        for i in range(4):
            box(A, x - 0.081, 2.375, 0.594 + i * 0.04, 0.104 + i * 0.012, 0.015, 0.014, 0)
            box(B if i % 2 else A, x + 0.046 + i * 0.033, 2.375, 0.642, 0.014, 0.015, 0.108 - i * 0.02, 0)

part("service-hatch", (0, -0.625, 0.82), "hatch", [1.75, 1.25])
box(N, 0, -0.681, 0.818, 1.739, 0.937, 0.068)
cover(P, 0, -0.682, 0.881, 1.659, 0.89, 0.052)
for s in [-1, 1]:
    box(T, s * 0.63, -0.654, 0.883, 0.116, 0.728, 0.033)
    box(M, s * 0.63, -0.629, 0.903, 0.061, 0.354, 0.041)
    box(R, s * 0.63, -0.361, 0.914, 0.103, 0.084, 0.031)
grille(0, -0.831, 0.888, 0.773, 0.3, 3)
stencil("SERVICE", (0, -0.463, 0.883), (1, 0, 0), (0, 1, 0), 0.113)

part("flight-seat", (0, 1.5, 0), "chair", [1, 1])
_helm(b)
b.verts = [(x, y + 1.1, z) for x, y, z in b.verts]

part("canopy", (0, 0, 0.88), "hinge", [1.86, 0.12])
# Closed glass envelope with a continuous coaming, windscreen and spine.
stations = [
    (0, 0.885, 0.473, 1.636),
    (0.45, 0.885, 0.575, 1.987),
    (1.942, 0.885, 0.575, 1.987),
    (2.83, 0.885, 0.806, 0.982),
]


def arch(st):
    y, w, t, h = st
    return [(-w, y, 0.88), (-t, y, h), (t, y, h), (w, y, 0.88)]


for a1, a2 in zip(stations, stations[1:]):
    u, v = arch(a1), arch(a2)
    for i in range(3):
        ngon([u[i], u[i + 1], v[i + 1], v[i]], G)
    for i in range(4):
        rod(N, u[i], v[i], 0.085 if i % 3 else 0.121)
        if i % 3:
            rod(M, Vector(u[i]) + Vector((0, 0, 0.038)), Vector(v[i]) + Vector((0, 0, 0.038)), 0.024)
for j, st in enumerate(stations):
    pts = arch(st)
    for i in range(3):
        rod(T, pts[i], pts[i + 1], 0.082 if j != 1 else 0.046)
        if j == 2:
            offset = Vector((0.032 * (i - 1), 0.033, 0.029 if i == 1 else 0))
            rod(A, Vector(pts[i]) + offset, Vector(pts[i + 1]) + offset, 0.026)
    if j in [0, 3]:
        ngon(pts[::-1] if j == 0 else pts, G)
        rod(N, pts[0], pts[-1], 0.121)
for side in [-1, 1]:
    box(R, side * 0.862, 1.443, 0.902, 0.12, 0.22, 0.104)
    box(T, side * 0.784, 0.024, 0.91, 0.33, 0.193, 0.18)
    box(M, side * 0.784, 0.021, 0.998, 0.19, 0.11, 0.034)

for s, suffix in [(-1, "port"), (1, "starboard")]:
    part("drive-" + suffix, (s, -2.5, 0.25), "thruster", [1, 1])
    box(N, s, -2.95, 0.27, 1.231, 1.218, 1.03, 0.155)
    for y, d, c in [(-2.77, 0.493, T), (-3.285, 0.512, P), (-3.633, 0.161, R)]:
        box(c, s, y, 0.271, 1.172, d, 1.186, 0.091)
        cover(c, s, y, 0.907, 1.014, d, 0.148)
        for j in (-1, 1):
            box(T, s + j * 0.574, y, 0.296, 0.165, d, 0.773)
            box(M, s + j * 0.391, y, 0.845, 0.083, d, 0.15)
        if c == P:
            walllight(s, 1.66, y, 0.607, 0.35, B)
            for i in range(3):
                box(D, s * 1.648, y, 0.063 + i * 0.113, 0.06, 0.412, 0.061)
        if c == T:
            grille(s, y, 0.905, 0.646, 0.432, 4)
    for y, r, d, c in [
        (-3.8, 0.677, 0.36, T),
        (-3.9, 0.696, 0.212, R),
        (-4.07, 0.605, 0.23, D),
        (-4.181, 0.591, 0.088, M),
        (-4.239, 0.577, 0.121, N),
        (-4.31, 0.493, 0.091, A),
        (-4.36, 0.43, 0.044, N),
        (-4.386, 0.359, 0.025, "emit_a@low"),
        (-4.411, 0.185, 0.035, A),
    ]:
        drum(c, s, y, 0.271, r, d, 16, q)
    for i in range(16):
        a = i * math.pi / 8
        box(
            T,
            s + 0.558 * math.cos(a),
            -4.184,
            0.271 + 0.558 * math.sin(a),
            0.179,
            0.298,
            0.121,
            0.021,
            (0, q - a, 0),
        )
        box(A, s + 0.452 * math.cos(a), -4.341, 0.271 + 0.452 * math.sin(a), 0.052, 0.099, 0.057, 0.011)
    # Propellant cassettes and sockets.
    part("tank-" + suffix, (s, -1.875, -0.045), "propellant", [1, 1.25])
    box(N, s, -1.875, 0.143, 0.966, 1.25, 0.414)
    drum(P, s, -1.872, 0.402, 0.423, 1.153, 12, q)
    for y, c in [(-1.411, T), (-1.56, R), (-2.223, T), (-2.345, M)]:
        drum(c, s, y, 0.402, 0.45, 0.102, 12, q)
    cover(T, s, -1.926, 0.901, 0.52, 0.934, 0.109)
    box(D, s, -1.926, 0.904, 0.222, 0.61, 0.021)
    for i in range(5):
        box(A if i < 4 else T, s, -2.13 + 0.106 * i, 0.919, 0.157, 0.078, 0.015, 0.005)

part("micro-reactor", (0, -1.75, 0), "power", [1, 1])
box(N, 0, -1.75, 0.227, 0.995, 0.995, 0.544)
cover(T, 0, -1.75, 0.575, 0.96, 0.96, 0.169)
for z, r, c in [
    (0.629, 0.426, D),
    (0.68, 0.376, M),
    (0.733, 0.34, A),
    (0.795, 0.264, N),
    (0.824, 0.166, A),
    (0.855, 0.102, T),
]:
    drum(c, 0, -1.75, z, r, 0.071, 12)
for i in range(8):
    a = i * math.pi / 4
    box(T, 0.36 * math.cos(a), -1.75 + 0.36 * math.sin(a), 0.746, 0.164, 0.084, 0.142, 0.019, (0, 0, a))

part("bus", (0, -2.375, -0.045), "service", [2.5, 0.25])
box(D, 0, -2.375, 0.189, 2.457, 0.25, 0.467)
for s in (-1, 1):
    for i, c in enumerate([A, "hazard"]):
        y = -2.361 - i * 0.089
        for a, end in [
            ((0, -2.17, 0.47 + i * 0.044), (0, y, 0.47 + i * 0.044)),
            ((0, y, 0.47 + i * 0.044), (s, y, 0.47 + i * 0.044)),
            ((s, y, 0.47 + i * 0.044), (s, -2.59, 0.47 + i * 0.044)),
        ]:
            rod(T, a, end, 0.073)
            rod(c, Vector(a) + Vector((0, 0, 0.036)), Vector(end) + Vector((0, 0, 0.036)), 0.033)
    box(M, 0.33 * s, -2.39, 0.48, 0.105, 0.204, 0.213)

for id, tip in [("lance", 0.475), ("hammer", 0.754)]:
    part("bow-" + id, (0, 3, 0.205), "bow", [2.12, 1])

    def profile(y, w, z, h, e):
        return [
            (-w + e, y, z),
            (w - e, y, z),
            (w, y, z - e),
            (w, y, h + e),
            (w - e, y, h),
            (-w + e, y, h),
            (-w, y, h + e),
            (-w, y, z - e),
        ]

    loft(
        [
            profile(3, 1.062, 0.82, -0.322, 0.12),
            profile(4.25, tip + 0.094, 0.64, -0.215, 0.11),
            profile(4.5, tip, 0.532, -0.162, 0.112),
        ],
        N,
    )
    for s in (-1, 1):
        # Tapered porcelain cheeks and a paired navigation array
        def band(y, w, z):
            return [
                (s * 0.257, y, z),
                (s * (w - 0.109), y, z),
                (s * w, y, z - 0.118),
                (s * w, y, 0.016),
                (s * 0.257, y, 0.016),
            ]

        paths = [band(3.015, 1.103, 0.837), band(4.219, tip + 0.152, 0.676)]
        loft(paths if s == 1 else [p[::-1] for p in paths], P)
        slope = (tip + 0.152 - 1.103) / 1.204
        stencil("03", (s * (1.108 + 0.565 * slope), 3.58, 0.393), (slope, s, 0), (0, 0, 1), 0.315)
        for i in range(3):
            y = 3.13 + i * 0.47
            box(T, s * (1.109 + (y - 3.015) * slope), y, 0.551, 0.015, 0.028, 0.028, 0.002)
        rod(R, (s * 0.58, 3.044, 0.828), (s * 0.58, 3.287, 0.806), 0.168, 0.069)
        rod(D, (s * 1.037, 3.178, 0.072), (s * (tip + 0.188), 4.085, 0.063), 0.164)
        rod(A, (s * 1.089, 3.19, 0.079), (s * (tip + 0.252), 4.061, 0.07), 0.068)
        box(T, s * tip * 0.562, 4.505, 0.233, 0.268, 0.091, 0.313)
        box(B, s * tip * 0.562, 4.558, 0.233, 0.134, 0.021, 0.169)
        for i in range(3):
            fastener(s * 0.332, 3.131 + i * 0.453, 0.826 - i * 0.061)
    for i in range(10):
        box(T, 0, 3.12 + i * 0.109, 0.832 - i * 0.015, 0.426, 0.064, 0.056, 0.008)
    box(M, 0, 3.13, 0.848, 0.408, 0.081, 0.061)
    if id == "hammer":
        for s in (-1, 1):
            box(T, s * 0.553, 3.714, 0.796, 0.245, 0.892, 0.183)
            box(R, s * 0.553, 3.621, 0.909, 0.161, 0.341, 0.053)
            drum(D, s * 0.553, 4.128, 0.785, 0.1, 0.116, 10, q)
            drum(A, s * 0.553, 4.195, 0.785, 0.047, 0.026, 10, q)

for name, reach, leading, trailing in [
    ("delta", 3.5, -1.22, -2.28),
    ("dart", 3, -2.08, -2.88),
    ("kite", 4.5, -0.15, -1.21),
]:
    for s, suffix in [(-1, "port"), (1, "starboard")]:
        part("wing-" + name + "-" + suffix, (s * 1.5, -0.85, 0.155), "wing", [3, 0.45])

        def pt(t, f):
            front = 0.65 + (leading - 0.65) * t
            back = -2.35 + (trailing + 2.35) * t
            return (s * (1.5 + (reach - 1.5) * t), back + f * (front - back))

        def wing_panel(c, t0, t1, f0, f1, z, h):
            plate(c, [pt(t0, f0), pt(t1, f0), pt(t1, f1), pt(t0, f1)], z, h)

        wing_panel(N, 0, 0.992, 0, 0.979, -0.084, 0.412)
        wing_panel(T, 0.015, 0.989, 0.022, 0.972, 0.273, 0.108)
        for u, v, c in [(0.006, 0.201, T), (0.21, 0.786, P), (0.793, 0.947, R), (0.952, 1, R)]:
            wing_panel(c, u, v, 0.202, 0.932, 0.36, 0.067)
            wing_panel(P if c != R else R, u, v, 0.006, 0.182, 0.326, 0.089)
            for i in (u + 0.031, v - 0.031):
                if i > 1:
                    continue
                for f in (0.25, 0.861):
                    fastener(*pt(i, f), 0.43)
        wing_panel(R, 0.953, 1.012, 0.014, 0.914, -0.073, 0.483)
        wing_panel(P, 0.841, 0.889, 0.205, 0.944, 0.421, 0.016)
        wing_panel(P, 0.841, 0.889, 0.204, 0.944, -0.079, 0.044)
        for u, v, c in [
            (0.011, 0.24, P),
            (0.251, 0.473, T),
            (0.484, 0.718, P),
            (0.729, 0.92, P),
            (0.93, 1.006, R),
        ]:
            wing_panel(c, u, v, 0.915, 1, -0.048, 0.482)
        for u, v, c in [(0.273, 0.445, A), (0.793, 0.89, B)]:
            a, d = pt(u, 1), pt(v, 1)
            rod(D, (*a, 0.209), (*d, 0.209), 0.157)
            # Backplate the marker on the varying swept leading edge.
            wing_panel(T, u - 0.018, v + 0.018, 0.874, 1.018, 0.083, 0.269)
            normal = Vector(((leading - 0.65) * -s, reach - 1.5, 0)).normalized()
            shift = normal * 0.08
            rod(c, Vector((*a, 0.209)) + shift, Vector((*d, 0.209)) + shift, 0.062)
        x, y = pt(1.012, 0.446)
        box(T, x, y, 0.162, 0.041, 0.415, 0.179)
        for i in range(4):
            box(D, x + s * 0.024, y + (i - 1.5) * 0.082, 0.162, 0.024, 0.043, 0.113, 0.006)
        for f in [0.176, 0.797]:
            box(N, *pt(1.012, f), 0.163, 0.029, 0.041, 0.044, 0.008)
        x, y = pt(0.512, 0.612)
        badge(x, y, 0.433)
        stencil("HF-03", (*pt(0.543, 0.366), 0.432), (0, s, 0), (-s, 0, 0), 0.17)
        for u in (0.239, 0.753):
            for v in (0.42, 0.71):
                box(M, *pt(u, v), 0.431, 0.035, 0.068, 0.012, 0.003)
        for i in range(2):
            x, y = pt(0.323 + i * 0.262, 0.126)
            grille(x, y, 0.42, (reach - 1.5) * 0.152, 0.208, 3)
        x, y = pt(0.086, 0.5)
        cover(N, x, y, 0.63, 0.287, 1.68, 0.217)
        grille(x, y, 0.628, 0.253, 0.66, 6)
        box(P, x, y + 0.629, 0.659, 0.311, 0.404, 0.148)

objects = {}
for key, b in parts.items():
    origin = Vector(anchors[key])
    b.verts = [tuple(Vector(p) - origin) for p in b.verts]
    obj = b.object()
    obj.location = origin
    objects[key] = obj
# Reduce blue haze while retaining the shared canopy slot.
glass = material(G).node_tree.nodes.get("Principled BSDF").inputs
glass["Base Color"].default_value = (0.032, 0.113, 0.214, 1)
glass["Emission Strength"].default_value = 0.025
glass["Alpha"].default_value = 0.18


def assemble(wing="delta", bow="lance", opening=0):
    for name, o in objects.items():
        o.hide_render = o.hide_viewport = (
            name.startswith("wing-") and not name.startswith("wing-" + wing + "-")
        ) or (name.startswith("bow-") and name != "bow-" + bow)
        o.location = anchors[name]
    objects["canopy"].rotation_euler.x = math.radians(opening)


def studio():
    sc = bpy.context.scene
    sc.world = bpy.data.worlds.new("Ultramarine")
    sc.world.color = (0.005, 0.009, 0.033)
    sc.render.engine = "CYCLES"
    sc.cycles.samples = 16
    sc.cycles.use_denoising = False
    sc.render.resolution_x = 1350
    sc.render.resolution_y = 900
    sc.render.resolution_percentage = 100
    sc.view_settings.look = "AgX - Medium High Contrast"
    bpy.ops.object.camera_add()
    sc.camera = bpy.context.object
    sc.camera.data.type = "ORTHO"
    for loc, rgb, energy, size in [
        ((-3, 4, 7), (1, 0.83, 0.77), 717, 4),
        ((5, 1, 3), (0.35, 0.44, 1), 604, 3),
        ((-2, -6, 4), (0.5, 0.63, 1), 786, 3),
        ((-6, 0, 0), (0.45, 0.5, 0.93), 107, 4),
    ]:
        bpy.ops.object.light_add(type="AREA", location=loc)
        ob = bpy.context.object
        ob.rotation_euler = (-ob.location).to_track_quat("-Z", "Y").to_euler()
        ob.data.energy = energy
        ob.data.size = size
        ob.data.color = rgb
    sc.use_nodes = True
    tree = sc.node_tree
    glare = tree.nodes.new("CompositorNodeGlare")
    glare.glare_type = "FOG_GLOW"
    glare.threshold = 1.06
    glare.size = 7
    glare.mix = -0.095
    tree.links.new(tree.nodes["Render Layers"].outputs["Image"], glare.inputs[0])
    tree.links.new(glare.outputs[0], tree.nodes["Composite"].inputs[0])


def shot(name, eye=(-12, 7, 10), target=(0, 0, 0.37), scale=11.1):
    sc = bpy.context.scene
    cam = sc.camera
    cam.location = Vector(target) + Vector(eye)
    cam.rotation_euler = (-Vector(eye)).to_track_quat("-Z", "Y").to_euler()
    cam.data.ortho_scale = scale
    sc.render.filepath = str(REVIEW / (name + ".png"))
    bpy.ops.render.render(write_still=True)


def pilot():
    # Review mannequin only. No character is included in the exported craft.
    root = Path.cwd() / "assets/runtime/crew/study-v2-r003/parts"
    for filename in (
        "outfits/uniform.pilot@wide",
        "outfits/boots.flight@wide",
        "outfits/gloves.flight@wide",
        "headwear/headwear.pilot_helmet@all",
    ):
        bpy.ops.import_scene.gltf(filepath=str(root / (filename + ".glb")))
        rig = next(o for o in bpy.context.selected_objects if o.type == "ARMATURE")
        rig.animation_data_clear()
        rig.location = (0, 1.51, -0.039)
        for joint, angle in [("thigh", 87), ("shin", -83), ("upper_arm", 15), ("forearm", 68)]:
            for side in ["L", "R"]:
                p = rig.pose.bones[joint + "." + side]
                pivot = Matrix.Translation(p.head)
                p.matrix = pivot @ Matrix.Rotation(math.radians(angle), 4, "X") @ pivot.inverted() @ p.matrix
            bpy.context.view_layer.update()
    for mat in bpy.data.materials:
        if mat.name.startswith("crew.visor"):
            inputs = mat.node_tree.nodes.get("Principled BSDF").inputs
            inputs["Emission Color"].default_value = (0.005, 0.153, 0.76, 1)
            inputs["Emission Strength"].default_value = 1.64


def socket(name):
    if name.startswith("wing-"):
        return "wing-" + name.split("-")[-1]
    if name.startswith("bow-"):
        return "bow"
    return name


def manifest():
    data = dict(
        schemaVersion=1,
        revision="r001",
        status="draft",
        units="m",
        axes=dict(forward="+Y", starboard="+X", up="+Z", glbFromAuthoring=["x", "z", "-y"]),
        hinge=dict(part="canopy", axis=[1, 0, 0], closedDegrees=0, openDegrees=72),
        parts=[],
        sockets={},
        assemblies=[],
        connections=[],
    )
    for name, obj in objects.items():
        anchor = anchors[name]
        interface = interfaces[name]
        key = socket(name)
        normal = {
            "wing": [1 if key.endswith("starboard") else -1, 0, 0],
            "bow": [0, 1, 0],
            "thruster": [0, -1, 0],
        }.get(interface["type"], [0, 0, 1])
        receptor = dict(positionM=anchor, normal=normal, interface=interface)
        assert data["sockets"].setdefault(key, receptor) == receptor
        obj.location = (0, 0, 0)
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        path = OUT / (name + ".glb")
        bpy.ops.export_scene.gltf(
            filepath=str(path), export_format="GLB", use_selection=True, export_animations=False
        )
        obj.location = anchor
        bounds = [[round(fn(v.co[i] for v in obj.data.vertices), 5) for i in range(3)] for fn in (min, max)]
        data["parts"].append(
            dict(
                id=name,
                file=path.name,
                socket=key,
                positionM=anchor,
                interface=interface,
                boundsM=bounds,
                triangles=len(obj.data.loop_triangles),
            )
        )
    for wing, bow in [("delta", "lance"), ("dart", "hammer"), ("kite", "lance")]:
        assemble(wing, bow)
        selected = [k for k, o in objects.items() if not o.hide_render]
        keys = [socket(k) for k in selected]
        assert sorted(keys) == sorted(data["sockets"])
        data["assemblies"].append(dict(id=wing, parts=selected))
    for first, last, kind in [
        ("micro-reactor", "bus", "power"),
        ("bus", "flight-seat", "power"),
        ("bus", "canopy", "power"),
    ]:
        data["connections"].append({"from": first, "to": last, "service": kind})
    for side in ["port", "starboard"]:
        data["connections"].append({"from": "tank-" + side, "to": "drive-" + side, "service": "propellant"})
        data["connections"].append({"from": "bus", "to": "drive-" + side, "service": "power"})
    (OUT / "manifest.json").write_text(json.dumps(data, indent=2) + "\n")


def exploded():
    assemble()
    offsets = {
        "flight-seat": (0.4, 1.8, 2.265),
        "canopy": (0, 3.07, 3.95),
        "service-hatch": (-0.31, -0.6, 2.68),
        "micro-reactor": (0, -1.18, 1.29),
        "bus": (0, -1.94, -0.44),
        "bow": (0, 1.81, 0),
    }
    for s, suffix in [(-1, "port"), (1, "starboard")]:
        offsets["drive-" + suffix] = (s * 0.55, -2.93, 0.02)
        offsets["wing-" + suffix] = (s * 2.3, 0, 0)
        offsets["tank-" + suffix] = (s * 0.82, -0.82, 1.41)
    for name, obj in objects.items():
        obj.location += Vector(offsets.get(socket(name), (0, 0, 0)))
    shot("exploded", (-15, 6, 11), target=(0, -0.45, 1.5), scale=17)


manifest()
if "--review" in sys.argv:
    REVIEW.mkdir(parents=True, exist_ok=True)
    studio()
    exploded()
    assemble()
    objects["canopy"].hide_render = True
    shot("dashboard", (-1, -4, 4.3), target=(0, 2.12, 0.75), scale=3.45)
    pilot()
    objects["canopy"].hide_render = True
    objects["service-hatch"].hide_render = True
    shot("deck", (-12, 7, 12), scale=11.2)
    assemble()
    shot("closed")
    assemble(opening=72)
    shot("open", scale=12.6, target=(0, 0, 1))
    objects["canopy"].hide_render = True
    shot("interior", (-3, 3, 7), target=(0, 1.57, 0.82), scale=4.9)
    assemble("dart", "hammer")
    shot("dart", (-13, 6, 12), scale=11.1)
    assemble("kite")
    shot("kite", (-11, 6, 17), scale=13.7)
    assemble()
    shot("rear", (10, -9, 6), scale=12.2)
