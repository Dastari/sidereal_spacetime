"""One market hour on a disposable server. No live URL or database argument."""
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

import dev
import smoke_groups as smoke
from prefab_smoke_module import SCHEMA_MARKER

TABLE = """
const incomeSample = table({name:"income_sample", public:false},{
  id:t.string().primaryKey(), report:t.string()
});
"""

PROBE = """
import { requireShipOperator as requireIncomeOperator } from "./ship-operator";
import { stockedShelves as marketShelves, shopPurse as marketPurse } from "./station-economy";
import { flightIncome } from "./flight-income";

// Simulated time is local to this operator transaction. The private copy is discarded.
export const sampleIncome = db.reducer({}, ctx => {
  requireIncomeOperator(ctx);
  const d = ctx.db, start = 20_000n * 86_400_000_000n, minute = 60_000_000n;
  const ports = ["keystone", "tumbe"];
  for (const [i, planId] of ports.entries()) {
    d.stationPlanHost.insert({
      stationId: planId, planId, planRevision: 3, name:planId,
      systemId:i ? "acubens" : "", factionId: planId, stage:"public",
      x: i * 500_000, y:0, heading:0, revision:1n, updatedMicros:start
    });
  }
  const offers = new Map(), guard = new Map(), voyages = new Set();
  for (let i = 0; i <= 60; ++i) {
    const now = start + BigInt(i) * minute, last = i ? now - minute : undefined;
    const at = {db:d, timestamp:{microsSinceUnixEpoch:now}};
    stepStationEconomy(at, last);
    stepCaptains(at, last);
    stationHauls.stepStationHauls(at, last);
    for (const c of d.merchantCaptain.iter()) {
      if (c.stage !== "flight") continue;
      const key = c.id + ":" + c.since;
      voyages.add(key);
      // A fee held for a later arrival cannot pay for this hour.
      if (c.fee) guard.set(key, c.due);
    }
    for (const h of d.stationHaul.by_state.filter("open")) {
      offers.set(h.id, {definitionId:h.definitionId, quantity:h.quantity,
         credits:Number(h.credits), deposit:Number(h.deposit)});
    }
    if (i !== 60) continue;
    const stations = ports.map(id => ({
      id, planId:id, name:id, hours:1, flow:{}, purse:Number(marketPurse(at,id,now)),
      shelves:marketShelves(at,id,id)
        .filter(s=>!s.shop.faction && s.offer.quality === "common")
        .map(s=>[s.shop.id, s.offer.definitionId, s.quantity])
    }));
    const due = [...guard.values()].filter(end => end <= now).length;
    const result = flightIncome(stations,[...offers.values()],voyages.size,due);
    d.incomeSample.insert({id:"hour",report:JSON.stringify(result)});
  }
});
"""


def stage_module(root):
    packages = root / "packages"
    packages.mkdir()
    world = packages / "world"
    shutil.copytree(dev.ROOT / "packages/world/src", world / "src")
    for name in ("tsconfig.json", "package.json"):
        shutil.copy2(dev.ROOT / "packages/world" / name, world)
    shutil.copy2(dev.ROOT / "tsconfig.json", root)
    for child in (dev.ROOT / "packages").iterdir():
        if child.is_dir() and child.name != "world":
            (packages / child.name).symlink_to(child, target_is_directory=True)
    shutil.copy2(dev.ROOT / "scripts/flight-income.ts", world / "src")
    index = world / "src/index.ts"
    source = index.read_text()
    (marker,) = SCHEMA_MARKER.finditer(source)
    index.write_text(source[:marker.start()] + TABLE + marker.group() +
                     "\n  incomeSample," + source[marker.end():] + PROBE)
    return world


def main():
    dev.require_development()
    scratch = dev.ROOT / ".runtime"
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch) as root:
        world = stage_module(Path(root))
        dev.cli("build", "--module-path", str(world))
        with smoke.private_smoke_server(dev) as url:
            database = "flight-income-smoke"
            env = smoke._smoke_env_for_url(dev, url)
            smoke._publish_group_database(dev, database, url, reset=False, env=env,
                                          module=world / "dist/bundle.js")
            args = ["--server", url, "--yes", "--no-config", database]
            dev.cli("call", *args, "sample_income", env=env)
            answer = subprocess.check_output(
                dev.CLI + ["sql", *args, "SELECT report FROM income_sample"],
                env=env, cwd=dev.ROOT, text=True)
            # The CLI encloses text in quotes but leaves interior JSON quotes alone.
            row = answer.splitlines()[-1].strip()
            report = json.loads(row.removeprefix('"').removesuffix('"'))
            print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
