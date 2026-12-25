"""The first eight guns of a new player, from the arsenal's modular builder.

  blender -b --factory-startup -P scripts/art_library/first_guns.py -- ARSENAL OUT

ARSENAL is a checkout of the arsenal workspace (the folder with src/arsenal_weapons_export.py); it is only read.
Six guns are designs of its "original" family. The shotgun and the heavy gun are drawn here, from the same grips and barrels,
because that family had none. OUT gets items/*.glb and parts/0.json; first_guns_release.py takes them from there."""

import json
import os
import sys

sys.dont_write_bytecode = True
ARSENAL, OUT = [os.path.abspath(p) for p in sys.argv[sys.argv.index("--") + 1 :][:2]]
sys.path.insert(0, os.path.join(ARSENAL, "src"))
import arsenal_weapons_export as X  # noqa: E402
from cr import arsenal_weapons as W  # noqa: E402
from cr.arsenal_weapons_kit import A, D, M, P, S  # noqa: E402
from cr.arsenal_weapons_mods import BARREL  # noqa: E402

BORE, FACE = 8.5, 11.6


def shotgun(ib):
    """Pump gun: a wide bore over a tube of shells, the pump on the tube, five spare shells and the loading gate on the
    left flank, the port on the right."""
    W.grip(ib, 14)
    W.guard(ib, 6.4, 4.4, post=False)
    ib.B(1.6, -3.4, FACE - 0.2, 4.7, 10.2, D)
    # Receiver: one deep shell over a dark keel, its back raked into the stock.
    ib.Q([(-4.0, 4.9), (-3.2, 4.1), (6.4, 4.1), (7.4, 4.9), (7.4, 5.7), (-4.0, 5.7)], 2.05, S)
    ib.Q([(-4.0, 5.9), (6.6, 5.9), (7.6, 6.8), (7.6, 10.0), (6.8, 10.7), (-2.4, 10.7), (-4.0, 9.4)], 2.35, P)
    ib.Q([(7.4, 7.3), (FACE, 7.3), (FACE, 10.3), (7.4, 10.3)], 1.95, S)
    ib.Q([(-1.8, 10.55), (6.2, 10.55), (5.8, 11.1), (-1.4, 11.1)], 0.95, D)
    z = (0, 0, 0)
    # The port the shells leave by, with the bolt behind it.
    ib.box(2.25, 0.6, 7.7, 2.45, 5.2, 9.5, D, r=0, sh=0.6)
    with ib.part("bolt"):
        ib.box(2.2, 1.0, 7.95, 2.62, 4.8, 9.2, M, r=0.12)
    ib.pivot("bolt", (2.3, 2.9, 8.6))
    ib.sock("eject", (2.7, 3.2, 8.8), y=(1, -0.15, 0.35))
    ib.sock("core", (0, 2.0, 8.4), y=(0, 0, 1), z=(0, 1, 0))
    # The hand pushes the shells in here, one after the other. The game draws the one in the hand.
    ib.box(-2.3, 0.2, 4.35, -1.95, 6.2, 5.6, D, r=0.1)
    ib.box(-2.42, 5.6, 4.5, -2.1, 6.4, 5.45, M, r=0.1)
    ib.sock("load", (-1.2, 3.2, 5.0), y=(-1, 0, 0))
    with ib.frame(t=(-2.35, 2.9, 8.3), rz=180):
        ib.box(-0.1, -2.5, -1.0, 0.25, 2.5, 0.8, D, r=0.08)
        for k in range(5):
            y = -2.0 + k
            ib.oct(0.55, y, 0.38, -1.0, 0.95, P if k % 2 else A, axis="z", r=0.0)
            ib.oct(0.55, y, 0.4, -1.25, -0.8, M, axis="z", r=0.0)
        ib.box(0.1, -2.5, -0.35, 0.98, 2.5, 0.05, S, r=0.0)
    # Tube magazine, its cap and the clamp that ties it to the barrel.
    end = FACE + BARREL["l"]["L"] - 1.6
    ib.O(0.95, 7.0, end, S, cz=5.35, r=0.0)
    ib.O(1.12, end - 0.2, end + 0.9, M, cz=5.35, r=0.0)
    ib.B(1.25, end - 2.4, end - 1.5, 4.3, 9.0, M, r=0.12)
    # The pump: a ribbed sleeve with the front grip under it. It runs back after a shot, and for every shell loaded.
    with ib.part("pump"):
        ib.Q([(5.0 + 2.9, 4.0), (15.4, 4.0), (16.2, 4.8), (16.2, 6.4), (15.6, 6.9), (7.9, 6.9)], 1.75, P)
        for k in range(4):
            ib.SB(1.7, 1.95, 9.4 + k * 1.45, 10.1 + k * 1.45, 4.4, 6.5, D, r=0, d=k > 1)
        ib.B(1.82, 15.0, 15.5, 4.2, 6.7, A, r=0)
    ib.pivot("pump", (0, 11.0, 5.4))
    W.neck(ib, "post")
    back = (0, -2.2, 0)
    for part, d in (("pump", back), ("bolt", (0, -1.5, 0))):
        ib.anim("fire", part, [(0, z, z), (2, z, z), (6, d, z), (10, z, z)])
        ib.anim("reload", part, [(0, z, z), (24, z, z), (27, d, z), (31, z, z)])
    W.nose(ib, "l", FACE, BORE, 1.0)
    # Three marks of the family, and the second colour along the keel.
    ib.SQ([(-3.3, 6.2), (0.2, 6.2), (0.8, 6.9), (-3.3, 6.9)], 2.3, 2.5, S, r=0)
    for k in range(3):
        ib.SQ([(-2.6 + k * 0.95, 8.0), (-2.1 + k * 0.95, 8.0), (-1.5 + k * 0.95, 9.6), (-2.0 + k * 0.95, 9.6)], 2.3, 2.48, A, r=0)
    ib.optic_z, ib.side_w = 11.1, 2.35
    return {
        "barrel": ((0, FACE, BORE), 0, 0),
        "stock": ((0, -3.9, 7.8), 0, 0),
        "optic": ((0, -0.9, 11.1), 0, 0),
    }, W.I._FOREGRIP_SUPPORT


