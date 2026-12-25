"""Every picture a planet names is there as WebP and made from that planet's own source."""
import json
import re
import subprocess
import unittest
from unittest import mock

import prepare_app
from art_library.planet_pictures import CATALOG, ROOT, SOURCES, kits, pictures


class PlanetPictures(unittest.TestCase):
    def setUp(self):
        self.kits = kits(json.loads(CATALOG.read_text()))

    def test_every_planet_finds_its_own_pictures_in_the_published_folder(self):
        with mock.patch.object(prepare_app, "_pack_planets"):
            published = prepare_app._celestial_files(ROOT, "reviewed-planets")
        self.assertEqual([name for name in published if name.endswith(".png")], [])
        seen = 0
        for kit in self.kits:
            folder = re.fullmatch(r"/reviewed-planets/([^/]+)/", kit["textureBaseURL"])[1]
            held = pictures(SOURCES / folder)
            for name, source in pictures(SOURCES / kit["revision"]).items():
                self.assertEqual(held.get(name), source, f"{kit['revision']}/{name}")
                self.assertIn(f"{folder}/{name[:-4]}.webp", published)
                seen += 1
        self.assertGreater(seen, 300)

    def test_the_sources_stay_in_the_repository(self):
        tracked = subprocess.run(["git", "ls-files", str(SOURCES)], cwd=ROOT, check=True,
                                 capture_output=True, text=True).stdout.split()
        for path in (name for name in tracked if name.endswith(".webp")):
            self.assertIn(path[:-5] + ".png", tracked)


if __name__ == "__main__":
    unittest.main()
