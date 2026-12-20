"""Draft smelter stock. Blender 4.3: blender -b -P scripts/art_library/industry/foundry_r002.py"""

from math import cos, sin, tau, pi
from pathlib import Path
from random import Random

import bpy
import numpy as np
from mathutils import Matrix, Vector

out = Path.cwd() / "assets/art-library/industry/r002"
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)


def finish(name, rgb, metal=0.7, rough=0.32, alpha=1):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    inputs = mat.node_tree.nodes.get("Principled BSDF").inputs
    inputs["Base Color"].default_value = (*rgb, 1)
    inputs["Metallic"].default_value = metal
    inputs["Roughness"].default_value = rough
    if alpha < 1:
        inputs["Alpha"].default_value = alpha
        mat.surface_render_method = "BLENDED"
    return mat


def cast_skin(mat, rgb, rough, seed):
    # Bake mottled scale and fine grinding marks into the GLB.
    rng = np.random.default_rng(seed)
    n = 128

    def grain(height, width):
        block = rng.standard_normal((height, width))
        return block.repeat(n // height, 0).repeat(n // width, 1)

    noise = grain(n, n) + grain(32, 32) * 0.4 + grain(n, 4) * 0.45
    value = 1 + noise * (0.035 + rough**2 * 0.55)
    pixels = np.ones((n, n, 4), dtype=np.float32)
    pixels[:, :, :3] = np.clip(value[:, :, None] * rgb, 0, 1)
    image = bpy.data.images.new(mat.name, width=n, height=n, alpha=False)
    image.pixels.foreach_set(pixels.ravel())
    image.pack()
    tree = mat.node_tree
    tex = tree.nodes.new("ShaderNodeTexImage")
    tex.image = image
    tree.links.new(tex.outputs["Color"], tree.nodes["Principled BSDF"].inputs["Base Color"])


def mesh(name, mat, verts, faces):
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts, [], faces)
    data.update()
    data.materials.append(mat)
    obj = bpy.data.objects.new("GEO-" + name, data)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    return obj


def loft(mat, rings, caps=True):
    n = len(rings[0])
    faces = [tuple(reversed(range(n)))]
    top = (len(rings) - 1) * n
    for i in range(top):
        j = i + 1 if (i + 1) % n else i + 1 - n
        faces.append((i, j, j + n, i + n))
    faces.append(tuple(range(top, top + n)))
    return mesh(
        mat.name, mat, [v for ring in rings for v in ring], faces if caps else faces[1:-1]
    )


def bevel(obj, width):
    if width:
        mod = obj.modifiers.new("Rolled edge", "BEVEL")
        mod.width = width
        mod.segments = 2
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return obj


def box(mat, center, size, radius=0.6):
    x, y, z = center
    w, d, h = size
    pts = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    rings = [[(x + i * w / 2, y + j * d / 2, z + k * h / 2) for i, j in pts] for k in (-1, 1)]
    return bevel(loft(mat, rings), radius)


def round_stock(mat, x, y, z, radius, height, edge=0.5, n=24):
    angles = [tau * i / n for i in range(n)]
    rings = [
        [(x + radius * cos(a), y + radius * sin(a), level) for a in angles]
        for level in (z, z + height)
    ]
    return bevel(loft(mat, rings), edge)


def hallmark(obj, text, height, width, z, x=0, y=0, depth=0.75):
    """Punch real recessed lettering, with dark oxide at the bottom."""
    bpy.ops.object.text_add(location=(x, y, z))
    stamp = bpy.context.object
    stamp.name = "GEO-punch"
    stamp.data.body = text
    stamp.data.align_x = "CENTER"
    stamp.data.align_y = "CENTER"
    stamp.data.extrude = depth
    stamp.data.resolution_u = 3
    bpy.context.view_layer.update()
    size = min(height / stamp.dimensions.y, width / stamp.dimensions.x)
    stamp.scale = (size, size, 1)
    bpy.ops.object.convert(target="MESH")
    stamp.data.materials.append(oxide)
    mod = obj.modifiers.new("Die impression", "BOOLEAN")
    mod.object = stamp
    mod.operation = "DIFFERENCE"
    mod.material_mode = "TRANSFER"
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(stamp, do_unlink=True)


