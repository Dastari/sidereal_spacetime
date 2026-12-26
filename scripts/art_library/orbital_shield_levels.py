"""Shield generators and hull emitters, technologies 2 to 5.

The generator faces -Y. A bank below feeds a suspended field between two
poles. A rear duct carries the output to the hull. The first models remain
in orbital_power and orbital_sensors.
"""

from itertools import pairwise
from math import cos, pi, sin, tau

from mathutils import Matrix, Vector
from orbital_lift import _sweep
from orbital_machine import Machine
from orbital_reactor import solids

KINDS = ("shield-generator", "shield-emitter")


class Shield(Machine):
    """Short circular sections and flat ends leave room in the small model for working parts."""

    def __init__(s, name, far=False):
        super().__init__(name)
        s.far = far

    def lathe(s, slot, c, prof, sides=20, axis=2, phase=0.5):
        super().lathe(slot, c, prof, min(sides, 8 if s.far else 10), axis, phase)

    def foot(s, w, d, c):
        s.slab("trim", 0, 0, 0.05, w, d, 0.10, c)
        s.slab("secondary", 0, 0, 0.14, w - 0.1, d - 0.1, 0.08, c * 0.8)

    def sector(s, slot, c, r0, r1, h, a0, a1, n=4, b=0):
        _sweep(
            s.p,
            c,
            [
                (r0, -h / 2, slot),
                (r1, -h / 2, slot),
                (r1, h / 2, slot),
                (r0, h / 2, slot),
            ],
            max(1, round((a1 - a0) / (29 if s.far else 23))),
            angle=a0 * pi / 180,
            span=(a1 - a0) * pi / 180,
        )

    def cyl(s, slot, c, l, r, axis=2, sides=12, b=0):
        if slot == "primary" and l > 0.06:
            s.lathe(
                slot, c, [(-l * 0.5, r), (l * 0.34, r), (l * 0.5, r * 0.92)], 12, axis
            )
        else:
            s.rod(slot, c, l, r, axis, 10 if r > 0.1 else 6)

    def boxb(s, slot, x, y, z, w, d, h, c=0.03):
        s.p.panel(
            slot,
            x - w / 2,
            z - h / 2,
            w,
            h,
            y + d / 2,
            y - d / 2,
            c if min(w, h) > 0.14 else 0,
            0,
        )

    def box(s, slot, x, y, z, w, d, h, c=0.03):
        s.p.panel(
            slot,
            x - w / 2,
            z - h / 2,
            w,
            h,
            y - d / 2,
            y + d / 2,
            c if min(w, h) > 0.14 else 0,
            0,
        )

    def slab(s, slot, x, y, z, w, d, h, c=0.05, lip=0.014):
        s.p.panel(
            slot,
            x - w / 2,
            y - d / 2,
            w,
            d,
            z - h / 2,
            z + h / 2,
            c if h > 0.05 else 0,
            0,
            top=True,
        )

    def turnv(s, v0, c, rx=0, rz=0):
        R = Matrix.Rotation(rz, 3, "Z") @ Matrix.Rotation(rx, 3, "X")
        c = Vector(c)
        for i in range(v0, len(s.p.verts)):
            s.p.verts[i] = tuple(R @ (Vector(s.p.verts[i]) - c) + c)

    def ball(s, slot, c, r, sides=12, n=5, a0=-90, a1=90):
        s.lathe(
            slot,
            c,
            [
                (r * sin(a), max(r * cos(a), 0.004))
                for a in ((a0 + (a1 - a0) * i / n) * pi / 180 for i in range(n + 1))
            ],
            sides,
        )

    def can(s, x, y, z, r, h, cap="orange"):
        """One capacitor: can and terminal cap."""
        s.rod("secondary", (x, y, z + h / 2), h, r, 2, 5)

        s.rod(cap, (x, y, z + h + 0.012), 0.03, r * 0.82, 2, 5)

    def duct(s, y, top, w, d, joints=(0.35, 0.8)):
        """The way out of the field: a square duct from the head down into the deck."""
        s.boxb("blue", 0, y, (top + 0.12) / 2, w, d, top - 0.12, 0.02)
        for t in joints:
            s.boxb("metal", 0, y, t, w + 0.05, d + 0.04, 0.035, 0.008)
        s.boxb("trim", 0, y, 0.19, w + 0.07, d + 0.05, 0.12, 0.02)

    def gauge(s, y, z, w, h, d=0.09):
        """In front: a column of five lamps that climb with the field."""
        s.boxb("primary", 0, y, z, w, d, h, 0.03)
        s.boxb("trim", 0, y - d / 2 - 0.004, z + 0.015, w - 0.05, 0.02, h - 0.09, 0.014)
        k = (h - 0.13) / 5
        for i in range(5):
            s.boxb(
                "emit_a~gauge" + str(i),
                0,
                y - d / 2 - 0.016,
                z - h / 2 + 0.075 + k * (i + 0.5),
                (w - 0.10) * (0.62 + 0.095 * i),
                0.012,
                k * 0.62,
                0,
            )

    def ring(s, c, r0, r1, h, slot="metal", magnets=0, sides=12):
        """Inlaid pole faces mark the direction of rotation even at idle."""
        sides = min(sides, 10 if s.far else 14)
        _sweep(
            s.p,
            c,
            [
                (r0, -h / 2, slot),
                (r1, -h / 2, slot),
                (r1, h / 2, slot),
                (r0, h / 2, "trim"),
            ],
            sides,
        )
        if magnets:
            for i in range(0, sides, 2):
                s.p.slots[-4 * sides + 4 * i + 1] = "orange"
            return


