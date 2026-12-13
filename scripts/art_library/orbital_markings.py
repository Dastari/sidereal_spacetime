"""One-metre deck inserts, 150 mm deep, with positive Y pointing ahead."""

from orbital_transitions import _prism


def markings(Block):
    def strip(kind):
        part = Block("marking." + kind)
        part.panel("dark", 0, 0, 1, 0.15, 0, 0.0025, cut=0, top=True)
        return part

    def bar(part, slot, x, width, bottom, top, skew=0):
        path = [
            (x, bottom),
            (x + width, bottom),
            (x + width + skew, top),
            (x + skew, top),
        ]
        _prism(part, slot, path, 0.002, 0.004)

    def arrow(part, slot, centre, span):
        left, right = centre - span / 2, centre + span / 2
        path = [
            (left, 0.014),
            (centre, 0.086),
            (right, 0.014),
            (right, 0.064),
            (centre, 0.136),
            (left, 0.064),
        ]
        _prism(part, slot, path, 0.002, 0.004)

    # The 200 mm stripe pitch continues across adjacent inserts.
    hazard = strip("hazard")
    for i in range(5):
        bar(hazard, "yellow", 0.004 + i * 0.2, 0.092, 0.012, 0.138, 0.100)

    # Threshold lamps bookend the white centreline and paired amber arrows.
    access = strip("access")
    arrow(access, "white", 0.5, 0.23)
    for x in (0.23, 0.77):
        arrow(access, "emit_b@low", x, 0.21)
    for x in (0.024, 0.934):
        bar(access, "white", x, 0.042, 0.018, 0.132)

    guide = strip("guide")
    for x in (0.37, 0.63):
        arrow(guide, "emit_a@low", x, 0.212)
    for x in (0.018, 0.778):
        bar(guide, "emit_a@low", x, 0.204, 0.059, 0.091)

    # Break the line twice for service bays, still distinct without colour.
    service = strip("service")
    arrow(service, "orange", 0.5, 0.276)
    for x in (0.02, 0.207, 0.689, 0.876):
        bar(service, "orange", x, 0.104, 0.026, 0.124, 0.034 if x < 0.5 else -0.034)

    return [hazard, access, guide, service]
