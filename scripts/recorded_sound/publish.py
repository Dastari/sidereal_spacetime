"""Encode rendered clips for the browser, write the manifests, and pack the CI copies of the LFS objects.

usage: publish.py encode weapons|ship [name ...]   publish.py pack weapons|ship   publish.py catalogue
       publish.py effects [r010|r011|r012|r013|r014|r015]  (default r010)
       publish.py stars  (rebuild the approved furnace, stellar and shield recordings in r009)
       publish.py storm  (render and publish the dark field in r008)
       publish.py gates  (refresh the two charge recordings in the jump entry bank)
"""
import hashlib
import json
import subprocess
import sys
import tarfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import soundfile as sf

from kit import SR, WORK

ROOT = Path(__file__).resolve().parents[2]
REVISION = "r002"
HERE = Path(__file__).parent


def folder(bank):
    return ROOT / "apps/client/public/audio" / bank / REVISION


def pin(path):
    return dict(sha256=hashlib.sha256(path.read_bytes()).hexdigest(), bytes=path.stat().st_size)


def takes(bank, name):
    if bank == "weapons":
        return 2 if name.endswith(".room") else 5
    import station as ship
    return ship.EVENTS[name][1] if name in ship.EVENTS else 1


def encode(job, *, count=None):
    bank, name = job
    wav = WORK / "out" / bank / f"{name}.wav"
    info = sf.info(wav)
    if count is None:
        count = takes(bank, name)
    assert info.samplerate == SR and info.frames % count == 0, name
    rate = 96 if info.channels == 2 else 56 if bank == "ship" and info.duration > 16 else 72
    row = dict(count=count, frames=info.frames // count, channels=info.channels)
    for ext, codec, kbit in (("opus", "libopus", rate), ("mp3", "libmp3lame", rate + 8 if rate != 72 else 80)):
        path = folder(bank) / f"{name}.{ext}"
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(wav), "-map_metadata", "-1", "-c:a", codec, "-b:a", f"{kbit}k", "-threads", "1", "-fflags", "+bitexact", "-flags:a", "+bitexact", str(path)], check=True)
        row[ext] = pin(path)
    return name, row


def pack(bank, revision=REVISION):
    """CI cannot use the LFS allowance, so it reads the same objects from this archive."""
    file = ROOT / f"assets/ci/recorded-{bank}-{revision}-lfs.tar.xz"
    objects = {pin(f)["sha256"]: f for f in folder(bank).with_name(revision).iterdir() if f.suffix in (".opus", ".mp3")}
    with tarfile.open(file, "w:xz", preset=1) as tar:
        for oid, path in sorted(objects.items()):
            member = tarfile.TarInfo("objects/" + oid)
            member.size = path.stat().st_size
            with path.open("rb") as f:
                tar.addfile(member, f)
    pins = ROOT / "assets/ci/lfs-objects-r001.json"
    data = json.loads(pins.read_text())
    rel = str(file.relative_to(ROOT))
    row = dict(path=rel, **pin(file), objects=[pin(f) for _, f in sorted(objects.items())])
    rows = data.setdefault("supplements", [])  # keep the place of each archive, so two branches rarely collide
    at = next((n for n, r in enumerate(rows) if r["path"] == rel), len(rows))
    if revision in ("r004", "r008", "r009", "r010", "r011", "r012", "r013", "r014", "r015") and at == len(rows):
        # Keep the sound revisions together, independent of music packs.
        previous = f"r{int(revision[1:])-1:03}"
        after = next((i + 1 for i, r in enumerate(rows) if r["path"] == f"assets/ci/recorded-ship-{previous}-lfs.tar.xz"), at)
        rows.insert(after, row)
    else:
        rows[at : at + 1] = [row]
    pins.write_text(json.dumps(data, indent=2) + "\n")
    print(rel, file.stat().st_size, len(objects), "objects")


