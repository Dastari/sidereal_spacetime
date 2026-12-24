"""Author the crew packs (#738): what every pack of the first sets looks like now, in the crew look v3 block kit.

Shapes are in crew_pack_shapes.py, colours in crew_pack_table.py. These are game-owned revisions beside the pinned study, under
file names of their own: the study snapshot stays byte-exact.

blender -b --factory-startup -noaudio -t 2 -P scripts/art_library/crew_packs.py -- --study <checkout> [--draft <folder>]

<checkout> is a copy of the crew study at the commit pinned in crew-study.catalog.json; it is only read. Writes the skinned source
GLBs, the fitted runtime packs, the editable .blend and the catalogue. Afterwards measure the mounts again, bake the armoury
shelf again and draw the icons again.
"""
import argparse
import gzip
import json
from pathlib import Path
import sys

import bpy

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from crew_flightline import CATALOG as STUDY, Garment  # noqa: E402
from refit_crew_joints import Glb, ROOT, sha  # noqa: E402

REVISION = "packs-r001"
RUNTIME = ROOT / "assets/runtime/crew" / REVISION
BLEND = ROOT / "assets/source/crew-packs/r001/packs.blend"
OUTPUT = ROOT / "packages/content/src/crew-packs.catalog.json"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--study", type=Path, required=True)
    parser.add_argument("--draft", type=Path, help="Write everything under this folder instead of the repository")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    sys.path.insert(0, str(args.study.resolve() / "src"))
    from cr import mats, rig, scene
    from crew_pack_shapes import Pack
    from crew_pack_table import FAMILIES, GLOW, PACKS

    runtime, blend, output = RUNTIME, BLEND, OUTPUT
    if args.draft:
        base = args.draft.resolve()
        runtime, blend, output = base / REVISION, base / "packs.blend", base / "catalog.json"
    elif RUNTIME.exists():
        raise FileExistsError("Immutable revision exists; author a new revision instead")

    scene.reset()
    parts, packs = {}, {}
    for row, pack in enumerate(PACKS.values()):
        part = pack["part"]
        k = Pack(part)
        pack["build"](k)
        collection = scene.collection(part)
        arm = rig.build_armature(collection, name="crew_rig")
        # The game reads a paint slot from its material's name: no "crew.dark.002".
        for old in bpy.data.materials:
            if old.name.startswith("crew.") and " " not in old.name:
                old.name = f"{old.name} {row}"
        used = {slot: colour for slot, colour in pack["palette"].items() if slot in k.b.slots}
        families = {slot: FAMILIES[slot] for slot in used if slot in FAMILIES}
        slots = mats.palette_materials({slot: mats.srgb(c) for slot, c in used.items()}, families,
                                       emit_strength={slot: GLOW for slot in ("emit", "emit_b") if slot in used})
        ob = k.b.object(arm, slots, collection, name=f"GEO-{part}-all")
        ob["crew_part"] = part
        bpy.ops.object.select_all(action="DESELECT")
        for o in (arm, ob):
            o.select_set(True)
        bpy.context.view_layer.objects.active = arm
        file = f"parts/armor/{part}_pack@all.glb"
        source = runtime / file
        source.parent.mkdir(parents=True, exist_ok=True)
        # The study's own export settings (src/export_crew.py).
        bpy.ops.export_scene.gltf(
            filepath=str(source), export_format="GLB", use_selection=True, export_yup=True, export_apply=False,
            export_skins=True, export_extras=True, export_materials="EXPORT", export_texcoords=True, export_normals=True,
            export_vertex_color="ACTIVE", export_tangents=False, export_def_bones=False,
            export_rest_position_armature=True, export_animations=False, export_morph=False, export_lights=False,
            export_cameras=False, export_attributes=False)
        arm.name = f"rig {part}"
        arm.location.x = row

        # The same cavity bake and paint spans as every other fitted pack.
        glb = Glb(source)
        garment = Garment(glb, part)
        # A plain outfit paints everything "dark" in its bright accent. Straps and back panels keep a colour of their own;
        # only the jetpack takes this colour from its suit.
        if part != "back.eva_jetpack":
            garment.by_slot["graphite"] = garment.by_slot.pop("dark", [])
        triangles = len(garment.triangles)
        garment.bake()
        packed = gzip.compress(garment.pack(), compresslevel=7, mtime=0)
        (runtime / (file.replace("@", "-") + ".pack")).write_bytes(packed)
        parts[part] = {
            "slot": "back", "palette": used, "families": families, "covers": [], "hair_mode": None,
            "files": {"all": {"file": file, "sha256": sha(glb.original), "bytes": len(glb.original), "tris": triangles}}}
        packs[file] = {"source": sha(glb.original), "sha256": sha(packed), "bytes": len(packed)}
        print("PACK", part, triangles, "triangles", len(packed), "bytes", flush=True)

    blend.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(blend), compress=True)
    record = {
        "schema": "sidereal.crew-addition.v1", "revision": REVISION, "status": "provisional, not owner-approved",
        "studyRevision": STUDY["revision"], "studyCommit": STUDY["sourceCommit"], "sourceBlendSha256": sha(blend.read_bytes()),
        "parts": parts, "packs": packs}
    output.write_text(json.dumps(record, indent=2) + "\n")


if __name__ == "__main__":
    main()
