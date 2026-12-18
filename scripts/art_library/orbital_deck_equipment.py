"""Interior systems for the local Orbital Blender study.

Deck is Z=0, the seat and operator look along +Y. Bed access is on +Y.
The contact pads fit between centred partitions even at the smallest mount.
"""

from math import cos, sin, tau

from orbital_drives import drum
from orbital_furniture import _bed, _fit, _helm, _hydro, _screen
from orbital_lift import _plate, _sweep


def _centre(part, w, d, h):
    _fit(part, dict(bounds_min=(-w / 2, -d / 2, 0), bounds_max=(w / 2, d / 2, h)))


def _berth(part):
    _bed(part, True)
    _centre(part, 1.746, 0.748, 1.583)
    # Place the lower quilt crown on the prefab seat contact plane. Preserve
    # upper bedding, the frame, ladder and the gap for a seated character.
    part.verts = [
        (x, y, z * 0.375 / 0.511 if z < 0.511 else 0.375 + (z - 0.511) * 1.122)
        for x, y, z in part.verts
    ]


def _grow(part):
    # Two full planting trays use the same folded leaves and sun strips as
    # the room planter. The common return pipe ties both hoods to the base.
    _hydro(part, True)
    _centre(part, 1.569, 0.719, 0.936)
    n = len(part.verts)
    part.verts.extend([(x, y, z + 0.911) for x, y, z in part.verts])
    part.faces.extend([[j + n for j in face] for face in part.faces])
    part.slots *= 2
    for side in (-1, 1):
        x = side * 0.802
        _plate(part, "trim", x, -0.195, 0, 0.131, 0.272, 1.838, 0.033)
        _plate(part, "primary", x, -0.201, 1.757, 0.132, 0.254, 1.862, 0.029)
        _plate(part, "metal", x, -0.056, 0.074, 0.077, 0.077, 1.769, 0.017)
        for z in (0.163, 0.861, 1.231, 1.669):
            _plate(part, "blue", x, -0.052, z, 0.102, 0.106, z + 0.077, 0.022)
        _plate(part, "metal", side * 0.713, 0.269, 0.064, 0.049, 0.057, 1.806)
        for z in (0.06, 0.978):
            _plate(part, "trim", side * 0.757, 0.022, z, 0.091, 0.639, z + 0.146, 0.019)


