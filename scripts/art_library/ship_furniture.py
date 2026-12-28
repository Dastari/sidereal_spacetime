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
from math import ceil, cos, pi, sin
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE / "station_furnish")]
sys.dont_write_bytecode = True

import cabin, cargo, control, counters, displays, goods, green, habitat, living, machines, seating, security, works  # noqa: E402,E401,F401
from forms import FITTINGS, fillet, fitting, octagon, screen  # noqa: E402

import ship_first_wayfarer, ship_sofas, ship_works  # noqa: E402,E401,F401
from ship_paint import LAMPS, PAINT, rows, surface, turned  # noqa: E402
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


def custody(p):
    """What the officer has on the custody desk: a screen, a log book, forms, a scanner for hands, a lamp and the keys."""
    z = 0.584
    with p.at(0.42, -0.56, z, pi):
        p.cbox("metal", (-0.11, 0.11), (-0.02, 0.10), (0, 0.016), 0.03, 0, 1, 0.8, "d")
        p.box("metal", (-0.025, 0.025), (0.03, 0.055), (0.012, 0.16), 0, shade=0.8)
        with p.at(0, 0.02, 0.24, 0, -0.12):
            p.prism("secondary", octagon(-0.25, -0.15, 0.25, 0.16, 0.03), 0.0, 0.035, "y", 0.010, 1, 1.7)
            with p.pin("screen"):
                screen(p, -0.23, -0.13, 0.46, 0.27, -0.002, "list")
        p.cbox("dark", (-0.17, 0.17), (-0.21, -0.10), (0, 0.015), 0.015, 0, 1, 1.6, "d")
        for k in range(3):
            p.plate("primary", -0.155, -0.200 + k * 0.032, 0.155, -0.178 + k * 0.032, 0.0155, 0, "top", 0.8)
    with p.at(-0.10, -0.68, z, -0.15), p.pin("cargo:amber"):  # the hands go on the lit glass
        p.cbox("primary", (-0.13, 0.13), (-0.10, 0.10), (0, 0.045), 0.03, 0.010, 1, 1.0, "d")
        with p.pin("screen"):
            p.plate("emit_a", -0.10, -0.07, 0.10, 0.07, 0.0455, 0.02, "top", 0.55)
    cabin.book(p, -0.62, 0.02, z, 0.20, 0.27, "cargo:red", 0.12, 0.034)
    with p.at(-0.60, 0.40, z, 0.05):  # trays of forms
        for k in range(2):
            p.box("metal", (-0.14, 0.14), (-0.18, 0.18), (k * 0.075, k * 0.075 + 0.010), 0, shade=0.9)
            for x in (-0.14, 0.13):
                p.box("metal", (x, x + 0.010), (-0.18, 0.18), (k * 0.075, k * 0.075 + 0.065), 0, shade=0.9)
            with p.pin("paper"):
                p.box("primary", (-0.115, 0.115), (-0.16, 0.16), (k * 0.075 + 0.010, k * 0.075 + 0.034), 0)
    cabin.mug(p, 0.10, -0.38, z, "cargo:blue", 0.7)
    p.cylinder("metal", (-0.60, 0.78), 0.055, (z, z + 0.016), 12, 0)
    p.tube("metal", fillet([(-0.60, 0.78, z), (-0.62, 0.80, z + 0.20), (-0.55, 0.72, z + 0.30)], 0.03, steps=1), 0.009, 5)
    with p.at(-0.54, 0.70, z + 0.28, 0, 0.35, 0.35):
        p.lathe("accent", [(0.062, -0.02), (0.062, -0.010), (0.028, 0.055), (0, 0.06)], (0, 0), 12, shade=1.3, sharp=0.6)
        p.lathe("emit_b", [(0, -0.018), (0.058, -0.018)], (0, 0), 12)
    with p.at(-0.42, -0.62, z, 0.6):  # a ring with the keys of the cells
        p.tube("metal", [(0.05 * cos(i * pi / 4), 0.05 * sin(i * pi / 4), 0.006) for i in range(8)], 0.006, 4, closed=True, shade=1.4)
        for turn, paint in ((-0.3, "cargo:red"), (0.1, "cargo:blue"), (0.5, "cargo:amber")):
            with p.at(0.05, 0, 0.004, turn):
                p.box("metal", (0, 0.09), (-0.006, 0.006), (0, 0.008), 0, shade=1.4)
                with p.pin(paint):
                    p.box("primary", (0.01, 0.045), (-0.014, 0.014), (0, 0.010), 0)