def two(m):
    m.foot(0.74, 0.74, 0.06)
    c = 0.90
    for i in range(5):  # Separate terminals feed the five windings.
        a = tau * i / 5
        x, y = 0.262 * cos(a), 0.262 * sin(a)
        m.can(x, y, 0.18, 0.078, 0.34)
        # Cast elbow and winding feed.
        _sweep(
            m.p,
            (0, 0, 0),
            [
                (0.13, 0.609, "orange"),
                (0.246, 0.609, "orange"),
                (0.246, 0.54, "orange"),
                (0.278, 0.54, "orange"),
                (0.278, 0.641, "orange"),
                (0.13, 0.641, "orange"),
            ],
            1,
            angle=a - 0.065,
            span=0.13,
        )
    m.cyl("metal", (0, 0, 0.43), 0.5, 0.13, 2, 16)
    m.cyl("blue", (0, 0, 0.655), 0.07, 0.20, 2, 12, 0.016)
    m.cyl("emit_a", (0, 0, c), 0.46, 0.105, 2, 12, 0)  # the field, in five windings
    for i in range(5):
        m.rod("trim", (0, 0, 0.735 + 0.0825 * i), 0.036, 0.142, 2, 6)
    f = len(m.p.slots)
    m.ring((0, 0, c), 0.222, 0.262, 0.10, "metal", 8)
    for i in range(4):
        a = 90 * i + 45
        m.sector("metal", (0, 0, c), 0.15, 0.225, 0.03, a - 6, a + 6, 1, 0.004)
    m.p.joint(f, "field")
    for a in (90, 210, 330):  # the three jaws of today, shorter: they hold the head
        shell = len(m.p.slots)
        for slot, z, h in (
            ("primary", 0.775, 0.15),
            ("blue", 0.905, 0.10),
            ("primary", 1.03, 0.14),
        ):
            m.sector(slot, (0, 0, z), 0.283, 0.335, h, a - 24, a + 24, 4, 0.010)
        m.sector("emit_a", (0, 0, 0.905), 0.33, 0.339, 0.07, a - 6, a + 6, 1, 0.002)
        if a == 330:
            m.p.joint(shell, "casing0")
        m.sector("metal", (0, 0, 0.69), 0.16, 0.335, 0.035, a - 20, a + 20, 3, 0.008)
        m.sector("metal", (0, 0, 1.115), 0.16, 0.335, 0.035, a - 20, a + 20, 3, 0.008)
    m.cyl("primary", (0, 0, 1.205), 0.13, 0.225, 2, 12, 0.03)
    m.cyl("metal", (0, 0, 1.285), 0.03, 0.17, 2, 12)
    m.cyl("emit_a", (0, 0, 1.302), 0.02, 0.11, 2, 12, 0)

    m.duct(0.315, 1.13, 0.17, 0.09)
    m.pipe(
        "blue",
        [(0, 0.315, 1.12), (0, 0.315, 1.215), (0, 0.15, 1.215)],
        0.062,
        5,
        0.06,
        1,
    )
    m.gauge(-0.325, 0.33, 0.22, 0.34)


