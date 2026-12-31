"""The paint of ship models that are drawn with the pieces of station_furnish: ship_furniture.py, ship_sofas.py and
ship_magazines.py. A ship paints by material name; `cab_<slot>_<shade>` is a colour of the ship (cabinPaint in
packages/content/src/cabin-paint.ts), `fix_<hex>` is the same on every ship."""

from paints import PAINTS

# Lamps: colour (None: the ship's own light) and strength at rest.
LAMPS = {
    "emit_a@low-cab": (None, 1.0), "emit_a@low-cab-mid": (None, 0.45), "emit_a@low-cab-dim": (None, 0.14),
    "emit_b@low-cab": ([1.0, 0.44, 0.07], 1.0), "emit_b@low-cab-mid": ([1.0, 0.44, 0.07], 0.35),
    "emit_c@low-cab-white": ([0.72, 0.87, 1.0], 1.0), "emit_c@low-cab-green": ([0.05, 1.0, 0.27], 1.0),
    "emit_c@low-cab-red": ([1.0, 0.04, 0.02], 1.0), "emit_c@low-cab-mark": ([0.0284, 0.8714, 0.3712], 1.0),
    "emit_c@low-cab-amber": ([1.0, 0.42, 0.07], 1.0), "emit_c@low-cab-pink": ([1.0, 0.21, 0.52], 0.4), "emit_c@low-cab-water": ([0.03, 0.42, 1.0], 0.35),
    **{f"trace.{i}": ([0.001, 0.2, 1.0], 1.0) for i in range(4)}, **{f"core.{i}": ([0.001, 0.2, 1.0], 1.0) for i in range(4)},
    "ion": ([0.28, 0.82, 1.0], 1.0),
}  # fmt: skip
PINNED_LAMPS = {("lamp", "emit_a"): "white", ("signal", "emit_a"): "green", ("signal", "emit_b"): "red", ("mark", "emit_a"): "mark",
                ("safety", "emit_a"): "amber", ("safety", "emit_b"): "amber", ("leaf", "emit_a"): "pink", ("lamp", "emit_b"): "white", ("screen", "emit_a"): "water"}  # fmt: skip
PAINT = {}


def surface(p, i):
    """The material of a face of a drawing on a ship."""
    slot, shade, pin = p.slots[i], p.shades[i], p.pins[i]
    if i in p.breath:
        return p.breath[i]
    if slot == "glass.screen":  # The game knows the screens of ship furniture by the dimmest light.
        slot, shade = "emit_a", 0.10
    if slot.startswith("emit"):
        if name := PINNED_LAMPS.get((pin, slot)):
            return "emit_c@low-cab-" + name
        step = "" if shade > 0.6 else "-mid" if shade > 0.2 or slot == "emit_b" else "-dim"
        return f"{slot}@low-cab{step}"
    if slot == "glass":
        return "glass_cab"
    if pin:
        # Three steps for each doubling of the light: enough for leaves, and few enough paints.
        shade = max(0.1, round(shade * 8) / 8)
        colour = [min(1.0, v * shade) for v in PAINTS[pin][slot][:3]]
        name = "fix_" + "".join(f"{round(v ** (1 / 2.2) * 255):02x}" for v in colour)
        PAINT[name] = [round(v, 5) for v in colour]
        return name
    return f"cab_{slot}_{max(1, round(shade * 10)) * 10}"


def turned(v):
    return (-v[0], -v[1], v[2])


def rows(p):
    """Every face of a drawing as ship_parts takes it, turned to look to +Y."""
    return [(surface(p, i), [turned(p.verts[k]) for k in f], [turned(q) for q in p.normals[i]]) for i, f in enumerate(p.faces)]
