"""The five combat drones of the Proving Ground: pale chamfered shells over a dark frame.

A design is a list of parts. Tags tell the game what a part does:
  spin    lift fan                     head   looks at the target (yaw and pitch)
  gun     aims (pitch), recoils        tilt   leans with the flight
  shed    shell panel lost at the damaged state, `wreck` panels at the last state
  guard   shield wing, opens and closes
Slots: primary shell, secondary frame, accent type colour, emit_a the one warm lamp,
emit_b the intent light (the game drives its colour: calm, aiming, about to fire):
the eye, the ring on top of every lift fan and a band on the gun, so it reads from above.
"""

from math import pi, radians, sin

from solids import Part, cut, fan, grow, mirror


def lamp_bar(p, x, y, z, w=0.045, h=0.013):
    """The station's signature: a short amber bar in a dark frame, facing forward."""
    p.box("dark", (x - w - 0.012, x + w + 0.012), (y - 0.02, y + 0.004), (z - h - 0.012, z + h + 0.012), 0.005)
    p.box("emit_a", (x - w, x + w), (y - 0.01, y + 0.010), (z - h, z + h), 0.004)


def scout():
    """A swallow: two swept lift rings and one big eye. Small, quick, thin."""
    b = Part("body")
    b.loft("secondary", [(-0.10, mirror([(0, 0.20), (0.07, 0.14), (0.09, -0.20), (0, -0.26)])),
                         (0.03, mirror([(0, 0.30), (0.11, 0.18), (0.13, -0.24), (0, -0.32)]))], bevel=0.015)
    b.box("metal", (-0.045, 0.045), (-0.12, 0.10), (-0.135, -0.09), 0.012, 2)
    for s in (-1, 1):  # swept arms
        b.loft("secondary", [(-0.03, [(s * 0.08, 0.10), (s * 0.30, -0.02), (s * 0.30, -0.12), (s * 0.08, -0.06)]),
                             (0.025, [(s * 0.08, 0.10), (s * 0.30, -0.02), (s * 0.30, -0.12), (s * 0.08, -0.06)])], bevel=0.012)
        b.box("emit_a", (s * 0.045 - 0.02, s * 0.045 + 0.02), (-0.335, -0.31), (-0.03, -0.005), 0.005)
    shell = Part("shell", tags=("shed",))
    shell.loft("primary", [(0.035, mirror([(0, 0.31), (0.115, 0.17), (0.145, -0.22), (0.06, -0.34), (0, -0.34)])),
                           (0.085, mirror([(0, 0.24), (0.105, 0.13), (0.125, -0.20), (0.05, -0.31), (0, -0.31)])),
                           (0.135, mirror([(0, 0.08), (0.05, 0.04), (0.06, -0.16), (0.03, -0.25), (0, -0.25)]))], bevel=0.014)
    shell.loft("accent", [(0.125, mirror([(0, 0.055), (0.026, 0.02), (0.03, -0.14), (0, -0.18)])),
                          (0.146, mirror([(0, 0.045), (0.022, 0.015), (0.026, -0.13), (0, -0.17)]))], bevel=0.005, seg=1)
    fin = Part("fin", (0, -0.24, 0.08), tags=("tilt",))
    for s in (-1, 1):
        with fin.at(x=s * 0.05, roll=s * radians(28)):
            fin.prism("primary", [(0.05, 0), (-0.12, 0), (-0.17, 0.17), (-0.09, 0.17)], -0.011, 0.011, "x", 0.008, 2)
            fin.prism("accent", [(-0.095, 0.13), (-0.16, 0.13), (-0.172, 0.172), (-0.088, 0.172)], -0.0135, 0.0135, "x", 0.006)
    head = Part("head", (0, 0.24, -0.02), tags=("head",))
    head.loft("secondary", [(-0.075, grow(cut(0.15, 0.15, 0.04), 0.85)), (0.0, cut(0.17, 0.17, 0.05)), (0.055, grow(cut(0.15, 0.15, 0.04), 0.8))], bevel=0.012)
    head.eye("dark", 0, 0.075, -0.008, 0.074, 0.022)
    head.eye("emit_b", 0, 0.092, -0.008, 0.060, 0.030)
    head.box("emit_b", (-0.045, 0.045), (-0.02, 0.055), (0.052, 0.066), 0.006, 2)
    parts = [b, shell, fin, head]
    for s, n in ((-1, "l"), (1, "r")):
        pod = Part(f"pod.{n}", (s * 0.40, -0.09, 0.0), tags=("tilt",))
        pod.duct(0, 0, 0.170, -0.055, 0.055, 0.045, halo=0.030)
        lamp_bar(pod, 0, 0.170, 0.0, 0.034, 0.010)
        pod.box("accent", (min(s * 0.150, s * 0.176), max(s * 0.150, s * 0.176)), (-0.05, 0.05), (-0.02, 0.02), 0.006)
        for k in range(3):
            with pod.at(turn=2 * pi * k / 3):
                pod.box("secondary", (0, 0.135), (-0.009, 0.009), (-0.045, -0.028), 0)
        parts += [pod, fan(f"fan.{n}", (0, 0, 0.0), pod.name, 0.128)]
    gun = Part("gun", (0, 0.02, -0.13), tags=("gun",))
    gun.box("secondary", (-0.035, 0.035), (-0.10, 0.12), (-0.05, 0.01), 0.012, 2)
    gun.barrel("metal", 0.10, 0.31, 0.016, z=-0.02, bore=0.008)
    gun.barrel("dark", 0.26, 0.33, 0.023, z=-0.02, bore=0.01)
    parts.append(gun)
    return dict(id="scout", hover=1.25, parts=parts, muzzle=("gun", (0, 0.33, -0.02)), radius=0.34)


