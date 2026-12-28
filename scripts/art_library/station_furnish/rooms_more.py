"""The other dressed rooms of Keystone, deck by deck. Same rules as rooms.py."""

from rooms import BACK, MEALS, LONG, SIZE, SMALL, Room, pipe_loop

BOX = "boxes", "boxes", "boxes"
STACK = "crate.stack.a", "crate.stack.b"


def lot(r, x, y, k, turn=0):
    """Goods on their painted place in a hall: number k says which, no two alike side by side."""
    r.put("mark.bay.3", x, y, turn)
    a, b, c = (("cargo:amber", "cargo:blue", "cargo:dark"), ("cargo:white", "cargo:red", "cargo:amber"), ("cargo:blue", "cargo:white", "cargo:red"))[k % 3]
    if k % 4 == 0:
        for dx, paint in ((-0.62, a), (0.62, b)):
            r.put("crate.l", x + dx, y + 0.25, 90, paint)
        r.put("crate.m", x - 0.62, y + 0.45, 8, c, 0.95)
    elif k % 4 == 1:
        r.put("pallet", x - 0.62, y + 0.3, 0, "cargo:amber")
        r.put("crate.m", x - 0.62, y + 0.3, 5, a, 0.16)
        r.put("barrel.4", x + 0.68, y + 0.3)
    elif k % 4 == 2:
        r.put("cage.2", x, y + 0.4)
        r.put("crate.m", x - 0.5, y - 0.75, 12, b)
    else:
        for dx, dy, paint in ((-0.55, 0.5, a), (0.55, 0.5, b), (-0.5, -0.62, c)):
            r.put("crate.m", x + dx, y + dy, 6 * dx, paint)
        r.put("crate.m", x - 0.5, y + 0.45, -10, b, 0.85)


# ---- deck 2: the public ways --------------------------------------------------------------------------
def wharf():
    r = Room("wharf", window=(56, 0, 84, 10))
    for x in (13, 41, 62, 78, 98, 116, 130):
        r.wall("n", x - 2.1, ["bench.2", "bench.2"])
        r.green(x - 2.9, 9.1, "plant.big")
        r.green(x + 2.9, 9.1, "plant.fern")
    for x in (20.5, 36.0, 80.6, 99.0, 112.0, 128.0, 151.0):
        r.wall("s", x - 1.05, [("vend.drink", "rack.news")[int(x) % 2], ("vend.snack", "bin.sort")[int(x) % 2]])
    for x in (15.0, 62.3, 76.2, 106.0, 118.0):
        r.put("bench.2", x, 1.0, 180)
        r.hedge(x + 2.2, 0.9)
    # Seats by the kiosks (#923).
    r.put("bench.2", 142.2, 6.4, 90)
    r.green(142.2, 8.2, "plant.fern")
    r.wall("n", 148.6, ["bench.2", "bench.2"])
    r.put("trolley", 63.2, 4.3, 15)
    r.put("crate.m", 63.0, 4.25, 15, "cargo:amber", 0.315)
    r.person("crew.a", 70.4, 4.6, 40)
    r.person("crew.c", 72.4, 5.2, 250)
    r.person("sit.a", 61.4, 9.3, 0)
    r.person("crew.b", 78.6, 3.0, 160)
    return r


def lounge():
    r = Room("lounge")
    r.put("rug.6", 17.2, 13.4)
    for y in (3.0, 7.4):
        r.seats(9.0, y, 0, 3)
        r.seats(18.4, y + 0.98, 180, 3)
    r.hedge(20.2, 4.0, 90)
    r.hedge(20.2, 7.8, 90, ("plant.flowers", "plant.big", "plant.flowers"))
    r.tree(12.0, 13.4)
    for x in (16.0, 18.2):
        r.cafe(x, 13.4)
    r.wall("s", 1.4, ["vend.drink", "vend.snack", 0.3, "bin.sort", 0.5, "locker.row.2"])
    r.wall("w", 15.6, ["rack.news", 0.2, "bench.2"])
    r.wall("e", 1.0, ["bench.2", "bench.2"])
    r.green(1.0, 6.0)
    r.green(1.0, 4.0, "plant.sword")
    r.put("kiosk.info", 8.4, 14.6, 20)
    # The baggage side: what the ships brought comes on the belt and waits on the racks.
    r.wall("s", 9.4, ["rack.luggage.2", "rack.luggage.2", "rack.luggage.2"])
    for x, bags in ((3.5, ("cargo:red", None)), (5.5, ("cargo:blue", "cargo:amber"))):
        belt = r.put("scan.belt.2", x, 3.5)
        for i, paint in enumerate(bags):
            if paint:
                r.on(belt, f"goods.{i + 1}", "bag.case", 90, paint)
    for x, y, turn, paint in ((10.4, 5.0, 15, "cargo:amber"), (16.2, 5.3, 200, "cargo:blue"), (8.3, 7.6, 10, "cargo:red")):
        r.put("bag.case", x, y, turn, paint)
    r.person("sit.a", 12.0, 2.9, 0)
    r.person("sit.c", 15.0, 7.3, 0)
    r.person("crew.b", 9.4, 10.4, 230)
    return r


def liner():
    """The gate hall of the big liners."""
    r = Room("liner")
    for y in (3.4, 6.8):
        r.seats(12.0, y, 0, 3)
        r.seats(21.4, y + 0.98, 180, 3)
        n = 3 if y < 5 else 2  # the name of berth L2 lies behind the shorter row
        x = 23.6 if y < 5 else 22.9
        r.seats(x, y, 0, n)
        r.seats(x + 3 * n + 0.4, y + 0.98, 180, n)
    run = r.along(["hero.end.l", "hero.mid.2", "hero.mid.2", "hero.end.r"], 24.0, 14.6)
    for i in (1, 2):
        r.on(run[i], "top.1", "top.monitor", 180)
        r.put("chair.desk", 24 + 2 * i, 15.7, 0)
    r.on(run[0], "top.1", "top.trays")
    for x in (23.4, 25.6, 27.8, 30.0, 32.2):
        r.put("post.queue", x, 12.2)
    for x in (24.5, 26.7, 28.9, 31.1):
        r.put("belt.queue.2", x, 12.2)
    # Tables for those who come too early, beside the way of the visitors.
    for x in (4.0, 8.0):
        r.put("rug.3", x, 5.6)
        r.cafe(x, 5.6)
    r.tree(9.4, 13.4)
    r.tree(14.0, 15.8)
    r.wall("n", 22.0, ["slats.2", "chart.orbit", "slats.2", 0.6, "locker.row.2", "locker.row.2"])
    r.wall("s", 2.0, ["vend.drink", "vend.snack", 0.3, "bin.sort", 0.5, "rack.news", 1.0, "bench.2", "bench.2", 0.6, "locker.row.2", "locker.row.2"])
    r.wall("n", 1.0, ["bench.2", "bench.2", 0.3, "vend.drink"])
    r.hedge(22.5, 5.1, 90)
    r.person("crew.c", 26.2, 15.8, 0)
    r.person("crew.a", 26.6, 13.4, 180)
    r.person("sit.b", 14.7, 3.3, 0)
    r.person("sit.a", 25.3, 6.7, 0)
    return r


def eva():
    """Suit room beside the outer lock: suits along one wall, lockers in islands with their doors to the camera, and
    benches to dress on. Against the wall behind the camera stands nothing tall."""
    r = Room("eva")
    r.wall("w", 2.0, [("suit.stand.1", ("cargo:red", "cargo:amber", "cargo:blue")[i % 3]) for i in range(8)], gap=0.4)
    r.wall("n", 0.8, ["locker.row.2", "locker.row.2", "locker.row.2", 0.4])
    # The rest of this wall is free for the name of the room; boots stand under it.
    r.wall("n", 13.0, ["locker.row.2", "locker.row.2", 0.5, "rack.shoes.2", "rack.shoes.2"])
    for y in (5.0, 9.0):
        for x in (7.0, 9.2, 13.6, 15.8):
            r.put("bench.2", x, y)
    for x in (2.5, 6.5, 15.5, 19.5):
        r.wall("s", x, ["bench.2"])
    for x in (5.4, 18.4):
        r.green(x, 0.9)
    r.wall("s", 9.5, ["rack.luggage.2", "rack.luggage.2"])
    # Air for the packs: bottles, and the shelf with what a suit needs.
    r.put("barrel.4", 23.0, 1.0, 0, "cargo:blue")
    r.wall("e", 2.5, ["cabinet.power", "cabinet.power"], gap=0)
    for s in r.wall("e", 5.5, ["shelf", "shelf"], gap=0):
        r.fill(s, "tubes", "clothes", "boxes")
    bench = r.wall("e", 18.0, ["bench.work.3"])[0]
    # The folded note of packages/content/src/station-readables.ts.
    r.put("top.tablet", bench["x"] - 0.12, bench["y"] - 0.9, 250, z=0.92)
    r.put("cart.tool", 20.4, 16.6, 250, "cargo:red")
    r.wall("w", 17.0, ["cabinet.medical", 0.4, "bench.2"])
    # Boots under the way out, and what is needed after a walk outside.
    for x in (8.1, 14.7):
        r.put("rack.shoes.2", x, 12.0)
        r.put("rug.4", x, 7.0, 0)
    r.put("cooler.1", 6.4, 12.0)
    r.put("cart.linen", 17.0, 12.0)
    r.put("rack.luggage.2", 16.0, 16.0)
    r.put("rack.luggage.2", 18.1, 16.0)
    r.put("kiosk.info", 9.0, 15.0, 20)
    # Two islands beside the way in: suits that are checked before a walk outside, and double lockers in the
    # colours of two crews.
    for x, paint in ((6.6, "cargo:amber"), (18.6, "cargo:red")):
        r.put("rug.4", x, 19.4, 0, paint)
        for k in (-0.8, 0.8):
            r.put("suit.stand.1", x + k, 19.4, 0, paint)
        r.put("bench.2", x, 17.6)
    for x, y, paint in ((4.6, 14.0, "cargo:amber"), (14.8, 19.9, "cargo:red"), (19.0, 4.4, "cargo:blue"), (21.0, 4.4, "cargo:blue")):
        r.put("locker.row.2", x, y + 0.35, 180, paint)
        r.put("locker.row.2", x, y - 0.35, 0, paint)
    r.person("crew.b", 8.0, 12.0, 90)
    r.person("sit.a", 13.2, 9.0, 0)
    return r


def interview():
    """Where one is asked: a table under a lamp, and the wall with the marks for height that the camera looks at."""
    r = Room("interview")
    r.put("rug.3", 2.1, 2.6)
    t = r.put("table.cafe", 2.1, 2.6)
    r.on(t, "top.1", "top.lamp")
    for a, x, y in ((90, 1.25, 2.6), (270, 2.95, 2.6)):
        r.put("chair.cafe", x, y, a)
    r.wall("n", 0.5, ["mug.wall.1", 0.1, "board.case.2"])
    r.put("camera.stand", 1.0, 4.3, 180)
    r.put("cooler.1", 5.4, 5.4, 0)
    r.green(5.2, 0.9, "plant.sword")
    return r


def secoff():
    r = Room("secoff")
    r.put("rug.3", 4.0, 2.6)
    desk = r.desk(3.8, 3.4, 0)
    # Clear the locker doors. Carry the things on the desk with it.
    for item in r.rows:
        if item is desk or item.get("on") is desk:
            item["draw_offset"] = (-0.28, 0)
    r.put("chair.cafe", 3.6, 2.2, 180)
    r.wall("e", 0.7, ["rack.gun", "locker.row.2"])
    r.wall("n", 0.4, ["shelf.office", 0.2, "board.case.2"])
    r.wall("s", 0.8, ["bench.2", 0.3, "bin.sort"])
    r.put("cooler.1", 0.6, 5.0, 90)
    r.person("crew.b", 1.7, 1.9, 90)
    return r


# ---- deck 2: Market Row -------------------------------------------------------------------------------
def promw():
    r = Room("promw", "faction", window=(8, 0, 36, 12))
    for x in (12.4, 31.0):
        r.put("bench.2", x, 2.4)
        r.hedge(x - 2.2, 2.4, 0, ("plant.flowers", "plant.big", "plant.flowers"))
    r.hedge(14.6, 2.4)
    r.tree(12.6, 9.7)
    r.wall("n", 24.0, ["vend.drink", "vend.snack"])
    r.wall("n", 39.0, ["bench.2"])
    r.wall("s", 20.6, ["vend.drink", "vend.snack", 0.3, "bin.sort"])
    r.wall("s", 1.2, ["rack.news", 0.2, "bin.sort"])
    r.green(9.9, 1.0)
    r.green(40.8, 1.0, "plant.sword")
    r.person("crew.a", 18.6, 4.4, 110)
    r.person("crew.c", 22.0, 9.4, 200)
    r.person("crew.b", 30.4, 5.0, 60)
    r.person("sit.a", 12.0, 2.3, 0)
    return r


