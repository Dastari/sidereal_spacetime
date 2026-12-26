"""Jump drives of large ships, their quantum fuel tanks and the canister (#248).

blender -b --factory-startup -noaudio -P scripts/art_library/jump_drive/build.py -- OUT

A lens: a black ball that bends the light round it hangs in a thick glass vessel. Heavy arms reach over the
vessel and dock on it while the drive charges. The game draws the ball and the bending
(packages/render/src/jump-drive); the node "ball" only says where it is and how big. Every state is a clip
that moves, turns or scales nodes. Nodes with one name before the dot share one mesh, so the game draws them
at once. Origin: middle of the footprint on the deck; +Y is the front with the walk space. The arms stand to
the four sides, never on a diagonal, because the camera looks along a diagonal of the deck."""

import json
import struct
import sys
from math import asin, atan2, ceil, cos, degrees, hypot, pi, radians, sin
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Quaternion

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.dont_write_bytecode = True
from orbital_drives import drum  # noqa: E402
from orbital_kit import Block  # noqa: E402

FPS = 30
CLIPS = {"off": 1.0, "idle": 6.0, "charge": 15.0, "hold": 4.0, "jump": 1.5, "cooldown": 8.0, "damaged": 4.0, "destroyed": 3.0}
# Radius of the vessel R, height of its middle z, middle of the machine y; arms (degrees from the right side,
# counterclockwise), low claws, weights in the vessel, lamps on the collar; the ball at rest, ready, in the jump.
DRIVES = {
    "lg": dict(w=1.375, d=1.875, y=0.22, R=0.72, z=1.42, arms=(0, 180, 270), claws=(), motes=8, lamps=12,
               ball=(0.19, 0.40, 0.6), hinge=(1.09, 0.5), beam=0.95, wide=0.32),
    "xl": dict(w=1.875, d=2.375, y=0.2, R=0.86, z=1.375, arms=(0, 90, 180, 270), claws=(45, 135, 225, 315), motes=12, lamps=20,
               ball=(0.24, 0.51, 0.74), hinge=(1.44, 0.5), beam=0.98, wide=0.42),
}
DOCK = radians(24)  # height of the bosses on the vessel
SEAT = radians(-37)  # where the collar holds it
CAP = radians(73)

mix = lambda a, b, q: a + (b - a) * q  # noqa: E731


def smooth(t, a=0.0, b=1.0):
    t = max(0.0, min(1.0, (t - a) / (b - a)))
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- shapes


def box(part, slot, x, y, z, w, d, h, cut=0.03, lip=0.012):
    """Upright box with a bevelled top; x and y are its middle, z its foot."""
    part.panel(slot, x - w / 2, y - d / 2, w, d, z, z + h, cut, lip, top=True)


def inset(pts, d):
    """A convex counterclockwise outline moved inward by d."""
    n, lines, out = len(pts), [], []
    for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]):
        long = hypot(x1 - x0, y1 - y0)
        nx, ny = -(y1 - y0) / long, (x1 - x0) / long
        lines.append((nx, ny, nx * x0 + ny * y0 + d))
    for i in range(n):
        a, b = lines[i - 1], lines[i]
        det = a[0] * b[1] - a[1] * b[0]
        out.append(((a[2] * b[1] - b[2] * a[1]) / det, (a[0] * b[2] - b[0] * a[2]) / det) if abs(det) > 1e-6 else pts[i])
    return out


def prism(part, slot, pts, lo, hi, place, cut=0.02):
    """Bevelled plate from a convex outline; place(u, v, w) says where a point stands."""
    if sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1])) < 0:
        pts = pts[::-1]
    n, at = len(pts), len(part.verts)
    small = inset(pts, cut) if cut else pts
    rings = ((small, lo), (pts, lo + cut), (pts, hi - cut), (small, hi)) if cut else ((pts, lo), (pts, hi))
    for ring, w in rings:
        part.verts += [place(u, v, w) for u, v in ring]
    top = (len(rings) - 1) * n
    for r in range(len(rings) - 1):
        for i in range(n):
            j = (i + 1) % n
            part.faces.append([at + r * n + i, at + r * n + j, at + (r + 1) * n + j, at + (r + 1) * n + i])
            part.slots.append(slot)
    part.faces += [[at + i for i in reversed(range(n))], [at + top + i for i in range(n)]]
    part.slots += [slot, slot]


def lathe(part, profile, x=0.0, y=0.0, sides=16, turn=0.0, closed=False, lid=True):
    """Upright body of revolution. A row is (radius, height, paint of the face to the next row); without its lid it is open where it starts."""
    loops = []
    for r, z, _ in profile:
        loops.append(range(len(part.verts), len(part.verts) + sides))
        part.verts += [(x + r * cos(turn + i * 2 * pi / sides), y + r * sin(turn + i * 2 * pi / sides), z) for i in range(sides)]
    for j in range(len(profile) if closed else len(profile) - 1):
        a, b = loops[j], loops[(j + 1) % len(loops)]
        for i in range(sides):
            q = (i + 1) % sides
            part.faces.append([a[i], a[q], b[q], b[i]])
            part.slots.append(profile[j][2])
    if not closed:
        part.faces.append(list(loops[-1]))
        part.slots.append(profile[-2][2])
        if lid:
            part.faces.append(list(loops[0])[::-1])
            part.slots.append(profile[0][2])


def hose(part, slot, points, r, sides=6, steps=3):
    """A cable through the points, smooth at the bends."""
    pts, p = [], [points[0], *points, points[-1]]
    for i in range(1, len(p) - 2):
        a, b, c, d = p[i - 1 : i + 3]
        for k in range(steps):
            t = k / steps
            pts.append(tuple(0.5 * (2 * q + (s - o) * t + (2 * o - 5 * q + 4 * s - e) * t * t + (3 * q - o - 3 * s + e) * t**3)
                             for o, q, s, e in zip(a, b, c, d)))
    pts.append(points[-1])
    loops = []
    for i, at in enumerate(pts):
        a, b = pts[max(0, i - 1)], pts[min(len(pts) - 1, i + 1)]
        f = [q - o for o, q in zip(a, b)]
        n = hypot(*f)
        f = [v / n for v in f]
        up = (0, 0, 1) if abs(f[2]) < 0.8 else (0.6, 0.8, 0)
        s = (f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0])
        n = hypot(*s)
        s = [v / n for v in s]
        t = (s[1] * f[2] - s[2] * f[1], s[2] * f[0] - s[0] * f[2], s[0] * f[1] - s[1] * f[0])
        loops.append(range(len(part.verts), len(part.verts) + sides))
        part.verts += [tuple(at[k] + r * (cos(j * 2 * pi / sides) * s[k] + sin(j * 2 * pi / sides) * t[k]) for k in range(3)) for j in range(sides)]
    for a, b in zip(loops, loops[1:]):
        for i in range(sides):
            q = (i + 1) % sides
            part.faces.append([a[i], a[q], b[q], b[i]])
            part.slots.append(slot)
    part.faces += [list(loops[0])[::-1], list(loops[-1])]
    part.slots += [slot, slot]


def port(part, slot, x, y, r=0.1):
    """Collar over a line that comes up through the floor."""
    drum(part, "dark", (x, y, 0.13), 0.1, r * 1.7, 2, 8)
    drum(part, "metal", (x, y, 0.2), 0.09, r * 1.35, 2, 8)
    drum(part, slot, (x, y, 0.26), 0.05, r * 1.5, 2, 8)


def moved(part, start, fn):
    for i in range(start, len(part.verts)):
        part.verts[i] = fn(*part.verts[i])


def around(angle, y0):
    """place() for a plate in the plane of an arm: u away from the axis, v up, w to the side."""
    c, s = cos(angle), sin(angle)
    return lambda u, v, w: (u * c - w * s, y0 + u * s + w * c, v)


def octagon(w, d, c):
    return [(-w + c, -d), (w - c, -d), (w, -d + c), (w, d - c), (w - c, d), (-w + c, d), (-w, d - c), (-w, -d + c)]


up = lambda u, v, w: (u, v, w)  # noqa: E731
side = lambda u, v, w: (u, w, v)  # noqa: E731  the plane of an arm in its own frame


def bolts(part, r, z, n, y0, size=0.026, high=0.03, turn=0.0, slot="metal"):
    for i in range(n):
        a = turn + i * 2 * pi / n
        drum(part, slot, (r * cos(a), y0 + r * sin(a), z + high / 2), high, size, 2, 6)


# ---------------------------------------------------------------- drive


