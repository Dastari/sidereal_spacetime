"""Gun fittings shared by the orbital technology packs. Z up, +Y forward.

Draw in socket widths, then place subassemblies on the original bearings in metres.
The muzzle planes and door positions are part of the gun kit contract.
"""

import json
import sys
from math import cos, pi, sin
from pathlib import Path

from mathutils import Matrix, Vector
from orbital_machine import Machine

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import mounts

PIECES = json.loads((HERE.parents[2] / "packages/render/src/gun-kit/gun-kit.json").read_text())["pieces"]

P = "primary"
B = "secondary"
M = "metal"
Dk = "dark"
C = "accent"
E = "emit_a"
W = "emit_b"
F = "emit_c"
H = "metal@vent"
T = "metal@tip"


class GunMachine(Machine):
    """Keep separate solid fittings, with simpler cross-sections on small and distant mounts."""

    def __init__(self, gun, full_profile=False):
        self.p = type(gun.part)(gun.name)
        self.far = gun.far and not full_profile
        self.kind = gun.kind
        self.small = gun.n == 1
        self.compact = self.small or self.far

    def box(self, slot, x, y, z, w, d, h, c=0.03):
        edge = c if min(w, h) > (0.245 if self.small else 0.165) else 0
        self.p.panel(slot, x - w / 2, z - h / 2, w, h, y - d / 2, y + d / 2, edge, 0)

    def slab(self, slot, x, y, z, w, d, h, c=0.05, lip=0):
        super().slab(slot, x, y, z, w, d, h, c if min(w, d) > (0.25 if self.small else 0.165) else 0, 0)

    def lathe(self, slot, c, prof, sides=20, axis=2, phase=0.5):
        r = max(r for _, r in prof)
        n = (
            (8 if self.small else 10)
            if r >= 0.15
            else (6 if self.small else 8) if r >= 0.067 else (4 if self.small or r < 0.04 else 6)
        )
        super().lathe(slot, c, prof, min(sides, n), axis, phase)

    def cyl(self, slot, c, l, r, axis=2, sides=20, b=None):
        super().cyl(slot, c, l, r, axis, sides, 0)

    def pipe(self, slot, pts, r, sides=8, bend=0.07, seg=3):
        super().pipe(slot, pts, r, 4, bend, 1)

    def sector(self, slot, c, r0, r1, h, a0, a1, n=4, b=0):
        p = self.p
        start = len(p.verts)
        n = min(n, max(1, round(abs(a1 - a0) / (36 if self.compact else 25))))
        for i in range(n + 1):
            a = (a0 + (a1 - a0) * i / n) * pi / 180
            for r, z in ((r0, -h / 2), (r1, -h / 2), (r1, h / 2), (r0, h / 2)):
                p.verts.append((c[0] + r * cos(a), c[1] + r * sin(a), c[2] + z))
        for i in range(n):
            q = start + 4 * i
            for j in range(4):
                k = (j + 1) % 4
                p.faces.append([q + j, q + 4 + j, q + 4 + k, q + k])
                p.slots.append(slot)
        p.faces.extend(
            [list(range(start, start + 4)), list(reversed(range(start + 4 * n, start + 4 * n + 4)))]
        )
        p.slots.extend([slot, slot])


def distant(builder, Block, spec, technology):
    class Far(Block):
        distant = True

    return builder(Far, spec, technology)


