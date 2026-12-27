"""What is worked on in the refit dock: a length of hull on its cradles, plates that hang in the frames, an engine on a stand."""

from contextlib import nullcontext
from math import atan2, cos, hypot, pi, sin

from forms import GRAPHITE, STEEL, fitting, octagon

PRIMER, SKIN = "cargo:amber", "cargo:white"
# The cut through the hull, back to front: flat bottom, two chamfers, flat roof.
SECTION = [(-1.1, 0.8), (1.1, 0.8), (1.7, 1.35), (1.7, 2.15), (1.15, 2.8), (-1.15, 2.8), (-1.7, 2.15), (-1.7, 1.35)]


def skin(p, x0, x1, edge, paint, stripe=False):
    """One armour plate of the hull over an edge of the section, thick and bevelled as on every ship of the game."""
    a, b = SECTION[edge], SECTION[(edge + 1) % 8]
    d = (b[0] - a[0], b[1] - a[1])
    half = hypot(*d) / 2
    with p.at((x0 + x1) / 2, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0, atan2(d[1], d[0])):
        w = (x1 - x0) / 2
        with p.pin(paint) if paint else nullcontext():
            p.box("primary", (-w + 0.03, w - 0.03), (-half + 0.02, half - 0.02), (-0.20, -0.04), 0.045, 2)
        if stripe:
            p.box("accent", (-w + 0.03, w - 0.03), (-0.07, 0.07), (-0.215, -0.19), 0.008, skip="u")
        if edge == 0:  # under the belly nobody sees fittings
            return
        p.box("secondary", (-w * 0.55, w * 0.1), (-half * 0.45, half * 0.35), (-0.235, -0.19), 0.02, shade=1.3, skip="u")
        with p.fine():
            for s in (-1, 1):
                for t in (-1, 1):
                    p.box("metal", (s * (w - 0.15) - 0.035, s * (w - 0.15) + 0.035), (t * (half - 0.13) - 0.035, t * (half - 0.13) + 0.035), (-0.222, -0.19), 0, shade=0.8, skip="u")


@fitting("hull.section.6", (6, 4, 3.1), "A length of ship's hull on cradles: frames bare in the middle, its cables open, new plates at both ends", "combat")
def _(p):
    xs = (-2.7, -1.35, 0.0, 1.35, 2.7)
    # Cradles with rubber on top, a stop on either side.
    for x in (-2.05, 0.0, 2.05):
        p.box("metal", (x - 0.16, x + 0.16), (-1.55, 1.55), (0, 0.14), 0.02, shade=GRAPHITE * 1.8, skip="d")
        p.box("metal", (x - 0.07, x + 0.07), (-1.5, 1.5), (0.14, 0.42), 0, shade=GRAPHITE * 1.5, skip="d")
        p.box("dark", (x - 0.16, x + 0.16), (-1.15, 1.15), (0.42, 0.56), 0.02, shade=1.5)
        for s in (-1, 1):
            with p.pin("safety"):
                p.prism("primary", [(s * 1.62, 0.14), (s * 1.44, 0.14), (s * 1.30, 0.62), (s * 1.62, 1.02)][::-s], x - 0.12, x + 0.12, "x", 0.02, 1)
    # Frames and long beams in primer.
    with p.pin(PRIMER):
        for x in xs:
            p.tube("primary", [(x, y * 0.955, 1.8 + (z - 1.8) * 0.95) for y, z in SECTION], 0.065, 6, closed=True)
        for k in (2, 3, 4, 5, 6, 7):
            y, z = SECTION[k]
            p.tube("primary", [(-2.7, y * 0.955, 1.8 + (z - 1.8) * 0.95), (2.7, y * 0.955, 1.8 + (z - 1.8) * 0.95)], 0.045, 6)
    # The deck inside: plates, and the bay for the cables along the back.
    p.box("secondary", (-2.75, 2.75), (-1.02, 1.02), (0.88, 0.96), 0.01, shade=1.2, skip="d")
    for x in (-2.0, -0.67, 0.67, 2.0):
        p.box("metal", (x - 0.6, x + 0.6), (-0.95, 0.45), (0.96, 0.985), 0.012, shade=STEEL, skip="d")
    # Skin: whole at both ends, open in the two middle bays where the work is.
    F = None  # the paint of the room
    for edge, bays in ((0, (0, 1, 2, 3)), (1, (0, 1, 2, 3)), (2, (0, 1, 2, 3)), (3, (0, 1, 2, 3)), (4, (0, 3)), (5, (0, 3)), (6, (0, 3)), (7, (0, 1, 2, 3))):
        for k in bays:
            skin(p, xs[k], xs[k + 1], edge, {2: SKIN, 6: SKIN, 4: SKIN, 1: F, 7: F}.get(edge, F if k in (0, 3) else SKIN), edge in (2, 6))
    # Three cables and a pipe along the open back, from the box at one end to the box at the other.
    for x in (-1.22, 1.0):
        p.box("primary", (x, x + 0.22), (1.30, 1.56), (1.30, 1.98), 0.02, 2)
        p.box("emit_a", (x + 0.05, x + 0.17), (1.288, 1.30), (1.80, 1.86), 0)
    for slot, z in (("accent", 1.45), ("trim", 1.60), ("secondary", 1.75)):
        with p.pin({"accent": "cargo:red", "trim": "cargo:amber", "secondary": "cargo:blue"}[slot]):
            p.tube("primary", [(-1.02, 1.43, z), (-0.35, 1.38, z - 0.05), (0.35, 1.38, z - 0.05), (1.02, 1.43, z)], 0.035, 6)
    # A machine base waits on the deck, bolted down.
    p.box("metal", (-0.62, 0.62), (-0.42, 0.42), (0.985, 1.12), 0.02, shade=GRAPHITE * 1.6, skip="d")
    p.prism("primary", octagon(-0.48, 1.12, 0.48, 1.62, 0.10), -0.32, 0.32, "y", 0.03, 2)
    p.box("accent", (-0.44, 0.44), (-0.335, -0.318), (1.30, 1.38), 0)
    # The work lamp hangs from the middle frame.
    p.box("metal", (-0.5, 0.5), (-0.06, 0.06), (2.60, 2.68), 0.01, shade=GRAPHITE * 1.6)
    p.box("emit_b", (-0.45, 0.45), (-0.045, 0.045), (2.575, 2.60), 0, skip="u")
    p.light(0, -0.2, 2.4, "warm", 16, 0.5)
    p.solid((-2.75, -1.75, 2.75, 1.75, 3.0))


