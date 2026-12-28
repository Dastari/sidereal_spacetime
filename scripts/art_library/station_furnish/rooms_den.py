"""The rooms of the port at the far gate, station-nelcynda.v1.json.

It was a mine: ore came up at the dock, went through the crusher, the wash and the assay room, and the crew slept
beside the plant. Nobody runs that any more. The crusher hall is where everybody meets, the tool store sells over a
cage, the decon lock is a doctor's, and stalls stand between the tanks of the wash. The old machines stay where they
were: dead, cut open, or used as something else. What broke lies where it fell."""

from clash import FRAME
from rooms import BACK, FACTS, Room

RED, AMBER, BLUE, DARK, WHITE = "cargo:red", "cargo:amber", "cargo:blue", "cargo:dark", "cargo:white"
REAR = {p["id"]: max(0.0, p["bounds"][1][1]) for p in FACTS}


def junk(r, *things):
    """Rubbish on the floor: piece, x, y and turn."""
    for piece, x, y, *turn in things:
        r.put(piece, x, y, *(turn or (0,)))


def hang(r, side, things):
    """What is screwed to a wall: piece and where along it. Its back touches the face of the wall."""
    for piece, at in things:
        back = BACK + REAR[piece]
        x, y, turn = {"n": (at, r.d - back, 0), "s": (at, back, 180), "e": (r.w - back, at, 270), "w": (back, at, 90)}[side]
        r.put(piece, round(x, 3), round(y, 3), turn)


def header(r, side, at, piece, up=0.6):
    """A sign on the lintel of the door at `at`: its back touches the face of the header."""
    kind = next(k for s, a, _, k in r.doors if s == side and abs(a - at) < 0.01)
    back = FRAME[kind][0] + 0.10 + REAR[piece] + 0.004
    x, y, turn = {"n": (at, r.d - back, 0), "s": (at, back, 180), "e": (r.w - back, at, 270), "w": (back, at, 90)}[side]
    r.put(piece, round(x, 3), round(y, 3), turn, None, up)


def hall():
    """The crusher hall: a bar on dead rollers in the south, race boards on a frame at the edge of the pit in the north."""
    r = Room("hall")
    # The bar looks into the room; who serves has the old wall behind.
    run = r.along(["den.bar.2", "den.bar.2", "den.bar.2"], 17.0, 1.5, 180)
    r.on(run[0], "top.1", "good.bottle")
    r.on(run[1], "top.1", "bar.taps", 180)
    r.on(run[1], "top.2", "good.cup")
    r.on(run[2], "top.2", "good.bottle")
    for x in (11.8, 13.1, 14.4, 15.7):
        r.put("den.seat.can", x, 2.55, 0)
    r.put("barrel", 10.6, 0.65, 0, RED)
    r.put("barrel", 17.6, 0.7, 0, DARK)
    # Two tables with what people lay down before they sit.
    r.put("den.table.guns", 14.8, 6.3, 10)
    for x, y, t in ((13.8, 6.6, 80), (15.8, 6.0, 260), (14.9, 7.3, 10)):
        r.put("den.seat.can", x, y, t)
    # The west end looks over the pit.
    r.put("den.bench.red", 3.0, 0.75, 180)
    t = r.put("table.low", 3.0, 1.9, 0, RED)
    r.on(t, "top.1", "good.cup")
    r.put("den.rack.7", 3.6, 7.3, 0)
    r.put("den.column", 4.95, 0.62, 180)
    hang(r, "s", (("den.tube.red", 11.6), ("den.tube.red", 16.2), ("den.sign.bar", 13.9), ("den.bullets.2", 18.6), ("den.string.4", 19.4)))
    # The crowd has one way through: from the lock in the west to the stairs and the cage.
    r.put("junk.tracks", 6.4, 4.0, 2)
    r.put("junk.tracks", 11.2, 4.4, 4)
    r.put("junk.tracks", 18.4, 5.0, 176)
    hang(r, "e", (("den.dart.1", 6.9), ("den.cagelamp.red", 7.95)))
    hang(r, "w", (("den.cagelamp.cold", 7.6), ("den.cagelamp.violet", 1.1)))
    hang(r, "n", (("den.board.m.luck", 14.0),))
    header(r, "n", 18.0, "den.sign.shop")
    r.put("den.lamp.red", 18.6, 0.8, 200)
    r.put("den.lamp.cold", 21.3, 0.7, 210)
    junk(r, ("junk.crate", 1.5, 8.0 - 7.2, 12), ("junk.cans", 5.4, 1.9, 40), ("scatter.a", 1.8, 5.9, 20), ("scatter.b", 13.4, 4.6, 200), ("junk.cans", 17.7, 4.4, 10),
         ("junk.oil", 15.0, 4.4, 30), ("heap.bottles", 20.0, 0.8, 180), ("junk.trays", 9.0, 1.6, 70), ("junk.cables", 9.0, 6.6, 60))
    r.person("sit.a", 2.49, 0.86, 180)
    r.person("crew.b", 14.4, 0.6, 180)
    return r


