"""Fetch public project metadata. Keep only the fields the roadmap needs."""

import json
import os
import re
import subprocess
import time
import urllib.request
from pathlib import Path

REPO = "Dastari/sidereal_spacetime"
ROOT = Path(".runtime/roadmap")
CACHE = ROOT / "cache.json"


def save(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    tmp.replace(path)


def fetch(query, cursor, token):
    req = urllib.request.Request(
        "https://api.github.com/graphql",
        data=json.dumps({"query": query, "variables": {"cursor": cursor}}).encode(),
        headers={
            "Authorization": "Bearer " + token,
            "Content-Type": "application/json",
            "User-Agent": "Sidereal-roadmap",
        },
    )
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=55) as response:
                result = json.load(response)
            if result.get("errors"):
                raise RuntimeError(result["errors"][0]["message"])
            repo = result["data"]["repository"]
            if repo["visibility"] != "PUBLIC":
                raise RuntimeError("Roadmap requires a public repository")
            return repo["rows"]
        except (OSError, TimeoutError):
            if attempt == 2:
                raise
            time.sleep(3 * (attempt + 1))


def references(text):
    # Only local tracker references with explicit linking language, or a title suffix.
    text = re.sub(r"```.*?```|<!--.*?-->", "", text, flags=re.DOTALL)
    refs = set(
        map(
            int,
            re.findall(
                r"https://github.com/Dastari/sidereal_spacetime/issues/(\d+)",
                text,
                re.IGNORECASE,
            ),
        )
    )
    text = text.replace("https://github.com/" + REPO + "/issues/", "#")
    for match in re.finditer(
        r"(?i)\b(?:ref(?:s|erences)?|relates to|issues?|close[sd]?|fix(?:es|ed)?|resolve[sd]?)\b[: *]*((?:#\d+\b(?:[ ,;&]+(?:and )?)?)+)",
        text,
    ):
        refs.update(map(int, re.findall(r"#(\d+)", match[1])))
    return refs


def project(row, kind):
    entry = {k: row[k] for k in ("number", "title", "state", "updatedAt")}
    entry["labels"] = [n["name"] for n in row["labels"]["nodes"]]
    if row.get("milestone"):
        entry["milestone"] = row["milestone"]
    if kind == "pullRequests":
        entry.update(
            {
                k: row[k]
                for k in (
                    "headRefName",
                    "baseRefName",
                    "mergedAt",
                    "isDraft",
                    "headRefOid",
                    "isCrossRepository",
                )
            }
        )
        refs = references(row["body"]) | set(
            map(int, re.findall(r"(?<![\w/])#(\d+)\b", row["title"]))
        )
        refs.update(
            n["number"]
            for n in row["closingIssuesReferences"]["nodes"]
            if n["repository"]["nameWithOwner"].lower() == REPO.lower()
        )
        entry["refs"] = sorted(refs)
    return entry


def refresh(full=False):
    ROOT.mkdir(parents=True, exist_ok=True)
    token = (
        os.getenv("GH_TOKEN")
        or subprocess.check_output(
            ["gh", "auth", "token", "--hostname", "github.com"], text=True
        ).strip()
    )
    cache = {} if full or not CACHE.exists() else json.loads(CACHE.read_text())
    if time.time() - cache.get("rebuilt", 0) >= 86400:
        cache = {}
    for kind in ("issues", "pullRequests"):
        fields = (
            ""
            if kind == "issues"
            else """
          headRefName baseRefName headRefOid isCrossRepository mergedAt isDraft body
          closingIssuesReferences(first:50){nodes{number repository{nameWithOwner}}}
        """
        )
        query = """query($cursor:String) {
          repository(owner:"Dastari",name:"sidereal_spacetime"){
            visibility
            rows:KIND(first:50, after:$cursor,orderBy:{field:UPDATED_AT,direction:DESC}){
              pageInfo{hasNextPage endCursor}
              nodes{number title state updatedAt labels(first:30){nodes{name}} milestone{title dueOn} FIELDS}
            }
          }
        }""".replace("KIND", kind).replace("FIELDS", fields)
        cursor = None
        rows = cache.setdefault(kind, {})
        cutoff = max((r["updatedAt"] for r in rows.values()), default="")
        while True:
            page = fetch(query, cursor, token)
            for row in page["nodes"]:
                rows[str(row["number"])] = project(row, kind)
            if (
                not page["pageInfo"]["hasNextPage"]
                or page["nodes"][-1]["updatedAt"] < cutoff
            ):
                break
            cursor = page["pageInfo"]["endCursor"]
        print(kind, len(rows), flush=True)
    cache.setdefault("rebuilt", time.time())
    save(CACHE, cache)
    return cache


if __name__ == "__main__":
    refresh()
