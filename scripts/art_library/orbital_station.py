"""Shared station sockets in metres. Deck Z=0, fronts face -Y, glazing faces inward.
The generator puts one post at each wall joint and one newel at each rail joint.
The wall ends and curved frames therefore stop exactly half a post short.
"""

from math import atan2, cos, pi, sin, sqrt

# Export envelopes are in author coordinates. Station decks have a 4 m pitch
# independent of the small-ship shell profile. Heights include the stair guard.
SOCKETS = {
    # lower bound, upper bound, inclusive triangle ceiling
    "floor": ((0, 0, -0.2), (4, 4, 0), 60),
    "quadrant": ((0, 0, -0.2), (8, 8, 0), 240),
    "wall": ((0.2, -0.2, 0), (3.8, 0.2, 4), 220),
    "window": ((0.2, -0.2, 0), (3.8, 0.2, 4), 170),
    "arc": ((0.2, 0.2, 0), (8.2, 8.2, 4), 750),
    "rail": ((0.2, -0.2, 0), (3.8, 0.2, 1.1), 100),
    "post": ((-0.2, -0.2, 0), (0.2, 0.2, 4), 100),
    "newel": ((-0.2, -0.2, 0), (0.2, 0.2, 1.1), 75),
    "shop": ((0, 0, 0), (4, 3, 4), 750),
    "check": ((0, 0, 0), (4, 4, 3.6), 750),
    "belt": ((0, 0, 0), (4, 2, 1.1), 540),
    "rack": ((0, 0, 0), (4, 2, 3.6), 750),
    "array": ((0, 0, -0.48), (8, 4, 0.1), 580),
    "stair": ((0.2, 0, 0), (3.8, 8, 5.1), 750),
    "conduit": ((0, -0.56, 0), (4, -0.2, 0.8), 630),
    "bench": ((0, 0, 0), (4, 1, 1.1), 430),
    "store": ((0, 0, 0), (4, 0.5, 4), 420),
    "case": ((0, 0, 0), (2, 0.5, 2.5), 620),
    "locker": ((0, 0, 0), (2, 0.5, 2.5), 620),
    "cubby": ((0, 0, 0), (2, 0.5, 2.5), 650),
    "island": ((0, 0, 0), (2, 1, 1.4), 610),
    "diner": ((0, 0, 0), (4, 1, 2.6), 1500),
    "lantern": ((0, 0, 0), (4, 0.4, 0.9), 930),
    "facade": ((0, 0.2, 0), (4, 1.7, 8), 1900),
    "jetway": ((0, 0, -0.4), (4, 8, 4), 1320),
    "shutter": ((0.44, 0, 0), (3.56, 0.12, 1.325), 640),
    "beacon": ((0, 0, 0), (4, 4, 6), 1520),
    "vault": ((0, 0, 0), (4, 8, 3.5), 490),
    "vaultEnd": ((0, 0, 0), (8, 0.18, 3.5), 520),
    "board": ((0, 0, 0), (4, 0.5, 4), 480),
    "stanchion": ((0, 0, 0), (1, 1, 2), 600),
    "orbit": ((0, 0, 0), (3.5, 3.5, 1.7), 920),
    "dais": ((-1.6, -1.6, 0), (1.6, 1.6, 0.65), 1150),
    "globe": ((-1.3, -1.3, -1.3), (1.3, 1.3, 1.3), 1300),
    "crown": ((0, 0, 0), (4, 4, 1.7), 950),
    "plating": ((0, 0.2, 0), (4, 1.7, 8), 900),
    "intake": ((0, 0.2, 0), (4, 1.7, 8), 900),
    "bumper": ((0, 0, 0), (9.5, 9.5, 8), 1450),
    "desk": ((0, 0, 0), (4, 3, 4), 750),
    "canteen": ((0, 0, 0), (4, 3, 4), 750),
    "soffit": ((0.24, 0.24, -0.52), (3.76, 3.76, -0.2), 580),
}


def _face(part, slot, points):
    start = len(part.verts)
    part.verts.extend(points)
    part.faces.append(list(range(start, len(part.verts))))
    part.slots.append(slot)


def _box(part, slot, x, y, z, width, depth, height, cut=0):
    part.panel(slot, x, y, width, depth, z, z + height, cut, top=True)


def _inlay(part, slot, x, y, z, width, depth):
    _face(
        part,
        slot,
        [(x, y, z), (x + width, y, z), (x + width, y + depth, z), (x, y + depth, z)],
    )


def _front(part, slot, x, y, z, width, height):
    _face(
        part,
        slot,
        [(x, y, z), (x + width, y, z), (x + width, y, z + height), (x, y, z + height)],
    )


def _floor(p):
    _box(p, "secondary", 0, 0, -0.2, 4, 4, 0.157)
    # One bevel catches the light without subdividing a 4 m panel into mesh cells.
    _box(p, "deck", 0.012, 0.012, -0.044, 3.976, 3.976, 0.044, 0.108)


def _stud(p, x, y, z, size=0.043):
    # Two inlaid quads per countersunk fixing. The dark washer stays readable
    # at a distance, without a cylinder for every bolt on a row of lockers.
    for f, slot in ((1, "dark"), (0.5, "metal")):
        a = size * f
        _front(p, slot, x - a / 2, y - (1 - f) * 0.006, z - a / 2, a, a)


def _wall(p):
    _box(p, "secondary", 0.2, -0.123, 0, 3.6, 0.323, 3.81)
    p.panel("primary", 0.24, 0.29, 3.52, 3.25, -0.122, -0.175, 0.126, 0.028)
    _box(p, "trim", 0.2, -0.2, 0.06, 3.6, 0.095, 0.156)
    _box(p, "metal", 0.2, -0.185, 3.56, 3.6, 0.095, 0.22)
    _front(p, "dark", 0.64, -0.192, 3.585, 2.72, 0.17)
    _front(p, "emit_b", 0.72, -0.2, 3.62, 2.56, 0.1)
    # A continuous horizontal equipment datum above all 2.5 m cabinets.
    _front(p, "trim", 0.274, -0.179, 2.671, 3.452, 0.029)
    _front(p, "trim", 2.64, -0.178, 0.34, 0.035, 3.15)
    _front(p, "dark", 0.49, -0.18, 2.856, 1.027, 0.462)
    for i in range(4):
        _front(p, "metal", 0.531, -0.187, 2.91 + i * 0.108, 0.945, 0.042)
    for x in (0.424, 2.538, 2.778, 3.575):
        for z in (0.481, 2.558, 2.799, 3.389):
            _stud(p, x, -0.18, z, 0.051)
    for x in (3.002, 3.253):
        _face(p, "accent", [(x, -0.18, 2.981), (x + 0.173, -0.18, 2.981),
                            (x + 0.376, -0.18, 3.219), (x + 0.203, -0.18, 3.219)])
    for x in [0.44, 3.29]:
        for i in range(3):
            _front(p, "dark", x, -0.178, 0.54 + i * 0.091, 0.27, 0.049)
    _box(p, "trim", 0.21, -0.13, 3.81, 3.58, 0.254, 0.19)


def _window(p):
    _front(p, "glass_canopy", 0.2, 0, 0.4, 3.6, 3.18)
    for z in (0, 3.56):
        _box(p, "secondary", 0.2, -0.18, z, 3.6, 0.36, 0.44)
        _box(p, "metal", 0.2, -0.199, z + 0.116, 3.6, 0.39, 0.092)
    for x in (0.22, 3.55):
        p.panel("primary", x, 0.14, 0.23, 3.61, 0.19, -0.192, 0.05)
        _front(p, "emit_a", x + 0.086, -0.2, 2.57, 0.058, 0.893)
    _box(p, "trim", 0.2, -0.047, 2.91, 3.6, 0.094, 0.071)
    _front(p, "emit_a", 0.63, -0.2, 0.255, 2.74, 0.048)


_SEGMENTS = 16


def _sweep(p, slot, profile, closed=True):
    # Profile coordinates are (radius, height), ordered with the glass on
    # the inside. Terminate every ring in the same post plane, even the lip.
    last = None
    for i in range(_SEGMENTS + 1):
        theta = i * pi / (2 * _SEGMENTS)
        ring = []
        for r, z in profile:
            if i == 0:
                x, y = sqrt(r * r - 0.04), 0.2
            elif i == _SEGMENTS:
                x, y = 0.2, sqrt(r * r - 0.04)
            else:
                x, y = r * cos(theta), r * sin(theta)
            ring.append((x, y, z))
        if last is not None:
            for j in range(0 if closed else 1, len(profile)):
                _face(p, slot, [last[j - 1], ring[j - 1], ring[j], last[j]])
        last = ring


def _arc(p):
    _sweep(p, "glass_canopy", [(8, 3.56), (8, 0.44)], False)
    for z in (0, 3.56):
        _sweep(
            p,
            "secondary",
            [(7.816, z), (8.184, z), (8.184, z + 0.44), (7.816, z + 0.44)],
        )
        _sweep(p, "emit_a", [(7.801, z + 0.316), (7.801, z + 0.261)], False)
    _sweep(p, "trim", [(7.951, 2.91), (8.049, 2.91), (8.049, 2.981), (7.951, 2.981)])
    for k in (4, 8, 12):
        angle = k * pi / (2 * _SEGMENTS)
        start = len(p.verts)
        _box(p, "metal", 7.855, -0.073, 0.44, 0.29, 0.146, 3.12)
        _box(p, "primary", 7.816, -0.096, 0.44, 0.368, 0.192, 0.67)
        _box(p, "primary", 7.816, -0.096, 3.01, 0.368, 0.192, 0.55)
        for i in range(start, len(p.verts)):
            x, y, z = p.verts[i]
            p.verts[i] = (
                x * cos(angle) - y * sin(angle),
                x * sin(angle) + y * cos(angle),
                z,
            )


