"""Cut the dark field's r008 ship sounds from pinned CC0 recordings.

Run with SIDEREAL_SOUND_WORK set to a working folder containing raw/<id>/.
The review ledger goes there with the uncompressed takes.
"""
import json

import numpy as np
import soundfile as sf

import publish
from kit import SR, WORK, bed, bp, db, deband, fade, finish, load, loud, path, speed

# Each tuple is a different stretch of a field recording. The first split in
# the channel stays distinct from the lower return through the ship.
COLUMNS = ("id", "start", "length", "speed", "lowHz", "highHz", "levelDb",
           "at", "fadeIn", "fadeOut")
NEAR = [
    [(840628, .589, 1.94, .97, 132, 2440, 0, 0, .003, .57),
     (574412, 3.46, 3.39, .81, 39, 490, -3, .06, .24, .99)],
    [(434359, 2.206, .89, .88, 147, 2180, 0, 0, .004, .31),
     (534023, .72, 1.39, .87, 40, 608, -3, .09, .15, .43),
     (574412, 3.89, 3.10, .83, 43, 490, -4, .46, .28, 1.13)],
    [(434359, 3.72, 1.62, 1.07, 190, 2880, 0, 0, .007, .65),
     (721072, .808, 3.65, .95, 56, 656, -4, .048, .19, 1.17),
     (574412, 4.78, 2.9, .88, 39, 322, -5, .63, .48, 1.01)],
    [(574412, 2.538, 1.25, 1.10, 175, 2010, 0, 0, .006, .48),
     (840628, 1.16, 2.82, .73, 51, 580, -3, .05, .12, 1.27),
     (534023, 4.99, 2.02, .78, 43, 310, -6, 1.42, .42, .94)],
]
# Omit the direct crack. Staggering the diffuse returns gives each roll its
# own rhythm, even as one distant flash follows another.
FAR = [
    [(534023, 4.68, 3.72, .68, 40, 280, -3, 0, .64, 1.41),
     (574412, 6.63, 4.80, .91, 52, 314, 0, .14, .62, 1.51)],
    [(840628, 1.69, 4.71, .84, 47, 425, 0, 0, .41, 1.46),
     (721072, 1.96, 2.45, .72, 38, 265, -3, .33, .63, 1.36)],
    [(574412, 3.84, 4.92, .87, 42, 390, 0, 0, .76, 1.35),
     (840628, 3.08, 3.38, .79, 50, 276, -5, 1.28, .56, 1.26)],
    [(721072, 1.31, 3.09, .71, 38, 330, -1, 0, .66, 1.43),
     (574412, 5.68, 3.4, .74, 52, 462, -3, .96, .55, 1.63)],
]
AIR = [
    (166014, 54.2, 15.25, .60, 50, 590, 0, 0, .21, .3),
    (815100, 85, 20.7, .79, 38, 395, -4, 0, .31, .45),
    (453445, 1.14, 18, .68, 88, 570, -18, 0, .18, .31),
]
CLIPS = {
    "thunder-near": (4.25, -21.5, NEAR),
    "thunder-far": (5.75, -26.5, FAR),
    "storm-bed": (24, -35.5, [AIR]),
}


def mix(layers, seconds):
    out = np.zeros(round(SR * seconds))
    for key, start, length, rate, low, high, gain, at, fi, fo in layers:
        pos = round(start * SR)
        original = load(str(key))[pos:pos + round(length * SR)]
        i = round(at * SR)
        x = speed(original, rate)[:len(out)-i]
        x = bp(x, low, high, 3)
        # Keep the air moving under the transformer. Suppress held pitches
        # in the wind and tame the high, narrow peaks in the direct strikes.
        x = deband(x, limit=2.7, above=82 if seconds > 20 else 220)
        x = fade(x, fi, fo)
        out[i:i+len(x)] += x * db(gain - loud(x))
    return out


def render():
    ids = {str(part[0]) for _, _, clips in CLIPS.values() for clip in clips for part in clip}
    sources = json.loads((publish.HERE / "sources.json").read_text())
    credits = {}
    for row in sources:
        key = row["id"]
        if key in ids:
            assert row["licence"].startswith("CC0")
            assert publish.pin(path(key))["sha256"] == row["sha256"]
            credits[key] = {k: row[k] for k in ("title", "author", "licence", "page", "sha256")}
    assert ids == credits.keys()
    out = WORK / "out/ship"
    out.mkdir(exist_ok=True, parents=True)
    files = {}
    for name, (seconds, target, clips) in CLIPS.items():
        takes = []
        for layers in clips:
            if name == "storm-bed":
                # bed() folds one second over the seam. Keep a further
                # 100 ms of matching audio beyond each playback boundary.
                x = bed(mix(layers, seconds + 1), target)[:, 0]
                guard = SR // 10
                x = np.concatenate((x[-guard:], x, x[:guard]))
            else:
                x = finish(mix(layers, seconds), target, mono=True, fo=.24)
            takes.append(x)
        master = out / (name + ".wav")
        sf.write(master, np.concatenate(takes), SR, subtype="PCM_24")
        files[name] = dict(seconds=seconds, targetLUFS_M=target, master=publish.pin(master),
                           takes=[[dict(zip(COLUMNS, layer)) for layer in clip] for clip in clips])
    ledger = dict(sources=credits, files=files,
                  changes="Mono 48 kHz. Varispeed, band-pass, suppress narrow peaks, fade and mix by loudness. "
                          "Shared finish for strikes. One-second equal-power wrap and 100 ms guards on the bed.")
    (WORK / "Sources.json").write_text(json.dumps(ledger, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    render()
