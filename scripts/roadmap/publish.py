"""Build the public read model from GitHub, local Git history and operator assignments."""

import argparse
import gzip
import json
import os
import re
import shutil
import subprocess
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path

from .github import CACHE, ROOT, refresh, save

SITE = Path(os.environ.get("ROADMAP_SITE", ROOT / "site"))
TRAIN = re.compile(r"release/train-(\d+)$")
JOIN = re.compile(
    r"^(?:Merge (?:pull request )?#|candidate: PR |Join #)(\d+)\b", re.IGNORECASE
)


def history(trains, pulls):
    """Walk each train back to all earlier trains. A title tag alone never ships a PR."""
    heads = defaultdict(list)
    for number, pr in pulls.items():
        heads[pr["headRefOid"]].append(number)
    graph = {}
    tips = [p["headRefOid"] for p in trains.values()]
    if not tips:
        raise RuntimeError("Empty release history")
    log = subprocess.check_output(
        ["git", "log", "--format=%H %P%x09%s", *tips], text=True, errors="replace"
    )
    for line in log.split("\n"):
        if "\t" in line:
            commits, subject = line.split("\t", 1)
            sha, *parents = commits.split()
            graph[sha] = (parents, subject)
    # Exclude the pre-train history from release 1.
    first = subprocess.check_output(
        [
            "git",
            "rev-list",
            "--first-parent",
            "--merges",
            "--grep=/release/train-1$",
            "-1",
            "refs/roadmap/main",
        ],
        text=True,
    ).strip()
    if not first:
        raise RuntimeError("Missing release history")
    seen = set(
        subprocess.check_output(["git", "rev-list", first + "^1"], text=True).split()
    )
    members = {}
    for version, train in sorted(trains.items()):
        todo = [train["headRefOid"]]
        while todo:
            sha = todo.pop()
            if sha in seen:
                continue
            seen.add(sha)
            parents, subject = graph[sha]
            todo.extend(parents)
            for pr in heads.get(sha, []):
                members.setdefault(pr, version)
            match = JOIN.match(subject)
            if match and int(match[1]) in pulls:
                members.setdefault(int(match[1]), version)
    return members


def ticket_type(labels, title):
    if "bug" in labels or "fix" in labels or title.lower().startswith("fix"):
        return "Bug"
    if "performance" in labels or title.lower().startswith("perf"):
        return "Performance"
    if "feature" in labels or title.lower().startswith("feat"):
        return "Feature"
    return "Enhancement" if "enhancement" in labels else "Other"


def build(cache, assignments, resolve=history):
    trains, pulls = {}, {}
    issues = {int(k): v for k, v in cache["issues"].items()}
    for key, pr in cache["pullRequests"].items():
        train = TRAIN.fullmatch(pr["headRefName"])
        if (
            train
            and not pr.get("isCrossRepository")
            and pr["baseRefName"] == "main"
            and pr["state"] != "CLOSED"
        ):
            trains[int(train[1])] = pr
        else:
            pulls[int(key)] = pr
    versions = {
        v: {
            "number": v,
            "pr": t["number"],
            "title": t["title"],
            "date": t["mergedAt"],
            "status": "Released" if t["mergedAt"] else "Testing",
        }
        for v, t in trains.items()
    }
    included = resolve(trains, pulls)
    result = []

    def add(row, is_pr):
        number = row["number"]
        config = assignments.get(("pr" if is_pr else "issue") + str(number), {})
        milestone = row.get("milestone", {})
        tag = re.search(
            r"(?i)(?:^\[|\brelease +)(\d+)\b",
            milestone.get("title", "") + " " + row["title"]
            if milestone
            else row["title"],
        )
        version = included.get(number) or config.get("release")
        if number not in included and versions.get(version, {}).get("date"):
            version = None
        if (
            not version
            and tag
            and row["state"] == "OPEN"
            and int(tag[1]) > max(trains)
            and int(tag[1]) <= max(trains) + 10
        ):
            version = int(tag[1])
        if row["state"] == "CLOSED" and number not in included:
            version = None
        if version and version not in versions:
            versions[version] = {"number": version, "status": "Planned"}
        if number in included:
            status = versions[version]["status"]
        elif row["state"] != "OPEN":
            status = row["state"].title()
        else:
            status = (
                ("In progress" if row["isDraft"] else "Review") if is_pr else "Backlog"
            )
            status = config.get("stage", status)
        model = next(
            (
                label[6:].strip()
                for label in row["labels"]
                if label.startswith("agent:")
            ),
            config.get("model"),
        )
        eta = config.get("eta") or milestone.get("dueOn")
        links = [n for n in row.get("refs", []) if n in issues]
        labels = list(row["labels"])
        for n in links:
            labels.extend(issues[n]["labels"])
        result.append(
            {
                "id": number,
                "pr": is_pr,
                "title": row["title"],
                "release": version,
                "stage": status,
                "type": ticket_type(labels, row["title"]),
                "issues": links,
                "agent": model,
                "eta": eta,
                "updated": row["updatedAt"],
            }
        )

    for pr in pulls.values():
        add(pr, True)
    coverage = defaultdict(list)
    for change in result:
        for issue in change["issues"]:
            coverage[issue].append(change)
    for issue in issues.values():
        add(issue, False)
        ticket = result[-1]
        related = coverage[ticket["id"]]
        active = [
            p for p in related if p["stage"] in ("Testing", "In progress", "Review")
        ]
        # A related draft may cover only part of an issue. Keep its links and
        # inferred metadata even when the issue's stage is managed separately.
        config = assignments.get(f"issue{ticket['id']}", {})
        follow_stage = not config.get("stage") or config.get("followPrStage", True)
        if active and issue["state"] == "OPEN" and follow_stage:
            # Show the least advanced active step. A previous release can
            # contain just part of a still open issue.
            order = ["In progress", "Review", "Testing"]
            ticket["stage"] = min((p["stage"] for p in active), key=order.index)
        linked = active or (related if issue["state"] == "CLOSED" else [])
        for field in ("agent", "release", "eta"):
            values = {p[field] for p in linked}
            if len(values) == 1 and not ticket[field]:
                ticket[field] = values.pop()
    return {
        "updated": datetime.now(UTC).isoformat(),
        "versions": list(versions.values()),
        "items": result,
    }


