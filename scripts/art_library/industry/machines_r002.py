"""Draft industrial plant. From the repository root run
blender -b --factory-startup -P scripts/art_library/industry/machines_r002.py
Add -- /path/to/thumbs to review the exported GLBs in Cycles.
"""

import itertools
import sys
from math import cos, pi, sin
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Vector

out = Path.cwd() / "assets/art-library/industry/r002"
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)


def enamel(name, rgb, metal=0.35, glow=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    s = m.node_tree.nodes.get("Principled BSDF")
    s.inputs["Base Color"].default_value = (*rgb, 1)
    s.inputs["Metallic"].default_value = metal
    s.inputs["Roughness"].default_value = 0.34
    if glow:
        s.inputs["Emission Color"].default_value = (*rgb, 1)
        s.inputs["Emission Strength"].default_value = glow
    return m


ink = enamel("Carbon", (0.011, 0.018, 0.028))
slate = enamel("Gunmetal", (0.055, 0.095, 0.15))
blue = enamel("Indigo", (0.026, 0.12, 0.42))
ivory = enamel("Porcelain", (0.78, 0.83, 0.86))
iron = enamel("Brushed steel", (0.34, 0.45, 0.55), 0.72)
amber = enamel("Hazard", (0.99, 0.34, 0.018))
red = enamel("Oxide", (0.65, 0.058, 0.012))
teal = enamel("Marine", (0.01, 0.32, 0.31))
copper = enamel("Copper", (0.75, 0.27, 0.105), 0.69)
ice = enamel("Output", (0.03, 0.75, 1), 0.1, 1.6)
heat = enamel("Plasma", (1, 0.18, 0.015), 0.1, 2.8)
bio = enamel("Culture", (0.14, 0.88, 0.31), 0.1, 0.58)
sides = (-1, 1)
ax = (0, pi / 2, 0)
ay = (pi / 2, 0, 0)
batches = {}


# Ring lofts keep the sides of tanks, shafts and tool tips continuous.
# Use local bevels so a tiny fastener cannot clamp the chassis chamfer.
def loft(pos, rings, mat, rot=(0, 0, 0), edge=0):
    mesh = batches.get(mat)
    if mesh is None:
        mesh = batches[mat] = bmesh.new()
    origin = Vector(pos)
    rotation = Euler(rot).to_matrix() if isinstance(rot, tuple) else rot
    loops = []
    for ring in rings:
        loops.append(
            [mesh.verts.new(origin + rotation @ Vector(point)) for point in ring]
        )
    mesh.faces.new(loops[0][::-1])
    mesh.faces.new(loops[-1])
    for a, b in itertools.pairwise(loops):
        for i in range(len(a)):
            mesh.faces.new((a[i - 1], a[i], b[i], b[i - 1]))
    if edge:
        verts = [v for ring in loops for v in ring]
        edges = dict.fromkeys(e for v in verts for e in v.link_edges)
        bmesh.ops.bevel(
            mesh, geom=verts + list(edges), offset=edge, segments=1, affect="EDGES"
        )


def box(x, y, z, w, d, h, m, rot=(0, 0, 0), edge=0.022):
    loft(
        (x, y, z),
        [
            [
                (a * w / 2, b * d / 2, k * h / 2)
                for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))
            ]
            for k in sides
        ],
        m,
        rot,
        min(edge, min(w, d, h) * 0.18),
    )


def lathe(x, y, z, profile, m, rot=(0, 0, 0), n=16):
    angles = [i * 2 * pi / n for i in range(n)]
    loft(
        (x, y, z),
        [[(r * cos(a), r * sin(a), h) for a in angles] for h, r in profile],
        m,
        rot,
    )


def drum(x, y, z, r, h, m, rot=(0, 0, 0), n=16):
    lathe(x, y, z, [(-h / 2, r), (h / 2, r)], m, rot, n)


def link(a, b, r, m, rect=False):
    delta = Vector(b) - Vector(a)
    mid = Vector(a) + delta / 2
    rot = delta.to_track_quat("Z", "Y").to_matrix()
    if rect:
        box(*mid, 2 * r, 2 * r, delta.length, m, rot)
    else:
        drum(*mid, r, delta.length, m, rot, 10)


def pipe(points, r, m):
    for a, b in itertools.pairwise(points):
        link(a, b, r, m)
    for p in points[1:-1]:
        lathe(*p, [(-r, 0.58 * r), (0, 1.13 * r), (r, 0.58 * r)], m, n=10)


def socket(name, x, y, z):
    node = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(node)
    node.location = (x, y, z)


