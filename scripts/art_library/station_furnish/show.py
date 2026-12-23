"""Preview renders of the furnish pieces with the game's camera.

blender -b --factory-startup -P show.py -- OUT.png --lib DIR --kit DIR (--room id | --row a,b,c | --sides a,b,c | --sheet)
  --room   a dressed room of rooms.py inside walls and floors of the station kit
  --row    pieces side by side with a person of the game for scale
  --sides  pieces from the front, from the back and lying on their back
  --sheet  every piece with its id
The kit folder holds a built kit (kit.blend) and its sources; people and stock come from private .blend files."""

import argparse
import json
import math
import random
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
argv = sys.argv[sys.argv.index("--") + 1 :]
ap = argparse.ArgumentParser()
ap.add_argument("out")
ap.add_argument("--lib", type=Path, required=True)
ap.add_argument("--kit", type=Path, required=True)
ap.add_argument("--room")
ap.add_argument("--row")
ap.add_argument("--sides", help="a,b,c: each piece from the front, from the back and tipped over")
ap.add_argument("--sheet", action="store_true")
ap.add_argument("--faction", default="federation")
ap.add_argument("--lod", type=int, default=0)
ap.add_argument("--size", default="960x600")
ap.add_argument("--samples", type=int, default=16)
ap.add_argument("--view", default="", help="x,y,z,half,orbit,elevation: a close view in room coordinates")
ap.add_argument("--window", help="x0,y0,x1,y1: the part of a large room to show")
ap.add_argument("--people", type=Path)
ap.add_argument("--stock", type=Path)
a = ap.parse_args(argv)
sys.path[:0] = [str(HERE), str(a.kit / "scripts/art_library/station_kit")]
sys.dont_write_bytecode = True

import bpy  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

import rooms  # noqa: E402
from paints import PAINTS  # noqa: E402  (before the kit, which has a paints.py of its own)
import render as kitshow  # noqa: E402

FACTS = {p["id"]: p for p in json.loads((a.lib / "pieces.json").read_text())["pieces"]}
LAMPS = json.loads((a.lib / "fixtures.json").read_text())
KIT_FACTS = {p["id"]: p for p in json.loads((a.kit / "scripts/art_library/station_kit/pieces.json").read_text())["pieces"]}
WARM, COOL = (1.0, 0.70, 0.42), (0.78, 0.89, 1.0)
spin = lambda deg: Matrix.Rotation(math.radians(deg), 4, "Z")


def load(path, names):
    with bpy.data.libraries.load(str(path)) as (src, dst):
        names = [n for n in dict.fromkeys(names) if n in src.meshes]
        dst.meshes = list(names)
    return dict(zip(names, dst.meshes))


def lamp(get_paint, l, matrix):
    c = l["colour"]
    c = ({"warm": WARM, "cool": COOL}.get(c) or get_paint[c]) if isinstance(c, str) else c
    top = max(c)
    data = bpy.data.lights.new("fixture", "POINT")
    data.color, data.energy, data.shadow_soft_size = [v / top for v in c], l["watts"], l["radius"]
    ob = bpy.data.objects.new("fixture", data)
    ob.location = matrix @ Vector(l["at"])
    bpy.context.scene.collection.objects.link(ob)


def matrices(rows):
    """World matrix per row; rows on a socket follow their parent."""
    done = {}

    def of(row):
        k = id(row)
        if k not in done:
            if "on" in row:
                s = next(s for s in FACTS[row["on"]["piece"]]["sockets"] if s["name"] == row["socket"])
                done[k] = of(row["on"]) @ Matrix.Translation(s["at"]) @ Matrix.Rotation(s.get("turn", 0), 4, "Z") @ spin(s.get("turnDeg", 0) + row["turn"])
            else:
                done[k] = Matrix.Translation((row["x"], row["y"], row["z"])) @ spin(row["turn"]) @ Matrix.Rotation(math.radians(row.get("tip", 0)), 4, "X")
        return done[k]

    return [of(r) for r in rows], of