def _console(part, variant):
    if variant == "navigation":
        # CREW_STUDY_PILOT_CHAIR seat-presentation.ts uses the physical
        # 21-texel high socket. Lower only the crest of the headrest to
        # clear the 1.30 m catalogue envelope, retaining seat and foot IK.
        _helm(part)
        _centre(part, 0.749, 0.749, 21 / 16)
        part.verts = [(x, y, z - 0.16 * max(z - 1.2, 0)) for x, y, z in part.verts]
        return

    paint, lamp = {
        "command": ("primary", "emit_a@low"),
        "fire-control": ("accent", "emit_b@low"),
        "sensor": ("secondary", "emit_a@low"),
        "engineering": ("hazard", "emit_b@low"),
    }[variant]

    def p(*args):
        _plate(part, *args)

    p("trim", 0, 0, 0, 0.721, 0.672, 0.082, 0.076)
    p("metal", 0, 0, 0.059, 0.658, 0.613, 0.113, 0.059)
    p("secondary", 0, -0.099, 0.086, 0.558, 0.386, 0.741, 0.096)
    for side in (-1, 1):
        x = side * 0.273
        p("primary", x, -0.012, 0.09, 0.124, 0.456, 0.629, 0.039)
        p("trim", x, 0.213, 0.144, 0.088, 0.049, 0.544, 0.014)
        p(lamp, x, 0.239, 0.228, 0.034, 0.017, 0.417)
        for i in range(5):
            p("metal", side * 0.334, -0.147 + i * 0.069, 0.234, 0.027, 0.037, 0.483)
    part.panel("dark", -0.196, 0.145, 0.392, 0.368, 0.083, 0.123, 0.04)
    for i in range(4):
        part.panel("trim", -0.155, 0.199 + i * 0.077, 0.31, 0.041, 0.113, 0.137, 0)
    part.panel("trim", -0.227, 0.236, 0.454, 0.272, -0.271, -0.306, 0.05)
    part.panel(lamp, -0.122, 0.391, 0.244, 0.026, -0.3, -0.319, 0)
    p("trim", 0, 0, 0.58, 0.726, 0.617, 0.694, 0.071)
    p(paint, 0, 0, 0.667, 0.748, 0.732, 0.762, 0.059)
    p("secondary", 0, -0.004, 0.751, 0.729, 0.711, 0.787, 0.046)
    p("dark", 0, 0.162, 0.771, 0.629, 0.301, 0.807, 0.029)
    # Key bank and lever pair surround a recessed touch pad.
    p("scr_blue@low", -0.079, 0.163, 0.799, 0.237, 0.201, 0.82, 0.019)
    for i in range(3):
        p(
            "trace." + str(i),
            -0.088,
            0.105 + i * 0.057,
            0.812,
            0.159 - i * 0.027,
            0.022,
            0.827,
        )
        p(
            "metal" if i == 1 else lamp,
            0.139,
            0.101 + i * 0.061,
            0.803,
            0.093,
            0.034,
            0.824,
        )
    for x in (-0.254, 0.25):
        p("trim", x, 0.145, 0.804, 0.059, 0.182, 0.822)
        p("metal", x, 0.147, 0.814, 0.033, 0.042, 0.884)
        p(paint, x, 0.147, 0.858, 0.074, 0.073, 0.901, 0.018)
    screens = {
        "command": [
            (-0.104, 0.479, 0.425, False, True),
            (0.248, 0.191, 0.38, True, False),
        ],
        "sensor": [(0, 0.688, 0.451, False, True)],
        "engineering": [
            (-0.174, 0.337, 0.351, False, False),
            (0.174, 0.337, 0.351, True, False),
        ],
        "fire-control": [
            (-0.264, 0.184, 0.294, True, False),
            (0, 0.332, 0.391, False, True),
            (0.264, 0.184, 0.294, True, False),
        ],
    }
    for x, w, h, portrait, radar in screens[variant]:
        angle = 0.36 if abs(x) > 0.22 else (0.159 if variant == "engineering" else 0)
        s = sin(angle) * (1 if x > 0 else -1)
        c = cos(angle)
        y = -0.164 + abs(s) * 0.173
        p("metal", x, y + 0.016, 0.777, w * 0.37, 0.096, 0.947, 0.024)
        start = len(part.verts)
        _screen(part, -w / 2, 0, 0, w, h, lamp, portrait, radar)
        for j in range(start, len(part.verts)):
            u, v, t = part.verts[j]
            depth = v - 0.278 * t
            part.verts[j] = (x + c * u - s * depth, y + s * u + c * depth, 0.831 + t)
    # The mount rotation already encodes the pilot's view, while _screen's
    # display faces +Y in the authored furniture library.
    part.verts = [(-x, -y, z) for x, y, z in part.verts]


def _fan(part, x, y, z, r):
    # Axial impeller in a recessed circular bezel seen through the cage.
    center = (x, y, z)
    _sweep(
        part,
        center,
        [
            (0.78 * r, -0.054, "trim"),
            (0.928 * r, -0.054, "metal"),
            (r, 0, "primary"),
            (r, 0.098, "trim"),
            (0.78 * r, 0.098, "dark"),
        ],
        16,
        upright=True,
    )
    drum(part, "dark", (x, y - 0.014, z), 0.025, 0.84 * r, 1, 16)
    first_slot = len(part.slots)
    for i in range(8):
        a = tau * i / 8
        b = len(part.verts)
        part.panel(
            "primary" if i % 2 else "metal",
            0.08 * r,
            -0.132 * r,
            0.606 * r,
            0.264 * r,
            y + 0.013,
            y + 0.034,
            0,
        )
        for j in range(b, len(part.verts)):
            u, v, t = part.verts[j]
            k = t + u * 0.267
            part.verts[j] = (
                x + cos(a) * u - sin(a) * k,
                v + 0.235 * t,
                z + sin(a) * u + cos(a) * k,
            )
    part.joint(first_slot, f"blower{first_slot}")
    drum(part, "secondary", center, 0.135, 0.28 * r, 1, 8)
    drum(part, "emit_a@low", (x, y + 0.071, z), 0.017, 0.162 * r, 1, 8)
    for i in (-1, 1):
        for j in (-1, 1):
            _plate(
                part,
                "metal",
                x + i * r * 0.928,
                y - 0.061,
                z + j * r * 0.928 - 0.026,
                0.052,
                0.045,
                z + j * r * 0.928 + 0.026,
                0.009,
            )


