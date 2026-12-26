"""Build the private Orbital r001 template kit with Blender 4.3.

blender -b --factory-startup --python-exit-code 1 -P scripts/art_library/orbital_kit.py
Pass -- --out /tmp/kit to rebuild outside the repository. No runtime copies.
"""

import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import struct
import subprocess
import sys

import bpy

ROOT = Path(__file__).resolve().parents[2]
TEMPLATE = json.loads(
    (
        ROOT / "assets/runtime/ship-study/template-authored-r001/manifest.json"
    ).read_text()
)
SOURCES = {p["id"]: p for p in TEMPLATE["pieces"]}
PROPS = json.loads(
    (
        ROOT / "assets/runtime/ship-study/wayfarer-authored-r001/manifest.json"
    ).read_text()
)
PALETTE = TEMPLATE["palette"]
COMPONENTS = json.loads(
    (ROOT / "packages/content/src/ship-components.v1.json").read_text()
)["components"]


def material(name):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    slot = name.split("~")[0]
    family_key = slot.split(".")[0]
    data = PALETTE[
        {
            "ion": "emit_a",
            "core": "emit_a",
            "trace": "emit_a",
            "alarm": "emit_b",
            "rotor": "metal",
            "gun_plate": "primary",
            "gun_mark": "accent",
            "gun_guard": "accent",
            "gun_head": "accent",
            "emit_a@gun": "emit_a",
            "emit_c@gun": "emit_a",
            "emit_w@gun": "emit_a",
        }.get(family_key, slot if slot in PALETTE else slot.split("@")[0])
    ]
    # Keep the gun kit's authored slot names for paint and gun-lamps.ts.
    if slot == "emit_a@gun":
        data = dict(data, strength=0.64)
    elif slot == "emit_c@gun":
        data = dict(data, colour=[1, 0.05, 0.62], strength=0.4)
    elif slot == "emit_w@gun":
        data = dict(data, colour=[1, 0.44, 0.07], strength=0)
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    rgba = (*data["colour"], 1)
    mat.diffuse_color = rgba
    bsdf.inputs["Base Color"].default_value = rgba
    # Match the existing template finish and metadata so painted and curved pieces batch.
    family = data["family"]
    mat["sr_palette"] = mat["authored_source_name"] = mat["sourceSlotName"] = slot
    mat["sr_palette_kind"] = data["kind"]
    mat["sr_family"] = mat["family"] = family
    bsdf.inputs["Metallic"].default_value = 0.85 if family == "metal" else 0
    bsdf.inputs["Roughness"].default_value = {
        "plastic-light": 0.32,
        "plastic-dark": 0.38,
        "plastic-colour": 0.27,
        "metal": 0.34,
    }.get(family, 0.30)
    if not data["strength"]:
        bsdf.inputs["Coat Weight"].default_value = (
            0.18 if family == "plastic-deck" else (0 if family == "metal" else 0.08)
        )
        bsdf.inputs["Coat Roughness"].default_value = (
            0.14 if family == "plastic-deck" else 0.20
        )
    if data["strength"]:
        bsdf.inputs["Emission Color"].default_value = rgba
        bsdf.inputs["Emission Strength"].default_value = data["strength"]
    if family == "glass":
        mat.surface_render_method = "BLENDED"
        bsdf.inputs["Alpha"].default_value = 0.31
        bsdf.inputs["Roughness"].default_value = 0.15
    return mat


