"""What is solid in every piece, for the check of the layout (clash.py), and cables that end in the air.

blender -b --factory-startup -noaudio -P solids.py -- [--only text,text (only these are measured again)] [--jobs 4] [--check]
Only pieces that stand in a room of a station are measured, and all of the groups in CHECKED.
solids.json has a list of boxes for each piece: middle, half size, and the X and Y axis if it is turned. Metres."""

import json
import subprocess
import sys
import tempfile
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True

import cabin, cargo, control, counters, displays, goods, green, habitat, living, machines, plant_hall, seating, security, works, refit, showroom, gantry, crane, junk, den, arena, halls  # noqa: E402,E401,F401
from forms import FITTINGS, lowered  # noqa: E402
from mathutils import Vector  # noqa: E402

OUT = HERE / "solids.json"
LEAST = 0.05  # a part that is smaller than this in all directions is a bolt
HELD = 0.06  # so near must the end of a cable be to what holds it
CABLE = 0.05  # thicker ones are pipes, which end in a flange of their own
CHECKED = ("den", "junk")  # groups whose cables must be held


def row(body, of):
    middle, half, x, y = body
    flat = all(max(abs(v) for v in axis) > 0.9999 for axis in (x, y))
    if flat:  # upright: only sizes
        z = x.cross(y)
        half = [sum(abs(a[i]) * h for a, h in zip((x, y, z), half)) for i in range(3)]
    z0, z1 = middle.z - half[2], middle.z + half[2]
    if of and flat:
        z0, z1 = of(z0)[0], of(z1)[0]
        middle, half = Vector((middle.x, middle.y, (z0 + z1) / 2)), [*half[:2], (z1 - z0) / 2]
    out = [*middle, *half] + ([] if flat else [*x, *y])
    return [round(v, 3) + 0.0 for v in out]


def inside(point, body, grow):
    middle, half, x, y = body
    d = point - middle
    return all(abs(d.dot(a)) < h + grow for a, h in zip((x, y, x.cross(y)), half))


def loose(p):
    """Ends of cables that nothing holds: no box, no hook, no other cable, not the floor and not the wall behind."""
    back = max((v.y for v in p.verts), default=0)
    for radius, first, last, own in p.cables:
        for end in (first, last) if radius < CABLE else ():
            held = any(i not in own and inside(end, b, HELD) for i, b in enumerate(p.bodies))
            if not held and end.z > 0.08 and end.y < back - 0.02:
                yield tuple(round(v, 2) for v in end)


def side_by_side(jobs):
    """The same measuring in several Blenders, each with its share of the pieces."""
    out, failed = {}, False
    with tempfile.TemporaryDirectory() as folder:
        files = [Path(folder) / f"{i}.json" for i in range(jobs)]
        runs = [subprocess.Popen([bpy.app.binary_path, "-b", "--factory-startup", "-noaudio", "-t", "1", "--python-exit-code", "1", "-P", __file__, "--", "--share", f"{i}/{jobs}", "--to", str(f)],
                                 stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) for i, f in enumerate(files)]
        for run, file in zip(runs, files):
            said = run.communicate()[0]
            failed |= run.returncode != 0
            print("\n".join(line for line in said.splitlines() if line.startswith(("LOOSE", "Traceback", "  File")) or "Error" in line))
            if file.exists():
                out.update(json.loads(file.read_text()))
    return out, failed


def used():
    rooms = [json.loads(f.read_text())["rooms"] for f in (HERE.parents[2] / "packages/content/src").glob("station-*-furnish.v1.json")]
    return {row[0] for of in rooms for rows in of.values() for row in rows}


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :]
    value = lambda key: next((argv[i + 1] for i, a in enumerate(argv) if a == key), "")
    only, share = [t for t in value("--only").split(",") if t], value("--share")
    if value("--jobs"):
        out, bad = side_by_side(int(value("--jobs")))
        return finish(out, bad, "--check" in argv)
    out, bad, stand = {}, 0, used()
    names = sorted(n for n, make in FITTINGS.items() if n in stand or make.group in CHECKED)
    if share:
        i, n = map(int, share.split("/"))
        names = names[i::n]
    for name in names:
        make = FITTINGS[name]
        if only and not any(t in name for t in only):
            continue
        p = make(0)
        rows = [row(b, lowered(name)) for b in p.bodies if max(b[1]) > LEAST]
        out[name] = [r for i, r in enumerate(rows) if r not in rows[:i]]
        if make.group in CHECKED:
            for end in loose(p):
                bad += 1
                print("LOOSE END", name, end)
    if value("--to"):
        Path(value("--to")).write_text(json.dumps(out))
    elif only:  # the rest stays as it was
        finish({**json.loads(OUT.read_text()), **out}, 0, False)
    else:
        finish(out, 0, "--check" in argv)
    if bad:
        sys.exit(1)


def finish(out, bad, check):
    text = "{\n" + ",\n".join(f'  "{k}": {json.dumps(v, separators=(",", ":"))}' for k, v in sorted(out.items())) + "\n}\n"
    if check and OUT.read_text() != text:
        raise SystemExit("solids.json does not match the pieces: run solids.py")
    if not check and out:
        OUT.write_text(text)
    print("SOLIDS", len(out), "pieces", sum(map(len, out.values())), "parts")
    if bad:
        sys.exit(1)


main()
