"""Magazines of the ships with their ammunition in sight (#779): shells stand in open trays, missiles in cradles.

blender -b --factory-startup -noaudio -P scripts/art_library/ship_magazines.py [-- --check]

Writes them into the pinned models of the ships (ship_parts.py), in the outline of the boxes they replace. Drawn like
the station's pieces, the front to -Y, the back at the wall."""

import sys
from math import cos, pi, sin
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE / "station_furnish")]
sys.dont_write_bytecode = True

from forms import FITTINGS, fitting, handle, panel, strip, ticks  # noqa: E402
from paints import PAINTS, table  # noqa: E402

# Brass, a red and an amber tip, and the white and orange of a missile: the same on every ship.
PAINTS["shell"] = table("#e0a13a", "#e0402a", "#ffb52e", "#7a4a1c", "#e0a13a", "#1a1208", "#ffb45e", "#ff9430", 1.0, 1.0)
PAINTS["missile"] = table("#eef0ec", "#ff5a1f", "#d63a24", "#5b626c", "#9aa3b5", "#15181d", "#ffb45e", "#ff9430", 1.0, 1.0)
SIZE = {
    "magazine.ballistic.sm": (0.718, 0.726, 1.164), "magazine.ballistic.md": (1.618, 0.726, 1.358), "magazine.ballistic.lg": (1.618, 1.624, 1.552),
    "magazine.missile.md": (1.618, 0.726, 1.358), "magazine.missile.lg": (2.618, 1.624, 1.746),
}  # fmt: skip


def shell(p, x, y, z, r, h, tip="secondary", sides=8):
    """A standing shell: brass case, dark neck, coloured point."""
    with p.pin("shell"):
        p.lathe("primary", [(r, z), (r, z + h * 0.58), (r * 0.74, z + h * 0.66)], (x, y), sides, sharp=0.5)
        p.lathe(tip, [(r * 0.74, z + h * 0.66), (r * 0.66, z + h * 0.82), (0.0, z + h)], (x, y), sides, sharp=0.3)


def missile(p, x, y, z, r, h):
    with p.pin("missile"):
        p.lathe("primary", [(r * 0.8, z), (r, z + 0.03), (r, z + h * 0.62)], (x, y), 10, sharp=0.5)
        p.lathe("secondary", [(r, z + h * 0.62), (r, z + h * 0.70)], (x, y), 10)
        p.lathe("primary", [(r, z + h * 0.70), (r, z + h * 0.76)], (x, y), 10)
        p.lathe("accent", [(r, z + h * 0.76), (r * 0.72, z + h * 0.90), (0.0, z + h)], (x, y), 10, sharp=0.3)
        for k in range(4):
            with p.at(x, y, 0, pi / 4 + k * pi / 2):
                p.prism("secondary", [(r * 0.9, z + 0.02), (r * 1.62, z + 0.0), (r * 1.62, z + h * 0.10), (r * 0.9, z + h * 0.24)], -0.007, 0.007, "y", 0)


def tub(p, a, f, b, top, bays):
    """The armoured case: pale walls, doors in the second colour, a dark tray to stand things in."""
    p.box("dark", (-a + 0.05, a - 0.05), (f + 0.06, b - 0.02), (0, 0.075), 0, skip="d")
    wall = 0.055
    for s in (-1, 1):
        x0, x1 = sorted((s * a, s * (a - wall)))
        p.box("primary", (x0, x1), (f + 0.03, b), (0.065, top), 0.018)
    p.box("primary", (-a + wall, a - wall), (f + 0.03, f + 0.03 + wall), (0.065, top - 0.05), 0.014, skip="lr")
    p.box("dark", (-a + wall, a - wall), (f + 0.03 + wall, b - 0.01), (0.10, top - 0.22), 0, skip="dlrf")
    w = 2 * (a - 0.05) / bays
    for i in range(bays):
        x = -a + 0.05 + i * w
        panel(p, "secondary", x + 0.02, 0.12, x + w - 0.02, top - 0.17, f + 0.03, 0.045, 0.028, 0.010)
        handle(p, x + w / 2 - 0.09, x + w / 2 + 0.09, top - 0.24, f - 0.002, "trim")
    ticks(p, -a + 0.06, top - 0.145, 2 * a - 0.12, 0.05, f + 0.0285)


def spine(p, a, b, top, high):
    """The back wall with the hoist: two rails, a lamp over the tray and the way up to the guns."""
    p.box("primary", (-a, a), (b - 0.085, b), (top - 0.05, high - 0.05), 0.02)
    for s in (-1, 1):
        x0, x1 = sorted((s * a, s * (a - 0.085)))
        p.box("secondary", (x0, x1), (b - 0.15, b - 0.06), (top - 0.06, high), 0.02)
    p.box("trim", (-a + 0.06, a - 0.06), (b - 0.17, b - 0.07), (high - 0.10, high - 0.025), 0.016)
    strip(p, "emit_b", (-a + 0.12, b - 0.172), (a - 0.12, b - 0.172), high - 0.085, 0.035)


