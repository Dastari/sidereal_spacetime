"""Pack one group of pieces for GitHub's checks, which do not fetch LFS files: the showroom stands, or the group named.
Run after build.py:

  python3 scripts/art_library/station_furnish/pack_showroom.py [power]
"""
import hashlib
import json
import lzma
import sys
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
GROUP = sys.argv[1] if len(sys.argv) > 1 else "showroom"
MODEL = ROOT / f"assets/runtime/station/furnish-r005/{GROUP}.glb"
ARCHIVE = f"assets/ci/station-{GROUP}-r001-lfs.tar.xz"
LIST = ROOT / "assets/ci/lfs-objects-r001.json"

sha = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()

if MODEL.read_bytes()[:4] != b"glTF":
    raise SystemExit(f"{MODEL} is not a model: fetch it with git lfs, or run build.py")
with lzma.open(ROOT / ARCHIVE, "wb", preset=9) as packed, tarfile.open(fileobj=packed, mode="w|") as bundle:
    member = tarfile.TarInfo("objects/" + sha(MODEL))
    member.size, member.mode = MODEL.stat().st_size, 0o644
    with MODEL.open("rb") as stream:
        bundle.addfile(member, stream)
pin = json.loads(LIST.read_text())
entry = {"path": ARCHIVE, "bytes": (ROOT / ARCHIVE).stat().st_size, "sha256": sha(ROOT / ARCHIVE),
         "objects": [{"sha256": sha(MODEL), "bytes": MODEL.stat().st_size}]}
pin["supplements"] = [s for s in pin["supplements"] if s["path"] != ARCHIVE] + [entry]
LIST.write_text(json.dumps(pin, indent=2) + "\n")
print(MODEL.stat().st_size, "bytes in,", entry["bytes"], "bytes packed")
