"""The first sample: Market Row where it opens into the Atrium, as grid placements of kit pieces.

A placement is (piece, x, y, z, quarter turns, paint set, scale, tilt, local offset). +X east, +Y north."""

from neon import NEON, STROKES

ROWS = []


def put(name, x, y, z=0.0, turn=0, paint="faction", scale=1.0, tilt=0.0, local=(0, 0, 0)):
    """`tilt` leans the front up (radians); `local` offsets inside the turned and tilted frame."""
    ROWS.append((name, x, y, z, turn, paint, scale, tilt, local))


def wall_north(name, x, y, w, **k):
    """On a room's north side, front to the south."""
    put(name, x, y, **k)


def wall_west(name, x, y, **k):
    """Front to the east."""
    put(name, x, y, turn=1, **k)


def wall_east(name, x, y, w, **k):
    """Front to the west; y is the south end."""
    put(name, x, y + w, turn=3, **k)


def neon_word(word, cx, y, z, paint, scale=1.0, gap=0.17):
    widths = [STROKES[c][0] * NEON * scale for c in word]
    x = cx - (sum(widths) + gap * scale * (len(word) - 1)) / 2
    for c, w in zip(word, widths):
        put(f"neon.{c.lower()}", x, y, z, paint=paint, scale=scale)
        x += w + gap * scale


def keep_clear(x0, x1, y, depth=1):
    """Hazard band round a door or counter: open to the wall on the north side."""
    put("mark.hazard.corner", x0, y, paint="safety")
    put("mark.hazard.corner", x1, y, turn=1, paint="safety")
    n = x1 - x0 - 2
    x = x0 + 1
    while n > 0:
        k = 4 if n >= 4 else 2 if n >= 2 else 1
        put(f"mark.hazard.{k}", x, y, paint="safety")
        x, n = x + k, n - k
    for d in range(1, depth):
        put("mark.hazard.1", x0, y + d + 1, turn=3, paint="safety")
        put("mark.hazard.1", x1, y + d, turn=1, paint="safety")


def edge_line(x0, x1, y):
    x = x0
    while x1 - x >= 4:
        put("mark.line.4", x, y, paint="safety")
        x += 4
    while x < x1:
        put("mark.line.1", x, y, paint="safety")
        x += 1


def route(paint, x, y, heading, steps):
    """Lay a route line like a turtle. `heading` counts 45 degree steps from east; steps are cells forward,
    "l" or "r" for a 45 degree turn (one cell) and "end" for the arrow head."""

    def turned(q, a, b):
        return [(a, b), (-b, a), (-a, -b), (b, -a)][q % 4]

    for s in steps:
        q = heading // 2
        if s == "end":
            put("route.end", x, y, turn=q, paint=paint)
        elif s in ("l", "r"):
            left = s == "l"
            if heading % 2 == 0:
                put("route.bend." + s, x, y, turn=q, paint=paint)
                dx, dy = turned(q, 1, 0.5 if left else -0.5)
                x, y = x + dx, y + dy
            else:
                # Leaving a diagonal is the mirrored bend, laid from its far end.
                q = ((heading + (1 if left else -1)) % 8 + 4) % 8 // 2
                dx, dy = turned(q, 1, -0.5 if left else 0.5)
                x, y = x - dx, y - dy
                put("route.bend." + ("r" if left else "l"), x, y, turn=q, paint=paint)
            heading = (heading + (1 if left else -1)) % 8
        elif heading % 2:
            for _ in range(s):
                put("route.diagonal.1", x, y, turn=q, paint=paint)
                dx, dy = turned(q, 1, 1)
                x, y = x + dx, y + dy
        else:
            while s > 0:
                k = 4 if s >= 4 else 2 if s >= 2 else 1
                put(f"route.line.{k}", x, y, turn=q, paint=paint)
                dx, dy = turned(q, k, 0)
                x, y, s = x + dx, y + dy, s - k


