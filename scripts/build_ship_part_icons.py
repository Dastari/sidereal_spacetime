"""Bake the inventory picture of every ship part from the model that a ship shows when the part is installed.

python3 scripts/build_ship_part_icons.py [PART ...]     needs numpy and Pillow; no Blender
python3 scripts/build_ship_part_icons.py --furniture    the pictures of ship furniture, for the ship builder

Each picture is pinned to the checksum of its model (packages/content/src/ship-part-icons.catalog.json), so a test
fails when a model changes and its picture does not. Run scripts/build_inventory_icon_bounds.py afterwards.
"""
from concurrent.futures import ProcessPoolExecutor
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

from build_item_icons import picture

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "packages/content/src/ship-part-icons.catalog.json"
OUT = ROOT / "assets/runtime/ship-components/icons-r001"
KIT = ROOT / "assets/source/ship-kit/orbital-r001/orbital.kit.gz"
CABIN_KIT = ROOT / "assets/source/ship-kit/cabin-r001/cabin.kit.gz"
CABIN_OUT = ROOT / "assets/runtime/ship-objects/icons-r001"
CABIN_CATALOG = ROOT / "packages/content/src/cabin-icons.catalog.json"
# Three textures of the ship kit come before its models.
MAPS = 512 * 512 * 4 * 3
# The longest side of a picture in pixels; a big part covers many squares of a bag.
LONG_PX = 256
# A part that no shop sells is only a row in the ship builder's list.
ROW_PX = 176
TILT = 26
# Degrees round the upright: what does the work shows. Guns and dishes face the viewer, engines point out of the hull,
# and the pilot's place shows its seat and its screens.
VIEW = {"away": 143, "pilot": -82, "cabin": 143, "other": -37}
# A cover item shows the shape for one common part (packages/content/src/ship-covers.ts).
COVERS = {"engines": "ion-drive.md", "radiators": "radiator.md", "thrusters": "rcs.md", "dishes": "sensor-dish.sm"}
# On the roof and looking away from the usual view, and magazines, whose trays are open there. Better reactors have hatch and
# display there. Side guns look at it.
AWAY = re.compile(r"^(magazine|point-defense|autocannon|laser-cannon|railgun|missile-pod|flak-cannon|plasma-turret|mining-laser|sensor-dish|tractor-projector|front-light|spot-light|outside-camera|reactor\.t[2-5])\.")


def part_cells():
    """Inventory footprint by part, or None for a builder-only entry."""
    return json.loads(subprocess.check_output([ROOT / "node_modules/.bin/tsx", "-e", """
        import {INVENTORY_DEFINITIONS} from './packages/content/src/inventory';
        import {shipPart} from './packages/content/src/ship-part-items';
        import {prefabComponentCatalogAt} from './packages/content/src/ship-prefab-catalog';
        import {SHIP_BUILD_CATALOG_REVISION} from './packages/content/src/ship-components-source';
        console.log(JSON.stringify(Object.fromEntries([
          ...prefabComponentCatalogAt(SHIP_BUILD_CATALOG_REVISION).list().map(part => [part.id, null]),
          ...INVENTORY_DEFINITIONS.flatMap(d => {
            const part = shipPart(d.id);
            return part ? [[part.id, [d.width, d.height]]] : [];
          })])));"""], cwd=ROOT))


