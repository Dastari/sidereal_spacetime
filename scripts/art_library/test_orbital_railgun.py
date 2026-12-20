"""Run with blender -b --factory-startup --python-exit-code 1 -P scripts/art_library/test_orbital_railgun.py."""

from collections import Counter
import hashlib
import json
from pathlib import Path
import sys
import unittest


ROOT = Path(__file__).resolve().parents[2]
REVIEW = ROOT / "assets/art-library/ship-components/railgun-r001"


class ApprovedRailgunAssets(unittest.TestCase):
    def test_pins(self):
        pins = json.loads((REVIEW / "pins.json").read_text())
        self.assertEqual([p["id"] for p in pins], ["module.railgun.md", "module.railgun.lg"])
        kit = json.loads((ROOT / "packages/render/src/prefab-ship/orbital-kit.json").read_text())
        self.assertEqual([p for p in kit["pieces"] if p["id"].startswith("module.railgun.")], pins)
        for pin in pins:
            data = (REVIEW / (pin["id"] + ".glb")).read_bytes()
            self.assertEqual(len(data), pin["bytes"])
            self.assertEqual(hashlib.sha256(data).hexdigest(), pin["sha256"])


@unittest.skipUnless("bpy" in sys.modules, "Blender geometry checks")
class ApprovedRailgunGeometry(unittest.TestCase):
    def test_closed_parts_and_motion_contract(self):
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        import orbital_kit as kit
        from orbital_modules import module

        for spec in kit.COMPONENTS:
            if spec["kind"] != "railgun":
                continue
            with self.subTest(id=spec["id"]):
                model = module(kit.Block, spec)
                self.assertEqual(model.name, "module." + spec["id"])
                self.assertLessEqual(sum(len(f)-2 for f in model.faces), 5100)
                self.assertLessEqual(len(set(model.slots)), 18)
                self.assertEqual({s.partition("~")[2] for s in model.slots}, {"", "yaw", "recoil"})
                edges = Counter((a, b) for f in model.faces for a, b in zip(f, f[1:] + f[:1]))
                self.assertTrue(all(n == 1 and edges[b, a] == 1 for (a, b), n in edges.items()))

                lo, hi = spec["mount"]["envelopeM"]
                for axis, values in enumerate(zip(*model.verts)):
                    self.assertGreaterEqual(min(values), lo[axis] - 1e-6)
                    self.assertAlmostEqual(max(values), hi[axis])
                # The effects renderer computes socket positions from these
                # exact bounding box fractions (packages/render/src/orbital-sockets.ts).
                tips = []
                for face, slot in zip(model.faces, model.slots):
                    pts = [model.verts[i] for i in face]
                    if all(abs(v[1]-hi[1]) < 1e-6 for v in pts):
                        self.assertEqual(slot, "emit_a~recoil")
                        x, _, z = [sum(a)/len(a) for a in zip(*pts)]
                        tips.append((round(x/(hi[0]-lo[0]), 4), round(z/hi[2], 4)))
                large = spec["sizeClass"] == "LG"
                half = .134 if large else .114
                rows = (.56, .74) if large else (.64,)
                self.assertCountEqual(tips, [(x, z) for x in (-half, half) for z in rows])


if __name__ == "__main__":
    unittest.main(argv=[__file__])
