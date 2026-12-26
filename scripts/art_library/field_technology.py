"""Run blender --background --factory-startup --python-exit-code 1 --python scripts/art_library/field_technology.py -- TEMP
then node scripts/art_library/rifle_technology_icons.mjs TEMP baton mining-drill
"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from hand_technology import export, P, S, M, A, Dk, B, E


def baton(i):
    t = i.t

    def keep(n, m, y, z, x, y0, y1, z0, z1):
        if n == "blade" and z > 14.9 and m in (Dk, P):
            return None
        if n == "blade" and m == B and 15 < z < 16.3:
            return None
        if n == "blade" and m == B and t == 5 and z > 16.5:
            return None
        if n == "sleeve" and t >= 4 and m == Dk:
            return None
        if n == "sleeve" and m == S:
            return None
        if n == "sleeve" and m == P:
            return S if t == 2 else P
        if n == "body" and m == P and z < 0:
            return None
        return m

    if t == 2:
        i.box(-1.54, 1.54, -2.07, 2.07, -6.56, -4.52, S)
        if not i.lod:
            i.box(-1.6, 1.6, -2.24, 2.24, -5.4, -4.87, P)
    elif t == 3:
        i.profile(
            [
                (-1.64, -4.49),
                (-2.21, -5.24),
                (-0.89, -6.69),
                (0.89, -6.69),
                (2.21, -5.24),
                (1.64, -4.49),
            ],
            -1.47,
            1.47,
            P,
        )
    elif t == 4:
        i.box(-1.21, 1.21, -1.52, 1.52, -6.52, -4.52, S)
        if not i.lod:
            for z in [-6.31, -5.11]:
                i.box(-1.48, 1.48, -1.73, 1.73, z, z + 0.4, P)
    else:
        i.box(-1.15, 1.15, -1.57, 1.57, -6.57, -4.58, S)
        for d in (-1, 1):
            i.profile(
                [
                    (d * 1.14, -6.59),
                    (d * 2.14, -6.32),
                    (d * 1.66, -4.53),
                    (d * 0.97, -4.63),
                ],
                -1.46,
                1.46,
                P,
            )
        if not i.lod:
            i.box(-1.29, 1.29, -1.48, 1.48, -5.86, -5.41, A)
    i.node = "sleeve"
    if i.lod and t > 2:
        i.box(-0.9, 0.9, -1.29, 1.29, 5.5, 10.88, P if t == 3 else S)
        for z in (6.2, 9.1):
            i.box(-1.11, 1.11, -1.34, 1.34, z, z + 0.55, A if t == 5 else P)
    elif t == 2:
        i.box(-1.02, 1.02, -1.28, 1.28, 5.62, 10.83, S + "@cover")
        for z in (6, 9.42):
            i.box(-1.14, 1.14, -1.43, 1.43, z, z + 0.82, P)
    else:
        for d in [-1, 1]:
            i.box(
                -0.87,
                0.87,
                d * 1.11 - 0.29,
                d * 1.11 + 0.29,
                5.57,
                10.83,
                (P if t in (3, 5) else S) + ("@cover" if d == 1 else ""),
            )
        if t == 3:
            i.cheek(
                1.04,
                0.32,
                [
                    (-1.3, 5.81),
                    (1.3, 5.81),
                    (1.3, 9.93),
                    (0.56, 9.44),
                    (0.29, 7.54),
                    (-1.3, 6.71),
                ],
                S,
            )
        elif t == 4:
            for j in range(2 if i.lod else 3):
                i.rib(1.07, -1.24, 6.03 + 1.44 * j, 2.47, 0.52, 0.04, P)
        else:
            for j in range(2 if i.lod else 3):
                z = 6.03 + 1.72 * j
                i.cheek(
                    1.06,
                    0.22,
                    [(-1.29, z), (1.29, z + 0.46), (1.29, z + 0.87), (-1.29, z + 0.4)],
                    A + ("@tie" if j == 1 else ""),
                )
    i.node = "blade"
    if t == 2:
        i.box(-1.54, 1.54, -2.5, 2.5, 13.16, 16.91, S)
        if not i.lod:
            for z in [13.59, 15.82]:
                i.box(-1.64, 1.64, -2.63, 2.63, z, z + 0.57, P)
    elif t == 3:
        for d in [-1, 1]:
            i.profile(
                [
                    (0, 12.95),
                    (d * 1.19, 12.95),
                    (d * 2.68, 15.23),
                    (d * 1.61, 17.12),
                    (d * 0.74, 17.12),
                    (d * 1.18, 15.23),
                    (0, 14.09),
                ],
                -1.31,
                1.31,
                P,
            )
        if not i.lod:
            i.pivot(1.5, 0, 13.72, 0.74, A)
    elif t == 4:
        for d in [-1, 1]:
            i.box(-1.16, 1.16, d * 1.34 - 0.42, d * 1.34 + 0.42, 12.2, 16.93, P)
        i.box(-0.84, 0.84, -1.14, 1.14, 16.17, 16.71, S)
        for z in ([13.03, 15.08] if i.lod else [12.85, 13.98, 15.11]):
            i.box(-1.28, 1.28, -1.62, 1.62, z, z + 0.4, A)
    else:
        for d in [-1, 1]:
            i.profile(
                [
                    (d * 0.47, 11.93),
                    (d * 1.08, 11.93),
                    (d * 2.48, 14.21),
                    (d * 2.48, 16.72),
                    (d * 1.02, 16.98),
                    (d * 1.56, 14.54),
                ],
                -1.34,
                1.34,
                P,
            )
            if not i.lod:
                i.box(-1.09, 1.09, d * 1.13 - 0.25, d * 1.13 + 0.25, 14.38, 16.9, M)
                for z in [14.97, 16.14]:
                    i.box(-1.43, 1.43, d * 1.72 - 0.84, d * 1.72 + 0.84, z, z + 0.41, A)
    i.write(keep, cooler=False)


def mining_drill(i):
    t = i.t

    def keep(n, m, y, z, x, y0, y1, z0, z1):
        if n == "body":
            if y0 > 9.5 and y1 < 13.6:
                return None
            if y0 > 2.36 and y1 < 9.6 and z > 4 and x < 3 and m not in (B, E):
                return None
            if x > 1.7 and y < 0 and z > 4 and m == P:
                return S if t == 2 else P
        return m

    i.tube(1.86, 9.51, 13.47, 7.2, M + "@chuck")
    if i.lod and t > 2:
        i.tube(2.69, 9.6, 11.74, 7.2, P)
        if t == 3:
            i.tube(2.29, 11.8, 12.75, 7.2, S)
            i.bar(2.43, 2.39, 9.57, 4.29, 5.67, P)
            i.bar(2.41, 2.39, 4.83, 5.52, 10.13, P)
        else:
            for j in range(3):
                y = 2.59 + j * 2.3
                i.profile(
                    [(y, 5.01), (y + 1, 5.01), (y + 2.23, 9.98), (y + 1.26, 9.98)],
                    -2.4,
                    2.4,
                    P if t == 4 else S,
                )
    elif t == 2:
        i.bar(2.52, 9.56, 12.58, 4.68, 9.72, P, 0.48)
        i.tube(2.73, 10.54, 11.53, 7.2, S)
        i.rib(2.52, 2.46, 4.36, 6.62, 5.77, 0.11, P + "@cover")
        if not i.lod:
            for y in (3.16, 7.56):
                i.rib(2.65, y, 4.61, 0.89, 5.33, 0.26, S)
    elif t == 3:
        i.tube(2.83, 9.63, 11.24, 7.2, P)
        i.tube(2.23, 11.56, 12.91, 7.2, S)
        i.cheek(
            2.62,
            0.71,
            [
                (2.36, 4.37),
                (9.4, 4.37),
                (9.4, 5.89),
                (5.63, 5.89),
                (4.68, 9.31),
                (2.36, 10.29),
            ],
            P + "@cover",
        )
        if not i.lod:
            i.pivot(2.82, 3.68, 6.26, 0.91, A)
    else:
        for j in range(2 if i.lod else t - 1):
            y = 9.65 + j * (1.98 if i.lod else 3.32 / (t - 1))
            i.tube(
                2.56 if j % 2 else 2.79,
                y,
                y + (0.76 if t == 4 else 0.46),
                7.2,
                P if j % 2 == 0 else S if t == 4 else A,
            )
        for z in [4.34, 9.49]:
            i.rib(
                2.65, 2.36, z, 6.91, 0.82, 0.14, P + ("@cover" if z < 5 else ""), d=0.9
            )
        for j in range(2 if i.lod else t):
            i.rib(
                2.5,
                2.62 + j * (4.23 if i.lod else 5.58 / t),
                5.12,
                0.76 if t == 4 else 0.48,
                4.48,
                1.09,
                P if t == 4 else S,
                d=0.58,
            )
        if t == 5 and not i.lod:
            for z in [5.32, 8.83]:
                i.rib(2.55, -4.23, z, 5.6, 0.45, 0.48, A)
    i.write(keep, cooler=False)


export(baton, mining_drill)