def models():
    """Every part a ship can have: its bag squares, if it is for sale, and the model of the same name in the ship kit."""
    wanted = {part: cells for part, cells in part_cells().items() if not re.search(r"\.t[2-5]\.", part)}
    # Better technologies have a picture as soon as they have a model, also while nobody can buy them yet.
    for piece in json.loads((ROOT / "packages/render/src/prefab-ship/orbital-kit.json").read_text())["pieces"]:
        if re.match(r"reactor\.t[2-5]\.", piece["id"]):
            wanted.setdefault(piece["id"], wanted[re.sub(r"\.t[2-5]\.", ".", piece["id"])])
    data = gzip.decompress(KIT.read_bytes())
    pieces, at, found = json.loads((ROOT / "packages/render/src/prefab-ship/orbital-kit.json").read_text())["pieces"], MAPS, {}
    for piece in pieces:
        part = re.sub(r"^(drive|module)\.", "", piece["id"])
        if part in wanted:
            found[part] = {"cells": wanted[part], "model": piece["sha256"], "bytes": data[at:at + piece["bytes"]]}
        at += piece["bytes"]
    # Parts with a new shape of their own (packages/render/src/prefab-ship/part-looks.ts).
    looks = json.loads((ROOT / "packages/render/src/prefab-ship/part-looks.json").read_text())
    for piece in looks["pieces"]:
        part = re.sub(r"^(drive|module)\.", "", piece["part"])
        if part in found:
            model = (ROOT / f"assets/runtime/ship-components/{looks['revision']}/{piece['part']}.glb").read_bytes()
            found[part] |= {"model": piece["sha256"], "bytes": model}
    # A jump drive and its tanks have models of their own (packages/content/src/jump-parts.ts).
    tanks = {"quantum-tank.md": "quantum-tank.medium", "quantum-tank.lg": "quantum-tank.large"}
    for part in wanted:
        if name := tanks.get(part, part.replace("warp-drive.", "jump-drive.") if part.startswith("warp-drive.") else None):
            model = (ROOT / f"assets/runtime/jump-drive/r002/{name}.glb").read_bytes()
            found[part] = {"cells": wanted[part], "model": hashlib.sha256(model).hexdigest(), "bytes": model}
    # So do front lights and spot lights (packages/content/src/ship-lamps.ts).
    for part in wanted:
        if part.startswith(("front-light.", "spot-light.")):
            model = (ROOT / f"assets/runtime/ship-lamps/r001/{part}.whole.glb").read_bytes()
            found[part] = {"cells": wanted[part], "model": hashlib.sha256(model).hexdigest(), "bytes": model}
    # And outside cameras (packages/content/src/ship-cameras.ts).
    for part in wanted:
        if part.startswith("outside-camera."):
            model = (ROOT / f"assets/runtime/ship-cameras/r001/{part}.whole.glb").read_bytes()
            found[part] = {"cells": wanted[part], "model": hashlib.sha256(model).hexdigest(), "bytes": model}
    for kind, part in COVERS.items():
        model = (ROOT / f"assets/runtime/ship-components/covers-r001/{part}.glb").read_bytes()
        found["cover." + kind] = {"cells": [3, 2], "model": hashlib.sha256(model).hexdigest(), "bytes": model}
        wanted["cover." + kind] = [3, 2]
    if found.keys() != wanted.keys():
        raise SystemExit(f"No model for {sorted(wanted.keys() - found.keys())}")
    return found


def furniture():
    """Every piece of the cabin kit, in the shape of its own front."""
    kit = json.loads((ROOT / "packages/render/src/prefab-ship/cabin-kit.json").read_text())["pieces"]
    data, at, found = gzip.decompress(CABIN_KIT.read_bytes()), 0, {}
    for piece in kit:
        found[piece["id"].removeprefix("prop.")] = {"cells": [2, 2], "model": piece["sha256"], "bytes": data[at:at + piece["bytes"]], "out": CABIN_OUT}
        at += piece["bytes"]
    return found


def bake(job):
    part, spec = job
    out = spec.get("out", OUT)
    if hashlib.sha256(spec["bytes"]).hexdigest() != spec["model"]:
        raise SystemExit(f"{part}: not the pinned model")
    with tempfile.NamedTemporaryFile(suffix=".glb", dir=out) as model:
        model.write(spec["bytes"])
        model.flush()
        view = VIEW["cabin" if "out" in spec else "away" if spec.get("away", AWAY.match(part)) else "pilot" if part == "console.navigation.sm" else "other"]
        # `picture` counts from the left side of a hand item.
        cells, long = (spec["cells"], LONG_PX) if spec["cells"] else ([1, 1], ROW_PX)
        image = picture(part, Path(model.name), {}, cells, -108 - view, TILT, long // max(cells), clear_parts=part.startswith("warp-drive."))
    if not spec["cells"]:
        image = image.crop(image.getbbox())
    file = out / f"{part}.webp"
    image.save(file, quality=90, method=6)
    return part, {"sha256": hashlib.sha256(file.read_bytes()).hexdigest(), "model": spec["model"]}


def main():
    cabin = "--furniture" in sys.argv
    out, catalog = (CABIN_OUT, CABIN_CATALOG) if cabin else (OUT, CATALOG)
    out.mkdir(parents=True, exist_ok=True)
    jobs = furniture() if cabin else models()
    old = json.loads(catalog.read_text())["parts"] if catalog.exists() else {}
    kept = {k: v for k, v in old.items() if k in jobs}
    named = [a for a in sys.argv[1:] if a != "--furniture"]
    todo = [(k, v) for k, v in jobs.items() if not named or k in named]
    with ProcessPoolExecutor(3) as pool:
        kept |= dict(pool.map(bake, todo))
    catalog.write_text(json.dumps({"parts": dict(sorted(kept.items()))}, indent=2) + "\n")
    print(len(todo), "pictures;", len(kept), "in the catalogue")


if __name__ == "__main__":
    main()
