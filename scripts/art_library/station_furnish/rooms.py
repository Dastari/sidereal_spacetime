"""Dressed rooms: which furnish piece stands where, in room coordinates of station-keystone.v1.json.

x runs east and y north from the room's south-west corner. `turn` is in degrees, counter-clockwise; at 0 a
piece faces south. A placement on a socket names its parent, so moving a counter moves what stands on it."""

import json
import os
import subprocess
from math import cos, radians, sin
from pathlib import Path

HERE = Path(__file__).resolve().parent
CONTENT = HERE.parents[2] / "packages/content/src"
# Which station: its plan, services and furniture are station-<name>*.json. The rooms of any but Keystone are in rooms_outpost.py.
STATION = os.environ.get("FURNISH_STATION", "keystone")
# FURNISH_PLAN checks the same furniture against a plan that is still on its way.
if STATION == "home-pad":  # its plan follows the rules for landing pads, so it is made by code (home-pad.ts)
    _print = "import { HOME_PAD_PLAN } from '@sidereal/content/home-pad'; console.log(JSON.stringify(HOME_PAD_PLAN))"
    PLAN = json.loads(subprocess.run(["node", "--import", "tsx", "--input-type=module", "-e", _print], cwd=HERE.parents[2], capture_output=True, text=True, check=True).stdout)
else:
    PLAN = json.loads(Path(os.environ.get("FURNISH_PLAN") or CONTENT / f"station-{STATION}.v1.json").read_text())
# The working machines and power consoles: content of the systems, drawn by the game as fixtures of the plan.
_services = CONTENT / f"station-{STATION}-services.v1.json"
SERVICES = json.loads(_services.read_text()) if _services.exists() else dict(equipment=[], consoles=[])
PLAN["fixtures"] += [dict(e, kind="equipment:" + e["component"].split(".")[0], rotationDeg=90 * e["quarterTurns"]) for e in SERVICES["equipment"] if e["mount"] == "floor"]
PLAN["fixtures"] += SERVICES["consoles"]
ROOMS = {r["id"]: r for r in PLAN["rooms"]}
# A joint to another wing is an open way in the wall of both rooms.
for j in PLAN["joints"]:
    for end in (j["a"], j["b"]):
        x0, y0, x1, y1 = ROOMS[end["room"]]["rect"]
        PLAN["doors"].append(dict(id=j["id"], wing=end["wing"], deck=j["deck"], a=end["room"], b="", axis="x" if end["at"][1] in (y0, y1) else "y", at=end["at"], width=j["width"], kind="arch"))
# Built by build.py --glb; a draft of it can stand in while pieces change.
FACTS = json.loads(Path(os.environ.get("FURNISH_PIECES", HERE / "pieces.json")).read_text())["pieces"]
SIZE = {p["id"]: p["size"][:2] for p in FACTS}
BACK = 0.17  # face of the wall to the wall line


MEALS = "meal.stew", "place.set", "meal.plate", "meal.eaten", "meal.stew"


def pipe_loop(r, x, y, paint, side=1, long=5):
    """A pipe on the floor from the machine at x to the one at x + long, with a pump and a valve between them. It
    ends to the north of y (side 1) or to the south of it (side -1), 0.5 m from the line."""
    r.pipe_returns = True  # the game closes the gap to the machine with a sleeve
    r.put("pipe.turn", x, y, 180 if side > 0 else 90, paint)
    r.put("pipe.valve", x + 1, y, 0, paint)
    r.put("pipe.pump", x + 2.5, y, 0, paint)
    for i in range(4, long):
        r.put("pipe.straight", x + i, y, 0, paint)
    r.put("pipe.turn", x + long, y, 270 if side > 0 else 0, paint)


class Room:
    """The furniture of one room, and the goods a preview shows on its sockets."""

    def __init__(self, room, paint="faction", window=None):
        r = ROOMS[room]
        x0, y0, x1, y1 = r["rect"]
        self.id, self.w, self.d, self.paint = room, x1 - x0, y1 - y0, paint
        self.window = window or (0, 0, self.w, self.d)  # the part a preview shows
        self.doors = []
        for d in PLAN["doors"]:
            if room in (d["a"], d["b"]) and d["deck"] == r["deck"]:
                x, y = d["at"][0] - x0, d["at"][1] - y0
                side = ("s" if y < 0.5 else "n") if d["axis"] == "x" else ("w" if x < 0.5 else "e")
                self.doors.append((side, x if d["axis"] == "x" else y, d["width"], d["kind"]))
        self.rows, self.stock, self.people = [], [], []

    def put(self, piece, x, y, turn=0, paint=None, z=0.0):
        self.rows.append(dict(piece=piece, x=x, y=y, z=z, turn=turn, paint=paint or self.paint))
        return self.rows[-1]

    def plan(self, first):
        """Marks everything placed since row `first` as drawn by the plan's own fixtures: only a preview places it."""
        for r in self.rows[first:]:
            r["plan"] = True

    def on(self, parent, socket, piece, turn=0, paint=None):
        """A piece on a socket of another; the preview and the export resolve it with pieces.json."""
        self.rows.append(dict(piece=piece, on=parent, socket=socket, turn=turn, paint=paint or self.paint))
        return self.rows[-1]

    def goods(self, parent, items, start=1):
        """Real game items for the preview only; in the game the shops lane fills these sockets."""
        for i, name in enumerate(items[:3] if parent["piece"] == "rack.gun" else items):
            if name:
                self.stock.append((parent, f"goods.{start + i}", name))

    def person(self, name, x, y, face):
        """`face` in degrees like a piece's turn: 0 looks south."""
        self.people.append((name, x, y, face))

    # ---- helpers ---------------------------------------------------------------------------------
    def along(self, pieces, x, y, turn=0, paint=None):
        """Counter parts end to end, starting at x, y (the left end's outer edge) as seen by the customer."""
        a = radians(turn)
        out, t = [], 0.0
        for p in pieces:
            w = {"1": 1, "2": 2, "l": 1, "r": 1, "3": 3}[p.rsplit(".", 1)[1]]
            t += w / 2
            out.append(self.put(p, x + t * cos(a), y + t * sin(a), turn, paint))
            t += w / 2
        return out

    def north(self, piece, x, depth, paint=None, y=None):
        return self.put(piece, x, (self.d if y is None else y) - BACK - depth / 2, 0, paint)

    def east(self, piece, y, depth, paint=None):
        return self.put(piece, self.w - BACK - depth / 2, y, 270, paint)

    def west(self, piece, y, depth, paint=None):
        return self.put(piece, BACK + depth / 2, y, 90, paint)

    def wall(self, side, start, pieces, paint=None, gap=0.05):
        """Pieces side by side along a wall, from `start` (x or y, room metres). A number leaves that much free;
        (piece, paint) has a paint of its own."""
        out, t = [], start
        for p in pieces:
            if isinstance(p, (int, float)):
                t += p
                continue
            p, own = p if isinstance(p, tuple) else (p, paint)
            w, d = SIZE[p]
            t += w / 2
            if side in "ns":
                out.append(self.put(p, t, self.d - BACK - d / 2 if side == "n" else BACK + d / 2, 0 if side == "n" else 180, own))
            else:
                out.append(self.put(p, self.w - BACK - d / 2 if side == "e" else BACK + d / 2, t, 270 if side == "e" else 90, own))
            t += w / 2 + gap
        return out

    def fill(self, shelf, *fills, paint=None):
        """Goods on the boards of a shelf, from the bottom up."""
        back = shelf["piece"] == "shelf.gondola"
        for i, f in enumerate(fills):
            if f:
                self.on(shelf, f"board.{i + 1}", "fill." + f, 180 if back and i > 1 else 0, paint)
        return shelf

    def store(self, shelf, *fills):
        """A shelf of a shop that keeps its boxes on every board: nothing for sale there fits on it."""
        self.fill(shelf, *fills)
        for q in self.rows:
            if q.get("on") is shelf:
                q["keep"] = True

    def wares(self, shelf, k, boards=3):
        """Small workshop goods on the boards of shop shelf number `k`, no two alike side by side or above each other."""
        kinds = "coils", "pumps", "boxes", "tubes", "fuses"
        self.store(shelf, *(kinds[(2 * k + b) % 5] if b != 1 or boards == 3 else None for b in range(3)))

    def desk(self, x, y, turn=0, things=("top.monitor", "top.trays"), paint=None):
        """An office desk with its chair behind it."""
        d = self.put("desk.office", x, y, turn, paint)
        for i, t in enumerate(things):
            if t:
                self.on(d, f"top.{i + 1}", t, 180)
        a = radians(turn)
        self.put("chair.desk", x - 0.25 * cos(a) - 0.95 * sin(a), y - 0.25 * sin(a) + 0.95 * cos(a), turn)
        return d

    def lay(self, table, seats, middle=()):
        """What people eat at a table: (piece, dx, dy, turn) for each seat, and (piece, dx, dy) for the middle."""
        top = next(q["at"][2] for f in FACTS if f["id"] == table["piece"] for q in f["sockets"] if q["name"].startswith("top."))
        a = radians(table["turn"])
        for piece, dx, dy, *turn in (*seats, *middle):
            self.put(piece, table["x"] + dx * cos(a) - dy * sin(a), table["y"] + dx * sin(a) + dy * cos(a), table["turn"] + (turn[0] if turn else 0), None, top)

    def cafe(self, x, y, turn=0, chairs=4, dish=None):
        """A small table with chairs around it, laid for two."""
        t = self.put("table.cafe", x, y, turn)
        self.supper(t, dish)
        for i in range(chairs):
            a = radians(turn + (i * 360 / chairs))
            self.put("chair.cafe", x - 0.78 * sin(a), y + 0.78 * cos(a), turn + i * 360 / chairs)

    def supper(self, table, dish=None):
        """A small table for two: one meal on each side, and something between them. No two alike next to each other."""
        n = self.laid = getattr(self, "laid", len(self.id)) + 1
        near, far = dish or (MEALS[n % 5], MEALS[(3 * n + 1) % 5])
        side = 1 if n % 2 else -1
        self.lay(table, [(near, 0, -0.265, 0), (far, 0, 0.265, 180)], [(("top.caddy", "top.plant", "top.carafe")[n % 3], 0.29 * side, 0)])

    def tree(self, x, y, kind="tree.small"):
        p = self.put("planter.round", x, y)
        self.on(p, "tree", kind)
        for i in range(6):
            self.on(p, f"plant.{i + 1}", ("plant.fern", "plant.flowers")[i % 2], 60 * i)

    def consoles(self, x, y, n, turn=0):
        """A closed row of n consoles from its left end as the operator's screens face, with chairs."""
        a = radians(turn)
        for i in range(n):
            t = 1 + 2 * i
            cx, cy = x + t * cos(a), y + t * sin(a)
            self.put("console.desk.2", cx, cy, turn)
            self.put("chair.desk", cx - 1.15 * sin(a), cy + 1.15 * cos(a), turn)

    def green(self, x, y, kind="plant.big", turn=0):
        self.on(self.put("planter.box.1", x, y), "plant.1", kind, turn)

    def hedge(self, x, y, turn=0, kinds=("plant.fern", "plant.big", "plant.fern")):
        p = self.put("planter.box.2", x, y, turn)
        for i, k in enumerate(kinds):
            self.on(p, f"plant.{i + 1}", k, 40 * i)

    def seats(self, x, y, turn, n, tables=()):
        """A closed seat row of n blocks of three, starting at its left end."""
        a = radians(turn)
        ax, ay = cos(a), sin(a)
        self.put("seat.row.end", x + 0.10 * ax, y + 0.10 * ay, turn)
        for i in range(n):
            t = 0.2 + 3 * i + 1.5
            self.put("seat.row.3", x + t * ax, y + t * ay, turn)
        t = 0.2 + 3 * n + 0.10
        self.put("seat.row.end", x + t * ax, y + t * ay, turn + 180)


