"""What nobody would build: things that go through each other, hang on nothing, cross a door or hide a sign.

dress.py asks this for every room. It works with the real parts of the pieces (solids.json) and with the frames of the
station's doors, not with the boxes on the floor that stop a body. All of it in metres of the room, Z up."""

import json
import os
from math import cos, hypot, radians, sin
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOLIDS = json.loads(Path(os.environ.get("FURNISH_SOLIDS", HERE / "solids.json")).read_text())
WALL_H, FACE = 4.0, 0.17
TOUCH = 0.035  # so deep may two parts share a place: they touch, or one is let into the other
SOFT = 0.12  # sacks, cloth and scrap give way
FLAT = 0.07  # what is no higher lies on the floor under the rest
BEFORE = 1.3  # nobody has anything in the way so far before a door
# Frames of station_kit/openings.py: how far they stand into the room, and the height of the way through.
FRAME = {"sliding": (0.30, 3.05), "glass": (0.26, 3.05), "staff": (0.22, 2.75), "cargo": (0.42, 3.35), "blast": (0.48, 3.05), "airlock": (0.44, 2.85), "arch": (0.38, 3.25), "counter": (0.30, 3.02)}
LAP, SILL = 0.24, 0.96
# What is there to be read or looked at.
SIGNS = "den.old.", "den.sign.", "den.board.", "den.notice", "den.number.", "den.dart", "den.noise", "den.rack.", "screen.wall", "chart."
LAMPS = "den.tube", "den.cagelamp"
SOFT_ONES = "junk.", "heap.", "scatter.", "den.curtain", "den.mattress", "den.hose", "plant."
SIGHT = 0.73  # the camera on foot looks down: so much higher for every metre nearer to it
RIB_M, RIB_HALF, RIB_DEEP = 5.0, 0.22, 0.29


class Solid:
    """A box that may be turned: `m` its middle, `h` half its size, `a` its three axes."""

    __slots__ = ("m", "h", "a", "lo", "hi", "of")

    def __init__(self, m, h, a, of=""):
        self.m, self.h, self.a, self.of = m, h, a, of
        e = [sum(abs(a[k][i]) * h[k] for k in range(3)) for i in range(3)]
        self.lo, self.hi = [m[i] - e[i] for i in range(3)], [m[i] + e[i] for i in range(3)]

    def holds(self, p, grow=0.0):
        d = [p[i] - self.m[i] for i in range(3)]
        return all(abs(sum(d[i] * self.a[k][i] for i in range(3))) < self.h[k] + grow for k in range(3))


EYE = ((1, 0, 0), (0, 1, 0), (0, 0, 1))


def upright(x0, y0, z0, x1, y1, z1, of=""):
    return Solid([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [abs(x1 - x0) / 2, abs(y1 - y0) / 2, abs(z1 - z0) / 2], EYE, of)


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def depth(p, q):
    """How far two solids go into each other, 0 if they do not."""
    least = min(min(p.hi[i], q.hi[i]) - max(p.lo[i], q.lo[i]) for i in range(3))
    if least <= 0 or p.a is EYE and q.a is EYE:
        return max(0, least)
    d = [q.m[i] - p.m[i] for i in range(3)]
    axes = [*p.a, *q.a] + [cross(a, b) for a in p.a for b in q.a]
    for ax in axes:
        n = hypot(*ax)
        if n < 1e-3:
            continue
        r = sum(h * abs(sum(a[i] * ax[i] for i in range(3))) for s in (p, q) for h, a in zip(s.h, s.a))
        least = min(least, (r - abs(sum(d[i] * ax[i] for i in range(3)))) / n)
        if least <= 0:
            return 0
    return least


def solids(q):
    """The parts of a placed piece (piece, x, y, z, turn, paint)."""
    name, x, y, z, turn, _ = q
    c, s = cos(radians(turn)), sin(radians(turn))
    if min(abs(c), abs(s)) < 1e-6:
        c, s = round(c), round(s)
    t = lambda v: (v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2])
    out = []
    for row in SOLIDS.get(name, ()):
        a = (tuple(row[6:9]), tuple(row[9:12])) if len(row) > 6 else EYE[:2]
        a = (*a, cross(*a))
        m = t(row[:3])
        h = row[3:6]
        if len(row) == 6 and 0 in (c, s):
            out.append(Solid([m[0] + x, m[1] + y, m[2] + z], h if c else [h[1], h[0], h[2]], EYE, name))
        else:
            out.append(Solid([m[0] + x, m[1] + y, m[2] + z], h, tuple(t(v) for v in a), name))
    return out


