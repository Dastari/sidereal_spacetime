"""Fails when a built game names a file that is not published with it (#759).

    python3 scripts/check_published.py apps/client/dist
"""
from pathlib import Path
from urllib.parse import unquote
import json
import re
import sys

from prepare_app import DASHBOARD_ONLY_MANIFESTS, ROOT, _manifest_runtime_entries

READ = {".js", ".json", ".html", ".css"}


def missing_files(dist: Path, left_out: set[str]) -> dict[str, set[str]]:
    """Each named but missing address, with the files that name it."""
    folders = "|".join(re.escape(p.name) for p in dist.iterdir() if p.is_dir())
    # Whole addresses only: one that is put together in the program has no fixed text.
    address = re.compile(r"(?<![\w.$}])/(?:" + folders + r")/[^\"'`\s?#\\$<>(){}*,;]+\.[a-z0-9]{2,5}(?![\w$])")
    missing: dict[str, set[str]] = {}
    # The parts of the program name each other by fixed names; the map in the page gives the files.
    page = dist / "index.html"
    found = re.search(r'<script type="importmap">(.*?)</script>', page.read_text(), re.S) if page.is_file() else None
    named_by_map = json.loads(found[1])["imports"] if found else {}
    for file in dist.rglob("*"):
        if file.suffix not in READ or not file.is_file():
            continue
        for named in set(address.findall(file.read_text(errors="ignore"))):
            path = unquote(named_by_map.get(named, named))
            if path not in left_out and not (dist / path[1:]).is_file():
                missing.setdefault(path, set()).add(file.relative_to(dist).as_posix())
    return missing


if __name__ == "__main__":
    # The dashboard alone has these previews; no ship of the game uses them.
    previews = {"/assets/" + entry for entry in _manifest_runtime_entries(ROOT, DASHBOARD_ONLY_MANIFESTS)}
    missing = missing_files(Path(sys.argv[1]).resolve(), previews)
    for path, files in sorted(missing.items()):
        print(f"{path} is not published, but named in {', '.join(sorted(files))}")
    if missing:
        sys.exit(1)
    print("Every file the built game names is published.")
