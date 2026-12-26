"""Emergency oxygen bottles and scrubbers with condensate recovery."""

from math import cos, sin, tau
from orbital_fuel_levels import SIDES, ServiceUnit

KINDS = ("oxygen-tank", "life-support")


class Oxygen(ServiceUnit):
    def build(self):
        self.slab("trim", 0, 0, 0.065, self.w, 1, 0.13, 0.088, 0)
        self.slab("secondary", 0, 0, 0.15, self.w - 0.09, 0.91, 0.07, 0.086, 0)
        t = self.t
        for i, x in enumerate(self.columns):
            # One protected regulator for each bottle bank, including the paired T2 bottles.
            xs = (x - 0.197, x + 0.197) if t == 2 else (x,)
            r = 0.179 if t == 2 else 0.376
            for xx in xs:
                self.lathe(
                    "primary",
                    (xx, -0.063, 0),
                    [(0.171, r * 0.64), (0.242, r), (1.25, r), (1.308, r * 0.916)],
                    10,
                )
                self.rod("blue", (xx, -0.063, 0.711), 0.108, r + 0.014, 2, 10)
                self.lathe(
                    "blue", (xx, -0.063, 0), [(1.235, r + 0.021), (1.334, r + 0.021), (1.479, 0.409 * r)], 10
                )
                self.rod("metal", (xx, -0.063, 1.227), 0.068, r + 0.032, 2, 10)
                self.rod("accent", (xx, -0.063, 1.531), 0.113, r * 0.522, 2, 8)
                if t == 2:
                    self.box("metal", xx, 0.071, 1.451, 0.067, 0.472, 0.061)
                    self.box("metal", xx, 0.244, 1.332, 0.067, 0.059, 0.247)
            self.box("trim~casing0", x, 0.286, 1.321, 0.795, 0.218, 0.289, 0.038)
            self.rod("metal", (x + 0.134, 0.394, 1.312), 0.065, 0.123, 1, 10)
            self.rod("scr_blue@mid", (x + 0.134, 0.431, 1.312), 0.019, 0.085, 1, 8)
            for j in range(4):
                self.box("metal", x - 0.178, 0.414, 1.244 + j * 0.052, 0.148, 0.036, 0.022)
            self.gauge(x + 0.066, 0.338, 0.865)
            self.box("metal", x - 0.133, 0.314, 0.884, 0.051, 0.076, 0.723)
            self.box("metal", x - 0.02, 0.312, 0.552, 0.295, 0.071, 0.057)
            self.box("trim", x + 0.129, 0.257, 0.417, 0.069, 0.188, 0.339)
            self.wheel(x - 0.136, 0.343, 0.509, i, "accent", 0.131)
            for sign in SIDES:
                side = x + sign * 0.374
                if t == 3:
                    self.box("secondary", side, -0.069, 0.75, 0.134, 0.352, 0.975, 0.051)
                elif t == 4:
                    self.box("primary", side, -0.064, 0.768, 0.149, 0.543, 1.171, 0.048)
                    for j in range(5):
                        self.box("metal", side + sign * 0.074, -0.064, 0.862 + j * 0.071, 0.063, 0.342, 0.032)
                    self.box("blue", side, -0.064, 0.711, 0.157, 0.558, 0.118)
                elif t == 5:
                    for y in (-0.232, 0.191):
                        self.box("primary", side, y, 0.782, 0.126, 0.127, 1.187)
                    for z in (0.287, 1.275):
                        self.box("metal", side, -0.036, z, 0.124, 0.617, 0.106)
                    self.box("accent", x + sign * 0.276, 0.327, 0.831, 0.06, 0.077, 0.821)
                    for j in range(5):
                        self.box("metal", x + sign * 0.404, -0.044, 0.571 + j * 0.082, 0.062, 0.379, 0.025)
            if t >= 4:
                self.slab("secondary", x, 0, 1.471, 0.819, 0.711, 0.084, 0.139, 0)
                self.lathe("blue", (x, 0, 0), [(1.512, 0.361), (1.594, 0.331), (1.68, 0.197)], 12)
                self.rod("accent", (x, 0, 1.701), 0.074, 0.129, 2, 8)
            if t == 5:
                self.box("trim", x, 0, 1.756, 0.464, 0.402, 0.056)
                for sign in SIDES:
                    self.box("orange", x + sign * 0.176, 0, 1.834, 0.069, 0.069, 0.123)
                self.box("orange", x, 0, 1.899, 0.42, 0.076, 0.073)
        return self.fit()


