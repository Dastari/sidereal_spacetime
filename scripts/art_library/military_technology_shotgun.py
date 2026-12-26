"""Build the selected military family in Blender with -- TEMP. Render the resulting fits in pairs."""

import sys, math
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from hand_technology import export, P, S, M, Dk, A
from military_technology import fit


def bulkhead_ballistic(i):
    # Pump shoes and thumb stops all move on the original action.
    t = i.t
    i.node = "pump"
    i.bar(1.28, 8.22, 13.46, 4.82 if t == 2 else 5.15, 6.85, P if t != 2 else S, 0.45)
    if t == 3:
        for y in (8.24, 12.21):
            i.bar(1.46, y, y + 1.18, 4.01, 6.36, P, 0.48)
    if t >= 4:
        i.bar(0.92, 8.48, 10.13 if t == 4 else 11.92, 3.77, 5.37, S)
        if t == 5:
            i.bar(1.16, 8.52, 13.28, 3.66, 4.11, P)
    if not i.lod:
        i.rib(1.33, 8.57, 5.51, 4.51, 0.46, 0, M)
        for j in range(t + 1):
            i.rib(1.41, 8.53 + 4.11 * j / t, 5.11, 0.39, 1.13, 0, P if t == 2 else S)
    fit(
        i,
        7.95,
        17.83,
        8.18,
        1.14,
        "rib",
        custom=lambda n, m, y, h, x, a, b, c, d: (
            None if n == "pump" and b - a > 4.51 else m
        ),
    )


def sluice_ballistic(i):
    # Side-by-side tubes and their latch tip forward as one.
    t = i.t
    i.node = i.vent_parent = "break"
    for x in (-0.84, 0.84):
        i.tube(0.72, 4.78, 14.61, 7.96, M + "@core", x)
    i.bar(1.32, 6.11, 12.56, 8.59, 9.63 if t != 3 else 10.92, P)
    i.build[-1][0] = "vent"
    if t == 2:
        i.bar(1.73, 6.41, 8.68, 6.91, 8.95, S, 0.41)
        i.bar(1.48, 6.48, 9.41, 4.13, 5.77, S, 0.46)
    elif t == 3:
        i.bar(1.72, 8.17, 10.21, 6.68, 9.09, P, 0.72)
    else:
        i.bar(0.86, 6.32, 8.64 if t == 4 else 11.21, 9.46, 10.69, S)
        i.bar(1.24, 8.91, 12.53, 4.66, 5.73, P)
        if t == 5 and not i.lod:
            for y in (6.55, 7.77, 8.99, 10.21):
                i.rib(1.44, y, 5.1, 0.54, 1.68, 0, M)
        if t == 5:
            i.bar(0.67, 5.83, 7.57, 9.64, 11.07, P)
    if not i.lod:
        for j in range(t):
            y = 6.2 + 4.91 * j / (t - 1)
            i.bar(1.77, y, y + 0.43, 7.12, 8.96, S if t >= 4 else P, 0)
        if t >= 4:
            i.rib(1.85, 6.18, 7.69, 5.52, 0.43, 0, P)

    def keep(n, m, y, h, x, a, b, c, d):
        if n == "break":
            if m == "heat":
                return m + "@core"
            if a < 5 and b > 14:
                return None
            if a > 10.61 and b < 13.36 and m == S:
                return None
            if a > 6.53 and b < 13.19 and c > 8.51:
                return None
        return m

    i.write(keep)


def portcullis_ballistic(i):
    # Sliding armoured gates across the slotted magazine guard.
    t = i.t
    if t == 2:
        i.bar(1.48, 8.36, 10.68, 5.77, 10.04, S, 0.39)
    elif t == 3:
        for y in ((8.43,) if i.lod else (7.81, 13.89)):
            i.bar(1.52, y, y + 1.08, 5.43, 10.68, P, 0.45)
    else:
        i.bar(
            0.97, 7.53, 17.03, 8.96 if i.lod else 10.15, 11.18 if t == 5 else 10.69, P
        )
        if not i.lod:
            for y in [7.51, 15.89]:
                i.bar(1.12, y, y + 1, 8.81, 10.44, S, 0)
    if not i.lod:
        for j in range(3 if t <= 3 else t):
            y = 8.37 + 7.29 * j / (max(t, 3) - 1)
            i.rib(1.55, y, 5.88, 0.64, 3.83, 0, P)
        if t == 5:
            i.rib(1.63, 8.33, 6.16, 8, 0.51, 0, M)
    fit(i, 7.54, 17.92, 7.83, 1.25, "rail")


def buttress_ballistic(i):
    # Vertical pair, held apart by precision webs behind the original nose piece.
    t = i.t
    i.node = i.vent_parent = "barrel"
    for z in (7.12, 8.86):
        i.tube(0.71, 7.04, 21.41, z, M + "@core")
    i.bar(
        1.12,
        7.68,
        19.79 if t != 3 else 15.67,
        9.38,
        [0, 0, 10.82, 11.33, 10.92, 11.09][t],
        P,
    )
    i.build[-1][0] = "vent"
    if t == 2:
        i.bar(1.49, 8.02, 12.51, 6.34, 10.02, S, 0.5)
    elif t == 3:
        i.bar(1.46, 12.13, 16.19, 6.07, 10.09, P, 0.55)
    else:
        i.bar(0.86, 7.47, 19.72, 7.73, 8.27, S, 0)
        i.node = "sight" if "sight" in i.origin else "body"
        i.bar(0.79, 0.49, 3.32 if t == 4 else 5.86, 11.22, 12.18, P)
        i.bar(0.61, 1.41, 2.48, 9.76, 11.61, S, 0)
        i.node = "barrel"
    if not i.lod:
        for j in range(t + 1):
            y = 8.19 + 11.12 * j / t
            i.rib(1.47, y, 6.46, 0.44, 3.12, 0, S if t != 3 else P)
        if t == 5:
            i.rib(1.56, 8.14, 7.83, 11.69, 0.42, 0, A)

    def keep(n, m, y, h, x, a, b, c, d):
        if n == "barrel":
            if m == "heat":
                return m + "@core"
            if b - a > 9 or a > 15.53 and b < 19.61:
                return None
        return m

    i.write(keep)


def barbican_ballistic(i):
    # Rotating shoulders ride both ends of the cylinder.
    t = i.t
    i.node = "cylinder"
    if not i.lod:
        i.tube(2.78, 4.14, 4.92 if t != 3 else 5.72, 6.08, S)
    if t >= 3 and not i.lod:
        i.tube(2.91, 6.48, 7.28, 6.08, P)
    if not i.lod:
        for j in range(6):
            a = j * math.pi / 3
            x = 2.42 * math.sin(a)
            z = 6.08 + 2.42 * math.cos(a)
            i.box(
                x - 0.32, x + 0.32, 4.41, 6.92, z - 0.34, z + 0.34, P if t <= 3 else M
            )
    if t >= 4 and not i.lod:
        i.node = "body"
        i.bar(1.41, 4.01, 7.62 if t == 4 else 10.84, 9.56, 10.81, P)

    def keep(n, m, y, h, x, a, b, c, d):
        if n == "cylinder":
            if b - a < 2.5:
                return None
            return (P, 1, 1, 1 + 0.04 * (t - 1)) if i.lod else m
        return m

    fit(i, 8.64, 19.12, 7.91, 1.21, "choke", custom=keep)


export(
    bulkhead_ballistic,
    sluice_ballistic,
    portcullis_ballistic,
    buttress_ballistic,
    barbican_ballistic,
)
