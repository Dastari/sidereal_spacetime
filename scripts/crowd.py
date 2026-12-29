"""One fresh server per runner. No target argument, reusable data or live publish."""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import sys

import dev
from smoke_groups import private_smoke_server, _publish_group_database, _smoke_env_for_url


# Only the throwaway build gets this operator command. Skip walking to 200 helms
# during setup. Seat, power, control and every measured input use real reducers.
PREPARE = """
import { requireShipOperator as crowdOperator } from "./ship-operator";
import { saveShipMotion as parkCrowd } from "./ship-place";
import { spatialCell as crowdCell } from "@sidereal/sim/spatial-cells";
import { rockInCircle as crowdRock } from "./asteroid-fields";
import { applySystemFields as crowdFields } from "./system-fields";
import { liveMap as crowdMap } from "./developer-draft-system";
import { MAPPED_FIELDS as CROWD_FIELDS } from "@sidereal/content/mapped-fields";
/** Something to shoot with for a fight that lasts the whole minute. */
export const crowdArm = db.reducer(
  { ids: t.array(t.string()), definitionId: t.string() },
  (ctx, { ids, definitionId }) => {
    crowdOperator(ctx);
    for (const id of ids) {
      const held = [...ctx.db.inventoryItem.by_character.filter(id)].find((i) => i.equipmentSlot === "hand");
      if (held) {
        ctx.db.inventoryItem.id.update({ ...held, definitionId });
        ctx.db.inventoryItemPin.itemId.delete(held.id);
        ctx.db.weaponEnergy.itemId.delete(held.id);
      } else
        ctx.db.inventoryItem.insert({ id: ctx.newUuidV4().toString(), characterId: id, definitionId, containerId: "", equipmentSlot: "hand", x: 0, y: 0, rotated: false, quantity: 1, grade: 1 });
      const now = ctx.timestamp.microsSinceUnixEpoch;
      ctx.db.characterVitals.characterId.delete(id);
      ctx.db.characterVitals.insert({ characterId: id, health: 1e6, maxHealth: 1e6, state: "active", lastDamageMicros: 0n, downedUntilMicros: 0n, checkpointMicros: now, hitSequence: 0n, lastHitDamage: 0 });
    }
  },
);
/** All ships in one ring between the rocks of a field, noses to the middle, with rounds enough. */
export const crowdRing = db.reducer(
  { ids: t.array(t.string()), localX: t.f64(), localY: t.f64() },
  (ctx, { ids, localX, localY }) => {
    crowdOperator(ctx);
    const actors = ids.map((id) => ctx.db.character.id.find(id)!),
      { systemId } = shipMotionOf(ctx.db, actors[0]!.shipId)!,
      { key, station } = CROWD_FIELDS.find((f) => f.systemId === systemId)!;
    // The field lies around its station; without one in this world it lies around this place.
    if (station && !ctx.db.stationPlanHost.stationId.find(station)) throw new SenderError("Station needed: " + station);
    crowdFields(ctx, { operationId: "crowd-field", system: key, dryRun: false, expectedRevision: crowdMap(ctx, systemId).revision });
    const host = ctx.db.stationPlanHost.stationId.find(station!)!, R = 110;
    const spots = (x: number, y: number) => ids.map((_, i) => {
      const a = (i / ids.length) * 2 * Math.PI;
      return { x: x + R * Math.cos(a), y: y + R * Math.sin(a), heading: Math.atan2(Math.cos(a), -Math.sin(a)) };
    });
    for (let k = 0; k < 400; k++) {
      const a = -1.4 + (k % 40) * 0.03, r = 1500 + Math.floor(k / 40) * 80,
        ring = spots(Math.round(host.x + r * Math.cos(a)), Math.round(host.y + r * Math.sin(a)));
      if (ring.some((s) => crowdRock(ctx.db, systemId, s, 32))) continue;
      actors.forEach((actor, i) => {
        const { cellX, cellY } = crowdCell(ring[i]!);
        parkCrowd(ctx.db, { ...shipMotionOf(ctx.db, actor.shipId)!, ...ring[i]!, vx: 0, vy: 0, omega: 0, cellX: BigInt(cellX), cellY: BigInt(cellY) });
        saveCharacter(ctx, { ...actor, localX, localY });
        ctx.db.shipAmmoTest.insert({ shipId: actor.shipId, characterId: actor.id, enabled: true });
      });
      return;
    }
    throw new SenderError("No room for the ring");
  },
);
export const crowdPrepare = db.reducer(
  { ids: t.array(t.string()), localX: t.f64(), localY: t.f64() },
  (ctx, { ids, localX, localY }) => {
    crowdOperator(ctx);
    ids.forEach((id, index) => {
      const actor = ctx.db.character.id.find(id)!;
      const motion = shipMotionOf(ctx.db, actor.shipId)!;
      // Every other row starts one metre short of an area border.
      const x = 100000 + (index % 15) * 1500, y = 99999 + Math.floor(index / 15) * 1500;
      const { cellX, cellY } = crowdCell({x, y});
      parkCrowd(ctx.db, {...motion, x, y, vx:0, vy:0, heading:0, omega:0, cellX:BigInt(cellX), cellY:BigInt(cellY)});
      saveCharacter(ctx, {...actor, localX, localY});
    });
  },
);
"""

