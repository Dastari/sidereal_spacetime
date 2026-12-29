/**
 * People on a station that somebody in space sees through its glass (#490). The
 * rule is `roomsSeenFromSpace`. Only bodies are sent: no items, stock, screens
 * or controls of the room, so a staff room gives nothing else away.
 */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { worldToShip } from "@sidereal/sim/eva";
import {
  STATION_GLASS_RANGE_M,
  roomsSeenFromSpace,
} from "@sidereal/sim/station-visibility";
import { SPATIAL_CELL_WIDTH_METERS } from "@sidereal/sim/spatial-cells";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { spaceObserver } from "./shared-world-views";
import { poseOf, stationKnownTo } from "./station-plan-host";
import { stationStructureFor } from "./station-plans";
import { stationPeople } from "./station-visit";
import { stationRoomsOfPerson } from "./station-ways";
import { activeCharacterFor } from "./active-character";
import { personOf } from "./crew-spots";
type Context = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

const stationReachRadius = new WeakMap<CompiledStation, number>();
function maxGlassReachM(station: CompiledStation): number {
  let reach = stationReachRadius.get(station);
  if (reach === undefined) {
    let maxR = 0;
    for (const deck of station.decks.values()) {
      for (const wall of deck.walls) {
        const ra = Math.hypot(wall.a[0], wall.a[1]);
        const rb = Math.hypot(wall.b[0], wall.b[1]);
        if (ra > maxR) maxR = ra;
        if (rb > maxR) maxR = rb;
      }
    }
    reach = maxR + STATION_GLASS_RANGE_M + 1;
    stationReachRadius.set(station, reach);
  }
  return reach;
}
function cellCanReachHost(
  cell: { cellX: number; cellY: number },
  host: { x: number; y: number },
  reachM: number,
): boolean {
  const minX = cell.cellX * SPATIAL_CELL_WIDTH_METERS;
  const maxX = minX + SPATIAL_CELL_WIDTH_METERS;
  const minY = cell.cellY * SPATIAL_CELL_WIDTH_METERS;
  const maxY = minY + SPATIAL_CELL_WIDTH_METERS;
  const dx = host.x < minX ? minX - host.x : host.x > maxX ? host.x - maxX : 0;
  const dy = host.y < minY ? minY - host.y : host.y > maxY ? host.y - maxY : 0;
  return dx * dx + dy * dy <= reachM * reachM;
}

export function stationPeopleSeenFromSpace(ctx: Context) {
  const { db } = ctx,
    found: ReturnType<typeof personOf>[] = [];
  const actor = activeCharacterFor(db, ctx.sender),
    admission = actor && db.worldAdmission?.characterId.find(actor.id);
  if (!admission || !db.stationPlanHost || actor.shipId !== admission.shipId)
    return found;
  // The viewer's own motion changes every tick: read it only when the viewer's
  // spatial cell is within glass sight range of a known station.
  const hosts = [
    ...db.stationPlanHost.by_system.filter(admission.systemId),
  ].filter((host) => stationKnownTo(db, host, ctx.sender));
  const viewer = hosts.length ? spaceObserver(ctx) : undefined;
  if (!viewer) return found;
  const ownCell = viewer.cells[4];
  const near: { host: (typeof hosts)[number]; station: CompiledStation }[] = [];
  for (const host of hosts) {
    const station = stationStructureFor(db, host);
    if (!station) continue;
    if (!ownCell || cellCanReachHost(ownCell, host, maxGlassReachM(station)))
      near.push({ host, station });
  }
  if (!near.length) return found;
  const { x, y } = viewer.point;
  for (const { host, station } of near) {
    const rooms = roomsSeenFromSpace(
      station,
      worldToShip(poseOf(host), [x, y]),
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