@fitting("cabin.finds.free", (1.5, 0.5, 1.25), "Shelf of finds with its six places free: what a player puts there is drawn there", "cabin")
def _(p):
    cabin.finds(p, bare=True)


# Design of a fixture: its label, the drawing it is made of and what a ship puts on it.
SHIP = {
    "cabin.shower": "Shower", "cabin.toilet": "Toilet", "cabin.basin": "Wash basin", "cabin.stove": "Galley stove",
    "cabin.sink": "Galley sink", "cabin.galley": "Small galley", "cabin.worktop": "Galley worktop", "cabin.workbench": "Workbench", "cabin.counter": "Breakfast bar", "cabin.cold-store": "Cold store",
    "cabin.table": ("Table for two", "table.cafe", laid), "cabin.table.wall": "Small table", "cabin.mess.2": "Mess table for four",
    "cabin.mess.3": "Mess table for six", "cabin.low-table.1": "Low table", "cabin.low-table.2": "Large low table",
    "cabin.chair": ("Chair", "chair.cafe"), "cabin.chair.desk": ("Desk chair", "chair.desk"), "cabin.stool": ("Bar stool", "stool.bar"),
    "cabin.cushion": "Floor cushion", "cabin.bench.1": "Short bench", "cabin.bench.2": "Bench", "cabin.sofa.2": "Straight sofa",
    "cabin.desk": "Writing desk", "cabin.bed": "Captain's bed", "cabin.locker.suit": "Suit locker", "cabin.locker.gun": "Gun locker",
    "cabin.safe": "Safe", "cabin.finds": ("Shelf of finds", "cabin.finds.free"), "cabin.telescope": "Telescope", "cabin.table.map": "Map table", "cabin.screen.wall": "Wall screen",
    "cabin.command.front": "Command post", "cabin.command.side": "Command post, side",
    "cabin.table.operating": "Operating table", "cabin.scanner": "Wall scanner", "cabin.camera": "Room camera", "cabin.stretcher": "Stretcher",
    "cabin.cell.bed": ("Cell bunk", "bunk.cell"), "cabin.cell.toilet": ("Cell toilet with basin", "toilet.steel"),
    "cabin.desk.custody": ("Custody desk", "desk.staff.l", custody), "cabin.tree": "Tree in a planter", "cabin.crystal": "Singing crystal",
    "cabin.bed.head": "Sickbed panel", "cabin.monitor": ("Bedside monitor", "monitor.medical"), "cabin.drill": "Pillar drill", "cabin.pump": "Pump in pieces",
    "cabin.lifter": ("Fork lifter", "lifter", ship_works.bright), "cabin.cabinet.power": "Power cabinet", "cabin.planter": "Planter",
}  # fmt: skip
STORAGE = (
    "cabin.locker.suit",
    "cabin.locker.gun",
    "cabin.cold-store",
    "cabin.safe",
    "cabin.finds",
    "cabin.workbench",
)
# Models of designs that have another name: the lounge sofa where a ship has 0.875 m for it, and the wall locker.
PLAIN = {"cabin.sofa.3": "Straight sofa for three", "cabin.locker.gear": "Gear locker", "props_lounge.shelf_unit": "Wall shelf"}


