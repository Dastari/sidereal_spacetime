"""Build the proposed EVA dispenser with Blender 4.3 from the project root.

blender -b --factory-startup --python-exit-code 1 -P scripts/art_library/airlock/build.py
Append -- /absolute/review/directory to save an editable .blend and two renders.
The existing cargo.fluid.medium art and game asset pins are left untouched.
"""
import json
import math
from pathlib import Path
import struct
import sys

import bpy
from mathutils import Vector

OUT = Path(__file__).resolve().parents[3] / "assets/art-library/airlock/r001"
REVIEW = Path(sys.argv[sys.argv.index("--") + 1]) if "--" in sys.argv else None
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def paint(name, rgb, metal=0.12, glow=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"].inputs
    p["Base Color"].default_value = (*rgb, 1)
    p["Metallic"].default_value = metal
    p["Roughness"].default_value = 0.35
    if glow:
        p["Emission Color"].default_value = (*rgb, 1)
        p["Emission Strength"].default_value = glow
    return m


# Use the deck kit's indexed material names so the ship palette can recolour it.
white = paint("slot0_primary", (.74, .82, .96))
blue = paint("slot1_secondary", (.032, .105, .35))
orange = paint("slot2_accent", (.97, .19, .016))
navy = paint("slot3_trim", (.019, .036, .106))
steel = paint("slot4_metal", (.30, .39, .55), .69)
rubber = paint("slot5_dark", (.009, .017, .034), .03)
cyan = paint("slot6_emit_a", (.012, .71, 1), .05, 1.4)
amber = paint("slot7_emit_b", (1, .38, .028), .05, 1.2)


def finish(name, mat, bevel=0):
    ob = bpy.context.object
    ob.name = name
    ob.data.materials.append(mat)
    # Sub-6 mm edge breaks add geometry without changing the deck-view silhouette.
    if bevel >= .006:
        mod = ob.modifiers.new("Edge break", "BEVEL")
        mod.width = bevel
        mod.segments = 1
        mod.angle_limit = .82
    return ob


def block(name, mat, pos, size, bevel=.008, tilt=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=pos)
    obj = bpy.context.object
    obj.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.rotation_euler.y = math.radians(tilt)
    return finish(name, mat, min(min(size) / 3, bevel))


def cylinder(name, mat, pos, radius, height, bevel=.006, sides=16, front=False):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=sides, radius=radius, depth=height, location=pos,
        rotation=(math.pi / 2 if front else 0, 0, 0))
    return finish(name, mat, bevel if radius >= .20 else 0)


def tube(name, mat, path, radius, resolution=4):
    data = bpy.data.curves.new(name, "CURVE")
    data.dimensions = "3D"
    data.resolution_u = resolution
    data.bevel_depth = radius
    data.bevel_resolution = 1
    data.use_fill_caps = True
    curve = data.splines.new("BEZIER")
    curve.bezier_points.add(len(path) - 1)
    for point, pos in zip(curve.bezier_points, path):
        point.co = pos
        point.handle_left_type = point.handle_right_type = "AUTO"
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    ob.data.materials.append(mat)


def stencil(label, pos, width, mat):
    bpy.ops.object.text_add(location=pos, rotation=(math.pi / 2, 0, math.pi))
    obj = finish("Placard " + label, mat)
    obj.data.body = label
    obj.data.align_x = obj.data.align_y = "CENTER"
    obj.data.resolution_u = 2
    obj.data.space_character = 1.1
    bpy.context.view_layer.update()
    obj.scale *= width / obj.dimensions.x


# Deck envelope: X across the wall, +Y access side, Z up. All sizes in metres.
block("Skid", navy, (0, 0, .072), (.986, .956, .108), .033)
block("Skid lip", steel, (0, 0, .124), (.944, .907, .057), .017)
block("Hose tray", rubber, (0, .35, .148), (.821, .178, .025))
for s in (-1, 1):
    for t in (-1, 1):
        block("Rubber foot", rubber, (.39*s, .408*t, .03), (.19, .15, .06))
        block("Crash buffer", blue, (.444*s, .412*t, .132), (.112, .176, .125), .023)
        cylinder("Anchor", steel, (.444*s, .419*t, .196), .031, .013, .002, 8)
    block("Docking lug", steel, (.308*s, .481, .088), (.106, .029, .048))
    block("Lug slot", rubber, (.308*s, .497, .088), (.063, .006, .022), 0)
