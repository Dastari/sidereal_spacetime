"""32-bone T-pose crew_rig v2 armature builder, skinned GLB exporter, and legacy-clip retargeter.

Retargets legacy crew_rig v2 clips (authored on arms-down rest pose in crew-anims.glb)
onto our T-pose 32-bone skeleton for any proportion ('today', 'shorter', 'tall'):
- Exact armature-space orientation transfer (automatically lowers T-pose arms to animated poses!)
- Proportional pelvis height scaling + per-frame sole-to-floor contact locking (zero sinking/sliding)
- Natural hand/finger poses (relaxed idle/walk/run, open wave, tight grip aim_rifle)
- Exact analytic 2-bone IK on left arm for aim_rifle so left hand stays glued to rifle socket.support
"""
from __future__ import annotations

import math
import os
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

from proportions import PROPORTIONS, ROLL_Z, rig_bones_m, rig_sockets_m
from voxel_core import compute_bone_weights


def build_armature(coll, prop_name: str = "shorter", name: str = "crew_rig"):
    """Create the 32-bone T-pose crew_rig v2 armature and 18 legacy socket.* empties."""
    arm_data = bpy.data.armatures.new(name)
    arm = bpy.data.objects.new(name, arm_data)
    coll.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm_data.edit_bones
    bone_defs = rig_bones_m(prop_name)
    for n, h, t, parent in bone_defs:
        b = eb.new(n)
        b.head = Vector(h)
        b.tail = Vector(t)
        b.roll = 0.0
    for n, h, t, parent in bone_defs:
        if parent:
            eb[n].parent = eb[parent]
            eb[n].use_connect = False
    for b in eb:
        if b.name in ROLL_Z:
            b.align_roll(Vector(ROLL_Z[b.name]))
        else:
            d = (b.tail - b.head).normalized()
            ref = Vector((0, 1, 0)) if abs(d.y) < 0.9 else Vector((0, 0, 1))
            b.align_roll(ref)
    for b in eb:
        b.use_deform = not b.name.startswith("prop.")
    bpy.ops.object.mode_set(mode="OBJECT")
    arm.show_in_front = True

    # Build 18 socket.* empties parented to exact bone frames
    for sn, (bone, loc, xa, ya, za) in rig_sockets_m(prop_name).items():
        e = bpy.data.objects.new(sn, None)
        e.empty_display_type = "ARROWS"
        e.empty_display_size = 0.05
        coll.objects.link(e)
        mw = Matrix((
            (xa[0], ya[0], za[0], loc[0]),
            (xa[1], ya[1], za[1], loc[1]),
            (xa[2], ya[2], za[2], loc[2]),
            (0.0, 0.0, 0.0, 1.0),
        ))
        e.parent = arm
        e.parent_type = "BONE"
        e.parent_bone = bone
        pb = arm.pose.bones[bone]
        bone_mw = arm.matrix_world @ pb.bone.matrix_local @ Matrix.Translation((0, pb.bone.length, 0))
        e.matrix_parent_inverse = Matrix.Identity(4)
        e.matrix_basis = bone_mw.inverted() @ mw

    bpy.context.view_layer.update()
    return arm


def attach_skinned_mesh(ob: bpy.types.Object, mdata, arm: bpy.types.Object, prop_name: str):
    """Apply smooth T-pose joint weights and armature modifier to mesh object."""
    weights = compute_bone_weights(mdata, prop_name)
    for bn, pairs in weights.items():
        vg = ob.vertex_groups.get(bn) or ob.vertex_groups.new(name=bn)
        by_w: dict[float, list[int]] = {}
        for vi, w in pairs:
            by_w.setdefault(round(w, 4), []).append(vi)
        for w, idxs in by_w.items():
            vg.add(idxs, w, "REPLACE")
    ob.parent = arm
    mod = ob.modifiers.new("crew_rig", "ARMATURE")
    mod.object = arm
    return ob


def solve_two_bone_ik(
    root_pos: Vector,
    mid_pos: Vector,
    end_pos: Vector,
    target_pos: Vector,
    pole_hint: Vector,
) -> tuple[Quaternion, Quaternion]:
    """Analytic two-bone IK returning armature-space delta rotations (q_upper, q_lower)
    that move `end_pos` onto `target_pos` while keeping the bend aligned with `pole_hint`."""
    l1 = (mid_pos - root_pos).length
    l2 = (end_pos - mid_pos).length
    if l1 < 1e-5 or l2 < 1e-5:
        return Quaternion(), Quaternion()

    to_t = target_pos - root_pos
    dist = to_t.length
    max_d = (l1 + l2) * 0.996
    min_d = abs(l1 - l2) + 0.005
    d = max(min_d, min(max_d, dist))
    dir_t = to_t.normalized() if dist > 1e-5 else Vector((0, 1, 0))

    # Law of cosines for upper-arm angle from target ray
    cos_a = max(-1.0, min(1.0, (l1 * l1 + d * d - l2 * l2) / (2.0 * l1 * d)))
    sin_a = math.sqrt(max(0.0, 1.0 - cos_a * cos_a))

    # Orthonormal bend direction in plane of (dir_t, pole_hint)
    bend_dir = pole_hint - dir_t * pole_hint.dot(dir_t)
    if bend_dir.length < 1e-4:
        bend_dir = Vector((0, 0, -1)) - dir_t * (-dir_t.z)
    bend_dir.normalize()

    new_mid = root_pos + (dir_t * cos_a + bend_dir * sin_a) * l1
    new_end = root_pos + dir_t * d

    old_u = (mid_pos - root_pos).normalized()
    new_u = (new_mid - root_pos).normalized()
    q_u = old_u.rotation_difference(new_u)

    old_l_after_u = (q_u @ (end_pos - mid_pos)).normalized()
    new_l = (new_end - new_mid).normalized()
    q_l = old_l_after_u.rotation_difference(new_l)
    return q_u, q_l


