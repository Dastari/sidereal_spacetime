"""Write the dressed rooms for the game: python3 dress.py [--check]

rooms.py says what stands where; pieces.json says how big it is and where its sockets are. The result is
packages/content/src/station-keystone-furnish.v1.json in metres of the wing: one row per piece, and the boxes
a body cannot walk through. With FURNISH_STATION=tumbe it does the same for that station. It also writes the paint tables of the furniture for the renderer. Nothing is written if a room cannot be walked: every door must reach every other
door, and every place to stand must be reachable, for a body of 0.7 m."""

import json
import os
import re
import sys
from collections import deque
from math import cos, floor, radians, sin
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import clash  # noqa: E402
import rooms  # noqa: E402
import outside  # noqa: E402
import paints  # noqa: E402
from rooms import PLAN, ROOMS  # noqa: E402

OUT = rooms.CONTENT / f"station-{rooms.STATION}-furnish.v1.json"
PAINT_OUT = HERE.parents[2] / "packages/render/src/station-furnish/paints.json"
FACE, BODY, STEP = 0.165, 0.35, 0.125
CLEAR_M = 2.5  # free floor inside every door, stair and lift, and the width of the way between them
AHEAD_M = 6  # straight on from a big door, a stair or a lift
# Rooms where belts and posts lead people through the scanner gates of the plan.
CHECKS = {"security", "fcheck"}
TREE_HIGH = 9
# Pieces that go when their wall is cut low: what hangs clear of the floor, and flat panels.
CUT_CLEAR, PANELS = 0.25, {"slats.2", "plant.hang"}
# In rooms with a mood of their own these go with it too: cut low, only their feet would be behind the wall.
ROUGH_PANELS = re.compile(r"shelf$|junk\.(soot|riser)|locker\.row|cabinet\.power|vend\.|den\.(door\.|column|cables\.|tags\.|welded\.|locker\.stall|hexframe|backbar)")
# Pieces made to go under or round a machine of the plan.
ROUND_MACHINES = "plinth.", "frame.battery"
PLAN_SIZE = {"armoury-crate": (1.4, 0.9, 1.1), "kiosk-shop": (3, 3, 2.8), "map-kiosk": (0.8, 0.8, 2), "drone-dock": (1.6, 1.6, 1.2)}
# Stations whose rooms must pass clash.py. A new one belongs here from its first day.
SOLID_STATIONS = {"home-pad", "nelcynda"}
# Rule F2 (#743): loose pieces may stand at free angles; solid pieces >= 0.9 m snap to half-tiles / wall face.
LOOSE_PREFIXES = frozenset(
    ("bag", "barrel", "bin", "cart", "chair", "crate", "drum", "good", "heap", "junk", "lifter", "mug", "pallet", "pipe", "plant", "rug", "scatter", "stool", "tray", "tree", "trolley")
)
# Loose pieces among the den's own.
LOOSE_DEN = ("den.conveyor.", "den.curtain.", "den.door.", "den.engine", "den.locker.stall", "den.stall.", "den.lamp.", "den.mattress", "den.medcart", "den.seat.", "den.suitcase", "den.surgery", "den.table.")
SNAP_MIN_M = 0.9
SNAP_TOL_M = 0.055  # 0..5 cm model inset inside half-tile lines
WALL_FACE_TOL_M = 0.025
# Existing Keystone rooms built before rule F2 (#743); remove a room from here when it is rebuilt.
LEGACY_SNAP_ROOMS = frozenset((
    "arena", "armour", "armoury", "arrivals", "atrium", "belts", "canteen", "cargo", "cargolift",
    "council", "counter", "dcontrol", "director", "drones", "eastgal", "engines", "eva", "eva-shop",
    "exchange", "factory", "fcheck", "fcontrol", "flift", "food", "general", "guild", "guns",
    "gunsmith", "h1", "h2", "h3", "hall", "hopper", "hotel", "hq", "inspect", "interview", "library",
    "life", "lifth", "liner", "lobby", "lounge", "medical", "mess", "mounts", "office", "ore",
    "paint", "plant", "power-s", "promw", "quarters", "range", "ready", "recycle", "refinery",
    "refit", "refitgal", "ring", "row", "secoff", "security", "shield", "shops", "silos", "street",
    "traffic", "vacuum", "vault", "view", "ware", "westgal", "wharf", "wlobby", "wlock", "zenith",
))


def turned(x, y, deg):
    c, s = cos(radians(deg)), sin(radians(deg))
    return x * c - y * s, x * s + y * c


def resolve(rows, facts):
    """Every row as [piece, x, y, z, turn, paint] in room metres; a row on a socket follows its parent."""
    done = {}

    def of(r):
        if id(r) not in done:
            if "on" in r:
                p = of(r["on"])
                s = next((s for s in facts[p[0]].get("sockets", ()) if s["name"] == r["socket"]), None)
                assert s, f"{p[0]} has no socket {r['socket']}"
                x, y = turned(s["at"][0], s["at"][1], p[4])
                done[id(r)] = (r["piece"], p[1] + x, p[2] + y, p[3] + s["at"][2], p[4] + r["turn"], r["paint"])
            else:
                done[id(r)] = (r["piece"], r["x"], r["y"], r["z"], r["turn"], r["paint"])
        return done[id(r)]

    return [of(r) for r in rows]


