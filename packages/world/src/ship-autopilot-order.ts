/** Reading and ending the autopilot order. The steering is in `ship-autopilot.ts`; this small part
 * is separate so that docking, towing and power can use it without a circle of imports. */
import type { Infer } from "spacetimedb";
import type { shipAutopilot } from "./ship-autopilot-tables";
import type { shipTransit } from "./shared-world-tables";
import { wakeShip } from "./ship-rest";
import { endField } from "./supercruise";

export type AutopilotOrder = Infer<typeof shipAutopilot.rowType>;
type Transit = Infer<typeof shipTransit.rowType>;
/** The tables may be missing in the small databases of older tests. */
type OrderDb = {
  shipAutopilot?: {
    shipId: {
      find(id: string): AutopilotOrder | null | undefined;
      update(row: AutopilotOrder): unknown;
    };
  };
  shipTransit?: {
    shipId: {
      find(id: string): Transit | null | undefined;
      update(row: Transit): unknown;
    };
  };
};

export function activeAutopilot(
  db: Pick<OrderDb, "shipAutopilot">,
  id: string,
) {
  const row = db.shipAutopilot?.shipId.find(id);
  return row?.active ? row : undefined;
}
/** A supercruise field that the autopilot opened, not a person at the helm. */
export const heldByAutopilot = (row: Pick<Transit, "characterId">) =>
  row.characterId === "";

export const endedOrder = (
  order: AutopilotOrder,
  reason: string,
): AutopilotOrder => ({
  ...order,
  ...{ active: false, stage: "", reason, legX: undefined, legY: undefined },
  ...{ attempts: 0, retryMicros: 0n, lostMicros: 0n, aloneMicros: 0n },
  ...{ dock: "", stillMicros: 0n, leaves: false },
});

/** Lets go of the ship at once. The supercruise field it holds runs down. Without an order: nothing. */
export function endShipAutopilot(db: OrderDb, shipId: string, reason: string) {
  const order = activeAutopilot(db, shipId);
  if (!order) return false;
  db.shipAutopilot!.shipId.update(endedOrder(order, reason));
  const field = db.shipTransit?.shipId.find(shipId);
  if (field && heldByAutopilot(field)) endField(db, shipId);
  wakeShip(db, shipId);
  return true;
}
