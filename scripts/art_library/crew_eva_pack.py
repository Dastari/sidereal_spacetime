"""Author the EVA jetpack worn on the back, in the crew look v3 block kit (#474).

Life-support body with a lit gauge, a vent and a battery, two white side tanks with cyan
bands, a navy top unit with an orange lamp, and two nozzles under it. It is a game-owned
addition beside the pinned crew study: the study snapshot, the refit and the other fitted
packs stay byte-exact.

blender -b --factory-startup -noaudio -P scripts/art_library/crew_eva_pack.py -- --study <checkout>

<checkout> is a copy of the crew study at the commit pinned in crew-study.catalog.json. Its
`src/cr` holds the shared rig, materials and block kit; it is only read. Writes the skinned
source GLB, the fitted runtime pack, the editable .blend and the catalogue.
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

REVISION = "eva-pack-r001"
PART = "back.eva_jetpack"
RUNTIME = ROOT / "assets/runtime/crew" / REVISION
BLEND = ROOT / "assets/source/crew-eva-pack/r001/eva-pack.blend"
OUTPUT = ROOT / "packages/content/src/crew-eva-pack.catalog.json"

P, S, A, M, D, E, EB = "suit_primary", "suit_secondary", "accent", "metal", "dark", "emit", "emit_b"
PALETTE = {P: "#edf4ff", S: "#304577", A: "#ff9425", M: "#cfddf8", D: "#171c36", E: "#12bfff", EB: "#ff9425"}
FAMILIES = {P: "plastic", S: "plastic_dark", A: "plastic_colour", M: "plastic", D: "plastic_dark"}
GLOW = {E: 3.5, EB: 3.0}


def tank(k, x, y, r, z0, z1, mat, **kw):
    """Stepped eight-sided cylinder: two crossed blocks, like every round shape in this kit."""
    n = r * 0.62
    k.m("chest", x - r, x + r, y - n, y + n, z0, z1, mat, **kw)
    k.m("chest", x - n, x + n, y - r, y + r, z0, z1, mat, **kw)


def build(K, BK):
    """Blocks in rig voxels: +Y forward, so the pack grows from BK towards -Y. All on the chest."""
    k = K(PART, "wide")
    c, m, bk, bm, o = k.c, k.m, k.bk, k.bm, k.o
    B = "chest"
    m(B, 3.2, 4.8, BK - 0.3, BK + 0.6, 29.0, 37.6, D)                    # shoulder straps
    c(B, -5.5, 5.5, -13.3, BK + 0.2, 23.0, 37.8, D)                      # dark frame, seen in every gap
    m(B, 4.7, 6.3, -14.0, BK - 0.6, 23.4, 37.2, M)                       # rails
    for z in (24.6, 34.6):                                               # rail clamps
        bm(B, 4.9, 6.1, z, z + 1.5, -14.0, 0.45, D)

    y = -14.7                                                            # life-support panel
    c(B, -4.3, 4.3, y, -12.8, 28.4, 37.0, P, tone=0.02)
    c(B, -3.6, 3.6, y - 0.5, y + 0.6, 29.0, 36.4, P, tone=0.02)
    bk(B, -1.8, 1.8, 31.6, 35.6, y - 0.5, 0.35, D)
    bk(B, -1.25, 1.25, 32.2, 35.0, y - 0.5, 0.6, E)
    bm(B, 2.35, 3.35, 32.4, 35.0, y - 0.5, 0.45, A)
    bk(B, -2.6, 2.6, 29.7, 30.7, y - 0.5, 0.3, M)

    c(B, -4.3, 4.3, -14.5, -12.8, 23.6, 28.0, D)                         # vent
    for i in range(3):
        bk(B, -3.3, 3.3, 24.3 + 1.25 * i, 25.0 + 1.25 * i, -14.5, 0.45, M)

    c(B, -3.6, 3.6, -14.9, -7.0, 20.8, 23.3, P)                          # battery with navy ends
    m(B, 3.4, 6.2, -15.2, -6.8, 20.5, 23.5, S)
    m(B, 3.1, 5.7, -14.5, -11.8, 19.9, 20.8, D)                          # nozzles, over the thrust ports
    m(B, 2.7, 6.1, -14.9, -11.4, 18.7, 20.2, S)
    m(B, 3.2, 5.6, -14.4, -11.9, 17.9, 19.0, E)

    X, Y = 8.55, -11.6                                                   # side tanks
    tank(k, X, Y, 2.75, 23.0, 36.6, P, tone=0.02)
    tank(k, X, Y, 2.05, 36.2, 37.8, P)
    tank(k, X, Y, 2.95, 21.9, 23.6, S)
    tank(k, X, Y, 1.7, 21.2, 22.2, D)
    for z in (25.0, 33.9):
        tank(k, X, Y, 2.85, z, z + 0.95, E)
    bm(B, 7.3, 9.8, 26.8, 33.2, Y - 2.75, 0.45, D)                       # lit gauge on the back of each tank
    bm(B, 8.0, 9.1, 27.8, 32.2, Y - 2.75, 0.7, E)
    o(B, Y - 1.65, Y + 1.65, 26.8, 33.2, X + 2.75, 0.55, D)              # ribbed clamp on the outside
    for i in range(4):
        o(B, Y - 1.2, Y + 1.2, 27.6 + 1.35 * i, 28.25 + 1.35 * i, X + 2.75, 0.85, M)

    o(B, Y - 0.8, Y + 0.8, 22.1, 23.4, X + 2.95, 0.35, D)                # side jet, see crew_eva_ports.py

    c(B, -5.0, 5.0, -13.7, -10.8, 37.4, 40.0, D)                         # top unit, clear of the head
    m(B, 4.6, 8.0, -12.6, -11.0, 37.6, 38.9, D)                          # feed pipes to the tanks
    c(B, -5.9, 5.9, -14.7, -10.7, 39.6, 43.6, S, tone=0.02)
    c(B, -5.2, 5.2, -14.1, -11.0, 43.2, 44.3, S)
    bk(B, -1.6, 1.6, 40.9, 43.0, -14.7, 0.35, D)
    bk(B, -1.1, 1.1, 41.3, 42.6, -14.7, 0.6, EB)
    m(B, 2.4, 3.3, -13.2, -12.0, 44.0, 45.3, D)                          # carry handle
    c(B, -3.3, 3.3, -13.2, -12.0, 45.0, 45.8, D)
    return [k.b]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--study", type=Path, required=True)
    parser.add_argument("--draft", type=Path, help="Write everything under this folder instead of the repository")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    sys.path.insert(0, str(args.study.resolve() / "src"))
    from cr import mats, rig, scene
    from cr.armor import BK
    from cr.blocks import K

    runtime, blend, output = RUNTIME, BLEND, OUTPUT
    if args.draft:
        base = args.draft.resolve()
        runtime, blend, output = base / REVISION, base / "eva-pack.blend", base / "catalog.json"
    elif RUNTIME.exists():
        raise FileExistsError("Immutable revision exists; author a new revision instead")

    scene.reset()
    collection = scene.collection("EXPORT")
    arm = rig.build_armature(collection, name="crew_rig")
    slots = mats.palette_materials({k: mats.srgb(v) for k, v in PALETTE.items()}, FAMILIES, emit_strength=GLOW)
    objects = [arm]
    for blocks in build(K, BK):
        ob = blocks.object(arm, slots, collection, name=f"GEO-{PART}-all")
        ob["crew_part"] = PART
        objects.append(ob)
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objects:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = arm

    file = f"parts/armor/{PART}@all.glb"
    source = runtime / file
    source.parent.mkdir(parents=True, exist_ok=True)
    # The study's own export settings (src/export_crew.py).
    bpy.ops.export_scene.gltf(
        filepath=str(source), export_format="GLB", use_selection=True, export_yup=True, export_apply=False,
        export_skins=True, export_extras=True, export_materials="EXPORT", export_texcoords=True, export_normals=True,
        export_vertex_color="ACTIVE", export_tangents=False, export_def_bones=False,
        export_rest_position_armature=True, export_animations=False, export_morph=False, export_lights=False,
        export_cameras=False, export_attributes=False)
    blend.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(blend), compress=True)

    # The same cavity bake and paint spans as every other fitted pack.
    glb = Glb(source)
    garment = Garment(glb, PART)
    triangles = len(garment.triangles)
    garment.bake()
    packed = gzip.compress(garment.pack(), compresslevel=7, mtime=0)
    (runtime / (file.replace("@", "-") + ".pack")).write_bytes(packed)

    record = {
        "schema": "sidereal.crew-addition.v1", "revision": REVISION,
        "status": "provisional, not owner-approved", "studyRevision": STUDY["revision"],
        "studyCommit": STUDY["sourceCommit"], "sourceBlendSha256": sha(blend.read_bytes()),
        "parts": {PART: {
            "slot": "back", "palette": PALETTE, "families": FAMILIES, "covers": [], "hair_mode": None,
            "files": {"all": {"file": file, "sha256": sha(glb.original), "bytes": len(glb.original),
                              "tris": triangles}}}},
        "packs": {file: {"source": sha(glb.original), "sha256": sha(packed), "bytes": len(packed)}},
    }
    output.write_text(json.dumps(record, indent=2) + "\n")
    print("EVA PACK", triangles, "triangles", len(packed), "bytes")


if __name__ == "__main__":
    main()
