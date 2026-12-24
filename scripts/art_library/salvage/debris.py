"""What is left of destroyed ships: broken pieces of hulls, doors, engines, machines and guns. The game puts
the piles together from them (`packages/render/src/salvage-debris.ts`) and paints them in the colours of the ship.
The torn plates break along the 1/16 m lattice on which hulls lose their pieces.
blender -b --python-exit-code 1 -P debris.py -- OUT.glb"""
import bpy, sys, math, random, mathutils
out = sys.argv[sys.argv.index("--") + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
SLOTS = ["primary", "secondary", "accent", "trim", "metal", "dark", "emit_a", "emit_b", "glass"]
mats = {n: bpy.data.materials.new(n) for n in SLOTS}
verts, faces, slots = [], [], []
R = random.Random(981)
CELL = 0.125
I = mathutils.Matrix.Identity(4)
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
def beam(length, pos=(0, 0, 0), rot=(0, 0, 0)):
    m = place(pos, rot); l = length / 2
    box(m, (-l, -.07, .05), (l, .07, .08), "metal"); box(m, (-l + .06, -.07, -.08), (l - .1, .07, -.05), "metal"); box(m, (-l + .03, -.02, -.05), (l - .05, .02, .05), "dark", ("z0", "z1"))
def ring(m, profile, slot, sides=8, gone=(), caps=(None, None), inside=None):
    """A turned shape about z: (radius, z) from bottom to top. `gone`: missing sectors, like a torn shell."""
    n, k = len(verts), len(profile)
    for r, z in profile:
        for i in range(sides):
            a = (i + .5) * 2 * math.pi / sides; verts.append(tuple(m @ mathutils.Vector((r * math.cos(a), r * math.sin(a), z))))
    for j in range(k - 1):
        for i in range(sides):
            if i in gone and j >= k - 2: continue
            a, b = n + j * sides + i, n + j * sides + (i + 1) % sides
            faces.append((a, b, b + sides, a + sides)); slots.append(slot)
            if inside: faces.append((a, a + sides, b + sides, b)); slots.append(inside)
    if caps[0]: faces.append(tuple(n + i for i in reversed(range(sides)))); slots.append(caps[0])
    if caps[1]: faces.append(tuple(n + (k - 1) * sides + i for i in range(sides))); slots.append(caps[1])
def tube(points, r, slot, sides=6, end="dark"):
    """A bent pipe or cable."""
    n = len(verts); P = [mathutils.Vector(p) for p in points]
    for i, p in enumerate(P):
        d = (P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]).normalized(); u = d.cross(mathutils.Vector((.31, .17, .93))).normalized(); v = d.cross(u)
        for k in range(sides):
            a = k * 2 * math.pi / sides; verts.append(tuple(p + r * (math.cos(a) * u + math.sin(a) * v)))
    for j in range(len(P) - 1):
        for k in range(sides):
            a, b = n + j * sides + k, n + j * sides + (k + 1) % sides; faces.append((a, b, b + sides, a + sides)); slots.append(slot)
    faces.append(tuple(n + k for k in reversed(range(sides)))); slots.append(end); faces.append(tuple(n + (len(P) - 1) * sides + k for k in range(sides))); slots.append(end)
def shard(corners, slot, z0=-.02, z1=.02):
    """A flat splinter with any outline."""
    n, k = len(verts), len(corners)
    for z in (z0, z1): verts.extend((x, y, z) for x, y in corners)
    faces.append(tuple(n + i for i in reversed(range(k)))); slots.append(slot); faces.append(tuple(n + k + i for i in range(k))); slots.append(slot)
    for i in range(k): j = (i + 1) % k; faces.append((n + i, n + j, n + k + j, n + k + i)); slots.append(slot)

# ---- the pieces, each about its own middle, about a metre large
def hull_a(): plate(9, 7, (0, 0, 0), (0, 0, 0), "primary", extra=ribs)
def hull_b(): plate(7, 6, (0, 0, 0), (0, 0, 0), "secondary", extra=stripe)
def hull_c(): plate(6, 6, (0, 0, 0), (0, 0, 0), "primary", extra=vent)
def hull_d(): plate(4, 4, (0, 0, 0), (0, 0, 0), "trim", (0, 1))
def hull_e(): plate(8, 5, (0, 0, 0), (0, 0, 0), "primary", extra=stripe)
def armour_a():
    "A thick slab, broken off at one side, with its layers showing."
    box(I, (-.52, -.36, -.13), (.40, .36, -.05), "metal"); box(I, (-.52, -.36, -.05), (.30, .36, .04), "dark")
    box(I, (-.52, -.36, .04), (.22, .36, .14), "primary"); box(I, (.22, -.36, .04), (.36, .02, .14), "primary"); box(I, (.40, -.20, -.13), (.52, .12, -.05), "metal")
    for y in (-.24, .0, .24): box(I, (-.42, y - .045, .14), (-.12, y + .045, .165), "accent", ("z0",))
    for x, y in ((-.46, -.30), (-.46, .30), (.14, .30), (.14, -.30)): box(I, (x - .035, y - .035, .14), (x + .035, y + .035, .18), "metal", ("z0",))
