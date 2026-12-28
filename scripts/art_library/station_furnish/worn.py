"""What walls and floors are made of where nobody looks after them (`StationRoom.mood`): bare rock between steel
ribs, old plates with some missing, and a floor patched from whatever was left over.

The renderer lays these itself (packages/render/src/station-furnish/worn.ts), as the kit's walls and floors.
Walls: the middle of the wall is y = 0 and the room lies at -Y. Floors: the top is z = 0, the middle at the origin."""

from random import Random

from forms import cut_rect, fillet, fitting, octagon

HIGH, LOW = 4.0, 1.1
ROCK_LIGHT = 1.1  # the paint is that of the stone outside, and rooms are darker than the sun
STAND = 0.165  # furniture stands from here on, so nothing low comes further


# ---- rock ----------------------------------------------------------------------------------------------
def rock_face(p, w, h, seed, step=0.5):
    """Broken rock: large flat facets, light on their upper edges. Both ends of every piece are the same."""
    end, inner = Random("rock-end"), Random(f"rock-{seed}-{w}-{h}")
    step = 1.0 if p.lod else step
    nx, nz = max(1, round(w / step)), max(2, round(h / step))
    grid = []
    for k in range(nz + 1):
        z = h * k / nz
        # Never further out than what stands before it or hangs on it.
        most = STAND
        a = 0.09 + end.random() * (most - 0.09)
        row = []
        for i in range(nx + 1):
            side = i in (0, nx)
            y = a if side else 0.03 + inner.random() * (most - 0.03)
            dx = 0 if side else (inner.random() - 0.5) * step * 0.6
            dz = 0 if k in (0, nz) or side else (inner.random() - 0.5) * step * 0.55
            row.append((-w / 2 + w * i / nx + dx, -y, z + dz))
        grid.append(row)
    for k in range(nz):
        for i in range(nx):
            a, b, c, d = grid[k][i], grid[k][i + 1], grid[k + 1][i + 1], grid[k + 1][i]
            parts = ((a, b, c), (a, c, d)) if inner.random() < 0.5 else ((a, b, d), (b, c, d))
            for t in parts:
                # What looks up is lighter: dust, and the light of the room.
                up = (t[0][1] - t[2][1]) * -1
                p.face("primary" if inner.random() < 0.8 else "secondary", list(t), shade=ROCK_LIGHT * (0.9 + 0.12 * inner.random() + max(-0.16, min(0.2, up))))
    top = grid[-1]
    for i in range(nx):
        a, b = top[i], top[i + 1]
        p.face("primary", [a, b, (b[0], 0, h), (a[0], 0, h)], shade=ROCK_LIGHT * (1.1 + 0.2 * inner.random()))


for w in (4, 2, 1):
    for h, name in ((HIGH, "worn.rock"), (LOW, "worn.rock.low")):
        for v in ("a", "b") if w > 1 else ("a",):

            @fitting(f"{name}.{w}.{v}", (w, 0.4, h), "Bare rock, as the drills left it", "worn", "den:rock")
            def _(p, w=w, h=h, v=v):
                with p.pin("den:rock"):
                    rock_face(p, w, h, v)
                rear(p, w, h)
                p.solid()


def rear(p, w, h):
    """The side that looks away from the room. Behind a wall that is cut low one would else see through it."""
    with p.pin("den:iron"):
        p.face("dark", [(w / 2, 0, 0), (-w / 2, 0, 0), (-w / 2, 0, h), (w / 2, 0, h)], shade=1.4)


def rib(p, h):
    """A steel rib that holds the rock: an old mine arch with bolts and a rusty foot."""
    with p.pin("den:iron"):
        p.box("primary", (-0.16, 0.16), (-0.27, -0.20), (0, h), 0.012, skip="d", shade=0.95)
        p.box("secondary", (-0.07, 0.07), (-0.21, 0), (0, h), 0, skip="db", shade=1.5)
        p.box("primary", (-0.16, 0.16), (-0.05, 0), (0, h), 0, skip="db", shade=0.7)
        p.box("trim", (-0.22, 0.22), (-0.29, 0), (0, 0.22), 0.015, skip="db", shade=0.8)
        for z in (0.5, 0.95, 1.9, 2.4, 3.3, 3.75):
            if z < h - 0.1:
                for x in (-0.11, 0.11):
                    p.cylinder_front("metal", x, z, 0.022, -0.27, 0.014, 6, 0.8)
        if h > 2:
            p.box("metal", (-0.19, 0.19), (-0.285, -0.18), (2.05, 2.2), 0.01, shade=0.7)


