"""Autocannon carriages and plasma chambers for the roof mounts."""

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
    W,
    F,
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
)

KINDS = ("autocannon", "plasma-turret")


def far_level(Block, spec, technology):
    return distant(level, Block, spec, technology)


def level(Block, spec, technology):
    g = Fitting(Block, spec, technology)
    if g.kind == "autocannon":
        return g.roof(gunbody, gunbarrel)
    return g.roof(plasma_body, plasma_head)


def gunbody(m, g):
    kind = g.kind
    t = g.t
    n = g.n
    pz = g.pz
    tips = g.tips
    # One side receives the belt. The other keeps the broad armour wedge and recessed sight.
    h = pz
    foot(m, h, 0.382 - 0.014 * (t - 2), False, t)
    outer = [0, 0, 0.485, 0.46, 0.441, 0.408][t]
    inner = [0, 0.146, 0.207, 0.219, 0.232][n]
    w = (outer - inner) * 0.5
    mid = inner + w
    front = [0, 0, 0.461, 0.366, 0.544, 0.292][t]
    back = [0, 0, -0.549, -0.472, -0.416, -0.369][t]
    top = [0, 0, 0.212, 0.194, 0.161, 0.146][t]
    for side in [1, -1]:
        y0 = back if side > 0 else [-0.024, -0.06, -0.085, -0.031][t - 2]
        x = side * mid
        profile = [
            (y0, x, h - 0.019, w * 0.82, 0.104, 0.047),
            (y0 + 0.107, x, h, w, top, 0.042),
            (front - 0.165, x, h, w, top, 0.041),
            (front, x * 0.97, h - 0.058, w * 0.89, 0.105, 0.021),
        ]
        if t == 3:
            profile.insert(-1, (front - 0.069, x * 0.966, h - 0.003, w, 0.153, 0.065))
        if t == 4:
            profile[-1] = (front, x * 0.91, h - 0.021, w * 0.73, 0.08, 0.027)
        if t == 5:
            profile[-1] = (front, x * 0.916, h - 0.02, w * 0.78, 0.075, 0.035)
        loft(m, P + "~casing0" if side == 1 else P, profile)
        if side == 1:
            length = front - y0
            cham(m, C, x, (front + y0) / 2 - 0.021, h + top + 0.009, w * 1.60, length - 0.298, 0.035, 0.028)
            if t >= 3 and not m.far:
                box(m, B, x, y0 + 0.241, h + top + 0.028, w * 1.34, 0.213, 0.012)
                for i in range(0, t + 1, 2 if m.small else 1):
                    box(m, M, x, y0 + 0.149 + 0.179 * i / t, h + top + 0.039, w * 1.3, 0.016, 0.016)
            elif not m.compact:
                for yy in (y0 + 0.152, front - 0.208):
                    cyl(m, M, x, yy, h + top, 0.021, 0.022, 0.046, 6, 2)
            sight(m, x, front - 0.072, h + top - 0.044, w * 1.5, 0.76, kind)
        else:
            cham(
                m, C, x, (front + y0 - 0.057) / 2, h + top + 0.005, 1.68 * w, front - y0 - 0.222, 0.031, 0.02
            )
        # Exhaust ports in side of the sloped armour, with a recessed flange.
        ya = front - 0.226
        box(m, B, side * outer, ya, h - 0.005, 0.014, 0.233, 0.154)
        for k in range(0, t + 1, 3 if m.far else 2 if m.small else 1):
            skew(m, M, side * (outer + 0.012), ya - 0.085 + 0.17 * k / t, h - 0.004, 0.02, 0.022, 0.129, 0.36)
        if side == 1:
            pipe(
                m,
                C,
                [
                    (outer - 0.017, back + 0.106, h - 0.008),
                    (outer + 0.028, back + 0.118, h - 0.013),
                    (outer + 0.028, ya - 0.16, h - 0.056),
                    (outer - 0.044, ya - 0.143, h - 0.136),
                ],
                0.022,
            )
        if side == 1 and t >= 4 and not m.compact:
            for i in range(4):
                skew(m, M, outer + 0.008, back + 0.113 + i * 0.043, h + 0.061, 0.024, 0.018, 0.084, 0.32)
    if t == 4:
        for sign in [-1, 1]:
            x = sign * mid
            box(m, B, x, 0.125, h + top + 0.032, w * 1.54, 0.249, 0.019)
            for i in range(0, 6, 3 if m.far else 2 if m.small else 1):
                skew(m, "metal@vent", x, 0.027 + 0.039 * i, h + top + 0.048, w * 1.41, 0.023, 0.029, 0.54)
    # Black trough, polished bolts, rear crosshead. All the way back to the return springs.
    l = abs(back)
    cham(m, B, 0, -0.125, h - 0.064, inner * 2 + 0.038, l + 0.261, 0.19, 0.042)
    for x, y in tips:
        r = [0, 0.081, 0.071, 0.057, 0.049][n]
        tube(m, M, x, 0, h + 0.052, r, back + 0.042, 0.084, 8, 0)
        if m.compact:
            continue
        tube(m, B, x, 0, h + 0.052, r * 1.14, -0.14, -0.062, 8, 0)
        tube(m, "metal@vent", x, 0, h + 0.052, r, back + 0.061, back + 0.134, 8, 0)
    rear(m, back + 0.006, h - 0.034, 0.342)
    m.box(P, 0, back + 0.016, h + 0.081, inner * 2 + 0.062, 0.113, 0.138, 0.032)
    box(m, B, 0, back + 0.016, h + 0.153, inner * 1.4, 0.066, 0.014)
    box(m, W, 0, back + 0.016, h + 0.162, inner * 0.97, 0.021, 0.009)
    # Drum to horseshoe conveyor to a vertical feed cassette to a pull-out belt return.
    cy = [0, 0, -0.285, -0.271, -0.229, -0.224][t]
    if t == 2:
        m.lathe(
            P,
            (0, cy, h),
            [(-0.666, 0.127), (-0.623, 0.214), (-0.329, 0.214), (-0.302, 0.206), (-0.235, 0.206)],
            12,
            0,
        )
        cyl(m, C, 0, cy, h, 0.228, -0.564, -0.439, 12, 0, 0.012)
        cyl(m, B, 0, cy, h, 0.117, -0.681, -0.664, 10, 0)
        cyl(m, M, 0, cy, h, 0.063, -0.696, -0.679, 8, 0)
    elif t == 3:
        cyl(m, P, -0.332, cy, h, 0.202, -0.135, 0.132, 14, 2, 0.022)
        cyl(m, C, -0.332, cy, h, 0.207, 0.111, 0.158, 14, 2, 0.008)
        cyl(m, B, -0.332, cy, h, 0.13, 0.156, 0.169, 12, 2)
        for i in range(0, 5, 2 if m.compact else 1):
            j = len(m.p.verts)
            box(m, M, 0.127, 0, 0, 0.123, 0.026, 0.026)
            swing(m, j, "Z", i * 0.628 + 1.99, (-0.332, cy, h + 0.16))
    elif t == 4:
        cham(m, P, -0.345, cy - 0.061, h, 0.222, 0.421, 0.225, 0.034)
        for x in [-0.448, -0.246]:
            cham(m, C, x, cy - 0.064, h + 0.111, 0.049, 0.396, 0.061, 0.012)
        for i in range(0, 5, 2 if m.compact else 1):
            cyl(m, M, -0.459, cy - 0.212 + 0.077 * i, h, 0.031, -0.021, 0.021, 8, 0)
    elif t == 5:
        # The belt sweeps around an exposed sprocket. A shoe lets the whole cassette lift out.
        x = -0.304
        cyl(m, B, x, cy, h, 0.176, -0.144, 0.121, 12, 2, 0.021)
        m.sector(P, (x, cy, h + 0.106), 0.141, 0.205, 0.138, 84, 264, 9, 0.013)
        m.sector(C, (x, cy, h + 0.162), 0.156, 0.193, 0.055, 99, 252, 9, 0.007)
        for i in range(0, 7, 3 if m.compact else 2):
            a = (i * 20 + 112) * pi / 180
            cyl(m, M, x + 0.167 * cos(a), cy + 0.167 * sin(a), h, 0.014, 0.188, 0.202, 6, 2)
        cham(m, P, 0, -0.085, h + 0.114, inner * 1.31, 0.166, 0.052, 0.024)
        extract(m, 0, -0.085, h + 0.139, inner * 0.44)
    start_face = len(m.p.faces)
    # Exposed links at the drum mouth, shrinking pitch and wrap height
    last = tips[0][0] + 0.025
    start = [0, 0, -0.548, -0.393, -0.403, -0.361][t]
    count = [0, 0, 5, 6, 7, 8][t]
    count = min(count, 4 if m.far and m.small else 6 if m.far else 5 if m.small else 8)
    step = (last - start) / (count - 1)
    for i in range(count):
        u = i / (count - 1)
        x = start + i * step
        z = h + 0.16 + (0.116 - (t - 2) * 0.018) * sin(pi * (0.21 + u * 0.78))
        if t == 4:
            z = h + 0.149 + 0.051 * sin(pi * u)
        box(m, Dk, x, cy, z - 0.016, step + 0.012, 0.11, 0.046)
        brass(m, x, cy, z + 0.026, min(step * 0.445, 0.035))
    m.p.joint(start_face, "feed")