def three(m):
    m.foot(0.70, 0.70, 0.06)
    c = 0.90
    m.slab("primary", 0, 0, 0.215, 0.60, 0.60, 0.09, 0.10, 0.02)
    for a in (210, 330, 90):
        m.can(0.185 * cos(a * pi / 180), 0.185 * sin(a * pi / 180), 0.24, 0.118, 0.30)
    m.sector("orange", (0, 0, 0.578), 0.13, 0.20, 0.02, 85, 335, 14, 0.004)
    m.cyl("metal", (0, 0, 0.60), 0.05, 0.21, 2, 14)
    m.cyl("primary", (0, 0, 0.655), 0.08, 0.25, 2, 14, 0.03)
    m.cyl("emit_a", (0, 0, c), 0.42, 0.085, 2, 12, 0.02)
    for s in (-1, 1):
        m.lathe(
            "trim",
            (0, 0, c),
            sorted([(s * 0.15, 0.088), (s * 0.17, 0.12), (s * 0.215, 0.17)]),
            20,
        )
    f = len(m.p.slots)  # two rings, tilted against each other
    v = len(m.p.verts)
    m.ring((0, 0, c), 0.185, 0.222, 0.055, "metal", 6)
    m.turnv(v, (0, 0, c), 0.42)
    m.p.joint(f, "returnRing")
    f = len(m.p.slots)
    v = len(m.p.verts)
    m.ring((0, 0, c), 0.142, 0.170, 0.045, "orange")
    m.turnv(v, (0, 0, c), -0.55)
    m.p.joint(f, "field")
    for s in (-1, 1):  # one cast yoke instead of posts
        shell = len(m.p.slots)
        m.box("secondary", s * 0.285, 0.02, 0.90, 0.07, 0.20, 0.56, 0.03)
        m.box("secondary", s * 0.23, 0.02, 0.655, 0.16, 0.22, 0.09, 0.025)
        m.box("secondary", s * 0.23, 0.02, 1.155, 0.16, 0.22, 0.09, 0.025)
        if s == 1:
            m.p.joint(shell, "casing0")
        for t in (0.75, 1.05):
            m.rod("metal", (s * 0.323, 0.02, t), 0.02, 0.022, 0, 6)
    m.cyl("primary", (0, 0, 1.195), 0.13, 0.215, 2, 14, 0.035)
    m.cyl("metal", (0, 0, 1.27), 0.03, 0.14, 2, 14)
    m.cyl("emit_a", (0, 0, 1.285), 0.02, 0.09, 2, 12, 0)
    m.duct(0.295, 1.20, 0.20, 0.08, (0.45, 0.95))
    m.box("blue", 0, 0.20, 1.19, 0.18, 0.18, 0.07, 0.015)
    m.gauge(-0.31, 0.36, 0.20, 0.32, 0.08)