def evashop():
    r = Room("eva-shop", "fit:clean")
    suits = ("suit:marine", "suit:salvage", "suit:scout")
    for i, s in enumerate(r.wall("w", 5.6, ["stand.armour"] * 6, gap=0.55)):
        r.goods(s, [suits[i % 3]])
    for s in r.wall("s", 1.6, ["shelf"] * 3):
        r.fill(s, "boxes", "clothes", "boxes")
    for i, s in enumerate(r.wall("e", 2.4, ["shelf"] * 5)):
        r.fill(s, "boxes", "clothes" if i % 2 else "boxes", "clothes")
    i = r.put("island", 5.6, 5.4)
    r.goods(i, [("armour:helmet.bulwark.common", "item:scanner", "armour:helmet.carapace.rare", "item:cell")[j % 4] for j in range(16)])
    run = r.along(["till.end.l", "till.mid.2", "till.end.r"], 3.6, 9.4)
    r.on(run[1], "top.1", "top.monitor", 180)
    r.goods(r.put("stand.armour", 2.6, 14.0), [suits[0]])
    r.goods(r.put("stand.armour", 7.4, 14.0), [suits[2]])
    r.green(9.1, 14.9)
    r.person("crew.b", 5.6, 10.5, 0)
    r.person("crew.e", 3.4, 12.6, 60)
    return r


# ---- deck 2: Shipwright ways and shops ----------------------------------------------------------------
def row():
    r = Room("row")
    r.put("bench.2", 12.0, 10.9)
    r.hedge(14.2, 10.9)
    r.hedge(9.8, 10.9, 0, ("plant.flowers", "plant.big", "plant.flowers"))
    r.put("bench.2", 11.6, 1.1, 180)
    r.hedge(9.4, 1.1)
    r.wall("n", 2.9, ["bin.sort"])
    r.wall("n", 21.4, ["vend.drink", "vend.snack"])
    r.wall("s", 21.4, ["rack.news"])
    r.wall("s", 2.9, ["vend.drink"])
    r.put("trolley", 13.4, 8.6, 100)
    r.put("crate.m", 13.4, 8.3, 100, "cargo:amber", 0.315)
    r.person("crew.a", 10.6, 8.4, 200)
    r.person("crew.c", 19.0, 8.6, 30)
    return r


def powershop():
    """Power and cooling: every part stands on a low stand at its real size (#917). The shelves are the store."""
    r = Room("power-s", "fit:clean")
    for y in (5.55, 9.55):
        r.goods(r.put("stand.show.pair", 6.0, y), ["part:reactor"] * 2)
    for y in (5.1, 10.3):
        r.goods(r.west("stand.show.4", y, 1.5), [None] * 4)
    r.goods(r.east("stand.show.4", 5.1, 1.5), [None] * 4)
    r.goods(r.east("stand.show.2", 10.3, 1.5), [None] * 2)
    run = r.along(["till.end.l", "till.mid.2", "till.end.r"], 4.0, 13.1)
    r.on(run[1], "top.1", "top.monitor", 180)
    for k, s in enumerate(r.wall("n", 1.0, ["shelf"] * 4)):
        r.wares(s, k)
    r.wall("e", 12.85, ["cabinet.power"] * 2)
    r.put("crate.m", 2.0, 15.2, 90, "cargo:amber")
    r.green(0.8, 1.0)
    r.green(10.9, 1.0, "plant.sword")
    r.person("crew.b", 6.4, 14.2, 0)
    return r


def mounts():
    """Small guns, shields and ammunition for ships; its door is on the north side."""
    r = Room("mounts", "fit:dark")
    for y in (5.3, 10.6):
        r.goods(r.east("stand.show.2", y, 1.5), ["part:turret", "part:laser"])
    r.goods(r.west("stand.show.2", 5.4, 1.5), [None] * 2)
    r.goods(r.put("stand.show.pair", 6.33, 3.6), [None] * 2)
    r.goods(r.put("stand.show.4", 6.33, 7.15), [None] * 4)
    run = r.along(["till.end.l", "till.mid.2", "till.end.r"], 1.4, 10.0)
    r.on(run[1], "top.1", "top.monitor", 180)
    for s in r.wall("s", 2.6, ["shelf.wide"] * 4):
        r.fill(s, *BOX)
    r.wall("w", 11.3, ["bench.work.3"])
    r.put("cart.tool", 7.6, 11.6, 30, "cargo:red")
    r.goods(r.put("stand.plinth", 3.1, 14.6), [None])
    r.green(1.0, 15.0)
    r.green(11.0, 15.0, "plant.sword")
    r.person("crew.a", 3.2, 11.2, 0)
    return r


def paintshop():
    """Paint, plates and glass; its door is on the north side."""
    r = Room("paint", "fit:bright")
    r.wall("w", 5.6, ["rack.paint"] * 3)
    r.wall("s", 0.9, ["rack.paint"] * 4)
    for s in r.wall("e", 3.0, ["shelf.wide"] * 4):
        r.fill(s, *BOX)
    for x, m in ((3.6, "metal"), (5.4, "thick"), (7.2, "glass")):
        r.put(f"cover.{m}.2", x, 3.2, 0, "cargo:amber" if m == "metal" else None)
    r.goods(r.put("stand.show.4", 5.4, 6.3), [None] * 4)
    run = r.along(["till.end.l", "till.mid.2", "till.end.r"], 4.2, 9.2)
    r.on(run[1], "top.1", "top.terminal")
    r.put("barrel.4", 2.0, 13.2)
    r.put("barrel", 3.2, 13.9, 0, "cargo:blue")
    r.put("barrel.4", 9.6, 13.2, 20)
    r.green(1.0, 15.0, "plant.fern")
    r.person("crew.e", 6.2, 10.4, 0)
    return r


def hall():
    """The Ship Hall, a showroom (#917): every big part at its real size on a plate of its own, with 2.5 m to walk
    round it. Drives and guns line the avenue from the doors to the glass wall; reactor, shield and pods stand behind."""
    r = Room("hall", window=(6, 6, 42, 40))
    for x in (11.0, 19.0, 27.0, 35.0):
        r.goods(r.put("stand.show.long", x, 27.4), ["part:thruster"])
        r.goods(r.put("stand.show.long", x, 16.6, 180), ["part:turret"])
    r.goods(r.put("stand.show.long", 15.0, 33.0), ["part:laser"])
    # On both sides of the hanging sign, so that it hides no part from the camera.
    for x in (11.8, 17.0, 32.2, 37.6):
        r.goods(r.put("stand.show.big", x, 10.4), ["part:reactor"])
    # Cabin and bridge, left of the gun, which would hide them: bunk and console, then the outside door (#1001).
    r.goods(r.put("stand.show.2", 5.2, 37.2), [None] * 2)
    r.goods(r.put("stand.show.1", 10.4, 37.2), [None])
    r.tree(18.0, 22.0)
    r.tree(28.0, 22.0)
    for x, y, t in ((23, 21.2, 0), (23, 22.8, 180)):
        r.put("bench.2", x, y, t)
    run = r.along(["hero.end.l", "hero.mid.2", "hero.mid.1", "hero.mid.2", "hero.end.r"], 18.5, 37.0)
    r.on(run[1], "top.1", "top.monitor", 180)
    r.on(run[3], "top.1", "top.monitor", 180)
    r.put("chair.desk", 20.5, 38.2, 0)
    r.wall("n", 10.0, ["slats.2", "chart.orbit", "slats.2", "chart.orbit", "slats.2", "chart.orbit", "slats.2"])
    r.wall("w", 26.8, ["vend.drink", "vend.snack"])
    # A place to sit by the brew kiosk (#923).
    for x in (30.6, 39.4):
        r.cafe(x, 34.6)
    for k, s in enumerate(r.wall("w", 30.0, ["shelf"] * 6) + r.wall("e", 4.0, ["shelf"] * 6)):
        r.wares(s, k)
    r.wall("e", 20.0, ["bench.work.3", 0.4, "rack.paint", "rack.paint", 0.4, "bench.2", "bench.2"])
    r.hedge(7.0, 1.0)
    r.hedge(37.0, 1.0)
    r.green(17.0, 1.0)
    r.green(28.0, 1.0)
    r.person("crew.a", 15.0, 24.6, 180)
    r.person("crew.c", 21.4, 38.2, 0)
    r.person("crew.b", 30.8, 24.4, 200)
    r.person("sit.a", 22.5, 21.1, 0)
    return r


def refitgal():
    """The gallery above the refit bay."""
    r = Room("refitgal", window=(14, 0, 42, 6))
    for x in (12.0, 18.0, 34.0, 40.0):
        r.wall("n", x - 1, ["bench.2"])
        r.green(x + 1.7, 5.2, ("plant.big", "plant.fern")[int(x) % 4 == 0])
    # Only low things on this side: the camera would see the backs of lockers.
    r.wall("s", 8.0, ["rack.luggage.2", 0.4, "bench.2", 0.4, "bench.2", 0.4, "rack.luggage.2"])
    r.wall("s", 28.0, ["bench.2", 0.4, "bench.2"])
    for x in (6.6, 33.6):
        r.green(x, 0.8, "plant.fern")
    r.wall("e", 1.0, ["vend.drink", "vend.snack", "bin.sort"])
    # Carpets before the glass, and tables for whoever waits until the ship is ready.
    for x in (42.6, 14.0, 37.6):
        r.put("rug.4", x, 3.2, 0, "cargo:red")
        r.cafe(x, 3.2)
    r.person("crew.b", 17.0, 3.0, 200)
    return r


def portal_crane(r, x, y):
    """A portal crane on 8 m of rail. It travels north and south, and its boom reaches 5 m to the east."""
    for rail in (x - 3.0, x):
        for k in (-3, -1, 1, 3):
            r.put("crane.track.2", rail, y + k, 90)
    r.put("crane.portal", x, y, 0, "cargo:amber")


def refit():
    """Where parts of ships are worked on. In front of who comes in lies a length of hull on its cradles; armour plates
    hang in three frames behind it, an engine stands under the crane, and the stores are to the right."""
    r = Room("refit", window=(0, 10, 24, 28))
    r.wall("n", 1.0, ["bench.work.3", 0.4, "bench.work.3", 0.4, "rack.paint", 0.3, "cabinet.power", "cabinet.power", "cabinet.power", 0.4, "locker.row.2"])
    r.wall("n", 28.0, ["locker.row.2", 0.4, "bench.work.3", 0.4, "rack.paint", "rack.paint", 0.4, "bench.work.3", 0.4, "cabinet.power"])
    for x, paint, plate in ((9.5, "cargo:red", "plate.hull.2"), (13.5, "cargo:amber", "plate.hull.open.2"), (17.5, "cargo:blue", "plate.hull.2")):
        r.on(r.put("frame.wall.3", x, 19.5, 0, paint), "panel", plate)
    r.put("hull.section.6", 14.0, 14.0)
    r.put("cart.tool", 18.4, 13.0, 30, "cargo:red")
    r.put("cart.tool", 9.4, 15.2, 200, "cargo:red")
    r.put("pallet", 19.6, 15.6, 0, "cargo:amber")
    for k in (0, 1):
        r.put("crate.store", 19.6, 15.6, 6 * k, ("cargo:white", "cargo:blue")[k], 0.16 + 0.85 * k)
    # Benches face the hull.
    r.put("bench.work.3", 22.5, 19.5, 0)
    # The boom of the crane holds over the engine; the next one waits beside it.
    portal_crane(r, 17.0, 7.0)
    r.put("engine.stand.3", 20.5, 7.0, 0, "cargo:red")
    r.put("engine.stand.3", 9.5, 7.0, 0, "cargo:blue")
    r.put("frame.battery", 25.5, 7.0)
    for i, x in enumerate((32.0, 35.5, 39.0)):
        for y in (7.0, 18.0):
            rack = r.put("rack.pallet.3", x, y, 0, "cargo:amber")
            for k in range(1, 8):
                if (k + i + int(y)) % 3:
                    r.on(rack, f"crate.{k}", "crate.store", 0, CARGO[(k * 3 + i) % 5])
    r.put("tank.2", 43.0, 7.0, 0, "cargo:blue")
    r.put("tank.2", 43.0, 18.0, 0, "cargo:red")
    r.put("lifter", 30.0, 12.5, 180)
    r.put("arm.loader", 28.0, 25.6, 180)
    r.put("arm.loader", 45.0, 25.6, 180)
    row = r.wall("w", 9.0, ["gantry.4", "gantry.4"], gap=0)
    r.put("gantry.stair", row[0]["x"], 19.0, 270)
    r.put("gantry.edge.1", row[0]["x"], 9.0, 180, "safety", 3.0)
    r.put("cart.tool", 6.6, 25.2, 200, "cargo:red")
    r.put("cart.tool", 35.0, 25.2, 160, "cargo:red")
    r.put("drum.cable", 13.4, 25.2, 30, "cargo:amber")
    r.person("crew.b", 5.4, 25.4, 60)
    r.person("crew.a", 18.0, 25.4, 0)
    return r


# ---- deck 2: Proving ----------------------------------------------------------------------------------
def duel(r, x, span=3.6):
    """The two lit fighters on the north wall, aiming at each other over what stands below."""
    for side, at in (("l", x - span / 2), ("r", x + span / 2)):
        r.put(f"sign.fighter.{side}", at, r.d - BACK - 0.12, 0, None, 2.2)


