"""Run blender --background --factory-startup --python-exit-code 1 --python scripts/art_library/longarm_technology.py -- TEMP
then node scripts/art_library/rifle_technology_icons.mjs TEMP heavy-gun vantage-ballistic
"""

import sys, math
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from hand_technology import export, butt, jacket, P, S, M, A, Dk, E


def heavy_gun(i):
    t = i.t

    def keep(n, m, y, z, x, y0, y1, z0, z1):
        if i.lod and n == "body" and m == P and abs(y0 - 11.30) < 0.03:
            return A
        if n == "barrels" and m in (M, Dk):
            return m + "@core"
        if t == 1:
            return m
        if n == "mag":
            return None
        if n == "barrels" and m == S:
            return None
        if n == "body":
            if y < -4.17 and y1 > -6.81 and z > 4:
                return None
            if y > 5.7 and y < 11.4 and z > 6.7 and x > 2.39:
                return None
            if y < 2.82 and z > 7 and z < 10 and m == S:
                return None
            if y < 3.75 and z > 6.8 and m == P:
                return S if t == 2 else P
        return m

    if t == 1:
        return i.write(keep)
    butt(i, -7.04, -3.41, 6.44, 0.84)
    i.node = "mag"
    if t == 5:
        i.bar(1.89, 10.61, 15.21, -1.24, 4.68, Dk, 0)
        for z in [-1.32, 3.71]:
            i.bar(2.31, 10.39, 15.39, z, z + 0.88, P, 0)
        if not i.lod:
            for p in [10.81, 11.88, 12.95, 14.02]:
                i.rib(2.17, p, -0.31, 0.76, 3.75, 0.21, A)
            for q in i.build[-8:]:
                q[0] = "rounds"
        else:
            i.bar(2.18, 10.92, 14.94, -0.26, 3.76, A, 0)
            i.build[-1][0] = "rounds"
    else:
        i.bar(
            [0, 0, 2.59, 2.32, 1.99][t],
            10.41,
            15.39,
            -1.32,
            4.76,
            S if t == 2 else P,
            0.65,
        )
        if not i.lod:
            for p in [10.84, 13.32]:
                i.rib(
                    [0, 0, 2.72, 2.44, 2.14][t],
                    p,
                    -0.71,
                    1.17,
                    4.47,
                    0.57 if t == 3 else 0,
                    M if t == 2 else S,
                )
            if t == 3:
                i.pivot(2.56, 12.89, 1.54, 0.81, A)
    i.node = "barrels"
    hub = len(i.build)
    if t == 2:
        for y in [14.49, 19.71]:
            i.tube(2.17, y, y + 2.16, 8.4, S)
    if t == 3:
        for y in [14.07, 17.54, 21.42]:
            i.tube(2.16, y, y + 0.9, 8.4, P)
    if t == 4:
        i.tube(2.12, 13.78, 15.07, 8.4, P)
        i.tube(2.08, 20.74, 21.68, 8.4, A)
        if not i.lod:
            for n in range(5):
                a = 2 * math.pi * n / 5
                i.tube(
                    0.23, 14.95, 20.83, 8.4 + 1.99 * math.cos(a), S, 1.99 * math.sin(a)
                )
    if t == 5:

        def ring(y, r, m):
            if i.lod:
                i.tube(r, y, y + 0.46, 8.4, m)
            else:
                i.profile(
                    [
                        (
                            8.4 + r * math.cos(n * math.pi / 3),
                            r * math.sin(n * math.pi / 3),
                        )
                        for n in range(6)
                    ],
                    y,
                    y + 0.46,
                    m,
                    axis=1,
                )

        for y in [14.37, 20.71]:
            ring(y, 2.21, P)
        for y in ([15.26, 19.86] if i.lod else [15.26, 16.28, 18.84, 19.86]):
            ring(y, 2.04, A)
    for q in i.build[hub:]:
        if q[1] in (A, S) or t == 3:
            q[1] += "@core"
    i.node = "body"
    if t == 2:
        i.bar(2.52, 5.44, 11.27, 6.56, 10.73, P, 0.5)
    if t == 3:
        i.profile(
            [
                (5.42, 6.5),
                (10.06, 6.5),
                (11.36, 7.94),
                (11.36, 10.84),
                (6.39, 10.84),
                (5.42, 10.3),
            ],
            -2.36,
            2.36,
            P,
        )
    if t >= 4:
        for h in [6.57, 10.42]:
            i.bar(2.35, 5.36, 11.51, h, h + 0.87, P, 0)
    if t <= 3:
        i.bar(2.33, 5.87, 11.29, 10.72, 11.29, P, 0)
    i.build[-1][0] = "vent"
    if i.lod and t == 5:
        i.bar(2.53, 6.13, 10.1, 7.51, 9.71, A, 0)
    if not i.lod:
        for k in range(min(t + 1, 5)):
            p = -2.47 + 4.74 * k / (min(t + 1, 5))
            i.rib(2.66, p, 7.03, 1.84 / (min(t + 1, 5)), 3.12, 0.47 if t >= 3 else 0, S)
        if t == 3:
            i.pivot(2.56, 8.51, 8.77, 1.69, S)
            i.pivot(2.71, 8.51, 8.77, 0.91, A)
        else:
            for k in range(min(t + 1, 5)):
                i.rib(
                    2.71,
                    5.79 + k * 4.76 / (min(t + 1, 5)),
                    7.51,
                    2.56 / (min(t + 1, 5)),
                    2.77,
                    0.72 if t != 2 else 0,
                    P if t == 2 else A if t == 5 else M,
                )
    i.write(keep)


