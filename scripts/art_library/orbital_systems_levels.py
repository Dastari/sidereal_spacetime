"""Ship service equipment, collector wings, tractor heads and protective tiles.

Export with technology_parts.py -- systems, then technology_pack.py systems.
All coordinates are metres in the socket frame. The projector uses a one-cell
frame until the last step, like the original bearing.
"""

from math import cos, sin, tau

from orbital_lift import _sweep
from orbital_power import _Plant
from orbital_sensors import _Mount

KINDS = (
    "armor-plate",
    "solar-array",
    "computer-core",
    "tractor-projector",
    "aux-generator",
)


def armour(part, spec, tier, far=False):
    """Strike faces spread an impact into one continuous, flat-backed tile.

    Cut the seams into the actual prisms. No decals, joints or separate mounts.
    Each charge in the reactive plate has a replaceable red cover.
    """
    depth = -spec["mount"]["envelopeM"][0][1]
    n = ("light", "medium", "heavy", "reactive").index(spec["variant"]) + 1

    def shell(slot, path, back, front, bevel=0):
        # Counter-clockwise on XZ points towards the outside of the hull (-Y).
        x0, z0 = (sum(c) / len(path) for c in zip(*path))
        layers = [(back, 1)]
        if bevel and not far:
            layers.append((front - 0.09, 1))
        layers.append((front, 1 if far else 1 - bevel))
        for i, (y, scale) in enumerate(layers):
            start = len(part.verts)
            for x, z in path:
                part.verts.append(
                    (x0 + scale * (x - x0), -y * depth, z0 + scale * (z - z0))
                )
            ring = list(range(start, len(part.verts)))
            if i == 0:
                part.faces.append(ring[::-1])
            else:
                for j, b in enumerate(ring):
                    a = ring[j - 1]
                    part.faces.append([a - len(path), b - len(path), b, a])
        part.faces.append(ring)
        part.slots.extend([slot] * (len(part.faces) - len(part.slots)))

    def clamp(x, z, vertical=False):
        # The opposed jaws seat on the chamfer, never in the gap. Give
        # heavier grades a machined lip. Distant jaws keep their footprint.
        w, h = (0.046, 0.116) if vertical else (0.46 / (n + 1), 0.046)
        a, b = x - w / 2, x + w / 2
        lo, hi = z - h / 2, z + h / 2
        if n == 1 or far:
            path = [(a, lo), (b, lo), (b, hi), (a, hi)]
        else:
            path = [
                (a, lo + 0.015),
                (a + 0.015, lo),
                (b, lo),
                (b, hi - 0.015),
                (b - 0.015, hi),
                (a, hi),
            ]
        shell("metal", path, 0.82, 0.985, 0.105 if n == 4 else 0)

    def key(x, z, w, h):
        part.panel(
            "accent" if n == 4 else "metal",
            x - w / 2,
            z - h / 2,
            w,
            h,
            -0.84 * depth,
            -depth,
            0.022 if n == 4 and not far else 0,
            0,
        )

    part.panel(
        "trim",
        -0.497,
        -0.497,
        0.994,
        0.994,
        0,
        -0.51 * depth,
        0.075,
        0 if far else 0.012,
    )
    part.panel("emit_b", -0.0695, -0.478, 0.139, 0.026, -0.50 * depth, -0.94 * depth, 0)
    if tier == 2:
        # Sloped scarf joints. Stagger the shear keys across the seams.
        for i in range(n + 1):
            a = -0.452 + i * 0.904 / (n + 1)
            b = a + 0.904 / (n + 1) - 0.014
            shell(
                "primary" if i % 2 == 0 else "secondary",
                [(a, -0.443), (b - 0.067, -0.443), (b, 0.443), (a + 0.067, 0.443)],
                0.48,
                0.91,
                0.055,
            )
            for side in (-1, 1):
                clamp((a + b) / 2 + side * 0.028, side * 0.361)
            first = len(part.verts)
            key((a + b) / 2, 0, 0.078 if n == 4 else 0.092, 0.51 if n == 4 else 0.18)
            # Shear even the side walls of the long charge with its seat.
            for j in range(first, len(part.verts)):
                x, y, z = part.verts[j]
                part.verts[j] = (x + z * 0.067 / 0.886, y, z)
    elif tier == 3:
        # Interlocking courses with a ridge along the impact axis.
        for i in range(n + 1):
            a = -0.44 + 0.78 * i / (n + 1)
            b = a + 0.78 / (n + 1) - 0.018
            shell(
                "secondary" if i % 2 else "primary",
                [
                    (-0.444, a),
                    (0, a + 0.113),
                    (0.444, a),
                    (0.444, b),
                    (0, b + 0.113),
                    (-0.444, b),
                ],
                0.49,
                0.92,
                0.06,
            )
            for side in (-1, 1):
                clamp(side * 0.364, (a + b) / 2 + 0.022, True)
            if n > 1 or i == 0:
                key(0, (a + b) / 2 + 0.09, 0.36 if n == 4 else 0.102, 0.057)
    else:
        # Four shoulders bed a central ceramic insert. The last revision
        # opens the centre into a cartridge retained by four diagonal dogs.
        for i in range(4):
            a = i * tau / 4
            path = (
                [
                    (0.418, 0.43),
                    (0.398, 0.45),
                    (-0.398, 0.45),
                    (-0.418, 0.43),
                    (0, 0.241),
                ]
                if tier == 4
                else [
                    (0.45, 0.066),
                    (0.45, 0.377),
                    (0.377, 0.45),
                    (0.066, 0.45),
                    (0.066, 0.27),
                    (0.27, 0.066),
                ]
            )
            shell(
                "primary" if tier == 4 or i % 2 else "secondary",
                [(x * cos(a) - z * sin(a), x * sin(a) + z * cos(a)) for x, z in path],
                0.48,
                0.89,
                0.08 if n > 1 else 0,
            )
        if tier == 4:
            # Bed the overlapping centre under the shoulders.
            shell(
                "secondary",
                [(0, -0.421), (0.421, 0), (0, 0.421), (-0.421, 0)],
                0.47,
                0.78,
                0.09,
            )
        else:
            shell(
                "primary",
                [
                    (-0.055, -0.44),
                    (0.055, -0.44),
                    (0.413, 0),
                    (0.055, 0.44),
                    (-0.055, 0.44),
                    (-0.413, 0),
                ],
                0.46,
                0.80,
                0.10,
            )
        for i in range(n):
            z = (i - (n - 1) / 2) * 0.118
            w = (0.34 if tier == 4 else 0.235) - abs(z) * 0.68
            part.panel(
                "accent" if n == 4 else "metal",
                -w / 2,
                z - 0.045,
                w,
                0.09,
                -0.74 * depth,
                -depth,
                0.024 if n > 1 and not far else 0,
            )
        if n >= 3:
            for side in (-1, 1):
                for other in (-1, 1):
                    clamp(side * 0.318, other * 0.395)
    if n == 1:
        part.slots = ["trim" if name == "secondary" else name for name in part.slots]
    return part


