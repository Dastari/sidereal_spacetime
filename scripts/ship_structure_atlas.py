#!/usr/bin/env python3
"""Draws the detail maps that all ship and station structure shares (issue #509).

Every tile is a height field of real size, drawn with a few tools of a plate maker:
raise, sink, groove, bolt, louvre. The normal map, the soft dark of the gaps, the worn
edges and the dirt all come from that one height field, so they always agree.

  python3 scripts/ship_structure_atlas.py OUT_DIR

relief.webp  R G normal (tangent space, +v up)   B height   A light that reaches the place
paint.webp   R tone of the paint (128 = as it is)   G dark metal   B second colour   A roughness
atlas.json  place of every tile, in parts of the atlas, and its size in metres
"""
import argparse
import json
from multiprocessing import Pool
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
FONT = ROOT / "packages/canvas-ui/src/fonts/Rajdhani-Bold.ttf"
SS = 3  # drawn three times as fine, then averaged
DEPTH = 0.12  # metres from black to white in the height channel


def smooth(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def blur(a, r):
    """Three box blurs, close to a Gaussian; the edge repeats."""
    r = int(max(1, round(r)))
    for axis in (0, 1):
        for _ in range(3):
            p = [(0, 0), (0, 0)]
            p[axis] = (r + 1, r)
            c = np.cumsum(np.pad(a, p, mode="edge"), axis=axis)
            n = a.shape[axis]
            a = (
                np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=axis)
                - np.take(c, np.arange(0, n), axis=axis)
            ) / (2 * r + 1)
    return a


