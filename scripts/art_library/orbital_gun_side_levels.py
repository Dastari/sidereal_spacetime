"""Hull-mounted breeches and torpedo beds."""

from math import pi, tau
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
    H,
    T,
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
    brass,
    fins,
    vents,
    ringpack,
)
import family
import sides
from shapes import piece

KINDS = ("side-cannon", "torpedo-launcher")


def far_level(Block, spec, technology):
    return distant(level, Block, spec, technology)


def level(Block, spec, technology):
    g = Fitting(Block, spec, technology)
    base = piece("base", g.n / 3)
    sides.frame(base)
    g.append(base)
    if g.kind == "torpedo-launcher":
        # The moving leaves and the live round must fit the existing firing animation.
        joints = {"load": "load", "doorU": "slideUp", "doorD": "slideDown"}
        for node, _, offset, part in family.build(g.name)[0]:
            if node in joints:
                g.append(part, joints[node], offset)
        g.draw(torpedo)
    else:
        # Retain the exposed clamps and brake fins at T5. The sheltered
        # swivel still uses the distant breech casting and vent pair.
        g.draw(wallmount, full_profile=technology == 5)
        g.draw(wallbreech, "yaw")
        g.draw(wallhead, "recoil", full_profile=technology == 5)
    return g.part


def torpedo(m, g):
    t = g.t
    n = g.n
    # Keep the live round, door spacing and twin centres. The bed opens to the sky.
    w = (0.39 if n == 2 else 0.473) - (t - 2) * 0.009
    r = sides.BORE[n] / 3
    m.box(B, 0, 0.24, 0, 2 * w, 0.329, 0.573, 0.07)
    m.box(P, 0, 0.304, 0.159, 2 * w, 0.298, 0.326, 0.077)
    rear(m, 0.235, 0.31, 0.38)
    for i in range(0, 5, 2 if m.far else 1):
        box(m, M, 0, 0.19 + 0.046 * i, 0.373, 0.276, 0.021, 0.017)
    for si in [-1, 1]:
        tube(m, M, si * w * 0.721, 0, 0.153, 0.071, 0.366, 0.563)
        tube(m, C, si * w * 0.721, 0, 0.153, 0.045, 0.536, 0.664)
        if t == 2:
            tube(m, C, si * (w + 0.006), 0, -0.157, 0.048, 0.401, 1.158)
            tube(m, M, si * (w + 0.006), 0, -0.157, 0.028, 1.157, 1.695)
            for a in [0.47, 1.12, 1.666]:
                cham(m, B, si * w, a, -0.155, 0.122, 0.069, 0.149, 0.015)
        if t == 3:
            cham(m, B, si * w, 1.062, -0.158, 0.016, 0.841, 0.164, 0.018)
            for a in [0.725, 1.057, 1.382]:
                k = len(m.p.verts)
                box(m, P, 0, 0, 0, 0.039, 0.067, 0.208)
                turn(m, k, Matrix.Rotation(-0.48, 3, "X"), (si * (w + 0.011), a, -0.158))
        if t == 4:
            for a in [0.614, 1.042, 1.470]:
                cyl(m, M, si * w, a, -0.115, 0.082, -0.031, 0.031, 8, 0)
                if not m.far:
                    cyl(m, C, si * w, a, -0.115, 0.042, -0.042, 0.042, 8, 0)
        if t == 5:
            cham(m, M, si * w, 1.078, -0.176, 0.041, 1.222, 0.074, 0.014)
            for a in [0.635, 1.51]:
                cham(m, C, si * (w - 0.008), a, -0.164, 0.086, 0.111, 0.233, 0.024)
                if not m.far:
                    cyl(m, B, si * w, a, -0.166, 0.036, -0.060, 0.060, 8, 0)
        cham(m, P + "~casing0", si * (w - 0.049), 1.859, 0.014, 0.127, 0.369, 0.472, 0.051)
        box(m, B, si * (w + 0.014), 1.884, 0.003, 0.021, 0.184, 0.199)
    for x in [q / 3 for q in sides.LIE[n]]:
        for s in [-1, 1]:
            xx = x + s * r * 0.713
            cham(m, M, xx, 1.087, -r - 0.041, 0.076, 1.436, 0.096, 0.021)
            if t == 2:
                tube(m, C, xx, 0, -r - 0.093, 0.062, 0.407, 1.297)
                tube(m, M, xx, 0, -r - 0.093, 0.041, 1.292, 1.755)
            if t == 4 and not m.far:
                for k in range(0, 5, 2):
                    cyl(m, C, xx, 0.587 + 0.23 * k, -r - 0.014, 0.046, -0.048, 0.048, 8, 0)
        for y in (
            [0.66, 1.349] if t == 2 else [0.785, 1.394] if t == 3 else [0.976] if t == 4 else [0.535, 1.56]
        ):
            i = len(m.p.verts)
            m.sector(
                P,
                (0, 0, 0),
                r + 0.019,
                r + 0.061,
                0.093 if t != 3 else 0.157,
                0,
                180 if t == 2 else 59,
                7 if t == 2 else 3,
                0.008,
            )
            if t != 2:
                m.sector(P, (0, 0, 0), r + 0.019, r + 0.061, 0.093 if t != 3 else 0.157, 121, 180, 3, 0.008)
            turn(m, i, Matrix.Rotation(pi / 2, 3, "X"), (x, y, 0))
        for s in [-1, 1]:
            m.box(P, x, 1.901, s * (r + 0.102), 2 * r + 0.148, 0.264, 0.146, 0.041)
            box(m, C, x, 1.897, s * (r + 0.174), r * 1.39, 0.142, 0.021)
            box(m, B, x + s * (r + 0.041), 1.886, 0, 0.051, 0.297, 2 * r + 0.12)
            box(m, W, x, 1.997, s * (r + 0.178), r * 0.713, 0.041, 0.016)
    for s in [-1, 1]:
        cham(
            m,
            P if t != 4 else B,
            s * (w - 0.057),
            1.097,
            -0.17,
            0.114,
            1.354,
            0.314 if t == 3 else 0.213,
            0.036,
        )
        if t == 5:
            box(m, C, s * (w - 0.057), 1.097, -0.049, 0.073, 1.292, 0.034)
            for y in [0.635, 1.51]:
                if not m.far:
                    extract(m, s * (w - 0.057), y, -0.056, 0.041)
        if t == 3:
            box(m, C, s * (w - 0.057), 1.033, -0.007, 0.092, 0.453, 0.032)
        box(m, E, s * (w - 0.093), 0.268, 0.323, 0.054, 0.116, 0.029)
    torp_bits(m, g)


