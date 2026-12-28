"""Frames round the glass of a screen in the world (#2588): three looks, each a kit of a few parts.

  blender -b --factory-startup -P scripts/art_library/screen_frames/build.py -- OUT.glb

Metres. X along the edge, Y up the glass, Z to the reader; the glass lies at Z = 0. Every part is made for the LOWER
LEFT of a glass and is turned about Z for the other places:
  corner    origin at the corner of the glass, arms along +X and +Y to 0.10
  straight  origin at the edge of the glass, X from 0 to 0.10; stretch along X only
  extra     origin at the edge of the glass, X from -0.08 to 0.08
Colours are display values, as `Color3.FromHexString` reads them, not linear light: the shared material of the
housings takes the corners of a mesh as they are.
"""

import random
import sys
from math import cos, pi, sin

import bpy
from mathutils import Matrix, Vector
from mathutils.geometry import tessellate_polygon

ARM, FREE, FRONT, BACK = 0.10, 0.003, 0.010, -0.050
BEHIND = -0.004  # The page lies before the glass; this ledge closes the gap round it.

DARK = "#14171c"
STEEL = "#8f969d"


def rgb(c, k=1.0):
    if isinstance(c, str):
        c = tuple(int(c[i : i + 2], 16) / 255 for i in (1, 3, 5))
    return tuple(min(1.0, v * k) for v in c)


class Part:
    def __init__(self, name, seed=1):
        self.name, self.faces, self.rnd = name, [], random.Random(seed)

    def face(self, points, colors, toward=None):
        """A flat face, seen from the side of `toward`. Points that fall together are left out."""
        if not isinstance(colors, list):
            colors = [colors] * len(points)
        ps, cs = [], []
        for p, c in zip(points, colors):
            p = Vector(p)
            if not any((p - q).length < 1e-6 for q in ps):
                ps.append(p), cs.append(c)
        if len(ps) < 3:
            return
        normal = Vector((0, 0, 0))
        for a, b in zip(ps, ps[1:] + ps[:1]):
            normal += a.cross(b)
        if toward is not None and normal.dot(Vector(toward)) < 0:
            ps, cs = ps[::-1], cs[::-1]
        for tri in tessellate_polygon([ps]) if len(ps) > 3 else [(0, 1, 2)]:
            a, b, c = tri
            n = (ps[b] - ps[a]).cross(ps[c] - ps[a])
            want = Vector(toward) if toward is not None else normal
            if n.length < 1e-12:
                continue
            if n.dot(want) < 0:
                a, b, c = c, b, a
            self.faces.append(([ps[a], ps[b], ps[c]], [cs[a], cs[b], cs[c]]))

    def plate(self, ring, z0, z1, top, side, chamfer=0.0, edge=None, open_to=None, deep=0.5):
        """A plate with the outline `ring` (x, y), against the clock. `chamfer`: a width, or one for each point."""
        n = len(ring)
        widths = chamfer if isinstance(chamfer, (list, tuple)) else [chamfer] * n
        inner = []
        for i in range(n):
            a, b, c = Vector(ring[i - 1]), Vector(ring[i]), Vector(ring[(i + 1) % n])
            u, v = (b - a).normalized(), (c - b).normalized()
            nu, nv = Vector((-u.y, u.x)), Vector((-v.y, v.x))
            m = (nu + nv).normalized()
            inner.append(b + m * widths[i] / max(0.5, m.dot(nu)))
        low = z1 - (min(w for w in widths if w) * 0.7 if any(widths) else 0)
        for i in range(n):
            j = (i + 1) % n
            a, b = ring[i], ring[j]
            if open_to and open_to(a, b):
                continue
            out = Vector((b[1] - a[1], a[0] - b[0], 0))
            hi, lo = rgb(side), rgb(side, deep)
            self.face([(*a, z0), (*b, z0), (*b, low), (*a, low)], [lo, lo, hi, hi], out)
            if any(widths):
                k = rgb(edge or side)
                self.face([(*a, low), (*b, low), (*inner[j], z1), (*inner[i], z1)], k, out.normalized() + Vector((0, 0, 1)))
        self.face([(p[0], p[1], z1) for p in inner], [self.worn(top) for _ in inner], (0, 0, 1))

    def worn(self, c, by=0.07):
        return rgb(c, 1 + self.rnd.uniform(-by, by))

    def bolt(self, x, y, r, z0, z1, color, turn=0.0, sides=6, tilt=(0, 0)):
        def at(rad, z):
            return [
                (x + rad * cos(turn + 2 * pi * i / sides), y + rad * sin(turn + 2 * pi * i / sides), z)
                for i in range(sides)
            ]

        low = at(r, z0)
        top = [(px, py, pz + tilt[0] * (px - x) + tilt[1] * (py - y)) for px, py, pz in at(r * 0.82, z1)]
        for i in range(sides):
            j = (i + 1) % sides
            mid = Vector((low[i][0] + low[j][0] - 2 * x, low[i][1] + low[j][1] - 2 * y, 0))
            self.face([low[i], low[j], top[j], top[i]], rgb(color, 0.6), mid)
        self.face(top, rgb(color), (0, 0, 1))

    def hole(self, x, y, r, z):
        """Where a screw is missing."""
        self.face([(x + r * cos(a * pi / 3), y + r * sin(a * pi / 3), z) for a in range(6)], rgb(DARK), (0, 0, 1))


