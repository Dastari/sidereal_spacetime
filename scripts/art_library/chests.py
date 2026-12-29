"""What a rock may hide and a lost ship leaves: a strongbox, and a crystal chest for the better finds (#2797).

blender -b --factory-startup --python-exit-code 1 -P scripts/art_library/chests.py [-- OUT_DIR]

Both keep the place and the ways of the crate before them: 2.1 m wide, 1.4 m deep, the lid turns about its
back edge at 0.8 m. `crate-lid` is the lid, `crate-inside` is only seen when it is open. The game draws two
materials: `chest` with its colours in the corners, and `glow` for what gives light by itself.
"""

import sys
from math import atan2, cos, pi, sin, tau
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).parent))
from freight import ALONG, FRONT, UP, Case, Finish, inset, oct  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "assets/runtime/mining/r002"
if "--" in sys.argv:
    OUT = Path(sys.argv[sys.argv.index("--") + 1])
SEAM = 0.8
INK, SLATE, IRON, STEEL = map(Finish, ("0b0f1d", "1b2338", "333f58", "a9b7c8"))
AMBER, GOLD, DEEP, WHITE = map(Finish, ("ff9a00", "f2b21c", "b8720a", "f4f6f8"))
EMERALD, LEAF = map(Finish, ("0fd46a", "08a04e"))
LIGHT, GREEN_LIGHT = Finish("ffb21a"), Finish("2cff7e")
GLOW = {LIGHT, GREEN_LIGHT}


class Chest(Case):
    def gem(self, color, center, size, axis=UP, low=0.0):
        """A cut stone: a girdle with eight corners, slanted facets and a flat table."""
        w, d, h = size
        ring = lambda k, z: [(x * k, y * k, z) for x, y in oct(w, d, min(w, d) * 0.3)]  # noqa: E731
        self.loft(center, [ring(0.94, low), ring(1, h * 0.18), ring(0.78, h * 0.68), ring(0.46, h)], [color] * 5, axis)

    def spike(self, color, center, radius, length, axis):
        """A crystal that has grown: six sides and a point beside the middle."""
        ring = lambda k, z: [(radius * k * cos(i * tau / 6), radius * k * sin(i * tau / 6), z) for i in range(6)]  # noqa: E731
        self.loft(center, [ring(0.8, 0), ring(1, length * 0.55), ring(0.12, length)], [color] * 4, axis)

    def save(self, name, both):
        """One object for each of the two materials."""
        for glow in (False, True):
            keep = {i for i, c in enumerate(self.paint) if (c in GLOW) == glow}
            if not keep:
                continue
            mesh = bpy.data.meshes.new(name)
            mesh.from_pydata(self.vertices, [], self.faces)
            colors = mesh.color_attributes.new(name="Finish", type="BYTE_COLOR", domain="CORNER")
            self.shades = []
            self.patina(mesh, colors)
            for i in self.smooth:
                mesh.polygons[i].use_smooth = True
            mesh.materials.append(both[glow])
            obj = bpy.data.objects.new(name, mesh)
            bpy.context.collection.objects.link(obj)
            mesh.uv_layers.remove(mesh.uv_layers[0])
            shape = bmesh.new()
            shape.from_mesh(mesh)
            shape.faces.ensure_lookup_table()
            bmesh.ops.delete(shape, geom=[shape.faces[i] for i in range(len(self.paint)) if i not in keep], context="FACES")
            shape.to_mesh(mesh)
            shape.free()


def shell(m, color, outline, x0, x1, bevel=0.02):
    """A piece of the width with this outline: depth to the back, height."""
    m.prism(color, ((x0 + x1) / 2, 0, 0), outline, x1 - x0, bevel, ALONG)


def grip(m, x, z):
    """A heavy bail handle on an end."""
    s = 1 if x > 0 else -1
    for y in (-0.24, 0.24):
        m.plate(IRON, (x, y, z), (0.09, 0.09, 0.12), 0.02, 0.012)
    m.plate(AMBER, (x + s * 0.035, 0, z - 0.01), (0.05, 0.44, 0.06), 0.012, 0.012)