W.CHASSIS["shotgun"] = shotgun
W.FLANK["shotgun"] = 2.35
W.DATA["chassis"]["shotgun"] = {
    "family": "shotgun", "label": "Shotgun", "style": "original",
    "mounts": {"barrel": "l", "muzzle": "l", "stock": "l", "optic": "s"},
}
W.HOUSE["shotgun"] = ("#d1492f", "#33303c", "#f2c14e")



def heavy(ib):
    """The heavy one: a deep armoured housing with a barred vent, a barrel cluster that turns, an ammunition box under it."""
    face, bore = 11.4, 8.4
    W.grip(ib, 14)
    W.guard(ib, 6.4, 4.4, post=False)
    ib.B(2.0, -2.0, face, 4.7, 10.8, D)
    ib.Q([(-4.2, 4.9), (-3.4, 4.1), (8.6, 4.1), (9.4, 4.9), (face + 0.6, 4.9), (face + 0.6, 6.6), (-4.2, 6.4)], 2.35, S)
    # Rear housing, with light behind the bars of its vent.
    ib.Q([(-3.8, 6.2), (2.6, 6.2), (3.7, 7.3), (3.7, 10.5), (2.8, 11.2), (-1.8, 11.2), (-3.8, 9.6)], 2.45, P)
    ib.SB(2.35, 2.5, -2.9, 2.5, 7.1, 10.0, D, r=0)
    ib.SB(2.45, 2.57, -2.4, 2.0, 7.5, 9.6, W.glow(ib), r=0)
    for k in range(4):
        ib.SB(2.4, 2.64, -2.8 + 1.45 * k, -2.1 + 1.45 * k, 7.0, 10.1, S, r=0.08)
    for k in range(4):
        ib.B(2.0, -1.4 + 1.2 * k, -0.8 + 1.2 * k, 11.0, 11.5, D, r=0.0)
    # Neck of the two halves, then the front housing with its three marks.
    ib.Q([(3.6, 6.4), (5.6, 6.4), (5.6, 10.9), (3.6, 10.9)], 2.2, S)
    ib.Q([(5.4, 6.5), (face, 6.5), (face, 11.3), (6.4, 11.3), (5.4, 10.3)], 2.45, P)
    for k in range(3):
        ib.SQ([(6.2 + k * 1.5, 7.2), (6.9 + k * 1.5, 7.2), (8.0 + k * 1.5, 10.9), (7.3 + k * 1.5, 10.9)], 2.4, 2.6, D if k < 2 else A, r=0)
    ib.B(2.6, face - 0.1, face + 1.0, 5.6, 11.1, A)
    ib.B(2.3, face + 0.8, face + 1.6, 6.0, 10.8, S)
    ib.sock("eject", (3.2, 4.6, 8.2), y=(1, -0.15, 0.35))
    ib.sock("core", (0, -0.6, 9.2), y=(0, 0, 1), z=(0, 1, 0))
    with ib.part("mag"):
        ib.Q([(10.4, -0.6), (11.0, -1.2), (14.6, -1.2), (15.4, -0.4), (15.4, 4.4), (10.4, 4.4)], 2.3, P)
        ib.B(2.42, 12.1, 13.7, -1.35, 4.2, S)
        ib.SB(2.3, 2.55, 12.4, 13.4, 0.2, 2.8, A, r=0)
        ib.B(1.5, 10.8, 15.0, 4.2, 5.1, D)
    ib.pivot("mag", (0, 12.8, 1.6))
    ib.swap("mag", (0, 0, -4.4))
    ib.B(2.35, 10.0, 15.8, 4.7, 5.9, S)
    W.neck(ib, "post")
    # A stock of its own, short and slim: the jaw is beside it when the gun is aimed up.
    ib.Q([(-7.0, 4.4), (-3.4, 5.2), (-3.4, 9.0), (-7.0, 8.4)], 1.1, P)
    ib.SB(1.05, 1.22, -6.3, -4.9, 5.7, 7.6, D, r=0)
    ib.B(1.22, -4.5, -3.9, 5.1, 9.1, A, r=0.0)
    ib.Q([(-7.8, 4.1), (-7.5, 3.8), (-6.9, 3.8), (-6.9, 8.6), (-7.8, 8.6)], 0.95, D)
    ib.sock("stock", (0, -7.8, 6.2), y=(0, -1, 0))
    ib.optic_z, ib.side_w = 12.3, 2.55
    return {
        "barrel": ((0, face + 1.4, bore), 0, 0),
        "optic": ((0, 4.0, 10.75), 0, 0),
    }, W.I._FOREGRIP_SUPPORT