def street():
    # Rows from the south: margin with a drain, walkway, drain beside the walkway, edge band at the shop fronts.
    for x in range(0, 16, 4):
        for y in (2, 6):
            put("floor.field.4" if (x, y) == (8, 2) else "floor.street.4b" if (x, y) == (4, 2) else "floor.street.4", x, y)
    for i, y in enumerate(range(2, 10, 2)):
        put("floor.street.2d" if i % 2 else "floor.street.2", 16, y)
    plated = {2, 4, 10, 14, 16}  # solid plates in front of doors and the counter
    for i, x in enumerate(range(0, 18, 2)):
        if x in plated:
            put("floor.street.2d" if i % 2 else "floor.street.2", x, 10)
        else:
            put("floor.street.2h", x, 10)
            put("floor.grate.2", x, 11)
        put("floor.edge.2", x, 13)
        put("floor.grate.2", x, 1)
    for x in (0, 2, 4, 6, 8, 14, 16):
        put("wall.low.2", x + 2, 1, turn=2)
    put("wall.low.1", 12, 1, turn=2)
    put("column.low.1", 11, 1, turn=2)
    for x in (0, 12, 14, 18):
        put("wall.post.low", x, 1)
    put("floor.code.m1", 8, 2)
    # Walkway edges and keep-clear boxes.
    edge_line(0, 2, 11)
    edge_line(6, 10, 11)
    edge_line(0, 12, 2)
    edge_line(14, 18, 2)
    keep_clear(2, 6, 10.9, 1)
    keep_clear(10, 18, 10.9, 1)
    put("mark.hazard.2", 12, 1.45, paint="safety")
    # Two routes come in from the south door and split at 45 degrees: Freight west, Ships to the lift.
    route("sign:F", 12.85, 1.2, 2, (5, "l", 1, "l", 10))
    route("sign:S", 13.35, 1.2, 2, (5, "r", 1, "r", 2, "l", 1, "r", 9))
    put("floor.name.freight", 6.9, 6.95, paint="sign:F")
    put("floor.name.ships", 15.0, 6.75, paint="sign:S")


def arms():
    for x in range(0, 8, 2):
        for y in range(13, 19, 2):
            put("floor.shop.2", x, y, paint="livery:arms")
    put("shop.window.2", 0, 13)
    put("portal.shop.4", 2, 13)
    put("shop.window.2", 6, 13)
    put("leaf.glass", 2.42, 13.13)
    put("leaf.glass", 5.58, 13.13, turn=2)
    neon_word("ARMS", 4.0, 13 - 0.86, 3.27, "neon:red", 1.0)
    put("neon.shape.sight", 2.22, 13 - 0.86, 3.28, paint="neon:red", scale=0.85)
    put("neon.shape.sight", 5.22, 13 - 0.86, 3.28, paint="neon:red", scale=0.85)
    put("screen.wall", 5.36, 13 - 0.565, 1.72, paint="screen")
    for y in (13, 15, 17):
        put("wall.low.2", 0, y, turn=1)
        wall_east("wall.tall.2", 8, y, 2)
    for x in (0, 2, 4):
        put("wall.case.2", x, 19)
        put("case.wall.1", x, 19, paint="livery:arms")
        put("case.wall.1", x + 1, 19, paint="livery:arms")
    for x in (0, 2, 4, 6):
        put("pipe.wall.2", x, 19, 0.98, paint="safety")
    put("print.weapons", 0.55, 19, 2.98)
    put("door.slide.1", 6, 19)
    put("leaf.slide.r", 6.14, 19)
    put("wall.over.1", 6, 19)
    put("wall.tall.1", 7, 19)
    put("shelf.wall.2", 8, 17.6, turn=3, paint="livery:arms")
    put("wall.post.low", 0, 13)
    put("wall.post.tall", 0, 19)
    put("wall.post.tall", 8, 19)
    put("counter.shop.3", 4.2, 16.2, paint="livery:arms")
    put("locker.island.3", 0.55, 14.75, paint="livery:arms")
    put("print.island", 0.55, 14.75, paint="livery:arms")
    put("screen.slope", 0.55, 14.75 + 1.08, 0.76, turn=3, paint="screen", tilt=0.576)
    put("screen.slope", 5.9, 16.72, 1.03, paint="screen", tilt=0.35, scale=0.85)


