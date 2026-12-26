"""Build the selected military family in Blender with -- TEMP. Render the resulting fits in pairs."""

import sys, math
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from hand_technology import export, P, S, M, Dk, A
from military_technology import fit


def bastion_ballistic(i):
    # Keep all three turning tubes. Only the fixed cover hinges up.
    t = i.t
    i.bar(1.17, 13.63, 20.79, 8.92, [0, 0, 9.95, 10.27, 10.69, 10.13][t], P)
    i.build[-1][0] = "vent"
    i.node = "rotor"
    if not i.lod:
        for j in range(t - 1):
            y = 17.71 + 2.92 * j / max(t - 2, 1)
            i.tube(
                1.32, y, y + (0.75 if t == 2 else 0.38), 7.59, S if j % 2 == 0 else P
            )
    i.node = "mag"
    if t == 2:
        i.box(1.16, 4.18, -0.43, 4.78, 4.07, 4.98, S)
    elif t == 3:
        i.box(1.17, 4.14, 0.18, 4.17, 3.41, 5.09, P)
    else:
        i.box(1.16, 4.21, -0.47, 4.67, 3.68, 4.94, S)
        if not i.lod:
            for j in range(t):
                i.box(4.11, 4.36, 0.09 + j * 0.94, 0.52 + j * 0.94, 4.04, 8.39, M)
            if t == 5:
                i.box(4.15, 4.44, -0.26, 4.36, 5.97, 6.48, A)
    if not i.lod:
        i.node = "body"
        if t >= 3:
            i.bar(0.89, 7.77, 13.73, 10.89, 11.63, S)
            i.bar(0.79, 12.73, 13.81, 9.21, 11.32, P)
        if t >= 4:
            for y in (14.11, 16.43, 18.75):
                i.rib(1.38, y, 8.58, 0.66, 1.56, 0, M)
        # The spinning tubes remain visible between the moving ferrules.
        i.node = "rotor"
        for angle in (0, 2.094395, 4.18879):
            z = 7.59 + 0.73 * math.cos(angle)
            x = 0.73 * math.sin(angle)
            i.tube(0.56, 15.62, 16.44, z, M, x)
            if t == 2 or t == 3:
                i.tube(0.53, 20.83, 21.17, z, M, x)
        i.node = "body"
        if t == 2:
            i.bar(1.32, 13.9, 16.42, 9.44, 10.87, S)
            for y in (14.05, 15.44):
                i.rib(1.43, y, 8.86, 0.61, 1.78, 0, P)
        if t == 3:
            i.bar(1.3, 17.47, 19.82, 9.83, 11.11, P, 0.61)
        if t == 5:
            i.rib(1.39, 14.21, 9.36, 5.27, 0.49, 0, P)

    def keep(n, m, y, h, x, a, b, c, d):
        if i.lod and n == "mag" and c > 8.21:
            return None
        if n == "rotor":
            if b - a > 8 or m == "heat":
                return m + "@core"
            if a > 17.59 and b < 21.14:
                return None
        if n == "body" and a > 13.51 and b < 20.92 and c > 8.71 and d < 9.91:
            return None
        return m

    i.write(keep)


def redoubt_ballistic(i):
    # Belt-feed lid pivots clear of the raised carry handle.
    t = i.t
    i.node = "lid"
    if t == 2:
        i.bar(1.13, -2.62, -0.78, 9.43, 11.24, S)
    if t == 3:
        i.tube(0.93, -2.31, 0.19, 10.39, P)
    i.node = "body"
    if t >= 4:
        i.bar(0.89, 5.52, 11.26 if t == 4 else 14.24, 11.82, 12.83, P)
        i.bar(0.78, 5.64, 6.71, 9.12, 12.23, S, 0)
        i.bar(
            0.78,
            10.11 if t == 4 else 13.11,
            11.18 if t == 4 else 14.18,
            8.83,
            12.19,
            S,
            0,
        )
        if not i.lod:
            for j in range(3 if t == 4 else 5):
                i.bar(0.96, 7.01 + j * 1.17, 7.47 + j * 1.17, 11.66, 12.98, S, 0)
    if not i.lod:
        i.node = "lid"
        i.rib(1.21, -2.13, 9.19, 6.16, 0.49, 0, M)
    i.node = "barrel"
    if t == 2:
        i.tube(1.41, 12.09, 16.17, 7.63, P)
    if t == 3:
        i.tube(1.52, 15.39, 18.68, 7.63, S)
        i.tube(1.19, 19.37, 21.31, 7.63, P)
    if not i.lod:
        if t >= 4:
            i.rib(1.28, 12.43, 8.44, 9.64, 0.38, 0, M)
            for j in range(4 if t == 4 else 7):
                y = 13.21 + j * 8.03 / (3 if t == 4 else 6)
                i.tube(1.03, y, y + 0.48, 7.63, S if j % 2 == 0 else P)
            if t == 5:
                i.tube(1.22, 21.83, 22.69, 7.63, P)
                i.rib(1.18, 12.07, 6.54, 10.11, 0.46, 0, M)
        else:
            for y in (13.99, 15.41, 16.83, 18.25, 19.67, 21.09):
                i.tube(1.17, y, y + 0.61, 7.63, S)
    # Retain the tall T1 frame ahead of the heat shield.
    i.node = "body"
    i.bar(1.32, 16.48, 17.93, 5.89, 9.36, P, 0.31)
    if not i.lod:
        for y in (12.27, 13.52, 14.77):
            i.rib(1.31, y, 8.41, 0.78, 0.42, 0, Dk)
        i.rib(1.41, 16.57, 6.71, 1.18, 1.89, 0, S)
    fit(i, 11.59, 23.37, 7.63, 1.18, "bridge")


