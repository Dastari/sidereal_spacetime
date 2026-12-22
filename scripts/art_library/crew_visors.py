"""Author the six helmets whose visor really opens (#475), in the crew look v3 block kit.

A visor is a rigid group of the helmet's own skinned mesh, on extra joints named `part.visor*` under the crew joint `head`.
The rest pose is CLOSED. The catalogue's `visor` entry says how each joint moves to the open pose; the game plays it
(packages/render/src/crew/crew-visor.ts) and derives the EVA rating from it (packages/content/src/eva-rating.ts).
These are game-owned revisions beside the pinned crew study: the study snapshot and the other fitted parts stay byte-exact.

blender -b --factory-startup -noaudio -t 2 -P scripts/art_library/crew_visors.py -- --study <checkout> [--draft <folder>]

<checkout> is a copy of the crew study at the commit pinned in crew-study.catalog.json. Its `src/cr` holds the shared rig,
materials and block kit; it is only read. Writes the skinned source GLBs, the fitted runtime packs, the editable .blend
and the catalogue. A visor that leaves a gap when closed, or still covers the eyes when open, stops the export.
"""
import argparse
import gzip
import json
import math
from pathlib import Path
import sys

import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from crew_flightline import CATALOG as STUDY, Garment  # noqa: E402
from refit_crew_joints import Glb, ROOT, sha  # noqa: E402

REVISION = "visors-r001"
RUNTIME = ROOT / "assets/runtime/crew" / REVISION
BLEND = ROOT / "assets/source/crew-visors/r001/visors.blend"
OUTPUT = ROOT / "packages/content/src/crew-visors.catalog.json"

sys.path.insert(0, str(Path(sys.argv[sys.argv.index("--study") + 1]).resolve() / "src"))
from cr import armor, headwear, mats, rig, scene, voxshape as VX  # noqa: E402
from cr.helmets import Kit  # noqa: E402

P, S, A, M, D, E, EB, V = ("suit_primary", "suit_secondary", "accent", "metal", "dark", "emit", "emit_b", "visor")
PANE = "visor@0.05"

# ---------------------------------------------------------------- how a visor moves
# Joint pivots in voxels, Blender axes. A pose is (turn in degrees about the joint, shift in voxels), rest = closed. `via` is
# one pose on the way: a hinged visor is pushed off the face before it swings.
HINGE = (0.0, -1.0, 50.5)
SLIDE = (0.0, 0.0, 47.3)
SPLIT = (0.0, 0.0, 47.3)


def hinge(turn=70.0):
    return dict(style="hinge", seconds=0.32, pivot={"part.visor": HINGE}, open={"part.visor": ((turn, 0, 0), (0, 1.9, 2.2))},
                via=(0.27, {"part.visor": ((4.0, 0, 0), (0.0, 3.2, 0.15))}))


def slide(turn=57.0):
    return dict(style="slide", seconds=0.28, pivot={"part.visor": SLIDE}, open={"part.visor": ((turn, 0, 0), (0, 0, 0))})


def split(turn=80.0, out=1.2):
    r, l = "part.visor.r", "part.visor.l"
    return dict(style="split", seconds=0.3, pivot={r: SPLIT, l: SPLIT},
                open={r: ((0, 0, -turn), (0, 0, 0)), l: ((0, 0, turn), (0, 0, 0))},
                via=(0.22, {r: ((0, 0, -6.0), (0.2, out, 0)), l: ((0, 0, 6.0), (-0.2, out, 0))}))


def visor_manifest(v):
    """The manifest form: glTF helmet space, degrees and metres (see the shared visor contract)."""
    def pose(q):
        (rx, ry, rz), (x, y, z) = q
        return {"rotateDeg": [rx, rz, -ry], "translate": [round(c / 32, 5) for c in (x, z, -y)]}
    out = {"nodes": list(v["open"]), "style": v["style"], "seconds": v["seconds"], "open": {n: pose(q) for n, q in v["open"].items()}}
    if v.get("via"):
        out["via"] = {"at": v["via"][0], **{n: pose(q) for n, q in v["via"][1].items()}}
    return out