def store():
    put("column.rib.1", 8, 13)
    put("sign.blade", 8.5, 12.33, 2.30)
    put("sign.blade.face", 8.5, 12.33, 2.30, paint="sign:M")
    put("wall.bay.1", 9, 13)
    put("banner.2", 9, 12.85, 1.02)
    put("badge", 9.5, 12.815, 2.30, scale=0.58)
    put("door.slide.2", 10, 13)
    put("leaf.slide.r", 10.28, 13)
    put("leaf.slide.l", 11.0, 13)
    put("sign.door.frame", 10.22, 12.64, 3.28)
    put("sign.door.face", 10.22, 12.64, 3.28, paint="sign:M")
    put("sign.pill", 10.92, 12.64, 3.34, paint="sign:ok")
    put("column.rib.1", 12, 13)


def noodles():
    for x in (13, 15):
        for y in range(13, 19, 2):
            put("floor.shop.2", x, y, paint="livery:noodle")
    for y in range(13, 19):
        put("floor.shop.1", 17, y, paint="livery:noodle")
    put("shop.open.5", 13, 13)
    put("shop.fascia.5", 13, 13)
    neon_word("NOODLES", 15.5, 13 - 0.76, 3.26, "neon:amber", 0.95)
    put("counter.bar.4", 13.5, 13, paint="livery:noodle")
    for x in (14.0, 14.9, 15.8, 16.7):
        put("stool.bar", x, 12.15, paint="livery:noodle")
    for x in (13.7, 14.9, 16.1, 17.3):
        put("lamp.lantern", x, 12.52, 2.97, paint="livery:noodle")
    for y in (13, 15, 17):
        put("wall.low.2", 13, y, turn=1)
        wall_east("wall.tall.2", 18, y, 2)
    put("wall.tall.2", 13, 19)
    put("wall.tall.2", 15, 19)
    put("wall.tall.1", 17, 19)
    put("kitchen.range.2", 15.9, 19, paint="livery:noodle")
    put("shelf.bowls.2", 13.2, 19, paint="livery:noodle")
    put("menu.board.2", 13.2, 18.95, 2.9, paint="livery:noodle")
    put("neon.shape.bowl", 17.86, 17.5, 1.6, turn=3, paint="neon:amber")
    put("wall.post.tall", 18, 19)
    put("wall.post.tall", 13, 19)
    put("column.rib.1", 18, 13)
    put("pipe.wall.2", 13, 19, 0.98, paint="safety")
    put("pipe.wall.2", 15, 19, 0.98, paint="safety")


def atrium():
    cx, cy = 24, 6
    for t, (x, y) in enumerate(((cx, cy),) * 4):
        put("floor.ring.6", x, y, turn=t)
        put("planter.ring.4", x, y, turn=t)
        put("planter.soil.4", x, y, turn=t, paint="nature")
        put("mark.ring.4", x, y, turn=t, paint="safety")
    for x in range(18, 30, 2):
        put("floor.edge.2", x, 13)
    put("tree.atrium", cx, cy, 0.68, paint="nature")
    for i, (r, a, kind, s) in enumerate((
        (2.1, 200, "plant.fern", 1.1), (2.2, 236, "plant.bush", 1.15), (1.5, 218, "plant.flowers", 1.2),
        (2.15, 270, "plant.palm", 0.85), (2.2, 168, "plant.bush", 1.1), (1.5, 185, "plant.palm", 0.9),
        (2.25, 142, "plant.flowers", 1.3), (2.1, 118, "plant.fern", 1.2), (1.4, 255, "plant.fern", 0.9),
        (2.2, 300, "plant.fern", 1.1), (2.2, 330, "plant.bush", 1.2), (2.1, 20, "plant.fern", 1.2), (2.1, 70, "plant.bush", 1.2),
    )):
        from math import cos, radians, sin

        r *= 0.72
        put(kind, cx + r * cos(radians(a)), cy + r * sin(radians(a)), 0.7, turn=i % 4,
            paint="nature:pink" if kind == "plant.flowers" else "nature", scale=s)
    put("lift.front.3", 19, 13)
    put("stair.grand.4", 22, 13)
    put("stair.grand.4", 22, 17, 2.5)
    put("wall.tall.4", 26, 13)
    put("wall.post.tall", 30, 13)
    put("wall.post.tall", 26, 13)
    for y in (6, 8, 10):
        wall_east("window.rib.2", 30, y + 1, 2)
    put("badge", 26.80, 12.83, 3.55, scale=1.1)
    put("print.station", 27.42, 13, 3.13)
    put("kiosk.map", 19.9, 0.9)
    for a in "0AFHMPS":
        put(f"kiosk.map.{a.lower()}", 19.9, 0.9, paint=f"sign:{a}")
    put("sign.info", 20.9, 1.12, 2.36, paint="sign:A")


