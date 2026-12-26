"""The small lamp that is clipped to the side of a gun that has none of its own, and where it sits on each.

blender -b --factory-startup -noaudio -P scripts/art_library/gun_lamp/build.py [-- --check]

Its foot stands on the gun at x = 0 and it hangs out to +x; the glass looks ahead, along +y here and -z in the file. Its
materials are those of the guns, so it wears the colours of the gun it is on."""

import json
import struct
import sys
from math import cos, pi, sin
from pathlib import Path

import bmesh
import bpy
import numpy as np

ROOT = Path(__file__).resolve().parents[3]
CREW = ROOT / "assets/runtime/crew"
OUT = CREW / "gun-lamp-r001"
PLACES = ROOT / "packages/content/src/gun-lamp-places.json"
#: Outrider, Stockade and Escarp carry a lamp under the barrel already.
GUNS = "drover traverse bulkhead turnstile gantry sally culvert revet abutment sluice portcullis buttress barbican".split()
#: Of the clamp along the gun, and of the lamp on it.
FOOT, LENGTH = 0.044, 0.1
AXIS_X = 0.03


def part(slot, build, bevel, materials):
    mesh = bpy.data.meshes.new(slot)
    form = bmesh.new()
    build(form)
    bmesh.ops.recalc_face_normals(form, faces=form.faces)
    form.to_mesh(mesh)
    form.free()
    thing = bpy.data.objects.new(slot, mesh)
    bpy.context.collection.objects.link(thing)
    mesh.materials.append(materials[slot])
    if bevel:
        edge = thing.modifiers.new("edge", "BEVEL")
        edge.width, edge.segments, edge.limit_method, edge.angle_limit = bevel, 1, "ANGLE", 0.6
        edge.harden_normals = True
    return thing


def drum(rings, sides):
    """A turned shape round the axis of the lamp: (y, radius) from the back to the front."""

    def build(form):
        loops = [
            [form.verts.new((AXIS_X + r * cos(2 * pi * (n + 0.5) / sides), y, r * sin(2 * pi * (n + 0.5) / sides))) for n in range(sides)]
            for y, r in rings
        ]
        for a, b in zip(loops, loops[1:]):
            for n in range(sides):
                form.faces.new((a[n], a[(n + 1) % sides], b[(n + 1) % sides], b[n]))
        form.faces.new(loops[0])
        form.faces.new(loops[-1])

    return build


def box(x, y, z):
    def build(form):
        v = [form.verts.new((a, b, c)) for a in x for b in y for c in z]
        for f in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)):
            form.faces.new([v[i] for i in f])

    return build


def lamp():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    materials = {}
    for slot in ("dark", "suit_secondary", "emit"):
        materials[slot] = bpy.data.materials.new(slot)
    n, edge = 14, 0.0016
    back, front = -LENGTH / 2, LENGTH / 2
    part("dark", drum([(back, 0.0135), (front - 0.034, 0.0135), (front - 0.024, 0.0205), (front - 0.002, 0.0205), (front, 0.0185)], n), edge, materials)
    part("emit", drum([(front - 0.003, 0.0155), (front + 0.0012, 0.0155)], n), 0, materials)
    part("suit_secondary", box((-0.012, 0.02), (-FOOT / 2, FOOT / 2), (-0.011, 0.011)), edge, materials)
    part("suit_secondary", drum([(front - 0.019, 0.0222), (front - 0.011, 0.0222)], n), 0.001, materials)
    part("suit_secondary", drum([(-0.018, 0.0165), (0.0, 0.0165)], n), edge, materials)
    part("suit_secondary", drum([(back - 0.005, 0.0085), (back + 0.001, 0.0085)], n), 0.001, materials)
    bpy.ops.object.select_all(action="SELECT")
    bpy.context.view_layer.objects.active = bpy.context.scene.objects[0]
    bpy.ops.object.convert(target="MESH")
    bpy.ops.object.join()
    whole = bpy.context.object
    whole.name = whole.data.name = "gun-lamp.body"
    path = Path(bpy.app.tempdir) / "gun-lamp.glb"
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", export_yup=True, export_texcoords=False, export_animations=False)
    return dressed(path.read_bytes())


