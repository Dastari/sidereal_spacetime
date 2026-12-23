"""Write the kit's paint tables for the game: python3 paints.py [--check]

One row for each faction and paint column, in linear light, with the finish of the moulded plastic and the
strength of the lamps. Lamps have three states: normal, emergency (amber lamps turn red and dim, the light line
goes out) and off."""

import json
import re
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from themes import FACTIONS, FINISH, FIXED, LIFT, PLATE, ROOT, faction  # noqa: E402

OUT = ROOT / "packages/render/src/station-kit/paints.json"
SLOTS = ("primary", "secondary", "accent", "trim", "metal", "dark", "emit_a", "emit_b", "glass", "emit_a_mid", "emit_a_low", "emit_b_mid", "emit_b_low")
DIM = dict(emit_a_mid=("emit_a", 0.4), emit_a_low=("emit_a", 0.1), emit_b_mid=("emit_b", 0.4), emit_b_low=("emit_b", 0.15))
RED = (1.0, 0.035, 0.02)
STATES = {
    "normal": lambda slot, colour, k: (colour, k),
    # Only every amber lamp still burns, in red; screens keep a trace so that a way out can be read.
    "emergency": lambda slot, colour, k: (RED, k * 0.45) if slot.startswith("emit_b") else (colour, k * (0.08 if slot == "emit_a" else 0.5)),
    "off": lambda slot, colour, k: (colour, 0.0),
}


def tables(paints):
    out = {}
    for name, t in paints.items():
        surface, lamps = {}, {state: {} for state in STATES}
        for slot in SLOTS:
            base, k = DIM.get(slot, (slot, 1.0))
            rough, metal, _ = FINISH[base]
            lit = base.startswith("emit")
            surface[slot] = dict(color=[round(v, 4) for v in ((0.01, 0.01, 0.01) if lit else t[base])], roughness=rough, metallic=metal)
            if lit:
                for state, change in STATES.items():
                    colour, strength = change(slot, t[base], t["strength"][base] * k)
                    lamps[state][slot] = [round(v * strength, 4) for v in colour]
        out[name] = dict(surface=surface, lamps=lamps)
    return out


text = json.dumps(dict(schema="sidereal.station-paints/1", factions=tables({k: faction(k) for k in FACTIONS}), plate=PLATE, lift=LIFT, fixed=tables({k: FIXED[k] for k in ("checker", "fire", "interior", "medical", "safety", "tractor")})), indent=2)
# Lists on one line, as the formatter wants them.
text = re.sub(r"\[\s+([^\[\]]+?)\s+\]", lambda m: "[" + re.sub(r",\s+", ", ", m[1]) + "]", text) + "\n"
if "--check" in sys.argv:
    if OUT.read_text() != text:
        raise SystemExit("paints.json does not match themes.py: run paints.py")
else:
    OUT.write_text(text)