class Tile:
    def __init__(self, w, h, px, seed):
        self.w, self.h, self.px = w, h, px
        self.rng = np.random.default_rng(seed)
        nx, ny = round(w * px), round(h * px)
        self.x, self.y = np.meshgrid(
            (np.arange(nx) + 0.5) / px, (np.arange(ny) + 0.5) / px
        )
        self.H = np.zeros((ny, nx))
        self.tone = np.ones((ny, nx))
        self.dark = np.zeros((ny, nx))
        self.second = np.zeros((ny, nx))
        self.rough = np.full((ny, nx), 0.56)
        self.chips = 1.0
        self.letters = False

    # Shapes: the distance to an edge in metres, negative inside.
    def rect(self, x0, y0, x1, y1, cut=0.0):
        dx = np.abs(self.x - (x0 + x1) / 2)
        dy = np.abs(self.y - (y0 + y1) / 2)
        hw, hh = (x1 - x0) / 2, (y1 - y0) / 2
        d = np.maximum(dx - hw, dy - hh)
        if cut:
            d = np.maximum(d, (dx + dy - (hw + hh - cut)) / 2**0.5)
        return d

    def disc(self, x, y, r):
        return np.hypot(self.x - x, self.y - y) - r

    def on(self, d):
        return np.clip(0.5 - d * self.px, 0, 1)

    def lift(self, d, by, bevel=0.012):
        self.H += by * np.clip(-d / bevel, 0, 1)

    def groove(self, d, wide=0.012, deep=0.014, dirt=0.35):
        a = np.clip((wide - np.abs(d)) / 0.006, 0, 1)
        self.H -= deep * a
        self.tone *= 1 - dirt * a

    def paint(self, d, dark=None, second=None, tone=None, rough=None, k=1.0):
        a = self.on(d) * k
        for name, v in (("dark", dark), ("second", second), ("rough", rough)):
            if v is not None:
                setattr(self, name, getattr(self, name) * (1 - a) + v * a)
        if tone is not None:
            self.tone = self.tone * (1 - a) + tone * a

    def noise(self, metres):
        ny, nx = self.H.shape
        gx, gy = int(self.w / metres) + 3, int(self.h / metres) + 3
        g = self.rng.random((gy, gx))
        u, v = self.x / metres, self.y / metres
        i, j = u.astype(int), v.astype(int)
        a, b = smooth(u - i), smooth(v - j)
        return (g[j, i] * (1 - a) + g[j, i + 1] * a) * (1 - b) + (
            g[j + 1, i] * (1 - a) + g[j + 1, i + 1] * a
        ) * b

    def cloud(self, *metres):
        k = [0.6**i for i in range(len(metres))]
        return sum(self.noise(m) * w for m, w in zip(metres, k)) / sum(k)

    # Parts.
    def bolt(self, x, y, r=0.02, socket=True):
        if socket:
            d = self.disc(x, y, r * 1.55)
            self.lift(d, -0.008, 0.005)
            self.tone *= 1 - 0.4 * self.on(d)
        d = self.disc(x, y, r)
        self.lift(d, 0.012, 0.007)
        self.paint(d, dark=0.45, tone=1.1)
        self.H -= 0.006 * self.on(self.rect(x - r * 0.7, y - 0.004, x + r * 0.7, y + 0.004))

    def bolts(self, x0, y0, x1, y1, inset=0.09, r=0.02, step=None):
        xs = [x0 + inset, x1 - inset]
        ys = [y0 + inset, y1 - inset]
        if step:
            n = max(1, round((xs[1] - xs[0]) / step))
            xs = list(np.linspace(*xs, n + 1))
        for x in xs:
            for y in ys:
                self.bolt(x, y, r)

    def slot(self, x0, y0, x1, y1, deep=0.05):
        """A dark hand hold or drain in a plate, with a lip round it."""
        lip = self.rect(x0 - 0.022, y0 - 0.022, x1 + 0.022, y1 + 0.022, 0.012)
        self.lift(lip, 0.009, 0.008)
        d = self.rect(x0, y0, x1, y1, 0.008)
        self.lift(d, -deep, 0.012)
        self.paint(d, dark=1, tone=0.7, rough=0.7)

    def clear(self, inside):
        """No seam of the plate runs through an opening."""
        self.H = self.H * (1 - inside) + 0.008 * inside
        self.tone = self.tone * (1 - inside) + inside

    def louvre(self, x0, y0, x1, y1, step=0.115, deep=0.075, along="x", frame=0.05):
        """Slats that lean, over a dark hole, in a raised frame."""
        if frame:
            d = self.rect(x0 - frame, y0 - frame, x1 + frame, y1 + frame, 0.03)
            self.lift(d, 0.016, 0.012)
        d = self.rect(x0, y0, x1, y1, 0.015)
        inside = self.on(d)
        self.clear(inside)
        self.lift(d, -deep, 0.012)
        p = self.y - y0 if along == "x" else self.x - x0
        size = (y1 - y0) if along == "x" else (x1 - x0)
        n = max(2, round(size / step))
        t = (p / size * n) % 1
        slat = np.where(t < 0.56, 0.25 + 0.75 * (t / 0.56), 0)
        edge = np.clip((0.56 - t) / 0.05, 0, 1)
        self.H += inside * deep * 0.86 * slat * np.where(t < 0.56, 1, 0)
        self.paint(d, dark=1, rough=0.6)
        self.tone = self.tone * (1 - inside) + inside * np.where(
            t < 0.56, 0.75 + 0.75 * slat * edge, 0.12
        )

    def grate(self, x0, y0, x1, y1, step=0.09, deep=0.05):
        d = self.rect(x0, y0, x1, y1, 0.02)
        inside = self.on(d)
        self.clear(inside)
        self.lift(d, -deep, 0.01)
        n, m = max(2, round((x1 - x0) / step)), max(1, round((y1 - y0) / 0.42))
        a = np.abs((((self.x - x0) / (x1 - x0) * n) % 1) - 0.5)
        b = np.abs((((self.y - y0) / (y1 - y0) * m) % 1) - 0.5)
        bar = np.maximum(
            np.clip((a - 0.24) / 0.08, 0, 1),
            np.clip((b - 0.44) / 0.02, 0, 1),
        )
        self.H += inside * deep * 0.9 * bar
        self.paint(d, dark=1)
        self.tone = self.tone * (1 - inside) + inside * (0.15 + 0.95 * bar)

    def hatch(self, x0, y0, x1, y1, cut=0.05, by=0.014, handle=True):
        d = self.rect(x0, y0, x1, y1, cut)
        self.groove(d, 0.014, 0.022, 0.5)
        self.lift(self.rect(x0 + 0.02, y0 + 0.02, x1 - 0.02, y1 - 0.02, cut), by, 0.012)
        if handle:
            m = (x0 + x1) / 2
            w = min(0.13, (x1 - x0) * 0.28)
            self.slot(m - w, y0 + 0.07, m + w, y0 + 0.125, 0.035)
        for x in (x0 + (x1 - x0) * 0.2, x1 - (x1 - x0) * 0.2):
            h = self.rect(x - 0.05, y1 - 0.035, x + 0.05, y1 + 0.035, 0.008)
            self.lift(h, 0.02, 0.01)
            self.paint(h, dark=0.6)

    def hazard(self, x0, y0, x1, y1, step=0.11):
        d = self.rect(x0, y0, x1, y1)
        a = np.clip((0.5 - np.abs(((self.x + self.y) / step) % 1 - 0.5) - 0.25) * step * self.px, 0, 1)
        self.paint(d, dark=0.85)
        self.second = np.maximum(self.second, self.on(d) * a)
        self.dark *= 1 - self.on(d) * a

    def text(self, s, x, y, high, dark=0.85, k=0.8, anchor="lm"):
        """Stencilled letters, `high` metres tall, worn like the paint round them. A
        tile with letters is never turned: see `skin-map.ts`."""
        self.letters = self.letters or k > 0
        px = self.px
        im = Image.new("L", self.H.shape[::-1], 0)
        ImageDraw.Draw(im).text(
            (x * px, (self.h - y) * px),
            s,
            255,
            ImageFont.truetype(str(FONT), max(4, round(high * px * 1.45))),
            anchor=anchor,
        )
        a = np.flipud(np.asarray(im, float)) / 255
        a *= k * np.clip((self.noise(0.05) + self.noise(0.02) - 0.55) * 6, 0, 1)
        self.dark = self.dark * (1 - a) + dark * a

    def panels(self, cuts_x, cuts_y, inset=0.0, spread=0.05, steps=(0, 0.008, 0.016)):
        """Divides the tile with seams; every field has its own tone and height."""
        xs = [inset, *cuts_x, self.w - inset]
        ys = [inset, *cuts_y, self.h - inset]
        for i in range(len(xs) - 1):
            for j in range(len(ys) - 1):
                b = (xs[i], ys[j], xs[i + 1], ys[j + 1])
                d = self.rect(*b)
                self.lift(d, self.rng.choice(steps), 0.014)
                self.tone *= 1 + self.on(d) * self.rng.uniform(-spread, spread)
                self.groove(d, 0.009, 0.014, 0.45)

    def finish(self, grime=1.0, wear=1.0):
        """Light, dirt and worn edges from the height field."""
        px, H = self.px, self.H
        near = blur(H, 0.018 * px)
        far = blur(H, 0.07 * px)
        shut = np.clip((near - H) / 0.02, 0, 1) * 0.55 + np.clip((far - H) / 0.05, 0, 1) * 0.5
        self.light = np.clip(1 - shut, 0.12, 1)
        out = np.clip((H - near) / 0.0055, 0, 1)
        # Paint comes off in clusters: mostly at a few knocked places.
        spots = 0.5 * self.cloud(0.6, 0.33) + 0.5 * self.cloud(0.05, 0.022, 0.011)
        chip = out * smooth((spots - 0.585) / 0.045) * wear * self.chips * (1 - self.dark)
        self.tone *= 1 + 0.2 * out * wear
        # Dark metal and stripe at once is bare metal, see `skin.ts`.
        self.dark = self.dark * (1 - chip) + chip
        self.second = self.second * (1 - chip) + chip
        self.tone = self.tone * (1 - chip) + chip
        self.rough = self.rough + 0.14 * chip
        large = self.cloud(1.1, 0.45, 0.17)
        self.tone *= 1 + 0.17 * (large - 0.5) * grime
        stain = smooth((self.cloud(0.5, 0.2, 0.08) - 0.5) / 0.22)
        dirt = np.clip((far - H + 0.004) / 0.022, 0, 1) * (0.3 + 0.7 * stain)
        self.tone *= 1 - 0.34 * dirt * grime
        # Scratches: a few short bright lines.
        for _ in range(int(self.w * self.h * 3 * wear)):
            x, y = self.rng.uniform(0, self.w), self.rng.uniform(0, self.h)
            a, l = self.rng.uniform(-0.5, 0.5), self.rng.uniform(0.05, 0.28)
            u = (self.x - x) * np.cos(a) + (self.y - y) * np.sin(a)
            v = np.abs(-(self.x - x) * np.sin(a) + (self.y - y) * np.cos(a))
            line = np.clip(1 - v / 0.0035, 0, 1) * np.clip(1 - np.abs(u) / l, 0, 1)
            self.tone *= 1 + self.rng.choice((-0.13, 0.11)) * line
        self.rough += 0.16 * (large - 0.5) + 0.12 * dirt
        gy, gx = np.gradient(H * px)
        n = np.stack([-gx, -gy, np.ones_like(H)], -1)
        self.normal = n / np.linalg.norm(n, axis=-1, keepdims=True)
        return self


