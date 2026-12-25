/** Where a prize won in the arena is collected: its console. Beside `arena-prizes.ts`, which the
 * drones themselves need. */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import { consoleOf } from "./drones";
import type world from "./index";
import { transaction } from "./inventory";
import { deliver } from "./station-shops";

type Context = ReducerCtx<InferSchema<typeof world>>;
/** Pin source of what an arena gives. */
const ARENA_ITEM_SOURCE = "arena";

export function collectArenaPrize(
  ctx: Context,
  args: { definitionId: string; expectedRevision: bigint; operationId: string },
) {
  const { actor } = consoleOf(ctx);
  transaction(ctx, args, "arena-prize", [args.definitionId], (a) => {
    const row = ctx.db.arenaPrize.id.find(`${actor.id}|${args.definitionId}`);
    if (!row) throw new SenderError("You have not won this");
    if (row.collected) throw new SenderError("You already have this");
    deliver(
      ctx,
      a,
      { definitionId: row.definitionId, level: row.level },
      1,
      `arena-prize:${row.id}`,
      false,
      {
        itemSource: ARENA_ITEM_SOURCE,
        rollSource: "found",
        reason: "arena-prize",
        unique: true,
      },
    );
    ctx.db.arenaPrize.id.update({ ...row, collected: true });
  });
}
