"""Geometry builder for the station kit: soft-bevelled moulded solids on nine paint slots.

Units are metres, Z up. A piece sits on the 1 m grid with its origin on a cell corner. Pieces that
stand on a wall line put that line at Y=0 and face the room at -Y. Every loop carries its own normal,
a UV in metres (box projection) and a grey shade in COLOR_0; the slot colour is multiplied by that
shade, so one slot can hold several tones without another draw call.
"""

from math import cos, hypot, pi, sin
from pathlib import Path
from random import Random

import bmesh
import bpy
from glb import GLASS
from mathutils import Matrix, Vector

SLOTS = ("primary", "secondary", "accent", "trim", "metal", "dark", "emit_a", "emit_b", "glass", "emit_c", "glass.armoured", "glass.screen", "lens")
# Some marks keep their colour in every faction: a slot of a fixed paint set (themes.FIXED).
PINNED = {"yellow": ("accent", "safety"), "red": ("accent", "fire"), "amber": ("emit_b", "safety"), "mint": ("emit_a", "medical"),
          "teal": ("accent", "medical"), "beam": ("emit_a", "tractor"), "beam_glass": ("lens", "tractor"),
          # What shows behind the glass of the outer walls, in the same warm colours for every faction.
          "in.wall": ("primary", "interior"), "in.dark": ("secondary", "interior"), "in.plant": ("accent", "interior"), "in.wood": ("trim", "interior"),
          "in.floor": ("metal", "interior"), "in.steel": ("dark", "interior"), "in.lamp": ("emit_b", "interior")}
AMBER_LAMPS = ("dock.", "platform.", "roof.bay.rail")
FONTS = Path(__file__).resolve().parents[3] / "packages/canvas-ui/src/fonts"
_font = {}


def fillet(points, radius, closed=False, steps=3):
    """Round the corners of a polyline (2D or 3D)."""
    pts = [Vector(p) for p in points]
    out = []
    n = len(pts)
    for i, p in enumerate(pts):
        if not closed and i in (0, n - 1):
            out.append(p)
            continue
        a, b = pts[i - 1] - p, pts[(i + 1) % n] - p
        r = min(radius, a.length * 0.48, b.length * 0.48)
        if r < 1e-4 or a.normalized().dot(b.normalized()) < -0.999:
            out.append(p)
            continue
        s, e = p + a.normalized() * r, p + b.normalized() * r
        for k in range(steps + 1):
            t = k / steps
            out.append(s * (1 - t) ** 2 + p * 2 * t * (1 - t) + e * t * t)
    return out


