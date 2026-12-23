"""Bake the first pictures of clothing, crew gear and repair parts again from the pictures of today.

python3 scripts/build_first_item_pictures.py [--check]     needs Pillow

Older saves and stored item definitions name these files, so their addresses stay. What they show is the worn model
of today (a cell of the sheet from scripts/art_library/crew-inventory-icons.mjs) or the baked picture of the item
(scripts/build_item_icons.py). packages/canvas-ui/src/first-item-pictures.json names the source of each, and
scripts/crew-inventory-icons.test.ts fails when a source changed. Run scripts/build_inventory_icon_bounds.py after it.
"""

import io
import json
from pathlib import Path
import subprocess
import sys

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "assets/runtime"
LIST = ROOT / "packages/canvas-ui/src/first-item-pictures.json"


def main():
    sources = json.loads(subprocess.check_output([
        ROOT / "node_modules/.bin/tsx", "-e",
        """import {firstItemPictures} from './scripts/first-item-pictures';
        console.log(JSON.stringify(firstItemPictures()));""",
    ], cwd=ROOT))
    open_files, wrong = {}, []
    for file, source in sources.items():
        url, _, cell = source.partition("#")
        path = RUNTIME / url.removeprefix("/assets/").split("?")[0]
        sheet = open_files.setdefault(path, None) or Image.open(io.BytesIO(path.read_bytes())).convert("RGBA")
        open_files[path] = sheet
        if cell:
            x, y, size = map(int, cell.split(","))
            sheet = sheet.crop((x, y, x + size, y + size))
        out = RUNTIME / file
        if "--check" in sys.argv:
            if Image.open(out).convert("RGBA").tobytes() != sheet.tobytes():
                wrong.append(file)
        else:
            sheet.save(out, optimize=True)
    if wrong:
        raise SystemExit("Not the picture of today: " + ", ".join(wrong))
    if "--check" not in sys.argv:
        LIST.write_text(json.dumps(sources, indent=2) + "\n")
    print(len(sources), "pictures", "are as listed" if "--check" in sys.argv else "written")


if __name__ == "__main__":
    main()