class Side:
    """A wall of a room: `at(along, out, up)` is a point `out` metres before the wall line."""

    def __init__(self, name, w, d):
        self.name, self.long = name, w if name in "ns" else d
        self.at = {"n": lambda a, o, z: (a, d - o, z), "s": lambda a, o, z: (a, o, z), "w": lambda a, o, z: (o, a, z), "e": lambda a, o, z: (w - o, a, z)}[name]
        self.back = {"n": lambda s: (s.lo[0], s.hi[0], d - s.hi[1], d - s.lo[1]), "s": lambda s: (s.lo[0], s.hi[0], s.lo[1], s.hi[1]),
                     "w": lambda s: (s.lo[1], s.hi[1], s.lo[0], s.hi[0]), "e": lambda s: (s.lo[1], s.hi[1], w - s.hi[0], w - s.lo[0])}[name]

    def box(self, a0, a1, o0, o1, z0, z1, of=""):
        p, q = self.at(a0, o0, z0), self.at(a1, o1, z1)
        return upright(*(min(u, v) for u, v in zip(p, q)), *(max(u, v) for u, v in zip(p, q)), of)


def sides(room, rooms, plan, ways=()):
    """The walls of a room: what is cut out of each, and the frames of its doors."""
    r = rooms[room]
    x0, y0, x1, y1 = r["rect"]
    out = []
    for name in "nswe":
        side = Side(name, x1 - x0, y1 - y0)
        line, across, start = {"n": (y1, 1, x0), "s": (y0, 1, x0), "e": (x1, 0, y0), "w": (x0, 0, y0)}[name]
        side.doors, side.gone = [], []
        for q in plan["doors"]:
            if room in (q["a"], q["b"]) and q["deck"] == r["deck"] and (q["axis"] == "x") == (across == 1) and abs(q["at"][across] - line) < 0.01:
                a = q["at"][1 - across] - start
                side.doors.append((q["id"], q["kind"], a, q["width"]))
        for other in rooms.values():  # open to the deck below, behind a rail
            o = other["rect"]
            if other["id"] != room and (other["wing"], other["deck"]) == (r["wing"], r["deck"]) and (other["kind"] == "void") != (r["kind"] == "void"):
                if min(o[2], x1) - max(o[0], x0) < 0.01 or min(o[3], y1) - max(o[1], y0) < 0.01:
                    continue  # beside each other: there is a wall
                lo, hi = max(o[1 - across], start), min(o[3 - across], start + side.long)
                rim = 0.01 if r["kind"] == "void" else -0.01
                if hi - lo > 0.1 and o[across] < line - rim and o[across + 2] > line + rim:
                    side.gone.append((lo - start, hi - start))
        for pane in r.get("outer", ()):  # glass to the outside
            if pane["side"] == name:
                side.gone.append((pane.get("from", start) - start, pane.get("to", start + side.long) - start))
        for berth in plan["berths"]:
            if berth["room"] == room and berth["kind"] != "pad" and abs(berth["at"][across] - line) < 0.01:
                side.doors.append((f"berth {berth['id']}", "airlock", berth["at"][1 - across] - start, 3))
        for name_, kind, corner, along, length, _ in ways:  # stairs and lifts that open in the line of the wall
            if kind in ("stair", "lift") and along[across] == 0 and abs(corner[across] + (y0 if across else x0) - line) < 0.01:
                side.gone.append((corner[1 - across], corner[1 - across] + length))
        out.append(side)
    return out


def frames(side):
    """The solid frames of the doors in a wall, and the places before them that stay free."""
    solid, free = [], []
    for name, kind, a, w in side.doors:
        if kind == "window":
            continue
        d, head = FRAME[kind]
        half = w / 2
        what = f"the frame of {name}"
        solid += [side.box(a - half - LAP, a - half + 0.14, 0, d, 0, WALL_H, what), side.box(a + half - 0.14, a + half + LAP, 0, d, 0, WALL_H, what)]
        solid.append(side.box(a - half - LAP, a + half + LAP, 0, d + (0 if kind == "staff" else 0.10), head + 0.14, WALL_H + 0.06, f"the lintel of {name}"))
        # Goods and hands go over the desk of a counter.
        free.append(side.box(a - half + 0.14, a + half - 0.14, -0.1, BEFORE if kind != "counter" else 0.36, FLAT if kind != "counter" else 1.1, head + 0.1, f"the way through {name}"))
    return solid, free


