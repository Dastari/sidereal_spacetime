"""Build the selected military family in Blender with -- TEMP. Render the resulting fits in pairs."""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from hand_technology import export, P, S, M, Dk, A
from military_technology import fit


def drover_ballistic(i):
    # Longitudinal magazine, from a crimped can to a splined spindle on open runners.
    t = i.t
    i.node = "mag"
    i.tube([0, 0, 1.13, 1.27, 0.89, 0.69][t], 4.73, 13.24, 5.32, P if t < 4 else M)
    if not i.lod:
        i.tube(1.17, 12.61, 13.53, 5.32, S)
        for j in range([0, 0, 3, 2, 4, 6][t]):
            y = 5.07 + j * 7.12 / ([0, 0, 3, 2, 4, 6][t] - 1)
            i.tube(
                [0, 0, 1.24, 1.36, 1.07, 1.12][t],
                y,
                y + (0.38 if t != 3 else 0.73),
                5.32,
                S if t < 4 else P,
            )
        if t == 3:
            i.rib(1.36, 6.17, 5.03, 5.7, 0.55, 0.31, S)
    if t >= 4:
        i.bar(0.8, 4.8, 13.22, 3.76, 4.55, P)
        if not i.lod:
            i.rib(1.19, 4.93, 5.72, 7.87, 0.45, 0.09, S)
            if t == 5:
                i.rib(1.2, 5.19, 4.44, 7.63, 0.26, 0.12, A)
    # Folding cheek rest and rear aperture ride the existing hinge.
    i.node = "stock"
    if t == 2:
        i.bar(0.75, -7.87, -4.64, 7.69, 9.31, S, 0.32)
    elif t == 3:
        i.profile(
            [(-7.95, 7.88), (-4.4, 7.88), (-4.4, 9.01), (-6.51, 10.46), (-7.95, 10.46)],
            -0.79,
            0.79,
            P,
        )
    else:
        i.bar(0.76, -7.8, -4.75, 8.55, 9.57, P)
        if not i.lod:
            i.rib(0.92, -7.62, 8.03, 2.91, 0.59, 0.28, M)
    i.node = "body"
    if t >= 4:
        i.tube(0.94, -0.08, 4.28 if t == 4 else 6.06, 10.71, S)
        if not i.lod:
            i.tube(1.15, -0.3, 0.68, 10.71, P)
            if t == 5:
                i.tube(1.37, 4.13, 5.94, 10.71, P)
    fit(i, 8.85, 14.22, 7.5, 1.08, "rib", replace=("mag",))


def turnstile_ballistic(i):
    # A top-loading cassette. The tail catch moves with the cassette when ejected.
    t = i.t
    i.node = "mag"
    i.bar(
        1.01,
        -2.68,
        6.26,
        9.17,
        [0, 0, 10.87, 10.21, 10.11, 10.45][t],
        S if t in (2, 5) else P,
        0.36,
    )
    if t == 3:
        i.profile(
            [(-2.65, 9.9), (3.36, 9.9), (1.78, 11.24), (-1.52, 11.24)], -1.05, 1.05, P
        )
    if t >= 4:
        i.bar(0.84, -2.51, 6.02, 10.84, 11.3 if t == 4 else 11.74, P)
        if i.lod:
            for y in (-2.26, 5.09):
                i.bar(0.76, y, y + 0.83, 9.95, 11.01, S, 0)
    if not i.lod:
        i.rib(1.1, -2.2, 9.58, 7.88, 0.32, 0, M)
        for j in range(3 if t == 2 else 5):
            y = -1.76 + j * (2.84 if t == 2 else 1.65)
            i.bar(
                1.16,
                y,
                y + 0.42,
                9.34,
                10.99 if t in (2, 4) else 10.49 if t == 3 else 11.14,
                P if t != 3 else S,
                0,
            )
        if t >= 4:
            i.bar(1.11, -2.84, -1.83, 9.2, 11.57, S)
        if t == 5:
            i.rib(1.18, 2.13, 10.31, 3.38, 0.37, 0, A)
    fit(i, 8.79, 13.95, 7.5, 1.03, "rail", replace=("mag",))


def outrider_ballistic(i):
    # Raked magazine changes from a straight shoe to a curved twin-wall feed.
    t = i.t
    i.node = "mag"
    toe = [0, 0, 4.86, 5.61, 5.04, 6.23][t]
    i.profile(
        [
            (3.85, 4.1),
            (4.33, 0.76),
            (toe, -1.99),
            (toe + 2.27, -1.99),
            (6.65, 0.74),
            (5.97, 4.1),
        ],
        -0.85,
        0.85,
        P,
    )
    if not i.lod:
        i.bar(0.98, toe - 0.21, toe + 2.52, -2.28, -1.49, S, 0.22)
        i.rib(0.92, 4.77, 0.45, 0.54, 2.62, -0.46, S)
        for k in range(t - 1):
            i.rib(
                0.96,
                5.23 - 0.1 * k,
                0.63 + 0.66 * k,
                0.77,
                0.32,
                -0.09,
                M if t != 5 else A,
            )
    if t >= 4:
        i.rib(1.01, toe + 0.37, -1.52, 1.22, 0.56, 0.08, M)
    i.node = "body"
    # Protect the reflex lens with cast ears, then a cantilevered forward shade.
    if t == 2:
        i.bar(1.06, 1.09, 4.21, 11.81, 12.42, P)
    elif t == 3:
        i.profile(
            [(1.79, 11.71), (4.62, 11.71), (5.36, 12.47), (3.12, 12.96), (1.79, 12.52)],
            -0.99,
            0.99,
            P,
        )
    else:
        i.tube(0.98, 2.31, 6.58 if t == 4 else 8.63, 10.87, S)
        i.bar(0.94, 3.34, 5.52 if t == 4 else 7.74, 11.63, 12.27, P)
        if not i.lod:
            i.tube(
                0.76, 6.59 if t == 4 else 8.61, 6.73 if t == 4 else 8.75, 10.87, "glass"
            )
            i.tube(1.17, 5.57 if t == 4 else 7.02, 6.61 if t == 4 else 8.63, 10.87, P)
            if t == 5:
                for y in [4.1, 4.8, 5.5]:
                    i.tube(1.03, y, y + 0.28, 10.87, M)
    fit(i, 10.87, 17.19, 7.46, 1.21, "bridge", replace=("mag",))


