"""Plain Python checks of the declared pieces and the sample layout; no Blender needed."""

import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent / "station_kit"
sys.path.insert(0, str(HERE))

import corner  # noqa: E402
import themes  # noqa: E402

SLOTS = {"primary", "secondary", "accent", "trim", "metal", "dark", "emit_a", "emit_b", "glass"}
PIECES = {p["id"]: p for p in json.loads((HERE / "pieces.json").read_text())["pieces"]}
PRINT = ("floor.code", "floor.name", "route.")
STANDING = ("planter.box", "bin.", "bench", "kiosk.stall", "kiosk.map", "stool", "counter.bar", "frame.sign", "trolley", "robot", "crate")


def footprint(row):
    """World rectangle of a placement (quarter turns only)."""
    name, x, y, _, turn, _, scale, _, _ = row
    (x0, y0, _), (x1, y1, _) = PIECES[name]["bounds"]
    pts = [(a * scale, b * scale) for a in (x0, x1) for b in (y0, y1)]
    for _ in range(turn % 4):
        pts = [(-b, a) for a, b in pts]
    return x + min(p[0] for p in pts), y + min(p[1] for p in pts), x + max(p[0] for p in pts), y + max(p[1] for p in pts)


class Kit(unittest.TestCase):
    def test_common_watch_wears_the_approved_colours(self):
        watch = themes.faction("security")
        self.assertEqual(watch["primary"], themes.lin("#d5dae2"))
        self.assertEqual(watch["emit_b"], themes.AMBER)
        # Two colours of the band, one pale and one nearly black.
        band = themes.FIXED["checker"]
        self.assertGreater(min(band["primary"]), 0.85)
        self.assertLess(max(band["secondary"]), 0.03)

    def test_every_faction_has_all_paints(self):
        for name in themes.FACTIONS:
            self.assertEqual(set(themes.faction(name)), SLOTS | {"strength"}, name)
            self.assertGreater(themes.public(themes.faction(name), name)["primary"], themes.works(themes.faction(name), name)["primary"], name)

    def test_paint_keeps_the_colour_of_the_ships(self):
        def colour(c):
            return (max(c) - min(c)) / max(max(c), 1e-6)

        # Pale walls stay calm beside the stripe. Industrial is the other way round: yellow walls, a grey stripe.
        for name in ("federation", "riftjack", "aurelian", "crystalline"):
            paint = themes.faction(name)
            self.assertLess(colour(paint["primary"]), 0.45, name)
            self.assertGreater(colour(paint["accent"]), 0.8, name)
        self.assertGreater(colour(themes.faction("industrial")["primary"]), 0.6)
        # Frames are no plain graphite: navy, purple and teal can be told apart.
        for name, strongest in dict(federation=2, aurelian=2, crystalline=2).items():
            frame = themes.faction(name)["secondary"]
            self.assertEqual(max(range(3), key=lambda k: frame[k]), strongest, name)
            self.assertGreater(colour(frame), 0.4, name)

    def test_pieces_use_only_the_nine_slots(self):
        for p in PIECES.values():
            self.assertLessEqual(set(p["slots"]), SLOTS, p["id"])
            self.assertEqual(len(p["slots"]), len(set(p["slots"])), p["id"])
            self.assertGreater(p["triangles"], 0, p["id"])

    def test_layouts_use_declared_pieces(self):
        for scene in ("corner", "roof"):
            for row in corner.build(scene):
                if row[0] != "badge":
                    self.assertIn(row[0], PIECES)

    def test_walls_floors_and_doors_sit_on_the_grid(self):
        for row in corner.build():
            if row[0].startswith(("wall.bay", "wall.low", "floor.street", "floor.field", "door.", "portal.", "shop.window")):
                self.assertEqual((row[1] % 1, row[2] % 1), (0, 0), row[0])

    def test_full_walls_and_doors_share_one_height(self):
        for name in ("wall.bay.1", "wall.bay.2", "wall.bay.4", "door.slide.1", "door.slide.2", "column.rib.1"):
            self.assertAlmostEqual(PIECES[name]["bounds"][1][2], 4.0, delta=0.02, msg=name)

    def test_nothing_stands_on_floor_print(self):
        rows = corner.build()
        prints = [(r[0], footprint(r)) for r in rows if r[0].startswith(PRINT)]
        for r in rows:
            if r[3] > 0.1 or not r[0].startswith(STANDING):
                continue
            a = footprint(r)
            for name, b in prints:
                self.assertFalse(a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3], f"{r[0]} stands on {name}")


if __name__ == "__main__":
    unittest.main()