@fitting("worn.rib", (0.44, 0.4, HIGH), "Steel rib of the mine", "worn", "den:iron")
def _(p):
    rib(p, HIGH)
    p.solid()


@fitting("worn.rib.low", (0.44, 0.4, LOW), "Steel rib of the mine, cut low", "worn", "den:iron")
def _(p):
    rib(p, LOW)
    p.solid()


# ---- old plates ----------------------------------------------------------------------------------------
def rust(p, r, x0, z0, x1, z1, y, n=3):
    """Flat stains with ragged edges on a face at y."""
    with p.pin("den:iron"):
        for _ in range(n):
            cx, cz = r.uniform(x0 + 0.1, x1 - 0.1), r.uniform(z0 + 0.1, z1 - 0.1)
            rad = r.uniform(0.06, 0.16)
            pts = []
            for i in range(7):
                from math import cos, pi, sin

                q = rad * r.uniform(0.55, 1.2)
                pts.append((max(x0, min(x1, cx + q * cos(2 * pi * i / 7))), max(z0, min(z1, cz + q * 1.3 * sin(2 * pi * i / 7)))))
            p.flat("primary", pts, 0, y, 0, shade=r.uniform(0.6, 1.0))


def plates(p, w, h, seed):
    """Plates of the old company: some gone, some of another ship, what lies behind them open."""
    r = Random(f"plates-{seed}-{w}")
    p.box("dark", (-w / 2, w / 2), (-0.05, 0), (0, h), 0, skip="dlrb", shade=0.9)
    with p.pin("den:iron"):
        p.box("secondary", (-w / 2, w / 2), (-0.165, 0), (0, 0.12), 0, skip="dlrb", shade=1.3)
        p.box("metal", (-w / 2, w / 2), (-0.165, 0), (h - 0.08, h), 0, skip="lrb", shade=0.55)
    rows = ((0.13, 1.0),) if h < 2 else ((0.13, 1.05), (1.09, 2.35), (2.39, 3.9))
    for k, (z0, z1) in enumerate(rows):
        x = -w / 2
        while x < w / 2 - 0.01:
            n = min(w / 2 - x, r.choice((1.0, 1.0, 2.0)))
            a, b = x + 0.02, x + n - 0.02
            kind = r.random()
            if kind < 0.16 and h > 2 and k:  # gone: pipes and wires show
                with p.pin("den:iron"):
                    for j, slot in enumerate(("trim", "metal", "accent")):
                        z = z0 + 0.2 + j * 0.24
                        p.tube(slot, [(x, -0.09, z), (x + n, -0.09, z)], 0.045, 6, shade=0.8, caps=False)
                        for s in (0, 1):  # each goes on through a cheek of the opening
                            c = x + s * n
                            p.box("metal", (c - 0.05, c - 0.035) if s else (c + 0.035, c + 0.05), (-0.145, -0.04), (z - 0.065, z + 0.065), 0, skip="b", shade=0.6)
                    for lo, hi in ((x, x + 0.035), (x + n - 0.035, x + n)):
                        p.box("secondary", (lo, hi), (-0.15, 0), (z0, z1), 0, skip="b", shade=1.1)
                    # The wire that came down ends in the box somebody screwed on for it.
                    p.box("trim", (a + 0.34, a + 0.52), (-0.15, -0.04), (z0 + 0.02, z0 + 0.15), 0.01, skip="b", shade=0.8)
                    p.tube("secondary", fillet([(a + 0.2, -0.10, z1), (a + 0.24, -0.12, z0 + 0.6), (a + 0.42, -0.10, z0 + 0.4), (a + 0.42, -0.10, z0 + 0.1)], 0.1), 0.02, 5)
            else:
                pin, slot, shade = r.choice((("", "primary", 0.8), ("", "primary", 0.62), ("", "secondary", 1.5), ("den:iron", "primary", 0.7), ("den:iron", "trim", 0.8), ("den:iron", "metal", 0.55)))
                tilt = r.uniform(-0.02, 0.02) if h > 2 else 0
                with p.pin(pin), p.at(roll=tilt):
                    p.prism(slot, octagon(a, z0, b, z1, 0.05), -0.155 if r.random() < 0.8 else -0.135, -0.05, "y", 0.010, 1, shade * r.uniform(0.85, 1.1), "1")
                with p.fine():
                    rust(p, r, a, z0, b, z1, -0.1575, 1 + int(n))
                    with p.pin("den:iron"):
                        for cx in (a + 0.07, b - 0.07):
                            for cz in (z0 + 0.08, z1 - 0.08):
                                if r.random() < 0.8:
                                    p.cylinder_front("metal", cx, cz, 0.018, -0.155, 0.01, 6, 0.6)
                if kind > 0.86 and n > 0.9 and h > 2:  # a patch welded over it
                    c, d = (a + b) / 2 + r.uniform(-0.1, 0.1), (z0 + z1) / 2
                    with p.pin("den:iron"), p.at(c, 0, d, 0, 0, r.uniform(-0.2, 0.2)):
                        p.prism("trim", octagon(-0.3, -0.26, 0.3, 0.26, 0.04), -0.172, -0.15, "y", 0.008, 1, 0.75, "1")
                        for s in range(-3, 4):
                            p.plate("metal", s * 0.085 - 0.02, 0.265, s * 0.085 + 0.02, 0.285, -0.158, 0, shade=1.2)
            x += n