def belt(x, side):
    mat = ice if side > 0 else amber
    socket("solid_out" if side > 0 else "solid_in", x, 0, 0.56)
    x -= side * 0.29
    box(x, 0, 0.36, 0.56, 0.64, 0.21, slate)
    box(x, 0, 0.505, 0.58, 0.60, 0.11, ink)
    for s in sides:
        box(x, s * 0.33, 0.526, 0.58, 0.08, 0.145, iron)
        box(x, s * 0.33, 0.604, 0.36, 0.056, 0.021, mat)
        box(x, s * 0.08, 0.567, 0.25, 0.048, 0.017, mat, (0, 0, -s * 0.68))
        for dx in (-0.21, 0.21):
            drum(x + dx, s * 0.37, 0.523, 0.049, 0.035, ink, ay, 10)
    for dx in (-0.21, 0.215):
        box(x + dx, 0, 0.565, 0.032, 0.58, 0.018, iron)


def deck_socket(name, x, y, band):
    socket(name, x, y, 0)
    drum(x, y, 0.026, 0.125, 0.041, iron, n=10)
    drum(x, y, 0.014, 0.091, 0.024, band, n=10)
    drum(x, y, 0.008, 0.056, 0.016, ink, n=10)


def chassis(w, d, accent, fluid="", intake=True, fuel=False):
    """Centred footprint in metres, z up, operator at -Y. Rear manifold
    letters i and o denote a fluid inlet and outlet respectively.
    """
    box(0, 0, 0.135, w - 0.14, d - 0.13, 0.22, ink, edge=0.05)
    box(0, 0, 0.252, w - 0.21, d - 0.24, 0.112, slate)
    for s in sides:
        for t in sides:
            x, y = s * (w / 2 - 0.25), t * (d / 2 - 0.25)
            box(x, y, 0.182, 0.38, 0.38, 0.364, accent, edge=0.07)
            drum(x, y, 0.368, 0.073, 0.035, ink, n=8)
            drum(x, y, 0.39, 0.044, 0.023, iron, n=6)
            if w >= 3:
                # Lift points beside the four adjustable feet.
                u = x - 0.346 * s
                box(u, y, 0.313, 0.262, 0.186, 0.029, ink)
                for i in (-1, 0, 1):
                    box(
                        u + i * 0.073,
                        y,
                        0.332,
                        0.035,
                        0.175,
                        0.021,
                        amber,
                        (0, 0, 0.33),
                    )
        if s > 0 or intake:
            belt(s * w / 2, s)
        if ("i" if s < 0 else "o") in fluid:
            x = s * 0.34
            socket("fluid_in" if s < 0 else "fluid_out", x, d / 2, 0.41)
            drum(x, d / 4, 0.41, 0.112, d / 2 - 0.06, iron, ay)
            for y, r, h, m in [
                (d / 2 - 0.18, 0.142, 0.15, slate),
                (d / 2 - 0.072, 0.155, 0.095, ice if s > 0 else amber),
                (d / 2 - 0.022, 0.105, 0.044, ink),
            ]:
                drum(x, y, 0.41, r, h, m, ay, 12)
        box(0, s * (d / 2 - 0.103), 0.162, w - 0.96, 0.073, 0.121, iron)
        for i in range(5):
            box(
                (i - 2) * 0.086,
                s * (d / 2 - 0.058),
                0.162,
                0.051,
                0.025,
                0.104,
                ink,
                (0, 0.32, 0),
            )
    socket("power", 0, 0, 0)
    drum(0, 0, 0.03, 0.21, 0.044, copper, n=8)
    drum(0, 0, 0.013, 0.149, 0.018, ink, n=8)
    for x in (-0.08, 0, 0.08):
        box(x, 0, 0.011, 0.045, 0.11, 0.022, amber, edge=0)
    deck_socket("coolant_in", -0.36, 0, blue)
    deck_socket("coolant_out", 0.36, 0, teal)
    if fuel:
        deck_socket("fuel_in", 0, 0.4, amber)


def badge(x, y, z, accent=blue):
    box(x, y, z, 0.455, 0.138, 0.28, accent)
    box(x, y - 0.074, z, 0.38, 0.045, 0.218, ink)
    for i in range(4):
        box(
            x - 0.127 + i * 0.055,
            y - 0.10,
            z - 0.045 + i * 0.013,
            0.03,
            0.012,
            0.061 + i * 0.026,
            ice,
        )
    drum(x + 0.11, y - 0.113, z, 0.046, 0.047, amber, ay, 10)


