"""Write the released part of the kit as GLB files for the game, one per group, near and far version.

blender -b --factory-startup -P export.py -- OUT [--check DIR]
OUT gets <group>.glb and index.json: for each piece its group, cells, collision, sockets, leaves and
triangle counts. --check compares with an earlier export byte by byte."""

import argparse
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True

import cargo  # noqa: E402,F401
import channel  # noqa: E402,F401
from mathutils import Vector  # noqa: E402

import docks  # noqa: E402,F401
import equipment  # noqa: E402,F401
import facade  # noqa: E402,F401
import floors  # noqa: E402,F401
import glb  # noqa: E402
import hull  # noqa: E402,F401
import openings  # noqa: E402
import platforms  # noqa: E402,F401
import rooftops  # noqa: E402,F401
import walls  # noqa: E402,F401
import ways  # noqa: E402,F401
from mesh import Piece  # noqa: E402
from structure import CUT, PIECES  # noqa: E402

GROUPS = {
    "structure": ("face.", "bay.", "post.", "rail.", "edge.", "leaf.sliding", "leaf.glass.", "leaf.staff", "leaf.cargo", "leaf.blast", "leaf.airlock",
                  "leaf.low", "desk.front", "floor.deck", "floor.medical",
                  "floor.works", "floor.hangar", "floor.garden", "floor.field.dark", "floor.edge", "floor.mark", "floor.grate.run", "floor.glass.run",
                  "floor.hatch"),
    "ways": ("stair.step", "stair.side", "stair.newel", "lift.post", "lift.pane", "lift.door", "leaf.lift", "cab.", "hoist.", "gate.", "button.post",
             "airlock.side"),
    "hull": ("hull.plate", "hull.split", "hull.dark", "hull.raised", "hull.notch", "hull.tiles", "hull.vent", "hull.hatch", "hull.pipes",
             "hull.radiator", "hull.box", "hull.patch", "hull.ladder", "hull.rib", "hull.emitter", "hull.window", "hull.strip", "hull.glass",
             "hull.lean", "hull.brace", "hull.oriel", "hull.blind", "hull.band", "hull.fin", "hull.tanks", "hull.armour", "hull.array", "hull.control", "hull.number", "hull.alcove", "hull.stripe", "hull.corner", "hull.joint", "hull.lip", "hull.keel", "decal."),
    "facade": ("facade.",),
    "roof": ("roof.deck", "roof.armour", "roof.sheet", "roof.repair", "roof.bay", "roof.radiator", "roof.tanks", "roof.walk", "roof.lamp", "roof.mount",
             "roof.turret.tower", "roof.glass", "roof.dome.quarter", "roof.trench", "roof.vent", "roof.machine", "roof.hatch", "roof.skylight",
             "roof.mast", "roof.equip", "roof.dish", "roof.pipe", "roof.street", "roof.house", "roof.cooler", "roof.ridge", "roof.landmark"),
    "docks": ("dock.", "truss.", "platform.", "aerial.", "sign.frame.", "joint.collar"),
    "services": ("service.", "riser.", "tray.", "plinth.", "battery.rack", "breaker.box"),
}


def collision(p, name):
    """Boxes a body cannot enter: [x0, y0, x1, y1, height] in the piece's own frame. Empty: walk over it."""
    if name.startswith("dock.cargo.booth"):
        return [[0, 0, 4, 3, 2.8]]
    if name.startswith(("hull.", "facade.", "decal.", "roof.", "dock.", "truss.", "platform.", "aerial.", "sign.frame.", "joint.")):  # the outline of the station is solid by itself
        return []
    if name.startswith(("floor.", "service.", "edge.", "tray.", "face.jamb")) and name != "floor.hatch.open.1":
        return []
    w, d, h = p.size
    if name.startswith("face.portal."):
        return [[0, -0.33, openings.IN, 0, 3], [w - openings.IN, -0.33, w, 0, 3]]
    if name.startswith(("face.", "bay.")):
        out = 0.30 if name == "face.rib.1" else 0.165
        return [[0, -out, w, 0, h]]
    lo = [min(v[i] for v in p.verts) for i in range(3)]
    hi = [max(v[i] for v in p.verts) for i in range(3)]
    return [[round(lo[0], 3), round(lo[1], 3), round(hi[0], 3), round(hi[1], 3), round(hi[2], 3)]]


def lamps(p):
    """[x, y, z, watts, colour] of what lights the surroundings: the game bakes it into the room's own mesh.
    A piece without a light of its own gets one for its lit faces, a hand in front of them."""
    if p.lights:
        return [[*(round(v, 2) for v in l["at"]), l["watts"], l["colour"] if l["colour"] in ("emit_a", "amber", "beam", "interior") else "emit_b"] for l in p.lights]
    total, at, out, amber = 0.0, Vector(), Vector(), False
    for ids, slot, shade, normals, paint in zip(p.faces, p.slots, p.shades, p.normals, p.paints):
        if slot != "emit_b" or shade < 0.6:
            continue
        pts = [p.verts[i] for i in ids]
        area = sum(((b - pts[0]).cross(c - pts[0]).length / 2 for b, c in zip(pts[1:], pts[2:])), 0.0)
        total, at, out, amber = total + area, at + sum(pts, Vector()) / len(pts) * area, out + normals[0] * area, amber or paint == "safety"
    if total < 0.008:
        return []
    at, out = at / total, out / total
    at += out.normalized() * 0.35 if out.length > 0.1 else Vector((0, 0, 0.3))
    return [[*(round(v, 2) for v in at), round(min(14, max(4, total * 160)), 1), "amber" if amber else "emit_b"]]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out", type=Path)
    ap.add_argument("--check", type=Path)
    a = ap.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    a.out.mkdir(parents=True, exist_ok=True)
    index = {}
    for group, keys in GROUPS.items():
        rows = []
        for name in sorted(n for n in PIECES if n.startswith(keys)):
            Piece.lod = 0
            near = PIECES[name]()
            Piece.lod = 1
            far = PIECES[name]()
            Piece.lod = 0
            facts = dict(cells=near.size, collision=collision(near, name))
            found = lamps(near)
            if found:
                facts["lamps"] = found
            if near.sockets:
                facts["sockets"] = near.sockets
            leaves = openings.LEAVES.get(name.replace("face.", "", 1)) if name.startswith("face.portal.") else None
            if leaves:
                facts["leaves"] = [dict(piece=r["piece"], at=r["at"], turned=bool(r["turn"]), travel=r["travel"]) for r in leaves]
            rows.append((name, near, far, facts))
        counts = glb.write(a.out / f"{group}.glb", rows, dict(group=group))
        for name, near, _, facts in rows:
            index[name] = dict(group=group, note=near.note, triangles=counts[name], **facts)
        size = (a.out / f"{group}.glb").stat().st_size
        print("EXPORT", group, len(rows), "pieces", sum(c[0] for c in counts.values()), "triangles near",
              sum(c[1] for c in counts.values()), "far", size, "bytes")
    text = '{"schema":"sidereal.station-kit/1","cutHeightM":%s,"pieces":{\n' % CUT
    text += ",\n".join(f"{json.dumps(k)}:{json.dumps(v)}" for k, v in sorted(index.items())) + "\n}}\n"
    (a.out / "index.json").write_text(text)
    if a.check:
        for f in sorted(a.out.iterdir()):
            if f.read_bytes() != (a.check / f.name).read_bytes():
                raise SystemExit(f"{f.name} differs from the released file")


if __name__ == "__main__":
    main()