for w in (4, 2, 1):
    for h, name in ((HIGH, "worn.plate"), (LOW, "worn.plate.low")):
        for v in ("a", "b", "c") if w > 1 else ("a",):

            @fitting(f"{name}.{w}.{v}", (w, 0.4, h), "Old wall plates, some missing", "worn")
            def _(p, w=w, h=h, v=v):
                plates(p, w, h, v)
                rear(p, w, h)
                p.solid()


# ---- floors --------------------------------------------------------------------------------------------
DEEP = -0.13


def tread(p, r, w, d, pin, slot, shade):
    with p.pin(pin):
        p.prism(slot, cut_rect((-w / 2 + 0.012, w / 2 - 0.012), (-d / 2 + 0.012, d / 2 - 0.012), 0.04), -0.03, 0, "z", 0, 1, shade, "0")
        with p.fine():
            step = 0.2
            for i in range(int(w / step)):
                for j in range(int(d / step)):
                    if r.random() < 0.12:
                        continue  # worn away
                    x, y, s = -w / 2 + (i + 0.5) * step, -d / 2 + (j + 0.5) * step, 1 if (i + j) % 2 else -1
                    p.flat(slot, [(x - 0.052, y - 0.052 * s - 0.012), (x + 0.052, y + 0.052 * s - 0.012), (x + 0.052, y + 0.052 * s + 0.012), (x - 0.052, y - 0.052 * s + 0.012)], 0, 0, 0.002, "top", shade * 1.45)


def grime(p, r, w, d, oil=0.35):
    """What the broom never reached: black along the joints, thick in the corners, and oil here and there."""
    with p.fine(), p.pin("den:iron"):
        for turn, a, b in ((0, w, d), (1, d, w), (2, w, d), (3, d, w)):
            n = max(3, int(a * 3))
            pts = [(-a / 2 + 0.014, -b / 2 + 0.014), (a / 2 - 0.014, -b / 2 + 0.014)]
            for i in range(n, -1, -1):
                near = min(i, n - i) / n  # 0 in a corner
                pts.append((-a / 2 + 0.014 + (a - 0.028) * i / n, -b / 2 + 0.022 + r.uniform(0.0, 0.028) + (0.035 if near < 0.2 else 0.0)))
            with p.at(turn=turn * 1.5707963):
                for i in range(n):  # in strips, so that every one of them is convex
                    c, e = pts[2 + n - i], pts[2 + n - i - 1]
                    p.flat("dark", [(c[0], -b / 2 + 0.014), (e[0], -b / 2 + 0.014), e, c], 0, 0, 0.0035, "top", 2.6)
        if r.random() < oil:
            from math import cos, pi, sin

            x, y, k = r.uniform(-w / 4, w / 4), r.uniform(-d / 4, d / 4), r.uniform(0.16, 0.34)
            p.flat("dark", [(x + k * r.uniform(0.6, 1.1) * cos(2 * pi * i / 9), y + k * r.uniform(0.6, 1.1) * sin(2 * pi * i / 9)) for i in range(9)], 0, 0, 0.0052, "top", 0.9)


def gap(p, w, d):
    """The joint round a plate, and what is seen under a missing one."""
    with p.pin("den:iron"):
        p.plate("dark", -w / 2, -d / 2, w / 2, d / 2, -0.035, 0, "top", 0.6)


def tile(name, w, d, note):
    return fitting(f"worn.floor.{name}", (w, d, 0.04), note, "worn", "den:iron")