def strongbox():
    """A safe that somebody can carry: slanted armour, corners of steel, one lock and one line of light."""
    body, lid, inside = (Chest() for _ in range(3))
    # Wide at the seam and narrow at the foot.
    low = [(-0.5, 0.06), (0.56, 0.06), (0.66, 0.3), (0.66, SEAM - 0.02), (-0.64, SEAM - 0.02), (-0.64, 0.3)]
    shell(body, SLATE, low, -0.98, 0.98, 0.025)
    shell(body, INK, [(-0.46, 0), (0.5, 0), (0.5, 0.1), (-0.46, 0.1)], -0.8, 0.8, 0.012)
    guard = [(-0.55, 0.02), (0.6, 0.02), (0.7, 0.29), (0.7, SEAM - 0.05), (-0.68, SEAM - 0.05), (-0.68, 0.29)]
    for s in (-1, 1):
        a, b = sorted((s * 0.79, s * 1.05))
        shell(body, STEEL, guard, a, b, 0.03)
        shell(body, IRON, [(y * 1.02, z if z < 0.2 else z - 0.12) for y, z in guard], *sorted((s * 0.86, s * 0.95)), 0.012)
        grip(body, s * 1.075, 0.5)
        # Slanted plates on the front between the guards and the lock.
        body.prism(AMBER, (s * 0.52, -0.655, 0), [(-0.2, 0.36), (0.2, 0.36), (0.2, 0.7), (-0.2, 0.7)], 0.05, 0.012, FRONT)
        for k in range(3):
            body.plate(INK, (s * 0.52, -0.682, 0.44 + 0.09 * k), (0.3, 0.04, 0.012), 0.012, 0, FRONT)
        body.prism(IRON, (s * 0.4, 0.675, 0), [(-0.28, 0.34), (0.28, 0.34), (0.28, 0.7), (-0.28, 0.7)], 0.05, 0.012, FRONT)
    # The line of light all round the seam, set back.
    body.plate(LIGHT, (0, 0.01, SEAM - 0.012), (1.9, 1.27, 0.03), 0.02)
    # The lock: a dark collar, a ring of steel and the light in the middle.
    body.plate(IRON, (0, -0.665, 0.5), (0.5, 0.5, 0.07), 0.13, 0.015, FRONT)
    body.lathe((0, -0.69, 0.5), [(0.19, -0.04, INK), (0.19, 0.02, INK), (0.16, 0.035, STEEL), (0.11, 0.035, STEEL), (0.1, 0.012, INK), (0.001, 0.012, INK)], FRONT, 16)
    body.lathe((0, -0.7, 0.5), [(0.075, 0, LIGHT), (0.075, 0.034, LIGHT), (0.05, 0.045, LIGHT)], FRONT, 12)
    for i in range(3):
        turn = FRONT @ Matrix.Rotation(i * tau / 3 + pi / 2, 3, "Z")
        body.plate(AMBER, Vector((0, -0.727, 0.5)) + turn @ Vector((0.135, 0, 0)), (0.075, 0.035, 0.014), 0, 0.004, turn)

    high = [(-0.65, SEAM + 0.015), (0.67, SEAM + 0.015), (0.67, SEAM + 0.12), (0.47, SEAM + 0.3), (-0.4, SEAM + 0.3), (-0.65, SEAM + 0.12)]
    shell(lid, SLATE, high, -0.98, 0.98, 0.025)
    cap = [(-0.69, SEAM + 0.03), (0.71, SEAM + 0.03), (0.71, SEAM + 0.13), (0.49, SEAM + 0.335), (-0.42, SEAM + 0.335), (-0.69, SEAM + 0.13)]
    for s in (-1, 1):
        shell(lid, STEEL, cap, *sorted((s * 0.79, s * 1.05)), 0.03)
        shell(lid, IRON, [(y * 1.02, z + (0.012 if z > 0.95 else 0)) for y, z in cap], *sorted((s * 0.86, s * 0.95)), 0.012)
        # Plates on the top and a dark channel between them.
        lid.prism(AMBER, (s * 0.42, 0.035, SEAM + 0.305), oct(0.6, 0.72, 0.09), 0.05, 0.014)
        lid.prism(INK, (s * 0.42, 0.035, SEAM + 0.33), oct(0.4, 0.5, 0.06), 0.012, 0)
        for k in (-1, 0, 1):
            lid.plate(IRON, (s * 0.42 + 0.12 * k, 0.035, SEAM + 0.335), (0.06, 0.42, 0.02), 0.01, 0.005)
    lid.plate(IRON, (0, 0.035, SEAM + 0.31), (0.15, 0.8, 0.06), 0.02, 0.014)
    lid.plate(LIGHT, (0, 0.035, SEAM + 0.345), (0.045, 0.56, 0.02), 0.01)
    # The hasp over the lock.
    lid.prism(STEEL, (0, -0.7, 0), [(-0.13, SEAM - 0.04), (0.13, SEAM - 0.04), (0.17, SEAM + 0.02), (0.17, SEAM + 0.13), (-0.17, SEAM + 0.13), (-0.17, SEAM + 0.02)], 0.07, 0.014, FRONT)
    lid.plate(AMBER, (0, -0.74, SEAM + 0.06), (0.2, 0.035, 0.012), 0.01, 0, FRONT)
    # Hinges.
    for x in (-0.5, 0.5):
        lid.plate(STEEL, (x, 0.69, SEAM + 0.05), (0.24, 0.12, 0.12), 0.02, 0.018)
    lid.plate(IRON, (0, 0.01, SEAM + 0.008), (1.5, 1.0, 0.02), 0.1, 0.006)
    furnish(inside, SLATE, AMBER, 0.88, 0.54)
    return body, lid, inside