def trooper():
    """A flying torso: shoulders, a head and one rifle down the middle."""
    b = Part("body")
    b.loft("secondary", [(-0.26, cut(0.24, 0.24, 0.06, -0.02)), (-0.10, cut(0.36, 0.34, 0.08, -0.02)),
                         (0.14, cut(0.42, 0.38, 0.09, -0.02)), (0.20, cut(0.34, 0.30, 0.08, -0.02))], bevel=0.016)
    b.duct(0, -0.02, 0.13, -0.33, -0.24, 0.03, shell="secondary")
    b.box("secondary", (-0.40, 0.40), (-0.07, 0.03), (0.02, 0.11), 0.02, 2)
    b.box("dark", (-0.12, 0.12), (-0.27, -0.20), (-0.10, 0.12), 0.02, 2)
    for z in (-0.05, 0.01, 0.07):
        b.box("metal", (-0.09, 0.09), (-0.280, -0.262), (z - 0.012, z + 0.012), 0.004)
    chest = Part("chest", tags=("shed",))
    for s in (-1, 1):  # two breast plates with a dark gap and one hard ridge
        x = lambda pts: [(s * a, z) for a, z in pts]
        chest.loft("primary", [(0.13, x([(0.012, -0.045), (0.215, -0.02), (0.235, 0.10), (0.17, 0.165), (0.012, 0.165)])),
                               (0.205, x([(0.012, -0.045), (0.200, -0.02), (0.215, 0.08), (0.15, 0.125), (0.012, 0.125)])),
                               (0.245, x([(0.012, -0.030), (0.145, -0.010), (0.155, 0.055), (0.11, 0.085), (0.012, 0.085)]))], "y", 0.010)
    chest.loft("primary", [(0.12, [(-0.13, -0.075), (0.13, -0.075), (0.085, -0.20), (-0.085, -0.20)]),
                           (0.19, [(-0.115, -0.085), (0.115, -0.085), (0.075, -0.18), (-0.075, -0.18)])], "y", 0.010)
    chest.box("accent", (-0.185, -0.135), (0.20, 0.232), (0.0, 0.055), 0.006)
    chest.box("secondary", (0.05, 0.13), (0.232, 0.250), (0.005, 0.040), 0.006)
    back = Part("back", tags=("wreck",))
    back.loft("primary", [(0.15, cut(0.42, 0.27, 0.07, -0.08)), (0.20, cut(0.42, 0.27, 0.07, -0.08)), (0.235, cut(0.30, 0.18, 0.05, -0.08))], bevel=0.012)
    for s in (-1, 1):  # side plates
        back.loft("primary", [(s * 0.19, [(-0.17, -0.10), (0.06, -0.10), (0.09, 0.00), (-0.17, 0.00)]),
                              (s * 0.225, [(-0.15, -0.09), (0.045, -0.09), (0.07, -0.01), (-0.15, -0.01)])], "x", 0.008)
    back.box("accent", (-0.045, 0.045), (-0.16, -0.03), (0.225, 0.243), 0.005)
    head = Part("head", (0, 0.06, 0.24), tags=("head",))
    head.loft("secondary", [(-0.04, cut(0.13, 0.13, 0.03)), (0.02, cut(0.19, 0.19, 0.05, 0.01))], bevel=0.01)
    head.loft("primary", [(0.02, cut(0.21, 0.21, 0.055, 0.0)), (0.07, cut(0.215, 0.215, 0.055, 0.0)), (0.115, cut(0.14, 0.14, 0.04, -0.015))], bevel=0.012)
    head.box("dark", (-0.094, 0.094), (0.085, 0.112), (0.004, 0.074), 0.012, 2)
    head.box("emit_b", (-0.080, 0.080), (0.098, 0.124), (0.016, 0.062), 0.008, 2)
    head.box("emit_b", (-0.022, 0.022), (-0.075, 0.075), (0.108, 0.126), 0.006, 2)
    parts = [b, chest, back, head]
    for s, n in ((-1, "l"), (1, "r")):
        pod = Part(f"pod.{n}", (s * 0.46, -0.02, 0.06), tags=("tilt",))
        pod.duct(0, 0, 0.170, -0.12, 0.05, 0.045, halo=0.030)
        pod.loft("primary", [(0.03, [(s * x, y) for x, y in cut(0.20, 0.30, 0.07)]), (0.085, [(s * x, y) for x, y in cut(0.15, 0.24, 0.06)])], bevel=0.014)
        pod.box("accent", (-0.03, 0.03), (-0.08, 0.08), (0.078, 0.092), 0.005)
        lamp_bar(pod, 0, 0.172, -0.045, 0.045)
        pod.box("secondary", (s * 0.155 - 0.02, s * 0.155 + 0.02), (-0.06, 0.06), (-0.08, 0.02), 0.01)
        parts += [pod, fan(f"fan.{n}", (0, 0, -0.07), pod.name, 0.128)]
    gun = Part("gun", (0, 0.10, -0.19), tags=("gun",))
    gun.box("secondary", (-0.05, 0.05), (-0.14, 0.24), (-0.05, 0.055), 0.016, 2)
    gun.loft("primary", [(0.12, cut(0.115, 0.10, 0.03, 0.005)), (0.34, cut(0.085, 0.08, 0.025, 0.005))], "y", 0.01)
    gun.box("dark", (-0.035, 0.035), (0.0, 0.09), (-0.17, -0.04), 0.012, 2)
    gun.barrel("metal", 0.32, 0.56, 0.018, bore=0.009)
    gun.barrel("dark", 0.52, 0.61, 0.028, bore=0.012)
    gun.box("emit_b", (-0.052, 0.052), (-0.08, 0.06), (0.012, 0.024), 0.003)
    parts.append(gun)
    return dict(id="trooper", hover=1.18, parts=parts, muzzle=("gun", (0, 0.61, 0)), radius=0.42)


