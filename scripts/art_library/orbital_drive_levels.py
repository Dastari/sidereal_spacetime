"""Main drives for the Orbital kit. Build in a fixture with Z aft and Y up.

The original drive supplies the nozzle layout, including the short single bells.
The shoe remains on the socket plane as each technology shortens the chamber.
The shared machine player turns alternate grids in opposite directions, pivots
the injection vanes and releases a casing on failure.
"""

import json
from functools import cache
from math import cos, pi, sin, tau
from pathlib import Path

from orbital_machine import Machine

KINDS = ("ion-drive", "thrust-block")
# Salvaged drives have no higher technologies.
PARTS = tuple(f"{kind}.{size}" for kind in KINDS for size in ("sm", "md", "lg", "xl"))
SIDES = (-1, 1)
# Body width, length. The joint face, plug positions and nozzle axes stay fixed.
SCALE = {2: (0.984, 0.963), 3: (0.958, 0.927), 4: (0.936, 0.887), 5: (0.913, 0.854)}


@cache
def originals():
    root = Path(__file__).resolve().parents[2] / "packages/render/src/prefab-ship"
    parts = {p["id"]: p for p in json.loads((root / "orbital-kit.json").read_text())["pieces"]}
    for look in json.loads((root / "part-looks.json").read_text())["pieces"]:
        key = look["part"]
        if key in parts:
            parts[key].update(look)
    return parts


