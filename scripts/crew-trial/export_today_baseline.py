"""Assemble today's baseline dressed orange & pink crew GLBs from read-only /root/sidereal-crew-study-v3/export/
and extract their exact measured triangle count, draw calls, and file size for side-by-side comparison in the demo.

Outputs into /root/sidereal-scratch/crew-trial90/site/models/:
  - today_orange.glb  (male body + uniform.engineer + gloves.work + boots.work + hair.fluffy_curls + face)
  - today_pink.glb    (female body + uniform.engineer + gloves.work + boots.work + hair.shoulder_wavy + face)
  - rifle.glb         (copied from read-only study export/items/rifle.glb)
  - today_stats.json  (exact measured triangles, draws, bytes)
"""
from __future__ import annotations

import json
import os
import shutil
import struct
import sys

import bpy

STUDY = "/root/sidereal-crew-study-v3/export"
OUT_DIR = "/root/sidereal-scratch/crew-trial90/site/models"


def glb_stats(path: str) -> dict:
    with open(path, "rb") as f:
        data = f.read()
    clen, _ = struct.unpack("<II", data[12:20])
    j = json.loads(data[20:20 + clen].decode("utf-8"))
    tris = 0
    draws = 0
    mats = set()
    for mesh in j.get("meshes", []):
        for p in mesh.get("primitives", []):
            draws += 1
            if "material" in p:
                mats.add(p["material"])
            if "indices" in p:
                tris += j["accessors"][p["indices"]]["count"] // 3
            else:
                tris += j["accessors"][p["attributes"]["POSITION"]]["count"] // 3
    return {"triangles": tris, "draws": draws, "materials": len(mats), "bytes": len(data)}


def set_slot_hex(mat, hex_s: str):
    h = hex_s.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    lin = [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c]
    if not mat.use_nodes:
        return
    nt = mat.node_tree
    for n in nt.nodes:
        if n.type == "BSDF_PRINCIPLED":
            bc = n.inputs["Base Color"]
            if not bc.is_linked:
                bc.default_value = (*lin, 1.0)
            else:
                src = bc.links[0].from_node
                if src.type == "MIX":
                    for inp in (src.inputs[6], src.inputs[7]):
                        if not inp.is_linked:
                            inp.default_value = (*lin, 1.0)
                elif src.type == "RGB":
                    src.outputs[0].default_value = (*lin, 1.0)


def build_today(char_id: str, out_path: str):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    fem = (char_id == "pink")
    variant = "female" if fem else "male"
    fit = "narrow" if fem else "wide"

    # Import body
    bpy.ops.import_scene.gltf(filepath=os.path.join(STUDY, "crew-body.glb"))
    # Keep only the active variant's head_low and neck/hands; drop the other variant & covered base
    arm = None
    for ob in list(bpy.data.objects):
        if ob.type == "ARMATURE":
            arm = ob
        elif ob.type == "MESH":
            # Hide the opposite variant and full head (hair covers scalp) and body covered by uniform
            other = "male" if fem else "female"
            if f"-{other}" in ob.name or f"GEO-crew-head-{variant}" == ob.name or f"GEO-crew-base-{variant}" == ob.name:
                bpy.data.objects.remove(ob, do_unlink=True)

    # Import uniform, gloves, boots, hair
    part_paths = [
        f"parts/outfits/uniform.engineer@{fit}.glb",
        f"parts/outfits/gloves.work@{fit}.glb",
        f"parts/outfits/boots.work@{fit}.glb",
        "parts/hair/hair.shoulder_wavy@all#full.glb" if fem else "parts/hair/hair.fluffy_curls@all#full.glb",
    ]
    for rel in part_paths:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(STUDY, rel))
        after = set(bpy.data.objects) - before
        for ob in list(after):
            if ob.type == "MESH":
                ob.parent = arm
                for m in ob.modifiers:
                    if m.type == "ARMATURE":
                        m.object = arm
            elif ob.type == "ARMATURE" or ob.type == "EMPTY":
                bpy.data.objects.remove(ob, do_unlink=True)

    # Tint materials to match today's orange / pink coverall pictures
    pal = (
        {"skin": "#f0b48f", "hair": "#6b3818", "suit_primary": "#f2740c", "suit_secondary": "#e4e6ec",
         "accent": "#e8b838", "dark": "#252b48", "metal": "#cfd4df"}
        if not fem else
        {"skin": "#f6c9a8", "hair": "#c68928", "suit_primary": "#ff3898", "suit_secondary": "#262336",
         "accent": "#7c4be6", "dark": "#221f32", "metal": "#cfd4df"}
    )
    face_png = os.path.join(STUDY, "face", "face-f_classic-neutral.png" if fem else "face-m_classic-neutral.png")
    face_img = bpy.data.images.load(face_png, check_existing=True)
    face_img.colorspace_settings.name = "sRGB"

    for mat in bpy.data.materials:
        base_name = mat.name.split(".")[1] if mat.name.startswith("crew.") and len(mat.name.split(".")) >= 2 else ""
        if base_name == "face":
            mat.use_nodes = True
            nt = mat.node_tree
            bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if bsdf:
                tex = nt.nodes.new("ShaderNodeTexImage")
                tex.image = face_img
                tex.interpolation = "Closest"
                nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        elif base_name in pal:
            set_slot_hex(mat, pal[base_name])

    # Import only the 7 demo animations from crew-anims.glb so today's model also animates live in the demo!
    anim_before = set(bpy.data.actions)
    obj_before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(STUDY, "anim/crew-anims.glb"))
    for ob in list(set(bpy.data.objects) - obj_before):
        bpy.data.objects.remove(ob, do_unlink=True)
    keep_clips = {"idle", "walk", "run", "aim_rifle", "sit_idle", "wave", "crouch_idle"}
    kept = []
    for act in list(set(bpy.data.actions) - anim_before):
        clean_name = act.name.split("_crew_rig")[0]
        if clean_name in keep_clips and not any(k.name == clean_name for k in kept):
            act.name = clean_name
            kept.append(act)
        else:
            bpy.data.actions.remove(act)
    # Push kept actions onto NLA tracks on arm so glTF exports all 7 clips!
    arm.animation_data_create()
    for act in sorted(kept, key=lambda a: a.name):
        tr = arm.animation_data.nla_tracks.new()
        tr.name = act.name
        strip = tr.strips.new(act.name, int(act.frame_range[0]), act)
        strip.name = act.name
        tr.mute = False

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_nla_strips_merged_animation_name="",
        export_skins=True,
        export_yup=True,
    )
    return glb_stats(out_path)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    stats = {}
    for cid in ("orange", "pink"):
        out = os.path.join(OUT_DIR, f"today_{cid}.glb")
        stats[cid] = build_today(cid, out)
        print(f"TODAY {cid}: {stats[cid]}")
    shutil.copy2(os.path.join(STUDY, "items/rifle.glb"), os.path.join(OUT_DIR, "rifle.glb"))
    with open(os.path.join(OUT_DIR, "today_stats.json"), "w") as f:
        json.dump(stats, f, indent=2)


if __name__ == "__main__":
    main()
