"""The guns of the kit as ship parts: the same shapes, written into the pinned model archive of the ships.

blender -b --factory-startup -noaudio -P scripts/art_library/gun_kit/ship_export.py [-- --check]

A ship paints by material name, `slot~joint`: nothing for the mount, `yaw` for what turns, `pitch` for what tilts,
`recoil` for what slides back, `rotor0` for turning barrels, `slideUp` and `slideDown` for the doors of a launcher and
`load` for its torpedoes. Slots that start with `gun_` are painted by
packages/content/src/ship-gun-paint.ts, lamps with `@gun` are driven by packages/render/src/prefab-ship/gun-lamps.ts.
--check writes nothing and fails on a difference."""

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
sys.dont_write_bytecode = True

from ship_parts import write  # noqa: E402

import family  # noqa: E402
import mounts  # noqa: E402
from mathutils import Vector  # noqa: E402
from mesh import Piece  # noqa: E402

JOINT = dict(yaw="yaw", pitch="pitch", barrel="recoil", spin="rotor0", load="load", doorU="slideUp", doorD="slideDown")
# Power lamps have the ship's colour. Armed lamps are amber and the glow of plasma is magenta on every ship.
LAMPS = dict(emit_a=("emit_a@gun", None, 0.64), emit_b=("emit_w@gun", [1, 0.44, 0.07], 0), emit_c=("emit_c@gun", [1, 0.05, 0.62], 0.4))


def slot_of(name, slot):
    """The paint of a gun on a ship: most slots are the ship's own."""
    kind = name.split(".")[0]
    if slot == "trim" and kind == "mining-laser":
        return "gun_head"
    if slot == "accent":
        return "gun_guard" if kind == "point-defense" else "gun_mark"
    if slot in LAMPS:
        return LAMPS[slot][0]
    return "gun_plate" if slot == "primary" else slot if slot in ("metal", "dark") else f"{slot}@gun"


def rows(name):
    """Every face with its place on the ship: (material, points, normals)."""
    size = name.split(".")[1]
    parts, _ = family.build(name)
    if name in family.SIDE:
        return side_rows(name, parts)
    lift = Vector((0, 0, mounts.HEIGHT["fixed"]))
    at, out = {}, []
    for node, parent, move, piece in [("frame", None, (0, 0, 0), mounts.build("fixed", size)), *parts]:
        at[node] = at.get(parent, Vector() if node == "frame" else lift) + Vector(move)
        joint = JOINT.get(node)
        if node == "barrel" and any(n == "spin" for n, *_ in parts):
            joint = "pitch"  # only the turning bundle moves
        for i, slot in enumerate(piece.slots if piece else []):
            tag = slot_of(name, slot) + (f"~{joint}" if joint else "")
            out.append((tag, [piece.verts[k] + at[node] for k in piece.faces[i]], piece.normals[i]))
    return out


def side_rows(name, parts):
    """A ship part for the side of a hull looks the other way than a part for the roof."""
    at, out = {}, []
    for node, parent, move, piece in parts:
        at[node] = at.get(parent, Vector()) + Vector(move)
        joint = JOINT.get(node)
        for i, slot in enumerate(piece.slots):
            points = [piece.verts[k] + at[node] for k in piece.faces[i]]
            turned = [[Vector((-v.x, -v.y, v.z)) for v in map(Vector, row)] for row in (points, piece.normals[i])]
            out.append((slot_of(name, slot) + (f"~{joint}" if joint else ""), *turned))
    return out


Piece.lod = 0
write(
    {name: (lambda name=name: rows(name)) for name in family.GUNS},
    list(LAMPS.values()),
    dict(gun_plate="primary", gun_mark="accent", gun_guard="accent", gun_head="accent"),
)
