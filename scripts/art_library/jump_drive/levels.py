"""Graded glass jump drives and quantum fuel tanks.

blender -b --factory-startup -P scripts/art_library/jump_drive/levels.py --
Then run scripts/art_library/technology_pack.py jump --away.
"""

import sys
from math import cos, pi, sin
from pathlib import Path

import bpy
from mathutils import Quaternion

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.dont_write_bytecode = True
from jump_drive import build as j
from orbital_lift import _sweep
from orbital_machine import Machine


class Fitting(Machine):
    """Turn small pieces directly to the required detail in both models."""

    def cyl(self, slot, c, l, r, axis=2, sides=12, b=0):
        self.rod(slot, c, l, r, axis, min(10 if r > 0.09 else 6, sides))

    def sector(self, slot, c, r0, r1, h, a0, a1, n=4, b=0):
        _sweep(
            self.p,
            c,
            [
                (r0, -h / 2, slot),
                (r1, -h / 2, slot),
                (r1, h / 2, slot),
                (r0, h / 2, slot),
            ],
            max(1, round((a1 - a0) / 15)),
            angle=a0 * pi / 180,
            span=(a1 - a0) * pi / 180,
        )

    def pipe(self, slot, pts, r, sides=8, bend=0.07, seg=3):
        super().pipe(slot, pts, r, min(sides, 6), bend, 1)

    def box(self, slot, x, y, z, w, d, h, c=0.03):
        self.p.panel(
            slot,
            x - w / 2,
            z - h / 2,
            w,
            h,
            y - d / 2,
            y + d / 2,
            c if min(w, h) > 0.15 else 0,
            0,
        )

    def slab(self, slot, x, y, z, w, d, h, c=0.05, lip=0.014):
        self.p.panel(
            slot,
            x - w / 2,
            y - d / 2,
            w,
            d,
            z - h / 2,
            z + h / 2,
            c if min(d, w) > 0.16 else 0,
            0,
            top=True,
        )


def cooler(B, x, mid, w, d, t):
    m = Fitting("cold")
    m.p = B
    m.slab("trim", x, mid, 0.227, w, d, 0.10)
    if t == 2:
        for i in (-1, 1):
            u = x + i * 0.19
            m.cyl("secondary", (u, mid, 0.59), 0.65, 0.17, 2, 12)
            for h in (0.31, 0.83):
                m.cyl("primary", (u, mid, h), 0.123, 0.186, 2, 12)
            m.cyl("metal", (u, mid, 0.915), 0.09, 0.105, 2, 10)
            m.pipe("metal", [(u, mid, 0.94), (u, mid, 1.035), (x, mid, 1.035)], 0.041)
        m.cyl("blue", (x, mid, 1.035), 0.15, 0.087, 0, 10)
    else:
        h = [0, 0, 0, 0.6, 0.45, 0.33][t]
        m.plates(x, mid, 0.26 + h / 2, w - 0.04, d - 0.01, h, 7, "primary", "metal")
        for ex in (-1, 1):
            u = x + ex * (w / 2 - 0.10)
            m.pipe(
                "secondary",
                [
                    (u, mid + 0.15, 0.27),
                    (u, mid + 0.23, 0.35),
                    (u, mid + 0.23, 0.28 + h),
                    (u, mid, 0.3 + h),
                ],
                0.043,
                8,
            )
            m.cyl("metal", (u, mid, 0.29 + h), 0.11, 0.072, 2, 8)
        m.box("primary", x, mid, 0.27 + h, 0.28, 0.3, 0.092, 0.025)
        m.rod("hazard", (x, mid, 0.34 + h), 0.06, 0.085)


