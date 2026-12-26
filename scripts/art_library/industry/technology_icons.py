"""Draw the inventory icons from the same factory exports that the game loads.

blender -b --factory-startup -t 2 --python-exit-code 1 -P scripts/art_library/industry/technology_icons.py
"""

from pathlib import Path
from math import radians
import sys

import bpy
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from crew_items import render

ROOT = HERE.parents[2] / "assets/runtime/factory/technology/r001"


def icon(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene, camera, _ = render.new_scene("factory", 128, 128, 8, transparent=True)
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 8
    scene.cycles.use_denoising = False
    scene.use_nodes = False
    scene.render.image_settings.color_mode = "RGBA"
    render.ortho_front(camera, 0, 0, 1.0)
    bpy.ops.import_scene.gltf(filepath=str(path))
    scene.frame_set(0)
    turn = Matrix.Rotation(radians(38), 4, "X") @ Matrix.Rotation(radians(33), 4, "Z")
    geometry = []
    for obj in list(scene.objects):
        if obj.type != "MESH":
            continue
        if obj.name.startswith(
            (
                "GEO-alert",
                "GEO-run",
                "GEO-dark",
                "GEO-overheat",
                "GEO-broken",
                "GEO-blocked",
                "GEO-tap stream",
                "GEO-spray",
            )
        ):
            obj.hide_render = True
            continue
        obj.animation_data_clear()
        obj.matrix_world = turn @ obj.matrix_world
        geometry.extend(obj.matrix_world @ v.co for v in obj.data.vertices)
    low = Vector(min(p[i] for p in geometry) for i in range(3))
    high = Vector(max(p[i] for p in geometry) for i in range(3))
    camera.data.ortho_scale = max(high.x - low.x, high.z - low.z) / 0.93
    camera.location.x = (low.x + high.x) / 2
    camera.location.z = (low.z + high.z) / 2
    render.render(scene, str(path.with_suffix(".png")))


selected = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
for model in sorted(ROOT.glob("*/*.glb")):
    if selected and model.parent.name not in selected:
        continue
    if not model.stem.endswith("-far"):
        icon(model)