def hits(boxes, x, y, grow=0.0):
    for cx, cy, hw, hd, c, s, _ in boxes:
        dx, dy = x - cx, y - cy
        if abs(dx * c + dy * s) < hw + grow and abs(dy * c - dx * s) < hd + grow:
            return True
    return False


def covered(boxes, nx, ny, step, off, grow):
    """hits() for every point ((i + off) * step, (j + off) * step) of a grid. Each box looks only at the points near it."""
    out = bytearray(nx * ny)
    for b in boxes:
        cx, cy, hw, hd, c, s, _ = b
        ex, ey = (hw + grow) * abs(c) + (hd + grow) * abs(s), (hw + grow) * abs(s) + (hd + grow) * abs(c)
        for j in range(max(0, int((cy - ey) / step - off) - 1), min(ny, int((cy + ey) / step - off) + 2)):
            for i in range(max(0, int((cx - ex) / step - off) - 1), min(nx, int((cx + ex) / step - off) + 2)):
                if not out[j * nx + i] and hits((b,), (i + off) * step, (j + off) * step, grow):
                    out[j * nx + i] = 1
    return out


def box(x0, y0, x1, y1, h, at, turn):
    x, y = turned((x0 + x1) / 2, (y0 + y1) / 2, turn)
    return (at[0] + x, at[1] + y, (x1 - x0) / 2, (y1 - y0) / 2, cos(radians(turn)), sin(radians(turn)), h)


def obstacles(placed, facts):
    """Collision boxes low enough to stop a body."""
    out = []
    for piece, x, y, z, turn, _ in placed:
        if z < 1.0:
            out += [box(*b[:4], b[4] + z, (x, y), turn) for b in facts[piece]["collision"] if b[4] + z > 0.2]
    return out


def of_plan(room):
    """What the plan itself puts in the room: fixtures and the shafts of stairs and lifts."""
    x0, y0 = ROOMS[room]["rect"][:2]
    out = []
    for f in PLAN["fixtures"]:
        if f["room"] == room and f["kind"] == "scanner-gate":  # two posts, 1.2 m clear
            out += [box(a, -0.6, b, 0.6, 2.6, (f["at"][0] - x0, f["at"][1] - y0), f["rotationDeg"]) for a, b in ((-1.14, -0.6), (0.6, 1.14))]
        if f["room"] == room:  # posts of hanging signs
            out += [box(-0.16, -0.16, 0.16, 0.16, 2.6, (x - x0, y - y0), 0) for x, y in f.get("posts", ())]
        size = f.get("size") or PLAN_SIZE.get(f["kind"])
        if f["room"] == room and size and f["kind"] not in ("drone-pad", "sign-hanging"):
            out.append(box(-size[0] / 2, -size[1] / 2, size[0] / 2, size[1] / 2, size[2], (f["at"][0] - x0, f["at"][1] - y0), f["rotationDeg"]))
    for v in ROOMS.values():  # a hall that is open to the deck below
        if v["kind"] == "void" and v["id"] != room and (v["wing"], v["deck"]) == (ROOMS[room]["wing"], ROOMS[room]["deck"]):
            a = v["rect"]
            out.append(box(a[0] - x0, a[1] - y0, a[2] - x0, a[3] - y0, 1, (0, 0), 0))
    return out


def shafts(room):
    r = ROOMS[room]
    x0, y0, x1, y1 = r["rect"]
    for link in PLAN["links"]:
        a = link["rect"]
        if link["wing"] == r["wing"] and any(s["deck"] == r["deck"] for s in link["stops"]) and a[0] < x1 and a[2] > x0 and a[1] < y1 and a[3] > y0:
            yield link["id"], (a[0] - x0, a[1] - y0, a[2] - x0, a[3] - y0)


def entrances(room):
    """Where people come in, in room metres: name, kind, corner, along, length, and the way in."""
    r = ROOMS[room]
    x0, y0, x1, y1 = r["rect"]
    for q in PLAN["doors"]:
        if room in (q["a"], q["b"]) and q["kind"] not in ("window", "counter"):
            x, y, half = q["at"][0] - x0, q["at"][1] - y0, q["width"] / 2
            if q["axis"] == "x":
                yield q["id"], q["kind"], (x - half, y), (1, 0), q["width"], (0, 1 if y < 0.5 else -1)
            else:
                yield q["id"], q["kind"], (x, y - half), (0, 1), q["width"], (1 if x < 0.5 else -1, 0)
    for link in PLAN["links"]:
        stop = next((s for s in link["stops"] if s["deck"] == r["deck"] and s["room"] == room), None)
        if not stop or link["kind"] == "hoist":
            continue
        a, b, c, d = link["rect"]
        side, lo, hi = stop.get("side"), 0, 99
        if link["kind"] == "stair":  # as stationLinkOpening in station-plan.ts
            up = link["up"]
            if r["deck"] == min(s["deck"] for s in link["stops"]):
                side = {"n": "s", "e": "w", "s": "n", "w": "e"}[up]
            else:
                side = link.get("exit", up)
                if side != up:
                    n, size = link["landing"], (d - b if up in "ns" else c - a)
                    lo, hi = (size - n, size) if up in "ne" else (0, n)
        at, along, size, way = {"n": ((a, d), (1, 0), c - a, (0, 1)), "s": ((a, b), (1, 0), c - a, (0, -1)),
                                "e": ((c, b), (0, 1), d - b, (1, 0)), "w": ((a, b), (0, 1), d - b, (-1, 0))}[side]
        hi = min(hi, size)
        yield link["id"], link["kind"], (at[0] - x0 + along[0] * lo, at[1] - y0 + along[1] * lo), along, hi - lo, way


