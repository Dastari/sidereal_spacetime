"""Draft feedstocks. Run blender -b -P scripts/art_library/industry/sources_r002.py from the repo root."""

from math import cos, sin, tau
from pathlib import Path
from random import Random

import bpy
from mathutils import Vector, Euler, Matrix

OUT = Path.cwd() / "assets/art-library/industry/r002"
OUT.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)

# Model specimens in cm, with their principal cleavage or inspection face at -Y.
view = Matrix.Rotation(0.588, 3, "Z")
rng = Random()
verts, faces, finishes = [], [], []


def paint(name, rgb, metal=0.05, rough=0.45, glow=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF").inputs
    shader["Base Color"].default_value = (*rgb, 1)
    shader["Metallic"].default_value = metal
    shader["Roughness"].default_value = rough
    if glow:
        shader["Emission Color"].default_value = (*rgb, 1)
        shader["Emission Strength"].default_value = glow
    return mat


def save(name):
    mesh = bpy.data.meshes.new(name)
    low = min(v.z for v in verts)
    mesh.from_pydata([view @ (v - Vector((0, 0, low))) * 0.01 for v in verts], [], faces)
    slots = list(dict.fromkeys(finishes))
    for mat in slots:
        mesh.materials.append(mat)
    for face, mat in zip(mesh.polygons, finishes):
        face.material_index = slots.index(mat)
    assert not mesh.validate(), name
    obj = bpy.data.objects.new("GEO-" + name, mesh)
    bpy.context.collection.objects.link(obj)
    bpy.ops.export_scene.gltf(
        filepath=str(OUT / (name + ".glb")), export_format="GLB", export_animations=False, export_cameras=False
    )
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    verts.clear()
    faces.clear()
    finishes.clear()


def loft(origin, rings, mats, rot=(0, 0, 0)):
    """Close a stack of equal vertex count loops. Each course can alternate facet finishes."""
    assert len(mats) == len(rings) + 1
    n = len(rings[0])
    start = len(verts)
    turn = Euler(rot).to_matrix()
    for ring in rings:
        verts.extend(Vector(origin) + turn @ Vector(p) for p in ring)
    faces.append(tuple(reversed(range(start, start + n))))
    finishes.append(mats[0])
    for i, coat in enumerate(mats[1:-1]):
        for j in range(n):
            a = start + i * n + j
            b = start + i * n + (j + 1) % n
            faces.append((a, b, b + n, a + n))
            finishes.append(coat[j % len(coat)] if isinstance(coat, list) else coat)
    top = start + (len(rings) - 1) * n
    faces.append(tuple(range(top, top + n)))
    finishes.append(mats[-1])


def turned(origin, profile, mats, n=12, rot=(0, 0, 0), flat=1):
    angles = [(i + 0.5) * tau / n for i in range(n)]
    loft(origin, [[(r * cos(a), r * flat * sin(a), z) for a in angles] for z, r in profile], mats, rot)


def block(pos, size, mat, rot=(0, 0, 0)):
    x, y, z = [s / 2 for s in size]
    b = min(x, y, z) * 0.22
    rings = []
    for h, inset in [(-z, b), (b - z, 0), (z - b, 0), (z, b)]:
        w, d = x - inset, y - inset
        rings.append([(sx * w, sy * d, h) for sx, sy in [(1, 1), (-1, 1), (-1, -1), (1, -1)]])
    loft(pos, rings, [mat] * 5, rot)


def colors(name, rgb, metal=0.25, glow=0):
    def tint(light):
        return tuple(min(1, v * light + max(0, light - 1) * 0.031) for v in rgb)

    return [
        paint(name + suffix, tint(f), metal, 0.27, glow)
        for suffix, f in [(" root", 0.135), (" face", 0.63), (" edge", 1.4)]
    ]


def host(pos, size, stone, seam, slope, rot=0, shear=0):
    """Trace a fault through the broken face, tapering the vein to a hairline at its ends."""
    n = 10
    a = [tau * (i + rng.uniform(-0.24, 0.24)) / n for i in range(n)]
    shape = [(cos(t) * rng.uniform(0.81, 1.13), sin(t) * rng.uniform(0.88, 1.19)) for t in a]
    crack = [max(-0.32, min(0.23, slope * x + rng.uniform(-0.2, 0.2))) for x, y in shape]
    rings = []
    for layer, (r, z) in enumerate(
        [(0.68, -0.88), (0.98, -0.45), (1, 0), (1, 0.065), (0.94, 0.46), (0.5, 0.78)]
    ):
        ring = []
        for i, (x, y) in enumerate(shape):
            if layer in (2, 3):
                h = crack[i] + z * rng.uniform(0.14, 2.4)
                radius = r + (layer - 2) * rng.uniform(-0.065, 0.018)
            else:
                radius = r * rng.uniform(0.8, 1.14)
                h = z if layer == 0 else z + rng.uniform(-0.07, 0.13)
                if layer == 5:
                    h += shear * x
            ring.append((size[0] * (x * radius + shear * h * 0.5), size[1] * y * radius, size[2] * h))
        rings.append(ring)

    def shade():
        return rng.choices(stone, [3, 6, 2], k=n)

    loft(pos, rings, [stone[0], shade(), shade(), seam, shade(), shade(), stone[1]], (0, 0, rot))


def growth(pos, length, width, tilt, kind, mineral, spin=0, lean=0):
    """Habit-specific roots, prism bands and termination planes."""
    dark, body, edge = mineral
    flank = [body, dark, body, edge, body, dark]
    cap = [edge, body, body]
    if kind == "pea":
        n, flat, profile = 8, 1, [(0, 0.45), (0.25, 0.92), (0.56, 1), (0.87, 0.74), (1, 0.35)]
        bands = [dark, body, body, cap]
    elif kind in ("cube", "tablet", "blade", "slate"):
        n, flat = 4, dict(cube=1, tablet=0.86, blade=0.35, slate=0.68)[kind]
        profile = [(0, 0.78), (0.12, 1), (0.91, 1), (1, 0.9)]
        bands = [dark, [body, dark, body, dark], cap]
    elif kind == "diamond":
        n, flat, profile = 4, 1, [(0, 0.22), (0.56, 1), (1, 0.035)]
        bands = [flank, cap]
    else:
        n, flat, shoulder = dict(
            quartz=(6, 1, 0.78),
            spike=(5, 0.85, 0.43),
            spear=(6, 0.56, 0.61),
            plate=(6, 1, 0.93),
            needle=(5, 1, 0.88),
        )[kind]
        profile = [
            (0, 0.65),
            (0.22, 1),
            (shoulder - 0.055, 0.97),
            (shoulder, 0.96),
            (1, 0.85 if kind == "plate" else 0.035),
        ]
        bands = [dark, flank, [edge, body, edge], cap]
    turned(pos, [(h * length, r * width) for h, r in profile], [dark, *bands, edge], n, (lean, tilt, spin), flat)


def specimen(
    name, base, gem, kind, dims, angle, length, radius, count, metal=0.52, glow=0, *, cut=0, spread=0.8
):
    rng.seed(name)
    stone = colors(name + " matrix", base, 0.14)
    ore = colors(name, gem, metal, glow)
    x, y, z = dims
    host((0, 0, 0), dims, stone, ore[1], angle, shear=cut)
    side = -1 if angle > 0 else 1
    host(
        (side * x * 0.66, -0.39 * y, -0.28 * z),
        (0.53 * x, 0.66 * y, (0.68 + cut) * z),
        stone,
        ore[0],
        -angle,
        0.32,
    )
    host(
        (-side * x * 0.79, 0.12 * y, -0.26 * z),
        (0.46 * x, 0.7 * y, (0.68 - cut) * z),
        stone,
        ore[1],
        angle,
        -0.25,
    )
    # Vary the dominant outcrop and splay secondary growths from a common root.
    for i in range(count):
        f = ((i + 1) // 2) * (-1) ** i / (count / 2)
        scale = (1 - abs(f) * 0.52) * rng.uniform(0.72, 1.24)
        h = length * (1.24 if i == 0 else scale)
        pos = (x * (f * 0.58 + cut * 0.6), rng.uniform(-0.47, 0.28) * y, 0.42 * z)
        growth(
            pos,
            h,
            radius * scale,
            angle * 0.86 + f * spread,
            kind,
            ore,
            rng.uniform(-0.57, 0.57),
            rng.uniform(-0.28, 0.31),
        )
    # A broken companion lode near the exposed face, with a line of smaller inclusions.
    for i in range(6):
        f = rng.uniform(-0.66, 0.66)
        scale = rng.uniform(0.28, 0.78)
        growth(
            (x * f * 0.9, -y * 0.43, z * (0.16 + angle * f)),
            (0.62 * z + 0.52 * length) * scale,
            radius * scale,
            angle + f * 0.6,
            kind,
            ore,
            rng.uniform(-1, 1),
            rng.uniform(0.42, 1.04),
        )
    for i in range(9):
        f = rng.uniform(-0.59, 0.59)
        scale = rng.uniform(0.26, 0.61)
        growth(
            (x * f, -y * (0.71 - 0.27 * f * f), z * (angle * f + 0.05)),
            (z * 0.7 + length * 0.42) * scale,
            radius * scale,
            f * 0.82,
            kind,
            ore,
            rng.uniform(-1, 1),
            rng.uniform(0.47, 1.37),
        )
    save(name)


specimen(
    "iron-ore",
    (0.115, 0.057, 0.045),
    (0.68, 0.11, 0.032),
    "tablet",
    (15, 10, 9),
    0.27,
    9,
    6,
    6,
    cut=0.23,
    spread=0.41,
)
specimen(
    "nickel-ore",
    (0.078, 0.103, 0.088),
    (0.23, 0.53, 0.21),
    "plate",
    (13, 11, 11),
    -0.23,
    8,
    5.5,
    8,
    cut=-0.21,
    spread=0.78,
)
specimen(
    "chromite-ore",
    (0.065, 0.086, 0.129),
    (0.124, 0.18, 0.247),
    "diamond",
    (14, 9, 10),
    0.19,
    12,
    5,
    7,
    0.81,
    cut=0.14,
    spread=0.6,
)
specimen(
    "cobalt-ore",
    (0.064, 0.075, 0.13),
    (0.04, 0.17, 0.81),
    "cube",
    (12, 10, 9),
    -0.27,
    9,
    5.6,
    7,
    cut=-0.12,
    spread=0.86,
)
specimen(
    "copper-ore",
    (0.038, 0.164, 0.139),
    (0.97, 0.31, 0.08),
    "blade",
    (14, 9, 9),
    0.2,
    13,
    4.8,
    10,
    0.73,
    cut=-0.16,
    spread=1.16,
)
specimen(
    "titanium-ore",
    (0.126, 0.101, 0.146),
    (0.45, 0.48, 0.59),
    "needle",
    (14, 9, 10),
    -0.18,
    15,
    2.1,
    15,
    0.69,
    cut=0.215,
    spread=0.47,
)
specimen(
    "bauxite",
    (0.34, 0.091, 0.041),
    (0.86, 0.33, 0.103),
    "pea",
    (14, 11, 9),
    0.16,
    7,
    4,
    12,
    0.08,
    cut=0.07,
    spread=1,
)
specimen(
    "tungsten-ore",
    (0.094, 0.081, 0.064),
    (0.23, 0.196, 0.154),
    "blade",
    (13, 10, 9),
    -0.26,
    14,
    5.6,
    8,
    0.84,
    cut=-0.22,
    spread=0.36,
)
specimen(
    "silica",
    (0.33, 0.232, 0.16),
    (0.91, 0.83, 0.71),
    "quartz",
    (15, 10, 8),
    0.24,
    14,
    3.4,
    9,
    0.09,
    cut=0.19,
    spread=0.84,
)
specimen(
    "rare-earth-concentrate",
    (0.136, 0.057, 0.095),
    (0.84, 0.23, 0.44),
    "diamond",
    (13, 10, 9),
    -0.22,
    9,
    4.1,
    10,
    cut=-0.15,
    spread=0.74,
)
specimen(
    "carbonaceous-rock",
    (0.025, 0.029, 0.041),
    (0.062, 0.072, 0.093),
    "slate",
    (15, 11, 8),
    0.14,
    7,
    7.4,
    5,
    0.4,
    cut=0.18,
    spread=0.23,
)
specimen(
    "sulfur",
    (0.182, 0.112, 0.024),
    (0.98, 0.69, 0.011),
    "spike",
    (13, 9, 8),
    -0.2,
    12,
    4,
    11,
    0.08,
    cut=-0.12,
    spread=1.1,
)
specimen(
    "chlorine-salts",
    (0.212, 0.255, 0.214),
    (0.69, 0.94, 0.55),
    "cube",
    (14, 11, 8),
    0.21,
    11,
    5,
    10,
    0.06,
    cut=0.18,
    spread=0.44,
)
specimen(
    "uraninite",
    (0.04, 0.057, 0.036),
    (0.24, 0.71, 0.017),
    "plate",
    (13, 11, 10),
    -0.23,
    8,
    4,
    8,
    0.39,
    0.24,
    cut=-0.2,
    spread=0.8,
)
specimen(
    "water-ice",
    (0.19, 0.52, 0.76),
    (0.45, 0.86, 1),
    "quartz",
    (14, 10, 8),
    -0.16,
    18,
    5.5,
    7,
    0.06,
    0.1,
    cut=-0.1,
    spread=0.55,
)
specimen(
    "methane-ice",
    (0.058, 0.163, 0.38),
    (0.11, 0.45, 0.93),
    "tablet",
    (14, 10, 9),
    0.25,
    14,
    7,
    6,
    0.1,
    0.1,
    cut=0.24,
    spread=0.62,
)
specimen(
    "ammonia-ice",
    (0.149, 0.32, 0.31),
    (0.27, 0.96, 0.78),
    "spike",
    (13, 11, 8),
    -0.17,
    16,
    3.4,
    16,
    0.12,
    0.1,
    cut=0.13,
    spread=1.1,
)
specimen(
    "aetherite-crystal",
    (0.038, 0.065, 0.19),
    (0.004, 0.32, 1),
    "spear",
    (12, 9, 6),
    0.24,
    26,
    4.9,
    9,
    0.21,
    0.48,
    cut=0.21,
    spread=1,
)
specimen(
    "void-salt",
    (0.058, 0.032, 0.114),
    (0.24, 0.005, 0.63),
    "cube",
    (12, 10, 7),
    -0.23,
    15,
    7,
    7,
    0.38,
    0.29,
    cut=-0.15,
    spread=0.6,
)
specimen(
    "graviton-shale",
    (0.038, 0.031, 0.079),
    (0.47, 0.09, 0.31),
    "slate",
    (16, 11, 7),
    0.16,
    6,
    10,
    5,
    0.77,
    0.18,
    cut=0.18,
    spread=0.26,
)
specimen(
    "phase-quartz",
    (0.178, 0.05, 0.127),
    (0.89, 0.043, 0.29),
    "quartz",
    (12, 9, 6),
    -0.24,
    22,
    4.8,
    7,
    0.18,
    0.43,
    cut=-0.23,
    spread=0.58,
)

# Field sample cassettes have a sealed barrel, shock hoops, a guarded valve
# and an inspection scale. Tank size and construction follow the contents.
graphite = paint("Graphite", (0.017, 0.024, 0.045), 0.53)
rim = paint("Anodized guard", (0.135, 0.185, 0.255), 0.69)
steel = paint("Steel", (0.43, 0.51, 0.58), 0.78)
ivory = paint("Bone enamel", (0.69, 0.77, 0.84), 0.19)
brass = paint("Brass", (0.77, 0.32, 0.054), 0.76)


def collar(pos, radius, height, coat, n=16, rot=(0, 0, 0)):
    b = min(0.14 * radius, height * 0.23)
    turned(pos, [(0, radius - b), (b, radius), (height - b, radius), (height, radius - b)], [coat] * 5, n, rot)


def tank(name, rgb, r, h, level, frame, shell, rails):
    tint = paint(name + " livery", rgb, 0.24, 0.3)
    sample = paint(name + " reading", rgb, 0.07, 0.14, 0.68)
    top = h + 2
    # Domed shell and threaded stem
    turned(
        (0, 0, 0),
        [(1, 0.88 * r), (3, r), (top, r), (top + 2, 0.9 * r), (top + 4, 0.54 * r), (top + 4.4, 0.4 * r)],
        [graphite, rim, shell, tint, tint, steel, steel],
        20,
    )
    collar((0, 0, 0), r + 1, 2.9, graphite)
    collar((0, 0, 2.1), r + 1.22, 1.45, rim)
    collar((0, 0, 4), r + 0.2, 1.85, tint, 20)
    collar((0, 0, top - 2.8), r + 0.66, 1.2, steel)
    collar((0, 0, top - 1.6), r + 1.1, 2.4, graphite)
    collar((0, 0, top + 4), 3, 2.8, brass, 8)
    collar((0, 0, top + 6.6), 3.62, 1.7, tint, 12)
    collar((0, 0, top + 8), 2.1, 0.56, graphite, 8)
    for i in range(rails):
        a = tau * i / rails
        block((r * cos(a), r * sin(a), h / 2 + 1.5), (1.4, 2.4, h - 2), frame, (0, 0, a))
    if name.endswith("gas") or name == "helium-3":
        # Side tap and needle gauge
        collar((0, 0, top + 5.8), 1.38, r * 0.88, rim, 8, (0, tau / 4, 0))
        collar((r * 0.72, 0, top + 5.8), 1.88, 2, brass, 8, (0, tau / 4, 0))
        collar((0, -1.8, top + 5.4), 2.54, 2.4, rim, 16, (tau / 4, 0, 0))
        collar((0, -4.1, top + 5.4), 2, 0.32, ivory, 16, (tau / 4, 0, 0))
        block((0.42, -4.48, top + 5.8), (0.34, 0.21, 2.2), graphite, (0, 0.8, 0))
    else:
        for side in (-1, 1):
            x = side * (r - 1.05)
            block((x, 0, top + 4.2), (2.3, 3.4, 8), frame)
            block((x, -0.6, top + 7.8), (2.5, 9, 2.3), frame)
            collar((x, 0, top + 8.8), 0.75, 0.32, steel, 6)
        if name == "neutron-dust":
            for i in range(4):
                collar((0, 0, 7 + i * 3.5), r + 0.62, 1.12, tint, 16)
    mid = (h + 5) / 2
    block((0, -r, mid), (5.6, 2.2, h - 7), frame)
    block((0, -r - 1, mid), (4.6, 1, h - 8), graphite)
    gh = h - 10
    block((-0.79, -r - 1.51, mid - (1 - level) * gh / 2), (1.54, 0.35, gh * level), sample)
    for i in range(5):
        block((1.13, -r - 1.51, mid + (i / 4 - 0.5) * gh), (0.71 if i % 2 else 1.18, 0.24, 0.4), ivory)
    for side in [-1, 1]:
        a = 0.75 * side
        block((r * sin(a), -r * cos(a), h - 2), (3.25, 0.55, 1.58), tint, (0, 0, a))
        # Raised grip ribs beneath the safety band.
        for i in range(3):
            block((r * sin(a), -r * cos(a), h - 4 - i * 1.13), (3.12 - i * 0.33, 0.6, 0.52), frame, (0, 0, a))
    save(name)


tank("hydrogen-gas", (0.033, 0.44, 0.77), 8, 30, 0.91, steel, ivory, 4)
tank("helium-3", (0.98, 0.26, 0.018), 9.5, 21, 0.57, ivory, rim, 6)
tank("nitrogen-gas", (0.057, 0.11, 0.57), 9, 26, 0.78, rim, steel, 2)
tank("lithium-brine", (0.91, 0.075, 0.17), 11.5, 22, 0.64, rim, ivory, 6)
tank("crude-hydrocarbons", (0.95, 0.35, 0.01), 13, 20, 0.85, steel, graphite, 4)
tank("acidic-brine", (0.46, 0.86, 0.016), 10, 24, 0.73, graphite, rim, 4)
tank("neutron-dust", (0.57, 0.09, 0.95), 10.8, 23, 0.43, steel, graphite, 6)

# Reef specimens
reef = colors("Reef", (0.044, 0.122, 0.115))
coral = colors("Sunspine", (0.95, 0.06, 0.017), 0.07)
pollen = paint("Golden polyp", (1, 0.49, 0.025), 0.12, 0.43, 0.34)
rng.seed("sunspine-coral")
host((0, 0, 1), (12, 8, 5), reef, coral[0], 0.12)


def branch(pos, tip, radius):
    axis = Vector(tip) - Vector(pos)
    h = axis.length
    turned(
        pos,
        [
            (0, radius),
            (0.32 * h, 0.78 * radius),
            (0.81 * h, 0.53 * radius),
            (0.95 * h, 0.63 * radius),
            (h, 0.39 * radius),
        ],
        [coral[0], coral[0], coral[1], coral[2], pollen, pollen],
        8,
        axis.to_track_quat("Z", "Y").to_euler(),
    )


for x, y, h, dx in [(-6, 0, 19, -5), (-2, 2, 28, -1), (3, 1, 22, 5), (7, -2, 14, 6), (0, -4, 15, -3)]:
    branch((x, y, 2), (x + dx, y, h), 2.9)
    for side in (-1, 1):
        stem = (x + dx * 0.54, y, 1 + h * 0.54)
        end = (stem[0] + side * 4, y + side * 2, stem[2] + 4)
        branch(stem, end, 1.7)
        branch(end, (end[0] + side * 0.6, end[1], end[2] + rng.uniform(2, 6)), 1.23)
        branch(end, (end[0] + side * 2, end[1] - 1, end[2] + 1), 0.88)
save("sunspine-coral")

rng.seed("mycelium-bloom")
cap = colors("Indigo bloom", (0.22, 0.041, 0.59), 0.1)
gill = paint("Luminous gill", (0.019, 0.7, 0.63), 0.03, 0.37, 0.49)
host((0, 0, 0), (13, 10, 6), reef, gill, -0.1)
for x, y, z, r, t in [
    (-2, 1, 19, 9, -0.18),
    (6, 2, 12, 7, 0.46),
    (-7, -2, 10, 5.9, -0.44),
    (1, -5, 9, 4.4, 0.2),
]:
    turned((x, y, 1), [(0, 3), (z * 0.45, 1.21), (z, 2)], [reef[0], reef[2], ivory, gill], 10)
    turned(
        (x, y, z),
        [(-1, 1), (0, r * 0.92), (1, r), (r * 0.44, r * 0.81), (r * 0.65, r * 0.38), (r * 0.69, r * 0.2)],
        [gill, [gill, ivory], gill, cap[0], cap[1], cap[2], gill],
        16,
        (0.24, t, 0),
    )
save("mycelium-bloom")

rng.seed("cryoflora-resin")
leaf = colors("Glacial frond", (0.025, 0.39, 0.34), 0.1)
sap = colors("Resin", (0.03, 0.76, 0.98), 0.12, 0.37)
host((0, 0, 0), (11, 9, 5), reef, leaf[2], 0.21)
for i in range(14):
    a = tau * i / 14
    length = 16 + 5 * (i % 2)
    turned(
        (cos(a) * 3, sin(a) * 3, 1),
        [(0, 1), (length * 0.56, 4), (length * 0.82, 3), (length, 0.1)],
        [leaf[0], leaf[0], [leaf[1], leaf[2]], leaf[1], leaf[2]],
        4,
        (0, 1.03, a),
        0.34,
    )
for x, y, h, r in [(0, 1, 21, 6), (-5, -2, 13, 4), (5, -1, 11, 3.8), (0, -5, 9, 2.9)]:
    turned(
        (x, y, 2),
        [(0, r * 0.53), (0.26 * h, r), (0.48 * h, r * 0.88), (0.81 * h, r * 0.29), (h, r * 0.04)],
        [sap[0], sap[0], sap[1], [sap[1], sap[2], sap[1]], sap[2], sap[2]],
        10,
        (0.11, x * 0.067, 0),
    )
save("cryoflora-resin")

# Wreck salvage. Misaligned torn panels, a broken duct flange and cable tails.
rust = paint("Oxide", (0.43, 0.073, 0.021), 0.43)
block((0, 0, 0), (34, 16, 3), rust, (0, 0.02, 0.34))
block((1, 0, 3), (27, 14, 3), rim, (0.06, 0.14, -0.45))
block((-4, 2, 5), (19, 13, 2), ivory, (0.11, -0.11, 0.27))
for i in range(3):
    block((-9 + 4 * i, -2 + i, 6), (2, 11, 2.5), graphite, (0.1, 0, 0.27))
for i in range(12):
    a = tau * i / 16
    block((5 + 7 * cos(a), 4 + 7 * sin(a), 7 + 3 * sin(a)), (3, 3.1, 4), steel, (0.45, 0, a))
    if i % 2 == 0:
        collar((5 + 7 * cos(a), 4 + 7 * sin(a), 8.8 + 3 * sin(a)), 0.88, 0.79, graphite, 6, (0.45, 0, 0))
for i in range(3):
    pos = Vector((-16, -6 - i, 4 + i * 2))
    collar(pos, 1.28, 16, brass, 10, (0, 1.46, 0.05 * i))
    collar(pos, 0.83, 7, steel, 8, (0, -0.84, 0.15 * i))
block((-5, 6, 10), (18, 5, 3), rust, (0, -0.51, -0.07))
for i in range(3):
    block((-8 + 4 * i, 3.46, 9 + 2 * i), (1.4, 0.5, 2.8), brass, (0, -0.76, -0.07))
save("raw-scrap")