def _quadrant(p):
    # Matching fan including both radial seams. No overhanging square corners.
    for i in range(_SEGMENTS):
        a = i * pi / (2 * _SEGMENTS)
        b = (i + 1) * pi / (2 * _SEGMENTS)
        x, y = (8 * cos(a), 8 * sin(a))
        u, v = (8 * cos(b), 8 * sin(b))
        _face(p, "deck", [(0, 0, 0), (x, y, 0), (u, v, 0)])
        _face(p, "secondary", [(0, 0, -0.2), (u, v, -0.2), (x, y, -0.2)])
        _face(p, "secondary", [(x, y, -0.2), (u, v, -0.2), (u, v, 0), (x, y, 0)])
    _front(p, "secondary", 0, 0, -0.2, 8, 0.2)
    _face(p, "secondary", [(0, 8, -0.2), (0, 0, -0.2), (0, 0, 0), (0, 8, 0)])


def _post(p):
    high = p.name == "station.post"
    h = 4 if high else 1.1
    toe = 0.44 if high else 0.172
    cap = 0.44 if high else 0.113
    _box(p, "secondary", -0.2, -0.2, 0, 0.4, 0.4, toe)
    _box(p, "primary", -0.2, -0.2, toe, 0.4, 0.4, h - toe - cap)
    _box(p, "trim", -0.2, -0.2, h - cap, 0.4, 0.4, cap)


def _rail(p):
    _box(p, "trim", 0.2, -0.139, 0, 3.6, 0.278, 0.172)
    _box(p, "primary", 0.2, -0.087, 0.987, 3.6, 0.174, 0.113)
    _front(p, "glass_canopy", 0.2, 0, 0.172, 3.6, 0.815)
    _box(p, "emit_a", 0.2, -0.05, 0.913, 3.6, 0.1, 0.045)
    _box(p, "secondary", 1.957, -0.077, 0.171, 0.086, 0.154, 0.817)


def _shop(p):
    # Staggered backlit shelves and a point-of-sale screen face the concourse.
    _box(p, "secondary", 0, 2.79, 0, 4, 0.21, 4)
    for x in (0, 3.8):
        _box(p, "trim", x, 0.096, 0, 0.2, 2.694, 4)
        _box(p, "primary", x, 0.024, 0.17, 0.2, 0.075, 2.45, 0.018)
        _front(p, "emit_a", x + 0.061, 0.006, 0.37, 0.078, 2.2)
    _box(p, "primary", 0.2, 0.021, 2.884, 3.6, 0.599, 1.116)
    _front(p, "dark", 0.44, 0.009, 2.94, 3.12, 0.72)
    _box(p, "accent", 0.2, 0, 2.658, 3.6, 0.69, 0.226)
    _box(p, "emit_b", 0.23, 0.141, 2.601, 3.54, 0.102, 0.057)
    if p.name == "station.desk":
        # Recessed flight display, two ticket terminals and a document intake.
        p.panel("trim", 0.33, 0.91, 3.34, 1.72, 2.78, 2.58, 0.15)
        _front(p, "dark", 0.48, 2.57, 1.02, 3.04, 1.48)
        for i in range(6):
            z = 2.27 - 0.206 * i
            _front(p, "emit_b", 0.61, 2.56, z, 0.264, 0.094)
            _front(p, "emit_a", 1.03, 2.56, z, 0.93 + i % 3 * 0.29, 0.081)
            _front(p, "emit_a", 2.98, 2.56, z, 0.36, 0.096)
        for x in (1.41, 2.88):
            _box(p, "primary", x, 0.32, 0, 0.72, 0.52, 1.31, 0.08)
            p.panel("dark", x - 0.07, 1.13, 0.86, 0.86, 0.62, 0.24, 0.085)
            _front(p, "emit_a", x + 0.04, 0.232, 1.42, 0.64, 0.46)
            _front(p, "emit_b", x + 0.14, 0.232, 1.26, 0.44, 0.062)
    elif p.name == "station.canteen":
        # A fitted hot bar with three pendants and a bank of dispensers.
        _box(p, "trim", 0.21, 2.13, 0, 3.58, 0.655, 0.93)
        for i in range(3):
            x = 0.75 + i * 1.24
            _box(p, "metal", x - 0.03, 1.19, 2.426, 0.06, 0.06, 1.57)
            _box(p, "emit_b", x - 0.139, 1.08, 2.03, 0.278, 0.28, 0.43, 0.058)
            _box(p, "accent", x - 0.19, 1.03, 2.43, 0.38, 0.38, 0.105)
            p.panel("primary", x - 0.44, 0.93, 0.88, 1.23, 2.77, 2.16, 0.11, 0)
            _front(p, "dark", x - 0.28, 2.147, 1.04, 0.56, 0.68)
            _front(p, "emit_b", x - 0.27, 2.146, 1.81, 0.54, 0.18)
        for i in range(4):
            _box(p, "accent", 1.31 + 0.258 * i, 0.294, 1.066, 0.213, 0.22, 0.31)
    else:
        for z in (0.68, 1.36, 2.04):
            _box(p, "primary", 0.2, 2.29, z, 3.6, 0.5, 0.088)
            _front(p, "emit_b", 0.4, 2.28, z + 0.022, 3.2, 0.044)
            for i in range(6):
                x = 0.347 + i * 0.573
                _box(
                    p,
                    ("accent", "metal", "trim")[i % 3],
                    x,
                    2.375,
                    z + 0.088,
                    0.435,
                    0.364,
                    0.292 + i % 2 * 0.149,
                )
                _front(p, "primary", x + 0.050, 2.369, z + 0.21, 0.315, 0.061)
    _box(p, "secondary", 0.33, 0.26, 0, 2.21, 0.693, 0.961)
    p.panel("primary", 0.347, 0.13, 2.174, 0.71, 0.36, 0.196, 0.094)
    _box(p, "trim", 0.26, 0.114, 0.957, 2.35, 0.876, 0.109, 0.071)
    p.panel("dark", 0.476, 1.06, 0.638, 0.433, 0.537, 0.399, 0.048)
    _front(p, "emit_a", 0.531, 0.395, 1.128, 0.528, 0.294)


def _check(p):
    # Symmetric lane with overhead scanner, low queues, inset badge terminals.
    for x in (0.385, 3.041):
        _box(p, "secondary", x, 0.19, 0, 0.574, 3.62, 0.79, 0.122)
        _box(p, "metal", x + 0.04, 0.291, 0.78, 0.494, 3.418, 0.119, 0.096)
        _box(p, "accent", x + 0.089, 0.479, 0.898, 0.396, 0.738, 0.298, 0.037)
        _inlay(p, "dark", x + 0.133, 0.499, 1.2, 0.309, 0.44)
        _inlay(p, "emit_a", x + 0.161, 0.532, 1.21, 0.253, 0.368)
        _box(p, "primary", x, 1.47, 0.89, 0.574, 0.95, 2.35, 0.099)
        p.panel("trim", x + 0.077, 1.073, 0.42, 1.957, 1.58, 1.414, 0.073)
        _front(p, "emit_a", x + 0.19, 1.406, 1.233, 0.194, 1.595)
        for i in range(4):
            _front(p, "hazard", x + 0.085 + i * 0.105, 0.178, 0.336, 0.053, 0.205)
    _box(p, "secondary", 0.259, 1.384, 3.232, 3.482, 1.12, 0.368, 0.154)
    _front(p, "emit_b", 0.871, 1.374, 3.373, 2.258, 0.111)
    _box(p, "trim", 0.959, 1.616, 3.084, 2.082, 0.668, 0.152)
    _box(p, "emit_a", 1.31, 1.733, 3.034, 1.38, 0.434, 0.051)


def _belt(p):
    _box(p, "dark", 0, 0.119, 0.362, 4, 1.762, 0.188)
    for y in (0.031, 1.713):
        _box(p, "secondary", 0, y, 0.373, 4, 0.256, 0.391)
        for x in (0.172, 3.331):
            _box(p, "metal", x, y, 0, 0.497, 0.256, 0.375)
        _inlay(p, "hazard", 0.269, y + 0.019, 0.769, 3.462, 0.217)
        for i in range(10):
            x = 0.402 + i * 0.337
            _face(
                p,
                "dark",
                [
                    (x, y + 0.019, 0.774),
                    (x + 0.131, y + 0.019, 0.774),
                    (x + 0.253, y + 0.236, 0.774),
                    (x + 0.122, y + 0.236, 0.774),
                ],
            )
    for i in range(16):
        _box(p, "metal", i * 0.25 + 0.015, 0.286, 0.541, 0.22, 1.428, 0.152)
    for x in (0.22, 2.22):
        for d in (-1, 1):
            _face(
                p,
                "emit_a",
                [
                    (x, 1, 0.698),
                    (x + 0.238, 1, 0.698),
                    (x - 0.08, 1 + 0.411 * d, 0.698),
                    (x - 0.218, 1 + 0.411 * d, 0.698),
                ][::d],
            )


