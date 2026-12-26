"""Share the fixed parts of each rifle between technologies without a custom runtime mesh format.
The original GLB remains untouched. Each new GLB carries its own fittings and references one
common glTF buffer alongside it for the action clips and fixed faces at that viewing distance.
"""

from collections import defaultdict
from copy import deepcopy
import json
from pathlib import Path
import struct
import sys

ROOT = Path(__file__).resolve().parents[2]


def read_glb(path):
    raw = path.read_bytes()
    size = struct.unpack_from("<I", raw, 12)[0]
    return json.loads(raw[20 : 20 + size]), raw[28 + size :]


def unpack(g, data, idx):
    a = g["accessors"][idx]
    view = g["bufferViews"][a["bufferView"]]
    start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
    fmt = (
        "<"
        + {"VEC3": "3", "VEC4": "4", "SCALAR": ""}[a["type"]]
        + {5123: "H", 5125: "I", 5126: "f"}[a["componentType"]]
    )
    return list(
        struct.iter_unpack(fmt, data[start : start + struct.calcsize(fmt) * a["count"]])
    )


def faces(g, data):
    result = defaultdict(list)
    for node in g["nodes"]:
        if "mesh" not in node:
            continue
        part = node["name"] if node["name"].startswith("part.") else "body"
        for p in g["meshes"][node["mesh"]]["primitives"]:
            material = g["materials"][p["material"]]["name"]
            rows = list(
                zip(
                    *(
                        unpack(g, data, p["attributes"][k])
                        for k in ("POSITION", "NORMAL", "COLOR_0")
                    )
                )
            )
            indices = unpack(g, data, p["indices"])
            for j in range(0, len(indices), 3):
                result[part, material].append(
                    tuple(rows[k] for k, in indices[j : j + 3])
                )
    return result


def components(triangles):
    # The exporter splits vertices at hard normals. Follow the welded positions.
    links = defaultdict(set)
    for i, tri in enumerate(triangles):
        for p, _, _ in tri:
            links[p].add(i)
    seen = set()
    for first in range(len(triangles)):
        if first in seen:
            continue
        todo = [first]
        group = []
        while todo:
            index = todo.pop()
            if index in seen:
                continue
            seen.add(index)
            group.append(triangles[index])
            for p, _, _ in triangles[index]:
                todo.extend(links.pop(p, ()))
        yield group


