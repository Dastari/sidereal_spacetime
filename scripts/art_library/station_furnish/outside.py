"""What stands round a station that was built into a rock (`outpost.py`): the pit with its belt and crusher, tunnels, the
fallen shaft, and the tanks, masts, pipes and lamps that were bolted on. Called by dress.py; the rows are in the frame of
the station. The stone comes from `rock` in the plan (packages/render/src/mining/look/works.ts).

Nothing may stand where a ship flies: outside the outline of the wings and the rock it stays under LOW."""

import json
import re
from math import atan2, cos, degrees, hypot, radians, sin
from pathlib import Path
from random import Random

LOW = -10.8  # what stands beside a wall is no higher than 2.7 m over this; ships hang 5 m under the dock deck
# What the game draws the roofs with; a guess of our own once sank everything on them by 0.4 m.
ROOF_DROP = float(re.search(r"ROOF_DROP_M = ([\d.]+)", (Path(__file__).parents[3] / "packages/render/src/station/layout.ts").read_text())[1])
EDGE = 0.15  # the edge of a roof stands so much above it (station_kit/facade.py)
WALL_M = 1.4  # a wall is as thick as this outside a room
FOOT = -15.4  # the lowest band of the walls of a pad
PLATE = 0.23  # the plates of a hangar roof lie so high over its deck
DRIFT_M = 3.5  # loose stone sways (scenery.ts) and is up to 2 m wide: so far it keeps from everything
FLATS = ("lamp", "scars")  # they lie on what is there already
PAINTED = ("paint", "scorch")  # flat, but no fan stands on them
SERVICES = lambda plan: json.loads((Path(__file__).parents[3] / f"packages/content/src/station-{plan['id']}-services.v1.json").read_text())["equipment"]
BOUNDS = {p["id"]: p["bounds"] for p in json.loads(Path(__file__).with_name("pieces.json").read_text())["pieces"]}


class Site:
    def __init__(self, plan):
        self.plan = plan
        self.wings = {w["id"]: w for w in plan["wings"]}
        self.rooms = [r for r in plan["rooms"]]

    def out(self, wing, x, y):
        w = self.wings[wing]
        a = radians(w["angleDeg"])
        return w["origin"][0] + x * cos(a) - y * sin(a), w["origin"][1] + x * sin(a) + y * cos(a)

    def into(self, wing, x, y):
        w = self.wings[wing]
        a = radians(w["angleDeg"])
        x, y = x - w["origin"][0], y - w["origin"][1]
        return x * cos(a) + y * sin(a), y * cos(a) - x * sin(a)

    def far(self, x, y, rooms=None):
        """Metres to the nearest room, 0 inside one."""
        best = 1e9
        for r in rooms or self.rooms:
            u, v = self.into(r["wing"], x, y)
            x0, y0, x1, y1 = r["rect"]
            best = min(best, hypot(max(x0 - u, 0, u - x1), max(y0 - v, 0, v - y1)))
        return best

    def roof(self, wing, x, y):
        """Height of the roof over a point of a wing."""
        tops = [r["deck"] + (r.get("storeys", 1) if r["kind"] != "void" else 1) - 1 for r in self.rooms
                if r["wing"] == wing and r["rect"][0] < x < r["rect"][2] and r["rect"][1] < y < r["rect"][3]]
        return (max(tops) - 2) * self.plan["deckPitchM"] + self.plan["deckPitchM"] - ROOF_DROP if tops else None

    def under(self, wing, x, y):
        """The room whose roof lies there."""
        return max((r for r in self.rooms if r["wing"] == wing and r["kind"] != "void" and r["rect"][0] < x < r["rect"][2]
                    and r["rect"][1] < y < r["rect"][3]), key=lambda r: r["deck"] + r.get("storeys", 1))["id"]

    def free(self, x, y):
        """Metres to where a ship flies: in front of a pad, at a collar, on a lane."""
        best = 1e9
        for b in self.plan["berths"]:
            u, v = self.into(b["wing"], x, y)
            (ax, ay), (nx, ny) = b["at"], b["normal"]
            ahead, side = (u - ax) * nx + (v - ay) * ny, abs((v - ay) * nx - (u - ax) * ny)
            if ahead > -1:
                best = min(best, max(0, side - 24))
        return best


