"""One-metre, quarter-turn service trays. West is -X, north is +Y."""

from math import cos, pi, sin

# Mirrored returns keep every service aligned even when an elbow is turned
# over by the route planner. Offset and cross-section radius are in metres.
_RETURNS = (
    ("blue", 0.086, 0.030),  # data
    ("yellow", 0.165, 0.038),  # atmosphere
    ("metal", 0.241, 0.028),  # coolant
)
_LINES = (("accent", 0, 0.045),) + tuple(
    (slot, sign * offset, radius)
    for slot, offset, radius in _RETURNS
    for sign in (-1, 1)
)


def _sweep(part, slot, path, offset, section):
    """Closed rigid section in the path's transverse / vertical plane."""
    count = len(section)
    start = len(part.verts)
    for i, (x, y, dx, dy) in enumerate(path):
        base = len(part.verts)
        part.verts.extend(
            (x - dy * (offset + u), y + dx * (offset + u), z) for u, z in section
        )
        if i:
            for j in range(count):
                a, b = base + j, base + (j + 1) % count
                part.faces.append([a - count, b - count, b, a])
                part.slots.append(slot)
    part.faces.append(list(reversed(range(start, start + count))))
    part.faces.append(list(range(base, base + count)))
    part.slots.extend([slot, slot])


def _bundle(part, path):
    # Concentric bends, not individually mitered lengths. The innermost
    # conduit retains a 231 mm inside radius and never crosses its neighbour.
    for slot, offset, radius in _LINES:
        section = [
            (radius * cos(a), 0.078 + radius * sin(a))
            for a in ((i + 0.5) * pi / 4 for i in range(8))
        ]
        _sweep(part, slot, path, offset, section)
    for side in (-0.294, 0.294):
        _sweep(
            part,
            "trim",
            path,
            side,
            [(-0.019, 0), (0.019, 0), (0.019, 0.050), (-0.019, 0.050)],
        )


def _port(part, side, feed=False):
    """A keyed retaining clip with a foot on either rail. Author from west."""
    first = len(part.verts)
    if feed:
        _bundle(part, [(0, 0.5, 1, 0), (0.225, 0.5, 1, 0)])
    p = part.panel
    p("dark", 0.026, 0.165, 0.073, 0.670, 0.003, 0.134, 0.014, 0, top=True)
    p("trim", 0.035, 0.160, 0.055, 0.680, 0.126, 0.148, 0.011, 0.004, top=True)
    for y in (0.178, 0.780):
        p("metal", 0.044, y, 0.037, 0.042, 0.146, 0.157, 0, top=True)
    p("yellow", 0.038, 0.415, 0.049, 0.170, 0.147, 0.153, 0, top=True)
    if side != "W":
        # Exact quarter turns about the centre of the tile.
        for i in range(first, len(part.verts)):
            x, y, z = part.verts[i]
            for _ in range("WSEN".index(side)):
                x, y = 1 - y, x
            part.verts[i] = (x, y, z)


def _manifold(part, ports):
    # The four services terminate inside one flanged distribution housing.
    # Short feeds never cross a neighbouring port outside the housing.
    for side in ports:
        _port(part, side, feed=True)
    p = part.panel
    p("dark", 0.192, 0.192, 0.616, 0.616, 0, 0.125, 0.040, 0, top=True)
    p("trim", 0.207, 0.207, 0.586, 0.586, 0.117, 0.142, 0.070, 0.009, top=True)
    for x in (0.265, 0.698):
        for y in (0.265, 0.698):
            p("metal", x, y, 0.037, 0.037, 0.140, 0.153, 0, top=True)
    p("dark", 0.301, 0.301, 0.398, 0.398, 0.141, 0.147, 0.078, 0, top=True)
    if len(ports) > 1:
        # Trace the connected spokes on the inspection plate.
        for side in ports:
            x, y, w, h = {
                "W": (0.324, 0.478, 0.120, 0.044),
                "E": (0.556, 0.478, 0.120, 0.044),
                "N": (0.478, 0.556, 0.044, 0.120),
                "S": (0.478, 0.324, 0.044, 0.120),
            }[side]
            p("emit_a@low", x, y, w, h, 0.145, 0.151, 0, top=True)
        p("metal", 0.422, 0.422, 0.156, 0.156, 0.146, 0.160, 0.045, 0.005, top=True)
    else:
        # A red latched terminal or a capped distribution box.
        slot = "accent" if ports else "blue"
        p(slot, 0.320, 0.320, 0.360, 0.360, 0.146, 0.155, 0.065, 0.004, top=True)
        for y in (0.391, 0.465, 0.539):
            p("dark", 0.466, y, 0.145, 0.042, 0.154, 0.160, 0, top=True)
        p("emit_a@low", 0.383, 0.391, 0.041, 0.190, 0.154, 0.160, 0, top=True)


def utilities(Block):
    straight = Block("utility.straight")
    _bundle(straight, [(0, 0.5, 1, 0), (1, 0.5, 1, 0)])
    _port(straight, "W")
    _port(straight, "E")
    elbow = Block("utility.elbow")
    angles = [i * pi / 12 for i in range(1, 6)]
    _bundle(
        elbow,
        [
            (0, 0.5, 1, 0),
            *((0.5 * sin(a), 1 - 0.5 * cos(a), cos(a), sin(a)) for a in angles),
            (0.5, 1, 0, 1),
        ],
    )
    _port(elbow, "W")
    _port(elbow, "N")
    parts = [straight, elbow]
    for name, ports in (
        ("branch", "WEN"),
        ("junction", "WENS"),
        ("terminal", "W"),
        ("hub", ""),
    ):
        part = Block("utility." + name)
        _manifold(part, ports)
        parts.append(part)
    return parts