class Block:
    """One joined mesh. Cut the exposed rim only, keeping the socket plane flat."""

    def __init__(self, name, height=1):
        self.name, self.height = name, height
        self.verts, self.faces, self.slots = [], [], []

    def panel(
        self, slot, x, z, width, height, back, front, cut=0.04, lip=0.012, *, top=False
    ):
        # In the face frame +Y is outboard. Reverse the extrusion for cabin-side panels.
        assert width > 0 and height > 0 and front != back
        sign = 1 if front > back else -1
        c = min(cut, width * 0.35, height * 0.35)
        r = min(lip, width / 5, height / 5, abs(front - back) * 0.6, c * 0.65)

        def ring(inset, depth):
            a, b, u, v = x + inset, z + inset, x + width - inset, z + height - inset
            k = c - inset * 0.52
            path = (
                [
                    (a + k, b),
                    (u - k, b),
                    (u, b + k),
                    (u, v - k),
                    (u - k, v),
                    (a + k, v),
                    (a, v - k),
                    (a, b + k),
                ]
                if c
                else [(a, b), (u, b), (u, v), (a, v)]
            )
            ids = list(range(len(self.verts), len(self.verts) + len(path)))
            for p, q in path:
                self.verts.append((p, q, depth) if top else (p, depth, q / self.height))
            return ids if (sign > 0) == top else ids[::-1]

        def face(ids):
            self.faces.append(ids)
            self.slots.append(slot)

        base = ring(0, back)
        face(base[::-1])
        for inset, depth in (
            [(0, front - sign * r), (r, front)] if r else [(0, front)]
        ):
            cap = ring(inset, depth)
            for i in range(len(cap)):
                face([base[i - 1], base[i], cap[i], cap[i - 1]])
            base = cap
        face(base)

    def joint(self, start, name):
        """Keep a rigid subassembly on its own primitives across paint changes."""
        self.slots[start:] = [slot + "~" + name for slot in self.slots[start:]]

    def object(self):
        name = "GEO-" + self.name
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.verts, [], self.faces)
        slots = sorted(set(self.slots))
        for slot in slots:
            mesh.materials.append(material(slot))
        for face, slot in zip(mesh.polygons, self.slots):
            face.material_index = slots.index(slot)
        assert not mesh.validate() and all(face.area > 1e-10 for face in mesh.polygons)
        mesh.update()
        # Planar unwrap in the socket frame. Carry UV0 through cuts and mirroring.
        uv = mesh.uv_layers.new(name="Coating")
        for face in mesh.polygons:
            axis = max(range(3), key=lambda i: abs(face.normal[i]))
            a, b = ((1, 2), (0, 2), (0, 1))[axis]
            for i in face.loop_indices:
                v = mesh.vertices[mesh.loops[i].vertex_index].co
                uv.data[i].uv = (v[a], 1 - v[b])
        ob = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(ob)
        return ob


