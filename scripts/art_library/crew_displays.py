"""Author the modular Atlas displays in Blender 4.3.2.

blender -b --factory-startup --python-exit-code 1 -P scripts/art_library/crew_displays.py -- --out /tmp/displays

Lengths are metres. Floor centre is the origin and +Y faces the aisle
(-Z after GLB export), matching the crew. Stock is placed separately.
"""
import argparse
from math import cos, sin, sqrt
from pathlib import Path
import sys

import bpy
from mathutils import Vector, geometry
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).parent))
from refit_crew_joints import Glb

# Orion Crest: the navy, warm white and crimson of its ships and stations (station_kit/themes.py).
INK, NAVY, SLATE = "12161f", "303a73", "6f7683"
STEEL, HULL, IVORY = "a3a8b0", "d2c9bf", "fff4dd"
RED, COPPER, CYAN = "ae1d38", "f0a030", "7fd0ff"


def colour(hex_rgb):
    def linear(channel):
        s = int(channel, 16) / 255
        return s / 12.92 if s <= .04045 else ((s + .055) / 1.055) ** 2.4

    return tuple(linear(hex_rgb[i:i + 2]) for i in (0, 2, 4))


def material(name, roughness, alpha=1):
    result = bpy.data.materials.new(name)
    result.use_nodes = True
    shader = result.node_tree.nodes.get("Principled BSDF")
    tint = result.node_tree.nodes.new("ShaderNodeVertexColor")
    tint.layer_name = "Enamel"
    result.node_tree.links.new(tint.outputs["Color"], shader.inputs["Base Color"])
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = 0
    shader.inputs["Alpha"].default_value = alpha
    if alpha < 1:
        result.surface_render_method = "BLENDED"
    else:
        result.use_backface_culling = True
    return result


class Casting:
    """Batch shaped courses in one mesh with per-corner pigments and contact shading."""

    def __init__(self):
        self.solids = []
        self.points = []
        self.faces = []
        self.pigments = []

    def loft(self, centre, pigment, rings, axis="z"):
        # Right-handed local frames let the same tooling form feet, fascias and jambs.
        def place(u, v, w):
            local = {"z": (u, v, w), "y": (u, -w, v), "x": (w, u, v)}
            return tuple(a + b for a, b in zip(centre, local[axis]))

        start = len(self.points)
        first = len(self.faces)
        for level, (w, width, depth, cut, dx, dy) in enumerate(rings):
            a, b = width / 2, depth / 2
            outline = [(-a, -b), (a, -b), (a, b), (-a, b)]
            if cut:
                assert 0 < cut < min(a, b)
                outline = [(-a+cut, -b), (a-cut, -b), (a, -b+cut), (a, b-cut),
                           (a-cut, b), (-a+cut, b), (-a, b-cut), (-a, -b+cut)]
            n = len(outline)
            base = len(self.points)
            self.points.extend(place(x + dx, y + dy, w) for x, y in outline)
            if level == 0:
                self.faces.append(tuple(reversed(range(start, start+n))))
            else:
                for i in range(n):
                    j = (i+1) % n
                    self.faces.append((base-n+i, base-n+j, base+j, base+i))
        self.faces.append(tuple(range(base, base+n)))
        self.pigments.extend([colour(pigment)] * (len(self.faces)-first))
        self.solids.append(self.faces[first:])

    def block(self, pigment, x, y, z, width, depth, height, cut=0, bevel=0, axis="z"):
        u, v, w = {"z": (width, depth, height), "y": (width, height, depth),
                   "x": (depth, height, width)}[axis]
        assert 0 <= bevel < min(u, v, w) / 2
        layers = [(-w/2+bevel, 0), (w/2-bevel, 0)]
        if bevel:
            layers = [(-w/2, bevel)] + layers + [(w/2, bevel)]
        self.loft((x, y, z), pigment,
                  [(t, u-2*b, v-2*b, max(cut*.5, cut-b*.6), 0, 0)
                   for t, b in layers], axis)

    def remove_hidden(self):
        # All courses are convex. Cull a polygon only when the same casting
        # encloses all its corners, even at the thin joins between plates.
        points = [Vector(p) for p in self.points]
        enclosed = [set() for _ in points]
        for index, solid in enumerate(self.solids):
            planes = [(points[f[0]], geometry.normal(*(points[i] for i in f[:3]))) for f in solid]
            for i, p in enumerate(points):
                if all((p - origin).dot(n) < -.0001 for origin, n in planes):
                    enclosed[i].add(index)
        visible = [(f, c) for f, c in zip(self.faces, self.pigments)
                   if not set.intersection(*(enclosed[i] for i in f))]
        self.faces, self.pigments = map(list, zip(*visible))

    def bake(self, name, glass=False):
        if not glass:
            self.remove_hidden()
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.points, [], self.faces)
        if mesh.validate():
            raise ValueError(f"Invalid geometry in {name}")
        mesh.update()
        colours = mesh.color_attributes.new(name="Enamel", type="BYTE_COLOR", domain="CORNER")
        if not glass:
            tree = BVHTree.FromPolygons(self.points, self.faces)
        for face, rgb in zip(mesh.polygons, self.pigments):
            assert face.area > 1e-8
            for i in face.loop_indices:
                ao = 1
                if not glass:
                    # Nudge inside this polygon to avoid hits on the bevel's other side.
                    p = mesh.vertices[mesh.loops[i].vertex_index].co.lerp(face.center, .035)
                    ao = contact(tree, p, face.normal)
                colours.data[i].color = (*[c*ao for c in rgb], 1)
        obj = bpy.data.objects.new("GEO-" + name, mesh)
        bpy.context.collection.objects.link(obj)
        mesh.materials.append(material("Sea glass", .19, .17) if glass else material("Enamel", .39))
        obj.select_set(True)