def four(m):
    m.foot(0.66, 0.66, 0.06)
    c = 0.89
    m.box(
        "primary", 0, 0, 0.385, 0.24, 0.50, 0.41, 0.03
    )  # the store: two packs of plates in one block
    for s in (-1, 1):
        for i in range(7):
            m.slab(
                "secondary" if i in (0, 6) else "metal",
                s * 0.205,
                0,
                0.2 + i * 0.061,
                0.17,
                0.46,
                0.035,
                0,
            )
    for s in (-1, 1):
        m.boxb("orange", s * 0.205, -0.236, 0.385, 0.03, 0.012, 0.33, 0)
    m.slab("primary", 0, 0, 0.615, 0.56, 0.50, 0.06, 0.10, 0.02)
    for s in (-1, 1):  # a ball in two milled shells
        m.lathe(
            "primary",
            (0, 0, c),
            sorted(
                [
                    (s * 0.088, 0.198),
                    (s * 0.088, 0.236),
                    (s * 0.13, 0.236),
                    (s * 0.215, 0.175),
                    (s * 0.255, 0.175),
                ]
            ),
            24,
        )
        m.cyl("trim", (0, 0, c + s * 0.083), 0.012, 0.225, 2, 14, 0)
        for i in range(0 if m.far else 6):
            a = 60 * i
            m.sector(
                "trim",
                (0, 0, c + s * 0.11),
                0.225,
                0.240,
                0.03,
                a - 14,
                a + 14,
                2,
                0.002,
            )
    m.ball("emit_a~orb", (0, 0, c), 0.186, 10, 4)
    f = len(m.p.slots)
    m.ring((0, 0, c), 0.215, 0.268, 0.06, "metal", 10)
    m.p.joint(f, "field")
    for a in (30, 150):
        shell = len(m.p.slots)
        m.sector("primary", (0, 0, c), 0.275, 0.325, 0.60, a - 11, a + 11, 2, 0.012)
        m.sector("metal", (0, 0, c), 0.32, 0.33, 0.44, a - 3, a + 3, 1, 0.002)
        if a == 30:
            m.p.joint(shell, "casing0")
        for t in (-0.28, 0.28):
            m.sector(
                "primary", (0, 0, c + t), 0.15, 0.30, 0.05, a - 11, a + 11, 2, 0.008
            )
    m.cyl("primary", (0, 0, 1.175), 0.07, 0.20, 2, 14, 0.02)
    m.cyl("metal", (0, 0, 1.215), 0.03, 0.13, 2, 14)
    m.cyl("emit_a", (0, 0, 1.23), 0.02, 0.08, 2, 12, 0)
    m.duct(0.285, 1.20, 0.19, 0.07, (0.62,))
    m.box("blue", 0, 0.18, 1.165, 0.17, 0.19, 0.05, 0.012)
    m.gauge(-0.29, 0.38, 0.17, 0.32, 0.07)


def five(m):
    m.foot(0.62, 0.62, 0.06)
    c = 0.90
    m.cyl("secondary", (0, 0, 0.21), 0.06, 0.27, 2, 16, 0.01)
    m.fins(0.375, 0.14, 0.275, 0.27, 12 if m.far else 16)
    m.cyl(
        "orange", (0, 0, 0.375), 0.25, 0.145, 2, 14, 0
    )  # the store is the foot of the lower pole
    m.cyl("primary", (0, 0, 0.535), 0.05, 0.28, 2, 16, 0.016)
    m.lathe(
        "primary",
        (0, 0, 0.56),
        [(0, 0.26), (0.03, 0.25), (0.12, 0.13), (0.15, 0.115)],
        16,
    )
    m.lathe("metal", (0, 0, 0.71), [(0, 0.115), (0.015, 0.115), (0.03, 0.075)], 16)
    m.lathe("metal", (0, 0, 1.06), [(0, 0.075), (0.015, 0.115), (0.03, 0.115)], 16)
    m.lathe(
        "primary",
        (0, 0, 1.09),
        [(0, 0.115), (0.03, 0.13), (0.10, 0.23), (0.15, 0.23), (0.17, 0.21)],
        16,
    )
    m.ball("emit_a~orb", (0, 0, c), 0.125, 10, 4)  # held free: nothing touches it
    f = len(m.p.slots)
    v = len(m.p.verts)
    m.ring((0, 0, c), 0.205, 0.235, 0.035, "metal", 12, 24)
    m.turnv(v, (0, 0, c), 0.20)
    m.p.joint(f, "field")
    # The second bearing and moving iris expose the poles and their winding.
    f = len(m.p.slots)
    v = len(m.p.verts)
    m.ring((0, 0, c), 0.16, 0.177, 0.024, "blue", 6)
    m.turnv(v, (0, 0, c), -0.35)
    m.p.joint(f, "returnRing")
    f = len(m.p.slots)
    for i in range(8):
        a = tau * i / 8
        _sweep(
            m.p,
            (0, 0, 1.252),
            [
                (0.104, 0, "trim"),
                (0.218, -0.013, "blue"),
                (0.218, 0.014, "primary"),
                (0.147, 0.032, "metal"),
                (0.11, 0.026, "emit_a"),
            ],
            1,
            angle=a,
            span=0.66,
        )
    m.p.joint(f, "iris")
    f = len(m.p.slots)
    m.boxb("primary", 0.156, -0.202, 0.37, 0.126, 0.054, 0.204, 0.018)
    m.boxb("emit_a", 0.156, -0.23, 0.41, 0.085, 0.01, 0.017, 0)
    m.p.joint(f, "casing0")
    m.cyl("metal", (0, 0, 1.262), 0.012, 0.15, 2, 14, 0)
    m.cyl("emit_a", (0, 0, 1.27), 0.014, 0.10, 2, 14, 0)
    m.boxb("primary", 0, 0.285, 0.72, 0.20, 0.09, 1.16, 0.025)
    m.boxb(
        "blue", 0, 0.332, 0.72, 0.12, 0.012, 0.98, 0
    )  # one arm: post and duct in one
    m.box("primary", 0, 0.19, 1.19, 0.18, 0.19, 0.11, 0.025)
    m.box("primary", 0, 0.21, 0.50, 0.18, 0.14, 0.11, 0.025)
    m.gauge(-0.27, 0.33, 0.15, 0.28, 0.06)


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
            # Adjacent triangles carry different values of a single faction light.
            tones = ("emit_a~field", "emit_a@low~field", "emit_a@dim~field")
            tone = (i + 2 * k) % 3
            p.slots.extend((tones[tone], tones[(tone + 1 + k % 2) % 3]))
    p.faces.extend(
        [list(range(base, base + n))[::-1], list(range(base + n * 4, base + n * 5))]
    )
    p.slots.extend(["emit_a@dim~field", "emit_a~field"])


