"""Build the selected military family in Blender with -- TEMP. Render the resulting fits in pairs."""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from hand_technology import export, P, S, M, Dk, A
from military_technology import fit


def stockade_ballistic(i):
    # Exposed feed ahead of the breech, protected by split guide lips.
    t = i.t
    if t == 2:
        i.bar(1.08, 6.73, 10.1, 9.27, 10.51, S)
    elif t == 3:
        for y in (6.67, 10.91):
            i.bar(1.27, y, y + 1.13, 8.88, 11.64, P, 0.39)
        if not i.lod:
            i.tube(0.51, 7.32, 11.48, 10.73, M)
    else:
        i.bar(0.78, 5.44, 13.53, 9.55, 10.61 if t == 4 else 11.03, P)
        if t == 5:
            i.bar(0.74, 6.18, 8.51, 10.91, 12.03, S, 0)
    if not i.lod:
        i.rib(1.37, 6.54, 6.68, 6.71, 0.46, 0, M)
        if t >= 3:
            for k in range(t - 1):
                i.rib(1.42, 7.1 + k * 1.38, 7.17, 0.46, 1.46, 0, A)
        if t == 5:
            i.rib(1.01, 6.7, 10.01, 5.86, 0.48, 0, S)
    fit(i, 13.32, 20.68, 7.6, 1.23, "rail")


def escarp_ballistic(i):
    # Wedge stock with an adjustable cheek piece. Raised comb on the long sight line.
    t = i.t
    if t == 2:
        i.bar(1.18, -7.84, -3.61, 8.96, 10.37, S)
    elif t == 3:
        i.bar(1.17, -7.71, -2.69, 9.03, 10.88, P, 0.83)
    else:
        i.bar(1.09, -7.91, -2.65, 10.31, 11.44 if t == 4 else 11.91, P, 0)
        i.bar(0.93, -7.47, -6.21, 9.18, 10.69, S, 0)
        i.bar(0.93, -4.64, -3.38, 9.18, 10.69, S, 0)
    if not i.lod:
        i.rib(1.32, -7.36, 7.43, 3.25, 0.51, 0.8, M)
        if t == 5:
            i.tube(0.87, -3.06, 0.56, 12.79, S)
            i.tube(1.06, -3.18, -2.41, 12.79, P)
            i.tube(0.69, -3.23, -3.11, 12.79, "glass")
    fit(i, 12.84, 20.25, 7.64, 1.21, "choke")


def abutment_ballistic(i):
    # Ejectable side drum, concentric hubs and captive winding lever.
    t = i.t
    i.node = "mag"
    r = [0, 0, 1.4, 1.83, 2.04, 2.18][t]
    if i.lod:
        if t != 3:
            i.box(2.87, 3.14, 4.11 - r, 4.11 + r, 6.5 - r, 6.5 + r, S)
    else:
        i.pivot(3.18, 4.11, 6.5, r, S, False)
        i.pivot(3.31, 4.11, 6.5, r - 0.55, P, False)
        if t >= 4 and not i.lod:
            i.rib(3.42, 2.26, 6.23, 3.68, 0.52, 0, M, False)
    i.node = "body"
    if t == 2:
        if not i.lod:
            i.bar(0.86, 7.34, 9.89, 8.81, 9.87, S)
    elif t == 3:
        i.tube(1.23, 7.16, 11.39, 9.67, P)
    else:
        i.tube(1.08, 4.28, 7.1 if t == 4 else 9.84, 12.79, P)
        if not i.lod:
            i.bar(
                0.69,
                7 if t == 4 else 9.74,
                7.25 if t == 4 else 10,
                12.11,
                13.47,
                "glass",
                0,
            )
    fit(i, 12.03, 20.56, 7.8, 1.28, "rail")


def cairn_ballistic(i):
    # The stationary suppressor surrounds the short original reciprocating tip.
    t = i.t
    i.tube(0.97, 6.38, 22.1, 7.83, M + "@core")
    i.bar(1.16, 6.61, 21.26, 8.57, 9.43 if t != 3 else 10.33, P, 0)
    i.build[-1][0] = "vent"
    i.bar(1.05, 6.64, 21.21, 6.05 if t != 2 else 5.64, 7.08, S, 0)
    if not i.lod:
        if t == 2:
            for a in [7.23, 15.81]:
                i.tube(1.47, a, a + 4.31, 7.83, P)
        elif t == 3:
            i.tube(1.66, 7.13, 14.24, 7.83, S)
            i.tube(1.36, 15.37, 19.74, 7.83, P)
        else:
            for j in range(3 if t == 4 else 5):
                a = 7.27 + j * (5.36 if t == 4 else 2.97)
                i.tube(1.46, a, a + (1.84 if t == 4 else 0.89), 7.83, P)
            i.rib(1.53, 7.43, 8.07, 12.95, 0.4, 0, S)
    else:
        i.tube(1.38, 7.24, 19.81 if t == 2 else 13.36 if t == 3 else 10.28, 7.83, P)

    def keep(n, m, y, h, x, a, b, c, d):
        if (
            n == "body"
            and a > 6.31
            and b < 22.78
            and c > 5.45
            and d < 10.24
            and m not in (A, "emit_a", "heat")
        ):
            return None
        return m

    i.write(keep)


