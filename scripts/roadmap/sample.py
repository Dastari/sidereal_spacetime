"""Export a selected public screenshot without copying original metadata or filenames."""

import argparse
import hashlib
import json
import subprocess
from pathlib import Path

from .github import CACHE, ROOT, save
from .publish import SITE


def sample(number, source):
    cache = json.loads(CACHE.read_text())
    if not any(str(number) in cache[group] for group in ("issues", "pullRequests")):
        raise ValueError("Not a project issue or pull request")
    if not source.is_file() or source.suffix.lower() not in {
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
    }:
        raise ValueError("Choose a local PNG, JPEG or WebP screenshot")
    stamp = hashlib.sha256(source.read_bytes()).hexdigest()[:16]
    folder = SITE / "samples"
    folder.mkdir(exist_ok=True, parents=True)
    for size, width in [("thumb", 640), ("full", 1600)]:
        output = folder / f"{number}-{stamp}-{size}.webp"
        if output.is_file() and output.stat().st_size:
            continue
        tmp = output.with_suffix(".tmp.webp")
        subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-loglevel",
                "error",
                "-y",
                "-threads",
                "1",
                "-i",
                str(source.resolve()),
                "-map_metadata",
                "-1",
                "-frames:v",
                "1",
                "-vf",
                f"scale='min(iw,{width})':-2",
                "-threads",
                "1",
                "-quality",
                "86",
                str(tmp),
            ],
            check=True,
        )
        tmp.replace(output)
    index = ROOT / "samples.json"
    entries = json.loads(index.read_text()) if index.exists() else {}
    entries[str(number)] = stamp
    save(index, entries)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("number", type=int, help="GitHub issue or pull request number")
    parser.add_argument("image", type=Path)
    args = parser.parse_args()
    sample(args.number, args.image)