def beam(t, h, L):
    m = Fitting("beam")
    B = m.p
    q = j.side
    if t == 2:
        for side in [-1, 1]:
            a = side * (h - 0.056)
            j.prism(
                B,
                "primary",
                [
                    (-0.127, -0.037),
                    (0.156, -0.037),
                    (0.214, L * 0.55),
                    (0.177, L + 0.031),
                    (0.074, L + 0.123),
                    (-0.099, L + 0.072),
                ],
                a - 0.06,
                a + 0.06,
                q,
                0.036,
            )
            j.prism(
                B,
                "secondary",
                [
                    (-0.078, 0.091),
                    (0.112, 0.155),
                    (0.151, L * 0.52),
                    (0.061, L - 0.087),
                    (-0.046, L - 0.093),
                ],
                a - 0.069,
                a + 0.069,
                q,
                0.017,
            )
            m.cyl("secondary", (0.106, a, L * 0.52), 0.133, 0.058, 1, 10)
            m.cyl("metal", (0.106, a, L * 0.52), 0.15, 0.037, 1, 6)
        m.cyl("metal", (0, 0, L / 2), L, 0.093, 2, 10)
        m.box("secondary", 0.126, 0, L * 0.58, 0.184, h * 1.56, 0.53, 0.043)
        m.box("hazard", 0.222, 0, L * 0.588, 0.026, h * 1.42, 0.099, 0.006)
    if t == 3:
        j.prism(
            B,
            "primary",
            [
                (-0.135, -0.035),
                (0.123, -0.035),
                (0.26, L * 0.34),
                (0.265, L * 0.78),
                (0.155, L + 0.149),
                (-0.103, L + 0.155),
                (-0.141, L * 0.723),
                (-0.097, L * 0.46),
            ],
            -h,
            h,
            q,
            0.058,
        )
        for side in [-1, 1]:
            j.prism(
                B,
                "secondary",
                [
                    (-0.024, 0.12),
                    (0.096, 0.21),
                    (0.197, L * 0.48),
                    (0.132, L - 0.086),
                    (-0.046, L - 0.109),
                    (-0.053, L * 0.451),
                ],
                side * h - 0.018,
                side * h + 0.018,
                q,
                0.011,
            )
            m.rod("metal", (0.056, side * h, L * 0.5), 0.065, 0.099, 1, 10)
            m.rod("primary", (0.056, side * (h + 0.03), L * 0.5), 0.027, 0.053, 1, 6)
        for k in range(4):
            m.box(
                "secondary", 0.256, 0, 0.376 + k * 0.072, 0.032, h * 1.34, 0.035, 0.01
            )
    if t == 4:
        for side in [-1, 1]:
            a = side * (h - 0.044)
            j.prism(
                B,
                "primary",
                [
                    (-0.097, -0.019),
                    (0.102, 0),
                    (0.228, L * 0.33),
                    (0.185, L * 0.68),
                    (0.081, L + 0.07),
                    (-0.067, L + 0.034),
                    (0.042, L * 0.555),
                ],
                a - 0.05,
                a + 0.05,
                q,
                0.022,
            )
            m.pipe(
                "metal",
                [(0.057, a, 0.04), (0.188, a, 0.26), (0.142, a, 0.61), (0.039, a, L)],
                0.047,
                9,
            )
            m.pipe(
                "light",
                [
                    (0.219, a, 0.28),
                    (0.198, a, 0.48),
                    (0.145, a, 0.657),
                    (0.097, a, L - 0.045),
                ],
                0.027,
                7,
            )
        m.cyl("trim", (0, 0, 0.207), 0.362, 0.093, 2, 12)
        m.cyl("metal", (0, 0, 0.541), 0.576, 0.051, 2, 10)
        for k in range(3):
            m.cyl("primary", (0, 0, 0.179 + 0.079 * k), 0.026, 0.103, 2, 10)
    for u in (0, L):
        m.cyl("secondary", (0, 0, u), h * 2 + 0.048, 0.122, 1, 12)
        m.cyl("metal", (0, 0, u), h * 2 + 0.094, 0.082, 1, 10)
        m.cyl("primary", (0, 0, u), h * 2 + 0.112, 0.046, 1, 6)
    return B