def cluster(ib, size):
    """Five barrels in two clamps, turning as long as it fires."""
    length = 10.6
    ib.O(2.0, -0.2, 0.9, D, r=0.12)
    with ib.part("barrels"):
        ib.O(0.75, 0.6, length - 0.4, D, r=0.0)
        for k in range(5):
            with ib.frame(ry=72 * k):
                ib.O(0.56, 0.6, length, M, cz=1.42, r=0.0)
        for y in (3.0, 7.4):
            ib.O(2.12, y, y + 0.95, S, r=0.12)
    ib.pivot("barrels", (0, 1, 0))
    ib.spin("fire", "barrels", 8, 1, (0, 1, 0))
    ib.spin("charge", "barrels", 24, 1, (0, 1, 0))
    return length


W.MODULES["barrel.cluster"] = cluster
outline = W.silhouette
W.silhouette = lambda ib, chassis, *more: None if chassis == "heavy" else outline(ib, chassis, *more)
W.CHASSIS["heavy"] = heavy
W.FLANK["heavy"] = 3.05
W.DATA["chassis"]["heavy"] = {
    "family": "heavy-gun", "label": "Heavy gun", "style": "original",
    "mounts": {"barrel": "l", "optic": "s"},
}
W.HOUSE["heavy"] = ("#e0a34c", "#293342", "#ed643b")

base = {name: W.CHASSIS[name] for name in ("rampart", "meridian")}


def fitted(name, **moved):
    """A design with some of its parts set elsewhere, for a crew with short arms and a wide head."""
    def chassis(ib):
        mounts, support = base[name](ib)
        for part, by in moved.items():
            at, *turn = mounts[part]
            mounts[part] = (tuple(a + b for a, b in zip(at, by)), *turn)
        return mounts, support
    return chassis


# The flask is set into the flank, so that the gun hangs beside a pack; sights sit further forward, out of the face.
W.CHASSIS["rampart"] = fitted("rampart", feed=(-2.45, 0, 0), optic=(0, 2.6, 0))
W.CHASSIS["meridian"] = fitted("meridian", optic=(0, 2.6, 0), stock=(0, 0.15, 0))
retime = W.RL.retime


def by_hand(ib):
    """The game puts the magazine of these in the hand itself (handReload), so it only goes out and in here."""
    retime(ib)
    ib.swaps.clear()


W.RL.retime = by_hand

FIRST = {   # item: design, damage and what is not as in its showcase
    "pistol": ("courier", "ballistic", {}),
    "smg": ("ripple", "ballistic", {}),
    "compact_carbine": ("tumbler", "ballistic", {}),
    "rifle": ("meridian", "ballistic", {}),
    "shotgun": ("shotgun", "ballistic", {"barrel": "barrel.bull", "muzzle": "muzzle.crown", "stock": "stock.block", "optic": "optic.iron"}),
    "heavy_gun": ("heavy", "ballistic", {"barrel": "barrel.cluster", "optic": "optic.iron"}),
    "beam_rifle": ("causeway", "laser", {}),
    "rail_rifle": ("rampart", "plasma", {}),
}


def spec(name):
    design, damage, other = FIRST[name]
    if design in ("shotgun", "heavy"):
        return {"family": W.DATA["chassis"][design]["family"], "chassis": design, "damage": damage, "quality": "rare", "modules": other}
    return W.show_spec(design, damage, "rare", other)


if __name__ == "__main__":
    only = sys.argv[sys.argv.index("--") + 3 :]
    X.OUT, X.TMP = OUT, os.path.join(OUT, "parts")
    X.jobs = lambda _: [(f"item.{n}", spec(n), None) for n in FIRST if not only or n in only]
    sys.argv = [sys.argv[0], "--"]
    X.blender()
    path = os.path.join(X.TMP, "0.json")
    print({k: v["files"]["lod0"]["tris"] for k, v in json.load(open(path))["items"].items()})
