"""Write built pieces as one GLB per group, in the format of the station kit (station_kit/glb.py), so that
packages/render/src/station-kit reads both.

One mesh per node and no images: the renderer batches a whole room by itself. Only glass that is more than plain
`glass` has a material, its name (packages/content/src/surface-materials.ts): the game finds the panes by it.
  <id>.lod0 / <id>.lod1          solid faces; `extras` hold the facts for code
  <id>.lod0.clear                glass, drawn in the clear pass
  <id>.lod0.part-<name>          a moving part; extras.pivot is its hinge
POSITION metres; TEXCOORD_0 x = (paint column + 0.5) / 16, y = (paint row + 0.5) / 32: row 0 is the paint of
the placement, the others are the pinned sets named in the scene's extras; COLOR_0 = shade / shadeScale.
Blender's X, Y, Z (front at -Y) become glTF's X, Z, -Y (front at +Z), as in every Sidereal export.
Same input, same bytes."""

import json
import struct
from array import array

from glb import CLEAR, GLASS

SLOTS = ("primary", "secondary", "accent", "trim", "metal", "dark", "emit_a", "emit_b", "glass",
         "emit_a_mid", "emit_a_low", "emit_b_mid")
SHADE = 1.6
SCHEMA = "sidereal.station-kit/1"


def column(slot, shade):
    """Lamps cannot be dimmed by a vertex colour in the game, so they have three steps."""
    if slot == "emit_a":
        slot, shade = ("emit_a" if shade > 0.6 else "emit_a_mid" if shade > 0.2 else "emit_a_low"), SHADE
    elif slot == "emit_b":
        slot, shade = ("emit_b" if shade > 0.6 else "emit_b_mid"), SHADE
    return SLOTS.index(GLASS.get(slot, slot)), 255 if slot == "glass.screen" else max(0, min(255, round(shade / SHADE * 255)))


def triangles(points, tessellate):
    n = len(points)
    if n == 3:
        return [(0, 1, 2)]
    if n == 4:
        # The shorter diagonal, unless the quad is concave.
        a, b, c, d = points
        split = [(0, 1, 2), (0, 2, 3)] if (a - c).length <= (b - d).length else [(0, 1, 3), (1, 2, 3)]
        normal = (c - a).cross(d - b)
        if all((points[j] - points[i]).cross(points[k] - points[i]).dot(normal) > 0 for i, j, k in split):
            return split
    out = tessellate([points])
    normal = sum(((points[i].cross(points[(i + 1) % n])) for i in range(n)), points[0] * 0)
    return [t if (points[t[1]] - points[t[0]]).cross(points[t[2]] - points[t[0]]).dot(normal) > 0 else (t[0], t[2], t[1]) for t in out]


def layers(piece, pinned, tessellate):
    """{(suffix, material): (vertex rows, indices, pivot)} of one built piece."""
    out = {}
    for i, face in enumerate(piece.faces):
        slot, part, pin = piece.slots[i], piece.parts[i], piece.pins[i]
        key = (".part-" + part if part else "") + (".clear" if slot in CLEAR else ""), slot if slot in GLASS else ""
        lookup, rows, index, pivot = out.setdefault(key, ({}, [], [], piece.hinges.get(part)))
        col, grey = column(slot, piece.shades[i])
        # White case lamps stand on the row of the room, so they go out with the power of the room.
        if slot.startswith("emit") and pin == "lamp":
            pin = ""
        u, v = round((col + 0.5) / 16 * 65535), round(((pinned.index(pin) + 1 if pin else 0) + 0.5) / 32 * 65535)
        o = pivot or (0, 0, 0)
        points = [piece.verts[k] for k in face]
        ids = []
        for p, n in zip(points, piece.normals[i]):
            row = (round(p[0] - o[0], 4), round(p[2] - o[2], 4), round(o[1] - p[1], 4), round(n[0] * 127), round(n[2] * 127), round(-n[1] * 127), u, v, grey)
            if row not in lookup:
                lookup[row] = len(rows)
                rows.append(row)
            ids.append(lookup[row])
        for t in triangles(points, tessellate):
            t = [ids[k] for k in t]
            if len(set(t)) == 3:
                index += t
    return {k: (rows, index, pivot) for k, (_, rows, index, pivot) in sorted(out.items()) if index}


