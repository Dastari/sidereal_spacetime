"""Plain Python checks of the station furniture: declared pieces, GLB files and dressed rooms; no Blender needed."""

import json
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
MODELS = ROOT / "assets/runtime/station/furnish-r004"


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


if __name__ == "__main__":
    unittest.main()
