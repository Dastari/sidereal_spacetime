"""Single-parameter proportion presets & T-pose crew_rig v2 (32 bones, 18 sockets).

All three presets keep total standing height at ~1.80 m (sole at z=0, hair crown ~1.80-1.82 m)
so seats, doors, helmets, and colliders remain compatible in world space.
Rest pose is a clean T-pose (arms horizontal along +X/-X, palms down, thumbs forward +Y)
so shoulders, armpits, elbows, wrists, and fingers rig and skin cleanly with zero overlap.
"""
from __future__ import annotations

VOX_LEGACY = 1.0 / 32.0  # 0.03125 m
VOX_FINE = 1.0 / 54.0    # ~0.01852 m

PROPORTIONS: dict[str, dict[str, float]] = {
    "today": {
        "name": "today",
        "heads_tall": 3.6,
        "vox_body": 1.0 / 52.0,
        "vox_head": 0.025,
        "ankle": 3 * VOX_LEGACY,        # 0.09375
        "knee": 11 * VOX_LEGACY,        # 0.34375
        "crotch": 19 * VOX_LEGACY,      # 0.59375
        "hip": 20 * VOX_LEGACY,         # 0.62500
        "spine": 24 * VOX_LEGACY,       # 0.75000
        "chest": 29 * VOX_LEGACY,       # 0.90625
        "shoulder": 35 * VOX_LEGACY,    # 1.09375
        "shoulder_top": 37 * VOX_LEGACY,# 1.15625
        "neck": 37 * VOX_LEGACY,        # 1.15625
        "head": 39 * VOX_LEGACY,        # 1.21875
        "skull_top": 55 * VOX_LEGACY,   # 1.71875
        "hair_top": 58 * VOX_LEGACY,    # 1.81250
        "arm_x": 0.245,                 # shoulder joint X (clean T-pose pivot)
        "upper_arm_len": 8 * VOX_LEGACY,# 0.250
        "forearm_len": 6 * VOX_LEGACY,  # 0.1875
        "hand_len": 6 * VOX_LEGACY,     # 0.1875
        "leg_x": 0.125,
        "shoulder_in_x": 0.0625,
        "torso_scale_x": 1.06,
        "torso_scale_y": 1.04,
        "limb_scale": 1.05,
        "head_w": 0.44,
        "head_d": 0.39,
        "head_h": 0.48,
        "foot_len_fwd": 0.205,
        "foot_len_back": 0.095,
    },
    "shorter": {
        "name": "shorter",
        "heads_tall": 5.0,
        "vox_body": 1.0 / 54.0,
        "vox_head": 0.0185,
        "ankle": 0.105,
        "knee": 0.455,
        "crotch": 0.775,
        "hip": 0.820,
        "spine": 0.955,
        "chest": 1.085,
        "shoulder": 1.255,
        "shoulder_top": 1.320,
        "neck": 1.315,
        "head": 1.380,
        "skull_top": 1.720,
        "hair_top": 1.810,
        "arm_x": 0.215,                 # anatomical shoulder pivot X
        "upper_arm_len": 0.255,
        "forearm_len": 0.225,
        "hand_len": 0.155,
        "leg_x": 0.112,
        "shoulder_in_x": 0.060,
        "torso_scale_x": 0.98,
        "torso_scale_y": 0.96,
        "limb_scale": 0.98,
        "head_w": 0.3145,    # ~17 head-vox
        "head_d": 0.2775,    # ~15 head-vox
        "head_h": 0.340,     # ~18.4 head-vox
        "foot_len_fwd": 0.205,
        "foot_len_back": 0.092,
    },
    "tall": {
        "name": "tall",
        "heads_tall": 6.5,
        "vox_body": 1.0 / 54.0,
        "vox_head": 0.0156,
        "ankle": 0.110,
        "knee": 0.490,
        "crotch": 0.840,
        "hip": 0.890,
        "spine": 1.025,
        "chest": 1.160,
        "shoulder": 1.330,
        "shoulder_top": 1.390,
        "neck": 1.385,
        "head": 1.455,
        "skull_top": 1.730,
        "hair_top": 1.805,
        "arm_x": 0.208,
        "upper_arm_len": 0.275,
        "forearm_len": 0.235,
        "hand_len": 0.155,
        "leg_x": 0.106,
        "shoulder_in_x": 0.055,
        "torso_scale_x": 0.94,
        "torso_scale_y": 0.92,
        "limb_scale": 0.94,
        "head_w": 0.265,     # ~17 head-vox
        "head_d": 0.234,     # ~15 head-vox
        "head_h": 0.278,     # ~18 head-vox
        "foot_len_fwd": 0.205,
        "foot_len_back": 0.090,
    },
}