# ---------------------------------------------------------------- tiles


def armour(t, v):
    """A thick outer plate: few seams, notches in its rim, one or two fittings."""
    w, h, r = t.w, t.h, t.rng
    rim = 0.085
    cx = {4: [1.45], 3: [2.05], 2: [], 1: []}[int(w)] if h > 1 else {4: [2.6], 3: [1.1], 2: [], 1: []}[int(w)]
    if v % 2 and cx:
        cx = [w - cx[0]]
    cy = [h * 0.38] if h >= 3 and v % 2 == 0 else []
    t.panels(cx, cy, spread=0.09)
    d = t.rect(rim, rim, w - rim, h - rim, 0.07)
    t.groove(d, 0.008, 0.01, 0.3)
    if w * h >= 2:
        t.bolts(0, 0, w, h, 0.19, 0.02)
    # Notches in the rim: hand holds and drains, as on real hull plates.
    for x in ([0.42, w - 0.42] if w >= 2 else [w / 2]):
        side = r.integers(2)
        y = 0.0 if side else h
        t.slot(x - 0.13, y - 0.06, x + 0.13, y + 0.06, 0.05)
    if h >= 2:
        for y in (h * 0.3, h * 0.72):
            x = 0.0 if r.integers(2) else w
            t.slot(x - 0.055, y - 0.12, x + 0.055, y + 0.12, 0.05)


def channel(t, x0, y0, x1, y1):
    """A sunk channel in a plate: dark, with a cable, clips and a small box."""
    t.lift(t.rect(x0 - 0.03, y0 - 0.03, x1 + 0.03, y1 + 0.03, 0.04), 0.012, 0.01)
    d = t.rect(x0, y0, x1, y1, 0.03)
    t.clear(t.on(d))
    t.lift(d, -0.06, 0.012)
    t.paint(d, dark=1, tone=0.8)
    along = x1 - x0 > y1 - y0
    p, lo, hi = (t.y, y0, y1) if along else (t.x, x0, x1)
    q, a, b = (t.x, x0, x1) if along else (t.y, y0, y1)
    for k, size in ((0.36, 0.03), (0.68, 0.02)):
        e = np.maximum(np.abs(p - (lo + (hi - lo) * k)) - size, d + 0.01)
        t.H += 0.035 * np.sqrt(np.clip(1 - (np.abs(p - (lo + (hi - lo) * k)) / size) ** 2, 0, 1)) * t.on(e)
        t.paint(e, dark=0.8, tone=1.9)
    for c in np.arange(a + 0.18, b - 0.08, 0.36):
        e = np.maximum(np.abs(q - c) - 0.03, d + 0.015)
        t.lift(e, 0.045, 0.01)
        t.paint(e, dark=0.45, tone=1.0)


def plate_a(t, v):
    armour(t, v)
    if t.w >= 3 and t.h >= 2:
        channel(t, *((1.62, 0.33, 2.65, 0.53) if t.w < 4 and v % 2 == 0 else (0.36, 0.33, 1.3, 0.53)))
    elif t.w >= 2 and t.h >= 2:
        channel(t, 1.56, 0.4, 1.76, 1.6)
    w, h = t.w, t.h
    if w >= 3 and h >= 2 and v % 2:
        # A quiet plate with a number.
        t.text(str(10 + 7 * v), w - 0.35, 0.42, 0.42, anchor="rm", k=0.75)
        t.text("NO STEP", 0.34, h - 0.34, 0.09, k=0)
        for i in range(2):
            t.slot(w - 0.6 - i * 0.24, h - 0.62, w - 0.49 - i * 0.24, h - 0.3)
    elif w >= 3 and h >= 2:
        x, y = (2.5, 0.3) if w > 3 else (0.7, 0.3)
        t.hatch(x, y + (h > 2) * 1.15, x + 0.62, y + (h > 2) * 1.15 + 0.86)
        t.text("0" + str(3 + v), w - 0.3, h - 0.4, 0.17, anchor="rm")
        t.text("NO STEP", 0.34, 0.3, 0.09, k=0)
    elif w >= 2 and h >= 2:
        t.hatch(0.62, 0.55, 1.38, 1.4)
    elif w >= 2:
        t.slot(w / 2 - 0.3, h / 2 - 0.05, w / 2 + 0.3, h / 2 + 0.05)


def plate_b(t, v):
    armour(t, v)
    w, h = t.w, t.h
    if w >= 2 and h >= 2:
        d = t.rect(w * 0.16, h * 0.24, w * 0.84, h * 0.8, 0.14)
        t.lift(d, 0.028, 0.02)
        t.groove(d - 0.015, 0.008, 0.008, 0.35)
        t.tone *= 1 - 0.13 * t.on(t.rect(w * 0.16 + 0.05, h * 0.24 + 0.05, w * 0.84 - 0.05, h * 0.8 - 0.05, 0.12))
        if w >= 3:
            t.louvre(w * 0.84 - 0.75, h * 0.8 - 0.52, w * 0.84 - 0.2, h * 0.8 - 0.16, 0.09, 0.05, "x", 0.03)
        x = w * 0.16 + 0.16
        t.slot(x, h * 0.24 + 0.14, x + 0.07, h * 0.24 + 0.42)
        t.text("LIFT", w * 0.84 - 0.18, h * 0.24 + 0.14, 0.09, k=0, anchor="rm")
    else:
        t.hazard(0.3, h - 0.2, min(w - 0.3, 1.2), h - 0.14)


def plate_c(t, v):
    armour(t, v)
    w, h = t.w, t.h
    n = 3 if w >= 3 else 2
    for i in range(n):
        x = w * 0.5 + (i - (n - 1) / 2) * 0.3
        t.slot(x - 0.055, h * 0.5 - 0.22, x + 0.055, h * 0.5 + 0.22, 0.06)
    t.hazard(0.32, 0.17, 1.05, 0.235)


