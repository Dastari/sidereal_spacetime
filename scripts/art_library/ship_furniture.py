"""Ship models of the furniture that ships and stations share (#907), from the drawings of station_furnish.

blender -b --factory-startup -noaudio -P scripts/art_library/ship_furniture.py [-- --check]

Writes an archive of its own: assets/source/ship-kit/cabin-r001/cabin.kit.gz (the GLB files one after the other), its
pins packages/render/src/prefab-ship/cabin-kit.json, and packages/content/src/cabin-furniture.v1.json: the size, the
label and the places to sit and lie, for the plans and the server. --check writes nothing and fails on a difference.

Metres, Z up, the middle of the footprint on the deck. Station pieces look to -Y; what stands in a ship is used from
+Y, so every piece turns half round. A ship paints by material name: `cab_<slot>_<shade>` is a colour of the ship
(cabinPaint in packages/content/src/cabin-paint.ts), `fix_<hex>` is the same on every ship."""

import gzip
import hashlib
import json
import subprocess
import sys
from math import ceil, pi
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE / "station_furnish")]
sys.dont_write_bytecode = True

import cabin, cargo, control, counters, displays, goods, green, habitat, living, machines, seating, security, works  # noqa: E402,E401,F401
from forms import FITTINGS  # noqa: E402
from paints import PAINTS  # noqa: E402

from ship_parts import ROOT, model  # noqa: E402

KIT = ROOT / "assets/source/ship-kit/cabin-r001/cabin.kit.gz"
PINS = ROOT / "packages/render/src/prefab-ship/cabin-kit.json"
FACTS = ROOT / "packages/content/src/cabin-furniture.v1.json"


def laid(p):
    """What stands on the small table of a ship: a cloth, two places and a bowl of fruit."""
    z = 0.581
    with p.pin("cargo:blue"):
        p.box("primary", (-0.13, 0.13), (-0.425, 0.425), (z, z + 0.003), 0, skip="d")
    with p.pin("paper"):
        for x in (-0.115, 0.10):
            p.box("primary", (x, x + 0.015), (-0.4255, 0.4255), (z + 0.001, z + 0.004), 0, skip="d")
    cabin.setting(p, 0, -0.29, z + 0.004, 0, 0)
    cabin.setting(p, 0, 0.29, z + 0.004, pi, 1)
    cabin.pot_plant(p, -0.28, 0.10, z, 5, 1.0, "cargo:red")


# Design of a fixture: its label, the drawing it is made of and what a ship puts on it.
SHIP = {
    "cabin.shower": "Shower", "cabin.toilet": "Toilet", "cabin.basin": "Wash basin", "cabin.stove": "Galley stove",
    "cabin.sink": "Galley sink", "cabin.galley": "Small galley", "cabin.worktop": "Galley worktop", "cabin.counter": "Breakfast bar", "cabin.cold-store": "Cold store",
    "cabin.table": ("Table for two", "table.cafe", laid), "cabin.table.wall": "Small table", "cabin.mess.2": "Mess table for four",
    "cabin.mess.3": "Mess table for six", "cabin.low-table.1": "Low table", "cabin.low-table.2": "Large low table",
    "cabin.chair": ("Chair", "chair.cafe"), "cabin.chair.desk": ("Desk chair", "chair.desk"), "cabin.stool": ("Bar stool", "stool.bar"),
    "cabin.cushion": "Floor cushion", "cabin.bench.1": "Short bench", "cabin.bench.2": "Bench", "cabin.sofa.2": "Straight sofa",
    "cabin.desk": "Writing desk", "cabin.bed": "Captain's bed", "cabin.locker.suit": "Suit locker", "cabin.locker.gun": "Gun locker",
    "cabin.safe": "Safe", "cabin.finds": "Shelf of finds", "cabin.telescope": "Telescope", "cabin.table.map": "Map table",
    "cabin.command.front": "Command post", "cabin.command.side": "Command post, side",
    "cabin.table.operating": "Operating table", "cabin.scanner": "Wall scanner", "cabin.stretcher": "Stretcher",
    "cabin.cell.bed": ("Cell bunk", "bunk.cell"), "cabin.cell.toilet": ("Cell toilet with basin", "toilet.steel"),
    "cabin.desk.custody": ("Custody desk", "desk.staff.l"), "cabin.tree": "Tree in a planter", "cabin.crystal": "Singing crystal",
}  # fmt: skip
STORAGE = ("cabin.locker.suit", "cabin.locker.gun")

