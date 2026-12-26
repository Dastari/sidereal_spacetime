"""Build levelled lifting and plant equipment using the station kit's paint slots.
Run in Blender from the worktree. T1 remains in the original furnish kit.
"""

from math import cos, sin, tau
from pathlib import Path
import sys
from collections import defaultdict
from mathutils import Vector
from mathutils.geometry import tessellate_polygon

ROOT = Path.cwd()
sys.path[:0] = [
    str(ROOT / "scripts/art_library" / p) for p in ("industry", "station_kit", "")
]
from orbital_machine import Machine
from orbital_kit import Block
import variants_r004 as v
from variants_r004 import ZERO, X, Y, Z
from glb import Writer, SLOTS

Machine.block = Block
A, B, J, G, S, K, C, L = (
    "primary",
    "secondary",
    "safety",
    "trim",
    "metal",
    "dark",
    "copper",
    "emit_a",
)
ACCENT = "accent"
sides = (-1, 1)
ids = {
    "jib": "crane.jib",
    "bridge": "crane.trolley",
    "hoist": "hoist.9",
    "board": "board.main",
    "exchanger": "exchanger",
}
limits = {"jib": 1566, "bridge": 2108, "hoist": 920, "board": 1628, "exchanger": 710}
OUT = ROOT / "assets/runtime/station/technology-r001"


