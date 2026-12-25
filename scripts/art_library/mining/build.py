"""What asteroid mining leaves floating in space: pieces of ore, and the crate that some rocks hide.

blender -b --python-exit-code 1 -P scripts/art_library/mining/build.py [-- OUT_DIR]

ore-chunks.glb  Three broken lumps on the voxel grid of the asteroids (`lump-a` to `-c`) and one crust for every
                ore (`crust-iron`, ...), so that a piece can be told by its shape as well as by its colour. The materials
                are only `rock` and `vein`: the game paints them (`packages/render/src/mining/looks.ts`).
loot-crate.glb  A sealed crate that has been out there for long. `crate-lid` turns about its hinge, `crate-lamp` blinks,
                `crate-inside` is only seen with the lid open. The materials are slots of the ship paints.
"""

from math import cos, pi, radians, sin
from pathlib import Path
from random import Random
import sys

import bpy
from mathutils import Euler, Matrix, Vector, noise

OUT = Path(sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "assets/runtime/mining/r001")
OUT.mkdir(parents=True, exist_ok=True)


def fresh():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name):
    return bpy.data.materials.get(name) or bpy.data.materials.new(name)


class Part:
    """Faces with a material and a shade; exported flat, one object."""

    def __init__(self):
        self.verts, self.faces, self.mats, self.shades = [], [], [], []

    def face(self, points, mat, shade=1.0):
        start = len(self.verts)
        self.verts.extend(tuple(p) for p in points)
        self.faces.append(tuple(range(start, start + len(points))))
        self.mats.append(mat)
        self.shades.append(shade if isinstance(shade, (list, tuple)) else [shade] * len(points))

    def loft(self, rings, mats, at=Matrix.Identity(4), shades=None):
        """Closed stack of rings with the same number of corners, bottom first."""
        rings = [[at @ Vector(p) for p in ring] for ring in rings]
        n = len(rings[0])
        shades = shades or [1.0] * (len(rings) + 1)
        self.face(list(reversed(rings[0])), mats[0], shades[0])
        for i, (low, high) in enumerate(zip(rings, rings[1:])):
            for j in range(n):
                k = (j + 1) % n
                mat = mats[i + 1]
                self.face([low[j], low[k], high[k], high[j]], mat[j % len(mat)] if isinstance(mat, list) else mat, shades[i + 1])
        self.face(rings[-1], mats[-1], shades[-1])

    def block(self, lo, hi, mat, at=Matrix.Identity(4), bevel=0.0, shade=1.0, top=None):
        """A box whose edges are cut off by `bevel`."""
        x0, y0, z0 = lo
        x1, y1, z1 = hi
        b = min(bevel, (x1 - x0) / 2.01, (y1 - y0) / 2.01, (z1 - z0) / 2.01)

        def ring(z, inset):
            a, c = x0 + inset, x1 - inset
            d, e = y0 + inset, y1 - inset
            k = b * 0.9
            if not b:
                return [(a, d, z), (c, d, z), (c, e, z), (a, e, z)]
            return [(a + k, d, z), (c - k, d, z), (c, d + k, z), (c, e - k, z), (c - k, e, z), (a + k, e, z), (a, e - k, z), (a, d + k, z)]

        if b:
            self.loft([ring(z0, b), ring(z0 + b, 0), ring(z1 - b, 0), ring(z1, b)], [mat, mat, mat, mat, top or mat], at, [shade * 0.7, shade * 0.8, shade, shade * 1.25, shade * 1.05])
        else:
            self.loft([ring(z0, 0), ring(z1, 0)], [mat, mat, top or mat], at, [shade * 0.8, shade, shade])

    def object(self, name, pivot=(0, 0, 0)):
        mesh = bpy.data.meshes.new(name)
        pivot = Vector(pivot)
        mesh.from_pydata([Vector(v) - pivot for v in self.verts], [], self.faces)
        names = list(dict.fromkeys(self.mats))
        for mat in names:
            mesh.materials.append(material(mat))
        colour = mesh.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
        for face, mat, shade in zip(mesh.polygons, self.mats, self.shades):
            face.material_index = names.index(mat)
            for loop, value in zip(face.loop_indices, shade):
                # The file holds 0 to 1: half of the shade.
                colour.data[loop].color = (value / 2, value / 2, value / 2, 1)
        mesh.color_attributes.active_color = colour
        mesh.color_attributes.render_color_index = 0
        mesh.validate()
        obj = bpy.data.objects.new(name, mesh)
        obj.location = pivot
        bpy.context.collection.objects.link(obj)
        tris = sum(len(f) - 2 for f in self.faces)
        print(f"{name}: {tris} triangles")
        return obj


