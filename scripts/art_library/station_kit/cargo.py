"""The large cargo bay: a mouth that freighters stop in front of, and the tractor beams that unload them.

Pieces on the mouth have their origin on the wall line at the deck's floor height and look to -Y, away from the
station. The mouth is any width; `cargoBay` in packages/render/src/station-kit/cargo-bay.ts says what goes where.
Everything above the floor stays outside the wall line, so a deck may lie over the bay. Emitters look like the ship's tractor projector: claws round a cyan lens. Their working light, the strobes and the
approach lamps are in the `.signal` part: leave it out and the piece is idle. Only these bays have approach lights;
collars and liner gates have none."""

from math import atan2, cos, pi, sin

from docks import beam, hazard
from hull import PALE, skin
from mathutils import Vector
from structure import GRAPHITE, STEEL, octagon, piece

DOWN = pi / 2  # tilt that turns a lathe's axis to -Y
HEAD, LOW = 6.4, 5.0  # top and underside of the header


# ---- tractor beam ---------------------------------------------------------------------------------------
@piece("dock.tractor.head", (2, 2, 2), "Tractor beam emitter: claws round a cyan lens. It is mounted at the origin and pulls along -Y", ("light",))
def _(p):
    with p.at(0, 0, 0, 0, DOWN):
        p.lathe("secondary", [(0.0, 0.0), (0.50, 0.0), (0.58, 0.08), (0.58, 0.42), (0.48, 0.52)], (0, 0), 14, sharp=0.4)
        p.lathe("primary", [(0.48, 0.50), (0.74, 0.62), (0.84, 0.84), (0.84, 1.18), (0.76, 1.30)], (0, 0), 14, shade=PALE * 1.15, sharp=0.35)
        p.lathe("accent", [(0.845, 0.92), (0.855, 0.94), (0.855, 1.06), (0.845, 1.08)], (0, 0), 14, sharp=0.4)
        p.lathe("metal", [(0.76, 1.30), (0.64, 1.32), (0.50, 1.12)], (0, 0), 14, shade=STEEL, sharp=0.4)
        p.lathe("dark", [(0.50, 1.12), (0.28, 1.04), (0.0, 1.04)], (0, 0), 14, sharp=0.4)
        p.lathe("beam", [(0.24, 1.05), (0.20, 1.16), (0.0, 1.20)], (0, 0), 12, shade=0.05, sharp=0.6)
        for i in range(6):
            with p.at(0, 0, 0, i * pi / 3):
                p.prism("trim", [(0.66, 0.70), (0.98, 0.92), (0.98, 1.44), (0.74, 1.86), (0.62, 1.86), (0.78, 1.36), (0.78, 1.05)], -0.13, 0.13, "y", 0.03, 1)
                p.prism("primary", [(0.975, 0.98), (1.02, 1.02), (1.02, 1.36), (0.975, 1.42)], -0.08, 0.08, "y", 0, 1, PALE * 1.25)
                p.prism("beam", [(0.755, 1.10), (0.775, 1.10), (0.775, 1.38), (0.70, 1.60), (0.68, 1.60), (0.755, 1.36)], -0.035, 0.035, "y", 0, 1, 0.05)
        with p.signal():
            p.lathe("beam", [(0.31, 1.06), (0.27, 1.21), (0.12, 1.27), (0.0, 1.28)], (0, 0), 12, sharp=0.6)
            p.lathe("beam", [(0.61, 1.33), (0.63, 1.37), (0.69, 1.37), (0.71, 1.33)], (0, 0), 14, sharp=0.6)
            for i in range(6):
                with p.at(0, 0, 0, i * pi / 3):
                    p.prism("beam", [(0.74, 1.10), (0.765, 1.10), (0.765, 1.38), (0.69, 1.62), (0.66, 1.62), (0.74, 1.36)], -0.045, 0.045, "y", 0)
    p.socket("beam", 0, -1.3, 0)
    p.light(0, -1.9, 0, "beam", 30, 0.4)