def leaf(part, x, y, z, width, pitch, glass, bars):
    """One closed collector. Glass, conductors and the chamfered lip
    share edges, so the rim cannot cut the cells at a grazing angle."""
    left, right = x - width / 2, x + width / 2
    low, high = y - pitch * 0.46, y + pitch * 0.46
    part.panel(
        "primary", left, low, width, high - low, z - 0.014, z + 0.009, 0, top=True
    )
    # Replace the top cap with a flush, divided face and its four bevels.
    a, b, c, d = part.faces.pop()
    part.slots.pop()
    cuts = [left + 0.014]
    for j in range(1, bars + 1):
        u = left + width * j / (bars + 1)
        cuts.extend((u - 0.005, u + 0.005))
    cuts.append(right - 0.014)
    lower, upper = [], []
    for u in cuts:
        lower.append(len(part.verts))
        upper.append(len(part.verts) + 1)
        part.verts.extend(
            [(u, y - pitch * 0.405, z + 0.019), (u, y + pitch * 0.405, z + 0.019)]
        )
    part.faces.extend(
        [
            [a, b, *reversed(lower)],
            [b, c, upper[-1], lower[-1]],
            [c, d, *upper],
            [d, a, lower[0], upper[0]],
        ]
    )
    part.slots.extend(["primary"] * 4)
    for j in range(len(cuts) - 1):
        part.faces.append([lower[j], lower[j + 1], upper[j + 1], upper[j]])
        part.slots.append("metal" if j % 2 else glass)


