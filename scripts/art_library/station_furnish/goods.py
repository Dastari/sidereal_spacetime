"""Real models for the provisions the shops sell (packages/content/src/provisions.ts) and shelf fillings
made of the same shapes. No brands: a coloured band and a plain mark only."""

from math import cos, pi, sin
from random import Random

from forms import fitting, rect, ring


def can(p, x, y, z, slot, h=0.12, r=0.032):
    p.lathe(slot, [(r * 0.9, z), (r, z + 0.008), (r, z + h - 0.012), (r * 0.82, z + h)], (x, y), 8, sharp=0.5)
    p.lathe("metal", [(r * 0.82, z + h), (0, z + h - 0.004)], (x, y), 8)
    with p.fine():
        p.lathe("metal", [(r + 0.001, z + h * 0.42), (r + 0.001, z + h * 0.62)], (x, y), 8)


def bottle(p, x, y, z, slot, h=0.24, r=0.037, cap="dark"):
    p.lathe(slot, [(r * 0.9, z), (r, z + 0.01), (r, z + h * 0.60), (r * 0.40, z + h * 0.80), (r * 0.38, z + h * 0.92)], (x, y), 8, sharp=0.6)
    p.lathe(cap, [(r * 0.46, z + h * 0.90), (r * 0.46, z + h), (0, z + h)], (x, y), 6)
    with p.fine(), p.pin("paper"):
        p.lathe("primary", [(r + 0.001, z + h * 0.18), (r + 0.001, z + h * 0.48)], (x, y), 8)


def carton(p, x, y, z, slot, w=0.12, d=0.08, h=0.18):
    p.box(slot, (x - w / 2, x + w / 2), (y - d / 2, y + d / 2), (z, z + h), 0.004)
    with p.fine(), p.pin("paper"):
        p.plate("primary", x - w * 0.34, z + h * 0.30, x + w * 0.34, z + h * 0.72, y - d / 2 - 0.001, 0)


def jar(p, x, y, z, slot, h=0.14, r=0.045):
    p.lathe(slot, [(r, z), (r, z + h * 0.76), (r * 0.86, z + h * 0.80)], (x, y), 10, sharp=0.5, shade=0.8)
    p.lathe("metal", [(r * 0.9, z + h * 0.79), (r * 0.9, z + h), (0, z + h)], (x, y), 10, shade=0.8)


def cup(p, x, y, z, slot, h=0.14, r=0.045):
    p.lathe("primary", [(r * 0.72, z), (r, z + h * 0.88)], (x, y), 12)
    p.lathe(slot, [(r * 0.80, z + h * 0.30), (r * 0.985, z + h * 0.72)], (x, y), 12)
    p.lathe("dark", [(r * 1.06, z + h * 0.87), (r * 1.06, z + h * 0.93), (r * 0.85, z + h), (0, z + h)], (x, y), 12)


def bowl(p, x, y, z, slot, r=0.09):
    p.lathe(slot, [(r * 0.50, z), (r * 0.55, z + 0.012), (r * 0.95, z + 0.07)], (x, y), 14, sharp=0.5)
    p.lathe("primary", [(r, z + 0.068), (r, z + 0.080), (r * 0.80, z + 0.092), (0, z + 0.096)], (x, y), 14, sharp=0.5)


def fold(p, x, y, z, slot, w=0.30, d=0.26, h=0.06, shade=1.0, seg=2):
    p.box(slot, (x - w / 2, x + w / 2), (y - d / 2, y + d / 2), (z, z + h), 0.02, seg, shade)
    with p.fine():
        p.box(slot, (x - w / 2 + 0.004, x + w / 2 - 0.004), (y - d / 2 - 0.004, y - d / 2 + 0.02), (z + h * 0.30, z + h * 0.62), 0, 1, shade * 0.7)


SHAPES = {
    "can": ((0.07, 0.07, 0.12), lambda p: can(p, 0, 0, 0, "primary")),
    "bottle": ((0.08, 0.08, 0.24), lambda p: bottle(p, 0, 0, 0, "trim")),
    "box": ((0.17, 0.13, 0.09), lambda p: carton(p, 0, 0, 0, "accent", 0.17, 0.13, 0.09)),
    "wrap": ((0.19, 0.07, 0.07), lambda p: (p.slab("primary", (-0.055, 0.095), (-0.035, 0.035), (0, 0.07), 0.018, 0.006), p.slab("secondary", (-0.095, -0.05), (-0.030, 0.030), (0.005, 0.062), 0.015, 0.006))),
    "bar": ((0.14, 0.05, 0.03), lambda p: (p.slab("accent", (-0.055, 0.055), (-0.025, 0.025), (0, 0.028), 0.006, 0.003), p.box("accent", (-0.07, 0.07), (-0.021, 0.021), (0.010, 0.018), 0, shade=0.7))),
    "cup": ((0.10, 0.10, 0.14), lambda p: cup(p, 0, 0, 0, "metal")),
    "bowl": ((0.18, 0.18, 0.10), lambda p: bowl(p, 0, 0, 0, "primary")),
    "glass": ((0.08, 0.08, 0.12), lambda p: (p.lathe("glass", [(0.030, 0.0), (0.040, 0.12)], (0, 0), 12), p.lathe("emit_a", [(0.0, 0.008), (0.028, 0.008), (0.036, 0.085), (0, 0.085)], (0, 0), 12, shade=0.5))),
    "fold": ((0.30, 0.26, 0.13), lambda p: (fold(p, 0, 0, 0, "trim"), fold(p, 0, 0, 0.062, "secondary"))),
}
for name, (size, make) in SHAPES.items():

    @fitting("good." + name, size, "Provision model: " + name, "goods", "pack:b" if name in ("bowl", "box") else "pack:a")
    def _(p, make=make):
        # Small hand-held goods stay whole in LOD1: the shelf that holds them decides when they go.
        lod, p.lod = p.lod, 0
        make(p)
        p.lod = lod
        p.solid()


