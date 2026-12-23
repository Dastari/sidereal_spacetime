"""The guns: foot, body and barrels as parts that move. The look the owner approved on 2026-12-23.

The outlines are drawn in the size of that sheet and scaled to the tiles by `SCALE`; a gun's own frame has
its origin on the turning axis at the underside of the foot (wiki: Ships/Gun Mount Standard)."""

from math import cos, pi, sin

from shapes import GRAPHITE, STEEL, along, bolts, lamp, octo, piece, ring, side, slashes

def laser_body(p):
    octo(p, "secondary", 1.95, 0.92, 1.24, bevel=0.08)
    p.box("secondary", (-0.86, 0.86), (-1.92, -0.75), (1.2, 2.85), 0.12)
    # Cheeks: a pale shell over a dark frame on both sides of the lance.
    for s in (-1, 1):
        p.prism("secondary", [(-1.72, 1.18), (1.45, 1.18), (1.92, 1.70), (2.12, 1.90), (2.12, 2.36), (1.22, 3.30), (-1.32, 3.30), (-2.35, 2.60), (-2.35, 2.05), (-1.94, 1.68)], *side(0.92, 1.22, s), "x", 0.05)
        p.prism("primary", [(-1.50, 1.30), (1.30, 1.30), (1.84, 1.74), (1.92, 1.90), (1.92, 2.26), (1.08, 3.14), (-1.20, 3.14), (-2.12, 2.50), (-2.12, 2.02), (-1.76, 1.64)], *side(1.18, 1.72, s), "x", 0.11, 2)
        slashes(p, 1.72, s, -1.50, 1.62, 3)
        p.box("dark", side(1.70, 1.735, s), (0.30, 1.35), (1.62, 2.32), 0.0)
        for i in range(4):
            z = 1.68 + i * 0.16
            p.box("metal", side(1.72, 1.80, s), (0.34, 1.31), (z, z + 0.075), 0.012, shade=STEEL)
        with p.at(1.70 * s, 0.10, 2.62, roll=pi / 2 * s):
            p.lathe("metal", [(0.34, 0), (0.34, 0.08), (0.27, 0.13), (0, 0.13)], (0, 0), 12, shade=STEEL)
        with p.at(1.47 * s, 0, 3.16):
            lamp(p, "emit_b", 0, 0.55, 0.05, (0.16, 0.62, 0.10))
        p.box("metal", side(1.10, 1.62, s), (-1.05, -0.35), (3.12, 3.22), 0.03, shade=GRAPHITE * 1.5)
    # Cooler at the back.
    for i in range(0 if p.lod else 7):
        x = -0.66 + i * 0.22
        p.box("metal", (x - 0.045, x + 0.045), (-2.62, -2.05), (1.80, 2.74), 0.02, shade=STEEL * 1.1)
    p.box("primary", (-0.90, 0.90), (-2.66, -1.35), (2.72, 3.02), 0.09)
    p.box("secondary", (-0.94, 0.94), (-2.62, -2.0), (1.76, 1.90), 0.04)
    lamp(p, "emit_a", 0, -1.9, 3.03, (0.9, 0.14, 0.06))


def laser_barrel(p):
    # Breech.
    p.prism("primary", [(-0.74, -0.42), (-0.74, 0.42), (-0.46, 0.70), (0.46, 0.70), (0.74, 0.42), (0.74, -0.42), (0.46, -0.62), (-0.46, -0.62)], -1.30, 1.55, "y", 0.07)
    p.box("secondary", (-0.40, 0.40), (-0.95, 1.05), (0.66, 0.80), 0.04)
    p.box("emit_a", (-0.12, 0.12), (-0.75, 0.85), (0.79, 0.825), 0.0)
    with along(p):
        ring(p, "dark", 0.46, 1.5, 6.9, 8, 0.0)
        for a in (1.72, 3.10, 4.48):  # shells
            ring(p, "secondary", 0.64, a - 0.08, a + 1.08, 8, 0.05)
            ring(p, "primary", 0.76, a + 0.04, a + 0.92, 8, 0.09)
        for a in (2.92, 4.30, 5.68):  # the light between them
            ring(p, "emit_a", 0.50, a - 0.04, a + 0.10, 8, 0.0)
        ring(p, "secondary", 0.84, 5.92, 7.30, 8, 0.10)
        ring(p, "primary", 0.93, 6.08, 6.82, 8, 0.10)
        ring(p, "metal", 0.80, 7.22, 7.52, 8, 0.08, STEEL, 0.52)
        with p.at(turn=pi / 8):
            p.lathe("dark", [(0.52, 7.52), (0.44, 7.20)], (0, 0), 8)
            p.lathe("emit_a", [(0.46, 7.22), (0.30, 7.30), (0, 7.34)], (0, 0), 8)
    for s in (-1, 1):  # coolant pipes along both sides
        p.tube("metal", [(0.62 * s, 1.35, -0.42), (0.86 * s, 1.75, -0.46), (0.86 * s, 5.75, -0.46), (0.70 * s, 6.05, -0.40)], 0.085, 8, shade=STEEL)
        p.prism("accent", [(6.2, -0.24), (6.42, -0.24), (6.68, 0.24), (6.46, 0.24)], *side(0.90, 0.945, s), "x", 0)


