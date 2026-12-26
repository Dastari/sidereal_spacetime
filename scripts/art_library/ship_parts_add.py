"""Adds parts to the pinned model archive of the ships without drawing the rest of it anew.

blender -b --factory-startup -noaudio -P scripts/art_library/ship_parts_add.py -- reactor.xxl:reactor.xl ...

Each argument is `new:after`: the piece and the one that it follows, as orbital_kit.py orders them. `reactor.xl` alone
draws a part that is there anew, in its place; run ship_parts_unseen.py for it afterwards. A gun
(`module.<gun>`) comes in empty here, gun_kit/ship_export.py then draws it."""

import gzip
import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True

import orbital_kit as kit  # noqa: E402
from ship_parts import KIT, MAPS, PINS, ROOT  # noqa: E402

pins, data = json.loads(PINS.read_text()), gzip.decompress(KIT.read_bytes())
blocks, at = {}, MAPS
for pin in pins["pieces"]:
    blocks[pin["id"]] = data[at : at + pin["bytes"]]
    at += pin["bytes"]
assert at == len(data)
for new, _, after in (a.partition(":") for a in sys.argv[sys.argv.index("--") + 1 :]):
    assert (new in blocks) == (not after), new
    if new.startswith("module."):
        pin, block = dict(id=new, sha256=hashlib.sha256(b"").hexdigest(), triangles=0, bytes=0), b""
    else:
        from orbital_reactor import reactor
        from orbital_reactor_levels import level

        assert new.startswith("reactor."), new
        with tempfile.TemporaryDirectory() as folder:
            # `reactor.t3.sm` is technology 3 of `reactor.sm`.
            *technology, size = new.split(".")[1:]
            part = level(kit.Block, size, int(technology[0][1:])) if technology else reactor(kit.Block, size)
            _, pin = kit.export(part, Path(folder))
            block = (Path(folder) / (new + ".glb")).read_bytes()
    blocks[new] = block
    if not after:
        pins["pieces"] = [pin if p["id"] == new else p for p in pins["pieces"]]
        print("REDRAWN", pin)
        continue
    where = next(i for i, p in enumerate(pins["pieces"]) if p["id"] == after)
    pins["pieces"].insert(where + 1, pin)
    print("ADDED", pin)
packed = gzip.compress(data[:MAPS] + b"".join(blocks[p["id"]] for p in pins["pieces"]), compresslevel=6, mtime=0)
KIT.write_bytes(packed)
pins.update(bytes=len(packed), sha256=hashlib.sha256(packed).hexdigest())
text = subprocess.run(["node", str(ROOT / "node_modules/prettier/bin/prettier.cjs"), "--parser", "json"], input=json.dumps(pins, indent=2), capture_output=True, text=True, check=True).stdout
PINS.write_text(text)
