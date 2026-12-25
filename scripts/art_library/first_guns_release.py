"""Put the first eight guns into the game: python3 scripts/art_library/first_guns_release.py OUT
OUT is the folder that first_guns.py wrote. Copies the models and writes the catalogue; then run
scripts/build_item_icons.py with the eight names."""
import json
from pathlib import Path
import shutil
import sys

REVISION = "first-guns-r001"
ROOT = Path(__file__).resolve().parents[2]
out = Path(sys.argv[1])
made = json.loads((out / "parts/0.json").read_text())["items"]
# How each is held, worn and animated does not change: only the model does.
old = json.loads((ROOT / "packages/content/src/crew-study.catalog.json").read_text())["items"]
items = {}
# Smaller in the hand than the military ones: they pass the head and the swinging arms in every set.
SIZE = {"item.pistol": 1.0, "item.compact_carbine": 0.64, "item.heavy_gun": 0.68}
for key, gun in made.items():
    files = {}
    for lod, file in gun["files"].items():
        there = ROOT / "assets/runtime/crew" / REVISION / file["file"]
        there.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(out / file["file"], there)
        files[lod] = {name: file[name] for name in ("file", "sha256", "bytes", "tris")}
    clips = {name: keys for name, keys in gun["lights"]["clips"].items() if name in ("fire", "reload", "idle")}
    items[key] = {
        **{name: old[key][name] for name in ("class", "two_handed", "holster")},
        "handScale": SIZE.get(key, 0.68),
        "handReload": True,
        "files": files,
        "palette": gun["palette"],
        "families": gun["families"],
        "lights": {"heat": gun["lights"]["heat"], "clips": clips},
    }
catalogue = ROOT / "packages/content/src/first-guns.catalog.json"
catalogue.write_text(json.dumps({"revision": REVISION, "items": items}, indent=2) + "\n")
print(len(items), "guns ->", REVISION)
