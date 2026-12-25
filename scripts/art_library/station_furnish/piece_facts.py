"""What the game knows about furniture that somebody places in developer mode (#876): python3 piece_facts.py [--check]

pieces.json says it for the builder; this writes the part that the rules of the game need."""

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[2] / "packages/content/src/station-furnish-pieces.v1.json"
# Stood by the plan itself, and pieces of tests.
LEFT_OUT = "machine.", "armoury.crate", "kiosk.shell", "pad.drone", "deck.test", "leg.test", "stair.test"


def facts(p):
    out = dict(group=p["group"], bounds=[v for corner in p["bounds"] for v in corner], boxes=p["collision"])
    if p.get("use"):
        out["use"] = [[u["kind"], *u["at"][:2]] for u in p["use"]]
    goods = [[*s["at"], s["turnDeg"], *s["box"]] + ([s["hold"]] if s["hold"] != "flat" else []) for s in p.get("sockets", ()) if s["name"].startswith("goods.")]
    if goods and p["group"] != "security":
        out["goods"] = goods
    return out


pieces = json.loads((HERE / "pieces.json").read_text())["pieces"]
found = {p["id"]: facts(p) for p in pieces if not p["id"].startswith(LEFT_OUT)}
if "--check" in sys.argv:
    if json.loads(OUT.read_text()) != found:
        raise SystemExit(f"{OUT.name} does not match pieces.json: run piece_facts.py")
else:
    OUT.write_text(json.dumps(found, separators=(",", ":")) + "\n")
print(len(found), "pieces")
