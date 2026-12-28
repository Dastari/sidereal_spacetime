"""Doors, portals, arches and glazed openings, in every width a plan can ask for.

A frame covers the opening from X=0 to X=w on the wall line. The clear way is the full plan width less
14 cm of jamb each side; the rest of the frame laps over the neighbouring wall. Leaves are separate pieces.
Two halves part in the middle; a half wider than 2 m is made of telescoping panels that stack beyond the
jamb, inside the next wall. `LEAVES[frame]` tells the game which panel stands where and how far it travels."""

from math import pi

from structure import GRAPHITE, H, STEEL, armour, bar_lamp, bolts, both, grille, jamb_lamp, octagon, piece

IN, OUT = 0.14, 0.24  # jamb inside the opening and its lap over the wall
STYLES = {
    # widths, half depth, clear height, chamfer, lamps, words
    "sliding": dict(w=(2, 3, 4, 6, 8, 12), d=0.30, head=3.05, cut=0.26, note="Public sliding door"),
    "glass": dict(w=(2, 3, 4), d=0.26, head=3.05, cut=0.20, note="Glass shop door"),
    "staff": dict(w=(1, 2, 4), d=0.22, head=2.75, cut=0.12, note="Staff door: plain, no public header"),
    "cargo": dict(w=(4, 6, 8, 12), d=0.42, head=3.35, cut=0.40, note="Freight door: deep frame with buffers"),
    "blast": dict(w=(4, 6), d=0.48, head=3.05, cut=0.45, note="Blast door: thick frame and locking lugs"),
    "airlock": dict(w=(2, 3, 4), d=0.44, head=2.85, cut=0.42, note="Airlock door: round-shouldered frame with a seal"),
    "arch": dict(w=(2, 3, 4, 6, 8, 12, 16), d=0.38, head=3.25, cut=0.50, note="Open portal between streets"),
}
LEAVES = {}


def panels(w):
    """Panels in one half: as few as possible, none wider than 2 m."""
    if w == 1:
        return 1, 0.5
    n = 1
    while w / 2 / n > 2:
        n += 1
    return n, w / 2 / n


def spans(w):
    """Light bars and header plates repeat about every 2 to 3 m over the opening."""
    n = max(1, round(w / 3))
    return [(w * i / n, w * (i + 1) / n) for i in range(n)]


def half_of(p, w, one):
    """Both faces of a frame, or only the one that looks to -Y."""
    if not one:
        yield from both(p, w)
        return
    yield 0


