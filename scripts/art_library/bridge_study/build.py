"""Review-only Aurelian family study. Blender 4.3, from the project root.

blender -b -P scripts/art_library/bridge_study/build.py -- /absolute/render/directory
Omit -- and the directory for just the assembly. No prefab or asset pin is updated.
"""

import math
from math import pi, sin, cos
from pathlib import Path
import sys

import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

root = Path(__file__).resolve().parents[3]
out = root / "assets/art-library/bridge-study/r001"
out.mkdir(exist_ok=True, parents=True)
review = Path(sys.argv[sys.argv.index("--") + 1]) if "--" in sys.argv else None
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def paint(name, rgb, metal=0.27, glow=0, alpha=1):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    shader = m.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Roughness"].default_value = 0.34 if alpha == 1 else 0.14
    shader.inputs["Metallic"].default_value = metal
    if glow:
        shader.inputs["Emission Color"].default_value = (*rgb, 1)
        shader.inputs["Emission Strength"].default_value = glow
    if alpha < 1:
        shader.inputs["Alpha"].default_value = alpha
        m.surface_render_method = "BLENDED"
    return m


yellow = paint("Solar enamel", (1, 0.58, 0.006))
gold = paint("Safety ochre", (0.87, 0.32, 0.013))
warm = paint("Ceramic armour", (0.53, 0.5, 0.485))
pale = paint("Porcelain", (0.78, 0.81, 0.8))
grey = paint("Titanium", (0.28, 0.3, 0.36), 0.46)
metal = paint("Nickel", (0.39, 0.44, 0.52), 0.73)
slate = paint("Deck", (0.135, 0.17, 0.22), 0.35)
navy = paint("Gunmetal", (0.035, 0.046, 0.072), 0.4)
seal = paint("Viton", (0.008, 0.013, 0.024), 0.05)
red = paint("Emergency", (0.75, 0.024, 0.012))
cyan = paint("Holograph", (0.013, 0.63, 0.95), 0.11, 2)
amber = paint("Caution", (1, 0.19, 0.017), 0.12, 2)
white = paint("Deck light", (0.74, 0.88, 1), 0.1, 2)
lime = paint("Clear", (0.07, 0.98, 0.38), 0.12, 1.4)
glass = paint("Laminated canopy", (0.034, 0.28, 0.43), 0.53, 0.05, 0.55)
blue = paint("Silicone", (0.024, 0.29, 0.59))
copper = paint("Fuel hose", (0.82, 0.19, 0.016))
slots = [warm, yellow, gold, navy, metal, seal, cyan, amber, glass]
# Authoring frame follows the fixture XY coordinates in metres, deck at Z=0.
# Keep panels batched by assembly for separate study views and inspection.
groups = {}


def part(mat, verts, faces, edge=0):
    key = (group, edge)
    if key not in groups:
        groups[key] = ([], [], [], [])
    points, polys, mats, indices = groups[key]
    if mat not in mats:
        mats.append(mat)
    off = len(points)
    points.extend(verts)
    polys.extend(tuple(i + off for i in f) for f in faces)
    indices.extend([mats.index(mat)] * len(faces))


def solid(mat, low, high, edge=0.01):
    n = len(low)
    faces = [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, j + n, i + n))
    part(mat, low + high, faces, edge)


def plate(mat, outline, z, h, edge=0.012):
    solid(mat, [(x, y, z) for x, y in outline], [(x, y, z + h) for x, y in outline], edge)


def box(mat, pos, dims, edge=0.01, yaw=0, rot=None):
    axes = rot if rot is not None else Matrix.Rotation(yaw, 3, "Z")
    x, y, z = [d / 2 for d in dims]
    low = [Vector(pos) + axes @ Vector((a, b, -z)) for a, b in [(-x, -y), (x, -y), (x, y), (-x, y)]]
    solid(mat, low, [v + axes @ Vector((0, 0, 2 * z)) for v in low], min(edge, min(dims) * 0.3))


def beam(mat, a, b, width, depth=None, edge=0.008):
    v = Vector(b) - Vector(a)
    box(
        mat,
        (Vector(a) + Vector(b)) * 0.5,
        (width, depth or width, v.length + 0.003),
        edge,
        rot=v.to_track_quat("Z", "Y").to_matrix(),
    )


