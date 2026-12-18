"""Blender geometry for the Orbital study's future lift and jump modules.

All centres are relative to the mounting plane in metres. The cutaway camera
looks into the fans and across the open spaces between the field coils.
"""

from math import cos, sin, tau


def _plate(part, slot, x, y, bottom, w, d, top, cut=0):
    part.panel(slot, x - w / 2, y - d / 2, w, d, bottom, top, cut, cut * 0.32, top=True)


def _sweep(part, centre, section, steps=16, *, upright=False, angle=0, span=tau):
    """Turn a closed section around Z, or around -Y for a standing hoop.

    A section lists counterclockwise (radius, axial offset, outgoing material).
    Split arcs close with end plates. Full turns share their first/last seam.
    """
    x, y, z = centre
    n = len(section)
    start = len(part.verts)
    closed = span == tau
    for step in range(steps + int(not closed)):
        a = angle + span * step / steps
        for r, h, _ in section:
            u, v = r * cos(a), r * sin(a)
            part.verts.append(
                (x + u, y - h, z + v) if upright else (x + u, y + v, z + h)
            )
    for step in range(steps):
        a = start + step * n
        b = start if closed and step == steps - 1 else a + n
        for i, (_, _, slot) in enumerate(section):
            j = (i + 1) % n
            part.faces.append([a + i, b + i, b + j, a + j])
            part.slots.append(slot)
    if not closed:
        end = start + steps * n
        part.faces.extend(
            [list(range(start, start + n)), list(reversed(range(end, end + n)))]
        )
        part.slots.extend([section[0][2]] * 2)


def _blade(part, x, z, a, hand):
    # Cambered vanes. The outer tips trail the roots and drop into the duct.
    start = len(part.verts)
    _plate(part, "metal", 0, 0, -0.01, 0.214, 0.061, 0.01)
    for i in range(start, len(part.verts)):
        r, t, h = part.verts[i]
        u, v = 0.178 + r, t + hand * r * 0.55
        part.verts[i] = (
            x + u * cos(a) - v * sin(a),
            u * sin(a) + v * cos(a),
            z + h - r * 0.15 + hand * t * 0.68,
        )


def _fan(part, x, z, hand):
    # Recessed floor, cobalt intake, sloping throat and armoured lip.
    _plate(part, "dark", x, 0, z - 0.34, 0.69, 0.69, z - 0.176, 0.24)
    _sweep(
        part,
        (x, 0, z),
        [
            (0.257, -0.39, "dark"),
            (0.345, -0.39, "trim"),
            (0.405, -0.27, "secondary"),
            (0.409, -0.076, "metal"),
            (0.397, -0.021, "dark"),
            (0.339, -0.021, "metal"),
            (0.314, -0.038, "emit_a"),
            (0.309, -0.07, "secondary"),
            (0.285, -0.114, "emit_a@high"),
            (0.276, -0.185, "dark"),
        ],
    )
    _sweep(
        part,
        (x, 0, z),
        [
            (0.078, -0.183, "dark"),
            (0.195, -0.183, "blue"),
            (0.195, -0.165, "emit_a"),
            (0.078, -0.165, "blue"),
        ],
    )
    start = len(part.slots)
    for i in range(12):
        _blade(part, x, z - 0.113, i * tau / 12, hand)
    part.joint(start, "fan0" if hand > 0 else "fan1")
    _plate(part, "secondary", x, 0, z - 0.194, 0.207, 0.207, z - 0.047, 0.071)
    _plate(part, "metal", x, 0, z - 0.053, 0.163, 0.163, z - 0.025, 0.056)
    _plate(part, "emit_a@high", x, 0, z - 0.03, 0.103, 0.103, z - 0.019, 0.034)
    # Interrupted white cowl. Each shell has a keyed inset on its outer edge.
    for i in range(8):
        a = (i + 0.5) * tau / 8
        paint = "primary" if i % 4 else "accent"
        _sweep(
            part,
            (x, 0, z),
            [
                (0.37, -0.223, "dark"),
                (0.441, -0.223, "trim"),
                (0.468, -0.154, paint),
                (0.459, -0.031, paint),
                (0.431, 0, paint),
                (0.364, 0, "trim"),
                (0.351, -0.051, "dark"),
            ],
            2,
            angle=a - 0.372,
            span=0.744,
        )
        _plate(
            part,
            "secondary",
            x + 0.406 * cos(a),
            0.406 * sin(a),
            z - 0.012,
            0.04,
            0.04,
            z + 0.004,
        )
        _plate(
            part,
            "metal",
            x + 0.406 * cos(a),
            0.406 * sin(a),
            z + 0.002,
            0.022,
            0.022,
            z + 0.009,
        )


