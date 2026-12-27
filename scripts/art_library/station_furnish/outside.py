"""What stands round a station that was built into a rock (`outpost.py`): stone under and between its wings, and the
tanks, masts, pipes and lamps that were bolted on. Called by dress.py; the rows are in the frame of the station.

No stone may lie where a ship flies: outside the outline of the wings it stays under DEEP, and only in notches too
narrow for a ship, or inside the outline where there is no room, it stands higher."""

from math import atan2, cos, degrees, hypot, pi, radians, sin
from random import Random

DEEP = -8.0  # top of the stone beside a wall; ships hang 5 m under the dock deck
NOTCH_M = 7.0  # a ship needs twice this between two walls
ROOF_DROP = 0.5
EDGE = 0.55  # the edge of a roof stands so much above it (station_kit/facade.py)
WALL_M = 1.4  # a wall is as thick as this outside a room
HALF = {"a": (6, 5), "b": (7.5, 4.5), "c": (5, 5), "d": (9, 7), "e": (4, 3.4)}
TALL = {"a": 10, "b": 8, "c": 13, "d": 10, "e": 6}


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


def notch(site, x, y):
    """Can no ship come here? The outline of a wing is closed to them, and so is a gap too narrow for one: every
    circle of NOTCH_M that holds this point touches a wall."""
    for w in site.plan["wings"]:
        u, v = site.into(w["id"], x, y)
        x0, y0, x1, y1 = w["bounds"]
        if x0 + 2 < u < x1 - 2 and y0 + 2 < v < y1 - 2:
            return True
    for k in range(24):
        for r in (0, NOTCH_M * 0.5, NOTCH_M * 0.97):
            a = 2 * pi * k / 24
            if site.far(x + r * cos(a), y + r * sin(a)) > NOTCH_M:
                return False
    return True


def stones(site, q):
    out = []
    height = lambda r: ((r["deck"] - 2) * 5, (r["deck"] - 2 + r.get("storeys", 1)) * 5)

    def put(kind, x, y, top, k):
        """No stone comes through a wall: it shrinks, or stays away."""
        for _ in range(6):
            low = top - TALL[kind] * k
            near = [r for r in site.rooms if height(r)[0] - 3 < top and height(r)[1] > low]
            if not near or HALF[kind][0] * k * 0.92 < site.far(x, y, near) + WALL_M:
                break
            k *= 0.82
        else:
            return
        out.append([f"outpost.rock.{kind}", x, y, top - TALL[kind] * k, q.uniform(0, 360), k])

    # The body: large stones deep down, further out the deeper.
    for x, y in grid(site, 12, 36):
        x, y = x + q.uniform(-3, 3), y + q.uniform(-3, 3)
        d = site.far(x, y)
        if d > 34 or q.random() < (d - 20) / 24:
            continue
        kind, k = q.choice("aabdd"), q.uniform(1.6, 2.3)
        # Under a hangar it lies lower still.
        hangar = min([99.0] + [site.far(x, y, [r]) for r in site.rooms if r["deck"] < 0])
        put(kind, x, y, -19 - q.uniform(0, 3) if hangar < 4 else DEEP - 1.5 - d * 0.45 - q.uniform(0, 4), k)
    # A broken edge close to the walls.
    for x, y in grid(site, 7.5, 9):
        x, y = x + q.uniform(-2, 2), y + q.uniform(-2, 2)
        d = site.far(x, y)
        if 1.0 < d < 9 and q.random() < 0.75:
            put(q.choice("abce"), x, y, DEEP - q.uniform(0, 3.5) - d * 0.2, q.uniform(0.7, 1.15))
    # Notches between the wings are full of it, nearly up to the roofs.
    for x, y in grid(site, 5, 4):
        x, y = x + q.uniform(-1.2, 1.2), y + q.uniform(-1.2, 1.2)
        d = site.far(x, y)
        if d > 1.2 and notch(site, x, y):
            kind = q.choice("aceb")
            put(kind, x, y, q.uniform(0.5, 5.5), 1.0)
    return out


