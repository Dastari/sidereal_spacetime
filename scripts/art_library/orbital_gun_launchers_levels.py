"""Laser collimators and four-round missile cassettes."""

from math import cos, sin, tau
from mathutils import Matrix
from gun_kit.levels_common import (
    Fitting,
    distant,
    muzzle,
    P,
    B,
    M,
    C,
    E,
    W,
    cham,
    box,
    pipe,
    cyl,
    turn,
    rear,
    extract,
    tube,
    swing,
    skew,
    loft,
    foot,
    sight,
    fins,
    vents,
    ringpack,
    disk,
)

KINDS = ("laser-cannon", "missile-pod")


def far_level(Block, spec, technology):
    return distant(level, Block, spec, technology)


def level(Block, spec, technology):
    g = Fitting(Block, spec, technology)
    if g.kind == "laser-cannon":
        return g.roof(laserbody, laserhead)
    return g.roof(pod)


def laserbody(m, g):
    kind = g.kind
    t = g.t
    pz = g.pz
    h = pz
    foot(m, h, 0.381 - (t - 2) * 0.011, False, t)
    # As on the pinned lance, high pitched cheeks flank a wide black optical cradle.
    a = [0, 0, 0.502, 0.46, 0.414, 0.383][t]
    b = [0, 0, 0.48, 0.39, 0.325, 0.257][t]
    cham(m, B, 0, -0.18, h, 0.53, 0.711, 0.344, 0.072)
    rear(m, -a - 0.075, h - 0.022, 0.39)
    for s in [-1, 1]:
        x = s * [0, 0, 0.382, 0.368, 0.359, 0.323][t]
        loft(
            m,
            B,
            [
                (-a - 0.049, x * 0.886, h, 0.089, 0.105, 0.044),
                (-a + 0.122, x, h, 0.125, 0.251, 0.065),
                (0.114, x, h, 0.126, 0.247, 0.056),
                (b + 0.07, x * 0.869, h - 0.051, 0.099, 0.103, 0.038),
            ],
        )
        loft(
            m,
            P + "~casing0",
            [
                (-a, s * 0.401, h, 0.058, 0.092, 0.036),
                (-a + 0.168, x + s * 0.047, h, 0.079, 0.214, 0.066),
                (0.089, x + s * 0.045, h, 0.081, 0.202, 0.056),
                (b, x * 0.96, h - 0.038, 0.069, 0.101, 0.031),
            ],
        )
        vents(m, x + s * 0.121, -0.049, h - 0.048, 0.276, 0.141, t + 1)
        if t == 2:
            pipe(
                m,
                C,
                [
                    (x, -0.142, h + 0.06),
                    (x + s * 0.15, -0.17, h + 0.123),
                    (x + s * 0.158, -0.454, h + 0.123),
                    (x, -0.61, h + 0.047),
                    (s * 0.109, -0.604, h + 0.031),
                ],
                0.034,
            )
            for k in [-1, 1]:
                tube(m, M, x + s * 0.145, 0, h + 0.124, 0.041, -0.32 + k * 0.085, -0.291 + k * 0.085)
        if t == 3:
            cham(m, C, x, -0.117, h + 0.245, 0.194, 0.39, 0.041, 0.038)
        if t == 4:
            fins(m, x, -0.178, h + 0.245, 0.185, 0.316, 0.074, 6)
            tube(m, C, x + s * 0.118, 0, h + 0.168, 0.034, -0.291, 0.153)
        if t == 5:
            tube(m, C, x, 0, h + 0.224, 0.082, -0.435, -0.026, 12, 0.011)
            ringpack(m, x, -0.367, h + 0.224, 0.088, 0.28, 7)
            for y in [-0.421, -0.073]:
                box(m, P, x, y, h + 0.258, 0.209, 0.044, 0.099)
        if s == 1:
            sight(m, x, 0.163, h + 0.191, 0.166, 0.56, kind)
    cham(m, C, 0, -a + 0.012, h + 0.182, 0.492, 0.24, 0.113, 0.046)
    box(m, B, 0, -a, h + 0.24, 0.318, 0.094, 0.014)
    box(m, E, 0, -a, h + 0.253, 0.218, 0.032, 0.013)


