"""Render the station sample with the game's deck camera and moulded-plastic finish.

blender -b --factory-startup -P render.py -- out.png --view game --faction federation --samples 24 --size 960x600
Private crew and stock props are optional and are never part of the kit.
"""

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

import groups  # noqa: E402
from themes import AMBER, EMBLEM, FINISH, FIXED, faction, public, works  # noqa: E402

# packages/render: camera.fov = 0.5 (vertical), RPG_BETA = acos(1/sqrt 3), default orbit 0.45.
FOV = 0.5
ELEVATION = math.pi / 2 - math.acos(1 / math.sqrt(3))
ORBIT = 0.45
WARM, COOL, BEAM = (1.0, 0.70, 0.42), (0.78, 0.89, 1.0), FIXED["tractor"]["emit_a"]

VIEWS = {  # target, half height at the target, orbit, elevation, fov
    "game": ((12.6, 9.9, 0.8), 9.7, ORBIT, ELEVATION, FOV),
    "low": ((9.6, 12.0, 1.75), 3.5, 0.42, math.radians(10), 0.62),
    "top": ((13.5, 9.3, 0), 11.0, 0.0, math.radians(89.9), 0.2),
    "floor": ((9.6, 4.8, 0.0), 3.0, ORBIT, math.radians(38), FOV),
    "wall": ((4.0, 19.0, 2.7), 3.0, 0.20, math.radians(24), FOV),
    "roof": ((13.6, 8.2, 0.0), 13.0, ORBIT, ELEVATION, FOV),
    "flight": ((13.6, 8.2, 0.0), 18.0, ORBIT, ELEVATION, FOV),
    "structure": ((10.3, 5.0, 0.6), 7.2, ORBIT, ELEVATION, FOV),
    "works": ((10.3, 5.0, 0.4), 7.2, ORBIT, ELEVATION, FOV),
    "ways": ((10.0, 6.5, 1.2), 8.6, ORBIT, ELEVATION, FOV),
    "hullfar": ((32.0, 5.0, 3.0), 34.0, ORBIT, ELEVATION, FOV),
    "hull": ((32.0, 3.0, 2.0), 19.0, ORBIT, ELEVATION, FOV),
    "hullnear": ((15.0, -0.3, 3.2), 5.2, 0.35, math.radians(20), FOV),
    "roofs": ((36.0, 30.0, 0.0), 34.0, ORBIT, ELEVATION, FOV),
    "docks": ((38.0, -5.5, 0.0), 19.0, ORBIT, ELEVATION, FOV),
    "cargo": ((49.0, 0.5, 1.0), 13.0, ORBIT, ELEVATION, FOV),
    "cargoidle": ((49.0, 0.5, 1.0), 13.0, ORBIT, ELEVATION, FOV),
    "gate": ((4.0, -4.0, 4.0), 13.0, ORBIT, ELEVATION, FOV),
    "gatenear": ((13.0, 0.0, 4.0), 6.5, ORBIT, ELEVATION, FOV),
    "dockside": ((16.0, -4.0, 1.6), 7.5, ORBIT, ELEVATION, FOV),
    "cargoinside": ((47.0, 5.0, 0.6), 8.6, ORBIT, ELEVATION, FOV),
    "roofnear": ((20.0, 10.0, 0.0), 11.0, ORBIT, ELEVATION, FOV),
    "shop": ((3.9, 14.5, 1.5), 3.4, 0.40, math.radians(30), FOV),
}


def materials(name, inside=False):
    cache, themes = {}, {"faction": public(faction(name), name) if inside else faction(name), "works": works(faction(name), name), **FIXED}

    def get(paint, slot):
        key = (paint, slot)
        if key in cache:
            return cache[key]
        t = themes[paint]
        m = bpy.data.materials.new(f"{paint}/{slot}")
        m.use_nodes = True
        nt = m.node_tree
        b = nt.nodes["Principled BSDF"]
        rough, metal, coat = FINISH[slot]
        b.inputs["Roughness"].default_value, b.inputs["Metallic"].default_value = rough, metal
        b.inputs["Coat Weight"].default_value, b.inputs["Coat Roughness"].default_value = coat, 0.2
        b.inputs["IOR"].default_value = 1.46
        shade = nt.nodes.new("ShaderNodeVertexColor")
        shade.layer_name = "COLOR_0"
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
        mix.inputs["Factor"].default_value = 1
        mix.inputs[6].default_value = (*t[slot], 1)
        nt.links.new(shade.outputs["Color"], mix.inputs[7])
        if slot.startswith("emit"):
            b.inputs["Base Color"].default_value = (0.01, 0.01, 0.01, 1)
            nt.links.new(mix.outputs[2], b.inputs["Emission Color"])
            b.inputs["Emission Strength"].default_value = t["strength"][slot]
        else:
            nt.links.new(mix.outputs[2], b.inputs["Base Color"])
        if slot == "glass":
            b.inputs["Alpha"].default_value = 0.055
        if slot == "metal":
            # Brushed plate: the game's panel coating varies gloss the same way.
            uv = nt.nodes.new("ShaderNodeTexCoord")
            noise = nt.nodes.new("ShaderNodeTexNoise")
            noise.inputs["Scale"].default_value, noise.inputs["Detail"].default_value = 1.3, 6
            ramp = nt.nodes.new("ShaderNodeMapRange")
            ramp.inputs["From Min"].default_value, ramp.inputs["From Max"].default_value = 0.3, 0.7
            ramp.inputs["To Min"].default_value, ramp.inputs["To Max"].default_value = 0.17, 0.34
            geo = nt.nodes.new("ShaderNodeNewGeometry")
            nt.links.new(geo.outputs["Position"], noise.inputs["Vector"])
            nt.links.new(noise.outputs["Fac"], ramp.inputs["Value"])
            nt.links.new(ramp.outputs["Result"], b.inputs["Roughness"])
            nt.nodes.remove(uv)
        cache[key] = m
        return m

    return get, themes


