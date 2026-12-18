"""Orbital shutter housings. Moving materials carry a local-axis slide tag."""

from math import cos, pi

from orbital_drives import drum
from orbital_ordnance import ENVELOPES as COLLECTIBLES


# Oversize Aurora studies are atlas-only. Production sockets use their own envelopes.
ENVELOPES = {
    "battery.missile-pod.aurora.xl": ((-2, -2, 0), (2, 2, 5.52)),
    "battery.torpedo-launcher.aurora.xl": ((-2, -8.6, -1.8), (2, 0, 1.8)),
}


# Pair the independent display pieces for export checks only. Aurora reuses
# Nova across both wings. Nothing attaches the collectibles to these meshes.
_DISPLAY = {
    "module.missile-pod.sm": "munition.missile.wisp.sm",
    "module.missile-pod.md": "munition.missile.comet.md",
    "module.missile-pod.lg": "munition.missile.nova.lg",
    "battery.missile-pod.aurora.xl": "munition.missile.nova.lg",
    "module.torpedo-launcher.md": "munition.torpedo.pearl.md",
    "module.torpedo-launcher.lg": "munition.torpedo.manta.lg",
    "battery.torpedo-launcher.aurora.xl": "munition.torpedo.eclipse.xl",
}


def launcher(Block, spec):
    return _housing(
        Block("module." + spec["id"]),
        spec["mount"]["envelopeM"],
        spec["sizeClass"],
    )


def extra_launchers(Block):
    return [_housing(Block(name), bounds, "XL") for name, bounds in ENVELOPES.items()]