def forearms(t, c, nodes, s, m):
    h = s["wide"] / 2
    f = m["f"]
    c.p = nodes["fore.0"][0]
    if t == 2:
        for e in (-1, 1):
            a = e * (h - 0.054)
            j.prism(
                c.p,
                "primary",
                [
                    (-0.12, -0.09),
                    (0.032, -0.156),
                    (f - 0.072, -0.125),
                    (f - 0.083, 0.074),
                    (0.043, 0.106),
                    (-0.108, 0.054),
                ],
                a - 0.052,
                a + 0.052,
                j.side,
                0.025,
            )
            c.cyl("metal", (0.084, a, 0), 0.14, 0.07, 1, 8)
            c.cyl("secondary", (f - 0.113, a, 0), 0.14, 0.065, 1, 8)
    if t == 3:
        j.prism(
            c.p,
            "primary",
            [
                (-0.12, -0.119),
                (0.068, -0.263),
                (f * 0.686, -0.24),
                (f - 0.038, -0.149),
                (f - 0.041, 0.067),
                (0.082, 0.102),
                (-0.131, 0.074),
            ],
            -h,
            h,
            j.side,
            0.052,
        )
        for e in [-1, 1]:
            a = e * h
            j.prism(
                c.p,
                "secondary",
                [
                    (0.024, -0.068),
                    (0.099, -0.164),
                    (f * 0.65, -0.159),
                    (f - 0.09, -0.045),
                    (f - 0.131, 0.022),
                    (0.097, 0.037),
                ],
                a - 0.014,
                a + 0.014,
                j.side,
                0.011,
            )
            c.cyl("metal", (0.098, a, -0.079), 0.041, 0.055, 1, 10)
            c.cyl("metal", (f - 0.13, a, -0.046), 0.042, 0.039, 1, 8)
    if t == 4:
        for e in [-1, 1]:
            y = e * (h - 0.033)
            c.pipe(
                "primary",
                [
                    (0, y, 0),
                    (0.078, y, -0.144),
                    (f - 0.152, y, -0.149),
                    (f - 0.059, y, 0),
                ],
                0.056,
                8,
            )
            c.pipe(
                "light",
                [
                    (0.043, y, -0.094),
                    (0.117, y, -0.191),
                    (f - 0.161, y, -0.194),
                    (f - 0.083, y, -0.129),
                ],
                0.019,
                7,
            )
            c.cyl("metal", (0, y, 0), 0.062, 0.064, 1, 8)


def floating(nodes, c, m):
    # A segmented, inclined bearing. Magnets follow the glass shoulder.
    r = Fitting("bearing")
    for k in range(12):
        a = 30 * k
        r.sector("accent", (0, 0, 0), 0.774, 0.886, 0.071, a + 2, a + 28, 4, 0.012)
        r.sector(
            "secondary", (0, 0, 0.031), 0.795, 0.856, 0.038, a + 5, a + 25, 4, 0.007
        )
        r.sector("light", (0, 0, 0), 0.883, 0.898, 0.024, a + 3, a + 27, 4, 0.004)
        r.sector("metal", (0, 0, 0), 0.762, 0.897, 0.102, a - 1, a + 2, 2, 0.008)
        r.sector("light", (0, 0, 0), 0.754, 0.776, 0.046, a + 11, a + 19, 2, 0.006)
    scale = m["R"] / 0.72
    r.p.verts = [(x * scale, y * scale, z) for x, y, z in r.p.verts]
    nodes["bearing"] = (r.p, 0, m["y"], m["z"])
    # Glass service ports on the four coil banks and a running light on each slide.
    for i in range(4):
        a = i * 90
        for k in range(7):
            c.sector(
                "x_quarters_bronze" if k % 2 else "metal",
                (0, 0.22, 0.307 + 0.052 * k),
                0.858,
                0.917,
                0.037,
                a - 18,
                a + 18,
                6,
                0.005,
            )
        c.sector(
            "glass_dark", (0, 0.22, 0.459), 0.924, 0.937, 0.39, a - 20, a + 20, 8, 0.007
        )
        for ex in (-1, 1):
            c.sector(
                "primary",
                (0, 0.22, 0.459),
                0.853,
                0.947,
                0.406,
                a + ex * 20 - 2,
                a + ex * 20 + 2,
                2,
                0.008,
            )
    for ex in (-1, 1):
        c.slab("accent", ex * 0.946, 0.22, 0.363, 0.312, 1.34, 0.322, 0.076)
        c.box("primary", ex * 0.946, 0.22, 0.539, 0.321, 1.23, 0.115, 0.037)
        for k in range(4):
            y = -0.184 + 0.269 * k
            c.cyl("metal", (ex * 0.946, y, 0.608), 0.064, 0.118, 2, 12)
            c.cyl("trim", (ex * 0.946, y, 0.651), 0.057, 0.091, 2, 12)
            c.cyl("light", (ex * 0.946, y, 0.678), 0.012, 0.066, 2, 10)
            c.lathe(
                "primary",
                (ex * 0.946, y, 0.7),
                [(0.016, 0.021), (0.139, 0.054), (0.294, 0.007)],
                6,
            )
        c.box("trim", ex * 0.48, 1.17, 0.49, 0.088, 0.724, 0.026, 0.008)
    light = Fitting("traveller")
    for side in (-1, 1):
        light.box("light", 0.48 * side, 0, 0, 0.062, 0.224, 0.026, 0.007)
    nodes["traveller"] = (light.p, 0, 0.931, 0.51)


