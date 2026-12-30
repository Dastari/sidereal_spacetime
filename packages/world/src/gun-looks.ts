/**
 * Mark and skin of a military gun (`content/gun-looks.ts`), stored in its row in `item_roll`. The server chooses
 * them in `createRoll`; the client never sends one. Other players see the look, never the quality or the item id.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { gunLookKey, isGunLook } from "@sidereal/content/gun-looks";
import { silencerFor } from "@sidereal/content/silencers";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Pick<ViewCtx<InferSchema<typeof world>>, "db">["db"];

/** The look of an item as `2.riftjack`, or `3..quiet` with a silencer; empty when it is drawn as its model always was. */
export function itemLookKey(
  db: Partial<Pick<Db, "itemRoll">>,
  item: { id: string; definitionId: string },
) {
  const row = db.itemRoll?.itemId.find(item.id);
  return row &&
    row.definitionId === item.definitionId &&
    isGunLook(row.definitionId, row)
    ? gunLookKey({ ...row, silenced: wearsSilencer(row) })
    : "";
}
const wearsSilencer = (row: { definitionId: string; silencerId: string }) =>
  !!row.silencerId && !!silencerFor(row.definitionId);
/** Silencer check against an already-fetched `item_roll` row. */
export function rowHasSilencer(
  row: { definitionId: string; silencerId: string } | null | undefined,
  item: { definitionId: string },
) {
  return !!row && row.definitionId === item.definitionId && wearsSilencer(row);
}
/** Does this gun wear a silencer (`silencers.ts`)? */
export function hasSilencer(
  db: Partial<Pick<Db, "itemRoll">>,
  item: { id: string; definitionId: string },
) {
  if (!silencerFor(item.definitionId)) return false;
  return rowHasSilencer(db.itemRoll?.itemId.find(item.id), item);
}

/** Operator only: give one rolled gun another mark and skin. */
export function setItemLook(
  ctx: Context,
  args: {
    operationId: string;
    dryRun: boolean;
    itemId: string;
    mark: number;
    skin: string;
  },
) {
  requireShipOperator(ctx);
  const kind = args.dryRun ? "item-look-dry-run" : "item-look",
    request = JSON.stringify([args.itemId, args.mark, args.skin]);
  if (priorOperation(ctx.db, ctx.sender, args.operationId, kind, request))
    return;
  const row = ctx.db.itemRoll.itemId.find(args.itemId);
  if (!row) throw new SenderError("This item has no roll");
  if (!isGunLook(row.definitionId, args))
    throw new SenderError("This gun has no such mark or skin");
  if (!args.dryRun)
    ctx.db.itemRoll.itemId.update({ ...row, mark: args.mark, skin: args.skin });
  ctx.db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({
      dryRun: args.dryRun,
      itemId: row.itemId,
      definitionId: row.definitionId,
      before: gunLookKey(row),
      after: gunLookKey(args),
    }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
