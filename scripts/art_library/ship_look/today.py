"""The parts of today, as they lie in the pinned kit: every solid on its own, so that a new part can keep most of them.

Points are X across, Y forward, Z up, like everything else here."""

import gzip
import json
import struct
from collections import defaultdict

from mathutils import Vector
from ship_parts import KIT, MAPS, PINS


def pinned():
    """(pin, glTF, binary) of every part of the kit."""
    data, at = gzip.decompress(KIT.read_bytes()), MAPS
    for pin in json.loads(PINS.read_text())["pieces"]:
        block = data[at : at + pin["bytes"]]
        at += pin["bytes"]
        size = struct.unpack_from("<I", block, 12)[0]
        yield pin, json.loads(block[20 : 20 + size]), block[28 + size :]


def values(doc, raw, index):
    a = doc["accessors"][index]
    view = doc["bufferViews"][a["bufferView"]]
    kind = {5123: "H", 5125: "I", 5126: "f"}[a["componentType"]]
    row = struct.Struct("<" + kind * dict(SCALAR=1, VEC2=2, VEC3=3)[a["type"]])
    start, step = view.get("byteOffset", 0) + a.get("byteOffset", 0), view.get("byteStride", row.size)
    return [row.unpack_from(raw, start + k * step) for k in range(a["count"])]


def solids(doc, raw):
    """(surface, low, high, triangles) of every solid; a triangle is (points, normals, places)."""
    out = []
    for q in doc["meshes"][0]["primitives"]:
        name = doc["materials"][q["material"]]["name"]
        points, normals, places = (values(doc, raw, q["attributes"][k]) for k in ("POSITION", "NORMAL", "TEXCOORD_0"))
        index = [v[0] for v in values(doc, raw, q["indices"])]
        key = [tuple(round(c, 4) for c in p) for p in points]
        up = {}

        def root(k):
            while up.setdefault(k, k) != k:
                k = up[k]
            return k

        for k in range(0, len(index), 3):
            a, b, c = (key[i] for i in index[k : k + 3])
            up[root(a)] = root(b)
            up[root(b)] = root(c)
        parts = defaultdict(list)
        for k in range(0, len(index), 3):
            parts[root(key[index[k]])].append(index[k : k + 3])
        turn = lambda v: Vector((v[0], -v[2], v[1]))
        for faces in parts.values():
            corners = [turn(points[i]) for f in faces for i in f]
            low, high = ([way(p[k] for p in corners) for k in range(3)] for way in (min, max))
            out.append((name, low, high, [([turn(points[i]) for i in f], [turn(normals[i]) for i in f], [places[i] for i in f]) for f in faces]))
    return out