def feet(p):
    """Two blocks of rubber on the floor carry the weight of the plate."""
    for x in (-0.7, 0.7):
        p.box("dark", (x - 0.16, x + 0.16), (-0.15, 0.13), (0, 0.10), 0.015, shade=1.5, skip="d")


@fitting("plate.hull.2", (2.4, 0.4, 2.6), "A new armour plate, hung in its frame: bevelled blocks, a stripe, a lamp", "combat")
def _(p):
    p.box("metal", (-1.05, 1.05), (0.02, 0.12), (0.08, 2.5), 0.02, shade=GRAPHITE * 1.6)
    feet(p)
    p.box("primary", (-1.12, 1.12), (-0.12, 0.05), (0.04, 0.86), 0.05, 2)
    with p.pin(SKIN):
        p.box("primary", (-1.12, 0.28), (-0.15, 0.05), (0.92, 1.92), 0.05, 2)
        p.box("primary", (-1.12, 1.12), (-0.12, 0.05), (1.98, 2.54), 0.05, 2)
    p.box("primary", (0.34, 1.12), (-0.12, 0.05), (0.92, 1.92), 0.05, 2)
    p.box("accent", (-1.04, 1.04), (-0.13, -0.11), (0.60, 0.70), 0, skip="b")
    p.box("secondary", (0.50, 0.96), (-0.16, -0.10), (1.10, 1.74), 0.02, shade=1.4, skip="b")
    for z in (1.22, 1.42, 1.62):
        p.box("dark", (0.56, 0.90), (-0.166, -0.158), (z - 0.05, z + 0.03), 0, skip="b")
    p.box("emit_a", (-0.95, -0.25), (-0.158, -0.148), (1.72, 1.78), 0, skip="b")
    for x in (-0.9, 0.9):
        p.tube("metal", [(x, 0.0, 2.5), (x, 0.0, 2.62)], 0.03, 6, shade=STEEL)


