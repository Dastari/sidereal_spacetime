"""Pin one factory technology export for CI, including the reduced meshes and icons.

Run after technology.py and technology_icons.py with the facility ids to include.
python3 scripts/art_library/industry/technology_pack.py smelter fabricator_md
"""

import hashlib
import json
import lzma
import sys
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
MODELS = ROOT / "assets/runtime/factory/technology/r001"
MANIFEST = ROOT / "assets/ci/lfs-objects-r001.json"


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def pin(facilities):
    archive = (
        "assets/ci/factory-"
        + "-".join(facilities).replace("_", "-")
        + "-r001-lfs.tar.xz"
    )
    target = ROOT / archive
    files = {}
    for facility in facilities:
        if not facility.isidentifier():
            raise ValueError(facility)
        total = 0
        for level in range(2, 6):
            for size in ["sm", "md", "lg", "xl"]:
                for suffix in [".glb", "-far.glb", ".png"]:
                    file = MODELS / facility / f"{facility}.t{level}.{size}{suffix}"
                    if file.read_bytes()[:4] not in (b"glTF", b"\x89PNG"):
                        raise ValueError(f"Missing asset data in {file}")
                    files[sha(file)] = file
                    total += file.stat().st_size
        print(facility, total, "bytes")
    with (
        lzma.open(target, "wb", preset=4) as stream,
        tarfile.open(fileobj=stream, mode="w|") as bundle,
    ):
        for digest, file in sorted(files.items()):
            item = tarfile.TarInfo("objects/" + digest)
            item.size = file.stat().st_size
            with file.open("rb") as data:
                bundle.addfile(item, data)
    doc = json.loads(MANIFEST.read_text())
    entries = doc["supplements"]
    current = next((s for s in entries if s["path"] == archive), None)
    if current is None:
        current = {"path": archive}
        entries.append(current)
    current.update(
        bytes=target.stat().st_size,
        sha256=sha(target),
        objects=[
            {"sha256": digest, "bytes": file.stat().st_size}
            for digest, file in sorted(files.items())
        ],
    )
    MANIFEST.write_text(json.dumps(doc, indent=2) + "\n")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("Pass the facility ids for one supplement")
    pin(sys.argv[1:])
