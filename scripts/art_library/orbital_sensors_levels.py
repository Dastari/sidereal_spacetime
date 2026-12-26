"""Graded roof sensors. Each assembly is authored at unit size on the T1 bearing."""

from itertools import pairwise
from math import cos, pi, sin, tau

from mathutils import Vector
from orbital_lift import _sweep
from orbital_machine import Machine
from orbital_reactor import solids
from orbital_sensors import _Mount

KINDS = ("sensor-dish", "radar-array", "scanner-mast")


class Instrument(Machine):
    def __init__(self, part, far):
        self.p = part
        self.far = far

    def turnv(self, start, centre, rx=0, rz=0):
        mount = _Mount(self.p, 1)
        if rx:
            mount.turn(start, rx, 0, centre)
        if rz:
            mount.turn(start, rz, 2, centre)

    def cyl(self, slot, c, l, r, axis=2, sides=10, b=0):
        self.rod(
            slot,
            c,
            l,
            r,
            axis,
            min(
                sides,
                8 if r > 0.08 else (5 if self.far and r < 0.035 else 6),
            ),
        )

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

    def pipe(self, slot, pts, r, sides=6, bend=0.07, seg=1):
        super().pipe(slot, pts, r, 3 if r < 0.018 else 4, bend, 1)

    def sector(self, slot, c, a, b, h, lo, hi, n=4, lip=0):
        _sweep(
            self.p,
            c,
            [(a, -h / 2, slot), (b, -h / 2, slot), (b, h / 2, slot), (a, h / 2, slot)],
            max(1, round((hi - lo) / 24)),
            angle=lo * pi / 180,
            span=(hi - lo) * pi / 180,
        )

    def ring(self, c, a, b, h, slot, n):
        _sweep(
            self.p,
            c,
            [
                (a, -h / 2, "trim"),
                (b, -h / 2, slot),
                (b, h / 2, slot),
                (a, h / 2, "metal"),
            ],
            n,
        )


def far_level(Block, spec, technology):
    return level(Block, spec, technology, True)


def level(Block, spec, technology, far=False):
    p = Block("sensor")
    m = Instrument(p, far)
    # Octagonal foot with deck signal lamps and a swept race.
    _Mount(p, 1).plate("trim", 0, 0, 0, 0.971, 0.971, 0.156, 0.186)
    _sweep(
        p,
        (0, 0, 0),
        [
            (0.14, 0.145, "dark"),
            (0.426, 0.145, "secondary"),
            (0.368, 0.236, "metal"),
            (0.33, 0.254, "emit_a"),
            (0.33, 0.276, "dark"),
            (0.31, 0.282, "trim"),
            (0.31, 0.321, "dark"),
            (0.14, 0.321, "trim"),
        ],
        8,
    )
    for i in range(4):
        v = len(p.verts)
        m.box("emit_a" if i % 2 else "emit_b", 0, 0.486, 0.086, 0.249, 0.018, 0.041, 0)
        if not far:
            m.box("primary", 0, 0.404, 0.158, 0.268, 0.114, 0.057, 0)
        m.turnv(v, (0, 0, 0), 0, i * tau / 4)
    f = (0.95, 0.91, 0.87, 0.828)[technology - 2]
    p.verts[:] = [(x * f, y * f, z) for x, y, z in p.verts]
    sensor(m, p, spec["kind"], technology)
    size = spec["mount"]["cells"][0]
    p.verts[:] = [(x * size, y * size, z * size) for x, y, z in p.verts]
    # A mirrored array has the opposite winding on the reflected bank.
    for body in solids(p):
        volume = 0
        for face in body:
            a, *points = [Vector(p.verts[i]) for i in p.faces[face]]
            for b, c in pairwise(points):
                volume += a.dot(b.cross(c))
        if volume < 0:
            for face in body:
                p.faces[face] = p.faces[face][::-1]
    return p