def arrive(room, mine, plan):
    """Who comes in meets nothing. The floor is free CLEAR_M deep over the whole opening, and AHEAD_M deep in the
    middle of a main one. A way CLEAR_M wide joins the main openings of a room: big doors, stairs and lifts."""
    r, bad, main = ROOMS[room], [], []
    w, d = r["rect"][2] - r["rect"][0], r["rect"][3] - r["rect"][1]
    for name, kind, (x, y), (ax, ay), size, (nx, ny) in entrances(room):
        big = size >= 4 or kind in ("stair", "lift")
        far = (w - x if nx > 0 else x) if nx else (d - y if ny > 0 else y)
        ahead = min(AHEAD_M, (w if nx else d) / 2, far - 1.2) if big else CLEAR_M
        n = int((size - 0.8) / 0.2) + 1
        for k in range(3, int(max(CLEAR_M, ahead) / 0.2 + 0.5)):
            for i in range(n):
                t = 0.4 + 0.2 * i
                if k * 0.2 + 0.2 > CLEAR_M and abs(t - size / 2) > CLEAR_M / 2:
                    continue
                px, py = x + ax * t + nx * k * 0.2, y + ay * t + ny * k * 0.2
                if room not in CHECKS and hits(mine, px, py, 0.15):
                    bad.append(f"who comes in at {name} runs into furniture at {px:.1f},{py:.1f}")
                    break
            else:
                continue
            break
        if big:
            main.append((name, x + ax * size / 2 + nx * 1.45, y + ay * size / 2 + ny * 1.45))
    if len(main) > 1 and min(w, d) >= 8:
        step, half = 0.25, CLEAR_M / 2 - 0.05
        shaft = [box(*a, 9, (0, 0), 0) for _, a in shafts(room)]

        def joined(boxes):
            nx, ny = int(w / step), int(d / step)
            shut = covered(boxes, nx, ny, step, 0, half)
            free = {(i, j) for i in range(nx) for j in range(ny)
                    if FACE + half < i * step < w - FACE - half and FACE + half < j * step < d - FACE - half
                    and not shut[j * nx + i]}
            start = lambda x, y: next(((i, j) for i in range(int(x / step) - 2, int(x / step) + 4) for j in range(int(y / step) - 2, int(y / step) + 4) if (i, j) in free), None)
            seen, todo = set(), deque([start(*main[0][1:])])
            while todo:
                at = todo.popleft()
                if at in free and at not in seen:
                    seen.add(at)
                    todo.extend(((at[0] + a, at[1] + b) for a, b in ((1, 0), (-1, 0), (0, 1), (0, -1))))
            return {name for name, x, y in main if start(x, y) in seen}

        # What the plan itself makes narrow is not the furniture's fault.
        for name in sorted(joined(plan + shaft) - joined(mine + plan + shaft)):
            bad.append(f"no way of {CLEAR_M} m from {main[0][0]} to {name}")
    return bad


def chairs(placed, facts):
    """Who sits on a desk chair looks at the desk. The chair looks to -Y at turn 0, as every piece."""
    others = obstacles([q for q in placed if q[0] != "chair.desk"], facts)
    for piece, x, y, _, turn, _ in placed:
        if piece == "chair.desk":
            ahead, behind = (any(hits(others, x + a, y + b) for a, b in (turned(0, -t / 10, turn + back) for t in range(4, 12))) for back in (0, 180))
            if behind and not ahead:
                yield f"a chair stands with its back to the desk at {x:.1f},{y:.1f}"


# Where the open ends of a floor pipe are at turn 0.
PIPE_ENDS = {
    "pipe.straight": ((-0.5, 0), (0.5, 0)),
    "pipe.valve": ((-0.5, 0), (0.5, 0)),
    "pipe.tee": ((-0.5, 0), (0.5, 0), (0, -0.5)),
    "pipe.turn": ((-0.5, 0), (0, -0.5)),
    "pipe.pump": ((-1.0, 0), (1.0, 0)),
}


