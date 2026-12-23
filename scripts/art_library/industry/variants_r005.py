#!/usr/bin/env python3
"""Small machines with one belt each way, beside their hand-loaded trays.

Owner decision, 2026-12-23. Only the small size changes: larger machines stay
on R004. The trays sit lower and move less, so a belt at the kit's height
passes over them and through a gate like the one of the larger machines.

Run python3 scripts/art_library/industry/variants_r005.py from the project root.
"""

import sys

from variants_r004 import PALETTES, PLANTS, X, ZERO, Lane, build, load


class SmallLane(Lane):
    revision = "r005"
    manual_belts = True

    def drawer(self, side, x):
        key = self.drive(
            "load drawer" if side < 0 else "unload drawer",
            ZERO,
            X,
            side * 0.074,
            "in" if side < 0 else "out",
        )
        body = "housing"
        self.box(body, "Gunmetal", (x, 0, 0.312), (0.47, 0.78, 0.136), 0.044)
        if side > 0 or "solid_in" in self.sockets:
            self.gate(side, x)
            for s in (-1, 1):
                # The posts stand on the guides of the tray.
                self.box(body, "Trim", (x, s * 0.348, 0.447), (0.163, 0.078, 0.134), 0.018)
        x -= side * 0.095
        self.box(key, "Brushed steel", (x, 0, 0.405), (0.463, 0.602, 0.108), 0.049)
        self.box(key, "Carbon", (x, 0, 0.460), (0.353, 0.486, 0.012), 0.025)
        for s in (-1, 1):
            self.box(key, "Trim", (x, s * 0.268, 0.489), (0.446, 0.062, 0.112))
        self.box(key, "Enamel", (x + side * 0.2, 0, 0.458), (0.057, 0.572, 0.158))
        self.box(key, "Carbon", (x + side * 0.234, 0, 0.466), (0.032, 0.347, 0.083))
        self.box(
            key,
            "Hazard" if side < 0 else "Marine",
            (x + side * 0.258, 0, 0.466),
            (0.031, 0.276, 0.037),
        )


def generate(name):
    lane = SmallLane(name, load(name), True)
    for theme in PALETTES:
        lane.parts.pop("livery", None)
        lane.trim(theme)
        build(lane, theme, "sm", 1)


if __name__ == "__main__":
    for name in sys.argv[1:] or PLANTS:
        generate(name)
        print(name, flush=True)
