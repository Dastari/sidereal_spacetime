"""Mining optics and rotary point defence."""

from math import pi, tau, cos, sin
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
    W,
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
    brass,
    fins,
    vents,
    ringpack,
)

KINDS = ("mining-laser", "point-defense")


def far_level(Block, spec, technology):
    return distant(level, Block, spec, technology)


def level(Block, spec, technology):
    g = Fitting(Block, spec, technology)
    if g.kind == "mining-laser":
        return g.roof(minebody, minehead)
    return g.roof(pdbody, pdhead, spindle)


def minebody(m, g):
    kind = g.kind
    t = g.t
    pz = g.pz
    h = pz
    foot(m, h, 0.373 - (t - 2) * 0.013, True, t)
    a = 0.482 - (t - 2) * 0.038
    # Broad red heat-exchanger lid behind the pivot. The hoses stay outside the cutting head.
    m.box(B, 0, -0.117, h, 0.63, 0.561, 0.328, 0.056)
    cham(m, C, 0, -0.219, h + 0.154, 0.63, a + 0.076, 0.091, 0.051)
    fins(m, 0, -0.22, h + 0.204, 0.363, 0.274, 0.027, 3 + t)
    rear(m, -a + 0.034, h - 0.052, 0.379)
    for s in [-1, 1]:
        x = s * (0.351 - 0.014 * (t - 2))
        loft(
            m,
            P + "~casing0",
            [
                (-a, x, h, 0.054, 0.06, 0.033),
                (-a + 0.112, x, h, 0.087, 0.165, 0.043),
                (0.077, x, h, 0.084, 0.119, 0.036),
                (0.219, x * 0.81, h, 0.057, 0.076, 0.026),
            ],
        )
        if t == 2:
            cyl(m, C, x, -0.215, h, 0.102, -0.16, 0.16, 10, 0, 0.013)
            pipe(
                m,
                C,
                [
                    (x, -0.238, h + 0.016),
                    (s * 0.493, -0.383, h + 0.026),
                    (s * 0.438, -0.542, h + 0.109),
                    (s * 0.189, -0.497, h + 0.109),
                    (s * 0.167, -0.413, h + 0.139),
                ],
                0.029,
            )
        if t == 3:
            tube(m, C, x + s * 0.061, 0, h, 0.119, -a + 0.024, 0.084, 10, 0.014)
            ringpack(m, x + s * 0.061, -0.262, h, 0.128, 0.168, 3)
        if t == 4:
            vents(m, x + s * 0.084, -0.152, h, 0.302, 0.159, 6)
        if t == 5:
            cyl(m, C, x, -0.133, h, 0.163, -0.124, 0.124, 12, 0, 0.009)
            cyl(m, B, x, -0.133, h, 0.131, -0.134, 0.134, 12, 0)
            for i in range(10):
                j = len(m.p.verts)
                skew(m, H, 0, 0.086, 0, 0.019, 0.106, 0.022, 0.34)
                swing(m, j, "X", tau * i / 10, (x + s * 0.141, -0.133, h))
            cyl(m, M, x, -0.133, h, 0.046, -0.158, 0.158, 8, 0)
        if s == 1:
            sight(m, x, 0.071, h + 0.113, 0.119, 0.64, kind)


