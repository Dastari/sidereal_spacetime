"""Shared by the kits whose models are also ship parts: writes them into the pinned model archive of the ships.

A ship paints by material name, `slot~joint`. The models carry no texture coordinates: they wear plain paint, and all
solid colours of a moving part are one draw. Only the given parts are replaced; every other model keeps its bytes."""

import gzip
import hashlib
import json
import struct
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "station_kit"))

from glb import triangles  # noqa: E402
from mathutils import Vector  # noqa: E402

ROOT = HERE.parents[1]
KIT = ROOT / "assets/source/ship-kit/orbital-r001/orbital.kit.gz"
PINS = ROOT / "packages/render/src/prefab-ship/orbital-kit.json"
PALETTE = json.loads((ROOT / "assets/runtime/ship-study/template-authored-r001/manifest.json").read_text())["palette"]
MAPS = 512 * 512 * 4 * 3
FINISH = {"rubber": (0, 0.65), "plastic-light": (0, 0.32), "plastic-dark": (0, 0.38), "plastic-colour": (0, 0.27), "metal": (0.85, 0.34)}



def material(name, lamps, paint):
    """A lamp: (name, colour or None for the ship's own, strength at rest). `paint`: theme slot of the kit's own surfaces,
    or the colour of one that is the same on every ship."""
    slot = name.split("~")[0]
    lamp = next((v for v in lamps if v[0] == slot), None)
    base = "emit_a" if lamp else "primary" if slot == "glass_cab" else paint.get(slot, slot.split("@")[0])
    data = PALETTE[base] if isinstance(base, str) else dict(PALETTE["primary"], colour=base)
    # Paint lies matt on these parts: a sheen from above turns red pale and dark blue black.
    family_ = data["family"] if lamp or slot in ("metal", "dark") else "rubber"
    out = dict(name=name, doubleSided=True, extras=dict(sr_palette=slot, authored_source_name=slot, sourceSlotName=slot, sr_palette_kind=data["kind"], sr_family=family_, family=family_))
    if lamp:
        colour = lamp[1] or data["colour"]
        out["pbrMetallicRoughness"] = dict(baseColorFactor=[*(v * 0.06 for v in colour), 1], metallicFactor=0, roughnessFactor=0.3)
        out.update(emissiveFactor=colour, extensions=dict(KHR_materials_emissive_strength=dict(emissiveStrength=lamp[2])))
    else:
        metal, rough = FINISH[family_]
        out["pbrMetallicRoughness"] = dict(baseColorFactor=[*data["colour"], 1], metallicFactor=metal, roughnessFactor=rough)
    if slot == "glass_cab":  # clear panes: the shower
        out["extras"].update(sr_family="glass", family="glass")
        out.update(alphaMode="BLEND", pbrMetallicRoughness=dict(baseColorFactor=[0.25, 0.6, 0.85, 0.2], metallicFactor=0, roughnessFactor=0.05))
    return out


def model(name, rows, lamps, paint, given={}):
    """The bytes of one GLB, one primitive for each material, and its number of triangles.

    rows: every face with its place on the ship, (material, points, normals), and for a model that wears the detail maps
    of the hull a fourth entry, the place of each corner in them.
    given: materials that are taken as they are, by name."""
    groups, mapped = {}, False
    for tag, points, normals, *places in rows:
        seen, verts, index = groups.setdefault(tag, ({}, [], []))
        ids, mapped = [], bool(places)
        for k, (p, n) in enumerate(zip(points, normals)):
            key = tuple(round(v, 5) + 0.0 for v in (p[0], p[2], -p[1])) + tuple(round(v, 4) + 0.0 for v in (n[0], n[2], -n[1]))
            if mapped:
                key += tuple(round(v, 5) for v in places[0][k])
            if key not in seen:
                seen[key] = len(verts)
                verts.append(key)
            ids.append(seen[key])
        flat = sum((Vector(n) for n in normals), Vector())
        for t in triangles([Vector(p) for p in points], flat):
            tri = [ids[i] for i in t]
            if len(set(tri)) == 3:
                index += tri
    data, views, accessors, primitives, total = bytearray(), [], [], [], 0

    def put(raw, target, **more):
        views.append(dict(buffer=0, byteOffset=len(data), byteLength=len(raw), target=target))
        data.extend(raw)
        data.extend(b"\0" * (-len(data) % 4))
        accessors.append(dict(bufferView=len(views) - 1, **more))
        return len(accessors) - 1

    names = sorted(groups)
    for i, tag in enumerate(names):
        _, verts, index = groups[tag]
        total += len(index) // 3
        span = dict(min=[min(v[k] for v in verts) for k in range(3)], max=[max(v[k] for v in verts) for k in range(3)])
        position = put(b"".join(struct.pack("<3f", *v[:3]) for v in verts), 34962, componentType=5126, count=len(verts), type="VEC3", **span)
        normal = put(b"".join(struct.pack("<3f", *v[3:6]) for v in verts), 34962, componentType=5126, count=len(verts), type="VEC3")
        places = dict(TEXCOORD_0=put(b"".join(struct.pack("<2f", *v[6:]) for v in verts), 34962, componentType=5126, count=len(verts), type="VEC2")) if mapped else {}
        faces = put(struct.pack(f"<{len(index)}H", *index), 34963, componentType=5123, count=len(index), type="SCALAR")
        primitives.append(dict(attributes=dict(POSITION=position, NORMAL=normal, **places), indices=faces, material=i))
    doc = dict(asset=dict(version="2.0", generator="sidereal ship parts"), extensionsUsed=["KHR_materials_clearcoat"] * bool(given) + ["KHR_materials_emissive_strength"], scene=0, scenes=[dict(nodes=[0])],
               nodes=[dict(mesh=0, name=f"GEO-{name}")], meshes=[dict(name=name, primitives=primitives)], materials=[given.get(n) or material(n, lamps, paint) for n in names],
               accessors=accessors, bufferViews=views, buffers=[dict(byteLength=len(data))])
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    body = struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(data), 0x004E4942) + bytes(data)
    return struct.pack("<III", 0x46546C67, 2, 12 + len(body)) + body, total


def write(parts, lamps, paint):
    """parts: a function that gives the rows, for each component. With --check it writes nothing and fails on a difference."""
    pins, data = json.loads(PINS.read_text()), gzip.decompress(KIT.read_bytes())
    payload, at, changed, missing = bytearray(data[:MAPS]), MAPS, [], set(parts)
    for pin in pins["pieces"]:
        block = data[at : at + pin["bytes"]]
        at += pin["bytes"]
        name = pin["id"].removeprefix("module.")
        if pin["id"].startswith(("module.", "prop.")) and name in parts:
            missing.remove(name)
            block, count = model(pin["id"], parts[name](), lamps, paint)
            digest = hashlib.sha256(block).hexdigest()
            print("SHIP", name, pin["triangles"], "->", count, len(block))
            if digest != pin["sha256"]:
                changed.append(name)
            pin.update(sha256=digest, triangles=count, bytes=len(block))
        payload += block
    assert at == len(data) and not missing, missing
    if "--check" in sys.argv:
        print("DIFFERENT" if changed else "SAME", changed)
        sys.exit(bool(changed))
    packed = gzip.compress(payload, compresslevel=6, mtime=0)
    KIT.write_bytes(packed)
    pins.update(bytes=len(packed), sha256=hashlib.sha256(packed).hexdigest())
    text = subprocess.run(["node", str(ROOT / "node_modules/prettier/bin/prettier.cjs"), "--parser", "json"], input=json.dumps(pins, indent=2), capture_output=True, text=True, check=True).stdout
    PINS.write_text(text)