def hull(style):
    # Structural core, rebate, sill, crown and two electrical rails are continuous across joins.
    part = Block("hull.straight." + style, 3.5)
    p = part.panel
    p("dark", 0, 0.002, 1, 3.496, -0.15, 0.12, 0)
    for z in (0, 3.27):
        p("secondary", 0, z, 1, 0.23, -0.22, 0.32, 0.026)
        p("trim", 0.04, z + 0.04, 0.92, 0.15, 0.31, 0.36, 0.035)
        for x in (0.10, 0.82):
            p("metal", x, z + 0.08, 0.08, 0.063, 0.35, 0.37, 0)
    p("trim", 0.02, 0.26, 0.96, 2.98, 0.1, 0.235, 0.095, 0.025)
    p("secondary", 0.077, 0.34, 0.846, 2.78, 0.23, 0.262, 0.075)
    p(
        "secondary" if style == "b" else "primary",
        0.046,
        0.35,
        0.908,
        0.49,
        0.25,
        0.365,
        0.075,
        0.024,
    )
    p("dark", 0.17, 0.47, 0.66, 0.17, 0.36, 0.382, 0.025)
    for x in (0.21, 0.31, 0.41, 0.51, 0.61, 0.71):
        p("trim", x, 0.49, 0.051, 0.13, 0.38, 0.395, 0)
    for x in (0.035, 0.87):
        p(
            "secondary" if style == "c" else "primary",
            x,
            0.90,
            0.095,
            1.98,
            0.224,
            0.315,
            0.032,
        )
        p("dark", x + 0.01, 1.17, 0.075, 0.51, 0.31, 0.345, 0.022)
        p("emit_b", x + 0.022, 1.23, 0.051, 0.37, 0.34, 0.363, 0.014)
    p("dark", 0.175, 2.77, 0.65, 0.27, 0.25, 0.34, 0.055)
    p("emit_a", 0.232, 2.852, 0.536, 0.084, 0.335, 0.356, 0.018)
    if style == "a":  # radiator with deep shadow gaps
        p("primary", 0.145, 0.938, 0.71, 1.74, 0.25, 0.36, 0.085, 0.023)
        p("dark", 0.205, 1.10, 0.59, 1.415, 0.35, 0.374, 0.055)
        for i in range(8):
            p("secondary", 0.24, 1.17 + i * 0.164, 0.52, 0.085, 0.37, 0.42, 0.02, 0.012)
    elif style == "b":  # locking cheeks and service hatch
        p("secondary", 0.15, 0.936, 0.70, 1.75, 0.25, 0.368, 0.077, 0.026)
        p("primary", 0.17, 1.12, 0.66, 1.41, 0.36, 0.42, 0.082, 0.035)
        p("accent", 0.165, 1.975, 0.67, 0.32, 0.405, 0.45, 0.043)
        p("secondary", 0.215, 1.375, 0.57, 0.095, 0.416, 0.427, 0.022)
        for x in (0.203, 0.70):
            for z in (1.25, 2.32):
                p("metal", x, z, 0.09, 0.058, 0.414, 0.434, 0)
        p("dark", 0.296, 1.665, 0.408, 0.23, 0.41, 0.443, 0.045)
        p("metal", 0.34, 1.734, 0.32, 0.092, 0.44, 0.476, 0.02)
        for i in range(3):
            p("hazard", 0.33 + i * 0.125, 2.08, 0.077, 0.084, 0.44, 0.46, 0)
    else:  # exposed heat exchange spines
        p("dark", 0.15, 0.98, 0.70, 1.73, 0.25, 0.32, 0.052)
        for i, slot in enumerate(("metal", "accent", "metal")):
            x = 0.23 + 0.202 * i
            p(slot, x, 1.14, 0.14, 1.41, 0.315, 0.421, 0.049, 0.039)
            for z in (1.29, 2.30):
                p("trim", x - 0.021, z, 0.182, 0.14, 0.30, 0.446, 0.022)
        for z in (1, 2.49):
            p("primary", 0.145, z, 0.71, 0.194, 0.264, 0.452, 0.05, 0.024)
    # Inboard lining. Kept inside the existing quarter-metre clearance.
    p("wall_dark", 0.023, 0.29, 0.954, 2.91, -0.13, -0.19, 0.05)
    p("primary", 0.083, 0.81, 0.834, 2.06, -0.18, -0.205, 0.075)
    p("trim", 0.03, 0.45, 0.94, 0.18, -0.184, -0.22, 0.025)
    p("dark", 0.065, 2.925, 0.87, 0.212, -0.18, -0.23, 0.04)
    p(
        "emit_b" if style == "a" else "emit_a",
        0.14,
        2.976,
        0.72,
        0.095,
        -0.225,
        -0.25,
        0.026,
    )
    if style == "c":
        p("secondary", 0.15, 1.23, 0.70, 1.14, -0.197, -0.226, 0.054)
        for i, w in enumerate((0.42, 0.28, 0.50, 0.19)):
            p("emit_a", 0.24, 2.12 - 0.11 * i, w, 0.037, -0.22, -0.24, 0)
        p("emit_b", 0.24, 1.37, 0.11, 0.068, -0.22, -0.24, 0)
    else:
        for i in range(3):
            p("trim", 0.21, 1.10 + 0.09 * i, 0.36, 0.046, -0.2, -0.22, 0)
    return part


def partition(style):
    part = Block("wall.straight." + style, 1.75)
    p = part.panel
    p("secondary", 0, 0, 1, 1.75, -0.078, 0.078, 0)
    for s in (-1, 1):
        p("trim", 0, 0.035, 1, 0.13, s * 0.074, s * 0.124, 0.015)
        p("wall_dark", 0.018, 0.204, 0.964, 1.34, s * 0.075, s * 0.093, 0.065)
        p("primary", 0.057, 0.315, 0.886, 1.162, s * 0.09, s * 0.103, 0.053)
        p("trim", 0, 1.565, 1, 0.185, s * 0.072, s * 0.125, 0.021)
        if style == "a":
            p("secondary", 0.16, 0.377, 0.68, 0.118, s * 0.098, s * 0.113, 0.016)
            p("emit_b", 0.59, 0.409, 0.20, 0.051, s * 0.111, s * 0.125, 0)
        elif style == "b":
            for x in (0.10, 0.81):
                p("trim", x, 0.31, 0.09, 1.21, s * 0.102, s * 0.124, 0.025)
            p("emit_a", 0.29, 1.32, 0.42, 0.062, s * 0.101, s * 0.122, 0.015)
        else:
            p("dark", 0.149, 0.50, 0.702, 0.775, s * 0.101, s * 0.115, 0.05)
            for i, w in enumerate((0.302, 0.49, 0.23)):
                p("emit_a", 0.23, 1.085 - i * 0.102, w, 0.038, s * 0.114, s * 0.125, 0)
            p("emit_b", 0.23, 0.612, 0.15, 0.06, s * 0.114, s * 0.125, 0)
    return part


