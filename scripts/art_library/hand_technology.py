"""Blender fitting bench for handhelds with a published T1 rig.

The source mesh retains its original transforms and action channels. Builders can
replace a solid, add a local cover pivot or expose the heat core of a moving part.
"""

import math, json, sys
from pathlib import Path
from collections import defaultdict
from copy import deepcopy
import bpy
from rifle_technology_pack import (
    ROOT,
    unpack as values,
    read_glb,
    attach,
    pack_groups,
    archive,
)


def load(name, lod):
    for family in ("first-guns", "military-guns", "military-guns-r002", "field-items"):
        doc = json.loads(
            (ROOT / "packages/content/src" / f"{family}.catalog.json").read_text()
        )
        if "item." + name in doc["items"]:
            d = ROOT / "assets/runtime/crew" / doc["revision"]
            f = doc["items"]["item." + name]["files"]["lod" + str(lod)]
            break
    else:
        raise KeyError(name)
    g, data = read_glb(d / f["file"])
    return g, data, f["tris"]


def vox(v):
    return (32 * v[0], -32 * v[2], 32 * v[1])


def pos(v, scale=1 / 32):
    return (v[0] * scale, v[2] * scale, -v[1] * scale)


def key(n):
    return n["name"][5:] if n["name"].startswith("part.") else "body"


def parts(g, b):
    for n in g["nodes"]:
        if "mesh" not in n:
            continue
        origin = vox(n.get("translation", [0] * 3))
        mesh = g["meshes"][n["mesh"]]
        for p in mesh["primitives"]:
            mat = g["materials"][p["material"]]["name"].split("@")[0][5:]
            P, N, C = [
                values(g, b, p["attributes"][k])
                for k in ["POSITION", "NORMAL", "COLOR_0"]
            ]
            at = [tuple(u + v for u, v in zip(vox(q), origin)) for q in P]
            ix = [q for q, in values(g, b, p["indices"])]
            links = defaultdict(set)
            tri = {}
            for j in range(0, len(ix), 3):
                tri[j] = ix[j : j + 3]
                for i in tri[j]:
                    links[at[i]].add(j)
            while tri:
                todo = {next(iter(tri))}
                fv = []
                while todo:
                    j = todo.pop()
                    if j not in tri:
                        continue
                    vs = tri.pop(j)
                    fv.extend(vs)
                    for i in vs:
                        todo.update(links.pop(at[i], ()))
                bounds = [(min(a), max(a)) for a in zip(*(at[i] for i in fv))]
                yield key(n), mat, bounds, [(at[i], N[i], C[i]) for i in fv]


P, S, M, A, Dk, E, B = (
    "primary",
    "secondary",
    "metal",
    "accent",
    "dark",
    "emit_a",
    "emit_b",
)