def plate(m, t, far):
    p = m.p
    # Retain the eight-sided lamp plinth at every grade. The inner shoulders
    # share a turned section so there are no overlapping plate bottoms.
    m.slab("trim", 0, 0, 0.078, 0.971, 0.971, 0.156, 0.186)
    _sweep(
        m.p,
        (0, 0, 0),
        [
            (0.1, 0.146, "dark"),
            (0.427, 0.146, "secondary"),
            (0.391, 0.23, "metal"),
            (0.333, 0.251, "emit_a"),
            (0.333, 0.273, "dark"),
            (0.31, 0.278, "secondary"),
            (0.31, 0.321, "dark"),
            (0.10, 0.321, "trim"),
        ],
        8,
    )
    for i in range(4):
        v = len(m.p.verts)
        if not far:
            m.box("dark", 0, 0.471, 0.088, 0.345, 0.037, 0.071, 0)
        m.box("emit_b" if i % 2 else "emit_a", 0, 0.487, 0.088, 0.239, 0.013, 0.033, 0)
        if not far:
            m.slab("primary", 0, 0.402, 0.164, 0.268, 0.111, 0.048, 0)
        m.turnv(v, (0, 0, 0), 0, i * pi / 2)
    f = [0, 1, 0.95, 0.91, 0.87, 0.828][t]
    p.verts[:] = [(x * f, y * f, z) for x, y, z in p.verts]


