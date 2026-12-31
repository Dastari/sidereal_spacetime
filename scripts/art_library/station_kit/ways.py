"""Stairs, lifts, hoists, scanner gates and airlock sides, in parts that fit any size a plan asks for.

A stair is laid step by step: code stretches one step to the plan's tread and riser, so feet meet it. A lift
is four posts, a side for each edge and a cabin of floor, sides and posts. `signal` parts change colour."""

from structure import G, GRAPHITE, STEEL, armour, both, grille, octagon, piece

TREAD, RISER = 0.36, 5 / 28  # the size a step is modelled at


# ---- stairs ------------------------------------------------------------------------------------------
for w in (1, 2, 3, 4):
    for lit in (False, True):

        @piece(f"stair.step.{'lit.' if lit else ''}{w}", (w, 0, 0), "One stair step; origin at its front edge, top at 0. Stretch it to the stair")
        def _(p, w=w, lit=lit):
            x = (0.10, w - 0.10)
            p.box("metal", x, (-0.015, TREAD + 0.01), (-0.05, 0), 0.012, 1, G * 1.15, skip="lr")
            p.box("metal", x, (0.02, TREAD + 0.02), (-RISER - 0.03, -0.05), 0, skip="lrub", shade=GRAPHITE * 0.7)
            p.box("primary", (x[0] + 0.02, x[1] - 0.02), (-0.012, 0.035), (-0.004, 0.003), 0, skip="dlrb", shade=0.8)
            if lit:
                p.box("emit_b", (x[0] + 0.12, x[1] - 0.12), (0.004, 0.02), (-0.105, -0.075), 0, skip="lrb", shade=0.4)


def slanted(p, slot, y0, y1, lo, hi, x0, x1, shade=1.0, ends=False):
    """A bar that climbs one riser per tread: any stretch keeps it straight. lo, hi are heights at y=0."""
    k = RISER / TREAD
    q = [(y0, lo + k * y0), (y1, lo + k * y1), (y1, hi + k * y1), (y0, hi + k * y0)]
    P = lambda x: [(x, y, z) for y, z in q]
    a, b = P(x0), P(x1)
    p.face(slot, a[::-1], shade=shade)
    p.face(slot, b, shade=shade)
    p.face(slot, [a[3], a[2], b[2], b[3]][::-1], shade=shade)
    p.face(slot, [a[0], a[1], b[1], b[0]], shade=shade)
    if ends:
        p.face(slot, [a[0], b[0], b[3], a[3]], shade=shade)
        p.face(slot, [a[1], a[2], b[2], b[1]], shade=shade)


for name, note in (("stair.side", "Side of one step: stringer, glass and lit handrail"), ("stair.side.low", "Side of one step for the near side of the camera: stringer only")):

    @piece(name, (0, 0, 1), note + ". Runs along +Y, centred on X=0")
    def _(p, low=name.endswith("low")):
        slanted(p, "primary", 0, TREAD, -0.42, 0.10, -0.075, 0.075)
        slanted(p, "metal", 0, TREAD, -0.42, -0.30, -0.085, 0.085, STEEL * 0.72)
        slanted(p, "accent", 0, TREAD, -0.27, -0.21, -0.080, 0.080)
        if low:
            return
        slanted(p, "secondary", 0, TREAD, 1.00, 1.08, -0.05, 0.05)
        slanted(p, "emit_b", 0, TREAD, 0.984, 1.00, -0.012, 0.012)
        k = RISER / TREAD
        q = [(0, 0, 0.10), (0, TREAD, 0.10 + RISER), (0, TREAD, 0.98 + RISER), (0, 0, 0.98)]
        p.face("glass", q)
        p.face("glass", q[::-1])


@piece("stair.side.post", (0, 0, 1), "Baluster: one every fourth step")
def _(p):
    p.box("primary", (-0.045, 0.045), (-0.05, 0.05), (0.08, 1.02), 0.012, skip="ud")