def laserhead(m, g):
    t = g.t
    tips = g.tips
    L = tips[0][1]
    # The emission window is recessed behind a faceted armoured collimator.
    end = L - [0, 0, 0.304, 0.346, 0.294, 0.252][t]
    tube(m, B, 0, 0, 0, 0.141, -0.29, end + 0.042, 12, 0.014)
    tube(m, E, 0, 0, 0, 0.149, 0.1, end, 12, 0)
    hood = [0, 0, 0.334, 0.619, 0.406, 0.275][t] * L
    loft(
        m,
        P,
        [
            (-0.313, 0, 0, 0.193, 0.171, 0.053),
            (-0.198, 0, 0, 0.231, 0.217, 0.071),
            (hood - 0.101, 0, 0, 0.23, 0.214, 0.066),
            (hood, 0, 0, 0.183, 0.18, 0.05),
        ],
    )
    box(m, B, 0, (hood - 0.27) * 0.5, 0.215, 0.239, hood + 0.064, 0.021)
    box(m, E, 0, (hood - 0.27) * 0.5, 0.23, 0.123, hood + 0.009, 0.017)
    for s in [-1, 1]:
        if t == 2:
            pipe(
                m,
                C,
                [
                    (s * 0.192, 0.291, 0.06),
                    (s * 0.275, 0.476, 0.074),
                    (s * 0.275, end - 0.14, 0.074),
                    (s * 0.187, end + 0.105, 0.076),
                ],
                0.029,
            )
            if s == 1:
                for y in [0.485, 0.696]:
                    tube(m, P, 0, 0, 0, 0.193, L * y, L * y + 0.093, 10, 0.014)
        if t == 3:
            for i in range(4):
                skew(m, M, s * 0.231, 0.22 + i * 0.112, 0, 0.019, 0.059, 0.237, 0.29)
            if s == 1:
                tube(m, B, 0, 0, 0, 0.18, hood + 0.034, end - 0.014, 12, 0.011)
        if t == 4:
            loft(
                m,
                P,
                [
                    (hood - 0.21, s * 0.204, 0, 0.064, 0.147, 0.039),
                    (0.655 * L, s * 0.252, 0, 0.072, 0.164, 0.022),
                    (end + 0.123, s * 0.171, 0, 0.037, 0.113, 0.028),
                ],
            )
            fins(m, s * 0.23, 0.606 * L, 0.138, 0.09, 0.264 * L, 0.05, 8)
        if t == 5:
            for j in [-1, 1]:
                pipe(
                    m,
                    P,
                    [
                        (s * 0.139, hood - 0.12, j * 0.117),
                        (s * 0.218, hood + 0.055, j * 0.157),
                        (s * 0.218, end - 0.13, j * 0.157),
                        (s * 0.133, end + 0.086, j * 0.129),
                    ],
                    0.033,
                )
            tube(m, M, s * 0.159, 0, 0, 0.021, hood - 0.041, end + 0.05, 8, 0)
    if t == 4:
        ringpack(m, 0, hood + 0.015, 0, 0.164, end - hood - 0.03, 9)
    if t == 5:
        for i in range(0, 4, 3 if m.far else 1):
            y = hood + 0.029 + (end - hood - 0.09) * i / 3
            tube(m, B, 0, 0, 0, 0.173, y, y + 0.094, 12, 0.009)
            tube(m, C, 0, 0, 0, 0.182, y + 0.03, y + 0.067, 12, 0.007)
        if not m.far:
            extract(m, 0, 0.094, 0.231, 0.099)
    m.lathe(C, (0, 0, 0), [(end, 0.204), (end + 0.042, 0.238), (L - 0.086, 0.238), (L - 0.049, 0.201)], 12, 1)
    if t >= 4:
        ringpack(m, 0, L - 0.197, 0, 0.244, 0.103, 5 if t == 4 else 7)
    disk(m, 0, L, 0, 0.192)
    if t == 5:
        for j in range(0, 6, 3 if m.far else 2 if m.small else 1):
            i = len(m.p.verts)
            box(m, P, 0, L - 0.078, 0.204, 0.058, 0.114, 0.052)
            swing(m, i, "Y", tau * j / 6)