def drive(size, glass=True, upgrade=None, far=False):
    # Optional workshop fittings keep the original vessel, docking kinematics,
    # valve positions and authored damage clips common to all technologies.
    t = upgrade.t if upgrade else 1
    s = upgrade.dims(size) if upgrade else DRIVES[size]
    cap = 1.444 if t == 5 else CAP
    w, d, y0, R, z = (s[k] for k in ("w", "d", "y", "R", "z"))
    big, nodes, B = size == "xl", {}, Block("frame")
    # Drip tray, split bed with a lighter walk plate in front, feet of the bed bolted to the deck.
    outline = upgrade.outline if upgrade else octagon
    prism(B, "dark", outline(w, d, 0.3), 0, 0.1, up)
    prism(B, "secondary", outline(w - 0.05, d - 0.05, 0.28), 0.09, 0.18, up)
    front = d - 0.05
    for i in range(ceil((2 * w - 0.7) / 0.2) if t < 3 else 4 if t == 5 else 5):
        x = -w + 0.45 + i * 0.2 if t < 3 else (i - (1.5 if t == 5 else 2)) * 0.2
        prism(B, "hazard" if i % 2 else "dark", [(x - 0.1, front - 0.1), (x - 0.01, front - 0.1), (x + 0.04, front - 0.01), (x - 0.05, front - 0.01)], 0.17, 0.187, up, 0)
    for ex in (-1, 1):
        for yy in ((-d + 0.42, -0.2, d - 0.42) if t < 3 else (-0.5, 0, 0.5)):
            box(B, "trim", ex * (w - 0.1), yy, 0.17, 0.13, 0.3, 0.05, 0.02)
            for e in (-1, 1):
                drum(B, "metal", (ex * (w - 0.1), yy + e * 0.09, 0.235), 0.04, 0.03, 2, 6)

    if t == 1:
        # Lifting eyes, seams of the bed plates, and paint worn where people walk.
        for ex in (-1, 1):
            if ex < 0 or big:
                grating(B, ex * (w - 0.42), d - 0.86, 0.56, 0.3 if not big else 0.4)
            for k in range(3):
                x = ex * (w - 0.3 - k * 0.17)
                prism(B, "metal", [(x - 0.05, d - 0.24), (x + 0.03, d - 0.24), (x + 0.05, d - 0.2), (x - 0.03, d - 0.19)], 0.187, 0.195, up, 0)
            box(B, "trim", ex * (w - 0.17), -0.72, 0.17, 0.1, 0.62, 0.012, 0.02, 0.004)
            for yy in (-d + 0.2, d - 0.14):
                lathe(B, [(0.03, 0.17, "metal"), (0.055, 0.17, "metal"), (0.055, 0.215, "metal"), (0.03, 0.215, "metal")], ex * (w - 0.24), yy, 8, closed=True)
        # The bed is laid of plates: joints with bolts on both sides, some plates lighter, edges worn to the metal.
        rear, fore, inner = y0 - (1.06 if not big else 1.3), y0 + (1.08 if not big else 1.32), 0.62 if not big else 0.8
        for x0, x1, a, b in ((-w + 0.1, -inner, rear, y0 - 0.45), (inner, w - 0.1, rear, y0 - 0.45), (-inner, inner, -d + 0.1, rear), (inner, w - 0.1, fore - 0.35, d - 0.17)):
            box(B, "trim", (x0 + x1) / 2, (a + b) / 2, 0.17, x1 - x0 - 0.05, b - a - 0.05, 0.016, 0.03, 0.004)
        for yy in (rear, y0 - 0.45, fore):
            box(B, "dark", 0, yy, 0.176, 2 * w - 0.14, 0.022, 0.009, 0, 0)
            for i in range(ceil(2 * w / 0.34)):
                x = -w + 0.18 + i * 0.34
                for e in (-1, 1):
                    if hypot(x, yy + e * 0.05 - y0) > (1.06 if not big else 1.3) and abs(x) < w - 0.1:
                        box(B, "metal", x, yy + e * 0.05, 0.182, 0.032, 0.032, 0.012, 0.009, 0)
        for ex in (-1, 1):
            for a, b in ((-d + 0.08, rear), (fore, d - 0.17)):
                box(B, "dark", ex * inner, (a + b) / 2, 0.176, 0.022, b - a, 0.009, 0, 0)
            for i, yy in enumerate((-0.81, -0.55, -0.1, 0.17, 0.52, 0.86)):
                wide = (0.09, 0.16, 0.07, 0.2, 0.11, 0.14)[(i + (ex > 0) * 2) % 6]
                box(B, "metal", ex * (w - 0.058), yy * d, 0.1695, 0.03 + 0.008 * (i % 3), wide, 0.0125, 0.008, 0)
        for i in range(5):
            box(B, "metal", (-0.78 + i * 0.37) * w, d - 0.057, 0.1695, 0.1 + 0.05 * (i * 2 % 3), 0.026, 0.0125, 0.008, 0)
    # Pedestal: a white ring of eight blocks, wound coils between them, a dished collar that holds the vessel.
    seat_r, seat_z = R * cos(SEAT), z + R * sin(SEAT)
    foot = (1.24 if big else 1.0) - (0.11 if t >= 3 else 0)
    lathe(B, [(foot + 0.02, 0.17, "dark"), (foot + 0.02, 0.24, "trim"), (foot - 0.05, 0.28, "dark"), (foot - 0.14, 0.28, "dark"), (foot - 0.14, seat_z - 0.24, "dark"),
              (seat_r - 0.1, seat_z - 0.16, "dark"), (0.1, seat_z - 0.16, "dark")], 0, y0, 16, pi / 16)
    n = (8 if not big else 12) if t == 1 else (6, 5, 4, 4)[t-2]
    for i in range(n):
        a = (i + 0.5) * 2 * pi / n
        put = around(a, y0)
        half = foot * sin(pi / n) * 0.42
        top = seat_z - 0.13
        # Buttress with a dark shoe, two bolts and a worn edge.
        prism(B, "primary", [(foot - 0.24, 0.24), (foot + 0.0, 0.24), (foot + 0.0, 0.5), (seat_r + 0.13, top), (seat_r - 0.02, top)], -half, half, put, 0.025)
        prism(B, "trim", [(foot - 0.06, 0.2), (foot + 0.06, 0.2), (foot + 0.06, 0.29), (foot - 0.06, 0.33)], -half - 0.03, half + 0.03, put, 0.012)
        for e in (-1, 1):
            c = put(foot + 0.015, 0.0, e * half * 0.5)
            drum(B, "metal", (c[0], c[1], 0.32), 0.05, 0.026, 2, 6)
        if i % 3 == 1:
            # Paint worn to the metal where tools and boots touch it.
            prism(B, "metal", [(foot - 0.012, 0.44), (foot + 0.006, 0.42), (foot + 0.006, 0.5), (foot - 0.02, 0.53)], -half * 0.7, half * 0.35, put, 0)
        # The coil in the gap: windings of bare wire on a dark former.
        put = around(i * 2 * pi / n, y0)
        gap = foot * sin(pi / n) * 0.62
        prism(B, "dark", [(foot - 0.2, 0.26), (foot - 0.09, 0.26), (foot - 0.09, 0.62), (foot - 0.2, 0.66)], -gap, gap, put, 0.015)
        for k in range(5):
            v = 0.315 + k * 0.062
            prism(B, "metal" if k % 2 == 0 else "x_quarters_bronze", [(foot - 0.12, v - 0.022), (foot - 0.045, v - 0.022), (foot - 0.045, v + 0.022), (foot - 0.12, v + 0.022)], -gap * 0.86, gap * 0.86, put, 0)
    # Collar: seal, clamp ring, bolts.
    lathe(B, [(seat_r - 0.05, seat_z - 0.17, "secondary"), (seat_r + 0.17, seat_z - 0.17, "secondary"), (seat_r + 0.19, seat_z - 0.14, "secondary"), (seat_r + 0.19, seat_z - 0.05, "primary"),
              (seat_r + 0.16, seat_z - 0.015, "primary"), (seat_r + 0.055, seat_z + 0.0, "rubber"), (seat_r + 0.04, seat_z + 0.035, "rubber"), (seat_r + 0.005, seat_z + 0.035, "dark")], 0, y0, 32, closed=True)
    bolts(B, seat_r + 0.115, seat_z - 0.015, s["lamps"], y0, 0.024, 0.032, pi / s["lamps"])
    # Inside: a black dish with steps, and the needle the ball stands over.
    dish = seat_z - 0.05
    lathe(B, [(seat_r - 0.03, seat_z - 0.02, "trim"), (seat_r - 0.09, dish, "dark"), (seat_r * 0.66, dish - 0.06, "metal"), (seat_r * 0.62, dish - 0.06, "dark"),
              (seat_r * 0.4, dish - 0.09, "trim"), (seat_r * 0.36, dish - 0.09, "dark"), (0.09, dish - 0.1, "metal"), (0.05, dish - 0.02, "metal"), (0.012, dish + 0.06, "metal")], 0, y0, 16, lid=False)

    # The frame of the vessel: four straps under the cap, away from the diagonals of the camera.
    strap = R + 0.012
    for i in (range(4) if t == 1 else (0, 2, 3) if t < 4 else ()):
        put = around(i * pi / 2, y0)
        prev = None
        cuts = 7 if t == 1 else 6
        for k in range(cuts + 1):
            e = mix(SEAT, cap, k / cuts)
            here = [(strap * cos(e) - 0.004, z + strap * sin(e)), ((strap + 0.035) * cos(e), z + (strap + 0.035) * sin(e))]
            if prev:
                prism(B, "metal", [prev[0], prev[1], here[1], here[0]], -0.045, 0.045, put, 0.006)
            prev = here
        c = put(seat_r + 0.07, 0, 0)
        turn = len(B.verts)
        box(B, "trim", 0, 0, 0, 0.13, 0.19, 0.12, 0.02)
        moved(B, turn, lambda x, y, h, c=c, a=i * pi / 2: (c[0] + x * cos(a) - y * sin(a), c[1] + x * sin(a) + y * cos(a), seat_z - 0.02 + h))
    top = z + R * sin(cap)
    lid = B if t < 4 else Block("lid")
    lathe(lid, [(R * cos(cap) + (0.07 if t < 4 else 0.018), top - 0.03, "secondary"), (R * cos(cap) + (0.07 if t < 4 else 0.018), top + 0.03, "primary"), (R * cos(cap) + (0.03 if t < 4 else 0), top + 0.065, "primary"), (0.1, top + 0.075, "metal"), (0.09, top + 0.11, "metal")], 0, y0, 16)
    bolts(lid, R * cos(cap) + (0.02 if t < 4 else -0.02), top + 0.05, 8, y0, 0.02, 0.03, pi / 8)

    if lid is not B:
        nodes["lid"] = (lid, 0, 0, 0)

    # Behind: a low plant block with the switch gear, two upright coolant flasks, and the cables over the bed.
    r_hinge = s["hinge"][0]
    back = -d + 0.12
    deep = 0.46 if not big else 0.62
    mid = back + deep / 2
    gear_w = 0.86 if not big else 1.2
    for ex, paint in ((-1, "gear"), (1, "cool")):
        x = ex * (w - 0.12 - gear_w / 2)
        if upgrade:
            upgrade.plant(B, paint, x, mid, gear_w, deep)
        elif paint == "gear":
            box(B, "secondary", x, mid, 0.17, gear_w, deep, 0.92, 0.05, 0.03)
            box(B, "primary", x, mid, 1.08, gear_w + 0.03, deep + 0.03, 0.09, 0.05, 0.025)
            # Breakers with bare levers on the inner face, and a door with hinges.
            for k in range(3 if not big else 4):
                xx = x - gear_w * 0.32 + k * 0.24
                box(B, "trim", xx, mid + deep / 2 + 0.02, 0.5, 0.17, 0.06, 0.42, 0.02)
                box(B, "metal", xx, mid + deep / 2 + 0.06, 0.72, 0.035, 0.06, 0.13, 0.008)
                box(B, "light", xx, mid + deep / 2 + 0.052, 0.55, 0.05, 0.012, 0.02, 0, 0)
            for k in range(4):
                box(B, "dark", x - gear_w * 0.3 + k * gear_w * 0.2, mid, 1.165, gear_w * 0.13, deep * 0.7, 0.02, 0.01, 0.004)
            box(B, "hazard", x, mid + deep / 2 + 0.006, 0.3, gear_w * 0.8, 0.02, 0.05, 0, 0)
            # Doors behind and cooling fins on both ends: one also sees it from there.
            for e in (-1, 1):
                box(B, "trim", x + e * gear_w * 0.235, mid - deep / 2 - 0.004, 0.26, gear_w * 0.41, 0.03, 0.74, 0.03, 0.01)
                box(B, "metal", x + e * 0.05, mid - deep / 2 - 0.02, 0.6, 0.025, 0.03, 0.12, 0, 0)
                for h in (0.34, 0.8):
                    box(B, "metal", x + e * gear_w * 0.42, mid - deep / 2 - 0.018, h, 0.04, 0.02, 0.08, 0, 0)
                for k in range(6):
                    box(B, "trim" if k % 2 else "metal", x + e * (gear_w / 2 + 0.012), mid, 0.36 + k * 0.1, 0.035, deep * 0.72, 0.045, 0, 0)
                box(B, "primary", x + e * (gear_w / 2 + 0.008), mid, 0.19, 0.035, deep * 0.9, 0.12, 0.02, 0.006)
        else:
            box(B, "trim", x, mid, 0.17, gear_w, deep, 0.12, 0.05)
            m = 2 if not big else 3
            for k in range(m):
                xx, r = x + (k - (m - 1) / 2) * gear_w / m, min(gear_w / m, deep) * 0.46
                lathe(B, [(r * 0.8, 0.28, "dark"), (r, 0.33, "secondary"), (r, 0.86, "primary"), (r, 0.98, "primary"), (r * 0.72, 1.09, "metal"), (r * 0.3, 1.1, "metal"), (r * 0.3, 1.17, "metal")], xx, mid, 12)
                for h in (0.42, 0.8):
                    lathe(B, [(r, h, "metal"), (r + 0.018, h, "metal"), (r + 0.018, h + 0.045, "metal"), (r, h + 0.045, "metal")], xx, mid, 12, closed=True)
                box(B, "blue", xx, mid + r + 0.004, 0.55, 0.09, 0.016, 0.12, 0, 0)
            xs = [x + (k - (m - 1) / 2) * gear_w / m for k in range(m)]
            hose(B, "metal", [(xs[0], mid, 1.15), (xs[0], mid, 1.21), (xs[-1], mid, 1.21), (xs[-1], mid, 1.15)], 0.032, 8, 5)
    service = -DRIVES[size]["d"] + 0.24
    # Ports in the gap between them, straight over the lines under the floor.
    for i, (slot, r) in enumerate((("orange", 0.075), ("metal", 0.05), ("blue", 0.075), ("light", 0.085))):
        x = (i - 1.5) * (0.2 if not big else 0.24)
        port(B, "metal" if slot == "light" else slot, x, service, r)
    # Cables and coolant from the plant to the pedestal, with a clip on the bed.
    entry = lambda deg, v=0.46: around(radians(deg), y0)(foot + 0.02, v, 0)  # noqa: E731
    gx, cx = -(w - 0.12 - gear_w / 2), w - 0.12 - gear_w / 2
    rim = mid + deep / 2
    for k, deg in enumerate((236, 246) if not big else (232, 240, 248)):
        x = gx + 0.12 + k * 0.13
        end = entry(deg)
        hose(B, "rubber", [(x, rim - 0.02, 0.36), (x, rim + 0.14, 0.3), (mix(x, end[0], 0.5), mix(rim, end[1], 0.6), 0.25), end], 0.042)
        for p, r in ((end, 0.062), ((x, rim + 0.01, 0.36), 0.06)):
            drum(B, "metal", p, 0.07, r, 1, 8)
    for k, deg in enumerate((294, 304)):
        x = cx - 0.12 + k * 0.17
        end = entry(deg, 0.4)
        hose(B, "metal", [(x, rim - 0.1, 0.36), (x, rim + 0.13, 0.32), (mix(x, end[0], 0.5), mix(rim, end[1], 0.6), 0.27), end], 0.036)
        drum(B, "blue", (x, rim + 0.05, 0.36), 0.06, 0.055, 1, 8)
        drum(B, "metal", end, 0.07, 0.056, 1, 8)
    hose(B, "rubber", [(-0.3, service, 0.27), (-0.34, back + 0.13, 0.5), (gx + gear_w / 2 + 0.02, mid, 0.55)], 0.045)
    hose(B, "metal", [(0.1, service, 0.27), (0.14, back + 0.13, 0.5), (cx - gear_w / 2 + 0.06, mid, 0.55)], 0.04)
    # Quantum fuel: one bare pipe from its port to the needle, with a valve.
    fx = 0.3 if not big else 0.36
    end = entry(270, 0.36)
    hose(B, "metal", [(fx, service, 0.27), (fx, back + 0.2, 0.36), (fx * 0.6, rim + 0.06, 0.36), end], 0.05, 8)
    drum(B, "primary", (fx * 0.62, rim + 0.03, 0.36), 0.12, 0.085, 1, 8)
    drum(B, "metal", (fx * 0.62, rim + 0.03, 0.47), 0.1, 0.02, 2, 6)
    drum(B, "hazard", (fx * 0.62, rim + 0.03, 0.525), 0.02, 0.07, 2, 8)

    # In front: a step to reach the vessel, worn bare in the middle, and the console on the left.
    sx, sw = (0.32, 1.1) if not big else (0.0, 0.0)
    fy = y0 + foot
    if not big:
        steps = ((sx, fy + 0.2, sw, 0.36, 0.17),)
    else:
        steps = ((-1.3, y0 + 1.33, 0.62, 0.62, 0.19), (1.3, y0 + 1.33, 0.62, 0.62, 0.19))
    for x, y, ww, dd, h in steps:
        box(B, "secondary", x, y, 0.17, ww, dd, h, 0.05, 0.02)
        box(B, "trim", x, y, 0.17 + h - 0.005, ww - 0.08, dd - 0.08, 0.02, 0.03, 0.006)
        for k in range(5):
            box(B, "metal", x, y + (k - 2) * dd * 0.16, 0.17 + h + 0.013, ww * (0.72 if k % 2 else 0.62), 0.022, 0.012, 0, 0)
        box(B, "hazard", x, y + dd / 2 + 0.004, 0.17 + h - 0.055, ww - 0.12, 0.012, 0.035, 0, 0)
    if t >= 3:
        console(B, -w + 0.52, d - 0.46, 0.47)
    else:
        console(B, -w + 0.44, d - 0.33, 0.62 if not big else 0.74)

    # The arms: hinge brackets stay on the bed, the rest moves.
    hu, hv = s["hinge"]
    ww = s["wide"]
    for deg in s["arms"]:
        put = around(radians(deg), y0)
        for e in (-1, 1):
            lo, hi = sorted((e * (ww / 2 + 0.015), e * (ww / 2 + 0.075)))
            prism(B, "primary", [(hu - 0.2, 0.17), (hu + 0.19, 0.17), (hu + 0.13, 0.5), (hu + 0.05, 0.6), (hu - 0.05, 0.6), (hu - 0.13, 0.5)], lo, hi, put, 0.014)
            pin = put(hu, hv, e * (ww / 2 + 0.09))
            if t == 2:
                upgrade.axle(B, pin, radians(deg))
            else:
                drum(B, "metal", pin, 0.04, 0.062, 0 if deg % 180 else 1, 10)
        prism(B, "trim", [(hu - 0.24, 0.16), (hu + 0.21, 0.16), (hu + 0.21, 0.26), (hu - 0.24, 0.26)], -ww / 2 - 0.1, ww / 2 + 0.1, put, 0.02)
        for u in (hu - 0.17, hu + 0.17):
            for e in (-1, 1):
                p = put(u, 0, e * (ww / 2 + 0.05))
                drum(B, "metal", (p[0], p[1], 0.275), 0.035, 0.026, 2, 6)
        # Its hose, from the pedestal to the foot.
        a, b, c = put(foot + 0.0, 0.36, ww * 0.3), put(hu - 0.12, 0.3, ww * 0.3), put(hu - 0.1, 0.42, ww * 0.3)
        if hu - foot > 0.15:
            hose(B, "rubber", [a, b, c], 0.03, 6, 3)

    # Beam: dark core between white cheeks, a warning edge, bolts, and the lug of the ram.
    long = s["beam"]
    if upgrade:
        h = ww / 2
        beam = upgrade.beam(h, long)
    else:
        p = Block("beam")
        h = ww / 2
        prism(p, "dark", [(-0.1, -0.05), (0.07, -0.05), (0.085, long * 0.5), (0.055, long + 0.05), (-0.065, long + 0.05), (-0.12, long * 0.45)], -h * 0.72, h * 0.72, side, 0.02)
        prism(p, "primary", [(0.0, 0.05), (0.1, 0.05), (0.13, long * 0.5), (0.09, long - 0.1), (0.02, long - 0.1)], -h, h, side, 0.025)
        prism(p, "secondary", [(0.09, 0.2), (0.125, 0.2), (0.15, long * 0.5), (0.12, long - 0.24), (0.09, long - 0.24)], -h * 0.55, h * 0.55, side, 0.012)
        prism(p, "hazard", [(0.08, long - 0.2), (0.118, long - 0.2), (0.108, long - 0.15), (0.08, long - 0.15)], -h * 0.9, h * 0.9, side, 0)
        for e in (-1, 1):
            lo, hi = sorted((e * h * 0.72, e * (h - 0.004)))
            prism(p, "secondary", [(-0.09, long - 0.17), (0.07, long - 0.17), (0.07, long + 0.03), (0.0, long + 0.085), (-0.07, long + 0.03)], lo, hi, side, 0.012)
            drum(p, "metal", (0, e * (h + 0.004), long), 0.05, 0.058, 1, 10)
            for v in (0.24, 0.42):
                drum(p, "metal", (0.055, e * h, v), 0.03, 0.02, 1, 6)
        box(p, "metal", 0.142, 0, long * 0.62, 0.02, h * 0.5, 0.1, 0.006, 0.004)
        beam = p

    # Forearm: a tapering box with a side plate, ending in the clamp with a rubber seal and four bolts.
    dock_u, dock_v = (R + 0.055) * cos(DOCK), z + (R + 0.055) * sin(DOCK)
    lean1 = radians(4)  # docked, the beam leans in
    eu, ev = hu - long * sin(lean1), hv + long * cos(lean1)
    fore_long = hypot(dock_u - eu, dock_v - ev)
    fore_dir = atan2(dock_v - ev, dock_u - eu)  # its direction when docked
    q = Block("fore")
    f = fore_long
    # Drawn along +x from the elbow; +z is the outer side.
    if t < 4:
        prism(q, "dark", [(-0.07, -0.07), (f - 0.1, -0.06), (f - 0.1, 0.06), (0.05, 0.085), (-0.07, 0.05)], -h * 0.62, h * 0.62, side, 0.015)
        prism(q, "primary", [(-0.03, 0.05), (f - 0.12, 0.03), (f - 0.12, 0.09), (0.1, 0.125), (0.0, 0.11)], -h * 0.86, h * 0.86, side, 0.018)
        prism(q, "accent", [(0.12, 0.11), (0.2, 0.1), (0.2, 0.128), (0.12, 0.135)], -h * 0.6, h * 0.6, side, 0)
    twist = pi + DOCK - fore_dir  # the clamp faces the middle of the vessel, not along the arm
    c_, s_ = cos(twist), sin(twist)
    clamp = lambda u, v, w_: ((f + (u * c_ - v * s_)), w_, (u * s_ + v * c_))  # noqa: E731
    hw = h * 0.72
    prism(q, "metal", [(-0.12, -0.1), (-0.04, -0.13), (-0.04, 0.13), (-0.12, 0.1)], -hw * 0.95, hw * 0.95, clamp, 0.012)
    prism(q, "secondary", [(-0.045, -0.15), (0.0, -0.15), (0.0, 0.15), (-0.045, 0.15)], -hw * 1.12, hw * 1.12, clamp, 0.012)
    prism(q, "rubber", [(-0.004, -0.12), (0.04, -0.12), (0.04, 0.12), (-0.004, 0.12)], -hw * 0.92, hw * 0.92, clamp, 0.012)
    for e in (-1, 1):
        for v in (-0.105, 0.105):
            a, b = clamp(-0.062, v, e * hw * 0.88), clamp(-0.045, v, e * hw * 0.88)
            prism(q, "metal", [(-0.075, v - 0.022), (-0.04, v - 0.022), (-0.04, v + 0.022), (-0.075, v + 0.022)], e * hw * 0.98 - 0.022, e * hw * 0.98 + 0.022, clamp, 0.006)
    fore = q

    # Rams: a dark cylinder with a bright rod. One lifts the beam from the bed, one the forearm from the beam.
    cyl = Block("ram")
    drum(cyl, "secondary", (0, 0, 0.15), 0.26, 0.043, 2, 10)
    drum(cyl, "metal", (0, 0, 0.275), 0.03, 0.052, 2, 10)
    drum(cyl, "metal", (0, 0, 0.0), 0.09, 0.045, 1, 8)
    rod = Block("rod")
    drum(rod, "metal", (0, 0, -0.14), 0.28, 0.024, 2, 8)
    drum(rod, "metal", (0, 0, 0.0), 0.09, 0.04, 1, 8)

    made = {}
    for i, deg in enumerate(s["arms"]):
        a = radians(deg)
        nodes[f"beam.{i}"] = (beam, a)
        nodes[f"fore.{i}"] = (fore, a)
        for k in (0, 1):
            for e in ((0, 1) if t < 4 else (k,)):
                nodes[f"ram.{i * 4 + k * 2 + e}"] = (cyl, a)
                nodes[f"rod.{i * 4 + k * 2 + e}"] = (rod, a)
    made.update(hu=hu, hv=hv, long=long, y=y0, fore=fore_dir, f=f, h=h, lean1=lean1)

    # Low claws of the extra large drive press on the collar between the arms.
    if s["claws"]:
        c = Block("claw")
        prism(c, "secondary", [(-0.1, -0.08), (0.08, -0.08), (0.1, 0.22), (-0.02, 0.33), (-0.12, 0.3)], -0.185, 0.185, side, 0.02)
        prism(c, "primary", [(0.02, 0.02), (0.12, 0.02), (0.13, 0.22), (-0.02, 0.4), (-0.1, 0.36)], -0.15, 0.15, side, 0.03)
        prism(c, "metal", [(-0.1, 0.27), (-0.06, 0.4), (-0.26, 0.47), (-0.3, 0.41)], -0.11, 0.11, side, 0.015)
        drum(c, "metal", (0, 0, 0), 0.44, 0.05, 1, 10)
        for i, deg in enumerate(s["claws"]):
            a = radians(deg)
            nodes[f"claw.{i}"] = (c, a)
            for e in (-1, 1):
                prism(B, "trim", [(foot - 0.06, 0.17), (foot + 0.3, 0.17), (foot + 0.24, 0.55), (foot + 0.06, 0.6)], *sorted((e * 0.2, e * 0.26)), around(a, y0), 0.012)
            prism(B, "trim", [(foot - 0.02, 0.16), (foot + 0.34, 0.16), (foot + 0.34, 0.24), (foot - 0.02, 0.24)], -0.3, 0.3, around(a, y0), 0.02)

    # Needles that lie in the dish like the marks of a compass, and float up in one ring that points at the ball.
    mote = Block("mote")
    k = 1.0 if not big else 1.15
    long_, thick = 0.112 * k, 0.034 * k
    mote.verts += [(-long_, 0, 0), *((0.25 * long_, thick * cos(j * pi / 2), thick * sin(j * pi / 2)) for j in range(4)), (0.6 * long_, 0, 0)]
    for j in range(4):
        q = 1 + (j + 1) % 4
        mote.faces += [[0, q, 1 + j], [5, 1 + j, q]]
        mote.slots += ["primary", "metal"]
    for i in range(s["motes"]):
        nodes[f"mote.{i}"] = (mote, i)
    # Small lamps on the collar count the charge.
    lamp = Block("lamp")
    drum(lamp, "light", (0, 0, 0.012), 0.024, 0.017, 2, 6)
    for i in range(s["lamps"]):
        a = pi / 2 - i * 2 * pi / s["lamps"]
        nodes[f"lamp.{i}"] = (lamp, (seat_r + 0.115) * cos(a), y0 + (seat_r + 0.115) * sin(a), seat_z - 0.012)
        lathe(B, [(0.03, seat_z - 0.02, "dark"), (0.03, seat_z - 0.004, "dark"), (0.02, seat_z - 0.004, "dark")], (seat_r + 0.115) * cos(a), y0 + (seat_r + 0.115) * sin(a), 6)
    # Vents on the plant block and in the bed open while it cools.
    flap = Block("flap")
    fw, fd = gear_w * 0.42, deep * 0.72
    box(flap, "primary", 0, fd / 2, 0, fw, fd, 0.03, 0.02, 0.008)
    box(flap, "metal", 0, fd - 0.05, 0.028, fw * 0.4, 0.03, 0.02, 0, 0)
    for i in (0, 1):
        x = gx + (i - 0.5) * gear_w * 0.47
        nodes[f"flap.{i}"] = (flap, x, mid - fd / 2, (1.175, 1.135, 0.935, 0.735, 0.615)[t-1])
    for i, ex in enumerate((-1, 1)):
        x, y = ex * (w - 0.42), rim + 0.1 + fd / 2 + (0.12 if not big else 0.2)
        # Grille in the bed.
        for k in range(5):
            box(B, "dark", x, y - fd / 2 + (k + 0.5) * fd / 5, 0.175, fw * 0.92, fd / 9, 0.02, 0, 0)
        nodes[f"flap.{i + 2}"] = (flap, x, y - fd / 2, 0.2)

    # Vapour from the vents while it cools.
    puff = Block("puff")
    skin(puff, 1.0, 0.0, 0.0, -1.35, 1.35, False, 12, 6)
    made["vents"] = [(nodes[f"flap.{i}"][1], nodes[f"flap.{i}"][2] + fd * 0.5, nodes[f"flap.{i}"][3]) for i in range(4)]
    for i in range(12):
        nodes[f"puff.{i}"] = (puff, i)

    # The vessel: outer and inner skin, so that the edge looks thick. "broken" is what stays when it bursts.
    vessel, broken = Block("glass"), Block("broken")
    if glass:
        for r, back_ in ((R, False), (R - 0.045, True)):
            skin(vessel, r, z, y0, SEAT, cap, back_, 16 if far else 28, 6 if far else 8)
        for i in range(20):
            a, b = i * pi / 10, (i + 1) * pi / 10
            tall = radians((8, 22, 4, 15, 27, 10, 2, 18, 6, 24)[i * 7 % 10])
            tip = mix(a, b, (0.2, 0.7, 0.45)[i % 3])
            at = len(broken.verts)
            for r in (R, R - 0.045):
                for az, e in ((a, SEAT), (b, SEAT), (tip, SEAT + tall)):
                    broken.verts.append((r * cos(e) * cos(az), y0 + r * cos(e) * sin(az), z + r * sin(e)))
            broken.faces += [[at, at + 1, at + 2], [at + 5, at + 4, at + 3], [at + 1, at + 4, at + 5, at + 2], [at, at + 2, at + 5, at + 3]]
            broken.slots += ["x_lounge_pale_blue"] * 4
        for i in range(22):
            a, r = i * 2.4, seat_r + 0.25 + (i * 5 % 7) * 0.07
            x, y = r * cos(a), y0 + r * sin(a)
            k = 0.035 + (i % 4) * 0.017
            h0 = 0.185 if r > foot + 0.05 else 0.3
            prism(broken, "x_lounge_pale_blue", [(x - k, y - k), (x + k * 1.2, y - k * 0.4), (x + k * 0.1, y + k)], h0, h0 + 0.02, up, 0)
        nodes["glass"] = (vessel, 0, 0, 0)
        nodes["broken"] = (broken, 0, 0, 0)
        # A crack runs up from the collar on the damaged side.
        crack = Block("crack")
        for path in (((40, -34), (47, -20), (42, -8), (55, 4), (52, 14)), ((47, -20), (60, -12), (66, 0)), ((55, 4), (68, 9), (72, 20)), ((42, -8), (30, 0), (27, 9))):
            pts = [((R + 0.003) * cos(radians(e)) * cos(radians(a)), y0 + (R + 0.003) * cos(radians(e)) * sin(radians(a)), z + (R + 0.003) * sin(radians(e))) for a, e in path]
            hose(crack, "x_lounge_pale_blue", pts, 0.008, 3, 1)
        nodes["crack"] = (crack, 0, 0, 0)
    ball = Block("ball")
    skin(ball, 1.0, 0.0, 0.0, -pi / 2 + 0.02, pi / 2 - 0.02, False, 16 if far else 28, 8 if far else 12)
    nodes["ball"] = (ball, 0, y0, z)
    nodes["frame"] = (B, 0, 0, 0)
    made.update(s, rest=dish - 0.045, seat_r=seat_r)
    if upgrade:
        upgrade.fit(nodes, made)
    return nodes, made


