"""Packed station core (#2164). Run blender -b --factory-startup -P scripts/art_library/station_core.py
then build_item_icons.py station_core and build_inventory_icon_bounds.py.
Metres, floor at Z=0, docking collar facing +Y. Near and far share the same lifting points.
"""
import hashlib
import json
import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "assets/runtime/crew/field-items-r001/field"
LIST = ROOT / "packages/content/src/field-items.catalog.json"
PAINT = {
    "frame": "334158", "rubber": "101829", "alloy": "aabbd0", "ivory": "f2eee3",
    "industry": "ffac08", "solar": "2049ba", "trace": "719dff", "lamp": "55ffdd",
}


def linear(code):
    def channel(v):
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return tuple(channel(n / 255) for n in bytes.fromhex(code)) + (1,)


def material(slot):
    m = bpy.data.materials.new("core:" + slot)
    m.use_nodes = True
    shader = m.node_tree.nodes["Principled BSDF"].inputs
    colour = linear(PAINT[slot])
    shader["Base Color"].default_value = colour
    shader["Roughness"].default_value = 0.34 if slot in ("solar", "alloy") else 0.58
    shader["Metallic"].default_value = 0.3 if slot in ("alloy", "frame") else 0.05
    if slot == "lamp":
        shader["Emission Color"].default_value = colour
        shader["Emission Strength"].default_value = 1.6
    return m