def sally_ballistic(i):
    # Telescoping return housing above the grip. Keep the whole grip and its feed.
    t = i.t
    if t == 2:
        i.bar(1.18, -4.14, -0.18, 9.03, 10.24, S, 0.39)
    elif t == 3:
        i.profile(
            [
                (-4.1, 8.71),
                (-0.36, 8.71),
                (-1.22, 10.14),
                (-3.59, 11.21),
                (-4.1, 10.94),
            ],
            -1.11,
            1.11,
            P,
        )
    else:
        i.tube(1.01, -5.43, -0.21, 9.67, S)
        if t == 5:
            i.bar(0.58, -4.83, 3.31, 11.46, 12.16, P)
            i.bar(0.61, -4.83, -3.95, 10.33, 11.73, S, 0)
        if not i.lod:
            i.bar(0.89, -4.14, -0.39, 10.24, 11.12, P)
            if t == 5:
                i.tube(1.19, -5.51, -4.6, 9.67, P)
                i.rib(1.14, -4.68, 9.46, 4.22, 0.38, 0, M)
    fit(i, 8.65, 14.32, 8, 1.06, "choke")


def culvert_ballistic(i):
    # Reverse arch over the two existing hand stops.
    t = i.t
    if t == 2:
        i.bar(1.27, 7.38, 12.89, 8.45, 9.97, S, 0.34)
    elif t == 3:
        i.profile(
            [(6.92, 8.63), (13.13, 8.63), (13.13, 9.36), (8.19, 10.63), (6.92, 10.63)],
            -1.22,
            1.22,
            P,
        )
    else:
        i.bar(0.93, 6.81, 13.96, 10.41, 11.32 if t == 5 else 10.91, P)
        for y in (7.03, 12.02):
            i.bar(1.02, y, y + 1.13, 8.31, 10.67, S, 0)
        if t == 5 and not i.lod:
            i.tube(0.43, 7.78, 12.31, 9.74, M)
            for y in (8.11, 9.31, 10.51):
                i.tube(0.62, y, y + 0.41, 9.74, P)
        elif t == 4 and not i.lod:
            i.bar(0.91, 7.87, 12.92, 9.25, 9.79, M)
    fit(i, 13.1, 18.07, 7.6, 1.19, "rail")


def traverse_ballistic(i):
    # Indexing dial and rear feed. Keep the original moving handwheel on its axle.
    t = i.t
    i.node = "mag"
    lip = [0, 0, 2.9, 2.31, 2.78, 2.05][t]
    i.bar(1.02, -7.63, -4.54, lip, 4.31, P if t in (2, 4) else S, 0.37)
    if not i.lod:
        i.bar(1.09, -7.91, -4.37, lip - 0.21, lip + 0.41, M)
        if t >= 4:
            i.rib(1.15, -7.29, lip + 0.56, 1.87, 0.49, 0, A)
        i.node = "dial"
        i.pivot(1.56, 2.72, 7.62, [0, 0, 0.95, 1.14, 1.35, 1.43][t], S, False)
        i.pivot(1.73, 2.72, 7.62, 0.62, P, False)
        if t >= 4:
            i.rib(1.89, 2.55, 6.43, 0.34, 2.32, 0, M, False)
    i.node = "body"
    # Armoured range hood about the same optical axis, linked to the dial.
    if t == 3 and not i.lod:
        i.tube(0.84, 7.32, 7.43, 12.81, "glass")
    if t == 2:
        i.bar(1.05, 2.91, 5.16, 13.31, 14.17, P)
    elif t == 3:
        i.tube(1.18, 4.5, 7.37, 12.81, P)
    else:
        i.tube(0.86, -2.53, 0.53, 12.81, S)
        i.tube(1.19, 4.21, 6.23 if t == 4 else 8.61, 12.81, P)
        if not i.lod:
            i.tube(
                0.86, 6.21 if t == 4 else 8.59, 6.32 if t == 4 else 8.71, 12.81, "glass"
            )
            i.tube(1.02, -2.52, -1.26, 12.81, P)
            i.rib(1.18, 3.79, 12.74, 1.97 if t == 4 else 3.34, 0.34, 0, M)
            if t == 5:
                for y in (6, 6.72, 7.44):
                    i.tube(1.29, y, y + 0.32, 12.81, S)
    fit(i, 10.51, 17.49, 7.46, 1.24, "bridge")


export(
    drover_ballistic,
    turnstile_ballistic,
    outrider_ballistic,
    sally_ballistic,
    culvert_ballistic,
    traverse_ballistic,
)
