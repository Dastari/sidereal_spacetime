"""Railgun coil packs and flak trays."""

from math import pi, tau
from gun_kit.levels_common import (
    Fitting,
    distant,
    muzzle,
    P,
    B,
    M,
    Dk,
    C,
    E,
    H,
    T,
    cham,
    box,
    pipe,
    cyl,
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
)

KINDS = ("railgun", "flak-cannon")


def far_level(Block, spec, technology):
    return distant(level, Block, spec, technology)


def level(Block, spec, technology):
    g = Fitting(Block, spec, technology)
    if g.kind == "railgun":
        return g.roof(railbody, railhead)
    return g.roof(flakbody, flakhead)


def railbody(m, g):
    kind = g.kind
    t = g.t
    pz = g.pz
    h = pz
    foot(m, h, 0.383 - (t - 2) * 0.014, False, t)
    a = 0.543 - (t - 2) * 0.043
    # Capacitors on both sides charge through the bus in the centre.
    cham(m, B, 0, -0.096, h - 0.037, 0.626, 0.739, 0.316, 0.069)
    rear(m, -a, h, 0.38)
    for s in [-1, 1]:
        x = s * 0.26
        loft(
            m,
            P + "~casing0",
            [
                (-a, x, h, 0.063, 0.111, 0.033),
                (-a + 0.096, x, h, 0.095, 0.195, 0.042),
                (0.122, x, h, 0.1, 0.183, 0.039),
                (0.341, x * 0.75, h, 0.082, 0.08, 0.028),
            ],
        )
        cham(m, C, x, -0.13, h + 0.184, 0.139, 0.435, 0.027, 0.021)
        if s > 0:
            sight(m, x, 0.162, h + 0.144, 0.15, 0.533, kind)
        if t < 4:
            count = 4 if t == 2 else 2
            rr = 0.078 if t == 2 else 0.115
            box(m, B, s * 0.426, -0.168, h - 0.119, 0.24, 0.72 if t == 2 else 0.59, 0.086)
            for i in range(count):
                y = -0.41 + 0.165 * i if t == 2 else -0.319 + 0.258 * i
                cx = s * (0.448 if t == 2 else 0.409)
                cyl(m, M, cx, y, h, rr, -0.096, 0.112, 10, 2)
                cyl(m, C, cx, y, h, rr * 1.02, 0.099, 0.172, 10, 2, 0.014)
                cyl(m, B, cx, y, h, rr * 0.45, 0.17, 0.19, 8, 2)
                if t == 3:
                    cyl(m, E, cx, y, h, rr * 0.97, 0.046, 0.083, 10, 2)
            pipe(
                m,
                C,
                [
                    (s * 0.435, -a + 0.033, h + 0.094),
                    (s * 0.39, -a - 0.079, h + 0.15),
                    (s * 0.148, -a - 0.079, h + 0.145),
                    (s * 0.113, -a + 0.021, h + 0.139),
                ],
                0.021,
            )
        else:
            x = s * (0.407 if t == 4 else 0.37)
            tube(m, E, x, 0, h, 0.117, -a, 0.15, 12, 0.017)
            for y in [-a + 0.021, 0.106]:
                tube(m, C, x, 0, h, 0.139, y, y + 0.052, 10, 0.008)
            for j in range(0, 5 if t == 4 else 9, 3 if m.far else 1 if t == 4 else 2):
                y = -a + 0.097 + j * (a - 0.028) / (4 if t == 4 else 8)
                tube(m, H, x, 0, h, 0.126, y, y + (0.063 if t == 4 else 0.022), 10, 0)
            if t == 4:
                cham(m, P, x, -0.117, h + 0.124, 0.172, 0.541, 0.077, 0.038)
            else:
                for si in [-1, 1]:
                    tube(m, P, x + si * 0.079, 0, h + 0.097, 0.024, -a, 0.131)
                extract(m, x, -0.159, h + 0.114, 0.084)
    fins(m, 0, -0.124, h + 0.128, 0.282, 0.399, 0.048, 3 + t)
    cham(m, C, 0, -a + 0.053, h + 0.158, 0.308, 0.174, 0.065, 0.025)
    box(m, E, 0, -a + 0.063, h + 0.196, 0.077, 0.119, 0.014)