def torp_bits(m, g):
    t = g.t
    n = g.n
    w = (0.39 if n == 2 else 0.473) - (t - 2) * 0.009
    # Open foreground with moving gates, exposed drive shoes and rear ram.
    for s in [-1, 1]:
        x = s * w
        if t == 2:
            pipe(
                m,
                C,
                [
                    (x * 0.71, 0.24, 0.102),
                    (x + s * 0.058, 0.409, 0.056),
                    (x + s * 0.093, 0.915, 0.047),
                    (x, 0.979, -0.133),
                ],
                0.039,
            )
            for i in [0.451, 0.861, 1.486]:
                m.box(P, x, i, -0.073, 0.138, 0.094, 0.313, 0.021)
        if t == 3:
            loft(
                m,
                P,
                [
                    (0.342, x * 0.82, -0.076, 0.068, 0.137, 0.024),
                    (0.601, x, -0.049, 0.079, 0.168, 0.026),
                    (1.456, x, -0.113, 0.069, 0.116, 0.022),
                    (1.771, x * 0.88, -0.139, 0.059, 0.092, 0.021),
                ],
            )
            vents(m, x + s * 0.069, 0.82, -0.031, 0.39, 0.173, 5)
            box(m, C, x, 0.973, 0.074, 0.089, 0.433, 0.041)
        if t == 4:
            for a in [0.483, 1.712]:
                cham(m, C, x, a, 0.024, 0.161, 0.208, 0.216, 0.033)
                cyl(m, M, x, a, 0.046, 0.058, -0.103, 0.103, 10, 0)
            for k in range(0, 5, 2):
                q = 0.615 + 0.214 * k
                box(m, P, x, q, -0.019, 0.119, 0.077, 0.104)
                cyl(m, H, x + s * 0.033, q, -0.12, 0.056, -0.034, 0.034, 10, 0)
        if t == 5:
            # Twin ported rails, with actuators beneath the latches and a removable propellant line.
            tube(m, M, x, 0, -0.104, 0.043, 0.461, 1.766)
            tube(m, C, x, 0, 0.019, 0.027, 0.461, 1.766)
            for k in range(0, 7, 3 if m.far else 2):
                y = 0.727 + 0.112 * k
                skew(m, H, x, y, -0.097, 0.114, 0.029, 0.216, 0.266)
            for y in [0.554, 1.631]:
                m.box(P, x, y, -0.053, 0.121, 0.114, 0.329, 0.027)
                cyl(m, C, x, y, 0.018, 0.064, -0.082, 0.082, 10, 0)
                if not m.far:
                    cyl(m, M, x, y, 0.018, 0.039, -0.09, 0.09, 8, 0)
                extract(m, x, y, 0.114, 0.043)
        x = s * (w - 0.028)
        vents(m, x + s * 0.02, 1.888, 0.007, 0.192, 0.212, 3 if t <= 3 else 6, T)
        if t >= 4:
            for j in [-1, 1]:
                box(m, C, x, 1.885, j * 0.226, 0.117, 0.167, 0.041)
        if t == 5:
            tube(m, B, s * 0.199, 0, 0.299, 0.061, 0.197, 0.549)
            ringpack(m, s * 0.199, 0.239, 0.299, 0.065, 0.219, 6)
        if t == 4:
            fins(m, s * 0.21, 0.284, 0.318, 0.138, 0.279, 0.077, 6)


