/** Optional publication cadence for the existing room_crew view. No client
 * subscribes to this table. The live room pass and station visibility still
 * select every person, including on the first request after a restart. */
import {
  table,
  t,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import {
  defineSetting,
  economyFactors,
} from "@sidereal/content/economy-factors";
import type world from "./index";

export const frameOption = {
  id: "entry:room-frames",
  group: "Player entry",
  name: "Publish shared room positions once per step",
  unit: "0 off, 1 on",
  base: 0,
  min: 0,
  max: 1,
};
const setting = defineSetting(frameOption);
export const crewFrame = table(
  { name: "crew_frame" },
  { area: t.string().primaryKey(), points: t.string() },
);
type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type Point = [string, string, string, number, number, boolean];

export function forgetFrame(db: Partial<Db>, id: string) {
  const old = db.stationSeen?.characterId.find(id);
  if (old?.sharedRoom)
    db.crewFrame?.area.delete(JSON.stringify([old.stationId, old.sharedRoom]));
}

/** Materialise only positions. The source rows still hold the exact pose for
 * physics, self acknowledgements and the personal fallback. Never depend on
 * an in-process set of dirty rooms surviving a transaction or restart. */
export function publishCrewFrames(db: Db) {
  const frames = db.crewFrame;
  if (!frames) return;
  const rooms = new Map<string, Point[]>();
  if (setting.read(economyFactors()) === 1 && db.crewPassSwitch.id.find(0)) {
    for (const {
      characterId,
      stationId,
      sharedRoom,
      deck,
    } of db.stationSeen.iter()) {
      if (!sharedRoom) continue;
      const visit = db.stationVisit.characterId.find(characterId);
      if (
        !visit ||
        visit.linkId ||
        visit.hangarId ||
        visit.stationId !== stationId ||
        visit.deck !== deck
      )
        continue;
      const body = db.character.id.find(characterId);
      if (
        body?.shipId !== stationId ||
        !Number.isFinite(body.localX) ||
        !Number.isFinite(body.localY)
      )
        continue;
      const area = JSON.stringify([stationId, sharedRoom]);
      let points = rooms.get(area);
      if (!points) rooms.set(area, (points = []));
      points.push([
        characterId,
        visit.visitId,
        String(visit.revision),
        body.localX,
        body.localY,
        body.sprinting,
      ]);
    }
  }
  if (!rooms.size && !frames.count()) return;
  for (const old of [...frames.iter()]) {
    const next = rooms.get(old.area);
    if (!next) frames.area.delete(old.area);
    else {
      rooms.delete(old.area);
      const points = JSON.stringify(next);
      if (points !== old.points) frames.area.update({ area: old.area, points });
    }
  }
  for (const [area, points] of rooms)
    frames.insert({ area, points: JSON.stringify(points) });
}

export function framePoints(frame: { points: string }) {
  return new Map(
    (JSON.parse(frame.points) as Point[]).map((point) => [point[0], point]),
  );
}