def save(name):
    # Author in millimetres. Collapse each material into a single primitive.
    bpy.ops.object.select_all(action="SELECT")
    obj = bpy.context.selected_objects[0]
    bpy.context.view_layer.objects.active = obj
    if len(bpy.context.selected_objects) > 1:
        bpy.ops.object.join()
    obj.name = "GEO-" + name
    obj.data.name = name
    # Joining retains the first component's transform. Bake it before unit
    # conversion, then anchor every product at its bottom centre.
    bpy.context.view_layer.update()
    lower = Vector(obj.bound_box[0])
    upper = Vector(obj.bound_box[6])
    pivot = (lower + upper) * 0.5
    pivot.z = lower.z
    obj.data.transform(Matrix.Scale(0.001, 4) @ Matrix.Translation(-pivot))
    obj.matrix_world = Matrix.Identity(4)
    bpy.ops.export_scene.gltf(
        filepath=str(out / (name + ".glb")),
        export_format="GLB",
        export_apply=True,
        export_animations=False,
    )
    bpy.ops.object.delete()


oxide = finish("Punch oxide", (0.028, 0.03, 0.04), 0.39, 0.56)
bright = finish("Tool polish", (0.68, 0.74, 0.82), 0.84, 0.22)
dark = finish("Graphite gasket", (0.022, 0.036, 0.063), 0.32, 0.48)
# Product, die, stock colour, roughness, length, breadth, height, mould taper,
# corner clip, end grading dye, number of assay strikes.
bars = [
    ("iron-ingot", "Fe", (0.33, 0.31, 0.30), 0.53, 114, 53, 26, 6, 4, (0.42, 0.18, 0.09), 1),
    ("nickel-ingot", "Ni", (0.60, 0.54, 0.43), 0.31, 111, 50, 25, 5, 7, (0.28, 0.48, 0.29), 2),
    ("aluminum-ingot", "Al", (0.79, 0.83, 0.88), 0.42, 165, 71, 39, 9, 6, (0.12, 0.38, 0.72), 3),
    ("tungsten-bar", "W", (0.22, 0.24, 0.27), 0.35, 99, 37, 20, 2, 2, (0.86, 0.48, 0.04), 2),
    ("chromium-metal", "Cr", (0.62, 0.70, 0.76), 0.18, 110, 54, 28, 4, 9, (0.01, 0.58, 0.63), 1),
    ("cobalt-metal", "Co", (0.29, 0.36, 0.51), 0.31, 102, 56, 25, 6, 9, (0.07, 0.14, 0.68), 3),
    ("steel", "Fe C", (0.26, 0.31, 0.34), 0.39, 130, 48, 25, 5, 4, (0.82, 0.31, 0.03), 2),
    (
        "stainless-steel",
        "Fe Cr Ni",
        (0.61, 0.67, 0.65),
        0.23,
        133,
        53,
        22,
        4,
        3,
        (0.09, 0.41, 0.24),
        1,
    ),
    (
        "titanium-alloy",
        "Ti Al",
        (0.44, 0.40, 0.47),
        0.33,
        138,
        62,
        33,
        6,
        9,
        (0.51, 0.21, 0.63),
        3,
    ),
    (
        "tungsten-steel",
        "Fe W",
        (0.18, 0.20, 0.24),
        0.42,
        121,
        46,
        24,
        4,
        6,
        (0.83, 0.59, 0.16),
        1,
    ),
    ("duralumin", "Al Cu", (0.75, 0.75, 0.69), 0.34, 168, 68, 36, 6, 4, (0.88, 0.26, 0.11), 2),
    (
        "copper-nickel",
        "Cu Ni",
        (0.70, 0.43, 0.30),
        0.25,
        120,
        51,
        22,
        5,
        6,
        (0.66, 0.13, 0.07),
        3,
    ),
    (
        "cobalt-superalloy",
        "Co Ni Cr",
        (0.28, 0.33, 0.48),
        0.22,
        123,
        55,
        22,
        3,
        8,
        (0.09, 0.27, 0.89),
        2,
    ),
]