class Drive(Machine):
    distant = False

    def __init__(self, Block, spec, tech):
        self.block = Block
        super().__init__(spec["id"])
        self.t = tech
        self.bank = spec["kind"] == "thrust-block"
        self.exits = originals()["drive." + spec["id"]]["exits"]
        self.small = spec["sizeClass"] == "SM"
        self.single = len(self.exits) == 1
        _, high = spec["mount"]["envelopeM"]
        scale, length = SCALE[tech]
        self.length = -self.exits[0][1] * length
        self.width = (
            0.57 if self.small and self.bank else min(high[0], spec["mount"]["cells"][0] / 2)
        ) * scale
        self.height = min(high[2], spec["mount"]["cells"][0] / 2) * scale
        self.scale = scale

    def plate(self, slot, x, y, z, w, h, d, bevel=0):
        # At shelf distance omit complete fins, clamps and screw heads. Keep
        # cover panels and their chamfers intact, including at material seams.
        if self.distant and slot == "metal" and min(w, h, d) <= 0.07:
            return
        self.slab(slot, x, y, z, w, h, d, bevel, 0)

    def radial(self, slot, angle, radius, z, w, h, d):
        start = len(self.p.verts)
        self.plate(slot, radius, 0, z, w, h, d)
        c, s = cos(angle), sin(angle)
        for i in range(start, len(self.p.verts)):
            x, y, depth = self.p.verts[i]
            self.p.verts[i] = (x * c - y * s, y * c + x * s, depth)

    def shoe(self):
        self.plate("trim", 0, 0, 0.064, 2, 1.84, 0.112, 0.31)
        self.plate("secondary", 0, 0, 0.129, 1.74, 1.68, 0.087, 0.24)
        self.plate("metal", 0, 0, 0.016, 1.21, 1.06, 0.024, 0.16)
        # The two unions are fixed in the frame of the T1 socket.
        start = len(self.p.verts)
        self.plate("dark", -0.318, 0.072, 0.012, 0.341, 0.732, 0.024)
        self.rod("trim", (0.232, -0.107, 0.016), 0.032, 0.252, 2, 8)
        for i in range(start, len(self.p.verts)):
            x, y, z = self.p.verts[i]
            self.p.verts[i] = (x / self.scale, y / self.scale, z)

    def winding(self):
        t = self.t
        self.lathe(
            "secondary",
            (0, 0, 0),
            [
                (0.137, 0.761),
                (0.205, 0.86),
                (0.267, 0.705),
                (0.602, 0.705),
                (0.671, 0.84),
            ],
            12,
        )
        for z in (0.198, 0.604):
            self.rod("metal", (0, 0, z), 0.082, 0.876, 2, 12)
        if t == 2:
            for i in range(4):
                a = i * pi / 2
                self.radial("primary~casing0", a + pi / 4, 0.768, 0.393, 0.296, 0.593, 0.432)
                self.radial("orange", a, 0.877, 0.393, 0.124, 0.134, 0.444)
                for z in (0.244, 0.536):
                    self.radial("metal", a, 0.871, z, 0.226, 0.197, 0.067)
            for z in (0.305, 0.491):
                self.rod("accent", (0, 0, z), 0.082, 0.76, 2, 12)
        elif t == 3:
            # One dorsal impeller feeds the two raised cast saddles.
            for side in SIDES:
                self.plate(
                    "primary~casing0",
                    side * 0.754,
                    0,
                    0.396,
                    0.416,
                    1.249,
                    0.337,
                    0.123,
                )
                self.plate("accent", side * 0.724, 0, 0.387, 0.28, 1.391, 0.247)
                for j in range(4):
                    self.plate("metal", side * 0.975, 0, 0.298 + j * 0.064, 0.05, 0.943, 0.028)
                self.plate("trim", 0, side * 0.694, 0.392, 1.08, 0.263, 0.428, 0.073)
                self.plate("secondary", side * 0.446, 0.835, 0.384, 0.562, 0.133, 0.191)
            self.rod("trim", (0, 0.859, 0.394), 0.158, 0.331, 1, 12)
            self.wheel(0, 0.959, 0.394, 0.257)
        elif t == 4:
            for i in range(4):
                a = i * pi / 2
                self.radial("primary~casing0", a, 0.768, 0.401, 0.286, 0.73, 0.469)
                self.radial("accent", a + pi / 4, 0.831, 0.428, 0.161, 0.202, 0.449)
                for j in range(5):
                    self.radial("metal", a, 0.93, 0.274 + j * 0.063, 0.064, 0.514, 0.025)
        else:
            # Split guides leave the coil and both release handles visible.
            for side in SIDES:
                for s in SIDES:
                    self.plate(
                        "primary~casing0",
                        side * 0.653,
                        s * 0.505,
                        0.391,
                        0.371,
                        0.295,
                        0.511,
                        0.065,
                    )
                    self.plate("metal", side * 0.834, s * 0.466, 0.396, 0.106, 0.099, 0.504)
                    self.plate("accent", side * 0.472, s * 0.708, 0.399, 0.123, 0.068, 0.419)
                self.plate("orange", side * 0.95, 0, 0.389, 0.091, 0.705, 0.076)
                for j in range(5):
                    self.plate("metal", side * 0.773, 0, 0.265 + j * 0.069, 0.101, 0.716, 0.025)
                self.plate("trim", 0, side * 0.791, 0.391, 0.747, 0.162, 0.445, 0.076)
                for q in range(5):
                    self.plate(
                        "orange",
                        0.114 * (q - 2),
                        side * 0.893,
                        0.391,
                        0.052,
                        0.066,
                        0.291,
                    )
                for z in (0.223, 0.559):
                    self.plate("metal", 0, side * 0.918, z, 0.679, 0.096, 0.051)
            self.wheel(0, 0.955, 0.391, 0.224)

    def wheel(self, x, y, z, r):
        # The pump must be round in metres even on the long single drive.
        start = len(self.p.verts)
        self.rod("dark", (x, y, z), 0.056, r * 1.06, 1, 10)
        if not self.distant:
            self.fan(x, y + 0.037, z, r, 1, 0, 5)
        for i in range(start, len(self.p.verts)):
            u, v, d = self.p.verts[i]
            self.p.verts[i] = (u, v, z + (d - z) * self.width / self.length)
        # Fixture Y is the finished model's vertical axis.
        self.p.slots = [s.replace("~blower0", "~fan0") for s in self.p.slots]

    def injectors(self):
        t = self.t
        self.plate("secondary", 0, 0, 0.411, 1.58, 1.484, 0.534, 0.148)
        for side in SIDES:
            if t == 2:
                self.plate(
                    "primary~casing0",
                    0,
                    0,
                    0.405 + side * 0.216,
                    1.852,
                    1.745,
                    0.083,
                    0.185,
                )
                for i in range(4):
                    self.plate(
                        "accent",
                        side * 0.842,
                        (i - 1.5) * 0.321,
                        0.403,
                        0.205,
                        0.155,
                        0.377,
                    )
                for x in (-0.566, 0, 0.566):
                    self.plate("orange", x, side * 0.902, 0.399, 0.096, 0.126, 0.514)
                    for z in (0.171, 0.619):
                        self.plate("metal", x, side * 0.834, z, 0.144, 0.151, 0.067)
            elif t == 3:
                self.plate(
                    "primary~casing0",
                    side * 0.653,
                    0,
                    0.396,
                    0.587,
                    1.728,
                    0.446,
                    0.131,
                )
                for s in SIDES:
                    self.plate(
                        "secondary",
                        side * 0.944,
                        s * 0.332,
                        0.394,
                        0.09,
                        0.428,
                        0.241,
                        0.04,
                    )
                    self.plate(
                        "accent",
                        side * 0.539,
                        s * 0.829,
                        0.391,
                        0.608,
                        0.154,
                        0.383,
                        0.048,
                    )
                    for j in range(4):
                        self.plate(
                            "metal",
                            side * 0.993,
                            s * 0.332 + (j - 1.5) * 0.076,
                            0.394,
                            0.014,
                            0.027,
                            0.182,
                        )
                        self.plate(
                            "metal",
                            side * 0.428,
                            s * 0.931,
                            0.27 + j * 0.071,
                            0.397,
                            0.047,
                            0.034,
                        )
            elif t == 4:
                self.plate("primary~casing0", side * 0.509, 0, 0.39, 0.818, 1.705, 0.516, 0.19)
                self.plate("trim", side * 0.912, 0, 0.388, 0.074, 1.075, 0.37)
                for j in range(6):
                    self.plate("metal", side * 0.459, 0, 0.241 + j * 0.061, 0.562, 1.752, 0.024)
                    self.plate(
                        "secondary",
                        side * 0.962,
                        0,
                        0.261 + j * 0.049,
                        0.055,
                        0.811,
                        0.019,
                    )
            else:
                self.plate("primary~casing0", side * 0.743, 0, 0.39, 0.258, 1.704, 0.526, 0.076)
                self.plate("trim", side * 0.856, 0, 0.394, 0.097, 1.034, 0.464)
                self.plate("orange", side * 0.974, 0, 0.401, 0.051, 0.814, 0.076)
                for sign in SIDES:
                    self.plate(
                        "secondary",
                        side * 0.927,
                        sign * 0.442,
                        0.403,
                        0.126,
                        0.129,
                        0.54,
                    )
                    self.plate(
                        "primary",
                        side * 0.397,
                        sign * 0.842,
                        0.385,
                        0.497,
                        0.173,
                        0.485,
                        0.049,
                    )
                for j in range(7):
                    self.plate("metal", side * 0.908, 0, 0.23 + j * 0.055, 0.058, 0.823, 0.024)
                    self.plate("metal", side * 0.395, 0, 0.226 + j * 0.056, 0.364, 1.744, 0.021)
                self.plate("trim", 0, side * 0.789, 0.399, 0.376, 0.112, 0.416)
                for i in range(4):
                    self.plate(
                        "orange",
                        0,
                        side * 0.858,
                        0.292 + i * 0.071,
                        0.291,
                        0.055,
                        0.037,
                    )

    def nozzle(self, i, x, y, r):
        t, p = self.t, self.p
        start = len(p.verts)
        n = 8 if self.bank else (16 if self.single else 12)
        # A single connected section from the buried throat seat over the rim and
        # down the inside to the luminous grid. No nested invisible cylinders.
        profile = [
            (0.05, 0.765),
            (0.199, 0.914),
            (0.312, 0.914),
            (0.398, 0.823),
            (0.86, 1),
            (0.957, 1),
            (1, 0.938),
            (1, 0.788),
            (0.768, 0.697),
            (0.475, 0.604),
        ]
        slots = [
            "metal",
            "secondary",
            "metal",
            "primary",
            "trim",
            "primary",
            "secondary",
            "dark",
            "emit_a@high",
        ]
        if self.distant:
            # Retain complete cross sections around the lip and the luminous bore.
            profile = [profile[k] for k in (0, 3, 4, 6, 7, 8, 9)]
            slots = ["metal", "primary", "trim", "secondary", "dark", "emit_a@high"]
        self.lathe("trim", (0, 0, 0), profile, n)
        offset = len(p.slots) - 1 - n * len(slots)
        for j, slot in enumerate(slots):
            p.slots[offset + j * n : offset + (j + 1) * n] = [slot] * n
        p.slots[-1] = "emit_w@mid"
        if self.bank:
            for j in range(start, len(p.verts)):
                u, v, d = p.verts[j]
                # Broader flats on the injection block than a circular eight-sided bell.
                a, b = (1.0, 1.55) if abs(u) > abs(v) else (1.55, 1.0)
                p.verts[j] = (a * u / cos(pi / 8), b * v / cos(pi / 8), d)
            for b, sign in enumerate(SIDES):
                self.plate(f"metal~louver{i*2+b}", 0, sign * 0.248, 0.814, 1.413, 0.091, 0.175)
                self.plate("accent", sign * 0.874, 0, 0.707, 0.161, 1.05, 0.298)
                if t >= 4 and not self.distant:
                    for j in range(4):
                        self.plate(
                            "metal",
                            sign * 0.961,
                            (j - 1.5) * 0.201,
                            0.741,
                            0.095,
                            0.094,
                            0.26,
                        )
                if t == 5:
                    self.plate("secondary", 0, sign * 0.883, 0.949, 1.22, 0.087, 0.081)
        else:
            self.rod("trim", (0, 0, 0.59), 0.183, 0.257, 2, 8)
            self.rod("emit_a", (0, 0, 0.697), 0.039, 0.175, 2, 8)
            count = 3 if self.distant else {2: 8, 3: 6, 4: 4, 5: 6}[t]
            for j in range(count):
                a = j * tau / count
                self.radial(f"metal~blower{2*i}", a, 0.462, 0.717, 0.493, 0.064, 0.069)
            if t == 5:
                for j in range(0, 8, 2 if self.distant else 1):
                    self.radial(
                        f"secondary~blower{2*i+1}",
                        j * pi / 4,
                        0.564,
                        0.868,
                        0.343,
                        0.102,
                        0.069,
                    )
                    self.radial("metal", j * pi / 4, 0.952, 0.704, 0.106, 0.168, 0.398)
            else:
                for j in range(4):
                    self.radial("secondary", j * pi / 2, 0.923, 0.697, 0.111, 0.418, 0.369)
        self.fit_exit(start, x, y, r)

    def fit_exit(self, start, x, y, r):
        p = self.p
        rx = ry = r * self.scale
        if self.bank:
            count = len(self.exits)
            rx *= 1.12 if count == 1 else 1.008
            ry *= {2: 1.64, 3: 1.65}.get(count, 1)
        # Working in metres keeps the centre of each outlet on the T1 axis.
        rx = min(rx, self.width - abs(x))
        ry = min(ry, self.height - abs(y))
        for v in range(start, len(p.verts)):
            u, h, d = p.verts[v]
            p.verts[v] = (x + rx * u, -self.length * (0.602 + 0.398 * d), y + ry * h)
        p.exits.append([x, -self.length, y, min(rx, ry)])

    def build(self):
        self.shoe()
        body = len(self.p.verts)
        if self.bank:
            self.injectors()
        else:
            self.winding()
        p = self.p
        for i, (x, y, z) in enumerate(p.verts):
            # Leave a neck ahead of the bell and taper the milled carrier.
            if i >= body:
                if self.t == 3:
                    x *= 1 - 0.137 * min(1, abs(z - 0.39) * 4.6)
                if self.t == 4:
                    x *= 0.709 + 0.483 * (z - 0.142)
                if self.t == 5:
                    x *= 1.022 - 0.294 * (z - 0.107)
            p.verts[i] = (x * self.width, -z * self.length, y * self.height)
        p.exits = []
        for i, (x, _, y, r) in enumerate(self.exits):
            self.nozzle(i, x, y, r)
        return p


def level(Block, spec, technology):
    if spec["kind"] not in KINDS or technology not in SCALE:
        raise ValueError((spec["id"], technology))
    return Drive(Block, spec, technology).build()


def far_level(Block, spec, technology):
    part = Drive(Block, spec, technology)
    part.distant = True
    return part.build()
