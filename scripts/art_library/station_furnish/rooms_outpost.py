"""The rooms of the outpost at the wild gate, station-tumbe.v1.json: used, patched and stuffed with stores.

Its modules come from three makers, so furniture of a room wears the paint of its module or, where people sit and
trade, a warm one. The working machines (reactor, pumps, air plant, console) come from the services list."""

from rooms import Room

RED, AMBER, BLUE, DARK, WHITE = "cargo:red", "cargo:amber", "cargo:blue", "cargo:dark", "cargo:white"


def pipes(r, x, y, turn, kinds, paint=AMBER):
    """Floor pipes of 1 m in a row from x, y (the outer end), along `turn` degrees: 0 or 90."""
    for i, kind in enumerate(kinds):
        a = i + 0.5
        r.put("pipe." + kind, x + (a if turn == 0 else 0), y + (a if turn == 90 else 0), turn, paint)


def quay():
    """Where the first ship lies: the fuel post beside its door, the tanks behind glass in the south."""
    r = Room("quay")
    r.pipe_returns = True
    # The view over the berth on the west side.
    r.put("seat.row.3", 2.5, 5.0, 0)
    r.put("seat.row.3", 2.5, 6.5, 180)
    r.green(5.0, 5.5, "plant.sword")
    r.wall("w", 0.5, ["vend.drink"])
    # Fuel for the ship: tanks, pump and the pipe into the wall.
    r.put("tank.2", 24.0, 6.5)
    r.put("tank.2", 26.0, 6.5, 0, RED)
    r.put("pipe.pump", 28.0, 6.3, 0, AMBER)
    pipes(r, 29.0, 6.3, 0, ["valve", "straight"])
    r.put("pipe.turn", 31.5, 6.3, 270, AMBER)
    r.put("pipe.straight", 31.5, 7.3, 90, AMBER)
    r.wall("n", 32.0, ["cabinet.power", "cabinet.power"], gap=0)
    r.put("drum.cable", 22.4, 5.6, 10, RED)
    r.put("barrel.4", 6.4, 7.1, 0, RED)
    r.put("bench.2", 26.5, 0.55, 180)
    r.put("bench.2", 29.5, 0.55, 180)
    # What a ship brings goes over the belt to the door of the trader.
    for x, load in ((6.0, (AMBER, WHITE)), (8.0, (None, BLUE))):
        belt = r.put("scan.belt.2", x, 1.5)
        for i, paint in enumerate(load):
            if paint:
                r.on(belt, f"goods.{i + 1}", "crate.store", 0, paint)
    r.put("lifter", 7.4, 3.4, 180, "safety")
    r.put("crate.stack.a", 11.0, 1.5, 0, AMBER)
    r.put("trolley", 13.0, 1.0, 0, AMBER)
    r.put("cart.tool", 21.0, 1.0, 200, RED)
    r.person("crew.a", 24.6, 4.6, 200)
    r.person("crew.b", 16.0, 4.0, 0)
    return r


def tanks():
    """The fuel of the outpost: two large tanks and two pumps, seen from the hall, the quay and through the roof."""
    r = Room("tanks", "cargo:amber")
    r.pipe_returns = True
    r.put("tank.4", 3.0, 8.5, 90, "faction")
    r.put("tank.4", 3.0, 3.5, 90, RED)
    r.put("tank.2", 9.5, 1.5, 0, BLUE)
    # One line joins both tanks and fills the small one that the ships draw from.
    r.put("pipe.turn", 5.15, 8.0, 0, AMBER)
    r.put("pipe.pump", 5.15, 6.5, 90, AMBER)
    r.put("pipe.valve", 5.15, 5.0, 90, AMBER)
    r.put("pipe.straight", 5.15, 4.0, 90, AMBER)
    r.put("pipe.tee", 5.15, 3.0, 180, AMBER)
    r.put("pipe.valve", 6.15, 3.0, 0, AMBER)
    r.put("pipe.pump", 7.65, 3.0, 0, AMBER)
    r.put("pipe.turn", 9.15, 3.0, 0, AMBER)
    r.wall("e", 5.0, ["cabinet.power", "cabinet.power"], "faction", gap=0)
    r.put("rail.guard.2", 6.5, 5.5, 0, "safety")
    r.put("barrel.4", 6.3, 1.0, 0, RED)
    r.put("drum.cable", 6.4, 11.1, 20, DARK)
    return r


