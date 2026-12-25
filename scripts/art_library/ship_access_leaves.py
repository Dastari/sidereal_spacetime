"""New leaves for the outer doors of the ships that still wear the first hull (#509).

blender -b --factory-startup -noaudio -P scripts/art_library/ship_access_leaves.py -- [--wall hull-access/native.deck ...]

With --wall it makes only the lighter copy of these wall pieces (minutes each, so run them side by side); without it
the leaves and the lists, which take the wall pieces that are there.

Both sides follow the doors of the new ships (art bible, Ships, H15): a pale leaf, a dark foot and rail, the stripe in
the strong colour of the faction, a window beside the edge that leads and one line of light. Every leaf keeps the box
of the one it replaces, so frames, collision, seals and the way it slides stay as they are. The two wall pieces round
the doors lose the triangles nobody can see. Everything else is copied. Author axes: X along the door, Y outward, Z up.
"""

import hashlib
import importlib.util
import json
import shutil
import sys
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("kit", ROOT / "scripts/art/build_ship_access_doors.py")
kit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(kit)

GLASS = {"colour": [0.03, 0.09, 0.17], "family": "glass", "kind": "authored-access", "strength": 0}
kit.PALETTE["access.glass"] = (tuple(GLASS["colour"]), "glass", 0)
RUNTIME = ROOT / "assets/runtime"
# Old folder, new folder, the files that list the pieces, and the revision they state.
PACKS = [
    ("hull-access/r001", "hull-access/r002", ["manifest.json", "wayfarer.json"], "r001", "r002"),
    ("wayfarer-access/r002", "wayfarer-access/r003", ["doors.json"], "r002", "r003"),
]
PROFILE = ROOT / "packages/content/src/wayfarer-access-profile.v2.json"

# Metres above the foot of the leaf.
FOOT, STRIPE, PLATE, PANE = 0.13, (0.56, 0.69), 0.75, (0.94, 1.50)
# The foot stands back outside, as in the old leaves: the yellow and black strip of the sill shows below the door. Top of
# each step above the floor of the ship, and how far it stays behind the outer face.
STEPS = {"cargo": [(0.048, 0.166), (0.10, 0.10)], "personnel": [(0.065, 0.226), (0.15, 0.146)]}
OUT, IN = 0.052, 0.034  # how far the relief stands off the body, outside and inside


def relief(leaf, name, x0, x1, z0, z1, base, top, slot, chamfer, bevel=0.007):
    """A plate that lies on something: no back, one soft edge round the front. 38 triangles."""
    way = 1 if top > base else -1
    bevel = min(bevel, abs(top - base) * 0.6, (x1 - x0) / 5, (z1 - z0) / 5)
    chamfer = min(chamfer, (x1 - x0) / 4, (z1 - z0) / 4)

    def ring(y, inset):
        a, b, c, d = x0 + inset, x1 - inset, z0 + inset, z1 - inset
        k = max(0.001, chamfer - inset * 0.586)
        flat = ((a + k, c), (b - k, c), (b, c + k), (b, d - k), (b - k, d), (a + k, d), (a, d - k), (a, c + k))
        return [(x, y, z) for x, z in flat]

    points = ring(base, 0) + ring(top - way * bevel, 0) + ring(top, bevel)
    faces = [tuple(range(16, 24))]
    faces += [(r + i, r + (i + 1) % 8, r + (i + 1) % 8 + 8, r + i + 8) for r in (0, 8) for i in range(8)]
    # Counted this way round the plate looks along -Y.
    if way > 0:
        faces = [tuple(reversed(f)) for f in faces]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces)
    mesh.update()
    piece = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(piece)
    for face in mesh.polygons:
        face.use_smooth = True
    kit.finish(piece, leaf, name, slot, 0)
    soft = piece.modifiers.new("Weighted face normals", "WEIGHTED_NORMAL")
    soft.weight = 90
    bpy.context.view_layer.objects.active = piece
    bpy.ops.object.modifier_apply(modifier=soft.name)