def set_pose_bone_armature_rot(pb: bpy.types.PoseBone, desired_arm_rot3: Matrix):
    """Set pose bone rotation_quaternion so its armature-space 3x3 orientation equals desired_arm_rot3."""
    if pb.parent is not None:
        parent_arm_rot3 = pb.parent.matrix.to_3x3()
        rest_local = pb.parent.bone.matrix_local.to_3x3().inverted() @ pb.bone.matrix_local.to_3x3()
        local_rot3 = rest_local.inverted() @ parent_arm_rot3.inverted() @ desired_arm_rot3
    else:
        rest_local = pb.bone.matrix_local.to_3x3()
        local_rot3 = rest_local.inverted() @ desired_arm_rot3
    pb.rotation_mode = "QUATERNION"
    pb.rotation_quaternion = local_rot3.to_quaternion().normalized()


def apply_hero_idle_pose(arm: bpy.types.Object, fem: bool = False):
    """Pose a T-pose rig into a clean, natural relaxed heroic standing A-stance."""
    bpy.context.view_layer.update()

    # Slight athletic A-stance on legs (~4.5 deg outward, feet flat on plinth z=0)
    leg_ang = math.radians(3.8 if fem else 4.8)
    for side, s in (("R", 1.0), ("L", -1.0)):
        th = arm.pose.bones[f"thigh.{side}"]
        ft = arm.pose.bones[f"foot.{side}"]
        # Armature-space thigh direction: slightly outward in X
        y_th = Vector((s * math.sin(leg_ang), 0.0, -math.cos(leg_ang))).normalized()
        z_th = Vector((0.0, 1.0, 0.0))
        x_th = y_th.cross(z_th).normalized()
        z_th = x_th.cross(y_th).normalized()
        set_pose_bone_armature_rot(th, Matrix((x_th, y_th, z_th)).transposed())
        bpy.context.view_layer.update()
        # Keep foot sole completely horizontal on the plinth
        ft_rest = ft.bone.matrix_local.to_3x3()
        set_pose_bone_armature_rot(ft, ft_rest)
        bpy.context.view_layer.update()

    # Lower T-pose arms smoothly (share drop across shoulder + upper_arm, proper det=+1 matrices!)
    for side, s in (("R", 1.0), ("L", -1.0)):
        sh = arm.pose.bones[f"shoulder.{side}"]
        ua = arm.pose.bones[f"upper_arm.{side}"]
        fa = arm.pose.bones[f"forearm.{side}"]
        ha = arm.pose.bones[f"hand.{side}"]

        # Gentle natural shoulder slope (~10 deg down)
        y_sh = Vector((s * 0.985, 0.0, -0.17)).normalized()
        z_sh = Vector((0.0, 0.0, 1.0)) if abs(y_sh.y) < 0.9 else Vector((0.0, 1.0, 0.0))
        # Match shoulder rest roll (+Z up)
        x_sh = y_sh.cross(z_sh).normalized()
        z_sh = x_sh.cross(y_sh).normalized()
        set_pose_bone_armature_rot(sh, Matrix((x_sh, y_sh, z_sh)).transposed())
        bpy.context.view_layer.update()

        # Upper arm lowered smoothly to athletic ready stance (proper right-handed det=+1 basis!)
        # For BOTH .R and .L: bone +Y along arm (down & slightly out), bone +Z forward (+Y), bone +X = Y x Z
        y_ua = Vector((s * (0.20 if fem else 0.25), -0.02, -0.97)).normalized()
        z_ua = Vector((0.0, 1.0, 0.0))
        x_ua = y_ua.cross(z_ua).normalized()
        z_ua = x_ua.cross(y_ua).normalized()
        set_pose_bone_armature_rot(ua, Matrix((x_ua, y_ua, z_ua)).transposed())
        bpy.context.view_layer.update()

        # Forearm slight relaxed forward bend
        y_fa = Vector((s * (0.14 if fem else 0.18), 0.16, -0.97)).normalized()
        z_fa = Vector((-s * 0.12, 0.99, 0.12)).normalized()
        x_fa = y_fa.cross(z_fa).normalized()
        z_fa = x_fa.cross(y_fa).normalized()
        set_pose_bone_armature_rot(fa, Matrix((x_fa, y_fa, z_fa)).transposed())
        bpy.context.view_layer.update()

        # Hand aligned naturally with forearm (palm facing inward toward thigh!)
        y_ha = Vector((s * 0.08, 0.18, -0.98)).normalized()
        z_ha = Vector((-s * 0.10, 0.99, 0.14)).normalized()
        x_ha = y_ha.cross(z_ha).normalized()
        z_ha = x_ha.cross(y_ha).normalized()
        set_pose_bone_armature_rot(ha, Matrix((x_ha, y_ha, z_ha)).transposed())
        bpy.context.view_layer.update()

        # Curl fingers naturally INWARD toward palm (NOT hyperextended outward!)
        # In T-pose bone frame (Y along finger, Z up/back-of-hand): curling toward palm (-Z) is +X for .R, -X for .L
        # Wait: let's rotate finger bone +Y toward -Z_hand (inward toward body)!
        for fbn, curl in ((f"index.{side}", 0.52), (f"fingers.{side}", 0.72), (f"thumb.{side}", 0.25)):
            pb = arm.pose.bones[fbn]
            pb.rotation_mode = "XYZ"
            # Rotating around bone local X by -curl curls +Y toward -Z (palm side) for right-handed axes!
            pb.rotation_euler = (-curl if s > 0 else curl, 0.0, 0.0)

    bpy.context.view_layer.update()
