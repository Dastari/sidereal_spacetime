"""The floating pile of scrap: torn plates of a ship's hull, broken along the 1/16 m lattice on which
hulls lose their pieces. blender -b --python-exit-code 1 -P pile2.py -- OUT.glb"""
import bpy, sys, math, random, mathutils
out = sys.argv[sys.argv.index("--") + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
R = random.Random(981)
SLOTS = ["primary", "trim", "secondary", "dark", "metal", "accent"]
mats = {n: bpy.data.materials.new(n) for n in SLOTS}
verts, faces, slots = [], [], []
CELL = 0.125
def torn(w, h, bite):
    """Cells of a plate w x h with stepped bites out of its rim; one closed outline."""
    keep = {(x, y) for x in range(w) for y in range(h)}
    for x in range(w):
        for top in (0, 1):
            for k in range(R.choice(bite)): keep.discard((x, h - 1 - k if top else k))
    for y in range(h):
        for right in (0, 1):
            for k in range(R.choice(bite)): keep.discard((w - 1 - k if right else k, y))
    seen, todo = set(), [min(keep, key=lambda c: (c[0] - w / 2) ** 2 + (c[1] - h / 2) ** 2)]
    while todo:
        c = todo.pop()
        if c in seen or c not in keep: continue
        seen.add(c); todo += [(c[0] + 1, c[1]), (c[0] - 1, c[1]), (c[0], c[1] + 1), (c[0], c[1] - 1)]
    return seen
def rects(cells):
    """Few boxes for many cells."""
    left, res = set(cells), []
    while left:
        x, y = min(left, key=lambda c: (c[1], c[0])); w = 1
        while (x + w, y) in left: w += 1
        h = 1
        while all((x + i, y + h) in left for i in range(w)): h += 1
        for i in range(w):
            for j in range(h): left.discard((x + i, y + j))
        res.append((x, y, w, h))
    return res
def box(m, lo, hi, slot, skip=()):
    n = len(verts)
    for i in range(8): verts.append(tuple(m @ mathutils.Vector((hi[0] if i & 1 else lo[0], hi[1] if i & 2 else lo[1], hi[2] if i & 4 else lo[2]))))
    for name, f in (("z0", (0, 2, 3, 1)), ("z1", (4, 5, 7, 6)), ("y0", (0, 1, 5, 4)), ("y1", (2, 6, 7, 3)), ("x0", (0, 4, 6, 2)), ("x1", (1, 3, 7, 5))):
        if name not in skip: faces.append(tuple(n + i for i in f)); slots.append(slot)
def place(pos, rot): return mathutils.Matrix.Translation(pos) @ mathutils.Euler([math.radians(a) for a in rot]).to_matrix().to_4x4()
def plate(w, h, pos, rot, skin, bite=(0, 0, 1), extra=None):
    m = place(pos, rot); cx, cy = w * CELL / 2, h * CELL / 2
    inner = torn(w, h, bite); outer = {c for c in inner if R.random() > .06 and all((c[0] + d, c[1]) in inner or R.random() > .55 for d in (1, -1))}
    for cells, z0, z1, slot in ((inner, -.05, .03, "dark"), (outer, .03, .1, skin)):
        for x, y, a, b in rects(cells):
            box(m, (x * CELL - cx, y * CELL - cy, z0), ((x + a) * CELL - cx, (y + b) * CELL - cy, z1), slot, ("z0",) if slot == skin else ())
    if extra: extra(m)
def ribs(m):
    for y in (-.22, .12): box(m, (-.34, y, -.13), (.3, y + .07, -.05), "metal", ("z1",))
def stripe(m): box(m, (-.3, -.06, .1), (.24, .05, .125), "accent", ("z0",))
def vent(m):
    for i in range(3): box(m, (-.2, -.17 + i * .13, .1), (.2, -.1 + i * .13, .14), "metal", ("z0",))
def beam(length, pos, rot):
    m = place(pos, rot); l = length / 2
    box(m, (-l, -.07, .05), (l, .07, .08), "metal"); box(m, (-l + .06, -.07, -.08), (l - .1, .07, -.05), "metal"); box(m, (-l + .03, -.02, -.05), (l - .05, .02, .05), "dark", ("z0", "z1"))
plate(9, 7, (-.35, .10, .55), (34, 16, 25), "primary", extra=ribs)
plate(7, 6, (.60, -.42, .85), (-62, 28, 110), "secondary", extra=stripe)
plate(6, 6, (.55, .52, .40), (72, -22, 60), "primary", extra=vent)
plate(8, 6, (-.60, -.68, .30), (24, -34, 10), "secondary", extra=ribs)
plate(5, 5, (.10, .70, 1.05), (-58, 14, -30), "primary")
plate(4, 4, (1.10, .10, .60), (-25, 48, 15), "trim", (0, 1))
plate(3, 3, (-1.15, -.15, .85), (76, 10, 70), "secondary", (0,))
beam(1.05, (-.80, .55, .95), (10, 38, -35))
beam(.7, (.15, -.85, .95), (30, -28, 65))
for at, s, slot in (((.4, .05, 1.35), .1, "metal"), ((-.2, -.3, 1.25), .08, "primary"), ((.95, .75, .9), .07, "secondary"), ((-.95, -.95, .8), .07, "metal")):
    box(place(at, (R.uniform(0, 90), R.uniform(0, 90), 0)), (-s, -s * .7, -s * .5), (s, s * .7, s * .5), slot)
me = bpy.data.meshes.new("salvage-pile"); me.from_pydata(verts, [], faces)
for n in SLOTS: me.materials.append(mats[n])
me.polygons.foreach_set("material_index", [SLOTS.index(s) for s in slots]); me.update(); me.validate()
o = bpy.data.objects.new("salvage-pile", me); bpy.context.collection.objects.link(o); o.select_set(True); bpy.context.view_layer.objects.active = o
# The middle of the pile is its place in the world.
lo = [min(v.co[i] for v in me.vertices) for i in range(3)]; hi = [max(v.co[i] for v in me.vertices) for i in range(3)]
me.transform(mathutils.Matrix.Translation([-(a + b) / 2 for a, b in zip(lo, hi)]))
me.calc_loop_triangles(); print("PILE", len(me.loop_triangles), "triangles", [round(v, 2) for v in o.dimensions])
assert len(me.loop_triangles) <= 1500
bpy.ops.export_scene.gltf(filepath=out, use_selection=True, export_format="GLB", export_yup=True)
