"""Run blender --background --factory-startup --python-exit-code 1 --python scripts/art_library/close_technology.py -- TEMP
then node scripts/art_library/rifle_technology_icons.mjs TEMP shotgun pistol"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from hand_technology import export, butt, jacket, P, S, M, A, Dk, E


def shotgun(i):
    t = i.t

    def keep(n, m, y, z, x, y0, y1, z0, z1):
        if i.lod and n == "body" and abs(y0 - 23.5) < 0.02 and m == P:
            return A
        if t == 1:
            return m
        if n == "pump":
            return None
        if n == "bolt":
            return (A if t in [3, 5] else P, 1, 1.12, 1)
        if y < -4.3 and z > 4.7 and y1 > -7.82:
            return None
        if y > 21.5 and y < 24 and z > 7 and m in [S, M, Dk]:
            return m + "@core"
        if y > 11 and y < 21.04 and z > 6.51 and y0 > 9.92:
            return None
        if x > 2.29 and y < 0.5 and m == A:
            return None
        if y < 5 and z > 6 and x > 2.25 and m == P:
            return S if t == 5 else P
        return m

    if t == 1:
        return i.write(keep)
    butt(i, -8.04, -3.68, 7.26)
    jacket(i, 11.38, 21.58, 8.5, 1.58)
    i.node = "pump"
    w = [0, 0, 2.04, 1.86, 1.58, 1.66][t]
    if t == 5:
        i.bar(1.32, 7.91, 16.18, 4, 4.78, P)
        i.bar(1.32, 7.91, 16.18, 6.18, 6.92, S)
        for n in range(2 if i.lod else 4):
            y = 8.12 + n * 1.99
            i.bar(1.41, y, y + 1.43, 4.91, 6.02, A)
        for p in [8, 15.3]:
            i.bar(w, p, p + 0.77, 4, 6.89, S)
    else:
        i.bar(w, 7.91, 16.17, 4, 6.89, P if t in [2, 4] else S, 0.55)
        if not i.lod:
            for n in range({2: 3, 3: 4, 4: 2}[t]):
                p = 8.46 + n * {2: 2.24, 3: 1.57, 4: 3.06}[t]
                i.rib(
                    w + 0.13,
                    p,
                    4.38,
                    1 if t != 4 else 2.35,
                    2,
                    0.6 if t != 2 else 0,
                    P if t != 4 else S,
                )
            i.bar(w + 0.15, 14.84, 15.59, 4.22, 6.74, A)
    i.node = "body"
    if t == 5 and i.lod:
        i.rib(2.43, -3.61, 9.63, 9.8, 0.67, 0.5, P)
    if not i.lod:
        i.rib(2.48, -3.76, 6.16, 9.38, 0.86, 0.64, P if t in [2, 5] else S, False)
        if t == 2:
            i.rib(2.48, -3.3, 7.53, 2.69, 2.49, 0.31, M, False)
        if t == 3:
            i.pivot(2.56, -1.66, 8.51, 1.11, S, False)
            i.pivot(2.69, -1.66, 8.51, 0.63, A, False)
        if t >= 4:
            i.rib(2.43, -3.61, 9.63, 9.8, 0.67, 0.5, P if t == 5 else S, False)
            i.rib(2.44, -3.41, 7.69, 3.61, 1.84, 0.4, Dk, False)
            for j in range(3):
                i.rib(
                    2.57,
                    -3.14 + j * 0.98,
                    7.78,
                    0.5,
                    1.54,
                    0.45,
                    A if t == 5 else P,
                    False,
                )
            i.node = "bolt"
            i.rib(2.77, 1.68, 8.29, 2.11, 0.5, 0, M, False)
    i.write(keep)


def pistol(i):
    t = i.t

    def keep(n, m, y, z, x, y0, y1, z0, z1):
        if i.lod and n == "body" and abs(y0 - 12.5) < 0.02 and m == P:
            return A
        if t == 1:
            return m
        if n == "body" and y > 9.5 and z > 6.5 and m in [M, S, Dk]:
            return m + "@core"
        if n == "slide" and z < 9.38 and m != E:
            return None
        if n == "slide" and y > 4 and m != E:
            return None
        if n == "mag" and z < -3.6:
            return None
        return m

    if t == 1:
        return i.write(keep)
    i.vent_parent = "slide"
    i.node = "slide"
    w = [0, 0, 1.92, 1.63, 1.44, 1.56][t]
    if t == 2:
        i.bar(w, -4, 10.91, 5.57, 9.32, S, 0.55)
        i.bar(w + 0.08, 5.85, 10.28, 5.7, 9.61, P, 0.41)
        i.build[-1][0] = "vent"
        i.rib(w + 0.14, -3.52, 6.18, 2.16, 2.34, 0.46, P)
        i.rib(w + 0.09, 0.02, 6.39, 5.18, 2.44, 0.25, P)
        if not i.lod:
            for p in [6.3, 7.53, 8.76]:
                i.rib(w + 0.21, p, 6.5, 0.56, 2.21, 0, S + "@core")
    elif t == 3:
        i.bar(w, -4, 10.97, 5.63, 9.13, S, 0.59)
        i.profile(
            [
                (-3.97, 6.05),
                (-1.75, 6.05),
                (0.06, 8.56),
                (4.29, 8.56),
                (5.32, 9.5),
                (-3.16, 9.5),
                (-3.97, 8.62),
            ],
            -1.89,
            1.89,
            P,
        )
        i.profile(
            [
                (2.86, 5.63),
                (10.87, 5.63),
                (10.87, 9.2),
                (9.61, 9.2),
                (8.6, 6.75),
                (5.14, 6.75),
                (4.28, 8.16),
            ],
            -1.78,
            1.78,
            P,
        )
        i.build[-1][0] = "vent"
        if not i.lod:
            i.pivot(2.02, -2.06, 7.81, 0.89, S)
            i.pivot(2.11, -2.06, 7.81, 0.45, A)
            for p in [5.13, 6.35, 7.57]:
                i.rib(1.78, p, 6.83, 0.71, 2.4, 0.66, M + "@core")
    else:
        i.bar(w, -4, 10.93, 5.57, 6.58, P, 0.28)
        i.bar(w, -4, 6.28, 8.66, 9.44, P, 0.19)
        i.bar(1.33, -3.41, 7.79, 6.44, 8.83, Dk, 0.21)
        i.bar(1.7, -4, -2.82, 6.22, 9.23, S)
        if t == 4:
            i.rib(1.79, -3.37, 6.12, 2.17, 3.13, 1.38, P)
            i.rib(1.7, 1.13, 6.19, 3.79, 2.62, 1.78, P)
            i.bar(1.29, 5.23, 11.2, 6.44, 8.72, M + "@core")
            i.bar(1.35, 5.31, 10.68, 8.72, 9.32, P, 0.11)
            i.build[-1][0] = "vent"
            if not i.lod:
                for p in [5.86, 7.13, 8.4]:
                    i.rib(1.54, p, 6.26, 0.61, 3.02, 0.91, P)
                i.bar(1.56, 9.92, 10.75, 6.32, 9.24, A)
                i.rib(1.78, 2.4, 7.27, 2.05, 0.69, 0.51, S)
        else:
            i.rib(1.64, 4.49, 8.61, 6.14, 0.57, 0.24, P, d=0.58)
            for q in i.build[-2:]:
                q[0] = "vent"
            for k in range(2 if i.lod else 5):
                y = 5.51 + k * (2.47 if i.lod else 1.05)
                i.tube(1.16, y, y + 0.71, 7.51, A + "@core")
            i.bar(1.52, 10.16, 11.21, 6.18, 8.97, S)
            i.rib(1.74, 4.52, 6.11, 0.64, 3.14, 0.67, S)
            if i.lod:
                i.rib(1.64, -2.39, 7.08, 2.08, 1.1, 0.72, A)
            if not i.lod:
                i.rib(1.54, -2.39, 7.08, 5.78, 1.1, 0.72, M)
                for p in [-2.63, -1.73, 2.29, 3.15]:
                    i.rib(1.72, p, 6.85, 0.5, 1.46, 0.41, A)
                i.rib(1.62, 0.86, 7.3, 1.46, 0.55, 0, P)
    i.node = "body"
    i.tube(0.94, 10.64, 12.12, 7.53, M + "@core")
    i.node = "mag"
    i.bar(w * 0.81, -3.59, 0.24, -5.8, -3.94, P if t in (3, 5) else S, 0.32)
    if not i.lod:
        i.rib(w * 0.81 + 0.13, -3.21, -5.29, 2.67, 0.62, 0.31, A if t > 3 else M)
    i.write(keep)


export(shotgun, pistol)
