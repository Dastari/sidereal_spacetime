"""Plain Python checks of the station furniture: declared pieces, GLB files and dressed rooms; no Blender needed."""

import json
import math
import struct
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent / "station_furnish"
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True
import paints  # noqa: E402

SLOTS = {"primary", "secondary", "accent", "trim", "metal", "dark", "emit_a", "emit_b", "glass"}
PIECES = json.loads((HERE / "pieces.json").read_text())["pieces"]
MODELS = ROOT / "assets/runtime/station/furnish-r005"


class Furnish(unittest.TestCase):
    def test_pieces_declare_size_paint_collision_and_a_light_far_version(self):
        self.assertEqual(len({p["id"] for p in PIECES}), len(PIECES))
        for p in PIECES:
            with self.subTest(p["id"]):
                self.assertLessEqual(set(p["slots"]), SLOTS)
                self.assertLessEqual(set(p["pinned"]), set(paints.PINNED))
                self.assertIn("collision", p)
                self.assertGreater(p["lod0"]["triangles"], 0)
                self.assertLessEqual(p["lod1"]["triangles"], p["lod0"]["triangles"])
                self.assertLessEqual(p["lod0"]["draws"], 2 + len(p.get("parts", ())))
                (x0, y0, z0), (x1, y1, z1) = p["bounds"]
                w, d, h = p["size"]
                self.assertLessEqual(max(x1 - x0 - w, y1 - y0 - d, z1 - h), 0.45)
                self.assertGreater(z0, -0.8)

    def test_sockets_have_names_of_their_own(self):
        for p in PIECES:
            names = [s["name"] for s in p.get("sockets", ())]
            self.assertEqual(len(names), len(set(names)), p["id"])

    def test_models_hold_both_versions_of_every_piece(self):
        nodes = set()
        for path in sorted(MODELS.glob("*.glb")):
            data = path.read_bytes()
            if data.startswith(b"version https://git-lfs"):
                self.skipTest("models are not fetched")
            size = struct.unpack("<I", data[12:16])[0]
            nodes |= {n["name"] for n in json.loads(data[20 : 20 + size])["nodes"]}
        for p in PIECES:
            for lod in (0, 1):
                self.assertTrue(any(n.startswith(f"{p['id']}.lod{lod}") for n in nodes), p["id"])

    def test_dressed_rooms_match_their_source_and_can_be_walked(self):
        run = subprocess.run([sys.executable, str(HERE / "dress.py"), "--check"], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stdout[-2000:] + run.stderr[-2000:])

    def test_tall_pieces_do_not_stand_face_to_face(self):
        """Showers, lockers and cases need a person's room in front; back to back they need none (#768)."""
        size = {p["id"]: p["size"] for p in PIECES}
        away = "plant", "rug", "person", "cover", "barrel", "crate", "divider", "cage", "fence", "slats", "riser", "walkway", "rack.p", "rack.end"
        rooms = json.loads((ROOT / "packages/content/src/station-keystone-furnish.v1.json").read_text())["rooms"]

        def covers(row, x, y):
            t, (w, d, _) = math.radians(row[4]), size[row[0]]
            dx, dy = x - row[1], y - row[2]
            return abs(dx * math.cos(t) + dy * math.sin(t)) < w / 2 and abs(dy * math.cos(t) - dx * math.sin(t)) < d / 2

        for room, rows in rooms.items():
            tall = [r for r in rows if r[0] in size and r[3] < 0.05 and size[r[0]][2] > 1 and not r[0].startswith(away)]
            for a in tall:
                t, (w, d, _) = math.radians(a[4]), size[a[0]]
                hits = 0
                for u in (-0.35 * w, 0, 0.35 * w):
                    for g in (d / 2 + 0.1, d / 2 + 0.35):
                        x, y = a[1] + math.sin(t) * g + math.cos(t) * u, a[2] - math.cos(t) * g + math.sin(t) * u
                        hits += any(covers(b, x, y) for b in tall if b is not a)
                self.assertLess(hits, 4, f"{room}: {a}")


if __name__ == "__main__":
    unittest.main()
