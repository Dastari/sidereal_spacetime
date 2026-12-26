"""Front lights, spot lights and outside cameras of ships, as models of their own.

blender -b --factory-startup -noaudio -P scripts/art_library/ship_lamps/build.py [-- --check]

Each file has a foot for the roof, a foot for a side of the hull and the head. A surface is named `slot~joint`, joint
`roof`, `side` or `head`. The file `*.whole.glb` has the lamp put together, for
places that show a part alone. Metres, Z up. The roof foot stands on z = 0; the side foot hangs on the wall y = 0 and reaches
to -y; the head turns about its own origin and looks along +y. Where the head sits is in packages/content/src/ship-lamps.ts and
ship-cameras.ts."""

import sys
from math import cos, pi, sin
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent / "ship_look"), str(HERE.parent)]
sys.dont_write_bytecode = True

from ship_parts import ROOT, model  # noqa: E402

from shapes import Part  # noqa: E402

OUT = ROOT / "assets/runtime/ship-lamps/r001"
CAMERAS = ROOT / "assets/runtime/ship-cameras/r001"
LAMPS = [("emit_w", [1, 0.86, 0.66], 4)]
#: Size against the small one.
SIZES = dict(sm=1.0, md=1.5)
#: Of the small one: how far the head stands from a wall, and over the roof.
PLACE = dict(front=(0.4, 0.42), spot=(0.45, 0.56), camera=(0.45, 0.62))


class Scaled(Part):
    """Shapes in the metres of the small lamp."""

    def __init__(self, name, k):
        super().__init__(name)
        self.k = k

    def face(self, slot, points, normals=None, shade=1.0):
        super().face(slot, [tuple(v * self.k for v in p) for p in points], normals, shade)


def ring(radius, sides, turn=0.0, x=0.0, z=0.0):
    return [(x + radius * cos(turn + 2 * pi * n / sides), z + radius * sin(turn + 2 * pi * n / sides)) for n in range(sides)]


def feet(p, out, up, low, round_):
    """Frame and socket: a dark plate on the hull, a coloured frame on it, a round socket under the head.
    `low`: how far below its middle the head sits on the foot."""
    t = "~roof"
    p.box("dark" + t, (-0.39, 0.39), (-0.39, 0.39), (0, 0.035), 0.012, skip="d")
    p.box("trim" + t, (-0.35, 0.35), (-0.35, 0.35), (0.03, 0.085), 0.02, skip="d")
    for x in (-1, 1):
        for y in (-1, 1):
            p.cylinder("metal" + t, (x * 0.29, y * 0.29), 0.032, (0.085, 0.108), 6, 0.008)
    p.cylinder("primary" + t, (0, 0), round_ + 0.03, (0.08, max(0.1, up - low - 0.03)), 14, 0.02)
    p.cylinder("metal" + t, (0, 0), round_ - 0.03, (up - low - 0.05, up - low), 14, 0.0)

    t = "~side"
    p.box("dark" + t, (-0.39, 0.39), (-0.035, 0), (-0.42, 0.42), 0.012, skip="b")
    p.box("trim" + t, (-0.35, 0.35), (-0.085, -0.03), (-0.38, 0.38), 0.02, skip="b")
    for x in (-1, 1):
        for z in (-1, 1):
            p.prism("metal" + t, ring(0.032, 6, 0, x * 0.29, z * 0.32), -0.108, -0.085, "y", 0.006, skip_ends="1")
    # The arm under the head, with a brace on each side.
    p.box("primary" + t, (-0.15, 0.15), (-out, -0.08), (-low - 0.1, -low - 0.03), 0.02, skip="b")
    p.cylinder("primary" + t, (0, -out), round_ + 0.03, (-low - 0.1, -low - 0.03), 14, 0.02, bottom=True)
    p.cylinder("metal" + t, (0, -out), round_ - 0.03, (-low - 0.05, -low), 14, 0.0)
    for x in (-1, 1):
        lo, hi = sorted((x * 0.1, x * 0.14))
        p.prism("accent" + t, [(-0.08, -low - 0.09), (-0.08, -0.36), (-0.13, -0.36), (-out + 0.06, -low - 0.09)], lo, hi, "x", 0.008)


