"""Show rooms for the kit, one per group: every piece in use, seen by the game's own camera."""

import json
from math import cos, pi, sin
from pathlib import Path

import corner
from corner import ROWS, put
from openings import LEAVES, STYLES


def side(names, x, y, turn, **k):
    """Lay pieces side by side. turn 0: north wall, from the west; 3: east wall, from the south;
    1: west wall, from the south; 2: south wall, from the west."""
    for name in names:
        n = length(name)
        if turn == 0:
            put(name, x, y, turn=0, **k)
            x += n
        elif turn == 1:
            put(name, x, y, turn=1, **k)
            y += n
        elif turn == 2:
            put(name, x + n, y, turn=2, **k)
            x += n
        else:
            put(name, x, y + n, turn=3, **k)
            y += n


def length(name):
    part = name.split(".")[-1]
    return int(part) if part.isdigit() else 0


def door(kind, w, x, y, turn, open_=0.0, both=True, paint="faction"):
    """A portal with its leaves. x, y is its left end seen from the room at -Y (turn 0)."""
    dx, dy = ((1, 0), (0, 1), (-1, 0), (0, -1))[turn]
    put(f"face.portal.{kind}.{w}", x, y, turn=turn, paint=paint)
    if both:
        put(f"face.portal.{kind}.{w}", x + dx * w, y + dy * w, turn=(turn + 2) % 4, paint=paint)
    for leaf in LEAVES.get(f"portal.{kind}.{w}", ()):
        a, b = leaf["at"]
        a += leaf["travel"] * open_ * (1 if leaf["turn"] == 0 else -1)
        put(leaf["piece"], x + dx * a - dy * b, y + dy * a + dx * b, turn=(turn + leaf["turn"]) % 4, paint=paint)


def floor(kind, x0, y0, x1, y1, skip=()):
    """Cover a rectangle with 4, 2 and 1 m plates; `skip` lists cells that other pieces take."""
    free = {(x, y) for x in range(x0, x1) for y in range(y0, y1)} - set(skip)
    for n in (4, 2, 1):
        for x in range(x0, x1 - n + 1, n):
            for y in range(y0, y1 - n + 1, n):
                cells = {(x + i, y + j) for i in range(n) for j in range(n)}
                if cells <= free:
                    put(f"floor.{kind}.{n}", x, y)
                    free -= cells


def structure():
    # A public hall, 20 x 10 m.
    side(["face.wall.4"], 0, 10, 0)
    door("cargo", 4, 4, 10, 0, 0.55)
    side(["face.wall.service.2", "face.rib.1"], 8, 10, 0)
    door("sliding", 3, 11, 10, 0, 0.35)
    side(["face.rib.1", "bay.screen.2"], 14, 10, 0)
    door("staff", 2, 17, 10, 0)
    side(["face.wall.1"], 19, 10, 0)
    side(["face.window.3", "face.wall.1", "face.glass.3", "face.wall.1", "bay.vent.2"], 20, 0, 3)
    side(["face.low.4", "face.low.vent.2", "face.low.2", "face.low.lamp.2"], 0, 0, 1)
    side(["face.low.2", "face.low.lamp.2", "face.low.2", "face.low.case.2"], 0, 0, 2)
    put("face.jamb.low.r", 8, 0, turn=2)
    put("face.jamb.low.l", 12, 0, turn=2)
    for i in range(4):
        put("desk.front.1", 8 + i, 0)
    side(["rail.4", "rail.4"], 12, 0, 0)
    side(["edge.deck.4"] * 5, 0, 0, 0)
    for x in (12, 20):
        put("rail.post", x, 0)
    put("post.corner", 20, 10)
    put("post.corner", 0, 10, turn=1)
    put("post.corner.low", 0, 0, turn=2)
    for x, y in ((3.4, 10), (14.2, 10)):
        put("lamp.wall", x - 1.9, y, 3.86)
    grate = [(x, 8) for x in range(0, 12)] + [(x, 3) for x in range(12, 20)]
    floor("deck", 0, 0, 20, 10, grate)
    side(["floor.grate.run.4", "floor.grate.run.4", "floor.grate.run.4"], 0, 8, 0)
    side(["floor.glass.run.4", "floor.glass.run.4"], 12, 3, 0)


