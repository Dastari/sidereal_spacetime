"""Aft-facing Orbital propulsion. Dimensions and plume origins in socket metres."""

from math import cos, sin, tau


def drum(part, slot, center, length, radius, axis=2, sides=12, end=None):
    """Closed faceted cylinder or taper along a positive local axis."""
    rings = []
    for offset, r in (
        (-length / 2, radius),
        (length / 2, radius if end is None else end),
    ):
        ring = []
        for i in range(sides):
            a = tau * (i + 0.5) / sides
            v = list(center)
            v[axis] += offset
            v[(axis + 1) % 3] += r * cos(a)
            v[(axis + 2) % 3] += r * sin(a)
            ring.append(len(part.verts))
            part.verts.append(tuple(v))
        rings.append(ring)
    a, b = rings
    part.faces.extend([a[::-1], b])
    part.faces.extend([a[i - 1], a[i], b[i], b[i - 1]] for i in range(sides))
    part.slots.extend([slot] * (sides + 2))


def drive(Block, spec):
    part = Block("drive." + spec["id"])
    part.exits = []
    lo, hi = spec["mount"]["envelopeM"]
    limit = spec["mount"]["cells"][0] / 2
    w, h, length = min(hi[0], limit), min(hi[2], limit), -lo[1]
    size = spec["sizeClass"]
    salvaged = "salvaged" in spec["id"]
    resonance = spec["kind"] == "resonance-drive"
    bank = spec["kind"] == "thrust-block"
    rcs = spec["kind"] == "rcs"
    paint = "orange" if salvaged else "accent"
    light = "emit_b@high" if salvaged else "emit_a@high"

    def plate(slot, x, z, width, height, start, stop, bevel=0.06):
        part.panel(
            slot,
            (x - width / 2) * w,
            (z - height / 2) * h,
            width * w,
            height * h,
            -start * length,
            -stop * length,
            bevel * w,
            bevel * w * 0.32,
        )

    def bell(x, z, r):
        radius = min(w, h) * r
        part.exits.append([x * w, -length, z * h, radius])
        for slot, a, b, outer, inner in (
            ("trim", 0.64, 0.81, 0.98, 0.89),
            ("metal", 0.81, 0.855, 0.965, 0.98),
            (paint, 0.855, 0.898, 0.965, 0.965),
            ("dark", 0.898, 0.965, 0.953, 0.925),
            ("blue", 0.965, 0.982, 0.8, 0.8),
            (light, 0.982, 0.992, 0.66, 0.73),
            ("trim", 0.992, 0.996, 0.565, 0.56),
            ("blue", 0.996, 0.998, 0.475, 0.46),
            ("emit_w@mid", 0.998, 1, 0.285, 0.275),
        ):
            drum(
                part,
                slot,
                (x * w, -(a + b) * length / 2, z * h),
                (b - a) * length,
                inner * radius,
                1,
                12,
                outer * radius,
            )
        for i in range(8):
            angle = tau * i / 8
            plate(
                "secondary" if i % 2 else "metal",
                x + 0.88 * r * cos(angle),
                z + 0.88 * r * sin(angle),
                0.18 * r,
                0.18 * r,
                0.904,
                0.964,
                0,
            )

    # All sizes seat on a common flat flange. The neck is visible between the
    # pressure collar and the independently plated drive housing.
    # A partly exposed saddle is visible from the deck. Set the flange
    # back so its face plates still meet the original socket plane.
    jacket = spec["kind"] == "ion-drive" and size != "SM"
    plate("trim", 0, 0, 1.88, 1.88, 0.024 if jacket else 0, 0.073, 0.235)
    if jacket:
        plate("secondary", 0, 0, 1.71, 1.69, 0.028, 0.013, 0.213)
        plate("primary" if not salvaged else paint, 0, 0.49, 1.31, 0.519, 0.018, 0.006, 0.077)
        plate("dark", 0, 0.49, 0.998, 0.33, 0.011, 0.002, 0.041)
        for i in range(3):
            plate("trim", 0, 0.385+i*0.098, 0.889, 0.047, 0.004, 0, 0)
        for side in (-1, 1):
            plate("metal", side*0.752, 0, 0.136, 1.07, 0.023, 0, 0.031)
            plate("emit_b", side*0.56, 0.085, 0.164, 0.063, 0.014, 0.003, 0)
        plate("trim", 0, -0.205, 0.777, 0.582, 0.015, 0, 0.098)
    plate("secondary", 0, 0, 1.63, 1.63, 0.073, 0.184, 0.29)
    if resonance:
        drum(part, "metal", (0, -0.413 * length, 0), 0.572 * length, 0.794 * w, 1, 8)
        for i in range(4):
            drum(
                part,
                "blue" if i % 2 else "trim",
                (0, -(0.255 + 0.116 * i) * length, 0),
                0.049 * length,
                0.877 * w,
                1,
                8,
            )
    else:
        plate("dark", 0, 0, 1.76, 1.76, 0.18, 0.71, 0.33)
    if rcs:
        plate("primary", 0, 0, 1.96, 1.86, 0.16, 0.63, 0.26)
        plate("trim", 0, 0, 1.79, 1.65, 0.63, 0.675, 0.26)
        if size == "SM":
            bell(0, 0, 0.78)
        else:
            for x in (-0.445, 0.445):
                for z in (-0.397, 0.397):
                    bell(x, z, 0.39)
            plate(paint, 0, 0, 0.16, 1.5, 0.673, 0.92)
        return part

    if bank:
        # Flat impulse banks: letterbox, paired columns, staggered triplet,
        # then two tiers either side of a full-height central keel.
        rows, cols = {"SM": (1, 1), "MD": (1, 2), "LG": (1, 3), "XL": (2, 3)}[size]
        for i in range(cols):
            for j in range(rows):
                x, z = (2 * i + 1 - cols) * 0.928 / cols, (
                    2 * j + 1 - rows
                ) * 0.82 / rows
                width, height = 1.78 / cols, 1.54 / rows
                if size == "LG" and i == 1:
                    height *= 0.72
                    z += 0.19
                for slot, start, stop, f in (
                    ("secondary", 0.63, 0.84, 1),
                    ("metal", 0.84, 0.91, 0.91),
                    ("trim", 0.91, 0.962, 0.83),
                    (light, 0.962, 0.986, 0.71),
                    ("emit_w@mid", 0.986, 1, 0.54),
                ):
                    plate(slot, x, z, width * f, height * f, start, stop, 0.095)
                part.exits.append(
                    [x * w, -length, z * h, min(w * width, h * height) * 0.5]
                )
                for side in (-1, 1):
                    plate(
                        "dark",
                        x,
                        z + side * height * 0.113,
                        0.61 * width,
                        0.053 * height,
                        0.983,
                        1,
                        0,
                    )
    elif resonance:
        # Split vanes rise over the spine. One, two and three individual lenses.
        for x, z, r in {
            "SM": [(0, 0, 0.76)],
            "MD": [(-0.46, 0, 0.46), (0.46, 0, 0.46)],
            "LG": [(0, 0.475, 0.45), (-0.46, -0.32, 0.446), (0.46, -0.32, 0.446)],
        }[size]:
            bell(x, z, r)
        for s in (-1, 1):
            for i in range(3):
                plate(
                    "primary",
                    s * (0.34 + i * 0.205),
                    0,
                    0.14,
                    2 - i * 0.115,
                    0.2 + i * 0.072,
                    0.74 + i * 0.072,
                )
                plate(
                    light,
                    s * (0.34 + i * 0.205),
                    0.65,
                    0.055,
                    0.25,
                    0.737 + i * 0.072,
                    0.752 + i * 0.072,
                    0,
                )
    else:
        layout = {
            "SM": [(0, -0.425, 0.414), (0, 0.425, 0.414)],
            "MD": [(0, 0, 0.935)],
            "LG": [(-0.446, 0.436, 0.437), (0.446, 0.436, 0.437), (0, -0.408, 0.55)],
            "XL": [(x, z, 0.472) for x in (-0.48, 0.48) for z in (-0.48, 0.48)],
        }
        if salvaged:
            layout = {
                "SM": [(-0.21, 0, 0.584)],
                "MD": [(-0.354, 0, 0.601), (0.51, 0.357, 0.31), (0.51, -0.357, 0.31)],
                "LG": [(-0.343, 0, 0.646), (0.513, 0, 0.377)],
                "XL": [(-0.365, 0, 0.63), (0.52, 0.468, 0.417), (0.52, -0.468, 0.417)],
            }
        for exit_ in layout[size]:
            bell(*exit_)
        if size == "SM" and not salvaged:
            for s in (-1, 1):
                plate("secondary", s * 0.6, 0, 0.31, 1.63, 0.68, 0.865, 0.125)
                plate(light, s * 0.6, 0, 0.081, 0.74, 0.865, 0.88, 0)
        if size == "XL" and not salvaged:
            plate("metal", 0, 0, 0.101, 1.97, 0.694, 0.89)
            plate("accent", 0, 0, 1.97, 0.105, 0.696, 0.9)
    for side in (-1, 1):
        if resonance:
            for i in range(2):
                plate(
                    "metal",
                    side * 0.833,
                    0,
                    0.107,
                    0.95 - i * 0.21,
                    0.242 + i * 0.11,
                    0.681 + i * 0.105,
                    0.034,
                )
                plate(
                    "emit_a",
                    side * 0.833,
                    0,
                    0.051,
                    0.65 - i * 0.182,
                    0.681 + i * 0.105,
                    0.695 + i * 0.105,
                    0,
                )
            continue
        # Raised armour saddles are separated by recessed service bands.
        count = {"SM": 1, "MD": 2, "LG": 3, "XL": 4}[size]
        for i in range(count):
            start = 0.181 + 0.46 * i / count
            stop = start + 0.435 / count
            plate(
                "primary" if i != 1 or not salvaged else "accent",
                side * 0.798,
                0,
                0.25,
                1.32 if i % 2 else 1.44,
                start,
                stop,
                0.085,
            )
            plate(
                "secondary", side * 0.782, 0.72, 0.311, 0.234, start + 0.013, stop, 0.06
            )
            if not resonance:
                part.panel(
                    "primary" if i % 2 == 0 else "secondary",
                    (-0.657 if side == -1 else 0.03) * w,
                    -stop * length,
                    0.627 * w,
                    (stop - start) * length,
                    0.813 * h,
                    0.956 * h,
                    0.069 * w,
                    0.018 * w,
                    top=True,
                )
        plate(paint, side * 0.891, 0, 0.218, 1.141, 0.642, 0.723, 0.071)
        plate("emit_b", side * 0.887, 0.267, 0.071, 0.37, 0.723, 0.734, 0)
        plate("metal", side * 0.842, 0, 0.263, 1.145, 0.103, 0.147)
        # Inlaid louvres and running lights. Keep within the socket width.
        if not resonance:
            part.panel(
                "trim",
                (side * 0.337 - 0.207) * w,
                -0.383 * length,
                0.414 * w,
                0.174 * length,
                0.955 * h,
                0.966 * h,
                0.037 * w,
                0,
                top=True,
            )
            for j in range(5):
                part.panel(
                    "metal" if j else light,
                    (side * 0.337 - 0.166) * w,
                    -(0.238 + j * 0.032) * length,
                    0.332 * w,
                    0.012 * length,
                    0.966 * h,
                    0.98 * h,
                    0,
                    0,
                    top=True,
                )

        # Recessed, side-facing access panels, depth stops and vent slots.
        def cheek(slot, t, z, width, height, back, front, bevel=0):
            first = len(part.verts)
            part.panel(
                slot,
                (side * t - width / 2) * length,
                (z - height / 2) * h,
                width * length,
                height * h,
                back * w,
                front * w,
                bevel * h,
                0.015 * h if bevel else 0,
            )
            for j in range(first, len(part.verts)):
                a, b, c = part.verts[j]
                part.verts[j] = (side * b, -side * a, c)

        cheek("secondary", 0.413, 0, 0.412, 0.97, 0.91, 0.941, 0.077)
        cheek("trim", 0.314, 0.037, 0.168, 0.78, 0.94, 0.967, 0.045)
        for i in range(5):
            cheek("metal", 0.314, 0.29 - i * 0.128, 0.127, 0.054, 0.963, 0.991)
        cheek("emit_b", 0.313, -0.302, 0.127, 0.046, 0.962, 0.989)
        cheek(
            "accent" if salvaged else "primary",
            0.513,
            0.052,
            0.196,
            0.83,
            0.935,
            0.979,
            0.086,
        )
        cheek("dark", 0.516, 0.181, 0.14, 0.221, 0.976, 0.989)
        cheek(light, 0.509, 0.181, 0.104, 0.074, 0.988, 0.999)
        for k in range(3):
            cheek("metal", 0.477 + k * 0.034, -0.23, 0.018, 0.097, 0.977, 0.991)
        if salvaged:
            for k in range(2):
                cheek(
                    "hazard",
                    0.342 + 0.174 * k,
                    0.595,
                    0.031,
                    0.461,
                    0.884,
                    0.994,
                    0.032,
                )
            cheek("orange", 0.438, -0.446, 0.354, 0.102, 0.943, 0.982)
    if salvaged:
        # Exposed asymmetric bypass and repair patches distinguish the salvaged family.
        drum(
            part,
            "orange",
            (-0.645 * w, -0.448 * length, 0.864 * h),
            0.658 * length,
            0.107 * h,
            1,
            8,
        )
        for i in range(5):
            drum(
                part,
                "trim",
                (-0.645 * w, -(0.166 + 0.144 * i) * length, 0.864 * h),
                0.036 * length,
                0.14 * h,
                1,
                8,
            )
        for i in range(4):
            plate(
                "hazard" if i % 2 else "dark",
                0.807,
                0.52 - i * 0.276,
                0.22,
                0.232,
                0.683,
                0.774,
                0,
            )
    return part
