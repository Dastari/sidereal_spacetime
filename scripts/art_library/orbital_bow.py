"""Reusable Orbital bridge and bow pieces in the native normalized facade socket."""

# All bridge sockets share these normalized heights, including corner keys.
SILL = 0.43
CROWN = 0.94


def _raked(part):
    # The sill projects beyond the cabin, the crown meets the existing roof edge.
    # Apply the same rake to every pane, mullion and corner spine.
    def panel(*args):
        start = len(part.verts)
        part.panel(*args)
        for i in range(start, len(part.verts)):
            x, y, z = part.verts[i]
            # Remap the pane and every detail together. The top stays anchored
            # to the roof and the jamb feet land on the broad crash rail.
            t = (z - 0.34) / 0.6
            part.verts[i] = (x, y + 0.26 - 0.32 * t, SILL + (CROWN - SILL) * t)

    return panel


def _glass(Block):
    part = Block("bow.glass")
    p = part.panel
    # Keep the middle of the ceramic crash plate clear. Repeated full-width
    # luminous bars read as a second window row from the normal deck camera.
    p("dark", 0, 0.002, 1, SILL, -0.18, 0.27, 0)
    p("secondary", 0, 0, 1, 0.085, -0.21, 0.355, 0.015)
    p("primary", 0.008, 0.053, 0.984, 0.327, 0.205, 0.408, 0.044, 0.025)
    p("primary", 0.008, 0.373, 0.984, 0.042, 0.118, 0.395, 0.011)
    p("trim", 0, SILL - 0.018, 1, 0.028, -0.226, 0.36, 0.004)
    for x in (0.055, 0.87):
        p("metal", x, 0.092, 0.075, 0.038, 0.398, 0.42, 0.008)
        p("trim", x, 0.305, 0.075, 0.026, 0.398, 0.42, 0.006)
    window = _raked(part)
    window("glass_canopy", 0.033, 0.336, 0.934, 0.603, -0.018, 0.018, 0.009, 0.003)
    for x in (0, 0.946):
        window("secondary", x, 0.336, 0.054, 0.615, -0.075, 0.078, 0.007)
        window("metal", x + 0.008, 0.372, 0.038, 0.542, 0.068, 0.087, 0.006)
        for z in (0.408, 0.842):
            window("emit_a", x + 0.012, z, 0.03, 0.044, 0.082, 0.092, 0.005)
    window("trim", 0, 0.343, 1, 0.033, -0.051, 0.068, 0)
    window("trim", 0, 0.646, 1, 0.018, -0.028, 0.029, 0)
    window("trim", 0, 0.899, 1, 0.033, -0.051, 0.068, 0)
    p("secondary", 0, 0.921, 1, 0.079, -0.196, 0.085, 0.009)
    p("primary", 0.009, 0.937, 0.982, 0.056, 0.068, 0.127, 0.014)
    p("emit_a@low", 0.27, 0.941, 0.46, 0.021, 0.12, 0.135, 0.005)
    return part


def _lining(Block, style):
    part = Block("bow." + style)
    p = part.panel
    # Inboard crash pad with an inset flight repeater. Keep the glazing clear
    # and the full module behind the 250 mm cabin setback, including the lip.
    p("secondary", 0, 0.105, 1, 0.30, -0.169, -0.202, 0)
    p("primary", 0.024, 0.167, 0.952, 0.227, -0.196, -0.22, 0.031, 0.012)
    p("dark", 0.104, 0.195, 0.766, 0.171, -0.215, -0.231, 0.012)
    p("trim", 0.123, 0.209, 0.73, 0.143, -0.228, -0.236, 0)
    p("metal", 0.036, 0.373, 0.926, 0.026, -0.211, -0.249, 0)
    if style == "repeater":
        p("emit_a@low", 0.148, 0.318, 0.385, 0.016, -0.234, -0.24, 0)
        for i, w in enumerate((0.206, 0.284, 0.15)):
            p(
                "trace." + str(i % 2),
                0.149,
                0.231 + i * 0.026,
                w,
                0.013,
                -0.234,
                -0.241,
                0,
            )
        for i, h in enumerate((0.049, 0.073, 0.033, 0.087)):
            p("emit_a@low", 0.591 + i * 0.061, 0.231, 0.04, h, -0.234, -0.24, 0)
    elif style == "demister":
        for i in range(4):
            p("secondary", 0.149, 0.219 + i * 0.034, 0.482, 0.019, -0.234, -0.242, 0)
        p("metal", 0.694, 0.233, 0.115, 0.093, -0.233, -0.244, 0.006, 0)
        p("dark", 0.721, 0.256, 0.066, 0.055, -0.242, -0.246, 0)
    else:
        p("secondary", 0.144, 0.22, 0.686, 0.124, -0.231, -0.241, 0.012, 0)
        p("trim", 0.197, 0.245, 0.212, 0.069, -0.239, -0.244, 0)
        p("emit_b", 0.212, 0.264, 0.164, 0.031, -0.242, -0.247, 0)
        p("primary", 0.488, 0.241, 0.294, 0.079, -0.24, -0.249, 0.008, 0)
    return part


def _joint(Block):
    # At a turn the tangent changes, but both sockets share this bisecting key.
    part = Block("bow.joint")
    p = part.panel
    p("trim", 0, 0, 1, SILL + 0.01, -0.25, 0.41, 0.03)
    p("secondary", 0.06, 0.045, 0.88, 0.331, 0.395, 0.426, 0.036)
    p("emit_b", 0.26, 0.145, 0.48, 0.114, 0.422, 0.43, 0.017)
    window = _raked(part)
    window("trim", 0.17, 0.332, 0.66, 0.63, -0.112, 0.116, 0.024)
    window("secondary", 0.24, 0.352, 0.52, 0.58, 0.098, 0.144, 0.026)
    window("emit_a", 0.42, 0.46, 0.16, 0.36, 0.133, 0.15, 0.017)
    p("trim", 0, 0.906, 1, 0.094, -0.22, 0.15, 0.012)
    return part


def _armor(Block):
    # Pitched hulls thin towards the stem. A broad crash plate and recessed belt
    # remain readable where a full-height maintenance bay would be compressed.
    part = Block("bow.armor")
    p = part.panel
    p("dark", 0, 0.004, 1, 0.992, -0.193, 0.224, 0)
    for z in (0, 0.872):
        p("secondary", 0, z, 1, 0.128, -0.222, 0.325, 0.014)
        p("trim", 0.032, z + 0.032, 0.936, 0.063, 0.309, 0.361, 0.02)
    p("trim", 0, 0.125, 1, 0.75, 0.204, 0.283, 0.016)
    p("primary", 0.012, 0.155, 0.976, 0.65, 0.254, 0.392, 0.081, 0.036)
    p("accent", 0.06, 0.225, 0.88, 0.111, 0.37, 0.402, 0.024)
    p("secondary", 0.052, 0.545, 0.896, 0.19, 0.37, 0.419, 0.039)
    p("emit_a@low", 0.189, 0.598, 0.622, 0.067, 0.413, 0.426, 0.014)
    for x in (0.079, 0.849):
        p("metal", x, 0.385, 0.072, 0.07, 0.38, 0.406, 0.014)
    p("wall_dark", 0.018, 0.09, 0.964, 0.82, -0.165, -0.206, 0.038)
    p("primary", 0.06, 0.22, 0.88, 0.57, -0.20, -0.218, 0.028)
    return part


def bow(Block):
    return [_glass(Block), _joint(Block), _armor(Block)] + [
        _lining(Block, k) for k in ("repeater", "demister", "access")
    ]
