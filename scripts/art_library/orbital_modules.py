"""Fictional hardpoint skins, sealed stores, armour and hatch studies."""

from orbital_drives import drum


def module(Block, spec):
    p = Block("module." + spec["id"])
    lo, hi = spec["mount"]["envelopeM"]
    family, kind, variant = spec["family"], spec["kind"], spec["variant"]
    size = {"SM": 1, "MD": 2, "LG": 3}[spec["sizeClass"]]
    w, d, h = hi[0], -lo[1], hi[2]

    def tile(slot, x, y, z, width, depth, height, cut=0.04):
        p.panel(
            slot,
            x - width / 2,
            z - height / 2,
            width,
            height,
            y - depth / 2,
            y + depth / 2,
            cut,
            cut * 0.31,
        )

    def face(slot, x, z, width, height, a, b, cut=0.03):
        p.panel(
            slot, x - width / 2, z - height / 2, width, height, -a, -b, cut, cut * 0.31
        )

    if kind == "armor-plate":
        n = {"light": 1, "medium": 2, "heavy": 3, "reactive": 4}[variant]
        face("trim", 0, 0, 0.994, 0.994, 0, 0.51 * d, 0.075)
        for i in range(n):
            x = (2 * i + 1 - n) * 0.463 / n
            face(
                "primary" if i % 2 == 0 else "secondary",
                x,
                0,
                0.904 / n,
                0.886,
                0.51 * d,
                0.86 * d,
                0.06,
            )
            for sign in (-1, 1):
                face("metal", x, sign * 0.372, 0.374 / n, 0.036, 0.86 * d, d, 0.008)
            if n == 4:
                face("accent", x, 0, 0.135, 0.522, 0.86 * d, d)
        face("emit_b", 0, -0.465, 0.139, 0.022, 0.509 * d, 0.63 * d, 0)
    elif kind == "hatch":
        # Two cover profiles share the same square opening.
        p.panel(
            "secondary",
            -0.494,
            -0.494,
            0.988,
            0.988,
            0,
            h * 0.4,
            0.074,
            0.015,
            top=True,
        )
        drum(p, "trim", (0, 0, 0.51 * h), 0.23 * h, 0.465, sides=8)
        drum(p, "primary", (0, 0, 0.707 * h), 0.164 * h, 0.406, sides=8)
        for sign in (-1, 1):
            tile("dark", 0.257 * sign, 0, 0.811 * h, 0.057, 0.282, 0.078 * h, 0.014)
            tile(
                "hazard" if variant == "exterior" else "metal",
                0.255 * sign,
                0,
                0.91 * h,
                0.043,
                0.19,
                0.122 * h,
                0.005,
            )
        if variant == "exterior":
            drum(p, "accent", (0, 0, 0.84 * h), 0.16 * h, 0.144, sides=8)
    elif family == "structure":
        # Closed study models in the atlas. In play the door adapter owns the
        # traversable opening, pressure frame and separately animated leaves.
        cargo = kind == "cargo-door"
        dock = kind == "docking-port"
        face("trim", 0, 0, 2 * w, 2 * h, 0, 0.39 * d, 0.119)
        count = size * 2 if cargo else 2
        edge = 0.157 if cargo else 0.21
        pitch = (2 * w - 2 * edge) / count
        for i in range(count):
            x = (i + 0.5 - count / 2) * pitch
            face("secondary", x, 0, pitch - 0.013, 1.973, 0.39 * d, 0.54 * d, 0.066)
            for s in (-1, 1):
                face(
                    "primary",
                    x,
                    s * 0.482,
                    pitch - 0.085,
                    0.872,
                    0.54 * d,
                    0.68 * d,
                    0.099,
                )
                face(
                    "metal",
                    x,
                    s * 0.454,
                    pitch - 0.212,
                    0.082,
                    0.68 * d,
                    0.709 * d,
                    0.017,
                )
                face(
                    "trim",
                    x + s * (pitch / 2 - 0.122),
                    s * 0.728,
                    0.041,
                    0.117,
                    0.68 * d,
                    0.725 * d,
                    0.01,
                )
            face("dark", x, 0, pitch - 0.083, 0.14, 0.54 * d, 0.718 * d)
            face("emit_a", x, 0, pitch * 0.46, 0.035, 0.718 * d, 0.734 * d, 0)
        for s in (-1, 1):
            face("primary", 0, s * 1.052, w * 2 - 0.17, 0.192, 0.39 * d, 0.91 * d, 0.06)
            face("metal", s * (w - 0.093), 0, 0.176, 2.182, 0.39 * d, 0.942 * d)
            for z in (-0.792, 0.782):
                face("secondary", s * (w - 0.102), z, 0.2, 0.397, 0.941 * d, d)
                face("emit_b", s * (w - 0.095), z, 0.053, 0.232, 0.995 * d, d, 0)
            face("trim", s * (w - 0.091), 0, 0.154, 0.518, 0.942 * d, 0.96 * d)
            face("emit_a", s * (w - 0.091), 0.071, 0.088, 0.207, 0.96 * d, d, 0.013)
            for i in range(2 * size):
                face(
                    "hazard" if i % 2 else "dark",
                    s * (0.078 + 0.143 * i),
                    -1.048,
                    0.139,
                    0.122,
                    0.91 * d,
                    d,
                    0,
                )
        if dock or variant == "exterior":
            for s in (-1, 1):
                face("accent", s * (w - 0.278), 0, 0.128, 1.884, 0.686 * d, 0.855 * d)
                if dock:
                    for i in range(size):
                        face(
                            "metal",
                            s * (w - 0.258),
                            0.435 * (i - (size - 1) / 2),
                            0.235,
                            0.254,
                            0.855 * d,
                            d,
                        )
    elif family == "ammunition":
        w, d = w - 0.091, d - 0.091
        cols = (
            size if variant == "ballistic" else 2 if variant == "torpedo" else size + 1
        )
        rows = 2 if size == 3 and variant != "torpedo" else 1
        tile("trim", 0, 0, 0.069, w * 2, d * 2, 0.138)
        for i in range(cols):
            for j in range(rows):
                x, y = (2 * i + 1 - cols) * w / cols, (2 * j + 1 - rows) * d / rows
                a, b = 1.91 * w / cols, 1.89 * d / rows
                z = h * (0.97 if j or rows == 1 else 0.77)
                tile("secondary", x, y, (z + 0.128) / 2, a, b, z - 0.128, 0.069)
                tile("primary", x, y, z - 0.071, a + 0.012, b + 0.014, 0.132)
                for s in (-1, 1):
                    tile(
                        "accent" if variant == "missile" else "orange",
                        x + s * a * 0.341,
                        y,
                        z * 0.555,
                        0.054,
                        b + 0.034,
                        z * 0.863,
                        0.014,
                    )
                tile("metal", x, y + b * 0.5, z * 0.537, a * 0.51, 0.03, z * 0.299)
                tile(
                    "trim",
                    x,
                    y + b * 0.5 + 0.016,
                    z * 0.537,
                    a * 0.318,
                    0.012,
                    0.119,
                    0.01,
                )
                tile(
                    "emit_b",
                    x,
                    y + b * 0.5 + 0.024,
                    z * 0.545,
                    a * 0.169,
                    0.008,
                    0.024,
                    0,
                )
    elif spec["mount"]["frame"] == "face":
        pod = kind == "torpedo-launcher"
        face("trim", 0, 0, 1.935 * w, 1.969 * h, 0, 0.119 * d, 0.185 * w)
        face("secondary", 0, 0, 1.796 * w, 1.753 * h, 0.119 * d, 0.566 * d, 0.25 * w)
        count = size - 1 if pod else size
        for i in range(count):
            x = (2 * i + 1 - count) * 0.894 * w / count
            z = 0.182 * h if count > 2 and i == 1 else 0
            r = 0.799 * w / count
            if pod:
                face("primary", x, z, 2 * r, 1.465 * h, 0.305 * d, 0.918 * d, 0.179 * w)
                face(
                    "accent", x, z, r * 1.63, 1.063 * h, 0.918 * d, 0.988 * d, 0.12 * w
                )
                face("trim", x, z, r * 1.31, 0.912 * h, 0.988 * d, d, 0.15 * w)
            else:
                for slot, t, len_, rad in [
                    ("metal", 0.519, 0.32, 0.91),
                    ("accent", 0.688, 0.098, 0.935),
                    ("trim", 0.813, 0.176, 0.54),
                    ("secondary", 0.942, 0.088, 0.648),
                    ("emit_b", 0.993, 0.014, 0.372),
                ]:
                    drum(p, slot, (x, -t * d, z), len_ * d, r * rad, 1, 8)
        for s in (-1, 1):
            face(
                "primary",
                s * 0.806 * w,
                0,
                0.365 * w,
                1.242 * h,
                0.16 * d,
                0.51 * d,
                0.09 * w,
            )
            for j in range(3):
                face(
                    "trim",
                    s * 0.806 * w,
                    (j - 1) * 0.27 * h,
                    0.224 * w,
                    0.118 * h,
                    0.51 * d,
                    0.534 * d,
                )
    else:
        # Game silhouettes. A common octagonal plinth carries interchangeable
        # painted shells, lens clusters, split translucent bands and marker fins.
        def shell(slot, x, y, z, a, b, c, k=0.087):
            tile(slot, x * w, y * d, z * h, a * w, b * d, c * h, k * w)

        shell("trim", 0, 0, 0.055, 1.875, 1.875, 0.11, 0.195)
        shell("primary", 0, 0, 0.124, 1.733, 1.763, 0.082)
        for s in (-1, 1):
            shell("secondary", 0.68 * s, 0, 0.174, 0.233, 1.372, 0.08)
            shell("emit_a", 0.68 * s, 0.69, 0.164, 0.133, 0.042, 0.034, 0)
        for slot, z, r, t in [
            ("metal", 0.194, 0.662, 0.082),
            ("blue", 0.249, 0.545, 0.066),
            ("emit_a", 0.286, 0.519, 0.02),
            ("trim", 0.354, 0.626, 0.117),
        ]:
            drum(p, slot, (0, 0, z * h), t * h, r * w)
        if kind == "missile-pod":
            for i in range(size):
                x = (2 * i + 1 - size) * 0.895 / size
                a = 1.744 / size
                shell("primary", x, -0.012, 0.66, a, 1.439, 0.623)
                shell("accent", x, -0.75, 0.651, a * 0.713, 0.084, 0.474)
                for j in range(3):
                    shell("trim", x, -0.802, 0.525 + 0.128 * j, a * 0.573, 0.081, 0.048)
                shell("trim", x, 0.715, 0.66, a * 0.915, 0.091, 0.53)
                for n in range(2 + (size == 3)):
                    z = 0.521 + 0.274 * n / (1 + (size == 3))
                    shell("accent", x, 0.783, z, 0.65 * a, 0.129, 0.116)
                    shell("emit_b", x, 0.85, z, 0.28 * a, 0.014, 0.024, 0)
                shell("metal", x, -0.046, 0.966, 0.629 * a, 0.692, 0.065)
        else:
            # Explicit patterns avoid a scale ladder across the three sizes.
            pattern = {
                "point-defense": [[(0, 0.62)], [(-0.34, 0.62), (0.34, 0.62)]],
                "laser-cannon": [
                    [(0, 0.6)],
                    [(0, 0.548), (0, 0.746)],
                    [(-0.401, 0.625), (0.401, 0.625)],
                ],
                "autocannon": [
                    [(0, 0.602)],
                    [(-0.331, 0.61), (0.331, 0.61)],
                    [(-0.41, 0.565), (0, 0.717), (0.41, 0.565)],
                ],
                "flak-cannon": [
                    [(-0.234, 0.611), (0.234, 0.611)],
                    [(-0.227, 0.56), (0.227, 0.56), (0, 0.747)],
                    [(x, z) for x in (-0.273, 0.273) for z in (0.543, 0.725)],
                ],
                "plasma-turret": [[], [(0, 0.659)], [(-0.424, 0.614), (0.424, 0.614)]],
                "railgun": [
                    [],
                    [(-0.228, 0.61), (0.228, 0.61)],
                    [(x, z) for x in (-0.267, 0.267) for z in (0.558, 0.739)],
                ],
            }[kind][size - 1]
            cowl, lamp = {
                "autocannon": ("accent", "emit_b"),
                "laser-cannon": ("white", "emit_a"),
                "railgun": ("blue", "emit_b"),
                "point-defense": ("primary", "emit_a"),
                "flak-cannon": ("orange", "emit_b"),
                "plasma-turret": ("secondary", "emit_c@mid"),
            }[kind]
            shell("secondary", 0, -0.105, 0.6, 1.32, 1.406, 0.403, 0.215)
            # Split cheeks, an off-centre crest and a saddle surround the
            # standard hardpoint. Keep rear-facing details legible from the deck.
            if size == 1:
                shell(cowl, -0.28, -0.116, 0.772, 0.726, 1.28, 0.246, 0.166)
                shell("metal", 0.462, -0.094, 0.72, 0.364, 1.263, 0.242)
                shell("trim", -0.21, -0.164, 0.905, 0.419, 0.591, 0.122)
                shell(lamp, -0.21, 0.14, 0.905, 0.32, 0.035, 0.066, 0)
            if size == 2:
                shell("metal", 0, -0.247, 0.787, 1.694, 0.873, 0.144)
                shell(cowl, 0, -0.165, 0.866, 0.838, 0.755, 0.149, 0.185)
                for j in range(4):
                    shell("dark", 0, -0.426 + j * 0.16, 0.94, 0.519, 0.065, 0.027, 0)
            if size == 3:
                for side in (-1, 1):
                    shell(cowl, side * 0.416, -0.173, 0.798, 0.723, 1.238, 0.213, 0.115)
                    shell("trim", side * 0.416, -0.287, 0.922, 0.471, 0.437, 0.126)
                    shell(lamp, side * 0.416, -0.058, 0.916, 0.302, 0.039, 0.052, 0)
            for s in (-1, 1):
                if kind in ("autocannon", "flak-cannon", "plasma-turret"):
                    for slot, r, t in (
                        ("trim", 0.45, 0.646),
                        (cowl, 0.391, 0.79),
                        ("metal", 0.296, 0.88),
                        ("dark", 0.216, 0.922),
                        (lamp, 0.122, 0.949),
                    ):
                        drum(
                            p,
                            slot,
                            (s * t * w, -0.156 * d, 0.632 * h),
                            0.1 * w,
                            r * w,
                            0,
                            10,
                        )
                else:
                    shell(cowl, s * 0.702, -0.125, 0.625, 0.271, 1.226, 0.388)
                    shell("primary", s * 0.823, -0.11, 0.651, 0.274, 0.786, 0.288)
                    for i in range(4):
                        shell(
                            "trim",
                            s * 0.957,
                            -0.337 + i * 0.149,
                            0.635,
                            0.055,
                            0.069,
                            0.177,
                            0,
                        )
                    shell(lamp, s * 0.842, 0.293, 0.667, 0.137, 0.057, 0.049, 0)
            shell("metal", 0, -0.828, 0.601, 1.02, 0.174, 0.302)
            shell("trim", 0, -0.931, 0.601, 0.798, 0.087, 0.198)
            for i in range(3):
                shell(
                    lamp if i == 2 else "secondary",
                    0,
                    -0.979,
                    0.551 + 0.052 * i,
                    0.564,
                    0.021,
                    0.019,
                    0,
                )
            if kind == "laser-cannon":
                shell("blue", 0, 0.26, 0.778, 0.931, 0.94, 0.113)
                shell(lamp, 0, 0.351, 0.832, 0.483, 0.693, 0.017, 0)
            if kind == "railgun":
                for s in (-1, 1):
                    shell("secondary", s * 0.442, 0.761, 0.621, 0.201, 1.174, 0.303)
                    shell("orange", s * 0.442, 0.824, 0.774, 0.106, 0.814, 0.028, 0)
            if kind == "plasma-turret":
                drum(p, "trim", (0, 0.421 * d, 0.62 * h), 0.492 * d, 0.549 * w, 1, 12)
                drum(p, lamp, (0, 0.642 * d, 0.62 * h), 0.087 * d, 0.573 * w, 1, 12)
            reach = hi[1] / d
            for x, z in pattern:
                r = (
                    0.382
                    if len(pattern) == 1
                    else 0.198 if len(pattern) == 2 else 0.161
                )
                if kind in ("railgun", "laser-cannon"):
                    shell(
                        "metal",
                        x,
                        (reach + 0.479) / 2,
                        z,
                        1.87 * r,
                        reach - 0.539,
                        0.134,
                    )
                    shell(
                        "blue",
                        x,
                        (reach + 0.512) / 2,
                        z,
                        1.13 * r,
                        reach - 0.527,
                        0.146,
                    )
                    shell("emit_a", x, reach - 0.02, z, 0.844 * r, 0.04, 0.087, 0)
                else:
                    colour = "emit_c@mid" if kind == "plasma-turret" else "emit_b"
                    for slot, a, b, f in (
                        ("trim", 0.48, 0.676 * reach, 1),
                        ("metal", 0.676 * reach, 0.826 * reach, 0.73),
                        ("accent", 0.826 * reach, 0.917 * reach, 0.99),
                        ("dark", 0.917 * reach, 0.986 * reach, 0.92),
                        (colour, 0.986 * reach, reach, 0.568),
                    ):
                        drum(
                            p,
                            slot,
                            (x * w, d * (a + b) / 2, z * h),
                            d * (b - a),
                            r * f * w,
                            1,
                            8 if kind != "plasma-turret" else 12,
                        )
    return p
