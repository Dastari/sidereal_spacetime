/**
 * The ships the player may look into, as their server rows, with one addition (#493): on a ship of
 * somebody else the server tells what stands in a room only while the player sees that room
 * (`own_interior_rooms`). Rooms seen on this visit are kept until it ends or the ship is rebuilt.
 */
import type { DbConnection } from "./generated";
import { mergeVisitorDocument } from "@sidereal/sim/visitor-document";

type Tables = DbConnection["db"];
type Ship =
  ReturnType<Tables["ownConstructionInstances"]["iter"]> extends Iterable<
    infer Row
  >
    ? Row
    : never;
type Room =
  ReturnType<Tables["ownInteriorRooms"]["iter"]> extends Iterable<infer Row>
    ? Row
    : never;
interface Rows {
  /** Tests of older features have no such table. */
  ownConstructionInstances?: { iter(): Iterable<Ship> };
  /** Tests of older features have no such table. */
  ownInteriorRooms?: { iter(): Iterable<Room> };
}
type Content = {
  pieces: Parameters<typeof mergeVisitorDocument>[1] extends Iterable<infer P>
    ? P
    : never;
  furnishings?: Record<string, unknown>;
};
interface Visit {
  base: Ship;
  rooms: Map<string, string>;
  merged: Ship;
}
const visits = new WeakMap<Rows, Map<string, Visit>>();
/** The renderer takes a change of the furniture only with a higher number than before. */
let furnishingRevision = 0n;

function merge({ base, rooms, merged }: Visit): Ship {
  const contents = [...rooms.values()].map(
      (json) => JSON.parse(json) as Content,
    ),
    pieces = contents.map((c) => c.pieces).filter((p) => p.length),
    furnishingsJson = JSON.stringify(
      Object.assign({}, ...contents.map((c) => c.furnishings)),
    ),
    documentJson = pieces.length
      ? mergeVisitorDocument(base.documentJson, pieces)
      : base.documentJson;
  return {
    ...base,
    // The same text object, so that whoever compares it is done at once.
    documentJson:
      documentJson === merged.documentJson ? merged.documentJson : documentJson,
    furnishingsJson,
    furnishingRevision:
      furnishingsJson === merged.furnishingsJson
        ? merged.furnishingRevision
        : ++furnishingRevision,
  };
}
export function constructionInstances(db: Rows): Ship[] {
  const ships = [...(db.ownConstructionInstances?.iter() ?? [])],
    rooms = [...(db.ownInteriorRooms?.iter() ?? [])];
  let seen = visits.get(db);
  if (!rooms.length && !seen?.size) return ships;
  if (!seen) visits.set(db, (seen = new Map()));
  for (const id of [...seen.keys()])
    if (!ships.some((ship) => ship.id === id)) seen.delete(id);
  return ships.map((ship) => {
    const here = rooms.filter(
      (room) =>
        room.instanceId === ship.id && room.instanceRevision === ship.revision,
    );
    let visit = seen.get(ship.id);
    if (visit && visit.base !== ship && visit.base.revision !== ship.revision) {
      seen.delete(ship.id);
      visit = undefined;
    }
    if (!visit) {
      if (!here.length) return ship;
      seen.set(
        ship.id,
        (visit = { base: ship, rooms: new Map(), merged: ship }),
      );
    }
    let changed = visit.base !== ship;
    visit.base = ship;
    for (const { roomId, contentJson } of here)
      if (visit.rooms.get(roomId) !== contentJson) {
        visit.rooms.set(roomId, contentJson);
        changed = true;
      }
    if (changed) visit.merged = merge(visit);
    return visit.merged;
  });
}
