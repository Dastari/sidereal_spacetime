"""Write the machines that ships and stations share, one GLB for each component, and the list the game reads.

blender -b --factory-startup -noaudio -P scripts/art_library/machine_kit/export.py -- OUT LIST.json [--check]
OUT is assets/runtime/machine-kit/<revision>; LIST.json is packages/render/src/machine-kit/machine-kit.json, run prettier
on it afterwards. A file holds the near and the far version, in the format of the station kit. The same source gives the
same bytes; --check compares and writes nothing. The export fails when a machine shows the inside of a face."""

import hashlib
import json
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "station_furnish"), str(HERE.parent)]
sys.dont_write_bytecode = True

import components  # noqa: E402
import pack  # noqa: E402
from forms import FITTINGS  # noqa: E402
from mathutils.geometry import tessellate_polygon  # noqa: E402
from paints import PINNED  # noqa: E402
from sides import openings  # noqa: E402

OPEN = 0.004  # share of a view in which the inside of a face may show


def tessellate(loops):
    return [tuple(t) for t in tessellate_polygon(loops)]


def main():
    args = sys.argv[sys.argv.index("--") + 1 :]
    out, listing = (Path(a) for a in args if not a.startswith("--"))
    check, rows, wrong = "--check" in args, {}, []
    with tempfile.TemporaryDirectory() as scratch:
        target = Path(scratch) if check else out
        target.mkdir(parents=True, exist_ok=True)
        for name, make in FITTINGS.items():
            versions = [make(lod) for lod in (0, 1)]
            for lod, p in enumerate(versions):
                wrong += [f"{name} lod{lod} is open: {v:.3f} from {k}" for k, v in openings(p, slits=False)[0].items() if v > OPEN]
            facts = {k: v for k, v in versions[0].report().items() if k in ("size", "cells", "collision")}
            file = target / f"{name}.glb"
            counts = pack.write(file, [(name, lod, p, facts) for lod, p in enumerate(versions)], PINNED, tessellate, "machines")[name]
            raw = file.read_bytes()
            rows[name] = dict(
                file=dict(file=file.name, bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest()),
                triangles=[counts[f"lod{lod}"]["triangles"] for lod in (0, 1)],
                size=facts["size"],
                ports=[dict(kind=kind, at=[x, y]) for kind, x, y in components.TAPS.get(name, components.TAPS[name.rsplit(".", 1)[0]])],
            )
            print("MACHINE", name, rows[name]["triangles"], len(raw))
            if check and (not (out / file.name).is_file() or (out / file.name).read_bytes() != raw):
                wrong.append(f"{name}: the file is not what the source gives")
    data = dict(schema="sidereal.machine-kit/1", revision=out.name, pieces=rows)
    if check and json.loads(listing.read_text()) != data:
        wrong.append("the list is not what the source gives")
    if wrong:
        raise SystemExit("WRONG\n" + "\n".join(wrong))
    if check:
        print("CHECK ok")
    else:
        listing.write_text(json.dumps(data, indent=2) + "\n")


main()