def lobby():
    """The way to the fights: the two lit fighters over the cups say so from the Atrium's door, and one trains here."""
    r = Room("lobby", window=(8, 0, 36, 8))
    r.wall("n", 11.6, ["case.cups.2", "case.cups.2"])
    duel(r, 13.65, 6.2)
    r.wall("n", 18.6, ["vend.drink", "vend.snack", 0.3, "bin.sort"])
    r.wall("n", 41.4, ["bench.2", 0.4, "case.cups.2", 0.4, "bench.2", 0.4, "vend.drink"])
    run = r.along(["hero.end.l", "hero.mid.2", "hero.end.r"], 19.8, 2.2)
    r.on(run[1], "top.1", "top.monitor", 180)
    r.wall("n", 55.9, ["cooler.1"])
    # Who waits for a fight trains: a mat with a dummy beside it.
    for x, y in ((12.6, 1.9), (58.6, 2.9)):
        r.put("mat.spar.3", x, y)
        r.put("dummy.spar", x + 2.3, y - 0.3)
    # Whoever waits by the kiosk sits and looks on.
    r.wall("s", 62.6, ["bench.2"])
    r.green(1.1, 7.0)
    r.green(66.8, 7.0, "plant.fern")
    r.green(9.3, 1.1, "plant.sword")
    r.person("crew.c", 21.8, 1.0 + 2.2, 0)
    r.person("crew.b", 23.4, 0.9, 180)
    r.person("crew.a", 14.0, 6.0, 30)
    return r


def ready():
    """Before the fight: the red corner to the left of the door and the blue one to the right, each with its lockers,
    its bench and its lit fighter; a mat and a dummy to warm up."""
    r = Room("ready")
    for x, paint in ((0.9, "cargo:red"), (8.9, "cargo:blue")):
        r.wall("n", x, ["locker.row.2"], paint)
        r.put("mat.corner.2", x + 0.9, 6.2, 0, paint)
        r.put("bench.2", x + 0.9, 6.3, 0, paint)
    duel(r, 6.0, 9.7)
    r.put("console.drone", 10.5, 1.25, 180)
    r.wall("w", 0.9, ["screen.wall.1"])
    r.wall("w", 5.4, ["hooks.2"])
    r.wall("e", 7.3, ["cooler.1"])
    # Who comes back hurt sits here first.
    r.put("crate.medical", 9.0, 0.7, 180)
    r.put("mat.spar.3", 1.6, 1.75)
    r.put("dummy.spar", 3.5, 1.0)
    r.person("crew.b", 6.6, 3.4, 60)
    r.person("sit.a", 2.0, 5.6, 0)
    return r


def gunsmith():
    """Guns to the left and right of the arch, the counter in front of it, and a workbench on each side that is open to
    whoever comes in: where a gun is taken apart is the first thing one sees. Nothing tall on the south wall."""
    r = Room("gunsmith", "fit:workshop")
    racks = r.wall("w", 1.0, ["rack.gun"] * 3) + r.wall("n", 9.4, ["rack.gun"] * 2)
    for i, c in enumerate(racks):
        r.goods(c, [LONG[(i + j) % 11] for j in range(6)])
    for i, c in enumerate(r.wall("n", 20.0, ["case.wall"] * 4 + ["rack.gun"] * 3, gap=0)):
        r.goods(c, [LONG[i]] if i < 4 else LONG[i - 4:i + 2])
    for x in (6.0, 24.0):
        i = r.put("island", x, 7.4)
        r.goods(i, [SMALL[j % 8] for j in range(16)])
        r.put("rug.6", x, 7.4, 0, "cargo:amber")
    for x in (4.5, 7.7, 19.8, 23.0):
        r.put("bench.work.3", x, 3.0)
    r.put("rack.paint", 10.5, 3.0)
    r.put("cart.tool", 2.4, 2.6, 20, "cargo:red")
    for i, s in enumerate(r.wall("e", 7.4, ["shelf.wide", "shelf.wide"])):
        r.store(s, *(("tubes", "fuses", "boxes"), ("boxes", "coils", "tubes"))[i])
    r.wall("n", 4.0, ["bench.2", 0.2, "planter.box.1"])
    r.on(r.rows[-1], "plant.1", "plant.big", 0)
    r.wall("s", 11.4, [("crate.l", "cargo:red"), 0.3, ("crate.m", "cargo:dark")])
    r.wall("s", 15.4, [("crate.m", "cargo:amber")])
    run = r.along(["till.end.l", "till.mid.2", "till.end.r"], 14.0, 5.4)
    r.on(run[1], "top.1", "top.monitor", 180)
    r.person("crew.b", 15.8, 7.0, 0)
    r.person("crew.a", 6.4, 1.7, 180)
    return r


def vacuum():
    """Test chamber without air."""
    r = Room("vacuum")
    r.put("frame.wall.3", 8, 8)
    r.put("frame.wall.3", 14, 8)
    for x, m in ((5, "metal"), (11, "thick"), (17, "glass")):
        for i in range(2):
            r.put(f"cover.{m}.1", x + i, 4.0, 0, "cargo:amber" if m == "metal" else None)
    for x in (6, 10, 14, 18):
        r.put("rail.target.2", x, 11.4)
        r.put("frame.target", x, 11.4)
    for y in (3.0, 5.4):
        r.wall("e", y, ["tank.2"])
    r.wall("e", 9.0, ["cabinet.power", "cabinet.power"])
    r.wall("n", 1.0, [("locker.row.2", "cargo:red")])
    r.wall("s", 1.0, ["cabinet.power", 0.4, ("locker.row.2", "cargo:red")])
    # What is tested today: plates of hull on two stands beside a robot arm, and air for the crew.
    for i, x in enumerate((8.0, 14.0)):
        r.put("stand.part.2", x, 5.4, 0, "cargo:amber")
        r.put("cover.metal.1", x, 5.4, 0, ("cargo:red", "cargo:blue")[i], 0.6)
    r.put("arm.loader", 11.0, 5.5, 180, "cargo:amber")
    r.put("barrel.4", 20.0, 6.0, 0, "cargo:blue")
    row = r.wall("s", 7.0, [("shelf", "cargo:amber"), 0.3, "bench.work.3", 0.3, "cart.tool"])
    r.fill(row[0], "coils", "tubes", "fuses")
    r.person("crew.b", 3.4, 5.6, 90)
    return r


def drones():
    """Drone store: charging docks of the plan and the service bench."""
    r = Room("drones")
    r.wall("n", 1.0, ["cabinet.power", "cabinet.power", 4.8, "bench.work.3", 0.3, "bench.work.3", 0.3, "rack.paint", 0.3, "locker.row.2", "locker.row.2"])
    r.wall("e", 1.0, ["cabinet.power"] * 4)
    # One drone is always in pieces between the benches and the docks.
    r.put("console.drone", 10.0, 6.5, 0, "cargo:amber")
    r.put("console.drone", 13.0, 6.5, 0, "cargo:amber")
    r.put("rail.guard.2", 11.5, 4.5)
    r.put("cart.tool", 8.0, 7.0, 200, "cargo:red")
    r.put("cart.tool", 16.0, 7.0, 160, "cargo:red")
    # The arm lifts a drone out of its dock; spare arms and motors lie within its reach.
    r.put("arm.loader", 19.5, 6.6, 200, "cargo:amber")
    r.wall("n", 21.4, [("crate.stack.c", "cargo:amber")])
    r.put("crate.m", 21.6, 6.3, 6, "cargo:blue")
    r.put("crate.s", 21.6, 6.3, 20, "cargo:white", 0.8)
    r.person("crew.a", 6.2, 7.8, 200)
    return r


# ---- deck 2: Freight ----------------------------------------------------------------------------------
def street():
    """Freight Street: vehicles keep to the west side."""
    r = Room("street", window=(0, 60, 10, 86))
    for y, k in ((108.5, "a"), (90.5, "b"), (88.0, "a"), (84.0, "c"), (55.2, "a"), (49.4, "b"), (38.0, "a"), (24.0, "b"), (21.4, "a")):
        r.wall("e", y - 1, ["crate.stack." + k])
    for y in (81.0, 57.0, 19.4, 6.0):
        r.wall("e", y - 0.7, ["barrel.4"])
    for y in (105.0, 72.8, 41.0, 17.0):
        r.wall("e", y - 0.5, ["cabinet.power", "bin.sort"])
    # The other side: what waits for a hold stands on its painted place, with a bench and lockers between.
    r.wall("w", 102.2, ["bench.2", 0.3, ("locker.row.2", "cargo:blue"), 0.3, "cabinet.power"])
    r.wall("w", 77.0, [("locker.row.2", "cargo:amber"), 0.3, "bench.2", 0.3, "bin.sort"])
    r.wall("w", 46.0, ["cabinet.power", "cabinet.power", 0.3, "bench.2"])
    r.wall("w", 20.0, [("locker.row.2", "cargo:red"), 0.3, "bench.2", 0.3, "cooler.1"])
    for k, y in enumerate((92.6, 67.6, 57.6, 35.6, 5.2)):
        lot(r, 8.2, y, k)
    for y in (94.6, 86.0, 24.5):
        r.put("lifter", 6.6, y, 100)
        r.put("pallet", 6.9, y + 1.9, 10, "cargo:amber")
        r.put("crate.m", 6.9, y + 1.9, 10, "cargo:white", 0.16)
    for y in (79.0, 70.4):
        r.put("trolley", 7.5, y, 80)
        r.put("crate.s", 7.5, y, 80, "cargo:amber", 0.315)
    r.person("crew.b", 7.6, 85.0, 90)
    r.person("crew.a", 5.4, 73.6, 200)
    return r


def exchange():
    """The goods exchange: a long counter to the street, staff behind it."""
    r = Room("exchange")
    run = r.along(["till.end.l", "till.mid.2", "till.mid.1", "till.mid.2", "till.end.r"], 10.5, 1.0)
    r.on(run[1], "top.1", "top.monitor", 180)
    r.on(run[3], "top.1", "top.terminal")
    for i, x in enumerate((11.4, 14.0, 16.6)):
        r.desk(x, 5.6, 180, ("top.monitor", "top.trays"))
    for s in r.wall("n", 0.8, ["shelf.office"] * 3):
        r.fill(s, "boxes", "books", "books")
    r.wall("e", 5.0, ["chart.orbit", 0.4, "chart.orbit"])
    r.wall("w", 0.8, ["locker.row.2", "locker.row.2"])
    r.wall("w", 10.4, ["vend.drink", 0.3, "bench.2"])
    # Where people wait and talk about a price, and where the staff sit.
    r.put("rug.6", 9.0, 9.8)
    r.put("rug.6", 14.0, 5.2)
    r.put("rug.4", 4.2, 5.2)
    _nook(r, 4.2, 5.2)
    t = r.put("table.council", 9.0, 9.8)
    for x in (-1.8, -0.6, 0.6, 1.8):
        r.put("chair.desk", 9 + x, 8.2, 180)
        r.put("chair.desk", 9 + x, 11.4, 0)
    r.on(t, "top.2", "top.tablet")
    r.on(t, "top.5", "top.mug")
    r.green(1.0, 5.6)
    r.green(18.9, 14.9, "plant.fern")
    r.person("sit.a", 14.0, 4.9, 0)
    r.person("crew.b", 13.0, 2.0, 0)
    r.person("crew.c", 5.0, 6.0, 40)
    return r


def fcheck():
    """Small checkpoint between freight and market: a guard in the booth, one lane through the gate, bags on the belt."""
    r = Room("fcheck")
    r.put("gate.scan.wide", 4.0, 6.0, 90)
    b = r.put("scan.bag", 4.4, 2.6)
    r.on(b, "goods.1", "tray.bag")
    r.put("booth.guard", 5.9, 10.6)
    # Who is asked to wait sits here, under the name of the room.
    r.wall("n", 1.2, ["bench.2"])
    r.wall("s", 1.0, ["bin.sort"])
    r.person("crew.b", 6.0, 8.6, 250)
    return r


def vault():
    """Goods under seal: two locked cages at the back, a counter that everybody from the street comes to first, and
    the tall racks of what waits for its owner."""
    r = Room("vault")
    for i in range(3):
        for s in [r.put("rack.pallet.3", 5.0 + i * 4.8, 4.0)]:
            for k in range(1, 7):
                r.on(s, f"crate.{k}", "crate.store", 0, ("cargo:dark", "cargo:white", "cargo:amber")[(i + k) % 3])
    for x in (1.19, 5.19, 7.19, 11.19):
        r.put("fence.mesh.2", x, 13.7)
    for x in (3.19, 9.19):
        r.put("fence.gate.2", x, 13.7)
    for x in (6.19, 12.13):
        for y in (14.8, 16.8, 18.8):
            r.put("fence.mesh.2", x, y, 90)
    r.wall("n", 0.5, [("crate.stack.a", "cargo:amber"), 0.5, ("crate.stack.b", "cargo:dark")], gap=0)
    r.put("crate.l", 1.5, 16.0, 0, "cargo:red")
    r.wall("n", 6.5, ["rack.evidence.2", "rack.evidence.2"], gap=0)
    r.put("crate.l", 11.0, 18.6, 90, "cargo:red")
    r.put("crate.store", 11.2, 16.6, 6, "cargo:amber")
    # The clerk looks at the street door.
    run = r.along(["till.end.l", "till.mid.2", "till.end.r"], 6.5, 12.0, 270)
    r.on(run[1], "top.1", "top.terminal")
    r.on(run[2], "top.1", "top.trays")
    r.wall("e", 5.0, ["cage.2", "cage.2", "cage.2", 0.4, "locker.row.2", "locker.row.2"])
    r.wall("w", 0.8, ["cage.2", "cage.2", 0.3])
    r.put("lifter", 11.0, 10.4, 180)
    r.put("crate.l", 11.0, 12.6, 0, "cargo:dark")
    # Nothing loose at 6 to 8 m: the security drone flies its round there.
    r.person("crew.b", 7.7, 10.0, 270)
    return r