def pod(m, g):
    t = g.t
    n = g.n
    # Centres, mouth depth and tilt are tied to launcherTubes, including the width of its occluder.
    hw = {1: 0.37, 2: 0.205, 3: 0.138}[n]
    hh = {1: 0.25, 2: 0.275, 3: 0.285}[n]
    r = min(hw, hh) * 0.44
    packs = {1: [0], 2: [-0.26, 0.26], 3: [-0.325, 0, 0.325]}[n]
    cyl(m, B, 0, 0, 0, 0.388 - (t - 2) * 0.012, 0, 0.18, 12, 2, 0.014)
    cham(m, B, 0, 0, 0.211, 0.782, 0.415, 0.139, 0.053)
    for si in [-1, 1]:
        cham(m, P, si * 0.315, -0.047, 0.265, 0.166, 0.454, 0.122, 0.031)
        box(m, C, si * 0.315, 0.158, 0.278, 0.096, 0.054, 0.079)
        if m.far or n == 1:
            continue
        pipe(
            m, M, [(si * 0.182, -0.292, 0.474), (si * 0.182, -0.322, 0.235), (si * 0.083, -0.218, 0.173)], 0.026
        )
    for x in [0.415, -0.415] if n == 1 else [0] if n == 2 else [-0.1625, 0.1625]:
        m.box(B, x, -0.046, 0.509, 0.093, 0.337, 0.552, 0.026)
        m.box(P, x, -0.059, 0.777, 0.119, 0.263, 0.135, 0.022)
        box(m, E, x, -0.022, 0.85, 0.059, 0.088, 0.018)
        cyl(m, M, x, 0.01, 0.623, 0.081, -0.085, 0.085, 8, 0, 0.009)
    for x in packs:
        start = len(m.p.verts)
        a = -0.31 + (t - 2) * 0.038
        if t == 2:
            m.box(P, 0, -0.027, 0, 2 * hw + 0.011, 0.409, 2 * hh, 0.041)
            for si in [-1, 1]:
                if x * si < 0 or (n == 3 and x == 0):
                    continue
                box(m, B, si * (hw + 0.008), -0.023, 0, 0.012, 0.246, 0.245)
                for k in [-1, 1]:
                    tube(m, C, si * (hw + 0.015), 0, 0.066 * k, 0.029, a - 0.023, 0.125, 6, 0)
            for s in [-1, 1]:
                box(m, B, 0, -0.012, s * hh, hw * 1.56, 0.277, 0.028)
            for k in [-1, 1]:
                tube(m, C, 0, 0, k * hh / 2, min(0.07, r), a - 0.103, -0.19)
        if t == 3:
            cham(m, P, 0, -0.06, -hh * 0.63, hw * 2, 0.456, hh * 0.79, 0.046)
            for s in [-1, 1]:
                tube(m, C, s * hw / 2, 0, hh / 2, r * 1.05, a, 0.205, 10, 0.009)
                tube(m, M, s * hw / 2, 0, -hh / 2, r * 0.88, a, 0.08)
            m.box(P, 0, -0.134, 0, 2 * hw + 0.012, 0.076, 2 * hh, 0.055)
        if t == 4:
            m.box(P, 0, 0.015, 0, 2 * hw, 0.456, 2 * hh - 0.025, 0.061)
            for si in [-1, 1]:
                if x * si < 0 or (n == 3 and x == 0):
                    continue
                box(m, B, si * (hw - 0.002), 0, 0, 0.012, 0.267, 0.21)
                for k in [-1, 0, 1]:
                    box(m, M, si * (hw + 0.01), k * 0.075, 0, 0.014, 0.042, 0.169)
            for s in [-1, 1]:
                for b in [-1, 1]:
                    tube(m, C, s * hw / 2, 0, b * hh / 2, r * 0.9, a - 0.061, -0.172)
            for i in range(0, 4, 2 if m.far else 1):
                box(m, M, 0, -0.106 + 0.071 * i, hh - 0.008, hw * 1.31, 0.04, 0.016)
        if t == 5:
            for s in [-1, 1]:
                for b in [-1, 1]:
                    tube(m, B, s * hw / 2, 0, b * hh / 2, r * 1.064, a, 0.255, 8, 0.01)
                    if not m.far and x * s >= 0:
                        tube(m, C, s * hw / 2, 0, b * hh / 2, r * 1.085, 0.015, 0.154, 8, 0.008)
                if x * s < 0 or (n == 3 and x == 0):
                    continue
                box(m, P, s * (hw - 0.015), 0.011, 0, 0.032, 0.379, hh * 0.48)
                for b in [-1, 1]:
                    box(m, P, s * (hw - 0.023), 0.015, b * hh * 0.845, 0.047, 0.39, 0.044)
            # The armoured rear contact plate closes this end of each tube.
            extract(m, 0, 0.028, hh - 0.024, hw * 0.55)
        m.box(B if t != 4 else C, 0, 0.251, 0, 2 * hw, 0.10, 2 * hh, 0.04)
        for s in [-1, 1]:
            for b in [-1, 1]:
                X = s * hw / 2
                Z = b * hh / 2
                muzzle(m, X, Z, 0.294, 0.358, r, 0.849 * r, 8)
                # The loaded indicator rests directly on the bore. Its back is hidden.
                ring = []
                for i in range(6):
                    angle = tau * i / 6
                    ring.append(len(m.p.verts))
                    m.p.verts.append((X + r * 0.57 * cos(angle), 0.362, Z + r * 0.57 * sin(angle)))
                m.p.faces.append(ring[::-1])
                m.p.slots.append("gun_mark@round")
        # Move the front 9 mm back into the same masking plane as T1.
        for i in range(start, len(m.p.verts)):
            xx, yy, zz = m.p.verts[i]
            if yy > 0.34:
                m.p.verts[i] = (xx, yy - 0.01, zz)
        if t < 5:
            cham(m, C, 0, 0.181, hh, 0.99 * hw, 0.089, 0.025, 0.012)
        box(m, W, 0, 0.245, hh, 0.079, 0.053, 0.018)
        turn(m, start, Matrix.Rotation(0.56, 3, "X"), (x, 0, 0.62))
    podarmor(m, g)
    start = len(m.p.faces)
    packfeed(m, g)
    m.p.joint(start, "ram")