def grid(site, step, reach):
    xs = [site.out(w["id"], x, y) for w in site.plan["wings"] for x in w["bounds"][::2] for y in w["bounds"][1::2]]
    x0, x1 = min(x for x, _ in xs) - reach, max(x for x, _ in xs) + reach
    y0, y1 = min(y for _, y in xs) - reach, max(y for _, y in xs) + reach
    for j in range(int((y1 - y0) / step) + 1):
        for i in range(int((x1 - x0) / step) + 1):
            yield x0 + (i + 0.5 * (j % 2)) * step, y0 + j * step


def refuse(site, plan, roofs):
    """No thing on a roof stands in the stone that lies there or over the edge, and no two in one place. What lies flat
    on the plates may lie over something else that is flat."""
    faults = []
    for wing in site.wings:
        own = [r for r in site.rooms if r["wing"] == wing]
        solid = [(r["id"], q) for r in own for q in roofs.get(r["id"], [])]
        # The radiators, tanks and aerials that work stand there too.
        for e in SERVICES(plan):
            if e.get("mount") == "roof" and e["wing"] == wing:
                (x, y), (w, d, _) = e["at"], e["size"]
                w, d = (d, w) if e["quarterTurns"] % 2 else (w, d)
                solid.append((e["id"], [x - w / 2, y - d / 2, x + w / 2, y + d / 2]))
        for i, (room, (x0, y0, x1, y1)) in enumerate(solid):
            for cx, cy, r, _ in plan["rock"]["covers"]:
                u, v = site.into(wing, cx, cy)
                if hypot(max(x0 - u, 0, u - x1), max(y0 - v, 0, v - y1)) < r:
                    faults.append((room, "stone", (x0, y0, x1, y1), (round(u, 1), round(v, 1), r)))
            for x in (x0, x1):
                for y in (y0, y1):
                    if site.roof(wing, x, y) is None:
                        faults.append((room, "over the edge", (x, y)))
            for other, (a0, b0, a1, b1) in solid[i + 1:]:
                if min(x1, a1) - max(x0, a0) > 0.05 and min(y1, b1) - max(y0, b0) > 0.05:
                    faults.append((room, "two in one place", (x0, y0, x1, y1), other, (a0, b0, a1, b1)))
    assert not faults, "\n".join(map(str, faults))


def stairs(site, on):
    """A stair may come up beside the room it leads to: then its head is a hole in the wall over the roof below."""
    for link in site.plan["links"]:
        top = max(link["stops"], key=lambda s: s["deck"])
        room = next(r for r in site.rooms if r["id"] == top["room"])
        x0, y0, x1, y1 = link["rect"]
        if link["kind"] != "stair" or y0 < room["rect"][3] - 0.01:
            continue
        assert (link["up"], link["exit"]) == ("w", "s"), (link["id"], "the house fits a stair that goes up to -X and out to -Y")
        on(link["wing"], "stairhouse", x0 + link["landing"], y0 + 0.01, 180)


