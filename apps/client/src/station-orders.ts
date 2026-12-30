import type { ShopOrder } from "@sidereal/canvas-ui/shop-orders";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { STATION_HAULS } from "@sidereal/content/station-hauls";
import { ORDER_QUEST } from "@sidereal/content/station-orders";
import type { DbConnection } from "@sidereal/net";

const PLACE = { mine: 0, open: 1, taken: 2 } as const;
/** What a counter asks for (#1438), the player's own order first. */
export function ordersOf(
  { db }: Pick<DbConnection, "db">,
  shopId: string,
  now: number,
  /** Why nothing can be done from where the player stands. */
  away: string | undefined,
): ShopOrder[] {
  const own = [...(db.ownQuests?.iter() ?? [])].find(
    (q) => q.questId.startsWith(ORDER_QUEST) && q.state !== "failed",
  );
  return [...(db.visibleStationOrders?.iter() ?? [])]
    .filter((row) => row.shopId === shopId)
    .map((row) => {
      const state = row.state as ShopOrder["state"],
        mine = state === "mine";
      return {
        id: row.id,
        definition: inventoryDefinition(row.definitionId),
        quantity: row.quantity,
        credits: Number(row.credits),
        state,
        have: row.have,
        ...(row.refusal && { elsewhere: row.refusal }),
        ...(mine &&
          own && {
            leftS: Math.max(0, Number(own.endsMicros) / 1e6 - now / 1000),
          }),
        refusal: away ?? (!mine && own ? "You have an order" : undefined),
      };
    })
    .sort(
      (a, b) =>
        PLACE[a.state] - PLACE[b.state] ||
        (a.definition.name < b.definition.name ? -1 : 1),
    );
}

/** The gate to a station that is not in this star system. With more than one, nobody can say which. */
function gateBehind(db: DbConnection["db"]) {
  const stations = [...(db.visibleStations?.iter() ?? [])],
    [visit] = db.ownStationVisit?.iter() ?? [],
    here = stations.find((s) => s.stationId === visit?.stationId)?.systemId,
    gates = [...(db.visibleTransitGates?.iter() ?? [])].filter(
      (gate) => gate.systemId === here,
    );
  return (name: string) =>
    here && !stations.some((s) => s.systemId === here && s.name === name)
      ? gates.length === 1
        ? gates[0]!.name
        : undefined
      : undefined;
}

/** The sealed crates of a freight counter, the player's own first. */
export function haulsOf(
  { db }: Pick<DbConnection, "db">,
  now: number,
): ShopOrder[] {
  const rows = [...(db.visibleStationHauls?.iter() ?? [])],
    gate = gateBehind(db),
    full =
      rows.filter((row) => row.state !== "open").length >= STATION_HAULS.most;
  return rows
    .map((row): ShopOrder => {
      const mine = row.state !== "open",
        spec = cargoContainerSpec(row.sizeClass),
        carried = row.state === "carried",
        there = carried || row.state === "here";
      return {
        id: row.id,
        definition: inventoryDefinition(row.definitionId),
        quantity: row.quantity,
        credits: Number(row.credits),
        state: mine ? "mine" : "open",
        have: there && (carried || row.aboard) ? row.quantity : 0,
        haul: {
          to: row.toName,
          carried,
          ...{ gate: gate(row.toName) },
          deposit: Number(row.deposit),
          size: spec
            ? `${spec.footprintCellsX} × ${spec.footprintCellsY} m`
            : "",
          ...(mine && !there && { away: true, back: row.aboard }),
        },
        ...(mine && {
          leftS: Math.max(0, Number(row.endsMicros) / 1e6 - now / 1000),
        }),
        refusal:
          mine && Number(row.endsMicros) / 1000 <= now
            ? "Time expired"
            : !mine && full
              ? "You have two crates on the way"
              : row.refusal || undefined,
      };
    })
    .sort(
      (a, b) =>
        PLACE[a.state] - PLACE[b.state] ||
        +!!b.haul!.carried - +!!a.haul!.carried ||
        +!!a.haul!.away - +!!b.haul!.away ||
        (a.definition.name < b.definition.name ? -1 : 1) ||
        b.quantity - a.quantity,
    );
}