def rod(mat, a, b, r, n=12):
    v = Vector(b) - Vector(a)
    rot = v.to_track_quat("Z", "Y").to_matrix()
    low = [
        Vector(a) + rot @ Vector((r * cos(i * 2 * pi / n), r * sin(i * 2 * pi / n), 0))
        for i in range(n)
    ]
    solid(mat, low, [p + v for p in low], 0)


def line(mat, path, r):
    for a, b in zip(path, path[1:]):
        v = (Vector(b) - Vector(a)).normalized() * r * 0.32
        rod(mat, Vector(a) - v, Vector(b) + v, r, 8)


def kit(name, point, yaw=0, prop=False, colors=None):
    library = "ship-objects/r001" if prop else "ship-components/r005"
    path = root / "assets/runtime" / library / (name + ".glb")
    bpy.ops.import_scene.gltf(filepath=str(path))
    transform = Matrix.Translation(point) @ Matrix.Rotation(yaw, 4, "Z")
    for obj in list(bpy.context.selected_objects):
        if obj.type != "MESH":
            bpy.data.objects.remove(obj, do_unlink=True)
            continue
        # Use the kit's indexed colour slots. Keep authored scale and axis.
        obj.matrix_world = transform @ obj.matrix_world
        for s in obj.material_slots:
            slot = int(s.material.name[4])
            s.material = (colors or {}).get(slot, slots[slot])
        obj.name = "GEO-" + group + " " + name
        obj["assembly"] = group


def label(body, p, width, mat=pale, yaw=0, wall=False):
    font = bpy.data.curves.new("Stencil", "FONT")
    font.body = body
    font.align_x = font.align_y = "CENTER"
    font.resolution_u = 2
    font.space_character = 1.16
    font.materials.append(mat)
    ob = bpy.data.objects.new("GEO-" + group + " " + body, font)
    scene.collection.objects.link(ob)
    ob.location = p
    ob.rotation_euler = (pi / 2 if wall else 0, 0, yaw)
    bpy.context.view_layer.update()
    x = [v[0] for v in ob.bound_box]
    ob.scale *= width / (max(x) - min(x))
    ob["assembly"] = group


def finalize():
    for (name, edge), (verts, faces, mats, idx) in groups.items():
        data = bpy.data.meshes.new(name)
        data.from_pydata(verts, [], faces)
        for m in mats:
            data.materials.append(m)
        data.polygons.foreach_set("material_index", idx)
        if edge:
            bm = bmesh.new()
            bm.from_mesh(data)
            bmesh.ops.bevel(bm, geom=list(bm.edges), offset=edge, segments=1, affect="EDGES")
            bm.to_mesh(data)
            bm.free()
        data.update()
        obj = bpy.data.objects.new("GEO-" + name, data)
        scene.collection.objects.link(obj)
        obj["assembly"] = name
    bpy.ops.object.select_all(action="DESELECT")
    for ob in scene.objects:
        ob.select_set(ob.type == "FONT")
    bpy.context.view_layer.objects.active = bpy.context.selected_objects[0]
    bpy.ops.object.convert(target="MESH")
    # One mesh per functional assembly, common origin at the aft starboard corner.
    for name in sorted({o["assembly"] for o in scene.objects}):
        bpy.ops.object.select_all(action="DESELECT")
        objs = [o for o in scene.objects if o["assembly"] == name]
        for o in objs:
            o.select_set(True)
        target = objs[0]
        bpy.context.view_layer.objects.active = target
        if len(objs) > 1:
            bpy.ops.object.join()
        target.data.transform(target.matrix_world)
        target.matrix_world = Matrix.Identity(4)
        target.name = "GEO-" + name
        target.data.name = name


group = "Keel"
outline = [(0, 0), (6, 0), (8, 2), (8, 4), (6, 6), (0, 6)]
for z, h, m in [
    (-0.57, 0.15, navy),
    (-0.43, 0.11, yellow),
    (-0.34, 0.135, grey),
    (-0.212, 0.049, seal),
]:
    plate(m, outline, z, h, 0.022)