def separate(g, geometry, level, laser, far):
    """Make the upper vent, the exposed rounds and the clear cell cradle independently visible."""
    groups = defaultdict(list)
    for (part, material), rows in geometry.items():
        for faceset in components(rows):
            name = part
            slot = material
            positions = [p for face in faceset for p, _, _ in face]
            lo, hi = [
                min(-p[2] * 32 for p in positions),
                max(-p[2] * 32 for p in positions),
            ]
            top = max(p[1] * 32 for p in positions)
            bottom = min(p[1] * 32 for p in positions)
            if (
                far
                and not laser
                and part == "body"
                and material.startswith("slot:primary@")
            ):
                # The arsenal's generic reduction merges orange into enamel. Recover
                # the surviving selector, stock latch, jacket ring and exposed coils.
                if (
                    abs(lo + 0.8) < 0.12
                    and abs(hi - 2.7) < 0.2
                    and top < 6.4
                    or level == 1
                    and -4.9 < lo < -4.65
                    and hi < -4.25
                    or level == 2
                    and -4.6 < lo < -4.4
                    and -3.6 < hi < -3.4
                    or level == 4
                    and 21 < lo < 21.3
                    or level == 5
                    and 12.6 < lo < 20.3
                    and 0.65 < hi - lo < 0.86
                    and bottom > 7
                ):
                    slot = "slot:accent@orion"
                    if not any(m["name"] == slot for m in g["materials"]):
                        accent = deepcopy(
                            next(m for m in g["materials"] if m["name"] == material)
                        )
                        accent.update(name=slot)
                        g["materials"].append(accent)
            if (
                laser
                and material.startswith("slot:emit_b@")
                and (part == "part.cell" or part == "body" and lo < 11.4)
            ):
                slot = "slot:emit_b@charge"
                if not any(m["name"] == slot for m in g["materials"]):
                    charge = deepcopy(
                        next(m for m in g["materials"] if m["name"] == material)
                    )
                    charge.update(name=slot)
                    g["materials"].append(charge)
            if level > 1 and part == "body" and lo > 11.4 and hi < 24.1:
                # The hinged cover and the hot surfaces behind it are separate.
                # Select whole welded solids, including any ridges on the cover.
                if (
                    level == 2
                    and top > 10.7
                    or level == 3
                    and top > 10.4
                    or level == 4
                    and 15 < lo < 21.1
                    and hi - lo < 1.7
                    and top > 9.35
                    and material.startswith(("slot:primary@", "slot:secondary@"))
                    or level == 5
                    and bottom > 9.5
                    and hi - lo > 7
                ):
                    name = "vent"
                # On T4 the lower shell spans over ten units too. It stays enamel.
                # Only the axial tube, its sleeve and the short concentric rings heat.
                if level == 4:
                    heat = (
                        hi - lo > 11
                        or (lo > 15 and bottom < 8.15 and top > 8.65)
                        or laser
                        and material.startswith("slot:emit_b@")
                    )
                else:
                    heat = name != "vent" and (
                        top > 8.55
                        and bottom < 8.42
                        and (
                            hi - lo > 9.98
                            or material.startswith(("slot:dark@", "slot:accent@"))
                            and lo < 21.8
                            or level == 3
                            and 14 < lo < 19
                            and hi - lo < 0.9
                        )
                    )
                if heat:
                    slot = slot.split("@")[0] + "@core"
                    if not any(m["name"] == slot for m in g["materials"]):
                        copy = deepcopy(
                            next(
                                m
                                for m in g["materials"]
                                if m["name"].split("@")[0] == slot.split("@")[0]
                            )
                        )
                        copy.update(name=slot)
                        g["materials"].append(copy)
            if (
                part == "part.mag"
                and level == 5
                and material.startswith("slot:accent@")
            ):
                name = "rounds"
            if (
                part == "part.cell"
                and level == 5
                and material.startswith("slot:glass@")
            ):
                slot = "cradle"
            groups[name, slot].extend(faceset)
    if any(m == "cradle" for _, m in groups):
        glass = deepcopy(
            next(m for m in g["materials"] if m["name"].startswith("slot:glass@"))
        )
        glass.update(name="cradle", alphaMode="BLEND")
        glass["pbrMetallicRoughness"]["baseColorFactor"] = [0.12, 0.7, 0.86, 0.21]
        g["materials"].append(glass)
    return attach(g, groups, "body")


def attach(g, groups, vent_parent):
    for part, parent in [("vent", vent_parent), ("rounds", "part.mag")]:
        if not any(n == part for n, _ in groups):
            continue
        holder = next(
            n
            for n in g["nodes"]
            if n["name"].endswith(".body") and parent == "body" or n["name"] == parent
        )
        holder.setdefault("children", []).append(len(g["nodes"]))
        node = dict(name=part, mesh=len(g["meshes"]))
        if part == "vent":
            points = [
                p
                for (owner, _), rows in groups.items()
                if owner == part
                for tri in rows
                for p, _, _ in tri
            ]
            hinge = (0, min(p[1] for p in points), max(p[2] for p in points))
            node["translation"] = hinge
            for key, rows in groups.items():
                if key[0] == part:
                    groups[key] = [
                        tuple(
                            (tuple(a - b for a, b in zip(p, hinge)), n, c)
                            for p, n, c in tri
                        )
                        for tri in rows
                    ]
        g["nodes"].append(node)
        g["meshes"].append(dict(name=part))
    return groups


def pad(data):
    data.extend(bytes(-len(data) % 4))