def save(name):
    for m, bm in batches.items():
        bm.normal_update()
        data = bpy.data.meshes.new(name + " " + m.name)
        bm.to_mesh(data)
        bm.free()
        data.materials.append(m)
        obj = bpy.data.objects.new("GEO-" + name + "-" + m.name, data)
        bpy.context.collection.objects.link(obj)
    batches.clear()
    bpy.ops.export_scene.gltf(
        filepath=str(out / (name + ".glb")),
        export_format="GLB",
        export_animations=False,
        export_texcoords=False,
    )
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()


def extractor():
    chassis(3, 2, amber, "o", False)
    # Two guide rails lift a continuous flight auger over the bore.
    x = -0.39
    drum(x, 0, 0.36, 0.56, 0.11, iron)
    drum(x, 0, 0.421, 0.49, 0.025, ink)
    for s in sides:
        box(x, s * 0.62, 1.13, 0.32, 0.24, 1.66, slate)
        drum(x + 0.14, s * 0.62, 1.13, 0.063, 1.71, iron)
        box(x, s * 0.62, 1.64, 0.45, 0.31, 0.34, amber)
        link((x, s * 0.62, 1.29), (0.6, s * 0.62, 0.31), 0.083, amber, True)
        box(0.58, s * 0.62, 0.388, 0.4, 0.27, 0.18, ink)
    drum(x, 0, 1, 0.136, 1.28, iron)
    for i in range(35):
        a = i * 0.49
        box(
            x + 0.22 * cos(a),
            0.22 * sin(a),
            0.475 + i * 0.029,
            0.24,
            0.137,
            0.05,
            copper,
            (0.25, 0, a),
        )
    box(x, 0, 1.67, 0.79, 1.42, 0.22, amber)
    for i in range(4):
        box(x + (i - 1.5) * 0.065, -0.785, 1.632, 0.037, 0.03, 0.195, ink, (0, 0.31, 0))
    drum(x, 0, 1.77, 0.355, 0.39, slate)
    drum(x, 0, 1.975, 0.33, 0.07, ivory)
    drum(x, 0, 2.019, 0.225, 0.034, ink)
    for i in range(7):
        a = i * 2 * pi / 7
        box(
            x + 0.115 * cos(a),
            0.115 * sin(a),
            2.04,
            0.18,
            0.05,
            0.03,
            iron,
            (0, 0, a + 0.36),
        )
    box(0.66, 0, 0.591, 0.61, 0.86, 0.61, blue)
    box(0.964, 0, 0.697, 0.042, 0.589, 0.264, ink)
    for i in range(4):
        box(0.502 + i * 0.101, 0, 0.909, 0.062, 0.52, 0.049, iron)
    badge(0.657, -0.47, 0.626)
    save("extractor")


def smelter():
    chassis(3, 2, red, fuel=True)
    lathe(
        0,
        0,
        0.289,
        [(0, 0.7), (0.26, 0.69), (0.66, 0.59), (1, 0.64), (1.36, 0.45)],
        ink,
        n=12,
    )
    for z, r, h, m in [
        (0.59, 0.709, 0.125, red),
        (0.765, 0.673, 0.17, heat),
        (0.991, 0.69, 0.25, slate),
        (1.167, 0.66, 0.093, copper),
        (1.553, 0.555, 0.134, amber),
        (1.683, 0.45, 0.154, ink),
        (1.762, 0.34, 0.025, heat),
    ]:
        drum(0, 0, z, r, h, m, n=12)
    for i in range(12):
        a = i * pi / 6 + pi / 12
        box(0.647 * cos(a), 0.647 * sin(a), 0.888, 0.147, 0.147, 0.62, iron, (0, 0, a))
        box(
            0.536 * cos(a),
            0.536 * sin(a),
            1.309,
            0.13,
            0.231,
            0.405,
            red,
            (0, -0.356, a),
        )
    for s in sides:
        box(s * 0.744, 0, 0.631, 0.439, 0.825, 0.62, slate)
        box(s * 0.971, 0, 0.708, 0.052, 0.585, 0.29, heat)
        box(s * 0.99, 0, 0.683, 0.036, 0.544, 0.236, ink)
        for y in (-0.286, 0, 0.286):
            box(s * 0.757, y, 0.968, 0.287, 0.092, 0.089, amber)
        pipe(
            [
                (s * 0.737, 0.316, 0.888),
                (s * 0.737, 0.55, 1.351),
                (s * 0.34, 0.31, 1.584),
            ],
            0.076,
            copper,
        )
    save("smelter")


