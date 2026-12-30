"""The freight that stands on cargo decks: eight sizes of case, four tanks and the box for ship parts (#2797).

Rebuild with Blender 4.3.2 from the repository root:
blender -b --factory-startup --python-exit-code 1 -P scripts/art_library/freight.py
Append -- --thumbnails for the icons and their paint masks, and --only NAME[,NAME] for a few of them.

There are two families of case. `framed` ones have an eight-sided frame at both ends and a ribbed body
between them; `pressed` ones are folded steel with bright corner castings. A size always has the same
build, so a deck full of freight still takes one draw for each size.

The colours are those of the livery that the game gives a case (`packages/content/src/freight-look.ts`).
TEXCOORD_0 holds the role of a surface plus how worn it is, and its shade; on a print it holds the role
plus the place on the sheet of company marks and numbers (`packages/render/src/freight-print.ts`).

freight-far-r003 holds each one once more with at most FAR triangles, for the usual height of the camera
(#778): the same code without the small edges, and of its faces those that show most from above.
"""

import sys
import zlib
from math import cos, pi, sin, tau
from pathlib import Path
from struct import pack
from tempfile import TemporaryDirectory
from typing import NamedTuple

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.interpolate import poly_3d_calc

DEST = Path(__file__).resolve().parents[2] / "assets/runtime/ship-objects/freight-r003"
DEST_FAR = DEST.with_name("freight-far-r003")
FAR = 600

# What a surface is, as the game reads it (`freight-paint.ts`).
PLAIN, ENAMEL, SECOND = range(3)
# Prints: the company with its name or only its emblem, and what comes from a fixed place of the sheet.
# Each on enamel, on the second colour, or on a dark part that keeps its own colour.
NAME = {ENAMEL: 3, SECOND: 5, PLAIN: 7}
EMBLEM = {ENAMEL: 4, SECOND: 6, PLAIN: 8}
SHEET = {ENAMEL: 9, SECOND: 10, PLAIN: 11}


class Finish(NamedTuple):
    rgb: str
    role: int = PLAIN


INK, GRAPH, STEEL, WHITE, RED = map(Finish, ("0c1120", "2a3347", "9fadbd", "f4f6f8", "d4101f"))
YELLOW, CRIMSON, GREEN, SNOW = (Finish(c, ENAMEL) for c in ("ffb300", "d4101f", "0a9a46", "f4f6f8"))
PALE, WARM = Finish("f4f6f8", SECOND), Finish("d4101f", SECOND)
# Build; width, depth and height in metres; places inside; the colours without a livery.
KINDS = {
    "crate-quarter": ("framed", 0.5, 0.5, 0.5, 4, CRIMSON, PALE),
    "crate-half": ("pressed", 1, 0.5, 0.5, 8, GREEN, PALE),
    "crate-flat": ("pressed", 1, 1, 0.5, 16, SNOW, WARM),
    "crate-long": ("framed", 2, 0.5, 0.5, 16, YELLOW, PALE),
    "crate-small": ("framed", 1, 1, 1, 32, CRIMSON, PALE),
    "crate-tall": ("pressed", 1, 1, 1.5, 48, SNOW, WARM),
    "crate-medium": ("framed", 2, 1, 1, 64, YELLOW, PALE),
    "crate-large": ("pressed", 2, 2, 1.5, 192, GREEN, PALE),
    "part-box": ("framed", 2, 2, 1.5, 0, YELLOW, PALE),
    "tank-half": ("tank", 1, 0.5, 1, 0, YELLOW, PALE),
    "tank-small": ("tank", 1, 1, 1, 0, GREEN, PALE),
    "tank-medium": ("tank", 2, 1, 1, 0, SNOW, WARM),
    "tank-large": ("tank", 2, 2, 1.5, 0, YELLOW, PALE),
}
# The sheet is 8 rows high. The numbers stand in the fifth, half a row high; the signs in the sixth.
NUMBERS = (4, 8, 16, 32, 48, 64, 192)
DROP, GEAR = range(2)
UP = Matrix.Identity(3)
FRONT = Matrix.Rotation(pi / 2, 3, "X")
ALONG = Matrix(((0, 0, 1), (1, 0, 0), (0, 1, 0)))
EDGE = Vector((0.96, 0.98, 1))


def pigment_of(code):
    return Vector(tuple(c / 255 for c in bytes.fromhex(code.rgb)))


class Fabrication:
    """Loft closed profiles into one mesh, sharing a single vertex-painted PBR finish."""

    def __init__(self):
        self.vertices = []
        self.faces = []
        self.paint = []
        self.smooth = []
        self.shades = []
        self.turn = UP
        self.prints = {}  # Face: the corners of its picture on the print sheet, with the role.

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
            assert (obj.dimensions - Vector(dimensions)).length < 0.004, (name, obj.dimensions)
            assert abs(min(p.co.z for p in mesh.vertices)) < 0.00001, name
        obj.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=str(folder / (name + ".glb")),
            use_selection=True,
            export_format="GLB",
            export_animations=False,
        )
        obj.select_set(False)


