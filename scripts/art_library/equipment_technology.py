"""Run blender --background --factory-startup --python-exit-code 1 --python scripts/art_library/equipment_technology.py -- TEMP
then node scripts/art_library/rifle_technology_icons.mjs TEMP medgun stun-gun (repeat for each pair)
"""

import math, sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from hand_technology import export, P, S, M, A, Dk


def medgun(i):
    # Paired application shoes cradle the existing light bars and dosing ring.
    t = i.t
    for sign in (-1, 1):
        z = 6.19 + sign * (2.19 if t != 3 else 2.31)
        surface = P + "@cover" if sign > 0 else P
        if t == 2:
            i.bar(1.26, 5.3, 11.99, z - 0.84, z + 0.84, surface, 0.44)
        elif t == 3:
            i.profile(
                [
                    (y, 6.19 + sign * d)
                    for y, d in [
                        (5.24, 1.6),
                        (9.97, 1.6),
                        (11.31, 0.79),
                        (12, 1.21),
                        (11.08, 2.63),
                        (9.13, 3.55),
                        (5.24, 3.55),
                    ]
                ],
                -1.35,
                1.35,
                surface,
            )
        else:
            i.bar(0.97, 5.23, 11.99, z - 0.56, z + 0.56, surface, 0.34)
            i.bar(1.42, 5.18, 7.6 if t == 4 else 6.85, z - 1.08, z + 1.08, S, 0)
        if not i.lod:
            i.rib(1.39, 7.04, z - 0.28, 3.83, 0.59, 0, M)
            i.bar(1.28, 10.68, 11.91, z - 0.83, z + 0.83, P, 0)
    i.node = "canister"
    if not i.lod:
        for j in range(t - 1):
            y = -1.49 + 4.68 * j / max(1, t - 2)
            i.tube(1.51, y, y + 0.33, 10.11, M)
        if t >= 4:
            i.bar(0.91, -1.79, 3.81, 11.31, 12.28 if t == 4 else 12.57, A, 0)
        if t == 5:
            i.bar(1.12, -1.92, 0.17, 11.96, 13.33, S, 0)

    def keep(n, m, y, h, x, a, b, c, d):
        if n == "body" and m == P and a > 5 and b > 11:
            return None
        if n == "canister" and m == A and not i.lod:
            return None
        return m

    if not i.lod:
        for y in (-2.51, 3.41):
            i.tube(1.63, y, y + 1.14, 10.11, A)
    i.write(keep, cooler=False)


def stun_gun(i):
    # Insulated top handle follows the arc of the charging drum. Keep the contacts.
    t = i.t
    if t == 2:
        i.bar(1.08, -1.68, 3.51, 9.13, 10.63, P + "@cover", 0.43)
    elif t == 3:
        i.tube(1.12, -2.61, 3.01, 10.05, S + "@cover")
        if not i.lod:
            for y in (-2.36, 1.63):
                i.tube(1.31, y, y + 0.89, 10.05, P)
    else:
        for y in (-1.81, 2.51):
            i.bar(0.82, y, y + 1.07, 9.07, 11.36 if t != 4 else 11.91, S, 0)
        i.bar(
            0.89,
            -1.64,
            3.47,
            10.73 if t != 4 else 11.32,
            11.82 if t != 4 else 12.38,
            P + "@cover",
        )
    for j in range(2 if i.lod else t + 1):
        y = 5.29 + 2.61 * j / (1 if i.lod else t)
        i.tube(
            [0, 0, 2.01, 1.81, 2.02, 1.88][t],
            y,
            y + (0.71 if t == 2 else 0.41),
            6.01,
            M if j % 2 == 0 else S,
        )
    if t >= 4 and not i.lod:
        i.rib(1.91, 5.33, 6.81, 3.11, 0.51, 0, P)
    if t == 5:
        if not i.lod:
            i.bar(0.97, -1.66, 3.46, 9.53, 10.12, M, 0)
            i.node = "cell"
            for y in (5.97, 7.54):
                i.bar(1.33, y, y + 0.45, 1.19, 3.76, S, 0)

    def keep(n, m, y, h, x, a, b, c, d):
        if n == "body" and (
            m == Dk and c > 9.28 and b - a > 4 or m == M and 5.2 < a < 8.37
        ):
            return None
        return m

    i.write(keep, cooler=False)


