"""Build every station kit piece.

blender -b --factory-startup -noaudio -P build.py -- OUT [--only text] [--glb] [--check]
Writes OUT/kit.blend (meshes), OUT/fixtures.json (light hints) and pieces.json beside this file: the
declared size, bounds, slots and triangle count of each piece. --check compares instead of writing.
--glb also exports one GLB per piece: one primitive per slot, no images.
"""

import argparse
import json
import sys
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True

import cargo  # noqa: E402,F401
import channel  # noqa: E402,F401
import docks  # noqa: E402,F401
import equipment  # noqa: E402,F401
import floors  # noqa: E402,F401
import hull  # noqa: E402,F401
import openings  # noqa: E402
import platforms  # noqa: E402,F401
import props  # noqa: E402,F401
import roofs  # noqa: E402,F401
import rooftops  # noqa: E402,F401
import signs  # noqa: E402,F401
import walls  # noqa: E402,F401
import ways  # noqa: E402,F401
from structure import PIECES  # noqa: E402

DECLARED = HERE / "pieces.json"


def export(mesh, path):
    ob = bpy.data.objects.new(mesh.name, mesh)
    bpy.context.scene.collection.objects.link(ob)
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.export_scene.gltf(
        filepath=str(path), export_format="GLB", use_selection=True, export_apply=False, export_yup=True,
        export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_animations=False, export_image_format="NONE",
    )
    bpy.data.objects.remove(ob)


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :]
    ap = argparse.ArgumentParser()
    ap.add_argument("out", type=Path)
    ap.add_argument("--only", default="")
    ap.add_argument("--glb", action="store_true")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    a.out.mkdir(parents=True, exist_ok=True)
    rows, fixtures, meshes = [], {}, set()
    for name, make in PIECES.items():
        if a.only and a.only not in name:
            continue
        p = make()
        p.lit = name.startswith(("hull.", "roof.glass", "roof.dome.quarter"))
        m = p.mesh()
        m.use_fake_user = True
        meshes.add(m)
        if name.startswith(("dock.tractor.", "dock.strobe")) and "signal" in p.parts:
            # The same piece at rest, for pictures.
            q = make()
            for key in ("faces", "normals", "slots", "shades", "paints", "parts"):
                setattr(q, key, [v for v, part in zip(getattr(q, key), p.parts) if part != "signal"])
            q.name += ".off"
            off = q.mesh()
            off.use_fake_user = True
            meshes.add(off)
        rows.append(p.report())
        if name in openings.LEAVES:
            rows[-1]["leaves"] = openings.LEAVES[name]
        if p.lights:
            fixtures[name] = p.lights
        if a.glb:
            (a.out / "glb").mkdir(exist_ok=True)
            export(m, a.out / "glb" / f"{name}.glb")
    head = dict(schema="sidereal.station-kit/1", status="look sample, not owner-approved", unit="metre")
    text = "{\n" + "".join(f'  "{k}": {json.dumps(v)},\n' for k, v in head.items())
    text += '  "pieces": [\n    ' + ",\n    ".join(json.dumps(r) for r in rows) + "\n  ]\n}\n"
    if not a.only:
        bpy.data.libraries.write(str(a.out / "kit.blend"), meshes, fake_user=True, compress=True)
        (a.out / "fixtures.json").write_text(json.dumps(fixtures))
        if a.check:
            if DECLARED.read_text() != text:
                raise SystemExit("pieces.json does not match the generator")
        else:
            DECLARED.write_text(text)
    print("KIT", len(rows), "pieces", sum(r["triangles"] for r in rows), "triangles")
    for r in sorted(rows, key=lambda r: -r["triangles"])[:12]:
        print("  ", r["triangles"], r["id"])


if __name__ == "__main__":
    main()