def autocannon_body(p):
    octo(p, "secondary", 1.9, 0.92, 1.26, bevel=0.08)
    # The right half is one long wedge. On the left the drum sits behind a short one, inside the width of the body.
    for s, back, wide in ((1, -2.34, 1.93), (-1, -0.05, 1.93), (-1, -2.34, 1.26)):
        whole = back < -1
        p.prism("secondary", [(-1.72 if whole else back, 1.18), (1.35, 1.18), (1.92, 1.52), (1.92, 1.84), (-1.92 if whole else back, 1.84), (-1.92 if whole else back, 1.4)],
                *side(0.98, wide - 0.04, s), "x", 0.06)
        top = [(0.95, 2.98), (-1.55, 2.98), (-2.34, 2.42)] if whole else [(0.95, 2.98), (back, 2.98)]
        p.prism("primary", [(back, 1.80), (2.22, 1.80), (2.34, 2.02)] + top, *side(0.96, wide, s), "x", 0.10, 2 if wide > 1.5 else 1)
    for s in (-1, 1):  # dark sight slit and a lamp in the wedge
        with p.at(1.46 * s, 1.62, 2.52, tilt=-0.606):
            p.box("dark", (-0.30, 0.30), (-0.34, 0.34), (-0.03, 0.035), 0.0)
            p.box("emit_b", (-0.20, 0.20), (-0.10, 0.10), (0.02, 0.07), 0.015)
        bolts(p, [(1.14 * s, 0.75), (1.78 * s, 0.75), (1.14 * s, 0.16), (1.78 * s, 0.16)], 2.98)
    p.box("metal", (1.16, 1.76), (-1.30, -0.05), (2.96, 3.05), 0.03, shade=GRAPHITE * 1.5)
    for i in range(0 if p.lod else 5):
        y = -1.20 + i * 0.23
        p.box("dark", (1.22, 1.70), (y, y + 0.09), (3.045, 3.06), 0.0)
    slashes(p, 1.93, 1, -1.60, 1.98, 3, 0.66)
    slashes(p, 1.93, -1, 0.30, 1.98, 2, 0.66)
    p.box("secondary", (-1.0, 1.0), (-1.92, 0.10), (1.24, 2.70), 0.08)
    p.box("primary", (-0.92, 0.92), (-2.42, -0.25), (2.62, 2.90), 0.09)
    lamp(p, "emit_a", 0, -1.2, 2.93, (0.9, 0.14, 0.06))
    # The drum and its feed.
    with p.at(-1.22, -0.98, 2.08, roll=-pi / 2):
        p.lathe("secondary", [(0, 0), (0.82, 0), (0.82, 0.10), (0.76, 0.14)], (0, 0), 16)
        p.lathe("primary", [(0.76, 0.12), (0.76, 0.25)], (0, 0), 16)
        p.lathe("primary", [(0.76, 0.40), (0.76, 0.52), (0.66, 0.62), (0.36, 0.62)], (0, 0), 16)
        p.lathe("accent", [(0.76, 0.25), (0.76, 0.40)], (0, 0), 16)
        p.lathe("metal", [(0.36, 0.62), (0.36, 0.67), (0.28, 0.71), (0, 0.71)], (0, 0), 12, shade=STEEL)
    p.tube("dark", [(-1.56, -0.92, 2.76), (-1.56, -0.50, 2.86), (-1.56, 0.0, 2.62)], 0.17, 6)
    p.tube("metal", [(-1.56, -0.14, 2.70), (-1.56, 0.0, 2.63)], 0.23, 8, shade=STEEL)


