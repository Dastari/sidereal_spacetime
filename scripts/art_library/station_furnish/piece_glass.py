"""The glass in the furniture that breaks (#3338): python3 piece_glass.py [--check]

Read from the models that the game draws, so the rules, the picture and the sounds know the same panes: the see-through
layer of the station pieces (assets/runtime/station/furnish-r008) and the clear panes of the cabin furniture of ships
(assets/source/ship-kit/cabin-r001). Writes packages/content/src/furniture-glass.v1.json. A new piece with glass stops
this script until it is named below."""

import gzip
import json
import struct
import sys
from math import atan2, degrees, hypot
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
STATION = ROOT / "assets/runtime/station/furnish-r008"
SHIP = ROOT / "assets/source/ship-kit/cabin-r001/cabin.kit.gz"
PINS = ROOT / "packages/render/src/prefab-ship/cabin-kit.json"
OUT = ROOT / "packages/content/src/furniture-glass.v1.json"

USE = {
    **dict.fromkeys(("bar.case.1", "booth.guard", "cabinet.medical", "case.wall", "island", "vend.drink", "vend.snack"), "case"),
    **dict.fromkeys(("den.glass.2", "gantry.cabin", "cabin.locker.gun", "cabin.basin"), "case"),
    **dict.fromkeys(("divider.2", "shower.1", "cabin.shower"), "divider"),
}
# Bent out of one sheet: whatever hits it, all of it goes.
ONE = {"bar.case.1"}
# The glass cover of the arena stays whole. The others are puddles, drinking glasses, a drip and a window for a finger.
WHOLE = {"cover.glass.1", "cover.glass.2", "junk.leak", "den.bucket.drip", "good.glass", "place.set", "top.carafe",
         "monitor.medical", "cabin.monitor", "cabin.drill"}


def sheets(blob):
    """(name of the node, its triangles) of everything see-through in one GLB, in the frame of the piece: Z up."""
    size = struct.unpack("<I", blob[12:16])[0]
    doc, data = json.loads(blob[20 : 20 + size]), blob[28 + size :]

    def read(i):
        a = doc["accessors"][i]
        view, form = doc["bufferViews"][a["bufferView"]], {5126: "f", 5123: "H", 5125: "I"}[a["componentType"]] * {"SCALAR": 1, "VEC3": 3}[a["type"]]
        start, step = view.get("byteOffset", 0) + a.get("byteOffset", 0), view.get("byteStride") or struct.calcsize("<" + form)
        return [struct.unpack_from("<" + form, data, start + k * step) for k in range(a["count"])]

    for node in doc["nodes"]:
        for part in doc["meshes"][node["mesh"]]["primitives"] if "mesh" in node else ():
            clear = node["name"].endswith(".lod0.clear") or "material" in part and doc["materials"][part["material"]]["name"] == "glass_cab"
            if clear:
                points = [(x, -z, y) for x, y, z in read(part["attributes"]["POSITION"])]
                index = [i for i, in read(part["indices"])]
                yield node["name"], [[points[k] for k in index[i : i + 3]] for i in range(0, len(index), 3)]


def flat(triangles):
    """Triangles that touch and lie in one plane, as (its normal, its corners)."""
    out = []
    for t in triangles:
        u, v = ([t[k][i] - t[0][i] for i in range(3)] for k in (1, 2))
        n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
        long = hypot(*n)
        if long < 1e-7:
            continue
        n, mine = [x / long for x in n], {tuple(round(x, 3) for x in p) for p in t}
        same = [f for f in out if sum(a * b for a, b in zip(f[0], n)) > 0.999 and f[1] & mine]
        for f in same[1:]:
            out.remove(f)
            same[0][1].update(f[1])
        if same:
            same[0][1].update(mine)
        else:
            out.append((n, mine))
    return out


def pane(normal, points):
    """Ends of the lower edge (the front looks to the right of a to b), heights, and how far the upper edge lies behind the lower."""
    x, y, _ = normal
    flat_ = hypot(x, y)
    # What lies flat goes on from the pane before it: its width runs along X.
    x, y = (x / flat_, y / flat_) if flat_ > 0.05 else (0.0, -1.0)
    along, out = [-p[0] * y + p[1] * x for p in points], [p[0] * x + p[1] * y for p in points]
    high = [p[2] for p in points]
    at = lambda s: [round(-y * s + x * max(out), 3) + 0.0, round(x * s + y * max(out), 3) + 0.0]
    return dict(a=at(min(along)), b=at(max(along)), low=round(min(high), 3), high=round(max(high), 3), back=round(max(out) - min(out), 3))


def panes(name, triangles):
    """What of a piece is a pane: no narrow sides, and the two faces of one sheet are one."""
    found = []
    for normal, points in flat(triangles):
        p = pane(normal, points)
        if hypot(p["b"][0] - p["a"][0], p["b"][1] - p["a"][1]) > 0.1 and hypot(p["high"] - p["low"], p["back"]) > 0.1:
            found.append((normal, p))
    out = []
    for normal, p in found:
        mid = [(p["a"][i] + p["b"][i]) / 2 for i in (0, 1)]
        twin = next((q for n, q in out if sum(a * b for a, b in zip(n, normal)) < -0.99
                     and hypot(mid[0] - (q["a"][0] + q["b"][0]) / 2, mid[1] - (q["a"][1] + q["b"][1]) / 2) < 0.05), None)
        if twin:  # The sheet lies in the middle of both.
            gap = [(p[e][i] - twin[f][i]) / 2 for e, f in (("a", "b"),) for i in (0, 1)]
            for e in "ab":
                twin[e] = [round(twin[e][i] + gap[i], 3) + 0.0 for i in (0, 1)]
        else:
            out.append((normal, p))
    out = [p for _, p in out]
    if name in ONE:
        whole = dict(a=out[0]["a"], b=out[0]["b"], low=min(p["low"] for p in out), high=max(p["high"] for p in out))
        lean = degrees(atan2(sum(p["back"] for p in out if p["high"] > p["low"]), whole["high"] - whole["low"]))
        return [dict(use=USE[name], **whole, leanDeg=round(lean, 1), faces=out)]
    return [dict(use=USE[name], **{k: p[k] for k in ("a", "b", "low", "high")}, **(dict(leanDeg=round(degrees(atan2(p["back"], p["high"] - p["low"])), 1)) if p["back"] > 0.01 else {})) for p in out]


def pieces():
    for path in sorted(STATION.glob("*.glb")):
        for name, triangles in sheets(path.read_bytes()):
            yield name.removesuffix(".lod0.clear"), triangles
    kit, at = gzip.decompress(SHIP.read_bytes()), 0
    for pin in json.loads(PINS.read_text())["pieces"]:
        for _, triangles in sheets(kit[at : at + pin["bytes"]]):
            yield pin["id"].removeprefix("prop."), triangles
        at += pin["bytes"]


found = {}
for name, triangles in pieces():
    if name in WHOLE:
        continue
    if name not in USE:
        raise SystemExit(f"{name} has glass: name it in USE or in WHOLE")
    found[name] = panes(name, triangles)
if missing := USE.keys() - found.keys():
    raise SystemExit(f"no glass in {sorted(missing)}")
text = "{\n" + ",\n".join(f"  {json.dumps(k)}: {json.dumps(v)}" for k, v in sorted(found.items())) + "\n}\n"
if "--check" not in sys.argv:
    OUT.write_text(text)
elif json.loads(OUT.read_text()) != found:
    raise SystemExit(f"{OUT.name} does not match the models: run piece_glass.py")
print(len(found), "pieces with", sum(map(len, found.values())), "panes")