def sweep(p, profile, corner=0, start=ARM, vary=0.0):
    """The rim: points (outwards, z, colour of the strip to the next point). `corner`: steps of the round outside,
    or None for a straight piece."""

    def row(out, z):
        if corner is None:
            return [(0, -out, z), (ARM, -out, z)]
        at, r = min(out, FREE), max(0.0, out - FREE)
        turn = [(-at - r * sin(pi / 2 * k / corner), -at - r * cos(pi / 2 * k / corner), z) for k in range(corner + 1)] if corner else [(-out, -out, z)]
        return [(start, -out, z), *turn, (-out, start, z)]

    for (o0, z0, c), (o1, z1, _) in zip(profile, profile[1:]):
        a, b = row(o0, z0), row(o1, z1)
        lo, hi = c if isinstance(c, tuple) else (c, c)
        last = len(a) - 2
        for i in range(last + 1):
            turn = 0 if corner is None or i == 0 else pi / 2 if i == last else pi / 2 * (i - 0.5) / corner
            out = Vector((-sin(turn), -cos(turn), 0))
            k = 1 + (p.rnd.uniform(-vary, vary) if vary else 0)
            p.face([a[i], a[i + 1], b[i + 1], b[i]], [rgb(lo, k)] * 2 + [rgb(hi, k)] * 2, out * (z0 - z1) + Vector((0, 0, o1 - o0)))


# ---- mines: worn yellow, heavy ------------------------------------------------------------------------
YELLOW, OCHRE, BARE, RUBBED = "#c98f14", "#8f640f", "#9aa0a3", "#a5894b"


def mine_rim(front=0.0045):
    return [
        (-0.010, BEHIND, DARK),
        (FREE, BEHIND, (DARK, "#2a2417")),
        (FREE, front - 0.001, "#5d5a50"),
        (FREE + 0.002, front, YELLOW),
        (0.0212, front, RUBBED),
        (0.025, front - 0.004, (YELLOW, "#3a2a08")),
        (0.025, BACK, YELLOW),
    ]


def mine_corner():
    p = Part("frame.mine.corner", 11)
    sweep(p, mine_rim(), 0)
    # The bumper: thick, round, its edge scratched to the metal in uneven bites.
    r, c = 0.030, 0.040
    arc = [(-c + r - r * sin(a), -c + r - r * cos(a)) for a in (0, pi / 6, pi / 3, pi / 2)]
    ring = [
        *[(-FREE, 0.080), (-0.029, 0.080), (-c, 0.066), (-c, 0.034), *arc[::-1]],
        *[(0.041, -c), (0.066, -c), (0.080, -0.029), (0.080, -FREE), (-FREE, -FREE)],
    ]
    # Rubbed most where things strike it: at the round and at the ends of the arms, hardly in between.
    bites = [0.0010, 0.0028, 0.0046, 0.0009, 0.0062, 0.0034, 0.0070, 0.0026, 0.0008, 0.0050, 0.0022, 0.0010, 0.0010]
    p.plate(ring, -0.030, 0.0078, YELLOW, OCHRE, bites, BARE, lambda a, b: a[0] == a[1] or b[0] == b[1])
    for x, y, turn in ((0.052, -0.021, 0.2), (-0.021, 0.052, 0.75)):
        p.bolt(x, y, 0.0068, 0.0078, FRONT, "#7f858a", turn)
    return p


def mine_straight():
    p = Part("frame.mine.straight")
    sweep(p, mine_rim(), None)
    return p