LONG = ["causeway_ballistic", "outrider_laser", "vantage_ballistic", "stockade_ballistic", "palisade_plasma", "rampart_laser", "meridian_plasma", "bulkhead_ballistic", "traverse_ballistic", "drover_ballistic", "tumbler_laser"]
SMALL = ["courier_ballistic", "courier_laser", "courier_plasma", "drover_ballistic", "tumbler_laser", "breaker_plasma", "lantern_laser", "mandrel_plasma"]


CASES = ("cargo:dark", "cargo:amber", "cargo:dark", "cargo:white", "cargo:blue")


def crates_on(r, rows, z):
    """A few cases on top of cupboards."""
    for i, (x, y, turn) in enumerate(rows):
        r.put("crate.s", x, y, turn, CASES[i % 5], z)


def guns():
    r = Room("guns", "faction")
    n = 0
    x = 0.6
    for kind in "CCCCCRCCCCC":
        w = 1.0 if kind == "C" else 2.0
        c = r.north("case.wall" if kind == "C" else "rack.gun", x + w / 2, 0.6 if kind == "C" else 0.4)
        k = 1 if kind == "C" else 6
        r.goods(c, [LONG[(n + i) % len(LONG)] for i in range(k)])
        n += k
        x += w
    crates_on(r, ((1.2, 15.55, 0), (2.1, 15.55, 8), (4.7, 15.55, 0), (9.2, 15.55, -6), (10.0, 15.55, 90), (12.2, 15.55, 0)), 2.4)
    for i in range(5):
        s = r.east("shelf", 12.8 - i * 2.05, 0.6)
        r.on(s, "board.1", "fill.boxes")
        r.goods(s, [SMALL[(j + i) % 8] if (j + i) % 4 else "item:cell" for j in range(6)])
    for x, y in ((4.0, 10.6), (4.0, 7.4), (4.0, 4.2)):
        s = r.put("island", x, y)
        r.goods(s, [(SMALL + ["item:cell", "item:medkit", "item:scanner"])[(j * 3 + int(y)) % 11] for j in range(16)])
    run = r.along(["till.end.l", "till.mid.2", "till.mid.1", "till.end.r"], 8.6, 10.6)
    r.on(run[0], "top.1", "top.terminal")
    r.on(run[1], "top.1", "top.monitor", 180)
    r.on(run[3], "top.1", "top.trays")
    r.put("chair.desk", 11.9, 11.7, 20)
    # Show window: two lit stands, a suit, and green at both ends.
    for x, w in ((4.7, "meridian_laser_legendary"), (11.2, "causeway_ballistic")):
        r.goods(r.put("stand.plinth", x, 1.3, 180), [w])
    r.goods(r.put("stand.armour", 12.9, 1.4, 180), ["suit:marine"])
    r.goods(r.put("stand.armour", 3.0, 1.4, 180), ["suit:scout"])
    r.goods(r.put("stand.plinth", 10.4, 6.0), ["vantage_ballistic"])
    r.put("bench.2", 13.2, 4.3)
    r.green(1.0, 1.0)
    r.green(15.0, 1.0, "plant.sword")
    r.green(8.0, 13.0, "plant.sword")
    r.person("crew.b", 10.4, 11.6, 0)
    r.person("crew.a", 7.3, 7.9, 90)
    r.person("crew.c", 10.6, 9.3, 170)
    r.person("crew.e", 9.2, 5.2, 130)
    return r


def armour():
    r = Room("armour", "faction")
    for i in range(6):
        r.goods(r.north("stand.armour", 1.4 + i * 1.5, 1.0), [("suit:marine", "suit:salvage", "suit:scout")[i % 3]])
    r.north("rail.clothes", 10.78, 0.6)
    r.north("locker.row.2", 12.8, 0.6)
    for i in range(6):
        s = r.east("shelf", 12.8 - i * 2.05, 0.6)
        r.on(s, "board.1", "fill.clothes" if i % 2 else "fill.boxes")
        r.on(s, "board.2", "fill.clothes")
        r.goods(s, ["armour:helmet.bulwark.common", "armour:helmet.carapace.rare", "armour:helmet.bulwark.epic"])
    for y in (10.0, 6.6):
        s = r.put("island", 4.2, y)
        r.goods(s, [("armour:helmet.bulwark.rare", "armour:helmet.carapace.common", "armour:helmet.carapace.epic", "item:medkit")[j % 4] for j in range(16)])
    run = r.along(["till.end.l", "till.mid.2", "till.end.r"], 8.8, 10.4)
    r.on(run[1], "top.1", "top.monitor", 180)
    r.goods(r.put("stand.armour", 5.0, 1.5, 180), ["suit:salvage"])
    r.goods(r.put("stand.armour", 11.0, 1.5, 180), ["suit:marine"])
    r.green(1.0, 1.0)
    r.green(15.0, 1.0, "plant.fern")
    r.person("crew.d", 10.8, 11.4, 0)
    r.person("crew.b", 8.4, 6.0, 30)
    return r