def skin(part, r, z, y0, lo, hi, inward, sides=28, rows=8):
    at = len(part.verts)
    slot = part.name if part.name in ("ball", "puff") else "glass_dark"
    for j in range(rows + 1):
        e = mix(lo, hi, j / rows)
        part.verts += [(r * cos(e) * cos(i * 2 * pi / sides), y0 + r * cos(e) * sin(i * 2 * pi / sides), z + r * sin(e)) for i in range(sides)]
    for j in range(rows):
        for i in range(sides):
            q = (i + 1) % sides
            f = [at + j * sides + i, at + j * sides + q, at + (j + 1) * sides + q, at + (j + 1) * sides + i]
            part.faces.append(f[::-1] if inward else f)
            part.slots.append(slot)
    if slot in ("ball", "puff"):
        part.faces += [list(range(at, at + sides))[::-1], list(range(at + rows * sides, at + (rows + 1) * sides))]
        part.slots += [slot, slot]


def grating(part, x, y, w, d):
    """Bars over a dark pan, in a frame."""
    box(part, "dark", x, y, 0.17, w, d, 0.014, 0, 0)
    for e in (-1, 1):
        box(part, "trim", x, y + e * d / 2, 0.17, w + 0.05, 0.035, 0.032, 0, 0)
        box(part, "trim", x + e * w / 2, y, 0.17, 0.035, d, 0.032, 0, 0)
    n = round(w / 0.07)
    for i in range(1, n):
        box(part, "metal", x - w / 2 + i * w / n, y, 0.178, 0.02, d - 0.03, 0.016, 0, 0)


