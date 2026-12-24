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

    def test_rule_f2_reports_off_grid_and_free_angle_pieces(self):
        """Rule F2 (#743): solid floor pieces >= 0.9 m snap to half-tiles / wall face and right angles."""
        import dress  # noqa: E402
        import rooms as furnish_rooms  # noqa: E402

        facts = {p["id"]: p for p in PIECES}
        room = "lobby"
        r = furnish_rooms.ROOMS[room]
        w, d = r["rect"][2] - r["rect"][0], r["rect"][3] - r["rect"][1]
        # Desk (2.0 x 0.9 m) snapped cleanly to half-tile lines in the open room: OK.
        desk = facts["desk.office"]
        dw, dd = desk["size"][:2]
        ok_free = [("desk.office", 4.0, 4.0, 0.0, 0.0, "faction")]
        self.assertEqual(dress.snap_faults(room, ok_free, facts), [])
        # Bench against the north wall at rooms.BACK with along-wall edges on half-tiles: OK.
        bench = facts["bench.2"]
        _, by0, _ = bench["bounds"][0]
        _, by1, _ = bench["bounds"][1]
        ok_wall = [("bench.2", 4.0, d - furnish_rooms.BACK - by1, 0.0, 0.0, "faction")]
        self.assertEqual(dress.snap_faults(room, ok_wall, facts), [])
        # Loose piece (chair / plant) at a free angle: OK.
        ok_loose = [
            ("chair.desk", 3.13, 3.27, 0.0, 33.0, "faction"),
            ("plant.big", 2.21, 2.34, 0.0, 17.0, "faction"),
        ]
        self.assertEqual(dress.snap_faults(room, ok_loose, facts), [])
        # Solid piece off the 0.5 m grid: reported.
        off_grid = [("desk.office", 4.2, 4.0, 0.0, 0.0, "faction")]
        self.assertTrue(
            any("half-tile" in msg for msg in dress.snap_faults(room, off_grid, facts)),
            f"expected half-tile fault for {dw}x{dd} desk at x=4.2",
        )
        # Solid piece at a free angle: reported.
        angled = [("desk.office", 4.0, 4.0, 0.0, 30.0, "faction")]
        self.assertTrue(
            any("free angle" in msg for msg in dress.snap_faults(room, angled, facts)),
        )
        # A room not in LEGACY_SNAP_ROOMS fails dress.check() when a piece breaks F2.
        self.assertTrue(
            any("half-tile" in msg for msg in dress.check(room, off_grid, facts, check_snap=True)),
        )


if __name__ == "__main__":
    unittest.main()
