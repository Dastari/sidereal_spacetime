"""Export all rigged T-pose crew models (LOD0, LOD1, and unclothed base body) across all 3 proportions
('today', 'shorter', 'tall') with 7 retargeted crew_rig v2 animations + tpose bind clip.

Features:
- 32-bone T-pose crew_rig v2 + 18 legacy socket.* nodes
- Exact armature-space retargeting from /root/sidereal-crew-study-v3/export/anim/crew-anims.glb
- Per-frame foot-sole floor contact locking (zero floating, zero floor sinking)
- Exact analytic 2-bone IK on left arm for aim_rifle so left hand stays glued to rifle socket.support
- Expressive per-clip finger/hand poses (relaxed, fist, rifle grip, open wave)
- Outputs exact measured stats JSON (triangles, draws, bytes) to site/models/new_stats.json
"""
from __future__ import annotations

import json
import math
import os
import struct
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import bpy
from mathutils import Matrix, Quaternion, Vector

from characters import CHARACTER_PALETTES, build_character
from proportions import PROPORTIONS, VOX_LEGACY
from render_round import make_crew_materials, meshdata_to_blender_object
from rig_and_export import attach_skinned_mesh, build_armature, set_pose_bone_armature_rot, solve_two_bone_ik

STUDY_ANIMS = "/root/sidereal-crew-study-v3/export/anim/crew-anims.glb"
OUT_DIR = "/root/sidereal-scratch/crew-trial90/site/models"
FACE_DIR = "/root/sidereal-scratch/crew-trial90/faces"

TARGET_CLIPS = ["idle", "walk", "run", "aim_rifle", "sit_idle", "wave", "crouch_idle"]

# Exact socket.support offset in rifle.glb item space (identical to prop.R local frame: X right, Y up, Z back)
RIFLE_SUPPORT_LOCAL = Vector((-0.015625, -0.01875, -0.23125))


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
    anims = [a["name"] for a in j.get("animations", [])]
    return {"triangles": tris, "draws": draws, "materials": len(mats), "bytes": len(data), "anims": anims}


