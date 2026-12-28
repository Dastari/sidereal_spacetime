/** The own ships at this station, and what its service desk does for each: fuel and repair
 * (#2588). The offers and the prices are those of the server, which decides every order. */
import type { ServiceNow, ServiceShip } from "@sidereal/canvas-ui/screens";
import { creditText } from "@sidereal/canvas-ui/shop-parts";
import { fuelOffers } from "@sidereal/content/ship-fuel";
import type { DbConnection } from "@sidereal/net";
import { createOperationId } from "./operation-id";
import { buyStationRepair, stationRepairOffer } from "./station-repair";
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
      working = [...db.ownShipBuildQueue.iter()].some(
        (queue) => queue.shipId === shipId,
      ),
      parts = (n: number) => `${n} ${n === 1 ? "repair" : "repairs"}`,
      fuel = fuelOffers(capacityL, capacityL - remainingL, credits, pumpL)
        // The rest of a litre is no order.
        .filter(({ litres }) => litres >= 1),
      state = working
        ? { word: "In repair", tone: "warning" as const }
        : offer
          ? {
              word: offer.possible
                ? "Damaged"
                : // The one thing that the station lacks for it.
                  offer.short.length === 1
                  ? `No ${offer.short[0]}`
                  : "Parts missing",
              tone: "danger" as const,
            }
          : capacityL && remainingL < capacityL * LOW
            ? { word: "Low on fuel", tone: "warning" as const }
            : { word: "Ready", tone: "good" as const };
    return {
      id: shipId,
      name: db.ownShips.id.find(shipId)?.name || "Your ship",
      berth: row.berthId || "Hangar",
      state,
      services: [
        ...(offer?.affordable
          ? [
              {
                ...{ id: "repair", label: "Repair" },
                cells: [parts(offer.affordable), creditText(offer.credits)],
                run: () =>
                  void orders.send("The drones of the station begin", () =>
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