def _chassis(part, w, d, h):
    # Raised mounting feet, a break in the sill and a removable rear panel.
    _plate(part, "dark", 0, 0, 0, w - 0.061, d - 0.031, 0.115, 0.048)
    _plate(part, "trim", 0, 0, 0.083, w, d, 0.187, 0.061)
    _plate(part, "secondary", 0, -0.028, 0.159, w - 0.113, d - 0.274, h - 0.116, 0.062)
    _plate(part, "trim", 0, -0.029, h - 0.168, w, d - 0.061, h - 0.062, 0.061)
    _plate(
        part, "primary", 0, -0.049, h - 0.087, w - 0.056, d - 0.113, h - 0.016, 0.049
    )
    part.panel(
        "trim",
        -w * 0.406,
        0.23,
        w * 0.812,
        h - 0.486,
        -d / 2 + 0.118,
        -d / 2 + 0.097,
        0.038,
    )
    for side in (-1, 1):
        x = side * (w / 2 - 0.072)
        _plate(part, "primary", x, -0.035, 0.159, 0.141, d - 0.131, h - 0.132, 0.039)
        _plate(
            part, "secondary", x, d / 2 - 0.106, 0.254, 0.081, 0.036, h - 0.286, 0.011
        )
        _plate(part, "emit_a@low", x, d / 2 - 0.085, h - 0.449, 0.037, 0.017, h - 0.301)
        for i in range(4):
            _plate(
                part,
                "trim",
                side * (w / 2 - 0.008),
                -0.159 + 0.077 * i,
                0.308,
                0.027,
                0.045,
                0.557,
            )
    _plate(part, "dark", 0, 0, h - 0.03, w * 0.513, 0.348, h - 0.009, 0.04)
    for i in range(5):
        _plate(part, "metal", 0, -0.118 + i * 0.059, h - 0.016, w * 0.421, 0.027, h)


def _filter(part, size):
    tall = size == "MD"
    h = 1.792 if tall else 1.192
    _chassis(part, 0.728, 0.738, h)
    for i in range(2 if tall else 1):
        z = h - 0.465 - i * 0.599
        part.panel("secondary", -0.277, z - 0.286, 0.554, 0.572, 0.145, 0.259, 0.045)
        _fan(part, 0, 0.291, z, 0.236)
        # Exhaust grille on the opposite side of the same through-duct.
        drum(part, "secondary", (0, -0.296, z), 0.064, 0.226, 1, 12)
        _sweep(
            part,
            (0, -0.339, z),
            [
                (0.177, -0.024, "metal"),
                (0.226, -0.024, "primary"),
                (0.226, 0.024, "trim"),
                (0.177, 0.024, "dark"),
            ],
            12,
            upright=True,
        )
        for k in range(-2, 3):
            w = 0.189 - 0.017 * k * k
            part.panel(
                "metal", -w, z + 0.061 * k - 0.016, w * 2, 0.032, -0.312, -0.351, 0
            )
    part.panel("accent", -0.179, 0.268, 0.358, 0.133, -0.266, -0.309, 0.022)
    part.panel("emit_b@low", -0.104, 0.319, 0.208, 0.029, -0.299, -0.317, 0)
    part.panel("accent", -0.257, 0.181, 0.514, 0.227, 0.129, 0.251, 0.037)
    part.panel("dark", -0.199, 0.222, 0.398, 0.157, 0.246, 0.281, 0.023)
    for i in range(4):
        part.panel(
            "metal" if i > 0 else "emit_b",
            i * 0.086 - 0.149,
            0.244,
            0.047,
            0.113,
            0.274,
            0.292,
            0,
        )