def front(k):
    """Two glasses in one case, with a peak over them and a guard before them."""
    p = Scaled("front-light", k)
    feet(p, *PLACE["front"], 0.24, 0.15)
    t = "~head"
    p.box("metal" + t, (-0.1, 0.1), (-0.1, 0.1), (-0.24, -0.17), 0)
    p.box("primary" + t, (-0.31, 0.31), (-0.2, 0.15), (-0.18, 0.18), 0.055, 2)
    p.box("secondary" + t, (-0.325, 0.325), (0.09, 0.165), (-0.195, 0.195), 0.02)
    p.box("accent" + t, (-0.33, 0.33), (-0.02, 0.31), (0.18, 0.215), 0.012)
    for x in (-1, 1):
        lo, hi = sorted((x * 0.30, x * 0.33))
        p.prism("accent" + t, [(-0.02, 0.19), (0.31, 0.19), (0.17, 0.02), (0.1, 0.02)], lo, hi, "x", 0.006)
        p.prism("dark" + t, ring(0.143, 14, 0, x * 0.152), 0.15, 0.205, "y", 0.01, skip_ends="0")
        p.prism("emit_w" + t, ring(0.115, 14, 0, x * 0.152), 0.19, 0.222, "y", 0.018, skip_ends="0")
        p.box("metal" + t, (x * 0.152 - 0.011, x * 0.152 + 0.011), (0.21, 0.236), (-0.15, 0.15), 0.004)
    for z in (-0.12, -0.04, 0.04, 0.12):
        p.box("dark" + t, (-0.25, 0.25), (-0.27, -0.19), (z - 0.018, z + 0.018), 0.006, skip="b")
    return p


def spot(k):
    """A drum in a fork."""
    p = Scaled("spot-light", k)
    feet(p, *PLACE["spot"], 0.4, 0.2)
    t = "~head"
    p.cylinder("trim" + t, (0, 0), 0.23, (-0.4, -0.33), 16, 0.018, bottom=True)
    for x in (-1, 1):
        lo, hi = sorted((x * 0.265, x * 0.325))
        p.prism("trim" + t, [(-0.13, -0.36), (0.13, -0.36), (0.085, 0.02), (0.04, 0.075), (-0.04, 0.075), (-0.085, 0.02)], lo, hi, "x", 0.014)
        p.box("trim" + t, sorted((x * 0.14, x * 0.325)), (-0.13, 0.13), (-0.37, -0.32), 0.012)
        lo, hi = sorted((x * 0.32, x * 0.35))
        p.prism("accent" + t, ring(0.05, 8), lo, hi, "x", 0.008)
    p.prism("primary" + t, ring(0.235, 16), -0.17, 0.16, "y", 0.03, 2)
    p.prism("secondary" + t, ring(0.262, 16), 0.1, 0.235, "y", 0.018)
    p.prism("dark" + t, ring(0.215, 16), 0.2, 0.242, "y", 0.008, skip_ends="0")
    p.prism("emit_w" + t, ring(0.19, 16), 0.23, 0.262, "y", 0.022, skip_ends="0")
    p.box("metal" + t, (-0.012, 0.012), (0.25, 0.278), (-0.235, 0.235), 0.004)
    p.box("metal" + t, (-0.235, 0.235), (0.25, 0.278), (-0.012, 0.012), 0.004)
    for n, r in enumerate((0.2, 0.18, 0.15)):
        p.prism("dark" + t, ring(r, 12), -0.21 - 0.05 * n, -0.18 - 0.05 * n, "y", 0.006)
    p.prism("metal" + t, ring(0.11, 10), -0.32, -0.16, "y", 0.01)
    p.box("accent" + t, (-0.05, 0.05), (-0.13, 0.09), (0.215, 0.262), 0.014)
    return p


