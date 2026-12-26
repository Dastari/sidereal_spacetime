"""Assemble animated R004 drafts from the Blender R002 factory meshes.

R004 gives medium and larger machines one pipe inlet per lane, beside the belt
inlet, in place of the single one at the rear (#492). Small machines and those
that never take a fluid are the same as in R003.

Run python3 scripts/art_library/industry/variants_r004.py from the project root.
Pass one or more machine IDs to regenerate only those families. Coordinates in
this authoring file are Blender XYZ metres. The export rotates to glTF Y up.
"""

import copy
import itertools
import json
import math
import struct
import sys
from collections import defaultdict
from math import cos, sin, pi
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3] / "assets/art-library/industry"
PLANTS = {
    "extractor": (3, 2),
    "smelter": (3, 2),
    "chemical_refinery": (3, 2),
    "polymer_plant": (3, 2),
    "biotech_vat": (3, 2),
    "recycler": (3, 2),
    "composite_fabricator": (4, 2),
    "advanced_alloy_forge": (4, 2),
    "capital_forge": (5, 3),
    "drydock": (8, 4),
    "fabricator_sm": (2, 2),
    "fabricator_md": (3, 2),
    "fabricator_lg": (5, 3),
}
# Primary cladding, trim, frame, identification colour. Process media,
# warning lights and exposed metal retain their shared material identities.
PALETTES = {
    "federation": ((0.77, 0.83, 0.93), (0.016, 0.095, 0.46), (0.044, 0.095, 0.18), (0.04, 0.67, 1)),
    "riftjack": (
        (0.53, 0.045, 0.017),
        (0.109, 0.027, 0.031),
        (0.091, 0.078, 0.087),
        (1, 0.29, 0.013),
    ),
    "aurelian": ((1, 0.62, 0.012), (0.50, 0.46, 0.42), (0.105, 0.086, 0.094), (0.99, 0.86, 0.51)),
    "industrial": (
        (0.87, 0.22, 0.015),
        (0.15, 0.195, 0.21),
        (0.074, 0.087, 0.092),
        (0.99, 0.72, 0.035),
    ),
    "crystalline": (
        (0.24, 0.098, 0.49),
        (0.031, 0.43, 0.52),
        (0.052, 0.047, 0.163),
        (0.12, 1, 0.83),
    ),
}
SIZES = ("sm", "md", "lg", "xl")
# Same place as the pipe inlets of `machineLayout`.
PIPE_OFFSET, PIPE_HEIGHT = 0.84, 0.41
DURATIONS = {"off": 1.0, "on": 1.4, "idle": 3.0, "processing": 4.0, "error": 1.2}
ZERO = (0.0, 0.0, 0.0)
X, Y, Z = (1, 0, 0), (0, 1, 0), (0, 0, 1)


def gltf(v):
    return (v[0], v[2], -v[1])


def add(a, b):
    return tuple(x + y for x, y in zip(a, b))


def mul(v, s):
    return tuple(x * s for x in v)


def centre(vertices):
    return tuple(round((min(axis) + max(axis)) * 0.5, 4) for axis in zip(*vertices))


class Geometry:
    """Flat-shaded indexed mesh. Split normals survive the assembly changes."""

    def __init__(self):
        self.points = []
        self.normals = []
        self.indices = []

    def append(self, points, normals, indices):
        offset = len(self.points)
        self.indices.extend(offset + i for i in indices)
        self.points.extend(points)
        self.normals.extend(normals)

    def face(self, points):
        a, b, c = points[:3]
        u = add(b, mul(a, -1))
        v = add(c, mul(a, -1))
        n = tuple(u[i - 2] * v[i - 1] - u[i - 1] * v[i - 2] for i in range(3))
        normal = mul(n, 1 / math.hypot(*n))
        self.append(
            points,
            [gltf(normal)] * len(points),
            [k for i in range(2, len(points)) for k in (0, i - 1, i)],
        )


def islands(points, normals, indices):
    # Blender splits hard normals. Weld identical positions for connectivity
    # only, then retain the original indices and face normals on each part.
    parents = {p: p for p in points}

    def root(p):
        while parents[p] != p:
            parents[p] = parents[parents[p]]
            p = parents[p]
        return p

    for i in range(0, len(indices), 3):
        a, b, c = (root(points[k]) for k in indices[i : i + 3])
        parents[b] = parents[c] = a
    sets = defaultdict(list)
    for i in indices:
        sets[root(points[i])].append(i)
    for ids in sets.values():
        keys = dict.fromkeys(ids)
        lookup = {v: i for i, v in enumerate(keys)}
        yield [points[i] for i in keys], [normals[i] for i in keys], [lookup[i] for i in ids]


