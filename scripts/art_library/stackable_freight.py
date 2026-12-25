"""Rebuild with Blender 4.3.2 from the repository root.

blender -b --factory-startup --python-exit-code 1 -P scripts/art_library/stackable_freight.py
Append -- --masks for selector paint maps, -- --thumbnails for factory icons, or both flags.

freight-far-r002 holds each case once more with at most FAR triangles, for the usual height of the
camera (#778). It is drawn by the same code without the small edges; of its faces those stay that
show most from above.
"""

import sys
import zlib
from math import cos, pi, sin, tau
from pathlib import Path
from struct import pack
from tempfile import TemporaryDirectory
from typing import NamedTuple

import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.interpolate import poly_3d_calc

DEST = Path(__file__).resolve().parents[2] / "assets/runtime/ship-objects/freight-r001"
DEST_FAR = DEST.with_name("freight-far-r002")
FAR = 600

# The role belongs to the part, independent of its RGB (e.g. medium case vs warning paint).
PROTECTED, PRIMARY, SECONDARY, ACCENT, TRIM, METAL, DARK, STRIPE = range(8)


class Finish(NamedTuple):
    rgb: str
    channel: int = PROTECTED


INK = Finish("11182b", DARK)
RUBBER = Finish("202a41", SECONDARY)
GRAPHITE = Finish("44526c", PRIMARY)
ALLOY = Finish("7789a4", TRIM)
SILVER = Finish("b8cee0", METAL)
WHITE, GOLD, ICE, RED = map(Finish, ("ebf3ff", "ffb02b", "51efff", "f4434b"))

# Width, depth and height in metres. The last entry is the enamel colour.
DESIGNS = {
    "crate-quarter": (0.5, 0.5, 0.5, "ea3652"),
    "crate-half": (1, 0.5, 0.5, "1bb1b4"),
    "crate-flat": (1, 1, 0.5, "9164dc"),
    "crate-long": (2, 0.5, 0.5, "fb7035"),
    "crate-small": (1, 1, 1, "3079e8"),
    "crate-tall": (1, 1, 1.5, "d9e2eb"),
    "crate-medium": (2, 1, 1, GOLD.rgb),
    "crate-large": (2, 2, 1.5, "ef6a21"),
    "tank-half": (1, 0.5, 1, "83d853"),
    "tank-small": (1, 1, 1, "20bbaa"),
    "tank-medium": (2, 1, 1, "2e99e6"),
    "tank-large": (2, 2, 1.5, "bfdb47"),
}
UP = Matrix.Identity(3)
FRONT = Matrix.Rotation(pi / 2, 3, "X")
END = Matrix.Rotation(pi / 2, 3, "Y")