def gem(p, z, r, h, n=7):
    base = len(p.verts)
    for k, (f, a, u) in enumerate(
        [
            (0.035, 0, -1),
            (0.93, 0.43, -0.21),
            (1, 0, 0.13),
            (0.63, 0.42, 0.69),
            (0.18, 0, 1),
        ]
    ):
        for i in range(n):
            b = tau * (i + a) / n
            p.verts.append((r * f * cos(b), r * f * sin(b), z + h * u))
    for k in range(4):
        for i in range(n):
            a = base + k * n + i
            b = base + k * n + (i + 1) % n
            p.faces.extend(
                [[a, b, b + n], [a, b + n, a + n]]
                if k % 2
                else [[a, b, a + n], [a + n, b, b + n]]
            )
            tint = (i * 3 + k) % 4
            p.slots.extend(
                [
                    "emit_a~scanFacet" + str(tint),
                    "emit_a~scanFacet" + str((tint + 2) % 5),
                ]
            )
    p.faces.extend(
        [list(range(base, base + n))[::-1], list(range(base + n * 4, base + n * 5))]
    )
    p.slots.extend(["emit_a~scanFacet0", "emit_a~scanFacet4"])


def sensor(m, p, kind, t):
    st = len(p.slots)
    if kind == "sensor-dish":
        dish(m, p, t)
    elif kind == "radar-array":
        radar(m, p, t)
    elif kind == "scanner-mast":
        mast(m, p, t)
    p.slots[st:] = [k if "~" in k else k + "~scan" for k in p.slots[st:]]


def dish(m, p, t):
    z = [0, 0, 0.877, 0.825, 0.823, 0.812][t]
    # Cable drum on the slew race and the cross shaft.
    m.cyl("trim", (0, 0, 0.315), 0.095, 0.206, 2, 12)
    m.cyl("metal", (0, 0, z), 0.515, 0.079, 0, 10)
    for e in [-1, 1]:
        x = e * (0.186 if t < 4 else 0.159)
        m.box("primary", x, 0, (z + 0.28) * 0.5, 0.111, 0.179, z - 0.18, 0.039)
        m.cyl("secondary", (x, 0, z), 0.142, 0.112, 0, 10)
        m.cyl("metal", (x + e * 0.08, 0, z), 0.048, 0.062, 0, 8)
        m.box(
            "accent",
            x,
            -0.094,
            (z + 0.28) * 0.5,
            0.071,
            0.028,
            (z - 0.31) * 0.55,
            0.009,
        )
        if t == 2:
            m.pipe(
                "metal",
                [
                    (x, 0.072, 0.31),
                    (x, 0.124, 0.4),
                    (x, 0.119, z - 0.053),
                    (x, 0.04, z),
                ],
                0.024,
                6,
            )
    if t >= 4:
        m.box("secondary", 0, 0.002, z - 0.158, 0.369, 0.172, 0.14, 0.034)
    if t >= 3:
        return receive(m, p, t, z)
    f0 = len(p.slots)
    v = len(p.verts)
    pivot = (0, 0, z)
    m.cyl("secondary", (0, 0, z + 0.025), 0.17, 0.129, 2, 12)
    m.cyl("metal", (0, 0, z + 0.112), 0.074, 0.164, 2, 12)
    # The T2 reflector is welded from eight panels under a fixed feed.
    n, r, rise = 8, 0.379, 0.185
    for i in range(n):
        _sweep(
            p,
            pivot,
            [
                (0.067, 0.066, "trim"),
                (r * 0.62, 0.07 + rise * 0.28, "secondary"),
                (r, 0.065 + rise, "primary"),
                (r, 0.114 + rise, "accent"),
                (r * 0.937, 0.114 + rise, "primary"),
                (r * 0.55, 0.114 + rise * 0.28, "primary"),
                (0.041, 0.118, "trim"),
            ],
            24 // n,
            angle=i * tau / n + 0.012,
            span=tau / n - 0.024,
        )
    for i in range(n):
        a = i * tau / n
        m.pipe(
            "metal",
            [
                (0.09 * cos(a), 0.09 * sin(a), z + 0.015),
                (0.24 * cos(a), 0.24 * sin(a), z + 0.079),
                (0.95 * r * cos(a), 0.95 * r * sin(a), z + 0.073 + rise),
            ],
            0.023,
            6,
        )
    m.cyl("secondary", (0, 0, z + 0.138), 0.084, 0.087, 2, 12)
    f = z + 0.465
    for j in range(4):
        a = tau * j / 4
        m.pipe(
            "metal",
            [
                (0.79 * r * cos(a), 0.79 * r * sin(a), z + 0.122 + 0.64 * rise),
                (0.042 * cos(a), 0.042 * sin(a), f),
            ],
            0.014,
            6,
        )
    m.cyl("trim", (0, 0, f), 0.064, 0.086, 2, 12)
    m.cyl("accent", (0, 0, f + 0.036), 0.023, 0.075, 2, 12)
    m.cyl("emit_a", (0, 0, f + 0.053), 0.023, 0.049, 2, 10)
    p.joint(f0, "scanHead")
    m.turnv(v, pivot, -1.02)