def camera(k):
    """A long case under a hood, looking down a little, in a fork that turns. The glass is slot `emit_w`, as the glass of
    the lamps, but never lit."""
    p = Scaled("outside-camera", k)
    feet(p, *PLACE["camera"], 0.36, 0.17)
    t = "~head"
    p.cylinder("trim" + t, (0, 0), 0.2, (-0.36, -0.29), 14, 0.018, bottom=True)
    for x in (-1, 1):
        lo, hi = sorted((x * 0.235, x * 0.29))
        p.prism("trim" + t, [(-0.12, -0.32), (0.12, -0.32), (0.08, 0.02), (0.035, 0.07), (-0.035, 0.07), (-0.08, 0.02)], lo, hi, "x", 0.014)
        p.box("trim" + t, sorted((x * 0.1, x * 0.29)), (-0.12, 0.12), (-0.33, -0.28), 0.012)
        lo, hi = sorted((x * 0.285, x * 0.315))
        p.prism("accent" + t, ring(0.05, 8), lo, hi, "x", 0.008)
    first = len(p.faces), len(p.verts)
    p.box("primary" + t, (-0.2, 0.2), (-0.34, 0.24), (-0.16, 0.15), 0.05, 2)
    p.box("secondary" + t, (-0.235, 0.235), (-0.27, 0.33), (0.145, 0.195), 0.02)
    for x in (-1, 1):
        lo, hi = sorted((x * 0.2, x * 0.235))
        p.prism("secondary" + t, [(-0.27, 0.16), (0.33, 0.16), (0.21, -0.02), (-0.2, -0.02)], lo, hi, "x", 0.01)
        p.prism("accent" + t, ring(0.026, 8, 0, x * 0.145, -0.105), 0.255, 0.285, "y", 0.006, skip_ends="0")
    p.box("dark" + t, (-0.185, 0.185), (0.22, 0.27), (-0.145, 0.135), 0.015, skip="b")
    p.prism("metal" + t, ring(0.135, 16), 0.26, 0.36, "y", 0.014, skip_ends="0")
    p.prism("dark" + t, ring(0.115, 16), 0.34, 0.37, "y", 0.008, skip_ends="0")
    p.prism("emit_w" + t, ring(0.096, 16), 0.36, 0.385, "y", 0.016, 2, skip_ends="0")
    for z in (-0.08, 0, 0.08):
        p.box("dark" + t, (-0.15, 0.15), (-0.37, -0.33), (z - 0.018, z + 0.018), 0.006, skip="b")
    p.box("accent" + t, (-0.06, 0.06), (-0.2, 0.1), (0.19, 0.215), 0.01)
    # Down a little, as CAMERA_DIP_RAD in packages/content/src/ship-cameras.ts.
    c, s = cos(0.32), sin(-0.32)
    turn = lambda v: (v[0], c * v[1] - s * v[2], s * v[1] + c * v[2])
    p.verts[first[1]:] = [type(v)(turn(v)) for v in p.verts[first[1]:]]
    p.normals[first[0]:] = [[type(n)(turn(n)) for n in face] for face in p.normals[first[0]:]]
    return p


def main():
    check, bad = "--check" in sys.argv, []
    for kind, build, out in (("front", front, OUT), ("spot", spot, OUT), ("camera", camera, CAMERAS)):
        for size, k in SIZES.items() if out is OUT else [("sm", 1.0)]:
            p, name, up = build(k), f"{kind}-light.{size}" if out is OUT else f"outside-camera.{size}", PLACE[kind][1] * k
            rows = [(slot, [p.verts[i] for i in f], n) for slot, f, n in zip(p.slots, p.faces, p.normals)]
            # As it stands in a shop, in the builder and in its picture: put together on the foot for a roof.
            whole = [
                (slot.split("~")[0] if out is OUT else slot.split("~")[0].replace("emit_w", "dark"), [(x, y, z + up) for x, y, z in points] if slot.endswith("~head") else points, n)
                for slot, points, n in rows
                if not slot.endswith("~side")
            ]
            for file, faces in ((name, rows), (f"{name}.whole", whole)):
                block, count = model(name, faces, LAMPS, {})
                path = out / f"{file}.glb"
                if not path.exists() or path.read_bytes() != block:
                    bad.append(file)
                    if not check:
                        path.parent.mkdir(parents=True, exist_ok=True)
                        path.write_bytes(block)
                print("LAMP", file, count, len(block))
    if check:
        print("DIFFERENT" if bad else "SAME", bad)
        sys.exit(bool(bad))


main()
