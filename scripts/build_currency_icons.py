"""Build the pictures of money: credits, Lodestars and the Chits of each faction with a quartermaster.

python3 scripts/build_currency_icons.py [NAME ...]     needs numpy and Pillow, and Blender on the path

The script starts Blender for the models and draws them with the light of the item pictures. Add a faction to CHITS
and to CHIT_FACTIONS in packages/content/src/currencies.ts.
"""
import math
from pathlib import Path
import subprocess
import sys
import tempfile

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets/runtime/currencies/r001"
# Field and emblem colour of the token.
CHITS = {"chits-federation": ("#0f6ae0", "#eaf6ff")}
NAMES = ["credits", "lodestars", *CHITS]


def planet(n=512):
    """The Orion Crest planet as painted on its hulls (drawEmblemMask in decal-art.ts)."""
    r = n * 0.42
    y, x = np.mgrid[0:n, 0:n] + 0.5 - n / 2
    c, s = math.cos(-0.35), math.sin(-0.35)
    u, v = c * x + s * y, c * y - s * x
    ink = lambda d: np.clip(0.5 - d, 0, 1)  # noqa: E731

    def stroke(a, b, width):
        k0, k1 = np.hypot(u / a, v / b), np.hypot(u / a**2, v / b**2) + 1e-9
        return ink(abs(k0 * (k0 - 1) / k1) - width / 2)

    body = np.maximum(ink(np.hypot(x, y) - r * 0.55), stroke(r * 0.98, r * 0.3, r * 0.12))
    angle = np.arctan2(v / (r * 0.22), u / (r * 0.8))
    front = (angle > 0.15 * math.pi) & (angle < 0.85 * math.pi)
    return (body * (1 - stroke(r * 0.8, r * 0.22, r * 0.05) * front))[::-1]


