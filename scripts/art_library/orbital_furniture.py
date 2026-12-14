"""Orbital cabin furnishings. Front is +Y, deck is Z=0, placement pivots from Wayfarer."""

import json
import math
from pathlib import Path

from orbital_transitions import _prism


def _slab(part, slot, x, y, z, w, d, h, cut=0, lip=0.012):
    part.panel(slot, x, y, w, d, z, z + h, cut, lip, top=True)


def _foliage(part, x, y, z, r, phase=0):
    """Two staggered whorls of folded, faceted leaves on a shared stem."""
    _slab(
        part, "x_wr_stem", x - r * 0.08, y - r * 0.08, z, r * 0.16, r * 0.16, r * 1.28
    )
    for n in range(12):
        angle = phase + n * math.pi / 3 + (n // 6) * 0.48
        u, v = math.cos(angle), math.sin(angle)
        reach = r * (0.64 if n >= 6 else 1)
        rise = r * ((1.55 if n >= 6 else 0.81) + 0.19 * (n % 3))
        a = len(part.verts)
        for forward, side, lift in [
            (0, 0, 0),
            (0.58, -0.36, 0.66),
            (1, 0, 1),
            (0.58, 0.36, 0.66),
            (0.50, 0, 0.78),
            (0.50, 0, 0.46),
        ]:
            part.verts.append(
                (
                    x + reach * forward * u - r * side * v,
                    y + reach * forward * v + r * side * u,
                    z + lift * rise,
                )
            )
        slot = ("leaf", "x_wr_kale_dark", "leaf_light", "leaf")[n % 4]
        for j in range(4):
            b, c = a + j, a + (j + 1) % 4
            part.faces.extend([[b, c, a + 4], [c, b, a + 5]])
            part.slots.extend([slot, slot])


def _plant(part, x, y, z, r):
    for slot, width, depth, h in [
        ("trim", 0.92, 0, 0.18),
        ("x_quarters_pot", 1.12, 0.14, 0.83),
        ("primary", 1.25, 0.90, 0.16),
        ("soil", 1.09, 1.02, 0.08),
    ]:
        _slab(
            part,
            slot,
            x - r * width / 2,
            y - r * width / 2,
            z + depth * r,
            width * r,
            width * r,
            h * r,
            0.12 * r,
        )
    _foliage(part, x, y, z + r * 1.06, r, phase=0.32)


def _hydro(part, hood):
    w = 1.30 if hood else 1.68
    _slab(part, "trim", 0, 0, 0, w, 0.51, 0.12, 0.045)
    _slab(part, "primary", 0.015, 0.005, 0.085, w - 0.03, 0.50, 0.292, 0.055)
    _slab(part, "secondary", 0, -0.01, 0.32, w, 0.53, 0.075, 0.045)
    _slab(part, "soil", 0.035, 0.017, 0.383, w - 0.07, 0.47, 0.027, 0.022)
    n = 3 if hood else 4
    for i in range(n):
        x = (i + 0.5) * w / n
        part.panel("trim", x - 0.143, 0.143, 0.286, 0.115, 0.481, 0.526, 0.021)
        part.panel("emit_g@mid", x - 0.098, 0.181, 0.118, 0.037, 0.521, 0.537, 0)
        part.panel("emit_b@low", x + 0.073, 0.181, 0.034, 0.037, 0.521, 0.537, 0)
        # Dense, staggered planting leaves the aperture under the grow lamp clear.
        _foliage(part, x - 0.047, 0.173, 0.40, 0.164 if hood else 0.187, i * 0.89)
        _foliage(part, x + 0.063, 0.333, 0.40, 0.129 + i * 0.009, i * 0.77 + 0.33)
        _foliage(part, x - 0.112, 0.361, 0.40, 0.112, i * 0.58 + 0.28)
    if hood:
        for x in (0.02, w - 0.099):
            _slab(part, "metal", x, 0.012, 0.37, 0.079, 0.158, 0.567, 0.014)
            part.panel("emit_a@low", x + 0.025, 0.52, 0.029, 0.255, 0.16, 0.178, 0)
        _slab(part, "emit_w@mid", 0.084, 0.071, 0.855, w - 0.168, 0.26, 0.042, 0.014)
        _slab(part, "trim", 0, -0.02, 0.887, w, 0.418, 0.075, 0.047)
        _slab(part, "primary", 0.026, -0.016, 0.928, w - 0.052, 0.39, 0.056, 0.061)


def _quilt(part, z, bunk):
    """Closed cross sections. Sew the markings into the cover so they follow its drape."""
    cloth = "fabric_blue" if bunk else "x_lounge_can_red"
    binding = "x_quarters_blue_fold" if bunk else "fabric_white"
    # X, height at the crown, colour of the band ending here. The medical
    # cross sits on a level centre, clear of the two compressed channels.
    sections = [
        (0.379, 0.490, binding),
        (0.408, 0.528, binding),
        (0.527, 0.532, binding),
        (0.551, 0.514, binding),
        (0.561, 0.482, cloth),
        (0.608, 0.508, cloth),
        (0.782, 0.507, cloth),
        (0.811, 0.482, cloth),
        (0.846, 0.506, cloth),
    ]
    if bunk:
        sections.extend(
            [(1.067, 0.511, cloth), (1.10, 0.488, cloth), (1.13, 0.51, cloth)]
        )
    sections.extend(
        [
            (1.372, 0.506, cloth),
            (1.409, 0.482, cloth),
            (1.445, 0.507, cloth),
            (1.566, 0.508, cloth),
            (1.593, 0.508, "fabric_white"),
            (1.616, 0.508, cloth),
            (1.691, 0.503, "fabric_white"),
            (1.739, 0.497, cloth),
            (1.771, 0.456, cloth),
        ]
    )
    previous = None
    for x, top, slot in sections:
        # Let the leading edge hang over the mattress. Roll both long
        # edges inward along the seam and tuck the ends under the caps.
        hem = 0.333 if x > 0.56 else 0.386
        ring = []
        for y, h in [
            (0.008, hem),
            (0.992, hem),
            (0.992, top - 0.053),
            (0.946, top - 0.009),
            (0.882, top),
            (0.118, top),
            (0.054, top - 0.009),
            (0.008, top - 0.053),
        ]:
            ring.append(len(part.verts))
            part.verts.append((x, y, h + z))
        if previous is None:
            part.faces.append(ring[::-1])
            part.slots.append(slot)
        else:
            for i in range(len(ring)):
                part.faces.append([previous[i - 1], previous[i], ring[i], ring[i - 1]])
                part.slots.append(
                    binding if bunk and slot == cloth and i in (4, 6) else slot
                )
        previous = ring
    part.faces.append(ring)
    part.slots.append(cloth)


def _bed(part, bunk):
    w = 2.0
    for level in range(2 if bunk else 1):
        z = level * 1.012
        _slab(part, "secondary", 0.005, 0, z + 0.074, w - 0.01, 1, 0.189, 0.045, 0)
        _slab(part, "primary", 0.019, 0.015, z + 0.19, 1.962, 0.97, 0.119, 0.057, 0.02)
        _slab(
            part,
            "x_quarters_mattress",
            0.045,
            0.025,
            z + 0.287,
            1.91,
            0.95,
            0.136,
            0.061,
            0.033,
        )
        _quilt(part, z, bunk)
        # A piped pillow with a pinched hem and raised centre.
        _slab(
            part,
            "x_quarters_mattress",
            0.071,
            0.107,
            z + 0.416,
            0.31,
            0.786,
            0.055,
            0.052,
        )
        _slab(
            part,
            "fabric_white",
            0.075,
            0.121,
            z + 0.462,
            0.302,
            0.758,
            0.088,
            0.07,
            0.049,
        )
        for y in (0.062, 0.821):
            _slab(part, "metal", 1.826, y, z + 0.208, 0.15, 0.122, 0.246, 0.024, 0)
        part.panel("trim", 0.185, z + 0.102, 1.615, 0.107, 0.973, 1.012, 0.018)
        # Two shallow drawers leave the ladder, foot sockets and pillow clear.
        for x in (0.16, 0.791):
            part.panel("dark", x, z + 0.067, 0.629, 0.198, 0.975, 1.016, 0)
            part.panel(
                "primary", x + 0.019, z + 0.085, 0.589, 0.16, 1.013, 1.034, 0.016
            )
            part.panel("trim", x + 0.181, z + 0.152, 0.265, 0.074, 1.033, 1.045, 0)
            part.panel("metal", x + 0.196, z + 0.186, 0.235, 0.021, 1.043, 1.055, 0)
            part.panel("secondary", x + 0.051, z + 0.118, 0.066, 0.084, 1.033, 1.042, 0)
            part.panel(
                "emit_b@low", x + 0.065, z + 0.137, 0.038, 0.041, 1.041, 1.048, 0
            )
        # Raised end armour with a recessed access light and dark bumper.
        for x in (0.0, 1.758):
            _slab(
                part,
                "primary",
                x,
                0.026,
                z + 0.181,
                0.242,
                0.96,
                0.345 if x else 0.207,
                0.05,
                0.024,
            )
            part.panel("trim", x, z + 0.116, 0.222, 0.363, 0.931, 1.019, 0.036, 0)
            part.panel("metal", x + 0.018, z + 0.149, 0.185, 0.272, 1.018, 1.033, 0.026)
            part.panel("emit_b@low", x + 0.046, z + 0.218, 0.043, 0.161, 1.03, 1.042, 0)
        _slab(part, "secondary", 1.845, 0.181, z + 0.523, 0.081, 0.62, 0.019, 0.012)
        _slab(part, "emit_a@low", 1.868, 0.233, z + 0.54, 0.038, 0.417, 0.009)
        if bunk:
            _slab(part, "trim", 0.662, 0.971, z + 0.345, 0.698, 0.068, 0.098, 0.013)
        else:
            cross = [
                (-1, -3),
                (1, -3),
                (1, -1),
                (3, -1),
                (3, 1),
                (1, 1),
                (1, 3),
                (-1, 3),
                (-1, 1),
                (-3, 1),
                (-3, -1),
                (-1, -1),
            ]
            _prism(
                part,
                "fabric_white",
                [(1.146 + 0.065 * x, 0.5 + 0.065 * y) for x, y in cross],
                z + 0.501,
                z + 0.512,
            )
    for x in (0, 1.895):
        for y in (0.017, 0.871):
            _slab(part, "trim", x, y, 0, 0.105, 0.113, 1.583 if bunk else 0.293)
    if not bunk:
        # Rail-mounted bio reader. Trace bars share the existing low-output glass.
        part.panel("secondary", 1.454, 0.094, 0.375, 0.317, 0.945, 1.055, 0.045)
        part.panel("dark", 1.482, 0.121, 0.313, 0.248, 1.049, 1.071, 0.014)
        for n, height in enumerate((0.05, 0.127, 0.073, 0.101, 0.053)):
            part.panel(
                "emit_a@low", 1.518 + n * 0.051, 0.177, 0.026, height, 1.07, 1.079, 0
            )
    if bunk:
        _slab(part, "primary", -0.005, 0.02, 0.04, 0.081, 0.96, 1.53, 0.024)
        for x in (1.41, 1.87):
            _slab(part, "metal", x, 0.987, 0.061, 0.056, 0.053, 1.359)
        for z in (0.315, 0.588, 0.861, 1.134):
            _slab(part, "trim", 1.415, 0.995, z, 0.506, 0.066, 0.044)
            _slab(part, "metal", 1.493, 1.018, z + 0.027, 0.341, 0.045, 0.027)
        # Headboard task light faces down into the lower berth.
        _slab(part, "secondary", 0.061, 0.012, 0.953, 0.659, 0.125, 0.142, 0.016)
        part.panel("emit_b@low", 0.19, 0.971, 0.47, 0.036, 0.135, 0.148, 0)


def _sofa(part):
    red = "x_lounge_sofa_red"
    seam = "x_lounge_sofa_red_back"
    for x, y, w, d in [(0, 0, 2.30, 0.842), (1.5, 0.835, 0.795, 0.775)]:
        _slab(
            part, "rubber", x + 0.032, y + 0.025, 0, w - 0.064, d - 0.053, 0.11, 0.039
        )
        _slab(
            part,
            "x_lounge_sofa_base",
            x + 0.006,
            y + 0.005,
            0.075,
            w - 0.012,
            d - 0.01,
            0.215,
            0.042,
        )
    for i in range(3):
        x = 0.13 + i * 0.684
        _slab(part, seam, x, 0, 0.249, 0.676, 0.219, 0.571, 0.043, 0.017)
        _slab(part, red, x + 0.012, 0.114, 0.354, 0.65, 0.157, 0.442, 0.059, 0.028)
        _slab(part, red, x, 0.229, 0.259, 0.676, 0.618, 0.179, 0.054, 0.038)
    _slab(part, red, 1.498, 0.851, 0.259, 0.678, 0.737, 0.179, 0.055, 0.034)
    for x, d in [(0, 0.826), (2.172, 1.50)]:
        _slab(part, seam, x, 0, 0.163, 0.128, d, 0.457, 0.026)
        _slab(part, red, x - 0.003, 0.018, 0.575, 0.134, d - 0.036, 0.067, 0.027)
    # Woven accent pad resting upright against the long back.
    _slab(
        part,
        "x_lounge_pale_blue",
        0.192,
        0.258,
        0.422,
        0.346,
        0.122,
        0.31,
        0.038,
        0.024,
    )


def _table(part, kind):
    desk = kind == "desk"
    bedside = kind == "bedside"
    w, d, h = (
        (1.39, 0.79, 0.742)
        if desk
        else ((0.63, 0.563, 0.469) if bedside else (1.50, 0.8, 0.48))
    )
    for x in (0.046, w - 0.148):
        for y in (0.036, d - 0.148):
            _slab(part, "trim", x, y, 0, 0.101, 0.105, h - 0.051, 0.014)
    _slab(part, "secondary", 0.011, 0.014, h - 0.11, w - 0.022, d - 0.028, 0.079, 0.055)
    _slab(part, "primary", 0, 0, h - 0.066, w, d, 0.084, 0.068, 0.022)
    if bedside:
        _slab(part, "wall", 0.037, 0.047, 0.045, w - 0.074, d - 0.10, h - 0.13, 0.03)
        part.panel("trim", 0.105, 0.17, 0.423, 0.136, d - 0.065, d - 0.025, 0.027)
        part.panel("emit_a@low", 0.168, 0.217, 0.11, 0.03, d - 0.035, d - 0.017, 0)
        _plant(part, 0.412, 0.239, h + 0.018, 0.151)
    elif desk:
        _slab(part, "secondary", 0.419, 0.04, h + 0.018, 0.115, 0.128, 0.27, 0.012)
        _screen(part, 0.072, 0.071, h + 0.179, 0.822, 0.428)
        _slab(part, "trim", 0.178, 0.449, h + 0.014, 0.551, 0.21, 0.036, 0.031)
        for i in range(3):
            _slab(
                part, "metal", 0.212, 0.472 + i * 0.054, h + 0.047, 0.469, 0.032, 0.011
            )
        _plant(part, 1.11, 0.187, h + 0.017, 0.145)
        _slab(part, "trim", 0.94, 0.419, h + 0.018, 0.251, 0.289, 0.036, 0.017)
        _slab(part, "scr_blue@low", 0.965, 0.44, h + 0.049, 0.201, 0.237, 0.012)
    else:
        _plant(part, 0.74, 0.357, h + 0.018, 0.15)
        for x, y, slot in [
            (0.216, 0.243, "x_lounge_mug_orange"),
            (1.105, 0.52, "x_lounge_mug_grey"),
        ]:
            _slab(part, slot, x, y, h + 0.016, 0.128, 0.128, 0.139, 0.028)
            _slab(
                part, "soil", x + 0.016, y + 0.016, h + 0.15, 0.096, 0.096, 0.01, 0.016
            )
            _slab(
                part, slot, x + 0.125, y + 0.038, h + 0.058, 0.041, 0.052, 0.067, 0.009
            )


def _screen(part, x, y, z, w, h, signal="emit_a@low", portrait=False, radar=False):
    # Inset vector display, status channels and segmented telemetry. Material
    # slots remain independent of the dashboard's paint and coating atlases.
    def rect(slot, a, b, dx, dz, back, front, cut=0):
        part.panel(slot, x + a * w, z + b * h, dx * w, dz * h, y + back, y + front, cut)

    rect("trim", 0, 0, 1, 1, 0, 0.076, 0.045)
    rect("secondary", 0.023, 0.034, 0.954, 0.932, 0.056, 0.091, 0.029)
    rect(
        "x_bridge_navyblue",
        0.055,
        0.081,
        0.89,
        0.839,
        0.079,
        0.098,
        0 if portrait else 0.017,
    )
    rect(signal, 0.097, 0.806, 0.543, 0.044, 0.096, 0.106)
    rect("emit_b@low", 0.763, 0.806, 0.113, 0.044, 0.096, 0.106)
    if radar:
        # An orbital fix and two offset contacts distinguish navigation from diagnostics.
        for i in range(12):
            angle = math.pi * i / 6
            rect(
                "trace." + str(i // 3),
                0.492 + 0.204 * math.cos(angle),
                0.444 + 0.237 * math.sin(angle),
                0.031,
                0.043,
                0.096,
                0.106,
            )
        rect("emit_b@low", 0.47, 0.399, 0.072, 0.109, 0.096, 0.106)
        rect("scr_blue@mid", 0.607, 0.586, 0.026, 0.042, 0.096, 0.106)
        for i in range(4):
            rect(
                "scr_blue@low",
                0.107,
                0.23 + 0.11 * i,
                0.111 - i * 0.014,
                0.031,
                0.096,
                0.106,
            )
            rect(signal, 0.777, 0.23 + 0.11 * i, 0.051 + i * 0.012, 0.031, 0.096, 0.106)
    elif portrait:
        for i, span in enumerate((0.61, 0.75, 0.37, 0.56, 0.68)):
            rect(
                "trace." + str(i % 4),
                0.119,
                0.154 + i * 0.102,
                span,
                0.031,
                0.096,
                0.106,
            )
        rect("scr_blue@low", 0.119, 0.656, 0.75, 0.067, 0.096, 0.106)
    else:
        for i, l in enumerate((0.28, 0.39, 0.21, 0.33, 0.45, 0.19)):
            rect(
                "trace." + str(i % 4), 0.106 + 0.062 * i, 0.198, 0.039, l, 0.096, 0.106
            )
        for i, span in enumerate((0.22, 0.31, 0.184, 0.265)):
            rect("scr_blue@low", 0.569, 0.203 + i * 0.122, span, 0.043, 0.096, 0.106)


def _helm(part):
    """Single-seat bridge station. Operator looks along +Y between the side screens."""
    p = part.panel
    # After _fit, preserve the foot support and cushion of CREW_STUDY_PILOT_CHAIR.
    sole = 0.08325 * 1.317 / 1.3796
    cushion = 0.515 * 1.317 / 1.3796
    # Faceted swivel base, two runner strips and a dark recessed cushion.
    _slab(part, "trim", -0.4, 0.015, 0, 0.8, 0.78, 0.065, 0.105)
    _slab(part, "secondary", -0.356, 0.043, 0.042, 0.712, 0.74, sole - 0.042, 0.08)
    for s in (-1, 1):
        _slab(part, "emit_a@low", s * 0.303 - 0.016, 0.195, sole, 0.032, 0.49, 0.012)
    _slab(part, "metal", -0.164, 0.18, 0.07, 0.328, 0.364, 0.29, 0.06)
    _slab(part, "trim", -0.322, 0.068, 0.278, 0.644, 0.535, 0.126, 0.066)
    _slab(part, "secondary", -0.286, 0.16, 0.38, 0.572, 0.438, cushion - 0.409, 0.077)
    for i in range(3):
        _slab(
            part,
            "x_bridge_navyblue",
            -0.219,
            0.265 + 0.112 * i,
            cushion - 0.031,
            0.438,
            0.103,
            0.031,
            0.02,
        )
    # Reclined shell, cooling grille and a split headrest with a bright ID strip.
    start = len(part.verts)
    p("trim", -0.349, 0.32, 0.698, 0.85, 0.084, 0.25, 0.09, 0.026)
    p("primary", -0.294, 0.515, 0.588, 0.613, 0.108, 0.066, 0.058, 0.018)
    p("dark", -0.231, 0.615, 0.462, 0.387, 0.074, 0.038, 0.045)
    for i in range(3):
        p("trim", -0.176, 0.671 + 0.085 * i, 0.352, 0.042, 0.042, 0.026, 0)
    p("emit_a@low", -0.101, 0.983, 0.202, 0.038, 0.043, 0.02, 0)
    p("secondary", -0.22, 0.97, 0.44, 0.347, 0.102, 0.304, 0.052)
    p("dark", -0.193, 1.077, 0.386, 0.235, 0.298, 0.363, 0.047)
    p("accent", -0.22, 1.181, 0.44, 0.057, 0.126, 0.079, 0.017)
    for i in range(start, len(part.verts)):
        x, y, z = part.verts[i]
        part.verts[i] = (x, y - 0.105 * (z - 0.32), z)
    for side in [-1, 1]:
        x = side * 0.316
        p("primary", x - 0.047, 0.432, 0.094, 0.54, 0.108, 0.317, 0.032)
        p("hazard", x - 0.047, 0.774, 0.094, 0.123, 0.154, 0.096, 0.017)
        _slab(part, "trim", x - 0.082, 0.184, 0.408, 0.164, 0.495, 0.21, 0.042)
        _slab(part, "secondary", x - 0.092, 0.168, 0.592, 0.184, 0.558, 0.071, 0.031)
        _slab(part, "metal", x - 0.032, 0.56, 0.65, 0.064, 0.091, 0.138, 0.012)
        for i, key in enumerate(("emit_b@low", "emit_a@low", "emit_a@low")):
            _slab(part, key, x - 0.04, 0.267 + 0.073 * i, 0.659, 0.08, 0.041, 0.019)
        # Each tilted MFD has a separate moving trace group on its front.
        start = len(part.verts)
        _screen(part, -0.149, 0, 0, 0.298, 0.207, radar=side > 0)
        for i in range(start, len(part.verts)):
            u, v, w = part.verts[i]
            t = 0.927 * v - 0.375 * w
            part.verts[i] = (
                side * 0.278 - 0.924 * u - side * 0.382 * t,
                0.698 - side * 0.382 * u - 0.924 * t,
                0.706 + 0.927 * w + 0.375 * v,
            )


def _wing_console(part):
    """Engineering station with inset plinth and angled side displays."""
    _slab(part, "trim", 0.027, 0.036, 0, 0.746, 0.584, 0.09, 0.075)
    _slab(part, "secondary", 0.066, 0.067, 0.074, 0.668, 0.501, 0.104, 0.041)
    p = part.panel
    for x in (0.059, 0.586):
        p("primary", x, 0.172, 0.155, 0.419, 0.074, 0.54, 0.047, 0.02)
        p("trim", x + 0.038, 0.218, 0.079, 0.278, 0.53, 0.553, 0.017)
        p("emit_b@low", x + 0.055, 0.292, 0.045, 0.114, 0.547, 0.561, 0)
    p("secondary", 0.176, 0.181, 0.448, 0.35, 0.104, 0.289, 0.047)
    p("trim", 0.052, 0.278, 0.696, 0.197, 0.132, 0.056, 0.025)
    p("emit_a@low", 0.219, 0.366, 0.362, 0.033, 0.063, 0.044, 0)
    _slab(part, "trim", 0, 0.044, 0.485, 0.8, 0.602, 0.124, 0.037)
    _slab(part, "secondary", 0.015, 0.056, 0.59, 0.77, 0.58, 0.057, 0.042)
    _slab(part, "dark", 0.083, 0.334, 0.644, 0.634, 0.256, 0.023, 0.012)
    for i in range(3):
        _slab(
            part,
            "scr_blue@mid",
            0.107,
            0.366 + i * 0.069,
            0.664,
            0.356 - i * 0.034,
            0.045,
            0.015,
        )
        _slab(
            part,
            "emit_a@low" if i else "emit_b@low",
            0.536,
            0.37 + i * 0.065,
            0.663,
            0.122,
            0.038,
            0.021,
        )
    _slab(part, "metal", 0.302, 0.117, 0.635, 0.196, 0.081, 0.141, 0.017)
    for index in (-1, 0, 1):
        first = len(part.verts)
        if not index:
            _screen(part, -0.249, 0, 0, 0.498, 0.376, radar=True)
        else:
            p("trim", -0.096, 0, 0.192, 0.324, 0, 0.087, 0.026)
            p("scr_blue@low", -0.078, 0.027, 0.156, 0.269, 0.086, 0.096, 0.008)
            for k in range(4):
                p(
                    "trace." + str(k),
                    -0.055,
                    0.051 + k * 0.059,
                    0.106 - 0.014 * k,
                    0.021,
                    0.094,
                    0.105,
                    0,
                )
        for i in range(first, len(part.verts)):
            u, v, w = part.verts[i]
            t = 0.968 * v - 0.25 * w
            co = 0.766 if index else 1
            si = 0.643 * index
            part.verts[i] = (
                0.4 + index * 0.327 + co * u - si * t,
                0.134 + abs(index) * 0.06 + si * u + co * t,
                0.679 + 0.968 * w + 0.25 * v,
            )


def _console(part, variant):
    w = 1.79
    h = 0.702
    screen_h = {
        "wall_console_low": 0.316,
        "wall_console": 0.561,
    }[variant]
    for x in (0.022, w - 0.225):
        _slab(part, "trim", x, 0, 0, 0.203, 0.62, 0.094, 0.036)
        _slab(part, "secondary", x + 0.005, 0.04, 0.073, 0.193, 0.425, h - 0.113, 0.043)
        part.panel("primary", x + 0.007, 0.099, 0.188, h - 0.18, 0.432, 0.489, 0.03)
        part.panel("emit_a@low", x + 0.058, 0.151, 0.087, 0.036, 0.475, 0.496, 0)
    _slab(part, "dark", 0.074, 0, h - 0.211, w - 0.148, 0.399, 0.228, 0.043)
    _slab(part, "primary", 0, 0.013, h - 0.093, w, 0.684, 0.115, 0.04)
    _slab(part, "trim", 0.018, 0.017, h + 0.003, w - 0.036, 0.704, 0.059, 0.053)
    n = 2
    for i in range(n):
        span = w / n
        x = i * span
        _slab(part, "metal", x + 0.215, 0.041, h + 0.028, 0.311, 0.122, 0.137, 0.021)
        first = len(part.verts)
        _screen(part, x + 0.027, 0.057, h + 0.084, span - 0.054, screen_h, radar=i == 1)
        for index in range(first, len(part.verts)):
            sx, sy, sz = part.verts[index]
            part.verts[index] = (sx, sy - 0.18 * (sz - h - 0.084), sz)
        # Soft input pads must not inherit the hull coating’s grooves and screws.
        _slab(
            part,
            "rubber",
            x + 0.058,
            0.215,
            h + 0.058,
            span - 0.116,
            0.404,
            0.047,
            0.05,
        )
        _slab(
            part,
            "scr_blue@low",
            x + 0.107,
            0.251,
            h + 0.099,
            span * 0.445,
            0.284,
            0.021,
            0.021,
        )
        for k in range(3):
            _slab(
                part,
                "x_bridge_navyblue",
                x + 0.132,
                0.288 + 0.079 * k,
                h + 0.116,
                0.198 + 0.024 * k,
                0.025,
                0.009,
            )
        for k, slot in enumerate(("emit_b@low", "emit_a@low", "metal")):
            _slab(
                part,
                slot,
                x + span - 0.226,
                0.289 + 0.094 * k,
                h + 0.098,
                0.109,
                0.048,
                0.027,
                0.009,
            )
        part.panel("emit_a@low", x + 0.156, h - 0.057, 0.205, 0.034, 0.684, 0.712, 0)


def _locker(part):
    """Twin ventilated doors with recessed pulls and replaceable ID strips."""
    face = part.panel
    _slab(part, "secondary", 0, 0, 0, 0.807, 0.657, 1.71, 0.027, 0)
    _slab(part, "primary", 0.014, 0.009, 1.666, 0.778, 0.647, 0.055, 0.021)
    _slab(part, "trim", 0.27, 0.19, 1.72, 0.267, 0.298, 0.016, 0.033, 0)
    for x in (0.018, 0.412):
        face("primary", x, 0.081, 0.377, 1.56, 0.638, 0.676, 0.029)
        face("secondary", x + 0.041, 0.342, 0.295, 1.077, 0.671, 0.69, 0.031, 0)
        face("trim", x + 0.055, 0.373, 0.267, 0.854, 0.689, 0.697, 0)
        face("emit_a@low", x + 0.069, 1.284, 0.157, 0.058, 0.689, 0.701, 0)
        face("metal", x + 0.252, 1.284, 0.038, 0.058, 0.689, 0.701, 0)
        # Mirror the handles towards the centre and put hinge blocks outboard.
        pull = x + (0.18 if x < 0.4 else 0.072)
        hinge = x + (0.001 if x < 0.4 else 0.325)
        face("secondary", pull, 0.674, 0.125, 0.404, 0.696, 0.713, 0.018, 0)
        face("metal", pull + 0.038, 0.697, 0.049, 0.244, 0.71, 0.741, 0)
        face("emit_b@low", pull + 0.04, 0.982, 0.045, 0.043, 0.711, 0.718, 0)
        for z in (0.283, 1.438):
            face("metal", hinge, z, 0.051, 0.128, 0.665, 0.689, 0)
        for i in range(3):
            face("trim", x + 0.078, 0.139 + i * 0.05, 0.221, 0.022, 0.673, 0.68, 0)


def _cargo_case(part, shell, variant):
    """Stack corners, recessed handles and a recessed control strip inside one socket."""

    def lid(slot, x, y, w, d, z, h, c=0):
        _slab(part, slot, x, y, z, w, d, h, c, 0.016)

    front = part.panel
    lid("secondary", 0.034, 0.035, 0.932, 0.93, 0.02, 0.91, 0.099)
    lid(shell, 0.018, 0.052, 0.964, 0.885, 0.117, 0.69, 0.105)
    lid("dark", 0.023, 0.043, 0.954, 0.919, 0.763, 0.084, 0.092)
    lid(shell, 0.024, 0.047, 0.952, 0.912, 0.827, 0.128, 0.104)
    lid("trim", 0.245, 0.106, 0.51, 0.782, 0.941, 0.028, 0.051)
    lid(shell, 0.274, 0.14, 0.452, 0.712, 0.955, 0.027, 0.032)
    # Stacking shoes continue around the lid so the same feet read from above.
    for x in (0.016, 0.807):
        for y in (0, 0.809):
            for z in (0, 0.813):
                lid("trim", x, y, 0.177, 0.191, z, 0.187, 0.029)
                lid(
                    "metal", x + 0.037, y + 0.038, 0.103, 0.115, z + 0.176, 0.011, 0.022
                )
        lid("secondary", x + 0.051, 0.036, 0.073, 0.925, 0.155, 0.82, 0.014)
        for z in (0.246, 0.651):
            front("metal", x + 0.036, z, 0.103, 0.107, 0.946, 0.986, 0.017)
            front("dark", x + 0.062, z + 0.025, 0.052, 0.054, 0.973, 0.991, 0.009)
    for y, outside in ((0.908, 0.979), (0.083, 0.014)):
        front("trim", 0.19, 0.174, 0.62, 0.547, y, outside, 0.069)
        sign = 1 if outside > 0.5 else -1
        front(
            "secondary",
            0.228,
            0.216,
            0.544,
            0.461,
            outside - sign * 0.01,
            outside + sign * 0.009,
            0.037,
        )
    if variant == "vent":
        for i in range(5):
            front("metal", 0.284, 0.251 + i * 0.081, 0.43, 0.041, 0.981, 0.999, 0)
    else:
        front(shell, 0.255, 0.235, 0.49, 0.206, 0.981, 0.994, 0.027)
        front("dark", 0.322, 0.487, 0.356, 0.149, 0.98, 0.997, 0.035)
        front("metal", 0.365, 0.566, 0.27, 0.045, 0.986, 1, 0.008)
        for k in range(4):
            front(
                "emit_a@low" if k < 3 else "trim",
                0.312 + 0.053 * k,
                0.322,
                0.037,
                0.046,
                0.989,
                1,
                0,
            )
        front("white", 0.604, 0.305, 0.084, 0.072, 0.99, 1, 0)
    # Tall transport cases have a second compression band and a numbered lid.
    if variant == "tall":
        lid("metal", 0.014, 0.057, 0.972, 0.871, 0.455, 0.049, 0.081)
    for x in (0.33, 0.558):
        lid("metal", x, 0.439, 0.112, 0.122, 0.977, 0.017, 0.015)
    for i in range(3 if variant == "tall" else 2 if variant == "vent" else 1):
        lid("white", 0.337 + 0.071 * i, 0.626, 0.046, 0.131, 0.974, 0.016)


def _workbench(part):
    """Service bench with a removable tool chest and a clear work surface."""
    p = part.panel
    # Recessed kick plates, paired runners and a cross-braced lower tray.
    for x in (0.041, 1.42):
        _slab(part, "rubber", x, 0.038, 0, 0.139, 0.615, 0.07, 0.023)
        for y in (0.064, 0.507):
            _slab(part, "secondary", x + 0.012, y, 0.043, 0.114, 0.115, 0.585, 0.02)
            _slab(part, "primary", x, y - 0.012, 0.095, 0.138, 0.139, 0.356, 0.015)
    _slab(part, "trim", 0.116, 0.105, 0.113, 1.37, 0.45, 0.059, 0.029)
    _slab(part, "secondary", 0.15, 0.09, 0.48, 1.29, 0.514, 0.158, 0.016)
    for y, side in ((0.604, 1), (0.09, -1)):
        for x in (0.196, 0.803):
            p("primary", x, 0.49, 0.6, 0.134, y, y + side * 0.034, 0.019)
            p(
                "dark",
                x + 0.132,
                0.545,
                0.336,
                0.05,
                y + side * 0.032,
                y + side * 0.042,
                0.009,
            )
        p(
            "emit_b@low",
            0.214,
            0.536,
            0.068,
            0.026,
            y + side * 0.034,
            y + side * 0.043,
            0,
        )
    # A parts case sits on the tray with twin catches and a lift handle.
    _slab(part, "dark", 0.211, 0.131, 0.172, 0.614, 0.406, 0.246, 0.03)
    _slab(part, "orange", 0.202, 0.12, 0.35, 0.632, 0.428, 0.094, 0.034)
    for x in (0.263, 0.706):
        p("secondary", x, 0.294, 0.066, 0.105, 0.531, 0.557, 0.009)
    p("primary", 0.399, 0.277, 0.236, 0.038, 0.532, 0.556, 0)
    # Sacrificial cutting mat, measuring ticks and clamped corners.
    _slab(part, "trim", 0.007, 0.007, 0.619, 1.586, 0.68, 0.064, 0.048)
    _slab(part, "wall", 0, 0, 0.657, 1.60, 0.694, 0.052, 0.047)
    _slab(part, "rubber", 0.196, 0.096, 0.709, 0.949, 0.483, 0.009, 0.041)
    for i in range(16):
        _slab(
            part,
            "primary",
            0.258 + 0.054 * i,
            0.516 if i % 5 == 0 else 0.54,
            0.718,
            0.008,
            0.043 if i % 5 == 0 else 0.019,
            0.002,
        )
    for x in (0.048, 1.424):
        for y in (0.017, 0.601):
            _slab(part, "orange", x, y, 0.704, 0.128, 0.076, 0.021, 0.018)
            _slab(part, "dark", x + 0.042, y + 0.016, 0.725, 0.044, 0.044, 0.004, 0.012)
    # Induction cradle and two diagnostic probes.
    _slab(part, "dark", 1.185, 0.108, 0.709, 0.297, 0.456, 0.049, 0.024)
    for x, slot in ((1.226, "orange"), (1.36, "primary")):
        _slab(part, slot, x, 0.148, 0.758, 0.081, 0.173, 0.038, 0.014)
        _slab(part, "trim", x + 0.004, 0.256, 0.791, 0.073, 0.044, 0.005)
        _slab(part, "primary", x + 0.027, 0.32, 0.758, 0.027, 0.119, 0.025)
        _slab(part, "trim", x + 0.014, 0.334, 0.758, 0.053, 0.032, 0.03)
        _slab(part, "emit_a@low", x, 0.492, 0.758, 0.081, 0.021, 0.008)


def _shelf_reader(part):
    """One half-metre wall dock with a protected readout and two keyed cartridges."""
    p = part.panel
    p("trim", 0, 0, 0.5, 0.20, 0, 0.07, 0.027)
    p("primary", 0.008, 0.014, 0.484, 0.18, 0.063, 0.085, 0.017)
    p("dark", 0.021, 0.061, 0.26, 0.119, 0.083, 0.104, 0.012)
    for i, length in enumerate((0.118, 0.207, 0.155)):
        p("emit_a@low", 0.041, 0.086 + i * 0.03, length, 0.014, 0.104, 0.108, 0)
    _slab(part, "secondary", 0.018, 0.054, 0, 0.464, 0.206, 0.043, 0.019)
    for x, slot in ((0.304, "orange"), (0.389, "primary")):
        _slab(part, "dark", x, 0.094, 0.043, 0.078, 0.132, 0.066, 0.012)
        _slab(part, slot, x, 0.094, 0.109, 0.078, 0.132, 0.062, 0.012)
        p("emit_b", x + 0.018, 0.072, 0.042, 0.013, 0.226, 0.232, 0)
    for i in range(4):
        _slab(part, "trim", 0.065 + 0.043 * i, 0.129, 0.043, 0.033, 0.083, 0.013)


def _fit(part, source):
    """Fit the entire closed assembly into its original unrotated socket."""
    lower = source["bounds_min"]
    upper = source["bounds_max"]
    axes = list(zip(*part.verts))
    start = [min(values) for values in axes]
    scale = [
        (hi - lo) / (max(axis) - a)
        for axis, a, lo, hi in zip(axes, start, lower, upper)
    ]
    part.verts = [
        tuple(lo + (p - a) * s for p, a, lo, s in zip(pt, start, lower, scale))
        for pt in part.verts
    ]


def passage(Block, sealed):
    """A 2 m doorway in the dresser frame. The moving leaves own the central 70 mm."""
    part = Block("access.seal" if sealed else "access.passage")
    p = part.panel
    signal = "emit_b" if sealed else "emit_a"
    for x in (0, 1.625):
        _slab(part, "trim", x, 0.042, 0, 0.375, 0.291, 1.535, 0.027, 0.008)
        _slab(part, "secondary", x + 0.011, 0.012, 1.528, 0.353, 0.351, 0.034, 0.021)
        for s in (-1, 1):
            # Recess the optical strips in the jamb and leave the leaf track open.
            def face(slot, u, z, w, h, depth, front, k=0):
                p(slot, x + u, z, w, h, 0.1875 + s * depth, 0.1875 + s * front, k)

            face("primary", 0.03, 0.09, 0.315, 1.366, 0.10, 0.18, 0.047)
            face("dark", 0.079, 0.262, 0.217, 0.971, 0.17, 0.185, 0.022)
            face(signal, 0.127, 0.366, 0.121, 0.594, 0.18, 0.1875, 0.012)
            face("metal", 0.117, 1.04, 0.141, 0.076, 0.182, 0.1875)
            face(signal, 0.068, 1.303, 0.239, 0.063, 0.18, 0.1875)
        _slab(part, "dark", x + 0.073, 0.104, 1.556, 0.227, 0.167, 0.006, 0.014)
    # Both inlaid work lights end at the jamb. Inboard sill strips stay
    # below the bridge of an open door and clear of the animated leaf channel.
    for y in (0, 0.235):
        _slab(part, "trim", 0.375, y, 0, 1.25, 0.14, 0.008)
        _slab(part, "secondary", 0.384, y + 0.014, 0.007, 1.232, 0.112, 0.004)
        _slab(part, signal, 0.586, y + 0.046, 0.01, 0.828, 0.043, 0.005)
        for x in (0.407, 1.448):
            _slab(
                part,
                "hazard" if sealed else "metal",
                x,
                y + 0.024,
                0.01,
                0.145,
                0.083,
                0.004,
            )
    return part


def infusion(Block):
    """One overhead treatment rail, in metres. +Y looks into the cabin."""
    part = Block("medical.infusion")
    p = part.panel
    # Aluminium track and two quick-release clamps in a one-metre lining.
    p("trim", -0.425, 0.075, 0.85, 0.33, 0, 0.054, 0.024)
    for z in (0.08, 0.344):
        p("metal", -0.405, z, 0.81, 0.044, 0.05, 0.079, 0)
    for x in (-0.406, 0.306):
        p("primary", x, 0.031, 0.10, 0.414, 0.05, 0.107, 0.015)
        p("accent", x + 0.016, 0.364, 0.068, 0.045, 0.103, 0.114, 0)
    # A recessed diagnostic display flanked by two backlit fluid cartridges.
    p("primary", -0.237, 0.037, 0.474, 0.414, 0.048, 0.148, 0.041)
    p("trim", -0.206, 0.087, 0.412, 0.335, 0.143, 0.168, 0.016)
    p("dark", -0.193, 0.104, 0.386, 0.298, 0.166, 0.174, 0)
    for i in range(4):
        p("trace." + str(i), -0.142 + i * 0.074, 0.061, 0.052, 0.016, 0.145, 0.154, 0)
    for i, x in enumerate((-0.308, 0.308)):
        p("secondary", x - 0.066, 0.061, 0.132, 0.345, 0.085, 0.141, 0.018)
        p("metal", x - 0.016, 0, 0.032, 0.184, 0.122, 0.153, 0)
        p("primary", x - 0.052, 0.139, 0.104, 0.218, 0.13, 0.179, 0.019)
        p(
            "emit_b@low" if i else "emit_a@low",
            x - 0.036,
            0.159,
            0.072,
            0.129,
            0.175,
            0.185,
            0,
        )
        for z in (0.103, 0.325):
            p("trim", x - 0.053, z, 0.106, 0.038, 0.126, 0.194, 0.008)
        for j in range(3):
            p("metal", x - 0.037, 0.18 + j * 0.036, 0.026, 0.008, 0.183, 0.188, 0)
    return part


def _drinks(part):
    # Twin chilled shelves, recessed selector pad and a kick grille.
    part.panel("secondary", 0, 0, 0.48, 0.9, 0, 0.48, 0.046)
    part.panel("primary", 0.009, 0.192, 0.462, 0.676, 0.464, 0.517, 0.033)
    part.panel("dark", 0.038, 0.226, 0.309, 0.586, 0.512, 0.532, 0.026)
    for i in range(3):
        z = 0.245 + 0.18 * i
        part.panel("metal", 0.051, z, 0.284, 0.019, 0.516, 0.579, 0.006)
        for j in range(4):
            x = 0.062 + j * 0.068
            part.panel(
                ("accent", "blue", "orange", "leaf")[j],
                x,
                z + 0.02,
                0.052,
                0.116,
                0.526,
                0.561,
                0.009,
            )
            part.panel("white", x, z + 0.062, 0.052, 0.022, 0.559, 0.563, 0, 0)
            part.panel("metal", x + 0.008, z + 0.136, 0.036, 0.011, 0.528, 0.558, 0, 0)
    part.panel("emit_a@low", 0.064, 0.789, 0.248, 0.015, 0.532, 0.558, 0)
    part.panel("trim", 0.364, 0.26, 0.081, 0.54, 0.516, 0.554, 0.017)
    for i in range(4):
        part.panel(
            "trace." + str(i), 0.383, 0.521 + i * 0.059, 0.043, 0.034, 0.551, 0.56, 0
        )
    part.panel("emit_b", 0.383, 0.318, 0.043, 0.054, 0.553, 0.562, 0.006)
    for i in range(4):
        part.panel("metal", 0.045, 0.047 + i * 0.033, 0.39, 0.012, 0.48, 0.493, 0)
    _slab(part, "primary", 0.014, 0.012, 0.878, 0.452, 0.439, 0.033, 0.029)


def _fabricator(part):
    # Open print bay. Trace channels on the carriage follow machinery power.
    part.panel("secondary", 0, 0, 0.71, 0.39, 0, 0.51, 0.067)
    part.panel("primary", 0.007, 0.073, 0.696, 0.269, 0.483, 0.534, 0.027)
    part.panel("trim", 0.039, 0.098, 0.362, 0.181, 0.534, 0.547, 0.018)
    for i in range(4):
        part.panel(
            "trace." + str(i),
            0.067 + i * 0.077,
            0.131,
            0.052,
            0.03 + 0.026 * i,
            0.547,
            0.558,
            0.006,
        )
    for i in range(5):
        part.panel("dark", 0.461, 0.107 + 0.038 * i, 0.171, 0.019, 0.534, 0.541, 0)
    _slab(part, "metal", 0.047, 0.039, 0.386, 0.612, 0.431, 0.053, 0.036)
    _slab(part, "dark", 0.098, 0.086, 0.439, 0.515, 0.321, 0.032, 0.024)
    for i in range(3):
        _slab(
            part,
            "blue",
            0.216 + 0.023 * i,
            0.142,
            0.471 + i * 0.043,
            0.27 - 0.046 * i,
            0.198,
            0.043,
            0.019,
        )
    for x in (0.02, 0.581):
        part.panel("secondary", x, 0.352, 0.104, 0.598, 0.029, 0.204, 0.02)
        part.panel("hazard", x + 0.019, 0.448, 0.066, 0.407, 0.202, 0.223, 0.014)
        part.panel("primary", x - 0.017, 0.862, 0.137, 0.144, 0.023, 0.382, 0.016)
    part.panel("metal", 0.093, 0.874, 0.527, 0.089, 0.22, 0.299, 0.011)
    part.panel("trim", 0.254, 0.749, 0.219, 0.251, 0.173, 0.359, 0.031)
    part.panel("accent", 0.274, 0.793, 0.179, 0.177, 0.355, 0.386, 0.018)
    for i in range(3):
        part.panel("dark", 0.312, 0.817 + i * 0.042, 0.101, 0.017, 0.385, 0.391, 0)
    part.panel("ion", 0.332, 0.678, 0.059, 0.073, 0.194, 0.263, 0.012)
    part.panel("secondary", 0.014, 0.373, 0.683, 0.551, 0, 0.062, 0.036)
    part.panel("emit_a@low", 0.134, 0.691, 0.432, 0.023, 0.06, 0.075, 0)


def furniture(Block):
    path = (
        Path(__file__).resolve().parents[2]
        / "assets/runtime/ship-study/wayfarer-authored-r001/manifest.json"
    )
    sources = {row["id"]: row for row in json.loads(path.read_text())["pieces"]}
    parts = []
    for key, build, args in [
        ("quarters.bed_single", _bed, (False,)),
        ("quarters.bunk_bed", _bed, (True,)),
        ("quarters.side_table_plant", _table, ("bedside",)),
        ("quarters.desk_set", _table, ("desk",)),
        (
            "quarters.wall_screen_small",
            _screen,
            (0, 0, 0, 0.36, 1.35, "emit_a@low", True),
        ),
        ("quarters.locker_lit", _locker, ()),
        ("lounge.fridge_cabinet", _drinks, ()),
        ("workrooms.fabricator", _fabricator, ()),
        ("lounge.sofa_l", _sofa, ()),
        ("lounge.plant_tall", _plant, (0, 0, 0, 0.29)),
        ("lounge.coffee_table", _table, ("coffee",)),
        ("lounge.wall_screen_tall", _screen, (0, 0, 0, 0.62, 1.05, "emit_c@mid", True)),
        ("workrooms.crate_yellow", _cargo_case, ("yellow", "standard")),
        ("workrooms.crate_white_blue", _cargo_case, ("blue", "tall")),
        ("workrooms.crate_pale_vent", _cargo_case, ("primary", "vent")),
        ("workrooms.crate_small_white", _cargo_case, ("white", "small")),
        ("workrooms.parts_chest", _cargo_case, ("orange", "vent")),
        ("workrooms.bench_case", _cargo_case, ("accent", "small")),
        ("workrooms.planter_row", _hydro, (False,)),
        ("workrooms.grow_hood", _hydro, (True,)),
        ("workrooms.workbench", _workbench, ()),
        ("workrooms.wall_shelf_screen", _shelf_reader, ()),
        ("workrooms.utility_console", _wing_console, ()),
        ("bridge.pilot_chair", _helm, ()),
        ("bridge.wall_console", _console, ("wall_console",)),
        ("bridge.wall_console_low", _console, ("wall_console_low",)),
    ]:
        part = Block("prop.props_" + key)
        build(part, *args)
        _fit(part, sources[part.name])
        parts.append(part)
    return parts + [passage(Block, False), passage(Block, True), infusion(Block)]
