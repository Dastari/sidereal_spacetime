"""Look renders: blender -b -t 2 -P render.py -- <drone|all> <view> <out.png> [state] [frame/total]

Views: hero (three quarter), top (the game's high camera), front, side, back.
States: calm, aim, fire, damaged, wreck.
"""

import json
import sys
from math import cos, pi, radians, sin, tan
from pathlib import Path

import bpy
from mathutils import Euler, Matrix, Vector

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "station_kit")]
import designs  # noqa: E402
from themes import FINISH, lin  # noqa: E402

PAINT = dict(primary="#d9d7d0", secondary="#3b4150", trim="#565d6d", metal="#9aa3b5", dark="#12151d", emit_a="#ff8a1e")
INTENT = dict(calm=("#2fa8ff", 1.0), aim=("#ffea00", 1.2), fire=("#ff0a04", 1.35), damaged=("#ffea00", 1.2), wreck=("#20262f", 0.0))


def material(name, colour, slot, strength=0.0, shade=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree.nodes["Principled BSDF"]
    rough, metal, coat = FINISH[slot]
    rgb = tuple(c * shade for c in lin(colour))
    n.inputs["Base Color"].default_value = (0, 0, 0, 1) if slot == "emit_b" and strength else (*rgb, 1)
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
    mats = {s: material(f"{key}.{s}", c, s, 0.8 * (state != "wreck") if s == "emit_a" else 0) for s, c in PAINT.items()}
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
    m.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.5
    m.node_tree.nodes["Principled BSDF"].inputs["Coat Weight"].default_value = 0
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
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.13, 0.145, 0.19, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.9
    sc.world = w


def lamp(loc, target, watts, colour, size):
    d = bpy.data.lights.new("l", "AREA")
    d.energy, d.color, d.size = watts, colour, size
    o = bpy.data.objects.new("l", d)
    o.location = loc
    o.visible_glossy = size < 1  # large lamps would show as squares in the floor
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


def person(at, yaw=0.0):
    """A plain 1.8 m figure, only for scale."""
    from solids import Part

    p = Part("person")
    for s in (-1, 1):
        p.loft("trim", [(0.0, [(s * 0.10 + x, y + 0.03) for x, y in designs.cut(0.12, 0.28, 0.03)]), (0.10, [(s * 0.10 + x, y) for x, y in designs.cut(0.13, 0.15, 0.03)]),
                        (0.86, [(s * 0.095 + x, y) for x, y in designs.cut(0.17, 0.19, 0.04)])], bevel=0.02)
        p.loft("trim", [(0.80, [(s * 0.29 + x, y + 0.04) for x, y in designs.cut(0.09, 0.10, 0.02)]), (1.42, [(s * 0.25 + x, y) for x, y in designs.cut(0.13, 0.14, 0.03)])], bevel=0.02)
    p.loft("trim", [(0.82, designs.cut(0.34, 0.21, 0.05)), (1.10, designs.cut(0.31, 0.20, 0.05)), (1.38, designs.cut(0.42, 0.24, 0.06)), (1.50, designs.cut(0.22, 0.16, 0.05))], bevel=0.02)
    p.loft("trim", [(1.52, designs.cut(0.15, 0.17, 0.05)), (1.66, designs.cut(0.21, 0.24, 0.06)), (1.80, designs.cut(0.14, 0.16, 0.05))], bevel=0.03)
    me = p.mesh()
    for i in range(len(me.materials)):
        me.materials[i] = material("person", "#6d7585", "trim")
    o = bpy.data.objects.new("person", me)
    o.location, o.rotation_euler = at, (0, 0, yaw)
    bpy.context.collection.objects.link(o)


def arena(out, width=1920, height=1080, samples=24, half=9.0):
    """The Proving Ground floor through the game's own camera: 35.264 degrees, fov 0.5,
    `half` metres from the middle to the top of the screen. Three rows: calm, aiming, about to fire."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    stage()
    for row, state in ((-5.2, "calm"), (0.0, "aim"), (5.2, "fire")):
        for i, k in enumerate(designs.ALL):
            build(k, at=((2 - i) * 4.6, row, 0), yaw=radians((-35, 20, -15, 40, -20)[i]), state=state, spin=0.3 + i)
        person((11.2, row, 0), radians(-20))
    for x in (-9, 0, 9):
        for y in (-5, 4):
            lamp((x + 1.5, y + 3.0, 7.5), (x, y, 0.8), 900, (1.0, 0.95, 0.88), 3.0)
    lamp((0, -12, 6), (0, 0, 1), 700, (0.6, 0.75, 1.0), 5.0)
    camera((0, 0, 0.8), float(half) / tan(0.25), 0, 35.264, 60)
    cam = sc.camera.data
    cam.sensor_fit, cam.angle_y = "VERTICAL", 0.5
    render_setup(int(width), int(height), samples)
    sc.render.filepath = out
    bpy.ops.render.render(write_still=True)


def lineup(out, state="calm", frames="", width=1800, samples=24, elevation=34):
    """All five beside a person, at their true heights, from the game's side. `a:b/n` renders turntable frames."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    stage()
    place = dict(scout=-2.75, trooper=-1.45, shield=0.10, sniper=1.62, brute=3.50)
    roots = [build(k, at=(-x, 0, 0), yaw=radians(-28 if k != "sniper" else -52), state=state)[1] for k, x in place.items()]
    person((3.95, 0, 0), radians(-12))
    for x in (-3.4, 0.0, 3.4):
        lamp((x + 0.8, 3.2, 4.2), (x, 0, 1.1), 330, (1.0, 0.95, 0.88), 1.8)
        lamp((x + 1.6, -2.8, 3.0), (x, 0, 1.1), 260, (1.0, 0.68, 0.36), 1.0)
        lamp((x - 1.6, -2.6, 2.4), (x, 0, 1.1), 150, (0.5, 0.7, 1.0), 1.0)
    camera((-0.10, 0, 0.98), 19.0, 0, float(elevation), 72)
    render_setup(int(width), int(int(width) * 0.36), samples)
    if not frames:
        sc.render.filepath = out
        bpy.ops.render.render(write_still=True)
        return
    span, n = frames.split("/")
    a, b = map(int, span.split(":"))
    base = [r.rotation_euler.z for r in roots]
    fans = [o for o in sc.objects if o.name.startswith("fan.")]
    for i in range(a, b):
        for r, z in zip(roots, base):
            r.rotation_euler.z = z + 2 * pi * i / int(n)
        for f in fans:
            f.rotation_euler.z = 0.3 + i * 0.9
        sc.render.filepath = f"{out}{i:03d}.png"
        bpy.ops.render.render(write_still=True)


def render_setup(w, h, samples):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.samples, sc.cycles.use_denoising = int(samples), True
    sc.cycles.sample_clamp_indirect, sc.cycles.caustics_reflective = 2.0, False
    sc.cycles.max_bounces = 5
    sc.render.use_persistent_data = True
    sc.render.resolution_x, sc.render.resolution_y = w, h
    # The game shows its lights in their own colour; AgX would wash red to pink.
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.exposure = -0.35


def main(key, view, out, state="calm", turn="", size=480, samples=24):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    stage()
    yaw, spin = 0.0, 0.3
    if turn:
        i, n = map(int, turn.split("/"))
        yaw, spin = 2 * pi * i / n, 0.3 + i * 0.9
    d, _ = build(key, yaw=yaw, state=state, spin=spin)
    h = 0.42 if state == "wreck" else d["hover"]
    lamp((1.6, 2.6, h + 2.6), (0, 0, h), 230, (1.0, 0.95, 0.88), 1.6)
    lamp((-2.8, 1.4, h + 1.0), (0, 0, h), 110, (0.62, 0.76, 1.0), 2.0)
    lamp((-1.4, -2.6, h + 1.6), (0, 0, h), 190, (1.0, 0.68, 0.36), 1.0)
    lamp((2.2, -2.2, h + 1.2), (0, 0, h), 130, (0.5, 0.7, 1.0), 1.0)
    az, el, lens = VIEWS[view]
    aim = (0, 0.12 if key == "sniper" and not turn else 0, h - 0.02)
    camera(aim, SPAN[key] * lens / 36 * (1.55 if view == "top" else 1.12), az, el, lens)
    render_setup(int(size), int(size), samples)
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
    elif args[0] == "arena":
        arena(*args[1:])
    elif args[0] == "lineup":
        lineup(*args[1:])
    else:
        main(*args)
