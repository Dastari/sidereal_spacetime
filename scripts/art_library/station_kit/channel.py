"""The sunken channel of a hangar berth: the lower hull of a ship hangs in it, under the deck.

Covers in rows of 1 m close the channel. They slide apart round the ship only, so that the floor is whole
where nobody parks. Frame of every piece: the rim runs along X at Y=0, the channel lies at -Y, the deck is
at Z=0. The rows and how far each cover opens: packages/sim/src/station-channel.ts."""

from docks import hazard
from facade import PALE, sloped
from hull import bolts, skin
from structure import GRAPHITE, STEEL, octagon, piece

DEEP = -1.5  # floor of the channel; the deepest hull reaches 1.06
SLOT = -0.26  # under the covers
APRON = -0.96  # foot of the plate that hangs from the front of a cover


def stripes(p, x0, x1, y0, y1, z, step=0.5):
    """Yellow and black, seen from above; whole stripes for each metre."""
    p.flat("yellow", [(x0, y0), (x1, y0), (x1, y1), (x0, y1)], 0, 0, z, "top")
    n = round((x1 - x0) / step)
    for i in range(n):
        x = x0 + i * step
        a, b, lean = x + 0.02, x + 0.02 + step * 0.48, step * 0.5
        q = [(a, y0), (b, y0), (min(x1, b + lean), y1), (min(x1, a + lean), y1)]
        p.flat("dark", q, 0, 0, z + 0.004, "top")


def threshold(p, w, top):
    """Where a channel ends in the wall of the station: a flat lip that the hulls pass over, with a line of light."""
    sloped(p, "secondary", [(0.3, top - 0.45), (-1.15, top - 0.45), (-1.35, top - 0.28), (-1.35, top - 0.06), (-1.29, top), (0.3, top)], 0, w, 0, ends="01")
    p.box("emit_a", (0, w), (-1.375, -1.33), (top - 0.20, top - 0.12), 0, skip="lrb")
    stripes(p, 0, w, -1.24, -1.00, top + 0.004)


for n in (1, 2, 4):

    @piece(f"facade.channel.sill.{n}.1", (n, 0, 5), "Outside block: where the channel of a bay runs out to space")
    def _(p, n=n):
        threshold(p, n, -1.10)

    @piece(f"facade.channel.wall.{n}.1", (n, 0, 5), "Outside block: the storey under the channel of a bay; its top stays below the hulls")
    def _(p, n=n):
        threshold(p, n, 3.90)
        p.box("metal", (0, n), (-0.30, 0.10), (0.0, 3.46), 0, skip="lrub", shade=GRAPHITE * 0.7)
        for z0, z1, slot, shade in ((0.10, 1.25, "secondary", 1.0), (1.40, 3.30, "primary", PALE * 0.8)):
            p.prism(slot, octagon(0.04, z0, n - 0.04, z1, 0.16), -0.62, -0.30, "y", 0.04, 1, shade, skip_ends="1")
        for x in range(n):
            p.box("dark", (x + 0.2, x + 0.8), (-0.63, -0.60), (2.95, 3.10), 0, skip="b")


