"""Look renders: blender -b -t 2 -P render.py -- <drone|all> <view> <out.png> [state] [frame/total]

Views: hero (three quarter), top (the game's high camera), front, side, back.
States: calm, aim, fire, damaged, wreck.
"""

import json
import sys
from math import cos, pi, radians, sin
from pathlib import Path

import bpy
from mathutils import Euler, Matrix, Vector

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "station_kit")]
import designs  # noqa: E402
from themes import FINISH, lin  # noqa: E402

PAINT = dict(primary="#d9d7d0", secondary="#3b4150", trim="#565d6d", metal="#9aa3b5", dark="#12151d", emit_a="#ffae42")
INTENT = dict(calm=("#8fd8ff", 3.0), aim=("#ffc21a", 8.0), fire=("#ff2d1a", 16.0), damaged=("#ffc21a", 4.0), wreck=("#20262f", 0.0))


def material(name, colour, slot, strength=0.0, shade=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree.nodes["Principled BSDF"]
    rough, metal, coat = FINISH[slot]
    rgb = tuple(c * shade for c in lin(colour))
    n.inputs["Base Color"].default_value = (*rgb, 1)
    n.inputs["Roughness"].default_value = rough
    n.inputs["Metallic"].default_value = metal
    n.inputs["Coat Weight"].default_value = coat
    if strength:
        n.inputs["Emission Color"].default_value = (*rgb, 1)
        n.inputs["Emission Strength"].default_value = strength
    return m


def build(key, at=(0, 0, 0), yaw=0.0, state="calm", spin=0.0):
    d = designs.ALL[key]()
    root = bpy.data.objects.new(key, None)
    bpy.context.collection.objects.link(root)
    hover = d["hover"] * (0.24 if state == "wreck" else 1)
    root.location = (at[0], at[1], at[2] + hover)
    lean = {"damaged": (radians(-7), radians(9)), "wreck": (radians(14), radians(-23))}.get(state, (0, 0))
    root.rotation_euler = Euler((lean[0], lean[1], yaw), "XYZ")
    colour, power = INTENT[state]
    mats = {s: material(f"{key}.{s}", c, s, 5.0 * (state != "wreck") if s == "emit_a" else 0) for s, c in PAINT.items()}
    mats["accent"] = material(f"{key}.accent", designs.ACCENT[key], "accent")
    mats["emit_b"] = material(f"{key}.emit_b", colour, "emit_b", power)
    made = {}
    for p in d["parts"]:
        gone = ("shed" in p.tags and state in ("damaged", "wreck")) or ("wreck" in p.tags and state == "wreck")
        me = p.mesh()
        for i, m in enumerate(me.materials):
            me.materials[i] = mats[m.name.split(".")[1]]
        ob = bpy.data.objects.new(p.name, me)
        bpy.context.collection.objects.link(ob)
        if gone:  # the lost panel lies on the deck beside it
            ob.location = (at[0] + 0.62, at[1] + 0.42 - 0.5 * ("wreck" in p.tags), at[2] + 0.02 - min(v.co.z for v in me.vertices))
            ob.rotation_euler = (0, radians(6), yaw + 1.1)
            continue
        ob.parent = made[p.parent] if p.parent else root
        ob.location = p.pivot
        if "spin" in p.tags:
            ob.rotation_euler.z = spin
        if state == "wreck" and p.name in ("pod.r", "pod.fr", "guard.r"):
            ob.rotation_euler = (0.5, 0.4, 0)
        made[p.name] = ob
    return d, root


def stage():
    sc = bpy.context.scene
    floor = bpy.data.meshes.new("floor")
    floor.from_pydata([(-20, -20, 0), (20, -20, 0), (20, 20, 0), (-20, 20, 0)], [], [(0, 1, 2, 3)])
    m = material("floor", "#2b303b", "secondary")
    m.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.42
    floor.materials.append(m)
    sc.collection.objects.link(bpy.data.objects.new("floor", floor))
    seam = bpy.data.meshes.new("seam")
    v, f = [], []
    for i in range(-6, 7):
        for a, b, c, e in ((i * 2 - 0.012, -12, i * 2 + 0.012, 12), (-12, i * 2 - 0.012, 12, i * 2 + 0.012)):
            f.append(tuple(range(len(v), len(v) + 4)))
            v += [(a, b, 0.002), (c, b, 0.002), (c, e, 0.002), (a, e, 0.002)]
    seam.from_pydata(v, [], f)
    seam.materials.append(material("seam", "#0b0d12", "dark"))
    so = bpy.data.objects.new("seam", seam)
    so.location = (1, 1, 0)
    sc.collection.objects.link(so)
    w = bpy.data.worlds.new("w")
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.05, 0.06, 0.09, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.9
    sc.world = w


def lamp(loc, target, watts, colour, size):
    d = bpy.data.lights.new("l", "AREA")
    d.energy, d.color, d.size = watts, colour, size
    o = bpy.data.objects.new("l", d)
    o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(o)


def camera(target, dist, az, el, lens):
    """az 0 looks at the drone's face."""
    a, e = radians(az), radians(el)
    loc = Vector(target) + Vector((sin(a) * cos(e), cos(a) * cos(e), sin(e))) * dist
    c = bpy.data.cameras.new("c")
    c.lens = lens
    o = bpy.data.objects.new("c", c)
    o.location = loc
    o.rotation_euler = (Vector(target) - loc).to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(o)
    bpy.context.scene.camera = o


VIEWS = dict(hero=(35, 22, 60), top=(35, 55, 60), front=(0, 6, 60), side=(90, 6, 60), back=(200, 28, 60))
SPAN = dict(scout=1.15, trooper=1.45, shield=1.45, sniper=2.2, brute=1.95)


def main(key, view, out, state="calm", turn="", size=480, samples=48):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    stage()
    yaw, spin = 0.0, 0.3
    if turn:
        i, n = map(int, turn.split("/"))
        yaw, spin = 2 * pi * i / n, 0.3 + i * 0.9
    d, _ = build(key, yaw=yaw, state=state, spin=spin)
    h = 0.42 if state == "wreck" else d["hover"]
    lamp((1.6, 2.6, h + 2.6), (0, 0, h), 170, (1.0, 0.95, 0.88), 1.6)
    lamp((-2.8, 1.4, h + 1.0), (0, 0, h), 60, (0.62, 0.76, 1.0), 2.0)
    lamp((-1.4, -2.6, h + 1.6), (0, 0, h), 130, (1.0, 0.68, 0.36), 0.8)
    lamp((2.2, -2.2, h + 1.2), (0, 0, h), 80, (0.5, 0.7, 1.0), 0.8)
    az, el, lens = VIEWS[view]
    aim = (0, 0.12 if key == "sniper" and not turn else 0, h - 0.02)
    camera(aim, SPAN[key] * lens / 36 * 1.28, az, el, lens)
    sc.render.engine = "CYCLES"
    sc.cycles.samples, sc.cycles.use_denoising = int(samples), False
    sc.cycles.sample_clamp_indirect, sc.cycles.caustics_reflective = 2.0, False
    sc.cycles.max_bounces = 5
    sc.render.resolution_x = sc.render.resolution_y = int(size)
    sc.view_settings.view_transform = "AgX"
    sc.view_settings.look = "AgX - Medium High Contrast"
    sc.render.filepath = out
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1 :]
    if args[0] == "report":
        rows = []
        for k, f in designs.ALL.items():
            d = f()
            rows.append(dict(id=k, parts=len(d["parts"]), triangles=sum(p.report()["triangles"] for p in d["parts"])))
        print(json.dumps(rows))
    else:
        main(*args)