for x in range(8):
    for y in range(6):
        if x > 5 and (y < x - 6 or y > 11 - x):
            continue
        x0 = x + 0.011
        y0 = y + 0.011
        x1 = x + 0.989
        y1 = y + 0.989
        pts = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        if x > 5 and y == x - 6:
            pts.pop(1)
        if x > 5 and y == 11 - x:
            pts.pop(2)
        # Removable panels leave a shallow channel under the deck between
        # the reactor hardpoint and helm. Surface service covers sit flush.
        if y == 2 and x in (4, 5):
            for bottom, top in ((y0, 2.38), (2.91, y1)):
                box(slate, (x + 0.5, (bottom + top) / 2, -0.046), (0.978, top - bottom, 0.092))
            continue
        if (x, y) in ((3, 2), (3, 3), (4, 3), (6, 2), (6, 3)):
            continue
        plate(slate if x < 6 else grey, pts, -0.08, 0.08)
        if len(pts) == 4:
            for j in (-1, 1):
                box(navy, (x + 0.5 + j * 0.39, y + 0.13, 0.001), (0.082, 0.024, 0.007), 0)


group = "Saddle"
wing = [(0, -2), (2, -2), (4, 0), (0, 0)]
plate(navy, wing, 0.25, 0.82, 0.04)
plate(yellow, wing, 0.35, 0.12, 0.018)
plate(warm, wing, 1.055, 0.14, 0.023)
for x in (0.15, 1.8):
    box(navy, (x, -1, 1.21), (0.16, 2, 0.12))
for y in (-1.89, -1):
    box(grey, (1, y, 1.205), (1.71, 0.1, 0.08))
box(yellow, (1, -1.42, 1.23), (1.05, 0.42, 0.1), 0.03)
box(gold, (1, -1.42, 1.29), (0.76, 0.23, 0.035))
plate(yellow, [(2.09, -1.35), (3.29, -0.15), (2.09, -0.15)], 1.19, 0.062)
for j in range(5):
    box(navy, (2.23 + 0.134 * j, -0.43, 1.26), (0.065, 0.32, 0.018))
kit("rcs.md", (1, -2, 0.69), colors={2: red})
kit("thrust-block.sm", (0, 3, 0.85), -pi / 2, colors={1: red, 2: yellow, 0: grey})
kit("shipyard.equipment.wall-locker", (1, 0.48, 0), prop=True)


def wall(a, b, count, outer=True):
    """Modular 2 m hull panels with recessed access, lamps and split trim."""
    start = Vector((*a, 0))
    v = Vector((*b, 0)) - start
    length = v.length
    yaw = math.atan2(v.y, v.x)
    rot = Matrix.Rotation(yaw, 3, "Z")

    def tile(m, u, d, z, w, t, h, edge=0.012):
        box(m, start + rot @ Vector((u, d, z)), (w, t, h), edge, yaw)

    height = 2.31 if outer else 2.16
    tile(navy, length / 2, 0, height * 0.5, length, 0.138, height)
    for z in (0.12, height - 0.09):
        tile(yellow, length / 2, 0, z, length + 0.04, 0.27, 0.2, 0.018)
    for i in range(count):
        w = length / count
        u = (i + 0.5) * w
        for sign in (-1, 1):
            tile(warm, u, 0.078 * sign, height / 2, w - 0.115, 0.052, height - 0.49)
            tile(grey, u, 0.112 * sign, 0.41, w - 0.16, 0.041, 0.31)
            if w >= 1.25:
                tile(navy, u, 0.118 * sign, 0.88, 0.9, 0.065, 0.76)
                tile(metal, u, 0.158 * sign, 0.89, 0.66, 0.04, 0.54)
                tile(yellow, u, 0.18 * sign, 0.9, 0.48, 0.035, 0.45)
                tile(seal, u, 0.20 * sign, 0.79, 0.24, 0.02, 0.05)
                tile(pale, u, 0.18 * sign, 0.53, 1, 0.21, 0.071)
            tile(navy, u, 0.115 * sign, height - 0.47, min(w * 0.58, 0.67), 0.054, 0.152)
            tile(
                amber if outer else white,
                u,
                0.145 * sign,
                height - 0.47,
                min(w * 0.5, 0.52),
                0.021,
                0.073,
            )
        tile(yellow, i * w, 0, height / 2, 0.119, 0.24, height - 0.14)
    tile(yellow, length, 0, height / 2, 0.119, 0.24, height - 0.14)


