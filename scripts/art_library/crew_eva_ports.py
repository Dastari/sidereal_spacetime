"""Bake the EVA reverse pods and nozzle axes in Flightline socket.back space.
blender -b --factory-startup -P scripts/art_library/crew_eva_ports.py
npx prettier --write packages/render/src/eva/eva-ports.json
"""
import json
from math import cos, sin, pi
from pathlib import Path

import bmesh
from mathutils import Vector

OUT = Path(__file__).resolve().parents[2] / "packages/render/src/eva/eva-ports.json"

# 32 rig voxels per metre. +Y runs toward the helmet, +Z away from the spine.
# Author both shoulder units in one mesh to keep them one draw per suit.
mesh = bmesh.new()
jets = []


def profile(origin, axis, loops, sides=8):
    axis = Vector(axis).normalized()
    u = Vector((0, 0, 1)).cross(axis).normalized()
    v = axis.cross(u)
    previous = None
    for along, radius, color in loops:
        center = Vector(origin) + along * axis
        ring = []
        for i in range(sides):
            a = (i + .5) * 2 * pi / sides
            ring.append(mesh.verts.new(center + radius * (u * cos(a) + v * sin(a))))
        if previous:
            for i in range(sides):
                face = mesh.faces.new((previous[i-1], previous[i], ring[i], ring[i-1]))
                face.material_index = color
        else:
            mesh.faces.new(ring[::-1]).material_index = 0
        previous = ring
    mesh.faces.new(ring).material_index = 0
    return list(center)


# socket.back is at (0, -5, 32) of the rest pose, so a point (x, y, z) of the pack is
# (x, z - 32, -y - 5) here, less the DROP and SLIM of the pack. The clamps, tanks and main nozzles are in `jetpack` of crew_pack_shapes.py.
for side in [-1, 1]:
    # Reinforced collar on a short outrigger from the clamp outside each tank.
    profile((side * 9.0, -3.4, 6.2), (side, 0, .93), [
        (0, 1.6, 0), (2.6, 1.6, 1), (2.6, 1.3, 0), (6.2, 1.3, 2)
    ])
    # Small side jet at the foot of the tank.
    aft = profile((side * 8.5, -10.3, 6.2), (side, 0, 0), [
        (0, 1.5, 0), (1.1, 1.5, 1), (1.1, 1.2, 2), (1.7, 1.35, 2),
        (1.7, .95, 1), (1.5, .85, 4),
    ])
    axis = (side * .2, 1, .04)
    throat = profile((side * 14.2, -3.4, 10.6), axis, [
        (-3, 1.5, 0), (-2.5, 2.25, 2), (-1.5, 2.25, 1), (-1, 2.25, 3),
        (1.4, 2.25, 1), (1.7, 1.7, 2), (2.5, 1.95, 0), (3, 2.15, 2),
        (3, 1.55, 1), (2.6, 1.35, 4),
    ])
    jets.extend([
        dict(bank="brake", side=side, origin=throat, axis=axis),
        dict(bank="forward", side=side, origin=(side * 4.2, -15.3, 7.4),
             axis=(side * .05, -1, .15)),
        dict(bank="fore-side", side=side, origin=(side * 16.25, -3.4, 10.6),
             axis=(side, 0, 0)),
        dict(bank="aft-side", side=side, origin=aft, axis=(side, 0, 0)),
    ])

mesh.normal_update()
mesh.verts.index_update()
bmesh.ops.triangulate(mesh, faces=list(mesh.faces))
result = {
    "points": [[round(c, 4) for c in vertex.co] for vertex in mesh.verts],
    "faces": [[*[v.index for v in f.verts], f.material_index] for f in mesh.faces],
    "colors": ["#191d32", "#ced9e8", "#545d79", "#ff9225", "#45dfff"],
    "jets": jets
}
OUT.write_text(json.dumps(result) + "\n")
mesh.free()