def pack(name, lod, models, directory):
    parsed = [read_glb(models / f"{name}{level}{lod}.glb") for level in range(2, 6)]
    first = 2
    if name == "rifle" and lod:
        # Same T1 mesh, with its own broad accents retained at game distance.
        parsed.insert(
            0,
            read_glb(ROOT / "assets/runtime/crew/first-guns-r001/items/rifle.lod1.glb"),
        )
        first = 1
    fitted = [
        separate(g, faces(g, b), i, name == "beam_rifle", bool(lod))
        for i, (g, b) in enumerate(parsed, first)
    ]
    pack_groups(name, lod, directory, first, parsed, fitted)


def barrel_heat_map(g):
    """An axial greyscale falloff. Shifting U reveals the hot muzzle first."""
    import base64, zlib

    def chunk(tag, payload):
        return (
            struct.pack(">I", len(payload))
            + tag
            + payload
            + struct.pack(">I", zlib.crc32(tag + payload))
        )

    ramp = bytes(round(255 * (i / 31) ** 0.62) for i in range(32))
    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">2I5B", 32, 1, 8, 0, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(b"\0" + ramp))
        + chunk(b"IEND", b"")
    )
    g["images"] = [dict(uri="data:image/png;base64," + base64.b64encode(png).decode())]
    g["textures"] = [dict(sampler=0, source=0)]
    g["samplers"] = [dict(wrapS=33071, wrapT=33071, magFilter=9729, minFilter=9729)]
    for material in g["materials"]:
        if material["name"].endswith("@core"):
            material["emissiveTexture"] = dict(index=0)


def pack_groups(name, lod, directory, first, parsed, fitted):
    common = {
        key: set(rows).intersection(*(table.get(key, []) for table in fitted[1:]))
        for key, rows in fitted[0].items()
    }
    shared = bytearray()
    cache = {}
    filename = f"{name}{lod}.bin"
    for level, ((g, source), table) in enumerate(zip(parsed, fitted), first):
        data = bytearray()
        original = deepcopy(g)
        g["accessors"] = []
        g["bufferViews"] = []

        def accessor(rows, kind, shared_part=False):
            index = kind == "SCALAR" and isinstance(rows[0][0], int)
            colour = kind == "COLOR_0"
            fmt = "<H" if index else "<4B" if colour else "<" + str(len(rows[0])) + "f"
            raw = b"".join(struct.pack(fmt, *row) for row in rows)
            dest = shared if shared_part else data
            if shared_part and raw in cache:
                offset = cache[raw]
            else:
                pad(dest)
                offset = len(dest)
                dest.extend(raw)
                if shared_part:
                    cache[raw] = offset
            view = dict(buffer=int(shared_part), byteOffset=offset, byteLength=len(raw))
            a = dict(
                bufferView=len(g["bufferViews"]),
                componentType=5123 if index else 5121 if colour else 5126,
                type="VEC4" if colour else kind,
                count=len(rows),
            )
            if colour:
                a["normalized"] = True
            if kind in ("VEC3", "SCALAR"):
                a.update(min=list(map(min, zip(*rows))), max=list(map(max, zip(*rows))))
            g["bufferViews"].append(view)
            g["accessors"].append(a)
            return len(g["accessors"]) - 1

        for clip in g["animations"]:
            for s in clip["samplers"]:
                for k in ["input", "output"]:
                    old = s[k]
                    s[k] = accessor(
                        unpack(original, source, old),
                        original["accessors"][old]["type"],
                        True,
                    )
        if name == "heavy_gun":
            barrel_heat_map(g)
        mats = {m["name"]: i for i, m in enumerate(g["materials"])}
        for n in g["nodes"]:
            if "mesh" not in n:
                continue
            part = "body" if n["name"].endswith(".body") else n["name"]
            output = []
            for key, rows in table.items():
                if key[0] != part:
                    continue
                fixed = common.get(key, set())
                for share in [False, True]:
                    vertices = {}
                    indices = []
                    for tri in sorted(fixed) if share else rows:
                        if (tri in fixed) != share:
                            continue
                        for point, normal, shade in tri:
                            colour = tuple(
                                max(0, min(255, round(c * 255))) for c in shade
                            ) + (255,)
                            idx = vertices.setdefault(
                                (point, normal, colour), len(vertices)
                            )
                            indices.append((idx,))
                    if not vertices:
                        continue
                    pos, normal, col = map(list, zip(*vertices))
                    attrs = dict(
                        POSITION=accessor(pos, "VEC3", share),
                        NORMAL=accessor(normal, "VEC3", share),
                        COLOR_0=accessor(col, "COLOR_0", share),
                    )
                    if name == "heavy_gun" and key[1].endswith("@core"):
                        assert part == "part.barrels"
                        attrs["TEXCOORD_0"] = accessor(
                            [((0.4 - 32 * z) / 10, 0.5) for x, y, z in pos],
                            "VEC2",
                            share,
                        )
                    output.append(
                        dict(
                            attributes=attrs,
                            material=mats[key[1]],
                            indices=accessor(indices, "SCALAR", share),
                        )
                    )
            assert output, part
            g["meshes"][n["mesh"]]["primitives"] = output
        pad(shared)
        pad(data)
        # Common triangles, including their index order, must match for every variant.
        if level == first:
            common_size = len(shared)
        assert common_size == len(shared), (name, level, lod, len(shared), common_size)
        g["buffers"] = [
            dict(byteLength=len(data)),
            dict(uri=filename, byteLength=len(shared)),
        ]
        doc = json.dumps(g, separators=(",", ":")).encode()
        doc += b" " * (-len(doc) % 4)
        out = (
            struct.pack(
                "<4sIII4s", b"glTF", 2, 28 + len(doc) + len(data), len(doc), b"JSON"
            )
            + doc
            + struct.pack("<I4s", len(data), b"BIN\0")
            + data
        )
        path = directory / f"{name}.t{level}{lod}.glb"
        path.write_bytes(out)
        print(
            path.name,
            len(out),
            [n["name"] for n in g["nodes"] if n["name"] in ("vent", "rounds")],
        )
    (directory / filename).write_bytes(shared)