def open_pipes(room, placed, facts):
    """A floor pipe goes somewhere: each end meets another pipe, a tank or machine, or the wall."""
    r = ROOMS[room]
    w, d = r["rect"][2] - r["rect"][0], r["rect"][3] - r["rect"][1]
    ends = []
    for i, (piece, x, y, _, turn, _) in enumerate(placed):
        for end in PIPE_ENDS.get(piece, ()):
            dx, dy = turned(*end, turn)
            ends.append((i, x + dx, y + dy, dx, dy))
    solid = [(q[0], reach_of(q, facts)) for q in placed if q[0] not in PIPE_ENDS and q[3] < 0.3 and not q[0].startswith(("rug.", "mark.", "crew.", "sit."))]
    # Under a hopper only its chute counts.
    solid = [((x0 + x1) / 2 - 0.5, (y0 + y1) / 2 - 0.5, (x0 + x1) / 2 + 0.5, (y0 + y1) / 2 + 0.5, z) if q == "hopper.4" else (x0, y0, x1, y1, z) for q, (x0, y0, x1, y1, z) in solid]
    for cx, cy, hw, hd, c, sn, _ in of_plan(room):  # reactors, pumps and the like
        ex, ey = hw * abs(c) + hd * abs(sn), hw * abs(sn) + hd * abs(c)
        solid.append((cx - ex, cy - ey, cx + ex, cy + ey, 0))
    for i, x, y, dx, dy in ends:
        n = max(abs(dx), abs(dy))
        px, py = x + dx / n * 0.3, y + dy / n * 0.3
        if px < FACE or py < FACE or px > w - FACE or py > d - FACE:
            continue
        if any(j != i and abs(a - x) < 0.3 and abs(b - y) < 0.3 for j, a, b, _, _ in ends):
            continue
        if not any(x0 < px < x1 and y0 < py < y1 for x0, y0, x1, y1, _ in solid):
            yield f"a pipe ends in the air at {x:.1f},{y:.1f}"


def off_rails(placed):
    """All four feet of a portal crane stand on rails that run the way it travels."""
    rails = [q for q in placed if q[0] == "crane.track.2"]
    for _, x, y, _, turn, _ in (q for q in placed if q[0] == "crane.portal"):
        for foot in ((-3.0, -1.4), (-3.0, 1.4), (0.0, -1.4), (0.0, 1.4)):
            dx, dy = turned(*foot, turn)
            for q in rails:
                along, across = turned(x + dx - q[1], y + dy - q[2], -q[4])
                if abs(along) < 1.01 and abs(across) < 0.1 and (q[4] - turn) % 180 == 90:
                    break
            else:
                yield f"a crane stands off its rails at {x + dx:.1f},{y + dy:.1f}"


def over_doors(room, placed, facts):
    """What hangs on a wall, or lies on something, stays off the leaves and the posts of a door."""
    r = ROOMS[room]
    for o in PLAN["doors"]:
        if room not in (o["a"], o["b"]) or o["kind"] in ("window", "counter"):
            continue
        k = 0 if o["axis"] == "x" else 1  # the way the opening runs
        at, line = o["at"][k] - r["rect"][k], o["at"][1 - k] - r["rect"][1 - k]
        for piece, x, y, z, turn, _ in placed:
            (x0, y0, z0), (x1, y1, z1) = facts[piece]["bounds"]
            if z + z1 < 0.1 or z + z0 > 2.4:
                continue  # a carpet, or a sign over the door
            ends = [(x + p, y + q) for p, q in (turned(a, b, turn) for a in (x0, x1) for b in (y0, y1))]
            along, off = [e[k] - at for e in ends], [e[1 - k] - line for e in ends]
            half = o["width"] / 2 + 0.24
            if min(along) < half - 0.02 and max(along) > 0.02 - half and min(off) < 0.36 and max(off) > -0.36:
                yield f"{piece} hangs over the door to {o['b'] if o['a'] == room else o['a']} at {x:.1f},{y:.1f}"


def walk(room, boxes, uses):
    """Problems of a room for people on foot."""
    r = ROOMS[room]
    x0, y0, x1, y1 = r["rect"]
    w, d = x1 - x0, y1 - y0
    nx, ny = int(w / STEP), int(d / STEP)
    edge = FACE + BODY
    shut = covered(boxes, nx, ny, STEP, 0.5, BODY)
    free = lambda x, y: edge < x < w - edge and edge < y < d - edge
    grid = bytearray(nx * ny)
    for j in range(ny):
        for i in range(nx):
            grid[j * nx + i] = not shut[j * nx + i] and free((i + 0.5) * STEP, (j + 0.5) * STEP)
    bad, doors = [], []
    for q in PLAN["doors"]:
        if room not in (q["a"], q["b"]) or q["kind"] in ("window", "counter"):
            continue
        x, y = q["at"][0] - x0, q["at"][1] - y0
        inward = (0, 1 if y < 0.5 else -1) if q["axis"] == "x" else (1 if x < 0.5 else -1, 0)
        along = (1, 0) if q["axis"] == "x" else (0, 1)
        half = q["width"] / 2 - 0.45
        blocked, count = [], int(half * 8) * 2 + 1
        for k in range(count):  # the whole opening, 1.2 m deep
            t = -half + 2 * half * k / max(1, count - 1)
            for deep in (0.6, 0.9, 1.2):
                px, py = x + along[0] * t + inward[0] * deep, y + along[1] * t + inward[1] * deep
                if hits(boxes, px, py, 0.3):
                    blocked.append(f"{q['id']} is blocked at {px:.1f},{py:.1f}")
                    break
        # An arch or a very wide door: furniture may take up to half of it.
        if blocked and (q["kind"] != "arch" and q["width"] < 10 or len(blocked) > count / 2):
            bad.append(blocked[0])
        doors.append((q["id"], x + inward[0], y + inward[1]))
    if doors:
        seen, todo = bytearray(nx * ny), deque()
        i, j = int(doors[0][1] / STEP), int(doors[0][2] / STEP)
        todo.append((i, j))
        seen[j * nx + i] = 1
        while todo:
            i, j = todo.popleft()
            for a, b in ((i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)):
                if 0 <= a < nx and 0 <= b < ny and grid[b * nx + a] and not seen[b * nx + a]:
                    seen[b * nx + a] = 1
                    todo.append((a, b))

        def reached(x, y, slack):
            n = int(slack / STEP)
            i, j = int(x / STEP), int(y / STEP)
            return any(0 <= i + a < nx and 0 <= j + b < ny and seen[(j + b) * nx + i + a] for a in range(-n, n + 1) for b in range(-n, n + 1))

        bad += [f"{name} cannot be reached" for name, x, y in doors[1:] if not reached(x, y, 0.25)]
        # A seat or a bed is reached from beside it, a place behind a counter from beside its chair.
        near = dict(sit=1.2, lie=1.2, sleep=2.0, staff=0.75, customer=1.0)
        bad += [f"nobody can {kind} at {what} ({x:.1f},{y:.1f})" for what, kind, x, y in uses if not reached(x, y, 2 if what.startswith("booth") else near.get(kind, 0.3))]
    return bad


