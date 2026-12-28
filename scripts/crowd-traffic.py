"""One fresh server per runner. No target argument, reusable data or live publish."""
import json
import os
import re
from datetime import datetime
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
    edits = [("packages/world/src/index.ts", None, PREPARE), *(FIGHT if sys.argv[2] in ("hall", "battle", "traffic") else [])]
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


def marked(bundle):
    # The step, its views, following reducers and the next step all have
    # server log timestamps. Everything here stays in the disposable module.
    from crowd_phases import replace
    # Only the offset of the pass clock changes. All checks, lifetimes,
    # gameplay clocks and client subscription behavior stay in place.
    bundle = replace(bundle, 'const periodOf = (micros) => micros / PERIOD_MICROS;', '''
        let traceOffset;
        const periodOf = (micros) => {
          traceOffset ??= PERIOD_MICROS - (micros % PERIOD_MICROS / 1000000n) * 1000000n - 100000000n;
          return (micros + traceOffset) / PERIOD_MICROS;
        };''')
    if 'function advancePeriods(db, micros, seed)' in bundle:
        bundle = replace(bundle, 'stepStarts(micros, PERIOD_MICROS, -lead)', 'stepStarts(micros, PERIOD_MICROS, -lead - traceOffset)')
        bundle = replace(bundle, 'else if (row.period > old.period) db.areaPassSwitch.id.update(row);',
                         'else if (row.period > old.period) {console.info("trace rollover"); db.areaPassSwitch.id.update(row);}')
    else:
        bundle = replace(bundle, 'if (period > now.period) ctx.db.areaPassSwitch.id.update({',
                        'if (period > now.period) console.info("trace rollover"); if (period > now.period) ctx.db.areaPassSwitch.id.update({')
    bundle = replace(bundle, 'var hostBackend = {', '''
let traceViews = 0, traceReducers = 0, traceStep = false;
function traceView() {
    if (traceStep && traceViews++ % 128 === 0) console.info("trace v" + (traceViews - 1));
}
var hostBackend = {''')
    for signature in ['__call_view__(id, sender, argsBuf) {', '__call_view_anon__(id, argsBuf) {']:
        bundle = replace(bundle, signature, signature + ' traceView();')
    reducer = '__call_reducer__(reducerId, sender, connId, timestamp, argsBuf) {'
    bundle = replace(bundle, reducer, reducer + '''
        if (traceStep || traceReducers % 32 === 0) console.info("trace r" + traceReducers);
        traceStep = false;
        traceReducers++;
    ''')
    bundle = replace(bundle, 'trustShipParts();', '''
        console.info("trace start " + ctx.timestamp.microsSinceUnixEpoch + " " + traceReducers);
        traceViews = traceReducers = 0;
        traceStep = true;
        trustShipParts();''')
    for needle, name in [('stepShipPower(ctx, {', 'power'), ('stepStationEconomy(ctx, previous?.last);', 'economy'),
                         ('stepCaptains(ctx, previous?.last);', 'captains'),
                         ('const orders = autopilotStep(ctx, shipDocked)', 'ships'),
                         ('stepPirates(ctx, previous?.last);', 'npcs'), ('stepCrewSpots(ctx);', 'crew')]:
        bundle = replace(bundle, needle, f'console.info("trace {name}"); ' + needle)
    return replace(bundle, 'stepTrades(ctx);', 'stepTrades(ctx); console.info("trace finish");')


def gap_report(lines, window, process_samples, log):
    start, end = window["start"], window["end"]
    steps = []
    for line in lines.splitlines():
        if '"trace ' not in line:
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            continue
        tokens = row['message'].split()
        if tokens[1] == 'start':
            steps.append((int(tokens[2]), int(tokens[3]), []))
        if steps:
            steps[-1][2].append((row['ts'], tokens[1]))
    events = []
    if log.name == 'spacetimedb.log' and log.is_file():
        for line in log.read_text(errors='replace').splitlines():
            # Output only whitelisted categories and offsets, never server log text.
            token = re.search(r'snapshot|compaction|slow|blocked|delay|timeout|checkpoint|flush|commitlog|stalled', line, re.I)
            ts = re.search(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z', line)
            if token and ts:
                when = round(datetime.fromisoformat(ts[0].replace("Z", "+00:00")).timestamp()*1e6)
                if start <= when <= end:
                    events.append((when, token[0].lower()))
    pairs = [(b[0]-a[0], i, a, b) for i, (a, b) in enumerate(zip(steps, steps[1:])) if start <= b[0] <= end]
    print('TRACE', json.dumps(dict(steps=len(pairs), events=len(events), maxMs=max((p[0] for p in pairs), default=0)/1000)))
    flips = [i for _, i, (_, _, marks), _ in pairs if any(k == 'rollover' for ts, k in marks)]
    flip_rows = [(round(gap/1000), round((stamp-start)/1000), max((int(k[1:]) for _, k in marks if k.startswith('v')), default=0))
                 for gap, i, (stamp, _, marks), _ in pairs if i in flips]
    other = [gap for gap, i, *_ in pairs if i not in flips]
    print('RENEW', json.dumps(dict(count=len(flips), extraPeakMs=max(other,default=0)/1000, worst=sorted(flip_rows,reverse=True)[:5])))
    top = {row[1] for row in sorted(pairs, reverse=True)[:4]}
    for gap, i, (stamp, _, marks), (next_stamp, reducers, following) in pairs:
        if i not in top and (not flips or i != flips[0]):
            continue
        lo, hi = stamp - 300000, next_stamp + 400000
        detail = [(label, round((ts-stamp)/1000, 1)) for ts, label in marks + following[:1]]
        samples = [[round((ts-stamp)/1000), *sample] for ts, *sample in process_samples if lo <= ts < hi]
        in_gap = [(round((ts-stamp)/1000), token) for ts, token in events if lo <= ts < hi]
        print('GAP', json.dumps(dict(step=i, atMs=round((stamp-start)/1000), gapMs=gap/1000, reducers=reducers,
                                     events=in_gap[:20], marks=detail, samples=samples), separators=(',', ':')))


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
        module.write_text(marked(bundle))
        env["TRACE_FILE"] = str(Path(work) / "trace.json")
        env["CROWD_WINDOWS"] = str(Path(work) / "windows.jsonl")
        database = "crowd-smoke"
        _publish_group_database(dev, database, url, reset=False, env=_smoke_env_for_url(dev, url),
                                module=module)
        dev.run(["node_modules/.bin/tsx", "scripts/crowd-traffic.ts", *sys.argv[1:]],
                env=dict(env, SIDEREAL_SMOKE_URL=url, SIDEREAL_SMOKE_DATABASE=database))
        windows = [json.loads(line) for line in Path(env["CROWD_WINDOWS"]).read_text().splitlines()]
        logs = dev.run(dev.CLI + ["logs", "--server", url, "--format", "json", "--no-config", database],
                       stdout=subprocess.PIPE, text=True)
        gap_report(logs.stdout, windows[0], json.loads(Path(env["TRACE_FILE"]).read_text()),
                   Path(f"/proc/{env['CROWD_SERVER_PID']}/fd/1").resolve())
        if profile or paths:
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
