"""Write kit pieces to one GLB: plain arrays, no images. Only glass that is more than plain `glass` has a material,
and that is just its name (packages/content/src/surface-materials.ts): the game finds the panes by it.

Each piece becomes one node per level of detail, `<id>.lod0` and `<id>.lod1`, holding one mesh. Faces
of a see-through or picture part go to a node of their own: `<id>.lod0.clear`, `<id>.lod0.glow`.
POSITION is in metres, Y up, the front looks to +Z. TEXCOORD_0.x names the paint column, (slot + 0.5) / 16;
TEXCOORD_0.y the paint row, (row + 0.5) / 32: 0 is the paint of the placement, 1 and up are the fixed paints named
in the scene's `extras.pinned`. COLOR_0 is the grey shade that multiplies the paint, divided by `extras.shadeScale`.
A part that moves is a node `<id>.lod0.part-<name>` with its `extras.pivot`. Facts for code (sockets, leaves, cells)
stand in the node's `extras`. The same pieces always give the same bytes."""

import json
import struct

from mathutils import Vector
from mathutils.geometry import tessellate_polygon

SLOTS = ("primary", "secondary", "accent", "trim", "metal", "dark", "emit_a", "emit_b", "glass",
         "emit_a_mid", "emit_a_low", "emit_b_mid", "emit_b_low", "emit_c")
# Kinds of glass: painted like one of the slots, and a primitive of their own with this name as its material.
GLASS = {"glass.armoured": "glass", "lens": "glass", "glass.screen": "emit_a_low"}
CLEAR = ("glass", "glass.armoured", "lens")
ROWS = 32  # paint rows a file can name in TEXCOORD_0.y; row 0 is the paint of the placement
FLOAT, UBYTE, BYTE, USHORT, UINT = 5126, 5121, 5120, 5123, 5125


def column(slot, shade, scale=1.0):
    """Paint column and shade. Lamps cannot be dimmed by a vertex colour in the game, so they have steps."""
    if slot == "emit_a":
        slot, shade = ("emit_a" if shade > 0.6 else "emit_a_mid" if shade > 0.2 else "emit_a_low"), scale
    elif slot == "emit_b":
        slot, shade = ("emit_b" if shade > 0.6 else "emit_b_mid" if shade > 0.25 else "emit_b_low"), scale
    return SLOTS.index(GLASS.get(slot, slot)), 255 if slot == "glass.screen" else min(255, round(shade / scale * 255))


def slots(pieces):
    """The slots a file lists. The light of plasma came last: a file without it keeps the list, and the bytes, it had."""
    return list(SLOTS if any("emit_c" in piece.slots for piece in pieces if piece) else SLOTS[:-1])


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


