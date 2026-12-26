"""Reusable Orbital machine parts. Metres, Z up, front +Y. One Block per asset.

Fan and louver indices must be unique per axis on one mount. The rotor slot is
reserved for reactor collars. Use fan(axis=1) for a horizontal pump instead.
sample is for offline art reviews only. Game inputs come from machine-state.ts.
"""

from math import cos, pi, sin, tau

STATES = (
    "off",
    "starting",
    "idle",
    "working",
    "overloaded",
    "damaged",
    "broken",
    "repaired",
)


def sample(state, seconds, load=0.75, damage=0, charge=0.5):
    """A pose for a sheet or clip. seconds starts at zero on entering a state."""
    if state not in STATES + (
        "charging",
        "empty",
        "loading",
        "blocked",
        "waiting",
        "hit",
        "collapsed",
    ):
        raise ValueError(state)
    hot = state == "overloaded"
    damage = (
        1
        if state == "broken"
        else max(0.48, damage)
        if state == "damaged"
        else 0
        if state == "repaired"
        else damage
    )
    running = state not in ("off", "broken", "collapsed")
    up = min(1, max(0, seconds / 2.4)) if state == "starting" else float(running)
    load = (
        1
        if hot
        else 0
        if state in ("idle", "waiting", "blocked", "empty")
        else min(1, max(0, load))
    )
    heat = up * (0.15 + 0.85 * load)
    rate = (1.5 if hot else 0.18 + 0.82 * load) * (1 - 0.7 * damage)
    pulse = 0.5 + 0.5 * cos(seconds * (2.6 + 10.6 * load**2))
    angle = rate * 6.71 * seconds
    if state == "starting":
        angle = rate * 6.71 * (seconds * up / 2 if seconds < 2.4 else seconds - 1.2)
    if damage:
        angle += 0.09 * sin(seconds * 6) * damage
    return dict(
        speed=up * rate,
        open=heat * (1 - 0.6 * damage),
        heat=heat,
        light=up * (1.5 if hot else 0.45 + 0.55 * load) * (1 - 0.7 * damage),
        damage=damage,
        charge=0 if state == "empty" else charge,
        angle=angle if running else 0,
        pulse=pulse if running else 0,
    )