# Explicit bone-local +Z roll targets in T-pose armature space (+Y forward, +X right, +Z up)
ROLL_Z = {
    "upper_arm.R": (0, 1, 0), "upper_arm.L": (0, 1, 0),
    "forearm.R": (0, 1, 0), "forearm.L": (0, 1, 0),
    "hand.R": (0, 1, 0), "hand.L": (0, 1, 0),
    "index.R": (0, 0, 1), "index.L": (0, 0, 1),
    "fingers.R": (0, 0, 1), "fingers.L": (0, 0, 1),
    "thumb.R": (0, 0, 1), "thumb.L": (0, 0, 1),
    # prop.R/L in T-pose: palm down (-Z), thumb forward (+Y), wrist toward (-X for .R)
    # bone +Y points toward thumb (+Y), +Z points toward wrist (-X for .R, +X for .L)
    "prop.R": (-1, 0, 0), "prop.L": (1, 0, 0),
}


def rig_bones_m(prop_name: str = "shorter") -> list[tuple[str, tuple[float, float, float], tuple[float, float, float], str | None]]:
    """Return 32 crew_rig v2 bones in T-pose [(name, head_m, tail_m, parent)] parent-before-child."""
    P = PROPORTIONS[prop_name]
    ax = P["arm_x"]
    ua = P["upper_arm_len"]
    fa = P["forearm_len"]
    hl = P["hand_len"]
    sh_z = P["shoulder"]
    elbow_x = ax + ua
    wrist_x = elbow_x + fa
    hand_end_x = wrist_x + hl
    grip_x = wrist_x + 0.44 * hl

    lx = P["leg_x"]
    sx = P["shoulder_in_x"]
    head_base = P["head"]
    skull_top = P["skull_top"]
    hd = P["head_d"] * 0.5
    ls = P["limb_scale"]

    legacy = [
        ("root", (0.0, 0.0, 0.0), (0.0, 0.1875, 0.0), None),
        ("pelvis", (0.0, 0.0, P["hip"]), (0.0, 0.0, P["spine"]), "root"),
        ("spine", (0.0, 0.0, P["spine"]), (0.0, 0.0, P["chest"]), "pelvis"),
        ("chest", (0.0, 0.0, P["chest"]), (0.0, 0.0, P["shoulder_top"]), "spine"),
        ("neck", (0.0, 0.0, P["neck"]), (0.0, 0.0, head_base), "chest"),
        ("head", (0.0, 0.0, head_base), (0.0, 0.0, skull_top), "neck"),
        # T-pose arms along +X (right) and mirrored -X (left)
        ("shoulder.R", (sx, 0.0, sh_z - 0.015), (ax, 0.0, sh_z), "chest"),
        ("upper_arm.R", (ax, 0.0, sh_z), (elbow_x, 0.0, sh_z), "shoulder.R"),
        ("forearm.R", (elbow_x, 0.0, sh_z), (wrist_x, 0.0, sh_z), "upper_arm.R"),
        ("hand.R", (wrist_x, 0.0, sh_z), (hand_end_x, 0.0, sh_z), "forearm.R"),
        ("thigh.R", (lx, 0.0, P["hip"]), (lx, 0.0, P["knee"]), "pelvis"),
        ("shin.R", (lx, 0.0, P["knee"]), (lx, 0.0, P["ankle"]), "thigh.R"),
        ("foot.R", (lx, 0.0, P["ankle"]), (lx, 0.095, 0.032), "shin.R"),
        ("toe.R", (lx, 0.095, 0.032), (lx, P["foot_len_fwd"], 0.032), "foot.R"),
    ]

    # T-pose hand digits (palm faces -Z, back of hand +Z, thumb points forward +Y, fingers extend +X)
    v2 = [
        ("thumb.R", (wrist_x + 0.028 * ls, 0.032 * ls, sh_z - 0.014 * ls),
                    (wrist_x + 0.072 * ls, 0.075 * ls, sh_z - 0.026 * ls), "hand.R"),
        ("index.R", (wrist_x + 0.082 * ls, 0.034 * ls, sh_z - 0.004 * ls),
                    (hand_end_x, 0.034 * ls, sh_z - 0.012 * ls), "hand.R"),
        ("fingers.R", (wrist_x + 0.082 * ls, -0.014 * ls, sh_z - 0.004 * ls),
                      (hand_end_x, -0.014 * ls, sh_z - 0.012 * ls), "hand.R"),
        ("prop.R", (grip_x, 0.0, sh_z - 0.022 * ls),
                   (grip_x, 0.0625, sh_z - 0.022 * ls), "hand.R"),
        ("hair.1", (0.0, -hd * 0.95, head_base + P["head_h"] * 0.65),
                   (0.0, -hd * 1.15, head_base + P["head_h"] * 0.25), "head"),
        ("hair.2", (0.0, -hd * 1.15, head_base + P["head_h"] * 0.25),
                   (0.0, -hd * 1.20, head_base - 0.05), "hair.1"),
    ]

    out = []
    for n, h, t, parent in legacy + v2:
        out.append((n, h, t, parent))
        if n.endswith(".R"):
            mn = n[:-2] + ".L"
            mp = parent[:-2] + ".L" if parent and parent.endswith(".R") else parent
            out.append((mn, (-h[0], h[1], h[2]), (-t[0], t[1], t[2]), mp))
    assert len(out) == 32
    return out


