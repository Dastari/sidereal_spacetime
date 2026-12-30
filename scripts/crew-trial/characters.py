"""Procedural high-craft voxel character generator for the crew-model trial.

Architecture (clean layered character pipeline):
1. `build_base_body_volumes(...)` builds the FULLY UNCLOTHED T-pose anatomical body
   (male / female with natural bust + cleavage, NO nipples, NO genital anatomy),
   sculpted head, 3D ears, expressive 32x32 face, and multi-shade stepped hair.
2. `add_coverall_layer(...)` fits the tailored orange/pink work coverall, harness straps,
   pockets, belt, wrist cuffs, fingerless gloves, and boots cleanly OVER the verified body
   (keeping exposed head, neck, and fingers/thumb seamless and hiding covered skin internally).
3. Everything is authored in clean T-pose (arms horizontal along +X/-X, palms down -Z,
   thumbs forward +Y) for effortless rigging and clean shoulder/armpit articulation.
"""
from __future__ import annotations

import math

from proportions import PROPORTIONS
from voxel_core import VoxelVolume, MeshData, hash_noise, mesh_volumes, smoothstep


CHARACTER_PALETTES: dict[str, dict[str, str]] = {
    "orange": {
        "skin": "#dc9360",
        "hair": "#5e2d10",
        "eye": "#46220c",
        "suit_primary": "#f2650a",
        "suit_secondary": "#e6eaf2",
        "accent": "#f0b828",
        "dark": "#1d294a",
        "metal": "#d4dae6",
        "face": "#ffffff",
    },
    "pink": {
        "skin": "#ebb28e",
        "hair": "#cf8618",
        "eye": "#3a1c0d",
        "suit_primary": "#ff2f92",
        "suit_secondary": "#242134",
        "accent": "#7e46f0",
        "dark": "#1e1c2c",
        "metal": "#d0d6e2",
        "face": "#ffffff",
    },
}


def _lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * max(0.0, min(1.0, t))


def _piecewise(t: float, pts: list[tuple[float, float]]) -> float:
    if t <= pts[0][0]:
        return pts[0][1]
    for i in range(len(pts) - 1):
        t0, v0 = pts[i]
        t1, v1 = pts[i + 1]
        if t <= t1:
            u = (t - t0) / max(1e-6, t1 - t0)
            return v0 + (v1 - v0) * u
    return pts[-1][1]