def shield():
    """A crescent: three thick plates in front, a small body hidden behind them."""
    b = Part("body")
    b.loft("secondary", [(-0.24, cut(0.24, 0.28, 0.07, -0.14)), (-0.06, cut(0.34, 0.38, 0.09, -0.14)), (0.16, cut(0.32, 0.36, 0.09, -0.15))], bevel=0.016)
    b.duct(0, -0.16, 0.15, -0.32, -0.22, 0.035, shell="secondary")
    b.box("metal", (-0.08, 0.08), (0.0, 0.20), (-0.05, 0.05), 0.016, 2)
    b.box("emit_a", (-0.03, 0.03), (-0.346, -0.328), (0.05, 0.075), 0.005)
    top = Part("top", tags=("shed",))
    top.loft("primary", [(0.12, cut(0.36, 0.40, 0.10, -0.15)), (0.19, cut(0.30, 0.34, 0.09, -0.16)), (0.225, cut(0.18, 0.22, 0.06, -0.18))], bevel=0.016)
    top.box("accent", (-0.05, 0.05), (-0.25, -0.12), (0.214, 0.234), 0.005)
    parts = [b, top]
    for s, n in ((-1, "l"), (1, "r")):
        pod = Part(f"pod.{n}", (s * 0.30, -0.26, 0.0), tags=("tilt",))
        pod.duct(0, 0, 0.135, -0.10, 0.04, 0.042, halo=0.028)
        pod.box("secondary", (min(-s * 0.18, -s * 0.10), max(-s * 0.18, -s * 0.10)), (-0.04, 0.04), (-0.05, 0.02), 0.01)
        parts += [pod, fan(f"fan.{n}", (0, 0, -0.04), pod.name, 0.095)]

    def plate(p, w, h, lean=0.0):
        side = [(w / 2 - 0.10, h), (w / 2, h - 0.12), (w / 2, -h + 0.16), (w / 2 - 0.13, -h)]
        ring = side + [(-x, z) for x, z in reversed(side)]
        p.loft("secondary", [(-0.05, grow(ring, 0.94)), (0.0, grow(ring, 0.98))], "y", 0.012)
        p.loft("primary", [(0.0, ring), (0.045, ring), (0.075, grow(ring, 0.86))], "y", 0.014)
        inner = [(x * 0.52, z * 0.60) for x, z in ring]
        p.loft("secondary", [(0.066, inner), (0.084, inner)], "y", 0.006, 1)

    front = Part("guard.c", (0, 0.24, 0.0), tags=("guard",))
    plate(front, 0.54, 0.50)
    front.box("dark", (-0.125, 0.125), (0.07, 0.090), (0.10, 0.20), 0.014, 2)
    front.box("emit_b", (-0.105, 0.105), (0.080, 0.100), (0.122, 0.178), 0.008, 2)
    front.box("emit_b", (-0.13, 0.13), (0.006, 0.040), (0.488, 0.512), 0.006, 2)
    front.prism("accent", [(-0.10, -0.12), (0.0, -0.20), (0.10, -0.12), (0.10, -0.06), (0.0, -0.14), (-0.10, -0.06)], 0.080, 0.092, "y", 0.003)
    lamp_bar(front, 0, 0.088, -0.265, 0.065, 0.014)
    parts.append(front)
    for s, n in ((-1, "l"), (1, "r")):
        wing = Part(f"guard.{n}", (s * 0.27, 0.235, 0.0), tags=("guard",))
        with wing.at(turn=-s * radians(38)):
            with wing.at(x=s * 0.215):
                plate(wing, 0.40, 0.44)
                wing.box("emit_b", (s * 0.135 - 0.024, s * 0.135 + 0.024), (0.064, 0.084), (-0.22, 0.22), 0.006)
                wing.box("emit_b", (-0.08, 0.08), (0.006, 0.040), (0.428, 0.452), 0.006, 2)
            wing.barrel("metal", -0.03, -0.029, 0.01)
        for z in (-0.16, 0.16):
            wing.box("metal", (-0.03, 0.03), (-0.04, 0.03), (z - 0.05, z + 0.05), 0.01)
        parts.append(wing)
    gun = Part("gun", (0.20, 0.04, 0.27), tags=("gun",))
    gun.box("secondary", (-0.04, 0.04), (-0.16, 0.14), (-0.045, 0.045), 0.014, 2)
    gun.box("metal", (-0.02, 0.02), (-0.09, 0.0), (-0.16, -0.04), 0.008)
    gun.barrel("metal", 0.12, 0.33, 0.017, bore=0.009)
    gun.barrel("dark", 0.29, 0.36, 0.026, bore=0.011)
    parts.append(gun)
    return dict(id="shield", hover=1.10, parts=parts, muzzle=("gun", (0, 0.36, 0)), radius=0.45)


