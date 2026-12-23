"""Author the four medic pieces that carry Sidereal's own medical mark (#497), in the crew look v3 block kit.

The mark is a small diamond above a wide open V, lit mint, always on a dark plate. It replaces the crosses of the pinned crew
study on the medic suit, the sealed medic helmet and the medic pack. The nurse's cap becomes a field cap. Release r002 makes
the cap as wide as the head: it covers the hair down to the hairline, and the hair is cut to fit under it like under any cap.
These are game-owned revisions beside the pinned study, under file names of their own: the study snapshot stays byte-exact.

blender -b --factory-startup -noaudio -t 2 -P scripts/art_library/crew_medical_mark.py -- --release r002 --study <checkout> [--draft <folder>]

<checkout> is a copy of the crew study at the commit pinned in crew-study.catalog.json; it is only read. The suit gets the
same joint refit as every other uniform, and the helmet the same moving visor as before (crew_visors.py).
"""
import argparse
import gzip
import json
from pathlib import Path
import sys

import bpy

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import crew_visors as visors  # noqa: E402  (puts the study's src on the path)
from crew_flightline import CATALOG as STUDY, Garment  # noqa: E402
from refit_crew_joints import Glb, ROOT, edit_meshes, sha  # noqa: E402

from cr import armor, headwear, mats, outfits, rig, scene  # noqa: E402
from cr.armor import BK  # noqa: E402
from cr.helmets import Kit  # noqa: E402

P, S, A, D, E, EB = "suit_primary", "suit_secondary", "accent", "dark", "emit", "emit_b"
MINT, TEAL = "#2ff0a4", "#1c7f72"
GLOW = 1.4

# ---------------------------------------------------------------- the mark
# Outlines in units of its half width, (across, up). Keep a quarter of its width clear all round; never turn or stretch it.
_V = [(-1.0, 0.2), (0.0, -0.9), (0.0, -0.33), (-0.48, 0.2)]
MARK = (_V, [(-u, w) for u, w in _V], [(0.0, 0.08), (0.42, 0.5), (0.0, 0.92), (-0.42, 0.5)])


def mark(b, bone, cx, cz, y0, y1, size, slot):
    for outline in MARK:
        points = [(cx + size * u, cz + size * w) for u, w in outline]
        turn = sum(points[i][0] * points[(i + 1) % 4][1] - points[(i + 1) % 4][0] * points[i][1] for i in range(4))
        with b.ctx(bone=bone, shade=1.0):
            b.vprism(points if turn > 0 else points[::-1], y0, y1, slot, r=0.04, axis="y")


# ---------------------------------------------------------------- the pieces
def badge(k, bone, cx, cz, y, arm, _w, _d, _slot):
    """Takes the place of the study's cross on the medic suit: a little larger, on a dark plate."""
    size = arm * 1.15
    k.f(bone, cx - size * 1.5, cx + size * 1.5, cz - size * 1.42, cz + size * 1.42, y, 0.16, D, tone=0)
    mark(k.b, bone, cx, cz, y - 0.2, y + 0.4, size, E)


def uniform(fit):
    cross, outfits.cross = outfits.cross, badge
    try:
        return outfits.build("uniform.medic", fit)
    finally:
        outfits.cross = cross


def helmet(_fit):
    """The helmet of crew_visors.py with a dark brow plate and mint pod lights."""
    k = visors.VisorKit("headwear.medic_helmet")
    lv = k.shell(P)
    k.stripe(lv[2:], -3.2, 3.2, A, 0.35, front=False)
    k.moving_visor(43.0, 51.6, rim=P, style="slide")
    k.add(-2.4, 4.0, 53.6, 4.4, 10.0, 58.9, D)                                     # plate
    k.sym(9.6, -6.0, 50.4, 11.2, -1.4, 54.0, A)                                     # side flashes
    k.pod(10.0, 12.4, -3.8, 2.2, 43.0, 49.6, P, D, EB, inset=0.9)
    k.add(-4.2, -11.0, 43.6, 4.2, -8.0, 49.4, D)
    k.add(-2.6, -11.4, 45.8, 2.6, -8.0, 47.2, A)
    k.done()
    visors.check("headwear.medic_helmet", k.every, visors.slide())
    mark(k.b, "head", 1.0, 56.2, 9.8, 10.4, 1.8, EB)
    return [k.b]


