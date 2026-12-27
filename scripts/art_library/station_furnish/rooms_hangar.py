"""The landing pads of Keystone and everything below them: the hangar that a ship has for itself, the way there, the
lobby above. Same rules as rooms.py. A ship comes down in the middle of a hangar, so everything stands along the
walls; the metre round the plate is lit glass and gratings (station-kit/hangar-floor.ts) and stays free."""

from rooms import Room

RED, AMBER, BLUE, DARK, WHITE = "cargo:red", "cargo:amber", "cargo:blue", "cargo:dark", "cargo:white"
LOAD = AMBER, WHITE, RED, DARK, BLUE


def racks(r, places, turn=0, first=0):
    """Spare parts on pallet racks; a few places wait for the next delivery."""
    for i, (x, y) in enumerate(places):
        rack = r.put("rack.pallet.3", x, y, turn, AMBER)
        for k in ((1, 2, 4, 5, 7), (1, 3, 5, 6, 8), (2, 3, 4, 6, 9))[(i + first) % 3]:
            r.on(rack, f"crate.{k}", "crate.store", 0, LOAD[(i + k + first) % 5])


def pipes(r, x, y, kinds, paint, turn=0):
    """Pipes of 1 m in a row. A kind may bring a turn of its own: ("turn", 0) bends to the west and south."""
    for i, kind in enumerate(kinds):
        kind, own = kind if isinstance(kind, tuple) else (kind, turn)
        r.put("pipe." + kind, x + (i + 0.5 if turn == 0 else 0), y + (i + 0.5 if turn else 0), own, paint)


def stores(r, row, fills=(("coils", "pumps", "boxes"), ("boxes", "tubes", "fuses"), ("fuses", "boxes", "coils"))):
    for i, s in enumerate(p for p in row if p["piece"] == "shelf"):
        r.fill(s, *fills[i % 3])


def fuel(r, x, y):
    """The tanks that fill a ship: fuel, water and coolant, with their pump and pipe to the plate."""
    r.put("tank.2", x, y, 0, RED)
    r.put("tank.2", x + 2.5, y, 0, AMBER)
    r.put("tank.2", x + 5.0, y, 0, BLUE)
    r.put("pipe.pump", x + 7.0, y + 0.3, 0, AMBER)
    pipes(r, x + 8.0, y + 0.3, ("straight", "valve", "straight", ("turn", 270)), AMBER)
    r.put("pipe.straight", x + 11.5, y + 1.3, 90, AMBER)


def hangar_1():
    """54 x 42 for ships up to size M. The lock is in the north wall at x 46."""
    r = Room("own-hangar-P1")
    # North: the store, then the workshop beside the lock.
    racks(r, ((2.5, 41.0), (6.0, 41.0), (9.5, 41.0)))
    r.wall("n", 11.0, ["cage.2", "cage.2"], AMBER, gap=0)
    r.put("crate.stack.a", 16.5, 40.5, 0, BLUE)
    row = r.wall("n", 27.5, ["shelf", "bench.work.3", "rack.paint", "bench.work.3", "shelf"], gap=0)
    stores(r, row)
    r.put("cart.tool", 31.5, 39.6, 20, RED)
    r.put("arm.loader", 41.0, 40.5, 0, AMBER)
    r.put("drum.cable", 25.8, 41.2, 8, RED)
    # East, the five metres beside the bow: hull plates, a lifter, power.
    r.wall("e", 1.0, ["cabinet.power"] * 4, gap=0)
    r.put("arm.loader", 52.5, 8.0, 90, RED)
    r.put("frame.wall.3", 52.5, 13.0, 90)
    r.put("frame.wall.3", 52.5, 17.0, 90)
    r.put("crate.stack.b", 52.5, 24.0, 90, AMBER)
    r.put("barrel.4", 52.6, 26.5, 0, RED)
    r.put("lifter", 52.4, 29.0, 90, "safety")
    r.wall("e", 31.5, ["locker.row.2", "locker.row.2"], gap=0)
    r.put("bench.2", 53.45, 37.0, 270)
    # South, near the camera: low things.
    r.put("crate.stack.c", 3.0, 0.9, 0, RED)
    r.put("barrel.4", 5.5, 1.2, 0, BLUE)
    r.put("crate.l", 8.5, 0.8, 0, WHITE)
    r.put("crate.l", 10.5, 0.8, 0, DARK)
    r.put("crate.l", 9.5, 0.8, 0, AMBER, 0.96)
    r.wall("s", 13.0, ["bench.work.3", "bench.work.3"], gap=0)
    r.put("cart.tool", 20.0, 1.0, 190, RED)
    r.put("drum.cable", 22.0, 0.8, 12, AMBER)
    r.put("pipe.turn", 23.5, 0.7, 90, BLUE)
    r.put("pipe.pump", 25.0, 0.7, 0, BLUE)
    pipes(r, 26.0, 0.7, ("straight", "valve", "straight", "straight", ("turn", 0)), BLUE)
    r.put("trolley", 32.5, 1.0, 0, AMBER)
    r.put("crate.m", 32.5, 1.0, 6, RED, 0.315)
    r.put("barrel.4", 36.0, 1.2, 0, AMBER)
    r.put("crate.stack.c", 39.0, 0.9, 0, BLUE)
    for x in (44.0, 46.0):
        r.put("bench.2", x, 0.55, 180)
    # West: two metres between the wall and the ring.
    r.wall("w", 2.0, ["cabinet.power"] * 3, gap=0)
    r.wall("w", 9.0, ["locker.row.2", "locker.row.2", "locker.row.2"], gap=0)
    stores(r, r.wall("w", 27.0, ["shelf", "shelf", "shelf", "shelf"], gap=0))
    r.wall("w", 36.0, ["rack.paint"], gap=0)
    r.person("crew.a", 33.0, 39.6, 0)
    return r


