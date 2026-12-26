"""Planters, plants and trees. Leaves are pinned to their own paint, so they stay green in every faction."""

from math import cos, pi, radians, sin, tau
from random import Random

from forms import GRAPHITE, Vector, bar_lamp, cut_rect, fillet, fitting, inset, octagon, panel, ring, sector, slashes


def soil(p, outline, z):
    with p.pin("leaf"):
        p.flat("trim", outline, 0, 0, z, "top", 0.55)


def leaf(p, slot, base, yaw, length, width, lift, droop, shade=1.0, steps=4):
    """A folded leaf that bends over; both sides are drawn."""
    c, s = cos(yaw), sin(yaw)
    steps = 2 if p.lod else min(steps, 3)
    rows = []
    for i in range(steps + 1):
        t = i / steps
        r, z = length * t * (1 - 0.18 * t * t), lift * t - droop * t * t * t
        w = width * sin(pi * min(1, 0.12 + 0.88 * t) ** 0.85) + (0.004 if i < steps else 0)
        mid = Vector((base[0] + c * r, base[1] + s * r, base[2] + z))
        side = Vector((-s, c, 0)) * w
        rows.append((mid + side + Vector((0, 0, w * 0.45)), mid, mid - side + Vector((0, 0, w * 0.45))))
    # A narrow leaf is one or two dots wide in the game: flat, without its fold.
    flat = width < 0.07
    for i, (a, b) in enumerate(zip(rows, rows[1:])):
        k = shade * (0.72 + 0.34 * i / steps)
        for q, tone in (([a[0], a[2], b[2], b[0]], 0.95),) if flat else (([a[0], a[1], b[1], b[0]], 1.0), ([a[1], a[2], b[2], b[1]], 0.88)):
            n = (q[1] - q[0]).cross(q[2] - q[0])
            if n.z < 0:
                q = q[::-1]
            p.face(slot, q, shade=k * tone)
            p.face(slot, q[::-1], shade=k * tone * 0.55)


def rosette(p, seed, rings, base=(0, 0, 0)):
    """rings: (count, length, width, lift, droop, slot, shade)."""
    r = Random(seed)
    for k, (n, length, width, lift, droop, slot, shade) in enumerate(rings):
        for i in range(n):
            y = tau * (i + k * 0.45) / n + r.uniform(-0.18, 0.18)
            q = r.uniform(0.86, 1.12)
            leaf(p, slot, (base[0] + 0.03 * cos(y), base[1] + 0.03 * sin(y), base[2]), y, length * q, width, lift * q, droop * q, shade * r.uniform(0.86, 1.05))


@fitting("plant.big", (1.2, 1.2, 1.1), "Big glossy leaf plant for square planters", "green")
def _(p):
    with p.pin("leaf"):
        rosette(p, 21, ((7, 0.66, 0.125, 0.62, 0.52, "secondary", 1.1), (7, 0.56, 0.12, 0.92, 0.42, "primary", 0.85), (5, 0.34, 0.095, 1.05, 0.20, "primary", 1.1)))
    p.solid()


@fitting("plant.fern", (1.1, 1.1, 0.6), "Fern", "green")
def _(p):
    with p.pin("leaf"):
        rosette(p, 3, ((11, 0.60, 0.06, 0.46, 0.46, "secondary", 1.0), (9, 0.44, 0.05, 0.62, 0.38, "primary", 1.0), (5, 0.24, 0.04, 0.58, 0.16, "accent", 0.9)))
    p.solid()


@fitting("plant.sword", (0.7, 0.7, 1.1), "Upright sword leaves", "green")
def _(p):
    with p.pin("leaf:dark"):
        rosette(p, 8, ((7, 0.26, 0.055, 0.86, 0.06, "primary", 1.0), (6, 0.15, 0.05, 1.08, 0.02, "accent", 0.8)))
    p.solid()


