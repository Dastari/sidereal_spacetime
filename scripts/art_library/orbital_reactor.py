"""Serviceable horizontal fusion drum. Origin is the centre of the deck socket."""

from math import cos, pi, sin


def reactor(Block, size):
    if size in ("xl", "xxl"):
        return large(Block, size)
    part = Block("reactor." + size)
    if size != "lg":
        return compact(part, size == "sm")
    center = 1.095

    def panel(slot, x, y, z, w, d, h, bevel=0.02):
        part.panel(
            slot, x - w / 2, z - h / 2, w, h, y - d / 2, y + d / 2, bevel, bevel * 0.42
        )

    def ring(slot, x, width, radius, y=0, z=center, facets=16, bevel=0.018):
        b = min(width * 0.23, radius * 0.22, bevel)
        prev = None
        profile = [
            (-width / 2, radius - b),
            (-width / 2 + b, radius),
            (width / 2 - b, radius),
            (width / 2, radius - b),
        ]
        # Small hose collars and end bolts share flat sides. Spend the silhouette
        # budget on the split armatures and terminal blocks seen from the deck.
        if radius < 0.11:
            profile = [(-width / 2, radius), (width / 2, radius)]
        for offset, r in profile:
            start = len(part.verts)
            for i in range(facets):
                a = (i + 0.5) * pi * 2 / facets
                part.verts.append((x + offset, y + r * cos(a), z + r * sin(a)))
            circle = list(range(start, start + facets))
            if prev is None:
                part.faces.append(circle[::-1])
                part.slots.append(slot)
            else:
                for i in range(facets):
                    part.faces.append([prev[i - 1], prev[i], circle[i], circle[i - 1]])
                    part.slots.append(slot)
            prev = circle
        part.faces.append(circle)
        part.slots.append(slot)

    def segment(slot, x, w, r, d, h, a, b=0):
        start = len(part.verts)
        panel(slot, x, r, 0, w, d, h, b)
        for i in range(start, len(part.verts)):
            u, v, t = part.verts[i]
            part.verts[i] = (
                u,
                v * cos(a) - t * sin(a),
                center + v * sin(a) + t * cos(a),
            )

    # Recessed drip pan and split bed. Nothing hangs below the mounting plane.
    panel("dark", 0, 0, 0.059, 3.52, 1.82, 0.118, 0.043)
    panel("trim", 0, 0, 0.136, 3.56, 1.704, 0.095, 0.022)
    ring("secondary", 0, 3.29, 0.535)
    ring("blue", 0, 1.37, 0.626)
    # Alternating phases of the containment jacket remain individually addressable.
    for i in range(16):
        a = i * pi / 8
        for side in (-1, 1):
            segment(
                "core." + str(i % 4), side * 0.316, 0.541, 0.627, 0.051, 0.213, a, 0.017
            )
            segment("ion", side * 0.318, 0.483, 0.657, 0.009, 0.029, a)
        segment("dark", 0, 1.28, 0.656, 0.058, 0.057 if i % 2 else 0.038, a + pi / 16)
        if i % 2 == 0:
            segment("metal", 0, 0.103, 0.703, 0.034, 0.092, a, 0.006)
    ring("metal", 0, 0.06, 0.689)
    ring("dark", 0, 0.031, 0.7)
    for s in (-1, 1):
        ring("dark", s * 0.724, 0.27, 0.819)
        ring("trim", s * 0.649, 0.087, 0.849)
        ring("core.0", s * 0.582, 0.042, 0.756)
        ring("metal", s * 0.86, 0.102, 0.758)
        ring("secondary", s * 1.15, 0.55, 0.671)
        ring("alarm", s * 1.219, 0.195, 0.737)
        ring("dark", s * 1.447, 0.219, 0.782)
        ring("trim", s * 1.601, 0.1, 0.68)
        ring("metal", s * 1.675, 0.083, 0.48)
        ring("secondary", s * 1.738, 0.106, 0.419)
        ring("core.1", s * 1.79, 0.056, 0.289)
        ring("trim", s * 1.838, 0.048, 0.201)
        for i in range(12):
            a = i * pi / 6
            segment(
                "primary" if i % 3 else "metal",
                s * 1.451,
                0.264,
                0.79,
                0.105,
                0.329,
                a,
                0.032,
            )
            segment("dark", s * 1.451, 0.122, 0.851, 0.031, 0.147, a)
            segment("secondary", s * 1.209, 0.268, 0.728, 0.093, 0.052, a + pi / 12)
            segment(
                "metal" if i % 2 else "trim",
                s * 0.745,
                0.187,
                0.823,
                0.112,
                0.349,
                a,
                0.036,
            )
            segment(
                "core.2" if i % 3 == 0 else "dark",
                s * 0.747,
                0.084,
                0.881,
                0.028,
                0.148,
                a,
            )
            segment("rotor", s * 0.983, 0.091, 0.717, 0.083, 0.198, a)
        for d in (-1, 1):
            panel("secondary", s * 1.43, d * 0.62, 0.365, 0.51, 0.458, 0.57, 0.07)
            panel("primary", s * 1.432, d * 0.851, 0.292, 0.43, 0.226, 0.376, 0.05)
            panel("trim", s * 1.432, d * 0.979, 0.25, 0.19, 0.038, 0.085, 0.012)
            panel("alarm", s * 1.432, d * 0.977, 0.403, 0.207, 0.049, 0.048, 0)
            panel("metal", s * 1.47, d * 0.62, 1.608, 0.25, 0.182, 0.628, 0.048)
            panel("trim", s * 1.453, d * 0.48, 1.919, 0.269, 0.455, 0.169, 0.034)
            panel("primary", s * 0.685, d * 0.408, 1.922, 0.238, 0.359, 0.146, 0.038)
        # Rear service spine. Accessible from both ends.
        panel("secondary", s * 1.385, -0.811, 1.082, 0.206, 0.217, 1.914, 0.048)
        # Staggered retaining shoes flank the visible containment jacket.
        for z in (0.582, 1.643):
            panel("metal", s * 1.385, -0.875, z, 0.322, 0.228, 0.244, 0.025)
            panel("trim", s * 1.385, -0.986, z, 0.232, 0.048, 0.146, 0.017)
            panel("alarm", s * 1.385, -1.012, z, 0.138, 0.023, 0.051, 0)
        panel("trim", s * 1.394, -0.926, 1.118, 0.285, 0.128, 0.621, 0.038)
        for h in (0.886, 1.014, 1.142, 1.27):
            panel("primary", s * 1.394, -1.001, h, 0.224, 0.066, 0.054, 0)
        panel("core.2", s * 1.394, -1.002, 1.367, 0.201, 0.031, 0.04, 0)
        panel("accent", s * 1.384, -0.851, 1.918, 0.264, 0.328, 0.174, 0.052)
    for y, z, slot in [
        (-0.8, 2.002, "hazard"),
        (0.361, 1.98, "blue"),
        (0.899, 0.25, "blue"),
        (0.895, 0.404, "metal"),
    ]:
        ring(slot, 0, 2.91, 0.069, y, z, 8)
        for x in (-1.385, -1.07, -0.647, -0.23, 0.23, 0.647, 1.07, 1.385):
            ring("trim", x, 0.115, 0.097, y, z, 8)
    # Lower rear manifold runs between the feet, below the luminous drum.
    for h, slot in ((0.274, "metal"), (0.426, "blue")):
        ring(slot, 0, 2.77, 0.061, -0.807, h, 8)
        for x in (-1.091, -0.611, 0.611, 1.091):
            ring("trim", x, 0.117, 0.083, -0.807, h, 8)
    # Exposed return line with twin unions. Leave the opposite side for diagnostics.
    for x in (0.697, 1.412):
        panel("metal", x, 0.919, 0.683, 0.126, 0.142, 0.608, 0.026)
        for h in (0.54, 0.832):
            panel("secondary", x, 0.92, h, 0.179, 0.176, 0.071, 0.012)
        panel("trim", x, 0.883, 0.996, 0.207, 0.269, 0.189, 0.039)
        panel("blue", x, 1.026, 0.996, 0.117, 0.035, 0.103, 0.018)
    ring("blue", 1.053, 0.727, 0.067, 0.942, 0.982, 8)
    for x in (0.861, 1.247):
        ring("dark", x, 0.101, 0.097, 0.942, 0.982, 8)
    # High-contrast fasteners and inset alignment marks around the end bells.
    for s in (-1, 1):
        for i in range(8):
            a = (i + 0.5) * pi / 4
            ring(
                "metal",
                s * 1.665,
                0.063,
                0.051,
                0.574 * cos(a),
                center + 0.574 * sin(a),
                6,
            )
        for i in range(4):
            segment("dark", s * 1.296, 0.05, 0.751, 0.048, 0.204, i * pi / 2)
        panel("secondary", s * 0.252, -0.744, 1.963, 0.191, 0.263, 0.21, 0.035)
    # Side diagnostics pod. A blank bezel remains visible when the screen sleeps.
    panel("secondary", -1.276, 0.894, 1.09, 0.715, 0.242, 0.593, 0.064)
    panel("primary", -1.276, 1.011, 1.09, 0.652, 0.099, 0.536, 0.048)
    panel("dark", -1.276, 1.065, 1.092, 0.555, 0.034, 0.409, 0.025)
    for i in range(6):
        panel(
            "trace." + str(i % 4),
            -1.469 + 0.074 * i,
            1.089,
            1.085,
            0.047,
            0.016,
            0.088 + (i * 7 % 5) * 0.042,
            0,
        )
    panel("alarm", -1.262, 1.09, 1.249, 0.359, 0.012, 0.023, 0)
    return part


