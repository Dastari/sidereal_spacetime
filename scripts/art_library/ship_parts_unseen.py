"""Takes the triangles nobody can see out of equipment in the pinned model archive of the ships (#626).

blender -b --factory-startup -noaudio -P scripts/art_library/ship_parts_unseen.py -- reactor.lg module.capacitor.lg ...

Shapes, colours and moving lights stay as orbital_kit.py draws them: only triangles go that lie inside another part of
the same machine (see unseen.py); the underside stays. What turns or swings keeps all of them and hides nothing behind it. Every
other model keeps its bytes. Run it again after a redraw."""

import gzip
import hashlib
import json
import struct
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True

from ship_parts import KIT, MAPS, PINS, ROOT  # noqa: E402
from unseen import seen, tree  # noqa: E402

SIZE = {5126: 4, 5123: 2, 5125: 4, 5121: 1}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def lighter(block):
    """The same GLB with only the triangles that can be seen, and how many those are."""
    length = struct.unpack_from("<I", block, 12)[0]
    doc, body = json.loads(block[20 : 20 + length]), 28 + length
    nodes = [n for n in doc["nodes"] if "mesh" in n]
    assert len(nodes) == len(doc["meshes"]) == 1
    assert not any(k in nodes[0] for k in ("translation", "rotation", "scale", "matrix"))

    def rows(i):
        a = doc["accessors"][i]
        view, width = doc["bufferViews"][a["bufferView"]], SIZE[a["componentType"]] * WIDTH[a["type"]]
        assert view.get("byteStride", width) == width
        at = body + view.get("byteOffset", 0) + a.get("byteOffset", 0)
        return [block[at + k * width : at + (k + 1) * width] for k in range(a["count"])]

    # Joints are `paint~joint` (fans, louvres), and the ring of a reactor is its own paint.
    names = [m["name"] for m in doc["materials"]]
    moves = lambda p: "~" in names[p["material"]] or names[p["material"]] == "rotor"

    parts = []
    for p in doc["meshes"][0]["primitives"]:
        attributes = {name: rows(i) for name, i in p["attributes"].items()}
        ids = [int.from_bytes(v, "little") for v in rows(p["indices"])]
        points = [(x, -z, y) for x, y, z in (struct.unpack("<3f", v) for v in attributes["POSITION"])]
        parts.append((p, attributes, [ids[i : i + 3] for i in range(0, len(ids), 3)], points))
    around = [tree([tuple(points[i] for i in t) for p, _, triangles, points in parts if not moves(p) for t in triangles])]

    data, views, accessors, primitives, total = bytearray(), [], [], [], 0

    def put(values, old, target, **more):
        a = {k: v for k, v in doc["accessors"][old].items() if k not in ("bufferView", "byteOffset", "count", "min", "max")}
        raw = b"".join(values)
        views.append(dict(buffer=0, byteOffset=len(data), byteLength=len(raw), target=target))
        data.extend(raw + bytes(-len(raw) % 4))
        accessors.append(dict(a, bufferView=len(views) - 1, count=len(values), **more))
        return len(accessors) - 1

    for p, attributes, triangles, points in parts:
        left = triangles if moves(p) else [t for t in triangles if seen(tuple(points[i] for i in t), around)]
        total += len(left)
        if not left:
            continue
        used = sorted({i for t in left for i in t})
        number = {i: k for k, i in enumerate(used)}
        new = {}
        for name, i in p["attributes"].items():
            values, more = [attributes[name][k] for k in used], {}
            if name == "POSITION":
                at = list(zip(*(struct.unpack("<3f", v) for v in values)))
                more = dict(min=[min(v) for v in at], max=[max(v) for v in at])
            new[name] = put(values, i, 34962, **more)
        width = SIZE[doc["accessors"][p["indices"]]["componentType"]]
        faces = put([number[i].to_bytes(width, "little") for t in left for i in t], p["indices"], 34963)
        primitives.append(dict(p, attributes=new, indices=faces))
    doc["meshes"][0]["primitives"] = primitives
    doc.update(accessors=accessors, bufferViews=views, buffers=[dict(byteLength=len(data))])
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    out = struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(data), 0x004E4942) + bytes(data)
    return struct.pack("<III", 0x46546C67, 2, 12 + len(out)) + out, total


def main(wanted):
    pins, data = json.loads(PINS.read_text()), gzip.decompress(KIT.read_bytes())
    payload, at, missing = bytearray(data[:MAPS]), MAPS, set(wanted)
    for pin in pins["pieces"]:
        block = data[at : at + pin["bytes"]]
        at += pin["bytes"]
        if pin["id"] in missing:
            missing.remove(pin["id"])
            block, count = lighter(block)
            print("LIGHTER", pin["id"], pin["triangles"], "->", count, flush=True)
            pin.update(sha256=hashlib.sha256(block).hexdigest(), triangles=count, bytes=len(block))
        payload += block
    assert at == len(data) and not missing, missing
    packed = gzip.compress(payload, compresslevel=6, mtime=0)
    KIT.write_bytes(packed)
    pins.update(bytes=len(packed), sha256=hashlib.sha256(packed).hexdigest())
    prettier = ["node", str(ROOT / "node_modules/prettier/bin/prettier.cjs"), "--parser", "json"]
    text = subprocess.run(prettier, input=json.dumps(pins, indent=2), capture_output=True, text=True, check=True).stdout
    PINS.write_text(text)


if __name__ == "__main__":
    main(sys.argv[sys.argv.index("--") + 1 :])