def console(part, x, y, wide):
    """Desk for somebody on the walk space in front: a sloped screen, keys, a guarded lever."""
    box(part, "secondary", x, y - 0.02, 0.17, wide * 0.8, 0.3, 0.62, 0.04, 0.02)
    box(part, "trim", x, y + 0.13, 0.24, wide * 0.62, 0.03, 0.42, 0.02)
    for k in range(4):
        box(part, "dark", x, y + 0.146, 0.3 + k * 0.075, wide * 0.5, 0.012, 0.035, 0, 0)
    start = len(part.verts)
    box(part, "primary", 0, 0, 0, wide, 0.42, 0.07, 0.04, 0.015)
    box(part, "dark", -wide * 0.1, 0.03, 0.07, wide * 0.66, 0.29, 0.012, 0.02, 0.004)
    # A curve on the screen, thin: the bend of the light over the charge.
    for i in range(9):
        t = (i - 4) / 4
        box(part, "light", -wide * 0.1 + t * wide * 0.27, 0.0 + 0.11 * (1 / (1 + 6 * t * t)), 0.081, wide * 0.05, 0.012, 0.004, 0, 0)
    box(part, "light", -wide * 0.1, -0.075, 0.081, wide * 0.54, 0.006, 0.004, 0, 0)
    for i in range(3):
        box(part, "metal", wide * 0.36, -0.1 + i * 0.07, 0.07, 0.05, 0.042, 0.02, 0.006, 0.004)
    box(part, "hazard", wide * 0.36, 0.14, 0.07, 0.09, 0.075, 0.012, 0.01, 0.003)
    box(part, "metal", wide * 0.36, 0.14, 0.08, 0.025, 0.04, 0.09, 0.006, 0.004)
    tilt = radians(-27)
    # The desk faces the front: its top falls towards +Y.
    moved(part, start, lambda a, b, h: (x + a, y - 0.0 + b * cos(tilt) - h * sin(tilt), 0.9 + b * sin(tilt) + h * cos(tilt)))