def compact(part, upright):
    """Vertical four-phase core or transverse twin with a common service plinth."""
    from orbital_drives import drum

    def panel(slot, x, y, z, w, d, h, c=0.035):
        part.panel(slot, x - w / 2, z - h / 2, w, h, y - d / 2, y + d / 2, c, c * 0.32)

    w, d = (1.67, 1.45) if upright else (2.66, 2.15)
    panel("trim", 0, 0, 0.065, w, d, 0.13, 0.065)
    panel("secondary", 0, 0, 0.185, w - 0.09, d - 0.09, 0.13)
    for side in (-1, 1):
        panel("primary", side * (w / 2 - 0.156), 0, 0.25, 0.23, d - 0.11, 0.29)
        panel(
            "alarm", side * (w / 2 - 0.156), d / 2 - 0.05, 0.25, 0.133, 0.054, 0.04, 0
        )
    axis = 2 if upright else 0

    # Use an axial frame for the core sections, then build individual saddles
    # and auxiliary equipment for each orientation.
    def point(t, u, v):
        return (u, v, 1.013 + t) if upright else (t, u, 0.991 + v)

    def collar(slot, t, r, span):
        drum(part, slot, point(t, 0, 0), span, r, axis, 16)

    collar("blue", 0, 0.412, 1.46 if upright else 2.39)
    for i in range(4):
        t = (i - 1.5) * 0.17
        collar("core." + str(i), t, 0.456, 0.166)
        collar("ion", t, 0.461, 0.025)
    for side in (-1, 1):
        for slot, t, r, b in [
            ("metal", 0.365, 0.52, 0.06),
            ("trim", 0.445, 0.593, 0.117),
            ("alarm", 0.528, 0.517, 0.063),
            ("secondary", 0.628, 0.55, 0.136),
            ("primary", 0.733, 0.478, 0.081),
            ("trim", 0.785, 0.358, 0.044),
            ("core.1", 0.828, 0.315, 0.043),
        ]:
            collar(slot, side * t, r, b)
        for n in range(12):
            a = n * pi / 6
            u, v = cos(a), sin(a)
            panel(
                "rotor",
                *point(0.455 * side, 0.607 * u, 0.607 * v),
                0.118,
                0.103,
                0.108,
                0.016
            )
            panel(
                "metal",
                *point(0.635 * side, 0.542 * u, 0.542 * v),
                0.14,
                0.137,
                0.131,
                0.024
            )
            if side == 1:
                drum(
                    part, "trim", point(0, 0.472 * u, 0.472 * v), 0.721, 0.026, axis, 6
                )
        if upright:
            panel("secondary", side * 0.664, -0.212, 1.012, 0.218, 0.355, 1.557, 0.052)
            panel("primary", side * 0.668, -0.076, 1.324, 0.268, 0.255, 0.666, 0.046)
            drum(part, "orange", (side * 0.679, 0.191, 0.905), 1.209, 0.062)
            for z in (0.396, 0.702, 1.288, 1.476):
                drum(part, "metal", (side * 0.679, 0.191, z), 0.085, 0.09)
        else:
            collar("secondary", side * 0.969, 0.579, 0.347)
            collar("metal", side * 1.15, 0.628, 0.141)
            collar("trim", side * 1.22, 0.454, 0.131)
            collar("core.2", side * 1.287, 0.302, 0.041)
            panel("primary", side * 1.047, 0, 0.468, 0.352, 1.304, 0.564, 0.063)
            panel("secondary", side * 1.027, -0.568, 1.173, 0.281, 0.388, 1.613, 0.061)
            panel("accent", side * 1.027, -0.568, 1.943, 0.335, 0.457, 0.187, 0.045)
            drum(part, "blue", (side * 1.006, 0.754, 0.734), 0.88, 0.194)
            for z in (0.378, 0.938, 1.144):
                drum(part, "trim", (side * 1.006, 0.754, z), 0.105, 0.23)
    if not upright:
        for y, z, slot in (
            (-0.598, 1.955, "orange"),
            (-0.392, 1.814, "blue"),
            (0.756, 0.422, "blue"),
        ):
            drum(part, slot, (0, y, z), 2.036, 0.07, 0)
            for x in (-0.845, -0.467, 0, 0.467, 0.845):
                drum(part, "metal", (x, y, z), 0.106, 0.097, 0, 8)
    x, y = (-0.462, 0.589) if upright else (-0.874, 0.932)
    panel("primary", x, y, 0.716, 0.61, 0.225, 0.596, 0.045)
    panel("trim", x, y + 0.105, 0.716, 0.516, 0.061, 0.434)
    for i in range(6):
        panel(
            "trace." + str(i % 4),
            x - 0.176 + 0.071 * i,
            y + 0.14,
            0.694,
            0.04,
            0.021,
            0.056 + (i * 7 % 5) * 0.043,
            0,
        )
    panel("alarm", x, y + 0.144, 0.853, 0.381, 0.022, 0.018, 0)
    return part


