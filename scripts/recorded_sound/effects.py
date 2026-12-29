"""Cut the effects banks from pinned CC0 recordings and original Sound takes."""

import hashlib
import json
from pathlib import Path

import numpy as np
import soundfile as sf

from kit import SR, WORK, bed, bp, db, deband, fade, finish, load, loud, pad, path, speed

HERE = Path(__file__).parent


def layer(cut, *, pitched=False):
    source, start, duration, rate, low, high, gain, offset, attack, release = cut
    first = round(start * SR)
    x = load(str(source))[first : first + round(duration * SR)]
    if rate < 0:
        x = x[::-1]
    x = bp(speed(x, abs(rate)), low, high, 3)
    # Narrow peaks are the signal in a chime or receiver tone. Removing
    # them like mechanical ringing leaves just the initial click.
    if not pitched:
        x = deband(x, 2.15, 185)
    x = fade(x, attack, release)
    return round(offset * SR), x * db(gain - 18 - loud(pad(x)))


def take(row, layers):
    loop = row["loop"]
    data = np.zeros(round(SR * (row["seconds"] + int(loop))))
    for cut in layers:
        start, x = layer(cut, pitched=row.get("pitched", False))
        n = min(len(x), len(data) - start)
        data[start : start + n] += x[:n]
    if not loop:
        return finish(data, row["level"], mono=True)
    x = np.roll(bed(data, row["level"])[:, 0], -row["rotateSamples"])
    guard = SR // 10
    return np.r_[x[-guard:], x, x[:guard]]


def render(revision="r010"):
    ledger = json.loads((HERE / f"effects-{revision}.json").read_text())
    rows = ledger["clips"]
    sources = {r["id"]: r for r in json.loads((HERE / "sources.json").read_text())}
    out = WORK / "out/ship"
    out.mkdir(exist_ok=True, parents=True)
    for i in {str(cut[0]) for row in rows.values() for layers in row["takes"] for cut in layers}:
        if i in sources:
            assert sources[i]["licence"].startswith("CC0")
            source = sources[i]
        else:
            source = ledger["originals"][i]
            assert source["tool"] == "OpenAI Sound" and source["prompt"]["caption"]["description"]
        assert hashlib.sha256(path(i).read_bytes()).hexdigest() == source["sha256"], i
    for name, row in rows.items():
        file = out / (name + ".wav")
        x = np.concatenate([take(row, layers) for layers in row["takes"]])
        sf.write(file, x, SR, subtype="PCM_24")
        file.with_suffix(".json").write_text(json.dumps(row, indent=2) + "\n")
        if hashlib.sha256(file.read_bytes()).hexdigest() != row["sha256"]:
            raise ValueError(f"{name} differs from its pinned master")
    return rows
