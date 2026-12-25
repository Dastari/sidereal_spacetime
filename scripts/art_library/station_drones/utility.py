"""The builder drones (#986): flying cranes from the same kit as the five combat drones.

What a drone can do shows on its body, so nobody has to open a window:
  claws    as many pairs as it lifts at level 1            `carryItems` of drone-rules.ts
  rings    more and larger lift rings, the faster
  arms     two welding arms from `rare` on
  pips     one, two or three on its back: a level from 1, from 26, from 51 (the game lights them)
Tags for the game (packages/render/src/utility-drones):
  spin     lift fan                    fold  swings up beside the body when the drone docks
  claw     opens outwards, shuts under the load             press  comes down on top of it
  arm      shoulder of a welding arm   fore  its elbow      tip    where the flame starts
  beacon   amber warning light         pip   level light    load   middle of the floor of the load
  yaw:N    turned N degrees around its own pivot, so that all copies share one mesh
Lamps in `emit_b` get their colour from the game, like those of the combat drones.

Several fly at once around a ship, so faces that something else covers are left out (`skip`, `Part.bury`),
bevels are one face wide and `sides` of the lift rings goes down as their number goes up.
"""

from math import cos, pi, radians, sin

from solids import Part, cut, fan, grow

# Half the width of a load, the height of the space for it, and one pair of claws after the other.
HALF, DEEP, STEP = 0.165, 0.215, 0.150
BELLY = -0.075
UPPER, FORE = 0.215, 0.235

KINDS = dict(
    common=dict(claws=1, ring=0.125, rings=2, sides=22, arms=1, beacons=1),
    uncommon=dict(claws=2, ring=0.148, rings=2, sides=22, arms=1, beacons=1),
    rare=dict(claws=3, ring=0.128, rings=4, sides=18, arms=2, beacons=2),
    epic=dict(claws=4, ring=0.150, rings=4, sides=18, arms=2, beacons=2),
    legendary=dict(claws=5, ring=0.142, rings=6, sides=16, arms=2, beacons=2),
)


def stripes(p, x, y0, y1, z0, z1, n):
    """A warning band along one side: accent with slanted dark bars."""
    s = 1 if x > 0 else -1
    lo, hi = sorted((x - s * 0.012, x + s * 0.006))
    p.box("accent", (lo, hi), (y0, y1), (z0, z1), 0.004, skip="l" if s > 0 else "r")
    step = (y1 - y0) / n
    for k in range(n):
        a = y0 + k * step + step * 0.12
        w = step * 0.42
        lean = min(step * 0.42, 0.035)
        bar = [(a, z0 + 0.003), (a + w, z0 + 0.003), (a + w + lean, z1 - 0.003), (a + lean, z1 - 0.003)]
        # Paint: flat, just off the band; farther off where depth is coarser.
        off = x + s * (0.011 if Part.far else 0.0075)
        p.face("dark", [(off, b, z) for b, z in (bar if s > 0 else bar[::-1])])