def vantage_ballistic(i):
    t = i.t

    def keep(n, m, y, z, x, y0, y1, z0, z1):
        if n == "body":
            if y < -4.24 and y1 > -7.68 and z > 4.15:
                return None
            if y > 9.2 and z > 6.5 and z < 10 and m in [S, P] and y0 > 6.2:
                return None
            if 10.56 < z < 14 and m not in ["glass", "emit_a"]:
                return (
                    P if t == 4 or t == 3 and y > 4 else S if t == 2 else M,
                    [0, 0, 1.19, 1.04, 0.86, 1][t],
                    1,
                    1,
                )
            if -3.01 < y < 5 and z > 4.5 and z < 7 and m == P:
                return S if t in [2, 5] else P
        if n == "barrel" and 8 < y < 28 and m not in ["heat", E]:
            return None
        if n == "mag":
            return (P if t in [2, 4] else S, [0, 0, 1.17, 1, 0.93, 1][t], 1, 1)
        if n == "bolt":
            return A if t >= 4 else M
        return m

    butt(i, -7.85, -3.89, 6.15, 0.74)
    i.node = "barrel"
    i.vent_parent = "barrel"
    i.tube(0.59, 7.19, 30.37, 7.9, M + "@core")
    jacket(i, 8.01, 20.85, 7.9, 1.14, False)
    if t == 2:
        for q in i.build:
            if q[0] == "barrel" and q[1] == S + "@core":
                q[1] = S
            if q[0] == "barrel" and q[1] == Dk:
                q[1] += "@core"
        i.bar(1.31, 10.62, 16.3, 7.26, 7.9, P, 0)
    for y in [21.22, 27.77]:
        i.tube(0.84, y, y + 0.65, 7.9, S + "@core")
    if i.lod and t == 5:
        i.node = "body"
        i.tube(1.03, 4.35, 4.99, 12.8, A)
    if not i.lod:
        if t >= 4:
            for j in range(4 if t == 4 else 2):
                i.tube(
                    0.83,
                    22.13 + j * (1.04 if t == 4 else 3.24),
                    22.61 + j * (1.04 if t == 4 else 3.24),
                    7.9,
                    P if t == 4 else A,
                )
        i.node = "mag"
        for j in range(3):
            i.rib(1.11, 4.29, 1.41 + j * 0.78, 1.49, 0.49, 0, A if t == 5 else M)
        i.node = "body"
        i.rib(1.28, -3.55, 4.89, 6.08, 0.91, 0.84, M if t != 5 else P)
        if t == 3:
            i.pivot(1.42, 1.3, 6.53, 0.89, S)
        if t >= 4:
            for y in [0.96, 4.35, 6.19]:
                i.tube(0.99, y, y + 0.48, 12.8, A if t == 5 else S)
            i.rib(1.11, -3.16, 8.18, 8.93, 0.48, 0.42, P)
    i.write(keep)


export(heavy_gun, vantage_ballistic)
