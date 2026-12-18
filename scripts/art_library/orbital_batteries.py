"""Orbital display models. All moving surfaces use the shared slot~motion convention."""

from math import cos, sin, tau

from orbital_drives import drum


# Catalogue study only. It has no gameplay item or loadout definition.
ENVELOPES = {"battery.point-defense.lg": ((-1.5, -1.5, 0), (1.5, 2.37, 3.57))}


def extra_batteries(Block):
    return [
        _model(Block, name, "point-defense", 3, envelope)
        for name, envelope in ENVELOPES.items()
    ]


def battery(Block, spec):
    return _model(
        Block, "module." + spec["id"], spec["kind"],
        {"SM": 1, "MD": 2, "LG": 3}[spec["sizeClass"]], spec["mount"]["envelopeM"]
    )


def _pair(x, z):
    return [(-x, z), (x, z)]


# Painted lens centres in the Atlas bounding frame (orbital-effects.ts).
_EYES = {
    "side-cannon": [[(0, .5)], _pair(.226, .5), _pair(.302, .5) + [(0, .6)]],
    "point-defense": [[(0, .644)], _pair(.173, .65), _pair(.173, .65)],
    "autocannon": [[(0, .62)], _pair(.165, .64), _pair(.205, .57) + [(0, .73)]],
    "laser-cannon": [[(0, .62)], [(0, .574), (0, .782)], _pair(.2, .63)],
    "flak-cannon": [
        _pair(.117, .633),
        _pair(.114, .59) + [(0, .78)],
        _pair(.137, .55) + _pair(.137, .74),
    ],
    "railgun": [[], _pair(.114, .64), _pair(.134, .56) + _pair(.134, .74)],
    "plasma-turret": [[], [(0, .69)], _pair(.215, .62)],
}


