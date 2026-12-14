"""One-metre hull sockets. Keep the miter envelope and the inboard service datum."""


def _plate(Block, kind):
    part = Block("belt." + kind)
    p = part.panel
    p("dark", 0, 0.004, 1, 0.992, -0.164, 0.181, 0)
    # Common shoulder and keel rails. Flush ends, with a separate raised top cap.
    for z in (0, 0.897):
        p("secondary", 0, z, 1, 0.103, -0.222, 0.323, 0.009)
        p("trim", 0.01, z + 0.019, 0.98, 0.064, 0.308, 0.364, 0.021)
    p("trim", 0.002, 0.101, 0.996, 0.802, 0.17, 0.249, 0.024)
    p("dark", 0.029, 0.16, 0.942, 0.704, 0.235, 0.274, 0.044)
    p("secondary", 0.026, 0.052, 0.948, 0.145, 0.256, 0.398, 0.035)
    if kind in ("keel", "rib"):
        # Deep hardware grooves increase the apparent separation between plate groups.
        p(
            "primary" if kind == "rib" else "trim",
            0.11,
            0.106,
            0.78,
            0.829,
            0.261,
            0.406,
            0.085,
            0.023,
        )
        p("secondary", 0.189, 0.19, 0.622, 0.578, 0.38, 0.414, 0.044)
        p("dark", 0.255, 0.41, 0.49, 0.298, 0.407, 0.421, 0.049)
        for x in (0.316, 0.57):
            p(
                "emit_b" if kind == "rib" else "emit_a",
                x,
                0.443,
                0.114,
                0.231,
                0.413,
                0.43,
                0.021,
            )
        for y in (0.24, 0.32, 0.807):
            p("trim", 0.275, y, 0.45, 0.044, 0.401, 0.425, 0.01)
    elif kind == "exchanger":
        p("primary", 0.008, 0.167, 0.984, 0.662, 0.238, 0.378, 0.055, 0.024)
        p("dark", 0.093, 0.232, 0.814, 0.5, 0.354, 0.39, 0.041)
        for i in range(6):
            p(
                "secondary",
                0.119,
                0.254 + i * 0.078,
                0.762,
                0.037,
                0.376,
                0.416,
                0.009,
                0.008,
            )
        p("accent", 0.664, 0.76, 0.206, 0.029, 0.37, 0.389, 0.004)
    else:
        colour = {
            "porcelain": "primary",
            "cassette": "accent",
            "navy": "secondary",
            "signal": "trim",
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
                p("metal", x, z, 0.057, 0.032, 0.387, 0.404, 0.006)
        if kind == "cassette":
            p("trim", 0.17, 0.44, 0.66, 0.119, 0.38, 0.411, 0.024)
            for i in range(4):
                p("hazard", 0.224 + i * 0.146, 0.473, 0.099, 0.045, 0.404, 0.419, 0)
            p("secondary", 0.259, 0.264, 0.482, 0.067, 0.388, 0.421, 0.018)
        elif kind == "signal":
            p("secondary", 0.066, 0.215, 0.868, 0.465, 0.387, 0.416, 0.045)
            for x in (0.14, 0.26, 0.38):
                p("metal", x, 0.293, 0.059, 0.065, 0.414, 0.425, 0.01)
        else:
            p("trim", 0.655, 0.26, 0.21, 0.084, 0.39, 0.405, 0.016)
            p("dark", 0.694, 0.29, 0.131, 0.023, 0.4, 0.417, 0)
    # Keep the two socket rails continuous. Change the silhouette between
    # stations with alternating armour returns, lamps and a recessed latch.
    if kind in ("rib", "cassette", "exchanger"):
        paint = "accent" if kind == "cassette" else "primary"
        p(paint, 0.092, 0.883, 0.816, 0.117, 0.015, 0.394, 0.032, 0.012)
        p("trim", 0.148, 0.914, 0.704, 0.052, 0.388, 0.406, 0.013)
        p("dark", 0.152, 0.046, 0.696, 0.100, 0.385, 0.413, 0.027)
        for x in (0.21, 0.681):
            p("emit_b@low", x, 0.066, 0.109, 0.056, 0.402, 0.429, 0.014)
    elif kind in ("signal", "keel"):
        p("metal", 0.125, 0.052, 0.750, 0.117, 0.381, 0.424, 0.026)
        p("dark", 0.261, 0.087, 0.478, 0.050, 0.422, 0.429, 0)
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
