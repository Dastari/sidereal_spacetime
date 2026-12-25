"""Small belt models of raw and refined stock, draft r003 (#778).

    blender -b -t 2 --python-exit-code 1 -P scripts/art_library/conveyor/stock_r003.py -- part/parts

Reduces the industry r002 stock models to one mesh with vertex colours each, scaled
to fit a belt slot. `part/parts` builds a share of the list into its own file, so
several small jobs can run side by side. The renderer reads every file.
`2/3` is the goods that came later (#1045).

The corners of a model are joined first, or the reduction pulls its sides apart. A good keeps the lowest
number of triangles that shows no inside of a surface: a plate needs few, a coil or a spool more.
"""

import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = Path.cwd() / "assets/art-library"
OUT = ROOT / "conveyor/r003"
FIT = 0.36
HEIGHT = 0.34
TRIANGLES = (420, 520, 680, 880, 1100)
OPEN = 0.02  # share of a look at one side that may be the inside of a surface
IDS = """
iron-ore nickel-ore chromite-ore cobalt-ore copper-ore titanium-ore bauxite tungsten-ore silica
rare-earth-concentrate carbonaceous-rock sulfur chlorine-salts uraninite water-ice methane-ice
ammonia-ice aetherite-crystal void-salt graviton-shale phase-quartz neutron-dust sunspine-coral
mycelium-bloom cryoflora-resin raw-scrap iron-ingot nickel-ingot copper-cathode titanium-sponge
aluminum-ingot tungsten-bar chromium-metal cobalt-metal silicon-wafer glass carbon-powder graphite
refined-sulfur rare-earth-oxides steel stainless-steel titanium-alloy alnico nichrome
tungsten-steel duralumin copper-nickel cobalt-superalloy lithium-salts enriched-uranium
aetherite-shards void-salt-crystals graviton-flakes phase-quartz-lattice reinforced-polymer
carbon-fiber fiberglass ceramic-matrix titanium-ceramic-plate aetherglass void-weave phase-mesh
cryoceramic lattice-foam voidsteel aetherium-alloy gravimetal phase-nickel sunforged-alloy
neutronium-laminate sunspine-fibers mycelial-substrate graviflex sunspine-bioplastic
symbiotic-ship-tissue shadow-hull-plating arc-circuit-assembly inertial-core-housing
stellar-engine-casing citadel-armor reclaimed-alloy wire logic-board bearing coil servo
pressure-seal battery-cell optics sensor-head cooling-loop power-stage valve microdrive nozzle
weld-head alloy-sheet drone-frame flight-controller barrel receiver magnetic-rail armor-liner
pressure-bladder cartridge warhead filter pressure-vessel heat-exchanger field-coil drive-bell
rotary-feed turret-ring guidance missile-body reactor-stack launch-rail hull-tile roof-tile
deck-tile bulkhead patch-kit
""".split()
# Drawn from the item in the hand (industry/item_models.ts), so that both have the same colours.
ITEMS = Path.cwd() / "assets/runtime/crew/field-items-r001/field"
AS_ITEM = """silica carbonaceous-rock carbon-powder reinforced-polymer water-ice phase-quartz
phase-quartz-lattice pressure-vessel patch-kit coil heat-exchanger armor-liner""".split()
# Thin plates that lie on each other: joined, they lose their sides.
LOOSE = ("silicon-wafer",)
# Closed with fewer, but its windings fray.
AT_LEAST = {"coil": 1100}
LATER = "metal-frame hull-paint slag greens quantum-canister".split()
# Small castings travel as a stack, so they read from the high camera.
STACKED = {
    k: 3
    for k in """iron-ingot nickel-ingot aluminum-ingot tungsten-bar chromium-metal cobalt-metal steel
stainless-steel titanium-alloy alnico tungsten-steel duralumin copper-nickel cobalt-superalloy voidsteel
aetherium-alloy gravimetal phase-nickel sunforged-alloy neutronium-laminate copper-cathode""".split()
}
# As light as the pictures in the inventory; the castings themselves are darker.
BRIGHT = {"iron-ingot": (0.36, 0.40, 0.45), "nickel-ingot": (0.62, 0.57, 0.45)}
# Punched letters are far too small to read on a belt, so they take the colour of the metal.
LETTERS = "Punch oxide"
part, parts = (int(n) for n in sys.argv[sys.argv.index("--") + 1].split("/"))
bpy.ops.wm.read_factory_settings(use_empty=True)
paint = bpy.data.materials.new("stock")
paint.use_nodes = True
colour = paint.node_tree.nodes.new("ShaderNodeVertexColor")
colour.layer_name = "Color"
paint.node_tree.links.new(
    colour.outputs["Color"], paint.node_tree.nodes["Principled BSDF"].inputs["Base Color"]
)
skins = {}


