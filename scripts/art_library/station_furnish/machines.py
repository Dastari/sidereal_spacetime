"""The game's own factory machines (assets/runtime/factory/industry), as still pieces for the Works deck.

Nothing is modelled here: each medium machine is read from its release file in its resting pose and its paint
names become slots of the station's palette, so a hall of machines is part of the one mesh of the room and wears
the faction's colours. FURNISH_MACHINES may name another folder with the same layout."""

import json
import os
import struct
from pathlib import Path

from forms import fitting

SOURCE = Path(os.environ.get("FURNISH_MACHINES") or Path(__file__).resolve().parents[3] / "assets/runtime/factory/industry/r004")
PARTS = Path(__file__).resolve().parents[3] / "assets/runtime/ship-components/r005"
# Paint of the machine: (slot, pinned set, shade). Lamps: ready is green, work and output are the faction's light.
PAINT = {
    "Porcelain": ("primary", "", 1.0), "Enamel": ("primary", "", 1.0), "Oxide": ("primary", "", 0.92),
    "Marine": ("secondary", "", 1.5), "Indigo": ("secondary", "", 1.2), "Trim": ("accent", "", 1.0), "Signal": ("accent", "", 1.0),
    "Hazard": ("primary", "safety", 1.0), "Carbon": ("dark", "", 1.0), "Gunmetal": ("metal", "", 0.4), "Brushed steel": ("metal", "", 1.0),
    "Copper": ("metal", "wood", 1.0), "Output": ("emit_a", "", 1.0), "Active": ("emit_a", "", 1.0), "Standby": ("emit_a", "signal", 1.0),
    "Plasma": ("emit_b", "", 1.0), "Alarm": ("dark", "", 1.0),
}


def spun(q, v):
    x, y, z, w = q
    tx, ty, tz = 2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])
    return (v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx)


def read(path):
    """[(paint, points, normals, triangles)] in station axes: X, front at -Y, Z up."""
    data = path.read_bytes()
    size = struct.unpack("<I", data[12:16])[0]
    head, body = json.loads(data[20 : 20 + size]), 28 + size

    def rows(i):
        a = head["accessors"][i]
        view = head["bufferViews"][a["bufferView"]]
        kind, width = {5126: ("f", 4), 5123: ("H", 2), 5125: ("I", 4)}[a["componentType"]]
        n = {"SCALAR": 1, "VEC3": 3}[a["type"]]
        step = view.get("byteStride") or n * width
        at = body + view.get("byteOffset", 0) + a.get("byteOffset", 0)
        return [struct.unpack_from(f"<{n}{kind}", data, at + k * step) for k in range(a["count"])]

    out = []

    def walk(i, chain):
        node = head["nodes"][i]
        chain = [node, *chain]

        def place(v, point=True):
            for n in chain:
                if point:
                    v = tuple(a * b for a, b in zip(v, n.get("scale", (1, 1, 1))))
                if "rotation" in n:
                    v = spun(n["rotation"], v)
                if point:
                    v = tuple(a + b for a, b in zip(v, n.get("translation", (0, 0, 0))))
            return v[0], -v[2], v[1]

        if "mesh" in node:
            for part in head["meshes"][node["mesh"]]["primitives"]:
                a = part["attributes"]
                index = [r[0] for r in rows(part["indices"])]
                out.append((head["materials"][part["material"]]["name"], [place(v) for v in rows(a["POSITION"])],
                            [place(v, False) for v in rows(a["NORMAL"])], list(zip(*[iter(index)] * 3))))
        for child in node.get("children", ()):
            walk(child, chain)

    for i in head["scenes"][head.get("scene", 0)]["nodes"]:
        walk(i, [])
    return out


def shells(points, triangles):
    """Loose parts of a mesh, by shared corners."""
    up = {}

    def top(k):
        while up.setdefault(k, k) != k:
            up[k] = up[up[k]]
            k = up[k]
        return k

    key = [tuple(round(c, 3) for c in p) for p in points]
    for t in triangles:
        a = top(key[t[0]])
        for i in t[1:]:
            up[top(key[i])] = a
    out = {}
    for t in triangles:
        out.setdefault(top(key[t[0]]), []).append(t)
    return out.values()