def array(part, spec, tier, far=False):
    """Photovoltaic leaves turn around their collector rails. Split banks,
    then shorten the bus by feeding opposed leaves into a common hub."""
    size = spec["mount"]["cells"][0]
    plant = _Plant(part, spec["mount"], size)
    p, h = plant.slab, plant.h
    plant.bed("primary")
    hub = tier >= 4
    z = h - 0.132
    rows = (4, 5, 5, 6)[tier - 2] * size
    pitch = (size - 0.075) / rows
    p("secondary", 0, 0, 0.127, 0.143, size - 0.096, z + 0.003, 0.032)
    p("metal~powerFin1", 0, 0, z, 0.071, size - 0.126, z + 0.031)
    if hub:
        plant.sleeve("primary", 0, 0, z - 0.04, 0.158, z + 0.064, 0.048, 8)
        plant.sleeve("orange~powerCover", 0, 0, z + 0.052, 0.108, z + 0.093, 0.039, 8)
    for side in (-1, 1):
        x = side * (size / 2 - 0.056)
        # A low rail clears the moving leaves even at full travel.
        p("trim", x, 0, 0.15, 0.053, size - 0.158, z - 0.115)
        p(
            "yellow",
            0,
            side * (size / 2 - 0.081),
            z - 0.057,
            0.143,
            0.081,
            z + 0.053,
            0.019,
        )
        for i in range(rows):
            y = (i - (rows - 1) / 2) * pitch
            inner = 0.082
            outer = size / 2 - 0.028
            if tier == 3:
                inner += 0.073 if i % 2 else 0
                outer -= 0.077 if i % 2 == 0 else 0
            if hub:
                inner += max(0, 0.114 - abs(y) * 0.72)
                outer -= abs(y) * 0.32 if tier == 4 else max(0, 0.15 - abs(y) * 0.43)
            w, cx = outer - inner, side * (outer + inner) / 2
            p("metal", side * size / 4, y, z - 0.023, size / 2 - 0.04, 0.034, z - 0.003)
            if i % 3 == 1:
                p("metal", x, y, z - 0.125, 0.038, 0.03, z - 0.013)
            start = len(part.slots)
            leaf(
                part,
                cx,
                y,
                z,
                w,
                pitch,
                "blue" if i % 3 != 1 else "x_bridge_navyblue",
                0 if far else size + int(tier == 5),
            )
            part.joint(start, "powerLeaf" + str(i + (12 if side < 0 and hub else 0)))
    if not hub:
        p("orange~powerCover", 0, 0, z + 0.022, 0.096, 0.184, z + 0.061, 0.023)
    return part