def _rack(p):
    for z in (0.203, 1.268, 2.333, 3.398):
        _box(p, "trim", 0.18, 0.103, z, 3.64, 1.794, 0.115)
        _front(p, "hazard", 0.25, 0.096, z + 0.024, 3.5, 0.067)
        if z > 3:
            continue
        for i in range(3):
            x = 0.34 + i * 1.138
            colour = ("secondary", "accent", "metal")[(int(z) + i) % 3]
            _box(p, colour, x, 0.265, z + 0.115, 1.044, 1.453, 0.803)
            _box(p, "dark", x - 0.01, 0.229, z + 0.669, 1.064, 1.536, 0.114)
            for dx in (0.081, 0.884):
                _front(p, "primary", x + dx, 0.206, z + 0.129, 0.079, 0.771)
            _front(p, "dark", x + 0.282, 0.253, z + 0.296, 0.48, 0.187)
            _front(p, "emit_a", x + 0.346, 0.24, z + 0.346, 0.24, 0.08)
    for x in (0, 3.82):
        for y in (0.051, 1.689):
            _box(p, "secondary", x, y, 0, 0.18, 0.26, 3.6)
            _box(p, "accent", x + 0.01, y - 0.014, 3.03, 0.159, 0.275, 0.433)


def _array(p):
    # Two banks share a structural axis. Repeating sockets line up end-to-end.
    _box(p, "secondary", 0, 1.768, -0.461, 8, 0.464, 0.445)
    for x in (0.02, 3.793, 7.566):
        _box(p, "accent", x, 1.615, -0.473, 0.414, 0.77, 0.547, 0.125)
    for y in (0, 2.14):
        _box(p, "metal", 0, y, -0.198, 8, 1.86, 0.084)
        for i in range(4):
            x = 0.052 + 1.99 * i
            _box(p, "secondary", x, y + 0.069, -0.132, 1.934, 1.721, 0.147)
            _inlay(p, "dark", x + 0.051, y + 0.125, 0.021, 1.832, 1.612)
            for j in range(4):
                _inlay(
                    p, "secondary", x + 0.091 + j * 0.44, y + 0.165, 0.029, 0.414, 1.532
                )
            for j in range(3):
                _inlay(p, "metal", x + 0.08, y + 0.515 + j * 0.389, 0.035, 1.774, 0.023)
            _inlay(p, "emit_a", x + 0.091, y + 0.844, 0.039, 0.087, 0.073)


def _stair(p):
    # The treads sit in two continuous stringers. Treads terminate at 4 m, leaving
    # both landings open. The two handrails follow the same 1:2 gradient.
    for i in range(20):
        y = 0.4 * i
        z = (i + 1) * 0.2
        _box(p, "secondary", 0.475, y, z - 0.2, 3.05, 0.4, 0.2)
        if i:
            _front(p, "primary", 0.527, y - 0.006, z - 0.179, 2.946, 0.124)
        _inlay(
            p,
            "emit_a" if i % 4 == 0 else "trim",
            0.562,
            y + 0.022,
            z + 0.003,
            2.876,
            0.041,
        )
    # The top edge of each balustrade stops at the near face of a
    # 0.4 m newel. Only the flush walking surface reaches the next slab.
    for x in (0.2, 3.457):
        start = len(p.verts)
        _box(p, "trim", x, 0, 0, 0.343, 7.8, 0.316)
        _box(p, "glass_canopy", x + 0.146, 0.041, 0.311, 0.051, 7.718, 0.636)
        _box(p, "primary", x + 0.074, 0, 0.942, 0.195, 7.8, 0.148)
        _box(p, "emit_a", x + 0.103, 0, 0.879, 0.137, 7.8, 0.063)
        for i in range(start, len(p.verts)):
            a, b, c = p.verts[i]
            p.verts[i] = (a, b, c + 0.5 * b)
        for y in (0.06, 2, 4, 6, 7.58):
            _box(p, "secondary", x + 0.089, y, 0.218 + 0.5 * y, 0.165, 0.16, 0.81)


def _pipe(p, slot, x, length, z, radius, y=-0.396):
    # Six faces per tube, with square-cut ends at the shared sockets.
    for i in range(6):
        a, b = i * pi / 3, (i + 1) * pi / 3
        u, v = y + radius * cos(a), z + radius * sin(a)
        s, t = y + radius * cos(b), z + radius * sin(b)
        _face(p, slot, [(x, u, v), (x, s, t), (x + length, s, t), (x + length, u, v)])


def _soffit(p):
    # A tray hangs under a 200 mm receiving slab. Two capped conduit banks
    # flank the recessed lamps, sharing the corridor's six-sided pipe profile.
    for y in (0.65, 3.35):
        _box(p, "secondary", 0.265, y - 0.317, -0.273, 3.47, 0.634, 0.073)
        for x in (0.27, 3.56):
            _box(p, "trim", x, y - 0.278, -0.519, 0.17, 0.556, 0.28)
            _front(p, "metal", x + 0.038, y - 0.282, -0.472, 0.094, 0.124)
        for dy, slot, radius in ((-0.114, "hazard", 0.104), (0.118, "metal", 0.078)):
            _pipe(p, slot, 0.43, 3.14, -0.383, radius, y + dy)
            for x in (0.564, 1.826, 2.065, 3.296):
                _pipe(p, "trim", x, 0.14, -0.383, radius + 0.018, y + dy)
    for x in (0.786, 2.926):
        _box(p, "trim", x, 0.97, -0.359, 0.288, 2.06, 0.159)
        _box(p, "metal", x + 0.049, 1.085, -0.402, 0.19, 1.83, 0.049)
        for y in (1.224, 2.342):
            _box(p, "emit_a", x + 0.098, y, -0.419, 0.092, 0.434, 0.021)
    for y in (1.221, 2.779):
        _box(p, "trim", 0.524, y - 0.155, -0.459, 2.952, 0.31, 0.128)
        _box(p, "primary", 0.68, y - 0.125, -0.478, 2.64, 0.25, 0.025)
        _box(p, "emit_b", 0.765, y - 0.088, -0.506, 2.47, 0.176, 0.038)


def _conduit(p):
    _box(p, "dark", 0, -0.262, 0.034, 4, 0.062, 0.732)
    for z, radius, slot in (
        (0.167, 0.131, "accent"),
        (0.43, 0.106, "metal"),
        (0.643, 0.081, "secondary"),
    ):
        _pipe(p, slot, 0, 4, z, radius)
        for x in (0.061, 1.72, 2.17, 3.81):
            _pipe(p, "trim", x, 0.129, z, radius + 0.019)
    for x in (0.353, 3.397):
        _box(p, "trim", x, -0.549, 0, 0.25, 0.288, 0.8, 0.041)
        _front(p, "hazard", x + 0.017, -0.555, 0.293, 0.216, 0.214)
    _box(p, "primary", 1.869, -0.55, 0.001, 0.265, 0.304, 0.796, 0.027)
    _front(p, "dark", 1.898, -0.556, 0.159, 0.207, 0.48)
    _front(p, "emit_b", 1.934, -0.56, 0.213, 0.135, 0.288)


def _bench(p):
    for x in (0.188, 3.508):
        _box(p, "trim", x, 0.135, 0, 0.304, 0.74, 0.314)
    _box(p, "primary", 0.031, 0.102, 0.313, 3.938, 0.782, 0.149, 0.079)
    for i in range(4):
        x = 0.104 + i * 0.96
        _box(p, "secondary", x, 0.114, 0.459, 0.902, 0.624, 0.119)
        p.panel("accent", x, 0.494, 0.902, 0.60, 0.895, 0.741, 0.074, 0.025)
    for x in (0.017, 1.95, 3.883):
        _box(p, "metal", x, 0.177, 0.41, 0.098, 0.698, 0.337)
        _box(p, "trim", x - 0.016, 0.136, 0.743, 0.13, 0.675, 0.062)


def _store(p):
    # A header can be repeated in a facade without making any assumptions
    # about the sales floor or the display facing behind it.
    for x in (0, 3.61):
        _box(p, "secondary", x, 0.075, 0, 0.39, 0.425, 4)
        for z, h in ((0.01, 0.33), (2.48, 0.37)):
            _box(p, "metal", x + 0.016, 0.029, z, 0.358, 0.442, h, 0.052)
        p.panel("primary", x + 0.041, 0.371, 0.308, 2.082, 0.114, 0.023, 0.045)
        _front(p, "dark", x + 0.105, 0.018, 0.489, 0.18, 1.727)
        _front(p, "emit_a", x + 0.156, 0.009, 0.581, 0.078, 1.541)
        _front(p, "accent", x + 0.057, 0.016, 2.552, 0.276, 0.133)
    _box(p, "primary", 0.39, 0.022, 2.829, 3.22, 0.478, 1.171)
    _front(p, "dark", 0.44, 0.009, 2.94, 3.12, 0.72)
    _box(p, "accent", 0.39, 0, 2.733, 3.22, 0.5, 0.096)
    _box(p, "emit_b", 0.54, 0.083, 2.705, 2.92, 0.336, 0.028)
    _box(p, "trim", 0.39, 0.012, 3.747, 3.22, 0.46, 0.106)
    for x in (0.483, 3.128):
        for i in range(4):
            _front(p, "metal", x + 0.105 * i, 0.008, 3.876, 0.063, 0.077)