# ---------------------------------------------------------------- movement


def state(m, clip, t):
    """What a drive does at a moment of a clip: how far the arms are closed and all the rest."""
    lo, hi, jump = m["ball"]
    n, lamps = m["motes"], m["lamps"]
    s = dict(close=[0.0] * len(m["arms"]), claw=0.0, ball=lo, shift=(0, 0, 0), rise=0.0, spin=0.0, draw=0.0, lit=0.0, lone=-1, flap=0.0, glass=1, crack=0, wild=0.0, slack=0.0)
    if clip == "off":
        s.update(ball=0, close=[-0.02] * len(m["arms"]))
    elif clip == "idle":
        w = sin(2 * pi * t)
        s.update(ball=lo * (1 + 0.05 * w), shift=(0, 0, 0.02 * sin(2 * pi * t + 1)), lone=int(t * lamps) % lamps, close=[0.03 + 0.03 * sin(2 * pi * (t + i / len(m["arms"]))) for i in range(len(m["arms"]))])
    elif clip == "charge":
        # Three pushes with a rest between them: the hydraulics work step by step.
        push = lambda v: 0.42 * smooth(v, 0.02, 0.24) + 0.33 * smooth(v, 0.32, 0.52) + 0.25 * smooth(v, 0.62, 0.8)  # noqa: E731
        late = smooth(t, 0.72, 1.0)
        s.update(close=[push(t - 0.03 * i) + late * 0.006 * sin(t * 15 * 2 * pi * 5 + i * 2) for i in range(len(m["arms"]))], claw=smooth(t, 0.5, 0.74),
                 ball=mix(lo, hi, smooth(t, 0.05, 0.97)) * (1 + 0.012 * late * sin(t * 15 * 2 * pi * 2.5)), rise=smooth(t, 0.28, 0.75), spin=0.25 * t + 2.1 * t**3, lit=t * 1.02, wild=late)
    elif clip == "hold":
        s.update(close=[1 + 0.006 * sin(2 * pi * (t * 18 + i / 3)) for i in range(len(m["arms"]))], claw=1.0, ball=hi * (1 + 0.012 * sin(2 * pi * t * 8)), rise=1.0, spin=2.35 + t * 2 / n * 2, lit=1.0, wild=1.0)
    elif clip == "jump":
        grow = mix(hi, hi * 0.72, smooth(t, 0, 0.1)) if t < 0.1 else mix(hi * 0.72, jump, smooth(t, 0.1, 0.3))
        ball = grow if t <= 0.3 else jump * (1 - smooth(t, 0.36, 0.56)) if t < 0.62 else lo * smooth(t, 0.72, 1.0)
        kick = 0.03 * smooth(t, 0.1, 0.16) * (1 - smooth(t, 0.2, 0.34))
        s.update(close=[1 - kick - 0.3 * smooth(t, 0.58, 0.95)] * len(m["arms"]), claw=1 - 0.4 * smooth(t, 0.6, 0.95), ball=ball, rise=1 - 0.55 * smooth(t, 0.66, 1.0), spin=2.35 + t * 0.5, draw=smooth(t, 0.08, 0.26) * (1 - smooth(t, 0.62, 0.86)),
                 lit=1 - 0.1 * smooth(t, 0.5, 1.0), wild=1 - smooth(t, 0.2, 0.6))
    elif clip == "cooldown":
        s.update(close=[0.7 * (1 - smooth(t, 0.04 * i, 0.5 + 0.04 * i)) for i in range(len(m["arms"]))], claw=0.6 * (1 - smooth(t, 0, 0.3)), ball=lo * (1 + 0.25 * (1 - smooth(t, 0, 0.4)) * sin(t * 50)), rise=0.45 * (1 - smooth(t, 0.05, 0.4)), spin=2.85 + 0.1 * smooth(t, 0, 0.5),
                 lit=0.9 * (1 - t), flap=smooth(t, 0.0, 0.09) * (1 - smooth(t, 0.86, 0.98)))
    elif clip == "damaged":
        w = 2 * pi * t
        # One arm hangs and pulls, the ball is thin and wanders, two lamps blink slowly.
        s.update(close=[0.62 + 0.07 * abs(sin(2 * w)) ** 6 if i == 0 else 0.0 for i in range(len(m["arms"]))], claw=0.25, ball=lo * (0.62 + 0.13 * sin(3 * w)), shift=(0.05 * sin(w), 0.04 * sin(2 * w + 1), -0.06 + 0.02 * sin(3 * w)),
                 crack=1, flap=0.35, lone=0 if (t * 4) % 1 < 0.5 else -1)
    elif clip == "destroyed":
        # The vessel bursts, the ball falls together, the arms go slack one after the other.
        s.update(ball=lo * 0.62 * (1 + 0.8 * smooth(t, 0, 0.12)) * (1 - smooth(t, 0.12, 0.22)), shift=(0, 0, -0.05), glass=1 if t < 0.12 else 0, crack=1 if t < 0.12 else 0, claw=0.5,
                 slack=1.0, flap=0.55 + 0.12 * sin(t * 40) * (1 - t), close=[mix(0.62 if i == 0 else 0.0, (2.0, 0.55, 1.7, 1.9)[i % 4], fall(t, 0.16 + 0.12 * i)) for i in range(len(m["arms"]))])
    s["n"] = n
    return s