def hall():
    """The common room: food, a table for everybody, two booths with the tanks behind the glass."""
    r = Room("hall", "fit:warm")
    # The kitchen looks into the room, with a bar in front of it.
    r.wall("n", 9.6, ["fridge.1", "kitchen.range.2", "kitchen.run.2"], gap=0.02)
    run = r.along(["bar.end.l", "bar.mid.2", "bar.end.r"], 10.0, 9.0, 0)
    r.on(run[0], "top.1", "good.bowl")
    r.on(run[1], "top.1", "bar.case.1")
    r.on(run[2], "top.1", "bar.taps", 180)
    for i in range(3):
        r.put("stool.bar", 10.9 + i * 1.1, 8.1, 0)
    for y in (2.5, 6.0):
        r.put("booth.seat", 13.5, y + 1.25, 0)
        r.put("booth.seat", 13.5, y - 1.25, 180)
        t = r.put("table.cafe", 13.5, y)
        r.on(t, "top.1", "good.bowl")
        r.on(t, "top.2", "good.cup")
    t = r.put("table.long", 8.0, 4.5, 0)
    r.on(t, "top.1", "good.bottle")
    r.on(t, "top.2", "good.bowl")
    r.on(t, "top.3", "good.cup")
    for s in (-1, 1):
        for x in (-1.0, 0.0, 1.0):
            r.put("chair.cafe", 8.0 + x, 4.5 + s * 0.85, 0 if s > 0 else 180)
    r.put("rug.6", 8.0, 4.5, 0, "fit:warm")
    r.wall("n", 0.5, ["rack.news"])
    r.green(4.5, 1.0, "plant.sword")
    r.hedge(6.5, 1.0, 180)
    r.person("sit.a", 8.0, 5.35, 0)
    r.person("crew.c", 3.4, 7.2, 90)
    return r


def store():
    """The trader: a counter open to the common room, everything else to the ceiling."""
    r = Room("store", "fit:workshop")
    run = r.along(["till.end.l", "till.mid.2", "till.mid.1", "till.end.r"], 9.0, 4.5, 90)
    r.on(run[0], "top.1", "top.trays")
    r.on(run[1], "top.1", "top.terminal")
    r.on(run[3], "top.1", "top.lamp")
    # Everything for sale looks to the counter or to the south, where the player sees it.
    for i, s in enumerate(r.wall("w", 1.0, ["shelf"] * 4, gap=0)):
        r.fill(s, ("boxes", "food", "mixed", "drink")[i])
    for i, s in enumerate(r.wall("n", 4.5, ["shelf"] * 2, gap=0)):
        r.fill(s, ("boxes", "mixed")[i])
    for y in (3.5, 6.5):
        for x in (3.5, 5.5):
            r.put("shelf.gondola", x, y)
    r.wall("s", 1.0, ["crate.l"], AMBER)
    r.put("crate.m", 3.7, 0.7, 4, BLUE)
    r.put("crate.s", 3.7, 0.7, 24, RED, 0.8)
    r.put("barrel", 4.8, 0.6, 0, BLUE)
    r.put("crate.stack.c", 7.5, 1.0, 0, AMBER)
    r.person("crew.c", 7.6, 7.0, 90)
    return r


def workshop():
    """Repairs: benches, spare plates and the counter for heavy goods, on the way to the hangar."""
    r = Room("workshop", "fit:workshop")
    run = r.along(["till.end.l", "till.mid.2", "till.end.r"], 1.0, 6.5, 0)
    r.on(run[1], "top.1", "top.terminal")
    r.on(run[2], "top.1", "top.trays")
    spares = r.wall("n", 0.5, ["cage.2", "shelf", 3.5, "shelf"], gap=0)
    r.fill(spares[1], "coils", "pumps", "boxes")
    r.fill(spares[2], "boxes", "tubes", None)
    r.wall("e", 0.5, ["bench.work.3", "rack.paint"], gap=0)
    # Clear the projecting bench vise while keeping the existing collision grid.
    r.wall("s", 11.0, ["locker.row.2"])[0]["draw_offset"] = (-0.2, 0)
    # Heavy goods are handed in beside the counter: a belt under the arm.
    belt = r.put("scan.belt.2", 6.0, 6.5)
    r.on(belt, "goods.1", "crate.store", 0, AMBER)
    r.put("arm.loader", 6.0, 8.0, 180, AMBER)
    r.put("crate.l", 4.0, 0.7, 0, RED)
    r.put("drum.cable", 2.2, 0.65, 0, AMBER)
    r.put("cart.tool", 5.2, 9.3, 0, RED)
    r.put("barrel.4", 13.1, 6.6, 0, RED)
    r.wall("s", 7.0, ["bench.work.3"], gap=0)
    r.wall("s", 5.0, ["cage.2"], AMBER)
    r.person("crew.b", 3.0, 7.6, 0)
    return r