def grapple(i):
    # The ferrules surround the line between the original jaw pivots.
    t = i.t
    for j in range(2 if t == 2 else t):
        y = 7.91 + 6.26 * j / (t - 1)
        i.tube(
            1.61 if t in (2, 3) else 1.49,
            y,
            y + (0.92 if t == 2 else 0.44),
            6.91,
            M if j % 2 == 0 else S,
        )
    i.bar(
        0.97,
        5.36,
        15.71,
        8.93 if t <= 3 else 9.46,
        9.85 if t <= 3 else 10.41,
        P + "@cover",
        0.26,
    )
    if t == 2:
        i.bar(1.49, 6.03, 10.81, 3.38, 5.52, S, 0.53)
    if t == 3:
        i.tube(1.25, 7.38, 13.49, 9.51, S)
        if not i.lod:
            for y in (7.36, 12.24):
                i.tube(1.39, y, y + 1.16, 9.51, P)
    if t == 4:
        i.bar(1.25, 7.34, 12.85, 9.96, 11.59, S, 0.57)
    if t == 5:
        for y in (6.71, 12.44):
            i.bar(1.27, y, y + 2.11, 9.68, 11.79, S, 0)
        i.bar(0.86, 8.44, 12.78, 10.91, 11.48, M, 0)
    if t >= 4:
        for y in (5.47, 14.77):
            i.bar(1.03, y, y + 0.85, 8.07, 9.69, S, 0)
    if not i.lod:
        if t >= 3:
            i.rib(1.56, 6.31, 5.81, 9.14, 0.48, 0, S)
        if t == 5:
            for sign in (-1, 1):
                i.node = "jaw.upper" if sign > 0 else "jaw.lower"
                i.bar(1.31, 17.14, 18.12, 6.31 + sign * 2.01, 7.48 + sign * 2.01, M, 0)

    def keep(n, m, y, h, x, a, b, c, d):
        if (
            n == "body"
            and m in (Dk, S)
            and 7.91 < a < 14.41
            and b - a < 0.71
            and c > 5.12
            and d < 8.71
        ):
            return None
        return m

    i.write(keep, cooler=False)


def multi_tool(i):
    # Fit a stepped tool selector to the original spinning turret.
    t = i.t
    i.node = "turret"
    i.tube(2.54 if t != 3 else 2.92, 5.63, 7.24, 6.56, P + "@cover")
    if t >= 4:
        i.tube(2.76, 6.61, 7.12, 6.56, M)
    if not i.lod:
        for j in range(3):
            a = 2 * math.pi * j / 3
            z = 6.57 + 2.41 * math.cos(a)
            x = 2.41 * math.sin(a)
            i.tube(0.94, 6.81, 8.04 if t != 3 else 8.58, z, S, x)
            if t == 5:
                i.box(x - 0.79, x + 0.79, 7.69, 8.27, z - 0.79, z + 0.79, P)
    i.node = "body"
    i.bar(0.9, -1.51, 3.51, 9.13, 10.16, S, 0.39)
    if not i.lod:
        i.bar(2.17, 4.93, 5.73, 4.36, 8.7, M, 0)
    if t == 3:
        i.bar(1.03, 3.19, 5.23, 8.68, 11.51, P, 0.46)
    if t >= 4:
        i.node = "turret"
        if not i.lod:
            for j in range(3):
                a = 2 * math.pi * j / 3
                z = 6.57 + 2.41 * math.cos(a)
                x = 2.41 * math.sin(a)
                i.tube(0.88, 8.83, 10.09 if t == 4 else 10.51, z, P, x)

    def keep(n, m, y, h, x, a, b, c, d):
        if n == "turret" and a < 6.68 and b < 7.51:
            return None
        if n == "body" and (
            m == S
            and c > 9
            or m == M
            and a > 4.74
            or m == Dk
            and c > 4
            and b - a > 3.37
        ):
            return None
        return m

    i.write(keep, cooler=False)


