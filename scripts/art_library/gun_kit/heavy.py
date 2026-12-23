"""Plasma, flak, railgun and mining laser for ships (#761), approved by the owner on 2026-12-24. Drawn in metres at LG; MD and SM are 2/3 and 1/3 of it.

Outlines from above: plasma a round glowing chamber with a short claw; flak fat barrels far apart behind open shell trays;
railgun a long fork; mining laser a hammer head of lenses. The count of coils, barrels, yokes or lenses tells the size."""
from math import cos, pi, sin
from light import repaint
from shapes import GRAPHITE, STEEL, along, bolts, octo, ring, side


UP = {"plasma-turret": {2: 0.12}, "railgun": {2: 0.12}, "flak-cannon": {1: 0.47, 2: 0.18}, "mining-laser": {1: 0.46, 2: 0.12}}  # metres higher, so that nothing leaves the tiles below 1.0 m


def hashes(p, x, s, y, z, n, h=0.34):
    """Flat hashes in the strong colour on a side plate."""
    X = (x + 0.006) * s
    for i in range(0 if p.lod else n):
        a = y + i * 0.26
        q = [(X, a, z), (X, a + 0.14, z), (X, a + 0.34, z + h), (X, a + 0.20, z + h)]
        p.face("accent", q if s > 0 else q[::-1])


def lines(p, slot, x, y, z, n, gap, w):
    """Dark grooves across a lid."""
    for i in range(0 if p.lod else n):
        p.box(slot, x, (y + i * gap, y + i * gap + w), (z - 0.01, z + 0.018), 0, skip="d")


def stand(p, r, kind, n, z1, k=10):
    """The turning collar under every one of them, with pale plates."""
    z0 = 0.345 - 3 * UP[kind].get(n, 0.0) / n
    p.lathe("secondary", [(1.05, z0), (r, z0 + (z1 - z0) * 0.55), (r, z1)] if p.lod else [(1.16, z0), (1.16, z0 + 0.10), (r, z0 + (z1 - z0) * 0.55), (r, z1)], (0, 0), k, sharp=0.99)
    for i in range(0 if p.lod else 4):
        with p.at(turn=i * pi / 2 + pi / 4):
            p.prism("primary", [(r - 0.1, z0 + 0.12), (1.20, z0 + 0.12), (r + 0.12, z1 - 0.06), (r - 0.1, z1 - 0.06)], -0.26, 0.26, "x", 0)


# ------------------------------------------------- plasma: a round chamber that glows from above, and a claw
def plasma_body(n):
    def draw(p):
        stand(p, 0.92, "plasma-turret", n, 0.86)
        octo(p, "secondary", 1.12, 0.84, 1.10, bevel=0.05 if not p.lod else 0)
        k = 10 if p.lod else 14
        # The chamber: a pale bowl, the strong coil on its shoulder, a glowing ring, a pale lid.
        p.lathe("primary", [(0.70, 1.06), (1.06, 1.40), (1.06, 1.98)] if not p.lod else [(0.8, 1.06), (1.06, 1.98)], (0, -0.28), k)
        p.lathe("accent", [(1.06, 1.98), (1.14, 1.98), (1.14, 2.18), (1.00, 2.30), (0.86, 2.30)] if not p.lod else [(1.06, 1.98), (1.12, 2.0), (1.12, 2.18), (0.86, 2.30)], (0, -0.28), k)
        p.lathe("emit_c", [(0.86, 2.30), (0.80, 2.24), (0.46, 2.34)] if not p.lod else [(0.86, 2.30), (0.46, 2.34)], (0, -0.28), k)
        p.lathe("primary", [(0.46, 2.34), (0.46, 2.50), (0.36, 2.58), (0, 2.58)] if not p.lod else [(0.46, 2.34), (0.40, 2.56), (0, 2.56)], (0, -0.28), k)
        for i in range(3):  # three straps hold the lid
            with p.at(0, -0.28, 0, turn=i * 2 * pi / 3 + pi):
                p.prism("secondary", [(0.38, 2.36), (1.20, 2.12), (1.20, 2.30), (1.02, 2.42), (0.38, 2.60)], -0.09, 0.09, "x", 0)
        if not p.lod:
            p.lathe("accent", [(0.22, 2.575), (0.22, 2.60), (0, 2.60)], (0, -0.28), 8)
        for s in (-1, 1):  # shoulders that carry the barrel, with the armed lamp
            p.prism("primary", [(-0.70, 1.04), (0.92, 1.04), (1.16, 1.30), (1.16, 1.78), (0.86, 2.06), (-0.30, 2.06), (-0.70, 1.70)], *side(1.02, 1.42, s), "x", 0.08)
            p.box("accent", side(1.09, 1.35, s), (-0.24, 0.40), (2.05, 2.10), 0, skip="d")
            p.box("emit_b", side(1.12, 1.32, s), (0.50, 0.72), (2.05, 2.12), 0, skip="d")
            hashes(p, 1.42, s, -0.52, 1.26, 3)
            if n > 2 and not p.lod:
                bolts(p, [(1.22 * s, -0.27 + 0.0)], 2.06)
                p.box("secondary", side(1.41, 1.46, s), (0.33, 0.90), (1.36, 1.60), 0)
            if not p.lod:  # field lines run from the shoulder into the bowl
                p.tube("dark", [(1.22 * s, -0.60, 1.70), (1.22 * s, -1.02, 1.70), (0.70 * s, -1.20, 1.60)], 0.10, 6, caps=False)
        for i in range(0 if p.lod else 6):  # ribs divide the light
            with p.at(0, -0.28, 0, turn=(i + 0.5) * pi / 3):
                p.box("dark", (0.50, 0.86), (-0.022, 0.022), (2.30, 2.345), 0, skip="d")
        # Cooler at the back.
        p.box("secondary", (-0.62, 0.62), (-1.72, -1.10), (1.10, 1.90), 0.06 if not p.lod else 0)
        p.box("accent", (-0.52, 0.52), (-1.62, -1.34), (1.89, 1.95), 0, skip="d")
        for i in range(0 if p.lod else 5):
            x = -0.46 + i * 0.23
            p.box("metal", (x - 0.05, x + 0.05), (-1.80, -1.70), (1.20, 1.78), 0, skip="b", shade=STEEL)
    return draw