def emitter(m, t, far):
    p = m.p
    plate(m, t, far)
    z = [0, 0, 0.959, 0.885, 0.844, 0.824][t]
    low = [0, 0, 0.733, 0.659, 0.614, 0.508][t]
    # Continuous pedestal. Each horizontal step carries its own paint.
    _sweep(
        p,
        (0, 0, 0),
        [
            (0.069, 0.301, "secondary"),
            (0.239, 0.301, "secondary"),
            (0.277, 0.345, "secondary"),
            (0.176, low - 0.093, "accent"),
            (0.202, low - 0.084, "accent"),
            (0.202, low - 0.037, "metal"),
            (0.177, low - 0.019, "primary"),
            (0.152, low + 0.014, "primary"),
            (0.087, low + 0.014, "emit_a"),
            (0.069, low + 0.012, "dark"),
        ],
        6 if far else 10,
    )
    gem(p, z, 0.18 if t < 4 else 0.159, 0.249 if t < 4 else 0.235, 5 if far else 8)
    n = 4 if t == 3 else 3
    for j in range(n):
        v = len(p.verts)
        shell = len(p.slots)
        if t == 2:
            m.box("trim", 0.263, 0, 0.516, 0.13, 0.15, 0.48, 0.029)
            m.box("primary", 0.327, 0, 0.873, 0.155, 0.192, 0.45, 0.031)
            m.box("accent", 0.322, 0, 1.065, 0.184, 0.22, 0.102, 0.02)
            m.box("emit_a", 0.322, 0, 1.133, 0.119, 0.139, 0.045, 0.012)
            if far:
                m.box("metal", 0.399, 0, 0.62, 0.055, 0.055, 0.42, 0)
                m.box("metal", 0.331, 0, 0.41, 0.185, 0.055, 0.055, 0)
            else:
                m.pipe(
                    "metal",
                    [
                        (0.186, 0, 0.327),
                        (0.399, 0, 0.41),
                        (0.399, 0, 0.81),
                        (0.363, 0, 0.899),
                    ],
                    0.028,
                    5,
                    0.02,
                    1,
                )
                m.box("secondary", 0.399, 0, 0.814, 0.045, 0.113, 0.102, 0.014)
        if t == 3:
            _sweep(
                p,
                (0, 0, 0),
                [
                    (0.18, 0.31, "secondary"),
                    (0.305, 0.34, "metal"),
                    (0.369, 0.56, "primary"),
                    (0.37, 0.958, "accent"),
                    (0.295, 1.005, "primary"),
                    (0.264, 0.938, "secondary"),
                    (0.24, 0.61, "trim"),
                ],
                3,
                angle=-0.322,
                span=0.644,
            )
            m.sector("primary", (0, 0, 0.938), 0.243, 0.39, 0.162, -20, 20, 5, 0.019)
            m.sector("accent", (0, 0, 1.029), 0.237, 0.396, 0.063, -21, 21, 5, 0.013)
            m.sector("emit_a", (0, 0, 1.069), 0.265, 0.355, 0.019, -15, 15, 4, 0.004)
            for e in () if far else (-1, 1):
                m.pipe(
                    "metal",
                    [
                        (0.243, 0.067 * e, 0.36),
                        (0.37, 0.072 * e, 0.56),
                        (0.37, 0.072 * e, 0.824),
                        (0.331, 0.072 * e, 0.891),
                    ],
                    0.018,
                    4,
                    0.022,
                    1,
                )
        if t >= 4:
            # Pins share the axis of each radial leaf. Its root wraps the pin.
            m.rod("metal", (0.232, 0, 0.385), 0.213, 0.071, 1, 6)
            if not far:
                m.rod("secondary", (0.232, 0, 0.385), 0.241, 0.039, 1, 6)
            i = len(p.slots)
            if t == 4:
                _sweep(
                    p,
                    (0, 0, 0),
                    [
                        (0.192, 0.352, "secondary"),
                        (0.258, 0.333, "metal"),
                        (0.363, 0.56, "primary"),
                        (0.395, 0.788, "primary"),
                        (0.372, 0.963, "accent"),
                        (0.356, 1.019, "accent"),
                        (0.281, 1.019, "primary"),
                        (0.32, 0.775, "secondary"),
                        (0.309, 0.584, "trim"),
                    ],
                    2 if far else 4,
                    angle=-0.278,
                    span=0.556,
                )
                m.sector("emit_a", (0, 0, 1.024), 0.292, 0.339, 0.019, -11, 11)
                if not far:
                    # Inset bus follows the surface from the hinge to the head.
                    _sweep(
                        p,
                        (0, 0, 0),
                        [
                            (0.237, 0.364, "metal"),
                            (0.26, 0.364, "metal"),
                            (0.369, 0.561, "metal"),
                            (0.401, 0.788, "metal"),
                            (0.374, 0.954, "accent"),
                            (0.351, 0.954, "secondary"),
                            (0.379, 0.789, "secondary"),
                            (0.347, 0.56, "secondary"),
                        ],
                        1,
                        angle=-0.056,
                        span=0.112,
                    )
            else:
                # Twin bent vanes are each one closed shell. Adjacent plates
                # share a rim rather than relying on a pipe to bridge a gap.
                for e in (-1, 1):
                    a = e * 0.149
                    _sweep(
                        p,
                        (0, 0, 0),
                        [
                            (0.191, 0.369, "secondary"),
                            (0.263, 0.369, "primary"),
                            (0.329, 0.559, "metal"),
                            (0.334, 0.584, "primary"),
                            (0.384, 0.746, "metal"),
                            (0.389, 0.775, "primary"),
                            (0.412, 0.913, "accent"),
                            (0.406, 0.958, "accent"),
                            (0.342, 0.958, "secondary"),
                            (0.315, 0.767, "secondary"),
                            (0.263, 0.572, "secondary"),
                        ],
                        1,
                        angle=a - 0.123,
                        span=0.246,
                    )
                    m.sector(
                        "emit_a",
                        (0, 0, 0.963),
                        0.351,
                        0.394,
                        0.018,
                        e * 8.5 - 4.7,
                        e * 8.5 + 4.7,
                    )
                if not far:
                    _sweep(
                        p,
                        (0, 0, 0),
                        [
                            (0.21, 0.392, "metal"),
                            (0.237, 0.392, "emit_a"),
                            (0.307, 0.573, "emit_a"),
                            (0.359, 0.768, "emit_a"),
                            (0.385, 0.921, "trim"),
                            (0.363, 0.921, "dark"),
                            (0.337, 0.768, "dark"),
                            (0.285, 0.573, "dark"),
                        ],
                        1,
                        angle=-0.028,
                        span=0.056,
                    )
            p.joint(i, "petal" + str(j))
        if j == 0 and t < 4:
            p.joint(shell, "casing0")
        m.turnv(v, (0, 0, 0), 0, tau * j / n + pi / 2 + (pi / 4 if t == 3 else 0))
    if t == 5:
        for k, (rr, h, tilt) in enumerate(
            [(0.234, 0.796, 0.239), (0.184, 0.908, -0.372)]
        ):
            v = len(p.verts)
            u = len(p.slots)
            # One unbroken annulus. Contrast changes on the same indexed
            # seam show its rotation without slots or overlapping strips.
            sides = 12 if far else 20
            _sweep(
                p,
                (0, 0, h),
                [
                    (rr - 0.016, -0.016, "metal"),
                    (rr + 0.015, -0.016, "emit_a"),
                    (rr + 0.015, 0.016, "primary" if not k else "metal"),
                    (rr - 0.016, 0.016, "trim"),
                ],
                sides,
            )
            for q in range(0, sides, 4):
                p.slots[u + 4 * q + 2] = "accent"
                p.slots[u + 4 * q + 1] = "accent"
            m.turnv(v, (0, 0, h), tilt)
            p.joint(u, "returnRing" if k else "iris")
        for j in range(2 if far else 4):
            a = tau * j / (2 if far else 4)
            # A narrow bent strip follows the magnetic field.
            _sweep(
                p,
                (0, 0, 0),
                [
                    (0.057, 0.514, "emit_a~lines"),
                    (0.173, 0.574, "emit_a~lines"),
                    (0.212, 0.657, "emit_a~lines"),
                    (0.151, 0.765, "emit_a~lines"),
                    (0.135, 0.765, "emit_a~lines"),
                    (0.197, 0.657, "emit_a~lines"),
                    (0.158, 0.574, "emit_a~lines"),
                    (0.049, 0.521, "emit_a~lines"),
                ],
                1,
                angle=a - 0.036,
                span=0.072,
            )
    return p