def pit_walls():
    """The walls over the pit, seen from the hall: the odds of races that nobody flew."""
    r = Room("v-pit")
    hang(r, "n", (("den.board.xl.odds", 2.0), ("den.board.l.odds", 4.4), ("den.string.4", 7.2)))
    hang(r, "w", (("den.string.4", 5.6), ("den.cagelamp.amber", 2.6)))
    return r


def walk():
    """The bridge over the pit: grates, and light that comes up from below."""
    r = Room("walk")
    r.put("den.lamp.cold", 3.4, 3.0, 300)
    junk(r, ("junk.cans", 1.5, 5.0, 60), ("junk.trays", 3.4, 0.9, 100))
    return r


def pit():
    """Where the ore was broken. The machine is dead; people stand round it when a race runs on the boards."""
    r = Room("pit")
    r.put("den.crusher", 2.75, 7.17, 0, AMBER)
    r.put("den.conveyor.6", 2.75, 3.05, 90, RED)
    hang(r, "w", (("den.tube.red", 1.4), ("den.string.4", 4.2)))
    hang(r, "n", (("den.cagelamp.amber", 6.0), ("den.sign.pit", 11.4), ("den.old.crusher", 8.3), ("den.cagelamp.red", 10.1)))
    r.put("den.lamp.amber", 11.8, 7.9, 330)
    r.put("den.table.guns", 11.7, 5.0, 5)
    r.put("den.seat.can", 11.5, 6.0, 10)
    r.put("den.seat.can", 11.9, 4.0, 190)
    hang(r, "e", (("den.dart.1", 1.8), ("den.cagelamp.amber", 4.0)))
    junk(r, ("junk.scrap.l", 5.6, 1.5, 0), ("heap.corner", 1.0, 1.1, 90), ("junk.tyres", 12.0, 0.9, 0), ("junk.oil", 9.0, 8.0, 0),
         ("scatter.b", 11.0, 6.6, 40), ("junk.leak", 6.4, 7.6, 0))
    return r


def store():
    """The tool store: everything behind a cage. Goods come over the counter, what people pledge is locked up."""
    r = Room("store")
    # The whole front is bars; three panes with a tray under each, where the light is.
    r.along(["den.glass.2", "den.glass.2", "den.glass.2"], 2.0, 1.0, 0)
    r.wall("n", 3.0, ["shelf", "shelf", "shelf"], gap=0)
    shelves = [q for q in r.rows if q["piece"] == "shelf"]
    more = r.wall("e", 2.0, ["shelf", "shelf"], gap=0)
    for q, fill in zip(shelves + more, ("boxes", "mixed", "tubes", "coils", "boxes")):
        r.fill(q, fill)
    r.put("shelf.gondola", 7.0, 4.5)
    # Somebody's engine, until somebody pays.
    r.put("den.pledge.3", 4.0, 4.6, 0)
    hang(r, "n", (("den.tube.teal", 1.4), ("den.cagelamp.teal", 2.7), ("den.old.tools", 4.1), ("den.string.2", 6.7)))
    hang(r, "e", (("den.tube.teal", 1.25), ("den.string.4", 4.2), ("den.drop.1", 7.0)))
    r.put("den.lamp.floor", 8.6, 1.0, 0)
    r.put("den.suitcase", 8.6, 2.4, 280)
    junk(r, ("junk.crate", 9.1, 1.1, 190), ("junk.cables", 7.6, 2.7, 50), ("junk.trays", 2.5, 6.4, 100), ("junk.cans", 2.2, 3.2, 10))
    r.person("crew.c", 5.0, 2.2, 0)
    return r