def projector(part, spec, tier):
    """A fixed feed drives a rotating collimator on the original yoke."""
    size = spec["mount"]["cells"][0]
    mount = _Mount(part, size)
    mount.base()
    z = 0.84
    mount.gimbal(z, 0.311, -0.148)
    face = mount.face

    def hoop(y, inner, outer, depth, slot, steps=16, **arc):
        _sweep(
            part,
            (0, y, z),
            [
                (inner, -depth / 2, slot),
                (outer, -depth / 2, slot),
                (outer, depth / 2, slot),
                (inner, depth / 2, slot),
            ],
            steps,
            upright=True,
            **arc
        )

    face("secondary", 0, z, -0.39, 0.493, 0.487, 0.044, 0.144)
    face("primary~powerCover", 0, z, -0.36, 0.424, 0.436, -0.43, 0.131)
    hoop(-0.433, 0.085, 0.162, 0.047, "metal~powerFin1", 12)
    face("blue", 0, z, -0.39, 0.15, 0.15, -0.445, 0.04)
    face("blue", 0, z, 0.023, 0.37, 0.37, 0.142, 0.108)
    face("emit_a~powerEdge0", 0, z, 0.132, 0.255, 0.255, 0.16, 0.082)

    # Symmetric joint extents keep the spindle on the beam axis.
    start = len(part.slots)
    count = (4, 6, 3, 5)[tier - 2]
    hoop(0.077, 0.166, 0.328, 0.087, "trim")
    if tier == 2:
        hoop(0.206, 0.259, 0.359, 0.052, "metal")
    elif tier == 3:
        hoop(0.378, 0.208, 0.362, 0.081, "primary")
        hoop(0.417, 0.218, 0.262, 0.026, "accent")
    else:
        hoop(0.126, 0.264, 0.405, 0.071, "primary")
        hoop(0.159, 0.278, 0.342, 0.023, "accent")
    for i in range(count):
        before = len(part.verts)
        reach = (0.443, 0.381, 0.407, 0.332)[tier - 2]
        face(
            "primary" if tier < 4 else "secondary",
            0,
            z + 0.275,
            0.052,
            0.19 if tier == 2 else 0.122,
            0.141,
            reach,
            0.035,
        )
        face("metal", 0, z + 0.201, 0.082, 0.064, 0.028, reach - 0.018)
        if tier <= 3:
            face(
                "accent",
                0,
                z + 0.283,
                reach - 0.122,
                0.142,
                0.151,
                reach + 0.016,
                0.032,
            )
            face("metal", 0, z + 0.283, reach + 0.009, 0.08, 0.078, reach + 0.03)
        else:
            # Split pole shoes on the fourth head, a tapered focus cage on the fifth.
            span = tau / count * 0.77
            hoop(
                reach,
                0.206 if tier == 4 else 0.228,
                0.38,
                0.104,
                "primary",
                5,
                angle=tau / 4 - span / 2,
                span=span,
            )
            hoop(
                reach + 0.051,
                0.265,
                0.333,
                0.039,
                "accent",
                4,
                angle=tau / 4 - span * 0.4,
                span=span * 0.8,
            )
        mount.turn(before, i * tau / count, 1, (0, 0, z))
    if tier == 5:
        hoop(0.392, 0.147, 0.235, 0.082, "metal")
        hoop(0.438, 0.142, 0.186, 0.048, "blue")
    for i in range(size - 1):
        hoop(0.214 + 0.081 * i, 0.331, 0.383, 0.043, "metal" if i else "accent")
    part.joint(start, "projector")
    part.verts = [(x * size, y * size, h * size) for x, y, h in part.verts]
    return part


def display(mount, x, z, width, height, y):
    # One graphic made of four activity phases, no meter or invented reading.
    f = mount.face
    f("trim", x, z, y, width, height, y - 0.052, 0.034)
    f(
        "x_bridge_navyblue",
        x,
        z,
        y - 0.041,
        width - 0.036,
        height - 0.034,
        y - 0.066,
        0.013,
    )
    for i in range(4):
        f(
            "emit_a~powerTrace" + str(i),
            x + width * (i - 1.5) * 0.19,
            z,
            y - 0.064,
            width * 0.13,
            height * 0.45,
            y - 0.072,
        )
    f(
        "emit_a~powerEdge0",
        x,
        z - height * 0.329,
        y - 0.063,
        width * 0.7,
        0.009,
        y - 0.071,
    )