# A fight has to last the whole minute, so in this build nobody runs dry and ships take longer to break.
FIGHT = [
    ("packages/world/src/combat.ts", "const free = shotsAreFree(ctx, actor.id);", "const free = true;"),
    ("packages/sim/src/ship-fight.ts", "shieldShare: 0.5,", "shieldShare: 0.1,"),
    ("packages/sim/src/ship-fight.ts", "partShare: 0.5,", "partShare: 0.1,"),
    ("packages/sim/src/ship-fight.ts", "vitalS: 20,", "vitalS: 600,"),
]


def build():
    edits = [("packages/world/src/index.ts", None, PREPARE), *(FIGHT if sys.argv[2] in ("hall", "battle") else [])]
    originals = {name: (dev.ROOT / name).read_text() for name, *_ in edits}
    try:
        for name, old, new in edits:
            text = (dev.ROOT / name).read_text()
            if old and text.count(old) != 1:
                raise SystemExit(f"Not once in {name}: {old}")
            (dev.ROOT / name).write_text(text.replace(old, new) if old else text + new)
        dev.run(["npm", "run", "world:build"])
    finally:
        for name, text in originals.items():
            (dev.ROOT / name).write_text(text)
    return (dev.ROOT / "packages/world/dist/bundle.js").read_text()


def diagnostics(bundle):
    def edit(a,b):
     nonlocal bundle
     assert bundle.count(a)==1,a
     bundle=bundle.replace(a,b)
    edit('function stepShipPower(ctx, sharedCaches) {','''
    const previousLoad = new Map();
    let many83Power;
    function stepShipPower(ctx, sharedCaches) {
     many83Power = { rest:0, active:0, selected:0, occupied:0, same:0, sameNetwork:0, unchanged:0, still:0, figures:0, steady:0 };
    ''')
    edit('const awakeCandidates = awakeMotions.flatMap','''many83Power.rest=admitted.length-awakeMotions.length;
    many83Power.active=awakeMotions.length;
    const awakeCandidates = awakeMotions.flatMap''')
    edit('const result = stepPower(loads, powerNetworks, [...installed.map','''const powerInputs = [...installed.map''')
    edit('}] : []]);\n\t\tlet devicesSteady = true;', '''}] : []];
    many83Power.selected++;
    let oldLoad=previousLoad.get(shipId);
    many83Power.occupied += !!station?.occupantId;
    const payload = JSON.stringify([loads,powerInputs]);
    if (oldLoad?.powerNetworks===powerNetworks) {
     many83Power.sameNetwork++;
     if(oldLoad.payload===payload)many83Power.same++;
    }
    previousLoad.set(shipId,{payload,powerNetworks});
    const result=stepPower(loads,powerNetworks,powerInputs);
    let devicesSteady = true;''')
    edit('const solveChanged = !previous || !sameSolve(previous, next);','''const solveChanged = !previous || !sameSolve(previous, next);
    many83Power.unchanged+=!solveChanged;
    many83Power.still+=!solveChanged&&!figuresChanged&&!chargeChanged;
    many83Power.figures+=!!figuresChanged;
    many83Power.steady+=devicesSteady;''')
    edit('const shipCountBeforeEconomy =','''console.info("many83_power "+JSON.stringify(many83Power));
    const shipCountBeforeEconomy =''')
    names='stepPower applyPropulsionLoad prepareShipPowerDevices compile savePowerMeter walkFor sweepStation stationDeckFrame withoutPenetratedObstacles walkDeckCircle settleOnWays syncStationSight syncSight'.split()
    for n in names:
     pattern='\nfunction '+n+'('
     assert bundle.count(pattern)==1,n
     wrapper=f'''\nlet calls_{n}=0;
    function {n}(...args) {{
     if(++calls_{n}%17)return actual_{n}(...args);
     console.time("many83_{n}");
     try{{ return actual_{n}(...args); }}
     finally{{console.timeEnd("many83_{n}");}}
    }}
    function actual_{n}('''
     bundle=bundle.replace(pattern,wrapper)
    return bundle