def welder(i):
    # Cooling fins and the bottle mount follow the torch, clear of the flame.
    t = i.t
    i.bar(0.81, 9.33, 12.22, 7.81, 9.42 if t == 3 else 8.76, P + "@cover", 0.36)
    if t == 3:
        i.bar(0.68, 8.54, 11.48, 9.01, 10.33, S, 0.42)
    if t == 4:
        i.bar(0.81, 9.41, 11.42, 8.53, 9.68, M)
    if t == 5:
        i.bar(0.99, 9.71, 10.72, 8.51, 10.81, S, 0)
    for j in range(2 if i.lod else t + 1):
        y = 9.38 + 2.32 * j / (1 if i.lod else t)
        i.tube(
            1.42 if t < 4 else 1.61,
            y,
            y + (0.57 if t == 2 else 0.32),
            6.97,
            S if j % 2 == 0 else M,
        )
    i.node = "bottle"
    i.tube(1.24 if t != 3 else 1.52, 6.22, 11.03, 3.69, A)
    if t >= 4:
        i.bar(0.81, 6.33, 10.93, 1.24 if t == 5 else 2.14, 2.72, P, 0)
    if not i.lod:
        for y in (6.89, 9.76):
            i.tube(1.43, y, y + 0.53, 3.69, Dk)
        if t == 5:
            i.rib(1.49, 6.57, 3.44, 4.21, 0.48, 0, M)

    def keep(n, m, y, h, x, a, b, c, d):
        if n == "bottle" and m != M:
            return None
        if n == "body" and m == S and 9.42 < a < 11.95:
            return None
        return m

    i.write(keep, cooler=False)


def scanner(i):
    # Each deployable wing carries its own sensor bars.
    t = i.t
    for sign in (1, -1):
        i.node = "wing_r" if sign == 1 else "wing_l"
        i.profile(
            [(-2.44, 4.28), (3.48, 4.28), (3.48, 11.43), (2.6, 12.31), (-2.44, 12.31)],
            min(sign * 2.56, sign * 3.38),
            max(sign * 2.56, sign * 3.38),
            P + "@cover",
        )
        if not i.lod:
            for j in range(t + 1):
                z = 7.21 + 4.06 * j / t
                i.box(
                    min(sign * 3.32, sign * 3.66),
                    max(sign * 3.32, sign * 3.66),
                    -1.69,
                    2.94,
                    z,
                    z + 0.47,
                    Dk if j % 2 == 0 else M,
                )
    i.node = "body"
    i.bar(1.13, -1.71, 2.41, 12.61, 13.92, P)
    if t == 3:
        i.bar(1.23, 1.13, 3.64, 12.26, 14.52, S, 0.41)
    if not i.lod and t >= 3:
        i.tube(1.42, 4.58, 5.01, 8.18, P)
        if t == 5:
            i.tube(1.28, 5.19, 5.53, 8.18, M)
    if t >= 4:
        for y in (-1.74, 1.42):
            i.bar(1.26, y, y + 0.86, 12.83, 14.22 if t == 4 else 14.62, S, 0)

    def keep(n, m, y, h, x, a, b, c, d):
        if n.startswith("wing_") and m in (Dk, P):
            return None
        if n == "body" and (
            m == P and c > 12.31 or m == S and b < -2.53 and d - c > 7.3
        ):
            return None
        return m

    i.bar(2.2, -3.57, -2.71, 4.23, 12.62, S, 0)
    i.write(keep, cooler=False)


def sample_scanner(i):
    # Stepped sample channel with opposing probe tips. Leave the carousel untouched.
    t = i.t
    i.tube(1.66, 6.04, 7.11, 7.72, S + "@cover")
    for sign in (-1, 1):
        z = 7.72 + sign * [0, 0, 1.17, 1.82, 1.37, 1.93][t]
        i.bar(1.03, 6.93, 11.97, z - 0.61, z + 0.61, P, 0.39)
        if not i.lod:
            i.bar(1.12, 10.71, 11.99, z - 0.81, z + 0.81, M, 0)
            if t >= 4:
                i.rib(1.21, 7.14, z - 0.23, 3.71, 0.43, 0, S)
    i.bar(0.86, -1.34, 3.29, 10.63, 11.74, S, 0)
    if t == 4:
        i.bar(1.06, 2.87, 5.53, 10.62, 12.61, P, 0.44)
    if t == 5:
        i.bar(0.72, 6.13, 8.87, 9.56, 10.81, S, 0)

    def keep(n, m, y, h, x, a, b, c, d):
        if n == "body" and (
            m == P
            and a > 6.51
            or m == S
            and (a > 5.84 or c > 10.62)
            or m == Dk
            and 8.31 < a < 8.61
        ):
            return None
        return m

    i.write(keep, cooler=False)


export(medgun, stun_gun, grapple, multi_tool, welder, scanner, sample_scanner)