def inset(points, by):
    """The same outline, every side moved in by `by`."""
    out = []
    n = len(points)
    for i in range(n):
        a, b, c = (Vector(points[(i + k) % n]) for k in (-1, 0, 1))
        u, v = (b - a).normalized(), (c - b).normalized()
        p, q = Vector((-u.y, u.x)), Vector((-v.y, v.x))
        out.append(tuple(b + (p + q) * (by / (1 + p.dot(q)))))
    return out


def oct(w, h, cut, low=None):
    """A rectangle around the origin with cut corners, `low` for the two at the bottom."""
    x, y, c, b = w / 2, h / 2, cut, cut if low is None else low
    return [(-x + b, -y), (x - b, -y), (x, -y + b), (x, y - c), (x - c, y), (-x + c, y), (-x, y - c), (-x, -y + b)]


class Case(Fabrication):
    def __init__(self, places=0):
        super().__init__()
        self.places = places

    def quad(self, center, size, axis, code, face):
        """A picture on a flat side, seen upright by whoever stands before it. `face`: its place."""
        basis = self.turn @ axis
        at = self.turn @ Vector(center)
        (w, h), (role, u0, v0, u1, v1), first = size, face, len(self.vertices)
        for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            self.vertices.append(at + basis @ Vector((x * w / 2, y * h / 2, 0)))
        self.prints[len(self.faces)] = [(role + 0.05 + 0.9 * u, v) for u, v in ((u0, v1), (u1, v1), (u1, v0), (u0, v0))]
        self.faces.append((first, first + 1, first + 2, first + 3))
        self.paint.append(code)

    def company(self, center, height, code, axis=FRONT, name=True):
        """The mark of the company, with its name beside it (four times as wide as high) or alone."""
        role = (NAME if name else EMBLEM)[code.role]
        self.quad(center, (height * (4 if name else 1), height), axis, code, (role, 0, 0, 1, 1))

    def number(self, center, height, code, axis=FRONT):
        """How many places the case has."""
        i = NUMBERS.index(self.places)
        self.quad(center, (height * 2, height), axis, code, (SHEET[code.role], i / 8, 8 / 16, (i + 1) / 8, 9 / 16))

    def sign(self, center, height, code, which, axis=FRONT):
        self.quad(center, (height, height), axis, code, (SHEET[code.role], which / 8, 5 / 8, (which + 1) / 8, 6 / 8))

    def prism(self, color, center, points, h, bevel=0.01, axis=UP, calm=0.0):
        """`calm`: a second line inside the rim, so that shade stays at the edge of a broad face."""
        rings = []
        for by, z in ((bevel, -h / 2), (0, bevel - h / 2), (0, h / 2 - bevel), (bevel, h / 2)):
            rings.append([(*p, z) for p in (inset(points, by) if by else points)])
        if calm:
            rings.append([(*p, h / 2) for p in inset(points, bevel + calm)])
        self.loft(center, rings, [color] * (len(rings) + 1), axis)

    def ring(self, color, center, outer, inner, h, bevel, axis=UP):
        """A closed frame: both outlines have the same number of corners."""
        loops = [
            [(*p, z) for p in inset(line, by)] if by else [(*p, z) for p in line]
            for line, by, z in (
                (outer, bevel, -h / 2),
                (outer, 0, bevel - h / 2),
                (outer, 0, h / 2 - bevel),
                (outer, bevel, h / 2),
                (inner, -bevel, h / 2),
                (inner, 0, h / 2 - bevel),
                (inner, 0, bevel - h / 2),
                (inner, -bevel, -h / 2),
            )
        ]
        n, first = len(outer), len(self.vertices)
        anchor, basis = self.turn @ Vector(center), self.turn @ axis
        for loop in loops:
            self.vertices.extend(anchor + basis @ Vector(p) for p in loop)
        for i in range(len(loops)):
            k = (i + 1) % len(loops)
            for j in range(n):
                a, b = j, (j + 1) % n
                self.faces.append(tuple(first + n * r + c for r, c in ((i, a), (i, b), (k, b), (k, a))))
                self.paint.append(color)

    def check_contacts(self, dimensions):
        """Each foot of a case that stands on this one, on the half-metre pitch, touches it."""
        w, d, h = dimensions
        tree = BVHTree.FromPolygons(self.vertices, self.faces)
        for i in range(round(w * 2)):
            for j in range(round(d * 2)):
                for sx in (-1, 1):
                    for sy in (-1, 1):
                        x = (i + 0.5) * 0.5 - w / 2 + sx * 0.184
                        y = (j + 0.5) * 0.5 - d / 2 + sy * 0.184
                        tops = [
                            tree.ray_cast((x + a * 0.05, y + b * 0.05, h + 0.02), (0, 0, -1))[0]
                            for a in (-1, 0, 1)
                            for b in (-1, 0, 1)
                        ]
                        near = [t for t in tops if t is not None and h - t.z < 0.011]
                        assert len(near) >= 2, ("no support", x, y, [t and round(t.z, 3) for t in tops])

    def patina(self, mesh, colors):
        """Shade in the joints only; the narrow bevels are bright, the broad faces stay clean."""
        tree = BVHTree.FromPolygons(self.vertices, self.faces)
        rays = []
        for i in range(24):
            r = ((i + 0.5) / 24) ** 0.5
            rays.append(Matrix.Rotation(i * pi * (3 - 5**0.5), 3, "Z") @ Vector((r, 0, (1 - r * r) ** 0.5)))
        dye = mesh.uv_layers.new(name="Freight finish")
        reach = 0.09
        for i, (face, code) in enumerate(zip(mesh.polygons, self.paint, strict=True)):
            pigment = pigment_of(code)
            if i in self.prints:
                self.shades.append(None)
                continue
            n = face.normal
            turn = Vector((0, 0, 1)).rotation_difference(n)
            corners = [self.vertices[v] for v in face.vertices]
            long = max((a - b).length for a, b in zip(corners, corners[1:] + corners[:1]))
            bevel = 0.55 < max(abs(c) for c in n) < 0.9 and face.area / long < 0.03 and not face.use_smooth
            dark = max(pigment) < 0.4
            wear = (0.13 if dark else 0.42) if bevel else 0
            # Broad painted faces stay clean: what lies on them must not grey them.
            least = 0.9 if not dark and face.area / long > 0.1 else 0.5
            self.shades.append([])
            for corner, v in zip(face.loop_indices, face.vertices, strict=True):
                at = self.vertices[v].lerp(face.center, 0.02) + n * 0.0008
                shadow = 0
                for ray in rays:
                    distance = tree.ray_cast(at, turn @ ray, reach)[3]
                    if distance is not None:
                        shadow += 1 - distance / reach
                shade = max(least, 1 - 0.95 * (shadow / len(rays)) ** 0.9)
                self.shades[-1].append(shade)
                dye.data[corner].uv = (code.role + wear, shade)
                colors.data[corner].color_srgb = (*(pigment.lerp(EDGE, wear) * shade), 1)
        self.press(mesh, colors, dye, self)

    def body(self):
        """All but the prints, and which face each of them is."""
        faces = [i for i in range(len(self.faces)) if i not in self.prints]
        return BVHTree.FromPolygons(self.vertices, [self.faces[i] for i in faces]), faces

    def press(self, mesh, colors, dye, near):
        """The prints. On paint their colour only says how dark it is there, as on the side under them."""
        tree, faces = near.body()
        for i, places in self.prints.items():
            face, code = mesh.polygons[i], self.paint[i]
            hit, _, found, _ = tree.ray_cast(face.center + face.normal * 0.001, -face.normal, 0.03)
            assert hit is not None, "a print on nothing"
            corners = [near.vertices[k] for k in near.faces[faces[found]]]
            shade = sum(a * b for a, b in zip(poly_3d_calc(corners, hit), near.shades[faces[found]], strict=True))
            tint = Vector((shade,) * 3) if code.role else pigment_of(code) * shade
            for corner, (u, v) in zip(face.loop_indices, places, strict=True):
                dye.data[corner].uv = (u, 1 - v)
                colors.data[corner].color_srgb = (*tint, 1)

    def core(self, w, d, h, z=0.07, top=0.06):
        self.plate(INK, (0, 0, (z + h - top) / 2), (w - 0.136, d - 0.136, h - top - z))

    def sides(self, w, d):
        """Every side as the front: its number, its length, its plane (y grows inwards)."""
        for i, span in enumerate((w, d, w, d)):
            self.turn = Matrix.Rotation(i * pi / 2, 3, "Z")
            yield i, span, -(d if i % 2 == 0 else w) / 2
        self.turn = UP