class Fabrication:
    """Loft closed profiles into one mesh, sharing a single vertex-painted PBR finish."""

    def __init__(self):
        self.vertices = []
        self.faces = []
        self.paint = []
        self.smooth = []
        self.shades = []
        self.turn = UP

    def loft(self, center, rings, colors, axis, round_sides=False):
        count = len(rings[0])
        last = len(self.vertices)
        anchor = self.turn @ Vector(center)
        basis = self.turn @ axis
        for i, ring in enumerate(rings):
            self.vertices.extend(anchor + basis @ Vector(point) for point in ring)
            if i:
                for j in range(count):
                    a, b = last + j, last + (j + 1) % count
                    if round_sides:
                        self.smooth.append(len(self.faces))
                    self.faces.append((a - count, b - count, b, a))
                    self.paint.append(colors[i])
            else:
                self.faces.append(tuple(reversed(range(last, last + count))))
                self.paint.append(colors[0])
            last += count
        self.faces.append(tuple(range(last - count, last)))
        self.paint.append(colors[-1])

    def plate(self, color, center, size, cut=0, bevel=0, axis=UP):
        w, d, h = size
        assert min(size) > 0 and 2 * bevel < min(size)

        # Chamfered outline plus a second, smaller machined edge on each rim.
        def profile(inset, z):
            x, y = w / 2 - inset, d / 2 - inset
            c = min(x * 0.72, y * 0.72, cut)
            if not c:
                return [(-x, -y, z), (x, -y, z), (x, y, z), (-x, y, z)]
            return [
                (-x + c, -y, z),
                (x - c, -y, z),
                (x, -y + c, z),
                (x, y - c, z),
                (x - c, y, z),
                (-x + c, y, z),
                (-x, y - c, z),
                (-x, -y + c, z),
            ]

        rings = [profile(bevel, -h / 2), profile(bevel, h / 2)]
        if bevel:
            rings[1:1] = [profile(0, -h / 2 + bevel), profile(0, h / 2 - bevel)]
        # The inset confines shadows to the edge of broad painted doors.
        if bevel and min(w, d) > 0.23 and h < 0.09:
            rings.append(profile(min(w, d) * 0.135, h / 2))
        self.loft(center, rings, [color] * (len(rings) + 1), axis)

    def lathe(self, center, sections, axis=UP, segments=24):
        # Each section gives the radius, axial station and finish of the preceding band.
        rings = [
            [(r * cos(i * tau / segments), r * sin(i * tau / segments), z) for i in range(segments)]
            for r, z, _ in sections
        ]
        colors = [color for _, _, color in sections]
        self.loft(center, rings, colors + [colors[-1]], axis, segments >= 20)

    def check_contacts(self, dimensions):
        """Each half-metre cell must support all four corners of a quarter case.

        Every larger footprint (including rotated footprints) lands on a subset
        of these points. Check both the seating surface and the foot sole.
        """
        w, d, h = dimensions
        tree = BVHTree.FromPolygons(self.vertices, self.faces)
        for i in range(round(w * 2)):
            for j in range(round(d * 2)):
                for sx in (-1, 1):
                    for sy in (-1, 1):
                        x = (i + 0.5) * 0.5 - w / 2 + sx * (0.25 - 0.066)
                        y = (j + 0.5) * 0.5 - d / 2 + sy * (0.25 - 0.066)
                        # The paired interior rails bear on the inner side of the shoe.
                        if abs(x) < w / 2 - 0.1:
                            x -= sx * 0.027
                        top, _, _, _ = tree.ray_cast((x, y, h + 0.02), (0, 0, -1))
                        assert top is not None and abs(top.z - h) < 0.00001, (x, y, top)
        for sx in (-1, 1):
            for sy in (-1, 1):
                for dx in (-0.027, 0, 0.027):
                    x = sx * (w / 2 - 0.066) + dx
                    y = sy * (d / 2 - 0.066)
                    sole, _, _, _ = tree.ray_cast((x, y, -0.02), (0, 0, 1))
                    assert sole is not None and abs(sole.z) < 0.00001, (x, y, sole)

    def patina(self, mesh, colors):
        """Bake contact shadows and a thin scuffed edge into the existing corner colours."""
        tree = BVHTree.FromPolygons(self.vertices, self.faces)
        # Fixed cosine-weighted hemisphere, rotated into each face's tangent frame.
        rays = []
        for i in range(20):
            r = ((i + 0.5) / 20) ** 0.5
            a = i * pi * (3 - 5**0.5)
            rays.append(Vector((r * cos(a), r * sin(a), (1 - r * r) ** 0.5)))
        palette = {
            code: Vector(tuple(n / 255 for n in bytes.fromhex(code.rgb)))
            for code in set(self.paint) | {WHITE}
        }
        # glTF writes TEXCOORD_0 as (channel + scuff fraction, 1 - occlusion shade).
        dye = mesh.uv_layers.new(name="Freight finish")
        reach = 0.123
        for face, code in zip(mesh.polygons, self.paint, strict=True):
            n = face.normal
            rotate = Vector((0, 0, 1)).rotation_difference(n)
            directions = [rotate @ ray for ray in rays]
            # Exposed diagonals are the machined bevels on the powder coating.
            bevel = 0.62 < max(abs(component) for component in n) < 0.82 and not face.use_smooth
            self.shades.append([])
            for corner, v in zip(face.loop_indices, face.vertices, strict=True):
                position = self.vertices[v]
                sample = position.lerp(face.center, 0.009) + n * 0.00065
                shadow = 0
                for direction in directions:
                    distance = tree.ray_cast(sample, direction, reach)[3]
                    if distance is not None:
                        shadow += 1 - distance / reach
                shade = max(0.36, 1 - 1.37 * (shadow / len(rays)) ** 0.77)
                self.shades[-1].append(shade)
                pigment = palette[code]
                wear = 0.0
                if bevel and code.rgb not in (INK.rgb, RUBBER.rgb):
                    wear = 0.12 + 0.065 * sin(position.dot(Vector((43, 77, 31))))
                    pigment = pigment.lerp(palette[WHITE], wear)
                dye.data[corner].uv = (code.channel + wear, shade)
                colors.data[corner].color_srgb = (*(pigment * shade), 1)

    def export(self, name, finish, dimensions, far):
        self.check_contacts(dimensions)
        self.build(name, finish, DEST, dimensions)
        far.keep_seen(self)
        far.build(name, finish, DEST_FAR)

    def build(self, name, finish, folder, dimensions=None):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.vertices, [], self.faces)
        assert not mesh.validate()
        for i in self.smooth:
            mesh.polygons[i].use_smooth = True
        colors = mesh.color_attributes.new(name="Finish", type="BYTE_COLOR", domain="CORNER")
        self.patina(mesh, colors)
        mesh.materials.append(finish)
        obj = bpy.data.objects.new("GEO-" + name, mesh)
        bpy.context.collection.objects.link(obj)
        bpy.context.view_layer.update()
        if dimensions:
            assert (obj.dimensions - Vector(dimensions)).length < 0.00001, (name, obj.dimensions)
            assert abs(min(p.co.z for p in mesh.vertices)) < 0.00001
        obj.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=str(folder / (name + ".glb")),
            use_selection=True,
            export_format="GLB",
            export_animations=False,
        )
        obj.select_set(False)