def glacis_ballistic(i):
    # Original sloping blast shield, now reinforced at its two edges.
    t = i.t
    i.cheek(3.07, 0.43, [(12.86, 2.17), (14.08, 2.17), (9.98, 12.42), (8.79, 12.42)], P)
    if t == 2:
        i.bar(2.99, 12.17, 14.24, 1.83, 3.12, S)
    elif t == 3:
        i.bar(2.99, 8.29, 10.74, 11.73, 13.58, P, 0.62)
    else:
        i.bar(2.91, 8.43, 10.37, 11.69, 13.11, S)
        if not i.lod:
            for j in range(t - 1):
                y = 9.01 + j * 1.12
                i.rib(3.19, y, 11.09 - 2.66 * j, 1.56, 0.52, -0.17, M)
            if t == 5:
                i.bar(2.96, 12.31, 14.49, 1.37, 2.81, P)
                i.rib(3.23, 12.59, 2.41, 0.49, 9.63, -3.92, A)
    if not i.lod:
        # Side feed box with the latch behind the shield.
        i.node = "mag"
        i.box(4.12, 4.31, 0.61, 3.82, 6, 7.53, S)
        for j in range(t):
            i.box(4.24, 4.38, 0.78 + 0.68 * j, 1.09 + 0.68 * j, 6.19, 7.31, M)
        i.node = "barrel"
        for j in range(t - 1):
            i.tube(
                1.18, 14.49 + j * 1.42, 15.07 + j * 1.42, 7.61, S if j % 2 == 0 else P
            )
        if t == 5:
            i.rib(1.33, 14.28, 8.19, 6.56, 0.48, 0, M)
    i.node = "body"
    i.bar(1.52, 18.85, 20.37, 5.42, 9.79, P, 0.34)
    fit(i, 12.67, 22.15, 7.61, 1.32, "rail")


def casemate_ballistic(i):
    # Drive drum with an offset latch and protective scallops around the front collar.
    t = i.t
    i.node = "mag"
    if not i.lod:
        i.pivot(3.58, 3.56, 6.71, 1.66 if t != 3 else 2.03, S, False)
        i.pivot(3.71, 3.56, 6.71, 0.74, P, False)
        for j in range(t):
            a = j * 2 * math.pi / t
            i.rib(
                3.82,
                3.32 + 1.21 * math.cos(a),
                6.44 + 1.21 * math.sin(a),
                0.55,
                0.54,
                0,
                M,
                False,
            )
    i.node = "body"
    if t == 2:
        i.bar(1.27, 7.33, 10.68, 8.59, 10.44, S)
    elif t == 3:
        i.tube(1.32, 7.44, 11.37, 9.65, P)
    else:
        i.bar(
            1.06,
            6.67,
            12.19 if t == 4 else 16.54,
            9.04,
            10.71 if t == 4 else 11.53,
            P,
            0.34,
        )
        if t == 5:
            i.bar(0.84, 9.31, 14.84, 11.36, 12.34, M)
            if not i.lod:
                i.rib(1.22, 10.22, 10.42, 4.49, 0.56, 0, S)
        if not i.lod:
            for j in range(t - 1):
                i.bar(1.16, 7.28 + 1.49 * j, 7.92 + 1.49 * j, 9.79, 11.29, S, 0)
    fit(
        i,
        10.48,
        17.18,
        7.41,
        1.62,
        "choke",
        custom=lambda n, m, y, h, x, a, b, c, d: (
            None if n == "mag" and not i.lod and 3.21 < x < 3.55 else m
        ),
    )


export(bastion_ballistic, redoubt_ballistic, glacis_ballistic, casemate_ballistic)