class Machine:
    block = None

    def __init__(s, name):
        from orbital_kit import Block

        s.p = (s.block or Block)(name)

    # ---- bodies
    def box(s, slot, x, y, z, w, d, h, c=0.03):
        s.p.panel(slot, x - w / 2, z - h / 2, w, h, y - d / 2, y + d / 2, c, c * 0.32)

    def boxb(s, slot, x, y, z, w, d, h, c=0.03):  # chamfer to the back
        s.p.panel(slot, x - w / 2, z - h / 2, w, h, y + d / 2, y - d / 2, c, c * 0.32)

    def slab(s, slot, x, y, z, w, d, h, c=0.05, lip=0.014):  # chamfer on top
        s.p.panel(
            slot, x - w / 2, y - d / 2, w, d, z - h / 2, z + h / 2, c, lip, top=True
        )

    def lathe(s, slot, c, prof, sides=20, axis=2, phase=0.5):
        p = s.p
        prev = None
        for t, r in prof:
            ring = []
            for i in range(sides):
                a = tau * (i + phase) / sides
                v = list(c)
                v[axis] += t
                v[(axis + 1) % 3] += r * cos(a)
                v[(axis + 2) % 3] += r * sin(a)
                ring.append(len(p.verts))
                p.verts.append(tuple(v))
            if prev is None:
                p.faces.append(ring[::-1])
                p.slots.append(slot)
            else:
                for i in range(sides):
                    p.faces.append([prev[i - 1], prev[i], ring[i], ring[i - 1]])
                    p.slots.append(slot)
            prev = ring
        p.faces.append(prev)
        p.slots.append(slot)

    def cyl(s, slot, c, l, r, axis=2, sides=20, b=None):
        b = min(0.014, l * 0.3, r * 0.25) if b is None else b
        s.lathe(
            slot,
            c,
            [(-l / 2, r - b), (-l / 2 + b, r), (l / 2 - b, r), (l / 2, r - b)]
            if b
            else [(-l / 2, r), (l / 2, r)],
            sides,
            axis,
        )

    def rod(s, slot, c, l, r, axis=2, sides=8):
        s.lathe(slot, c, [(-l / 2, r), (l / 2, r)], sides, axis)

    def sector(s, slot, c, r0, r1, h, a0, a1, n=4, b=0.012):
        """A piece of a ring: machined shells, yokes, pillars. Angles in degrees, 90 = front."""
        p = s.p
        start = len(p.verts)
        a0, a1 = a0 * pi / 180, a1 * pi / 180
        for i in range(n + 1):
            a = a0 + (a1 - a0) * i / n
            for r, z in (
                (r0, -h / 2),
                (r1 - b, -h / 2),
                (r1, -h / 2 + b),
                (r1, h / 2 - b),
                (r1 - b, h / 2),
                (r0, h / 2),
            ):
                p.verts.append((c[0] + r * cos(a), c[1] + r * sin(a), c[2] + z))
        k = 6
        for i in range(n):
            for j in range(k):
                q = start + i * k
                j2 = (j + 1) % k
                p.faces.append([q + j, q + k + j, q + k + j2, q + j2])
                p.slots.append(slot)
        p.faces.append([start + j for j in range(k)])
        p.slots.append(slot)
        p.faces.append([start + n * k + j for j in reversed(range(k))])
        p.slots.append(slot)

    def pipe(s, slot, pts, r, sides=8, bend=0.07, seg=3):
        """A bent pipe with round elbows."""
        from mathutils import Vector

        pts = [Vector(q) for q in pts]
        path = [pts[0]]
        for a, b, c in zip(pts, pts[1:], pts[2:]):
            u = (b - a).normalized()
            v = (c - b).normalized()
            k = min(bend, (b - a).length * 0.48, (c - b).length * 0.48)
            s0, s1 = b - u * k, b + v * k
            for i in range(seg + 1):
                t = i / seg
                path.append(s0 * (1 - t) ** 2 + b * 2 * t * (1 - t) + s1 * t * t)
        path.append(pts[-1])
        p = s.p
        prev = None
        t0 = (path[1] - path[0]).normalized()
        n = t0.orthogonal().normalized()
        for i, q in enumerate(path):
            t = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
            n = (n - t * n.dot(t)).normalized()
            m = t.cross(n)
            ring = []
            for j in range(sides):
                a = tau * (j + 0.5) / sides
                ring.append(len(p.verts))
                p.verts.append(tuple(q + n * r * cos(a) + m * r * sin(a)))
            if prev is None:
                p.faces.append(ring[::-1])
                p.slots.append(slot)
            else:
                for j in range(sides):
                    p.faces.append([prev[j - 1], prev[j], ring[j], ring[j - 1]])
                    p.slots.append(slot)
            prev = ring
        p.faces.append(prev)
        p.slots.append(slot)

    # ---- parts of a machine
    def bolts(s, c, r, n, size=0.02, h=0.02, slot="metal", phase=0):
        for i in range(n):
            a = tau * (i + phase) / n
            s.rod(slot, (c[0] + r * cos(a), c[1] + r * sin(a), c[2]), h, size, 2, 6)

    def flange(s, c, r, axis=2, slot="metal", t=0.035):
        s.cyl(slot, c, t, r, axis, 10, 0.006)

    def rotor(s, z, r, n=12, h=0.1, d=0.085, w=0.09, cx=0, cy=0):
        """The turning collar: blades that pump coolant through the coils."""
        for i in range(n):
            a = tau * i / n
            p = s.p
            st = len(p.verts)
            s.box("rotor", 0, 0, 0, w, d, h, 0.014)
            for k in range(st, len(p.verts)):
                t = p.verts[k][2]
                # blade stands on the ring, turned with it
                px, py = p.verts[k][0], p.verts[k][1] + r
                b = a - pi / 2
                p.verts[k] = (
                    cx + px * cos(b) - py * sin(b),
                    cy + px * sin(b) + py * cos(b),
                    z + t,
                )

    def plates(s, x, y, z, w, d, h, n, ends="secondary", fin="metal", c=0.02):
        """A plate cooler: thin plates between two end plates, held by four bolts. Plates lie flat, stacked upwards."""
        e = 0.035
        s.slab(ends, x, y, z - h / 2 + e / 2, w, d, e, c, 0.006)
        s.slab(ends, x, y, z + h / 2 - e / 2, w, d, e, c, 0.01)
        gap = (h - 2 * e) / n
        for i in range(n):
            s.slab(
                fin,
                x,
                y,
                z - h / 2 + e + gap * (i + 0.5),
                w - 0.03,
                d - 0.03,
                gap * 0.52,
                c * 0.7,
                0,
            )
        for a in (-1, 1):
            for b in (-1, 1):
                s.rod(
                    "metal",
                    (x + a * (w / 2 - 0.022), y + b * (d / 2 - 0.022), z),
                    h + 0.03,
                    0.013,
                    2,
                    6,
                )

    def pump(s, x, y, z, r=0.085, l=0.2, axis=2, body="orange"):
        """Wheel case below, motor with ribs on top, cable gland."""
        o = [0, 0, 0]
        o[axis] = 1
        at = lambda t: (x + o[0] * t, y + o[1] * t, z + o[2] * t)
        s.cyl("metal", at(0), 0.075, r * 1.25, axis, 12)
        s.cyl(body, at(0.04 + l / 2), l, r, axis, 12)
        for k in range(3):
            s.cyl("trim", at(0.04 + l * (0.25 + 0.25 * k)), 0.018, r * 1.1, axis, 12, 0)
        s.cyl("metal", at(0.04 + l + 0.012), 0.03, r * 0.62, axis, 10)

    def hatch(s, x, y, z, w, h, locks=4, slot="primary", handle=True):
        """Service hatch to the front: frame, lid, hinges, handle, quarter-turn locks."""
        s.box("trim", x, y, z, w + 0.05, 0.02, h + 0.05, 0.03)
        s.box(slot, x, y + 0.018, z, w, 0.026, h, 0.025)
        for i in range(locks):
            a = -1 if i % 2 else 1
            b = -1 if i < 2 else 1
            s.rod(
                "metal",
                (x + a * (w / 2 - 0.035), y + 0.036, z + b * (h / 2 - 0.035)),
                0.016,
                0.016,
                1,
                6,
            )
        if handle:
            for a in (-1, 1):
                s.box("metal", x + a * w * 0.2, y + 0.045, z, 0.022, 0.045, 0.022, 0)
            s.box("metal", x, y + 0.068, z, w * 0.4 + 0.022, 0.02, 0.026, 0.004)

    def console(s, x, y, z, w, h, d=0.16, level=1, slot="primary"):
        """Diagnostics: display with the four phases, warning line, type plate with five squares."""
        s.box(slot, x, y - d / 2, z, w, d, h, 0.035)
        s.box("trim", x, y + 0.004, z + 0.03, w - 0.07, 0.03, h - 0.13, 0.018)
        k = (w - 0.13) / 6
        for i in range(6):
            s.box(
                "trace.%d" % (i % 4),
                x - (w - 0.13) / 2 + k * (i + 0.5),
                y + 0.024,
                z + 0.012,
                k * 0.55,
                0.014,
                (0.3 + (i * 7 % 5) * 0.13) * (h - 0.2),
                0,
            )
        s.box("alarm", x, y + 0.024, z + h / 2 - 0.06, w - 0.16, 0.014, 0.014, 0)
        for i in range(5):
            s.box(
                "metal" if i < level else "trim",
                x - 0.052 + 0.026 * i,
                y + 0.003,
                z - h / 2 + 0.032,
                0.017,
                0.012,
                0.017,
                0,
            )

    def window(s, z, r, claws, n=20):
        """Sight glass on the core, in the head: you see from above whether it burns."""
        s.cyl("metal", (0, 0, z), 0.05, r + 0.045, 2, n)
        s.cyl("trim", (0, 0, z + 0.012), 0.05, r + 0.012, 2, n, 0)
        s.cyl("core.1", (0, 0, z + 0.022), 0.05, r, 2, n, 0.01)
        for i in range(claws):
            a = tau * (i + 0.5) / claws
            s.sector(
                "metal",
                (0, 0, z + 0.03),
                r - 0.02,
                r + 0.085,
                0.045,
                a * 180 / pi - 9,
                a * 180 / pi + 9,
                1,
                0.006,
            )

    def fins(s, z, r0, r1, h, n, slot="metal", t=0.012):
        """Standing fins round a head, turned from the same piece."""
        for i in range(n):
            a = tau * (i + 0.5) / n
            k = t / 2
            p = s.p
            st = len(p.verts)
            for rr in (r0, r1):
                for q, zz in ((-k, -h / 2), (k, -h / 2), (k, h / 2), (-k, h / 2)):
                    zz2 = zz - (h * 0.25 if rr == r1 and zz > 0 else 0)
                    p.verts.append(
                        (rr * cos(a) - q * sin(a), rr * sin(a) + q * cos(a), z + zz2)
                    )
            f = [st + i for i in range(8)]
            p.faces += [[f[3], f[2], f[1], f[0]], [f[4], f[5], f[6], f[7]]] + [
                [f[j], f[(j + 1) % 4], f[4 + (j + 1) % 4], f[4 + j]] for j in range(4)
            ]
            p.slots += [slot] * 6

    def valve(s, x, y, z, r=0.035):
        s.rod("metal", (x, y, z + 0.025), 0.05, r * 0.6, 2, 8)
        s.cyl("orange", (x, y, z + 0.06), 0.03, r, 2, 8, 0.006)

    def foot(s, w, d, c=0.07):
        s.slab("trim", 0, 0, 0.05, w, d, 0.1, c, 0.02)
        s.slab("secondary", 0, 0, 0.14, w - 0.1, d - 0.1, 0.08, c * 0.8, 0.012)
        for a in (-1, 1):
            for b in (-1, 1):
                s.rod(
                    "metal",
                    (a * (w / 2 - 0.055), b * (d / 2 - 0.055), 0.108),
                    0.03,
                    0.028,
                    2,
                    6,
                )

    def coils(s, z, n, h, r, gap, inner):
        """The four phases of the field round the core, each with its ring of ions."""
        for i in range(n):
            t = z + (i - (n - 1) / 2) * (h + gap)
            s.cyl("core.%d" % i, (0, 0, t), h, r, 2, 20, 0.016)
            s.cyl("ion", (0, 0, t), h * 0.16, r + 0.006, 2, 20, 0)

    def fan(s, x, y, z, r=0.15, axis=2, index=0, n=8, slot="metal"):
        """Exposed impeller. Axis 2 is up, 1 front, 0 across the socket."""
        tag = ("gyro", "blower", "fan")[axis] + str(index)
        p = s.p
        start = len(p.faces)
        s.rod(slot, (x, y, z), r * 0.28, r * 0.26, axis, 10)
        for i in range(n):
            a = tau * i / n
            v0 = len(p.verts)
            s.slab(slot, 0, 0, 0, 0.78 * r, 0.34 * r, 0.10 * r, 0.06 * r, 0)
            for k in range(v0, len(p.verts)):
                u, v, w = p.verts[k]
                u += r * 0.59
                w += v * 0.37
                v += 0.22 * (u - r * 0.59)
                pt = [x, y, z]
                pt[axis] += w
                pt[(axis + 1) % 3] += u * cos(a) - v * sin(a)
                pt[(axis + 2) % 3] += u * sin(a) + v * cos(a)
                p.verts[k] = tuple(pt)
        p.joint(start, tag)

    def louver(s, x, y, z, w, h, index=0, slot="secondary"):
        """One front shutter hinged through its centre. Allow h/2 on either side."""
        start = len(s.p.faces)
        s.box(slot, x, y, z, w, h * 0.18, h, min(0.012, h * 0.12))
        s.p.joint(start, "louver" + str(index))

    def cooler(s, x, y, z, w, d, h, n=5, index=0):
        """Finned core with a bank of n oscillating shutters, facing +Y."""
        s.plates(x, y, z, w, d, h, n + 2)
        for a in [-1, 1]:
            s.box(
                "primary",
                x + a * (w / 2 - 0.02),
                y + d / 2,
                z,
                0.05,
                h / n + 0.05,
                h,
                0.012,
            )
        for i in range(n):
            s.louver(
                x,
                y + d / 2 + 0.5 * h / n,
                z + h * ((i + 0.5) / n - 0.5),
                w - 0.10,
                h / n * 0.91,
                index + i,
            )

    def casing(s, x, y, z, w, d, h, index=0, slot="primary"):
        """Front service cover. Leaves a recessed service well if it breaks away."""
        s.box("dark", x, y, z, w, d, h, 0.04)
        for i in [-1, 0, 1]:
            s.box(
                "metal",
                x + i * w * 0.19,
                y + d / 2,
                z,
                w * 0.085,
                0.025,
                h * 0.65,
                0.008,
            )
        start = len(s.p.faces)
        s.hatch(x, y + d / 2 + 0.018, z, w - 0.05, h - 0.05, slot=slot)
        s.p.joint(start, "casing" + str(index))

    def drive_pump(s, x, y, z, r=0.105, l=0.20, axis=2, index=0, body="orange"):
        """Ribbed pump with exposed moving wheel on the motor end."""
        s.pump(x, y, z, r, l, axis, body)
        c = [x, y, z]
        c[axis] += l + 0.07
        s.rod("trim", c, 0.022, r, axis, 12)
        c[axis] += 0.012 + 0.15 * r
        s.fan(*c, r * 0.92, axis, index)