group = "Starboard"
wall((0, 0), (6, 0), 3)
wall((0, 4), (0, 0), 2)
group = "Port"
wall((6, 6), (2, 6), 2)
group = "Partitions"
wall((2, 1), (6, 1), 2, False)
wall((2, 1), (2, 3), 1, False)
wall((4, 1), (4, 3), 1, False)
for x in (2.06, 3.94, 5.94):
    box(navy, (x, 4, 1.08), (0.139, 0.18, 2.16))
box(yellow, (4, 4, 2.1), (4.1, 0.24, 0.15))
box(warm, (3, 4, 0.38), (1.8, 0.14, 0.75))
box(yellow, (3, 4, 0.74), (1.88, 0.22, 0.11))
box(glass, (3, 4, 1.4), (1.82, 0.054, 1.24))
for x in (2.53, 3.47):
    box(navy, (x, 4.095, 0.39), (0.72, 0.08, 0.42))
    box(yellow, (x, 4.145, 0.39), (0.61, 0.051, 0.32))
    box(seal, (x, 4.18, 0.39), (0.47, 0.023, 0.16))
for i in range(8):
    box(gold, (4.2 + 0.22 * i, 4, 0.014), (0.1, 0.22, 0.023), 0.004, 0.4)


group = "Bow"
# Three swept surfaces. The upper chine pulls back from the square nose.
sill = [(6, 0, 0.76), (8, 2, 0.76), (8, 4, 0.76), (6, 6, 0.76)]
brow = [(6, 0.13, 2.31), (7.46, 2.08, 1.94), (7.46, 3.92, 1.94), (6, 5.87, 2.31)]
for i in range(3):
    a, b, c, d = map(Vector, (sill[i], sill[i + 1], brow[i + 1], brow[i]))
    u = (b - a).normalized()
    v = Vector((u.y, -u.x, 0))
    yaw = math.atan2(u.y, u.x)
    mid = (a + b) / 2
    w = (b - a).length
    for z, t, h, m in [
        (0.08, 0.31, 0.25, yellow),
        (0.36, 0.23, 0.41, warm),
        (0.6, 0.28, 0.14, navy),
        (0.73, 0.36, 0.15, yellow),
    ]:
        box(m, (mid.x, mid.y, z), (w + 0.1, t, h), 0.021, yaw)
    for j in (-1, 1):
        pos = mid + u * w * 0.248 + v * 0.131
        pos.z = 0.36
        box(grey, pos, (w * 0.445, 0.065, 0.311), 0.016, yaw)
        for k in range(5):
            box(navy, pos + v * 0.039 + u * (k - 2) * 0.089, (0.05, 0.03, 0.191), 0.005, yaw + 0.05)
    quad = [a, b, c, d]
    # Small pane offsets make each face a solid even along angled joins.
    solid(glass, [p - v * 0.025 for p in quad], [p + v * 0.025 for p in quad], 0)
    beam(navy, a, b, 0.102, 0.12)
    beam(navy, d, c, 0.225, 0.188)
    beam(yellow, d + Vector((0, 0, 0.102)), c + Vector((0, 0, 0.102)), 0.255, 0.10)
    beam(metal, a.lerp(b, 0.5), d.lerp(c, 0.5), 0.061, 0.084)
    beam(white, d.lerp(c, 0.2) - Vector((0, 0, 0.102)), d.lerp(c, 0.8) - Vector((0, 0, 0.102)), 0.035)
    # Inboard sun visor skims the instrument panel.
    inward = Vector((-0.22, 0, 0)) if i == 1 else -v * 0.25
    lip = [d, c, c + inward, d + inward]
    solid(navy, lip, [p + Vector((0, 0, 0.07)) for p in lip], 0.006)
for a, b in zip(sill, brow):
    beam(navy, a, b, 0.191, 0.192)
    beam(yellow, a, b, 0.123, 0.214)
    box(yellow, (a[0], a[1], 0.35), (0.235, 0.244, 0.81), 0.025)
for y in (2.15, 3.85):
    box(navy, (8.15, y, 0.43), (0.12, 0.36, 0.32), 0.032)
    box(white, (8.22, y, 0.455), (0.027, 0.25, 0.115))
box(yellow, (8.12, 3, 0.375), (0.071, 0.92, 0.32))
label("AU  01", (8.158, 3, 0.375), 0.72, navy, pi / 2, True)


