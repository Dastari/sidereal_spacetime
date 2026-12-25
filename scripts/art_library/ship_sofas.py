"""The lounge sofas of the ships: with a corner, and straight for three. Cushions at 0.32 m, the height people sit at
(#686); the places to sit are in packages/sim/src/prefab-seats.ts and stay where they were.

blender -b --factory-startup -noaudio -P scripts/art_library/ship_sofas.py [-- --check]

Writes the corner sofa into the pinned models of the ships (ship_parts.py). ship_furniture.py writes the straight one.
Drawn like the station's pieces, the front to -Y; on a ship both look to +Y, and the corner lies at +X."""

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE / "station_furnish")]
sys.dont_write_bytecode = True

from forms import FITTINGS, fitting, strip  # noqa: E402

NAME = "prop.props_lounge.sofa_l"
LOW, TOP = 0.165, 0.32


def seat(p, x, y, shade=1.1):
    """One soft cushion with a sewn line across."""
    p.box("accent", x, y, (LOW, TOP), 0.06, 2, shade)
    with p.fine():
        m = (x[0] + x[1]) / 2
        p.plate("accent", m - 0.006, y[0] + 0.07, m + 0.006, y[1] - 0.05, TOP + 0.0008, 0, "top", 0.6)


def back(p, x, y, lean=-0.14):
    """One back cushion, its foot at y, leaning away from who sits."""
    with p.at(0, y, TOP - 0.03, 0, lean):
        p.box("accent", x, (0, 0.16), (0, 0.42), 0.06, 2, 0.98)


def pillow(p, x, y, turn, paint, size=0.32):
    with p.at(x, y, TOP + 0.01, turn, -0.38), p.pin(paint):
        p.box("primary", (-size / 2, size / 2), (-0.055, 0.055), (0, size * 0.92), 0.05, 1)


@fitting(NAME, (2.308, 1.614, 0.80), "Lounge sofa of a ship with a corner", "cabin")
def _(p):
    p.box("dark", (-1.08, 1.08), (-0.06, 0.72), (0, 0.08), 0, skip="d")
    p.box("dark", (-1.08, -0.28), (-0.74, -0.05), (0, 0.08), 0, skip="db")
    # A pale shell under the cushions, with a light along the floor.
    p.prism("primary", [(-1.15, -0.81), (-0.20, -0.81), (-0.20, -0.13), (1.15, -0.13), (1.15, 0.79), (-1.15, 0.79)], 0.07, 0.185, "z", 0.022)
    for a, b in (((-1.08, -0.812), (-0.27, -0.812)), ((-0.14, -0.132), (1.08, -0.132)), ((-0.198, -0.74), (-0.198, -0.20))):
        strip(p, "emit_a", a, b, 0.115, 0.022)
    seat(p, (-0.935, -0.215), (-0.795, 0.50), 1.16)
    seat(p, (-0.205, 0.335), (-0.115, 0.50))
    seat(p, (0.345, 0.915), (-0.115, 0.50))
    # The back runs along the wall and round the corner; the arm at the other end is the same roll.
    p.box("accent", (-1.154, 1.154), (0.655, 0.80), (0.14, 0.66), 0.045, 1, 0.74)
    p.box("accent", (-1.154, -0.95), (-0.16, 0.67), (0.14, 0.56), 0.06, 2, 0.84)
    p.box("accent", (0.93, 1.154), (-0.13, 0.67), (0.14, 0.50), 0.06, 2, 0.84)
    for x in ((-0.93, -0.215), (-0.205, 0.335), (0.345, 0.915)):
        back(p, x, 0.50)
    p.box("trim", (-1.10, 1.10), (0.70, 0.775), (0.655, 0.672), 0, skip="d")
    pillow(p, 0.73, 0.36, 0.22, "cargo:blue")
    pillow(p, -0.70, 0.34, -0.30, "paper")
    # A folded blanket over the foot of the corner.
    with p.pin("cargo:blue"):
        p.box("primary", (-0.80, -0.36), (-0.80, -0.56), (TOP - 0.01, TOP + 0.022), 0.012, shade=0.85)
    with p.pin("paper"):
        for y in (-0.765, -0.61):
            p.plate("primary", -0.80, y, -0.36, y + 0.022, TOP + 0.0235, 0, "top")


@fitting("cabin.sofa.3", (2.48, 0.86, 0.80), "Straight sofa for three", "cabin")
def _(p):
    p.box("dark", (-1.14, 1.14), (-0.34, 0.36), (0, 0.08), 0, skip="d")
    p.box("primary", (-1.23, 1.23), (-0.42, 0.42), (0.07, 0.185), 0.022)
    strip(p, "emit_a", (-1.12, -0.422), (1.12, -0.422), 0.115, 0.022)
    for i, x in enumerate((-1.055, -0.345, 0.365)):
        seat(p, (x, x + 0.69), (-0.425, 0.17), 1.1 if i % 2 else 1.18)
        back(p, (x, x + 0.69), 0.155)
    p.box("accent", (-1.24, 1.24), (0.30, 0.43), (0.14, 0.66), 0.045, 1, 0.74)
    for s in (-1, 1):
        p.box("accent", tuple(sorted((s * 1.065, s * 1.24))), (-0.42, 0.32), (0.14, 0.50), 0.06, 2, 0.84)
    p.box("trim", (-1.19, 1.19), (0.335, 0.405), (0.655, 0.672), 0, skip="d")
    pillow(p, -0.90, 0.05, 0.25, "cargo:blue")
    pillow(p, 0.92, 0.05, -0.28, "paper")


if __name__ == "__main__":
    from ship_paint import LAMPS, PAINT, rows  # noqa: E402
    from ship_parts import write  # noqa: E402

    given = {NAME: rows(FITTINGS[NAME](0))}
    tags = {tag for tag, *_ in given[NAME]}
    paint = {**PAINT, **{t: t.split("_")[1] for t in tags if t.startswith("cab_")}}
    write({NAME: lambda: given[NAME]}, [(t, *LAMPS[t]) for t in sorted(tags) if t in LAMPS], paint)
