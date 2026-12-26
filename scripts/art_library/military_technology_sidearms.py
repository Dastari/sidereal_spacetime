"""Military pistols and grip-fed submachine gun.
Run in Blender with -- TEMP then run rifle_technology_icons.mjs per pair.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from hand_technology import export, P, S, M, A, Dk, E


def postern_ballistic(i):
    # The high slide runs on paired guides behind the fixed nose block.
    t = i.t

    def keep(n, m, y, h, x, a, b, c, d):
        if n == "slide" and m != E and c < 8.74 and (a < 8.77 or b - a < 0.68):
            return None
        if n == "body" and m == "heat":
            return m + "@core"
        if n == "mag" and h < -3:
            return S if t in (2, 3) else P
        return m

    i.node = i.vent_parent = "slide"
    if i.lod:
        i.bar(1.12, -4.29, 9.19, 5.68, 6.98, S, 0)
        i.bar(
            1.16,
            -4.29,
            [0, 0, 3.26, 2.19, 1.61, 0.97][t],
            6.78,
            [0, 0, 9.14, 9.93, 9.24, 9.58][t],
            S if t == 2 else P,
            0,
        )
        i.bar(0.94, 0.27, 9.08, 8.11, 8.98, P, 0)
        i.build[-1][0] = "vent"
        if t == 5:
            i.bar(0.92, -3.49, 1.71, 9.17, 10.67, S, 0)
    else:
        # Fixed guide line and breech step keep the ejection recess readable.
        i.profile(
            [
                (-4.31, 5.76),
                (9.02, 5.76),
                (9.02, 6.79),
                (2.02, 6.79),
                (0.86, 7.26),
                (-4.31, 7.26),
            ],
            -1.16,
            1.16,
            S,
        )
        i.profile(
            [
                (-4.29, 6.77),
                (1.54, 6.77),
                (2.71, 8.47),
                (1.61, 8.94),
                (-3.02, 8.94),
                (-4.29, 7.99),
            ],
            -1.15,
            1.15,
            S if t == 2 else P,
        )
        i.bar(0.96, 1.19, 9.13, 8.17, 8.94, P, 0.18)
        i.build[-1][0] = "vent"
        for y in (-3.29, -2.43, -1.57):
            i.rib(1.24, y, 6.28, 0.42, 1.77, 0.4, Dk)
        if t == 2:
            i.rib(1.33, 1.37, 6.47, 6.78, 0.96, 0.68, P)
            for y in (1.74, 7.03):
                i.bar(1.28, y, y + 0.87, 6.47, 8.69, P)
            i.bar(0.78, 4.27, 8.28, 8.85, 9.63, S)
            i.rib(1.26, -3.93, 5.89, 4.82, 0.39, 0.14, M)
        elif t == 3:
            i.cheek(
                1.37,
                0.38,
                [(-1.03, 6.51), (2.32, 6.51), (4.02, 8.38), (3.07, 9.72), (0.51, 9.72)],
                P,
            )
            i.bar(0.96, -0.43, 3.31, 8.56, 9.71, P, 0.43)
            i.rib(1.46, 0.69, 8.09, 1.97, 0.75, 0.38, Dk)
            i.rib(1.34, 5.74, 6.59, 0.85, 2.13, 0.8, S)
        elif t == 4:
            i.rib(1.31, 0.8, 6.32, 7.64, 0.69, 0.33, P)
            for y in (3.17, 4.88, 6.59):
                i.rib(1.33, y, 6.88, 0.61, 1.74, 0.56, P)
            i.bar(0.68, -1.2, 7.44, 8.79, 9.47, S)
            i.bar(0.73, -1.67, 1.44, 9.32, 10.01, P)
        else:
            for z in (6.66, 8.38):
                i.rib(1.36, 1.9, z, 6.34, 0.42, 0.11, M)
            for y in (2.12, 6.97):
                i.rib(1.43, y, 6.57, 0.94, 2.28, 0.18, P)
            i.profile(
                [(-3.41, 8.81), (1.96, 8.81), (0.68, 10.49), (-2.68, 10.49)],
                -0.94,
                0.94,
                S,
            )
            i.bar(1, -3.14, 1.19, 10.13, 10.66, P, 0)
            i.rib(1.04, -2.42, 9.24, 2.68, 0.63, 0.24, Dk)
    if not i.lod:
        if t == 5:
            for y in (3.6, 5.73):
                i.bar(1.13, y, y + 0.33, 6.91, 8.31, S, 0)
            i.rib(1.14, -1.7, 9.39, 1.42, 0.37, 0.03, M)
        if t in (2, 4):
            i.node = "body"
            i.profile(
                [(5.45, 4.56), (6.72, 3.17), (10.87, 3.17), (11.63, 4.54)],
                -1.08,
                1.08,
                S if t == 4 else P,
            )
    elif t in (2, 4):
        i.node = "body"
        i.bar(1.04, 6.1, 10.71, 3.24, 4.52, S if t == 4 else P, 0)
    i.node = "body"
    i.bar(0.79, 2.15, 8.91, 7.28, 7.91, M + "@core", 0)
    i.write(keep)


def hasp_ballistic(i):
    # Keep the sight glass, aperture and barrel cap. A short return sleeve
    # runs beneath the lens carrier. The tallest housing wraps over the optic.
    t = i.t

    def keep(n, m, y, h, x, a, b, c, d):
        if (
            n == "slide"
            and c < 9.51
            and m not in (E, "glass")
            and (a < 6.47 or b - a < 0.58)
        ):
            return None
        if n == "body" and m == "heat":
            return m + "@core"
        if n == "mag" and h < -3.4:
            return S if t in (2, 4) else P
        return m

    i.node = i.vent_parent = "slide"
    i.bar(1.14, -4.52, 6.76, 5.88, 7.17, S, 0.34)
    i.bar(0.96, 0.27, 6.87, 8.69, 9.62, P, 0.21)
    i.build[-1][0] = "vent"
    i.profile(
        [
            (-4.53, 6.91),
            (1.28, 6.91),
            (2.43, 9.01),
            (1.68, 9.67),
            (-3.23, 9.67),
            (-4.53, 8.52),
        ],
        -1.21,
        1.21,
        P if t in (3, 4) else S,
    )
    if t == 2:
        i.bar(1.34, 2.79, 5.42, 6.74, 7.93, P, 0.28)
        if not i.lod:
            for y in (-3.74, 1.22, 5.37):
                i.bar(1.35, y, y + 0.62, 6.61, 9.31, S, 0.16)
            i.rib(1.44, -2.98, 7.88, 3.78, 1.04, 0.63, P)
    elif t == 3:
        i.profile(
            [(-3.74, 9.07), (-1.85, 9.46), (-1.43, 11.34), (-2.74, 11.34)],
            -0.82,
            0.82,
            S,
        )
        if not i.lod:
            i.cheek(
                1.47,
                0.38,
                [
                    (-3.96, 7.06),
                    (-0.96, 7.06),
                    (0.93, 8.66),
                    (0.5, 9.24),
                    (-2.82, 9.24),
                ],
                S,
            )
            i.rib(1.49, -2.67, 8.13, 1.4, 0.61, 0.08, M)
            i.rib(1.32, 4.74, 6.61, 0.92, 2.47, 0.88, P)
    elif t == 4:
        i.bar(0.81, 0.17, 4.49, 9.49, 10.76, S, 0.27)
        if not i.lod:
            i.rib(1.26, 0.44, 9.56, 3.26, 0.54, 0.21, P)
            for y in (2.35, 3.82, 5.29):
                i.rib(1.34, y, 6.87, 0.55, 2.22, 0.63, S)
            i.rib(1.38, -3.48, 6.54, 4.02, 0.69, 0.26, Dk)
    else:
        i.bar(0.89, -2.37, 0.48, 11.13, 12.17, P, 0)
        i.bar(0.77, -2.73, -1.62, 9.4, 11.65, P, 0)
        if not i.lod:
            i.bar(0.76, 0.03, 0.63, 9.43, 11.39, S, 0)
            i.rib(0.98, -2.07, 11.42, 1.96, 0.35, 0.13, M)
        if not i.lod:
            i.rib(1.4, -3.36, 7.38, 3.02, 1.44, 0.98, P)
            for y in (2.6, 4.87):
                i.bar(1.36, y, y + 0.67, 6.87, 9.27, P, 0)
            i.rib(1.39, 1.17, 7.13, 5.06, 0.39, 0.02, M)
            i.rib(1.39, 1.17, 8.63, 5.06, 0.35, 0.02, M)
    if t in (2, 5):
        i.node = "body"
        i.bar(0.95, 5.21, 8.85, 3.31, 5.4, P if t == 5 else S, 0.42)
        if not i.lod and t == 5:
            i.rib(1.12, 5.73, 3.89, 2.23, 0.82, 0.29, Dk)
        i.node = "slide"
    if not i.lod:
        for y in (-3.82, -3.16, -2.5):
            i.rib(1.33, y, 6.03, 0.32, 1.09, 0.21, Dk)
    i.node = "body"
    if not i.lod or t != 5:
        i.bar(0.82, 1.06, 6.72, 7.66, 8.22, M + "@core", 0)
    i.write(keep)


def mandrel_ballistic(i):
    # The low bore is level with the bottom chamber. The extractor runs below it.
    t = i.t

    def keep(n, m, y, z, x, y0, y1, z0, z1):
        if n == "cylinder":
            return None
        if n == "barrel" and y0 < 10.85 and m != "heat":
            return None
        if n == "body":
            if y0 > 6.31 and y1 < 12.88 and m in (S, P, Dk) and z < 10.55:
                return None
            if y1 > 12 and y0 < 0 and z > 9:
                return None
            if m == P and z > 6 and y0 < 0:
                return S if t in (2, 4) else P
            if m == P and 3.96 < z < 5 and y0 > 2:
                return S if t == 4 else P
        return m

    i.node = "cylinder"
    # Revolving chamber jackets. None of the chamber ribs are on the fixed frame.
    i.tube(
        [0, 0, 1.76, 1.86, 1.68, 1.57][t],
        2.07,
        5.39,
        7.62,
        S if t == 5 else M if t == 4 else P,
    )
    if i.lod:
        if t != 3:
            i.bar(1.84, 2.47, 3.04, 5.91, 9.26, A if t == 5 else S, 0)
    elif t == 2:
        for y in [2.29, 4.53]:
            i.tube(1.92, y, y + 0.63, 7.62, S)
        i.tube(1.8, 3.29, 3.79, 7.62, M)
    elif t == 3:
        for k in range(6):
            u = k * math.pi / 3
            i.tube(0.52, 2.85, 5.24, 7.62 + 1.47 * math.cos(u), S, 1.47 * math.sin(u))
        i.tube(1.94, 2.14, 2.84, 7.62, P)
    else:
        for k in range(8 if t == 5 else 6):
            u = (k + 0.5) * 2 * math.pi / (8 if t == 5 else 6)
            x, z = 1.59 * math.sin(u), 7.62 + 1.59 * math.cos(u)
            i.box(
                x - 0.24, x + 0.24, 2.52, 5.08, z - 0.25, z + 0.25, M if t == 5 else Dk
            )
        for y in [2.08, 4.94]:
            i.tube(1.8, y, y + 0.43, 7.62, A if t == 5 else P)
    i.node = "barrel"
    i.tube(0.71, 6.4, 11.19, 6.5, M + "@core")
    if not i.lod:
        if t == 2:
            i.bar(1.03, 6.57, 10.1, 5.48, 6.46, P, 0.25)
            for y in (6.58, 9.43):
                i.tube(1.02, y, y + 0.64, 6.5, S)
        elif t == 3:
            i.tube(1.12, 6.44, 7.92, 6.5, S)
            i.tube(0.95, 9.14, 10.41, 6.5, A)
        else:
            for y in [6.6, 7.63, 8.66, 9.69] if t == 4 else [6.6, 8.11, 9.69]:
                i.tube(0.95, y, y + 0.44, 6.5, S if t == 4 else P)
    i.node = "body"
    if t == 2:
        i.bar(0.95, -1.13, 12.45, 9.65, 10.45, P, 0.23)
        i.profile(
            [
                (6.49, 4.35),
                (7.88, 3.37),
                (10.92, 3.37),
                (12.69, 4.29),
                (12.69, 5.44),
                (6.49, 5.44),
            ],
            -1.2,
            1.2,
            P,
        )
        i.bar(0.91, 6.52, 11.64, 7.8, 9.64, S, 0.24)
        i.build[-1][0] = "vent"
        if not i.lod:
            for y in (7.87, 10.16):
                i.bar(1.27, y, y + 0.64, 3.44, 5.61, S)
            i.rib(1.08, 7.31, 8.13, 3.1, 0.8, 0.16, Dk)
    else:
        if t == 3:
            i.profile(
                [
                    (-1.1, 9.59),
                    (12.48, 9.59),
                    (12.48, 10.43),
                    (7.2, 10.43),
                    (5.51, 11.84),
                    (1.77, 11.84),
                    (0.17, 10.47),
                    (-1.1, 10.47),
                ],
                -0.97,
                0.97,
                P,
            )
            i.profile(
                [(6.4, 4.24), (9.12, 4.24), (12.62, 3.21), (12.62, 5.34), (6.4, 5.34)],
                -0.98,
                0.98,
                S,
            )
        else:
            i.bar(0.86, -1.06, 12.48, 9.67, 10.43, S, 0)
            i.bar(1.01, 6.41, 12.53, 4.46, 5.26, P, 0.19)
            if t == 4:
                i.profile(
                    [
                        (-0.78, 10.38),
                        (8.92, 10.38),
                        (7.79, 11.24),
                        (3.12, 11.24),
                        (2.51, 11.88),
                        (-0.78, 11.88),
                    ],
                    -0.82,
                    0.82,
                    P,
                )
                if not i.lod:
                    i.rib(0.9, -0.32, 10.71, 2.17, 0.68, 0.2, Dk)
                    i.rib(1.26, -3.08, 6.28, 3.29, 1.04, 0.62, P)
                    i.rib(1.06, 6.51, 4.71, 4.46, 0.29, 0, A)
            else:
                i.bar(0.79, -0.78, 5.47, 10.38, 11.17, P, 0)
                if i.lod:
                    i.bar(0.89, -0.58, 1.42, 11.07, 12.72, S, 0)
                    i.bar(0.86, 0.31, 5.09, 11.76, 12.64, P, 0)
            if not i.lod and t == 5:
                i.bar(1.01, -0.51, 1.16, 10.46, 12.45, S, 0)
                i.bar(1.04, 3.82, 5.12, 10.45, 12.45, S, 0)
                i.profile(
                    [(-0.72, 11.88), (5.37, 11.88), (4.62, 12.88), (0.21, 12.88)],
                    -0.91,
                    0.91,
                    P,
                )
                i.rib(1.1, -0.32, 11.29, 1.16, 0.4, 0.12, A)
        i.bar(0.7, 6.49, 11.84, 8.48 if t == 5 else 8.1, 9.66, P if t != 4 else S, 0.16)
        i.build[-1][0] = "vent"
        if not i.lod:
            if t == 3:
                i.rib(1.03, 2.11, 10.31, 3.01, 0.79, 0.41, S)
            for y in (7.08, 8.31, 9.54):
                i.rib(0.77, y, 8.69, 0.73, 0.66, 0.29, Dk)
            if t == 5:
                i.tube(0.38, 6.48, 12.21, 3.74, M)
                for y in [6.57, 10.72]:
                    i.bar(1.04, y, y + 0.73, 3.03, 4.98, P, 0)
    i.write(keep)


def wicket_ballistic(i):
    # Short open-bolt upper. A shoe on the moving bolt rides beneath a fixed bridge.
    t = i.t

    def keep(n, m, y, z, x, a, b, c, d):
        if n == "body":
            if a > 3.72 and b < 10.41 and z > 6.19 and m in (P, S, M, Dk):
                return None
            if y < -2.41 and a > -4.38 and z > 6.8 and m == Dk and b - a < 0.45:
                return None
            if a < 0 and b > 8 and z > 8 and m == P:
                return None
            if a < 0 and b > 4 and m == P and z < 6 and z > 4:
                return S if t in (3, 4) else P
        if n == "bolt" and m == M:
            return A if t == 5 else M
        return m

    i.tube(0.59, 4.51, 10.26, 7.09, M + "@core")
    i.bar(0.78, 4.33, 9.67, 7.81, 8.59, P, 0.16)
    i.build[-1][0] = "vent"
    if t == 2:
        i.bar(0.97, -3.62, 4.81, 8.03, 9.21, S, 0.2)
        i.bar(1.13, 3.65, 5.72, 5.66, 8.54, P, 0.21)
        if not i.lod:
            for y in (-3.98, -2.97, 7.82):
                i.tube(1.16, y, y + 0.59, 7.07, S)
            i.rib(1.26, 4.01, 6.49, 1.16, 1.13, 0.08, S)
    elif t == 3:
        i.profile(
            [
                (-4.49, 8.02),
                (4.54, 8.02),
                (5.7, 8.47),
                (4.19, 9.83),
                (2.31, 9.83),
                (1.02, 8.84),
                (-3.91, 8.84),
            ],
            -0.94,
            0.94,
            P,
        )
        if not i.lod:
            i.tube(0.91, 4.56, 6.19, 7.07, S)
            i.tube(0.81, 7.78, 8.56, 7.07, P)
            i.rib(1.03, 2.87, 8.54, 1.31, 0.65, 0.24, Dk)
            i.tube(1.14, -3.87, -2.96, 7.12, Dk)
    else:
        i.bar(0.79, -3.88, 4.56, 8.12, 8.61, P, 0)
        i.bar(
            0.84,
            -3.81,
            -1.27,
            8.45,
            9.78 if t == 4 else 10.18,
            S if t == 4 else P,
            0.18,
        )
        if not i.lod:
            i.tube(1.17, -4.13, -3.52, 7.1, P)
            i.tube(1.12, -3.18, -2.8, 7.1, M)
            for y in (4.89, 6.17, 7.45):
                i.tube(0.88, y, y + 0.49, 7.09, S if t == 4 else P)
        if t == 5:
            i.bar(0.62, -2.35, 4.72, 9.36, 10.07, P, 0)
            if not i.lod:
                i.bar(0.83, 3.71, 4.83, 8.42, 9.84, S, 0)
    if not i.lod:
        if t == 5:
            for y in (-1.84, 0.04, 1.92):
                i.bar(0.71, y, y + 0.38, 8.42, 9.59, S, 0)
        elif t == 4:
            i.bar(0.89, -3.02, 0.48, 9.12, 9.84, P)
            i.rib(1.02, -2.83, 9.25, 2.48, 0.29, 0.02, M)
        elif t == 2:
            for y in (-2.04, 1.57):
                i.rib(1.06, y, 8.27, 0.86, 0.72, 0.19, P)
        i.node = "bolt"
        i.box(1.22, 1.68, -0.33, 0.68, 6.74, 7.76, S if t < 4 else P)
        if t >= 4:
            i.box(1.39, 1.84, 0.21, 2.42, 7.12, 7.58, M)
    i.write(keep)


def tenon_ballistic(i):
    # Front magazine and its funnel stay clear of the hand. Fore-end ribs stay on the frame.
    t = i.t

    def keep(n, m, y, z, x, a, b, c, d):
        if n == "mag":
            return None
        if n == "barrel" and a < 14.19 and m != "heat":
            return None
        if n == "body" and m == P and y > 4 and z < 6 and z > 4 and b - a > 4:
            return S if t >= 4 else P
        if n == "body" and m == P and z > 8.6 and b - a > 9:
            return S if t == 2 else P
        return m

    i.node = "mag"
    if t == 2:
        i.bar(1.07, 5.36, 8.14, -0.17, 4.11, S, 0.14)
        i.bar(1.19, 5.26, 8.28, -0.22, 0.69, P)
        if not i.lod:
            i.rib(1.15, 5.67, 1.06, 2.01, 1.61, 0.18, M)
    elif t == 3:
        i.profile(
            [
                (5.53, 4.06),
                (5.85, 1.67),
                (6.93, -0.21),
                (9.31, 0.31),
                (8.18, 2.21),
                (7.76, 4.06),
            ],
            -1.05,
            1.05,
            P,
        )
        if not i.lod:
            i.rib(1.16, 6.99, 0.19, 1.54, 2.83, -0.87, S)
            i.bar(1.15, 5.56, 8.04, 2.94, 3.72, S)
    elif t == 4:
        i.bar(1.01, 5.65, 7.69, -0.71, 4.13, S, 0.23)
        i.bar(1.16, 5.36, 8.05, -0.72, 0.14, P, 0)
        if not i.lod:
            for y in (5.81, 7.11):
                i.rib(1.16, y, 0.17, 0.39, 3.31, 0.05, P)
            for z in (0.74, 1.74, 2.74):
                i.rib(1.11, 6.28, z, 0.74, 0.32, 0, A)
    elif i.lod:
        i.bar(1.09, 5.41, 8.29, -0.72, 4.05, P, 0)
        i.bar(1.12, 5.97, 7.86, 0.26, 2.98, A, 0)
    else:
        i.bar(0.83, 5.64, 8.06, -0.49, 4.05, Dk, 0.23)
        for y in (5.42, 7.73):
            i.bar(1.11, y, y + 0.56, -0.57, 4.09, P, 0.16)
        i.bar(1.24, 5.21, 8.44, -0.78, 0.03, S, 0)
        if not i.lod:
            for z in (0.49, 1.45, 2.42):
                i.rib(1.06, 5.97, z, 1.86, 0.53, 0, A)
    i.node = i.vent_parent = "barrel"
    i.tube(0.74, 9.74, 14.57, 7.42, M + "@core")
    i.bar(0.91, 9.78, 14.42, 8.14, 8.7, S if t == 2 else P, 0)
    i.build[-1][0] = "vent"
    if not i.lod:
        for k in range(t - 1):
            y = 12.37 + 1.78 * k / (t - 1)
            i.tube(0.91, y, y + 1.04 / (t - 1), 7.43, S)
    i.node = "body"
    if t >= 3:
        i.bar(1.32, 4.82, 8.52, 3.27, 4.48, S if t == 3 else P, 0)
        if not i.lod:
            if t == 5:
                i.profile(
                    [
                        (-2.14, 9.01),
                        (4.96, 9.01),
                        (3.73, 9.81),
                        (-0.28, 9.81),
                        (-0.89, 10.49),
                        (-1.79, 10.49),
                    ],
                    -0.87,
                    0.87,
                    S,
                )
                i.rib(0.95, -1.33, 9.43, 2.37, 0.41, 0.06, M)
                i.bar(0.93, 4.76, 7.71, 9.01, 9.86, S, 0.19)
                i.rib(1.12, 5.18, 9.19, 2.04, 0.4, 0.12, M)
            elif t == 4:
                i.bar(0.87, 2.41, 8.16, 9.01, 9.82, S, 0.21)
            else:
                i.bar(0.71, 5.33, 7.11, 9.05, 10.02, P, 0.18)
    i.write(keep)


def gantry_ballistic(i):
    # A grip-fed receiver with a folding aperture and a long concentric barrel group.
    t = i.t

    def keep(n, m, y, z, x, a, b, c, d):
        if n == "barrel" and a < 14.84 and m != "heat":
            return None
        if n == "body" and m == P and a > 8.1 and b - a > 3.81:
            return None
        if n == "body" and m == P and z > 6 and b - a > 10:
            return S if t in (2, 4) else P
        if n == "mag" and z < -2.92:
            return None
        return m

    i.node = i.vent_parent = "barrel"
    i.tube(0.68, 8.39, 14.99, 7.32, M + "@core")
    i.bar(0.95, 8.41, 12.2, 8.16, 9.02, P, 0.16)
    i.build[-1][0] = "vent"
    i.bar(0.94, 8.38, 12.41, 5.77, 6.54, S if t == 2 else P, 0.11)
    if t == 2:
        i.bar(0.99, 12.62, 16.71, 6.22, 8.34, P, 0.25)
        if not i.lod:
            for y in (9.07, 10.38, 14.08):
                i.tube(1.09, y, y + 0.65, 7.32, S)
    elif t == 3:
        i.tube(1.28, 12.46, 14.68, 7.32, S)
        if not i.lod:
            i.tube(1.38, 13.34, 13.94, 7.32, A)
            i.rib(1.17, 8.49, 6.43, 0.84, 2.24, 1.72, P)
            i.rib(1.18, 9.23, 6.11, 2.38, 0.58, 0, S)
    else:
        if t == 4:
            i.bar(1.14, 12.19, 17.64, 7.99, 8.79, P, 0)
            if not i.lod:
                for y in (12.93, 14.47, 16.01):
                    i.tube(1.11, y, y + 0.53, 7.32, S)
        else:
            for h in (5.99, 8.19):
                i.bar(0.94, 11.74, 17.63, h, h + 0.49, P, 0)
            if not i.lod:
                for y in (12.44, 13.79, 15.18, 16.56):
                    i.tube(1.11, y, y + 0.42, 7.32, A if y == 12.44 else S)
                i.rib(1.31, 9.24, 6.44, 1.46, 0.49, 0.06, M)
        i.node = "sight" if "sight" in i.origin else "body"
        i.bar(0.76, 0.94, 2.14, 9.62, 11.59 if t == 4 else 12.12, P if t == 4 else S, 0)
        if t == 4 and not i.lod:
            i.bar(0.89, 0.12, 3.28, 11.1, 11.83, S, 0.23)
        if t == 5 and not i.lod:
            i.bar(0.83, -0.13, 4.13, 11.78, 12.54, P, 0.18)
            i.bar(0.78, 3.11, 4.32, 9.83, 11.92, S, 0)
            i.rib(0.91, 0.34, 11.91, 2.36, 0.33, 0, Dk)
            i.bar(0.59, 1.42, 1.61, 11.19, 11.88, M, 0)
    i.node = "mag"
    h = [0, 0, -4.97, -4.52, -5.34, -5.78][t]
    i.bar(0.96, -1.81, 1.12, h, -2.66, S, 0.21)
    i.bar(1.07, -2.02, 1.28, h - 0.29, h + 0.36, P, 0)
    if not i.lod and t >= 4:
        i.rib(1.07, -1.65, h + 0.6, 2.41, 0.52, 0.03, M)
        if t == 5:
            i.rib(1.09, -1.61, h + 1.39, 2.33, 0.44, 0.02, A)
    i.write(keep)


export(
    postern_ballistic,
    hasp_ballistic,
    mandrel_ballistic,
    wicket_ballistic,
    tenon_ballistic,
    gantry_ballistic,
)
