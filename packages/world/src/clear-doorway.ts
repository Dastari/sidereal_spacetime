/**
 * Who has left the game, or lies dead, holds no door (#2489): when a door is about to shut, they stand
 * beside it from then on. Left where they were, the door would stay open for as long as they are away,
 * and with it a lock and the ship at a berth; shut upon them, they could not move on their return.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import { EVA, evaBodyBlocked, rotate } from "@sidereal/sim/eva";
import {
  inChamber,
  inDoorway,
  type LogicDoor,
} from "@sidereal/sim/ship-logic-model";
import type world from "./index";
import { freeOfCrew, moveOnDeck } from "./character-death";
import { isDead } from "./combat-damage";
import { constructionCollision } from "./construction-doors";
import type { ShipPrefabBinding } from "./ship-logic";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Point = readonly [number, number];

/** Metres from the door line, nearest first, and to the side of the middle. */
const AWAY_M = [0.95, 1.2, 1.5, 1.8],
  ASIDE_M = [0, -0.4, 0.4];
const NO_OPEN_DOOR: ReadonlySet<string> = new Set();

/** They do nothing themselves until they are back. */
export const isAway = (
  ctx: Context,
  person: { id: string; connected: boolean },
) => !person.connected || isDead(ctx, person.id);

/** Places beside the doors, on the side of the deck: rooms first, the chamber of a lock last. */
function beside(
  logic: NonNullable<ShipPrefabBinding["logic"]>,
  door: LogicDoor,
  from: Point,
): Point[] {
  const at = (d: LogicDoor, out: number, aside: number): Point => [
    d.center[0] + d.normal[0] * out + d.along[0] * aside,
    d.center[1] + d.normal[1] * out + d.along[1] * aside,
  ];
  const chamber = logic.chambers.find((c) =>
      [1, -1].some((side) => inChamber(c, at(door, side * AWAY_M[0]!, 0))),
    ),
    // Behind an outer door there is only the chamber, so the ways out of that one count as well.
    doors = [
      door,
      ...logic.doors.filter(
        (d) =>
          d !== door &&
          !d.exterior &&
          chamber &&
          [1, -1].some((side) =>
            inChamber(chamber, at(d, side * AWAY_M[0]!, 0)),
          ),
      ),
    ];
  const places = doors.flatMap((d) =>
    (d.exterior ? [-1] : [1, -1]).flatMap((side) =>
      AWAY_M.flatMap((out) => ASIDE_M.map((s) => at(d, side * out, s))),
    ),
  );
  const cost = (p: Point) =>
    (logic.chambers.some((c) => inChamber(c, p)) ? 1000 : 0) +
    Math.hypot(p[0] - from[0], p[1] - from[1]);
  return places
    .filter((p) => !logic.doors.some((d) => inDoorway(d, p)))
    .sort((a, b) => cost(a) - cost(b));
}

/** Somebody aboard steps out of this door. False when there is no free floor beside it. */
export function stepOutOfDoor(
  ctx: Context,
  { shipId, logic }: ShipPrefabBinding,
  door: LogicDoor,
  characterId: string,
): boolean {
  const { db } = ctx,
    actor = db.character.id.find(characterId),
    location = db.constructionLocation.characterId.find(characterId),
    instance = db.constructionInstance.id.find(shipId);
  if (!logic || !actor || !location || !instance) return false;
  const { deckId } = location,
    frame = constructionCollision(ctx, instance, deckId),
    places = beside(logic, door, [actor.localX, actor.localY]).filter(
      (position) =>
        canOccupyDeck(
          frame,
          { shipId, deckId, position: [...position] },
          EVA.bodyRadiusM,
        ),
    ),
    // Several who left in one door may have to share a place: nobody is stuck in another person.
    place =
      places.find(([x, y]) =>
        freeOfCrew(ctx, shipId, deckId, characterId, x, y),
      ) ?? places[0];
  if (!place) return false;
  moveOnDeck(ctx, characterId, {
    shipId,
    deckId,
    x: place[0],
    y: place[1],
  });
  return true;
}

/** Somebody in a suit floats out of this outer door, off the hull. */
export function floatOutOfDoor(
  ctx: Context,
  { eva }: ShipPrefabBinding,
  door: LogicDoor,
  characterId: string,
): boolean {
  const { evaBody } = ctx.db,
    body = evaBody.characterId.find(characterId);
  if (!body || !door.exterior) return false;
  const { localX, localY } = body,
    side =
      (localX - door.center[0]) * door.along[0] +
      (localY - door.center[1]) * door.along[1];
  for (const out of AWAY_M) {
    const x = door.center[0] + door.normal[0] * out + door.along[0] * side,
      y = door.center[1] + door.normal[1] * out + door.along[1] * side;
    if (evaBodyBlocked(eva, [x, y], NO_OPEN_DOOR)) continue;
    const [dx, dy] = rotate(
      [x - localX, y - localY],
      body.heading - body.localHeading,
    );
    evaBody.characterId.update({
      ...{ ...body, localX: x, localY: y, x: body.x + dx, y: body.y + dy },
      ...{ vx: body.refVx, vy: body.refVy, revision: body.revision + 1n },
    });
    return true;
  }
  return false;
}