def driven(m, k, s, clip, u):
    if k == "lid":
        return (
            (0, 0, 0),
            Quaternion(),
            (1 if j.state(m, clip, u)["glass"] else j.NONE,) * 3,
        )
    if k not in ("bearing", "traveller"):
        return j.pose(m, k, s, clip, u)
    p = j.state(m, clip, u)
    v = p["rise"]
    spin = p["spin"]
    if k == "traveller":
        return (
            (0, 0.916 + 0.491 * (spin % 1), 0.51),
            Quaternion(),
            ((0.0001 if clip in ["off", "destroyed"] else 1),) * 3,
        )
    if clip == "destroyed":
        v = 0
        spin = 0
    return (
        (0, m["y"], m["z"] - 0.492 * (1 - v)),
        Quaternion((1, 0, 0), -0.442 * v)
        @ Quaternion((0, 1, 0), -0.22 * v)
        @ Quaternion((0, 0, 1), spin * pi * 0.5),
        (1, 1, 1),
    )


class Workshop:
    def __init__(self, t):
        self.t = t

    def dims(self, size):
        t = self.t
        s = j.DRIVES[size].copy()
        s.update(
            w=s["w"] - 0.035 * (t - 1),
            d=s["d"] - 0.072 * (t - 1),
            hinge=(s["hinge"][0] - 0.027 * (t - 1), 0.50),
            wide=[0.524, 0.687, 0.522, 0.265][t - 2],
            arms=(22, 158, 270) if t == 2 else (0, 180) if t < 5 else (),
            beam=[0.96, 0.91, 0.82, 0.74][t - 2],
        )
        return s

    def outline(self, w, d, c):
        if self.t == 5:
            return deck(w, d)
        return j.octagon(w, d, [0.11, 0.49, 0.71][self.t - 2])

    def plant(self, B, paint, x, mid, w, d):
        (gear if paint == "gear" else cooler)(B, x, mid, w, d, self.t)

    def beam(self, h, length):
        return beam(self.t, h, length)

    def axle(self, B, pin, a):
        axle(B, pin, a)

    def fit(self, nodes, m):
        t = self.t
        s = m
        B = nodes["frame"][0]
        c = Fitting("cassette")
        c.p = B
        # Keep the glass, the dark lens, charge needles, switchgear and operator position.
        # A slide runs from the seat to the operator. The docked lens comes forward on it.
        if t == 2:
            for e in (-1, 1):
                c.pipe(
                    "metal",
                    [
                        (0.79 * e, -1.15, 0.37),
                        (1.145 * e, -0.91, 0.43),
                        (1.165 * e, -0.45, 0.63),
                        (0.9 * e, -0.14, 0.64),
                    ],
                    0.088,
                    8,
                )
                c.rod("primary", (1.15 * e, -0.65, 0.545), 0.145, 0.116, 1, 10)
        if t >= 3:
            for a in (-1, 1):
                c.slab("metal", a * 0.97, 0, 0.187, 0.164, 1.82, 0.05, 0.055)
                c.slab("accent", a * 0.82, 0.17, 0.215, 0.312, 1.42, 0.108, 0.074)
                for i in range(6):
                    c.slab(
                        "metal",
                        a * 0.931,
                        -0.771 + i * 0.232,
                        0.224,
                        0.147,
                        0.075,
                        0.033,
                        0.014,
                    )
            for a in (-1, 1):
                c.pipe(
                    "metal",
                    [
                        (a * 0.66, -1.12, 0.3),
                        (a * 0.66, -0.66, 0.32),
                        (a * 0.77, -0.42, 0.47),
                    ],
                    0.053,
                )
        if t >= 4:
            c.plates(0, -0.91, 0.48, 0.67, 0.31, 0.5, 6, "secondary", "metal")
            for x in (-0.38, 0.38):
                c.cyl("accent", (x, -0.89, 0.49), 0.53, 0.076, 2, 10)
        if t == 4:
            for e in (-1, 1):
                c.pipe(
                    "primary",
                    [
                        (e * 0.4, -0.53, 0.61),
                        (e * 0.74, -0.412, 0.69),
                        (e * 0.86, -0.25, 1.025),
                        (e * 0.86, 0.161, 1.079),
                    ],
                    0.10,
                    10,
                )
                c.rod("secondary", (e * 0.86, 0.097, 1.08), 0.114, 0.12, 1, 10)
        if t == 5:
            for x in (-0.48, 0.48):
                c.slab("metal", x, 1.11, 0.422, 0.135, 0.9, 0.128, 0.012)
                c.box("secondary", x, 1.29, 0.32, 0.178, 0.48, 0.161, 0.02)
                c.cyl("primary", (x, 1.54, 0.407), 0.14, 0.089, 0, 8)
            c.pipe(
                "metal",
                [
                    (-0.3, 1.09, 0.46),
                    (-0.3, 1.28, 0.59),
                    (0.3, 1.28, 0.59),
                    (0.3, 1.09, 0.46),
                ],
                0.044,
            )
            c.cyl("hazard", (0, 1.28, 0.59), 0.36, 0.058, 0, 10)
        if t < 5:
            forearms(t, c, nodes, s, m)
        else:
            floating(nodes, c, m)