def _model(Block, name, kind, size, envelope):
    part = Block(name)
    lo, hi = envelope
    side = kind == "side-cannon"
    width, height = hi[0] - lo[0], hi[2] - lo[2]
    reach = (-lo[1] if side else hi[1]) / width
    direction = -1 if side else 1
    coat, lamp = {
        "side-cannon": ("accent", "emit_b"),
        "point-defense": ("primary", "emit_a"),
        "autocannon": ("accent", "emit_b"),
        "laser-cannon": ("white", "emit_a"),
        "railgun": ("blue", "emit_a"),
        "plasma-turret": ("secondary", "emit_c@mid"),
        "flak-cannon": ("orange", "emit_b"),
    }[kind]
    eyes = _EYES[kind][size - 1]
    yaw = "" if side else "~yaw"

    # Horizontal dimensions are socket widths. Vertical placement uses the
    # entire available height, including the negative half of a side socket.
    def panel(slot, x, y, z, w, d, h, cut=.035, tag=yaw, top=False):
        x, y, z = x * width, y * width * direction, lo[2] + z * height
        w, d, h = w * width, d * width, h * height
        if top:
            part.panel(slot + tag, x - w/2, y - d/2, w, d, z - h/2, z + h/2,
                       cut * width, cut * width * .32, top=True)
        else:
            part.panel(slot + tag, x - w/2, z - h/2, w, h,
                       y - direction * d/2, y + direction * d/2,
                       cut * width, cut * width * .32)

    def disc(slot, x, y, z, r, depth, tag=yaw, facets=10, axis=1):
        drum(part, slot + tag, (x * width, y * width * direction, lo[2] + z * height),
             depth * width, r * width, axis, facets)

    if side:
        # Flush back, four keyed corners and staggered armour scales.
        panel("trim", 0, .065, .5, 1, .13, 1, .125)
        panel("primary", 0, .151, .5, .93, .139, .895, .106)
        panel("dark", 0, .38, .5, .83, .43, .784, .12)
        for s in (-1, 1):
            panel("secondary", s*.36, .545, .5, .217, .694, .689, .082)
            panel("primary", s*.38, .55, .5, .203, .596, .568, .07)
            panel(lamp, s*.39, .853, .5, .056, .015, .223, .01)
            for i in range(2 + size):
                panel("trim", s*.476, .34 + i*.102, .53, .028, .057, .276, 0)
            for z in (.144, .856):
                disc("metal", s*.345, .216, z, .052, .053, facets=8)
                disc("dark", s*.345, .245, z, .024, .017, facets=6)
        panel("secondary", 0, .653, .5, .721, .728, .687, .119)
        for z in (.16, .84):
            panel(coat, 0, .591, z, .543, .729, .139, .036, top=True)
            for j in range(4):
                panel("trim", 0, .422 + j*.122, z + (.07 if z > .5 else -.07),
                      .383, .066, .026, 0)
        panel("metal", 0, .995, .5, .86, .115, .57, .084)
        panel("trim", 0, 1.049, .5, .794, .053, .51, .064)
    else:
        # The sole is common to the roof kit. Only the gallery above the
        # luminous seam turns, so the four corner pads stay on the same tile.
        panel("trim", 0, 0, .041, 1, .95, .082, .105, "", True)
        panel("secondary", 0, 0, .098, .966, .906, .061, .094, "", True)
        panel("primary", 0, 0, .134, .887, .859, .047, .076, "", True)
        for s in (-1, 1):
            panel("metal", .455*s, 0, .114, .078, .448, .115, .018, "", True)
            panel("dark", 0, .447*s, .107, .443, .038, .081, .016, "")
            panel("emit_a", 0, .468*s, .107, .255, .018, .027, 0, "")
            for t in (-1, 1):
                panel("trim", s*.365, t*.351, .157, .146, .158, .068, .027, "", True)
                drum(part, "metal", (s*.365*width, t*.351*width, .192*height),
                     .019*height, .041*width, sides=6)
        for slot, z, r, depth, tag in [
            ("dark", .176, .394, .052, ""),
            ("metal", .213, .356, .045, ""),
            ("secondary", .25, .314, .049, ""),
            ("emit_a", .284, .311, .023, ""),
            ("trim", .328, .354, .078, yaw),
            ("primary", .367, .323, .038, yaw),
        ]:
            drum(part, slot + tag, (0, 0, z*height), depth*height, r*width)
        panel("dark", 0, -.042, .434, .584, .568, .145, .071)
        panel("secondary", 0, -.057, .617, .679, .652, .401, .092)
        panel("trim", 0, .243, .636, .657, .127, .382, .079)
        # A rear heat sink stays readable from the aft cutaway camera.
        panel("metal", 0, -.378, .612, .538, .112, .326, .07)
        panel("dark", 0, -.438, .612, .413, .048, .224, .039)
        for j in range(4):
            panel(lamp if j == 3 else "secondary", 0, -.462, .536+j*.052,
                  .353, .017, .022, 0)

        if kind in ("autocannon", "flak-cannon", "plasma-turret"):
            for s in (-1, 1):
                for slot, x, r, length in [
                    ("dark", .333, .211, .104), (coat, .39, .194, .088),
                    ("metal", .433, .153, .038), ("trim", .457, .109, .031),
                    (lamp, .472, .062, .017),
                ]:
                    disc(slot, s*x, -.063, .618, r, length, axis=0)
                panel("primary", s*.363, -.103, .766, .145, .332, .076, .037, top=True)
        else:
            for s in (-1, 1):
                panel(coat, s*.354, -.039, .643, .16, .563, .376, .051)
                panel("primary", s*.427, -.071, .658, .096, .391, .253, .028)
                panel("trim", s*.424, .166, .66, .095, .123, .179, .021)
                panel(lamp, s*.424, .229, .665, .058, .012, .086, .009)
                for j in range(4):
                    panel("metal", s*.475, -.185+j*.071, .648, .026, .036, .148, 0)
        # Different head profiles by size, with the top of the instrument
        # rail registering a consistent full-height reference for the Atlas.
        if size == 1:
            panel(coat, -.118, -.069, .828, .381, .532, .135, .078, top=True)
            panel("metal", .191, -.078, .801, .207, .493, .124, .058, top=True)
            horns = [-.12]
        elif size == 2:
            panel(coat, 0, -.097, .834, .515, .434, .146, .069, top=True)
            for s in (-1, 1):
                panel("trim", s*.269, -.047, .842, .069, .497, .093, .013, top=True)
            horns = [0]
        else:
            for s in (-1, 1):
                panel(coat, s*.218, -.058, .841, .311, .551, .154, .057, top=True)
                panel("metal", s*.101, -.073, .869, .045, .471, .12, .012, top=True)
            horns = [-.224, .224]
        for x in horns:
            panel("trim", x, -.055, .935, .204, .278, .13, .041)
            panel("metal", x, .077, .937, .18, .063, .099, .029)
            panel("dark", x, .108, .937, .149, .019, .071, .02)
            panel(lamp, x, .119, .937, .117, .013, .043, .011)
            for j in range(3):
                panel("secondary", x, -.229-j*.042, .899, .173, .024, .022, 0)

    # Each eye is mounted along the Atlas local forward axis. The animated
    # groups meet the head under the outer cuff, even at full travel.
    for i, (x, z) in enumerate(eyes):
        if kind == "point-defense":
            _rotor(disc, i, x, z, width/height, reach, size)
        elif kind in ("laser-cannon", "railgun"):
            _prism(panel, x, z, reach, kind == "railgun", size)
        else:
            _lens(disc, x, z, reach, kind, size, coat, lamp)
    return part