class Fitting:
    def __init__(self, Block, spec, technology):
        self.name = spec["id"]
        self.kind, self.size = self.name.split(".")
        self.t = technology
        gun = PIECES[self.name]
        self.n = mounts.TILES[self.size]
        self.side = gun.get("side", False)
        _, z, y = gun.get("pivot", gun.get("axis", (0, 0, 0)))
        self.py = -y / self.n
        self.pz = z / self.n
        self.tips = [
            (x / self.n, -z / self.n - self.py)
            for key, (x, _, z) in gun["sockets"].items()
            if key.startswith("socket.muzzle")
        ]
        self.part = Block(self.name)
        self.far = getattr(Block, "distant", False)
        if not self.side:
            self.plinth()

    def plinth(self):
        # The fixed plate has the same tile edges and bearing plane at both distances.
        m = GunMachine(self)
        h = mounts.HEIGHT["fixed"]
        half = self.n / 2
        w, deep = half * 0.54, 0.15 * half + 0.08
        m.slab(B, 0, 0, h * 0.36, self.n - 0.1, self.n - 0.1, h * 0.72, (half - 0.05) * 0.36)
        cyl(m, M, 0, 0, 0, self.n * 0.4 + 0.05, h * 0.6, h, 8, 2)
        for k in range(4):
            start = len(m.p.verts)
            box(m, P, 0, half - deep / 2 - 0.01, h / 2, w * 1.82, deep - 0.02, h - 0.06)
            a, y, z = 0.15 * half + 0.05, half - 0.005, h * 0.36
            i = len(m.p.verts)
            m.p.verts.extend([(a, y, z), (-a, y, z), (-a, y, z + 0.09), (a, y, z + 0.09)])
            m.p.faces.append(list(range(i, i + 4)))
            m.p.slots.append(E)
            swing(m, start, "Z", k * pi / 2)
        self.append(m.p)

    def slot(self, name, joint):
        slot, _, own = name.partition("~")
        tag = own or joint
        # Ship instances of a gun shutter also inherit the heading of the gun.
        if tag.startswith("louver"):
            tag = "gunLouver" + tag[6:]
        if tag.startswith("fan"):
            tag = "impeller" + tag[3:]
        if slot == E and joint == "recoil" and self.kind == "laser-cannon":
            slot = "emit_a@gunOptic"
        finish = {
            C: "gun_guard" if self.kind == "point-defense" else "gun_mark",
            P: "gun_plate",
            "trim": "gun_head" if self.kind == "mining-laser" else "trim@gun",
            "brass": "trim@feed",
            "copper": "metal@feed",
            B: "secondary@gun",
            E: "emit_a@gun",
            W: "emit_w@gun",
            F: "emit_c@gun",
        }.get(slot, slot)
        return finish + ("~" + tag if tag else "")

    def append(self, piece, joint="", offset=(0, 0, 0), scale=1):
        out = self.part
        start = len(out.verts)
        # Leave the bearing, bores and all launcher centres where they are.
        # The overhanging edges of the feed and hose runs fold in at the tile edge.
        half = self.n * 0.5
        edge = max(abs(p[0]) for p in piece.verts) * scale
        inside = half * (0.94 if self.kind == "missile-pod" else 0.70)
        for point in piece.verts:
            x, y, z = Vector(point) * scale + Vector(offset)
            if edge > half and abs(x) > inside:
                x = (1 if x > 0 else -1) * (inside + (abs(x) - inside) * (half - inside) / (edge - inside))
            out.verts.append((-x, -y, z) if self.side else (x, y, z))
        for face, sl in zip(piece.faces, piece.slots, strict=True):
            out.faces.append([start + i for i in face])
            out.slots.append(self.slot(sl, joint))

    def draw(self, fn, joint="", full_profile=False):
        m = GunMachine(self, full_profile)
        fn(m, self)
        barrel = joint in ("pitch", "recoil", "rotor0")
        forward = self.py * self.n if barrel else 0
        height = 0 if self.side else mounts.HEIGHT["fixed"] + (self.pz * self.n if barrel else 0)
        self.append(m.p, joint, (0, forward, height), self.n)

    def roof(self, body, head=None, spindle=None):
        # Thin phased arrays and the open plasma collar need their full
        # input outline. The final surface pass still budgets every joint.
        full_body = (self.kind == "point-defense" and self.t >= 4 and self.size == "md") or (
            self.kind == "plasma-turret" and self.t == 5
        )
        self.draw(body, "yaw", full_body)
        if spindle:
            self.draw(spindle, "pitch")
        if head:
            # Keep the long flak muzzle sleeves and their separate tips.
            full_head = self.kind == "flak-cannon" and self.t >= 4 and self.size != "sm"
            self.draw(head, "rotor0" if spindle else "recoil", full_head)
        return self.part


def cham(m, s, x, y, z, w, d, h, c=0.025):
    m.slab(s, x, y, z, w, d, h, c, min(0.012, c * 0.35))