def surface(name, Block=Block):
    part = Block(name)

    def plate(*args):
        part.panel(*args, top=True)

    floor = name.startswith("floor")
    grate = name.endswith("grate")
    plate(
        "deck_dark" if floor else "dark",
        0,
        0,
        1,
        1,
        -0.063 if floor or grate else -0.17,
        -0.028,
        0,
    )
    if grate:
        for i in range(9):
            plate("trim", 0.04 + i * 0.107, 0.065, 0.064, 0.87, -0.031, 0, 0.009)
        for y in (0, 0.94):
            plate("secondary", 0, y, 1, 0.06, -0.03, 0, 0)
    else:
        slot = {
            "plate": "deck" if floor else "secondary",
            "accent": "accent",
            "light": "primary",
        }[name.split(".")[-1]]
        plate(slot, 0.008, 0.008, 0.984, 0.984, -0.032, -0.006, 0.067, 0.014)
        for x, y in ((0.077, 0.09), (0.763, 0.88)):
            plate("trim", x, y, 0.16, 0.026, -0.01, 0, 0)
        if not floor and slot != "secondary":
            plate("dark", 0.132, 0.19, 0.736, 0.62, -0.009, -0.003, 0.072)
            plate(slot, 0.15, 0.21, 0.7, 0.58, -0.004, 0, 0.059)
    return part


def header():
    part = Block("beam.normal")
    p = part.panel
    p("secondary", 0, 0, 1, 1, -0.088, 0.088, 0.03)
    for s in (-1, 1):
        p("trim", 0, 0.14, 1, 0.72, s * 0.08, s * 0.11, 0.045)
        p("dark", 0.1, 0.23, 0.8, 0.54, s * 0.105, s * 0.119, 0.07)
        p("emit_a", 0.175, 0.35, 0.65, 0.30, s * 0.116, s * 0.125)
    p("emit_a", 0.11, 0.94, 0.78, 0.06, -0.072, 0.072, 0.012)
    return part


def stanchion():
    """Closed quarter-metre universal connector. Side faces are snap planes."""
    part = Block("post.normal", 1.75)
    p = part.panel
    # Continuous flat sockets on all four sides. A through wall or tee can
    # meet any face without sliding underneath a flared foot or a faceplate.
    p("secondary", -0.125, 0, 0.25, 1.584, -0.125, 0.125, 0)
    p("trim", -0.125, 1.584, 0.25, 0.144, -0.125, 0.125, 0)
    p(
        "metal",
        -0.109,
        -0.109,
        0.218,
        0.218,
        1.728 / 1.75,
        1.746 / 1.75,
        0.021,
        top=True,
    )
    p("dark", -0.052, -0.018, 0.104, 0.036, 1.746 / 1.75, 1, 0.008, top=True)
    return part


def windshield():
    part = Block("canopy.straight", 2.5)
    p = part.panel
    p("glass_canopy", 0.018, 0.278, 0.964, 1.982, -0.016, 0.016, 0.025)
    for x in (0, 0.953):
        p("trim", x, 0.24, 0.047, 2.07, -0.058, 0.058, 0.012)
    for z in (0, 2.225):
        p("secondary", 0, z, 1, 0.275, -0.123, 0.123, 0.013)
        for s in (-1, 1):
            p("emit_a", 0.052, z + 0.18, 0.896, 0.047, s * 0.121, s * 0.125, 0.012)
    for x in (0.056, 0.746):
        p("trim", x, 0.036, 0.198, 0.109, 0.119, 0.125, 0.019)
    return part