def deck(w, d):
    return [
        (-w + 0.24, -d),
        (w - 0.24, -d),
        (w, -d + 0.26),
        (w, 0.691),
        (0.585, d),
        (-0.585, d),
        (-w, 0.691),
        (-w, -d + 0.26),
    ]


class Vessel(Fitting):
    def __init__(self, name, far):
        super().__init__(name)
        self.far = far

    def lathe(self, slot, c, prof, sides=20, axis=2, phase=0.5):
        super().lathe(
            slot,
            c,
            prof,
            min(sides, 6 if self.far and max(r for _, r in prof) < 0.14 else 8),
            axis,
            phase,
        )

    def foot(self, w, d, c):
        self.slab("trim", 0, 0, 0.05, w, d, 0.1, c)
        self.slab("secondary", 0, 0, 0.14, w - 0.1, d - 0.1, 0.08, c)

    def sector(self, slot, c, r0, r1, h, a0, a1, n=4, b=0):
        _sweep(
            self.p,
            c,
            [
                (r0, -h / 2, slot),
                (r1, -h / 2, slot),
                (r1, h / 2, slot),
                (r0, h / 2, slot),
            ],
            max(1, round((a1 - a0) / (29 if self.far else 25))),
            angle=a0 * pi / 180,
            span=(a1 - a0) * pi / 180,
        )