def build_base_body_volumes(
    char_id: str,
    prop_name: str = "shorter",
    lod: int = 0,
) -> tuple[VoxelVolume, VoxelVolume, tuple[float, float, float, float], dict]:
    """Build the unclothed anatomical T-pose body + sculpted head/face + hair volumes."""
    P = PROPORTIONS[prop_name]
    fem = (char_id == "pink")

    lod_mul = 1.0 if lod == 0 else 2.25
    vb = P["vox_body"] * lod_mul
    vh = P["vox_head"] * lod_mul

    body = VoxelVolume(vb, origin=(0.0, 0.0, 0.0))
    head_vol = VoxelVolume(vh, origin=(0.0, 0.0, P["head"]))

    ax = P["arm_x"]
    ua = P["upper_arm_len"]
    fa = P["forearm_len"]
    hl = P["hand_len"]
    elbow_x = ax + ua
    wrist_x = elbow_x + fa
    hand_end_x = wrist_x + hl

    lx = P["leg_x"]
    tsx = P["torso_scale_x"] * (0.90 if fem else 1.05)
    tsy = P["torso_scale_y"] * (0.90 if fem else 1.04)
    ls = P["limb_scale"] * (0.92 if fem else 1.04)

    ankle = P["ankle"]
    knee = P["knee"]
    crotch = P["crotch"]
    hip = P["hip"]
    spine = P["spine"]
    chest = P["chest"]
    shoulder = P["shoulder"]
    sh_top = P["shoulder_top"]
    neck_z = P["neck"]
    head_z = P["head"]

    # =========================================================================
    # 1. UNCLOTHED ANATOMICAL TORSO & PELVIS (T-pose)
    # Male: broad shoulders, sculpted pectorals (no nipples), athletic waist, clean mannequin pelvis
    # Female: graceful shoulders, sculpted bust with natural central cleavage (no nipples),
    #         defined waist, natural hip & glute contour, clean mannequin pelvis (no genital anatomy)
    # =========================================================================
    torso_z0 = crotch - 0.008
    torso_z1 = sh_top + 0.006

    def torso_rx(t: float) -> float:
        if fem:
            return tsx * _piecewise(t, [
                (0.00, 0.160),  # pelvis base blends cleanly into thighs
                (0.14, 0.174),  # smooth hip fullness
                (0.28, 0.156),  # upper hip taper
                (0.44, 0.128),  # defined natural waist
                (0.64, 0.148),  # ribcage
                (0.82, 0.166),  # upper chest
                (0.92, 0.162),  # smooth shoulder line
                (1.00, 0.118),  # trapezius taper into neck
            ])
        else:
            return tsx * _piecewise(t, [
                (0.00, 0.166),
                (0.16, 0.174),  # athletic hips
                (0.38, 0.154),  # tapered waist
                (0.66, 0.184),  # ribcage / lats
                (0.86, 0.194),  # broad heroic shoulders
                (0.94, 0.176),
                (1.00, 0.126),  # trapezius taper
            ])

    def torso_ry_front(t: float) -> float:
        if fem:
            return tsy * _piecewise(t, [
                (0.00, 0.090),
                (0.18, 0.094),  # flat smooth lower abdomen (no protruding belly island!)
                (0.42, 0.088),  # trim waist
                (0.62, 0.096),  # under-bust ribs
                (0.84, 0.094),  # upper chest
                (1.00, 0.074),
            ])
        else:
            return tsy * _piecewise(t, [
                (0.00, 0.094),
                (0.18, 0.098),  # flat athletic abdomen
                (0.42, 0.096),  # abs
                (0.72, 0.112),  # strong pectoral shelf
                (0.90, 0.104),
                (1.00, 0.080),
            ])

    def torso_ry_back(t: float) -> float:
        if fem:
            return tsy * _piecewise(t, [
                (0.00, 0.098),
                (0.14, 0.118),  # natural glute curve
                (0.30, 0.102),
                (0.44, 0.084),  # small of back hollow
                (0.74, 0.100),  # shoulder blades
                (0.92, 0.094),
                (1.00, 0.076),
            ])
        else:
            return tsy * _piecewise(t, [
                (0.00, 0.098),
                (0.16, 0.112),  # athletic glutes
                (0.40, 0.094),  # lower back
                (0.74, 0.114),  # upper back / shoulder blades
                (0.92, 0.104),
                (1.00, 0.082),
            ])

    # Fill anatomical torso voxel-by-voxel (separate front/back depth profiles + subtle spine & collarbone shading!)
    iz0 = int(math.floor(torso_z0 / vb))
    iz1 = int(math.ceil(torso_z1 / vb))
    for iz in range(iz0, iz1):
        zc = (iz + 0.5) * vb
        t = max(0.0, min(1.0, (zc - torso_z0) / max(1e-6, torso_z1 - torso_z0)))
        rx = torso_rx(t)
        ry_f = torso_ry_front(t)
        ry_b = torso_ry_back(t)
        ix_lim = int(math.ceil(rx / vb)) + 1
        iy_f_lim = int(math.ceil(ry_f / vb)) + 1
        iy_b_lim = int(math.ceil(ry_b / vb)) + 1
        for ix in range(-ix_lim, ix_lim + 1):
            xc = (ix + 0.5) * vb
            dx = abs(xc) / max(1e-6, rx)
            if dx > 1.04:
                continue
            for iy in range(-iy_b_lim, iy_f_lim + 1):
                yc = (iy + 0.5) * vb
                ry = ry_f if yc >= 0 else ry_b
                dy = abs(yc) / max(1e-6, ry)
                # Smooth mannequin cross-section (power 2.6: soft anatomical torso, not a sharp crate!)
                if (dx ** 2.6 + dy ** 2.6) <= 1.0:
                    sh = 0.99
                    # Subtle dorsal spine valley on the back (iz from waist up to upper back)
                    if yc < -ry * 0.72 and abs(xc) < vb * 1.1 and 0.25 < t < 0.88:
                        sh = 0.92
                    # Subtle collarbone highlight near top front of chest
                    if yc > ry * 0.70 and 0.84 < t < 0.94 and 0.03 < abs(xc) < rx * 0.75:
                        sh = 1.02
                    # Subtle abdominal center line / navel shade on front belly (no genital anatomy!)
                    if yc > ry * 0.75 and abs(xc) < vb * 0.8 and 0.26 < t < 0.55:
                        sh = 0.95
                    body.set(ix, iy, iz, "skin", sh, "torso")

    # Anatomical chest sculpting:
    if fem:
        # Smooth, natural anatomical female bust with clean central cleavage valley (NO nipples!)
        bust_z = chest + (sh_top - chest) * 0.42
        bust_sep_x = 0.045 * tsx
        bust_rx = 0.064 * tsx
        bust_ry = 0.052 * tsy
        bust_rz = 0.058 * tsy
        t_b = (bust_z - torso_z0) / max(1e-6, torso_z1 - torso_z0)
        base_yf = torso_ry_front(t_b)
        for sx in (1.0, -1.0):
            body.fill_ellipsoid_m(
                sx * bust_sep_x,
                base_yf - 0.002 * tsy,
                bust_z,
                bust_rx, bust_ry, bust_rz,
                slot="skin", shade=1.00, tag="torso", power=2.2,
            )
            body.fill_ellipsoid_m(
                sx * (bust_sep_x * 1.04),
                base_yf - 0.012 * tsy,
                bust_z + 0.028,
                bust_rx * 0.94, bust_ry * 0.60, 0.040,
                slot="skin", shade=0.99, tag="torso", power=2.2,
            )
        # Clean 1-voxel vertical cleavage valley (no sharp lower V-block)
        cleav_y0 = base_yf + bust_ry * 0.48
        body.clear_box_m(-vb * 0.52, cleav_y0, bust_z - 0.024, vb * 0.52, base_yf + bust_ry + 0.04, bust_z + 0.040, tag_filter="torso")
        body.paint_box_m(-vb * 0.85, base_yf - 0.01, bust_z - 0.028, vb * 0.85, base_yf + 0.05, bust_z + 0.038,
                         shade_mul=0.91, tag_filter="torso")
        body.paint_box_m(-0.10 * tsx, base_yf - 0.01, bust_z - bust_rz - vb * 0.4,
                         0.10 * tsx, base_yf + 0.06, bust_z - bust_rz + vb * 0.4,
                         shade_mul=0.92, tag_filter="torso")
    else:
        # Clean athletic male pectorals (smooth chest shelf, NO nipples!)
        pec_z = chest + (sh_top - chest) * 0.48
        t_p = (pec_z - torso_z0) / max(1e-6, torso_z1 - torso_z0)
        base_yf = torso_ry_front(t_p)
        for sx in (1.0, -1.0):
            body.fill_ellipsoid_m(
                sx * 0.066 * tsx,
                base_yf - 0.012,
                pec_z,
                0.072 * tsx, 0.032 * tsy, 0.046 * tsy,
                slot="skin", shade=1.00, tag="torso", power=2.4,
            )
        body.paint_box_m(-vb * 0.65, base_yf - 0.01, pec_z - 0.034, vb * 0.65, base_yf + 0.04, pec_z + 0.034,
                         shade_mul=0.94, tag_filter="torso")

    # Smooth V-tapered mannequin pelvic floor (zero bump on belly, zero genital anatomy!)
    for iz_p in range(int(math.floor((crotch - 0.035) / vb)), int(math.floor(crotch / vb)) + 1):
        zc_p = (iz_p + 0.5) * vb
        tp = max(0.0, min(1.0, (zc_p - (crotch - 0.035)) / 0.035))
        rx_p = _lerp(0.032, 0.135 * tsx, tp)
        ry_p = _lerp(0.048, 0.088 * tsy, tp)
        for ix in range(-int(math.ceil(rx_p / vb)) - 1, int(math.ceil(rx_p / vb)) + 2):
            dx = abs((ix + 0.5) * vb) / max(1e-6, rx_p)
            for iy in range(-int(math.ceil(ry_p / vb)) - 1, int(math.ceil(ry_p / vb)) + 2):
                dy = abs((iy + 0.5) * vb) / max(1e-6, ry_p)
                if dx * dx + dy * dy <= 1.0:
                    body.set(ix, iy, iz_p, "skin", 0.96, "torso")

    # =========================================================================
    # 2. NECK (natural sculpted neck rising cleanly from trapezius to skull base)
    # =========================================================================
    neck_rx = 0.048 if fem else 0.058
    neck_ry = 0.048 if fem else 0.058
    body.fill_rounded_column_m(
        lambda t: 0.0,
        lambda t: 0.0,
        lambda t: _lerp(neck_rx * 1.12, neck_rx * 0.96, t),
        lambda t: _lerp(neck_ry * 1.10, neck_ry * 0.96, t),
        sh_top - 0.010,
        head_z + 0.032,
        slot="skin",
        shade=0.97,
        tag="neck",
        power=2.2,
    )

    # =========================================================================
    # 3. UNCLOTHED ANATOMICAL LEGS & BARE FEET (athletic stance, calves, ankles, feet)
    # =========================================================================
    leg_z0 = 0.036
    leg_z1 = hip + 0.035

    for side, sx in (("R", 1.0), ("L", -1.0)):
        tag = f"leg_{side}"

        def leg_rx(t: float) -> float:
            base = _piecewise(t, [
                (0.00, 0.048),  # ankle
                (0.18, 0.062),  # calf fullness
                (0.34, 0.066),  # upper calf
                (0.47, 0.060),  # knee
                (0.74, 0.080),  # athletic thigh
                (0.90, 0.082),  # hip blend
                (1.00, 0.068),  # smooth taper into pelvis (ZERO outer hip shelf!)
            ])
            return base * (0.94 if fem else 1.03) * P["limb_scale"]

        def leg_ry(t: float) -> float:
            base = _piecewise(t, [
                (0.00, 0.052),  # ankle
                (0.24, 0.068),  # calf muscle
                (0.47, 0.064),  # knee
                (0.76, 0.084),  # thigh
                (0.92, 0.084),
                (1.00, 0.072),  # smooth pelvis blend
            ])
            return base * (0.94 if fem else 1.03) * P["limb_scale"]

        def leg_cx(t: float, s=sx) -> float:
            # Smooth continuous curve from grounded feet up into hip socket (no abrupt step!)
            return s * _piecewise(t, [(0.0, lx * 1.15), (0.80, lx * 0.96), (1.0, lx * 0.78)])

        body.fill_rounded_column_m(
            leg_cx,
            lambda t: -0.006 * math.sin(t * math.pi * 2.0) * (1.0 - t),  # subtle calf backward curve
            leg_rx,
            leg_ry,
            leg_z0,
            leg_z1,
            slot="skin",
            shade=0.99,
            tag=tag,
            power=2.4,
        )

        # Subtle knee cap & back-of-knee shading
        cx_kn = leg_cx(0.47)
        body.paint_box_m(cx_kn - 0.04, 0.03, knee - 0.02, cx_kn + 0.04, 0.09, knee + 0.02, shade_mul=1.02, tag_filter=tag)
        body.paint_box_m(cx_kn - 0.04, -0.09, knee - 0.015, cx_kn + 0.04, -0.03, knee + 0.015, shade_mul=0.90, tag_filter=tag)

        # Bare sculpted foot (heel, arch, instep, forefoot, stepped toes sitting cleanly on z=0.0!)
        fcx = leg_cx(0.0)
        fw = (0.050 if fem else 0.058) * P["limb_scale"]
        fy_heel = -0.072
        fy_toe = 0.165
        # Heel & midfoot
        body.fill_box_m(fcx - fw * 0.90, fy_heel, 0.0, fcx + fw * 0.90, 0.065, 0.056, "skin", 0.97, tag)
        # Instep slope
        body.fill_box_m(fcx - fw * 0.92, 0.020, 0.0, fcx + fw * 0.92, 0.125, 0.044, "skin", 0.99, tag)
        # Forefoot & toes
        body.fill_box_m(fcx - fw, 0.095, 0.0, fcx + fw, fy_toe, 0.030, "skin", 1.00, tag)
        # Subtle toe separation shading at very front
        body.paint_box_m(fcx - fw, fy_toe - 0.024, 0.0, fcx + fw, fy_toe + 0.01, 0.034, shade_mul=0.94, tag_filter=tag)

    # =========================================================================
    # 4. UNCLOTHED T-POSE ARMS & SCULPTED HANDS WITH THUMB + 4 FINGERS!
    # Arms extend horizontally along +X (.R) and -X (.L) at z = shoulder!
    # Palm faces DOWN (-Z), back of hand UP (+Z), thumb FORWARD (+Y).
    # =========================================================================
    for side, sx in (("R", 1.0), ("L", -1.0)):
        atag = f"arm_{side}"
        htag = f"hand_{side}"

        # Smooth deltoid shoulder cap flush with trapezius slope (ZERO upward shoulder spike!)
        sh_r = (0.044 if fem else 0.056) * P["limb_scale"]
        arm_z_center = shoulder - 0.018
        body.fill_ellipsoid_m(
            sx * (ax - 0.026), 0.0, arm_z_center,
            sh_r * 1.25, sh_r * 0.96, sh_r * 0.84,
            slot="skin", shade=0.99, tag=atag, power=2.2,
        )

        # Horizontal T-pose arm beam (fuller sculptural arms, smooth shoulder top!)
        def arm_ry(t: float) -> float:
            base = _piecewise(t, [
                (0.00, 0.056),  # deltoid
                (0.28, 0.055),  # bicep
                (0.52, 0.050),  # elbow
                (0.76, 0.048),  # forearm muscle
                (1.00, 0.041),  # wrist
            ])
            return base * (0.90 if fem else 1.05) * P["limb_scale"]

        def arm_rz(t: float) -> float:
            return arm_ry(t) * 0.90

        body.fill_rounded_beam_x_m(
            lambda t: 0.0,
            lambda t: arm_z_center,
            arm_ry,
            arm_rz,
            sx * (ax - 0.024),
            sx * (wrist_x + 0.010),
            slot="skin",
            shade=0.99,
            tag=atag,
            power=2.4,
        )

        # Subtle elbow crease shade on inner/front elbow
        body.paint_box_m(sx * (elbow_x - 0.014), 0.01, shoulder - 0.05,
                         sx * (elbow_x + 0.014), 0.07, shoulder + 0.05,
                         shade_mul=0.92, tag_filter=atag)

        # SCULPTED T-POSE HAND (palm down -Z, thumb forward +Y, 4 distinct fingers along sx*X!)
        palm_x0 = sx * (wrist_x - 0.004)
        palm_x1 = sx * (wrist_x + hl * 0.52)
        py0 = -0.044 * ls
        py1 = 0.046 * ls
        pz0 = arm_z_center - 0.022 * ls
        pz1 = arm_z_center + 0.020 * ls

        # Palm block
        body.fill_box_m(min(palm_x0, palm_x1), py0, pz0, max(palm_x0, palm_x1), py1, pz1,
                        "skin", 0.99, htag)

        # 4 distinct sculpted fingers extending along sx * X (slight natural curve downward toward palm!)
        finger_specs = [
            (0.022 * ls, 0.045 * ls, hl * 0.95, 1.00),  # index
            (-0.002 * ls, 0.020 * ls, hl * 1.02, 0.98), # middle
            (-0.024 * ls, -0.003 * ls, hl * 0.95, 0.96),# ring
            (-0.044 * ls, -0.025 * ls, hl * 0.84, 0.94),# pinky
        ]
        for fy0, fy1, flen, fsh in finger_specs:
            fx_base = sx * (wrist_x + hl * 0.48)
            fx_mid = sx * (wrist_x + hl * 0.74)
            fx_tip = sx * (wrist_x + flen)
            body.fill_box_m(min(fx_base, fx_mid), fy0, arm_z_center - 0.018 * ls,
                            max(fx_base, fx_mid), fy1, arm_z_center + 0.015 * ls,
                            "skin", fsh, htag)
            body.fill_box_m(min(fx_mid, fx_tip), fy0, arm_z_center - 0.026 * ls,
                            max(fx_mid, fx_tip), fy1, arm_z_center + 0.008 * ls,
                            "skin", fsh * 0.96, htag)

        # Sculpted Thumb extending forward (+Y) and slightly outward (+sx*X) and down (-Z)
        tx0 = sx * (wrist_x + hl * 0.14)
        tx1 = sx * (wrist_x + hl * 0.56)
        body.fill_box_m(min(tx0, tx1), 0.036 * ls, arm_z_center - 0.024 * ls,
                        max(tx0, tx1), 0.082 * ls, arm_z_center + 0.008 * ls,
                        "skin", 1.00, htag)

    # =========================================================================
    # 5. SCULPTED HEAD (100% FLAT FRONT FACE PLANE + TAPERED JAW/CHIN + EARS!)
    # =========================================================================
    hw = P["head_w"] * 0.5
    hd = P["head_d"] * 0.5
    hh = P["head_h"]

    nhx = int(round(hw / vh))
    nhy = int(round(hd / vh))
    nhz = int(round(hh / vh))

    face_x_min = -nhx * vh
    face_x_max = nhx * vh
    face_z_min = P["head"]
    face_z_max = P["head"] + nhz * vh

    iy_front = nhy - 1
    for iz in range(nhz):
        tz = (iz + 0.5) / nhz
        if iz == 0:
            x_trim = 3 if fem else 2
            y_front_cur = iy_front - 1
            y_back_cur = -(nhy - 2)
        elif iz == 1:
            x_trim = 2 if fem else 1
            y_front_cur = iy_front
            y_back_cur = -(nhy - 1)
        elif iz == 2 and fem:
            x_trim = 1
            y_front_cur = iy_front
            y_back_cur = -nhy
        elif tz > 0.78:
            x_trim = 1 if tz <= 0.88 else 2
            y_front_cur = iy_front - (0 if tz <= 0.86 else 1)
            y_back_cur = -(nhy - 1)
        else:
            x_trim = 0
            y_front_cur = iy_front
            y_back_cur = -nhy

        cur_x_lim = max(3, nhx - x_trim)
        for ix in range(-cur_x_lim, cur_x_lim):
            at_outer_x = (ix == -cur_x_lim or ix == cur_x_lim - 1)
            for iy in range(y_back_cur, y_front_cur + 1):
                if at_outer_x and iy == y_back_cur:
                    continue
                is_front = (iy == y_front_cur)
                slot = "face" if is_front else "skin"
                sh = 1.00 if is_front else (0.94 if iz <= 2 else 0.99)
                head_vol.set(ix, iy, iz, slot, sh, "head")

    # 3D sculpted voxel ears
    ear_z0 = int(round(nhz * 0.28))
    ear_z1 = int(round(nhz * 0.56))
    for sx in (1, -1):
        ex = nhx if sx > 0 else -(nhx + 1)
        for ez in range(ear_z0, ear_z1):
            for ey in (-2, -1, 0):
                if (ez == ear_z0 or ez == ear_z1 - 1) and ey == -2:
                    continue
                sh = 0.90 if (ey == -1 and ear_z0 < ez < ear_z1 - 1) else 0.99
                head_vol.set(ex, ey, ez, "skin", sh, "head")

    # =========================================================================
    # 6. HAIR: LUSH MULTI-SHADE STEPPED CURLS (ORANGE) & OPEN SIDE-PARTED WAVY BOB (PINK)
    # =========================================================================
    def lock_shade(ix: int, iy: int, iz: int, base: float = 0.88, amp: float = 0.28) -> float:
        c1 = hash_noise(ix // 2, iy // 2, iz // 2, seed=41)
        c2 = hash_noise((ix + 1) // 2, iy // 2, (iz + 1) // 2, seed=73)
        f1 = hash_noise(ix, iy, iz, seed=101)
        v = 0.56 * c1 + 0.26 * c2 + 0.18 * f1
        return max(0.46, min(1.06, base + v * amp))

    if not fem:
        # ORANGE: BIG, LUSH, FLUFFY ROUNDED DOME OF STEPPED 2x2 CURLS + EXPOSED EARS!
        top_h = nhz + (5 if lod == 0 else 2)
        for iz in range(int(round(nhz * 0.20)), top_h + 1):
            tz = (iz + 0.5) / nhz
            for ix in range(-(nhx + 6), nhx + 6):
                xc = (ix + 0.5) * vh
                for iy in range(-(nhy + 6), nhy + 5):
                    yc = (iy + 0.5) * vh
                    # Organic bumpy 3D curl field across the ENTIRE crown, front, sides & back!
                    c_lump = 0.5 + 0.5 * hash_noise(ix // 2, iy // 2, iz // 2, seed=23)
                    c_sub = 0.5 + 0.5 * hash_noise((ix + 1) // 2, (iy + 1) // 2, (iz + 1) // 2, seed=59)
                    c_wave = 0.5 + 0.5 * math.sin(ix * 1.05 + iz * 0.85) * math.cos(iy * 1.05 - iz * 0.65)
                    curl_pad = (1.55 + 1.55 * (0.48 * c_lump + 0.27 * c_sub + 0.25 * c_wave)) * vh

                    in_hair = False
                    # 1. Plump, lively curly crown dome (tz >= 0.72)
                    if tz >= 0.72:
                        dz = max(0.0, (tz - 0.84) / 0.44)
                        r_sc = math.sqrt(max(0.0, 1.0 - dz * dz * 0.82))
                        rx_h = (hw + curl_pad * 1.22) * r_sc
                        ry_h = (hd + curl_pad * 1.15) * r_sc
                        if rx_h > 0 and ry_h > 0:
                            if ((abs(xc) / rx_h) ** 2.3 + (abs(yc) / ry_h) ** 2.3) <= 1.0:
                                in_hair = True
                    # 2. Lively stepped curly bangs stepping down over upper forehead (clear of brows!)
                    if not in_hair and yc >= (iy_front - 0.5) * vh and tz >= 0.66 and tz < 0.84:
                        dip = 0.73 - 0.065 * math.cos(ix * 1.15 + 0.4) - 0.03 * (1.0 if abs(ix) >= nhx - 2 else 0.0)
                        if tz >= dip and abs(xc) <= hw + vh * 2.2 and yc <= hd + vh * (1.0 + 1.1 * c_lump):
                            in_hair = True
                    # 3. Curly temples above & behind ears + neat thin sideburn in front of ear
                    # (LEAVES 3D EARS CLEARLY VISIBLE at ey in [-2..0], ez in [ear_z0..ear_z1]!)
                    if not in_hair and abs(xc) >= hw * 0.72 and tz >= 0.22 and tz < 0.80:
                        in_ear_zone = (ear_z0 - 1 <= iz <= ear_z1 and -2 <= iy <= 1)
                        above_ear = (tz >= 0.58 and yc <= hd * 0.82 and abs(xc) <= hw + curl_pad * 1.16)
                        sideburn = (yc >= vh * 1.5 and yc <= hd * 0.58 and tz >= 0.36 and tz <= 0.62 and abs(xc) <= hw + vh * 1.05)
                        behind_ear = (yc <= -vh * 2.0 and tz >= 0.22 and abs(xc) <= hw + curl_pad * 1.10)
                        if not in_ear_zone and (above_ear or sideburn or behind_ear):
                            if ((abs(xc) / (hw + curl_pad * 1.20)) ** 2.3 + (abs(yc) / (hd + curl_pad * 1.10)) ** 2.3) <= 1.0:
                                in_hair = True
                    # 4. Full curly back down to nape
                    if not in_hair and yc <= -hd * 0.20 and tz >= 0.20 and tz < 0.80:
                        nape_t = smoothstep(0.18, 0.52, tz)
                        rx_b = (hw + curl_pad * 1.12) * _lerp(0.78, 1.05, nape_t)
                        ry_b = (hd + curl_pad * 1.18) * _lerp(0.84, 1.05, nape_t)
                        if ((abs(xc) / rx_b) ** 2.3 + (abs(yc) / ry_b) ** 2.3) <= 1.0:
                            in_hair = True

                    if in_hair:
                        existing = head_vol.cells.get((ix, iy, iz))
                        if existing is not None and existing[0] in ("face", "skin"):
                            if not (tz >= 0.78 and yc >= (iy_front - 0.5) * vh):
                                continue
                        # Rich 4-shade curl cluster contrast (dark crevices vs bright chestnut curl tops!)
                        curl_hi = 0.14 * (c_lump - 0.5) + 0.10 * (c_wave - 0.5)
                        crown_lift = 0.08 * smoothstep(0.70, 1.20, tz) - 0.10 * smoothstep(0.45, 0.18, tz)
                        sh = lock_shade(ix, iy, iz, base=0.84 + crown_lift + curl_hi, amp=0.26)
                        head_vol.set(ix, iy, iz, "hair", sh, "hair")
    else:
        # PINK: LUSH HONEY-GOLD WAVY BOB WITH TRUE OPEN DIAGONAL SIDE PART!
        # Forehead triangle & BOTH brows stay completely open and bright;
        # soft golden hair sweeps diagonally across upper forehead, curves gently around cheeks,
        # and rounds softly at jaw/collar level!
        top_h = nhz + (4 if lod == 0 else 2)
        low_iz = -int(round(0.036 / vh))

        def pink_part_z(xc_m: float) -> float:
            """Diagonal forehead hairline opening: peaks high at part (xc = -hw*0.26), sweeps down toward temples!"""
            u = (xc_m + hw * 0.26) / max(1e-6, hw)
            if u >= 0.0:
                # Viewer-left sweep (from part at tz=0.92 sweeping diagonally down to temple at tz=0.60)
                return 0.92 - 0.28 * min(1.15, u * 0.88)
            else:
                # Viewer-right sweep (steep clean curve opening above right brow down to temple at tz=0.64)
                return 0.92 - 0.34 * min(1.10, (-u) * 1.18)

        for iz in range(low_iz, top_h + 1):
            tz = (iz + 0.5) / nhz
            bob_bell = 1.0 + 0.26 * math.exp(-((tz - 0.28) / 0.36) ** 2) - 0.14 * smoothstep(0.04, -0.18, tz)
            for ix in range(-(nhx + 6), nhx + 6):
                xc = (ix + 0.5) * vh
                part_cut_z = pink_part_z(xc)
                for iy in range(-(nhy + 6), nhy + 4):
                    yc = (iy + 0.5) * vh
                    wave_phase = math.sin(tz * 4.5 + (0.35 if xc >= 0 else -0.35))
                    lock_rib = 0.5 + 0.5 * math.sin(ix * 0.95 + wave_phase * 0.85)
                    pad = (1.25 + 0.85 * lock_rib) * vh

                    in_hair = False
                    htag = "hair"

                    # 1. Lush rounded dome crown (RESPECTS the diagonal forehead part cut on front face!)
                    if tz >= 0.72:
                        dz = max(0.0, (tz - 0.86) / 0.40)
                        r_sc = math.sqrt(max(0.0, 1.0 - dz * dz * 0.82))
                        rx_h = (hw + vh * 2.6 + pad * 0.45) * r_sc
                        ry_h = (hd + vh * 2.0 + pad * 0.40) * r_sc
                        if rx_h > 0 and ry_h > 0:
                            if ((abs(xc) / rx_h) ** 2.2 + (abs(yc) / ry_h) ** 2.2) <= 1.0:
                                # Carve clean open side-part triangle on the front forehead!
                                if yc >= (iy_front - 1.5) * vh and abs(xc) < hw * 0.92 and tz < part_cut_z:
                                    in_hair = False
                                else:
                                    in_hair = True

                    # 2. Sweeping side bangs along the diagonal part line (frames temple gracefully!)
                    if not in_hair and yc >= (iy_front - 1.5) * vh and tz >= 0.58 and tz < 0.92:
                        if tz >= part_cut_z and abs(xc) <= hw + vh * 2.6 and yc <= hd + vh * 1.15:
                            in_hair = True

                    # 3. Soft rounded wavy side framing locks (zero temple skin gap!)
                    if not in_hair and tz < 0.88:
                        inner_x = hw * _lerp(0.92, 0.94, smoothstep(-0.12, 0.72, tz))
                        outer_x = (hw + vh * 2.3 + pad * 0.65) * bob_bell
                        # Front edge curves gracefully around cheeks, closes temple cleanly at top
                        front_y = hd * _lerp(0.35, 0.88, smoothstep(-0.12, 0.78, tz))
                        if xc > 0:
                            front_y += vh * 0.60
                        tip_z = -0.14 + 0.08 * math.sin(ix * 1.1 + iy * 0.7) + 0.07 * (abs(xc) / max(1e-6, outer_x))
                        if tz >= tip_z and abs(xc) >= inner_x and abs(xc) <= outer_x and yc <= front_y and yc >= -hd - vh * 2.2:
                            if ((abs(xc) / outer_x) ** 2.4 + (max(0.0, -yc) / (hd + vh * 2.5)) ** 2.4) <= 1.06:
                                in_hair = True
                                if tz < 0.12 and yc < -hd * 0.25:
                                    htag = "hair_tail"

                    # 4. Lush wavy back bob
                    if not in_hair and yc <= -hd * 0.28 and tz < 0.82:
                        tip_z_b = -0.16 + 0.07 * math.cos(ix * 1.0)
                        rx_b = (hw + vh * 2.3 + pad * 0.55) * bob_bell
                        ry_b = (hd + vh * 2.4 + pad * 0.55) * (1.0 + 0.08 * math.sin(tz * 4.5))
                        if tz >= tip_z_b and abs(xc) <= rx_b and yc >= -ry_b:
                            if ((abs(xc) / rx_b) ** 2.2 + (abs(yc) / ry_b) ** 2.2) <= 1.0:
                                in_hair = True
                                if tz < 0.18:
                                    htag = "hair_tail"

                    if in_hair:
                        existing = head_vol.cells.get((ix, iy, iz))
                        if existing is not None and existing[0] in ("face", "skin"):
                            if not (yc >= (iy_front - 0.5) * vh and tz >= part_cut_z):
                                continue
                        # Rich golden vertical lock shading (highlights on wave crests, deep warm amber in grooves)
                        wave_sh = 0.14 * math.sin(ix * 0.95 + wave_phase * 0.85)
                        crown_lift = 0.08 * smoothstep(0.65, 1.15, tz) - 0.10 * smoothstep(0.18, -0.18, tz)
                        sh = lock_shade(ix, iy, iz, base=0.86 + crown_lift + wave_sh, amp=0.16)
                        head_vol.set(ix, iy, iz, "hair", sh, htag)

    face_uv_bounds = (face_x_min, face_x_max, face_z_min, face_z_max)
    info = {
        "vb": vb, "vh": vh, "tsx": tsx, "tsy": tsy, "ls": ls,
        "torso_z0": torso_z0, "torso_z1": torso_z1,
        "torso_rx": torso_rx, "torso_ry_front": torso_ry_front, "torso_ry_back": torso_ry_back,
    }
    return body, head_vol, face_uv_bounds, info


def add_coverall_layer(
    body: VoxelVolume,
    char_id: str,
    prop_name: str,
    info: dict,
):
    """Fit tailored orange/pink work coverall, pockets, harness, belt, cuffs, fingerless gloves & boots
    cleanly OVER the verified T-pose unclothed body volume!"""
    P = PROPORTIONS[prop_name]
    fem = (char_id == "pink")
    vb = info["vb"]
    tsx, tsy, ls = info["tsx"], info["tsy"], info["ls"]
    torso_z0, torso_z1 = info["torso_z0"], info["torso_z1"]
    torso_rx = info["torso_rx"]
    torso_ry_front = info["torso_ry_front"]

    ax = P["arm_x"]
    ua = P["upper_arm_len"]
    fa = P["forearm_len"]
    hl = P["hand_len"]
    elbow_x = ax + ua
    wrist_x = elbow_x + fa
    lx = P["leg_x"]
    ankle = P["ankle"]
    knee = P["knee"]
    crotch = P["crotch"]
    hip = P["hip"]
    spine = P["spine"]
    chest = P["chest"]
    shoulder = P["shoulder"]
    sh_top = P["shoulder_top"]
    neck_z = P["neck"]

    def cloth_panel_shade(ix, iy, iz):
        return hash_noise(ix // 3, iy // 3, iz // 3, seed=11) * 0.015

    # 1. Coverall torso shell (+1 voxel over skin body, covers full pelvis crotch so ZERO skin peeks out!)
    def suit_rx(t: float) -> float:
        return torso_rx(t) + vb * (1.10 if fem else 1.25)

    def suit_ry(t: float) -> float:
        if fem:
            return tsy * _piecewise(t, [
                (0.00, 0.116),
                (0.18, 0.122),
                (0.42, 0.106),
                (0.70, 0.126),
                (0.90, 0.116),
                (1.00, 0.100),
            ]) + vb * 0.55
        else:
            return tsy * _piecewise(t, [
                (0.00, 0.118),
                (0.18, 0.120),
                (0.40, 0.114),
                (0.72, 0.126),
                (0.90, 0.122),
                (1.00, 0.108),
            ]) + vb * 0.65

    # Ensure ZERO bare skin remains visible under the coverall crotch/pelvis!
    body.paint_box_m(-0.24, -0.16, crotch - 0.055, 0.24, 0.16, sh_top + 0.010, slot="suit_primary", shade=0.95, tag_filter="torso")

    body.fill_rounded_column_m(
        lambda t: 0.0, lambda t: 0.0,
        suit_rx, suit_ry,
        torso_z0 - 0.020, sh_top + 0.006,
        slot="suit_primary", shade=0.99, tag="torso", power=5.2, noise_fn=cloth_panel_shade,
    )

    # Rolled coverall collar + inner shirt trim + open neck V-notch
    col_rx = 0.086 if fem else 0.098
    col_ry = 0.080 if fem else 0.090
    body.fill_rounded_column_m(
        lambda t: 0.0, lambda t: 0.0,
        lambda t: col_rx, lambda t: col_ry,
        sh_top - 0.012, neck_z + 0.026,
        slot="suit_primary", shade=0.95, tag="torso", power=3.2,
    )
    body.fill_rounded_column_m(
        lambda t: 0.0, lambda t: 0.006,
        lambda t: col_rx - vb * 0.9, lambda t: col_ry - vb * 0.9,
        sh_top, neck_z + 0.034,
        slot="suit_secondary", shade=0.98, tag="torso", power=3.0,
    )
    body.fill_box_m(-0.030, 0.012, neck_z + 0.002, 0.030, 0.12, neck_z + 0.044, "skin", 0.98, "neck")

    # Placket, buttons, chest pockets, name badge, harness straps, belt/tabs, back yoke
    t_waist = (spine - torso_z0) / max(1e-6, torso_z1 - torso_z0)
    t_chest = (chest + 0.065 - torso_z0) / max(1e-6, torso_z1 - torso_z0)
    y_chest_f = suit_ry(t_chest)
    y_waist_f = suit_ry(t_waist)
    x_waist = suit_rx(t_waist)
    x_chest = suit_rx(t_chest)

    body.paint_box_m(-0.014, 0.05, spine + 0.02, 0.014, 0.20, sh_top - 0.01, shade_mul=0.91, tag_filter="torso")
    for bz in ((spine + 0.060, chest + 0.035, chest + 0.110) if not fem else (chest + 0.045, chest + 0.115)):
        if bz < sh_top - 0.025:
            tb = (bz - torso_z0) / max(1e-6, torso_z1 - torso_z0)
            yf = suit_ry(tb)
            body.fill_box_m(-0.008, yf - 0.008, bz - 0.008, 0.008, yf + vb * 0.65, bz + 0.008,
                            "suit_secondary" if not fem else "dark", 1.00, "torso_detail")

    pk_z0 = chest + 0.018
    pk_z1 = chest + 0.102
    pk_x_in = 0.040 if not fem else 0.034
    pk_x_out = min(x_chest - 0.022, 0.132 if not fem else 0.112)
    for sx in (1, -1):
        x0, x1 = (pk_x_in, pk_x_out) if sx > 0 else (-pk_x_out, -pk_x_in)
        body.fill_box_m(x0, y_chest_f - 0.015, pk_z0, x1, y_chest_f + vb * 0.85, pk_z1,
                        "suit_primary", 0.96, "torso_detail")
        body.fill_box_m(x0, y_chest_f - 0.008, pk_z1 - 0.024, x1, y_chest_f + vb * 1.35, pk_z1 + 0.004,
                        "suit_primary", 1.03, "torso_detail")
        body.paint_box_m(x0, y_chest_f - 0.008, pk_z1 - 0.036, x1, y_chest_f + vb * 1.6, pk_z1 - 0.022,
                         shade_mul=0.80, tag_filter="torso_detail")

    # Left chest badge
    badge_z0 = pk_z1 + 0.022
    body.fill_box_m(-pk_x_out + 0.010, y_chest_f - 0.010, badge_z0, -pk_x_in - 0.006, y_chest_f + vb * 1.05, badge_z0 + 0.019,
                    "suit_secondary" if not fem else "dark", 1.00, "torso_detail")

    # Harness straps & buckle clips
    st_x_in = 0.090 if not fem else 0.074
    st_x_out = 0.128 if not fem else 0.106
    for sx in (1, -1):
        x0, x1 = (st_x_in, st_x_out) if sx > 0 else (-st_x_out, -st_x_in)
        body.fill_box_m(x0, y_chest_f - 0.025, pk_z1 + 0.006, x1, y_chest_f + vb * 1.05, sh_top + vb * 0.85,
                        "dark", 0.94, "torso_detail")
        body.fill_box_m(x0, -y_chest_f - vb * 0.4, sh_top - 0.010, x1, y_chest_f + vb * 0.75, sh_top + vb * 0.95,
                        "dark", 0.96, "torso_detail")
        body.fill_box_m(x0, -y_chest_f - vb * 0.95, chest - 0.01, x1, -y_chest_f + 0.02, sh_top + vb * 0.85,
                        "dark", 0.90, "torso_detail")
        body.fill_box_m(x0 - 0.003, y_chest_f - 0.006, pk_z1 + 0.022, x1 + 0.003, y_chest_f + vb * 1.55, pk_z1 + 0.046,
                        "accent", 1.04, "torso_detail")

    # Back yoke & waist seam
    body.paint_box_m(-x_chest, -0.20, sh_top - 0.088, x_chest, -0.04, sh_top - 0.068, shade_mul=0.84, tag_filter="torso")
    body.paint_box_m(-0.014, -0.20, spine + 0.01, 0.014, -0.04, sh_top - 0.08, shade_mul=0.90, tag_filter="torso")

    # Waist belt (orange) / tailored side tabs (pink)
    belt_z0, belt_z1 = spine - 0.022, spine + 0.026
    if not fem:
        body.fill_rounded_column_m(
            lambda t: 0.0, lambda t: 0.0,
            lambda t: x_waist + vb * 0.85, lambda t: y_waist_f + vb * 0.85,
            belt_z0, belt_z1, slot="dark", shade=0.92, tag="torso_detail", power=4.8,
        )
        for lx_b in (-0.105, -0.052, 0.052, 0.105):
            body.fill_box_m(lx_b - 0.010, y_waist_f - 0.01, belt_z0 - 0.004,
                            lx_b + 0.010, y_waist_f + vb * 1.35, belt_z1 + 0.004,
                            "suit_primary", 0.99, "torso_detail")
        body.fill_box_m(-0.036, y_waist_f - 0.005, belt_z0 - 0.005,
                        0.036, y_waist_f + vb * 1.75, belt_z1 + 0.005,
                        "accent", 1.04, "torso_detail")
    else:
        for sx in (1, -1):
            x0, x1 = (x_waist - 0.025, x_waist + vb * 1.05) if sx > 0 else (-x_waist - vb * 1.05, -x_waist + 0.025)
            body.fill_box_m(x0, -0.055, belt_z0 - 0.003, x1, 0.068, belt_z1 + 0.003,
                            "dark", 0.92, "torso_detail")
        body.fill_box_m(-0.010, y_waist_f - 0.005, spine - 0.009,
                        0.010, y_waist_f + vb * 1.15, spine + 0.009,
                        "dark", 0.96, "torso_detail")

    # 2. Coverall legs + cargo pockets + knee pads + sculpted work boots (over bare legs/feet!)
    leg_z0 = ankle - 0.012
    leg_z1 = hip + 0.035
    for side, sx in (("R", 1.0), ("L", -1.0)):
        tag = f"leg_{side}"

        def leg_rx(t: float) -> float:
            base = _piecewise(t, [(0.00, 0.072), (0.22, 0.076), (0.48, 0.074), (0.76, 0.088), (1.00, 0.092)])
            return base * (0.94 if fem else 1.05) * P["limb_scale"]

        def leg_ry(t: float) -> float:
            base = _piecewise(t, [(0.00, 0.076), (0.22, 0.082), (0.48, 0.078), (0.76, 0.094), (1.00, 0.098)])
            return base * (0.94 if fem else 1.04) * P["limb_scale"]

        def leg_cx(t: float, s=sx) -> float:
            return s * _lerp(lx * 1.15, lx * 0.95, t)

        body.fill_rounded_column_m(
            leg_cx, lambda t: 0.0, leg_rx, leg_ry, leg_z0, leg_z1,
            slot="suit_primary", shade=0.98, tag=tag, power=4.6, noise_fn=cloth_panel_shade,
        )

        # Cargo pockets & knee pads
        tp_z0 = knee + (hip - knee) * 0.28
        tp_z1 = knee + (hip - knee) * 0.68
        cx_tp, rx_tp, ry_tp = leg_cx(0.72), leg_rx(0.72), leg_ry(0.72)
        ox0, ox1 = cx_tp + sx * (rx_tp - 0.015), cx_tp + sx * (rx_tp + vb * 0.95)
        body.fill_box_m(min(ox0, ox1), -0.046, tp_z0, max(ox0, ox1), 0.046, tp_z1, "suit_primary", 0.95, tag)
        body.fill_box_m(min(ox0, ox1), -0.046, tp_z1 - 0.022, max(ox0, ox1) + sx * vb * 0.3, 0.046, tp_z1 + 0.004, "suit_primary", 1.03, tag)
        body.fill_box_m(cx_tp - 0.042, ry_tp - 0.012, tp_z0 + 0.012, cx_tp + 0.042, ry_tp + vb * 0.80, tp_z1 - 0.012, "suit_primary", 0.96, tag)

        cx_kp, ry_kp = leg_cx(0.48), leg_ry(0.48)
        body.fill_box_m(cx_kp - 0.048, ry_kp - 0.012, knee - 0.048, cx_kp + 0.048, ry_kp + vb * 0.95, knee + 0.050, "suit_primary", 0.93, tag)
        body.paint_box_m(cx_kp - 0.065, ry_kp - 0.01, knee - 0.009, cx_kp + 0.065, ry_kp + vb * 1.5, knee + 0.009, shade_mul=0.84, tag_filter=tag)

        # Boots
        bcx = leg_cx(0.0)
        bw = (0.074 if fem else 0.084) * P["limb_scale"]
        by0, by1 = -P["foot_len_back"] - 0.006, P["foot_len_fwd"] + 0.012
        sole_h = 0.036
        sole_slot = "accent" if not fem else "dark"
        body.fill_box_m(bcx - bw - vb * 0.35, by0, 0.0, bcx + bw + vb * 0.35, by1, sole_h, sole_slot, 0.96, tag)
        body.fill_box_m(bcx - bw, by0 + 0.004, sole_h, bcx + bw, 0.092, ankle + 0.028, "suit_primary", 0.97, tag)
        body.fill_box_m(bcx - bw + 0.004, 0.070, sole_h, bcx + bw - 0.004, by1 - 0.008, sole_h + 0.066, "suit_primary", 1.00, tag)
        body.fill_box_m(bcx - bw + 0.010, by1 - 0.052, sole_h, bcx + bw - 0.010, by1 - 0.002, sole_h + 0.044, "suit_primary", 1.03, tag)
        if not fem:
            body.fill_box_m(bcx - bw - vb * 0.45, by0 + 0.008, ankle - 0.004, bcx + bw + vb * 0.45, 0.102, ankle + 0.042, "suit_secondary", 0.99, tag)
            body.paint_box_m(bcx - bw - vb, by0, ankle + 0.012, bcx + bw + vb, 0.115, ankle + 0.022, shade_mul=0.84, tag_filter=tag)
        else:
            # Sleek pink coverall boot with stepped pink ankle collar & crisp dark sole (no chunky dark shin cuff!)
            body.fill_box_m(bcx - bw - vb * 0.25, by0 + 0.006, ankle - 0.004, bcx + bw + vb * 0.25, 0.095, ankle + 0.026, "suit_primary", 0.91, tag)

    # 3. Coverall T-pose sleeves, shoulder patches, gauntlets & fingerless work gloves (leaving fingers skin!)
    arm_z_center = shoulder - 0.018
    for side, sx in (("R", 1.0), ("L", -1.0)):
        atag = f"arm_{side}"
        htag = f"hand_{side}"

        def slv_ry(t: float) -> float:
            base = _piecewise(t, [(0.00, 0.068), (0.28, 0.065), (0.52, 0.059), (0.78, 0.056), (1.00, 0.050)])
            return base * (0.88 if fem else 1.05) * P["limb_scale"]

        body.fill_ellipsoid_m(
            sx * (ax - 0.016), 0.0, arm_z_center + 0.004,
            slv_ry(0.0) * 1.25, slv_ry(0.0) * 1.06, slv_ry(0.0) * 0.96,
            slot="suit_primary", shade=0.99, tag=atag, power=3.2, noise_fn=cloth_panel_shade,
        )
        body.fill_rounded_beam_x_m(
            lambda t: 0.0, lambda t: arm_z_center, slv_ry, lambda t: slv_ry(t) * 0.98,
            sx * (ax - 0.024), sx * (wrist_x + 0.004),
            slot="suit_primary", shade=0.98, tag=atag, power=4.4, noise_fn=cloth_panel_shade,
        )
        # Elbow fold crease & bicep panel seam
        body.paint_box_m(sx * (elbow_x - 0.012), -0.09, arm_z_center - 0.09, sx * (elbow_x + 0.012), 0.09, arm_z_center + 0.09,
                         shade_mul=0.87, tag_filter=atag)
        # Upper arm shoulder patch (on top +Z outer side in T-pose -> faces outward when arms lower!)
        pt_x0, pt_x1 = sx * (ax + 0.032), sx * (ax + 0.104)
        r_pt = slv_ry(0.18)
        body.fill_box_m(min(pt_x0, pt_x1), -0.030, arm_z_center + r_pt - 0.010,
                        max(pt_x0, pt_x1), 0.030, arm_z_center + r_pt + vb * 0.90,
                        "suit_secondary" if not fem else "accent", 0.99, atag)
        body.fill_box_m(min(pt_x0, pt_x1) + 0.014, -0.016, arm_z_center + r_pt + vb * 0.2,
                        max(pt_x0, pt_x1) - 0.014, 0.016, arm_z_center + r_pt + vb * 1.15,
                        "accent" if not fem else "dark", 0.96, atag)
        # Prominent wrist cuff gauntlet
        cuff_r = slv_ry(0.95) + vb * 0.90
        body.fill_rounded_beam_x_m(
            lambda t: 0.0, lambda t: arm_z_center,
            lambda t, r=cuff_r: _lerp(r * 1.08, r * 0.96, t),
            lambda t, r=cuff_r: _lerp(r * 1.08, r * 0.96, t),
            sx * (wrist_x - 0.078), sx * (wrist_x + 0.012),
            slot="suit_secondary", shade=0.99, tag=atag, power=4.4,
        )
        # Wrist strap accent on gauntlet
        body.fill_box_m(sx * (wrist_x - 0.052), -0.022, arm_z_center + cuff_r - 0.010,
                        sx * (wrist_x - 0.022), 0.022, arm_z_center + cuff_r + vb * 0.65,
                        "dark" if not fem else "suit_primary", 0.92, atag)
        # Fingerless work glove over palm (leaves sculpted skin fingers & thumb exposed!)
        gx0 = sx * (wrist_x - 0.004)
        gx1 = sx * (wrist_x + hl * 0.48)
        body.fill_box_m(min(gx0, gx1), -0.048 * ls, arm_z_center - 0.025 * ls,
                        max(gx0, gx1), 0.048 * ls, arm_z_center + 0.024 * ls,
                        "suit_secondary", 0.97, htag)


def build_character(
    char_id: str,
    prop_name: str = "shorter",
    lod: int = 0,
    clothed: bool = True,
) -> tuple[MeshData, dict]:
    """Build MeshData and metadata for ('orange'|'pink', 'today'|'shorter'|'tall', lod=0|1, clothed=True|False)."""
    P = PROPORTIONS[prop_name]
    body, head_vol, face_uv_bounds, info = build_base_body_volumes(char_id, prop_name, lod=lod)
    if clothed:
        add_coverall_layer(body, char_id, prop_name, info)

    ax = P["arm_x"]
    elbow_x = ax + P["upper_arm_len"]
    wrist_x = elbow_x + P["forearm_len"]
    joint_keep_z = [P["ankle"], P["knee"], P["hip"], P["spine"], P["chest"], P["shoulder"], P["neck"], P["head"]]
    joint_keep_x = [ax, elbow_x, wrist_x]

    mesh = mesh_volumes(
        [body, head_vol],
        face_uv_bounds=face_uv_bounds,
        joint_keep_z=joint_keep_z,
        joint_keep_x=joint_keep_x,
        greedy=True,
    )

    meta = {
        "char_id": char_id,
        "proportion": prop_name,
        "lod": lod,
        "clothed": clothed,
        "voxels_body": len(body.cells),
        "voxels_head": len(head_vol.cells),
        "triangles": mesh.tri_count(),
        "slots": mesh.slots_used(),
        "draws": len(mesh.slots_used()),
        "height_m": round(max(p[2] for p in mesh.positions) - min(p[2] for p in mesh.positions), 4),
        "min_z": round(min(p[2] for p in mesh.positions), 4),
        "max_z": round(max(p[2] for p in mesh.positions), 4),
    }
    return mesh, meta


if __name__ == "__main__":
    for clothed in (False, True):
        lbl = "CLOTHED" if clothed else "BASE   "
        for cid in ("orange", "pink"):
            m0, meta0 = build_character(cid, "shorter", lod=0, clothed=clothed)
            m1, meta1 = build_character(cid, "shorter", lod=1, clothed=clothed)
            print(f"{lbl} {cid:6s} shorter LOD0: tris={meta0['triangles']:5d} draws={meta0['draws']} h={meta0['height_m']:.3f}m | LOD1: tris={meta1['triangles']:4d}")