def _computer(part, size):
    n = {"SM": 3, "MD": 7, "LG": 8}[size]
    h = {"SM": 1.192, "MD": 1.891, "LG": 2.091}[size]
    _chassis(part, 1.733 if size == "LG" else 0.728, 0.738, h)
    for x in ((-0.432, 0.432) if size == "LG" else (0,)):
        w = 0.493 if size != "LG" else 0.567
        part.panel("dark", x - w / 2, 0.184, w, h - 0.346, 0.129, 0.252, 0.032)
        for i in range(n):
            z = 0.208 + i * 0.17
            part.panel(
                "trim", x - w / 2 + 0.016, z, w - 0.032, 0.146, 0.241, 0.277, 0.022
            )
            part.panel(
                "metal",
                x - w / 2 + 0.043,
                z + 0.042,
                w * 0.407,
                0.069,
                0.27,
                0.299,
                0.012,
            )
            for j in range(3):
                part.panel(
                    "trace." + str((i + j) % 4) if j < 2 else "emit_b@low",
                    x + 0.039 + 0.041 * j,
                    z + 0.051,
                    0.021,
                    0.045,
                    0.267,
                    0.288,
                    0,
                )
        _screen(part, x - w / 2, 0.223, h - 0.444, w, 0.27, portrait=size == "SM")
        part.panel(
            "secondary", x - w * 0.48, 0.291, w * 0.96, h - 0.62, -0.26, -0.308, 0.051
        )
        for i in range(n):
            z = 0.334 + i * 0.172
            part.panel(
                "metal", x - w * 0.365, z, w * 0.73, 0.114, -0.293, -0.339, 0.019
            )
            part.panel(
                "dark", x - w * 0.23, z + 0.029, w * 0.45, 0.054, -0.325, -0.345, 0
            )
            part.panel(
                "trace." + str(i % 4),
                x - w * 0.141,
                z + 0.046,
                w * 0.282,
                0.022,
                -0.34,
                -0.352,
                0,
            )
        part.panel(
            "blue", x - w * 0.305, h - 0.303, w * 0.61, 0.092, -0.252, -0.319, 0.023
        )
    if size == "LG":
        _plate(part, "metal", 0, 0.194, 0.174, 0.228, 0.181, h - 0.159, 0.041)
        _plate(part, "secondary", 0, 0.276, 0.287, 0.164, 0.066, h - 0.307, 0.021)
        for i in range(8):
            _plate(
                part,
                "trace." + str(i % 4),
                0,
                0.32,
                0.371 + i * 0.179,
                0.073,
                0.039,
                0.508 + i * 0.179,
            )


