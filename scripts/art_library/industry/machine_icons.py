"""Build bar pictures of the shipped machines.
blender -b --factory-startup -t 2 --python-exit-code 1 -P scripts/art_library/industry/machine_icons.py
"""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from crew_items import render

FACTORY = HERE.parents[2] / "assets/runtime/factory"
OUT = FACTORY / "icons"
OUT.mkdir(exist_ok=True)
for model in sorted(FACTORY.glob("industry/*/*/federation-*.glb")):
    size = model.stem.split("-")[1]
    scene, camera, collection = render.new_scene("machine", 128, 128, 8, transparent=True)
    render.ortho_front(camera, 0, 0, 1)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(model))
    parts = set(bpy.data.objects) - before
    for obj in parts:
        obj.animation_data_clear()
        for owner in list(obj.users_collection):
            owner.objects.unlink(obj)
        collection.objects.link(obj)
    bpy.context.view_layer.update()
    # Look down across the inlets and fit the whole bank, including the last lane.
    turn = Matrix.Rotation(math.radians(32), 4, "X") @ Matrix.Rotation(math.radians(48), 4, "Z")
    points = [turn @ (obj.matrix_world @ v.co) for obj in parts if obj.type == "MESH" for v in obj.data.vertices]
    low = Vector([min(p[i] for p in points) for i in range(3)])
    high = Vector([max(p[i] for p in points) for i in range(3)])
    scale = 0.96 / max(high.x - low.x, high.z - low.z)
    fit = Matrix.Translation(-(low + high) / 2 * scale) @ Matrix.Scale(scale, 4) @ turn
    for obj in parts:
        if obj.parent is None:
            obj.matrix_world = fit @ obj.matrix_world
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.quality = 92
    render.render(scene, str(OUT / f"{model.parent.name}-{size}.webp"))