def works():
    # A plant room, 20 x 10 m: every wall bay, plinths over the service deck.
    side(["bay.power.2", "bay.battery.2", "bay.pipes.2", "bay.riser.2", "bay.fire.2", "face.wall.2"], 0, 10, 0)
    door("blast", 4, 12, 10, 0, 0.4)
    side(["face.case.4"], 16, 10, 0)
    side(["face.wall.1"], 20, 0, 3)
    door("airlock", 2, 20, 3, 3, 0.0)
    side(["face.wall.1", "face.window.2", "face.wall.4"], 20, 3, 3)
    side(["face.low.4", "face.low.lamp.2", "face.low.4"], 0, 0, 1)
    side(["face.low.2", "face.low.mark.2", "face.low.2", "face.low.lamp.2"], 0, 0, 2)
    put("post.end.low", 8, 0)
    side(["edge.deck.4"] * 2, 0, 0, 0)
    put("post.corner", 20, 10)
    put("post.corner", 0, 10, turn=1)
    put("post.corner.low", 0, 0, turn=2)
    # South-east part of the floor is taken off to show the service deck.
    open_ = [(x, y) for x in range(8, 20) for y in range(0, 4)]
    taken = [(x, 6) for x in range(0, 20)] + [(1, 2), (2, 2)] + [(x, y) for x in range(3, 7) for y in range(1, 5)]
    floor("works", 0, 0, 12, 10, open_ + taken)
    floor("hangar", 12, 4, 20, 10, [(x, 6) for x in range(12, 20)])
    side(["floor.grate.run.4"] * 5, 0, 6, 0)
    put("floor.hatch.1", 1, 2)
    put("floor.hatch.open.1", 2, 2)
    floor("works", 3, 1, 7, 5)
    put("plinth.lg", 3, 1)
    put("plinth.md", 9, 7.6)
    put("plinth.sm", 13, 8)
    put("battery.rack.2", 16, 8.7)
    side(["service.run.4"], 8, 1, 0)
    put("service.tee", 12, 1)
    side(["service.run.2", "service.run.1"], 13, 1, 0)
    put("service.turn", 16, 1)
    put("service.run.1", 17, 2, turn=1)
    put("service.up", 12, 3, turn=0)
    put("riser.shaft.1", 18, 1, -0.6)
    side(["tray.wall.2"] * 4, 0, 10, 0)
    put("breaker.box", 20, 9.6, turn=3)


def stair(w, run, x, y, rise=5.0):
    """A stair that climbs north from y, in 28 steps like the ways lane's treads."""
    n = 28
    tread, riser = run / n, rise / n
    fit = (1, tread / 0.36, riser * 28 / 5)
    for i in range(1, n):
        put(f"stair.step.{'lit.' if i % 3 == 0 else ''}{w}", x, y + i * tread, i * riser, scale=fit)
    for i in range(n):
        for sx in (x + 0.075, x + w - 0.075):
            put("stair.side" if sx > x + 1 else "stair.side.low", sx, y + i * tread, i * riser, scale=fit)
            if i % 4 == 2 and sx > x + 1:
                put("stair.side.post", sx, y + i * tread, i * riser)
    for sx in (x + 0.075, x + w - 0.075):
        put("stair.newel", sx, y)


