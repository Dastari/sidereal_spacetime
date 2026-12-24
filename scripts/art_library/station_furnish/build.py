"""Build the furnish pieces: everything that stands inside the station's rooms.

blender -b --factory-startup -noaudio -P build.py -- OUT [--only text,text] [--glb DIR] [--check]
OUT/furnish.blend + OUT/fixtures.json are for the preview renders. --glb writes one GLB per group and
pieces.json beside this file: size, collision, sockets, places to stand, lamps and counts per piece.
--check builds and compares pieces.json and the GLB files instead of writing them.
The build fails when a piece shows the inside of a face from one of 14 directions (sides.py): finish every side."""

import argparse
import json
import sys
import traceback
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True

import cabin, cargo, control, counters, displays, goods, green, habitat, living, machines, plant_hall, seating, security, works, showroom  # noqa: E402,E401,F401
import pack  # noqa: E402
from forms import FITTINGS  # noqa: E402
from mathutils.geometry import tessellate_polygon  # noqa: E402
from paints import PAINTS, PINNED  # noqa: E402
from sides import INSIDE, openings  # noqa: E402

DECLARED = HERE / "pieces.json"
OPEN = 0.004  # share of a view in which the inside of a face may show
# The game bakes a lamp in a colour of the room or in fixed amber: white and blue light takes the room's light line.
LAMP = {"emit_a": "emit_a", "emit_b": "emit_b", "warm": "amber"}
tess = lambda loops: [tuple(t) for t in tessellate_polygon(loops)]


def preview(p, name):
    """Blender mesh with one material per paint and slot, named slot.<slot>[@<paint>]."""
    me = bpy.data.meshes.new(name)
    me.from_pydata(p.verts, [], p.faces)
    keys = [s + ("@" + q if q else "") for s, q in zip(p.slots, p.pins)]
    used = sorted(set(keys))
    for k in used:
        me.materials.append(bpy.data.materials.get("slot." + k) or bpy.data.materials.new("slot." + k))
    me.color_attributes.new("COLOR_0", "FLOAT_COLOR", "CORNER")
    colour = me.color_attributes["COLOR_0"].data
    normals = []
    for f, k, ns, shade in zip(me.polygons, keys, p.normals, p.shades):
        f.material_index, f.use_smooth = used.index(k), True
        for li, n in zip(f.loop_indices, ns):
            colour[li].color = (shade, shade, shade, 1)
            normals.append(n)
    me.normals_split_custom_set(normals)
    me.validate(clean_customdata=False)
    me.use_fake_user = True
    return me


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :]
    ap = argparse.ArgumentParser()
    ap.add_argument("out", type=Path)
    ap.add_argument("--only", default="")
    ap.add_argument("--glb", type=Path)
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    a.out.mkdir(parents=True, exist_ok=True)
    only = [t for t in a.only.split(",") if t]
    rows, lamps, meshes, groups, broken, loose = [], {}, set(), {}, [], []
    for name, make in FITTINGS.items():
        if only and not any(t in name for t in only):
            continue
        # Drawn for ships (../ship_furniture.py). No station has any of it yet: a kit of its own when one does.
        if not only and make.group == "cabin":
            continue
        for lod in (0, 1):
            try:
                p = make(lod)
            except Exception as e:  # report every broken piece in one run, then fail
                last = traceback.extract_tb(e.__traceback__)
                at = [f"{Path(t.filename).name}:{t.lineno}" for t in last if "station_" in t.filename]
                broken.append(f"{name}.lod{lod}: {type(e).__name__} {e} at {' > '.join(at)}")
                continue
            assert set(p.pins) - {""} <= set(PINNED), (name, set(p.pins) - set(PINNED))
            open_ = {k: round(v, 3) for k, v in openings(p, slits=False)[0].items() if v > OPEN and not name.startswith(INSIDE)}
            if open_:
                loose.append(f"{name}.lod{lod} {open_}")
            meshes.add(preview(p, f"{name}.lod{lod}"))
            facts = {k: v for k, v in p.report().items() if k in ("size", "cells", "collision", "sockets", "use")}
            if p.lights:
                facts["lamps"] = [[*(round(v, 3) for v in l["at"]), l["watts"], LAMP.get(l["colour"], "emit_a") if isinstance(l["colour"], str) else "emit_a"] for l in p.lights]
            groups.setdefault(make.group, []).append((name, lod, p, facts))
            if lod == 0:
                rows.append(dict(p.report(), paint=make.paint))
                if p.lights:
                    lamps[name] = p.lights
    bpy.data.libraries.write(str(a.out / "furnish.blend"), meshes, fake_user=True, compress=True)
    (a.out / "fixtures.json").write_text(json.dumps(lamps))
    target = a.out if a.check or not a.glb else a.glb
    target.mkdir(parents=True, exist_ok=True)
    byname = {r["id"]: r for r in rows}
    for group, pieces in groups.items():
        for name, c in pack.write(target / f"{group}.glb", pieces, PINNED, tess, group).items():
            byname[name].update(c)
            byname[name].pop("triangles", None)
    for r in rows:
        b = r["bounds"]
        w, d, h = r["size"]
        over = [round(max(-b[0][0] - w / 2, b[1][0] - w / 2), 3), round(max(-b[0][1] - d / 2, b[1][1] - d / 2), 3), round(b[1][2] - h, 3)]
        if max(over) > 0.03:
            print("  SIZE", r["id"], "stands out by", over)
    head = dict(schema="sidereal.station-furnish/1", status="draft art, not owner-approved", unit="metre", front="-Y", paints={k: {s: [round(c, 4) for c in v] if isinstance(v, tuple) else v for s, v in t.items()} for k, t in PAINTS.items() if k in PINNED or k.startswith(("fit:", "crate:"))})
    text = "{\n" + "".join(f'  "{k}": {json.dumps(v)},\n' for k, v in head.items())
    text += '  "pieces": [\n    ' + ",\n    ".join(json.dumps(r) for r in rows) + "\n  ]\n}\n"
    if a.check:
        same = json.loads(DECLARED.read_text()) == json.loads(text) and all((a.glb / f"{g}.glb").read_bytes() == (a.out / f"{g}.glb").read_bytes() for g in groups)
        if not same:
            raise SystemExit("pieces.json or a GLB does not match the generator")
        print("CHECK ok")
    elif a.glb and not broken and not only:
        DECLARED.write_text(text)
    (a.out / "pieces.json").write_text(text)
    print("FURNISH", len(rows), "pieces", {k: sum(r[k]["triangles"] for r in rows if k in r) for k in ("lod0", "lod1")}, "triangles")
    for r in rows:
        print(f'  {r["id"]:16} {r["lod0"]["triangles"]:6} {r.get("lod1", dict(triangles=0))["triangles"]:6}  draws {r["lod0"]["draws"]}')
    print("OPEN SIDES", len(loose), *loose, sep="\n  ")
    if broken or loose:
        raise SystemExit("BROKEN\n" + "\n".join(broken + [f"open side: {l}" for l in loose]))


if __name__ == "__main__":
    main()
