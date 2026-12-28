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


def main():
    if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
        raise SystemExit("Requires a GitHub-hosted runner")
    dev.require_development()
    edits = [("packages/world/src/index.ts", None, PREPARE), *(FIGHT if sys.argv[2] in ("hall", "battle") else [])]
    originals = {name: (dev.ROOT / name).read_text() for name, *_ in edits}
    profile = os.environ.get("CROWD_PHASES") == "true"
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
    env = dict(os.environ, CROWD_CLOCK_HZ=str(os.sysconf("SC_CLK_TCK")))

    def started(pid):
        env["CROWD_SERVER_PID"] = str(pid)

    with TemporaryDirectory() as work, private_smoke_server(dev, host="127.0.0.1", on_started=started) as url:
        module = dev.ROOT / "packages/world/dist/bundle.js"
        if profile:
            from crowd_phases import instrument, report
            output = Path(work) / "phases.js"
            output.write_text(instrument(module.read_text()))
            module = output
            env["CROWD_WINDOWS"] = str(Path(work) / "windows.jsonl")
        database = "crowd-smoke"
        _publish_group_database(dev, database, url, reset=False, env=_smoke_env_for_url(dev, url),
                                module=module)
        dev.run(["node_modules/.bin/tsx", "scripts/crowd.ts", *sys.argv[1:]],
                env=dict(env, SIDEREAL_SMOKE_URL=url, SIDEREAL_SMOKE_DATABASE=database))
        if profile:
            logs = dev.run(dev.CLI + ["logs", "--server", url, "--format", "json", "--no-config", database],
                           stdout=subprocess.PIPE, text=True)
            windows = [json.loads(line) for line in Path(env["CROWD_WINDOWS"]).read_text().splitlines()]
            report(logs.stdout, windows)


if __name__ == "__main__":
    main()