def reach_of(q, facts):
    """Footprint of a placed piece as x0, y0, x1, y1, and its top."""
    piece, x, y, z, turn, _ = q
    (x0, y0, z0), (x1, y1, z1) = facts[piece]["bounds"]
    points = [turned(a, b, turn) for a in (x0, x1) for b in (y0, y1)]
    xs, ys = [x + p[0] for p in points], [y + p[1] for p in points]
    return min(xs), min(ys), max(xs), max(ys), z + z1


def walls(room, rows, placed, facts):
    """What hangs on a wall, by side, as row numbers; what stands on it hangs too."""
    w, d = ROOMS[room]["rect"][2] - ROOMS[room]["rect"][0], ROOMS[room]["rect"][3] - ROOMS[room]["rect"][1]
    side, out = {}, {}
    for i, (r, q) in enumerate(zip(rows, placed)):
        if "on" in r:
            side[id(r)] = side.get(id(r["on"]))
        else:
            x0, y0, x1, y1, _ = reach_of(q, facts)
            at = {0: ("n", d - y1), 90: ("w", x0), 180: ("s", y0), 270: ("e", w - x1)}.get(round(q[4] % 360))
            if at and at[1] < 0.5 and (facts[q[0]]["bounds"][0][2] > CUT_CLEAR or q[0] in PANELS or "mood" in ROOMS[room] and ROUGH_PANELS.match(q[0])) and not q[0].startswith("rack.end"):  # its posts carry the pipe rack
                side[id(r)] = at[0]
        if side.get(id(r)):
            out.setdefault(side[id(r)], []).append(i)
    return out


def tall(room, placed, facts):
    """What hides large print on the walls: see station-wall-signs.ts, which looks down at 35 degrees."""
    w, d = ROOMS[room]["rect"][2] - ROOMS[room]["rect"][0], ROOMS[room]["rect"][3] - ROOMS[room]["rect"][1]
    out = set()
    for q in placed:
        x0, y0, x1, y1, top = reach_of(q, facts)
        if top > 1.5 and min(x0, y0, w - x1, d - y1) < (top - 1.4) / 0.7:
            out.add((x0, y0, x1, y1, top))
    # Neighbours in a row are one box.
    row = sorted([round(v, 1) for v in a] for a in out)
    for k in (0, 1):
        row.sort(key=lambda a: (a[1 - k], a[3 - k], a[4], a[k]))
        joined = []
        for a in row:
            b = joined[-1] if joined else None
            if b and all(abs(a[i] - b[i]) < 0.35 for i in (1 - k, 3 - k, 4)) and b[k] - 0.5 < a[k + 2] and a[k] < b[k + 2] + 0.5:
                b[k], b[k + 2] = min(a[k], b[k]), max(a[k + 2], b[k + 2])
                b[1 - k], b[3 - k], b[4] = min(a[1 - k], b[1 - k]), max(a[3 - k], b[3 - k]), max(a[4], b[4])
            else:
                joined.append(a)
        row = joined
    return sorted(row)


def goods_of(used, facts):
    """Places for goods on the furniture that stands somewhere: x, y, z, turn, then along, up and out of the box, and how it is held."""
    out = {}
    for name in sorted(used):
        rows = [[*s["at"], s["turnDeg"], *s["box"]] + ([s["hold"]] if s["hold"] != "flat" else []) for s in facts[name].get("sockets", ()) if s["name"].startswith("goods.")]
        if rows and facts[name]["group"] != "security":
            out[name] = [[num(v) if isinstance(v, (int, float)) else v for v in r] for r in rows]
    return out


def num(v):
    return round(v, 3) + 0.0


def _on_half_tile(v):
    return abs(v * 2 - round(v * 2)) / 2 <= SNAP_TOL_M