def _oxygen(part, size):
    pair = size == "MD"
    w = 1.714 if pair else 0.738
    z = 1.314 if pair else 1.115
    _plate(part, "dark", 0, 0, 0, w, 0.741, 0.12, 0.092)
    _plate(part, "trim", 0, 0, 0.083, w - 0.011, 0.703, 0.178, 0.061)
    for side in (-1, 1):
        _plate(
            part,
            "secondary",
            side * (w / 2 - 0.124),
            -0.286,
            0.146,
            0.106,
            0.125,
            z + 0.23,
            0.021,
        )
    _plate(part, "metal", 0, -0.294, z + 0.197, w - 0.133, 0.129, z + 0.287, 0.037)
    for x in ((-0.437, 0.437) if pair else (0,)):
        drum(part, "secondary", (x, 0, 0.204), 0.104, 0.342)
        for h in (0.322, z - 0.114):
            _plate(part, "trim", x, -0.327, h - 0.044, 0.616, 0.071, h + 0.044, 0.019)
            part.panel(
                "blue", x - 0.111, h - 0.063, 0.222, 0.126, -0.344, -0.373, 0.023
            )
        part.panel("blue", x - 0.127, 0.519, 0.254, 0.265, -0.241, -0.294, 0.064)
        part.panel("primary", x - 0.079, 0.588, 0.158, 0.134, -0.291, -0.311, 0.04)
        part.panel("blue", x - 0.044, 0.623, 0.088, 0.064, -0.309, -0.32, 0.016)
        drum(part, "primary", (x, 0, (z + 0.24) / 2), z - 0.24, 0.296)
        drum(part, "blue", (x, 0, z + 0.071), 0.163, 0.298, end=0.177)
        drum(part, "metal", (x, 0, z + 0.162), 0.076, 0.163)
        drum(part, "trim", (x, 0, z + 0.25), 0.131, 0.098)
        drum(part, "metal", (x, -0.139, z + 0.245), 0.314, 0.043, 1, 8)
        drum(part, "accent", (x, 0, z + 0.332), 0.059, 0.133)
        drum(part, "metal", (x, 0, z + 0.361), 0.042, 0.049)
        for h in (0.322, z - 0.114):
            drum(part, "trim", (x, 0, h), 0.124, 0.319)
            drum(part, "metal", (x, 0, h), 0.043, 0.329)
            part.panel(
                "secondary", x - 0.087, h - 0.078, 0.174, 0.156, 0.303, 0.342, 0.031
            )
            part.panel(
                "primary", x - 0.049, h - 0.049, 0.098, 0.098, 0.335, 0.356, 0.018
            )
            for side in (-1, 1):
                _plate(
                    part,
                    "trim",
                    x + side * 0.271,
                    -0.169,
                    h - 0.057,
                    0.108,
                    0.341,
                    h + 0.057,
                    0.026,
                )
        part.panel("blue", x - 0.112, 0.421, 0.224, z - 0.637, 0.253, 0.306, 0.048)
        part.panel("dark", x - 0.068, 0.453, 0.136, z - 0.716, 0.294, 0.325, 0.025)
        for i in range(5):
            h = (z - 0.776) / 5
            part.panel(
                "metal" if i > 3 else "scr_blue@mid",
                x - 0.042,
                0.487 + i * h,
                0.084,
                h * 0.652,
                0.319,
                0.338,
                0,
            )
    if pair:
        _plate(part, "trim", 0, 0, 0.124, 0.169, 0.582, z + 0.018, 0.041)
        _plate(part, "metal", 0, 0.287, 0.295, 0.117, 0.062, z - 0.203, 0.014)
        for h in (0.3, 0.793, 1.091):
            _plate(part, "blue", 0, 0.304, h, 0.129, 0.067, h + 0.062, 0.017)


