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


def machine(p, path, scale=1.0, far=0.18):
    for paint, points, normals, triangles in read(path):
        # Ship parts name their materials after the slots: `slot0_primary`.
        slot, pin, shade = (paint.split("_", 1)[1], "", 1.0) if paint.startswith("slot") else PAINT[paint]
        points = [tuple(v * scale for v in q) for q in points]
        for shell in shells(points, triangles):
            corners = [points[i] for t in shell for i in t]
            size = sorted(max(c[k] for c in corners) - min(c[k] for c in corners) for k in range(3))
            if size[1] < (far if p.lod else 0.055):  # bolts, and far away every small part
                continue
            with p.pin(pin):
                for t in shell:
                    p.face(slot, [points[i] for i in t], [normals[i] for i in t], shade)


for _name, _w, _h, _note in (
    ("smelter", 3.0, 1.8, "Smelter"), ("chemical_refinery", 3.0, 2.6, "Chemical refinery"), ("recycler", 3.0, 1.5, "Recycler"),
    ("fabricator_sm", 2.0, 1.7, "Fabricator"), ("composite_fabricator", 4.0, 1.5, "Composite fabricator"), ("advanced_alloy_forge", 4.0, 2.5, "Alloy forge")):
    fitting("machine." + _name, (_w, 4.0, _h), _note + ": the game's factory machine, at rest", "machines")(lambda p, n=_name: machine(p, SOURCE / n / "federation-md.glb"))


@fitting("machine.reactor", (4.4, 4.8, 3.8), "Station reactor: the game's large ship reactor, a quarter bigger", "machines")
def _(p):
    machine(p, PARTS / "reactor.lg.glb", 1.25, 0.055)


# The working machines of the station: the large ship components of the services list, at their own size. The game
# draws them where that list puts them (stationFurnishFixtures); no room places them.
for _name, _size, _note in (
    ("reactor", (3.8, 3.8, 3.2), "Large reactor"), ("battery", (1.8, 1.8, 1.8), "Large battery bank"), ("fuel-tank", (2.9, 2.9, 1.5), "Large fuel tank"),
    ("coolant-pump", (1.8, 0.9, 1.4), "Large cooling pump"), ("shield-generator", (2.8, 2.8, 2.4), "Large shield generator"),
    ("life-support", (1.8, 1.8, 2.2), "Large air plant"), ("computer-core", (1.8, 0.9, 2.1), "Large computer")):
    fitting("system." + _name, _size, _note + ": the game's ship component", "systems")(lambda p, n=_name: machine(p, PARTS / f"{n}.lg.glb"))