@piece("stair.newel", (0, 0, 1), "Post at the foot and the head of a stair side", ("light",))
def _(p):
    p.box("secondary", (-0.11, 0.11), (-0.11, 0.11), (0, 1.16), 0.03, 1, skip="d")
    p.box("metal", (-0.125, 0.125), (-0.125, 0.125), (0, 0.22), 0.02, skip="d", shade=STEEL * 0.72)
    p.box("emit_b", (-0.116, 0.116), (-0.116, 0.116), (0.92, 0.96), 0, skip="ud")


# ---- lifts -------------------------------------------------------------------------------------------
STOREY = 5.0
for name, h in (("lift.post", STOREY), ("lift.post.low", 1.1)):

    @piece(name, (0, 0, h), "Shaft post of one storey" if h > 2 else "Cut shaft post")
    def _(p, h=h):
        p.prism("primary", octagon(-0.13, -0.13, 0.13, 0.13, 0.045), 0.26, h, "z", 0, 1, skip_ends="0" if h < 2 else "01")
        p.prism("metal", octagon(-0.15, -0.15, 0.15, 0.15, 0.05), 0, 0.26, "z", 0.015, 1, STEEL * 0.72, skip_ends="0")
        if h > 2:
            p.prism("accent", octagon(-0.136, -0.136, 0.136, 0.136, 0.047), 1.02, 1.12, "z", 0, 1, skip_ends="01")
            p.prism("secondary", octagon(-0.15, -0.15, 0.15, 0.15, 0.05), 3.3, 3.75, "z", 0.02, 1)
            p.prism("secondary", octagon(-0.15, -0.15, 0.15, 0.15, 0.05), 4.72, 5.0, "z", 0.02, 1)


for n in (1, 2, 4):
    for low in (False, True):

        @piece(f"lift.pane.{'low.' if low else ''}{n}", (n, 0, 1.1 if low else STOREY), "Closed side of a lift shaft: glass between bands" + (", cut" if low else ""))
        def _(p, n=n, low=low):
            p.box("metal", (0, n), (-0.08, 0.08), (0, 0.26), 0.012, skip="lrd", shade=STEEL * 0.72)
            bands = ((0.98, 1.10),) if low else ((3.3, 3.75), (4.72, 5.0))
            for a, b in bands:
                p.box("secondary", (0, n), (-0.09, 0.09), (a, b), 0.02, skip="lr")
            tops = [0.26] + [v for band in bands for v in band]
            for a, b in zip(tops[::2], tops[1::2]):
                p.face("glass", [(0, 0, a), (n, 0, a), (n, 0, b), (0, 0, b)])
                p.face("glass", [(n, 0, a), (0, 0, a), (0, 0, b), (n, 0, b)])
            if not low:
                for s in both(p, n):
                    p.box("emit_a", (0, n), (-0.10, -0.088), (3.36, 3.40), 0, skip="lrb")