def sunk(p, r, n, slot, shade):
    """A plate that a load bent: one corner down, one edge up, its paint gone where boots go."""
    h = n / 2 - 0.012
    low = -0.028
    with p.pin("den:iron"):
        p.face(slot, [(-h, -h, low), (h, -h, 0), (h, h, 0.0)], shade=shade)
        p.face(slot, [(-h, -h, low), (h, h, 0.0), (-h, h, -0.006)], shade=shade * 0.8)
        with p.fine():
            for i in range(int(n * 5)):
                a, y = r.uniform(-h * 0.8, h * 0.5), r.uniform(-h * 0.7, h * 0.8)
                p.flat("metal", [(a, y), (a + r.uniform(0.15, 0.4), y + 0.02), (a + 0.3, y + 0.045), (a - 0.02, y + 0.03)], 0, 0, 0.0025, "top", 0.8)


KINDS = (("metal", 0.34), ("secondary", 1.35), ("primary", 0.34), ("trim", 0.36), ("metal", 0.26))
for v, (slot, shade) in enumerate(KINDS):
    for n in (1, 2):

        @tile(f"tread.{n}.{'abcde'[v]}", n, n, "Tread plate, worn smooth in places" if v < 4 else "Plate that a load bent")
        def _(p, n=n, v=v, slot=slot, shade=shade):
            r = Random(f"tread{n}{v}")
            gap(p, n, n)
            if v < 4:
                tread(p, r, n, n, "den:iron", slot, shade)
            else:
                sunk(p, r, n, slot, shade)
            grime(p, r, n, n, 0.0)
            p.solid()


@tile("long.a", 2, 1, "Old plate with the edge of a yellow line")
def _(p):
    r = Random("long")
    gap(p, 2, 1)
    with p.pin("den:iron"):
        p.prism("metal", cut_rect((-0.988, 0.988), (-0.488, 0.488), 0.05), -0.03, 0, "z", 0, 1, 0.5, "0")
        for x in (-0.9, -0.55, -0.32, 0.1, 0.62):
            p.plate("accent", x, -0.42, x + r.uniform(0.12, 0.3), -0.33, 0.005, 0, "top", r.uniform(0.3, 0.6))
        grime(p, r, 2, 1, 0)
        with p.fine():
            for x in (-0.92, 0.92):
                for y in (-0.42, 0.42):
                    p.cylinder("metal", (x, y), 0.022, (0, 0.006), 6, 0, 0.9)


@tile("weld.2", 2, 2, "Four offcuts welded into one plate")
def _(p):
    r = Random("weld")
    gap(p, 2, 2)
    cut = (0.18, -0.24)
    with p.pin("den:iron"):
        for i, (x0, x1, y0, y1) in enumerate(((-0.985, cut[0], -0.985, cut[1]), (cut[0], 0.985, -0.985, cut[1]), (-0.985, cut[0], cut[1], 0.985), (cut[0], 0.985, cut[1], 0.985))):
            slot, shade = (("metal", 0.5), ("primary", 0.6), ("secondary", 1.5), ("trim", 0.55))[i]
            p.prism(slot, [(x0, y0), (x1, y0), (x1, y1), (x0, y1)], -0.03, 0, "z", 0, 1, shade, "0")
        for k in range(24):
            a = -0.96 + k * 0.08
            p.plate("metal", a, cut[1] - 0.02, a + 0.055, cut[1] + 0.02, 0.003, 0, "top", r.uniform(0.8, 1.3))
            p.plate("metal", cut[0] - 0.02, a, cut[0] + 0.02, a + 0.055, 0.003, 0, "top", r.uniform(0.8, 1.3))


@tile("rubber.2", 2, 2, "Rubber matting over a bad place, screwed down at its corners and worn through to the plate")
def _(p):
    gap(p, 2, 2)
    r = Random("rubber")
    with p.pin("den:iron"):
        p.prism("metal", cut_rect((-0.988, 0.988), (-0.988, 0.988), 0.04), -0.03, 0, "z", 0, 1, 0.42, "0")
        p.prism("secondary", [(-0.88, -0.80), (0.70, -0.86), (0.90, -0.62), (0.86, 0.84), (-0.52, 0.88), (-0.86, 0.70)], 0.0, 0.012, "z", 0, 1, 1.9, "0")
        for i in range(10):
            y = -0.74 + i * 0.16
            p.plate("secondary", -0.80 + 0.03 * (i % 2), y, 0.80 - 0.04 * (i % 3), y + 0.06, 0.0135, 0, "top", 2.9)
        for x0, x1, y in ((-0.35, 0.3, -0.36), (-0.12, 0.42, -0.2), (-0.3, 0.16, -0.04), (0.1, 0.38, 0.12)):
            p.flat("metal", [(x0, y - 0.03), (x1 - 0.06, y - 0.036), (x1, y + 0.01), (x1 - 0.1, y + 0.032), (x0 + 0.05, y + 0.026)], 0, 0, 0.0145, "top", 0.62)
        with p.fine():
            for x, y in ((-0.78, -0.72), (0.74, -0.7), (0.76, 0.74), (-0.7, 0.72)):
                p.cylinder("metal", (x, y), 0.03, (0.012, 0.02), 6, 0, 0.9)
        grime(p, r, 2, 2, 0)


