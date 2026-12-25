"""Draft intermediate stock. blender -b --python-exit-code 1 -P scripts/art_library/industry/parts_r002.py [-- names]"""

import random
import sys

import bpy
from math import pi, sin, cos
from pathlib import Path

out = Path.cwd() / "assets/art-library/industry/r002"
out.mkdir(parents=True, exist_ok=True)
# Only these are written; without names, all of them.
only = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
bpy.ops.wm.read_factory_settings(use_empty=True)


def finish(name, tint, metal=0.45, glow=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree.nodes["Principled BSDF"]
    n.inputs["Base Color"].default_value = (*tint, 1)
    n.inputs["Metallic"].default_value = metal
    n.inputs["Roughness"].default_value = 0.3
    n.inputs["Emission Color"].default_value = (*tint, 1)
    n.inputs["Emission Strength"].default_value = glow
    return m


iron = finish("Titanium", (0.36, 0.45, 0.58), 0.75)
black = finish("Graphite", (0.012, 0.019, 0.032))
slate = finish("Ceramic", (0.08, 0.12, 0.21))
blue = finish("Enamel", (0.015, 0.13, 0.49))
white = finish("Ivory", (0.78, 0.84, 0.92))
amber = finish("Anodised", (0.98, 0.27, 0.02))
cu = finish("Copper", (0.79, 0.24, 0.075), 0.8)
brass = finish("Brass", (0.88, 0.49, 0.09), 0.76)
light = finish("Arc", (0.02, 0.73, 1), 0.18, 2)
violet = finish("Phase", (0.46, 0.038, 0.93), 0.35, 0.65)
green = finish("Reef", (0.05, 0.8, 0.42), 0.15, 0.4)
red = finish("Red", (0.83, 0.032, 0.065))
pink = finish("Rose", (0.96, 0.12, 0.45))
mats = [
    iron,
    black,
    slate,
    blue,
    white,
    amber,
    cu,
    brass,
    light,
    violet,
    green,
    red,
    pink,
]


def piece(p, size, mat, sides=0, angle=(0, 0, 0), taper=1):
    if sides:
        bpy.ops.mesh.primitive_cone_add(
            vertices=sides, radius1=0.5, radius2=0.5 * taper, depth=1, location=p
        )
    else:
        bpy.ops.mesh.primitive_cube_add(size=1, location=p)
    o = bpy.context.object
    o.name = "GEO-" + mat.name
    o.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    o.rotation_euler = angle
    o.data.materials.append(mat)
    mod = o.modifiers.new("Edge", "BEVEL")
    mod.width = min(size) * 0.09
    mod.segments = 2


def disc(z, d, h, m, n=16, taper=1):
    piece((0, 0, z), (d, d, h), m, n, taper=taper)


def ring(z, r, t, m):
    bpy.ops.mesh.primitive_torus_add(
        major_segments=24,
        minor_segments=8,
        major_radius=r,
        minor_radius=t,
        location=(0, 0, z),
    )
    o = bpy.context.object
    o.name = "GEO-" + m.name
    o.data.materials.append(m)


def save(id):
    if not only or id in only:
        bpy.ops.export_scene.gltf(
            filepath=str(out / (id + ".glb")),
            export_format="GLB",
            export_apply=True,
            export_animations=False,
        )
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()


# Graduated sight glass and keyed top caps on pressure-rated bottles and drums.
for i, (id, m) in enumerate(
    {
        "distilled-water": light,
        "liquid-hydrogen": blue,
        "liquid-oxygen": white,
        "ammonia": green,
        "methanol": red,
        "plastics-feedstock": cu,
        "industrial-acids": amber,
        "ceramic-slurry": iron,
        "neutron-paste": violet,
        "coolant": light,
        "inert-gas": slate,
        "polymer-resin": brass,
        "thermal-gel": pink,
        "cryoresin": blue,
        "neurogel": green,
        "med-gel": red,
        "pressure-bladder": black,
        "pressure-vessel": iron,
    }.items()
):
    h = [
        0.31,
        0.48,
        0.43,
        0.35,
        0.38,
        0.29,
        0.35,
        0.26,
        0.22,
        0.34,
        0.47,
        0.31,
        0.24,
        0.21,
        0.28,
        0.24,
        0.38,
        0.52,
    ][i]
    d = 0.27 if h < 0.32 else 0.21
    disc(h / 2, d, h, m, 12)
    for z in [0.018, h - 0.02]:
        disc(z, d + 0.032, 0.043, slate, 12)
        disc(z + 0.005, d + 0.037, 0.012, iron, 12)
    disc(h + 0.02, d - 0.02, 0.055, iron, 12, 0.51)
    disc(h + 0.066, 0.087, 0.049, black, 8)
    disc(h + 0.09, 0.102, 0.025, m, 8)
    piece((0, -d * 0.49, h / 2), (0.074, 0.028, h * 0.72), white)
    for j in range(3 + i % 4):
        piece(
            (-0.01, -d * 0.49 - 0.016, h * 0.32 + j * h * 0.07),
            (0.044 if j % 2 else 0.033, 0.006, 0.006),
            black,
        )
    if i in (1, 2, 10, 17):
        piece((0, 0, h + 0.074), (0.19, 0.055, 0.05), brass)
        ring(h + 0.13, 0.086, 0.014, red)
    if id == "med-gel":
        for w, l in [(0.062, 0.017), (0.017, 0.062)]:
            piece((0, -d * 0.49 - 0.021, h * 0.65), (w, 0.012, l), red)
    save(id)

# Fracture habit and growth directions differentiate refined crystal clusters.
for i, (id, m) in enumerate(
    zip(
        "lithium-salts enriched-uranium aetherite-shards void-salt-crystals graviton-flakes phase-quartz-lattice mycelial-substrate symbiotic-ship-tissue".split(),
        [white, green, light, violet, brass, pink, amber, red],
    )
):
    if id == "phase-quartz-lattice":  # Cut and set, further down.
        continue
    disc(0.022, 0.35, 0.045, black, 8)
    disc(0.048, 0.32, 0.026, iron, 8)
    for j in range(7):
        a = j * pi / 3
        d = 0.093 if j < 6 else 0
        h = [0.1, 0.18, 0.24, 0.19, 0.086, 0.24, 0.14, 0.17][i] * (
            0.68 + 0.18 * (j % 3) if d else 1.42
        )
        piece(
            (d * cos(a), d * sin(a), 0.05 + h * 0.46),
            (0.091, 0.082, h),
            m,
            [4, 8, 6, 5, 6, 4, 7, 10][i],
            (-0.27 * sin(a), 0.27 * cos(a), a),
            [0.77, 1, 0.04, 0.15, 1, 0.44, 0.79, 0.92][i],
        )
    save(id)

for i, (id, m) in enumerate(
    zip(
        "carbon-fiber fiberglass void-weave phase-mesh sunspine-fibers wire coil field-coil filter".split(),
        [black, white, violet, light, amber, cu, brass, blue, iron],
    )
):
    if id == "coil":  # A wound ring of its own, further down.
        continue
    r = 0.13 if i < 6 else 0.17
    for z in [0.012, 0.226]:
        disc(z, r * 2 + 0.064, 0.024, iron if i != 8 else slate, 16)
    for j in range(9):
        ring(0.031 + j * 0.022, r, 0.014, m)
    disc(0.12, 0.118, 0.28, slate, 16)
    disc(0.263, 0.082, 0.008, black, 16)
    if i >= 6:
        for x in [-r, r]:
            piece((x, 0, 0.11), (0.041, 0.08, 0.246), amber if i != 8 else black)
    save(id)

for i, (id, m) in enumerate(
    zip(
        "reinforced-polymer ceramic-matrix titanium-ceramic-plate aetherglass cryoceramic lattice-foam graviflex sunspine-bioplastic shadow-hull-plating citadel-armor reclaimed-alloy alloy-sheet armor-liner hull-tile roof-tile deck-tile bulkhead patch-kit".split(),
        [
            blue,
            white,
            iron,
            light,
            blue,
            white,
            green,
            amber,
            black,
            brass,
            slate,
            iron,
            black,
            slate,
            white,
            iron,
            blue,
            amber,
        ],
    )
):
    w = 0.5 if i < 13 else 1
    length = [
        0.32,
        0.42,
        0.36,
        0.31,
        0.38,
        0.26,
        0.34,
        0.41,
        0.42,
        0.43,
        0.29,
        0.31,
        0.39,
        1,
        1,
        1,
        1,
        0.64,
    ][i]
    count = [3, 2, 3, 1, 4, 2, 3, 2, 2, 4, 4, 5, 3, 2, 1, 1, 3, 3][i]
    for j in range(count):
        piece(
            (0, 0, 0.026 + j * 0.05),
            (w, length, 0.046),
            m if j == count - 1 else (iron if j % 2 else black),
        )
    z = count * 0.05 + 0.008
    for side in [-1, 1]:
        piece(
            (side * w * 0.41, 0, z),
            (0.026, length * 0.92, 0.024),
            iron if i % 2 else slate,
        )
        for y in [-1, 1]:
            piece(
                (side * w * 0.41, y * length * 0.4, z + 0.015),
                (0.031, 0.031, 0.015),
                brass,
                8,
            )
    if i in (1, 5, 9, 15, 16):
        for j in range(5):
            piece(
                (0, length * (j - 2) * 0.17, z),
                (0.71 * w, length * 0.068, 0.022),
                black,
            )
    elif i == 17:
        for a, b in [(0.26, 0.08), (0.08, 0.26)]:
            piece((0, 0, z), (a, b, 0.02), white)
    else:
        piece(
            (0, -0.36 * length, z),
            (0.38 * w, 0.026, 0.012),
            [amber, light, white][i % 3],
        )
    save(id)

# Specialty cast billets with a narrower crown and a recessed grade strip.
for i, (id, m) in enumerate(
    zip(
        "voidsteel aetherium-alloy gravimetal phase-nickel sunforged-alloy neutronium-laminate".split(),
        [black, light, slate, violet, brass, iron],
    )
):
    piece((0, 0, 0.058), (0.195, 0.426, 0.116), m)
    o = bpy.context.object
    for v in o.data.vertices:
        if v.co.z > 0:
            v.co.x *= 0.78
            v.co.y *= 0.9
    for y in [-0.109, -0.077]:
        piece(
            (0, y, 0.117),
            (0.125, 0.013, 0.006),
            [violet, white, brass, light, red, black][i],
        )
    save(id)

for i, id in enumerate(
    "logic-board flight-controller arc-circuit-assembly guidance power-stage".split()
):
    piece((0, 0, 0.014), (0.38, 0.29, 0.028), [green, blue, violet, black, slate][i])
    for j in range(9):
        piece((-0.14 + j * 0.032, -0.115, 0.028), (0.018, 0.059, 0.007), brass)
    piece((-0.04, 0.02, 0.056), (0.154, 0.141, 0.058), black)
    piece((-0.04, 0.02, 0.088), (0.12, 0.109, 0.013), iron)
    for j in range(i + 1):
        piece(
            (-0.08 + j * 0.02, 0.02, 0.098),
            (0.011, 0.09, 0.012),
            light if i == 2 else slate,
        )
    for j in range(3):
        piece(
            (0.114, 0.081 - j * 0.061, 0.058),
            (0.045, 0.045, 0.068),
            [white, iron, brass, light, cu][i],
            12,
        )
    if i in (1, 3):
        piece((-0.151, 0.07, 0.068), (0.04, 0.086, 0.097), white)
        piece((-0.151, 0.07, 0.119), (0.04, 0.086, 0.014), light)
    save(id)

for i, id in enumerate(
    "bearing pressure-seal cooling-loop rotary-feed turret-ring drone-frame".split()
):
    ring(0.04, 0.18, 0.034, black if i == 1 else iron)
    if i == 1:
        ring(0.042, 0.133, 0.02, red)
    elif i == 2:
        for j in range(1, 4):
            ring(0.04 + 0.041 * j, 0.18, 0.023, cu)
        for x in [-0.112, 0.112]:
            piece((x, -0.15, 0.12), (0.064, 0.065, 0.23), blue, 8)
    elif i == 5:
        for j in range(4):
            a = j * pi / 2
            piece(
                (0.186 * cos(a), 0.186 * sin(a), 0.05),
                (0.26, 0.047, 0.036),
                slate,
                angle=(0, 0, a),
            )
            piece((0.3 * cos(a), 0.3 * sin(a), 0.05), (0.105, 0.105, 0.071), amber, 8)
    else:
        ring(0.042, 0.093, 0.026, slate)
        for j in range(12):
            a = j * pi / 6
            piece(
                (0.133 * cos(a), 0.133 * sin(a), 0.046),
                (0.062, 0.05, [0.062, 0, 0, 0.15, 0.081][i]),
                [iron, None, None, brass, black][i],
                10 if i != 4 else 0,
                (0, 0, a),
            )
    save(id)

for i, id in enumerate(
    "nozzle drive-bell microdrive weld-head barrel cartridge warhead missile-body".split()
):
    d = [0.16, 0.28, 0.19, 0.095, 0.087, 0.066, 0.15, 0.124][i]
    h = [0.16, 0.24, 0.17, 0.29, 0.45, 0.139, 0.21, 0.55][i]
    m = [iron, slate, blue, iron, black, brass, red, white][i]
    disc(h / 2, d, h, m, 16, 0.46 if i < 2 else 1)
    disc(0.021, d * 1.09, 0.033, black, 12)
    disc(h, d * (0.6 if i < 2 else 1.12), 0.028, cu if i < 4 else iron)
    if i < 2:
        disc(h + 0.042, d * 0.39, 0.061, black)
        ring(h + 0.046, d * 0.21, 0.009, light)
    elif i >= 5:
        disc(h + 0.061, d, 0.116, cu if i == 5 else slate, 12, 0.08)
        if i == 7:
            for j in range(4):
                a = j * pi / 2
                piece(
                    (0.087 * cos(a), 0.087 * sin(a), 0.067),
                    (0.105, 0.012, 0.121),
                    blue,
                    angle=(0, 0, a),
                )
    elif i == 4:
        disc(h + 0.015, d * 0.66, 0.006, black)
        for j in range(6):
            disc(0.065 + j * 0.025, 0.12, 0.014, slate)
    else:
        disc(h + 0.06, d * 0.56, 0.09, cu, 10, 0.5)
        disc(h + 0.11, d * 0.27, 0.013, light)
        for x in [-1, 1]:
            piece((x * d * 0.5, 0, h * 0.51), (0.03, 0.06, h * 0.68), slate)
    save(id)

for i, id in enumerate(
    "inertial-core-housing stellar-engine-casing battery-cell optics sensor-head valve servo reactor-stack".split()
):
    h = [0.22, 0.38, 0.28, 0.106, 0.164, 0.132, 0.203, 0.45][i]
    m = [violet, brass, green, light, blue, red, amber, light][i]
    disc(h / 2, 0.21, h, slate if i % 2 else iron, 8)
    for z in [0.019, h - 0.019]:
        disc(z, 0.255, 0.041, black, 8)
    disc(h / 2, 0.22, h * 0.42, m, 8)
    if i in (3, 4):
        disc(h + 0.012, 0.195, 0.029, iron)
        disc(h + 0.034, 0.146, 0.024, light, 24, 0.86)
        disc(h + 0.048, 0.109, 0.009, blue, 24)
    elif i == 5:
        piece((0, 0, h * 0.5), (0.089, 0.089, 0.394), brass, 12, (0, pi / 2, 0))
        disc(h + 0.033, 0.055, 0.079, iron)
        ring(h + 0.076, 0.118, 0.013, red)
        for a in [0, pi / 2]:
            piece((0, 0, h + 0.073), (0.233, 0.018, 0.018), red, angle=(0, 0, a))
    elif i == 2:
        for sign in [-1, 1]:
            piece(
                (sign * 0.054, 0, h + 0.016),
                (0.054, 0.054, 0.052),
                red if sign == 1 else brass,
                8,
            )
    else:
        for j in range(4 + i % 3):
            a = j * 2 * pi / (4 + i % 3)
            piece(
                (0.113 * cos(a), 0.113 * sin(a), h / 2),
                (0.034, 0.041, h),
                iron,
                angle=(0, 0, a),
            )
        disc(h + 0.024, 0.129, 0.052, m, 8)
        disc(h + 0.063, 0.084, 0.047, slate)
    save(id)

for i, id in enumerate("receiver magnetic-rail launch-rail".split()):
    piece((0, 0, 0.032), (0.265, 0.56, 0.064), slate)
    for x in [-0.1, 0.1]:
        piece((x, 0, 0.08), (0.054, 0.59, 0.084), [iron, cu, white][i])
    if i == 0:
        piece((0, 0, 0.116), (0.153, 0.31, 0.133), black)
        piece((0, 0.042, 0.189), (0.095, 0.103, 0.029), iron)
    else:
        for j in range(5):
            piece(
                (0, -0.21 + j * 0.105, 0.069),
                (0.144, 0.045, 0.018),
                light if i == 1 else amber,
            )
    save(id)

# Bolted, laminated, ablative and replaceable reactive facing.
for i, grade in enumerate(("light", "medium", "heavy", "reactive")):
    piece((0, 0, 0.06), (1, 1, 0.12), black)
    count = i + 1
    for j in range(count):
        for k in range(count):
            x, y = ((p + 0.5) / count - 0.5 for p in (j, k))
            width = 0.97 / count
            piece(
                (x, y, 0.12),
                (width, width, 0.08 + 0.05 * i),
                [white, iron, slate, blue][i],
            )
            for sign in (-1, 1):
                piece(
                    (x + sign * width * 0.34, y, 0.16 + 0.025 * i),
                    (0.04, 0.04, 0.02),
                    black,
                    8,
                )
            if grade == "reactive":
                piece((x, y, 0.24), (0.045, 0.151, 0.015), amber)
    save("armor-plate." + grade + ".sm")

# Goods of the production chains (#1045).
# A welded section of a ship's frame: two rails, three ribs and a brace.
for y in (-0.17, 0.17):
    piece((0, y, 0.045), (0.56, 0.06, 0.09), iron)
    piece((0, y, 0.095), (0.5, 0.024, 0.014), slate)
for x in (-0.25, 0, 0.25):
    piece((x, 0, 0.045), (0.05, 0.3, 0.07), slate if x else iron)
for x in (-0.125, 0.125):
    piece((x, 0, 0.045), (0.3, 0.032, 0.044), iron, angle=(0, 0, 0.92 if x < 0 else -0.92))
for x in (-0.25, 0.25):
    for y in (-0.17, 0.17):
        piece((x, y, 0.06), (0.086, 0.086, 0.1), amber)
        piece((x, y, 0.114), (0.036, 0.036, 0.018), black, 6)
save("metal-frame")

# A tin of hull paint: the colour stands in the open top and runs over the rim.
disc(0.15, 0.3, 0.3, white, 20)
for z in (0.014, 0.29):
    disc(z, 0.326, 0.03, slate, 20)
disc(0.148, 0.308, 0.13, blue, 20)
disc(0.305, 0.27, 0.014, light, 20)
for a, l in ((-1.9, 0.15), (-1.55, 0.1), (-1.25, 0.18)):
    piece(
        (0.158 * cos(a), 0.158 * sin(a), 0.3 - l / 2),
        (0.034, 0.03, l),
        light,
        8,
    )
for x in (-1, 1):
    piece((x * 0.164, 0, 0.235), (0.03, 0.05, 0.05), black)
for j in range(7):
    a = pi * (j + 0.5) / 7
    piece(
        (0.17 * cos(a), 0, 0.24 + 0.2 * sin(a)),
        (0.016, 0.016, 0.1),
        iron,
        angle=(0, -a, 0),
    )
save("hull-paint")

# Slag: broken black glass, still glowing where it cracked.
dice = random.Random(1045)
piece((0, 0, 0.05), (0.3, 0.27, 0.1), amber, 9, taper=0.8)
for j in range(12):
    low = j < 8
    a, d = j * pi / 4 if low else j * pi / 2 + 0.4, 0.15 if low else 0.055
    wide = dice.uniform(0.13, 0.17)
    piece(
        (d * cos(a), d * sin(a), 0.055 if low else 0.135),
        (wide, wide * 0.8, dice.uniform(0.09, 0.12)),
        (black, slate, black, iron)[j % 4],
        5 + j % 2,
        (dice.uniform(-0.6, 0.6), dice.uniform(-0.6, 0.6), dice.uniform(0, 3)),
        0.72,
    )
save("slag")

# A tray of leafy greens under a grow lamp.
piece((0, 0, 0.05), (0.48, 0.34, 0.1), slate)
piece((0, 0, 0.098), (0.42, 0.28, 0.02), black)
for x in (-0.13, 0, 0.13):
    for y in (-0.075, 0.075):
        for ring_ in range(2):
            n = 6 - ring_
            for j in range(n):
                a = 2 * pi * j / n + ring_ * 0.5 + x
                r, lean = (0.05, 0.95) if ring_ == 0 else (0.024, 0.45)
                piece(
                    (x + r * cos(a), y + r * sin(a), 0.135 + ring_ * 0.03),
                    (0.05, 0.02, 0.1),
                    white if ring_ and j % 2 else green,
                    6,
                    (0, lean, a),
                    0.5,
                )
for x in (-0.215, 0.215):
    piece((x, 0, 0.17), (0.026, 0.04, 0.24), iron)
piece((0, 0, 0.292), (0.46, 0.06, 0.03), iron)
piece((0, 0, 0.274), (0.38, 0.035, 0.012), light)
save("greens")

# The quantum fuel canister comes from `jump_drive/build.py`.

# Worked crystal: seven cut hexagons of one size in a frame, where the raw quartz is a wild cluster.
disc(0.018, 0.37, 0.036, black, 6)
disc(0.045, 0.35, 0.03, iron, 6)
for j in range(6):
    a = j * pi / 3
    piece((0.163 * cos(a), 0.163 * sin(a), 0.068), (0.026, 0.06, 0.05), iron, 0, (0, 0, a))
for j in range(7):
    a = j * pi / 3 + pi / 6
    d = 0.099 if j < 6 else 0
    h = 0.075 if j < 6 else 0.115
    at = (d * cos(a), d * sin(a))
    piece((*at, 0.055 + h / 2), (0.108, 0.0935, h), pink, 6)
    piece((*at, 0.055 + h + 0.018), (0.1, 0.0866, 0.036), pink, 6, taper=0.52)
save("phase-quartz-lattice")

# Magnet coil of a jump drive: a dark ring core under eight bundles of thick copper, clamped to a plate.
def around(a, r, z, size, m, sides=0, tilt=(0, 0, 0), taper=1):
    piece((r * cos(a), r * sin(a), z), size, m, sides, (tilt[0], tilt[1], a + tilt[2]), taper)


disc(0.016, 0.46, 0.032, slate, 8)
disc(0.036, 0.41, 0.014, iron, 8)
for j in range(16):
    around(j * pi / 8, 0.155, 0.105, (0.1, 0.066, 0.1), black, 8, (pi / 2, 0, 0))
for j in range(8):
    for k in (-1, 0, 1):
        d = 0.15 if k == 0 else 0.136
        around(j * pi / 4 + k * 0.165, 0.155, 0.105, (d, d, 0.026), cu, 10, (pi / 2, 0, 0))
for j in range(4):
    a = pi / 8 + j * pi / 2
    around(a, 0.155, 0.11, (0.17, 0.026, 0.148), amber)
    around(a, 0.208, 0.188, (0.03, 0.03, 0.014), iron, 6)
    around(a, 0.102, 0.188, (0.03, 0.03, 0.014), iron, 6)
disc(0.075, 0.094, 0.09, slate, 8)
disc(0.128, 0.076, 0.02, iron, 8)
for x in (-0.018, 0.018):
    piece((x, 0, 0.158), (0.022, 0.022, 0.06), brass, 8)
save("coil")

# Heat exchanger: a stack of cooling plates between two blue tanks, crossed by copper tubes.
for y in (-0.135, 0.135):
    piece((0, y, 0.018), (0.5, 0.05, 0.036), black)
for x in (-0.17, 0.17):
    piece((x, 0, 0.165), (0.026, 0.33, 0.27), slate)
for j in range(9):
    piece((-0.128 + j * 0.032, 0, 0.165), (0.014, 0.3, 0.236), iron)
for z in (0.098, 0.232):
    for y in (-0.1, 0, 0.1):
        piece((0, y, z), (0.036, 0.036, 0.4), cu, 8, (0, pi / 2, 0))
for y in (-0.1, 0, 0.1):  # The tubes turn back at this end.
    piece((0.205, y, 0.165), (0.046, 0.046, 0.18), cu, 8)
piece((-0.222, 0, 0.165), (0.084, 0.31, 0.25), blue)
piece((-0.222, 0, 0.165), (0.092, 0.05, 0.262), slate)
for y, m in ((-0.092, amber), (0.092, light)):  # Hot in, cold out.
    piece((-0.222, y, 0.306), (0.05, 0.05, 0.05), iron, 8)
    piece((-0.222, y, 0.338), (0.084, 0.084, 0.024), m, 8)
    piece((-0.222, y, 0.351), (0.046, 0.046, 0.008), black, 8)
for y in (-0.128, 0.128):
    piece((0, y, 0.296), (0.366, 0.034, 0.026), amber)
save("heat-exchanger")
