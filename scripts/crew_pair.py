"""python3 scripts/crew_pair.py BASE_REF CANDIDATE_REF — private worlds only."""
import sys

import dev
from sight_pair import run

# No timer is left to correct a late revocation. Each wallet revision witnesses
# exactly one change of state on the connection that is reading the list.
PROBE = """
import { requireShipOperator as crewOperator } from "./ship-operator";
import { changeSight as changeDoor } from "./station-sight-changes";
export const crewProbe = db.reducer({ actors:t.array(t.string()), phase:t.string() },
(ctx,{actors,phase})=>{
  crewOperator(ctx);
  const d=ctx.db, [reader, guest]=actors, stationId="keystone-test";
  const door = open => changeDoor(d, stationId, () => {
    const wayId="atrium--lobby", id=stationId+"/"+wayId;
    d.stationDoorState.id.delete(id);
    if(open) d.stationDoorState.insert({id,stationId,wayId,open,fromOpen:0,sinceMicros:0n,
      locked:false,refused:false,clearedMicros:0n});
  });
  switch(phase){
    case "start":
      for(const r of [...d.movementTimer.iter()])d.movementTimer.scheduledId.delete(r.scheduledId);
      if(!d.characterWallet.characterId.find(reader))
        d.characterWallet.insert({characterId:reader,owner:d.character.id.find(reader).owner,
          credits:0n,revision:0n,updatedMicros:0n});
      door(false);
      for(let i=0;i<32;i++)crewReaders.stepCrewReaders(ctx,true);
      break;
    case "open": door(true);crewReaders.stepCrewReaders(ctx,true);break;
    case "shut": door(false);break;
    case "edge":
    case "leave":
      if(!stationPlan.placeInStationRoom(ctx,phase==="edge"?actors[12]:guest,stationId,"factory")) throw Error("placement");
      break;
    case "death":
      combatDamage.damageCharacter(ctx,actors[2],10000);
      crewSpots.stepCrewSpots(ctx);
      break;
    case "respawn":
      if(!characterDeath.respawnCharacter(ctx,actors[2]))throw Error("respawn");
      break;
    case "revoke": crewPasses.setCrewPasses(ctx,{operationId:"crew-"+phase,on:false});break;
    case "restore": crewPasses.setCrewPasses(ctx,{operationId:"crew-"+phase,on:true});break;
    default: throw Error("unknown phase");
  }
  const w=d.characterWallet.characterId.find(reader);
  d.characterWallet.characterId.update({...w,revision:w.revision+1n});
});
"""


def rooms(ref):
    return run(ref, "packages/world/src/crew-readers.ts", PROBE, "rooms")


if __name__ == "__main__":
    dev.require_development()
    (dev.ROOT / ".runtime").mkdir(exist_ok=True)
    base, candidate = sys.argv[1:]
    before, after = rooms(base), rooms(candidate)
    if before != after:
        raise SystemExit(f"Different crew delivery in {[k for k in before if before[k] != after[k]]}")
    print(f"PASS {len(after)} crew snapshots: {base} vs {candidate}")