def mine_plate():
    p = Part("frame.mine.plate", 3)
    x, a, b, k = 0.08, -0.040, -FREE, 0.006
    ring = [(-x + k, a), (x - k, a), (x, a + k), (x, b - 0.004), (x - 0.004, b), (-x + 0.004, b), (-x, b - 0.004), (-x, a + k)]
    p.plate(ring, -0.012, 0.0078, "#6f757a", "#4a4e52", 0.0016, "#a9afb3")
    p.face([(-0.060, -0.034, 0.0080), (0.060, -0.034, 0.0080), (0.060, -0.010, 0.0080), (-0.060, -0.010, 0.0080)], rgb("#24272b"), (0, 0, 1))
    for s in (-1, 1):
        p.bolt(s * 0.070, -0.022, 0.0042, 0.0078, 0.0094, BARE, 0.4 * s)
    return p


# ---- federation: thin, dark, clean ---------------------------------------------------------------------
INK, NIGHT, IVORY = "#262d3a", "#151a24", "#d8d2c2"


def fed_rim():
    return [
        (-0.010, BEHIND, DARK),
        (FREE, BEHIND, (DARK, "#20262f")),
        (FREE, 0.0030, "#5a6577"),
        (FREE + 0.0016, 0.0040, INK),
        (0.0130, 0.0040, "#1c222d"),
        (0.0250, -0.0060, (NIGHT, "#0c0f15")),
        (0.0250, BACK, NIGHT),
    ]


def fed_corner():
    p = Part("frame.federation.corner")
    sweep(p, fed_rim(), 4)
    return p


def fed_straight():
    p = Part("frame.federation.straight")
    sweep(p, fed_rim(), None)
    return p


def fed_line():
    """Square ends, so that it can be drawn along the whole edge."""
    p = Part("frame.federation.line")
    x, a, b, z = 0.08, -0.0116, -0.0080, 0.0049
    p.face([(-x, a, z), (x, a, z), (x, b, z), (-x, b, z)], rgb(IVORY), (0, 0, 1))
    for y, side in ((a, -1), (b, 1)):
        p.face([(-x, y, z), (x, y, z), (x, y, 0.0038), (-x, y, 0.0038)], rgb("#a39d8e"), (0, side, 0))
    for side in (-1, 1):
        p.face([(side * x, a, z), (side * x, b, z), (side * x, b, 0.0038), (side * x, a, 0.0038)], rgb("#a39d8e"), (side, 0, 0))
    return p


# ---- pirates: rust, mended with what was there -----------------------------------------------------------
RUST, SCALE, ORANGE, SLATE, GREEN, WELD = "#6a2414", "#4a180d", "#c96a1c", "#5b6068", "#2c5a4e", "#a58d7c"


def rust_rim(front=0.0035):
    return [
        (-0.010, BEHIND, DARK),
        (FREE, BEHIND, (DARK, "#26100a")),
        (FREE, front, RUST),
        (0.0245, front, "#87402a"),
        (0.0280, front - 0.003, (SCALE, "#1f0a05")),
        (0.0280, BACK, RUST),
    ]


def weld(p, ax, ay, bx, by, z, beads=3):
    """A row of beads that run into each other, over the joint from a to b."""
    a, d = Vector((ax, ay)), Vector((bx - ax, by - ay)) / beads
    n = Vector((-d.y, d.x)).normalized()
    for i in range(beads):
        wide = [0.0016, p.rnd.uniform(0.0030, 0.0040), 0.0016]
        line = [a + d * (i + k / 2) for k in range(3)]
        ring = [*(at - n * w for at, w in zip(line, wide)), *(at + n * w for at, w in reversed(list(zip(line, wide))))]
        top = a + d * (i + 0.6)
        for u, v in zip(ring, ring[1:] + ring[:1]):
            p.face([(*u, z), (*v, z), (*top, z + 0.0012)], [rgb(WELD, 0.66), rgb(WELD, 0.66), rgb(WELD, 0.95)], (0, 0, 1))