def snap_faults(room, placed, facts, rows=None):
    """Art Bible rule F2 (#743): solid floor pieces >= 0.9 m stand at right angles with edges on 0.5 m
    half-tile lines, or with their back touching the wall face (`rooms.BACK`) and along-wall edges on
    half-tile lines. Loose pieces (chairs, plants, crates, etc.) are exempt."""
    r = ROOMS[room]
    w, d = r["rect"][2] - r["rect"][0], r["rect"][3] - r["rect"][1]
    bad = []
    for idx, q in enumerate(placed):
        raw = rows[idx] if rows is not None else None
        if raw is not None and (raw.get("plan") or "on" in raw):
            continue
        piece, x, y, z, turn, _ = q
        if z >= 0.05 or piece.split(".")[0] in LOOSE_PREFIXES or piece.startswith(LOOSE_DEN):
            continue
        info = facts[piece]
        if not info.get("collision") or max(info["size"][:2]) < SNAP_MIN_M:
            continue
        rem = turn % 90
        if min(rem, 90 - rem) > 0.5:
            bad.append(f"{piece} at {x:.2f},{y:.2f} stands at a free angle ({turn:.1f} deg; rule F2)")
            continue
        x0, y0, x1, y1, _ = reach_of(q, facts)
        t = round(turn % 360) % 360
        if t == 0:
            back, along = d - y1, (x0, x1)
        elif t == 180:
            back, along = y0, (x0, x1)
        elif t == 90:
            back, along = x0, (y0, y1)
        else:
            back, along = w - x1, (y0, y1)
        at_wall = abs(back - rooms.BACK) <= WALL_FACE_TOL_M
        edges = along if at_wall else (x0, x1, y0, y1)
        # A round tank or a sleeping pod is smaller than its tiles: then its tiles count.
        nx, ny = info["cells"] if t % 180 == 0 else info["cells"][::-1]
        own = (x - nx / 2, y - ny / 2)
        own = (own[0] if t % 180 == 0 else own[1],) if at_wall else own
        if not all(_on_half_tile(v) for v in edges) and not all(_on_half_tile(v) for v in own):
            bad.append(f"{piece} at {x:.2f},{y:.2f} is off the 0.5 m half-tile grid (rule F2)")
    return bad


def clashes(room, placed, rows):
    """clash.py for a room, with what the plan itself stands there."""
    boxes = [clash.upright(x - hw * abs(c) - hd * abs(s), y - hw * abs(s) - hd * abs(c), 0, x + hw * abs(c) + hd * abs(s), y + hw * abs(s) + hd * abs(c), h, "a fixture of the plan")
             for x, y, hw, hd, c, s, h in of_plan(room) if h != TREE_HIGH]
    boxes += [clash.upright(a, b, 0, c, d, clash.WALL_H, name) for name, (a, b, c, d) in shafts(room)]
    return clash.faults(room, ROOMS, PLAN, rows, placed, boxes, ROOMS[room].get("mood", {}).get("wall") == "rock", list(entrances(room)))


