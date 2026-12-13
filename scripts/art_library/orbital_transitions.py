"""Orbital slopes and inside/outside bends in template-local metres."""

import math

import bmesh

from ship_kit_modules import area, clip


def _chamfer(poly, cut):
    """Cut convex corners only. Concave arc chords are exact footprint boundaries."""
    path = []
    for i, (x, y) in enumerate(poly):
        ax, ay = poly[i - 1]
        bx, by = poly[(i + 1) % len(poly)]
        a, b = math.hypot(ax - x, ay - y), math.hypot(bx - x, by - y)
        corner = (x - ax) * (by - y) - (y - ay) * (bx - x)
        if not cut or corner < 0.45 * a * b:
            path.append((x, y))
            continue
        d = min(cut, 0.3 * a, 0.3 * b)
        path.append((x + (ax - x) * d / a, y + (ay - y) * d / a))
        path.append((x + (bx - x) * d / b, y + (by - y) * d / b))
    return path


def _prism(part, slot, poly, base, cap):
    """Closed extrusion with a single continuous socket along the cut."""
    offset = len(part.verts)
    size = len(poly)
    for height in (base, cap):
        part.verts.extend((x, y, height) for x, y in poly)
    part.faces.append(list(reversed(range(offset, offset + size))))
    for j in range(size):
        a, b = offset + j, offset + (j + 1) % size
        part.faces.append([a, b, b + size, a + size])
    part.faces.append(list(range(offset + size, offset + size * 2)))
    part.slots.extend([slot] * (size + 2))


def _tile(Block, source, surface):
    # The manifest includes exact chord endpoints. Re-snapping on the art lattice
    # would open cracks between a quarter-disc and its matching inside corner.
    poly = source["polygon"]
    w, h = (round(d) for d in source["boundsMax"][:2])

    class Profile(Block):
        def panel(
            self,
            slot,
            x,
            y,
            width,
            height,
            back,
            front,
            cut=0.04,
            lip=0.012,
            *,
            top=False
        ):
            assert top and back < front
            if not self.verts:  # The backing spans all cells without internal seams.
                _prism(self, slot, poly, back, front)
                return
            for u in range(w):
                for v in range(h):
                    a, b = u + x, v + y
                    path = clip(poly, a, b, a + width, b + height)
                    footprint = area(path)
                    if footprint < 1e-6:
                        continue
                    if abs(footprint - width * height) < 1e-10:
                        super().panel(
                            slot, a, b, width, height, back, front, cut, lip, top=True
                        )
                        continue
                    # Clipping can emit duplicate points on an exact lattice vertex.
                    path = [
                        p
                        for i, p in enumerate(path)
                        if math.dist(p, path[i - 1]) > 1e-7
                    ]
                    _prism(self, slot, _chamfer(path, cut), back, front)

    return surface(source["id"], Profile)


def _slice_facade(panel):
    """Split along the bend axis only. Share each result across all eight radii/sides."""
    mesh = bmesh.new()
    try:
        verts = [mesh.verts.new(p) for p in panel.verts]
        slots = sorted(set(panel.slots))
        for face, slot in zip(panel.faces, panel.slots):
            mesh.faces.new([verts[i] for i in face]).material_index = slots.index(slot)
        for column in range(1, 6):
            bmesh.ops.bisect_plane(
                mesh,
                geom=[*mesh.verts, *mesh.edges, *mesh.faces],
                dist=1e-7,
                plane_co=(column / 6, 0, 0),
                plane_no=(1, 0, 0),
            )
        mesh.verts.index_update()
        panel.verts = [tuple(v.co) for v in mesh.verts]
        # Tangential X / outboard Y has negative determinant on both bend directions.
        panel.faces = [[v.index for v in reversed(list(f.verts))] for f in mesh.faces]
        panel.slots = [slots[f.material_index] for f in mesh.faces]
        return panel
    finally:
        mesh.free()


def _bend(Block, source, panel):
    part = Block(source["id"], panel.height)
    radius = source["radius"]
    count = source["sourceRepeatCount"]
    sign = -1 if source["concave"] else 1
    start = math.radians(source["arcStartDegrees"])
    step = (math.radians(source["arcEndDegrees"]) - start) / count
    ox, oy = source["arcCentre"]
    # The native concave backing admits less lamp depth on certain styles.
    # Keep the socket and continuous sill intact, taper just the raised fixtures.
    clearance = min(source["boundsMax"][:2]) - radius
    squeeze = min(1, (clearance - 0.22) / 0.03)
    for repeat in range(count):
        offset = len(part.verts)
        for x, y, z in panel.verts:
            if sign < 0 and y < -0.22:
                y = -0.22 + (y + 0.22) * squeeze
            angle = start + step * (repeat + x)
            distance = radius + sign * y
            part.verts.append(
                (ox + distance * math.cos(angle), oy + distance * math.sin(angle), z)
            )
        part.faces.extend([offset + i for i in face] for face in panel.faces)
        part.slots.extend(panel.slots)
    return part


def transitions(Block, sources, hull, surface):
    """Use the straight kit's authored profiles, finishes and paint slots."""
    facades = {}
    parts = []
    for name, source in sources.items():
        if source["family"] in ("floor", "roof") and source["shape"] != "square":
            parts.append(_tile(Block, source, surface))
        elif source["family"] == "hull" and "radius" in source:
            style = name.split(".")[-1]
            if style not in facades:
                facades[style] = _slice_facade(hull(style))
            parts.append(_bend(Block, source, facades[style]))
    return parts