def autocannon_barrel(p):
    p.prism("secondary", [(-0.92, -0.62), (0.92, -0.62), (0.92, 0.42), (0.70, 0.62), (-0.70, 0.62), (-0.92, 0.42)], -0.5, 1.45, "y", 0.07)
    p.prism("primary", [(-0.90, -0.40), (-0.72, -0.56), (0.72, -0.56), (0.90, -0.40), (0.90, 0.36), (0.66, 0.60), (-0.66, 0.60), (-0.90, 0.36)], 1.36, 1.86, "y", 0.09)
    for x in (-0.56, 0.0, 0.56):
        with along(p, x, 0, 0):
            ring(p, "metal", 0.255, 1.8, 3.55, 12, 0.03, GRAPHITE * 1.6)
            for a in () if p.lod else (2.15, 2.80):
                ring(p, "dark", 0.275, a, a + 0.12, 10, 0.0)
            ring(p, "metal", 0.185, 3.5, 5.75, 12, 0.02, STEEL)
            ring(p, "secondary", 0.265, 5.55, 6.35, 8, 0.05)
            ring(p, "metal", 0.285, 6.22, 6.42, 8, 0.03, STEEL, 0.14)
            p.lathe("dark", [(0.15, 6.42), (0.14, 6.0), (0, 6.0)], (0, 0), 10)
        for s in () if p.lod else (-1, 1):
            p.box("dark", tuple(sorted((x + 0.235 * s, x + 0.27 * s))), (5.72, 6.12), (-0.07, 0.07), 0.0)
    # A pale clamp holds the three together.
    p.prism("primary", [(-0.92, -0.20), (-0.76, -0.36), (0.76, -0.36), (0.92, -0.20), (0.92, 0.20), (0.76, 0.36), (-0.76, 0.36), (-0.92, 0.20)], 3.42, 3.86, "y", 0.07)
    p.box("accent", (-0.56, 0.56), (3.55, 3.73), (0.355, 0.372), 0.0)
    p.prism("secondary", [(-0.82, -0.14), (-0.70, -0.30), (0.70, -0.30), (0.82, -0.14), (0.82, 0.14), (0.70, 0.30), (-0.70, 0.30), (-0.82, 0.14)], 4.95, 5.15, "y", 0.04)


def defence_body(p):
    p.lathe("secondary", [(1.0, 0.66), (1.02, 0.80), (0.80, 1.30), (0.80, 1.62), (0.9, 1.70), (0.9, 1.80), (0.5, 1.80)], (0, 0), 12)
    for k in range(0 if p.lod else 4):
        with p.at(turn=k * pi / 2 + pi / 4):
            p.prism("primary", [(0.70, 0.78), (1.08, 0.78), (0.96, 1.20), (0.96, 1.56), (0.70, 1.56)], -0.30, 0.30, "x", 0.05)
    octo(p, "secondary", 0.86, 1.78, 2.0, bevel=0.05)
    for s in (-1, 1):
        p.prism("primary", [(-0.95, 1.95), (0.62, 1.95), (0.86, 2.20), (0.86, 2.70), (0.40, 3.22), (-0.62, 3.22), (-0.95, 2.90)], *side(0.46, 0.80, s), "x", 0.07, 2)
        with p.at(0.78 * s, -0.22, 2.56, roll=pi / 2 * s):  # magazines
            p.lathe("secondary", [(0.50, 0), (0.50, 0.07), (0.45, 0.07)], (0, 0), 12)
            p.lathe("primary", [(0.46, 0.05), (0.46, 0.18)], (0, 0), 12)
            p.lathe("primary", [(0.46, 0.30), (0.46, 0.46), (0.38, 0.55), (0.18, 0.55)], (0, 0), 12)
            p.lathe("accent", [(0.46, 0.18), (0.46, 0.30)], (0, 0), 12)
            p.lathe("metal", [(0.18, 0.55), (0.18, 0.60), (0, 0.60)], (0, 0), 8, shade=STEEL)
        lamp(p, "emit_b", 0.63 * s, 0.05, 3.23, (0.12, 0.42, 0.08))
        slashes(p, 0.80, s, 0.30, 2.34, 2, 0.34, 0.13, 0.22, 0.18)
    p.box("secondary", (-0.50, 0.50), (-1.05, -0.35), (1.98, 3.05), 0.07)
    # The eye: a leaning flat panel on a neck, and a lens under it.
    p.box("metal", (-0.12, 0.12), (-0.72, -0.48), (3.0, 3.52), 0.03, shade=STEEL)
    with p.at(0, -0.50, 3.78, tilt=-0.30):
        p.prism("secondary", [(-0.70, -0.30), (-0.52, -0.46), (0.52, -0.46), (0.70, -0.30), (0.70, 0.30), (0.52, 0.46), (-0.52, 0.46), (-0.70, 0.30)], -0.13, 0.05, "y", 0.04)
        p.prism("dark", [(-0.58, -0.25), (-0.44, -0.37), (0.44, -0.37), (0.58, -0.25), (0.58, 0.25), (0.44, 0.37), (-0.44, 0.37), (-0.58, 0.25)], 0.05, 0.075, "y", 0)
        for i in range(3):
            z = -0.20 + i * 0.20
            p.box("emit_a", (-0.40, 0.40), (0.07, 0.085), (z - 0.022, z + 0.022), 0)
        p.box("primary", (-0.56, 0.56), (-0.20, -0.11), (-0.30, 0.30), 0.04)