def side(leaf, tag, face, depth, x, z, lead, light, foot=None):
    """One side of a leaf: `face` is the surface of the body, `depth` how far the relief stands off it, with its sign.
    `foot`: where the leaf begins above steps of its own."""
    (x0, x1), (z0, z1) = x, z

    def plate(name, a, b, c, d, start, end, slot, chamfer=0.02):
        relief(leaf, f"{tag}-{name}", a, b, c, d, face + depth * start, face + depth * end, slot, chamfer)

    rail = z1 - 0.11
    if foot is None:
        foot = z0 + FOOT
        plate("foot", x0 + 0.012, x1 - 0.012, z0 + 0.012, foot, 0, 0.55, "trim")
    plate("low", x0 + 0.03, x1 - 0.03, foot + 0.025, z0 + STRIPE[0] - 0.02, 0, 0.4, "white", 0.03)
    plate("stripe", x0 + 0.012, x1 - 0.012, z0 + STRIPE[0], z0 + STRIPE[1], 0, 0.5, "red", 0.006)
    plate("high", x0 + 0.03, x1 - 0.03, z0 + PLATE, rail - 0.025, 0, 0.4, "white", 0.05)
    plate("rail", x0 + 0.012, x1 - 0.012, rail, z1 - 0.012, 0, 0.55, "trim")
    # The window stands beside the edge that leads, so that it shows in a half open door.
    wide = min(0.31, (x1 - x0) * 0.4)
    inner = x1 - 0.15 if lead > 0 else x0 + 0.15
    a, b = (inner - wide, inner) if lead > 0 else (inner, inner + wide)
    c, d = z0 + PANE[0], min(z0 + PANE[1], rail - 0.12)
    rim = 0.045
    for name, box in (
        ("left", (a - rim, a, c - rim, d + rim)),
        ("right", (b, b + rim, c - rim, d + rim)),
        ("sill", (a, b, c - rim, c)),
        ("head", (a, b, d, d + rim)),
    ):
        plate("window-" + name, *box, 0.3, 1, "navy", 0.012)
    plate("pane", a, b, c, d, 0.35, 0.55, "glass", 0.006)
    # One line of light along the edge that leads.
    edge = x1 - 0.062 if lead > 0 else x0 + 0.062
    plate("lamp-seat", edge - 0.02, edge + 0.02, z0 + 0.80, rail - 0.10, 0.3, 0.75, "trim", 0.006)
    plate("lamp", edge - 0.009, edge + 0.009, z0 + 0.83, rail - 0.13, 0.7, 0.95, light, 0.004)
    # Something for the hand below the window, or a vent where the leaf is wide.
    grip = z0 + 0.84
    if x1 - x0 < 1.3:
        plate("grip-seat", a, b, grip - 0.035, grip + 0.035, 0.3, 0.6, "trim", 0.01)
        plate("grip", a + 0.04, b - 0.04, grip - 0.012, grip + 0.012, 0.6, 1, "metal", 0.006)
    else:
        far = x0 + 0.16 if lead > 0 else x1 - 0.16
        long = min(0.75, (x1 - x0) * 0.34)
        p, q = (far, far + long) if lead > 0 else (far - long, far)
        plate("vent", p, q, z0 + 1.06, z0 + 1.38, 0.3, 0.55, "navy", 0.03)
        for i in range(5):
            at = z0 + 1.10 + i * 0.056
            plate(f"fin-{i}", p + 0.03, q - 0.03, at, at + 0.026, 0.5, 0.9, "grey", 0.004)


def draw(name, low, high):
    """`low` and `high` are the box of the old leaf."""
    x, z = (low[0], high[0]), (low[2], high[2])
    cargo = name.startswith("cargo")
    # Freight leaves meet in the middle, a personnel leaf slides towards its pocket.
    lead = (1 if name.endswith("left") else -1) if cargo else (-1 if "reverse" in name else 1)
    light = "amber" if cargo else "cyan"
    back, front = low[1] + IN, high[1] - OUT
    # Two pale plates on a dark core: the thickness shows when the door stands open.
    skin = min(0.045, (front - back) * 0.3)
    low_edge = z[0]
    for i, (upper, behind) in enumerate(STEPS["cargo" if cargo else "personnel"]):
        if upper - low_edge > 0.02:
            relief(name, f"step-{i}", x[0] + 0.012, x[1] - 0.012, low_edge, upper + 0.006, back + skin, high[1] - behind, "trim", 0.006)
        low_edge = max(low_edge, upper)
    relief(name, "core-out", x[0] + 0.008, x[1] - 0.008, low_edge + 0.006, z[1] - 0.006, (back + front) / 2, front - skin, "rubber", 0.01)
    relief(name, "core-in", x[0] + 0.008, x[1] - 0.008, z[0] + 0.006, z[1] - 0.006, (back + front) / 2, back + skin, "rubber", 0.01)
    relief(name, "outside", *x, low_edge, z[1], front - skin, front, "white", 0.03, 0.014)
    relief(name, "inside", *x, *z, back + skin, back, "white", 0.03, 0.014)
    side(name, "out", front, OUT, x, z, lead, light, low_edge)
    side(name, "in", back, -IN, x, z, lead, light)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def lighter(path, output):
    """The same wall piece without the triangles that lie inside another part or flat in a plate."""
    import unseen

    # These pieces have a hundred thousand triangles of a few centimetres: few rays for the small ones, all for the rest.
    # From fixed numbers: the module keeps what the last piece has set.
    many, few = list(unseen.sphere(unseen.RAYS)), list(unseen.sphere(48))
    # An empty file for every piece: a material that is there already would give the next one another name.
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    (piece,) = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    data = piece.data
    data.calc_loop_triangles()
    points = [v.co.copy() for v in data.vertices]
    triangles = [tuple(points[i] for i in t.vertices) for t in data.loop_triangles]
    around, hidden = [unseen.tree(triangles)], set()
    for t, (a, b, c) in zip(data.loop_triangles, triangles):
        size = max((b - a).length, (c - b).length, (a - c).length)
        unseen.DIRECTIONS, unseen.SPACING = (few, 0.05) if size < 0.12 else (many, max(0.05, size / 12))
        # Both sides: the materials show them, and mirrored parts have their front inside.
        if not unseen.seen((a, b, c), around) and not unseen.seen((a, c, b), around):
            hidden.add(t.polygon_index)
    import bmesh

    mesh = bmesh.new()
    mesh.from_mesh(data)
    mesh.faces.ensure_lookup_table()
    bmesh.ops.delete(mesh, geom=[mesh.faces[i] for i in hidden], context="FACES")
    mesh.to_mesh(data)
    mesh.free()
    bpy.ops.object.select_all(action="DESELECT")
    piece.select_set(True)
    bpy.context.view_layer.objects.active = piece
    bpy.ops.export_scene.gltf(
        filepath=str(output), export_format="GLB", use_selection=True, export_apply=False, export_yup=True,
        export_extras=True, export_cameras=False, export_lights=False,
    )
    print("LIGHTER", path.name, len(triangles), "->", len(triangles) - len(hidden), flush=True)