def review(name, directory):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(out / (name + ".glb")))
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new("Studio")
    scene.world.color = (0.065, 0.085, 0.15)
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 112
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 420
    scene.render.resolution_y = 320
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    # Bound the actual silhouette in screen space, including projecting ports.
    direction = Vector((5, -10, 7)).normalized()
    q = (-direction).to_track_quat("-Z", "Y")
    vertices = [
        q.inverted() @ (obj.matrix_world @ v.co)
        for obj in scene.objects
        if obj.type == "MESH"
        for v in obj.data.vertices
    ]
    low = Vector(map(min, zip(*vertices)))
    high = Vector(map(max, zip(*vertices)))
    centre = q @ ((low + high) * 0.5)
    radius = max(high.x - low.x, (high.y - low.y) * 420 / 320) * 0.53
    bpy.ops.object.camera_add(location=centre + direction * 12)
    scene.camera = bpy.context.object
    scene.camera.rotation_euler = q.to_euler()
    scene.camera.data.type = "ORTHO"
    scene.camera.data.ortho_scale = radius * 2
    for offset, tint, energy in [
        ((2, -3, 4), (1, 0.94, 0.85), 452),
        ((-2, 1, 1), (0.35, 0.61, 1), 255),
        ((0, -2, 0), (0.46, 0.65, 1), 54),
    ]:
        bpy.ops.object.light_add(type="AREA", location=centre + Vector(offset) * radius)
        o = bpy.context.object
        o.rotation_euler = (centre - o.location).to_track_quat("-Z", "Y").to_euler()
        o.data.energy = energy * radius**2
        o.data.color = tint
        o.data.size = 2.5 * radius
    scene.render.filepath = str(directory / (name + ".png"))
    bpy.ops.render.render(write_still=True)


def vessel(x, y, r, h, skin, band):
    lathe(
        x,
        y,
        0.30,
        [(0, r * 0.78), (0.16, r), (h - 0.16, r), (h - 0.045, r * 0.84), (h, r * 0.48)],
        skin,
        n=20,
    )
    for z in (0.5, h + 0.106):
        drum(x, y, z, r + 0.026, 0.113, band, n=20)
    drum(x, y, h + 0.35, r * 0.41, 0.11, iron, n=10)
    drum(x, y, h + 0.42, r * 0.3, 0.042, ink, n=10)


def chemical_refinery():
    chassis(3, 2, teal, "io", fuel=True)
    # Evaporator, fractional column, condenser and overhead vapour return.
    for x, y, r, h, c in [
        (-0.595, 0, 0.351, 1.34, ivory),
        (0.06, 0.255, 0.34, 1.93, iron),
        (0.676, 0.046, 0.266, 0.926, ivory),
    ]:
        vessel(x, y, r, h, c, teal)
        box(x, y - r, 0.34 + h / 2, 0.117, 0.08, h - 0.45, ink)
        box(x, y - r - 0.044, 0.34 + h / 2, 0.055, 0.018, h - 0.516, ice)
    for i in range(5):
        drum(0.06, 0.255, 0.862 + 0.211 * i, 0.361, 0.051, iron, n=20)
    drum(0.06, 0.255, 2.392, 0.077, 0.258, iron)
    for x, y, h in [(-0.595, 0, 1.72), (0.676, 0.046, 1.32)]:
        pipe(
            [
                (x, y, h),
                (x, y, 2.27),
                (x * 0.75, 0.24, 2.489),
                (0.06, 0.255, 2.489),
            ],
            0.058,
            copper,
        )
    drum(0.029, -0.516, 0.623, 0.238, 1.06, teal, ax)
    for x in (-0.536, -0.358, 0.36, 0.536):
        drum(x, -0.516, 0.623, 0.258, 0.085, iron, ax)
    for x in (-0.29, 0.29):
        box(x, -0.516, 0.4, 0.175, 0.402, 0.199, slate)
    badge(0, -0.738, 0.62, teal)
    save("chemical_refinery")


def biotech_vat():
    chassis(3, 2, ivory, "io")
    # Ribbed culture bell with light baffles and sample reservoirs.
    lathe(
        -0.112,
        0,
        0.304,
        [(0, 0.534), (0.32, 0.665), (1.025, 0.665), (1.18, 0.577), (1.271, 0.39)],
        bio,
        n=24,
    )
    for z, r, h, m in [
        (0.49, 0.689, 0.31, teal),
        (0.647, 0.705, 0.095, ivory),
        (1.291, 0.693, 0.124, ivory),
        (1.512, 0.501, 0.145, teal),
        (1.625, 0.393, 0.129, ivory),
        (1.693, 0.30, 0.036, ink),
        (1.721, 0.221, 0.032, bio),
    ]:
        drum(-0.112, 0, z, r, h, m, n=24)
    for i in range(8):
        a = i * pi / 4 + 0.3927
        x, y = -0.112 + 0.662 * cos(a), 0.662 * sin(a)
        box(x, y, 0.972, 0.099, 0.077, 0.639, teal, (0, 0, a))
        box(x, y, 1.301, 0.169, 0.159, 0.162, iron, (0, 0, a))
    for s in sides:
        vessel(0.756, s * 0.271, 0.2, 0.797, ivory, teal)
        pipe(
            [
                (0.756, s * 0.271, 1.192),
                (0.756, s * 0.271, 1.378),
                (0.563, s * 0.271, 1.571),
                (0.18, s * 0.271, 1.571),
            ],
            0.052,
            iron,
        )
    # Sampling scale on the face of the growth chamber.
    for i in range(6):
        box(
            -0.214,
            -0.665,
            0.766 + i * 0.081,
            0.109 if i % 2 else 0.068,
            0.022,
            0.019,
            teal,
        )
    badge(-0.112, -0.701, 0.504, teal)
    save("biotech_vat")


