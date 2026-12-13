"""Riftjack armour. Common sealed mating surfaces, mismatched replacement skins."""

from orbital_belt import _plate
from orbital_roof import _shell


def _chevrons(part, x, z, width, height, depth, count, *, top=False):
    pitch = width / (count + 0.5)
    for i in range(count):
        start = x + pitch * i
        verts = [
            (start, z),
            (start + pitch * 0.52, z),
            (start + pitch, z + height),
            (start + pitch * 0.48, z + height),
        ]
        first = len(part.verts)
        part.verts.extend((u, v, depth) if top else (u, depth, v) for u, v in verts)
        face = list(range(first, first + 4))
        part.faces.append(face if top else face[::-1])
        part.slots.append("hazard")


def _patch(Block, kind):
    # A common inboard lining, rails and hatch clearance let these mix with ordinary bays.
    part = _plate(Block, "navy")
    part.name = "belt." + kind
    p = part.panel
    if kind == "breaker":
        p("accent", 0.026, 0.13, 0.948, 0.72, 0.31, 0.416, 0.082, 0.027)
        for x in (0.096, 0.777):
            p("trim", x, 0.14, 0.113, 0.7, 0.407, 0.427, 0.014)
            for z in (0.19, 0.722):
                p("metal", x + 0.026, z, 0.061, 0.045, 0.42, 0.43, 0.009)
        p("dark", 0.233, 0.535, 0.534, 0.219, 0.405, 0.427, 0.027)
        for i in range(4):
            p("metal", 0.276, 0.559 + i * 0.047, 0.448, 0.023, 0.422, 0.43, 0)
        p("secondary", 0.215, 0.224, 0.571, 0.155, 0.411, 0.423, 0.01)
        _chevrons(part, 0.232, 0.239, 0.55, 0.128, 0.426, 5)
    else:
        p("dark", 0.03, 0.136, 0.94, 0.634, 0.325, 0.404, 0.054)
        # Exposed twin service lines, overlaid saddles and polished clamp teeth.
        for z in (0.256, 0.504):
            p("x_wr_orange_dark", 0, z, 1, 0.15, 0.38, 0.419, 0.018)
            p("orange", 0, z + 0.094, 1, 0.037, 0.413, 0.424, 0)
        for x in (0.058, 0.684):
            p("metal", x, 0.198, 0.216, 0.518, 0.37, 0.427, 0.028)
            p("secondary", x + 0.04, 0.226, 0.131, 0.467, 0.422, 0.43, 0.01)
        p("emit_b", 0.373, 0.427, 0.254, 0.046, 0.398, 0.422, 0.009)
    return part


def _cowl(Block, kind):
    part = Block("dorsal." + kind)

    def cap(slot, x, y, w, d, low, high, c=0):
        part.panel(slot, x, y, w, d, low, high, c, 0.015, top=True)

    cap("dark", 0, 0, 1, 1, -0.17, -0.018)
    _shell(
        part,
        "secondary",
        [
            (0.004, 0.006, 0.077, -0.028),
            (0.004, 0.006, 0.077, 0.17),
            (0.036, 0.061, 0.098, 0.245),
        ],
    )
    if kind == "salvage":
        cap("trim", 0.047, 0.113, 0.887, 0.794, 0.197, 0.302, 0.066)
        for y in (0.18, 0.601):
            cap("dark", 0.067, y, 0.857, 0.191, 0.272, 0.326, 0.041)
            cap("x_wr_orange_dark", 0.086, y + 0.018, 0.819, 0.126, 0.314, 0.412, 0.028)
            for x in (0.151, 0.655):
                cap("metal", x, y - 0.031, 0.079, 0.239, 0.301, 0.439, 0.014)
        cap("accent", 0.274, 0.052, 0.325, 0.9, 0.322, 0.486, 0.059)
        cap("primary", 0.297, 0.146, 0.28, 0.689, 0.463, 0.507, 0.037)
        for i in range(5):
            cap("secondary", 0.331, 0.22 + i * 0.112, 0.203, 0.064, 0.495, 0.538, 0.011)
        cap("emit_b", 0.764, 0.433, 0.108, 0.052, 0.284, 0.334, 0.01)
    else:
        _shell(
            part,
            "trim",
            [
                (0.053, 0.123, 0.07, 0.202),
                (0.053, 0.123, 0.07, 0.385),
                (0.113, 0.192, 0.06, 0.526),
            ],
        )
        cap("primary", 0.123, 0.209, 0.746, 0.59, 0.502, 0.58, 0.066)
        cap("dark", 0.155, 0.279, 0.408, 0.41, 0.56, 0.592, 0.036)
        for i in range(5):
            cap("trim", 0.178 + i * 0.076, 0.302, 0.044, 0.351, 0.581, 0.617, 0.01)
        cap("dark", 0.617, 0.245, 0.175, 0.515, 0.573, 0.601, 0.012)
        _chevrons(part, 0.631, 0.259, 0.149, 0.483, 0.603, 3, top=True)
        for x in (0.146, 0.747):
            for y in (0.084, 0.826):
                cap("accent", x, y, 0.096, 0.061, 0.209, 0.303, 0.014)
    return part


def salvage(Block):
    return [_patch(Block, k) for k in ("breaker", "bypass")] + [
        _cowl(Block, k) for k in ("salvage", "blower")
    ]