def _display(p):
    # Every display accepts stock centered at Y=0.23 m. Keep a 32 cm deep
    # recess clear. Shelves, liners and price strips stay part of the host.
    locker = p.name == "station.locker"
    cubby = p.name == "station.cubby"
    _box(p, "secondary", 0, 0.422, 0, 2, 0.078, 2.5)
    _box(p, "dark", 0.034, 0.082, 0, 1.932, 0.34, 0.283, 0.043)
    _box(p, "primary", 0.015, 0.032, 0.073, 1.97, 0.387, 0.197, 0.028)
    _box(p, "secondary", 0.02, 0.031, 2.288, 1.96, 0.391, 0.212, 0.056)
    # Stepped lintel and two inset reading lamps, flanked by service slots.
    p.panel("primary", 0.072, 2.313, 1.856, 0.174, 0.051, 0.009, 0.046)
    _front(p, "dark", 0.225, 0.006, 2.338, 1.55, 0.118)
    for x in (0.295, 1.073):
        _front(p, "emit_b", x, 0.002, 2.363, 0.632, 0.064)
    for x in (0.153, 1.847):
        _stud(p, x, 0.006, 2.402)
        _stud(p, x, 0.026, 0.16)
    for x in (0.102, 1.898):
        for z, sign in ((0.27, 1), (2.288, -1)):
            u = 1 if x < 1 else -1
            face = [(x, 0.018, z), (x + u * 0.08, 0.018, z), (x, 0.018, z + sign * 0.12)]
            _face(p, "metal", face if u == sign else face[::-1])
    for x in (0, 1.90):
        _box(p, "trim", x, 0.049, 0.267, 0.10, 0.373, 2.061)
        _box(p, "metal", x + 0.007, 0.027, 0.296, 0.086, 0.03, 1.964)
        for z in (0.337, 0.61, 1.934, 2.202):
            _stud(p, x + 0.05, 0.021, z, 0.037)
        _front(p, "dark", x + 0.017, 0.023, 0.69, 0.066, 1.163)
        _front(p, "hazard", x + 0.033, 0.021, 1.146, 0.034, 0.228)
        for z in (0.391, 2.001):
            _front(p, "emit_b", x + 0.029, 0.02, z, 0.042, 0.149)
    if locker:
        # A narrow, full-height channel holds one tall equipment silhouette.
        for x in (0.4, 0.8, 1.2, 1.6):
            _front(p, "dark", x - 0.178, 0.418, 0.303, 0.356, 1.934)
            _front(p, "metal", x - 0.056, 0.414, 0.407, 0.112, 1.683)
            for z in (0.534, 0.788, 1.691, 1.928):
                _front(p, "trim", x - 0.157, 0.411, z, 0.314, 0.039)
            _front(p, "emit_a", x - 0.135, 0.052, 2.205, 0.27, 0.04)
            for dx in (-0.153, 0.129):
                _front(p, "emit_a", x + dx, 0.409, 0.428, 0.024, 1.625)
            _box(p, "primary", x - 0.176, 0.046, 0.277, 0.352, 0.369, 0.066)
            _box(p, "trim", x - 0.176, 0.068, 2.197, 0.352, 0.345, 0.076)
            _front(p, "emit_a", x - 0.111, 0.026, 0.128, 0.169, 0.053)
        for x in (0.6, 1, 1.4):
            _box(p, "metal", x - 0.025, 0.059, 0.27, 0.05, 0.363, 2.021)
    else:
        for z in (0.65, 1.3, 1.95):
            _box(p, "metal", 0.098, 0.044, z - 0.327, 1.804, 0.378, 0.064)
            _front(p, "dark", 0.138, 0.416, z - 0.239, 1.724, 0.493)
            # Tuck the light ribbon under the lip above each row.
            for x in ((0.4, 1, 1.6) if cubby else (1,)):
                width = 0.443 if cubby else 1.662
                _box(p, "emit_a", x - width / 2, 0.114, z + 0.266, width, 0.211, 0.042)
            if cubby:
                for x in (0.7, 1.3):
                    _box(
                        p, "secondary", x - 0.022, 0.036, z - 0.263, 0.044, 0.38, 0.585
                    )
                for x in (0.4, 1, 1.6):
                    _front(p, "emit_b", x - 0.097, 0.037, z - 0.311, 0.194, 0.036)
                    _front(p, "metal", x - 0.149, 0.412, z - 0.174, 0.298, 0.341)
            else:
                for x in (0.23, 1.637):
                    _front(p, "metal", x, 0.414, z - 0.175, 0.133, 0.351)
                    for dz in (-0.1, 0, 0.1):
                        _front(p, "trim", x + 0.021, 0.411, z + dz, 0.091, 0.03)
                _front(p, "emit_a", 0.654, 0.031, z - 0.306, 0.692, 0.028)
                _front(p, "emit_b", 1.66, 0.031, z - 0.306, 0.17, 0.028)
        for x in (0.27, 1.34):
            for i in range(5):
                _front(p, "trim", x + i * 0.08, 0.026, 0.119, 0.038, 0.103)

    # Reject geometry that would obscure the placeable merchandise. Check
    # each face's box so even a flat divider spanning a slot is caught.
    xs = (0.4, 0.8, 1.2, 1.6) if locker else (0.4, 1, 1.6) if cubby else (1,)
    w = 0.16 if locker else 0.23 if cubby else 0.81
    h = 0.90 if locker else 0.25
    for x in xs:
        for z in ((1.25,) if locker else (0.65, 1.3, 1.95)):
            for face in p.faces:
                coords = zip(*(p.verts[i] for i in face))
                assert any(
                    max(axis) <= lo or min(axis) >= hi
                    for axis, lo, hi in zip(
                        coords, (x - w, 0.07, z - h), (x + w, 0.39, z + h)
                    )
                ), (p.name, x, z)


def _island(p):
    _box(p, "dark", 0.14, 0.12, 0, 1.72, 0.76, 0.169, 0.051)
    _box(p, "secondary", 0.062, 0.071, 0.159, 1.876, 0.858, 0.697, 0.113)
    # Two under-counter cassettes tuck into an armoured kick plate.
    for x in (0.143, 1.011):
        p.panel("primary", x, 0.199, 0.846, 0.572, 0.092, 0.025, 0.079, 0.025)
        _front(p, "trim", x + 0.114, 0.02, 0.294, 0.618, 0.366)
        _front(p, "metal", x + 0.162, 0.016, 0.329, 0.522, 0.269)
        _front(p, "dark", x + 0.256, 0.012, 0.402, 0.334, 0.103)
        _front(p, "emit_b", x + 0.294, 0.009, 0.435, 0.258, 0.037)
        for u in (0.106, 0.74):
            for v in (0.263, 0.703):
                _stud(p, x + u, 0.02, v)
    for x in (0.024, 1.881):
        _box(p, "trim", x, 0.178, 0.071, 0.095, 0.644, 0.768)
        _front(p, "emit_b", x + 0.028, 0.174, 0.397, 0.039, 0.292)
    _box(p, "metal", 0, 0, 0.832, 2, 1, 0.156, 0.091)
    _box(p, "emit_b", 0.19, 0.066, 0.795, 1.62, 0.097, 0.035)
    _box(p, "trim", 0.159, 0.126, 0.986, 0.871, 0.735, 0.014, 0.07)
    _inlay(p, "dark", 0.21, 0.172, 1.003, 0.763, 0.641)
    _inlay(p, "emit_a", 0.28, 0.485, 1.007, 0.629, 0.021)
    _box(p, "secondary", 1.192, 0.293, 0.986, 0.614, 0.414, 0.058, 0.055)
    _box(p, "metal", 1.403, 0.392, 1.04, 0.188, 0.139, 0.229)
    p.panel("dark", 1.168, 1.103, 0.668, 0.297, 0.451, 0.34, 0.047)
    _front(p, "trim", 1.217, 0.331, 1.148, 0.57, 0.203)
    for j, w in enumerate((0.23, 0.33, 0.28)):
        _front(p, "emit_a", 1.248, 0.321, 1.172 + j * 0.059, w, 0.029)
    _front(p, "primary", 1.656, 0.321, 1.177, 0.093, 0.143)