def hopper(x, y, z, r, bottom, h, m):
    lathe(x, y, z, [(0, bottom), (h, r), (h + 0.07, r)], m, n=12)
    drum(x, y, z + h + 0.071, r * 0.85, 0.012, ink, n=12)
    for i in range(3):
        drum(
            x + (i - 1) * r * 0.36,
            y,
            z + h + 0.101,
            r * 0.108,
            r * (1.44 if i == 1 else 1.19),
            iron,
            ay,
            8,
        )


def polymer_plant():
    chassis(3, 2, blue, "io")
    # Pellet hopper feeds a heated screw barrel, then a slotted extrusion die.
    box(0, 0, 0.644, 1.888, 0.887, 0.7, blue)
    box(-0.646, 0, 1.016, 0.496, 0.962, 0.596, ink)
    hopper(-0.612, 0, 1.25, 0.459, 0.216, 0.446, amber)
    drum(0.137, 0, 1.071, 0.258, 1.19, iron, ax)
    for i in range(6):
        drum(-0.283 + i * 0.164, 0, 1.071, 0.297, 0.097, copper, ax)
    box(0.733, 0, 0.961, 0.326, 0.805, 0.826, ivory)
    for i in range(5):
        box(0.733, (i - 2) * 0.118, 1.376, 0.193, 0.053, 0.022, slate)
    box(0.905, 0, 0.786, 0.035, 0.577, 0.426, slate)
    for i in range(3):
        box(0.936, 0, 0.668 + 0.121 * i, 0.056, 0.477, 0.073, teal)
    for i in range(3):
        y = -0.587
        x = -0.175 + i * 0.257
        drum(x, y, 0.673, 0.123, 0.3, iron, ay)
        drum(x, y - 0.157, 0.673, 0.097, 0.05, ink, ay)
        drum(x, y - 0.19, 0.673, 0.044, 0.028, ice, ay)
    pipe(
        [
            (-0.675, -0.372, 0.718),
            (-0.675, -0.65, 0.718),
            (-0.675, -0.65, 0.412),
            (0.664, -0.65, 0.412),
            (0.664, -0.39, 0.412),
        ],
        0.061,
        amber,
    )
    save("polymer_plant")


def recycler():
    chassis(3, 2, amber)
    # Open shear jaws and two shafts of staggered cutting discs.
    box(0, 0, 0.582, 1.88, 1.14, 0.569, slate)
    for s in sides:
        box(s * 0.868, 0, 1.03, 0.13, 1.46, 0.722, amber, (0, s * 0.226, 0))
        box(0, s * 0.659, 1.039, 1.831, 0.124, 0.704, amber, (-s * 0.24, 0, 0))
        box(0, s * 0.742, 1.391, 2, 0.136, 0.081, ink)
        drum(0.36 * s, 0, 1.068, 0.144, 1.542, ink, ay)
        drum(0.36 * s, -0.774, 1.068, 0.205, 0.072, iron, ay, n=10)
        drum(0.36 * s, -0.823, 1.068, 0.126, 0.063, slate, ay, n=6)
        for i in range(6):
            y = (i - 2.5) * 0.179 + 0.044 * s
            drum(0.36 * s, y, 1.068, 0.319, 0.081, iron, ay, n=10)
            for k in range(6):
                a = k * pi / 3 + i * 0.356
                box(
                    0.36 * s + 0.315 * cos(a),
                    y,
                    1.068 + 0.315 * sin(a),
                    0.123,
                    0.09,
                    0.105,
                    ink,
                    (0, -a - 0.4, 0),
                )
    box(0.954, 0, 0.701, 0.036, 0.579, 0.275, ink)
    for i in (-1, 0, 1):
        box(0.969, 0.153 * i, 0.699, 0.025, 0.08, 0.231, iron)
    for i in range(7):
        box(0.07 * (i - 3), -0.764, 1.167, 0.047, 0.04, 0.24, ink, (0.24, 0.36, 0))
    save("recycler")