def counter():
    """The public counter of Administration on deck 3 (24 x 8)."""
    r = Room("counter", window=(4, 0, 20, 8))
    run = r.along(["hero.end.l", "hero.mid.2", "hero.mid.1", "hero.mid.2", "hero.end.r"], 4.5, 5.0)
    r.on(run[0], "top.1", "top.trays")
    r.on(run[1], "top.1", "top.monitor", 180)
    r.on(run[2], "top.1", "top.lamp")
    r.on(run[3], "top.1", "top.monitor", 180)
    r.on(run[4], "top.1", "top.trays")
    r.put("chair.desk", 6.6, 6.0, 0)
    r.put("chair.desk", 9.6, 6.1, 340)
    r.north("slats.2", 9.3, 0.1)
    for x in (7.2, 16.0, 18.1):
        s = r.north("shelf.office", x, 0.45)
        r.on(s, "board.1", "fill.boxes")
        r.on(s, "board.2", "fill.books")
        r.on(s, "board.3", "fill.books" if x != 7.2 else "fill.boxes")
    r.put("plant.hang", 6.7, 7.6, z=2.3)
    r.put("plant.hang", 18.6, 7.6, z=2.3)
    r.seats(14.0, 5.0, 0, 1)
    r.seats(19.4, 1.5, 180, 1)
    t = r.put("table.low", 18.2, 5.0)
    r.on(t, "top.1", "plant.flowers")
    r.green(19.4, 5.0)
    r.green(3.6, 1.6)
    r.green(14.0, 7.3, "plant.sword")
    for x in (6.0, 8.0):
        r.put("belt.queue.2", x, 2.9)
    for x in (5.0, 7.0, 9.0):
        r.put("post.queue", x, 2.9)
    r.person("crew.c", 7.6, 6.0, 0)
    r.person("crew.a", 8.0, 3.8, 180)
    r.person("crew.b", 12.6, 2.9, 230)
    r.person("sit.a", 15.0, 4.9, 0)
    return r


def arrivals():
    """East part of the Arrivals hall: waiting seats, kiosk, information counter."""
    r = Room("arrivals", window=(28, 6, 44, 22))
    n = len(r.rows)
    k = r.put("kiosk.shell", 35, 18, 0, "fit:warm")
    r.on(k, "board.1", "fill.bottles", 0, "fit:warm")
    r.on(k, "board.2", "fill.bottles", 0, "fit:warm")
    r.on(k, "top.1", "top.terminal")
    for i, (x, y, g) in enumerate(((34.0, 16.7, "cup"), (34.2, 16.7, "cup"), (36.0, 16.7, "bowl"), (36.25, 16.75, "wrap"), (36.1, 17.9, "bottle"), (36.1, 18.1, "bottle"))):
        r.put("good." + g, x, y, 20 * i, None, 0.90)
    r.plan(n)
    for y in (12.6, 8.9):  # the way to the liners runs between them at y 11
        r.seats(37.0, y, 0, 2)
        r.seats(43.4, y + 0.98, 180, 2)
    r.hedge(38.2, 7.0)
    r.hedge(40.2, 7.0, 0, ("plant.flowers", "plant.big", "plant.flowers"))
    p = r.put("planter.round", 32.6, 8.7)
    r.on(p, "tree", "tree.small")
    for i, kind in enumerate(("plant.fern", "plant.flowers", "plant.fern", "plant.flowers", "plant.fern", "plant.flowers")):
        r.on(p, f"plant.{i + 1}", kind, 60 * i)
    r.wall("e", 16.6, ["rack.news"], "fit:warm")
    r.north("bin.sort", 30.75, 0.5)
    run = r.along(["hero.end.l", "hero.mid.2", "hero.end.r"], 29.0, 16.2)
    r.on(run[1], "top.1", "top.monitor", 180)
    r.on(run[0], "top.1", "top.trays")
    r.put("kiosk.info", 36.2, 4.6, 0)
    r.put("bench.2", 32.2, 21.1)
    r.green(33.8, 21.2)
    # West half: luggage lockers and seats; a low planter, because a tree would hide the departures board.
    r.wall("s", 1.6, ["locker.row.2", "locker.row.2", "locker.row.2", 0.4, "vend.drink", "vend.snack", 0.4, "bin.sort"])
    r.wall("s", 35.6, ["vend.drink", "vend.snack", 0.4, "locker.row.2", "locker.row.2", "locker.row.2"])
    for y in (5.2, 14.2):  # clear of who comes in from the Wharf
        r.seats(5.0, y, 0, 3)
        r.seats(14.4, y + 0.98, 180, 3)
    r.hedge(3.2, 14.6, 90)
    r.hedge(16.4, 14.6, 90, ("plant.flowers", "plant.big", "plant.flowers"))
    r.tree(18.0, 6.0, "plant.big")
    r.green(20.3, 20.9)
    r.green(50.9, 20.9, "plant.fern")
    r.green(50.9, 1.2)
    r.put("trolley", 47.6, 17.0, 90)
    r.put("crate.m", 47.6, 16.55, 90, "cargo:blue", 0.315)
    r.put("crate.s", 47.6, 17.48, 80, "cargo:amber", 0.315)
    r.person("crew.c", 31.0, 17.2, 0)
    r.person("crew.a", 33.6, 15.2, 200)
    r.person("crew.b", 36.0, 11.2, 140)
    r.person("sit.a", 38.7, 8.8, 0)
    r.person("sit.b", 41.7, 8.8, 0)
    r.person("sit.c", 39.7, 12.5, 0)
    return r


def general():
    r = Room("general", "fit:bright")
    fills = ("fill.food", "fill.drink", "fill.mixed", "fill.boxes", "fill.clothes")
    # Its door is on the north side: stock on the east wall and in the middle, the counter by the door.
    for i in range(6):
        s = r.east("shelf", 3.2 + i * 2.05, 0.6)
        for b in (1, 2, 3):
            r.on(s, f"board.{b}", fills[(i + b) % 5])
    for i, y in enumerate((2.4, 5.0, 7.6)):
        for j, x in enumerate((3.0, 5.05)):
            g = r.put("shelf.gondola", x, y)
            for b in (1, 2, 3, 4):
                r.on(g, f"board.{b}", fills[(i * 2 + b + j) % 4], 180 if b > 2 else 0)
    # It looks to the door: who comes in stands before it, not behind it.
    run = r.along(["till.end.l", "till.mid.2", "till.end.r"], 5.6, 11.2, 180)
    r.on(run[2], "top.1", "top.terminal")
    r.on(run[1], "top.1", "top.monitor", 180)
    for i, g in enumerate(("bar", "bar", "bar", "can", "can", "wrap")):
        r.put("good." + g, 4.55 + 0.13 * i, 11.35, 90 if g != "can" else 0, None, 0.90)
    r.put("rail.clothes", 7.3, 10.9)
    # On the side wall, clear of the sign over the door and of the end of the counter, which is the way
    # between the shelves and the till.
    r.west("vend.drink", 5.35, 0.9)
    r.west("vend.snack", 6.4, 0.9)
    r.green(7.0, 12.9, "plant.fern")
    r.green(0.8, 8.9)
    r.put("crate.stack.c", 1.0, 3.2, 90)
    r.person("crew.b", 3.6, 10.2, 180)
    r.person("crew.a", 7.2, 6.4, 90)
    return r


def noodles():
    """The noodle bar: open to Market Row on the north, bar and kitchen on the east, booths on the west."""
    r = Room("food", "fit:warm", window=(0, 3, 12, 16))
    run = r.along(["bar.end.l", "bar.mid.2", "bar.mid.2", "bar.mid.2", "bar.end.r"], 7.9, 13.6, 270)
    for i in range(7):
        r.put("stool.bar", 7.05, 13.0 - i * 1.05, 90)
    for i, g in enumerate(("bowl", "cup", "bowl", "bottle", "bowl")):
        r.put("good." + g, 7.75, 12.85 - i * 1.05, 0, None, 0.913)
    r.on(run[3], "top.1", "bar.case.1")
    r.east("kitchen.range.2", 11.4, 0.8)
    r.east("kitchen.prep.2", 9.35, 0.8)
    r.east("kitchen.sink.2", 7.3, 0.7)
    r.on(run[1], "top.1", "bar.taps", 180)
    r.east("fridge.1", 5.8, 0.7)
    for i in range(1):
        s = r.east("shelf", 13.5, 0.6)
        r.on(s, "board.1", "fill.boxes")
        r.on(s, "board.2", ("fill.bottles", "fill.food")[i % 2])
        r.on(s, "board.3", ("fill.food", "fill.bottles")[i % 2])
    for i in range(3):
        y = 12.0 - i * 3.4
        r.put("booth.seat", 2.4, y + 1.2, 0)
        r.put("booth.seat", 2.4, y - 1.2, 180)
        r.supper(r.put("table.cafe", 2.0, y, 0))
    r.green(5.0, 4.4, "plant.big")
    r.green(1.0, 14.9, "plant.fern")
    r.person("crew.b", 9.4, 11.0, 270)
    r.person("crew.a", 5.3, 8.4, 60)
    r.person("sit.a", 2.9, 13.1, 0)
    r.person("sit.b", 1.9, 7.5, 180)
    return r


