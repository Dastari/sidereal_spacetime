"""Rebuild the approved Approach masters with publish.py stars.

The r009 ledger lists cuts in seconds and hashes of the guarded 24-bit WAVs.
All source recordings are pinned in sources.json. No generated waveforms.
"""

import hashlib
import json
from pathlib import Path
import numpy as np
import soundfile as sf
from scipy import signal

from kit import (
    SR,
    WORK,
    bed,
    bell,
    bp,
    comp,
    curve,
    db,
    deband,
    env,
    fade,
    finish,
    hp,
    limit,
    load,
    loud,
    norm,
    path,
    smooth,
    speed,
)

HERE = Path(__file__).parent


def frames(t):
    return round(t * SR)


def pick(i, start, length, rate, lo, hi):
    x = load(str(i))[frames(start) : frames(start + length)]
    if rate < 0:
        x = x[::-1]
    return bp(speed(x, abs(rate)), lo, hi, 3)


def add(data, x, at):
    start = frames(at)
    n = min(len(x), len(data) - start)
    data[start : start + n] += x[:n]


def layer(c):
    x = pick(c["source"], c["start"], c["length"], c["speed"], *c["bandHz"])
    if c["debandAboveHz"]:
        x = deband(x, 2.35, c["debandAboveHz"])
    x = fade(x, *c["fade"])
    if c["shape"]:
        x *= db(smooth(curve(c["shape"], len(x) / SR + 0.001)[: len(x)], 300))
    target = c["relativeDb"] - 14
    x *= db(target - loud(x))
    if c["source"] in (631455, 363091):
        # Keep single wood pops below the close furnace.
        x = comp(x, -28, ratio=4.8, att=0.35, rel=56)
        x = limit(x * db(target - loud(x)), ceil=0.235)
    return x


def sparks(data, seed, density):
    # Choose recorded attacks, not arbitrary windows containing welding hiss.
    rng = np.random.default_rng(seed)
    sounds = {}
    for i in [385995, 396240]:
        p = env(hp(load(str(i)), 690), 0.42)[::48]
        peaks = signal.find_peaks(p, distance=27, height=np.quantile(p, 0.92))[0]
        sounds[i] = [n for n in peaks if 15 < n < len(p) - 120]
    t = 0.05
    while t < 24.92:
        i = int(rng.choice([385995, 385995, 396240]))
        start = int(rng.choice(sounds[i])) / 1000 - 0.002
        rate = round(float(rng.uniform(0.73, 1.41)), 3)
        x = norm(fade(pick(i, start, 0.026, rate, 306, 4840), 0.0006, 0.017), 0.48)
        x += bp(x, 225, 815, 2) * 0.8
        add(data, x * db(round(float(rng.uniform(-10, 0)), 2)), t)
        t += 0.012 + float(rng.exponential(1 / density - 0.012))


def render():
    rows = json.loads((HERE / "stars-r009.json").read_text())
    sources = {r["id"]: r for r in json.loads((HERE / "sources.json").read_text())}
    out = WORK / "out/ship"
    out.mkdir(exist_ok=True, parents=True)
    for i in {key for row in rows.values() for key in row["sources"]}:
        assert sources[i]["licence"].startswith("CC0")
        assert (
            hashlib.sha256(path(i).read_bytes()).hexdigest() == sources[i]["sha256"]
        ), i
    for name, row in rows.items():
        data = np.zeros(frames(row["seconds"] + 1))
        if "sparks" in row:
            sparks(data, **row["sparks"])
        for cut in row["cuts"]:
            add(data, layer(cut), cut["at"])
        if name == "black-hole":
            data = bell(bell(data, 90, -6, 0.97), 155, 3, 1.25)
        if name == "radiation-warning":
            x = finish(
                data[: frames(row["seconds"])], row["level"], mono=True, fo=0.145
            )
        else:
            # Rotate the wrapped loop to the quiet join checked in both codecs.
            x = np.roll(bed(data, row["level"])[:, 0], -row["rotateSamples"])
            guard = SR // 10
            x = np.r_[x[-guard:], x, x[:guard]]
        file = out / (name + ".wav")
        sf.write(file, x, SR, subtype="PCM_24")
        if hashlib.sha256(file.read_bytes()).hexdigest() != row["sha256"]:
            raise ValueError(f"{name} differs from the approved master")
        (out / (name + ".json")).write_text(json.dumps(row, indent=2) + "\n")
    return rows