def composite_fabricator():
    chassis(4, 2, blue, "i")
    box(0, 0, 0.443, 2.91, 1.39, 0.278, slate)
    # Tow spools, lay-up bed, heated nip rollers.
    for i in range(3):
        y = 0.405 * (i - 1)
        drum(-1.16, y, 0.949, 0.27, 0.32, ink, ay)
        for s in sides:
            drum(-1.16, y + s * 0.15, 0.949, 0.322, 0.052, ivory, ay)
            drum(-1.16, y + s * 0.182, 0.949, 0.117, 0.041, amber, ay)
        link((-1.16, y, 1.19), (0.34, y, 0.609), 0.022, copper)
        box(0.263, y, 0.606, 1.94, 0.323, 0.043, teal)
    for x, r, z in [(-0.45, 0.119, 0.784), (0.161, 0.22, 0.837), (0.772, 0.28, 0.904)]:
        drum(x, 0, z, r, 1.49, iron, ay, n=24)
        for s in sides:
            box(x, s * 0.683, z - 0.145, r + 0.081, 0.127, 0.628, blue)
            drum(x, s * 0.759, z, r * 0.691, 0.086, amber, ay, n=10)
            drum(x, s * 0.815, z, r * 0.427, 0.034, ink, ay, n=10)
    for s in sides:
        box(-1.16, s * 0.643, 0.741, 0.164, 0.11, 0.514, blue)
    box(1.149, 0, 1.183, 0.19, 1.478, 0.143, ivory)
    box(1.149, 0, 1.105, 0.147, 1.279, 0.033, ice)
    for s in sides:
        box(1.149, s * 0.646, 0.812, 0.151, 0.129, 0.672, blue)
    save("composite_fabricator")


def advanced_alloy_forge():
    chassis(4, 2, red, "i")
    # Four-column hydraulic press with replaceable dies and a live billet.
    box(0, 0, 0.451, 2.92, 1.63, 0.312, slate)
    box(0, 0, 0.663, 1.416, 1.163, 0.178, iron)
    box(0, 0, 0.763, 1.293, 1.073, 0.086, ink)
    box(0, 0, 0.852, 1.971, 0.599, 0.104, heat)
    for s in sides:
        for t in sides:
            x, y = s * 0.895, t * 0.601
            drum(x, y, 1.33, 0.106, 1.665, iron)
            for z, m in [(0.723, red), (1.577, ink), (1.919, red)]:
                drum(x, y, z, 0.17, 0.298, m, n=10)
            drum(x, y, 2.139, 0.169, 0.142, iron, n=6)
        for i in range(3):
            drum(s * (1.046 + 0.126 * i), 0, 0.664, 0.061, 0.87, iron, ay)
    box(0, 0, 1.956, 2.33, 1.59, 0.293, red, edge=0.064)
    box(0, 0, 1.313, 1.471, 1.133, 0.286, slate)
    box(0, 0, 1.164, 1.304, 0.966, 0.09, iron)
    drum(0, 0, 1.652, 0.406, 0.447, iron)
    drum(0, 0, 2.19, 0.61, 0.305, slate)
    drum(0, 0, 2.351, 0.531, 0.07, amber)
    drum(0, 0, 2.409, 0.402, 0.07, ink)
    for i in range(8):
        a = i * pi / 4
        drum(0.473 * cos(a), 0.473 * sin(a), 2.408, 0.036, 0.05, iron, n=6)
    box(0, -0.795, 1.946, 1.241, 0.058, 0.202, ink)
    for i in range(8):
        box((i - 3.5) * 0.146, -0.831, 1.946, 0.072, 0.026, 0.187, amber, (0, 0.412, 0))
    save("advanced_alloy_forge")


