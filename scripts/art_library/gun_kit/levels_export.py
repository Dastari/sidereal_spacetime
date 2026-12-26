"""Blender writer for the gun packs, using the same GLB format as ship_export.

Run Blender with -P scripts/art_library/gun_kit/levels_export.py -- gun_batteries
then run scripts/art_library/technology_pack.py gun_batteries. Roof guns extend
to their actual muzzle sockets, beyond the static fitting envelope.
"""

import importlib
import json
from pathlib import Path
import sys
import subprocess
from mathutils import Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.dont_write_bytecode = True

from orbital_kit import Block, COMPONENTS, ROOT
from gun_kit.levels_common import PIECES
from ship_parts import material, model, triangles

LAMPS = [
    ("emit_a@gun", None, 0.64),
    ("emit_w@gun", [1, 0.44, 0.07], 0),
    ("emit_c@gun", [1, 0.05, 0.62], 0.4),
    ("emit_a@gunOptic", [0.061, 0.497, 1], 0.8),
]
PAINT = dict(gun_plate="primary", gun_mark="accent", gun_guard="accent", gun_head="accent")
PAINT["gun_mark@round"] = "accent"
PAINT["trim@feed"] = [0.94, 0.48, 0.093]


def rows(part):
    for face, slot in zip(part.faces, part.slots, strict=True):
        pts = [Vector(part.verts[i]) for i in face]
        normal = sum((a.cross(b) for a, b in zip(pts, pts[1:] + pts[:1])), Vector()).normalized()
        if normal.length > 0.5:
            # Twisted armour transitions and pipe bends have two distinct planes.
            for i, j, k in triangles(pts, normal):
                a, b, c = pts[i], pts[j], pts[k]
                flat = (b - a).cross(c - a).normalized()
                if flat.length > 0.5:
                    yield slot, [a, b, c], [flat] * 3


def distant_rows(path, gun):
    mode = "side" if gun.get("side") else "roof"
    faces = subprocess.check_output(
        [
            "node",
            HERE / "distant.mjs",
            path,
            path.with_name("far." + path.name),
            str(gun["triangles"][1]),
            mode,
        ]
    )
    for slot, points in json.loads(faces):
        a, b, c = [Vector((x, -z, y)) for x, y, z in points]
        normal = (b - a).cross(c - a).normalized()
        if normal.length > 0.5:
            yield slot, [a, b, c], [normal] * 3


def export(family):
    if not family.startswith("gun_") or not family.isidentifier():
        raise ValueError(family)
    builder = importlib.import_module(f"orbital_{family}_levels")
    out = ROOT / "output/technology" / family
    out.mkdir(parents=True, exist_ok=True)
    manifest = {}
    for spec in COMPONENTS:
        if spec["kind"] not in builder.KINDS:
            continue
        kind, size = spec["id"].split(".")
        for t in range(2, 6):
            name = f"module.{kind}.t{t}.{size}"
            manifest[name] = {"far": True}
            for prefix, build in [("", builder.level), ("far.", builder.far_level)]:
                part = build(Block, spec, t)
                assert all(abs(x) <= spec["mount"]["cells"][0] / 2 + 0.00001 for x, _, _ in part.verts), name
                # A cold metal lip heats up independently of its aiming lamps.
                hot = {}
                for slot in sorted(set(part.slots)):
                    if slot.startswith(("metal@tip", "dark@bore", "gun_mark@round")):
                        metal = material(slot, LAMPS, PAINT)
                        metal.update(
                            emissiveFactor=[1, 0.106, 0.014],
                            extensions={"KHR_materials_emissive_strength": {"emissiveStrength": 0}},
                        )
                        hot[slot] = metal
                data, count = model(name, rows(part), LAMPS, PAINT, hot)
                (out / (prefix + name + ".glb")).write_bytes(data)
                if prefix:
                    path = out / (name + ".glb")
                    data, count = model(name, distant_rows(path, PIECES[spec["id"]]), LAMPS, PAINT, hot)
                    path.with_name("far." + path.name).write_bytes(data)
                print(prefix + name, count, flush=True)
    if not manifest:
        raise ValueError(family)
    (out / "models.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    for family in sys.argv[sys.argv.index("--") + 1 :]:
        export(family)
