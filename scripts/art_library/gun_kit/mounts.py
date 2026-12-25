"""The frames that guns stand on: whole tiles, a fixed plate or a turning ring. Origin: middle of the tiles, on the roof."""

from math import cos, pi, sin

from shapes import GRAPHITE, STEEL, octo, piece

TILES = dict(sm=1, md=2, lg=3, xl=4, xxl=6)
HEIGHT = dict(fixed=0.25, turret=0.375)
MOUNTS = [("fixed", s) for s in ("sm", "md", "lg", "xl", "xxl")] + [("turret", s) for s in ("md", "lg", "xl", "xxl")]


def build(kind, size):
    tiles, h = TILES[size], HEIGHT[kind]
    half, big, turret = tiles / 2, tiles > 2, kind == "turret"
    p = piece(f"mount.{kind}.{size}")
    octo(p, "secondary", half - 0.05, 0, h * 0.72, 0.36, 0.05)
    # Four pale shoes that end with the tiles, a power lamp in each, steel lugs between them.
    w, deep = half * 0.54, 0.15 * half + 0.08
    for k in range(4):
        if p.lod and tiles == 1:
            continue
        with p.at(turn=k * pi / 2):
            p.prism("primary", [(-w, half - deep), (w, half - deep), (w * 0.86, half - 0.02), (-w * 0.86, half - 0.02)], 0.03, h - 0.03, "z",
                    0.035 if tiles > 1 else 0, 1, 0.95)
            a, y, z = 0.15 * half + 0.05, half - 0.005, h * 0.36
            p.face("emit_a", [(a, y, z), (-a, y, z), (-a, y, z + 0.09), (a, y, z + 0.09)])
            if k == 0:  # the way the gun looks at rest
                a = w * 0.5
                for s in (-1, 1):
                    p.flat("accent", [(s * a - 0.05, half - deep + 0.06), (s * a + 0.05, half - deep + 0.06), (s * a + 0.05, half - 0.09), (s * a - 0.05, half - 0.09)],
                           0, 0, h - 0.024, "top")
        if big and not p.lod:
            with p.at(turn=k * pi / 2 + pi / 4):
                d = half * 1.13
                p.box("metal", (-0.13, 0.13), (d - 0.34, d), (0.02, h * 0.86), 0, shade=GRAPHITE * 1.3)
    foot = 0.4 * tiles
    sides = {1: 8, 2: 12, 3: 24, 4: 28, 6: 36}[tiles]
    if turret:
        p.lathe("metal", [(foot, h * 0.6), (foot, h - 0.03), (foot - 0.04, h), (foot * 0.6, h), (0, h - 0.02)], (0, 0), sides, shade=STEEL)
        teeth = {2: 0, 3: 8, 4: 12, 6: 20}[tiles]
        for i in range(teeth):  # of the turning gear
            a = 2 * pi * (i + 0.5) / teeth
            with p.at(foot * cos(a), foot * sin(a), 0, turn=a):
                p.box("dark", (-0.05, 0.012), (-0.07, 0.07), (h * 0.66, h - 0.05), 0)
    else:
        p.lathe("metal", [(foot + 0.05, h * 0.6), (foot + 0.05, h - 0.02), (foot + 0.03, h), (0, h)], (0, 0), sides, shade=GRAPHITE * 1.3)
    return p


def sockets(kind, size):
    """What a gun stands on, and the four lines from below, in a row across the mount."""
    gap = 0.12 * TILES[size]
    row = {f"socket.{name}": (gap * (i - 1.5), 0, 0) for i, name in enumerate(("power", "data", "coolant", "ammo"))}
    return {"socket.gun": (0, 0, HEIGHT[kind]), **row}