def models(names, out):  # noqa: C901
    import bmesh
    import bpy
    from mathutils import Euler, Matrix

    def material(name, rgb, metal=0, glow=None):
        m = bpy.data.materials.new("c." + name)
        m.use_nodes = True
        b = m.node_tree.nodes["Principled BSDF"]
        lin = [(int(rgb[i:i + 2], 16) / 255) ** 2.2 for i in (1, 3, 5)]
        b.inputs["Base Color"].default_value, b.inputs["Metallic"].default_value = (*lin, 1), metal
        if glow:
            b.inputs["Emission Color"].default_value = (*[c * glow for c in lin], 1)
            b.inputs["Emission Strength"].default_value = 1
        return m

    def mesh(name, verts, faces, materials, index=None):
        me = bpy.data.meshes.new(name)
        me.from_pydata(verts, [], faces)
        for m in materials:
            me.materials.append(m)
        if index is not None:
            me.polygons.foreach_set("material_index", index)
        me.update()
        o = bpy.data.objects.new(name, me)
        bpy.context.collection.objects.link(o)
        if name != "emblem":
            bm = bmesh.new()
            bm.from_mesh(me)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(me)
            bm.free()
        return o

    def outline(kind, r):
        if kind == "round":
            return [(r * math.cos(a), r * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 64, endpoint=False)]
        points = []  # A hexagon with cut corners, point up.
        for k in range(6):
            a = math.pi / 2 + k * math.pi / 3
            p = np.array([math.cos(a), math.sin(a)]) * r
            for b in (a - math.pi / 3, a + math.pi / 3):
                points.append(tuple(p + (np.array([math.cos(b), math.sin(b)]) * r - p) * 0.13))
        return points

    def token(kind, r, h, materials, rim, dish=0.05, edge=0.035):
        rings = [(r - edge, -h / 2), (r, -h / 2 + edge), (r, h / 2 - edge), (r - edge, h / 2), (r - rim, h / 2),
                 (r - rim - 0.03, h / 2 - dish)]
        outlines = [outline(kind, q) for q, _ in rings]
        n, last = len(outlines[0]), len(rings) - 1
        verts = [(x, y, z) for points, (_, z) in zip(outlines, rings) for x, y in points]
        faces = [(k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i)
                 for k in range(last) for i in range(n)]
        faces += [tuple(range(last * n, (last + 1) * n)), tuple(reversed(range(n)))]
        return mesh("token", verts, faces, materials, [0] * (last * n) + [1, 0])

    def relief(mask, size, z, h, m, n=200):
        k = np.exp(-np.linspace(-2, 2, 7) ** 2 / 2)
        for axis in (0, 1):
            mask = np.apply_along_axis(lambda line: np.convolve(line, k / k.sum(), "same"), axis, mask)
        at = np.linspace(0, len(mask) - 1, n + 1).astype(int)
        g = mask[np.ix_(at, at)]
        t = np.clip((g - 0.25) / 0.5, 0, 1)
        t = t * t * (3 - 2 * t)
        verts = [((i / n - 0.5) * size, (j / n - 0.5) * size, z - 0.004 + h * t[j, i])
                 for j in range(n + 1) for i in range(n + 1)]
        faces = [(p, p + 1, p + n + 2, p + n + 1) for j in range(n) for i in range(n)
                 if g[j:j + 2, i:i + 2].max() > 0.27 for p in [j * (n + 1) + i]]
        used = sorted({v for f in faces for v in f})
        new = {v: i for i, v in enumerate(used)}
        return mesh("emblem", [verts[v] for v in used], [tuple(new[v] for v in f) for f in faces], [m])

    def pose(objects, yaw, pitch, at=(0, 0, 0)):
        # The face of a token is its own +Z; the picture looks along +Y.
        turn = Matrix.Translation(at) @ Euler((0, 0, math.radians(yaw))).to_matrix().to_4x4()
        turn = turn @ Euler((math.radians(90 - pitch), 0, 0)).to_matrix().to_4x4()
        for o in objects:
            o.matrix_world = turn @ o.matrix_world

    def chit(field, ink):
        rim, face = material("rim", "#98a3c0", 1), material("field", field)
        pose([token("hex", 1, 0.3, [rim, face], 0.12),
              relief(planet(), 1.42, 0.1, 0.075, material("ink", ink, 0, 0.12))], 22, 14)

    def credits():
        gold, dark = material("gold", "#e08a06", 1), material("dark", "#c46a00")
        ink = material("ink", "#ffd860", 0, 0.2)
        coin = lambda: token("round", 0.8, 0.24, [gold, dark], 0.13)  # noqa: E731
        # Three lie as a stack, one stands in front with the credit sign of the interface.
        for i, (x, y) in enumerate([(0.38, 0.55), (0.3, 0.6), (0.42, 0.52)]):
            pose([coin()], 0, 78, (x, y, -0.62 + i * 0.27))

        def slab(points, z0=0.06, z1=0.14):
            n = len(points)
            sides = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
            return mesh("slab", [(x, y, z) for z in (z0, z1) for x, y in points],
                        [tuple(range(n, 2 * n)), tuple(reversed(range(n))), *sides], [ink])

        turns = np.linspace(math.radians(42), math.radians(318), 40)
        spot = lambda q, a: (q * math.cos(a), q * math.sin(a))  # noqa: E731
        ring = [slab([spot(0.44, a), spot(0.44, b), spot(0.29, b), spot(0.29, a)]) for a, b in zip(turns, turns[1:])]
        mark = slab([(0, -0.17), (0.17, 0), (0, 0.17), (-0.17, 0)])
        pose([coin(), *ring, mark], 22, 12, (-0.34, -0.55, -0.08))

    def lodestar():
        gold = material("ring", "#c98a1c", 1)
        facets = [material("bright", "#8fe6ff", 0, 0.25), material("deep", "#0a5fd8", 0, 0.2)]
        n, s = 64, 6
        verts = [((0.72 + 0.1 * math.cos(b)) * math.cos(a), (0.72 + 0.1 * math.cos(b)) * math.sin(a), 0.12 * math.sin(b))
                 for a in (2 * math.pi * i / n for i in range(n)) for b in (2 * math.pi * j / s for j in range(s))]
        ring = mesh("ring", verts, [(i * s + j, (i + 1) % n * s + j, (i + 1) % n * s + (j + 1) % s, i * s + (j + 1) % s)
                                    for i in range(n) for j in range(s)], [gold])

        def star(outer, inner, height, turn):
            tips = [((outer, inner)[i % 2] * math.cos(turn + math.pi * i / 4),
                     (outer, inner)[i % 2] * math.sin(turn + math.pi * i / 4), 0) for i in range(8)]
            faces = [f for i in range(8) for a, b in [(2 + i, 2 + (i + 1) % 8)] for f in [(0, a, b), (1, b, a)]]
            return mesh("star", [(0, 0, height), (0, 0, -height), *tips], faces, facets,
                        [i % 2 for i in range(8) for _ in range(2)])

        pose([ring, star(1.08, 0.33, 0.36, math.pi / 2), star(0.66, 0.26, 0.24, math.pi / 4)], -18, 12)

    for name in names:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        if name in CHITS:
            chit(*CHITS[name])
        else:
            {"credits": credits, "lodestars": lodestar}[name]()
        bpy.ops.export_scene.gltf(filepath=str(out / f"{name}.glb"), export_format="GLB", export_yup=True)


if __name__ == "__main__" and "--models" in sys.argv:
    folder, *wanted = sys.argv[sys.argv.index("--models") + 1:]
    models(wanted, Path(folder))
elif __name__ == "__main__":
    from build_item_icons import picture

    wanted = sys.argv[1:] or NAMES
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT / "output") as work:
        subprocess.run(["blender", "-b", "--python-exit-code", "1", "--python", __file__, "--", "--models", work, *wanted],
                       check=True, stdout=subprocess.DEVNULL)
        for name in wanted:
            image = picture(name, Path(work) / f"{name}.glb", {}, (2, 2), turn_by=-108, tilt=0, cell_px=64)
            image.save(OUT / f"{name}.webp", quality=88, method=6)
            print(name, (OUT / f"{name}.webp").stat().st_size)
