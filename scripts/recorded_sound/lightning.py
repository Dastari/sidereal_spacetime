"""Package the stereo masters, or check the delivered bank without the originals.

Use 'verify' on a hydrated checkout. 'publish' reads the 48 kHz masters from
$SIDEREAL_SOUND_WORK/masters, with hashes and source prompts in lightning-r003.json.
"""

import json
import subprocess
import sys

import numpy as np
from scipy.signal import resample_poly
import soundfile as sf

import publish
from kit import SR, WORK, rms

REVISION = "r003"
OUT = publish.folder("lightning").with_name(REVISION)
CLIPS = json.loads((publish.HERE / "lightning-r003.json").read_text())["clips"]
CODECS = {
    "opus": ["-vbr", "constrained", "-codec:a", "libopus", "-b:a", "72k"],
    "mp3": ["-codec:a", "libmp3lame", "-b:a", "96k"],
}


def encode(name, master):
    info = sf.info(master)
    count = {"static": 4, "return": 6}.get(name, 1)
    assert info.channels == 2 and info.samplerate == SR and info.frames % count == 0
    row = dict(count=count, channels=2, frames=info.frames // count)
    for ext, args in CODECS.items():
        path = OUT / f"{name}.{ext}"
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-nostdin",
                "-v",
                "error",
                "-i",
                str(master),
                "-map_metadata",
                "-1",
                "-fflags",
                "+bitexact",
                "-flags:a",
                "+bitexact",
                *args,
                "-threads",
                "1",
                str(path),
            ],
            check=True,
        )
        row[ext] = publish.pin(path)
    return row


def verify(bank):
    assert bank.keys() == CLIPS.keys()
    for name, row in bank.items():
        for ext in CODECS:
            path = OUT / f"{name}.{ext}"
            assert row[ext] == publish.pin(path), path
            data = subprocess.check_output(
                ["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-"]
            )
            y = np.frombuffer(data, np.float32).reshape(-1, 2)
            peak = np.max(np.abs(resample_poly(y, 4, 1, axis=0)))
            assert len(y) == row["frames"] * row["count"] and peak < 1, (path, peak)
            if row["count"] != 1:
                continue
            assert len(y) >= 10 * SR and rms(y[9 * SR : 10 * SR]) > 0.01, path
            if name.startswith("far"):
                continue  # Slow swells deliberately omit the crack.
            attack = SR // 20
            crest = int(0.3 * SR)
            jump = 20 * np.log10(rms(y[attack : attack * 2]) / rms(y[:attack]))
            rise = 20 * np.log10(rms(y[:crest]) / rms(y[crest : SR * 3 // 2]))
            energy = np.mean(y[: 4 * SR].reshape(200, -1) ** 2, axis=1)
            fall = -min(np.diff(10 * np.log10(energy[3:])))
            print(
                path.name,
                "jump, crest, worst 20 ms drop",
                np.round([jump, rise, fall], 2),
            )
            assert jump >= 18 and 3 <= rise <= 6 and fall <= 6, path


if __name__ == "__main__":
    if sys.argv[1:] == ["verify"]:
        verify(json.loads((OUT / "bank.json").read_text()))
    elif sys.argv[1:] == ["publish"]:
        OUT.mkdir(parents=True, exist_ok=True)
        masters = {name: WORK / "masters" / f"{name}.wav" for name in CLIPS}
        for name, path in masters.items():
            assert publish.pin(path) == CLIPS[name]["master"], path
        bank = {name: encode(name, master) for name, master in masters.items()}
        verify(bank)
        (OUT / "bank.json").write_text(json.dumps(bank, indent=2) + "\n")
        publish.pack("lightning", REVISION)
    else:
        raise SystemExit("lightning.py verify | publish")