def load(name):
    raw = (ROOT / "r002" / (name + ".glb")).read_bytes()
    size = struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20 : 20 + size])

    def values(index):
        field = doc["accessors"][index]
        view = doc["bufferViews"][field["bufferView"]]
        stride = {"VEC3": 3, "SCALAR": 1}[field["type"]]
        code = {5123: "H", 5125: "I", 5126: "f"}[field["componentType"]]
        off = 28 + size + view.get("byteOffset", 0) + field.get("byteOffset", 0)
        return struct.unpack_from("<" + code * (stride * field["count"]), raw, off)

    sockets = {n["name"]: n.get("translation", ZERO) for n in doc["nodes"] if "mesh" not in n}
    pieces = []
    for mesh in doc["meshes"]:
        for p in mesh["primitives"]:
            mat = doc["materials"][p["material"]]["name"]
            pos = values(p["attributes"]["POSITION"])
            nor = values(p["attributes"]["NORMAL"])
            points = [(x, -z, y) for x, y, z in zip(*[iter(pos)] * 3)]
            normals = list(zip(*[iter(nor)] * 3))
            for verts, ns, ids in islands(points, normals, values(p["indices"])):
                pieces.append((mat, centre(verts), verts, ns, ids))
    return sockets, doc["materials"], pieces


