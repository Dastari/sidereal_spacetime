"""Blender entry point. Pass -- FAMILY [--trim] [--out DIR] after the script."""

import argparse
import importlib
import json
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True

import bpy
import orbital_kit as kit


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("family")
    parser.add_argument(
        "--trim", action="store_true", help="Remove hidden faces of fixed surfaces"
    )
    parser.add_argument("--out", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    if not re.fullmatch("[a-z][a-z0-9_]*", args.family):
        parser.error("Expected the family name in orbital_FAMILY_levels.py")
    builder = importlib.import_module(f"orbital_{args.family}_levels")
    out = args.out or kit.ROOT / "output/technology" / args.family
    out.mkdir(parents=True, exist_ok=True)
    requested = set(getattr(builder, "PARTS", ()))
    specs = [
        spec
        for spec in kit.COMPONENTS
        if (spec["id"] in requested if requested else spec["kind"] in builder.KINDS)
    ]
    if not specs or requested - {s["id"] for s in specs}:
        parser.error("Check PARTS or KINDS against ship-components.v1.json")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rows = {}
    for spec in specs:
        kind, size = spec["id"].rsplit(".", 1)
        prefix = "drive" if spec["family"] == "propulsion" else "module"
        for tier in range(2, 6):
            part = builder.level(kit.Block, spec, tier)
            part.name = f"{prefix}.{kind}.t{tier}.{size}"
            obj, pin = kit.export(part, out)
            bpy.data.objects.remove(obj, do_unlink=True)
            if args.trim:
                from ship_parts_unseen import lighter

                file = out / (part.name + ".glb")
                data, pin["triangles"] = lighter(file.read_bytes())
                file.write_bytes(data)
            rows[part.name] = {k: pin[k] for k in ("exits",) if k in pin}
            if hasattr(builder, "far_level"):
                far = builder.far_level(kit.Block, spec, tier)
                if far is not None:
                    far.name = part.name
                    # Validate in the same socket without overwriting the original.
                    temp = out / "far"
                    temp.mkdir(exist_ok=True)
                    obj, _ = kit.export(far, temp)
                    bpy.data.objects.remove(obj, do_unlink=True)
                    (temp / (part.name + ".glb")).replace(
                        out / ("far." + part.name + ".glb")
                    )
                    rows[part.name]["far"] = True
            print(part.name, pin["triangles"], flush=True)
    # Ignore stale exports left by a previous run of a different set of sizes.
    (out / "models.json").write_text(json.dumps(rows, indent=2) + "\n")


if __name__ == "__main__":
    main()