def utility(kind):
    part = surface("roof.square.plate")
    part.name = "roof.square." + kind

    def p(*args):
        part.panel(*args, top=True)

    p("trim", 0.056, 0.056, 0.888, 0.888, -0.01, 0.055, 0.12, 0.019)
    p("dark", 0.107, 0.107, 0.786, 0.786, 0.05, 0.069, 0.11)
    if kind == "box":
        p("primary", 0.13, 0.13, 0.74, 0.74, 0.06, 0.29, 0.11, 0.047)
        for x in (0.20, 0.69):
            p("secondary", x, 0.12, 0.11, 0.76, 0.081, 0.34, 0.031, 0.025)
        p("accent", 0.305, 0.37, 0.39, 0.26, 0.28, 0.32, 0.031)
    elif kind == "fan":
        import math

        for i in range(10):
            angle = i * math.pi / 5
            start = len(part.verts)
            p("metal", 0.56, 0.478, 0.253, 0.098, 0.068, 0.128, 0.027, 0.011)
            for j in range(start, len(part.verts)):
                x, y, z = part.verts[j]
                a, b = x - 0.5, y - 0.5
                part.verts[j] = (
                    0.5 + a * math.cos(angle) - b * math.sin(angle),
                    0.5 + a * math.sin(angle) + b * math.cos(angle),
                    z,
                )
        p("trim", 0.38, 0.38, 0.24, 0.24, 0.063, 0.18, 0.091, 0.022)
        p("primary", 0.428, 0.428, 0.144, 0.144, 0.168, 0.207, 0.06, 0.014)
    elif kind == "hatch":
        p("primary", 0.136, 0.136, 0.728, 0.728, 0.066, 0.125, 0.103, 0.026)
        p("dark", 0.27, 0.413, 0.46, 0.174, 0.122, 0.147, 0.05)
        p("metal", 0.333, 0.462, 0.334, 0.076, 0.14, 0.18, 0.024)
        for y in (0.197, 0.708):
            p("accent", 0.305, y, 0.39, 0.095, 0.12, 0.14, 0.027)
    else:
        for i in range(7):
            p("secondary", 0.145, 0.157 + i * 0.104, 0.71, 0.062, 0.061, 0.137, 0.021)
        for x in (0.115, 0.838):
            p("metal", x, 0.149, 0.047, 0.702, 0.067, 0.103, 0.013)
    return part


def upper(style):
    # A weather sill spans the step where an inset deck meets the roof below.
    part = Block("upper." + style)
    p = part.panel
    p("secondary", 0, 0.004, 1, 0.992, -0.145, 0.19, 0)
    p("trim", 0, 0, 1, 0.112, -0.215, 0.403, 0.012)
    p("metal", 0.055, 0.021, 0.89, 0.048, 0.389, 0.427, 0.018)
    p("wall_dark", 0.01, 0.122, 0.98, 0.808, 0.18, 0.257, 0.06)
    p(
        "primary" if style == "light" else "secondary",
        0.019,
        0.126,
        0.962,
        0.615,
        0.25,
        0.357,
        0.067,
        0.03,
    )
    if style == "access":
        p("accent", 0.078, 0.14, 0.844, 0.56, 0.35, 0.386, 0.064)
        p("trim", 0.242, 0.263, 0.516, 0.116, 0.38, 0.392, 0.032)
        p("metal", 0.28, 0.303, 0.44, 0.043, 0.39, 0.412, 0.01)
    else:
        for x in (0.092, 0.84):
            p("metal", x, 0.201, 0.056, 0.061, 0.352, 0.368, 0.015)
        p("trim", 0.138, 0.535, 0.724, 0.066, 0.35, 0.371, 0.025)
    p("dark", 0, 0.747, 1, 0.17, 0.221, 0.322, 0.015)
    if style == "light":
        p(
            "emit_a",
            0.14,
            0.791,
            0.72,
            0.05,
            0.32,
            0.341,
            0.018,
        )
    p("trim", 0, 0.903, 1, 0.097, -0.178, 0.31, 0.016)
    p("primary", 0.048, 0.254, 0.904, 0.564, -0.14, -0.193, 0.049)
    if style != "dark":
        p("emit_b", 0.12, 0.847, 0.76, 0.042, -0.14, -0.197, 0.016)
    # Rake the topsides inwards. The flat mounting face remains on the build grid.
    part.verts = [
        (x, y - max(0, y) * max(0, z - 0.62) * 2.17, z) for x, y, z in part.verts
    ]
    return part