def catalogue():
    import station as ship
    out = ROOT / "packages/render/src/ship-sound-catalogue.ts"
    selection = json.loads((HERE / "selection-r003.json").read_text())["clips"]
    additions = json.loads((folder("ship").with_name("r003") / "bank.json").read_text())
    work = json.loads((folder("ship").with_name("r004") / "bank.json").read_text())
    mining = json.loads((folder("ship").with_name("r005") / "bank.json").read_text())
    pressure = json.loads((folder("ship").with_name("r006") / "bank.json").read_text())
    action = json.loads((folder("ship").with_name("r007") / "bank.json").read_text())
    storm = json.loads((folder("ship").with_name("r008") / "bank.json").read_text())
    stars = json.loads((folder("ship").with_name("r009") / "bank.json").read_text())
    effects = json.loads((folder("ship").with_name("r010") / "bank.json").read_text())
    field = json.loads((folder("ship").with_name("r011") / "bank.json").read_text())
    environment = json.loads((folder("ship").with_name("r012") / "bank.json").read_text())
    handling = json.loads((folder("ship").with_name("r013") / "bank.json").read_text())
    soundscape = json.loads((folder("ship").with_name("r014") / "bank.json").read_text())
    flight = json.loads((folder("ship").with_name("r015") / "bank.json").read_text())
    notices = json.loads((folder("notices").with_name("r001") / "bank.json").read_text())
    counts = {k: v["count"] for k, v in mining.items()} | {k: v[1] for k, v in ship.EVENTS.items()}
    loops = set(ship.BEDS)
    for k, row in additions.items():
        if selection["ship/" + k]["loop"]:
            loops.add(k)
        else:
            counts[k] = row["count"]
    for k, row in work.items():
        if row["count"] == 1:
            loops.add(k)
        else:
            counts[k] = row["count"]
    loops.add("storm-bed")
    loops.update(stars.keys() - {"radiation-warning"})
    loops.update(k for k, row in (effects | field | environment | handling | soundscape | flight).items() if row["count"] == 1)
    bank = json.loads((folder("ship") / "bank.json").read_text()) | additions | work | mining | pressure | notices | action | storm | stars | effects | field | environment | handling | soundscape | flight
    lengths = {k: round(bank[k]["frames"] / SR - 2 * ship.GUARD, 4) for k in sorted(loops)}
    longer = {k: v for k, v in lengths.items() if v != ship.LOOP}
    counts.update({k: row["count"] for k, row in pressure.items() if k not in loops})
    counts.update({k: row["count"] for k, row in notices.items()})
    counts.update({k: row["count"] for k, row in action.items()})
    counts.update({k: row["count"] for k, row in storm.items() if k not in loops})
    counts["radiation-warning"] = stars["radiation-warning"]["count"]
    counts.update({k: row["count"] for k, row in (effects | field | environment | handling | soundscape | flight).items() if k not in loops})
    sizes = {key: [bank[key][ext]["bytes"] for ext in ("opus", "mp3")] for key in counts}
    # Each name appears once in the sign-in bundle. Keep the byte pairs and
    # take counts together even if the order of the source banks changes.
    sprites = {key: [counts[key], size] for key, size in sizes.items()}
    out.write_text(
        "// Generated by scripts/recorded_sound/publish.py catalogue\n/** Equal slices per sprite and file bytes (Opus, MP3). */\nconst sprites = " + json.dumps(sprites)
        + " as const;\nexport type ShipCue = keyof typeof sprites;\n"
        + "export const takes = {} as Record<ShipCue, number>;\n"
        + "export const cueBytes = {} as Record<ShipCue, readonly [number, number]>;\n"
        + "for (const key of Object.keys(sprites) as ShipCue[]) [takes[key], cueBytes[key]] = sprites[key];\n/** Default duration in seconds between the guards. */\nexport const LOOP_SECONDS = " + f"{ship.LOOP:g}" + ";\nexport const LOOP_GUARD = " + f"{ship.GUARD:g}"
        + ";\nexport type ShipLoop = " + " | ".join(json.dumps(k) for k in sorted(loops)) + ";\n"
        + "const periods: Partial<Record<ShipLoop, number>> = " + json.dumps(longer) + ";\n"
        + "export const loopSeconds = (key: ShipLoop) => periods[key] ?? LOOP_SECONDS;\n"
        + "export const flightSounds = new Set<string>(" + json.dumps(sorted(flight)) + ");\n"
        + "export const soundscapeSounds = new Set<string>(" + json.dumps(sorted(soundscape.keys() - flight.keys())) + ");\n"
        + "export const handlingSounds = new Set<string>(" + json.dumps(sorted(handling)) + ");\n"
        + "export const environmentSounds = new Set<string>(" + json.dumps(sorted(environment)) + ");\n"
        + "export const fieldSounds = new Set<string>(" + json.dumps(sorted(field)) + ");\n"
        + "export const equipmentSounds = new Set<string>(" + json.dumps(sorted(effects)) + ");\n"
        + "export const stellarSounds = new Set<string>(" + json.dumps(sorted(stars)) + ");\n"
        + "export const stormShipSounds = new Set<string>(" + json.dumps(sorted(storm)) + ");\n"
        + "export const actionShipSounds = new Set<string>(" + json.dumps(sorted(action)) + ");\n"
        + "export const workShipSounds = new Set<string>(" + json.dumps(sorted(work)) + ");\n"
        + "export const pressureShipSounds = new Set<string>(" + json.dumps(sorted(pressure)) + ");\n"
        + "export const miningShipSounds = new Set<string>(" + json.dumps(sorted(mining)) + ");\n"
        + "export const revisedShipSounds = new Set<string>(" + json.dumps(sorted(additions)) + ");\n"
        + "/** Whether the bank has this loop. One with a length of its own is in `periods`. */\n"
        + "export const hasLoop = (name: string): name is ShipLoop => Object.hasOwn(periods, name);\n"
    )
    subprocess.run([str(ROOT / "node_modules/.bin/prettier"), "--write", str(out)], check=True)