def quay():
    """The ore dock. Ships still come; nobody has swept since the last load."""
    r = Room("quay")
    r.put("seat.row.3", 1.0, 3.5, 90, RED)
    r.wall("s", 1.0, ["vend.drink"])
    r.put("den.tank.2", 19.0, 5.5, 0, RED)
    r.put("pipe.pump", 21.0, 5.5, 0, AMBER)
    r.put("den.pipe.down", 22.5, 5.5, 0)
    r.wall("s", 4.0, ["rack.pallet.3"], AMBER)
    r.put("crate.stack.a", 8.0, 1.35, 0, DARK)
    r.put("drum.cable", 3.1, 0.8, 10, RED)
    # Three pools of light: the floodlight at the berth, the tube over the board, red in the corner of the pump.
    hang(r, "n", (("den.tube.cold", 11.5), ("den.net.2", 16.4), ("den.tube.dead", 18.4), ("den.notice.2", 21.2), ("den.cagelamp.red", 23.0)))
    hang(r, "e", (("den.cagelamp.green", 6.0),))
    hang(r, "w", (("den.cagelamp.red", 1.5), ("den.bracket", 5.5), ("den.old.dock", 3.4)))
    r.put("den.hose.floor.3", 13.2, 4.6, 80)
    r.put("den.lamp.cold", 7.6, 6.0, 330)
    r.put("den.lamp.red", 23.3, 6.3, 330)
    junk(r, ("junk.scrap.s", 1.5, 5.9, 20), ("heap.packs", 22.0, 0.75 + 5.52, 0), ("junk.tracks", 10.2, 3.3, 0), ("junk.tracks", 18.0, 3.2, 4), ("scatter.a", 9.2, 3.6, 0), ("scatter.b", 17.0, 3.4, 140), ("junk.oil", 5.0, 3.6, 0),
         ("junk.cans", 19.6, 4.0, 80), ("junk.tyres", 9.3, 1.0, 100), ("junk.leak", 15.0, 4.0, 0))
    r.person("crew.b", 9.2, 5.0, 0)
    return r


def tanks():
    """The pump room: two old tanks feed the ships, a third is somebody's shop."""
    r = Room("tanks", AMBER)
    r.put("den.tank.4", 7.5, 3.0, 90, DARK)
    r.put("den.tank.2", 5.0, 7.5, 0, RED)
    r.put("pipe.pump", 7.0, 7.5, 0, AMBER)
    r.put("den.pipe.down", 8.5, 7.5, 0)
    r.put("den.tank.stall", 2.0, 2.5, 90)
    r.put("den.suitcase", 1.3, 8.2, 340)
    hang(r, "n", (("den.tube.green", 3.7), ("den.cagelamp.green", 5.8), ("den.cables.3", 8.0)))
    hang(r, "e", (("den.tube.green", 1.6), ("den.string.4", 5.4), ("den.cagelamp.amber", 7.9)))
    hang(r, "s", (("den.cagelamp.green", 3.0),))
    hang(r, "w", (("den.string.2", 2.4),))
    r.put("den.lamp.floor", 4.0, 2.2, 0)
    r.put("den.hose.floor.3", 6.4, 6.2, 8)
    junk(r, ("heap.corner", 9.0, 0.9, 0), ("junk.leak", 4.4, 5.0, 0), ("junk.oil", 3.0, 5.0, 0), ("junk.cans", 3.6, 3.9, 0), ("junk.scrap.s", 9.0, 5.6, 160), ("scatter.b", 4.2, 3.6, 0))
    return r


def workshop():
    """The breaker shop: a hull that somebody lost, and the counter for heavy goods by the door."""
    r = Room("workshop")
    r.put("den.wreck", 10.5, 7.5, 0, RED)
    run = r.along(["till.end.l", "till.mid.2", "till.end.r"], 12.0, 11.5, 0, AMBER)
    r.on(run[1], "top.1", "top.terminal")
    r.wall("n", 9.0, ["shelf", "shelf", "shelf"], gap=0)
    for q, fills in zip([q for q in r.rows if q["piece"] == "shelf"], (("coils", "pumps"), ("boxes", "tubes"), ("fuses", "boxes"))):
        r.fill(q, *fills)
    r.wall("w", 9.0, ["bench.work.3"], gap=0)
    r.wall("w", 4.5, ["bench.work.3"], gap=0)
    r.put("den.engine", 1.7, 12.2, 90, RED)
    hang(r, "e", (("den.press.2", 7.0),))
    r.put("heap.parts", 16.2, 2.4, 270)
    # The arm reaches over the tail of the wreck.
    r.put("arm.loader", 6.0, 6.5, 180, AMBER)
    r.put("cart.tool", 4.0, 5.6, 100, RED)
    r.put("barrel.4", 15.6, 10.0, 0, RED)
    hang(r, "n", (("den.tube.amber", 1.6), ("den.cagelamp.amber", 8.0), ("den.string.4", 10.6), ("den.tube.amber", 15.6)))
    hang(r, "w", (("den.tube.amber", 7.8), ("den.string.4", 10.6), ("den.cagelamp.red", 14.0)))
    hang(r, "e", (("den.tube.amber", 5.0), ("den.net.2", 12.6), ("den.cagelamp.cold", 9.0)))
    r.put("den.lamp.cold", 3.2, 8.2, 100)
    r.put("den.lamp.amber", 14.4, 5.2, 210)
    r.put("den.hose.floor.3", 9.0, 3.2, 0)
    junk(r, ("junk.scrap.l", 7.6, 1.2, 180), ("junk.panels", 11.0, 0.6, 180), ("junk.scrap.s", 4.6, 1.2, 40), ("junk.tyres", 1.2, 3.5, 90), ("junk.oil", 11.0, 4.6, 0), ("junk.oil", 4.0, 9.0, 60),
         ("scatter.a", 5.0, 4.0, 0), ("junk.machine", 13.0, 0.85, 180), ("heap.corner", 16.0, 13.9, 0), ("junk.cables", 14.8, 8.6, 0), ("junk.leak", 8.0, 12.4, 0))
    r.person("crew.b", 14.0, 12.4, 0)
    return r


