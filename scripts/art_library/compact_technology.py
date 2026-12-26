"""Run blender --background --factory-startup --python-exit-code 1 --python scripts/art_library/compact_technology.py -- TEMP
then node scripts/art_library/rifle_technology_icons.mjs TEMP smg compact-carbine
"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from hand_technology import export, butt, jacket, P, S, M, A, Dk, B, E


def compact(i, carbine):
    t = i.t
    start, end = (9.48, 14.64) if carbine else (8.89, 14.04)

    def keep(n, m, y, z, x, y0, y1, z0, z1):
        if n == "body":
            if carbine and i.lod and 17.08 < y0 < 17.21 and m == P:
                return A
            if y < -4 and y1 > -6.83 and z > 5:
                return None
            if y0 >= start - 0.22 and y1 < end + 0.46 and z > 5 and m not in (E, B):
                return None
            if x >= 2 and y0 > 7.62 and y1 < 13.41 and z < 8.34 and m in (P, Dk):
                return None
            if m == P and y < 4 and z > 7.4:
                return S if t in (2, 5) else P
            if x > 2 and z > 6.4 and y1 < 1.25 and m == S:
                return None
        if n == "bolt":
            return M if t == 3 else A if t >= 4 else m
        if n == "sight" and m == Dk:
            return (
                S if t == 2 else P if t != 5 else M,
                [0, 0, 1.12, 1, 0.91, 0.96][t],
                1,
                1,
            )
        if n == "mag" and m in (P, S) and z < -3:
            if carbine and x > 1.6:
                return None
            return (S if t in (2, 4) else P, [0, 0, 1.08, 1, 0.96, 0.9][t], 1, 1)
        return m

    butt(i, -7.03, -3.67, 6.87 if carbine else 7.08, 0.72)
    jacket(i, start, end, 7.2, 1.53)
    if i.lod:
        if t == 3:
            i.rib(2.28, -2.34, 7.05, 1.48, 1.41, 0.28, A)
        if t == 5:
            i.bar(0.77, -6.36, -4.17, 6.36, 7.78, A, 0)
            i.rib(2.21, -2.96, 6.75, 1.41, 2.37, 0.89, A)
        if carbine:
            i.node = "mag"
            for n in range(2 if t >= 4 else 1):
                i.rib(
                    1.78,
                    6.92 + 1.73 * n,
                    -7.06,
                    2.97 if t < 4 else 0.83,
                    3.15,
                    0.19,
                    [None, None, P, S, P, A][t],
                )
        elif t == 4:
            i.node = "mag"
            i.rib(1.39, -2.94, -5.48, 3.47, 0.57, 0.31, A)
    else:
        if t == 2:
            i.rib(2.16, -3.71, 6.1, 3.66, 3.11, 0.76, P)
            i.rib(2.29, -2.87, 7.23, 2.04, 0.62, 0.33, S)
        elif t == 3:
            i.cheek(
                2.12,
                0.47,
                [
                    (-3.71, 6.14),
                    (-0.6, 6.14),
                    (0.71, 8.4),
                    (-1.03, 9.56),
                    (-3.71, 9.32),
                ],
                S,
            )
            i.pivot(2.29, -1.5, 7.85 if carbine else 7.31, 1.06 if carbine else 0.91, A)
        else:
            for z in (6.24, 8.92):
                i.rib(2.11, -3.78, z, 4.23, 0.77, 0.49, P)
            for n in range(t - 1):
                i.rib(
                    2.19,
                    -3.52 + n * (3.41 / (t - 1)),
                    6.73,
                    0.58,
                    2.38,
                    0.84,
                    S if t == 4 else A,
                )
        if carbine:
            i.node = "mag"
            if t == 2:
                i.rib(1.84, 6.84, -7.41, 3.4, 3.75, 0.34, P)
            elif t == 3:
                i.pivot(1.67, 8.73, -5.51, 1.44, S)
            else:
                for n in range(t - 1):
                    i.rib(
                        1.65,
                        6.81 + 0.87 * n,
                        -7.16,
                        0.49,
                        3.42,
                        0.39,
                        P if t == 4 else A,
                    )
        elif t >= 4:
            i.node = "mag"
            i.rib(1.39, -2.94, -5.48, 3.47, 0.57, 0.31, A)
    i.write(keep)


def smg(i):
    compact(i, False)


def compact_carbine(i):
    compact(i, True)


export(smg, compact_carbine)