def rows(plan):
    """Where everything stands, by hand for this plan; heights are measured from the main deck. The stone itself comes
    from the plan (`rock`), and so do the level places in it: what stands on one names its height."""
    site, q = Site(plan), Random(f"{plan['id']}-{plan['revision']}-outside")
    out, roofs, solid = [], {}, {}
    flats = {tuple(f[:2]): f[3] for f in plan["rock"]["flats"]}

    def on(wing, piece, x, y, turn=0.0, z=None, k=1.0, sink=0.0):
        """On the roof of a wing, or at a height."""
        at = site.out(wing, x, y)
        up = site.roof(wing, x, y) if z is None else z
        assert up is not None, (piece, wing, x, y, "no roof there")
        out.append([f"outpost.{piece}", *at, up - sink, site.wings[wing]["angleDeg"] + turn, k])
        # No fan and no pipe of the roof itself stands where this lies.
        top = site.roof(wing, x, y)
        if top is not None and top <= up < top + 1 and not piece.startswith(FLATS):
            (x0, y0, _), (x1, y1, _) = BOUNDS[f"outpost.{piece}"]
            c, s = cos(radians(turn)) * k, sin(radians(turn)) * k
            at = [(x + u * c - v * s, y + u * s + v * c) for u in (x0, x1) for v in (y0, y1)]
            rect = [round(f(q[i] for q in at), 2) for f in (min, max) for i in (0, 1)]
            for table in (roofs,) if piece.startswith(PAINTED) else (roofs, solid):
                table.setdefault(site.under(wing, x, y), []).append(rect)

    def ground(piece, x, y, turn=0.0, z=0.0, k=1.0):
        """In the rock, metres of the station."""
        out.append([f"outpost.{piece}", x, y, z, turn, k])

    def towards(a, b):
        """The turn that makes the front (-Y) of a piece at `a` look to `b`."""
        return degrees(atan2(b[1] - a[1], b[0] - a[0])) + 90

    # The mast is what one looks for from far away: it stands in the rock beside the pump room.
    ground("tower", 48.4, 25.8, 0, flats[48.4, 25.8])
    # The pit: a belt climbs out of it to the crusher, a tunnel opens on a bench.
    foot, mouth = (24.2, -43.0), (22.0, -12.9)
    ground("conveyor.30", *foot, degrees(atan2(mouth[1] - foot[1], mouth[0] - foot[0])), -12.7)
    ground("crusher.house", 22, -12.5, 0, flats[22, -12.5])
    for cut in plan["rock"]["cuts"]:
        if "end" not in cut:
            ground("portal", *cut["a"], towards(cut["a"], cut["b"]), cut["z"])
    floor = flats[31, -52]
    ground("rubble", 29.6, -53.4, 20, floor)
    ground("rubble", 35.6, -49.6, 200, floor, 0.8)
    ground("flood.warm", 31.0, -47.4, 50, floor)
    ground("rig", 47, -70, 170, flats[47, -68], 0.95)
    ground("flood.dead", 50.6, -65.6, 100, flats[47, -68])
    # The old shaft fell in, and people still go down there.
    ground("shaft.fallen", -20, -46, 25, flats[-20, -46])
    ground("cabins", -36.6, -53.6, 120, flats[-36.6, -53.6], 0.8)
    ground("flood.green", -9.7, -40.6, 210, flats[-20, -46])
    ground("silo", -46.6, -47.4, 0, flats[-45, -46] - 1.5)
    ground("silo", -42.2, -45.0, 60, flats[-45, -46] - 2.4)
    ground("dome", 56, 24, 10, flats[56, 24], 1.05)
    ground("flood", 60.4, 20.8, 60, flats[56, 24])
    # Works on the roofs: tanks over the pumps, cabins over the cabins.
    on("core", "tank", 39.1, 26.6, k=0.8)
    on("core", "tank", 39.1, 29.4, 180, k=0.8)
    on("core", "aerials", 14.0, 13.6)
    stairs(site, on)
    on("core", "tarp", 26.15, 2.0, 4)
    on("core", "patch.c", 19.6, -1.5, 90)
    on("west", "cabins", 11.2, 9.8, 0)
    on("west", "pipe.8", 9.4, 1.4, 0)
    on("west", "aerials", 4.7, 10.6, 30)
    on("west", "patch.c", 4.2, 5.2, 0)
    on("east", "tank", 19.4, -2.9)
    on("east", "pipe.8", 6.0, 2.0, 0)
    on("east", "pipe.8", 14.0, 2.0, 0)
    on("east", "patch.b", 18.6, -7.75, 90)

    # Two pads that nobody would take for each other. The first lies half in the hill, the second hangs over the void.
    print_z = lambda wing: site.roof(wing, 4, 4) + 0.63
    edge = [(x, y) for y in (-0.6, 40.6) for x in range(2, 52, 4)] + [(52.6, y) for y in range(4, 40, 4)]
    under = plan["rock"]["covers"]
    for wing, dead in (("pad", (5, 9, 17, 18)), ("east-pad", (2, 3, 7, 11, 12, 13, 16, 20, 24, 25, 29, 31))):
        for n, (x, y) in enumerate(edge, 1):
            at = site.out(wing, x, y)
            if all(hypot(at[0] - cx, at[1] - cy) > r + 0.6 for cx, cy, r, _ in under):
                on(wing, "lamp.dead" if n in dead else "lamp.red", x, y, 0, z=site.roof(wing, 4, 4) + EDGE)
        on(wing, "scars", 26, 20, 0, z=print_z(wing))
        on(wing, "scorch", 0.2, 20, -90, z=site.roof(wing, 4, 4) + PLATE + 0.04)
    plate = lambda wing: site.roof(wing, 4, 4) + PLATE
    on("pad", "paint.ours", 7.2, 20.0, 90, z=plate("pad") + 0.08)
    on("pad", "patch.c", 45.5, 21.0, 0, z=plate("pad"))
    on("east-pad", "paint.pay", 7.6, 20.0, 270, z=plate("east-pad") + 0.08)
    on("east-pad", "patch.a", 28.6, 5.8, 0, z=plate("east-pad"))
    on("east-pad", "patch.b", 45.6, 10.5, 0, z=plate("east-pad"))
    on("east-pad", "patch.a", 43.6, 35.1, 180, z=plate("east-pad"))
    on("east-pad", "patch.c", 46.5, 22.0, 90, z=plate("east-pad"))
    on("east-pad", "tarp", 8.6, 34.0, -8, z=plate("east-pad"))
    on("east-pad", "flood.warm", 53.2, 25.0, 262)
    on("east-pad", "flood.dead", 53.3, 15.4, 280)
    on("east-pad", "tank", 55.7, 20.0, 90)
    side = {-1: -1.0 - WALL_M / 2, 1: 41.0 + WALL_M / 2}
    top = site.roof("east-pad", 4, 4) + EDGE
    on("east-pad", "hoses", 19.0, side[-1], 0, z=top)  # clear of the painted number
    on("east-pad", "hoses", 40.0, side[-1], 0, z=top)
    on("east-pad", "hoses", 28.0, side[1], 180, z=top)
    # The trusses that carry it start in the hill.
    on("east-pad", "truss.28", 53.0, side[-1] - 1.3, 180, z=FOOT, k=0.8)  # it ends before the lamp box under the pad
    on("east-pad", "truss.28", 53.0, side[1] + 1.3, 180, z=FOOT, k=0.8)
    # Somebody's ship is moored beside it, for its parts.
    on("east-pad", "wreck", 24.0, side[1] + 11.0, 8, z=LOW - 2.6, k=1.0)
    for x in (20.4, 27.2):
        on("east-pad", "boom", x, side[1], 180, z=LOW - 1.2)
    # Half a freighter lies where it struck, on the floor of the pit.
    ground("wreck", 23, -61, 200, flats[23, -61] - 0.6, 0.95)

    refuse(site, plan, solid)
    # No fan of the roof itself looks out of the stone that lies there.
    for cx, cy, r, _ in plan["rock"]["covers"]:
        for room in site.rooms:
            u, v = site.into(room["wing"], cx, cy)
            x0, y0, x1, y1 = room["rect"]
            box = [max(x0, u - r), max(y0, v - r), min(x1, u + r), min(y1, v + r)]
            if room["kind"] != "void" and box[0] < box[2] and box[1] < box[3]:
                x, y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
                if site.under(room["wing"], x, y) == room["id"]:
                    roofs.setdefault(room["id"], []).append([round(q, 2) for q in box])

    # Loose stone that keeps the rock company, clear of every way for ships.
    drift = []
    for x, y in grid(site, 11, 30):
        x, y = x + q.uniform(-5, 5), y + q.uniform(-5, 5)
        clear = min(hypot(r[1] - x, r[2] - y) - max(hypot(*c) for c in (BOUNDS[r[0]][0][:2], BOUNDS[r[0]][1][:2])) for r in out)
        if 7 < site.far(x, y) < 28 and site.free(x, y) > 0 and clear > DRIFT_M and q.random() < 0.3:
            drift.append([f"outpost.shard.{q.choice('abc')}", x, y, q.uniform(-13, -8.5), q.uniform(0, 360), q.uniform(0.7, 1.8)])
    tidy = lambda many: [[r[0], *(round(v, 2) for v in r[1:4]), round(r[4] % 360), round(r[5], 2)] for r in many]
    return dict(outside=tidy(out), drift=tidy(drift), roofs=roofs)


PLANS = {"nelcynda": rows}