def engines():
    """Small engines at their real size (#917); the big ones are in the Ship Hall. Covers lie on the shelves."""
    r = Room("engines", "fit:workshop")
    for y in (5.0, 8.0):
        r.goods(r.put("stand.show.1", 6.4, y), ["part:thruster"])
    r.goods(r.west("stand.show.2", 5.5, 1.5), ["part:thruster", None])
    r.goods(r.west("stand.show.1", 10.0, 1.5), ["part:thruster"])
    r.goods(r.put("stand.plinth", 9.6, 1.5, 180), [None])
    run = r.along(["till.end.l", "till.mid.2", "till.end.r"], 5.4, 12.4)
    r.on(run[1], "top.1", "top.monitor", 180)
    r.on(run[0], "top.1", "top.terminal")
    for i in range(4):
        # The covers for sale lie on the middle board.
        r.wares(r.north("shelf.wide", 3.3 + i * 2.05, 0.6), i, boards=2)
    r.east("bench.work.3", 13.6, 0.9)
    r.east("rack.paint", 10.6, 0.5)
    for i in range(3):
        r.wares(r.east("shelf", 8.2 - i * 2.05, 0.6), i + 4)
    r.put("cart.tool", 9.8, 11.4, 240, "cargo:red")
    r.put("drum.cable", 11.0, 1.4, 20, "cargo:amber")
    r.put("bench.2", 3.0, 1.0, 180)
    r.green(1.0, 1.0)
    r.green(8.2, 1.0, "plant.sword")
    r.person("crew.a", 7.2, 13.4, 0)
    r.person("crew.c", 8.9, 6.6, 160)
    return r


def atrium():
    """The tree planter in the middle of the Atrium."""
    r = Room("atrium", window=(9, 12, 27, 30))
    # The plan's tree: the game draws its planter as a fixture, stretched to the plan's size (furnish.ts).
    f = next(f for f in PLAN["fixtures"] if f["kind"] == "tree" and f["room"] == "atrium")
    x, y, wide = f["at"][0] - 116, f["at"][1] - 60, f["size"][0] / SIZE["planter.ring"][0]
    r.put("planter.ring", x, y)
    r.plan(0)
    beds = {s["name"]: s["at"] for q in FACTS if q["id"] == "planter.ring" for s in q["sockets"]}
    r.put("tree.broad", x, y, 0, None, beds["tree"][2])
    for i in range(14):
        a, b, z = beds[f"plant.{i + 1}"]
        r.put(("plant.fern", "plant.flowers", "plant.big", "plant.flowers", "plant.fern", "plant.sword", "plant.flowers")[i % 7], x + a * wide, y + b * wide, 50 * i, None, z)
    r.put("bench.2", 11.6, 14.6, 135)
    r.green(10.4, 16.2)
    r.green(13.2, 13.2, "plant.fern")
    r.put("bench.2", 29.0, 14.8, 45 + 180)  # outside the red line
    r.green(30.2, 16.4, "plant.fern")
    r.green(27.8, 13.4)
    r.put("bench.2", 11.6, 29.4, 45)
    r.green(10.6, 27.3, "plant.fern")
    r.put("bench.2", 24.2, 29.2, 315)
    r.green(25.4, 27.6)
    r.tree(8.4, 4.4)
    r.tree(25.6, 2.6)
    r.tree(8.6, 35.6)
    r.wall("n", 1.2, ["bin.sort", 0.3, "rack.news"])
    # The two kiosks have seats, and no machines that sell the same beside them (#923).
    r.wall("e", 7.0, ["bench.2", "bench.2", 0.3, "bench.2"])
    r.wall("n", 7.7, ["bench.2"])
    r.person("crew.a", 14.6, 16.4, 200)
    r.person("crew.c", 15.5, 16.0, 60)
    return r


# ---- group B ------------------------------------------------------------------------------------------
def security():
    """The checkpoint between the Wharf side and the Atrium: people walk north and south."""
    r = Room("security")
    # The plan's three gates (drawn by the kit) stand at x 6.3, 9.3 and 12.3; their ways stay free north and south.
    b = r.put("scan.bag", 15.95, 3.4, 270)
    r.on(b, "goods.1", "tray.bag")
    r.on(b, "goods.2", "tray.bag")
    r.put("belt.queue.2", 18.4, 3.5)  # closes the gap to the guard
    for x in (17.4, 19.4):
        r.put("post.queue", x, 3.5)
    b = r.put("booth.guard", 20.9, 4.6)
    r.on(b, "top.1", "top.monitor", 180)
    # Left things wait in the west corners; those who are called aside sit in the east ones.
    r.wall("n", 0.6, ["locker.row.2", "cooler.1"])
    r.wall("s", 0.8, ["rack.luggage.2"])
    r.wall("s", 21.4, ["bench.2"])
    r.wall("n", 22.6, ["bin.sort"])
    r.person("crew.b", 7.8, 5.2, 330)
    r.person("crew.a", 6.3, 1.4, 180)
    r.person("crew.c", 12.3, 3.5, 0)
    r.person("crew.b", 20.9, 5.0, 0)
    r.person("crew.e", 13.0, 1.5, 180)
    r.person("crew.d", 17.1, 4.4, 20)
    return r


def armoury():
    """The free Armoury: every gun, tool and set of the game on show."""
    r = Room("armoury", window=(0, 0, 32, 20))
    # What stands in it is the game's own list (packages/sim/src/station-armoury.ts): long guns on the north
    # wall, small things in the islands, sets on the figures. Free places are for what comes next.
    r.wall("n", 0.45, ["case.wall"] * 4 + ["rack.gun"] * 2 + ["case.wall"] * 4 + ["rack.gun"] * 2 + ["case.wall"] * 2 + ["rack.gun"] * 2, gap=0)
    r.east("vend.drink", 25.6, 0.9)
    for y in (21.3, 24.3, 27.3):
        for x in (4.2, 10.2, 21.8, 27.8):
            if (x, y) != (27.8, 27.3):  # the way in from the ready room
                r.put("island", x, y)
    # The Uniques: a rack for each faction, side by side across the room, open in the middle. The paint tells
    # station-armoury.ts which racks these are; the last two are for factions still to come.
    for i in range(14):
        r.put("rack.gun", 1.2 + 2 * i + (3.6 if i > 6 else 0), 17.7, 0, "fit:dark")
    # Rows of ten figures on both sides of the way from the gunsmith's arch, nine more beside the drones.
    for y in (5.4, 7.7, 10.0, 12.3, 14.6):
        for i in range(10):
            for x in (1.7 + 1.25 * i, 19.05 + 1.25 * i):
                r.put("stand.armour", x, y)
    for i in range(6):
        r.put("stand.armour", 19.05 + 1.25 * i, 2.35)
    for i in range(5):
        r.put("stand.part.2", 1.9 + 2.55 * i, 2.35)
    r.put("shelf.office", 28.4, 0.5, 180)
    # Behind the racks of the Uniques, towards the islands: places to sit, and plants. No more racks: the server
    # keeps what hangs in a rack under its number in this list (station-racks.ts), and north is the first view.
    for x in (0.0, 17.6):
        for i, name in enumerate(("bench.2", "planter.box.2", "bench.2", "planter.box.2", "bench.2")):
            r.put(name, 2.2 + 2.5 * i + x, 18.45, 180)
    # Parts for guns, on the wall of the gun racks, past the way to the ready room.
    r.north("shelf", 30.4, 0.6)
    r.person("crew.a", 16.0, 6.8, 180)
    r.person("crew.b", 13.4, 25.8, 220)
    return r