class Plant(v.Lane):
    def __init__(self, id, t, far):
        self.t = t
        self.id = id
        self.far = far
        self.parts = defaultdict(lambda: defaultdict(v.Geometry))
        self.drives = {}
        self.bank = {}
        self.body()
        if far and id in ("hoist", "exchanger"):
            getattr(self, "distant_" + id)()
        else:
            getattr(self, id)()
        for key, m in self.bank.items():
            p = m.p
            for face, slot in zip(p.faces, p.slots):
                tag = slot.split("~")[0]
                self.parts[key][tag].face([p.verts[i] for i in face])
        if id == "hoist":
            # Extra width over a heavy core. Preserve the 1.86 m under the stowed jaws.
            for key in ("grab", "carriage", "winch", "ropes"):
                for geom in self.parts[key].values():
                    # Normal transformation follows the nonuniform jaw scale.

                    vertical = (
                        0.47 if key == "grab" else 0.196 if key == "ropes" else 0.68
                    )
                    geom.normals = [
                        tuple(Vector((nx / 1.5, ny / vertical, nz / 1.5)).normalized())
                        for nx, ny, nz in geom.normals
                    ]
                    geom.points = [
                        (
                            1.21 + 1.5 * (x - 1.21),
                            1.5 * y,
                            (
                                1.86 + (z - 0.6435) * 0.47
                                if key == "grab"
                                else (
                                    2.183 + (z - 1.314) * 0.196
                                    if key == "ropes"
                                    else 2.51 + (z - 2.592) * 0.68
                                )
                            ),
                        )
                        for x, y, z in geom.points
                    ]

    def body(self, key="housing", pivot=None, axis=Z, amount=1, mode="spin"):
        if pivot is not None:
            self.drive(key, pivot, axis, amount, mode)
        self.m = self.bank.setdefault(key, Machine(key))
        self.key = key

    def wheel(self, x, y, z, r, key="impeller"):
        if self.far:
            self.body(key, (x, y, z + 0.052), Z, 3)
            for a in range(3):
                angle = a * tau / 3
                self.parts[key][S].face(
                    [
                        (x, y, z + 0.052),
                        (x + r * cos(angle), y + r * sin(angle), z + 0.052),
                        (x + r * cos(angle + 1), y + r * sin(angle + 1), z + 0.052),
                    ]
                )
            self.c(C, x, y, z + 0.086, 0.261 * r, 0.062, 2, 4)
            self.body()
            return
        self.c(K, x, y, z, r, 0.07)
        self.body(key, (x, y, z + 0.052), Z, 3)
        self.m.fan(
            x, y, z + 0.052, r * 0.939, axis=2, index=0, n=3 if self.far else 5, slot=S
        )
        self.c(C, x, y, z + 0.086, 0.261 * r, 0.062, 2, 6)
        self.body()

    def b(self, m, x, y, z, w, d, h, edge=0):
        if self.far and self.id == "board" and y < 0 and d < 0.19:
            return self.panel(m, x, y - d / 2, z, w, h)
        if (
            self.far
            or self.id in ("hoist", "exchanger")
            or min(w, d, h) < 0.119
            or (self.id == "board" and m != A)
        ):
            edge = 0
        if edge:
            self.box(self.key, m, (x, y, z), (w, d, h), min(edge, 0.35 * min(w, d)))
        else:
            self.box(self.key, m, (x, y, z), (w, d, h))

    def c(self, m, x, y, z, r, h, axis=2, n=12, e=0):
        n = min(
            n,
            (
                4
                if self.far
                else (
                    5
                    if self.id == "hoist"
                    else (
                        6
                        if self.id == "exchanger" and self.t == 5
                        else 6 if r < 0.17 else 10
                    )
                )
            ),
        )
        self.cylinder(self.key, m, (x, y, z), r, h, n, [X, Y, Z][axis])

    def pipe(self, m, pts, r=0.043):
        self.m.pipe(
            m,
            pts,
            r,
            4 if self.far or self.id in ("hoist", "exchanger", "board") else 5,
            0.109,
            1,
        )

    def distant_tackle(self, x, h, jib):
        k, b = self.t - 2, self.b
        hoist = self.id == "hoist"
        z = h + (-0.216 if jib else 0.299)
        self.body("carriage")
        width = (0.856 if hoist else 0.771) if jib else 1.11
        b(
            A,
            x,
            0,
            h + (-0.054 if jib else 0.099),
            width - 0.058 * k,
            0.66 if jib else 1.226,
            0.186,
        )
        if not hoist:
            for side in sides:
                for end in sides:
                    self.c(
                        K,
                        x + end * width * 0.277,
                        side * (0.257 if jib else 0.541),
                        h + 0.048,
                        0.106,
                        0.122,
                        1,
                    )
                b(
                    B,
                    x,
                    side * (0.218 if jib else 0.509),
                    h + 0.026,
                    width - 0.147,
                    0.139,
                    0.236,
                )
                # Brake shoes, cast bridge, twin pads, then striped rails.
                if k == 0:
                    b(C, x - 0.275, side * 0.21, z, 0.207, 0.134, 0.247)
                elif k == 1:
                    b(B, x + side * 0.044, side * 0.401, z, 0.486, 0.141, 0.383)
                else:
                    b(
                        S if k == 2 else G,
                        x + side * 0.213,
                        0,
                        z,
                        0.1,
                        0.682 if k == 2 else 0.887,
                        0.186,
                    )
                    if k == 3:
                        b(J, x + side * 0.213, 0, z + 0.099, 0.066, 0.941, 0.041)
        self.body("winch", (x, 0, z), Y, -2)
        self.c(ACCENT, x, 0, z, 0.173, 0.78, 1)
        if not hoist:
            b(C, x + 0.052, -0.406, z, 0.056, 0.04, 0.052)
        self.body("ropes", ZERO, Z, 0, "shuttle")
        for side in sides:
            self.c(K, x + side * 0.132, 0, (z + 1.314) / 2, 0.027, z - 1.314, 2, 3)
        self.body("grab")
        b(B if not hoist else A, x, 0, 1.219, 0.417, 0.378, 0.29)
        if not hoist:
            b(G, x, 0, 1.096, 0.214, 0.798, 0.157)
            if k >= 2:
                for end in sides:
                    b(C, x + end * 0.28, 0.165, 1.21, 0.08, 0.42, 0.068)
        for side in sides:
            b(J, x, side * 0.36, 1.04, 0.962, 0.151, 0.141)
            for end in sides:
                if hoist:
                    self.c(
                        B,
                        x + end * 0.467,
                        side * 0.36,
                        0.885,
                        0.09 + 0.005 * k,
                        0.483,
                        2,
                        3,
                    )
                else:
                    b(
                        B,
                        x + end * 0.467,
                        side * 0.36,
                        0.885,
                        0.094 + 0.012 * k,
                        0.164,
                        0.483,
                    )
                    self.c(S, x + end * 0.467, side * 0.36, 1.077, 0.073, 0.216, 1, 3)
        self.body()

    def distant_hoist(self):
        k, b = self.t - 2, self.b
        for side in sides:
            for end in sides:
                x, y = side * 4.35, end * 1.3
                r = 0.157 - 0.014 * k
                self.c(J, x, y, 1.34, r, 2.68, 2, 3)
                # Put the hazard stripes on the outer facet of each upright.
                for i in range(2 if k == 3 else 3):
                    self.panel(
                        K, x, y - 0.867 * r - 0.003, 0.422 + i * 0.279, r * 1.32, 0.14
                    )
            b(J, side * 4.35, 0, 2.714, 0.239, 2.794, 0.221)
        if k == 3:
            b(J, 0, 0, 2.703, 9, 0.417, 0.19)
            b(B, -3.847, 0, 2.753, 1.251, 0.612, 0.369)
            self.body("drive", (-3.554, -0.326, 2.737), Y, 2)
            b(J, -3.554, -0.326, 2.737, 0.32, 0.089, 0.2)
        elif k == 1:
            b(B, 0, 0, 2.76, 9, 0.439, 0.374)
            b(J, 0, -0.225, 2.813, 8.97, 0.047, 0.207)
            for side in sides:
                self.panel(A, side * 3.591, -0.29, 2.759, 1.281, 0.348)
        elif k == 2:
            for side in sides:
                b(J, 0, side * 0.263, 2.701, 9, 0.131, 0.261)
            for i in range(5):
                self.panel(G, (i - 2) * 1.741, -0.341, 2.701, 0.163, 0.264)
        else:
            b(J, 0, 0, 2.76, 9, 0.324, 0.302)
            for i in range(9):
                self.panel(G, i - 4, -0.164, 2.76, 0.082, 0.271)
        self.distant_tackle(1.21, 2.592, True)

    def distant_exchanger(self):
        k, b, c = self.t - 2, self.b, self.c
        h, r = 2.231 - 0.144 * k, 0.389 - 0.033 * k
        b(G, 0, 0, 0.073, 0.973 - 0.073 * k, 0.902 - 0.073 * k, 0.146)
        c(B, 0, 0, h / 2, r, h - 0.12, 2)
        c(ACCENT, 0, 0, h - 0.099, r + 0.027, 0.258)
        self.body("coolant")
        for i in range(4):
            z = 0.62 + i * (h - 0.96) / 3
            if not k:
                c(A, 0, 0, z, r + 0.017, 0.221)
            else:
                b(
                    "Coolant" if k == 2 else S,
                    0,
                    0,
                    z,
                    2 * r + 0.111,
                    2 * r + 0.073,
                    0.054,
                )
        self.body()
        for side in sides:
            b(
                C if k in (0, 3) else A,
                side * (r + 0.034),
                0,
                h * 0.54,
                0.104,
                0.105 if not k else r * 2,
                h - 0.5,
            )
        c(K, 0, 0, h + 0.05, r * 0.9, 0.07)
        c(S, 0, 0, 0.282, r + 0.042, 0.126)
        if k == 3:
            for side in sides:
                b(J, side * 0.211, -0.399, 0.891, 0.056, 0.056, 0.565)
        self.wheel(0, 0, h + 0.05, r * 0.9)
        if k == 3:
            self.body("glass")
            c("glass", 0, 0, h + 0.187, r + 0.009, 0.019)
            self.body()
            b(G, 0, 0, h + 0.213, 2 * r + 0.043, 0.035, 0.027)
        self.body("service hatch", (0, -r, h * 0.669), X, 0.101, "rock")
        b(B, 0, -r, h * 0.511, 0.154, 0.107, 0.709)
        self.body("gauge")
        for i in range(4):
            self.panel(L, 0, -r - 0.084, h * 0.511 + (i - 1.5) * 0.127, 0.143, 0.067)

    def panel(self, slot, x, y, z, w, h):
        self.parts[self.key][slot].face(
            [
                (x - w / 2, y, z - h / 2),
                (x + w / 2, y, z - h / 2),
                (x + w / 2, y, z + h / 2),
                (x - w / 2, y, z + h / 2),
            ]
        )

    def tackle(self, x, h, jib=False):
        if self.far:
            return self.distant_tackle(x, h, jib)
        k = self.t - 2
        b = self.b
        c = self.c
        bottom = 0.93
        width = (0.856 if self.id == "hoist" else 0.771) if jib else 1.11
        self.body("carriage")
        b(
            A,
            x,
            0,
            h - 0.054 if jib else h + 0.099,
            width - 0.058 * k,
            0.66 if jib else 1.226,
            0.186,
            0.053,
        )
        for s in sides:
            b(
                B,
                x,
                s * (0.218 if jib else 0.509),
                h + 0.026,
                width - 0.147,
                0.139,
                0.236,
                0.033,
            )
            if self.id != "hoist":
                for j in sides:
                    c(
                        K,
                        x + j * (width * 0.277),
                        s * (0.257 if jib else 0.541),
                        h + 0.048,
                        0.106,
                        0.122,
                        1,
                        8,
                    )
        z = h + (-0.216 if jib else 0.299)
        if k == 0:
            b(B, x - 0.275, 0, z, 0.207, 0.469, 0.247, 0.032)
            self.pipe(
                C, [(x - 0.267, 0.21, z), (x - 0.267, 0.342, z), (x, 0.342, z)], 0.034
            )
        if k >= 1:
            for s in sides:
                b(A, x, s * 0.294, z, 0.383 - 0.033 * k, 0.094, 0.304, 0.073)
            if k == 1:
                # Cast brake bridge wears two replaceable pads at the ends.
                for j in sides:
                    b(B, x + 0.044 * j, j * 0.401, z, 0.486, 0.141, 0.383)
                    b(ACCENT, x + 0.044 * j, j * 0.482, z, 0.321, 0.043, 0.238)
                b(ACCENT, x, 0, z + (0.161 if not jib else -0.161), 0.428, 0.768, 0.068)
            if k == 2:
                for j in sides:
                    b(S, x + 0.218 * j, 0, z, 0.071, 0.646, 0.144)
                    b(ACCENT, x + 0.213 * j, 0, z + 0.098, 0.131, 0.682, 0.096)
            if k == 3:
                for j in sides:
                    b(G, x + j * 0.213, 0, z, 0.091, 0.887, 0.186)
                    b(J, x + j * 0.213, 0, z + 0.099, 0.066, 0.941, 0.041)
                    b(A, x + j * 0.213, -0.466, z, 0.146, 0.084, 0.244)
                    if self.id == "bridge":
                        b(C, x + j * 0.213, -0.51, z, 0.081, 0.058, 0.121)
                        for i in range(4):
                            b(
                                S,
                                x + j * 0.244,
                                (i - 1.5) * 0.129,
                                z,
                                0.111,
                                0.062,
                                0.233,
                            )
        self.body("winch", (x, 0, z), Y, -2)
        c(ACCENT, x, 0, z, 0.142, 0.534, 1)
        for j in [-1, 0, 1]:
            c(ACCENT, x, j * 0.224, z, 0.173, 0.049, 1)
        c(ACCENT, x, -0.368, z, 0.116, 0.085, 1, 8)
        b(C, x + 0.052, -0.417, z, 0.056, 0.023, 0.052)
        self.body("ropes", ZERO, Z, 0, "shuttle")
        for s in sides:
            b(
                K,
                x + s * 0.132,
                0,
                (z + bottom + 0.384) / 2,
                0.039,
                0.043,
                z - bottom - 0.384,
            )
        self.body("grab")
        for s in sides:
            b(J, x, s * 0.36, bottom + 0.11, 0.962, 0.151, 0.141, 0.023)
            for j in sides:
                b(
                    B,
                    x + 0.467 * j,
                    s * 0.36,
                    bottom - 0.045,
                    0.094 + 0.012 * k,
                    0.164,
                    0.483,
                    0.018,
                )
                c(S, x + 0.467 * j, s * 0.36, bottom + 0.147, 0.073, 0.216, 1, 8)
        b(G, x, 0, bottom + 0.166, 0.214, 0.798, 0.157, 0.032)
        b(A, x, 0, bottom + 0.307, 0.403, 0.337, 0.261, 0.055)
        b(B, x, 0, bottom + 0.417, 0.427, 0.377, 0.083)
        if k >= 2 and self.id != "hoist":
            for s in sides:
                self.pipe(
                    C,
                    [
                        (x + s * 0.412, 0.351, bottom + 0.18),
                        (x + s * 0.412, 0.351, bottom + 0.282),
                        (x + s * 0.134, 0, bottom + 0.282),
                    ],
                    0.038,
                )
        if k == 3:
            self.pipe(
                J,
                [
                    (x - 0.129, -0.138, bottom + 0.311),
                    (x - 0.129, -0.283, bottom + 0.311),
                    (x + 0.129, -0.283, bottom + 0.311),
                    (x + 0.129, -0.138, bottom + 0.311),
                ],
                0.027,
            )
        self.body()

    def jib(self):
        x = -1.873
        k = self.t - 2
        b = self.b
        c = self.c
        b(B, x, 0, 0.077, 0.904 - 0.052 * k, 0.9 - 0.048 * k, 0.154, 0.077)
        c(A, x, 0, 1.529, 0.22 - 0.012 * k, 2.797, 2, 12)
        c(G, x, 0, 0.277, 0.301 - 0.024 * k, 0.353, 2, 10)
        c(ACCENT, x, 0, 1.535, 0.238 - 0.012 * k, 0.232)
        c(K, x, 0, 2.912, 0.273, 0.179)
        self.body("boom", (x, 0, 3), Z, 1)
        b(J, x + 2.066, 0, 3.213, 4.6, 0.276, 0.287 - 0.032 * k, 0.031)
        if k == 0:
            for j in range(4):
                b(G, x + 0.508 + j * 1.013, -0.139, 3.204, 0.174, 0.046, 0.271)
        if k == 1:
            b(B, x + 0.962, 0, 3.416, 2.1, 0.357, 0.251)
            for j in range(4):
                b(S, x + 0.237 + j * 0.443, 0, 3.556, 0.193, 0.312, 0.057)
        b(S, x + 2.153, 0, 3.074, 4.34, 0.335, 0.061)
        b(G, x + 4.349, 0, 3.187, 0.093, 0.304, 0.318)
        c(B, x, 0, 3.225, 0.338 - 0.014 * k, 0.448, 2, 10)
        c(S, x, 0, 3.461, 0.258, 0.092)
        if k <= 1:
            b(G, x - 0.419, 0, 3.243, 0.317, 0.406, 0.475, 0.044)
            for s in sides:
                self.pipe(
                    J, [(x, s * 0.139, 3.524), (x + 2.15, s * 0.139, 3.341)], 0.053
                )
        else:
            for s in sides:
                b(B, x + 1.193, s * 0.111, 3.388, 2.436, 0.073, 0.121)
            self.body("slew drive", (x, 0, 3.533), Z, 2)
            c("Bearing", x, 0, 3.533, 0.194, 0.078, 2, 8)
            for j in sides:
                b(J, x + 0.118 * j, 0, 3.586, 0.096, 0.113, 0.045)
            self.body("boom")
            if k == 3 and self.far:
                b(C, x + 0.713, 0, 3.554, 1.012, 0.095, 0.098)
                for j in (0, 2, 4):
                    b(S, x + 0.376 + j * 0.284, 0, 3.424, 0.114, 0.26, 0.102)
            elif k == 3:
                for s in sides:
                    b(S, x + s * 0.222, 0, 3.524, 0.067, 0.633, 0.061)
                for j in range(5):
                    b(S, x + 0.376 + j * 0.284, 0, 3.424, 0.114, 0.26, 0.102)
                self.pipe(
                    C,
                    [
                        (x + 0.232, 0, 3.413),
                        (x + 0.296, 0, 3.588),
                        (x + 1.114, 0, 3.588),
                        (x + 1.238, 0, 3.414),
                    ],
                    0.049,
                )
        self.tackle(x + 2.921, 3, True)

    def bridge(self):
        # The game supplies the bridge rails and their length.
        self.tackle(0.235, 2.772)

    def hoist(self):
        k = self.t - 2
        b = self.b
        c = self.c
        for s in sides:
            for f in sides:
                x, y = s * 4.35, f * 1.3
                b(G, x, y, 0.065, 0.392, 0.399, 0.13)
                b(J, x, y, 1.355, 0.247 - 0.026 * k, 0.241, 2.641, 0.042)
                for i in range(2 if k == 3 else 3):
                    b(K, x, y, 0.422 + i * 0.279, 0.265 - 0.026 * k, 0.245, 0.14)
                self.pipe(J, [(x, y, 1.693), (x, 0, 2.718)], 0.076)
            b(J, s * 4.35, 0, 2.714, 0.239, 2.794, 0.221, 0.039)
        # Common underside at the pickup shoes and different beam construction.
        if k == 0:
            for z in (2.61, 2.909):
                b(J, 0, 0, z, 9, 0.324, 0.079)
            for i in range(10):
                self.pipe(
                    J,
                    [
                        (-4.35 + 0.87 * i, 0, 2.64 if i % 2 else 2.87),
                        (-4.35 + 0.87 * (i + 1), 0, 2.87 if i % 2 else 2.64),
                    ],
                    0.068,
                )
        elif k == 1:
            b(B, 0, 0, 2.76, 9, 0.439, 0.374)
            for ss in sides:
                b(J, 0, ss * 0.225, 2.813, 8.97, 0.047, 0.207)
                for j in sides:
                    b(A, j * 3.591, ss * 0.267, 2.759, 1.281, 0.064, 0.348)
        elif k == 2:
            for ss in sides:
                b(J, 0, ss * 0.263, 2.701, 9, 0.131, 0.261)
                b(S, 0, ss * 0.263, 2.588, 8.831, 0.192, 0.044)
                for i in range(5):
                    b(G, (i - 2) * 1.741, ss * 0.26, 2.701, 0.163, 0.154, 0.264)
        else:
            b(A, 0, 0, 2.661, 9, 0.377, 0.174)
            b(J, 0, 0, 2.728, 8.793, 0.417, 0.069)
            b(B, -3.847, 0, 2.753, 1.251, 0.612, 0.369)
            for j in range(6):
                b(S, -4.291 + j * 0.173, 0, 2.908, 0.067, 0.609, 0.084)
            self.body("drive", (-3.554, -0.326, 2.737), Y, 2)
            c(J, -3.554, -0.326, 2.737, 0.163, 0.089, 1)
            b(K, -3.554, -0.379, 2.737, 0.221, 0.036, 0.047)
            self.body()
        self.tackle(1.21, 2.592, True)

    def board(self):
        k = self.t - 2
        b = self.b
        c = self.c
        n = max(3, 5 - k)
        w = (5.92 - 0.42 * k) / n
        h = 2.36 - 0.165 * k
        d = 0.60 - 0.04 * k
        b(G, 0, 0, 0.103, 6.29, 0.866, 0.206, 0.061)
        for i in range(1 if self.far else 3):
            b(C, 0, 0.284, 0.294 + 0.127 * i, 6.142, 0.136, 0.065)
        for i in range(n):
            x = w * (i - (n - 1) / 2)
            if i == 0:
                # An open bay has a scorched back and splayed cable ends.
                self.body("burnt")
                b(K, x, d * 0.42, h * 0.5 + 0.096, w - 0.058, d * 0.16, h - 0.197)
                b(G, x, 0, h - 0.041, w - 0.059, d, 0.082)
                b(B, x, 0, 0.236, w - 0.063, d, 0.102)
                for side in sides:
                    b(
                        S,
                        x + side * (w * 0.5 - 0.059),
                        0,
                        h * 0.541,
                        0.059,
                        d,
                        h - 0.221,
                    )
                    b(
                        C,
                        x + side * (w * 0.5 - 0.203),
                        -0.152,
                        h * (0.331 if side > 0 else 0.691),
                        0.293,
                        0.071,
                        0.073,
                    )
                for ss in (() if self.far else sides):
                    self.pipe(
                        C,
                        [
                            (x + ss * 0.314, d * 0.35, h * 0.811),
                            (x + ss * 0.277, -d * 0.5 - 0.063, h * 0.62),
                            (x + ss * 0.414, -d * 0.5 - 0.06, h * 0.447),
                        ],
                        0.042,
                    )
            self.body("breaker" if i == 0 else "housing")
            b(A, x, 0, h * 0.5 + 0.096, w - 0.058, d, h - 0.197, 0.073)
            b(K, x, -d * 0.5, h * 0.451, w - 0.199, 0.066, h * 0.523)
            self.body("bus" + str(i))
            for j in range(3):
                b(
                    C,
                    x,
                    -d * 0.5 - 0.05,
                    h * (0.276 + 0.176 * j),
                    w - 0.281,
                    0.054,
                    0.104,
                )
                for s in sides:
                    b(
                        S,
                        x + s * (w * 0.39 - 0.101),
                        -d * 0.5 - 0.086,
                        h * (0.276 + 0.176 * j),
                        0.092,
                        0.054,
                        0.114,
                    )
            self.body("breaker" if i == 0 else "housing")
            b(K, x, -d * 0.5, h * 0.827, w - 0.148, 0.141, 0.454)
            if k == 3:
                self.body(
                    "contact" + str(i), (x, -d / 2 - 0.098, h * 0.438), X, 0.46, "rock"
                )
                for ss in sides:
                    b(S, x + 0.285 * ss, -d / 2 - 0.098, h * 0.469, 0.072, 0.091, 0.36)
                self.body("glass" + str(i))
                b("glass", x, -d / 2 - 0.153, h * 0.449, 0.742, 0.017, 0.594)
            # A bank of illuminated segments flush with the display. Each
            # column scales from the lower bezel without stretching its frame.
            bars = 5 + k
            pitch = (w - 0.236) / bars
            face = -d * 0.5 - 0.078
            floor = h * 0.827 - 0.187
            for j in range(bars):
                cx = x + (j - (bars - 1) / 2) * pitch
                key = f"meter{i}-{j}"
                self.body(key, (cx, face, floor), Z, 1, "shuttle")
                half = pitch * 0.353
                top = floor + 0.179 + 0.047 * ((j * 3 + i * 2) % 5)
                self.parts[key][L].face(
                    [
                        (cx - half, face, floor),
                        (cx + half, face, floor),
                        (cx + half, face, top),
                        (cx - half, face, top),
                    ]
                )
                if k == 3 and not self.far:
                    self.parts[key]["emit_a_mid"].face(
                        [
                            (cx - half, face, top + 0.013),
                            (cx + half, face, top + 0.013),
                            (cx + half, face, top + 0.033),
                            (cx - half, face, top + 0.033),
                        ]
                    )
            self.body("breaker" if i == 0 else "housing")
            if k < 2:
                b(ACCENT, x, 0, h - 0.012, w - 0.042, d + 0.065, 0.101)
                if k == 1 and self.far:
                    for j in range(4):
                        self.panel(
                            S, x + 0.192 * (j - 1.5), -d / 2, h + 0.086, 0.091, 0.166
                        )
                elif k == 1:
                    for j in range(4):
                        b(
                            S,
                            x + 0.192 * (j - 1.5),
                            0,
                            h + 0.086,
                            0.091,
                            d - 0.022,
                            0.166,
                        )
            else:
                b(ACCENT, x, 0, h + 0.019, w - 0.084, d + 0.032, 0.134)
                if k != 3 or i == 1:
                    self.wheel(x, 0, h + 0.106, 0.192, "impeller " + str(i))
                if k == 3:
                    for ss in sides:
                        b(B, x + w * 0.348 * ss, 0, h + 0.097, 0.37, d - 0.033, 0.193)
                        for j in range(2):
                            if self.far:
                                self.panel(
                                    S,
                                    x + w * 0.348 * ss,
                                    (j - 0.5) * 0.22 - 0.038,
                                    h + 0.191,
                                    0.382,
                                    0.119,
                                )
                                continue
                            b(
                                S,
                                x + w * 0.348 * ss,
                                (j - 0.5) * 0.22,
                                h + 0.191,
                                0.382,
                                0.076,
                                0.119,
                            )
                        b(C, x + ss * 0.282, 0, h + 0.105, 0.108, d - 0.022, 0.126)
            self.body(
                "service hatch" + str(i),
                (x, -d * 0.5 - 0.108, h * 0.59),
                X,
                0.076,
                "rock",
            )
            b(B, x, -d * 0.5 - 0.109, h * 0.449, 0.308, 0.089, 0.86, 0.045)
            b(S, x, -d * 0.5 - 0.173, h * 0.473, 0.086, 0.089, 0.391)
            if k == 3:
                for ss in sides:
                    b(
                        J,
                        x + 0.481 * ss,
                        -d * 0.5 - 0.105,
                        h * 0.449,
                        0.055,
                        0.078,
                        0.448,
                    )
            self.body()

    def exchanger(self):
        k = self.t - 2
        b = self.b
        c = self.c
        h = 2.231 - 0.144 * k
        r = 0.389 - 0.033 * k
        b(G, 0, 0, 0.073, 0.973 - 0.073 * k, 0.902 - 0.073 * k, 0.146, 0.063)
        c(B, 0, 0, h / 2, r, h - 0.12, 2, 14, 0.032)
        c(S, 0, 0, 0.282, r + 0.042, 0.126)
        self.body("coolant")
        if k == 0:
            for i in range(4):
                c(A, 0, 0, 0.696 + i * 0.348, r + 0.017, 0.221)
            for s in sides:
                self.pipe(
                    C,
                    [
                        (0, 0, 0.36),
                        (s * 0.459, 0, 0.36),
                        (s * 0.459, 0, 2.125),
                        (0, 0, 2.125),
                    ],
                    0.046,
                )
        else:
            for i in range(6):
                b(
                    S,
                    0,
                    0,
                    0.514 + i * (h - 0.851) / 6,
                    2 * r + 0.111,
                    2 * r + 0.073,
                    0.054,
                    0.046,
                )
            for s in sides:
                self.body()
                b(A, s * r, 0, h * 0.538, 0.126, 2 * r + 0.058, h - 0.525, 0.042)
                self.body("coolant")
                if k < 2:
                    self.pipe(
                        C,
                        [
                            (s * 0.405, -0.263, 0.294),
                            (s * 0.405, -0.263, h - 0.202),
                            (0, -0.263, h - 0.202),
                        ],
                        0.053,
                    )
                if k == 2:
                    for j in range(4):
                        b(
                            "Coolant",
                            s * r,
                            0,
                            0.602 + j * 0.299,
                            0.164,
                            2 * r + 0.105,
                            0.14,
                        )
                if k == 3:
                    self.body()
                    b(C, s * 0.291, 0, 0.986, 0.104, 0.686, 1.163)
                    b(G, s * 0.292, 0, 1.637, 0.127, 0.649, 0.134)
        self.body()
        c(ACCENT, 0, 0, h - 0.099, r + 0.027, 0.258, 2, 14, 0.021)
        if k == 3:
            self.wheel(0, 0, h + 0.05, r * 0.94)
            self.body("glass")
            c("glass", 0, 0, h + 0.187, r + 0.009, 0.019, 2, 12)
            self.body()
            # Raised fan guard and cross braces stand clear of the blades.
            guard = self.parts["housing"][S]
            count = 4 if self.far else 6

            def point(i, radius, height):
                a = tau * i / count
                return (radius * cos(a), radius * sin(a), h + height)

            for j in range(count):
                guard.face(
                    [
                        point(j, r + 0.032, 0.019),
                        point(j + 1, r + 0.032, 0.019),
                        point(j + 1, r + 0.032, 0.204),
                        point(j, r + 0.032, 0.204),
                    ]
                )
                guard.face(
                    [
                        point(j, r + 0.032, 0.204),
                        point(j + 1, r + 0.032, 0.204),
                        point(j + 1, r - 0.025, 0.204),
                        point(j, r - 0.025, 0.204),
                    ]
                )
            b(G, 0, 0, h + 0.213, 2 * r + 0.043, 0.035, 0.027)
            b(G, 0, 0, h + 0.237, 0.035, 1.732 * r + 0.043, 0.027)
            self.body("coolant")
            for i in range(5):
                b(S, 0, -0.343, 0.659 + i * 0.168, 0.624, 0.129, 0.049)
        else:
            self.wheel(0, 0, h + 0.052, r * 0.829)
        self.body("service hatch", (0, -r, h * 0.669), X, 0.101, "rock")
        b(B, 0, -r, h * 0.511, 0.154, 0.107, 0.709, 0.031)
        self.body("gauge")
        for i in range(4):
            b(L, 0, -r - 0.065, h * 0.511 + (i - 1.5) * 0.127, 0.143, 0.038, 0.067)
        self.body()
        if k == 3:
            for s in sides:
                self.pipe(
                    J,
                    [
                        (s * 0.211, -0.257, 0.609),
                        (s * 0.211, -0.399, 0.609),
                        (s * 0.211, -0.399, 1.174),
                        (s * 0.211, -0.257, 1.174),
                    ],
                    0.032,
                )