def split(block):
    size = struct.unpack("<I", block[12:16])[0]
    return json.loads(block[20 : 20 + size]), block[20 + size :]


def dressed(block):
    """The same file with the materials of the guns."""
    guns, _ = split((CREW / "military-guns-r001/items/stockade_ballistic.glb").read_bytes())
    by_slot = {m["extras"]["crew_slot"]: m for m in guns["materials"]}
    document, rest = split(block)
    document["materials"] = [by_slot[m["name"]] for m in document["materials"]]
    document["extensionsUsed"] = guns["extensionsUsed"]
    document["asset"].pop("generator", None)
    text = json.dumps(document, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    return struct.pack("<4sII", b"glTF", 2, 20 + len(text) + len(rest)) + struct.pack("<I4s", len(text), b"JSON") + text + rest


def points(path):
    """Points on the still surface of a gun, about each 4 mm, and where its muzzle and the other hand are."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    bpy.context.view_layer.update()
    cloud, sockets = [], {}
    for thing in bpy.context.scene.objects:
        if thing.name.startswith("socket."):
            sockets[thing.name[7:]] = np.array(thing.matrix_world.translation)
        if thing.type != "MESH":
            continue
        thing.data.calc_loop_triangles()
        corners = np.array([thing.matrix_world @ v.co for v in thing.data.vertices])
        for triangle in thing.data.loop_triangles:
            a, b, c = corners[list(triangle.vertices)]
            n = max(1, int(max(np.linalg.norm(b - a), np.linalg.norm(c - a)) / 0.004))
            u, v = np.meshgrid(np.arange(n + 1) / n, np.arange(n + 1) / n)
            inside = u + v <= 1.0001
            cloud.append(a + u[inside][:, None] * (b - a) + v[inside][:, None] * (c - a))
    return np.concatenate(cloud), sockets


def place(path):
    """The first flat piece of the right side behind the muzzle that is long enough for the foot and free for the lamp."""
    cloud, sockets = points(path)
    muzzle, hand = sockets["muzzle"], sockets["support"]
    best = None
    for back in np.arange(0.09, 0.34, 0.01):
        y = muzzle[1] - back
        for up in (0.0, -0.012, 0.012, -0.024):
            z = muzzle[2] + up
            near = cloud[(abs(cloud[:, 2] - z) < 0.011)]
            foot = [near[abs(near[:, 1] - y - o) < 0.006][:, 0].max(initial=-1) for o in (-0.018, -0.009, 0, 0.009, 0.018)]
            ahead = near[(near[:, 1] > y - 0.05) & (near[:, 1] < y + 0.09)][:, 0].max(initial=-1)
            side = max(foot)
            if min(foot) < 0.015:
                continue
            # Even under the foot, nothing before the lamp, on the broad part of the gun, and near the muzzle.
            cost = (side - min(foot)) * 60 + max(0, ahead - side - 0.004) * 80 + max(0, 0.03 - side) * 40 + back * 2 + abs(up) * 10
            if abs(y - hand[1]) < 0.07:
                cost += 1
            if best is None or cost < best[0]:
                best = (cost, [round(float(v), 4) for v in (side, z, -y)])
    return best[1]


def main():
    check, bad = "--check" in sys.argv, []
    files = {OUT / "gun_lamp.glb": lamp()}
    looks = json.loads((ROOT / "packages/content/src/gun-looks.catalog.json").read_text())["models"]
    places = {}
    for gun in GUNS:
        for mark in "1234":
            if mark == "3":
                path = next(p for p in (CREW / f"military-guns-r00{r}/items/{gun}_ballistic.glb" for r in (1, 2)) if p.exists())
            else:
                path = CREW / "gun-looks-r001" / looks[f"item.{gun}_ballistic"][mark]["lod0"]["file"]
            places[f"{gun}-ballistic.{mark}"] = place(path)
    files[PLACES] = (json.dumps(places, indent=2) + "\n").encode()
    for path, block in files.items():
        if not path.exists() or path.read_bytes() != block:
            bad.append(path.name)
            if not check:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(block)
        print("LAMP", path.name, len(block))
    if check:
        print("DIFFERENT" if bad else "SAME", bad)
        sys.exit(bool(bad))


main()