def standing(side):
    """Lengths of a wall that really are wall."""
    cuts = [(a - w / 2 - LAP, a + w / 2 + LAP) for _, _, a, w in side.doors] + side.gone
    out = [(0.0, side.long)]
    for a, b in cuts:
        out = [q for lo, hi in out for q in ((lo, min(hi, a)), (max(lo, b), hi)) if q[1] - q[0] > 0.05]
    return out


def hangs(side, parts):
    """Where a piece touches a wall, a lintel or nothing: from, to, and how far it is from the wall line."""
    spans = [side.back(s) for s in parts]
    return min(s[0] for s in spans), max(s[1] for s in spans), min(s[2] for s in spans)


def ribs(room_sides, placed, parts):
    """Steel ribs hold the rock at most RIB_M apart, but never behind what hangs there: a list of (side, along)."""
    out = []
    for side in room_sides:
        taken = []
        for q, own in zip(placed, parts):
            if own and min(side.back(s)[2] for s in own) < RIB_DEEP + 0.02:
                for s in own:
                    a0, a1, o0, _ = side.back(s)
                    if o0 < RIB_DEEP + 0.02 and s.hi[2] > 0.1:
                        taken.append((a0 - RIB_HALF - 0.05, a1 + RIB_HALF + 0.05))
        for lo, hi in standing(side):
            if hi - lo < 1.0:
                continue
            free = [(lo + RIB_HALF + 0.05, hi - RIB_HALF - 0.05)]
            for a, b in taken:
                free = [q for x, y in free for q in ((x, min(y, a)), (max(x, b), y)) if q[1] - q[0] >= 0]
            n = max(1, int((hi - lo) / RIB_M + 0.99))
            for i in range(n):
                want = lo + (hi - lo) * (i + 0.5) / n
                near = min((min(max(want, x), y) for x, y in free), key=lambda v: abs(v - want), default=None)
                if near is not None and abs(near - want) < (hi - lo) / n * 0.6 and all(s is not side or abs(near - v) > 1.0 for s, v in out):
                    out.append((side, round(near, 2)))
    return out