for goods, w, head in ((False, 2.4, 2.75), (True, 5.0, 3.05)):
    kind = "goods" if goods else "glass"

    @piece(f"lift.door.{kind}", (w, 0, STOREY), f"Landing door frame, clear width {w} m; origin in the middle of the door. Stretch it to the plan", ("light",))
    def _(p, w=w, head=head, goods=goods):
        hw = w / 2
        p.amber = goods
        for s in both(p, 0):
            for m in (-1, 1):
                X = lambda a, b: tuple(sorted((m * a, m * b)))
                p.box("metal", X(hw, hw + 0.22), (-0.16, 0), (0, head + 0.12), 0.02, skip="db", shade=GRAPHITE)
                a, b = X(hw + 0.03, hw + 0.19)
                armour(p, "primary", a, 1.2, b, head, 0.03, -0.15, -0.185, 0.012, 1)
                armour(p, "metal", a, 0.10, b, 1.02, 0.03, -0.15, -0.185, 0.012, 1, STEEL * 0.72)
                with p.signal():
                    p.box("emit_b", X(hw + 0.005, hw + 0.03), (-0.172, -0.15), (0.12, head), 0, skip="b")
            p.prism("secondary", octagon(-hw - 0.24, head + 0.10, hw + 0.24, head + 0.62, (0.05, 0.05, 0.14, 0.14)), -0.21, 0, "y", 0.02, 1, skip_ends="1")
            p.plate("dark", -hw + 0.1, head + 0.18, hw - 0.1, head + 0.52, -0.212, 0.05)
            if s == 0:
                p.socket("sign.lift", 0, -0.215, head + 0.35, [round(w - 0.3, 2), 0.32])
            if goods:
                for i in range(int(w / 0.5)):
                    a = -hw + 0.06 + i * 0.5
                    p.flat("accent", [(a, head + 0.03), (a + 0.22, head + 0.03), (a + 0.28, head + 0.09), (a + 0.06, head + 0.09)], 0, -0.165, 0)
        p.box("metal", (-hw, hw), (-0.16, 0.16), (0, 0.01), 0, skip="d", shade=STEEL)

    @piece(f"lift.door.{kind}.low", (w, 0, 1.1), "Cut landing door frame")
    def _(p, w=w):
        for m in (-1, 1):
            X = tuple(sorted((m * w / 2, m * (w / 2 + 0.22))))
            p.box("metal", X, (-0.17, 0.17), (0, 1.0), 0.02, skip="d", shade=STEEL * 0.6)
            p.box("secondary", X, (-0.18, 0.18), (1.0, 1.1), 0.015)

    @piece(f"leaf.lift.{kind}", (w / 2, 0, head), "One lift door panel, from the meeting edge at X=0; stretch it to half the door")
    def _(p, w=w / 2, h=head, goods=goods):
        p.box("metal", (0, w), (-0.03, 0.03), (0.02, 0.20), 0.008, skip="d")
        p.box("metal", (0, w), (-0.03, 0.03), (h - 0.12, h), 0.008)
        for x in (0.0, w - 0.07):
            p.box("metal", (x, x + 0.07), (-0.03, 0.03), (0.02, h), 0.008)
        if goods:
            for s in both(p, w):
                for i in range(4):
                    z = 0.24 + i * (h - 0.4) / 4
                    armour(p, "metal", 0.09, z, w - 0.09, z + (h - 0.4) / 4 - 0.05, 0.05, 0, -0.028, 0.008, 1, STEEL * (1.2 if i % 2 else 0.95))
                p.box("accent", (0.07, w - 0.07), (-0.034, -0.02), (1.15, 1.26), 0, skip="lrb")
        else:
            for q in ([(0.07, 0, 0.2), (w - 0.07, 0, 0.2), (w - 0.07, 0, h - 0.12), (0.07, 0, h - 0.12)],):
                p.face("glass.armoured", q)
                p.face("glass.armoured", q[::-1])
            p.box("accent", (0.07, w - 0.07), (-0.006, 0.006), (1.04, 1.11), 0, skip="lr")


for n in (2, 4, 6):

    @piece(f"cab.floor.{n}", (n, n, 0), "Lift cabin floor, origin in the middle; stretch it to the shaft less 0.32 m", ("light",))
    def _(p, n=n):
        h = n / 2
        p.box("secondary", (-h, h), (-h, h), (-0.20, -0.005), 0.02, skip="")
        p.prism("metal", octagon(-h + 0.10, -h + 0.10, h - 0.10, h - 0.10, 0.14), -0.02, 0.012, "z", 0.006, 1, G * (0.7 if n == 6 else 1.3), skip_ends="0")
        # Ribbed steel in four fields round a middle plate with the signs for up and down.
        r, gap = h - 0.42, min(0.42, h * 0.3)
        for sx in (-1, 1):
            for sy in (-1, 1):
                x0, x1 = sorted((sx * (gap + 0.05), sx * r))
                y0, y1 = sorted((sy * 0.04, sy * r))
                p.box("metal", (x0, x1), (y0, y1), (0.008, 0.02), 0.006, skip="d", shade=G * (0.5 if n == 6 else 0.85))
                k = max(3, round((y1 - y0) / 0.16))
                for i in range(k):
                    y = y0 + (i + 0.5) * (y1 - y0) / k
                    p.box("metal", (x0 + 0.05, x1 - 0.05), (y - 0.028, y + 0.028), (0.018, 0.034), 0 if n == 6 else 0.008, skip="d", shade=G * (1.4 if n == 6 else 2.4))
        p.prism("dark", octagon(-gap, -gap * 1.7, gap, gap * 1.7, 0.1), 0.008, 0.024, "z", 0.006, 1, skip_ends="0")
        for s in (-1, 1):
            a, b, c = gap * 0.62, gap * 0.28, gap * 1.18
            q = [(-a, s * b), (a, s * b), (0, s * c)]
            p.flat("yellow" if n == 6 else "emit_b", q, 0, 0, 0.0265, "top", 0.4)
        # Light ring set into the floor.
        out, inn = octagon(-h + 0.24, -h + 0.24, h - 0.24, h - 0.24, 0.12), octagon(-h + 0.29, -h + 0.29, h - 0.29, h - 0.29, 0.10)
        for i in range(8):
            j = (i + 1) % 8
            p.flat("emit_b" if n < 6 else "yellow", [out[i], out[j], inn[j], inn[i]], 0, 0, 0.015, "top", 0.4)


