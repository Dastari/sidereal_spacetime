"""What stands round a station that was built into a rock (`outpost.py`): the pit with its belt and crusher, tunnels, the
fallen shaft, and the tanks, masts, pipes and lamps that were bolted on. Called by dress.py; the rows are in the frame of
the station. The stone comes from `rock` in the plan (packages/render/src/mining/look/works.ts).

Nothing may stand where a ship flies: outside the outline of the wings and the rock it stays under LOW."""

from math import atan2, cos, degrees, hypot, radians, sin
from random import Random

LOW = -10.8  # what stands beside a wall is no higher than 2.7 m over this; ships hang 5 m under the dock deck
ROOF_DROP = 0.5
EDGE = 0.55  # the edge of a roof stands so much above it (station_kit/facade.py)
WALL_M = 1.4  # a wall is as thick as this outside a room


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


def rows(plan):
    """Where everything stands, by hand for this plan; heights are measured from the main deck. The stone itself comes
    from the plan (`rock`), and so do the level places in it: what stands on one names its height."""
    site, q = Site(plan), Random(f"{plan['id']}-{plan['revision']}-outside")
    out = []
    flats = {tuple(f[:2]): f[3] for f in plan["rock"]["flats"]}

    def on(wing, piece, x, y, turn=0.0, z=None, k=1.0, sink=0.0):
        """On the roof of a wing, or at a height."""
        at = site.out(wing, x, y)
        up = site.roof(wing, x, y) if z is None else z
        assert up is not None, (piece, wing, x, y, "no roof there")
        out.append([f"outpost.{piece}", *at, up - sink, site.wings[wing]["angleDeg"] + turn, k])

    def ground(piece, x, y, turn=0.0, z=0.0, k=1.0):
        """In the rock, metres of the station."""
        out.append([f"outpost.{piece}", x, y, z, turn, k])

    def towards(a, b):
        """The turn that makes the front (-Y) of a piece at `a` look to `b`."""
        return degrees(atan2(b[1] - a[1], b[0] - a[0])) + 90

    # The mast is what one looks for from far away: it stands in the rock beside the hall.
    ground("tower", 41, 21.5, 0, flats[41, 21.5])
    # The pit: a belt climbs out of it to the crusher, a tunnel opens on a bench.
    foot, mouth = (24.2, -43.0), (22.0, -12.9)
    ground("conveyor.30", *foot, degrees(atan2(mouth[1] - foot[1], mouth[0] - foot[0])), -12.7)
    ground("crusher.house", 22, -12.5, 0, flats[22, -12.5])
    for cut in plan["rock"]["cuts"]:
        if "end" not in cut:
            ground("portal", *cut["a"], towards(cut["a"], cut["b"]), cut["z"])
    ground("rubble", 27, -53, 20, -13.2)
    ground("rubble", 32.5, -44, 200, -13.2, 0.8)
    ground("flood.warm", 33.5, -50.5, 50, -13.1)
    ground("rig", 47, -70, 170, flats[47, -68], 0.95)
    ground("flood.dead", 50.6, -65.6, 100, flats[47, -68])
    # The old shaft fell in, and people still go down there.
    ground("shaft.fallen", -20, -46, 25, flats[-20, -46])
    ground("cabins", -31.6, -50.4, 120, flats[-34, -52], 0.8)
    ground("flood.green", -10.8, -41.2, 210, flats[-20, -46])
    ground("silo", -46.6, -47.4, 0, flats[-45, -46] - 1.5)
    ground("silo", -42.2, -45.0, 60, flats[-45, -46] - 2.4)
    ground("dome", 56, 24, 10, flats[56, 24], 1.05)
    ground("flood", 60.4, 20.8, 60, flats[56, 24])
    # Works on the roofs: tanks over the pumps, cabins over the cabins.
    on("core", "tank", 39.0, 26.0)
    on("core", "tank", 39.0, 29.9, 180)
    on("core", "aerials", 14.0, 13.6)
    on("core", "patch.a", 21.5, 28.5, 0, None)
    on("core", "tarp", 27.5, 2.0, 12)
    on("core", "patch.c", 17.5, -1.5, 90)
    on("west", "cabins", 11.2, 13.0, 0)
    on("west", "pipe.8", 11.0, 1.4, 0)
    on("west", "aerials", 4.0, 13.0, 30)
    on("west", "patch.c", 17.6, 5.0, 0)
    on("east", "tank", 16.0, 10.0)
    on("east", "pipe.8", 6.0, 2.0, 0)
    on("east", "pipe.8", 14.0, 2.0, 0)
    on("east", "patch.b", 12.5, -7.5, 0)

    # Two pads that nobody would take for each other. The first lies half in the hill, the second hangs over the void.
    print_z = lambda wing: site.roof(wing, 4, 4) + 1.03
    edge = [(x, y) for y in (-0.6, 40.6) for x in range(2, 52, 4)] + [(52.6, y) for y in range(4, 40, 4)]
    under = plan["rock"]["covers"]
    for wing, dead in (("pad", (5, 9, 17, 18)), ("east-pad", (2, 3, 7, 11, 12, 13, 16, 20, 24, 25, 29, 31))):
        for n, (x, y) in enumerate(edge, 1):
            at = site.out(wing, x, y)
            if all(hypot(at[0] - cx, at[1] - cy) > r + 0.6 for cx, cy, r, _ in under):
                on(wing, "lamp.dead" if n in dead else "lamp.red", x, y, 0, z=site.roof(wing, 4, 4) + EDGE)
        on(wing, "scars", 26, 20, 0, z=print_z(wing))
        on(wing, "scorch", 0.2, 20, -90, z=print_z(wing) - 0.02)
    on("pad", "paint.ours", 9.0, 20.0, 90, z=print_z("pad") + 0.02)
    on("pad", "flood.red", 53.3, 21.0, 262)
    on("pad", "cabins", 59.5, 21.5, 0, k=0.9)
    on("pad", "patch.c", 45.5, 21.0, 0, z=print_z("pad"))
    on("east-pad", "paint.pay", 9.0, 20.0, 270, z=print_z("east-pad") + 0.02)
    on("east-pad", "patch.a", 20.0, 6.0, 0, z=print_z("east-pad"))
    on("east-pad", "patch.b", 45.6, 10.5, 0, z=print_z("east-pad"))
    on("east-pad", "patch.a", 34.0, 34.4, 180, z=print_z("east-pad"))
    on("east-pad", "patch.c", 46.5, 30.0, 90, z=print_z("east-pad"))
    on("east-pad", "tarp", 20.5, 34.0, -8, z=print_z("east-pad"))
    on("east-pad", "flood.warm", 53.3, 24.6, 262)
    on("east-pad", "flood.dead", 53.3, 15.4, 280)
    on("east-pad", "tank", 60.0, 23.4, 0)
    on("east-pad", "aerials", 63.4, 16.0, 0)
    side = {-1: -1.0 - WALL_M / 2, 1: 41.0 + WALL_M / 2}
    top = site.roof("east-pad", 4, 4) + EDGE
    on("east-pad", "hoses", 13.0, side[-1], 0, z=top)
    on("east-pad", "hoses", 40.0, side[-1], 0, z=top)
    on("east-pad", "hoses", 28.0, side[1], 180, z=top)
    # The trusses that carry it start in the hill.
    on("east-pad", "truss.28", 53.0, side[-1] - 1.6, 180, z=LOW)
    on("east-pad", "truss.28", 53.0, side[1] + 1.6, 180, z=LOW)
    # Somebody's ship is moored beside it, for its parts.
    on("east-pad", "wreck", 24.0, side[1] + 11.0, 8, z=LOW - 2.6, k=1.0)
    for x in (20.4, 27.2):
        on("east-pad", "boom", x, side[1], 180, z=LOW - 1.2)
    # Half a freighter lies where it struck, on a bench of the pit.
    ground("wreck", 11, -62.5, 200, -9.6, 0.95)

    # Loose stone that keeps the rock company, clear of every way for ships.
    drift = []
    for x, y in grid(site, 11, 30):
        x, y = x + q.uniform(-5, 5), y + q.uniform(-5, 5)
        if 5 < site.far(x, y) < 28 and site.free(x, y) > 0 and q.random() < 0.3:
            drift.append([f"outpost.shard.{q.choice('abc')}", x, y, q.uniform(-13, -8.5), q.uniform(0, 360), q.uniform(0.7, 1.8)])
    tidy = lambda many: [[r[0], *(round(v, 2) for v in r[1:4]), round(r[4] % 360), round(r[5], 2)] for r in many]
    return dict(outside=tidy(out), drift=tidy(drift))


PLANS = {"nelcynda": rows}