class Scrubber(ServiceUnit):
    def build(self):
        t = self.t
        self.slab("trim", 0, 0, 0.079, self.w, self.d, 0.158, 0.109, 0)
        self.box("primary", 0, -0.126, 1.111, self.w - 0.051, 0.578, 1.941)
        self.box("trim", 0, 0.159, 1.166, 0.804, 0.128, 1.607)
        for s in SIDES:
            x = s * (self.w / 2 - 0.047)
            self.box("secondary", x, -0.034, 1.112, 0.082, 0.656, 1.788)
            for j in range(2 if t >= 4 else 3):
                self.box("metal", x + s * 0.041, -0.058, 0.432 + j * 0.084, 0.022, 0.386, 0.029)
            if self.deep:
                self.rod("secondary", (s * 0.558, -0.664, 1.005), 1.639, 0.269, 2, 12)
                self.box("metal", s * 0.558, -0.462, 1.839, 0.114, 0.691, 0.107)
            if self.wide:
                self.rod("secondary", (s * 0.593, 0.192, 1.027), 1.263, 0.172, 2, 10)
                self.box("trim", s * 0.651, 0.319, 0.963, 0.347, 0.161, 0.949)
                for j in range(8):
                    self.box("metal", s * 0.651, 0.403, 0.621 + j * 0.096, 0.278, 0.055, 0.045)
                self.box("primary", s * 0.647, 0.197, 0.367, 0.409, 0.283, 0.311)
                self.wheel(s * 0.659, 0.317, 1.752, 3 + int(s > 0))
        # Condensate pot and driven scavenging pump below the filters.
        self.box("secondary~casing0", 0, 0.266, 0.362, 0.867, 0.397, 0.384)
        self.rod("scr_blue@mid", (0.159, 0.466, 0.376), 0.229, 0.091, 2, 8)
        for z in (0.261, 0.49):
            self.rod("metal", (0.159, 0.466, z), 0.043, 0.105, 2, 6)
        self.rod("trim", (-0.171, 0.461, 0.374), 0.063, 0.127, 1, 6)
        self.box("metal~blower2", -0.171, 0.514, 0.374, 0.216, 0.039, 0.062)
        self.screen(0, 0.468, 0.653)
        if t < 4:
            for i in range(5 - t):
                x = (i - (4 - t) / 2) * (0.237 if t == 2 else 0.372)
                self.rod("leaf_light", (x, 0.284, 1.099), 0.764, 0.103 if t == 2 else 0.15, 2, 8)
                self.rod("metal", (x, 0.284, 1.393), 0.077, 0.124 if t == 2 else 0.164, 2, 8)
            self.box("primary", 0, 0.215, 1.781, 0.909, 0.443, 0.532)
            if t == 2:
                for i, s in enumerate(SIDES):
                    self.rod("trim", (s * 0.196, 0.439, 1.782), 0.064, 0.172, 1, 8)
                    self.box(f"metal~blower{i}", s * 0.196, 0.483, 1.782, 0.272, 0.038, 0.072)
            else:
                self.wheel(0, 0.427, 1.786, 0, "metal", 0.221)
            for j in range(3):
                self.box(f"secondary~louver{j}", 0, 0.518, 1.581 + 0.193 * j, 0.812, 0.032, 0.069)
            self.slab("secondary", 0, -0.023, 2.083, 0.752, 0.653, 0.065, 0.091, 0)
            for j in range(5):
                self.box("metal", 0, -0.227 + j * 0.098, 2.131, 0.529, 0.046, 0.038)
        else:
            # The green beds stay visible either side of the wet return.
            for sign in SIDES:
                self.rod("leaf_light", (sign * 0.291, 0.34, 1.102), 0.732, 0.106, 2, 8)
                for z in (0.793, 1.442):
                    self.rod("trim", (sign * 0.291, 0.342, z), 0.089, 0.123, 2, 6)
                self.box("emit_g@mid", sign * 0.291, 0.448, 1.118, 0.041, 0.02, 0.376)
            for j in range(5 if t == 4 else 6):
                self.box(
                    f"metal~louver{j}",
                    0,
                    0.337,
                    0.827 + j * (0.137 if t == 4 else 0.089),
                    0.326,
                    0.038,
                    0.051,
                )
            self.rod("primary", (0, -0.007, 2.046), 0.18, 0.454, 2, 10)
            self.rod("trim", (0, -0.007, 2.135), 0.034, 0.375, 2, 10)
            for blade in range(4 if t == 4 else 6):
                a = tau * blade / (4 if t == 4 else 6)
                start = len(self.p.verts)
                self.box("metal~fan0", 0.196, 0, 2.18, 0.267, 0.099, 0.021)
                for idx in range(start, len(self.p.verts)):
                    x, y, z = self.p.verts[idx]
                    self.p.verts[idx] = (
                        x * cos(a) - y * sin(a),
                        x * sin(a) + y * cos(a) - 0.007,
                        z + 0.233 * y,
                    )
            # Only the motor hub and filter window are active lamp channels.
            self.rod("emit_a", (0, -0.007, 2.232), 0.023, 0.086, 2, 8)
            if t == 5:
                self.box("trim", 0, 0.292, 1.673, 0.697, 0.234, 0.354)
                for j in range(3):
                    self.box(f"metal~louver{j+7}", 0, 0.421, 1.565 + j * 0.097, 0.581, 0.045, 0.051)
        return self.fit()


def level(Block, spec, technology):
    if spec["kind"] not in KINDS or technology not in (2, 3, 4, 5):
        raise ValueError((spec["id"], technology))
    cls = Oxygen if spec["kind"] == "oxygen-tank" else Scrubber
    return cls(Block, spec, technology).build()


def far_level(Block, spec, technology):
    part = (Oxygen if spec["kind"] == "oxygen-tank" else Scrubber)(Block, spec, technology)
    part.distant = True
    return part.build()