def railhead(m, g):
    t = g.t
    tips = g.tips
    L = tips[0][1]
    x0 = [0, 0, 0.139, 0.122, 0.112, 0.108][t]
    m.box(B, 0, 0.209, 0, 0.458, 0.41, 0.264, 0.061)
    for s in [-1, 1]:
        x = x0 * s
        loft(
            m,
            P,
            [
                (0.084, x, 0, 0.081, 0.106, 0.029),
                (0.37, x * 1.17, 0, 0.109, 0.125, 0.033),
                (L - 0.245, x * 1.17, 0, 0.097, 0.102, 0.022),
                (L, x, 0, 0.065, 0.054, 0.014),
            ],
        )
        box(m, M, s * (x0 - 0.05), L * 0.55, 0.011, 0.046, L * 0.899, 0.129)
        box(m, E, s * (x0 - 0.052), L * 0.554, 0.077, 0.029, L * 0.84, 0.017)
        if t == 2:
            pipe(
                m,
                C,
                [
                    (s * 0.212, 0.242, 0),
                    (s * 0.311, 0.439, 0.028),
                    (s * 0.311, L * 0.659, 0.028),
                    (s * 0.179, L * 0.795, 0),
                ],
                0.034,
            )
            for y in [0.403, 0.925, 1.254]:
                box(m, B, s * 0.298, y, 0.032, 0.087, 0.074, 0.115)
        if t == 3:
            loft(
                m,
                B,
                [
                    (0.269, s * 0.208, 0, 0.081, 0.128, 0.046),
                    (0.572, s * 0.228, 0, 0.108, 0.149, 0.045),
                    (1.171, s * 0.224, 0, 0.057, 0.109, 0.022),
                    (1.537, s * 0.18, 0, 0.031, 0.078, 0.019),
                ],
            )
            for i in range(4):
                skew(m, C, s * 0.28, 0.507 + i * 0.112, 0.114, 0.071, 0.062, 0.019, -0.094)
        if t == 4:
            for i in range(7):
                y = 0.366 + i * 0.174
                box(m, H, s * 0.227, y, 0, 0.067, 0.085, 0.157)
                box(m, B, s * 0.153, y, 0.124, 0.103, 0.107, 0.032)
        if t == 5:
            box(m, B, s * 0.174, 0.981, 0.118, 0.098, 1.348, 0.038)
            for j in range(3):
                a = 0.354 + 0.432 * j
                box(m, C, s * 0.173, a + 0.172, 0.139, 0.069, 0.337, 0.037)
                fins(m, s * 0.262, a + 0.148, 0.022, 0.077, 0.298, 0.178, 6)
            for y in [0.33, 1.52]:
                extract(m, s * 0.156, y, 0.139, 0.052)
        box(m, T, x, L - 0.032, 0, 0.125, 0.064, 0.084)
    for v in {2: [0.194, 0.486, 0.769], 3: [0.244, 0.762], 4: [0.212, 0.831], 5: [0.175, 0.469, 0.864]}[t]:
        m.box(
            C if t != 5 else M,
            0,
            L * v,
            0.01,
            0.61 if t == 2 else 0.547 if t == 3 else 0.511,
            0.113 if t < 4 else 0.069,
            0.323,
            0.049,
        )
        box(m, B, 0, L * v, 0.175, 0.248, 0.073 if t < 4 else 0.046, 0.012)
        if t >= 4:
            box(m, E, 0, L * v, 0.183, 0.109, 0.033, 0.008)


def flakbody(m, g):
    kind = g.kind
    t = g.t
    n = g.n
    pz = g.pz
    tips = g.tips
    h = pz
    foot(m, h, 0.387 - (t - 2) * 0.013, False, t)
    # The shallow tray and upright shell noses are the identity of the flak mount.
    a = [0, 0, 0.557, 0.481, 0.437, 0.402][t]
    w = [0, 0, 0.497, 0.471, 0.442, 0.418][t]
    cham(m, B, 0, -0.063, h - 0.035, w * 2, a + 0.37, 0.196, 0.069)
    box(m, Dk, 0, -a * 0.47, h + 0.058, 1.79 * w, a, 0.052)
    for s in [-1, 1]:
        x = s * w * 0.926
        loft(
            m,
            P + "~casing0",
            [
                (-a, x, h, 0.038, 0.104, 0.023),
                (-a + 0.112, x, h, 0.066, 0.183, 0.024),
                (0.252, x, h, 0.066, 0.168, 0.029),
                (0.367, x, h - 0.022, 0.037, 0.072, 0.019),
            ],
        )
        cham(m, C, x, -0.116, h + 0.171, 0.101, a + 0.042, 0.024, 0.018)
        vents(m, x + s * 0.065, 0.103, h, 0.209, 0.139, 2 + t)
        if t == 2:
            cham(m, P, s * 0.505, -0.264, h + 0.024, 0.193, 0.533, 0.231, 0.041)
            for i in range(3):
                cyl(m, M, s * 0.52, -0.426 + i * 0.144, h, 0.062, 0.138, 0.241, 8, 2)
                m.lathe(
                    C,
                    (s * 0.52, -0.426 + i * 0.144, h),
                    [(0.238, 0.062), (0.288, 0.041), (0.312, 0.013)],
                    7,
                    2,
                )
        if t == 3:
            cyl(m, C, x, -0.235, h, 0.152, -0.104, 0.104, 10, 0, 0.017)
            cyl(m, M, x, -0.235, h, 0.082, -0.121, 0.121, 8, 0)
        if t == 4:
            fins(m, x, -0.171, h + 0.18, 0.134, 0.45, 0.087, 8)
            pipe(
                m,
                C,
                [
                    (s * 0.29, -0.414, h + 0.038),
                    (s * 0.478, -0.356, h + 0.085),
                    (s * 0.478, -0.053, h + 0.099),
                    (s * 0.341, 0.02, h + 0.127),
                ],
                0.024,
            )
        if t == 5:
            for j in range(0, 4, 2 if m.compact else 1):
                y = -0.321 + 0.096 * j
                cyl(m, M, x + s * 0.062, y, h, 0.044, -0.07, 0.07, 6, 0)
                cyl(m, C, x + s * 0.062, y, h, 0.023, -0.084, 0.084, 6, 0)
            extract(m, x, -0.123, h + 0.198, 0.051)
        if s == 1:
            sight(m, x, 0.224, h + 0.159, 0.127, 0.617, kind)
    start_face = len(m.p.faces)
    # A row of shell bases under the transfer bar, in a clip for each bore
    for x, _ in tips:
        x *= 0.83
        # At distance use one tapered, square-section shell in place of
        # the separate case and ogive. Keep the stagger of the transfer ram.
        rows = 3 if t < 4 else 4
        for i in range(rows):
            y = -a + 0.112 + i * (a - 0.094) / rows
            for dx in [-0.071, 0.071] if n == 1 else [0]:
                r = 0.063 if t < 4 else 0.049
                if m.far:
                    m.lathe(C, (x + dx, y, h), [(0.082, r * 1.1), (0.255, r * 0.69)], 4, 2)
                    continue
                cyl(m, M, x + dx, y, h, r, 0.082, 0.178, 8, 2)
                m.lathe(C, (x + dx, y, h), [(0.171, r), (0.226, r * 0.8), (0.259, r * 0.292)], 6, 2)
        if t > 3:
            box(m, B, x, 0.051, h + 0.175, 0.178, 0.117, 0.076)
            box(m, M, x, 0.066, h + 0.219, 0.116, 0.095, 0.019)
    m.p.joint(start_face, "ram")
    box(m, P, 0, -a, h, 0.855 if t == 2 else 0.74, 0.092, 0.277)
    box(m, B, 0, -a, h + 0.138, 0.292, 0.061, 0.021)
    box(m, E, 0, -a, h + 0.154, 0.207, 0.033, 0.014)
    if t >= 3:
        rear(m, -a - 0.035, h - 0.021, 0.386)