class Lane:
    """Partition the authored solid islands by drive shaft and travel limits."""

    revision = "r004"
    # Small machines had no belt ports in this revision.
    manual_belts = False

    def __init__(self, name, source, manual):
        self.w, self.d = PLANTS[name]
        self.name = name
        self.manual = manual
        sockets, self.materials, pieces = source
        self.sockets = dict(sockets)
        if "fluid_in" in sockets:
            self.sockets["fluid_in"] = (-self.w / 2, PIPE_HEIGHT, -PIPE_OFFSET)
        self.drives = {}
        self.parts = defaultdict(lambda: defaultdict(Geometry))
        for mat, position, verts, ns, ids in pieces:
            key = self.classify(mat, *position)
            if key is not None:
                self.parts[key][mat].append(verts, ns, ids)
        if not self.drives:
            raise ValueError("No tool attachment on " + name)
        self.fittings()

    def drive(self, key, pivot, axis, amount, mode="spin"):
        self.drives[key] = (pivot, axis, amount, mode)
        return key

    def classify(self, m, x, y, z):
        # Retire only the exact R002 belt and coupler pieces on manual stock.
        a, b = abs(x), abs(y)
        name = self.name
        if (
            self.manual
            and a >= self.w / 2 - 0.51
            and b <= 0.371
            and round(z, 3) in (0.36, 0.505, 0.526, 0.604, 0.567, 0.523, 0.565)
        ):
            return None
        if a == 0.34 and z == 0.41 and y > 0:
            # Inlets moved to the intake face, one per lane.
            if self.manual or x < 0:
                return None
            if y > self.d / 2 - 0.22:
                return "couplers"
        if name == "extractor":
            if (m == "Copper" and z > 0.4) or (m == "Brushed steel" and z == 2.04):
                return self.drive("auger", (-0.39, 0, 0), Z, -2)
        if name == "smelter" and m == "Oxide" and z == 1.309:
            return self.drive("furnace collar", ZERO, Z, 1)
        if name == "chemical_refinery" and m == "Brushed steel" and y == -0.516 and z == 0.623:
            return self.drive("condenser", (0, y, z), X, 2)
        if name == "polymer_plant" and m == "Copper" and z == 1.071:
            return self.drive("extrusion screw", (0, 0, z), X, 2)
        if name == "biotech_vat" and m == "Marine" and z == 0.972:
            return self.drive("agitation baffles", (-0.112, 0, 0), Z, 1)
        if name == "recycler" and (
            (z == 1.068 and a == 0.36)
            or (m == "Carbon" and b < 0.51 and 0.74 < z < 1.4 and a < 0.69)
        ):
            direction = 1 if x > 0 else -1
            return self.drive(
                "rotor " + str(direction), (0.36 * direction, 0, 1.068), Y, direction * 2
            )
        if name == "composite_fabricator":
            if x == -1.16 and z == 0.949:
                return self.drive("tow spools", (-1.16, 0, 0.949), Y, 1)
            if x == 0.772 and z == 0.904:
                return self.drive("nip roller", (0.772, 0, 0.904), Y, -2)
        if name == "advanced_alloy_forge" and x == y == 0 and z in (1.313, 1.164, 1.652):
            return self.drive("ram", ZERO, Z, -0.21, "press")
        if name == "capital_forge" and m == "Copper" and z > 0.3:
            return self.drive("induction winding", (0, 0, 1.451), X, 1)
        if name == "fabricator_sm":
            if y == -0.115 and z > 0.6:
                return self.drive("quill", ZERO, Z, -0.024, "press")
            if z in (0.604, 0.667) and b < 0.08:
                return self.drive("cross slide", ZERO, X, 0.113, "shuttle")
        if name == "fabricator_md":
            if z in (0.753, 0.681):
                return self.drive("index chuck", ZERO, Z, 1)
            if z > 0.699 and (a > 0.46 or (a == 0.076 and z > 0.9)):
                s = 1 if x > 0 else -1
                return self.drive(
                    "weld arm " + str(s), (0.664 * s, -0.193 * s, 0), Z, 0.177, "rock"
                )
        if name == "fabricator_lg" and x > 0.4 and z > 0.699:
            return self.drive("weld arm", (1.291, 0.425, 0), Z, -0.28, "rock")
        if name == "fabricator_lg" and x < 0.4 and z > 0.82:
            return self.drive("portal carriage", ZERO, X, 0.89, "shuttle")
        if name == "drydock" and z > 1.23 and b > 0.7:
            s = 1 if y > 0 else -1
            return self.drive("cradle " + str(s), (0, 1.39 * s, 1.104), X, s * 0.28, "rock")
        if m in ("Output", "Plasma", "Culture"):
            return "lit"
        return "housing"

    def prism(self, key, m, low, high):
        shape = self.parts[key][m]
        shape.face(low[::-1])
        shape.face(high)
        for i in range(len(low)):
            shape.face([low[i - 1], low[i], high[i], high[i - 1]])

    def box(self, key, m, pos, size, clip=0):
        x, y, z = pos
        a, b, c = mul(size, 0.5)
        if clip:
            u, v = a - clip, b - clip
            corners = [(-u, -b), (u, -b), (a, -v), (a, v), (u, b), (-u, b), (-a, v), (-a, -v)]
        else:
            corners = [(-a, -b), (a, -b), (a, b), (-a, b)]
        self.prism(key, m, *[[(x + i, y + j, z + h) for i, j in corners] for h in (-c, c)])

    def cylinder(self, key, m, pos, r, h, n=10, axis=Z):
        def point(angle, d):
            u, v = r * cos(angle), r * sin(angle)
            return add(pos, (u, v, d) if axis == Z else (d, u, v) if axis == X else (v, d, u))

        self.prism(key, m, *[[point(i * 2 * pi / n, z) for i in range(n)] for z in (-h / 2, h / 2)])

    def fittings(self):
        w, d = self.w, self.d
        body = "housing"
        # Provide a tactile rotational reference on otherwise smooth drums.
        for key, (p, axis, _, mode) in self.drives.items():
            if key == "condenser":
                for x in (-0.536, 0.536):
                    self.box(key, "Hazard", (x, -0.516, 0.875), (0.067, 0.087, 0.034))
            if key == "extrusion screw":
                for i in range(6):
                    a = pi * i / 3
                    self.box(
                        key,
                        "Porcelain",
                        (-0.283 + i * 0.164, 0.3 * cos(a), 1.071 + 0.3 * sin(a)),
                        (0.061, 0.042, 0.05),
                    )
            if key in ("tow spools", "nip roller"):
                self.box(
                    key,
                    "Hazard",
                    (p[0] + 0.184, -0.587 if key == "tow spools" else -0.745, p[2]),
                    (0.092, 0.034, 0.064),
                )
        if self.name == "advanced_alloy_forge":
            self.cylinder(body, "Gunmetal", (0, 0, 1.745), 0.318, 0.42)
        for side in (-1, 1):
            x = side * (w / 2 - 0.27)
            if self.manual:
                self.drawer(side, x)
            elif side > 0 or "solid_in" in self.sockets:
                self.gate(side, x)
        if not self.manual and "fluid_in" in self.sockets:
            # A short flanged pipe that turns down into the chassis.
            face, y, z = -w / 2, PIPE_OFFSET, PIPE_HEIGHT
            self.cylinder(body, "Brushed steel", (face + 0.24, y, z), 0.112, 0.4, 12, X)
            self.cylinder(body, "Brushed steel", (face + 0.44, y, z - 0.066), 0.112, 0.18, 12)
            self.cylinder(body, "Gunmetal", (face + 0.44, y, z + 0.034), 0.124, 0.13, 12)
            for dx, radius, length, m in [
                (0.18, 0.142, 0.15, "Gunmetal"),
                (0.072, 0.155, 0.095, "Hazard"),
                (0.022, 0.105, 0.044, "Carbon"),
            ]:
                self.cylinder(body, m, (face + dx, y, z), radius, length, 12, X)
        # Status mast stays inside the front right mounting foot.
        x, y = w / 2 - 0.25, -d / 2 + 0.25
        self.cylinder(body, "Gunmetal", (x, y, 0.603), 0.088, 0.47)
        self.cylinder(body, "Carbon", (x, y, 0.978), 0.095, 0.411)
        for i, (key, mat) in enumerate(
            [("ready", "Standby"), ("run", "Active"), ("alert", "Alarm")]
        ):
            z = 0.852 + 0.119 * i
            self.cylinder(key, mat, (x, y, z), 0.114, 0.088)
            self.drives[key] = ((x, y, z), Z, 1, "lamp")
        self.cylinder(body, "Enamel", (x, y, 1.182), 0.128, 0.079)

    def drawer(self, side, x):
        body = "housing"
        # Inboard guides support the travel of a lipped cassette.
        key = self.drive(
            "load drawer" if side < 0 else "unload drawer",
            ZERO,
            X,
            side * 0.114,
            "in" if side < 0 else "out",
        )
        self.box(body, "Gunmetal", (x, 0, 0.365), (0.47, 0.78, 0.173), 0.044)
        x -= side * 0.095
        self.box(key, "Brushed steel", (x, 0, 0.49), (0.463, 0.716, 0.128), 0.049)
        self.box(key, "Carbon", (x, 0, 0.554), (0.353, 0.586, 0.012), 0.025)
        for s in (-1, 1):
            self.box(key, "Trim", (x, s * 0.325, 0.602), (0.446, 0.068, 0.148))
        self.box(key, "Enamel", (x + side * 0.2, 0, 0.555), (0.057, 0.662, 0.184))
        self.box(key, "Carbon", (x + side * 0.234, 0, 0.565), (0.032, 0.347, 0.083))
        self.box(
            key,
            "Hazard" if side < 0 else "Marine",
            (x + side * 0.258, 0, 0.565),
            (0.031, 0.276, 0.037),
        )

    def gate(self, side, x):
        body = "housing"
        key = self.drive(
            "inlet gate" if side < 0 else "outlet gate",
            ZERO,
            Z,
            0.37,
            "in" if side < 0 else "out",
        )
        for s in (-1, 1):
            self.box(body, "Trim", (x, s * 0.348, 0.813), (0.163, 0.078, 0.602), 0.018)
        self.box(body, "Enamel", (x, 0, 1.113), (0.196, 0.843, 0.208), 0.037)
        self.box(body, "Trim", (x, 0, 1.269), (0.158, 0.728, 0.166), 0.018)
        self.box(body, "Carbon", (x + side * 0.10, 0, 1.12), (0.015, 0.573, 0.107))
        self.box(
            "lit",
            "Hazard" if side < 0 else "Output",
            (x + side * 0.111, 0, 1.12),
            (0.011, 0.404, 0.042),
        )
        self.box(key, "Brushed steel", (x, 0, 0.779), (0.071, 0.608, 0.381))
        for z in (0.675, 0.762, 0.849):
            self.box(key, "Gunmetal", (x + side * 0.035, 0, z), (0.026, 0.563, 0.037))

    def trim(self, theme):
        # Front wear plates face the operator. Different cheek outlines,
        # ventilation, handholds and guards identify the five hull families.
        x, y = -self.w / 2 + 0.25, -self.d / 2 + 0.25
        key = "livery"

        def cheek(points, offset, thickness, mat):
            rings = [[(x + u, y + t, z) for u, z in points] for t in (offset, offset - thickness)]
            self.prism(key, mat, *rings)

        def tag(u, z, w, h, m="Signal"):
            self.box(key, m, (x + u, y - 0.181, z), (w, 0.034, h))

        self.box(key, "Trim", (x, y, 0.50), (0.346, 0.259, 0.38), 0.049)
        if theme == "federation":
            cheek(
                [
                    (-0.164, 0.40),
                    (0.356, 0.40),
                    (0.356, 0.766),
                    (0.23, 0.888),
                    (-0.086, 0.888),
                    (-0.164, 0.81),
                ],
                -0.07,
                0.093,
                "Enamel",
            )
            tag(0.102, 0.631, 0.406, 0.265, "Trim")
            for i in (-1, 0, 1):
                tag(0.102 + i * 0.104, 0.635, 0.062, 0.148)
            self.box(key, "Enamel", (x + 0.093, y - 0.053, 0.89), (0.412, 0.235, 0.054), 0.023)
        elif theme == "riftjack":
            cheek(
                [(-0.18, 0.409), (0.414, 0.409), (0.318, 0.701), (0.12, 0.896), (-0.184, 0.658)],
                -0.068,
                0.103,
                "Enamel",
            )
            for i in range(3):
                u = 0.133 * i - 0.154
                cheek(
                    [(u, 0.44), (u + 0.066, 0.44), (u + 0.145, 0.616), (u + 0.079, 0.616)],
                    -0.172,
                    0.023,
                    "Signal",
                )
            for i in range(2):
                self.cylinder(
                    key, "Gunmetal", (x + 0.072 * i, y + 0.055, 0.79), 0.057, 0.263 + 0.131 * i, 8
                )
                self.cylinder(
                    key, "Copper", (x + 0.072 * i, y + 0.055, 0.88 + 0.067 * i), 0.061, 0.04, 8
                )
        elif theme == "aurelian":
            cheek(
                [(-0.18, 0.388), (0.362, 0.388), (0.362, 0.691), (0.214, 0.828), (-0.18, 0.828)],
                -0.083,
                0.089,
                "Enamel",
            )
            tag(0.059, 0.602, 0.358, 0.232, "Carbon")
            cheek(
                [(-0.044, 0.601), (0.058, 0.51), (0.16, 0.601), (0.058, 0.695)],
                -0.201,
                0.018,
                "Signal",
            )
            self.box(key, "Enamel", (x + 0.083, y, 0.838), (0.561, 0.367, 0.089), 0.042)
        elif theme == "industrial":
            self.box(key, "Enamel", (x + 0.061, y - 0.054, 0.586), (0.48, 0.222, 0.43), 0.032)
            for i in range(4):
                tag(0.053, 0.49 + i * 0.066, 0.321, 0.036, "Carbon")
            for dx in (-0.151, 0.267):
                self.cylinder(key, "Brushed steel", (x + dx, y - 0.176, 0.586), 0.032, 0.483)
            self.box(key, "Signal", (x + 0.057, y - 0.179, 0.822), (0.451, 0.063, 0.064))
        else:
            cheek(
                [(-0.19, 0.414), (0.337, 0.414), (0.357, 0.641), (0.079, 0.963), (-0.19, 0.641)],
                -0.044,
                0.119,
                "Enamel",
            )
            for i in (-1, 0, 1):
                u = 0.079 + 0.143 * i
                cheek(
                    [(u - 0.053, 0.538), (u, 0.46), (u + 0.053, 0.538), (u, 0.83 - 0.142 * abs(i))],
                    -0.163,
                    0.041,
                    "Signal",
                )
        # Joined variants have a structural tie at every lane boundary.
        if not self.manual:
            for s in (-1, 1):
                pos = s * (self.w / 2 - 0.244)
                self.box("tie", "Gunmetal", (pos, self.d / 2, 0.352), (0.24, 0.52, 0.115), 0.044)
                self.box("tie", "Enamel", (pos, self.d / 2, 0.427), (0.18, 0.297, 0.046), 0.032)
                for t in (-1, 1):
                    self.cylinder(
                        "tie", "Carbon", (pos, self.d / 2 + 0.084 * t, 0.46), 0.031, 0.026, 6
                    )
            # The outgoing gates share an elevated signal trunk and a braced
            # centre stanchion at each boundary. It clears the status masts.
            u = self.w / 2 - 0.27
            self.box("tie", "Trim", (u, self.d / 2, 1.386), (0.128, self.d + 0.016, 0.109))
            self.box("tie", "Enamel", (u, self.d / 2, 0.892), (0.14, 0.143, 0.938), 0.021)
            self.box("tie", "Signal", (u, self.d / 2, 1.447), (0.057, self.d - 0.10, 0.019))
            for side in (-1, 1):
                self.box(
                    "tie",
                    "Brushed steel",
                    (u, self.d / 2 + side * 0.165, 1.373),
                    (0.172, 0.078, 0.164),
                )
            if "fluid_out" in self.sockets:
                u = self.sockets["fluid_out"][0]
                self.cylinder(
                    "tie",
                    "Brushed steel",
                    (u, self.d * 0.75 - 0.015, 0.41),
                    0.105,
                    self.d * 0.5 + 0.065,
                    12,
                    Y,
                )
                self.cylinder("tie", "Trim", (u, self.d * 0.5, 0.41), 0.145, 0.177, 12, Y)


