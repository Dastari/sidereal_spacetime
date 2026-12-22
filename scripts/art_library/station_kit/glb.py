"""Write kit pieces to one GLB: plain arrays, no images, no materials.

Each piece becomes one node per level of detail, `<id>.lod0` and `<id>.lod1`, holding one mesh. Faces
of a see-through or picture part go to a node of their own: `<id>.lod0.clear`, `<id>.lod0.glow`.
POSITION is in metres, Y up, the front looks to +Z. TEXCOORD_0.x names the paint column, (slot + 0.5) / 16;
COLOR_0 is the grey shade that multiplies the paint. Facts for code (sockets, leaves, cells) stand in the
node's `extras`. The same pieces always give the same bytes."""

import json
import struct

from mathutils import Vector
from mathutils.geometry import tessellate_polygon

SLOTS = ("primary", "secondary", "accent", "trim", "metal", "dark", "emit_a", "emit_b", "glass",
         "emit_a_mid", "emit_a_low", "emit_b_mid")
FLOAT, UBYTE, BYTE, USHORT, UINT = 5126, 5121, 5120, 5123, 5125


def column(slot, shade):
    """Paint column and shade. Lamps cannot be dimmed by a vertex colour in the game, so they have steps."""
    if slot == "emit_a":
        slot, shade = ("emit_a" if shade > 0.6 else "emit_a_mid" if shade > 0.2 else "emit_a_low"), 1.0
    elif slot == "emit_b":
        slot, shade = ("emit_b" if shade > 0.6 else "emit_b_mid"), 1.0
    return SLOTS.index(slot), min(255, round(shade * 255))


def triangles(points, normal):
    if len(points) < 5:
        fan = [(0, i, i + 1) for i in range(1, len(points) - 1)]
        if len(points) == 3 or all((points[b] - points[a]).cross(points[c] - points[a]).dot(normal) > 0 for a, b, c in fan):
            return fan
    out = []
    for a, b, c in tessellate_polygon([points]):
        n = (points[b] - points[a]).cross(points[c] - points[a])
        if n.length > 1e-12:
            out.append((a, b, c) if n.dot(normal) > 0 else (a, c, b))
    return out


def arrays(rows):
    """Faces (slot, shade, points, normals) as welded vertex and index lists."""
    seen, vertices, index = {}, [], []
    for slot, shade, points, normals in rows:
        col, grey = column(slot, shade)
        flat = sum((Vector(n) for n in normals), Vector())
        ids = []
        for p, n in zip(points, normals):
            key = (round(p[0], 5), round(p[2], 5), round(-p[1], 5), round(n[0] * 127), round(n[2] * 127), round(-n[1] * 127), col, grey)
            if key not in seen:
                seen[key] = len(vertices)
                vertices.append(key)
            ids.append(seen[key])
        for t in triangles([Vector(p) for p in points], flat):
            tri = [ids[i] for i in t]
            if len(set(tri)) == 3:
                index += tri
    return vertices, index


class Writer:
    def __init__(self):
        self.data, self.views, self.accessors, self.meshes, self.nodes = bytearray(), [], [], [], []

    def _view(self, raw, target, stride=None):
        while len(self.data) % 4:
            self.data.append(0)
        view = dict(buffer=0, byteOffset=len(self.data), byteLength=len(raw), target=target)
        if stride:
            view["byteStride"] = stride
        self.data += raw
        self.views.append(view)
        return len(self.views) - 1

    def _accessor(self, view, kind, count, type_, **more):
        self.accessors.append(dict(bufferView=view, componentType=kind, count=count, type=type_, **more))
        return len(self.accessors) - 1

    def add(self, name, rows, extras=None):
        v, index = arrays(rows)
        if not index:
            return 0
        n = len(v)
        pos = self._view(b"".join(struct.pack("<3f", *q[:3]) for q in v), 34962)
        lo, hi = ([struct.unpack("<f", struct.pack("<f", f(q[i] for q in v)))[0] for i in range(3)] for f in (min, max))
        attributes = dict(
            POSITION=self._accessor(pos, FLOAT, n, "VEC3", min=lo, max=hi),
            NORMAL=self._accessor(self._view(b"".join(struct.pack("<4b", *q[3:6], 0) for q in v), 34962, 4), BYTE, n, "VEC3", normalized=True),
            # The column centre in 1/16 steps, exact enough as a normalised byte pair.
            TEXCOORD_0=self._accessor(self._view(b"".join(struct.pack("<2H", round((q[6] + 0.5) / 16 * 65535), 32768) for q in v), 34962, 4), USHORT, n, "VEC2", normalized=True),
            COLOR_0=self._accessor(self._view(b"".join(struct.pack("<4B", q[7], q[7], q[7], 255) for q in v), 34962, 4), UBYTE, n, "VEC4", normalized=True),
        )
        wide = n > 65535
        raw = struct.pack(f"<{len(index)}{'I' if wide else 'H'}", *index)
        indices = self._accessor(self._view(raw, 34963), UINT if wide else USHORT, len(index), "SCALAR")
        self.meshes.append(dict(name=name, primitives=[dict(attributes=attributes, indices=indices)]))
        node = dict(name=name, mesh=len(self.meshes) - 1)
        if extras:
            node["extras"] = extras
        self.nodes.append(node)
        return len(index) // 3

    def save(self, path, extras):
        while len(self.data) % 4:
            self.data.append(0)
        doc = dict(asset=dict(version="2.0", generator="sidereal station kit"), scene=0,
                   scenes=[dict(nodes=list(range(len(self.nodes))), extras=extras)], nodes=self.nodes, meshes=self.meshes,
                   accessors=self.accessors, bufferViews=self.views, buffers=[dict(byteLength=len(self.data))])
        text = json.dumps(doc, separators=(",", ":")).encode()
        text += b" " * (-len(text) % 4)
        body = struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(self.data), 0x004E4942) + bytes(self.data)
        path.write_bytes(struct.pack("<III", 0x46546C67, 2, 12 + len(body)) + body)


def layers(piece):
    """Solid faces, see-through glass, lamps that change colour, and the lit panes that stand in for the glass from far away."""
    out = {"": [], ".signal": [], ".clear": [], ".glow": [("emit_b", 0.4, pts, ns) for pts, ns in piece.panes]}
    for i, slot in enumerate(piece.slots):
        out[".clear" if slot == "glass" else "." + piece.parts[i] if piece.parts[i] else ""].append(
            (slot, piece.shades[i], [piece.verts[k] for k in piece.faces[i]], piece.normals[i]))
    return out


def write(path, pieces, extras=None):
    """pieces: [(id, lod0 Piece, lod1 Piece or None, facts)]. Returns {id: [triangles lod0, triangles lod1]}."""
    w, counts = Writer(), {}
    for name, near, far, facts in pieces:
        counts[name] = []
        for lod, piece in enumerate((near, far)):
            if piece is None:
                continue
            n = 0
            for part, rows in layers(piece).items():
                n += w.add(f"{name}.lod{lod}{part}", rows, facts if lod == 0 and not part else None)
            counts[name].append(n)
    w.save(path, dict(schema="sidereal.station-kit/1", slots=list(SLOTS), **(extras or {})))
    return counts