group = "Helm"
plate(
    navy, [(6.03, 2.16), (7.59, 2.16), (7.8, 2.42), (7.8, 3.58), (7.59, 3.84), (6.03, 3.84)], 0, 0.065
)
for y in (2.54, 3.46):
    box(metal, (6.89, y, 0.076), (1.55, 0.087, 0.045))
    box(yellow, (6.9, y, 0.101), (0.91, 0.045, 0.02))
kit("shipyard.equipment.pilot-seat", (6.67, 3, 0.065), -pi / 2, True, {0: navy, 1: yellow, 2: gold})
kit("shipyard.equipment.command-console", (7.5, 3, 0.065), pi / 2, True, {1: navy})
# Padded head rest, twin seat rails and colour-coded arm controls.
box(navy, (6.39, 3, 1.26), (0.164, 0.51, 0.295), 0.051)
box(yellow, (6.305, 3, 1.26), (0.046, 0.46, 0.162))
for s in (-1, 1):
    y = 3 + s * 0.345
    beam(grey, (6.48, y, 0.28), (6.39, y, 1.21), 0.085)
    box(grey, (6.73, y, 0.55), (0.47, 0.123, 0.29), 0.027)
    box(navy, (6.78, y, 0.72), (0.42, 0.15, 0.093), 0.02)
    beam(seal, (6.89, y, 0.74), (6.84, y, 0.92), 0.054)
    box(red if s == 1 else cyan, (6.84, y, 0.928), (0.065, 0.072, 0.06))
    # Cheek consoles follow both angled walls.
    yaw = -s * 0.65
    origin = Vector((6.92, 3 + s * 1.32, 0))

    def key(m, p, dims, edge=0.01):
        box(m, origin + Matrix.Rotation(yaw, 3, "Z") @ Vector(p), dims, edge, yaw)

    key(navy, (0, 0, 0.334), (0.53, 0.837, 0.638), 0.036)
    key(yellow, (0, 0, 0.645), (0.588, 0.92, 0.12), 0.021)
    key(seal, (0, 0, 0.72), (0.57, 0.87, 0.086))
    key(blue, (0.085, 0, 0.77), (0.238, 0.69, 0.035))
    for j in range(7):
        key(cyan if j % 3 else amber, (-0.14, (j - 3) * 0.101, 0.779), (0.089, 0.05, 0.033))
    for j in range(4):
        key(cyan, (0.09, (j - 1.5) * 0.142, 0.79), (0.134, 0.018, 0.012))
    line(
        copper,
        [(6.36, y, 0.21), (6.19, y, 0.25), (6.19, 3 + s * 0.65, 0.091), (6.62, 3 + s * 1.13, 0.094)],
        0.032,
    )
for i in range(3):
    angle = (i - 1) * 0.33
    pos = Vector((7.37 - 0.079 * abs(i - 1), 3 + (i - 1) * 0.445, 1.125))
    rot = Euler((0, 0.34, angle)).to_matrix()
    box(navy, pos, (0.113, 0.44, 0.299), 0.016, rot=rot)
    box(blue, pos + rot @ Vector((-0.06, 0, 0)), (0.017, 0.37, 0.239), 0.004, rot=rot)
    for j in range(5):
        bar = [0.235, 0.201, 0.115, 0.235, 0.089][(j + i * 2) % 5]
        box(
            cyan if j < 4 else amber,
            pos + rot @ Vector((-0.074, 0.03 * sin(j), 0.083 - j * 0.041)),
            (0.01, bar, 0.014),
            0,
            rot=rot,
        )


group = "Airlock shell"
wall((0, 6), (0, 4), 1)
wall((2, 4), (2, 6), 1, False)
kit("airlock.exterior.md", (1, 6, 1.15625), pi, colors={1: yellow})
kit("airlock.interior.sm", (1, 4, 1.15625), colors={1: gold})
# Outer docking collar, stepped octagonal gasket, latch dogs and cycle indicators.
for k, (r, y, m, th) in enumerate(
    [(0.92, 6.385, navy, 0.18), (0.89, 6.50, yellow, 0.121), (0.79, 6.53, metal, 0.055)]
):
    ring = [
        (1 + u * r, y, 1.156 + v * (r + 0.133))
        for u, v in [
            (-0.66, -1),
            (0.66, -1),
            (1, -0.66),
            (1, 0.66),
            (0.66, 1),
            (-0.66, 1),
            (-1, 0.66),
            (-1, -0.66),
        ]
    ]
    for a, b in zip(ring, ring[1:] + ring[:1]):
        beam(m, a, b, th, th, 0.015)