def armour_b():
    "Two plates that still hang together, bent."
    a, b = place((-.24, 0, 0), (0, 14, 0)), place((.27, .04, -.07), (4, -24, 9))
    for m, w in ((a, .26), (b, .22)):
        box(m, (-w, -.30, -.10), (w, .30, -.02), "dark"); box(m, (-w + .03, -.27, -.02), (w - .03, .27, .08), "secondary"); box(m, (-w + .10, -.20, .08), (w - .10, .20, .11), "trim", ("z0",))
def glass_a():
    "A broken window: two sides of its frame, and what is left of the pane."
    box(I, (-.50, -.42, -.05), (.44, -.32, .05), "metal"); box(I, (-.50, -.32, -.05), (-.40, .40, .05), "metal"); box(I, (-.52, -.44, -.07), (-.36, -.28, .07), "trim")
    shard([(-.40, -.32), (.34, -.32), (.10, -.06), (.02, .16), (-.18, .10), (-.26, .34), (-.40, .36)], "glass")
    box(I, (-.30, -.30, .02), (.20, -.27, .035), "emit_a", ("z0",))
def glass_b():
    "Loose splinters."
    shard([(-.34, -.30), (.10, -.36), (.30, .02), (-.02, .34)], "glass"); shard([(.24, -.40), (.46, -.18), (.36, .02)], "glass", .06, .10); shard([(-.46, .02), (-.20, .16), (-.30, .42)], "glass", -.12, -.08)
def door_a():
    "The leaf of a door with its window and stripe, one corner torn off."
    box(I, (-.62, -.40, -.05), (.62, .16, .05), "secondary"); box(I, (-.62, .16, -.05), (.34, .40, .05), "secondary"); box(I, (-.54, -.32, .05), (.10, .32, .075), "primary", ("z0",)); box(I, (-.54, -.32, -.075), (.26, .32, -.05), "primary", ("z1",))
    box(I, (.18, -.32, .05), (.26, .32, .08), "accent", ("z0",)); box(I, (.36, -.28, .05), (.54, .06, .07), "metal", ("z0",)); box(I, (.40, -.24, .07), (.50, .02, .08), "emit_a", ("z0",)); box(I, (-.66, -.44, -.03), (.56, -.40, .03), "metal")
def door_b():
    "Half of a frame with the motor of a door."
    box(I, (-.46, -.36, -.09), (-.30, .40, .09), "trim"); box(I, (-.30, .24, -.09), (.42, .40, .09), "trim"); box(I, (-.28, .10, -.05), (-.02, .24, .05), "metal"); box(I, (-.30, -.26, -.02), (-.25, .16, .02), "accent"); box(I, (.10, .20, .09), (.30, .34, .13), "emit_b", ("z0",))
def engine_a():
    "A nozzle with a torn rim."
    ring(I, ((.20, -.34), (.24, -.12), (.34, .14), (.44, .38)), "metal", 10, (1, 2, 6), inside="dark"); ring(I, ((.30, -.42), (.30, -.30)), "accent", 10, caps=("dark", "dark")); ring(I, ((.13, -.30), (.09, -.10)), "emit_a", 6, caps=(None, "emit_a"))
def engine_b():
    "The combustion chamber with its fins."
    m = place((0, 0, 0), (0, 90, 0)); ring(m, ((.24, -.46), (.28, -.20), (.28, .16), (.20, .44)), "trim", 8, caps=("dark", "dark"))
    for z in (-.22, -.04, .14): ring(m, ((.36, z), (.36, z + .06)), "metal", 8, caps=("metal", "metal"))
    box(I, (-.30, -.12, .26), (.18, .12, .40), "primary"); tube([(.18, .06, .34), (.36, .10, .32), (.50, .20, .12)], .04, "accent", 5)
def machine_a():
    "A cabinet, open at the front, with cards inside."
    box(I, (-.40, -.34, -.34), (.40, .34, -.26), "secondary"); box(I, (-.40, .26, -.26), (.40, .34, .34), "secondary"); box(I, (-.40, -.34, -.26), (-.32, .26, .34), "primary"); box(I, (.32, -.10, -.26), (.40, .26, .22), "primary"); box(I, (-.32, -.02, -.26), (.32, .26, .24), "dark")
    for i, x in enumerate((-.24, -.10, .04, .18)): box(I, (x, -.18 + .05 * (i % 2), -.24), (x + .07, -.02, .18 - .08 * (i % 3)), ("metal", "emit_a", "metal", "emit_b")[i])