def stairs():
    # 4 by 2 metre companionway, equal risers at the grammar's 2.75 m deck pitch.
    part = Block("access.stair")

    def plate(*args):
        part.panel(*args, top=True)

    for i in range(16):
        x = i * 0.25
        z = 2.75 * (i + 1) / 16
        plate("secondary", x, 0.21, 0.254, 1.58, z - 0.171, z, 0)
        plate("trim", x + 0.018, 0.265, 0.206, 1.47, z - 0.012, z + 0.004, 0)
        plate("emit_a@low", x + 0.019, 0.399, 0.024, 1.202, z + 0.002, z + 0.008, 0)
    for y in (0.12, 1.76):
        for i in range(9):
            x = min(i * 0.49, 3.92)
            z = x * 2.75 / 4
            plate("trim", x, y, 0.078, 0.116, z, z + 0.91, 0)
        start = len(part.verts)
        plate("hazard", 0, y, 4, 0.116, 0.862, 0.931, 0.017)
        plate("secondary", 0, y, 4, 0.116, 0, 0.19, 0.013)
        for j in range(start, len(part.verts)):
            x, v, z = part.verts[j]
            part.verts[j] = (x, v, z + x * 2.75 / 4)
    return part


def export(part, folder):
    bpy.ops.object.select_all(action="DESELECT")
    ob = part.object()
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    path = folder / (part.name + ".glb")
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        use_selection=True,
        export_format="GLB",
        export_texcoords=True,
        export_extras=True,
        export_animations=False,
        export_cameras=False,
    )
    data = path.read_bytes()
    doc = json.loads(data[20 : 20 + struct.unpack_from("<I", data, 12)[0]])
    primitives = doc["meshes"][0]["primitives"]
    triangles = sum(doc["accessors"][p["indices"]]["count"] // 3 for p in primitives)
    source = SOURCES.get(part.name)
    if part.name.startswith("prop.props_"):
        original = next(p for p in PROPS["pieces"] if p["id"] == part.name)
        source = dict(
            boundsMin=original["bounds_min"],
            boundsMax=original["bounds_max"],
            triangles=3501,
        )
    if part.name.startswith(("drive.", "module.")):
        part_id = part.name.split(".", 1)[1]
        plain = re.sub(r"\.t[2-5](?=\.[^.]+$)", "", part_id)
        spec = next(s for s in COMPONENTS if s["id"] == plain)
        mount = spec["mount"]
        lo, hi = (list(v) for v in mount["envelopeM"])
        if mount["frame"] == "interior" and spec["kind"] != "hatch":
            for i, cells in enumerate(mount["cells"]):
                radius = cells / 2 - 0.125
                lo[i], hi[i] = max(-radius, lo[i]), min(radius, hi[i])
            hi[2] = min(hi[2], 37 / 16)
        # A jump drive is the one great machine of its ship, as large as a reactor.
        most = {"warp-drive.lg": 18500, "warp-drive.xl": 24000}.get(spec["id"], 6001)
        # Technology packs enforce the final budget after reducing the raw export.
        source = dict(boundsMin=lo, boundsMax=hi, triangles=most if plain == part_id else triangles + 1)
    if part.name.startswith("thermal."):
        x = 0.375 if part.name.endswith(".sm") else 0.875
        source = dict(boundsMin=[-x, -0.375, 0], boundsMax=[x, 0.375, 1.5], triangles=6001)
    if part.name.startswith("munition."):
        from orbital_ordnance import ENVELOPES

        hi = [v / 2 for v in ENVELOPES[part.name]]
        source = dict(boundsMin=[-v for v in hi], boundsMax=hi, triangles=3501)
    if part.name.startswith("battery."):
        from orbital_batteries import ENVELOPES as mounts
        from orbital_launchers import ENVELOPES as bays

        lo, hi = (mounts | bays)[part.name]
        source = dict(boundsMin=lo, boundsMax=hi, triangles=6001)
    if part.name.startswith("reactor."):
        # A better technology takes the same place (orbital_reactor_levels.py).
        size = part.name.split(".")[-1]
        spec = next(s for s in COMPONENTS if s["id"] == "reactor." + size)
        lo, hi = spec["mount"]["envelopeM"]
        for i, cells in enumerate(spec["mount"]["cells"]):
            radius = cells / 2 - 0.125
            lo[i], hi[i] = max(-radius, lo[i]), min(radius, hi[i])
        source = dict(
            boundsMin=lo, boundsMax=[*hi[:2], min(hi[2], 37 / 16)],
            # As drawn: ship_parts_unseen.py then takes about a third away. XXL has two drums, XL three rows of collars.
            triangles={"xxl": 46000, "xl": 18000}.get(size, 16000),
        )
    if part.name == "medical.infusion":
        source = dict(
            boundsMin=[-0.425, 0, 0], boundsMax=[0.425, 0.194, 0.451], triangles=801
        )
    if part.name in ("access.passage", "access.seal"):
        source = dict(boundsMin=[0, 0, 0], boundsMax=[2, 0.375, 1.5625], triangles=1200)
    if part.name.startswith("station."):
        from orbital_station import SOCKETS

        lo, hi, limit = SOCKETS[part.name.split(".", 1)[1]]
        source = dict(boundsMin=lo, boundsMax=hi, triangles=limit + 1)
    if part.name.startswith("dorsal."):
        source = dict(boundsMin=[0, 0, -0.17], boundsMax=[1, 1, 0.62], triangles=2301)
    if part.name.startswith("utility."):
        source = dict(boundsMin=[0, 0, 0], boundsMax=[1, 1, 0.16], triangles=2301)
    if not source:
        bounds = (
            ((0, 0, 0), (1, 0.15, 0.004))
            if part.name.startswith("marking.")
            else (
                ((0, 0, 0), (4.01, 2, 3.7))
                if part.name == "access.stair"
                else ((0, -0.25, 0), (1, 0.43, 1))
            )
        )
        source = dict(boundsMin=bounds[0], boundsMax=bounds[1], triangles=2301)
    assert all("TEXCOORD_0" in p["attributes"] for p in primitives)
    assert triangles < source["triangles"], (part.name, triangles)
    assert len(primitives) == len(set(part.slots)) and "images" not in doc
    for v in part.verts:
        assert all(
            a - 1e-6 <= x <= b + 1e-6
            for a, x, b in zip(source["boundsMin"], v, source["boundsMax"])
        ), (part.name, v, source)
    ob.scale.z = part.height
    return ob, dict(
        id=part.name,
        sha256=hashlib.sha256(data).hexdigest(),
        triangles=triangles,
        bytes=len(data),
        **({"exits": part.exits} if hasattr(part, "exits") else {}),
    )


MAGAZINES = ["module.magazine." + k for k in ("ballistic.sm", "ballistic.md", "ballistic.lg", "missile.md", "missile.lg")]


def shared_parts():
    """The guns, which ships share with stations, the medical bed, the lounge sofa and the magazines. Their own scripts
    (gun_kit/ship_export.py, ship_medical_bed.py, ship_sofas.py and ship_magazines.py) draw them into the archive, so
    this script takes them over as they are: {id: (pin, bytes)}."""
    guns = json.loads((ROOT / "packages/render/src/gun-kit/gun-kit.json").read_text())["pieces"]
    names = {"prop.props_quarters.bed_single", "prop.props_lounge.sofa_l", *MAGAZINES, *("module." + name for name in guns)}
    data = gzip.decompress((ROOT / "assets/source/ship-kit/orbital-r001/orbital.kit.gz").read_bytes())
    found, at = {}, 512 * 512 * 4 * 3
    for pin in json.loads((ROOT / "packages/render/src/prefab-ship/orbital-kit.json").read_text())["pieces"]:
        if pin["id"] in names:
            found[pin["id"]] = pin, data[at : at + pin["bytes"]]
        at += pin["bytes"]
    return found


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--out", type=Path, default=ROOT / "assets/source/ship-kit/orbital-r001"
    )
    out = parser.parse_args(
        sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    ).out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from orbital_finish import coating

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    parts = [hull(s) for s in "abc"] + [partition(s) for s in "abc"]
    parts += [surface("floor.square." + s) for s in ("grate", "plate")]
    parts += [
        surface("roof.square." + s) for s in ("grate", "plate", "light", "accent")
    ]
    from orbital_transitions import transitions

    parts += transitions(Block, SOURCES, hull, surface)
    parts += [header(), stanchion(), windshield()]
    parts += [utility(k) for k in ("fan", "vent", "hatch", "box")]
    assert {part.name for part in parts} == set(SOURCES)
    from orbital_markings import markings
    from orbital_bow import bow

    parts += markings(Block) + bow(Block)
    parts += [upper(k) for k in ("light", "dark", "access")] + [stairs()]
    from orbital_utilities import utilities
    from orbital_furniture import furniture

    from orbital_roof import roofs
    from orbital_belt import belts

    parts += utilities(Block) + ["prop.props_quarters.bed_single"] + furniture(Block)
    parts += roofs(Block) + belts(Block)
    from orbital_salvage import salvage

    parts += salvage(Block)
    from orbital_reactor import reactor

    parts += [reactor(Block, s) for s in ("sm", "md", "lg", "xl", "xxl")]
    from orbital_reactor_levels import level

    parts += [level(Block, s, t) for t in (2, 3, 4, 5) for s in ("sm", "md", "lg", "xl", "xxl")]
    from orbital_drives import drive
    from orbital_lift import lift
    from orbital_sensors import sensors
    from orbital_modules import module
    from orbital_power import exchangers, power
    from orbital_deck_equipment import equipment

    shared = shared_parts()
    for spec in COMPONENTS:
        if "module." + spec["id"] in shared:
            parts.append("module." + spec["id"])
        elif spec["family"] == "propulsion":
            parts.append(
                (drive if spec["mount"]["frame"] == "face" else lift)(Block, spec)
            )
        elif (
            spec["family"] in ("sensor", "utility") or spec["kind"] == "shield-emitter"
        ):
            parts.append(sensors(Block, spec))
        elif (
            spec["family"] in ("weapon", "ammunition", "structure")
            or spec["kind"] == "armor-plate"
        ):
            parts.append(module(Block, spec))
        elif spec["kind"] != "reactor" and (
            spec["family"] in ("power", "thermal") or spec["kind"] == "shield-generator"
        ):
            parts.append(power(Block, spec))
        elif spec["family"] == "interior":
            parts.append(equipment(Block, spec))
        elif spec["kind"] != "reactor":
            raise ValueError("No Orbital source for " + spec["id"])
    from orbital_station import stations

    from orbital_ordnance import ordnance
    from orbital_batteries import extra_batteries
    from orbital_launchers import extra_launchers

    parts += stations(Block)
    parts += exchangers(Block)
    parts += ordnance(Block) + extra_batteries(Block) + extra_launchers(Block)
    names = [p if isinstance(p, str) else p.name for p in parts]
    assert len(set(names)) == len(parts)
    pins = []
    payload = bytearray(coating())
    for i, part in enumerate(parts):
        if isinstance(part, str):
            pin, block = shared[part]
            pins.append(pin)
            payload.extend(block)
            continue
        ob, pin = export(part, out)
        pins.append(pin)
        path = out / (part.name + ".glb")
        payload.extend(path.read_bytes())
        if out == ROOT / "assets/source/ship-kit/orbital-r001":
            path.unlink()
        # Space out the editable originals after exporting in the common socket frame.
        ob.location = ((i % 10) * 7, -(i // 10) * 11, 0)
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "orbital.blend"), compress=True)
    pins_file = (
        ROOT / "packages/render/src/prefab-ship/orbital-kit.json"
        if out == ROOT / "assets/source/ship-kit/orbital-r001"
        else out / "pins.json"
    )
    # A single shareable review file. All offsets are determined by the checked-in pins.
    packed = gzip.compress(payload, compresslevel=6, mtime=0)
    (out / "orbital.kit.gz").write_bytes(packed)
    manifest = dict(
        surfaceSha256=hashlib.sha256(payload[:512 * 512 * 4 * 3]).hexdigest(),
        bytes=len(packed), sha256=hashlib.sha256(packed).hexdigest(), pieces=pins
    )
    # Format the generated nozzle arrays identically in scratch and repository exports.
    formatted = subprocess.run(
        [
            "node",
            str(ROOT / "node_modules/prettier/bin/prettier.cjs"),
            "--parser",
            "json",
        ],
        cwd=ROOT,
        input=json.dumps(manifest, indent=2),
        capture_output=True,
        text=True,
        check=True,
    )
    pins_file.write_text(formatted.stdout)
    print(
        "Orbital pieces",
        len(pins),
        "triangles",
        sum(p["triangles"] for p in pins),
        "original",
        sum(p["triangles"] for p in SOURCES.values()),
    )


if __name__ == "__main__":
    main()
