"""Draft cargo series. Run from repository root with Blender 4.3.2.
blender -b --factory-startup --python-exit-code 1 -P scripts/art_library/crate_study/build.py
Append -- /tmp/crate422 for individual transparent renders and stack examples.
"""

import sys
from math import pi
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import stackable_freight as freight
from stackable_freight import FRONT, GOLD, INK, RUBBER, UP, WHITE, Finish

# Change only the in-process export destination. Do not invoke the runtime build.
freight.DEST = (
    Path(__file__).resolve().parents[3] / "assets/art-library/crate-study/r001"
)
freight.DEST.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)

# Draft load and storage ratings use exterior dimensions, in metres.
KG_PER_M3 = 600
SLOTS_PER_M3 = 32
# The lid code deliberately distinguishes the two long/large silhouettes.
SERIES = {
    "quarter": ("Q", "e33e50"),
    "half": ("H", "17b1a3"),
    "flat": ("F", "9666d4"),
    "long": ("LN", "fa7638"),
    "small": ("S", "3381ed"),
    "tall": ("T", "deebf3"),
    "medium": ("M", "f8a129"),
    "large": ("LG", "e85425"),
}
steel = Finish("adc1d7", freight.METAL)
slate = Finish("293956", freight.TRIM)
light = Finish("eef6ff")
signs = (-1, 1)


def stencil(m, letters, center, width, height, axis=UP, ink=light):
    # Bake Blender's built-in vector lettering into the freight mesh. One draw,
    # no external font or texture. The nameplate protects the lettering.
    curve = bpy.data.curves.new("Freight marking", type="FONT")
    curve.body = letters
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    curve.offset = 0.011
    curve.resolution_u = 2
    obj = bpy.data.objects.new("GEO-stencil", curve)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.update()
    mesh = obj.to_mesh()
    pts = [p.co for p in mesh.vertices]
    bottom = Vector(map(min, zip(*pts)))
    extent = Vector(map(max, zip(*pts))) - bottom
    first = len(m.vertices)
    for p in pts:
        dx, dy, _ = p - bottom - extent * 0.5
        v = Vector((dx * width / extent.x, dy * height / extent.y, 0))
        m.vertices.append(m.turn @ (Vector(center) + axis @ v))
    for f in mesh.polygons:
        m.faces.append(tuple(first + i for i in f.vertices))
        m.paint.append(ink)
    obj.to_mesh_clear()
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.curves.remove(curve)


def gantry_hooks(m, w, d, h):
    # Give the stack shoes a wide machined landing and a keyed socket.
    # The central pads and the longitudinal runners remain at exactly z=h.
    p = m.plate
    for sx in signs:
        for sy in signs:
            x = sx * (w / 2 - 0.066)
            y = sy * (d / 2 - 0.066)
            p(steel, (x, y, h - 0.005), (0.112, 0.112, 0.008), 0.021, 0.002)
            p(INK, (x, y, h - 0.0016), (0.071, 0.057, 0.0028), 0.012)
            for t in signs:
                p(GOLD, (x + t * 0.044, y, h - 0.003), (0.01, 0.046, 0.006), 0.002)
            if h <= 0.5 or d == 2:
                for z in (0.131, h - 0.131):
                    p(slate, (x, y, z), (0.12, 0.12, 0.066), 0.023, 0.007)
                    p(steel, (x, y, z), (0.118, 0.118, 0.019), 0.018, 0.003)