def pirate_a():
    """Lower left: the old corner, a gusset over the crack, and the loose clamp with its cable at the side."""
    p = Part("frame.pirate.corner.a", 21)
    sweep(p, rust_rim(), 2, vary=0.10)
    p.plate([(-0.032, -0.031), (0.046, -0.030), (0.040, -0.006), (-0.006, -0.0045), (-0.0055, 0.030), (-0.031, 0.034)], -0.016, 0.0066, "#7d3a22", SCALE, 0.0014, "#a2603f")
    p.bolt(0.030, -0.0185, 0.0052, 0.0066, 0.0090, STEEL, 0.3)
    p.bolt(-0.0185, 0.020, 0.0040, 0.0066, 0.0086, "#b08a4a", 0.1, 5)
    # The clamp hangs on one screw and stands off the rim.
    with_tilt = Matrix.Rotation(0.30, 2)
    ring = [Vector((-0.017, 0.064)) + with_tilt @ Vector(v) for v in ((-0.0155, -0.0045), (0.009, -0.0045), (0.009, 0.0045), (-0.0155, 0.0045))]
    p.plate([tuple(v) for v in ring], 0.0060, 0.0078, STEEL, "#5d6369")
    p.bolt(-0.0125, 0.0655, 0.0032, 0.0078, 0.0098, "#c2c7cb", 0.6, 5)
    path = [(-0.0290, 0.030, -0.020), (-0.0305, 0.050, 0.0020), (-0.0305, 0.078, 0.0024), (-0.0290, 0.098, -0.020)]
    h = 0.0042
    path = [Vector(v) for v in path]
    ways = [(b - a).normalized() for a, b in zip(path, path[1:])]
    ups = [Vector((1, 0, 0)).cross(a + b).normalized() * h for a, b in zip([ways[0], *ways], [*ways, ways[-1]])]
    side = Vector((h, 0, 0))
    for a, b, up, on in zip(path, path[1:], ups, ups[1:]):
        p.face([a + side, b + side, b + on, a + up], rgb("#4a525b"), side + up)
        p.face([a + up, b + on, b - side, a - side], rgb("#2f353b"), up - side)
    return p


def pirate_b():
    """Lower right: a corner of another device, square and slate, let into the rust and welded."""
    p = Part("frame.pirate.corner.b", 22)
    for flip in (False, True):
        arm = Part("", 5)
        sweep(arm, rust_rim(), None)
        for ps, cs in arm.faces:
            ps = [Vector((0.066 + v.x * 0.34, v.y, v.z)) for v in ps]
            p.faces.append(([Vector((v.y, v.x, v.z)) for v in ps][::-1], cs[::-1]) if flip else (ps, cs))
    k = 0.0335
    p.plate([(-k, -k + 0.005), (-k + 0.005, -k), (0.070, -k), (0.066, -FREE), (-FREE, -FREE), (-FREE, 0.069), (-k, 0.072)], BACK, 0.0062, SLATE, "#454a51", [0.0012] * 7, "#8b929a", lambda a, b: False)
    # What is left of its first paint, and two screws of the right kind.
    p.face([(0.010, -0.0285, 0.0064), (0.052, -0.0285, 0.0064), (0.0515, -0.0235, 0.0064), (0.014, -0.0235, 0.0064)], rgb("#c9ccc6"), (0, 0, 1))
    p.bolt(-0.0175, -0.0175, 0.0050, 0.0062, 0.0084, "#a9afb5", 0.5)
    p.bolt(-0.0185, 0.050, 0.0036, 0.0062, 0.0080, "#a9afb5", 0.2, 5)
    weld(p, 0.0685, -0.031, 0.0665, -0.006, 0.0058)
    weld(p, -0.031, 0.0715, -0.006, 0.0690, 0.0058)
    return p


def pirate_c():
    """Upper right: the corner is cut off and closed with an orange cover, three screws, no two alike."""
    p = Part("frame.pirate.corner.c", 23)
    sweep(p, rust_rim(), 1, vary=0.10)
    p.plate([(-0.012, -0.0325), (0.072, -0.034), (0.069, -0.0045), (-0.0045, -0.0045), (-0.0050, 0.026), (-0.0325, 0.028), (-0.0330, -0.012)], -0.022, 0.0064, ORANGE, "#8a4511", 0.0013, "#e0a066")
    p.bolt(0.058, -0.0195, 0.0050, 0.0064, 0.0088, STEEL, 0.1)
    p.bolt(-0.0165, -0.0150, 0.0038, 0.0064, 0.0082, "#b08a4a", 0.4, 5)
    p.hole(-0.0185, 0.0165, 0.0034, 0.0066)
    p.face([(0.018, -0.0315, 0.0066), (0.026, -0.0315, 0.0066), (0.038, -0.0065, 0.0066), (0.030, -0.0065, 0.0066)], rgb("#3a2416"), (0, 0, 1))
    return p