def bunks():
    """Four pods for whoever stays the night, and the only window with a view. No two are of the same make: they
    came with four ships."""
    r = Room("bunks", "fit:warm")
    for y, paint in ((1.5, RED), (4.0, BLUE), (6.5, AMBER)):
        r.west("bunk.pod.2", y, 2.4, paint)
    r.east("bunk.pod.2", 6.5, 2.4, DARK)
    r.wall("e", 0.5, [("locker.row.2", BLUE)])
    r.put("rug.4", 5.0, 3.0, 0)
    r.put("bench.2", 5.0, 1.0, 180, RED)
    t = r.put("table.low", 5.0, 2.5)
    r.on(t, "top.1", "good.cup")
    # What people hang up and leave behind while they sleep.
    r.wall("n", 2.6, ["hooks.2"])
    r.put("rack.shoes.2", 3.5, 0.5, 180)
    r.put("bag.case", 6.8, 1.0, 20, BLUE)
    r.put("bag.case", 3.4, 5.4, 70, RED)
    r.green(6.5, 7.0, "plant.sword")
    r.person("crew.c", 5.6, 4.8, 180)
    return r


def wash():
    """Showers, basins and the machines that wash what a week in a suit leaves."""
    r = Room("wash", "fit:clean")
    r.wall("e", 0.5, [("shower.1", BLUE), ("shower.1", BLUE), 0.5, ("toilet.stall.1", RED), ("toilet.stall.1", RED)], gap=0)
    r.wall("n", 1.0, [("wash.2", BLUE)])
    r.wall("n", 3.5, ["hooks.2"])
    r.wall("s", 1.0, [("laundry.2", AMBER)])
    r.wall("w", 0.5, ["shelf.linen.2"])
    r.put("bench.2", 0.55, 6.5, 90, BLUE)
    r.put("cart.linen", 3.6, 1.2, 90, AMBER)
    return r


def pier():
    """The second berth. What the ships bring stands here until somebody carries it in. Glass shows the reactor."""
    r = Room("pier")
    for i, rack in enumerate(r.wall("s", 14.5, ["rack.pallet.3", "rack.pallet.3"], gap=0.5)):
        # Every place that is empty waits for the next hauler.
        for k in ((1, 2, 5), (1, 3, 4, 8))[i]:
            r.on(rack, f"crate.{k}", "crate.store", 0, (AMBER, WHITE, RED, DARK)[(i + k) % 4])
    r.wall("n", 1.5, ["cage.2", "cage.2"], gap=0)
    r.put("crate.stack.b", 7.5, 6.5, 0, RED)
    r.put("crate.m", 9.4, 7.0, 6, WHITE)
    r.put("lifter", 20.5, 6.6, 0, "safety")
    r.put("trolley", 5.0, 1.2, 0, AMBER)
    r.put("barrel.4", 8.6, 1.1, 0, BLUE)
    r.put("bench.2", 25.45, 4.0, 270)
    r.green(24.5, 6.5, "plant.big")
    r.person("crew.b", 11.0, 4.0, 90)
    return r


def plant():
    """One reactor and all that keeps it alive, in one room."""
    r = Room("plant")
    r.pipe_returns = True
    r.put("board.main", 10.25, 13.33)
    r.wall("s", 4.0, ["cabinet.power", "cabinet.power"], gap=0)
    pipes(r, 10.95, 7.0, 0, ["valve", "straight"])
    for x in (8.0, 10.0):
        pipes(r, x, 3.0, 90, ["straight", "straight"], BLUE)
    r.wall("e", 9.0, ["tank.2", "locker.row.2"], gap=0)
    r.wall("w", 9.5, ["bench.work.3"])
    r.put("cart.tool", 1.3, 8.3, 120, RED)
    r.put("rail.guard.2", 7.5, 9.5, 0, "safety")
    r.put("rail.guard.2", 9.5, 9.5, 0, "safety")
    r.put("drum.cable", 13.0, 1.0, 14, AMBER)
    r.put("barrel.4", 1.2, 4.2, 0, RED)
    r.person("crew.b", 4.6, 11.0, 180)
    return r