def small_cap(_fit):
    """Release r001: a short field cap in the seat of the nurse's cap: dark band, teal folds, the mark in front, clear of the hair."""
    k = Kit("headwear.nurse_cap")
    x = 1.2
    k.add(x - 3.0, -0.6, 55.0, x + 3.0, 3.2, 59.2, D)                               # band
    k.add(x - 3.4, -0.8, 58.6, x + 3.4, 3.0, 61.8, P)                               # crown
    k.add(x - 2.7, -0.4, 61.0, x + 2.7, 2.6, 62.5, P)
    k.add(x - 3.8, -0.5, 58.6, x - 2.6, 2.8, 61.0, A)                               # folds
    k.add(x + 2.6, -0.5, 58.6, x + 3.8, 2.8, 61.0, A)
    k.add(x - 1.9, 2.0, 58.8, x + 1.9, 3.5, 62.5, D)
    k.done()
    mark(k.b, "head", x, 60.7, 3.3, 3.9, 1.2, EB)
    return [k.b]


def cap(_fit):
    """A soft field cap of the usual width: a turned-up teal band at the hairline, a low folded crown, the mark in front."""
    k = Kit("headwear.nurse_cap")
    k.slab(49.6, 53.6, 11.3, -11.1, 10.6, 2.2, A)                                   # band, turned up
    k.sym(9.6, -7.0, 53.0, 11.7, 3.4, 56.0, A)                                      # higher over the ears
    k.slab(53.0, 57.8, 10.7, -10.5, 10.0, 2.2, P)                                   # crown
    k.slab(57.4, 59.4, 9.3, -9.2, 8.2, 2.2, P)
    k.add(-1.3, -10.9, 53.0, 1.3, 8.4, 59.8, A)                                     # stripe front to back
    k.add(-3.8, 7.0, 50.2, 3.8, 11.5, 57.0, D)                                      # plate
    k.add(-1.8, -12.0, 50.2, 1.8, -10.0, 53.0, D)                                   # knot at the back
    k.done()
    mark(k.b, "head", 0.0, 53.6, 11.3, 12.0, 2.4, EB)
    return [k.b]


def pack(_fit):
    """The study's medic pack, its big cross replaced by the mark on a dark plate."""
    k = armor._pk("back.medic")
    y = armor._core(k, 6.0, 24.0, 36.8, 6.0, P, edge=D)
    k.bk("chest", -4.6, 4.6, 25.4, 35.6, y, 0.7, P)
    k.bk("chest", -3.5, 3.5, 27.4, 34.2, y, 0.9, D, tone=0)
    mark(k.b, "chest", 0.0, 30.8, y - 1.25, y - 0.7, 2.3, E)
    k.c("chest", -6.2, 6.2, y - 0.2, BK, 23.4, 25.2, D)
    k.c("chest", -4.8, 4.8, y + 0.6, BK - 0.4, 36.4, 37.8, D)
    k.m("chest", 6.0, 8.0, -10.0, -6.4, 25.2, 31.0, D)
    k.o("chest", -9.2, -7.2, 26.4, 29.4, 8.0, 0.4, A)
    k.m("chest", 6.0, 7.6, -9.8, -6.6, 31.8, 35.6, S)
    k.o("chest", -8.8, -7.6, 33.0, 34.4, 7.6, 0.35, EB)
    armor._wing(k, 29.0, 38.4, D, P, A, x=11.8, y=(-11.6, -8.2))
    return [k.b]