def plate_vent(t, v):
    armour(t, v)
    w, h = t.w, t.h
    x0, x1 = (0.55, w - 1.15) if w >= 3 else (0.36, w - 0.36)
    y0, y1 = (0.42, h - 0.42) if h >= 2 else (0.26, h - 0.26)
    t.louvre(x0, y0, x1, y1, 0.16, 0.09, "y")
    if w >= 3:
        t.hatch(w - 0.95, h * 0.3, w - 0.35, h * 0.3 + 0.75)
        t.text("VENT", w - 0.95, h - 0.3, 0.1, k=0)


def block(t, v):
    """The lid of a box on the roof: a raised field, hinges, a lock."""
    w, h = t.w, t.h
    t.panels([], [], spread=0.02)
    d = t.rect(0.2, 0.2, w - 0.2, h - 0.2, 0.12)
    t.groove(d, 0.02, 0.026, 0.55)
    t.lift(t.rect(0.23, 0.23, w - 0.23, h - 0.23, 0.12), 0.022, 0.02)
    t.bolts(0, 0, w, h, 0.1, 0.018)
    n = 3 if w >= 3 else 2
    for i in range(n):
        x = w * (i + 0.5) / n
        d = t.rect(x - 0.13, h - 0.27, x + 0.13, h - 0.1, 0.02)
        t.lift(d, 0.035, 0.015)
        t.paint(d, dark=1, tone=1.7)
    t.slot(w / 2 - 0.22, 0.32, w / 2 + 0.22, 0.4, 0.045)
    if h >= 2:
        t.louvre(w - 0.75, h * 0.42, w - 0.36, h * 0.42 + 0.5, 0.1, 0.04, "x", 0.03)
        t.text("E-0" + str(v + 2), 0.38, h * 0.62, 0.2, dark=0.9, k=0.7 if w >= 3 else 0)


def deck(t, v):
    """The sunk deck between the plates: quiet, with fine seams and a few covers."""
    w, h = t.w, t.h
    t.rough += 0.06
    t.panels(
        [x for x in np.arange(1, w) if (x + v) % 2 or w <= 2],
        [y for y in np.arange(1, h) if (y + v) % 2 == 0],
        spread=0.09,
        steps=(0, 0.004, 0.01),
    )
    if v == 0 and w >= 3:
        t.hatch(0.25, 0.25, 0.9, 0.8, by=0.01)
        t.hazard(w - 1.3, h - 0.17, w - 0.3, h - 0.1)
    elif v == 1:
        t.grate(0.3, 0.32, min(w - 0.3, 1.7), 0.84)
        t.text("07", w - 0.55, h - 0.35, 0.2, dark=0, k=0)
    elif v == 2:
        for x in np.arange(0.12, w - 0.05, 0.2):
            d = t.rect(x, 0.1, x + 0.12, h - 0.1, 0.02)
            t.lift(d, 0.022, 0.014)


def grating(t, v):
    t.panels([], [], spread=0.03)
    t.grate(0.12, 0.12, t.w - 0.12, t.h - 0.12, 0.1, 0.07)
    t.bolts(0, 0, t.w, t.h, 0.055, 0.014)


def intake(t, v):
    """Deep black slats across the whole tile: it lies at the bottom of a well."""
    t.louvre(0.0, 0.0, t.w, t.h, 0.2, 0.1, "y", 0)


def rail(t, v):
    """The rim of the hull: long, low, with clamps. Any length can be cut from it."""
    t.panels([1.3, 2.75] if v == 0 else [0.9, 2.2], [], spread=0.04)
    for x in (0.25, 1.05, 1.55, 2.5, 3.0, 3.75):
        t.bolt(x, 0.14, 0.016)
        t.bolt(x, t.h - 0.14, 0.016)
    for x in (0.65, 2.02) if v == 0 else (1.5, 3.1):
        t.slot(x - 0.17, t.h * 0.5 - 0.045, x + 0.17, t.h * 0.5 + 0.045)
    t.chips = 0.6
    d = t.rect(3.1 - 2.3 * v, 0.3, 3.62 - 2.3 * v, t.h - 0.3, 0.05)
    t.lift(d, 0.025, 0.015)


def edge(t, v):
    """Sides and cut edges of plates: bright and worn at the top."""
    t.panels([1.7, 3.1], [], spread=0.03)
    k = np.clip((t.y - (t.h - 0.05)) / 0.05, 0, 1)
    t.tone *= 1 + 0.12 * k
    for x in (0.5, 1.2, 2.3, 3.6):
        d = t.rect(x - 0.09, 0.12, x + 0.09, 0.2, 0.01)
        t.lift(d, -0.025, 0.01)
        t.paint(d, dark=0.9, tone=0.8)


def plain(t, v):
    t.panels([], [], spread=0)


def side_panel(t, v):
    """A big plate on the side of the hull."""
    w, h = t.w, t.h
    t.panels([w * 0.34] if v == 0 else [], [0.42] if v != 2 else [h - 0.4], spread=0.08)
    t.bolts(0, 0, w, h, 0.12, 0.022, 1.0 if w > 3 else None)
    if v == 0:
        t.hatch(w * 0.34 + 0.25, 0.62, w * 0.34 + 0.25 + 0.6, h - 0.3)
        t.slot(0.2, h - 0.34, 0.48, h - 0.26)
        t.slot(0.2, h - 0.52, 0.48, h - 0.44)
    elif v == 1:
        t.lift(t.rect(0.24, 0.58, w - 0.24, h - 0.24, 0.12), 0.026, 0.02)
        t.slot(w - 0.62, 0.74, w - 0.4, 0.84)
        t.hazard(0.24, 0.16, 1.1, 0.24)
    else:
        for i in range(3):
            t.slot(0.3 + i * 0.22, 0.3, 0.42 + i * 0.22, 0.78, 0.055)
        t.text("0" + str(int(w) + 2), w - 0.3, h - 0.72, 0.3, anchor="rm", k=0.75)


def side_vent(t, v):
    w, h = t.w, t.h
    t.panels([], [], spread=0.03)
    t.bolts(0, 0, w, h, 0.11, 0.02)
    right = 0.62 if w >= 3 else 0.3
    t.louvre(0.32, 0.4, w - right, h - 0.34, 0.145, 0.1, "x")
    if w >= 3:
        t.slot(w - 0.42, 0.5, w - 0.32, 0.95)
        t.text("AIR", w - 0.38, h - 0.42, 0.11, anchor="mm")
    t.hazard(0.32, 0.17, 0.9, 0.24)