def casting(index, spec):
    name, die, rgb, rough, length, width, height, taper, clip, dye, count = spec
    base = finish(name + " cast skin", rgb, 0.77, rough)
    side = finish(name + " dressed edge", rgb, 0.86, rough * 0.69)
    mark = finish(name + " assay", dye, 0.39)
    cast_skin(base, rgb, rough, index)

    def ring(z, inset):
        x, y = length / 2 - inset, width / 2 - inset
        c = clip
        return [
            (a, b, z)
            for a, b in [
                (-x + c, -y),
                (x - c, -y),
                (x, -y + c),
                (x, y - c),
                (x - c, y),
                (-x + c, y),
                (-x, y - c),
                (-x, -y + c),
            ]
        ]

    body = loft(
        base, [ring(0, 1.5), ring(1.5, 0), ring(height - 2, taper), ring(height, taper + 2)]
    )
    body.data.materials.append(side)
    for p in body.data.polygons:
        if 1 <= p.index <= 8 or 17 <= p.index <= 24:
            p.material_index = 1
    bevel(body, 0.75)
    hallmark(body, die, width * 0.34, length * 0.49, height)
    uv = body.data.uv_layers.new(name="Mould")
    for p in body.data.polygons:
        for i in p.loop_indices:
            x, y, z = body.data.vertices[body.data.loops[i].vertex_index].co
            uv.data[i].uv = ((x + z * 0.7) / length, (y + z) / width)
    # A short colour code lives on the end face. It leaves the cast shoulders
    # and the upper surface bare even when viewed at small inventory scale.
    slope = taper / (height - 3.5)
    for i in range(count):
        y = (i - (count - 1) / 2) * width * 0.13
        points = []
        for z in (height * 0.22, height * 0.78):
            x = length / 2 - slope * (z - 1.5)
            points.append(
                [
                    (x + dx, y + dy * width * 0.04, z)
                    for dx, dy in [(-0.2, -1), (0.15, -1), (0.15, 1), (-0.2, 1)]
                ]
            )
        loft(mark, points)
    save(name)


for index, spec in enumerate(bars):
    casting(index, spec)


def cathode():
    copper = finish("Electrolytic copper", (0.88, 0.26, 0.085), 0.79, 0.37)
    polished = finish("Burnished ear", (0.96, 0.47, 0.22), 0.84, 0.26)
    # A pair of folded suspension ears over a stack of cathode plates.
    for i in range(4):
        sheet = box(copper, (0, -8, 1.8 + 3.6 * i), (100, 84, 3.6), 0.9)
    hallmark(sheet, "Cu", 20, 44, 14.4, y=-10)
    for x in (-35, 35):
        for z in (2, 14):
            box(polished, (x, 32, z), (12, 30, 3), 0.8)
        box(polished, (x, 46, 8), (12, 4, 14), 0.8)
        round_stock(copper, x, 23, 15, 3, 1, 0.3, 10)
    save("copper-cathode")