def count(data):
    doc = json.loads(data[20 : 20 + int.from_bytes(data[12:16], "little")])
    return sum(doc["accessors"][p["indices"]]["count"] // 3 for m in doc["meshes"] for p in m["primitives"])


def main():
    walls = sys.argv[sys.argv.index("--wall") + 1 :] if "--wall" in sys.argv else []
    pins = {}
    for old, new, *_ in PACKS:
        for wall in walls:
            family, name = wall.split("/")
            if old.startswith(family + "/"):
                (RUNTIME / new).mkdir(parents=True, exist_ok=True)
                lighter(RUNTIME / old / f"{name}.glb", RUNTIME / new / f"{name}.glb")
    if walls:
        return
    for old, new, lists, was, now in PACKS:
        source, target = RUNTIME / old, RUNTIME / new
        target.mkdir(parents=True, exist_ok=True)
        pack = json.loads((source / lists[0]).read_text())
        rows = {p["id"]: p for p in pack["pieces"]}
        for listed in lists[1:]:
            rows |= {p["id"]: p for p in json.loads((source / listed).read_text())["pieces"]}
        # The old Wayfarer's wall pieces stand in its profile.
        for path in sorted(source.glob("*.glb")):
            if not (path.stem.startswith("native.") and (target / path.name).exists()):
                shutil.copyfile(path, target / path.name)
        bpy.ops.object.select_all(action="SELECT")
        bpy.ops.object.delete(use_global=False)
        kit.GROUPS.clear()
        leaves = [p for p in rows.values() if p["id"].split(".")[-1] in ("leaf", "left", "right")]
        for row in leaves:
            draw(row["id"], row["boundsMin"], row["boundsMax"])
        for row in leaves:
            got = kit.export_group(row["id"], kit.GROUPS[row["id"]], target)
            for k in range(3):
                assert got["boundsMin"][k] >= row["boundsMin"][k] - 1e-5, (row["id"], got, row)
                assert got["boundsMax"][k] <= row["boundsMax"][k] + 1e-5, (row["id"], got, row)
        for path in target.glob("*.glb"):
            data = path.read_bytes()
            pins[old, path.stem] = dict(sha256=digest(data), bytes=len(data), triangles=count(data))
        for listed in lists:
            write(source / listed, target / listed, old, was, now, pins)
    write(PROFILE, PROFILE, "wayfarer-access/r002", "r002", "r003", pins)


def write(source, target, folder, was, now, pins):
    """The same list with the new pins; bounds and everything the rules read stay."""
    text = source.read_text()
    doc = json.loads(text)
    for row in doc["pieces"]:
        row.update(pins[folder, row["id"]])
    doc["revision"] = doc["revision"].replace(was, now)
    if "palette" in doc:
        doc["palette"]["access.glass"] = GLASS
    target.write_text(json.dumps(doc, indent=2) + "\n")


main()
