"""(#3025) Breaking glass: the four recordings of the film that the owner approved on 29 Dec 2026, unchanged. Only the
boots on shards are cut into single steps. The masters and their originals are pinned in glass-r016.json."""
import hashlib
import json
from pathlib import Path

import numpy as np
import soundfile as sf

from kit import SR, WORK

HERE = Path(__file__).parent


def render():
    ledger = json.loads((HERE / "glass-r016.json").read_text())
    out = WORK / "out/ship"
    out.mkdir(exist_ok=True, parents=True)
    counts = {}
    for name, row in ledger["clips"].items():
        file = WORK / "glass" / row["master"]
        assert hashlib.sha256(file.read_bytes()).hexdigest() == row["sha256"], file
        x, rate = sf.read(file)
        assert rate == SR and x.ndim == 1, file
        starts, seconds = row.get("steps"), row.get("seconds")
        if starts:
            takes = [x[round(t * SR) :][: round(seconds * SR)].copy() for t in starts]
            for take in takes:  # silence lies between two steps; no click where the cut is
                take[:240] *= np.linspace(0, 1, 240)
                take[-1920:] *= np.linspace(1, 0, 1920)
            x = np.concatenate(takes)
        sf.write(out / (name + ".wav"), x, SR, subtype="PCM_24")
        counts[name] = len(starts) if starts else 1
    return counts