@fitting("plant.flowers", (0.9, 0.9, 0.5), "Low leaves with pink flowers", "green")
def _(p):
    r = Random(5)
    with p.pin("leaf"):
        rosette(p, 34, ((9, 0.36, 0.075, 0.22, 0.20, "secondary", 1.0), (8, 0.26, 0.065, 0.32, 0.18, "primary", 1.0)))
        for i in range(8):
            a, q = tau * i / 8 + r.uniform(-0.3, 0.3), r.uniform(0.06, 0.30)
            x, y, z = q * cos(a), q * sin(a), 0.20 + 0.16 * (1 - q / 0.30) + r.uniform(0.02, 0.07)
            with p.fine():
                p.tube("primary", [(x * 0.5, y * 0.5, 0.05), (x, y, z)], 0.006, 3, caps=False)
            for k in range(5):
                b = tau * k / 5 + a
                petal = [(x, y, z), (x + 0.055 * cos(b - 0.45), y + 0.055 * sin(b - 0.45), z + 0.022), (x + 0.075 * cos(b), y + 0.075 * sin(b), z + 0.015), (x + 0.055 * cos(b + 0.45), y + 0.055 * sin(b + 0.45), z + 0.022)]
                for half in ((petal[0], petal[1], petal[2]), (petal[0], petal[2], petal[3])):
                    p.face("emit_a", half)
                    p.face("emit_a", half[::-1])
            with p.fine():
                p.lathe("accent", [(0.016, z), (0.012, z + 0.02), (0, z + 0.024)], (x, y), 5, shade=1.3)
    p.solid()


@fitting("plant.hang", (1.0, 0.6, 0.6), "Trailing plant in a dark trough; hangs on a wall or stands on a shelf edge (origin at the trough's foot)", "green")
def _(p):
    r = Random(14)
    p.prism("metal", [(-0.12, 0.03), (-0.15, 0.20), (0.22, 0.20), (0.22, 0.03), (0.16, 0.0), (-0.08, 0.0)], -0.42, 0.42, "x", 0.015, 1, GRAPHITE * 1.6)
    with p.pin("leaf"):
        for i in range(12):
            x = -0.36 + i * 0.066
            drop = r.uniform(0.35, 0.92)
            n = max(3, int(drop / 0.10))
            for k in range(n):
                t = k / (n - 1)
                px, py, pz = x + 0.05 * sin(k * 1.7 + i), -0.17 - 0.06 * sin(pi * min(1, t * 2)) * 0.7, 0.22 - drop * t
                for s in (-1, 1):
                    leaf(p, ("primary", "accent", "secondary")[(i + k) % 3], (px, py, pz), -pi / 2 + s * r.uniform(0.35, 1.15), r.uniform(0.10, 0.15), 0.042, 0.03, 0.09, r.uniform(0.8, 1.1), 2)
        rosette(p, 6, ((8, 0.26, 0.06, 0.20, 0.18, "primary", 1.0),), (-0.18, 0.0, 0.18))
        rosette(p, 7, ((8, 0.26, 0.06, 0.24, 0.18, "secondary", 1.2),), (0.18, 0.0, 0.18))
    p.solid()


def box_planter(p, w, d, h):
    o = cut_rect((-w / 2, w / 2), (-d / 2, d / 2), 0.09)
    lv = lambda by: inset(o, by)
    p.loft("dark", [(0, lv(0.12)), (0.09, lv(0.12))], 0, 1, 1, (), "du")
    p.loft("primary", [(0.08, lv(0.09)), (h - 0.14, lv(0.03)), (h, lv(0.03))], 0.025, 2, 1, (), "u")
    p.caps = [c for c in p.caps if c[2].z < 0.9]  # the soil closes the top
    # Rim with thickness: the soil lies 6 cm below it.
    q, r = lv(0.03), lv(0.11)
    n = len(o)
    for i in range(n):
        j = (i + 1) % n
        p.face("primary", [(*q[i], h), (*q[j], h), (*r[j], h), (*r[i], h)], shade=1.05)
        p.face("dark", [(*r[j], h - 0.07), (*r[i], h - 0.07), (*r[i], h), (*r[j], h)])
    soil(p, r, h - 0.07)
    for i, (a, b, n) in enumerate(((o[0], o[1], w), (o[2], o[3], d), (o[4], o[5], w), (o[6], o[7], d))):
        with p.edge(a, b):
            k = n - 0.18
            with p.at(0, 0.09, 0.08, 0, 0.115):
                panel(p, "primary", 0.05, 0.13, k - 0.05, h - 0.26, 0.0, 0.05, 0.022, 0.012, 1.03)
                bar_lamp(p, 0.12, k - 0.12, 0.07, 0.0, 0.05)
            if i % 2 == 0:
                p.socket("badge" if i == 0 else "badge.back", k / 2, 0.02, h * 0.58, [0.24, 0.24])