def inspect():
    r = Room("inspect")
    b = r.put("scan.bag", 10.2, 15.4)
    r.put("scan.belt.2", 7.2, 15.4)
    r.put("scan.belt.2", 13.2, 15.4)
    r.put("scan.belt.2", 15.2, 15.4)
    r.put("crate.m", 7.4, 15.4, 0, "cargo:amber", 0.73)
    r.put("crate.s", 13.3, 15.4, 10, "cargo:dark", 0.73)
    r.put("arm.loader", 16.2, 12.2, 200)
    for i, (x, y, k) in enumerate(((2.0, 21.8, "a"), (4.4, 21.8, "b"), (6.8, 22.0, "a"), (15.6, 21.5, "b"), (18.0, 21.4, "a"), (18.2, 18.6, "b"))):
        r.put("crate.stack." + k, x, y, 90 * (i % 4))
    for i in range(3):
        r.put("cage.2", 9.6 + i * 2.05, 22.9)
    r.put("lifter", 5.0, 12.0, 200)
    p = r.put("pallet", 3.6, 11.5, 20, "cargo:amber")
    r.on(p, "top.1", "crate.m", 0, "cargo:white")
    r.put("trolley", 11.0, 11.2, 10)
    r.put("crate.s", 10.6, 11.1, 10, "cargo:amber", 0.315)
    r.put("crate.s", 11.4, 11.3, 0, "cargo:dark", 0.315)
    d = r.put("desk.staff.l", 16.4, 5.2, 0)
    r.on(d, "top.1", "top.monitor", 180)
    r.on(d, "top.2", "top.trays")
    r.put("chair.desk", 16.8, 5.7, 0)
    for i in range(3):
        r.east("locker.row.2", 1.6 + i * 2.05 if i < 1 else 7.6 + i * 2.05, 0.6)
    r.put("barrel.4", 1.6, 8.0)
    r.put("barrel.4", 3.2, 7.8, 90)
    r.put("rail.guard.2", 8.2, 13.4)
    r.put("rail.guard.2", 10.2, 13.4)
    r.put("rail.guard.2", 12.2, 13.4)
    r.person("crew.b", 9.2, 16.6, 0)
    r.person("crew.a", 6.3, 11.6, 90)
    r.person("crew.c", 15.8, 3.4, 180)
    return r


def medical():
    """Eight beds in two rows with curtains between them, the desk by the doors, a waiting corner."""
    r = Room("medical")
    for i in range(5):
        r.put("bed.medical", 1.6 + i * 3.0, 14.6)
        r.put("monitor.medical", 2.6 + i * 3.0, 15.3)
        r.north("headwall.medical.2", 1.6 + i * 3.0, 0.12)
        if i:
            r.put("curtain.2", 0.25 + i * 3.0, 14.4, 90)
        if i % 2 == 0:
            r.put("stool.medical", 2.7 + i * 3.0, 13.8)
    r.north("cabinet.medical", 16.2, 0.5)
    run = r.along(["hero.end.l", "hero.mid.2", "hero.end.r"], 12.4, 8.2, 0, "medical")
    r.on(run[1], "top.1", "top.monitor", 180, "medical")
    r.on(run[0], "top.1", "top.trays")
    r.put("chair.desk", 14.4, 9.2, 0)
    for i in range(3):
        r.east("cabinet.medical", 8.8 - i * 1.02, 0.5, "medical")
    r.seats(13.0, 2.0, 0, 2)
    r.green(12.2, 1.6)
    # Near row: heads together at a low green line, open to the south.
    for i in range(3):
        r.put("bed.medical", 1.6 + i * 3.0, 7.6)
        r.put("monitor.medical", 2.6 + i * 3.0, 8.3)
        if i:
            r.put("curtain.2", 0.25 + i * 3.0, 7.4, 90)
    r.put("stool.medical", 5.7, 6.7)
    r.hedge(10.4, 6.0, 90)
    # Treatment corner: a bench with trays, a trolley and the scanner table.
    for i in range(3):
        r.wall("w", 1.0 + i * 1.02, ["cabinet.medical"], "medical")
    for x, y, z in ((9.3, 2.55, 0), (9.3, 3.58, 0), (9.3, 3.05, 0.85)):
        r.put("crate.medical", x, y, 90, "medical", z)
    r.put("bed.medical", 5.0, 2.6, 90)
    r.put("monitor.medical", 3.4, 3.6, 30)
    r.put("monitor.medical", 3.4, 1.5, 140)
    r.put("stool.medical", 5.2, 3.9)
    r.put("curtain.2", 7.4, 2.4, 90)
    r.green(8.6, 1.0, "plant.fern")
    r.person("crew.d", 5.9, 13.4, 180)
    r.person("crew.b", 14.0, 6.6, 180)
    r.person("crew.d", 13.6, 9.2, 0)
    r.person("crew.c", 5.6, 4.1, 0)
    r.person("sit.b", 15.7, 1.9, 0)
    return r


def office():
    """East part of the Administration office behind the public counter."""
    r = Room("office", window=(20, 4, 38, 22))
    for row, y in enumerate((8.0, 12.0, 16.0)):
        for col, x in enumerate((4.0, 8.0, 12.0, 16.0, 23.0, 27.0, 31.0)):
            d = r.put("desk.office", x, y)
            r.on(d, "top.1", "top.monitor", 180)
            r.on(d, "top.2", ("top.trays", "top.lamp", "top.tablet")[(row + col) % 3], 180)
            r.put("chair.desk", x - 0.25, y + 0.95, 20 * ((row + col) % 3 - 1))
        # A carpet under each group of desks, one house colour and one warm row.
        paint = "fit:warm" if row == 1 else "faction"
        for x in (6.0, 14.0, 25.0):
            r.put("rug.6", x, y + 0.5, 0, paint)
        r.put("rug.4", 31.0, y + 0.5, 0, paint)
        for x in (6.0, 14.0, 25.0):
            if row == 1:
                r.green(x, y, "plant.big")
            else:
                r.hedge(x, y + 0.1, 90, ("plant.fern", "plant.flowers", "plant.fern"))
    r.wall("s", 1.2, ["shelf.office", "shelf.office", "slats.2", "shelf.office", 0.6, "vend.snack", "bin.sort", 0.6, "shelf.office", "slats.2", "shelf.office", "shelf.office"])
    r.wall("w", 5.0, ["chart.orbit", 1.0, "chart.orbit"])
    for i in range(17):
        x = 2.75 + i * 2.05
        if i % 3 == 2:
            r.north("slats.2", x, 0.1)
            r.put("plant.hang", x, 21.6, z=1.7)
        else:
            s = r.north("shelf.office", x, 0.45)
            for b in (1, 2, 3):
                r.on(s, f"board.{b}", "fill.books" if (i + b) % 4 else "fill.boxes")
    r.east("chart.orbit", 15.0, 0.12)
    r.east("bin.sort", 11.6, 0.5)
    r.east("vend.drink", 10.2, 0.9)
    r.put("table.low", 35.2, 18.6)
    r.put("bench.2", 35.2, 20.2)
    r.put("bench.2", 33.4, 18.6, 90)
    r.green(37.2, 20.6)
    r.green(36.8, 6.2, "plant.sword")
    r.person("crew.c", 28.8, 10.0, 200)
    r.person("sit.c", 22.75, 9.0, 180)
    r.person("sit.a", 30.75, 13.0, 180)
    return r


def traffic():
    """Traffic control: two rows of consoles that look out through the glass at the ships."""
    r = Room("traffic", window=(12, 0, 32, 10))
    for x in (4.0, 6.0, 8.0, 15.0, 17.0, 19.0, 21.0, 23.0, 25.0, 27.0, 29.0, 36.0, 38.0, 40.0):
        r.put("console.desk.2", x, 7.4, 180)
        r.put("chair.desk", x, 6.3, 180)
    for x in (16.0, 18.0, 26.0, 28.0):
        r.put("console.desk.2", x, 3.6, 180)
        r.put("chair.desk", x, 2.5, 180)
    for x in (6.0, 18.0, 26.0, 38.0):
        r.put("rug.6", x, 6.0)
    for x in (11.6, 32.4):
        r.hedge(x, 7.6, 90)
    r.green(14.0, 3.4)
    r.green(30.0, 3.4)
    r.wall("e", 2.0, ["screen.wall.4"])
    r.wall("w", 8.0, ["screen.wall.1"])
    r.person("crew.c", 22.0, 4.9, 180)
    r.person("sit.a", 17.0, 6.4, 180)
    r.person("sit.b", 25.0, 6.4, 180)
    r.person("sit.c", 26.0, 2.6, 180)
    return r