# ---------------------------------------------------------------- the window
class VisorKit(Kit):
    def done(self):
        """The shell first, then each moving part on its own joint: hidden faces are only dropped inside one group, so
        nothing is missing when the visor has moved."""
        every = self.every = list(self.items)
        joints = list(dict.fromkeys(c.bone for c in every if c.bone.startswith("part.")))
        self.items = [c for c in every if c.bone not in joints]
        self.emit(self.b)
        for joint in joints:
            group = VX.Chunks(mat=P, r=self.d["r"], seg=self.d["seg"], bone=joint)
            group.items = [c for c in every if c.bone == joint]
            group.emit(self.b)
        return self

    def moving_visor(self, z0, z1, yf=9.5, hx=10.0, rim=S, t=1.5, proud=0.8, yb=1.0, chin=True, blue=1.0, corners=True,
                     style="hinge", liner="dark@0.7"):
        """The window of visor() as a thin shell on the joint part.visor, with the same outline when it is shut.
          hinge  glass and frame lift off the face and swing up over the crown on two arms at the ears
          slide  the glass turns up behind the brow; the frame stays and its lower lip shows under the brow
          split  two half panes (part.visor.r / .l) turn away behind the side plates
        What must be airtight stays on the helmet: padding round the face, the sides of the window, jaw and neck seal."""
        g, pv = 0.7, "part.visor"
        side = yf - 3.2                                                             # front of the side column
        # ------------------------------------------------ on the helmet
        self.sym(8.9, yb, z0 - 0.4, hx, side - g - 0.05, z1 + 0.4, "visor@0.2")      # side windows
        self.sym(7.7, yb - 1.0, z0 - 0.9, 9.0, side - g - 0.1, z1 + 0.7, liner)      # padding: cheeks, brow, chin
        self.add(-8.1, yb - 1.0, z1 - 0.7, 8.1, yf - g - 1.25, z1 + 1.0, liner)
        self.add(-5.3, yb - 1.0, z1 - 0.7, 5.3, yf - g - 0.1, z1 + 1.0, liner)
        self.add(-8.1, yb - 1.0, z0 - 1.2, 8.1, yf - g - 1.25, z0 + 0.2, liner)
        self.add(-5.3, yb - 1.0, z0 - 1.2, 5.3, yf - g - 0.1, z0 + 0.2, liner)
        self.sym(7.8, yb - 1.6, z0 - t + 0.4, hx + proud + 0.1, yb + 0.5, z1 + t - 0.4, rim)
        self.sym(7.8, yb, z1 - 1.4, hx + proud, yb + 1.9, z1 + 0.2, rim)
        self.sym(7.8, yb, z0 - 0.2, hx + proud, yb + 1.9, z0 + 1.4, rim)
        if blue:
            self.sym(hx - 1.0, yf - 5.2, z0 + 1.2, hx + 0.1, yf - 4.1, z1 - 1.2, f"visor@{0.6 * blue:.2f}")
        frame = "head" if style != "hinge" else pv
        bars = [(z1 - 0.3, z1 + t, proud)] + ([(z0 - t, z0 + 0.3, proud * 0.8)] if chin else [])
        for a, b_, p in bars:
            deep = yb if frame == "head" else yf - g
            self.add(-5.6, deep, a, 5.6, yf + p, b_, rim, bone=frame)
            self.sym(5.4, deep if frame == "head" else yf - 3.6, a, 8.0 + proud, yf - 1.2 + p, b_, rim, bone=frame)
            self.sym(7.8, deep if frame == "head" else side - g - 0.35, a, hx + proud + 0.06, side + p, b_, rim, bone=frame)
            if frame == pv:
                self.sym(8.9, yb, a, hx + proud, side - g - 0.05, b_, rim)
        if corners:
            deep = yb if frame == "head" else yf - 1.2 - g
            self.sym(5.5, deep, z1 - 1.0, 8.2, yf - 1.2 + proud, z1 + 0.2, rim, bone=frame)
            self.sym(5.5, deep, z0 - 0.2, 8.2, yf - 1.2 + proud * 0.8, z0 + 0.8, rim, bone=frame)
        # ------------------------------------------------ the glass
        halves = ((pv, 0),) if style != "split" else ((pv + ".r", 1), (pv + ".l", -1))
        for bone, s in halves:
            if s:
                def put(x0, x1, *r, bone=bone, s=s):
                    y0, za, y1, zb, m = r
                    self.add(s * x0, y0, za, s * x1, y1, zb, m, bone=bone)
                put(0.02, 5.6, yf - g, z0 - 0.4, yf, z1 + 0.4, PANE)
            else:
                def put(x0, x1, *r, bone=bone):
                    y0, za, y1, zb, m = r
                    self.sym(x0, y0, za, x1, y1, zb, m, bone=bone)
                self.add(-5.6, yf - g, z0 - 0.4, 5.6, yf, z1 + 0.4, PANE, bone=bone)
            put(5.4, 8.0, yf - 3.6, z0 - 0.4, yf - 1.2, z1 + 0.4, "visor@0.16")
            put(7.8, hx + 0.06, side - g - 0.35, z0 - 0.4, side, z1 + 0.4, "visor@0.2")
            put(4.9, 5.55, yf - 2.0, z0 - 0.35, yf - 0.4, z1 + 0.35, PANE)
            if blue:
                put(6.6, 7.8, yf - 2.0, z0 + 0.6, yf - 1.1, z1 - 0.6, f"visor@{0.85 * blue:.2f}")
                put(0.0 if not s else 0.05, 5.2, yf - 0.6, z0 + 0.25, yf + 0.08, z0 + 1.0, f"visor@{0.3 * blue:.2f}")
                if s >= 0:
                    self.add(2.6, yf - 0.6, z1 - 1.7, 4.2, yf + 0.08, z1 - 0.7, f"visor@{0.5 * blue:.2f}", bone=bone)
        if style == "hinge":                                                        # arms from the frame to the ears
            z, y = HINGE[2], HINGE[1]
            self.sym(hx + 0.3, y - 1.0, z - 1.0, hx + 1.7, side + 0.4, z + 1.0, rim, bone=pv)
            self.sym(hx - 0.2, y - 1.7, z - 1.7, hx + 1.45, y + 1.7, z + 1.7, D)     # fixed boss under the arm


