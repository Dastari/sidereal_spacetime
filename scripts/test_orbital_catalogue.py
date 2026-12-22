import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).with_name("art_library")))
import orbital_catalogue as catalogue


class DashboardCatalogueTests(unittest.TestCase):
    def test_every_shipped_model_has_a_rule(self):
        crew = json.loads(
            (catalogue.RUNTIME / catalogue.CREW / "crew-manifest.json").read_text()
        )
        models = sorted(filter(catalogue.include, catalogue.published()))
        self.assertGreater(len(models), 1000)
        missing = []
        for model in models:
            # Freight takes its name from the cargo list, not from classify().
            if model.startswith(catalogue.FREIGHT + "/"):
                continue
            try:
                self.assertTrue(all(catalogue.classify(Path(model), crew)), model)
            except (ValueError, KeyError) as error:
                missing.append(f"{model}: {error!r}")
        if missing:
            self.fail(
                "Add a rule to classify() in scripts/art_library/orbital_catalogue.py, "
                "then run that script. No rule for:\n" + "\n".join(missing)
            )


if __name__ == "__main__":
    unittest.main()