def gunbarrel(m, g):
    t = g.t
    n = g.n
    tips = g.tips
    L = max(y for x, y in tips)
    r = [0, 0.097, 0.077, 0.059, 0.049][n]
    w = tips[-1][0] + r
    # Chrome return guides live above each barrel. The tips stay on the authored firing planes.
    for x, y in tips:
        m.lathe(
            M,
            (x, 0, 0),
            [
                (-0.022, r * 1.23),
                (0.42 * y, r * 1.23),
                (0.44 * y, r),
                (0.71 * y, r),
                (0.74 * y, r * 0.817),
                (y - 0.114, r * 0.817),
            ],
            10,
            1,
        )
        if t == 2:
            tube(m, C, x, 0, r * 1.31, 0.034, 0.122, 0.477 * y, 8, 0)
            tube(m, M, x, 0, r * 1.31, 0.021, 0.465 * y, 0.638 * y, 8, 0)
        if t == 3:
            for i in range(3):
                tube(
                    m, "metal@vent", x, 0, 0, 1.13 * r, y * (0.543 + 0.047 * i), y * (0.563 + 0.047 * i), 8, 0
                )
        if t >= 4:
            for i in range(0, 5 if t == 4 else 8, 3 if m.far else 2):
                a = y * (0.5 + i * (0.041 if t == 4 else 0.031))
                tube(m, "metal@vent", x, 0, 0, 1.18 * r, a, a + 0.016, 8, 0)
        # Ported brakes with machined lip and a black inset bore
        brake = y - [0, 0, 0.194, 0.171, 0.217, 0.159][t]
        tube(m, C, x, 0, 0, 1.19 * r, brake, y - 0.041, 8, 0.011)
        muzzle(m, x, 0, y - 0.061, y, 1.11 * r, 0.714 * r)
        for i in range(0 if m.far else 2 if t <= 3 else 3):
            a = brake + 0.032 + i * (0.055 if t != 5 else 0.032)
            box(m, Dk, x, a, r * 1.095, 1.12 * r, 0.022, 0.011)
            if m.small or n == 2:
                continue
            for s in [-1, 1]:
                box(m, B, x + s * r * 1.092, a, 0, 0.009, 0.021, r * 0.84)
    if t == 2:
        m.box(B, 0, 0.138, 0, w * 2 + 0.052, 0.331, 0.279, 0.053)
        for a in [0.301, 0.645]:
            m.box(P, 0, L * a, 0.009, w * 2 + 0.083, 0.099, 0.297, 0.054)
            box(m, C, 0, L * a, 0.159, w * 1.45, 0.056, 0.013)
        for s in [-1, 1]:
            tube(m, B, s * (w + 0.034), 0, 0, 0.041, 0.092, 0.437 * L)
            tube(m, M, s * (w + 0.034), 0, 0, 0.021, 0.416 * L, 0.642 * L)
    elif t == 3:
        loft(
            m,
            P,
            [
                (-0.034, 0, 0, w + 0.018, 0.151, 0.05),
                (0.278, 0, 0, w + 0.061, 0.172, 0.061),
                (0.502 * L, 0, 0, w + 0.055, 0.144, 0.048),
                (0.569 * L, 0, 0, w + 0.029, 0.115, 0.024),
            ],
        )
        m.box(B, 0, L * 0.718, 0, w * 2 + 0.031, 0.076, 0.195, 0.028)
        for i in range(0, 4, 2 if m.compact else 1):
            skew(m, B, 0, 0.339 + i * 0.082, 0.17 - i * 0.007, w * 1.3, 0.046, 0.018, -0.093)
        for s in [-1, 1]:
            skew(m, C, s * (w + 0.047), 0.46, 0, 0.028, 0.337, 0.114, 0.0, "X", 0.008)
    elif t == 4:
        m.box(B, 0, 0.223, 0, w * 2 + 0.037, 0.497, 0.239, 0.049)
        for s in [-1, 1]:
            x = s * (w + 0.025)
            loft(
                m,
                P,
                [
                    (0.232, x * 0.88, 0, 0.058, 0.141, 0.028),
                    (0.425, x, 0, 0.069, 0.149, 0.026),
                    (0.573 * L, x * 0.819, 0, 0.041, 0.102, 0.025),
                    (0.633 * L, x * 0.766, 0, 0.033, 0.082, 0.021),
                ],
            )
            box(m, C, x, 0.521, 0.147, 0.084, 0.293, 0.023)
            for i in range(0, 5, 2 if m.compact else 1):
                box(m, M, x + s * 0.056, 0.418 + 0.054 * i, 0, 0.022, 0.026, 0.121)
        m.box(C, 0, 0.618 * L, 0, 2 * w + 0.036, 0.067, 0.22, 0.035)
        for x, y in tips:
            tube(m, C, x, 0, 0.077, 0.028, 0.072, 0.49 * L)
    else:
        # An open recuperator frame with a single buried return and heat moving through the fins.
        m.box(B, 0, 0.208, -0.042, 2 * w + 0.023, 0.454, 0.179, 0.047)
        for x, y in tips:
            tube(m, C, x, 0, 0.079, 0.033, -0.018, 0.456 * L, 8, 0.009)
            tube(m, M, x, 0, 0.079, 0.018, 0.447 * L, 0.738 * L, 8, 0)
        for s in [-1, 1]:
            x = s * (w + 0.086)
            loft(
                m,
                P,
                [
                    (0.036, x * 0.77, 0, 0.041, 0.116, 0.021),
                    (0.32, x, 0, 0.034, 0.148, 0.032),
                    (0.655 * L, x, 0, 0.026, 0.093, 0.02),
                    (0.785 * L, x * 0.73, 0, 0.034, 0.081, 0.017),
                ],
            )
            for i in range(0, 6, 3 if m.far else 2 if m.small else 1):
                skew(m, B, x + s * 0.029, 0.278 + i * 0.084, 0.004, 0.014, 0.044, 0.149 - i * 0.009, 0.32)
            box(m, M, x, 0.349, 0.142, 0.047, 0.228, 0.022)
        for a in [0.172, 0.446, 0.762]:
            z = 0.126 if a < 0.5 else 0.093
            m.box(P, 0, L * a, 0.007, w * 2 + 0.186, 0.069, z * 2 + 0.012, 0.031)
            if m.small:
                continue
            for s in [-1, 1]:
                cyl(m, B, s * w * 0.87, L * a, z, 0.017, 0.009, 0.029, 6, 2)
        for s in [-1, 1]:
            x = s * w * 0.589
            tube(m, B, x, 0, 0.139, 0.016, 0.18 * L, 0.445 * L, 6, 0)