def _lift_pod(part, twin):
    def plate(*args):
        _plate(part, *args)

    if not twin:
        plate("dark", 0, 0, 0, 0.974, 0.974, 0.085, 0.149)
        plate("trim", 0, 0, 0.072, 0.928, 0.928, 0.261, 0.201)
        _fan(part, 0, 0.59, 1)
        for side in (-1, 1):
            for end in (-1, 1):
                x, y = side * 0.369, end * 0.369
                plate("secondary", x, y, 0.046, 0.222, 0.222, 0.33, 0.055)
                plate("metal", x, y, 0.31, 0.182, 0.185, 0.37, 0.039)
                plate("dark", x, y, 0.35, 0.114, 0.131, 0.385, 0.026)
                for i in (-1, 0, 1):
                    plate(
                        "emit_b" if i == end else "trim",
                        x,
                        y + i * 0.04,
                        0.38,
                        0.075,
                        0.019,
                        0.397,
                    )
            for i in range(-2, 3):
                plate("metal", side * 0.451, 0.069 * i, 0.097, 0.066, 0.033, 0.238)
        return

    # Paired counter-rotating fans on a narrow bridge between armour pontoons.
    plate("dark", 0, 0, 0, 1.9, 1.831, 0.17, 0.31)
    plate("trim", 0, 0, 0.16, 1.93, 1.57, 0.472, 0.32)
    for side in (-1, 1):
        x = side * 0.489
        plate("secondary", x, 0, 0.442, 0.933, 1.31, 0.773, 0.225)
        plate("metal", x, 0, 0.731, 0.89, 1.08, 0.837, 0.213)
        _fan(part, x, 1.183, side)
        plate("dark", side * 0.952, 0, 0.472, 0.043, 0.698, 0.697)
        for rib in range(-3, 4):
            plate("trim", side * 0.98, rib * 0.086, 0.486, 0.038, 0.046, 0.682)
        y = side * 0.739
        plate("secondary", 0, y, 0.127, 1.689, 0.494, 0.638, 0.128)
        part.panel("dark", -0.575, 0.23, 1.15, 0.297, side * 0.943, side * 0.988, 0.058)
        for rib in range(-4, 5):
            part.panel(
                "metal" if rib else "emit_a",
                rib * 0.111 - 0.034,
                0.29,
                0.068,
                0.163,
                side * 0.969,
                side * 0.999,
                0,
            )
        plate("metal", 0, y, 0.609, 1.61, 0.399, 0.683, 0.08)
        plate("dark", 0, y, 0.671, 1.357, 0.277, 0.703, 0.056)
        for i in range(-6, 7):
            plate("trim", i * 0.098, y, 0.69, 0.056, 0.227, 0.743)
        for end in (-1, 1):
            u = end * 0.671
            plate("primary", u, y, 0.489, 0.298, 0.445, 0.824, 0.068)
            plate("accent", u, y, 0.804, 0.262, 0.131, 0.84, 0.022)
            plate("dark", u, y + side * 0.13, 0.818, 0.192, 0.064, 0.839)
            plate("emit_b", u, y + side * 0.13, 0.837, 0.158, 0.041, 0.853)
        plate("trim", 0, y, 0.675, 0.275, 0.422, 0.777, 0.04)
        plate("emit_a", 0, y, 0.77, 0.08, 0.246, 0.788)
    plate("dark", 0, 0, 0.399, 0.13, 1.237, 0.823, 0.044)
    plate("hazard", 0, 0, 0.811, 0.094, 0.94, 0.861, 0.025)


def _coil(part, centre, upright, segments):
    # Keep the aperture open. The stray field shows through every break in
    # the pole shoes, and an unbroken inner strip carries through the bore.
    _sweep(
        part,
        centre,
        [
            (0.56, -0.149, "blue"),
            (0.79, -0.149, "emit_a"),
            (0.79, 0.149, "blue"),
            (0.56, 0.149, "metal"),
            (0.516, 0.108, "emit_a@high"),
            (0.516, -0.108, "metal"),
        ],
        segments * 2,
        upright=upright,
    )
    for i in range(segments):
        a = i * tau / segments
        paint = ("primary", "trim", "secondary", "accent")[i % 4]
        _sweep(
            part,
            centre,
            [
                (0.649, -0.171, "trim"),
                (0.705, -0.235, paint),
                (0.902, -0.235, "metal"),
                (0.976, -0.158, paint),
                (0.976, 0.158, "metal"),
                (0.902, 0.235, paint),
                (0.705, 0.235, "trim"),
                (0.649, 0.171, "dark"),
            ],
            2,
            upright=upright,
            angle=a - 2.91 / segments,
            span=5.82 / segments,
        )
        _sweep(
            part,
            centre,
            [
                (0.768, -0.248, "dark"),
                (0.864, -0.248, "dark"),
                (0.864, 0.248, "emit_b" if i % 3 == 0 else "metal"),
                (0.768, 0.248, "dark"),
            ],
            1,
            upright=upright,
            angle=a - 1.37 / segments,
            span=2.74 / segments,
        )