def podarmor(m, g):
    t = g.t
    n = g.n
    # Keep full pack depth, shoulder pivots and the armoured cheeks even where the loader is a cassette.
    hw = [0, 0.37, 0.205, 0.138][n]
    hh = [0, 0.25, 0.275, 0.285][n]
    xs = {1: [0], 2: [-0.26, 0.26], 3: [-0.325, 0, 0.325]}[n]
    for x in xs:
        j = len(m.p.verts)
        a = [0, 0, -0.383, -0.348, -0.321, -0.293][t]
        m.box(P + "~casing0", 0, a + 0.083, 0, 2 * hw + 0.009, 0.176, hh * 2 + 0.029, 0.043)
        m.box(B, 0, a + 0.014, 0, 2 * hw - 0.036, 0.041, hh * 1.85, 0.032)
        # Four rear contacts follow the same tube locations as the live front mask.
        for sx in [-1, 1]:
            for sz in [-1, 1]:
                u = sx * hw * 0.5
                v = sz * hh * 0.5
                r = min(hw, hh) * 0.356
                if not m.far or n > 1 and t != 5:
                    tube(m, C, u, 0, v, r * 0.83, a - 0.046, a + 0.014, 6)
            if x * sx < 0 or (n == 3 and x == 0):
                continue
            u = sx * (hw - 0.009)
            loft(
                m,
                P,
                [
                    (a, u, 0, 0.028, hh * 0.77, 0.017),
                    (a + 0.073, u, 0, 0.033, hh, 0.021),
                    (0.202, u, 0, 0.033, hh, 0.018),
                    (0.288, u, 0, 0.024, hh - 0.025, 0.015),
                ],
            )
            if t == 2 and n > 1:
                tube(m, C, u + sx * 0.041, 0, 0.08, 0.028, a - 0.053, 0.197, 8, 0.004)
                tube(m, M, u + sx * 0.041, 0, -0.095, 0.018, a, 0.204, 8, 0)
            if t >= 3:
                vents(m, u + sx * 0.034, -0.035, 0.022, 0.33, 0.209, 3 if t == 3 else 6 if t == 4 else 8)
            if t == 5:
                for yy in [a + 0.092, 0.142]:
                    box(m, C, u + sx * 0.038, yy, 0, 0.031, 0.063, hh * 1.69)
                    if m.compact:
                        continue
                    for b in [-1, 1]:
                        cyl(m, M, u + sx * 0.047, yy, b * hh * 0.62, 0.019, -0.018, 0.018, 6, 0)
        if t == 2:
            cham(m, P, 0, -0.079, hh, 2 * hw - 0.018, 0.446, 0.042, 0.024)
            for b in [-1, 1]:
                tube(m, B, b * hw * 0.716, 0, hh + 0.029, 0.024, a, 0.194, 6, 0)
            box(m, C, 0, -0.137, hh + 0.029, 1.13 * hw, 0.133, 0.022)
            loft(
                m,
                C,
                [
                    (-0.528, 0, hh + 0.059, 0.043, 0.047, 0.015),
                    (-0.311, 0, hh + 0.101, 0.066, 0.046, 0.016),
                    (-0.096, 0, hh + 0.041, 0.058, 0.035, 0.01),
                ],
            )
            cyl(m, M, 0, -0.492, hh + 0.066, 0.027, -0.058, 0.058, 8, 0)
        if t == 3:
            for b in [-1, 1]:
                m.box(P, 0, b * 0.133, hh - 0.008, 2 * hw, 0.063, 0.079, 0.017)
            for s in [-1, 1]:
                tube(m, M, s * hw * 0.5, 0, hh * 0.471, 0.088 if n == 2 else 0.067, -0.26, -0.057)
        if t == 4:
            cham(m, P, 0, -0.042, hh, 2 * hw - 0.008, 0.466, 0.034, 0.028)
            fins(m, 0, -0.059, hh + 0.029, hw * 1.425, 0.303, 0.04, 7)
            for b in [-1, 1]:
                tube(m, C, b * hw * 0.822, 0, hh + 0.016, 0.018, -0.242, 0.208, 6, 0)
        if t == 5:
            for s in [-1, 1]:
                u = s * hw * 0.5
                tube(
                    m,
                    C,
                    u,
                    0,
                    hh / 2,
                    0.096 if n == 2 else 0.069 if n == 3 else 0.116,
                    a + 0.09,
                    0.21,
                    10,
                    0.011,
                )
                if not m.far:
                    ringpack(m, u, a + 0.119, hh / 2, 0.1 if n == 2 else 0.075 if n == 3 else 0.12, 0.172, 2)
                box(m, P, s * (hw - 0.035), -0.016, hh, 0.065, 0.485, 0.053)
            m.box(C, 0, a - 0.051, 0.106, hw * 1.892, 0.123, hh * 1.41, 0.029)
            for s in [] if m.small else [-1, 1]:
                for b in [-1, 1]:
                    tube(
                        m,
                        M,
                        s * hw * 0.5,
                        0,
                        0.106 + b * hh * 0.313,
                        hw * 0.205,
                        a - 0.142,
                        a - 0.109,
                        8,
                        0.004,
                    )
            for yy in [-0.197, 0.189]:
                m.box(P, 0, yy, hh, hw * 2, 0.071, 0.076, 0.018)
            box(m, B, 0, 0.18, hh + 0.046, hw, 0.052, 0.013)
            box(m, W, 0, 0.18, hh + 0.056, hw * 0.76, 0.019, 0.011)
        swing(m, j, "X", 0.56, (x, 0, 0.62))
    for s in [-1, 1]:
        x = s * (0.423 if n == 1 else 0.458)
        cyl(m, M, x, -0.018, 0.558, 0.097, -0.086, 0.086, 10, 0, 0.011)
        cyl(m, C, x, -0.018, 0.558, 0.062, -0.093, 0.093, 10, 0)
        if t == 2:
            pipe(
                m,
                C,
                [
                    (s * 0.274, -0.212, 0.332),
                    (s * 0.441, -0.292, 0.405),
                    (s * 0.449, -0.341, 0.606),
                    (s * 0.344, -0.259, 0.672),
                ],
                0.034,
            )
        if t == 3:
            cham(m, P, x * 0.776, -0.185, 0.321, 0.151, 0.56, 0.114, 0.031)
        if t == 4:
            for i in range(0, 3, 2 if m.far else 1):
                skew(m, M, x * 0.895, -0.356 + 0.089 * i, 0.341, 0.063, 0.042, 0.217, 0.45)
        if t == 5 and (not m.far or n > 1):
            pipe(
                m,
                C,
                [
                    (s * 0.164, -0.265, 0.296),
                    (s * 0.321, -0.376, 0.329),
                    (s * 0.344, -0.418, 0.508),
                    (s * 0.298, -0.324, 0.543),
                ],
                0.029,
            )


def packfeed(m, g):
    t = g.t
    if t == 2:
        for s in [-1, 1]:
            tube(m, B, s * 0.508, 0, 0.511, 0.076, -0.453, 0.067, 10, 0.009)
            tube(m, C, s * 0.508, 0, 0.511, 0.081, -0.339, -0.161, 10, 0.011)
    if t == 3:
        m.box(P, 0, -0.429, 0.542, 0.541, 0.244, 0.183, 0.043)
        fins(m, 0, -0.463, 0.633, 0.412, 0.167, 0.028, 4)
    if t == 4:
        for s in [-1, 1]:
            for i in range(0, 6, 3 if m.far else 2):
                skew(m, M, s * 0.529, -0.229 + i * 0.071, 0.682, 0.123, 0.028, 0.147, 0.54)
    if t == 5:
        for s in [-1, 1]:
            x = s * 0.308
            tube(m, M, x, 0, 0.518, 0.043, -0.551, -0.251, 8, 0.007)
            tube(m, C, x, 0, 0.518, 0.059, -0.564, -0.456, 8, 0.007)
            if not m.small:
                pipe(m, B, [(x, -0.495, 0.467), (x, -0.529, 0.281), (x * 0.56, -0.282, 0.226)], 0.023)