@piece("dock.tractor.yoke", (2, 2, 2), "Yoke that hangs an emitter under the header; it turns about its origin", ("light",))
def _(p):
    p.cylinder("secondary", (0, 0), 0.52, (-0.22, 0), 14, 0.03)
    p.cylinder("yellow", (0, 0), 0.53, (-0.30, -0.22), 14, 0.01)
    p.box("secondary", (-1.24, 1.24), (-0.26, 0.26), (-0.54, -0.28), 0.04)
    for m in (-1, 1):
        a, b = sorted((m * 1.10, m * 1.32))
        p.prism("primary", [(-0.24, -0.34), (0.24, -0.34), (0.20, -1.28), (0.0, -1.50), (-0.20, -1.28)], a, b, "x", 0.03, 1, PALE)
        p.tube("metal", [(m * 0.80, 0, -1.22), (m * 1.38, 0, -1.22)], 0.13, 10, shade=STEEL)
    p.socket("emitter", 0, 0.62, -1.22, tilt=-0.30)


for side, m in (("l", 1), ("r", -1)):

    @piece(f"dock.tractor.arm.{side}", (3, 9, 3), "Boom that carries an emitter 8 m out from the mouth, " + ("left end" if m > 0 else "right end"), ("light",))
    def _(p, m=m):
        # Foot, a tapering lattice boom and an elbow; the emitter looks back across the mouth.
        p.prism("secondary", octagon(-0.95, -0.95, 0.95, 0.95, 0.34), -0.6, 0.35, "z", 0.06, 1)
        p.prism("primary", octagon(-0.66, -0.66, 0.66, 0.66, 0.24), 0.33, 0.62, "z", 0.04, 1, PALE)
        for x in (-0.42, 0.42):
            beam(p, "secondary", (x, -0.6, 0.0), (x, -8.0, 0.0), 0.20)
        for i in range(6):
            y = -0.9 - i * 1.18
            s = 1 if i % 2 else -1
            p.tube("metal", [(-0.42 * s, y, 0.0), (0.42 * s, y - 1.1, 0.0)], 0.05, 5, caps=False, shade=STEEL)
            p.box("secondary", (-0.42, 0.42), (y - 0.06, y + 0.06), (-0.07, 0.07), 0, skip="lr")
        p.tube("secondary", [(0, 0.1, 1.6), (0, -4.2, 0.30), (0, -4.4, 0.05)], 0.08, 6)
        p.prism("yellow", [(-0.2, 0.3), (0.2, 0.3), (0.12, 1.75), (-0.12, 1.75)], -0.24, 0.24, "x", 0.03, 1)
        p.tube("trim", [(0.20 * m, -0.6, 0.16), (0.20 * m, -7.4, 0.16)], 0.045, 6, caps=False)
        hazard_ = [(-7.0, 0.108), (-7.9, 0.108)]
        for x in (-0.42, 0.42):
            p.box("yellow", (x - 0.105, x + 0.105), (hazard_[1][0], hazard_[0][0]), (-0.105, 0.105), 0, skip="fb")
        p.prism("secondary", octagon(-0.72, -8.72, 0.72, -7.28, 0.30), -0.34, 0.34, "z", 0.05, 1)
        p.cylinder("primary", (0, -8.0), 0.46, (0.32, 0.50), 14, 0.03, PALE)
        with p.signal():
            p.lathe("emit_b", [(0.16, 0.50), (0.16, 0.62), (0.08, 0.72), (0, 0.74)], (0, -8.0), 10, sharp=0.4)
        with p.at(0, -8.0, 0, m * 0.95):
            p.socket("emitter", 0, -0.55, 0, tilt=-0.12)
        p.light(0, -8.0, 1.1, "emit_b", 24, 0.4)


