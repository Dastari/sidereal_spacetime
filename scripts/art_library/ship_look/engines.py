"""Impulse blocks in the look of the hull (#885): the body of today with nozzles that are open and lit inside.

The box, the mounting plane (y = 0) and every point where exhaust leaves stay, so hoods and plumes fit as before."""

from math import cos, pi, sin

from shapes import Part, pressed

#: Where the collar of the old flat nozzles began, in metres aft.
COLLAR = dict(md=2.93, lg=3.77, xl=4.61)


def slot_nozzle(p, x, z, w, h, start, end, lamp, back="dark"):
    """The flat nozzle of an impulse block: a deep box with a lit floor and two bars across."""
    d, c = end - start, 0.2 * min(w, h)
    p.barrel(back, w * 0.94, h * 0.94, c, (-start, -start - 0.46 * d), 0, x, z, "01")
    p.barrel("plate", w * 0.86, h * 0.86, 0.9 * c, (-start - 0.44 * d, -start - 0.56 * d), 0, x, z, "01")
    y0, y1 = -start - 0.54 * d, -end
    # The cowl is a heavy ring in the second colour with plates on its four sides.
    p.barrel("primary", w, h, c, (y0, y1 + 0.05 * d), 0, x, z, "01")
    ring = lambda k: [(x + a * k * w, z + b * k * h) for a, b in ((1, -1 + c / h), (1, 1 - c / h), (1 - c / w, 1), (-1 + c / w, 1), (-1, 1 - c / h), (-1, -1 + c / h), (-1 + c / w, -1), (1 - c / w, -1))]
    def strip(slot, a, ya, b, yb):
        for i in range(8):
            j = (i + 1) % 8
            p.face(slot, [(a[i][0], ya, a[i][1]), (a[j][0], ya, a[j][1]), (b[j][0], yb, b[j][1]), (b[i][0], yb, b[i][1])][::-1])
    outer, edge, lip, neck, throat, floor = map(ring, (1, 0.96, 0.82, 0.78, 0.7, 0.5))
    p.face("dark", [(a, y0, b) for a, b in outer][::-1])
    strip("primary", outer, y1 + 0.05 * d, edge, y1)
    strip("primary", edge, y1, lip, y1)
    strip("plate", lip, y1, neck, y1 + 0.12 * d)
    strip("dark", neck, y1 + 0.12 * d, throat, y1 + 0.24 * d)
    strip(lamp, throat, y1 + 0.24 * d, floor, y1 + 0.38 * d)
    p.face("emit_w@mid", [(a, y1 + 0.38 * d, b) for a, b in floor])
    for s in (-1, 1):
        p.box("plate", (x - 0.77 * w, x + 0.77 * w), (y1 + 0.07 * d, y1 + 0.2 * d), (z + s * 0.27 * h - 0.055 * h, z + s * 0.27 * h + 0.055 * h), 0, skip="lr")


def thrust_block(size, solids):
    p, length = Part("block"), -min(low[1] for _, low, _, _ in solids)
    for name, low, high, faces in solids:
        if -high[1] < COLLAR[size]:
            p.keep(name, faces)
        elif name == "metal":
            x, z = (low[0] + high[0]) / 2, (low[2] + high[2]) / 2
            slot_nozzle(p, x, z, (high[0] - low[0]) / 2, (high[2] - low[2]) / 2, -high[1], length, "emit_a@high")
    return p


#: The small main engines are as long outside the hull as they are wide (owner, 2026-12-24): one of them alone is
#: often all that a small ship has. `marks` push the body of today together, `body` is where it ends (today),
#: `nozzle` the new one: x of its middle, half width, half height (none: round), from, to. The stands of the shops
#: take no part wider than 1.15 m.
SHORT = {
    "thrust-block": dict(
        marks=[(0, 0), (-0.173, -0.12), (-0.437, -0.28), (-1.49, -0.84), (-1.76, -1.0)], body=-1.75, across=1.14, nozzle=(0, 0.57, 0.5, 0.98, 1.42), lamp="emit_a@high"
    ),
    "ion-drive": dict(
        marks=[(0, 0), (-0.201, -0.12), (-0.506, -0.28), (-1.73, -0.86), (-2.03, -1.02)], body=-2.03, across=1.0, nozzle=(0, 0.5, None, 0.98, 1.42), lamp="emit_a@high"
    ),
    "ion-drive.salvaged": dict(
        marks=[(0, 0), (-0.201, -0.12), (-0.506, -0.28), (-1.73, -0.86), (-2.03, -1.02), (-2.14, -1.12)], body=-2.14, across=1.0, nozzle=(-0.05, 0.45, None, 0.98, 1.42), lamp="emit_b@high"
    ),
    "resonance-drive.aurelian": dict(
        marks=[(0, 0), (-0.137, -0.1), (-0.345, -0.24), (-1.7, -1.08)], body=-1.7, across=1.0, neck=-1.19, nozzle=(0, 0.5, None, 0.81, 1.42), lamp="emit_a@high"
    ),
}

