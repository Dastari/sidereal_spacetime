"""Military pistols and grip-fed submachine gun.
Run in Blender with -- TEMP then run rifle_technology_icons.mjs per pair.
"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from hand_technology import export, P, S, M, A, Dk, E
from military_technology import sleeve


def slide(i, optic):
    # Independent slide. Keep the lens, muzzle block and illuminated rear notch.
    t = i.t
    rear, end, z, w = (-4.55, 6.61, 7.84, 1.23) if optic else (-4.27, 8.86, 7.42, 1.13)
    front = end - 5.82 if optic else end - 6.58

    def keep(n, m, y, h, x, y0, y1, z0, z1):
        if n == "slide" and m not in ("glass", E) and y0 < end - 0.28 and z0 < z + 1.68:
            return None
        if n == "body" and m == "heat":
            return m + "@core"
        if n == "mag" and m == P:
            return S if t in (2, 4) else P
        if n == "slide" and t in (2, 4) and m == S:
            return P
        return m

    i.node = i.vent_parent = "slide"
    # Hinged top bridge rides on the original slide. The hot bore stays in the frame.
    i.bar(w, rear, end, z - 1.63, z - 0.76, S if t in (2, 5) else P, 0.25)
    i.bar(
        w + 0.03, rear, front + 0.08, z - 0.83, z + 1.47, P if t in (2, 4) else S, 0.36
    )
    i.bar(w - 0.07, front, end, z + 0.77, z + 1.44, S if t == 2 else P, 0.18)
    i.build[-1][0] = "vent"
    if i.lod:
        if t == 2:
            i.bar(w + 0.12, front, end, z - 1.04, z - 0.09, S, 0)
        if t == 3:
            i.bar(w + 0.12, front, front + 1.26, z - 1.06, z + 0.97, A, 0)
        if t >= 4:
            i.bar(
                w + 0.08,
                front + 0.33,
                end - 0.27,
                z - 0.94,
                z - 0.58,
                A if t == 4 else P,
                0,
            )
        if t == 5:
            i.bar(w + 0.22, rear + 0.64, front - 0.47, z - 0.21, z + 0.32, A, 0)
    else:
        if t == 2:
            i.rib(w + 0.14, front, z - 0.95, end - front - 0.28, 0.95, 0.24, S)
            for y in (front + 0.35, end - 1.13):
                i.bar(w + 0.24, y, y + 0.67, z - 1.47, z + 1.27, P)
        elif t == 3:
            i.cheek(
                w + 0.15,
                0.38,
                [
                    (front - 0.84, z - 1.1),
                    (front + 1.66, z - 1.1),
                    (front + 2.29, z + 0.76),
                    (end - 0.32, z + 0.76),
                    (end, z + 1.15),
                    (front - 0.84, z + 1.15),
                ],
                P,
            )
            i.pivot(w + 0.32, front + 0.61, z, 0.67, A)
        elif t == 4:
            # Mill the ejection window out from below the full length sight rib.
            for y in (front + 0.06, end - 0.87):
                i.bar(w + 0.12, y, y + 0.83, z - 1.16, z + 1.21, S)
            i.rib(w + 0.12, front + 0.67, z - 0.89, end - front - 1.51, 0.49, 0.09, A)
            if optic:
                i.bar(0.84, -2.61, 0.13, z + 1.32, z + 1.85, S)
            else:
                i.rib(
                    w + 0.21, rear + 0.31, z - 0.36, front - rear - 0.81, 0.89, 0.26, S
                )
        else:
            if optic:
                # Feed bridge and collar protect the opening directly in front of the sight.
                i.tube(1.19, front + 0.32, front + 1.19, z, A)
                i.tube(1.11, end - 1.57, end - 0.82, z, M)
                i.cheek(
                    w + 0.21,
                    0.33,
                    [
                        (front - 0.44, z - 1.29),
                        (front + 1.35, z - 1.29),
                        (front + 2.25, z + 0.91),
                        (front + 1.59, z + 0.91),
                    ],
                    P,
                )
                i.bar(0.95, -2.86, 0.46, z + 1.34, z + 1.84, P)
            else:
                for y in (front + 0.16, end - 1.21):
                    i.tube(1.16, y, y + 0.82, z, A)
                for dz in (-0.83, 0.81):
                    i.rib(
                        w + 0.17,
                        front - 0.24,
                        z + dz - 0.2,
                        end - front + 0.29,
                        0.45,
                        0,
                        P,
                    )
            i.rib(w + 0.09, rear + 0.39, z - 0.74, front - rear - 0.91, 1.71, 0.48, P)
            i.rib(w + 0.18, rear + 0.81, z - 0.24, front - rear - 1.77, 0.56, 0.19, A)
    i.write(keep)


def postern_ballistic(i):
    slide(i, False)


def hasp_ballistic(i):
    slide(i, True)


def pocket(i, style, a, b, z, r, plate):
    t = i.t
    node = "body" if style == "catch" else "barrel"

    def keep(n, m, y, h, x, y0, y1, z0, z1):
        if (
            n == node
            and m not in (E, "heat", "glass")
            and y0 > a - 0.36
            and y1 < b + 0.39
            and z0 > z - 1.92
            and z1 < z + 2.14
        ):
            return None
        if (
            n == "body"
            and y0 > a - 1.08
            and y1 < b + 0.4
            and z0 > z - 2.12
            and z1 < z + 2.33
            and m in (P, S, A)
        ):
            return None
        if (
            n == "body"
            and x > 1.02
            and y1 < a + 0.21
            and z0 > 5
            and z1 < z + 2.38
            and m in (P, S, A)
            and y > plate - 3.5
            and y < plate + 3.8
        ):
            return None
        if n in ("bolt", "hammer") and t >= 4 and m in (S, P):
            return A
        if n == "mag" and h < 0 and m == P:
            return S if t < 4 else P
        if n == "cylinder" and m in (S, P):
            return P if t in (2, 4) else M
        return m

    i.node = i.vent_parent = node
    sleeve(i, a, b, z, r, style)
    i.node = "body"
    h = 7.32 if style == "drum" else z
    if i.lod:
        if style not in ("catch", "drum"):
            i.bar(
                1.26,
                plate - 1.92,
                plate + 1.92,
                h - 0.8,
                h + 0.87,
                P if t in (2, 4) else S,
                0,
            )
            if t >= 4:
                i.bar(
                    1.38,
                    plate - 1.34,
                    plate + 1.23,
                    h - 0.37,
                    h + 0.36,
                    A if t == 5 else M,
                    0,
                )
            if t == 5 and style == "rail":
                for y in (plate - 1.97, plate + 1.39):
                    i.bar(1.51, y, y + 0.53, h - 0.89, h + 0.91, A, 0)
    elif t == 2:
        i.rib(1.37, plate - 2.07, h - 1.12, 3.84, 2.18, 0.42, P)
        i.rib(1.44, plate - 1.43, h - 0.36, 2.92, 0.67, 0.07, S)
    elif t == 3:
        i.cheek(
            1.41,
            0.41,
            [
                (plate - 2.29, h - 0.98),
                (plate + 0.92, h - 0.98),
                (plate + 2.17, h + 0.11),
                (plate + 1.09, h + 1.21),
                (plate - 1.78, h + 1.21),
            ],
            P,
        )
        i.pivot(1.54, plate + 0.55, h, 0.67, S)
    elif style == "drum":
        i.rib(1.31, plate - 1.82, h - 1.05, 3.34, 2.49, 0.24, P)
        i.pivot(1.48, plate + 0.44, h, 1.03, S)
        if t == 5:
            i.pivot(1.59, plate + 0.44, h, 0.58, A)
            i.rib(1.21, 2.24, 9.49, 4.01, 0.59, 0.11, M)
    elif style == "catch":
        i.rib(1.27, plate - 2.29, h - 0.92, 4.27, 1.89, 0.26, S)
        i.rib(1.43, plate - 1.95, h - 0.8, 3.44, 0.52, 0.28, A)
        if t == 5:
            i.bar(1.47, plate - 1.62, plate - 0.73, h - 0.23, h + 0.74, P, 0)
            i.rib(1.45, plate - 0.44, h + 0.1, 2.1, 0.59, 0.26, P)
    elif style == "rail":
        for v in [-0.87, 0.64]:
            i.rib(1.43, plate - 2.47, h + v, 4.87, 0.46, 0.19, P)
        i.rib(1.36, plate - 1.8, h - 0.34, 3.49, 0.68, 0.08, M)
        if t == 5:
            for y in (plate - 2.4, plate + 1.4):
                i.rib(1.52, y, h - 0.93, 0.82, 2.11, 0, A)
    else:
        i.rib(1.39, plate - 2.19, h - 1.14, 4.29, 2.24, 0.27, P)
        i.rib(1.48, plate - 1.8, h - 0.82, 3.53, 1.49, 0.16, S)
        if t == 5:
            i.rib(1.55, plate - 1.41, h - 0.41, 1.67, 0.68, 0.28, A)
            i.pivot(1.56, plate + 1.17, h, 0.46, M)
    i.write(keep)


def wicket_ballistic(i):
    pocket(i, "catch", 4.69, 10.05, 7.09, 0.98, 0.42)


def mandrel_ballistic(i):
    pocket(i, "drum", 6.48, 11.32, 6.5, 1.08, -0.91)


def tenon_ballistic(i):
    pocket(i, "hammer", 9.76, 14.65, 7.4, 1.09, 3.32)


def gantry_ballistic(i):
    pocket(i, "rail", 8.52, 14.93, 7.3, 1.23, 1.91)


export(
    postern_ballistic,
    hasp_ballistic,
    mandrel_ballistic,
    wicket_ballistic,
    tenon_ballistic,
    gantry_ballistic,
)
