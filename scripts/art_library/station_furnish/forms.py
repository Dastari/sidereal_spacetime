"""Shape helpers of the furnish pieces, on top of the station kit's builder.

Metres, Z up. The origin is the middle of the footprint on the floor and the front looks to -Y (the
same frame as the plan's fixtures). Wall pieces have their back at y = +depth / 2.
Every piece is built twice from the same code: LOD0, and LOD1 without small parts, print and bevels."""

import importlib
import sys
from contextlib import contextmanager
from math import acos, atan2, ceil, cos, hypot, pi, sin
from pathlib import Path

HERE = Path(__file__).resolve().parent
KIT = HERE.parent / "station_kit"


def kit(name):
    """A module of the station kit. Its folder goes last on the path, so equal names here win."""
    if str(KIT) not in sys.path:
        sys.path.append(str(KIT))
    return importlib.import_module(name)


mesh = kit("mesh")
structure = kit("structure")
import bmesh  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402
from mathutils.geometry import tessellate_polygon  # noqa: E402
from pack import triangles  # noqa: E402
from planes import part_planes  # noqa: E402
from sides import INSIDE, outline, seal  # noqa: E402

fillet, Piece, SLOTS = mesh.fillet, mesh.Piece, mesh.SLOTS
octagon, armour, bolts, bar_lamp = structure.octagon, structure.armour, structure.bolts, structure.bar_lamp
sector, GRAPHITE, STEEL = structure.sector, structure.GRAPHITE, structure.STEEL
FITTINGS = {}
# Edges from here on get all their steps; thinner ones than FINE_M stay sharp; a round thing may miss its circle by CHORD_M.
ROUND_M, FINE_M, CHORD_M = 0.06, 0.009, 0.0055
# Capitals of this height are still read when the far version of a piece is on the screen.
READ_M = 0.09