# ---------------------------------------------------------------- the helmets
def eva_helmet():
    """Salvage EVA helmet: the biggest dome, orange over white side plates, a tall dark window in a thick white rim,
    square navy side pods with an orange light, a life-support block behind."""
    k = VisorKit("headwear.eva_helmet")
    lv = k.shell(P, z1=52.0, hx=11.0, yb=-10.8, yf=9.8, jaw=S)
    k.stripe(lv[2:], -4.4, 4.4, P, 0.55)
    k.add(-3.0, 0.4, 58.8, 3.0, 5.4, 61.0, D)                                       # crown vent
    k.moving_visor(43.0, 52.0, rim=S, blue=0.5, corners=False, style="slide")
    k.sym(8.0, 4.4, 42.6, 10.9, 7.0, 52.6, P)                                       # orange corner frame
    k.add(-5.4, 6.0, 51.8, 5.4, 10.7, 54.2, P)                                      # orange brow between white corners
    k.sym(9.6, -8.6, 42.6, 11.7, 1.8, 55.2, S)                                      # white side plates
    k.sym(8.6, -7.4, 54.6, 10.6, 1.0, 57.0, S)
    k.pod(10.8, 13.8, -5.0, 1.0, 44.4, 51.0, D, S, A, inset=1.4)
    k.add(-4.8, -13.2, 42.8, 4.8, -9.0, 51.4, D)                                    # life support
    k.add(-3.2, -13.7, 44.4, 3.2, -9.0, 46.0, A)
    k.add(-1.2, -13.8, 48.0, 1.2, -9.0, 49.4, E)
    return k.done()


def medic_helmet():
    """White medic helmet: red crown band, red badge with a white cross on the brow, wide wrap visor in a thick stepped
    white rim, red side flashes, dark ear pods with an orange light."""
    k = VisorKit("headwear.medic_helmet")
    lv = k.shell(P)
    k.stripe(lv[2:], -3.2, 3.2, A, 0.35, front=False)
    k.moving_visor(43.0, 51.6, rim=P, style="slide")
    k.add(-2.4, 4.0, 53.6, 4.4, 10.0, 58.9, A)                                     # cross badge
    k.cross(1.0, 56.2, 8.0, 10.4, 2.0, 0.75, P)
    k.sym(9.6, -6.0, 50.4, 11.2, -1.4, 54.0, A)                                     # side flashes
    k.pod(10.0, 12.4, -3.8, 2.2, 43.0, 49.6, P, D, EB, inset=0.9)
    k.add(-4.2, -11.0, 43.6, 4.2, -8.0, 49.4, D)
    k.add(-2.6, -11.4, 45.8, 2.6, -8.0, 47.2, A)
    return k.done()


