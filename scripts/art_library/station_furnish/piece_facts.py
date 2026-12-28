"""What the game knows about furniture that somebody places in developer mode (#876): python3 piece_facts.py [--check]

pieces.json says it for the builder; this writes the part that the rules of the game need,
where the glass of each screen is, for the pictures and pages that the game puts on it, and
which file each piece is in: the game draws a room when the files of its pieces are there."""

import json
import sys
from math import degrees
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[2] / "packages/content/src/station-furnish-pieces.v1.json"
GLASS = OUT.with_name("station-screen-glass.v1.json")
FILES = HERE.parents[2] / "packages/render/src/station-furnish/piece-files.json"
# Stood by the plan itself, and pieces of tests.
LEFT_OUT = "machine.", "worn.", "outpost.", "armoury.crate", "kiosk.shell", "pad.drone", "deck.test", "leg.test", "stair.test", "picture."


def facts(p):
    out = dict(group=p["group"], bounds=[v for corner in p["bounds"] for v in corner], boxes=p["collision"])
    if p.get("use"):
        out["use"] = [[u["kind"], *u["at"][:2]] for u in p["use"]]
    goods = [[*s["at"], s["turnDeg"], *s["box"]] + ([s["hold"]] if s["hold"] != "flat" else []) for s in p.get("sockets", ()) if s["name"].startswith("goods.")]
    if goods and p["group"] != "security":
        out["goods"] = goods
    return out


def glass(p):
    """The glass of a screen: the socket that the drawing calls a screen or a map, and how far it is from the wall."""
    for s in p.get("sockets", ()):
        if s["name"] in ("screen", "map"):
            lean = round(degrees(s.get("tilt", 0)), 1)
            return dict(at=s["at"], widthM=s["size"][0], heightM=s["size"][1], leanDeg=lean, wallM=round(p["bounds"][1][1] - s["at"][1], 3))


pieces = json.loads((HERE / "pieces.json").read_text())["pieces"]
found = {p["id"]: facts(p) for p in pieces if not p["id"].startswith(LEFT_OUT)}
screens = {p["id"]: g for p in pieces if (g := glass(p))}
files = json.loads(FILES.read_text())  # Names files that this folder does not build, too.
for p in pieces:
    if p["id"] not in files.setdefault(p["group"], []):
        files[p["group"]].append(p["id"])
for out, now in ((OUT, found), (GLASS, screens), (FILES, files)):
    if "--check" not in sys.argv:
        out.write_text(json.dumps(now, separators=(",", ":")) + "\n")
    elif json.loads(out.read_text()) != now:
        raise SystemExit(f"{out.name} does not match pieces.json: run piece_facts.py")
print(len(found), "pieces,", len(screens), "with a screen")