@piece("dock.tractor.beam", (2, 1, 2), "The beam at work, 1 m long and 1 m round: scale it to its load. Code moves the rings towards the emitter")
def _(p):
    # 0 is the lens, -Y the load; it opens from a quarter to the whole width.
    r = lambda t: 0.13 + 0.37 * t
    n = 14
    for i in range(n):
        a, b = 2 * pi * i / n, 2 * pi * (i + 1) / n
        q = [(r(0) * cos(a), 0, r(0) * sin(a)), (r(0) * cos(b), 0, r(0) * sin(b)), (r(1) * cos(b), -1, r(1) * sin(b)), (r(1) * cos(a), -1, r(1) * sin(a))]
        p.face("beam_glass", q)
        p.face("beam_glass", q[::-1])
    for t in (0.22, 0.50, 0.78, 0.99):
        for i in range(n):
            a, b = 2 * pi * i / n, 2 * pi * (i + 1) / n
            k = r(t)
            q = [(k * cos(a), -t, k * sin(a)), (k * cos(b), -t, k * sin(b)), ((k - 0.012) * cos(b), -t, (k - 0.012) * sin(b)), ((k - 0.012) * cos(a), -t, (k - 0.012) * sin(a))]
            p.face("beam", q)
            p.face("beam", q[::-1])


# ---- mouth ----------------------------------------------------------------------------------------------
for side, m in (("l", 1), ("r", -1)):

    @piece(f"dock.cargo.jamb.{side}", (3, 3, 6), "Armoured pier beside a cargo mouth, " + ("left end: the mouth is at +X" if m > 0 else "right end: the mouth is at -X") + ". Its cut corner holds an emitter", ("light",))
    def _(p, m=m):
        X = lambda x: x * m
        plan = lambda k: [(X(0.02 + k), 0.0), (X(2.98 - k), 0.0), (X(2.98 - k), -1.20 + k), (X(1.98 - k * 0.4), -2.20 + k), (X(0.32), -2.20 + k), (X(0.02 + k), -1.90 + k)]
        p.prism("secondary", plan(0), -0.5, 0.95, "z", 0.06, 1)
        p.prism("metal", plan(0.16), 0.90, 4.45, "z", 0, 1, GRAPHITE * 1.3, skip_ends="01")
        p.prism("secondary", plan(0), 4.40, HEAD, "z", 0.08, 1)
        a, b = sorted((X(0.30), X(1.84)))
        p.prism("primary", octagon(a, 1.05, b, 4.30, 0.16), -2.22, -2.02, "y", 0.05, 1, PALE * 1.12, skip_ends="1")
        hazard(p, a, b, 0.0, 0.82, -2.206, 0.5)
        p.box("accent", (a, b), (-2.232, -2.2), (3.42, 3.90), 0, skip="b")
        a, b = sorted((X(0.44), X(1.86)))
        p.prism("dark", octagon(a, 4.72, b, 6.08, 0.16), -2.215, -2.1, "y", 0, skip_ends="1")
        p.socket("sign.berth", X(1.15), -2.225, 5.40, [1.3, 1.2])
        # The mouth's own face: hazard edge and a light channel.
        with p.at(X(2.98), 0, 0, m * pi / 2):
            p.box("emit_b", (-0.85 * m - 0.06, -0.85 * m + 0.06), (-0.02, 0.06), (1.1, 4.2), 0.01, skip="b")
        # Seat of the emitter on the cut corner.
        with p.at(X(2.42), -1.64, 2.30, m * pi / 4):
            p.prism("primary", octagon(-0.62, -0.95, 0.62, 0.95, 0.22), -0.12, 0.10, "y", 0.04, 1, PALE, skip_ends="1")
            p.socket("emitter", 0, -0.12, 0, tilt=0.0)
        p.socket("arm", X(1.10), -0.70, HEAD + 0.60)
        p.socket("strobe", X(2.40), -1.15, HEAD)
        p.light(X(3.6), -0.6, 2.8, "emit_b", 60, 0.5)