class Far(Case):
    """The same case without the small edges."""

    def plate(self, color, center, size, cut=0, bevel=0, axis=UP):
        super().plate(color, center, size, 0, 0, axis)

    def prism(self, color, center, points, h, bevel=0.01, axis=UP, calm=0.0):
        self.loft(center, [[(*p, z) for p in points] for z in (-h / 2, h / 2)], [color] * 3, axis)

    def lathe(self, center, sections, axis=UP, segments=24):
        if len(sections) < 5:
            return
        super().lathe(center, [s for i, s in enumerate(sections) if i not in (1, 7)], axis, 12)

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
        for i in sorted(range(len(seen)), key=lambda i: (i not in self.prints, -seen[i])):
            cost = len(self.faces[i]) - 2
            if seen[i] and cost <= left:
                left -= cost
                keep.append(i)
        keep.sort()
        self.prints = {n: self.prints[i] for n, i in enumerate(keep) if i in self.prints}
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
        tree, faces = near.body()
        dye = mesh.uv_layers.new(name="Freight finish")
        steps = 12
        for i, (face, code) in enumerate(zip(mesh.polygons, self.paint, strict=True)):
            pigment = pigment_of(code)
            if i in self.prints:
                continue
            a, *rest = (self.vertices[v] for v in face.vertices)
            shades = []
            weights = []
            for b, c in zip(rest, rest[1:]):
                area = (b - a).cross(c - a).length
                for m in range(steps):
                    for n in range(steps - m):
                        u, v = (m + 1 / 3) / steps, (n + 1 / 3) / steps
                        at = a + (b - a) * u + (c - a) * v
                        hit, _, seen, _ = tree.ray_cast(at + face.normal * 0.06, -face.normal, 0.09)
                        if hit is None or near.paint[faces[seen]] != code:
                            continue
                        seen = faces[seen]
                        parts = poly_3d_calc([near.vertices[k] for k in near.faces[seen]], hit)
                        corners = zip(parts, near.shades[seen], strict=True)
                        shades.append(sum(p * q**2.2 for p, q in corners))
                        weights.append(area)
            if shades:
                light = sum(p * q for p, q in zip(shades, weights, strict=True)) / sum(weights)
                shade = max(light, 0) ** (1 / 2.2)
            else:
                shade = 0.7
            for corner in face.loop_indices:
                dye.data[corner].uv = (code.role, shade)
                colors.data[corner].color_srgb = (*(pigment * shade), 1)
        self.press(mesh, colors, dye, near)