def frame(p, kind, w, d, head, cut, one=False, **_):
    """`one`: only the half from the wall line towards -Y, for a room that draws its own side."""
    back = 0.0 if one else d
    core = GRAPHITE * (1.0 if kind in ("staff", "glass") else 0.85)
    # Chamfered arch in two halves: one mould for every width.
    # Without rims the far version would end in the planes of the plates before it, and flicker.
    side = -OUT + 0.006 * p.lod
    half = [(side, 0), (IN, 0), (IN, head - cut), (IN + cut, head), (w / 2, head), (w / 2, H - 0.12), (side, H - 0.12)]
    for pts in (half, [(w - x, z) for x, z in half]):
        p.prism("metal", pts, -d + 0.06, 0.0 if one else d - 0.06, "y", 0.03, 2, core, skip_ends="1" if one else "")
    heavy = kind in ("cargo", "blast", "arch", "airlock")
    p.amber = heavy and kind != "arch"
    for s in half_of(p, w, one):
        for m in (0, 1):
            X = (lambda a, b: (w - b, w - a)) if m else (lambda a, b: (a, b))
            c = (0.10, 0.03, 0.03, 0.10) if not m else (0.03, 0.10, 0.10, 0.03)
            a, b = X(-OUT, 0.04)
            armour(p, "metal", a, 0.10, b, 1.05, c, -d + 0.08, -d, 0.025, shade=STEEL * 0.72)
            armour(p, "primary", a, 1.22, b, head - 0.10, c, -d + 0.08, -d, 0.03)
            p.box("accent", (a, b), (-d + 0.012, -d + 0.08), (1.08, 1.19), 0.01, skip="b")
            bolts(p, [((a + b) / 2, 1.36), ((a + b) / 2, head - 0.24)], -d, 0.02, shade=0.4)
            if kind in ("cargo", "blast") and one:
                x0, x1 = X(-OUT + 0.02, IN - 0.10)
                for i in range(5):
                    z = 1.45 + i * 0.28
                    p.flat("yellow", [(x0, z), (x1, z + 0.16), (x1, z + 0.30), (x0, z + 0.14)], 0, -d - 0.004, 0)
            if kind != "staff":
                x = X(0.095, 0.095)[0]
                for z0, z1 in ((0.75, 1.45), (1.75, 2.45)) if heavy else ((1.15, 2.15),):
                    jamb_lamp(p, x, -d + 0.05, z0, z1, -1)
            if cut >= 0.26 and kind != "staff":
                q = [(IN + 0.03, head - cut + 0.04), (IN + cut - 0.04, head - 0.03), (IN + cut - 0.09, head + 0.02), (IN - 0.02, head - cut + 0.09)]
                p.prism("emit_b", [(w - x, z) for x, z in q][::-1] if m else q, -d + 0.035, -d + 0.07, "y", 0.006)
        if kind == "staff":
            armour(p, "metal", side, head + 0.14, w - side, H - 0.02, 0.10, -d + 0.08, -d, 0.025, shade=STEEL * 0.72)
            bar_lamp(p, w / 2 - 0.35, w / 2 + 0.35, head + 0.07, -d + 0.06, 0.05)
            continue
        # Header: black chamfered board with a warm bar under it; code prints the name on it.
        p.prism("secondary", octagon(-OUT - 0.02, head + 0.14, w + OUT + 0.02, H + 0.06, (0.10, 0.10, 0.24, 0.24)), -d - 0.10, -d + 0.10, "y", 0.045, 2, skip_ends="1")
        p.prism("dark", octagon(-OUT + 0.10, head + 0.23, w + OUT - 0.10, H - 0.03, (0.05, 0.05, 0.15, 0.15)), -d - 0.104, -d - 0.09, "y", 0, skip_ends="1")
        for a, b in spans(w):
            m, L = (a + b) / 2, min(0.75, (b - a) * 0.32)
            bar_lamp(p, m - L, m + L, head + 0.07, -d - 0.02, 0.07)
        if kind in ("cargo", "blast"):
            for x in (-OUT + 0.02, w + OUT - 0.22):
                p.box("dark", (x, x + 0.20), (-d - 0.12, -d + 0.02), (0.18, 0.82), 0.04, 2, skip="b")
        if s == 0:
            p.socket("sign.header", w / 2, -d - 0.105, (head + 0.23 + H - 0.03) / 2, [round(w + 0.2, 2), round(H - head - 0.28, 2)])
        else:
            p.socket("sign.header.back", w / 2, -d - 0.105, (head + 0.23 + H - 0.03) / 2, [round(w + 0.2, 2), round(H - head - 0.28, 2)])
    if kind == "staff":
        p.socket("sign.plate", w / 2, -d - 0.005, (head + H) / 2 + 0.06, [min(w, 1.6), 0.6])
    # Finished top for the cutaway, and a threshold.
    p.box("secondary", (-OUT, w + OUT), (-d + 0.02, back - 0.02 * (not one)), (H - 0.14, H + 0.04), 0.03, 2, skip="d")
    p.box("metal", (0.1, w - 0.1), (-d * 0.45, back * 0.45 - 0.006 * (one and p.lod)), (H + 0.036, H + 0.052), 0.006, skip="d", shade=0.55)
    p.box("metal", (IN, w - IN), (-d, back), (0, 0.008), 0.004, skip="d", shade=STEEL * 0.9)
    if kind != "arch":
        for y in (-0.12,) if one else (-0.12, 0.12):
            p.box("dark", (IN, w - IN), (y - 0.012, y + 0.012), (0.006, 0.0095), 0, skip="d")
    p.light(w / 2, -d - 0.4, head - 0.1, "emit_b", 10 + 2 * w, 0.3)