def body(k, long):
    b = Part("body")
    w, h = 0.215, long / 2
    hull = lambda s, c: cut(2 * w * s, long * (1 if s > 0.95 else s + 0.02), c)
    # Frame, then a fat shell that overhangs it: the dark gap between them is the family's look.
    b.loft("secondary", [(-0.075, hull(0.80, 0.05)), (-0.045, hull(0.94, 0.06)), (0.045, hull(0.94, 0.06))], bevel=0.012, seg=1, skip="1")
    b.loft("primary", [(0.030, hull(1.0, 0.07)), (0.082, hull(1.0, 0.07)), (0.118, hull(0.84, 0.06)), (0.140, hull(0.62, 0.045))], bevel=0.013, seg=1)
    n = max(3, round((long - 0.16) / 0.062))
    for s in (-1, 1):
        stripes(b, s * w * 0.945, -h + 0.075, h - 0.075, -0.030, 0.022, n)
        # Lift eyes on the shoulders.
        for y in (-h + 0.10, h - 0.10):
            b.box("metal", (s * 0.168 - 0.016, s * 0.168 + 0.016), (y - 0.026, y + 0.026), (0.088, 0.112), 0.006, skip="d")
    # Winch deck under the belly; the claws hang on its rails.
    rail = STEP * k["claws"] / 2 + 0.02
    b.box("dark", (-0.150, 0.150), (-rail, rail), (-0.098, -0.060), 0.010, skip="u")
    for s in (-1, 1):
        b.rod("metal", -rail - 0.012, rail + 0.012, 0.017, x=s * (HALF + 0.022), z=BELLY)
        for y in (-rail, rail):
            b.box("secondary", (s * 0.187 - 0.028, s * 0.187 + 0.028), (y - 0.014, y + 0.014), (-0.100, -0.030), 0.007)
    # Battery at the stern with its charging plate, and two cooling slits.
    b.box("dark", (-0.125, 0.125), (-h - 0.040, -h + 0.03), (-0.050, 0.090), 0.016, skip="b")
    b.box("metal", (-0.085, 0.085), (-h - 0.050, -h - 0.030), (-0.020, 0.000), 0.004, skip="b")
    for z in (0.024, 0.052):
        b.box("emit_a", (-0.070, 0.070), (-h - 0.0455, -h - 0.030), (z - 0.006, z + 0.006), 0, skip="b")
    # The spine that carries the level lights.
    b.loft("secondary", [(0.130, cut(0.120, 0.250, 0.030, -0.01)), (0.158, cut(0.092, 0.222, 0.024, -0.01))], bevel=0.008, seg=1, skip="0")
    return b


def pod(name, side, y, r, yaw, sides):
    """A lift ring on a fat strut. The pivot is the hinge at the body, the ring lies along +Y."""
    p = Part(name, (side * 0.205, y, 0.028), tags=("fold", f"yaw:{yaw:g}"))
    p.ROUND = 10
    far = r + 0.062
    p.rod("metal", -0.030, 0.004, 0.026, skip="01")
    p.box("secondary", (-0.044, 0.044), (0.000, far - r + 0.022), (-0.030, 0.026), 0.012, skip="b")
    p.duct(0, far, r, -0.052, 0.050, 0.036, sides=sides, halo=0.036, plain=True)
    for a in (0, 120, 240):
        with p.at(y=far, turn=radians(a + 30)):
            p.box("secondary", (0, r - 0.03), (-0.008, 0.008), (-0.042, -0.026), 0, skip="lr")
    # A bumper in the warning colour on the outside, with a lamp in it.
    a, out = radians(48), r + 0.022
    rim = [(r - 0.006, -0.024), (out - 0.006, -0.024), (out, -0.018), (out, 0.018), (out - 0.006, 0.024), (r - 0.006, 0.024)]
    p.lathe("accent", rim, (0, far), 6, a, pi - 2 * a, sharp=0.6)
    for t, way in ((a, 1), (pi - a, -1)):
        p.face("accent", [(cos(t) * d, far + sin(t) * d, z) for d, z in rim[::way]])
    p.box("dark", (-0.036, 0.036), (far + r + 0.008, far + r + 0.026), (-0.015, 0.015), 0.004, skip="f")
    p.box("emit_a", (-0.027, 0.027), (far + r + 0.018, far + r + 0.031), (-0.008, 0.008), 0.003, skip="f")
    return p, fan(name.replace("pod", "fan"), (0, far, 0), name, r - 0.042, plain=True)