def side_block(t, v):
    """A heavy lid, for the strong colour of the faction."""
    w, h = t.w, t.h
    t.panels([], [], spread=0.02)
    d = t.rect(0.16, 0.18, w - 0.16, h - 0.16, 0.14)
    t.groove(d, 0.02, 0.028, 0.55)
    t.lift(t.rect(0.19, 0.21, w - 0.19, h - 0.19, 0.14), 0.024, 0.02)
    t.bolts(0, 0, w, h, 0.09, 0.018)
    for y in (h * 0.3, h * 0.7):
        d = t.rect(0.06, y - 0.12, 0.24, y + 0.12, 0.02)
        t.lift(d, 0.035, 0.015)
        t.paint(d, dark=1, tone=1.7)
    t.slot(w - 0.42, h * 0.5 - 0.16, w - 0.34, h * 0.5 + 0.16)
    t.text("FIRE" if v else "PWR", w * 0.5, h * 0.36, 0.12, anchor="mm", k=0.6)


def side_bay(t, v):
    """The back of an open service bay: ducts, boxes, cable trays."""
    w, h = t.w, t.h
    t.panels([w * 0.5], [], spread=0.08)
    y = 0.12
    while y < h - 0.2:
        size = float(t.rng.choice((0.09, 0.13, 0.18)))
        d = t.rect(-0.1, y, w + 0.1, y + size)
        k = np.clip(-d / (size / 2), 0, 1)
        t.H += 0.055 * np.sqrt(1 - (1 - k) ** 2)
        t.paint(d, dark=0.35 if size < 0.17 else 0.8, tone=float(t.rng.uniform(0.75, 1.15)))
        y += size + float(t.rng.choice((0.03, 0.08)))
    for x in np.arange(0.35, w, 0.85):
        d = t.rect(x - 0.05, 0.05, x + 0.05, h - 0.05, 0.01)
        t.lift(d, 0.02, 0.012)
        t.paint(d, dark=0.9, tone=1.2)
    d = t.rect(w * 0.55, h * 0.4, w * 0.55 + 0.46, h * 0.4 + 0.56, 0.03)
    t.H = np.where(d < 0, 0.05 + 0.03 * np.clip(-d / 0.015, 0, 1), t.H)
    t.paint(d, dark=0.0, tone=0.95)
    t.slot(w * 0.55 + 0.1, h * 0.4 + 0.36, w * 0.55 + 0.36, h * 0.4 + 0.45, 0.02)
    t.bolts(w * 0.55, h * 0.4, w * 0.55 + 0.46, h * 0.4 + 0.56, 0.05, 0.012)


def door_leaf(t, v):
    """One leaf of a door to space; the edge that leads is on the right."""
    w, h = t.w, t.h
    t.panels([], [h * 0.36], spread=0.02)
    t.lift(t.rect(0.13, h * 0.36 + 0.1, w - 0.2, h - 0.14, 0.08), -0.022, 0.018)
    t.lift(t.rect(0.13, 0.14, w - 0.2, h * 0.36 - 0.1, 0.06), 0.02, 0.016)
    for i in range(3):
        y = h * 0.74 + i * 0.09
        t.groove(t.rect(0.3, y, w - 0.36, y + 0.001), 0.014, 0.02, 0.6)
    t.hazard(0.0, 0.0, w, 0.09)
    t.slot(w - 0.15, h * 0.42, w - 0.08, h * 0.42 + 0.34)


def sign(t, v):
    """A quiet plate for letters: only its rim is worked."""
    w, h = t.w, t.h
    t.groove(t.rect(0.12, 0.12, w - 0.12, h - 0.12, 0.08), 0.012, 0.016, 0.45)
    t.bolts(0, 0, w, h, 0.06, 0.014)


def hull_foot(t, v):
    """The dark foot of the hull: ribs and small covers."""
    t.panels([1.0, 2.0, 3.0], [], spread=0.06)
    for x in np.arange(0.5, 4, 1.0):
        d = t.rect(x - 0.28, 0.12, x + 0.28, t.h - 0.12, 0.05)
        t.lift(d, 0.02 if int(x) % 2 else -0.02, 0.014)


# Inside: walls of rooms are rows of bays, one metre each.
def bay_door(t, a, b, h):
    t.groove(t.rect(a + 0.04, 0.05, b - 0.04, h - 0.05, 0.03), 0.012, 0.02, 0.5)
    t.lift(t.rect(a + 0.16, 0.18, b - 0.16, h - 0.4, 0.05), -0.018, 0.016)
    t.lift(t.rect(a + 0.24, 0.27, b - 0.24, h - 0.49, 0.03), 0.014, 0.014)
    t.slot(b - 0.32, h - 0.27, b - 0.16, h - 0.2, 0.03)


def bay_vent(t, a, b, h):
    t.groove(t.rect(a + 0.04, 0.05, b - 0.04, h - 0.05, 0.03), 0.01, 0.014, 0.4)
    t.louvre(a + 0.17, 0.2, b - 0.17, h * 0.58, 0.11, 0.06, "x", 0.04)
    d = t.rect(a + 0.17, h * 0.58 + 0.16, b - 0.17, h - 0.18, 0.03)
    t.lift(d, 0.026, 0.014)
    t.slot(a + 0.25, h - 0.42, a + 0.43, h - 0.34, 0.03)


def bay_drawers(t, a, b, h):
    n = 3
    for i in range(n):
        y0, y1 = 0.06 + i * (h - 0.12) / n, 0.06 + (i + 1) * (h - 0.12) / n
        t.groove(t.rect(a + 0.05, y0, b - 0.05, y1, 0.02), 0.011, 0.018, 0.5)
        t.lift(t.rect(a + 0.08, y0 + 0.03, b - 0.08, y1 - 0.03, 0.03), 0.014, 0.012)
        m = (a + b) / 2
        t.slot(m - 0.16, y1 - 0.16, m + 0.16, y1 - 0.1, 0.03)


def bay_quiet(t, a, b, h):
    t.groove(t.rect(a + 0.04, 0.05, b - 0.04, h - 0.05, 0.06), 0.01, 0.014, 0.4)
    t.lift(t.rect(a + 0.12, 0.14, b - 0.12, h - 0.14, 0.08), 0.014, 0.016)
    t.bolts(a, 0, b, h, 0.2, 0.017)