block("Back rail", navy, (0, -.422, .548), (.841, .098, .815), .03)
block("Back rail cap", white, (0, -.417, .971), (.871, .115, .08), .018)

# The pressure vessel is offset from the upright metering column.
x, y = .143, -.068
for z, radius, height, mat, edge in [
        (.193, .312, .104, navy, .018),
        (.246, .29, .045, steel, .008),
        (.639, .276, .824, white, .065),
        (.33, .29, .086, blue, .009),
        (.391, .279, .019, orange, .003),
        (.877, .29, .08, blue, .009),
        (.938, .279, .019, orange, .003),
        (1.04, .184, .064, steel, .01),
        (1.082, .157, .055, navy, .008),
        (1.127, .098, .056, steel, .007),
        (1.159, .114, .037, orange, .006),
        (1.18, .048, .025, rubber, .004)]:
    cylinder("Tank", mat, (x, y, z), radius, height, edge, 16 if radius > .2 else 12)
for z in (.33, .877):
    block("Tensioner", navy, (x, .217, z), (.156, .041, .09))
    block("Catch", steel, (x, .24, z), (.078, .017, .055), .004)
for s in (-1, 1):
    # Square carry rails leave the cut-off valve accessible from above.
    px = x + .201*s
    for py in (-.304, .131):
        block("Carry upright", navy, (px, py, 1.027), (.056, .062, .352))
    block("Carry rail", blue, (px, -.086, 1.209), (.072, .515, .082), .018)
    block("Insulated grip", rubber, (px, -.086, 1.209), (.077, .245, .081), .011)

# Flush fill pictogram and EVA placard. Glyphs export as geometry.
block("ID bezel", navy, (x, .194, .616), (.264, .055, .346), .017)
block("ID inset", blue, (x, .223, .622), (.239, .014, .30))
stencil("EVA", (x, .232, .689), .191, white)
stencil("PROP", (x, .232, .604), .174, white)
for i in range(3):
    block("Service stripes", orange, (x + .056*(i-1), .232, .528),
          (.036, .006, .054), 0, -23)

# Feed manifold, service column and ten-segment sight gauge.
px = -.288
block("Pump", blue, (px, -.037, .616), (.291, .674, .936), .043)
block("Service cover", white, (px, .286, .637), (.294, .108, .836), .027)
block("Gauge bezel", navy, (px, .342, .731), (.208, .041, .556), .015)
block("Sight glass", rubber, (px, .364, .713), (.161, .018, .412))
for i in range(10):
    block("Level %02d" % i, cyan,
          (px+.012, .376, .544 + i*.037), (.104, .013, .025), .003)
    if i in (0, 4, 9):
        block("Gauge scale", white, (px-.057, .374, .544 + i*.037),
              (.022, .009, .009), 0)
stencil("FUEL", (px, .365, .956), .146, white)
block("Service cap", navy, (px, -.038, 1.082), (.316, .702, .057), .016)
for i in range(4):
    block("Cooling fins", steel, (px, -.30 + .063*i, 1.119), (.191, .031, .022), .004)
# A raised drop glyph on the top face reads even from directly above.
block("Fill label", navy, (px, .057, 1.115), (.221, .2, .019), .006)
outline = [(0, -.082), (.05, -.006), (.058, .028), (.046, .059),
           (.021, .075), (-.021, .075), (-.046, .059), (-.058, .028),
           (-.05, -.006)]
mesh = bpy.data.meshes.new("Propellant symbol")
mesh.from_pydata([(px+dx, .058+dy, 1.126) for dx, dy in outline], [],
                 [list(range(len(outline)))])
mesh.materials.append(cyan)
scene.collection.objects.link(bpy.data.objects.new(mesh.name, mesh))
block("Ready", amber, (px, .228, 1.116), (.161, .047, .024))
for z in (.27, .879):
    block("Belt", navy, (-.438, -.039, z), (.04, .558, .08))
for i in range(4):
    block("Intake", rubber, (-.436, -.031, .51+i*.056), (.016, .329, .026))
