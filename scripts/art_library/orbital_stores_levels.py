"""Plate banks feed a breaker. Wound capacitors discharge through a short bus."""

from math import tau
from orbital_power_parts import Plant

KINDS = ("battery", "capacitor")


def terminals(m, y, z):
    for a in (-1, 1):
        x = 0.138 * a
        m.drum("blue" if a < 0 else "orange", x, y, z, 0.071, 0.072, 8)
        m.box("white", x, y, z + 0.039, 0.081, 0.018, 0.01)
        if a > 0:
            m.box("white", x, y, z + 0.04, 0.018, 0.081, 0.01)


def battery(m, t):
    m.base(0.72, 1.56)
    b = m.box
    # The breaker and vertical gauge remain visible through the outer door.
    b("secondary", 0, 0, 0.698, 0.54, 1.44, 1.077)
    b("trim~powerCover", 0, 0.729, 0.707, 0.493, 0.057, 0.989)
    for i in range(5):
        b(
            "emit_a~powerGauge%d" % i,
            -0.146,
            0.761,
            0.355 + i * 0.165,
            0.104,
            0.024,
            0.119,
        )
    if t in (2, 3):
        for sign in [-1, 1]:
            y = sign * 0.367
            b(
                "primary~powerCover" if sign > 0 else "primary",
                0,
                y,
                1.261,
                0.691,
                0.716,
                0.117,
                0.041,
            )
            terminals(m, y, 1.347)
            b("orange", sign * 0.138, 0, 1.337, 0.069, 0.749, 0.031)
            for a in (-1, 1):
                x = 0.29 * a
                b("primary", x, y, 0.713, 0.077, 0.688, 1.055)
                if t == 2:
                    for k in range(5 if m.small else 7):
                        b(
                            "orange",
                            x + 0.037 * a,
                            y,
                            0.291 + k * (0.195 if m.small else 0.138),
                            0.058,
                            0.531,
                            0.061,
                        )
                else:
                    for k in range(4 if m.small else 6):
                        b(
                            "metal",
                            x + 0.037 * a,
                            y
                            + (k - (1.5 if m.small else 2.5))
                            * (0.151 if m.small else 0.105),
                            0.708,
                            0.049,
                            0.049,
                            0.933,
                        )
        if t == 3:
            m.drum("trim", 0, 0, 1.367, 0.192, 0.053)
            m.fan(0, 0, 1.422, 0.164, n=6)
        for k in range(5):
            b("metal", 0.073, 0.766, 0.369 + k * 0.163, 0.255, 0.038, 0.068)
    if t == 4:
        for k in range(9):
            y = (k - 4) * 0.15
            b("primary", 0, y, 0.743, 0.642, 0.136, 1.065)
            b("orange", 0, y, 1.102, 0.658, 0.07, 0.178)
        b("primary~powerCover", 0, 0, 1.285, 0.675, 1.419, 0.102, 0.047)
        b("trim", 0, -0.368, 1.337, 0.419, 0.288, 0.038, 0.033)
        b("dark", 0, -0.368, 1.359, 0.35, 0.219, 0.031)
        b("metal", 0, -0.367, 1.389, 0.322, 0.048, 0.039)
        for k in range(6):
            b("metal", 0, -0.089 + k * 0.043, 1.378, 0.55, 0.023, 0.084)
        for a in (-1, 1):
            b("orange", a * 0.268, 0.016, 1.379, 0.039, 0.286, 0.079)
        terminals(m, 0.459, 1.364)
        b("primary", 0.071, 0.755, 0.862, 0.276, 0.052, 0.421)
        b("dark", 0.071, 0.793, 0.862, 0.231, 0.037, 0.34)
        for k in range(5):
            b(
                "emit_a~powerGauge%d" % k,
                -0.01 + 0.041 * k,
                0.821,
                0.827 + 0.016 * k,
                0.025,
                0.013,
                0.1 + 0.032 * k,
            )
        for k in range(4):
            b("metal", 0.071, 0.784, 0.385 + k * 0.052, 0.233, 0.036, 0.028)
    if t == 5:
        for sign in (-1, 1):
            b("primary", sign * 0.264, 0, 1.256, 0.102, 1.371, 0.099)
            b("primary", 0, sign * 0.605, 1.255, 0.443, 0.181, 0.098)
            b("orange", sign * 0.21, 0, 1.273, 0.023, 1.04, 0.058)
        for k in range(3):
            y = (k - 1) * 0.34
            tray = "~powerCover" if k == 1 else "~powerShift" if k == 2 else ""
            b("trim" + tray, 0, y, 1.21, 0.396, 0.326, 0.126)
            for j in range(3 if m.small else 6):
                b(
                    "metal" + tray,
                    (j - (1 if m.small else 2.5)) * (0.1 if m.small else 0.058),
                    y,
                    1.278,
                    0.044,
                    0.267,
                    0.033,
                )
            b("emit_a~powerScan%d" % k, 0, y + 0.119, 1.308, 0.32, 0.027, 0.024)
            b("primary" + tray, 0, y - 0.113, 1.322, 0.339, 0.044, 0.067)
            if m.small:
                b("metal", 0.066, 0.773, 0.415 + 0.283 * k, 0.24, 0.054, 0.042)
            for sign in (-1, 1):
                x = sign * 0.28
                if not m.small:
                    b("secondary", x, y * 1.29, 0.707, 0.062, 0.401, 0.952)
                for j in range(2 if m.small else 4):
                    idx = k * 4 + j + (12 if sign > 0 else 0)
                    z = 0.44 + j * (0.42 if m.small else 0.205)
                    b(
                        "primary~powerLeaf%d" % idx,
                        sign * 0.329,
                        y * 1.29,
                        z,
                        0.024,
                        0.358,
                        0.157 if m.small else 0.117,
                    )
        for a in [-1, 1]:
            for j in range(4):
                b("orange", a * 0.309, (j - 1.5) * 0.439, 0.717, 0.061, 0.036, 0.973)
            b("metal", a * 0.244, 0, 0.238, 0.166, 1.4, 0.072)
        if not m.small:
            for k in range(3):
                z = 0.415 + 0.283 * k
                b("secondary~powerCover", 0.067, 0.751, z, 0.274, 0.075, 0.244)
                b("metal~powerCover", 0.064, 0.801, z, 0.231, 0.047, 0.036)
                for sign in (-1, 1):
                    b(
                        "metal~powerCover",
                        sign * 0.097 + 0.064,
                        0.785,
                        z,
                        0.03,
                        0.063,
                        0.086,
                    )
            for sign in (-1, 1):
                for j in range(4):
                    b(
                        "emit_a~powerEdge%d" % (j // 2),
                        sign * 0.312,
                        0.317 * (1 if j < 2 else -1),
                        0.417 + 0.205 * j,
                        0.019,
                        0.602,
                        0.042,
                    )
            for j in range(5):
                b("metal", 0, -0.729, 0.459 + 0.123 * j, 0.284, 0.031, 0.056)
        terminals(m, -0.602, 1.342)
    # Only this bank runs hot when its terminals are damaged.
    for a in (-1, 1):
        b("emit_a~powerEdge0", a * 0.323, 0.438, 1.185, 0.034, 0.346, 0.049)
        b("emit_a~powerEdge1", a * 0.323, -0.438, 1.185, 0.034, 0.346, 0.049)
    m.pipe(
        "orange~powerHose",
        [
            (0.17, -0.663, 1.099),
            (0.17, -0.764, 1.099),
            (0.17, -0.764, 0.316),
            (0.17, -0.685, 0.316),
        ],
        0.024,
        sides=4,
        seg=1,
    )


def capacitor(m, t):
    m.base(0.708, 0.708)
    h = 1.332
    if t == 2:
        stacks = [(a * 0.156, b * 0.156, 0.14) for a in (-1, 1) for b in (-1, 1)]
    elif t == 3:
        stacks = [(a * 0.15, 0, 0.145) for a in (-1, 1)]
    else:
        stacks = [(0, 0, 0.262)]
    for x, y, r in stacks:
        n = (
            (5 if m.small else 7)
            if t == 2
            else (7 if m.small else 10) if t == 3 else (9 if m.small else 14)
        )
        # Alternating ceramic insulators and exposed winding share a single shell.
        rings = [(0.157, 0.83 * r)]
        slots = []
        for i in range(5):
            z = 0.194 + i * 0.191
            if m.small and t in (2, 3):
                rings.extend([(z + 0.124, r), (z + 0.177, r * 0.918)])
                slots.extend(["primary", "emit_a~powerPulse%d" % i])
                continue
            rings.extend(
                [(z, r), (z + 0.124, r), (z + 0.132, r * 0.891), (z + 0.177, r * 0.891)]
            )
            slots.extend(["trim", "primary", "metal", "emit_a~powerPulse%d" % i])
            if t >= 4 and not m.small:
                rings[-3:-3] = [(z + 0.037, r), (z + 0.072, r)]
                slots[-3:-3] = ["primary", "orange"]
        start = len(m.p.faces)
        m.lathe("secondary", (x, y, 0), rings, n)
        for i, slot in enumerate(slots):
            k = start + 1 + i * n
            m.p.slots[k : k + n] = [slot] * n
        m.drum("secondary~powerCover", x, y, 1.206, r, 0.157, n)
        if t < 4:
            m.drum("metal", x, y, 1.296, r * 0.582, 0.085, 6)
    if t < 4:
        m.box("orange", 0, 0, h, 0.455, 0.091, 0.056)
        if t == 2:
            for a in (-1, 1):
                m.box("orange", a * 0.156, 0, h, 0.091, 0.374, 0.063)
        else:
            for a in (-1, 1):
                m.box("primary", 0, a * 0.183, 0.75, 0.113, 0.103, 1.169)
                m.box("orange", a * 0.079, a * 0.181, h, 0.221, 0.079, 0.073)
                m.box("orange", a * 0.15, a * 0.09, h, 0.057, 0.181, 0.067)
        terminals(m, 0, h + 0.037)
    else:
        for a in (-1, 1):
            m.box("blue", a * 0.272, 0, 0.724, 0.081, 0.127, 1.124)
            m.box("metal", 0, a * 0.265, 0.716, 0.042, 0.035, 1.077)
        if t == 4:
            m.drum("primary", 0, 0, 1.317, 0.239, 0.089, 14)
            m.drum("trim", 0, 0, 1.363, 0.152, 0.039, 12)
        else:
            m.drum("emit_a~powerPulse4", 0, 0, 1.326, 0.205, 0.094, 12)
            m.drum("glass_canopy~powerCover", 0, 0, 1.385, 0.221, 0.013, 12)
            clamps = 7 if m.small else 10
            for i in range(clamps):
                m.spoke(
                    "metal~powerCover",
                    tau * i / clamps,
                    0.214,
                    1.412,
                    0.211,
                    0.048,
                    0.073,
                )
                if not m.small:
                    m.spoke(
                        "orange~powerCover",
                        tau * i / clamps,
                        0.271,
                        1.451,
                        0.052,
                        0.046,
                        0.021,
                    )
            if not m.small:
                for i in range(2):
                    m.drum("metal", 0, 0, 0.34 + i * 0.614, 0.269, 0.037, 14)
            fins = 9 if m.small else 16
            for i in range(fins):
                m.spoke("metal~fan1", tau * i / fins, 0.267, 1.21, 0.043, 0.026, 0.121)
        m.drum("primary", 0, 0, 1.414, 0.122, 0.092, 12)
        m.drum("orange", 0, 0, 1.483, 0.091, 0.061, 10)
        m.drum("metal", 0, 0, 1.523, 0.068, 0.027, 8)
    m.pipe(
        "orange~powerHose",
        [
            (0.107, 0.125, 0.304),
            (0.107, 0.299, 0.304),
            (0.107, 0.299, 1.132),
            (0.107, 0.148, 1.132),
        ],
        0.023,
        sides=4,
        seg=1,
    )


def level(Block, spec, technology):
    m = Plant(Block, spec, technology)
    (battery if spec["kind"] == "battery" else capacitor)(m, technology)
    return m.fit(paired=m.large)
