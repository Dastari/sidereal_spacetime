"""Strapped service tanks with a driven feed pump on the lower manifold."""

from orbital_machine import Machine

KINDS = ("fuel-tank",)
SIDES = (-1, 1)


class ServiceUnit(Machine):
    """Draw in a one-metre service bay, then fit within the original feet and wall clearances."""

    distant = False

    def __init__(self, Block, spec, tech):
        self.block = Block
        super().__init__(spec["id"])
        self.t = tech
        mount = spec["mount"]
        _, high = mount["envelopeM"]
        self.rx, self.ry = [min(high[i], cells / 2 - 0.125) for i, cells in enumerate(mount["cells"])]
        self.height = high[2] - 0.018
        self.medium = spec["sizeClass"] == "MD"
        self.wide = self.rx > 0.5
        self.deep = self.ry > 0.5
        self.w = 2 if self.wide else 1
        self.d = 2 if self.deep else 1
        self.columns = (-0.494, 0.494) if self.wide else (0,)

    def fit(self):
        scale = {2: 0.97, 3: 0.946, 4: 0.921, 5: 0.895}[self.t]
        bounds = [max(map(abs, axis)) for axis in zip(*self.p.verts)]
        self.p.verts = [
            (
                x * self.rx * scale / bounds[0],
                y * self.ry * scale / bounds[1],
                z * self.height * (1 - 0.014 * (self.t - 2)) / bounds[2],
            )
            for x, y, z in self.p.verts
        ]
        return self.p

    def box(self, slot, x, y, z, w, d, h, c=0):
        # Omit whole slats and handle fittings, never individual faces.
        if self.distant and slot == "metal" and min(w, d, h) < 0.05:
            return
        super().box(slot, x, y, z, w, d, h, c)

    def screen(self, x, y, z):
        self.box("trim", x, y, z, 0.235, 0.047, 0.224)
        for j in range(0, 4, 2 if self.distant else 1):
            self.box(f"trace.{j}", x + (j - 1.5) * 0.045, y + 0.027, z, 0.031, 0.011, 0.055 + 0.031 * (j % 3))
        self.box("scr_blue@mid", x, y + 0.031, z - 0.078, 0.179, 0.018, 0.019)

    def gauge(self, x, y, z, fuel=False):
        n = 5
        self.box("trim", x, y, z, 0.128, 0.048, 0.52)
        for j in range(n):
            # Distinct bars on one material for the shared charge display.
            self.box(
                "emit_g@mid" if fuel else "metal", x, y + 0.027, z + (j - 2) * 0.116, 0.083, 0.021, 0.032
            )

    def wheel(self, x, y, z, index, slot="metal", radius=0.111):
        self.rod("trim", (x, y, z), 0.113, radius * 1.21, 1, 8)
        if self.distant:
            self.box(f"{slot}~blower{index}", x, y + 0.069, z, radius * 2, 0.032, 0.053)
        else:
            self.fan(x, y + 0.069, z, radius, 1, index, 4, slot)