def faults(room, rooms, plan, rows, placed, extra=(), rock=False, ways=()):
    """Everything wrong in a room. `extra`: solids of the plan. Returns the list and the places of the ribs."""
    r = rooms[room]
    walls = sides(room, rooms, plan, ways)
    parts = [solids(q) for q in placed]
    bad = []
    place = lambda q: f"{q[0]} at {q[1]:.2f},{q[2]:.2f}" + (f",{q[3]:.2f}" if q[3] > 0.01 else "")
    ribbed = ribs(walls, placed, parts) if rock else []
    steel = [side.box(a - RIB_HALF, a + RIB_HALF, 0, RIB_DEEP, 0, WALL_H, "a rib of the wall") for side, a in ribbed]
    solid, free = [], []
    for side in walls:
        a, b = frames(side)
        solid += a
        free += b
    # The corners of a room carry its lamp bars.
    w, d = r["rect"][2] - r["rect"][0], r["rect"][3] - r["rect"][1]
    if r["kind"] != "void":
        solid += [upright(min(x, x + 0.42 * a), min(y, y + 0.42 * b), 0, max(x, x + 0.42 * a), max(y, y + 0.42 * b), WALL_H, "a corner of the room") for x, a in ((0, 1), (w, -1)) for y, b in ((0, 1), (d, -1))]
    solid += steel + list(extra)
    for q, own in zip(placed, parts):
        soft = q[0].startswith(SOFT_ONES)
        for other in solid + free:
            worst = max(((depth(p, other), p) for p in own if p.hi[2] > FLAT), key=lambda v: v[0], default=(0, None))[0]
            if worst > (SOFT if soft and "frame" not in other.of and "way" not in other.of else TOUCH):
                bad.append(f"{place(q)} goes {worst:.2f} m into {other.of}")
        for side in walls:
            low = min((side.back(p)[2] for p in own), default=1)
            if low < FACE - 0.05:
                bad.append(f"{place(q)} stands {FACE - low:.2f} m in the {side.name} wall")
    # Two pieces in one place. What stands on the other's socket belongs there.
    root = lambda row: root(row["on"]) if "on" in row else row
    around = [([min(p.lo[i] for p in own) for i in range(3)], [max(p.hi[i] for p in own) for i in range(3)]) if own else None for own in parts]
    for i, own in enumerate(parts):
        for k in range(i + 1, len(parts)):
            a, b = around[i], around[k]
            if not a or not b or root(rows[i]) is root(rows[k]) or any(min(a[1][n], b[1][n]) - max(a[0][n], b[0][n]) <= TOUCH for n in range(3)):
                continue
            allowed = SOFT if placed[i][0].startswith(SOFT_ONES) or placed[k][0].startswith(SOFT_ONES) else TOUCH
            worst = max((depth(p, q) for p in own if p.hi[2] > FLAT for q in parts[k] if q.hi[2] > FLAT and all(p.lo[n] < q.hi[n] and q.lo[n] < p.hi[n] for n in range(3))), default=0)
            if worst > allowed:
                bad.append(f"{place(placed[i])} and {place(placed[k])} are {worst:.2f} m in each other")
    # Everything stands, hangs on a wall that is there, or lies on something.
    for i, (q, own) in enumerate(zip(placed, parts)):
        if not own or "on" in rows[i]:
            continue
        top = max(p.hi[2] for p in own)
        if min(p.lo[2] for p in own) < 0.13:  # small wheels are no part of it
            continue
        if top > WALL_H + 0.02:
            bad.append(f"{place(q)} hangs above the top of the wall")
        held = False
        for side in walls:
            a0, a1, off = hangs(side, own)
            if abs(off - FACE) < 0.05 and any(lo - 0.02 <= a0 and a1 <= hi + 0.02 for lo, hi in standing(side)):
                held = True
            for name, kind, a, wide in side.doors:
                if kind in FRAME and abs(off - FRAME[kind][0] - 0.10) < 0.03 and a - wide / 2 - LAP <= a0 and a1 <= a + wide / 2 + LAP and min(p.lo[2] for p in own) >= FRAME[kind][1] + 0.10:
                    held = True
        if not held and any(depth(Solid(p.m, [h + 0.04 for h in p.h], p.a), s) > 0 for k, others in enumerate(parts) if k != i for p in own for s in others):
            held = True
        if not held:
            bad.append(f"{place(q)} hangs on nothing")
    # Nobody hangs a lamp beside a lamp. Two lengths of wall meet in a corner, and there stands one too.
    lamps = [((c[0] * w, c[1] * d), "the lamp in the corner", 1.0) for c in ((0, 0), (0, 1), (1, 0), (1, 1))] if r["kind"] != "void" else []
    for q in placed:
        if not q[0].startswith(LAMPS):
            continue
        for at, what, least in lamps:
            if hypot(q[1] - at[0], q[2] - at[1]) < least:
                bad.append(f"{place(q)} hangs beside {what}")
        lamps.append(((q[1], q[2]), place(q), 0.9))
    # Nothing between a sign and who reads it, straight on and from the camera.
    for i, (q, own) in enumerate(zip(placed, parts)):
        if not own or not q[0].startswith(SIGNS):
            continue
        c, s = cos(radians(q[4])), sin(radians(q[4]))
        ahead = (s, -c)
        lo, hi = around[i]
        points = [(lo[0] + (hi[0] - lo[0]) * u, lo[1] + (hi[1] - lo[1]) * u if abs(c) < 0.5 else lo[1], lo[2] + (hi[2] - lo[2]) * v) for u in (0.08, 0.29, 0.5, 0.71, 0.92) for v in (0.15, 0.5, 0.85)]
        if abs(c) < 0.5:
            points = [((lo[0] if ahead[0] < 0 else hi[0]), y, z) for _, y, z in points]
        elif ahead[1] > 0:
            points = [(x, hi[1], z) for x, _, z in points]
        others = [p for k, o in enumerate(parts) if k != i and root(rows[k]) is not root(rows[i]) for p in o] + solid
        hidden, by = 0, set()
        for p in points:
            for up in (0.0, SIGHT):
                hit = next((o for n in range(1, 26 if up else 8) for o in others
                            if o.holds((p[0] + ahead[0] * n * 0.08, p[1] + ahead[1] * n * 0.08, p[2] + up * n * 0.08))), None)
                if hit:
                    hidden += 1
                    by.add(hit.of)
        if hidden > 1:
            bad.append(f"{place(q)} is hidden behind {', '.join(sorted(by))}")
    return bad, [side.at(a, 0, 0)[:2] for side, a in ribbed]