def bay_duct(t, a, b, h):
    """A dark recess with pipes and one box."""
    d = t.rect(a + 0.08, 0.1, b - 0.08, h - 0.1, 0.05)
    t.lift(t.rect(a + 0.03, 0.05, b - 0.03, h - 0.05, 0.05), 0.014, 0.012)
    t.lift(d, -0.07, 0.014)
    t.paint(d, dark=1, tone=0.55)
    for i, x in enumerate(np.linspace(a + 0.2, b - 0.2, 4)):
        size = 0.055 if i % 2 else 0.04
        q = np.maximum(np.abs(t.x - x) - size, d + 0.01)
        k = np.clip(-(np.abs(t.x - x) - size) / size, 0, 1)
        t.H += 0.06 * np.sqrt(1 - (1 - k) ** 2) * t.on(q)
        t.paint(q, dark=0.45 if i % 2 else 0.8, second=0.0, tone=(1.0, 0.9, 1.5, 0.8)[i])
    for y in (h * 0.24, h * 0.8):
        q = t.rect(a + 0.12, y - 0.035, b - 0.12, y + 0.035)
        t.lift(q, 0.03, 0.01)
        t.paint(q, dark=0.9, tone=1.6)
    q = t.rect(a + 0.42, h * 0.38, b - 0.14, h * 0.38 + 0.44, 0.03)
    t.H = np.where(q < 0, 0.005 + 0.02 * np.clip(-q / 0.012, 0, 1), t.H)
    t.paint(q, dark=0.0, tone=1.0)
    t.slot(a + 0.5, h * 0.38 + 0.26, b - 0.22, h * 0.38 + 0.34, 0.02)


def wall(t, v):
    """A wall of a room. Cupboards, grilles and quiet plates follow each other."""
    rows = {
        4: [(bay_door, bay_door, bay_vent, bay_quiet), (bay_quiet, bay_drawers, bay_door, bay_duct)],
        2: [(bay_door, bay_door), (bay_vent, bay_quiet), (bay_drawers, bay_quiet)],
        1: [(bay_quiet,), (bay_door,)],
    }[int(t.w)]
    t.chips = 0.5
    t.panels([], [], spread=0)
    for i, bay in enumerate(rows[v]):
        t.tone *= 1 + t.on(t.rect(i, 0, i + 1, t.h)) * t.rng.uniform(-0.05, 0.03)
        bay(t, i, i + 1, t.h)


def work_wall(t, v):
    """A wall between machines: more ducts and grilles, stronger wear."""
    rows = {
        4: [(bay_vent, bay_duct, bay_quiet, bay_vent)],
        2: [(bay_duct, bay_quiet), (bay_quiet, bay_vent)],
        1: [(bay_vent,)],
    }[int(t.w)]
    t.chips = 0.8
    t.panels([], [], spread=0)
    for i, bay in enumerate(rows[v]):
        t.tone *= 1 + t.on(t.rect(i, 0, i + 1, t.h)) * t.rng.uniform(-0.08, 0.03)
        bay(t, i, i + 1, t.h)


def locker(t, v):
    """Lockers in the second colour: narrow doors with slits."""
    n = int(t.w) * 2
    t.chips = 0.6
    t.panels([], [], spread=0)
    for i in range(n):
        a, b = i / 2, i / 2 + 0.5
        t.groove(t.rect(a + 0.025, 0.05, b - 0.025, t.h - 0.05, 0.02), 0.011, 0.02, 0.5)
        t.lift(t.rect(a + 0.045, 0.07, b - 0.045, t.h - 0.07, 0.03), 0.014, 0.012)
        for k in range(4):
            t.slot(a + 0.13, t.h - 0.24 - k * 0.075, b - 0.13, t.h - 0.215 - k * 0.075, 0.025)
        t.slot(b - 0.14, t.h * 0.42, b - 0.09, t.h * 0.42 + 0.17, 0.03)
        t.lift(t.rect(a + 0.11, 0.14, b - 0.11, t.h * 0.36, 0.03), -0.012, 0.012)


def low(t, v):
    """The foot of a wall: covers with slits."""
    t.chips = 0.6
    t.panels([1.0, 2.0, 3.0], [], spread=0.05)
    for i in range(4):
        if (i + v) % 2:
            t.louvre(i + 0.2, 0.1, i + 0.8, t.h - 0.1, 0.06, 0.03, "x", 0.025)
        else:
            t.lift(t.rect(i + 0.12, 0.07, i + 0.88, t.h - 0.07, 0.04), 0.014, 0.012)
            t.bolt(i + 0.2, t.h / 2, 0.014)
            t.bolt(i + 0.8, t.h / 2, 0.014)


def floor(t, v):
    """A floor plate: a worn walking field in a rim with screws."""
    w, h = t.w, t.h
    t.chips = 0.7
    t.rough += 0.04
    t.panels([1.0] if w >= 2 and v == 1 else [], [1.0] if h >= 2 and v != 2 else [], spread=0.07)
    t.groove(t.rect(0.075, 0.075, w - 0.075, h - 0.075, 0.05), 0.009, 0.012, 0.4)
    t.bolts(0, 0, w, h, 0.13, 0.016)
    if v == 1:
        t.hatch(1.18, 0.2, 1.8, 0.82, by=0.006)
    if v == 2:
        t.grate(0.55, 0.62, w - 0.55, h - 0.62, 0.1, 0.05)
        t.groove(t.rect(0.45, 0.52, w - 0.45, h - 0.52, 0.05), 0.01, 0.014, 0.4)


def tread(t, v):
    """A floor between machines: short raised bars that hold a boot."""
    w, h = t.w, t.h
    t.rough += 0.06
    t.panels([], [], spread=0.05)
    t.bolts(0, 0, w, h, 0.08, 0.015)
    s = 0.125
    i, j = np.floor(t.x / s), np.floor(t.y / s)
    p, q = t.x - (i + 0.5) * s, t.y - (j + 0.5) * s
    k = np.where((i + j) % 2, 1, -1) * 0.7071
    a, b = (p + k / 0.7071 * q) * 0.7071, (q - k / 0.7071 * p) * 0.7071
    d = np.hypot(np.maximum(np.abs(a) - 0.032, 0), b) - 0.012
    keep = t.on(t.rect(0.14, 0.14, w - 0.14, h - 0.14, 0.04))
    t.H += 0.012 * np.clip(-d / 0.008, 0, 1) * keep
    t.tone *= 1 + 0.16 * t.on(d) * keep


def weld(t, d, wide=0.022):
    """A bead of weld along an edge: a row of small drops."""
    a = np.clip(1 - np.abs(d) / wide, 0, 1)
    drops = 0.55 + 0.45 * np.sin((t.x + t.y) * 150) * np.sin((t.x - t.y) * 150)
    t.H += 0.016 * a**0.5 * drops
    t.paint(np.abs(d) - wide * 0.6, dark=0.5, second=0.12, k=0.7)


