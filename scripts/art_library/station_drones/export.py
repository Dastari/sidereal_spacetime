"""Game export: blender -b -P export.py -- <folder> [builder]     only drones whose name starts so

One GLB per drone. Every part is a node with its pivot; its solids share one mesh
whose UVs only point at a paint slot (u = (slot + 0.5) / 8), so the game draws all
drones of a type with one material and paints them itself. The intent light of a part
is a second mesh, `<part>.light`. `<part>.body1` and `<part>.light1` are the same for
the far view. Tags are written as the node's extras.
"""

import json
import sys
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "station_kit")]
import designs  # noqa: E402
import utility  # noqa: E402
from solids import Part  # noqa: E402

SLOTS = ["primary", "secondary", "trim", "metal", "dark", "accent", "emit_a", "emit_b"]


def split(me, keep, name):
    """Copy of `me` with only the faces whose slot is in `keep`, painted by UV."""
    slot_of = [SLOTS.index(m.name.split(".")[1]) for m in me.materials]
    verts, faces, normals, slots, seen = [], [], [], [], {}
    corner = me.corner_normals
    for p in me.polygons:
        slot = slot_of[p.material_index]
        if slot not in keep:
            continue
        face = []
        for li in p.loop_indices:
            n = tuple(round(c, 3) for c in corner[li].vector)
            at = me.vertices[me.loops[li].vertex_index].co[:]
            # Neighbours share the corner where they shine alike.
            key = (tuple(round(c, 5) for c in at), slot, n)
            if key not in seen:
                seen[key] = len(verts)
                verts.append(at)
                normals.append(n)
                slots.append(slot)
            face.append(seen[key])
        if len(set(face)) == len(face):
            faces.append(face)
    if not faces:
        return None
    out = bpy.data.meshes.new(name)
    out.from_pydata(verts, [], faces)
    uv = out.uv_layers.new(name="paint")
    for loop in out.loops:
        uv.data[loop.index].uv = ((slots[loop.vertex_index] + 0.5) / len(SLOTS), 0.5)
    for p in out.polygons:
        p.use_smooth = True
    out.normals_split_custom_set_from_vertices(normals)
    return out


def same(me):
    """Equal for two meshes with the same faces: they are written once."""
    return (tuple(tuple(round(c, 5) for c in v.co) for v in me.vertices), tuple(tuple(p.vertices) for p in me.polygons), tuple(round(d.uv[0], 4) for d in me.uv_layers[0].data))


def main(folder, only=""):
    rows = {}
    for key, make in {**designs.ALL, **utility.ALL}.items():
        if not key.startswith(only):
            continue
        shared = {}
        bpy.ops.wm.read_factory_settings(use_empty=True)
        Part.far = True
        far = {p.name: p for p in make()["parts"]}
        Part.far = False
        d = make()
        root = bpy.data.objects.new(key, None)
        bpy.context.collection.objects.link(root)
        mat = {n: bpy.data.materials.new(n) for n in ("drone-paint", "drone-light")}
        made, triangles = {}, [0, 0]
        for p in d["parts"]:
            node = bpy.data.objects.new(p.name, None)
            bpy.context.collection.objects.link(node)
            node.parent = made[p.parent] if p.parent else root
            node.location = p.pivot
            node["tags"] = " ".join(p.tags)
            made[p.name] = node
            for level, part in enumerate((p, far[p.name])):
                if not part.verts:
                    continue
                source = part.mesh()
                for kind, keep in (("body", range(7)), ("light", [7])):
                    name = f"{p.name}.{kind}" + ("1" if level else "")
                    me = split(source, keep, name)
                    if not me:
                        continue
                    me.materials.append(mat["drone-paint" if kind == "body" else "drone-light"])
                    me = shared.setdefault((kind, same(me)), me) if key in utility.ALL else me
                    ob = bpy.data.objects.new(name, me)
                    bpy.context.collection.objects.link(ob)
                    ob.parent = node
                    me.calc_loop_triangles()
                    triangles[level] += len(me.loop_triangles)
        part, muzzle = d["muzzle"]
        root["hover"], root["radius"] = d["hover"], d["radius"]
        tip = bpy.data.objects.new("muzzle", None)
        bpy.context.collection.objects.link(tip)
        tip.parent, tip.location = made[part], muzzle
        path = Path(folder) / f"{key}.glb"
        bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", export_yup=True, export_extras=True, export_animations=False, export_skins=False, export_morph=False)
        rows[key] = dict(triangles=triangles, parts=len(d["parts"]), bytes=path.stat().st_size)
    print(json.dumps(rows))


if __name__ == "__main__":
    main(*sys.argv[sys.argv.index("--") + 1 :])