def _diner(p):
    # Hot counter, heat lamps, preparation bins and a backlit menu rail.
    _box(p, "secondary", 0.072, 0.131, 0, 3.856, 0.828, 0.847, 0.081)
    _box(p, "metal", 0, 0, 0.841, 4, 1, 0.133, 0.064)
    for x in (0.153, 1.407, 2.661):
        p.panel("primary", x, 0.118, 1.186, 0.634, 0.151, 0.049, 0.06)
        _front(p, "accent", x + 0.079, 0.041, 0.192, 1.028, 0.055)
        _front(p, "trim", x + 0.397, 0.04, 0.593, 0.392, 0.061)
    for x in (0.117, 3.72):
        _box(p, "trim", x, 0.689, 0.965, 0.163, 0.22, 1.391)
        _box(p, "emit_b", x + 0.045, 0.662, 1.274, 0.073, 0.049, 0.519)
    _box(p, "secondary", 0.035, 0.261, 1.971, 3.93, 0.702, 0.629, 0.073)
    _front(p, "primary", 0.176, 0.242, 2.026, 3.648, 0.519)
    for i in range(4):
        x = 0.287 + i * 0.876
        _front(p, "dark", x, 0.228, 2.069, 0.797, 0.433)
        _front(p, "emit_b" if i % 2 else "emit_a", x + 0.045, 0.211, 2.128, 0.216, 0.31)
        for j, w in enumerate((0.253, 0.334, 0.415)):
            _front(p, "primary", x + 0.316, 0.208, 2.151 + j * 0.103, w, 0.045)
    _box(p, "accent", 0.104, 0.183, 1.883, 3.792, 0.741, 0.112, 0.033)
    _box(p, "emit_b", 0.483, 0.302, 1.841, 3.034, 0.341, 0.044)
    _front(p, "glass_canopy", 0.198, 0.109, 0.973, 2.258, 0.523)
    _box(p, "trim", 0.179, 0.04, 1.482, 2.303, 0.113, 0.064)
    for i, slot in enumerate(("accent", "primary", "hazard")):
        x = 0.224 + i * 0.741
        _box(p, "trim", x, 0.192, 0.973, 0.694, 0.624, 0.129, 0.04)
        _inlay(p, "dark", x + 0.051, 0.234, 1.105, 0.594, 0.539)
        for j in range(3):
            _box(
                p,
                slot,
                x + 0.078 + j * 0.187,
                0.28,
                1.114,
                0.151,
                0.457,
                0.091 + (j % 2) * 0.056,
                0.038,
            )
    for i, slot in enumerate(("secondary", "accent", "metal", "primary")):
        x = 2.672 + 0.25 * i
        _box(p, slot, x, 0.363, 0.974, 0.19, 0.199, 0.334, 0.043)
        _front(p, "hazard", x + 0.011, 0.353, 1.044, 0.168, 0.118)
        _box(p, "trim", x + 0.036, 0.408, 1.304, 0.118, 0.113, 0.13 if i % 2 else 0.042)


def _lantern(p):
    # The support cable sags between equal-height sockets. Short alternating
    # drops leave the pendant shades vertical as the cable changes angle.
    def sag(x):
        return 0.573 + 0.067 * (x - 2) ** 2

    for i in range(8):
        x = 0.5 * i
        start = len(p.verts)
        _box(p, "metal", x, 0.18, 0, 0.5, 0.04, 0.041)
        for j in range(start, len(p.verts)):
            a, b, c = p.verts[j]
            p.verts[j] = (a, b, c + sag(a))
    for i in range(5):
        x = 0.5 + 0.75 * i
        z = sag(x)
        _box(p, "trim", x - 0.021, 0.179, z - 0.15, 0.042, 0.042, 0.158)
        _box(p, "secondary", x - 0.184, 0.016, z - 0.221, 0.368, 0.368, 0.087, 0.091)
        _box(
            p,
            "emit_b" if i % 2 == 0 else "emit_a",
            x - 0.131,
            0.069,
            z - 0.484,
            0.262,
            0.262,
            0.263,
            0.064,
        )
        _box(p, "accent", x - 0.123, 0.077, z - 0.532, 0.246, 0.246, 0.051, 0.057)
    for x in (0, 3.922):
        _box(p, "trim", x, 0.091, 0.708, 0.078, 0.218, 0.192)


def _facade(p):
    # Outer skins face +Y. The flat back lands on a solid wall and both
    # shoulder beams meet their neighbours flush at multiples of four metres.
    _box(p, "dark", 0, 0.2, 0.124, 4, 0.73, 7.714)
    for z in (0.11, 3.935, 7.49):
        _box(p, "secondary", 0, 0.684, z, 4, 0.534, 0.476)
        _box(p, "metal", 0, 1.207, z + 0.119, 4, 0.085, 0.072)
    for x in (0.069, 3.427):
        _box(p, "trim", x, 0.872, 0.259, 0.504, 0.493, 7.509, 0.069)
        for z in (1.02, 4.78):
            p.panel("primary", x + 0.008, z, 0.488, 2.335, 1.242, 1.529, 0.117, 0.049)
            for dz in (0.195, 2.006):
                p.panel("dark", x + 0.158, z + dz, 0.188, 0.118, 1.518, 1.551, 0)
    # Lower equipment doors and a recessed heat sink.
    p.panel("primary", 0.319, 0.662, 3.374, 3.117, 0.882, 1.391, 0.217, 0.065)
    p.panel("accent", 0.459, 0.829, 1.303, 2.789, 1.315, 1.597, 0.129, 0.041)
    for z in (1.11, 3.177):
        p.panel("dark", 0.658, z, 0.901, 0.179, 1.585, 1.636, 0)
        p.panel("metal", 0.837, z + 0.036, 0.542, 0.107, 1.622, 1.662, 0)
    p.panel("dark", 1.934, 1.208, 1.221, 1.851, 1.371, 1.444, 0.064)
    for i in range(6):
        p.panel("trim", 1.997, 1.335 + 0.269 * i, 1.095, 0.123, 1.414, 1.575, 0)
    for z in (0.338, 3.758):
        p.panel("secondary", 0.826, z, 2.368, 0.547, 1.008, 1.512, 0.131)
        p.panel("emit_b", 1.361, z + 0.179, 1.298, 0.166, 1.473, 1.561, 0.038)
    # Upper bay repeats as a long illuminated strip when tiled along a hall.
    p.panel("secondary", 0.206, 4.346, 3.588, 3.188, 0.901, 1.383, 0.217, 0.069)
    p.panel("dark", 0.393, 5.083, 3.214, 1.458, 1.364, 1.478, 0.072)
    for x in (0.512, 1.521, 2.53):
        p.panel("emit_a", x, 5.593, 0.923, 0.489, 1.465, 1.549, 0.054)
        p.panel("metal", x, 5.244, 0.923, 0.131, 1.465, 1.524, 0)
    for z in (4.298, 6.601):
        p.panel("primary", 0.473, z, 3.054, 0.802, 1.283, 1.569, 0.132, 0.048)
        p.panel("trim", 2.65, z + 0.224, 0.58, 0.143, 1.54, 1.591, 0)
    _box(p, "primary", 0.093, 0.346, 7.415, 3.814, 1.078, 0.585, 0.134)
    _box(p, "accent", 0.599, 0.316, 7.32, 0.556, 1.282, 0.661, 0.071)
    p.panel("metal", 0.679, 7.49, 0.396, 0.277, 1.582, 1.699, 0.057)


def _run(p, slot, profile, lo, hi):
    """Extrude a counterclockwise XZ profile along the jetway's Y axis."""
    front = [(x, lo, z) for x, z in profile]
    back = [(x, hi, z) for x, z in profile]
    _face(p, slot, front)
    _face(p, slot, back[::-1])
    for i in range(len(front)):
        _face(p, slot, [front[i - 1], back[i - 1], back[i], front[i]])


def _jetway(p):
    _box(p, "secondary", 0.21, 0, -0.4, 3.58, 8, 0.376)
    _box(p, "deck", 0.31, 0, -0.025, 3.38, 8, 0.025)
    # The sill and the handrail are continuous. The aperture is 3.12 m clear.
    for x in (0.219, 3.566):
        _box(p, "primary", x, 0, 0, 0.215, 8, 0.614)
        _box(p, "trim", x, 0, 0.614, 0.215, 8, 0.12)
        _box(p, "glass_canopy", x + 0.094, 0, 0.73, 0.028, 8, 2.101)
        _box(p, "metal", x + 0.038, 0, 2.224, 0.139, 8, 0.061)
        for y in (0.173, 2.152, 4.131, 6.11):
            _inlay(p, "emit_a", x + 0.072, y, 0.738, 0.071, 1.713)
    for x in (0.529, 3.376):
        _inlay(p, "hazard", x, 0.014, 0.003, 0.095, 7.126)
    _run(
        p,
        "glass_canopy",
        [
            (0.328, 2.72),
            (0.981, 3.397),
            (3.019, 3.397),
            (3.672, 2.72),
            (3.672, 2.775),
            (3.04, 3.445),
            (0.96, 3.445),
            (0.328, 2.775),
        ],
        0,
        7.186,
    )
    for x in (0.918, 2.908):
        _box(p, "secondary", x, 0, 3.272, 0.174, 7.186, 0.288)
        _inlay(p, "emit_a", x + 0.038, 0, 3.565, 0.098, 7.186)
    for i in range(5):
        y = (0, 1.883, 3.881, 5.879, 7.762)[i]
        slot = "accent" if i in (0, 4) else "primary"
        for x in (0.202, 3.56):
            _box(p, slot, x, y, 0.012, 0.238, 0.238, 2.716)
        _run(
            p,
            slot,
            [
                (0.202, 2.703),
                (0.44, 2.703),
                (1.005, 3.245),
                (2.995, 3.245),
                (3.56, 2.703),
                (3.798, 2.703),
                (3.135, 3.617),
                (0.865, 3.617),
            ],
            y,
            y + 0.238,
        )
        _box(p, "emit_b", 1.429, y + 0.026, 3.213, 1.142, 0.186, 0.043)
    for y in (0.61, 6.126):
        _box(p, "secondary", 0.824, y, 3.411, 2.352, 0.905, 0.341, 0.083)
        _box(p, "primary", 1.061, y + 0.077, 3.733, 1.878, 0.751, 0.259, 0.082)
        for i in range(4):
            _inlay(p, "trim", 1.466 + 0.274 * i, y + 0.182, 4, 0.13, 0.513)

    # Two full-width sliding leaves retract into adjacent vertical tracks.
    # Keep the swept channel free from the pitched glass and weather beams.
    for x in (0.207, 3.56):
        _box(p, "secondary", x, 7.104, 0, 0.233, 0.653, 3.993)
    for y in (7.121, 7.584):
        _box(p, "primary", 0.354, y, 2.65, 3.292, 0.118, 1.343)
    _box(p, "trim", 0.44, 7.238, 3.988, 3.12, 0.347, 0.012)
    _front(p, "accent", 0.592, 7.112, 2.921, 2.816, 0.531)
    _front(p, "emit_b", 1.352, 7.104, 3.123, 1.296, 0.128)