# Lamps: colour (None: the ship's own light) and strength at rest.
LAMPS = {
    "emit_a@low-cab": (None, 1.0), "emit_a@low-cab-mid": (None, 0.45), "emit_a@low-cab-dim": (None, 0.14),
    "emit_b@low-cab": ([1.0, 0.44, 0.07], 1.0), "emit_b@low-cab-mid": ([1.0, 0.44, 0.07], 0.35),
    "emit_c@low-cab-white": ([0.72, 0.87, 1.0], 1.0), "emit_c@low-cab-green": ([0.05, 1.0, 0.27], 1.0),
    "emit_c@low-cab-red": ([1.0, 0.04, 0.02], 1.0), "emit_c@low-cab-mark": ([0.0284, 0.8714, 0.3712], 1.0),
    "emit_c@low-cab-amber": ([1.0, 0.42, 0.07], 1.0), "emit_c@low-cab-pink": ([1.0, 0.21, 0.52], 0.4), "emit_c@low-cab-water": ([0.03, 0.42, 1.0], 0.35),
    **{f"trace.{i}": ([0.001, 0.2, 1.0], 1.0) for i in range(4)}, **{f"core.{i}": ([0.001, 0.2, 1.0], 1.0) for i in range(4)},
    "ion": ([0.28, 0.82, 1.0], 1.0),
}  # fmt: skip
PINNED_LAMPS = {("lamp", "emit_a"): "white", ("signal", "emit_a"): "green", ("signal", "emit_b"): "red", ("mark", "emit_a"): "mark",
                ("safety", "emit_a"): "amber", ("safety", "emit_b"): "amber", ("leaf", "emit_a"): "pink", ("lamp", "emit_b"): "white", ("screen", "emit_a"): "water"}  # fmt: skip
PAINT = {}


def surface(p, i):
    """The material of a face of a drawing on a ship."""
    slot, shade, pin = p.slots[i], p.shades[i], p.pins[i]
    if i in p.breath:
        return p.breath[i]
    if slot.startswith("emit"):
        if name := PINNED_LAMPS.get((pin, slot)):
            return "emit_c@low-cab-" + name
        step = "" if shade > 0.6 else "-mid" if shade > 0.2 or slot == "emit_b" else "-dim"
        return f"{slot}@low-cab{step}"
    if slot == "glass":
        return "glass_cab"
    if pin:
        # Three steps for each doubling of the light: enough for leaves, and few enough paints.
        shade = max(0.1, round(shade * 8) / 8)
        colour = [min(1.0, v * shade) for v in PAINTS[pin][slot][:3]]
        name = "fix_" + "".join(f"{round(v ** (1 / 2.2) * 255):02x}" for v in colour)
        PAINT[name] = [round(v, 5) for v in colour]
        return name
    return f"cab_{slot}_{max(1, round(shade * 10)) * 10}"


def turned(v):
    return (-v[0], -v[1], v[2])


def build(design):
    row = SHIP[design]
    label, source, dress = (row, design, None) if isinstance(row, str) else (*row, None)[:3]
    p = FITTINGS[source](0)
    if dress:
        dress(p)
    names = [surface(p, i) for i in range(len(p.faces))]
    lamps = [(n, *LAMPS[n]) for n in sorted(set(names)) if n in LAMPS]
    paint = dict(PAINT)
    for n in set(names):
        if n.startswith("cab_"):
            paint[n] = n.split("_")[1]
    rows = [(n, [turned(p.verts[k]) for k in f], [turned(q) for q in p.normals[i]]) for i, (n, f) in enumerate(zip(names, p.faces))]
    block, count = model("prop." + design, rows, lamps, paint)
    w, d, h = p.size
    facts = dict(id=design, name=label, texels=[ceil(v * 16 - 1e-6) for v in (w, d, h)])
    if design in STORAGE:
        facts["storage"] = True
    # Places in the frame of the ship: +X along the wall to the right of whoever uses the piece, +Y out of the wall.
    for kind in ("sit", "lie"):
        if places := [[round(-u["at"][0], 3) + 0.0, round(-u["at"][1], 3) + 0.0, (u["faceDeg"] + 180) % 360] for u in p.uses if u["kind"].replace("sleep", "lie") == kind]:
            facts[kind] = places
    if design == "cabin.cell.bed":  # the drawing has no mark; the place is the one of the stations
        facts["lie"] = [[0.0, 0.08, 0]]
    pin = dict(id="prop." + design, sha256=hashlib.sha256(block).hexdigest(), triangles=count, bytes=len(block),
               boundsMin=[-w / 2, -d / 2, 0], boundsMax=[w / 2, d / 2, h])
    over = [round(max(abs(turned(v)[a]) for v in p.verts) - s / 2, 3) for a, s in ((0, w), (1, d))]
    print("SHIP", design, count, len(block), len(set(names)), "materials", "stands out" if max(over) > 0.02 else "", over if max(over) > 0.02 else "")
    return block, pin, facts


def tidy(data):
    return subprocess.run(["node", str(ROOT / "node_modules/prettier/bin/prettier.cjs"), "--parser", "json"], input=json.dumps(data), capture_output=True, text=True, check=True).stdout


blocks, pins, facts = zip(*(build(d) for d in SHIP))
packed = gzip.compress(b"".join(blocks), compresslevel=9, mtime=0)
out = {
    KIT: packed,
    PINS: tidy(dict(bytes=len(packed), sha256=hashlib.sha256(packed).hexdigest(), pieces=pins)).encode(),
    FACTS: tidy(dict(schema="sidereal.cabin-furniture/1", unit="1/16 metre: width along the wall, depth, height", designs=facts)).encode(),
}
if "--check" in sys.argv:
    wrong = [p.name for p, data in out.items() if not p.exists() or p.read_bytes() != data]
    print("DIFFERENT" if wrong else "SAME", wrong)
    sys.exit(bool(wrong))
KIT.parent.mkdir(parents=True, exist_ok=True)
for path, data in out.items():
    path.write_bytes(data)
print("CABIN", len(pins), "pieces", sum(p["triangles"] for p in pins), "triangles", len(packed), "bytes")