@piece("dock.cargo.beam.4", (4, 2, 7), "Header over a cargo mouth, 5 m clear: work lamps, field line and a seat for a yoke. Hidden with the roofs", ("light",))
def _(p, n=4):
    q = [(-1.30, LOW), (-1.70, LOW + 0.40), (-1.70, HEAD - 0.35), (-1.35, HEAD), (-0.02, HEAD), (-0.02, LOW)]
    p.prism("secondary", q, 0, n, "x", 0, skip_ends="01")
    skin(p, "primary", 0.05, LOW + 0.46, n - 0.05, HEAD - 0.42, 1.76, 0.12, PALE * 1.1, 0.03, 1.66)
    p.box("accent", (0, n), (-1.772, -1.75), (LOW + 0.52, LOW + 0.68), 0, skip="lrb")
    for x in (0.55, 2.55):
        p.box("emit_b", (x, x + 0.9), (-1.05, -0.80), (LOW - 0.04, LOW), 0, skip="u")
        p.light(x + 0.45, -0.9, LOW - 0.4, "emit_b", 40, 0.5)
    p.box("beam", (0, n), (-0.10, 0.02), (LOW - 0.03, LOW), 0, skip="ulr", shade=0.4)
    p.cylinder("metal", (2, -0.40 - 0.30), 0.60, (LOW - 0.10, LOW + 0.02), 14, 0.02, STEEL)
    p.socket("yoke", 2, -0.70, LOW - 0.10)


@piece("dock.cargo.sill.4", (4, 3, 0), "Sill of a cargo mouth: broad hazard band, the field's slot and its status line", ("light",))
def _(p, n=4):
    p.box("metal", (0, n), (-2.10, 0.60), (-0.5, -0.004), 0, skip="lrd", shade=GRAPHITE)
    p.face("yellow", [(0, -2.05, 0), (n, -2.05, 0), (n, -1.05, 0), (0, -1.05, 0)])
    for i in range(4):
        p.face("dark", [(i + 0.04, -2.05, 0.004), (i + 0.54, -2.05, 0.004), (min(n, i + 1.0), -1.05, 0.004), (i + 0.50, -1.05, 0.004)])
    for y in (-0.22, 0.10):
        p.box("secondary", (0, n), (y, y + 0.12), (-0.05, 0.03), 0, skip="lrd")
    p.face("beam", [(0, -0.10, -0.002), (n, -0.10, -0.002), (n, 0.10, -0.002), (0, 0.10, -0.002)], shade=0.4)
    with p.signal():
        p.face("emit_b", [(0.15, -0.86, 0.004), (n - 0.15, -0.86, 0.004), (n - 0.15, -0.74, 0.004), (0.15, -0.74, 0.004)])


@piece("dock.cargo.field.4", (4, 0, 5), "Catch field across a cargo mouth: keeps the air in and stops a crate that swings")
def _(p, n=4):
    q = [(0, 0, 0.02), (n, 0, 0.02), (n, 0, LOW - 0.02), (0, 0, LOW - 0.02)]
    p.face("beam_glass", q)
    p.face("beam_glass", q[::-1])
    for i in range(n * 2):
        x = 0.25 + i * 0.5
        p.box("beam", (x - 0.008, x + 0.008), (-0.006, 0.006), (0.03, 0.10 + 0.22 * ((i * 5) % 4 + 1) / 4), 0, skip="d", shade=0.4)
    p.box("beam", (0, n), (-0.012, 0.012), (1.10, 1.13), 0, skip="lr", shade=0.4)