def radar(m, p, t):
    z = [0, 0, 0.632, 0.62, 0.616, 0.601][t]
    m.cyl("primary", (0, 0, (z + 0.24) / 2), z - 0.23, 0.158, 2, 10)
    m.cyl("accent", (0, 0, 0.365), 0.052, 0.181, 2, 12)
    m.cyl("metal", (0, 0, z), 0.222, 0.145, 2, 12)
    m.cyl("trim", (0, 0, z + 0.136), 0.066, 0.134, 2, 10)
    m.cyl("emit_a", (0, 0, z + 0.173), 0.015, 0.059, 2, 10)
    n = [0, 0, 2, 2, 3, 4][t]
    for side in range(n):
        f0 = len(p.slots)
        v = len(p.verts)
        if t < 4:
            w = 0.843 if t == 2 else 0.794
            m.box("secondary", 0, 0.051, z, w if t == 2 else 0.42, 0.095, 0.322, 0.044)
            for e in [-1, 1]:
                b = len(p.verts)
                panel(m, p, w * 0.245, 0.124, z, w * 0.48, 4, t)
                if t == 3:
                    m.turnv(b, (0, 0, z), 0, 0.25)
                if e < 0:
                    for i in range(b, len(p.verts)):
                        x, y, h = p.verts[i]
                        p.verts[i] = (-x, y, h)
            for x in [-0.31, 0.31]:
                m.box(
                    "accent",
                    x,
                    0.066 if t == 2 else 0.173,
                    z + 0.153,
                    0.112,
                    0.129,
                    0.048,
                    0.009,
                )
        else:
            r = {4: 0.20, 5: 0.204}[t]
            w = {4: 0.569, 5: 0.397}[t]
            m.box("metal", 0, 0.136, z, 0.23, 0.201, 0.165, 0.043)
            panel(m, p, 0, r, z, w, 8 if t == 4 else 7, t)
            m.box("accent", 0, r, z + 0.158, w * 0.62, 0.094, 0.041, 0.015)
        if side == 0:
            p.slots[f0:] = [
                k.replace("~scanCell", "~scanCellHead") if "~" in k else k + "~scanHead"
                for k in p.slots[f0:]
            ]
        m.turnv(v, (0, 0, 0), 0, tau * side / n + (0.7854 if t == 5 else 0))


