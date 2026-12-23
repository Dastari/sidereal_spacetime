"""Leave out of the crew animation file what never moves (#625).

python3 scripts/art_library/slim_crew_anims.py [--check]

Reads the pinned refit animations and writes them as a revision of their own. A track that equals the rest pose all the way
is dropped; the client knows the rest pose from the same file (crew-clip-rest.ts). A track that holds one other value keeps
one key. Every key that is left is byte for byte the authored one. Each clip keeps one track over its full length, because the
length of a clip is read from its keys.

A second, small file holds only the clips a body can need in its first picture. The client loads that one first and the whole
file after it.
"""
import argparse
import hashlib
import json
from pathlib import Path
import struct

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SOURCE = "refit-r002"
REVISION = "anims-r001"
FILE = "anim/crew-anims.glb"
FIRST_REVISION = "anims-r002"
FIRST_FILE = "anim/crew-anims-first.glb"
# Standing, walking and sitting, with empty hands or any weapon, and the two rests outside a ship.
FIRST = {"idle", "walk", "run", "sprint", "walk_back", "strafe_left", "strafe_right", "crouch_idle", "crouch_walk",
         "sit", "sit_idle", "ZeroG_Prone", "Maglock_Idle"}
FIRST_ARMED = (".idle_armed", ".walk_armed")
RUNTIME = ROOT / "assets/runtime/crew"
OUTPUT = ROOT / "packages/content/src/crew-anims.catalog.json"
WIDTH = {"SCALAR": 1, "VEC3": 3, "VEC4": 4, "MAT4": 16}
REST = {"translation": [0, 0, 0], "scale": [1, 1, 1], "rotation": [0, 0, 0, 1]}
# Metres and shares for positions and scales, radians for turns. Far below a tenth of a millimetre at the end of a limb.
TOLERANCE = {"translation": 1e-5, "scale": 1e-5, "rotation": 1e-4}


def away(path, values, value):
    """How far the values get from one value."""
    values, value = values.astype("f8"), np.asarray(value, "f8")
    if path != "rotation":
        return np.abs(values - value).max()
    values = values / np.linalg.norm(values, axis=1, keepdims=True)
    value = value / np.linalg.norm(value)
    chord = np.minimum(np.linalg.norm(values - value, axis=1), np.linalg.norm(values + value, axis=1))
    return 4 * np.arcsin(np.clip(chord / 2, 0, 1)).max()


def is_first(name):
    return name in FIRST or name.endswith(FIRST_ARMED)


def slim(data, wanted=lambda name: True):
    size = struct.unpack_from("<I", data, 12)[0]
    doc, binary = json.loads(data[20:20 + size]), data[28 + size:]

    def read(index):
        a = doc["accessors"][index]
        view = doc["bufferViews"][a["bufferView"]]
        assert a["componentType"] == 5126 and "byteStride" not in view and "sparse" not in a
        width = WIDTH[a["type"]]
        start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
        return np.frombuffer(binary, "<f4", a["count"] * width, start).reshape(-1, width)

    out, accessors, views, shared = bytearray(), [], [], {}

    def write(values, kind, limits=False):
        raw = values.astype("<f4").tobytes()
        if (kind, raw) in shared:
            return shared[kind, raw]
        views.append({"buffer": 0, "byteLength": len(raw), "byteOffset": len(out)})
        out.extend(raw)
        entry = {"bufferView": len(views) - 1, "componentType": 5126, "count": len(values), "type": kind}
        if limits:
            entry |= {"min": [float(values.min())], "max": [float(values.max())]}
        accessors.append(entry)
        shared[kind, raw] = len(accessors) - 1
        return shared[kind, raw]

    counts = {"channels": 0, "kept": 0, "held": 0}
    animations = []
    for clip in filter(lambda clip: wanted(clip["name"]), doc["animations"]):
        end = max(float(read(s["input"])[-1, 0]) for s in clip["samplers"])
        rows = []
        for channel in clip["channels"]:
            sampler = clip["samplers"][channel["sampler"]]
            assert sampler.get("interpolation", "LINEAR") == "LINEAR"
            node, path = channel["target"]["node"], channel["target"]["path"]
            times, values = read(sampler["input"]), read(sampler["output"])
            assert times[0, 0] == 0 and abs(float(times[-1, 0]) - end) < 1e-6, clip["name"]
            rest = doc["nodes"][node].get(path, REST[path])
            still = away(path, values, values[0]) <= TOLERANCE[path]
            at_rest = away(path, values, rest) <= TOLERANCE[path]
            rows.append([node, path, times, values, still, at_rest])
        kept = [r for r in rows if not r[5]]
        if all(r[4] for r in kept):  # nothing moves: one full track carries the length
            carrier = next((r for r in kept or rows if r[1] == "rotation"), rows[0])
            carrier[4] = False
            if carrier not in kept:
                kept.append(carrier)
        channels, samplers = [], []
        for node, path, times, values, still, _ in kept:
            if still:
                times, values = times[:1], values[:1]
            channels.append({"sampler": len(samplers), "target": {"node": node, "path": path}})
            samplers.append({"input": write(times, "SCALAR", True),
                             "output": write(values, "VEC4" if path == "rotation" else "VEC3")})
            counts["held"] += int(still)
        counts["channels"] += len(rows)
        counts["kept"] += len(kept)
        animations.append({"channels": channels, "name": clip["name"], "samplers": samplers})
    skins = [dict(s) for s in doc["skins"]]
    for skin in skins:
        skin["inverseBindMatrices"] = write(read(skin["inverseBindMatrices"]), "MAT4")
    result = {k: v for k, v in doc.items() if k not in ("accessors", "bufferViews", "buffers")}
    result |= {"animations": animations, "skins": skins, "accessors": accessors, "bufferViews": views,
               "buffers": [{"byteLength": len(out)}]}
    text = json.dumps(result, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    return (struct.pack("<III", 0x46546C67, 2, 28 + len(text) + len(out)) + struct.pack("<II", len(text), 0x4E4F534A)
            + text + struct.pack("<II", len(out), 0x004E4942) + bytes(out)), counts


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="only compare with what is committed")
    check = parser.parse_args().check
    source = (RUNTIME / SOURCE / FILE).read_bytes()
    data, counts = slim(source)
    first, _ = slim(source, is_first)
    size = struct.unpack_from("<I", first, 12)[0]
    clips = [clip["name"] for clip in json.loads(first[20:20 + size])["animations"]]
    assert FIRST <= set(clips)
    catalog = json.dumps({
        "schema": "sidereal.crew-anims.v1",
        "revision": REVISION,
        "status": "the same poses as the source",
        "sourceRevision": SOURCE,
        "sourceSha256": hashlib.sha256(source).hexdigest(),
        "packs": {FILE: {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}},
        "counts": counts,
        "first": {"revision": FIRST_REVISION, "file": FIRST_FILE, "sha256": hashlib.sha256(first).hexdigest(),
                  "bytes": len(first), "clips": clips},
    }, indent=2) + "\n"
    targets = {RUNTIME / REVISION / FILE: data, RUNTIME / FIRST_REVISION / FIRST_FILE: first}
    if check:
        for target, made in targets.items():
            assert target.read_bytes() == made, f"{target.name} is not what this script makes"
        assert json.loads(OUTPUT.read_text()) == json.loads(catalog), "the catalogue is out of date"
    else:
        for target, made in targets.items():
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(made)
        OUTPUT.write_text(catalog)
    print(len(source), "->", len(data), counts, "first", len(first))


if __name__ == "__main__":
    main()
