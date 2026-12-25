"""The machines of the ships, body by body, for the files that stations read (#858): the shapes of orbital_reactor.py,
orbital_power.py and orbital_deck_equipment.py, turned with the front to -Y and in the paints of a station.

What moves and what shines on a ship is a part of its own in the near version, so that the game moves and lights it by
the state of the machine (packages/render/src/station-machines.ts):
  turn-<joint>            fan0, fan1, blower0, louver0 ..., field, rotor0, rotor1; the pivot is the axis it turns about
  lamp-<channel>          core-0 ... core-3, ion, alarm, trace-0 ... trace-3 and the plain lamps, by their name on ships
  turn-<joint>.<channel>  a lamp that moves along
The far version has only what stands still."""

import json
from math import cos, sin
from pathlib import Path

import orbital_deck_equipment
import orbital_power
import orbital_reactor
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from orbital_drives import drum

NAVY = 1.4
SPECS = {c["id"]: c for c in json.loads((Path(__file__).resolve().parents[3] / "packages/content/src/ship-components.v1.json").read_text())["components"]}

# Slots of the ships in the paints of the station: slot, paint that stays, shade.
SHIP_SLOT = {
    "dark": ("dark", "", 1.2), "trim": ("metal", "", 0.6), "metal": ("metal", "", 0.85), "primary": ("primary", "", 1),
    "secondary": ("secondary", "", NAVY), "accent": ("accent", "", 1), "blue": ("primary", "cargo:blue", 1), "wall": ("metal", "", 0.7),
    "hazard": ("primary", "cargo:amber", 1), "orange": ("primary", "cargo:amber", 1), "leaf": ("primary", "leaf", 1), "rotor": ("metal", "", 0.5),
    "x_bridge_navyblue": ("dark", "screen", 1),
}
# The same for lamps, as a picture shows them that nobody lights.
LAMP = {
    "core": ("emit_a", "", 1), "ion": ("emit_a", "", 1), "alarm": ("emit_b", "", 1), "trace": ("emit_a", "screen", 1),
    "emit_a": ("emit_a", "", 1), "emit_b": ("emit_b", "", 1), "emit_g": ("emit_a", "signal", 1), "scr_blue": ("emit_a", "screen", 0.4),
}
# Bodies below this are not in the far version.
SMALL = {"reactor": 0.75}
# Even directions, to ask whether a face can be seen from anywhere.
def around(n):
    return [Vector((cos(i * 2.39996) * (1 - z * z) ** 0.5, sin(i * 2.39996) * (1 - z * z) ** 0.5, z)) for i in range(n) for z in [1 - (2 * i + 1) / n]]


# A few show most faces; many find those at the bottom of a narrow gap.
AROUND = around(48), around(700)


class Bodies:
    """What the sources of the ships draw into (`Block` in orbital_kit.py, which needs its whole folder of models)."""

    def __init__(self, name, lips=True):
        self.verts, self.faces, self.slots, self.lips = [], [], [], lips

    def panel(self, slot, x, z, width, height, back, front, cut=0.04, lip=0.012, *, top=False):
        sign = 1 if front > back else -1
        c = min(cut, width * 0.35, height * 0.35)
        r = min(lip, width / 5, height / 5, abs(front - back) * 0.6, c * 0.65) if self.lips else 0

        def ring(inset, depth):
            a, b, u, v = x + inset, z + inset, x + width - inset, z + height - inset
            k = c - inset * 0.52
            path = [(a + k, b), (u - k, b), (u, b + k), (u, v - k), (u - k, v), (a + k, v), (a, v - k), (a, b + k)] if c else [(a, b), (u, b), (u, v), (a, v)]
            ids = list(range(len(self.verts), len(self.verts) + len(path)))
            self.verts += [(p, q, depth) if top else (p, depth, q) for p, q in path]
            return ids if (sign > 0) == top else ids[::-1]

        base = ring(0, back)
        faces = [base[::-1]]
        for inset, depth in [(0, front - sign * r), (r, front)] if r else [(0, front)]:
            cap = ring(inset, depth)
            faces += [[base[i - 1], base[i], cap[i], cap[i - 1]] for i in range(len(cap))]
            base = cap
        self.faces += [*faces, base]
        self.slots += [slot] * (len(faces) + 1)

    def joint(self, start, name):
        self.slots[start:] = [slot + "~" + name for slot in self.slots[start:]]


def lone_reactor(Block):
    """The reactor of a depot: the large one of the ships, and behind it the coolant tanks that the next larger one has,
    so that it fills the place of the round reactor before it. Nothing is stretched."""
    part = orbital_reactor.reactor(Block, "lg")
    y, end = -1.45, 1.85
    part.panel("trim", 0.25 - end, y - 0.42, 2 * end - 0.5, 0.84, 0, 0.14, 0.06, 0.0192, top=True)
    for t in (-1, 1):
        x, span = t * end * 0.47, end * 0.72
        drum(part, "secondary", (x, y, 0.62), span, 0.36, 0, 16)
        for e in (-1, 1):
            drum(part, "metal", (x + e * span * 0.5, y, 0.62), 0.07, 0.30, 0, 16)
            drum(part, "blue", (x + e * span * 0.3, y, 0.62), 0.11, 0.385, 0, 16)
            part.panel("primary", x + e * span * 0.3 - 0.13, 0.10, 0.26, 0.34, y - 0.38, y + 0.38, 0.05, 0.016)
        part.panel("alarm", x - span * 0.15, 0.595, span * 0.3, 0.05, y - 0.337, y - 0.367, 0, 0)
        drum(part, "blue", (x, y + 0.32, 1.06), 0.62, 0.06, 1, 8)
    drum(part, "metal", (0, y, 1.06), end * 1.5, 0.06, 0, 8)
    return part