def panel(m, p, x, y, z, w, n, t):
    # Columns on the backplate share four phases across all panel sizes.
    m.box("primary", x, y, z, w, 0.09, 0.315, 0.039)
    m.box("trim", x, y + 0.046, z, w - 0.052, 0.024, 0.251, 0.021)
    rows = 2 if t < 4 else 4
    for i in range(n):
        step = (w - 0.071) / n
        u = x + (i - (n - 1) / 2) * step
        if t < 4 and not m.far:
            m.box("metal", u, y + 0.065, z, 0.75 * step, 0.022, 0.205, 0)
        for k in range(rows):
            on = i % 2 == 0 if t < 4 else (i + k) % 3 != 0
            if not on or (t == 5 and (k + i) % 7 == 0):
                continue
            m.box(
                "emit_a~scanCell" + str(i % 4),
                u,
                y + (0.077 if t < 4 and not m.far else 0.064),
                z + (k - (rows - 1) * 0.5) * (0.10 if t < 4 else 0.052),
                step * 0.62,
                0.012,
                0.076 if t < 4 else 0.038,
                0,
            )


def mast(m, p, t):
    if t >= 4:
        return tower(m, p, t)
    z = [0, 0, 1.255, 1.218][t]
    m.cyl("primary", (0, 0, 0.507), 0.48, 0.178, 2, 10)
    m.box("secondary", 0, 0.155, 0.507, 0.192, 0.082, 0.253, 0.022)
    for i in range(3):
        m.box("metal", 0, 0.205, 0.456 + 0.05 * i, 0.143, 0.021, 0.021, 0)
    m.cyl("accent", (0, 0, 0.668), 0.086, 0.194, 2, 12)
    m.cyl("metal", (0, 0, (z + 0.72) / 2), z - 0.667, 0.094, 2, 10)
    if t == 2:
        for x in [-0.116, 0.116]:
            m.cyl("trim", (x, 0, (z + 0.72) / 2), z - 0.667, 0.031, 2, 8)
    f0 = len(p.slots)
    m.cyl("trim", (0, 0, z), 0.226, 0.152, 2, 10)
    for side in [-1, 1]:
        a = [0, 0, 0.292, 0.247][t]
        x = side * a
        v = len(p.verts)
        m.box("secondary", x * 0.52, 0, z, a, 0.179, 0.158, 0.041)
        m.cyl("metal", (x, 0, z), 0.288, 0.146, 1, 12)
        m.cyl("primary", (x, 0, z), 0.235, 0.153, 1, 12)
        m.cyl("trim", (x, 0.15, z), 0.085, 0.119, 1, 12)
        m.cyl("emit_a", (x, 0.192, z), 0.024, 0.081, 1, 12)
        m.cyl("secondary", (x, -0.16, z), 0.082, 0.108, 1, 10)
        for i in range(3):
            m.cyl("metal", (x, -0.15 - 0.023 * i, z), 0.011, 0.123, 1, 10, 0)
        m.box("accent", x, 0, z + 0.144, 0.122, 0.174, 0.062, 0.012)
        m.cyl("metal", (x, 0, z + 0.235), 0.19, 0.018, 2, 6)
        if t == 3:
            m.turnv(v, (x, 0, z), 0, -side * 0.63)
            m.pipe(
                "metal",
                [(0, 0, z - 0.34), (0.19 * side, 0, z - 0.16), (x, 0, z - 0.106)],
                0.027,
                7,
            )
    m.cyl("secondary", (0, 0, z + 0.159), 0.161, 0.099, 2, 10)
    m.cyl("emit_b", (0, 0, z + 0.239), 0.033, 0.062, 2, 10)
    m.cyl("metal", (0, 0, z + 0.297), 0.126, 0.019, 2, 6)
    p.joint(f0, "scanHead")


