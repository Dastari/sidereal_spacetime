"""Jump drives of large ships, their quantum fuel tanks and the canister (#248).

blender -b --factory-startup -noaudio -P scripts/art_library/jump_drive/build.py -- OUT

The core is a piece of hyperspace: a chamber with eight sides, lined with long square bars of light. The
bars grow from both ends as the drive charges and meet in the middle when the ship jumps. Every state is a
clip of the GLB that only moves, turns or scales nodes. Origin: middle of the footprint on the deck; +Y is
the front with the walk space, the four ports lie under the floor at the back."""

import json
import struct
import sys
from math import cos, pi, radians, sin
from pathlib import Path

import bmesh
import bpy

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.dont_write_bytecode = True
from orbital_drives import drum  # noqa: E402
from orbital_kit import Block  # noqa: E402

# Light of the other space (hyperspace.ts), the same in every livery.
LIGHTS = {"quantum": ((0.36, 0.07, 0.72), 4.2), "stream": ((0.14, 0.78, 1.0), 4.6), "spark": ((1.0, 0.5, 0.08), 3.4)}
FPS = 30
CLIPS = {"off": 1.0, "idle": 4.0, "charge": 15.0, "jump": 1.5, "cooldown": 6.0, "damaged": 4.0}


def lights():
    for name, (rgb, strength) in LIGHTS.items():
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        b = m.node_tree.nodes["Principled BSDF"]
        b.inputs["Base Color"].default_value = (*(c * 0.4 for c in rgb), 1)
        b.inputs["Emission Color"].default_value = (*rgb, 1)
        b.inputs["Emission Strength"].default_value = strength
    m = bpy.data.materials.new("sight")
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (0.55, 0.62, 0.9, 1)
    b.inputs["Alpha"].default_value = 0.22
    b.inputs["Roughness"].default_value = 0.08
    m.surface_render_method = "BLENDED"


def box(part, slot, x, y, z, w, d, h, cut=0.03, lip=0.012):
    """Upright box with a bevelled top; x and y are its middle, z its foot."""
    part.panel(slot, x - w / 2, y - d / 2, w, d, z, z + h, cut, lip, top=True)


def spin(part, start, turn, z):
    """Turn what was drawn since `start`, with up as outward, about the long axis at height z."""
    c, s = cos(turn), sin(turn)
    for i in range(start, len(part.verts)):
        x, y, up = part.verts[i]
        part.verts[i] = (x * c + up * s, y, z - x * s + up * c)


def on_side(part, slot, i, z, r, y, w, d, h, cut=0.02, lip=0.008, x=0.0, sides=8):
    start = len(part.verts)
    box(part, slot, x, y, r, w, d, h, cut, lip)
    spin(part, start, i * 2 * pi / sides, z)


def lathe(part, profile, z, sides=8, turn=0.0, ring=True):
    """Faceted body about the long axis. A row is (y, distance to the flat side, paint of the face to the next row)."""
    k, loops = cos(pi / sides), []
    for y, r, _ in profile:
        loops.append(range(len(part.verts), len(part.verts) + sides))
        for i in range(sides):
            a = turn + (i + 0.5) * 2 * pi / sides
            part.verts.append((r / k * sin(a), y, z + r / k * cos(a)))
    n = len(profile)
    for j in range(n if ring else n - 1):
        a, b = loops[j], loops[(j + 1) % n]
        for i in range(sides):
            q = (i + 1) % sides
            part.faces.append([a[i], a[q], b[q], b[i]])
            part.slots.append(profile[j][2])
    if not ring:
        for loop, slot in ((loops[0], profile[0][2]), (loops[-1], profile[-2][2])):
            part.faces.append(list(loop))
            part.slots.append(slot)


def hoop(part, z, y, width, inner, outer, face, edge, sides=8, bevel=0.03, turn=0.0):
    h = width / 2
    lathe(part, [
        (y - h, inner, edge), (y - h, outer - bevel, edge), (y - h + bevel, outer, face), (y + h - bevel, outer, edge),
        (y + h, outer - bevel, edge), (y + h, inner, "dark"),
    ], z, sides, turn)