def flift():
    r = Room("flift")
    r.wall("n", 0.9, ["crate.stack.c", 0.2, ("barrel", "cargo:blue"), ("barrel", "cargo:amber")])
    r.wall("n", 5.4, [("cabinet.power", "cargo:amber")] * 2 + [0.4, "crate.stack.c", 0.4, "bench.2", 0.4, ("locker.row.2", "cargo:red")])
    r.person("crew.a", 12.0, 9.0, 0)
    return r


def cargo():
    """The big cargo bay: crates land on its floor, so everything stands along the back wall and beside the lifts."""
    r = Room("cargo", window=(22, 0, 46, 12))
    r.wall("s", 2.2, ["cabinet.power", "cabinet.power", 0.5, "locker.row.2", "locker.row.2", "locker.row.2", 0.5, "bench.2", 0.5,
                      "bench.work.3", 0.3, "cart.tool"])
    r.wall("s", 22.6, ["bench.2", 0.4, "vend.drink", "vend.snack", 0.3, "bin.sort", 0.5, "locker.row.2", "locker.row.2", 0.5, "cabinet.power"])
    r.wall("e", 6.4, ["locker.row.2", 0.3, "bin.sort"])
    for y in (4.2, 7.4):
        r.put("barrel", 0.9, y)
        r.put("barrel", 0.9, y + 0.75, 40, "cargo:amber")
    r.person("crew.b", 33.6, 1.6, 200)
    return r


def cargolift():
    """Below the bay: the lifts open to the west, the way to the Warehouse is the south door."""
    r = Room("cargolift")
    r.wall("e", 3.2, [("cabinet.power", "cargo:amber"), 0.3, ("locker.row.2", "cargo:red"), ("locker.row.2", "cargo:blue"), 0.4, "bin.sort"])
    r.wall("e", 10.3, ["bench.2", 0.2, ("cabinet.power", "cargo:amber"), 0.2, "hooks.2"])
    r.wall("w", 2.9, [("crate.stack.c", "cargo:blue")])
    r.person("crew.b", 4.6, 4.2, 180)
    return r


def mess():
    r = Room("mess", "fit:warm")
    for x in (4.2, 7.25, 10.3):  # the door is on the west side
        for y in (4.0, 8.2):
            t = r.put("table.long", x, y)
            n = int(x) + int(y)
            r.lay(t, [(MEALS[n % 5], -1.0, -0.24, 0), (MEALS[(n + 2) % 5], 1.0, 0.24, 180), (MEALS[(n + 3) % 5], (1.0, -1.0)[n % 2], (-0.24, 0.24)[n % 2], (0, 180)[n % 2])], [("top.caddy", 0.1, 0.05), ("top.plant", -0.35, -0.02)][: 1 + n % 2])
            for s in (-1, 1):
                for k in (-0.5, 0.5):
                    r.put("chair.cafe", x + 2 * k, y + s * 0.8, 0 if s > 0 else 180)
    run = r.along(["bar.end.l", "bar.mid.2", "bar.mid.2", "bar.mid.1", "bar.end.r"], 3.0, 19.0)
    r.on(run[1], "top.1", "bar.taps", 180)
    r.on(run[3], "top.1", "bar.case.1", 0)
    r.wall("n", 1.6, ["kitchen.range.2", "kitchen.prep.2", "kitchen.sink.2", "fridge.1", "fridge.1"])
    for s in r.wall("n", 10.2, ["shelf", "shelf"]):
        r.fill(s, "food", "drink", "food")
    r.wall("e", 1.0, ["vend.drink", "vend.snack", 0.3, "bin.sort"])
    for y in (15.8,):
        r.wall("e", 6.0, ["bench.2", "bench.2"])
    r.hedge(1.0, 14.6 + 0.3, 90)
    r.green(18.8, 22.8)
    r.person("crew.b", 6.2, 20.2, 0)
    r.person("sit.a", 6.55, 9.0, 0)
    r.person("sit.c", 3.5, 4.8, 0)
    r.person("crew.a", 7.6, 17.4, 180)
    for x in (4.2, 7.25, 10.3):  # clear of the way from the door to the hangar lobby
        t = r.put("table.long", x, 14.6)
        r.lay(t, [("meal.stew", 1.0, -0.24, 0), (("meal.eaten", "meal.plate")[x < 5], 1.0, 0.24, 180)], [("top.caddy", 0, 0.05)])
        if x == 7.25:  # The left data pad of packages/content/src/station-readables.ts.
            r.on(t, "top.1", "top.tablet", 20)
        for s in (-1, 1):
            for k in (-0.5, 0.5):
                r.put("chair.cafe", x + 2 * k, 14.6 + s * 0.8, 0 if s > 0 else 180)
    for y in (4.0, 8.2, 14.6):
        r.put("rug.10", 7.25, y, 0, "cargo:red")
    _nook(r, 14.6, 5.2)
    _nook(r, 14.6, 10.4)
    r.tree(14.0, 18.6)
    return r


def _bay(name, w, d, door, window, side=True, hopper=False):
    """Edges of a large hall for goods: the middle stays free. Things stand only on the 4 m at the back and,
    where it is wide enough for `side`, on the 1.5 m along its walls. A `hopper` takes the north end of the back."""
    r = Room(name, window=window)
    hi = d - (6.4 if hopper else 2.2)
    y, i = 1.0, 0
    kinds = ("crate.stack.a", "crate.stack.b", "barrel.4", "cabinet.power", "crate.stack.b", "bench.work.3", "crate.stack.a", "locker.row.2")
    while y < hi:
        k = kinds[i % 8]
        step = SIZE[k][0]
        if y + step < door - 4.6 or y > door + 4.6:
            r.wall("e", y, [k])
            y += step + 0.4
            i += 1
        elif y + step >= door - 4.6:
            y = door + 4.7
    for x in (w - 6.0, w - 14.0) if side else ():
        r.put("drum.cable", x, d - 0.95, 20, "cargo:amber")
        r.put("cart.tool", x + 1.8, d - 0.95, 0, "cargo:red")
        r.put("barrel", x - 1.2, d - 0.95, 0, "cargo:blue")
    r.put("arm.loader", w - 3.1, 3.0, 180)
    if hopper:
        r.put("hopper.4", w - 2.1, d - 2.6, 0, "cargo:amber")
    else:
        r.put("arm.loader", w - 3.1, d - 3.6, 180)
    r.person("crew.b", w - 3.2, door + 3.4, 90)
    return r


# No ship lies in these three halls since the landing pads: the station keeps in them what it needs itself.
# The lane from the door to the back stays free.
CARGO = ("cargo:amber", "cargo:dark", "cargo:white", "cargo:blue", "cargo:red")


def h1():
    """Large spares for the ships in the hangars, under a portal crane."""
    r = _bay("h1", 54, 32, 16, (0, 4, 34, 28))
    for x, paint in ((8.0, "blue"), (13.0, "blue"), (18.0, "red"), (23.0, "red")):
        r.put("tank.4", x, 25.0, 0, "cargo:" + paint)
    for x in (8.0, 18.0):  # one line for water, one for fuel
        pipe_loop(r, x, 22.5, "cargo:amber")
    # The crane loads a switchboard and batteries that wait for their ship.
    r.put("board.main", 14.1, 9.0)
    for x in (9.5, 23.5):
        r.put("frame.battery", x, 9.0)
    portal_crane(r, 21.0, 9.0)
    for x in (31.0, 34.5, 38.0):
        r.put("frame.battery", x, 24.5)
    for x, paint in ((42.0, "cargo:amber"), (45.0, "cargo:white")):
        r.put("cage.2", x, 24.5, 0, paint)
    for i, x in enumerate((31.0, 34.5, 38.0, 41.5)):
        rack = r.put("rack.pallet.3", x, 8.0, 0, "cargo:amber")
        for k in ((1, 2, 3, 5, 7), (1, 3, 4, 6), (2, 4, 5, 8, 9), (1, 2, 6))[i]:
            r.on(rack, f"crate.{k}", "crate.store", 0, CARGO[(i * 2 + k) % 5])
    r.put("lifter", 27.0, 17.5, 180)
    r.put("cart.tool", 16.0, 12.5, 30, "cargo:red")
    r.person("crew.a", 24.4, 17.5, 90)
    return r


def h2():
    """Goods that wait for a paper: cages in two rows, and the desk of who keeps the list."""
    r = _bay("h2", 40, 24, 12, (0, 2, 24, 22))
    for row, y in enumerate((6.5, 17.5)):
        for i, x in enumerate((7.0, 10.0, 13.0, 19.0, 22.0, 25.0)):
            r.put("cage.2", x, y, 0, CARGO[(i + row * 2) % 5])
    for i, (x, y) in enumerate(((7.0, 9.5), (11.5, 9.5), (16.0, 6.5), (16.0, 17.5), (20.5, 14.5), (25.0, 14.5))):
        r.put("crate.stack." + "abc"[i % 3], x, y, 0, CARGO[(i * 2) % 5])
    d = r.put("desk.staff.l", 4.0, 12.0, 90)
    r.on(d, "top.1", "top.monitor", 180)
    r.wall("w", 2.0, ["shelf.office", "shelf.office"])
    r.wall("w", 18.0, ["locker.row.2", "locker.row.2"])
    r.put("lifter", 29.0, 14.5, 180)
    r.person("crew.a", 9.0, 12.4, 90)
    return r


def h3():
    """What leaves with the next freighter: racks in streets and the last pallets on the floor."""
    r = _bay("h3", 40, 24, 12, (0, 2, 24, 22))
    for row, y in enumerate((5.0, 8.0, 16.5, 19.5)):
        for i in range(6):
            rack = r.put("rack.pallet.3", 7.0 + 3.5 * i, y, 0, "cargo:amber")
            for k in range(1, 10):
                if (k * 5 + i * 3 + row) % 4:
                    r.on(rack, f"crate.{k}", "crate.store", 0, CARGO[(k * 3 + i + row) % 5])
    for i, x in enumerate((29.0, 31.0, 33.0)):
        r.put("pallet", x, 16.5, 0, "cargo:amber")
        r.put("crate.m", x, 16.5, 0, CARGO[i], 0.16)
    r.put("lifter", 30.0, 9.0, 180)
    r.person("crew.a", 27.4, 12.4, 90)
    return r


def ore():
    """Ore on its way down to the hoppers of the works: four bunkers in a row, and what came in by the piece."""
    r = _bay("ore", 40, 20, 10, (4, 0, 28, 20), side=False, hopper=True)
    for i, x in enumerate((8.0, 14.0, 20.0, 26.0)):
        r.put("hopper.4", x, 13.9, 0, ("cargo:amber", "cargo:dark")[i % 2])
    for x in (8.0, 20.0):  # blown air under the chutes keeps the ore loose
        pipe_loop(r, x, 16.4, "cargo:amber", side=-1, long=6)
        for i in (0, 6):
            for y in (15.4, 14.4):
                r.put("pipe.straight", x + i, y, 90, "cargo:amber")
    for i, x in enumerate((7.0, 10.0, 13.0)):
        r.put("cage.2", x, 4.0, 0, CARGO[i])
    for i, x in enumerate((17.0, 19.5, 22.0)):
        r.put("pallet", x, 4.0, 0, "cargo:amber")
        r.put("crate.m", x, 4.0, 0, CARGO[i + 2], 0.16)
    r.put("barrel.4", 25.5, 4.0, 0, "cargo:red")
    r.put("lifter", 28.5, 6.5, 200)
    r.put("cart.tool", 11.0, 10.6, 30, "cargo:red")
    r.person("crew.a", 17.0, 10.6, 0)
    return r


# ---- deck 3 -------------------------------------------------------------------------------------------
def ring():
    """The gallery around the Atrium."""
    r = Room("ring", window=(0, 0, 24, 20))
    for y in (6.0, 14.0, 40.0):
        r.wall("w", y, ["bench.2"])
        r.hedge(0.9, y + 3.4, 90)
    for y in (6.0, 14.0, 40.0, 46.0):
        r.wall("e", y, ["bench.2"])
        if y < 46:  # a tree stands in the corner
            r.hedge(47.1, y + 3.4, 90, ("plant.flowers", "plant.big", "plant.flowers"))
    for x in (10.0, 16.0, 31.0, 37.0):
        r.wall("s", x, ["bench.2"])
        r.hedge(x - 1.4, 0.9)
        r.wall("n", x, ["bench.2"])
        r.hedge(x - 1.4, 51.1, 0, ("plant.flowers", "plant.big", "plant.flowers"))
    for x, y in ((2.45, 2.45), (45.55, 2.45), (45.55, 49.55)):
        r.tree(x, y)
    r.wall("s", 39.4, ["vend.drink", "vend.snack"])
    r.wall("n", 18.4, ["vend.drink", 0.2, "bin.sort"])
    r.person("sit.a", 10.6, 1.0, 180)
    r.person("crew.a", 4.0, 9.4, 90)
    r.person("crew.c", 18.0, 3.6, 0)
    return r