def pilot_helmet():
    """Blue flight helmet: white | orange | grey racing stripes over the whole crown, near-black wrap visor in a thick
    white rim and chin, round white ear pods with an orange face."""
    k = VisorKit("headwear.pilot_helmet")
    lv = k.shell(P, jaw=S)
    k.stripe(lv, -1.6, 1.6, D, 0.62, drop=0.4)
    for s in (1, -1):
        k.stripe(lv, *sorted((s * 1.6, s * 3.3)), A, 0.5, drop=0.4)
        k.stripe(lv, *sorted((s * 3.3, s * 4.7)), S, 0.36, drop=0.4)
    k.moving_visor(43.0, 51.6, rim=S)
    k.pod(10.0, 12.8, -4.8, 1.4, 42.2, 48.4, S, A, D, inset=1.2)
    k.sym(9.6, -5.6, 50.6, 11.2, -1.6, 53.2, S)
    k.add(-4.2, -11.0, 43.6, 4.2, -8.0, 49.0, S)
    k.add(-2.8, -11.4, 45.4, 2.8, -8.0, 47.0, A)
    return k.done()


def helmet_t1():
    """Light: a round orange dome over a smoked full-face visor in a slate frame with two cyan brow lights, a
    lavender-grey jaw with a respirator, orange ear plates and a broad crown panel edged with dark strips. Until #475 it had a
    closed goggle band and no glass at all."""
    k = VisorKit("armor.helmet.t1")
    lv = k.shell(P, z1=50.6, hx=10.6, yb=-10.0, yf=9.6, jaw=A)
    k.moving_visor(44.0, 50.8, 9.7, rim=S, t=1.2, proud=0.7, blue=0.45, liner="dark@0.8")
    k.slab(41.0, 43.2, 9.8, -9.6, 9.1, 2.6, A)                                    # jaw
    k.add(-2.6, 6.0, 39.6, 2.6, 10.6, 42.3, "dark@0.8")                           # respirator
    k.add(-1.4, 6.0, 40.4, 1.4, 10.9, 41.5, "accent@0.7")
    k.stripe(lv[1:], -3.6, 3.6, P, 0.5)
    for x in (-4.6, 3.6):
        k.stripe(lv[1:], x, x + 1.0, S, 0.35)
    k.sym(2.0, 8.4, 51.0, 6.6, 11.3, 52.5, "suit_secondary@0.6", bone="part.visor")   # brow lights ride on the frame
    k.sym(2.7, 8.4, 51.35, 5.9, 11.55, 52.15, E, bone="part.visor")
    k.sym(10.0, -5.8, 43.6, 11.6, 0.6, 48.4, P)                                   # ear plates
    k.sym(10.0, -4.2, 44.8, 12.0, -1.0, 47.4, S)
    k.add(-5.0, -10.9, 44.0, 5.0, -8.0, 49.0, S)                                  # back vent
    return k.done()


def helmet_t2():
    """Standard: a white round space helmet with a broad blue crest, a big wrap-round blue-black visor in a thick
    stepped rim and white ear pods with an orange light."""
    k = VisorKit("armor.helmet.t2")
    lv = k.shell(P, z1=51.8)
    k.stripe(lv[1:], -3.1, 3.1, A, 0.5)
    for x in (-4.3, 3.1):
        k.stripe(lv[1:], x, x + 1.2, "suit_secondary@0.62", 0.3)
    k.moving_visor(43.0, 51.8, rim=P)
    k.pod(10.2, 12.6, -4.6, 1.4, 42.8, 48.4, P, D, EB, inset=1.3)
    k.sym(10.0, -5.6, 51.0, 11.2, -1.0, 53.0, A)
    k.add(-4.4, -11.2, 43.4, 4.4, -8.0, 50.0, S)
    k.add(-3.0, -11.6, 44.8, 3.0, -8.0, 46.2, D)
    k.add(-3.0, -11.6, 47.2, 3.0, -8.0, 48.6, D)
    return k.done()