def computer(part, spec, tier):
    """Data enters through the backplane and passes through removable
    blades. Move cooling from the side rails to the processor stack."""
    size = spec["sizeClass"]
    wide = size == "LG"
    h = spec["mount"]["envelopeM"][1][2] - 0.028 * (tier - 1)
    w = 1.73 if wide else 0.732
    m = _Mount(part, 1)
    p, f = m.plate, m.face
    p("trim", 0, 0, 0, w, 0.734, 0.113, 0.059)
    p("primary", 0, 0, 0.086, w - 0.018, 0.702, 0.17, 0.043)
    for x in ((-0.428, 0.428) if wide else (0,)):
        r = 0.402 if wide else 0.342
        rows = {"SM": 4, "MD": 7, "LG": 9}[size]
        top = h - 0.314
        p("secondary", x, 0.19, 0.151, 1.72 * r, 0.216, h - 0.047, 0.061)
        p("metal~powerFin1", x, 0.279, 0.212, 1.37 * r, 0.088, h - 0.163, 0.026)
        for i in range(rows):
            f("trim", x, 0.274 + i * (h - 0.48) / rows, 0.311, 1.16 * r, 0.067, 0.347)
        p("trim", x, -0.007, 0.141, r * 1.41, 0.421, top + 0.041, 0.068)
        if tier == 2:
            # Rack with horizontal trays and a separate cold rail.
            for side in (-1, 1):
                p(
                    "primary",
                    x + side * r * 0.84,
                    0,
                    0.166,
                    r * 0.32,
                    0.60,
                    h - 0.059,
                    0.049,
                )
            for i in range(rows):
                dz = (top - 0.189) / rows
                z = 0.184 + (i + 0.5) * dz
                f("metal", x, z, -0.197, 1.34 * r, dz - 0.017, -0.296, 0.022)
                f("blue", x, z, -0.289, 0.92 * r, dz * 0.44, -0.316)
                f(
                    "emit_a~powerTrace" + str(i % 4),
                    x - 0.27 * r,
                    z,
                    -0.313,
                    r * 0.24,
                    0.022,
                    -0.323,
                )
        elif tier == 3:
            # Vertical cassettes feed a common roof manifold.
            for i in range(5 if wide else 4):
                dx = r * 1.82 / (5 if wide else 4)
                u = x - r * 0.91 + (i + 0.5) * dx
                p(
                    "primary" if i % 2 == 0 else "metal",
                    u,
                    -0.083,
                    0.178,
                    dx - 0.015,
                    0.468,
                    top,
                    0.029,
                )
                f("blue", u, top - 0.138, -0.302, dx * 0.55, 0.204, -0.339, 0.019)
                for j in range(rows - 1):
                    f(
                        "emit_a~powerTrace" + str((i + j) % 4),
                        u,
                        0.27 + j * (top - 0.47) / (rows - 1),
                        -0.31,
                        dx * 0.43,
                        0.026,
                        -0.321,
                    )
        else:
            # Stacked cold plates, then a pull-out cylindrical processor.
            n = rows + tier - 4
            for i in range(n):
                dz = (top - 0.18) / n
                z = 0.18 + i * dz
                if tier == 4:
                    p("primary", x, -0.031, z, 1.85 * r, 0.53, z + 0.56 * dz, 0.11)
                    f("metal", x, z + dz * 0.27, -0.273, r * 0.92, dz * 0.37, -0.327)
                else:
                    _sweep(
                        part,
                        (x, -0.029, z),
                        [
                            (0.165, 0, "trim"),
                            (r * 0.87, 0, "metal"),
                            (r * 0.87, dz * 0.47, "primary"),
                            (0.165, dz * 0.47, "trim"),
                        ],
                        10,
                    )
                f(
                    "emit_a~powerTrace" + str(i % 4),
                    x,
                    z + dz * 0.76,
                    -0.209,
                    r * 0.54,
                    0.027,
                    -0.26,
                )
            for side in (-1, 1):
                u = x + side * r * 0.786
                p("blue", u, -0.18, 0.151, 0.068, 0.129, top + 0.013, 0.019)
                if tier == 5:
                    p("primary", u, -0.226, 0.17, 0.112, 0.135, top * 0.79, 0.039)
                    p("orange", u, -0.228, top * 0.76, 0.101, 0.14, top * 0.84, 0.019)
        p("secondary", x, -0.013, top, r * 1.98, 0.553, h - 0.049, 0.087)
        p("primary~powerCover", x, -0.012, h - 0.077, r * 1.93, 0.57, h, 0.068)
        for i in range(tier):
            p(
                "trim",
                x + (i - (tier - 1) / 2) * 0.083,
                0,
                h - 0.017,
                0.046,
                0.321,
                h + 0.008,
            )
        display(m, x, top + 0.135, 1.43 * r, 0.226, -0.256)
    return part


