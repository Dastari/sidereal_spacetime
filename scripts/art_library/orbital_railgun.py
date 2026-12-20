"""Orbital railguns r001. Standalone export reproduces the two approved assets.

blender -b --factory-startup --python-exit-code 1 -P scripts/art_library/orbital_railgun.py -- --out /tmp/railgun
"""

import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from orbital_drives import drum


def railgun(Block, spec):
    """Use the kit's joint, palette and coating UV conventions."""
    part = Block("module." + spec["id"])
    lo, hi = spec["mount"]["envelopeM"]
    w, h = hi[0] - lo[0], hi[2] - lo[2]
    large = spec["sizeClass"] == "LG"
    half_span = .134 if large else .114
    rows = (.56, .74) if large else (.64,)

    # Positions in socket widths and fractions of the full height. The stock
    # recoil driver moves the entire carriage along -Y inside the cradle.
    def plate(slot, x, y, z, width, depth, height, cut=0, joint="~yaw", top=True):
        x0 = (x - width / 2) * w
        front, back = (y + depth / 2) * w, (y - depth / 2) * w
        low, high = (z - height / 2) * h, (z + height / 2) * h
        inset = cut * w
        if top:
            part.panel(slot + joint, x0, back, width*w, depth*w, low, high,
                       inset, inset*.27, top=True)
        else:
            part.panel(slot + joint, x0, low, width*w, height*h, back, front,
                       inset, inset*.27)

    def disc(slot, x, y, z, radius, depth, axis=2, sides=12, joint="~yaw"):
        drum(part, slot + joint, (x*w, y*w, z*h), depth*(h if axis == 2 else w),
             radius*w, axis, sides)

    _mount(plate, disc)
    _receiver(plate, disc, large)
    for z in rows:
        for x in (-half_span, half_span):
            _barrel(plate, x, z, hi[1] / w, large)
    return part


def _mount(p, d):
    # Four fixed bolt pads surround the inset luminous bearing.
    p("trim", 0, 0, .048, 1, .95, .096, .12, "")
    p("primary", 0, 0, .111, .954, .916, .058, .115, "")
    for sign in (-1, 1):
        p("dark", 0, sign*.45, .1, .47, .04, .067, .018, "", False)
        p("emit_a", 0, sign*.471, .1, .289, .012, .023, 0, "")
        for end in (-1, 1):
            x, y = sign*.359, end*.346
            p("trim", x, y, .155, .161, .162, .058, .033, "")
            d("metal", x, y, .188, .045, .017, sides=6, joint="")
            d("dark", x, y, .197, .018, .007, sides=6, joint="")
    for slot, z, radius, depth, tag in (
        ("dark", .17, .41, .066, ""),
        ("metal", .212, .37, .025, ""),
        ("trim", .248, .343, .054, ""),
        ("emit_a", .281, .332, .017, ""),
        ("dark", .311, .365, .05, "~yaw"),
        ("primary", .352, .357, .041, "~yaw"),
    ):
        d(slot, 0, 0, z, radius, depth, sides=16, joint=tag)