def plasma_barrel(n):
    tip = 3.9 if n > 2 else 3.6

    def draw(p):
        k = 8 if p.lod else 10
        with along(p):
            p.lathe("secondary", [(0.62, 0.62), (0.62, 1.10), (0.42, 1.34), (0.42, tip - 0.9)] if not p.lod else [(0.62, 0.62), (0.42, 1.34), (0.42, tip - 0.9)], (0, 0), k)
            for i in range(n):  # one coil for each step in size
                a = 1.42 + i * 0.46
                ring(p, "accent", 0.60, a, a + 0.24, k, 0.05)
                if not p.lod:
                    p.lathe("emit_c", [(0.43, a + 0.24), (0.46, a + 0.28), (0.46, a + 0.40), (0.43, a + 0.44)], (0, 0), k)
            ring(p, "primary", 0.66, tip - 1.12, tip - 0.72, k, 0.06, hole=0.0)
            p.lathe("emit_c", [(0.34, tip - 0.72), (0.30, tip - 0.40), (0, tip - 0.34)], (0, 0), 8)
        for i in range(4):  # the claw
            with p.at(roll=pi / 4 + i * pi / 2):
                p.prism("primary", [(tip - 0.86, 0.44), (tip - 0.40, 0.52), (tip, 0.30), (tip, 0.42), (tip - 0.34, 0.80), (tip - 0.86, 0.72)], -0.15, 0.15, "x", 0)
                if not p.lod:
                    p.box("accent", (-0.10, 0.10), (tip - 0.80, tip - 0.42), (0.74, 0.80), 0, skip="d")
    return draw


# ------------------------------------------------- flak: fat short barrels far apart, shells stand open in their trays
FLAK = {1: (0.0,), 2: (-0.80, 0.80), 3: (-0.95, 0.0, 0.95)}
FLAK_R = {1: 0.42, 2: 0.36, 3: 0.27}