for n in (1, 2, 4):
    for high in (True, False):

        @piece(f"cab.side.{'' if high else 'low.'}{n}", (n, 0, 1.2 if high else 0.25), "Lift cabin side to rail height" if high else "Cut cabin side")
        def _(p, n=n, high=high):
            p.box("metal", (0, n), (-0.05, 0.05), (0, 0.22), 0.012, skip="lrd", shade=STEEL * 0.72)
            if not high:
                return
            for s in both(p, n):
                armour(p, "primary", 0.03, 0.26, n - 0.03, 1.0, 0.07, 0, -0.045, 0.012, 1)
            p.box("secondary", (0, n), (-0.06, 0.06), (1.05, 1.16), 0.02, skip="lr")
            p.box("emit_b", (0.08, n - 0.08), (-0.066, 0.066), (1.02, 1.05), 0, skip="lrud")


@piece("hoist.post", (0, 0, 2.3), "Corner post of a goods hoist")
def _(p):
    p.box("yellow", (-0.08, 0.08), (-0.08, 0.08), (0, 2.24), 0.02, 1, skip="d")
    p.box("dark", (-0.10, 0.10), (-0.10, 0.10), (0, 0.30), 0.015, skip="d")
    p.box("metal", (-0.09, 0.09), (-0.09, 0.09), (2.18, 2.30), 0.015, shade=STEEL)


for n in (1, 2):
    for open_ in (False, True):

        @piece(f"hoist.{'hatch' if open_ else 'side'}.{n}", (n, 0, 1.2), "Hoist serving hatch, counter high" if open_ else "Closed hoist side")
        def _(p, n=n, open_=open_):
            top = 0.8 if open_ else 1.15
            p.box("metal", (0, n), (-0.04, 0.04), (0, top), 0, skip="lrdu", shade=GRAPHITE)
            for s in both(p, n):
                armour(p, "metal", 0.09, 0.10, n - 0.09, top - 0.08, 0.06, -0.03, -0.055, 0.010, 1, STEEL * (0.72 if open_ else 1.0))
                if not open_:
                    grille(p, n / 2 - 0.25, 0.4, 0.5, 5, -0.055)
            p.box("yellow" if open_ else "secondary", (0, n), (-0.09, 0.09), (top - 0.05, top + 0.04), 0.015, skip="lr")