def defence_housing(p):
    p.box("secondary", (-0.42, 0.42), (-0.45, 0.70), (-0.36, 0.40), 0.07)
    with along(p):
        ring(p, "primary", 0.42, 0.62, 1.42, 8, 0.07)
        ring(p, "accent", 0.428, 1.16, 1.28, 8, 0.0)
        ring(p, "metal", 0.36, 1.38, 1.56, 12, 0.03, STEEL)


def defence_barrels(p):
    with along(p):
        if p.lod:
            return ring(p, "metal", 0.28, 1.5, 3.15, 6, 0, GRAPHITE * 1.8)
        for k in range(6):
            a = 2 * pi * k / 6
            p.lathe("metal", [(0.066, 1.5), (0.066, 3.15), (0, 3.15)], (0.21 * cos(a), 0.21 * sin(a)), 6, shade=GRAPHITE * 1.8)
        ring(p, "metal", 0.31, 2.18, 2.30, 10, 0.02, STEEL)
        ring(p, "secondary", 0.33, 2.86, 3.04, 10, 0.03)
        ring(p, "dark", 0.10, 1.5, 3.0, 6, 0.0)


def foot(p, r, top):
    """A steel drum that stands in the ring of the mount, closed below."""
    p.lathe("metal", [(0, 0), (r - 0.05, 0), (r, 0.05), (r, top), (0, top)], (0, 0), 16, shade=GRAPHITE * 1.5)
    if p.lod or top < 0.2:
        return
    for k in range(8):
        a = 2 * pi * (k + 0.5) / 8
        with p.at(r * cos(a), r * sin(a), 0, turn=a):
            p.box("metal", (-0.06, 0.012), (-0.10, 0.10), (0.07, top - 0.05), 0, shade=STEEL)


# Component: scale of the sheet, metres it sinks into its mount, radius of the foot and its height, where the barrels tilt,
# the muzzles from there (across, ahead), and the parts: node, the node it hangs on, shape.
GUNS = {
    "laser-cannon.lg": dict(scale=0.769, drop=0.375, foot=1.2, pivot=(0, 0.1, 2.4), muzzles=[(0, 7.52)],
                            parts=[("yaw", None, laser_body), ("pitch", "yaw", None), ("barrel", "pitch", laser_barrel)]),
    "autocannon.lg": dict(scale=0.769, drop=0.375, foot=1.2, pivot=(0, 0.2, 2.2), muzzles=[(-0.56, 6.42), (0, 6.42), (0.56, 6.42)],
                          parts=[("yaw", None, autocannon_body), ("pitch", "yaw", None), ("barrel", "pitch", autocannon_barrel)]),
    "point-defense.md": dict(scale=0.72, drop=0.475, foot=0.8, top=0.12, pivot=(0, 0.05, 2.56), muzzles=[(0, 3.15)],
                             parts=[("yaw", None, defence_body), ("pitch", "yaw", None), ("barrel", "pitch", defence_housing), ("spin", "barrel", defence_barrels)]),
}


def in_gun(gun, x, y, z):
    """A point of the sheet in the gun's own frame."""
    k = gun["scale"]
    return x * k, y * k, z * k - gun["drop"]


def build(name):
    """[(node, parent, place in the parent, Piece or None)] and the sockets in the rest pose."""
    gun, out = GUNS[name], []
    for node, parent, draw in gun["parts"]:
        p = None
        if draw:
            turns = node == "yaw"
            p = piece(f"{name}.{node}", gun["scale"], gun["drop"] if turns else 0)
            draw(p)
            if turns:
                low = piece(name)
                foot(low, gun["foot"], gun.get("top", 0.36))
                merge(p, low)
        out.append((node, parent, in_gun(gun, *gun["pivot"]) if node == "pitch" else (0, 0, 0), p))
    px, py, pz = gun["pivot"]
    points = {f"socket.muzzle{'' if not i else f'_{i + 1}'}": in_gun(gun, px + x, py + y, pz) for i, (x, y) in enumerate(gun["muzzles"])}
    return out, {**points, "socket.power": (0, 0, 0)}


def merge(p, other):
    n = len(p.verts)
    p.verts += other.verts
    p.faces += [[i + n for i in f] for f in other.faces]
    for key in ("normals", "slots", "shades", "parts", "paints"):
        getattr(p, key).extend(getattr(other, key))