def pipe(part, slot, points, r, sides=8):
    """Straight runs along the axes with a collar at every bend."""
    for a, b in zip(points, points[1:]):
        axis = max(range(3), key=lambda i: abs(a[i] - b[i]))
        drum(part, slot, tuple((p + q) / 2 for p, q in zip(a, b)), abs(a[axis] - b[axis]) + r, r, axis, sides)
    for p in points[1:-1]:
        box(part, "metal", p[0], p[1], p[2] - r * 1.35, r * 2.7, r * 2.7, r * 2.7, r * 0.6, r * 0.25)


def port(part, slot, x, y, r=0.1):
    """Collar over a port under the floor."""
    drum(part, "dark", (x, y, 0.03), 0.06, r * 1.7, 2, 8)
    drum(part, "metal", (x, y, 0.09), 0.09, r * 1.35, 2, 8)
    drum(part, slot, (x, y, 0.15), 0.05, r * 1.5, 2, 8)


# The large one ends below the 2.31 m of every machine: the chamber lies in the bed. The extra large one is
# 2.9 m high and needs a raised roof over its bay; no ship of that size exists yet.
# Half width and length, height of the axis, outside of the yokes, chamber, half length of the chamber, rings,
# capacitors on each side and petals on each end bell.
DRIVES = {
    "lg": dict(w=1.375, d=1.875, z=1.255, r=0.98, core=0.835, half=1.2, rings=3, banks=3),
    "xl": dict(w=1.875, d=2.375, z=1.54, r=1.27, core=1.115, half=1.66, rings=5, banks=5),
}