def wallmount(m, g):
    t = g.t
    py = g.py
    # Broad horizontal swivel between two armoured jaws. The rear cable duct enters through the wall.
    r = 0.416 - 0.022 * (t - 2)
    m.box(B, 0, 0.216, 0, r * 1.73, 0.228, 0.559, 0.071)
    for s in [-1, 1]:
        z = s * 0.274
        cham(m, P, 0, 0.343, z, r * 1.981, 0.525, 0.11, 0.071)
        cyl(m, P, 0, py, z, r, -0.052, 0.052, 12, 2, 0.011)
        cyl(m, C, 0, py, z + s * 0.063, r * 0.741, -0.049, 0.049, 12, 2, 0.009)
        if not m.far:
            cyl(m, B, 0, py, z + s * 0.107, r * 0.351, -0.013, 0.013, 10, 2)
        cyl(m, M, 0, py, z + s * 0.127, r * 0.198, -0.017, 0.017, 8, 2, 0.004)
        box(m, E, s * r * 0.666, 0.194, 0.337, 0.124, 0.061, 0.014)
        if t == 2:
            tube(m, C, s * 0.418, 0, 0.074, 0.064, 0.149, 0.634)
            tube(m, M, s * 0.418, 0, 0.074, 0.038, 0.601, 0.934)
        if t == 3:
            cyl(m, M, s * 0.306, 0.231, 0, 0.117, -0.266, 0.266, 10, 2, 0.014)
            pipe(
                m,
                C,
                [
                    (s * 0.293, 0.312, 0.132),
                    (s * 0.423, 0.379, 0.138),
                    (s * 0.425, 0.683, 0.067),
                    (s * 0.277, 0.746, 0.018),
                ],
                0.032,
            )
        if t == 4:
            vents(m, s * 0.37, 0.331, 0, 0.361, 0.297, 6)
            fins(m, s * 0.241, 0.269, 0.318, 0.143, 0.261, 0.063, 5)
        if t == 5:
            for j in range(0, 10, 2 if m.small else 1):
                a = tau * j / 10
                k = len(m.p.verts)
                box(m, H, 0.206, 0, 0, 0.104, 0.027, 0.031)
                swing(m, k, "Z", a, (0, py, s * 0.391))
            for j in range(0, 5, 2 if m.small else 1):
                brass(m, s * 0.328, 0.201 + 0.087 * j, 0.183, 0.033)
            if not m.compact:
                extract(m, 0, py, s * 0.393, 0.071)