def summarize(logs, window):
    import collections, re, crowd_phases as c
    timer = re.compile(c.TIMER.pattern.replace("crowd_","many83_"))
    counts, times, hits=collections.Counter(),collections.Counter(),collections.Counter()
    for l in logs.splitlines():
        if "many83_" not in l: continue
        try: row=json.loads(l)
        except ValueError:continue
        if not window["start"]<=row["ts"]<window["end"]:continue
        message=row["message"]
        if message.startswith("many83_power "):
            counts.update(json.loads(message.split(" ",1)[1]))
            counts["steps"]+=1
        elif found:=timer.search(message):
            name, value, unit=found.groups()
            hits[name]+=1
            times[name]+=float(value)*c.SCALE_MS[unit]
    print("COUNTS",json.dumps(counts))
    print("SAMPLES",json.dumps(hits))
    print("COST",json.dumps({name:round(t*17/counts["steps"],4) for name,t in times.items()}))

def play(bundle, title):
    """One minute with a new server and a new world."""
    profile = os.environ.get("CROWD_PHASES") == "true"
    paths = os.environ.get("CROWD_PATHS") == "true"
    env = dict(os.environ, CROWD_CLOCK_HZ=str(os.sysconf("SC_CLK_TCK")), CROWD_SIDE=title)

    def started(pid):
        env["CROWD_SERVER_PID"] = str(pid)

    with TemporaryDirectory() as work, private_smoke_server(dev, host="127.0.0.1", on_started=started) as url:
        module = Path(work) / "world.js"
        if profile or paths:
            from crowd_phases import instrument, report
            bundle = instrument(bundle, paths)
        module.write_text(bundle)
        env["CROWD_WINDOWS"] = str(Path(work) / "windows.jsonl")
        database = "crowd-smoke"
        _publish_group_database(dev, database, url, reset=False, env=_smoke_env_for_url(dev, url),
                                module=module)
        dev.run(["node_modules/.bin/tsx", "scripts/crowd.ts", *sys.argv[1:]],
                env=dict(env, SIDEREAL_SMOKE_URL=url, SIDEREAL_SMOKE_DATABASE=database))
        windows = [json.loads(line) for line in Path(env["CROWD_WINDOWS"]).read_text().splitlines()]
        if profile or paths:
            logs = dev.run(dev.CLI + ["logs", "--server", url, "--format", "json", "--no-config", database],
                           stdout=subprocess.PIPE, text=True)
            summarize(logs.stdout, windows[0])
            report(logs.stdout, windows)
        return windows


def take(ref):
    """The game code of this commit, and only of this commit. The benchmark itself stays the new one."""
    dev.run(["git", "restore", "--source", ref, "--staged", "--worktree", "packages"])


# What a pair is judged by, and the digits to show.
JUDGED = {"hz": 1, "medianGapMs": 0, "lateGapMs": 0, "pauseMs": 0, "inputP95Ms": 0, "stepMs": 1, "stepOwnMs": 1, "viewMs": 1, "serverCpuMs": 1}


def pair(base):
    """Old, new, new, old on this one machine, so the processor and a drift of it count for both alike."""
    dev.run(["git", "fetch", "--no-tags", "--depth=1", "origin", base])
    old = subprocess.check_output(["git", "rev-parse", "FETCH_HEAD"], cwd=dev.ROOT, text=True).strip()
    new = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=dev.ROOT, text=True).strip()
    bundles = {}
    for ref in (old, new):
        take(ref)
        bundles[ref] = build()
    told = []
    for side, ref in (("old", old), ("new", new), ("new", new), ("old", old)):
        take(ref)
        for window in play(bundles[ref], side):
            row = {"side": side, "commit": ref[:10], **{key: round(window[key], digits) for key, digits in JUDGED.items()}}
            print("PAIR", json.dumps(row), flush=True)
            told.append(row)
    keys = list(told[0])
    lines = [keys, ["---"] * len(keys), *([str(row[key]) for key in keys] for row in told)]
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as out:
        out.write(f"\n### {headline(told)}\n\n" + "".join("| " + " | ".join(line) + " |\n" for line in lines))


    os.environ["CROWD_PHASES"]="true"
    play(diagnostics(bundles[old]), "diagnostics")

def headline(told):
    mean = {side: sum(row["hz"] for row in told if row["side"] == side) / 2 for side in ("old", "new")}
    return f"{sys.argv[1]} in {sys.argv[2]}: {mean['old']:.1f} steps per second before, {mean['new']:.1f} after, on one machine"


def main():
    if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
        raise SystemExit("Requires a GitHub-hosted runner")
    dev.require_development()
    if base := os.environ.get("CROWD_BASE"):
        pair(base)
    else:
        play(build(), "new")


if __name__ == "__main__":
    main()
