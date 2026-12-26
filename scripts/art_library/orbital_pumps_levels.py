"""Circulating pumps, from an external bypass to a windowed wet impeller."""

from math import tau
from orbital_power_parts import Plant
from orbital_cooling_levels import intake

KINDS = ("coolant-pump",)


def impeller(m, r, z, n, slot, index=0):
    # Same centre for hub and every blade of this pressure stage.
    drive = slot + "~fan%d" % index
    m.drum(drive, 0, 0, z, 0.263 * r, 0.279 * r, 8)
    for i in range(n):
        m.spoke(
            drive,
            tau * i / n,
            r * 0.561,
            z,
            0.794 * r,
            (0.48 if n < 5 else 0.29) * r,
            0.133 * r,
        )


def jacket(m, t, far):
    if t == 2:
        m.drum("secondary", 0, 0, 0.588, 0.224, 0.872, 14)
        for i in range(5):
            m.drum(
                "metal~powerFin0",
                0,
                0,
                0.372 + i * 0.079,
                0.241,
                0.031,
                10 if far else 12,
            )
        for a in (-1, 1):
            x = 0.284 * a
            m.pipe(
                "blue",
                [
                    (x, 0.10, 0.162),
                    (x, 0.10, 0.846),
                    (x, -0.125, 0.846),
                    (0, -0.125, 0.846),
                ],
                0.059,
                sides=6,
                seg=1,
            )
            for z in (0.331, 0.712):
                m.drum("metal", x, 0.10, z, 0.071, 0.035, 6)
        m.pipe(
            "orange~powerHose",
            [
                (-0.284, 0.09, 0.744),
                (-0.284, 0.09, 1.134),
                (-0.267, -0.24, 1.134),
                (0.218, -0.26, 1.134),
                (0.27, 0.066, 1.096),
                (0.27, 0.066, 0.716),
            ],
            0.041,
            sides=6,
            seg=2,
            bend=0.09,
        )
    elif t == 3:
        m.drum("primary", 0, 0, 0.533, 0.256, 0.746, 14)
        for j in range(2):
            z = 0.32 + j * 0.328
            m.drum("blue", 0, 0, z, 0.308, 0.151, 14)
            m.drum("metal~powerFin%d" % j, 0, 0, z + 0.083, 0.321, 0.045, 14)
            x = (-1 if j == 0 else 1) * 0.231
            m.pipe(
                "orange~powerHose" if j == 0 else "orange",
                [(x, 0, z), (x, 0.247, z), (x, 0.247, 0.134)],
                0.061,
                sides=6,
                seg=1,
            )
            for i in range(4 if far else 6):
                m.spoke(
                    "metal",
                    tau * i / (4 if far else 6),
                    0.293,
                    z + 0.116,
                    0.035,
                    0.04,
                    0.026,
                )
        m.box("secondary~powerCover", 0, 0.252, 0.54, 0.214, 0.136, 0.581, 0.039)
    elif t == 4:
        m.lathe(
            "primary",
            (0, 0, 0),
            [
                (0.14, 0.273),
                (0.25, 0.318),
                (0.355, 0.307),
                (0.50, 0.196),
                (0.64, 0.196),
                (0.737, 0.304),
                (0.902, 0.303),
            ],
            12 if far else 14,
        )
        for i in range(19):
            m.spoke(
                "metal~powerFin%d" % int(i >= 10),
                tau * i / 19,
                0.234,
                0.533,
                0.083,
                0.025,
                0.284,
            )
        for a in (-1, 1):
            m.pipe(
                "blue~powerHose" if a < 0 else "blue",
                [
                    (a * 0.174, 0.24, 0.181),
                    (a * 0.174, 0.24, 0.965),
                    (a * 0.263, 0.101, 0.965),
                    (a * 0.263, -0.13, 0.965),
                    (a * 0.201, -0.175, 0.721),
                ],
                0.054,
                sides=6,
                seg=1,
            )
            for z in (0.309, 0.859):
                m.drum("metal", a * 0.174, 0.24, z, 0.071, 0.042, 5 if far else 6)
    else:
        m.drum("secondary", 0, 0, 0.477, 0.209, 0.645, 10)
        m.drum("primary", 0, 0, 0.26, 0.301, 0.179, 12)
        m.sector("blue", (0, 0, 0.492), 0.22, 0.296, 0.397, 197, 343, 5, 0.012)
        m.sector(
            "glass_canopy~powerCover",
            (0, 0, 0.495),
            0.263,
            0.276,
            0.286,
            -15,
            195,
            8,
            0.004,
        )
        n = 10 if far else 12
        for i in range(n):
            m.spoke("primary~fan1", tau * i / n, 0.236, 0.495, 0.044, 0.036, 0.264)
        for z in (0.34, 0.655):
            m.drum("metal~powerFin0", 0, 0, z, 0.287, 0.042, 12)
        for a in (-1, 1):
            m.drum("metal", a * 0.278, 0, 0.50, 0.026, 0.363, 4)
            m.pipe(
                "blue~powerHose" if a < 0 else "blue",
                [
                    (a * 0.16, -0.104, 0.693),
                    (a * 0.16, -0.257, 0.693),
                    (a * 0.16, -0.257, 0.232),
                ],
                0.041,
                sides=4,
                seg=1,
            )


def level(Block, spec, technology, far=False):
    t = technology
    m = Plant(Block, spec, t)
    w = 0.734 - (t - 2) * 0.038
    h = 1.147 - (t - 2) * 0.075
    m.base(w, w)
    jacket(m, t, far)
    r = w * (0.315, 0.389, 0.276, 0.37)[t - 2]
    sides = 10 if far else 12
    m.drum("blue~powerCover", 0, 0, h - 0.165, r + 0.034, 0.146, sides)
    m.drum("emit_a~powerEdge0", 0, 0, h - 0.177, r + 0.038, 0.03, sides)
    m.drum("metal", 0, 0, h - 0.106, r + 0.041, 0.044, sides)
    # The back plate keeps the shaft at the true centre for odd blade counts.
    m.drum("trim~fan0", 0, 0, h - 0.074, r, 0.033, 12)
    impeller(
        m, r * 0.913, h - 0.021, (3, 9, 6, 9)[t - 2], "metal" if t == 3 else "primary"
    )
    if t == 3:
        m.drum("secondary~fan1", 0, 0, h + 0.017, r * 0.667, 0.044, 12)
        impeller(m, r * 0.631, h + 0.071, 5, "primary", 1)
        m.drum("orange", 0, 0, h + 0.099, 0.041, 0.026, 8)
    if t == 4:
        m.drum("emit_a~powerEdge1", 0, 0, h - 0.044, r * 0.914, 0.016, 14)
    if t == 5:
        # Bearing posts support the folding leaves above the impeller.
        for a in (-1, 1):
            m.box("metal", a * 0.217, 0, h - 0.008, 0.025, 0.046, 0.165)
        intake(m, 0.219, h + 0.068, 8)
        m.drum("emit_a~powerEdge1", 0, 0, 0.642, 0.291, 0.013, sides)
    return m.fit(paired=m.large)


def far_level(Block, spec, technology):
    return level(Block, spec, technology, far=True)