def motion(clip, key, drive):
    """Normalised time keys. Every clip sets every actuator to avoid retained poses."""
    pivot, axis, amount, mode = drive
    if mode == "lamp":
        keys = {
            "off": [(0, 1), (0.3, 0), (1, 0)] if key == "ready" else [(0, 0), (1, 0)],
            "on": [(0, 0), (0.14, 1), (0.34, 0), (0.81, 0), (1, int(key == "ready"))],
            "idle": [(0, 1), (0.5, 0.37), (1, 1)] if key == "ready" else [(0, 0), (1, 0)],
            "processing": (
                [(0, 0.45), (0.16, 1), (0.79, 1), (1, 0.45)] if key == "run" else [(0, 0), (1, 0)]
            ),
            "error": (
                [(0, 0), (0.1, 1), (0.31, 0), (0.45, 1), (0.64, 0), (1, 0)]
                if key == "alert"
                else [(0, 0), (1, 0)]
            ),
        }[clip]
        return "scale", [(t, (f, f, f)) for t, f in keys]
    keys = [(0, 0), (1, 0)]
    if mode in ("in", "out"):
        if clip == "processing":
            keys = [(0, 0), (0.08, 1), (0.235, 1), (0.31, 0), (1, 0)]
            if mode == "out":
                keys = [(1 - t, f) for t, f in reversed(keys)]
        elif clip == "on":
            keys = [(0, 0), (0.24, 0), (0.51, 0.57), (0.81, 0), (1, 0)]
        elif clip == "off":
            keys = [(0, 0.31), (0.32, 0), (1, 0)]
    elif clip == "processing":
        if mode == "spin":
            keys = [(0, 0)] + [(0.14 + 0.72 * i / 16, i / 16) for i in range(17)] + [(1, 1)]
        elif mode == "press":
            keys = [
                (0, 0),
                (0.21, 0),
                (0.35, 1),
                (0.39, 1),
                (0.5, 0),
                (0.62, 1),
                (0.69, 1),
                (0.81, 0),
                (1, 0),
            ]
        elif mode == "rock":
            keys = [(0, 0), (0.2, 0), (0.43, 1), (0.61, 0.88), (0.68, 1), (0.85, 0), (1, 0)]
        else:
            keys = [(0, 0), (0.2, -0.62), (0.42, 0.26), (0.62, -0.35), (0.81, 0.16), (1, 0)]
    elif clip == "on" and mode == "spin":
        keys = [(0, 0), (0.22, 0), (0.54, 0.043), (0.85, 0), (1, 0)]
    elif clip == "on" and mode != "spin":
        keys = [(0, 0), (0.45, 0.19), (0.80, 0), (1, 0)]
    if mode in ("spin", "rock"):

        def quaternion(val):
            r = amount * val * (pi if mode == "spin" else 0.5)
            return (*mul(gltf(axis), sin(r)), cos(r))

        return "rotation", [(t, quaternion(f)) for t, f in keys]
    return "translation", [(t, gltf(mul(axis, amount * f))) for t, f in keys]