def drive(size):
    s = DRIVES[size]
    w, d, z, r, core, half = (s[k] for k in ("w", "d", "z", "r", "core", "half"))
    big, nodes = size == "xl", {}
    base = Block("frame")
    # Drip tray, split bed and a warning edge towards the walk space.
    box(base, "dark", 0, 0, 0, 2 * w, 2 * d, 0.1, 0.12)
    box(base, "secondary", 0, 0, 0.1, 2 * w - 0.08, 2 * d - 0.08, 0.13, 0.12, 0.03)
    box(base, "trim", 0, 0, 0.23, 2 * w - 0.9, 2 * d - 0.34, 0.1, 0.1, 0.02)
    for i in range(int(2 * w / 0.24)):
        if i % 2 == 0:
            box(base, "hazard", -w + 0.24 + i * 0.24, d - 0.045, 0.205, 0.15, 0.06, 0.035, 0, 0)
    pitch = 2 * half / s["rings"]
    ys = [(i - (s["rings"] - 1) / 2) * pitch for i in range(s["rings"])]
    cheek, slot_w = 0.07, 0.13 if big else 0.15
    for y in ys:
        for e in (-1, 1):
            at = y + e * (slot_w + cheek) / 2
            hoop(base, z, at, cheek, core + 0.03, r - 0.05, "secondary", "trim")
            # Bright shoes clamp the yoke. The top stays low, so that the light shows from the deck.
            for i in (-2, -1, 1, 2):
                on_side(base, "primary", i, z, r - 0.09, at, 0.42 * r, cheek + 0.03, 0.09)
            on_side(base, "accent", 0, z, r - 0.06, at, 0.3 * r, cheek + 0.012, 0.03)
        # A saddle carries the yoke; its foot stands on the bed.
        box(base, "secondary", 0, y, 0.3, 1.25 * r, slot_w + 2 * cheek + 0.06, z - r * 0.72 - 0.3, 0.1, 0.03)
        for e in (-1, 1):
            box(base, "primary", e * 0.58 * r, y, 0.3, 0.17, slot_w + 2 * cheek + 0.1, z - r * 0.72 - 0.16, 0.04, 0.02)
    # The chamber: a dark tube. Its corners carry thin rails, so the eight sides read when it is dark.
    lathe(base, [(-half - 0.1, core - 0.13, "dark"), (half + 0.1, core - 0.13, "dark")], z, ring=False)
    for i in range(8):
        a = (i + 0.5) * pi / 4
        k = (core - 0.1) / cos(pi / 8)
        drum(base, "metal", (k * sin(a), 0, z + k * cos(a)), 2 * half, 0.028, 1, 6)
    # End bells: a throat, a collar and a stepped cap with cooling slits.
    cap, eye = d - half - 0.12, 0.8 * r
    for e in (-1, 1):
        b = lambda t: e * (half + t * cap)  # noqa: E731
        lathe(base, [
            (b(0), core - 0.06, "trim"), (b(0), r - 0.02, "trim"), (b(0.12), r + 0.03, "primary"), (b(0.42), r + 0.03, "metal"),
            (b(0.47), r - 0.06, "secondary"), (b(0.78), r - 0.12, "trim"), (b(0.86), r - 0.24, "dark"), (b(0.86), eye * 0.62, "metal"),
            (b(0.7), eye * 0.55, "dark"),
        ], z, ring=False)
        for i in range(8):
            if i % 4 == 0 or not big:
                on_side(base, "accent" if i % 4 == 0 else "dark", i, z, r + 0.02, b(0.27), 0.34 * r, 0.24 * cap, 0.045)
            else:
                for t in (-1, 0, 1):
                    on_side(base, "dark", i, z, r + 0.02, b(0.27) + t * 0.045, 0.4 * r, 0.02, 0.018, 0, 0)
            on_side(base, "metal", i, z, r - 0.13, b(0.62), 0.12, 0.2 * cap, 0.1, x=0.18 * r)
            on_side(base, "metal", i, z, r - 0.13, b(0.62), 0.12, 0.2 * cap, 0.1, x=-0.18 * r)
        box(base, "secondary", 0, b(0.4), 0.3, 1.45 * r, 0.62 * cap, z - r * 0.8 - 0.3, 0.1, 0.03)
        # The lens in the cap: eight petals round steps of light, as the walls of the other space.
        lathe(base, [(b(0.7), eye * 0.5, "quantum"), (b(0.74), eye * 0.4, "dark"), (b(0.8), eye * 0.4, "stream"),
                     (b(0.8), eye * 0.31, "dark"), (b(0.74), eye * 0.31, "quantum"), (b(0.74), eye * 0.24, "quantum")], z, ring=False)
        drum(base, "stream", (0, b(0.78), z), 0.08, eye * 0.1, 1, 8)
        for i in range(8):
            start = len(base.verts)
            wide = 0.62 * eye * sin(pi / 8) * 2
            part_y = sorted((b(0.84), b(0.94)))
            base.panel("primary" if i % 2 else "accent" if i % 4 == 0 else "secondary", -wide / 2, eye * 0.66, wide, r - 0.27 - eye * 0.66,
                       *(part_y if e > 0 else part_y[::-1]), 0.03, 0.02)
            spin(base, start, i * pi / 4, z)
    # Two rails on the shoulders tie the yokes together.
    for e in (-1, 1):
        k = (r + 0.045) * sin(pi / 4)
        for off, paint in ((0.1, "metal"), (-0.1, "accent")):
            drum(base, paint, (e * (k + off * 0.7), 0, z + k - off * 0.7), 2 * half + 0.25, 0.04, 1, 8)
        for y in ys:
            on_side(base, "metal", e, z, r - 0.02, y, 0.36, 0.1, 0.09)
    # Capacitors stand along both sides. Their light columns fill with the charge.
    n, run = s["banks"], 2 * (half + 0.15)
    depth = w - 0.8 * r - 0.03
    for e in (-1, 1):
        x = e * (w - 0.04 - depth / 2)
        for i in range(n):
            y = (i - (n - 1) / 2) * run / n
            box(base, "primary", x, y, 0.23, depth, run / n - 0.06, 0.42, 0.06, 0.03)
            box(base, "dark", x, y, 0.64, depth - 0.1, run / n - 0.16, 0.05, 0.04, 0.01)
            box(base, "accent" if (i + (e > 0)) % 2 else "secondary", x, y + run / n * 0.33, 0.66, depth - 0.04, 0.09, 0.09, 0.02)
            box(base, "trim", e * (w - 0.045), y, 0.32, 0.03, run / n - 0.24, 0.2, 0, 0)
    # Console on the front corner, for somebody on the walk space.
    box(base, "secondary", -w + 0.36, d - 0.24, 0.23, 0.5, 0.3, 0.62, 0.05, 0.02)
    start = len(base.verts)
    box(base, "primary", 0, 0, 0, 0.6, 0.4, 0.07, 0.04, 0.015)
    box(base, "dark", 0, 0, 0.07, 0.5, 0.3, 0.012, 0.02, 0.004)
    for i in range(5):
        box(base, "stream" if i % 2 else "quantum", -0.18 + i * 0.09, -0.02, 0.082, 0.05, 0.06 + 0.03 * (i * 3 % 5), 0.008, 0, 0)
    tilt = radians(-28)
    for i in range(start, len(base.verts)):
        x, y, h = base.verts[i]
        base.verts[i] = (x - w + 0.36, d - 0.24 + y * cos(tilt) - h * sin(tilt), 0.93 + y * sin(tilt) + h * cos(tilt))
    # The four lines that come up through the floor at the back.
    back = -d + 0.2
    port(base, "orange", -0.87 * w, back)
    port(base, "metal", 0, back, 0.07)
    port(base, "blue", 0.87 * w, back)
    port(base, "quantum", 0.44 * w, back, 0.11)
    pipe(base, "orange", [(-0.87 * w, back, 0.15), (-0.87 * w, back, 0.5), (-0.87 * w, -half - 0.1, 0.5)], 0.06)
    pipe(base, "metal", [(0.87 * w, back, 0.15), (0.87 * w, back, 0.5), (0.87 * w, -half - 0.1, 0.5)], 0.06)
    pipe(base, "metal", [(0, back, 0.12), (0, back, 0.42)], 0.045)
    # Quantum fuel rises behind a sight glass into the cap.
    q = 0.44 * w
    pipe(base, "metal", [(q, back, 0.15), (q, back, z), (q * 0.6, back, z)], 0.06)
    drum(base, "quantum", (q, back, z * 0.6), z * 0.42, 0.085, 2, 8)
    for h in (0.38, 0.6, 0.82):
        drum(base, "metal", (q, back, z * h), 0.06, 0.115, 2, 8)
    nodes["frame"] = (base, (0, 0, 0))

    # Rotors run in the slot of each yoke.
    for i, y in enumerate(ys):
        p = Block(f"rotor.{i}")
        hoop(p, 0, 0, slot_w - 0.03, core + 0.03, r - 0.07, "metal", "dark", 12, 0.02)
        for k in range(8):
            on_side(p, "accent" if k % 4 == 0 else "trim", k, 0, r - 0.11, 0, 0.26 * r, slot_w - 0.05, 0.085, 0.015)
            on_side(p, "stream" if k % 2 else "quantum", k, 0, r - 0.03, 0, 0.12 * r, 0.05, 0.016, 0, 0)
        nodes[p.name] = (p, (0, y, z))
        # A second, narrow ring counter-turns on the inside of the large drive.
        if big:
            p = Block(f"counter.{i}")
            hoop(p, 0, 0, 0.09, core + 0.045, core + 0.1, "accent", "metal", 12, 0.015)
            nodes[p.name] = (p, (0, y + pitch / 2 if i < len(ys) - 1 else y - pitch * 4.5, z))
    # Bars of light on the eight sides, in three groups that grow one after the other, from both ends.
    lanes = 5 if big else 4
    side = 2 * (core - 0.1) * sin(pi / 8) / cos(pi / 8)
    for e in (-1, 1):
        for g in range(3):
            p = Block(f"bars.{'front' if e > 0 else 'back'}.{g}")
            for i in range(8):
                for k in range(lanes):
                    seed = (i * 7 + k * 5 + (e > 0) * 3) % 11
                    if seed % 3 != g:
                        continue
                    wide = side / lanes
                    height = 0.05 + 0.03 * (seed % 4)
                    paint = ("quantum", "stream", "quantum", "stream", "quantum", "spark")[seed % 6] if seed != 5 else "spark"
                    start = len(p.verts)
                    box(p, paint, (k - (lanes - 1) / 2) * wide, -e * half / 2, core - 0.135, wide * 0.8, half, 0.03 + height, 0, 0)
                    spin(p, start, i * pi / 4, 0)
            nodes[p.name] = (p, (0, e * half, z))
    # The light that breaks out between the yokes at the jump.
    p = Block("flash")
    for a, b in zip([-half - pitch / 2, *ys], [*ys, half + pitch / 2]):
        lo, hi = max(a + 0.15, -half + 0.01), min(b - 0.15, half - 0.01)
        if hi - lo > 0.06:
            hoop(p, 0, (lo + hi) / 2, hi - lo, core + 0.05, core + 0.1, "stream", "quantum", 8, 0.02)
    nodes["flash"] = (p, (0, 0, z))
    # Light columns of the capacitors, one node for each step of the charge.
    for i in range(n):
        p = Block(f"charge.{i}")
        for e in (-1, 1):
            x = e * (w - 0.04 - depth / 2)
            long = run / n - 0.3
            for k in range(4):
                box(p, "stream" if k % 3 else "quantum", x, -0.03 + (k - 1.5) * long / 4, 0, depth - 0.2, long / 4 - 0.035, 0.035, 0, 0)
                box(p, "stream", e * (w - 0.026), -0.03 + (k - 1.5) * long / 4, -0.31, 0.02, long / 4 - 0.035, 0.1, 0, 0)
        nodes[p.name] = (p, (0, (i - (n - 1) / 2) * run / n - 0.02, 0.69))
    # Cooling flaps on the shoulders of both bells open after the jump, with a warm glow below.
    for e, name in ((1, "front"), (-1, "back")):
        for i in (-1, 1):
            p = Block(f"flap.{name}.{'r' if i > 0 else 'l'}")
            box(p, "primary", 0, -e * cap * 0.14, 0, 0.5 * r, cap * 0.28, 0.035, 0.03, 0.01)
            box(p, "accent", 0, -e * cap * 0.14, 0.035, 0.3 * r, cap * 0.1, 0.012, 0, 0)
            a = i * pi / 4
            at = r + 0.045
            nodes[p.name] = (p, (at * sin(a), e * (half + cap * 0.42), z + at * cos(a)), a)
        p = Block(f"heat.{name}")
        for i in (-3, -2, -1, 1, 2, 3):
            for k in (-1, 0, 1):
                on_side(p, "spark", i, 0, r + 0.028, k * cap * 0.085, 0.5 * r, cap * 0.05, 0.022, 0, 0)
        nodes[p.name] = (p, (0, e * (half + cap * 0.27), z))
    return nodes


