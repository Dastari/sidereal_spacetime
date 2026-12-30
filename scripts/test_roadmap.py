import unittest

from scripts.roadmap.github import project, references
from scripts.roadmap.publish import build


def row(n, **extra):
    return dict(
        number=n,
        title=f"Work {n}",
        state="OPEN",
        labels=[],
        updatedAt="2026-12-29",
        **extra,
    )


def pr(n, refs, branch="work"):
    return row(
        n,
        headRefName=branch,
        baseRefName="main",
        isDraft=True,
        mergedAt=None,
        refs=refs,
    )


class Roadmap(unittest.TestCase):
    def test_local_links_only(self):
        text = (
            "Refs #123, #4 and #123. Fixes #56. Closes Other/project#42. "
            "https://github.com/Dastari/sidereal_spacetime/issues/5. "
            "<!-- Refs #800 --> ```Fixes #999```"
        )
        self.assertEqual(references(text), {4, 5, 56, 123})

    def test_no_private_or_free_text_fields(self):
        source = pr(23, [])
        source.update(
            labels={"nodes": []},
            body="Private test string. Refs #7",
            headRefOid="abc",
            isCrossRepository=False,
            author="hidden",
            closingIssuesReferences={
                "nodes": [
                    {"number": 17, "repository": {"nameWithOwner": "Other/project"}}
                ]
            },
        )
        result = project(source, "pullRequests")
        self.assertEqual(result["refs"], [7])
        self.assertNotIn("body", result)
        self.assertNotIn("author", result)

    def test_membership_beats_target_and_open_work_beats_history(self):
        earlier = pr(1, [], "release/train-88")
        earlier.update(mergedAt="2026-12-29", state="MERGED")
        cache = {
            "pullRequests": {
                1: earlier,
                2: pr(2, [], "release/train-89"),
                3: pr(3, [7]),
                4: pr(4, [7, 8]),
                5: pr(5, [9]),
                6: pr(6, []),
            },
            "issues": {7: row(7), 8: row(8), 9: row(9)},
        }
        cache["pullRequests"][6]["title"] = "[88] Not included"
        assignments = {
            "pr6": {"release": 88},
            "issue8": {"release": 90},
            "pr3": {"release": 90},
            "pr4": {"release": 90, "model": "Neon", "eta": "2026-12-31"},
        }
        data = build(cache, assignments, lambda trains, pulls: {3: 88, 5: 89})
        out = {r["id"]: r for r in data["items"]}
        self.assertEqual(out[3]["stage"], "Released")
        self.assertEqual(out[3]["release"], 88)
        self.assertEqual(out[7]["stage"], "In progress")
        self.assertEqual(out[7]["release"], 90)
        self.assertEqual(out[8]["agent"], "Neon")
        self.assertEqual(out[8]["eta"], "2026-12-31")
        self.assertEqual(out[9]["stage"], "Testing")
        self.assertIsNone(out[6]["release"])
        self.assertIsNone(out[6]["eta"])
        self.assertIsNone(out[6]["agent"])

    def test_separately_managed_issue_keeps_its_stage_and_pr_links(self):
        cache = {
            "pullRequests": {
                1: pr(1, [], "release/train-91"),
                2: pr(2, [7, 8, 9, 10]),
            },
            "issues": {i: row(i) for i in (7, 8, 9, 10)},
        }
        cache["issues"][9]["state"] = "CLOSED"
        settings = {"stage": "In progress", "followPrStage": False}
        assignments = {
            "pr2": {"stage": "Review", "model": "Astra", "release": 91},
            "issue7": settings,
            "issue8": {"stage": "In progress"},
            "issue9": settings,
            "issue10": {"followPrStage": False},
        }
        out = {
            r["id"]: r
            for r in build(cache, assignments, lambda *_: {})["items"]
        }
        self.assertEqual(out[2]["issues"], [7, 8, 9, 10])
        self.assertEqual(out[2]["stage"], "Review")
        self.assertEqual(out[7]["stage"], "In progress")
        self.assertEqual(out[7]["agent"], "Astra")
        self.assertEqual(out[7]["release"], 91)
        self.assertNotIn("followPrStage", out[7])
        self.assertEqual(out[8]["stage"], "Review")
        self.assertEqual(out[9]["stage"], "Closed")
        self.assertEqual(out[10]["stage"], "Review")
