"""One fresh server per runner. No target argument, reusable data or live publish."""
from collections import Counter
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
import { placeOnStation as crowdPlace } from "./station-plan-host";
import { requireShipOperator as crowdOperator } from "./ship-operator";
import { saveShipMotion as parkCrowd } from "./ship-place";
import { spatialCell as crowdCell } from "@sidereal/sim/spatial-cells";
import { rockInCircle as crowdRock } from "./asteroid-fields";
import { applySystemFields as crowdFields } from "./system-fields";
import { liveMap as crowdMap } from "./developer-draft-system";
import { MAPPED_FIELDS as CROWD_FIELDS } from "@sidereal/content/mapped-fields";
/** Something to shoot with for a fight that lasts the whole minute. */
export const crowdArm = db.reducer(
  { ids: t.array(t.string()), definitionId: t.string(), lanes: t.array(t.f64()) },
  (ctx, { ids, definitionId, lanes }) => {
    crowdOperator(ctx);
    for (const [i,id] of ids.entries()) {
      if (lanes.length) {
        const station = ctx.db.stationVisit.characterId.find(id)!.stationId;
        if (!crowdPlace(ctx,id,station,{ deck: 2, x: lanes[i*2]!, y: lanes[i*2+1]!, exact:true }))
          throw new SenderError("Blocked traffic lane " + i);
      }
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
  { ids: t.array(t.string()), localX: t.f64(), localY: t.f64(), positions: t.array(t.f64()) },
  (ctx, { ids, localX, localY, positions }) => {
    crowdOperator(ctx);
    ids.forEach((id, index) => {
      const actor = ctx.db.character.id.find(id)!;
      const motion = shipMotionOf(ctx.db, actor.shipId)!;
      // Every other row starts one metre short of an area border.
      const x = positions[2 * index] ?? 100000 + (index % 15) * 1500,
        y = positions[2 * index + 1] ?? 99999 + Math.floor(index / 15) * 1500;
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


# Optional counters at the point of flight consumption. Leave every decision and
# clock unchanged and emit aggregates only, never an actor, ship or position.
PHYSICS = "packages/world/src/shared-world-physics.ts"
HELM = [
    (PHYSICS, "let totalActuators = 0;", """
    let totalActuators = 0;
    const crowdHelm = { seated: 0, idle: 0, future: 0, expired: 0, lost: 0,
      offline: 0, denied: 0, automatic: 0, selected: 0 };
    """),
    (PHYSICS, "const spaceBraking =", """
    if (station?.occupantId) {
      crowdHelm.seated++;
      if (!input?.throttle) crowdHelm.idle++;
      else if (age < 0n) crowdHelm.future++;
      else if (age >= 300000n) crowdHelm.expired++;
      else if (!helm) crowdHelm.lost++;
      else if (!online) crowdHelm.offline++;
      else if (!piloted) crowdHelm.denied++;
      else if (steered) crowdHelm.automatic++;
      else if (command) crowdHelm.selected++;
    }
    const spaceBraking ="""),
    (PHYSICS, "bodies.push(...rockBodies);", """
    if (crowdHelm.seated) console.info("crowd_helm " + JSON.stringify(crowdHelm));
    bodies.push(...rockBodies);"""),
]


def report_helm(logs, windows):
    for window in windows:
        counts = Counter()
        for line in logs.splitlines():
            if "crowd_helm " not in line:
                continue
            row = json.loads(line)
            if window["start"] <= row["ts"] < window["end"] and row["message"].startswith("crowd_helm "):
                counts.update(json.loads(row["message"].split(" ", 1)[1]))
        print("HELM", json.dumps(counts), flush=True)
        if not counts["seated"]:
            raise ValueError("No occupied helm samples")


def build():
    # Only the carbine energy override is needed for station fights in traffic.
    scene = sys.argv[2]
    patches = FIGHT[:1] if scene in ("port", "routes") else FIGHT if scene in ("hall", "battle") else []
    edits = [("packages/world/src/index.ts", None, PREPARE), *patches]
    if os.environ.get("CROWD_HELM") == "true":
        edits.extend(HELM)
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
        try:
            dev.run(["node_modules/.bin/tsx", "scripts/crowd.ts", *sys.argv[1:]],
                    env=dict(env, SIDEREAL_SMOKE_URL=url, SIDEREAL_SMOKE_DATABASE=database))
        finally:
            # Even a failed sustained-motion check can tell us why a ship did not move.
            path = Path(env["CROWD_WINDOWS"])
            windows = [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []
            helm = os.environ.get("CROWD_HELM") == "true"
            if windows and (profile or paths or helm):
                logs = dev.run(dev.CLI + ["logs", "--server", url, "--format", "json", "--no-config", database],
                               stdout=subprocess.PIPE, text=True)
                if helm:
                    report_helm(logs.stdout, windows)
                if profile or paths:
                    report(logs.stdout, windows)
        return windows


def take(ref):
    """The game code of this commit, and only of this commit. The benchmark itself stays the new one."""
    paths = ["packages"]
    if os.environ.get("CROWD_HEARTBEAT") == "true":
        paths.extend(["apps/client/src/intent-transmitter.ts", "apps/client/src/pilot-power.ts"])
    dev.run(["git", "restore", "--source", ref, "--staged", "--worktree", *paths])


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
        windows = play(bundles[ref], side)
        if not windows:
            raise ValueError("Missing measurement window")
        for window in windows:
            row = {"side": side, "commit": ref[:10], "incomplete": window["incomplete"], **{key: round(window[key], digits) for key, digits in JUDGED.items()}}
            print("PAIR", json.dumps(row), flush=True)
            told.append(row)
    keys = list(told[0])
    lines = [keys, ["---"] * len(keys), *([str(row[key]) for key in keys] for row in told)]
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as out:
        out.write(f"\n### {headline(told)}\n\n" + "".join("| " + " | ".join(line) + " |\n" for line in lines))
    if any(row["incomplete"] for row in told):
        raise SystemExit("Incomplete measurement")


def headline(told):
    mean = {side: sum(row["hz"] for row in told if row["side"] == side) / 2 for side in ("old", "new")}
    if any(row["incomplete"] for row in told):
        return "Incomplete movement in paired measurements"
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