def build(design):
    row = SHIP.get(design) or PLAIN[design]
    label, source, dress = (row, design, None) if isinstance(row, str) else (*row, None)[:3]
    p = FITTINGS[source](0)
    if dress:
        dress(p)
    names, faces = [surface(p, i) for i in range(len(p.faces))], rows(p)
    if design in ship_first_wayfarer.BOX:
        faces = ship_first_wayfarer.few_paints(faces)
        names = [name for name, *_ in faces]
    lamps = [(n, *LAMPS[n]) for n in sorted(set(names)) if n in LAMPS]
    paint = dict(PAINT)
    for n in set(names):
        if n.startswith("cab_"):
            paint[n] = n.split("_")[1]
    block, count = model("prop." + design, faces, lamps, paint)
    w, d, h = p.size
    facts = dict(id=design, name=label, texels=[ceil(v * 16 - 1e-6) for v in (w, d, h)])
    if design in STORAGE:
        facts["storage"] = True
    # Places in the frame of the ship: +X along the wall to the right of whoever uses the piece, +Y out of the wall.
    for kind in ("sit", "lie"):
        if places := [[round(-u["at"][0], 3) + 0.0, round(-u["at"][1], 3) + 0.0, (u["faceDeg"] + 180) % 360] for u in p.uses if u["kind"].replace("sleep", "lie") == kind]:
            facts[kind] = places
    for s in p.sockets:  # the glass of a screen: its middle, out of the wall and over the floor, and its size
        if s["name"] == "screen" and design.startswith("cabin.screen"):
            facts["glass"] = dict(at=[round(-s["at"][0], 3) + 0.0, round(-s["at"][1], 3) + 0.0, s["at"][2]], widthM=s["size"][0], heightM=s["size"][1])
    if design == "cabin.cell.bed":  # the drawing has no mark; the place is the one of the stations
        facts["lie"] = [[0.0, 0.08, 0]]
    pin = dict(id="prop." + design, sha256=hashlib.sha256(block).hexdigest(), triangles=count, bytes=len(block),
               boundsMin=[-w / 2, -d / 2, 0], boundsMax=[w / 2, d / 2, h])
    if box := ship_first_wayfarer.BOX.get(design):
        pin.update(boundsMin=box[0], boundsMax=box[1])
        w, d = (2 * max(abs(box[0][a]), abs(box[1][a])) for a in (0, 1))
    over = [round(max(abs(turned(v)[a]) for v in p.verts) - s / 2, 3) for a, s in ((0, w), (1, d))]
    print("SHIP", design, count, len(block), len(set(names)), "materials", "stands out" if max(over) > 0.02 else "", over if max(over) > 0.02 else "")
    return block, pin, facts


def tidy(data):
    return subprocess.run(["node", str(ROOT / "node_modules/prettier/bin/prettier.cjs"), "--parser", "json"], input=json.dumps(data), capture_output=True, text=True, check=True).stdout


blocks, pins, facts = zip(*(build(d) for d in (*SHIP, *PLAIN)))
packed = gzip.compress(b"".join(blocks), compresslevel=9, mtime=0)
out = {
    KIT: packed,
    PINS: tidy(dict(bytes=len(packed), sha256=hashlib.sha256(packed).hexdigest(), pieces=pins)).encode(),
    FACTS: tidy(dict(schema="sidereal.cabin-furniture/1", unit="1/16 metre: width along the wall, depth, height", designs=facts[: len(SHIP)])).encode(),
}
if "--check" in sys.argv:
    wrong = [p.name for p, data in out.items() if not p.exists() or p.read_bytes() != data]
    print("DIFFERENT" if wrong else "SAME", wrong)
    sys.exit(bool(wrong))
KIT.parent.mkdir(parents=True, exist_ok=True)
for path, data in out.items():
    path.write_bytes(data)
print("CABIN", len(pins), "pieces", sum(p["triangles"] for p in pins), "triangles", len(packed), "bytes")
