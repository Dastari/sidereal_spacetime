"""Outside parts of a ship in the look of its hull (#885), as model files of their own beside the pinned kit.

blender -b --factory-startup -noaudio -P scripts/art_library/ship_look/export.py [-- --check] [name ...]

They keep most solids of today's part (`today.py`) and stand in for the kit's model of the same part, on the same mounting
plane. The small main engines are shorter; their hoods (`hoods.py`) are made here too. --check writes nothing and fails on a difference."""

import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
sys.dont_write_bytecode = True

from ship_parts import ROOT, model  # noqa: E402

import bays  # noqa: E402
import engines  # noqa: E402
import hoods  # noqa: E402
import roof  # noqa: E402
from shapes import KEPT  # noqa: E402
from today import pinned, solids  # noqa: E402

REVISION = "look-r001"
OUT = ROOT / "assets/runtime/ship-components" / REVISION
LIST = ROOT / "packages/render/src/prefab-ship/part-looks.json"
HOODS = ROOT / "assets/runtime/ship-components/covers-r001"
HOOD_LIST = ROOT / "packages/render/src/prefab-ship/part-covers.json"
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
    if kind == "module.drone-bay":
        return bays.bay(size, solids)


def rows(part):
    """Faces for the exporter. New ones take the names and materials of the kit."""
    for slot, face, normals, places in zip(part.slots, part.faces, part.normals, part.uvs):
        yield (slot[len(KEPT) :] if slot.startswith(KEPT) else slot), [part.verts[k] for k in face], normals, places


def write(path, block, check, bad):
    if not path.exists() or path.read_bytes() != block:
        bad.append(path.stem)
        if not check:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(block)


def small_hoods(check, bad):
    """The hoods over the small engines, and the list of all hoods with their new rows."""
    listed = json.loads(HOOD_LIST.read_text())
    for kind in engines.SHORT:
        block, count = hoods.small(kind, (HOODS / f"{kind}.md.glb").read_bytes())
        write(HOODS / f"{kind}.sm.glb", block, check, bad)
        row = next(v for v in listed["pieces"] if v["part"] == f"{kind}.sm")
        row.update(sha256=hashlib.sha256(block).hexdigest(), triangles=count, bytes=len(block))
        print("HOOD", kind, count)
    return json.dumps(listed, indent=2) + "\n"


def main():
    args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    check, pieces, bad = "--check" in args, [], []
    for pin, doc, raw in sorted(pinned(), key=lambda v: v[0]["id"]):
        name = pin["id"]
        small = name.endswith(".sm") and name[6:-3] in engines.SHORT
        if not small and not name.startswith(("drive.thrust-block.", "module.radiator.", "module.drone-bay.")):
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
        # A leaf of a door wears what the case wears.
        given |= {t: dict(given[t.split("~")[0]], name=t) for t in part.slots if "~" in t and t not in given and t.split("~")[0] in given}
        given["plate"] = dict(given["dark"], name="plate", extras=dict(given["dark"]["extras"], authored_source_name="plate", sourceSlotName="plate"))
        block, count = model(name, rows(part), LAMPS, {}, given)
        assert count <= pin["triangles"], (name, count, pin["triangles"])
        digest = hashlib.sha256(block).hexdigest()
        pieces.append(dict(part=name, sha256=digest, triangles=count, bytes=len(block), **(dict(exits=json.dumps(engines.exits(name[6:-3]))) if small else {})))
        write(OUT / f"{name}.glb", block, check, bad)
        print("LOOK", name, pin["triangles"], "->", count, len(block))
    # Numbers of one exit stay on one line, as the formatter of the repository wants them.
    text = re.sub(r'"exits": "(.*?)"', r'"exits": \1', json.dumps(dict(revision=REVISION, pieces=pieces), indent=2)) + "\n"
    lists = {LIST: text, HOOD_LIST: small_hoods(check, bad)}
    if check:
        bad += [path.name for path, text in lists.items() if path.read_text() != text]
        print("DIFFERENT" if bad else "SAME", bad)
        sys.exit(bool(bad))
    for path, text in lists.items():
        path.write_text(text)


main()