for kind, st in STYLES.items():
    for w in st["w"]:
        name = f"portal.{kind}.{w}"
        piece(name, (w, 0, 4), st["note"], ("light",))(lambda p, kind=kind, w=w, st=st: frame(p, kind, w, st["d"], st["head"], st["cut"]))
        if kind == "arch":
            continue
        n, pw = panels(w)
        rows = []
        for i in range(n):
            y = (i - (n - 1) / 2) * 0.055
            leaf = f"leaf.{kind}.{pw:g}"
            # The panel's origin is its lower corner at the meeting edge; the left half is turned round.
            rows.append(dict(piece=leaf, at=[round(w / 2 + i * pw, 3), round(y, 4)], turn=0, travel=round(w / 2 - i * pw, 3)))
            rows.append(dict(piece=leaf, at=[round(w / 2 - i * pw, 3), round(-y, 4)], turn=2, travel=round(w / 2 - i * pw, 3)))
        LEAVES[name] = rows


def leaf(p, kind, w, head):
    """One panel from the meeting edge at X=0 to X=w; thin enough to stack in the wall."""
    t = 0.024 if w > 1.4 else 0.045
    h = head + 0.02
    if kind == "glass":
        p.box("metal", (0, w), (-t, t), (0.02, 0.17), 0.012)
        p.box("metal", (0, w), (-t, t), (h - 0.12, h), 0.012)
        for x in (0.0, w - 0.07):
            p.box("metal", (x, x + 0.07), (-t, t), (0.02, h), 0.012)
        p.box("glass", (0.06, w - 0.06), (-0.008, 0.008), (0.16, h - 0.11), 0, skip="lrud")
        for s in both(p, w):
            p.box("accent", (0.07, w - 0.07), (-0.014, -0.008), (1.02, 1.12), 0, skip="lrudb")
            x = 0.16 if s == 0 else w - 0.16
            p.tube("metal", [(x, -t, 0.95), (x, -t - 0.05, 0.98), (x, -t - 0.05, 1.45), (x, -t, 1.48)], 0.017, 6)
        return
    slot = {"staff": "metal", "cargo": "metal", "blast": "secondary"}.get(kind, "primary")
    tone = {"staff": STEEL * 0.8, "cargo": STEEL}.get(kind, 1.0)
    p.box(slot, (0.004, w - 0.004), (-t, t), (0.02, h), 0.012, shade=tone * (0.92 if slot == "primary" else 1))
    out = t + 0.014
    for s in both(p, w):
        X = (lambda a, b: (w - b, w - a)) if s else (lambda a, b: (a, b))
        plate = lambda sl, a, z0, b, z1, cut, sh=1.0, bv=0.010: armour(p, sl, *(lambda q: (q[0], z0, q[1], z1))(X(a, b)), cut, -t + 0.002, -out, bv, 1, sh)
        if kind in ("sliding", "airlock"):
            plate("metal", 0.05, 0.10, w - 0.05, 0.92, 0.06, STEEL * 0.72)
            plate("primary", 0.05, 1.20, w - 0.05, h - 0.08, 0.10)
            p.box("accent", (0.0, w), (-out, -t), (0.99, 1.13), 0, skip="blrud")
            a, b = X(w * 0.5 - 0.17, w * 0.5 + 0.17)
            p.prism("dark", octagon(a, 1.55, b, 2.45, 0.08), -out - 0.004, -out + 0.004, "y", 0, skip_ends="1")
            p.prism("emit_a", octagon(a + 0.03, 1.58, b - 0.03, 2.42, 0.07), -out - 0.006, -out, "y", 0, 1, 0.10, skip_ends="1")
            p.box("emit_a", (a, b), (-out - 0.008, -out), (1.46, 1.49), 0, skip="b")
        elif kind == "staff":
            plate("metal", 0.06, 0.12, w - 0.06, 1.55, 0.08, STEEL * 1.05)
            plate("metal", 0.06, 1.62, w - 0.06, h - 0.10, 0.08, STEEL * 1.05)
            a, b = X(0.10, 0.18)
            p.box("dark", (a, b), (-out - 0.02, -out), (1.0, 1.35), 0.01, skip="b")
            g = min(0.36, w * 0.56)
            grille(p, X(w * 0.5 - g / 2, w * 0.5 + g / 2)[0], 0.28, g, 4, -out)
        elif kind == "cargo":
            for z0, z1 in ((0.10, 0.82), (0.92, 1.64), (1.74, 2.46), (2.56, h - 0.08)):
                plate("metal", 0.05, z0, w - 0.05, z1, 0.05, STEEL * 1.25)
            p.box("accent", (0, w), (-out - 0.003, -t), (0.845, 0.895), 0, skip="blrud")
        else:
            plate("metal", 0.05, 0.10, w - 0.05, h - 0.08, 0.22, GRAPHITE * 1.6, 0.016)
            for z in (0.55, 1.45, 2.35):
                a, b = X(0.0, min(0.5, w * 0.4))
                p.box("metal", (a, b), (-out - 0.02, -out), (z, z + 0.22), 0.012, skip="b", shade=0.7)
            p.box("accent", (0, w), (-out - 0.004, -t), (1.10, 1.22), 0, skip="blrud")
    # Rubber seal on the meeting edge.
    p.box("dark", (-0.004, 0.012), (-t * 0.8, t * 0.8), (0.02, h), 0)