def flak_body(n):
    def draw(p):
        far = p.lod
        stand(p, 0.95, "flak-cannon", n, 0.90)
        p.prism("secondary", [(-1.60, 0.88), (0.80, 0.88), (1.15, 1.10), (1.15, 1.32), (-1.75, 1.32), (-1.75, 1.05)], -1.18, 1.18, "x", 0.05 if not far else 0)
        for s in (-1, 1):  # armour at the sides, tops in the strong colour
            p.prism("primary", [(-1.55, 1.00), (0.80, 1.00), (1.35, 1.30), (1.35, 1.62), (0.95, 2.02), (-1.25, 2.02), (-1.75, 1.66), (-1.75, 1.20)], *side(1.16, 1.46, s), "x", 0.07)
            p.box("accent", side(1.20, 1.42, s), (-1.20, 0.60), (2.01, 2.07), 0, skip="d")
            p.box("emit_b", side(1.21, 1.41, s), (0.68, 0.88), (2.01, 2.08), 0, skip="d")
            hashes(p, 1.46, s, -1.30, 1.36, 3)
            if n > 1 and not far:
                p.box("secondary", side(1.45, 1.49 if n < 3 else 1.495, s), (0.10, 0.80), (1.36, 1.66), 0)
                for y in (-1.0, -0.4, 0.2):  # frames hold the tray
                    p.box("metal", side(1.10, 1.17, s), (y - 0.05, y + 0.05), (1.44, 1.80), 0, shade=STEEL)
        # The tray: shells in clips, one clip for each barrel.
        p.box("dark", (-1.14, 1.14), (-1.60, 0.0), (1.30, 1.44), 0, skip="d")
        for c in FLAK[n]:
            for i in range(3 if n < 3 else 3):
                y = -1.30 + i * 0.48
                q = 0.20 if n > 1 else 0.24
                for x in (c * 0.86 - q * 1.04, c * 0.86 + q * 1.04) if n < 3 else (c * 0.80,):
                    if far:
                        p.box("accent", (x - q * 0.8, x + q * 0.8), (y - q * 0.8, y + q * 0.8), (1.44, 1.86), 0, skip="d")
                        continue
                    p.lathe("metal", [(q, 1.44), (q, 1.72)], (x, y), 8, shade=STEEL)
                    p.lathe("accent", [(q, 1.72), (q * 0.62, 1.92), (0, 1.98)], (x, y), 8)
        if n > 1 and not far:  # the loader rides on a rail before the shells
            p.box("metal", (-1.14, 1.14), (-0.02, 0.06), (1.44, 1.70), 0, shade=STEEL)
            for c in FLAK[n]:
                p.box("trim", (c * 0.85 - 0.2, c * 0.85 + 0.2), (-0.08, 0.12), (1.62, 1.84), 0.03)
        p.box("primary", (-1.17, 1.17), (-1.80, -1.58), (1.20, 1.92), 0.05 if not far else 0)
        p.box("emit_a", (-0.40, 0.40), (-1.74, -1.64), (1.91, 1.95), 0, skip="d")
    return draw


def flak_barrel(n):
    r = FLAK_R[n]
    tip = {1: 3.1, 2: 3.1, 3: 3.2}[n]

    def draw(p):
        far = p.lod
        k = 8
        w = FLAK[n][-1] + r + 0.06 if n < 3 else 1.13
        p.box("secondary", (-min(w, 1.13), min(w, 1.13)), (-0.05, 0.50), (-0.26, 0.26), 0.05 if not far else 0)
        for x in FLAK[n]:
            with along(p, x):
                ring(p, "primary", r * 1.12, 0.46, 1.05, k, 0.05)
                p.lathe("metal", [(r * 0.78, 1.0), (r * 0.78, tip - 0.8)], (0, 0), k, shade=GRAPHITE * 1.7)
                if not far:
                    ring(p, "dark", r * 0.92, 1.40, 1.56, k, 0)
                # The pepper pot: wide, in the strong colour, dark slots all round.
                ring(p, "accent", r * 1.36, tip - 0.92, tip - 0.62, k, 0.0)
                if not far:
                    p.lathe("dark", [(r * 1.16, tip - 0.62), (r * 1.16, tip - 0.46)], (0, 0), k)
                ring(p, "metal", r * 1.36, tip - 0.62 if far else tip - 0.46, tip, k, 0, STEEL, 0.0 if far else r * 0.8)
                if not far:
                    p.lathe("dark", [(r * 0.8, tip), (r * 0.74, tip - 0.3), (0, tip - 0.3)], (0, 0), k, start=pi / k)
    return draw


# ------------------------------------------------- railgun: a long fork with the light between its rails
def rail_body(n):
    def draw(p):
        far = p.lod
        stand(p, 0.92, "railgun", n, 0.86)
        octo(p, "secondary", 1.10, 0.84, 1.14, bevel=0.05 if not far else 0)
        for s in (-1, 1):
            p.prism("primary", [(-1.20, 1.08), (0.80, 1.08), (1.12, 1.36), (1.12, 1.80), (0.66, 2.22), (-0.90, 2.22), (-1.20, 1.95)], *side(0.70, 1.06, s), "x", 0.08)
            p.box("accent", side(0.75, 1.01, s), (-0.84, 0.30), (2.21, 2.27), 0, skip="d")
            p.box("emit_b", side(0.77, 0.99, s), (0.38, 0.58), (2.21, 2.28), 0, skip="d")
            hashes(p, 1.06, s, 0.30, 1.40, 2)
            for i in range(3):  # capacitors stand outside
                y = -0.86 + i * 0.52
                if far:
                    p.box("metal", side(1.04, 1.42, s), (y - 0.18, y + 0.18), (1.20, 1.90), 0, shade=STEEL)
                    continue
                p.lathe("metal", [(0.20, 1.20), (0.20, 1.72)], (1.24 * s, y), 8, shade=STEEL)
                p.lathe("accent", [(0.20, 1.72), (0.20, 1.84), (0.12, 1.92), (0, 1.92)], (1.24 * s, y), 8)
            if not far:
                p.box("secondary", side(1.02, 1.45, s), (-1.12, 0.42), (1.10, 1.24), 0)
    return draw