class Bench:
    def __init__(self, name, t, lod):
        self.name, self.t, self.lod = name, t, lod
        self.g, self.source, self.cap = load(name, lod)
        self.origin = {
            key(n): vox(n.get("translation", [0] * 3))
            for n in self.g["nodes"]
            if "mesh" in n
        }
        self.orig = list(parts(self.g, self.source))
        self.vent_parent = "body"
        self.build = []
        self.node = "body"
        self.fine = False

    def profile(self, points, a, b, mat, axis=0, s=0.94):
        if self.fine and self.lod:
            return
        if (
            sum(
                x * w - y * z for (x, y), (z, w) in zip(points, points[1:] + points[:1])
            )
            < 0
        ):
            points = points[::-1]
        v = [((h, u, w), (w, h, u), (u, w, h))[axis] for h in [a, b] for u, w in points]
        n = len(points)
        f = [list(reversed(range(n))), list(range(n, n * 2))] + [
            (i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)
        ]
        self.build.append([self.node, mat, v, f, s, self.fine])

    def box(self, x0, x1, y0, y1, z0, z1, m, s=0.94):
        self.profile([(y0, z0), (y1, z0), (y1, z1), (y0, z1)], x0, x1, m, s=s)

    def bar(self, w, y0, y1, z0, z1, m, r=0.18, s=0.94):
        r = min(r, (y1 - y0) * 0.39, (z1 - z0) * 0.39)
        if self.lod or r < 0.06:
            self.box(-w, w, y0, y1, z0, z1, m, s)
            return
        self.profile(
            [
                (y0, z0 + r),
                (y0 + r, z0),
                (y1 - r, z0),
                (y1, z0 + r),
                (y1, z1 - r),
                (y1 - r, z1),
                (y0 + r, z1),
                (y0, z1 - r),
            ],
            -w,
            w,
            m,
            s=s,
        )

    def cheek(self, w, th, points, m, both=True, s=0.94):
        self.profile(points, w - th, w, m, s=s)
        if both:
            self.profile(points, -w, -w + th, m, s=s)

    def rib(self, w, y, z, l, h, sk, m, both=True, d=0.3):
        self.cheek(
            w, d, [(y, z), (y + l, z), (y + l + sk, z + h), (y + sk, z + h)], m, both
        )

    def tube(self, r, y0, y1, z, m, x=0):
        if self.lod:
            self.box(x - r, x + r, y0, y1, z - r, z + r, m)
            return
        self.profile(
            [
                (z + r * math.cos(a * math.pi / 4), x + r * math.sin(a * math.pi / 4))
                for a in range(8)
            ],
            y0,
            y1,
            m,
            axis=1,
        )

    def pivot(self, x, y, z, r, m, both=True):
        self.cheek(
            x,
            0.29,
            [
                (y + r * math.cos(j * math.pi / 4), z + r * math.sin(j * math.pi / 4))
                for j in range(8)
            ],
            m,
            both,
        )

    def compile(self):
        mesh = bpy.data.meshes.new(self.name)
        verts = []
        faces = []
        owner = []
        for i, (_, _, v, f, _, _) in enumerate(self.build):
            base = len(verts)
            verts.extend(v)
            faces.extend(tuple(base + j for j in q) for q in f)
            owner.extend([i] * len(f))
        mesh.from_pydata(verts, [], faces)
        mesh.update()
        mesh.calc_loop_triangles()
        result = [[] for q in self.build]
        for tri in mesh.loop_triangles:
            ix = owner[tri.polygon_index]
            sh = self.build[ix][4]
            for j in tri.vertices:
                result[ix].append(
                    (tuple(mesh.vertices[j].co), pos(tri.normal, 1.0), (sh,) * 3)
                )
        bpy.data.meshes.remove(mesh)
        return [(row[0], row[1], vs, row[-1]) for row, vs in zip(self.build, result)]

    def write(self, filterfn, *, cooler=True):
        # Keep the original glTF scene, rigs, animation accessors and carried frames.
        pending = []
        for n, mat, b, vs in self.orig:
            (u, v), (y0, y1), (z0, z1) = b
            m = filterfn(
                n,
                mat,
                (y0 + y1) / 2,
                (z0 + z1) / 2,
                max(abs(u), abs(v)),
                y0,
                y1,
                z0,
                z1,
            )
            if not m:
                continue
            if not isinstance(m, str):
                m, sx, sy, sz = m
                vs = [
                    (
                        (
                            p[0] * sx,
                            (p[1] - (y0 + y1) / 2) * sy + (y0 + y1) / 2,
                            (p[2] - (z0 + z1) / 2) * sz + (z0 + z1) / 2,
                        ),
                        N,
                        C,
                    )
                    for p, N, C in vs
                ]
            pending.append([n, m, vs, False])
        if self.build:
            pending += self.compile()
        total = sum(len(q[2]) for q in pending) // 3
        if total > self.cap:
            raise ValueError((self.name, self.t, total, self.cap))
        groups = defaultdict(list)
        mats = {m["name"].split("@")[0][5:]: m for m in self.g["materials"]}
        for part, material, vertices, _ in pending:
            if not vertices:
                continue
            slot, _, role = material.partition("@")
            if slot not in mats and self.lod:
                # A low detail export can omit the original metal or accent swatch.
                near = load(self.name, 0)[0]
                mats[slot] = next(
                    m
                    for m in near["materials"]
                    if m["name"].startswith("slot:" + slot + "@")
                )
                self.g["materials"].append(mats[slot])
            mat = mats[slot]
            label = mat["name"]
            if role:
                label = label.split("@")[0] + "@" + role
                if not any(q["name"] == label for q in self.g["materials"]):
                    clone = deepcopy(mat)
                    clone["name"] = label
                    self.g["materials"].append(clone)
            origin = self.origin[
                (
                    self.vent_parent
                    if part == "vent"
                    else "mag" if part == "rounds" else part
                )
            ]
            target = part if part in ("body", "vent", "rounds") else "part." + part
            tri = [
                (pos(tuple(q - w for q, w in zip(p, origin))), N, C)
                for p, N, C in vertices
            ]
            groups[target, label].extend(
                tuple(tri[i : i + 3]) for i in range(0, len(tri), 3)
            )
        if (
            cooler
            and self.t > 1
            and (
                not any(n == "vent" for n, _ in groups)
                or not any(m.endswith("@core") for _, m in groups)
            )
        ):
            raise ValueError(("cooler", self.name, self.t, self.lod))
        self.groups = attach(
            self.g,
            groups,
            "part." + self.vent_parent if self.vent_parent != "body" else "body",
        )
        print(self.name, self.t, self.lod, total, self.cap)