def furnish(rows, get, themes, origin=Matrix.Identity(4), lights=True):
    meshes = load(a.lib / "furnish.blend", [f"{r['piece']}.lod{a.lod}" for r in rows])
    mats, of = matrices(rows)
    tri = 0
    for r, m in zip(rows, mats):
        me = meshes[f"{r['piece']}.lod{a.lod}"]
        ob = bpy.data.objects.new(r["piece"], me)
        ob.matrix_world = origin @ m
        bpy.context.scene.collection.objects.link(ob)
        for k, s in enumerate(ob.material_slots):
            slot, _, pin = re.sub(r"\.\d+$", "", me.materials[k].name).split(".", 1)[1].partition("@")  # Blender numbers a name it has twice
            s.link = "OBJECT"
            s.material = get(pin or r["paint"], slot)
        tri += FACTS[r["piece"]][f"lod{a.lod}"]["triangles"]
        if lights:
            for l in LAMPS.get(r["piece"], ()):
                lamp(themes[r["paint"]], l, origin @ m)
    return tri, of


WORKS = {r["id"] for r in rooms.PLAN["rooms"] if r["deck"] == 1}
EQUIPMENT = dict(public=("screen", "vent", "fire"), medical=("fire", "screen", "vent"), works=("pipes", "power", "riser", "vent", "battery", "fire"),
                 bay=("pipes", "fire", "riser", "vent"))


def wall_run(length, seed, style):
    """The same mix as wallRun in packages/render/src/station-kit/runs.ts: calm plates, service plates and equipment."""
    dice, ids, left, last = random.Random(seed), [], length, ""
    share = 0.6 if style in ("works", "bay") else 0.3
    while left > 0:
        calm = re.match(r"face\.wall\.\d", last)
        if calm and left >= 5 and dice.random() < share:
            last, n = "bay." + dice.choice([e for e in EQUIPMENT[style] if f"bay.{e}.2" not in ids[-3:]]) + ".2", 2
        elif calm and left >= 4 and dice.random() < 0.4:
            last, n = "face.wall.service.2", 2
        elif calm and left >= 5 and dice.random() < 0.5:
            last, n = "face.rib.1", 1
        else:
            n = 4 if left >= 6 and dice.random() < 0.6 else 2 if left >= 2 else 1
            last = f"face.wall.{n}"
        ids.append(last)
        left -= n
    return ids


