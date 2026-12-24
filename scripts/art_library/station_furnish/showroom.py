"""Low stands of the ship part shops (#917): a part stands on them at its real size, so they are a hand high,
one to four parts wide, and as deep as the part. A part up to 2.64 m then ends below the ceiling at 3.5 m."""

from math import atan2

import displays
from forms import GRAPHITE, bar_lamp, cut_rect, fitting, inset, screen, ticks

H = 0.25
LIP = 0.17  # how far the label in front of a part reaches in


def low_stand(p, w, d, places):
    """`places`: middle of each part along the stand, and the box that is free for it (along, up, out)."""
    c = 0.20 if d < 2 else 0.32
    o = cut_rect((-w / 2, w / 2), (-d / 2, d / 2), c)
    p.loft("dark", [(0, inset(o, 0.09)), (0.07, inset(o, 0.09))], 0, 1, 1, (), "du")
    p.loft("primary", [(0.05, inset(o, 0.03)), (0.17, inset(o, 0.03)), (0.23, inset(o, 0.10))], 0.018, 2)
    p.loft("metal", [(0.215, inset(o, 0.125)), (H, inset(o, 0.125))], 0.008, 1, GRAPHITE * 1.3)
    n = len(o)
    for i in range(n):
        a, b = o[i], o[(i + 1) % n]
        k = ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5
        with p.edge(a, b):
            if k < 0.9:
                bar_lamp(p, 0.09, k - 0.09, 0.115, 0.04, 0.035)
            else:
                for m in ([0.0] if k < 2 else [-0.5, 0.5]):
                    at = k / 2 + m * (k - 1.0)
                    bar_lamp(p, at - 0.24, at + 0.24, 0.115, 0.04, 0.035)
                if k >= 2:
                    ticks(p, k / 2 - 0.3, 0.085, 0.60, 0.06, 0.0285)
    with p.pin("safety"):
        q, s = inset(o, 0.150), inset(o, 0.185)
        for i in range(n):
            j = (i + 1) % n
            p.flat("primary", [q[i], q[j], s[j], s[i]], 0, 0, H + 0.0015, "top")
        for (a, abox), (b, bbox) in zip(places, places[1:]):
            m = (a + abox[0] / 2 + b - bbox[0] / 2) / 2
            p.flat("primary", rect_at(m, 0, 0.035, d - 0.38), 0, 0, H + 0.0015, "top")
    for x, box in places:
        # Rubber runners take the feet of the part; a lit label leans at the front edge.
        for y in (-0.28, 0.28) if d < 2 else (-0.6, 0.6):
            p.flat("dark", rect_at(x, y, box[0] - 0.24, 0.10), 0, 0, H + 0.001, "top")
        y0, z0, y1, z1 = -d / 2 + 0.035, 0.175, -d / 2 + 0.145, 0.345
        p.prism("secondary", [(y0, z0), (y1, z1), (-d / 2 + LIP, z1), (-d / 2 + LIP, H - 0.01), (y1, z0)], x - 0.27, x + 0.27, "x", 0.008, 1, 1.5)
        long = ((y1 - y0) ** 2 + (z1 - z0) ** 2) ** 0.5
        with p.at(x, y0, z0, 0, -atan2(y1 - y0, z1 - z0)), p.pin("screen"):
            screen(p, -0.23, 0.028, 0.46, long - 0.05, -0.0015, "list")
        p.light(x, -d / 2 - 0.1, 2.0, "cool", 9 if d < 2 else 18, 0.35)
        p.use(x, -d / 2 - 0.6, 0, "customer")
    p.goods(*[(x, 0.03, H, box) for x, box in places])
    p.solid([-w / 2, -d / 2, w / 2, d / 2, H])


def rect_at(x, y, w, d):
    return [(x - w / 2, y - d / 2), (x + w / 2, y - d / 2), (x + w / 2, y + d / 2), (x - w / 2, y + d / 2)]


STANDS = {
    "stand.show.4": ((5.0, 1.5), "Low stand for four ship parts one tile wide", [(x, (1.1, 2.2, 1.15)) for x in (-1.725, -0.575, 0.575, 1.725)]),
    "stand.show.2": ((5.0, 1.5), "Low stand for two ship parts two tiles long", [(x, (2.25, 2.2, 1.15)) for x in (-1.175, 1.175)]),
    "stand.show.1": ((3.5, 1.5), "Low stand for one ship part three tiles long", [(0.0, (3.1, 2.2, 1.15))]),
    "stand.show.pair": ((5.0, 2.5), "Low stand for two ship parts of two by two tiles", [(x, (2.2, 2.3, 2.1)) for x in (-1.175, 1.175)]),
    "stand.show.big": ((3.5, 3.5), "Showroom floor plate for one part of up to three by three tiles", [(0.0, (3.1, 2.9, 3.0))]),
    "stand.show.long": ((5.5, 2.5), "Showroom floor plate for one drive or ship gun of up to five tiles", [(0.0, (5.1, 2.9, 2.1))]),
}
for name, (size, note, places) in STANDS.items():
    fitting(name, (*size, H), note, "showroom")(lambda p, size=size, places=places: low_stand(p, *size, places))


@fitting("shelf.wide", (2.0, 0.6, 2.4), "The lit shop shelf with two wide places on a board, for crates and covers of ships", "showroom")
def _(p):
    displays.shelf(p)
    p.sockets = [s for s in p.sockets if not s["name"].startswith("goods.")]
    p.goods(*[(x, 0.0, z, (0.88, 0.55, 0.48)) for z in displays.BOARDS[::-1] for x in (-0.46, 0.46)])