class Far(Fabrication):
    """The same case from plain boxes and eight-sided tanks."""

    def plate(self, color, center, size, cut=0, bevel=0, axis=UP):
        super().plate(color, center, size, 0, 0, axis)

    def lathe(self, center, sections, axis=UP, segments=24):
        if segments < 20:
            return
        if len(sections) > 4:  # the vessel itself; its hoops keep their form
            sections = [sections[0], sections[3], (*sections[8][:2], sections[6][2]), sections[-1]]
        super().lathe(center, sections, axis, 10)

    def keep_seen(self, near):
        """Leave the faces that show most to a camera above, up to FAR triangles."""
        tree = BVHTree.FromPolygons(self.vertices, self.faces)
        seen = [0] * len(self.faces)
        size = max((v.length for v in self.vertices)) + 0.1
        steps = 90
        for turn in range(9):
            tilt = 0 if turn == 8 else 0.75
            look = Matrix.Rotation(turn * tau / 8, 3, "Z") @ Matrix.Rotation(tilt, 3, "X")
            for i in range(steps):
                for j in range(steps):
                    at = Vector(((i + 0.5) / steps * 2 - 1, (j + 0.5) / steps * 2 - 1, 2)) * size
                    face = tree.ray_cast(look @ at, look @ Vector((0, 0, -1)))[2]
                    if face is not None:
                        seen[face] += 1
        left, keep = FAR, []
        for i in sorted(range(len(seen)), key=lambda i: -seen[i]):
            cost = len(self.faces[i]) - 2
            if seen[i] and cost <= left:
                left -= cost
                keep.append(i)
        keep.sort()
        smooth = set(self.smooth)
        self.smooth = [n for n, i in enumerate(keep) if i in smooth]
        self.faces, self.paint = ([list_[i] for i in keep] for list_ in (self.faces, self.paint))
        used = sorted({v for face in self.faces for v in face})
        at = {v: n for n, v in enumerate(used)}
        self.vertices = [self.vertices[v] for v in used]
        self.faces = [tuple(at[v] for v in face) for face in self.faces]
        self.near = near

    def patina(self, mesh, colors):
        """One shade for each face: the mean of what the near case shows there. Spots under another
        part do not count, or a door behind its fittings would turn dark. Corners blend in linear
        light, so the mean is taken there too."""
        near = self.near
        tree = BVHTree.FromPolygons(near.vertices, near.faces)
        dye = mesh.uv_layers.new(name="Freight finish")
        steps = 12
        for face, code in zip(mesh.polygons, self.paint, strict=True):
            a, *rest = (self.vertices[v] for v in face.vertices)
            shades = []
            weights = []
            for b, c in zip(rest, rest[1:]):
                area = (b - a).cross(c - a).length
                for i in range(steps):
                    for j in range(steps - i):
                        u, v = (i + 1 / 3) / steps, (j + 1 / 3) / steps
                        at = a + (b - a) * u + (c - a) * v
                        hit, _, seen, _ = tree.ray_cast(at + face.normal * 0.06, -face.normal, 0.09)
                        if hit is None or near.paint[seen] != code:
                            continue
                        parts = poly_3d_calc([near.vertices[k] for k in near.faces[seen]], hit)
                        corners = zip(parts, near.shades[seen], strict=True)
                        shades.append(sum(p * q**2.2 for p, q in corners))
                        weights.append(area)
            if shades:
                light = sum(p * q for p, q in zip(shades, weights, strict=True)) / sum(weights)
                shade = max(light, 0) ** (1 / 2.2)
            else:
                shade = 0.7
            pigment = Vector(tuple(n / 255 for n in bytes.fromhex(code.rgb)))
            for corner in face.loop_indices:
                dye.data[corner].uv = (code.channel, shade)
                colors.data[corner].color_srgb = (*(pigment * shade), 1)