def tank(size):
    """Lying vessels in a cage. The level of the fuel shows in a long window on the front shoulder."""
    big = size == "large"
    w, d, nodes = 0.875, 0.875 if big else 0.375, {}
    base, level = Block("frame"), Block("level")
    box(base, "dark", 0, 0, 0, 2 * w, 2 * d, 0.08, 0.08)
    box(base, "secondary", 0, 0, 0.08, 2 * w - 0.06, 2 * d - 0.06, 0.1, 0.08, 0.025)
    r, z = 0.315, 0.58
    for y in (-0.44, 0.44) if big else (0,):
        k = len(base.verts)

        def x_lathe(part, profile):
            start = len(part.verts)
            lathe(part, profile, 0, ring=False)
            for i in range(start, len(part.verts)):
                a, b, c = part.verts[i]
                part.verts[i] = (b, y - a, z + c)

        x_lathe(base, [(-0.8, 0.17, "metal"), (-0.72, 0.25, "secondary"), (-0.62, r, "primary"), (-0.36, r, "trim"), (-0.35, r - 0.06, "dark"),
                       (0.35, r - 0.06, "trim"), (0.36, r, "primary"), (0.62, r, "secondary"), (0.72, 0.25, "metal"), (0.8, 0.17, "metal")])
        # Three clamps, feet and the cage rails.
        for x in (-0.5, 0.5):
            box(base, "secondary", x, y, 0.17, 0.2, 0.56, 0.2, 0.04, 0.02)
            for i in range(8):
                start = len(base.verts)
                box(base, "accent", 0, 0, r - 0.01, 0.255, 0.07, 0.03, 0.01, 0.006)
                a = i * pi / 4
                for v in range(start, len(base.verts)):
                    p, q, up = base.verts[v]
                    base.verts[v] = (x + q, y + p * cos(a) - up * sin(a), z + p * sin(a) + up * cos(a))
        for i in (-2, 0, 2, 3, -3):
            a = i * pi / 4 + (pi / 8 if i else 0)
            drum(base, "metal", (0, y - (r + 0.0) * sin(a), z + (r + 0.0) * cos(a)), 0.72, 0.022, 0, 6)
        # The light of the fuel behind the window: eight sides like the chamber of the drive.
        for i in range(8):
            a = i * pi / 4
            start = len(level.verts)
            for j, paint in ((-0.055, "quantum"), (0.055, "stream" if i % 3 == 0 else "quantum")):
                box(level, paint, j * 1.0, 0.34, 0, 0.09, 0.68, 0.022, 0, 0)
            for v in range(start, len(level.verts)):
                p, q, up = level.verts[v]
                up += r - 0.062
                level.verts[v] = (q, y + p * cos(a) - up * sin(a), z + p * sin(a) + up * cos(a))
        # Marks beside the window, a quarter apart.
        for i in range(5):
            x = -0.34 + i * 0.17
            box(base, "metal", x, y + 0.005, z + r - 0.03, 0.014, 0.2 if i % 2 == 0 else 0.13, 0.034, 0, 0)
    # Port, riser and valve at the back.
    back = -d + 0.1
    port(base, "quantum", 0.6, back + 0.02, 0.06)
    pipe(base, "metal", [(0.6, back + 0.02, 0.15), (0.6, back + 0.02, 0.34)], 0.045)
    box(base, "hazard", 0, d - 0.03, 0.145, 0.7, 0.03, 0.035, 0, 0)
    if big:
        # The pair shares a header with a hand wheel.
        for e in (-1, 1):
            pipe(base, "metal", [(e * 0.8, -0.44, z), (e * 0.8, 0, z), (e * 0.8, 0.44, z)], 0.05)
        box(base, "secondary", 0, 0, 0.17, 1.2, 0.2, 0.3, 0.05, 0.02)
        drum(base, "quantum", (0, 0, 0.55), 1.0, 0.05, 0, 8)
        for x in (-0.4, 0, 0.4):
            drum(base, "metal", (x, 0, 0.55), 0.08, 0.075, 0, 8)
    nodes["frame"] = (base, (0, 0, 0))
    nodes["level"] = (level, (-0.34, 0, 0))
    return nodes


