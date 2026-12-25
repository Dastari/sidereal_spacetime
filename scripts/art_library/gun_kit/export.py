"""Write the guns and mounts as GLB files, near and far, and the list the game reads.

blender -b --factory-startup -noaudio -P scripts/art_library/gun_kit/export.py -- OUT LIST.json
The list goes to packages/render/src/gun-kit/gun-kit.json; run prettier on it afterwards.
Each file has the nodes of the mount standard: `yaw` > `pitch` > `barrel` > `spin`, and the sockets at the top. A side gun
brings its mount, `frame`, and turns on `axis`; a torpedo launcher has `load`, `doorU` and `doorD` instead of barrels.
TEXCOORD_0.x names the paint slot, (slot + 0.5) / 16; COLOR_0 is the shade. The same source gives the same bytes."""

import hashlib
import json
import struct
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "station_kit")]
sys.dont_write_bytecode = True

import glb  # noqa: E402
import family  # noqa: E402
import mounts  # noqa: E402
from mesh import Piece  # noqa: E402

NEAR = dict(sm=1200, md=2400, lg=3800, xl=5000)
FAR = dict(sm=400, md=800, lg=1250, xl=1650)
MOUNT_NEAR = dict(sm=200, md=400, lg=700, xl=1000, xxl=1600)
MOUNT_FAR = dict(sm=70, md=130, lg=230, xl=330, xxl=500)


def y_up(v):
    return [round(v[0], 5), round(v[2], 5), round(-v[1], 5) + 0.0]


class Tree(glb.Writer):
    """Nodes that hang on each other; the station kit's files are flat."""

    def tree(self, parts, sockets):
        ids, top, total = {}, [], 0
        for name, parent, at, piece in parts:
            rows = [(slot, piece.shades[i], [piece.verts[k] for k in piece.faces[i]], piece.normals[i]) for i, slot in enumerate(piece.slots)] if piece else []
            if rows:
                total += self.add(name, rows)
            else:
                self.nodes.append(dict(name=name))
            ids[name] = len(self.nodes) - 1
            if any(at):
                self.nodes[-1]["translation"] = y_up(at)
            if parent:
                self.nodes[ids[parent]].setdefault("children", []).append(ids[name])
            else:
                top.append(ids[name])
        for name, at in sockets.items():
            top.append(len(self.nodes))
            self.nodes.append(dict(name=name, translation=y_up(at)))
        self.top = top
        return total

    def save(self, path, extras):
        while len(self.data) % 4:
            self.data.append(0)
        doc = dict(asset=dict(version="2.0", generator="sidereal gun kit"), scene=0, scenes=[dict(nodes=self.top, extras=extras)], nodes=self.nodes,
                   meshes=self.meshes, accessors=self.accessors, bufferViews=self.views, buffers=[dict(byteLength=len(self.data))])
        text = json.dumps(doc, separators=(",", ":")).encode()
        text += b" " * (-len(text) % 4)
        body = struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(self.data), 0x004E4942) + bytes(self.data)
        path.write_bytes(struct.pack("<III", 0x46546C67, 2, 12 + len(body)) + body)


def main():
    out, listing = (Path(a) for a in sys.argv[sys.argv.index("--") + 1 :])
    out.mkdir(parents=True, exist_ok=True)
    rows, over = {}, []
    jobs = [(name, lambda n=name: family.build(n), (NEAR, FAR)) for name in family.GUNS]
    for kind, size in mounts.MOUNTS:
        jobs.append((f"mount.{kind}.{size}", lambda k=kind, s=size: ([("frame", None, (0, 0, 0), mounts.build(k, s))], mounts.sockets(k, s)), (MOUNT_NEAR, MOUNT_FAR)))
    for name, build, budget in jobs:
        row = dict(files=[], triangles=[])
        for lod in (0, 1):
            Piece.lod = lod
            parts, sockets = build()
            writer = Tree()
            n = writer.tree(parts, sockets)
            file = out / f"{name}{'.lod1' if lod else ''}.glb"
            writer.save(file, dict(schema="sidereal.gun-kit/1", slots=glb.slots(part[3] for part in parts)))
            raw = file.read_bytes()
            row["files"].append(dict(file=file.name, bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest()))
            row["triangles"].append(n)
            size = name.split(".")[-1]
            # A side gun has its mount in the same file.
            most = budget[lod][size] + ((MOUNT_NEAR, MOUNT_FAR)[lod][size] if name in family.SIDE else 0)
            if n > most:
                over.append(f"{name} lod{lod}: {n} > {most}")
        row["sockets"] = {k: y_up(v) for k, v in sockets.items()}
        pivot = next((at for node, _, at, _ in parts if node == "pitch"), None)
        if pivot:
            row["pivot"] = y_up(pivot)
        if name in family.SIDE:
            row["side"] = True
            axis = next((at for node, _, at, _ in parts if node == "yaw"), None)
            if axis:
                row["axis"] = y_up(axis)
        rows[name] = row
        print("GUNKIT", name, row["triangles"], [f["bytes"] for f in row["files"]])
    listing.write_text(json.dumps(dict(schema="sidereal.gun-kit/1", revision=out.name, pieces=rows), indent=1) + "\n")
    print("OVER", over)


main()