def minehead(m, g):
    t = g.t
    n = g.n
    tips = g.tips
    L = tips[0][1]
    xs = {1: [0], 2: [-0.1733, 0.1733], 3: [-0.28667, 0, 0.28667]}[n]
    r = [0, 0.198, 0.142, 0.116][n]
    w = xs[-1] + r
    loft(
        m,
        B,
        [
            (-0.11, 0, 0, 0.203, 0.119, 0.038),
            (0.093, 0, 0, 0.266, 0.155, 0.041),
            (0.482, 0, 0, w + 0.036, 0.137, 0.047),
        ],
    )
    fins(m, 0, 0.229, 0.146, 0.278, 0.223, 0.031, 5)
    if t in [2, 3]:
        m.box("trim", 0, 0.546, 0, 2 * w + 0.139, 0.33 if t == 2 else 0.26, 2 * r + 0.117, 0.066)
        for s in [-1, 1]:
            if t == 2:
                pipe(
                    m,
                    C,
                    [
                        (s * 0.304, -0.165, 0.036),
                        (s * 0.464, 0.087, 0.117),
                        (s * 0.489, 0.377, 0.107),
                        (s * (w + 0.01), 0.521, 0.072),
                    ],
                    0.035,
                )
            else:
                box(m, M, s * (w + 0.067), 0.542, 0, 0.026, 0.153, 0.138)
        box(m, B, 0, 0.584, r + 0.064, w * 1.86, 0.063, 0.021)
        box(m, W, 0, 0.586, r + 0.077, w * 1.31, 0.024, 0.012)
    if t == 4:
        cham(m, C, 0, 0.433, -0.046, w * 2 + 0.106, 0.227, 0.263, 0.038)
        for s in [-1, 1]:
            tube(m, M, s * (w + 0.031), 0, -0.017, 0.043, 0.247, 0.764)
    if t == 5:
        cham(m, M, 0, 0.328, 0, w * 2 + 0.126, 0.113, 0.229, 0.029)
        for s in [-1, 1]:
            pipe(
                m,
                C,
                [
                    (s * 0.231, 0.055, 0.074),
                    (s * (w + 0.061), 0.151, 0.09),
                    (s * (w + 0.061), 0.436, 0),
                    (s * w, 0.481, 0),
                ],
                0.027,
            )
    # Inward-canted hexagonal collimators with deep baffles and opposing jaws.
    for x in xs:
        cell = len(m.p.faces)
        tube(m, B, x, 0, 0, r, 0.316, 0.685, 10, 0.014)
        if t > 3:
            ringpack(m, x, 0.359, 0, r * 1.079, 0.244, 4 if t == 4 else 8)
        if t == 5:
            extract(m, x, 0.516, r + 0.018, r * 0.512)
        start = len(m.p.verts)
        tube(m, "trim", 0, 0, 0, 1.081 * r, 0.595, 0.694, 6, 0.008)
        m.lathe(
            T,
            (0, 0, 0),
            [
                (0.668, r * 1.11),
                (0.787, r * 1.11),
                (0.809, r),
                (0.809, r * 0.859),
                (0.692, r * 0.722),
                (0.668, r * 1.11),
            ],
            6,
            1,
        )
        m.lathe(E, (0, 0, 0), [(0.7, r * 0.801), (0.72, r * 0.657), (0.726, 0.001)], 6, 1)
        for i in range(3):
            j = len(m.p.verts)
            loft(
                m,
                B,
                [
                    (0.616, 0, r * 0.951, 0.049, 0.043, 0.012),
                    (0.798, 0, r * 1.139, 0.048, 0.036, 0.01),
                    (L - 0.022, 0, r * 0.782, 0.038, 0.034, 0.009),
                ],
            )
            box(m, C, 0, 0.773, r * 1.139, 0.067, 0.096, 0.075)
            loft(m, M, [(L - 0.077, 0, r * 0.94, 0.041, 0.031, 0.009), (L, 0, r * 0.714, 0.034, 0.034, 0.009)])
            swing(m, j, "Y", i * tau / 3 + pi / 6)
        # Cant the optical block about the work plane. Keep the jaw tips on the muzzle plane.
        for i in range(start, len(m.p.verts)):
            u, v, q = m.p.verts[i]
            m.p.verts[i] = (u + x * (1 + 0.72 * (L - v)), v, q)
        if t == 5 and x == xs[-1]:
            m.p.joint(cell, "focus")


