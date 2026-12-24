"""Low stands and shelf goods of the ship part shops (#917): a part stands on them at its real size, so they are a hand high,
one to four parts wide, and as deep as the part. A part up to 2.64 m then ends below the ceiling at 3.5 m."""

from math import atan2, pi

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
    "stand.show.1": ((3.5, 1.5), "Low stand for one ship part three tiles long, or a door", [(0.0, (3.1, 2.4, 1.15))]),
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


# ---- small workshop goods for the boards of a shelf, all at everyday size ---------------------------------
# Each shape stands with its middle at x and returns nothing; WIDE says how much of the board it takes.
def coil(p, x, k):
    """A copper winding on a core, upright."""
    r, h = 0.085, 0.24
    p.lathe("dark", [(r + 0.014, 0), (r + 0.014, 0.022), (r * 0.5, 0.022)], (x, 0), 12, shade=1.6)
    with p.pin("pack:b"):
        turns = [(r - 0.004 + 0.008 * (i % 2), 0.022 + i * (h - 0.044) / 8) for i in range(9)]
        p.lathe("metal", turns, (x, 0), 12, sharp=0.2)
    p.lathe("dark", [(r * 0.5, h - 0.022), (r + 0.014, h - 0.022), (r + 0.014, h), (0.03, h), (0.03, h + 0.03), (0, h + 0.03)], (x, 0), 12, shade=1.6)


def reel(p, x, k):
    """A cable reel on its rim, one colour of cable each."""
    r = 0.15
    with p.at(x, 0, r, 0, pi / 2):
        for y in (-0.085, 0.065):
            p.lathe("dark", [(0, y), (r, y), (r, y + 0.02), (0, y + 0.02)], (0, 0), 14, shade=2.0)
        with p.pin("pack:a"):
            p.lathe(("primary", "accent", "trim")[k % 3], [(0.105, -0.065), (0.115, -0.03), (0.105, 0), (0.115, 0.03), (0.105, 0.065)], (0, 0), 14, sharp=0.3)
        p.lathe("metal", [(0.02, -0.09), (0.045, -0.09), (0.045, 0.092), (0.02, 0.092), (0.02, -0.09)], (0, 0), 8)


def pipes(p, x, k):
    """Short pipes in a pile, their open ends to the front."""
    r = 0.045
    for row, n in enumerate((3, 2, 1)):
        for i in range(n):
            with p.at(x + (i - (n - 1) / 2) * 2 * r, 0, r + row * r * 1.74, 0, pi / 2):
                a = p.pin("pack:b") if (row + i + k) % 3 == 0 else p.pin("")
                with a:
                    p.lathe("metal", [(r * 0.68, -0.15), (r, -0.15), (r, 0.15), (r * 0.68, 0.15), (r * 0.68, -0.15)], (0, 0), 8)


def tubes(p, x, k):
    """Glass tubes with metal caps, upright in a tray."""
    p.box("dark", (x - 0.15, x + 0.15), (-0.10, 0.10), (0, 0.07), 0.008, shade=2.0)
    for i in range(4):
        c, h = x - 0.105 + i * 0.07, 0.30 - 0.05 * (i % 2)
        # Coloured glass with one soft band of light: whole glowing tubes melt into a white blot.
        with p.pin("pack:b" if (i + k) % 2 else "pack:a"):
            p.lathe("trim", [(0.024, 0.07), (0.024, h)], (c, 0), 8)
            p.lathe("emit_a", [(0.0255, h * 0.55), (0.0255, h * 0.55 + 0.025)], (c, 0), 8)
        p.lathe("metal", [(0.028, h), (0.028, h + 0.035), (0.012, h + 0.045), (0, h + 0.045)], (c, 0), 8)


def rings(p, x, k):
    """Seals and bearing rings, one behind the other on a stand."""
    p.box("metal", (x - 0.10, x + 0.10), (-0.13, 0.13), (0, 0.025), 0.004, shade=0.6)
    for i, (r, slot, pin) in enumerate(((0.12, "metal", ""), (0.15, "primary", "cargo:red"), (0.165, "dark", ""))):
        with p.at(x, -0.09 + i * 0.09, 0.02 + r, 0, pi / 2), p.pin(pin):
            p.lathe(slot, [(r * 0.62, -0.02), (r, -0.02), (r, 0.02), (r * 0.62, 0.02), (r * 0.62, -0.02)], (0, 0), 14)