def rust(t, near, k=1.0):
    """Brown stains; `near` says where, 0 to 1."""
    a = np.clip(near, 0, 1) * smooth((t.cloud(0.42, 0.16, 0.05) - 0.44) / 0.14) * k
    # Red over grey is brown; with dark metal as well it would be bare.
    t.second = np.maximum(t.second, a * 0.3 * (1 - t.dark))
    t.tone *= 1 - 0.3 * a


def patched(t, v):
    """A plate that was mended: sheets welded on, paint of another ship, rust."""
    w, h, r = t.w, t.h, t.rng
    t.panels([], [], spread=0.05)
    t.bolts(0, 0, w, h, 0.17, 0.02)
    if v % 2 == 0:
        # A broad field of older paint with a line at its edge, half worn away.
        x = w * (0.3 if v else 0.62)
        d = np.maximum(t.x - x, -t.x) + 0.05 * (t.noise(0.13) - 0.5) + 0.03 * (t.noise(0.04) - 0.5)
        t.paint(d, tone=1.75, k=0.85)
        t.paint(np.abs(t.x - x - 0.17) - 0.05 + 0.03 * (t.noise(0.05) - 0.4), second=1, k=0.8)
    near = np.zeros_like(t.H)
    sheets = {
        0: [(0.5, 0.35, 1.75, 1.1, 0.55), (2.7, 0.2, 3.75, 0.85, 1.5)],
        1: [(0.3, 0.25, 1.5, 1.2, 1.45), (1.85, 0.5, 2.7, 1.3, 0.6)],
        2: [(1.35, 0.3, 2.65, 1.15, 0.6)],
        3: [(0.3, 0.3, 1.25, 1.15, 1.5), (1.0, 0.18, 1.75, 0.72, 0.62)],
        4: [(0.75, 0.4, 1.75, 1.2, 0.6)],
    }[v]
    for x0, y0, x1, y1, tone in sheets:
        d = t.rect(x0, y0, x1, y1, 0.09)
        t.clear(t.on(d))
        t.lift(d, 0.026, 0.01)
        t.paint(d, tone=tone, dark=0, second=0)
        weld(t, d)
        t.bolts(x0, y0, x1, y1, 0.1, 0.017)
        near = np.maximum(near, np.clip(1 - np.abs(d) / 0.22, 0, 1))
        # It runs down from the lower edge.
        below = np.clip(1 - (y0 - t.y) / 0.5, 0, 1) * (t.y < y0) * (t.x > x0) * (t.x < x1)
        near = np.maximum(near, below * (0.35 + 0.65 * t.noise(0.07)))
    rust(t, near)
    rust(t, np.clip(1 - np.minimum(np.minimum(t.x, w - t.x), np.minimum(t.y, h - t.y)) / 0.2, 0, 1), 0.7)


def cargo_lid(t, v):
    """One leaf of a great hatch over a hold: strong ribs, hazard stripes at the edge
    where it opens, hinges at the other."""
    w, h = t.w, t.h
    t.panels([w / 2], [], spread=0.04)
    # It is never turned: the stripes lie where it opens.
    t.letters = True
    for x in (0.5, 1.5, 2.5, 3.5):
        d = t.rect(x - 0.36, 0.42, x + 0.36, h - 0.3, 0.07)
        t.lift(d, -0.035, 0.02)
        t.tone *= 1 - 0.2 * t.on(d)
        t.bolts(x - 0.36, 0.42, x + 0.36, h - 0.3, -0.06, 0.015)
        t.lift(t.rect(x - 0.16, h - 0.13, x + 0.16, h, 0.02), 0.045, 0.012)
        t.paint(t.rect(x - 0.12, h - 0.1, x + 0.12, h - 0.02), dark=0.7)
    t.hazard(0.05, 0.05, w - 0.05, 0.25, 0.2)
    t.groove(t.rect(0.05, 0.05, w - 0.05, 0.25), 0.01, 0.012)
    for x in (1.0, 3.0):
        t.slot(x - 0.07, 0.6, x + 0.07, 0.9, 0.045)