# ---- gates -------------------------------------------------------------------------------------------
@piece("gate.scan", (2, 2, 2.6), "Walk-through scanner, 1.2 m clear; origin in the middle on the floor. The signal part changes colour", ("light",))
def _(p):
    for m in (-1, 1):
        X = lambda a, b: tuple(sorted((m * a, m * b)))
        a, b = X(0.6, 1.1)
        p.prism("metal", octagon(a, -0.6, b, 0.6, 0.09), 0, 0.26, "z", 0.02, 1, STEEL * 0.72, skip_ends="0")
        p.prism("primary", octagon(a + 0.02, -0.57, b - 0.02, 0.57, 0.09), 0.26, 2.3, "z", 0.025, 1, skip_ends="0")
        p.prism("accent", octagon(a + 0.015, -0.575, b - 0.015, 0.575, 0.09), 1.02, 1.12, "z", 0, 1, skip_ends="01")
        # Inner face: a dark sensor panel with the light bars beside it.
        x0, x1 = X(0.585, 0.63)
        p.box("dark", (x0, x1), (-0.40, 0.40), (0.36, 2.12), 0.012, skip="r" if m > 0 else "l")
        with p.signal():
            for y in (-0.30, 0.24):
                x0, x1 = X(0.575, 0.60)
                p.box("emit_b", (x0, x1), (y, y + 0.06), (0.46, 2.02), 0, skip="r" if m > 0 else "l")
        for s in both(p, 0):
            c = m if s == 0 else -m
            a, b = sorted((c * 0.78, c * 0.92))
            p.box("dark", (a - 0.03, b + 0.03), (-0.585, -0.55), (1.22, 2.10), 0.01, skip="b")
            with p.signal():
                p.box("emit_b", (a, b), (-0.60, -0.58), (1.28, 2.04), 0, skip="b")
    p.prism("secondary", octagon(-1.14, 2.28, 1.14, 2.62, (0.05, 0.05, 0.14, 0.14)), -0.30, 0.30, "y", 0.025, 1)
    for s in both(p, 0):
        p.plate("dark", -0.55, 2.34, 0.55, 2.56, -0.302, 0.04)
        if s == 0:
            with p.signal():
                p.flat("emit_b", [(-0.10, 2.50), (-0.10, 2.47), (0, 2.38), (0.10, 2.47), (0.10, 2.50), (0, 2.41)][::-1][:3], 0, -0.305, 0)
                p.flat("emit_b", [(-0.10, 2.50), (0, 2.41), (0, 2.38), (-0.10, 2.47)], 0, -0.305, 0)
                p.flat("emit_b", [(0.10, 2.50), (0.10, 2.47), (0, 2.38), (0, 2.41)], 0, -0.305, 0)
    p.box("metal", (-0.6, 0.6), (-0.6, 0.6), (0, 0.006), 0, skip="dlr", shade=GRAPHITE)
    for y in (-0.45, -0.15, 0.15, 0.45):
        p.box("dark", (-0.5, 0.5), (y - 0.03, y + 0.03), (0.005, 0.008), 0, skip="d")


@piece("button.post", (0, 0, 1.2), "Call button beside a lift or blast door; the button changes colour", ("light",))
def _(p):
    p.prism("metal", octagon(-0.13, -0.10, 0.13, 0.10, 0.04), 0, 0.98, "z", 0.015, 1, STEEL * 0.72, skip_ends="0")
    with p.at(0, 0, 1.0, 0, 0.45):
        p.box("secondary", (-0.15, 0.15), (-0.12, 0.12), (-0.05, 0.07), 0.02)
        with p.signal():
            p.box("emit_b", (-0.07, 0.07), (-0.06, 0.06), (0.068, 0.09), 0.006, skip="d")


for n in (1, 2, 4):
    for low in (False, True):

        @piece(f"airlock.side.{'low.' if low else ''}{n}", (n, 0, 1.1 if low else 4), "Side of an airlock chamber: ribbed glass wall" + (", cut" if low else ""))
        def _(p, n=n, low=low):
            top = 1.1 if low else 4.0
            p.box("metal", (0, n), (-0.10, 0.10), (0, 0.36), 0.02, skip="lrd", shade=STEEL * 0.72)
            p.box("secondary", (0, n), (-0.12, 0.12), (0.94, 1.1) if low else (2.95, 4.0), 0.025, skip="lr")
            hi = 0.94 if low else 2.95
            for s in both(p, n):
                for i in range(n):
                    p.flat("accent", [(i + 0.30, 0.10), (i + 0.44, 0.10), (i + 0.58, 0.26), (i + 0.44, 0.26)], 0, -0.103, 0)
            q = [(0, 0, 0.36), (n, 0, 0.36), (n, 0, hi), (0, 0, hi)]
            p.face("glass.armoured", q)
            p.face("glass.armoured", q[::-1])
            for x in range(n):
                p.box("secondary", (x + 0.46, x + 0.54), (-0.09, 0.09), (0.36, hi), 0.015, skip="ud")