def _shutter(p):
    # Near and far tracks use identical double-faced leaves. Rest at y=7.27,
    # z=0 or y=7.43,z=1.325. Both retract to z=2.655 inside the header.
    _box(p, "secondary", 0.44, 0.039, 0, 3.12, 0.042, 1.325)
    for y, sign in ((0.039, -1), (0.081, 1)):
        for x in (0.509, 2.019):
            p.panel("primary", x, 0.106, 1.472, 1.113, y, y + sign * 0.027, 0.089, 0.01)
            p.panel(
                "trim",
                x + 0.133,
                0.223,
                1.206,
                0.168,
                y + sign * 0.022,
                y + sign * 0.035,
                0,
            )
            p.panel(
                "accent",
                x + 0.145,
                0.864,
                1.182,
                0.099,
                y + sign * 0.023,
                y + sign * 0.036,
                0,
            )
        p.panel(
            "dark", 1.702, 0.442, 0.596, 0.358, y + sign * 0.022, y + sign * 0.033, 0.04
        )
        p.panel(
            "emit_a", 1.801, 0.569, 0.398, 0.104, y + sign * 0.032, y + sign * 0.039, 0
        )


def _beacon(p):
    # A ring of status panes, a clear silhouette and two offset dish trays.
    _box(p, "dark", 0, 0, 0, 4, 4, 0.248, 0.298)
    _box(p, "primary", 0.116, 0.116, 0.23, 3.768, 3.768, 0.582, 0.461)
    _box(p, "trim", 0.363, 0.363, 0.806, 3.274, 3.274, 0.273, 0.424)
    _box(p, "secondary", 0.693, 0.693, 1.07, 2.614, 2.614, 1.351, 0.371)
    _box(p, "accent", 0.584, 0.584, 2.389, 2.832, 2.832, 0.317, 0.279)
    _box(p, "primary", 0.795, 0.795, 2.7, 2.41, 2.41, 0.308, 0.276)
    for i in range(4):
        start = len(p.verts)
        p.panel("primary", 0.983, 1.138, 0.485, 1.118, 0.717, 0.507, 0.074)
        p.panel("emit_a", 1.565, 1.673, 1.211, 0.342, 0.706, 0.591, 0.036)
        p.panel("emit_b", 1.697, 1.282, 0.577, 0.182, 0.707, 0.573, 0.043)
        for j in range(start, len(p.verts)):
            x, y, z = p.verts[j]
            for _ in range(i):
                x, y = 4 - y, x
            p.verts[j] = (x, y, z)
    for x, y, h in ((1.986, 2, 6), (1.194, 1.182, 4.944), (2.67, 2.713, 4.396)):
        _box(p, "metal", x - 0.168, y - 0.168, 3, 0.336, 0.336, 0.64, 0.075)
        _box(p, "trim", x - 0.064, y - 0.064, 3.625, 0.128, 0.128, h - 3.839)
        _box(p, "emit_b", x - 0.086, y - 0.086, h - 0.232, 0.172, 0.172, 0.232, 0.025)
    for side in (-1, 1):
        # Slim concave reflectors with a raised, two-tone annular lip.
        x = 2 + 0.755 * side
        y = 2 - 0.551 * side
        _box(p, "trim", x - 0.097, y - 0.097, 2.995, 0.194, 0.194, 0.691)

        def shell(i, r, height):
            a = i * pi / 6
            u, v = r * cos(a), r * sin(a)
            return (
                x + u,
                y + v * 0.8 + height * 0.6 * side,
                3.674 + height * 0.8 - v * 0.6 * side,
            )

        for i in range(12):
            _face(
                p,
                "primary",
                [shell(i, 0, 0), shell(i, 0.612, 0.218), shell(i + 1, 0.612, 0.218)],
            )
            _face(
                p,
                "metal",
                [
                    shell(i, 0.612, 0.218),
                    shell(i, 0.685, 0.282),
                    shell(i + 1, 0.685, 0.282),
                    shell(i + 1, 0.612, 0.218),
                ],
            )
            _face(
                p,
                "secondary",
                [
                    shell(i + 1, 0.685, 0.282),
                    shell(i, 0.685, 0.282),
                    shell(i, 0.685, 0.203),
                    shell(i + 1, 0.685, 0.203),
                ],
            )
        _box(p, "emit_a", x - 0.077, y - 0.077, 3.656, 0.154, 0.154, 0.145)


_ARCH = 12


def _vault_profile(index, inset=0):
    # Elliptical arc from the spring line on the south sill to the north sill.
    angle = index * pi / _ARCH
    return (4 - (4 - inset) * cos(angle), (3.5 - inset) * sin(angle))


def _vault(p):
    # Consecutive modules contribute one half of the 16 cm joint rib each.
    # Sharing the endcap's sample indices keeps the glass and rib edges sealed.
    for i in range(_ARCH):
        a, b = _vault_profile(i, 0.08), _vault_profile(i + 1, 0.08)
        _face(p, "glass_canopy", [(0.08, *a), (3.92, *a), (3.92, *b), (0.08, *b)])
        for low, high in ((0, 0.08), (3.92, 4)):
            u, v = _vault_profile(i), _vault_profile(i + 1)
            s, t = _vault_profile(i, 0.18), _vault_profile(i + 1, 0.18)
            for left, right in ((u, v), (v, t), (t, s), (s, u)):
                _face(
                    p,
                    "primary",
                    [(low, *left), (high, *left), (high, *right), (low, *right)],
                )
        if i and i % 2 == 0:
            y, z = a
            _box(p, "trim", 0.08, y - 0.038, z - 0.046, 3.84, 0.076, 0.092)
            if i in (2, 10):
                _inlay(p, "emit_a", 0.087, y - 0.017, z + 0.052, 3.826, 0.034)
    for y in (0, 7.776):
        _box(p, "secondary", 0, y, 0, 4, 0.224, 0.181)
        _inlay(p, "emit_a", 0, y + 0.091, 0.187, 4, 0.042)


def _vault_end(p):
    # The same perimeter as the canopy, in the XZ plane. Rotate about Z by
    # one or three quarter turns at either end of the longitudinal run.
    for i in range(_ARCH):
        a, b = _vault_profile(i), _vault_profile(i + 1)
        s, t = _vault_profile(i, 0.18), _vault_profile(i + 1, 0.18)
        _run(p, "primary", [a, s, t, b], 0, 0.18)
        left, right = _vault_profile(i, 0.16), _vault_profile(i + 1, 0.16)
        outline = [(left[0], 0), (right[0], 0)]
        if i + 1 < _ARCH:
            outline.append(right)
        if i:
            outline.append(left)
        _face(p, "glass_canopy", [(x, 0.092, z) for x, z in outline])
    for i in (3, 6, 9):
        x, z = _vault_profile(i, 0.135)
        _box(p, "metal", x - 0.058, 0.017, 0, 0.116, 0.139, z)
        _front(p, "emit_a", x - 0.023, 0.009, 0.189, 0.046, z - 0.53)
    _box(p, "secondary", 0, 0, 0, 8, 0.18, 0.119)
    _box(p, "trim", 1.05, 0.018, 1.223, 5.9, 0.144, 0.105)


def _board(p):
    # Printed timetable occupies x=.16..3.84 and z=1.57..3.77 at y=0.
    for x in (0.367, 3.133):
        _box(p, "secondary", x, 0, 0, 0.50, 0.50, 0.144, 0.074)
        _box(p, "primary", x + 0.082, 0.072, 0.135, 0.336, 0.361, 1.272, 0.058)
        _front(p, "dark", x + 0.149, 0.063, 0.2, 0.202, 1.087)
        _front(p, "emit_a", x + 0.214, 0.049, 0.275, 0.072, 0.934)
    _box(p, "trim", 0, 0.048, 1.303, 4, 0.452, 2.697, 0.081)
    p.panel("secondary", 0.031, 1.356, 3.938, 2.581, 0.217, 0.026, 0.072, 0.014)
    _front(p, "dark", 0.13, 0.012, 1.547, 3.74, 2.25)
    for x in (0.178, 3.078):
        _front(p, "emit_b", x, 0.01, 1.431, 0.744, 0.057)
    _front(p, "emit_a", 1.431, 0.014, 3.839, 1.138, 0.043)


