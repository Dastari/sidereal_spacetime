"""Orbital study power, cooling and shield assemblies on catalogue sockets."""

from math import cos, sin, tau

from orbital_lift import _plate, _sweep


class _Plant:
    def __init__(self, part, mount, size):
        self.part = part
        self.fans = 0
        x, y, height = mount["envelopeM"][1]
        if mount["frame"] == "interior":
            x = min(x, mount["cells"][0] / 2 - 0.125)
            y = min(y, mount["cells"][1] / 2 - 0.125)
            height = min(height, 37 / 16)
        self.w, self.d, self.h, self.n = 2*x, 2*y, height, size

    def slab(self, slot, x, y, z, w, d, top, cut=0):
        _plate(self.part, slot, x, y, z, w, d, top, cut)

    def sleeve(self, slot, x, y, z, radius, top, inner=0.01, steps=12):
        _sweep(self.part, (x, y, 0), [
            (inner, z, slot), (radius, z, slot),
            (radius, top, slot), (inner, top, slot),
        ], steps)

    def bed(self, trim):
        """Twin mounting runners with a recessed front breaker and witness lights."""
        p, w, d = self.slab, self.w, self.d
        p("dark", 0, 0, 0, w, d, 0.094, 0.064)
        p("trim", 0, 0, 0.073, w-0.036, d-0.036, 0.142, 0.061)
        for side in (-1, 1):
            x = side*(w/2-0.068)
            p(trim, x, 0, 0.075, 0.118, d-0.16, 0.172, 0.023)
            for y in (-d/2+0.132, d/2-0.132):
                p("metal", x, y, 0.16, 0.049, 0.049, 0.182, 0.014)
        p("dark", 0, -d/2+0.04, 0.05, 0.322, 0.068, 0.139, 0.012)
        for i in range(4):
            p("emit_a" if i < 3 else "emit_b", (i-1.5)*0.067, -d/2+0.007,
              0.094, 0.049, 0.012, 0.118)

    def battery(self):
        self.bed("yellow")
        p, h = self.slab, self.h
        # One quick-change cassette, paired fore/aft banks, then two parallel rails.
        banks = ((0, 0),) if self.n == 1 else [
            (x, y) for y in (-0.42, 0.42)
            for x in ((0,) if self.n == 2 else (-0.42, 0.42))
        ]
        for x, y in banks:
            p("secondary", x, y, 0.134, 0.621, 0.61, h-0.13, 0.059)
            for side in (-1, 1):
                p("primary", x+side*0.266, y, 0.179, 0.131, 0.645, h-0.211, 0.037)
                p("yellow", x+side*0.272, y, h-0.397, 0.128, 0.663, h-0.29, 0.029)
            count = 4+self.n
            for i in range(count):
                z = 0.211 + i*(h-0.471)/count
                p("trim", x, y, z, 0.427, 0.675, z+0.79*(h-0.471)/count, 0.021)
                p("emit_g@mid" if i < count-1 else "metal", x-0.089, y, z+0.031,
                  0.158, 0.687, z+0.068)
            p("dark", x, y, h-0.218, 0.668, 0.647, h-0.106, 0.045)
            p("metal", x, y, h-0.116, 0.493, 0.287, h-0.063, 0.027)
            for sign in (-1, 1):
                xx = x+sign*0.152
                p("accent" if sign > 0 else "blue", xx, y, h-0.088, 0.138, 0.174, h-0.023, 0.018)
                p("white", xx, y, h-0.027, 0.078, 0.02, h-0.017)
                if sign > 0:
                    p("white", xx, y, h-0.027, 0.02, 0.081, h-0.016)
        if self.n > 1:
            for side in (-1, 1):
                p("orange", side*(self.w/2-0.096), 0, h-0.17, 0.071, 0.905, h-0.089, 0.015)

    def capacitor(self):
        self.bed("blue")
        p, ring, h = self.slab, self.sleeve, self.h
        # Ceramic dielectric stacks with exposed copper bus bars.
        columns = (1, 2, 4)[self.n-1]
        pitch = self.w/columns
        r = min(pitch*0.435, 0.299)
        for i in range(columns):
            x = (i-(columns-1)/2)*pitch
            ring("blue", x, 0, 0.135, r*0.81, h-0.149)
            for j in range(4+self.n):
                z = 0.178 + j*(h-0.403)/(4+self.n)
                ring("primary", x, 0, z, r, z+0.053, r*0.71, 8)
                ring("emit_a", x, 0, z+0.048, r*0.90, z+0.081, r*0.74, 8)
            ring("trim", x, 0, h-0.263, r, h-0.135)
            ring("metal", x, 0, h-0.155, r*0.59, h-0.067)
        p("orange", 0, 0, h-0.091, self.w-0.196, 0.11, h-0.036, 0.025)
        for side in (-1, 1):
            p("trim", 0, side*0.279, 0.134, self.w-0.109, 0.08, 0.248, 0.032)
            if columns > 1:
                p("metal", 0, side*0.279, 0.235, 0.092, 0.079, h-0.196, 0.018)
                p("trim", 0, side*0.19, h-0.251, self.w-0.093, 0.207, h-0.178, 0.026)

    def fuel(self):
        self.bed("accent")
        p, h = self.slab, self.h
        # Upright pressure vessels with a rolled shoulder and a common fill rail.
        # One bottle, a twin saddle, then a four-bottle pallet.
        r = (0.304, 0.397, 0.602)[self.n-1]
        xs = [(0,), (-0.409, 0.409), (-0.661, 0.661)][self.n-1]
        ys = (-0.661, 0.661) if self.n == 3 else (0,)
        for x in xs:
            for y in ys:
                _sweep(self.part, (x, y, 0), [
                    (0.036, 0.132, "trim"), (r*0.78, 0.132, "trim"),
                    (r*0.94, 0.231, "metal"), (r*0.94, 0.348, "accent"),
                    (r*0.94, 0.459, "primary"), (r*0.94, h-0.394, "accent"),
                    (r*0.94, h-0.287, "metal"), (r*0.86, h-0.207, "primary"),
                    (r*0.55, h-0.151, "trim"), (r*0.27, h-0.151, "metal"),
                    (r*0.23, h-0.052, "trim"), (0.036, h-0.052, "dark"),
                ])
                for z in (0.258, h-0.342):
                    self.sleeve("dark", x, y, z, r, z+0.058, r*0.91)
                p("orange", x, y, h-0.091, 0.164, 0.136, h-0.016, 0.017)
                p("dark", x, y-r*0.93, 0.419, 0.148, 0.063, h-0.391, 0.021)
                p("emit_b", x, y-r*0.93-0.032, 0.46, 0.047, 0.012, h-0.538)
            if self.n > 1:
                p("metal", x, 0, h-0.117, 0.081, self.d-0.22, h-0.058, 0.018)
                for side in (-1, 1):
                    p("trim", x, side*(self.d/2-0.142), 0.132, 0.163, 0.128, h-0.072, 0.029)
        if self.n > 1:
            p("accent", 0, 0, h-0.105, 2*xs[-1], 0.093, h-0.046, 0.013)

    def solar(self):
        p, h = self.slab, self.h
        self.bed("primary")
        # Exposed hinge between paired wings, quarter panels on the larger socket.
        p("metal", 0, 0, 0.134, 0.143, self.d-0.135, h-0.072, 0.027)
        p("secondary", 0, 0, h-0.083, 0.092, self.d-0.166, h-0.041, 0.022)
        for y in (-self.d/2+0.146, 0, self.d/2-0.146):
            p("yellow", 0, y, h-0.101, 0.142, 0.089, h-0.028, 0.017)
        for side in (-1, 1):
            x = side*(self.w/4+0.026)
            w = self.w/2-0.115
            for y in ((0,) if self.n == 1 else (-0.493, 0.493)):
                p("trim", x, y, 0.123, w-0.113, 0.189, h-0.121, 0.032)
                p("primary", x, y, h-0.146, w, 0.929, h-0.087, 0.041)
                p("secondary", x, y, h-0.098, w-0.042, 0.884, h-0.067, 0.021)
                for i in range(5):
                    yy = y+0.169*(i-2)
                    p("blue" if i != 1 else "x_bridge_navyblue", x, yy, h-0.071,
                      w-0.068, 0.154, h-0.048, 0.012)
                for i in range(1, 2*self.n):
                    xx = x+(w-0.068)*(i/(2*self.n)-0.5)
                    p("metal", xx, y, h-0.055, 0.009, 0.837, h-0.043)

    def impeller(self, x, y, z, radius, trim):
        p = self.slab
        self.sleeve("dark", x, y, z-0.131, radius, z-0.063)
        self.sleeve(trim, x, y, z-0.084, radius, z, radius*0.854, 16)
        first_slot = len(self.part.slots)
        self.sleeve("metal", x, y, z-0.078, radius*0.28, z+0.012, steps=8)
        for i in range(7):
            a = i*tau/7
            first = len(self.part.verts)
            p("wall", 0, 0, -0.008, radius*0.636, radius*0.207, 0.008)
            for j in range(first, len(self.part.verts)):
                u, v, w = self.part.verts[j]
                dx, dy = u+radius*0.543, v-u*0.43
                self.part.verts[j] = (x+dx*cos(a)-dy*sin(a), y+dx*sin(a)+dy*cos(a), z-0.031+w+v*0.38)

        self.part.joint(first_slot, f"fan{self.fans}")
        self.fans += 1

    def auxiliary(self):
        self.bed("orange")
        p = self.slab
        p("secondary", 0, 0, 0.134, 0.646, 0.633, 1.155, 0.046)
        for side in (-1, 1):
            p("primary", side*0.28, 0, 0.178, 0.135, 0.684, 1.219, 0.033)
            p("orange", side*0.277, 0, 0.901, 0.155, 0.718, 1.074, 0.024)
        for i in range(8):
            z = 0.237+i*0.064
            p("metal", 0, 0, z, 0.385, 0.667, z+0.034)
        p("dark", 0, 0, 0.808, 0.421, 0.697, 1.131, 0.032)
        p("scr_blue@mid", -0.042, 0, 0.884, 0.232, 0.709, 1.083, 0.018)
        p("emit_b", 0.141, 0, 0.879, 0.062, 0.705, 0.96, 0.012)
        p("trim", 0, 0, 1.141, 0.72, 0.699, 1.267, 0.066)
        self.impeller(0, 0, 1.347, 0.291, "metal")

    def radiator(self):
        self.bed("metal")
        p, h, w = self.slab, self.h, self.w
        # Central ducts flanked by counterflow fins. Large roof has two staggered
        # temperature zones and a wide, armoured spine between the fan banks.
        count = (1, 2, 4)[self.n-1]
        columns = 2 if count == 4 else 1
        pitch = w/(count//columns)
        radius = (0.274, 0.443, 0.518)[self.n-1]
        p("secondary", 0, 0, 0.135, w-0.138, w-0.138, h-0.178, 0.066)
        for i in range(count):
            x = ((i%columns)-(columns-1)/2)*1.16
            y = ((i//columns)-(count//columns-1)/2)*pitch
            p("trim", x, y, h-0.202, radius*2.066, radius*2.073, h-0.119, 0.074)
            self.impeller(x, y, h-0.054, radius, "metal")
        margin = (0.189, 0.477, 0.342)[self.n-1]
        rows = 5+self.n*3
        for side in (-1, 1):
            x = side*(w/2-margin/2-0.028)
            p("orange", x, 0, h-0.197, margin*0.414, w-0.203, h-0.105, 0.023)
            for j in range(rows):
                y = (j-(rows-1)/2)*(w-0.15)/rows
                p("primary", x, y, h-0.224, margin, 0.047, h-0.043)
        if self.n == 3:
            p("accent", 0, 0, h-0.18, 0.126, w-0.196, h-0.023, 0.029)

    def pump(self):
        self.bed("blue")
        ring, p, h = self.sleeve, self.slab, self.h
        # Paired risers feed one small or two large vortex chambers.
        for x in ((0,) if self.n < 3 else (-0.422, 0.422)):
            ring("trim", x, 0, 0.137, 0.279, h-0.149)
            ring("blue", x, 0, 0.193, 0.302, 0.376)
            for z in (0.393, h-0.278):
                ring("emit_a", x, 0, z, 0.288, z+0.032, 0.258)
            for i in range((0, 3, 4)[self.n-1]):
                z = 0.477+i*0.106
                ring("metal", x, 0, z, 0.29, z+0.051, 0.269, 8)
            self.impeller(x, 0, h-0.063, 0.282, "blue")
            for side in (-1, 1):
                u = x+side*0.293
                p("metal", u, -0.146, 0.13, 0.094, 0.103, h-0.189, 0.029)
                p("blue", u, -0.146, 0.249, 0.128, 0.14, 0.343, 0.028)
                p("primary", x+side*0.238, -0.146, h-0.246, 0.184, 0.114, h-0.151, 0.022)
        if self.n == 3:
            p("blue", 0, 0.169, 0.226, 0.705, 0.151, 0.422, 0.029)
            p("trim", 0, -0.148, 0.61, 0.313, 0.15, 0.932, 0.031)
            p("emit_a", 0, -0.216, 0.67, 0.152, 0.026, 0.886)

    def sink(self):
        self.bed("orange")
        p, h = self.slab, self.h
        for x in ((0,) if self.n == 1 else (-0.414, 0.414)):
            p("secondary", x, 0, 0.134, 0.587, 0.501, h-0.064, 0.031)
            for side in (-1, 1):
                p("orange", x+side*0.159, 0, 0.201, 0.082, 0.616, h-0.055, 0.018)
            for i in range(8+self.n):
                z = 0.221+i*(h-0.333)/(8+self.n)
                p("metal", x, 0, z, 0.706, 0.648, z+0.046, 0.035)
            p("trim", x, 0, h-0.134, 0.692, 0.66, h-0.035, 0.046)
            for i in range(4):
                xx = x + (i-1.5)*0.126
                p("dark", xx, 0, h-0.041, 0.098, 0.418, h-0.028)
                p("emit_b", xx, 0, h-0.029, 0.076, 0.352, h-0.026)
                p(f"metal~vent{4 * int(x > 0) + i}", xx, 0, h-0.025, 0.092, 0.39, h-0.014)
        if self.n == 2:
            for side in (-1, 1):
                p("orange", 0, side*0.308, h-0.171, 0.553, 0.079, h-0.067, 0.019)

    def shield(self):
        self.bed("blue")
        p, ring, h = self.slab, self.sleeve, self.h
        r = self.w*0.473
        # A suspended field inside interleaving split, ceramic focusing jaws.
        ring("secondary", 0, 0, 0.136, r*0.937, h*0.246, steps=16)
        ring("metal", 0, 0, h*0.211, r*0.878, h*0.277)
        ring("blue", 0, 0, h*0.257, r*0.625, h*0.338)
        ring("emit_a", 0, 0, h*0.305, r*0.242, h*0.85)
        for i in range(self.n+1):
            z = h*(0.363+0.34*i/self.n)
            ring("trim", 0, 0, z, r*0.468, z+0.076, r*0.227)
            ring("emit_a", 0, 0, z+0.063, r*0.413, z+0.092, r*0.287)
        ring("secondary", 0, 0, h*0.83, r*0.556, h*0.898)
        ring("metal", 0, 0, h*0.886, r*0.448, h*0.932)
        ring("emit_a", 0, 0, h*0.921, r*0.265, h*0.956)
        first_slot = len(self.part.slots)
        count = (3, 4, 6)[self.n-1]
        for i in range(count):
            a = tau*i/count+tau/4
            _sweep(self.part, (0, 0, 0), [
                (0.582*r, 0.201*h, "trim"), (0.937*r, 0.201*h, "blue"),
                (r, 0.331*h, "primary"), (r, 0.631*h, "blue"),
                (r*0.94, 0.749*h, "metal"), (r*0.784, 0.893*h, "primary"),
                (r*0.54, 0.894*h, "trim"), (r*0.526, 0.836*h, "blue"),
                (r*0.694, 0.708*h, "secondary"), (r*0.694, 0.386*h, "metal"),
            ], 4, angle=a-1.58/count, span=3.16/count)
            _sweep(self.part, (0, 0, 0), [
                (r*0.93, 0.381*h, "dark"), (r*1.017, 0.381*h, "emit_a"),
                (r*1.017, 0.589*h, "dark"), (r*0.93, 0.589*h, "trim"),
            ], 2, angle=a-0.38/count, span=0.76/count)
        self.part.joint(first_slot, "field")
        if self.n == 3:
            for side in (-1, 1):
                x = side*(self.w/2-0.34)
                for y in (-1.02, 1.02):
                    p("trim", x, y, 0.13, 0.448, 0.482, 0.569, 0.084)
                    p("primary", x, y, 0.513, 0.414, 0.448, 0.633, 0.062)
                    p("blue", x, y, 0.62, 0.244, 0.302, 0.662, 0.031)
                    p("emit_a", x, y, 0.655, 0.147, 0.071, 0.676)


def power(Block, spec):
    kind, size = spec["id"].split(".")
    part = Block("module." + spec["id"])
    assembly = _Plant(part, spec["mount"], {"sm": 1, "md": 2, "lg": 3}[size])
    {
        "battery": assembly.battery,
        "capacitor": assembly.capacitor,
        "fuel-tank": assembly.fuel,
        "solar-array": assembly.solar,
        "aux-generator": assembly.auxiliary,
        "radiator": assembly.radiator,
        "coolant-pump": assembly.pump,
        "heat-sink": assembly.sink,
        "shield-generator": assembly.shield,
    }[kind]()
    return part


def exchangers(Block):
    """Interior studies. A single return stack or twin stacks with a central manifold."""
    from orbital_deck_equipment import _fan
    from orbital_drives import drum

    models = []
    for size, width, stacks in (("sm", 1, (0,)), ("md", 2, (-0.504, 0.504))):
        part = Block("thermal.heat-exchanger." + size)
        plant = _Plant(part, {"frame": "interior", "cells": [width, 1],
                             "envelopeM": [None, (width / 2, 0.5, 1.5)]}, width)
        plant.bed("metal")
        p = plant.slab
        for x in stacks:
            p("secondary", x, 0, 0.13, 0.673, 0.522, 1.369, 0.074)
            p("trim", x, -0.043, 0.662, 0.719, 0.562, 1.393, 0.067)
            p("primary", x, 0, 1.345, 0.736, 0.683, 1.462, 0.069)
            for i in range(5):
                p("metal", x+(i-2)*0.102, 0, 1.445, 0.054, 0.418, 1.471, 0.012)
            _fan(part, x, 0.291, 1.021, 0.316)
            for side in (-1, 1):
                u = x + side * 0.276
                drum(part, "orange" if side < 0 else "blue", (u, 0.258, 0.457), 0.573, 0.06)
                for z in (0.218, 0.625):
                    drum(part, "metal", (u, 0.258, z), 0.087, 0.071, sides=8)
                p("primary", u, -0.116, 0.185, 0.125, 0.414, 0.82, 0.027)
            p("dark", x, 0.245, 0.178, 0.441, 0.1, 0.664, 0.023)
            for i in range(7):
                z = 0.213+i*0.063
                p("emit_b", x, 0.29, z, 0.388, 0.014, z+0.028)
                p(f"metal~louver{i + 7 * int(x > 0)}", x, 0.322, z, 0.408, 0.048, z+0.039)
        if width == 2:
            p("trim", 0, 0, 0.128, 0.245, 0.622, 1.462, 0.046)
            p("accent", 0, 0, 0.923, 0.283, 0.657, 1.286, 0.029)
            for z in (0.447, 0.823, 1.388):
                drum(part, "metal", (0, -0.117, z), 0.58, 0.057, axis=0)
            for i in range(4):
                p(f"trace.{i}", 0, 0.318, 0.941+i*0.084, 0.171, 0.033, 0.985+i*0.084)
        models.append(part)
    return models