def rail_barrel(n):
    tip = 5.75

    def draw(p):
        far = p.lod
        p.box("secondary", (-0.62, 0.62), (-1.66, 0.70), (-0.42, 0.42), 0.07 if not far else 0)
        p.box("accent", (-0.44, 0.44), (-1.58, -0.70), (0.40, 0.56), 0.05 if not far else 0)
        p.box("emit_a", (-0.10, 0.10), (-1.44, -0.84), (0.555, 0.585), 0, skip="d")
        lines(p, "dark", (-0.40, 0.40), -0.52, 0.42, 5, 0.17, 0.09)
        for s in () if far else (-1, 1):  # heavy leads into the rails
            p.tube("dark", [(0.36 * s, 0.30, 0.40), (0.36 * s, 0.62, 0.56), (0.36 * s, 0.98, 0.32)], 0.10, 6, caps=False)
            for i in range(3):
                p.box("dark", side(0.515, 0.535, s), (1.76 + i * 1.12, 2.22 + i * 1.12), (-0.12, 0.14), 0)
        for i in range(0 if far else 4):
            p.box("dark", (-0.52, 0.52), (-1.70, -1.64), (-0.34 + i * 0.18, -0.25 + i * 0.18), 0, skip="b")
        for s in (-1, 1):  # the rails
            p.prism("primary", [(0.60, -0.30), (tip - 0.5, -0.30), (tip, -0.12), (tip, 0.12), (tip - 0.5, 0.34), (0.60, 0.34)], *side(0.20, 0.52, s), "x", 0.05 if not far else 0)
            p.box("metal", side(0.12, 0.21, s), (0.68, tip - 0.10), (-0.13, 0.13), 0, shade=STEEL)
            p.box("accent", side(0.24, 0.48, s), (tip - 1.30, tip - 0.56), (0.33, 0.37), 0, skip="d")
        p.box("emit_a", (-0.13, 0.13), (0.68, tip - 0.7), (-0.05, 0.02), 0)
        for i in range(n):  # one yoke for each step in size
            y = 1.30 + i * 1.12
            p.prism("accent" if not far else "accent", [(-0.66, -0.26), (-0.50, -0.44), (0.50, -0.44), (0.66, -0.26), (0.66, 0.30), (0.50, 0.48), (-0.50, 0.48), (-0.66, 0.30)], y, y + 0.34, "y", 0.05 if not far else 0)
            if not far:
                p.box("dark", (-0.40, 0.40), (y + 0.10, y + 0.24), (0.475, 0.49), 0, skip="d")
    return draw


# ------------------------------------------------- mining laser: a work tool, a hammer head of lenses on a short arm
def mining_body(n):
    def draw(p):
        far = p.lod
        stand(p, 0.92, "mining-laser", n, 0.86)
        p.box("secondary", (-0.94, 0.94), (-1.40, 0.96), (0.84, 1.24), 0.06 if not far else 0)
        p.prism("primary", [(-1.40, 1.20), (0.10, 1.20), (0.10, 1.96), (-0.20, 2.16), (-1.16, 2.16), (-1.40, 1.92)], -0.84, 0.84, "x", 0.08)
        repaint(p, "primary", "accent", y=(-1.45, 0.05), z=(1.98, 2.3))
        p.box("accent", (-0.70, 0.70), (-1.14, -0.22), (2.15, 2.22), 0, skip="d")
        p.box("emit_a", (-0.40, 0.40), (-0.50, -0.38), (2.21, 2.25), 0, skip="d")
        for i in range(0 if far else 3):
            p.box("dark", (-0.44, 0.44), (-1.02 + i * 0.16, -0.94 + i * 0.16), (2.215, 2.235), 0, skip="d")
        for s in (-1, 1):
            p.prism("secondary", [(-0.40, 1.20), (0.60, 1.20), (0.80, 1.50), (0.80, 1.84), (0.55, 2.02), (0.0, 2.02), (-0.40, 1.80)], *side(0.86, 1.12, s), "x", 0.05 if not far else 0)
            hashes(p, 0.84, s, -1.25, 1.60, 2, 0.30)
            if n > 1 and not far:
                with p.at(0.99 * s, 0.10, 1.66, roll=s * pi / 2):  # the hinge
                    p.lathe("metal", [(0.26, 0.12), (0.26, 0.17), (0.20, 0.20), (0, 0.20)], (0, 0), 8, shade=STEEL)
            # coolant bottles
            with p.at(1.14 * s, -1.30, 1.50, tilt=-pi / 2):
                p.lathe("accent", [(0, 0), (0.18, 0), (0.24, 0.08), (0.24, 0.72), (0.18, 0.80), (0, 0.80)] if not far else [(0, 0), (0.24, 0), (0.24, 0.80), (0, 0.80)], (0, 0), 8)
    return draw


