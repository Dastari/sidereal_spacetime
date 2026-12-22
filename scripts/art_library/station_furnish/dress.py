"""Write the dressed rooms for the game: python3 dress.py [--check]

rooms.py says what stands where; pieces.json says how big it is and where its sockets are. The result is
packages/content/src/station-keystone-furnish.v1.json in metres of the wing: one row per piece, and the boxes
a body cannot walk through. It also writes the paint tables of the furniture for the renderer. Nothing is written if a room cannot be walked: every door must reach every other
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
import rooms  # noqa: E402
import paints  # noqa: E402
from rooms import PLAN, ROOMS  # noqa: E402

OUT = HERE.parents[2] / "packages/content/src/station-keystone-furnish.v1.json"
PAINT_OUT = HERE.parents[2] / "packages/render/src/station-furnish/paints.json"
FACE, BODY, STEP = 0.165, 0.35, 0.125
TREE_HIGH = 9
PLAN_SIZE = {"armoury-crate": (1.4, 0.9, 1.1), "kiosk-shop": (3, 3, 2.8), "map-kiosk": (0.8, 0.8, 2), "drone-dock": (1.6, 1.6, 1.2)}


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
        if v["kind"] == "void" and v["deck"] == ROOMS[room]["deck"]:
            a = v["rect"]
            out.append(box(a[0] - x0, a[1] - y0, a[2] - x0, a[3] - y0, 1, (0, 0), 0))
    return out


def shafts(room):
    r = ROOMS[room]
    x0, y0, x1, y1 = r["rect"]
    for link in PLAN["links"]:
        a = link["rect"]
        if any(s["deck"] == r["deck"] for s in link["stops"]) and a[0] < x1 and a[2] > x0 and a[1] < y1 and a[3] > y0:
            yield link["id"], (a[0] - x0, a[1] - y0, a[2] - x0, a[3] - y0)


def walk(room, boxes, uses):
    """Problems of a room for people on foot."""
    r = ROOMS[room]
    x0, y0, x1, y1 = r["rect"]
    w, d = x1 - x0, y1 - y0
    nx, ny = int(w / STEP), int(d / STEP)
    edge = FACE + BODY
    free = lambda x, y: edge < x < w - edge and edge < y < d - edge and not hits(boxes, x, y, BODY)
    grid = bytearray(nx * ny)
    for j in range(ny):
        for i in range(nx):
            grid[j * nx + i] = free((i + 0.5) * STEP, (j + 0.5) * STEP)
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


def check(room, placed, facts):
    r = ROOMS[room]
    w, d = r["rect"][2] - r["rect"][0], r["rect"][3] - r["rect"][1]
    mine, plan = obstacles(placed, facts), of_plan(room)
    bad = []
    for cx, cy, hw, hd, c, s, _ in mine:
        ex, ey = hw * abs(c) + hd * abs(s), hw * abs(s) + hd * abs(c)
        if cx - ex < FACE - 0.06 or cy - ey < FACE - 0.06 or cx + ex > w - FACE + 0.06 or cy + ey > d - FACE + 0.06:
            bad.append(f"a box stands in the wall at {cx:.1f},{cy:.1f}")
        for px, py, pw, pd, pc, ps, high in plan:
            if high == TREE_HIGH and cx - ex > px - pw and cx + ex < px + pw and cy - ey > py - pd and cy + ey < py + pd:
                continue  # what grows in the plan's planter
            if abs(cx - px) < ex + pw * abs(pc) + pd * abs(ps) + 0.03 and abs(cy - py) < ey + pw * abs(ps) + pd * abs(pc) + 0.03:
                bad.append(f"a box stands on a fixture of the plan at {px:.1f},{py:.1f}")
        for name, (a, b, e, f) in shafts(room):
            m = 0.05 if "hoist" in name else 0.9  # a hoist needs one free side, stairs and lifts all
            if cx + ex > a - m and cx - ex < e + m and cy + ey > b - m and cy - ey < f + m:
                bad.append(f"a box stands at {name} ({cx:.1f},{cy:.1f})")
    for b in PLAN["berths"]:
        if b["room"] == room and b["kind"] != "bay":
            x, y = b["at"][0] - r["rect"][0] - 1.5 * b["normal"][0], b["at"][1] - r["rect"][1] - 1.5 * b["normal"][1]
            if hits(mine, x, y, 1.4):
                bad.append(f"furniture stands in front of berth {b['id']} at {x:.1f},{y:.1f}")
    for route in PLAN["routes"]:
        if route["deck"] != r["deck"]:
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
            open_ = any(o["kind"] == "counter" and room in (o["a"], o["b"]) and abs(x + ux + r["rect"][0] - o["at"][0]) < o["width"] / 2 and abs(y + uy + r["rect"][1] - o["at"][1]) < 0.5
                        for o in PLAN["doors"])
            if z < 0.3 and not open_:
                uses.append((piece, u["kind"], x + ux, y + uy))
    return bad + walk(room, mine + plan, uses)


def main():
    argv = sys.argv[1:]
    facts = {p["id"]: p for p in rooms.FACTS}
    only = [a for a in argv if a in rooms.SCENES]
    out, blocks, faults, total = {}, {}, 0, 0
    num = lambda v: round(v, 3) + 0.0
    for scene, make in rooms.SCENES.items():
        if only and scene not in only:
            continue
        room = make()
        placed = resolve(room.rows, facts)
        drawn = [(p, q) for p, q in zip(room.rows, placed) if not p.get("plan")]
        bad = check(room.id, [q for p, q in drawn], facts)
        faults += len(bad)
        for line in dict.fromkeys(bad):
            print(f"  {room.id}: {line}")
        x0, y0 = ROOMS[room.id]["rect"][:2]
        rows = [[q[0], num(q[1] + x0), num(q[2] + y0), num(q[3]), num(q[4] % 360)] + ([q[5]] if q[5] != "faction" else []) for _, q in drawn]
        assert room.id not in out, room.id
        out[room.id] = rows
        blocks[room.id] = [[num(b[0] + x0), num(b[1] + y0), num(2 * b[2]), num(2 * b[3]), num(b[6])] + ([num(t % 180)] if t % 180 else [])
                           for b, t in boxes_with_turn([q for _, q in drawn], facts)]
        tri = sum(facts[q[0]]["lod0"]["triangles"] for q in placed)
        far = sum(facts[q[0]].get("lod1", facts[q[0]]["lod0"])["triangles"] for q in placed)
        total += tri
        print(f"{room.id:10} {len(placed):4} pieces {tri:7} triangles near {far:7} far {len(blocks[room.id]):4} boxes {'ok' if not bad else str(len(bad)) + ' FAULTS'}")
    head = dict(schema="sidereal.station-furnish/1", plan=PLAN["id"], revision=PLAN["revision"])
    text = "{\n" + "".join(f'  "{k}": {json.dumps(v)},\n' for k, v in head.items())
    block = lambda name, rows: f'  "{name}": {{\n' + ",\n".join(f'    "{k}": [\n      ' + ",\n      ".join(json.dumps(r) for r in v) + "\n    ]" if v else f'    "{k}": []' for k, v in rows.items()) + "\n  }"
    text += block("rooms", out) + ",\n" + block("blockers", blocks) + "\n}\n"
    print(len(out), "rooms", total, "triangles", faults, "faults")
    if only or "FURNISH_PIECES" in os.environ:
        return
    if faults:
        raise SystemExit(1)
    worn = {row[5] for rows in out.values() for row in rows if len(row) > 5} | {k for k in paints.PAINTS if k.startswith("crate:")} | {"fit:warm"}
    names = [k for k in paints.PINNED if k != "lamp"] + sorted(worn - set(paints.PINNED))
    table = json.dumps(dict(schema="sidereal.station-paints/1", fixed=paints.tables(names)), indent=2)
    table = re.sub(r"\[\s+([^\[\]]+?)\s+\]", lambda m: "[" + re.sub(r",\s+", ", ", m[1]) + "]", table) + "\n"
    for path, new in ((OUT, text), (PAINT_OUT, table)):
        if "--check" not in argv:
            path.write_text(new)
        elif path.read_text() != new:
            raise SystemExit(f"{path.name} does not match its source: run dress.py")


def boxes_with_turn(placed, facts):
    for q in placed:
        for b in obstacles([q], facts):
            yield b, round(q[4], 3)


if __name__ == "__main__":
    main()