def sniper():
    """A needle: one very long barrel, a three-arm lift tail and a big round scope."""
    b = Part("body")
    b.loft("secondary", [(-0.09, mirror([(0, 0.32), (0.10, 0.28), (0.15, -0.10), (0.11, -0.44), (0, -0.48)])),
                         (0.05, mirror([(0, 0.38), (0.125, 0.33), (0.185, -0.10), (0.135, -0.48), (0, -0.52)]))], bevel=0.014)
    for a in (90, 210, 330):
        with b.at(y=-0.28, turn=radians(a)):
            if a != 90:
                b.box("secondary", (0.05, 0.36), (-0.04, 0.04), (-0.035, 0.03), 0.012, 2)
    b.box("secondary", (-0.04, 0.04), (-0.76, -0.44), (-0.03, 0.025), 0.012, 2)
    b.box("emit_a", (-0.022, 0.022), (0.352, 0.368), (0.0, 0.022), 0.005)
    shell = Part("shell", tags=("shed",))
    shell.loft("primary", [(0.055, mirror([(0, 0.36), (0.135, 0.29), (0.20, -0.10), (0.145, -0.50), (0, -0.54)])),
                           (0.10, mirror([(0, 0.30), (0.115, 0.24), (0.17, -0.10), (0.12, -0.46), (0, -0.50)])),
                           (0.13, mirror([(0, 0.16), (0.065, 0.12), (0.095, -0.12), (0.07, -0.38), (0, -0.42)]))], bevel=0.013)
    for x in (-0.075, 0.075):
        shell.box("accent", (x - 0.020, x + 0.020), (-0.34, -0.10), (0.108, 0.136), 0.005)
    scope = Part("head", (0.0, 0.02, 0.19), tags=("head",))
    scope.box("metal", (-0.03, 0.03), (-0.07, 0.07), (-0.07, -0.01), 0.008)
    scope.barrel("primary", -0.20, 0.13, 0.088, z=0.045, sides=14, bevel=0.018)
    scope.barrel("emit_b", -0.055, 0.015, 0.094, z=0.045, sides=14, bevel=0.004)
    scope.barrel("secondary", 0.11, 0.19, 0.102, z=0.045, sides=14, bevel=0.014)
    scope.eye("dark", 0, 0.192, 0.045, 0.084, 0.012)
    scope.eye("emit_b", 0, 0.200, 0.045, 0.068, 0.030)
    gun = Part("gun", (0, 0.10, -0.03), tags=("gun",))
    gun.box("secondary", (-0.065, 0.065), (0.10, 0.44), (-0.055, 0.050), 0.014, 2)
    for x in (-0.050, 0.050):  # two rails with the light line between them
        gun.box("primary", (x - 0.018, x + 0.018), (0.36, 1.10), (-0.038, 0.038), 0.010, 2)
    gun.box("emit_b", (-0.026, 0.026), (0.42, 1.08), (-0.014, 0.034), 0.003)
    for y in (0.52, 0.74, 0.96):
        gun.box("dark", (-0.080, 0.080), (y - 0.022, y + 0.022), (-0.050, 0.050), 0.010, 2)
    gun.box("dark", (-0.084, 0.084), (1.07, 1.17), (-0.050, 0.050), 0.014, 2)
    gun.box("accent", (-0.087, 0.087), (1.085, 1.105), (-0.053, 0.053), 0.003)
    parts = [b, shell, scope, gun]
    for n, (x, y) in dict(l=(-0.40, -0.45), r=(0.40, -0.45), t=(0, -0.88)).items():
        pod = Part(f"pod.{n}", (x, y, 0.0), tags=("tilt",))
        pod.duct(0, 0, 0.155, -0.055, 0.050, 0.044, halo=0.030)
        if n != "t":
            lamp_bar(pod, 0, 0.162, 0.0, 0.034, 0.010)
        parts += [pod, fan(f"fan.{n}", (0, 0, 0), pod.name, 0.112)]
    # Two folding legs that lock open while it holds an aim.
    for s, n in ((-1, "l"), (1, "r")):
        leg = Part(f"brace.{n}", (s * 0.11, 0.20, -0.07), tags=("brace",))
        with leg.at(roll=-s * radians(35)):
            leg.box("metal", (-0.014, 0.014), (-0.02, 0.02), (-0.24, 0.0), 0.006)
            leg.box("accent", (-0.02, 0.02), (-0.028, 0.028), (-0.27, -0.22), 0.008)
        parts.append(leg)
    return dict(id="sniper", hover=1.28, parts=parts, muzzle=("gun", (0, 1.17, 0)), radius=0.38)