def contact(tree, point, normal):
    """Sample a short cosine-weighted hemisphere. Keep the unlit sides legible."""
    tangent = normal.orthogonal().normalized()
    side = normal.cross(tangent)
    occlusion = 0
    for i in range(8):
        h = (i + .5)/8
        angle = i*2.39996323
        ray = normal*sqrt(h) + (tangent*cos(angle) + side*sin(angle))*sqrt(1-h)
        distance = tree.ray_cast(point + normal*.001, ray, .145)[3]
        if distance is not None:
            occlusion += 1 - distance/.145
    return 1 - .68*occlusion/8


def mannequin_plinth(model, integrated=False):
    b = model.block
    if not integrated:
        b(INK, 0, 0, .024, .84, .74, .048, .16, 0)
        b(STEEL, 0, 0, .053, .90, .8, .046, .18, .009)
    b(NAVY, 0, 0, .073, .85, .75, .038, .163, 0)
    b(SLATE, 0, 0, .089, .7, .60, .013, .132, 0)
    for sign in (-1, 1):
        b(COPPER, .392*sign, 0, .094, .035, .25, .012, .009)
        b(INK, .14*sign, .023, .095, .197, .403, .010, .041)
        b(CYAN, .177*sign, .338, .093, .112, .017, .013)
    b(HULL, 0, .347, .08, .19, .082, .032, .014, .005)
    b(RED, 0, .348, .096, .085, .05, .008, .008)