@fitting("planter.box.1", (1, 1, 0.8), "Square pale planter, lamp at the foot", "green")
def _(p):
    box_planter(p, 0.94, 0.94, 0.72)
    p.socket("plant.1", 0, 0, 0.65)
    p.light(0, -0.65, 0.25, "emit_b", 3, 0.2)


@fitting("planter.box.2", (2, 1, 0.8), "Long planter that divides a room", "green")
def _(p):
    box_planter(p, 1.96, 0.70, 0.72)
    for i, x in enumerate((-0.62, 0.0, 0.62)):
        p.socket(f"plant.{i + 1}", x, 0, 0.65)
    p.light(0, -0.55, 0.25, "emit_b", 5, 0.3)


def round_planter(p, r_in, r_soil, r_out, parts, h, back):
    """A ring of pale plinths and padded seats around the soil."""
    p.lathe("metal", [(r_soil + 0.10, 0.0), (r_soil + 0.10, h - 0.05), (r_soil + 0.06, h), (r_soil, h), (r_soil, h - 0.10)], (0, 0), parts * 4, shade=GRAPHITE * 1.4, sharp=0.9)
    p.lathe("dark", [(r_out - 0.10, 0), (r_out - 0.10, 0.12)], (0, 0), parts * 3)
    soil(p, ring(r_soil + 0.02, parts * 4), h - 0.08)
    seat = r_out - r_soil - 0.10
    for k in range(parts):
        a0, a1 = tau * k / parts + 0.012, tau * (k + 1) / parts - 0.012
        wedge = back and k % 3 == 2
        if wedge:
            p.prism("primary", sector(r_soil + 0.06, r_out + 0.04, a0, a1, 3), 0.07, h - 0.12, "z", 0.045, 2, skip_ends="0")
            p.prism("emit_b", sector(r_out + 0.03, r_out + 0.052, a0 + 0.05, a1 - 0.05, 3), h - 0.36, h - 0.30, "z", 0)
        else:
            p.prism("primary", sector(r_soil + 0.10, r_out - 0.02, a0, a1, 4), 0.09, 0.28, "z", 0.03, 2, skip_ends="0")
            p.prism("emit_b", sector(r_out - 0.03, r_out - 0.004, a0 + 0.06, a1 - 0.06, 4), 0.14, 0.195, "z", 0)
            # Pads in the colour of the house: three rolls, one behind the other, with piping at the front.
            m = 2 if (a1 - a0) * r_out > 1.3 else 1
            r0 = r_soil + (0.30 if back else 0.12)
            for i in range(m):
                b0, b1 = a0 + (a1 - a0) * i / m + 0.006, a0 + (a1 - a0) * (i + 1) / m - 0.006
                p.prism("secondary", sector(r0, r_out - 0.012, b0, b1, 3), 0.28, 0.38, "z", 0.03, 1, 0.85)
                rolls = 3 if back else 2
                for k2 in range(rolls):
                    q0, q1 = r0 + 0.01 + (r_out - r0 - 0.02) * k2 / rolls, r0 + 0.01 + (r_out - r0 - 0.02) * (k2 + 1) / rolls
                    p.prism("secondary", sector(q0 + 0.006, q1 - 0.006, b0 + 0.004, b1 - 0.004, 3), 0.33, 0.42, "z", 0.04, 1, 1.35, skip_ends="0")
                p.prism("accent", sector(r_out - 0.02, r_out, b0 + 0.004, b1 - 0.004, 3), 0.315, 0.345, "z", 0)
                if back:
                    p.prism("secondary", sector(r_soil + 0.07, r_soil + 0.29, b0, b1, 3), 0.37, 0.84, "z", 0.045, 1, 1.1)
                    p.prism("primary", sector(r_soil + 0.09, r_soil + 0.27, b0 + 0.01, b1 - 0.01, 3), 0.82, 0.86, "z", 0.018, 1, skip_ends="0")
            m = (a0 + a1) / 2
            r = r_out - seat * 0.35
            p.use(round(r * cos(m), 2), round(r * sin(m), 2), round((m - pi / 2) * 180 / pi) % 360, "sit")