def place(rows, name, kit, lights=True, inside=False):
    """Lay out built kit pieces. `kit` is the folder written by build.py."""
    get, themes = materials(name, inside)
    manifest = {p["id"]: p for p in json.loads((HERE / "pieces.json").read_text())["pieces"]}
    fixtures = json.loads((Path(kit) / "fixtures.json").read_text())
    wanted = sorted({"badge." + EMBLEM[name] if r[0] == "badge" else r[0] for r in rows})
    with bpy.data.libraries.load(str(Path(kit) / "kit.blend")) as (src, dst):
        missing = [w for w in wanted if w not in src.meshes]
        assert not missing, missing
        dst.meshes = list(wanted)
    meshes = dict(zip(wanted, dst.meshes))
    scene = bpy.context.scene
    stats = dict(placed=0, triangles=0, pieces=set())
    for i, (piece, x, y, z, turn, paint, scale, tilt, local) in enumerate(rows):
        if piece == "badge":
            piece = "badge." + EMBLEM[name]
        me = meshes[piece]
        ob = bpy.data.objects.new(f"{i:03d} {piece}", me)
        ob.matrix_world = (
            Matrix.Translation((x, y, z)) @ Matrix.Rotation(turn * math.pi / 2, 4, "Z")
            @ Matrix.Rotation(-tilt, 4, "X") @ Matrix.Translation(local)
            @ Matrix.Diagonal((*(scale if isinstance(scale, tuple) else (scale,) * 3), 1))
        )
        scene.collection.objects.link(ob)
        for k, s in enumerate(ob.material_slots):
            s.link = "OBJECT"
            slot, _, fixed = me.materials[k].name.split(".", 1)[1].partition("@")
            s.material = get(fixed or paint, slot)
        stats["placed"] += 1
        stats["triangles"] += manifest[piece.removesuffix(".off")]["triangles"]
        stats["pieces"].add(piece)
        if lights:
            for l in fixtures.get(piece, ()):
                c = {"warm": WARM, "cool": COOL, "amber": AMBER, "beam": BEAM}.get(l["colour"]) or themes[paint][l["colour"]]
                top = max(c)
                data = bpy.data.lights.new("fixture", "POINT")
                data.color, data.energy = [v / top for v in c], l["watts"]
                data.shadow_soft_size = l["radius"]
                lo = bpy.data.objects.new("fixture", data)
                lo.location = ob.matrix_world @ Vector(l["at"])
                scene.collection.objects.link(lo)
    return stats


def camera(view, size):
    target, half, orbit, elevation, fov = VIEWS[view] if isinstance(view, str) else view
    target = Vector(target)
    distance = half / math.tan(fov / 2)
    back = Vector((-math.sin(orbit) * math.cos(elevation), -math.cos(orbit) * math.cos(elevation), math.sin(elevation)))
    cam = bpy.data.cameras.new("deck")
    cam.sensor_fit, cam.angle_y = "VERTICAL", fov
    cam.clip_end = 2000
    ob = bpy.data.objects.new("deck", cam)
    ob.location = target + back * distance
    ob.rotation_euler = (target - ob.location).to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.scene.camera = ob