def lift(kind, w, x, y, door):
    """One storey of a shaft of w x w metres with its door on the south side, and the cabin."""
    for px, py in ((x, y), (x + w, y), (x, y + w), (x + w, y + w)):
        put("lift.post.low" if py == y or px == x else "lift.post", px, py)
    half = door / 2
    gap = w / 2 - half
    size = lambda n: 4 if n >= 3 else 2 if n >= 1.5 else 1
    pane = lambda n, px, py, turn, low="": put(f"lift.pane.{low}{size(n)}", px, py, turn=turn, scale=(n / size(n), 1, 1))
    pane(gap, x, y, 0, "low.")
    pane(gap, x + w - gap, y, 0, "low.")
    pane(w, x, y + w, 0)
    pane(w, x, y, 1, "low.")
    pane(w, x + w, y, 1)
    made = 5.0 if kind == "goods" else 2.4
    put(f"lift.door.{kind}", x + w / 2, y, scale=(door / made, 1, 1))
    for turn in (0, 2):
        put(f"leaf.lift.{kind}", x + w / 2 + (half * 0.6 if turn == 0 else -half * 0.6), y, turn=turn, scale=(door / made, 1, 1))
    cab = w - 0.32
    n = 6 if w > 5 else 4 if w > 3 else 2
    put(f"cab.floor.{n}", x + w / 2, y + w / 2, 0.03, scale=(cab / n, cab / n, 1))
    m = 4 if cab > 3 else 2
    put(f"cab.side.{m}", x + 0.16, y + w - 0.16, 0.03, scale=(cab / m, 1, 1))
    put(f"cab.side.{m}", x + w - 0.16, y + 0.16, 0.03, turn=1, scale=(cab / m, 1, 1))
    put(f"cab.side.low.{m}", x + 0.16, y + 0.16, 0.03, turn=1, scale=(cab / m, 1, 1))
    put("button.post", x + w / 2 + half + 0.45, y - 0.3)


def ways():
    floor("deck", 0, 0, 20, 13, [(x, y) for x in range(5, 9) for y in range(6, 10)] + [(x, y) for x in range(10, 16) for y in range(6, 12)])
    side(["edge.deck.4"] * 5, 0, 0, 0)
    stair(4, 12, 0, 1)
    lift("glass", 4, 5, 6, 2.4)
    lift("goods", 6, 10, 6, 5.0)
    for px, py in ((17, 8), (19, 8), (17, 10), (19, 10)):
        put("hoist.post", px, py)
    put("hoist.hatch.2", 17, 8)
    put("hoist.side.2", 17, 10)
    put("hoist.side.2", 17, 8, turn=1)
    put("hoist.side.2", 19, 8, turn=1)
    put("gate.scan", 7, 3)
    put("gate.scan", 9.4, 3)
    side(["airlock.side.2", "airlock.side.1"], 18, 1, 1)
    side(["airlock.side.low.2", "airlock.side.low.1"], 15, 1, 1)
    door("airlock", 3, 15, 4, 0, 0.5)
    put("face.jamb.low.l", 15, 1)
    put("face.jamb.low.r", 18, 1)
    side(["rail.4"], 0, 13, 0)


# ---- outside ------------------------------------------------------------------------------------------
def rng(seed):
    """mulberry32: the same numbers as `kitRandom` in runs.ts."""
    state = [seed & 0xFFFFFFFF]
    imul = lambda a, b: (a * b) & 0xFFFFFFFF

    def next_():
        state[0] = (state[0] + 0x6D2B79F5) & 0xFFFFFFFF
        t = state[0]
        t = imul(t ^ (t >> 15), t | 1)
        t ^= (t + imul(t ^ (t >> 7), t | 61)) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296

    return next_


CALM = [("plate", 4), ("plate", 3), ("split", 4), ("raised", 4), ("notch", 3), ("split", 2), ("plate", 2), ("raised", 3), ("tiles", 2), ("notch", 4)]
BUSY = [("vent", 2), ("pipes", 2), ("hatch", 2), ("radiator", 2), ("box", 2), ("patch", 2), ("dark", 1), ("vent", 1), ("box", 1), ("ladder", 1),
        ("window", 1), ("window", 2), ("pipes", 4), ("radiator", 4), ("dark", 2)]
GLASS = [("glass", 4), ("strip", 4), ("glass", 3), ("lean", 4), ("strip", 3), ("window", 2), ("glass", 2)]


FAR = [("number", 8), ("alcove", 6)]
COVERED = ("window", "glass", "strip", "lean", "control", "emitter", "number", "alcove", "ladder", "rib")