CAP = (("all",), headwear, {EB: MINT, D: "#2a2438", A: TEAL})
# release: catalogue, end of the file names, and by part its builder, fits, study module, colours beside the study's own
RELEASES = {
    "r001": ("crew-medical", "_mark", {
        "uniform.medic": (uniform, ("wide", "narrow"), outfits, {E: MINT}),
        "headwear.medic_helmet": (helmet, ("all",), headwear, {EB: MINT}),
        "headwear.nurse_cap": (small_cap, *CAP),
        "back.medic": (pack, ("all",), armor, {E: MINT}),
    }),
    "r002": ("crew-medical-cap", "_field", {"headwear.nurse_cap": (cap, *CAP)}),
}
# Hair is cut to fit under the cap.
CHANGES = {("r002", "headwear.nurse_cap"): {"hair_mode": "cap"}}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--release", choices=RELEASES, required=True)
    parser.add_argument("--study", type=Path, required=True)
    parser.add_argument("--draft", type=Path, help="Write everything under this folder instead of the repository")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    catalogue, ending, pieces = RELEASES[args.release]
    revision = f"medical-{args.release}"
    runtime = ROOT / "assets/runtime/crew" / revision
    blend = ROOT / "assets/source/crew-medical" / args.release / "medical.blend"
    output = ROOT / f"packages/content/src/{catalogue}.catalog.json"
    if args.draft:
        base = args.draft.resolve()
        runtime, blend, output = base / revision, base / "medical.blend", base / "catalog.json"
    elif runtime.exists():
        raise FileExistsError("Immutable revision exists; author a new revision instead")

    scene.reset()
    parts, packs, row = {}, {}, 0
    for name, (build, fits, module, colours) in pieces.items():
        study = STUDY["parts"][name]
        lit = E if E in colours else EB
        palette = {**study["palette"], **colours}
        strength = {**(module.CATALOG[name].get("emit_strength") or {}), lit: GLOW}
        files = {}
        for fit in fits:
            collection = scene.collection(f"{name}-{fit}")
            arm = rig.build_armature(collection, name="crew_rig")
            visor = visors.slide() if name == "headwear.medic_helmet" else None
            if visor:
                visors.add_joints(arm, visor)
            # The game reads a paint slot from its material's name: no "crew.dark.002".
            for old in bpy.data.materials:
                if old.name.startswith("crew.") and " " not in old.name:
                    old.name = f"{old.name} {row}"
            slots = mats.palette_materials({k: mats.srgb(v) for k, v in palette.items()}, study["families"],
                                           emit_strength=strength)
            blocks, = build(fit)
            ob = blocks.object(arm, slots, collection, name=f"GEO-{name}-{fit}")
            ob["crew_part"] = name
            bpy.ops.object.select_all(action="DESELECT")
            for o in (arm, ob):
                o.select_set(True)
            bpy.context.view_layer.objects.active = arm
            file = study["files"][fit]["file"].replace("@", f"{ending}@")
            source = runtime / file
            source.parent.mkdir(parents=True, exist_ok=True)
            # The study's own export settings (src/export_crew.py).
            bpy.ops.export_scene.gltf(
                filepath=str(source), export_format="GLB", use_selection=True, export_yup=True, export_apply=False,
                export_skins=True, export_extras=True, export_materials="EXPORT", export_texcoords=True,
                export_normals=True, export_vertex_color="ACTIVE", export_tangents=False, export_def_bones=False,
                export_rest_position_armature=True, export_animations=False, export_morph=False, export_lights=False,
                export_cameras=False, export_attributes=False)
            arm.name = f"rig {name} {fit}"
            arm.location.x = row
            row += 1
            if name.startswith("uniform."):
                # Sleeves and waist reach into the joints like those of the other uniforms.
                refit = Glb(str(source))
                edit_meshes(refit)
                refit.write()
            glb = Glb(source)
            named = {m["name"].removeprefix("crew.") for m in glb.doc["materials"]}
            assert named <= set(palette) | {"metal"}, (name, sorted(named - set(palette)))
            garment = Garment(glb, name)
            triangles = len(garment.triangles)
            garment.bake()
            packed = gzip.compress(garment.pack(), compresslevel=7, mtime=0)
            (runtime / (file.replace("@", "-") + ".pack")).write_bytes(packed)
            files[fit] = {"file": file, "sha256": sha(glb.original), "bytes": len(glb.original), "tris": triangles}
            packs[file] = {"source": sha(glb.original), "sha256": sha(packed), "bytes": len(packed)}
            print("MEDICAL", name, fit, triangles, "triangles", len(packed), "bytes", flush=True)
        parts[name] = {**study, "palette": palette, "ownGlow": True, "files": files, **CHANGES.get((args.release, name), {}),
                       **({"visor": visors.visor_manifest(visor)} if visor else {})}

    blend.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(blend), compress=True)
    output.write_text(json.dumps({
        "schema": "sidereal.crew-addition.v1", "revision": revision,
        "status": "released for the owner to test",
        "studyRevision": STUDY["revision"], "studyCommit": STUDY["sourceCommit"],
        "sourceBlendSha256": sha(blend.read_bytes()), "parts": parts, "packs": packs}, indent=2) + "\n")


if __name__ == "__main__":
    main()