def hangar_2():
    """74 x 48 for ships up to size L. The lock is in the east wall at y 34."""
    r = Room("own-hangar-P2")
    # North: fuel first, then the store and the workshop.
    fuel(r, 2.0, 46.0)
    racks(r, [(16.5 + 3.5 * i, 47.0) for i in range(4)])
    r.wall("n", 29.0, ["cage.2", "cage.2"], AMBER, gap=0)
    row = r.wall("n", 42.0, ["shelf", "bench.work.3", "bench.work.3", "rack.paint", "rack.paint", "bench.work.3", "shelf"], gap=0)
    stores(r, row)
    r.put("cart.tool", 46.0, 45.6, 200, RED)
    r.put("cart.tool", 52.6, 45.7, 30, AMBER)
    r.put("arm.loader", 63.0, 46.5, 0, AMBER)
    r.put("crate.stack.a", 67.0, 46.4, 0, BLUE)
    r.put("crate.stack.b", 70.0, 46.4, 0, RED)
    # East, the five metres beside the bow.
    r.wall("e", 1.0, ["cabinet.power"] * 6, gap=0)
    r.put("arm.loader", 72.5, 10.0, 90, RED)
    for y in (15.0, 19.0, 23.0):
        r.put("frame.wall.3", 72.5, y, 90)
    r.put("lifter", 72.4, 27.0, 90, "safety")
    r.wall("e", 39.0, ["locker.row.2", "locker.row.2"], gap=0)
    # South, near the camera: low things.
    r.put("crate.stack.c", 3.0, 0.9, 0, AMBER)
    r.put("barrel.4", 5.5, 1.2, 0, RED)
    r.put("barrel.4", 7.0, 1.2, 0, BLUE)
    r.wall("s", 9.0, ["bench.work.3", "bench.work.3"], gap=0)
    r.put("cart.tool", 16.0, 1.0, 170, RED)
    r.put("drum.cable", 18.0, 0.8, 10, RED)
    r.put("drum.cable", 19.4, 0.8, -6, AMBER)
    r.put("crate.stack.c", 23.0, 0.9, 0, WHITE)
    r.put("pipe.turn", 26.5, 0.7, 90, AMBER)
    r.put("pipe.pump", 28.0, 0.7, 0, AMBER)
    pipes(r, 29.0, 0.7, ("straight", "valve", "straight", "tee", "straight", "straight", ("turn", 0)), AMBER)
    r.put("barrel.4", 37.0, 1.2, 0, AMBER)
    r.put("crate.l", 40.0, 0.8, 0, RED)
    r.put("crate.l", 42.0, 0.8, 0, BLUE)
    r.put("crate.l", 41.0, 0.8, 0, WHITE, 0.96)
    r.put("trolley", 46.0, 1.0, 0, AMBER)
    r.put("crate.m", 46.0, 1.0, 4, DARK, 0.315)
    r.wall("s", 50.0, ["bench.work.3", "bench.work.3"], gap=0)
    r.put("crate.stack.c", 60.0, 0.9, 0, BLUE)
    for x in (64.0, 66.0):
        r.put("bench.2", x, 0.55, 180)
    # West: two metres between the wall and the ring.
    r.wall("w", 2.0, ["cabinet.power"] * 4, gap=0)
    r.wall("w", 9.0, ["locker.row.2"] * 4, gap=0)
    stores(r, r.wall("w", 30.0, ["shelf"] * 5, gap=0))
    r.wall("w", 41.0, ["rack.paint"], gap=0)
    r.person("crew.b", 49.0, 45.6, 0)
    return r


def _edge(room, long, wide):
    """The three metres round the hatch, for the people who bring the ships in. The mouth is in the west."""
    r = Room(room)
    r.wall("n", 6.0, ["cabinet.power", "cabinet.power", "locker.row.2"], gap=0)
    r.put("barrel.4", 11.5, wide - 1.2, 0, AMBER)
    r.put("lifter", long / 2 - 9.0, wide - 1.0, 0, "safety")
    r.put("crate.stack.c", long / 2 + 9.0, wide - 0.9, 0, BLUE)
    r.wall("n", long - 12.0, ["bench.work.3", "rack.paint"], gap=0)
    r.put("crate.stack.c", 7.0, 0.9, 0, RED)
    r.put("drum.cable", 10.0, 0.8, 10, AMBER)
    r.put("trolley", long / 2 - 8.0, 1.0, 0, AMBER)
    r.put("barrel.4", long / 2 + 8.0, 1.2, 0, RED)
    r.wall("s", long - 14.0, ["bench.work.3", "bench.work.3"], gap=0)
    r.wall("e", 3.0, ["cabinet.power"] * 3, gap=0)
    r.wall("e", wide - 11.0, ["locker.row.2", "locker.row.2"], gap=0)
    return r