def cradle(m, w, d, h, paint):
    p = m.plate
    for x in (w / 2 - 0.066, 0.066 - w / 2):
        for y in (d / 2 - 0.066, 0.066 - d / 2):
            p(RUBBER, (x, y, h / 2), (0.091, 0.091, h - 0.09), 0.016, 0.005)
            p(paint, (x, y, h / 2), (0.103, 0.103, h - 0.235), 0.024, 0.009)
            for z in (0.058, h - 0.069):
                p(GRAPHITE, (x, y, z), (0.132, 0.132, 0.116), 0.024, 0.009)
                p(Finish(INK.rgb, TRIM), (x, y, z), (0.13, 0.13, 0.046), 0.012)
            p(Finish(SILVER.rgb), (x, y, h - 0.014), (0.093, 0.093, 0.021), 0.018, 0.004)
            p(Finish(INK.rgb), (x, y, h - 0.009), (0.049, 0.049, 0.018), 0.012)
    # Repeated landing rails support the feet of smaller cases anywhere on the 0.5 m pitch.
    for i in range(1, round(w * 2)):
        for side in (-1, 1):
            x = i * 0.5 - w / 2 + side * 0.093
            p(GRAPHITE, (x, 0, h - 0.025), (0.052, d - 0.154, 0.044), 0, 0.006)
            p(SILVER, (x, 0, h - 0.007), (0.034, d - 0.186, 0.014))
    for i, span in enumerate((w, d, w, d)):
        m.turn = Matrix.Rotation(i * pi / 2, 3, "Z")
        y = -(d if i % 2 == 0 else w) / 2
        for z in (0.062, h - 0.062):
            p(GRAPHITE, (0, y + 0.061, z), (span - 0.157, 0.074, 0.082), 0.01, 0.008)
            p(INK, (0, y + 0.024, z), (span - 0.25, 0.012, 0.026))
        p(
            Finish(ALLOY.rgb, STRIPE),
            (0, y + 0.052, h - 0.024),
            (span - 0.246, 0.072, 0.048),
            0.012,
            0.006,
        )
        for j in range(round(span * 2)):
            x = (j + 0.5) * 0.5 - span / 2
            p(GOLD, (x, y + 0.016, h - 0.064), (0.102, 0.017, 0.035))
            p(RUBBER, (x, y + 0.019, 0.06), (0.156, 0.023, 0.063))
            p(INK, (x, y + 0.007, 0.057), (0.113, 0.01, 0.033))
    m.turn = UP


def bulkhead(m, x, y, z, sign, end):
    """Two full-height doors with inboard dogging rods and outboard hinge blocks."""
    p = m.plate
    p(GRAPHITE, (x, y + 0.035, z), (0.719, 1.137, 0.035), 0.085, 0.008, FRONT)
    p(Finish("cb4916", ACCENT), (x, y + 0.023, z), (0.661, 1.071, 0.026), 0.065, 0.005, FRONT)
    if end:
        # The closed ends get a pair of angled steel stays in place of doors.
        for s in (-1, 1):
            p(
                RUBBER,
                (x, y + 0.013, z + s * 0.245),
                (0.087, 0.018, 0.727),
                axis=Matrix.Rotation(sign * s * 0.94, 3, "Y"),
            )
            p(
                ALLOY,
                (x, y + 0.008, z + s * 0.245),
                (0.041, 0.009, 0.715),
                axis=Matrix.Rotation(sign * s * 0.94, 3, "Y"),
            )
        p(INK, (x - sign * 0.27, y + 0.011, z), (0.067, 0.019, 1.16), 0.009)
        return
    u = x - sign * 0.187
    p(RUBBER, (u, y + 0.018, z), (0.137, 1.178, 0.025), 0.032, 0.006, FRONT)
    p(SILVER, (u, y + 0.011, z), (0.051, 1.115, 0.015), 0.01, 0.003, FRONT)
    for s in (-1, 1):
        p(GRAPHITE, (u, y + 0.009, z + s * 0.441), (0.166, 0.099, 0.015), 0.021, 0.004, FRONT)
        p(
            RUBBER,
            (x + sign * 0.37, y + 0.027, z + s * 0.407),
            (0.123, 0.154, 0.044),
            0.022,
            0.007,
            FRONT,
        )
        p(ALLOY, (x + sign * 0.385, y + 0.011, z + s * 0.407), (0.098, 0.09, 0.018), 0.018, 0, FRONT)
    p(INK, (x + sign * 0.061, y + 0.014, z), (0.244, 0.34, 0.019), 0.044, 0.004, FRONT)
    p(GOLD, (x - sign * 0.038, y + 0.009, z), (0.347, 0.068, 0.015), 0.022, 0.004, FRONT)
    p(ICE, (x + sign * 0.061, y + 0.006, z + 0.103), (0.109, 0.007, 0.033))
    for n in range(4):
        p(
            Finish(INK.rgb),
            (x + sign * (n * 0.08 - 0.026), y + 0.009, z - 0.371),
            (0.051, 0.008, 0.181),
            axis=Matrix.Rotation(sign * 0.49, 3, "Y"),
        )
    p(WHITE, (x + sign * 0.078, y + 0.009, z + 0.372), (0.251, 0.009, 0.068))