def arrays(rows, scale=1.0):
    """Faces (slot, shade, points, normals[, paint row]) as welded vertex and index lists."""
    seen, vertices, index = {}, [], []
    for slot, shade, points, normals, *paint in rows:
        col, grey = column(slot, shade, scale)
        row = paint[0] if paint else 0
        flat = sum((Vector(n) for n in normals), Vector())
        ids = []
        for p, n in zip(points, normals):
            key = (round(p[0], 5), round(p[2], 5), round(-p[1], 5), round(n[0] * 127), round(n[2] * 127), round(-n[1] * 127), col, grey, row)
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
    def __init__(self, scale=1.0):
        self.scale = scale
        self.data, self.views, self.accessors, self.meshes, self.nodes, self.materials = bytearray(), [], [], [], [], []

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
        kinds = {}
        for row in rows:
            kinds.setdefault(row[5] if len(row) > 5 else row[0] if row[0] in GLASS else "", []).append(row)
        made = [m for m in (self._primitive(kinds[kind], kind) for kind in sorted(kinds)) if m]
        if not made:
            return 0
        self.meshes.append(dict(name=name, primitives=[p for p, _ in made]))
        node = dict(name=name, mesh=len(self.meshes) - 1)
        if extras:
            node["extras"] = extras
        self.nodes.append(node)
        return sum(n for _, n in made)

    def _primitive(self, rows, material):
        v, index = arrays(rows, self.scale)
        if not index:
            return None
        n = len(v)
        pos = self._view(b"".join(struct.pack("<3f", *q[:3]) for q in v), 34962)
        lo, hi = ([struct.unpack("<f", struct.pack("<f", f(q[i] for q in v)))[0] for i in range(3)] for f in (min, max))
        attributes = dict(
            POSITION=self._accessor(pos, FLOAT, n, "VEC3", min=lo, max=hi),
            NORMAL=self._accessor(self._view(b"".join(struct.pack("<4b", *q[3:6], 0) for q in v), 34962, 4), BYTE, n, "VEC3", normalized=True),
            # The column centre in 1/16 steps, exact enough as a normalised byte pair.
            TEXCOORD_0=self._accessor(self._view(b"".join(struct.pack("<2H", round((q[6] + 0.5) / 16 * 65535), round((q[8] + 0.5) / ROWS * 65535)) for q in v), 34962, 4), USHORT, n, "VEC2", normalized=True),
            COLOR_0=self._accessor(self._view(b"".join(struct.pack("<4B", q[7], q[7], q[7], 255) for q in v), 34962, 4), UBYTE, n, "VEC4", normalized=True),
        )
        wide = n > 65535
        raw = struct.pack(f"<{len(index)}{'I' if wide else 'H'}", *index)
        indices = self._accessor(self._view(raw, 34963), UINT if wide else USHORT, len(index), "SCALAR")
        if material and material not in self.materials:
            self.materials.append(material)
        return dict(attributes=attributes, indices=indices, **(dict(material=self.materials.index(material)) if material else {})), len(index) // 3

    def save(self, path, extras):
        while len(self.data) % 4:
            self.data.append(0)
        doc = dict(asset=dict(version="2.0", generator="sidereal station kit"), scene=0,
                   scenes=[dict(nodes=list(range(len(self.nodes))), extras=extras)], nodes=self.nodes, meshes=self.meshes,
                   **(dict(materials=[dict(name=m) for m in self.materials]) if self.materials else {}), accessors=self.accessors, bufferViews=self.views, buffers=[dict(byteLength=len(self.data))])
        text = json.dumps(doc, separators=(",", ":")).encode()
        text += b" " * (-len(text) % 4)
        body = struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(self.data), 0x004E4942) + bytes(self.data)
        path.write_bytes(struct.pack("<III", 0x46546C67, 2, 12 + len(body)) + body)


def layers(piece, pinned=()):
    """Solid faces, see-through glass, lamps that change colour, and the lit panes that stand in for the glass from far away."""
    out = {"": [], ".signal": [], ".clear": [], ".glow": list(piece.panes)}
    for i, slot in enumerate(piece.slots):
        out[".clear" if slot in CLEAR else "." + piece.parts[i] if piece.parts[i] else ""].append(
            (slot, piece.shades[i], [piece.verts[k] for k in piece.faces[i]], piece.normals[i], 1 + pinned.index(piece.paints[i]) if piece.paints[i] else 0,
             # A film of light before the great halls is glass as well, and behind the outside of a station is space.
             "glass.armoured" if piece.parts[i] == "clear" else slot if slot in GLASS else ""))
    return out


def write(path, pieces, extras=None, scale=1.0):
    """pieces: [(id, lod0 Piece, lod1 Piece or None, facts)]. Returns {id: [triangles lod0, triangles lod1]}."""
    w, counts = Writer(scale), {}
    pinned = sorted({k for _, near, *_ in pieces for k in near.paints if k})
    for name, near, far, facts in pieces:
        counts[name] = []
        for lod, piece in enumerate((near, far)):
            if piece is None:
                continue
            n = 0
            for part, rows in layers(piece, pinned).items():
                n += w.add(f"{name}.lod{lod}{part}", rows, facts if lod == 0 and not part else None)
            counts[name].append(n)
    w.save(path, dict(schema="sidereal.station-kit/1", slots=slots(piece for _, near, far, _ in pieces for piece in (near, far)), **({} if scale == 1 else dict(shadeScale=scale)), **(dict(pinned=pinned) if pinned else {}), **(extras or {})))
    return counts
