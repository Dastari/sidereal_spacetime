"""Render the inventory icons of the repair bench parts from the r002 item models.

  blender -b --factory-startup -t 2 --python-exit-code 1 -P scripts/art_library/industry/part_icons.py [-- names]

Same lights, colours and orthographic camera as the crew item icons (crew_items/grid_icons.py), seen
a little more from above because most parts are flat. The models are proposals: an icon does not
approve the model it shows.
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, os.path.dirname(HERE))

import bpy  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

from crew_items import render as R  # noqa: E402

SOURCE = os.path.join(ROOT, "assets/art-library/industry/r002")
OUT = os.path.join(ROOT, "assets/runtime/equipment/parts-r001/icons")
SIZE = 128
# Degrees of roll. A thin part lies across its cell instead of standing in it.
PARTS = {
    "drone-frame": 0, "flight-controller": 0, "microdrive": 0, "weld-head": 45,
    "battery-cell": 0, "alloy-sheet": 0, "pressure-seal": 0, "patch-kit": 0,
    # Goods of production lines (#565).
    "iron-ore": 0, "iron-ingot": 0,
    "copper-ore": 0, "copper-cathode": 0, "nickel-ore": 0, "nickel-ingot": 0,
}


def rotation(axis, degrees):
    return Matrix.Rotation(math.radians(degrees), 4, axis)


def draw(name, roll):
    scene, camera, collection = R.new_scene("part-icon", SIZE, SIZE, 32, transparent=True)
    R.ortho_front(camera, 0, 0, 1.0)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(SOURCE, name + ".glb"))
    parts = [o for o in bpy.data.objects if o not in before]
    for o in parts:
        for owner in list(o.users_collection):
            owner.objects.unlink(o)
        collection.objects.link(o)
    bpy.context.view_layer.update()
    turn = rotation("X", 32) @ rotation("Y", roll) @ rotation("Z", 38)
    points = [turn @ (o.matrix_world @ v.co) for o in parts if o.type == "MESH" for v in o.data.vertices]
    low = Vector([min(p[i] for p in points) for i in range(3)])
    high = Vector([max(p[i] for p in points) for i in range(3)])
    scale = 0.92 / max(high.x - low.x, high.z - low.z)
    fit = Matrix.Translation(-(low + high) / 2 * scale) @ Matrix.Scale(scale, 4) @ turn
    for o in parts:
        if o.parent is None:
            o.matrix_world = fit @ o.matrix_world
    R.render(scene, os.path.join(OUT, name + ".png"))


for existing in list(bpy.data.objects):
    bpy.data.objects.remove(existing, do_unlink=True)
os.makedirs(OUT, exist_ok=True)
only = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else list(PARTS)
for part in only:
    draw(part, PARTS[part])