def capital_forge():
    chassis(5, 3, red, "i", fuel=True)
    # Open induction coils span the insulated pass-through.
    box(0, 0, 0.47, 3.914, 2.166, 0.346, slate)
    box(0, 0, 0.712, 3.912, 1.608, 0.16, iron)
    box(0, 0, 1.08, 3.66, 0.682, 0.148, heat)
    for s in sides:
        box(0, s * 1.117, 0.561, 3.808, 0.36, 0.516, red)
        for i in range(9):
            box((i - 4) * 0.409, s * 1.097, 0.831, 0.206, 0.34, 0.119, ink)
        for x in (-1.619, 1.619):
            box(x, 0.238 * s, 0.898, 0.215, 0.196, 0.309, ink)
    for x in (-1.16, 0, 1.16):
        for i in range(16):
            a = i * pi / 8
            y, z = cos(a), sin(a)
            box(x, 0.871 * y, 1.451 + 0.871 * z, 0.652, 0.42, 0.306, slate, (a, 0, 0))
            box(x, 0.66 * y, 1.451 + 0.66 * z, 0.456, 0.107, 0.229, heat, (a, 0, 0))
            box(x, 1.076 * y, 1.451 + 1.076 * z, 0.461, 0.182, 0.361, copper, (a, 0, 0))
            if i % 4 == 0:
                box(
                    x,
                    1.161 * y,
                    1.451 + 1.161 * z,
                    0.662,
                    0.239,
                    0.278,
                    ivory,
                    (a, 0, 0),
                )
    badge(0, -1.321, 0.564, red)
    save("capital_forge")


def fabricator_sm():
    chassis(2, 2, blue, "io")
    # Benchtop mill. Leadscrew, cross slide and drawbar.
    box(0, 0.453, 0.888, 0.678, 0.481, 1.212, blue, edge=0.063)
    for s in sides:
        drum(s * 0.224, 0.147, 1.024, 0.042, 0.942, iron)
    box(0, 0, 0.436, 0.869, 0.912, 0.249, slate)
    drum(0, -0.065, 0.604, 0.366, 0.097, iron)
    for i in range(5):
        box((i - 2) * 0.105, -0.074, 0.667, 0.067, 0.471, 0.058, ink)
    box(0, -0.07, 1.281, 0.552, 0.76, 0.316, ivory, edge=0.061)
    for i in range(4):
        box(0, -0.45, 1.209 + i * 0.048, 0.343, 0.017, 0.026, slate)
    pipe(
        [
            (0.212, 0.533, 1.451),
            (0.212, 0.533, 1.631),
            (0.212, 0.311, 1.631),
            (0.212, 0.176, 1.501),
            (0.212, 0.176, 1.409),
        ],
        0.034,
        amber,
    )
    drum(0, -0.074, 1.44, 0.194, 0.199, ink)
    for z in (1.473, 1.522):
        drum(0, -0.074, z, 0.217, 0.029, iron)
    lathe(0, -0.115, 0.806, [(0, 0.036), (0.164, 0.119), (0.381, 0.119)], slate)
    drum(0, -0.115, 1.071, 0.168, 0.063, amber)
    drum(0, -0.115, 0.784, 0.025, 0.126, ice)
    badge(0, -0.57, 0.541)
    box(0, -0.477, 0.45, 0.381, 0.214, 0.28, slate)
    save("fabricator_sm")


def robot(x, y, side, h):
    # A bent shoulder, counterbalancing elbow and vertical welding wrist.
    joints = [(x, y, 0.748), (x + side * 0.285, y, h), (x - side * 0.588, y, h - 0.279)]
    drum(x, y, 0.507, 0.279, 0.408, slate)
    drum(x, y, 0.648, 0.253, 0.085, amber)
    for a, b in itertools.pairwise(joints):
        link(a, b, 0.133, amber, True)
        link(
            Vector(a) + Vector((0, -0.121, 0)),
            Vector(b) + Vector((0, -0.121, 0)),
            0.043,
            iron,
        )
    for i, (u, v, z) in enumerate(joints):
        r = 0.174 if i < 2 else 0.129
        drum(u, v, z, r, 0.329, ink, ay)
        drum(u, v - 0.179, z, r * 0.76, 0.054, ivory, ay)
        drum(u, v - 0.214, z, r * 0.438, 0.046, blue, ay, n=8)
    u, v, z = joints[-1]
    lathe(u, v, z, [(-0.428, 0.048), (-0.27, 0.095), (-0.096, 0.095)], iron)
    drum(u, v, z - 0.452, 0.038, 0.079, ice)


def fabricator_md():
    chassis(3, 2, blue, "i")
    box(0, 0, 0.432, 1.917, 0.846, 0.259, slate)
    drum(0, 0, 0.598, 0.563, 0.126, blue, n=20)
    drum(0, 0, 0.681, 0.48, 0.068, iron, n=20)
    for i in range(6):
        a = i * pi / 3
        box(0.349 * cos(a), 0.349 * sin(a), 0.753, 0.212, 0.078, 0.129, ink, (0, 0, a))
    robot(-0.664, 0.193, -1, 1.986)
    robot(0.664, -0.193, 1, 1.693)
    box(0, -0.626, 0.427, 0.633, 0.318, 0.248, slate)
    badge(0, -0.756, 0.523)
    save("fabricator_md")


