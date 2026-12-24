"""Impulse blocks in the look of the hull (#885): the body of today with nozzles that are open and lit inside.

The box, the mounting plane (y = 0) and every point where exhaust leaves stay, so hoods and plumes fit as before."""

from shapes import Part

#: Where the collar of the old flat nozzles began, in metres aft.
COLLAR = dict(sm=1.98, md=2.93, lg=3.77, xl=4.61)


def slot_nozzle(p, x, z, w, h, start, end, lamp):
    """The flat nozzle of an impulse block: a deep box with a lit floor and two bars across."""
    d, c = end - start, 0.2 * min(w, h)
    p.barrel("trim", w * 0.94, h * 0.94, c, (-start, -start - 0.46 * d), 0, x, z, "01", l="panel", r="panel", u="louvre", d="panel")
    p.barrel("metal", w * 0.86, h * 0.86, 0.9 * c, (-start - 0.44 * d, -start - 0.56 * d), 0, x, z, "01")
    y0, y1 = -start - 0.54 * d, -end
    # The cowl is a heavy ring in the second colour with plates on its four sides.
    p.barrel("secondary", w, h, c, (y0, y1 + 0.05 * d), 0, x, z, "01", l="foot", r="foot", u="block", d="foot")
    ring = lambda k: [(x + a * k * w, z + b * k * h) for a, b in ((1, -1 + c / h), (1, 1 - c / h), (1 - c / w, 1), (-1 + c / w, 1), (-1, 1 - c / h), (-1, -1 + c / h), (-1 + c / w, -1), (1 - c / w, -1))]
    def strip(slot, a, ya, b, yb):
        for i in range(8):
            j = (i + 1) % 8
            p.face(slot, [(a[i][0], ya, a[i][1]), (a[j][0], ya, a[j][1]), (b[j][0], yb, b[j][1]), (b[i][0], yb, b[i][1])][::-1])
    outer, edge, lip, neck, throat, floor = map(ring, (1, 0.96, 0.82, 0.78, 0.7, 0.5))
    p.face("trim", [(a, y0, b) for a, b in outer][::-1])
    strip("secondary", outer, y1 + 0.05 * d, edge, y1)
    strip("secondary", edge, y1, lip, y1)
    strip("metal", lip, y1, neck, y1 + 0.12 * d)
    strip("trim", neck, y1 + 0.12 * d, throat, y1 + 0.24 * d)
    strip(lamp, throat, y1 + 0.24 * d, floor, y1 + 0.38 * d)
    p.face("emit_w@mid", [(a, y1 + 0.38 * d, b) for a, b in floor])
    for s in (-1, 1):
        p.slab("metal", (x - 0.77 * w, x + 0.77 * w), (y1 + 0.07 * d, y1 + 0.2 * d), (z + s * 0.27 * h - 0.055 * h, z + s * 0.27 * h + 0.055 * h), 0, "lr")


def thrust_block(size, solids):
    p, length = Part("block"), -min(low[1] for _, low, _, _ in solids)
    for name, low, high, faces in solids:
        if -high[1] < COLLAR[size]:
            p.keep(name, faces)
        elif name == "metal":
            x, z = (low[0] + high[0]) / 2, (low[2] + high[2]) / 2
            slot_nozzle(p, x, z, (high[0] - low[0]) / 2, (high[2] - low[2]) / 2, -high[1], length, "emit_a@high")
    return p
