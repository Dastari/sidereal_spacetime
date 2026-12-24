"""The sick bay bed of the ships, in the look of the station's own (`bed.medical` in station_furnish/living.py).

blender -b --factory-startup -noaudio -P scripts/art_library/ship_medical_bed.py [-- --check]

Metres, Z up, the middle of the bed on the deck; the pillow lies at -X and people get in from +Y. It keeps the size
and the lying height of the bed it replaces: packages/sim/src/prefab-seats.ts. It carries the approved medical mark,
never a cross. Paint: the theme slots are the colours of the ship, `med_<hex>` (cloth and the mark) is the same on
every ship. --check writes nothing and fails on a difference."""

import sys
from math import pi
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE / "station_furnish")]
sys.dont_write_bytecode = True

from forms import FITTINGS, fillet, fitting, handle, medmark, panel, screen, strip  # noqa: E402

from ship_parts import write  # noqa: E402

NAME = "prop.props_quarters.bed_single"
# Cloth and print. The two greens are those of packages/content/src/station-medical-mark.ts.
FIXED = {"linen": "e9f0ee", "pillow": "f7faf9", "cover": "15867a", "seam": "0f665d", "mint": "2ff0a4", "slate": "2b3a3d"}
LAMPS = [
    ("emit_a@low-bed", None, 0.9),
    ("emit_a@low-bed-dim", None, 0.12),
    ("emit_a@low-bed-mid", None, 0.42),
    ("emit_c@low-bed-mark", [0.0284, 0.8714, 0.3712], 1.0),
]
PAINT = {}


def cloth(p, colour, x, y, z, bevel, steps=2, skip=""):
    with p.pin(colour):
        p.box("primary", x, y, z, bevel, steps, skip=skip)


@fitting(NAME, (2.0, 1.1, 0.592), "Sick bay bed of a ship", "medical")
def _(p):
    p.box("dark", (-0.80, 0.80), (-0.31, 0.31), (0, 0.10), 0, skip="d")
    p.prism("primary", [(-0.40, 0.085), (0.40, 0.085), (0.462, 0.15), (0.462, 0.35), (-0.462, 0.35), (-0.462, 0.15)], -0.95, 0.95, "x", 0.018, 2)
    p.box("secondary", (-0.945, 0.945), (-0.485, 0.485), (0.338, 0.40), 0.016, 2)
    cloth(p, "linen", (-0.935, 0.935), (-0.445, 0.445), (0.39, 0.482), 0.042)
    # The cover: turned back at the chest, two sewn channels, the mark between them.
    cloth(p, "cover", (-0.20, 0.925), (-0.468, 0.468), (0.396, 0.496), 0.04)
    cloth(p, "pillow", (-0.34, -0.17), (-0.472, 0.472), (0.394, 0.504), 0.044)
    with p.pin("seam"):
        for x in (-0.03, 0.72):
            p.plate("primary", x, -0.42, x + 0.022, 0.42, 0.4975, 0, "top")
    with p.pin("mint"):
        r, cx = 0.235, 0.355
        for q in ([(-1.0, 0.2), (0.0, -0.9), (0.0, -0.33), (-0.48, 0.2)], [(0.0, -0.9), (1.0, 0.2), (0.48, 0.2), (0.0, -0.33)],
                  [(0.0, 0.08), (0.42, 0.5), (0.0, 0.92), (-0.42, 0.5)]):
            p.flat("primary", [(cx - r * a, -r * b) for a, b in q], 0, 0, 0.4985, "top")
    cloth(p, "pillow", (-0.895, -0.53), (-0.315, 0.315), (0.462, 0.566), 0.05, 3)
    # Ends: a cushioned board in the ship's colour. The foot shows the mark to the room.
    for s, top in ((-1, 0.592), (1, 0.565)):
        a, b = sorted((s * 1.0, s * 0.932))
        p.prism("primary", [(-0.50, 0.05), (0.50, 0.05), (0.50, top - 0.07), (0.43, top), (-0.43, top), (-0.50, top - 0.07)], a, b, "x", 0.02, 2)
        with p.at(s * 1.0, 0, 0, s * pi / 2):
            p.plate("dark", -0.34, 0.12, 0.34, top - 0.07, -0.002, 0.05)
            p.plate("accent", -0.34, 0.075, 0.34, 0.10, -0.002, 0)
            if s > 0:
                medmark(p, 0, 0.312, 0.15, -0.004)
            else:
                p.plate("emit_a", -0.22, 0.30, 0.22, 0.335, -0.004, 0.015)
    for s in (0, 1):
        with p.at(0, 0, 0, s * pi):
            # y looks out of the side: 0.462 is its face.
            strip(p, "emit_a", (-0.90, -0.466), (0.90, -0.466), 0.152, 0.02)
            if s:
                panel(p, "primary", 0.02, 0.19, 0.86, 0.325, -0.462, 0.025, 0.02, 0.008, 0.95)
                handle(p, 0.30, 0.58, 0.262, -0.482)
            else:
                panel(p, "primary", -0.86, 0.19, 0.86, 0.325, -0.462, 0.025, 0.02, 0.008, 0.95)
    # Reader at the feet: pulse and breath, for whoever stands beside the bed.
    with p.at(0.52, 0.462, 0, pi):
        p.box("secondary", (-0.30, 0.30), (-0.052, 0.01), (0.135, 0.38), 0.018, 2)
        p.plate("dark", -0.275, 0.158, 0.275, 0.357, -0.0535, 0.02)
        screen(p, -0.25, 0.178, 0.36, 0.158, -0.055, "chart")
        medmark(p, 0.195, 0.262, 0.045, -0.0555)
    # Rails: up along the wall side, short at the head where people get in.
    for y, x0, x1 in ((-0.505, -0.62, 0.42), (0.505, -0.86, -0.50)):
        p.tube("metal", fillet([(x0, y, 0.30), (x0, y, 0.574), (x1, y, 0.574), (x1, y, 0.30)], 0.06), 0.015, 6)
        for x in (x0, x1):
            p.box("dark", (x - 0.03, x + 0.03), (y - 0.022, y + 0.022) if y < 0 else (y - 0.022, y + 0.022), (0.30, 0.392), 0.008)
    # The outline of the bed it replaces, 1.1 m wide, ends at the reader and the wall side bumper.
    p.box("dark", (-0.70, 0.70), (-0.55, -0.46), (0.345, 0.385), 0.014)
    p.box("dark", (-0.40, 0.14), (0.46, 0.55), (0.345, 0.385), 0.014)


def surface(slot, shade, pin):
    if pin == "mark":
        return "emit_c@low-bed-mark"
    if slot.startswith("emit"):
        return "emit_a@low-bed" + ("" if shade > 0.6 else "-mid" if shade > 0.2 else "-dim")
    if pin:
        tag = "med_" + FIXED[pin]
        PAINT[tag] = [(int(FIXED[pin][i : i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4)]
        return tag
    return slot


def rows():
    p = FITTINGS[NAME](0)
    return [(surface(p.slots[i], p.shades[i], p.pins[i]), [p.verts[k] for k in f], p.normals[i]) for i, f in enumerate(p.faces)]


write({NAME: rows}, LAMPS, PAINT)