def bay_1():
    return _edge("pad-bay-P1", 52, 40)


def bay_2():
    return _edge("pad-bay-P2", 72, 46)


def way():
    """From the lifts to both hangars: porters, lockers for hire, and somewhere to wait for a ship."""
    r = Room("hangar-way")
    r.wall("n", 1.0, ["vend.drink", "vend.snack"], gap=0)
    r.wall("n", 3.5, ["bin.sort"])
    r.wall("n", 10.0, ["locker.row.2", "locker.row.2", "locker.row.2"], gap=0)
    for x in (25.0, 27.0):
        r.put("bench.2", x, 7.45)
    r.hedge(29.5, 7.0)
    r.wall("n", 33.0, ["rack.news"], gap=0)
    r.wall("n", 36.0, ["cabinet.power", "cabinet.power"], gap=0)
    r.put("crate.stack.c", 12.5, 0.9, 0, RED)
    r.put("trolley", 15.5, 1.0, 0, AMBER)
    r.put("crate.m", 15.5, 1.0, 5, BLUE, 0.315)
    r.person("crew.c", 25.0, 5.6, 200)
    r.person("crew.b", 13.8, 2.6, 20)
    return r


def way_2():
    """70 m to the far pad, 8 m wide. What the hangars need runs along the walls, with something to see every few steps. The
    lock of the far hangar is in the west wall at y 12."""
    r = Room("hangar-way-2")
    # The lines to the far hangar run along the west wall.
    for y, paint in ((17.0, BLUE), (34.0, AMBER), (51.0, BLUE)):
        r.put("pipe.turn", 0.7, y - 1.5, 270, paint)
        r.put("pipe.pump", 0.7, y, 90, paint)
        pipes(r, 0.7, y + 1.0, ("straight", "valve", "straight", "straight", ("tee", 270), "straight", ("turn", 0)), paint, 90)
    r.wall("w", 2.0, ["cabinet.power"] * 4, gap=0)
    r.wall("w", 27.0, ["locker.row.2", "locker.row.2"], gap=0)
    r.put("crate.stack.c", 0.9, 44.5, 90, RED)
    r.put("barrel.4", 1.2, 47.0, 0, AMBER)
    r.wall("w", 60.0, ["cabinet.power", "cabinet.power"], gap=0)
    r.wall("e", 2.0, ["cage.2", "cage.2"], AMBER, gap=0)
    racks(r, ((7.0, 19.5), (7.0, 23.0)), 270)
    r.put("bench.2", 7.45, 29.0, 270)
    r.put("planter.box.1", 7.0, 31.0)
    r.on(r.rows[-1], "plant.1", "plant.sword")
    r.wall("e", 38.0, ["bench.work.3"], gap=0)
    r.put("cart.tool", 6.9, 42.0, 80, RED)
    racks(r, ((7.0, 48.5), (7.0, 52.0)), 270, 1)
    r.put("bench.2", 7.45, 58.0, 270)
    r.put("planter.box.1", 7.0, 60.0)
    r.on(r.rows[-1], "plant.1", "plant.big")
    r.person("crew.a", 5.4, 39.4, 270)
    r.person("crew.b", 3.6, 26.0, 90)
    return r


def lobby():
    """12 x 10 above the hangars: seats, drinks and the board, before the lifts go down."""
    r = Room("hangar-lobby")
    r.put("bench.2", 0.55, 8.0, 90)
    r.wall("n", 1.5, ["rack.news"], gap=0)
    r.wall("n", 9.5, ["vend.drink", "vend.snack"], gap=0)
    # Bags go on the rack before the lift comes.
    r.put("rack.luggage.2", 11.49, 7.0, 270)
    r.put("bag.case", 0.6, 6.6, 100, RED)
    r.put("rug.3", 2.5, 8.0, 90, RED)
    r.put("bench.2", 4.5, 9.49)
    r.person("crew.c", 3.0, 7.4, 90)
    return r


def lifts():
    """Below the lobby: the lifts stand in the middle, and the way out takes the whole width: only the walls are free."""
    r = Room("hangar-lifts")
    r.wall("w", 5.9, ["screen.wall.1"], gap=0)
    r.wall("e", 5.9, ["screen.wall.1"], gap=0)
    return r


SCENES = dict(hangar_1=hangar_1, hangar_2=hangar_2, bay_1=bay_1, bay_2=bay_2, hangar_way=way, hangar_way_2=way_2, hangar_lobby=lobby, hangar_lifts=lifts)
