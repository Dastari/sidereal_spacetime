"""Lightweight subassemblies for the smaller power sockets. Z up, front -Y."""

from math import cos, sin, tau
from orbital_machine import Machine


class Plant(Machine):
    def __init__(self, Block, spec, tier):
        self.p = Block("power")
        self.spec, self.tier = spec, tier
        self.small = spec["id"].endswith(".sm")
        self.large = spec["id"].endswith(".lg")

    def slab(self, slot, x, y, z, w, d, h, c=0, lip=0):
        self.p.panel(
            slot, x - w / 2, y - d / 2, w, d, z - h / 2, z + h / 2, c, lip, top=True
        )

    box = slab

    def drum(self, slot, x, y, z, r, h, n=10):
        self.lathe(slot, (x, y, z), [(-h / 2, r), (h / 2, r)], n)

    def base(self, w, d):
        self.slab("trim", 0, 0, 0.055, w, d, 0.11, 0.067)
        self.slab("secondary", 0, 0, 0.136, w - 0.06, d - 0.06, 0.057, 0.04)

    def spoke(self, slot, angle, r, z, length, width, height):
        first = len(self.p.verts)
        self.box(slot, 0, 0, z, length, width, height)
        for i in range(first, len(self.p.verts)):
            x, y, h = self.p.verts[i]
            self.p.verts[i] = (
                (x + r) * cos(angle) - y * sin(angle),
                (x + r) * sin(angle) + y * cos(angle),
                h,
            )

    def fit(self, paired=False):
        """Keep two banks on the wide socket, and keep rotating parts circular."""
        p = self.p
        if paired:
            step = max(abs(x) for x, _, _ in p.verts) + 0.043
            count = len(p.verts)
            p.verts = [(x + a * step, y, z) for a in (-1, 1) for x, y, z in p.verts]
            p.faces.extend([[i + count for i in f] for f in p.faces])

            def opposite(slot):
                # Each impeller turns and each leaf folds around its own centre.
                if "~powerGate" in slot:
                    base, blade = slot.split("~powerGate")
                    return base + "~powerGate" + str(8 + int(blade))
                return slot.replace("~fan0", "~fan2").replace("~fan1", "~fan3")

            p.slots.extend([opposite(s) for s in p.slots])
        mount = self.spec["mount"]
        w, d, h = mount["envelopeM"][1]
        if mount["frame"] == "interior":
            w, d = [
                min(v, cells / 2 - 0.125) for v, cells in zip((w, d), mount["cells"])
            ]
        w0, d0, h0 = [max(abs(v[i]) for v in p.verts) for i in range(3)]
        s = 1 - 0.042 * (self.tier - 1)
        sx, sy = s * w / w0, s * d / d0
        if self.spec["kind"] in ("capacitor", "coolant-pump", "radiator"):
            sx = sy = min(sx, sy)
        # Turn the common kit's +Y service face to the aisle of the power socket.
        p.verts = [
            (-x * sx, -y * sy, z * h * (0.976 - 0.023 * (self.tier - 1)) / h0)
            for x, y, z in p.verts
        ]
        return p