def wafer():
    substrate = finish("Silicon", (0.055, 0.061, 0.105), 0.70, 0.17)
    street = finish("Dicing lines", (0.32, 0.59, 0.81), 0.69)
    hues = [
        (0.07, 0.29, 0.46),
        (0.11, 0.47, 0.57),
        (0.17, 0.30, 0.63),
        (0.27, 0.18, 0.56),
        (0.47, 0.17, 0.40),
        (0.61, 0.36, 0.28),
        (0.18, 0.35, 0.58),
        (0.06, 0.18, 0.48),
    ]
    film = [
        finish("Oxide interference", tuple(c * 0.59 for c in rgb), 0.78, 0.25) for rgb in hues
    ]
    # The chord is the orientation flat. Keep the grid within that boundary.
    angles = [tau * i / 64 for i in range(64) if sin(tau * i / 64) >= -0.95]
    for i in range(4):
        rings = [[(75 * cos(a), 75 * sin(a), 3 * i + z) for a in angles] for z in (0, 3)]
        bevel(loft(substrate, rings), 0.46)
    for ix in range(-7, 8):
        for iy in range(-7, 8):
            x, y = 9 * ix, 9 * iy
            if (abs(x) + 4.5) ** 2 + (abs(y) + 4.5) ** 2 < 73**2:
                idx = int(4 + 0.043 * x + 0.022 * y + sin(0.025 * x + 0.018 * y))
                box(film[idx % len(film)], (x, y, 12.14), (8.63, 8.63, 0.32), 0)
    box(street, (0, -69, 12.1), (18, 1, 0.28), 0)
    save("silicon-wafer")


def glazing():
    float_glass = finish("Annealed glass", (0.38, 0.84, 0.94), 0.18, 0.13, 0.36)
    edge = finish("Polished green edge", (0.047, 0.49, 0.49), 0.32, 0.18)
    guard = finish("Cork separator", (0.43, 0.21, 0.094), 0.05, 0.76)
    for i in range(4):
        z = i * 6.3
        pane = box(float_glass, (0, 0, z + 2.5), (165, 120, 5), 1.0)
        pane.data.materials.append(edge)
        for p in pane.data.polygons:
            if abs(p.normal.z) < 0.5:
                p.material_index = 1
        if i < 3:
            for x in (-71, 71):
                for y in (-48, 48):
                    box(guard, (x, y, z + 5.65), (12, 12, 1.3), 0.17)
    save("glass")


def electrodes():
    graphite = finish("Graphite", (0.053, 0.062, 0.082), 0.43, 0.53)
    grain = finish("Graphite cut end", (0.14, 0.15, 0.172), 0.39, 0.62)
    strap = finish("Brass band", (0.7, 0.40, 0.15))
    # Hexagonal bundle of seven extruded carbon electrodes.
    for i in range(7):
        y = 0 if i == 6 else 32 * cos(i * tau / 6)
        z = 44 if i == 6 else 44 + 32 * sin(i * tau / 6)
        rod = round_stock(graphite, -z, y, -108, 16, 216, 0.9, 16)
        tip = round_stock(grain, -z, y, 107.85, 14.8, 0.3, 0.1, 16)
        for obj in (rod, tip):
            obj.data.transform(Matrix.Rotation(pi / 2, 4, "Y"))
    # Arc around each outer electrode for a tight wrap.
    outline = [
        (32 * cos(a) + 17 * cos(a + t), 44 + 32 * sin(a) + 17 * sin(a + t))
        for a in [tau * i / 6 for i in range(6)]
        for t in (-pi / 6, -pi / 12, 0, pi / 12, pi / 6)
    ]
    for x in (-68, 68):
        wrap = loft(strap, [[(x + dx, y, z) for y, z in outline] for dx in (-7, 7)], caps=False)
        mod = wrap.modifiers.new("Crimp", "SOLIDIFY")
        mod.thickness = 1.1
        bpy.ops.object.modifier_apply(modifier=mod.name)
    save("graphite")


