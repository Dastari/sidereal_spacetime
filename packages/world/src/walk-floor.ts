/**
 * Whose directions a walk command is in (#490).
 *
 * A person walks in the directions of the ship or station they stand on. When they go through a hatch,
 * commands already on their way are still in the directions of the floor they left, and a ship at a
 * berth is often turned by 90 degrees against the station. The client therefore says once after each
 * change on which floor its next commands were made. Until then the server turns them.
 *
 * Only a direction is ever turned. Nothing here decides where a person is or what they may enter.
 */
import { SenderError } from "spacetimedb/server";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
type FloorDb = Pick<Context["db"], "shipWorldMotion" | "stationPlanHost">;

/** The commands after this one are in the directions of this floor. It must be the one they stand on. */
export function setWalkFloor(ctx: Context, floorId: string) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    input = actor && ctx.db.input.characterId.find(actor.id),
    lease = actor && ctx.db.inputControl.characterId.find(actor.id);
  // A window without the controls sends no walk commands either.
  if (
    !input ||
    !lease ||
    lease.connectionId !== ctx.connectionId?.toHexString()
  )
    return;
  if (!floorId || floorId !== actor.shipId)
    throw new SenderError("Not on that floor");
  if (input.walkFloorId !== floorId)
    ctx.db.input.characterId.update({ ...input, walkFloorId: floorId });
}

const headingOf = (db: FloorDb, floorId: string) =>
  db.stationPlanHost?.stationId.find(floorId)?.heading ??
  shipMotionOf(db, floorId)?.heading;

/** The command in the directions of the floor the person stands on now. */
export function turnWalk<
  T extends { dx: number; dy: number; walkFloorId?: string },
>(db: FloorDb, floorId: string, command: T): T {
  const from = command.walkFloorId;
  // An older client says nothing: its commands are taken as they are.
  if (!from || from === floorId) return command;
  const was = headingOf(db, from),
    is = headingOf(db, floorId);
  if (was === undefined || is === undefined) return command;
  const c = Math.cos(was - is),
    s = Math.sin(was - is);
  return {
    ...command,
    dx: command.dx * c - command.dy * s,
    dy: command.dx * s + command.dy * c,
  };
}