def framed(m, w, d, h, paint, second):
    """Big frames at both ends and between the metres; between them a body with sloped shoulders."""
    p = m.plate
    m.core(w, d, h)
    low = h < 1
    metres = max(1, round(w))
    thick = 0.1 if low else 0.115
    cut = 0.075 if low else 0.1
    rim = 0.08 if low else 0.1
    slope = 0.05 if low else 0.085
    posts = [w / 2 - thick / 2, thick / 2 - w / 2] + [i - w / 2 for i in range(1, metres)]
    outer = [(a, b + h / 2) for a, b in oct(d, h, cut)]
    inner = [(a, b + h / 2) for a, b in oct(d - 2 * rim, h - 2 * rim, cut * 0.75, cut * 0.6)]
    for n, x in enumerate(posts):
        m.ring(paint, (x, 0, 0), outer, inner, thick if n < 2 else thick * 1.25, 0.014, ALONG)
        # Feet that fill the cut corners of the frames below.
        for s in (-1, 1):
            p(INK, (x, s * (d / 2 - cut * 0.7 - 0.09), 0.012), (thick * 0.7, 0.1, 0.024), 0, 0.004)
    ends = sorted(posts)
    foot = h - 0.13
    half = d / 2 - 0.03
    for n in range(metres):
        a, b = ends[n], ends[n + 1]
        x, long = (a + b) / 2, b - a - thick * (1.12 if metres > 1 else 1) + 0.012
        # The lid with its shoulders: low fields between rails, on which other cases stand.
        deck = h - (0.006 if low else 0.035)
        m.prism(paint, (x, 0, 0), [(-half, foot), (half, foot), (half, h - slope - 0.004), (half - slope, deck), (slope - half, deck), (-half, h - slope - 0.004)], long, 0.006, ALONG)
        fields = [0] if d < 2 else [-0.5, 0, 0.5]
        for v in fields:
            wide = 0.17 if low else 0.23
            p(INK, (x, v, h - (0.0065 if low else 0.022)), (long - (0.05 if low else 0), wide, 0.008 if low else 0.038), 0.02 if low else 0, 0 if low else 0.008)
            if n == 0 and v == 0 and m.places != 0 or n == 1 and v == 0 and m.places == 0:
                tall = min(wide - 0.05, (long - 0.08) / 4)
                if tall > 0.09:
                    m.company((x, v, h - 0.0008), tall, INK, UP)
                else:
                    m.company((x, v, h - 0.0008), wide - 0.05, INK, UP, name=False)
            else:
                p(second, (x, v, h - 0.0018), (long * 0.46, 0.045 if low else 0.07, 0.003), 0.012)
        if not low:
            for s in (-1, 1):
                p(paint, (x, s * (half - slope - 0.012), h - 0.02), (long, 0.05, 0.04), 0, 0.009)
    for i, span, y in m.sides(w, d):
        if i % 2 == 0:
            for n in range(metres):
                x, long = (ends[n] + ends[n + 1]) / 2, ends[n + 1] - ends[n] - thick * (1.12 if metres > 1 else 1) + 0.012
                # Upper shell, a ribbed waist, a bright skirt, a rail.
                band = 0.15 if low else 0.2 * h + 0.05
                x0 = x - long / 2
                p(paint, (x, y + 0.06, foot - band / 2 - 0.002), (long, band - 0.004, 0.06), 0, 0.008, FRONT)
                at = (x, y + 0.0285, foot - band / 2 - 0.004)
                tall = min(band - 0.05, (long - 0.08) / 4)
                last = metres > 1 and n == metres - 1 if i == 0 else metres > 1 and n == 0
                if last and m.places:
                    m.number(at, band - 0.03, paint)
                elif tall > 0.08:
                    m.company(at, tall, paint)
                else:
                    m.number(at, band - 0.04, paint)
                skirt = 0.115 if low else 0.2
                p(second, (x, y + 0.055, skirt + (0 if low else 0.05)), (long, 0.055 if low else 0.13, 0.03), 0, 0.007, FRONT)
                top, bottom = foot - band - 0.01, skirt + (0.04 if low else 0.125)
                if not low:
                    for k in range(5):
                        u = x0 + long * (k + 0.5) / 5
                        p(paint, (u, y + 0.062, (top + bottom) / 2), (long / 10, top - bottom, 0.026), 0, 0.008, FRONT)
                p(GRAPH, (x, y + 0.035, 0.062), (long, 0.066, 0.055), 0, 0.01, FRONT)
            continue
        # The door in the end frame: eight-sided, dark, with one bright plate.
        bays = max(1, round(d))
        ow, oh = span - 2 * rim - 0.03, h - 2 * rim - (0.065 if low else 0.03)
        z = h / 2
        for b in range(bays):
            size = ow / bays
            x = (b + 0.5 - bays / 2) * size
            c, s = cut * 0.7, 0.012
            if bays == 1:
                shape = oct(size, oh, c, c * 0.8)
            else:
                r, q = (s, c) if b else (c, s)
                a, g = (size - 0.012) / 2, oh / 2
                shape = [(-a + r, -g), (a - q, -g), (a, -g + q), (a, g - q), (a - q, g), (-a + r, g), (-a, g - r), (-a, -g + r)]
            m.prism(GRAPH, (x, y + 0.055, z), shape, 0.05, 0.012, FRONT, calm=0.03)
            m.prism(second if low else INK, (x, y + 0.028, z), oct(size * 0.56, oh * 0.74, 0.05), 0.024, 0.008, FRONT)
            if low:
                p(INK, (x, y + 0.014, z - oh * 0.14), (size * 0.34, 0.04, 0.014), 0.01, 0.004, FRONT)
                m.company((x, y + 0.0145, z + oh * 0.13), oh * 0.3, second, name=False)
                continue
            p(second, (x, y + 0.014, z + oh * 0.2), (size * 0.44, oh * 0.2, 0.014), 0.02, 0.004, FRONT)
            if m.places and metres == 1:
                m.number((x, y + 0.0055, z + oh * 0.2), oh * 0.17, second)
            elif m.places:
                m.company((x, y + 0.0055, z + oh * 0.2), oh * 0.18, second, name=False)
            else:
                m.sign((x, y + 0.0055, z + oh * 0.2), oh * 0.17, second, GEAR)
            p(paint, (x, y + 0.014, z - oh * 0.24), (size * 0.42, oh * 0.07, 0.014), 0.012, 0.004, FRONT)
            for side in (-1, 1):
                p(STEEL, (x + side * size * 0.36, y + 0.022, z), (0.04, oh * 0.42, 0.034), 0.01, 0.007, FRONT)