def rig_sockets_m(prop_name: str = "shorter") -> dict[str, tuple]:
    """Return the 18 legacy socket.* definitions in metres in T-pose."""
    P = PROPORTIONS[prop_name]
    ax = P["arm_x"]
    wrist_x = ax + P["upper_arm_len"] + P["forearm_len"]
    grip_x = wrist_x + 0.44 * P["hand_len"]
    sh_z = P["shoulder"]
    lx = P["leg_x"]
    hd = P["head_d"] * 0.5
    hb = P["head"]
    hh = P["head_h"]

    F, B, U, D, R, L = (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1), (1, 0, 0), (-1, 0, 0)
    raw = {
        "socket.head": ("head", (0.0, 0.0, P["skull_top"]), L, F),
        "socket.face": ("head", (0.0, hd, hb + hh * 0.50), L, U),
        "socket.eyes": ("head", (0.0, hd, hb + hh * 0.44), L, U),
        "socket.chest": ("chest", (0.0, 0.14 * P["torso_scale_y"], P["chest"] + 0.09), L, U),
        "socket.back": ("chest", (0.0, -0.14 * P["torso_scale_y"], P["chest"] + 0.09), R, U),
        "socket.jetpack.exhaust.R": ("chest", (0.14, -0.24, P["chest"] - 0.02), R, B),
        "socket.belt": ("pelvis", (0.0, 0.0, P["spine"]), L, U),
        "socket.shoulder.R": ("upper_arm.R", (ax, 0.0, P["shoulder_top"]), F, U),
        "socket.hip.R": ("pelvis", (0.19 * P["torso_scale_x"], 0.0, P["hip"] + 0.03), F, U),
        "socket.hand.R": ("hand.R", (grip_x, 0.008, sh_z - 0.020), F, L),
        "socket.hand.L": ("hand.L", (-grip_x, 0.008, sh_z - 0.020), F, R),
        "socket.foot.R": ("foot.R", (lx, 0.0, 0.0), L, U),
        "socket.glove.R": ("hand.R", (wrist_x, 0.0, sh_z), D, L),
    }

    def cross(a, b):
        return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])

    out = {}
    for n, (bone, loc, xa, za) in raw.items():
        out[n] = (bone, loc, xa, cross(za, xa), za)
        if n.endswith(".R") and n != "socket.hand.R":
            mb = bone[:-2] + ".L" if bone.endswith(".R") else bone
            mloc = (-loc[0], loc[1], loc[2])
            if n in ("socket.shoulder.R", "socket.hip.R"):
                mx, mz = B, U
            elif n == "socket.glove.R":
                mx, mz = D, R
            else:
                mx, mz = xa, za
            out[n[:-2] + ".L"] = (mb, mloc, mx, cross(mz, mx), mz)
    return dict(sorted(out.items()))