def check(room, placed, facts, rows=None, check_snap=None):
    r = ROOMS[room]
    w, d = r["rect"][2] - r["rect"][0], r["rect"][3] - r["rect"][1]
    mine, plan = obstacles(placed, facts), of_plan(room)
    round_ = obstacles([q for q in placed if q[0].startswith(ROUND_MACHINES)], facts)
    bad = []
    for own in mine:
        cx, cy, hw, hd, c, s, _ = own
        ex, ey = hw * abs(c) + hd * abs(s), hw * abs(s) + hd * abs(c)
        if cx - ex < FACE - 0.06 or cy - ey < FACE - 0.06 or cx + ex > w - FACE + 0.06 or cy + ey > d - FACE + 0.06:
            bad.append(f"a box stands in the wall at {cx:.1f},{cy:.1f}")
        for px, py, pw, pd, pc, ps, high in plan:
            if high == TREE_HIGH and cx - ex > px - pw and cx + ex < px + pw and cy - ey > py - pd and cy + ey < py + pd:
                continue  # what grows in the plan's planter
            if own in round_ and cx - ex < px - pw and cx + ex > px + pw and cy - ey < py - pd and cy + ey > py + pd:
                continue
            if abs(cx - px) < ex + pw * abs(pc) + pd * abs(ps) + 0.03 and abs(cy - py) < ey + pw * abs(ps) + pd * abs(pc) + 0.03:
                bad.append(f"a box stands on a fixture of the plan at {px:.1f},{py:.1f}")
        for name, (a, b, e, f) in shafts(room):
            m = 0.05 if "hoist" in name else 0.9  # a hoist needs one free side, stairs and lifts all
            if cx + ex > a - m and cx - ex < e + m and cy + ey > b - m and cy - ey < f + m:
                bad.append(f"a box stands at {name} ({cx:.1f},{cy:.1f})")
    # The posts of a door stand 25 cm beside the opening and 38 cm out of the middle of the wall. Rooms with a
    # mood have rough doors of their own.
    for o in () if r.get("mood") else PLAN["doors"]:
        if room not in (o["a"], o["b"]) or o["kind"] in ("window", "counter"):
            continue
        k = 0 if o["axis"] == "x" else 1  # the way the opening runs
        at, line = o["at"][k] - r["rect"][k], o["at"][1 - k] - r["rect"][1 - k]
        for cx, cy, hw, hd, c, s, _ in mine:
            half = hw * abs(c) + hd * abs(s), hw * abs(s) + hd * abs(c)
            along, off = abs((cx, cy)[k] - at) - half[k], abs((cx, cy)[1 - k] - line) - half[1 - k]
            if along < o["width"] / 2 + 0.24 and off < 0.38:
                bad.append(f"furniture stands in the post of the door to {o['b'] if o['a'] == room else o['a']} at {cx:.1f},{cy:.1f}")
    for b in PLAN["berths"]:
        if b.get("hangar") == room:  # 4 m of floor round the plate that a ship stands on (LANDING_PAD.hangarEdgeM)
            for cx, cy, hw, hd, c, s, _ in mine:
                ex, ey = hw * abs(c) + hd * abs(s), hw * abs(s) + hd * abs(c)
                x0, x1 = (4, w - 4) if b["normal"][0] == 0 else ((3, w - 5) if b["normal"][0] < 0 else (5, w - 3))
                if cx + ex > x0 and cx - ex < x1 and cy + ey > 4 and cy - ey < d - 4:
                    bad.append(f"furniture stands where a ship comes down at {cx:.1f},{cy:.1f}")
        if b["room"] == room and b["kind"] != "pad":
            x, y = b["at"][0] - r["rect"][0] - 1.5 * b["normal"][0], b["at"][1] - r["rect"][1] - 1.5 * b["normal"][1]
            if hits(mine, x, y, 1.4):
                bad.append(f"furniture stands in front of berth {b['id']} at {x:.1f},{y:.1f}")
    for bay in PLAN.get("cargoBays", ()):
        if any(b["id"] == bay["berth"] and b["room"] == room for b in PLAN["berths"]):
            a, b, c, d = (v - r["rect"][i % 2] for i, v in enumerate(bay["landing"]))
            for cx, cy, hw, hd, cos_, sin_, _ in mine:
                ex, ey = hw * abs(cos_) + hd * abs(sin_), hw * abs(sin_) + hd * abs(cos_)
                if cx + ex > a and cx - ex < c and cy + ey > b and cy - ey < d:
                    bad.append(f"furniture stands where crates land at {cx:.1f},{cy:.1f}")
    for route in PLAN["routes"]:
        if (route["deck"], route.get("wing", r["wing"])) != (r["deck"], r["wing"]):
            continue
        x0, y0 = r["rect"][:2]
        for (ax, ay), (bx, by) in zip(route["points"], route["points"][1:]):
            n = max(1, int(max(abs(bx - ax), abs(by - ay)) / 0.25))
            for k in range(n + 1):
                x, y = ax + (bx - ax) * k / n - x0, ay + (by - ay) * k / n - y0
                if room == "atrium" and max(abs(x - 18), abs(y - 22)) < 4.2:
                    continue  # the lines end at the tree
                if 0 < x < w and 0 < y < d and hits(mine, x, y, BODY):
                    bad.append(f"route {route['id']} runs into furniture at {x:.1f},{y:.1f}")
                    break
    uses = []
    for piece, x, y, z, turn, _ in placed:
        for u in facts[piece].get("use", ()):
            ux, uy = turned(*u["at"][:2], turn)
            # Customers of a counter opening stand in the next room.
            k = lambda o: 0 if o["axis"] == "x" else 1  # the way the opening runs
            here = (x + ux + r["rect"][0], y + uy + r["rect"][1])
            open_ = any(o["kind"] == "counter" and room in (o["a"], o["b"]) and abs(here[k(o)] - o["at"][k(o)]) < o["width"] / 2 and abs(here[1 - k(o)] - o["at"][1 - k(o)]) < 0.5
                        for o in PLAN["doors"])
            if z < 0.3 and not open_:
                uses.append((piece, u["kind"], x + ux, y + uy))
    if check_snap is None:
        check_snap = room not in LEGACY_SNAP_ROOMS
    if check_snap:
        bad += snap_faults(room, placed, facts, rows)
    return bad + list(chairs(placed, facts)) + list(off_rails(placed)) + ([] if r.get("mood") else list(open_pipes(room, placed, facts)) + list(over_doors(room, placed, facts))) + arrive(room, mine, plan) + walk(room, mine + plan, uses)