def suit_locker(model):
    """Sealed pressure case with offset latch, side windows and clear skylight."""
    b = model.block
    b(NAVY, 0, 0, .039, 1.25, 1, .078, .095, .016)
    mannequin_plinth(model, integrated=True)
    b(INK, 0, -.435, 1.116, 1.15, .107, 2.12, .074, .017, "y")
    b(SLATE, 0, -.382, 1.18, .92, .036, 1.87, .14, .009, "y")
    b(NAVY, 0, -.363, 1.18, .86, .025, 1.8, .12, 0, "y")
    b(HULL, 0, -.470, 1.16, .86, .048, 1.78, .104, .012, "y")
    for side in (-1, 1):
        x = .55 * side
        b(NAVY, x, 0, 2.15, .15, .95, .16, .045, .02)
        b(HULL, x, 0, 2.193, .144, .75, .102, .035, .014)
        b(RED, x, -.171, 2.218, .146, .104, .064, .018, .009)
        b(CYAN, .421*side, -.341, 1.19, .026, .029, 1.57, 0)
        for y in (-.401, .401):
            b(INK, x, y, 1.13, .116, .13, 2.18, .03, .013)
            b(HULL, x, y, 1.2, .132, .142, 1.67, .035, .016)
            b(RED, x, y, .359, .139, .151, .109, .037, .011)
            for z in (.205, 2.076):
                b(STEEL, x, y, z, .148, .168, .275, .041, .021)
        for z in (.194, 2.062):
            b(SLATE, x, 0, z, .108, .748, .158, .04, .013)
        b(HULL, .597*side, 0, .193, .042, .643, .145, .038, 0, "x")
        b(COPPER, .426*side, .463, .132, .113, .032, .047, .009, 0, "y")
    for y in (-.411, .411):
        b(SLATE, 0, y, 2.15, 1.082, .151, .158, .032, .018)
        b(HULL, 0, y, 2.183, .928, .161, .123, .028, .012)
    b(INK, 0, .484, 2.16, .703, .018, .067, .019, 0, "y")
    b(CYAN, 0, .495, 2.16, .521, .010, .025, .008, 0, "y")
    b(SLATE, 0, .43, .113, 1.102, .104, .114, .021, .015)
    b(INK, .527, .416, 1.04, .149, .143, .459, .019, .013)
    b(COPPER, .535, .48, 1.028, .081, .04, .242, .021, 0, "y")
    for z in (.546, 1.752):
        b(NAVY, -.537, .45, z, .147, .084, .155, .025, .009)
        b(STEEL, -.537, .475, z, .094, .05, .105, .014, 0)
    for j in range(-3, 4):
        b(NAVY, j*.063, -.495, 1.81, .033, .010, .139, .01, 0, "y")

    # Single double-sided panes avoid double tinting the suit at grazing angles.
    glass = Casting()
    glass.points = [(x, y, z) for z in (.125, 2.15)
                    for x, y in ((-.55, -.4), (.55, -.4), (.55, .41), (-.55, .41))]
    glass.faces = [(1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)]
    glass.pigments = [colour("7fd0ff")] * 4
    glass.bake("locker-glazing", glass=True)


def suit_rack(model):
    """Twin rear uprights support the cantilevered hanging rail."""
    b = model.block
    mannequin_plinth(model)
    b(INK, 0, -.309, .059, 1.155, .198, .109, .035, .018)
    b(SLATE, 0, -.291, 2.114, 1.159, .141, .131, .04, .016)
    b(NAVY, 0, -.035, 2.115, 1.145, .084, .076, .017, .012)
    b(STEEL, 0, -.035, 2.114, .563, .103, .093, .029, .011)
    b(CYAN, 0, .015, 2.104, .333, .014, .033, .007, 0, "y")
    for side in (-1, 1):
        x = side*.511
        b(STEEL, x, 0, .067, .178, .9, .134, .061, .021)
        b(RED, x, .298, .12, .166, .108, .073, .024, .011)
        b(NAVY, x, -.292, 1.12, .132, .144, 2.099, .037, .014)
        b(HULL, x, -.285, .934, .143, .154, 1.412, .042, .018)
        b(RED, x, -.292, 1.658, .146, .162, .114, .039, .012)
        b(STEEL, x, -.169, 2.082, .162, .463, .236, .079, .022, "x")
        b(HULL, x, -.158, 2.11, .178, .478, .174, .053, .014, "x")
        b(INK, x, -.211, .922, .066, .033, 1.091, .025, 0, "y")
        b(CYAN, x, -.193, 1.26, .024, .011, .285, .009, 0, "y")
        for z in (.586, 1.428):
            b(NAVY, x, -.138, z, .089, .21, .076, .018, .012)
            b(COPPER, x, -.034, z, .115, .085, .112, .022, .011)