def hotel():
    """Capsule hotel: reception and luggage by the stair, a lounge, two aisles of pods with a common table in
    front, a tea corner by the arch, a reading corner at the glass, and the washroom behind low screens."""
    r = Room("hotel", window=(22, 4, 44, 22))
    # Pods.
    r.wall("n", 24.4, ["bunk.pod.2"] * 10)
    for i in range(8):
        r.put("bunk.pod.2", 26.625 + i * 2.25, 13.5, 180)  # the hanging sign at 30 needs the gap between two
        r.put("bunk.pod.2", 26.625 + i * 2.25, 11.05, 0)
    r.hedge(24.6, 11.0, 90)
    r.hedge(24.6, 13.4, 90, ("plant.flowers", "plant.big", "plant.flowers"))
    for y in (11.05, 13.5):  # shoes stay outside
        r.put("rack.shoes.2", 44.4, y, 90)
    for x in (30.0, 36.0, 42.0):
        r.put("rug.4", x, 17.0, 0, "fit:warm")
    r.put("cart.linen", 40.6, 15.2)
    r.put("bag.case", 33.7, 15.1, 20)
    r.put("bag.case", 29.2, 9.4, 200, "cargo:red")
    # Reception on the west wall, the bags of the guests beside it.
    run = r.along(["hero.end.l", "hero.mid.2", "hero.mid.2", "hero.end.r"], 3.6, 8.0, 90)
    r.on(run[1], "top.1", "top.monitor", 180)
    r.on(run[3], "top.1", "top.lamp")
    r.on(run[0], "top.1", "top.trays")
    r.put("chair.desk", 2.4, 10.0, 90)
    r.wall("w", 0.8, ["locker.row.2", "locker.row.2"])
    for i, x in enumerate(r.wall("w", 7.6, ["shelf.office", "board.pods.2", "shelf.linen.2", "shelf.office"])):
        if i in (0, 3):
            r.fill(x, "clothes", "clothes", "books")
    r.wall("w", 16.6, ["locker.row.2", "locker.row.2"])
    r.put("bag.case", 4.7, 7.3, 100, "cargo:amber")
    # Lounge.
    for x in (15.0, 20.0):
        r.put("rug.4", x, 6.4, 90)
        t = r.put("table.low", x, 6.4)
        r.on(t, "top.1", "plant.flowers")
        r.put("booth.seat", x, 7.9, 0, "fit:warm")
        r.put("booth.seat", x, 4.9, 180, "fit:warm")
    r.put("rug.4", 9.6, 16.4, 90)
    r.put("table.low", 9.6, 16.4)
    r.put("booth.seat", 9.6, 17.9, 0, "fit:warm")
    r.put("booth.seat", 9.6, 14.9, 180, "fit:warm")
    r.hedge(17.5, 6.4, 90)
    r.tree(12.0, 12.4)
    r.tree(18.0, 13.4)
    r.wall("s", 13.0, ["rack.news", 0.3, "bin.sort"])
    # Shoes stay low under the cut wall, by the common table where the guests eat what the machines sell.
    r.wall("n", 0.9, ["rack.luggage.2", "rack.luggage.2", 0.2, "bag.case"])  # low: the name of the hotel is above
    for x in (25.4, 34.6, 40.6):
        r.wall("s", x, ["rack.shoes.2"])
    for x in (28.0, 33.0, 38.0):
        r.put("bench.2", x, 7.9)
        r.hedge(x + 2.4, 7.9)
    for x in (29.5, 32.55, 38.5):
        t = r.put("table.long", x, 2.55)
        r.lay(t, [("meal.stew", -0.5, -0.24, 0), (("meal.eaten", "meal.plate")[x < 30], 0.5, 0.24, 180)], [("top.plant", 0, 0), ("top.caddy", 1.0, 0)])
        for s in (-1, 1):
            r.put("bench.2", x, 2.55 + s * 0.85, 0 if s > 0 else 180)
    # Tea corner: it stands with its back to the washroom.
    r.along(["kitchen.run.2", "kitchen.run.2"], 47.4, 7.62)
    r.put("cooler.1", 46.9, 7.65)
    r.cafe(45.4, 2.9, 45)
    r.cafe(48.2, 2.9)
    r.put("bin.sort", 48.6, 0.5, 180)
    # Reading corner at the glass.
    r.put("vend.drink", 55.6, 7.45)
    r.put("vend.snack", 56.65, 7.45)
    r.fill(r.put("shelf.office", 58.2, 7.65), "books", "books", "books")
    r.put("rug.4", 57.4, 3.6, 0, "fit:warm")
    r.put("table.low", 57.4, 3.6)
    r.put("booth.seat", 57.4, 5.1, 0, "fit:warm")
    r.put("booth.seat", 57.4, 2.1, 180, "fit:warm")
    r.hedge(54.9, 3.6, 90)
    # Washroom: toilets and laundry on the north wall, showers and wash stands as islands, lockers to change at.
    for y in (9.05, 11.05, 13.05):
        r.put("divider.2", 47.2, y, 90)
    r.put("divider.post", 47.2, 14.15)
    r.put("divider.post", 47.2, 18.7)
    r.put("divider.2", 47.2, 19.8, 90)
    r.put("divider.2", 48.4, 8.05, 180)
    r.put("divider.2", 50.4, 8.05, 180)
    r.put("divider.post", 51.5, 8.05)
    r.put("divider.post", 54.9, 8.05)
    r.put("divider.2", 56.0, 8.05, 180)
    r.put("divider.2", 58.0, 8.05, 180)
    r.wall("n", 47.5, ["toilet.stall.1"] * 6 + [0.3, "laundry.2", "laundry.2"], gap=0)
    r.green(58.7, 21.2)
    for i in range(5):
        r.put("shower.1", 50.2 + i * 1.02, 16.4, 180)  # back to back
        r.put("shower.1", 50.2 + i * 1.02, 15.35)
    for x in (50.6, 52.65):
        r.put("wash.2", x, 12.0, 180)
        r.put("wash.2", x, 11.38)
    for y in (11.1, 13.15):
        r.put("locker.row.2", 56.92, y, 90)
        r.put("locker.row.2", 56.28, y, 270)
        r.put("bench.2", 59.2, y, 270)
    r.put("bin.sort", 56.6, 9.6)
    r.green(59.2, 9.2, "plant.fern")
    r.hedge(59.2, 16.2, 90)
    r.person("crew.a", 30.2, 16.6, 90)
    r.person("crew.c", 36.0, 17.0, 250)
    r.person("sit.b", 32.5, 7.6, 0)
    r.person("crew.e", 40.2, 8.8, 40)
    return r