def build(far):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bm = bmesh.new()

    def box(slot, at, dimensions, bevel=0, lean=0):
        part = bmesh.new()
        bmesh.ops.create_cube(part, size=1)
        part.transform(Matrix.Diagonal((*dimensions, 1)))
        if bevel and (not far or bevel >= 0.055):
            bmesh.ops.bevel(part, geom=list(part.edges), offset=bevel, segments=1, affect="EDGES")
        part.transform(Matrix.Translation(at) @ Matrix.Rotation(lean, 4, "Y"))
        points = {v: bm.verts.new(v.co) for v in part.verts}
        for face in part.faces:
            bm.faces.new([points[v] for v in face.verts]).material_index = list(PAINT).index(slot)
        part.free()

    # Cradle skids, stacked deck sections and recessed ribbed side panels.
    box("rubber", (0, 0, 0.24), (3.87, 2.78, 0.26), 0.055)
    box("frame", (0, 0, 1.16), (3.56, 2.44, 1.78), 0.15)
    for side in (-1, 1):
        box("frame", (1.37 * side, 0, 0.11), (0.5, 2.98, 0.22), 0.05)
        box("industry", (1.32 * side, 0, 1.24), (0.8, 2.56, 1.56), 0.11)
        box("ivory", (1.77 * side, 0, 1.18), (0.16, 2.02, 1.18), 0.065)
        box("rubber", (1.86 * side, 0, 1.18), (0.08, 1.33, 0.64), 0.036)
        for z in ([1.18] if far else [1.00, 1.18, 1.36]):
            box("alloy", (1.91 * side, 0, z), (0.08, 1.17, 0.09))
        if not far:
            for z in (0.8, 0.93, 1.06):
                box("frame", (1.31 * side, -1.29, z), (0.47, 0.06, 0.07))
            box("ivory", (1.31 * side, -1.29, 1.59), (0.46, 0.07, 0.25), 0.025)
        # Graphite exoskeleton, safety shoes and crane pickup recesses.
        for end in (-1, 1):
            x, y = 1.83 * side, 1.33 * end
            box("frame", (x, y, 1.19), (0.31, 0.32, 2.21), 0.055)
            for z in (0.28, 2.09):
                box("industry", (x, y, z), (0.34, 0.34, 0.45), 0.045)
                if not far:
                    box("rubber", (x, y, z + 0.224), (0.18, 0.19, 0.02))
            if not far:
                box("alloy", (x, y, 1.18), (0.19, 0.34, 1.01), 0.028)
                box("rubber", (1.47 * side, 1.40 * end, 0.31), (0.32, 0.14, 0.15))
        for z in (0.34, 2.1):
            box("frame", (1.83 * side, 0, z), (0.28, 2.56, 0.29), 0.044)
            box("frame", (0, 1.34 * side, z), (3.6, 0.23, 0.27), 0.04)
        # Two folded blue solar wings stowed behind the removable top crossbar.
        box("rubber", (0.83 * side, 0, 2.07), (1.43, 2.34, 0.19), 0.06)
        box("solar", (0.83 * side, 0, 2.16), (1.24, 2.15, 0.07), 0.025)
        if not far:
            for y in (-0.75, -0.38, 0.38, 0.75):
                box("trace", (0.83 * side, y, 2.194), (1.21, 0.025, 0.012))
            box("trace", (0.83 * side, 0, 2.195), (0.024, 2.11, 0.015))
        box("alloy", (1.59 * side, 0, 2.16), (0.10, 2.68, 0.16), 0.03)
    box("industry", (0, 0, 2.21), (3.73, 0.26, 0.16), 0.04)
    box("industry", (0, 0, 2.21), (0.27, 2.84, 0.18), 0.04)

    # The dark sealed collar stays visible through the transport frame.
    def collar(slot, radius, y, depth):
        r = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=8,
                                  radius1=radius, radius2=radius, depth=depth,
                                  matrix=Matrix.Translation((0, y, 1.21)) @ Matrix.Rotation(math.pi/2, 4, "X")
                                  @ Matrix.Rotation(math.pi/8, 4, "Z"))
        for v in r["verts"]:
            for f in v.link_faces:
                f.material_index = list(PAINT).index(slot)

    collar("rubber", 1.01, -1.26, 0.18)
    collar("industry", 0.91, -1.35, 0.12)
    collar("alloy", 0.77, -1.41, 0.058)
    collar("rubber", 0.68, -1.44, 0.045)
    collar("frame", 0.57, -1.46, 0.04)
    box("rubber", (0, -1.48, 1.21), (0.065, 0.022, 1.05))
    box("lamp", (0, -1.49, 1.36), (0.55, 0.02, 0.095))
    if not far:
        for side in (-1, 1):
            for z in (0.52, 1.90):
                box("ivory", (side*0.51, -1.418, z), (0.24, 0.045, 0.13), 0.016,
                    (1 if z > 1 else -1) * side * math.pi / 4)
            box("industry", (side*0.29, -1.48, 1.09), (0.19, 0.033, 0.075))
            box("lamp", (side*1.32, -1.464, 2.1), (0.38, 0.045, 0.08))
    # Stowed service covers and a pair of radiator grilles on the rear.
    box("rubber", (0, 1.24, 1.2), (1.94, 0.16, 1.44), 0.07)
    for side in (-1, 1):
        box("alloy", (0.44 * side, 1.32, 1.2), (0.78, 0.08, 1.22), 0.03)
        box("frame", (0.44 * side, 1.37, 1.23), (0.61, 0.06, 0.77))
        if not far:
            for z in (1.0, 1.22, 1.44):
                box("rubber", (0.44 * side, 1.4, z), (0.58, 0.05, 0.12))
    # Present the collar to the default item camera.
    bm.transform(Matrix.Rotation(math.pi, 4, "Z"))
    mesh = bpy.data.meshes.new("station_core")
    bm.to_mesh(mesh)
    bm.free()
    for slot in PAINT:
        mesh.materials.append(material(slot))
    obj = bpy.data.objects.new("GEO-station-core", mesh)
    bpy.context.collection.objects.link(obj)
    file = "station_core.lod1.glb" if far else "station_core.glb"
    bpy.ops.export_scene.gltf(filepath=str(OUT / file), export_format="GLB", export_animations=False)
    data = (OUT / file).read_bytes()
    return dict(file="field/" + file, sha256=hashlib.sha256(data).hexdigest(), bytes=len(data), tris=len(mesh.loop_triangles))


catalog = json.loads(LIST.read_text())
files = {"lod0": build(False), "lod1": build(True)}
catalog["items"]["item.station_core"] = dict(files=files, palette={}, families={}, fixedGlow=True, status="proposed, awaiting owner review")
LIST.write_text(json.dumps(catalog, indent=2) + "\n")
print(files)