def lookout():
    """The control room of the mine. Its desks still show the lanes; everything else is for sitting and waiting."""
    r = Room("lookout")
    r.consoles(4.0, 1.0, 2, 0)
    r.wall("e", 3.5, ["den.bench.red"])
    r.put("den.table.guns", 7.4, 4.6, 0)
    r.put("den.mattress", 9.2, 6.8, 0)
    hang(r, "n", (("den.noise.4", 4.6), ("den.dart.1", 9.1), ("den.old.control", 8.2), ("den.cagelamp.cold", 7.2)))
    hang(r, "e", (("den.tube.red", 5.9), ("den.cagelamp.red", 2.4)))
    hang(r, "w", (("den.tube.cold", 1.4), ("den.bracket", 2.7), ("den.string.4", 5.2)))
    r.put("den.lamp.floor", 8.8, 1.0, 0)
    junk(r, ("junk.cans", 6.0, 3.4, 0), ("junk.trays", 8.0, 3.0, 40), ("scatter.b", 4.0, 5.6, 0), ("heap.corner", 1.0, 1.0, 90), ("junk.lamps", 3.4, 7.2, 10))
    return r


def wash():
    """The ore wash: stalls stand between the tanks. The doctor and the back room are behind it."""
    r = Room("wash")
    r.put("den.tank.stall", 11.0, 6.5, 0)
    hang(r, "n", (("den.stall.tarp.2", 3.0), ("den.locker.stall", 8.4), ("den.locker.stall", 13.2)))
    r.put("den.suitcase", 1.4, 7.1, 340)
    hang(r, "s", (("den.stall.tarp.2", 10.8),))
    r.put("den.tank.2", 14.0, 1.5, 180)
    r.put("den.tank.2", 18.0, 1.5, 0, AMBER)
    r.put("den.pipe.down", 19.5, 1.5, 0)
    r.put("den.curtain.2", 5.0, 0.6, 180)
    r.put("den.mattress", 3.0, 1.0, 90)
    hang(r, "n", (("den.tube.green", 1.1), ("den.string.2", 3.0), ("den.cagelamp.cold", 4.2), ("den.old.wash", 10.9), ("den.cagelamp.amber", 13.2), ("den.pipe.leak", 20.0)))
    r.put("den.bucket.drip", 20.3, 7.55, 25)
    header(r, "n", 6.5, "den.sign.doctor")
    hang(r, "s", (("den.tube.green", 8.6), ("den.cagelamp.amber", 16.0), ("den.tube.dead", 6.0), ("den.tube.green", 1.6)))
    r.put("den.lamp.floor", 6.4, 1.2, 0)
    junk(r, ("junk.bags", 20.9, 0.8, 180), ("junk.leak", 13.0, 4.4, 0), ("junk.leak", 7.0, 3.4, 60), ("scatter.a", 16.0, 3.4, 0), ("scatter.b", 4.6, 3.2, 40),
         ("junk.cans", 8.6, 5.6, 0), ("junk.trays", 13.0, 5.8, 0), ("junk.crate", 0.95, 0.75, 170), ("junk.oil", 18.6, 4.4, 0), ("junk.wood", 11.0, 2.4, 10), ("heap.packs", 8.2, 0.8, 180), ("junk.tracks", 3.2, 4.0, 2), ("junk.tracks", 9.2, 4.2, 0), ("junk.tracks", 15.6, 4.1, 178))
    r.person("crew.b", 12.6, 5.6, 300)
    return r


