"""Build the approved factory technology levels, in Blender metres.

blender -b --factory-startup --python-exit-code 1 -P scripts/art_library/industry/technology.py

R004 supplies the sockets, logistics hardware and five clips. Small machines
use the R005 hand trays. One file per tooling level, lane count and detail,
with the shared paint slots resolved on demand by the conveyor renderer.
"""

from collections import defaultdict
from math import pi, tau, sin, cos
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from orbital_machine import Machine
from orbital_kit import Block
import variants_r004 as v
from variants_r004 import X, Y, Z, ZERO
from variants_r005 import SmallLane

OUT = HERE.parents[2] / "assets/runtime/factory/technology/r001"
Machine.block = Block
A, B, G, K, S, C, L, H = (
    "Enamel",
    "Trim",
    "Gunmetal",
    "Carbon",
    "Brushed steel",
    "Copper",
    "Output",
    "Plasma",
)
names = {
    "smelter": "smelter",
    "assembler": "fabricator_md",
    "press": "advanced_alloy_forge",
    "refinery": "chemical_refinery",
    "crystal": "chemical_refinery",
    "layup": "composite_fabricator",
    "gantry": "fabricator_lg",
    "mill": "fabricator_sm",
}
heights = {
    "smelter": 1.8,
    "fabricator_md": 2.2,
    "advanced_alloy_forge": 2.5,
    "chemical_refinery": 2.6,
    "composite_fabricator": 1.5,
    "fabricator_lg": 2.6,
    "fabricator_sm": 1.7,
}
sides = (-1, 1)


