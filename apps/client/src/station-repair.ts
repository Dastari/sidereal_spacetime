import type { StationRepair } from "@sidereal/canvas-ui/station-repair";
import { inventoryDefinition } from "@sidereal/content/inventory";
import type { DbConnection } from "@sidereal/net";
import { createOperationId } from "./operation-id";

const nameOf = (id: string) => inventoryDefinition(id).name.toLowerCase();

/** What the station asks for mending this ship at its berth (#1442). */
export function stationRepairOffer(
  db: Pick<DbConnection["db"], "ownRepairOffer">,
  shipId: string,
): StationRepair | undefined {
  const row = [...db.ownRepairOffer.iter()].find((r) => r.shipId === shipId);
  if (!row) return;
  const goods = JSON.parse(row.goodsJson) as Record<string, number>,
    short = JSON.parse(row.shortJson) as string[];
  return {
    ...row,
    goods: Object.entries(goods).map(([id, quantity]) => ({
      name: nameOf(id),
      quantity,
    })),
    short: short.map(nameOf),
  };
}

/** For the sum that the player saw, which is the one of the offer here if none is given. */
export async function buyStationRepair(
  connection: DbConnection,
  shipId: string,
  credits?: number,
): Promise<void> {
  const offer = stationRepairOffer(connection.db, shipId);
  if (!offer) throw Error("The station has nothing to repair here");
  await connection.reducers.buyShipRepair({
    ...{ shipId, stationId: offer.stationId },
    mostCredits: credits ?? offer.credits,
    operationId: createOperationId(),
  });
}