def furnish(m, dark, bright, w, d, floor=None):
    """Goods in padding. What is really in there only the server knows."""
    z = SEAM - 0.002
    if floor:
        m.prism(INK, (0, 0, z + 0.006), floor, 0.03, 0.004)
    else:
        m.plate(INK, (0, 0.01, z), (2 * w, 2 * d, 0.02))
    m.plate(dark, (0.42 - w, 0, z + 0.04), (0.6 if w > 0.8 else 0.42, 0.8, 0.08), 0.06, 0.02)
    m.plate(STEEL, (0.42 - w, 0, z + 0.09), (0.34, 0.12, 0.04), 0.03, 0.01)
    places = 4 if w > 0.8 else 3
    m.plate(IRON, (w - 0.09 - 0.107 * places, -0.24, z + 0.05), (0.215 * places, 0.34, 0.1), 0.05, 0.02)
    for k in range(places):
        m.lathe((w - 0.23 - 0.19 * k, -0.24, z + 0.11), [(0.07, 0, bright), (0.07, 0.05, bright), (0.045, 0.075, STEEL)], UP, 10)
    if w > 0.8:
        m.plate(STEEL, (w - 0.75, 0.24, z + 0.04), (0.4, 0.36, 0.07), 0.05, 0.02)
    m.plate(bright, (w - 0.29, 0.24, z + 0.05), (0.38, 0.36, 0.1), 0.06, 0.02)


def octagon(k=0.0):
    """The plan of the crystal chest, `k` further in."""
    return inset(oct(2.02, 1.36, 0.34), k) if k else oct(2.02, 1.36, 0.34)


def taper(m, color, low, high, z0, z1, bevel=0.015):
    """Slanted sides between two outlines from above."""
    ring = lambda line, z: [(*p, z) for p in line]  # noqa: E731
    m.loft((0, 0, 0), [ring(inset(low, bevel), z0), ring(low, z0 + bevel), ring(high, z1 - bevel), ring(inset(high, bevel), z1)], [color] * 5, UP)