# Paints that every file names; a file with later ones names those as well.
FIRST_PINS = 18


def write(path, pieces, pinned, tessellate, group):
    """pieces: [(id, lod, piece, facts or None)]. Returns {id: {"lod0": {...counts}}}."""
    blob, nodes, meshes, views, accessors, materials, counts = bytearray(), [], [], [], [], [], {}

    def add(data, target, kind, count, type_, stride=None, **more):
        while len(blob) % 4:
            blob.append(0)
        views.append(dict(buffer=0, byteOffset=len(blob), byteLength=len(data), target=target, **({"byteStride": stride} if stride else {})))
        blob.extend(data)
        accessors.append(dict(bufferView=len(views) - 1, componentType=kind, count=count, type=type_, **more))
        return len(accessors) - 1

    f32 = lambda v: struct.unpack("<f", struct.pack("<f", v))[0]
    for name, lod, piece, facts in pieces:
        for (suffix, material), (rows, index, pivot) in layers(piece, pinned, tessellate).items():
            n, wide = len(rows), len(rows) > 65535
            pack = lambda fmt, pick: b"".join(struct.pack(fmt, *pick(r)) for r in rows)
            attributes = dict(
                POSITION=add(pack("<3f", lambda r: r[:3]), 34962, 5126, n, "VEC3", min=[f32(min(r[a] for r in rows)) for a in range(3)], max=[f32(max(r[a] for r in rows)) for a in range(3)]),
                NORMAL=add(pack("<4b", lambda r: (*r[3:6], 0)), 34962, 5120, n, "VEC3", 4, normalized=True),
                TEXCOORD_0=add(pack("<2H", lambda r: r[6:8]), 34962, 5123, n, "VEC2", 4, normalized=True),
                COLOR_0=add(pack("<4B", lambda r: (r[8], r[8], r[8], 255)), 34962, 5121, n, "VEC4", 4, normalized=True),
            )
            indices = add(array("I" if wide else "H", index).tobytes(), 34963, 5125 if wide else 5123, len(index), "SCALAR")
            primitive = dict(attributes=attributes, indices=indices)
            if material:
                if material not in materials:
                    materials.append(material)
                primitive["material"] = materials.index(material)
            c = counts.setdefault(name, {}).setdefault(f"lod{lod}", dict(triangles=0, vertices=0, draws=0))
            c["triangles"] += len(index) // 3
            c["vertices"] += n
            if meshes and meshes[-1]["name"] == f"{name}.lod{lod}{suffix}":
                meshes[-1]["primitives"].append(primitive)
                continue
            c["draws"] += 1
            node = dict(name=f"{name}.lod{lod}{suffix}", mesh=len(meshes))
            if pivot:
                node["translation"] = [pivot[0], pivot[2], -pivot[1]]
                node["extras"] = dict(pivot=pivot)
            elif facts and not suffix and lod == 0:
                node["extras"] = facts
            meshes.append(dict(name=node["name"], primitives=[primitive]))
            nodes.append(node)
    extras = dict(schema=SCHEMA, group=group, slots=list(SLOTS), pinned=list(pinned[: max(FIRST_PINS, *(pinned.index(q) + 1 for _, _, p, _ in pieces for q in set(p.pins) if q))]), shadeScale=SHADE)
    blob.extend(b"\0" * (-len(blob) % 4))
    doc = dict(asset=dict(version="2.0", generator="sidereal station furnish"), scene=0, scenes=[dict(nodes=list(range(len(nodes))), extras=extras)],
               nodes=nodes, meshes=meshes, **(dict(materials=[dict(name=m) for m in materials]) if materials else {}), accessors=accessors, bufferViews=views, buffers=[dict(byteLength=len(blob))])
    text = json.dumps(doc, separators=(",", ":"), sort_keys=True).encode()
    text += b" " * (-len(text) % 4)
    body = struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob)
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body)
    return counts
