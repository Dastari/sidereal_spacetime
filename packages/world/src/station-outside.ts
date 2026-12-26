/**
 * People on a station that somebody in space sees through its glass (#490). The
 * rule is `roomsSeenFromSpace`. Only bodies are sent: no items, stock, screens
 * or controls of the room, so a staff room gives nothing else away.
 */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { worldToShip } from "@sidereal/sim/eva";
import { roomsSeenFromSpace } from "@sidereal/sim/station-visibility";
import { spaceObserver } from "./shared-world-views";
import { poseOf, stationKnownTo } from "./station-plan-host";
import { stationStructureFor } from "./station-plans";
import { stationPeople } from "./station-visit";
import { stationRoomsOfPerson } from "./station-ways";
import { activeCharacterFor } from "./active-character";
import { stationDeckId } from "@sidereal/sim/station-structure";
type Context = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

type Person =
  ReturnType<typeof stationPeople> extends Generator<infer P> ? P : never;
/** One body on a station in the shape the crew views use. */
export const personOf = (stationId: string, { body, visit, deck }: Person) => ({
  body,
  location: {
    characterId: body.id,
    visitId: visit.visitId,
    instanceId: stationId,
    deckId: stationDeckId(stationId, deck, visit.hangarId),
    returnShipId: "",
    returnX: 0,
    returnY: 0,
    revision: visit.revision,
  },
  standingElevationM: visit.z,
});

export function stationPeopleSeenFromSpace(ctx: Context) {
  const { db } = ctx,
    found: ReturnType<typeof personOf>[] = [];
  const actor = activeCharacterFor(db, ctx.sender),
    admission = actor && db.worldAdmission?.characterId.find(actor.id);
  if (!admission || !db.stationPlanHost || actor.shipId !== admission.shipId)
    return found;
  // The viewer's own motion changes every tick: read it only near a station.
  const hosts = [
    ...db.stationPlanHost.by_system.filter(admission.systemId),
  ].filter((host) => stationKnownTo(db, host, ctx.sender));
  const viewer = hosts.length ? spaceObserver(ctx) : undefined;
  if (!viewer) return found;
  for (const host of hosts) {
    const station = stationStructureFor(db, host);
    if (!station) continue;
    const rooms = roomsSeenFromSpace(
      station,
      worldToShip(poseOf(host), [viewer.point.x, viewer.point.y]),
    );
    // Nobody's position is read while no room is in view.
    if (!rooms.size) continue;
    for (const person of stationPeople(ctx, host.stationId)) {
      // The rule for people on board: a rider of a shut cabin is in no room.
      const at = stationRoomsOfPerson(
        ctx,
        { station, stationId: host.stationId },
        person,
      );
      if (at.some((id) => rooms.has(id)))
        found.push(personOf(host.stationId, person));
    }
  }
  return found;
}