for x in (0.09, 1.91):
    for z in (0.65, 1.66):
        box(navy, (x, 6.57, z), (0.205, 0.199, 0.272), 0.033)
        box(pale, (x, 6.68, z), (0.11, 0.04, 0.172))
        rod(metal, (x, 6.65, z), (x, 6.715, z), 0.047, 8)
    box(red, (x, 6.575, 1.15), (0.108, 0.082, 0.465))
    box(amber, (x, 6.622, 1.15), (0.057, 0.018, 0.34))
box(navy, (1, 6.57, 2.177), (1.15, 0.12, 0.256))
label("AIRLOCK", (1, 6.636, 2.177), 0.91, pale, pi, True)
box(navy, (1, 6.37, 0.014), (1.54, 0.71, 0.107))
for i in range(10):
    box(yellow, (0.4 + i * 0.134, 6.63, 0.075), (0.079, 0.154, 0.031), 0.003, 0.34)


group = "Airlock chamber"
box(metal, (1, 5, 0.02), (1.78, 1.92, 0.055))
box(seal, (1, 5, 0.056), (1.32, 1.46, 0.027))
for i in range(13):
    box(grey, (1, 4.34 + 0.11 * i, 0.079), (1.31, 0.067, 0.041), 0.005)
for x in (0.26, 1.74):
    box(yellow, (x, 5, 0.089), (0.125, 1.6, 0.07))
    line(yellow, [(x, 4.39, 0.45), (x, 4.39, 1.31), (x, 5.6, 1.31), (x, 5.6, 0.45)], 0.035)
    for y in (4.39, 5.6):
        box(navy, (x, y, 0.24), (0.12, 0.11, 0.48))
        box(cyan, (x, y, 0.49), (0.12, 0.12, 0.061))
for y, s in ((4, 1), (6, -1)):
    box(navy, (1, y + 0.08 * s, 2.19), (1.9, 0.23, 0.21))
    box(lime if s == 1 else amber, (1, y + 0.21 * s, 2.19), (0.71, 0.038, 0.065))
    box(navy, (1.66, y + 0.112 * s, 1.2), (0.25, 0.23, 0.449))
    rod(cyan, (1.66, y + 0.23 * s, 1.2), (1.66, y + 0.26 * s, 1.2), 0.082)
for y in (4.7, 5.28):
    rod(pale, (0.22, y, 0.24), (0.22, y, 1.09), 0.108)
    rod(blue, (0.22, y, 0.78), (0.22, y, 0.913), 0.111)


group = "Machinery"
kit("reactor.sm", (3, 2, 0), colors={0: grey, 1: yellow, 2: gold, 7: cyan})
for x in (4.5, 5.5):
    kit("fuel-tank.sm", (x, 1.61, 0), colors={1: gold, 2: red})
    rod(metal, (x, 1.61, 1.024), (x, 1.61, 1.17), 0.103)
    rod(navy, (x, 2.12, -0.03), (x, 2.12, 0.09), 0.091)
    line(copper, [(x, 1.61, 1.17), (x, 1.96, 1.17), (x, 2.12, 0.99), (x, 2.12, 0.045)], 0.059)
for y in (1.56, 2.38):
    rod(navy, (3, y, 1.52), (3, y, 1.84), 0.16)
    rod(cyan, (3, y, 1.811), (3, y, 1.85), 0.115)
for x, name in [(3, "A   /   CORE"), (5, "B   /   FUEL")]:
    label(name, (x, 3.46, 0.009), 1.13, pale, pi)


group = "Raceways"
# Removable covers over the bends, with the two straight sections open
# below flush steel crossbars for inspection.
for x, y in ((3, 2), (3, 3), (4, 3), (6, 2), (6, 3)):
    box(slate, (x + 0.5, y + 0.5, -0.022), (0.978, 0.978, 0.044))