def fall(t, start):
    """Drops, bounces a little and lies."""
    v = max(0.0, (t - start) / 0.28)
    return v * v if v < 1 else 1 - 0.1 * sin(min(1, (v - 1) / 0.7) * pi) * (v < 1.7)


NONE = 0.0001


def pose(m, key, spec, clip, t):
    """Place, turn and size of a node at a moment of a clip."""
    s, (kind, _, num) = state(m, clip, t), key.partition(".")
    i = int(num) if num else 0
    if kind in ("beam", "fore", "ram", "rod"):
        arm = i if kind in ("beam", "fore") else i // 4
        q, a, y0 = s["close"][arm], spec[1], m["y"]
        c, sn = cos(a), sin(a)
        lean = mix(radians(-3.5), m["lean1"], q)  # the beam leans in by this
        hu, hv, L = m["hu"], m["hv"], m["long"]
        at = lambda u, v: (hu + u * cos(lean) - v * sin(lean), hv + u * sin(lean) + v * cos(lean))  # noqa: E731
        eu, ev = at(0, L)
        way = mix(radians(89), m["fore"], q)  # the forearm points this way
        put = lambda u, v, w=0.0: (u * c - w * sn, y0 + u * sn + w * c, v)  # noqa: E731
        yaw = Quaternion((0, 0, 1), a)
        if kind == "beam":
            return put(hu, hv), yaw @ Quaternion((0, 1, 0), -lean), (1, 1, 1)
        if kind == "fore":
            return put(eu, ev), yaw @ Quaternion((0, 1, 0), -way), (1, 1, 1)
        upper, e = (i % 4) // 2, 1 if i % 2 else -1
        off = e * (m["h"] + (0.055 if not upper else 0.045))
        if upper:
            # From the back of the beam to the back of the forearm.
            a0 = at(-0.1, L * 0.5)
            f = m["f"] * 0.42
            a1 = (eu + f * cos(way) + 0.05 * sin(way), ev + f * sin(way) - 0.05 * cos(way))
        else:
            a0 = (hu - 0.17, 0.3)
            a1 = at(-0.06, L * 0.42)
        turn = Quaternion((0, 1, 0), atan2(a1[0] - a0[0], a1[1] - a0[1]))
        # The pin of each end is as wide as the beam; the bodies stand beside it.
        return put(*(a0 if kind == "ram" else a1), off), yaw @ turn, (1, 1, 1)
    if kind == "claw":
        a, y0 = spec[1], m["y"]
        u, v = (1.24 + 0.14), 0.52
        return (u * cos(a), y0 + u * sin(a), v), Quaternion((0, 0, 1), a) @ Quaternion((0, 1, 0), radians(mix(22, -4, s["claw"]))), (1, 1, 1)
    if kind == "mote":
        n, y0 = s["n"], m["y"]
        lag = smooth(s["rise"] * 1.5 - 0.5 * ((i * 5) % n) / n)
        a = i * 2 * pi / n + s["spin"] * 2 * pi
        # The ring floats below the middle of the ball, so that from the usual camera it stands under the ball
        # and never before it. The points look at the ball.
        low = 0.22
        orbit = (m["ball"][1] + m["R"]) / 2 - 0.045
        r = mix(m["seat_r"] * 0.76, orbit, lag) * (1 - 0.92 * s["draw"])
        h = mix(m["rest"], m["z"] - low + 0.018 * sin(3 * a), lag)
        h = mix(h, m["z"], s["draw"])
        size = 1 - 0.95 * s["draw"]
        yaw = a
        if s["slack"]:
            r, h, yaw = m["seat_r"] * (0.35 + 0.07 * (i % 6)), m["rest"], a + i * 1.9
        aim = lag * atan2(low, orbit)
        return (r * cos(a), y0 + r * sin(a), h), Quaternion((0, 0, 1), yaw) @ Quaternion((0, 1, 0), aim), (size,) * 3
    if kind == "puff":
        x, y, z = m["vents"][i % 4]
        # Each rises from its vent, widens and is gone; the last ones are small.
        many = {"cooldown": 7, "damaged": 3, "destroyed": 2}.get(clip, 0)
        age = (t * many + (i * 5 % 12) / 12) % 1
        strong = smooth(t, 0.04, 0.1) * (1 - 0.8 * smooth(t, 0.15, 0.8)) * (1 - smooth(t, 0.8, 0.9)) if clip == "cooldown" else (0.5 if clip == "damaged" and i % 4 == 0 else 0.7 * smooth(t, 0, 0.1) if clip == "destroyed" else 0)
        r = max(NONE, strong * 0.23 * sin(pi * min(1, age * 1.02)) ** 0.7 * (0.45 + 0.55 * age)) if 0 < age < 0.98 else NONE
        return (x + 0.07 * sin(i * 2.2 + 3 * age), y + 0.07 * cos(i * 1.7 + 3 * age), z + 0.05 + 0.6 * age), Quaternion((0, 0, 1), i + age), (r, r, r)
    _, x, y, z = spec
    home, still = (x, y, z), Quaternion()
    if kind == "ball":
        r = max(NONE, s["ball"])
        return tuple(p + q for p, q in zip(home, s["shift"])), still, (r, r, r)
    if kind == "lamp":
        on = i < s["lit"] * m["lamps"] - 0.02 or i == s["lone"] or (clip == "damaged" and s["lone"] == 0 and i == 1)
        return home, still, (1,) * 3 if on else (NONE,) * 3
    if kind == "flap":
        return home, Quaternion((1, 0, 0), s["flap"] * (0.95 if i < 2 else 0.8)), (1, 1, 1)
    on = {"glass": s["glass"], "broken": 1 - s["glass"], "crack": s["crack"]}[kind]
    return home, still, (1,) * 3 if on else (NONE,) * 3