def nozzle(p, x, k):
    """The ring of a small ion thruster, still lit from its test."""
    r = 0.15
    p.box("dark", (x - 0.12, x + 0.12), (-0.08, 0.10), (0, 0.03), 0.004, shade=2.0)
    with p.at(x, 0, 0.02 + r, 0, pi / 2):
        p.lathe("primary", [(r * 0.70, 0.05), (r, 0.05), (r, -0.03), (r * 0.86, -0.07)][::-1], (0, 0), 16)
        with p.pin("cargo:white"):
            p.lathe("emit_a", [(r * 0.58, 0.052), (r * 0.70, 0.052)], (0, 0), 16)
        # A closed plate behind the ring, so that nobody looks through the nozzle.
        p.lathe("metal", [(0, -0.02), (r * 0.9, -0.02), (r * 0.9, 0.045), (0, 0.045)], (0, 0), 16, shade=0.6)


def pump(p, x, k):
    """A pump head: a round housing on a foot, with an inlet and a motor on top."""
    p.box("metal", (x - 0.12, x + 0.12), (-0.11, 0.11), (0, 0.025), 0.004, shade=0.6)
    with p.pin(("cargo:blue", "cargo:amber")[k % 2]):
        p.lathe("primary", [(0.09, 0.025), (0.11, 0.05), (0.11, 0.13), (0.07, 0.16)], (x, 0), 12)
    p.lathe("dark", [(0.055, 0.16), (0.055, 0.27), (0.045, 0.285), (0, 0.285)], (x, 0), 10, shade=2.0)
    with p.at(x, -0.10, 0.09, 0, pi / 2):
        p.lathe("metal", [(0.026, 0.05), (0.052, 0.05), (0.052, 0.03), (0.032, 0.03), (0.032, -0.02)][::-1], (0, 0), 10)


def filters(p, x, k):
    """Two filter cartridges with a paper body between coloured caps."""
    for i in (-1, 1):
        c, h = x + i * 0.075, 0.27 if i < 0 else 0.21
        with p.pin("paper"):
            p.lathe("primary", [(0.056, 0.03), (0.056, h - 0.03)], (c, 0), 10)
        with p.pin("pack:a"):
            for a, b in ((0, 0.03), (h - 0.03, h)):
                p.lathe(("trim", "secondary")[k % 2], [(0, a), (0.064, a), (0.064, b), (0, b)], (c, 0), 10)


def fuses(p, x, k):
    """A tray of fuses, two rows deep."""
    p.box("secondary", (x - 0.16, x + 0.16), (-0.13, 0.13), (0, 0.06), 0.008, shade=1.4)
    for i in range(5):
        for y, h in ((-0.07, 0.15), (0.06, 0.18)):
            with p.pin(("cargo:red", "cargo:amber", "cargo:white")[(i + k) % 3]):
                p.lathe("primary", [(0.022, 0.06), (0.022, h)], (x - 0.12 + i * 0.06, y), 6)
            p.lathe("metal", [(0.024, h), (0.024, h + 0.022), (0, h + 0.022)], (x - 0.12 + i * 0.06, y), 6)


def motor(p, x, k):
    """A small electric motor on its feet: fins round the body and a shaft to the front."""
    r = 0.09
    for i in (-1, 1):
        p.box("metal", (x + i * 0.07 - 0.025, x + i * 0.07 + 0.025), (-0.09, 0.09), (0, 0.05), 0.004, shade=0.6)
    with p.at(x, 0, 0.03 + r, 0, pi / 2):
        p.lathe("trim", [(0, -0.13), (r, -0.13), (r, 0.13), (0, 0.13)], (0, 0), 10)
        with p.fine():
            for i in range(5):
                y = -0.085 + i * 0.04
                p.lathe("metal", [(r, y), (r + 0.014, y), (r + 0.014, y + 0.014), (r, y + 0.014)], (0, 0), 10)
        with p.pin("safety"):
            p.lathe("primary", [(0, 0.13), (r * 0.7, 0.13), (r * 0.7, 0.15), (0, 0.15)], (0, 0), 10)
        p.lathe("metal", [(0, 0.15), (0.018, 0.15), (0.018, 0.19), (0, 0.19)], (0, 0), 6)
    p.box("dark", (x - 0.045, x + 0.045), (-0.05, 0.05), (0.03 + r * 1.9, 0.03 + r * 1.9 + 0.05), 0.006, shade=2.0)


def valve(p, x, k):
    """A valve with a red hand wheel."""
    with p.at(x, 0, 0.075, pi / 2, pi / 2):
        p.lathe("metal", [(0.06, -0.13), (0.06, -0.10), (0.036, -0.10), (0.05, -0.03), (0.05, 0.03), (0.036, 0.10), (0.06, 0.10), (0.06, 0.13)], (0, 0), 10)
    p.lathe("metal", [(0.03, 0.10), (0.03, 0.17), (0.012, 0.18), (0.012, 0.235)], (x, 0), 8, shade=0.7)
    with p.pin("cargo:red"):
        p.lathe("primary", [(0.058, 0.215), (0.082, 0.215), (0.082, 0.24), (0.058, 0.24), (0.058, 0.215)], (x, 0), 12)
        for a in (0, pi / 2):
            with p.at(x, 0, 0, a):
                p.box("primary", (-0.07, 0.07), (-0.009, 0.009), (0.220, 0.236), 0)