def petal(m, z, t, j, n):
    p = m.p
    v = len(p.verts)
    f = len(p.slots)
    a = j * tau / n
    # Each leaf pivots at the edge of a drum about its own axle.
    m.cyl("metal", (0.103, 0, z + 0.132), 0.083, 0.027, 1, 8)
    if t == 3:
        _sweep(
            p,
            (0, 0, z),
            [
                (0.093, 0.11, "secondary"),
                (0.233, 0.149, "secondary"),
                (0.39, 0.258, "accent"),
                (0.382, 0.313, "primary"),
                (0.352, 0.303, "primary"),
                (0.222, 0.191, "primary"),
                (0.098, 0.16, "metal"),
            ],
            3,
            angle=-0.453,
            span=0.906,
        )
        m.pipe(
            "metal",
            [(0.098, 0, z + 0.101), (0.24, 0, z + 0.142), (0.362, 0, z + 0.236)],
            0.021,
            6,
        )
        m.sector("secondary", (0, 0, z + 0.293), 0.345, 0.391, 0.035, -5, 5, 2, 0.006)
    else:
        _sweep(
            p,
            (0, 0, z),
            [
                (0.098, 0.126, "secondary"),
                (0.249, 0.144, "metal"),
                (0.381, 0.201, "primary"),
                (0.413, 0.262, "accent"),
                (0.348, 0.234, "primary"),
                (0.215, 0.182, "primary"),
                (0.1, 0.16, "metal"),
            ],
            1,
            angle=-0.165,
            span=0.33,
        )
        for x in range(v, len(p.verts)):
            u, y, w = p.verts[x]
            p.verts[x] = (u, y * (0.48 if u > 0.38 else 1) + 0.12 * (u - 0.1), w)
        if not m.far:
            m.pipe(
                "metal", [(0.112, 0, z + 0.126), (0.371, 0.031, z + 0.196)], 0.014, 4
            )
        m.pipe(
            "emit_a", [(0.142, 0.005, z + 0.17), (0.336, 0.028, z + 0.236)], 0.011, 5
        )

    m.turnv(v, (0, 0, z), 0, a)
    p.joint(f, "scanLeaf" + str(j))


