"""Headless Blender Cycles look-dev renderer for crew-model trial rounds.

Usage:
  heavy.sh nice -n 15 /root/sidereal-crew-study/tools/blender-4.3.2-linux-x64/blender \
    -b --factory-startup -noaudio -P scripts/crew-trial/render_round.py -- \
    --round 1 --prop shorter --out /mnt/bulk/renders/crew-trial90/round1.png
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import bpy
import numpy as np
from mathutils import Vector

from characters import CHARACTER_PALETTES, build_character
from proportions import PROPORTIONS
from rig_and_export import apply_hero_idle_pose, attach_skinned_mesh, build_armature


def srgb_to_linear(hex_str: str) -> tuple[float, float, float]:
    h = hex_str.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


# Finish families matching Sidereal's crew materials (mats.py / molded-plastic.ts)
SLOT_FINISH = {
    "skin": dict(rough=0.48, metal=0.0, coat=0.0),
    "hair": dict(rough=0.68, metal=0.0, coat=0.0),
    "eye": dict(rough=0.25, metal=0.0, coat=0.06),
    "suit_primary": dict(rough=0.58, metal=0.0, coat=0.0),
    "suit_secondary": dict(rough=0.55, metal=0.0, coat=0.0),
    "accent": dict(rough=0.34, metal=0.10, coat=0.04),
    "dark": dict(rough=0.62, metal=0.0, coat=0.0),
    "metal": dict(rough=0.32, metal=0.80, coat=0.0),
    "face": dict(rough=0.62, metal=0.0, coat=0.0),
}


def make_crew_materials(char_id: str, palette: dict[str, str], face_img_path: str) -> dict[str, bpy.types.Material]:
    mats = {}
    face_img = bpy.data.images.load(face_img_path, check_existing=True)
    face_img.colorspace_settings.name = "sRGB"

    for slot, hex_col in palette.items():
        m = bpy.data.materials.new(f"crew.{slot}")
        m.use_nodes = True
        m.use_backface_culling = True
        nt = m.node_tree
        bsdf = nt.nodes["Principled BSDF"]
        fin = SLOT_FINISH.get(slot, dict(rough=0.5, metal=0.0, coat=0.0))
        bsdf.inputs["Roughness"].default_value = fin["rough"]
        bsdf.inputs["Metallic"].default_value = fin["metal"]
        bsdf.inputs["IOR"].default_value = 1.46
        bsdf.inputs["Coat Weight"].default_value = fin["coat"]

        vc = nt.nodes.new("ShaderNodeVertexColor")
        vc.layer_name = "Col"

        if slot == "face":
            uvn = nt.nodes.new("ShaderNodeUVMap")
            uvn.uv_map = "UVMap"
            tex = nt.nodes.new("ShaderNodeTexImage")
            tex.image = face_img
            tex.interpolation = "Closest"
            tex.extension = "EXTEND"
            mul = nt.nodes.new("ShaderNodeMix")
            mul.data_type = "RGBA"
            mul.blend_type = "MULTIPLY"
            mul.inputs["Factor"].default_value = 1.0
            nt.links.new(uvn.outputs["UV"], tex.inputs["Vector"])
            nt.links.new(tex.outputs["Color"], mul.inputs[6])
            nt.links.new(vc.outputs["Color"], mul.inputs[7])
            nt.links.new(mul.outputs[2], bsdf.inputs["Base Color"])
        else:
            rgb = nt.nodes.new("ShaderNodeRGB")
            rgb.name = "slot_colour"
            col = srgb_to_linear(hex_col)
            rgb.outputs[0].default_value = (*col, 1.0)
            mul = nt.nodes.new("ShaderNodeMix")
            mul.data_type = "RGBA"
            mul.blend_type = "MULTIPLY"
            mul.inputs["Factor"].default_value = 1.0
            nt.links.new(rgb.outputs[0], mul.inputs[6])
            nt.links.new(vc.outputs["Color"], mul.inputs[7])
            nt.links.new(mul.outputs[2], bsdf.inputs["Base Color"])

        mats[slot] = m
    return mats


def meshdata_to_blender_object(name: str, mdata, mats: dict[str, bpy.types.Material], coll) -> bpy.types.Object:
    me = bpy.data.meshes.new(name)
    slots_order = mdata.slots_used()
    slot_to_idx = {s: i for i, s in enumerate(slots_order)}
    for s in slots_order:
        me.materials.append(mats[s])

    me.from_pydata(mdata.positions, [], mdata.triangles)
    me.polygons.foreach_set("material_index", [slot_to_idx[s] for s in mdata.tri_slots])

    # UV map
    uv_layer = me.uv_layers.new(name="UVMap")
    tri_idx = [vi for tri in mdata.triangles for vi in tri]
    uv_flat = []
    for vi in tri_idx:
        u, v = mdata.uvs[vi]
        uv_flat.append(u)
        uv_flat.append(v)
    uv_layer.data.foreach_set("uv", uv_flat)

    # Vertex colour attribute "Col" (BYTE_COLOR on CORNER, matching crew_rig contract)
    ca = me.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    cols = np.empty((len(tri_idx), 4), dtype=np.float32)
    sh_arr = np.asarray([mdata.colors[vi] for vi in tri_idx], dtype=np.float32)
    cols[:, 0] = sh_arr
    cols[:, 1] = sh_arr
    cols[:, 2] = sh_arr
    cols[:, 3] = 1.0
    ca.data.foreach_set("color", cols.ravel())
    me.color_attributes.active_color = ca

    # Flat crisp normals per face
    me.polygons.foreach_set("use_smooth", [False] * len(me.polygons))
    me.update()

    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    return ob


def build_round_plinth(coll, radius=0.48, height=0.055):
    """Dark round pedestal with twin glowing cyan neon rings (matches Sidereal showcase aesthetic)."""
    # Main dark disc
    bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=radius, depth=height, location=(0, 0, -height * 0.5))
    disc = bpy.context.active_object
    disc.name = "plinth_disc"
    m_dark = bpy.data.materials.new("plinth_dark")
    m_dark.use_nodes = True
    b = m_dark.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (0.012, 0.024, 0.065, 1.0)
    b.inputs["Roughness"].default_value = 0.25
    b.inputs["Metallic"].default_value = 0.35
    disc.data.materials.append(m_dark)

    # Glowing outer cyan ring
    m_glow = bpy.data.materials.new("plinth_glow")
    m_glow.use_nodes = True
    bg = m_glow.node_tree.nodes["Principled BSDF"]
    bg.inputs["Base Color"].default_value = (0.15, 0.78, 1.0, 1.0)
    bg.inputs["Emission Color"].default_value = (0.12, 0.76, 1.0, 1.0)
    bg.inputs["Emission Strength"].default_value = 7.0

    for r_ring, tube in ((radius * 0.96, 0.014), (radius * 0.80, 0.008)):
        bpy.ops.mesh.primitive_torus_add(
            major_segments=64, minor_segments=12,
            major_radius=r_ring, minor_radius=tube,
            location=(0, 0, 0.002),
        )
        ring = bpy.context.active_object
        ring.data.materials.append(m_glow)


def setup_scene(samples=48, res=(540, 720)):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 4
    sc.cycles.diffuse_bounces = 2
    sc.cycles.glossy_bounces = 2
    sc.render.threads_mode = "FIXED"
    sc.render.threads = 2
    sc.render.resolution_x = res[0]
    sc.render.resolution_y = res[1]
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.view_settings.view_transform = "AgX"
    sc.view_settings.look = "AgX - Punchy"
    sc.view_settings.exposure = -0.15

    # Deep Sidereal blue gradient world
    world = bpy.data.worlds.new("StudioWorld")
    sc.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.30
    ramp.color_ramp.elements[0].color = (0.015, 0.065, 0.22, 1.0)
    ramp.color_ramp.elements[1].position = 0.72
    ramp.color_ramp.elements[1].color = (0.008, 0.025, 0.09, 1.0)
    bg.inputs["Strength"].default_value = 0.85
    nt.links.new(tex_coord.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    # Studio 3-point lighting matching game studio mood
    def add_area(name, loc, target, energy, size, color):
        ld = bpy.data.lights.new(name, type="AREA")
        ld.energy = energy
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        sc.collection.objects.link(lo)
        lo.location = loc
        direction = Vector(target) - Vector(loc)
        lo.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        return lo

    add_area("KeyLight", (2.2, 2.8, 2.5), (0, 0, 1.0), 230, 2.2, (1.0, 0.96, 0.91))
    add_area("FillLight", (-2.6, 2.0, 1.6), (0, 0, 0.95), 80, 3.0, (0.68, 0.82, 1.0))
    add_area("RimL", (-1.8, -2.2, 2.1), (0, 0, 1.15), 240, 1.5, (0.42, 0.72, 1.0))
    add_area("RimR", (1.8, -2.2, 1.9), (0, 0, 1.05), 180, 1.5, (0.58, 0.68, 1.0))
    # Soft cyan floor bounce from plinth
    add_area("BounceLight", (0.0, 0.6, 0.05), (0, 0, 0.9), 24, 1.2, (0.20, 0.75, 1.0))

    cam_d = bpy.data.cameras.new("Cam")
    cam_d.lens = 58
    cam = bpy.data.objects.new("Cam", cam_d)
    sc.collection.objects.link(cam)
    sc.camera = cam
    return sc, cam


def aim_camera(cam, loc, target, lens=58):
    cam.data.lens = lens
    cam.location = loc
    direction = Vector(target) - Vector(loc)
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--round", type=int, default=1)
    ap.add_argument("--prop", default="shorter")
    ap.add_argument("--out", required=True)
    ap.add_argument("--samples", type=int, default=40)
    ap.add_argument("--clothed", type=int, default=1)
    ap.add_argument("--pose", choices=["tpose", "hero"], default="tpose")
    args = ap.parse_args(argv)
    clothed = bool(args.clothed)

    tmp_dir = f"/root/sidereal-scratch/crew-trial90/round{args.round}_frames"
    os.makedirs(tmp_dir, exist_ok=True)
    os.makedirs(os.path.dirname(args.out), exist_ok=True)

    face_paths = {
        "orange": os.path.join(tmp_dir, "face_orange.png"),
        "pink": os.path.join(tmp_dir, "face_pink.png"),
    }

    rendered = {}
    metas = {}
    for cid in ("orange", "pink"):
        sc, cam = setup_scene(samples=args.samples, res=(540, 720))
        build_round_plinth(sc.collection)
        mdata, meta = build_character(cid, args.prop, lod=0, clothed=clothed)
        metas[cid] = meta
        mats = make_crew_materials(cid, CHARACTER_PALETTES[cid], face_paths[cid])
        ob = meshdata_to_blender_object(f"crew_{cid}", mdata, mats, sc.collection)
        if args.pose == "hero":
            arm = build_armature(sc.collection, args.prop)
            attach_skinned_mesh(ob, mdata, arm, args.prop)
            apply_hero_idle_pose(arm, fem=(cid == "pink"))

        P = PROPORTIONS[args.prop]
        head_mid_z = P["head"] + P["head_h"] * 0.52

        if args.pose == "hero":
            views = [
                ("front", (0.0, 3.35, 1.04), (0.0, 0.0, 0.92), 56),
                ("threeq", (-1.55, 2.95, 1.12), (0.0, 0.0, 0.92), 56),
                ("back", (0.55, -3.30, 1.06), (0.0, 0.0, 0.92), 56),
                ("face", (-0.36, 1.14, head_mid_z + 0.03), (0.0, 0.02, head_mid_z - 0.01), 76),
            ]
        else:
            views = [
                ("front", (0.0, 4.10, 1.04), (0.0, 0.0, 0.92), 52),
                ("threeq", (-1.85, 3.40, 1.12), (0.0, 0.0, 0.92), 54),
                ("back", (0.65, -4.00, 1.06), (0.0, 0.0, 0.92), 52),
                ("face", (-0.36, 1.14, head_mid_z + 0.03), (0.0, 0.02, head_mid_z - 0.01), 76),
            ]
        rendered[cid] = {}
        for vname, loc, tgt, lens in views:
            aim_camera(cam, loc, tgt, lens=lens)
            fpath = os.path.join(tmp_dir, f"{cid}_{vname}.png")
            sc.render.filepath = fpath
            bpy.ops.render.render(write_still=True)
            rendered[cid][vname] = fpath

    with open(os.path.join(tmp_dir, "meta.json"), "w") as f:
        json.dump({"round": args.round, "prop": args.prop, "metas": metas, "rendered": rendered}, f, indent=2)
    print(f"RENDERED ROUND {args.round} FRAMES TO {tmp_dir}")
    for cid, m in metas.items():
        print(f"  {cid}: {m}")


if __name__ == "__main__":
    main()