def _stanchion(p):
    # Angled sensor hood on a small boarding pedestal. The passenger-facing
    # touch panel stays below the screen so the lane reads from both cameras.
    _box(p, "trim", 0.023, 0.023, 0, 0.954, 0.954, 0.144, 0.151)
    _box(p, "secondary", 0.109, 0.179, 0.119, 0.782, 0.754, 0.784, 0.121)
    p.panel("primary", 0.217, 0.218, 0.566, 0.52, 0.217, 0.154, 0.066)
    _front(p, "emit_b", 0.341, 0.147, 0.426, 0.318, 0.066)
    _box(p, "primary", 0.224, 0.527, 0.837, 0.552, 0.416, 1.035, 0.081)
    _box(p, "accent", 0.091, 0.034, 0.773, 0.818, 0.816, 0.151, 0.068)
    _box(p, "trim", 0.109, 0.017, 0.923, 0.782, 0.537, 0.191, 0.083)
    _inlay(p, "dark", 0.211, 0.113, 1.12, 0.578, 0.33)
    _inlay(p, "emit_a", 0.247, 0.146, 1.126, 0.506, 0.254)
    for i in range(4):
        _inlay(p, "metal", 0.289 + 0.11 * i, 0.18, 1.132, 0.054, 0.079)
    start = len(p.verts)
    p.panel("secondary", 0.11, 1.293, 0.78, 0.692, 0.692, 0.413, 0.072, 0.03)
    _front(p, "emit_a", 0.19, 0.401, 1.366, 0.62, 0.541)
    _front(p, "primary", 0.372, 0.397, 1.451, 0.257, 0.255)
    _front(p, "trim", 0.252, 0.394, 1.771, 0.496, 0.065)
    for i in range(start, len(p.verts)):
        x, y, z = p.verts[i]
        p.verts[i] = (x, y + 0.20 * (z - 1.64), z)


def _revolve(p, profile, steps, start=0, end=360):
    # Each radial profile point names the finish on the edge to the next.
    # Share the same sample angles across visible layers, including end caps.
    def section(i):
        angle = (start + (end - start) * i / steps) * pi / 180
        return [(r * cos(angle), r * sin(angle), z) for r, z, _ in profile]

    a = section(0)
    if end - start < 360:
        _face(p, "trim", a)
    for i in range(steps):
        b = section(i + 1)
        for j, (_, _, slot) in enumerate(profile):
            k = (j + 1) % len(profile)
            if a[j] == b[j] and a[k] == b[k]:
                continue
            face = [a[j], b[j], b[k], a[k]]
            if a[j] == b[j]:
                face.pop(0)
            if a[k] == b[k]:
                face.pop()
            _face(p, slot, face)
        a = b
    if end - start < 360:
        _face(p, "trim", a[::-1])


def _orbit(p):
    # One quadrant. Planting faces the projection and the seats face the
    # concourse, preserving four approaches without putting feet in the well.
    _revolve(
        p,
        [
            (2.19, 0, "dark"),
            (3.34, 0, "secondary"),
            (3.34, 0.128, "emit_b"),
            (3.34, 0.17, "trim"),
            (3.43, 0.227, "primary"),
            (3.43, 0.34, "trim"),
            (2.86, 0.34, "primary"),
            (2.86, 0.74, "trim"),
            (2.8, 0.8, "soil"),
            (2.24, 0.8, "trim"),
            (2.19, 0.80, "primary"),
            (2.112, 0.725, "primary"),
            (2.112, 0.44, "emit_b@low"),
            (2.112, 0.39, "secondary"),
            (2.112, 0.17, "trim"),
        ],
        8,
        14,
        76,
    )
    for i in range(6):
        angle = 14.55 + i * 10.2
        _revolve(
            p,
            [
                (2.851, 0.33, "secondary"),
                (3.44, 0.33, "accent"),
                (3.5, 0.388, "accent"),
                (3.5, 0.46, "accent"),
                (3.448, 0.512, "accent"),
                (3.023, 0.512, "accent"),
                (2.978, 0.84, "accent"),
                (2.94, 0.883, "accent"),
                (2.833, 0.883, "secondary"),
            ],
            2,
            angle,
            angle + 9.72,
        )

    # Fan leaves fold about a central rib. Deterministic stagger and alternate
    # heights keep the silhouette legible from both concourse and gallery.
    for i in range(7):
        a = (20.8 + 8 * i) * pi / 180
        r = 2.51 + 0.075 * (-1) ** i
        x, y = r * cos(a), r * sin(a)
        for j in range(7):
            t = 2 * pi * j / 7 + 1.62 * i
            h = (0.42 + 0.125 * (i % 3)) * (1.32 if j % 3 == 0 else 0.76)
            reach = 0.16 if j % 3 == 0 else 0.307
            u, v = cos(t), sin(t)
            root = (x, y, 0.785)
            tip = (x + u * reach, y + v * reach, 0.8 + h)
            rib = (x + 0.31 * reach * u, y + 0.31 * reach * v, 0.8 + 0.64 * h)
            for side in (-1, 1):
                edge = (
                    x + 0.6 * reach * u - 0.094 * v * side,
                    y + 0.6 * reach * v + 0.094 * u * side,
                    0.8 + 0.53 * h,
                )
                points = [root, rib, tip, edge]
                if side == -1:
                    points.reverse()
                _face(p, "leaf_light" if (i + j + side) % 4 == 0 else "leaf", points)


def _dais(p):
    # A stepped, inset optical well with aligned apron inlays. The central
    # projector reaches .65 m while its outer plinth stays below knee height.
    _revolve(
        p,
        [
            (0, 0, "dark"),
            (1.51, 0, "secondary"),
            (1.51, 0.093, "trim"),
            (1.575, 0.146, "primary"),
            (1.575, 0.296, "primary"),
            (1.517, 0.372, "primary"),
            (1.366, 0.372, "trim"),
            (1.33, 0.347, "secondary"),
            (0.99, 0.347, "trim"),
            (0.93, 0.389, "emit_a@low"),
            (0.878, 0.389, "metal"),
            (0.804, 0.458, "trim"),
            (0.722, 0.458, "secondary"),
            (0.65, 0.559, "trim"),
            (0.65, 0.612, "emit_a"),
            (0.602, 0.65, "secondary"),
            (0.509, 0.65, "emit_a@low"),
            (0.434, 0.538, "emit_a"),
            (0, 0.538, "dark"),
        ],
        24,
    )
    for i in range(8):
        start = len(p.verts)
        _box(p, "trim", 1.033, -0.174, 0.341, 0.303, 0.348, 0.077)
        _inlay(p, "metal", 1.084, -0.121, 0.426, 0.211, 0.242)
        _inlay(p, "emit_a", 1.144, -0.094, 0.432, 0.094, 0.188)
        _front(p, "emit_b", -0.146, -1.589, 0.184, 0.292, 0.067)
        a = i * pi / 4
        for j in range(start, len(p.verts)):
            x, y, z = p.verts[j]
            p.verts[j] = (x * cos(a) - y * sin(a), x * sin(a) + y * cos(a), z)


def _globe(p):
    # An invented world map in 15-degree cells. Glass oceans transmit the
    # far grid. Glowing land interrupts the grid without a second sphere.
    rows = (
        (),
        ((5, 7), (18, 21)),
        ((4, 7), (10, 11), (17, 21)),
        ((4, 6), (9, 12), (16, 20)),
        ((2, 5), (9, 14), (16, 17)),
        ((2, 4), (8, 14), (20, 23)),
        ((1, 3), (8, 11), (13, 15), (18, 22)),
        ((1, 4), (6, 7), (14, 20)),
        ((2, 6), (9, 11), (13, 17), (18, 23)),
        ((3, 5), (7, 8), (11, 15), (20, 23)),
        ((0, 2), (12, 13), (16, 18)),
        (),
    )

    def point(lon, lat, r):
        a, b = lon * pi / 180, lat * pi / 180
        return (r * cos(a) * cos(b), r * sin(a) * cos(b), r * sin(b))

    def patch(slot, x, y, w, h, r):
        corners = [
            point(x, y, r),
            point(x + w, y, r),
            point(x + w, y + h, r),
            point(x, y + h, r),
        ]
        if y == -90:
            corners.pop(0)
        if y + h == 90:
            corners.pop()
        _face(p, slot, corners)

    for j, row in enumerate(rows):
        for i in range(24):
            land = any(a <= i < b for a, b in row)
            patch(
                "scr_blue@low" if land else "glass_canopy",
                i * 15,
                j * 15 - 90,
                15,
                15,
                1.124,
            )
    for lon in range(0, 360, 30):
        for lat in range(-90, 90, 15):
            patch("emit_a", lon - 0.81, lat, 1.62, 15, 1.138)
    for lat in range(-60, 61, 30):
        for lon in range(0, 360, 15):
            patch(
                "emit_a@high" if lat == 0 else "emit_a",
                lon,
                lat - 0.701,
                15,
                1.402,
                1.141,
            )

    # Broken orbit ribbons in inclined planes with bright navigation nodes.
    for tilt, phase in ((0.42, 0), (-0.87, 1.37)):

        def track(i, r):
            u = i * pi / 18
            x, y, z = r * cos(u), r * sin(u) * cos(tilt), r * sin(u) * sin(tilt)
            return (x * cos(phase) - y * sin(phase), x * sin(phase) + y * cos(phase), z)

        for i in range(36):
            if i % 12 < 9:
                _face(
                    p,
                    "emit_a",
                    [
                        track(i, 1.228),
                        track(i, 1.267),
                        track(i + 1, 1.267),
                        track(i + 1, 1.228),
                    ],
                )
            if i % 12 == 10:
                x, y, z = track(i + 0.5, 1.218)
                ring = [
                    (x + 0.071 * cos(k * pi / 2), y + 0.071 * sin(k * pi / 2), z)
                    for k in range(4)
                ]
                for k in range(4):
                    _face(p, "emit_a@high", [(x, y, z + 0.079), ring[k - 1], ring[k]])
                    _face(p, "emit_a", [(x, y, z - 0.079), ring[k], ring[k - 1]])