def archive(name, out):
    """One immutable, independently staged family. Browsers never fetch the archive."""
    import gzip
    import hashlib

    gun = name.replace("_", "-")
    pieces = []
    payload = bytearray()
    for path in sorted(out.glob(name + ".*")):
        data = path.read_bytes()
        piece = dict(
            file=path.name, bytes=len(data), sha256=hashlib.sha256(data).hexdigest()
        )
        if path.suffix == ".glb":
            doc, _ = read_glb(path)
            piece["triangles"] = sum(
                doc["accessors"][p["indices"]]["count"] // 3
                for m in doc["meshes"]
                for p in m["primitives"]
            )
            if ".lod1" not in path.name and ".t1." not in path.name:
                piece["icon"] = path.stem.replace("_", "-") + ".webp"
        pieces.append(piece)
        payload.extend(data)
    packed = gzip.compress(bytes(payload), mtime=0)
    folder = ROOT / "assets/source/crew/technology"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / (gun + ".kit.gz")).write_bytes(packed)
    folder = ROOT / "packages/content/src/hand-technology"
    folder.mkdir(parents=True, exist_ok=True)
    manifest = dict(
        id=gun,
        bytes=len(packed),
        sha256=hashlib.sha256(packed).hexdigest(),
        pieces=pieces,
    )
    (folder / (gun + ".json")).write_text(json.dumps(manifest, indent=2) + "\n")
    print(gun, len(packed), "archive", len(payload), "staged")


if __name__ == "__main__":
    models = Path(sys.argv[1])
    out = models / "packed"
    out.mkdir(parents=True, exist_ok=True)
    for rifle in ["rifle", "beam_rifle"]:
        for lod in ["", ".lod1"]:
            pack(rifle, lod, models / "items", out)
        archive(rifle, out)