def collars(whole, size):
    """The blocks that turn beside each band of light. The source of the two larger reactors leaves them out with its
    small fittings; a station shows its reactors from near by, and they are what moves."""
    one = orbital_reactor.reactor(Bodies, "lg")
    count, end, drums = orbital_reactor.LARGE[size]
    step = (end - 0.92) * 2 / count
    squeeze = min(1, step / 1.92)
    for faces in orbital_reactor.solids(one):
        if one.slots[faces[0]] != "rotor":
            continue
        for y in drums:
            for i in range(count):
                number = {}
                for n in faces:
                    for k in one.faces[n]:
                        if k not in number:
                            x, v, z = one.verts[k]
                            number[k] = len(whole.verts)
                            whole.verts.append((x * squeeze + (i - (count - 1) / 2) * step, v + y, z))
                    whole.faces.append([number[k] for k in one.faces[n]])
                    whole.slots.append("rotor")
    return whole


def built(component, far):
    """The machine as its source draws it, where its axis lies, and how it stands: turned by half, moved in y."""
    Block = lambda name: Bodies(name, not far)
    kind, size = component.split(".")
    if kind == "reactor":
        if size == "lg":
            return lone_reactor(Block), (0,), (True, -0.30)
        whole = orbital_reactor.plain(Block, size, True) if far else collars(orbital_reactor.large(Block, size), size)
        return whole, orbital_reactor.LARGE[size][2], (False, 0)
    if kind in ("computer-core", "life-support"):
        # On ships one looks at their screens from the other side.
        return orbital_deck_equipment.equipment(Block, SPECS[component]), (), (True, 0.07 if kind == "computer-core" else 0)
    return orbital_power.power(Block, SPECS[component]), (), (False, 0.07 if kind == "coolant-pump" else 0)


def bodies(part):
    """(numbers of the faces, longest side) of each closed body. Rows of louvres are one body each."""
    for faces in orbital_reactor.solids(part):
        points = [part.verts[i] for n in faces for i in part.faces[n]]
        yield faces, max(max(q[a] for q in points) - min(q[a] for q in points) for a in range(3)), points


def in_sight(loops):
    """Which faces somebody can see. The machines are put together from closed bodies that stand in each other: a third
    of their faces lies inside another one."""
    points, polygons = [], []
    for loop in loops:
        polygons.append(range(len(points), len(points) + len(loop)))
        points += loop
    tree = BVHTree.FromPolygons(points, [list(f) for f in polygons], epsilon=0.0)
    out = []
    for loop in loops:
        middle = sum(loop, Vector()) / len(loop)
        normal = sum(((loop[i - 1] - middle).cross(q - middle) for i, q in enumerate(loop)), Vector()).normalized()
        spots = [middle, *(q.lerp(middle, t) for q in loop for t in (0.02, 0.4)), *((q + loop[i - 1]) / 2 * 0.97 + middle * 0.03 for i, q in enumerate(loop))]
        free = lambda spots, ways: any(tree.ray_cast(q + normal * 3e-4, d)[0] is None for q in spots for d in ways if d.dot(normal) > 0.03)
        out.append(free(spots, AROUND[0]) or free(spots[: 1 + 2 * len(loop)], AROUND[1]))
    return out


def take(p, component, far):
    part, drums, (turned, move) = built(component, far)
    place = lambda q: (-q[0], move - q[1], q[2]) if turned else (q[0], q[1] + move, q[2])
    groups, first = {}, {}
    for faces, long, points in bodies(part):
        slot, _, joint = part.slots[faces[0]].partition("~")
        if slot == "rotor":
            # All collars of a drum turn about its axis.
            joint = f"rotor{min(range(len(drums)), key=lambda i: abs(points[0][1] - drums[i]))}"
        joint = joint.rstrip("0123456789") + str(first.setdefault(joint, sum(k.rstrip("0123456789") == joint.rstrip("0123456789") for k in first))) if joint else ""
        if far and (joint or long < SMALL.get(component.split(".")[0], 0.3)):
            continue
        for n in faces:
            slot = part.slots[n].split("~")[0]
            name, step = slot.split("@")[0].split(".")[0], slot.partition(".")[2]
            lit = name in LAMP
            if lit and far:
                continue
            channel = (name + ("-" + step if step else "") + ("@" + slot.split("@")[1] if "@" in slot else "")) if lit else ""
            groups.setdefault(joint, []).append((name, channel, [place(part.verts[i]) for i in part.faces[n]]))
    for joint, faces in groups.items():
        spots = {q for _, _, loop in faces for q in loop}
        # Everything that turns has the same shape all the way round, or is a plain slat.
        pivot = [sum(q[a] for q in spots) / len(spots) for a in range(3)]
        # What moves uncovers what stands behind it, so each part is looked at by itself.
        faces = [face for face, seen in zip(faces, in_sight([[Vector(q) for q in loop] for _, _, loop in faces])) if seen]
        for name, channel, loop in faces:
            to, paint, shade = (LAMP if channel else SHIP_SLOT)[name]
            if channel.endswith("@low"):
                shade = 0.1
            node = f"turn-{joint}" + ("." + channel if channel else "") if joint else f"lamp-{channel}" if channel else ""
            with p.pin(paint):
                if node:
                    with p.moving(node, pivot if joint else (0, 0, 0)):
                        p.face(to, loop, shade=shade)
                else:
                    p.face(to, loop, shade=shade)
