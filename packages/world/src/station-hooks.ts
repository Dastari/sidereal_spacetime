import { closePanel } from "./station-locks";
/**
 * Where other station lanes join in (#490). Add one call per lane here and keep
 * the code in the lane's own file. Whether something has power: `stationPower`
 * in station-power.ts.
 */
import { stun } from "./combat";
import { houseStep } from "./port-house";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { stationSections } from "@sidereal/sim/station-sections";
import { cameraEyes } from "@sidereal/sim/station-cameras";
import { investigate } from "./station-witness";
import { stationStructureOf } from "./station-visit";
import type { StationPowerLevel } from "@sidereal/sim/station-sections";
import type world from "./index";
import { closeConsoles } from "./station-computers";
import { stepLockWork } from "./station-lock-work";
import { stepStationPower } from "./station-power";
import { eraseTestItems } from "./armoury";
import { leaveStationSeat } from "./station-seats";
import { leaveArena, stepStationDrones } from "./drones";
import { linesCooling, linesSectionPower } from "./factory-station-power";
import { leaveScreens, stepScreenFeeds } from "./screen-feeds";
import { forgetNotices } from "./station-sight";
import { leaveLaw, stepStationLaw } from "./law";
import { leaveWatch, stepStationWatch } from "./station-watch";
import { leaveTalk, stepTalks } from "./rules/dialogues";
import { leaveReading, stepHearing, stepReadings } from "./rules/knowledge";
import { leaveReactions, stepReactions } from "./rules/reactions";
import { leaveScene, stepScenes } from "./rules/scenes";
import { leaveStationWork } from "./rules/work";
import { stepStationAlarm } from "./station-alarm";
import { forgetLook, stepStationMaps } from "./station-map";
import { stateSectionPower, stepStationState } from "./station-state";
import { stepStationWaysFor } from "./station-ways";
type Context = ReducerCtx<InferSchema<typeof world>>;

/** Once per world step for each station with people on it, before they walk:
 * doors and lifts move, drones think, ships settle in their berths. */
export function beforeStationWalk(ctx: Context, stationId: string) {
  stepStationPower(ctx, stationId);
  stepStationDrones(ctx, stationId);
  closeConsoles(ctx, stationId);
  stepLockWork(ctx, stationId);
  const house = stationStructureOf(ctx, stationId)?.plan.id === "nelcynda";
  if (house) houseStep(ctx, stationId, stun);
  else stepStationWatch(ctx, stationId);
  stepStationAlarm(ctx, stationId);
  stepStationState(ctx, stationId);
  if (!house) stepReactions(ctx, stationId);
  stepTalks(ctx, stationId);
  // After the Watch has looked: whoever is seen learns nothing in the same step.
  stepReadings(ctx, stationId);
  stepHearing(ctx, stationId);
  stepScenes(ctx, stationId);
  stepStationLaw(ctx, stationId);
  stepStationWaysFor(ctx, stationId);
  stepScreenFeeds(ctx, stationId);
  stepStationMaps(ctx, stationId);
}

/** Just before a visit ends, while the character still stands on the station:
 * they get up, and armoury test gear goes back. */
export function onStationLeave(
  ctx: Context,
  characterId: string,
  _stationId: string,
) {
  for (const r of [
    ...(ctx.db.witnessReport?.by_character.filter(characterId) ?? []),
  ])
    ctx.db.witnessReport.id.delete(r.id);
  ctx.db.areaWarning?.characterId.delete(characterId);
  if (ctx.db.lockFocus) closePanel(ctx, characterId);
  for (const row of [
    ...(ctx.db.lockTaking?.by_character.filter(characterId) ?? []),
  ])
    ctx.db.lockTaking.itemId.delete(row.itemId);
  ctx.db.lockSession?.characterId.delete(characterId);
  ctx.db.lockWork?.characterId.delete(characterId);
  leaveStationSeat(ctx, characterId);
  eraseTestItems(ctx, characterId);
  leaveArena(ctx, characterId);
  leaveWatch(ctx, characterId);
  leaveScreens(ctx, characterId);
  forgetNotices(ctx, characterId);
  leaveLaw(ctx, characterId);
  leaveReactions(ctx, characterId, true);
  leaveTalk(ctx, characterId);
  leaveReading(ctx, characterId);
  leaveScene(ctx, characterId);
  leaveStationWork(ctx, characterId);
  forgetLook(characterId);
}

/** The light of a section changed: `level` counts from `atMicros` on, which may
 * be long ago when nobody was there. Called once for each change, oldest first. */
export function onStationSectionPower(
  ctx: Context,
  stationId: string,
  sectionId: string,
  level: StationPowerLevel,
  atMicros: bigint,
) {
  linesSectionPower(ctx, stationId, sectionId, level, atMicros);
  stateSectionPower(ctx, stationId);
  if (level !== "mains" && ctx.db.witnessReport) {
    const station = stationStructureOf(ctx, stationId);
    const sections = station && stationSections(station.plan);
    if (station && sections)
      for (const eye of cameraEyes(station).values())
        if (sections.ofRoom.get(eye.room) === sectionId)
          investigate(ctx, stationId, station, eye, "camera");
  }
}
/** The coolant of the station stopped going round, or goes round again. */
export function onStationCooling(
  ctx: Context,
  stationId: string,
  on: boolean,
  atMicros: bigint,
) {
  linesCooling(ctx, stationId, on, atMicros);
}
