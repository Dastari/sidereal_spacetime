"""Conveyor pieces, draft r002. Run from the project root:

    blender -b -t 2 --python-exit-code 1 -P scripts/art_library/conveyor/pieces_r002.py

Every piece is authored in its own frame: metres, forward +X, left +Y, Z up, with
the belt surface of the entry cell at the origin. Dimensions and lane shapes follow
packages/content/src/conveyor.ts, and packages/render tests compare the two.

Objects are named look:part:slot. Slots hull, trim, accent, dark take the faction
colours, metal and rubber stay neutral, belt carries UVs along the travel direction
(one unit of V per slot) and lamp is coloured by the piece state.

A chain of pieces has to look like one unbroken belt. So the belt runs right to the
edge of its piece, without the hairline of the rails, and every piece starts and
ends on a whole slot of V. A corner holds two slots like a straight, which makes
the outer half of the belt run faster and the inner half slower, as on a real
curve. Parts belt0 to belt3 are the slots of a junction or buffer, because its
arms belong to different chains.
"""

import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

OUT = Path.cwd() / "assets/art-library/conveyor/r002"
OUT.mkdir(parents=True, exist_ok=True)
LEVEL = 0.9
FLOOR = -0.56
RAMP_EASE = 0.16
bpy.ops.wm.read_factory_settings(use_empty=True)

COLOURS = {
    "hull": (0.77, 0.83, 0.93),
    "trim": (0.03, 0.10, 0.34),
    "accent": (0.62, 0.03, 0.05),
    "dark": (0.03, 0.045, 0.09),
    "metal": (0.36, 0.42, 0.5),
    "rubber": (0.02, 0.024, 0.032),
    "belt": (0.05, 0.06, 0.08),
    "roller": (0.4, 0.45, 0.52),
    "lamp": (0.05, 0.8, 1.0),
}
MATS = {}
for name, rgb in COLOURS.items():
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree.nodes["Principled BSDF"]
    n.inputs["Base Color"].default_value = (*rgb, 1)
    n.inputs["Metallic"].default_value = 0.8 if name in ("metal", "roller") else 0
    n.inputs["Roughness"].default_value = 0.32
    if name == "lamp":
        n.inputs["Emission Color"].default_value = (*rgb, 1)
        n.inputs["Emission Strength"].default_value = 2
    MATS[name] = m


# --- lane shapes, as in lanePose() ------------------------------------------------
def ramp_height(t):
    slope = 1 / (1 - RAMP_EASE)
    u = min(max(t, 0), 1)
    if u < RAMP_EASE:
        return slope * u * u / (2 * RAMP_EASE)
    if u > 1 - RAMP_EASE:
        return 1 - ramp_height(1 - u)
    return slope * (u - RAMP_EASE / 2)


def straight(u):
    return Vector((u - 0.5, 0, 0)), Vector((1, 0, 0))


def corner(side):
    def path(u):
        a = u * math.pi / 2
        return (
            Vector((-0.5 + 0.5 * math.sin(a), side * 0.5 * (1 - math.cos(a)), 0)),
            Vector((math.cos(a), side * math.sin(a), 0)),
        )

    return path


def ramp(up):
    def z(u):
        return LEVEL * (ramp_height(u) if up else ramp_height(1 - u))

    def path(u):
        d = 1e-4
        a, b = max(0, u - d), min(1, u + d)
        return Vector((-0.5 + 2 * u, 0, z(u))), Vector((2 * (b - a), 0, z(b) - z(a))).normalized()

    return path


# --- builders ----------------------------------------------------------------------
PARTS = {}


def put(bm, look, part, slot):
    key = f"{look}:{part}:{slot}"
    mesh = bpy.data.meshes.new("tmp")
    bm.to_mesh(mesh)
    bm.free()
    PARTS.setdefault(key, []).append(mesh)