def main():
    argv = sys.argv[1:]
    facts = {p["id"]: p for p in rooms.FACTS}
    only = [a for a in argv if a in rooms.SCENES]
    force_snap = "--check-snap" in argv
    out, blocks, hung, high, ribs, faults, total = {}, {}, {}, {}, {}, 0, 0
    offsets, pipe_returns = {}, []
    for scene, make in rooms.SCENES.items():
        if only and scene not in only:
            continue
        room = make()
        if getattr(room, "pipe_returns", False):
            pipe_returns.append(room.id)
        placed = resolve(room.rows, facts)
        drawn = [(p, q) for p, q in zip(room.rows, placed) if not p.get("plan")]
        # Over a hall there is no floor to walk on.
        bad = [] if ROOMS[room.id]["kind"] == "void" else check(room.id, [q for _, q in drawn], facts, [p for p, _ in drawn], check_snap=True if force_snap else None)
        # Slow. The ribs of a room in the rock come from it too, whether its faults count or not.
        solid = rooms.STATION in SOLID_STATIONS or "--clash" in argv
        wrong, steel = clashes(room.id, [q for _, q in drawn], [p for p, _ in drawn]) if solid or ROOMS[room.id].get("mood", {}).get("wall") == "rock" else ([], [])
        if solid:
            bad += wrong
        faults += len(bad)
        for line in dict.fromkeys(bad):
            print(f"  {room.id}: {line}")
        x0, y0 = ROOMS[room.id]["rect"][:2]
        for index, (p, q) in enumerate(drawn):
            # Visual fit within the original bay. No change to walkable cells, use sockets or blockers.
            if offset := p.get("draw_offset"):
                offsets.setdefault(room.id, []).append([index, q[0], *offset])
        rows = [[q[0], num(q[1] + x0), num(q[2] + y0), num(q[3]), num(q[4] % 360)] + ([q[5]] if q[5] != "faction" else []) for _, q in drawn]
        assert room.id not in out, room.id
        out[room.id] = rows
        if on := walls(room.id, [p for p, _ in drawn], [q for _, q in drawn], facts):
            hung[room.id] = on
        if steel:
            ribs[room.id] = [[num(x + x0), num(y + y0)] for x, y in steel]
        x, y = x0, y0
        if boxes := tall(room.id, [q for _, q in drawn], facts):
            high[room.id] = [[num(v) for v in (a + x, b + y, c + x, d + y, top)] for a, b, c, d, top in boxes]
        blocks[room.id] = [[num(b[0] + x0), num(b[1] + y0), num(2 * b[2]), num(2 * b[3]), num(b[6])] + ([num(t % 180)] if t % 180 else [])
                           for b, t in boxes_with_turn([q for _, q in drawn], facts)]
        tri = sum(facts[q[0]]["lod0"]["triangles"] for q in placed)
        far = sum(facts[q[0]].get("lod1", facts[q[0]]["lod0"])["triangles"] for q in placed)
        total += tri
        print(f"{room.id:10} {len(placed):4} pieces {tri:7} triangles near {far:7} far {len(blocks[room.id]):4} boxes {'ok' if not bad else str(len(bad)) + ' FAULTS'}")
    head = dict(schema="sidereal.station-furnish/1", plan=PLAN["id"], revision=PLAN["revision"])
    if offsets:
        head["drawOffsets"] = offsets
    if pipe_returns:
        head["pipeReturns"] = sorted(pipe_returns)
    text = "{\n" + "".join(f'  "{k}": {json.dumps(v)},\n' for k, v in head.items())
    block = lambda name, rows: f'  "{name}": {{\n' + ",\n".join(f'    "{k}": [\n      ' + ",\n      ".join(json.dumps(r) for r in v) + "\n    ]" if v else f'    "{k}": []' for k, v in rows.items()) + "\n  }"
    text += block("rooms", out) + ",\n" + block("blockers", blocks) + ",\n" + block("high", high)
    text += ",\n" + block("goods", goods_of({r[0] for rows in out.values() for r in rows}, facts))
    text += ',\n  "hung": {\n' + ",\n".join(f'    "{k}": {json.dumps(v)}' for k, v in hung.items()) + "\n  }"
    # The rock over a hall stands on the same ribs.
    for v in sorted(ROOMS.values(), key=lambda r: r["deck"]):
        if v["kind"] == "void" and v["id"] not in ribs:
            a = v["rect"]
            rim = lambda x, y: a[0] <= x <= a[2] and a[1] <= y <= a[3] and (x in (a[0], a[2]) or y in (a[1], a[3]))
            under = [q for r in ROOMS.values() if r["id"] in ribs and (r["wing"], r["deck"]) == (v["wing"], v["deck"] - 1) for q in ribs[r["id"]] if rim(*q)]
            if under:
                ribs[v["id"]] = [q for i, q in enumerate(under) if q not in under[:i]]
    if ribs:
        text += ',\n  "ribs": {\n' + ",\n".join(f'    "{k}": {json.dumps(v)}' for k, v in ribs.items()) + "\n  }"
    # What stands round a station in a rock, in the frame of the station (outside.py).
    for name, many in outside.PLANS.get(PLAN["id"], lambda _: {})(PLAN).items():
        if isinstance(many, dict):
            text += ",\n" + block(name, many)
            continue
        text += f',\n  "{name}": [\n    ' + ",\n    ".join(json.dumps(r) for r in many) + "\n  ]"
    text += "\n}\n"
    print(len(out), "rooms", total, "triangles", faults, "faults")
    if only or "FURNISH_PIECES" in os.environ:
        return
    if faults:
        raise SystemExit(1)
    # The paint tables serve every station.
    others = [p for p in rooms.CONTENT.glob("station-*-furnish.v1.json") if p != OUT]
    dressed = [out, *(json.loads(p.read_text())["rooms"] for p in others)]
    worn = {row[5] for rooms_ in dressed for rows in rooms_.values() for row in rows if len(row) > 5} | {k for k in paints.PAINTS if k.startswith("crate:")} | {"fit:warm"}
    names = [k for k in paints.PINNED if k != "lamp"] + sorted(worn - set(paints.PINNED))
    table = json.dumps(dict(schema="sidereal.station-paints/1", fixed=paints.tables(names)), indent=2)
    table = re.sub(r"\[\s+([^\[\]]+?)\s+\]", lambda m: "[" + re.sub(r",\s+", ", ", m[1]) + "]", table) + "\n"
    for path, new in ((OUT, text), (PAINT_OUT, table)):
        if "--check" not in argv:
            path.write_text(new)
        elif json.loads(path.read_text()) != json.loads(new):  # prettier sets the line breaks
            raise SystemExit(f"{path.name} does not match its source: run dress.py, then prettier")


def boxes_with_turn(placed, facts):
    for q in placed:
        for b in obstacles([q], facts):
            yield b, round(q[4], 3)


if __name__ == "__main__":
    main()