def save(name):
    bpy.ops.export_scene.gltf(
        filepath=str(OUT / name), export_format="GLB", export_animations=False, export_yup=True,
        export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_active_vertex_color_when_no_material=True,
    )


# ---------------------------------------------------------------------------------------------- pieces of ore
CELL = 0.2
SIDES = [((1, 0, 0), 0), ((-1, 0, 0), 0), ((0, 1, 0), 1), ((0, -1, 0), 1), ((0, 0, 1), 2), ((0, 0, -1), 2)]


def lump(name, seed, size):
    """A broken block of rock: cells of the voxel grid, a band of ore through it, faces joined where they can be."""
    rng = Random(seed)
    nx, ny, nz = size
    off = Vector((seed * 3.7, seed * 1.9, 0.3))
    keep = set()
    for x in range(nx):
        for y in range(ny):
            for z in range(nz):
                p = Vector(((x + 0.5) / nx * 2 - 1, (y + 0.5) / ny * 2 - 1, (z + 0.5) / nz * 2 - 1))
                if p.length + 0.55 * noise.noise(p * 1.7 + off) < 1.02 and p.x * 0.7 + p.y * 0.4 + 0.3 * noise.noise(p * 3 + off) < 0.74:
                    keep.add((x, y, z))
    start = min(keep, key=lambda c: abs(c[0] - nx / 2) + abs(c[1] - ny / 2) + abs(c[2] - nz / 2))
    seen, todo = set(), [start]
    while todo:
        c = todo.pop()
        if c in seen or c not in keep:
            continue
        seen.add(c)
        todo += [tuple(a + b for a, b in zip(c, d)) for d, _ in SIDES]
    keep = seen
    tilt = rng.uniform(-0.5, 0.5)

    def ore(c):
        t = c[2] + tilt * (c[0] - nx / 2) + 0.35 * (c[1] - ny / 2) - nz * 0.52
        return abs(t) < 0.62

    part = Part()
    for d, axis in SIDES:
        u, v = [(1, 2), (2, 0), (0, 1)][axis]
        layers = {}
        for c in keep:
            if tuple(a + b for a, b in zip(c, d)) not in keep:
                layers.setdefault(c[axis], {})[(c[u], c[v])] = (ore(c), int(rng.random() * 3))
        for layer, cells in layers.items():
            while cells:
                (a, b), kind = min(cells.items())
                w = h = 1
                while cells.get((a + w, b), (None,))[0] == kind[0] and w < 3:
                    w += 1
                while h < 3 and all(cells.get((a + i, b + h), (None,))[0] == kind[0] for i in range(w)):
                    h += 1
                for i in range(w):
                    for j in range(h):
                        del cells[(a + i, b + j)]
                plane = layer + (1 if d[axis] > 0 else 0)
                quad = []
                for i, j in ((0, 0), (w, 0), (w, h), (0, h)):
                    p = [0, 0, 0]
                    p[axis], p[u], p[v] = plane, a + i, b + j
                    quad.append((Vector(p) - Vector(size) / 2) * CELL)
                if d[axis] < 0:
                    quad.reverse()
                shade = [0.82, 0.96, 1.12][kind[1]] * (1.12 if d[2] > 0 else 0.72 if d[2] < 0 else 0.92)
                part.face(quad, "vein" if kind[0] else "rock", shade)
    part.object(name)


def prism(part, at, sides, radius, height, tip, shades=(0.7, 0.95, 1.25), flat=1.0, mat="vein"):
    ring = lambda r, z: [(r * cos(2 * pi * i / sides), r * flat * sin(2 * pi * i / sides), z) for i in range(sides)]  # noqa: E731
    part.loft([ring(radius * 0.86, 0), ring(radius, height * (1 - tip)), ring(radius * (0.12 if tip > 0.15 else 0.8), height)], [mat] * 4, at, [shades[0], shades[1], shades[2], shades[2] * 1.1])


# How far each stands out of the lump.
RISE = {"iron": 0.12, "copper": 0.2, "ice": 0.12, "crystal": 0.08, "titanium": 0.14, "silica": 0.18, "carbon": 0.12}