def material(name, color, glow=False):
    m = {
        "name": name,
        "pbrMetallicRoughness": {
            "baseColorFactor": [*color, 1],
            "metallicFactor": 0.24,
            "roughnessFactor": 0.31,
        },
    }
    if glow:
        m["emissiveFactor"] = color
    return m


def palette(source, theme):
    a, b, frame, signal = PALETTES[theme]
    table = {m["name"]: copy.deepcopy(m) for m in source}
    for name, rgb in [
        ("Indigo", b),
        ("Gunmetal", frame),
        ("Porcelain", a),
        ("Oxide", a),
        ("Marine", b),
        ("Hazard", a),
    ]:
        if name in table:
            table[name]["pbrMetallicRoughness"]["baseColorFactor"] = [*rgb, 1]
    for name, rgb in [
        ("Enamel", a),
        ("Trim", b),
        ("Signal", signal),
        ("Standby", (0.036, 0.82, 0.43)),
        ("Active", (0.019, 0.68, 1)),
        ("Alarm", (1, 0.027, 0.013)),
        ("Marine", b),
        ("Hazard", (1, 0.35, 0.02)),
    ]:
        table.setdefault(name, material(name, rgb, name in ("Standby", "Active", "Alarm")))
    return table


class GLB:
    def __init__(self, materials):
        self.materials = materials
        self.doc = {
            "asset": {
                "version": "2.0",
                # Unchanged label, so files that R004 did not touch stay byte-identical.
                "generator": "Sidereal · Blender R002 / parallel assembly R003",
            },
            "scene": 0,
            "scenes": [{"nodes": []}],
            "nodes": [],
            "materials": [],
            "meshes": [],
            "accessors": [],
            "bufferViews": [],
            "animations": [],
        }
        self.data = bytearray()
        self.lookup = {}
        self.material_ids = {}

    def accessor(self, values, kind, index=False, bounds=False, vertex=False):
        code, component = ("H", 5123) if index else ("f", 5126)
        flat = values if kind == "SCALAR" else list(itertools.chain.from_iterable(values))
        raw = struct.pack("<" + str(len(flat)) + code, *flat)
        key = (kind, component, bounds, vertex, raw)
        if key in self.lookup:
            return self.lookup[key]
        i = len(self.doc["accessors"])
        self.lookup[key] = i
        self.doc["bufferViews"].append(
            {"buffer": 0, "byteOffset": len(self.data), "byteLength": len(raw)}
        )
        if index or vertex:
            self.doc["bufferViews"][-1]["target"] = 34963 if index else 34962
        self.data.extend(raw)
        self.data.extend(bytes(-len(raw) % 4))
        entry = {"bufferView": i, "componentType": component, "type": kind, "count": len(values)}
        if bounds:
            for name, fn in [("min", min), ("max", max)]:
                entry[name] = [fn(flat)] if kind == "SCALAR" else [fn(v) for v in zip(*values)]
        self.doc["accessors"].append(entry)
        return i

    def slot(self, m):
        if m not in self.material_ids:
            self.material_ids[m] = len(self.doc["materials"])
            self.doc["materials"].append(self.materials[m])
        return self.material_ids[m]

    def mesh(self, key, parts, pivot):
        primitives = []
        for m, geo in parts.items():
            points = [gltf((x - pivot[0], y - pivot[1], z - pivot[2])) for x, y, z in geo.points]
            primitives.append(
                {
                    "material": self.slot(m),
                    "indices": self.accessor(geo.indices, "SCALAR", True),
                    "attributes": {
                        "POSITION": self.accessor(points, "VEC3", bounds=True, vertex=True),
                        "NORMAL": self.accessor(geo.normals, "VEC3", vertex=True),
                    },
                }
            )
        return self.add_mesh(key, primitives)

    def add_mesh(self, key, primitives):
        self.doc["meshes"].append({"name": key, "primitives": primitives})
        return len(self.doc["meshes"]) - 1

    def node(self, name, translation, **extra):
        idx = len(self.doc["nodes"])
        self.doc["nodes"].append(dict(name=name, translation=translation, **extra))
        self.doc["scenes"][0]["nodes"].append(idx)
        return idx

    def animate(self, clip, targets):
        channels = []
        samplers = []
        known = {}
        for node, key, drive, lane_index in targets:
            step = key in ("lit", "dark")
            if step:
                # Two material states share geometry. Flip with a step sampler
                # so the work lights go dark without shrinking the assembly.
                flags = {
                    "off": [(0, 1), (0.29, 0), (1, 0)],
                    "on": [(0, 0), (0.28, 1), (1, 1)],
                    "idle": [(0, 1), (1, 1)],
                    "processing": [(0, 1), (1, 1)],
                    "error": [(0, 0), (1, 0)],
                }
                path = "scale"
                keys = [(t, (int(bool(val) == (key == "lit")),) * 3) for t, val in flags[clip]]
            else:
                path, keys = motion(clip, key, drive)
                if clip == "processing" and lane_index:
                    # Offset firing order without changing the loop endpoints.
                    keys = [(t + 0.018 * lane_index if 0 < t < 1 else t, f) for t, f in keys]
            origin = self.doc["nodes"][node]["translation"] if path == "translation" else ZERO
            values = [add(origin, v) if path == "translation" else v for _, v in keys]
            t = self.accessor([t * DURATIONS[clip] for t, _ in keys], "SCALAR", bounds=True)
            v = self.accessor(values, "VEC4" if path == "rotation" else "VEC3")
            if (t, v, step) not in known:
                known[t, v, step] = len(samplers)
                samplers.append(
                    {"input": t, "output": v, "interpolation": "STEP" if step else "LINEAR"}
                )
            channels.append({"sampler": known[t, v, step], "target": {"node": node, "path": path}})
        self.doc["animations"].append(dict(name=clip, channels=channels, samplers=samplers))

    def write(self, path):
        if any("extensions" in m for m in self.doc["materials"]):
            self.doc["extensionsUsed"] = ["KHR_materials_emissive_strength"]
        self.doc["buffers"] = [{"byteLength": len(self.data)}]
        raw = json.dumps(self.doc, separators=(",", ":"), allow_nan=False).encode()
        raw += b" " * (-len(raw) % 4)
        path.parent.mkdir(exist_ok=True, parents=True)
        with path.open("wb") as f:
            f.write(
                struct.pack(
                    "<4sIII4s", b"glTF", 2, 28 + len(raw) + len(self.data), len(raw), b"JSON"
                )
            )
            f.write(raw)
            f.write(struct.pack("<I4s", len(self.data), b"BIN\0"))
            f.write(self.data)