def council():
    r = Room("council")
    r.put("rug.6", 9.0, 7.0)
    r.put("rug.6", 15.05, 7.0)
    for x in (9.0, 15.05):
        t = r.put("table.council", x, 7.0)
        for k in (-1.8, -0.6, 0.6, 1.8):
            r.put("chair.desk", x + k, 5.4, 180)
            r.put("chair.desk", x + k, 8.6, 0)
        r.on(t, "top.1", "top.tablet")
        r.on(t, "top.4", "top.mug")
        r.on(t, "top.6", "top.lamp")
    r.wall("w", 5.0, ["chart.orbit"])
    r.wall("e", 5.0, ["chart.orbit"])
    # The screen that both tables look at, where the camera of the game sees it.
    r.wall("n", 1.0, ["slats.2", "chart.orbit", "shelf.office"])
    r.wall("n", 14.6, ["shelf.office", "slats.2", "shelf.office", "slats.2"])
    r.wall("s", 1.0, ["slats.2", "bench.2", "bench.2", "slats.2"])
    r.wall("s", 14.6, ["slats.2", "bench.2", "bench.2", "slats.2"])
    r.green(1.1, 2.0 + 0.6)
    r.green(22.9, 2.6)
    r.green(1.1, 11.2, "plant.sword")
    r.green(22.9, 11.2, "plant.sword")
    # Before and after a meeting people talk in twos and threes, not at the table.
    for x, paint in ((4.4, "cargo:red"), (19.6, "cargo:blue")):
        r.put("rug.4", x, 10.4, 0)
        _nook(r, x, 10.4, paint)
    for x in (6.6, 17.4):
        r.hedge(x, 2.9)
    r.person("sit.a", 9.6, 8.7, 0)
    r.person("sit.c", 14.4, 5.3, 180)
    r.person("crew.c", 3.4, 7.0, 90)
    return r


def director():
    r = Room("director")
    r.put("rug.6", 9.6, 14.6)
    r.put("rug.4", 8.0, 6.4)
    r.put("rug.4", 3.4, 9.6, 90)
    r.desk(8.6, 14.6, 0, ("top.monitor", "top.lamp"))
    r.desk(10.65, 14.6, 0, ("top.tablet", "top.trays"))
    for i, s in enumerate(r.wall("n", 0.8, ["shelf.office", "slats.2", "shelf.office", "slats.2", "shelf.office", "slats.2"])):
        if i % 2 == 0:
            r.fill(s, "boxes", "books", "books")
        else:
            r.put("plant.hang", s["x"], 21.55, z=1.7)
    r.wall("e", 15.0, ["chart.orbit"])
    r.put("table.low", 8.0, 6.4)
    r.put("booth.seat", 8.0, 7.9)
    r.put("booth.seat", 8.0, 4.9, 180)
    r.hedge(10.2, 6.4, 90)
    t = r.put("table.long", 3.4, 9.6, 90)
    r.on(t, "top.1", "top.tablet")
    r.on(t, "top.3", "good.cup")
    for i in (-1, 0, 1):
        r.put("chair.desk", 2.5, 9.6 + i * 0.95, 90)
        r.put("chair.desk", 4.3, 9.6 + i * 0.95, 270)
    r.tree(3.0, 18.6)
    r.green(12.9, 1.1)
    r.green(1.1, 1.1, "plant.fern")
    r.hedge(5.4, 1.1)
    r.hedge(7.6, 1.1, 0, ("plant.flowers", "plant.sword", "plant.flowers"))
    r.person("sit.c", 8.35, 15.5, 180)
    r.person("crew.a", 8.8, 12.6, 180)
    return r


def quarters():
    """Where the crew of the station sleeps: pods, a washroom behind low screens, a kitchen and a corner to sit."""
    r = Room("quarters")
    r.wall("n", 0.8, ["bunk.pod.2"] * 8 + [0.3, "laundry.2", "laundry.2", "shelf.linen.2"])
    r.put("cart.linen", 20.4, 15.9, 90)["draw_offset"] = (0, -0.3)
    # Washroom.
    r.wall("w", 1.0, ["shower.1", "shower.1", "shower.1", 0.2, "wash.2", "wash.2", 0.2, "toilet.stall.1", "toilet.stall.1"])
    for y in (1.3, 3.3, 8.7, 10.7):
        r.put("divider.2", 4.3, y, 90)
    for y in (4.4, 7.6):
        r.put("divider.post", 4.3, y)
    r.put("divider.2", 3.2, 11.8, 180)
    # Kitchen and tables.
    r.wall("e", 1.0, ["kitchen.run.2", "kitchen.run.2", "fridge.1", 0.3, "locker.row.2", "locker.row.2", "locker.row.2"])
    for x in (18.4, 21.45):
        t = r.put("table.long", x, 4.6)
        r.lay(t, [("meal.plate", -1.0, 0.24, 180), ("meal.eaten", 1.0, -0.24, 0)], [("top.caddy", 0, 0.05), ("top.plant", 0.45, 0)])
        for s in (-1, 1):
            for k in (-0.5, 0.5):
                r.put("chair.cafe", x + 2 * k, 4.6 + s * 0.8, 0 if s > 0 else 180)
    # Two corners to sit.
    r.wall("s", 5.0, ["rack.shoes.2", "locker.row.2", "locker.row.2"])
    for x, y in ((8.0, 6.2), (18.6, 11.0)):
        r.put("rug.4", x, y, 90, "fit:warm")
        r.put("booth.seat", x, y + 1.5, 0, "fit:warm")
        r.put("booth.seat", x, y - 1.5, 180, "fit:warm")
        t = r.put("table.low", x, y)
        r.on(t, "top.1", "plant.flowers")
    r.hedge(10.4, 6.2, 90)
    r.fill(r.put("shelf.office", 21.6, 11.0, 270), "books", "books", "clothes")
    r.put("rug.4", 9.0, 12.6, 0, "fit:warm")
    r.put("bench.2", 7.8, 12.6)
    r.put("bench.2", 10.4, 12.6)
    r.hedge(12.8, 12.6)
    r.put("bag.case", 14.6, 14.7, 20)
    r.wall("s", 15.6, ["vend.drink", 0.3, "bin.sort", 0.2, "cooler.1"])
    r.person("crew.b", 12.0, 10.6, 0)
    r.person("sit.a", 18.9, 5.4, 0)
    return r


def _nook(r, x, y, paint="fit:warm"):
    """Two sofas around a low table."""
    t = r.put("table.low", x, y)
    r.on(t, "top.1", "plant.flowers")
    r.put("booth.seat", x, y + 1.5, 0, paint)
    r.put("booth.seat", x, y - 1.5, 180, paint)


def guild():
    """The seat of the guild: banners of the station's faction on both sides of the door, the quartermaster's counter
    under them, the board with the jobs, a long table for the council, and sofas for those who wait."""
    r = Room("guild", "fit:dark")
    # To the right of the door: who hands out the goods, with the racks at the back.
    run = r.along(["hero.end.l", "hero.mid.2", "hero.mid.1", "hero.end.r"], 12.2, 18.4, 0, "faction")
    r.on(run[1], "top.1", "top.monitor", 180)
    r.on(run[2], "top.1", "top.trays", 180)
    for c in r.wall("n", 12.5, ["rack.gun", "rack.gun"]):
        r.goods(c, [LONG[(len(r.rows) + j) % 11] for j in range(6)])
    # To the left: the jobs on wood, and books.
    r.wall("n", 2.65, ["shelf.office", "slats.2"])
    for x in (0.8, 2.0, 11.95, 17.2):
        r.put("banner.hang.1", x, r.d - BACK - 0.11)
    # The council's table.
    r.put("rug.6", 4.4, 5.2, 0, "cargo:red")
    r.put("table.council", 4.4, 5.2, 0, "fit:warm")
    for i in range(4):
        r.put("chair.desk", 2.3 + i * 1.4, 6.85, 0)
        r.put("chair.desk", 2.3 + i * 1.4, 3.55, 180)
    for x, y in ((13.8, 4.4), (13.8, 10.2)):
        r.put("rug.4", x, y, 90, "cargo:red")
        _nook(r, x, y)
    for i, s in enumerate(r.wall("e", 11.2, ["stand.armour"] * 4, gap=0.3)):
        r.goods(s, [("suit:marine", "suit:salvage", "suit:scout")[i % 3]])
    for x in (2.4, 4.4):
        r.goods(r.put("stand.plinth", x, 14.4), [LONG[int(x)]])
    r.wall("w", 11.4, ["chart.orbit"])
    r.green(16.9, 1.1)
    r.green(1.1, 1.1, "plant.sword")
    r.green(17.0, 7.3, "plant.fern")
    r.tree(3.4, 9.2)
    # Whoever comes in stands on the mark of the faction.
    r.put("seal.floor.5", 8.7, 11.9)
    r.person("crew.b", 14.6, 19.6, 0)
    r.person("crew.a", 14.0, 17.2, 180)
    r.person("sit.c", 13.8, 5.9, 0)
    return r


def fcontrol():
    r = Room("fcontrol")
    r.wall("n", 4.2, ["screen.wall.4"] * 2 + [5.4] + ["screen.wall.4"] * 2)
    r.wall("w", 14.0, ["screen.wall.4", "screen.wall.4", "screen.wall.4"])
    for y in (25.6, 21.2):
        r.consoles(9.0, y, 6)
        r.put("console.end", 8.5, y)
        r.put("console.end", 21.5, y, 0)
    # The lanes of the system lie on a table that one walks around, between two hedges.
    r.put("table.lanes.4", 14.4, 14.6)
    for x in (8.0, 20.8):
        r.hedge(x, 14.6, 90)
    for i, x in enumerate((4.0, 8.0, 12.0, 16.0, 20.0)):
        r.desk(x, 6.0, 0, (("top.monitor", "top.trays"), ("top.monitor", "top.mug"), ("top.lamp", "top.trays"))[i % 3])
    # Carpets hold the working places together; low screens part the desks.
    for x in (12.0, 18.0):
        for y in (21.9, 26.3):
            r.put("rug.6", x, y, 0, "cargo:blue")
    for x in (5.0, 11.0, 17.0):
        r.put("rug.6", x + 1, 6.6, 0, "cargo:amber")
    r.put("rug.10", 14.4, 14.6, 0, "cargo:amber")
    for x in (6.0, 10.0, 14.0, 18.0):
        r.put("divider.2", x, 6.4, 90)
    # Haulers who wait for their papers sit here, with the ships of the day on the wall.
    r.wall("e", 17.0, ["screen.wall.4", "screen.wall.4"])
    for y in (19.4, 24.0):
        r.put("rug.4", 26.2, y, 90, "cargo:amber")
        _nook(r, 26.2, y)
    r.wall("e", 26.8, ["cooler.1", 0.3, "rack.news"])
    for s in r.wall("s", 1.4, ["shelf.office"] * 6):
        r.fill(s, "boxes", "books", "books")
    r.wall("s", 15.0, ["locker.row.2"] * 3 + [0.3, "vend.drink", "vend.snack", 0.3, "bin.sort"])
    r.hedge(25.6, 14.6, 90)
    r.green(1.1, 12.6)
    r.green(28.8, 1.2)
    r.person("crew.c", 13.4, 16.6, 0)
    r.person("crew.b", 15.8, 12.6, 180)
    r.person("sit.a", 12.0, 22.3, 180)
    r.person("sit.c", 16.0, 26.7, 180)
    return r


def westgal():
    r = Room("westgal")
    r.tree(4.6, 3.0)
    r.wall("w", 1.0, ["bench.2"])
    r.wall("n", 1.0, ["bench.2", 0.2, "bench.2", 0.3, "vend.drink", "vend.snack"])
    r.wall("n", 16.0, ["bench.2", 0.4, "bench.2", 0.4, "rack.news"])
    r.wall("s", 19.0, ["bin.sort", 0.4, "bench.2", 0.3])
    r.green(24.9, 10.9)
    r.person("crew.a", 9.0, 7.0, 60)
    r.person("crew.c", 16.0, 6.0, 200)
    r.put("rug.6", 20.6, 3.2)
    r.cafe(19.2, 3.2)
    r.cafe(22.0, 3.2)
    r.hedge(4.6, 8.6)
    return r


def eastgal():
    r = Room("eastgal")
    r.wall("n", 0.8, ["bench.2", 0.3, "bench.2"])
    r.wall("n", 12.4, ["vend.drink", "vend.snack", 0.3, "bench.2"])
    r.wall("s", 12.4, ["bench.2", 0.3, "bin.sort"])
    r.tree(15.2, 5.8)
    r.wall("s", 0.8, ["rack.news", 0.3, "bench.2"])
    r.person("crew.c", 9.6, 5.4, 220)
    r.put("rug.3", 4.4, 8.9)
    # No carpet at the second table: the letter of the ships lies beside it.
    for y in (8.9, 3.1):
        r.cafe(4.4, y)
    return r