def helmet_t3():
    """Heavy: the marine helmet. A broad red crest between pale side bands, a pale brow block with an amber lamp, a
    wide dark visor, pale stepped cheek guards round a grey respirator, big grey side modules with a red panel."""
    k = VisorKit("armor.helmet.t3")
    lv = k.shell(P, z1=51.2, hx=11.2, yb=-10.6, yf=9.8, jaw=M)
    k.stripe(lv, -3.4, 3.4, P, 0.8)
    for x in (-6.2, 3.4):
        k.stripe(lv, x, x + 2.8, A, 0.45)
    k.moving_visor(43.6, 51.2, 9.6, hx=10.2, rim=A, t=1.4, style="split")
    k.add(-6.0, 2.0, 50.6, 6.0, 11.6, 53.4, A)                                    # brow block
    k.sym(5.8, 2.0, 50.8, 8.4, 10.2, 53.2, A)
    k.add(-2.6, 8.0, 51.2, 2.6, 11.9, 52.8, EB)                                   # lamp
    k.sym(4.0, 8.0, 51.6, 5.0, 11.8, 52.4, M)
    k.sym(3.8, 2.0, 41.0, 8.8, 10.2, 43.8, A)                                     # cheek guards, stepped
    k.add(-4.2, 2.0, 39.4, 4.2, 10.4, 42.4, M)                                    # chin
    k.add(-3.0, 2.0, 40.2, 3.0, 11.3, 44.2, S)                                    # respirator
    k.add(-1.8, 8.0, 41.2, 1.8, 11.6, 41.9, "dark@0.6")
    k.add(-1.8, 8.0, 42.6, 1.8, 11.6, 43.3, "dark@0.6")
    k.pod(10.2, 13.2, -7.0, 1.4, 43.4, 52.8, A)                                   # side modules
    k.sym(10.6, -5.6, 45.0, 13.6, 0.0, 51.2, S)
    k.sym(10.6, -4.6, 46.2, 13.9, -1.0, 50.0, P)
    k.sym(10.6, -3.4, 47.4, 14.1, -2.2, 48.8, A)
    k.add(-5.4, -11.8, 43.4, 5.4, -8.0, 51.0, S)                                  # back plate
    k.add(-3.6, -12.2, 45.0, 3.6, -8.0, 46.4, M)
    k.add(-3.6, -12.2, 47.8, 3.6, -8.0, 49.2, M)
    return k.done()


HELMETS = {
    "headwear.eva_helmet": (eva_helmet, slide()),
    "headwear.medic_helmet": (medic_helmet, slide()),
    "headwear.pilot_helmet": (pilot_helmet, hinge()),
    "armor.helmet.t1": (helmet_t1, hinge()),
    "armor.helmet.t2": (helmet_t2, hinge()),
    "armor.helmet.t3": (helmet_t3, split()),
}
PALETTE = {"armor.helmet.t1": {V: "#4f7fb8"}}       # had no glass in the study


# ---------------------------------------------------------------- numeric check
def rot(r):
    x, y, z = (math.radians(v) for v in r)
    cx, sx, cy, sy, cz, sz = math.cos(x), math.sin(x), math.cos(y), math.sin(y), math.cos(z), math.sin(z)
    return np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]]) @ np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]) @ np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])


def pose(v, node, s):
    """(R, t) of a visor node at openness s, as the game moves it."""
    keys = [(0.0, ((0, 0, 0), (0, 0, 0)))] + ([(v["via"][0], v["via"][1][node])] if v.get("via") else []) + [(1.0, v["open"][node])]
    for (a, p), (b, q) in zip(keys, keys[1:]):
        if s <= b:
            u = (s - a) / (b - a)
            return rot([m + (n - m) * u for m, n in zip(p[0], q[0])]), np.array([m + (n - m) * u for m, n in zip(p[1], q[1])])


def points(co, step=0.8):
    ax = [np.linspace(co[i] + 0.1, co[i + 3] - 0.1, max(2, int((co[i + 3] - co[i]) / step) + 1)) for i in range(3)]
    return np.stack(np.meshgrid(*ax, indexing="ij"), -1).reshape(-1, 3)


def depth(P, box):
    """How deep each point lies inside the box (<= 0 outside)."""
    return np.minimum(P - box[:3], box[3:] - P).min(1)


def check(name, blocks, visor):
    """Closed: from the front every ray over the face meets shell or visor. Open: the eyes are free."""
    shell = [np.array(c.co) for c in blocks if not c.bone.startswith("part.")]
    parts = {n: np.concatenate([points(np.array(c.co)) for c in blocks if c.bone == n]) for n in visor["open"]}

    def front(x, z, s):
        near = [b[4] for b in shell if b[0] < x < b[3] and b[2] < z < b[5]]
        for n, at in parts.items():
            turn, shift = pose(visor, n, s)
            pivot = np.array(visor["pivot"][n])
            q = (at - pivot) @ turn.T + pivot + shift
            near += list(q[(abs(q[:, 0] - x) < 0.5) & (abs(q[:, 2] - z) < 0.5), 1])
        return max(near, default=-99.0)
    gaps = [(x, z) for x in np.arange(-6.0, 6.1, 0.5) for z in np.arange(41.0, 55.0, 0.5) if front(x, z, 0.0) < 7.2]
    shut = [(x, z) for x in np.arange(-5.4, 5.5, 0.9) for z in np.arange(44.8, 49.3, 0.9) if front(x, z, 1.0) > 7.1]
    if gaps or shut:
        raise ValueError(f"{name}: not airtight at {gaps[:4]}, or still covers the eyes at {shut[:4]}")