for i, (m, r) in enumerate([(copper, 0.047), (blue, 0.044), (yellow, 0.035), (cyan, 0.025)]):
    y = 2.48 + i * 0.112
    line(
        m,
        [
            (3.6, 2.36, -0.087),
            (3.83, 2.36, -0.087),
            (3.83, y + 0.74, -0.091),
            (4.16, y + 0.74, -0.093),
            (4.42, y, -0.093),
            (5.75, y, -0.093),
            (6.17, 3 + (i - 1.5) * 0.083, -0.088),
            (6.47, 3 + (i - 1.5) * 0.083, -0.088),
        ],
        r,
    )
    if i < 2:
        line(m, [(4.5 + i, 2.12, -0.012), (4.5 + i, 2.12, -0.092), (4.5 + i, y, -0.092)], r)
for x in (4.1, 4.38, 4.79, 5.22, 5.63, 5.93):
    box(metal, (x, 2.65, -0.011), (0.071, 0.564, 0.028), 0.004)
for y in (2.37, 2.92):
    box(navy, (5, y, -0.03), (1.98, 0.041, 0.061))
# Flush gland plates show the service drops at either end.
for x, y in ((3.82, 2.5), (6.14, 3)):
    box(navy, (x, y, 0.012), (0.234, 0.507, 0.022))
    for i, m in enumerate((copper, blue, yellow, cyan)):
        box(m, (x, y - 0.15 + i * 0.1, 0.026), (0.154, 0.042, 0.021))

group = "Airlock shell"
# Locking strip and recessed maintenance panels in the two plug-door leaves.
for y, sign in ((6.388, 1), (3.746, -1), (4.004, 1)):
    box(seal, (1, y, 1.108), (0.056, 0.045, 1.95))
    for s in (-1, 1):
        x = 1 + s * 0.333
        box(grey, (x, y, 0.57), (0.498, 0.066, 0.489), 0.026)
        box(warm, (x, y + sign * 0.041, 0.57), (0.431, 0.049, 0.41), 0.018)
        for k in range(4):
            box(navy, (x, y + sign * 0.068, 0.463 + 0.061 * k), (0.236, 0.018, 0.032))
        box(navy, (x, y, 1.27), (0.492, 0.056, 0.328), 0.032)
        box(metal, (x, y + sign * 0.041, 1.27), (0.433, 0.039, 0.261), 0.018)
        box(blue, (x, y + sign * 0.068, 1.27), (0.369, 0.029, 0.198), 0.015)
        box(white, (x, y + sign * 0.088, 1.332), (0.228, 0.018, 0.019))
        box(seal, (1 + s * 0.059, y + sign * 0.03, 1.11), (0.048, 0.054, 0.56))
    for z in (0.39, 1.6, 1.89):
        box(navy, (1, y + sign * 0.043, z), (0.163, 0.061, 0.10))
        box(yellow, (1, y + sign * 0.084, z), (0.112, 0.036, 0.057))
group = "Bow"
for x, y, z in brow:
    box(yellow, (x, y, z + 0.08), (0.246, 0.239, 0.126), 0.023)
for x, y in ((0, 0), (2, 1), (4, 1), (6, 1), (0, 4), (2, 4), (2, 6), (0, 6)):
    group = "Partitions" if y == 1 else "Starboard" if y == 0 else "Airlock shell"
    box(yellow, (x, y, 2.205 if y == 1 else 2.339), (0.228, 0.22, 0.085), 0.013)
group = "Helm"
for y in (2.83, 3.17):
    box(grey, (6.274, y, 1.04), (0.056, 0.074, 0.582))
box(navy, (6.262, 3, 0.987), (0.08, 0.324, 0.314))
for z in (0.94, 1, 1.06):
    box(metal, (6.215, 3, z), (0.02, 0.219, 0.032))
for y in (2.37, 3.63):
    box(navy, (7.392, y, 0.985), (0.178, 0.152, 0.056))
    for j in range(3):
        box(lime if j == 2 else cyan, (7.39, y + 0.041 * (j - 1), 1.017), (0.114, 0.022, 0.012))


finalize()
bpy.ops.export_scene.gltf(
    filepath=str(out / "aurelian.glb"),
    export_format="GLB",
    export_apply=True,
    export_animations=False,
    export_yup=True,
)


