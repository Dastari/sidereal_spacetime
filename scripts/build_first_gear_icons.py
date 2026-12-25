"""Cut the pictures of what a new character wears out of the big sheet of all gear.

python3 scripts/build_first_gear_icons.py     needs Pillow

The sheet of all crew gear and its colour mask are 620 KB, and a new player wears three pieces of it. Run it after
scripts/art_library/crew-inventory-icons.mjs; scripts/crew-inventory-icons.test.ts fails when it is out of date.
"""

import hashlib
import io
import json
from pathlib import Path
import subprocess

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "assets/runtime"
ICONS = ROOT / "packages/canvas-ui/src"


def main():
    sheet = json.loads((ICONS / "crew-inventory-icons.json").read_text())
    worn = json.loads(subprocess.check_output([
        ROOT / "node_modules/.bin/tsx", "-e",
        """import {STARTER_EQUIPMENT} from './packages/content/src/definition-references';
        console.log(JSON.stringify(STARTER_EQUIPMENT.map((e) => e.definitionId)));""",
    ], cwd=ROOT))
    size, columns = sheet["size"], sheet["columns"]

    def cut(url):
        whole = Image.open(RUNTIME / url.removeprefix("/assets/")).convert("RGBA")
        row = Image.new("RGBA", (size * len(worn), size))
        for i, item in enumerate(worn):
            x, y = sheet["cells"][item] % columns * size, sheet["cells"][item] // columns * size
            row.paste(whole.crop((x, y, x + size, y + size)), (i * size, 0))
        out = io.BytesIO()
        row.save(out, "WEBP", lossless=True, quality=100, method=6, exact=True)
        data = out.getvalue()
        if Image.open(io.BytesIO(data)).convert("RGBA").tobytes() != row.tobytes():
            raise SystemExit("The small sheet is not exact")
        address = f"crew/inventory-icons-r001/{hashlib.sha256(data).hexdigest()[:16]}.pack"
        (RUNTIME / address).write_bytes(data)
        print(address, len(data))
        return "/assets/" + address

    small = {
        "url": cut(sheet["url"]),
        "maskUrl": cut(sheet["maskUrl"]),
        "size": size,
        "columns": len(worn),
        "channels": sheet["channels"],
        "cells": {item: i for i, item in enumerate(worn)},
        "source": sheet["url"] + " " + sheet["maskUrl"],
    }
    (ICONS / "first-gear-icons.json").write_text(json.dumps(small, indent=2) + "\n")


if __name__ == "__main__":
    main()