def mining_barrel(n):
    xs = {1: (0.0,), 2: (-0.52, 0.52), 3: (-0.86, 0.0, 0.86)}[n]
    r = {1: 0.62, 2: 0.50, 3: 0.42}[n]
    w = {1: 1.02, 2: 1.28, 3: 1.44}[n]

    def draw(p):
        far = p.lod
        p.box("secondary", (-0.50, 0.50), (-0.20, 1.40), (-0.30, 0.30), 0.06 if not far else 0)
        p.box("primary", (-0.36, 0.36), (0.20, 1.10), (0.29, 0.38), 0, skip="d")
        lines(p, "dark", (-0.26, 0.26), 0.30, 0.38, 4, 0.2, 0.1)
        h = r + 0.08
        p.prism("trim", [(-w, -h * 0.55), (-w + 0.2, -h), (w - 0.2, -h), (w, -h * 0.55), (w, h * 0.55), (w - 0.2, h), (-w + 0.2, h), (-w, h * 0.55)], 1.08, 1.92, "y", 0.07)  # the work head: `trim`, so that a faction can give it a colour of its own
        if not far:
            for s in () if n < 2 else (-1, 1):
                p.tube("dark", [(0.78 * s, -0.55, 0.05), (0.98 * s, 0.10, 0.36), (0.80 * s, 0.90, 0.30), (0.52 * s, 1.40, 0.10)], 0.09, 6, caps=False)
        p.box("emit_b", (-w * 0.80, w * 0.80), (1.60, 1.78), (h - 0.01, h + 0.03), 0, skip="d")  # the work light
        for x in xs:
            with along(p, x):
                k = 8 if far else 10
                if not far:
                    ring(p, "primary", r * 1.08, 1.90, 2.02, k, 0)
                ring(p, "metal", r, 1.80, 2.16, k, 0.04, STEEL, 0.0 if far else r * 0.74)
                if far:
                    p.lathe("emit_a", [(r * 0.74, 2.17), (0, 2.17)], (0, 0), k, start=pi / k)
                else:
                    p.lathe("emit_a", [(r * 0.74, 2.16), (r * 0.66, 2.02), (0, 2.10)], (0, 0), k, start=pi / k)
            for i in range(3):  # prongs hold the focus
                with p.at(x, 0, 0, roll=i * 2 * pi / 3):
                    p.prism("secondary", [(1.90, r * 0.92), (2.30, r * 0.92), (2.72, r * 0.40), (2.72, r * 0.62), (2.40, r * 1.20), (1.90, r * 1.20)], -0.07, 0.07, "x", 0)
    return draw


def raised(kind, n):
    return dict(scale=n / 3, drop=-UP[kind].get(n, 0.0), foot=0.4 * n, top=0.12 * n)


def table():
    out = {}
    for size, n in {"sm": 1, "md": 2, "lg": 3}.items():
        def one(kind, body, barrel, pivot, muzzles):
            out[f"{kind}.{size}"] = dict(raised(kind, n), pivot=pivot, muzzles=muzzles, parts=[("yaw", None, body(n)), ("pitch", "yaw", None), ("barrel", "pitch", barrel(n))])
        if n > 1:
            one("plasma-turret", plasma_body, plasma_barrel, (0, 0, 1.62), [(0, 3.9 if n > 2 else 3.6)])
            one("railgun", rail_body, rail_barrel, (0, 0, 1.72), [(0, 5.75)])
        one("flak-cannon", flak_body, flak_barrel, (0, 0.55, 1.74), [(x, {1: 3.1, 2: 3.1, 3: 3.2}[n]) for x in FLAK[n]])
        one("mining-laser", mining_body, mining_barrel, (0, 0.1, 1.66), [(0, 2.72)])
    return out