def alnico():
    ferric = finish("Alnico red lacquer", (0.71, 0.044, 0.026), 0.42, 0.32)
    pole = finish("Ground pole", (0.67, 0.64, 0.58), 0.83, 0.26)
    # Cast U magnet with lapped pole faces.
    section = (
        [(-56, -42)]
        + [(56 * cos(pi - i * pi / 24), 10 + 56 * sin(pi - i * pi / 24)) for i in range(25)]
        + [(56, -42), (24, -42)]
    )
    section += [(24 * cos(i * pi / 24), 10 + 24 * sin(i * pi / 24)) for i in range(25)] + [
        (-24, -42)
    ]
    section.reverse()
    body = bevel(loft(ferric, [[(x, y, z) for x, y in section] for z in (0, 34)]), 2)
    hallmark(body, "AlNiCo", 11, 51, 34, y=46)
    for x, die in [(-40, "N"), (40, "S")]:
        face = box(pole, (x, -51, 17), (32, 22, 34), 1)
        hallmark(face, die, 12, 13, 34, x, -51)
    save("alnico")


def resistance_wire():
    wire = finish("Nichrome wire", (0.48, 0.40, 0.32), 0.82, 0.29)
    ceramic = finish("Spool ceramic", (0.70, 0.71, 0.60), 0.16, 0.52)
    for z in (0, 64):
        cap = round_stock(ceramic, 0, 0, z, 59, 6, 0.9, 36)
    # Sweep a single continuous length of wire around the spindle.
    turns = []
    for i in range(14 * 24 + 1):
        a = tau * i / 24
        section = []
        for j in range(6):
            b = tau * j / 6
            r = 48 + 2.12 * cos(b)
            section.append((r * cos(a), r * sin(a), 8 + i / 6 - 2.12 * sin(b)))
        turns.append(section)
    loft(wire, turns)
    round_stock(dark, 0, 0, 5, 46.5, 60, 0.7, 36)
    round_stock(bright, 0, 0, 70, 18, 3)
    round_stock(oxide, 0, 0, 73, 12, 0.4, 0.12)
    hallmark(cap, "NiCr", 14, 44, 70, y=-36)
    save("nichrome")


def particles(mat, seed, radius, height):
    # Each agglomerate is embedded in the compacted powder under the lens.
    rng = Random(seed)
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=6)
    source = bpy.context.object
    verts, faces = [], []
    for _ in range(118):
        a, r = rng.uniform(0, tau), rng.random() ** 0.5
        offset = Vector((radius * r * cos(a), radius * r * sin(a), height + 1.5 * (1 - r * r)))
        start = len(verts)
        for v in source.data.vertices:
            p = v.co * rng.uniform(0.57, 1.31)
            p.z *= 0.54
            verts.append(offset + p)
        faces.extend([start + j for j in f.vertices] for f in source.data.polygons)
    bpy.data.objects.remove(source, do_unlink=True)
    mesh("Compacted particles", mat, verts, faces)


def concentrate(name, label, rgb, radius, height, seed):
    powder = finish(name + " concentrate", rgb, 0.06, 0.82)
    tin = finish("Brushed retort", (0.38, 0.46, 0.53), 0.74, 0.42)
    band = finish(name + " assay band", rgb, 0.41, 0.42)
    round_stock(tin, 0, 0, 0, radius, height, 2)
    for z in (4, height - 10):
        round_stock(dark, 0, 0, z, radius + 2, 7)
    round_stock(band, 0, 0, height * 0.25, radius + 0.8, height * 0.42)
    round_stock(bright, 0, 0, height - 3, radius + 3, 5)
    round_stock(powder, 0, 0, height + 1, radius - 2, 1.5, 0.2)
    particles(powder, seed, radius - 8, height + 2)
    # The high rolled lip protects the clear inspection lens.
    loft(
        bright,
        [
            [(r * cos(i * tau / 24), r * sin(i * tau / 24), z) for i in range(24)]
            for r, z in [
                (radius + 1, height),
                (radius + 1, height + 11),
                (radius - 2, height + 12),
                (radius - 4, height + 10),
                (radius - 4, height + 1),
            ]
        ],
        caps=False,
    )
    for side in (-1, 1):
        box(dark, (side * (radius + 1), 0, height - 16), (8, 29, 40), 1.5)
        box(bright, (side * (radius + 3), 0, height - 15), (8, 21, 29), 1.5)
        box(band, (side * (radius + 5), 0, height - 19), (6, 15, 18), 1)

    lid = finish("Inspection lens", (0.32, 0.42, 0.58), 0.07, 0.20, 0.095)
    round_stock(lid, 0, 0, height + 9, radius - 3, 0.85, 0.2)
    plaque = box(bright, (0, -radius - 1, height * 0.46), (43, 10, 26), 1.2)
    # Stamp the front using the same die as the bars.
    transform = Matrix.Rotation(-pi / 2, 4, "X")
    plaque.data.transform(transform)
    hallmark(plaque, label, 14, 32, radius + 6, y=height * 0.46)
    plaque.data.transform(transform.inverted())
    save(name)