# ---------------------------------------------------------------- tanks


def tank(size):
    """Upright black flasks in white shoulders, bolted to a tray, with one narrow level window each."""
    big = size == "large"
    w, d, nodes = 0.875, 0.875 if big else 0.375, {}
    B, level = Block("frame"), Block("level")
    prism(B, "dark", octagon(w, d, 0.14), 0, 0.08, up)
    prism(B, "secondary", octagon(w - 0.04, d - 0.04, 0.12), 0.07, 0.16, up)
    r, foot, high = 0.31, 0.2, 1.12
    flasks = [(x, y) for y in ((0.4, -0.4) if big else (0,)) for x in (-0.42, 0.42)]
    for x, y in flasks:
        yy = y + (0.0 if big else 0.02)
        lathe(B, [(r * 0.86, 0.15, "dark"), (r * 0.86, foot, "primary"), (r, foot + 0.04, "primary"), (r, foot + 0.16, "trim"), (r - 0.025, foot + 0.17, "dark"), (r - 0.025, high - 0.2, "trim"), (r, high - 0.19, "primary"),
                  (r, high - 0.08, "primary"), (r * 0.72, high, "secondary"), (0.13, high + 0.015, "metal"), (0.12, high + 0.07, "metal"), (0.07, high + 0.08, "metal")], x, yy, 16, pi / 16)
        # Two straps with bolted ears hold it to a post.
        for h in (foot + 0.3, high - 0.34):
            lathe(B, [(r - 0.03, h, "metal"), (r + 0.004, h, "metal"), (r + 0.004, h + 0.05, "metal"), (r - 0.03, h + 0.05, "metal")], x, yy, 16, pi / 16, closed=True)
            for e in (-1, 1):
                box(B, "metal", x + e * r, yy, h - 0.01, 0.05, 0.08, 0.07, 0.01)
        # The window: a frame, marks at each quarter; the light of the level is its own node.
        fy = yy + (r - 0.025) * cos(pi / 16)
        for e in (-1, 1):
            box(B, "metal", x + e * 0.045, fy + 0.006, foot + 0.2, 0.022, 0.03, high - foot - 0.42, 0, 0)
        for k in range(5):
            box(B, "primary", x + 0.075, fy + 0.0, foot + 0.215 + k * (high - foot - 0.46) / 4, 0.04 if k % 2 else 0.06, 0.02, 0.012, 0, 0)
        box(level, "light", x, fy + 0.004, 0, 0.052, 0.012, high - foot - 0.44, 0, 0)
    # A header joins the necks; it falls to the port behind.
    xs = [f[0] for f in flasks[:2]]
    ys = sorted({f[1] for f in flasks})
    for y in ys:
        yy = y + (0.0 if big else 0.02)
        hose(B, "metal", [(xs[0], yy, high + 0.07), (xs[0], yy, high + 0.13), (xs[1], yy, high + 0.13), (xs[1], yy, high + 0.07)], 0.032, 8, 5)
        drum(B, "primary", (0, yy, high + 0.135), 0.13, 0.055, 0, 8)
        drum(B, "metal", (0, yy, high + 0.2), 0.08, 0.015, 2, 6)
        drum(B, "hazard", (0, yy, high + 0.24), 0.018, 0.06, 2, 8)
    back = -d + 0.12
    port(B, "metal", 0, back, 0.055)
    hose(B, "metal", [(0, back, 0.25), (0, back, 0.6), (0, ys[0] * (1 if big else 0), high + 0.12)], 0.034, 8)
    for e in (-1, 1):
        for f in (-1, 1):
            drum(B, "metal", (e * (w - 0.08), f * (d - 0.1), 0.175), 0.03, 0.026, 2, 6)
    box(B, "hazard", 0, d - 0.045, 0.155, 0.5, 0.05, 0.012, 0, 0)
    nodes["frame"] = (B, 0, 0, 0)
    nodes["level"] = (level, 0, 0, foot + 0.215)
    return nodes


