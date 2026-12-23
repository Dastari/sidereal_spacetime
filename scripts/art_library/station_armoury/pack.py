"""Pack the armoury's baked models for GitHub's checks. Run after bake.ts:

  npx tsx scripts/art_library/station_armoury/bake.ts && python3 scripts/art_library/station_armoury/pack.py
"""
import hashlib
import json
import lzma
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
MODEL = ROOT / "assets/runtime/station/armoury-r001/goods.glb"
ARCHIVE = "assets/ci/station-armoury-r001-lfs.tar.xz"
LIST = ROOT / "assets/ci/lfs-objects-r001.json"

sha = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()

if MODEL.read_bytes()[:4] != b"glTF":
    raise SystemExit(f"{MODEL} is not a model: fetch it with git lfs, or run bake.ts")
with lzma.open(ROOT / ARCHIVE, "wb", preset=9) as packed, tarfile.open(fileobj=packed, mode="w|") as bundle:
    member = tarfile.TarInfo("objects/" + sha(MODEL))
    member.size, member.mode = MODEL.stat().st_size, 0o644
    with MODEL.open("rb") as stream:
        bundle.addfile(member, stream)
pin = json.loads(LIST.read_text())
entry = next(s for s in pin["supplements"] if s["path"] == ARCHIVE)
entry.update(bytes=(ROOT / ARCHIVE).stat().st_size, sha256=sha(ROOT / ARCHIVE),
             objects=[{"sha256": sha(MODEL), "bytes": MODEL.stat().st_size}])
LIST.write_text(json.dumps(pin, indent=2) + "\n")
print(MODEL.stat().st_size, "bytes in,", entry["bytes"], "bytes packed")