def _receiver(p, d, large):
    # Recessed heat exchanger on the back of a faceted, overhanging breech.
    p("trim", 0, -.028, .431, .532, .525, .141, .07)
    p("dark", 0, -.037, .637, .624, .694, .42, .088, top=False)
    p("trim", 0, .266, .638, .592, .157, .408, .06, top=False)
    p("metal", 0, -.373, .638, .505, .128, .334, .063, top=False)
    p("dark", 0, -.443, .638, .414, .026, .235, .039, top=False)
    for i in range(4):
        p("trim", 0, -.464, .558+i*.054, .353, .036, .025)
    for side in (-1, 1):
        # Jacket, cheek armour and shaft end. The centre cap is a floating
        # visual cue on the yaw group, with no independent pitch joint.
        x = side*.337
        p("blue", x, -.049, .654, .188, .626, .414, .068, top=False)
        p("primary", x, -.039, .839, .202, .511, .115, .049)
        p("accent", x, .104, .898, .19, .046, .01)
        p("dark", x, -.124, .899, .126, .211, .014, .02)
        for i in range(4):
            p("metal", x, -.195+i*.047, .91, .095, .024, .018)
        # Paired charge strips remain visible from behind the pilot.
        p("dark", x, -.362, .652, .094, .024, .212, .023, top=False)
        for i in range(3):
            p("emit_a", x, -.376, .606+i*.047, .053, .009, .019)
        p("trim", x, .266, .628, .106, .043, .21, .021, top=False)
        p("emit_a", x, .289, .615, .031, .01, .099)
        for slot, cx, radius, length in (
            ("dark", .424, .159, .045),
            ("metal", .451, .138, .03),
            ("blue", .467, .109, .021),
            ("trim", .48, .077, .016),
            ("emit_a", .49, .041, .01),
        ):
            d(slot, side*cx, -.048, .643, radius, length, axis=0, sides=10)
    # Single rangefinder for the medium gun, matched optical pods on the
    # heavy. A narrow blue dorsal spine separates the heavy's sight lines.
    p("blue", 0, -.03, .84, .477, .607, .085, .072)
    p("dark", 0, -.08, .886, .399, .448, .021, .028)
    for i in range(5):
        p("trim", 0, -.272+i*.046, .905, .352, .022, .023)
    for x in ([-.128, .128] if large else [0]):
        p("primary", x, .116, .924, .21, .336, .142, .052)
        p("dark", x, .283, .924, .168, .043, .085, .016, top=False)
        p("emit_a", x, .308, .924, .112, .01, .039, .009, top=False)
        p("accent", x, .096, .996, .041, .233, .008)


def _barrel(p, x, z, reach, large):
    # Split induction jaws. Keep both outer shoes continuous and leave a
    # real slot down the middle, with the energised spine set below the rim.
    def rail(slot, dx, dz, start, end, width, height, cut=0):
        p(slot, x+dx, (start+end)/2, z+dz, width, end-start, height,
          cut, "~recoil", False)

    half_span = .061 if large else .067
    p("dark", x, .354, z, .214, .13, .172, .033, top=False)
    p("metal", x, .414, z, .192, .048, .158, .036, top=False)
    rail("trim", 0, 0, .298, reach-.077, .113, .043)
    rail("emit_a", 0, 0, .401, reach-.097, .034, .048)
    for side in (-1, 1):
        offset = half_span * side
        rail("secondary", offset, 0, .335, reach-.036, .062, .116, .012)
        rail("metal", offset, .056, .443, reach-.129, .035, .011)
        rail("emit_a", offset+side*.031, 0, .439, reach-.115, .006, .024)
    # Separate flux clamps leave the channel visible between them.
    for i in range(3):
        y = .525 + .193*i
        rail("blue", 0, 0, y, y+.052, .205, .141, .024)
        rail("emit_a", 0, .069, y+.014, y+.037, .082, .007)
    # The shutter and aperture move with the rails during recoil. Its front
    # face lies exactly on the Orbital socket used by the shot effects.
    rail("metal", 0, 0, reach-.169, reach-.117, .196, .139, .027)
    rail("trim", 0, 0, reach-.135, reach-.035, .209, .15, .03)
    rail("dark", 0, 0, reach-.048, reach-.011, .17, .112, .021)
    rail("emit_a", 0, 0, reach-.013, reach, .072, .048, .009)


def main():
    import bpy
    import orbital_kit as kit

    args = argparse.ArgumentParser()
    args.add_argument("--out", required=True, type=Path)
    argv = sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else []
    out = args.parse_args(argv).out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    pieces = []
    for spec in kit.COMPONENTS:
        if spec["kind"] == "railgun":
            _, pin = kit.export(railgun(kit.Block, spec), out)
            pieces.append(pin)
    (out / "pins.json").write_text(json.dumps(pieces, indent=2) + "\n")


if __name__ == "__main__":
    main()