def machine_b():
    "A cooler with its fan ring."
    box(I, (-.36, -.36, -.12), (.36, .36, .02), "trim"); ring(I, ((.30, .02), (.30, .12)), "metal", 10, inside="dark"); ring(I, ((.09, .02), (.09, .14)), "accent", 6, caps=(None, "accent"))
    for a in (10, 100, 215): box(mathutils.Euler((0, 0, math.radians(a))).to_matrix().to_4x4(), (.08, -.05, .06), (.28, .05, .08), "metal")
    for x in (-.30, -.15, 0, .15): box(I, (x, -.32, -.24), (x + .05, .32, -.12), "metal", ("z1",))
def gun_a():
    "A barrel with its breech."
    m = place((0, 0, 0), (0, 90, 0)); ring(m, ((.075, -.10), (.075, .62)), "metal", 8, caps=("dark", "dark")); ring(m, ((.12, .54), (.12, .72)), "dark", 8, caps=("metal", "dark")); ring(m, ((.11, .04), (.11, .26)), "secondary", 8, caps=("dark", "dark"))
    box(I, (-.62, -.17, -.15), (-.10, .17, .13), "primary"); box(I, (-.52, -.11, .13), (-.22, .11, .20), "trim"); box(I, (-.40, .17, -.08), (-.18, .22, .05), "accent"); box(I, (-.70, -.10, -.09), (-.62, .10, .07), "metal")
def gun_b():
    "Half of the housing of a turret on its ring."
    ring(I, ((.44, -.24), (.44, -.14)), "metal", 10, caps=("dark", "dark")); box(I, (-.34, -.32, -.14), (.18, .32, .10), "primary"); box(I, (-.26, -.24, .10), (.06, .24, .20), "primary"); box(I, (.18, -.32, -.14), (.32, -.06, .04), "secondary")
    box(I, (-.18, -.08, .20), (.00, .08, .27), "accent"); m = place((.20, .16, .0), (0, 90, 0)); ring(m, ((.09, -.04), (.09, .20)), "dark", 8, caps=(None, "metal"))
def pipe_a():
    "Pipes in their clamps, bent and torn off."
    tube([(-.60, -.14, 0), (-.10, -.14, 0), (.14, -.10, .06), (.32, .06, .24)], .06, "metal"); tube([(-.52, .02, .02), (.10, .02, .02), (.42, .02, -.04), (.60, .08, -.20)], .07, "accent"); tube([(-.62, .19, 0), (-.20, .19, 0), (.02, .24, .10)], .05, "trim")
    for x in (-.42, -.02): box(I, (x, -.24, -.10), (x + .07, .28, .10), "dark")
def pipe_b():
    "A tank with a hole in it."
    m = place((0, 0, 0), (0, 90, 0)); ring(m, ((.12, -.48), (.26, -.38), (.28, .12), (.28, .34)), "primary", 8, (1, 2, 5), caps=("metal", None), inside="dark"); ring(m, ((.30, -.24), (.30, -.16)), "accent", 8, caps=("metal", "metal")); tube([(-.46, 0, 0), (-.60, .02, .06), (-.62, .16, .16)], .04, "metal", 5)
def cable_a():
    "A torn loom of cables."
    tube([(-.50, .0, .0), (-.24, .14, .06), (.02, .02, .14), (.24, -.12, .04), (.48, .04, -.06)], .035, "accent", 5, "emit_b"); tube([(-.46, -.06, .02), (-.18, -.14, -.06), (.12, -.02, -.12), (.30, .16, -.04)], .035, "dark", 5, "metal")
def beam_a(): beam(1.05)
def beam_b(): beam(.7)
def chunk_a(): box(I, (-.10, -.07, -.05), (.10, .07, .05), "metal"); box(I, (-.02, -.12, -.03), (.12, .02, .09), "dark")
def chunk_b(): box(I, (-.09, -.06, -.05), (.09, .06, .05), "primary")
PIECES = [hull_a, hull_b, hull_c, hull_d, hull_e, armour_a, armour_b, glass_a, glass_b, door_a, door_b, engine_a, engine_b, machine_a, machine_b, gun_a, gun_b, pipe_a, pipe_b, cable_a, beam_a, beam_b, chunk_a, chunk_b]
total = 0
for make in PIECES:
    R.seed(make.__name__); verts.clear(); faces.clear(); slots.clear(); make()
    name = make.__name__.replace("_", "-"); me = bpy.data.meshes.new(name); me.from_pydata(verts, [], faces)
    used = [n for n in SLOTS if n in slots]
    for n in used: me.materials.append(mats[n])
    me.polygons.foreach_set("material_index", [used.index(s) for s in slots]); me.update(); me.validate()
    o = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(o); o.select_set(True)
    me.calc_loop_triangles(); n = len(me.loop_triangles); total += n; print("PIECE", name, n, "triangles", [round(v, 2) for v in o.dimensions]); assert n <= 240, name
print("ALL", total)
bpy.ops.export_scene.gltf(filepath=out, use_selection=True, export_format="GLB", export_yup=True)