def wallbreech(m, g):
    t = g.t
    py = g.py
    r = 0.391 - (t - 2) * 0.024
    cyl(m, B, 0, py, 0, r, -0.23, 0.23, 12, 2, 0.017)
    loft(
        m,
        P + "~casing0",
        [
            (py, 0, 0, r * 0.875, 0.173, 0.057),
            (0.657, 0, 0, r, 0.211, 0.047),
            (0.909, 0, 0, r * 0.824, 0.147, 0.037),
        ],
    )
    for s in [-1, 1]:
        if not m.far or not m.small:
            vents(m, s * (r - 0.02), 0.658, 0, 0.212, 0.189, t + 1)
        if t >= 4:
            tube(m, C, s * (r - 0.039), 0, 0.126, 0.036, 0.482, 0.871, 8, 0.008)


def wallhead(m, g):
    t = g.t
    tips = g.tips
    w = tips[-1][0] + 0.111
    for x, L in tips:
        tube(m, M, x, 0, 0, 0.071, 0.256, L - 0.156, 10, 0.01)
        tube(m, B, x, 0, 0, 0.103, 0.32, 0.784, 10, 0.012)
        tube(m, C, x, 0, 0, 0.113, L - 0.284, L - 0.056, 10, 0.012)
        muzzle(m, x, 0, L - 0.084, L, 0.094, 0.063)
        for i in range(0, 3, 3 if m.far else 1):
            box(m, B, x, L - 0.242 + i * 0.058, 0.108, 0.111, 0.032, 0.013)
        if t >= 4:
            ringpack(m, x, 0.796, 0, 0.106, 0.414, 6 if t == 4 else 10)
    if t == 2:
        for s in [-1, 1]:
            tube(m, C, s * (w + 0.027), 0, 0, 0.058, 0.349, 0.838)
            tube(m, M, s * (w + 0.027), 0, 0, 0.028, 0.832, 1.213)
        for y in [0.628, 1.18]:
            m.box(P, 0, y, 0, 2 * w + 0.173, 0.099, 0.293, 0.056)
    if t == 3:
        loft(
            m,
            P,
            [
                (0.284, 0, 0, w, 0.133, 0.043),
                (0.602, 0, 0, w + 0.058, 0.169, 0.046),
                (1.145, 0, 0, w + 0.024, 0.118, 0.028),
            ],
        )
        fins(m, 0, 0.772, 0.157, w * 1.247, 0.394, 0.041, 5)
    if t == 4:
        for s in [-1, 1]:
            loft(
                m,
                P,
                [
                    (0.347, s * w, 0, 0.066, 0.137, 0.045),
                    (0.682, s * (w + 0.053), 0, 0.078, 0.164, 0.042),
                    (1.244, s * w, 0, 0.038, 0.097, 0.024),
                ],
            )
            box(m, C, s * (w + 0.027), 0.759, 0.157, 0.087, 0.376, 0.022)
        m.box(C, 0, 1.207, 0, 2 * w + 0.076, 0.089, 0.237, 0.039)
    if t == 5:
        for s in [-1, 1]:
            x = s * (w + 0.047)
            tube(m, P, x, 0, 0, 0.037, 0.38, 1.32, 8, 0.006)
            tube(m, C, x, 0, 0.108, 0.026, 0.446, 1.285, 8, 0.008)
        for y in [0.478, 0.784, 1.283]:
            m.box(P, 0, y, 0, 2 * w + 0.177, 0.066, 0.274, 0.042)
            if m.far and m.small:
                continue
            for s in [-1, 1]:
                cyl(m, B, s * w, y, 0.136, 0.021, -0.009, 0.019, 6, 2)
        if not m.far or not m.small:
            extract(m, 0, 0.65, 0.104, 0.096)