def brute():
    """A flying bunker: four big lift rings at the corners and two cannons."""
    b = Part("body")
    b.loft("secondary", [(-0.27, cut(0.56, 0.58, 0.13)), (-0.10, cut(0.80, 0.80, 0.17)), (0.17, cut(0.80, 0.80, 0.17)), (0.21, cut(0.70, 0.70, 0.15))], bevel=0.016)
    b.duct(0, 0, 0.21, -0.38, -0.28, 0.045, shell="secondary")
    for s in (-1, 1):
        for t in (-1, 1):
            with b.at(turn=[[-3, 3], [-1, 1]][s > 0][t > 0] * pi / 4):
                b.box("secondary", (0.38, 0.58), (-0.08, 0.08), (-0.06, 0.10), 0.02, 2)
    b.box("dark", (-0.20, 0.20), (-0.425, -0.37), (-0.07, 0.14), 0.03, 2)
    for z in (-0.02, 0.04, 0.10):
        b.box("metal", (-0.16, 0.16), (-0.438, -0.415), (z - 0.013, z + 0.013), 0.004)
    b.box("emit_a", (-0.05, 0.05), (0.375, 0.408), (0.176, 0.196), 0.006)
    parts = [b]
    front = Part("plate.front", tags=("shed",))
    slab = lambda w, lo, hi, c: [(w - c, lo), (w, lo + c), (w, hi - c), (w - c, hi), (-w + c, hi), (-w, hi - c), (-w, lo + c), (-w + c, lo)]
    front.loft("primary", [(0.36, slab(0.29, -0.115, 0.165, 0.05)), (0.435, slab(0.29, -0.115, 0.165, 0.05)), (0.480, slab(0.225, -0.06, 0.11, 0.035))], "y", 0.014)
    front.loft("primary", [(0.33, slab(0.20, -0.245, -0.135, 0.03)), (0.405, slab(0.18, -0.235, -0.145, 0.03))], "y", 0.012)
    for x in (-0.150, -0.095):
        front.prism("accent", [(x, -0.035), (x + 0.032, -0.035), (x + 0.062, 0.085), (x + 0.030, 0.085)], 0.474, 0.488, "y", 0.004)
    front.box("secondary", (0.05, 0.17), (0.470, 0.490), (0.0, 0.055), 0.008)
    roof = Part("plate.roof", tags=("wreck",))
    roof.loft("primary", [(0.215, cut(0.74, 0.60, 0.16, -0.07)), (0.265, cut(0.74, 0.60, 0.16, -0.07)), (0.305, cut(0.56, 0.44, 0.12, -0.07))], bevel=0.014)
    roof.loft("secondary", [(0.295, cut(0.32, 0.26, 0.06, -0.09)), (0.335, cut(0.29, 0.23, 0.055, -0.09))], bevel=0.010)
    roof.loft("accent", [(0.330, cut(0.20, 0.15, 0.04, -0.09)), (0.346, cut(0.19, 0.14, 0.04, -0.09))], bevel=0.004, seg=1)
    for s in (-1, 1):
        roof.loft("primary", [(s * 0.40, [(-0.21, -0.115), (0.21, -0.115), (0.21, 0.155), (-0.21, 0.155)]),
                              (s * 0.455, [(-0.17, -0.08), (0.17, -0.08), (0.17, 0.12), (-0.17, 0.12)])], "x", 0.012)
        for y in (-0.07, 0.0, 0.07):
            roof.box("dark", (min(s * 0.45, s * 0.462), max(s * 0.45, s * 0.462)), (y - 0.018, y + 0.018), (-0.03, 0.07), 0.004)
    parts += [front, roof]
    head = Part("head", (0, 0.27, 0.27), tags=("head",))
    head.loft("primary", [(-0.02, cut(0.24, 0.20, 0.05)), (0.06, cut(0.25, 0.21, 0.06)), (0.105, cut(0.17, 0.13, 0.04, -0.02))], bevel=0.014)
    head.box("dark", (-0.112, 0.112), (0.08, 0.112), (-0.008, 0.074), 0.012, 2)
    for x in (-0.05, 0.05):
        head.box("emit_b", (x - 0.040, x + 0.040), (0.100, 0.126), (0.006, 0.060), 0.007, 2)
    parts.append(head)
    for i, (s, t) in enumerate(((-1, 1), (1, 1), (-1, -1), (1, -1))):
        n = ("fl", "fr", "bl", "br")[i]
        pod = Part(f"pod.{n}", (s * 0.58, t * 0.56, 0.0), tags=("tilt",))
        pod.duct(0, 0, 0.240, -0.13, 0.10, 0.058, halo=0.040)
        for k in range(4):
            with pod.at(turn=pi / 4 + k * pi / 2):
                pod.box("secondary", (0, 0.19), (-0.013, 0.013), (0.055, 0.080), 0.004)
        with pod.at(turn=radians({"fl": 45, "fr": -45, "bl": 135, "br": -135}[n])):
            pod.loft("primary", [(-0.09, [(-0.15, 0.19), (0.15, 0.19), (0.10, 0.285), (-0.10, 0.285)]), (0.07, [(-0.15, 0.19), (0.15, 0.19), (0.10, 0.285), (-0.10, 0.285)])], bevel=0.016)
            if t > 0:
                lamp_bar(pod, 0, 0.288, -0.01, 0.055, 0.015)
            else:
                pod.box("accent", (-0.05, 0.05), (0.276, 0.294), (-0.035, 0.015), 0.006)
        parts += [pod, fan(f"fan.{n}", (0, 0, 0.0), pod.name, 0.185, 6)]
    for s, n in ((-1, "l"), (1, "r")):
        gun = Part("gun" if n == "r" else "gun.l", (s * 0.30, 0.24, -0.21), tags=("gun",))
        gun.loft("primary", [(-0.16, cut(0.17, 0.17, 0.045)), (0.20, cut(0.17, 0.17, 0.045)), (0.27, cut(0.13, 0.13, 0.035))], "y", 0.014)
        gun.box("secondary", (-0.05, 0.05), (-0.10, 0.10), (0.07, 0.15), 0.012, 2)
        gun.box("emit_b", (-0.092, 0.092), (-0.09, 0.15), (-0.024, 0.024), 0.005)
        gun.barrel("metal", 0.25, 0.46, 0.042, sides=12, bore=0.02)
        gun.barrel("dark", 0.42, 0.56, 0.058, sides=12, bore=0.030, bevel=0.012)
        parts.append(gun)
    return dict(id="brute", hover=1.22, parts=parts, muzzle=("gun", (0, 0.56, 0)), radius=0.78)


ALL = dict(scout=scout, trooper=trooper, shield=shield, sniper=sniper, brute=brute)
# Type colours, far apart from each other and from the danger red the intent light uses.
ACCENT = dict(scout="#2fd6c3", trooper="#4aa8ff", shield="#9ad53a", sniper="#b57bff", brute="#ff8f2e")