def shell(room):
    """Floors and walls of the kit round the shown part of a room: full on the north and east, cut on the near sides."""
    rows = []
    put = lambda n, x, y, z=0.0, turn=0: rows.append((n, x, y, z, turn, "faction", 1.0, 0.0, (0, 0, 0)))
    x0, y0, x1, y1 = room.window
    style = "bay" if rooms.ROOMS[room.id]["kind"] == "bay" else "medical" if room.id == "medical" else "works" if room.id in WORKS else "public"
    floor = dict(public="floor.deck", works="floor.works", medical="floor.medical", bay="floor.hangar")[style]
    x = x0
    while x < x1:
        y = y0
        while y < y1:
            w = next(n for n in (4, 2, 1) if x + n <= x1 and y + n <= y1 and (n == 1 or (x - x0) % n == 0))
            for k in range(0, 1 if w == 4 or x + 4 > x1 else 4 // w, 1):
                put(f"{floor}.{w}", x + k * w, y)
            y += w
        x += 4 if x + 4 <= x1 else 2 if x + 2 <= x1 else 1

    def side(name, lo, hi, line, full):
        gaps = sorted((max(lo, c - w / 2), min(hi, c + w / 2), w, kind) for s, c, w, kind in room.doors if s == name and c + w / 2 > lo and c - w / 2 < hi)
        at = {"s": lambda t: (t, line), "n": lambda t: (t, line), "e": lambda t: (line, t), "w": lambda t: (line, t)}[name]
        turn = {"s": 2, "n": 0, "e": 3, "w": 1}[name]
        flip = name in "se"

        def wall(t0, t1):
            t, n = t0, round(t1 - t0)
            ids = wall_run(n, f"{room.id}{name}{t0}", style) if full else [f"wall.low.{2 if n - i >= 2 else 1}" for i in range(0, n, 2)]
            for i in ids:
                w = int(i.rsplit(".", 1)[1])
                put(i, *(at(t + w) if flip else at(t)), turn=turn)
                t += w

        t = lo
        for g0, g1, w, kind in gaps:
            wall(t, g0)
            if kind == "window":
                if full:
                    for i in range(int(g1 - g0) // 2):
                        q = g0 + 2 * i
                        put("face.window.2", *(at(q + 2) if flip else at(q)), turn=turn)
                    wall(g0 + 2 * (int(g1 - g0) // 2), g1)
                else:
                    wall(g0, g1)
            elif full and g1 - g0 == w and f"face.portal.{kind}.{w:g}" in KIT_FACTS:
                put(f"face.portal.{kind}.{w:g}", *(at(g1) if flip else at(g0)), turn=turn)
            else:
                for q in (g0, g1):
                    put("wall.post" if full else "wall.post.low", *at(q))
            t = g1
        wall(t, hi)

    if y1 == room.d:
        side("n", x0, x1, y1, True)
    if x1 == room.w:
        side("e", y0, y1, x1, True)
    if y0 == 0:
        side("s", x0, x1, 0, False)
    if x0 == 0:
        side("w", y0, y1, 0, False)
    if y1 == room.d and x1 == room.w:
        put("post.corner", x1, y1)
    put("wall.post.low", x0, y0)
    for r in rows:
        assert r[0] in KIT_FACTS, r[0]
    return rows


def people(rows, origin):
    if a.people and rows:
        kitshow.props_from(a.people, [(n, origin[0] + x, origin[1] + y, -0.12 if n.startswith("sit") else 0, (0, 0, math.radians(f) + math.pi), 0.9) for n, x, y, f in rows])


def stock(room, of):
    """Real items of the weapon and armour lanes on the goods sockets."""
    if not a.stock or not room.stock:
        return
    with bpy.data.libraries.load(str(a.stock)) as (src, dst):
        dst.objects = list(src.objects)
    loaded = list(dst.objects)
    if a.people:  # worn suits are baked with the people
        with bpy.data.libraries.load(str(a.people)) as (src, dst):
            dst.objects = [n for n in src.objects if n.startswith("suit:")]
        loaded += dst.objects
    groups = {}
    for o in loaded:
        groups.setdefault(o.name.split("/")[0], []).append(o)
    missing = set()
    for parent, socket, name in room.stock:
        s = next(s for s in FACTS[parent["piece"]]["sockets"] if s["name"] == socket)
        w, h, d = s["box"]
        parts = groups.get(name)
        if not parts:
            missing.add(name)
            continue
        lo, hi = ([f(v.co[i] for o in parts for v in o.data.vertices) for i in range(3)] for f in (min, max))
        size = [hi[i] - lo[i] for i in range(3)]
        mid = Matrix.Translation([-(lo[i] + hi[i]) / 2 for i in range(3)])
        long_y = size[1] > size[0]
        if s["hold"] == "upright":
            # Muzzle (+Y of a weapon) up, its side to the viewer.
            k = min(h / size[1], w / size[2], d / size[0], 1.45)
            local = Matrix.Translation((0, 0, size[1] * k / 2)) @ Matrix.Scale(k, 4) @ Matrix.Rotation(math.pi / 2, 4, "Z") @ Matrix.Rotation(math.pi / 2, 4, "X") @ mid
        elif s["hold"] == "worn" or name.startswith(("suit:", "part:", "armour:")):
            k = min(w / size[0], h / size[2], d / size[1], 0.9 if name.startswith("suit:") else 9)
            local = Matrix.Translation((0, 0, size[2] * k / 2)) @ Matrix.Scale(k, 4) @ Matrix.Rotation(math.pi if name.startswith("suit:") else 0, 4, "Z") @ mid
        else:
            # On a low stand, side to the viewer.
            k = min(w / size[1], h / size[2], d / size[0], 1.15)
            local = Matrix.Translation((0, 0, size[2] * k / 2 + 0.02)) @ Matrix.Scale(k, 4) @ Matrix.Rotation(math.pi / 2, 4, "Z") @ mid
        m = of(parent) @ Matrix.Translation(s["at"]) @ spin(s["turnDeg"]) @ local
        for o in parts:
            c = bpy.data.objects.new(o.name, o.data)
            c.matrix_world = m
            bpy.context.scene.collection.objects.link(c)
    if missing:
        print("  no stock model", sorted(missing))


def label(text, x, y, size=0.13, z=0.012):
    cu = bpy.data.curves.new("label", "FONT")
    cu.body, cu.size, cu.align_x = text, size, "CENTER"
    ob = bpy.data.objects.new("label", cu)
    ob.location = (x, y, z)
    m = bpy.data.materials.get("label") or bpy.data.materials.new("label")
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Emission Color"].default_value, b.inputs["Emission Strength"].default_value = (0.9, 0.92, 1, 1), 1.0
    cu.materials.append(m)
    bpy.context.scene.collection.objects.link(ob)


def one_sided():
    """As in the game: the inside of a face cannot be seen."""
    for m in bpy.data.materials:
        out = m.use_nodes and next((n for n in m.node_tree.nodes if n.type == "OUTPUT_MATERIAL"), None)
        if out and out.inputs["Surface"].links:
            t, old = m.node_tree, out.inputs["Surface"].links[0].from_socket
            mix, back, clear = (t.nodes.new("ShaderNode" + k) for k in ("MixShader", "NewGeometry", "BsdfTransparent"))
            for a_, b_ in ((back.outputs["Backfacing"], mix.inputs[0]), (old, mix.inputs[1]), (clear.outputs[0], mix.inputs[2]), (mix.outputs[0], out.inputs["Surface"])):
                t.links.new(a_, b_)


def ground(x0, y0, x1, y1):
    me = bpy.data.meshes.new("ground")
    me.from_pydata([(x0, y0, 0), (x1, y0, 0), (x1, y1, 0), (x0, y1, 0)], [], [(0, 1, 2, 3)])
    m = bpy.data.materials.new("ground")
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value, b.inputs["Roughness"].default_value = (0.045, 0.046, 0.05, 1), 0.42
    me.materials.append(m)
    bpy.context.scene.collection.objects.link(bpy.data.objects.new("ground", me))


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    __import__("addon_utils").enable("cycles")
    size = tuple(int(v) for v in a.size.split("x"))
    if a.room:
        room = rooms.SCENES[a.room]()
        # Only the shown part of a big hall: no lone furniture on black beside it.
        if a.window:
            room.window = tuple(float(q) for q in a.window.split(","))
        wx0, wy0, wx1, wy1 = room.window
        root = lambda r: root(r["on"]) if "on" in r else r
        shown = lambda r: wx0 - 0.6 < root(r)["x"] < wx1 + 0.6 and wy0 - 0.6 < root(r)["y"] < wy1 + 0.6
        room.rows = [r for r in room.rows if shown(r)]
        room.stock = [s for s in room.stock if shown(s[0])]
        room.people = [q for q in room.people if wx0 < q[1] < wx1 and wy0 < q[2] < wy1]
        rows = shell(room)
        kitshow.HERE = a.kit / "scripts/art_library/station_kit"
        kitshow.FIXED.update(PAINTS)
        walls = kitshow.place(rows, a.faction, a.kit / "kit")
        get, themes = kitshow.materials(a.faction)
        tri, of = furnish(room.rows, get, themes)
        stock(room, of)
        people(room.people, (0, 0))
        x0, y0, x1, y1 = room.window
        lit = sum(len(LAMPS.get(r["piece"], ())) for r in room.rows)
        print(f"ROOM {a.room}: {len(room.rows)} pieces of {len({r['piece'] for r in room.rows})} kinds, {tri} triangles, {lit} lamp hints; walls and floor {walls['triangles']} triangles")
        half = max((y1 - y0) * 0.36 + (x1 - x0) * 0.12, (x1 - x0) * 0.30 + (y1 - y0) * 0.10) * 1.12
        view = ((x0 + x1) / 2, (y0 + y1) / 2 + 0.2, 0.9), half, kitshow.ORBIT, kitshow.ELEVATION, kitshow.FOV
    elif a.sides:
        kitshow.FIXED.update(PAINTS)
        get, themes = kitshow.materials(a.faction)
        rows, x = [], 0.0
        for n in a.sides.split(","):
            w, d, h = FACTS[n]["size"]
            step = max(w, d) + 0.7
            for y, turn, tip in ((0, 0, 0), (-3.6, 180, 0), (-7.4, 0, -90)):
                rows.append(dict(piece=n, x=x + step / 2, y=y, z=FACTS[n]["bounds"][1][1] if tip else 0.0, turn=turn, tip=tip, paint=FACTS[n]["paint"]))
            label(n, x + step / 2, -8.2, 0.13)
            x += step
        ground(-30, -40, x + 30, 40)
        furnish(rows, get, themes, lights=False)
        one_sided()
        view = (x / 2, -3.2, 0.6), max(4.4, x / 2 * size[1] / size[0] * 1.08), 0.0, math.radians(35), 0.3
    else:
        kitshow.FIXED.update(PAINTS)
        get, themes = kitshow.materials(a.faction)
        names = [n for n in (a.row.split(",") if a.row else FACTS)]
        names = [n for n in FACTS if any(n.startswith(t[:-1]) if t.endswith("*") else n == t for t in names)]
        rows, x, y, deep, wide = [], 0.0, 0.0, 0.0, 1e9
        big = 0.30 if a.sheet else 0.13
        rise = lambda n: 0.6 + 0.78 * FACTS[n]["size"][2] if a.sheet else 0  # a tall piece covers what stands behind it
        need = lambda n: max(FACTS[n]["size"][0] + 0.5, len(n) * 0.62 * big + 0.3)
        if a.sheet:
            # Rows as wide as the picture needs, so that the pieces fill it.
            for wide in range(20, 90):
                x = y = deep = 0.0
                lines = [[]]
                for n in names:
                    if x + need(n) > wide:
                        x = 0.0
                        lines.append([])
                    x += need(n)
                    lines[-1].append(n)
                gaps = [max(rise(n) for n in line) for line in lines]
                y = sum(g + max(FACTS[n]["size"][1] + 0.35 for n in line) for g, line in zip(gaps, lines)) - gaps[0]
                if y * 0.8 + 2 + gaps[0] * 0.8 < wide * size[1] / size[0]:
                    break
            x = y = deep = 0.0
        for n in names:
            w, d, _ = FACTS[n]["size"]
            step = need(n)
            if x + step > wide:
                line = next(l for l in lines if l[0] == n)
                x, y, deep = 0.0, y - deep - max(rise(m) for m in line), 0.0
            rows.append(dict(piece=n, x=x + step / 2, y=y - d / 2 if a.sheet else 0, z=0.0, turn=0, paint=FACTS[n]["paint"]))
            label(n, x + step / 2, y - d - 0.42 if a.sheet else -d / 2 - 0.32, big)
            x, deep = x + step, max(deep, d + 0.35)
        wide = wide if a.sheet else x
        low = y - deep if a.sheet else -3
        ground(-30, low - 30, wide + 30, 40)
        tri, _ = furnish(rows, get, themes, lights=not a.sheet)
        if a.sheet:
            view = (wide / 2, low / 2 + 0.3, 0.3), max(-low / 2 * 0.80 + 0.8, wide / 2 * size[1] / size[0] * 1.03), 0.0, math.radians(52), 0.12
        else:
            people([("crew.a", -0.7, 0, 0)], (0, 0))
            view = (wide / 2 - 0.4, 0, 0.75), max(1.5, wide / 2 * size[1] / size[0] * 1.15), 0.0 if wide > 14 else 0.30, math.radians(24), 0.3
    if a.view:
        v = [float(q) for q in a.view.split(",")]
        view = tuple(v[:3]), v[3], v[4], math.radians(v[5]), kitshow.FOV
    kitshow.void(-1.4)
    kitshow.stage()
    kitshow.camera(view, size)
    kitshow.output(a.out, size, a.samples)


main()