def pirate_d():
    """Upper left: a green strap holds the two halves of the corner together."""
    p = Part("frame.pirate.corner.d", 24)
    sweep(p, rust_rim(), 2, vary=0.10)
    p.plate([(-0.0315, 0.012), (-0.0300, -0.0300), (0.004, -0.0325), (0.058, -0.0290), (0.055, -0.0090), (-0.0050, -0.0110), (-0.0100, 0.014)], -0.012, 0.0060, GREEN, "#1b3a32", 0.0012, "#6f9b8c")
    p.bolt(0.044, -0.0190, 0.0044, 0.0060, 0.0082, STEEL, 0.5, 5)
    p.bolt(-0.0200, -0.0040, 0.0054, 0.0060, 0.0088, "#8b6a4a", 0.2)
    # The rim is cracked above the strap, and welded.
    p.face([(-0.0245, 0.0400, 0.0037), (-0.0040, 0.0470, 0.0037), (-0.0040, 0.0482, 0.0037), (-0.0245, 0.0412, 0.0037)], rgb("#1d0b07"), (0, 0, 1))
    weld(p, -0.0245, 0.0406, -0.0040, 0.0476, 0.0036)
    return p


def pirate_straight():
    p = Part("frame.pirate.straight")
    sweep(p, rust_rim(), None)
    return p


def pirate_patch():
    p = Part("frame.pirate.patch", 25)
    p.plate([(-0.078, -0.036), (0.020, -0.0385), (0.080, -0.034), (0.077, -0.0050), (-0.010, -FREE), (-0.080, -0.0060)], -0.014, 0.0064, GREEN, "#1b3a32", [0.0012, 0.0030, 0.0014, 0.0012, 0.0024, 0.0012], "#6f9b8c")
    p.bolt(-0.066, -0.0215, 0.0050, 0.0064, 0.0088, STEEL, 0.2)
    p.bolt(0.066, -0.0180, 0.0038, 0.0064, 0.0082, "#b08a4a", 0.5, 5)
    p.hole(0.066, -0.0290, 0.0026, 0.0066)
    return p


PARTS = [
    *(mine_corner, mine_straight, mine_plate, fed_corner, fed_straight, fed_line),
    *(pirate_a, pirate_b, pirate_c, pirate_d, pirate_straight, pirate_patch),
]
LOOKS = {"mine": 4, "federation": 4, "pirate": 1}


def check(parts):
    """The limits of the request (#2588)."""
    for p in parts:
        look, kind = p.name.split(".")[1:3]
        reach = {"mine": 0.040, "federation": 0.025, "pirate": 0.0351}[look]
        if kind in ("plate", "patch", "line"):
            reach = 0.040
        for ps, _ in p.faces:
            for v in ps:
                assert BACK - 1e-6 <= v.z <= FRONT + 1e-6, (p.name, v)
                assert min(v.x, v.y) >= -reach - 1e-6 or kind not in ("corner",), (p.name, v)
                assert v.y >= -reach - 1e-6, (p.name, v)
                inside = v.y if kind != "corner" else min(v.x, v.y)
                assert v.z <= BEHIND + 1e-6 or inside <= -FREE + 1e-6, (p.name, "over the glass", v)
    count = {p.name: len(p.faces) for p in parts}
    for look, same in LOOKS.items():
        of = lambda kind: sum(n for name, n in count.items() if name.startswith(f"frame.{look}.{kind}"))
        extra = next(n for name, n in count.items() if name.split(".")[1] == look and name.split(".")[2] in ("plate", "line", "patch"))
        frame = of("corner") * same + of("straight") * 4
        print(f"{look}: {frame} triangles a frame, {frame + extra} with the extra")
        assert frame <= 500, look
    print(count)


def main(out):
    parts = [make() for make in PARTS]
    check(parts)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    material = bpy.data.materials.new("screen-frame")
    for p in parts:
        mesh = bpy.data.meshes.new(p.name)
        # glTF looks along +Z with Y up; Blender is turned by the exporter.
        verts = [(v.x, -v.z, v.y) for ps, _ in p.faces for v in ps]
        mesh.from_pydata(verts, [], [(3 * i, 3 * i + 1, 3 * i + 2) for i in range(len(p.faces))])
        colors = mesh.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
        for i, c in enumerate(c for _, cs in p.faces for c in cs):
            colors.data[i].color = (*c, 1)
        mesh.materials.append(material)
        bpy.context.scene.collection.objects.link(bpy.data.objects.new(p.name, mesh))
    bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_normals=True, export_texcoords=False, export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_yup=True, export_animations=False)


main(sys.argv[sys.argv.index("--") + 1])