for kind, st in STYLES.items():
    if kind != "arch":
        for pw in sorted({panels(w)[1] for w in st["w"]}):
            piece(f"leaf.{kind}.{pw:g}", (pw, 0, 3), f"{st['note'].split(':')[0]}: one moving panel")(
                lambda p, kind=kind, pw=pw, st=st: leaf(p, kind, pw, st["head"])
            )


for pw in (1, 1.5, 2):

    @piece(f"leaf.low.{pw:g}", (pw, 0, 1.1), "Cut moving panel for the near side of the game camera")
    def _(p, pw=pw):
        p.box("metal", (0.004, pw - 0.004), (-0.04, 0.04), (0.02, 1.04), 0.012, shade=STEEL * 0.8)
        p.box("secondary", (0.0, pw), (-0.05, 0.05), (1.03, 1.10), 0.012, 1)


@piece("jamb.low", (0, 0, 1.1), "Cut jamb: one at each end of any opening on the near side")
def _(p):
    p.box("metal", (-OUT, IN), (-0.30, 0.30), (0, 1.06), 0.03, 2, skip="d", shade=GRAPHITE)
    for s in both(p, 0):
        X = (0.02 - IN, OUT - 0.02) if s else (-OUT + 0.02, IN - 0.02)
        armour(p, "metal", X[0], 0.10, X[1], 0.98, 0.07, -0.28, -0.33, 0.02, shade=STEEL * 0.72)
    p.box("secondary", (-OUT - 0.01, IN + 0.01), (-0.31, 0.31), (1.02, 1.112), 0.025, 2, skip="d")
    p.box("emit_b", (-0.13, 0.03), (-0.03, 0.03), (1.108, 1.118), 0, skip="d")


# ---- fixed glass and serving fronts ---------------------------------------------------------------
@piece("jamb.mark.cargo", (0, 0, 3), "Hazard stripes for a freight or blast jamb, in the fixed safety paint")
def _(p):
    for s in both(p, 0):
        x0, x1 = (-IN + 0.10, OUT - 0.02) if s else (-OUT + 0.02, IN - 0.10)
        for i in range(5):
            z = 1.45 + i * 0.28
            p.flat("accent", [(x0, z), (x1, z + 0.16), (x1, z + 0.30), (x0, z + 0.14)], 0, -0.488, 0)