def review_scene():
    review.mkdir(parents=True, exist_ok=True)
    scene.world = bpy.data.worlds.new("Twilight")
    scene.world.use_nodes = True
    nodes = scene.world.node_tree.nodes
    links = scene.world.node_tree.links
    sky = nodes.get("Background")
    sky.inputs["Strength"].default_value = 0.62
    coords = nodes.new("ShaderNodeTexCoord")
    field = nodes.new("ShaderNodeTexNoise")
    field.inputs["Scale"].default_value = 2.6
    field.inputs["Detail"].default_value = 3.2
    links.new(coords.outputs["Window"], field.inputs["Vector"])
    nebula = nodes.new("ShaderNodeValToRGB")
    nebula.color_ramp.elements[0].color = (0.003, 0.006, 0.024, 1)
    nebula.color_ramp.elements[1].color = (0.119, 0.029, 0.249, 1)
    nebula.color_ramp.elements.new(0.5).color = (0.022, 0.021, 0.087, 1)
    links.new(field.outputs["Fac"], nebula.inputs["Fac"])
    stars = nodes.new("ShaderNodeTexVoronoi")
    stars.inputs["Scale"].default_value = 43
    links.new(coords.outputs["Window"], stars.inputs["Vector"])
    falloff = nodes.new("ShaderNodeValToRGB")
    falloff.color_ramp.elements[0].color = (0.63, 0.61, 0.88, 1)
    falloff.color_ramp.elements[1].color = (0, 0, 0, 1)
    falloff.color_ramp.elements[1].position = 0.035
    links.new(stars.outputs["Distance"], falloff.inputs["Fac"])
    combine = nodes.new("ShaderNodeMixRGB")
    combine.blend_type = "ADD"
    combine.inputs[0].default_value = 0.6
    links.new(nebula.outputs["Color"], combine.inputs[1])
    links.new(falloff.outputs["Color"], combine.inputs[2])
    links.new(combine.outputs["Color"], sky.inputs["Color"])
    scene.render.engine = "CYCLES"
    scene.world.cycles.sampling_method = "NONE"
    scene.cycles.samples = 56
    scene.cycles.sample_clamp_indirect = 0.85
    scene.cycles.adaptive_threshold = 0.055
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 2
    scene.render.resolution_x = 1760
    scene.render.resolution_y = 1320
    scene.render.resolution_percentage = 80
    scene.view_settings.look = "AgX - Medium High Contrast"

    def light(pos, aim, size, color, energy):
        bpy.ops.object.light_add(type="AREA", location=pos)
        obj = bpy.context.object
        obj.data.size = size
        obj.data.energy = energy
        obj.data.color = color
        obj.rotation_euler = (Vector(aim) - obj.location).to_track_quat("-Z", "Y").to_euler()

    light((8, 6, 11), (4, 3, 0), 8, (1, 0.92, 0.81), 1680)
    light((0, -5, 6), (4, 3, 0.8), 5, (0.55, 0.68, 1), 1230)
    light((-5, 6, 5), (4, 3, 0.6), 6, (0.9, 0.72, 1), 1280)
    light((5, 11, 4), (3, 3, 1), 5, (0.68, 0.8, 1), 590)
    light((6.2, 3, 2.15), (7, 3, 0.2), 1, (0.28, 0.72, 1), 18)
    light((1, 5, 2.35), (1, 5, 0.1), 1, (0.43, 0.84, 1), 23)
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    scene.camera = cam
    cam.data.type = "ORTHO"

    def shot(stem, aim, direction, span, hide=()):
        cam.location = Vector(aim) + Vector(direction) * 2
        cam.rotation_euler = (-Vector(direction)).to_track_quat("-Z", "Y").to_euler()
        cam.data.ortho_scale = span
        for obj in scene.objects:
            obj.hide_render = obj.get("assembly") in hide
        scene.render.filepath = str(review / (stem + ".png"))
        bpy.ops.render.render(write_still=True)

    shot("overview", (3.15, 2.39, 0.97), (7, 10, 12.7), 13.42)
    scene.render.resolution_percentage = 68
    scene.cycles.samples = 44
    shot("helm", (6.89, 3, 0.91), (-7, 2, 7), 5.52, ("Partitions", "Machinery"))
    shot("airlock", (1, 5.26, 1.09), (3.6, 10, 8), 5.78)
    shot("deck", (2.81, 1.86, 0.9), (0.025, 1, 19), 13.9)
    bpy.ops.wm.save_as_mainfile(filepath=str(review / "aurelian.blend"))


if review:
    review_scene()