def crust(name, build):
    part = Part()
    build(part, Random(name))
    part.verts = [(x, y, z + RISE[name]) for x, y, z in part.verts]
    part.object("crust-" + name)


def stand(x, y, z, lean, turn):
    return Matrix.Translation((x, y, z)) @ Euler((0, lean, turn)).to_matrix().to_4x4()


def iron(p, r):  # Thick square plates that lie over each other.
    for i in range(6):
        at = stand(r.uniform(-0.42, 0.42), r.uniform(-0.3, 0.3), 0.36 + 0.06 * i, r.uniform(-0.25, 0.25), i * 0.9)
        p.block((-0.25, -0.2, -0.07), (0.25, 0.2, 0.07), "vein", at, 0.03, [0.85, 1.0, 1.15][i % 3])


def copper(p, r):  # Round knots, packed like grapes.
    for i in range(9):
        a, d = i * 2.4, 0.12 + 0.045 * i
        s = 0.2 - 0.012 * i
        at = Matrix.Translation((d * cos(a), d * 0.8 * sin(a), 0.47 - 0.02 * i))
        ring = lambda q, z: [(q * cos(k * pi / 3), q * sin(k * pi / 3), z) for k in range(6)]  # noqa: E731
        p.loft([ring(s * 0.6, -s * 0.8), ring(s, -s * 0.2), ring(s * 0.92, s * 0.4), ring(s * 0.42, s * 0.85)], ["vein"] * 5, at, [0.6, 0.75, 1, 1.2, 1.3])


def ice(p, r):  # Few very broad blunt blocks.
    for i in range(4):
        prism(p, stand(-0.34 + 0.24 * i, (-0.13) ** (i % 2) - 0.6 * (i % 2 == 0), 0.2, [-0.5, -0.12, 0.2, 0.6][i], i), 5, 0.25 - 0.02 * i, [0.5, 0.74, 0.62, 0.44][i], 0.12)


def crystal(p, r):  # Long spikes from one root.
    for i in range(7):
        prism(p, stand(0.09 * cos(i * 2.4), 0.09 * sin(i * 2.4), 0.24, 0 if i == 0 else 0.5 + 0.09 * i, i * 2.4), 6, 0.13 - 0.008 * i, [1.15, 0.9, 0.82, 0.76, 0.66, 0.6, 0.5][i], 0.42, (0.55, 0.95, 1.5))


def titanium(p, r):  # A comb of thin straight needles, all in one direction.
    for i in range(12):
        prism(p, stand(-0.55 + 0.1 * i, 0.16 * (-1) ** i, 0.25, 0.12, 0), 4, 0.068, 0.5 + 0.28 * r.random() + 0.14 * (i % 3), 0.1, (0.7, 1.0, 1.3))


def silica(p, r):  # A shell with rings about a hollow.
    for radius, height, sides in ((0.52, 0.42, 10), (0.36, 0.52, 9), (0.2, 0.62, 8)):
        ring = lambda q, z: [(q * cos(k * 2 * pi / sides), q * sin(k * 2 * pi / sides), z) for k in range(sides)]  # noqa: B023,E731
        p.loft([ring(radius, 0.2), ring(radius, height), ring(radius - 0.06, height + 0.05), ring(radius - 0.1, height - 0.06)], ["vein", "vein", "vein", "rock", "rock"], shades=[0.6, 0.9, 1.25, 0.8, 0.7])
    prism(p, stand(0, 0, 0.5, 0.1, 0), 6, 0.07, 0.32, 0.4)


def carbon(p, r):  # Stacked slates with beads between them.
    for i in range(4):
        at = stand(0.07 * (-1) ** i, 0.05 * i, 0.36 + 0.1 * i, 0.06 * (-1) ** i, 0.35 * i)
        w = 0.56 - 0.09 * i
        p.block((-w, -w * 0.7, -0.035), (w, w * 0.7, 0.035), "rock", at, 0.02, 1.25 + 0.12 * i)
    for i in range(8):
        a = i * 2.4
        at = Matrix.Translation((0.42 * cos(a) * (0.6 + 0.05 * i), 0.3 * sin(a) * (0.6 + 0.05 * i), 0.44 + 0.035 * i))
        p.block((-0.065,) * 3, (0.065,) * 3, "vein", at, 0.02)