# ---- inside ----------------------------------------------------------------------------------------------
@piece("dock.cargo.pad.4", (4, 4, 0), "Landing zone for crates, 4 x 4 m: steel pad, yellow brackets, corner lamps that show where the next one lands", ("light",))
def _(p):
    p.face("dark", [(0, 0, -0.03), (4, 0, -0.03), (4, 4, -0.03), (0, 4, -0.03)])
    p.prism("metal", octagon(0.02, 0.02, 3.98, 3.98, 0.03), -0.03, 0, "z", 0.014, 1, GRAPHITE * 1.5, skip_ends="0")
    p.prism("metal", octagon(0.42, 0.42, 3.58, 3.58, 0.30), -0.02, 0.012, "z", 0.010, 1, STEEL * 0.62, skip_ends="0")
    # Cells of the cargo grid. One way lies a little over the other, or both share a plane where they cross.
    for i in range(1, 6):
        c = 0.5 + i * 0.5
        p.flat("dark", [(c - 0.008, 0.62), (c + 0.008, 0.62), (c + 0.008, 3.38), (c - 0.008, 3.38)], 0, 0, 0.014, "top")
        p.flat("dark", [(0.62, c - 0.008), (3.38, c - 0.008), (3.38, c + 0.008), (0.62, c + 0.008)], 0, 0, 0.0154, "top")
    for turn in range(4):
        with p.at(2, 2, 0, turn * pi / 2):
            p.flat("yellow", [(-1.86, -1.86), (-0.70, -1.86), (-0.70, -1.70), (-1.70, -1.70), (-1.70, -0.70), (-1.86, -0.70)], 0, 0, 0.006, "top")
            for i in range(2):
                p.flat("yellow", [(-0.40 + i * 0.45, -1.86), (-0.14 + i * 0.45, -1.86), (-0.14 + i * 0.45, -1.70), (-0.40 + i * 0.45, -1.70)], 0, 0, 0.006, "top")
            with p.signal():
                p.flat("emit_b", octagon(-1.60, -1.60, -1.36, -1.36, 0.06), 0, 0, 0.016, "top")
    p.socket("sign.floor", 2, 2, 0.016, [1.6, 1.6])


@piece("dock.cargo.booth", (4, 3, 3), "Operator's booth: leaning windows over the bay, desk with beam controls, seat. It looks to -Y; its door is at the back", ("light",))
def _(p):
    p.prism("secondary", octagon(0.0, 0.0, 4.0, 3.0, (0.5, 0.5, 0.05, 0.05)), 0, 0.22, "z", 0.03, 1, skip_ends="0")
    p.prism("metal", octagon(0.14, 0.14, 3.86, 2.86, (0.45, 0.45, 0.04, 0.04)), 0.20, 0.235, "z", 0, 1, STEEL * 0.6, skip_ends="0")
    low, top = octagon(0.10, 0.10, 3.90, 2.96, (0.48, 0.48, 0.03, 0.03)), octagon(-0.12, -0.22, 4.12, 2.96, (0.55, 0.55, 0.03, 0.03))
    for i in range(8):
        j = (i + 1) % 8
        a, b = Vector(low[i]), Vector(low[j])
        run = b - a
        if run.length < 0.1 or (a.y > 2.9 and b.y > 2.9):
            continue
        turn = atan2(run.y, run.x)
        with p.at(a.x, a.y, 0, turn):
            n = run.length
            p.box("secondary", (0, n), (-0.05, 0.05), (0.2, 1.12), 0, skip="lrd")
            p.prism("primary", octagon(0.06, 0.34, n - 0.06, 0.98, 0.08), -0.09, -0.04, "y", 0.015, 1, PALE * 1.3, skip_ends="1")
            p.box("yellow", (0, n), (-0.075, 0.075), (1.10, 1.17), 0, skip="lrd")
        c, d = Vector(top[i]), Vector(top[j])
        q = [(*a, 1.17), (*b, 1.17), (*d, 2.72), (*c, 2.72)]
        p.face("glass", q)
        p.face("glass", q[::-1])
        p.tube("secondary", [(*a, 1.1), (*c, 2.74)], 0.05, 6)
        p.tube("secondary", [(*c, 2.76), (*d, 2.76)], 0.075, 6)
    # Back wall with the doorway.
    for x0, x1 in ((0.05, 1.35), (2.65, 3.95)):
        p.box("secondary", (x0, x1), (2.86, 2.98), (0.2, 2.76), 0.02, skip="d")
        p.prism("primary", octagon(x0 + 0.08, 0.40, x1 - 0.08, 2.60, 0.10), 2.96, 3.02, "y", 0.015, 1, PALE * 1.3, skip_ends="0")
    p.box("secondary", (1.35, 2.65), (2.86, 2.98), (2.46, 2.76), 0.02)
    # Desk: two joysticks and three screens.
    p.prism("metal", [(0.42, 0.22), (0.42, 0.92), (0.95, 0.80), (0.95, 0.72), (0.70, 0.22)], 0.70, 3.30, "x", 0.02, 1, GRAPHITE * 1.6)
    for i in range(3):
        x = 0.98 + i * 0.80
        with p.at(x, 0.42, 1.20, 0, -0.22):
            p.box("dark", (-0.34, 0.34), (-0.03, 0.03), (-0.20, 0.24), 0.012)
            q = [(-0.30, 0.035, -0.16), (0.30, 0.035, -0.16), (0.30, 0.035, 0.20), (-0.30, 0.035, 0.20)]
            p.face("beam" if i == 1 else "emit_a", q[::-1], shade=1 if i == 1 else 0.4)
    for x in (1.55, 2.45):
        p.cylinder("dark", (x, 0.76), 0.05, (0.80, 0.98), 8, 0.01)
        p.cylinder("yellow", (x, 0.76), 0.065, (0.98, 1.04), 8, 0.01)
    p.cylinder("dark", (2.0, 1.55), 0.10, (0.22, 0.60), 8, 0)
    p.box("trim", (1.70, 2.30), (1.28, 1.84), (0.60, 0.74), 0.05)
    p.box("trim", (1.72, 2.28), (1.80, 1.94), (0.72, 1.42), 0.05)
    p.socket("operator", 2.0, 1.55, 0.74)
    p.socket("strobe", 3.72, 2.90, 2.80)
    p.light(2, 1.2, 2.3, "emit_b", 24, 0.4)