def soften(bm, width, segments=None, angle=35):
    """Bevel only real edges, so swept curves stay smooth."""
    if not width:
        return
    # Small trims need one cut only: the second is invisible at game distance.
    segments = segments or (2 if width > 0.0165 else 1)
    edges = [
        e
        for e in bm.edges
        if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(angle)
    ]
    bmesh.ops.bevel(
        bm,
        geom=edges,
        offset=width,
        segments=segments,
        profile=0.5,
        affect="EDGES",
        clamp_overlap=True,
    )


def box(look, part, slot, pos, size, bevel=0.018, rot=None, taper=1.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        k = taper if v.co.z > 0 else 1
        v.co = Vector((v.co.x * size[0] * k, v.co.y * size[1] * k, v.co.z * size[2]))
    soften(bm, min(bevel, min(size) * 0.45))
    matrix = Matrix.Translation(pos)
    if rot:
        axis, angle = rot
        matrix = matrix @ Matrix.Rotation(angle, 4, axis)
    bm.transform(matrix)
    put(bm, look, part, slot)


def cyl(look, part, slot, pos, r, h, axis="Z", n=16, bevel=0.012, r2=None):
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, segments=n, radius1=r, radius2=r if r2 is None else r2, depth=h
    )
    soften(bm, min(bevel, h * 0.4), angle=60)
    turn = {"X": ("Y", math.pi / 2), "Y": ("X", math.pi / 2)}.get(axis)
    matrix = Matrix.Translation(pos)
    if turn:
        matrix = matrix @ Matrix.Rotation(turn[1], 4, turn[0])
    bm.transform(matrix)
    put(bm, look, part, slot)


def prism(look, part, slot, outline, z0, z1, bevel=0.018):
    """Extrude a flat outline (counter-clockwise x, y)."""
    bm = bmesh.new()
    low = [bm.verts.new((x, y, z0)) for x, y in outline]
    high = [bm.verts.new((x, y, z1)) for x, y in outline]
    bm.faces.new(low[::-1])
    bm.faces.new(high)
    for i in range(len(low)):
        bm.faces.new((low[i - 1], low[i], high[i], high[i - 1]))
    # Outlines may run either way round.
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    soften(bm, bevel)
    put(bm, look, part, slot)