def canteen():
    r = Room("canteen", "fit:bright", window=(2, 2, 26, 20))
    run = r.along(["bar.end.l", "bar.mid.2", "bar.mid.2", "bar.mid.2", "bar.mid.1", "bar.end.r"], 17.0, 4.4, 180, "fit:warm")
    r.on(run[1], "top.1", "bar.taps", 180)
    r.on(run[4], "top.1", "bar.case.1")
    r.wall("s", 4.0, ["fridge.1", "fridge.1", "kitchen.prep.2", "kitchen.range.2", "kitchen.range.2", "kitchen.prep.2", "kitchen.sink.2"])
    for i, x in enumerate((4.0, 8.0, 12.0, 16.0, 20.0)):
        for y in (9.0, 12.6):
            r.put("rug.3", x, y, 0, "cargo:amber" if (i + (y > 10)) % 2 else "fit:warm")
            if i % 2:
                r.cafe(x, y, 45)
            else:
                r.cafe(x, y)
    for y in (3.0, 6.6, 10.2, 13.8):
        r.put("rug.3", 23.6, y, 90, "cargo:amber")
        r.put("booth.seat", 23.6, y + 1.2, 0, "fit:warm")
        r.supper(r.put("table.cafe", 23.6, y))
        r.put("booth.seat", 23.6, y - 1.2, 180, "fit:warm")
    # Green between the tables and a quiet row of benches at the back.
    for x in (6.0, 14.0, 18.0):
        r.hedge(x, 10.8, 90)
    for x in (8.4, 15.5):
        r.put("bench.2", x, 17.6)
        r.hedge(x + 2.1, 17.6, 0, ("plant.flowers", "plant.fern", "plant.flowers"))
    for y in (17.0,):
        r.tree(4.0, y)
        r.tree(20.4, y + 0.8)
    r.wall("n", 1.2, ["vend.drink", "vend.snack", 0.3, "bin.sort"])
    r.person("crew.b", 12.0, 3.2, 180)
    r.person("crew.a", 12.4, 6.0, 180)
    r.person("sit.a", 23.2, 7.7, 0)
    r.person("crew.c", 14.0, 15.4, 0)
    return r


def zenith():
    """The bar with the view: a wall of bottles beside the door says what it is, then the long bar under the glass, booths
    and trees."""
    r = Room("zenith", "fit:warm", window=(0, 18, 16, 42))
    run = r.along(["bar.end.l"] + ["bar.mid.2"] * 5 + ["bar.end.r"], 12.6, 32.0, 270)
    r.on(run[1], "top.1", "bar.taps", 180)
    r.on(run[3], "top.1", "bar.taps", 180)
    for i in range(11):
        r.put("stool.bar", 11.55, 20.9 + i * 1.02, 90)
    # Low back bar under the glass: bottles on the counter, the view above it.
    r.on(run[2], "top.1", "bar.case.1")
    r.on(run[5], "top.1", "bar.case.1")
    for i in range(6):
        b = r.put("bar.back.2", 15.35, 21.0 + i * 2.0, 270)
        r.on(b, "top.1", "fill.bottles")
    # Beside the door, with its front to everybody who comes in from the south and to the camera.
    r.wall("n", 12.2, ["bar.wall.3"], gap=0)
    top = r.along(["bar.end.l", "bar.mid.2", "bar.mid.1", "bar.end.r"], 10.7, 43.7)
    r.on(top[1], "top.1", "bar.taps", 180)
    r.on(top[2], "top.1", "bar.case.1")
    for i in range(5):
        r.put("stool.bar", 11.2 + i * 1.0, 42.65)
    r.put("rug.6", 12.6, 42.3, 0, "cargo:red")
    for y in (8.0, 14.0, 20.0, 26.0, 32.0, 38.0):
        r.put("rug.4", 2.6, y, 90, "cargo:red")
        _nook(r, 2.6, y)
    # A runner along the stools, and a carpet for the tables beside the glass.
    for y in (22.5, 25.5, 28.5, 31.5):
        r.put("rug.3", 11.2, y, 90, "cargo:red")
    for y in (11.0, 23.0, 35.0):
        r.hedge(1.6, y)
    for y in (6.0, 10.0, 14.0):
        r.put("rug.4", 11.0, y, 90)
        r.cafe(11.0, y)
    for i, (x, y) in enumerate(((7.4, 21.6), (7.0, 25.4), (7.4, 29.2), (7.0, 33.0))):
        r.put("rug.4", x, y, 0, "cargo:red")
        r.cafe(x, y, 45 * (i % 2), 4)
    r.tree(8.0, 8.0 - 4.4)
    r.tree(7.0, 17.0)
    r.tree(12.6, 36.0)
    r.wall("e", 2.0, ["slats.2", "slats.2", "slats.2", "slats.2"])
    r.wall("s", 1.0, ["bench.2"])
    r.person("crew.b", 13.8, 26.0, 90 + 180)
    r.person("crew.a", 10.6, 29.4, 90)
    r.person("sit.a", 2.1, 27.4, 0)
    r.person("sit.c", 2.1, 33.4, 0)
    return r


def view():
    """Stand for spectators above the arena."""
    r = Room("view")
    for x in (2.9, 9.7, 24.0, 31.0):
        r.seats(x + 6.4, 1.35, 180, 2)
        if x < 20:  # the stair to the arena and the lift come out behind the others
            r.seats(x + 6.4, 3.35, 180, 2)
    r.green(20.0, 1.4)
    r.wall("n", 1.0, ["vend.drink", "vend.snack", 0.3, "bin.sort", 0.4, "bench.2"])
    r.green(26.4, 7.0, "plant.fern")
    r.person("sit.a", 5.0, 1.5, 180)
    r.person("crew.a", 18.0, 4.4, 160)
    return r


def dcontrol():
    r = Room("dcontrol")
    r.wall("s", 1.6, ["screen.wall.4", "screen.wall.4"])
    for y in (3.5, 8.0):
        r.put("rug.6", 6.0, y)
    r.consoles(9.0, 4.4, 3, 180)
    r.consoles(9.0, 8.8, 3, 180)
    r.wall("n", 0.9, ["locker.row.2", 0.2, "rack.drones.3", "rack.drones.3", 0.2, "vend.drink"])
    r.put("mark.drone.3", 4.2, 13.4)
    r.wall("e", 4.2, ["cabinet.power"] * 3)
    r.put("console.drone", 10.5, 9.0, 90)
    r.green(1.1, 15.6)
    r.wall("w", 6.4, ["bench.2"])
    r.person("sit.b", 6.0, 3.2, 0)
    r.person("crew.c", 6.0, 12.2, 0)
    return r


def hq():
    """The Watch at home: cells and the desk where people are booked in on the north side, screens in the west,
    the briefing table in the middle, and the evidence store behind mesh in the south-east corner."""
    r = Room("hq", "fit:dark")
    # Three cells; the one next to the desk is open. Each has a bunk and a toilet.
    for i in range(3):
        x = 1.75 + 3.05 * i
        r.put("cell.open.3" if i == 2 else "cell.front.3", x, 14.8)
        r.put("cell.side.3", x + 1.525, 16.35, 90)
        r.put("bunk.cell", x - 0.95, 16.75)
        r.put("toilet.steel", x + 0.95, 17.45)
    # Booking: the desk, the wall for the picture and its camera.
    run = r.along(["hero.end.l", "hero.mid.2", "hero.end.r"], 11.6, 14.6)
    r.on(run[1], "top.1", "top.monitor", 180)
    r.on(run[2], "top.1", "top.trays")
    r.put("chair.desk", 13.6, 15.7)
    # The first screen that somebody sees who comes in: a live camera hangs in it.
    r.wall("n", 14.9, ["screen.wall.2"])
    r.wall("n", 18.0, ["mug.wall.1"])
    r.put("camera.stand", 18.55, 15.3, 180)
    r.wall("e", 14.6, ["rack.duty.2"])
    # Watch over the station.
    r.wall("w", 0.5, ["rack.gun", "rack.gun", "rack.duty.2", 0.5, "screen.wall.4", 0.4, "board.case.2"])
    r.consoles(2.9, 12.0, 3, 270)
    # Briefing.
    r.put("rug.6", 9.0, 8.6)
    t = r.put("table.council", 9.0, 8.6)
    for k in (-1.8, -0.6, 0.6, 1.8):
        r.put("chair.desk", 9 + k, 7.0, 180)
        r.put("chair.desk", 9 + k, 10.2, 0)
    r.on(t, "top.3", "top.tablet")
    r.on(t, "top.6", "top.mug")
    r.put("lectern.1", 13.3, 8.6, 270)
    # Evidence store: mesh on two sides, its gate opens towards the briefing.
    for y in (1.25, 3.25, 5.25):
        r.put("fence.mesh.2", 13.6, y, 90)
    r.put("fence.gate.2", 14.7, 6.3)
    r.put("fence.leaf.1", 13.78, 5.7, 90)
    r.put("fence.mesh.2", 16.7, 6.3)
    r.put("fence.mesh.2", 18.7, 6.3)
    r.wall("e", 0.5, ["rack.evidence.2", "rack.evidence.2"])
    r.wall("s", 14.2, ["rack.evidence.2", "rack.evidence.2"])
    r.put("rack.evidence.2", 17.2, 5.7)
    t = r.put("table.long", 16.4, 3.2)
    r.put("crate.s", 15.7, 3.2, 10, "cargo:amber", 0.58)
    r.put("crate.s", 17.2, 3.25, 0, "cargo:white", 0.58)
    # Low things only: against the wall behind the camera stands no tall one.
    r.wall("s", 1.2, ["bench.2", 0.3, "bench.2"])
    r.wall("s", 7.0, ["locker.row.2", "locker.row.2", 0.3, "cooler.1", 0.2, "bin.sort"])
    r.wall("e", 7.4, ["bench.2"])
    r.person("sit.a", 8.4, 10.3, 0)
    r.person("crew.b", 13.9, 8.6, 270)
    return r


def library():
    r = Room("library", "fit:warm")
    r.put("rug.6", 13.4, 3.4)
    r.put("rug.3", 4.0, 2.6)
    for y in (7.0, 9.6, 12.2):
        for x in (3.0, 5.05, 13.0, 15.05):
            s = r.put("shelf.office", x, y)
            r.fill(s, "books", "books", "books")
            s = r.put("shelf.office", x, y + 0.5, 180)
            r.fill(s, "books", "boxes", "books")
    for s in r.wall("w", 2.0, ["shelf.office"] * 2) + r.wall("n", 0.8, ["shelf.office"] * 3) + r.wall("n", 12.6, ["shelf.office"] * 2):
        r.fill(s, "books", "books", "books")
    r.desk(3.6, 2.6, 0, ("top.lamp", "top.trays"))
    for x in (13.4,):
        t = r.put("table.long", x, 3.4)
        r.on(t, "top.1", "top.lamp")
        r.on(t, "top.3", "top.lamp")
        for s in (-1, 1):
            for k in (-1, 0, 1):
                r.put("chair.cafe", x + k, 3.4 + s * 0.8, 0 if s > 0 else 180)
    r.tree(9.0, 10.0)
    r.green(16.9, 16.9, "plant.fern")
    r.person("sit.a", 12.4, 4.2, 0)
    r.person("crew.c", 9.6, 6.4, 200)
    return r


# ---- deck 1: works. The machines come from the factory lane; the middle of each hall stays free. ------
def hopper():
    """Ore hoppers. The belt in front of them is a real one (keystone-sorting in factory-line-designs.ts)."""
    r = Room("hopper", window=(0, 0, 24, 20))
    for x, paint in ((4.0, "amber"), (9.0, "dark"), (31.0, "dark"), (36.0, "amber")):
        r.put("hopper.4", x, 14.0, 0, "cargo:" + paint)  # so far from the wall that its name shows over them
    for x in (11.4, 26.0):
        r.put("gantry.4", x + 2, 17.6 - 6.4)
    r.put("gantry.stair", 9.4, 11.2)
    r.put("gantry.stair", 32.0, 11.2, 180)
    for x, turn in ((15.4, 270), (26.0, 90)):  # nobody falls off the far end
        r.put("gantry.edge.1", x, 11.2, turn, "safety", 3.0)
    r.wall("s", 1.0, ["cabinet.power"] * 3 + [0.4, "bench.work.3", 0.4, "locker.row.2", 0.4, "crate.stack.b"])
    r.wall("s", 24.0, ["barrel.4", "barrel.4", 0.4, ("tank.2", "cargo:blue"), 0.2, ("tank.2", "cargo:blue"), 0.2, ("tank.2", "cargo:red")])
    r.put("cart.tool", 20.0, 2.6, 20, "cargo:red")
    r.person("crew.b", 14.0, 8.4, 60)
    return r


