"""Bake the inventory picture of every gun, in every mark and faction skin, from the model that is held.

python3 scripts/build_gun_icons.py [NAME ...]     needs numpy and Pillow; no Blender
python3 scripts/build_gun_icons.py --check        draws them all again and names those that no longer look like it

The drawing is that of all item pictures (scripts/build_item_icons.py). Each picture is pinned to its model and its
colours (packages/content/src/gun-icons.catalog.json), so a test fails when one changes and the picture does not.
Run scripts/build_inventory_icon_bounds.py afterwards.
"""
from concurrent.futures import ProcessPoolExecutor
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
from PIL import Image

from build_item_icons import ROOT, linear, picture

RUNTIME = ROOT / "assets/runtime"
CATALOG = ROOT / "packages/content/src/gun-icons.catalog.json"
# Metres: the squares of the two patterns in packages/render/src/equipment/gun-pattern.ts.
CHECK, WEAVE, EDGE, ROWS = 0.02, 0.0045, 0.008, 2


def shell(parts):
    return [(k, p[0], p[1]) for k, p in enumerate(parts) if p[3]["name"].startswith("slot:primary@")]


def squares(one, other):
    """Two colours in turn, on the places whose row (y) is one of the rows (z)."""
    def paint(at):
        x, y, rows = np.moveaxis(at, -1, 0)
        even = (np.floor(x) + np.floor(y)) % 2 < 1
        return (y >= 0) & (y < rows - 1e-6), np.where(even[:, None], one, other)
    return paint


def checks(parts):
    """Two rows of checks under the top edge of the largest flat side of the shell, on each flank."""
    paint = squares(np.array([0.896, 0.913, 0.93]), np.array([0.00518, 0.00857, 0.0212]))
    out = {k: (np.zeros(p.shape), paint) for k, p, _ in shell(parts)}
    faces = []
    for k, p, n in shell(parts):
        side, x = n[..., 0].mean(1), p[:, 0, 0]
        e, f = p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]
        area = np.abs(e[:, 1] * f[:, 2] - e[:, 2] * f[:, 1]) / 2
        flat = np.nonzero((np.abs(side) >= 0.95) & (side * x > 0) & (np.abs(x) >= 0.02))[0]
        faces += [(k, i, x[i], p[i, :, 1].max(), area[i]) for i in flat]
    for sign in (1, -1):
        flank = [f for f in faces if f[2] * sign > 0]
        planes = [[o for o in flank if o[0] == f[0] and abs(o[2] - f[2]) < 0.004] for f in flank]
        if not planes:
            continue
        best = max(planes, key=lambda plane: round(sum(f[4] for f in plane), 7))
        base = max(f[3] for f in best) - EDGE - ROWS * CHECK
        for k, i, *_ in best:
            p = parts[k][0][i]
            out[k][0][i] = np.stack([p[:, 2] / CHECK, (p[:, 1] - base) / CHECK, np.full(3, ROWS)], -1)
    return out


def weave(parts):
    """Two steps of one grey over the whole shell, fine enough to read as cloth."""
    out, paint = {}, squares(linear("#474b53"), linear("#2f3238"))
    for k, p, n in shell(parts):
        x, y = np.abs(n[..., 0]) > 0.6, np.abs(n[..., 1]) > 0.6
        u, v = np.where(x | y, p[..., 2], p[..., 0]), np.where(~x & y, p[..., 0], p[..., 1])
        marks = np.stack([u / WEAVE, v / WEAVE + 200, np.full(u.shape, 400.0)], -1)
        out[k] = (marks, paint)
    return out


# How much lighter metal is drawn. It covers large parts of the legendary guns, and the game shows those dark.
GLEAM, LEGEND_GLEAM = 0.5, -0.7
PATTERNS = {"security": checks, "covert": weave}


def wanted():
    """Every gun picture the game asks for, with the model, the colours and the bag squares behind it."""
    return json.loads(subprocess.check_output([ROOT / "node_modules/.bin/tsx", "scripts/gun-icon-list.ts"], cwd=ROOT))


def drawn(spec):
    """The glass of a scope is a part of the gun, so it is drawn too."""
    gleam = LEGEND_GLEAM if "legendary-guns" in spec["model"] else GLEAM
    return picture(Path(spec["model"]).stem, RUNTIME / spec["model"], spec["palette"], spec["cells"], pattern=PATTERNS.get(spec["skin"]), gleam=gleam, clear_parts=True)


def bake(job):
    file, spec, check = job
    image = drawn(spec)
    out = RUNTIME / file
    if out.suffix == ".webp":  # A list of looks shows them edge to edge.
        image = image.crop(image.getchannel("A").point(lambda a: 255 if a > 24 else 0).getbbox())
    if check:
        old = Image.open(io.BytesIO(out.read_bytes())).convert("RGBA")
        if old.size != image.size:
            return file, {"off": f"{old.size} is not {image.size}"}
        a, b = (np.asarray(i, float) for i in (old, image))
        solid = (a[..., 3] > 200) | (b[..., 3] > 200)
        return file, {"off": round(float(np.abs(a - b)[solid].mean()), 2)}
    out.parent.mkdir(parents=True, exist_ok=True)
    image.save(out, **({"quality": 88, "method": 6} if out.suffix == ".webp" else {"optimize": True}))
    return file, record(file, spec)


def record(file, spec):
    pin = lambda data: hashlib.sha256(data).hexdigest()  # noqa: E731
    return {"sha256": pin((RUNTIME / file).read_bytes()), "model": pin((RUNTIME / spec["model"]).read_bytes()), "colours": spec["colours"]}


def main():
    named, check = [a for a in sys.argv[1:] if a != "--check"], "--check" in sys.argv
    jobs = wanted()
    todo = {f: s for f, s in jobs.items() if not named or any(n in f for n in named)}
    with ProcessPoolExecutor(4) as pool:
        done = dict(pool.map(bake, [(f, s, check) for f, s in todo.items()], chunksize=4))
    if check:
        wrong = {f: r["off"] for f, r in done.items() if isinstance(r["off"], str) or r["off"] > 4}
        print(json.dumps({"checked": len(done), "off": wrong}, indent=1))
        raise SystemExit(bool(wrong))
    old = json.loads(CATALOG.read_text())["icons"] if CATALOG.exists() else {}
    icons = {f: done.get(f) or old[f] for f in jobs}
    CATALOG.write_text(json.dumps({"icons": dict(sorted(icons.items()))}, indent=2) + "\n")
    print(len(todo), "pictures;", len(icons), "in the catalogue")


if __name__ == "__main__":
    main()
