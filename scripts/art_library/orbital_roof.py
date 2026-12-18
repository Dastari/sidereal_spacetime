"""Orbital dorsal cassettes. Unit square footprint, roof plane at Z = 0."""


def _shell(part, slot, rings):
    """Faceted shoulders with a flat upper ledge and a recessed belly."""
    last = None
    for x, y, cut, z in rings:
        u, v = 1 - x, 1 - y
        start = len(part.verts)
        for a, b in (
            (x + cut, y),
            (u - cut, y),
            (u, y + cut),
            (u, v - cut),
            (u - cut, v),
            (x + cut, v),
            (x, v - cut),
            (x, y + cut),
        ):
            part.verts.append((a, b, z))
        ring = list(range(start, start + 8))
        if last is None:
            part.faces.append(ring[::-1])
            part.slots.append(slot)
        else:
            for i in range(8):
                part.faces.append([last[i - 1], last[i], ring[i], ring[i - 1]])
                part.slots.append(slot)
        last = ring
    part.faces.append(last)
    part.slots.append(slot)


def _piece(Block, kind):
    part = Block("dorsal." + kind)

    def cap(slot, x, y, w, h, low, high, cut=0, lip=0):
        part.panel(slot, x, y, w, h, low, high, cut, lip, top=True)

    # The entire underside is sealed, including below the heat exchanger.
    cap("dark", 0, 0, 1, 1, -0.17, -0.018)
    if kind == "sump":
        # The renderer turns this socket over under the side belt. +Y is
        # outboard. Keep the chamfers inside the tile even on the last bay.
        _shell(part, "secondary", [
            (0.006, 0.008, 0.073, -0.025),
            (0.006, 0.008, 0.073, 0.305),
            (0.061, 0.134, 0.055, 0.489),
        ])
        cap("trim", 0.078, 0.174, 0.844, 0.652, 0.482, 0.519, 0.061)
        cap("dark", 0.111, 0.257, 0.778, 0.486, 0.505, 0.533, 0.048)
        # Outboard service sill. The tray is mounted upside down, with
        # the bright fasteners and recessed lamp just below the hull seam.
        for x in (0.092, 0.812):
            cap("trim", x, 0.691, 0.096, 0.278, 0.205, 0.552, 0.024, 0.016)
        part.panel("trim", 0.069, 0.024, 0.862, 0.389, 0.851, 0.995, 0.058, 0.028)
        part.panel("dark", 0.103, 0.069, 0.794, 0.242, 0.981, 0.997, 0.025, 0)
        for i in range(3):
            part.panel("secondary", 0.397, 0.094 + i * 0.077, 0.453, 0.042, 0.992, 1, 0)
        part.panel("emit_b@low", 0.154, 0.122, 0.183, 0.112, 0.993, 1, 0.009, 0)
        part.panel("metal", 0.128, 0.333, 0.728, 0.036, 0.987, 1, 0)
    elif kind == "radiator":
        # Paired armour scallops around a sunken bank of heat fins.
        _shell(part, "secondary", [
            (0.006, 0.012, 0.057, -0.021),
            (0.006, 0.012, 0.057, 0.117),
            (0.055, 0.125, 0.055, 0.313),
        ])
        cap("dark", 0.104, 0.223, 0.792, 0.554, 0.295, 0.337, 0.037)
        for i in range(8):
            cap("metal", 0.133 + 0.098 * i, 0.264, 0.036, 0.472, 0.328, 0.396)
        for y in (0.112, 0.741):
            cap("primary", 0.054, y, 0.892, 0.147, 0.224, 0.474, 0.040, 0.024)
            cap("trim", 0.186, y + 0.029, 0.628, 0.089, 0.454, 0.488, 0.015)
            cap("emit_a@low", 0.241, y + 0.042, 0.518, 0.063, 0.479, 0.499, 0.009)
        for x in (0.054, 0.859):
            cap("accent", x, 0.269, 0.087, 0.462, 0.300, 0.415, 0.025, 0.013)
    elif kind in ("ridge", "ramp", "clamp"):
        _shell(
            part,
            "secondary",
            [
                (0.002, 0.012, 0.048, -0.024),
                (0.002, 0.012, 0.048, 0.115),
                (0.012, 0.154, 0.042, 0.405),
            ],
        )
        _shell(
            part,
            "accent" if kind == "clamp" else "trim",
            [
                (0.006, 0.130, 0.058, 0.356),
                (0.006, 0.130, 0.058, 0.421),
                (0.036, 0.195, 0.048, 0.528),
            ],
        )
        # A split silver rail runs continuously down both shoulders.
        for y in (0.061, 0.879):
            cap("dark", 0.004, y, 0.992, 0.060, 0.166, 0.271)
            cap("metal", 0.042, y + 0.006, 0.916, 0.048, 0.257, 0.296, 0.014)
        cap("dark", 0.054, 0.235, 0.892, 0.530, 0.514, 0.542, 0.039)
        if kind == "clamp":
            cap("accent", 0.076, 0.261, 0.848, 0.478, 0.531, 0.610, 0.064, 0.023)
            cap("secondary", 0.411, 0.322, 0.178, 0.356, 0.594, 0.620)
        else:
            cap("secondary", 0.070, 0.256, 0.860, 0.488, 0.536, 0.575, 0.046, 0.017)
            for x in (0.14, 0.19, 0.24):
                cap("dark", x, 0.326, 0.027, 0.348, 0.564, 0.585)
            cap("primary", 0.767, 0.365, 0.074, 0.270, 0.567, 0.584, 0.019)
        if kind == "ramp":
            # The high end meets the next ridge. Keep the backing slab level.
            part.verts = [
                (x, y, z * (0.105 + 0.895 * x) if z > 0 else z)
                for x, y, z in part.verts
            ]
    elif kind == "rail":
        _shell(
            part,
            "secondary",
            [
                (0.004, 0.023, 0.046, -0.024),
                (0.004, 0.023, 0.046, 0.104),
                (0.017, 0.117, 0.043, 0.187),
            ],
        )
        cap("primary", 0.018, 0.146, 0.964, 0.474, 0.175, 0.252, 0.050, 0.021)
        cap("dark", 0.025, 0.666, 0.950, 0.192, 0.172, 0.203)
        cap("trim", 0.048, 0.706, 0.904, 0.112, 0.198, 0.234)
        for x in (0.142, 0.808):
            cap("secondary", x, 0.226, 0.05, 0.097, 0.244, 0.262)
    else:
        _shell(
            part,
            "trim",
            [
                (0.009, 0.013, 0.041, -0.024),
                (0.009, 0.013, 0.041, 0.040),
                (0.030, 0.063, 0.037, 0.080),
            ],
        )
        if kind == "grille":
            cap("dark", 0.082, 0.107, 0.836, 0.786, 0.069, 0.090, 0.054)
            for y in (0.117, 0.793):
                cap("secondary", 0.048, y, 0.904, 0.090, 0.079, 0.210, 0.026, 0.012)
            for i in range(7):
                cap("trim", 0.130 + 0.112 * i, 0.217, 0.054, 0.566, 0.085, 0.153)
            cap("emit_b@low", 0.812, 0.131, 0.070, 0.060, 0.198, 0.221)
        else:
            paint = "accent" if kind == "hatch" else "primary"
            cap(paint, 0.039, 0.085, 0.922, 0.830, 0.073, 0.154, 0.077, 0.025)
            cap("dark", 0.103, 0.218, 0.081, 0.564, 0.141, 0.163, 0.022)
            cap("metal", 0.118, 0.319, 0.051, 0.362, 0.156, 0.177)
            cap("trim", 0.803, 0.722, 0.078, 0.052, 0.145, 0.162)
    return part


def roofs(Block):
    return [
        _piece(Block, kind)
        for kind in ("ridge", "ramp", "clamp", "armor", "hatch", "grille", "rail", "radiator", "sump")
    ]