def _housing(part, bounds, size):
    lo, hi = bounds
    top = lo[2] == 0
    w, h = hi[0], hi[2]
    # Top plinths face +Y. The wall frame extends outwards from Y=0 towards -Y.
    depth = hi[1] if top else lo[1]
    paint = "orange" if size == "XL" else "accent"

    def face(slot, x, z, width, height, start, stop, cut=0.055):
        part.panel(
            slot, (x - width / 2) * w, (z - height / 2) * h,
            width * w, height * h, start * depth, stop * depth, cut * w, cut * w * 0.23,
        )

    def cap(slot, x, y, width, length, start, stop, cut=0.06):
        part.panel(
            slot, (x - width / 2) * w, (y - length / 2) * abs(depth),
            width * w, length * abs(depth), start * h, stop * h,
            cut * w, cut * w * 0.23, top=True,
        )

    def cheeks(slot, y, z, length, height, inner, outer, cut=0.03):
        # Rotate the panel frame onto each outer flank without reversing winding.
        for sign in (-1, 1):
            begin = len(part.verts)
            part.panel(
                slot, -sign * depth * y - abs(depth) * length / 2, (z - height / 2) * h,
                abs(depth) * length, height * h, inner * w, outer * w, cut * w, cut * w * 0.25,
            )
            for index in range(begin, len(part.verts)):
                u, v, t = part.verts[index]
                part.verts[index] = (sign * v, -sign * u, t)

    def shutters(x, z, a, b, vertical, front):
        """Matched leaves slide 90% of their own span over the fixed cheeks.

        All bays in a bank share one datum on the slide axis. Paint, inset
        and lamp vertices stay inside that leaf, so its bounds drive travel.
        """
        def plate(slot, u, v, width, height, back, out, cut=0):
            if vertical:
                u, v, width, height = v, u, height, width
            face(
                slot, x + u * a, z + v * b, width * a, height * b,
                front + back * w / abs(depth), front + out * w / abs(depth),
                cut * min(a, b * h / w),
            )

        plate("trim", 0, 0, 1, 1, -0.175, -0.071, 0.13)
        plate("metal", 0, 0, 0.92, 0.895, -0.074, -0.059, 0.08)
        plate("dark", 0, 0, 0.86, 0.815, -0.061, -0.052, 0.07)
        along, across = (b * h, a * w) if vertical else (a * w, b * h)
        radius = min(0.214 * along, 0.35 * across)
        direction = 1 if top else -1
        sides, inset = 10, 0.80
        # Check each graphic independently, including the narrow outer bays.
        # Compare the full rotating silhouette to the flat edges of the dark
        # decagon and the inner edge of each fully open leaf.
        leaf_centre, leaf_span = 0.121, 0.234
        open_half = (leaf_centre - leaf_span / 2 + 0.90 * leaf_span) * along
        art_radius = min(open_half, inset * radius * cos(pi / sides))
        display = _DISPLAY[part.name]
        if COLLECTIBLES[display][0] / 2 > art_radius:
            raise ValueError(f"{display} eclipses the open graphic on {part.name} at {x}")
        for slot, fraction, offset in (
            ("blue", 1, -0.048), ("emit_a", 0.91, -0.04), ("dark", inset, -0.032),
        ):
            drum(
                part, slot, (x * w, front * depth + direction * offset * w, z * h),
                0.012 * w, fraction * radius, axis=1, sides=sides,
            )

        for s in (-1, 1):
            if vertical:
                tag = "slideUp" if s > 0 else "slideDown"
            else:
                tag = "slideR" if s > 0 else "slideL"
            start = len(part.faces)
            plate("primary", s * leaf_centre, 0, leaf_span, 0.768, -0.022, 0.046, 0.045)
            plate(paint, s * 0.146, 0, 0.152, 0.672, 0.043, 0.065, 0.038)
            plate("trim", s * 0.061, 0, 0.065, 0.33, 0.045, 0.071)
            plate("emit_b", s * 0.061, 0, 0.024, 0.205, 0.07, 0.076)
            part.joint(start, tag)
            for v in (-0.27, 0.27):
                plate("metal", s * 0.364, v, 0.126, 0.056, -0.053, -0.032)
            plate("emit_a", s * 0.36, 0, 0.032, 0.184, -0.053, -0.031)

    if top:
        # Stepped socket, luminous gasket and two raised corner catches.
        cap("trim", 0, 0, 1.95, 1.95, 0, 0.091, 0.25)
        cap("metal", 0, 0, 1.83, 1.83, 0.089, 0.132, 0.24)
        for s in (-1, 1):
            cap("primary", s * 0.753, 0, 0.302, 1.39, 0.126, 0.197)
            cap("secondary", s * 0.755, 0, 0.242, 0.59, 0.193, 0.222)
            face("emit_a", s * 0.753, 0.161, 0.172, 0.028, 0.69, 0.702, 0.012)
            for y in (-0.793, 0.793):
                drum(part, "dark", (s * 0.541*w, y*w, 0.135*h), 0.033*w, 0.05*w, sides=6)
            cap("trim", 0.755 * s, 0, 0.132, 0.367, 0.22, 0.23, 0.03)
            cap(paint, 0.755 * s, -0.016, 0.09, 0.202, 0.229, 0.235, 0.016)
        face("secondary", 0, 0.074, 0.91, 0.102, 0.874, 0.993)
        for x in (-0.33, -0.205, 0.205, 0.33):
            face("metal", x, 0.074, 0.062, 0.062, 0.986, 0.999, 0)
        face("emit_b", 0, 0.074, 0.182, 0.021, 0.991, 1, 0)
        for slot, r, z, thickness in (
            ("dark", 0.655, 0.177, 0.096), ("blue", 0.563, 0.244, 0.051),
            ("emit_a", 0.541, 0.279, 0.024), ("metal", 0.683, 0.315, 0.062),
        ):
            drum(part, slot, (0, 0, z * h), thickness * h, r * w)

        # Single narrow tower, pair of joined pods, stepped triptych, split wings.
        # A bank is (centre X, panel width, roof height, forward datum).
        banks = {
            "SM": [(0, 1.31, 0.98, 0.827)],
            "MD": [(-0.465, 0.895, 0.889, 0.902), (0.465, 0.895, 0.889, 0.902)],
            "LG": [(-0.688, 0.531, 0.797, 0.684), (0, 0.788, 0.979, 0.913),
                   (0.688, 0.531, 0.797, 0.684)],
            "XL": [(-0.551, 0.842, 0.945, 0.85), (0.551, 0.842, 0.945, 0.85)],
        }[size]
        cap("trim", 0, 0, 1.614, 1.23, 0.335, 0.46, 0.13)
        if size in ("SM", "XL"):
            for s in (-1, 1):
                x = s * (0.755 if size == "SM" else 0.201)
                face("secondary", x, 0.553, 0.231, 0.36, -0.695, 0.542, 0.092)
                face(paint, x, 0.554, 0.19, 0.206, 0.531, 0.599)
                face("emit_a", x, 0.569, 0.091, 0.103, 0.598, 0.606, 0.02)
        if size == "XL":
            face("metal", 0, 0.62, 0.245, 0.62, -0.88, 0.526)
            face("blue", 0, 0.744, 0.176, 0.45, -0.568, 0.588)
            face("emit_a", 0, 0.795, 0.07, 0.277, 0.581, 0.61)
        for x, a, roof, front in banks:
            face("secondary", x, (roof + 0.312) / 2, a, roof - 0.312, -0.793, front - 0.12, 0.135)
            cap("primary", x, -0.414, a * 1.031, 0.805, 0.353, roof + 0.01, 0.112)
            cap(paint, x, -0.125, a * 1.042, 0.218, 0.342, roof + 0.013, 0.038)
            cap("metal", x, 0.316, a * 0.817, 0.587, roof - 0.056, roof + 0.006)
            for i in range(3):
                cap("dark", x, 0.176 + i * 0.142, a * 0.53, 0.062, roof, roof + 0.009, 0)
            face("trim", x, 0.614, a * 0.764, 0.292, -0.815, -0.885)
            for i in range(3):
                face("metal", x, 0.539 + 0.074*i, a * 0.55, 0.037, -0.883, -0.904, 0)
            face("emit_b", x, 0.723, a * 0.4, 0.015, -0.883, -0.892, 0)
            shutters(x, 0.644 if size == "SM" else 0.567, a * 0.971,
                     {"SM": 0.55, "MD": 0.473, "LG": 0.398, "XL": 0.456}[size],
                     size != "SM", front)
            if roof > 0.91 and size != "SM":
                face("trim", x, 0.846, a * 0.888, 0.123, front - 0.144, front - 0.017)
                face("emit_a", x, 0.846, a * 0.52, 0.041, front - 0.02, front, 0.013)
        flank = {"SM": 0.871, "MD": 0.926, "LG": 0.967, "XL": 0.99}[size]
        cheeks("trim", 0.201, 0.571, 0.65, 0.252, flank - 0.055, flank, 0.076)
        cheeks("metal", 0.19, 0.574, 0.509, 0.198, flank - 0.004, flank + 0.004)
        for i in range(3):
            cheeks("dark", 0.19, 0.522 + 0.045 * i, 0.358, 0.022,
                    flank + 0.002, flank + 0.008, 0)
        cheeks("emit_b", 0.19, 0.648, 0.222, 0.017, flank + 0.003, flank + 0.009, 0)
        for x, a, roof, _ in banks:
            cap("secondary", x, -0.542, a * 0.713, 0.358, roof + 0.009, roof + 0.016)
            cap("metal", x, -0.556, a * 0.547, 0.144, roof + 0.015, roof + 0.019, 0)
    else:
        # Wall housings sit flat on their mount. Longitudinal breaks in the
        # external cladding let a single spine, double hull and wide fan read
        # differently from above even with the shutters fully closed.
        face("trim", 0, 0, 1.971, 1.93, 0, 0.097, 0.236)
        face("metal", 0, 0, 1.891, 1.817, 0.096, 0.161, 0.175)
        face("dark", 0, 0, 1.559, 1.06 if size == "XL" else 1.499, 0.159, 0.748, 0.177)
        if size == "MD":
            banks = [(0, 1.656, 1.525, 0.968)]
        elif size == "LG":
            banks = [(s * 0.478, 0.916, 1.655, 0.968) for s in (-1, 1)]
            cap(paint, 0, -0.358, 0.394, 0.526, 0.599, 0.964)
        else:
            banks = [(-0.671, 0.596, 1.202, 0.827), (0, 0.701, 1.872, 0.974),
                     (0.671, 0.596, 1.202, 0.827)]
        for x, a, b, front in banks:
            face("secondary", x, 0, a * 0.923, b * 0.929, 0.142, front - 0.023, 0.149)
            for slot, start, stop, span in (
                ("primary", 0.171, 0.352, 1), (paint, 0.359, 0.42, 1.018),
                ("metal", 0.46, 0.663, 0.992), ("primary", 0.702, front - 0.051, 1),
            ):
                face(slot, x, 0, a * span, b * span, start, stop, 0.139)
            cap("trim", x, -0.557, a * 0.686, 0.156, b * 0.469, b * 0.521)
            for i in range(3):
                cap("metal", x, -0.511 - 0.047 * i, a * 0.508, 0.018, b * 0.517, b * 0.529, 0)
            cap("emit_a", x, -0.444, a * 0.67, 0.018, b * 0.451, b * 0.497, 0)
            shutters(x, 0, a, 1.125 if size == "XL" else b, size != "MD", front)
        for s in (-1, 1):
            face("trim", s * 0.879, 0, 0.206, 0.834, 0.099, 0.664)
        cheeks(paint, 0.247, 0, 0.152, 0.692, 0.944, 0.99, 0.069)
        cheeks("trim", 0.244, 0, 0.115, 0.379, 0.988, 0.995)
        cheeks("emit_b", 0.244, 0, 0.072, 0.103, 0.991, 1)
        cheeks("metal", 0.507, 0, 0.279, 0.719, 0.975, 0.989, 0.102)
        cheeks("secondary", 0.507, 0, 0.248, 0.571, 0.988, 0.996)
        for i in range(5):
            cheeks("dark", 0.436 + i * 0.035, 0, 0.014, 0.359, 0.993, 0.999, 0)
        for x, a, b, front in banks:
            cap("trim", x, -0.261, a * 0.621, 0.128, b * 0.498, b * 0.514)
            cap("metal", x, -0.261, a * 0.44, 0.082, b * 0.511, b * 0.519)
            cap("secondary", x, -0.746, a * 0.639, 0.065, b * 0.49, b * 0.518)
            cap("emit_b", x, -0.746, a * 0.444, 0.021, b * 0.515, b * 0.521, 0)
    return part