def plasma_body(m, g):
    kind = g.kind
    t = g.t
    pz = g.pz
    h = pz
    foot(m, h, 0.38 - 0.013 * (t - 2), True, t)
    y = [0, 0, -0.101, -0.112, -0.072, -0.056][t]
    r = [0, 0, 0.364, 0.374, 0.314, 0.295][t]
    height = [0, 0, 0.257, 0.236, 0.216, 0.183][t]
    z = h + height
    # The spinning vessel sits inside a flared pressure bowl. Split jackets open towards the injector.
    m.lathe(
        P + "~casing0",
        (0, y, h),
        [(-0.181, 0.25), (-0.136, r - 0.032), (-0.043, r), (0.049, r), (0.101, r - 0.039)],
        16,
    )
    cyl(m, B, 0, y, h, r - 0.021, 0.069, height - 0.025, 16, 2)
    cyl(m, F, 0, y, z, r - 0.024, -0.081, -0.025, 20, 2)
    cyl(m, "metal@vent", 0, y, z, r - 0.026, -0.025, -0.019, 18, 2)
    cyl(m, F, 0, y, z, r - 0.053, -0.017, 0.004, 20, 2)
    if t == 2:
        cyl(m, C, 0, y, z, r + 0.008, -0.131, -0.055, 16, 2, 0.012)
        for a in range(0, 360, 90):
            m.sector(C, (0, y, z), r - 0.068, r + 0.011, 0.068, a + 3, a + 87, 4, 0.007)
            j = len(m.p.verts)
            loft(
                m,
                B,
                [
                    (0.075, 0, 0.081, 0.036, 0.024, 0.007),
                    (r - 0.031, 0, 0.046, 0.041, 0.027, 0.007),
                    (r + 0.021, 0, -0.008, 0.029, 0.021, 0.006),
                ],
            )
            cyl(m, M, 0, r - 0.019, 0, 0.017, 0.057, 0.084, 6, 2)
            swing(m, j, "Z", a * pi / 180, (0, y, z))
    elif t == 3:
        # Three deep cast shoes merge chamber jacket, pressure lugs, recirculation ports
        for i in range(3):
            a = i * 120
            m.sector(C, (0, y, z - 0.044), r - 0.074, r + 0.014, 0.154, a - 21, a + 66, 5, 0.024)
            j = len(m.p.verts)
            loft(
                m,
                P,
                [
                    (0.084, 0, 0.064, 0.063, 0.021, 0.013),
                    (0.276, 0, 0.051, 0.083, 0.027, 0.013),
                    (0.368, 0, 0.014, 0.099, 0.033, 0.019),
                    (0.416, 0, -0.05, 0.065, 0.037, 0.018),
                ],
            )
            box(m, B, 0, 0.251, 0.083, 0.033, 0.137, 0.015)
            swing(m, j, "Z", a * pi / 180, (0, y, z))
    elif t == 4:
        # A single narrow jacket feeds transverse external vane stacks
        for a in [0, 180]:
            m.sector(C, (0, y, z - 0.004), r - 0.064, r + 0.009, 0.073, a + 3, a + 177, 8, 0.009)
        for i in range(0, 12, 2 if m.far else 1):
            j = len(m.p.verts)
            box(m, M, 0, 0.185, 0.009, 0.014, 0.138, 0.027)
            swing(m, j, "Z", i * pi / 6, (0, y, z))
        for a in [0, pi]:
            j = len(m.p.verts)
            loft(
                m,
                P,
                [
                    (0.071, 0, 0.084, 0.041, 0.027, 0.011),
                    (0.243, 0, 0.064, 0.051, 0.022, 0.008),
                    (0.331, 0, 0.021, 0.046, 0.024, 0.012),
                ],
            )
            swing(m, j, "Z", a, (0, y, z))
    else:
        # A single exchangeable vessel. Its collar is the cooler, leaving the outer rim in the airstream.
        m.sector(C, (0, y, z + 0.011), r - 0.094, r - 0.043, 0.042, 0, 360, 24, 0.006)
        vanes = 20
        for i in range(vanes):
            j = len(m.p.verts)
            loft(
                m,
                "metal@vent~fan1",
                [
                    (r - 0.053, 0, 0.028, 0.011, 0.025, 0.004),
                    (r + 0.042, 0, 0.017, 0.012, 0.058, 0.005),
                    (r + 0.104, 0, -0.058, 0.012, 0.053, 0.005),
                ],
            )
            swing(m, j, "Z", i * tau / vanes, (0, y, z))
        for i in range(3):
            j = len(m.p.verts)
            pipe(
                m,
                C,
                [
                    (0, 0.063, 0.079),
                    (0, 0.147, 0.084),
                    (0, 0.342, 0.106),
                    (0, 0.397, 0.021),
                    (0, 0.394, -0.146),
                ],
                0.024,
            )
            swing(m, j, "Z", i * tau / 3 + pi, (0, y, z))
    start_face = len(m.p.faces)
    # Replaceable injector cap and short keyed locking lugs
    cap = [0, 0, 0.138, 0.119, 0.115, 0.091][t]
    cyl(m, P, 0, y, z, cap, 0.002, 0.097 if t <= 3 else 0.076, 12, 2, 0.017)
    cyl(m, B, 0, y, z, cap * 0.78, 0.075 if t <= 3 else 0.057, 0.1 if t <= 3 else 0.081, 12, 2)
    cyl(m, F if t > 3 else C, 0, y, z, cap * 0.54, 0.078, 0.104 if t <= 3 else 0.085, 12, 2)
    if t == 5:
        extract(m, 0, y, z + 0.081, 0.071)
    m.p.joint(start_face, "fan0")
    for s in [-1, 1]:
        if t == 2:
            x = s * 0.403
            loft(
                m,
                P,
                [
                    (-0.364, x, h, 0.053, 0.102, 0.025),
                    (-0.186, x, h, 0.096, 0.15, 0.042),
                    (0.259, x, h, 0.084, 0.16, 0.038),
                    (0.366, x * 0.92, h - 0.012, 0.064, 0.094, 0.022),
                ],
            )
            pipe(
                m,
                C,
                [
                    (s * 0.22, -0.322, h + 0.027),
                    (s * 0.361, -0.49, h + 0.093),
                    (s * 0.553, -0.439, h + 0.175),
                    (s * 0.582, -0.145, h + 0.201),
                    (s * 0.557, 0.167, h + 0.188),
                    (s * 0.409, 0.204, h + 0.086),
                ],
                0.031,
            )
            for i in range(0, 4, 2):
                box(m, M, s * 0.481, -0.117 + i * 0.071, h, 0.021, 0.037, 0.188)
            if s == 1:
                sight(m, x, 0.277, h + 0.113, 0.141, 0.73, kind)
        elif t == 3:
            x = s * 0.341
            loft(
                m,
                P,
                [
                    (-0.158, x, h, 0.095, 0.105, 0.039),
                    (0.1, x, h, 0.114, 0.164, 0.059),
                    (0.351, x * 0.87, h, 0.115, 0.135, 0.045),
                    (0.481, x * 0.78, h, 0.078, 0.083, 0.031),
                ],
            )
            m.sector(
                P,
                (0, y, h - 0.025),
                0.311,
                0.423,
                0.214,
                0 if s > 0 else 180,
                180 if s > 0 else 360,
                9,
                0.019,
            )
            for i in range(4):
                skew(m, B, s * (0.443 - 0.012 * i), 0.141 + i * 0.048, h, 0.019, 0.024, 0.149, 0.337)
            if s == 1:
                sight(m, s * 0.302, 0.385, h + 0.114, 0.158, 0.58, kind)
        elif t == 4:
            x = s * 0.383
            loft(
                m,
                P,
                [
                    (-0.354, s * 0.231, h, 0.076, 0.121, 0.027),
                    (-0.114, x, h, 0.107, 0.145, 0.036),
                    (0.089, x, h, 0.106, 0.131, 0.041),
                    (0.392, s * 0.248, h, 0.059, 0.103, 0.024),
                ],
            )
            for i in range(0, 8, 2 if m.far else 1):
                a = -0.197 + 0.054 * i
                skew(m, "metal@vent", s * (0.485 - 0.62 * abs(a)), a, h + 0.144, 0.181, 0.023, 0.089, 0.0)
            for b in [-1, 1]:
                pipe(
                    m,
                    C,
                    [
                        (s * 0.241, b * 0.239, h + 0.017),
                        (s * 0.396, b * 0.224, h + 0.154),
                        (s * 0.523, b * 0.12, h + 0.151),
                        (s * 0.479, b * 0.098, h + 0.01),
                    ],
                    0.023,
                )
            if s == 1:
                sight(m, 0.287, 0.338, h + 0.088, 0.112, 0.626, kind)
        else:
            x = s * 0.265
            loft(
                m,
                P,
                [
                    (-0.114, x, h - 0.041, 0.089, 0.103, 0.031),
                    (0.156, x, h, 0.091, 0.117, 0.038),
                    (0.41, x * 0.82, h, 0.074, 0.095, 0.022),
                ],
            )
            for i in range(3):
                tube(m, M, x + s * 0.013, 0, h - 0.06 + i * 0.058, 0.019, 0.234, 0.39, 6, 0)
            if s == 1:
                sight(m, 0.247, 0.302, h + 0.099, 0.105, 0.512, kind)
        if t <= 3:
            pipe(
                m,
                B,
                [
                    (s * 0.365, -0.128, h - 0.113),
                    (s * 0.372, -0.406, h - 0.106),
                    (s * 0.142, -0.457, h - 0.081),
                ],
                0.032,
            )
    # Rear heat exchanger
    by = [0, 0, -0.503, -0.448, -0.366, -0.354][t]
    if t != 5:
        cham(m, B, 0, by, h - 0.046, 0.38, 0.196, 0.212, 0.039)
        for i in range(0, 7, 2):
            box(m, "metal@vent", 0.049 * (i - 3), by - 0.051, h - 0.028, 0.023, 0.146, 0.221)
        cham(m, C, 0, by + 0.004, h + 0.088, 0.358, 0.116, 0.042, 0.019)
    else:
        m.sector(P, (0, y, h - 0.045), 0.276, 0.373, 0.132, 175, 365, 10, 0.011)
        for i in range(0, 5, 2 if m.compact else 1):
            skew(m, B, 0, -0.394, h - 0.122 + 0.029 * i, 0.221, 0.101, 0.015, -0.42)


