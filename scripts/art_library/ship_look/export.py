"""Outside parts of a ship in the look of its hull (#885), as model files of their own beside the pinned kit.

blender -b --factory-startup -noaudio -P scripts/art_library/ship_look/export.py [-- --check] [name ...]

They keep most solids of today's part (`today.py`) and stand in for the kit's model of the same part. Same box, same mounting plane, same exhaust points. --check writes nothing and fails on a difference."""

import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
sys.dont_write_bytecode = True

from ship_parts import ROOT, model  # noqa: E402

import engines  # noqa: E402
import roof  # noqa: E402
from shapes import KEPT  # noqa: E402
from today import pinned, solids  # noqa: E402

REVISION = "look-r001"
OUT = ROOT / "assets/runtime/ship-components" / REVISION
LIST = ROOT / "packages/render/src/prefab-ship/part-looks.json"
#: Half the width and height of the place on the hull that a small engine has.
SMALL_BOX = (0.625, 0, 0.5)
LAMPS = [("emit_a@high", None, 5), ("emit_b@low", [1, 0.3, 0.025], 1), ("emit_w@mid", [1, 0.86, 0.66], 4)]


def build(name, solids):
    """The new model of a part, or None when the one of today stays."""
    kind, size = name.rsplit(".", 1)
    if kind == "drive.thrust-block" and size != "sm":
        return engines.thrust_block(size, solids)
    if kind.removeprefix("drive.") in engines.SHORT:
        return engines.short(kind.removeprefix("drive."), solids)
    if kind == "module.radiator":
        return roof.radiator(size, solids)


def rows(part):
    """Faces for the exporter. New ones take the names and materials of the kit."""
    for slot, face, normals, places in zip(part.slots, part.faces, part.normals, part.uvs):
        yield (slot[len(KEPT) :] if slot.startswith(KEPT) else slot), [part.verts[k] for k in face], normals, places


def main():
    args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    check, pieces, bad = "--check" in args, [], []
    for pin, doc, raw in sorted(pinned(), key=lambda v: v[0]["id"]):
        name = pin["id"]
        small = name.endswith(".sm") and name[6:-3] in engines.SHORT
        if not small and not name.startswith(("drive.thrust-block.", "module.radiator.")):
            continue
        old = solids(doc, raw)
        part = build(name, old)
        for k in range(3):
            low, high = min(v[1][k] for v in old), max(v[2][k] for v in old)
            if small and k != 1:  # may use the whole box that the catalogue gives it
                low, high = min(low, -SMALL_BOX[k]), max(high, SMALL_BOX[k])
            assert low - 0.001 < min(v[k] for v in part.verts) and max(v[k] for v in part.verts) < high + 0.001, (name, k)
        given = {m["name"]: m for m in doc["materials"]}
        # Bare plates: `ship-component-paint.ts` gives them the same grey on every ship. With the finish of
        # the dark surfaces beside them they are drawn together with those.
        given["plate"] = dict(given["dark"], name="plate", extras=dict(given["dark"]["extras"], authored_source_name="plate", sourceSlotName="plate"))
        block, count = model(name, rows(part), LAMPS, {}, given)
        assert count <= pin["triangles"], (name, count, pin["triangles"])
        digest = hashlib.sha256(block).hexdigest()
        pieces.append(dict(part=name, sha256=digest, triangles=count, bytes=len(block), **(dict(exits=engines.exits(name[6:-3])) if small else {})))
        path = OUT / f"{name}.glb"
        if not path.exists() or path.read_bytes() != block:
            bad.append(name)
            if not check:
                OUT.mkdir(parents=True, exist_ok=True)
                path.write_bytes(block)
        print("LOOK", name, pin["triangles"], "->", count, len(block))
    text = json.dumps(dict(revision=REVISION, pieces=pieces), indent=2) + "\n"
    if check:
        print("DIFFERENT" if bad or LIST.read_text() != text else "SAME", bad)
        sys.exit(bool(bad) or LIST.read_text() != text)
    LIST.write_text(text)


main()
