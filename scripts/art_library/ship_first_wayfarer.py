"""Two pieces of the first Wayfarer in the drawing of the newer ships: the pilot's command station and the wall shelf
that other ships carry too. ship_furniture.py writes them. Each keeps the box, the origin and the way it faces of the
piece it replaces, so the layouts, the collision and the pilot's chair stay as they are.

The drawings here are already in the frame of the ship (front to +Y); `turned` in ship_paint.py turns them back."""

from math import cos, pi, sin

from cabin import BLUE, book, mug, post, pot_plant
from forms import fitting, strip
from green import leaf

STEP = 0.10
# Origin at the middle of the chair, the bow to +Y.
OUTLINE = [(-1.84, -0.93), (1.84, -0.93), (1.84, 0.40), (1.62, 1.02), (1.10, 1.50), (0.50, 1.62), (-0.50, 1.62), (-1.10, 1.50), (-1.62, 1.02), (-1.84, 0.40)]
BOX = {
    "props_bridge.command_station": ([-1.892649, -0.99, 0], [1.892648, 1.64, 1.387481]),
    "props_lounge.shelf_unit": ([-0.6, 0, 0], [0.6, 0.362, 1.0]),
}


def shrink(by):
    return [(x * (1 - by / 1.84), 0.345 + (y - 0.345) * (1 - by / 1.27)) for x, y in OUTLINE]


@fitting("props_bridge.command_station", (3.785, 3.28, 1.387), "Command station: a low step with a round desk of eleven screens before the pilot's chair", "cabin")
def _(p):
    with p.at(0, 0, 0, pi):
        # The step: a pale rim, a dark floor to stand on, light all round.
        p.loft("dark", [(0, shrink(0.05)), (0.035, shrink(0.05))], 0, skip="ud")
        p.loft("primary", [(0.03, OUTLINE), (STEP, OUTLINE)], 0.016, 1)
        for i in range(len(OUTLINE)):
            strip(p, "emit_a", OUTLINE[i - 1], OUTLINE[i], 0.052, 0.016, 0.003)
        p.loft("dark", [(STEP - 0.01, shrink(0.13)), (STEP + 0.004, shrink(0.13))], 0, skip="d", shade=1.5)
        with p.fine():
            for y in (-0.62, -0.40, -0.18):  # grip before the chair
                p.box("metal", (-0.46, 0.46), (y - 0.012, y + 0.012), (STEP + 0.003, STEP + 0.010), 0, shade=0.8, skip="d")
        for s in (-1, 1):  # the way in is marked
            p.plate("accent", s * 1.15 - 0.42, -0.905, s * 1.15 + 0.42, -0.865, STEP + 0.002, 0, "top", 1.1)
        # The desk: straight to the left and right of the pilot, round to the bow.
        inner, outer = (0.86, 0.40, 0.48), (1.46, 0.36, 1.04)  # reach to the side, start and radius of the round corner
        turn = [pi / 2 * i / 3 for i in range(4)]
        edge = lambda way, a: (way[0] - way[2] + way[2] * cos(a), way[1] + way[2] * sin(a))
        right = [((0.86, -0.66), (1.46, -0.66)), ((0.86, -0.13), (1.46, -0.13))] + [(edge(inner, a), edge(outer, a)) for a in turn]
        joints = right + [((-i[0], i[1]), (-o[0], o[1])) for i, o in right[::-1]]
        with p.at(0, 0, STEP):
            post(p, joints, ["list", "wave", "bars", "chart", "list", "chart", "bars", "wave", "list", "bars", "wave"], ((0, 0), (len(joints) - 1, 0)))
        # What the hands use: a pair of levers to the right, a stick to the left, and a mug.
        z = STEP + 0.70
        for x, up in ((1.02, 0.20), (1.12, -0.12)):
            p.cbox("dark", (x - 0.035, x + 0.035), (-0.52, -0.28), (z - 0.06, z + 0.035), 0.012, 0.004, skip="d")
            with p.at(x, -0.40, z + 0.02, 0, up):
                p.box("metal", (-0.009, 0.009), (-0.009, 0.009), (0, 0.13), 0, shade=1.2)
                p.box("accent", (-0.032, 0.032), (-0.022, 0.022), (0.115, 0.165), 0.010)
        p.lathe("dark", [(0.075, z - 0.06), (0.075, z + 0.02), (0.04, z + 0.045), (0, z + 0.045)], (-1.06, -0.40), 12, sharp=0.5)
        with p.at(-1.06, -0.40, z + 0.03, 0, -0.10):
            p.tube("metal", [(0, 0, 0), (0, 0, 0.10)], 0.012, 6)
            p.cbox("dark", (-0.024, 0.024), (-0.026, 0.026), (0.08, 0.20), 0.008, 0.006, shade=1.8)
            p.box("emit_b", (-0.012, 0.012), (-0.010, 0.014), (0.20, 0.208), 0)
        mug(p, -1.13, -0.17, z + 0.02, "cargo:blue", 2.2)


