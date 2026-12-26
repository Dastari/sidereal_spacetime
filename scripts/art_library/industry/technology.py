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
names = {"smelter": "smelter", "assembler": "fabricator_md"}
sides = (-1, 1)


class Tool(SmallLane):
    def __init__(self, id, t, manual, far):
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
        if edge and not self.far and min(w, d, h) > 0.09:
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
            min(n, 6 if self.far else 10) if self.far or r < 0.15 else n,
            0 if self.far else e,
        )

    def pipe(self, m, pts, r=0.043):
        coarse = self.far or self.key == "broken"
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
        end = x * (0.412 if k == 3 else 0.157)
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
        limit = 1.8 if self.name == "smelter" else 2.2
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
    for key, facility in names.items():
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
                        v.build(
                            lane,
                            "federation",
                            size,
                            count,
                            target=target,
                            hidden=("blocked", "overheat", "broken", "tap stream"),
                        )


if __name__ == "__main__":
    export()