if __name__ == "__main__":
    what, *rest = sys.argv[1:]
    if what == "catalogue":
        catalogue()
    elif what in ("stars", "effects"):
        if what == "stars":
            import stars
            counts = dict.fromkeys(stars.render(), 1)
            REVISION = "r009"
        else:
            import effects
            REVISION = rest[0] if rest else "r010"
            if REVISION not in ("r010", "r011", "r012", "r013", "r014", "r015"):
                raise ValueError(REVISION)
            counts = {k: len(row["takes"]) for k, row in effects.render(REVISION).items()}
        folder("ship").mkdir(exist_ok=True, parents=True)
        rows = dict(encode(("ship", name), count=count) for name, count in counts.items())
        (folder("ship") / "bank.json").write_text(json.dumps(rows, indent=2, sort_keys=True) + "\n")
        pack("ship", REVISION)
        REVISION = "r002"
        catalogue()
    elif what == "storm":
        from storm import CLIPS, render
        render()
        REVISION = "r008"
        folder("ship").mkdir(exist_ok=True, parents=True)
        rows = dict(encode(("ship", name), count=len(clips)) for name, (_, _, clips) in CLIPS.items())
        (folder("ship") / "bank.json").write_text(json.dumps(rows, indent=2, sort_keys=True) + "\n")
        pack("ship", REVISION)
        REVISION = "r002"
        catalogue()
    elif what == "gates":
        import jump
        REVISION = "r003"
        d = folder("ship")
        d.mkdir(exist_ok=True, parents=True)
        out = WORK / "out" / "ship"
        out.mkdir(exist_ok=True, parents=True)
        for name, duration in jump.CHARGES.items():
            sf.write(out / (name + ".wav"), jump.charge_recording(duration), SR, subtype="PCM_24")
        manifest = d / "bank.json"
        rows = json.loads(manifest.read_text())
        rows.update(encode(("ship", name)) for name in jump.CHARGES)
        manifest.write_text(json.dumps(rows, indent=2, sort_keys=True) + "\n")
        pack("ship", REVISION)
    elif what == "pack":
        pack(*rest)
    else:
        bank, *want = rest
        d = folder(bank)
        d.mkdir(parents=True, exist_ok=True)
        manifest = d / "bank.json"
        rows = json.loads(manifest.read_text()) if manifest.exists() else {}
        names = sorted(f.stem for f in (WORK / "out" / bank).glob("*.wav") if not want or f.stem in want)
        with ThreadPoolExecutor(3) as p:
            rows |= dict(p.map(encode, [(bank, n) for n in names]))
        manifest.write_text(json.dumps(dict(sorted(rows.items())), indent=2) + "\n")
        pcm = sum(r["count"] * r["frames"] * r["channels"] * 4 for r in rows.values())
        print(bank, len(rows), "clips;", *(f"{e} {sum(r[e]['bytes'] for r in rows.values())}" for e in ("opus", "mp3")), "decoded at 48 kHz", pcm)