def receive(m, p, t, z):
    f0 = len(p.slots)
    v = len(p.verts)
    m.cyl("secondary", (0, 0, z + 0.027), 0.176, 0.141, 2, 12)
    m.cyl("metal", (0, 0, z + 0.115), 0.057, 0.148, 2, 16)
    m.cyl("accent", (0, 0, z + 0.156), 0.042, 0.11, 2, 16)
    if t == 4:
        # Parabolic screen hung from the rim, smaller reflector facing into it.
        for k in range(5):
            f = (k + 1) / 5
            r = 0.092 + 0.302 * f
            h = z + 0.136 + 0.151 * f * f
            _sweep(
                p,
                (0, 0, h),
                [
                    (r - 0.009, -0.009, "metal"),
                    (r + 0.009, -0.009, "primary"),
                    (r + 0.009, 0.009, "primary"),
                    (r - 0.009, 0.009, "metal"),
                ],
                16,
            )
        for j in range(12):
            a = tau * j / 12
            path = [
                (
                    (0.092 + 0.302 * f) * cos(a),
                    (0.092 + 0.302 * f) * sin(a),
                    z + 0.136 + 0.151 * f * f,
                )
                for f in [0, 0.5, 1]
            ]
            m.pipe(
                "primary" if j % 3 else "secondary",
                path,
                0.010 if j % 3 else 0.015,
                5,
                0.017,
                1,
            )
            if j % 4 == 0:
                m.pipe(
                    "metal",
                    [path[-1], (0.078 * cos(a), 0.078 * sin(a), z + 0.466)],
                    0.012,
                    6,
                )
        m.ring((0, 0, z + 0.291), 0.377, 0.414, 0.037, "accent", 16)
        if not m.far:
            m.ring((0, 0, z + 0.312), 0.38, 0.41, 0.021, "primary", 16)
        _sweep(
            p,
            (0, 0, z),
            [
                (0.019, 0.416, "metal"),
                (0.136, 0.388, "accent"),
                (0.136, 0.424, "primary"),
                (0.056, 0.47, "metal"),
                (0.019, 0.47, "metal"),
            ],
            10,
        )
        m.cyl("metal", (0, 0, z + 0.472), 0.046, 0.067, 2, 12)
        m.cyl("emit_a", (0, 0, z + 0.499), 0.017, 0.048, 2, 12)
    else:
        n = 6 if t == 3 else 12
        for j in range(n):
            petal(m, z, t, j, n)
        if t == 3:
            for j in range(3):
                a = tau * j / 3
                m.pipe(
                    "metal",
                    [
                        (0.095 * cos(a), 0.095 * sin(a), z + 0.15),
                        (0.061 * cos(a), 0.061 * sin(a), z + 0.45),
                    ],
                    0.016,
                    6,
                )
            m.cyl("secondary", (0, 0, z + 0.456), 0.088, 0.077, 2, 12)
            m.cyl("accent", (0, 0, z + 0.497), 0.028, 0.088, 2, 12)
            m.cyl("emit_a", (0, 0, z + 0.519), 0.023, 0.055, 2, 10)
        else:
            m.cyl("emit_a", (0, 0, z + 0.188), 0.027, 0.061, 2, 12)
            for i in range(6):
                a = i * tau / 6
                m.pipe(
                    "emit_a",
                    [
                        (0.061 * cos(a), 0.061 * sin(a), z + 0.182),
                        (0.099 * cos(a + 0.39), 0.099 * sin(a + 0.39), z + 0.286),
                        (0.054 * cos(a + 0.58), 0.054 * sin(a + 0.58), z + 0.369),
                    ],
                    0.006,
                    6,
                )
            m.cyl("secondary", (0, 0, z + 0.384), 0.068, 0.09, 2, 14)
            m.cyl("primary", (0, 0, z + 0.415), 0.059, 0.094, 2, 14)
            m.cyl("accent", (0, 0, z + 0.452), 0.028, 0.074, 2, 14)
            m.cyl("emit_a", (0, 0, z + 0.48), 0.043, 0.054, 2, 12)
            for k in range(3):
                m.sector(
                    "metal",
                    (0, 0, z + 0.385),
                    0.117,
                    0.142,
                    0.022,
                    120 * k + 5,
                    120 * k + 107,
                    6,
                    0.005,
                )
                m.sector(
                    "emit_a",
                    (0, 0, z + 0.385),
                    0.14,
                    0.147,
                    0.017,
                    120 * k + 16,
                    120 * k + 93,
                    6,
                    0.003,
                )
    p.slots[f0:] = [k if "~" in k else k + "~scanHead" for k in p.slots[f0:]]
    m.turnv(v, (0, 0, z), -1.019 if t == 3 else -0.98 if t == 4 else -0.858)