def flakhead(m, g):
    t = g.t
    n = g.n
    tips = g.tips
    r = [0, 0.163, 0.137, 0.106][n]
    w = tips[-1][0] + r
    if t == 3:
        loft(
            m,
            P,
            [
                (-0.054, 0, 0, w + 0.023, 0.163, 0.041),
                (0.212, 0, 0, w + 0.047, 0.201, 0.047),
                (0.45, 0, 0, w - 0.016, 0.137, 0.026),
            ],
        )
        box(m, C, 0, 0.153, 0.204, w * 1.36, 0.102, 0.019)
    else:
        m.box(B, 0, 0.121, 0, w * 2 + 0.041, 0.265, 0.271, 0.052)
    for x, y in tips:
        tube(m, M, x, 0, 0, r * 0.84, 0.111, y - 0.22, 10, 0.011)
        if t != 3:
            tube(m, P, x, 0, 0, r * 1.182, 0.09, 0.369 if t != 5 else 0.25, 10, 0.017)
        if t == 2:
            tube(m, B, x, 0, 0, r, 0.382, 0.506)
            for s in [-1, 1]:
                tube(m, C, x + s * r, 0, 0, 0.022, 0.143, 0.611)
        if t == 3:
            tube(m, C, x, 0, 0, r * 0.955, 0.401, 0.563)
        if t == 4:
            ringpack(m, x, 0.333, 0, r * 1.115, 0.338, 6)
            for s in [-1, 1]:
                tube(m, B, x + s * r * 0.786, 0, 0.084, 0.026, 0.183, 0.682)
        if t == 5:
            ringpack(m, x, 0.266, 0, r * 1.137, 0.427, 10)
            for i in range(3):
                j = len(m.p.verts)
                tube(m, C, 0, 0, 1.095 * r, 0.024, 0.198, 0.723)
                swing(m, j, "Y", tau * i / 3 + pi, (x, 0, 0))
            extract(m, x, 0.148, r * 1.09, 0.071)
        u = y - [0, 0, 0.323, 0.284, 0.235, 0.262][t]
        tube(m, C, x, 0, 0, 1.32 * r, u, u + 0.119, 10, 0.014)
        muzzle(m, x, 0, u + 0.091, y, 1.281 * r, 0.9 * r)
        for i in range(0, 8 if t <= 3 else 10, 2):
            j = len(m.p.verts)
            box(m, B, 0, (y + u + 0.081) / 2, 1.223 * r, r * 0.427, (y - u - 0.128) * 0.77, 0.013)
            swing(m, j, "Y", tau * i / (8 if t <= 3 else 10), (x, 0, 0))
        if t == 4:
            tube(m, B, x, 0, 0, 1.344 * r, y - 0.031, y - 0.017, 10, 0)