def canister():
    """Ten litres, 25 kg: one person lifts it by the bow handle."""
    p = Block("frame")

    def up(profile):
        start = len(p.verts)
        lathe(p, profile, 0, ring=False)
        for i in range(start, len(p.verts)):
            x, y, z = p.verts[i]
            p.verts[i] = (x, -z, y)

    up([(0, 0.13, "dark"), (0.02, 0.15, "secondary"), (0.1, 0.15, "metal"), (0.115, 0.125, "trim"), (0.125, 0.1, "quantum"), (0.385, 0.1, "trim"),
        (0.395, 0.125, "metal"), (0.41, 0.15, "secondary"), (0.47, 0.15, "primary"), (0.5, 0.115, "primary"), (0.505, 0.07, "dark"), (0.53, 0.06, "dark")])
    for i in range(8):
        a = i * pi / 4
        for slot, r, w, d, z, h in (
            ("stream" if i % 2 else "quantum", 0.103, 0.03, 0.018, 0.13, 0.25),
            ("primary", 0.128, 0.034, 0.04, 0.06, 0.39) if i % 2 else ("accent", 0.143, 0.07, 0.02, 0.42, 0.035),
        ):
            start = len(p.verts)
            box(p, slot, 0, 0, z, w, d, h, 0.008, 0.004)
            for v in range(start, len(p.verts)):
                x, y, q = p.verts[v]
                y += r
                p.verts[v] = (x * cos(a) - y * sin(a), x * sin(a) + y * cos(a), q)
    for x in (-0.085, 0.085):
        box(p, "secondary", x, 0, 0.49, 0.03, 0.05, 0.12, 0.01, 0.005)
    box(p, "hazard", 0, 0, 0.6, 0.23, 0.045, 0.04, 0.012, 0.01)
    return {"frame": (p, (0, 0, 0))}