def plasma_head(m, g):
    t = g.t
    n = g.n
    tips = g.tips
    L = tips[0][1]
    # Converging claw, with open space around the hot central throat
    near = L - [0, 0, 0.362, 0.369, 0.337, 0.264][t]
    m.lathe(B, (0, 0, 0), [(0.11, 0.224), (0.314, 0.232), (0.386, 0.165), (near, 0.145)], 12, 1)
    tube(m, F, 0, 0, 0, 0.172 if t < 5 else 0.166, 0.308, near + 0.139, 12, 0)
    ncoil = n + 1 if t == 2 else n if t == 3 else 2 if t == 4 else 1
    for i in range(ncoil):
        a = 0.313 + (near - 0.317) * i / ncoil
        length = (near - 0.317) / ncoil
        tube(
            m,
            C,
            0,
            0,
            0,
            0.228 if t <= 3 else 0.209 if t == 4 else 0.174,
            a,
            a + length * (0.54 if t <= 3 else 0.7),
            12,
            0.014,
        )
        if t >= 4:
            for q in range(0, 3 if t == 4 else 7, 3 if m.far else 1):
                b = a + 0.025 + q * length * (0.191 if t == 4 else 0.089)
                tube(m, "metal@vent", 0, 0, 0, 0.219 if t == 4 else 0.181, b, b + 0.019, 12, 0)
    if t == 3:
        for s in [-1, 1]:
            tube(m, P, s * 0.205, 0, 0, 0.039, 0.314, near + 0.083, 8, 0.01)
    if t == 4:
        for s in [-1, 1]:
            loft(
                m,
                P,
                [
                    (0.222, s * 0.211, 0.0, 0.072, 0.133, 0.042),
                    (0.593, s * 0.296, 0.0, 0.061, 0.117, 0.034),
                    (near + 0.09, s * 0.204, 0, 0.043, 0.102, 0.032),
                ],
            )
            for k in range(4):
                box(m, B, s * 0.274, 0.453 + k * 0.074, 0.121, 0.071, 0.029, 0.011)
    if t == 5:
        for i in range(3):
            j = len(m.p.verts)
            tube(m, C, 0, 0, 0.19, 0.023, 0.342, near + 0.048, 8, 0.007)
            swing(m, j, "Y", tau * i / 3 + pi)
    tube(m, P, 0, 0, 0, [0, 0, 0.247, 0.262, 0.231, 0.209][t], near - 0.016, near + 0.097, 12, 0.017)
    tube(m, "metal@tip", 0, 0, 0, 0.177, near + 0.086, near + 0.133, 12, 0.009)
    m.lathe(F, (0, 0, 0), [(near + 0.119, 0.146), (L - 0.136, 0.134), (L - 0.084, 0.088)], 12, 1)
    blades = [0, 0, 4, 3, 4, 6][t]
    for i in range(blades):
        j = len(m.p.verts)
        a = tau * i / blades + [0, 0, 0, pi, pi / 4, pi / 6][t]
        radius = [0, 0, 0.28, 0.299, 0.254, 0.273][t]
        w = [0, 0, 0.058, 0.083, 0.068, 0.044][t]
        loft(
            m,
            P,
            [
                (near + 0.012, 0, 0.205, w, 0.038, 0.011),
                (near + 0.155, 0, radius, w, 0.044, 0.012),
                (L - 0.057, 0, radius - 0.055, w * 0.8, 0.039, 0.013),
                (L, 0, 0.154, w * 0.655, 0.029, 0.009),
            ],
        )
        loft(
            m,
            C,
            [
                (near + 0.063, 0, 0.228 + (radius - 0.201) * 0.36, w * 0.635, 0.023, 0.006),
                (near + 0.158, 0, radius + 0.044, w * 0.635, 0.011, 0.004),
                (L - 0.089, 0, radius + 0.007, w * 0.39, 0.012, 0.004),
            ],
        )
        if t >= 4:
            box(m, "metal@tip", 0, L - 0.028, 0.16, w * 1.13, 0.051, 0.046)
        swing(m, j, "Y", a)
