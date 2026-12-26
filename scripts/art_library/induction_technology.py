"""Run blender --background --factory-startup --python-exit-code 1 --python scripts/art_library/induction_technology.py -- TEMP
then node scripts/art_library/rifle_technology_icons.mjs TEMP rail-rifle revet-ballistic
"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from hand_technology import export, butt, jacket, P, S, M, A, Dk, B


def rail_rifle(i):
    t = i.t

    def keep(n, m, y, z, x, y0, y1, z0, z1):
        if n == "body":
            if y < -4.1 and y1 > -7.95 and z > 4:
                return None
            if 10.7 < y0 < 11.2 and y1 > 18.9 and x > 2.3:
                return None
            if y0 >= 12 and y < 23 and z > 5.95 and y1 < 23.31:
                return None
            if y < 1.4 and z > 6 and x >= 2.4 and m in [P, M]:
                return S if t == 2 and m == P else P if t in [3, 4] else m
        if n == "sight" and m == Dk:
            return (
                S if t == 2 else P if t != 5 else M,
                [0, 0, 1.14, 1.04, 0.85, 0.97][t],
                1,
                1,
            )
        if n == "cell" and m == S:
            return (P if t in (2, 4) else S, 1, 1, [0, 0, 1.07, 1, 0.97, 0.92][t])
        return m

    butt(i, -7.91, -3.71, 7.22, 0.91)
    jacket(i, 12.17, 23.07, 8.4, 1.86, True, True)
    i.node = "cell"
    if t >= 3:
        for z in [6.48, 9.26]:
            i.box(3.58, 4.58, 4.21, 8.19, z, z + 0.41, P)
    if not i.lod:
        for k in range(t - 1):
            y = 4.23 + k * 3.43 / (t - 1)
            i.box(
                4.02, 4.6, y, y + 0.33, 6.83, 9.24, S if t == 2 else A if t == 5 else M
            )
        i.node = "body"
        if t == 2:
            i.rib(2.79, -3.27, 6.94, 4.92, 2.84, 0.49, P)
            i.rib(2.89, -2.38, 7.59, 3.53, 1.12, 0.38, S)
        elif t == 3:
            i.pivot(3.11, -0.56, 8.22, 1.55, S)
            i.pivot(3.21, -0.56, 8.22, 0.89, A)
        else:
            for z in [6.67, 9.64]:
                i.rib(2.91, -3.54, z, 5.84, 0.81, 0.36, P)
            for j in range(2 if t == 4 else 3):
                i.rib(
                    3.12,
                    -3.11 + j * (2.35 if t == 4 else 1.54),
                    7.19,
                    0.61,
                    2.66,
                    0.76,
                    A if t == 5 else M,
                )
    i.write(keep)


def revet_ballistic(i):
    t = i.t

    def keep(n, m, y, z, x, y0, y1, z0, z1):
        if n == "body":
            if y < -4.3 and y1 > -7.51 and z > 3.95:
                return None
            if y0 > 5.3 and 4.66 < z < 7.32 and y1 <= 15.3:
                return None
            if y0 > 10.18 and y1 < 17.94 and z > 7.14 and m in [P, S, Dk, A]:
                return None
            if 7.3 < z < 9.9 and y < 5 and m == P:
                return S if t in [2, 5] else P
            if z > 11.6 and m == S:
                return (M if t == 5 else P, 1.28 if t == 2 else 0.91, 1, 1)
        if n == "mag" and m in [S, P]:
            return (P if t in [2, 4] else S, [0, 0, 1.14, 1, 0.94, 0.88][t], 1, 1)
        if n == "barrel" and m == S and y1 - y0 > 8:
            return S + "@core"
        if n == "barrel" and y0 > 10 and y1 < 20.31 and y1 - y0 < 7.4 and m != "heat":
            return None
        if n == "bolt" and t >= 4:
            return A
        return m

    butt(i, -7.73, -3.73, 6.84, 0.68)
    # The launcher stays under the recoiling barrel.
    i.tube(0.79, 5.79, 15.13, 5.95, M)
    i.tube(1.24, 13.7, 15.16, 5.95, P)
    if t == 2:
        i.bar(1.14, 6.05, 13.72, 4.88, 7.02, S, 0.37)
        for y in [6.37, 11.83]:
            i.tube(1.21, y, y + 1.33, 5.95, P)
    elif t == 3:
        i.bar(1.12, 6.06, 13.89, 4.86, 5.65, P)
        for y in [6.09, 9.36, 12.47]:
            i.tube(1.14, y, y + 0.85, 5.95, S)
    elif t == 4:
        i.bar(1.11, 5.97, 13.84, 4.85, 5.29, P)
        i.bar(1.11, 5.97, 13.84, 6.64, 7.19, S)
        if not i.lod:
            for j in range(4):
                i.rib(1.24, 6.14 + 1.68 * j, 5.05, 0.86, 1.98, 0.68, P)
    else:
        for j in range(2 if i.lod else 5):
            y = 6.29 + (3.64 if i.lod else 1.41) * j
            i.tube(1.03, y, y + (0.93 if i.lod else 0.62), 5.95, A)
        i.bar(0.87, 6.01, 13.9, 4.79, 5.17, P)
        i.bar(0.87, 6.01, 13.9, 6.68, 7.11, P)
    i.node = i.vent_parent = "barrel"
    jacket(i, 10.47, 17.81, 8.7, 0.97, False)
    if not i.lod:
        for j in range(t - 1):
            i.tube(
                0.79,
                18.04 + 0.7 * j,
                18.41 + 0.7 * j,
                8.7,
                (A if t == 5 else S) + "@core",
            )
        i.node = "body"
        i.rib(1.32, -3.15, 5.08, 5.74, 1.36, 0.52, P)
        if t == 3:
            i.pivot(1.49, -1.99, 6.81, 1.13, A)
        if t >= 4:
            for y in [-2.94, -1.52, -0.1]:
                i.rib(1.44, y, 5.88, 0.66, 1.31, 0.54, A)
    i.write(keep)


export(rail_rifle, revet_ballistic)