def exits(kind):
    """Where the exhaust of a small engine leaves, as in the pins of the kit: x, y, z, radius."""
    x, w, h, _, end = SHORT[kind]["nozzle"]
    return [[x, -end, 0.0, round(0.95 * (h or w), 3)]]


def bell(p, x, r, start, end, lamp, rim, sides=12):
    """A wide round nozzle that is open and lit inside, with studs round its rim."""
    d = end - start
    out = r / cos(pi / sides)
    ring = lambda k: [(x + k * out * cos(pi * (2 * i + 1) / sides), k * out * sin(pi * (2 * i + 1) / sides)) for i in range(sides)]

    def turn(rows):
        for (slot, a, ya), (_, b, yb) in zip(rows, rows[1:]):
            a, b = ring(a), ring(b)
            for i in range(sides):
                j = (i + 1) % sides
                p.face(slot, [(a[i][0], -start - ya * d, a[i][1]), (a[j][0], -start - ya * d, a[j][1]), (b[j][0], -start - yb * d, b[j][1]), (b[i][0], -start - yb * d, b[i][1])][::-1])

    turn(
        [
            ("dark", 0.74, 0),
            ("secondary", 0.74, 0.16),
            ("secondary", 0.9, 0.2),
            (rim, 0.9, 0.34),
            (rim, 1, 0.4),
            (rim, 1, 0.56),
            ("dark", 0.95, 0.6),
            ("primary", 0.95, 0.78),
            ("primary", 1, 0.83),
            ("primary", 1, 0.95),
            ("primary", 0.96, 1),
            ("plate", 0.84, 1),
            ("dark", 0.8, 0.9),
            ("blue", 0.72, 0.8),
            (lamp, 0.62, 0.76),
            ("trim", 0.5, 0.7),
            ("blue", 0.42, 0.72),
            ("", 0.3, 0.68),
        ]
    )
    p.face("emit_w@mid", [(a, -start - 0.68 * d, b) for a, b in ring(0.3)])
    for i in range(8):
        a, k = pi * i / 4, 0.035 if i % 2 else 0.045
        u, v = x + (r - k) * cos(a), (r - k) * sin(a)
        p.box("secondary" if i % 2 else "metal", (u - k, u + k), (-start - 0.82 * d, -start - 0.58 * d), (v - k, v + k), 0, skip="fb")


def vanes(p, x, r, start, end):
    """Four bars that hold the core of a round nozzle."""
    d, a, b = end - start, 0.46 * r, 0.88 * r
    y = (-start - 0.94 * d, -start - 0.76 * d)
    for s in (-1, 1):
        lo, hi = sorted((s * a, s * b))
        p.box("plate", (x + lo, x + hi), y, (-0.028, 0.028), 0, skip="lr")
        p.box("plate", (x - 0.028, x + 0.028), y, (lo, hi), 0, skip="du")


def cowl_marks(p, w, h, start, end):
    """Plates on top of the wide cowl and a mark in the third colour on each side of it."""
    d = end - start
    y = (-start - 0.88 * d, -start - 0.62 * d)
    for s in (-1, 1):
        lo, hi = sorted((s * (w - 0.02), s * w))
        p.box("accent", (lo, hi), y, (-0.24, 0.24), 0, skip="r" if s < 0 else "l")
        p.box("plate", (s * 0.24 - 0.17, s * 0.24 + 0.17), y, (h - 0.02, h), 0, skip="d")


def short(kind, solids):
    """A small main engine: the body of today pushed together, with one wide nozzle that fills its back."""
    how = SHORT[kind]
    p, (x, w, h, start, end) = Part("block"), how["nozzle"]
    for name, low, high, faces in solids:
        # A round barrel behind `neck` belongs to the old nozzle, a rib does not.
        if low[1] >= how["body"] and not (high[1] < how.get("neck", -9) and len(faces) > 40 and high[0] - low[0] > 0.6):
            p.keep(name, list(pressed(faces, how["marks"], how["across"])))
    if h:
        slot_nozzle(p, x, 0, w - 0.02, h - 0.02, start, end, how["lamp"], "secondary")
        cowl_marks(p, w, h, start, end)
    else:
        bell(p, x, w, start, end, how["lamp"], "orange" if "salvaged" in kind else "accent")
        if kind == "ion-drive":
            vanes(p, x, w, start, end)
    return p
