"""python3 scripts/sight_pair.py BASE_REF CANDIDATE_REF — private worlds only."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

import dev
import smoke_groups as smoke

# The only writes are in the disposable copy. No world step can wake a stale view
# between stimuli. A wallet revision is an independent signal of the same commit.
PROBE = """
import { requireShipOperator as sightOperator } from "./ship-operator";
import { saveShipMotion as park, shipBelowChanged as below } from "./ship-place";
import { spatialCell as cellOfSight, neighboringSpatialCells } from "@sidereal/sim/spatial-cells";
import { saveJets as fire } from "./shown-figures";
import { saveOrder as rig, ensureRunId as runIdFor } from "./ship-running";
export const sightProbe = db.reducer({ actors:t.array(t.string()), phase:t.string() },
(ctx,{actors,phase})=>{
  sightOperator(ctx);
  const d=ctx.db, [characterId,guest]=actors, stationId="keystone-test";
  const [own,a,b]=actors.map(id=>d.worldAdmission.characterId.find(id).shipId);
  const visit=d.stationVisit.characterId.find(characterId);
  const move=(shipId,x,y)=>{
    const {cellX,cellY}=cellOfSight({x,y});
    park(d,{...shipMotionOf(d,shipId),x,y,cellX:BigInt(cellX),cellY:BigInt(cellY),
      vx:0,vy:0,omega:0,heading:0,serverTick:100n});
  };
  const far=id=>move(id,id===a?52000:53000,53000);
  const jet=(id,throttle)=>fire(d,id,[{id:"probe",throttle}]);
  switch(phase){
    case "empty":
      for(const r of [...d.movementTimer.iter()])d.movementTimer.scheduledId.delete(r.scheduledId);
      if(!d.characterWallet.characterId.find(characterId))
        d.characterWallet.insert({characterId,owner:visit.owner,credits:0n,revision:0n,updatedMicros:0n});
      move(own,51000,53000); far(a); far(b);
      const station=d.stationPlanHost.stationId.find(visit.stationId);
      for(const {cellX,cellY} of neighboringSpatialCells(cellOfSight(station)))
        for(const ship of d.shipWorldMotion.by_cell.filter([station.systemId,BigInt(cellX),BigInt(cellY)]))
          throw Error("Expected nine empty cells");
      for(const id of [own,a]){
        d.constructionFlightDirty.shipId.delete(id);
        const runId=runIdFor(d,id);
        rig(d,id,{engines:["probe"],sources:["mount-main-c"]});
        d.shipPlumes.id.delete(runId);
        d.shipPlumes.insert({id:runId,percent:[0],redline:false});
      }
      jet(a,1); // Already firing while hidden. Arrival alone must wake the view.
      syncOutlooks(d,[{id:characterId}]);
      return;
    case "start": jet(own,1); break;
    case "stop": jet(own,0); break;
    case "first": move(a,50134,49990); break;
    case "leave": far(a); break;
    case "pair": move(a,50134,49990); move(b,50134,50050); break;
    case "cross": far(a); move(a,50134,50020); far(b); break;
    case "away": far(a); break;
    case "below":
      d.stationVisit.characterId.update({...visit,deck:-1,revision:visit.revision+1n});
      d.stationBerthClaim.insert({stationId,shipId:a,characterId:guest,berthId:"P1",berthKey:stationId+"/P1",
        wantedBerthId:"",entryId:"",kind:"pad",phase:"docked",collarM:0,shiftM:0,fromX:0,fromY:0,fromVx:0,
        fromVy:0,fromHeading:0,fromOmega:0,toX:0,toY:0,toHeading:0,moveSeconds:0,collarOut:false,
        doorOpened:false,queuedMicros:0n,phaseMicros:ctx.timestamp.microsSinceUnixEpoch,expiresMicros:0n,revision:1n});
      below(d,a);break;
    case "grant": d.hangarGuest.insert({id:a+"/"+characterId,shipId:a,characterId,chosenMicros:0n});break;
    case "revoke": d.hangarGuest.id.delete(a+"/"+characterId);break;
    default: throw Error("unknown phase");
  }
  const w=d.characterWallet.characterId.find(characterId);
  d.characterWallet.characterId.update({...w,revision:w.revision+1n});
});
"""


def run(ref, source="packages/world/src/shared-world-views.ts", probe=PROBE, scene="ships"):
    # Hold all other code fixed. Only the production file under test differs.
    views = subprocess.check_output(["git", "show", f"{ref}:{source}"], cwd=dev.ROOT)
    with TemporaryDirectory(dir=dev.ROOT / ".runtime") as tmp:
        root = Path(tmp)
        world = root / "packages/world"
        shutil.copytree(dev.ROOT / "packages/world/src", world / "src")
        for name in ("tsconfig.json", "packages/world/package.json", "packages/world/tsconfig.json"):
            shutil.copy2(dev.ROOT / name, root / name)
        for child in (dev.ROOT / "packages").iterdir():
            if child.is_dir() and child.name != "world":
                (world.parent / child.name).symlink_to(child, target_is_directory=True)
        (root / source).write_bytes(views)
        with (world / "src/index.ts").open("a") as out:
            out.write(probe)
        dev.cli("build", "--module-path", str(world))
        with smoke.private_smoke_server(dev) as url:
            database = "sight-pair-smoke"
            smoke._publish_group_database(dev, database, url, reset=False,
                                          env=smoke._smoke_env_for_url(dev, url), module=world / "dist/bundle.js")
            report = root / "rows.json"
            dev.run(["node_modules/.bin/tsx", "scripts/sight-pair.ts", url, database, str(report), scene], timeout=115)
            return json.loads(report.read_text())


if __name__ == "__main__":
    dev.require_development()
    (dev.ROOT / ".runtime").mkdir(exist_ok=True)
    base, candidate = sys.argv[1:]
    before, after = run(base), run(candidate)
    if before != after:
        raise SystemExit(f"Different delivery: {before!r} vs {after!r}")
    print(f"PASS {len(after)} snapshots: {base} vs {candidate}")