def life():
    kx, ky = 1.4, 3.0
    put("kiosk.stall.3", kx, ky, paint="faction")
    put("stock.brew", kx, ky, paint="livery:brew")
    neon_word("BREW", kx + 1.7, ky - 0.23, 2.55, "neon:amber", 0.72)
    put("neon.shape.cup", kx + 0.15, ky - 0.23, 2.52, paint="neon:amber", scale=0.72)
    # The hanging sign stands at the mouth of the Atrium, clear of the floor print.
    put("frame.sign.4", 15.9, 2.35)
    at = dict(x=15.9, y=2.2, z=2.34, tilt=0.26)
    put("sign.hanging.frame", **at)
    for i, (t, a) in enumerate((("atrium", "0"), ("ships", "S"), ("freight", "F"))):
        put(f"sign.row.{t}", paint=f"sign:{a}", local=(0.22, 0, 1.03 - i * 0.44), **at)
    put("bench.2", 0.6, 11.95)
    for x, y in ((6.6, 11.95), (12.05, 11.95), (18.1, 11.9)):
        put("planter.box.1", x, y)
        put("plant.big", x + 0.5, y + 0.5, 0.78, paint="nature")
    put("trolley", 0.4, 9.4, paint="safety")
    put("crate.m", 0.55, 9.42, 0.28, paint="cargo:dark")
    put("crate.s", 1.55, 9.50, 0.28, paint="cargo:dark")
    put("crate.s", 1.55, 9.50, 0.71, paint="cargo:amber")
    put("crate.m", 0.35, 1.75, paint="cargo:dark")
    put("crate.m", 1.40, 1.75, paint="cargo:dark")
    put("crate.s", 0.50, 1.95, 0.81, paint="cargo:amber")
    put("crate.s", 1.55, 2.0, 0.81, paint="cargo:dark")
    put("bin.street", 8.1, 11.75)
    put("robot.sweeper", 16.2, 4.9, turn=1)


def hidden():
    """The staff store is an unseen room: a dark lid at the height of the cut walls."""
    put("room.lid", 8, 13)


def edges():
    for x in range(0, 16, 4):
        put("deck.edge.4", x, 0.86)
    put("deck.edge.4", 14, 0.86)
    for x in range(18, 30, 4):
        put("deck.edge.4", x, 0)
    for y in (1, 5, 9, 11, 15):
        put("deck.edge.4", -0.0 if y < 12 else -0.14, y + 4, turn=3)