def _warp(part, xl):
    def plate(*args):
        _plate(part, *args)

    w, d = (3.72, 4.717) if xl else (2.72, 3.727)
    plate("dark", 0, 0, 0, w, d, 0.188, 0.253)
    plate("trim", 0, 0, 0.161, w - 0.046, d - 0.055, 0.303, 0.309)
    plate("secondary", 0, 0, 0.276, w - 0.393, d - 0.41, 0.383, 0.21)
    for side in (-1, 1):
        x = side * (w / 2 - 0.23)
        plate("dark", x, 0, 0.195, 0.453, d - 0.57, 0.51, 0.091)
        plate("metal", x, 0, 0.478, 0.283, d - 0.611, 0.584, 0.042)
        plate("emit_a", x, 0, 0.574, 0.117, d - 0.655, 0.601)
        for end in (-1, 1):
            y = end * (d / 2 - 0.501)
            plate("trim", x, y, 0.212, 0.427, 0.695, 0.75, 0.104)
            plate("primary", x, y, 0.702, 0.383, 0.633, 0.838, 0.069)
            plate("dark", x, y, 0.824, 0.227, 0.441, 0.854, 0.039)
            for i in range(-2, 3):
                plate(
                    "emit_b" if i == end else "metal",
                    x,
                    y + i * 0.076,
                    0.847,
                    0.166,
                    0.038,
                    0.881,
                )

    if not xl:
        # Three gates braced over an axial blue prism with ribbed pole pieces.
        z = 1.301
        for y in (-0.887, 0, 0.887):
            _coil(part, (0, y, z), True, 12)
            for side in (-1, 1):
                plate("secondary", side * 0.775, y, 0.316, 0.397, 0.287, 0.838, 0.031)
        part.panel("emit_a", -0.227, z - 0.227, 0.454, 0.454, -1.35, 1.35, 0.15)
        for side in (-1, 1):
            part.panel(
                "blue", side * 0.123 - 0.038, z + 0.17, 0.076, 0.067, -1.365, 1.365, 0
            )
            for rib in range(-2, 3):
                plate(
                    "accent" if rib == 0 else "metal",
                    side * 1.307,
                    rib * 0.365,
                    0.222,
                    0.123,
                    0.178,
                    0.54,
                )
            y = side * 1.446
            plate("trim", 0, y, 0.338, 0.89, 0.473, 1.77, 0.097)
            part.panel(
                "primary", -0.364, 0.902, 0.728, 0.804, y, y + side * 0.29, 0.165
            )
            part.panel(
                "dark",
                -0.277,
                1.024,
                0.554,
                0.554,
                y + side * 0.27,
                y + side * 0.321,
                0.168,
            )
            part.panel(
                "emit_a",
                -0.164,
                1.137,
                0.328,
                0.328,
                y + side * 0.31,
                y + side * 0.337,
                0.109,
            )
    else:
        # Two flat resonators on deep pedestals, linked by a dorsal bus.
        for side in (-1, 1):
            y = side * 1.073
            plate("trim", 0, y, 0.352, 1.894, 1.793, 0.757, 0.53)
            plate("dark", 0, y, 0.715, 1.667, 1.667, 1.072, 0.564)
            _sweep(
                part,
                (0, y, 1.26),
                [
                    (0.46, -0.24, "dark"),
                    (0.771, -0.24, "trim"),
                    (0.874, -0.077, "metal"),
                    (0.874, 0.032, "secondary"),
                    (0.767, 0.066, "emit_a"),
                    (0.767, 0.41, "dark"),
                    (0.46, 0.41, "emit_a"),
                ],
                12,
            )
            _coil(part, (0, y, 1.826), False, 12)
            plate("emit_a@high", 0, y, 1.038, 0.557, 0.557, 1.994, 0.19)
            plate("metal", 0, y, 1.913, 0.658, 0.658, 2.107, 0.207)
            plate("blue", 0, y, 2.061, 0.505, 0.505, 2.184, 0.173)
            plate("emit_a", 0, y, 2.167, 0.332, 0.332, 2.206, 0.115)
            for end in (-1, 1):
                x = end * 1.034
                plate("secondary", x, y, 0.321, 0.392, 0.471, 1.929)
                plate("accent", x, y, 1.82, 0.412, 0.514, 2.023, 0.073)
        plate("secondary", 0, 0, 0.321, 2.533, 0.416, 0.951, 0.078)
        for side in (-1, 1):
            x = side * 1.292
            plate("dark", x, 0, 0.312, 0.338, 2.888, 1.51, 0.083)
            plate("primary", x, 0, 1.463, 0.306, 2.828, 1.643, 0.095)
            plate("metal", x, 0, 1.616, 0.15, 2.437, 1.695)
            for i in range(-3, 4):
                plate(
                    "metal" if i % 3 else "accent",
                    side * 1.464,
                    i * 0.333,
                    0.714,
                    0.082,
                    0.14,
                    1.399,
                )
                plate(
                    "emit_b" if not i else "trim",
                    side * 1.509,
                    i * 0.333,
                    1.053,
                    0.032,
                    0.105,
                    1.233,
                )
            plate("emit_a", x, 0, 1.683, 0.074, 2.239, 1.711)


def lift(Block, spec):
    part = Block("drive." + spec["id"])
    if spec["kind"] == "vtol-thruster":
        _lift_pod(part, spec["sizeClass"] == "MD")
    elif spec["kind"] == "warp-drive":
        _warp(part, spec["sizeClass"] == "XL")
    else:
        raise ValueError(spec["id"])
    return part