def hangar_lobby():
    """Over the landing bay: seats at the glass, and the lift down to the ships."""
    r = Room("hangar-lobby")
    r.put("seat.row.3", 1.5, 6.0, 270)
    r.put("rug.4", 4.5, 6.0, 90, RED)
    # Beside the glass, with its front to who comes in.
    r.wall("w", 10.5, ["vend.drink"])
    r.wall("s", 2.0, ["locker.row.2"], gap=0)
    r.put("crate.stack.a", 12.8, 1.2, 0, RED)
    r.put("crate.stack.c", 7.0, 0.75, 0, AMBER)
    r.put("barrel.4", 1.0, 1.0, 0, RED)
    r.put("trolley", 3.5, 11.0, 0, AMBER)
    r.put("drum.cable", 5.5, 11.1, 12, DARK)
    # Luggage waits for the lift, and a green corner for people who wait longer.
    r.put("rack.luggage.2", 5.0, 1.0, 180)
    r.green(1.5, 3.5, "plant.sword")
    r.green(1.5, 8.5, "plant.big")
    r.person("crew.b", 3.2, 6.0, 90)
    return r


def hangar_way():
    """Below: from the lift to the lock of the hangars."""
    r = Room("hangar-way")
    # Tall things keep off the south wall: from there they hide the words on the floor.
    r.wall("e", 1.0, ["cabinet.power", "cabinet.power"], gap=0)
    r.wall("e", 8.5, ["locker.row.2"], gap=0)
    r.wall("n", 0.5, ["cage.2"], AMBER)
    r.put("barrel.4", 1.2, 1.2, 0, AMBER)
    r.put("trolley", 3.4, 0.8, 0, AMBER)
    r.put("tank.2", 4.0, 10.5, 0, RED)
    return r


def own_hangar():
    """The repair hangar. The plate with the ship lies in the middle, so everything stands along the walls."""
    r = Room("own-hangar-P1")
    r.pipe_returns = True
    # The workshop side, beside the lock.
    r.wall("e", 2.5, ["bench.work.3", "rack.paint", "bench.work.3"], gap=0)
    r.wall("e", 11.0, ["locker.row.2", "locker.row.2"], gap=0)
    r.put("arm.loader", 51.5, 17.0, 90, AMBER)
    r.put("cart.tool", 50.5, 5.0, 100, RED)
    r.put("arm.loader", 51.5, 26.0, 90, RED)
    row = r.wall("e", 29.0, ["bench.work.3", "shelf.wide", "shelf.wide"], gap=0)
    r.fill(row[1], "coils", "pumps", "boxes")
    r.fill(row[2], "boxes", "tubes", "fuses")
    r.put("cart.tool", 50.5, 31.5, 70, AMBER)
    r.put("crate.stack.a", 52.0, 39.5, 0, RED)
    r.put("crate.stack.b", 49.5, 40.0, 0, AMBER)
    r.put("barrel.4", 52.5, 36.5, 0, RED)
    # Spare plates, tanks and pipes along the two long walls.
    r.wall("s", 45.0, ["rack.paint", "cage.2"], gap=0)
    r.wall("s", 36.0, ["bench.work.3", "bench.work.3"], gap=0)
    r.wall("s", 28.0, ["cage.2", "cage.2"], AMBER, gap=0)
    r.put("tank.2", 20.0, 1.5, 0, RED)
    r.put("tank.2", 22.0, 1.5, 0, AMBER)
    r.put("pipe.pump", 24.0, 1.7, 0, AMBER)
    r.put("pipe.turn", 25.5, 1.7, 0, AMBER)
    r.put("pipe.straight", 25.5, 0.7, 90, AMBER)
    r.put("drum.cable", 17.0, 1.0, 14, RED)
    r.put("barrel.4", 14.0, 1.2, 0, BLUE)
    r.put("crate.stack.c", 9.0, 0.9, 0, RED)
    for i, x in enumerate((41.5, 38.0)):
        rack = r.put("rack.pallet.3", x, 41.0, 0, AMBER)
        for k in ((1, 2, 5, 7, 8), (1, 3, 4, 6, 9))[i]:
            r.on(rack, f"crate.{k}", "crate.store", 0, (RED, WHITE, BLUE, DARK)[(i + k) % 4])
    r.put("crate.stack.c", 32.0, 41.1, 0, RED)
    r.put("drum.cable", 29.0, 41.0, 8, AMBER)
    r.wall("n", 20.0, ["cabinet.power", "cabinet.power", "cabinet.power"], gap=0)
    r.put("crate.stack.c", 12.0, 41.1, 0, AMBER)
    r.put("barrel.4", 8.0, 40.8, 0, RED)
    r.put("lifter", 45.5, 39.9, 0, "safety")
    r.person("crew.a", 50.8, 14.0, 90)
    return r


SCENES = dict(quay=quay, tanks=tanks, hall=hall, store=store, workshop=workshop, bunks=bunks, wash=wash, pier=pier, plant=plant, hangar_lobby=hangar_lobby, hangar_way=hangar_way, own_hangar=own_hangar)
