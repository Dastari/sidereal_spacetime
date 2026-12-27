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
export const crowdStation = db.reducer(
  { ids: t.array(t.string()) },
  (ctx, { ids }) => {
    crowdOperator(ctx);
    ids.forEach((characterId) => {
      stationPlan.setStationTester(ctx,{operationId:'access-'+characterId,characterId,allowed:true});
      stationPlan.placeCharacter(ctx,{operationId:'place-'+characterId,characterId,stationId:'keystone-test',roomId:'atrium'});
    });
  },
);
"""


def main():
    if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
        raise SystemExit("Requires a GitHub-hosted runner")
    dev.require_development()
    source = dev.ROOT / "packages/world/src/index.ts"
    original = source.read_text()
    profile = os.environ.get("CROWD_PHASES") == "true"
    try:
        source.write_text(original + PREPARE)
        if not Path(os.environ["CROWD_MODULE"]).exists():
            dev.run(["npm", "run", "world:build"])
            Path(os.environ["CROWD_MODULE"]).write_bytes((dev.ROOT / "packages/world/dist/bundle.js").read_bytes())
    finally:
        source.write_text(original)
    env = dict(os.environ, CROWD_CLOCK_HZ=str(os.sysconf("SC_CLK_TCK")))

    def started(pid):
        env["CROWD_SERVER_PID"] = str(pid)

    with TemporaryDirectory() as work, private_smoke_server(dev, host="127.0.0.1", on_started=started) as url:
        module = Path(os.environ["CROWD_MODULE"])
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
        if os.environ.get('VARIANT') == "frame" and sys.argv[2] == 'atrium':
            rows=dev.run(dev.CLI + ["sql","--server",url,database,"SELECT COUNT(*) AS frames FROM crew_frame"],stdout=subprocess.PIPE,text=True)
            print('CROWD frames',rows.stdout.strip().replace('\n',' '))
        if profile:
            logs = dev.run(dev.CLI + ["logs", "--server", url, "--format", "json", "--no-config", database],
                           stdout=subprocess.PIPE, text=True)
            windows = [json.loads(line) for line in Path(env["CROWD_WINDOWS"]).read_text().splitlines()]
            report(logs.stdout, windows)


if __name__ == "__main__":
    main()