def clinic():
    """The decon lock: one table under one lamp, and a curtain that does not close."""
    r = Room("clinic")
    r.put("den.surgery", 4.5, 4.75, 0)
    r.put("bed.medical", 4.5, 4.5, 0, WHITE)
    r.put("den.medcart", 6.2, 5.0, 280)
    r.put("den.curtain.2", 7.7, 4.0, 0)
    r.put("den.curtain.2", 1.5, 3.0, 0)
    r.put("den.mattress", 1.0, 1.7, 0)
    # What the medic sells goes over the old check-in desk.
    r.along(["till.end.l", "till.mid.1", "till.end.r"], 5.5, 2.0, 0, WHITE)
    r.wall("n", 1.5, ["shelf"], WHITE)
    r.fill([q for q in r.rows if q["piece"] == "shelf"][0], "food", "boxes", "mixed")
    r.wall("n", 6.0, ["shelf"], WHITE)
    r.fill([q for q in r.rows if q["piece"] == "shelf"][1], "boxes", "tubes", "boxes")
    hang(r, "n", (("den.tube.cold", 2.9), ("den.old.decon", 3.9)))
    # The nozzles of the lock still stand along the wall.
    r.put("den.shower.2", 0.5, 4.5, 90)
    hang(r, "w", (("den.tube.dead", 2.2), ("den.string.2", 5.2)))
    hang(r, "e", (("den.tube.cold", 5.4), ("den.cagelamp.red", 1.4)))
    r.put("den.lamp.cold", 4.0, 6.9, 10)
    junk(r, ("junk.leak", 1.6, 5.2, 0), ("junk.trays", 6.6, 6.4, 0), ("junk.bags", 8.2, 5.5, 270), ("junk.cans", 2.6, 4.4, 0), ("scatter.b", 3.6, 2.6, 0), ("junk.lamps", 1.6, 4.0, 10))
    return r


def assay():
    """The assay room, where goods lose the marks they came with."""
    r = Room("assay")
    r.put("den.labels.2", 3.0, 7.55, 0)
    r.put("den.labels.2", 5.0, 7.55, 0)
    hang(r, "e", (("den.press.2", 5.0),))
    r.put("crate.stack.b", 1.5, 5.8, 0, DARK)
    r.put("crate.stack.c", 8.5, 7.0, 0, DARK)
    r.put("den.suitcase", 7.0, 6.6, 340)
    r.put("den.curtain.2", 8.2, 2.9, 0)
    hang(r, "n", (("den.tube.violet", 2.0), ("den.old.assay", 4.4), ("den.tube.violet", 6.6), ("den.cagelamp.amber", 8.0)))
    hang(r, "e", (("den.tube.violet", 2.0), ("den.string.2", 5.0)))
    hang(r, "w", (("den.cagelamp.violet", 5.3), ("den.drop.1", 1.6), ("den.net.2", 3.8), ("den.string.2", 6.6)))
    r.put("den.lamp.floor", 0.7, 7.3, 0)
    junk(r, ("heap.corner", 1.0, 1.0, 90), ("junk.panels", 9.4, 1.4, 270), ("junk.wood", 2.6, 4.6, 30), ("scatter.a", 5.4, 5.0, 0), ("junk.cans", 8.0, 4.2, 0), ("junk.crate", 1.5, 2.9, 80))
    return r