def install_assets():
    SITE.mkdir(parents=True, exist_ok=True)
    for file in ("index.html", "roadmap.js", "roadmap.css"):
        source = Path("apps/roadmap") / file
        if source.is_file():
            shutil.copyfile(source, SITE / file)
    for file, name in [
        ("apps/client/public/brand/sidereal-white.svg", "logo.svg"),
        ("assets/runtime/environment/veil-nebula-v1.webp", "sky.webp"),
        *[
            (f"packages/canvas-ui/src/fonts/{font}.woff2", font + ".woff2")
            for font in ("FiraSans-Regular", "Orbitron-Variable", "Rajdhani-Bold")
        ],
    ]:
        if Path(file).is_file():
            shutil.copyfile(file, SITE / name)


def attach_samples(items, direct, assignments):
    """Prefer the card's own picture. Never pass inherited art through another link."""
    related = defaultdict(list)
    by_id = {item["id"]: item for item in items}
    for item in items:
        item.pop("sample", None)
        item.pop("sampleFrom", None)
        if item["id"] in direct:
            item["sample"] = direct[item["id"]]
        for issue in item["issues"]:
            related[issue].append(item["id"])
    for item in items:
        if "sample" in item:
            continue
        links = item["issues"] if item["pr"] else related[item["id"]]
        key = ("pr" if item["pr"] else "issue") + str(item["id"])
        preferred = assignments.get(key, {}).get("sampleFrom")
        # A PR can cite unrelated follow-ups. Multi-issue matches need review.
        if preferred is not None:
            if type(preferred) is int and preferred in links and preferred in direct:
                item["sampleFrom"] = preferred
            continue
        # Many PRs of one umbrella issue each show something else than its picture.
        if item["pr"] and (len(links) != 1 or len(related[links[0]]) != 1):
            continue
        candidates = [
            by_id[n] for n in links
            if n in direct and n in by_id and len(by_id[n]["issues"]) <= 1
        ]
        if candidates:
            source = min(candidates, key=lambda r: (r["release"] != item["release"], -r["id"]))
            item["sampleFrom"] = source["id"]


def publish(data, assignments=None):
    index = ROOT / "samples.json"
    samples = json.loads(index.read_text()) if index.exists() else {}
    direct = {}
    for item in data["items"]:
        number = item["id"]
        stamp = samples.get(str(number))
        if not isinstance(stamp, str) or not re.fullmatch("[a-f0-9]{16}", stamp):
            continue
        files = [SITE / "samples" / f"{number}-{stamp}-{size}.webp" for size in ("thumb", "full")]
        if all(f.is_file() and f.stat().st_size for f in files):
            direct[number] = stamp
    attach_samples(data["items"], direct, assignments or {})
    save(SITE / "data.json", data)
    tmp = SITE / "gzip.tmp"
    tmp.write_bytes(gzip.compress((SITE / "data.json").read_bytes()))
    tmp.replace(SITE / "data.json.gz")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-only", action="store_true")
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--full", action="store_true")
    args = parser.parse_args()
    if not args.offline:
        subprocess.run(
            [
                "git",
                "fetch",
                "--no-tags",
                "--no-write-fetch-head",
                "origin",
                "+refs/heads/main:refs/roadmap/main",
                "+refs/heads/release/train-*:refs/roadmap/train-*",
            ],
            check=True,
        )
    cache = json.loads(CACHE.read_text()) if args.offline else refresh(args.full)
    override = ROOT / "assignments.json"
    assignments = json.loads(override.read_text()) if override.exists() else {}
    data = build(cache, assignments)
    if not args.data_only:
        install_assets()
    publish(data, assignments)
    print(len(data["versions"]), "releases,", len(data["items"]), "records")