def solids(part):
    """The closed bodies of a part: the numbers of their corners and faces."""
    root = list(range(len(part.verts)))

    def find(i):
        while root[i] != i:
            root[i] = root[root[i]]
            i = root[i]
        return i

    for face in part.faces:
        for i in face[1:]:
            root[find(i)] = find(face[0])
    bodies = {}
    for n, face in enumerate(part.faces):
        bodies.setdefault(find(face[0]), []).append(n)
    return bodies.values()


# Collars on a drum, metres from the middle of the drum to its end, and how far
# to the side the drums lie. XL: one drum; XXL: two longer ones. In front of the
# base stays room for the lines that come up through the floor.
LARGE = {"xl": (2, 2.32, (0,)), "xxl": (3, 3.76, (-1.7, 1.7))}


def large(Block, size, turning=True):
    """The large reactor with a longer drum: more collars of the same make between
    the same two end bells. No higher, because a ship has no room above it."""
    from orbital_drives import drum

    one, part = reactor(Block, "lg"), Block("reactor." + size)
    collars, end, drums = LARGE[size]
    # The collar of the large reactor reaches so far from its middle.
    reach, bell = 0.96, 0.92
    step = (end - bell) * 2 / collars
    squeeze = min(1, step / (2 * reach))

    def put(faces, move, side):
        number = {}
        for n in faces:
            for i in one.faces[n]:
                if i not in number:
                    x, y, z = one.verts[i]
                    number[i] = len(part.verts)
                    part.verts.append((move(x), y * side[1] + side[0], z))
            loop = [number[i] for i in one.faces[n]]
            part.faces.append(loop if side[1] > 0 else loop[::-1])
            part.slots.append(one.slots[n])

    # Collars that turn: one row at each end bell, and one in each gap between two
    # drum sections. A station adds its own (machine_kit/ship_bodies.py). Each drum has
    # its own paint name, because it has its own axis.
    rows = [(i - collars / 2) * step for i in range(collars + 1)]
    rows[0], rows[-1] = -(0.983 + end - 1.85), 0.983 + end - 1.85
    wheel = [f for f in solids(one) if turning and one.slots[f[0]] == "rotor" and one.verts[one.faces[f[0]][0]][0] > 0]
    for n, y in enumerate(drums):
        for at in rows:
            first = len(part.slots)
            for faces in wheel:
                put(faces, lambda x: x - 0.983 + at, (y, 1))
            part.slots[first:] = ["rotor" + (f"~{n}" if n else "")] * (len(part.slots) - first)

    for faces in solids(one):
        if one.slots[faces[0]] == "rotor":
            continue
        xs = [one.verts[i][0] for n in faces for i in one.faces[n]]
        lo, hi, mid = min(xs), max(xs), (min(xs) + max(xs)) / 2
        # Bolts and hose clamps would cost a third of the triangles of a machine
        # that is seen as a whole.
        ends = [[one.verts[i][a] for n in faces for i in one.faces[n]] for a in (1, 2)]
        if max(hi - lo, *(max(e) - min(e) for e in ends)) < 0.3 and not one.slots[
            faces[0]
        ].startswith("trace"):
            continue
        for y in drums:
            # The service side of both drums of a pair looks outward.
            side = (y, -1 if y < 0 else 1)
            if lo < -0.98 and hi > 0.98:
                # The bed, the core and the pipes: as long as the machine.
                long = (end - 1.85 + hi) / hi
                put(faces, lambda x: x * long, side)
            elif abs(mid) > reach:
                put(faces, lambda x: x + (end - 1.85) * (1 if mid > 0 else -1), side)
            else:
                for i in range(collars):
                    at = (i - (collars - 1) / 2) * step
                    put(faces, lambda x: x * squeeze + at, side)

    def panel(slot, x, y, z, w, d, h, c=0.035):
        part.panel(slot, x - w / 2, z - h / 2, w, h, y - d / 2, y + d / 2, c, c * 0.32)

    # Beside each drum lie two coolant tanks in saddles; between a pair of drums
    # runs the common header under a walkway.
    outer = max(drums) + 1.45
    for s in (-1, 1):
        panel("trim", 0, s * outer, 0.07, end * 2 - 0.5, 0.84, 0.14, 0.06)
        for t in (-1, 1):
            x, span = t * end * 0.47, end * 0.72
            drum(part, "secondary", (x, s * outer, 0.62), span, 0.36, 0, 16)
            for e in (-1, 1):
                drum(part, "metal", (x + e * span * 0.5, s * outer, 0.62), 0.07, 0.30, 0, 16)
                drum(part, "blue", (x + e * span * 0.3, s * outer, 0.62), 0.11, 0.385, 0, 16)
                panel("primary", x + e * span * 0.3, s * outer, 0.27, 0.26, 0.76, 0.34, 0.05)
            panel("alarm", x, s * (outer + 0.352), 0.62, span * 0.3, 0.03, 0.05, 0)
            drum(part, "blue", (x, s * (outer - 0.32), 1.06), 0.62, 0.06, 1, 8)
        drum(part, "metal", (0, s * outer, 1.06), end * 1.5, 0.06, 0, 8)
    if len(drums) > 1:
        panel("trim", 0, 0, 0.07, end * 2 - 0.5, 1.2, 0.14, 0.06)
        for y, slot in ((-0.3, "hazard"), (0, "blue"), (0.3, "metal")):
            drum(part, slot, (0, y, 0.42), end * 2 - 0.6, 0.11, 0, 12)
        for i in range(7):
            x = (i - 3) * (end * 2 - 0.9) / 6
            panel("secondary", x, 0, 0.42, 0.18, 0.98, 0.42, 0.05)
            panel("dark", x, 0, 0.67, (end * 2 - 0.9) / 6 - 0.03, 0.9, 0.05, 0)
    return part