PINNED = ["safety", "cargo:amber", "cargo:blue"]


def faces(group, origin):
    for material, geo in group.items():
        slot, row = {
            "safety": ("primary", 1),
            "copper": ("primary", 2),
            "Coolant": ("primary", 3),
            "Bearing": ("trim", 0),
        }.get(material, (material, 0))
        for i in range(0, len(geo.indices), 3):
            ids = geo.indices[i : i + 3]
            points = [tuple(x - y for x, y in zip(geo.points[j], origin)) for j in ids]
            normals = [(x, -z, y) for x, y, z in (geo.normals[j] for j in ids)]
            yield slot, 1, points, normals, row


def platforms():
    # Use the same plinth tooling and collision facts, recording sockets
    # where plant_hall normally welds the exchangers into the platform.
    sys.path.insert(0, str(Path(__file__).parent))
    import plant_hall
    from forms import FITTINGS
    from paints import PINNED as fixed_paints
    import pack

    pieces = []
    for name in ("plinth.xl", "plinth.xxl"):
        for lod in (0, 1):
            sockets = []
            original = plant_hall.exchanger

            def mount(p, x, y):
                sockets.append(dict(name="exchanger", at=[x, y, plant_hall.BASE]))

            plant_hall.exchanger = mount
            try:
                p = FITTINGS[name](lod)
            finally:
                plant_hall.exchanger = original
            facts = {k: v for k, v in p.report().items() if k in ("cells", "collision")}
            pieces.append((name + ".base", lod, p, dict(facts, sockets=sockets)))
    pack.write(OUT / "plinths.glb", pieces, fixed_paints, tessellate_polygon, "plant")


