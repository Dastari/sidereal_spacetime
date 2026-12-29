"""Rebuild the listening pilot. Sound originals in $SIDEREAL_SOUND_WORK/takes, approved banks in place."""
import json
import subprocess
from pathlib import Path

import numpy as np
import soundfile as sf

import publish
from kit import SR, WORK, db, fade, hp, loud, lp, load, path

# Equal slices, 10 ms before and 20 ms after each contact. Answer takes 0..3 are soft.
# Times locate the first transient in each original, not the model's requested timeline.
PEAKS = {
    "casting": [0.31, 1.43, 2.79, 4, 5.28, 6.65, 7.95, 9.19],
    "cloth": [0.54, 2.76, 5.45, 8.01],
    "ceramic": [0.18, 1.38, 2.72, 4.02, 5.3, 6.68, 7.92, 9.21],
    "board": [0.36, 2.68, 5.3, 7.47],
    "rock": [0.26, 1.42, 2.67, 4.07, 4.97, 6.65, 7.93, 9.23],
    "ice": [0.18, 2.69, 5.27, 6.68],
    "leaf": [0.48, 1.49, 2.74, 4.07, 5.31, 6.55, 7.92, 9.22],
    "body": [1.41, 4.06, 6.53, 9.15],
    "bare": [0.27, 1.42, 2.78, 4.09, 5.25, 6.63],
    "tool": [0.1, 1.4, 2.64, 3.96, 5.28, 6.53],
    "loose": [0.32, 1.36, 2.8, 3.97, 5.34, 6.51, 7.83, 9.21],

    "bolt": [.24, 1.94, 3.90, 5.82],
    "box": [.38, 2.76, 5.39, 7.91],
    "deck": [.30, 1.48, 2.71, 4.01, 5.25, 6.67, 7.91, 9.26],
    "mesh": [.30, 1.44, 2.75, 3.95, 5.26, 6.63, 7.96, 9.13],
    "plastic": [.18, 1.4, 2.73, 3.96, 5.31, 6.86, 7.86, 9.18],
    "rubber": [.13, 1.41, 2.68, 4.02, 5.29, 6.58, 7.91, 8.85],
    "carpet": [.24, 1.39, 2.71, 3.92, 5.32, 6.78, 7.99, 9.18],
    "pane": [.24, 1.39, 2.65, 3.93, 5.3, 6.64, 7.87, 9.20],
    "crystal": [1.65, 4.86, 7.83],
    "squeak": [.22, 1.77, 3.29, 4.94, 6.35, 8.01],
    "wet": [.30, 2.75, 5.29, 7.92],
    "puddle": [.19, 7.72],
}
APPROVED = {
    "sole": "ship/r003/step",
    "pile": "ship/r003/soft-carpet",
    "magnet": "ship/r002/magboot",
    "latch": "ship/r003/engine-switch",
    "round": "weapons/r002/impact.ballistic.metal",
    "energy": "weapons/r002/impact.laser.armor",
    "bone": "weapons/r002/impact.ballistic.body",
    "chips": "weapons/r002/impact.ballistic.glass",
    "cloth_hit": "weapons/r002/impact.ballistic.soft",
    "touchdown": "ship/r002/land",
    "jump": "ship/r003/vault",
    "hull": "ship/r003/hull-hit",
    "bars": "ship/r002/grating",
}
HERE = Path(__file__).parent
ledger = json.loads((HERE / "contacts-r001.json").read_text())
clips = {}
for name, peaks in PEAKS.items():
    file = WORK / "takes" / (name + ".wav")
    assert publish.pin(file)["sha256"] == ledger[name]["sha256"]
    x, sr = sf.read(file, always_2d=True)
    assert sr == SR
    clips[name] = [x[round((t-.09)*SR):round((t+.84)*SR)].mean(1) for t in peaks]
for name, key in APPROVED.items():
    file = publish.ROOT / "apps/client/public/audio" / (key + ".opus")
    row = json.loads(file.with_name("bank.json").read_text())[file.stem]
    assert publish.pin(file) == row["opus"]
    b = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(file), "-ac", "1", "-f", "f32le", "-"])
    clips[name] = np.frombuffer(b, np.float32).reshape(row["count"], -1)
clips["wet"].extend(clips["puddle"])