def latches(m, w, d, h, kg, slots):
    p = m.plate
    for side, span in enumerate((w, d, w, d)):
        m.turn = Matrix.Rotation(side * pi / 2, 3, "Z")
        y = -(w if side % 2 else d) / 2
        for s in signs:
            x = s * (span / 2 - 0.066)
            # A pair of inset dog blocks keyed by the short amber lock pin.
            for z in (0.059, h - 0.069):
                p(steel, (x, y + 0.011, z), (0.095, 0.085, 0.014), 0.018, 0.003, FRONT)
                p(INK, (x, y + 0.005, z), (0.068, 0.052, 0.007), 0.009, 0, FRONT)
                p(GOLD, (x, y + 0.0014, z), (0.032, 0.028, 0.0028), 0.005, 0, FRONT)
            if h > 0.5:
                for i in range(1, round(h * 2)):
                    # Half-metre gauge on the corner rails.
                    z = i * 0.5
                    p(
                        INK,
                        (x, y + 0.011, z),
                        (0.079, 0.088, 0.019),
                        0.012,
                        0.003,
                        FRONT,
                    )
                    p(WHITE, (x, y + 0.003, z), (0.065, 0.004, 0.018))
                    p(GOLD, (x - 0.015 * s, y + 0.003, z + 0.028), (0.035, 0.004, 0.01))
        # Long faces list the maximum load. End plates show the slot count.
        width = min(0.446, span - 0.29)
        p(
            slate,
            (0, y + 0.015, 0.064),
            (width + 0.023, 0.093, 0.023),
            0.012,
            0.004,
            FRONT,
        )
        p(INK, (0, y + 0.006, 0.064), (width, 0.078, 0.009), 0.008, 0, FRONT)
        stencil(
            m,
            f"{slots} SLOTS" if side % 2 else f"{kg} KG",
            (0, y + 0.0002, 0.064),
            min(width - 0.029, 0.315 if side % 2 else 0.281),
            0.05,
            FRONT,
            GOLD if side % 2 else light,
        )
        if d == 2 or h == 1.5 or (w == d == 1 and h == 0.5):
            continue  # existing door dogs, locker grip and tray handles
        # Folded pull loops over the recessed centre of each existing face.
        count = 2 if span == 2 else 1
        for j in range(count):
            x = (j + 0.5 - count / 2) * (span - 0.148) / count
            a = (span - 0.148) / count - 0.097
            width = min(a * 0.55, 0.36)
            z = h / 2 + 0.116 * (h - 0.248)
            p(
                INK,
                (x, y + 0.014, z),
                (width + 0.019, 0.091, 0.019),
                0.013,
                0.003,
                FRONT,
            )
            for s in signs:
                p(
                    steel,
                    (x + s * (width - 0.022) / 2, y + 0.006, z),
                    (0.022, 0.072, 0.011),
                    0.004,
                    0,
                    FRONT,
                )
            p(steel, (x, y + 0.0065, z + 0.016), (width, 0.009, 0.025), 0.003)
            p(GOLD, (x, y + 0.004, z + 0.016), (width * 0.63, 0.007, 0.033), 0.003)
    m.turn = UP


def capacity_plate(m, w, d, h, code, kg):
    # The inboard gap between load-bearing rails is 260 mm or wider.
    x = -w / 2 + 0.25
    y = -d / 2 + 0.25
    p = m.plate
    p(RUBBER, (x, y, h - 0.026), (0.228, 0.225, 0.042), 0.027, 0.005)
    p(INK, (x, y, h - 0.009), (0.204, 0.193, 0.013), 0.017, 0.002)
    stencil(
        m, code, (x, y + 0.027, h - 0.002), 0.133 if len(code) > 1 else 0.083, 0.095
    )
    stencil(m, str(kg) + " KG", (x, y - 0.055, h - 0.002), 0.163, 0.037, ink=GOLD)


def powdercoat():
    finish = bpy.data.materials.new("Cargo enamel")
    finish.use_nodes = True
    tree = finish.node_tree
    shader = tree.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 0.39
    shader.inputs["Metallic"].default_value = 0.28
    pigment = tree.nodes.new("ShaderNodeVertexColor")
    pigment.layer_name = "Finish"
    tree.links.new(pigment.outputs["Color"], shader.inputs["Base Color"])
    return finish