def retarget_clip(
    arm_leg: bpy.types.Object,
    src_action: bpy.types.Action,
    arm_new: bpy.types.Object,
    clip_name: str,
    prop_name: str,
    fem: bool,
) -> bpy.types.Action:
    """Retarget one legacy crew_rig v2 action onto our T-pose 32-bone armature."""
    P = PROPORTIONS[prop_name]
    legacy_hip = 20.0 * VOX_LEGACY  # 0.625 m
    hip_scale = P["hip"] / legacy_hip

    f0 = int(round(src_action.frame_range[0]))
    f1 = int(round(src_action.frame_range[1]))

    arm_leg.animation_data_create()
    arm_leg.animation_data.action = src_action

    # Create target action
    act = bpy.data.actions.new(name=clip_name)
    arm_new.animation_data_create()
    arm_new.animation_data.action = act

    # Bone order parent-before-child
    bone_names = [b.name for b in arm_new.data.bones]
    finger_bones = {"thumb.R", "thumb.L", "index.R", "index.L", "fingers.R", "fingers.L"}

    # Precompute legacy rest pelvis head
    leg_pelvis_rest = arm_leg.data.bones["pelvis"].head_local.copy()
    new_pelvis_rest = arm_new.data.bones["pelvis"].head_local.copy()

    # Hand pose recipes (curl in radians around local X; negative curls inward toward palm for .R, positive for .L)
    if clip_name == "aim_rifle":
        hand_curls = {
            "R": (0.65, 1.25, 0.55),  # trigger index, tight fingers, wrapped thumb
            "L": (1.05, 1.18, 0.50),  # foregrip support cradle
        }
    elif clip_name == "run":
        hand_curls = {"R": (0.95, 1.15, 0.50), "L": (0.95, 1.15, 0.50)}
    elif clip_name == "wave":
        hand_curls = {"R": (0.04, 0.06, 0.08), "L": (0.48, 0.68, 0.28)}
    else:
        hand_curls = {"R": (0.48, 0.68, 0.28), "L": (0.48, 0.68, 0.28)}

    # Sole sample offsets in foot / toe bone-local coordinates (for exact z=0 floor contact!)
    foot_sole_local = {}
    toe_sole_local = {}
    for side in ("R", "L"):
        fb = arm_new.data.bones[f"foot.{side}"]
        tb = arm_new.data.bones[f"toe.{side}"]
        # At rest, heel bottom is at (lx, -0.08, 0), ball bottom at (lx, 0.09, 0), toe tip bottom at (lx, 0.20, 0)
        s = 1.0 if side == "R" else -1.0
        lx = P["leg_x"] * s
        fm_inv = fb.matrix_local.inverted()
        tm_inv = tb.matrix_local.inverted()
        foot_sole_local[side] = [fm_inv @ Vector((lx, -0.075, 0.0)), fm_inv @ Vector((lx, 0.085, 0.0))]
        toe_sole_local[side] = [tm_inv @ Vector((lx, 0.195, 0.0))]

    # Reset all pose bones before baking
    for pb in arm_new.pose.bones:
        pb.location = (0, 0, 0)
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = Quaternion()
        pb.scale = (1, 1, 1)

    for frame in range(f0, f1 + 1):
        bpy.context.scene.frame_set(frame)
        bpy.context.view_layer.update()

        # 1. Root & Pelvis position (scaled proportionally to hip height)
        leg_root_pb = arm_leg.pose.bones["root"]
        new_root_pb = arm_new.pose.bones["root"]
        new_root_pb.location = leg_root_pb.location.copy() * hip_scale
        set_pose_bone_armature_rot(new_root_pb, leg_root_pb.matrix.to_3x3())

        leg_pelv_pb = arm_leg.pose.bones["pelvis"]
        new_pelv_pb = arm_new.pose.bones["pelvis"]
        # Legacy pelvis displacement in armature space
        dp_arm = leg_pelv_pb.head - leg_pelvis_rest
        # Convert desired armature-space pelvis offset into pelvis bone-local location
        dp_scaled = Vector((dp_arm.x * hip_scale, dp_arm.y * hip_scale, dp_arm.z * hip_scale))
        if clip_name == "sit_idle":
            # Seat height ~0.46 m: drop pelvis proportionally so thighs sit horizontal and feet touch deck!
            dp_scaled.z = min(dp_scaled.z, -(P["hip"] - P["knee"] - 0.02))
        pelv_rest_inv = arm_new.data.bones["pelvis"].matrix_local.to_3x3().inverted()
        new_pelv_pb.location = pelv_rest_inv @ dp_scaled
        set_pose_bone_armature_rot(new_pelv_pb, leg_pelv_pb.matrix.to_3x3())
        bpy.context.view_layer.update()

        # 2. Transfer exact armature-space orientations for all body & limb bones parent-before-child
        for bn in bone_names:
            if bn in ("root", "pelvis") or bn in finger_bones:
                continue
            pb_leg = arm_leg.pose.bones.get(bn)
            pb_new = arm_new.pose.bones[bn]
            if pb_leg is None:
                continue
            R_leg = pb_leg.matrix.to_3x3()
            # Smooth shoulder drop sharing when arms are lowered (prevents T-pose shoulder crease!)
            if bn in ("shoulder.R", "shoulder.L"):
                side = bn[-1]
                ua_leg = arm_leg.pose.bones.get(f"upper_arm.{side}")
                if ua_leg is not None:
                    ua_dir = (ua_leg.tail - ua_leg.head).normalized()
                    # If arm hangs down (z < -0.3), gently slope shoulder down ~10 deg
                    drop = max(0.0, min(1.0, -ua_dir.z)) * 0.16
                    s = 1.0 if side == "R" else -1.0
                    y_sh = Vector((s * math.cos(drop), ua_dir.y * 0.12, -math.sin(drop))).normalized()
                    z_sh = Vector((0.0, 0.0, 1.0))
                    x_sh = y_sh.cross(z_sh).normalized()
                    z_sh = x_sh.cross(y_sh).normalized()
                    set_pose_bone_armature_rot(pb_new, Matrix((x_sh, y_sh, z_sh)).transposed())
                    bpy.context.view_layer.update()
                    continue
            set_pose_bone_armature_rot(pb_new, R_leg)
            bpy.context.view_layer.update()

        # 3. Expressive finger poses
        for side, s in (("R", 1.0), ("L", -1.0)):
            c_idx, c_fng, c_th = hand_curls[side]
            for fbn, curl in ((f"index.{side}", c_idx), (f"fingers.{side}", c_fng), (f"thumb.{side}", c_th)):
                pb = arm_new.pose.bones[fbn]
                pb.rotation_mode = "QUATERNION"
                ang = -curl if s > 0 else curl
                pb.rotation_quaternion = Quaternion((1.0, 0.0, 0.0), ang)
        bpy.context.view_layer.update()

        # 4. Exact 2-hand Rifle Analytic IK for aim_rifle (left hand glued to rifle socket.support!)
        if clip_name == "aim_rifle":
            prop_r = arm_new.pose.bones["prop.R"]
            target_support = prop_r.matrix @ RIFLE_SUPPORT_LOCAL

            ua_l = arm_new.pose.bones["upper_arm.L"]
            fa_l = arm_new.pose.bones["forearm.L"]
            ha_l = arm_new.pose.bones["hand.L"]
            prop_l = arm_new.pose.bones["prop.L"]

            # Measure exact current vector from hand.L head to prop.L head so prop.L lands on target_support
            hand_to_grip = prop_l.head - ha_l.head
            wrist_target = target_support - hand_to_grip

            pole_l = Vector((-0.35, -0.45, -0.82)).normalized()
            q_u, q_l = solve_two_bone_ik(ua_l.head, fa_l.head, ha_l.head, wrist_target, pole_l)

            R_ua_new = (q_u.to_matrix() @ ua_l.matrix.to_3x3())
            set_pose_bone_armature_rot(ua_l, R_ua_new)
            bpy.context.view_layer.update()

            R_fa_new = (q_l.to_matrix() @ fa_l.matrix.to_3x3())
            set_pose_bone_armature_rot(fa_l, R_fa_new)
            bpy.context.view_layer.update()

            # Orient left hand cleanly cradling the rifle foregrip (palm facing upward/inward toward barrel)
            barrel_fwd = (prop_r.matrix.to_3x3() @ Vector((0, 0, -1))).normalized()
            y_hl = barrel_fwd
            z_hl = Vector((0.0, 0.0, 1.0))
            x_hl = y_hl.cross(z_hl).normalized()
            z_hl = x_hl.cross(y_hl).normalized()
            set_pose_bone_armature_rot(ha_l, Matrix((x_hl, y_hl, z_hl)).transposed())
            bpy.context.view_layer.update()

        # 5. Exact per-frame floor contact locking (zero floating, zero sole sinking!)
        min_z = 999.0
        for side in ("R", "L"):
            fm = arm_new.pose.bones[f"foot.{side}"].matrix
            tm = arm_new.pose.bones[f"toe.{side}"].matrix
            for pt in foot_sole_local[side]:
                min_z = min(min_z, (fm @ pt).z)
            for pt in toe_sole_local[side]:
                min_z = min(min_z, (tm @ pt).z)

        if clip_name != "sit_idle" and abs(min_z) < 0.8:
            # Lift/drop pelvis so lowest sole contact point touches z = 0.000
            corr_arm = Vector((0.0, 0.0, -min_z))
            new_pelv_pb.location += pelv_rest_inv @ corr_arm
            bpy.context.view_layer.update()
        elif clip_name == "sit_idle" and min_z < 0.0:
            corr_arm = Vector((0.0, 0.0, -min_z))
            new_pelv_pb.location += pelv_rest_inv @ corr_arm
            bpy.context.view_layer.update()

        # Keyframe all 32 bones
        for bn in bone_names:
            pb = arm_new.pose.bones[bn]
            pb.keyframe_insert(data_path="rotation_quaternion", frame=frame)
            if bn in ("root", "pelvis"):
                pb.keyframe_insert(data_path="location", frame=frame)

    return act