def canister():
    """Ten litres, 25 kg: a small flask of the same make, with a handle for one person."""
    p = Block("frame")
    lathe(p, [(0.125, 0, "dark"), (0.14, 0.02, "primary"), (0.15, 0.05, "primary"), (0.15, 0.12, "trim"), (0.135, 0.125, "dark"), (0.135, 0.37, "trim"), (0.15, 0.375, "primary"), (0.15, 0.44, "primary"), (0.11, 0.49, "metal"), (0.055, 0.495, "metal"), (0.05, 0.53, "metal")], 0, 0, 12, pi / 12)
    for h in (0.16, 0.31):
        lathe(p, [(0.132, h, "metal"), (0.147, h, "metal"), (0.147, h + 0.028, "metal"), (0.132, h + 0.028, "metal")], 0, 0, 12, pi / 12, closed=True)
    fy = 0.135 * cos(pi / 12)
    for e in (-1, 1):
        box(p, "metal", e * 0.024, fy + 0.004, 0.14, 0.012, 0.022, 0.21, 0, 0)
        box(p, "secondary", e * 0.105, 0, 0.44, 0.03, 0.055, 0.15, 0.01, 0.005)
    box(p, "light", 0, fy + 0.003, 0.15, 0.03, 0.01, 0.17, 0, 0)
    box(p, "secondary", 0, 0, 0.575, 0.24, 0.05, 0.035, 0.014, 0.01)
    box(p, "hazard", 0, 0.0, 0.6, 0.09, 0.054, 0.014, 0, 0)
    return {"frame": (p, 0, 0, 0)}


# ---------------------------------------------------------------- file


def materials():
    for name, rgb, strength in (("light", (0.92, 0.96, 1.0), 1.5), ("ball", (0, 0, 0), 0.0), ("puff", (1, 1, 1), 0.0)):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        b = m.node_tree.nodes["Principled BSDF"]
        b.inputs["Base Color"].default_value = (*(c * 0.3 for c in rgb), 1)
        b.inputs["Emission Color"].default_value = (*rgb, 1)
        b.inputs["Emission Strength"].default_value = strength


def thin(rows, slack):
    """The frames that a line through the others would miss by more than `slack`."""
    keep, open_ = {0, len(rows) - 1}, [(0, len(rows) - 1)]
    while open_:
        a, b = open_.pop()
        if b - a < 2:
            continue
        t = np.linspace(0, 1, b - a + 1)[:, None]
        off = np.abs(rows[a : b + 1] - (rows[a] * (1 - t) + rows[b] * t)).max(axis=1)
        at = int(off.argmax())
        if off[at] > slack:
            keep.add(a + at)
            open_ += [(a, a + at), (a + at, b)]
    return sorted(keep) if len(keep) > 2 or np.abs(rows[0] - rows[-1]).max() > slack else [0]


def animated(glb, specs, clips, move):
    """The file with its clips. Written here, because the exporter of Blender keys every frame."""
    size = struct.unpack_from("<I", glb, 12)[0]
    doc, blob = json.loads(glb[20 : 20 + size]), bytearray(glb[28 + size :][: json.loads(glb[20 : 20 + size])["buffers"][0]["byteLength"]])
    number, known = {n["name"]: i for i, n in enumerate(doc["nodes"])}, {}

    def store(rows, kind):
        raw = rows.astype("<f4").tobytes()
        if (raw, kind) not in known:
            blob.extend(b"\0" * (-len(blob) % 4))
            doc["bufferViews"].append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(raw)})
            blob.extend(raw)
            known[raw, kind] = len(doc["accessors"])
            ends = {"min": [float(rows.min())], "max": [float(rows.max())]} if kind == "SCALAR" else {}
            doc["accessors"].append({"bufferView": len(doc["bufferViews"]) - 1, "componentType": 5126, "count": len(rows), "type": kind, **ends})
        return known[raw, kind]

    doc["animations"] = []
    for clip, seconds in clips.items():
        frames, samplers, channels = max(1, round(seconds * FPS)), [], []
        for key, spec in specs.items():
            rows, last = [], None
            for f in range(frames + 1):
                (x, y, z), q, (a, b, c) = move(key, spec, clip, f / frames)
                if last is not None and last.dot(q) < 0:
                    q = -q
                last = q
                rows.append((x, z, -y, q.x, q.z, -q.y, q.w, a, c, b))
            rows = np.array(rows)
            for path, part, slack in (("translation", rows[:, :3], 4e-4), ("rotation", rows[:, 3:7], 8e-4), ("scale", rows[:, 7:], 8e-4)):
                use = thin(part, slack)
                if len(use) == 1:
                    # Every clip says where every node stands, so that none keeps the pose of the clip before.
                    use = [0, len(rows) - 1]
                channels.append({"sampler": len(samplers), "target": {"node": number[key], "path": path}})
                samplers.append({"input": store(np.array(use) / FPS, "SCALAR"), "output": store(part[use], "VEC4" if path == "rotation" else "VEC3"), "interpolation": "LINEAR"})
        doc["animations"].append({"name": clip, "samplers": samplers, "channels": channels})
    blob.extend(b"\0" * (-len(blob) % 4))
    doc["buffers"][0]["byteLength"] = len(blob)
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    return struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(blob)) + struct.pack("<I4s", len(text), b"JSON") + text + struct.pack("<I4s", len(blob), b"BIN\0") + bytes(blob)


def save(out, name, nodes, clips, move):
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob)
    for data in (bpy.data.actions, bpy.data.meshes):
        for a in list(data):
            data.remove(a)
    root = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(root)
    meshes, obs = {}, {}
    for key, spec in nodes.items():
        kind = key.split(".")[0]
        if kind in meshes:
            ob = bpy.data.objects.new(key, meshes[kind])
            bpy.context.collection.objects.link(ob)
        else:
            ob = spec[0].object()
            meshes[kind] = ob.data
            ob.data.name = kind
            if kind not in ("glass", "ball", "puff"):
                bm = bmesh.new()
                bm.from_mesh(ob.data)
                bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
                bm.to_mesh(ob.data)
                bm.free()
            for face in ob.data.polygons:
                face.use_smooth = kind in ("glass", "ball", "puff")
        ob.name = key
        ob.parent = root
        ob.rotation_mode = "QUATERNION"
        obs[key] = ob, spec
        if len(spec) == 4:
            ob.location = spec[1:]
    for key, (ob, spec) in obs.items():
        if clips and key != "frame":
            ob.location, ob.rotation_quaternion, ob.scale = move(key, spec, next(iter(clips)), 0.0)
    bpy.ops.object.select_all(action="SELECT")
    path = out / f"{name}.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(path), use_selection=True, export_format="GLB", export_texcoords=False, export_extras=False, export_animations=False, export_cameras=False,
    )
    if clips:
        path.write_bytes(animated(path.read_bytes(), {k: spec for k, (_, spec) in obs.items() if k != "frame"}, clips, move))
    raw = path.read_bytes()
    doc = json.loads(raw[20 : 20 + struct.unpack_from("<I", raw, 12)[0]])
    tris = [sum(doc["accessors"][p["indices"]]["count"] // 3 for p in m["primitives"]) for m in doc["meshes"]]
    drawn = sum(tris[n["mesh"]] for n in doc["nodes"] if "mesh" in n)
    ends = {}
    for clip in clips or [None]:
        lo, hi = np.full(3, 9.0), np.full(3, -9.0)
        for key, (ob, spec) in obs.items():
            if key in ("ball", "crack", "broken", "puff") or (clip and key == "frame"):
                continue
            points = np.array([v.co for v in meshes[key.split(".")[0]].vertices])
            for k in range(31 if clip else 1):
                at, q, size = move(key, spec, clip, k / 30) if clip else (spec[1:], Quaternion(), (1, 1, 1))
                world = points * size @ np.array(q.to_matrix()).T + at
                lo, hi = np.minimum(lo, world.min(axis=0)), np.maximum(hi, world.max(axis=0))
        ends[clip] = [round(float(v), 3) for v in (*lo, *hi)]
    print("KINDS", {doc["meshes"][i]["name"]: tris[i] for i in range(len(tris))})
    print("MODEL", name, drawn, "tri", len(raw), "bytes", len(doc["meshes"]), "meshes", ends, flush=True)


def main():
    out = Path(sys.argv[sys.argv.index("--") + 1])
    only = sys.argv[sys.argv.index("--") + 2 :]
    out.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    materials()
    for size in DRIVES:
        if not only or size in only:
            nodes, m = drive(size)
            save(out, f"jump-drive.{size}", nodes, CLIPS | ({"charge": 20.0} if size == "xl" else {}), lambda k, s, c, t, m=m: pose(m, k, s, c, t))
    if only:
        return
    for size in ("medium", "large"):
        fill = {"empty": 0.0, "fill": None, "full": 1.0}
        save(out, f"quantum-tank.{size}", tank(size), {"empty": 0.1, "fill": 4.0, "full": 0.1},
             lambda k, s, c, t: (s[1:], Quaternion(), (1, 1, max(0.01, t if fill[c] is None else fill[c]))))
    save(out, "quantum-canister", canister(), {}, None)


if __name__ == "__main__":
    main()