class Piece:
    lod = 0  # set on the class while the far version of a piece is built

    def __init__(self, name, size, note="", tags=()):
        self.name, self.size, self.note, self.tags = name, size, note, tags
        self.verts, self.faces, self.normals, self.slots, self.shades = [], [], [], [], []
        self.parts, self.part, self.paints = [], "", []
        self.lights, self.sockets, self.panes = [], [], []
        # Lamps of docks, flight lanes and heavy doors are amber in every faction; all others, also on the hull, are the faction's.
        self.amber = name.startswith(AMBER_LAMPS)
        self.calm = False  # a great roof of glass glows evenly
        self.glazed, self.lit = set(), False  # `lit`: the preview shows the lit panes instead of clear glass
        self.matrix = Matrix.Identity(4)

    # ---- low level -----------------------------------------------------------------------------
    def face(self, slot, points, normals=None, shade=1.0):
        slot, paint = PINNED.get("amber" if self.amber and slot == "emit_b" else slot, (slot, ""))
        assert slot in SLOTS, slot
        pts = [self.matrix @ Vector(p) for p in points]
        if normals is None:
            n = Vector((0, 0, 0))
            for i, p in enumerate(pts):
                n += p.cross(pts[(i + 1) % len(pts)])
            if n.length < 1e-10:
                return
            normals = [n.normalized()] * len(pts)
        else:
            rot = self.matrix.to_3x3()
            normals = [(rot @ Vector(v)).normalized() for v in normals]
            if any(v.length < 0.5 for v in normals):  # opposite neighbours cancel on a sliver of a bevel
                own = sum((p.cross(pts[(i + 1) % len(pts)]) for i, p in enumerate(pts)), Vector()).normalized()
                normals = [v if v.length > 0.5 else own for v in normals]
        base = len(self.verts)
        self.verts += pts
        self.faces.append(list(range(base, base + len(pts))))
        self.normals.append(normals)
        self.slots.append(slot)
        self.shades.append(shade)
        self.parts.append(self.part)
        self.paints.append(paint)

    def signal(self):
        """Faces drawn in here become a node of their own, `.signal`: a lamp that code recolours."""
        piece = self

        class Part:
            def __enter__(self):
                piece.part = "signal"

            def __exit__(self, *_):
                piece.part = ""

        return Part()

    def at(self, x=0, y=0, z=0, turn=0.0, tilt=0.0, roll=0.0):
        """Local frame for a sub-assembly: `with p.at(...):`"""
        piece, old = self, self.matrix.copy()
        new = (
            old
            @ Matrix.Translation((x, y, z))
            @ Matrix.Rotation(turn, 4, "Z")
            @ Matrix.Rotation(tilt, 4, "X")
            @ Matrix.Rotation(roll, 4, "Y")
        )

        class Frame:
            def __enter__(self):
                piece.matrix = new

            def __exit__(self, *_):
                piece.matrix = old

        return Frame()

    def _solid(self, bm, slot, bevel, segments, shade, keep=lambda n: True):
        if self.lod:
            size = sorted(max(v.co[i] for v in bm.verts) - min(v.co[i] for v in bm.verts) for i in range(3))
            if size[2] < 0.15 or (size[1] < 0.05 and not slot.startswith("emit")):
                return bm.free()
            bevel, segments = 0, 1
        bm.normal_update()
        for f in [f for f in bm.faces if not keep(f.normal)]:
            bm.faces.remove(f)
        for e in [e for e in bm.edges if not e.link_faces]:
            bm.edges.remove(e)
        for v in [v for v in bm.verts if not v.link_faces]:
            bm.verts.remove(v)
        soft = set()
        if bevel > 0:
            edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > 0.3]
            made = bmesh.ops.bevel(
                bm, geom=edges, offset=bevel, segments=segments, profile=0.5,
                affect="EDGES", clamp_overlap=True,
            )
            soft = {f for f in made["faces"] if f.is_valid}
        bm.normal_update()
        # Flat faces keep their own normal; only the rounded rim turns between them.
        for f in bm.faces:
            if f.calc_area() < 1e-9:
                continue
            ns = []
            for v in f.verts:
                big = [g for g in v.link_faces if g not in soft] or list(v.link_faces)
                if f in soft:
                    n = Vector((0, 0, 0))
                    for g in big:
                        n += g.normal * max(1e-9, g.calc_area())
                    ns.append(n.normalized())
                else:
                    ns.append(f.normal.copy())
            self.face(slot, [v.co for v in f.verts], ns, shade)
        bm.free()

    # ---- solids --------------------------------------------------------------------------------
    def box(self, slot, x, y, z, bevel=0.02, seg=1, shade=1.0, skip=""):
        """x, y, z are (min, max). `skip` drops hidden faces: letters from l r f b d u."""
        dirs = {"l": (-1, 0, 0), "r": (1, 0, 0), "f": (0, -1, 0), "b": (0, 1, 0), "d": (0, 0, -1), "u": (0, 0, 1)}
        gone = [Vector(dirs[c]) for c in skip]
        bm = bmesh.new()
        c = [[bm.verts.new((x[i], y[j], z[k])) for k in (0, 1)] for i in (0, 1) for j in (0, 1)]
        v = lambda i, j, k: c[i * 2 + j][k]
        for q in (
            (v(0, 0, 0), v(0, 1, 0), v(1, 1, 0), v(1, 0, 0)),
            (v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)),
            (v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1)),
            (v(0, 1, 0), v(0, 1, 1), v(1, 1, 1), v(1, 1, 0)),
            (v(0, 0, 0), v(0, 0, 1), v(0, 1, 1), v(0, 1, 0)),
            (v(1, 0, 0), v(1, 1, 0), v(1, 1, 1), v(1, 0, 1)),
        ):
            bm.faces.new(q)
        size = min(x[1] - x[0], y[1] - y[0], z[1] - z[0])
        assert size > 0, (self.name, x, y, z)
        self._solid(bm, slot, min(bevel, size * 0.45), seg, shade, lambda n: all(n.dot(g) < 0.9 for g in gone))

    def prism(self, slot, outline, lo, hi, axis="x", bevel=0.02, seg=1, shade=1.0, skip_ends=""):
        """Extrude a closed 2D outline. axis x: (y, z); y: (x, z); z: (x, y)."""
        place = {
            "x": lambda a, b, t: (t, a, b),
            "y": lambda a, b, t: (a, t, b),
            "z": lambda a, b, t: (a, b, t),
        }[axis]
        area = sum(
            outline[i - 1][0] * outline[i][1] - outline[i][0] * outline[i - 1][1] for i in range(len(outline))
        )
        pts = list(outline) if (area > 0) != (axis == "y") else list(outline)[::-1]
        bm = bmesh.new()
        a = [bm.verts.new(place(p[0], p[1], lo)) for p in pts]
        b = [bm.verts.new(place(p[0], p[1], hi)) for p in pts]
        bm.faces.new(a[::-1])
        bm.faces.new(b)
        for i in range(len(pts)):
            bm.faces.new((a[i - 1], a[i], b[i], b[i - 1]))
        ax = Vector(place(0, 0, 1))
        self._solid(
            bm, slot, bevel, seg, shade,
            lambda n: not (("0" in skip_ends and n.dot(ax) < -0.99) or ("1" in skip_ends and n.dot(ax) > 0.99)),
        )

    def lathe(self, slot, profile, centre=(0, 0), sides=16, start=0.0, sweep=2 * pi, shade=1.0, sharp=0.72):
        """Revolve (radius, z) points, listed so that the outside is on the right when walking up."""
        if self.lod:
            if max(r for r, _ in profile) < 0.04:
                return
            sides = max(6, sides // 2)
        cx, cy = centre
        segs = []
        for (r0, z0), (r1, z1) in zip(profile, profile[1:]):
            d = hypot(r1 - r0, z1 - z0)
            segs.append(((z1 - z0) / d, -(r1 - r0) / d) if d > 1e-9 else None)
        full = abs(sweep - 2 * pi) < 1e-6
        ang = [start + sweep * i / sides for i in range(sides + 1)]

        def n2(i, end):
            here = segs[i]
            j = i + (1 if end else -1)
            if 0 <= j < len(segs) and segs[j] and here[0] * segs[j][0] + here[1] * segs[j][1] > sharp:
                a, b = here[0] + segs[j][0], here[1] + segs[j][1]
                m = hypot(a, b)
                return a / m, b / m
            return here

        for i, here in enumerate(segs):
            if here is None:
                continue
            (r0, z0), (r1, z1) = profile[i], profile[i + 1]
            na, nb = n2(i, False), n2(i, True)
            for k in range(sides):
                a, b = ang[k], ang[(k + 1) % sides] if full and k == sides - 1 else ang[k + 1]
                P = lambda r, z, t: (cx + r * cos(t), cy + r * sin(t), z)
                N = lambda n, t: (n[0] * cos(t), n[0] * sin(t), n[1])
                pts = [P(r0, z0, a), P(r0, z0, b), P(r1, z1, b), P(r1, z1, a)]
                ns = [N(na, a), N(na, b), N(nb, b), N(nb, a)]
                if r0 < 1e-6:
                    pts, ns = pts[1:], ns[1:]
                elif r1 < 1e-6:
                    pts, ns = pts[:3], ns[:3]
                self.face(slot, pts, ns, shade)

    def cylinder(self, slot, centre, radius, z, sides=16, bevel=0.02, shade=1.0, bottom=False):
        b = min(bevel, radius * 0.4, (z[1] - z[0]) * 0.4)
        profile = [(radius, z[0]), (radius, z[1] - b), (radius - b, z[1]), (0, z[1])]
        if bottom:
            profile = [(0, z[0]), (radius - b, z[0]), (radius, z[0] + b)] + profile[1:]
        self.lathe(slot, profile, centre, sides, shade=shade, sharp=0.65)

    def cylinder_front(self, slot, x, z, radius, y=-0.125, depth=0.012, sides=8, shade=1.0):
        """A small button on a wall face."""
        if self.lod:
            return
        ring = [(x + radius * cos(2 * pi * i / sides), z + radius * sin(2 * pi * i / sides)) for i in range(sides)]
        self.prism(slot, ring, y - depth, y + 0.001, "y", 0, shade=shade, skip_ends="1")

    def tube(self, slot, points, radius, sides=6, closed=False, shade=1.0, caps=True):
        if self.lod:
            if radius < 0.025:
                return
            sides, caps = 4, False
        pts = [Vector(p) for p in points]
        n = len(pts)
        tangents = []
        for i in range(n):
            a = pts[i - 1] if (i or closed) else pts[i]
            b = pts[(i + 1) % n] if (i < n - 1 or closed) else pts[i]
            tangents.append((b - a).normalized())
        t = tangents[0]
        up = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((0, 1, 0))
        u = t.cross(up).normalized()
        rings = []
        for i in range(n):
            t = tangents[i]
            u = (u - t * u.dot(t)).normalized()
            w = t.cross(u)
            # Mitre so that the tube keeps its width through a corner.
            rings.append([(pts[i] + (u * cos(a) + w * sin(a)) * radius, u * cos(a) + w * sin(a))
                          for a in (2 * pi * k / sides for k in range(sides))])
        for i in range(n if closed else n - 1):
            A, B = rings[i], rings[(i + 1) % n]
            for k in range(sides):
                m = (k + 1) % sides
                q = [A[k], A[m], B[m], B[k]]
                self.face(slot, [c[0] for c in q], [c[1] for c in q], shade)
        if caps and not closed:
            self.face(slot, [c[0] for c in rings[0]][::-1], shade=shade)
            self.face(slot, [c[0] for c in rings[-1]], shade=shade)

    # ---- print ---------------------------------------------------------------------------------
    def _plane(self, plane, x, y, z):
        """Paper frame: 'front' faces -Y, 'top' lies on the floor and reads from the south."""
        return (lambda a, b: (x + a, y, z + b)) if plane == "front" else (lambda a, b: (x + a, y + b, z))

    def flat(self, slot, outline, x=0, y=0, z=0, plane="front", shade=1.0):
        put = self._plane(plane, x, y, z)
        area = sum(outline[i - 1][0] * outline[i][1] - outline[i][0] * outline[i - 1][1] for i in range(len(outline)))
        self.face(slot, [put(*p) for p in (outline if area > 0 else outline[::-1])], shade=shade)

    def plate(self, slot, x0, z0, x1, z1, y, r=0.05, plane="front", shade=1.0, steps=2):
        ring = fillet([(x0, z0), (x1, z0), (x1, z1), (x0, z1)], r, True, steps) if r else [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]
        pts = [(p[0], p[1]) for p in ring]
        if plane == "front":
            self.flat(slot, pts, 0, y, 0, plane, shade)
        else:
            self.flat(slot, pts, 0, 0, y, plane, shade)

    def text(self, slot, string, x, y, z, cap=0.3, align="left", plane="front", shade=1.0, resolution=2, face="Rajdhani-Bold.ttf"):
        """Flat glyphs from the bundled UI font. `cap` is the height of a capital in metres."""
        if self.lod:
            if cap < 0.24:
                return 0.0
            resolution = 1
        if face not in _font:
            _font[face] = bpy.data.fonts.load(str(FONTS / face))
        curve = bpy.data.curves.new("glyphs", "FONT")
        curve.font, curve.resolution_u, curve.body = _font[face], resolution, "H"
        ob = bpy.data.objects.new("glyphs", curve)
        ref = bpy.data.meshes.new_from_object(ob)
        scale = cap / max(v.co.y for v in ref.vertices)
        bpy.data.meshes.remove(ref)
        curve.body = string
        mesh = bpy.data.meshes.new_from_object(ob)
        xs = [v.co.x for v in mesh.vertices]
        shift = {"left": min(xs), "center": (min(xs) + max(xs)) / 2, "right": max(xs)}[align]
        width = (max(xs) - min(xs)) * scale
        put = self._plane(plane, x, y, z)
        for f in mesh.polygons:
            pts = [mesh.vertices[i].co for i in f.vertices]
            pts = [((p.x - shift) * scale, p.y * scale) for p in pts]
            area = sum(pts[i - 1][0] * pts[i][1] - pts[i][0] * pts[i - 1][1] for i in range(len(pts)))
            self.face(slot, [put(*p) for p in (pts if area > 0 else pts[::-1])], shade=shade)
        bpy.data.objects.remove(ob)
        bpy.data.meshes.remove(mesh)
        bpy.data.curves.remove(curve)
        return width

    def pane(self, points):
        """Glass seen from its front, with a lit and blurred twin that code can show instead: a picture of a room in
        a few flat tones, bright low down, with a lamp and the dark shapes of furniture."""
        self.glazed.add(len(self.faces))
        # Behind the outside of a station is space.
        self.face("glass" if self.name.startswith("face.") else "glass.armoured", points)
        pts = [self.matrix @ Vector(p) for p in points]
        n = sum((p.cross(pts[(i + 1) % len(pts)]) for i, p in enumerate(pts)), Vector()).normalized()
        roof = n.z > 0.6
        up = Vector((0, 0, 1)) - n * n.z if not roof else Vector((0, 1, 0)) - n * n.y
        up.normalize()
        side = up.cross(n)
        us, vs = [p.dot(side) for p in pts], [p.dot(up) for p in pts]
        u0, v0, w, h = min(us), min(vs), max(us) - min(us), max(vs) - min(vs)
        r = Random(f"{self.name} {len(self.panes)}")

        def part(shade, a, b, c, d, lift):
            """Rectangle a..b by c..d (shares of the pane), cut to the pane's outline."""
            poly = [Vector(p) for p in pts]
            for axis, limit, sign in ((side, u0 + a * w, 1), (side, u0 + b * w, -1), (up, v0 + c * h, 1), (up, v0 + d * h, -1)):
                out = []
                for i, p in enumerate(poly):
                    q = poly[(i + 1) % len(poly)]
                    s, t = (p.dot(axis) - limit) * sign, (q.dot(axis) - limit) * sign
                    if s >= -1e-9:
                        out.append(p)
                    if (s < -1e-9) != (t < -1e-9) and abs(s - t) > 1e-9:
                        out.append(p + (q - p) * (s / (s - t)))
                poly = out
                if len(poly) < 3:
                    return
            poly = [p + n * lift for i, p in enumerate(poly) if (p - poly[i - 1]).length > 1e-5]
            if len(poly) > 2:
                self.panes.append(("dark" if shade == 0 else "emit_b", shade or 1.0, poly, [n] * len(poly)))

        if self.calm:
            # Frosted: a glow this large would drown everything round it. Only its foot is lit.
            poly = [Vector(p) for p in pts]
            self.panes.append(("primary", 0.42, poly, [n] * len(poly)))
            if n.z < 0.35:
                part(0.15, 0, 1, 0, 0.30, 0.004)
            return
        if roof:
            part(0.15, 0, 1, 0, 1, 0)
            if n.z < 0.35:
                part(0.4, 0, 1, 0, 0.22, 0.004)
            else:
                part(0.4, 0.44, 0.56, 0.08, 0.92, 0.004)
            return
        part(0.4, 0, 1, 0, 0.42, 0)
        part(0.15, 0, 1, 0.42, 1, 0)
        if w < 0.3:
            return
        part(1.0, 0.12, 0.88, 0.80, 0.84, 0.004)
        a = 0.04
        while a < 0.9:
            b = min(0.96, a + r.uniform(0.25, 0.6) / max(w, 0.6))
            if r.random() < 0.7:
                # Out of focus: a dim halo with rounded shoulders round a smaller dark core.
                top, soft, lip = r.uniform(0.12, 0.34), 0.07 / max(w, 0.6), 0.07 / max(h, 0.6)
                if not self.lod:
                    part(0.15, a - soft, b + soft, 0, top, 0.003)
                    part(0.15, a, b, top, top + lip, 0.003)
                part(0, a + soft * 0.4, b - soft * 0.4, 0, top - lip * 0.6, 0.006)
            a = b + r.uniform(0.1, 0.5) / max(w, 0.6)

    def light(self, x, y, z, colour, watts, radius=0.3, kind="POINT", size=(1, 1), aim=(0, 0, -1)):
        """Fixture hint: `colour` is a slot name (follows the paint set) or a linear RGB."""
        self.lights.append(dict(at=(x, y, z), colour="amber" if self.amber and colour == "emit_b" else colour, watts=watts, radius=radius, kind=kind, size=size, aim=aim))

    def socket(self, name, x, y, z, size=None, tilt=0.0):
        """A place where code hangs something: signs, goods, screens. It faces -Y like the piece; `tilt` leans it up."""
        at = self.matrix @ Vector((x, y, z))
        row = dict(name=name, at=[round(v, 3) for v in at])
        turn = self.matrix.to_euler().z
        if abs(turn) > 1e-6:
            row["turn"] = round(turn, 4)
        if size:
            row["size"] = size
        if tilt:
            row["tilt"] = tilt
        self.sockets.append(row)

    # ---- output --------------------------------------------------------------------------------
    def mesh(self):
        if self.lit:
            keep = [i for i in range(len(self.faces)) if i not in self.glazed]
            for name in ("faces", "normals", "slots", "shades", "parts", "paints"):
                setattr(self, name, [getattr(self, name)[i] for i in keep])
            at, self.matrix, self.glazed = self.matrix, Matrix.Identity(4), set()
            self.amber = False
            for slot, shade, points, normals in self.panes:
                self.face(slot, points, normals, shade)
            self.matrix = at
        me = bpy.data.meshes.new(self.name)
        me.from_pydata(self.verts, [], self.faces)
        named = [GLASS.get(s, s) + ("@" + k if k else "") for s, k in zip(self.slots, self.paints)]
        used = sorted(set(named), key=lambda s: (SLOTS.index(s.split("@")[0]), s))
        for s in used:
            me.materials.append(bpy.data.materials.get("slot." + s) or bpy.data.materials.new("slot." + s))
        for f, s in zip(me.polygons, named):
            f.material_index = used.index(s)
            f.use_smooth = True
        me.uv_layers.new(name="UVMap")
        me.color_attributes.new("COLOR_0", "FLOAT_COLOR", "CORNER")
        # Fetch both only now: adding a layer moves the storage of the earlier one.
        uv, col = me.uv_layers["UVMap"].data, me.color_attributes["COLOR_0"].data
        normals = []
        for f, ns, shade in zip(me.polygons, self.normals, self.shades):
            ax = max(range(3), key=lambda i: abs(f.normal[i]))
            for li, n in zip(f.loop_indices, ns):
                p = me.vertices[me.loops[li].vertex_index].co
                uv[li].uv = ((p.y, p.z), (p.x, p.z), (p.x, p.y))[ax]
                col[li].color = (shade, shade, shade, 1)
                normals.append(n)
        me.normals_split_custom_set(normals)
        me.validate(clean_customdata=False)
        return me

    def report(self):
        tris = sum(len(f) - 2 for f in self.faces)
        lo = [round(min(v[i] for v in self.verts), 3) for i in range(3)]
        hi = [round(max(v[i] for v in self.verts), 3) for i in range(3)]
        out = dict(
            id=self.name, note=self.note, cells=self.size, bounds=[lo, hi], triangles=tris,
            slots=[s for s in SLOTS if s in set(self.slots)], lights=len(self.lights),
        )
        if self.sockets:
            out["sockets"] = self.sockets
        return out