def manufacture():
    material = powdercoat()
    for kind, (code, color) in SERIES.items():
        style = "crate-" + kind
        w, d, h, _ = freight.DESIGNS[style]
        volume = w * d * h
        kg, slots = round(KG_PER_M3 * volume), round(SLOTS_PER_M3 * volume)
        print(f"Rating {kind}: {kg} kg, {slots} slots")
        m = freight.Fabrication()
        freight.cradle(m, w, d, h, Finish(color, freight.PRIMARY))
        freight.cases(m, style, w, d, h, Finish(color, freight.ACCENT))
        # Rebate the outer 24 mm of the skin for flush catches. The rail
        # centre lines and stacking pads stay fixed. Pins stop at the datum.
        for v in m.vertices:
            for axis, size in enumerate((w, d)):
                clearance = size / 2 - abs(v[axis])
                if clearance < 0.024:
                    v[axis] -= (0.024 - clearance) * (0.25 if v[axis] > 0 else -0.25)
        gantry_hooks(m, w, d, h)
        latches(m, w, d, h, kg, slots)
        capacity_plate(m, w, d, h, code, kg)
        m.export("cargo-" + style, material, (w, d, h))


def photograph(directory, name, items, wide=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for kind, x, y, z in items:
        bpy.ops.import_scene.gltf(
            filepath=str(freight.DEST / f"cargo-crate-{kind}.glb")
        )
        obj = bpy.context.selected_objects[0]
        obj.location = x, y, z
    bpy.context.view_layer.update()
    sc = bpy.context.scene
    sc.world = bpy.data.worlds.new("Orbital studio")
    sc.world.color = (0.175, 0.205, 0.31)
    sc.render.engine = "CYCLES"
    sc.cycles.samples = 48
    sc.cycles.use_denoising = False
    sc.render.film_transparent = True
    width, height = (1100, 390) if wide else (500, 388)
    sc.render.resolution_x = width
    sc.render.resolution_y = height
    sc.render.resolution_percentage = 100
    eye = Vector((0.475, -1, 0.61 if wide else 0.752)).normalized()
    rot = (-eye).to_track_quat("-Z", "Y")
    pts = [
        rot.inverted() @ (o.matrix_world @ Vector(v))
        for o in sc.objects
        for v in o.bound_box
    ]
    low, high = [Vector(map(f, zip(*pts))) for f in (min, max)]
    center = rot @ ((low + high) * 0.5)
    span = max(high.x - low.x, (high.y - low.y) * width / height) * 0.52
    bpy.ops.object.camera_add(location=center + eye * 13)
    sc.camera = bpy.context.object
    sc.camera.data.type = "ORTHO"
    sc.camera.data.ortho_scale = 2 * span
    sc.camera.rotation_euler = rot.to_euler()
    for offset, color, energy in [
        ((-2, -3, 4), (1, 0.915, 0.817), 741),
        ((3, -1, 2), (0.56, 0.721, 1), 301),
        ((0, 3, 4), (0.56, 0.729, 1), 834),
    ]:
        bpy.ops.object.light_add(type="AREA", location=center + Vector(offset) * span)
        lamp = bpy.context.object
        lamp.rotation_euler = (
            (center - lamp.location).to_track_quat("-Z", "Y").to_euler()
        )
        lamp.data.energy = energy * span**2
        lamp.data.size = span * 3
        lamp.data.color = color
    sc.render.filepath = str(directory / (name + ".png"))
    bpy.ops.render.render(write_still=True)


if "--review-only" not in sys.argv:
    manufacture()
if "--" in sys.argv:
    directory = Path(sys.argv[sys.argv.index("--") + 1]).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    for kind in SERIES:
        photograph(directory, kind, [(kind, 0, 0, 0)])
    photograph(
        directory,
        "stack",
        [
            ("tall", -1.6, 0, 0),
            ("medium", 0, 0, 0),
            ("half", -0.5, -0.25, 1),
            ("quarter", 0.25, -0.25, 1),
            ("quarter", 0.75, -0.25, 1),
            ("long", 0, 0.25, 1),
            ("small", 1.6, 0, 0),
            ("flat", 1.6, 0, 1),
        ],
        True,
    )