# ---- group C ------------------------------------------------------------------------------------------
def silos():
    """Raw stock silos beside the refinery."""
    r = Room("silos", window=(22, 22, 40, 40))
    r.pipe_returns = True
    # The paint of a tank says what is in it: water blue, fuel red, acid amber, gases white.
    for x, paint in ((3, "cargo:amber"), (7.4, "cargo:amber"), (11.8, "cargo:white")):
        r.put("tank.4", x, 37, 0, paint)
    for y, paint in ((32.4, "cargo:amber"), (28.0, "cargo:white"), (23.6, "cargo:white")):
        r.put("tank.4", 2.6, y, 90, paint)
    for x in (6.0, 8.4, 10.8, 13.2):
        r.put("tank.2", x, 1.6, 180, "cargo:blue")
    r.put("hopper.4", 9.0, 26.0, 0, "cargo:amber")
    r.put("hopper.4", 9.0, 18.0, 0, "cargo:dark")
    for y in (2.5, 3.5, 4.5, 5.5, 6.5, *(9.5 + i for i in range(9))):  # from the water tanks to the chute of the hopper
        r.put("pipe.straight", 9.0, y, 90, "cargo:amber")
    r.put("pipe.pump", 9.0, 8.0, 90, "cargo:amber")
    r.wall("w", 3.0, ["cabinet.power"] * 3 + [0.5, "bench.work.3", 0.4, "locker.row.2"])
    r.wall("s", 26.0, ["crate.stack.a", "crate.stack.b", 1.0, "crate.stack.a"])
    for x, paint in ((25, "cargo:blue"), (29.6, "cargo:blue"), (34.2, "cargo:red")):
        r.put("tank.4", x, 37, 0, paint)
    for y in (29.2, 31.3, 33.4):
        r.put("tank.2", 38.2, y, 270, "cargo:red")
    r.put("gantry.stair", 24.2, 33.6)
    for x in (28.2, 32.2):
        r.put("gantry.4", x, 33.6)
    r.put("gantry.edge.1", 34.2, 33.6, 270, "safety", 3.0)
    r.put("hopper.4", 25.6, 28.5, 0, "cargo:amber")
    y = 31.2
    r.put("pipe.turn", 25.5, y, 90, "cargo:amber")
    for x in (26.5, 27.5):
        r.put("pipe.straight", x, y, 0, "cargo:amber")
    for dy in (1, 2):
        r.put("pipe.straight", 25.5, y - dy, 90, "cargo:amber")
    for i, k in enumerate(("straight", "straight", "valve", "straight", "tee", "straight", "straight")):
        r.put("pipe." + k, 28.5 + i, y, 0, "cargo:amber")
    r.put("pipe.pump", 36.0, y, 0, "cargo:amber")
    for i in range(3):
        r.put("pipe.straight", 32.5, y - 1 - i, 90, "cargo:amber")
    r.put("tank.2", 32.5, 26.9, 0, "cargo:amber")  # the branch fills the tank that the bench draws from
    for i in range(4):
        r.put("rail.guard.2", 29.5 + i * 2, 25.6)
    r.put("bench.work.3", 35.5, 27.6)
    r.put("cabinet.power", 37.5, 27.6)
    r.put("cabinet.power", 38.5, 27.6)
    r.put("cart.tool", 37.0, 26.2, 20, "cargo:red")
    r.put("drum.cable", 23.6, 24.4, 30, "cargo:amber")
    r.put("barrel.4", 38.4, 25.4)
    r.put("barrel.4", 36.2, 24.0, 90)
    r.put("crate.stack.b", 26.6, 24.0)
    # What comes in as rock lies in open bays, two rows with room for a lifter between them.
    for y, row in ((13.4, ("iron", "crystal")), (6.4, ("ice", "iron"))):
        for i, ore in enumerate(row):
            r.put(f"bay.ore.{ore}", 26.7 + 4.1 * i, y)
    for x, ore in ((15.4, "crystal"), (19.5, "ice")):
        r.put(f"bay.ore.{ore}", x, 31.0)
    r.put("lifter", 28.6, 9.8, 100)
    # The way of the lifters from the refinery to the warehouse.
    for y in (6.0, 10.0, 14.0):
        r.put("mark.line.4", 24.0, y, 90)
    for y in (6.0, 13.0):
        r.put("mark.arrow.2", 20.0, y, 180)
    for x in (26.0, 33.0):
        r.put("mark.arrow.2", x, 20.0, 90)
    for x in (30.0, 34.0):
        r.put("mark.line.4", x, 23.2)
    r.person("crew.a", 31.0, 29.8, 200)
    r.person("crew.b", 35.4, 26.4, 180)
    return r


def arena():
    """South-west quarter of the combat deck, with covers and a platform as the plan puts them."""
    r = Room("arena", window=(4, 4, 26, 26))
    x0, y0 = ROOMS["arena"]["rect"][:2]
    for f in PLAN["fixtures"]:
        if f.get("room") != "arena":
            continue
        x, y = f["at"][0] - x0, f["at"][1] - y0
        if not (3 < x < 27 and 3 < y < 27):
            continue
        if f["kind"] == "cover":
            w, d, h = f["size"]
            kind = f.get("material", "metal")
            n = int(max(w, d))
            for i in range(n):
                t = i - n / 2 + 0.5
                r.put(f"cover.{kind}.{int(h)}", x + (t if w >= d else 0), y + (0 if w >= d else t), 0 if w >= d else 90, "cargo:amber" if kind == "metal" else "faction")
        elif f["kind"] == "platform":
            platform(r, x, y, *f["size"])
        elif f["kind"] == "drone-pad":
            r.put("pad.drone", x, y)
    r.plan(0)
    for i in range(3):
        r.put("rail.target.2", 19.0 + i * 2, 23.0)
    r.put("frame.target", 19.6, 23.0)
    r.put("frame.target", 22.4, 23.0)
    r.put("frame.wall.3", 23.0, 6.0, 0)
    # The sides of the field in paint: a red and a blue corner to start from, and the ring for a duel.
    r.put("mark.zone.6", 23.4, 15.4, 0, "cargo:red")
    r.put("mark.zone.6", 41.6, 27.4, 0, "cargo:blue")
    for x, y in ((40.2, 15.2), (15.2, 34.6)):
        r.put("mark.ring.6", x, y)
    # Along the walls those who wait: benches between the banners of both sides.
    for x, paint in ((13.4, "cargo:red"), (50.0, "cargo:blue")):
        r.wall("n", x, ["bench.2", "bench.2", 0.2, "cooler.1"], paint)
    for x in (12.6, 18.6, 40.2, 42.0):
        r.put("banner.hang.1", x, r.d - BACK - 0.11)
    r.wall("s", 5.0, [("locker.row.2", "cargo:red")] * 3 + [0.3, "bench.2"])
    r.wall("s", 42.0, ["bench.2", 0.3] + [("locker.row.2", "cargo:blue")] * 3)
    r.wall("w", 13.0, ["bench.2", 0.3, "cooler.1"], "cargo:red")
    r.wall("e", 22.0, ["bench.2", 0.3, "cooler.1"], "cargo:blue")
    r.person("crew.b", 11.0, 13.6, 160)
    r.person("crew.a", 20.0, 15.0, 30)
    return r