def fabricator_lg():
    chassis(5, 3, blue)
    # Sliding portal crane with a turret of interchangeable heads.
    box(0, 0, 0.432, 3.941, 2.382, 0.281, slate)
    for i in range(10):
        box((i - 4.5) * 0.364, 0, 0.59, 0.301, 1.672, 0.103, iron)
    for s in sides:
        y = s * 1.056
        box(0, y, 0.664, 4.287, 0.197, 0.216, ink)
        box(0, y, 0.781, 4.261, 0.102, 0.055, iron)
        box(-0.387, y, 0.873, 1.181, 0.428, 0.325, blue)
        box(-0.387, y, 1.617, 0.39, 0.342, 1.278, ivory)
        for t in sides:
            link(
                (-0.387 + t * 0.482, y, 0.958),
                (-0.387 + t * 0.119, y, 1.693),
                0.085,
                amber,
                True,
            )
            drum(-0.387 + t * 0.447, y - 0.194, 0.872, 0.098, 0.092, iron, ay)
        box(-0.387, y, 2.267, 0.674, 0.496, 0.424, blue)
    box(-0.387, 0, 2.262, 0.488, 1.979, 0.238, iron)
    for x in (-0.67, -0.104):
        drum(x, 0, 2.262, 0.086, 1.945, ink, ay)
    box(-0.387, 0, 2.278, 0.893, 0.731, 0.467, amber)
    drum(-0.387, 0, 1.95, 0.235, 0.317, iron)
    drum(-0.387, 0, 1.681, 0.486, 0.265, blue)
    for i in range(6):
        a = i * pi / 3
        x, y = -0.387 + 0.343 * cos(a), 0.343 * sin(a)
        lathe(x, y, 1.566, [(-0.272, 0.053), (-0.16, 0.099), (0, 0.099)], iron)
        drum(x, y, 1.268, 0.043, 0.085, ice)
    for i in range(5):
        box(-0.387, (i - 2) * 0.11, 2.516, 0.602, 0.061, 0.033, slate)
    robot(1.291, 0.425, 1, 1.912)
    badge(-0.387, -1.299, 2.246)
    save("fabricator_lg")


def drydock():
    chassis(8, 4, blue, "i")
    # Cradle ribs fold in from both sides of the open launch way.
    box(0, 0, 0.456, 6.948, 2.597, 0.319, slate)
    box(0, 0, 0.632, 6.87, 0.832, 0.08, ink)
    for i in range(9):
        x = (i - 4) * 0.679
        box(x, 0, 0.693, 0.097, 2.266, 0.161, iron)
        for s in sides:
            box(x, s * 0.526, 0.801, 0.169, 0.142, 0.183, amber)
    for s in sides:
        y = s * 1.39
        box(0, y, 0.566, 7.4, 0.551, 0.564, blue)
        box(0, y, 0.871, 7.389, 0.298, 0.133, iron)
        box(0, s * 0.876, 0.822, 6.915, 0.117, 0.102, ice)
        for i in range(5):
            x = (i - 2) * 1.523
            z = 2.191 + 0.229 * cos(i * pi / 2 - pi)
            box(x, y, 0.981, 0.76, 0.754, 0.441, slate)
            link((x, y, 1.083), (x, s * 1.724, z), 0.19, ivory, True)
            link((x, s * 1.724, z), (x, s * 1.022, z + 0.376), 0.164, amber, True)
            for v, h in [(y, 1.104), (s * 1.724, z)]:
                drum(x, v, h, 0.258, 0.489, ink, ax)
                drum(x + 0.253, v, h, 0.199, 0.058, iron, ax)
            box(x, s * 1.025, z + 0.314, 0.39, 0.39, 0.49, blue)
            drum(x, s * 1.025, z + 0.046, 0.131, 0.195, ice)
        for i in range(4):
            x = (i - 1.5) * 1.523
            box(x, y, 0.971, 0.579, 0.537, 0.329, ivory)
            box(x, y, 1.157, 0.442, 0.37, 0.095, ink)
            for j in range(3):
                box(x, y + s * (j - 1) * 0.103, 1.218, 0.356, 0.059, 0.04, iron)
    save("drydock")


machines = [
    extractor,
    smelter,
    chemical_refinery,
    polymer_plant,
    composite_fabricator,
    advanced_alloy_forge,
    biotech_vat,
    capital_forge,
    drydock,
    fabricator_sm,
    fabricator_md,
    fabricator_lg,
    recycler,
]
for build in machines:
    build()
if "--" in sys.argv:
    folder = Path(sys.argv[sys.argv.index("--") + 1]).resolve()
    folder.mkdir(parents=True, exist_ok=True)
    for build in machines:
        review(build.__name__, folder)