TILES = [
    # name, metres, painter, variant
    ("plate.4x3.a", 4, 3, plate_a, 0),
    ("plate.4x3.b", 4, 3, plate_b, 1),
    ("plate.4x2.a", 4, 2, plate_a, 1),
    ("plate.4x2.b", 4, 2, plate_b, 0),
    ("plate.3x3.a", 3, 3, plate_a, 2),
    ("plate.3x3.b", 3, 3, plate_c, 1),
    ("plate.3x2.a", 3, 2, plate_a, 3),
    ("plate.3x2.b", 3, 2, plate_b, 1),
    ("plate.2x2.a", 2, 2, plate_a, 0),
    ("plate.2x2.b", 2, 2, plate_b, 1),
    ("plate.2x2.c", 2, 2, plate_c, 0),
    ("plate.3x1.a", 3, 1, plate_c, 0),
    ("plate.2x1.a", 2, 1, plate_a, 0),
    ("plate.2x1.b", 2, 1, plate_b, 1),
    ("plate.1x1.a", 1, 1, plate_a, 0),
    ("plate.1x1.b", 1, 1, plate_c, 1),
    ("vent.4x3.a", 4, 3, plate_vent, 0),
    ("vent.4x2.a", 4, 2, plate_vent, 1),
    ("vent.3x3.a", 3, 3, plate_vent, 1),
    ("vent.3x2.a", 3, 2, plate_vent, 0),
    ("vent.2x2.a", 2, 2, plate_vent, 0),
    ("vent.2x1.a", 2, 1, plate_vent, 0),
    ("block.3x2.a", 3, 2, block, 0),
    ("block.2x2.a", 2, 2, block, 1),
    ("block.2x1.a", 2, 1, block, 1),
    ("deck.4x4.a", 4, 4, deck, 0),
    ("deck.4x2.a", 4, 2, deck, 1),
    ("deck.2x2.a", 2, 2, deck, 2),
    ("deck.2x2.b", 2, 2, deck, 3),
    ("grate.2x1.a", 2, 1, grating, 0),
    ("grate.2x2.a", 2, 2, grating, 0),
    ("intake.2x1.a", 2, 1, intake, 0),
    ("rail.4x1.a", 4, 0.75, rail, 0),
    ("rail.4x1.b", 4, 0.75, rail, 1),
    ("edge.4x1.a", 4, 0.375, edge, 0),
    ("foot.4x1.a", 4, 0.5, hull_foot, 0),
    ("plain.2x2.a", 2, 2, plain, 0),
    ("panel.4x2.a", 4, 1.5, side_panel, 0),
    ("panel.4x2.b", 4, 1.5, side_panel, 1),
    ("panel.3x2.a", 3, 1.5, side_panel, 0),
    ("panel.3x2.b", 3, 1.5, side_panel, 2),
    ("panel.2x2.a", 2, 1.5, side_panel, 1),
    ("panel.2x2.b", 2, 1.5, side_panel, 2),
    ("louvre.3x2.a", 3, 1.5, side_vent, 0),
    ("louvre.2x2.a", 2, 1.5, side_vent, 1),
    ("lid.2x2.a", 2, 1.5, side_block, 0),
    ("lid.2x2.b", 2, 1.5, side_block, 1),
    ("sign.4x2.a", 4, 1.5, sign, 0),
    ("bay.3x2.a", 3, 1.5, side_bay, 0),
    ("bay.2x2.a", 2, 1.5, side_bay, 1),
    ("leaf.2x2.a", 2, 2, door_leaf, 0),
    ("leaf.1x2.a", 1, 2, door_leaf, 0),
    ("wall.4x2.a", 4, 1.5, wall, 0),
    ("wall.4x2.b", 4, 1.5, wall, 1),
    ("wall.2x2.a", 2, 1.5, wall, 0),
    ("wall.2x2.b", 2, 1.5, wall, 1),
    ("wall.2x2.c", 2, 1.5, wall, 2),
    ("wall.1x2.a", 1, 1.5, wall, 0),
    ("wall.1x2.b", 1, 1.5, wall, 1),
    ("work.4x2.a", 4, 1.5, work_wall, 0),
    ("work.2x2.a", 2, 1.5, work_wall, 0),
    ("work.2x2.b", 2, 1.5, work_wall, 1),
    ("work.1x2.a", 1, 1.5, work_wall, 0),
    ("locker.2x2.a", 2, 1.5, locker, 0),
    ("locker.1x2.a", 1, 1.5, locker, 0),
    ("low.4x1.a", 4, 0.375, low, 0),
    ("floor.2x2.a", 2, 2, floor, 0),
    ("floor.2x2.b", 2, 2, floor, 1),
    ("floor.2x2.c", 2, 2, floor, 2),
    ("floor.2x1.a", 2, 1, floor, 0),
    ("floor.1x1.a", 1, 1, floor, 0),
    ("tread.2x1.a", 2, 1, tread, 0),
    ("tread.1x1.a", 1, 1, tread, 0),
    ("patched.4x2.a", 4, 1.5, patched, 0),
    ("patched.3x2.a", 3, 1.5, patched, 1),
    ("patched.3x2.b", 3, 1.5, patched, 2),
    ("patched.2x2.a", 2, 1.5, patched, 3),
    ("patched.2x2.b", 2, 1.5, patched, 4),
    ("cargo.4x2.a", 4, 1.5, cargo_lid, 0),
]


def pack(sizes, size, gap):
    """Rows of tiles, the highest first."""
    order = sorted(range(len(sizes)), key=lambda i: (-sizes[i][1], -sizes[i][0]))
    rows, places = [], {}
    top = 0
    for i in order:
        w, h = sizes[i][0] + 2 * gap, sizes[i][1] + 2 * gap
        for row in rows:
            if row[1] + w <= size and h <= row[2]:
                break
        else:
            row = [top, 0, h]
            rows.append(row)
            top += h
        places[i] = (row[1] + gap, row[0] + gap)
        row[1] += w
    if top > size:
        raise SystemExit(f"{top} rows do not fit in {size}")
    print(f"{top}/{size} rows")
    return places


def draw_tile(job):
    i, ppm = job
    _, w, h, draw, v = TILES[i]
    t = Tile(w, h, ppm * SS, 1000 + i)
    draw(t, v)
    t.finish(1.45)
    up = np.stack(
        [
            t.normal[..., 0] * 0.5 + 0.5,
            t.normal[..., 1] * 0.5 + 0.5,
            np.clip(0.75 + t.H / DEPTH * 0.75, 0, 1),
            t.light,
        ],
        -1,
    )
    colour = np.stack(
        [np.clip(t.tone * 0.5, 0, 1), t.dark, t.second, np.clip(t.rough, 0.05, 1)], -1
    )
    ny, nx = round(h * ppm), round(w * ppm)
    return t.letters, [s.reshape(ny, SS, nx, SS, 4).mean((1, 3)) for s in (up, colour)]


def main():
    args = argparse.ArgumentParser()
    args.add_argument("out", type=Path)
    a = args.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    ppm = 96
    size, gap = 2048, 6
    sizes = [(round(w * ppm), round(h * ppm)) for _, w, h, *_ in TILES]
    places = pack(sizes, size, gap)
    relief = np.zeros((size, size, 4))
    relief[...] = (0.5, 0.5, 0.5, 1)
    paint = np.zeros((size, size, 4))
    paint[...] = (0.5, 0, 0, 0.56)
    table = {}
    with Pool(6) as pool:
        drawn = pool.map(draw_tile, [(i, ppm) for i in range(len(TILES))], chunksize=1)
    for i, (letters, (up, colour)) in enumerate(drawn):
        name, w, h = TILES[i][:3]
        nx, ny = sizes[i]
        x, y = places[i]
        for target, source in ((relief, up), (paint, colour)):
            target[y - gap : y + ny + gap, x - gap : x + nx + gap] = np.pad(
                source, ((gap, gap), (gap, gap), (0, 0)), mode="edge"
            )
        table[name] = [round(n / size, 6) for n in (x, y, nx, ny)] + [w, h, int(letters)]
    for name, source in (("relief", relief), ("paint", paint)):
        im = Image.fromarray(np.round(np.clip(source, 0, 1) * 255).astype(np.uint8)[::-1], "RGBA")
        save = dict(lossless=True, quality=100, method=6, exact=True)
        im.save(a.out / f"{name}.webp", **save)
        # The low setting of the graphics.
        planes = [p.resize((size // 2, size // 2), Image.BOX) for p in im.split()]
        Image.merge("RGBA", planes).save(a.out / f"{name}-{size // 2}.webp", **save)
        print(name, (a.out / f"{name}.webp").stat().st_size)
    (a.out / "atlas.json").write_text(json.dumps(table, indent=0) + "\n")


main()