class Fitting(Piece):
    def __init__(self, name, size, note, group, lod):
        super().__init__(name, size, note)
        self.group, self.lod = group, lod
        self.pins, self.hinges, self.uses, self.solids = [], {}, [], None
        self._pin, self._hide = "", 0
        self.caps, self._gone = [], []
        self.bodies, self.cables = [], []  # what solids.py writes down for the layout: solid parts, and ends of cables
        self.breath = {}  # face number -> lamp of the ships that breathes (packages/render/src/orbital-motion.ts)

    # ---- what a face belongs to ----------------------------------------------------------------
    def face(self, slot, points, normals=None, shade=1.0):
        if self._hide:
            return
        n = len(self.faces)
        super().face(slot, points, normals, shade)
        if len(self.faces) > n:
            self.pins.append(self._pin)

    def raw(self, slot, points, normal, shade, pin, part):
        """A finished face in the frame of the piece."""
        old = self.matrix, self._pin, self.part
        self.matrix, self._pin, self.part = Matrix.Identity(4), pin, part
        self.face(slot, points, [normal] * len(points) if normal else None, shade)
        self.matrix, self._pin, self.part = old

    def cap(self, slot, points, normal, shade):
        """A plate over an open side, in the local frame. It is only drawn if somebody can see it: sides.seal."""
        turn = self.matrix.to_3x3()
        if not self._hide:
            self.caps.append((slot, [self.matrix @ Vector(q) for q in points], (turn @ Vector(normal)).normalized(), shade, self._pin, self.part))

    def body(self, points):
        """Notes a solid part as a box in the local frame: its middle, half its size, and two of its axes."""
        if not self._hide and not self.lod and points:
            lo, hi = ([f(q[i] for q in points) for i in range(3)] for f in (min, max))
            turn = self.matrix.to_3x3()
            self.bodies.append((self.matrix @ Vector([(a + b) / 2 for a, b in zip(lo, hi)]), [(b - a) / 2 for a, b in zip(lo, hi)], turn @ Vector((1, 0, 0)), turn @ Vector((0, 1, 0))))

    def _solid(self, bm, slot, bevel, segments, shade, keep=lambda n: True):
        """As the kit's, but it remembers the sides that were left out. The camera of the game shows 45 to 110 dots
        for each metre: an edge under 9 mm is no dot wide, and up to 6 cm one step looks as round as two."""
        bevel, segments = (bevel, segments) if bevel >= ROUND_M else (bevel if bevel >= FINE_M else 0, 1)
        bm.normal_update()
        self.body([v.co for v in bm.verts])
        gone = self._gone + [([v.co.copy() for v in f.verts], f.normal.copy()) for f in bm.faces if not keep(f.normal)]
        self._gone, first = [], len(self.verts)
        super()._solid(bm, slot, bevel, segments, shade, keep)
        if len(self.verts) == first:
            return
        back = self.matrix.inverted()
        ends = [back @ v for v in self.verts[first:]]
        for points, normal in gone:
            # The rim of what was built, with its bevels, or the plain corners.
            rim = [q for q in ends if abs((q - points[0]).dot(normal)) < 1e-4]
            n = len(points)
            hollow = any((points[i] - points[i - 1]).cross(points[(i + 1) % n] - points[i]).dot(normal) < -1e-7 for i in range(n))
            flat = outline(rim, normal) if len(rim) > 2 and not hollow else points
            if len(flat) > 2:
                self.cap(slot, flat, normal, shade)

    def lathe(self, slot, profile, centre=(0, 0), sides=16, start=0.0, sweep=2 * pi, shade=1.0, sharp=0.72):
        n = len(self.faces)
        if not self.lod:
            sides = min(sides, max(6, 2 * ceil(pi / acos(1 - min(1.0, CHORD_M / max(r for r, _ in profile))) / 2)))
        super().lathe(slot, profile, centre, sides, start, sweep, shade, sharp)
        # A round part is two boxes across each other, which together stay inside it.
        r, zs, first = max(q for q, _ in profile), [z for _, z in profile], self.matrix
        for turn in (0, pi / 4) if abs(sweep - 2 * pi) < 1e-6 else ():
            k = r * 0.76
            self.matrix = first @ Matrix.Translation((*centre, 0)) @ Matrix.Rotation(turn, 4, "Z")
            self.body([(-k, -k, min(zs)), (k, k, max(zs))])
        self.matrix = first
        if abs(sweep - 2 * pi) >= 1e-6:  # a shell that is open on one side: short walls along it
            at = lambda i: (centre[0] + r * cos(start + sweep * i / 8), centre[1] + r * sin(start + sweep * i / 8))
            for i in range(8):
                self.rod((*at(i), 0), (*at(i + 1), 0), 0.03, min(zs), max(zs))
        if len(self.faces) == n or abs(sweep - 2 * pi) > 1e-6 or profile[0] == profile[-1]:
            return
        k = max(6, sides // 2) if self.lod else sides
        for (r, z), up in ((profile[0], -1), (profile[-1], 1)):
            if r > 0.004:
                disc = [(centre[0] + r * cos(start + up * 2 * pi * i / k), centre[1] + r * sin(start + up * 2 * pi * i / k), z) for i in range(k)]
                self.cap(slot, disc, (0, 0, up), shade)

    @contextmanager
    def pin(self, paint):
        """Faces that keep this paint set whatever the placement wears."""
        old, self._pin = self._pin, paint
        yield
        self._pin = old

    @contextmanager
    def breathe(self, lamp):
        """Full light in here swells and fades on ships, by the name of its lamp. Stations show it steady."""
        first = len(self.faces)
        yield
        self.breath.update((i, lamp) for i in range(first, len(self.faces)) if self.shades[i] > 0.6)

    @contextmanager
    def moving(self, name, pivot):
        """A moving part with its own node, for example a lid."""
        old, self.part = self.part, name
        self.hinges[name] = [round(v, 3) for v in self.matrix @ Vector(pivot)]
        yield
        self.part = old

    def text(self, slot, string, x, y, z, cap=0.3, *rest, **more):
        """Words on a board stay on it from far away: a board that goes blank when one walks away looks broken."""
        lod = self.lod
        if lod and self.group == "den" and cap >= READ_M:
            self.lod, more["resolution"] = 0, 1
        try:
            return super().text(slot, string, x, y, z, cap, *rest, **more)
        finally:
            self.lod = lod

    @contextmanager
    def fine(self):
        """Detail for close views: not in LOD1."""
        self._hide += self.lod
        yield
        self._hide -= self.lod

    # ---- more solids ---------------------------------------------------------------------------
    def loft(self, slot, levels, bevel=0.02, seg=1, shade=1.0, open_edges=(), skip=""):
        """Plan outlines (counter-clockwise, equal length) stacked at rising heights: [(z, outline)].
        `open_edges` are edge numbers that meet the next part: no face and no bevel there."""
        bm = bmesh.new()
        rings = [[bm.verts.new((x, y, z)) for x, y in ring] for z, ring in levels]
        n = len(rings[0])
        flat = lambda ring: [v.co.copy() for v in ring]
        if "d" not in skip:
            bm.faces.new(rings[0][::-1])
        else:
            self._gone.append((flat(rings[0][::-1]), Vector((0, 0, -1))))
        if "u" not in skip:
            bm.faces.new(rings[-1])
        else:
            self._gone.append((flat(rings[-1]), Vector((0, 0, 1))))
        for a, b in zip(rings, rings[1:]):
            for i in range(n):
                if i not in open_edges:
                    bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
        for v in [v for v in bm.verts if not v.link_faces]:
            bm.verts.remove(v)
        self._solid(bm, slot, bevel, seg, shade)

    def cbox(self, slot, x, y, z, cut=0.06, bevel=0.02, seg=1, shade=1.0, skip=""):
        """A box with 45 degree upright corners."""
        self.loft(slot, [(z[0], cut_rect(x, y, cut)), (z[1], cut_rect(x, y, cut))], bevel, seg, shade, (), skip)

    def slab(self, slot, x, y, z, cut=0.05, bevel=0.02, seg=1, shade=1.0, axis="x"):
        """A bar with chamfered long edges, running along `axis`."""
        a, b = (y, z) if axis == "x" else (x, z)
        lo, hi = x if axis == "x" else y
        self.prism(slot, octagon(a[0], b[0], a[1], b[1], cut), lo, hi, axis, bevel, seg, shade)

    def tube(self, slot, points, radius, *rest, **more):
        """Rails and handles stay in LOD1 too; only wires go."""
        first = len(self.bodies)
        for a, b in zip(points, points[1:]):
            self.rod(a, b, radius * 0.8)
        if not more.get("closed") and not self._hide and not self.lod:
            self.cables.append((radius, self.matrix @ Vector(points[0]), self.matrix @ Vector(points[-1]), range(first, len(self.bodies))))
        n = len(self.faces)
        super().tube(slot, points, max(radius, 0.025) if self.lod and radius >= 0.014 else radius, *rest, **more)
        if self.lod and len(self.faces) - n >= 4 and not more.get("closed"):
            # The kit leaves the ends of far tubes open.
            for ends in ([(f, 0) for f in self.faces[n : n + 4]][::-1], [(f, 3) for f in self.faces[-4:]]):
                q = [self.verts[f[k]] for f, k in ends]
                normal = (q[1] - q[0]).cross(q[2] - q[1]).normalized()
                self.caps.append((slot, q, normal, more.get("shade", 1.0), self._pin, self.part))

    def rod(self, a, b, radius, z0=None, z1=None):
        """Notes a straight run, or an upright plate between two points."""
        a, b, old = Vector(a), Vector(b), self.matrix
        if (b - a).length > 1e-6:
            self.matrix = old @ Matrix.Translation(a) @ Vector((1, 0, 0)).rotation_difference(b - a).to_matrix().to_4x4()
            z0, z1 = (-radius, radius) if z0 is None else (z0, z1)
            self.body([(0, -radius, z0), ((b - a).length, radius, z1)])
            self.matrix = old

    def edge(self, a, b, z=0.0, tilt=0.0):
        """Local frame on a plan edge: +X runs from a to b and -Y looks out of the piece."""
        return self.at(a[0], a[1], z, atan2(b[1] - a[1], b[0] - a[0]), tilt)

    # ---- facts for the game --------------------------------------------------------------------
    def goods(self, *rows):
        """Places for real items: (x, y, z, (w, h, d)[, turn, hold]). Numbered from 1 in call order."""
        n = sum(s["name"].startswith("goods.") for s in self.sockets)
        for i, (x, y, z, box, *more) in enumerate(rows):
            self.sockets.append(dict(name=f"goods.{n + i + 1}", at=[round(v, 3) for v in (x, y, z)], box=list(box),
                                     turnDeg=more[0] if more else 0, hold=more[1] if len(more) > 1 else "flat"))

    def use(self, x, y, face=0, kind="use"):
        """Where a person stands or sits. `face` in degrees: 0 looks to +Y, counter-clockwise."""
        self.uses.append(dict(kind=kind, at=[round(x, 3), round(y, 3)], faceDeg=face))

    def solid(self, *boxes):
        """Collision boxes (x0, y0, x1, y1, height); without them the declared size is one box."""
        self.solids = [list(b) for b in boxes]

    def report(self):
        row = super().report()
        w, d, h = self.size
        cells = [int(-(-v // 1)) for v in (w, d)]
        out = dict(id=self.name, group=self.group, note=self.note, size=[w, d, h], cells=cells, bounds=row["bounds"],
                   triangles=row["triangles"], lamps=row["lights"], slots=row["slots"],
                   pinned=sorted(set(self.pins) - {""}),
                   collision=self.solids if self.solids is not None else [[-w / 2, -d / 2, w / 2, d / 2, h]])
        for key, value in (("sockets", self.sockets), ("use", self.uses), ("parts", self.hinges)):
            if value:
                out[key] = value
        return out


# The crew are small: hips at 0.5 m, shoulders at 0.98 m. Counters end at 0.9 m, cushions at 0.3 m and tables at
# 0.58 m. Pieces are drawn at everyday heights and lowered here: (drawn height, height in the game), straight between.
COUNTER, SEAT, TABLE = [(1.05, 0.90)], [(0.42, 0.30), (1.05, 0.82)], [(0.75, 0.58)]
LOWER = {
    "hero.": COUNTER, "till.": COUNTER, "bar.mid": COUNTER, "bar.end": COUNTER, "bar.turn": COUNTER, "bar.back.2": COUNTER, "range.table.2": COUNTER,
    "kiosk.shell": [(1.03, 0.90), (2.8, 2.8)], "booth.guard": [(1.05, 0.90), (2.7, 2.7)],
    "seat.": SEAT, "bench.2": SEAT, "booth.seat": SEAT, "chair.": SEAT, "planter.ring": SEAT, "planter.round": SEAT, "stool.medical": SEAT,
    "stool.bar": [(0.80, 0.54)], "table.cafe": TABLE, "table.long": TABLE, "table.council": TABLE, "table.low": [(0.42, 0.30)],
    "desk.": TABLE, "console.desk.2": TABLE, "console.end": TABLE,
}  # fmt: skip


def lowered(name):
    """Height map of a piece and its slope, or nothing."""
    steps = next((v for k, v in LOWER.items() if name.startswith(k)), None)
    if not steps:
        return None
    steps = [(0.0, 0.0)] + steps

    def of(z):
        for (a, a1), (b, b1) in zip(steps, steps[1:]):
            if z <= b:
                break
        else:
            return z - b + b1, 1.0
        k = (b1 - a1) / (b - a)
        return a1 + (z - a) * k, k

    return of


def lower(p, of):
    drop = lambda z: of(z)[0]
    for face, normals in zip(p.faces, p.normals):
        k = of(sum(p.verts[i].z for i in face) / len(face))[1]
        for i, n in enumerate(normals):
            normals[i] = Vector((n.x, n.y, n.z / k)).normalized()
    for v in p.verts:
        v.z = drop(v.z)
    for s in p.sockets:
        s["at"][2] = round(drop(s["at"][2]), 3)
    for part in p.hinges.values():
        part[2] = round(drop(part[2]), 3)
    for row in p.lights:
        row["at"] = (*row["at"][:2], drop(row["at"][2]))
    p.size = (*p.size[:2], round(drop(p.size[2]), 3))
    for box in p.solids or ():
        box[4] = round(drop(box[4]), 3)


# Machines and cupboards that mostly stand against a wall: the service plates on their back, (x0, z0, x1, z1, y).
REAR = {
    "vend.drink": [(-0.40, 0.20, 0.40, 1.80, 0.44)], "vend.snack": [(-0.40, 0.20, 0.40, 1.80, 0.44)],
    "fridge.1": [(-0.32, 0.18, 0.32, 1.86, 0.35)], "cooler.1": [(-0.15, 0.10, 0.15, 0.80, 0.21)],
    "laundry.2": [(-0.92, 0.16, -0.06, 1.88, 0.39), (0.06, 0.16, 0.92, 1.88, 0.39)],
    "cabinet.power": [(-0.42, 0.20, 0.42, 1.86, 0.30)], "locker.row.2": [(-0.92, 0.20, -0.06, 1.94, 0.30), (0.06, 0.20, 0.92, 1.94, 0.30)],
    "kitchen.run.2": [(-0.90, 0.16, 0.90, 0.80, 0.35), (-0.90, 1.56, 0.90, 2.08, 0.35)], "kitchen.sink.2": [(-0.90, 0.16, 0.90, 0.80, 0.35)],
    "case.wall": [(-0.40, 0.56, 0.40, 2.08, 0.30)], "kitchen.range.2": [(-0.90, 0.16, 0.90, 0.80, 0.40)],
}


# Boxes a body meets and climbs over that follow the shape as it is drawn, metres in the game: (x0, y0, x1, y1, height).
def couch(w, back, high, seat=0.31):
    return [[-w / 2, -0.5, w / 2, back, seat], [-w / 2, back, w / 2, 0.5, high]]


SOLID = {
    "seat.row.2": couch(2, 0.16, 0.78), "seat.row.3": couch(3, 0.16, 0.78), "booth.seat": couch(2, 0.16, 0.95),
    "bed.medical": [[-0.5, -1.1, 0.5, 0.4, 0.6], [-0.5, 0.4, 0.5, 1.1, 1.05]],
    "kitchen.prep.2": [[-1, -0.4, 1, 0.4, 1.05]], "planter.box.1": [[-0.5, -0.5, 0.5, 0.5, 0.72]],
    "planter.box.2": [[-1, -0.5, 1, 0.5, 0.72]], "bench.2": [[-1, -0.4, 1, 0.4, 0.3]], "console.end": [[-0.5, -0.6, 0.5, 0.6, 0.84]],
}


# Kitchens are pale brushed steel in every fitting-out. The metal paint is a mirror: indoors it shows the dark room.
STEEL_PALE = ("kitchen.range.2", "kitchen.prep.2", "kitchen.sink.2", "kitchen.run.2")


def pale_steel(p):
    for i, (slot, pin) in enumerate(zip(p.slots, p.pins)):
        if slot == "metal" and not pin:
            p.slots[i], p.pins[i], p.shades[i] = "primary", "lamp", p.shades[i] * 0.72


def rear(p, x0, z0, x1, z1, y):
    """A finished back: a screwed plate and slots for the warm air, flat, so that it takes no depth."""
    w = x1 - x0
    with p.at(0, y, 0, pi):
        p.plate("metal", -x1, z0, -x0, z1, -0.0015, min(0.05, w * 0.1), shade=0.62, steps=1)
        for x in (-x1 + 0.045, -x0 - 0.045):
            for z in (z0 + 0.045, z1 - 0.045):
                p.plate("dark", x - 0.010, z - 0.010, x + 0.010, z + 0.010, -0.003, 0)
        for i in range(4):
            z = z1 - 0.16 - i * 0.05
            p.plate("dark", -x1 + w * 0.22, z, -x0 - w * 0.22, z + 0.022, -0.003, 0)
        slashes(p, -x1 + w * 0.22, z0 + 0.12, 0.07, -0.003)


def fitting(name, size, note, group, paint="faction"):
    """Declare a piece: size is width, depth, height in metres."""

    def wrap(fn):
        def make(lod=0):
            p = Fitting(name, size, note, group, lod)
            fn(p)
            if not lod:
                for plate in REAR.get(name, ()):
                    rear(p, *plate)
            if name in STEEL_PALE:
                pale_steel(p)
            if not name.startswith(INSIDE):
                seal(p)
            if of := lowered(name):
                lower(p, of)
            if name in SOLID:
                p.solid(*SOLID[name])
            for _ in range(6):  # a lifted surface may meet the next one
                if not part_planes(p, lambda points: triangles(points, tessellate_polygon)):
                    break
            return p

        make.paint, make.group = paint, group
        assert name not in FITTINGS, name
        FITTINGS[name] = make
        return fn

    return wrap


# ---- plan outlines --------------------------------------------------------------------------------
def rect(x, y):
    return [(x[0], y[0]), (x[1], y[0]), (x[1], y[1]), (x[0], y[1])]


def cut_rect(x, y, c):
    return octagon(x[0], y[0], x[1], y[1], c)


def ring(r, n, turn=0.0, centre=(0, 0)):
    return [(centre[0] + r * cos(2 * pi * i / n + turn), centre[1] + r * sin(2 * pi * i / n + turn)) for i in range(n)]


def inset(poly, by):
    """Move edge i of a counter-clockwise outline inwards by by[i] (or one number)."""
    n = len(poly)
    by = [by] * n if isinstance(by, (int, float)) else by
    lines = []
    for i, (a, b) in enumerate(zip(poly, poly[1:] + poly[:1])):
        dx, dy = b[0] - a[0], b[1] - a[1]
        k = hypot(dx, dy)
        dx, dy = dx / k, dy / k
        lines.append((a[0] - dy * by[i], a[1] + dx * by[i], dx, dy))
    out = []
    for i in range(n):
        ax, ay, adx, ady = lines[i - 1]
        bx, by_, bdx, bdy = lines[i]
        det = adx * bdy - ady * bdx
        if abs(det) < 1e-9:
            out.append((bx, by_))
            continue
        t = ((bx - ax) * bdy - (by_ - ay) * bdx) / det
        out.append((ax + adx * t, ay + ady * t))
    return out


# ---- small parts everybody uses -------------------------------------------------------------------
def slashes(p, x, z, h, y, n=3, slot="accent"):
    """The faction's slashes, on a face that looks to -Y. x, z is the lower left."""
    w = h * 0.42
    for i in range(n):
        a = x + i * w * 1.55
        p.flat(slot, [(a, z), (a + w, z), (a + w + h * 0.5, z + h), (a + h * 0.5, z + h)], 0, y)


def medmark(p, x, z, r, y, lit=True):
    """The station's medical mark, approved by the owner on 2026-12-23: a diamond above an open V, half width r.
    It stands instead of any cross. Numbers from the item models lane; do not redraw, stretch or turn it."""
    with p.pin("mark"):
        for q in ([(-1.0, 0.2), (0.0, -0.9), (0.0, -0.33), (-0.48, 0.2)], [(0.0, -0.9), (1.0, 0.2), (0.48, 0.2), (0.0, -0.33)],
                  [(0.0, 0.08), (0.42, 0.5), (0.0, 0.92), (-0.42, 0.5)]):
            p.flat("emit_a" if lit else "accent", [(x + r * a, z + r * b) for a, b in q], 0, y)


def ticks(p, x, z, w, h, y):
    """Yellow hazard ticks, the same in every faction."""
    with p.pin("safety"):
        n = max(2, int(w / (h * 1.15)))
        s = w / n
        for i in range(n):
            a = x + i * s
            p.flat("primary", [(a, z), (a + s * 0.5, z), (a + s * 0.5 + h * 0.5, z + h), (a + h * 0.5, z + h)], 0, y)


def panel(p, slot, x0, z0, x1, z1, y, cut=0.05, thick=0.03, bevel=0.012, shade=1.0, seg=1):
    """A bolted plate standing `thick` proud of a face at y."""
    armour(p, slot, x0, z0, x1, z1, cut, y, y - thick, bevel, seg, shade)


def studs(p, points, y, r=0.014):
    with p.fine():
        bolts(p, points, y, r)


def screen(p, x, z, w, h, y, kind="list"):
    """A blue picture on a face that looks to -Y. Emission only: no texture."""
    e = y - 0.002
    p.plate("emit_a", x, z, x + w, z + h, y, min(w, h) * 0.05, shade=0.10)
    box = lambda a, b, c, d, s=0.8: p.plate("emit_a", x + w * a, z + h * b, x + w * c, z + h * d, e, 0, shade=s)
    if kind == "system":
        box(0.04, 0.90, 0.20, 0.945, 0.45)
    elif kind != "logo":
        box(0.06, 0.84, 0.50, 0.91, 1.0)
    if kind == "list":
        for i in range(5):
            box(0.06, 0.68 - i * 0.13, 0.12, 0.74 - i * 0.13, 0.9)
            box(0.17, 0.68 - i * 0.13, 0.80 - (i * 37 % 5) * 0.07, 0.74 - i * 0.13, 0.45)
    elif kind == "chart":
        pts = [(0.08, 0.2), (0.24, 0.42), (0.4, 0.34), (0.58, 0.62), (0.76, 0.5), (0.92, 0.7)]
        for a, b in zip(pts, pts[1:]):
            p.flat("emit_a", [(x + w * a[0], z + h * (a[1] - 0.02)), (x + w * b[0], z + h * (b[1] - 0.02)),
                              (x + w * b[0], z + h * (b[1] + 0.025)), (x + w * a[0], z + h * (a[1] + 0.025))], 0, e)
        for i in range(6):
            box(0.08 + i * 0.145, 0.08, 0.17 + i * 0.145, 0.10 + 0.05 * (i * 5 % 4), 0.35)
    elif kind == "map":
        for a, b, c, d in ((0.08, 0.3, 0.30, 0.7), (0.33, 0.12, 0.52, 0.5), (0.33, 0.55, 0.70, 0.72), (0.56, 0.12, 0.92, 0.5), (0.74, 0.55, 0.92, 0.72)):
            box(a, b, c, d, 0.32)
    elif kind == "system":
        # Few and bold: seen from the ceiling of the room, a thin line is less than a dot wide.
        c, tall = (x + w * 0.5, z + h * 0.46), h * 0.88 / w
        put = lambda r, a: (c[0] + r * w * cos(a), c[1] + r * w * tall * sin(a))
        orbits = ((0.13, 0.9, 0.030, "emit_a"), (0.23, 3.7, 0.045, "emit_a"), (0.335, 5.4, 0.040, "emit_b"), (0.445, 0.45, 0.060, "emit_a"))
        n = 14 if p.lod else 40
        for r, at, _, _ in orbits:
            k = 0.013 / r / 2
            for i in range(n):
                a, b = 2 * pi * i / n, 2 * pi * (i + 1) / n
                p.flat("emit_a", [put(r * (1 - k), a), put(r * (1 + k), a), put(r * (1 + k), b), put(r * (1 - k), b)], 0, e, shade=0.42)
        # The way already gone shines behind each planet.
        for r, at, size, slot in orbits:
            for i in range(5):
                a, b, k = at - 0.13 * (i + 1), at - 0.13 * i, 0.013 / r / 2
                p.flat(slot, [put(r * (1 - k), a), put(r * (1 + k), a), put(r * (1 + k), b), put(r * (1 - k), b)], 0, e - 0.0015, shade=0.58 - i * 0.07)
            p.flat("emit_a", ring(h * size * 1.55, 18, 0, put(r, at)), 0, e - 0.003, shade=0.10)
            p.flat(slot, ring(h * size, 16, 0, put(r, at)), 0, e - 0.0045, shade=0.85 if slot == "emit_a" else 1.0)
        p.flat("emit_b", ring(h * 0.115, 20, 0, c), 0, e, shade=0.35)
        p.flat("emit_b", ring(h * 0.080, 20, 0, c), 0, e - 0.0015)
    elif kind == "orbit":
        for r in (0.16, 0.27, 0.38):
            n = 12 if p.lod else 28
            c = (x + w * 0.5, z + h * 0.45)
            q = [(c[0] + r * w * cos(2 * pi * i / n), c[1] + r * h * 0.9 * sin(2 * pi * i / n)) for i in range(n)]
            k = 1 + 0.012 / r
            for i in range(n):
                j = (i + 1) % n
                o = lambda s: (c[0] + (s[0] - c[0]) * k, c[1] + (s[1] - c[1]) * k)
                p.flat("emit_a", [q[i], q[j], o(q[j]), o(q[i])], 0, e, shade=0.55)
        p.flat("emit_b", ring(min(w, h) * 0.09, 14, 0, (x + w * 0.5, z + h * 0.45)), 0, e)
        for r, a in ((0.16, 0.9), (0.27, 2.8), (0.38, 5.1)):
            p.flat("emit_a", ring(min(w, h) * 0.03, 8, 0, (x + w * (0.5 + r * cos(a)), z + h * (0.45 + 0.9 * r * sin(a)))), 0, e)
    elif kind == "logo":
        p.flat("emit_a", ring(h * 0.17, 16, 0, (x + w * 0.5, z + h * 0.5)), 0, e, shade=0.9)
        box(0.3, 0.2, 0.7, 0.25, 0.5)


# The large screens on the walls: a deep case on two arms, its lower edge over 1 m from the floor.
# The glass (x, z, w, h) of the two widest is the same, so that one picture or page of the game fits on either.
GLASS = -1.88, 1.19, 3.76, 1.78
GLASS_2 = -1.08, 1.35, 2.16, 1.215


def wall_case(p, back, glass=GLASS, out=0.305, gap=0.105, arm=0.20, cable=True):
    """The case behind a dark glass with its arms and its cable. `back` is the wall, `out` how far the rim behind the
    glass stands from it, `gap` the air behind the case. Returns where the glass lies."""
    face, skin = back - out, back - gap
    x, z, w, h = glass
    top, half, run = z + h, w / 2 + 0.12, min(0.52, h * 0.3)
    # Two arms carry it, a hand's breadth off the wall. From above one sees them, and the gap.
    for s in (-1, 1):
        at = s * half * 0.56
        p.box("dark", (at - 0.17, at + 0.17), (back - 0.022, back), (z + 0.25, top + arm), 0.008, skip="b", shade=1.7)
        for a in (-0.11, 0.11):
            p.box("metal", (at + a - 0.028, at + a + 0.028), (skin - 0.03, back - 0.015), (z + 0.32, top + arm - 0.055), 0.010, 1, STEEL)
        studs(p, [(at + a, top + arm - 0.035) for a in (-0.13, 0.0, 0.13)], back - 0.022, 0.015)
    p.prism("metal", octagon(-half, z - 0.13, half, top + 0.10, 0.17), face + 0.035, skin, "y", 0.022, 1, GRAPHITE * 1.5)
    # A line of light on the wall round its back, in the light of the room: that is what shows from steep above that it
    # hangs free. Narrow at the sides, where the next screen is 5 cm away.
    a, b = (octagon(-half - n, z - 0.13 - g, half + n, top + 0.10 + g, 0.17 + g * 0.6) for g, n in ((-0.05, -0.05), (0.032, 0.012)))
    for k in range(8):
        p.flat("emit_a", [a[k], a[(k + 1) % 8], b[(k + 1) % 8], b[k]], 0, back - 0.004)
    # The rim before the glass stands proud, in the colour of the room; its corners are bolted.
    for s in (-1, 1):
        rim = [(-0.40, -0.13), (-0.17, -0.13), (0, 0.04), (0, run), (-0.09, run - 0.08), (-0.09, 0.02), (-0.14, -0.03), (-0.30, -0.03)]
        for end in ([(s * (half + a), z + c) for a, c in rim], [(s * (half + a), top - 0.015 - c) for a, c in rim]):
            p.prism("primary", end, face - 0.030, face + 0.045, "y", 0.012, 1)
        studs(p, [(s * (half - 0.045), z + run - 0.16), (s * (half - 0.045), top - run + 0.145)], face - 0.030, 0.013)
    p.prism("dark", octagon(x - 0.025, z - 0.025, x + w + 0.025, top + 0.025, 0.05), face - 0.004, face + 0.04, "y", 0.005, 1, 0.7)
    # The lip under the glass: lamp bar, slashes and the small light that says it is on.
    bar_lamp(p, -half * 0.275, half * 0.275, z - 0.082, face + 0.036, 0.030)
    slashes(p, half * 0.43, z - 0.112, 0.055, face + 0.0345, 4)
    with p.fine():
        p.cylinder_front("emit_b", -half * 0.43, z - 0.082, 0.014, face + 0.036, 0.010, 8)
        for i in range(5):
            a = -half * 0.66 - 0.10 + i * 0.07
            p.box("dark", (a, a + 0.04), (face + 0.028, face + 0.04), (z - 0.105, z - 0.06), 0, skip="b", shade=0.5)
    # Its long sides are not bare: a groove runs round the middle of the case.
    for s in (-1, 1):
        p.box("dark", (min(s * half, s * (half + 0.004)), max(s * half, s * (half + 0.004))), (skin - 0.075, skin - 0.055), (z + 0.10, top - 0.13), 0, shade=0.5)
    # Warm air leaves at the top, where the camera of the game looks.
    groups = int(2 * half - 0.4)
    for a in (i + 0.02 - groups / 2 for i in range(groups)):
        for i in range(7):
            p.box("dark", (a + i * 0.145, a + 0.09 + i * 0.145), (face + 0.060, skin - 0.022), (top + 0.09, top + 0.104), 0, skip="d", shade=0.4)
    # The cable runs down to its box on the wall, or straight into it.
    c = half * 0.68
    down = [(c, back - 0.045, z - 0.36), (c, back - 0.045, 0.60)] if cable else [(c, back - 0.01, z - 0.27)]
    p.tube("dark", fillet([(c, skin - 0.02, z - 0.06), (c, skin - 0.02, z - (0.24 if cable else 0.18)), *down], 0.05), 0.022, 7, shade=1.5)
    if cable:
        p.box("metal", (c - 0.15, c + 0.15), (back - 0.085, back), (0.36, 0.62), 0.014, 1, GRAPHITE * 1.5, skip="b")
        p.box("emit_b", (c - 0.085, c + 0.085), (back - 0.09, back - 0.08), (0.555, 0.575), 0, skip="b")
        studs(p, [(c + a, 0.40) for a in (-0.11, 0.11)], back - 0.085, 0.012)
    # The glass itself is dark and flat. What the game shows lies just before it.
    y = face - 0.006
    p.plate("dark", x, z, x + w, top, y, min(w, h) * 0.05, shade=0.35)
    p.socket("screen", 0, y - 0.017, z + h / 2, [w, h])
    p.solid()
    return y


def feet(p, x, y, w=0.07, h=0.05, slot="dark"):
    for a in x:
        for b in y:
            p.box(slot, (a - w / 2, a + w / 2), (b - w / 2, b + w / 2), (0, h), 0, skip="du")


def handle(p, x0, x1, z, y, slot="metal"):
    with p.fine():
        p.tube(slot, [(x0, y, z), (x0, y - 0.035, z), (x1, y - 0.035, z), (x1, y, z)], 0.009, 5)


def strip(p, slot, a, b, z, h, out=0.0, shade=1.0):
    """A thin glowing band on a plan edge, `out` metres in front of it."""
    with p.edge(a, b):
        n = hypot(b[0] - a[0], b[1] - a[1])
        p.face(slot, [(0, -out, z), (n, -out, z), (n, -out, z + h), (0, -out, z + h)], shade=shade)
