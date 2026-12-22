"""Regenerate canvas crops with .tools/art/bin/python scripts/build_inventory_icon_bounds.py."""

import json
from pathlib import Path
import subprocess
from urllib.parse import unquote, urlsplit

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "packages/canvas-ui/src/inventory-icon-bounds.json"


def main():
    # Resolve the same URL including revision used by drawInventoryIcon. The
    # legacy equipment manifest refers to different PNGs with the same item IDs.
    urls = json.loads(subprocess.check_output([
        ROOT / "node_modules/.bin/tsx", "-e",
        """import {INVENTORY_DEFINITIONS} from './packages/content/src/inventory';
        import {itemModelIcon} from './packages/content/src/item-models';
        import {supplyIconIds} from './packages/canvas-ui/src/supply-icons';
        // Supply cases are painted by code and have no file.
        console.log(JSON.stringify(INVENTORY_DEFINITIONS.filter(d => !supplyIconIds.includes(d.id)).map(d =>
          itemModelIcon(d) ?? d.iconUrl ?? '/assets/equipment/icons/' + encodeURIComponent(d.assetId) + '.png')))""",
    ], cwd=ROOT))
    crops = {}
    for url in sorted(set(urls)):
        path = unquote(urlsplit(url).path)
        asset = ROOT / "assets/runtime" / Path(path).relative_to("/assets")
        with Image.open(asset) as image:
            alpha = image.convert("RGBA").getchannel("A")
            bounds = alpha.point(lambda a: 255 if a > 24 else 0).getbbox()
            if not bounds:
                raise ValueError(f"Empty inventory icon {url}")
            crops[url] = bounds
    formatted = subprocess.check_output(
        [ROOT / "node_modules/.bin/prettier", "--stdin-filepath", OUTPUT],
        input=json.dumps(crops), text=True, cwd=ROOT,
    )
    OUTPUT.write_text(formatted)
    print(f"{len(crops)} indexed icons in {OUTPUT}")


if __name__ == "__main__":
    main()