def build(lane, theme, size, n, *, target=None, hidden=(), carriers=None):
    glb = GLB(palette(lane.materials, theme))
    targets = []
    meshes = {}
    for key, parts in lane.parts.items():
        pivot = lane.drives[key][0] if key in lane.drives else ZERO
        meshes[key] = glb.mesh(key, parts, pivot)
    if "lit" in meshes:
        dark = [
            dict(p, material=glb.slot("Carbon"))
            for p in glb.doc["meshes"][meshes["lit"]]["primitives"]
        ]
        meshes["dark"] = glb.add_mesh("unpowered surfaces", dark)
    for i in range(n):
        suffix = "" if i == 0 else "_" + str(i + 1)
        offset = (i - (n - 1) / 2) * lane.d
        for port, (x, y, z) in lane.sockets.items():
            if port == "fluid_out":
                if not lane.manual and i == n - 1:
                    glb.node(port, (x, y, -lane.d * n / 2))
            elif not (
                lane.manual
                and port.startswith("fluid_" if lane.manual_belts else ("solid_", "fluid_"))
            ):
                glb.node(port + suffix, (x, y, z - offset))
        if lane.manual:
            for port, sign in [("manual_in", -1), ("manual_out", 1)]:
                glb.node(port, (sign * (lane.w / 2 - 0.25), 0.56, 0))
        for key, idx in meshes.items():
            if (key == "tie" and i == n - 1) or (key == "couplers" and i < n - 1):
                continue
            drive = lane.drives.get(key)
            origin = gltf(add(drive[0] if drive else ZERO, (0, offset, 0)))
            hide = key in ("run", "alert", "dark") or key in hidden
            node = glb.node(
                "GEO-" + key + suffix, origin, mesh=idx, **({"scale": ZERO} if hide else {})
            )
            if drive or key in ("lit", "dark"):
                targets.append((node, key, drive, i))
            if carriers and key in carriers:
                carrier = carriers[key]
                targets.append((node, carrier, lane.drives[carrier], i))
    for clip in DURATIONS:
        glb.animate(clip, targets)
    glb.write(target or ROOT / lane.revision / lane.name / (theme + "-" + size + ".glb"))


def generate(name):
    source = load(name)
    for manual in (True, False):
        lane = Lane(name, source, manual)
        for theme in PALETTES:
            for key in ("livery", "tie"):
                lane.parts.pop(key, None)
            lane.trim(theme)
            for n, size in enumerate(SIZES, 1):
                if manual == (n == 1):
                    build(lane, theme, size, n)


if __name__ == "__main__":
    for name in sys.argv[1:] or PLANTS:
        generate(name)
        print(name, flush=True)