@fitting("props_lounge.shelf_unit", (1.2, 0.724, 1.0), "Wall shelf: books, a plant that hangs down, a small sea in a glass and things from the journey", "cabin")
def _(p):
    wall, front = 0.0, 0.345
    with p.at(0, 0, 0, pi):
        # Pale sides and a blue back, wooden shelves with a warm light under each.
        for x in (-0.586, 0.586):
            p.box("primary", (x - 0.014, x + 0.014), (wall, front), (0, 1.0), 0.009)
        p.box("secondary", (-0.572, 0.572), (wall, 0.018), (0.02, 0.98), 0, shade=BLUE * 1.2)
        with p.pin("wood"):
            for z, d in ((0.012, 0.0), (0.335, 0.012), (0.655, 0.012), (0.962, 0.0)):
                p.box("primary", (-0.572, 0.572), (0.018, front - d), (z, z + 0.026), 0.005, shade=1.05)
        for z in (0.324, 0.644, 0.951):
            p.box("emit_b", (-0.54, 0.54), (front - 0.045, front - 0.027), (z, z + 0.011), 0)
        # Below: books upright and lying, a box for small things.
        x = -0.54
        for w, h, paint in ((0.040, 0.23, "cargo:red"), (0.032, 0.25, "cargo:blue"), (0.046, 0.21, "paper"), (0.034, 0.24, "cargo:amber"), (0.040, 0.22, "cargo:blue"), (0.032, 0.25, "leaf")):
            with p.pin(paint):
                p.box("primary", (x, x + w - 0.004), (0.07, 0.285), (0.038, 0.038 + h), 0.004)
            with p.fine(), p.pin("paper"):
                p.box("primary", (x + 0.005, x + w - 0.009), (0.085, 0.283), (0.038 + h, 0.040 + h), 0, skip="d")
            x += w
        with p.at(x + 0.018, 0.178, 0.040, 0, 0, 0.16), p.pin("cargo:red"):
            p.box("primary", (0, 0.034), (-0.107, 0.107), (0, 0.22), 0.004)
        for k, (paint, a) in enumerate((("cargo:blue", 0.06), ("cargo:amber", -0.10), ("paper", 0.12))):
            book(p, 0.06, 0.18, 0.038 + k * 0.034, 0.24, 0.19, paint, a, 0.032)
        mug(p, 0.05, 0.18, 0.142, "cargo:red", 0.6)
        p.cbox("dark", (0.27, 0.54), (0.07, 0.30), (0.038, 0.235), 0.02, 0.008, shade=1.7)
        p.box("accent", (0.265, 0.545), (0.065, 0.305), (0.195, 0.250), 0.008)
        p.box("metal", (0.37, 0.44), (0.302, 0.314), (0.150, 0.185), 0.003, shade=1.3)
        # Middle: a small sea in a glass, a model of a planet, a photo.
        p.cbox("dark", (-0.52, -0.12), (0.06, 0.30), (0.361, 0.395), 0.02, 0.006)
        p.box("emit_a", (-0.50, -0.14), (0.08, 0.28), (0.395, 0.57), 0, shade=0.42, skip="d")
        p.cbox("dark", (-0.52, -0.12), (0.06, 0.30), (0.570, 0.600), 0.02, 0.006)
        with p.pin("leaf"):
            for x, h, w in ((-0.46, 0.13, 0.012), (-0.435, 0.09, 0.010), (-0.20, 0.11, 0.012), (-0.18, 0.07, 0.010)):
                p.box("accent", (x - w, x + w), (0.281, 0.283), (0.395, 0.395 + h), 0, shade=1.0)
        with p.pin("cargo:amber"):
            for x, z in ((-0.36, 0.50), (-0.27, 0.45), (-0.31, 0.535)):
                p.prism("primary", [(x - 0.022, z), (x, z - 0.011), (x + 0.016, z), (x + 0.028, z - 0.010), (x + 0.028, z + 0.010), (x + 0.016, z), (x, z + 0.011)], 0.281, 0.284, "y", 0, 1, 1.3)
        p.lathe("metal", [(0.055, 0.361), (0.055, 0.373), (0.010, 0.385), (0.010, 0.42)], (0.06, 0.18), 12, shade=1.2, sharp=0.5)
        with p.pin("cargo:amber"):
            r = 0.080
            p.lathe("primary", [(r * sin(pi * i / 8), 0.495 - r * cos(pi * i / 8)) for i in range(9)], (0.06, 0.18), 16, shade=1.1, sharp=-1)
        with p.at(0.06, 0.18, 0.495, 0, 0.35, 0.2), p.pin("paper"):
            p.lathe("primary", [(0.100, -0.002), (0.132, -0.002), (0.132, 0.002), (0.100, 0.002), (0.100, -0.002)], (0, 0), 20, shade=0.95)
        with p.at(0.36, 0.13, 0.361, 0, 0.16):
            p.box("metal", (-0.11, 0.11), (-0.008, 0.008), (0, 0.19), 0.004, shade=1.3)
            p.box("emit_a", (-0.095, 0.095), (0.008, 0.010), (0.015, 0.175), 0, shade=0.35)
            p.box("emit_b", (-0.02, 0.055), (0.010, 0.0115), (0.09, 0.135), 0, shade=0.9)
        # Above: the plant that hangs down over the front, and a crystal that glows.
        with p.pin("cargo:red"):
            p.lathe("primary", [(0.066, 0.681), (0.092, 0.80), (0.080, 0.80), (0.076, 0.782)], (-0.36, 0.19), 12, sharp=0.6)
        with p.pin("leaf"):
            p.lathe("trim", [(0.078, 0.784), (0, 0.788)], (-0.36, 0.19), 12, shade=0.6)
            for k in range(11):
                a = 0.15 + k * 0.29
                far = 0.5 if sin(a) < 0.25 else 1.0
                leaf(p, "primary" if k % 2 else "accent", (-0.36 + 0.03 * cos(a), 0.19 + 0.03 * sin(a), 0.785), a, 0.15 * far, 0.034, 0.10, 0.10 + 0.05 * (k % 3), 0.85 + 0.1 * (k % 3))
        pot_plant(p, 0.42, 0.18, 0.681, 7, 1.15, "cargo:blue")
        p.lathe("dark", [(0.085, 0.681), (0.075, 0.710), (0, 0.712)], (0.04, 0.18), 8, sharp=0.6)
        for dx, dy, h, lean in ((0, 0, 0.19, 0.05), (-0.04, 0.012, 0.12, -0.28), (0.04, 0.01, 0.14, 0.30)):
            with p.at(0.04 + dx, 0.18 + dy, 0.70, 0, 0, lean), p.breathe("core.2"):
                p.lathe("emit_a", [(0.018, 0), (0.024, h * 0.66), (0, h)], (0, 0), 6, shade=0.9, sharp=0.99)
