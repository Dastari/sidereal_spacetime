"""List the models that ship with the game, for the Models room of developer mode (#876).

Reads the catalogue of the art library and keeps what `prepare_app` publishes to the game:
review packages stay out. Pass --check to verify the list.
"""
import argparse
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from prepare_app import _collect_published_files

CATALOGUE = ROOT / "apps/dashboard/src/atlas/catalogue.json"
OUT = ROOT / "packages/content/src/game-models.json"
# The art library has its own words for some machines. These are their names in the game (factory.ts).
MACHINES = {
    "Advanced alloy forge ·": "Press ·",
    "Biotech vat ·": "Plant vat ·",
    "Chemical refinery ·": "Refinery ·",
    "Small fabricator ·": "Parts fabricator ·",
    "Medium fabricator ·": "Module fabricator ·",
    "Large fabricator ·": "Heavy fabricator ·",
}


def name_of(row):
    for old, new in MACHINES.items():
        if row["name"].startswith(old):
            return row["name"].replace(old, new, 1)
    return row["name"]


def game_models(rows, published):
    """Group, category, then one short row per model: id, name, file, triangles, and for one of
    several models in a file its set and its name there."""
    groups = {}
    for row in rows:
        path = (row["path"] or "").removeprefix("/assets/")
        if path not in published:
            continue
        line = [row["id"], name_of(row), path, row["triangles"]]
        if piece := row.get("piece"):
            line += [piece["set"], piece["id"]]
        groups.setdefault(row["group"], {}).setdefault(row["category"], []).append(line)
    return groups


def text_of(groups):
    text = json.dumps(groups, ensure_ascii=False, separators=(",", ":")) + "\n"
    # One model per line: two branches that add models do not meet in one line.
    return text.replace("],[", "],\n[").replace(":[[", ":[\n[")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    published = _collect_published_files(ROOT / "assets/runtime", app="client")
    groups = game_models(json.loads(CATALOGUE.read_text()), published)
    text = text_of(groups)
    if not args.check:
        OUT.write_text(text)
    elif OUT.read_text() != text:
        sys.exit(f"Stale {OUT.name}. Run python3 scripts/art_library/game_models.py")
    print(OUT.name, sum(len(c) for g in groups.values() for c in g.values()))