def ballistic(name, bays, across, deep, r, h):
    w, d, high = SIZE[name]
    a, f, b, top = w / 2, -d / 2, d / 2, high * 0.60

    @fitting("module." + name, (w, d, high), "Shells in an open tray", "ammunition")
    def _(p):
        tub(p, a, f, b, top, bays)
        spine(p, a, b, top, high)
        z = top - 0.22
        inner = 2 * (a - 0.07)
        front, back = f + 0.11 + r, b - 0.115 - r
        for j in range(deep):
            y = front + (back - front) * j / max(1, deep - 1)
            for i in range(across):
                x = -inner / 2 + inner * (i + 0.5) / across
                shell(p, x, y, z, r, h, "accent" if i // max(1, across // bays) % 2 else "secondary")
        # Walls between the trays, and the feed that carries shells up behind them.
        for i in range(1, bays):
            x = -a + 0.05 + i * 2 * (a - 0.05) / bays
            p.box("trim", (x - 0.018, x + 0.018), (f + 0.08, b - 0.08), (top - 0.22, top + 0.02), 0.01)
        for i in range(bays):
            x = -a + 0.05 + (i + 0.5) * 2 * (a - 0.05) / bays
            p.box("accent", (x - 0.13, x + 0.13), (b - 0.125, b - 0.08), (top + 0.02, high - 0.12), 0.014)
            with p.pin("shell"):
                n = max(2, int((high - 0.16 - top) / 0.085))
                for k in range(n):
                    zz = top + 0.055 + k * (high - 0.2 - top) / n
                    p.box("primary", (x - 0.10, x + 0.035), (b - 0.150, b - 0.12), (zz, zz + 0.05), 0.010)
                    p.box("secondary", (x + 0.035, x + 0.10), (b - 0.145, b - 0.12), (zz + 0.008, zz + 0.042), 0.010)


def missiles(name, bays, across, deep, r):
    w, d, high = SIZE[name]
    a, f, b, top = w / 2, -d / 2, d / 2, high * 0.38

    @fitting("module." + name, (w, d, high), "Missiles standing in cradles", "ammunition")
    def _(p):
        tub(p, a, f, b, top, bays)
        spine(p, a, b, top, high * 0.80)
        inner, h = 2 * (a - 0.07), high - top + 0.18
        front, back = f + 0.17 + r, b - 0.20 - r
        rows = [(front + back) / 2] if deep == 1 else [front + (back - front) * j / (deep - 1) for j in range(deep)]
        for y in rows:
            for i in range(across):
                missile(p, -inner / 2 + inner * (i + 0.5) / across, y, top - 0.21, r, h - 0.01)
            # The clamp that holds a row: a bar behind it and a bow round each missile.
            z = top + (high - top) * 0.30
            p.box("trim", (-a + 0.03, a - 0.03), (y + r * 1.02, y + r * 1.02 + 0.05), (z - 0.03, z + 0.03), 0.012)
            for i in range(across):
                x = -inner / 2 + inner * (i + 0.5) / across
                bow = [(x + r * 1.1 * cos(t), y + r * 1.1 * sin(t), z) for t in (0.35, -0.25, -0.85, -pi / 2, -pi + 0.85, -pi + 0.25, -pi - 0.35)]
                p.tube("accent", bow, 0.02, 4)
            for s in (-1, 1):
                x0, x1 = sorted((s * (a - 0.005), s * (a - 0.05)))
                p.box("secondary", (x0, x1), (y + r * 0.7, y + r * 1.02 + 0.06), (top - 0.03, z + 0.05), 0.014)


ballistic("magazine.ballistic.sm", 1, 4, 3, 0.066, 0.36)
ballistic("magazine.ballistic.md", 2, 8, 3, 0.076, 0.42)
ballistic("magazine.ballistic.lg", 2, 6, 5, 0.108, 0.52)
missiles("magazine.missile.md", 2, 4, 1, 0.125)
missiles("magazine.missile.lg", 3, 6, 3, 0.14)

if __name__ == "__main__":
    from ship_paint import LAMPS, PAINT, rows  # noqa: E402
    from ship_parts import write  # noqa: E402

    given = {name: rows(FITTINGS["module." + name](0)) for name in SIZE}
    tags = {tag for faces in given.values() for tag, *_ in faces}
    paint = {**PAINT, **{t: t.split("_")[1] for t in tags if t.startswith("cab_")}}
    write({name: (lambda n=name: given[n]) for name in SIZE}, [(t, *LAMPS[t]) for t in sorted(tags) if t in LAMPS], paint)