def palisade_ballistic(i):
    # Preserve the crossed ties of the original truss and deepen the chassis.
    t = i.t
    if t == 2:
        i.bar(1.19, 8.86, 15.37, 9.07, 10.38, S)
    elif t == 3:
        for y in (8.39, 15.47):
            i.bar(1.14, y, y + 0.87, 9.15, 11.61, S, 0.32)
        i.bar(0.84, 8.48, 16.28, 11.08, 11.94, P)
        if not i.lod:
            for j in range(6):
                i.bar(1.06, 9.45 + j * 0.94, 9.86 + j * 0.94, 11.35, 12.24, S, 0)
    else:
        i.tube(0.91, 7.11, 10.64 if t == 4 else 13.79, 12.81, S)
        i.tube(1.26, 9.32 if t == 4 else 12.41, 11.47 if t == 4 else 15.22, 12.81, P)
        if not i.lod:
            i.tube(
                0.83,
                11.43 if t == 4 else 15.17,
                11.61 if t == 4 else 15.34,
                12.81,
                "glass",
            )
            if t == 5:
                for j in range(4):
                    i.tube(1.05, 8.64 + j * 0.9, 8.99 + j * 0.9, 12.81, M)
    for z in (5.91, 8.96):
        i.bar(1.36, 6.86, 20.31, z, z + 0.54, P)
    for j in range(2 if i.lod else 5):
        y = 7.13 + j * (6.08 if i.lod else 2.51)
        span = 5.92 if i.lod else 2.49
        if i.lod:
            i.rib(1.42, y, 6.34, 0.57, 2.74, span, S, False, d=2.84)
        else:
            i.rib(1.47, y, 6.34, 0.41, 2.74, span, S)
            i.rib(1.51, y + span, 6.34, 0.41, 2.74, -span, S)
            if t >= 4:
                i.pivot(1.61, y + span * 0.5 + 0.21, 7.71, 0.36, M)
    fit(i, 6.87, 24.45, 7.71, 1.29, "rib")


def parapet_ballistic(i):
    # The square teeth above the truss become a graduated sight support.
    t = i.t
    if t == 2:
        i.bar(0.87, 7.63, 14.62, 9.74, 10.88, S)
    elif t == 3:
        for y in (8.37, 12.76):
            i.bar(1.21, y, y + 2.32, 9.49, 11.62, P, 0.72)
        if not i.lod:
            i.tube(0.47, 10.37, 13.17, 10.82, M)
    else:
        i.bar(0.93, 7.23, 17.45, 10.26, 11.11, P)
        i.bar(0.82, 8.26, 10.19 if t == 4 else 14.21, 10.86, 12.32, S)
        if not i.lod:
            for j in range(t - 1):
                i.rib(1.06, 8.05 + 2.23 * j, 9.21, 0.87, 1.51, 0, M)
            if t == 5:
                i.rib(1.1, 8.73, 11.26, 4.88, 0.46, 0, P)
    fit(i, 15.46, 25.26, 7.83, 1.21, "bridge")


def merlon_ballistic(i):
    # The breech shoe rides on the original linked sled.
    t = i.t
    i.node = "sled"
    if t == 2:
        i.bar(1.33, 9.27, 12.27, 8.49, 10.24, S)
    elif t == 3:
        i.bar(1.34, 9.33, 11.54, 8.34, 10.67, P)
        i.tube(0.96, 10.36, 14.35, 10.03, S)
        if not i.lod:
            i.tube(1.08, 13.76, 14.53, 10.03, P)
    else:
        i.bar(1.32, 9.27, 11.63, 8.13, 11.22, P, 0)
        i.tube(0.72, 11.24, 16.37 if t == 4 else 19.96, 10.19, M)
        if not i.lod:
            for j in range(2 if t == 4 else 4):
                y = 12.29 + 2.16 * j
                i.tube(0.97, y, y + 0.89, 10.19, P)
    if not i.lod:
        i.pivot(1.44, 10.51, 8.06, 0.83, S)
    fit(i, 9.16, 23.7, 7.59, 1.32, "rail")


def embrasure_ballistic(i):
    # Cartridge carriage and block release stay on separate original clips.
    t = i.t
    i.node = "mag"
    i.box(1.18, 1.87, 1.29, 6.08, 3.68 if t == 2 else 3.26, 4.47, S if t <= 3 else P)
    if not i.lod:
        for j in range(5):
            i.box(1.72, 1.94, 1.52 + j * 0.93, 1.88 + j * 0.93, 3.87, 4.99, M)
    i.node = "block"
    if t == 2:
        i.bar(1.2, -0.56, 1.39, 7.71, 9.51, S)
    elif t == 3:
        i.bar(1.18, -1.47, 0.93, 7.63, 9.34, P, 0.49)
        i.tube(0.74, -3.32, -0.34, 9.16, S)
    else:
        i.bar(1.22, -2.34, 1.18, 8.18, 9.77, P)
        if t == 5:
            i.bar(1.14, -5.04, -1.87, 9.13, 10.52, S)
    fit(i, 6.31, 22.14, 7.77, 1.31, "choke")


export(
    stockade_ballistic,
    escarp_ballistic,
    abutment_ballistic,
    cairn_ballistic,
    palisade_ballistic,
    parapet_ballistic,
    merlon_ballistic,
    embrasure_ballistic,
)