@fitting("plate.hull.open.2", (2.4, 0.4, 2.6), "A plate half done: ribs in primer, its cables open, the first blocks on", "combat")
def _(p):
    with p.pin(PRIMER):
        for x in (-1.06, -0.36, 0.36, 1.06):
            p.box("primary", (x - 0.05, x + 0.05), (-0.06, 0.10), (0.06, 2.5), 0.012)
        for z in (0.10, 0.88, 1.68, 2.46):
            p.box("primary", (-1.10, 1.10), (-0.03, 0.08), (z - 0.05, z + 0.05), 0.012)
    feet(p)
    p.box("primary", (-1.12, 1.12), (-0.14, -0.03), (0.04, 0.82), 0.045, 2)
    with p.pin(SKIN):
        p.box("primary", (0.02, 1.12), (-0.14, -0.03), (1.74, 2.54), 0.045, 2)
    p.box("primary", (-0.98, -0.72), (-0.10, 0.04), (1.12, 1.44), 0.02, 2)
    p.box("emit_a", (-0.92, -0.78), (-0.106, -0.10), (1.34, 1.39), 0, skip="b")
    p.box("primary", (0.72, 0.98), (-0.10, 0.04), (1.12, 1.44), 0.02, 2)
    for paint, z in (("cargo:red", 1.18), ("cargo:amber", 1.28), ("cargo:blue", 1.38)):
        with p.pin(paint):
            p.tube("primary", [(-0.72, -0.03, z), (-0.3, -0.07, z - 0.04), (0.3, -0.07, z - 0.04), (0.72, -0.03, z)], 0.03, 6)
    for x in (-0.9, 0.9):
        p.tube("metal", [(x, 0.03, 2.5), (x, 0.03, 2.62)], 0.03, 6, shade=STEEL)


@fitting("engine.stand.3", (3, 2, 2), "A ship's engine on its assembly stand: one cover off, pipes and pumps open, the nozzle still bright", "combat")
def _(p):
    # The stand: two trestles on a frame with wheels.
    with p.pin("safety"):
        for s in (-1, 1):
            p.box("primary", (-1.3, 1.1), (s * 0.62 - 0.06, s * 0.62 + 0.06), (0.14, 0.28), 0.015)
        for x in (-0.95, 0.75):
            p.prism("primary", [(-0.68, 0.28), (0.68, 0.28), (0.40, 0.72), (-0.40, 0.72)], x - 0.08, x + 0.08, "x", 0.02, 1)
    for x in (-1.15, 0.95):
        for s in (-1, 1):
            with p.at(x, s * 0.62, 0.09, 0, pi / 2):
                p.lathe("dark", [(0, -0.05), (0.09, -0.05), (0.09, 0.05), (0, 0.05)], (0, 0), 10, shade=1.6)
    # The casing lies along the stand; its axis is 1.22 m high.
    with p.at(0, 0, 1.22):
        p.prism("primary", octagon(-0.52, -0.52, 0.52, 0.52, 0.18), -1.25, -0.35, "x", 0.05, 2)
        p.prism("metal", octagon(-0.40, -0.40, 0.40, 0.40, 0.15), -0.35, 0.62, "x", 0.02, 1, GRAPHITE * 1.9)
        with p.pin(SKIN):
            p.prism("primary", octagon(-0.54, -0.54, 0.54, 0.54, 0.18), 0.40, 0.72, "x", 0.05, 2)
        for x in (-1.0, -0.6):
            p.prism("accent", octagon(-0.528, -0.528, 0.528, 0.528, 0.18), x - 0.05, x + 0.05, "x", 0)
        # Where the cover is off: ring pipes and two pumps.
        for x in (-0.22, 0.02, 0.26):
            with p.pin(("cargo:red", "cargo:amber", "cargo:blue")[round((x + 0.22) / 0.24)]):
                p.tube("primary", [(x, cos(a) * 0.44, sin(a) * 0.44) for a in (k * pi / 6 for k in range(12))], 0.035, 6, closed=True)
        for x in (-0.10, 0.14):
            p.box("metal", (x - 0.08, x + 0.08), (-0.56, -0.36), (-0.14, 0.16), 0.02, 2, STEEL)
        with p.at(0.72, 0, 0, 0, 0, pi / 2):
            p.lathe("metal", [(0.44, 0), (0.44, 0.08), (0.26, 0.20), (0.24, 0.30), (0.34, 0.52), (0.46, 0.76), (0.43, 0.76), (0.30, 0.52), (0.18, 0.30), (0, 0.26)], (0, 0), 18, shade=STEEL * 1.1)
            p.lathe("accent", [(0.475, 0.70), (0.475, 0.77), (0.43, 0.77)], (0, 0), 18)
    # The cover leans on the stand.
    with p.at(-0.1, -0.86, 0.0, 0, -0.22):
        p.box("primary", (-0.5, 0.5), (-0.05, 0.03), (0.03, 0.86), 0.03, 2)
        p.box("accent", (-0.44, 0.44), (-0.058, -0.048), (0.62, 0.70), 0, skip="b")
    p.solid((-1.5, -1.0, 1.5, 0.75, 1.8))