def generator(part, spec, tier):
    """A shaft-driven alternator. Change the stator and heat path under
    the familiar seven-blade extraction fan, keeping its original axis."""
    plant = _Plant(part, spec["mount"], 1)
    plant.bed("orange")
    p = plant.slab
    m = _Mount(part, 1)
    h = 1.346 - 0.023 * (tier - 2)
    p("secondary", 0, 0, 0.14, 0.41, 0.41, h - 0.133, 0.093)
    if tier == 2:
        for side in (-1, 1):
            p("primary", side * 0.253, 0, 0.174, 0.15, 0.594, h - 0.152, 0.047)
            p("orange~powerCover", side * 0.251, 0, 0.623, 0.17, 0.642, 0.803, 0.039)
        for i in range(7):
            z = 0.241 + i * 0.081
            p("metal~powerFin1", 0, 0, z, 0.362, 0.667, z + 0.039)
    elif tier == 3:
        for i in range(3):
            z = 0.21 + i * 0.313
            plant.sleeve("primary", 0, 0, z, 0.322, z + 0.167, 0.187, 10)
            plant.sleeve(
                "orange~powerFin1", 0, 0, z + 0.146, 0.304, z + 0.243, 0.189, 10
            )
        for side in (-1, 1):
            p("metal~powerCover", side * 0.28, 0, 0.17, 0.133, 0.179, h - 0.123, 0.048)
    else:
        # Field poles on a common shaft, with an exposed winding between
        # the split stator cheeks. T5 has a shorter, tapered return path.
        n = 4 if tier == 4 else 6
        for i in range(n):
            b = len(part.verts)
            p(
                "primary" if i else "primary~powerCover",
                0,
                0.24,
                0.189,
                0.238 if n == 4 else 0.147,
                0.166,
                h - 0.136,
                0.037,
            )
            for j in range(3 if tier == 4 else 4):
                z = 0.293 + j * (0.227 if tier == 4 else 0.18)
                p(
                    "orange~powerFin1",
                    0,
                    0.256,
                    z,
                    0.267 if n == 4 else 0.18,
                    0.184,
                    z + 0.089,
                )
            if tier == 5:
                for k in range(b, len(part.verts)):
                    x, y, z = part.verts[k]
                    part.verts[k] = (x, y - 0.035 * sin((z - 0.18) * 3.27), z)
            m.turn(b, tau * (i + 0.5) / n)
    p("trim", 0, -0.242, 0.796, 0.442, 0.133, h - 0.096, 0.038)
    display(m, 0, 0.937, 0.36, 0.211, -0.293)
    p("primary", 0, 0, h - 0.216, 0.68, 0.684, h - 0.112, 0.07 + tier * 0.018)
    plant.impeller(0, 0, h, 0.288, "metal")
    return part


def level(Block, spec, technology, far=False):
    build = {
        "tractor-projector": projector,
        "computer-core": computer,
        "aux-generator": generator,
    }
    part = Block("module." + spec["id"])
    if spec["kind"] == "armor-plate":
        return armour(part, spec, technology, far)
    if spec["kind"] == "solar-array":
        array(part, spec, technology, far)
    else:
        build[spec["kind"]](part, spec, technology)
    # The original bed and gimbal have static indicator inserts. Attach
    # them to the same power circuit as the rest of this mount.
    circuit = (
        "emit_a~powerEdge0" if spec["kind"] == "solar-array" else "emit_a~powerEdge1"
    )
    part.slots = [
        circuit if slot in ("emit_a", "emit_b") else slot for slot in part.slots
    ]
    return part


def far_level(Block, spec, technology):
    if spec["kind"] in ("armor-plate", "solar-array"):
        return level(Block, spec, technology, far=True)