class Fuel(ServiceUnit):
    def vessel(self, x, y):
        t = self.t
        if t == 4:
            self.slab("primary", x, y, 0.759, 0.862, 0.747, 1.078, 0.208, 0)
            self.slab("accent", x, y, 0.819, 0.88, 0.765, 0.106, 0.212, 0)
            self.slab("secondary", x, y, 1.315, 0.591, 0.504, 0.082, 0.113, 0)
        else:
            r = 0.382 if t == 3 else 0.355
            n = 8 if self.medium or t == 5 else 12
            self.lathe(
                "secondary" if t == 5 else "primary",
                (x, y, 0),
                [(0.17, 0.194), (0.305, r), (1.155, r), (1.307, 0.223)],
                n,
            )
            for z in (0.479, 1.082):
                self.rod("orange" if t == 2 else "accent", (x, y, z), 0.077, r + 0.017, 2, n)
        self.rod("trim", (x, y, 1.332), 0.096, 0.174, 2, 8)
        self.rod("orange", (x, y, 1.401), 0.075, 0.111, 2, 8)
        if t >= 4:
            self.box("metal", x, y, 1.442, 0.236, 0.054, 0.038)

    def build(self):
        t = self.t
        self.slab("trim", 0, 0, 0.062, self.w, self.d, 0.124, 0.094, 0)
        self.slab("accent", 0, 0, 0.143, self.w - 0.047, self.d - 0.047, 0.064, 0.106, 0)
        for i, x in enumerate(self.columns):
            y = 0.246 if self.deep else -0.056
            self.vessel(x, y)
            if self.deep:
                self.vessel(x, -0.536)
                self.box("metal", x, -0.144, 1.414, 0.086, 0.852, 0.057)
            front = y + 0.407
            # The medium four-bottle rack shares one central priming station.
            if not self.medium or i == 0:
                centre = 0 if self.medium else x
                self.box(
                    "secondary~casing0", centre, front, 0.369, 1.71 if self.medium else 0.71, 0.207, 0.376
                )
                self.screen(centre + 0.153, front + 0.111, 0.371)
                self.wheel(centre - 0.142, front + 0.083, 0.369, i)
                self.gauge(centre + 0.092, front, 0.899, fuel=True)
                if self.medium:
                    self.box("trim", 0, front - 0.032, 0.854, 0.241, 0.097, 0.753)

            if t == 2:
                self.box("orange", x - 0.296, front, 0.825, 0.082, 0.087, 0.936)
                self.box("orange", x - 0.296, y + 0.243, 1.254, 0.082, 0.407, 0.083)
                self.box("metal", x + 0.077, y + 0.213, 1.354, 0.065, 0.467, 0.064)
                self.box("metal", x + 0.077, front, 1.242, 0.068, 0.065, 0.239)
            for sign in SIDES:
                side = x + sign * 0.375
                if t == 2:
                    self.box("metal", side, y - 0.105, 0.664, 0.061, 0.067, 0.918)
                elif t == 3:
                    self.box("secondary", side, y, 0.567, 0.125, 0.473, 0.754)
                    self.rod("metal", (side + sign * 0.051, y, 0.576), 0.065, 0.122, 0, 8)
                    self.box("metal", side, y, 0.883, 0.165, 0.55, 0.073)
                elif t == 4:
                    self.box("trim", side, y, 1.036, 0.142, 0.532, 0.233)
                    self.box("metal", side + sign * 0.072, y, 1.036, 0.038, 0.386, 0.101)
                    self.box("accent", x + sign * 0.315, front - 0.087, 0.811, 0.053, 0.091, 0.693)
                else:
                    self.box("primary", side, y, 0.766, 0.144, 0.726, 1.184)
                    self.box("trim", side + sign * 0.069, y, 0.752, 0.041, 0.437, 0.777)
                    for z in (0.422, 1.073):
                        self.box("orange", side + sign * 0.092, y, z, 0.057, 0.348, 0.073)
                    self.box("metal", x + sign * 0.271, front - 0.039, 0.898, 0.045, 0.052, 0.786)
                    self.box("accent", x + sign * 0.228, y, 1.347, 0.055, 0.386, 0.076)
            if t == 5 and (not self.medium or i == 0):
                x = 0 if self.medium else x
                self.rod("blue", (x - 0.139, front, 0.903), 0.507, 0.089, 2, 8)
                for z in (0.661, 1.147):
                    self.rod("metal", (x - 0.139, front, z), 0.082, 0.101, 2, 8)
                for z in (0.755, 0.971):
                    self.box("metal", x - 0.139, front + 0.085, z, 0.151, 0.027, 0.029)
        return self.fit()


def level(Block, spec, technology):
    if spec["kind"] not in KINDS or technology not in (2, 3, 4, 5):
        raise ValueError((spec["id"], technology))
    return Fuel(Block, spec, technology).build()


def far_level(Block, spec, technology):
    part = Fuel(Block, spec, technology)
    part.distant = True
    return part.build()
