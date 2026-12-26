"""Blender sources for four modular fits of the first two rifles.

Run with the same read-only arsenal checkout as first_guns.py.
blender --background --factory-startup --python-exit-code 1 --python scripts/art_library/rifle_technology.py -- ARSENAL TEMP
python3 scripts/art_library/rifle_technology_pack.py TEMP
"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
out = str(Path(sys.argv[sys.argv.index("--") + 2]).resolve())
import first_guns as F
from cr import arsenal_weapons_mods as mods
from cr.arsenal_weapons_kit import P, S, M, D, G, A, EB

W, X = F.W, F.X

# The six interchangeable surfaces use the game's original material slots.
for name in ("mag", "cell", "sight", "bolt"):
    W.FOLD_ORG["part." + name] = {}


def stock(i, size):
    L = mods.STOCK[size]
    w = -L + 0.77
    mods._pad(i, L, -2.8, 1.65)
    if t == 2:
        i.Q([(w, -2.52), (0.27, -1.48), (0.27, 1.44), (w, 1.44)], 1.65, S)
        i.SQ(
            [(w + 0.37, -1.53), (-0.8, -0.91), (-0.8, 0.53), (w + 0.37, 0.53)],
            1.58,
            1.72,
            M,
            r=0,
            d=True,
        )
        i.B(1.72, -0.82, 0.11, -1.58, 1.51, P, r=0.11)
    elif t == 3:
        i.Q(
            [
                (w, 0.57),
                (-2.6, 0.57),
                (-0.68, -1.67),
                (0.27, -1.67),
                (0.27, 1.63),
                (w, 1.63),
            ],
            1.17,
            P,
        )
        i.Q([(w, -2.35), (0, -1.63), (0.2, -0.47), (w, -1.55)], 0.91, S)
        i.OX(0.59, 1.07, 1.31, -0.74, 0.46, A, r=0.08)
        i.OX(0.27, 1.24, 1.39, -0.74, 0.46, D, r=0, d=True)
    elif t == 4:
        i.Q([(w, -0.47), (-1.75, -0.47), (0.2, -1.21), (0.2, 1.49), (w, 1.49)], 0.73, P)
        i.Q([(w, -2.44), (0.17, -1.71), (0.17, -1.14), (w, -1.83)], 0.66, S, cut=0)
        i.SB(0.63, 0.84, w + 0.32, -0.48, 0.27, 0.73, D, r=0)
    else:
        for z in [-1.87, 1.04]:
            i.Q(
                [(w, z - 0.41), (0.23, z - 0.4), (0.23, z + 0.43), (w, z + 0.43)],
                0.94,
                P,
                cut=0,
                r=0.1,
            )
        i.O(0.48, w, 0.31, M, cz=-0.36, r=0)
        for j in range(4):
            a = w + 0.41 + j * 0.77
            i.Q(
                [(a, -1.17), (a + 0.42, -1.17), (a + 0.96, 0.46), (a + 0.53, 0.46)],
                0.83,
                A,
                cut=0,
                r=0,
                d=i.lod and j % 2 == 1,
            )
        i.B(1.15, -0.57, 0.24, -2.16, 1.5, S, r=0.1)


def plate(i, x, *args, **kw):
    laser = i.dmg == "laser"

    def f(poly, mat, dx=0.23, d=False):
        i.SQ(poly, x - 0.13, x + dx, mat, r=0.07, d=d)

    if t == 2:
        f(
            [
                (-3.92, 6.54),
                (-1.62, 6.54),
                (-0.69, 8.52),
                (8.43, 8.52),
                (9.4, 6.54),
                (12.29, 6.54),
                (12.29, 10.42),
                (-2.64, 10.42),
                (-3.92, 9.5),
            ],
            S,
        )
        f([(-3.36, 8.81), (7.61, 8.81), (7.61, 9.91), (-2.64, 9.91)], M, 0.36)
        for y in [-2.67, 6.86, 10.92]:
            i.OX(0.29, x + 0.26, x + 0.45, y, 9.36, P, r=0, d=True)
        i.SB(x - 0.11, x + 0.47, 9.37, 10.09, 7.09, 10.53, A, r=0.1)
        if laser:
            f(
                [
                    (-3.98, 5.19),
                    (-3.04, 4.14),
                    (9.19, 4.14),
                    (11.51, 5.39),
                    (10.77, 6.54),
                    (-3.98, 6.54),
                ],
                S,
            )
        else:
            f([(5.02, 6.13), (5.95, 3.91), (9.0, 3.91), (10.61, 6.13)], M)
    elif t == 3:
        f(
            [
                (-3.84, 6.48),
                (-1.65, 6.48),
                (0.41, 9.07),
                (4.96, 9.07),
                (5.91, 10.63),
                (-2.38, 10.63),
                (-3.84, 9.44),
            ],
            S,
        )
        for y in [-2.11, 10.24]:
            i.OX(0.97, x - 0.15, x + 0.34, y, 8.64, P, r=0.09)
            i.OX(0.53, x + 0.3, x + 0.44, y, 8.64, A, r=0)
            i.OX(0.21, x + 0.4, x + 0.51, y, 8.64, D, r=0, d=True)
        f([(3.77, 6.65), (5.28, 6.65), (8.25, 10.52), (6.61, 10.52)], P, 0.4)
        f([(4.15, 4.51), (8.86, 4.51), (11.58, 6.42), (4.92, 6.42)], S if laser else P)
        for n in range(3):
            p = 5.5 + 1.22 * n
            f(
                [(p, 4.91), (p + 0.56, 4.91), (p + 1.22, 6.05), (p + 0.65, 6.05)],
                M,
                0.39,
                True,
            )
        if laser:
            f(
                [(-3.98, 5.14), (-3.22, 4.32), (1.52, 4.32), (3.82, 6.7), (-3.98, 6.7)],
                A,
            )
    elif t == 4:
        f(
            [
                (-3.89, 5.89),
                (-1.22, 5.89),
                (0.98, 8.38),
                (8.37, 8.38),
                (10.52, 5.67),
                (12.28, 5.67),
                (12.28, 10.46),
                (-2.45, 10.46),
                (-3.89, 9.68),
            ],
            P,
        )
        f([(-2.69, 8.94), (8.8, 8.94), (9.52, 9.71), (-1.94, 9.71)], S, 0.36)
        if not laser:
            with i.part("bolt"):
                i.SQ(
                    [
                        (-0.23, 6.85),
                        (5.49, 6.85),
                        (6.18, 7.68),
                        (5.65, 8.15),
                        (0.61, 8.15),
                    ],
                    1.55,
                    2.36,
                    P,
                    r=0.09,
                )
                i.SB(2.24, 2.43, 2.42, 4.87, 7.19, 7.78, M, r=0)
        f([(6.3, 8.98), (7.91, 8.98), (8.6, 9.65), (6.88, 9.65)], A, 0.42)
        f(
            [
                (-3.27 if laser else 2.21, 4.84),
                (8.93, 4.84),
                (11.6, 6.29),
                (-2.24 if laser else 3.39, 6.29),
            ],
            P,
        )
        f([(6.38, 5.05), (8.98, 5.05), (10.46, 5.89), (7.26, 5.89)], S, 0.42)
    elif t == 5:
        # Expose the actual channel. The forward guide continues into the barrel.
        i.B(1.91, -3.45, 12.27, 9.9, 10.66, P, r=0.14)
        i.B(1.94, -3.4, 12.33, 6.08, 6.67, P, r=0.1)
        i.SB(1.42, 2.07, -2.6, 11.15, 9.11, 9.56, S if laser else M, r=0)
        i.SB(1.48, 2.14, -2.87, 1.26, 9.12, 9.6, A, r=0, d=True)
        i.B(1.93, 8.72, 12.23, 6.55, 9.99, D, r=0.06)
        i.B(1.81, -3.63, -2.23, 6.33, 10.17, S, r=0.1)
        for y in [-3.85, 8.61, 11.33]:
            f(
                [(y, 6.19), (y + 0.91, 6.19), (y + 1.7, 10.48), (y + 0.68, 10.48)],
                P,
                0.13,
            )
        if laser:
            i.B(2.26, -2.47, 12.62, 7.38, 8.11, EB, r=0)
            for j in range(5):
                p = -1.42 + 2.39 * j
                i.SQ(
                    [
                        (p, 6.7),
                        (p + 0.56, 6.7),
                        (p + 0.92, 8.44),
                        (p + 0.65, 9.04),
                        (p + 0.11, 9.04),
                        (p + 0.32, 8.47),
                    ],
                    2.01,
                    2.38,
                    A if j % 2 == 0 else P,
                    r=0,
                    d=j % 2 == 1,
                )
            f(
                [
                    (-3.91, 5.22),
                    (-2.95, 4.24),
                    (8.86, 4.24),
                    (11.66, 5.82),
                    (11.66, 6.38),
                    (-3.91, 6.38),
                ],
                S,
            )
            for j in range(4):
                p = -2.99 + j * 1.5
                f(
                    [(p, 4.57), (p + 0.67, 4.57), (p + 1.46, 5.93), (p + 0.79, 5.93)],
                    M,
                    0.35,
                    True,
                )
        else:
            with i.part("bolt"):
                i.Q(
                    [
                        (-0.46, 7.01),
                        (5.48, 7.01),
                        (6.43, 7.89),
                        (5.92, 8.81),
                        (0.29, 8.81),
                        (-0.46, 8.22),
                    ],
                    2.17,
                    P,
                    r=0.11,
                    cut=0,
                )
                i.B(1.35, 5.85, 8.97, 7.37, 8.31, M, r=0.13, d=True)
                i.SB(2.04, 2.41, 1.83, 4.67, 7.49, 8.29, D, r=0)
                for p in [2.15, 3.31]:
                    i.SB(2.29, 2.45, p, p + 0.62, 7.55, 8.21, A, r=0, d=True)
            f([(5.2, 5.93), (6.2, 4.09), (8.92, 4.09), (10.3, 5.93)], P)
            f([(6.28, 5.66), (6.84, 4.66), (8.63, 4.66), (9.26, 5.66)], A, 0.38)
        for y in [-2.83, 9.62]:
            i.OX(0.34, x + 0.07, x + 0.23, y, 9.55, M, r=0, d=True)


def barrel5(i, laser, L):
    i.O(0.56 if laser else 0.81, -0.34, L, EB if laser else M, r=0)
    i.owner = "cooler"
    for z in (-1, 1):
        profile = [
            (-0.35, z * 1.21),
            (8.87, z * 1.21),
            (9.48, z * 1.65),
            (1.36, z * 1.98),
            (-0.35, z * 1.98),
        ]
        if z == 1 and not i.lod:
            i.SQ(profile, 0.73, 1.32, P, r=0.04)
        else:
            i.Q(profile, 1.28, P, cut=0, r=0.12)
    if laser:
        i.SB(0.71, 1.16, -0.41, 9.82, -0.37, 0.37, EB, r=0)
        for j in range(4):
            a = 0.41 + j * 1.55
            i.O(1.23, a, a + 0.48, A, r=0, d=j == 1)
            i.O(1.07, a + 0.48, a + 0.67, P, r=0, d=True)
        for j in range(4):
            a = 6.42 + j * 1.02
            i.Q(
                [(a, -1.68), (a + 0.5, -1.68), (a + 0.86, 1.82), (a + 0.31, 1.82)],
                1.64,
                S if j % 2 == 0 else A,
                r=0.07,
                cut=0,
                d=i.lod and j % 2 == 1,
            )
    else:
        for j in range(7):
            y = 0.32 + j * 1.24
            i.O(1.35, y, y + 0.76, A, r=0, d=j % 2 == 1)
        i.SB(1.02, 1.46, 0.27, 9.03, 0.82, 1.28, S, r=0, d=True)
        for p in [0.01, 4.29, 8.07]:
            i.Q(
                [(p, -1.67), (p + 0.54, -1.67), (p + 1.32, 1.7), (p + 0.76, 1.7)],
                1.59,
                S,
                cut=0,
                r=0,
                d=p == 4.29,
            )
    i.O(1.33, 9.65, 10.73, S, r=0)
    i.O(1.12, 10.54, 10.91, P, r=0, d=True)
    return L


def magazine(i, iface):
    with i.part("mag"):
        mods._neck(i, iface, 7, D if t == 5 else S)
        i.B(
            1.57 if t == 2 else 1.33,
            -1.48,
            1.55,
            -7.7,
            -6.83,
            P if t == 5 else S,
            tag="support",
        )
        if t == 2:
            for a in [-6.38, -5.31, -4.24, -3.17]:
                i.B(1.48, -1.3, 1.3, a, a + 0.46, M, r=0, d=True, tag="support")
        if t == 3:
            i.SQ(
                [(-1.24, -6.84), (0.2, -6.84), (1.14, -4.71), (1.14, -1), (-1.24, -1)],
                1.02,
                1.27,
                P,
                r=0.09,
                tag="support",
            )
            for j in range(3):
                z = -2.6 - j * 1.27
                i.SB(1.18, 1.38, -0.81, 0.39, z - 0.61, z, S, r=0, tag="support")
            i.B(1.33, -1.42, 1.44, -6.74, -6.03, A, r=0.05, tag="support")
        if t == 4:
            i.B(1.19, -1.25, 1.27, -6.96, -0.66, P, r=0.19, tag="support")
            i.SQ(
                [(-0.73, -6.34), (-0.16, -5.89), (-0.16, -1.75), (-0.73, -1.75)],
                1.16,
                1.25,
                S,
                tag="support",
            )
        if t == 5:
            for y in [-1.41, 0.87]:
                i.B(1.24, y, y + 0.52, -7.02, -0.51, P, r=0.09, tag="support")
            for j in range(5):
                z = -2.24 - j * 0.97
                i.SQ(
                    [
                        (-0.9, z - 0.35),
                        (0.42, z - 0.35),
                        (0.87, z),
                        (0.42, z + 0.35),
                        (-0.9, z + 0.35),
                    ],
                    1.02,
                    1.24,
                    A,
                    r=0.05,
                    tag="support",
                    d=j % 2 == 1,
                )
    i.pivot("mag", (0, 0, -1))
    mods._drop(i, iface, "mag")


def cell(i, iface):
    with i.part("cell"):
        i.B(1, -1, 1, -0.4, 0.5, D)
        if t == 5:
            i.B(1.5, -2.98, 2.95, 0.22, 0.52, S, r=0.08)
            i.Q(
                [
                    (-2.63, 1.29),
                    (-1.27, 0.47),
                    (1.24, 0.47),
                    (2.63, 1.29),
                    (1.29, 2.19),
                    (-1.22, 2.19),
                ],
                0.97,
                EB,
                cut=0,
                r=0,
            )
            i.SQ(
                [(-2.32, 1.28), (-1.26, 0.58), (1.25, 0.58), (2.33, 1.28)],
                0.95,
                1.03,
                A,
                r=0,
                d=True,
            )
            i.SB(1.22, 1.26, -2.36, 2.38, 0.43, 2.18, G, r=0, d=True)
            for p in [-2.91, 2.17]:
                i.Q(
                    [
                        (p, 0.38),
                        (p + 0.78, 0.38),
                        (p + 1.03, 1.37),
                        (p + 0.71, 2.28),
                        (p, 2.28),
                        (p - 0.27, 1.37),
                    ],
                    1.51,
                    P,
                    r=0.11,
                    cut=0,
                )
            for p in [-2.11, 1.36]:
                i.SQ(
                    [(p, 0.5), (p + 0.4, 0.5), (p + 0.83, 2.15), (p + 0.45, 2.15)],
                    1.11,
                    1.39,
                    A,
                    r=0,
                )
            i.B(0.53, -2.42, 2.37, 2.06, 2.28, S, r=0.06)
        else:
            i.Q(
                [
                    (-3, 0.22),
                    (2.56, 0.22),
                    (3, 0.87),
                    (2.4, 1.95),
                    (-2.52, 1.95),
                    (-3, 1.58),
                ],
                1.08 if t == 4 else 1.43,
                P if t == 4 else S,
            )
            if t == 2:
                for p in [-2.22, 1.12]:
                    i.B(1.86, p, p + 0.94, 0.37, 2.19, M, r=0.1)
                i.SB(1.39, 1.54, -0.73, -0.2, 0.82, 1.38, EB, r=0)
            if t == 3:
                for p in [-2.66, -0.79, 1.07]:
                    i.OX(0.75, 1.29, 1.64, p + 0.67, 1.21, P, r=0.11)
                    i.OX(0.38, 1.51, 1.67, p + 0.67, 1.21, EB, r=0)
                    i.B(1.09, p, p + 1.16, 1.87, 2.24, A, r=0.09)
            if t == 4:
                i.SQ(
                    [(-2.56, 0.57), (1.75, 0.57), (2.42, 1.69), (-1.96, 1.69)],
                    1,
                    1.16,
                    S,
                )
                i.B(0.49, -2.05, 1.93, 1.83, 2.03, EB, r=0)
                i.SB(1.08, 1.19, -1.94, 1.43, 0.8, 1.44, EB, r=0)
    i.pivot("cell", (0, 0, 1))
    i.sock("core", (0, 0, 1.1), y=(0, 0, 1), z=(0, 1, 0), part="cell")
    i.swap("cell", (0, 0.4, 5))


def optic(i, size):
    laser = i.dmg == "laser"
    c = 1.6 if laser else 1.55

    def draw():
        i.B(0.87, -0.69, 2.62, -0.05, 0.53, D)
        if t == 2:
            if laser:
                i.Q(
                    [(-0.61, 0.42), (0.92, 0.42), (2.72, 2.69), (1.05, 2.69)],
                    1.09,
                    S,
                    cut=0.12,
                )
                i.SB(0.98, 1.18, 0.36, 1.32, 0.94, 1.72, M, r=0)
            else:
                i.O(1.09, -1.26, 3.56, S, cz=c, r=0.13)
                for p in [-1.23, 2.73]:
                    i.O(1.22, p, p + 0.71, M, cz=c, r=0)
                i.O(0.74, -1.4, -1.23, G, cz=c, r=0)
                i.O(0.75, 3.52, 3.76, G, cz=c, r=0)
        if t == 3:
            i.Q(
                [(-0.89, 0.29), (2.69, 0.29), (2.94, 2.11), (2.09, 2.63), (0.82, 2.63)],
                1.14,
                P,
                cut=0.17,
            )
            i.OX(0.73, 1.04, 1.26, 1.57, c, S, r=0)
            i.OX(0.38, 1.17, 1.31, 1.57, c, A, r=0, d=True)
            i.B(0.73, 2.81, 3.03, 1.01, 2.11, G, r=0)
        if t == 4:
            i.Q(
                [
                    (-0.92, 0.21),
                    (2.1, 0.21),
                    (3.46, 1.42),
                    (3.46, 2.41),
                    (0.49, 2.41),
                    (-0.92, 1.72),
                ],
                0.96,
                P,
                cut=0.16,
            )
            i.SQ(
                [(-0.4, 1.91), (2.84, 1.91), (2.05, 1.24), (0.25, 1.24)], 0.89, 1.02, S
            )
            i.B(0.78, 3.32, 3.55, 1.21, 2.19, G, r=0)
        if t == 5:
            a, b = (-0.79, 2.82) if laser else (-1.38, 3.86)
            i.O(0.78, a, b, D, cz=c, r=0)
            for p in [a, b - 0.89]:
                i.O(1.07, p, p + 0.85, P, cz=c, r=0)
            i.O(0.89, a + 1.06, a + 1.63, A, cz=c, r=0)
            i.O(0.71, b - 0.04, b + 0.19, G, cz=c, r=0)
            i.B(0.65, a + 0.45, b - 0.56, 2.23, 2.67, S, r=0.08, d=True)
            i.SB(0.69, 0.86, a + 1.92, b - 0.98, 1.42, 1.86, P, r=0, d=True)

    mods._optic(i, size, c, draw, 1.6 if laser else 0.5)


def barrel(i, size):
    laser = i.dmg == "laser"
    L = 11.4
    if t == 5:
        return barrel5(i, laser, L)
    # Barrel or optical tube. Keep the original muzzle module at the same plane.
    i.O([0, 0, 1.08, 1, 0.89, 0.84][t], -0.34, L, M if not laser else S, r=0.08)
    i.owner = "cooler"
    if t == 2:
        # Welded cheeks and pressed vents stand proud of the dark liner.
        i.B(1.72, -0.18, 8.1, -1.65, 1.7, D)
        i.Q([(-0.33, 0.86), (9.42, 0.86), (8.6, 2.03), (-0.33, 2.03)], 1.87, P)
        i.Q([(-0.34, -2.05), (7.65, -2.05), (8.85, -0.95), (-0.34, -0.95)], 1.9, S)
        for n in range(5 if laser else 4):
            y = 0.38 + n * (1.49 if laser else 1.96)
            i.SQ(
                [(y, -1.18), (y + 0.65, -1.18), (y + 1.14, 1.06), (y + 0.49, 1.06)],
                1.54,
                1.95,
                P if laser and n % 2 == 0 else (M if laser else P),
                r=0.1,
            )
        i.B(1.97, 7.88, 8.72, -1.63, 1.63, S, r=0.14)
        i.O(1.35, 9.1, 10.13, S, r=0.1)
        i.B(0.72, -0.68, 6.7, 1.86, 2.55, S)
        if laser:
            i.SB(1.66, 1.75, 0.2, 7.89, -0.24, 0.24, S, r=0)
    if t == 3:
        # Cast arches, through openings with transverse cooling fins.
        i.Q(
            [
                (-0.36, -1.52),
                (1.22, -1.52),
                (2.58, 0.95),
                (7.68, 0.95),
                (8.6, 1.94),
                (2.7, 2.38),
                (-0.36, 2.1),
            ],
            1.9,
            P,
            cut=0.22,
        )
        i.Q(
            [
                (-0.26, -2.06),
                (7.1, -2.06),
                (9.16, -0.61),
                (9.16, 1.4),
                (8.49, 1.99),
                (7.6, 1.46),
                (6.99, -0.91),
                (1.84, -0.91),
            ],
            1.82,
            S,
            cut=0.19,
        )
        for j in range(5 if laser else 3):
            y = 2.84 + j * (0.83 if laser else 1.37)
            i.O(1.45, y, y + 0.46, M if laser else S, r=0)
        for k in range(3):
            y = 3.19 + k * 1.26
            i.B(1.31, y, y + 0.59, 1.82, 2.43 - (y - 2.7) * 0.087, D, r=0, d=True)
        i.O(1.3, 8.92, 9.65, M, r=0)
        i.O(1.17, 10.31, 10.73, D, r=0)
        i.SQ(
            [(-0.08, -0.84), (0.8, -0.84), (1.89, 0.88), (0.96, 0.88)],
            1.8,
            2.02,
            A,
            r=0,
        )
    if t == 4:
        # Open upper channel. The lower web is continuous.
        i.Q(
            [
                (-0.29, -1.83),
                (8.78, -1.83),
                (10.1, -0.59),
                (10.1, -0.05),
                (4.54, -0.05),
                (2.85, 1.71),
                (-0.29, 1.71),
            ],
            1.71,
            P,
            cut=0.23,
        )
        i.SQ(
            [
                (0.1, -1.36),
                (7.85, -1.36),
                (8.66, -0.55),
                (3.72, -0.55),
                (2.73, 0.59),
                (0.1, 0.59),
            ],
            1.6,
            1.86,
            S,
        )
        i.SB(1.79, 1.91, 0.49, 2.27, -0.89, -0.18, M, r=0)
        if laser:
            i.SB(0.55, 1.29, 2.73, 9.98, 0.22, 0.86, EB, r=0)
            for n in range(4):
                y = 3.1 + n * 1.74
                i.O(
                    1.67 - n * 0.17,
                    y,
                    y + 1.15,
                    S if n % 2 == 0 else P,
                    r=0.07,
                    d=n == 1,
                )
                i.O(1.54 - n * 0.17, y + 1.08, y + 1.4, A, r=0, d=True)
            i.O(1.34, 9.91, 10.58, A, r=0.13)
        else:
            i.O(1.07, 2.91, 9.6, M, r=0.11)
            for n in range(4):
                p = 3.02 + 1.41 * n
                i.Q(
                    [(p, -0.19), (p + 0.72, -0.19), (p + 1.54, 1.54), (p + 0.82, 1.54)],
                    1.51,
                    P,
                    r=0.09,
                    cut=0,
                    d=n == 1,
                )
            i.SB(0.94, 1.48, 2.58, 9.76, 1.41, 1.81, S, r=0.06)
            i.O(1.6, 8.74, 9.79, A, r=0.09)
            i.O(1.24, 9.76, 10.72, S, r=0.08)
    return L


W.silhouette = lambda *args: None


def panel(i, *a, **kw):
    with i.module("plate"):
        plate(i, *a, **kw)


W.dress = panel
# Keep bevels on the silhouette. Simplify repeated internal cuts first.
box0, prism0 = W.WB.box, W.WB.prism


def tune(i, dims, kw):
    if i.owner.split(".")[0] not in (
        "barrel",
        "cooler",
        "plate",
        "feed",
        "optic",
        "stock",
    ):
        return
    a, b, c = sorted(abs(u) for u in dims)
    if i.lod:
        if (
            reduce >= 4
            and c < 3
            and a < 1.18
            and i.owner.split(".")[0] in ("optic", "cooler", "stock")
        ) or (reduce >= 5 and c < 3.2 and a < 1.5):
            kw["d"] = True
        if (
            (
                i.owner == "plate"
                and reduce >= 1
                and c < 7
                and not (t == 5 and i.cur == "part.bolt" and c > 5)
            )
            or (reduce >= 2 and a < 0.7 and c < 5)
            or (reduce >= 3 and a < 0.82 and c < 7)
        ):
            kw["d"] = True
    else:
        if a < [0, 0.49, 0.78, 1.14, 1.76, 5][reduce]:
            kw["r"] = 0
        if reduce >= 3 and "cut" in kw and (b < 3.25 or reduce >= 4):
            kw["cut"] = 0


def box(i, *v, **kw):
    if i.owner == "chassis" and t == 5:
        if v[1] == -3.4 and v[4] == 12.2:
            v = (
                (-1.44, -3.4, 5, 1.44, 12.2, 6.62, D)
                if not i.lod
                else (-1.44, -3.4, 5, 1.44, 12.2, 9.99, D)
            )
        if reduce >= 4 and v[2] > 4:
            kw["r"] = 0
    tune(i, [v[j + 3] - v[j] for j in range(3)], kw)
    return box0(i, *v, **kw)


def prism(i, poly, a, b, mat, **kw):
    if i.owner == "chassis" and t == 5:
        if poly[0] in [(-4.0, 8.4), (-4.0, 8.5), (-3.9, 6.4), (9.2, 6.4)]:
            return
        if a == -2.4 or a == -2.15:
            kw["cut"] = 0
        if reduce >= 4:
            kw["r"] = 0
            kw["cut"] = 0
    tune(i, [b - a] + [max(q) - min(q) for q in zip(*poly)], kw)
    return prism0(i, poly, a, b, mat, **kw)


W.WB.box = box
W.WB.prism = prism
assemble = W.assemble


def measured(spec, lod=0, item_id=None, **kw):
    global t, reduce
    t = int(item_id[-1])
    cap = (2860, 974)[lod] if spec["damage"] == "laser" else (2666, 706)[lod]
    for reduce in range(6):
        ib = assemble(spec, lod, item_id, **kw)
        if ib.tris() <= cap:
            break
    print("TRIM", item_id, lod, reduce, ib.tris())
    if ib.tris() > cap:
        raise ValueError((item_id, lod, ib.tris(), cap))
    return ib


W.assemble = measured
W.MODULES.update(
    {
        "stock.block": stock,
        "barrel.vented": barrel,
        "barrel.fin": barrel,
        "feed.box": magazine,
        "feed.slab": cell,
        "optic.tube": optic,
        "optic.slate": optic,
    }
)
X.OUT = out
X.TMP = out + "/parts"


def jobs(_):
    global t
    for t in range(2, 6):
        for gun in ["rifle", "beam_rifle"]:
            yield ("item." + gun + str(t), F.spec(gun), None)


X.jobs = jobs
sys.argv = ["study", "--"]
X.blender()