def add_joints(arm, visor):
    """Extra joints under `head` with the crew's own rest roll, so that they rest without a rotation."""
    from mathutils import Vector
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    for name, at in visor["pivot"].items():
        bone = arm.data.edit_bones.new(name)
        bone.head, bone.tail = Vector(at) / 32, (Vector(at) + Vector((0, 0, 4))) / 32
        bone.parent = arm.data.edit_bones["head"]
        bone.use_connect = False
        bone.align_roll(Vector((0, 1, 0)))
    bpy.ops.object.mode_set(mode="OBJECT")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--study", type=Path, required=True)
    parser.add_argument("--draft", type=Path, help="Write everything under this folder instead of the repository")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    runtime, blend, output = RUNTIME, BLEND, OUTPUT
    if args.draft:
        base = args.draft.resolve()
        runtime, blend, output = base / REVISION, base / "visors.blend", base / "catalog.json"
    elif RUNTIME.exists():
        raise FileExistsError("Immutable revision exists; author a new revision instead")

    scene.reset()
    parts, packs = {}, {}
    for index, (name, (build, visor)) in enumerate(HELMETS.items()):
        kit = build()
        check(name, kit.every, visor)
        study = STUDY["parts"][name]
        palette = {**study["palette"], **PALETTE.get(name, {})}
        collection = scene.collection(name)
        arm = rig.build_armature(collection, name="crew_rig")
        add_joints(arm, visor)
        glow = {**headwear.CATALOG, **armor.CATALOG}[name].get("emit_strength")
        slots = mats.palette_materials({k: mats.srgb(v) for k, v in palette.items()}, study["families"], emit_strength=glow)
        ob = kit.b.object(arm, slots, collection, name=f"GEO-{name}-all")
        ob["crew_part"] = name
        bpy.ops.object.select_all(action="DESELECT")
        for o in (arm, ob):
            o.select_set(True)
        bpy.context.view_layer.objects.active = arm
        file = study["files"]["all"]["file"]
        source = runtime / file
        source.parent.mkdir(parents=True, exist_ok=True)
        arm.name = "crew_rig"
        # The study's own export settings (src/export_crew.py).
        bpy.ops.export_scene.gltf(
            filepath=str(source), export_format="GLB", use_selection=True, export_yup=True, export_apply=False,
            export_skins=True, export_extras=True, export_materials="EXPORT", export_texcoords=True, export_normals=True,
            export_vertex_color="ACTIVE", export_tangents=False, export_def_bones=False,
            export_rest_position_armature=True, export_animations=False, export_morph=False, export_lights=False,
            export_cameras=False, export_attributes=False)
        # Free the plain names for the next helmet, and lay them out in a row for whoever opens the .blend.
        arm.name = f"rig {name}"
        arm.location.x = index
        for material in slots.values():
            material.name = f"{material.name} {name}"

        # The same cavity bake and paint spans as every other fitted part.
        glb = Glb(source)
        garment = Garment(glb, name)
        triangles = len(garment.triangles)
        garment.bake()
        packed = gzip.compress(garment.pack(), compresslevel=7, mtime=0)
        (runtime / (file.replace("@", "-") + ".pack")).write_bytes(packed)
        parts[name] = {**study, "palette": palette, "visor": visor_manifest(visor),
                       "files": {"all": {"file": file, "sha256": sha(glb.original), "bytes": len(glb.original),
                                         "tris": triangles}}}
        packs[file] = {"source": sha(glb.original), "sha256": sha(packed), "bytes": len(packed)}
        print("VISOR", name, triangles, "triangles", len(packed), "bytes", flush=True)

    blend.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(blend), compress=True)
    output.write_text(json.dumps({
        "schema": "sidereal.crew-addition.v1", "revision": REVISION, "status": "provisional, not owner-approved",
        "studyRevision": STUDY["revision"], "studyCommit": STUDY["sourceCommit"],
        "sourceBlendSha256": sha(blend.read_bytes()), "parts": parts, "packs": packs}, indent=2) + "\n")


if __name__ == "__main__":
    main()