def smooth(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def pose(name, clip, t, home):
    """Move, turn (about the long axis) and size of a node, t from 0 to 1 in a clip."""
    kind, _, rest = name.partition(".")
    n = int(rest) if rest.isdigit() else int(rest.split(".")[-1]) if rest and rest[-1].isdigit() else 0
    turn, size, move = 0.0, (1, 1, 1), (0, 0, 0)
    way = 1 if n % 2 == 0 else -1
    none = 0.0001
    if kind in ("rotor", "counter"):
        way = way if kind == "rotor" else -way
        if clip == "idle":
            turn = way * t * pi / 2
        elif clip == "charge":
            turn = way * (t + 5 * t**3 * 2) * 2 * pi  # eleven turns, faster and faster
        elif clip == "jump":
            turn = way * (4 * (1 - (1 - t) ** 2)) * 2 * pi
            move = (0, -home[1] * 0.14 * smooth(t / 0.12) * (1 - smooth((t - 0.2) / 0.5)), 0) if kind == "counter" else move
        elif clip == "cooldown":
            turn = way * (1 - (1 - t) ** 3) * pi
        elif clip == "damaged" and n == 0:
            turn = 0.06 * sin(t * 2 * pi * 3)
        elif clip == "damaged":
            turn = way * t * pi / 4
    elif kind == "bars":
        lag = 0.1 * n
        idle = 0.13 + 0.05 * n
        if clip == "off":
            y = none
        elif clip == "idle":
            y = idle + 0.035 * sin(2 * pi * (t + n / 3))
        elif clip == "charge":
            y = idle + (0.985 - idle) * smooth((t - lag) / (0.92 - lag)) + 0.018 * sin(2 * pi * t * (9 + n)) * (t < 0.92) * t
        elif clip == "jump":
            y = 0.985 if t < 0.35 else max(none, 0.985 * (1 - smooth((t - 0.35) / (0.4 + 0.1 * n))))
        elif clip == "cooldown":
            y = max(none, idle * smooth((t - 0.6) / 0.4))
        else:
            y = (0.3, 0.05, 0.17)[n] * (0.35 if int(t * 16 + n * 3) % 5 in (0, 3) else 1) * (0.5 if "back" in name else 1)
        size = (1, y, 1)
    elif kind == "charge":
        f = 0.0
        if clip == "charge":
            f = smooth(t * 1.08 * 5 - n * 5 / 5.5) if n else smooth(t * 5)
        elif clip == "jump":
            f = 1 - smooth((t - 0.05) / 0.3)
        elif clip == "damaged":
            f = 0.25 if n == 0 and int(t * 12) % 4 != 1 else 0
        size = (1, max(none, f), 1 if f > 0.01 else none)
    elif kind == "flash":
        f = 0.0
        if clip == "jump":
            f = smooth(t / 0.1) * (1 - smooth((t - 0.3) / 0.45))
        k = max(none, (0.9 + 0.17 * f) if f > 0.01 else none)
        size = (k, 1 if f > 0.01 else none, k)
    elif kind == "flap":
        f = {"cooldown": smooth(t / 0.12) * (1 - smooth((t - 0.82) / 0.18)), "damaged": 0.45 if name.endswith("front.r") else 0}.get(clip, 0)
        return turn, size, move, f * 0.95 * (1 if "front" in name else -1)
    elif kind == "heat":
        f = {"cooldown": smooth(t / 0.1) * (1 - 0.95 * smooth((t - 0.2) / 0.7))}.get(clip, 0)
        size = (1, max(none, f), 1 if f > 0.01 else none)
    elif kind == "level":
        size = (max(none, {"empty": 0.02, "fill": t, "full": 1}[clip]), 1, 1)
    return turn, size, move, 0.0


def save(out, name, nodes, clips):
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob)
    for data in (bpy.data.actions, bpy.data.meshes):
        for a in list(data):
            data.remove(a)
    root = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(root)
    made = {}
    for key, (part, at, *lean) in nodes.items():
        ob = part.object()
        ob.name = ob.data.name = key
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(ob.data)
        bm.free()
        ob.parent, ob.location = root, at
        ob.rotation_mode = "QUATERNION"
        made[key] = ob, at, lean[0] if lean else 0.0
    from mathutils import Quaternion

    for clip, seconds in clips.items():
        frames = max(1, round(seconds * FPS))
        # Every clip keys every moving node, so that none keeps the pose of the clip before.
        for key, (ob, at, lean) in made.items():
            if key == "frame":
                continue
            ob.animation_data_create()
            action = bpy.data.actions.new(f"{clip}.{key}")
            ob.animation_data.action = action
            step = 2 if key.split(".")[0] in ("rotor", "counter") or clip in ("jump",) else 5
            for f in sorted({*range(0, frames, step), frames}):
                turn, size, move, open_ = pose(key, clip, f / frames, at)
                ob.rotation_quaternion = Quaternion((0, 1, 0), lean + turn) @ Quaternion((1, 0, 0), open_)
                ob.scale = size
                ob.location = tuple(a + b for a, b in zip(at, move))
                for path in ("rotation_quaternion", "scale", "location"):
                    ob.keyframe_insert(path, frame=f)
            for curve in action.fcurves:
                for k in curve.keyframe_points:
                    k.interpolation = "LINEAR"
            track = ob.animation_data.nla_tracks.new()
            track.name = clip
            track.strips.new(clip, 0, action)
            ob.animation_data.action = None
    bpy.ops.object.select_all(action="SELECT")
    path = out / f"{name}.glb"
    bpy.context.scene.render.fps = FPS
    bpy.ops.export_scene.gltf(
        filepath=str(path), use_selection=True, export_format="GLB", export_texcoords=False, export_extras=False,
        export_animations=bool(clips), export_animation_mode="NLA_TRACKS", export_force_sampling=False, export_cameras=False,
        export_optimize_animation_size=False,
        export_optimize_animation_keep_anim_object=True,
    )
    raw = path.read_bytes()
    doc = json.loads(raw[20 : 20 + struct.unpack_from("<I", raw, 12)[0]])
    tris = sum(doc["accessors"][p["indices"]]["count"] // 3 for m in doc["meshes"] for p in m["primitives"])
    lo, hi = ([f(ob.data.vertices[i].co[a] + at[a] for ob, at, _ in made.values() for i in range(len(ob.data.vertices))) for a in range(3)] for f in (min, max))
    print("MODEL", name, tris, "tri", len(raw), "bytes", sum(len(m["primitives"]) for m in doc["meshes"]), "draws",
          [round(v, 3) for v in lo], [round(v, 3) for v in hi], sorted(a["name"] for a in doc.get("animations", ())))


def main():
    out = Path(sys.argv[sys.argv.index("--") + 1])
    out.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    lights()
    save(out, "jump-drive.lg", drive("lg"), CLIPS)
    save(out, "jump-drive.xl", drive("xl"), CLIPS | {"charge": 20.0})
    for size in ("medium", "large"):
        save(out, f"quantum-tank.{size}", tank(size), {"empty": 0.1, "fill": 4.0, "full": 0.1})
    save(out, "quantum-canister", canister(), {})


if __name__ == "__main__":
    main()