def case(p, x, k):
    """A flat tool case on its edge, with a handle and two catches."""
    with p.pin(("cargo:red", "cargo:blue", "cargo:amber")[k % 3]):
        p.box("primary", (x - 0.19, x + 0.19), (-0.07, 0.07), (0, 0.27), 0.018)
        p.box("secondary", (x - 0.192, x + 0.192), (-0.012, 0.012), (0.002, 0.273), 0.004)
    for i in (-1, 1):
        p.box("metal", (x + i * 0.12 - 0.018, x + i * 0.12 + 0.018), (-0.078, -0.06), (0.21, 0.255), 0.003)
        p.box("dark", (x + i * 0.06 - 0.01, x + i * 0.06 + 0.01), (-0.012, 0.012), (0.27, 0.305), 0, shade=2.0)
    p.box("dark", (x - 0.07, x + 0.07), (-0.014, 0.014), (0.30, 0.322), 0.004, shade=2.0)


def meter(p, x, k):
    """A test meter with a lit face and two leads."""
    p.box("secondary", (x - 0.11, x + 0.11), (-0.08, 0.08), (0, 0.22), 0.014, shade=1.6)
    with p.pin("screen"):
        p.plate("emit_a", x - 0.08, 0.11, x + 0.08, 0.19, -0.0815, 0.01)
    for i, pin in ((-1, "cargo:red"), (0, "cargo:amber"), (1, "cargo:white")):
        with p.at(x + i * 0.055, -0.08, 0.055, 0, pi / 2), p.pin(pin):
            p.lathe("primary", [(0.018, 0), (0.018, 0.02), (0, 0.02)], (0, 0), 8)


def hose(p, x, k):
    """A coiled hose, lying flat."""
    for i in range(4):
        with p.pin(("pack:a", "pack:b")[k % 2]):
            r = 0.135 - 0.006 * (i % 2)
            z = 0.045 * i
            p.lathe("trim" if k % 2 else "secondary", [(r - 0.045, z), (r, z + 0.006), (r, z + 0.039), (r - 0.045, z + 0.045), (r - 0.045, z)], (x, 0), 14, sharp=0.3)
    with p.at(x + 0.11, -0.10, 0.02, 0, pi / 2):
        p.lathe("metal", [(0, 0), (0.022, 0), (0.022, 0.05), (0, 0.05)], (0, 0), 8)


def cells(p, x, k):
    """A pack of power cells with a charge light."""
    for i in (-1, 0, 1):
        p.box("primary", (x + i * 0.085 - 0.039, x + i * 0.085 + 0.039), (-0.09, 0.09), (0, 0.19), 0.008)
        p.box("dark", (x + i * 0.085 - 0.02, x + i * 0.085 + 0.02), (-0.03, 0.03), (0.19, 0.212), 0, shade=2.0)
        with p.pin("signal"):
            p.plate("emit_a", x + i * 0.085 - 0.022, 0.13, x + i * 0.085 + 0.022, 0.15, -0.0912, 0)
    with p.pin("safety"):
        p.box("primary", (x - 0.128, x + 0.128), (-0.094, 0.094), (0.05, 0.075), 0)


WIDE = {coil: 0.21, reel: 0.32, pipes: 0.29, tubes: 0.32, rings: 0.34, nozzle: 0.32, pump: 0.26, filters: 0.29, fuses: 0.34,
        motor: 0.22, valve: 0.28, case: 0.40, meter: 0.24, hose: 0.29, cells: 0.28}
FILLS = {
    "coils": ((coil, coil, reel, reel, hose, nozzle), "Copper windings, cable reels and a hose"),
    "tubes": ((pipes, rings, tubes, valve, pipes, coil), "Pipes, seals, glass tubes and a valve"),
    "pumps": ((pump, pump, filters, motor, meter, valve), "Pump heads, filters, a motor and a meter"),
    "fuses": ((case, fuses, cells, case, reel), "Fuses, power cells and tool cases"),
}
for name, (row, note) in FILLS.items():

    @fitting("fill." + name, (1.8, 0.42, 0.34), note + " for one shelf board", "showroom")
    def _(p, row=row):
        gap = (1.76 - sum(WIDE[q] for q in row)) / (len(row) - 1)
        assert gap >= 0, gap
        x = -0.88
        for k, make in enumerate(row):
            make(p, x + WIDE[make] / 2, k)
            x += WIDE[make] + gap
        p.solid()