def claw(name, side, y):
    """Reaches down beside the load and hooks under it. It hangs to +X of its own hinge."""
    c = Part(name, (side * (HALF + 0.022), y, BELLY), tags=("claw", f"yaw:{0 if side > 0 else 180}"))
    w = 0.027
    foot = -DEEP - 0.036
    c.rod("secondary", -w - 0.006, w + 0.006, 0.030, rim=0.007)
    # Finger: thick at the hinge, a knee outwards, a flat hook that ends under the plate.
    c.prism("primary", [(0.027, 0.004), (0.046, -0.085), (0.034, foot + 0.030), (0.006, foot + 0.030), (0.012, -0.085), (-0.010, -0.010)], -w, w, "y", 0.007)
    c.prism("accent", [(0.008, foot + 0.062), (0.040, foot + 0.062), (0.034, foot + 0.004), (0.020, foot), (-0.100, foot + 0.006), (-0.100, foot + 0.022), (0.008, foot + 0.036)], -w - 0.004, w + 0.004, "y", 0.006)
    # Rubber where it touches: under the load and beside it.
    c.box("dark", (-0.096, 0.000), (-w, w), (foot + 0.018, foot + 0.036), 0, skip="dr")
    c.box("dark", (-0.022, 0.012), (-w * 0.8, w * 0.8), (-0.150, -0.075), 0, skip="r")
    # The ram that closes it.
    c.rod("metal", -0.010, 0.010, 0.013, x=0.044, z=-0.085, sides=6)
    return c


def slab(w, d):
    """A plain rectangle: one wide bevel makes the same rounded bar as cut corners with small ones."""
    return cut(w, d, 0)[::2]


def arm(name, x, y):
    """Shoulder, elbow and torch. Both links lie along +Y at rest."""
    s = Part(f"arm.{name}", (x, y, -0.010), tags=("arm",))
    s.rod("metal", -0.020, 0.020, 0.040, sides=10, rim=0.008)
    with s.at(turn=pi / 2):
        s.rod("secondary", -0.036, 0.036, 0.034, sides=10, rim=0.008)
    s.loft("primary", [(0.018, slab(0.054, 0.060)), (UPPER - 0.020, slab(0.044, 0.050))], "y", 0.013, 1, skip="01")
    s.box("dark", (-0.013, 0.013), (0.040, UPPER - 0.030), (0.022, 0.044), 0.006, skip="d")
    s.rod("metal", 0.030, UPPER - 0.030, 0.009, z=-0.036, sides=6, skip="01")
    f = Part(f"fore.{name}", (0, UPPER, 0), s.name, ("fore",))
    f.FINE = 0.025  # the torch is what one looks for from afar
    with f.at(turn=pi / 2):
        f.rod("secondary", -0.034, 0.034, 0.031, sides=10, rim=0.008)
        f.rod("accent", -0.038, 0.038, 0.017)
    f.loft("primary", [(0.018, slab(0.044, 0.050)), (0.105, slab(0.036, 0.040))], "y", 0.011, 1, skip="0")
    # The torch: heat shield, tip and a bottle of wire on top.
    f.rod("metal", 0.095, 0.165, 0.021, sides=10, rim=0.005, skip="0")
    f.rod("accent", 0.118, 0.140, 0.026, sides=10, rim=0.004)
    f.rod("dark", 0.160, FORE - 0.022, 0.0135, skip="0")
    f.rod("emit_b", 0.148, 0.157, 0.0245, sides=10)
    f.rod("metal", FORE - 0.024, FORE, 0.008, sides=6, skip="0")
    f.rod("dark", 0.028, 0.088, 0.017, z=0.036, rim=0.005)
    tip = Part(f"tip.{name}", (0, FORE, 0), f.name, ("tip",))
    return [s, f, tip]