def paint_of(node):
    """Plain colour of a material. A cast skin keeps its colour in a picture."""
    socket = node.inputs["Base Color"]
    if not socket.is_linked:
        return Vector(socket.default_value[:3])
    seen, plain = [socket.links[0].from_node], []
    while seen:
        source = seen.pop()
        if source.type == "TEX_IMAGE":
            image = source.image
            if image.name not in skins:
                px = image.pixels[:]
                skins[image.name] = [
                    (sum(px[c::4]) / (len(px) // 4)) ** 2.2 for c in range(3)
                ]
            return Vector(skins[image.name])
        if source.type == "MIX":  # The colour of an item times the shade in its points.
            plain += [i.default_value for i in source.inputs if i.type == "RGBA" and i.enabled and not i.links]
        seen += [link.from_node for i in source.inputs for link in i.links]
    return Vector((plain or [socket.default_value])[0][:3])


def weld(me, near):
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=near)
    bm.to_mesh(me)
    bm.free()


def inside(me, n=36):
    """The worst of six looks: how much of what is seen is the inside of a surface."""
    tree = BVHTree.FromPolygons([v.co for v in me.vertices], [p.vertices[:] for p in me.polygons], epsilon=0)
    low, high = (Vector(f(v.co[i] for v in me.vertices) for i in range(3)) for f in (min, max))
    worst, slit = 0, max(high - low) * 0.02
    for axis in range(3):
        a, b = (i for i in range(3) if i != axis)
        for sign in (-1, 1):
            way = Vector([sign if i == axis else 0 for i in range(3)])
            hits = bad = 0
            for i in range(n):
                for j in range(n):
                    at = Vector((0, 0, 0))
                    at[a] = low[a] + (high[a] - low[a]) * (i + 0.5) / n
                    at[b] = low[b] + (high[b] - low[b]) * (j + 0.5) / n
                    at[axis] = (low if sign > 0 else high)[axis] - sign
                    place, normal, _, _ = tree.ray_cast(at, way)
                    if not place:
                        continue
                    hits += 1
                    if normal.dot(way) > 0:
                        # Two surfaces in one place are a joint.
                        _, other, _, far = tree.ray_cast(place + way * 1e-5, way, slit)
                        bad += not (other and other.dot(way) < 0)
            worst = max(worst, bad / max(1, hits))
    return worst


done = []
for name in LATER if part == 2 else IDS[part::parts]:
    before = set(bpy.data.objects)
    item = ITEMS / f"part_{name.replace('-', '_')}.glb"
    bpy.ops.import_scene.gltf(
        filepath=str(item if name in AS_ITEM else ROOT / f"industry/r002/{name}.glb")
    )
    added = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in added if o.type == "MESH"]
    for o in meshes:
        world = o.matrix_world.copy()
        o.parent = None
        o.data.transform(world)
        o.matrix_world = Matrix()
        for old in list(o.data.color_attributes):
            o.data.color_attributes.remove(old)
        layer = o.data.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
        skin = next(
            (i for i, m in enumerate(o.data.materials) if not m.name.startswith(LETTERS)), 0
        )
        for p in o.data.polygons:
            letter = o.data.materials[p.material_index].name.startswith(LETTERS)
            material = o.data.materials[skin if letter else p.material_index]
            node = material.node_tree.nodes["Principled BSDF"]
            rgb = paint_of(node)
            if name in BRIGHT and "assay" not in material.name:
                rgb = Vector(BRIGHT[name])
            # Dark metals keep their hue but must stand off the dark belt.
            if name in STACKED and 0.08 < max(rgb) < 0.32:
                rgb = rgb * (0.32 / max(rgb))
            glow = node.inputs["Emission Strength"].default_value
            if glow:
                rgb = rgb.lerp(Vector(node.inputs["Emission Color"].default_value[:3]), 0.5) * 1.15
            # Lift near-black castings so they separate from the belt.
            rgb = Vector(max(c, 0.045) for c in rgb)
            for i in p.loop_indices:
                layer.data[i].color = (*rgb, 1)
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    for extra in added:
        try:
            if extra != o:
                bpy.data.objects.remove(extra)
        except ReferenceError:
            pass
    me = o.data

    def bounds():
        return [
            Vector(f(v.co[i] for v in me.vertices) for i in range(3)) for f in (min, max)
        ]

    low, high = bounds()
    # Lay long stock across the belt, never along it.
    if high.x - low.x > (high.y - low.y) * 1.05:
        me.transform(Matrix.Rotation(1.5707963, 4, "Z"))
        low, high = bounds()
    size = high - low
    k = min(FIT / max(size.x, size.y), HEIGHT / size.z)
    mid = (low + high) / 2
    me.transform(Matrix.Scale(k, 4) @ Matrix.Translation((-mid.x, -mid.y, -low.z)))
    copies = STACKED.get(name, 1)
    high_z = size.z * k
    if copies > 1 and high_z * 2 <= HEIGHT + 0.05:
        extra = o.copy()
        extra.data = me.copy()
        bpy.context.collection.objects.link(extra)
        extra.data.transform(
            Matrix.Translation((0, 0, high_z * 0.98)) @ Matrix.Rotation(1.5707963, 4, "Z") @ Matrix.Scale(0.86, 4)
        )
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        extra.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.join()
        me = o.data
    if name not in LOOSE:
        weld(me, max(size) * k * 1e-5)
    whole, tried = me, []
    count = sum(len(p.vertices) - 2 for p in me.polygons)
    for limit in TRIANGLES:
        if limit < AT_LEAST.get(name, 0):
            continue
        reduced = whole
        if count > limit:
            mod = o.modifiers.new("Reduce", "DECIMATE")
            mod.ratio = limit / count
            reduced = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
            o.modifiers.clear()
        tried.append((inside(reduced), limit, reduced))
        if tried[-1][0] <= OPEN or reduced is whole:
            break
    seen, limit, me = tried[-1] if tried[-1][0] <= OPEN else min(tried, key=lambda t: t[0])
    print("GOOD", name, limit if me is not whole else count, "open", round(seen, 3), "source", round(inside(whole), 3))
    o.data = me
    # Reduction can push corners out, so fit the result once more.
    low, high = bounds()
    size = high - low
    k = min(1, FIT / max(size.x, size.y), HEIGHT / size.z)
    mid = (low + high) / 2
    me.transform(Matrix.Scale(k, 4) @ Matrix.Translation((-mid.x, -mid.y, -low.z)))
    me.materials.clear()
    me.materials.append(paint)
    for p in me.polygons:
        p.material_index = 0
        p.use_smooth = False
    o.name = me.name = name
    done.append(name)
print("STOCK", len(done))
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(
    filepath=str(OUT / f"stock-{part + 1}.glb"),
    export_format="GLB",
    export_apply=True,
    export_animations=False,
    use_selection=True,
)