@fitting("planter.ring", (7.2, 7.2, 0.95), "Round tree planter of the Atrium with a ring of seats", "green")
def _(p):
    round_planter(p, 0, 2.25, 3.52, 12, 0.88, True)
    p.socket("tree", 0, 0, 0.80)
    r = Random(2)
    for i in range(14):
        a, q = tau * i / 14 + r.uniform(-0.15, 0.15), (1.75, 1.15)[i % 2] * r.uniform(0.94, 1.06)
        p.socket(f"plant.{i + 1}", q * cos(a), q * sin(a), 0.80)
    for i in range(4):
        a = tau * i / 4 + 0.4
        p.light(3.9 * cos(a), 3.9 * sin(a), 0.3, "emit_b", 12, 0.35)
    c = 2.6
    p.solid((-3.5, -1.5, 3.5, 1.5, 0.92), (-1.5, -3.5, 1.5, 3.5, 0.92), (-c, -c, c, c, 0.92))


@fitting("planter.round", (3, 3, 0.8), "Round planter with a seat ring for halls", "green")
def _(p):
    round_planter(p, 0, 0.80, 1.44, 6, 0.74, False)
    p.socket("tree", 0, 0, 0.66)
    for i in range(6):
        a = tau * i / 6 + 0.2
        p.socket(f"plant.{i + 1}", 0.50 * cos(a), 0.50 * sin(a), 0.66)
    p.light(0, -1.7, 0.3, "emit_b", 8, 0.3)
    p.light(1.2, 1.2, 0.3, "emit_b", 6, 0.3)
    p.solid((-1.42, -0.6, 1.42, 0.6, 0.74), (-0.6, -1.42, 0.6, 1.42, 0.74), (-1.05, -1.05, 1.05, 1.05, 0.74))


# ---- trees ----------------------------------------------------------------------------------------
def limb(p, points, r0, r1, sides=8):
    pts = fillet(points, 0.35, steps=2)
    n = len(pts)
    sides = 5 if p.lod else sides
    for i in range(n - 1):
        a, b = Vector(pts[i]), Vector(pts[i + 1])
        ra, rb = (r0 + (r1 - r0) * k / (n - 1) for k in (i, i + 1))
        t = (b - a).normalized()
        u = t.cross(Vector((0.3, 1, 0.1))).normalized()
        w = t.cross(u)
        for k in range(sides):
            c0, c1 = tau * k / sides, tau * (k + 1) / sides
            d0, d1 = u * cos(c0) + w * sin(c0), u * cos(c1) + w * sin(c1)
            p.face("trim", [a + d0 * ra, a + d1 * ra, b + d1 * rb, b + d0 * rb], [d0, d1, d1, d0], 0.85)