# ---- warning and approach ----------------------------------------------------------------------------------
@piece("dock.strobe", (1, 1, 1), "Hazard strobe: it turns while a beam works. Without its signal part it is off", ("light",))
def _(p):
    p.cylinder("secondary", (0, 0), 0.20, (0, 0.12), 12, 0.02)
    p.cylinder("dark", (0, 0), 0.15, (0.11, 0.17), 12, 0.01)
    p.lathe("emit_b", [(0.12, 0.17), (0.12, 0.32), (0.05, 0.41), (0, 0.42)], (0, 0), 12, shade=0.05, sharp=0.5)
    with p.signal():
        p.lathe("emit_b", [(0.135, 0.16), (0.135, 0.33), (0.06, 0.43), (0, 0.445)], (0, 0), 12, sharp=0.5)
    p.light(0, 0, 0.5, "emit_b", 40, 0.2)


@piece("dock.approach.bar", (8, 1, 2), "Approach light bar of a cargo bay: five lamps that run towards the mouth. It floats in the lane, its middle at the origin", ("light",))
def _(p):
    p.prism("secondary", [(-3.9, -0.16), (3.9, -0.16), (3.6, -0.46), (0.7, -0.62), (-0.7, -0.62), (-3.6, -0.46)], -0.22, 0.22, "y", 0.04, 1)
    p.prism("metal", octagon(-0.42, -1.35, 0.42, -0.55, 0.16), -0.30, 0.30, "y", 0.04, 1, STEEL * 0.8)
    p.box("yellow", (-3.9, 3.9), (-0.235, -0.215), (-0.34, -0.22), 0, skip="blr")
    for i in range(5):
        x = (i - 2) * 1.7
        p.cylinder("dark", (x, 0), 0.30, (-0.17, -0.06), 12, 0.02)
        with p.signal():
            p.lathe("emit_b", [(0.23, -0.07), (0.22, 0.02), (0.12, 0.09), (0, 0.11)], (x, 0), 12, sharp=0.5)
    p.light(0, 0, 1.2, "emit_b", 60, 0.6)
