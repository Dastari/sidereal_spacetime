"""External Orbital study equipment. One joined Blender mesh per catalogue id.

Model each top socket at one cell and scale the assembly once, including its
plinth. The arm uses the same seat rotated onto the aft face at export.
"""

from math import cos, sin, tau

from orbital_lift import _plate, _sweep


class _Mount:
    def __init__(self, part, size):
        self.part = part
        self.size = size

    def plate(self, slot, x, y, bottom, w, d, top, cut=0):
        _plate(self.part, slot, x, y, bottom, w, d, top, cut)

    def face(self, slot, x, z, back, w, h, front, cut=0):
        self.part.panel(slot, x - w / 2, z - h / 2, w, h, back, front, cut, cut * 0.31)

    def turn(self, start, angle, axis=2, pivot=(0, 0, 0)):
        """Pose the preceding subassembly about its axle, preserving face winding."""
        u, v = (axis + 1) % 3, (axis + 2) % 3
        c, s = cos(angle), sin(angle)
        for i in range(start, len(self.part.verts)):
            point = list(self.part.verts[i])
            x, y = point[u] - pivot[u], point[v] - pivot[v]
            point[u], point[v] = pivot[u] + x * c - y * s, pivot[v] + x * s + y * c
            self.part.verts[i] = tuple(point)

    def base(self):
        p = self.plate
        p("dark", 0, 0, 0, 0.935, 0.935, 0.064, 0.173)
        p("trim", 0, 0, 0.049, 0.971, 0.971, 0.153, 0.186)
        p("secondary", 0, 0, 0.135, 0.809, 0.809, 0.235, 0.225)
        p("metal", 0, 0, 0.214, 0.68, 0.68, 0.258, 0.206)
        p("dark", 0, 0, 0.247, 0.639, 0.639, 0.321, 0.199)
        _sweep(
            self.part,
            (0, 0, 0),
            [
                (0.241, 0.27, "dark"),
                (0.326, 0.27, "emit_a"),
                (0.326, 0.297, "metal"),
                (0.241, 0.297, "dark"),
            ],
            12,
        )
        for i in range(4):
            b = len(self.part.verts)
            self.face("dark", 0, 0.099, 0.475, 0.33, 0.059, 0.492, 0.011)
            self.face(
                "emit_a" if i % 2 else "emit_b", 0, 0.099, 0.487, 0.239, 0.033, 0.497
            )
            p("primary", 0, 0.392, 0.13, 0.292, 0.128, 0.186, 0.024)
            for x in (-0.091, 0.091):
                p("metal", x, 0.409, 0.177, 0.037, 0.034, 0.194)
            self.turn(b, i * tau / 4)

    def gimbal(self, z, span=0.199, y=0):
        p = self.plate
        p("trim", 0, y, 0.306, 2 * span + 0.125, 0.352, 0.433, 0.053)
        for side in (-1, 1):
            x = side * span
            self.face(
                "primary",
                x,
                (z + 0.331) / 2,
                y - 0.123,
                0.144,
                z - 0.166,
                y + 0.123,
                0.046,
            )
            self.face("accent", x, z - 0.08, y - 0.138, 0.111, 0.073, y + 0.137, 0.009)
            start = len(self.part.verts)
            self.face(
                "secondary", 0, z, -span - 0.069, 0.235, 0.235, -span - 0.113, 0.079
            )
            self.face("metal", 0, z, -span - 0.107, 0.151, 0.151, -span - 0.139, 0.05)
            self.face("emit_b", 0, z, -span - 0.135, 0.067, 0.067, -span - 0.145, 0.021)
            self.turn(start, side * tau / 4)
            for j in range(start, len(self.part.verts)):
                a, b, c = self.part.verts[j]
                self.part.verts[j] = (a, b + y, c)

    def dish(self):
        # Deeper, wider split reflectors with stepped focal cages at the larger sizes.
        p = self.plate
        pivot = (0, -0.115, (0.941, 0.927, 0.886)[self.size - 1])
        z = pivot[2]
        self.gimbal(z, 0.148, pivot[1])
        p("secondary", 0, pivot[1], z - 0.144, 0.228, 0.258, z + 0.149, 0.073)
        for side in (-1, 1):
            # Yoke face cabling sits below the tilt bearing.
            self.face("trim", side * 0.148, 0.517, -0.224, 0.095, 0.184, -0.249, 0.015)
            self.face("metal", side * 0.148, 0.518, -0.243, 0.04, 0.113, -0.256)
        self.face("dark", 0, 0.364, 0.054, 0.231, 0.08, 0.083, 0.018)
        self.face("emit_b", 0, 0.365, 0.076, 0.144, 0.031, 0.097)
        start = len(self.part.verts)
        blades = 6 + self.size * 2
        r = (0.35, 0.415, 0.474)[self.size - 1]
        for i in range(blades):
            a = tau * i / blades
            _sweep(
                self.part,
                pivot,
                [
                    (0.064, 0.066, "trim"),
                    (r * 0.7, 0.123, "primary" if i % 2 else "trim"),
                    (r * 0.899, 0.201, "emit_a"),
                    (r, 0.248, "accent" if i % 4 == 0 else "primary"),
                    (r, 0.297, "metal"),
                    (r * 0.94, 0.292, "primary"),
                    (r * 0.62, 0.176, "primary"),
                    (0.064, 0.134, "dark"),
                ],
                2,
                angle=a - 3.06 / blades,
                span=6.12 / blades,
            )
        # Reinforcement hoop and aperture registration tabs.
        _sweep(
            self.part,
            pivot,
            [
                (r * 0.64, 0.154, "metal"),
                (r * 0.684, 0.183, "blue"),
                (r * 0.684, 0.205, "trim"),
                (r * 0.64, 0.194, "dark"),
            ],
            blades * 2,
        )
        for i in range(4):
            _sweep(
                self.part,
                pivot,
                [
                    (r * 0.795, 0.22, "dark"),
                    (r * 0.979, 0.271, "trim"),
                    (r * 0.979, 0.302, "accent"),
                    (r * 0.795, 0.253, "trim"),
                ],
                1,
                angle=i * tau / 4 - 0.075,
                span=0.15,
            )
        p("trim", 0, pivot[1], z + 0.038, 0.201, 0.201, z + 0.172, 0.06)
        p("emit_a", 0, pivot[1], z + 0.165, 0.125, 0.125, z + 0.19, 0.043)
        for i in range(self.size + 2):
            # Rake each strut from the hub to the feed horn.
            b = len(self.part.verts)
            p("metal", 0, pivot[1], z + 0.139, 0.018, 0.021, z + 0.397)
            for j in range(b, len(self.part.verts)):
                x, y, h = self.part.verts[j]
                self.part.verts[j] = (x + 0.048 + (z + 0.397 - h) * 0.459, y, h)
            self.turn(b, i * tau / (self.size + 2), pivot=pivot)
        p("accent", 0, pivot[1], z + 0.375, 0.144, 0.144, z + 0.454, 0.042)
        p("emit_a", 0, pivot[1], z + 0.442, 0.087, 0.087, z + 0.48, 0.021)
        self.turn(start, (-1.17, -0.91, -0.735)[self.size - 1], 0, pivot)

    def radar(self):
        p = self.plate
        p("secondary", 0, 0, 0.298, 0.375, 0.358, 0.529, 0.077)
        p("metal", 0, 0, 0.474, 0.199, 0.192, 0.737, 0.049)
        p("accent", 0, 0, 0.369, 0.389, 0.387, 0.415, 0.072)
        if self.size == 3:
            # Three split fan panels, each toed out from a central rotary hub.
            p("trim", 0, 0, 0.503, 0.368, 0.368, 0.822, 0.103)
            p("accent", 0, 0, 0.798, 0.295, 0.295, 0.859, 0.079)
            p("emit_b", 0, 0, 0.849, 0.13, 0.13, 0.885, 0.041)
            for i in range(3):
                b = len(self.part.verts)
                p("metal", 0, 0.227, 0.512, 0.164, 0.317, 0.671, 0.026)
                f = len(self.part.verts)
                self.face("primary", 0, 0.606, 0.256, 0.511, 0.446, 0.384, 0.059)
                self.face("secondary", 0, 0.606, 0.372, 0.462, 0.392, 0.406, 0.04)
                for j in range(-2, 3):
                    self.face("trim", j * 0.082, 0.613, 0.401, 0.061, 0.348, 0.428)
                    for h in (0.526, 0.697):
                        self.face(
                            "emit_a" if j % 2 == 0 else "metal",
                            j * 0.082,
                            h,
                            0.423,
                            0.041,
                            0.115,
                            0.436,
                        )
                p("accent", 0, 0.317, 0.784, 0.321, 0.141, 0.849, 0.026)
                self.turn(f, 0.212, 0, (0, 0.343, 0.597))
                self.turn(b, i * tau / 3)
            return
        self.face("primary", 0, 0.681, -0.065, 0.957, 0.341, 0.065, 0.063)
        for sign in (-1, 1):
            self.face(
                "secondary", 0, 0.679, sign * 0.056, 0.844, 0.262, sign * 0.079, 0.038
            )
            for i in range(-4, 5):
                self.face(
                    "trim", i * 0.084, 0.683, sign * 0.073, 0.063, 0.211, sign * 0.094
                )
                self.face(
                    "emit_a" if i % 4 == 0 else "metal",
                    i * 0.084,
                    0.697,
                    sign * 0.089,
                    0.028,
                    0.126,
                    sign * 0.102,
                )
            x = sign * 0.387
            p("accent", x, 0, 0.817, 0.117, 0.116, 0.859, 0.019)
            p("emit_b", x, 0, 0.852, 0.06, 0.069, 0.875)

    def mast(self):
        p = self.plate
        p("primary", 0, 0, 0.312, 0.321, 0.331, 0.776, 0.059)
        p("trim", 0, 0, 0.74, 0.303, 0.319, 0.853, 0.056)
        p("metal", 0, 0, 0.819, 0.116, 0.129, 1.625, 0.041)
        start = len(self.part.slots)
        for i in range(self.size):
            z = 1.248 - i * 0.317
            b = len(self.part.verts)
            p("secondary", 0, 0, z - 0.08, 0.717, 0.128, z + 0.084, 0.033)
            for side in (-1, 1):
                x = side * 0.29
                p("primary", x, 0, z - 0.13, 0.18, 0.226, z + 0.147, 0.033)
                self.face("dark", x, z, 0.107, 0.139, 0.147, 0.149, 0.043)
                self.face("emit_a", x, z, 0.147, 0.094, 0.094, 0.169, 0.031)
                p("accent", x, 0, z + 0.133, 0.119, 0.167, z + 0.172, 0.022)
                p("metal", x, 0, z + 0.168, 0.033, 0.033, z + 0.348)
            self.turn(b, i * tau / 4)
        self.part.joint(start, "scan")
        p("secondary", 0, 0, 1.474, 0.198, 0.198, 1.625, 0.062)
        p("emit_b", 0, 0, 1.612, 0.125, 0.125, 1.659, 0.041)
        p("metal", 0, 0, 1.639, 0.043, 0.043, 1.784)
        self.face("accent", 0, 0.564, 0.151, 0.207, 0.236, 0.18, 0.031)
        self.face("secondary", 0, 0.559, 0.17, 0.155, 0.157, 0.195, 0.017)
        for i in (-1, 0, 1):
            self.face("metal", 0.044 * i, 0.562, 0.191, 0.023, 0.117, 0.202)
        self.face("dark", 0, 0.548, -0.153, 0.215, 0.224, -0.179, 0.023)
        for i in range(3):
            self.face(
                "emit_a" if i == 0 else "trim",
                0,
                0.49 + i * 0.058,
                -0.175,
                0.144,
                0.026,
                -0.191,
            )

    def beacon(self):
        p = self.plate
        p("secondary", 0, 0, 0.311, 0.444, 0.444, 0.595, 0.139)
        p("accent", 0, 0, 0.537, 0.493, 0.493, 0.673, 0.145)
        p("emit_b", 0, 0, 0.648, 0.278, 0.278, 1.427, 0.091)
        for i in range(4):
            b = len(self.part.verts)
            p("primary", 0.206, 0, 0.554, 0.099, 0.119, 1.516, 0.027)
            p("trim", 0.257, 0, 0.692, 0.064, 0.083, 1.297)
            if self.size == 2:
                p("secondary", 0.264, 0, 0.686, 0.255, 0.126, 0.747, 0.029)
                p("secondary", 0.264, 0, 1.239, 0.255, 0.126, 1.313, 0.029)
                p("metal", 0.387, 0, 0.623, 0.038, 0.046, 1.516)
                p("emit_a", 0.387, 0, 1.474, 0.053, 0.054, 1.547)
            self.turn(b, i * tau / 4)
        for i in range(1 + self.size):
            z = 0.729 + i * 0.559 / self.size
            p("trim", 0, 0, z, 0.357, 0.357, z + 0.049, 0.12)
        p("secondary", 0, 0, 1.382, 0.529, 0.529, 1.523, 0.164)
        p("primary", 0, 0, 1.47, 0.459, 0.459, 1.577, 0.137)
        p("emit_b", 0, 0, 1.531, 0.212, 0.212, 1.63, 0.069)

    def shield(self):
        # An open crown with a faceted field crystal visible through each gap.
        p = self.plate
        p("secondary", 0, 0, 0.313, 0.414, 0.414, 0.671, 0.119)
        p("accent", 0, 0, 0.514, 0.535, 0.535, 0.639, 0.155)
        p("metal", 0, 0, 0.611, 0.582, 0.582, 0.713, 0.183)
        start = len(self.part.slots)
        p("blue", 0, 0, 0.687, 0.284, 0.284, 1.149, 0.093)
        _sweep(
            self.part,
            (0, 0, 0),
            [
                (0.061, 0.688, "blue"),
                (0.238, 0.92, "emit_a"),
                (0.238, 0.953, "blue"),
                (0.221, 0.988, "emit_a@low"),
                (0.238, 1.047, "blue"),
                (0.238, 1.087, "emit_a@low"),
                (0.058, 1.309, "blue"),
                (0.027, 1.309, "blue"),
            ],
            8,
        )
        self.part.joint(start, "field")
        p("metal", 0, 0, 1.214, 0.139, 0.139, 1.318, 0.048)
        for i in range(2 + self.size):
            b = len(self.part.verts)
            p("trim", 0.262, 0, 0.429, 0.186, 0.167, 0.819, 0.047)
            p("primary", 0.331, 0, 0.708, 0.142, 0.188, 1.139, 0.039)
            p("secondary", 0.33, 0, 1.097, 0.187, 0.219, 1.221, 0.042)
            p("emit_a", 0.334, 0, 1.199, 0.099, 0.125, 1.243, 0.026)
            p("emit_b", 0.404, 0, 0.849, 0.023, 0.047, 1.032)
            self.turn(b, i * tau / (2 + self.size))
        for i in range(self.size - 1):
            z = 0.641 + i * 0.209
            _sweep(
                self.part,
                (0, 0, z),
                [
                    (0.284, 0, "trim"),
                    (0.417, 0, "emit_a"),
                    (0.417, 0.048, "metal"),
                    (0.284, 0.048, "dark"),
                ],
                16,
            )

    def tractor(self):
        z = 0.84
        self.gimbal(z, 0.311, -0.148)
        f = self.face
        f("secondary", 0, z, -0.418, 0.517, 0.525, 0.039, 0.156)
        f("accent", 0, z, -0.445, 0.366, 0.387, -0.392, 0.12)
        f("dark", 0, z, -0.431, 0.27, 0.289, -0.464, 0.08)
        f("emit_a", 0, z, -0.461, 0.145, 0.156, -0.479, 0.042)
        f("blue", 0, z, 0.019, 0.415, 0.419, 0.107, 0.125)
        start = len(self.part.slots)
        f("emit_a@high", 0, z, 0.096, 0.293, 0.298, 0.159, 0.08)
        for i in range(self.size + 2):
            b = len(self.part.verts)
            f("trim", 0, z + 0.261, -0.039, 0.191, 0.181, 0.348, 0.056)
            f("primary", 0, z + 0.319, 0.064, 0.139, 0.102, 0.395, 0.025)
            f("emit_a", 0, z + 0.189, 0.016, 0.093, 0.061, 0.331)
            f("accent", 0, z + 0.284, 0.324, 0.173, 0.178, 0.43, 0.048)
            f("emit_a", 0, z + 0.293, 0.42, 0.076, 0.082, 0.443, 0.024)
            self.turn(b, i * tau / (self.size + 2), 1, (0, 0, z))
        for i in range(self.size - 1):
            _sweep(
                self.part,
                (0, 0.096 + 0.147 * i, z),
                [
                    (0.327, -0.028, "metal"),
                    (0.396, -0.028, "emit_a"),
                    (0.396, 0.028, "trim"),
                    (0.327, 0.028, "metal"),
                ],
                16,
                upright=True,
            )

        self.part.joint(start, "projector")

    def mining(self):
        # A compact forward-facing work lamp and slatted cooling jacket.
        p = self.plate
        f = self.face
        self.gimbal(0.638, 0.316, -0.091)
        f("trim", 0, 0.637, -0.451, 0.517, 0.429, 0.222, 0.099)
        f("primary", 0, 0.637, -0.43, 0.424, 0.333, -0.475, 0.077)
        f("dark", 0, 0.637, -0.469, 0.322, 0.207, -0.489, 0.057)
        for i in range(-2, 3):
            f(
                "emit_b" if i == 0 else "metal",
                0.055 * i,
                0.639,
                -0.479,
                0.033,
                0.126,
                -0.497,
            )
        p("hazard", 0, -0.077, 0.793, 0.395, 0.507, 0.884, 0.065)
        p("dark", 0, -0.092, 0.873, 0.284, 0.311, 0.896, 0.037)
        for i in range(4):
            p("trim", 0, -0.202 + i * 0.071, 0.888, 0.24, 0.036, 0.91)
        if self.size == 3:
            for side in (-1, 1):
                f("secondary", side * 0.324, 0.667, 0.019, 0.15, 0.208, 0.679, 0.042)
                f("hazard", side * 0.324, 0.664, 0.58, 0.169, 0.232, 0.703, 0.046)
                f("emit_a", side * 0.324, 0.664, 0.698, 0.093, 0.112, 0.716, 0.022)
        for x in ((-0.139, 0.139) if self.size == 2 else (0,)):
            d = (0.265, 0.189, 0.353)[self.size - 1]
            f("secondary", x, 0.638, 0.191, d, d, 0.845, d * 0.31)
            for i in range(4):
                y = 0.263 + i * 0.117
                f(
                    "metal" if i % 2 else "trim",
                    x,
                    0.638,
                    y,
                    d + 0.061,
                    d + 0.061,
                    y + 0.055,
                    d * 0.33,
                )
            f("hazard", x, 0.638, 0.748, d + 0.057, d + 0.057, 0.935, d * 0.31)
            f("dark", x, 0.638, 0.923, d, d, 0.957, d * 0.32)
            f("emit_b", x, 0.638, 0.949, d * 0.71, d * 0.71, 0.971, d * 0.21)
            f("emit_w@mid", x, 0.638, 0.964, d * 0.37, d * 0.37, 0.979, d * 0.12)

    def clamp(self):
        p = self.plate
        p("trim", 0, 0, 0.308, 0.599, 0.599, 0.482, 0.193)
        p("metal", 0, 0, 0.439, 0.52, 0.52, 0.594, 0.157)
        p("dark", 0, 0, 0.57, 0.463, 0.463, 0.635, 0.148)
        p("emit_a", 0, 0, 0.611, 0.281, 0.281, 0.653, 0.088)
        if self.size == 3:
            # Open capture collar on raked stanchions with four radial shoes.
            _sweep(
                self.part,
                (0, 0, 0),
                [
                    (0.285, 0.743, "metal"),
                    (0.452, 0.743, "secondary"),
                    (0.468, 0.811, "emit_a"),
                    (0.468, 0.868, "trim"),
                    (0.442, 0.956, "primary"),
                    (0.285, 0.956, "metal"),
                ],
                16,
            )
            for i in range(4):
                b = len(self.part.verts)
                p("trim", 0.258, 0, 0.326, 0.194, 0.247, 0.617, 0.051)
                a = len(self.part.verts)
                p("primary", 0.233, 0, 0.414, 0.138, 0.18, 0.872, 0.036)
                p("accent", 0.298, 0, 0.502, 0.035, 0.106, 0.681, 0.026)
                self.turn(a, 0.358, 1, (0.24, 0, 0.425))
                p("secondary", 0.373, 0, 0.832, 0.205, 0.204, 1.077, 0.039)
                first_slot = len(self.part.slots)
                p("hazard", 0.317, 0, 1.034, 0.321, 0.213, 1.17, 0.051)
                p("dark", 0.221, 0, 0.976, 0.143, 0.194, 1.05, 0.029)
                p("emit_b", 0.398, 0, 1.161, 0.061, 0.144, 1.186)
                for j in range(3):
                    p("trim", 0.218 + j * 0.052, 0, 1.158, 0.031, 0.155, 1.179)
                self.turn(b, (i + 0.5) * tau / 4)
                self.part.joint(first_slot, f"jaw{i}")
            return
        for i in range(2):
            b = len(self.part.verts)
            p("secondary", 0.286, 0, 0.314, 0.334, 0.304, 0.558, 0.049)
            p("primary", 0.347, 0, 0.51, 0.232, 0.241, 0.934, 0.047)
            p("dark", 0.458, 0, 0.537, 0.03, 0.177, 0.915)
            for j in range(4):
                p("metal", 0.476, 0, 0.584 + 0.077 * j, 0.022, 0.137, 0.623 + 0.077 * j)
            p("trim", 0.339, 0, 0.89, 0.274, 0.284, 1.073, 0.057)
            first_slot = len(self.part.slots)
            x = 0.273
            p("hazard", x, 0, 1.039, 0.917 - 2 * x, 0.254, 1.157, 0.049)
            p("dark", x - 0.06, 0, 0.997, 0.157, 0.237, 1.052, 0.019)
            p("emit_b", 0.364, 0, 1.152, 0.058, 0.158, 1.171)
            for j in range(3):
                p("trim", x - 0.105 + 0.051 * j, 0, 1.147, 0.027, 0.162, 1.169)
            self.turn(b, i * tau / 2)
            self.part.joint(first_slot, f"jaw{i}")

    def arm(self):
        p = self.plate
        f = self.face
        # Linkages in the XY plane of the mounted hull face; the heavy grab
        # has a forked upper arm and a three-finger grapple.
        wide = self.size == 3
        for x in ((-0.159, 0.159) if wide else (0,)):
            b = len(self.part.verts)
            p("hazard", x, 0, 0.313, 0.158 if wide else 0.269, 0.263, 0.959, 0.045)
            p("trim", x, 0, 0.371, 0.107 if wide else 0.209, 0.292, 0.856, 0.041)
            p("metal", x, 0, 0.451, 0.069 if wide else 0.123, 0.321, 0.813)
            self.turn(b, -0.39, 0, (0, 0, 0.319))
        p("secondary", 0, 0.179, 0.742, 0.478, 0.413, 1.044, 0.096)
        f("primary", 0, 0.898, 0.362, 0.23, 0.23, 0.408, 0.072)
        f("emit_b", 0, 0.898, 0.403, 0.126, 0.126, 0.417, 0.042)
        b = len(self.part.verts)
        p("hazard", 0, 0, 0.891, 0.268, 0.219, 1.413, 0.039)
        p("trim", 0, 0, 1.004, 0.294, 0.241, 1.116, 0.049)
        for x in (-0.119, 0.119):
            p("metal", x, 0, 1.036, 0.089, 0.118, 1.431, 0.026)
        self.turn(b, 0.435, 0, (0, 0, 1.349))
        p("secondary", 0, 0, 1.314, 0.455, 0.346, 1.459, 0.099)
        p("accent", 0, 0, 1.424, 0.397, 0.309, 1.512, 0.087)
        for i in range(self.size):
            b = len(self.part.verts)
            p("trim", 0.184, 0, 1.415, 0.128, 0.145, 1.676, 0.029)
            p("hazard", 0.176, 0, 1.601, 0.154, 0.161, 1.723, 0.042)
            p("metal", 0.126, 0, 1.694, 0.173, 0.141, 1.781, 0.034)
            self.turn(b, i * tau / self.size)
        # Outward normal is -Y. Keep the socket plane at Y=0 exactly.
        self.part.verts = [(x, -z, y) for x, y, z in self.part.verts]

    def bay(self):
        p = self.plate
        if self.size == 3:
            # Independent launch tubes sit on a narrow cross-beam, leaving a
            # visible trench and a clear handhold between the two hatches.
            p("secondary", 0, 0, 0.301, 0.834, 0.473, 0.479, 0.08)
            p("metal", 0, 0, 0.447, 0.124, 0.572, 0.527, 0.026)
            for side in (-1, 1):
                x = side * 0.266
                p("trim", x, 0, 0.266, 0.422, 0.947, 0.537, 0.079)
                p("primary", x, 0, 0.461, 0.439, 0.926, 0.587, 0.093)
                p("dark", x, 0, 0.561, 0.389, 0.806, 0.608, 0.117)
                for sign in (-1, 1):
                    y = sign * 0.192
                    p("secondary", x, y, 0.593, 0.321, 0.339, 0.661, 0.092)
                    _sweep(
                        self.part,
                        (x, y, 0),
                        [
                            (0.107, 0.651, "trim"),
                            (0.16, 0.651, "metal"),
                            (0.16, 0.68, "emit_a"),
                            (0.107, 0.68, "secondary"),
                        ],
                        12,
                    )
                    first_slot=len(self.part.slots)
                    p("trim", x, y, 0.651, 0.191, 0.191, 0.688, 0.061)
                    p("hazard", x, y, 0.681, 0.125, 0.064, 0.703, 0.017)
                    self.part.joint(first_slot, "latch" + str(2 * int(side > 0) + int(sign > 0)))
                    self.face(
                        "accent",
                        x,
                        0.398,
                        sign * 0.459,
                        0.293,
                        0.206,
                        sign * 0.488,
                        0.035,
                    )
                    self.face(
                        "emit_b", x, 0.415, sign * 0.484, 0.171, 0.041, sign * 0.493
                    )
                for i in range(-3, 4):
                    p("metal", side * 0.481, i * 0.084, 0.313, 0.036, 0.037, 0.494)
            return
        p("trim", 0, 0, 0.292, 0.916, 0.911, 0.581, 0.116)
        p("dark", 0, 0, 0.547, 0.891, 0.879, 0.605, 0.096)
        for side in (-1, 1):
            x = side * 0.394
            p("primary", x, 0, 0.475, 0.163, 0.829, 0.654, 0.047)
            p("trim", x, 0, 0.62, 0.122, 0.423, 0.673, 0.036)
            for i in range(-2, 3):
                p("metal", x, i * 0.073, 0.667, 0.098, 0.042, 0.681)
            for y in (-0.29, 0.29):
                p("emit_b", x, y, 0.648, 0.066, 0.116, 0.669, 0.021)
            for i in range(-3, 4):
                self.face(
                    "secondary",
                    i * 0.091,
                    0.438,
                    side * 0.441,
                    0.059,
                    0.184,
                    side * 0.467,
                )
            p("metal", 0, side * 0.414, 0.57, 0.646, 0.09, 0.634, 0.025)
            b = len(self.part.verts)
            self.face("secondary", 0, 0.437, -0.445, 0.601, 0.216, -0.473, 0.039)
            self.face("accent", 0, 0.442, -0.468, 0.28, 0.157, -0.485, 0.027)
            self.face("emit_b", 0, 0.444, -0.483, 0.195, 0.047, -0.493)
            self.turn(b, side * tau / 4)
        first_slot=len(self.part.slots)
        col = 0
        width = 0.553
        p("secondary", col, 0, 0.588, width, 0.707, 0.635, 0.043)
        for i in range(-3, 4):
            p(
                "primary" if abs(i) > 2 else "trim",
                col,
                i * 0.096,
                0.616,
                width - 0.032,
                0.083,
                0.663,
                0.012,
            )
        for side in (-1, 1):
            p(
                "emit_a",
                col + side * (width / 2 - 0.049),
                0,
                0.657,
                0.018,
                0.432,
                0.673,
            )
        p("hazard", col, 0, 0.658, 0.136, 0.133, 0.68, 0.039)
        p("dark", col, 0, 0.676, 0.081, 0.073, 0.691, 0.02)
        self.part.joint(first_slot, "lid")


def sensors(Block, spec):
    part = Block("module." + spec["id"])
    size = spec["mount"]["cells"][0]
    mount = _Mount(part, size)
    mount.base()
    bearing = len(part.slots)
    {
        "sensor-dish": mount.dish,
        "radar-array": mount.radar,
        "scanner-mast": mount.mast,
        "relay-beacon": mount.beacon,
        "shield-emitter": mount.shield,
        "tractor-projector": mount.tractor,
        "salvage-arm": mount.arm,
        "docking-clamp": mount.clamp,
        "mining-laser": mount.mining,
        "drone-bay": mount.bay,
    }[spec["kind"]]()
    if spec["kind"] in ("sensor-dish", "radar-array", "salvage-arm"):
        part.joint(bearing, "slew" if spec["kind"] == "salvage-arm" else "scan")
    part.verts = [(x * size, y * size, z * size) for x, y, z in part.verts]
    return part