def pressed(m, w, d, h, paint, second):
    """Folded steel: deep even ribs on lid and sides, bright corner castings, barred doors at the ends."""
    p = m.plate
    m.core(w, d, h)
    low = h < 1
    c, tall = (0.115, 0.115) if low else (0.15, 0.13)
    for x in (w / 2 - c / 2, c / 2 - w / 2):
        for y in (d / 2 - c / 2, c / 2 - d / 2):
            # The castings end a little below what they carry, or their eyes would flicker.
            for z in (tall / 2, h - 0.003 - tall / 2):
                p(second, (x, y, z), (c, c, tall), 0.02, 0.013)
            p(INK, (x, y, h - 0.003), (c * 0.42, c * 0.42, 0.006), 0.018)
            p(paint, (x, y, h / 2), (c * 0.72, c * 0.72, h - 2 * tall + 0.01), 0.012, 0.01)
    rail = 0.085 if low else 0.1
    pitch = 0.25
    count = round(w / pitch)
    # The lid, a little under the castings, with one flat board across its ribs.
    if low and d < 1:
        p(paint, (0, 0, h - 0.024), (w - 0.21, d - 0.21, 0.04), 0.03, 0.012)
    else:
        for k in range(count):
            p(paint, ((k + 0.5) * pitch - w / 2, 0, h - 0.024), (0.15, d - 2 * rail + 0.02, 0.04), 0, 0.012)
    p(paint, (0, 0, h - 0.05), (w - 0.14, d - 0.14, 0.03))
    board = 0.3 if w > 1 else 0.17 if d == 1 else 0.13
    p(second, (0, 0, h - 0.016), (board * 4 + 0.03, board + 0.035, 0.026), 0.02, 0.006)
    m.company((0, 0, h - 0.0002), board, second, UP)
    for i, span, y in m.sides(w, d):
        p(paint, (0, y + rail / 2 + 0.006, h - 0.045), (span - 2 * c - 0.008, rail - 0.012, 0.09), 0, 0.013)
        p(GRAPH, (0, y + 0.05, 0.062), (span - 2 * c - 0.008, 0.07, 0.075), 0, 0.01)
        bottom, top = 0.112, h - 0.112
        z, up = (bottom + top) / 2, top - bottom
        inner = span - 2 * c
        if i % 2 == 0 or low:
            n = round((span - 0.25) / pitch) if not low else max(1, round(span / 0.5) * 2 - 1)
            for k in range(n):
                p(paint, ((k - (n - 1) / 2) * pitch, y + 0.041, z), (0.15, up, 0.052), 0, 0.016, FRONT)
            if low:
                name = i % 2 == 0
                a = 0.14 if name else 0.12
                p(second, (0, y + 0.012, z), (a * (4 if name else 2) + 0.03, a + 0.03, 0.016), 0.016, 0.005, FRONT)
                if name:
                    m.company((0, y + 0.0025, z), a, second)
                else:
                    m.number((0, y + 0.0025, z), a, second)
            else:
                # The company across the ribs, the number under it.
                both = span < 2
                a = min(0.3, (inner - 0.05) / 4) if both else 0.19
                x, u = (0, 0) if both else (-0.45, 0.45)
                p(second, (x, y + 0.012, z + up * 0.24), (a * 4 + 0.04, a + 0.045, 0.016), 0.02, 0.005, FRONT)
                m.company((x, y + 0.0025, z + up * 0.24), a, second)
                v = z - up * 0.12 if both else z + up * 0.24
                p(second, (u, y + 0.012, v), (0.44, a + 0.045, 0.016), 0.02, 0.005, FRONT)
                m.number((u, y + 0.0025, v), 0.18, second)
            continue
        # One pair of leaves, or two pairs with a post between them.
        size = inner / 2 if span < 2 else 0.4
        places = [-size / 2, size / 2] if span < 2 else [s * 0.438 + t * 0.202 for s in (-1, 1) for t in (-1, 1)]
        if span > 1:
            p(paint, (0, y + 0.05, z), (0.06, up, 0.05), 0, 0.01, FRONT)
        for b, x in enumerate(places):
            s = 1 if b % 2 else -1
            p(paint, (x, y + 0.055, z), (size - 0.014, up, 0.05), 0.012, 0.012, FRONT)
            for g in (-1, 1):
                p(INK, (x, y + 0.029, z + g * up * 0.24), (size * 0.66, up * 0.34, 0.004), 0.02, 0, FRONT)
            r = x - s * size * 0.27
            p(second, (r, y + 0.018, z), (0.032, up, 0.03), 0.008, 0.007, FRONT)
            p(INK, (r, y + 0.012, z), (0.1, 0.07, 0.022), 0.012, 0.005, FRONT)