def sweep(look, part, slot, path, profile, u0=0, u1=1, n=1, bevel=0.018, gap=0.004, uv=None):
    """Sweep a closed profile of (left, up) points along a lane."""
    bm = bmesh.new()
    rings = []
    for i in range(n + 1):
        u = u0 + (u1 - u0) * i / n
        p, t = path(u)
        # A hairline keeps neighbouring pieces readable as separate modules.
        if i == 0:
            p = p + t * gap
        if i == n:
            p = p - t * gap
        side = Vector((-t.y, t.x, 0)).normalized()
        up = t.cross(side)
        rings.append([bm.verts.new(p + side * a + up * b) for a, b in profile])
    m = len(profile)
    layer = bm.loops.layers.uv.new("UVMap") if uv else None
    for i in range(n):
        for j in range(m):
            k = (j + 1) % m
            f = bm.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][k], rings[i][k]))
            if layer:
                for loop, (r, q) in zip(f.loops, ((i, j), (i + 1, j), (i + 1, k), (i, k))):
                    v = uv[0] + (uv[1] - uv[0]) * r / n
                    loop[layer].uv = (profile[q][0] / 0.6 + 0.5, v)
    if not uv:
        bm.faces.new(rings[0])
        bm.faces.new(rings[-1][::-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if uv:
        # The flat top shades alike on every piece, whatever its width is cut into.
        for e in bm.edges:
            if len(e.link_faces) != 2 or e.calc_face_angle(0) > math.radians(35):
                e.smooth = False
    soften(bm, 0 if uv else bevel)
    put(bm, look, part, slot)


def rect(y0, y1, z0, z1):
    return [(y0, z0), (y1, z0), (y1, z1), (y0, z1)]


def belt(look, path, u0, u1, n, v0, v1, half=0.3, part="belt"):
    profile = rect(-half, half, -0.035, 0)
    if n > 1:
        # Extra points across keep the chevrons true where the belt bends.
        profile[3:3] = [(half * (1 - i / 3), 0) for i in range(1, 6)]
    sweep(look, part, "belt", path, profile, u0, u1, n, gap=0, uv=(v0, v1))


def roller(look, pos, axis="Y", length=0.6, r=0.034, part="belt"):
    """A drum with UVs around it, so the belt material also turns it."""
    bm = bmesh.new()
    layer = bm.loops.layers.uv.new("UVMap")
    n = 12
    turn = 2 * math.pi * r / 0.5
    rows = []
    for y in (-length / 2, length / 2):
        rows.append(
            [
                bm.verts.new(
                    (r * math.sin(2 * math.pi * i / n), y, r * math.cos(2 * math.pi * i / n))
                )
                for i in range(n)
            ]
        )
    for i in range(n):
        j = (i + 1) % n
        f = bm.faces.new((rows[0][i], rows[0][j], rows[1][j], rows[1][i]))
        for loop, uv in zip(
            f.loops,
            (
                (0.0, i / n * turn),
                (0.0, (i + 1) / n * turn),
                (1.0, (i + 1) / n * turn),
                (1.0, i / n * turn),
            ),
        ):
            loop[layer].uv = uv
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    matrix = Matrix.Translation(pos)
    if axis == "X":
        matrix = matrix @ Matrix.Rotation(-math.pi / 2, 4, "Z")
    bm.transform(matrix)
    put(bm, look, part, "roller")


# --- shared body --------------------------------------------------------------------
RAIL = [
    (0.325, -0.13),
    (0.405, -0.13),
    (0.42, -0.10),
    (0.42, 0.045),
    (0.40, 0.075),
    (0.345, 0.075),
    (0.325, 0.05),
]
MIRROR = [(-a, b) for a, b in RAIL[::-1]]


def body(look, path, n, length, lamps=(0.5,), rails=True, slots=None):
    """Trough, belt, side rails with a colour band, and status lamps."""
    sweep(look, "body", "dark", path, rect(-0.33, 0.33, -0.17, -0.045), 0, 1, n, 0.012)
    if look == "buffer":
        # What enters the store and what leaves it are two belts.
        belt(look, path, 0, 0.5, 1, 0, 1, part="belt0")
        belt(look, path, 0.5, 1, 1, 1, 2, part="belt1")
    else:
        belt(look, path, 0, 1, n * 2 if n > 1 else 1, 0, slots or length / 0.5)
    if not rails:
        return
    for profile, s in ((RAIL, 1), (MIRROR, -1)):
        sweep(look, "body", "hull", path, profile, 0, 1, n, 0.016)
        band = rect(0.418, 0.43, -0.075, -0.02) if s > 0 else rect(-0.43, -0.418, -0.075, -0.02)
        sweep(look, "body", "trim", path, band, 0.06, 0.94, n, 0)
        # Darker shoulders at both ends make each piece read as one block.
        for a, b in ((0.0, 0.1), (0.9, 1.0)):
            shoulder = [(s * y, z + (0.007 if z > 0 else -0.004)) for y, z in RAIL]
            shoulder = shoulder if s > 0 else shoulder[::-1]
            scale = 1.0 / length
            u0, u1 = (0.0, 0.1 * scale) if a == 0 else (1 - 0.1 * scale, 1.0)
            sweep(look, "body", "trim", path, shoulder, u0, u1, 2 if n > 1 else 1, 0.014)
        for u in lamps:
            half = 0.085 / length
            strip = rect(0.35, 0.392, 0.07, 0.088)
            strip = strip if s > 0 else [(-y, z) for y, z in strip[::-1]]
            sweep(look, "lamp", "lamp", path, strip, u - half, u + half, 2 if n > 1 else 1, 0.006)
            seat = rect(0.338, 0.404, 0.066, 0.08)
            seat = seat if s > 0 else [(-y, z) for y, z in seat[::-1]]
            half = 0.108 / length
            sweep(look, "body", "dark", path, seat, u - half, u + half, 2 if n > 1 else 1, 0.005)


def leg(look, x, y, top=-0.12, foot=FLOOR, brace=0.0, part="legs"):
    """One post with a rubber foot. `brace` reaches in to the rail."""
    box(look, part, "metal", (x, y, (top + foot) / 2), (0.062, 0.062, top - foot), 0.012)
    box(look, part, "dark", (x, y, foot + 0.03), (0.12, 0.12, 0.06), 0.018)
    box(look, part, "trim", (x, y, top - 0.045), (0.1, 0.085, 0.09), 0.016)
    if brace:
        s = 1 if y > 0 else -1
        box(look, part, "trim", (x, y - s * brace / 2, top - 0.02), (0.1, brace + 0.08, 0.07), 0.016)


def straight_legs(look, x=0.0, wide=False):
    y = 0.46 if wide else 0.365
    for s in (-1, 1):
        leg(look, x, s * y, brace=0.08 if wide else 0)
    if not wide:
        box(look, "legs", "metal", (x, 0, -0.33), (0.04, 0.68, 0.05), 0.012)


# --- plain pieces ---------------------------------------------------------------------
for look in ("straight", "bridge", "feed-in", "feed-out", "end-stop", "buffer"):
    body(look, straight, 1, 1.0, lamps=() if look in ("buffer",) else (0.5,))
    roller(look, (-0.5, 0, -0.036), part="belt0" if look == "buffer" else "belt")
for look in ("straight", "feed-in", "feed-out", "end-stop", "buffer"):
    straight_legs(look)
    if look != "buffer":
        straight_legs(look + ".wide", wide=True)
straight_legs("buffer.wide", wide=True)

for look, side in (("corner-left", 1), ("corner-right", -1)):
    body(look, corner(side), 8, 0.785, slots=2)
    roller(look, (-0.5, 0, -0.036))
    for x, y in ((-0.41, 0.41), (-0.36, -0.36), (0.36, 0.36)):
        leg(look, x, side * y, top=-0.13)

for look, up in (("ramp-up", True), ("ramp-down", False)):
    body(look, ramp(up), 14, 2.0, lamps=(0.25, 0.75))
    roller(look, (-0.5, 0, -0.036 + (0 if up else LEVEL)))
    for x in (0.12, 1.2):
        p, _ = ramp(up)((x + 0.5) / 2)
        for s in (-1, 1):
            leg(look, x, s * 0.365, top=p.z - 0.12)
        box(look, "legs", "metal", (x, 0, (p.z - 0.12 + FLOOR) / 2), (0.04, 0.68, 0.05), 0.012)

# Bridge: braced side girders above the rail, open for loads.
for s in (-1, 1):
    y = s * 0.44
    box("bridge", "body", "trim", (0, y, 0.215), (0.992, 0.05, 0.055), 0.016)
    box("bridge", "body", "accent", (0, y, 0.247), (0.62, 0.036, 0.02), 0.008)
    for x in (-0.46, 0, 0.46):
        box("bridge", "body", "trim", (x, y, 0.03), (0.06, 0.05, 0.36), 0.014)
    for x, a in ((-0.23, 0.62), (0.23, -0.62)):
        box("bridge", "body", "metal", (x, y, 0.105), (0.42, 0.026, 0.036), 0.008, ("Y", -a))
box("bridge", "body", "metal", (0, 0, -0.18), (0.99, 0.12, 0.03), 0.01)

# Machine feeds: a hood that closes the last step into the port, with flaps.
for look, s in (("feed-in", 1), ("feed-out", -1)):
    for y in (-0.375, 0.375):
        box(look, "body", "trim", (s * 0.365, y, 0.27), (0.25, 0.09, 0.42), 0.02)
    box(look, "body", "hull", (s * 0.355, 0, 0.5), (0.3, 0.85, 0.11), 0.032)
    box(look, "body", "accent", (s * 0.355, 0, 0.55), (0.2, 0.62, 0.03), 0.012)
    # Arrow on the hood shows which way it serves.
    prism(
        look,
        "body",
        "hull",
        [(s * 0.355 + dx, dy) for dx, dy in ((0.07, 0), (-0.06, 0.12), (-0.06, -0.12))],
        0.56,
        0.578,
        0.005,
    )
    for i in range(5):
        box(look, "body", "rubber", (s * 0.225, -0.24 + 0.12 * i, 0.395), (0.016, 0.106, 0.13), 0.005)

# End stop: padded bumper across the belt.
box("end-stop", "body", "accent", (0.43, 0, 0.115), (0.09, 0.8, 0.2), 0.028)
box("end-stop", "body", "rubber", (0.375, 0, 0.1), (0.05, 0.54, 0.13), 0.02)
for y in (-0.24, 0, 0.24):
    box("end-stop", "body", "hull", (0.432, y, 0.215), (0.096, 0.1, 0.022), 0.008)

# --- junctions --------------------------------------------------------------------------


def stub(look, angle, inward, slot):
    """A short belt from the cell edge to the turntable."""

    def path(u):
        r = (0.5 - 0.27 * u) if inward else (0.23 + 0.27 * u)
        d = Vector((math.cos(angle), math.sin(angle), 0))
        return d * r, d * (-1 if inward else 1)

    v = (0, 0.54) if inward else (0.46, 1)
    belt(look, path, 0, 1, 1, *v, part="belt" + str(slot))
    d = Vector((math.cos(angle), math.sin(angle), 0))
    if inward:
        roller(look, d * 0.5 + Vector((0, 0, -0.036)), "Y" if abs(d.x) > 0.5 else "X", 0.6, part="belt" + str(slot))


def junction(look, slots, tone):
    """`slots` holds the slot of each arm: forward, left, back and right."""
    box(look, "body", "dark", (0, 0, -0.105), (0.992, 0.992, 0.13), 0.03)
    for i in range(4):
        stub(look, i * math.pi / 2, look == "merger" and i > 0 or look != "merger" and i == 2, slots[i])
    cyl(look, "body", "trim", (0, 0, -0.03), 0.262, 0.05, n=28, bevel=0.01)
    for sx in (-1, 1):
        for sy in (-1, 1):
            # Rounded corner towers carry the lights and guide loads round.
            c = Vector((sx * 0.405, sy * 0.405, 0))
            outline = [(0.09, 0.09), (-0.085, 0.09), (-0.085, -0.02), (-0.02, -0.085), (0.09, -0.085)]
            points = [(c.x + sx * x, c.y + sy * y) for x, y in outline]
            points = points if sx * sy > 0 else points[::-1]
            prism(look, "body", "hull", points, -0.14, 0.085, 0.022)
            box(look, "body", tone, (c.x + sx * 0.005, c.y + sy * 0.005, 0.09), (0.115, 0.115, 0.03), 0.012)
            box(look, "lamp", "lamp", (c.x + sx * 0.005, c.y + sy * 0.005, 0.107), (0.062, 0.062, 0.022), 0.008)
            leg(look, sx * 0.41, sy * 0.41, top=-0.15)


def table(look, tone):
    """The turning part: a disc with one bold arrow."""
    cyl(look, "table", tone, (0, 0, -0.008), 0.225, 0.02, n=28, bevel=0.006)
    arrow = [(0.18, 0), (0.02, 0.15), (0.02, 0.062), (-0.16, 0.062), (-0.16, -0.062), (0.02, -0.062), (0.02, -0.15)]
    prism(look, "table", "hull", arrow, 0, 0.008, 0.002)


junction("splitter", (1, 2, 0, 3), "accent")
table("splitter", "accent")
junction("sorter", (1, 2, 0, 3), "trim")
table("sorter", "trim")
junction("merger", (3, 1, 0, 2), "accent")
cyl("merger", "body", "dark", (0, 0, -0.008), 0.225, 0.02, n=28, bevel=0.006)
for x in (-0.11, 0.0, 0.11):
    chevron = [(x + 0.07, 0), (x - 0.03, 0.13), (x - 0.085, 0.13), (x + 0.015, 0), (x - 0.085, -0.13), (x - 0.03, -0.13)]
    prism("merger", "body", "hull", chevron, 0, 0.008, 0.002)

# Sorter: scanner arch over the inlet, with a plate in the colour of its filter.
for y in (-0.405, 0.405):
    box("sorter", "body", "trim", (-0.405, y, 0.3), (0.12, 0.12, 0.44), 0.024)
box("sorter", "body", "hull", (-0.405, 0, 0.54), (0.17, 0.95, 0.12), 0.034)
box("sorter", "swatch", "lamp", (-0.405, 0, 0.603), (0.1, 0.42, 0.018), 0.007)
box("sorter", "lamp", "lamp", (-0.325, 0, 0.5), (0.014, 0.5, 0.026), 0.005)

# Buffer: a covered store with a level gauge on the roof.
for y in (-0.41, 0.41):
    box("buffer", "body", "hull", (0, y, 0.24), (0.8, 0.14, 0.52), 0.034)
    s = 1 if y > 0 else -1
    box("buffer", "body", "dark", (0, y + s * 0.066, 0.25), (0.54, 0.02, 0.28), 0.008)
    for i in range(4):
        box("buffer", "body", "accent", (-0.18 + 0.12 * i, y + s * 0.074, 0.25), (0.05, 0.016, 0.22), 0.006)
box("buffer", "body", "hull", (0, 0, 0.545), (0.86, 0.92, 0.13), 0.04)
for x in (-0.405, 0.405):
    box("buffer", "body", "trim", (x, 0, 0.535), (0.1, 0.8, 0.145), 0.022)
    for i in range(5):
        box("buffer", "body", "rubber", (x, -0.24 + 0.12 * i, 0.41), (0.016, 0.106, 0.12), 0.005)
box("buffer", "body", "dark", (0, 0, 0.612), (0.6, 0.3, 0.02), 0.008)
# The gauge fills along +X from its own origin at x = -0.27.
box("buffer", "gauge", "lamp", (0, 0, 0.625), (0.54, 0.2, 0.02), 0.006)
for x in (-0.33, 0.33):
    for y in (-0.3, 0.3):
        box("buffer", "lamp", "lamp", (x, y, 0.614), (0.07, 0.07, 0.02), 0.008)

# --- lifts: stacked modules, one shaft per level --------------------------------------------
for look, up in (("lift-up", True), ("lift-down", False)):

    def low(u, up=up):
        # The low belt enters a rising lift and leaves a falling one.
        return (Vector((-0.5 + 0.24 * u, 0, 0)), Vector((1, 0, 0))) if up else (
            Vector((0.26 + 0.24 * u, 0, 0)),
            Vector((1, 0, 0)),
        )

    def high(u, up=up):
        return (Vector((0.26 + 0.24 * u, 0, 0)), Vector((1, 0, 0))) if up else (
            Vector((-0.5 + 0.24 * u, 0, 0)),
            Vector((1, 0, 0)),
        )

    d = -1 if up else 1
    base, shaft, top = look + ".base", look + ".shaft", look + ".top"
    box(base, "body", "trim", (0, 0, -0.33), (0.96, 0.96, 0.46), 0.045)
    box(base, "body", "hull", (0, 0, -0.33), (0.8, 0.99, 0.28), 0.03)
    box(base, "body", "dark", (0, 0, -0.085), (0.99, 0.7, 0.09), 0.02)
    for s in (-1, 1):
        for i in range(4):
            box(base, "body", "accent", (-0.24 + 0.16 * i, s * 0.496, -0.33), (0.07, 0.012, 0.16), 0.004)
        box(base, "body", "hull", (0, s * 0.41, 0.02), (0.96, 0.14, 0.2), 0.03)
    belt(base, low, 0, 1, 1, *((0, 0.48) if up else (0.52, 1)))
    if up:
        roller(base, (-0.5, 0, -0.036))
    for x in (-0.42, 0.42):
        for y in (-0.42, 0.42):
            box(shaft, "body", "hull", (x, y, 0.45), (0.115, 0.115, 0.9), 0.024)
            box(shaft, "body", "trim", (x, y, 0.45), (0.13, 0.13, 0.12), 0.02)
            s = 1 if y > 0 else -1
            box(shaft, "lamp", "lamp", (x, y + s * 0.06, 0.45), (0.035, 0.012, 0.5), 0.004)
    for s in (-1, 1):
        # Guides on the closed sides carry the platforms.
        for x in (-0.18, 0.18):
            box(shaft, "body", "metal", (x, s * 0.42, 0.45), (0.05, 0.06, 0.9), 0.01)
        box(shaft, "body", "trim", (0, s * 0.43, 0.9), (0.78, 0.07, 0.09), 0.018)
    box(top, "body", "dark", (-d * 0.4, 0, -0.105), (0.19, 0.7, 0.12), 0.02)
    belt(top, high, 0, 1, 1, *((0.52, 1) if up else (0, 0.48)))
    if not up:
        roller(top, (-0.5, 0, -0.036))
    for x in (-0.42, 0.42):
        for y in (-0.42, 0.42):
            box(top, "body", "hull", (x, y, 0.22), (0.115, 0.115, 0.46), 0.024)
    for s in (-1, 1):
        box(top, "body", "hull", (0, s * 0.42, 0.51), (0.99, 0.15, 0.13), 0.034)
        box(top, "body", "hull", (s * 0.42, 0, 0.51), (0.15, 0.99, 0.13), 0.034)
        box(top, "body", "accent", (0, s * 0.42, 0.575), (0.56, 0.08, 0.025), 0.01)
        box(top, "lamp", "lamp", (s * 0.42, 0, 0.58), (0.05, 0.3, 0.02), 0.007)
box("lift.plate", "body", "metal", (0, 0, -0.025), (0.56, 0.6, 0.045), 0.014)
for s in (-1, 1):
    box("lift.plate", "body", "accent", (0, s * 0.31, -0.02), (0.44, 0.06, 0.06), 0.014)

# One level of post, to stand raised pieces on the deck.
box("post", "body", "metal", (0, 0, 0.45), (0.062, 0.062, 0.9), 0.01)
box("post", "body", "trim", (0, 0, 0.45), (0.085, 0.085, 0.08), 0.014)

# --- stock bin, 2 x 2 m with the deck at z = 0 ------------------------------------------------
B = "store"
box(B, "body", "dark", (0, 0, 0.1), (1.96, 1.96, 0.2), 0.05)
box(B, "body", "hull", (0, 0, 0.36), (1.4, 1.9, 0.36), 0.05)
box(B, "body", "hull", (0, 0, 1.2), (1.5, 1.9, 0.46), 0.08)
box(B, "body", "trim", (0, 0, 0.78), (1.24, 1.84, 0.6), 0.04)
box(B, "body", "trim", (0, 0, 1.43), (1.2, 1.55, 0.09), 0.035)
box(B, "body", "accent", (0, -0.955, 1.2), (1.1, 0.03, 0.16), 0.012)
box(B, "body", "accent", (0, 0.955, 1.2), (1.1, 0.03, 0.16), 0.012)
for s in (-1, 1):
    # End walls, open in front of both lanes.
    for y in (-0.93, 0, 0.93):
        w = 0.12 if y else 0.34
        box(B, "body", "hull", (s * 0.83, y, 0.8), (0.28, w, 1.2), 0.034)
    box(B, "body", "hull", (s * 0.83, 0, 1.24), (0.3, 1.96, 0.36), 0.05)
    box(B, "body", "dark", (s * 0.84, 0, 0.32), (0.26, 1.8, 0.4), 0.03)
    for y in (-0.5, 0.5):
        box(B, "body", "accent", (s * 0.985, y, 1.23), (0.02, 0.5, 0.1), 0.008)
        box(B, "body", "metal", (s * 0.8, y, 0.53), (0.36, 0.6, 0.05), 0.014)
        for i in range(5):
            box(B, "body", "rubber", (s * 0.72, y - 0.24 + 0.12 * i, 0.93), (0.02, 0.106, 0.26), 0.005)
        # Arrow on the lid, one for each lane.
        arrow = [(0.12, 0), (-0.04, 0.12), (-0.04, 0.045), (-0.14, 0.045), (-0.14, -0.045), (-0.04, -0.045), (-0.04, -0.12)]
        prism(B, "body", "accent", [(s * 0.83 + x, y + v) for x, v in arrow], 1.415, 1.432, 0.004)
box(B, "body", "dark", (0, 0, 1.48), (0.86, 1.0, 0.03), 0.012)
# Level gauge, filled along +X from x = -0.36.
box(B, "gauge", "lamp", (0, 0, 1.5), (0.72, 0.3, 0.024), 0.008)
for x in (-0.36, 0.36):
    for y in (-0.36, 0.36):
        box(B, "lamp", "lamp", (x, y, 1.498), (0.1, 0.1, 0.02), 0.008)

# --- liquid tank, origin on the deck below its middle, machine one metre behind ---------------
T = "tank"
box(T, "body", "dark", (0, 0, 0.07), (0.74, 0.74, 0.14), 0.04)
for sx in (-1, 1):
    for sy in (-1, 1):
        box(T, "body", "trim", (sx * 0.29, sy * 0.29, 0.22), (0.1, 0.1, 0.3), 0.02)
cyl(T, "body", "hull", (0, 0, 0.82), 0.32, 1.2, n=28, bevel=0.07)
cyl(T, "body", "trim", (0, 0, 0.5), 0.335, 0.09, n=28, bevel=0.02)
cyl(T, "body", "accent", (0, 0, 1.18), 0.33, 0.06, n=28, bevel=0.012)
cyl(T, "body", "trim", (0, 0, 1.45), 0.27, 0.1, n=28, bevel=0.03)
box(T, "body", "dark", (0, 0, 1.51), (0.4, 0.2, 0.03), 0.01)
box(T, "gauge", "lamp", (0, 0, 1.527), (0.34, 0.11, 0.022), 0.006)
for y in (-0.18, 0.18):
    box(T, "lamp", "lamp", (0, y, 1.505), (0.07, 0.05, 0.022), 0.008)
# The pipe runs straight into the fluid port of the machine.
cyl(T, "body", "metal", (-0.62, 0, 0.41), 0.062, 0.76, axis="X", n=14, bevel=0)
cyl(T, "body", "dark", (-0.96, 0, 0.41), 0.105, 0.07, axis="X", n=16, bevel=0.012)
cyl(T, "body", "accent", (-0.52, 0, 0.41), 0.1, 0.1, axis="X", n=16, bevel=0.016)
cyl(T, "body", "metal", (-0.52, 0, 0.53), 0.024, 0.14, n=8, bevel=0)
cyl(T, "body", "accent", (-0.52, 0, 0.61), 0.085, 0.026, n=16, bevel=0.008)

# --- join and export -----------------------------------------------------------------------------
total = {}
for key, meshes in PARTS.items():
    slot = key.rsplit(":", 1)[1]
    objects = []
    for mesh in meshes:
        o = bpy.data.objects.new(key, mesh)
        bpy.context.collection.objects.link(o)
        objects.append(o)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    if len(objects) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = key
    o.data.name = key
    o.data.materials.clear()
    o.data.materials.append(MATS[slot])
    for p in o.data.polygons:
        p.material_index = 0
        p.use_smooth = True
    # Large faces keep flat shading, bevels blend: the soft moulded edge.
    mod = o.modifiers.new("Normals", "WEIGHTED_NORMAL")
    mod.keep_sharp = True
    mod.weight = 100
    look = key.split(":", 1)[0]
    o.data.calc_loop_triangles()
    total[look] = total.get(look, 0) + len(o.data.loop_triangles)
print("TRIANGLES", total)
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(
    filepath=str(OUT / "pieces.glb"),
    export_format="GLB",
    export_apply=True,
    export_animations=False,
    use_selection=True,
)
