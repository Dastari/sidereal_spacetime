"""The hatch over a landing pad: two leaves shut the opening after the pad has gone down with its ship.

Frame of every piece: the rim runs along X at Y=0, the opening lies at -Y, the deck is at Z=0. How far the
leaves open: packages/render/src/station-docking/pad.ts."""

from docks import hazard
from hull import skin
from structure import GRAPHITE, STEEL, octagon, piece

DEEP = -1.5  # foot of the sides; the game stretches them down to the leaves
SLOT = -0.26  # under the leaves
APRON = -0.96  # foot of the plate that hangs from the front of a leaf


def stripes(p, x0, x1, y0, y1, z, step=0.5):
    """Yellow and black, seen from above; whole stripes for each metre."""
    p.flat("yellow", [(x0, y0), (x1, y0), (x1, y1), (x0, y1)], 0, 0, z, "top")
    n = round((x1 - x0) / step)
    for i in range(n):
        x = x0 + i * step
        a, b, lean = x + 0.02, x + 0.02 + step * 0.48, step * 0.5
        q = [(a, y0), (b, y0), (min(x1, b + lean), y1), (min(x1, a + lean), y1)]
        p.flat("dark", q, 0, 0, z + 0.004, "top")


@piece("dock.pad.rim.4", (4, 1, 0), "Edge of the floor round the opening over a landing pad: hazard band and a line of light; the leaves slide under it", ("light",))
def _(p, n=4):
    p.box("metal", (0, n), (0.0, 0.46), (-0.20, 0.010), 0.012, skip="lrd", shade=STEEL * 0.5)
    stripes(p, 0, n, 0.05, 0.36, 0.012)
    p.box("emit_b", (0, n), (0.004, 0.030), (-0.03, 0.016), 0, skip="lrdb")
    for x in range(n):
        p.light(x + 0.5, -0.1, 0.25, "emit_b", 1, 0.2)


@piece("dock.pad.wall.4", (4, 1, 1), "Side of the opening over a landing pad: ribs, a pipe and a line of lamps", ("light",))
def _(p, n=4):
    p.box("dark", (0, n), (-0.02, 0.30), (SLOT, -0.20), 0)
    p.box("metal", (0, n), (-0.06, 0.10), (DEEP, SLOT), 0, skip="d", shade=GRAPHITE * 0.5)
    p.box("dark", (0, n), (0.06, 0.12), (DEEP, -0.02), 0, skip="d")
    for x in range(n):
        skin(p, "metal", x + 0.16, DEEP + 0.42, x + 0.84, SLOT - 0.10, 0.12, 0.06, STEEL * 0.6, 0.02)
        p.box("secondary", (x - 0.07 if x else 0, x + 0.07), (-0.22, -0.05), (DEEP, SLOT), 0.02, skip="db")
    p.box("secondary", (n - 0.07, n), (-0.22, -0.05), (DEEP, SLOT), 0.02, skip="db")
    p.box("emit_b", (0, n), (-0.145, -0.06), (-0.56, -0.46), 0, skip="lrb")
    p.tube("metal", [(0, -0.16, DEEP + 0.28), (n, -0.16, DEEP + 0.28)], 0.055, 6, shade=STEEL * 0.9, caps=False)
    for x in range(n):
        p.light(x + 0.5, -0.45, -0.5, "emit_b", 5, 0.3)


@piece("dock.pad.leaf.4", (1, 4, 0), "Leaf of the hatch over a landing pad: a plate 1 m wide that slides under the rim; lies at -Y")
def _(p, n=4):
    top = -0.03
    p.box("metal", (0.0, 1.0), (-n, 0), (SLOT + 0.03, top - 0.03), 0, skip="fb", shade=GRAPHITE * 0.8)
    # One long plate, so that the rows read as leaves that slide and not as tiles.
    q = octagon(0.02, -n + 0.012, 0.98, -0.012, 0.09)
    p.prism("metal", q, top - 0.03, top, "z", 0.014, 1, GRAPHITE * 1.12, skip_ends="0")
    for x in (0.24, 0.50, 0.76):
        p.box("metal", (x - 0.055, x + 0.055), (-n + 0.22, -0.22), (top, top + 0.014), 0.005, skip="d", shade=GRAPHITE * (1.5 if x == 0.50 else 1.32))
    for x in (0.13, 0.87):
        for y in (-n + 0.13, -0.13):
            p.plate("dark", x - 0.03, y - 0.03, x + 0.03, y + 0.03, top + 0.003, 0.03, "top")


@piece("dock.pad.leaf.edge", (1, 1, 0), "Front of a leaf: hazard band, a line of light and a rubber lip; its lip is at Y=-0.6", ("light",))
def _(p):
    top = -0.03
    p.box("metal", (0.0, 1.0), (-0.54, 0), (SLOT, top - 0.004), 0, shade=GRAPHITE * 1.2)
    p.box("metal", (0.0, 1.0), (-0.12, -0.02), (top - 0.01, top + 0.012), 0.008, skip="d", shade=STEEL)
    stripes(p, 0.0, 1.0, -0.46, -0.14, top, 0.5)
    p.box("emit_b", (0.0, 1.0), (-0.52, -0.475), (top - 0.03, top + 0.006), 0, skip="d")
    p.box("dark", (0.0, 1.0), (-0.60, -0.53), (SLOT - 0.03, top + 0.002), 0.012)
    hazard(p, 0.0, 1.0, SLOT + 0.02, -0.09, -0.604, 0.33)
    # The apron that hangs from it is the side of the gap: bright under its lamps, dark at its foot.
    y = -0.50
    p.box("metal", (0.0, 1.0), (y, y + 0.05), (APRON, SLOT), 0, skip="lru", shade=GRAPHITE * 0.55)
    p.box("emit_b", (0.04, 0.96), (y - 0.05, y), (SLOT - 0.085, SLOT - 0.045), 0, skip="b")
    for i in range(2):
        x = i * 0.5
        p.box("metal", (x + 0.05, x + 0.45), (y - 0.035, y), (-0.66, SLOT - 0.12), 0.012, skip="b", shade=STEEL * 1.25)
        p.box("metal", (x + 0.05, x + 0.45), (y - 0.03, y), (APRON + 0.06, -0.69), 0.012, skip="b", shade=STEEL * 0.34)
    p.box("yellow", (0.0, 1.0), (y - 0.04, y + 0.05), (APRON - 0.03, APRON + 0.03), 0, skip="lr")
    p.light(0.5, -0.5, 0.45, "emit_b", 7, 0.2)