def locker(m, y, z, end):
    """Tall front with an offset grip and a bank of cooling slots at the shoulder."""
    p = m.plate
    if end:
        for i in (-1, 0, 1):
            p(ALLOY, (0.194 * i, y + 0.03, z), (0.14, 1.023, 0.031), 0.053, 0.007, FRONT)
            p(RUBBER, (0.194 * i, y + 0.018, z), (0.062, 0.929, 0.019), 0.028, 0.004, FRONT)
        for s in (-1, 1):
            p(GOLD, (0, y + 0.013, z + s * 0.423), (0.557, 0.021, 0.053), 0.008)
        return
    p(RUBBER, (0.121, y + 0.029, z), (0.408, 1.163, 0.037), 0.055, 0.007, FRONT)
    p(Finish(ALLOY.rgb, SECONDARY), (0.121, y + 0.016, z), (0.348, 1.079, 0.018), 0.038, 0.004, FRONT)
    p(INK, (0.099, y + 0.009, z), (0.192, 0.653, 0.011), 0.046, 0, FRONT)
    p(GOLD, (0.099, y + 0.006, z), (0.054, 0.009, 0.454))
    for i in range(4):
        p(RUBBER, (0.121, y + 0.009, z + 0.372 + 0.038 * i), (0.255, 0.009, 0.02))
    p(ICE, (0.121, y + 0.006, z - 0.412), (0.197, 0.008, 0.046))
    p(RUBBER, (-0.231, y + 0.027, z), (0.076, 1.198, 0.023), 0.014, 0.004, FRONT)
    for s in (-1, 1):
        p(GRAPHITE, (-0.279, y + 0.017, z + s * 0.339), (0.211, 0.107, 0.027), 0.023, 0.005, FRONT)
        p(GOLD, (-0.231, y + 0.006, z + s * 0.339), (0.073, 0.009, 0.073))


def drawers(m, y, z, end):
    """Low double tray with recessed pull handles and a side carry grip."""
    p = m.plate
    if end:
        p(RUBBER, (0, y + 0.027, z), (0.621, 0.167, 0.033), 0.049, 0.007, FRONT)
        p(ALLOY, (0, y + 0.014, z), (0.473, 0.061, 0.024), 0.019, 0.006, FRONT)
        for s in (-1, 1):
            p(GOLD, (s * 0.219, y + 0.01, z), (0.049, 0.016, 0.091))
        return
    for s in (-1, 1):
        level = z + s * 0.058
        p(GRAPHITE, (0, y + 0.031, level), (0.683, 0.106, 0.037), 0.022, 0.008, FRONT)
        p(INK, (0, y + 0.017, level), (0.421, 0.065, 0.017), 0.016, 0.004, FRONT)
        p(SILVER, (0, y + 0.009, level + 0.008), (0.306, 0.011, 0.033))
        p(ICE if s == 1 else GOLD, (-0.269, y + 0.012, level), (0.061, 0.009, 0.035))


def corner_armor(m, w, d, h):
    p = m.plate
    for x in (w / 2 - 0.066, 0.066 - w / 2):
        for y in (d / 2 - 0.066, 0.066 - d / 2):
            for z in (0.179, h - 0.179):
                p(RUBBER, (x, y, z), (0.122, 0.122, 0.181), 0.022)
                p(ALLOY, (x, y, z), (0.124, 0.124, 0.107), 0.018, 0.01)
    for i, span in enumerate((w, d, w, d)):
        m.turn = Matrix.Rotation(i * pi / 2, 3, "Z")
        y = -(d if i % 2 == 0 else w) / 2
        for sign in (-1, 1):
            for z in (0.179, h - 0.179):
                x = sign * (span / 2 - 0.066)
                p(INK, (x, y + 0.008, z), (0.071, 0.068, 0.012), 0.014, 0, FRONT)
                p(GOLD, (x, y + 0.004, z), (0.037, 0.007, 0.033))
            x = sign * (span / 2 - 0.067)
            p(GRAPHITE, (x, y + 0.021, h / 2), (0.059, h - 0.568, 0.022), 0.016, 0, FRONT)
            p(INK, (x, y + 0.012, h / 2), (0.028, 0.013, h - 0.631))
    m.turn = UP