class Tool(SmallLane):
    def __init__(self, id, t, manual, far):
        self.crystal_head = id == "crystal"
        self.name = names[id]
        self.w, self.d = v.PLANTS[self.name]
        self.manual = manual
        self.far = far
        self.sockets, materials, _ = source[self.name]
        self.materials = list(materials)
        self.sockets = self.sockets.copy()
        if "fluid_in" in self.sockets:
            self.sockets["fluid_in"] = (-self.w / 2, 0.41, -0.84)
        for item in stock:
            if item["name"] not in [m["name"] for m in self.materials]:
                self.materials.append(item)
        self.drives = {}
        self.parts = defaultdict(lambda: defaultdict(v.Geometry))
        self.t = t
        self.fittings()
        self.bank = {}
        self.body("housing")
        self.skid()
        getattr(self, id)()
        self.indicators(id)
        for key, m in self.bank.items():
            p = m.p
            for face, slot in zip(p.faces, p.slots):
                mat = {
                    "metal": S,
                    "primary": A,
                    "secondary": B,
                    "dark": K,
                    "orange": C,
                    "trim": G,
                }.get(slot.split("~")[0], slot.split("~")[0])
                k = "lit" if mat in [H, L] and key == "housing" else key
                self.parts[k][mat].face([p.verts[i] for i in face])

    def body(self, key="housing", pivot=None, axis=Z, amount=1, mode="spin"):
        if pivot is not None:
            self.drive(key, pivot, axis, amount, mode)
        self.m = self.bank.setdefault(key, Machine(key))
        self.key = key

    def b(self, m, x, y, z, w, d, h, edge=0):
        if (
            edge
            and not self.far
            and not (self.crystal_head and self.t == 5)
            and min(w, d, h) > 0.09
        ):
            self.m.slab(m, x, y, z, w, d, h, edge, min(0.018, edge * 0.35))
        else:
            self.box(self.key, m, (x, y, z), (w, d, h))

    def c(self, m, x, y, z, r, h, axis=2, n=12, e=0):
        self.m.cyl(
            m,
            (x, y, z),
            h,
            r,
            axis,
            min(n, 6)
            if self.far
            else min(n, 8)
            if self.name == "chemical_refinery"
            else min(n, 10)
            if r < 0.15
            else n,
            0 if self.far else e,
        )

    def pipe(self, m, pts, r=0.043):
        coarse = self.far or self.key == "broken" or self.name == "chemical_refinery"
        self.m.pipe(m, pts, r, 4 if coarse else 6, 0.12, 1 if coarse else 2)

    def wheel(self, x, y, z, r, key="impeller", axis=2):
        ax = [X, Y, Z][axis]
        self.c(K, x, y, z, r, 0.07, axis)
        self.body(key, (x, y, z), ax, 3)
        self.m.fan(x, y, z + 0.052, r * 0.939, axis=axis, index=0, n=5, slot=S)
        self.c(C, x, y, z + 0.086, 0.261 * r, 0.062, axis, 8)
        self.body()

    def skid(self):
        w = self.w
        d = self.d
        k = self.t - 2
        b = self.b
        c = self.c
        deep = d - 0.2 - 0.13 * k
        b(K, 0, 0, 0.14, w - 0.27 - 0.115 * k, deep, 0.22, 0.13)
        b(G, 0, 0, 0.277, w - 0.29 - 0.115 * k, deep - 0.04, 0.095, 0.095)
        for s in sides:
            x = s * (w / 2 - 0.27)
            if not self.manual:
                b(G, x, 0, 0.365, 0.54, 0.735, 0.22, 0.044)
                b(K, x, 0, 0.508, 0.54, 0.614, 0.104)
            for j in [-1, 1]:
                if not self.manual:
                    b(S, x, 0.332 * j, 0.513, 0.54, 0.065, 0.132)
                    b(B, x, 0.33 * j, 0.592, 0.49, 0.06, 0.033)
                b(
                    A,
                    x - s * 0.04,
                    j * (deep / 2 - 0.142),
                    0.167,
                    0.335,
                    0.29,
                    0.334,
                    0.045,
                )
            if not self.manual:
                for i in [-1, 0, 1]:
                    c(S, x + i * 0.16, 0, 0.538, 0.027, 0.59, 1, 6)
            c(S, 0.36 * s, 0, 0.045, 0.121, 0.09, 2, 8)
        if "fuel_in" in self.sockets:
            c(C, 0, 0.4, 0.041, 0.12, 0.082, 2, 8)
        if not self.manual and "fluid_out" in self.sockets:
            c(S, 0.34, 0.5, 0.41, 0.106, 0.94, 1, 8)
            self.cylinder("couplers", B, (0.34, 0.91, 0.41), 0.144, 0.18, 10, Y)
        c(C, 0, 0, 0.035, 0.16, 0.07, 2, 8)
        # A hatch above the controls can lift off to expose the service manifold.
        y = -deep * 0.5
        b(G, 0, y + 0.12, 0.431, 0.9, 0.28, 0.34, 0.04)
        b(K, 0, y - 0.03, 0.435, 0.684, 0.046, 0.22)
        for x in [-0.24, -0.12, 0, 0.12, 0.24]:
            b(C, x, y - 0.06, 0.438, 0.055, 0.026, 0.17)
        self.body("service hatch", (0, y - 0.06, 0.55), X, 0, "rock")
        self.m.boxb(A, 0, y - 0.064, 0.448, 0.79, 0.065, 0.287, 0.045)
        b(K, -0.06, y - 0.104, 0.45, 0.47, 0.028, 0.174)
        b("Status display", -0.118, y - 0.121, 0.45, 0.291, 0.014, 0.097)
        b(K, 0, y - 0.108, 0.596, 0.782, 0.093, 0.088)
        for i in range(5):
            b("Bar", (i - 2) * 0.144, y - 0.116, 0.611, 0.129, 0.114, 0.069)
        for i in range(2):
            b(B, 0.196 + 0.08 * i, y - 0.108, 0.451, 0.047, 0.029, 0.132)
        self.body()

    def smelter(self):
        t = self.t
        k = t - 2
        b = self.b
        c = self.c
        r = 0.695 - 0.067 * k
        top = 1.71 - 0.064 * k
        for j in sides:
            x = j * (0.57 + r / 2)
            b(G, x, 0, 0.626, 1.19 - r, 0.72, 0.57, 0.08)
            b(B, x, 0, 0.902, 1.15 - r, 0.71, 0.098, 0.04)
            if j < 0:
                b(K, x, 0, 0.962, 0.39, 0.56, 0.04)
                for a in [-1, 1]:
                    b(A, x, a * 0.296, 1.015, 0.45, 0.077, 0.146, 0.023)
                for a in range(4):
                    b(S, x, (a - 1.5) * 0.118, 0.994, 0.272, 0.069, 0.068)
            else:
                b(K, x, 0, 0.964, 0.408, 0.6, 0.04)
                b(H, x, 0, 0.992, 0.367, 0.305, 0.05)
                for a in [-1, 1]:
                    b(S, x, a * 0.211, 1.011, 0.4, 0.096, 0.106)
        self.m.lathe(
            K,
            (0, 0, 0),
            [
                (0.3, r),
                (0.71, r),
                (0.91, r * 0.96),
                (top - 0.19, r * 0.89),
                (top, r * 0.68),
            ],
            16,
        )
        for z, h, rr, m in [
            (0.49, 0.235, r + 0.044, B),
            (0.712, 0.19, r + 0.012, H),
            (0.862, 0.122, r + 0.044, S),
            (0.984, 0.12, r + 0.027, C),
            (top - 0.148, 0.108, r * 0.967, B),
            (top - 0.055, 0.087, r * 0.93, A),
        ]:
            c(m, 0, 0, z, rr, h, 2, 16)
        # Separate cast uprights support the bearing, then merge into two cheeks.
        n = [8, 6, 4, 2][k]
        for i in range(n):
            a = (i + 0.5) * 360 / n
            arc = [11, 20, 38, 68][k]
            self.m.sector(
                A, (0, 0, 0.702), r - 0.03, r + 0.077, 0.43, a - arc / 2, a + arc / 2, 2
            )
        self.body("furnace collar", ZERO, Z, 1)
        nr = [8, 5, 4, 3][k]
        for i in range(nr):
            a = i * 360 / nr
            arc = (147 if t < 5 else 66) / nr
            self.m.sector(
                A if t < 4 else B,
                (0, 0, (1.035 + top - 0.201) / 2),
                r * 0.828,
                r * 1.035,
                top - 1.244,
                a - arc,
                a + arc,
                3,
            )
        if t < 5:
            c(C, 0, 0, 1.106, r * 0.958, 0.135)
        else:
            for j in range(3):
                c("Windings", 0, 0, 1.055 + j * 0.094, r + 0.008, 0.062, 2, 12)
            for i in range(3):
                a = i * tau / 3
                b(
                    S,
                    (r + 0.028) * cos(a),
                    (r + 0.028) * sin(a),
                    1.159,
                    0.067,
                    0.067,
                    0.322,
                )
        self.body()
        c(G, 0, 0, top + 0.043, r * 0.78, 0.129, 2, 16, 0.018)
        c(H, 0, 0, top + 0.111, r * (0.718 if t == 5 else 0.602), 0.022, 2, 16)
        # Fresh ore preheats under a sliding cover. Slag leaves at the lip.
        if t == 2:
            for s in sides:
                self.pipe(
                    C,
                    [
                        (s * 0.85, 0.31, 0.75),
                        (s * 0.85, 0.562, top - 0.241),
                        (s * 0.55, 0.562, top + 0.035),
                        (s * 0.24, 0.252, top + 0.035),
                    ],
                    0.061,
                )
                c(S, s * 0.85, 0.53, 1.23, 0.098, 0.075)
        elif t == 3:
            # One rigid Y-shaped casting spans both lanes on the intake side.
            b(B, -0.801, 0, 1.262, 0.274, 0.542, 0.585, 0.057)
            b(A, -0.801, 0, 1.581, 0.343, 0.452, 0.161, 0.039)
            if self.manual:
                b(G, -0.78, 0, 1.796, 0.44, 0.716, 0.255, 0.105)
                for i in range(4):
                    b(S, -0.78, (i - 1.5) * 0.148, 1.96, 0.324, 0.082, 0.096)
                self.pipe(
                    C,
                    [
                        (-0.785, 0.108, 1.782),
                        (-0.48, 0.251, 1.782),
                        (-0.274, 0.251, 1.695),
                    ],
                    0.074,
                )
            else:
                self.body("tie")
                b(G, -0.78, 1, 1.796, 0.44, 2.335, 0.255, 0.105)
                b(A, -0.78, 1, 1.954, 0.432, 2.319, 0.146, 0.068)
                b(B, -0.78, 1, 2.028, 0.258, 1.778, 0.028, 0.011)
                for a in range(9):
                    b(S, -0.78, 0.249 + 0.188 * a, 2.069, 0.315, 0.071, 0.062)
                for y in [0, 2]:
                    b(B, -0.78, y, 1.766, 0.471, 0.333, 0.371, 0.055)
                    b(A, -0.78, y, 1.995, 0.361, 0.198, 0.115, 0.024)
                    self.pipe(
                        C,
                        [
                            (-0.785, y + 0.108, 1.782),
                            (-0.48, y + 0.251, 1.782),
                            (-0.274, y + 0.251, 1.695),
                        ],
                        0.074,
                    )
                b(B, -0.746, 1, 1.187, 0.366, 0.381, 1.199, 0.063)
                for z in [0.684, 1.472]:
                    b(S, -0.746, 1, z, 0.386, 0.402, 0.092, 0.029)
            self.body()
        else:
            for s in sides:
                b(
                    A,
                    s * (r + 0.105),
                    0.427,
                    1.01,
                    0.267,
                    0.29,
                    1.346 - 0.102 * k,
                    0.082,
                )
                self.pipe(
                    C,
                    [
                        (s * (r + 0.105), 0.427, 1.325),
                        (s * (r + 0.105), 0.427, top + 0.051),
                        (s * 0.27, 0.13, top + 0.051),
                    ],
                    0.063,
                )
            if t == 4:
                for i in range(10):
                    a = i * 36
                    self.m.sector(
                        S, (0, 0, top + 0.129), 0.32, 0.482, 0.085, a, a + 24, 1, 0.006
                    )
            else:
                # The slotted annulus stays completely outside the incandescent opening.
                for s in sides:
                    b(S, 0.514 * s, -0.064, top + 0.114, 0.092, 1.199, 0.103, 0.021)
                    b(A, 0.514 * s, -0.604, top + 0.144, 0.164, 0.156, 0.181, 0.027)
                    b(B, 0.514 * s, 0.338, top + 0.079, 0.219, 0.222, 0.187, 0.043)
                self.body("lift cover", ZERO, Y, 0.109, "shuttle")
                for i in range(12):
                    a = i * 360 / 12
                    self.m.sector(
                        S if i % 2 else A,
                        (0, 0, top + 0.164),
                        0.367,
                        0.504,
                        0.126,
                        a,
                        a + 21,
                        1,
                        0.015,
                    )
                for s in sides:
                    self.pipe(
                        B,
                        [
                            (s * 0.421, -0.214, top + 0.206),
                            (s * 0.421, -0.214, top + 0.346),
                            (s * 0.421, 0.153, top + 0.346),
                            (s * 0.421, 0.153, top + 0.206),
                        ],
                        0.041,
                    )
                self.body()
                for side in sides:
                    b(S, 0.624, side * 0.108, 1.217, 0.425, 0.051, 0.152, 0.012)
                b(G, 0.624, 0, 1.163, 0.425, 0.21, 0.051)
                self.body("tap stream", (0.811, 0, 1.215), Z, 0, "rock")
                self.pipe(
                    "Pour",
                    [(0.417, 0, 1.215), (0.811, 0, 1.215), (0.811, 0, 1.019)],
                    0.068,
                )
                self.body()
        if t != 5:
            self.pipe(
                C,
                [(0, -r + 0.05, 0.643), (0, -r - 0.104, 0.643), (0, -r - 0.104, 0.552)],
                0.061,
            )
        if t < 5:
            self.wheel(-0.798, 0.558, 0.984, 0.153)
        else:
            self.body("impeller", (-0.798, 0.558, 0.984), Z, 2)
            c(K, -0.798, 0.558, 0.984, 0.163, 0.055, 2, 8)
            b(S, -0.798, 0.558, 1.025, 0.067, 0.259, 0.055)
            b(S, -0.798, 0.558, 1.025, 0.259, 0.067, 0.055)
            self.body()
        c(B, -0.798, 0.558, 0.636, 0.175, 0.674)
        if t == 2:
            self.wheel(0.798, 0.558, 0.984, 0.153, "second pump")
            c(B, 0.798, 0.558, 0.636, 0.175, 0.674)
        else:
            self.body("mould roller", (0.847, 0, 0.988), Y, -2)
            self.c(S, 0.847, 0, 0.988, 0.065, 0.37, 1, 6)
            self.body()

    def arm(self, x, y, s, h):
        k = self.t - 2
        b = self.b
        c = self.c
        c(G, x, y, 0.518, 0.244, 0.434)
        c(B, x, y, 0.721, 0.256, 0.115)
        self.body("weld arm " + str(s), (x, y, 0), Z, -s * 0.253, "rock")
        u = x + s * (0.177 if k == 3 else 0.247 - 0.105 * k)
        end = (
            0.929 if self.name == "fabricator_lg" else x * (0.412 if k == 3 else 0.157)
        )
        joints = [(x, y, 0.806), (u, y, h), (end, y, h - 0.235)]
        for a, o in zip(joints, joints[1:]):
            self.pipe(A, [a, o], 0.166)
            self.pipe(
                "Tool collar" if k == 3 else B,
                [(a[0], y - 0.109, a[2]), (o[0], y - 0.109, o[2])],
                0.091 if k == 3 else 0.066,
            )
        for i, (a, y, z) in enumerate(joints):
            c("Bearing", a, y, z, 0.171, 0.336, 1)
            c("Tool collar" if k == 3 else S, a, y - 0.186, z, 0.135, 0.058, 1)
            c(B, a, y - 0.233, z, 0.076, 0.04, 1, 6)
        self.pipe(
            C,
            [
                (x, y + 0.096, 0.737),
                (u + s * 0.176, y + 0.134, h + 0.113),
                (end, y + 0.134, h - 0.085),
                (end, y + 0.046, h - 0.423),
            ],
            0.044,
        )
        c(S, end, y, h - 0.517, 0.095, 0.354)
        c("Torch", end, y, h - 0.722, 0.044, 0.084)
        if k == 0:
            self.pipe(
                S,
                [
                    (x + 0.142 * s, y - 0.11, 0.814),
                    (u + 0.136 * s, y - 0.11, h - 0.065),
                ],
                0.053,
            )
            for z in [0.907, h - 0.137]:
                c(B, x, y, z, 0.097, 0.378, 1, 8)
        if k == 1:
            b(B, x, y, 1.127, 0.399, 0.384, 0.448, 0.077)
            self.pipe(S, [(x, y - 0.18, 0.947), (u, y - 0.18, h - 0.149)], 0.086)
            self.pipe(
                A, [(x + s * 0.166, y, 0.921), (u + s * 0.041, y, h - 0.166)], 0.115
            )
        if k == 2:
            b(B, (u + end) / 2, y, h - 0.084, abs(u - end) * 0.713, 0.371, 0.261, 0.063)
            for i in range(3):
                b(S, (u + end) / 2 + (i - 1) * 0.144, y, h + 0.061, 0.079, 0.308, 0.044)
        if k == 3:
            b(A, u, y, h + 0.064, 0.259, 0.389, 0.334, 0.067)
            self.pipe(
                B,
                [
                    (u - 0.099, y - 0.149, h + 0.128),
                    (u - 0.099, y - 0.149, h + 0.316),
                    (u + 0.099, y - 0.149, h + 0.316),
                    (u + 0.099, y - 0.149, h + 0.128),
                ],
                0.035,
            )
            b(B, end, y, h - 0.492, 0.264, 0.257, 0.227, 0.035)
            c(C, end, y - 0.146, h - 0.492, 0.065, 0.054, 1)
            for i in range(4):
                b(S, u, y - 0.191, h - 0.278 - i * 0.091, 0.228, 0.071, 0.049, 0.012)
                c(C, end, y, h - 0.351 - i * 0.056, 0.127, 0.031, 2, 10)
            self.pipe(
                S,
                [
                    (x + s * 0.121, y - 0.112, 0.833),
                    (u + s * 0.135, y - 0.112, h - 0.06),
                ],
                0.062,
            )
            self.pipe(
                G,
                [
                    (x + s * 0.121, y - 0.112, 0.833),
                    (u + s * 0.128, y - 0.112, h - 0.452),
                ],
                0.086,
            )
            self.pipe(
                C,
                [
                    (u, y - 0.084, h + 0.034),
                    (u, y - 0.258, h + 0.107),
                    (end, y - 0.258, h - 0.13),
                    (end, y - 0.018, h - 0.328),
                ],
                0.026,
            )
            for j in sides:
                b(A, end + j * 0.115, y, h - 0.592, 0.054, 0.205, 0.201, 0.016)
                c(S, end + j * 0.114, y - 0.118, h - 0.586, 0.043, 0.059, 1, 6)
        self.body()

    def assembler(self):
        k = self.t - 2
        b = self.b
        c = self.c
        b(G, 0, 0, 0.442, 2.131, 0.903, 0.285, 0.083)
        r = 0.543 - 0.035 * k
        c(B, 0, 0, 0.654, r + 0.053, 0.156, 2, 20, 0.025)
        self.body("index chuck", ZERO, Z, 1)
        c(S, 0, 0, 0.742, r, 0.091, 2, 20)
        for j in range(6):
            a = j * pi / 3
            c(K, 0.76 * r * cos(a), 0.76 * r * sin(a), 0.833, 0.085, 0.152, 2, 6)
        c("Workpiece", 0, 0, 0.84, 0.24, 0.141, 2, 8)
        c(G, 0, 0, 0.927, 0.169, 0.063, 2, 8)
        self.body()
        for s in sides:
            self.arm(
                s * (0.783 - 0.062 * k),
                -s * (0.224 - 0.024 * k),
                s,
                2.039 - 0.079 * k - 0.109 * s,
            )
        if k == 3:
            self.body("tool magazine", (0, 0.438, 1.112), Z, -1)
            c(G, 0, 0.438, 1.14, 0.282, 0.154, 2, 12, 0.022)
            for j in range(6):
                a = tau * j / 6
                px = 0.222 * cos(a)
                py = 0.438 + 0.222 * sin(a)
                c(S, px, py, 1.277, 0.058, 0.241, 2, 8)
                c(C, px, py, 1.39, 0.036, 0.072, 2, 6)
            self.body()
        if k == 1:
            # Rear cast bridge. Its high tool pockets stay out of the sweeps of both wrists.
            b(B, 0, 0.616, 1.652, 1.504, 0.257, 0.261, 0.063)
            for s in sides:
                b(A, s * 0.619, 0.608, 1.016, 0.209, 0.223, 1.433, 0.047)
                b(G, s * 0.619, 0.614, 1.692, 0.248, 0.301, 0.271, 0.041)
                self.pipe(
                    C,
                    [
                        (s * 0.633, 0.658, 0.648),
                        (s * 0.473, 0.688, 0.863),
                        (s * 0.473, 0.688, 1.651),
                    ],
                    0.04,
                )
            for j in range(4):
                q = (j - 1.5) * 0.292
                c("Tool collar", q, 0.608, 1.855, 0.129, 0.232, 2, 10)
                c(G, q, 0.608, 1.945, 0.132, 0.044, 2, 10)
                c(C, q, 0.608, 2.076, 0.093, 0.218, 2, 8)
                b(A, q, 0.467, 1.66, 0.129, 0.108, 0.221, 0.029)
        if k >= 2:
            b(B, 0, 0.489, 0.931, 1.277 - 0.114 * k, 0.239, 0.233, 0.066)
            if k != 3:
                for i in range(4):
                    c(S, (i - 1.5) * 0.223, 0.484, 1.112, 0.069, 0.196)
            if k == 2:
                self.wheel(0, 0.482, 1.275, 0.161, "tool carousel")

    def press(self):
        k = self.t - 2
        b = self.b
        c = self.c
        h = 2.041 - 0.09 * k
        w = 1.04 - 0.088 * k
        d = 0.626 - 0.052 * k
        b(G, 0, 0, 0.454, 3.04 - 0.164 * k, 2 * d + 0.276, 0.275, 0.099)
        b(S, 0, 0, 0.641, 1.59 - 0.11 * k, 1.04, 0.147, 0.066)
        b(K, 0, 0, 0.76, 1.32 - 0.08 * k, 0.875, 0.102, 0.04)
        b(H, 0, 0, 0.847, 2.08, 0.56, 0.084)
        for s in sides:
            for i in range(4):
                x = s * (0.84 + 0.164 * i)
                c(S, x, 0, 0.682, 0.074, 0.773, 1, 8)
                b(B, x, -0.394, 0.635, 0.147, 0.112, 0.224)
            if k == 0:
                for f in sides:
                    c(S, s * w, f * d, (h + 0.48) / 2, 0.118, h - 0.38)
                    for z in [0.734, h - 0.224, h + 0.065]:
                        c(A, s * w, f * d, z, 0.189, 0.211, 2, 8)
                    c(G, s * w, f * d, h + 0.209, 0.124, 0.139, 2, 6)
            elif k == 1:
                for f in sides:
                    b(A, s * w, f * d, h / 2 + 0.25, 0.329, 0.313, h - 0.33, 0.089)
                    b(B, s * w, f * d, h - 0.211, 0.391, 0.353, 0.225, 0.06)
                    b(S, s * (w - 0.165), f * d, h / 2 + 0.228, 0.079, 0.134, h - 0.42)
            else:
                for f in sides:
                    b(B, s * w, f * d, h / 2 + 0.241, 0.238, 0.193, h - 0.338, 0.06)
                    b(S, s * w, f * (d + 0.104), h / 2 + 0.241, 0.128, 0.042, h - 0.398)
                b(A, s * w, 0, h - 0.165, 0.427, d * 2 + 0.31, 0.433, 0.124)
                b(A, s * w, 0, 0.684, 0.399, d * 2 + 0.287, 0.22, 0.078)
            self.pipe(
                C,
                [
                    (s * (w + 0.183), d, 0.518),
                    (s * (w + 0.183), d, h + 0.178),
                    (s * 0.29, d, h + 0.178),
                    (s * 0.29, 0.206, h + 0.15),
                ],
                0.054,
            )
        if k == 3:
            b(G, 0, 0, h, 2 * w + 0.366, 2 * d + 0.248, 0.191, 0.073)
            for s in sides:
                b(A, s * 0.607, 0, h + 0.094, 0.397, 2 * d + 0.278, 0.251, 0.081)
                b(S, s * 0.402, -0.049, h + 0.189, 0.087, 2 * d + 0.468, 0.159, 0.021)
                self.pipe(
                    C,
                    [
                        (s * 0.297, -0.065, h + 0.317),
                        (s * 0.297, -0.297, h + 0.421),
                        (s * 0.297, -0.589, h + 0.421),
                        (s * 0.297, -0.589, h + 0.242),
                    ],
                    0.049,
                )
                b(B, s * 0.405, -0.594, h + 0.093, 0.192, 0.148, 0.289, 0.027)
        else:
            b(A, 0, 0, h, 2 * w + 0.366, 2 * d + 0.267, 0.282, 0.09)
        if k == 2:
            for s in sides:
                for i in range(4):
                    b(
                        S,
                        s * 0.733,
                        (i - 1.5) * 0.248,
                        h + 0.165,
                        0.306,
                        0.122,
                        0.096,
                        0.028,
                    )
        b(K, 0, -d - 0.142, h, 0.995, 0.046, 0.177)
        for i in range(6):
            b(C, (i - 2.5) * 0.148, -d - 0.173, h, 0.076, 0.024, 0.131)
        for x in [-0.419, 0.419] if k == 1 else [0]:
            r = 0.319 if k == 1 else 0.526 - 0.027 * k
            c(G, x, 0, h + 0.194, r, 0.195, 2, 14, 0.025)
            c(B, x, 0, h + 0.304, r * 0.84, 0.073)
            c("Bearing", x, 0, h + 0.35, r * 0.54, 0.038)
            if k >= 2:
                # Stroke visible through centre of the cap
                c(K, x, 0, h + 0.379, r * 0.339, 0.032)
                self.body("stem", ZERO, Z, -0.169, "press")
                c(S, x, 0, h + 0.388, r * 0.229, 0.394, 2, 10)
                c("Bearing", x, 0, h + 0.59, r * 0.289, 0.063, 2, 10)
                self.body()
                if k == 3:
                    for a in sides:
                        for j in range(5):
                            b(
                                S,
                                0.637 * a,
                                (j - 2) * 0.171,
                                h + 0.264,
                                0.263,
                                0.082,
                                0.078,
                            )
                        self.pipe(
                            C,
                            [
                                (0.649 * a, 0.408, h + 0.213),
                                (0.649 * a, 0.582, h + 0.372),
                                (0.186 * a, 0.582, h + 0.372),
                                (0.186 * a, 0.303, h + 0.303),
                            ],
                            0.044,
                        )
                    self.body("pressure wheel", (x, 0, h + 0.436), Z, 2)
                    for j in range(8):
                        self.m.sector(
                            C,
                            (x, 0, h + 0.436),
                            0.169,
                            0.298,
                            0.059,
                            j * 45,
                            j * 45 + 29,
                            1,
                        )
                    self.body()
            self.m.bolts((x, 0, h + 0.362), r * 0.729, 6, 0.039, 0.046, S)
            c(K, x, 0, h - 0.206, r * 0.732, 0.304)
            self.body("ram", ZERO, Z, -0.239, "press")
            c(S, x, 0, (h + 1.27) / 2, r * 0.637, h - 1.146)
            self.body()
        self.body("ram", ZERO, Z, -0.239, "press")
        b(G, 0, 0, 1.305, 1.51 - 0.108 * k, 1.038, 0.253, 0.07)
        b("Bearing", 0, 0, 1.182, 1.304 - 0.087 * k, 0.868, 0.102, 0.034)
        b(B, 0, -0.514, 1.315, 1.113 - 0.08 * k, 0.082, 0.154, 0.024)
        if k == 3:
            for s in sides:
                b(S, s * 0.421, -0.099, 1.203, 0.087, 1.11, 0.099)
                self.pipe(
                    C,
                    [
                        (s * 0.32, -0.465, 1.203),
                        (s * 0.32, -0.649, 1.203),
                        (s * 0.167, -0.649, 1.203),
                        (s * 0.167, -0.465, 1.203),
                    ],
                    0.03,
                )
        self.body()

    def crystal(self):
        self.refinery()

    def refinery(self):
        k = self.t - 2
        b = self.b
        c = self.c
        high = 2.274 - 0.124 * k
        # Welded vapour trees give way to a common reflux head, then an annular separator.
        tanks = [
            [
                (-0.627, 0.016, 0.303, 1.67),
                (0.015, 0.169, 0.306, high),
                (0.658, 0.037, 0.284, 1.26),
            ],
            [(-0.518, 0.11, 0.373, high - 0.397), (0.327, 0.129, 0.397, high)],
            [(-0.35, 0.131, 0.446, high), (0.421, 0.11, 0.308, high - 0.48)],
            [(0, 0.094, 0.535, high)],
        ][k]
        for i, (x, y, r, h) in enumerate(tanks):
            self.m.lathe(
                A if i != 1 or k > 0 else S,
                (x, y, 0),
                [
                    (0.308, r * 0.78),
                    (0.479, r),
                    (h - 0.158, r),
                    (h - 0.041, r * 0.772),
                    (h, r * 0.514),
                ],
                12,
            )
            for z in [0.519, h - 0.217]:
                c(B, x, y, z, r + 0.026, 0.139)
            for j in range(3 if k < 2 else 5):
                c(
                    S,
                    x,
                    y,
                    0.755 + j * (h - 1.176) / (2 if k < 2 else 4),
                    r + 0.021,
                    0.036,
                )
            c("Bearing", x, y, h + 0.026, 0.161, 0.127)
            if k == 3:
                # A removable plate pack behind windows, held between two upright rails
                for j in range(4):
                    a = 90 * j
                    self.m.sector(
                        G, (x, y, 1.103), r + 0.024, r + 0.046, 0.816, a + 7, a + 52, 2
                    )
                    for m in (0, 2) if self.far and self.crystal_head else range(3):
                        self.m.sector(
                            C,
                            (x, y, 0.792 + 0.288 * m),
                            r + 0.047,
                            r + 0.069,
                            0.076,
                            a + 8,
                            a + 51,
                            2,
                        )
                for ss in sides:
                    self.pipe(
                        S,
                        [
                            (x + ss * 0.449, y - 0.303, 1.635),
                            (x + ss * 0.449, y - 0.303, h + 0.258),
                            (x + ss * 0.449, y + 0.262, h + 0.258),
                            (x + ss * 0.449, y + 0.262, h - 0.252),
                        ],
                        0.049,
                    )
                    b(B, x + ss * 0.459, y - 0.311, 1.148, 0.114, 0.105, 1.004, 0.032)
                    b(S, x + ss * 0.459, y - 0.364, 1.164, 0.062, 0.041, 0.882)
                self.body("reflux wheel", (x, y, h + 0.167), Z, -1)
                for j in range(10):
                    self.m.sector(
                        B if j % 2 else S,
                        (x, y, h + 0.167),
                        0.33,
                        0.432,
                        0.078,
                        j * 36,
                        j * 36 + 24,
                        1,
                    )
                self.body()
            b(K, x, y - r, (h + 0.302) * 0.5, 0.156, 0.075, h - 0.639)
            b(L, x, y - r - 0.042, (h + 0.37) * 0.5, 0.067, 0.024, h - 0.812)
            if k < 2:
                self.pipe(
                    C,
                    [
                        (x, y, h),
                        (x, y, high + 0.216),
                        (0, 0.476, high + 0.216),
                        (0, 0.476, 0.531),
                    ],
                    0.066,
                )
            elif k == 2:
                self.pipe(
                    C,
                    [(x, y, h), (x, y, high + 0.159), (0, 0.177, high + 0.159)],
                    0.079,
                )
            else:
                for s in sides:
                    self.pipe(
                        C,
                        [
                            (s * 0.33, 0.09, h - 0.056),
                            (s * 0.606, 0.09, h - 0.056),
                            (s * 0.606, 0.09, 0.573),
                            (0, 0.09, 0.573),
                        ],
                        0.067,
                    )
                self.wheel(0, y, h + 0.1, 0.329, "reflux pump")
        if k == 1:
            b(B, 0, 0.14, high + 0.104, 1.29, 0.428, 0.173, 0.064)
        if k >= 2:
            x = 0.755 if k == 2 else -0.777
            b(B, x, 0.407, 1.009, 0.328, 0.346, 1.339, 0.061)
            for j in range(7):
                b(S, x, 0.416, 0.581 + 0.149 * j, 0.422, 0.408, 0.05)
            self.pipe(
                C, [(x, 0.406, 1.654), (x, 0.406, 1.79), (0.041, 0.406, 1.79)], 0.059
            )
        y = -0.514 + 0.019 * k
        z = 0.748
        if self.crystal_head:
            y = -0.673
            b(B, 0, y, 0.682, 1.565, 0.394, 0.415, 0.053)
            if k > 0:
                for a in sides:
                    b(
                        "Bearing",
                        a * (0.603 - 0.06 * k),
                        y - 0.098,
                        1.425,
                        0.257,
                        0.185,
                        0.236,
                    )
                    if k == 3:
                        self.pipe(
                            C,
                            [
                                (a * 0.519, y, 0.936),
                                (a * 0.658, y - 0.164, 1.111),
                                (a * 0.658, y - 0.145, 1.531),
                                (a * 0.421, y - 0.03, 1.531),
                            ],
                            0.039,
                        )
                        c(S, a * 0.421, y - 0.184, 1.412, 0.119, 0.056, 1, 8)
                    elif k == 2:
                        c(S, a * 0.481, y - 0.161, 1.415, 0.081, 0.148, 1, 8)
            self.body("lap", (0.005, y, 0.932), Z, 2)
            c(S, 0, y, 0.929, 0.303, 0.108, 2, 16)
            c(K, 0, y, 0.991, 0.258, 0.038)
            for i in range(4):
                c(
                    C,
                    0.204 * cos(pi * i / 2),
                    y + 0.204 * sin(pi * i / 2),
                    1.029,
                    0.04,
                    0.058,
                    2,
                    6,
                )
            self.body("seed index", (0, y, 1.141), Z, -1)
            self.m.lathe(
                L,
                (0, y, 0),
                [(1.014, 0.092), (1.136, 0.218), (1.521, 0.196), (1.689, 0.036)],
                6,
            )
            self.body()
            for s in sides:
                x = s * (0.603 - 0.06 * k)
                b(A, x, y, 1.128, 0.193, 0.211, 0.673, 0.047)
                c(B, x, y, 1.428, 0.152, 0.23, 1)
                self.body("lap feed " + str(s), ZERO, X, -s * 0.069, "press")
                self.pipe(
                    C,
                    [(x, y, 1.42), (s * 0.298, y, 1.42), (s * 0.196, y, 1.252)],
                    0.043,
                )
                self.body()
            return
        span = 1.407 - 0.102 * k
        for s in sides:
            b(B, s * span * 0.45, y, 0.517, 0.169, 0.364, 0.379, 0.038)
        self.body("condenser", (0, y, z), X, 2)
        c(G, 0, y, z, 0.204, span, 0, 12)
        for i in range(5):
            x = (i - 2) * span * 0.201
            c(S, x, y, z, 0.229, 0.079, 0, 10)
            b(C, x, y - 0.201, z + 0.086, 0.109, 0.094, 0.083)
        self.body()
        for s in sides:
            self.pipe(
                C,
                [
                    (s * span * 0.48, y, z),
                    (s * 0.854, y, z),
                    (s * 0.854, 0.064, z),
                    (s * 0.34, 0.064, z),
                ],
                0.065,
            )

    def layup(self):
        k = self.t - 2
        b = self.b
        c = self.c
        b(G, 0, 0, 0.434, 3.055 - 0.14 * k, 1.331 - 0.093 * k, 0.267, 0.09)
        q = 1.116 - 0.086 * k
        d = 0.61 - 0.046 * k
        span = 2 * d
        self.body("tow spools", (-q, 0, 1.028), Y, 1)
        for i in range(3):
            y = (i - 1) * span / 3
            c(K, -q, y, 1.028, 0.283, span / 3, 1, 16)
            for s in sides:
                c(A, -q, y + s * span / 6, 1.028, 0.332, 0.043, 1)
        c(B, -q, 0, 1.028, 0.128, span + 0.25, 1, 8)
        b(C, -q + 0.065, -d - 0.133, 1.028, 0.094, 0.038, 0.067)
        self.body()
        for i in range(3):
            y = (i - 1) * span / 3
            self.pipe(C, [(-q, y, 1.29), (-0.365, y, 0.641)], 0.031)
            b(B, 0.39, y, 0.61, 1.861, span / 3 - 0.031, 0.068)
        for s in sides:
            b(B, -q, s * (d + 0.021), 0.74, 0.131, 0.093, 0.638, 0.03)
        for i, (x, r) in enumerate(
            [
                [(-0.432, 0.143), (0.142, 0.229), (0.792, 0.309)],
                [(-0.319, 0.197), (0.454, 0.356)],
                [(-0.188, 0.252), (0.546, 0.275)],
                [(0.226, 0.371)],
            ][k]
        ):
            z = 0.646 + r
            self.body("nip roller" + str(i), (x, 0, z), Y, -2)
            c("Bearing", x, 0, z, r, span, 1, 16)
            if k == 3:
                for j in range(7):
                    c(C if j % 2 else K, x, (j - 3) * 0.117, z, r + 0.011, 0.034, 1, 12)
                for j in range(6):
                    a = j * tau / 6
                    c(
                        S,
                        x + cos(a) * r * 0.739,
                        -d - 0.067,
                        z + sin(a) * r * 0.739,
                        0.034,
                        0.089,
                        1,
                        6,
                    )
            for s in sides:
                c(B, x, s * d, z, r + 0.028, 0.105, 1)
                c(C, x, s * (d + 0.136), z, r * 0.535, 0.116, 1, 8)
                b(K, x + r * 0.234, s * (d + 0.199), z, 0.067, 0.019, 0.065)
            self.body()
            for s in sides:
                b(A, x, s * (d + 0.07), z - 0.087, r + 0.069, 0.14, 2 * r + 0.281, 0.04)
        for s in sides:
            b(B, q, s * d, 0.792, 0.159, 0.156, 0.75, 0.04)
        b(A, q, 0, 1.167, 0.249, span + 0.159, 0.186, 0.058)
        b(L, q, 0, 1.052, 0.114, span, 0.057)
        if k >= 1:
            self.pipe(
                C,
                [
                    (-q, 0.25, 0.711),
                    (-q, 0.25, 0.44),
                    (q, 0.277, 0.44),
                    (q, 0.277, 1.25),
                ],
                0.039,
            )
            b(G, 0.27, 0.047, 1.479, 0.86 - 0.077 * k, span + 0.12, 0.18, 0.051)
            for s in sides:
                b(A, 0.27, s * d, 1.242, 0.167, 0.177, 0.585, 0.034)
            if k == 3:
                for j in sides:
                    self.wheel(0.27, j * 0.236, 1.596, 0.199, "cure blower " + str(j))
                    self.pipe(
                        C,
                        [
                            (0.26, j * 0.344, 1.462),
                            (0.48, j * 0.344, 1.633),
                            (0.694, j * 0.344, 1.633),
                            (0.694, j * 0.344, 0.53),
                        ],
                        0.047,
                    )
                    for i in range(4):
                        b(S, 0.647, j * 0.34, 0.786 + i * 0.136, 0.277, 0.261, 0.063)
            else:
                self.wheel(0.27, 0, 1.598, 0.228, "cure blower")
            if k >= 2:
                for i in range(4):
                    b(S, 0.26, (i - 1.5) * 0.215, 1.349, 0.444, 0.072, 0.084)
                if k == 2:
                    for j in sides:
                        b(A, 0.275, j * 0.412, 1.576, 0.746, 0.179, 0.266, 0.045)
                        for i in range(4):
                            b(
                                C,
                                0.038 + i * 0.151,
                                j * 0.412,
                                1.736,
                                0.071,
                                0.183,
                                0.069,
                            )
                        self.pipe(
                            S,
                            [
                                (0.596, j * 0.406, 1.507),
                                (0.838, j * 0.406, 1.43),
                                (0.838, j * 0.406, 0.786),
                            ],
                            0.056,
                        )
            if k == 3:
                for s in sides:
                    self.pipe(
                        C,
                        [
                            (s * 0.246 + 0.226, -d, 0.862),
                            (s * 0.246 + 0.226, -d - 0.189, 0.862),
                            (s * 0.246 + 0.226, -d - 0.189, 1.222),
                            (s * 0.246 + 0.226, -d, 1.222),
                        ],
                        0.033,
                    )

    def mill(self):
        k = self.t - 2
        b = self.b
        c = self.c
        h = [1.753, 1.93, 1.666, 1.529][k]
        # Two exposed ways carry the work. Leave the chuck clear from above.
        for side in sides:
            b(B, 0, 0.044 + side * 0.289, 0.423, 1.18 - 0.073 * k, 0.138, 0.217, 0.043)
            c(S, 0, 0.044 + side * 0.289, 0.549, 0.058, 1.109 - 0.059 * k, 0, 8)
        self.body("cross slide", ZERO, X, 0.219, "shuttle")
        b(G, 0, -0.131, 0.599, 0.714, 0.823, 0.093, 0.029)
        for i in range(5):
            b(S, (i - 2) * 0.135, -0.131, 0.661, 0.096, 0.742, 0.054)
        b("Workpiece", 0, -0.238, 0.764, 0.272, 0.303, 0.187, 0.023)
        self.body()
        if k != 3:
            x = -0.073 if k == 1 else 0.073
            b(B, x, 0.446, (h + 0.252) / 2, 0.457, 0.331, h - 0.213, 0.067)
            for side in sides:
                c(S, x + side * 0.196, 0.224, (h + 0.358) / 2, 0.053, h - 0.362)
            b(A, x, 0.269, h - 0.109, 0.437, 0.538, 0.272, 0.044)
            b(G, x, 0.038, h - 0.203, 0.289, 0.257, 0.146)
            for side in sides:
                self.pipe(
                    C,
                    [
                        (x + side * 0.173, 0.51, 0.613),
                        (x + side * 0.256, 0.51, h + 0.068),
                        (x + side * 0.256, 0.137, h + 0.068),
                        (x + side * 0.256, -0.116, 1.236),
                    ],
                    0.039,
                )
            if k == 1:
                b(B, 0.32, 0.327, 1.476, 0.773, 0.189, 0.232, 0.037)
                b(A, 0.57, 0.102, 1.508, 0.245, 0.591, 0.226, 0.036)
                for j in range(3):
                    c(C, 0.579, 0.269 - j * 0.166, 1.681, 0.068, 0.165, 2, 7)
                    c(S, 0.579, 0.269 - j * 0.166, 1.337, 0.059, 0.186, 2, 7)
            elif k == 2:
                b(B, -0.334, 0.395, 1.339, 0.604, 0.216, 0.171, 0.029)
                self.body("tool carousel", (-0.496, 0.163, 1.421), Z, -1)
                c(B, -0.496, 0.163, 1.421, 0.311, 0.102, 2, 16)
                for i in range(6):
                    a = tau * i / 6
                    u = -0.496 + 0.21 * cos(a)
                    v = 0.163 + 0.21 * sin(a)
                    c(S, u, v, 1.446, 0.071, 0.167, 2, 8)
                    c(C, u, v, 1.563, 0.047, 0.123, 2, 7)
                self.body()
            self.body("quill", ZERO, Z, -0.077, "press")
            c("Bearing", x, -0.059, h - 0.214, 0.186, 0.253, 2, 10)
            c(B, x, -0.059, h - 0.073, 0.21, 0.082)
            c(S, x, -0.059, (h + 0.792) / 2, 0.129, h - 1.14)
            c(C, x, -0.059, 1.088, 0.163, 0.074, 2, 10)
            self.body("spindle", (x, -0.059, 0), Z, 3)
            c(S, x, -0.059, 1.013, 0.108, 0.186, 2, 8)
            for ss in sides:
                b(C, x + ss * 0.121, -0.059, 1.031, 0.057, 0.081, 0.136)
            c("Torch", x, -0.059, 0.905, 0.046, 0.11, 2, 6)
            b(S, x, -0.059, h - 0.011, 0.319, 0.073, 0.075)
            self.body()
        else:
            for side in sides:
                x = 0.513 * side
                b(A, x, 0.147, 0.932, 0.237, 0.398, 1.2, 0.053)
                b(B, x, 0.068, 1.273, 0.304, 0.483, 0.411, 0.05)
                for i in range(4):
                    b(S, x, 0.119, 1.411 + i * 0.06, 0.328, 0.362, 0.035)
                self.pipe(
                    C,
                    [
                        (x, 0.296, 0.53),
                        (x + 0.13 * side, 0.296, 1.419),
                        (x + 0.13 * side, -0.214, 1.419),
                        (x, -0.271, 1.224),
                    ],
                    0.047,
                )
                self.body(
                    "quill" if side == 1 else "counter quill",
                    ZERO,
                    X,
                    -side * 0.079,
                    "press",
                )
                c("Bearing", x, -0.236, 1.057, 0.188, 0.29, 0, 12)
                c(A, x + side * 0.141, -0.236, 1.057, 0.208, 0.071, 0, 12)
                c(B, x - side * 0.142, -0.236, 1.057, 0.167, 0.067, 0, 12)
                self.body("spindle " + str(side), (x, -0.236, 1.057), X, side * 3)
                c(S, side * 0.274, -0.236, 1.057, 0.116, 0.178, 0, 10)
                c("Torch", side * 0.146, -0.236, 1.057, 0.042, 0.088, 0, 7)
                for j in range(4):
                    a = j * tau / 4
                    b(
                        C,
                        side * 0.289,
                        -0.236 + 0.103 * cos(a),
                        1.057 + 0.103 * sin(a),
                        0.139,
                        0.056,
                        0.056,
                    )
                self.body()
                b(B, x, -0.268, 1.323, 0.137, 0.238, 0.197)
                self.pipe(
                    S,
                    [
                        (x, -0.277, 1.413),
                        (x, -0.482, 1.413),
                        (x, -0.482, 1.193),
                        (x, -0.297, 1.193),
                    ],
                    0.035,
                )
            self.wheel(0, 0.412, 0.852, 0.195, "tool carousel")
            c(B, 0, 0.412, 0.567, 0.225, 0.486)
        self.body("spray", ZERO, Z, 0, "rock")
        for side in sides:
            for j in range(2):
                self.pipe(
                    L,
                    [
                        (side * (0.465 if k == 3 else 0.228), -0.144 - j * 0.08, 1.235),
                        (side * 0.058, -0.23 - 0.06 * j, 0.861),
                    ],
                    0.014,
                )
        self.body()

    def gantry(self):
        k = self.t - 2
        b = self.b
        c = self.c
        h = 2.354 - 0.113 * k
        w = 1.041 - 0.097 * k
        b(G, 0, 0, 0.453, 4.066 - 0.201 * k, 2 * w + 0.196, 0.289, 0.061)
        for i in range(11):
            b(S, (i - 5) * 0.32, 0, 0.621, 0.253, 2 * w - 0.28, 0.073)
        for s in sides:
            b(B, 0, s * w, 0.672, 4.19 - 0.158 * k, 0.194, 0.172, 0.037)
            c(S, 0, s * w, 0.781, 0.076, 4.19 - 0.158 * k, 0, 8)
        self.body("portal carriage", ZERO, X, 0.845, "shuttle")
        x = -0.426
        for s in sides:
            b(B, x, s * w, 0.914, 1.06 - 0.13 * k, 0.411, 0.272, 0.076)
            b(A, x, s * w, (h + 0.959) / 2, 0.348 + 0.02 * k, 0.354, h - 0.932, 0.084)
            b(B, x, s * w, h, 0.656, 0.468, 0.448, 0.084)
            for j in sides:
                if k == 0:
                    self.pipe(
                        C,
                        [(x + j * 0.436, s * w, 0.938), (x + j * 0.122, s * w, 1.718)],
                        0.092,
                    )
                c(
                    S,
                    x + j * (0.346 - 0.053 * k),
                    s * (w + 0.21),
                    0.891,
                    0.098,
                    0.092,
                    1,
                )
            b(G, x, s * (w + 0.176), (h + 1.059) / 2, 0.168, 0.048, h - 1.223)
        # A visible outboard rotary tool table. The twin mill has two carriages,
        # with one turret facing the intake and one facing the exit.
        for n in range(2 if k == 2 else 1):
            xx = x + (0.962 * n - 0.429 if k == 2 else 0)
            if k == 2:
                for ss in sides:
                    b(A, xx, ss * w, 1.506, 0.178, 0.308, 1.182, 0.032)
                    b(B, xx, ss * w, h, 0.39, 0.387, 0.368, 0.039)
                    b(G, xx, ss * w, 0.891, 0.415, 0.391, 0.168, 0.026)
            depth = [0.466, 1.044, 0.317, 0.446][k]
            b(B if k == 3 else S, xx, 0, h, depth, 2 * w, 0.291, 0.054)
            b(B if k != 2 else A, xx, 0, h + 0.022, depth + 0.159, 0.805, 0.379, 0.068)
            for i in range(5):
                b(S, xx, (i - 2) * 0.122, h + 0.229, depth - 0.038, 0.073, 0.061)
            side = -1 if not n else 1
            dx = xx + side * (depth * 0.5 + 0.347)
            b(G, (xx + dx) / 2, 0, h - 0.225, abs(dx - xx) + 0.157, 0.311, 0.195, 0.036)
            c(C, dx, 0, h - 0.263, 0.147, 0.182, 2, 8)
            self.body("tool dial " + str(n), (dx, 0, h - 0.448), Z, 2 * side)
            c(B, dx, 0, h - 0.448, 0.384, 0.226, 2, 14, 0.031)
            for i in range(5):
                a = i * tau / 5
                u = dx + 0.289 * cos(a)
                y = 0.289 * sin(a)
                c(G, u, y, h - 0.645, 0.071, 0.301, 2, 8)
                c(L, u, y, h - 0.816, 0.038, 0.071, 2, 6)
                c(S if i else C, u, y, h - 0.314, 0.061, 0.079, 2, 7)
            if k == 3:
                for j in range(9):
                    self.m.sector(
                        C,
                        (dx, 0, h - 0.481),
                        0.362,
                        0.418,
                        0.128,
                        j * 40,
                        j * 40 + 27,
                        1,
                    )
            self.body("portal carriage")
            if k >= 2:
                for ss in sides:
                    self.pipe(
                        C,
                        [
                            (xx, ss * w, h + 0.173),
                            (xx, ss * w, h + 0.346),
                            (xx, 0.216 * ss, h + 0.346),
                            (xx, 0.216 * ss, h + 0.177),
                        ],
                        0.053,
                    )
            if k == 1:
                for ss in sides:
                    b(A, x, ss * 0.497, h + 0.198, 1.053, 0.454, 0.314, 0.066)
                    for j in range(5):
                        b(
                            G,
                            x - 0.392 + 0.197 * j,
                            ss * 0.497,
                            h + 0.366,
                            0.083,
                            0.371,
                            0.042,
                        )
        if k == 3:
            for s in sides:
                b(S, x + 0.249 * s, 0, h - 0.407, 0.069, 1.173, 0.081)
                for i in range(4):
                    b(S, x, s * (w + 0.221), 1.179 + 0.169 * i, 0.31, 0.143, 0.07)
                self.pipe(
                    C,
                    [
                        (x - 0.179, s * w, 1.031),
                        (x - 0.398, s * w, 1.306),
                        (x - 0.398, s * w, 1.885),
                        (x - 0.179, s * w, 1.998),
                    ],
                    0.049,
                )
                self.pipe(
                    A,
                    [
                        (x + 0.308, s * w, 1.002),
                        (x + 0.308, s * w, h + 0.009),
                        (x, s * w, h + 0.009),
                    ],
                    0.061,
                )
                c("Bearing", x + 0.1, s * w, h + 0.242, 0.183, 0.107, 2, 10)
        self.body()
        self.arm(1.53, 0.834, 1, 1.999 - 0.06 * k)

    def indicators(self, id):
        # Additional pieces are posed as a group by the shared state sample. Keep
        # the colour of the body shared even when two neighbouring machines differ.
        self.body("blocked", ZERO, Z, 0, "rock")
        self.b(
            "Alarm",
            0,
            -(self.d - 0.2 - 0.13 * (self.t - 2)) * 0.5 - 0.129,
            0.613,
            0.723,
            0.119,
            0.074,
        )
        self.body("overheat", ZERO, Z, 0, "rock")
        if id == "smelter":
            r = 0.695 - 0.067 * (self.t - 2)
            self.c(
                "Hot",
                0,
                0,
                1.71 - 0.064 * (self.t - 2) + 0.121,
                r * (0.727 if self.t == 5 else 0.627),
                0.033,
                2,
                14,
            )
        elif id == "press":
            self.b("Hot", 0, 0, 0.855, 1.433, 0.655, 0.079)
            self.b("Hot", 0, -0.455, 0.79, 1.169, 0.063, 0.062)
        elif id == "mill":
            if self.t == 5:
                for s in sides:
                    self.c("Hot", 0.272 * s, -0.236, 1.057, 0.138, 0.132, 0, 8)
            else:
                self.c(
                    "Hot",
                    -0.073 if self.t == 3 else 0.073,
                    -0.059,
                    1.013,
                    0.132,
                    0.187,
                    2,
                    8,
                )
        elif id == "gantry":
            self.b("Hot", 0.81, 0.834, 0.724, 0.513, 0.296, 0.112)
            self.c("Hot", 0.929, 0.834, 1.284 - 0.06 * (self.t - 2), 0.102, 0.19, 2, 8)
        elif id == "layup":
            q = 1.116 - 0.086 * (self.t - 2)
            self.b("Hot", q, 0, 0.969, 0.182, 1.079, 0.134)
            self.b("Hot", 0.12, 0, 0.662, 1.561, 0.662, 0.034)
        elif id == "crystal":
            self.c("Hot", 0, -0.673, 0.966, 0.313, 0.086, 2, 10)
        elif id == "refinery":
            for x in [-0.23, 0.0, 0.23]:
                self.c(
                    "Hot", x, -0.514 + 0.019 * (self.t - 2), 0.748, 0.235, 0.037, 0, 8
                )
        else:
            self.c("Hot", 0, 0, 0.875, 0.248, 0.168, 2, 8)
        self.body("broken", ZERO, Z, 0, "rock")
        if id == "smelter":
            h = 1.71 - 0.064 * (self.t - 2) + 0.142
            self.c("Slag", 0, 0, h, r * 0.769, 0.076, 2, 10)
            self.pipe(
                "Slag",
                [
                    (0, -0.123, h),
                    (0.061, -r - 0.131, h),
                    (0.173, -r - 0.209, h - 0.384),
                ],
                0.095,
            )
        elif id == "press":
            h = 2.041 - 0.09 * (self.t - 2)
            for j in range(3):
                self.pipe(
                    K,
                    [
                        (0.021 * j, 0, h + 0.31),
                        (0.356, -0.395 + j * 0.057, h + 0.34),
                        (0.416 + 0.077 * j, -0.666, h + 0.17),
                        (0.611 + j * 0.056, -0.774, h - 0.72),
                    ],
                    0.037,
                )
            self.c("Slag", 0, 0, h + 0.362, 0.29, 0.128)
            self.b(B, 0.273, -0.397, 0.907, 0.691, 0.306, 0.173)
        elif id == "gantry":
            y = 0
            # Tower folded onto the front rail, bridge on its opposite bearing.
            self.m.pipe(
                A, [(-0.413, y + 0.852, 0.642), (-0.428, y + 0.852, 1.892)], 0.185, 6
            )
            self.m.pipe(
                A,
                [
                    (-0.442, y - 0.894, 0.659),
                    (-0.859, y - 0.957, 0.933),
                    (-0.593, y - 0.854, 1.062),
                ],
                0.169,
                5,
                0.039,
                1,
            )
            self.m.pipe(
                B, [(-0.428, y + 0.879, 1.903), (-0.593, y - 0.888, 1.049)], 0.253, 6
            )
            self.m.pipe(
                S, [(-0.672, y + 0.879, 1.903), (-0.819, y - 0.884, 1.049)], 0.062, 6
            )
            self.m.pipe(
                C,
                [
                    (-0.557, y + 0.883, 2.081),
                    (-0.683, y + 0.328, 1.988),
                    (-0.974, y - 0.326, 1.56),
                    (-0.69, y - 0.93, 1.21),
                ],
                0.044,
                6,
            )
            self.m.boxb(A, -0.533, y - 0.282, 1.336, 0.743, 0.518, 0.339, 0.057)
            self.m.cyl(B, (-1.017, y - 0.321, 0.998), 0.211, 0.327, 2, 12)
            self.m.pipe(
                A,
                [
                    (1.184, y + 0.204, 0.76),
                    (1.123, y + 0.231, 1.621),
                    (0.692, y - 0.267, 0.972),
                ],
                0.148,
                6,
                0.081,
                1,
            )
            for a, b, c in [(1.123, y + 0.231, 1.621), (0.692, y - 0.267, 0.972)]:
                self.m.cyl(B, (a, b, c), 0.335, 0.158, 1, 9)
                self.m.cyl(S, (a, b - 0.155, c), 0.077, 0.087, 1, 8)
            self.m.pipe(
                C,
                [
                    (1.191, y + 0.306, 1.655),
                    (0.515, y - 0.177, 1.39),
                    (0.476, y - 0.207, 0.801),
                ],
                0.047,
                6,
            )
            self.m.pipe(
                K,
                [
                    (-0.347, y - 0.887, 0.814),
                    (-0.827, y - 0.904, 1.18),
                    (-1.31, y - 0.904, 0.651),
                    (-1.46, y - 1.313, 0.371),
                ],
                0.077,
                6,
                0.176,
                2,
            )
        elif id == "mill":
            y = 0
            self.m.pipe(
                C,
                [
                    (-0.232, y + 0.23, 1.562),
                    (-0.157, y - 0.166, 1.229),
                    (-0.32, y - 0.478, 1.074),
                ],
                0.051,
                6,
            )
            self.m.pipe(
                S, [(-0.312, y - 0.487, 1.143), (-0.096, y - 0.61, 0.788)], 0.135, 8
            )
            self.m.pipe(
                B, [(-0.227, y - 0.538, 1.024), (-0.159, y - 0.57, 0.922)], 0.163, 8
            )
            for j in range(4):
                self.m.pipe(
                    S,
                    [
                        (0.057 + j * 0.127, y - 0.738, 0.407),
                        (-0.176 + j * 0.127, y - 0.082, 0.787),
                    ],
                    0.063,
                    5,
                )
            self.m.pipe(
                C,
                [
                    (-0.193, y + 0.049, 1.593),
                    (-0.375, y - 0.424, 1.691),
                    (-0.456, y - 0.425, 0.985),
                    (-0.267, y - 0.619, 0.619),
                ],
                0.044,
                6,
                0.107,
                2,
            )
        elif id == "layup":
            for j in range(3):
                self.pipe(
                    "Slag",
                    [
                        (-0.66, (j - 1) * 0.229, 0.689),
                        (-0.931, (j - 1) * 0.154, 0.953),
                        (-1.052 - 0.11 * j, -0.483, 0.719),
                        (-1.11 + 0.117 * j, -0.773, 0.377),
                    ],
                    0.063,
                )
            self.b(B, 0.26, -0.77, 0.899, 0.49, 0.117, 0.395)
        elif id in ("refinery", "crystal"):
            h = 2.274 - 0.124 * (self.t - 2)
            self.pipe(
                K,
                [
                    (-0.176, 0.146, h),
                    (-0.585, -0.043, h + 0.106),
                    (-0.729, -0.342, 1.489),
                    (-0.688, -0.569, 0.626),
                ],
                0.065,
            )
            self.pipe(C, [(-0.688, -0.569, 0.626), (-0.554, -0.716, 0.539)], 0.043)
            self.pipe(
                "Slag",
                [
                    (0.504, -0.044, 0.347),
                    (0.394, -0.732, 0.346),
                    (-0.482, -0.721, 0.347),
                ],
                0.073,
            )
            self.b(B, -0.247, -0.577, 0.761, 0.347, 0.189, 0.329)
        else:
            self.c(S, 0.674, -0.187, 0.827, 0.167, 0.239, 2, 7)
            self.b(B, 0.394, -0.453, 0.746, 0.408, 0.293, 0.081)
        self.pipe(
            K,
            [
                (-0.55, 0.165, 1.28),
                (-0.593, -0.455, 1.291),
                (-0.492, -0.698, 0.817),
                (-0.317, -0.773, 0.469),
            ],
            0.038,
        )
        self.pipe(C, [(-0.317, -0.773, 0.469), (-0.264, -0.849, 0.381)], 0.027)

    def fit_height(self):
        # Preserve the belt plane and fit the raised service handles below the
        # clearance already reserved for the machine in the conveyor layout.
        limit = heights[self.name]
        top = max(
            z
            for mats in self.parts.values()
            for g in mats.values()
            for x, y, z in g.points
        )
        if top <= limit:
            return

        def fit(x, y, z):
            return (
                x,
                y,
                z if z <= 0.96 else 0.96 + (z - 0.96) * (limit - 0.96) / (top - 0.96),
            )

        for parts in self.parts.values():
            for g in parts.values():
                g.points = [fit(*pt) for pt in g.points]
        for key, (origin, axis, angle, mode) in self.drives.items():
            self.drives[key] = fit(*origin), axis, angle, mode