def crystal():
    """An eight-sided case of white porcelain with thin gold, and the crystal grows out of its lid."""
    body, lid, inside = (Chest() for _ in range(3))
    # A dark foot, a flared base, dark walls and on every side a plate with a cut stone.
    taper(body, INK, octagon(0.2), octagon(0.14), 0, 0.1)
    taper(body, WHITE, octagon(0.14), octagon(0), 0.08, 0.24, 0.02)
    body.prism(GOLD, (0, 0, 0.255), octagon(0.02), 0.04, 0.008)
    body.prism(INK, (0, 0, 0.495), octagon(0.09), 0.53, 0.01)
    body.prism(GOLD, (0, 0, SEAM - 0.05), octagon(0.02), 0.04, 0.008)
    line = octagon(0.05)
    for i in range(8):
        a, b = Vector(line[i]), Vector(line[(i + 1) % 8])
        middle, along = (a + b) / 2, (b - a).normalized()
        body.turn = Matrix.Rotation(-Vector((1, 0)).angle_signed(along), 3, "Z")
        here, back, _ = body.turn.inverted() @ Vector((*middle, 0))
        long = (b - a).length
        for x, w in ((-0.32, 0.56), (0.32, 0.56)) if long > 1 else ((0, long - 0.1),):
            x += here
            body.prism(WHITE, (x, back - 0.005, 0.5), oct(w, 0.38, 0.08), 0.07, 0.018, FRONT)
            tall = 0.24
            body.prism(GOLD, (x, back - 0.043, 0.5), oct(w * 0.62, tall + 0.05, 0.07), 0.016, 0.005, FRONT)
            body.gem(EMERALD, (x, back - 0.048, 0.5), (w * 0.62 - 0.05, tall, 0.05), FRONT)
            if long > 1:
                for s in (-1, 1):
                    body.plate(GOLD, (x + s * w * 0.41, back - 0.042, 0.5), (0.022, 0.2, 0.012), 0, 0, FRONT)
        # A slim light on every edge between the plates.
        body.turn = UP
        out = Vector((*a, 0)).normalized()
        body.plate(GREEN_LIGHT, (a.x - out.x * 0.012, a.y - out.y * 0.012, 0.5), (0.05, 0.05, 0.34), 0.012)
    body.prism(GREEN_LIGHT, (0, 0, SEAM - 0.015), octagon(0.1), 0.03, 0)

    taper(lid, WHITE, octagon(0), octagon(0.12), SEAM + 0.005, SEAM + 0.17, 0.02)
    lid.prism(GOLD, (0, 0, SEAM + 0.175), octagon(0.15), 0.03, 0.008)
    lid.prism(INK, (0, 0, SEAM + 0.18), octagon(0.19), 0.035, 0.006)
    # The crystal in its bed: one great point, and smaller ones that lean away from it.
    bed = oct(0.98, 0.62, 0.2)
    lid.ring(WHITE, (0, 0, SEAM + 0.225), bed, inset(bed, 0.09), 0.09, 0.018)
    lid.ring(GOLD, (0, 0, SEAM + 0.262), inset(bed, 0.025), inset(bed, 0.065), 0.03, 0.006)
    z = SEAM + 0.19
    lid.spike(GREEN_LIGHT, (0, 0.02, z), 0.135, 0.5, Matrix.Rotation(0.1, 3, "Y"))
    for x, y, r, h, tilt, way in (
        (-0.17, -0.03, 0.095, 0.36, 0.4, pi),
        (0.18, 0.0, 0.1, 0.4, 0.38, 0),
        (0.06, -0.15, 0.075, 0.27, 0.5, -1.3),
        (-0.07, 0.17, 0.08, 0.31, 0.42, 1.8),
        (-0.31, 0.08, 0.06, 0.2, 0.62, 2.8),
        (0.32, -0.09, 0.06, 0.21, 0.62, -0.3),
        (0.2, 0.15, 0.055, 0.2, 0.55, 0.9),
        (-0.22, -0.15, 0.055, 0.18, 0.55, -2.4),
    ):
        lean = Matrix.Rotation(way, 3, "Z") @ Matrix.Rotation(tilt, 3, "Y")
        lid.spike(EMERALD if h > 0.25 else LEAF, (x, y, z), r, h, lean)
    # Four prongs of gold that hold it.
    for sx in (-1, 1):
        for sy in (-1, 1):
            foot = Vector((sx * 0.4, sy * 0.24, SEAM + 0.33))
            turn = Matrix.Rotation(atan2(-foot.y, -foot.x), 3, "Z")
            lid.plate(GOLD, foot, (0.05, 0.085, 0.24), 0.012, 0.008, turn @ Matrix.Rotation(0.5, 3, "Y"))
            # A cut stone in every corner of the lid.
            at = (sx * 0.68, sy * 0.33, SEAM + 0.195)
            flat = Matrix.Rotation(sx * sy * -0.5, 3, "Z")
            lid.prism(GOLD, at, oct(0.2, 0.2, 0.06), 0.03, 0.007, flat)
            lid.gem(EMERALD, Vector(at) + Vector((0, 0, 0.012)), (0.145, 0.145, 0.05), flat)
    # The clasp, and the hinges behind.
    lid.prism(WHITE, (0, -0.69, SEAM + 0.03), oct(0.26, 0.2, 0.06), 0.06, 0.014, FRONT)
    lid.gem(GREEN_LIGHT, (0, -0.72, SEAM + 0.03), (0.12, 0.09, 0.035), FRONT)
    for x in (-0.36, 0.36):
        lid.plate(GOLD, (x, 0.68, SEAM + 0.03), (0.2, 0.1, 0.09), 0.02, 0.014)
    lid.prism(INK, (0, 0, SEAM + 0.002), octagon(0.1), 0.02, 0.004)
    lid.prism(SLATE, (0, 0, SEAM - 0.01), octagon(0.2), 0.016, 0.003)
    furnish(inside, WHITE, GOLD, 0.72, 0.5, octagon(0.15))
    for x, y, r, h in ((0.42, 0.24, 0.08, 0.2), (0.52, 0.16, 0.055, 0.14), (0.34, 0.3, 0.05, 0.15), (0.53, 0.32, 0.055, 0.12)):
        inside.spike(EMERALD, (x, y, SEAM + 0.09), r, h, UP)
    return body, lid, inside


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, build in (("strongbox", strongbox), ("crystal-chest", crystal)):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        both = [bpy.data.materials.new(n) for n in ("chest", "glow")]
        for m in both:
            m.use_nodes = True
            color = m.node_tree.nodes.new("ShaderNodeVertexColor")
            color.layer_name = "Finish"
            m.node_tree.links.new(color.outputs["Color"], m.node_tree.nodes["Principled BSDF"].inputs["Base Color"])
        parts = build()
        for part, what in zip(parts, ("crate-body", "crate-lid", "crate-inside"), strict=True):
            part.save(what, both)
        print("BUILT", name, *(sum(len(f) - 2 for f in p.faces) for p in parts), flush=True)
        bpy.ops.export_scene.gltf(filepath=str(OUT / (name + ".glb")), export_format="GLB", export_animations=False)


main()