# First of all: the tests of the ship structure ask the first piece of the channel how deep it is.
for n in (2, 4):

    @piece(f"dock.channel.floor.{n}", (n, n, 0), "Floor of the channel, 1.5 m under the deck; lies at -Y")
    def _(p, n=n):
        p.face("dark", [(0, -n, DEEP - 0.03), (n, -n, DEEP - 0.03), (n, 0, DEEP - 0.03), (0, 0, DEEP - 0.03)])
        for i in range(n // 2):
            for j in range(n // 2):
                x, y = i * 2, -j * 2 - 2
                p.prism("secondary", octagon(x + 0.03, y + 0.03, x + 1.97, y + 1.97, 0.12), DEEP - 0.03, DEEP, "z", 0.014, 1, 2.6 if (i + j) % 2 else 2.1, skip_ends="0")
                for k in range(5):
                    p.box("dark", (x + 0.35, x + 1.65), (y + 0.5 + k * 0.24, y + 0.60 + k * 0.24), (DEEP, DEEP + 0.004), 0, skip="d")


for n in (1, 2, 4):

    @piece(f"dock.channel.rim.{n}", (n, 1, 0), "Edge of the floor round the channel of a berth: hazard band and a line of light; the covers slide under it", ("light",))
    def _(p, n=n):
        p.box("metal", (0, n), (0.0, 0.46), (-0.20, 0.010), 0.012, skip="lrd", shade=STEEL * 0.5)
        stripes(p, 0, n, 0.05, 0.36, 0.012)
        p.box("emit_b", (0, n), (0.004, 0.030), (-0.03, 0.016), 0, skip="lrdb")
        for x in range(n):
            p.light(x + 0.5, -0.1, 0.25, "emit_b", 1, 0.2)


for n in (1, 2, 4):

    @piece(f"dock.channel.wall.{n}", (n, 1, 1), "Side of the channel: ribs, a pipe and a line of lamps", ("light",))
    def _(p, n=n):
        p.box("dark", (0, n), (-0.02, 0.30), (SLOT, -0.20), 0, skip="lrub")
        p.box("metal", (0, n), (-0.06, 0.10), (DEEP, SLOT), 0, skip="lrdb", shade=GRAPHITE * 0.5)
        p.box("dark", (0, n), (0.06, 0.12), (DEEP, -0.02), 0, skip="lrudf")
        for x in range(n):
            skin(p, "metal", x + 0.16, DEEP + 0.42, x + 0.84, SLOT - 0.10, 0.12, 0.06, STEEL * 0.6, 0.02)
            p.box("secondary", (x - 0.07 if x else 0, x + 0.07), (-0.22, -0.05), (DEEP, SLOT), 0.02, skip="db")
        p.box("secondary", (n - 0.07, n), (-0.22, -0.05), (DEEP, SLOT), 0.02, skip="dbr")
        p.box("emit_b", (0, n), (-0.145, -0.06), (-0.56, -0.46), 0, skip="lrb")
        p.tube("metal", [(0, -0.16, DEEP + 0.28), (n, -0.16, DEEP + 0.28)], 0.055, 6, shade=STEEL * 0.9, caps=False)
        for x in range(n):
            p.light(x + 0.5, -0.45, -0.5, "emit_b", 5, 0.3)


@piece("dock.channel.shade.1", (1, 1, 0), "Shadow of a hull on the floor of the channel, 1 m square; lies at -Y. Stretch it")
def _(p):
    z = DEEP + 0.008
    p.face("dark", [(0, -1, z), (1, -1, z), (1, 0, z), (0, 0, z)], shade=0.3)


@piece("dock.channel.rail.2", (2, 1, 0), "Rail along the channel that the cradle runs on; the middle of the rail is Y=0")
def _(p):
    p.box("metal", (0, 2), (-0.30, 0.30), (DEEP, DEEP + 0.07), 0, skip="lrd", shade=GRAPHITE)
    p.box("metal", (0, 2), (-0.09, 0.09), (DEEP + 0.07, DEEP + 0.24), 0, skip="lrd", shade=STEEL)
    p.box("metal", (0, 2), (-0.15, 0.15), (DEEP + 0.24, DEEP + 0.33), 0, skip="lr", shade=STEEL * 1.3)
    for x in (0.5, 1.5):
        p.box("yellow", (x - 0.12, x + 0.12), (-0.36, 0.36), (DEEP, DEEP + 0.13), 0.02, skip="d")


for n in (4,):

    @piece(f"dock.channel.cover.{n}", (1, n, 0), "Cover over the channel: a plate 1 m wide that slides under the rim; lies at -Y")
    def _(p, n=n):
        top = -0.03
        p.box("metal", (0.0, 1.0), (-n, 0), (SLOT + 0.03, top - 0.03), 0, skip="fb", shade=GRAPHITE * 0.8)
        # One long plate, so that the rows read as covers that slide and not as tiles.
        q = octagon(0.02, -n + 0.012, 0.98, -0.012, 0.09)
        p.prism("metal", q, top - 0.03, top, "z", 0.014, 1, GRAPHITE * 1.12, skip_ends="0")
        for x in (0.24, 0.50, 0.76):
            p.box("metal", (x - 0.055, x + 0.055), (-n + 0.22, -0.22), (top, top + 0.014), 0.005, skip="d", shade=GRAPHITE * (1.5 if x == 0.50 else 1.32))
        for x in (0.13, 0.87):
            for y in (-n + 0.13, -0.13):
                p.plate("dark", x - 0.03, y - 0.03, x + 0.03, y + 0.03, top + 0.003, 0.03, "top")


@piece("dock.channel.edge.1", (1, 1, 0), "Front of a cover: hazard band, a line of light and a rubber lip; its lip is at Y=-0.6", ("light",))
def _(p):
    top = -0.03
    p.box("metal", (0.0, 1.0), (-0.54, 0), (SLOT, top - 0.004), 0, skip="b", shade=GRAPHITE * 1.2)
    p.box("metal", (0.0, 1.0), (-0.12, -0.02), (top - 0.01, top + 0.012), 0.008, skip="d", shade=STEEL)
    stripes(p, 0.0, 1.0, -0.46, -0.14, top, 0.5)
    p.box("emit_b", (0.0, 1.0), (-0.52, -0.475), (top - 0.03, top + 0.006), 0, skip="d")
    p.box("dark", (0.0, 1.0), (-0.60, -0.53), (SLOT - 0.03, top + 0.002), 0.012, skip="b")
    hazard(p, 0.0, 1.0, SLOT + 0.02, -0.09, -0.604, 0.33)
    # The apron that hangs from it is the side of the gap: bright under its lamps, dark at its foot.
    y = -0.50
    p.box("metal", (0.0, 1.0), (y, y + 0.05), (APRON, SLOT), 0, skip="lrub", shade=GRAPHITE * 0.55)
    p.box("emit_b", (0.04, 0.96), (y - 0.05, y), (SLOT - 0.085, SLOT - 0.045), 0, skip="b")
    for i in range(2):
        x = i * 0.5
        p.box("metal", (x + 0.05, x + 0.45), (y - 0.035, y), (-0.66, SLOT - 0.12), 0.012, skip="b", shade=STEEL * 1.25)
        p.box("metal", (x + 0.05, x + 0.45), (y - 0.03, y), (APRON + 0.06, -0.69), 0.012, skip="b", shade=STEEL * 0.34)
    p.box("yellow", (0.0, 1.0), (y - 0.04, y + 0.05), (APRON - 0.03, APRON + 0.03), 0, skip="lrb")
    p.light(0.5, -0.5, 0.45, "emit_b", 7, 0.2)


@piece("dock.channel.lip.1", (1, 1, 0), "Bridge from a cover to the hatch of a ship, 1 m wide and 1 m deep; the cover ends at Y=0. Stretch it")
def _(p):
    p.box("metal", (0, 1), (-1, 0.5), (-0.17, -0.018), 0, skip="b", shade=GRAPHITE * 1.3)
    p.box("metal", (0.02, 0.98), (-0.97, 0.47), (-0.018, 0.012), 0.012, skip="d", shade=STEEL * 1.05)
    for k in range(5):
        y = -0.86 + k * 0.27
        p.box("dark", (0.14, 0.86), (y, y + 0.05), (0.012, 0.018), 0, skip="d")


@piece("dock.channel.lip.side", (0, 1, 0), "Side of the bridge to a hatch: yellow edge and a line of light; stands on either side", ("light",))
def _(p):
    p.box("yellow", (-0.07, 0.07), (-1, 0.5), (-0.20, 0.075), 0.015, skip="")
    p.box("emit_b", (-0.025, 0.025), (-0.94, 0.44), (0.07, 0.085), 0, skip="d")
    p.light(0, -0.4, 0.35, "emit_b", 5, 0.2)


@piece("dock.channel.clamp", (1, 1, 2), "Arm of the cradle: a carriage on the floor of the channel and a rubber pad that holds the hull; the hull is at Y=0, the arm at +Y", ("light",))
def _(p):
    p.box("secondary", (-0.55, 0.55), (0.05, 0.95), (DEEP + 0.02, DEEP + 0.42), 0.05, 1, skip="d")
    p.prism("yellow", [(0.18, DEEP + 0.40), (0.86, DEEP + 0.40), (0.45, -0.30), (0.43, 0.06), (0.30, 0.15), (0.16, -0.10)], -0.26, 0.26, "x", 0.03, 1)
    p.prism("dark", [(0.34, DEEP + 0.52), (0.64, DEEP + 0.52), (0.40, -0.40), (0.30, -0.40)], -0.275, 0.275, "x", 0, 1)
    p.box("metal", (-0.42, 0.42), (0.14, 0.30), (-0.86, 0.10), 0.03, 1, shade=STEEL)
    for z in (-0.80, -0.40, 0.0 - 0.02):
        p.box("dark", (-0.38, 0.38), (0.0, 0.15), (z, z + 0.30 if z < -0.1 else 0.07), 0.03, 1, skip="b")
    for s in (-1, 1):
        a, b = sorted((s * 0.33, s * 0.41))
        p.box("emit_b", (a, b), (0.17, 0.27), (0.095, 0.125), 0, skip="d")
    p.light(0, 0.2, 0.45, "emit_b", 6, 0.2)