def cases(m, style, w, d, h, paint):
    p = m.plate
    p(RUBBER, (0, 0, h / 2), (w - 0.13, d - 0.13, h - 0.14), 0.035, 0.016)
    if style in ("crate-small", "crate-tall", "crate-medium"):
        corner_armor(m, w, d, h)
    # Lid tooling differs for hinged cases, tubular cargo and double-door lockers.
    nx = {"crate-long": 4, "crate-medium": 2, "crate-large": 2}.get(style, 1)
    ny = 2 if style in ("crate-large", "crate-flat") else 1
    for j in range(ny):
        for i in range(nx):
            x, y = w * ((i + 0.5) / nx - 0.5), d * ((j + 0.5) / ny - 0.5)
            a, b = w / nx - 0.194, d / ny - 0.21
            p(paint, (x, y, h - 0.071), (a, b, 0.061), 0.056, 0.012)
            p(INK, (x, y, h - 0.04), (a * 0.66, b * 0.53, 0.019), 0.035, 0.004)
            p(
                Finish(GRAPHITE.rgb, SECONDARY),
                (x, y, h - 0.03),
                (a * 0.57, b * 0.43, 0.016),
                0.028,
                0.004,
            )
            if style == "crate-large":
                for side in (-1, 1):
                    for n in range(-1, 2):
                        p(
                            GOLD,
                            (x + side * 0.169, y + n * 0.071, h - 0.02),
                            (0.08, 0.036, 0.009),
                            axis=Matrix.Rotation(side * 0.49, 3, "Z"),
                        )
                continue
            if style == "crate-tall":
                for side in (-1, 1):
                    p(GOLD, (x + side * 0.178, y, h - 0.02), (0.052, 0.248, 0.008))
                    p(ALLOY, (x + side * 0.308, y, h - 0.041), (0.085, 0.557, 0.017), 0.032, 0.004)
                continue
            for k in (-1, 0, 1):
                p(
                    ICE if k == 0 else Finish(SILVER.rgb),
                    (x + a * 0.211 * k, y, h - 0.021),
                    (0.026, b * 0.25, 0.008),
                )
            if a > 0.5 and b > 0.5:
                for side in (-1, 1):
                    p(WHITE, (x, y + side * 0.372 * b, h - 0.041), (a * 0.47, 0.038, 0.007))
                    p(GOLD, (x + 0.289 * a, y + side * 0.372 * b, h - 0.041), (0.036, 0.038, 0.007))
    for i, span in enumerate((w, d, w, d)):
        m.turn = Matrix.Rotation(i * pi / 2, 3, "Z")
        y = -(d if i % 2 == 0 else w) / 2
        bays = 2 if span == 2 else 1
        if bays > 1:
            p(ALLOY, (0, y + 0.047, h / 2), (0.071, 0.064, h - 0.162), 0.014, 0.008)
        for j in range(bays):
            x = (j + 0.5 - bays / 2) * (span - 0.148) / bays
            z = h / 2
            a, b = (span - 0.148) / bays - 0.097, h - 0.248
            p(paint, (x, y + 0.056, z), (a, b, 0.055), 0.062, 0.012, FRONT)
            if style == "crate-large":
                bulkhead(m, x, y, z, 1 if x > 0 else -1, i % 2)
                continue
            if style == "crate-tall":
                locker(m, y, z, i % 2)
                continue
            if style == "crate-flat":
                drawers(m, y, z, i % 2)
                continue
            p(GRAPHITE, (x, y + 0.03, z), (a * 0.76, b * 0.61, 0.022), 0.046, 0.005, FRONT)
            p(
                Finish(INK.rgb, SECONDARY),
                (x, y + 0.019, z),
                (a * 0.66, b * 0.51, 0.012),
                0.03,
                0.003,
                FRONT,
            )
            if i % 2 or style == "crate-long":
                for n in (-1, 0, 1):
                    p(
                        ALLOY,
                        (x, y + 0.013, z + b * 0.129 * n),
                        (a * 0.51, 0.018, 0.017),
                        0.005,
                        0,
                        FRONT,
                    )
            else:
                p(
                    Finish(ALLOY.rgb, METAL),
                    (x, y + 0.014, z + b * 0.116),
                    (a * 0.45, 0.029, 0.02),
                    0.006,
                    0.004,
                    FRONT,
                )
                p(ICE, (x - a * 0.085, y + 0.012, z - b * 0.12), (a * 0.21, 0.022, 0.009))
                p(WHITE, (x + a * 0.16, y + 0.012, z - b * 0.12), (a * 0.072, 0.022, 0.009))
            if span >= 1 and i % 2 == 0 and h >= 1:
                # Recessed, striped pull tab beneath the handhold.
                for n in range(-2, 3):
                    p(
                        GOLD if n % 2 == 0 else Finish(ALLOY.rgb),
                        (x + 0.056 * n, y + 0.011, z),
                        (0.036, 0.008, 0.069),
                        axis=Matrix.Rotation(0.54, 3, "Y"),
                    )
            if span >= 1:
                for sign in (-1, 1):
                    u = x + sign * (a / 2 - 0.019)
                    p(RUBBER, (u, y + 0.032, z), (0.071, b + 0.048, 0.045), 0.016, 0.007, FRONT)
                    p(
                        SILVER,
                        (u, y + 0.019, z + b * 0.3),
                        (0.084, 0.096, 0.031),
                        0.014,
                        0.005,
                        FRONT,
                    )
                    p(GOLD, (u, y + 0.008, z + b * 0.3), (0.057, 0.013, 0.041))
            if h > 0.5:
                for n in (-1, 0, 1):
                    p(
                        WHITE,
                        (x - a * 0.216 + 0.04 * n, y + 0.027, z - b * 0.387),
                        (0.023, 0.005, 0.054),
                        axis=Matrix.Rotation(0.36, 3, "Y"),
                    )
    m.turn = UP