def tower(m, p, t):
    z = 1.29 if t == 4 else 1.326
    m.cyl("primary", (0, 0, 0.421), 0.207, 0.191, 2, 12)
    m.cyl("accent", (0, 0, 0.521), 0.054, 0.208, 2, 12)
    m.cyl("metal", (0, 0, 0.579), 0.079, 0.151, 2, 12)
    m.cyl("secondary", (0, 0, 0.62), 0.051, 0.163, 2, 12)
    for k in range(4):
        v = len(p.verts)
        m.box("trim", 0.185, 0, 0.422, 0.028, 0.149, 0.097, 0.012)
        m.box("metal", 0.201, 0, 0.422, 0.014, 0.123, 0.045, 0.004)
        m.turnv(v, (0, 0, 0), 0, pi * k / 2)
    if t == 4:
        m.cyl("trim", (0, 0, 0.924), 0.647, 0.112, 2, 12)
        for i in range(4):
            a = pi * i * 0.5
            m.cyl("metal", (0.098 * cos(a), 0.098 * sin(a), 0.921), 0.599, 0.034, 2, 8)
        for h in [0.692, 1.122]:
            m.cyl("primary", (0, 0, h), 0.068, 0.137, 2, 12)
        f0 = len(p.slots)
        m.cyl("primary", (0, 0, z), 0.191, 0.118, 2, 12)
        m.box("secondary", 0, 0, z, 0.747, 0.088, 0.118, 0.026)
        for k in range(2):
            m.ring(
                (0, 0, z - 0.071 + k * 0.142),
                0.246,
                0.323,
                0.039,
                "metal" if not k else "primary",
                12,
            )
        for k in range(10):
            v = len(p.verts)
            m.cyl("secondary", (0.287, 0, z), 0.117, 0.079, 0, 10)
            m.cyl("accent", (0.346, 0, z), 0.061, 0.074, 0, 10)

            m.cyl("emit_a", (0.382, 0, z), 0.021, 0.043, 0, 10)
            m.turnv(v, (0, 0, 0), 0, tau * k / 10)
        m.cyl("secondary", (0, 0, z + 0.152), 0.166, 0.086, 2, 10)
        m.cyl("emit_b", (0, 0, z + 0.245), 0.042, 0.043, 2, 10)
        m.cyl("metal", (0, 0, z + 0.321), 0.141, 0.016, 2, 8)
        p.joint(f0, "scanHead")
    else:
        for i in range(4):
            v = len(p.verts)
            m.pipe(
                "primary",
                [(0.141, 0, 0.581), (0.084, 0, 0.96), (0.139, 0, 1.242)],
                0.023,
                6,
            )
            for k in range(3):
                z0 = 0.625 + k * 0.20
                z1 = z0 + 0.199
                a = 0.09 + 0.04 * abs((k - 1.5) / 1.5)
                b = 0.09 + 0.04 * abs((k - 0.5) / 1.5)
                m.pipe("metal", [(a, 0, z0), (0, b, z1)], 0.013, 6)
                m.pipe("metal", [(0, a, z0), (b, 0, z1)], 0.013, 6)
            m.pipe(
                "emit_a~scanLines",
                [(0.051, 0, 0.615), (0.029, 0.013, 0.934), (0.054, 0, 1.248)],
                0.009,
                6,
            )
            m.turnv(v, (0, 0, 0), 0, i * tau / 4)
        for h, r in [(0.643, 0.152), (0.937, 0.111), (1.221, 0.154)]:
            m.ring((0, 0, h), r - 0.041, r, 0.035, "secondary", 10)
        f0 = len(p.slots)
        m.cyl("primary", (0, 0, 1.256), 0.061, 0.17, 2, 12)
        m.cyl("emit_a", (0, 0, 1.29), 0.034, 0.093, 2, 10)
        for i in range(2):
            v = len(p.verts)
            m.box("secondary", 0.21, 0, 1.272, 0.386, 0.113, 0.082, 0.037)
            m.pipe(
                "primary",
                [
                    (0.079, 0, 1.236),
                    (0.324, 0, 1.288),
                    (0.337, 0, 1.476),
                    (0.286, 0, 1.554),
                ],
                0.047,
                8,
            )
            m.cyl("metal", (0.312, 0, 1.47), 0.153, 0.07, 0, 10)
            m.cyl("accent", (0.231, 0, 1.47), 0.053, 0.064, 0, 10)
            m.cyl("emit_a", (0.199, 0, 1.47), 0.034, 0.042, 0, 10)
            m.pipe("emit_a~scanLines", [(0.193, 0, 1.47), (0.084, 0, 1.47)], 0.008, 6)
            m.box("metal", 0.32, 0, 1.321, 0.101, 0.124, 0.061, 0.015)
            m.turnv(v, (0, 0, 0), 0, i * pi)
        gem(p, 1.486, 0.115, 0.178, 6)
        for k in range(3):
            m.sector(
                "primary",
                (0, 0, 1.394),
                0.144,
                0.173,
                0.034,
                120 * k + 8,
                120 * k + 104,
                6,
                0.006,
            )
            m.sector(
                "accent",
                (0, 0, 1.394),
                0.155,
                0.184,
                0.047,
                120 * k + 52,
                120 * k + 67,
                2,
                0.009,
            )

        p.slots[f0:] = [k if "~" in k else k + "~scanHead" for k in p.slots[f0:]]
