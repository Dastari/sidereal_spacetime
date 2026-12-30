/** The own ships at this station, and what its service desk does for each: fuel and repair
 * (#2588). The offers and the prices are those of the server, which decides every order. */
import type { ServiceNow, ServiceShip } from "@sidereal/canvas-ui/screens";
import { repairsText } from "@sidereal/canvas-ui/station-repair";
import { creditText } from "@sidereal/canvas-ui/shop-parts";
import { fuelOffers } from "@sidereal/content/ship-fuel";
import type { DbConnection } from "@sidereal/net";
import { createOperationId } from "./operation-id";
import {
  buyStationRepair,
  repairProgress,
  lastRepair,
  stationRepairOffer,
} from "./station-repair";
import { createOrders } from "./station-shop-service";

/** With less than this of a tank a ship is low on fuel. */
const LOW = 0.25;
const FUEL_WORDS = {
  part: "Some fuel",
  full: "Fill the tank",
  affordable: "Fuel",
  left: "Last fuel here",
} as const;
type Orders = Pick<ReturnType<typeof createOrders>, "send">;

export function serviceShips(
  connection: Pick<DbConnection, "db" | "reducers">,
  orders: Orders,
  buyRepair = buyStationRepair,
): ServiceShip[] {
  const { db } = connection,
    credits = Number([...db.ownCharacterWallet.iter()][0]?.credits ?? 0n);
  return [...db.ownDockedShips.iter()].map((row) => {
    const { shipId, stationId, remainingL, capacityL, pumpL } = row,
      offer = stationRepairOffer(db, shipId),
      progress = repairProgress(db, shipId),
      partial = offer && offer.affordable < offer.repairs,
      fuel = fuelOffers(capacityL, capacityL - remainingL, credits, pumpL)
        // The rest of a litre is no order.
        .filter(({ litres }) => litres >= 1),
      state = progress
        ? {
            word: progress.paused ? "Paused" : "In repair",
            tone: "warning" as const,
          }
        : offer
          ? {
              word: !offer.possible
                ? "Parts missing"
                : !offer.affordable
                  ? "Low credits"
                  : partial
                    ? "Partial repair"
                    : "Damaged",
              tone: "danger" as const,
            }
          : capacityL && remainingL < capacityL * LOW
            ? { word: "Low on fuel", tone: "warning" as const }
            : { word: "Docked", tone: "quiet" as const };
    return {
      id: shipId,
      name: db.ownShips.id.find(shipId)?.name || "Your ship",
      berth: row.berthId || "Hangar",
      state,
      progress: progress?.text,
      report: lastRepair(db, shipId),
      services: [
        ...(offer
          ? [
              {
                ...{ id: "repair", label: "Repair", repair: offer },
                cells: [
                  repairsText(offer.affordable, offer.repairs),
                  offer.affordable ? creditText(offer.credits) : "Details",
                ],
                run: () =>
                  void orders.send("Repair order accepted", () =>
                    buyRepair(
                      connection as DbConnection,
                      shipId,
                      offer.credits,
                    ),
                  ),
              },
            ]
          : []),
        ...fuel.map((f) => ({
          ...{ id: "fuel-" + f.kind, label: FUEL_WORDS[f.kind] },
          cells: [
            `${Math.floor(f.litres).toLocaleString("en-AU")} L`,
            creditText(f.credits),
          ],
          run: () =>
            void orders.send(
              "The fuel is in the tank",
              () =>
                connection.reducers.buyShipFuel({
                  ...{ shipId, stationId, litres: f.litres },
                  mostCredits: f.credits,
                  operationId: createOperationId(),
                }),
              "buy",
            ),
        })),
      ],
    };
  });
}

/** One for the game: its orders go with the connection. */
export function createServiceDesk(
  connection: () => DbConnection | undefined,
  change: () => void,
) {
  let of: DbConnection | undefined,
    orders: ReturnType<typeof createOrders> | undefined;
  return (): ServiceNow => {
    const now = connection();
    if (now !== of) {
      orders?.dispose();
      orders = now && createOrders(now, { invalidate: change });
      of = now;
    }
    if (!now || !orders) return { place: "Service", ships: [] };
    const { pending, notice } = orders.state(),
      [wallet] = now.db.ownCharacterWallet.iter();
    return {
      ...{ place: "Service", pending, ships: serviceShips(now, orders) },
      purse: wallet && creditText(Number(wallet.credits)),
      answer: notice && {
        text: notice.text,
        refused: notice.tone === "danger",
      },
    };
  };
}