def bunks():
    """The row of cabins. Two are open; the others open for whoever paid, or not at all."""
    r = Room("bunks")
    for x, n in ((4.5, 2), (13.5, 5)):
        header(r, "n", x, f"den.number.{n}", 0.0)
    hang(r, "n", (("den.door.1", 1.62), ("den.sign.beds", 6.85), ("den.door.3", 9.2), ("den.old.cabins", 16.25), ("den.door.4", 19.05), ("junk.riser", 21.3), ("den.door.6", 23.35)))
    hang(r, "n", (("den.cagelamp.red", 11.35), ("den.cagelamp.red", 20.55), ("den.laundry.3", 16.25)))
    r.put("den.mattress", 7.0, 5.2, 90)
    r.put("den.lamp.floor", 5.7, 1.2, 0)
    r.put("den.lamp.floor", 15.2, 5.4, 0)
    r.put("den.hose.floor.3", 14.4, 1.5, 4)
    hang(r, "s", (("den.string.4", 7.5), ("den.cagelamp.red", 5.6), ("den.bullets.2", 8.4), ("den.tube.cold", 13.2), ("den.string.4", 16.5), ("den.cagelamp.red", 23.7)))
    r.put("den.seat.can", 10.3, 4.6, 200)
    r.put("den.seat.can", 21.0, 4.9, 160)
    junk(r, ("junk.tracks", 4.0, 3.0, 0), ("junk.tracks", 11.6, 2.9, 3), ("junk.tracks", 18.6, 3.0, 178), ("heap.wall.3", 7.6, 0.7, 180), ("junk.bags", 11.35, 5.2, 0), ("junk.cans", 10.2, 4.0, 0), ("scatter.a", 6.6, 3.4, 0), ("scatter.b", 14.8, 3.6, 30), ("junk.machine", 13.0, 0.75, 180), ("junk.crate", 15.6, 0.75, 190),
         ("junk.leak", 12.4, 3.2, 0), ("junk.trays", 19.4, 4.2, 20), ("junk.bags", 20.6, 0.8, 180), ("junk.lamps", 22.4, 0.8, 0), ("junk.oil", 21.4, 3.4, 0), ("junk.panels", 17.6, 0.6, 180), ("junk.cans", 5.8, 2.0, 80))
    r.person("sit.a", 10.3, 4.6, 200)
    return r


def cabin_2():
    """Four miners slept here. Now it is whoever pays for the night."""
    r = Room("cabin-2")
    # A cargo cell: ore samples lay here behind mesh. Now four people do.
    r.put("den.cell.3", 2.0, 4.5, 0)
    hang(r, "n", (("den.old.cells", 1.9),))
    r.put("den.mattress", 6.1, 4.7, 0)
    r.put("den.mattress", 4.6, 4.8, 8)
    r.wall("w", 0.5, ["locker.row.2"], RED)
    hang(r, "n", (("den.tube.amber", 4.4), ("den.cagelamp.amber", 5.9)))
    hang(r, "e", (("den.laundry.3", 2.3), ("den.cagelamp.red", 4.4)))
    r.put("den.lamp.floor", 5.35, 5.6, 0)
    junk(r, ("junk.bags", 5.9, 0.75, 180), ("junk.cans", 3.4, 2.4, 0), ("scatter.b", 4.6, 2.0, 0), ("junk.trays", 5.4, 3.2, 0))
    return r


def cabin_5():
    r = Room("cabin-5")
    r.wall("n", 2.0, ["den.bench.red"])
    r.wall("w", 2.5, ["den.bench.red"])
    t = r.put("table.low", 3.0, 4.0, 0, RED)
    r.on(t, "top.1", "good.bottle")
    r.put("den.mattress", 6.1, 4.8, 0)
    r.put("den.curtain.2", 5.7, 3.4, 0)
    hang(r, "n", (("den.string.4", 2.4), ("den.dart.1", 4.9), ("den.cagelamp.red", 5.8)))
    hang(r, "e", (("den.tube.red", 2.0), ("den.cagelamp.red", 5.0)))
    hang(r, "w", (("den.tube.violet", 2.0),))
    junk(r, ("junk.cans", 1.8, 4.7, 0), ("scatter.a", 4.0, 2.2, 0), ("junk.crate", 5.9, 0.9, 170), ("junk.trays", 3.9, 4.8, 0))
    return r


def tags():
    """The lamp room. Everybody who went down hung a tag here, and some still hang."""
    r = Room("tags")
    hang(r, "w", (("den.tags.4", 3.0), ("den.cagelamp.amber", 5.9)))
    hang(r, "e", (("den.tags.4", 3.0), ("den.cagelamp.amber", 5.9)))
    r.put("den.lamp.amber", 3.5, 3.0, 270)
    r.put("den.seat.can", 4.8, 2.4, 60)
    junk(r, ("heap.corner", 1.4, 1.0, 90), ("junk.lamps", 5.4, 1.0, 200), ("junk.cans", 2.4, 3.2, 0), ("scatter.b", 4.4, 3.8, 0))
    return r