def vessel(m, center, radius, length, paint, second, axis, hoops):
    """A fat polished tank with round ends, one broad band of colour and dark hoops."""
    r, a = radius, length / 2
    cap = min(0.34 * r, a * 0.5)
    belt = a * 0.42
    m.lathe(
        center,
        [
            (0.3 * r, -a, STEEL),
            (0.68 * r, -a + cap * 0.16, second),
            (0.92 * r, -a + cap * 0.55, second),
            (r, -a + cap, second),
            (r, -belt, second),
            (r, belt, paint),
            (r, a - cap, second),
            (0.92 * r, a - cap * 0.55, second),
            (0.68 * r, a - cap * 0.16, second),
            (0.3 * r, a, second),
        ],
        axis,
    )
    for z in hoops:
        m.lathe(center, [(r * 0.98, z - 0.03, INK), (r + 0.018, z - 0.022, INK), (r + 0.018, z + 0.022, GRAPH), (r * 0.98, z + 0.03, INK)], axis)


def wheel(m, center, radius, axis):
    """A red hand wheel on its spindle."""
    r = radius
    m.lathe(center, [(0.2 * r, -0.05, STEEL), (0.2 * r, 0.012, STEEL)], axis, 8)
    ring = [(r * cos(i * tau / 10), r * sin(i * tau / 10)) for i in range(10)]
    m.ring(RED, center, ring, [(a * 0.68, b * 0.68) for a, b in ring], 0.026, 0.006, axis)
    for i in range(2):
        m.plate(RED, center, (r * 1.5, r * 0.22, 0.016), 0, 0, axis @ Matrix.Rotation(pi / 2 * i, 3, "Z"))