def _rotor(disc, index, x, z, ratio, reach, size):
    tag = "~rotor" + str(index)
    r = (.212, .133, .14)[size - 1]
    # All concentric bands and spokes share the same centre of bounds.
    # The paired colour keys provide a clear rotation cue at low speed.
    disc("trim", x, .316, z, r*1.21, .163, facets=12)
    disc("metal", x, .388, z, r*1.13, .063, facets=12)
    disc("dark", x, .414, z, r, .051, tag, 12)
    disc("secondary", x, .59, z, r*.29, .354, tag, 8)
    disc("emit_a", x, reach-.014, z, r*.274, .028, tag, 8)
    for a, radius, slot in [(.474, 1, "secondary"), (.634, .968, "metal")]:
        disc(slot, x, a, z, r*radius, .041, tag, 12)
    count = (4, 6, 8)[size-1]
    for k in range(count):
        phi = tau*k/count
        u, v = x + r*.662*cos(phi), z + r*.662*ratio*sin(phi)
        key = "accent" if k % (count//2) == 0 else "trim"
        disc("metal", u, .566, v, r*.218, .31, tag, 6)
        disc(key, u, .71, v, r*.255, .105, tag, 6)
        disc("dark", u, reach-.026, v, r*.226, .047, tag, 6)
        disc("emit_a", u, reach-.004, v, r*.109, .008, tag, 6)


def _prism(panel, x, z, reach, rail, size):
    w = (.316, .166, .139)[size-1] if rail else (.396, .242, .271)[size-1]
    h = .132 if rail else (.214, .163, .191)[size-1]
    tag = "~recoil"
    panel("trim", x, .314, z, w*1.22, .175, h*1.189, w*.14)
    panel("secondary", x, (reach+.255)/2, z, w, reach-.293, h, w*.15, tag)
    panel("metal", x, (reach+.316)/2, z, w*.738, reach-.366, h*.794, w*.08, tag)
    for s in (-1, 1):
        panel("blue", x+s*w*.453, (reach+.277)/2, z, w*.174,
              reach-.344, h*.78, w*.04, tag)
        panel("emit_a", x+s*w*.53, (reach+.399)/2, z, w*.044,
              reach-.488, h*.264, 0, tag)
    panel("dark", x, reach-.027, z, w*.893, .039, h*.839, w*.07, tag)
    panel("emit_a", x, reach-.005, z, w*.559, .01, h*.476, w*.05, tag)


def _lens(disc, x, z, reach, kind, size, coat, lamp):
    r = {
        "autocannon": (.148, .105, .076),
        "side-cannon": (.26, .165, .111),
        "flak-cannon": (.094, .086, .073),
        "plasma-turret": (0, .202, .154),
    }[kind][size-1]
    start = .957 if kind == "side-cannon" else .244
    length = reach-start
    facets = 12 if kind == "plasma-turret" else 8
    disc("trim", x, start+.084*length, z, r*1.18, length*.234, facets=facets)
    disc(coat, x, start+.207*length, z, r*1.14, length*.077, facets=facets)
    for slot, a, b, radius in [
        ("metal", .18, .648, .837), ("secondary", .593, .732, .711),
        (coat, .711, .86, .953), ("trim", .858, .973, .844),
        ("dark", .962, .991, .682), (lamp, .984, 1, .382),
    ]:
        disc(slot, x, start+(a+b)*length/2, z, r*radius, length*(b-a),
             "~recoil", facets)
    if kind == "plasma-turret":
        disc(lamp, x, start+.467*length, z, r*.919, length*.42, "~recoil", 12)
        for j in range(3):
            disc("trim", x, start+(.317+j*.148)*length, z, r*.988,
                 length*.041, "~recoil", 12)