def stage(key=1.0, fill=1.0):
    """One soft cool key over the camera's shoulder and a dim blue fill: the game's studio light, turned down."""
    scene = bpy.context.scene
    world = scene.world or bpy.data.worlds.new("world")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value, bg.inputs[1].default_value = (0.215, 0.215, 0.225, 1), 1.7 * fill
    # The surround lights the scene but stays black in the picture.
    nt = world.node_tree
    ray, dark, mix = (nt.nodes.new(t) for t in ("ShaderNodeLightPath", "ShaderNodeBackground", "ShaderNodeMixShader"))
    dark.inputs[0].default_value = (0.003, 0.003, 0.005, 1)
    nt.links.new(ray.outputs["Is Camera Ray"], mix.inputs[0])
    nt.links.new(bg.outputs[0], mix.inputs[1])
    nt.links.new(dark.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], nt.nodes["World Output"].inputs[0])
    sun = bpy.data.lights.new("key", "SUN")
    sun.energy, sun.color, sun.angle = 2.9 * key, (1.0, 0.975, 0.94), 0.5
    ob = bpy.data.objects.new("key", sun)
    ob.rotation_euler = Vector((0.55, 0.45, -1.15)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(ob)


def void(z):
    me = bpy.data.meshes.new("void")
    me.from_pydata([(-200, -200, z), (200, -200, z), (200, 200, z), (-200, 200, z)], [], [(0, 1, 2, 3)])
    m = bpy.data.materials.new("void")
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (0.004, 0.004, 0.006, 1)
    b.inputs["Roughness"].default_value = 0.8
    b.inputs["Specular IOR Level"].default_value = 0.1
    me.materials.append(m)
    bpy.context.scene.collection.objects.link(bpy.data.objects.new("void", me))


def output(path, size, samples, threads=2, glow=True, transparent=False):
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    c = s.cycles
    c.device, c.samples, c.use_denoising = "CPU", samples, True
    c.adaptive_threshold = 0.02
    c.max_bounces, c.diffuse_bounces, c.glossy_bounces, c.transparent_max_bounces = 6, 3, 3, 16
    c.sample_clamp_indirect = 4
    c.caustics_reflective = c.caustics_refractive = False
    s.render.threads_mode, s.render.threads = "FIXED", threads
    s.render.resolution_x, s.render.resolution_y = size
    s.render.resolution_percentage = 100
    s.render.film_transparent = transparent
    s.view_settings.view_transform = "Khronos PBR Neutral"
    s.view_settings.look = "None"
    s.view_settings.exposure = 0.18
    if glow:
        s.use_nodes = True
        nt = s.node_tree
        nt.nodes.clear()
        rl, g, out = (nt.nodes.new(t) for t in ("CompositorNodeRLayers", "CompositorNodeGlare", "CompositorNodeComposite"))
        g.glare_type, g.quality, g.threshold, g.mix = "BLOOM", "HIGH", 1.1, -0.55
        g.size = 6
        nt.links.new(rl.outputs[0], g.inputs[0])
        nt.links.new(g.outputs[0], out.inputs[0])
    s.render.image_settings.file_format = "PNG"
    s.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def props_from(path, rows):
    """Private set dressing (crew, stock) from a prepared .blend: object name -> placements."""
    with bpy.data.libraries.load(str(path)) as (src, dst):
        dst.objects = [o for o in src.objects]
    people = {}
    byname = {o.name: o for o in dst.objects if o}
    for name, x, y, z, rot, scale in rows:
        for o in [o for n, o in byname.items() if n == name or n.startswith(name + "/")]:
            c = bpy.data.objects.new(o.name, o.data)
            c.matrix_world = Matrix.Translation((x, y, z)) @ Matrix.Rotation(rot[2], 4, "Z") @ Matrix.Rotation(rot[1], 4, "Y") @ Matrix.Rotation(rot[0], 4, "X") @ Matrix.Scale(scale, 4) @ o.matrix_basis
            bpy.context.scene.collection.objects.link(c)
            if name.startswith("crew"):
                people.setdefault((x, y), []).append(c)
    for (x, y), parts in people.items():
        # One soft fill per person that touches only them, so that a dark suit still reads on a dark floor.
        group = bpy.data.collections.new("person")
        for o in parts:
            group.objects.link(o)
        lamp = bpy.data.lights.new("fill", "POINT")
        lamp.energy, lamp.shadow_soft_size, lamp.use_shadow = 130, 0.8, False
        o = bpy.data.objects.new("fill", lamp)
        o.location = (x - 1.6, y - 2.6, 3.0)
        bpy.context.scene.collection.objects.link(o)
        o.light_linking.receiver_collection = group


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :]
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--view", default="game", choices=sorted(VIEWS))
    ap.add_argument("--faction", default="federation", choices=tuple(EMBLEM))  # those with a badge in the kit
    ap.add_argument("--samples", type=int, default=24)
    ap.add_argument("--size", default="960x600")
    ap.add_argument("--kit", required=True, help="folder written by build.py")
    ap.add_argument("--dress", help="JSON: {blend, rows} of private set dressing")
    a = ap.parse_args(argv)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.addons.get("cycles") or __import__("addon_utils").enable("cycles")
    scene = {"flight": "roof", "hullnear": "hull"}.get(a.view, a.view if a.view == "roof" or a.view in groups.SCENES else "corner")
    stats = place(groups.build(scene), a.faction, a.kit, inside=scene in ("structure", "ways", "corner"))
    outside = a.view in ("roof", "flight")
    for d in json.loads(Path(a.dress).read_text()) if a.dress and scene == "corner" else ():
        props_from(d["blend"], d["rows"])
    void(-16 if scene in ("hull", "hullnear", "hullfar", "roofs", "roofnear", "docks", "gate", "gatenear", "dockside", "cargo", "cargoidle", "cargoinside") else -8 if scene == "roof" else -1.4)
    # Public rooms are brighter than the works.
    stage(*(1.35, 1.6) if scene in ("structure", "ways") else (1, 1))
    size = tuple(int(v) for v in a.size.split("x"))
    camera(a.view, size)
    print("SAMPLE", stats["placed"], "placements", len(stats["pieces"]), "pieces", stats["triangles"], "triangles")
    output(a.out, size, a.samples)


if __name__ == "__main__":
    main()