def tank(t, far, large):
    if t >= 3:
        return exposed(t, far, large)
    # Retain the two black liners, valve, sight level and return connection.
    w, d = 0.82, 0.362
    m = Vessel("frame", far)
    level = j.Block("level")
    m.foot(2 * w, 2 * d, 0.06)
    r = d - 0.043
    off = w - r - 0.074
    top = 1.14
    for e in (-1, 1):
        x = e * off
        m.lathe(
            "dark",
            (x, 0, 0),
            [
                (0.17, r * 0.69),
                (0.22, r),
                (0.31, r),
                (top - 0.18, r),
                (top - 0.08, r * 0.93),
                (top, 0.112),
            ],
            16,
        )
        for h in (0.265, top - 0.15):
            m.cyl("primary", (x, 0, h), 0.13, r + 0.017, 2, 16, 0.02)
        m.cyl("metal", (x, 0, top), 0.13, 0.115, 2, 10)
        m.cyl("trim", (x, 0, top + 0.071), 0.048, 0.09, 2, 10)
        for h in (0.44, 0.765):
            m.cyl("metal", (x, 0, h), 0.038, r + 0.009, 2, 14)
        m.pipe(
            "metal",
            [(x, 0, top + 0.078), (x, 0, top + 0.149), (0, 0, top + 0.149)],
            0.042,
        )
        for a in (-1, 1):
            m.rod("secondary", (x + a * (r + 0.018), 0, 0.59), 0.79, 0.034, 2, 8)
        y = r + 0.01
        for side in (-1, 1):
            m.box("metal", x + side * 0.054, y, 0.59, 0.021, 0.046, 0.49, 0.007)
        for k in range(0, 5, 2 if far else 1):
            m.box(
                "primary",
                x + 0.095,
                y - 0.016,
                0.39 + 0.098 * k,
                0.046 if k % 2 else 0.078,
                0.048,
                0.013,
                0,
            )
        j.box(level, "light", x, y + 0.013, 0, 0.067, 0.017, 0.42, 0, 0)
    m.cyl("metal", (0, 0, top + 0.155), 0.17, 0.089, 2, 10)

    return manifold(m, top, large, {"level": (level, 0, 0, 0.38)})


def gear(B, x, y, w, d, t):
    c = Fitting("equipment")
    c.p = B
    h = [0, 0, 0.9, 0.7, 0.5, 0.38][t]
    c.slab("secondary", x, y, 0.17 + h / 2, w, d, h, 0.074)
    c.slab("primary", x, y, 0.19 + h, w + 0.02, d + 0.02, 0.083, 0.054)
    for k in range(3):
        u = x + 0.235 * (k - 1)
        c.box("trim", u, y + d / 2, 0.19 + 0.52 * h, 0.195, 0.074, h * 0.72, 0.035)
        c.rod("metal", (u, y + d / 2 + 0.057, 0.21 + h * 0.61), 0.102, 0.032, 2, 6)
        c.box("light", u, y + d / 2 + 0.039, 0.19 + 0.34 * h, 0.049, 0.014, 0.018, 0)
        c.box(
            "metal", u, y - d / 2 - 0.006, 0.22 + h * 0.43, 0.197, 0.021, h * 0.68, 0.02
        )
        c.rod("secondary", (u, y - d / 2 - 0.024, 0.21 + 0.47 * h), 0.032, 0.038, 1, 6)
    for ex in (-1, 1):
        for i in range(4):
            c.box(
                "metal",
                x + ex * w * 0.5,
                y,
                0.262 + i * 0.18 * h,
                0.06,
                d * 0.72,
                0.043,
                0.008,
            )