def plain(Block, size, far=False):
    """The same machine for a station, where many stand in one view: without the
    small fittings, and with one band of light for each collar."""
    from orbital_drives import drum

    whole, part = large(Block, size, False), Block("reactor." + size)
    collars, end, drums = LARGE[size]
    small = 1.3 if far else 0.42
    for faces in solids(whole):
        ids = sorted({i for n in faces for i in whole.faces[n]})
        low, high = ([f(whole.verts[i][a] for i in ids) for a in range(3)] for f in (min, max))
        slot = whole.slots[faces[0]]
        if max(b - a for a, b in zip(low, high)) < small or slot.split(".")[0] in ("core", "ion", "trace"):
            continue
        # The slats of the light bands lie under the band here.
        middle = [(a + b) / 2 for a, b in zip(low, high)]
        round_core = min(((middle[1] - y) ** 2 + (middle[2] - 1.095) ** 2) ** 0.5 for y in drums)
        if slot == "dark" and 0.6 < round_core < 0.72:
            continue
        number = {i: len(part.verts) + k for k, i in enumerate(ids)}
        part.verts += [whole.verts[i] for i in ids]
        part.faces += [[number[i] for i in whole.faces[n]] for n in faces]
        part.slots += [whole.slots[n] for n in faces]
    step = (end - 0.92) * 2 / collars
    squeeze = min(1, step / 1.92)
    for y in drums:
        for i in range(collars):
            x = (i - (collars - 1) / 2) * step
            for s in (-1, 1):
                drum(part, "core", (x + s * 0.3 * squeeze, y, 1.095), 0.5 * squeeze, 0.665, 0, 12 if far else 16)
            drum(part, "metal", (x, y, 1.095), 0.09, 0.70, 0, 12 if far else 16)
            for k in range(0 if far else 8):
                a = (k + 0.5) * pi / 4
                drum(part, "dark", (x, y + 0.665 * cos(a), 1.095 + 0.665 * sin(a)), 1.1 * squeeze, 0.035, 0, 6)
        for s in (-1, 1):
            drum(part, "core", (s * (end - 0.03), y, 1.095), 0.05, 0.28, 0, 12)
    return part