def far_level(Block, spec, technology):
    return level(Block, spec, technology, far=True)


def level(Block, spec, technology, far=False):
    """Size the whole assembly in the same socket as the plain machine."""
    Shield.block = Block
    size = spec["mount"]["cells"][0]
    if spec["kind"] == "shield-emitter":
        part = emitter(Shield("shield"), technology, far)
        xy = height = size
    else:
        m = Shield("shield", far)
        {2: two, 3: three, 4: four, 5: five}[technology](m)
        part = m.p
        # The bigger cases have auxiliary stores feeding the same pole gap.
        if size > 1:
            for x in (-0.275, 0.275):
                for y in (0.25, -0.25) if size == 3 else (0.25,):
                    m.can(x, y, 0.147, 0.052, 0.204)
        xy = [0, 0.95, 2.2, 3.5][size]
        height = [0, 1, 1.35, 1.68][size]
    part.verts = [(x * xy, y * xy, z * height) for x, y, z in part.verts]
    for body in solids(part):
        v = 0
        for n in body:
            f = [Vector(part.verts[i]) for i in part.faces[n]]
            for a, b in pairwise(f[1:]):
                v += f[0].dot(a.cross(b))
        if v < 0:
            for n in body:
                part.faces[n] = part.faces[n][::-1]
    return part