def platform(r, x, y, w, d, h):
    """A platform of the plan from 2 m decks, legs, rails and one stair to the south."""
    for i in range(int(w // 2)):
        for j in range(int(d // 2)):
            r.put("deck.test.2", x - w / 2 + 1 + 2 * i, y - d / 2 + 1 + 2 * j, z=h - 0.25)
    for sx in (-1, 1):
        for sy in (-1, 1):
            z = h - 0.25
            while z > 0.01:
                z -= 1
                r.put("leg.test", x + sx * (w / 2 - 0.25), y + sy * (d / 2 - 0.25), z=max(z, -0.02))
    for i in range(int(w // 2)):
        r.put("rail.guard.2", x - w / 2 + 1 + 2 * i, y + d / 2 - 0.06, z=h)
    for i in range(int(d // 2)):
        r.put("rail.guard.2", x + w / 2 - 0.06, y - d / 2 + 1 + 2 * i, 90, z=h)
        r.put("rail.guard.2", x - w / 2 + 0.06, y - d / 2 + 1 + 2 * i, 90, z=h)
    if h < 2:
        r.put("stair.test.2", x, y - d / 2 - 1.2)
        for s in (-1, 1):
            r.put("rail.guard.2", x + s * 2, y - d / 2 + 0.06, z=h)


def range_():
    r = Room("range", window=(0, 0, 18, 8))
    for i in range(5):
        r.put("range.lane", 6.9, 0.4 + i * 1.8, 90)
    for i in range(4):
        r.put("range.table.2", 7.2, 1.3 + i * 1.8, 90)
        for k in range(22):
            r.put("rail.target.2", 9.0 + k * 2, 1.3 + i * 1.8)
        r.put("frame.target", (30.0, 38.0, 46.0, 50.0)[i], 1.3 + i * 1.8, 270)
        r.put("frame.target", (12.0, 15.0, 13.6, 10.6)[i], 1.3 + i * 1.8, 270)
    s = r.north("rack.gun", 2.0, 0.4)
    r.goods(s, LONG[:6])
    for i in range(2):
        r.goods(r.north("case.wall", 3.6 + i, 0.6), [LONG[7 + i]])
    r.put("bench.2", 2.6, 1.2)
    r.person("crew.b", 5.7, 3.2, 90)
    r.person("crew.a", 5.7, 5.0, 90)
    return r


SCENES = dict(guns=guns, armour=armour, counter=counter, arrivals=arrivals, general=general, noodles=noodles, engines=engines, atrium=atrium,
              security=security, armoury=armoury, inspect=inspect, medical=medical, office=office, traffic=traffic, hotel=hotel,
              silos=silos, arena=arena, range=range_)


HOMELY = {"counter", "office", "council", "director", "quarters", "guild", "hotel", "library", "canteen", "mess", "ready", "lounge", "zenith", "interview", "secoff", "bunks"}


def free_wall(r, side, sign=3.2):
    """Free lengths of a wall: beside doors and glass, with nothing standing there, off the place for large print."""
    plan = ROOMS[r.id]
    x0, y0 = plan["rect"][:2]
    long, origin = (r.w, x0) if side == "n" else (r.d, y0)
    cuts = [(at - w / 2 - 1.4, at + w / 2 + 1.4) for s, at, w, _ in r.doors if s == side]

    def left(cuts):
        out = [(0.6, long - 0.6)]
        for a, b in cuts:
            out = [q for lo, hi in out for q in ((lo, min(hi, a)), (max(lo, b), hi)) if q[1] - q[0] > 0.05]
        return out

    for o in plan.get("outer", ()):
        if o["side"] == side:
            cuts.append((o.get("from", origin) - origin - 0.2, o.get("to", origin + long) - origin + 0.2))
    for link in PLAN["links"]:
        a = link["rect"]
        if any(s["deck"] == plan["deck"] for s in link["stops"]):
            near = plan["rect"][3] - a[3] if side == "n" else plan["rect"][2] - a[2]
            if -0.1 < near < 1.5:
                cuts.append((a[0] - x0 - 0.2, a[2] - x0 + 0.2) if side == "n" else (a[1] - y0 - 0.2, a[3] - y0 + 0.2))
    for f in PLAN["fixtures"]:
        if f["room"] == r.id:
            x, y = f["at"][0] - x0, f["at"][1] - y0
            if (r.d - y if side == "n" else r.w - x) < 2:
                cuts.append((x - 1.6, x + 1.6) if side == "n" else (y - 1.6, y + 1.6))
    rows = [q for q in r.rows if "on" not in q]
    rows.sort(key=lambda q: HIGH[q["piece"]] < 1.5)
    coded = False
    for row in rows + [None]:
        if not coded and (row is None or HIGH[row["piece"]] < 1.5):
            coded = True
            a, b = max(left(cuts), key=lambda q: q[1] - q[0], default=(0, 0))
            if b - a > 4:  # the code of the room is printed in the middle of the longest
                cuts.append(((a + b) / 2 - sign, (a + b) / 2 + sign))
        if row is None:
            break
        w, d = SIZE[row["piece"]]
        if row["turn"] % 180 == 90:
            w, d = d, w
        if (r.d - row["y"] - d / 2 if side == "n" else r.w - row["x"] - w / 2) < 0.7:
            cuts.append((row["x"] - w / 2 - 0.15, row["x"] + w / 2 + 0.15) if side == "n" else (row["y"] - d / 2 - 0.15, row["y"] + d / 2 + 0.15))
    return left(cuts)


# Rooms where the shops lane puts real goods on every free board.
SHOPS = {"general", "eva-shop", "engines", "power-s", "mounts", "paint", "hall", "food", "canteen", "guns", "armour", "gunsmith", "store"}


def stocked(scene):
    """The room with files on every office shelf that has nothing yet, and in shops with only the lowest shelf boards filled: the upper ones, and all of a gondola, are for real goods."""

    def make():
        r = scene()
        used = {id(q["on"]) for q in r.rows if "on" in q}
        for i, q in enumerate([q for q in r.rows if q["piece"] == "shelf.office" and id(q) not in used]):
            r.fill(q, "boxes", "books", ("books", "boxes")[i % 2])
        if r.id in SHOPS:
            for q in r.rows:
                if q["piece"].startswith("fill.") and "on" in q and not q.get("keep") and (q["on"]["piece"] == "shelf.gondola" or q["on"]["piece"] in ("shelf", "shelf.wide") and q["socket"] != "board.1"):
                    q["plan"] = True
        return r

    return make


HIGH = {p["id"]: p["size"][2] for p in FACTS}


def clear_glass(r):
    """Outer walls of glass are there for the view: high pieces in front of them give way to green."""
    plan = ROOMS[r.id]
    x0, y0, x1, y1 = plan["rect"]
    gone, green = [], []
    for o in plan.get("outer", ()):
        side = o["side"]
        lo, hi = o.get("from", x0 if side in "ns" else y0) - 0.5, o.get("to", x1 if side in "ns" else y1) + 0.5
        for q in r.rows:
            if "on" in q or q["z"] > 2 or HIGH[q["piece"]] < 1.3:
                continue
            w, d = SIZE[q["piece"]]
            if q["turn"] % 180 == 90:
                w, d = d, w
            x, y = q["x"] + x0, q["y"] + y0
            near = {"n": y1 - y - d / 2, "s": y - d / 2 - y0, "e": x1 - x - w / 2, "w": x - w / 2 - x0}[side]
            if near < 0.6 and lo < (x if side in "ns" else y) < hi:
                gone.append(q)
                if max(w, d) >= 1.9:
                    inset = BACK + 0.5
                    green.append({"n": (q["x"], r.d - inset, 0), "s": (q["x"], inset, 0), "e": (r.w - inset, q["y"], 90), "w": (inset, q["y"], 90)}[side])
    ids = {id(q) for q in gone}
    r.rows = [q for q in r.rows if id(q) not in ids and not ("on" in q and id(q["on"]) in ids)]
    r.stock = [s for s in r.stock if id(s[0]) not in ids]
    for i, (x, y, turn) in enumerate(green[::2]):
        r.hedge(x, y, turn, (("plant.fern", "plant.big", "plant.fern"), ("plant.flowers", "plant.sword", "plant.flowers"))[i % 2])


def off_the_ways(r, side, at, half, a, b):
    """The place nearest to `at`, between a and b, that is not over the way to a ship, or None."""
    x0, y0 = ROOMS[r.id]["rect"][:2]
    clear = 1.5 + 0.6 + half  # half of BERTH_HATCH_M in station-structure.ts, and its lamps
    for way in PLAN["berths"]:
        if way["room"] == r.id and way["normal"] == ([0, 1] if side == "n" else [1, 0]):
            along = way["at"][0] - x0 if side == "n" else way["at"][1] - y0
            if abs(at - along) < clear:
                spots = [q for q in (along - clear, along + clear) if a + half <= q <= b - half]
                if not spots:
                    return None
                at = min(spots, key=lambda q: abs(q - at))
    return at


def hung(scene):
    """The room with fittings on wall that is still bare. They hang high enough to leave the floor free."""

    def make():
        r = scene()
        plan = ROOMS[r.id]
        if plan["kind"] != "room" or plan["deck"] == 1:
            return r
        clear_glass(r)
        n = 0
        for side in "ne":
            for a, b in free_wall(r, side):
                k = int((b - a + 3.5) // 6) or (1 if b - a > 2.3 else 0)
                for i in range(k):
                    at = a + (b - a) * (i + 0.5) / k
                    kinds = ("shelf.wall.2", "slats.2", "screen.wall.1") if r.id in HOMELY else ("screen.wall.1", "chart.orbit" if (b - a) / k > 5 else "screen.wall.1")
                    piece = kinds[n % len(kinds)]
                    spot = off_the_ways(r, side, at, SIZE[piece][0] / 2, a, b)
                    if spot is None:
                        piece = "screen.wall.1"
                        spot = off_the_ways(r, side, at, SIZE[piece][0] / 2, a, b)
                    n += 1
                    if spot is None:
                        continue
                    at = spot
                    w, d = SIZE[piece]
                    if side == "n":
                        r.north(piece, at, d)
                    else:
                        r.east(piece, at, d)
        return r

    return make


def _more():
    if STATION == "nelcynda":  # nobody hangs a clean screen on these walls
        import rooms_den

        SCENES.clear()
        SCENES.update({name: stocked(scene) for name, scene in rooms_den.SCENES.items()})
        return
    if STATION == "home-pad":  # a yard at home: nothing hangs there that its owner did not hang
        import rooms_home

        SCENES.clear()
        SCENES.update({name: stocked(scene) for name, scene in rooms_home.SCENES.items()})
        return
    if STATION != "keystone":
        import rooms_outpost

        SCENES.clear()
        SCENES.update({name: stocked(hung(scene)) for name, scene in rooms_outpost.SCENES.items()})
        return
    import rooms_hangar
    import rooms_more

    SCENES.update(rooms_more.SCENES)
    SCENES.update(rooms_hangar.SCENES)
    SCENES.update({name: stocked(hung(scene)) for name, scene in SCENES.items()})


if __name__ != "__main__":
    _more()