def box(m, s, x, y, z, w, d, h):
    m.box(s, x, y, z, w, d, h, 0)


def pipe(m, s, points, r=0.018):
    m.pipe(s, points, r, 6, 0.05, 1)


def cyl(m, s, x, y, z, r, lo, hi, k=8, axis=1, b=0):
    v = [x, y, z]
    v[axis] += (lo + hi) * 0.5
    m.cyl(s, v, hi - lo, r, axis, k, b)


def turn(m, i, rot, off=(0, 0, 0)):
    for k in range(i, len(m.p.verts)):
        m.p.verts[k] = rot @ Vector(m.p.verts[k]) + Vector(off)


def rear(m, y, z, w):
    box(m, Dk, 0, y, z, w, 0.11, 0.17)
    i = len(m.p.verts)
    for k in range(0, 3, 2 if m.far else 1):
        m.louver(0, 0.063, 0.053 * (k - 1), w - 0.024, 0.045, k, "metal")
    turn(m, i, Matrix.Rotation(pi, 3, "Z"), (0, y, z))


def extract(m, x, y, z, w):
    if m.far and (m.small or m.kind in ("torpedo-launcher", "laser-cannon")):
        box(m, C, x, y, z + 0.036, w * 2, 0.028, 0.084)
        return
    pipe(m, C, [(x - w, y, z), (x - w, y, z + 0.074), (x + w, y, z + 0.074), (x + w, y, z)], 0.016)


def tube(m, s, x, y, z, r, a, b, k=8, bevel=0.008):
    cyl(m, s, x, y, z, r, a, b, k, 1, bevel)


def swing(m, j, axis, angle, where=(0, 0, 0)):
    turn(m, j, Matrix.Rotation(angle, 3, axis), where)


def skew(m, slot, x, y, z, w, d, h, angle, axis="X", cut=0):
    j = len(m.p.verts)
    m.box(slot, 0, 0, 0, w, d, h, cut)
    swing(m, j, axis, angle, (x, y, z))


def loft(m, slot, stations):  # y, x, z, half breadth, half depth, arris
    p = m.p
    prev = []
    square = max(min(w, h) for _, _, _, w, h, _ in stations) < (0.10 if m.far else 0.06)
    for y, x, z, w, h, r in stations:
        r = min(r, h * 0.96, w * 0.96)
        ring = []
        for u, v in (
            [(-w, h), (w, h), (w, -h), (-w, -h)]
            if square
            else [
                (-w + r, h),
                (w - r, h),
                (w, h - r),
                (w, -h + r),
                (w - r, -h),
                (-w + r, -h),
                (-w, -h + r),
                (-w, h - r),
            ]
        ):
            ring.append(len(p.verts))
            p.verts.append((x + u, y, z + v))
        if prev:
            for i in range(len(ring)):
                p.faces.append([prev[i - 1], prev[i], ring[i], ring[i - 1]])
                p.slots.append(slot)
        else:
            p.faces.append(ring[::-1])
            p.slots.append(slot)
        prev = ring
    p.faces.append(prev)
    p.slots.append(slot)


def foot(m, h, rr, rotating, t):
    # Wide continuous load path from the socket up to the recoil rails / chamber saddle
    top = h - 0.156
    if m.far and not m.small:
        # The distant socket has a single skirt. Paint the four bearing
        # covers on its facets instead of stacking four extra sector solids.
        m.lathe(B, (0, 0, 0), [(0, rr + 0.021), (0.09, rr + 0.021), (top, rr - 0.032)], 8)
        for i in range(0, 8, 2):
            m.p.slots[-9 + i] = P
        cyl(m, M, 0, 0, 0, rr + 0.047, top - 0.073, top + 0.032, 10, 2)
        if not rotating:
            cham(m, B, 0, -0.013, top + 0.032, 0.835 - (t - 2) * 0.038, 0.806 - (t - 2) * 0.05, 0.114, 0.113)
        return
    m.lathe(B, (0, 0, 0), [(0, rr + 0.021), (0.09, rr + 0.021), (0.13, rr - 0.043), (top, rr - 0.043)], 12)
    if m.small:
        # The four pale bearing covers sit flush with the octagonal column.
        # The last eight walls precede the top cap, starting at the +X face.
        for i in range(0, 8, 2):
            m.p.slots[-9 + i] = P
    else:
        if not m.far:
            cyl(m, M, 0, 0, 0, rr + 0.023, 0.051, 0.09, 12, 2)
        for a in range(0, 360, 90):
            m.sector(P, (0, 0, (top + 0.12) / 2), rr - 0.081, rr - 0.024, top - 0.12, a - 18, a + 18, 1)
    cyl(m, M, 0, 0, 0, rr + 0.047, top - 0.073, top + 0.032, 12, 2)
    if not rotating:
        cham(m, B, 0, -0.013, top + 0.032, 0.835 - (t - 2) * 0.038, 0.806 - (t - 2) * 0.05, 0.114, 0.113)