def vessel(m, center, radius, length, paint, axis=UP):
    r, half_length = radius, length / 2
    m.lathe(
        center,
        [
            (0.41 * r, -half_length, GRAPHITE),
            (0.74 * r, -half_length * 0.94, ALLOY),
            (0.94 * r, -half_length * 0.8, SILVER),
            (r, -half_length * 0.66, WHITE),
            (r, -half_length * 0.53, paint),
            (r, -half_length * 0.45, WHITE),
            (r, half_length * 0.45, paint),
            (r, half_length * 0.53, WHITE),
            (r, half_length * 0.66, paint),
            (0.94 * r, half_length * 0.8, WHITE),
            (0.74 * r, half_length * 0.94, SILVER),
            (0.41 * r, half_length, ALLOY),
        ],
        axis,
    )
    for sign in (-1, 1):
        z = sign * half_length * 0.59
        m.lathe(
            center,
            [
                (r * 0.99, z - 0.033, INK),
                (r + 0.015, z - 0.024, RUBBER),
                (r + 0.015, z + 0.024, GRAPHITE),
                (r * 0.99, z + 0.033, SILVER),
            ],
            axis,
        )
    m.lathe(
        center,
        [
            (0.39 * r, half_length - 0.01, GRAPHITE),
            (0.39 * r, half_length + 0.011, RUBBER),
            (0.28 * r, half_length + 0.017, ALLOY),
            (0.28 * r, half_length + 0.039, GOLD),
            (0.17 * r, half_length + 0.044, INK),
        ],
        axis,
        12,
    )


def tanks(m, style, w, d, h, paint):
    p = m.plate
    if style == "tank-medium":
        vessel(m, (0, 0, 0.5), 0.395, 1.79, paint, END)
        for x in (-0.53, 0.53):
            p(GRAPHITE, (x, 0, 0.072), (0.093, 0.93, 0.106), 0.016, 0.008)
            for y in (-0.444, 0.444):
                p(ALLOY, (x, y, 0.5), (0.061, 0.083, 0.85), 0.009, 0.005)
    else:
        count = 2 if style in ("tank-half", "tank-large") else 1
        for i in range(count):
            x = (i + 0.5 - count / 2) * w / count
            radius = 0.181 if d == 0.5 else 0.4
            center, length = h / 2 - 0.021, h - 0.191
            for y in (-0.5, 0.5) if d == 2 else (0,):
                vessel(m, (x, y, center), radius, length, paint)
            p(GRAPHITE, (x, 0, 0.059), (radius * 1.44, d - 0.075, 0.076), 0.022, 0.006)
            for sign in (-1, 1):
                z = center + sign * 0.295 * length
                p(ALLOY, (x, 0, z), (0.073, d - 0.072, 0.051), 0.011, 0.005)
    for i in range(4):
        m.turn = Matrix.Rotation(i * pi / 2, 3, "Z")
        span, depth = (w, d) if i % 2 == 0 else (d, w)
        y = -depth / 2
        for z in (h * 0.26, h * 0.74):
            p(GRAPHITE, (0, y + 0.059, z), (span - 0.115, 0.041, 0.055), 0.008, 0.004)
        if span < 1:
            continue
        for j in range(round(span)):
            x = j + 0.5 - span / 2 + 0.178
            p(Finish(INK.rgb), (x, y + 0.049, h / 2), (0.131, h * 0.61, 0.061), 0.024, 0.009, FRONT)
            p(Finish(ALLOY.rgb), (x, y + 0.021, h / 2), (0.089, h * 0.52, 0.024), 0.016, 0.005, FRONT)
            p(Finish(RUBBER.rgb), (x, y + 0.011, h * 0.462), (0.058, 0.009, h * 0.321))
            for k in range(6):
                color = RED if k == 5 else ICE if k < 4 else Finish(GRAPHITE.rgb)
                p(color, (x, y + 0.007, h * (0.342 + 0.047 * k)), (0.044, 0.008, h * 0.031))
            m.lathe(
                (x, y + 0.034, h * 0.663),
                [
                    (0.044, -0.011, Finish(INK.rgb)),
                    (0.044, 0.023, Finish(INK.rgb)),
                    (0.035, 0.031, GOLD),
                ],
                FRONT,
                12,
            )
    m.turn = UP


