"""One-metre hull sockets. Keep the miter envelope and the inboard service datum."""


def _rail(part, paint, left, right, profile):
    """Extrude a counter-clockwise YZ section along the socket tangent."""
    first = len(part.verts)
    n = len(profile)
    for x in (left, right):
        part.verts.extend((x, y, z) for y, z in profile)
    start = list(range(first, first + n))
    end = [i + n for i in start]
    part.faces.extend([start[::-1], end])
    for i in range(n):
        part.faces.append([start[i - 1], start[i], end[i], end[i - 1]])
    part.slots.extend([paint] * (n + 2))


def _returns(part, kind):
    # Continuous pressure rails carry the load at mitres. Outer shells step
    # back from each seam, leaving a dark gasket between neighbouring tiles.
    panel = part.panel
    panel("secondary", 0, 0, 1, 0.103, -0.222, 0.265, 0)
    panel("secondary", 0, 0.897, 1, 0.098, -0.222, 0.265, 0)
    light = kind in ("keel", "rib", "exchanger", "porcelain", "signal")
    shell = "primary" if light else "secondary"
    lip = "accent" if kind == "cassette" else shell
    _rail(
        part,
        lip,
        0.012,
        0.988,
        [
            (-0.16, 0.928),
            (0.373, 0.883),
            (0.402, 0.899),
            (0.402, 0.934),
            (0.264, 0.998),
            (-0.116, 0.998),
            (-0.16, 0.978),
        ],
    )
    # Flush lift points in the crown, read from above with the roof removed.
    for x in (0.075, 0.85):
        panel("trim", x, -0.049, 0.075, 0.123, 0.995, 1, 0, top=True)
    if kind in ("keel", "exchanger", "signal"):
        for i in range(4):
            panel("dark", 0.302 + i * 0.104, -0.07, 0.061, 0.237, 0.994, 1, 0, top=True)
    panel("dark", 0.055, 0.886, 0.89, 0.037, 0.365, 0.409, 0.009)
    if kind in ("rib", "exchanger", "cassette"):
        panel(
            "emit_a" if kind != "exchanger" else "emit_b",
            0.153,
            0.893,
            0.49,
            0.022,
            0.407,
            0.415,
            0,
        )
        panel("metal", 0.724, 0.893, 0.108, 0.022, 0.407, 0.416, 0)
    # The toe folds back towards the undertray. The work lamp is held inside
    # its own dark well, clear of the lower edge of the removable centre door.
    _rail(
        part,
        "trim",
        0.014,
        0.986,
        [
            (0.104, 0),
            (0.293, 0),
            (0.401, 0.067),
            (0.401, 0.132),
            (0.34, 0.163),
            (0.104, 0.163),
        ],
    )
    panel("dark", 0.113, 0.071, 0.774, 0.064, 0.387, 0.407, 0.013)
    if kind in ("rib", "cassette", "exchanger"):
        for x in (0.18, 0.514):
            panel("emit_b@low", x, 0.087, 0.306, 0.031, 0.403, 0.417, 0.005)
    else:
        panel("metal", 0.209, 0.091, 0.582, 0.022, 0.405, 0.419, 0)
    for x in (0.027, 0.866):
        _rail(
            part,
            shell,
            x,
            x + 0.107,
            [
                (0.182, 0.014),
                (0.309, 0.014),
                (0.424, 0.077),
                (0.424, 0.158),
                (0.376, 0.185),
                (0.182, 0.185),
            ],
        )