def export(*builders):
    out = Path(sys.argv[sys.argv.index("--") + 1]) / "packed"
    out.mkdir(exist_ok=True, parents=True)
    for builder in builders:
        name = builder.__name__
        for lod in (0, 1):
            models = []
            groups = []
            first = (
                1 if name == "heavy_gun" or lod and name in ("shotgun", "pistol") else 2
            )
            for t in range(first, 6):
                bench = Bench(name, t, lod)
                builder(bench)
                models.append((bench.g, bench.source))
                groups.append(bench.groups)
            pack_groups(name, ".lod1" if lod else "", out, first, models, groups)
        archive(name, out)


def butt(i, start, end, z, scale=1):
    t = i.t
    h = 1.85 * scale
    w = scale * [0, 0, 1.44, 1.08, 0.78, 0.93][t]
    if t == 2:
        i.bar(
            w, start, end, z - h, z + h, P if i.name == "vantage_ballistic" else S, 0.33
        )
        i.rib(
            w + 0.08,
            start + 0.45,
            z - h + 0.74,
            end - start - 1.61,
            h,
            0.61,
            P if i.name == "vantage_ballistic" else M,
            d=0.18,
        )
    elif t == 3:
        i.bar(w, start, end, z + 0.5, z + h, P)
        i.profile(
            [(start, z - h), (start, z - h + 0.86), (end, z + 0.84), (end, z - 0.7)],
            -w,
            w,
            S,
        )
        if not i.lod:
            i.pivot(w + 0.1, end - 0.87, z + 0.66, 0.56, A)
    elif t == 4:
        i.profile(
            [
                (start, z - 0.42),
                (end - 0.8, z - 1.16),
                (end, z - 0.92),
                (end, z + 1.44),
                (start, z + 1.23),
            ],
            -w,
            w,
            P,
        )
        i.bar(0.68, start, end, z - h, z - h + 0.45, S, 0)
        if not i.lod:
            i.rib(w + 0.07, start + 0.32, z + 0.19, end - start - 1.22, 0.44, 0.32, A)
    else:
        for d in [-1, 1]:
            i.bar(w, start, end, z + d * h * 0.73 - 0.35, z + d * h * 0.73 + 0.35, P, 0)
        i.bar(0.43, start, end, z - 0.38, z + 0.38, M, 0)
        if not i.lod:
            for n in range(4):
                p = start + 0.14 + n * (end - start - 0.65) / 4
                i.profile(
                    [
                        (p, z - 0.75),
                        (p + 0.35, z - 0.75),
                        (p + 0.76, z + 0.75),
                        (p + 0.38, z + 0.75),
                    ],
                    -0.71,
                    0.71,
                    A,
                )