source = {f: v.load(f) for f in set(names.values())}
stock = (
    source["smelter"][1]
    + [
        v.material("Slag", (0.071, 0.046, 0.032)),
        v.material("Hot", (1, 0.098, 0.003), True),
    ]
    + [
        v.material("Bearing", (0.164, 0.236, 0.316)),
        v.material("Bar", (0.016, 0.031, 0.043)),
        v.material("Tool collar", (0.934, 0.95, 1)),
        v.material("Workpiece", (0.69, 0.231, 0.078)),
        v.material("Windings", (0.94, 0.259, 0.047)),
        v.material("Pour", (1, 0.312, 0.012), True),
        v.material("Torch", (0.07, 0.749, 1), True),
        v.material("Status display", (0.02, 0.63, 1), True),
    ]
)


def export():
    selected = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    for key, machine in names.items():
        facility = "crystal" if key == "crystal" else machine
        if selected and facility not in selected:
            continue
        for t in range(2, 6):
            for far in [False, True]:
                for manual in [False, True]:
                    lane = Tool(key, t, manual, far)
                    lane.trim("federation")
                    lane.fit_height()
                    for count, size in enumerate(v.SIZES, 1):
                        if manual != (count == 1):
                            continue
                        target = (
                            OUT
                            / facility
                            / f"{facility}.t{t}.{size}{'-far' if far else ''}.glb"
                        )
                        # A tool spins about its own centre while its slide carries it.
                        carriers = {
                            "tool dial 0": "portal carriage",
                            "tool dial 1": "portal carriage",
                            "spindle": "quill",
                            "spindle 1": "quill",
                            "spindle -1": "counter quill",
                        }
                        v.build(
                            lane,
                            "federation",
                            size,
                            count,
                            target=target,
                            carriers=carriers,
                            hidden=(
                                "blocked",
                                "overheat",
                                "broken",
                                "tap stream",
                                "spray",
                            ),
                        )


if __name__ == "__main__":
    export()