def _plate(Block, kind):
    part = Block("belt." + kind)
    p = part.panel
    p("dark", 0, 0.004, 1, 0.989, -0.164, 0.181, 0)
    _returns(part, kind)
    p("trim", 0.002, 0.101, 0.996, 0.802, 0.17, 0.249, 0.024)
    p("dark", 0.029, 0.16, 0.942, 0.704, 0.235, 0.274, 0.044)
    if kind in ("keel", "rib"):
        # Deep hardware grooves increase the apparent separation between plate groups.
        p(
            "primary",
            0.075,
            0.145,
            0.85,
            0.717,
            0.261,
            0.406,
            0.085,
            0.023,
        )
        p("secondary", 0.192, 0.229, 0.616, 0.548, 0.38, 0.414, 0.044)
        for x in (0.107, 0.811):
            p("trim", x, 0.318, 0.082, 0.351, 0.394, 0.42, 0.016)
            p("metal", x + 0.019, 0.36, 0.044, 0.266, 0.419, 0.428, 0)
        p("dark", 0.255, 0.36, 0.49, 0.327, 0.407, 0.421, 0.049)
        for x in (0.316, 0.57):
            p(
                "emit_b" if kind == "rib" else "emit_a",
                x,
                0.397,
                0.114,
                0.252,
                0.413,
                0.43,
                0.021,
            )
        for y in (0.261, 0.709):
            p("trim", 0.275, y, 0.45, 0.044, 0.401, 0.425, 0.01)
    elif kind == "exchanger":
        p("primary", 0.008, 0.167, 0.984, 0.662, 0.238, 0.378, 0.055, 0.024)
        p("dark", 0.093, 0.232, 0.814, 0.5, 0.354, 0.39, 0.041)
        for i in range(6):
            z = 0.251 + i * 0.078
            _rail(
                part,
                "secondary",
                0.116,
                0.884,
                [
                    (0.379, z + 0.023),
                    (0.428, z),
                    (0.428, z + 0.021),
                    (0.393, z + 0.052),
                    (0.379, z + 0.052),
                ],
            )
        p("accent", 0.664, 0.76, 0.206, 0.029, 0.37, 0.389, 0.004)
    else:
        colour = {
            "porcelain": "primary",
            "cassette": "accent",
            "navy": "secondary",
            "signal": "primary",
        }[kind]
        p(colour, 0.008, 0.175, 0.984, 0.632, 0.246, 0.393, 0.056, 0.029)
        p("dark", 0.051, 0.792, 0.898, 0.085, 0.254, 0.34, 0.018)
        p(
            "emit_a" if kind == "signal" else "trim",
            0.121,
            0.81,
            0.758,
            0.04,
            0.318,
            0.366,
            0.012,
        )
        for x in (0.088, 0.855):
            for z in (0.222, 0.719):
                p("trim", x, z, 0.057, 0.032, 0.387, 0.401, 0.006, 0)
                p("metal", x + 0.014, z + 0.009, 0.029, 0.014, 0.399, 0.405, 0)
        if kind == "cassette":
            p("dark", 0.06, 0.367, 0.878, 0.202, 0.387, 0.405, 0.034)
            p("trim", 0.17, 0.416, 0.66, 0.119, 0.393, 0.411, 0.024)
            for i in range(4):
                p("hazard", 0.224 + i * 0.146, 0.45, 0.099, 0.045, 0.404, 0.419, 0)
            for x in (0.071, 0.796):
                p("secondary", x, 0.291, 0.133, 0.356, 0.388, 0.417, 0.022)
                p("metal", x + 0.026, 0.441, 0.081, 0.056, 0.409, 0.429, 0.009)
        elif kind == "signal":
            p("dark", 0.154, 0.268, 0.692, 0.408, 0.387, 0.403, 0.025)
            for i in range(4):
                z = 0.309 + i * 0.086
                _rail(
                    part,
                    "secondary",
                    0.189,
                    0.811,
                    [
                        (0.398, z),
                        (0.426, z),
                        (0.426, z + 0.026),
                        (0.398, z + 0.043),
                    ],
                )
            p("accent", 0.581, 0.708, 0.212, 0.026, 0.387, 0.405, 0)
        else:
            p("trim", 0.655, 0.26, 0.21, 0.084, 0.39, 0.405, 0.016)
            p("dark", 0.694, 0.29, 0.131, 0.023, 0.4, 0.417, 0)
    # Work-light cornices and service access on the cabin side. Keep most bays unlit.
    p("wall_dark", 0, 0.019, 1, 0.963, -0.15, -0.18, 0.009)
    p("primary", 0.016, 0.136, 0.968, 0.686, -0.17, -0.213, 0.036)
    p("trim", 0, 0.088, 1, 0.068, -0.173, -0.23, 0.008)
    if kind in ("rib", "signal", "cassette"):
        p("dark", 0.031, 0.818, 0.938, 0.12, -0.17, -0.222, 0.035)
        p(
            "emit_a" if kind == "signal" else "emit_b",
            0.086,
            0.846,
            0.828,
            0.058,
            -0.211,
            -0.249,
            0.018,
        )
    if kind == "keel":
        p("trim", 0.533, 0.247, 0.377, 0.434, -0.202, -0.238, 0.035)
        for i in range(4):
            p("dark", 0.608, 0.297 + i * 0.051, 0.217, 0.023, -0.232, -0.247, 0)
        p("emit_a", 0.606, 0.577, 0.189, 0.038, -0.232, -0.249, 0.008)
    return part


def belts(Block):
    return [
        _plate(Block, k)
        for k in ("keel", "rib", "exchanger", "porcelain", "navy", "signal", "cassette")
    ]