def crown(p, seed, clouds, size):
    """Leaf clouds: a dark core with big single leaves set on it like shingles, lighter to the top."""
    r = Random(seed)
    top = max(z + q for _, _, z, q in clouds)
    low = min(z - q for _, _, z, q in clouds)
    for x, y, z, q in clouds:
        p.lathe("secondary", [(0, z - q * 0.42), (q * 0.62, z - q * 0.32), (q * 0.74, z + q * 0.05), (q * 0.5, z + q * 0.48), (0, z + q * 0.62)], (x, y), 9, r.uniform(0, 1), shade=0.5, sharp=0.2)
        n = max(24, min(64, int(9 * (q / size) ** 2)))
        n = n // 2 if p.lod else n
        for i in range(n):
            # Even spread over the cloud (golden angle), skipping the hidden underside.
            v = 1 - 1.62 * (i + 0.5) / n
            a = i * 2.39996 + seed
            s = (1 - v * v) ** 0.5
            d = Vector((s * cos(a), s * sin(a), v))
            c = Vector((x, y, z)) + Vector((d.x * q * 0.80, d.y * q * 0.80, d.z * q * 0.60))
            k = size * r.uniform(0.80, 1.2) * (1.35 if p.lod else 1)
            tilt = (d + Vector((r.uniform(-0.35, 0.35), r.uniform(-0.35, 0.35), 0.25))).normalized()
            down = (Vector((d.x, d.y, -0.55 - 0.5 * v)) - tilt * tilt.dot(Vector((d.x, d.y, -0.55 - 0.5 * v)))).normalized()
            side = tilt.cross(down)
            quad = [c - down * k * 0.55, c + side * k * 0.42, c + down * k * 0.65, c - side * k * 0.42]
            ridge = c + tilt * k * 0.16
            t = ((c.z - low) / (top - low))
            slot = "accent" if t > 0.62 and r.random() < 0.45 else "primary" if t > 0.25 or r.random() < 0.4 else "secondary"
            shade = 0.55 + 0.5 * t + r.uniform(-0.07, 0.07)
            for m in range(0, 4):
                tri = [quad[m], quad[(m + 1) % 4], ridge]
                f = (tri[1] - tri[0]).cross(tri[2] - tri[0])
                if f.dot(tilt) < 0:
                    tri = tri[::-1]
                p.face(slot, tri, [(tilt * 0.6 + f.normalized() * (1 if f.dot(tilt) > 0 else -1) * 0.6 + d * 0.4)] * 3, shade * (1.0 if m in (0, 3) else 0.86))


@fitting("tree.broad", (5.4, 5.4, 6.2), "Broad tree for the Atrium; stands on the planter's tree socket", "green")
def _(p):
    with p.pin("leaf"):
        for a in range(5):
            y = tau * a / 5 + 0.3
            limb(p, [(0.62 * cos(y), 0.62 * sin(y), -0.03), (0.26 * cos(y), 0.26 * sin(y), 0.12), (0, 0, 0.7)], 0.05, 0.15, 6)
        limb(p, [(0, 0, -0.05), (0.08, -0.04, 1.2), (-0.04, 0.05, 2.4), (0.0, 0.0, 3.6)], 0.24, 0.12, 9)
        clouds = [(0.0, 0.0, 4.55, 1.75)]
        for i, (a, r, z, q) in enumerate(((0.2, 1.35, 3.95, 1.30), (1.5, 1.30, 4.30, 1.15), (2.7, 1.45, 3.75, 1.25), (3.9, 1.25, 4.15, 1.25), (5.1, 1.45, 3.85, 1.30))):
            limb(p, [(0, 0, 2.1 + 0.18 * i), (0.5 * r * cos(a), 0.5 * r * sin(a), 3.0), (r * cos(a), r * sin(a), z - 0.1)], 0.09, 0.03, 6)
            clouds.append((r * cos(a), r * sin(a), z, q))
        crown(p, 4, clouds, 0.66)
    p.solid((-0.3, -0.3, 0.3, 0.3, 4))


@fitting("tree.small", (2.6, 2.6, 3.4), "Small tree for round planters", "green")
def _(p):
    with p.pin("leaf"):
        limb(p, [(0, 0, -0.05), (0.06, 0.02, 0.8), (-0.03, -0.03, 1.5), (0, 0, 2.2)], 0.10, 0.05, 7)
        clouds = [(0.0, 0.0, 2.50, 0.86)]
        for a, r, z, q in ((0.4, 0.58, 2.15, 0.64), (2.4, 0.60, 2.25, 0.60), (4.4, 0.58, 2.02, 0.66)):
            limb(p, [(0, 0, 1.15), (r * 0.5 * cos(a), r * 0.5 * sin(a), 1.7), (r * cos(a), r * sin(a), z)], 0.045, 0.02, 5)
            clouds.append((r * cos(a), r * sin(a), z, q))
        crown(p, 9, clouds, 0.38)
    p.solid((-0.15, -0.15, 0.15, 0.15, 3))