def jacket(i, a, b, z, r=1.48, core=True, plasma=False):
    t = i.t
    L = b - a
    if core:
        i.tube(r * 0.49, a - 0.18, b + 0.19, z, (B if plasma else M) + "@core")
    if t == 2:
        i.bar(r, a, b, z - r, z + r - 0.48, S + "@core", 0.53)
        i.bar(r, a, b, z + r - 0.48, z + r, S, 0.15)
        i.build[-1][0] = "vent"
        for y in [a + 0.22, b - 1.28]:
            i.bar(r + 0.09, y, y + 1.02, z - r - 0.1, z + r + 0.11, P, 0.14)
        if not i.lod:
            for n in range(3):
                i.rib(
                    r + 0.11, a + L * (0.22 + n * 0.17), z - 0.8, 0.56, 1.56, 0.37, Dk
                )
    elif t == 3:
        i.profile(
            [
                (a, z - r),
                (a + L * 0.2, z - r),
                (a + L * 0.36, z + r * 0.5),
                (b - 0.58, z + r * 0.5),
                (b, z + r),
                (a, z + r + 0.35),
            ],
            -r,
            r,
            P,
        )
        i.build[-1][0] = "vent"
        i.profile(
            [
                (a, z - r),
                (b - 0.78, z - r),
                (b, z - r * 0.43),
                (b, z + r),
                (b - 1.36, z + r),
                (b - 2, z - r * 0.53),
                (a, z - r * 0.53),
            ],
            -r + 0.1,
            r - 0.1,
            S,
        )
        if not i.lod:
            for n in range(3):
                y = a + L * (0.37 + 0.125 * n)
                i.tube(r * 0.84, y, y + L * 0.064, z, M + "@core")
            i.pivot(r + 0.19, a + 0.98, z, 0.61, A)
    elif t == 4:
        i.profile(
            [
                (a, z - r),
                (b - 0.82, z - r),
                (b, z - 0.36),
                (a + L * 0.36, z - 0.36),
                (a + L * 0.18, z + r),
                (a, z + r),
            ],
            -r,
            r,
            P,
        )
        i.tube(r * 0.92, b - 1.49, b - 0.59, z, A + "@core")
        i.bar(0.68, a, b - 1.04, z + 1.25, z + 1.55, S, 0.07)
        i.build[-1][0] = "vent"
        if not i.lod:
            for n in range(4):
                y = a + L * (0.26 + 0.116 * n)
                i.profile(
                    [
                        (y, z - 0.49),
                        (y + 0.5, z - 0.49),
                        (y + 1.16, z + 1.34),
                        (y + 0.64, z + 1.34),
                    ],
                    -r + 0.12,
                    r - 0.12,
                    P,
                )
            i.rib(r + 0.05, a + 0.52, z - r + 0.3, L * 0.63, 0.48, 0.45, S)
    else:
        for d in [-1, 1]:
            at = len(i.build)
            if i.lod:
                i.bar(
                    r * 0.91,
                    a,
                    b,
                    z + d * r * 0.88 - 0.33,
                    z + d * r * 0.88 + 0.33,
                    P,
                    0,
                )
            else:
                i.rib(
                    r * 0.92,
                    a,
                    z + d * r * 0.89 - 0.28,
                    L - 0.32,
                    0.61,
                    0.23,
                    P,
                    d=0.72,
                )
            if d == 1:
                for solid in i.build[at:]:
                    solid[0] = "vent"
        for n in range(2 if i.lod else 6):
            p = a + 0.24 + n * (L - 0.56) / (2 if i.lod else 6)
            i.tube(
                r * 0.82,
                p,
                p + L * (0.26 if i.lod else 0.097),
                z,
                (A if not plasma else S) + "@core",
            )
        if not i.lod:
            for p in [a + 0.05, a + L * 0.48, b - 0.91]:
                i.profile(
                    [
                        (p, z - r),
                        (p + 0.43, z - r),
                        (p + 0.91, z + r),
                        (p + 0.47, z + r),
                    ],
                    -r - 0.08,
                    r + 0.08,
                    S,
                )