def exposed(t, far, large):
    w = [0, 0, 0, 0.77, 0.719, 0.666][t]
    d = [0, 0, 0, 0.35, 0.331, 0.319][t]
    m = Vessel("frame", far)
    level = Vessel("level", far)
    drift = Vessel("drift", far)
    m.foot(2 * w, 2 * d, 0.06)
    r = d - 0.061
    off = w - r - 0.071
    top = [0, 0, 0, 1.09, 1.135, 1.21][t]
    h = top - 0.466
    for e in [-1, 1]:
        x = e * off
        m.cyl("trim", (x, 0, 0.21), 0.082, r + 0.018, 2, 16)
        m.cyl("primary", (x, 0, 0.273), 0.115, r + 0.021, 2, 16)
        m.cyl("metal", (x, 0, 0.326), 0.041, r + 0.011, 2, 16)
        m.cyl("glass_dark", (x, 0, 0.32 + h / 2), h + 0.02, r, 2, 24)
        m.lathe(
            "secondary",
            (x, 0, 0),
            [(top - 0.151, r), (top - 0.082, r), (top - 0.011, r * 0.5), (top, 0.098)],
            16,
        )
        m.cyl("primary", (x, 0, top - 0.133), 0.089, r + 0.019, 2, 16)
        m.cyl("metal", (x, 0, top), 0.112, 0.10, 2, 12)
        m.cyl("trim", (x, 0, top + 0.043), 0.035, 0.091, 2, 12)
        m.cyl("metal", (x, 0, 0.33 + h / 2), h, 0.043, 2, 10)
        if t < 5:
            opening = 22 if t == 3 else 55
            m.sector(
                "dark",
                (x, 0, 0.32 + h / 2),
                r - 0.012,
                r + 0.009,
                h,
                90 + opening,
                450 - opening,
                20,
                0.007,
            )
            for a in [90 - opening, 90 + opening]:
                a = a * pi / 180
                m.cyl(
                    "metal", (x + r * cos(a), r * sin(a), 0.32 + h / 2), h, 0.019, 2, 8
                )
            for k in range(0, 6, 2 if far else 1):
                m.sector(
                    "primary",
                    (x, 0, 0.379 + k * (h - 0.13) / 5),
                    r + 0.006,
                    r + 0.025,
                    0.016,
                    90 - opening - 10,
                    90 - opening + (6 if k % 2 else 12),
                    3,
                    0.003,
                )
            if t == 3:
                for side in [-1, 1]:
                    m.box(
                        "secondary",
                        x + side * r,
                        0,
                        0.32 + h / 2,
                        0.073,
                        0.15,
                        h,
                        0.028,
                    )
                    for k in range(2):
                        m.cyl(
                            "metal",
                            (x + side * r, 0.075, 0.435 + 0.362 * k),
                            0.035,
                            0.031,
                            1,
                            6,
                        )
            else:
                a = 180 if e < 0 else 0
                m.sector(
                    "primary",
                    (x, 0, 0.32 + h / 2),
                    r + 0.01,
                    r + 0.039,
                    h - 0.02,
                    a - 39,
                    a + 31,
                    6,
                    0.014,
                )
                m.sector(
                    "accent",
                    (x, 0, top - 0.139),
                    r + 0.003,
                    r + 0.045,
                    0.111,
                    a - 51,
                    a + 51,
                )
                for k in range(0, 5, 2 if far else 1):
                    m.sector(
                        "secondary",
                        (x, 0, 0.468 + 0.071 * k),
                        r + 0.036,
                        r + 0.055,
                        0.031,
                        a - 27,
                        a + 25,
                        5,
                        0.005,
                    )
        else:
            for side in [-1, 1]:
                m.pipe(
                    "metal",
                    [
                        (x + side * 0.187, -0.146, 0.291),
                        (x + side * 0.221, -0.158, 0.429),
                        (x + side * 0.221, -0.158, top - 0.245),
                        (x + side * 0.179, -0.152, top - 0.123),
                    ],
                    0.021,
                    7,
                )
            m.slab("metal", x, 0, 0.174, 0.126, d * 2 - 0.009, 0.083, 0.015)
            m.box("secondary", x, d - 0.032, 0.211, 0.212, 0.062, 0.11, 0.02)
            for k in range(0, 8, 2 if far else 1):
                m.sector(
                    "metal",
                    (x, 0, 0.37 + 0.087 * k),
                    r + 0.002,
                    r + 0.013,
                    0.012,
                    150 - (15 if k % 2 else 4),
                    159,
                    3,
                    0.003,
                )
        level.cyl("light", (x, 0, h * 0.469), h * 0.938, r - 0.023, 2, 24)
        drift.cyl("light", (x, 0, h * 0.94), 0.023, r - 0.022, 2, 24)
        for k in range(3 if far else 6):
            a = 2.37 * k + 0.36 * e
            v = (k * 5 % 16) / 17
            drift.cyl(
                "light",
                (x + (r - 0.022) * cos(a), (r - 0.022) * sin(a), 0.06 + h * 0.80 * v),
                0.019 + 0.01 * (k % 3),
                0.012 + 0.005 * (k % 3),
                2,
                7,
            )
    m.box("primary", 0, 0, top + 0.087, off * 2 + 0.249, 0.186, 0.117, 0.037)
    for e in [-1, 1]:
        m.cyl("metal", (e * off, 0, top + 0.156), 0.058, 0.064, 2, 8)
        m.cyl("secondary", (e * off, 0, top + 0.188), 0.015, 0.032, 2, 6)
    m.cyl("metal", (0, 0, top * 0.52), top - 0.075, 0.076, 2, 10)
    m.box("secondary", 0, -0.074, top * 0.55, 0.173, 0.12, top - 0.188, 0.024)
    m.box("primary", 0, 0.063, top * 0.535, 0.153, 0.134, top - 0.312, 0.027)
    for k in range(7):
        m.box("metal", 0, 0.134, 0.396 + 0.059 * k, 0.116, 0.032, 0.024, 0.005)
    if t >= 4:
        m.cyl("metal", (0, 0.147, 0.857), 0.07, 0.075, 1, 10)
        m.cyl("hazard", (0, 0.192, 0.857), 0.039, 0.041, 1, 8)
    if t == 5:
        m.pipe(
            "metal",
            [
                (-0.155, 0.129, 0.262),
                (-0.155, 0.276, 0.383),
                (0.155, 0.276, 0.383),
                (0.155, 0.129, 0.262),
            ],
            0.031,
        )
        m.cyl("hazard", (0, 0.276, 0.383), 0.197, 0.037, 0, 10)
    m.cyl("metal", (0, 0, top + 0.144), 0.156, 0.088, 2, 10)

    return manifold(
        m,
        top,
        large,
        {"level": (level.p, 0, 0, 0.331), "drift": (drift.p, 0, 0, 0.331)},
    )


