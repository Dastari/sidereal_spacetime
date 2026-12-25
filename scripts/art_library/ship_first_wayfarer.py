"""The wall shelf of the first Wayfarer, which other ships carry too, in the drawing of the newer ships.
ship_furniture.py writes it. It keeps the box, the origin and the way it faces of the piece it replaces, so the
layouts and the collision stay as they are.

The drawing here is already in the frame of the ship (front to +Y); `turned` in ship_paint.py turns it back."""

from math import cos, pi, sin

from cabin import BLUE, book, mug, pot_plant
from forms import fitting
from green import leaf
from ship_paint import PAINT

# Every paint is one more draw in a ship that has few pieces of this family.
FIXED_PAINTS = 9
BOX = {
    "props_lounge.shelf_unit": ([-0.6, 0, 0], [0.6, 0.362, 1.0]),
}


def few_paints(faces):
    """The nearest two of the fixed paints become one, the one with more faces, until few are left."""
    names = [name for name, *_ in faces]
    count = {n: names.count(n) for n in set(names) if n.startswith("fix_")}
    into = {n: n for n in names}
    far = lambda a, b: sum((x ** (1 / 2.2) - y ** (1 / 2.2)) ** 2 for x, y in zip(PAINT[a], PAINT[b]))
    while len(count) > FIXED_PAINTS:
        a, b = min(((a, b) for a in sorted(count) for b in sorted(count) if a < b), key=lambda ab: far(*ab))
        keep, drop = (a, b) if count[a] >= count[b] else (b, a)
        count[keep] += count.pop(drop)
        into = {n: keep if to == drop else to for n, to in into.items()}
    return [(into[name], *rest) for name, *rest in faces]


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
        p.cbox("dark", (0.27, 0.54), (0.07, 0.30), (0.038, 0.235), 0.02, 0.008)
        p.box("accent", (0.265, 0.545), (0.065, 0.305), (0.195, 0.250), 0.008)
        p.box("metal", (0.37, 0.44), (0.302, 0.314), (0.150, 0.185), 0.003, shade=1.2)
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
            p.box("metal", (-0.11, 0.11), (-0.008, 0.008), (0, 0.19), 0.004, shade=1.2)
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