def hull_run(length_, seed, glass=False, number=True):
    """The same choice as `hullRun` in runs.ts."""
    random = rng(seed)
    left, out = length_, []
    # Every 20 to 30 m something for the eye from afar.
    due = None if length_ < 14 else 3 + int(random() * 8)
    far = 0 if number else 1

    def pick(options):
        free = [o for o in options if o[1] <= left and o not in out[-3:]]
        return free[int(random() * len(free))] if free else ("plate", min(left, 4))

    busy = False
    while left > 0:
        if due is not None and length_ - left >= due and left > FAR[far][1]:
            due = length_ - left + 20 + int(random() * 10)
            out += [FAR[far], ("rib", 1)]
            left -= FAR[far][1] + 1
            far = 1
        for _ in range(2 + int(random() * 2)):
            if left > 0:
                out.append(pick(BUSY if busy else GLASS if glass else CALM))
                left -= out[-1][1]
        if left >= 3:
            out.append(("rib", 1))
            left -= 1
        busy = not busy
    return [f"hull.{k}.{n}" for k, n in out]


def hull_stripe(names):
    """The same choice as `hullStripe` in runs.ts: (piece, metres from the start)."""
    out, at = [], 0
    for name in names:
        n = length(name)
        if name.split(".")[1] not in COVERED:
            left, x = n, at
            for size in (4, 2, 1):
                while left >= size:
                    out.append((f"hull.stripe.{size}", x))
                    x, left = x + size, left - size
        at += n
    return out


DECALS = {
    "hull.plate.4": ["decal.slashes", "decal.hazard.4", "decal.text.load", "decal.arrow", "decal.stain", "decal.scuff"],
    "hull.plate.3": ["decal.text.step", "decal.stain", "decal.scuff"],
    "hull.split.4": ["decal.text.power", "decal.scuff", "decal.stain"],
}


def hull_decals(names, seed):
    """The same choice as `hullDecals` in runs.ts: (piece, metres from the start)."""
    random, out, at = rng(seed + 90001), [], 0
    for name in names:
        options = [d for d in DECALS.get(name, ()) if not out or d != out[-1][0]]
        if options and random() <= 0.55:
            out.append((options[int(random() * len(options))], at + 0.35))
        at += length(name)
    return out


def word(text, x, y, z, turn=0, size=1.0, paint="faction", flat=False):
    """Compose a code or a name from the big letters."""
    widths = {"1": 0.95, "I": 0.62, "M": 2.05, "W": 2.45, "-": 0.95}
    for c in text:
        if c != " ":
            put(f"decal.char.{'dash' if c == '-' else c.lower()}", x, y, z, turn=turn, paint=paint, scale=(size, 1, size), **(dict(tilt=1.5707963) if flat else {}))
        x += (widths.get(c, 1.42) + 0.22) * size if c != " " else 0.8 * size


def section(text, x, y, z, turn=0):
    """A section number on `hull.number.8`, as `sectionNumber` in kit-pieces.ts sets it."""
    size = 1.35
    word(text, x + 5.0 + (0.22 - sum(0.95 if c == "1" else 1.42 for c in text) - 0.22 * len(text)) * size / 2, y, z + 0.45 - 0.86 * size, turn=turn, size=size)


def hull():
    # A two-deck outer wall 64 m long with a glass lounge, a control room and a mount, its corner, and the roof behind the lip.
    lower = ["hull.plate.4", "hull.plate.4", "hull.rib.1"] + hull_run(55, 7)
    middle = ["hull.lean.4"] * 3 + ["hull.rib.1"]
    upper = ["hull.split.4", "hull.notch.4", "hull.rib.1", "hull.emitter.3", "hull.rib.1"] + middle + hull_run(12, 21) + ["hull.control.4"] * 2 + hull_run(18, 33, number=False)
    for z, names, seed, skip in ((0, lower, 7, 9), (5, upper, 21, 9)):
        at = 0
        for name in names:
            put(name, at, 0, z)
            if name == "hull.number.8":
                section("F1", at, 0, z)
            at += length(name)
        for name, x in hull_stripe(names) if not z else ():
            if x > skip:
                put(name, x, 0, z)
        assert at == 64, at
        for name, x in hull_decals(names, seed):
            if x > skip:
                put(name, x, 0, z)
    for z, names in ((0, ["hull.glass.4", "hull.glass.4", "hull.rib.1", "hull.glass.4", "hull.glass.3"]), (5, hull_run(16, 12))):
        side(names, 64, 0, 1, z=z)
        put("hull.corner", 64, 0, z, turn=1)
        put("hull.corner", 0, 0, z)
    for x in range(0, 64, 4):
        put("hull.keel.4", x, 0)
    word("S1", 0.7, 0, 0.2)
    put("decal.slashes", 4.35, 0, 0)
    put("decal.text.dock", 5.0, 0, 5.2)
    roof(0, 0, 64, 16, 9.5, 5, lips="se")


