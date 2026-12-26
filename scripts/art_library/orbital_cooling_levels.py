"""Coolant headers, radiating surfaces and thermal accumulators on the original deck sockets."""

from math import sqrt, tau
from orbital_power_parts import Plant

KINDS = ("radiator", "heat-sink")


def intake(m, r, z, count):
    """Thin leaves turn edge on at working speed, clear of the impeller."""
    step = 2 * r / count
    for i in range(count):
        x = (i - (count - 1) / 2) * step
        m.box(
            "metal~powerGate%d" % i,
            x,
            0,
            z,
            step * 0.91,
            2 * sqrt(r * r - x * x),
            step * 0.083,
        )


def rotor(m, y, r, n, index=0):
    m.drum("secondary", 0, y, 0.498, r + 0.036, 0.309, 16)
    m.drum("metal", 0, y, 0.66, r + 0.011, 0.041, 18)
    m.drum("dark", 0, y, 0.689, r, 0.028, 18)
    m.fan(0, y, 0.759, r * 0.942, 2, index, n, "primary" if m.tier >= 4 else "metal")
    m.drum("orange", 0, y, 0.809, 0.071, 0.032, 8)


def compact_rotor(m, r, far):
    # A single closed fan housing, dark on the inside face.
    m.drum("secondary", 0, 0, 0.547, r + 0.026, 0.296, 8 if far else 12)
    m.p.slots[-1] = "dark"
    m.drum("orange~fan0", 0, 0, 0.755, 0.085, 0.117, 6 if far else 8)
    for i in range(7):
        m.spoke(
            "primary~fan0", tau * i / 7, r * 0.539, 0.755, r * 0.774, r * 0.286, 0.044
        )


