"""Reusable Orbital bridge and bow pieces in the native normalized facade socket."""


def _raked(part):
    # The sill projects beyond the cabin, the crown meets the existing roof edge.
    # Apply the same rake to every pane, mullion and corner spine.
    def panel(*args):
        start = len(part.verts)
        part.panel(*args)
        for i in range(start, len(part.verts)):
            x, y, z = part.verts[i]
            part.verts[i] = (x, y + 0.26 - 0.32 * (z - 0.34) / 0.6, z)

    return panel


def _glass(Block):
    part = Block("bow.glass")
    p = part.panel
    # Armoured bridge coaming with a continuous interior ledge and signalling strip.
    p("dark", 0, 0.002, 1, 0.339, -0.18, 0.27, 0)
    p("secondary", 0, 0, 1, 0.075, -0.21, 0.345, 0.015)
    p("primary", 0.011, 0.06, 0.978, 0.23, 0.21, 0.376, 0.045, 0.018)
    p("trim", 0.079, 0.162, 0.842, 0.086, 0.35, 0.39, 0.017)
    p("emit_a@low", 0.165, 0.187, 0.67, 0.032, 0.38, 0.398, 0.009)
    p("trim", 0, 0.276, 1, 0.078, -0.226, 0.343, 0.008)
    p("metal", 0.07, 0.078, 0.089, 0.047, 0.37, 0.385, 0.009)
    p("metal", 0.841, 0.078, 0.089, 0.047, 0.37, 0.385, 0.009)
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


def _joint(Block):
    # At a turn the tangent changes, but both sockets share this bisecting key.
    part = Block("bow.joint")
    p = part.panel
    p("trim", 0, 0, 1, 0.35, -0.25, 0.41, 0.03)
    p("secondary", 0.06, 0.045, 0.88, 0.235, 0.395, 0.426, 0.036)
    p("emit_b", 0.26, 0.108, 0.48, 0.094, 0.422, 0.43, 0.017)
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
    return [_glass(Block), _joint(Block), _armor(Block)]