# The floor's frame under the plate and the second, smaller bounce of a dropped tool.
originals = {row["id"]: row for row in json.loads((HERE / "sources.json").read_text())}
for name, source, cuts in (
    ("frame", "696374", [1.14, 2.19, 3.24, 4.45, 5.68, 6.8, 8.13, 9.46]),
    ("tools", "487084", [.78, 1.04, 2.54, 18.36]),
):
    assert publish.pin(path(source))["sha256"] == originals[source]["sha256"]
    x = load(source)
    clips[name] = [x[round(t*SR):round((t+.7)*SR)] for t in cuts]


def level(x, target):
    return x * db(target - loud(np.pad(x, (0, SR // 2))))


def layer(name, i, length, top):
    takes = clips[name]
    x = takes[i % len(takes)]
    start = max(0, np.argmax(np.abs(x) > .055*np.max(np.abs(x))) - 96)
    y = x[start:start+length]
    return fade(lp(hp(np.pad(y, (0, length-len(y))), 36), top), .001, length/SR*.28)


publish.REVISION = "r001"
folder = publish.folder("contacts")
folder.mkdir(parents=True, exist_ok=True)
out = WORK / "out/contacts"
out.mkdir(parents=True, exist_ok=True)
bank = {}


def render(name, source, ms, target, top=16000, extra=None, trim=-6):
    takes = []
    # Four sparse sessions use separate companion transients on each cut.
    for i in range(8 if source in ("board", "cloth", "ice", "body") else len(clips[source])):
        length = ms * 48
        y = layer(source, i, length, top)
        if extra:
            detail = layer(extra, i, length, 14500)
            if extra == "chips":
                detail = hp(detail, 2400)
            if source in ("board", "cloth", "ice", "body"):
                # A tap leaves more of the material audible than a forceful strike.
                if i < 4:
                    detail = lp(detail, 3500)
                    y = lp(y, 5500)
            # Friction and movement of the pile follow compression, just behind the initial tap.
            if extra == "pile":
                detail = np.pad(detail[:-2400], (2400, 0))
            if extra == "tools":
                detail = np.pad(fade(detail[:6000], .001, .018), (3840, length-9840))
            y = level(y, target) + level(detail, target+trim)
        y = level(y, target)
        takes.append(np.pad(y / max(1, np.max(np.abs(y))/.87), (480, 960)))
    sf.write(out/(name+".wav"), np.concatenate(takes), SR, subtype="PCM_24")
    bank[name] = publish.encode(("contacts", name), count=len(takes))[1]


render("boot", "sole", 208, -30, 6700)
render("clamp", "magnet", 185, -28, 9200, "latch", -4)
render("release", "latch", 130, -33, 11000)
render("bullet", "round", 166, -23)
render("small", "bolt", 220, -28, 16000, "tools", -5)
render("crate", "box", 240, -24)
render("plate", "deck", 610, -27, 11500, "frame", 1)
render("grating", "mesh", 530, -29, 14500, "bars", -5)
render("panel", "plastic", 310, -29)
render("rubber", "rubber", 295, -29, 3900, "bare", -6)
render("carpet", "carpet", 375, -29, 2500, "pile", 5)
render("glass", "pane", 355, -27, 13000, "chips", -10)
render("splash", "wet", 465, -29)
render("casting", "casting", 360, -27, 12500, "frame", -4)
render("cloth", "cloth", 270, -31, 7100, "cloth_hit", -2)
render("ceramic", "ceramic", 255, -28, 14500, "casting", -6)
render("board", "board", 255, -27, 9000, "deck", -4)
render("rock", "rock", 270, -27, 13500, "bone", -5)
render("ice", "ice", 270, -28, 14500, "chips", -3)
render("leaf", "leaf", 335, -28, 14500)
render("body", "body", 265, -29, 8500, "bone", -3)
render("bare", "bare", 155, -31)
render("tool", "tool", 148, -27, 14500, "bolt", -6)
render("energy", "energy", 184, -23)
render("hull", "hull", 218, -23)
render("run", "sole", 151, -27, 10500, "touchdown", -4)
render("landing", "touchdown", 230, -25, 13500, "sole", -3)
render("vault", "jump", 202, -29, 11500, "bare", -4)
render("rattle", "loose", 283, -30)
(folder/"bank.json").write_text(json.dumps(bank, indent=2, sort_keys=True)+"\n")
publish.pack("contacts", "r001")
for ext in ("opus", "mp3"):
    print(ext, sum(row[ext]["bytes"] for row in bank.values()))
print("PCM", sum(4 * row["count"] * row["frames"] for row in bank.values()))