def radiator(m, t, far=False):
    b = m.box
    if t < 4:
        m.base(1.83, 1.83)
        b("secondary", 0, 0, 0.231, 1.759, 1.759, 0.206, 0.11)
        for a in (-1, 1):
            x = 0.721 * a
            b("trim", x, 0, 0.46, 0.283, 1.64, 0.278)
            m.pipe(
                "orange~powerHose" if a < 0 else "orange",
                [
                    (x, -0.772, 0.31),
                    (x, -0.772, 0.71),
                    (x, 0.772, 0.71),
                    (x, 0.772, 0.31),
                ],
                0.061,
                sides=5,
                seg=1,
            )
            count = 9 if t == 2 else 11 if m.small else 17
            for i in range(count):
                b(
                    (
                        "primary~powerCover"
                        if i < 3 and a < 0
                        else "primary~powerFin%d" % int(a > 0)
                    ),
                    x,
                    1.42 * (i / (count - 1) - 0.5),
                    0.569,
                    0.307,
                    0.048,
                    0.395,
                )
            for s in (-1, 1):
                b("secondary", x, 0.752 * s, 0.533, 0.329, 0.126, 0.406, 0.027)
                b(
                    "emit_a~powerEdge%d" % int(a < 0),
                    x,
                    0.752 * s,
                    0.747,
                    0.095,
                    0.091,
                    0.023,
                )
        if t == 2:
            rotor(m, -0.416, 0.362, 7)
            rotor(m, 0.416, 0.362, 7, 1)
        else:
            rotor(m, 0, 0.519, 11)
            for a in (-1, 1):
                for i in range(5 if m.small else 7):
                    b(
                        "metal~powerFin%d" % int(a > 0),
                        0,
                        a * 0.731,
                        0.339 + i * (0.081 if m.small else 0.055),
                        1.117,
                        0.265,
                        0.023,
                    )
                b("orange", 0, a * 0.729, 0.741, 1.325, 0.088, 0.077)
        return
    m.drum("trim", 0, 0, 0.118, 0.866, 0.236, (16 if far else 20) if m.small else 24)
    m.drum("secondary", 0, 0, 0.31, 0.789, 0.198, 16 if m.small else 24)
    if t == 4:
        for a in (-1, 1):
            m.box(
                "primary",
                0,
                a * 0.613,
                0.582,
                0.319,
                0.426,
                0.361,
                0 if m.small else 0.039,
            )
            m.pipe(
                "orange~powerHose" if a > 0 else "orange",
                [
                    (0.389, a * 0.46, 0.558),
                    (0.389, a * 0.46, 0.816),
                    (0, a * 0.659, 0.816),
                    (-0.389, a * 0.46, 0.816),
                    (-0.389, a * 0.46, 0.558),
                ],
                0.051,
                sides=5,
                seg=1,
            )
            m.drum(
                "emit_a~powerEdge%d" % int(a > 0), 0, a * 0.481, 0.776, 0.068, 0.032, 8
            )
            half = 6 if m.small else 10
            for i in range(-half, half + 1):
                m.spoke(
                    "metal~powerFin%d" % int(a < 0),
                    (0 if a > 0 else 0.5) * tau + i * (0.183 / half) * tau,
                    0.614,
                    0.587,
                    0.401,
                    0.042,
                    0.391,
                )
            covers = 3 if m.small else 4
            for j in range(-covers, covers + 1):
                m.spoke(
                    "primary~powerCover" if j < 0 and a < 0 else "primary",
                    (0 if a > 0 else 0.5) * tau + j * (0.172 / covers) * tau,
                    0.821,
                    0.687,
                    0.032,
                    0.257 if m.small else 0.211,
                    0.209,
                )
        if m.small:
            compact_rotor(m, 0.364, far)
        else:
            rotor(m, 0, 0.364, 7)
        return
    for a in (-1, 1):
        for sign in (-1, 1):
            x = 0.614 * a
            y = 0.614 * sign
            m.drum("secondary", x, y, 0.337, 0.142, 0.657, 6 if m.small else 8)
            if m.small:
                m.p.slots[-1] = "emit_a~powerEdge%d" % int(a < 0)
            else:
                m.drum("emit_a~powerEdge%d" % int(a < 0), x, y, 0.681, 0.088, 0.025, 6)
            m.pipe(
                "orange~powerHose" if sign == a == 1 else "orange",
                [
                    (x, y, 0.57),
                    (x, y, 0.782),
                    (0.454 * a, 0.454 * sign, 0.782),
                    (0.454 * a, 0.454 * sign, 0.589),
                ],
                0.046,
                sides=4,
                seg=1,
            )
    segments = 8 if m.small else 16
    for i in range(segments):
        m.spoke(
            "primary" if i not in (2, 3, 4) else "primary~powerCover",
            tau * i / segments,
            0.823,
            0.602,
            0.041,
            0.55 if m.small else 0.317,
            0.251,
        )
    n = 16 if m.small else 44 if not m.large else 54
    for i in range(n):
        slot = (
            "primary~powerCover"
            if 2 <= i <= n // 6
            else "metal~powerFin%d" % (i // (n // 2))
        )
        m.spoke(slot, tau * i / n, 0.615, 0.576, 0.429, 0.034, 0.35)
    for i in range(8 if m.small else 24):
        m.spoke(
            "secondary~fan1",
            tau * i / (8 if m.small else 24),
            0.449,
            0.765,
            0.129,
            0.032,
            0.111,
        )
    if not m.small:
        for a in (-1, 1):
            for k in range(4):
                b("metal", 0, a * 0.808, 0.198 + 0.051 * k, 0.536, 0.119, 0.021)
            m.pipe(
                "orange",
                [
                    (0, 0.644 * a, 0.187),
                    (0, 0.845 * a, 0.187),
                    (0, 0.845 * a, 0.454),
                    (0, 0.641 * a, 0.454),
                ],
                0.043,
                sides=4,
                seg=1,
            )
    if m.small:
        compact_rotor(m, 0.347, far)
    else:
        rotor(m, 0, 0.347, 9)
    intake(m, 0.348, 0.881, 8)


def sink(m, t):
    b = m.box
    m.base(1.627, 0.726)
    if t < 4:
        for a in (-1, 1):
            x = 0.395 * a
            if t == 2:
                b("secondary", x, 0, 0.672, 0.636, 0.486, 1.021)
                for i in range(11):
                    b(
                        "metal~powerFin%d" % int(a > 0),
                        x,
                        0,
                        0.251 + i * 0.092,
                        0.706,
                        0.66,
                        0.044,
                    )
                for side in (-1, 1):
                    u = x + side * 0.237
                    m.pipe(
                        "orange~powerHose" if a == side == 1 else "orange",
                        [
                            (u, -0.131, 0.18),
                            (u, 0.31, 0.18),
                            (u, 0.31, 1.192),
                            (u, -0.093, 1.192),
                        ],
                        0.044,
                        sides=5,
                        seg=1,
                    )
                b("secondary~powerCover", x, 0, 1.205, 0.764, 0.696, 0.118, 0.046)
            else:
                m.drum("secondary", x, 0, 0.656, 0.281, 1.001)
                for i in range(8):
                    m.drum(
                        "metal~powerFin%d" % int(a > 0),
                        x,
                        0,
                        0.294 + 0.106 * i,
                        0.322,
                        0.048,
                        8 if m.small else 14,
                    )
                for s in (-1, 1):
                    b(
                        "orange~powerHose" if s == a == 1 else "orange",
                        x + 0.174 * s,
                        0.247,
                        0.649,
                        0.076,
                        0.082,
                        1.014,
                    )
                m.drum("primary~powerCover", x, 0, 1.164, 0.334, 0.127, 14)
                m.drum("emit_a~powerEdge%d" % int(a > 0), x, 0, 1.236, 0.286, 0.025, 12)
                m.drum("trim", x, 0, 1.261, 0.248, 0.031, 14)
                m.fan(x, 0, 1.32, 0.239, 2, int(a > 0), 7, "metal")
        if t == 3:
            return
    else:
        if t == 4:
            b("secondary", 0, 0, 0.719, 1.496, 0.459, 0.953)
            for i in range(11):
                x = 0.127 * (i - 5)
                b("metal~powerFin%d" % (i % 2), x, 0, 0.742, 0.049, 0.597, 0.994)
                b("orange", x, 0, 0.749, 0.039, 0.635, 0.819)
            for a in (-1, 1):
                b("primary", 0, a * 0.293, 0.749, 1.439, 0.089, 0.231)
                b("metal", 0, a * 0.335, 0.749, 1.26, 0.04, 0.089)
        else:
            for k in range(4):
                x = (k - 1.5) * 0.354
                b("secondary", x, 0, 0.67, 0.308, 0.513, 0.968)
                for j in range(8):
                    b(
                        "metal~powerFin%d" % (k % 2),
                        x,
                        0,
                        0.352 + 0.094 * j,
                        0.294,
                        0.677,
                        0.047,
                    )
                for a in (-1, 1):
                    b("orange", x, a * 0.309, 0.681, 0.061, 0.093, 0.784)
                    b(
                        "emit_a~powerEdge%d" % (k % 2),
                        x,
                        a * 0.354,
                        0.681,
                        0.038,
                        0.016,
                        0.612,
                    )
                    for z in [0.307, 1.049]:
                        b("metal", x, a * 0.35, z, 0.072, 0.04, 0.065)
                b(
                    "primary~powerCover" if k == 1 else "primary",
                    x,
                    0,
                    1.196,
                    0.33,
                    0.606,
                    0.102,
                )
        for a in (-1, 1):
            b("primary", a * 0.75, 0, 0.703, 0.113, 0.708, 1.123, 0.03)
            for j in range(6):
                b("metal", a * 0.812, 0, 0.467 + 0.093 * j, 0.014, 0.397, 0.043)
        b("trim", 0, 0, 1.201, 1.399, 0.584, 0.083)
        b("orange", 0, 0, 0.203, 1.545, 0.641, 0.097)
        m.pipe(
            "orange~powerHose",
            [
                (-0.74, -0.171, 1.102),
                (-0.74, -0.372, 1.102),
                (-0.74, -0.372, 0.328),
                (-0.74, -0.145, 0.328),
            ],
            0.036,
            sides=5,
            seg=1,
        )
    for i in range(8):
        x = (i - 3.5) * 0.168
        b("emit_a~powerEdge%d" % (i % 2), x, 0, 1.249, 0.107, 0.482, 0.056)
        b(
            ("primary" if t < 5 else "secondary") + "~powerShutter%d" % i,
            x,
            0,
            1.316,
            0.147,
            0.494,
            0.036,
        )
        if t > 3:
            for sign in (-1, 1):
                b(
                    "metal~powerShutter%d" % i,
                    x,
                    sign * 0.163,
                    1.338,
                    0.089,
                    0.05,
                    0.021,
                )
    if t == 4:
        b("metal~powerCover", 0, 0.314, 0.952, 0.634, 0.057, 0.123)


def level(Block, spec, technology):
    plant = Plant(Block, spec, technology)
    (sink if spec["kind"] == "heat-sink" else radiator)(plant, technology)
    return plant.fit()


def far_level(Block, spec, technology):
    if spec["id"] != "radiator.sm" or technology < 4:
        return None
    plant = Plant(Block, spec, technology)
    radiator(plant, technology, far=True)
    return plant.fit()
