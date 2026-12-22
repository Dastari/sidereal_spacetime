"""Write sources.json: every recording that any rendered clip used, with page, author, licence and SHA-256.

The page of each recording is read again and must still state CC0. usage: ledger.py [verify]
"""
import hashlib
import json
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
from urllib.parse import unquote

from kit import RAW, WORK, path

used = {}
for bank in ("weapons", "ship"):
    for f in sorted((WORK / "out" / bank).glob("*.json")):
        for i in json.loads(f.read_text())["sources"]:
            used.setdefault(i, []).append(f"{bank}/{f.stem}")


def check(i):
    p = RAW / i / "meta.json"
    m = json.loads(p.read_text())
    n = str(m.get("id") or i)
    if "verify" in sys.argv and n.isdigit() and not m.get("verified"):
        page = subprocess.run(["curl", "-fsSL", "-m", "40", "--retry", "2", "-A", "Mozilla/5.0", f"https://freesound.org/s/{n}/"], capture_output=True, text=True, errors="replace").stdout
        who = re.search(rf"/people/([^/]+)/sounds/{n}/", page)
        block = re.search(r"creativecommons\.org/publicdomain/zero/1\.0/", page)
        others = set(re.findall(r"creativecommons\.org/licenses/[a-z-]+/[0-9.]+", page))
        if who and block:
            m.update(author=unquote(who[1]), page=f"https://freesound.org/people/{who[1]}/sounds/{n}/", verified=date.today().isoformat(), other_licences_on_page=sorted(others))
            p.write_text(json.dumps(m, indent=1))
    f = path(i)
    sha = hashlib.sha256(f.read_bytes()).hexdigest()
    ok = bool(m.get("author") and m.get("page") and re.search(r"CC0|[Pp]ublic domain", m.get("license", "")) and m.get("sha256") == sha and not m.get("other_licences_on_page"))
    return ok, dict(id=i, title=m.get("title"), author=m.get("author"), page=m.get("page"), licence=m.get("license"), download=m.get("url"), retrieved=m.get("retrieved"), quality=m.get("quality"), sha256=sha, clips=sorted(used[i]))


with ThreadPoolExecutor(6) as p:
    rows = list(p.map(check, sorted(used)))
bad = [r["id"] for ok, r in rows if not ok]
(Path(__file__).parent / "sources.json").write_text(json.dumps([r for _, r in rows], indent=1, ensure_ascii=False) + "\n")
subprocess.run([str(Path(__file__).resolve().parents[2] / "node_modules/.bin/prettier"), "--write", "--log-level", "warn", str(Path(__file__).parent / "sources.json")], check=True)
print(len(rows), "recordings; incomplete or doubtful:", bad)
sys.exit(bool(bad))
