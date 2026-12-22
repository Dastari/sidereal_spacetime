"""Parts sheet: every kit piece in its own cell with name, size and triangle count.

blender -b --factory-startup -P sheet.py -- OUT.png --kit KIT [--samples 16] [--cell 200]
Writes OUT.png (pieces only) and OUT.json (cell positions); label.py adds the text."""

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True

import corner  # noqa: E402
import render  # noqa: E402
from export import GROUPS as RELEASED  # noqa: E402

GROUPS = (
    ("Floors", ("floor.",)), ("Floor print", ("route.", "mark.")), ("Walls and columns", ("wall.", "window.", "column.", "pipe.", "lamp.wall", "bracket")),
    ("Doors, fronts, lift, stair", ("door.", "leaf.", "jamb.", "front.", "portal.", "shop.", "lift.", "stair.", "deck.")),
    ("Signs and print", ("sign.", "frame.", "print.", "badge", "banner", "poster", "kiosk.map", "neon.")),
    ("Shops", ("case.", "shelf.", "locker.", "counter.", "screen.", "stool", "lamp.", "kitchen", "menu", "kiosk.", "stock.")),
    ("Street and planting", ("bench", "bin", "robot", "crate", "trolley", "planter", "plant.", "tree")), ("Roof and hull", ("roof.", "hull.")),
)


PARTS = (
    ("Floors", ("floor.",)), ("Walls, windows and posts", ("face.wall", "face.tall", "face.low", "face.case", "face.rib", "face.window", "face.glass", "post.")),
    ("Equipment in the wall", ("bay.", "face.")), ("Doors: frames, one half per room", ("face.portal", "face.jamb", "desk.front")), ("Doors: moving panels", ("leaf.",)),
    ("Rails and deck edges", ("rail.", "edge.")), ("Stairs, lifts, airlocks, scanners", ("stair.", "lift.", "cab.", "hoist.", "gate.", "button.", "airlock.")),
    ("Power, pipes and plinths", RELEASED["services"]), ("Outer wall", ("hull.",)), ("Print on the outer wall", ("decal.",)), ("Roofs", ("roof.",)),
    ("Docks, masts and platforms", RELEASED["docks"]),
)


def part(name):
    """The most exact key wins."""
    return max(((len(k), -i) for i, (_, keys) in enumerate(PARTS) for k in keys if name.startswith(k)), default=(0, 0))[1] * -1


def group(name):
    if name.startswith("print.roof"):
        return 7
    if name.startswith(("floor.code", "floor.name")):
        return 1
    return next((i for i, (_, keys) in enumerate(GROUPS) if name.startswith(keys)), len(GROUPS))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out", type=Path)
    ap.add_argument("--kit", required=True, type=Path)
    ap.add_argument("--samples", type=int, default=16)
    ap.add_argument("--cell", type=int, default=200)
    ap.add_argument("--columns", type=int, default=14)
    ap.add_argument("--released", action="store_true", help="only the pieces the game loads")
    ap.add_argument("--faction", default="federation")
    a = ap.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    __import__("addon_utils").enable("cycles")
    manifest = [p for p in json.loads((HERE / "pieces.json").read_text())["pieces"] if p["id"] != "room.lid"]
    if a.released:
        keys = tuple(k for group_ in RELEASED.values() for k in group_)
        manifest = [p for p in manifest if p["id"].startswith(keys)]
    paint = {}
    for scene in ("corner", "roof"):
        for r in corner.build(scene):
            paint.setdefault(r[0], r[5])
    with bpy.data.libraries.load(str(a.kit / "kit.blend")) as (src, dst):
        dst.meshes = [p["id"] for p in manifest]
    meshes = {m.name: m for m in dst.meshes}
    get, _ = render.materials(a.faction)
    get_slot = lambda m: m.name.split(".", 1)[1]
    beta, orbit = math.radians(32), 0.55
    back = Vector((-math.sin(orbit) * math.cos(beta), -math.cos(orbit) * math.cos(beta), math.sin(beta)))
    right = Vector((math.cos(orbit), -math.sin(orbit), 0))
    up = back.cross(right)
    cells, col, row, last = [], 0, 0, None
    heads = []
    sort, titles = (part, PARTS) if a.released else (group, GROUPS)
    for p in sorted(manifest, key=lambda p: (sort(p["id"]), p["id"].split(".")[0])):
        g = sort(p["id"])
        if g != last:
            row, col, last = row + (1 if last is not None and col else 0), 0, g
            heads.append((row, titles[g][0]))
        if col == a.columns:
            row, col = row + 1, 0
        cells.append((p, col, row))
        col += 1
    rows = row + 1
    floor = bpy.data.materials.new("card")
    for p, c, r in cells:
        me = meshes[p["id"]]
        lo, hi = map(Vector, p["bounds"])
        pts = [Vector((x, y, z)) for x in (lo.x, hi.x) for y in (lo.y, hi.y) for z in (lo.z, hi.z)]
        w = max(v.dot(right) for v in pts) - min(v.dot(right) for v in pts)
        h = max(v.dot(up) for v in pts) - min(v.dot(up) for v in pts)
        s = min(0.84 / max(w, 0.05), 0.62 / max(h, 0.05), 1.2)
        ob = bpy.data.objects.new(p["id"], me)
        centre = (lo + hi) / 2
        ob.matrix_world = Matrix.Translation(right * (c + 0.5) - up * (r + 0.42)) @ Matrix.Scale(s, 4) @ Matrix.Translation(-centre)
        bpy.context.scene.collection.objects.link(ob)
        for slot, m in zip(ob.material_slots, me.materials):
            slot.link = "OBJECT"
            name, _, fixed = get_slot(m).partition("@")
            slot.material = get(fixed or paint.get(p["id"], "faction" if not p["id"].startswith("neon") else "neon:red"), name)
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new("w")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes["Background"]
    bg.inputs[0].default_value, bg.inputs[1].default_value = (0.55, 0.62, 0.75, 1), 0.55
    sun = bpy.data.lights.new("s", "SUN")
    sun.energy, sun.angle = 3.2, 0.3
    so = bpy.data.objects.new("s", sun)
    so.rotation_euler = Vector((0.75, 0.35, -1)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(so)
    cam = bpy.data.cameras.new("c")
    cam.type, cam.clip_end = "ORTHO", 500
    cam.ortho_scale = max(a.columns, rows)
    co = bpy.data.objects.new("c", cam)
    mid = right * (a.columns / 2) - up * (rows / 2)
    co.matrix_world = Matrix.Translation(mid + back * 60) @ Matrix((right, up, back)).transposed().to_4x4()
    scene.collection.objects.link(co)
    scene.camera = co
    a.out.with_suffix(".json").write_text(json.dumps(dict(cell=a.cell, columns=a.columns, rows=rows, heads=heads,
        cells=[dict(id=p["id"], c=c, r=r, triangles=p["triangles"], bounds=p["bounds"]) for p, c, r in cells])))
    render.output(a.out, (a.columns * a.cell, rows * a.cell), a.samples, glow=False, transparent=True)


if __name__ == "__main__":
    main()