def export():
    OUT.mkdir(exist_ok=True, parents=True)
    platforms()
    for name, base in ids.items():
        for t in range(2, 6):
            part = f"{base}.t{t}"
            writer = Writer()
            counts = []
            for lod in range(2):
                obj = Plant(name, t, lod == 1)
                total = 0
                for key, mats in obj.parts.items():
                    p = obj.drives.get(key, (ZERO,))[0]
                    if name == "jib" and key == "housing":
                        p = (-1.873, 0, 0)
                    if key == "carriage":
                        p = {
                            "jib": (1.048, 0, 3.04),
                            "bridge": (0.235, 0, 2.772),
                            "hoist": (1.21, 0, 2.592),
                        }[name]
                    if key == "grab":
                        p = {
                            "jib": (1.048, 0, 0.93),
                            "bridge": (0.235, 0, 0.93),
                            "hoist": (1.21, 0, 1.86),
                        }[name]
                    if key == "winch" and name == "hoist":
                        p = (1.21, 0, 2.51 - 0.216 * 0.68)
                    id = part + "." + key.replace(" ", "_") + f".lod{lod}"
                    total += writer.add(
                        id,
                        faces(mats, p),
                        {"sockets": [{"name": "pivot", "at": p}]} if lod == 0 else None,
                    )
                counts.append(total)
            if name == "hoist":
                z = min(
                    pt[2] for geom in obj.parts["grab"].values() for pt in geom.points
                )
                assert abs(z - 1.86) < 0.001
            print(name, t, counts, limits[name], flush=True)
            assert (
                counts[1]
                <= {
                    "jib": 566,
                    "bridge": 352,
                    "hoist": 228,
                    "board": 526,
                    "exchanger": 226,
                }[name]
            )
            assert counts[1] < counts[0] <= limits[name]
            writer.save(
                OUT / (part + ".glb"),
                dict(schema="sidereal.station-kit/1", slots=list(SLOTS), pinned=PINNED),
            )


if __name__ == "__main__":
    export()