def simpler(keys, corners, most):
    """The same shape with at most `most` triangles: edges collapse where that changes the least.
    keys: what each triangle is painted with; corners: its three points."""
    import bpy

    kinds = sorted(set(keys))
    index, points, faces = {}, [], []
    for t in corners:
        face = []
        for q in t:
            k = tuple(round(v, 4) for v in q)
            if k not in index:
                index[k] = len(points)
                points.append(k)
            face.append(index[k])
        faces.append(face)
    me = bpy.data.meshes.new("simpler")
    me.from_pydata(points, [], faces)
    for kind in kinds:
        me.materials.append(None)
    for f, k in zip(me.polygons, keys):
        f.material_index = kinds.index(k)
    ob = bpy.data.objects.new("simpler", me)
    bpy.context.scene.collection.objects.link(ob)
    ob.modifiers.new("simpler", "DECIMATE").ratio = min(1, most / len(faces))
    done = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    done.calc_loop_triangles()
    around, out = {}, []
    tris = [(t.vertices[:], t.normal.copy(), t.area, kinds[t.material_index]) for t in done.loop_triangles if t.area > 1e-7]
    for v, n, area, _ in tris:
        for i in v:
            around.setdefault(i, []).append((n, area))
    for v, n, _, kind in tris:
        # Smooth where the faces round a corner turn less than 40 degrees.
        soft = [sum((m * a for m, a in around[i] if m.dot(n) > 0.766), n * 0).normalized() for i in v]
        out.append((kind, [tuple(done.vertices[i].co) for i in v], [tuple(m) for m in soft]))
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me)
    return out


# Triangles of a machine near and far. The crew walk round it, but nobody opens it.
MOST = 3600, 1200


def machine(p, path, scale=1.0, far=0.18, most=MOST):
    keys, corners = [], []
    for paint, points, _, triangles in read(path):
        # Ship parts name their materials after the slots: `slot0_primary`.
        slot, pin, shade = (paint.split("_", 1)[1], "", 1.0) if paint.startswith("slot") else PAINT[paint]
        points = [tuple(v * scale for v in q) for q in points]
        for shell in shells(points, triangles):
            c = [points[i] for t in shell for i in t]
            size = sorted(max(v[k] for v in c) - min(v[k] for v in c) for k in range(3))
            if size[1] < (far if p.lod else 0.055):  # bolts, and far away every small part
                continue
            for t in shell:
                q = [points[i] for i in t]
                u, v = ([q[j][k] - q[0][k] for k in range(3)] for j in (1, 2))
                n = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
                if n[2] < -0.94 * (n[0] ** 2 + n[1] ** 2 + n[2] ** 2) ** 0.5:
                    continue  # nobody sees it from below
                keys.append((slot, pin, shade))
                corners.append(q)
    for (slot, pin, shade), points, normals in simpler(keys, corners, most[p.lod]):
        with p.pin(pin):
            p.face(slot, points, normals, shade)


for _name, _w, _h, _note in (
    ("smelter", 3.0, 1.8, "Smelter"), ("chemical_refinery", 3.0, 2.6, "Chemical refinery"), ("recycler", 3.0, 1.5, "Recycler"),
    ("fabricator_sm", 2.0, 1.7, "Fabricator"), ("composite_fabricator", 4.0, 1.5, "Composite fabricator"), ("advanced_alloy_forge", 4.0, 2.5, "Alloy forge")):
    fitting("machine." + _name, (_w, 4.0, _h), _note + ": the game's factory machine, at rest", "machines")(lambda p, n=_name: machine(p, SOURCE / n / "federation-md.glb"))


@fitting("machine.reactor", (4.4, 4.8, 3.8), "Station reactor: the game's large ship reactor, a quarter bigger", "machines")
def _(p):
    machine(p, PARTS / "reactor.lg.glb", 1.25, 0.055, (4000, 2000))


# The working machines of the station: the large ship components of the services list, at their own size. The game
# draws them where that list puts them (stationFurnishFixtures); no room places them.
for _name, _size, _note in (
    ("reactor", (3.8, 3.8, 3.2), "Large reactor"), ("battery", (1.8, 1.8, 1.8), "Large battery bank"), ("fuel-tank", (2.9, 2.9, 1.5), "Large fuel tank"),
    ("coolant-pump", (1.8, 0.9, 1.4), "Large cooling pump"), ("shield-generator", (2.8, 2.8, 2.4), "Large shield generator"),
    ("life-support", (1.8, 1.8, 2.2), "Large air plant"), ("computer-core", (1.8, 0.9, 2.1), "Large computer")):
    fitting("system." + _name, _size, _note + ": the game's ship component", "systems")(lambda p, n=_name: machine(p, PARTS / f"{n}.lg.glb", most=(4000, 2000)))