def sulfur():
    yellow = finish("Sulfur pastille", (0.99, 0.62, 0.006), 0.02, 0.59)
    gold = finish("Sulfur split surface", (0.77, 0.42, 0.005), 0.03, 0.56)
    rng = Random(16)
    # Staggered layers of pressed flowers of sulfur.
    for layer, rows in enumerate((4, 3, 2)):
        for i in range(rows):
            for j in range(rows):
                x = (i - (rows - 1) / 2) * 37
                y = (j - (rows - 1) / 2) * 37
                loft(
                    rng.choice([yellow, yellow, gold]),
                    [
                        [
                            (x + r * cos(i * tau / 10), y + r * sin(i * tau / 10), layer * 15 + z)
                            for i in range(10)
                        ]
                        for r, z in [(15, 0), (18, 3), (18, 12), (15, 15)]
                    ],
                )
    save("refined-sulfur")


def sponge():
    titanium = finish("Titanium sponge", (0.38, 0.39, 0.47), 0.65, 0.57)
    pits = finish("Reduction void", (0.075, 0.065, 0.094), 0.39, 0.69)
    rng = Random(91)
    # Inset and collapse individual triangular cells into deep irregular
    # pores. Shared ridges keep the sponge a single connected solid.
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=1)
    seed = bpy.context.object
    verts = []
    for v in seed.data.vertices:
        x, y, z = v.co * rng.uniform(0.83, 1.14)
        verts.append(Vector((84 * x, 59 * y, max(-30, 47 * z))))
    faces = []
    recessed = []
    for cell in seed.data.polygons:
        ids = list(cell.vertices)
        if rng.random() < 0.34 or all(verts[i].z == -30 for i in ids):
            faces.append(ids)
            continue
        center = sum((verts[i] for i in ids), Vector()) / 3
        inner = len(verts)
        for k, i in enumerate(ids):
            # Clip each pore corner at irregular offsets.
            point = verts[i].lerp(center, rng.uniform(0.12, 0.46))
            for j in [ids[k - 1], ids[(k + 1) % 3]]:
                verts.append(point.lerp(verts[j].lerp(center, 0.35), rng.uniform(0.12, 0.35)))
        # Triangular rim, plus a central point deep inside the depression.
        verts.append(center * rng.uniform(0.72, 0.91))
        for k, i in enumerate(ids):
            j = (k + 1) % 3
            p = inner + k * 2
            q = inner + j * 2
            faces.append((i, ids[j], q, p + 1))
            faces.append((i, p + 1, p))
            recessed.extend([len(faces), len(faces) + 1])
            faces.append((p, p + 1, inner + 6))
            faces.append((p + 1, q, inner + 6))
    bpy.data.objects.remove(seed, do_unlink=True)
    obj = mesh("Reduced titanium", titanium, verts, faces)
    obj.data.materials.append(pits)
    for index in recessed:
        obj.data.polygons[index].material_index = 1
    save("titanium-sponge")


cathode()
wafer()
glazing()
electrodes()
alnico()
resistance_wire()
concentrate("carbon-powder", "C", (0.025, 0.028, 0.038), 72, 115, 25)
concentrate("rare-earth-oxides", "REO", (0.91, 0.72, 0.54), 67, 77, 43)
sulfur()
sponge()
