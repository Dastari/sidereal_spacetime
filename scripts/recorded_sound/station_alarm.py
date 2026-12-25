"""Cut the CC0 industrial horn into two synchronized perspectives and four releases.

Set SIDEREAL_SOUND_WORK to a scratch directory holding the raw recordings
listed in sources.json. Run this file, then publish.py catalogue and
publish.py pack ship r004. No additional source material is needed.
"""
import json
from pathlib import Path

import numpy as np
import soundfile as sf

import publish
from kit import SR, WORK, Mix, cut, fade, finish, flat, hp, lp, norm, path, speed, tidy
from ship import GUARD, LOOP

# Source offset, tape speed, start and stop within the unguarded loop.
# Both perspectives use these exact cuts. Leave space for speech after each pair.
CALLS = (
    (0.36, 0.466, 0.25, 1.21),
    (0.96, 0.551, 1.50, 2.75),
    (1.42, 0.463, 8.25, 9.21),
    (0.56, 0.548, 9.50, 10.75),
)
RELEASES = ((0.43, 0.394), (0.82, 0.390), (1.25, 0.393), (1.60, 0.391))


def horn(offset, rate, seconds):
    # All audible material comes from the recording, including the breath of air.
    sample = cut("131930", offset, rate * seconds + 0.015)
    part = speed(sample, rate)[:round(SR * seconds)]
    return norm(fade(tidy(hp(part, 96), 3.6), 0.105, min(0.32, seconds / 2)))


def perspective(far):
    mix = Mix(LOOP)
    for offset, rate, start, stop in CALLS:
        mix.add(horn(offset, rate, stop - start), start)
    if far:
        wet = flat(mix, "hangar", 15)
        y = finish(lp(wet, 425, 3), -35, mono=True)
    else:
        wet = flat(mix, "corridor")
        y = finish(lp(wet, 1120, 3), -28, mono=True)
    n = round(SR * GUARD)
    return np.r_[y[-n:], y, y[:n]]


def release(offset, rate):
    mix = Mix(1.12)
    mix.add(horn(offset, rate, 0.43))
    return finish(lp(flat(mix, "corridor"), 820, 3), -30, mono=True)


if __name__ == "__main__":
    sources = json.loads((Path(__file__).parent / "sources.json").read_text())
    names = ("station-alarm-near", "station-alarm-far", "station-alarm-end")
    ids = (("131930", "732132"), ("131930", "220752"), ("131930", "732132"))
    for cue, group in zip(names, ids):
        for key in group:
            row = next(s for s in sources if s["id"] == key)
            assert row["licence"].startswith("CC0") and "ship/" + cue in row["clips"]
            assert publish.pin(path(key))["sha256"] == row["sha256"]
    publish.REVISION = "r004"
    bank = publish.folder("ship") / "bank.json"
    manifest = json.loads(bank.read_text())
    out = WORK / "out" / "ship"
    out.mkdir(parents=True, exist_ok=True)
    samples = (perspective(False), perspective(True),
               np.concatenate([release(*take) for take in RELEASES]))
    for name, y, group in zip(names, samples, ids):
        sf.write(out / (name + ".wav"), y, SR, subtype="PCM_24")
        (out / (name + ".json")).write_text(json.dumps({"sources": group}) + "\n")
        count = len(RELEASES) if name == names[-1] else 1
        _, manifest[name] = publish.encode(("ship", name), count=count)
    bank.write_text(json.dumps(manifest, indent=2) + "\n")