def add_tpose_clip(arm_new: bpy.types.Object) -> bpy.types.Action:
    """Create a 2-frame clean T-pose bind clip so the demo can inspect the exact T-pose live!"""
    act = bpy.data.actions.new(name="tpose")
    arm_new.animation_data_create()
    arm_new.animation_data.action = act
    for pb in arm_new.pose.bones:
        pb.location = (0, 0, 0)
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = Quaternion()
        for f in (0, 1):
            pb.keyframe_insert(data_path="rotation_quaternion", frame=f)
            if pb.name in ("root", "pelvis"):
                pb.keyframe_insert(data_path="location", frame=f)
    return act


def export_one(char_id: str, prop_name: str, lod: int, clothed: bool, out_path: str) -> dict:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.fps = 24

    # 1. Import legacy anims armature & extract our 7 target actions
    bpy.ops.import_scene.gltf(filepath=STUDY_ANIMS)
    arm_leg = next(ob for ob in bpy.data.objects if ob.type == "ARMATURE")
    src_actions = {}
    for act in list(bpy.data.actions):
        clean = act.name.split("_crew_rig")[0]
        if clean in TARGET_CLIPS and clean not in src_actions:
            src_actions[clean] = act

    # 2. Build our T-pose 32-bone rig + skinned voxel character mesh
    arm_new = build_armature(sc.collection, prop_name, name="crew_rig_new")
    mdata, meta = build_character(char_id, prop_name, lod=lod, clothed=clothed)
    face_path = os.path.join(FACE_DIR, f"face_{char_id}.png")
    mats = make_crew_materials(char_id, CHARACTER_PALETTES[char_id], face_path)
    ob = meshdata_to_blender_object(f"crew_{char_id}_{prop_name}", mdata, mats, sc.collection)
    attach_skinned_mesh(ob, mdata, arm_new, prop_name)

    # 3. Retarget all 7 clips + add tpose clip
    retargeted = []
    for cname in TARGET_CLIPS:
        if cname in src_actions:
            act = retarget_clip(arm_leg, src_actions[cname], arm_new, cname, prop_name, fem=(char_id == "pink"))
            retargeted.append(act)
    retargeted.append(add_tpose_clip(arm_new))

    # 4. Remove legacy armature & legacy actions, rename new armature cleanly to 'crew_rig'
    bpy.data.objects.remove(arm_leg, do_unlink=True)
    for act in list(bpy.data.actions):
        if act not in retargeted:
            bpy.data.actions.remove(act)
    arm_new.name = "crew_rig"
    arm_new.data.name = "crew_rig"

    # Put all 8 clips onto NLA tracks so glTF exports every single one by exact name
    arm_new.animation_data.action = None
    for act in sorted(retargeted, key=lambda a: a.name):
        tr = arm_new.animation_data.nla_tracks.new()
        tr.name = act.name
        st = tr.strips.new(act.name, int(act.frame_range[0]), act)
        st.name = act.name
        tr.mute = False

    # Reset scene to frame 0 rest T-pose before exporting
    for pb in arm_new.pose.bones:
        pb.location = (0, 0, 0)
        pb.rotation_quaternion = Quaternion()
    bpy.context.view_layer.update()

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_nla_strips_merged_animation_name="",
        export_skins=True,
        export_yup=True,
        export_materials="EXPORT",
    )
    st = glb_stats(out_path)
    st["height_m"] = meta["height_m"]
    st["clothed"] = clothed
    st["lod"] = lod
    return st


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    all_stats = {}

    # Export clothed LOD0 for all 3 proportions x 2 chars, clothed LOD1 for 'shorter', and unclothed base for 'shorter'
    jobs = []
    for prop in ("today", "shorter", "tall"):
        for cid in ("orange", "pink"):
            jobs.append((f"new_{cid}_{prop}", cid, prop, 0, True))
    for cid in ("orange", "pink"):
        jobs.append((f"new_{cid}_shorter_lod1", cid, "shorter", 1, True))
        jobs.append((f"base_{cid}_shorter", cid, "shorter", 0, False))

    for key, cid, prop, lod, clothed in jobs:
        out_path = os.path.join(OUT_DIR, f"{key}.glb")
        st = export_one(cid, prop, lod, clothed, out_path)
        all_stats[key] = st
        print(f"EXPORTED {key:24s}: tris={st['triangles']:5d} draws={st['draws']} bytes={st['bytes']:7d} anims={len(st['anims'])}")

    with open(os.path.join(OUT_DIR, "new_stats.json"), "w") as f:
        json.dump(all_stats, f, indent=2)
    print("WROTE", os.path.join(OUT_DIR, "new_stats.json"))


if __name__ == "__main__":
    main()