def axle(B, pin, a):
    turn = len(B.verts)
    j.drum(B, "metal", (0, 0, 0), 0.046, 0.064, 1, 10)
    j.moved(
        B,
        turn,
        lambda x, y, h: (
            pin[0] + x * cos(a) - y * sin(a),
            pin[1] + x * sin(a) + y * cos(a),
            pin[2] + h,
        ),
    )


def manifold(m, top, large, nodes):
    # One rear pipe at the T1 connection and a common header between banks.
    back = -0.755 if large else -0.255
    shift = 0.38 if large else 0
    if large:
        for part in [m.p, *(n[0] for n in nodes.values())]:
            n = len(part.verts)
            part.verts[:] = [
                (x, y + sign * shift, z) for sign in (-1, 1) for x, y, z in part.verts
            ]
            part.faces.extend([[i + n for i in f] for f in part.faces])
            part.slots *= 2
    j.port(m.p, "metal", 0, back, 0.055)
    m.pipe(
        "metal",
        [(0, back, 0.255), (0, back, top + 0.13), (0, shift, top + 0.13)],
        0.043,
        8,
    )
    valve = Vessel("valve", m.far)
    for y in (-shift, shift) if large else (0,):
        valve.rod("hazard", (0, y, 0), 0.037, 0.093, 2, 8)
        valve.box("secondary", 0, y, 0.03, 0.143, 0.035, 0.028, 0)
    return dict(frame=(m.p, 0, 0, 0), valve=(valve.p, 0, 0, top + 0.232), **nodes)


def tank_pose(key, spec, clip, u):
    if key == "valve":
        return spec[1:], Quaternion(), (1, 1, 1)

    return spec[1:], Quaternion(), (1, 1, max(0.0001, u))


def hardware(t, size, far):
    if size in ("lg", "xl"):
        nodes, m = j.drive(size, upgrade=Workshop(t), far=far)
        return nodes, j.CLIPS, lambda k, s, c, u: driven(m, k, s, c, u)
    nodes = tank(t, far, size == "large")

    return nodes, {"fill": 4.0}, tank_pose


def main():
    out = Path("output/technology/jump")
    out.mkdir(exist_ok=True, parents=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    j.materials()
    for size, part in [
        ("medium", "module.quantum-tank.t{}.md"),
        ("large", "module.quantum-tank.t{}.lg"),
        ("lg", "drive.warp-drive.t{}.lg"),
        ("xl", "drive.warp-drive.t{}.xl"),
    ]:
        if "--tanks" in sys.argv and size in ("lg", "xl"):
            continue
        for t in range(2, 6):
            for far in (False, True):
                name = ("far." if far else "") + part.format(t)
                nodes, clips, move = hardware(t, size, far)
                j.save(out, name, nodes, clips, move)


if __name__ == "__main__":
    main()