def builder(quality):
    k = KINDS[quality]
    long = max(0.40, STEP * k["claws"] + 0.17)
    h = long / 2
    b = body(k, long)
    parts = [b]
    # Two eyes in a dark visor, like a welder's mask.
    head = Part("head", (0, h - 0.045, 0.100), tags=("head",))
    head.FINE = 0.03
    head.loft("primary", [(-0.030, cut(0.200, 0.125, 0.034, 0.010)), (0.045, cut(0.190, 0.115, 0.034, 0.002)), (0.066, cut(0.130, 0.070, 0.024, -0.010))], bevel=0.011, seg=1)
    head.box("dark", (-0.086, 0.086), (0.050, 0.082), (-0.022, 0.038), 0.012, skip="f")
    for x in (-0.043, 0.043):
        head.eye("emit_b", x, 0.080, 0.008, 0.026, 0.016, 12, skip="0")
    head.box("accent", (-0.090, 0.090), (0.038, 0.074), (0.040, 0.052), 0.004, skip="f")
    parts.append(head)
    count = k["rings"] // 2
    reach = 2 * (k["ring"] + 0.030)
    for i in range(count):
        y = (i - (count - 1) / 2) * max(reach, (long - 0.10) / max(1, count - 1) if count > 1 else 0)
        # The hinge stays on the body, the outer rings sweep forward and back.
        hinge = max(-h + 0.055, min(h - 0.055, y))
        lean = round(max(-52, min(52, (y - hinge) / (k["ring"] + 0.062) * 57.3)), 1)
        for s, n in ((-1, "l"), (1, "r")):
            parts += pod(f"pod.{n}{i}", s, hinge, k["ring"], -90 * s + s * lean, k["sides"])
    for i in range(k["claws"]):
        y = (i - (k["claws"] - 1) / 2) * STEP
        for s, n in ((-1, "l"), (1, "r")):
            parts.append(claw(f"claw.{n}{i}", s, y))
    press = Part("press", (0, 0, BELLY - 0.020), tags=("press",))
    half = STEP * k["claws"] / 2 - 0.012
    press.box("metal", (-0.105, 0.105), (-half, half), (-0.018, -0.004), 0.004, skip="d")
    press.box("dark", (-0.112, 0.112), (-half - 0.004, half + 0.004), (-0.030, -0.016), 0.006)
    for y in ((0,) if k["claws"] < 3 else (-half * 0.6, half * 0.6)):
        press.lathe("metal", [(0.022, -0.008), (0.022, 0.070), (0, 0.070)][:2], (0, y), 8)
    parts.append(press)
    parts.append(Part("load", (0, 0, BELLY - DEEP), tags=("load",)))
    for x, n in ((0, "c"),) if k["arms"] == 1 else ((-0.110, "l"), (0.110, "r")):
        parts += arm(n, x, h - 0.012)
    # Warning lights: a fat amber dome on a dark foot, to be seen from above and from every side.
    for i, x in enumerate((0,) if k["beacons"] == 1 else (-0.082, 0.082)):
        r = 0.046 if k["beacons"] == 1 else 0.040
        foot = Part(f"foot.{i}", (x, -h + 0.075, 0.118))
        foot.lathe("dark", [(r + 0.012, 0), (r + 0.012, 0.022), (r + 0.004, 0.030), (0, 0.030)][:3], sides=14)
        dome = Part(f"beacon.{i}", (0, 0, 0.026), foot.name, ("beacon",))
        dome.lathe("emit_b", [(r, 0), (r, 0.028), (r * 0.82, 0.048), (r * 0.45, 0.060), (0, 0.063)], sides=14, sharp=0.4)
        parts += [foot, dome]
    for i in range(3):
        pip = Part(f"pip.{i}", (0, -0.075 + i * 0.065, 0.158), tags=("pip",))
        pip.box("emit_b", (-0.030, 0.030), (-0.021, 0.021), (-0.002, 0.011), 0.005, skip="d")
        parts.append(pip)
    for p in parts:
        p.bury()
    return dict(id=quality, hover=1.2, parts=parts, muzzle=("body", (0, h, 0)), radius=0.5)


ALL = {f"builder-{q}": (lambda q=q: builder(q)) for q in KINDS}
ACCENT = dict.fromkeys(ALL, "#ffb400")