def sight(m, x, y, z, w, tilt, kind):
    # Flat rangefinder window under the leading edge of the cheek
    j = len(m.p.verts)
    m.box(B, 0, 0, 0, w, 0.105, 0.078, 0.017)
    if not m.compact:
        box(m, Dk, 0, 0.052, 0, w * 0.91, 0.009, 0.05)
    box(m, W if kind == "plasma-turret" else E, 0, 0.059, 0, w * 0.72, 0.009, 0.024)
    if not m.compact:
        box(m, W, w * 0.36, 0.059, 0.001, 0.019, 0.01, 0.026)
    swing(m, j, "X", tilt, (x, y, z))


def brass(m, x, y, z, r, sl="brass"):
    if m.far:
        box(m, sl, x, y, z, r * 1.7, 0.19, r * 1.7)
        return
    m.lathe(
        sl,
        (x, y, z),
        [(-0.085, r), (0.052, r)],
        6,
        1,
    )
    m.lathe("copper", (x, y, z), [(0.05, r * 0.83), (0.108, 0.004)], 6, 1)


def fins(m, x, y, z, w, d, h, count, heat=H):
    box(m, B, x, y, z - 0.02, w, d, h * 0.63)
    count = min(count, 3 if m.small else 6)
    if m.far and (m.kind not in ("missile-pod", "point-defense") or m.small and m.kind == "point-defense"):
        count = min(count, 2)
    for i in range(count):
        box(m, heat, x, y + d * ((i + 0.5) / count - 0.5), z + 0.022, w, d * 0.50 / count, h)


def vents(m, x, y, z, d, h, k, heat=H):
    box(m, B, x, y, z, 0.018, d, h)
    k = min(k, 2 if m.far and m.kind != "missile-pod" else 3 if m.small else 4)
    for i in range(k):
        skew(
            m,
            heat,
            x + (0.013 if x > 0 else -0.013),
            y + d * ((i + 0.5) / k - 0.5),
            z,
            0.023,
            d * 0.43 / k,
            h * 0.89,
            0.33,
        )


def ringpack(m, x, y, z, r, d, k=5):
    k = min(k, 1 if m.far and m.small else 2 if m.far else 3 if m.small else 4)
    for i in range(k):
        tube(m, H, x, 0, z, r, y + i * d / k, y + (i + 0.52) * d / k, 10, 0)


def disk(m, x, y, z, r, sl=E):
    tube(m, T, x, 0, z, r, y - 0.06, y, 12, 0.008)
    tube(m, Dk, x, 0, z, r * 0.811, y - 0.009, y + 0.001, 12, 0)
    m.lathe(
        sl,
        (x, 0, z),
        (
            [(y - 0.009, r * 0.72), (y + 0.008, r * 0.46)]
            if m.far
            else [(y - 0.009, r * 0.72), (y + 0.003, r * 0.675), (y + 0.008, r * 0.46)]
        ),
        12,
        1,
    )


def muzzle(m, x, z, a, b, r, bore, sides=10):
    """The lip and the dark aperture share a boundary at the actual firing plane."""
    if m.far:
        sides = 5 if r >= 0.067 else 4
    m.lathe(T, (x, 0, z), [(a, r), (b, r), (b, bore)], sides, 1)
    m.p.slots[-1] = "dark@bore"
