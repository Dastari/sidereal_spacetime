"""The landing pad that a player builds at the bow of their own station (packages/content/src/home-pad.ts).

Same family as the pads of Keystone (rooms_hangar.py), but a home: a third of the things, all of them of use to
one crew. A workshop fills the corner beside the way out, a table and a cool box stand on its other side, and two
empty boards wait for signs of the owner. Everything stands along the walls: a ship comes down in the middle, and the
way from its ladder through the lock to the lift stays free."""

from rooms import Room

RED, AMBER, BLUE, DARK, WHITE = "cargo:red", "cargo:amber", "cargo:blue", "cargo:dark", "cargo:white"


def hangar():
    """42 x 36 for ships of size XS and S. The lock is in the east wall at y 19, the ladder comes down beside the ship."""
    r = Room("own-hangar-P1")
    # North-east, right beside the lock: the workshop, round the corner.
    r.wall("e", 23.0, ["bench.work.3", "bench.work.3"], gap=0)
    r.fill(r.wall("e", 29.0, ["shelf"], gap=0)[0], "coils", "pumps", "boxes")
    r.fill(r.wall("n", 34.0, ["shelf"], gap=0)[0], "boxes", "tubes", "fuses")
    r.wall("n", 36.0, ["bench.work.3"], gap=0)
    r.wall("n", 32.0, ["rack.paint"], gap=0)
    r.put("cart.tool", 38.6, 30.4, 65, RED)
    r.put("arm.loader", 40.5, 33.5, 0, AMBER)
    # South-east: a place to sit and wait for the paint to dry.
    r.wall("e", 4.0, ["fridge.1"], gap=0)
    r.cafe(40.0, 7.5, 0, 2)
    r.green(41.0, 10.5, "plant.big")
    r.wall("e", 12.0, ["hooks.2", "locker.row.2"], gap=0)
    # North: two boards for own signs beside the number of the pad, stores at the far end.
    r.wall("n", 13.0, ["board.own.3"], gap=0)
    r.wall("n", 26.0, ["board.own.3"], gap=0)
    rack = r.put("rack.pallet.3", 2.5, 35.0, 0, AMBER)
    for k, paint in ((1, AMBER), (2, BLUE), (5, RED)):
        r.on(rack, f"crate.{k}", "crate.store", 0, paint)
    r.put("barrel.4", 5.2, 34.8, 0, BLUE)
    # South, near the camera: low, and most of it free.
    r.put("crate.stack.c", 3.0, 0.9, 0, RED)
    r.put("drum.cable", 6.0, 0.8, 10, AMBER)
    r.put("trolley", 31.0, 1.0, 0, AMBER)
    r.put("crate.m", 31.0, 1.0, 5, BLUE, 0.315)
    # West: power for the plate.
    r.wall("w", 2.0, ["cabinet.power", "cabinet.power"], gap=0)
    return r


def bay():
    """The three metres round the hatch. The mouth is in the west."""
    r = Room("pad-bay-P1")
    r.wall("n", 5.0, ["cabinet.power"], gap=0)
    r.put("crate.stack.c", 29.0, 33.1, 0, BLUE)
    r.put("drum.cable", 8.0, 0.8, 10, AMBER)
    r.put("barrel.4", 27.0, 1.2, 0, RED)
    r.wall("e", 27.0, ["locker.row.2"], gap=0)
    return r


def way():
    """8 x 8 below: out of the lock, into the lift."""
    r = Room("hangar-way")
    r.wall("n", 4.0, ["locker.row.2"], gap=0)
    return r


def lobby():
    """10 x 8 above: a window onto the bay with seats before it, the door of the workshop beside the lift."""
    r = Room("hangar-lobby")
    r.put("bench.2", 1.0, 2.5, 90)
    r.put("rug.3", 2.5, 2.5, 90, "faction")
    r.green(1.0, 7.0, "plant.sword")
    r.wall("n", 1.5, ["board.own.3"], gap=0)
    r.put("bag.case", 0.6, 4.4, 100, RED)
    return r


SCENES = dict(home_hangar=hangar, home_bay=bay, home_way=way, home_lobby=lobby)
