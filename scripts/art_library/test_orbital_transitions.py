"""Run with blender -b --factory-startup --python-exit-code 1 -P scripts/art_library/test_orbital_transitions.py."""

from collections import Counter
import math
from pathlib import Path
import sys
import unittest


@unittest.skipUnless(
    "bpy" in sys.modules, "Run in Blender for the authored panel meshes"
)
class OrbitalTransitionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        import orbital_kit as kit
        from orbital_transitions import transitions

        cls.sources = kit.SOURCES
        cls.straights = {style: kit.hull(style) for style in "abc"}
        cls.parts = transitions(kit.Block, kit.SOURCES, kit.hull, kit.surface)

    def test_all_profiles_closed_and_inside_pinned_envelopes(self):
        self.assertEqual(len({p.name for p in self.parts}), 96)
        for part in self.parts:
            with self.subTest(piece=part.name):
                src = self.sources[part.name]
                self.assertLess(sum(len(f) - 2 for f in part.faces), src["triangles"])
                self.assertEqual(len(part.faces), len(part.slots))
                for axis in range(3):
                    coords = [v[axis] for v in part.verts]
                    self.assertGreaterEqual(min(coords), src["boundsMin"][axis] - 1e-6)
                    self.assertLessEqual(max(coords), src["boundsMax"][axis] + 1e-6)
                edges = Counter(
                    (a, b) for f in part.faces for a, b in zip(f, f[1:] + f[:1])
                )
                self.assertTrue(
                    all(n == 1 and edges[b, a] == 1 for (a, b), n in edges.items())
                )

    def test_slope_and_arc_cuts_do_not_overhang_the_deck(self):
        for part in self.parts:
            src = self.sources[part.name]
            if "polygon" not in src:
                continue
            with self.subTest(piece=part.name):
                outline = src["polygon"]
                self.assertEqual(
                    [list(p[:2]) for p in part.verts[: len(outline)]], outline
                )
                # The sloping edges and all arc chords have decreasing Y as X
                # increases. The complementary tile keeps the opposite side.
                edges = [
                    (a, b)
                    for a, b in zip(outline, outline[1:] + outline[:1])
                    if a[0] != b[0] and a[1] != b[1]
                ]
                for x, y, z in part.verts:
                    a, b = next(
                        (a, b)
                        for a, b in edges
                        if min(a[0], b[0]) <= x <= max(a[0], b[0])
                    )
                    self.assertGreaterEqual(
                        (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]), -1e-7
                    )
                if "paintSlot" in src:
                    self.assertIn(src["paintSlot"], part.slots)

    def test_bends_keep_both_straight_sockets_and_face_outward(self):
        for part in self.parts:
            src = self.sources[part.name]
            if src["family"] != "hull":
                continue
            with self.subTest(piece=part.name):
                # Both ends keep the straight panel's flat core, sill and crown.
                radius = src["radius"]
                sign = -1 if src["concave"] else 1
                straight = self.straights[part.name.split(".")[-1]]
                for axis in (0, 1):
                    end = axis if src["concave"] else 1 - axis
                    expected = {
                        (round(y, 4), round(z, 4))
                        for x, y, z in straight.verts
                        if abs(x - end) < 1e-6
                    }
                    seam = {
                        (round((p[1 - axis] - radius) * sign, 4), round(p[2], 4))
                        for p in part.verts
                        if abs(p[axis]) < 1e-6
                    }
                    self.assertEqual(seam, expected)
                # A wrong reflection leaves the backing floor facing up.
                floor = next(
                    f
                    for f in part.faces
                    if all(abs(part.verts[i][2]) < 1e-6 for i in f)
                )
                points = [part.verts[i] for i in floor]
                self.assertLess(
                    math.fsum(
                        a[0] * b[1] - a[1] * b[0]
                        for a, b in zip(points, points[1:] + points[:1])
                    ),
                    0,
                )


if __name__ == "__main__":
    unittest.main(argv=[__file__])