def roof():
    """The same block from outside. South to north: guns and code, machinery, service trench, skylights over
    the shops, pipe run, then the station name behind the Atrium dome."""
    for x in range(0, 16, 4):
        for y in (0, 4, 9, 14):
            put("roof.deck.4", x, y)
        put("roof.trench.4", x, 8)
    for x in range(16, 28, 4):
        put("roof.deck.4", x, 14)
    put("roof.deck.2", 28, 14)
    put("roof.deck.2", 28, 16)
    for y in (0, 2, 4, 6, 8, 10):
        put("roof.deck.2", 16, y)
    for x in range(16, 30, 2):
        put("roof.deck.2", x, 12)
    # Armour and machines on the 4 m cells.
    put("roof.turret.4", 0, 0)
    put("mark.roof.turret", 0, 0, 0.225, paint="safety")
    put("roof.armour.8x4", 4, 0)
    put("print.roof.m1", 6.7, 0.85, paint="faction")
    put("print.roof.slashes", 8.55, 1.2)
    put("roof.skylight.4x4", 12, 0)
    put("roof.armour.4x4", 0, 4)
    put("badge", 2.0, 6.0, 0.46, scale=2.6, tilt=1.5708)
    put("roof.machine.4x4", 4, 4)
    put("roof.armour.split.4x4", 8, 4)
    put("roof.armour.4x4", 12, 4)
    put("roof.hatch.2", 13, 5, 0.42)
    put("roof.skylight.4x4", 0, 9)
    put("roof.skylight.4x4", 4, 9)
    put("roof.armour.4x4", 8, 9)
    put("roof.machine.4x4", 12, 9)
    for x in range(0, 28, 4):
        put("roof.pipe.4", x, 13, paint="safety")
    put("roof.pipe.corner", 28, 13, paint="safety")
    put("roof.armour.split.4x4", 0, 14)
    put("roof.armour.8x4", 4, 14)
    put("roof.vent.2", 12, 14)
    put("roof.vent.2", 14, 14)
    put("roof.vent.2", 12, 16)
    put("roof.dish.2", 14, 16)
    put("roof.armour.8x4", 16, 14)
    put("print.roof.name", 20, 15.45)
    put("roof.armour.4x4", 24, 14)
    put("badge", 26, 16, 0.46, scale=2.6, tilt=1.5708)
    put("roof.vent.2", 16, 2)
    put("roof.hatch.2", 16, 6)
    put("roof.vent.2", 16, 9)
    put("roof.mast.1", 28.6, 17)
    for x in (0, 12):
        put("mark.roof.4", x, 8, 0.035, paint="safety")
    for t in range(4):
        put("roof.dome.6", 24, 6, turn=t)
    # Edge and hull side, all the way round.
    for x in range(0, 28, 4):
        put("roof.edge.4", x, -1)
        put("roof.edge.4", x + 4, 19, turn=2)
        put("hull.side.4", x, -1)
    put("roof.edge.2", 28, -1)
    put("hull.side.2", 28, -1)
    put("roof.edge.2", 30, 19, turn=2)
    for y in (0, 4, 8, 12):
        put("roof.edge.4", -1, y + 4, turn=3)
        put("hull.side.4", -1, y + 4, turn=3)
        put("roof.edge.4", 31, y, turn=1)
    put("roof.edge.2", -1, 18, turn=3)
    put("hull.side.2", -1, 18, turn=3)
    put("roof.edge.2", 31, 16, turn=1)
    for x in (6.5, 14.5, 22.5):
        put("hull.buttress.1", x, -1)
    for y in (4, 12):
        put("hull.buttress.1", -1, y - 0.5 + 1, turn=3)
    for t, (x, y) in enumerate(((-1, -1), (31, -1), (31, 19), (-1, 19))):
        put("roof.edge.corner", x, y, turn=t)
    # The Atrium below, seen through the glass.
    keep = len(ROWS)
    atrium()
    below = [r for r in ROWS[keep:] if r[0].startswith(("floor.ring", "planter", "plant.", "tree", "mark.ring"))]
    ROWS[keep:] = [(r[0], r[1], r[2], r[3] - 5.0, *r[4:]) for r in below]


def build(scene="corner"):
    ROWS.clear()
    for part in (roof,) if scene == "roof" else (street, arms, store, noodles, atrium, life, hidden, edges):
        part()
    return list(ROWS)