fresh()
lump("lump-a", 3, (9, 7, 6))
lump("lump-b", 8, (8, 8, 5))
lump("lump-c", 14, (10, 6, 6))
for each in (iron, copper, ice, crystal, titanium, silica, carbon):
    crust(each.__name__, each)
save("ore-chunks.glb")

# ---------------------------------------------------------------------------------------------- the crate
fresh()
W, D, H = 1.05, 0.7, 0.78  # Half width, half depth, height of the body.
R = Random(1180)
body = Part()
body.block((-W, -D, 0.1), (W, D, H), "secondary", bevel=0.07)
# Plates of the walls, set proud of the body: paint on most, one lost, one from another crate.
for side in (-1, 1):
    turn = Matrix.Identity(4) if side < 0 else Matrix.Rotation(pi, 4, "Z")
    for i, x in enumerate((-0.86, -0.3, 0.3)):
        if side > 0 and i == 1:
            body.block((x + 0.06, -D - 0.012, 0.28), (x + 0.5, -D + 0.02, 0.66), "dark", turn)
            for k in range(3):
                body.block((x + 0.1 + 0.14 * k, -D - 0.03, 0.3), (x + 0.15 + 0.14 * k, -D, 0.64), "metal", turn)
            continue
        paint = "accent" if side < 0 and i == 2 else "primary"
        body.block((x, -D - 0.045, 0.24), (x + 0.56, -D + 0.02, 0.7), paint, turn, 0.022)
        # Paint gone along the lower edge, in steps.
        for k in range(5):
            up = R.choice((0.03, 0.05, 0.09))
            body.block((x + 0.03 + 0.1 * k, -D - 0.05, 0.255), (x + 0.12 + 0.1 * k, -D - 0.02, 0.27 + up), "metal", turn)
    # End walls with a grab bar.
    end = Matrix.Rotation(side * pi / 2, 4, "Z")
    body.block((-0.5, -W - 0.04, 0.24), (0.5, -W + 0.02, 0.7), "primary", end, 0.022)
    body.block((-0.3, -W - 0.13, 0.5), (0.3, -W - 0.08, 0.56), "metal", end, 0.015)
    for x in (-0.3, 0.24):
        body.block((x, -W - 0.12, 0.47), (x + 0.06, -W, 0.59), "metal", end)
    for k in range(5):
        slant = end @ Matrix.Translation((-0.36 + 0.18 * k, -W - 0.045, 0.33)) @ Matrix.Rotation(radians(28), 4, "Y")
        body.block((-0.035, -0.006, -0.06), (0.035, 0.012, 0.06), "dark" if k % 2 else "accent", slant)
# Armoured corners and runners.
for x in (-1, 1):
    for y in (-1, 1):
        at = Matrix.Translation((x * (W - 0.06), y * (D - 0.06), 0))
        body.block((-0.13, -0.13, 0.06), (0.13, 0.13, H - 0.03), "trim", at, 0.045)
        body.block((-0.145, -0.145, 0.05), (0.145, 0.145, 0.22), "metal", at, 0.04)
        for z in (0.34, 0.62):
            body.block((x * 0.13 - 0.02, -0.045, z - 0.03), (x * 0.13 + 0.02, 0.045, z + 0.03), "metal", at, 0.01)
for x in (-0.55, 0.55):
    body.block((x - 0.11, -D - 0.02, 0), (x + 0.11, D + 0.02, 0.12), "dark", bevel=0.03)
# Rim, hinges.
body.block((-W + 0.03, -D + 0.03, H - 0.02), (W - 0.03, D - 0.03, H + 0.015), "metal")
for x in (-0.6, 0, 0.6):
    body.block((x - 0.12, D - 0.02, H - 0.1), (x + 0.12, D + 0.09, H + 0.07), "metal", bevel=0.025)
body.object("crate-body")

inside = Part()
z = H + 0.02
inside.block((-W + 0.12, -D + 0.12, z - 0.01), (W - 0.12, D - 0.12, z + 0.004), "dark")
for lo, hi in (((-W + 0.08, -D + 0.08), (W - 0.08, -D + 0.14)), ((-W + 0.08, D - 0.14), (W - 0.08, D - 0.08)), ((-W + 0.08, -D + 0.14), (-W + 0.14, D - 0.14)), ((W - 0.14, -D + 0.14), (W - 0.08, D - 0.14))):
    inside.block((*lo, z), (*hi, z + 0.05), "emit_a")