def glazed(p, w, sill, head):
    """Fixed glass in the deep chamfered frame: shop windows, office glass, view windows."""
    from structure import core, crown, dado, frame_opening

    if sill > 0.5:
        core(p, 0, w, sill)
        for s in both(p, w):
            dado(p, 0, w, sill - 0.10)
    else:
        p.box("metal", (0, w), (-0.11, 0.11), (0, sill), 0.02, skip="lrd", shade=STEEL * 0.72)
    p.box("metal", (0, w), (-0.05, 0.05), (head, 3.5), 0, skip="lrud", shade=GRAPHITE)
    crown(p, 0, w)
    for s in both(p, w):
        armour(p, "primary", 0.03, head + 0.06, w - 0.03, 3.40, 0.08, bevel=0.025)
        bar_lamp(p, w / 2 - 0.4, w / 2 + 0.4, head - 0.03, -0.17, 0.05)
    n = max(1, round(w / 2)) if sill > 0.5 else max(1, round(w / 1.0))
    for i in range(n):
        a, b = w * i / n, w * (i + 1) / n
        inner = frame_opening(p, a + 0.01, sill + 0.01, b - 0.01, head, 0.20 if sill > 0.5 else 0.10, (-0.17, 0.17), band=0.08 if sill > 0.5 else 0.05)
        p.prism("glass", inner, -0.012, 0.012, "y", 0)


for w in (1, 2, 3, 4):
    piece(f"window.wall.{w}", (w, 0, 4), "Glass wall bay above a solid sill")(lambda p, w=w: glazed(p, w, 0.96, 2.90))
    piece(f"window.office.{w}", (w, 0, 4), "Office glass from floor to header in slim black frames")(lambda p, w=w: glazed(p, w, 0.14, 2.90))


for w in (4, 5, 6, 8):

    @piece(f"front.counter.{w}", (w, 0, 4), "Open serving front with a header", ("light",))
    def _(p, w=w):
        frame(p, "arch", w, 0.30, 3.02, 0.30)


# ---- the same frames for one room --------------------------------------------------------------------
for kind, st in STYLES.items():
    for w in st["w"]:
        piece(f"face.portal.{kind}.{w}", (w, 0, 4), st["note"] + ", the half one room sees", ("light",))(
            lambda p, kind=kind, w=w, st=st: frame(p, kind, w, st["d"], st["head"], st["cut"], one=True)
        )


for name, m in (("l", 1), ("r", -1)):

    @piece(f"face.jamb.low.{name}", (0, 0, 1.1), "Cut jamb, the half one room sees: " + ("left" if m > 0 else "right") + " end of a cut opening")
    def _(p, m=m):
        X = lambda a, b: tuple(sorted((a * m, b * m)))
        p.box("metal", X(-OUT, IN), (-0.30, 0), (0, 1.06), 0.03, 1, skip="db", shade=GRAPHITE)
        a, b = X(-OUT + 0.02, IN - 0.02)
        armour(p, "metal", a, 0.10, b, 0.98, 0.07, -0.28, -0.33, 0.02, 1, STEEL * 0.72)
        p.box("secondary", X(-OUT - 0.01, IN + 0.01), (-0.31, 0), (1.02, 1.112), 0.025, 1, skip="db")
        p.box("emit_b", X(-0.13, 0.03), (-0.20, -0.14), (1.108, 1.118), 0, skip="d")


@piece("desk.front.1", (1, 0, 1.1), "Serving desk under a counter front; laid side by side")
def _(p):
    p.box("metal", (0, 1), (-0.24, 0.24), (0, 0.12), 0, skip="lrud", shade=GRAPHITE)
    for s in both(p, 1):
        armour(p, "metal", 0.02, 0.12, 0.98, 0.90, 0.07, -0.2, -0.28, 0.02, 1, STEEL * 0.72)
        p.box("accent", (0, 1), (-0.275, -0.2), (0.93, 0.99), 0, skip="lrb")
        p.box("emit_b", (0.15, 0.85), (-0.29, -0.27), (0.045, 0.075), 0, skip="b")
    p.box("primary", (0, 1), (-0.34, 0.34), (1.0, 1.08), 0.02, 1, skip="lr")