def plant():
    """What keeps the lights on, when it does. Somebody comes when it stops."""
    r = Room("plant")
    r.put("den.generator", 10.0, 12.75, 0, AMBER)
    r.put("barrel.4", 1.2, 12.6, 0, RED)
    r.put("drum.cable", 0.9, 4.8, 14, AMBER)
    r.put("cart.tool", 6.6, 10.8, 120, RED)
    r.wall("w", 8.0, ["bench.work.3"], gap=0)
    # On a wall that is never cut away before the camera: one has to see what one opens.
    r.wall("n", 6.2, ["locker.row.2"], RED, gap=0)
    r.put("den.engine", 4.5, 1.0, 0, RED)
    r.put("den.hose.floor.3", 8.7, 11.4, 0)
    r.put("den.hose.floor.3", 6.4, 7.0, 70)
    hang(r, "n", (("den.cables.3", 9.0), ("junk.soot", 10.9), ("den.cagelamp.red", 11.2), ("den.cagelamp.amber", 16.8)))
    hang(r, "w", (("den.tube.amber", 6.4), ("den.string.4", 9.5), ("den.cagelamp.red", 12.2)))
    hang(r, "e", (("den.tube.amber", 6.0), ("den.string.4", 10.0), ("den.cagelamp.cold", 12.7)))
    r.put("den.lamp.cold", 11.7, 12.9, 330)
    r.put("den.mattress", 16.8, 9.4, 90)
    junk(r, ("junk.cables", 9.4, 10.2, 0), ("junk.oil", 11.0, 11.4, 0), ("junk.oil", 6.0, 5.0, 40), ("junk.cans", 3.0, 5.4, 0), ("junk.scrap.s", 16.6, 12.8, 0), ("scatter.a", 4.4, 9.4, 0), ("junk.leak", 12.6, 5.0, 0))
    r.person("crew.b", 9.6, 11.6, 180)
    return r


def lobby(red):
    """Over a landing pad: the only seats with a view, and nobody who waits here looks at it."""

    def make():
        r = Room("hangar-lobby" + ("" if red else "-east"))
        glow = "red" if red else "amber"
        if red:  # the first thing one sees after landing: a shop in a door that jammed
            r.put("den.lock.stall.3", 2.5, 11.33, 0)
            r.put("heap.packs", 1.75, 0.75, 180)
        r.put("seat.row.3", 2.5, 8.0 if red else 10.0, 0, RED)
        r.put("crate.stack.a", 12.7, 2.2, 0, DARK)
        if not red:
            r.put("barrel.4", 1.1, 1.1, 0, RED)
        # Where the camera sees it: in the other lobby this wall is cut away.
        r.wall("n" if red else "s", 4.5 if red else 6.0, ["locker.row.2"], RED, gap=0)
        hang(r, "n", (("den.string.4", 10.4), (f"den.cagelamp.{glow}", 12.8)) if red else (("den.noise.4", 4.2), ("den.cagelamp.amber", 12.8), ("den.cagelamp.cold", 7.0)))
        hang(r, "e", ((f"den.tube.{glow}", 1.5),))
        hang(r, "w", ((f"den.cagelamp.{glow}", 1.0), ("den.cagelamp.cold", 10.9)))
        hang(r, "s", ((f"den.tube.{glow}", 9.4), ("den.notice.2", 4.0), ("den.cagelamp.cold", 5.6)))
        r.put("den.lamp." + glow, 4.2 if red else 4.7, 9.9 if red else 10.9, 340)
        junk(r, ("heap.wall.3", 10.4, 0.7, 180), ("junk.bags", *((6.0, 1.0) if red else (5.8, 11.2)), 0), ("junk.tracks", 5.0, 6.2, 0), ("scatter.a", 5.0, 5.2, 0), ("scatter.b", 7.0, 4.0, 60), ("junk.cans", 4.6, 9.0, 0), ("junk.oil", 11.0, 4.0, 0), ("junk.leak", 3.2, 3.4, 0))
        return r

    return make


def way(red):
    """Below, from the lift to the lock of the hangars."""

    def make():
        r = Room("hangar-way" + ("" if red else "-east"))
        glow = "red" if red else "amber"
        r.wall("s", 1.0, ["cabinet.power", "cabinet.power"], gap=0)
        r.put("den.tank.2", 2.0, 10.5, 0, RED)
        r.put("den.pipe.down", 3.5, 10.5, 0)
        r.put("barrel.4", 11.0, 1.2, 0, AMBER)
        hang(r, "n", ((f"den.tube.{glow}", 1.6), ("den.cables.3", 4.4), ("den.bullets.2", 11.0), ("den.cagelamp.cold", 9.7)))
        hang(r, "e", ((f"den.tube.{glow}", 5.0), ("den.cagelamp.cold", 9.2), ("den.string.4", 7.4)))
        hang(r, "s", ((f"den.cagelamp.{glow}", 4.4), ("den.tube.cold", 7.4)))
        junk(r, ("heap.wall.3", 6.4, 0.7, 180), ("junk.scrap.s", 10.5, 5.2, 0), ("scatter.b", 3.6, 3.8, 0), ("junk.oil", 8.0, 4.4, 0), ("junk.cables", 11.2, 7.0, 0), ("junk.cans", 4.4, 9.0, 0))
        return r

    return make