def gear_rack(model):
    """Three bays centred on the mounting plane y=0. Keep their fronts open."""
    b = model.block
    b(INK, 0, 0, .08, 1.54, .705, .16, .079, .016)
    b(STEEL, 0, -.005, .174, 1.595, .74, .135, .075, .023)
    b(NAVY, 0, -.265, .914, 1.55, .105, 1.565, .048, .013, "y")
    b(SLATE, 0, -.195, 1.632, 1.595, .291, .176, .047, .019)
    b(HULL, 0, -.196, 1.69, 1.566, .302, .108, .062, .015)
    for s in (-1, 1):
        x = s*.729
        b(NAVY, x, -.194, .916, .116, .279, 1.626, .043, .013)
        b(HULL, x, -.173, .94, .138, .274, 1.183, .095, .021, "x")
        b(RED, x, -.158, 1.297, .142, .272, .13, .032, .009, "x")
        b(SLATE, x, -.082, .307, .139, .533, .252, .09, .017, "x")
        b(COPPER, x, .211, .185, .135, .154, .149, .026, .011)
        b(STEEL, s*.25, -.178, .912, .053, .086, 1.327, .014, .009)
    for index, x in enumerate((-.5, 0, .5), 1):
        b(INK, x, -.209, .919, .327, .051, 1.319, .055, .011, "y")
        for z in (.381, .604, .827, 1.05, 1.273, 1.496):
            b(SLATE, x, -.182, z, .236, .018, .049, .012, 0, "y")
        b(NAVY, x, .051, .245, .393, .399, .067, .069, .012)
        b(INK, x, -.047, 1.632, .322, .047, .102, .022, .009, "y")
        b(CYAN, x, -.022, 1.632, .181, .011, .023, .005, 0, "y")
        for j in range(index):
            b(RED, x + .056*(j-(index-1)/2), -.19, 1.744, .036, .144, .012, .009)
        for side in (-1, 1):
            b(STEEL, x+side*.132, -.109, 1.05, .051, .193, .096, .025, 0, "x")
            b(COPPER, x+side*.132, -.031, 1.05, .069, .094, .099, .019, 0)
        b(INK, x, .362, .168, .342, .017, .062, .016, 0, "y")
        b(IVORY, x, .372, .172, .152, .006, .021)


def supply_crate(model):
    """A small brother of the pressed cases of the freight set (freight.py), in the same yellow and white."""
    b = model.block
    deep, slate, yellow, white, red = "0b0f1d", "1b2338", "ffb300", "f4f6f8", "d4101f"
    b(slate, 0, 0, .05, .98, .68, .1, .06, .012)
    b(deep, 0, 0, .3, .94, .64, .48, .05)
    b(yellow, 0, 0, .125, 1.04, .74, .05, .07, .012)
    # The lid stands on a dark joint and carries its mark in a sunk field.
    b(deep, 0, 0, .52, .98, .68, .06, .06)
    b(yellow, 0, 0, .59, 1.06, .76, .1, .08, .02)
    b(deep, 0, 0, .637, .7, .5, .012, .08)
    b(yellow, 0, 0, .648, .62, .42, .03, .07, .01)
    for x in (-.14, 0, .14):
        b(white, x, 0, .665, .08, .26, .012, .02, 0)
    for s in (-1, 1):
        for t in (-1, 1):
            # Corners that stand proud, with a cap that the next one sits on.
            b(yellow, .465*t, .315*s, .33, .17, .17, .42, .045, .016)
            b(white, .47*t, .32*s, .635, .16, .16, .13, .045, .016)
            b(deep, .47*t, .32*s, .6955, .07, .07, .009, .02)
            b(white, .47*t, .32*s, .07, .16, .16, .14, .045, .016)
        for x in (-.27, -.09, .09, .27):
            b(yellow, x, .335*s, .33, .11, .05, .36, .018, .008, "y")
        for y in (-.12, .12):
            b(yellow, .485*s, y, .33, .05, .13, .36, .018, .008, "x")
        # A white shield with two red clasps on the front and on the back.
        b(white, 0, .366*s, .34, .34, .03, .2, .035, .008, "y")
        b(slate, 0, .383*s, .34, .2, .01, .08, .02, 0, "y")
        for t in (-1, 1):
            b(red, .29*t, .372*s, .505, .1, .056, .15, .02, .01, "y")
        # A grip on each end.
        b(slate, .515*s, 0, .36, .03, .3, .13, .03, .008, "x")
        b(red, .536*s, 0, .37, .028, .22, .04, .012, .006, "x")