def grate(p, n, below):
    """Bars in a frame. Without anything below one looks through it."""
    with p.pin("den:iron"):
        for a, b, c, d in ((-n / 2, n / 2, -n / 2, -n / 2 + 0.05), (-n / 2, n / 2, n / 2 - 0.05, n / 2), (-n / 2, -n / 2 + 0.05, -n / 2 + 0.05, n / 2 - 0.05), (n / 2 - 0.05, n / 2, -n / 2 + 0.05, n / 2 - 0.05)):
            p.box("metal", (a, b), (c, d), (-0.05, 0), 0, skip="d", shade=0.6)
        step, thick = (0.16, 0.036) if p.lod else (0.1, 0.014)  # from afar fewer bars, and thick enough to be seen
        k = int((n - 0.1) / step)
        for i in range(1, k):
            x = -n / 2 + 0.05 + (n - 0.1) * i / k
            p.box("metal", (x - thick, x + thick), (-n / 2 + 0.05, n / 2 - 0.05), (-0.035, 0), 0, skip="dfb", shade=0.75)
        for y in (-n / 6, n / 6):
            p.box("metal", (-n / 2 + 0.05, n / 2 - 0.05), (y - 0.02, y + 0.02), (-0.045, -0.006), 0, skip="dlr", shade=0.5)
    if below:
        with p.pin("den:iron"):
            p.plate("dark", -n / 2, -n / 2, n / 2, n / 2, DEEP, 0, "top", 0.7)


@tile("open.1", 1, 1, "Grating that one looks through")
def _(p):
    grate(p, 1, False)


@tile("grate.1", 1, 1, "Grating over a duct")
def _(p):
    grate(p, 1, True)
    with p.pin("den:iron"):
        p.tube("trim", [(-0.5, 0.12, DEEP + 0.05), (0.5, 0.12, DEEP + 0.05)], 0.05, 6, caps=False)
        p.tube("primary", [(-0.5, -0.2, DEEP + 0.045), (0.5, -0.2, DEEP + 0.045)], 0.04, 6, caps=False)


@tile("lit.1", 1, 1, "Grating with a lamp left on under it")
def _(p):
    grate(p, 1, True)
    p.box("emit_b", (-0.32, 0.32), (-0.1, 0.1), (DEEP, DEEP + 0.05), 0, skip="d")
    p.light(0, 0, 0.12, "emit_b", 5, 0.2)


@tile("hole.1", 1, 1, "A plate is missing: pipes and cables, and a board nobody trusts")
def _(p):
    with p.pin("den:iron"):
        p.plate("dark", -0.5, -0.5, 0.5, 0.5, DEEP, 0, "top", 0.6)
        for x0, x1, y0, y1 in ((-0.5, 0.5, -0.5, -0.42), (-0.5, 0.5, 0.42, 0.5), (-0.5, -0.42, -0.42, 0.42), (0.42, 0.5, -0.42, 0.42)):
            p.box("metal", (x0, x1), (y0, y1), (DEEP, 0), 0, skip="d", shade=0.55)
        p.tube("primary", [(-0.42, -0.18, DEEP + 0.06), (0.42, -0.18, DEEP + 0.06)], 0.055, 7, caps=False)
        p.tube("accent", [(-0.42, 0.0, DEEP + 0.035), (0.42, 0.04, DEEP + 0.035)], 0.03, 6, shade=0.7, caps=False)
        p.tube("trim", fillet([(-0.42, 0.22, DEEP + 0.03), (0, 0.16, DEEP + 0.03), (0.42, 0.26, DEEP + 0.03)], 0.1), 0.025, 6, caps=False)
        with p.at(0.05, 0.05, 0, 0.12):
            p.box("trim", (-0.56, 0.56), (0.12, 0.32), (0.0, 0.018), 0, skip="d", shade=0.8)
