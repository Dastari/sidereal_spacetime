"""Display model of the large point defence study. The guns of the ships come from gun_kit. All moving surfaces use the shared slot~motion convention."""

from math import cos, sin, tau

from orbital_drives import drum


# Catalogue study only. It has no gameplay item or loadout definition.
ENVELOPES = {"battery.point-defense.lg": ((-1.5, -1.5, 0), (1.5, 2.37, 3.57))}


def extra_batteries(Block):
    return [
        _model(Block, name, envelope)
        for name, envelope in ENVELOPES.items()
    ]


def _model(Block, name, envelope):
    part = Block(name)
    lo, hi = envelope
    width, height = hi[0] - lo[0], hi[2] - lo[2]
    reach = hi[1] / width
    lamp = "emit_a"
    # Painted lens centres in the Atlas bounding frame (orbital-effects.ts).
    eyes = [(-.173, .65), (.173, .65)]

    # Horizontal dimensions are socket widths. Vertical placement uses the
    # entire available height.
    def panel(slot, x, y, z, w, d, h, cut=.035, tag="~yaw", top=False):
        x, y, z = x * width, y * width, lo[2] + z * height
        w, d, h = w * width, d * width, h * height
        if top:
            part.panel(slot + tag, x - w/2, y - d/2, w, d, z - h/2, z + h/2,
                       cut * width, cut * width * .32, top=True)
        else:
            part.panel(slot + tag, x - w/2, z - h/2, w, h,
                       y - d/2, y + d/2,
                       cut * width, cut * width * .32)

    def disc(slot, x, y, z, r, depth, tag="~yaw", facets=10, axis=1):
        drum(part, slot + tag, (x * width, y * width, lo[2] + z * height),
             depth * width, r * width, axis, facets)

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
        ("trim", .328, .354, .078, "~yaw"),
        ("primary", .367, .323, .038, "~yaw"),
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

    for s in (-1, 1):
        panel("primary", s*.354, -.039, .643, .16, .563, .376, .051)
        panel("primary", s*.427, -.071, .658, .096, .391, .253, .028)
        panel("trim", s*.424, .166, .66, .095, .123, .179, .021)
        panel(lamp, s*.424, .229, .665, .058, .012, .086, .009)
        for j in range(4):
            panel("metal", s*.475, -.185+j*.071, .648, .026, .036, .148, 0)
    for s in (-1, 1):
        panel("primary", s*.218, -.058, .841, .311, .551, .154, .057, top=True)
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
        _rotor(disc, i, x, z, width/height, reach)
    return part


def _rotor(disc, index, x, z, ratio, reach):
    tag = "~rotor" + str(index)
    r = .14
    # All concentric bands and spokes share the same centre of bounds.
    # The paired colour keys provide a clear rotation cue at low speed.
    disc("trim", x, .316, z, r*1.21, .163, facets=12)
    disc("metal", x, .388, z, r*1.13, .063, facets=12)
    disc("dark", x, .414, z, r, .051, tag, 12)
    disc("secondary", x, .59, z, r*.29, .354, tag, 8)
    disc("emit_a", x, reach-.014, z, r*.274, .028, tag, 8)
    for a, radius, slot in [(.474, 1, "secondary"), (.634, .968, "metal")]:
        disc(slot, x, a, z, r*radius, .041, tag, 12)
    count = 8
    for k in range(count):
        phi = tau*k/count
        u, v = x + r*.662*cos(phi), z + r*.662*ratio*sin(phi)
        key = "accent" if k % (count//2) == 0 else "trim"
        disc("metal", u, .566, v, r*.218, .31, tag, 6)
        disc(key, u, .71, v, r*.255, .105, tag, 6)
        disc("dark", u, reach-.026, v, r*.226, .047, tag, 6)
        disc("emit_a", u, reach-.004, v, r*.109, .008, tag, 6)