W = 1.76  # a filling covers one board of the 2 m shelf


def row(p, seed, kinds, depth=2, gap=0.012, w=W):
    """Packs in facings of three or four, like a tidy shop shelf."""
    r = Random(seed)
    x = -w / 2
    slots = ("primary", "secondary", "accent", "trim")
    last = None
    while x < w / 2 - 0.08:
        kind = r.choice(kinds)
        slot = r.choice([s for s in slots if s != last])
        last = slot
        pw, ph = dict(can=(0.075, 0.13), bottle=(0.085, 0.25), box=(0.13, 0.20), low=(0.18, 0.11), jar=(0.10, 0.15), cup=(0.10, 0.14))[kind]
        with p.pin(r.choice(("pack:a", "pack:a", "pack:b"))):
            for _ in range(r.choice((2, 3, 3, 4))):
                if x + pw > w / 2:
                    break
                for k in range(depth):
                    y = -0.12 + k * 0.15
                    if k and p.lod:
                        continue
                    c = x + pw / 2
                    if k:  # the back row shows only between the front ones and from above
                        s = 0.5 * pw - 0.012
                        p.box(slot, (c - s, c + s), (y - s, y + s), (0, ph * (0.7 if kind == "bottle" else 1)), 0, skip="db")
                    elif kind == "can":
                        can(p, c, y, 0, slot, ph)
                    elif kind == "bottle":
                        bottle(p, c, y, 0, slot, ph)
                    elif kind == "jar":
                        jar(p, c, y, 0, slot, ph)
                    elif kind == "cup":
                        cup(p, c, y, 0, slot)
                    else:
                        carton(p, c, y, 0, slot, pw - 0.01, 0.12, ph)
                x += pw + gap
        x += 0.02


for i, (name, kinds, note) in enumerate((
    ("food", ("box", "can", "jar", "low"), "Packets, cans and jars"),
    ("drink", ("bottle", "can", "bottle", "cup"), "Bottles and cans"),
    ("mixed", ("low", "box", "jar", "bottle"), "Mixed groceries"),
)):

    @fitting("fill." + name, (1.8, 0.42, 0.3), note + " for one shelf board (socket board.<n>)", "goods")
    def _(p, i=i, kinds=kinds):
        row(p, 11 + i * 7, kinds)
        p.solid()


@fitting("fill.boxes", (1.8, 0.42, 0.34), "Grey store boxes and small cases for one shelf board", "goods")
def _(p):
    r = Random(4)
    x = -W / 2
    while x < W / 2 - 0.2:
        w = r.choice((0.26, 0.34, 0.42))
        w = min(w, W / 2 - x)
        h = r.choice((0.18, 0.24, 0.30))
        with p.pin(r.choice(("cargo:dark", "cargo:white", "cargo:amber", "paper"))):
            p.box("primary", (x, x + w), (-0.18, 0.16), (0, h), 0.012, shade=0.9)
            p.box("secondary", (x - 0.004, x + w + 0.004), (-0.185, 0.165), (h * 0.74, h + 0.006), 0.01)
            with p.fine():
                p.plate("trim", x + w * 0.25, h * 0.25, x + w * 0.75, h * 0.55, -0.1815, 0)
        x += w + 0.02
    p.solid()


@fitting("fill.books", (1.8, 0.42, 0.32), "Files and books for one shelf board", "goods")
def _(p):
    r = Random(8)
    x = -W / 2
    while x < W / 2 - 0.05:
        n = r.choice((4, 6, 7))
        kind = r.random()
        slot = r.choice(("secondary", "secondary", "trim", "accent"))
        with p.pin("paper"):
            for _ in range(n):
                w = 0.055 if kind < 0.6 else r.choice((0.03, 0.04))
                h = 0.29 if kind < 0.6 else r.uniform(0.20, 0.27)
                if x + w > W / 2:
                    break
                p.box(slot, (x, x + w - 0.003), (-0.14, 0.12), (0, h), 0.004 if not p.lod else 0, shade=r.uniform(0.8, 1.5), skip="db")
                with p.fine():
                    p.plate("primary", x + 0.010, h * 0.55, x + w - 0.013, h * 0.82, -0.1412, 0)
                x += w
        x += r.choice((0.05, 0.12, 0.2))
    p.solid()


@fitting("fill.clothes", (1.8, 0.42, 0.3), "Folded clothes for one shelf board", "goods")
def _(p):
    r = Random(3)
    for i in range(5):
        x = -W / 2 + 0.17 + i * 0.36
        for k in range(r.choice((3, 4, 4))):
            with p.pin(r.choice(("pack:b", "paper", "cargo:dark", "cargo:blue"))):
                fold(p, x + r.uniform(-0.008, 0.008), 0, k * 0.064, r.choice(("primary", "secondary", "trim")), shade=r.uniform(0.7, 1.0), seg=1)
    p.solid()


@fitting("fill.bottles", (1.8, 0.3, 0.36), "Bar bottles, glasses and jars for one shelf board", "goods")
def _(p):
    r = Random(12)
    x = -W / 2 + 0.05
    while x < W / 2:
        slot = r.choice(("primary", "secondary", "accent", "trim"))
        with p.pin(r.choice(("pack:a", "pack:b"))):
            bottle(p, x, 0.02, 0, slot, r.uniform(0.26, 0.34), 0.040, r.choice(("metal", "dark")))
        x += r.uniform(0.10, 0.15)
    p.solid()
