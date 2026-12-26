"""Bake one family of deck and exterior modules, its smaller models, and matching inventory icons."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE.parent))

import build_ship_part_icons as icons


def pack(family, source, reverse):
    catalog = ROOT / "packages/content/src/technology-art" / f"{family}.json"
    target = ROOT / "assets/source/ship-kit/technology" / f"{family}.kit.gz"
    with TemporaryDirectory() as tmp:
        folder = Path(tmp)
        subprocess.run(["node", HERE / "technology-lod.mjs", source, folder], cwd=ROOT, check=True)
        pieces = json.loads((folder / "pins.json").read_text())
        ids = {piece["id"] for piece in pieces}
        for file in catalog.parent.glob("*.json"):
            if file != catalog:
                duplicate = ids.intersection(p["id"] for p in json.loads(file.read_text())["pieces"])
                if duplicate:
                    raise ValueError(f"{file} already owns {duplicate}")
        cells = icons.part_cells()
        parts, data = {}, bytearray()
        for piece in pieces:
            name = piece["id"]
            model = (folder / (name + ".glb")).read_bytes()
            data.extend(model)
            if name.startswith("far."):
                continue
            part = name.split(".", 1)[1]
            plain = re.sub(r"\.t[2-5](?=\.[^.]+$)", "", part)
            _, parts[part] = icons.bake((part, {
                "cells": cells[plain], "bytes": model, "model": piece["sha256"],
                "away": reverse or bool(icons.AWAY.match(part)),
            }))
        packed = gzip.compress(data, compresslevel=6, mtime=0)
        manifest = dict(sha256=hashlib.sha256(packed).hexdigest(), bytes=len(packed), pieces=pieces, parts=parts)
        catalog.parent.mkdir(parents=True, exist_ok=True)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(packed)
        catalog.write_text(json.dumps(manifest, indent=2) + "\n")
        print(target.name, len(packed), "bytes,", len(parts), "models with icons and reduced copies")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("family")
    parser.add_argument("--source", type=Path, help="GLB directory, default output/technology/FAMILY")
    parser.add_argument("--away", action="store_true", help="Face +Y instead of -Y on icons")
    args = parser.parse_args()
    if not re.fullmatch("[a-z][a-z0-9_]*", args.family):
        parser.error("Family must be a Python module name")
    pack(args.family, (args.source or ROOT / "output/technology" / args.family).resolve(), args.away)
