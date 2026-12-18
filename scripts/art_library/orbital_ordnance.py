"""Six independent, painted flight collectibles. +Y is forward in the atlas."""

from math import cos, hypot, sin, tau

from orbital_drives import drum


# Display envelopes, centred on the atlas animation pivot. X/Z describe the
# circular footprint including the swept silhouette while the item turns.
ENVELOPES = {
    "munition.missile.wisp.sm": (0.18, 0.73, 0.18),
    "munition.missile.comet.md": (0.29, 1.16, 0.29),
    "munition.missile.nova.lg": (0.36, 1.50, 0.36),
    "munition.torpedo.pearl.md": (0.44, 1.66, 0.44),
    "munition.torpedo.manta.lg": (0.54, 2.12, 0.54),
    "munition.torpedo.eclipse.xl": (0.59, 2.46, 0.59),
}


def _bands(part, bands, sides=8):
    """Continuous porcelain silhouette with contrasting paint seams."""
    y, radius = bands[0]
    for index, (stop, end, colour) in enumerate(bands[1:], 1):
        first = len(part.faces)
        drum(part, colour, (0, (y + stop) / 2, 0), stop - y, radius, 1, sides, end)
        for cap in (first + 1, first):
            if (cap == first and index > 1) or (cap > first and index < len(bands) - 1):
                del part.faces[cap]
                del part.slots[cap]
        y, radius = stop, end


def _sweep(part, paint, accent, root, tip, side=1, phase=0):
    """Four attached, two-tone swept tail silhouettes with a narrow silver edge."""
    for i in range(4):
        angle = phase + i * tau / 4
        span = side if i % 2 else 1
        previous = None
        for fraction, colour in ((0, None), (0.69, paint), (0.78, "metal"), (1, accent)):
            radius = 0.28 + (span - 0.28) * fraction
            rear = -0.802 - 0.17 * fraction
            front = root + (tip - root) * fraction
            half = 0.085 - 0.047 * fraction
            quad = []
            for x, y in ((-half, rear), (half, rear), (half, front), (-half, front)):
                quad.append(len(part.verts))
                part.verts.append((
                    x * cos(angle) + radius * sin(angle), y,
                    radius * cos(angle) - x * sin(angle),
                ))
            if previous is None:
                part.faces.append(quad[::-1])
                part.slots.append("trim")
            else:
                for j in range(4):
                    part.faces.append([previous[j - 1], previous[j], quad[j], quad[j - 1]])
                    part.slots.append(colour)
            previous = quad
        part.faces.append(quad)
        part.slots.append(accent)


def _wisp(part):
    _bands(part, [
        (-1, 0.24), (-0.973, 0.37, "emit_a@high"), (-0.88, 0.40, "trim"),
        (-0.84, 0.46, "metal"), (-0.68, 0.46, "blue"),
        (-0.61, 0.46, "emit_a"), (0.34, 0.46, "primary"),
        (0.425, 0.46, "blue"), (0.48, 0.45, "metal"),
        (0.76, 0.30, "primary"), (1, 0.032, "blue"),
    ])
    _sweep(part, "blue", "primary", -0.48, -0.842)


def _comet(part):
    _bands(part, [
        (-1, 0.27), (-0.95, 0.36, "emit_b@high"), (-0.86, 0.43, "metal"),
        (-0.79, 0.49, "trim"), (-0.55, 0.49, "orange"),
        (-0.51, 0.49, "dark"), (-0.45, 0.49, "orange"),
        (0.21, 0.49, "primary"), (0.29, 0.49, "orange"),
        (0.36, 0.49, "primary"), (0.46, 0.48, "orange"),
        (0.55, 0.43, "metal"), (1, 0.039, "secondary"),
    ], 10)
    _sweep(part, "secondary", "orange", -0.354, -0.76, phase=tau / 8)


def _nova(part):
    _bands(part, [
        (-1, 0.31), (-0.967, 0.405, "emit_c@mid"), (-0.88, 0.445, "trim"),
        (-0.802, 0.52, "accent"), (-0.628, 0.52, "secondary"),
        (-0.58, 0.52, "emit_a"), (-0.47, 0.52, "primary"),
        (-0.41, 0.50, "metal"), (0.26, 0.50, "secondary"),
        (0.31, 0.51, "accent"), (0.39, 0.51, "primary"),
        (0.45, 0.49, "accent"), (0.54, 0.465, "metal"),
        (0.805, 0.248, "primary"), (1, 0.04, "accent"),
    ], 12)
    _sweep(part, "primary", "accent", -0.28, -0.818, side=0.84)


def _pearl(part):
    _bands(part, [
        (-1, 0.34), (-0.954, 0.471, "emit_a@high"), (-0.85, 0.52, "metal"),
        (-0.73, 0.63, "blue"), (-0.512, 0.65, "primary"),
        (-0.462, 0.65, "blue"), (-0.422, 0.65, "emit_a"),
        (-0.375, 0.65, "blue"), (0.306, 0.65, "primary"),
        (0.365, 0.64, "metal"), (0.47, 0.615, "blue"),
        (0.69, 0.516, "primary"), (0.86, 0.36, "primary"),
        (0.965, 0.186, "metal"), (1, 0.057, "emit_a"),
    ], 12)
    _sweep(part, "primary", "blue", -0.467, -0.728, phase=tau / 8)


def _manta(part):
    _bands(part, [
        (-1, 0.31), (-0.973, 0.465, "emit_g@mid"), (-0.884, 0.50, "trim"),
        (-0.77, 0.59, "metal"), (-0.621, 0.61, "secondary"),
        (-0.54, 0.61, "yellow"), (-0.492, 0.61, "dark"),
        (-0.443, 0.61, "yellow"), (0.12, 0.61, "secondary"),
        (0.194, 0.61, "primary"), (0.32, 0.61, "metal"),
        (0.39, 0.60, "emit_g@mid"), (0.655, 0.478, "trim"),
        (0.807, 0.332, "secondary"), (1, 0.038, "yellow"),
    ], 10)
    _sweep(part, "secondary", "yellow", -0.32, -0.689, side=0.786, phase=tau / 4)


def _eclipse(part):
    _bands(part, [
        (-1, 0.376), (-0.97, 0.488, "emit_b@high"), (-0.86, 0.56, "trim"),
        (-0.801, 0.637, "metal"), (-0.62, 0.645, "accent"),
        (-0.526, 0.645, "trim"), (-0.49, 0.645, "emit_b"),
        (-0.38, 0.622, "secondary"), (0.17, 0.622, "primary"),
        (0.214, 0.625, "metal"), (0.367, 0.625, "accent"),
        (0.42, 0.615, "emit_b"), (0.638, 0.529, "secondary"),
        (0.834, 0.325, "accent"), (1, 0.06, "metal"),
    ], 12)
    _sweep(part, "accent", "trim", -0.269, -0.78, phase=tau / 8)


def ordnance(Block):
    pieces = []
    motifs = {
        "wisp": _wisp, "comet": _comet, "nova": _nova,
        "pearl": _pearl, "manta": _manta, "eclipse": _eclipse,
    }
    for name, (width, length, _) in ENVELOPES.items():
        part = Block(name)
        motifs[name.split(".")[2]](part)
        # A single transverse scale preserves a circular section and leaves
        # the same visual clearance at every angle of the atlas turntable.
        radial = width / (2 * max(hypot(x, z) for x, _, z in part.verts))
        part.verts = [(x * radial, y * length / 2, z * radial) for x, y, z in part.verts]
        pieces.append(part)
    return pieces