def tank(m, w, d, h, paint, second):
    """The end frames of the cases with a tank between them instead of a body: nobody takes it for one."""
    p = m.plate
    slim = d < 1
    cut, rim, thick = (0.075, 0.07, 0.085) if slim else (0.1, 0.09, 0.1)
    outer = [(a, b + h / 2) for a, b in oct(d, h, cut)]
    inner = [(a, b + h / 2) for a, b in oct(d - 2 * rim, h - 2 * rim, cut * 0.75, cut * 0.6)]
    for x in (w / 2 - thick / 2, thick / 2 - w / 2):
        m.ring(paint, (x, 0, 0), outer, inner, thick, 0.014, ALONG)
        for s in (-1, 1):
            p(INK, (x, s * (d / 2 - cut * 0.7 - 0.09), 0.012), (thick * 0.7, 0.1, 0.024), 0, 0.004)
    long = w - 2 * thick + 0.01
    # Rails along the lower edges, and a pan under all of it.
    p(INK, (0, 0, 0.055), (long, d - 0.16, 0.05), 0, 0.008)
    for s in (-1, 1):
        p(paint, (0, s * (d / 2 - 0.05), 0.075), (long, 0.085, 0.11), 0, 0.012)
    # What other freight stands on: rails over the edges, a dark gangway over the middle of each metre.
    for s in (-1, 1):
        p(paint, (0, s * (d / 2 - (0.066 if not slim else 0.062)), h - 0.035), (long, 0.09, 0.07), 0, 0.012)
    ways = [0] if d < 2 else [-0.5, 0, 0.5]
    if not slim:
        for v in ways:
            p(GRAPH, (0, v, h - 0.024), (long, 0.23, 0.044), 0, 0.009)
        t = min(0.17, (long - 0.1) / 4)
        m.company((0, 0, h - 0.0005), t, GRAPH, UP)
    top = h - 0.052 if not slim else h - 0.03
    if slim:
        # Two bottles side by side, standing.
        for x in (-0.21, 0.21):
            vessel(m, (x, 0, (0.08 + h - 0.1) / 2), 0.185, h - 0.18, paint, second, UP, (-0.27, 0.27))
            m.lathe((x, 0, h - 0.09), [(0.055, -0.03, STEEL), (0.055, 0.05, STEEL)], UP, 8)
        p(GRAPH, (0, 0, h - 0.028), (long, 0.075, 0.05), 0, 0.008)
        for s in (-1, 1):
            p(GRAPH, (0, s * 0.2, h * 0.52), (long, 0.05, 0.15), 0, 0.008)
    else:
        r = min((top - 0.1) / 2, d / 2 - 0.09)
        hoops = [-0.62 * long / 2 * k for k in (-1, 1)]
        vessel(m, (0, 0, 0.085 + r), r, long + thick * 1.1, paint, second, ALONG, hoops)
        # Saddles under the hoops.
        for x in hoops:
            for s in (-1, 1):
                p(GRAPH, (x, s * r * 0.72, 0.09 + r * 0.24), (0.075, r * 0.42, r * 0.5), 0, 0.009)
    for i, span, y in m.sides(w, d):
        if i % 2 == 0:
            # Which company and that it is a fluid, on a board at the lower rail.
            a = 0.13 if slim else min(0.17, (long - 0.3) / 4)
            z = h * 0.5 if slim else 0.24
            p(paint, (0 if slim else a * 0.6, y + 0.03, z), (a * 4 + 0.04, a + 0.04, 0.022), 0.02, 0.006, FRONT)
            m.company((0 if slim else a * 0.6, y + 0.0175, z), a, paint)
            if not slim:
                x = -a * 2.05
                p(INK, (x, y + 0.03, z), (a + 0.05, a + 0.05, 0.022), 0.03, 0.006, FRONT)
                m.sign((x, y + 0.0175, z), a, INK, DROP)
            continue
        # Tap and hand wheel in the end frame, on a dark box under the round end.
        z = h * 0.42 if slim else 0.085 + min((h - 0.152) / 2, d / 2 - 0.09)
        if slim:
            p(GRAPH, (0, y + 0.05, h * 0.5), (span - 2 * rim + 0.02, h - 2 * rim + 0.02, 0.03), 0.05, 0.008, FRONT)
            m.sign((0, y + 0.0335, h * 0.72), 0.17, GRAPH, DROP)
            wheel(m, (0, y + 0.024, h * 0.4), 0.095, FRONT)
            continue
        m.lathe((0, y + 0.05, z), [(0.13, -0.05, INK), (0.13, 0.012, INK), (0.1, 0.02, STEEL)], FRONT, 12)
        wheel(m, (0, y + 0.022, z), 0.15 if d < 2 else 0.2, FRONT)
        for s in (-1, 1):
            p(INK, (s * (span / 2 - rim - 0.09), y + 0.05, h * 0.5), (0.05, h - 2 * rim + 0.02, 0.05), 0, 0.008, FRONT)


