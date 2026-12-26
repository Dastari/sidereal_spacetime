"""Build the five variations of each lightning layer from the pinned field recordings.

Run with SIDEREAL_SOUND_WORK pointing to the directory with raw/<id>/.
The full ledger and uncompressed masters stay in that workspace.
"""
import json

import numpy as np
import soundfile as sf

import publish
from kit import SR, WORK, bp, db, deband, fade, finish, load, loud, path, speed
from storm import COLUMNS, mix

# The initial discharge, the little splits down the branches, the rip through
# the cloud and the rolling pressure are separate so the light can time them.
ATTACKS = [(840628, .589), (434359, 2.206), (434359, 3.72),
           (574412, 2.538), (721072, .808)]
ROLLS = [(534023, 1.04), (574412, 3.14), (840628, 1.15),
         (721072, 1.24), (434359, 4.06)]
CLIPS = {
    "crack": (.63, -17, [
        [(i, t, .61, r, 108, 7300, 0, 0, .001, .28),
         (j, u, .43, .73, 48, 540, -3, .012, .011, .33)]
        for ((i, t), (j, u), r) in zip(ATTACKS, ROLLS, [1.09, 1, 1.13, .94, 1.05])
    ]),
    "fork": (.17, -20, [
        [(396240, t, .165, r, 505, 8100, 0, 0, .001, .088),
         (i, u, .14, 1.2, 195, 2980, -2, .006, .001, .071)]
        for ((i, u), t, r) in zip(ATTACKS, [.398, .763, 1.041, 2.268, 3.086], [1.04, .93, 1.19, .89, 1.1])
    ]),
    "rip": (2.72, -20, [
        [(i, t, 1.79, r, 77, 1720, -1, 0, .013, 1.04),
         (j, u, 1.84, .72, 39, 387, 0, .09, .103, 1.11)]
        for ((i, t), (j, u), r) in zip(ATTACKS, ROLLS, [.74, .78, .86, .72, .8])
    ]),
}


def pressure(layers, seconds, target):
    """The approved low return combines independently levelled frequency bands."""
    out = np.zeros(round(seconds * SR))
    for key, start, duration, rate, low, high, gain, at, attack, release in layers:
        first, offset = round(start * SR), round(at * SR)
        x = load(str(key))[first:first + round(duration * SR)]
        x = bp(speed(x, rate), low, high, 3)[:len(out) - offset]
        x = fade(deband(x, 2.45, 155), attack, release)
        out[offset:offset + len(x)] += x * db(gain - loud(x) - 20)
    return finish(out, target, mono=True, fo=.22)


def build(revision, clips, pins=None):
    publish.REVISION = revision
    folder = publish.folder("lightning")
    folder.mkdir(exist_ok=True, parents=True)
    out = WORK / "out/lightning"
    out.mkdir(exist_ok=True, parents=True)
    ledger = json.loads((publish.HERE / "sources.json").read_text())
    sources = {r["id"]: r for r in ledger}
    files, bank = {}, {}
    for name, (seconds, level, takes) in clips.items():
        ids = sorted({str(c[0]) for take in takes for c in take})
        for i in ids:
            row = sources[i]
            assert row["licence"].startswith("CC0")
            assert row["sha256"] == publish.pin(path(i))["sha256"]
            assert "lightning/" + name in row["clips"]
        if revision == "r002":
            data = [pressure(take, seconds, level) for take in takes]
        else:
            data = [finish(mix(take, seconds), level, mono=True, ceil=.71,
                           fo=min(.52, seconds * .24)) for take in takes]
        file = out / (name + ".wav")
        sf.write(file, np.concatenate(data), SR, subtype="PCM_24")
        if pins and publish.pin(file)["sha256"] != pins[name]["sha256"]:
            raise ValueError(f"{name} differs from its approved master")
        files[name] = dict(sources={i: sources[i] for i in ids}, level=level,
                           master=publish.pin(file), seconds=seconds,
                           cuts=[[dict(zip(COLUMNS, c)) for c in take] for take in takes])
        bank[name] = publish.encode(("lightning", name), count=len(takes))[1]
    (folder / "bank.json").write_text(json.dumps(bank, indent=2) + "\n")
    publish.pack("lightning", publish.REVISION)
    (WORK / f"lightning-{revision}.json").write_text(json.dumps(dict(
        files=files, changes="48 kHz mono, varispeed, band pass, narrow peak damping, fades and the shared finish. "
        "Crack echoes use the recorded discharge and its forks. No generated waveforms."
    ), indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    build("r001", CLIPS)
    RETURNS = json.loads((publish.HERE / "lightning-r002.json").read_text())["clips"]
    build("r002", {k: (v["seconds"], v["level"], v["cuts"]) for k, v in RETURNS.items()}, RETURNS)