def pdbody(m, g):
    t = g.t
    pz = g.pz
    h = pz
    foot(m, h, 0.343 - (t - 2) * 0.014, True, t)
    # A transverse rotary feeder with the radar held above and behind its line of fire.
    cyl(m, B, 0, 0, h, 0.225, -0.352, 0.352, 12, 0, 0.019)
    r = [0, 0, 0.222, 0.204, 0.183, 0.16][t]
    for s in [-1, 1]:
        x = s * [0, 0, 0.321, 0.308, 0.274, 0.249][t]
        cyl(m, C, x, 0, h, r, -0.115, 0.115, 12, 0, 0.019)
        cyl(m, P + "~casing0", x, 0, h, r * 0.901, -0.132, 0.132, 12, 0, 0.009)
        cyl(m, B, x, 0, h, r * 0.65, -0.145, 0.145, 10, 0)
        if not m.far:
            cyl(m, M, x, 0, h, r * 0.285, -0.154, 0.154, 8, 0)
        if t == 2:
            tube(m, C, x, 0, h + 0.052, 0.097, -0.383, -0.042)
            pipe(
                m,
                P,
                [
                    (x, 0.173, h - 0.067),
                    (x, 0.279, h - 0.139),
                    (x * 0.529, 0.278, h - 0.171),
                    (x * 0.48, 0.101, h - 0.121),
                ],
                0.037,
            )
            tube(m, B, s * 0.457, 0, h, 0.099, -0.409, 0.06, 12, 0.012)
            tube(m, C, s * 0.457, 0, h, 0.107, -0.334, -0.127, 12, 0.011)
        if t == 3:
            loft(
                m,
                P,
                [
                    (-0.308, x, h, 0.082, 0.122, 0.035),
                    (-0.123, x, h, 0.132, 0.193, 0.038),
                    (0.184, x * 0.84, h, 0.068, 0.186, 0.039),
                    (0.351, x * 0.65, h, 0.042, 0.061, 0.022),
                ],
            )
            vents(m, x + s * 0.117, -0.153, h, 0.139, 0.175, 4)
        if t == 4:
            fins(m, x, -0.041, h + 0.174, 0.203, 0.302, 0.061, 7)
            pipe(
                m,
                C,
                [
                    (x, 0.096, h + 0.17),
                    (x + s * 0.089, 0.217, h + 0.014),
                    (x, 0.209, h - 0.126),
                    (x * 0.65, 0.091, h - 0.141),
                ],
                0.024,
            )
        if t == 5:
            for i in range(0, 12, 6 if m.far else 2):
                j = len(m.p.verts)
                box(m, M, 0, 0.103, 0, 0.022, 0.088, 0.016)
                swing(m, j, "X", tau * i / 12, (x + s * 0.149, 0, h))
            for i in range(0, 6, 2 if m.compact else 1):
                a = tau * i / 12 + 0.198
                brass(m, x, -0.117 + 0.224 * cos(a), h + 0.191 * sin(a), 0.024)
    box(m, B, 0, -0.225, h + 0.038, 0.311, 0.317, 0.294)
    rear(m, -0.354, h, 0.277)
    z = h + [0, 0, 0.451, 0.416, 0.364, 0.316][t]
    y = [0, 0, -0.177, -0.165, -0.211, -0.163][t]
    if t == 2:
        for s in [-1, 1]:
            skew(m, M, s * 0.101, y, h + 0.249, 0.068, 0.082, 0.335, 0.122)
    else:
        cyl(m, M, 0, y, h, 0.118, 0.179, z - h - 0.031, 10, 2, 0.012)
        cyl(m, C, 0, y, z, 0.152, -0.146, -0.093, 12, 2, 0.009)
    start_face = len(m.p.faces)
    # A single slotted phased array. Late arrays bend around the rear arc.
    span = [0, 0, 0.656, 0.54, 0.703, 0.496][t]
    rects = 1 if t <= 3 else 3
    for i in range(rects):
        j = len(m.p.verts)
        w = span / rects
        m.box(B, 0, -0.0595, 0, w, 0.238, 0.222 if t < 4 else 0.173, 0.036)
        box(m, Dk, 0, 0.061, 0, w - 0.046, 0.018, 0.137 if t < 4 else 0.101)
        for k in range(1 if m.far else 3 if t < 4 else 2):
            box(m, E, 0, 0.073, (k - (0 if m.far else 1 if t < 4 else 0.5)) * 0.043, w - 0.087, 0.013, 0.016)
        if t >= 4 and not m.small:
            for k in range(4):
                box(m, H, (k - 1.5) * 0.043, -0.181, 0, 0.024, 0.037, 0.121)
        swing(
            m,
            j,
            "Z",
            0.415 * (i - (rects - 1) / 2),
            ((i - (rects - 1) / 2) * w, y - (0.044 if rects > 1 and i != 1 else 0), z),
        )
    if t >= 4:
        cham(m, C, 0, y, z + 0.091, span * 0.42, 0.133, 0.024, 0.017)
    m.p.joint(start_face, "slewRadar")


def spindle(m, g):
    t = g.t
    tube(m, P, 0, 0, 0, 0.169, -0.033, 0.442 if t < 4 else 0.298, 10, 0.016)
    tube(m, C, 0, 0, 0, 0.182, 0.142, 0.269, 10, 0.009)
    if t == 3:
        tube(m, B, 0, 0, 0, 0.137, 0.369, 0.621, 10, 0.016)
    if t >= 4:
        ringpack(m, 0, 0.257, 0, 0.162, 0.247, 6 if t == 4 else 9)
    if t == 5:
        for s in [-1, 1]:
            pipe(
                m,
                P,
                [
                    (s * 0.116, 0.164, 0.037),
                    (s * 0.224, 0.376, 0.039),
                    (s * 0.215, 0.716, 0.031),
                    (s * 0.096, 0.819, 0.014),
                ],
                0.029,
            )
            tube(m, P, s * 0.16, 0, 0, 0.027, 0.211, 0.626, 8, 0.007)
            tube(m, C, s * 0.16, 0, 0, 0.032, 0.556, 0.62, 8, 0)


def pdhead(m, g):
    t = g.t
    tips = g.tips
    L = tips[0][1]
    for i in range(6):
        a = tau * i / 6
        x = 0.081 * cos(a)
        z = 0.081 * sin(a)
        tube(m, M, x, 0, z, 0.028, 0.19, L - 0.074, 8, 0)
        muzzle(m, x, z, L - 0.084, L, 0.029, 0.017, 8)
    for i, a in enumerate(
        {2: [0.41, 0.61, 0.852], 3: [0.55, 0.91], 4: [0.469, 0.717, 0.941], 5: [0.418, 0.578, 0.81, 0.959]}[t]
    ):
        tube(m, B if i % 2 else C, 0, 0, 0, 0.122, L * a - 0.026, L * a + 0.022, 12, 0.005)
    if t == 4:
        for i in range(0, 6, 2 if m.small else 1):
            tube(m, H, 0, 0, 0, 0.15, 0.518 + i * 0.059, 0.542 + i * 0.059, 10, 0)
        for s in [-1, 1]:
            tube(m, B, s * 0.117, 0, 0, 0.019, 0.455 * L, 0.736 * L)
    if t == 5:
        for i in range(0, 6, 3 if m.far else 1):
            j = len(m.p.verts)
            tube(m, M, 0, 0, 0.117, 0.011, 0.579 * L, 0.809 * L, 6, 0)
            swing(m, j, "Y", tau * i / 6)