def own_hangar(n):
    """The repair hangar. The plate with the ship lies in the middle, so everything stands along the walls."""

    def make():
        r = Room(f"own-hangar-P{n}")
        r.wall("e", 2.5, ["bench.work.3", "rack.paint", "bench.work.3"], RED, gap=0)
        r.put("arm.loader", 51.5, 17.0, 90, AMBER)
        r.put("cart.tool", 50.5, 5.0, 100, RED)
        r.put("arm.loader", 51.5, 26.0, 90, RED)
        r.wall("e", 29.0, ["bench.work.3", "shelf.wide", "shelf.wide"], gap=0)
        r.put("barrel.4", 52.5, 36.5, 0, RED)
        r.put("den.engine", 48.0, 1.0, 180, RED)
        r.put("den.engine", 40.0, 41.0, 0, AMBER)
        r.put("crate.stack.b", 49.5, 40.0, 0, DARK)
        # Heaps lie where they fell: no two alike beside each other, and not at even distances.
        for piece, x, y, turn in (("heap.wall.3", 44.6, 0.95, 180), ("junk.machine", 35.4, 1.1, 165), ("heap.wall.3", 27.6, 0.95, 180), ("junk.scrap.l", 20.4, 1.55, 20), ("junk.panels", 14.2, 0.7, 180)):
            r.put(piece, x, y, turn)
        for x in (45.0, 33.0, 24.0, 15.0, 8.0):
            r.put("junk.scrap.l" if x % 2 else "heap.parts", x, 41.0, 0)
        r.wall("n", 27.0, ["cabinet.power", "cabinet.power"], gap=0)
        r.put("tank.2", 24.0, 1.5, 0, RED)
        r.put("junk.tyres", 32.0, 1.0, 180)
        r.put("junk.panels", 40.5, 0.7, 180)
        r.put("junk.machine", 19.0, 41.2, 0)
        r.person("crew.a", 50.8, 14.0, 90)
        # Nobody lights the hall: the ring round the plate does, tubes on the rock, and floodlights that somebody
        # dragged up to work by.
        glow, other = ("red", "amber") if n == 1 else ("amber", "red")
        for side in "ns":
            hang(r, side, [(f"den.tube.{glow}", x) for x in (6.4, 30.4 if side == "s" else 21.4, 47.0 if side == "s" else 44.4)])
            hang(r, side, [("den.cagelamp.cold", 17.6 if side == "s" else 12.4), (f"den.cagelamp.{other}", 25.4 if side == "s" else 36.4)])
            hang(r, side, [("den.string.4", 38.6 if side == "s" else 30.6)])
        hang(r, "w", ((f"den.tube.{glow}", 6.4), ("den.cables.3", 11.6), ("den.cagelamp.cold", 16.4), (f"den.tube.{glow}", 26.4), ("den.cagelamp.cold", 33.6), ("den.cables.3", 38.2)))
        hang(r, "e", ((f"den.cagelamp.{other}", 13.4), ("den.cagelamp.cold", 28.2), (f"den.tube.{glow}", 39.4)))
        for x, y, turn in ((10.0, 1.4, 180), (39.0, 1.4, 180), (47.0, 39.6, 0), (17.0, 40.6, 0), (1.3, 21.0, 90)):
            r.put("den.lamp.cold", x, y, turn)
        junk(r, ("scatter.b", 50.6, 11.0, 0), ("junk.oil", 50.0, 23.0, 0), ("junk.oil", 30.0, 2.6, 40), ("junk.cables", 50.6, 31.4, 0), ("junk.scrap.s", 14.0, 2.6, 0), ("junk.cans", 2.2, 30.0, 0), ("heap.wall.3", 0.95, 9.0, 90), ("junk.tyres", 1.2, 36.0, 90), ("scatter.b", 26.0, 39.4, 0), ("junk.cans", 35.4, 39.6, 0))
        return r

    return make


SCENES = dict(hall=hall, walk=walk, pit=pit, pit_walls=pit_walls, store=store, quay=quay, tanks=tanks, workshop=workshop, lookout=lookout, wash=wash, clinic=clinic, assay=assay, bunks=bunks, cabin_2=cabin_2,
              cabin_5=cabin_5, tags=tags, plant=plant, hangar_lobby=lobby(True), hangar_way=way(True), hangar_lobby_east=lobby(False), hangar_way_east=way(False), own_hangar_1=own_hangar(1), own_hangar_2=own_hangar(2))
