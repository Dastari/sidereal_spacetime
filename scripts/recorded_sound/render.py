"""Render clips to WORK/out/<bank>/<name>.wav with the takes joined as the player expects them.

usage: render.py weapons|ship [name or prefix ...]
"""
import importlib
import json
import sys
import time
from multiprocessing import Pool

import soundfile as sf

import kit
from kit import *

LEVELS = json.loads((Path(__file__).parent / "levels.json").read_text())
LEAD, AFTER = 480, 960  # silence before and after each take; the player skips it


def sprite(parts):
    """Equal slices: 10 ms guard, take, at least 20 ms guard."""
    n = LEAD + AFTER + max(len(p) for p in parts)
    n += -n % 48
    y = np.zeros((n * len(parts),) + parts[0].shape[1:])
    for k, p in enumerate(parts):
        y[k * n + LEAD : k * n + LEAD + len(p)] = p
    return y


def weapon(name):
    import weapons as w
    rnd = np.random.default_rng(len(name) * 7919 + sum(map(ord, name)))
    target = LEVELS["weapons"][name]
    peak = 0.86 if name.split(".")[0] in ("ballistic", "laser", "plasma", "legend", "blast") else 0.75
    raw = [w.take(name, k) for k in range(5)]
    dry = [finish(carry(x), target + rnd.uniform(-0.6, 0.6), mono=True, ceil=peak, fo=0.002 if name.endswith("charge") or name == "spin" else 0.05) for x in raw]
    out = {name: sprite(dry)}
    if name in w.SHOTS:
        t = LEVELS["weapons"][name + ".room"]
        out[name + ".room"] = sprite([finish(w.tail(name, k, dry[k]), t + 1.5 * k, 1.05, ceil=0.5, fo=0.3) for k in (0, 1)])
    return out


def ship(name):
    return importlib.import_module("station").clip(name, LEVELS["ship"][name], sprite)


def job(a):
    bank, name = a
    kit.USED.clear()
    t = time.time()
    try:
        out = dict(weapons=weapon, ship=ship)[bank](name)
    except Exception as e:
        return name, None, f"{type(e).__name__}: {e} line {e.__traceback__.tb_next and e.__traceback__.tb_next.tb_lineno}"
    d = kit.WORK / "out" / bank
    d.mkdir(parents=True, exist_ok=True)
    used = sorted(kit.USED)
    for n, y in out.items():
        sf.write(d / f"{n}.wav", y, SR, "PCM_24")
        (d / f"{n}.json").write_text(json.dumps(dict(sources=used, seconds=round(len(y) / SR, 4), channels=1 if y.ndim == 1 else y.shape[1], peak=round(float(np.abs(y).max()), 3))))
    return name, len(used), round(time.time() - t, 1)


if __name__ == "__main__":
    bank, *want = sys.argv[1:]
    names = [n for n in LEVELS[bank] if not n.endswith(".room") and (not want or any(n == x or n.startswith(x + ".") for x in want))]
    bad = 0
    with Pool(int(os.environ.get("JOBS", "3")), maxtasksperchild=6) as p:
        for name, n, t in p.imap_unordered(job, [(bank, n) for n in names], chunksize=1):
            bad += n is None
            print("FAILED" if n is None else "ok", name, n, t, flush=True)
    sys.exit(bad > 0)