def _crown(p):
    # A louvred service cassette with offset access spine and a pair of
    # armoured sill panels. Quarter-turn variation keeps long runs legible.
    _box(p, "dark", 0, 0, 0, 4, 4, 0.18, 0.31)
    _box(p, "trim", 0.075, 0.075, 0.17, 3.85, 3.85, 0.296, 0.362)
    _box(p, "secondary", 0.193, 0.215, 0.446, 3.614, 3.57, 0.75, 0.38)
    _box(p, "primary", 0.273, 0.315, 1.166, 3.454, 3.37, 0.226, 0.336)
    _box(p, "trim", 0.491, 0.543, 1.381, 2.107, 2.917, 0.223, 0.224)
    _box(p, "dark", 0.622, 0.69, 1.583, 1.845, 2.615, 0.05, 0.125)
    for i in range(9):
        y = 0.836 + 0.266 * i
        _box(p, "secondary", 0.742, y, 1.627, 1.601, 0.14, 0.064)
        _inlay(p, "metal", 0.81, y + 0.011, 1.7, 1.465, 0.033)
    _box(p, "secondary", 2.657, 0.538, 1.367, 0.823, 2.924, 0.142, 0.155)
    _box(p, "accent", 2.705, 0.653, 1.5, 0.732, 1.69, 0.144, 0.121)
    _box(p, "metal", 2.718, 2.407, 1.498, 0.703, 0.919, 0.136, 0.119)
    _inlay(p, "trim", 2.865, 2.528, 1.637, 0.41, 0.64)
    _inlay(p, "emit_b", 2.931, 2.608, 1.641, 0.269, 0.103)
    for sign, y in ((-1, 0.215), (1, 3.785)):
        p.panel("primary", 0.641, 0.57, 1.948, 0.482, y, y + sign * 0.117, 0.083)
        p.panel("trim", 2.651, 0.571, 0.729, 0.48, y, y + sign * 0.089, 0.064)
        p.panel(
            "dark", 0.825, 0.664, 1.588, 0.238, y + sign * 0.104, y + sign * 0.146, 0
        )
        for x in (0.913, 1.624):
            _front(p, "emit_b", x, y + sign * 0.151, 0.723, 0.603, 0.115)
            if sign > 0:
                p.faces[-1].reverse()
        _front(p, "emit_a@low", 2.808, y + sign * 0.095, 0.751, 0.411, 0.102)
        if sign > 0:
            p.faces[-1].reverse()
    for x in (0.088, 3.536):
        for y in (0.743, 2.529):
            _box(p, "trim", x, y, 0.421, 0.376, 0.728, 0.831, 0.066)
            _inlay(p, "accent", x + 0.077, y + 0.134, 1.263, 0.218, 0.443)


def _plating(p):
    # Shared spandrels line up with service bays. Keep the broad faces calm
    # and put the fasteners in pairs near their load-bearing edges.
    cooling = p.name == "station.intake"
    _box(p, "dark", 0, 0.2, 0.124, 4, 0.73, 7.714)
    for z in (0.11, 3.935, 7.49):
        _box(p, "secondary", 0, 0.684, z, 4, 0.534, 0.476)
        _box(p, "metal", 0, 1.207, z + 0.119, 4, 0.085, 0.072)
    for z in (0.59, 4.46):
        height = 3.28 if z < 1 else 2.98
        p.panel("trim", 0.03, z, 3.94, height, 0.85, 1.36, 0.32, 0.11)
        p.panel("primary" if not cooling else "secondary", 0.09, z + 0.14,
                3.82, height - 0.28, 1.32, 1.64, 0.29, 0.09)
        for x in (0.39, 3.61):
            for dz in (0.55, height - 0.55):
                p.panel("dark", x - 0.09, z + dz - 0.09, 0.18, 0.18, 1.63, 1.65, 0)
                p.panel("metal", x - 0.05, z + dz - 0.05, 0.1, 0.1, 1.645, 1.67, 0)
        if cooling:
            p.panel("dark", 0.66, z + 0.45, 2.68, height - 0.9, 1.624, 1.647, 0.13)
            for i in range(6):
                _box(p, "trim", 0.77, 1.645, z + 0.6 + (height - 1.36) * i / 5,
                     2.46, 0.055, 0.15)
        else:
            p.panel("trim", 1.5, z + height - 0.34, 1, 0.21, 1.62, 1.65, 0.06)
            _box(p, "metal", 1.73, 1.649, z + height - 0.28, 0.54, 0.017, 0.09)
    for x in (0.43, 2.19):
        p.panel("dark", x, 3.89, 1.38, 0.49, 1.18, 1.426, 0.12)
        p.panel("emit_b", x + 0.13, 4.02, 1.12, 0.22, 1.42, 1.451, 0.03)


def _bumper(p):
    # The spandrel follows the glazing. Armour facets bridge its samples
    # without covering the panoramic windows on either floor.
    for z, height in ((0.04, 0.56), (3.42, 1.16), (7.4, 0.56)):
        _revolve(p, [(8.17, z, "trim"), (8.79, z, "dark"),
                     (8.79, z + height, "trim"), (8.17, z + height, "trim")], 16, 0, 90)
        for i in range(6):
            a = i * 15
            _revolve(p, [(8.73, z, "metal"), (9.14, z, "secondary"),
                         (9.42, z + 0.17, "primary"), (9.42, z + height - 0.17, "primary"),
                         (9.14, z + height, "trim"), (8.73, z + height, "trim")],
                     2, a + 0.36, a + 14.64)
            if height > 1:
                _revolve(p, [(9.33, 3.76, "trim"), (9.48, 3.76, "dark"),
                             (9.48, 4.24, "trim"), (9.33, 4.24, "trim")],
                         2, a + 2, a + 13)
                _revolve(p, [(9.45, 3.89, "metal"), (9.49, 3.89, "emit_b"),
                             (9.49, 4.11, "metal"), (9.45, 4.11, "metal")],
                         2, a + 3, a + 12)


def stations(Block):
    builders = {
        "floor": _floor,
        "quadrant": _quadrant,
        "wall": _wall,
        "window": _window,
        "arc": _arc,
        "rail": _rail,
        "post": _post,
        "newel": _post,
        "shop": _shop,
        "check": _check,
        "belt": _belt,
        "rack": _rack,
        "array": _array,
        "stair": _stair,
        "conduit": _conduit,
        "bench": _bench,
        "store": _store,
        "case": _display,
        "locker": _display,
        "cubby": _display,
        "island": _island,
        "diner": _diner,
        "lantern": _lantern,
        "facade": _facade,
        "jetway": _jetway,
        "shutter": _shutter,
        "beacon": _beacon,
        "vault": _vault,
        "vaultEnd": _vault_end,
        "board": _board,
        "stanchion": _stanchion,
        "orbit": _orbit,
        "dais": _dais,
        "globe": _globe,
        "crown": _crown,
        "plating": _plating,
        "intake": _plating,
        "bumper": _bumper,
        "desk": _shop,
        "canteen": _shop,
        "soffit": _soffit,
    }
    assert builders.keys() == SOCKETS.keys()
    parts = []
    for name, build in builders.items():
        p = Block("station." + name)
        build(p)
        if name == "orbit":
            assert all(
                2.1 <= sqrt(x * x + y * y) <= 3.5 + 1e-6
                and 14 - 1e-6 <= atan2(y, x) * 180 / pi <= 76 + 1e-6
                for x, y, _ in p.verts
            ), "Blocked atrium entry"
        if name == "dais":
            assert all(x * x + y * y <= 1.6**2 for x, y, _ in p.verts)
        if name == "globe":
            assert all(
                x * x + y * y + z * z <= 1.3**2 for x, y, z in p.verts
            ), "Projection sweep exceeds 1.3 m"
        if name == "stair":
            assert all(y <= 7.8 + 1e-6 for _, y, z in p.verts if z > 4)
        if name == "check":
            assert all(x <= 0.96 or x >= 3.04 or z >= 3 for x, _, z in p.verts)
        if name == "store":
            assert all(x <= 0.4 or x >= 3.6 or z >= 2.7 for x, _, z in p.verts)
        if name == "jetway":
            assert all(
                x <= 0.44 or x >= 3.56 or z <= 0.003 or z >= 2.65 for x, _, z in p.verts
            )
            for face in p.faces:
                coords = zip(*(p.verts[i] for i in face))
                assert any(
                    max(axis) <= lo + 1e-6 or min(axis) >= hi - 1e-6
                    for axis, lo, hi in zip(coords, (0.44, 7.25, 0), (3.56, 7.57, 3.98))
                ), "Blocked retracting leaf"
        parts.append(p)
    return parts