def refinery():
    """Tanks and pipes around the working floor. Its machines and belts are real production lines (keystone-sheets, -press,
    -glass and -crystals in factory-line-designs.ts) and stand in x 25-46, y 4-30 and x 4-17, y 6-27."""
    r = Room("refinery", window=(4, 20, 34, 46))
    r.pipe_returns = True
    # The paint of a tank says what is in it: water blue, fuel red, acid amber, gases white.
    for y, paint in ((6.0, "red"), (10.6, "red"), (26.0, "amber"), (30.6, "amber"), (35.2, "white"), (39.8, "white")):
        r.put("tank.4", 2.6, y, 90, "cargo:" + paint)
    for x, paint in ((6.8, "blue"), (11.4, "blue"), (29.0, "amber"), (33.6, "red")):
        r.put("tank.4", x, 45.2, 0, "cargo:" + paint)
    for x, paint in ((28.0, "blue"), (30.4, "blue"), (32.8, "white"), (35.2, "white")):
        r.put("tank.2", x, 1.6, 180, "cargo:" + paint)
    r.put("gantry.stair", 6.9, 23.4, 90)
    for y in (27.5, 31.5, 35.5):
        r.put("gantry.4", 6.9, y, 90)
    r.put("gantry.edge.1", 6.9, 37.5, 0, "safety", 3.0)
    for i in range(12):
        r.put("pipe." + ("valve" if i in (3, 8) else "tee" if i == 5 else "straight"), 9.0 + i, 40.6, 0, "cargo:amber")
    r.put("pipe.pump", 21.5, 40.6, 0, "cargo:amber")
    for i in range(5):
        r.put("pipe.straight", 14.0, 39.6 - i, 90, "cargo:amber")
    for x, y in ((7.5, 40.6), (23.5, 40.6), (14.0, 34.3)):  # each end of the line has its tank
        r.put("tank.2", x, y, 0, "cargo:amber")
    for i in (0, 1, 3, 4, 5):
        r.put("rail.guard.2", 10.0 + 2 * i, 38.0)
    r.wall("e", 4.0, ["cabinet.power"] * 6 + [0.5, "bench.work.3", 0.4, "bench.work.3", 0.5, "locker.row.2", "locker.row.2"])
    r.wall("e", 24.0, [("tank.2", "cargo:red"), 0.3, ("tank.2", "cargo:red"), 0.3, ("tank.2", "cargo:amber"), 0.4, "barrel.4", "barrel.4"])
    r.wall("s", 2.0, ["crate.stack.a", "crate.stack.b", 0.6, "barrel.4", 0.4, "locker.row.2"])
    r.put("hopper.4", 43.6, 34.0, 0, "cargo:amber")
    r.put("cart.tool", 40.4, 35.6, 250, "cargo:red")
    r.put("drum.cable", 20.6, 8.6, 30, "cargo:amber")
    # What the lines made waits here for the warehouse.
    for x in (28.0, 32.0, 36.0):
        r.put("pallet", x, 34.0)
        for i, (dx, dy, z) in enumerate(((0, 0, 0.16), (0, 0, 1.01), (0.1, 1.2, 0))):
            r.put("crate.store", x + dx, 34.0 + dy, 0, ("cargo:amber", "cargo:dark", "cargo:white")[(i + int(x) // 4) % 3], z)
    r.put("lifter", 19.0, 26.4, 160)
    r.person("crew.b", 15.6, 28.2, 270)
    r.person("crew.c", 24.4, 33.0, 90)
    r.person("crew.a", 19.6, 35.4, 120)
    return r


def ware():
    """The big store: racks in streets, free ways from door to door."""
    r = Room("ware", window=(18, 14, 44, 40))
    colours = ("cargo:amber", "cargo:dark", "cargo:white", "cargo:blue", "cargo:dark", "cargo:amber", "cargo:red")
    n = 0
    for y in (6.0, 10.0, 26.0, 30.0, 34.0):
        for x in [8 + 3.07 * i for i in range(6)] + [38 + 3.07 * i for i in range(6)]:
            s = r.put("rack.pallet.3", x, y)
            for k in range(1, 10):
                n += 1
                if (n * 7) % 5:
                    r.on(s, f"crate.{k}", "crate.store", 0, colours[(n * 3) % 7])
    r.wall("n", 10.6, ["crate.stack.a", "crate.stack.b", 0.8, "cage.2", "cage.2", "cage.2", 0.8, "crate.stack.b", "crate.stack.a"])
    r.wall("n", 36.0, ["crate.stack.b", "crate.stack.a", 1.0, "barrel.4", "barrel.4", "barrel.4", 1.0, "crate.stack.a", "crate.stack.b"])
    r.put("lifter", 30.0, 27.8, 30)
    r.put("pallet", 31.4, 29.6, 20, "cargo:amber")
    r.put("crate.m", 31.4, 29.6, 20, "cargo:white", 0.16)
    r.put("lifter", 27.0, 16.0, 200)
    d = r.put("desk.staff.l", 4.0, 32.0, 90)
    r.on(d, "top.1", "top.monitor", 180)
    # Between the racks: the way of the lifters in paint, and beside it what goes out next.
    for x in (8, 16, 40, 48, 54):
        r.put("mark.line.4", x, 22.6)
    for x, turn in ((12.0, 90), (22.0, 90), (44.0, 90)):
        r.put("mark.arrow.2", x, 20.0, turn)
    r.put("mark.arrow.2", 27.0, 5.0, 180)
    for k, x in enumerate((10.4, 14.4, 18.4, 41.6, 50.4)):
        lot(r, x, 14.4, k)
    for x in (22.0, 54.4):
        r.put("bench.work.3", x, 14.6)
    r.person("crew.b", 28.6, 27.0, 200)
    r.person("crew.a", 32.4, 22.0, 60)
    return r


def recycle():
    """Its line is real (keystone-recycling in factory-line-designs.ts). The hoppers stand behind it: in front they
    would hide where it begins."""
    r = Room("recycle")
    for y, paint in ((13.0, "red"), (17.2, "dark")):
        r.put("hopper.4", 2.5, y, 90, "cargo:" + paint)
    r.wall("e", 2.0, ["crate.stack.a", "crate.stack.b", 0.4, "barrel.4", "barrel.4", 0.4, "cabinet.power", "cabinet.power", 0.4, "locker.row.2"])
    r.wall("w", 0.6, ["bench.work.3", 0.3, "cage.2"])
    r.wall("s", 3.0, ["bin.sort", "bin.sort", 0.3, ("crate.l", "cargo:dark"), 0.2, ("crate.l", "cargo:red"), 0.3, ("barrel.4", "cargo:blue")])
    r.put("arm.loader", 15.4, 12.0, 160)
    r.put("cart.tool", 6.4, 12.0, 20, "cargo:red")
    # What comes in lies in heaps by kind, and what is sorted stands in cages at the back.
    # The bent sheets lean on the wall between two low heaps, where nothing tall stands before them.
    r.put("junk.scrap.l", 17.9, 16.2, 270)
    r.wall("e", 17.9, ["junk.panels"])
    r.put("heap.parts", 18.5, 21.1, 270)
    r.put("junk.machine", 15.6, 18.4, 200)
    r.put("lifter", 15.4, 20.8, 160, "safety")
    r.wall("n", 14.6, [("cage.2", "cargo:amber"), ("cage.2", "cargo:blue")])
    r.wall("n", 0.6, [("crate.l", "cargo:red"), ("crate.l", "cargo:blue"), 0.2, ("barrel.4", "cargo:amber")])
    r.wall("w", 6.6, [("crate.stack.c", "cargo:amber"), 0.3, ("barrel.4", "cargo:red")])
    r.person("crew.a", 9.0, 11.6, 0)
    return r


def lifth():
    r = Room("lifth")
    r.wall("n", 0.8, [("locker.row.2", "cargo:" + c) for c in ("blue", "red", "amber")])
    r.wall("n", 13.0, [("cabinet.power", "cargo:amber")] * 2 + [0.3, "bench.2", 0.2, "bin.sort"])
    r.wall("w", 12.6, ["crate.stack.c", 0.4, "barrel.4", 0.4, "crate.stack.a"])[-1]["draw_offset"] = (0, -0.34)
    # What came down waits on a pallet between the lifts and the street.
    r.put("pallet", 13.0, 14.4, 0, "cargo:amber")
    r.put("crate.m", 13.0, 14.4, 4, "cargo:blue", 0.16)
    r.put("crate.s", 13.0, 14.4, 14, "cargo:amber", 0.96)
    r.person("crew.b", 9.0, 12.4, 40)
    return r


def wlock():
    """Between the wharf and the dust outside: suits come off, boots stay, and there is a shower. Each shift has
    lockers of its own colour."""
    r = Room("wlock")
    r.wall("e", 1.0, [("locker.row.2", "cargo:red"), ("locker.row.2", "cargo:red"), 0.3, "bench.2", 0.3, ("locker.row.2", "cargo:red")])
    r.wall("w", 1.0, ["wash.2", 0.2, "shower.1", "shower.1", "shower.1", 0.3, ("locker.row.2", "cargo:blue"), ("locker.row.2", "cargo:blue")])
    r.wall("n", 1.4, ["cabinet.power", "cabinet.power", 0.3, ("suit.stand.1", "cargo:blue"), 0.3, ("suit.stand.1", "cargo:blue")])
    r.wall("n", 13.0, [("suit.stand.1", "cargo:red"), 0.3, ("suit.stand.1", "cargo:red"), 0.3, "cabinet.medical"])
    for y in (2.6, 4.6):
        r.put("divider.2", 3.4, y, 90)
    for x, paint in ((5.6, "cargo:blue"), (14.6, "cargo:red")):
        r.put("rug.4", x, 6.5, 0, paint)
        r.put("bench.2", x, 7.4)
        r.put("rack.shoes.2", x, 8.3)
        # A double row of lockers in the middle, with a bench before each side.
        r.put("locker.row.2", x, 4.75, 180, paint)
        r.put("locker.row.2", x, 4.05, 0, paint)
        r.put("bench.2", x, 2.5, 180)
    r.wall("s", 13.4, ["bin.sort", 0.2, "rack.luggage.2"])
    r.wall("s", 4.6, ["shelf.linen.2"])
    r.put("cart.linen", 17.0, 2.6, 90)
    r.person("crew.b", 10.0, 6.4, 0)
    return r


def belts():
    """The conveyor hall. Its two long belts are real (keystone-street-west and -east in factory-line-designs.ts)."""
    r = Room("belts", window=(28, 0, 52, 12))
    for x, k in ((31.0, "a"), (35.5, "c"), (41.0, "a"), (76.0, "b"), (84.0, "c"), (92.0, "a"), (98.0, "b")):
        r.wall("n", x, ["crate.stack." + k])
    r.put("arm.loader", 39.0, 6.4, 180)
    r.put("arm.loader", 88.0, 6.4, 180)
    r.wall("n", 45.0, ["cabinet.power"] * 4 + [0.4, "bench.work.3"])
    r.wall("n", 114.0, ["cabinet.power"] * 3 + [0.4, "bench.work.3", 0.4, "locker.row.2"])
    r.wall("s", 118.0, ["barrel.4", "barrel.4", 0.4, "crate.stack.a"])
    r.wall("e", 3.0, [("tank.2", "cargo:red"), 0.3, ("tank.2", "cargo:blue")])
    r.put("lifter", 47.6, 7.2, 200)
    # Along the wall every load has its painted place; by the west gate those who drive have theirs.
    for k, x in enumerate((38.2, 79.6, 87.6, 95.0, 101.6, 105.0)):
        lot(r, x, 10.2, k)
    r.wall("n", 2.2, ["bench.2", 0.2, "vend.drink", "bin.sort", 0.3, ("locker.row.2", "cargo:amber"), ("locker.row.2", "cargo:blue")])
    r.wall("n", 55.4, ["cage.2", "cage.2", 0.4, "barrel.4"])
    for x in (24.0, 90.6, 120.0):
        r.put("mark.arrow.2", x, 7.7, 90)
    r.person("crew.b", 40.6, 8.2, 30)
    r.person("crew.a", 34.0, 6.4, 0)
    return r


def factory():
    """Assembly hall. Its machines and belts are real production lines (keystone-* in factory-line-designs.ts) and stand in
    x 3-33 and 35-63, y 5-23, in x 4-32, y 29-34 and in x 42-63, y 37-46. Here is only what stands around them.
    Gantries and cranes are in the plan (`gantries`, `cranes`); the ground below the travelling crane stays free for its crates."""
    r = Room("factory", window=(0, 14, 30, 40))
    r.wall("n", 1.0, ["bench.work.3", 0.4, "bench.work.3", 0.4, "rack.paint", 0.4, "cabinet.power", "cabinet.power", "cabinet.power", 0.4, "locker.row.2", "locker.row.2", 0.4, "bench.work.3", 0.4])
    r.wall("n", 42.0, ["bench.work.3", 0.4, "bench.work.3", 0.4, ("tank.2", "cargo:blue"), 0.2, ("tank.2", "cargo:red"), 0.4, "cabinet.power", "cabinet.power", "cabinet.power", 0.4, "locker.row.2"])
    r.wall("w", 2.0, ["crate.stack.a", "crate.stack.b", 0.4, "barrel.4", "barrel.4", 0.6, "crate.stack.a", 0.6, "bench.work.3", 0.4, "bench.work.3", 0.4, "cabinet.power", "cabinet.power"])
    r.wall("w", 43.6, ["locker.row.2", 0.4, "bench.work.3", 0.4, "crate.stack.b", 0.4, ("tank.2", "cargo:blue")])
    r.wall("e", 2.0, [("tank.4", "cargo:red"), 0.3, ("tank.4", "cargo:amber"), 0.3, ("tank.4", "cargo:amber"), 0.5, "cabinet.power", "cabinet.power", 0.5, "crate.stack.a", "crate.stack.b", 0.6, "bench.work.3", 0.4, "bench.work.3", 0.5, "crate.stack.a", 0.4, "barrel.4", "barrel.4", 0.5, "bench.work.3"])
    r.wall("s", 2.3, ["crate.stack.b", 0.15, "crate.stack.a"])
    r.wall("s", 33.1, [("hopper.4", "cargo:amber"), 0.4, ("hopper.4", "cargo:dark")])
    for x, y in ((15.4, 45.4), (26.0, 46.0), (44.0, 46.0)):
        r.put("cart.tool", x + 2.6, y + 1.4, 30, "cargo:red")
    for x in (12.0, 18.0):
        r.put("console.end", x, 27.4)
    # Yellow rails keep people off the hot side of the smelters.
    for x in (12.0, 14.0, 16.0, 42.0, 44.0, 46.0):
        r.put("rail.guard.2", x, 5.4)
    for x, y in ((8.0, 26.0), (24.0, 25.6)):
        r.put("barrel.4", x, y)
        r.put("cart.tool", x + 1.8, y + 0.2, 20, "cargo:red")
    r.put("drum.cable", 16.0, 35.6, 15, "cargo:amber")
    r.put("lifter", 24.0, 38.0, 200)
    r.put("crane.desk", 51.5, 30.5)
    r.person("crew.b", 13.6, 29.0, 200)
    r.person("crew.a", 20.0, 28.6, 0)
    r.person("crew.c", 11.0, 27.2, 90)
    return r


def wlobby():
    r = Room("wlobby")
    run = r.along(["hero.end.l", "hero.mid.2", "hero.end.r"], 9.0, 7.4)
    r.on(run[1], "top.1", "top.monitor", 180)
    r.on(run[0], "top.1", "top.trays")
    r.put("chair.desk", 11.0, 8.5, 0)
    r.wall("n", 1.0, ["slats.2", "chart.orbit", "slats.2", "shelf.office", 0.4, "locker.row.2"])
    r.wall("n", 20.4, ["locker.row.2"])
    r.wall("n", 31.2, ["vend.drink", "vend.snack", 0.2, "bin.sort"])
    r.wall("s", 6.4, ["bench.2", 0.2, "bench.2"])
    r.wall("s", 21.4, ["bench.2", 0.2, "rack.news"])
    r.green(5.6, 1.1, "plant.fern")
    r.tree(21.4, 10.0)
    r.person("crew.c", 10.8, 8.6, 0)
    r.person("crew.a", 14.4, 5.6, 70)
    r.put("rug.3", 14.2, 9.8)
    r.cafe(14.2, 9.8)
    return r


def life():
    """Air and water: tanks, pipes, green racks of plants."""
    r = Room("life")
    r.pipe_returns = True
    for x, paint in ((3.2, "blue"), (7.8, "blue"), (12.4, "white"), (17.0, "white")):
        r.put("tank.4", x, 23.2, 0, "cargo:" + paint)
    for x in (3.0, 12.4):  # water, and air
        pipe_loop(r, x, 20.6, "cargo:blue")
    for row, y in enumerate((5.0, 7.4, 12.6, 15.0)):  # the air plants stand between the pairs
        for i, x in enumerate((24.0, 26.1, 28.2, 30.3)):
            r.hedge(x, y, 0, ("plant.fern", "plant.big", "plant.fern") if (i + row) % 2 else ("plant.flowers", "plant.big", "plant.fern"))
    for x, paint in ((22.0, "white"), (24.4, "white"), (26.8, "blue"), (29.2, "blue")):
        r.put("tank.2", x, 24.6, 0, "cargo:" + paint)
    r.wall("w", 3.0, ["cabinet.power"] * 5 + [0.5, "bench.work.3", 0.4, "locker.row.2"])
    r.wall("s", 1.2, [("tank.2", "cargo:blue"), 0.2, ("tank.2", "cargo:blue"), 0.2, ("tank.2", "cargo:amber"), 0.4, "cabinet.power", "cabinet.power"])
    r.consoles(6.0, 9.0, 2)
    r.wall("e", 20.0, ["locker.row.2", "locker.row.2"])
    r.person("crew.b", 21.4, 10.6, 90)
    r.person("sit.a", 9.0, 10.1, 180)
    return r


def plant():
    """Power plant: the bases of the three reactors with their exchangers, the pipe rack, boards and tanks. The
    machines themselves (reactors, fuel, pumps, batteries, computers, console) come from the services list. The lines
    end at the pumps, tanks and batteries of that list: move them together."""
    r = Room("plant", window=(0, 18, 24, 40))
    r.pipe_returns = True
    cx, cy, rack = 22.0, 28.0, 35.9
    for x, size, cool, power, fuel, back in ((-12, "xl", (-0.7, 2.0), (-2.0,), -2.7, 3.35), (0, "xxl", (-3.4, -1.7, 1.7, 3.4), (-0.5, 0.4), -4.1, 4.65), (12, "xl", (-0.7, 2.0), (-2.0,), -2.7, 3.35)):
        r.put(f"plinth.{size}", cx + x, cy)
        for dx in cool:
            line = r.put(f"riser.cool.{size}", cx + x + dx, cy + back - 0.55)
            if x == 12 and dx == 2:
                # Keep the foot centred on the exchanger. Join the straight before the bend.
                line["draw_offset"] = (0, 0, 9)
        for dx in power:
            r.put(f"riser.power.{size}", cx + x + dx, cy + back - 0.5)
        inlet = r.put(f"riser.fuel.{size}", cx + x + fuel, cy + back - 0.3)
        if x == -12:
            # The first amber line has already turned toward the wall here.
            inlet["draw_offset"] = (0, 0.25)
    r.put("hoist.9", cx, cy, z=0.8)
    for s in (-1, 1):
        r.put("walkway.5", cx + s * 6.725, cy)
        r.put("riser.tank", cx + s * 12, cy + 9)
        r.put("board.main", cx + s * 17.5, 39.37)
        r.put("rack.end." + ("w" if s < 0 else "e"), cx + s * 14, rack)
        r.put("frame.battery", cx + s * 17, 22.0)
        for i in range(8):
            r.put("tray.cable.2", cx + s * 15.7, 24.3 + 2 * i)
    for i in range(6):
        r.put("rack.post", cx - 15 + 6 * i, rack)
    for i in range(4):
        r.put("rack.pipe.6", cx - 9 + 6 * i, rack)
    for x in (-12.2, -10.3, -2.1, -0.2, 1.7, 11.8, 13.7):  # the pumps
        # Under the two fuel tanks, join the nearer blue header.
        riser = r.put("riser.pump", cx + x - 0.35, cy + 5.9)
        if x in (-12.2, 11.8):
            riser["draw_offset"] = (0, -0.42)
        for y in (4.7,) if abs(x) < 5 else (3.7, 4.7):
            r.put("pipe.straight", cx + x + 0.35, cy + y, 90, "cargo:blue")["draw_offset"] = (0, 0.12)
    r.wall("n", 13.0, [("tank.2", "cargo:amber"), 0.2, ("tank.2", "cargo:amber"), 0.2, ("tank.2", "cargo:white"), 0.6] + ["cabinet.power"] * 6)
    r.wall("e", 11.0, ["bench.work.3", 0.4, "locker.row.2"])
    r.wall("e", 24.6, [("tank.4", "cargo:blue"), 0.4, ("tank.4", "cargo:blue")])
    r.wall("w", 9.0, ["bench.work.3", 0.4, "locker.row.2"])  # and then the hoist
    r.wall("w", 24.6, [("tank.4", "cargo:blue"), 0.4, "locker.row.2"])
    r.consoles(11.0, 14.0, 3)
    r.consoles(27.0, 14.0, 3)
    r.wall("s", 2.0, ["crate.stack.a", 0.4, "barrel.4", 0.4, "drum.cable", 0.4, "cabinet.power", "cabinet.power"])
    r.wall("s", 28.0, ["crate.stack.b", 0.4, "barrel.4", 0.4, "bench.work.3", 0.4])
    r.person("crew.b", 15.0, 20.6, 200)
    r.person("sit.a", 14.0, 15.1, 180)
    return r


def shops():
    """Workshops for parts of ships, a bay for each kind: from the street a length of hull on its cradles and engines
    beside it, from the shield hall engines to the left and armour plates to the right, all with their benches behind
    them. Its line is real (keystone-drones in factory-line-designs.ts)."""
    r = Room("shops", window=(0, 14, 24, 40))
    r.put("hull.section.6", 12.5, 20.5)
    r.put("arm.loader", 7.0, 20.5, 180)
    r.put("cart.tool", 17.4, 20.0, 30, "cargo:red")
    for x in (5.0, 8.2):
        r.put("bench.work.3", x, 30.0)
    r.put("engine.stand.3", 13.5, 30.0, 0, "cargo:red")
    r.put("engine.stand.3", 17.5, 30.0, 0, "cargo:amber")
    r.put("cart.tool", 10.9, 28.4, 30, "cargo:red")
    # Bays along the way from the shield hall.
    for x, paint in ((6.5, "cargo:blue"), (11.0, "cargo:red"), (15.5, "cargo:amber")):
        r.put("engine.stand.3", x, 7.5, 0, paint)
    for x, paint, plate in ((27.5, "cargo:red", "plate.hull.2"), (31.5, "cargo:amber", "plate.hull.open.2"), (35.5, "cargo:blue", "plate.hull.2")):
        r.on(r.put("frame.wall.3", x, 7.5, 0, paint), "panel", plate)
    for x in (5.0, 8.2, 14.0, 17.2, 27.5, 30.7, 36.0):
        r.put("bench.work.3", x, 13.0)
    r.put("cart.tool", 11.0, 11.6, 30, "cargo:red")
    r.put("cart.tool", 33.4, 11.6, 200, "cargo:red")
    for i, s in enumerate(r.wall("w", 3.0, ["shelf"] * 8)):
        r.fill(s, *BOX)
    for s in r.wall("e", 3.0, ["shelf"] * 6):
        r.fill(s, *BOX)
    r.wall("n", 1.0, ["rack.paint", "rack.paint", 0.4, "cabinet.power", "cabinet.power", "cabinet.power", 0.4, "locker.row.2", "locker.row.2"])
    r.wall("n", 32.0, ["locker.row.2", "locker.row.2", 0.4, "tank.2"])
    r.put("arm.loader", 34.0, 21.0, 180)
    r.put("crate.stack.b", 39.0, 19.6)
    r.put("crate.stack.a", 39.0, 17.2, 90)
    r.put("drum.cable", 3.8, 23.2, 30, "cargo:amber")
    r.wall("s", 2.0, ["barrel.4", "barrel.4", 0.4, "crate.stack.b"])
    r.person("crew.a", 8.6, 28.8, 180)
    r.person("crew.b", 12.0, 14.6, 40)
    return r


def shield():
    r = Room("shield")
    r.pipe_returns = True
    for x, paint in ((4.0, "blue"), (8.6, "blue"), (31.0, "blue"), (35.6, "white"), (40.2, "white")):
        r.put("tank.4", x, 3.0, 180, "cargo:" + paint)
    # Switchgear in blocks with what the crew needs between them, not one row of twenty doors.
    r.wall("n", 1.0, [("cabinet.power", "cargo:blue")] * 3 + [0.4, "bench.work.3", 0.4] + [("cabinet.power", "cargo:amber")] * 3
           + [0.4, "locker.row.2"])
    row = r.wall("n", 27.0, ["locker.row.2", 0.4] + [("cabinet.power", "cargo:amber")] * 3 + [0.4, "bench.work.3", 0.4]
                 + [("cabinet.power", "cargo:red")] * 3 + [0.4, "shelf"])
    r.fill(row[-1], "fuses", "boxes", "coils")
    # Finished shells of generators wait for the lift.
    for i, x in enumerate((13.0, 15.0, 29.0, 31.0)):
        r.put("pallet", x, 12.6, 0, "cargo:amber")
        r.put("crate.m", x, 12.6, 0, CARGO[i], 0.16)
    for i in range(19):  # one cooling line from the tanks in the west to the one in the east
        if i not in (9, 10):
            r.put("pipe." + ("valve" if i in (4, 14) else "straight"), 11.0 + i, 3.0, 0, "cargo:blue")
    r.put("pipe.pump", 20.5, 3.0, 0, "cargo:blue")
    r.consoles(19.0, 8.4, 3)
    r.wall("w", 7.4, ["bench.work.3", 0.4, "locker.row.2"])
    r.wall("e", 7.4, ["bench.work.3", 0.4, "locker.row.2"])
    r.person("sit.a", 22.0, 9.5, 180)
    r.person("crew.b", 12.0, 8.0, 90)
    return r


SCENES = dict(wharf=wharf, lounge=lounge, liner=liner, eva=eva, interview=interview, secoff=secoff, promw=promw, evashop=evashop, row=row,
              powershop=powershop, mounts=mounts, paintshop=paintshop, hall=hall, refitgal=refitgal, refit=refit, lobby=lobby, ready=ready,
              gunsmith=gunsmith, vacuum=vacuum, drones=drones, street=street, exchange=exchange, fcheck=fcheck, vault=vault, flift=flift, cargo=cargo, cargolift=cargolift,
              mess=mess, h1=h1, h2=h2, h3=h3, ore=ore, ring=ring, council=council, director=director, quarters=quarters, guild=guild,
              fcontrol=fcontrol, westgal=westgal, eastgal=eastgal, canteen=canteen, zenith=zenith, view=view, dcontrol=dcontrol, hq=hq,
              library=library, hopper=hopper, refinery=refinery, ware=ware, recycle=recycle, lifth=lifth, wlock=wlock, belts=belts,
              factory=factory, wlobby=wlobby, life=life, plant=plant, shops=shops, shield=shield)