def practice_dummy(model):
    """Blank articulated form. Offset limbs leave negative space at the joints."""
    b = model.block
    shell, pad, flex, trim = "b9bfc3", "858d96", "414853", "e0e3e0"
    b(flex, 0, 0, .036, .8, .7, .072, .208, .009)
    b(pad, 0, 0, .068, .765, .647, .049, .185, .009)
    b(flex, 0, 0, .996, .243, .213, .325, .065, .017)
    b(pad, 0, 0, .926, .382, .248, .165, .061, .035)
    b(shell, 0, 0, 1.058, .288, .252, .104, .06, .016)
    model.loft((0, 0, 0), shell, [
        (1.122, .291, .218, .052, 0, 0), (1.176, .331, .251, .063, 0, 0),
        (1.351, .456, .315, .072, 0, 0), (1.437, .439, .291, .077, 0, 0),
        (1.498, .284, .22, .058, 0, 0)])
    b(flex, 0, 0, 1.537, .148, .151, .174, .049, .011)
    b(trim, 0, 0, 1.5, .218, .19, .04, .062, 0)
    model.loft((0, .015, 0), shell, [
        (1.575, .134, .154, .034, 0, .028), (1.646, .214, .218, .054, 0, .017),
        (1.76, .245, .263, .071, 0, 0), (1.84, .213, .224, .063, 0, -.013),
        (1.88, .142, .163, .044, 0, -.019)])
    b(trim, 0, .129, 1.727, .172, .046, .136, .038, .012, "y")
    b(pad, 0, .152, 1.737, .12, .007, .014)
    b(pad, 0, .142, 1.332, .24, .054, .155, .046, .009, "y")
    for s in (-1, 1):
        b(trim, .043*s, .17, 1.332, .041, .009, .074, .011, 0, "y")
        b(pad, .117*s, -.006, 1.712, .035, .111, .115, .031, 0, "x")
        b(flex, .126*s, 0, .543, .094, .105, .744, .038, .014)
        b(shell, .125*s, 0, .71, .154, .203, .306, .046, .031)
        b(pad, .126*s, .031, .516, .135, .165, .127, .031, .02)
        b(shell, .133*s, -.009, .343, .134, .171, .259, .045, .024)
        b(pad, .133*s, .058, .15, .152, .289, .132, .05, .026)
        b(flex, .25*s, 0, 1.4, .141, .142, .143, .041, .025)
        b(pad, .298*s, 0, 1.4, .139, .196, .174, .044, .023)
        b(shell, .298*s, -.012, 1.238, .123, .156, .229, .039, .022)
        b(flex, .298*s, 0, 1.1, .099, .128, .174, .029, .016)
        b(shell, .301*s, .019, .959, .111, .146, .214, .034, .021)
        b(flex, .301*s, .036, .859, .079, .102, .106, .029, .012)
        b(pad, .301*s, .056, .771, .103, .14, .141, .036, .018)


def export(out, build, size):
    name = build.__name__.replace("_", "-")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    model = Casting()
    build(model)
    model.bake(name)
    path = out / (name + ".glb")
    bpy.ops.export_scene.gltf(filepath=str(path), use_selection=True, export_yup=True,
                              export_animations=False, export_vertex_color="ACTIVE")
    asset = Glb(path)
    parts = [p for m in asset.doc["meshes"] for p in m["primitives"]]
    assert len(parts) == (2 if build == suit_locker else 1)
    total = 0
    for p in parts:
        assert {"NORMAL", "POSITION", "COLOR_0"} <= p["attributes"].keys()
        total += asset.doc["accessors"][p["indices"]]["count"] // 3
    bounds = [asset.doc["accessors"][p["attributes"]["POSITION"]] for p in parts]
    for axis, span in enumerate(size):
        minimum = 0 if axis == 1 else -span/2
        assert abs(min(b["min"][axis] for b in bounds) - minimum) < .0001, (name, bounds)
        assert abs(max(b["max"][axis] for b in bounds) - minimum - span) < .0001, (name, bounds)
    if build == suit_locker:
        assert any(m.get("alphaMode") == "BLEND" for m in asset.doc["materials"])
    assert total <= 2200
    print(name, total, "triangles", len(asset.original), "bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--only", help="One of them, e.g. supply-crate")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    for build, size in ((suit_locker, (1.25, 2.25, 1)), (suit_rack, (1.2, 2.2, .9)), (mannequin_plinth, (.9, .1, .8)),
                        (practice_dummy, (.8, 1.88, .7)), (gear_rack, (1.6, 1.75, .75)), (supply_crate, (1.1, .7, .8))):
        if args.only in (None, build.__name__.replace("_", "-")):
            export(out, build, size)
