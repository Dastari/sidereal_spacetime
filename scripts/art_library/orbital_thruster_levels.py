"""Cold-gas valve blocks and crystal resonators for the Orbital kit."""

from math import pi, tau

from orbital_drive_levels import Drive, SCALE, SIDES

KINDS = ("rcs", "resonance-drive")


class Thruster(Drive):
    def __init__(self, Block, spec, tech):
        super().__init__(Block, spec, tech)
        self.cold = spec["kind"] == "rcs"
        if self.cold:
            self.width *= 0.98
            self.height *= 0.94
        elif not self.single:
            self.width *= 0.94

    def build(self):
        part = super().build()
        if self.cold:
            # Side jets act along the hull from the fixed lateral ports in
            # RCS_QUAD_GEOMETRY. Shortening the outward bell leaves these fixed.
            side, half, radius = (0.35, 0.375, 0.068) if self.small else (0.7, 0.625, 0.14)
            for sign in SIDES:
                start = len(part.slots)
                self.rod(
                    "trim",
                    (sign * half * 0.69, -side, 0),
                    0.62 * half,
                    radius * 1.08,
                    0,
                    5 if self.small else 8,
                )
                part.slots[-1 if sign > 0 else start] = "emit_a@high"
        return part

    def winding(self):
        if self.cold:
            self.valve()
        else:
            self.crystals()

    def valve(self):
        t = self.t
        self.plate("primary", 0, 0, 0.233, 1.952, 1.936, 0.247, 0.323)
        self.plate("trim", 0, 0, 0.371, 1.86, 1.84, 0.089, 0.274)
        self.rod("secondary", (0, 0, 0.526), 0.313, 0.744, 2, 8)
        self.rod("accent", (0, 0, 0.517), 0.074, 0.797, 2, 8)
        for sign in SIDES:
            if t == 2:
                self.plate("primary~casing0", sign * 0.716, 0, 0.497, 0.344, 1.267, 0.266, 0.122)
                self.plate("orange", sign * 0.91, 0, 0.523, 0.102, 1.011, 0.124)
            elif t == 3:
                self.plate("primary~casing0", sign * 0.814, 0, 0.527, 0.33, 0.763, 0.361, 0.082)
                self.rod("trim", (sign * 0.955, 0, 0.504), 0.083, 0.181, 0, 8)
                self.plate("primary", 0, sign * 0.761, 0.48, 0.95, 0.349, 0.233)
            else:
                for side in SIDES:
                    self.plate("primary~casing0", sign * 0.657, side * 0.635, 0.492, 0.357, 0.452, 0.264)
                self.plate("primary", 0, sign * 0.777, 0.517, 0.811, 0.342, 0.287)
                if t == 5:
                    self.plate("accent", sign * 0.82, 0, 0.473, 0.183, 0.874, 0.145)
            if t > 2:
                for i in range(3):
                    self.plate("metal", (i - 1) * 0.201, sign * 0.934, 0.51, 0.097, 0.066, 0.18)

    def crystals(self):
        t = self.t
        self.rod("trim", (0, 0, 0.393), 0.563, 0.764, 2, 12)
        for z in (0.211, 0.607):
            self.rod("metal", (0, 0, z), 0.102, 0.897, 2, 12)
        if t == 2:
            for j in range(6):
                a = tau * j / 6
                self.radial("primary~casing0", a, 0.778, 0.42, 0.316, 0.539, 0.397)
                self.radial("accent", a, 0.93, 0.426, 0.095, 0.239, 0.327)
                self.radial("emit_a", a + pi / 6, 0.777, 0.407, 0.079, 0.16, 0.286)
        if t == 3:
            for j in range(4):
                a = j * pi / 2
                for sign in SIDES:
                    self.radial("primary~casing0", a + sign * 0.437, 0.81, 0.393, 0.316, 0.433, 0.414)
                    self.radial("accent", a + sign * 0.437, 0.959, 0.393, 0.071, 0.205, 0.268)
                self.radial("emit_a", a, 0.83, 0.405, 0.198, 0.249, 0.291)
        if t == 4:
            for sign in SIDES:
                self.plate("primary~casing0", sign * 0.723, 0, 0.403, 0.486, 1.22, 0.51, 0.136)
                self.plate("primary", 0, sign * 0.713, 0.39, 1.134, 0.367, 0.497, 0.141)
                self.plate("accent", 0, sign * 0.905, 0.392, 0.575, 0.086, 0.322)
                for j in range(5):
                    self.plate("emit_a", sign * 0.971, 0, 0.27 + 0.068 * j, 0.046, 0.47, 0.031)
                    self.plate("metal", sign * 0.953, 0.033, 0.303 + 0.068 * j, 0.061, 0.747, 0.019)
        if t == 5:
            for sign in SIDES:
                self.rod("secondary", (sign * 0.781, 0, 0.396), 0.217, 0.35, 0, 8)
                self.rod("emit_a", (sign * 0.883, 0, 0.39), 0.078, 0.301, 0, 8)
                for side in SIDES:
                    self.plate(
                        "primary~casing0", side * 0.549, sign * 0.539, 0.393, 0.402, 0.372, 0.517, 0.092
                    )
                    self.plate("metal", side * 0.457, sign * 0.781, 0.399, 0.152, 0.105, 0.511)
                    self.plate("accent", side * 0.233, sign * 0.89, 0.417, 0.114, 0.09, 0.377)
                for j in range(5):
                    self.plate("metal", sign * 0.937, 0, 0.295 + 0.051 * j, 0.059, 0.494, 0.022)
                    self.plate("emit_a", 0, sign * 0.833, 0.274 + 0.063 * j, 0.325, 0.081, 0.033)

    def nozzle(self, i, x, y, r):
        p = self.p
        t = self.t
        start = len(p.verts)
        n = 8 if self.cold else 12
        section = [
            (0.017, 0.84),
            (0.285, 0.94),
            (0.656, 0.94),
            (0.801, 1),
            (0.971, 1),
            (1, 0.807),
            (0.828, 0.713),
            (0.491, 0.63),
        ]
        materials = [
            "secondary",
            "trim",
            "accent",
            "trim",
            "blue" if self.cold else "metal",
            "dark",
            "emit_a@high",
        ]
        # Keep all paint boundaries on the outside of the bell at either distance.
        self.lathe("trim", (0, 0, 0), section, n)
        offset = len(p.slots) - 1 - n * len(materials)
        for j, slot in enumerate(materials):
            p.slots[offset + j * n : offset + (j + 1) * n] = [slot] * n
        # The second lamp channel is cyan on a resonance drive. Use the
        # pale ceramic of its fins inside the violet emitter instead.
        core = "trim" if self.cold else "primary"
        p.slots[-1] = "emit_w@mid" if self.cold else core
        self.rod(core, (0, 0, 0.565), 0.157, 0.239, 2, 5 if self.distant else 8)
        count = 2 if self.cold and t < 4 else 4 if t < 5 else 6
        if self.distant:
            count = 2
        for j in range(count):
            self.radial(f"metal~blower{2*i}", j * tau / count, 0.395, 0.682, 0.598, 0.091, 0.089)
        if not self.cold:
            for j in range(4):
                self.radial("accent", j * pi / 2, 0.914, 0.614, 0.131, 0.325, 0.381)
        if t == 5:
            for j in range(0, 4, 2 if self.distant else 1):
                self.radial(f"secondary~blower{2*i+1}", j * pi / 2, 0.542, 0.849, 0.369, 0.116, 0.084)
        self.fit_exit(start, x, y, r)


def level(Block, spec, technology):
    if spec["kind"] not in KINDS or technology not in SCALE:
        raise ValueError((spec["id"], technology))
    return Thruster(Block, spec, technology).build()


def far_level(Block, spec, technology):
    part = Thruster(Block, spec, technology)
    part.distant = True
    return part.build()
