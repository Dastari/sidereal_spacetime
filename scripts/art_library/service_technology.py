"""Run blender --background --factory-startup --python-exit-code 1 --python scripts/art_library/service_technology.py -- TEMP
then node scripts/art_library/rifle_technology_icons.mjs TEMP utility-cutter repair-tool
"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from hand_technology import export, P, S, M, A, Dk


def utility_cutter(i):
    t = i.t

    def keep(n, m, y, z, x, y0, y1, z0, z1):
        if n == "body" and (m == P or m == Dk and z > 4.6):
            return None
        if n == "blade" and m == Dk:
            return None
        return m

    # Closed motor heel, followed by two cheeks around the existing status windows.
    i.box(-1.52, 1.52, -2.04, 1.78, -6.32, -4.37, P if t in (3, 5) else S)
    if t == 2:
        i.box(-1.75, 1.75, -3.25, 3.72, 4.07, 10.11, S)
        i.box(-2.22, 2.22, -3.04, 1.63, 4.39, 9.67, P + "@cover")
        if not i.lod:
            for z in [4.76, 8.93]:
                i.box(-2.29, 2.29, -3.11, 1.79, z, z + 0.49, M)
    else:
        i.profile(
            [
                (-2.46, 4.01),
                (3.63, 4.01),
                (3.63, 7.84),
                (1.02, 10.29),
                (-1.94, 10.29),
                (-3.32, 8.88),
                (-3.32, 5.32),
            ],
            -1.73,
            1.73,
            Dk,
        )
        if t == 3:
            i.profile(
                [
                    (-3.09, 5.97),
                    (-0.82, 4.25),
                    (1.31, 5.18),
                    (1.31, 8.48),
                    (-0.93, 10.06),
                    (-3.09, 8.87),
                ],
                -2.16,
                2.16,
                P + "@cover",
            )
            if not i.lod:
                i.pivot(2.31, -0.32, 7.09, 1.37, S)
                i.pivot(2.44, -0.32, 7.09, 0.72, A)
        else:
            i.box(-2.2, 2.2, -2.96, 1.35, 4.43, 5.65, P + "@cover")
            i.box(-2.2, 2.2, -2.96, 1.35, 8.67, 9.9, P)
            if not i.lod:
                if t == 4:
                    for y in [-2.86, -0.55, 0.61]:
                        i.box(-2.13, 2.13, y, y + 0.64, 5.48, 8.93, S)
                else:
                    i.pivot(2.15, -0.11, 7.13, 1.44, M)
                    i.pivot(2.27, -0.11, 7.13, 0.96, P)
                    i.pivot(2.38, -0.11, 7.13, 0.52, A)
                    i.box(-1.69, 1.69, -2.19, 1.9, -5.72, -5.42, A)
    i.node = "blade"
    if t == 2:
        i.box(-0.81, 0.81, -2.31, -0.72, 10.28, 16.21, S)
    elif t == 3:
        i.profile(
            [(-2.83, 9.54), (-0.76, 9.54), (-0.76, 17.89), (-1.94, 17.41)],
            -0.77,
            0.77,
            P,
        )
    elif t == 5:
        # Raised spine with a replaceable tip and a clear throat behind it.
        i.profile(
            [
                (-3.07, 10.16),
                (-2.13, 10.16),
                (-2.08, 16.93),
                (-1.44, 18.74),
                (-2.45, 17.69),
            ],
            -0.81,
            0.81,
            P,
        )
        for z in ([10.42, 16.68] if i.lod else [10.42, 13.51, 16.68]):
            i.box(-0.91, 0.91, -3.11, -0.97, z, z + 0.62, A)
            if not i.lod:
                i.box(-0.94, 0.94, -2.89, -2.25, z + 0.11, z + 0.46, M)
    else:
        i.box(-0.76, 0.76, -2.36, -1.45, 10.22, 18.51, P)
        for j in range(2 if i.lod else 3):
            z = 10.77 + j * (4.39 if i.lod else 7.4 / 3)
            i.box(-0.87, 0.87, -2.53, -0.62, z, z + 0.57, S)
    i.write(keep, cooler=False)


def repair_tool(i):
    t = i.t

    def keep(n, m, y, z, x, y0, y1, z0, z1):
        if n == "body" and z > 5 and m in (P, A):
            return None
        if n == "cartridge" and m in (S, M):
            return None
        return m

    if t == 2:
        i.bar(1.87, -4.25, -1.58, 3.94, 9.04, S, 0.19)
        i.bar(1.94, 5.59, 8.49, 3.96, 9.09, P + "@cover", 0.21)
        if not i.lod:
            for y in [-3.52, 6.62]:
                i.bar(2.03, y, y + 0.77, 3.88, 9.13, A, 0.08)
    elif t == 3:
        i.profile(
            [
                (-4.19, 4.12),
                (-0.91, 4.12),
                (-2.43, 7.53),
                (-1.74, 9.11),
                (-3.52, 9.11),
                (-4.19, 8.25),
            ],
            -1.88,
            1.88,
            P,
        )
        i.profile(
            [
                (4.83, 4.06),
                (8.52, 4.06),
                (8.52, 8.25),
                (7.69, 9.26),
                (5.47, 9.26),
                (6.39, 6.83),
            ],
            -1.89,
            1.89,
            P + "@cover",
        )
        if not i.lod:
            i.pivot(2.08, 7.35, 6.28, 0.79, A)
    else:
        for y in [-4.17, 7.06]:
            i.bar(1.82, y, y + 1.56, 4.01, 8.99, P + "@cover" if y > 0 else P, 0.52)
        if not i.lod:
            for z in [4.4, 8.32]:
                i.rib(1.82, -3.71, z, 2.31, 0.61, 0.18, S)
                i.rib(1.82, 5.42, z, 2.95, 0.61, 0.18, S)
            if t == 5:
                for y in [-3.61, 7.76]:
                    i.pivot(2.02, y, 6.53, 0.62, A)
    i.node = "cartridge"
    if t == 2:
        for y in [-2.51, 4.52]:
            i.tube(1.74, y, y + 1.32, 6.75, M)
        i.bar(1.64, 0.26, 2.96, 5.13, 8.37, P)
    elif t == 3:
        for y in [-2.48, 1.04, 4.85]:
            i.tube(1.79, y, y + 0.91, 6.75, S)
    else:
        for y in [-2.52, 5.09]:
            i.tube(1.74, y, y + 0.65, 6.75, M)
        if t == 4:
            for y in [-0.86, 2.78]:
                i.tube(1.63, y, y + 1.07, 6.75, P)
            if not i.lod:
                i.rib(1.74, -1.98, 6.39, 7.14, 0.61, 0.24, A)
        else:
            for z in [5.04, 7.93]:
                i.bar(1.67, -2.11, 5.23, z, z + 0.52, S, 0)
            for y in ([-0.31, 2.89] if i.lod else [-1.17, 1.52, 4.15]):
                i.tube(1.71, y, y + 0.48, 6.75, A)
    i.write(keep, cooler=False)


export(utility_cutter, repair_tool)