cylinder("Outlet", navy, (px, .341, .338), .088, .102, front=True)
cylinder("Coupling", orange, (px, .402, .338), .061, .058, sides=8, front=True)
cylinder("Swivel", steel, (px, .431, .338), .044, .045, front=True)
tube("Flexible delivery line", rubber, [
    (px, .43, .338), (px, .465, .302), (-.219, .449, .231),
    (.06, .418, .217), (.281, .378, .266), (.343, .334, .39),
    (.348, .322, .522)], .027)
# The handpiece clips onto a stand-off so it clears the ID plate.
block("Nozzle cradle", navy, (.345, .209, .708), (.11, .185, .186), .016)
block("Grip", rubber, (.348, .32, .65), (.08, .09, .264), .018)
for z in (.51, .562, .74):
    cylinder("Grip ferrule", steel, (.348, .32, z), .052, .024, .003, 10)
block("Trigger", amber, (.301, .32, .658), (.029, .057, .106), .006, 14)
block("Nozzle", orange, (.348, .312, .809), (.119, .126, .131), .021)
cylinder("Barrel", steel, (.348, .312, .903), .044, .088, .003, 10)
cylinder("Socket", rubber, (.348, .312, .959), .051, .057, .003, 10)
cylinder("Recess", navy, (.348, .312, .989), .035, .006, 0, 10)

if REVIEW:
    REVIEW.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(REVIEW / "eva-propellant.blend"))

# A single rigid mesh, batched by the shared paint slots.
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.convert(target="MESH")
bpy.ops.object.join()
model = bpy.context.object
model.name = model.data.name = "eva-propellant"
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
model["status"] = "proposed"
model["frame"] = "footprint centre on floor, front +Y"
model["socket"] = "cargo.fluid.medium"
# An instance renderer can dim empty bars by height without affecting the lid glyph.
model["meter"] = {"slot": "slot6_emit_a", "firstHeightM": .544, "pitchM": .037, "count": 10}
OUT.mkdir(parents=True, exist_ok=True)
glb = OUT / "eva-propellant.glb"
bpy.ops.export_scene.gltf(filepath=str(glb), export_format="GLB", export_yup=True,
                          export_animations=False, export_extras=True, export_texcoords=False)

# Check actual exported positions in glTF axes, including the hose bend.
raw = glb.read_bytes()
n = struct.unpack_from("<I", raw, 12)[0]
doc = json.loads(raw[20:20+n])
prims = doc["meshes"][0]["primitives"]
assert len(doc["meshes"]) == 1 and len(prims) <= 8
triangles = sum(doc["accessors"][p["indices"]]["count"] // 3 for p in prims)
assert triangles < 4000
for p in prims:
    accessor = doc["accessors"][p["attributes"]["POSITION"]]
    for i, (lo, hi) in enumerate([(-.5, .5), (0, 1.25), (-.5, .5)]):
        assert lo - 1e-5 <= accessor["min"][i] <= accessor["max"][i] <= hi + 1e-5
print(glb, triangles, "triangles", len(raw), "bytes")

if REVIEW:
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = False
    scene.render.resolution_x = scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.world = bpy.data.worlds.new("Review studio")
    scene.world.color = (.09, .115, .18)
    focus = Vector((0, 0, .61))
    for position, energy, hue in [((2, 3, 4), 255, (1, .92, .85)),
                                  ((-3, 2, 2), 164, (.69, .78, 1)),
                                  ((0, -2, 3), 230, (.57, .81, 1))]:
        bpy.ops.object.light_add(type="AREA", location=position)
        light = bpy.context.object
        light.data.energy, light.data.size, light.data.color = energy, 2, hue
        light.rotation_euler = (focus-light.location).to_track_quat("-Z", "Y").to_euler()
    bpy.ops.object.camera_add()
    camera = scene.camera = bpy.context.object
    camera.data.type, camera.data.ortho_scale = "ORTHO", 1.95
    for view, pos in [("crew", (1.4, 3.8, 2.38)), ("deck", (-2.1, 3.8, 4.7))]:
        camera.location = pos
        camera.rotation_euler = (focus-camera.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(REVIEW / (view + ".png"))
        bpy.ops.render.render(write_still=True)
