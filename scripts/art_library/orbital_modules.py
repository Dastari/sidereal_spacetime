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
        latch = len(p.slots)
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
        p.joint(latch, "latch")
    elif family == "structure":
        # Hollow frames for inspection. In play the door adapter owns traversal.
        cargo = kind == "cargo-door"
        dock = kind == "docking-port"
        for side in (-1, 1):
            face("trim", side*(w-0.077), 0, 0.154, 2*h, 0, 0.39*d, 0.026)
            face("trim", 0, side*(h-0.061), 2*w-0.308, 0.122, 0, 0.39*d, 0.026)
        count = size * 2 if cargo else 2
        edge = 0.157 if cargo else 0.21
        pitch = (2 * w - 2 * edge) / count
        for i in range(count):
            leaf=len(p.slots)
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
            p.joint(leaf, "doorL" if x<0 else "doorR")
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
    elif kind in ("missile-pod", "torpedo-launcher"):
        from orbital_launchers import launcher

        return launcher(Block, spec)
    else:
        from orbital_batteries import battery

        return battery(Block, spec)
    return p