ROOF_PLANT = ["roof.machine.4x4", "roof.radiator.4x4", "vents", "roof.tanks.4x4", "pipes", "roof.radiator.4x4"]


def roof_tiles(w, d, seed, bay=False, clear=()):
    """The same choice as `roofTiles` in runs.ts: rows of (id, x, y, z, stretch)."""
    random, out = rng(seed), []
    put_ = lambda name, x, y, z=0: out.append((name, x, y, z, (1, 1, 1)))
    edge = 1 if min(w, d) >= 6 else 0
    columns, rows = int((w - 2 * edge) // 4), int((d - 2 * edge) // 4)
    if not columns or not rows:
        return [("roof.deck.4", 0, 0, 0, (w / 4, d / 4, 1))]
    x0, y0 = (w - columns * 4) / 2, (d - rows * 4) / 2
    if bay:
        fx, fy = (w - 2 * edge) / columns / 4, (d - 2 * edge) / rows / 4
        return [("roof.bay.4x4", edge + i * 4 * fx, edge + j * 4 * fy, 0, (fx, fy, 1)) for i in range(columns) for j in range(rows)]
    used = set()

    def take(i, j, n, m):
        cells = {(i + a, j + b) for a in range(n) for b in range(m)}
        if i + n > columns or j + m > rows or cells & used:
            return False
        used.update(cells)
        return True

    for j in range(rows):
        for i in range(columns):
            x, y = x0 + i * 4, y0 + j * 4
            if any(a < x + 4 and c > x and b < y + 4 and e > y for a, b, c, e in clear):
                take(i, j, 1, 1)
                put_("roof.bay.4x4", x, y)
    cells = columns * rows
    first = int(random() * 4)
    for k in range(0 if cells < 6 else 1 if cells < 48 else 2):
        lights = random() < 0.35
        cw = min(columns, 2 + int(random() * 2))
        ch = 1 if lights else min(max(1, rows - 1), 1 + int(random() * 2))
        corner = (first + 2 * k) % 4
        ci, cj = (columns - cw if corner in (1, 2) else 0), (rows - ch if corner > 1 else 0)
        start = int(random() * len(ROOF_PLANT))
        if not take(ci, cj, cw, ch):
            continue
        for n in range(cw * ch):
            x, y = x0 + (ci + n % cw) * 4, y0 + (cj + n // cw) * 4
            kind = "roof.skylight.4x4" if lights else ROOF_PLANT[(start + n) % len(ROOF_PLANT)]
            if kind == "vents":
                put_("roof.deck.4", x, y)
                for a, b, name in ((0, 0, "roof.vent.2"), (2, 0, "roof.vent.2"), (0, 2, "roof.vent.2"), (2, 2, "roof.hatch.2")):
                    put_(name, x + a, y + b, 0.02)
            elif kind == "pipes":
                put_("roof.deck.4", x, y)
                put_("roof.trench.4", x, y + 1.0)
                put_("roof.pipe.4", x, y + 2.2)
            else:
                put_(kind, x, y)
    # The rest stays calm: the largest plates first, small ones only where nothing else fits.
    for name, n, m in (("roof.armour.8x8", 2, 2), ("roof.armour.8x4", 2, 1), ("roof.armour.4x8", 1, 2)):
        for j in range(rows):
            for i in range(columns):
                if (i, j) not in used and take(i, j, n, m):
                    put_(name, x0 + i * 4, y0 + j * 4)
    for j in range(rows):
        for i in range(columns):
            if take(i, j, 1, 1):
                roll = random()
                put_("roof.armour.4x4" if roll < 0.5 else "roof.sheet.4x4" if roll < 0.75 else "roof.armour.split.4x4" if roll < 0.9 else "roof.repair.4x4", x0 + i * 4, y0 + j * 4)
    return out


def roof(x, y, w, d, z, seed, bay=False, lips="snwe", clear=()):
    put("roof.deck.4", x, y, z - 0.02, scale=(w / 4, d / 4, 1))
    for name, a, b, c, fit in roof_tiles(w, d, seed, bay, clear):
        put(name, x + a, y + b, z + c, scale=fit)
    if bay:
        for i in range(0, w - 2, 4):
            n = min(4, w - 2 - i)
            put(f"roof.bay.rail.{n}", x + 1 + i, y, z)
            put(f"roof.bay.rail.{n}", x + 1 + i + n, y + d, z, turn=2)
    for i in range(0, w, 4):
        if "s" in lips:
            put("hull.lip.4", x + i, y, z)
        if "n" in lips:
            put("hull.lip.4", x + i + 4, y + d, z, turn=2)
    for i in range(0, d, 4):
        if "e" in lips:
            put("hull.lip.4", x + w, y + i, z, turn=1)
        if "w" in lips:
            put("hull.lip.4", x, y + i + 4, z, turn=3)
    for cx, cy, turn in ((x, y, 0), (x + w, y, 1), (x + w, y + d, 2), (x, y + d, 3)):
        put("hull.lip.corner", cx, cy, z, turn=turn)


def face(x, y, n, z, seed, turn=0, glass=False):
    dx, dy = ((1, 0), (0, 1))[turn]
    names = hull_run(n, seed, glass, False)
    for name, at in hull_decals(names, seed):
        put(name, x + dx * at, y + dy * at, z, turn=turn)
    for name in names:
        put(name, x, y, z, turn=turn)
        x, y = x + dx * length(name), y + dy * length(name)


def roofs():
    # Three roofs at two heights: a district, a hangar and the great dome.
    roof(0, 0, 44, 32, 0, 12)
    face(0, 0, 44, -5 + 0.5, 21)
    face(44, 0, 32, -5 + 0.5, 22, 1)
    put("hull.corner", 44, 0, -4.5, turn=1)
    put("hull.corner", 0, 0, -4.5)
    roof(48, 0, 24, 32, 0, 3, True)
    face(48, 0, 24, -4.5, 23)
    face(72, 0, 32, -4.5, 24, 1)
    put("hull.corner", 72, 0, -4.5, turn=1)
    put("hull.corner", 48, 0, -4.5)
    word("H1", 53.5, 12, 0.24, paint="faction", size=3.2, flat=True)
    roof(0, 36, 36, 36, 5, 8)
    face(0, 36, 36, 0.5, 31, glass=True)
    for turn, sx, sy in ((0, 1, 1), (1, 1, 1), (2, 1, 1), (3, 1, 1)):
        put("roof.dome.quarter", 18, 54, 5.0, turn=turn, scale=(sx, sy, 1))
    for i, size in enumerate(("md", "lg", "xl")):
        put(f"roof.mount.turret.{size}", 40 + i * 6, 40, 0)
        put(f"roof.mount.fixed.{size}", 40 + i * 6, 46, 0)
    put("roof.turret.tower", 60, 40, 0)
    put("roof.mount.turret.xl", 61, 41, 2.75)
    for i in range(3):
        for j in range(2):
            put("roof.glass.4x4", 42 + i * 4, 52 + j * 4, 0)


def collar(x, y, reach, open_=1.0):
    """A collar berth: porch of 4 m, a collar of `reach` metres, clamps beside it."""
    for i in range(4):
        put("dock.porch.floor.1", x - 2 + i, y)
        put("dock.porch.lid.1", x - 2 + i, y)
    put("dock.porch.side", x - 2, y)
    put("dock.porch.side", x + 2, y)
    put("dock.porch.mouth", x, y - 3)
    n = reach - 3
    for i in range(n):
        put("dock.tube.1", x, y - 3 - i)
        if i % 2 == 0:
            put("dock.tube.ring", x, y - 3.5 - i)
        if i < n / 2:
            put("dock.tube.lid.1", x, y - 3 - i)
    put("dock.tube.head", x, y - reach + 0.4)
    for m in (-1, 1):
        for i in range(reach - 1):
            put("dock.clamp.arm.1", x + m * 3, y - i)
        put("dock.clamp.hand", x + m * 3, y - reach + 1)


def sockets(name, x, y, z, turn=0.0):
    """The sockets of a piece that stands at x, y, z, turned by `turn` radians: {name: [(x, y, z, turn, tilt)]}."""
    row = next(p for p in json.loads((Path(__file__).parent / "pieces.json").read_text())["pieces"] if p["id"] == name)
    out = {}
    for s in row.get("sockets", ()):
        a, b, c = s["at"]
        out.setdefault(s["name"], []).append((x + a * cos(turn) - b * sin(turn), y + a * sin(turn) + b * cos(turn), z + c, turn + s.get("turn", 0.0), s.get("tilt", 0.0)))
    return out


def cargo_bay(x, y, width, depth=12, working=()):
    """The same bay as `cargoBay` in cargo-bay.ts. `working` lists the emitters that pull: {index: (length, load)}."""
    work, heads = dict(working), []
    quarter = lambda turn: turn / (pi / 2)
    for side, at in (("l", x - 3), ("r", x + width + 3)):
        name = f"dock.cargo.jamb.{side}"
        put(name, at, y)
        on = sockets(name, at, y, 0)
        heads += on["emitter"]
        ax, ay, az, *_ = on["arm"][0]
        put(f"dock.tractor.arm.{side}", ax, ay, az)
        heads += sockets(f"dock.tractor.arm.{side}", ax, ay, az)["emitter"]
        sx, sy, sz, *_ = on["strobe"][0]
        put("dock.strobe" if work else "dock.strobe.off", sx, sy, sz, scale=1.6)
    for i in range(width // 4):
        put("dock.cargo.beam.4", x + i * 4, y)
        put("dock.cargo.sill.4", x + i * 4, y)
        put("dock.cargo.field.4", x + i * 4, y)
        if i % 2 == 1 or width < 8:
            hx, hy, hz, *_ = sockets("dock.cargo.beam.4", x + i * 4, y, 0)["yoke"][0]
            put("dock.tractor.yoke", hx, hy, hz)
            heads += sockets("dock.tractor.yoke", hx, hy, hz)["emitter"]
    for i, (hx, hy, hz, turn, tilt) in enumerate(heads):
        reach, wide, lean, yaw = work.get(i, (0, 0, tilt, 0))
        put("dock.tractor.head" if i in work else "dock.tractor.head.off", hx, hy, hz, turn=quarter(turn + yaw), tilt=lean)
        if i in work:
            put("dock.tractor.beam", hx, hy, hz, turn=quarter(turn + yaw), tilt=lean, scale=(wide, reach, wide), local=(0, -1.3, 0))
    for i in range((width - 4) // 4):
        for j in range((depth - 6) // 4):
            put("dock.cargo.pad.4", x + 4 + i * 4, y + 4 + j * 4)
    put("dock.cargo.booth", x + 0.4, y + 1.0, turn=0)
    put("dock.strobe" if work else "dock.strobe.off", x + 0.4 + 3.72, y + 1.0 + 2.9, 2.8)
    return heads


def docks(working=True):
    # One deck of dock front: a collar berth and a liner gate without approach lights, and a large cargo bay with them.
    x = 0
    for name in ("hull.plate.4", "hull.rib.1", "hull.vent.2", "hull.rib.1"):
        put(name, x, 0)
        x += length(name)
    collar(12, 0, 9)
    for i in range(2):
        put("hull.plate.2", 8 + i * 6, 0)
    put("hull.plate.4", 10, 0)
    for name in ("hull.rib.1", "hull.box.2", "hull.rib.1"):
        put(name, x + 8, 0)
        x += length(name)
    put("dock.gate.8", 20, 0)
    for name, at in (("hull.rib.1", 28), ("hull.vent.2", 29), ("hull.split.2", 31), ("hull.rib.1", 33)):
        put(name, at, 0)
    cargo_bay(37, 0, 24, 14, {1: (10.4, 3.0, -0.47, 0.60), 5: (6.4, 2.8, -0.22, 0.21)}.items() if working else ())
    for name, at in (("hull.rib.1", 64), ("hull.split.4", 65), ("hull.pipes.2", 69), ("hull.rib.1", 71)):
        put(name, at, 0)
    pads = [(37 + 4 + a, 4 + b) for a in range(20) for b in range(8)]
    floor("hangar", 34, 1, 64, 14, pads)
    side(["face.wall.4", "bay.riser.2", "face.wall.4", "bay.pipes.2", "face.wall.4", "face.wall.4", "bay.power.2", "face.wall.4", "face.wall.4"], 34, 14, 0, paint="works")
    side(["face.wall.4", "bay.pipes.2", "face.wall.4", "face.wall.2"], 64, 1, 3, paint="works")
    for cx, cy, kind, paint in ((42.4, 5.6, "crate.m", "cargo:amber"), (43.5, 5.6, "crate.m", "cargo:amber"), (42.4, 6.8, "crate.m", "cargo:white"), (43.5, 6.8, "crate.m", "cargo:blue"),
                                (46.6, 5.4, "crate.m", "cargo:red"), (47.7, 5.4, "crate.m", "cargo:red"), (54.4, 9.2, "crate.m", "cargo:white"), (55.5, 9.2, "crate.m", "cargo:white")):
        put(kind, cx, cy, 0.02, paint=paint, scale=1.05)
        if cy < 6:
            put(kind, cx, cy, 0.9, paint=paint, scale=1.05)
    for i in list(range(8)) + [16, 17]:
        put("hull.lip.4", i * 4, 0, 4.5)
    for i in range(18):
        put("hull.keel.4", i * 4, 0)
    roof(0, 0, 32, 16, 4.5, 77, lips="")
    put("sign.frame.12", 14, 1.4, 4.9)
    put("aerial.dish.6", 4, 11, 4.9)
    # Bars down the middle of the lane, buoys and posts at its sides: only in front of the cargo bay.
    for i in range(4):
        put("dock.approach.bar", 49, -13 - i * 5.5, 0)
    for x in (39, 59):
        put("dock.buoy", x, -13)
        put("dock.buoy", x, -21)
    if working:
        # Two crates on their way in.
        for cx, cy, cz, turn, paint in ((46.2, -9.4, 1.5, 0.3, "cargo:amber"), (52.6, -8.2, 2.0, 0.7, "cargo:white")):
            put("crate.m", cx, cy, cz, turn=turn, paint=paint, scale=1.8)


def gate():
    # A lane gate as the game sets it up: the lane is 30 m between the towers, the board stands beside the north one.
    put("dock.lane.tower", -15, 0)
    put("dock.lane.tower", 15, 0, turn=2)
    for x in range(-12, 12, 2):
        put("dock.lane.girder.2", x, 0)
    put("dock.lane.girder.2", 18, 0, scale=(1.5, 1, 1))
    put("dock.lane.board", 24, 0, turn=1)
    for x in (-11, 11):
        for i in range(4):
            put("dock.lane.lamp", x, -6 - 9 * i, -3.2)


def docks_idle():
    docks(False)


def docks_inside():
    # What somebody in the bay sees: everything overhead is hidden with the roofs.
    docks()
    beams = [r for r in ROWS if r[0] == "dock.tractor.beam"]
    ROWS[:] = [r for r in ROWS if not r[0].startswith(("dock.cargo.beam", "dock.tractor.")) or (r[0].startswith("dock.tractor.head") and r[3] < 3)]
    ROWS.extend(beams[1:])


SCENES = dict(gate=gate, gatenear=gate, hullfar=hull, docks=docks, dockside=docks, cargo=docks, cargoidle=docks_idle, cargoinside=docks_inside, structure=structure, works=works, ways=ways, hull=hull, hullnear=hull, roofs=roofs, roofnear=roofs)


def build(scene):
    if scene not in SCENES:
        return corner.build(scene)
    ROWS.clear()
    SCENES[scene]()
    if scene != "works":
        return list(ROWS)
    # Works rooms keep amber lamps.
    return [(*row[:5], "works" if row[5] == "faction" else row[5], *row[6:]) for row in ROWS]


assert STYLES