def paint_mask(scene, obj, path):
    """Bake gear-paint.ts response bytes using the same projection and lights as the factory icon."""
    mesh = obj.data
    uv = mesh.uv_layers.active.data
    pigment = mesh.color_attributes.active_color
    assert pigment.domain == "CORNER"
    # Trace the visible surface. An integer channel cannot survive colour management
    # or interpolation at a boundary between parts, so keep it out of the render.
    tree = BVHTree.FromPolygons([v.co for v in mesh.vertices], [f.vertices[:] for f in mesh.polygons])
    camera = scene.camera
    view = camera.rotation_euler.to_matrix()
    size = scene.render.resolution_x
    pitch = camera.data.ortho_scale / size
    direction = view @ Vector((0, 0, -1))

    def channel(x, y):
        offset = view @ Vector(((x - size / 2) * pitch, (size / 2 - y) * pitch, 0))
        face = tree.ray_cast(camera.location - obj.location + offset, direction)[2]
        if face is None:
            return None
        return int(uv[mesh.polygons[face].loop_start].uv.x)

    def sample(x, y):
        # Protect narrow labels even when they cover only part of a pixel.
        hits = [
            channel(x + u, y + v)
            for u, v in ((0.5, 0.5), (0.25, 0.25), (0.75, 0.25), (0.25, 0.75), (0.75, 0.75))
        ]
        if PROTECTED in hits:
            return PROTECTED
        return next((hit for hit in hits if hit is not None), PROTECTED)

    def response(white, temporary):
        for i, corner in enumerate(uv):
            u, shade = corner.uv
            if int(u) == PROTECTED:
                continue
            wear = u - int(u)
            pigment.data[i].color_srgb = (
                *(shade * (white * (1 - wear) + wear * n / 255) for n in bytes.fromhex(WHITE.rgb)),
                1,
            )
        mesh.update()
        scene.render.filepath = str(temporary)
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(str(temporary), check_existing=False)
        image.colorspace_settings.name = "Non-Color"
        pixels = image.pixels[:]
        bpy.data.images.remove(image)
        return [
            round(255 * (0.2126 * r + 0.7152 * g + 0.0722 * b))
            for r, g, b in zip(pixels[::4], pixels[1::4], pixels[2::4], strict=True)
        ]

    with TemporaryDirectory() as directory:
        black, white = (response(level, Path(directory) / "light.png") for level in (0, 1))
    # Write raw opaque RGBA, without a transfer function or premultiplication.
    raw = bytearray()
    for y in range(size):
        raw.append(0)
        for x in range(size):
            i = (size - 1 - y) * size + x
            role = sample(x, y)
            raw.extend((role, black[i], max(0, white[i] - black[i]), 255) if role else (0, 0, 0, 255))

    def chunk(tag, data):
        return pack(">I", len(data)) + tag + data + pack(">I", zlib.crc32(tag + data))

    path.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


def thumbnails():
    """Light the exported geometry in an orthographic studio for the cargo selector."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = False
    scene.render.resolution_x = scene.render.resolution_y = 128
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.film_transparent = True
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.world = bpy.data.worlds.new("Studio")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = (0.28, 0.31, 0.59, 1)
    for location, energy, color in [
        ((-2, -3, 5), 735, (1, 0.93, 0.85)),
        ((4, 2, 2), 510, (0.42, 0.56, 1)),
        ((0, 2, 4), 415, (0.8, 0.85, 1)),
    ]:
        bpy.ops.object.light_add(type="AREA", location=location)
        light = bpy.context.object
        light.data.energy = energy
        light.data.color = color
        light.data.size = 4
        light.rotation_euler = (-light.location).to_track_quat("-Z", "Y").to_euler()
    bpy.ops.object.camera_add(location=(5, -8, 6))
    camera = scene.camera = bpy.context.object
    camera.rotation_euler = (-camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.type = "ORTHO"
    project = camera.rotation_euler.to_matrix().transposed()
    for style, (_, _, height, _) in DESIGNS.items():
        source = DEST / f"cargo-{style}.glb"
        bpy.ops.import_scene.gltf(filepath=str(source))
        (obj,) = bpy.context.selected_objects
        obj.location.z = -height / 2
        corners = [project @ (Vector(p) + obj.location) for p in obj.bound_box]
        camera.data.ortho_scale = 2.07 * max(max(abs(p.x), abs(p.y)) for p in corners)
        if "--thumbnails" in sys.argv:
            scene.render.filepath = str(source.with_suffix(".png"))
            bpy.ops.render.render(write_still=True)
            # Omit EXIF and wall-clock render timings for reproducible runtime assets.
            output = source.with_suffix(".png")
            data = output.read_bytes()
            offset = 8
            clean = bytearray(data[:offset])
            while offset < len(data):
                end = offset + 12 + int.from_bytes(data[offset : offset + 4], "big")
                if data[offset + 4 : offset + 8] not in (b"eXIf", b"tEXt"):
                    clean.extend(data[offset:end])
                offset = end
            output.write_bytes(clean)
        if "--masks" in sys.argv:
            paint_mask(scene, obj, source.with_suffix(".mask.png"))
        bpy.data.objects.remove(obj, do_unlink=True)


def main():
    DEST.mkdir(parents=True, exist_ok=True)
    DEST_FAR.mkdir(exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    finish = bpy.data.materials.new("Freight powder coat")
    finish.use_nodes = True
    finish.use_backface_culling = True
    tree = finish.node_tree
    shader = tree.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 0.41
    shader.inputs["Metallic"].default_value = 0.24
    pigment = tree.nodes.new("ShaderNodeVertexColor")
    pigment.layer_name = "Finish"
    tree.links.new(pigment.outputs["Color"], shader.inputs["Base Color"])
    for style, (w, d, h, paint) in DESIGNS.items():
        both = Fabrication(), Far()
        for m in both:
            cradle(m, w, d, h, Finish(paint, PRIMARY))
            build = tanks if style.startswith("tank-") else cases
            build(m, style, w, d, h, Finish(paint, ACCENT))
        both[0].export("cargo-" + style, finish, (w, d, h), both[1])


if __name__ == "__main__":
    main()
    if "--thumbnails" in sys.argv or "--masks" in sys.argv:
        thumbnails()