def rows(plan):
    """Where everything stands, by hand for this plan; heights are measured from the main deck."""
    site, q = Site(plan), Random(f"{plan['id']}-{plan['revision']}-outside")
    out = stones(site, q)

    def on(wing, piece, x, y, turn=0.0, z=None, k=1.0, sink=0.0):
        """On the roof of a wing, or at a height."""
        at = site.out(wing, x, y)
        up = site.roof(wing, x, y) if z is None else z
        assert up is not None, (piece, wing, x, y, "no roof there")
        out.append([f"outpost.{piece}", *at, up - sink, site.wings[wing]["angleDeg"] + turn, k])

    # The mast is what one looks for from far away: it stands in the rock beside the hall.
    on("core", "tower", 37.5, 18.2, z=1.5)
    # Stone that comes over the edges of the old halls.
    for wing, x, y, kind, k, sink in (("core", 10.8, 9.5, "e", 0.62, 1.6), ("core", 31.0, 8.6, "e", 0.7, 1.6), ("core", 11.0, 24.6, "e", 0.6, 1.4),
                                      ("core", 43.0, 24.2, "e", 0.66, 1.6), ("core", 14.0, 7.0, "e", 0.6, 1.6), ("west", 2.9, 9.4, "e", 0.7, 1.7), ("west", 20.0, 15.2, "e", 0.75, 1.7),
                                      ("east", 3.0, 11.2, "e", 0.7, 1.6), ("east", 24.2, -13.0, "e", 0.7, 1.7), ("east", 8.2, -13.2, "e", 0.55, 1.4)):
        on(wing, f"rock.{kind}", x, y, q.uniform(0, 360), None, k, sink * 1.5)
    # Works on the roofs: tanks over the pumps, silos over the breakers, cabins over the cabins.
    on("core", "tank", 39.0, 26.0)
    on("core", "tank", 39.0, 29.9, 180)
    on("core", "silo", 41.6, 20.6, 20, z=-3.0)
    on("core", "dome", 27.0, 12.2)
    on("core", "aerials", 14.0, 13.6)
    on("core", "silo", 33.4, -1.0, 0, z=-3.2)
    on("core", "silo", 33.6, 4.2, 40, z=-2.4)
    on("core", "pipe.up", 22.0, -8.2, 0, z=-4.5)
    on("core", "pipe.up", 19.4, -8.4, 0, z=-5.0)
    on("core", "cabins", 38.4, 10.2, -8, z=-1.4)
    on("west", "cabins", 11.2, 13.0, 0)
    on("west", "pipe.8", 11.0, 1.4, 0)
    on("west", "aerials", 4.0, 13.0, 30)
    on("east", "tank", 16.0, 10.0)
    on("east", "pipe.8", 6.0, 2.0, 0)
    on("east", "pipe.8", 14.0, 2.0, 0)
    on("east", "silo", 3.4, -4.0, 0, k=0.62)
    # Half a freighter lies where it struck, on the stone south of the halls.
    on("core", "wreck", 4.0, -12.0, -28, z=DEEP - 1.0, k=1.15)
    # Pads: red lamps along the edges, on the second one every fourth is burnt out; one cold floodlight each.
    for wing, bad in (("pad", 0), ("east-pad", 4)):
        n = 0
        edge = [(x, y) for y in (-0.6, 40.6) for x in range(2, 52, 4)] + [(x, y) for x in (52.6,) for y in range(4, 40, 4)]
        for x, y in edge:
            n += 1
            dead = n % bad == 0 if bad else n in (5, 17)
            on(wing, "lamp.dead" if dead else "lamp.red", x, y, 0, z=site.roof(wing, 4, 4) + EDGE)
        on(wing, "scars", 26, 20, 0, z=site.roof(wing, 4, 4) + 1.03)
        on(wing, "flood", 53.3, 24.6, 262)
        on(wing, "cabins", 59.5, 6.5, 0, z=-1.5, k=0.95)
        on(wing, "tank", 59.0, 33.0, 80, z=-1.5)
        on(wing, "aerials", 64.2, 15.8, 0)
    # Loose stone that keeps the rock company, clear of every way for ships.
    drift = []
    for x, y in grid(site, 11, 30):
        x, y = x + q.uniform(-5, 5), y + q.uniform(-5, 5)
        if 5 < site.far(x, y) < 28 and site.free(x, y) > 0 and q.random() < 0.3:
            drift.append([f"outpost.shard.{q.choice('abc')}", x, y, q.uniform(-13, -8.5), q.uniform(0, 360), q.uniform(0.7, 1.8)])
    tidy = lambda many: [[r[0], *(round(v, 2) for v in r[1:4]), round(r[4] % 360), round(r[5], 2)] for r in many]
    return dict(outside=tidy(out), drift=tidy(drift))


PLANS = {"nelcynda": rows}
