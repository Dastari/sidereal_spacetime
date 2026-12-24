"""Radiators in the look of the hull (#885): the fans, teeth, rails and lamps of today on a stronger case.

Z up, the mounting plane is z = 0. Only the plain box between foot and fans is new: cooling plates with lit edges."""

from math import pi

from shapes import Part

#: Half width, top of the old box and rows of cooling plates.
CASES = dict(sm=(0.5, 0.43, 2), md=(1.0, 0.73, 3), lg=(1.5, 1.02, 4))


def radiator(size, solids):
    p = Part("radiator")
    S, top, rows = CASES[size]
    for name, low, high, faces in solids:
        box = name == "secondary"
        # Small screws and a lip that the posts now cover.
        hidden = name == "metal" and high[2] < 0.2
        if not box and not hidden:
            p.keep(name, faces)
    edge, post, lid = S - 0.035, 0.11 + 0.11 * S, 0.05 + 0.035 * S
    core, front, foot = S - 0.13 - 0.05 * S, S - 0.06, 0.135
    soft = 0.012 + 0.012 * S
    p.slab("secondary", (-edge, edge), (-edge, edge), (top - lid, top), soft, "d", u="plate")
    p.box("dark", (-core, core), (-core, core), (foot, top - lid), 0, skip="ud")
    for x in (-1, 1):
        for y in (-1, 1):
            p.slab("secondary", (x * edge, x * (edge - post)), (y * edge, y * (edge - post)), (foot, top - lid), soft, "ud", l="plate", r="plate", f="plate", b="plate")
    reach, step = edge - post, (top - lid - foot) / rows
    for side in range(4):
        with p.at(turn=side * pi / 2):
            for k in range(rows):
                z = foot + (k + 0.2) * step
                # Every plate carries a line of light along its edge.
                tall, y = 0.42 * step, -front
                p.box("metal", (-reach, reach), (y, -core), (z, z + tall), 0, skip="blrf")
                for name, low, high in (("metal", 0, 0.45), ("emit_b", 0.45, 1)):
                    p.face(name, [(-reach, y, z + low * tall), (reach, y, z + low * tall), (reach, y, z + high * tall), (-reach, y, z + high * tall)])
    return p