# Three cases in padding; what is really in there only the server knows.
inside.block((-0.78, -0.42, z), (-0.2, 0.42, z + 0.07), "primary", bevel=0.03)
inside.block((-0.62, -0.1, z + 0.07), (-0.36, 0.1, z + 0.1), "metal", bevel=0.01)
inside.block((-0.08, -0.42, z), (0.78, -0.05, z + 0.09), "trim", bevel=0.03)
for x in (0.08, 0.3, 0.52):
    inside.block((x, -0.36, z + 0.09), (x + 0.12, -0.11, z + 0.12), "accent", bevel=0.01)
inside.block((-0.08, 0.06, z), (0.32, 0.42, z + 0.06), "metal", bevel=0.03)
inside.block((0.42, 0.06, z), (0.78, 0.42, z + 0.12), "accent", bevel=0.04)
inside.object("crate-inside")

lid = Part()
low = H + 0.02
lid.block((-W - 0.03, -D - 0.03, low), (W + 0.03, D + 0.03, low + 0.2), "secondary", bevel=0.07)
top = low + 0.2
# Four plates on top with a broad mark, one plate dented and bare.
for i, x in enumerate((-0.9, -0.44, 0.02, 0.48)):
    lid.block((x, -0.56, top - 0.03), (x + 0.42, 0.56, top + 0.035), ["primary", "primary", "metal", "primary"][i], bevel=0.025)
lid.block((-0.86, -0.12, top + 0.03), (-0.06, 0.12, top + 0.045), "accent")
for k in range(4):
    lid.block((-0.84 + 0.2 * k, -0.1, top + 0.04), (-0.74 + 0.2 * k, 0.1, top + 0.05), "dark")
for k in range(9):
    x, y = R.uniform(-0.86, 0.84), R.uniform(-0.52, 0.46)
    lid.block((x, y, top + 0.03), (x + R.choice((0.06, 0.12)), y + R.choice((0.03, 0.06)), top + 0.041), "metal" if k % 3 else "dark")
# A gouge across the bare plate.
for k in range(5):
    lid.block((0.08 + 0.06 * k, -0.4 + 0.15 * k, top + 0.03), (0.16 + 0.06 * k, -0.24 + 0.15 * k, top + 0.042), "dark")
# Two straps with their clamps, and the seal over the front edge.
for x in (-0.62, 0.62):
    lid.block((x - 0.07, -D - 0.07, low - 0.02), (x + 0.07, D + 0.05, top + 0.06), "trim", bevel=0.03)
    lid.block((x - 0.11, -D - 0.12, low - 0.16), (x + 0.11, -D - 0.03, low + 0.13), "metal", bevel=0.03)
    lid.block((x - 0.05, -D - 0.15, low - 0.1), (x + 0.05, -D - 0.1, low + 0.07), "accent", bevel=0.012)
lid.block((-0.2, -D - 0.1, low - 0.14), (0.2, -D - 0.02, low + 0.16), "trim", bevel=0.03)
lid.block((-0.13, -D - 0.115, low - 0.08), (0.13, -D - 0.09, low + 0.09), "dark")
lid.block((-0.09, -D - 0.125, low - 0.03), (0.09, -D - 0.11, low + 0.03), "accent")
# The cage of the light.
cage = Matrix.Translation((0.86, 0.5, top))
lid.block((-0.13, -0.13, -0.02), (0.13, 0.13, 0.06), "metal", cage, 0.03)
for x in (-1, 1):
    for y in (-1, 1):
        lid.block((x * 0.09 - 0.018, y * 0.09 - 0.018, 0.05), (x * 0.09 + 0.018, y * 0.09 + 0.018, 0.2), "dark", cage)
lid.block((-0.12, -0.12, 0.19), (0.12, 0.12, 0.215), "metal", cage, 0.01)
HINGE = (0, D + 0.05, low)
lid_obj = lid.object("crate-lid", HINGE)

lamp = Part()
ring = lambda r, h: [(0.86 + r * cos(k * pi / 4), 0.5 + r * sin(k * pi / 4), top + h) for k in range(8)]  # noqa: E731
lamp.loft([ring(0.075, 0.06), ring(0.08, 0.14), ring(0.05, 0.19)], ["emit_b"] * 4)
lamp_obj = lamp.object("crate-lamp", HINGE)
lamp_obj.parent = lid_obj
lamp_obj.location = (0, 0, 0)
save("loot-crate.glb")