def _life(part, size):
    large = size == "LG"
    dual = size != "SM"
    h = {"SM": 1.792, "MD": 1.991, "LG": 2.181}[size]
    if large:
        # External exchanger body routes to a second, recessed intake bank.
        _plate(part, "dark", 0, 0, 0, 1.737, 1.737, 0.138, 0.129)
        _plate(part, "secondary", 0, -0.314, 0.114, 1.597, 0.968, h - 0.25, 0.083)
        for side in (-1, 1):
            x = side * 0.394
            _plate(part, "primary", x, -0.421, 0.157, 0.726, 0.843, h - 0.131, 0.102)
            _plate(part, "trim", x, -0.421, h - 0.198, 0.651, 0.711, h - 0.079, 0.087)
            _plate(part, "dark", x, -0.421, h - 0.089, 0.536, 0.576, h - 0.061, 0.082)
            for i in range(6):
                _plate(
                    part,
                    f"metal~louver{i + 6 * int(side > 0)}",
                    x,
                    -0.624 + i * 0.082,
                    h - 0.074,
                    0.411,
                    0.044,
                    h - 0.042,
                )
            for j in (0.413, 1.449):
                _plate(
                    part,
                    "accent",
                    side * 0.741,
                    -0.352,
                    j,
                    0.114,
                    0.826,
                    j + 0.184,
                    0.031,
                )
                _plate(
                    part,
                    "metal",
                    side * 0.805,
                    -0.346,
                    j + 0.047,
                    0.048,
                    0.584,
                    j + 0.125,
                )
            drum(part, "secondary", (x, -0.811, 1.079), 0.083, 0.306, 1)
            for i in range(-2, 3):
                w = 0.243 - 0.017 * i * i
                part.panel(
                    "metal", x - w, 1.054 + i * 0.081, w * 2, 0.046, -0.848, -0.866, 0
                )
            for z in (0.489, 1.648):
                part.panel("leaf", x - 0.192, z, 0.384, 0.16, -0.821, -0.857, 0.024)
                part.panel(
                    "emit_g@mid", x - 0.12, z + 0.054, 0.24, 0.052, -0.845, -0.869, 0
                )
    first = len(part.verts)
    _chassis(part, 1.733 if dual else 0.728, 0.738, h)
    x = -0.397 if dual else 0
    count = 2 if dual else 1
    for i in range(count):
        u = x + (i - 0.5 * (count - 1)) * 0.303
        drum(part, "secondary", (u, 0.162, 0.712), 0.94, 0.151)
        drum(part, "metal", (u, 0.162, 1.156), 0.138, 0.144, end=0.066)
        drum(part, "metal", (u, 0.162, 1.317), 0.237, 0.062, 2, 8)
        for z in (0.303, 1.009):
            drum(part, "primary", (u, 0.162, z), 0.134, 0.154)
        part.panel("leaf", u - 0.091, 0.399, 0.182, 0.526, 0.232, 0.319, 0.033)
        part.panel("emit_g@mid", u - 0.028, 0.45, 0.056, 0.426, 0.311, 0.334, 0)
    part.panel("trim", x - 0.235, 1.21, 0.47, h - 1.378, 0.135, 0.236, 0.04)
    _screen(
        part, x - 0.213, 0.201, 1.245, 0.426, h - 1.466, "emit_g@mid", portrait=True
    )
    if dual:
        x = 0.377
        part.panel("trim", x - 0.294, 0.179, 0.588, h - 0.344, 0.135, 0.251, 0.063)
        _fan(part, x, 0.287, h - 0.505, 0.248)
        part.panel("dark", x - 0.219, 0.24, 0.438, h - 1.131, 0.244, 0.299, 0.05)
        for i in range(7):
            z = 0.292 + i * (h - 1.195) / 7
            part.panel("metal", x - 0.178, z, 0.356, 0.046, 0.277, 0.33, 0)
        for side in (-1, 1):
            u = side * 0.042 - 0.019
            _plate(part, "metal", u, 0.192, 0.198, 0.064, 0.127, h - 0.121, 0.023)
            for z in (0.307, 0.898, 1.507):
                _plate(part, "trim", u, 0.213, z, 0.072, 0.144, z + 0.097)
    if not large:
        # Accessible service returns keep the green canisters recognisable
        # even with the main display facing the opposite aisle.
        for u in ((-0.432, 0.432) if dual else (0,)):
            for side in (-1, 1):
                x = u + side * 0.136
                _plate(part, "leaf", x, -0.303, 0.361, 0.143, 0.109, h - 0.371, 0.036)
                _plate(part, "emit_g@mid", x, -0.355, 0.536, 0.039, 0.024, h - 0.545)
            for z in (0.287, h - 0.459):
                part.panel("metal", u - 0.207, z, 0.414, 0.133, -0.245, -0.363, 0.029)
    if large:
        for i in range(first, len(part.verts)):
            x, y, z = part.verts[i]
            part.verts[i] = (x, y + 0.497, z)


