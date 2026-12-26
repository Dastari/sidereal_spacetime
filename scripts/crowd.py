"""One fresh server per runner. No target argument, reusable data or live publish."""
import os
import sys
import subprocess
import re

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
      const x = 100000 + (index % 15) * 1500, y = 100000 + Math.floor(index / 15) * 1500;
      const { cellX, cellY } = crowdCell({x, y});
      parkCrowd(ctx.db, {...motion, x, y, vx:0, vy:0, omega:0, cellX:BigInt(cellX), cellY:BigInt(cellY)});
      saveCharacter(ctx, {...actor, localX, localY});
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
    try:
        source.write_text(original + PREPARE)
        dev.run(["npm", "run", "world:build"])
    finally:
        source.write_text(original)
    with private_smoke_server(dev, host="127.0.0.1") as url:
        database = "crowd-smoke"
        _publish_group_database(dev, database, url, reset=False, env=_smoke_env_for_url(dev, url),
                                module=dev.ROOT / "packages/world/dist/bundle.js")
        dev.run(["node_modules/.bin/tsx", "scripts/crowd.ts", *sys.argv[1:]],
                env=dict(os.environ, SIDEREAL_SMOKE_URL=url, SIDEREAL_SMOKE_DATABASE=database))


        log=subprocess.check_output(dev.CLI+['logs',database,'--server',url,'--yes','--no-config'],text=True)
        for key in ["Setup","Power","Economy","Physics","ShipLogic","Guns","Stations","Walk","Ways","Jobs","Checks","Area","Outlook","Sensors","People","Contacts","Write","Read"]:
            lines=[l for l in log.splitlines() if 'crowd'+key in l]
            print("PHASE",key," ".join(l.split('crowd'+key)[1].strip()[:36] for l in lines[-100:]))
if __name__ == "__main__":
    main()