BUILDS = {"framed": framed, "pressed": pressed, "tank": tank}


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
        if PLAIN in hits:
            return PLAIN
        return next((hit for hit in hits if hit is not None), PLAIN)

    def response(white, temporary):
        for i, corner in enumerate(uv):
            u, shade = corner.uv
            if int(u) not in (ENAMEL, SECOND):
                continue
            wear = u - int(u)
            pigment.data[i].color_srgb = (
                *(shade * (white * (1 - wear) + wear * n) for n in EDGE),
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
    # The plain transform keeps red red and yellow yellow; the filmic one bleaches them towards the light.
    scene.view_settings.view_transform = "Standard"
    scene.world = bpy.data.worlds.new("Studio")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = (0.2, 0.22, 0.3, 1)
    for location, energy, color in [
        ((-2, -3, 5), 430, (1, 0.96, 0.9)),
        ((4, 2, 2), 200, (0.7, 0.8, 1)),
        ((0, 2, 4), 120, (0.9, 0.93, 1)),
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
    for kind in chosen():
        height = KINDS[kind][3]
        source = DEST / (file_of(kind) + ".glb")
        bpy.ops.import_scene.gltf(filepath=str(source))
        (obj,) = bpy.context.selected_objects
        # The icons have no prints: those belong to one company or another.
        dye = obj.data.uv_layers.active.data
        shape = bmesh.new()
        shape.from_mesh(obj.data)
        shape.faces.ensure_lookup_table()
        prints = [shape.faces[p.index] for p in obj.data.polygons if dye[p.loop_start].uv.x > PLAIN + 3]
        bmesh.ops.delete(shape, geom=prints, context="FACES")
        shape.to_mesh(obj.data)
        shape.free()
        obj.location.z = -height / 2
        corners = [project @ (Vector(p) + obj.location) for p in obj.bound_box]
        camera.data.ortho_scale = 2.07 * max(max(abs(p.x), abs(p.y)) for p in corners)
        output = source.with_suffix(".png")
        scene.render.filepath = str(output)
        bpy.ops.render.render(write_still=True)
        # Omit EXIF and wall-clock render timings for reproducible runtime assets.
        data = output.read_bytes()
        offset = 8
        clean = bytearray(data[:offset])
        while offset < len(data):
            end = offset + 12 + int.from_bytes(data[offset : offset + 4], "big")
            if data[offset + 4 : offset + 8] not in (b"eXIf", b"tEXt"):
                clean.extend(data[offset:end])
            offset = end
        output.write_bytes(clean)
        paint_mask(scene, obj, source.with_suffix(".mask.png"))
        bpy.data.objects.remove(obj, do_unlink=True)


def file_of(kind):
    return "ship-part-box" if kind == "part-box" else "cargo-" + kind


def chosen():
    names = sys.argv[sys.argv.index("--only") + 1].split(",") if "--only" in sys.argv else None
    return [kind for kind in KINDS if not names or kind in names]


def main():
    DEST.mkdir(parents=True, exist_ok=True)
    DEST_FAR.mkdir(exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    finish = bpy.data.materials.new("Freight powder coat")
    finish.use_nodes = True
    finish.use_backface_culling = True
    tree = finish.node_tree
    shader = tree.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 0.42
    shader.inputs["Metallic"].default_value = 0.08
    pigment = tree.nodes.new("ShaderNodeVertexColor")
    pigment.layer_name = "Finish"
    tree.links.new(pigment.outputs["Color"], shader.inputs["Base Color"])
    for kind in chosen():
        build, w, d, h, places, paint, second = KINDS[kind]
        near, far = Case(places), Far(places)
        for m in (near, far):
            BUILDS[build](m, w, d, h, paint, second)
        near.check_contacts((w, d, h))
        near.build(file_of(kind), finish, DEST, (w, d, h))
        far.keep_seen(near)
        far.build(file_of(kind), finish, DEST_FAR)
        print("BUILT", kind, *(sum(len(f) - 2 for f in m.faces) for m in (near, far)), flush=True)


if __name__ == "__main__":
    main()
    if "--thumbnails" in sys.argv:
        thumbnails()