def _gravity(part, size):
    large = size == "LG"
    radius = 0.875 if large else 0.661
    centre = 1.083 if large else 0.868
    edge = 2.701 if large else 1.734
    _plate(part, "dark", 0, 0, 0, edge, edge, 0.116, edge * 0.191)
    _plate(part, "trim", 0, 0, 0.087, edge - 0.051, edge - 0.046, 0.191, edge * 0.205)
    drum(part, "secondary", (0, 0, 0.198), 0.069, edge * 0.396, 2, 16)
    drum(part, "blue", (0, 0, 0.235), 0.046, edge * 0.269, 2, 16)
    for i in range(8):
        a = tau * i / 8
        r = edge * 0.335
        _sweep(
            part,
            (0, 0, 0),
            [
                (r - 0.049, 0.22, "blue"),
                (r + 0.048, 0.22, "metal"),
                (r + 0.048, 0.252, "emit_a"),
                (r - 0.049, 0.252, "trim"),
            ],
            2,
            angle=a - 0.334,
            span=0.668,
        )
    for side in (-1, 1):
        x = side * edge * 0.369
        _plate(part, "secondary", x, 0, 0.162, 0.341, 0.503, centre + 0.094, 0.061)
        _plate(part, "primary", x, 0, 0.291, 0.296, 0.539, centre - 0.084, 0.055)
        _plate(part, "trim", x, 0.273, 0.336, 0.207, 0.059, centre - 0.155, 0.029)
        _plate(part, "emit_a@low", x, 0.302, 0.433, 0.071, 0.027, centre - 0.23)
        drum(part, "metal", (x, 0, centre), 0.384, 0.208, 0)
        drum(part, "accent", (x + side * 0.174, 0, centre), 0.061, 0.161, 0)
        drum(part, "emit_b", (x + side * 0.199, 0, centre), 0.063, 0.077, 0, 8)
    # Intersecting field loops rotate about a shared axle. Negative space
    # between them is visible from the deck and the catalogue camera.
    for n in range(3 if large else 2):
        first_slot = len(part.slots)
        r = radius - n * 0.184
        start = len(part.verts)
        _sweep(
            part,
            (0, 0, centre),
            [
                (r - 0.125, -0.053, "metal"),
                (r, -0.053, "trim"),
                (r, 0.053, "metal"),
                (r - 0.125, 0.053, "emit_a"),
            ],
            16,
        )
        for i in range(8):
            a = i * tau / 8
            _sweep(
                part,
                (0, 0, centre),
                [
                    (r - 0.092, -0.076, "trim"),
                    (r + 0.019, -0.076, "primary" if i % 2 else "accent"),
                    (r + 0.019, 0.076, "trim"),
                    (r - 0.092, 0.076, "secondary"),
                ],
                2,
                angle=a - 0.21,
                span=0.42,
            )
        part.joint(first_slot, f"gyro{n}")
        a = (1.331, -0.845, 0.25)[n]
        for i in range(start, len(part.verts)):
            x, y, z = part.verts[i]
            part.verts[i] = (
                x,
                y * cos(a) - (z - centre) * sin(a),
                centre + y * sin(a) + (z - centre) * cos(a),
            )
    drum(part, "trim", (0, 0, centre), radius * 2, 0.061, 0, 8)
    for side in (-1, 1):
        drum(
            part,
            "blue",
            (0, 0, centre + side * 0.067),
            0.135,
            0.204 if side == 1 else 0.101,
            2,
            8,
            0.101 if side == 1 else 0.204,
        )
    drum(part, "emit_a@high", (0, 0, centre), 0.075, 0.209, 2, 8)
    for end in (-1, 1):
        y = end * (edge / 2 - 0.178)
        _plate(part, "secondary", 0, y, 0.154, 0.828, 0.274, 0.371, 0.058)
        _plate(part, "primary", 0, y, 0.351, 0.8, 0.252, 0.405, 0.041)
        _plate(part, "dark", 0, y, 0.39, 0.687, 0.191, 0.422, 0.027)
        for i in range(8):
            _plate(
                part,
                "trace." + str(i % 4),
                i * 0.078 - 0.273,
                y,
                0.413,
                0.039,
                0.037 + 0.031 * (i % 4),
                0.433,
            )


def equipment(Block, spec):
    part = Block("module." + spec["id"])
    kind = spec["kind"]
    if kind == "crew-bunk":
        _berth(part)
    elif kind == "hydroponics":
        _grow(part)
    elif kind == "console":
        _console(part, spec["variant"])
    else:
        {
            "oxygen-tank": _oxygen,
            "computer-core": _computer,
            "air-filter": _filter,
            "life-support": _life,
            "gravity-unit": _gravity,
        }[kind](part, spec["sizeClass"])
    return part
